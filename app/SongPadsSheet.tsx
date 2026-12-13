'use client';

import { useState } from 'react';
import {
  findTimbre,
  parseSongPads,
  sectionPad,
  setSongPads,
  songSections,
  type PadTimbre,
} from '@/lib/pads';

/** Escolha dos pads de uma música: o de base (toca a música toda no Show) e
 * o complemento de cada trecho (entra por cima da base ao tocar na tag). */
export default function SongPadsSheet({
  title,
  text,
  timbres,
  onClose,
  onSave,
  onManage,
}: {
  title: string;
  text: string;
  timbres: PadTimbre[] | null;
  onClose: () => void;
  onSave: (next: string) => void;
  /** Abre a biblioteca de pads (quando ainda não há nenhum). */
  onManage: () => void;
}) {
  const current = parseSongPads(text);
  const sections = songSections(text);
  const [base, setBase] = useState<string>(current.base ?? '');
  const [bySection, setBySection] = useState<Record<string, string>>(() =>
    Object.fromEntries(sections.map((s) => [s, sectionPad(current, s) ?? '']))
  );
  // Texto mais recente da música: cada escolha salva na hora, em cima do
  // que já foi salvo antes (não do texto de quando a janela abriu).
  const [latest, setLatest] = useState(text);
  const [saved, setSaved] = useState(false);

  // Nome gravado na música que não existe mais na biblioteca: mantém na lista
  // pra não sumir sem querer.
  const names = new Set((timbres ?? []).map((t) => t.name));
  const options = (value: string) => [
    ...(value && !findTimbre(timbres ?? [], value) && !names.has(value) ? [value] : []),
    ...(timbres ?? []).map((t) => t.name),
  ];

  /** Escolheu um pad (base ou trecho): já grava na música. */
  function save(nextBase: string, nextBySection: Record<string, string>) {
    const next = setSongPads(latest, {
      base: nextBase || null,
      sections: sections
        .filter((s) => nextBySection[s])
        .map((s) => ({ section: s, pad: nextBySection[s] })),
    });
    setLatest(next);
    onSave(next);
    setSaved(true);
  }

  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <div className="sheet" role="dialog" aria-label="Pads da música" onClick={(e) => e.stopPropagation()}>
        <div className="sheet-head">
          <div>
            <p className="sheet-kicker">Pads da música</p>
            <h3>{title}</h3>
          </div>
          <button type="button" className="view-action view-action-accent" aria-label="Fechar" onClick={onClose}>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
              <line x1="18" y1="6" x2="6" y2="18" />
              <line x1="6" y1="6" x2="18" y2="18" />
            </svg>
          </button>
        </div>

        {timbres === null && <p className="meta">Carregando pads…</p>}
        {timbres && timbres.length === 0 && (
          <p className="meta">
            Nenhum pad cadastrado ainda.{' '}
            <button type="button" className="link-button" onClick={onManage}>
              Cadastrar pads
            </button>
          </p>
        )}

        {timbres && timbres.length > 0 && (
          <>
            <label className="sheet-field">
              <span>
                Base <small>toca a música toda</small>
              </span>
              <select
                value={base}
                onChange={(e) => {
                  setBase(e.target.value);
                  save(e.target.value, bySection);
                }}
              >
                <option value="">— nenhum —</option>
                {options(base).map((n) => (
                  <option key={n} value={n}>
                    {n}
                  </option>
                ))}
              </select>
            </label>

            <p className="sheet-section-title">Complemento por trecho</p>
            {sections.length === 0 && (
              <p className="meta">A música não tem trechos marcados ({'{Verso}'}, {'{Refrão}'}…).</p>
            )}
            {sections.map((s) => (
              <label key={s} className="sheet-field">
                <span>{s}</span>
                <select
                  value={bySection[s] ?? ''}
                  onChange={(e) => {
                    const next = { ...bySection, [s]: e.target.value };
                    setBySection(next);
                    save(base, next);
                  }}
                >
                  <option value="">— só a base —</option>
                  {options(bySection[s] ?? '').map((n) => (
                    <option key={n} value={n}>
                      {n}
                    </option>
                  ))}
                </select>
              </label>
            ))}

            <div className="sheet-actions">
              {saved && <span className="sheet-saved">Salvo ✓</span>}
              <button type="button" onClick={onClose}>
                Pronto
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
