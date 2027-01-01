'use client';

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  alignedPositions,
  artistLine,
  collapseLineSpaces,
  insertMeasureSpaces,
  sectionBodyRange,
  isSectionAligned,
  leadingCommentRange,
  parseChordProHeader,
  setSectionAligned,
  type ChordProChunk,
} from '@/lib/chordpro';
import {
  capsMask,
  collapseSpaces,
  fitAlignedLine,
  groupMeasures,
  renderAnnotated,
  tagClassName,
  toWordUnits,
  type EditCaret,
  type WordPiece,
} from './ChordProView';
import { nashvilleToChord } from '@/lib/transpose';

const DIRECTIVE_LINE = /^\s*\{\w+:.*\}\s*$/;
const TAG_SEGMENT = /^\{[^:{}]+\}$/;
const NBSP = ' ';

/** Uma linha do código em pedaços como os da apresentação (acorde + letra,
 * ou tag), lembrando de qual pedaço do código (`segments[seg]`) cada letra
 * veio — pra uma edição voltar exatamente pro lugar certo. */
function lineChunks(segments: string[]): { chunks: ChordProChunk[]; segOf: Map<ChordProChunk, number> } {
  const chunks: ChordProChunk[] = [];
  const segOf = new Map<ChordProChunk, number>();
  let pendingChord: string | null = null;
  const pushChord = (lyric: string, seg: number) => {
    const c: ChordProChunk = { kind: 'chord', chord: pendingChord, lyric };
    chunks.push(c);
    segOf.set(c, seg);
    pendingChord = null;
  };
  segments.forEach((seg, i) => {
    if (seg.startsWith('[') && seg.endsWith(']')) {
      if (pendingChord !== null) pushChord('', -1);
      pendingChord = seg.slice(1, -1);
    } else if (TAG_SEGMENT.test(seg)) {
      if (pendingChord !== null) pushChord('', -1);
      chunks.push({ kind: 'tag', label: seg.slice(1, -1) });
    } else if (seg !== '' || pendingChord !== null) {
      pushChord(seg, i);
    }
  });
  if (pendingChord !== null) pushChord('', -1);
  return { chunks, segOf };
}

/**
 * Edição da letra com o MESMO desenho da apresentação (fontes, cores,
 * espaçamentos, caixa alta, colunas dos trechos alinhados), pra ajustes
 * finos: cada pedaço de letra é editável e, ao sair dele, só aquele pedaço do
 * código ChordPro muda — acordes, tags e cabeçalho ficam como estão (pra
 * mexer neles, o editor de código).
 */
