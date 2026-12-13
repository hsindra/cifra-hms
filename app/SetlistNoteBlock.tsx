'use client';

import { useEffect, useRef, useState } from 'react';
import { NOTE_COLORS, NOTE_SIZES, type NoteColor, type NoteSize, type SetlistNote } from '@/lib/setlistNote';

const LONG_PRESS_MS = 450;

/**
 * Nota entre as músicas do setlist. Mostra o texto na cor e no tamanho
 * escolhidos; um toque longo abre a edição ali mesmo (texto, cor, tamanho,
 * apagar). Tudo salva sozinho — `onChange` é chamado a cada mudança.
 */
export default function SetlistNoteBlock({
  note,
  editing,
  onStartEdit,
  onChange,
  onClose,
  onDelete,
}: {
  note: SetlistNote;
  editing: boolean;
  onStartEdit: () => void;
  onChange: (note: SetlistNote) => void;
  onClose: () => void;
  onDelete: () => void;
}) {
  const color = NOTE_COLORS[note.color] ?? NOTE_COLORS.yellow;
  const style = {
    '--note-text': color.text,
    '--note-accent': color.accent,
    '--note-size': `${NOTE_SIZES[note.size] ?? 1.25}rem`,
  } as React.CSSProperties;

  // Toque longo (sem arrastar) → editar.
  const press = useRef<{ x: number; y: number; timer: ReturnType<typeof setTimeout>; armed: boolean } | null>(null);
  const [armed, setArmed] = useState(false);
  function cancel() {
    if (press.current) clearTimeout(press.current.timer);
    press.current = null;
    setArmed(false);
  }

  const areaRef = useRef<HTMLTextAreaElement>(null);
  const editRef = useRef<HTMLDivElement>(null);

  // Editando: tocar fora da nota fecha a edição (o que foi escrito já está
  // salvo).
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  useEffect(() => {
    if (!editing) return;
    const outside = (e: Event) => {
      if (!editRef.current?.contains(e.target as Node)) onCloseRef.current();
    };
    document.addEventListener('pointerdown', outside);
    return () => document.removeEventListener('pointerdown', outside);
  }, [editing]);
  useEffect(() => {
    const el = areaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${el.scrollHeight}px`;
  }, [note.text, note.size, editing]);

  if (editing) {
    return (
      <div className="setlist-note setlist-note-editing" style={style} ref={editRef}>
        <textarea
          ref={areaRef}
          className="setlist-note-input"
          value={note.text}
          placeholder="Escreva a nota"
          rows={2}
          autoFocus
          onChange={(e) => onChange({ ...note, text: e.target.value })}
        />
        <div className="setlist-note-tools">
          {(Object.keys(NOTE_COLORS) as NoteColor[]).map((c) => (
            <button
              key={c}
              type="button"
              className={c === note.color ? 'note-color on' : 'note-color'}
              style={{ background: NOTE_COLORS[c].accent }}
              aria-label={`Cor ${NOTE_COLORS[c].label}`}
              title={NOTE_COLORS[c].label}
              onClick={() => onChange({ ...note, color: c })}
            />
          ))}
          <span className="note-sizes" role="group" aria-label="Tamanho do texto">
            {(Object.keys(NOTE_SIZES) as NoteSize[]).map((sz) => (
              <button
                key={sz}
                type="button"
                className={sz === note.size ? 'on' : undefined}
                onClick={() => onChange({ ...note, size: sz })}
              >
                {sz.toUpperCase()}
              </button>
            ))}
          </span>
          <button
            type="button"
            className="note-tool note-tool-danger"
            aria-label="Apagar nota"
            title="Apagar nota"
            onClick={onDelete}
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <polyline points="3 6 5 6 21 6" />
              <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" />
            </svg>
          </button>
          <button type="button" className="note-tool" aria-label="Fechar" title="Fechar" onClick={onClose}>
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round">
              <line x1="18" y1="6" x2="6" y2="18" />
              <line x1="6" y1="6" x2="18" y2="18" />
            </svg>
          </button>
        </div>
      </div>
    );
  }

  return (
    <div
      className={armed ? 'setlist-note press-armed-note' : 'setlist-note'}
      style={style}
      title="Segure pra editar"
      onPointerDown={(e) => {
        if (e.button > 0) return;
        cancel();
        const timer = setTimeout(() => {
          if (press.current) {
            press.current.armed = true;
            setArmed(true);
          }
        }, LONG_PRESS_MS);
        press.current = { x: e.clientX, y: e.clientY, timer, armed: false };
      }}
      onPointerMove={(e) => {
        const p = press.current;
        if (p && Math.hypot(e.clientX - p.x, e.clientY - p.y) > 10) cancel();
      }}
      onPointerUp={() => {
        const fire = press.current?.armed;
        cancel();
        // Ao soltar (ainda no toque): o iOS deixa abrir o teclado.
        if (fire) onStartEdit();
      }}
      onPointerCancel={cancel}
      onContextMenu={(e) => e.preventDefault()}
    >
      <p className="setlist-note-text">{note.text || 'Nota vazia — segure pra editar'}</p>
    </div>
  );
}
