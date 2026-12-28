'use client';

import { useLayoutEffect, useRef } from 'react';
import {
  alignedPositions,
  isSectionAligned,
  leadingCommentRange,
  parseChordProHeader,
  setSectionAligned,
  type ChordProChunk,
} from '@/lib/chordpro';
import {
  capsMask,
  collapseSpaces,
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

  // Linha alinhada que não cabe: deixa quebrar (igual à apresentação).
  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const fit = () => {
      for (const el of root.querySelectorAll<HTMLElement>('.aligned-line')) {
        el.classList.remove('aligned-wrap');
        if (el.scrollWidth > el.clientWidth + 1) el.classList.add('aligned-wrap');
      }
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
    const on = isSectionAligned(text, lineIndex);
    return (
      <button
        type="button"
        className={on ? 'align-toggle on' : 'align-toggle'}
        aria-pressed={on}
        title={on ? 'Trecho alinhado — toque pra voltar ao normal' : 'Alinhar os compassos do trecho em colunas'}
        onClick={() => onChange(setSectionAligned(text, lineIndex, !on))}
      >
        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
          <line x1="3" y1="6" x2="3" y2="18" />
          <line x1="12" y1="6" x2="12" y2="18" />
          <line x1="21" y1="6" x2="21" y2="18" />
          <polyline points="6 10 9 12 6 14" />
          <polyline points="15 10 18 12 15 14" />
        </svg>
        {on ? 'alinhado' : 'alinhar'}
      </button>
    );
  }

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
    <div className="chordpro-view chordpro-edit-view" ref={rootRef} style={fontVars}>
      {headerActions ? (
        <div className="view-title-row">
          <div className="view-title-text">
            <h2 className="view-title">{header.title || 'Sem título'}</h2>
            {header.artist && <p className="view-artist-line">{header.artist}</p>}
          </div>
          {headerActions}
        </div>
      ) : (
        <h2 className="view-title">{header.title || 'Sem título'}</h2>
      )}
      <p className="meta chordpro-edit-hint">Toque na letra para editar. Acordes e tags: use o código.</p>
      {onDone && (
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
              <span className={tagClassName(label)} data-section-tag={label}>
                {label}
              </span>
              {j === firstTag && alignButton(i)}
            </span>
          );

          // Tag + progressão, sem letra: rótulo e acordes lado a lado.
          const hasRealLyric = chunks.some((c) => c.kind === 'chord' && c.lyric.trim() !== '');
          if (hasTag && !hasRealLyric) {
            return (
              <p key={i} className="view-line">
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
              <div key={i} className="view-line chords-line aligned-line">
                {groups.map((g, k) => (
                  <div
                    key={k}
                    className="aligned-measure"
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
            <div key={i} className="view-line chords-line">
              {units.map((unit, u) => renderUnit(unit, u))}
            </div>
          );
        })}
      </div>
    </div>
  );
}
