'use client';

import { useLayoutEffect, useRef } from 'react';
import { isSectionAligned, parseChordProHeader, setSectionAligned } from '@/lib/chordpro';
import type { EditCaret } from './ChordProView';
import { nashvilleToChord } from '@/lib/transpose';

const DIRECTIVE_LINE = /^\s*\{\w+:.*\}\s*$/;
const NBSP = ' ';

type Piece =
  | { kind: 'text'; seg: number; chord: string | null }
  | { kind: 'tag'; label: string };

/** Splits one ChordPro line into its source segments — text, `[chord]` and
 * `{tag}` alternate — and pairs each text segment with the chord right
 * before it. `seg` is the text's index in the segment list, so an edit maps
 * back to exactly that piece of the line. */
function linePieces(segments: string[]): Piece[] {
  const pieces: Piece[] = [];
  let pendingChord: string | null = null;
  segments.forEach((seg, i) => {
    if (seg.startsWith('[') && seg.endsWith(']')) {
      if (pendingChord !== null) pieces.push({ kind: 'text', seg: -1, chord: pendingChord });
      pendingChord = seg.slice(1, -1);
    } else if (seg.startsWith('{') && seg.endsWith('}')) {
      if (pendingChord !== null) pieces.push({ kind: 'text', seg: -1, chord: pendingChord });
      pendingChord = null;
      pieces.push({ kind: 'tag', label: seg.slice(1, -1) });
    } else if (seg !== '' || pendingChord !== null) {
      pieces.push({ kind: 'text', seg: i, chord: pendingChord });
      pendingChord = null;
    }
  });
  if (pendingChord !== null) pieces.push({ kind: 'text', seg: -1, chord: pendingChord });
  return pieces;
}

/**
 * Edição da letra direto na apresentação: mostra a música como na
 * visualização (acordes em cima, letra embaixo), mas cada trecho de letra é
 * editável. Ao sair de um trecho, só aquele pedaço da linha muda no código
 * ChordPro — acordes, tags e cabeçalho ficam como estão (pra mexer neles,
 * o editor de código).
 */
export default function ChordProEditView({
  text,
  viewKey,
  onChange,
  onDone,
  headerActions,
  initialCaret,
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
}) {
  const header = parseChordProHeader(text);
  const rootRef = useRef<HTMLDivElement>(null);

  // Toque longo na apresentação: foca o trecho tocado com o cursor no ponto
  // (no mesmo toque, por isso useLayoutEffect — o iOS abre o teclado).
  useLayoutEffect(() => {
    if (!initialCaret || !rootRef.current) return;
    const editables = [...rootRef.current.querySelectorAll<HTMLElement>('.chunk-editable')];
    const same = editables.filter((el) => (el.textContent ?? '') === initialCaret.seg);
    const target =
      same[initialCaret.occurrence] ??
      same[0] ??
      editables.find((el) => initialCaret.seg.trim() && (el.textContent ?? '').includes(initialCaret.seg.trim()));
    if (!target) return;
    target.focus();
    const textNode = target.firstChild;
    const selection = window.getSelection();
    if (textNode && selection) {
      const range = document.createRange();
      range.setStart(textNode, Math.min(initialCaret.offset, textNode.textContent?.length ?? 0));
      range.collapse(true);
      selection.removeAllRanges();
      selection.addRange(range);
    }
    target.scrollIntoView({ block: 'center' });
    // Só ao abrir.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const lines = text.split('\n');

  function displayChord(chord: string): string {
    const clean = chord.endsWith('.') ? chord.slice(0, -1) : chord;
    if (viewKey === 'graus' || clean.includes('|')) return clean;
    try {
      return nashvilleToChord(clean, viewKey);
    } catch {
      return clean;
    }
  }

  function commit(lineIndex: number, segments: string[], seg: number, value: string) {
    if (segments[seg] === value) return;
    const nextSegments = [...segments];
    nextSegments[seg] = value;
    const nextLines = [...lines];
    nextLines[lineIndex] = nextSegments.join('');
    onChange(nextLines.join('\n'));
  }

  return (
    <div className="chordpro-view chordpro-edit-view" ref={rootRef}>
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
      <p className="meta chordpro-edit-hint">
        Toque num trecho da letra para editar. Acordes e tags: use o código.
      </p>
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
          if (line.trim() === '') return <div key={i} className="view-blank" />;
          const segments = line.split(/(\[[^\]]*\]|\{[^}]*\})/);
          return (
            <div key={i} className="view-line chords-line">
              {linePieces(segments).map((piece, j) =>
                piece.kind === 'tag' ? (
                  <span className="chunk" key={j}>
                    <span className="chunk-chord">{NBSP}</span>
                    <span className="chunk-lyric chunk-tag-row">
                      <span className="chunk-tag">{piece.label}</span>
                      {/* Só na primeira tag da linha: alinhar os compassos
                          do trecho em colunas (liga/desliga). */}
                      {linePieces(segments).findIndex((p) => p.kind === 'tag') === j && (
                        <button
                          type="button"
                          className={
                            isSectionAligned(text, i) ? 'align-toggle on' : 'align-toggle'
                          }
                          aria-pressed={isSectionAligned(text, i)}
                          title={
                            isSectionAligned(text, i)
                              ? 'Trecho alinhado — toque pra voltar ao normal'
                              : 'Alinhar os compassos do trecho em colunas'
                          }
                          onClick={() => onChange(setSectionAligned(text, i, !isSectionAligned(text, i)))}
                        >
                          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                            <line x1="3" y1="6" x2="3" y2="18" />
                            <line x1="12" y1="6" x2="12" y2="18" />
                            <line x1="21" y1="6" x2="21" y2="18" />
                            <polyline points="6 10 9 12 6 14" />
                            <polyline points="15 10 18 12 15 14" />
                          </svg>
                          {isSectionAligned(text, i) ? 'alinhado' : 'alinhar'}
                        </button>
                      )}
                    </span>
                  </span>
                ) : (
                  <span className="chunk" key={j}>
                    <span
                      className={
                        piece.chord?.includes('|') ? 'chunk-chord chunk-chord-plain' : 'chunk-chord'
                      }
                    >
                      {piece.chord !== null ? displayChord(piece.chord) : NBSP}
                    </span>
                    {piece.seg >= 0 ? (
                      <span
                        // A key muda com o texto: depois de salvar, o trecho
                        // remonta com o valor novo em vez de brigar com o React.
                        key={`${i}-${piece.seg}-${segments[piece.seg]}`}
                        className="chunk-lyric chunk-editable"
                        contentEditable
                        suppressContentEditableWarning
                        spellCheck={false}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            (e.target as HTMLElement).blur();
                          }
                        }}
                        onBlur={(e) =>
                          commit(i, segments, piece.seg, (e.target as HTMLElement).textContent ?? '')
                        }
                      >
                        {segments[piece.seg]}
                      </span>
                    ) : (
                      <span className="chunk-lyric">{NBSP}</span>
                    )}
                  </span>
                )
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
