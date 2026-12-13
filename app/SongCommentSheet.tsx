'use client';

import { useEffect, useRef, useState } from 'react';
import { getLeadingComment, setLeadingComment } from '@/lib/chordpro';

/** Comentário do início da música (ex: "Tom: E capo casa 4…"): lê e edita.
 * Salva sozinho enquanto digita — sem botão de salvar. */
export default function SongCommentSheet({
  title,
  text,
  onClose,
  onSave,
}: {
  title: string;
  text: string;
  onClose: () => void;
  onSave: (next: string) => void;
}) {
  const [draft, setDraft] = useState(() => getLeadingComment(text) ?? '');
  const [saved, setSaved] = useState(false);
  // Texto mais recente da música, pra cada gravação partir da anterior.
  const latest = useRef(text);
  const lastSaved = useRef(draft);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  function flush(value: string) {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    if (value.trim() === lastSaved.current.trim()) return;
    const next = setLeadingComment(latest.current, value);
    latest.current = next;
    lastSaved.current = value;
    onSave(next);
    setSaved(true);
  }

  function change(value: string) {
    setDraft(value);
    setSaved(false);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => flush(value), 700);
  }

  // Fechou com algo pendente: grava na hora.
  const draftRef = useRef(draft);
  draftRef.current = draft;
  useEffect(
    () => () => flush(draftRef.current),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  );

  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <div className="sheet" role="dialog" aria-label="Comentário da música" onClick={(e) => e.stopPropagation()}>
        <div className="sheet-head">
          <div>
            <p className="sheet-kicker">Comentário da música</p>
            <h3>{title}</h3>
          </div>
          <button type="button" className="view-action view-action-accent" aria-label="Fechar" onClick={onClose}>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
              <line x1="18" y1="6" x2="6" y2="18" />
              <line x1="6" y1="6" x2="18" y2="18" />
            </svg>
          </button>
        </div>
        <textarea
          className="comment-textarea"
          value={draft}
          placeholder="Ex: Tom E, capo na 4ª casa, posição de C…"
          onChange={(e) => change(e.target.value)}
        />
        <div className="sheet-actions">
          <span className="sheet-saved">{saved ? 'Salvo ✓' : ''}</span>
          <button type="button" onClick={onClose}>
            Pronto
          </button>
        </div>
      </div>
    </div>
  );
}
