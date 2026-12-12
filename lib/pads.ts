// Pads do modo Show: tipos compartilhados (cliente e servidor) e a lógica
// pura — diretivas na música, nomes de trecho e escolha do arquivo pelo tom.
//
// Na música, os pads ficam como diretivas no próprio ChordPro (somem da
// apresentação como qualquer outra diretiva):
//   {pad: Warm leve}                     → pad de base, toca a música toda
//   {pad_trecho: Refrão = Warm intenso}  → complemento, entra junto da base
//                                          ao tocar na tag do trecho

/** Um arquivo de áudio de um pad, gravado num tom. */
export interface PadFile {
  id: string;
  /** Tom em que o arquivo foi gravado (ex: "C", "F#", "Bb"). */
  key: string;
  /** URL no Vercel Blob; null enquanto o arquivo existe só no aparelho
   * em que foi carregado (ex: Blob ainda não configurado). */
  url: string | null;
  name: string;
  size: number;
  contentType: string;
  uploadedAt: number;
}

/** Um timbre de pad ("Warm leve", "Shimmer"...), com um arquivo por tom. */
export interface PadTimbre {
  id: string;
  name: string;
  files: PadFile[];
  createdAt: number;
}

export const PAD_KEYS = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];

const NOTE_INDEX: Record<string, number> = {
  C: 0, 'B#': 0, 'C#': 1, Db: 1, D: 2, 'D#': 3, Eb: 3, E: 4, Fb: 4, 'E#': 5, F: 5,
  'F#': 6, Gb: 6, G: 7, 'G#': 8, Ab: 8, A: 9, 'A#': 10, Bb: 10, B: 11, Cb: 11,
};

/** Semitom (0–11) da tônica de um tom ("Am", "F#m", "Bb" → raiz). */
export function keyPitch(key: string | undefined | null): number | null {
  if (!key) return null;
  const m = key.trim().match(/^([A-G])([#b]?)/);
  if (!m) return null;
  const pitch = NOTE_INDEX[m[1] + m[2]];
  return pitch === undefined ? null : pitch;
}

/**
 * Escolhe o arquivo do timbre pra tocar num tom: o do mesmo tom, se houver;
 * senão o mais próximo, com a transposição em semitons (-6..+6) que o
 * player aplica mudando a velocidade. Sem tom conhecido, toca o primeiro
 * arquivo sem transpor.
 */
export function pickPadFile(
  files: PadFile[],
  songKey: string | undefined | null
): { file: PadFile; semitones: number } | null {
  if (files.length === 0) return null;
  const target = keyPitch(songKey);
  if (target === null) return { file: files[0], semitones: 0 };
  let best: { file: PadFile; semitones: number } | null = null;
  for (const file of files) {
    const from = keyPitch(file.key);
    if (from === null) continue;
    let diff = (((target - from) % 12) + 12) % 12; // 0..11
    if (diff > 6) diff -= 12; // -5..6: o caminho mais curto
    // Empate: prefere transpor pra baixo (mais lento soa mais natural).
    const better =
      !best ||
      Math.abs(diff) < Math.abs(best.semitones) ||
      (Math.abs(diff) === Math.abs(best.semitones) && diff < best.semitones);
    if (better) best = { file, semitones: diff };
  }
  return best ?? { file: files[0], semitones: 0 };
}

/** Nome do trecho a partir do rótulo da tag: tira a progressão embutida
 * ("Intro - 1 | 4") e o número ("Verso 2" → "Verso"). */
export function sectionName(label: string): string {
  return label
    .split(/\s+-\s+|\[/)[0]
    .replace(/\s*\d+$/, '')
    .trim();
}

function norm(s: string): string {
  return s.normalize('NFD').replace(/\p{M}/gu, '').trim().toLowerCase();
}

export interface SongPads {
  /** Nome do timbre de base. */
  base: string | null;
  /** Complementos por trecho: nome do trecho (como escrito) → timbre. */
  sections: { section: string; pad: string }[];
}

const PAD_LINE = /^\s*\{pad:\s*(.*?)\s*\}\s*$/i;
const PAD_SECTION_LINE = /^\s*\{pad_trecho:\s*(.*?)\s*=\s*(.*?)\s*\}\s*$/i;

export function parseSongPads(chordpro: string): SongPads {
  const result: SongPads = { base: null, sections: [] };
  for (const line of chordpro.split('\n')) {
    const base = line.match(PAD_LINE);
    if (base) {
      if (base[1]) result.base = base[1];
      continue;
    }
    const sec = line.match(PAD_SECTION_LINE);
    if (sec && sec[1] && sec[2]) result.sections.push({ section: sec[1], pad: sec[2] });
  }
  return result;
}

/** Complemento do trecho tocado (pela tag), ou null se o trecho não tem. */
export function sectionPad(pads: SongPads, tagLabel: string): string | null {
  const name = norm(sectionName(tagLabel));
  const hit = pads.sections.find((s) => norm(sectionName(s.section)) === name);
  return hit ? hit.pad : null;
}

/** Grava os pads da música: troca as diretivas {pad}/{pad_trecho}
 * existentes pelas novas, logo depois das diretivas do cabeçalho. */
export function setSongPads(chordpro: string, pads: SongPads): string {
  const lines = chordpro
    .split('\n')
    .filter((l) => !PAD_LINE.test(l) && !PAD_SECTION_LINE.test(l));
  const directives: string[] = [];
  if (pads.base) directives.push(`{pad: ${pads.base}}`);
  for (const s of pads.sections) {
    if (s.section && s.pad) directives.push(`{pad_trecho: ${s.section} = ${s.pad}}`);
  }
  let insertAt = 0;
  while (insertAt < lines.length && /^\s*\{\w+:.*\}\s*$/.test(lines[insertAt])) insertAt++;
  lines.splice(insertAt, 0, ...directives);
  return lines.join('\n');
}

/** Trechos da música (nomes únicos, na ordem em que aparecem), pra montar a
 * lista de complementos na configuração. */
export function songSections(chordpro: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const line of chordpro.split('\n')) {
    if (/^\s*\{\w+:.*\}\s*$/.test(line)) continue;
    const m = line.match(/\{([^}:]+)\}/);
    if (!m) continue;
    const name = sectionName(m[1]);
    const key = norm(name);
    if (!name || seen.has(key)) continue;
    seen.add(key);
    out.push(name);
  }
  return out;
}

/** Procura o timbre pelo nome (sem diferenciar maiúsculas/acentos). */
export function findTimbre(timbres: PadTimbre[], name: string | null): PadTimbre | null {
  if (!name) return null;
  const n = norm(name);
  return timbres.find((t) => norm(t.name) === n) ?? null;
}

/** "↑2" / "↓3" pra transposição em semitons; vazio quando toca o original. */
export function transposeMark(semitones: number): string {
  if (semitones === 0) return '';
  return semitones > 0 ? `↑${semitones}` : `↓${-semitones}`;
}