export default function ChordProEditView({
  text,
  viewKey,
  onChange,
  onDone,
  headerActions,
  inline = false,
  initialCaret,
  showBeatMark = true,
  lyricFontSize,
  chordFontSize,
  tagFontSize,
}: {
  text: string;
  /** 'graus' ou um tom concreto — só muda como os acordes aparecem. */
  viewKey: string;
  onChange: (next: string) => void;
  /** Quando presente, mostra um botão "Concluir" que sai da edição. */
  onDone?: () => void;
  /** Botões da tela da música, no canto direito do título. */
  headerActions?: import('react').ReactNode;
  /** Só o corpo editável (sem título/Concluir) — vai dentro da tela normal
   * da música, no lugar da letra (ChordProView editBody). */
  inline?: boolean;
  /** Ao abrir: cursor neste ponto da letra (toque longo na apresentação). */
  initialCaret?: EditCaret | null;
  showBeatMark?: boolean;
  lyricFontSize?: number;
  chordFontSize?: number;
  tagFontSize?: number;
}) {
  const header = parseChordProHeader(text);
  const rootRef = useRef<HTMLDivElement>(null);
  const lines = text.split('\n');
  // Alinhar com espaços: texto do trecho antes de alinhar (pra desfazer),
  // pela linha da tag, enquanto esta edição estiver aberta.
  // Guardado na sessão do navegador (pela música), pra dar pra conferir na
  // apresentação e voltar pra desfazer.
  const undoKey = `cifrax-align-undo:${header.title}`;
  const [backups, setBackupsState] = useState<Record<number, string[]>>(() => {
    try {
      return JSON.parse(sessionStorage.getItem(undoKey) ?? '{}');
    } catch {
      return {};
    }
  });
  const setBackups = (fn: (b: Record<number, string[]>) => Record<number, string[]>) =>
    setBackupsState((b) => {
      const next = fn(b);
      try {
        sessionStorage.setItem(undoKey, JSON.stringify(next));
      } catch {
        /* sem sessionStorage: só nesta edição */
      }
      return next;
    });
  // Passo 2 do alinhar: depois de juntar os espaços, medir e inserir.
  const [pendingAlign, setPendingAlign] = useState<{ tagLine: number; expected: string } | null>(null);

  function alignSection(tagLine: number) {
    const { start, end } = sectionBodyRange(text, tagLine);
    const original = lines.slice(start, end);
    const next = [...lines];
    for (let k = start; k < end; k++) next[k] = collapseLineSpaces(next[k]);
    const collapsed = next.join('\n');
    setBackups((b) => ({ ...b, [tagLine]: original }));
    setPendingAlign({ tagLine, expected: collapsed });
    if (collapsed !== text) onChange(collapsed);
  }

  // Mede cada linha do trecho (numa cópia invisível) e calcula quantos
  // espaços pôr antes de cada compasso pro acorde cair na coluna — início,
  // ½, ¾ ou quartos; se o compasso anterior for comprido, logo depois dele.
  useLayoutEffect(() => {
    if (!pendingAlign || text !== pendingAlign.expected) return;
    const root = rootRef.current;
    setPendingAlign(null);
    if (!root) return;
    const { start, end } = sectionBodyRange(text, pendingAlign.tagLine);
    const next = [...lines];
    for (let li = start; li < end; li++) {
      const el = root.querySelector<HTMLElement>(`.chords-line[data-line="${li}"]`);
      if (!el) continue;
      const clone = el.cloneNode(true) as HTMLElement;
      clone.style.cssText += `;position:absolute;visibility:hidden;left:0;top:0;flex-wrap:nowrap;width:${el.clientWidth}px`;
      el.parentElement!.appendChild(clone);
      try {
        const units = [...clone.querySelectorAll<HTMLElement>(':scope > .chunk-word')];
        const chordOf = (u: HTMLElement) =>
          [...u.querySelectorAll<HTMLElement>('.chunk-chord')].find((c) => (c.textContent ?? '').trim() !== '');
        const starts = units.map((u, idx) => (chordOf(u) ? idx : -1)).filter((idx) => idx >= 0);
        if (starts.length < 2) continue;
        const W = clone.clientWidth;
        const left = clone.getBoundingClientRect().left;
        const pos = alignedPositions(starts.length);
        const counts: number[] = [];
        for (let k = 1; k < starts.length; k++) {
          const prev = units[starts[k] - 1];
          const lyrics = prev?.querySelectorAll<HTMLElement>('.chunk-lyric');
          const target = lyrics?.[lyrics.length - 1];
          const chord = chordOf(units[starts[k]])!;
          let n = 0;
          if (target) {
            const goal = pos[k] * W;
            const x = () => chord.getBoundingClientRect().left - left;
            let before = x();
            while (x() < goal - 1 && n < 300) {
              before = x();
              target.appendChild(document.createTextNode(' '));
              n++;
            }
            // Fica com o mais perto da coluna.
            if (n > 0 && x() - goal > goal - before) {
              target.lastChild?.remove();
              n--;
            }
            // Não pode passar da largura da tela.
            while (n > 0 && clone.scrollWidth > W + 1) {
              target.lastChild?.remove();
              n--;
            }
          }
          counts.push(n);
        }
        next[li] = insertMeasureSpaces(next[li], counts);
      } finally {
        clone.remove();
      }
    }
    const spaced = next.join('\n');
    if (spaced !== text) onChange(spaced);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text, pendingAlign]);

  // O comentário do início fica no ícone 💬, como na apresentação.
  const commentRange = leadingCommentRange(lines);

  // Toque longo na apresentação: foca o pedaço tocado com o cursor no ponto
  // (no mesmo toque, por isso useLayoutEffect — o iOS abre o teclado).
  useLayoutEffect(() => {
    if (!initialCaret || !rootRef.current) return;
    const pieces = [...rootRef.current.querySelectorAll<HTMLElement>('.chunk-editable[data-seg]')];
    // Início de cada ocorrência do trecho (data-seg-at = 0), na ordem.
    const starts = pieces.filter((el) => el.dataset.seg === initialCaret.seg && el.dataset.segAt === '0');
    const start = starts[initialCaret.occurrence] ?? starts[0];
    let target: HTMLElement | undefined;
    let local = 0;
    if (start) {
      // Dentre os pedaços desse trecho, o que contém a posição.
      const from = pieces.indexOf(start);
      for (let k = from; k < pieces.length; k++) {
        const el = pieces[k];
        if (el.dataset.seg !== initialCaret.seg) break;
        const at = Number(el.dataset.segAt ?? 0);
        if (k > from && at === 0) break;
        if (at <= initialCaret.offset) {
          target = el;
          local = initialCaret.offset - at;
        }
      }
    }
    if (!target) return;
    target.focus();
    const selection = window.getSelection();
    if (selection) {
      // Desce até o texto, respeitando os spans de caixa alta/compasso.
      const walker = document.createTreeWalker(target, NodeFilter.SHOW_TEXT);
      let node = walker.nextNode();
      let left = local;
      while (node && left > (node.textContent?.length ?? 0)) {
        left -= node.textContent?.length ?? 0;
        node = walker.nextNode();
      }
      const range = document.createRange();
      if (node) range.setStart(node, Math.min(left, node.textContent?.length ?? 0));
      else range.setStart(target, 0);
      range.collapse(true);
      selection.removeAllRanges();
      selection.addRange(range);
    }
    target.scrollIntoView({ block: 'center' });
    // Só ao abrir.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Linha com o cursor fica acima do teclado: ao focar um pedaço e quando o
  // teclado abre/muda de tamanho (visualViewport encolhe), rola o mínimo pra
  // linha ficar visível, com folga.
  useEffect(() => {
    const root = rootRef.current;
    const vv = window.visualViewport;
    if (!root) return;
    const keepVisible = () => {
      const el = document.activeElement as HTMLElement | null;
      if (!el || !root.contains(el) || !el.isContentEditable) return;
      const sel = window.getSelection();
      let rect = el.getBoundingClientRect();
      if (sel && sel.rangeCount) {
        const r = sel.getRangeAt(0).getBoundingClientRect();
        if (r.height > 0) rect = r;
      }
      const top = vv ? vv.offsetTop : 0;
      const bottom = top + (vv ? vv.height : window.innerHeight);
      const margin = 70;
      if (rect.bottom > bottom - margin) {
        window.scrollBy({ top: rect.bottom - (bottom - margin) + 40, behavior: 'smooth' });
      } else if (rect.top < top + margin) {
        window.scrollBy({ top: rect.top - (top + margin), behavior: 'smooth' });
      }
    };
    const timers: number[] = [];
    const onFocus = () => {
      // O teclado leva um instante pra abrir; confere de novo depois.
      for (const ms of [50, 350, 700]) timers.push(window.setTimeout(keepVisible, ms));
    };
    root.addEventListener('focusin', onFocus);
    vv?.addEventListener('resize', keepVisible);
    // Abriu já com o cursor (toque longo).
    if (root.contains(document.activeElement)) onFocus();
    return () => {
      root.removeEventListener('focusin', onFocus);
      vv?.removeEventListener('resize', keepVisible);
      timers.forEach((t) => window.clearTimeout(t));
    };
  }, []);

  // Linha alinhada que não cabe: deixa quebrar (igual à apresentação).
  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const fit = () => {
      for (const el of root.querySelectorAll<HTMLElement>('.aligned-line')) fitAlignedLine(el);
    };
    fit();
    window.addEventListener('resize', fit);
    return () => window.removeEventListener('resize', fit);
  });

  function displayChord(chord: string): string {
    const clean = chord.endsWith('.') ? chord.slice(0, -1) : chord;
    if (viewKey === 'graus' || clean.includes('|')) return clean;
    try {
      return nashvilleToChord(clean, viewKey);
    } catch {
      return clean;
    }
  }

  /** Troca, no código, só o pedaço editado: [inChunk, inChunk+old) do
   * segmento `seg` da linha `lineIndex`. */
  function commit(
    lineIndex: number,
    segments: string[],
    seg: number,
    inChunk: number,
    old: string,
    value: string,
    shown: string = old
  ) {
    const clean = value.replace(/\u00a0/g, ' ').replace(/\n/g, ' ');
    // Sem mudança em relação ao que estava na tela (no trecho alinhado, com
    // os espaços extras juntados): não mexe no código.
    if (clean === shown || clean === old) return;
    const segText = segments[seg];
    const nextSegments = [...segments];
    nextSegments[seg] = segText.slice(0, inChunk) + clean + segText.slice(inChunk + old.length);
    const nextLines = [...lines];
    nextLines[lineIndex] = nextSegments.join('');
    onChange(nextLines.join('\n'));
  }

  function alignButton(lineIndex: number) {
    // Trecho alinhado do jeito antigo (só na tela, {alinhar: sim}).
    const legacy = isSectionAligned(text, lineIndex);
    const undo = backups[lineIndex];
    const on = legacy || !!undo;
    return (
      <button
        type="button"
        className={on ? 'align-toggle on' : 'align-toggle'}
        aria-pressed={on}
        title={
          undo
            ? 'Desfazer o alinhamento — volta o trecho como estava'
            : legacy
              ? 'Trecho alinhado — toque pra voltar ao normal'
              : 'Alinhar os compassos do trecho em colunas (com espaços, pra ajustar depois)'
        }
        onClick={() => {
          if (undo) {
            // Volta exatamente o texto de antes de alinhar.
            const { start, end } = sectionBodyRange(text, lineIndex);
            const next = [...lines];
            next.splice(start, end - start, ...undo);
            setBackups(({ [lineIndex]: _drop, ...rest }) => rest);
            onChange(next.join('\n'));
          } else if (legacy) {
            onChange(setSectionAligned(text, lineIndex, false));
          } else {
            alignSection(lineIndex);
          }
        }}
      >
        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
          <line x1="3" y1="6" x2="3" y2="18" />
          <line x1="12" y1="6" x2="12" y2="18" />
          <line x1="21" y1="6" x2="21" y2="18" />
          <polyline points="6 10 9 12 6 14" />
          <polyline points="15 10 18 12 15 14" />
        </svg>
        {undo ? 'desfazer' : legacy ? 'alinhado' : 'alinhar'}
      </button>
    );
  }

  /** Enquanto digita: o sublinhado (marca do compasso) fica só nas 2
   * primeiras letras — o que for digitado colado nele (espaços, letras) sai
   * pra fora, com o cursor no mesmo lugar. */
  const keepHighlightTwo = (e: React.FormEvent<HTMLElement>) => {
    const root = e.currentTarget;
    const hl = root.querySelector<HTMLElement>('.chunk-lyric-highlight');
    if (!hl || (hl.textContent ?? '').length <= 2) return;
    // Posição do cursor, em caracteres desde o início do pedaço.
    const sel = window.getSelection();
    let caret = -1;
    if (sel && sel.rangeCount && root.contains(sel.anchorNode)) {
      const r = document.createRange();
      r.setStart(root, 0);
      r.setEnd(sel.anchorNode!, sel.anchorOffset);
      caret = r.toString().length;
    }
    // Tira do sublinhado tudo depois do 2º caractere (do fim pro começo).
    const walker = document.createTreeWalker(hl, NodeFilter.SHOW_TEXT);
    const nodes: Text[] = [];
    for (let n = walker.nextNode(); n; n = walker.nextNode()) nodes.push(n as Text);
    let seen = 0;
    let extra = '';
    for (const t of nodes) {
      const len = t.data.length;
      if (seen >= 2) {
        extra += t.data;
        t.data = '';
      } else if (seen + len > 2) {
        extra += t.data.slice(2 - seen);
        t.data = t.data.slice(0, 2 - seen);
      }
      seen += len;
    }
    hl.after(document.createTextNode(extra));
    if (caret >= 0 && sel) {
      // Recoloca o cursor na mesma posição.
      const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      let left = caret;
      for (let n = w.nextNode(); n; n = w.nextNode()) {
        const len = (n as Text).data.length;
        // No fim do sublinhado, o cursor vai pro texto de fora (o que se
        // digitar em seguida não fica sublinhado).
        if (left < len || (left === len && !hl.contains(n))) {
          const r = document.createRange();
          r.setStart(n, left);
          r.collapse(true);
          sel.removeAllRanges();
          sel.addRange(r);
          break;
        }
        left -= len;
      }
    }
  };

  const onEnterBlur = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      (e.target as HTMLElement).blur();
    }
  };

  const fontVars = {
    ...(lyricFontSize != null ? { '--lyric-font-size': `${lyricFontSize}rem` } : {}),
    ...(chordFontSize != null ? { '--chord-font-size': `${chordFontSize}rem` } : {}),
    ...(tagFontSize != null ? { '--tag-font-size': `${tagFontSize}rem` } : {}),
  } as React.CSSProperties;

  // Trecho alinhado em que cada linha está (muda a cada linha com tag).
  let sectionAligned = false;

  return (
    <div
      className={inline ? 'chordpro-edit-view chordpro-edit-inline' : 'chordpro-view chordpro-edit-view'}
      ref={rootRef}
      style={fontVars}
    >
      {inline ? null : headerActions ? (
        <div className="view-title-row">
          <div className="view-title-text">
            <h2 className="view-title">{header.title || 'Sem título'}</h2>
            {artistLine(header) && <p className="view-artist-line">{artistLine(header)}</p>}
          </div>
          {headerActions}
        </div>
      ) : (
        <h2 className="view-title">{header.title || 'Sem título'}</h2>
      )}
      <p className="meta chordpro-edit-hint">Toque na letra para editar. Acordes e tags: use o código.</p>
      {onDone && !inline && (
        // Flutuante, sempre à mão enquanto rola — no setlist, ao lado do
        // botão de recolher/expandir todas (ver .edit-done-fab no CSS).
        <button type="button" className="edit-done-fab" onClick={onDone}>
          Concluir
        </button>
      )}
      <div className="view-body">
        {lines.map((line, i) => {
          if (DIRECTIVE_LINE.test(line)) return null;
          if (commentRange && i >= commentRange.start && i < commentRange.end) return null;
          if (line.trim() === '') return <div key={i} className="view-blank" />;
          const segments = line.split(/(\[[^\]]*\]|\{[^}]*\})/);
          const { chunks, segOf } = lineChunks(segments);
          const hasTag = chunks.some((c) => c.kind === 'tag');
          if (hasTag) sectionAligned = isSectionAligned(text, i);
          const firstTag = chunks.findIndex((c) => c.kind === 'tag');

          // Só texto (sem acorde nem tag): a linha inteira é editável.
          if (!hasTag && chunks.every((c) => c.kind === 'chord' && c.chord === null)) {
            return (
              <p
                key={`${i}-${line}`}
                className="view-line chunk-editable"
                contentEditable
                suppressContentEditableWarning
                spellCheck={false}
                data-seg={line}
                data-seg-at={0}
                onKeyDown={onEnterBlur}
                onBlur={(e) => commit(i, [line], 0, 0, line, (e.target as HTMLElement).textContent ?? '')}
              >
                {line.includes('<') ? line : renderAnnotated(line, false)}
              </p>
            );
          }

          const renderTag = (label: string, j: number) => (
            <span className="chunk-tag-row">
              {/* Alinhar à esquerda da tag: a tag e os acordes ficam como na
                  apresentação. */}
              {j === firstTag && alignButton(i)}
              <span className={tagClassName(label)} data-section-tag={label}>
                {label}
              </span>
            </span>
          );

          // Tag + progressão, sem letra: rótulo e acordes lado a lado.
          const hasRealLyric = chunks.some((c) => c.kind === 'chord' && c.lyric.trim() !== '');
          // Linha só de acordes ("[6m]   [1/3]"): lado a lado, com espaço.
          const chordOnly =
            !hasTag && !hasRealLyric && chunks.some((c) => c.kind === 'chord' && c.chord !== null);
          if ((hasTag || chordOnly) && !hasRealLyric) {
            // "{Intro}[1 | 4 | 2m]": a progressão vai dentro da tag ("Intro -
            // 1 | 4 | 2m"), como na apresentação.
            const shownChunks = chunks.filter((c) => c.kind === 'tag' || c.chord !== null);
            if (
              shownChunks.length === 2 &&
              shownChunks[0].kind === 'tag' &&
              shownChunks[1].kind === 'chord' &&
              shownChunks[1].chord!.includes('|')
            ) {
              const tagChunk = shownChunks[0];
              const prog = displayChord(shownChunks[1].chord!).trim();
              return (
                <p key={i} className="view-line">
                  {renderTag(`${tagChunk.label} - ${prog}`, chunks.indexOf(tagChunk))}
                </p>
              );
            }
            return (
              <p key={i} className={chordOnly ? 'view-line view-line-chords' : 'view-line'}>
                {chunks
                  .filter((c) => c.kind === 'tag' || c.chord !== null)
                  .map((chunk, j) => (
                    <span key={j}>
                      {j > 0 && '  '}
                      {chunk.kind === 'tag' ? (
                        renderTag(chunk.label, chunks.indexOf(chunk))
                      ) : (
                        <span
                          className={
                            chunk.chord!.includes('|') ? 'chunk-chord chunk-chord-plain' : 'chunk-chord'
                          }
                        >
                          {displayChord(chunk.chord!)}
                        </span>
                      )}
                    </span>
                  ))}
              </p>
            );
          }

          const lineCaps = capsMask(chunks.map((c) => (c.kind === 'tag' ? ' ' : c.lyric)).join(''));
          const units = toWordUnits(chunks);
          const alignedLine = sectionAligned && chunks.some((c) => c.kind === 'chord' && c.chord !== null);
          const renderUnit = (unit: WordPiece[], u: number, extraClass = '') => (
            <span className={`chunk-word${extraClass}`} key={u}>
              {unit.map(({ chunk, index: j, lyric, first, offset, inChunk }, k) => {
                if (chunk.kind === 'tag') {
                  return (
                    <span className="chunk" key={k}>
                      <span className="chunk-chord">{NBSP}</span>
                      <span className="chunk-lyric">{renderTag(chunk.label, j)}</span>
                    </span>
                  );
                }
                const seg = segOf.get(chunk) ?? -1;
                const mask = lineCaps.slice(offset, offset + lyric.length);
                const shown = alignedLine
                  ? collapseSpaces(lyric, mask, first && chunk.chord !== null)
                  : { text: lyric, mask };
                return (
                  <span className="chunk" key={k}>
                    <span
                      className={
                        first && chunk.chord !== null && chunk.chord.includes('|')
                          ? 'chunk-chord chunk-chord-plain'
                          : 'chunk-chord'
                      }
                    >
                      {first && chunk.chord !== null ? displayChord(chunk.chord) : NBSP}
                    </span>
                    {seg >= 0 && lyric ? (
                      <span
                        // A key muda com o texto: depois de salvar, o pedaço
                        // remonta com o valor novo em vez de brigar com o React.
                        key={`${i}-${seg}-${inChunk}-${lyric}`}
                        className="chunk-lyric chunk-editable"
                        contentEditable
                        suppressContentEditableWarning
                        spellCheck={false}
                        data-seg={chunk.lyric}
                        data-seg-at={inChunk}
                        onKeyDown={onEnterBlur}
                        onInput={keepHighlightTwo}
                        onBlur={(e) =>
                          commit(
                            i,
                            segments,
                            seg,
                            inChunk,
                            lyric,
                            (e.target as HTMLElement).textContent ?? '',
                            shown.text
                          )
                        }
                      >
                        {lyric.includes('<')
                          ? shown.text
                          : renderAnnotated(
                              shown.text,
                              first &&
                                chunk.chord !== null &&
                                showBeatMark &&
                                !chunk.chord.endsWith('.') &&
                                !chunk.chord.includes('|'),
                              shown.mask
                            )}
                      </span>
                    ) : (
                      <span className="chunk-lyric">{NBSP}</span>
                    )}
                  </span>
                );
              })}
            </span>
          );

          if (alignedLine) {
            const groups = groupMeasures(units);
            const pos = alignedPositions(groups.length);
            let u = 0;
            return (
              <div key={i} className="view-line chords-line aligned-line" data-line={i}>
                {groups.map((g, k) => (
                  <div
                    key={k}
                    className="aligned-measure"
                    data-pos={pos[k]}
                    style={{ flexBasis: `${((pos[k + 1] ?? 1) - pos[k]) * 100}%` }}
                  >
                    {g.units.map((unit) => renderUnit(unit, u++))}
                    {g.tail && renderUnit(g.tail, u++, ' aligned-tail')}
                  </div>
                ))}
              </div>
            );
          }
          return (
            <div key={i} className="view-line chords-line" data-line={i}>
              {units.map((unit, u) => renderUnit(unit, u))}
            </div>
          );
        })}
      </div>
    </div>
  );
}
