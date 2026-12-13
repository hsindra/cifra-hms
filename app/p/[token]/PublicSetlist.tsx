'use client';

import { useEffect, useRef } from 'react';
import ChordProView from '../../ChordProView';
import { CHORD_COLORS } from '@/lib/chordColors';
import type { Settings } from '@/lib/store';
import { NOTE_COLORS, NOTE_SIZES, type SetlistNote } from '@/lib/setlistNote';

export interface PublicSetlistItem {
  preferredKey: string;
  /** Nota entre as músicas (aí `song` é null). */
  note?: SetlistNote;
  song: { title: string; artist: string; chordpro: string; sourceUrl?: string } | null;
  grau: boolean;
  hideComments: boolean;
  percent: boolean;
}

/**
 * Setlist só pra ver (link público): capa com a lista numerada e as
 * músicas na apresentação configurada — sem busca, voltar, edição ou
 * configurações; os únicos botões são os do link da música e do Cifra Club.
 */
export default function PublicSetlist({
  name,
  items,
  settings,
}: {
  name: string;
  items: PublicSetlistItem[];
  settings: Settings;
}) {
  const blockRefs = useRef<Map<number, HTMLDivElement>>(new Map());
  const songCount = items.filter((it) => !it.note).length;
  let songNumber = 0;
  const numbers = items.map((it) => (it.note ? null : ++songNumber));

  // Mesmas preferências visuais do app (cor das cifras, brilho da letra,
  // tamanho do topo) — ver HomeShell.
  useEffect(() => {
    const root = document.documentElement;
    root.style.setProperty('--chord-color', CHORD_COLORS[settings.chordColor] ?? CHORD_COLORS.red);
    root.style.setProperty('--lyric-lightness', `${Math.round(settings.lyricWhite * 100)}%`);
    root.classList.toggle('header-standard', settings.headerSize === 'standard');
  }, [settings]);

  return (
    <main className="public-setlist">
      <div className="setlist-view">
        <div
          className={
            items.length > 0
              ? 'setlist-view-header setlist-hero-top has-list'
              : 'setlist-view-header setlist-hero-top'
          }
        >
          <div className="setlist-hero-title">
            <span className="setlist-hero-kicker">Setlist</span>
            <h1 className="setlist-view-name">{name}</h1>
            <span className="setlist-hero-count">
              {songCount === 1 ? '1 música' : `${songCount} músicas`}
            </span>
          </div>
        </div>
        {items.length > 0 && (
          <ul className="setlist-expanded-list setlist-toc setlist-hero-list">
            {items.map((item, i) =>
              item.note ? (
                <li key={i} className="setlist-toc-note-row">
                  <span className="setlist-toc-note-icon" aria-hidden="true">✎</span>
                  <button
                    type="button"
                    className="setlist-toc-title-btn setlist-toc-note"
                        style={{ '--note-text': (NOTE_COLORS[item.note.color] ?? NOTE_COLORS.yellow).text } as React.CSSProperties}
                    onClick={() =>
                      blockRefs.current.get(i)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
                    }
                  >
                    {item.note.text.split('\n')[0] || 'Nota'}
                  </button>
                </li>
              ) : (
              <li key={i}>
                <span className="setlist-toc-num">{numbers[i]}</span>
                <button
                  type="button"
                  className="setlist-toc-title-btn"
                  onClick={() =>
                    blockRefs.current.get(i)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
                  }
                >
                  {item.song?.title || 'Música removida'}
                  {item.song?.artist && <small className="setlist-toc-artist">{item.song.artist}</small>}
                </button>
                <span className="tom-select tom-select-sm">
                  <span className="tom-select-label">Tom</span>
                  <strong>{item.preferredKey}</strong>
                </span>
              </li>
              )
            )}
          </ul>
        )}
        {items.map((item, i) =>
          item.note ? (
            <div
              key={i}
              className="setlist-note-block"
              ref={(el) => {
                if (el) blockRefs.current.set(i, el);
                else blockRefs.current.delete(i);
              }}
            >
              <div
                className="setlist-note"
                style={
                  {
                    '--note-text': (NOTE_COLORS[item.note.color] ?? NOTE_COLORS.yellow).text,
                    '--note-accent': (NOTE_COLORS[item.note.color] ?? NOTE_COLORS.yellow).accent,
                    '--note-size': `${NOTE_SIZES[item.note.size] ?? 1.25}rem`,
                  } as React.CSSProperties
                }
              >
                <span className="setlist-note-kicker">Nota</span>
                <p className="setlist-note-text">{item.note.text}</p>
              </div>
            </div>
          ) : (
          <div
            key={i}
            className="setlist-song-block"
            ref={(el) => {
              if (el) blockRefs.current.set(i, el);
              else blockRefs.current.delete(i);
            }}
          >
            {item.song ? (
              <ChordProView
                text={item.song.chordpro}
                viewKey={item.grau ? 'graus' : item.preferredKey}
                preferredKey={item.preferredKey}
                sourceUrl={item.song.sourceUrl}
                lyricFontSize={settings.lyricFontSize}
                chordFontSize={settings.chordFontSize}
                tagFontSize={settings.tagFontSize}
                percentAsPrevious={item.percent}
                hideCommentsFixed={item.hideComments}
              />
            ) : (
              <div className="chordpro-view">
                <p className="meta">Música removida</p>
              </div>
            )}
          </div>
          )
        )}
      </div>
      <footer className="disclaimer">
        Uso pessoal/educacional. Letras e cifras pertencem aos respectivos autores e ao Cifra
        Club.
      </footer>
    </main>
  );
}
