// Nota entre as músicas de um setlist (ex: "Oração + ministração"): um item
// do setlist sem música, só com texto, cor e tamanho. Seguro pro cliente.

export const NOTE_COLORS = {
  yellow: { label: 'Amarelo', text: '#ffd866', accent: '#ffc400' },
  red: { label: 'Vermelho', text: '#ff8a8a', accent: '#ff6b6b' },
  green: { label: 'Verde', text: '#7ee2a8', accent: '#4cd68a' },
  blue: { label: 'Azul', text: '#8ec2ff', accent: '#4f9dff' },
  purple: { label: 'Roxo', text: '#cdb3ff', accent: '#b48cff' },
  gray: { label: 'Cinza', text: '#d6dae2', accent: '#aab1bf' },
} as const;

export type NoteColor = keyof typeof NOTE_COLORS;

export const NOTE_SIZES = { p: 1, m: 1.25, g: 1.6 } as const;
export type NoteSize = keyof typeof NOTE_SIZES;

export interface SetlistNote {
  id: string;
  text: string;
  color: NoteColor;
  size: NoteSize;
}

export function isNoteColor(v: unknown): v is NoteColor {
  return typeof v === 'string' && v in NOTE_COLORS;
}

export function isNoteSize(v: unknown): v is NoteSize {
  return typeof v === 'string' && v in NOTE_SIZES;
}

/** Valida/normaliza uma nota vinda do cliente; null se não for nota. */
export function parseNote(raw: unknown): SetlistNote | null {
  const n = raw as Partial<SetlistNote> | null;
  if (!n || typeof n !== 'object' || typeof n.id !== 'string' || !n.id) return null;
  return {
    id: n.id.slice(0, 64),
    text: typeof n.text === 'string' ? n.text.slice(0, 2000) : '',
    color: isNoteColor(n.color) ? n.color : 'yellow',
    size: isNoteSize(n.size) ? n.size : 'm',
  };
}
