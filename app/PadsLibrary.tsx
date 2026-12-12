'use client';

import { useEffect, useRef, useState } from 'react';
import { upload } from '@vercel/blob/client';
import { PAD_KEYS, keyPitch, pickPadFile, transposeMark, type PadFile, type PadTimbre } from '@/lib/pads';
import { deletePadBlob, ensureLocalPad, listLocalPadIds, putPadBlob } from '@/lib/padCache';
import { getPadEngine, type PadEngineState } from '@/lib/padEngine';

/** Tenta achar o tom no nome do arquivo ("Pad Warm - F#.mp3", "warm_Eb.wav"). */
function guessKey(fileName: string): string | null {
  const base = fileName.replace(/\.[^.]+$/, '');
  const m = base.match(/(?:^|[\s_\-(])([A-G](?:#|b)?)(?:m|maj|min)?(?=$|[\s_\-)])/);
  if (!m || keyPitch(m[1]) === null) return null;
  // Normaliza pra grafia da lista (C#, Eb, F#, Ab, Bb).
  return PAD_KEYS.find((k) => keyPitch(k) === keyPitch(m[1])) ?? null;
}

function sortByKey(files: PadFile[]): PadFile[] {
  return [...files].sort((a, b) => (keyPitch(a.key) ?? 0) - (keyPitch(b.key) ?? 0));
}

function formatSize(bytes: number): string {
  return bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.round(bytes / 1024)} KB`;
}

export default function PadsLibrary() {
  const [pads, setPads] = useState<PadTimbre[] | null>(null);
  const [blobConfigured, setBlobConfigured] = useState(false);
  const [blobStoreOnly, setBlobStoreOnly] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [localIds, setLocalIds] = useState<Set<string>>(new Set());
  const [newName, setNewName] = useState('');
  const [creating, setCreating] = useState(false);
  /** Envio em andamento: id do arquivo → % */
  const [progress, setProgress] = useState<Record<string, number>>({});
  const [downloading, setDownloading] = useState(false);
  const [engineState, setEngineState] = useState<PadEngineState | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const uploadTarget = useRef<string | null>(null);

  async function refresh() {
    try {
      const res = await fetch('/api/pads');
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Erro ao carregar os pads.');
      setPads(data.pads);
      setBlobConfigured(Boolean(data.blobConfigured));
      setBlobStoreOnly(Boolean(data.blobEnv?.storeId) && !data.blobConfigured);
    } catch (err) {
      setError((err as Error).message);
    }
    setLocalIds(await listLocalPadIds());
  }

  useEffect(() => {
    refresh();
    const engine = getPadEngine();
    const unsub = engine.subscribe(setEngineState);
    return () => {
      unsub();
      // Prévia não continua tocando fora da biblioteca.
      engine.stopAll();
    };
  }, []);

  function replacePad(pad: PadTimbre) {
    setPads((prev) => (prev ? prev.map((p) => (p.id === pad.id ? pad : p)) : prev));
  }

  async function createPad(e: React.FormEvent) {
    e.preventDefault();
    const name = newName.trim();
    if (!name) return;
    setError(null);
    const res = await fetch('/api/pads', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name }),
    });
    const data = await res.json();
    if (!res.ok) {
      setError(data.error || 'Erro ao criar o pad.');
      return;
    }
    setPads((prev) => [...(prev ?? []), data.pad]);
    setNewName('');
    setCreating(false);
  }

  async function renamePad(pad: PadTimbre) {
    const name = window.prompt('Nome do pad', pad.name)?.trim();
    if (!name || name === pad.name) return;
    const res = await fetch(`/api/pads/${pad.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name }),
    });
    const data = await res.json();
    if (!res.ok) setError(data.error || 'Erro ao renomear.');
    else {
      replacePad(data.pad);
      setNotice('Atenção: músicas que usavam o nome antigo precisam ser ajustadas.');
    }
  }

  async function deletePad(pad: PadTimbre) {
    if (!window.confirm(`Apagar o pad "${pad.name}" e todos os arquivos dele?`)) return;
    await fetch(`/api/pads/${pad.id}`, { method: 'DELETE' });
    for (const f of pad.files) await deletePadBlob(f.id).catch(() => null);
    setPads((prev) => (prev ? prev.filter((p) => p.id !== pad.id) : prev));
  }

  function pickFile(padId: string) {
    uploadTarget.current = padId;
    fileInputRef.current?.click();
  }

  async function sendToBlob(file: File | Blob, name: string, fileId: string): Promise<string> {
    const result = await upload(`pads/${name}`, file, {
      // Store privado: o áudio só sai pela rota /api/pads/audio (com login).
      access: 'private',
      handleUploadUrl: '/api/pads/upload',
      multipart: file.size > 8 * 1024 * 1024,
      contentType: file.type || 'audio/mpeg',
      onUploadProgress: ({ percentage }) =>
        setProgress((prev) => ({ ...prev, [fileId]: Math.round(percentage) })),
    });
    return result.url;
  }

  async function addFiles(padId: string, files: FileList) {
    const pad = pads?.find((p) => p.id === padId);
    if (!pad) return;
    setError(null);
    const usedKeys = new Set(pad.files.map((f) => f.key));
    for (const file of Array.from(files)) {
      const key =
        guessKey(file.name) ?? PAD_KEYS.find((k) => !usedKeys.has(k)) ?? PAD_KEYS[0];
      usedKeys.add(key);
      const id = crypto.randomUUID();
      setProgress((prev) => ({ ...prev, [id]: 0 }));
      // 1) cópia no aparelho, 2) servidor (se o Blob estiver ativo).
      await putPadBlob(id, file).catch(() => null);
      let url: string | null = null;
      if (blobConfigured) {
        try {
          url = await sendToBlob(file, file.name, id);
        } catch (err) {
          setError(`"${file.name}" ficou só neste aparelho: ${(err as Error).message}`);
        }
      }
      const res = await fetch(`/api/pads/${padId}/files`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id,
          key,
          url,
          name: file.name,
          size: file.size,
          contentType: file.type || 'audio/mpeg',
        }),
      });
      const data = await res.json();
      setProgress((prev) => {
        const next = { ...prev };
        delete next[id];
        return next;
      });
      if (!res.ok) setError(data.error || 'Erro ao salvar o arquivo.');
      else replacePad(data.pad);
    }
    setLocalIds(await listLocalPadIds());
  }

  async function changeKey(padId: string, file: PadFile, key: string) {
    const res = await fetch(`/api/pads/${padId}/files/${file.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ key }),
    });
    const data = await res.json();
    if (res.ok) replacePad(data.pad);
  }

  async function deleteFile(padId: string, file: PadFile) {
    if (!window.confirm(`Apagar o arquivo de ${file.key}?`)) return;
    const res = await fetch(`/api/pads/${padId}/files/${file.id}`, { method: 'DELETE' });
    const data = await res.json();
    await deletePadBlob(file.id).catch(() => null);
    if (res.ok && data.pad) replacePad(data.pad);
    setLocalIds(await listLocalPadIds());
  }

  /** Arquivo que está só neste aparelho → envia pro servidor. */
  async function uploadLocal(padId: string, file: PadFile) {
    setError(null);
    try {
      const blob = await ensureLocalPad(file);
      const url = await sendToBlob(blob, file.name, file.id);
      const res = await fetch(`/api/pads/${padId}/files/${file.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url }),
      });
      const data = await res.json();
      if (res.ok) replacePad(data.pad);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setProgress((prev) => {
        const next = { ...prev };
        delete next[file.id];
        return next;
      });
    }
  }

  async function downloadAll() {
    if (!pads) return;
    setDownloading(true);
    setError(null);
    let failed = 0;
    for (const f of pads.flatMap((p) => p.files)) {
      if (localIds.has(f.id) || !f.url) continue;
      try {
        await ensureLocalPad(f);
      } catch {
        failed++;
      }
    }
    setLocalIds(await listLocalPadIds());
    setDownloading(false);
    if (failed) setError(`${failed} arquivo(s) não baixaram — tente de novo com internet.`);
  }

  async function togglePreview(pad: PadTimbre, file: PadFile) {
    const engine = getPadEngine();
    engine.unlock();
    if (engineState?.base?.fileId === file.id) {
      await engine.play('base', null);
      return;
    }
    await engine.play('base', {
      fileId: file.id,
      url: file.url,
      semitones: 0,
      label: `${pad.name} (${file.key})`,
    });
    setLocalIds(await listLocalPadIds());
  }

  const allFiles = pads?.flatMap((p) => p.files) ?? [];
  const missingLocal = allFiles.filter((f) => !localIds.has(f.id) && f.url).length;

  return (
    <div className="pads-library">
      <div className="pads-intro">
        <h2>Pads</h2>
        <p className="meta">
          Cada pad é um timbre (ex: “Warm leve”, “Warm intenso”) com um arquivo por tom. Na
          música você escolhe o pad; o app toca o arquivo do tom dela — ou o mais próximo,
          transposto.
        </p>
      </div>

      {!blobConfigured && pads && (
        <p className="pads-warning">
          {blobStoreOnly
            ? 'O Blob está conectado, mas sem a variável BLOB_READ_WRITE_TOKEN (só BLOB_STORE_ID), que o envio pelo celular exige. Os arquivos ficam só neste aparelho por enquanto.'
            : 'O armazenamento no servidor (Vercel Blob) ainda não está ativo neste deploy: os arquivos ficam só neste aparelho por enquanto. Depois de ativar, use “Enviar” em cada arquivo.'}
        </p>
      )}
      {error && <p className="error">{error}</p>}
      {notice && <p className="meta">{notice}</p>}

      <div className="pads-toolbar">
        {creating ? (
          <form className="pads-new" onSubmit={createPad}>
            <input
              autoFocus
              placeholder="Nome do pad (ex: Warm leve)"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
            />
            <button type="submit">Criar</button>
            <button type="button" className="secondary" onClick={() => setCreating(false)}>
              Cancelar
            </button>
          </form>
        ) : (
          <button type="button" onClick={() => setCreating(true)}>
            + Novo pad
          </button>
        )}
        {missingLocal > 0 && (
          <button type="button" className="secondary" disabled={downloading} onClick={downloadAll}>
            {downloading ? 'Baixando…' : `Baixar ${missingLocal} no aparelho`}
          </button>
        )}
      </div>

      <input
        ref={fileInputRef}
        type="file"
        // Extensões explícitas: só "audio/*" deixa alguns arquivos de áudio
        // desabilitados no seletor do iPhone.
        accept="audio/*,.mp3,.m4a,.aac,.wav,.aif,.aiff,.caf,.ogg,.flac"
        multiple
        hidden
        onChange={(e) => {
          const target = uploadTarget.current;
          if (target && e.target.files?.length) addFiles(target, e.target.files);
          e.target.value = '';
        }}
      />

      {pads === null && !error && <p className="meta">Carregando…</p>}
      {pads && pads.length === 0 && <p className="meta">Nenhum pad ainda.</p>}

      {pads?.map((pad) => {
        const keysCovered = new Set(pad.files.map((f) => keyPitch(f.key)));
        return (
          <section key={pad.id} className="pad-card">
            <div className="pad-card-head">
              <div className="pad-card-title">
                <h3>{pad.name}</h3>
                <span className="pad-keys" aria-label="Tons com arquivo">
                  {PAD_KEYS.map((k) => {
                    if (keysCovered.has(keyPitch(k))) {
                      return (
                        <span key={k} className="on" title={`${k}: arquivo original`}>
                          {k}
                        </span>
                      );
                    }
                    // Sem arquivo nesse tom: quanto vai transpor do mais próximo.
                    const pick = pad.files.length ? pickPadFile(pad.files, k) : null;
                    const mark = pick ? transposeMark(pick.semitones) : '';
                    return (
                      <span
                        key={k}
                        className={mark ? 'shift' : undefined}
                        title={pick ? `${k}: transposto ${mark} do arquivo em ${pick.file.key}` : k}
                      >
                        {k}
                        {mark && (
                          <sup className={pick && Math.abs(pick.semitones) >= 4 ? 'far' : undefined}>{mark}</sup>
                        )}
                      </span>
                    );
                  })}
                </span>
                {pad.files.length > 0 && pad.files.length < 12 && (
                  <span className="pad-keys-legend">
                    Azul: arquivo original · demais tocam transpostos (↑/↓ semitons) do arquivo
                    mais próximo — até ±2 quase não se nota.
                  </span>
                )}
              </div>
              <button
                type="button"
                className="view-action view-action-accent"
                aria-label="Renomear pad"
                title="Renomear pad"
                onClick={() => renamePad(pad)}
              >
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5z" />
                </svg>
              </button>
              <button
                type="button"
                className="view-action pad-danger"
                aria-label="Apagar pad"
                title="Apagar pad"
                onClick={() => deletePad(pad)}
              >
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <polyline points="3 6 5 6 21 6" />
                  <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" />
                </svg>
              </button>
            </div>

            <ul className="pad-files">
              {sortByKey(pad.files).map((file) => {
                const playing = engineState?.base?.fileId === file.id;
                const pct = progress[file.id];
                return (
                  <li key={file.id} className="pad-file">
                    <button
                      type="button"
                      className={playing ? 'view-action view-action-accent active' : 'view-action view-action-accent'}
                      aria-label={playing ? 'Parar prévia' : 'Ouvir'}
                      title={playing ? 'Parar prévia' : 'Ouvir'}
                      onClick={() => togglePreview(pad, file)}
                    >
                      {playing ? (
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor">
                          <rect x="6" y="6" width="12" height="12" rx="1.5" />
                        </svg>
                      ) : (
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor">
                          <path d="M8 5v14l11-7z" />
                        </svg>
                      )}
                    </button>
                    <select
                      className="pad-file-key"
                      value={file.key}
                      aria-label="Tom do arquivo"
                      onChange={(e) => changeKey(pad.id, file, e.target.value)}
                    >
                      {PAD_KEYS.map((k) => (
                        <option key={k} value={k}>
                          {k}
                        </option>
                      ))}
                    </select>
                    <span className="pad-file-text">
                      <span className="pad-file-name">{file.name}</span>
                      <span className="pad-file-meta">
                        {formatSize(file.size)}
                        {' · '}
                        {file.url ? 'servidor ✓' : 'só neste aparelho'}
                        {' · '}
                        {localIds.has(file.id) ? 'no aparelho ✓' : 'não baixado'}
                        {pct !== undefined && ` · enviando ${pct}%`}
                      </span>
                    </span>
                    {!file.url && blobConfigured && localIds.has(file.id) && pct === undefined && (
                      <button
                        type="button"
                        className="pad-file-upload"
                        onClick={() => uploadLocal(pad.id, file)}
                      >
                        Enviar
                      </button>
                    )}
                    <button
                      type="button"
                      className="view-action pad-danger"
                      aria-label="Apagar arquivo"
                      title="Apagar arquivo"
                      onClick={() => deleteFile(pad.id, file)}
                    >
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                        <line x1="18" y1="6" x2="6" y2="18" />
                        <line x1="6" y1="6" x2="18" y2="18" />
                      </svg>
                    </button>
                  </li>
                );
              })}
              {Object.keys(progress).length > 0 &&
                pad.files.length === 0 && <li className="meta">Enviando…</li>}
            </ul>

            <button type="button" className="secondary pad-add-file" onClick={() => pickFile(pad.id)}>
              + Adicionar arquivo(s)
            </button>
          </section>
        );
      })}

      {engineState?.error && <p className="error">{engineState.error}</p>}
    </div>
  );
}
