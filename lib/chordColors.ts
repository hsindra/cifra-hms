/** Cores dos acordes na apresentação (menu Configurações → "Cor das cifras"),
 * aplicadas via a custom property --chord-color. Fica fora de lib/store.ts
 * porque o cliente também precisa delas e store.ts puxa código só de servidor. */
export const CHORD_COLORS = {
  red: '#dc2626',
  orange: '#f97316',
  yellow: '#facc15',
  blue: '#60a5fa',
} as const;

export type ChordColor = keyof typeof CHORD_COLORS;

export function isChordColor(value: unknown): value is ChordColor {
  return typeof value === 'string' && value in CHORD_COLORS;
}
