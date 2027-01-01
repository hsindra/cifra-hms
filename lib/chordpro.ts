import { chordToNashville, nashvilleToChord } from './transpose.ts';

/** One chord as Cifra Club writes it: root + accidental, an optional
 * quality, then any run of extensions — including the Brazilian "7M"
 * (major 7th), "M7", "7+", "°", "4", "9", "add9", "(9)", "(b5)" — and an
 * optional slash bass. E.g. "B7M", "C#m7(b5)", "A7M/C#", "E°", "G7+". */
export const CHORD_TOKEN = new RegExp(
  '^[A-G](#|b)?(maj|min|dim|aug|m)?' +
    '(\\d{1,2}M?|M\\d{0,2}|maj\\d{0,2}|sus\\d?|add\\d{1,2}|dim|aug|[+°º-]|\\([^)]*\\))*' +
    '(/[A-G](#|b)?m?)?$'
);

const METADATA_LINE = /^\s*(Tom\s*:|Capotraste\b|Afina[cç][aã]o\s*:)/i;

/** A whole line wrapped in a single pair of brackets, e.g. "[Intro]" or
 * "[Primeira Parte]" — how Cifra Club marks section labels. Distinguished
 * from a real bracketed chord (which the caller checks separately) so
 * `[E]` on its own line isn't mistaken for a section marker. */
const SECTION_LABEL_LINE = /^\[([^\]]+)\]$/;

/** One string of an ASCII guitar-tab block, e.g. "e|--0---2----3--|" or
 * "E|-----------------|". Requires the leading string-letter (EADGBe, the
 * standard tuning) plus a run of tab notation — including technique letters
 * (h/p hammer-on/pull-off, b/r bend/release, s slide, t tap) — so a stray
 * lyric/chord line starting with one of those letters isn't mistaken for tab. */
const TAB_LINE_RE = /^\s*[eEADGB]\|[-\d/\\~hpxbrst() ]{4,}\|?\s*$/;

/** A Cifra Club section label introducing a tab block, e.g. "[Tab - Intro]"
 * or "[Tab - Solo Intro]" — dropped along with its tab lines so it doesn't
 * end up as an orphaned, content-less header. */
const TAB_SECTION_LABEL_RE = /^\[\s*tab\b[^\]]*\]\s*$/i;

/** Strips ASCII guitar-tab blocks (and their "[Tab - ...]" labels) out of raw
 * Cifra Club text, leaving chords/lyrics untouched — used when the user opts
 * into "eliminar tablaturas" on import (see app/api/search/route.ts). */
export function removeTablature(rawText: string): string {
  const lines = rawText.replace(/\r\n/g, '\n').split('\n');
  const out: string[] = [];
  let i = 0;
  while (i < lines.length) {
    if (TAB_SECTION_LABEL_RE.test(lines[i])) {
      i += 1; // drop the label itself; any tab lines below are handled next
      continue;
    }
    if (TAB_LINE_RE.test(lines[i])) {
      let j = i + 1;
      while (j < lines.length && TAB_LINE_RE.test(lines[j])) j += 1;
      i = j; // one or more consecutive string lines — skip them all
      continue;
    }
    out.push(lines[i]);
    i += 1;
  }
  return out.join('\n').replace(/\n{3,}/g, '\n\n');
}

/** "(" e ")" soltos ou grudados no acorde — "( G#m B/D# E )", "(G#m E)" —
 * marcam uma repetição instrumental; não impedem a linha de ser de acordes. */
function stripParens(w: string): string {
  return w.replace(/^\(+/, '').replace(/\)+$/, '');
}

function isChordLine(line: string): boolean {
  const words = line.match(/\S+/g);
  if (!words || words.length === 0) return false;
  const chords = words.map(stripParens).filter(Boolean);
  return chords.length > 0 && chords.every((w) => CHORD_TOKEN.test(w));
}

/** Os acordes da linha, sem os parênteses. */
function chordsOfLine(line: string): string[] {
  return (line.match(/\S+/g) ?? []).map(stripParens).filter(Boolean);
}

/** A chord with nothing after it on the line (end of line right after the
 * closing bracket) would otherwise produce an empty lyric chunk, and
 * ChordProView's beat-mark underline has nothing to underline for an empty
 * chunk — pad it with two spaces so the mark still has something to render. */
function padTrailingChord(line: string): string {
  return line.endsWith(']') ? `${line}  ` : line;
}

/** Linha só de acordes → "[A] [B]". Parênteses de repetição ("( A B )")
 * saem: com eles a linha virava letra e os acordes ficavam embolados. */
function chordLineToBracketed(line: string): string {
  // 3 espaços entre os acordes: com 1 só, eles saíam colados ("6m1/3").
  return chordsOfLine(line)
    .map((w) => `[${w}]`)
    .join('   ');
}

function mergeChordAndLyric(chordLine: string, lyricLine: string): string {
  const matches = [...chordLine.matchAll(/\S+/g)];
  let result = lyricLine;
  let offset = 0;
  for (const m of matches) {
    const chord = stripParens(m[0]);
    if (!chord) continue;
    const col = (m.index ?? 0) + m[0].indexOf(chord) + offset;
    if (col > result.length) {
      result += ' '.repeat(col - result.length);
    }
    const insertion = `[${chord}]`;
    result = result.slice(0, col) + insertion + result.slice(col);
    offset += insertion.length;
  }
  return result;
}

/** "[Intro] A  Em7  G  D" — a section label followed by its chords on the
 * same line (how Cifra Club writes intros/instrumental parts). */
const LABELED_CHORD_LINE = /^\s*\[([^\]]+)\]\s+(\S.*)$/;

/** "Intro: D D Bm Bm" — the same, written with a colon instead of brackets
 * (metadata like "Tom: D" is filtered out before this is checked). */
const COLON_CHORD_LINE = /^\s*([A-Za-zÀ-ÿ][^:[\]{}]{0,30}?)\s*:\s*(\S.*)$/;

function labeledChordLine(line: string): { label: string; chords: string[] } | null {
  const m = line.match(LABELED_CHORD_LINE) ?? line.match(COLON_CHORD_LINE);
  if (!m || CHORD_TOKEN.test(m[1]) || !isChordLine(m[2])) return null;
  return { label: m[1].trim(), chords: chordsOfLine(m[2]) };
}

function isSectionStart(line: string): boolean {
  const label = line.trim().match(SECTION_LABEL_LINE);
  return (!!label && !CHORD_TOKEN.test(label[1])) || labeledChordLine(line) !== null;
}

const MAX_PROGRESSION_CHORDS = 8;

/** One cycle of a section's chord progression for its tag: the chords in
 * order (repeats in a row collapsed) up to where the first chord comes back,
 * e.g. A F#m D A F#m D2 A → A | F#m | D. */
function sectionProgression(chords: string[]): string[] {
  const seq = chords.filter((c, i) => c !== chords[i - 1]);
  const cycle = seq.indexOf(seq[0], 1);
  return seq.slice(0, cycle > 0 ? cycle : seq.length).slice(0, MAX_PROGRESSION_CHORDS);
}

/** "{Primeira Parte}[ A | F#m | D ]" — the same tag-with-progression shape
 * used in hand-written songs, which ChordProView renders as one badge
 * ("Primeira Parte - 1 | 6m | 4"). A single chord can't use the "|" form
 * (see TAG_CHORD_BRACKET), so it stays a separate chord chunk. */
function tagWithProgression(label: string, chords: string[]): string {
  if (chords.length === 0) return `{${label}}`;
  if (chords.length === 1) return `{${label}} [${chords[0]}]`;
  return `{${label}}[ ${chords.join(' | ')} ]`;
}

/** A `{tag}` line whose rest is empty or only chord brackets — "{Verso}",
 * "{Refrão}[ 4 | 5 ]", "{Intro} [1] [%]" — i.e. a section header whose
 * progression the "acordes nas tags" button may (re)write. */
const TAG_HEADER_LINE = /^\s*\{([^:{}]+)\}((?:\s*\[[^\]]*\])*)\s*$/;

/** A stanza longer than this closes its cycle here (see addSectionProgressions). */
const TAG_CYCLE_CHORDS = 4;

/** For the "acordes nas tags" button: (re)writes every section header's
 * progression from its section's first stanza — the bracketed chords from
 * the tag down to the first blank line (or the next tag), repeats in a row
 * collapsed, at most 4 (the cycle) — as "{Tag}[ 1 | 6m | 4 | 1 ]",
 * replacing any chords already after the tag. "%" and chords with a "." are
 * skipped. A tag followed by lyrics on its line, or whose section has no
 * chords, is left as is. Works on graus or concrete chords alike. */
export function addSectionProgressions(chordpro: string): string {
  const lines = chordpro.split('\n');
  const isTagLine = (l: string) => /^\s*\{[^:{}]+\}/.test(l);
  return lines
    .map((line, i) => {
      const tag = line.match(TAG_HEADER_LINE);
      if (!tag) return line;
      const chords: string[] = [];
      for (let j = i + 1; j < lines.length && !isTagLine(lines[j]); j++) {
        if (DIRECTIVE_LINE.test(lines[j])) continue;
        // Linha em branco fecha a estrofe — só as em branco logo após a tag
        // (antes de qualquer acorde) são puladas.
        if (lines[j].trim() === '') {
          if (chords.length) break;
          continue;
        }
        for (const m of lines[j].matchAll(/\[([^\]|]+)\]/g)) {
          const chord = m[1].trim();
          if (chord && chord !== '%' && !chord.includes('.')) chords.push(chord);
        }
      }
      if (chords.length === 0) return line;
      const progression = chords.filter((c, k) => c !== chords[k - 1]);
      return tagWithProgression(tag[1].trim(), progression.slice(0, TAG_CYCLE_CHORDS));
    })
    .join('\n');
}

/**
 * Converts "chords-above-lyrics" plain text (the format Cifra Club renders
 * inside its <pre> block) into a ChordPro-annotated body.
 */
export function chordsOverLyricsToChordPro(rawText: string): string {
  const lines = rawText.replace(/\r\n/g, '\n').split('\n');
  const out: string[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (METADATA_LINE.test(line)) {
      i += 1;
      continue;
    }
    const labeled = labeledChordLine(line);
    if (labeled) {
      out.push(tagWithProgression(labeled.label, labeled.chords));
      i += 1;
      continue;
    }
    const sectionMatch = line.trim().match(SECTION_LABEL_LINE);
    if (sectionMatch && !CHORD_TOKEN.test(sectionMatch[1])) {
      const sectionChords: string[] = [];
      for (let j = i + 1; j < lines.length && !isSectionStart(lines[j]); j++) {
        if (isChordLine(lines[j])) sectionChords.push(...chordsOfLine(lines[j]));
      }
      out.push(tagWithProgression(sectionMatch[1], sectionProgression(sectionChords)));
      i += 1;
      continue;
    }
    if (isChordLine(line)) {
      const next = lines[i + 1];
      if (next !== undefined && next.trim() !== '' && !isChordLine(next)) {
        out.push(padTrailingChord(mergeChordAndLyric(line, next)));
        i += 2;
        continue;
      }
      out.push(padTrailingChord(chordLineToBracketed(line)));
      i += 1;
      continue;
    }
    out.push(line);
    i += 1;
  }
  return (
    out
      .join('\n')
      .replace(/\n{3,}/g, '\n\n')
      // Trim only leading/trailing blank lines, not padTrailingChord's
      // spaces if a padded chord line ends up being the very last line.
      .replace(/^\n+|\n+$/g, '') + '\n'
  );
}

export interface SongMeta {
  title: string;
  artist: string;
  key?: string;
  /** Tom menor original da música, quando `key` já é o relativo maior
   * substituto (ver relativeMajorKey em lib/transpose.ts) — só guardado
   * para mostrar o disclaimer na visualização, nunca usado em conversão. */
  originalMinorKey?: string;
  capo?: string;
  sourceUrl?: string;
  /** `key` foi deduzido pelos acordes (a página não informava o tom). */
  keyInferred?: boolean;
}

/** Joins each section's lines into one, so the view wraps them only where
 * they overflow the frame (between words) instead of at Cifra Club's short
 * line breaks — applied on demand by the "juntar linhas" button in the code
 * view. Sections are delimited by `{tag}` lines, which stay on their own
 * line with a blank line before them; `{key: ...}`-style directives also
 * stay on their own lines. */
export function flowSections(body: string): string {
  const out: string[] = [];
  let paragraph: string[] = [];
  const flush = () => {
    if (paragraph.length) out.push(paragraph.join(' '));
    paragraph = [];
  };
  for (const line of body.split('\n')) {
    if (line.trim() === '') continue;
    if (DIRECTIVE_LINE.test(line)) {
      flush();
      out.push(line.trimEnd());
      continue;
    }
    if (/^\s*\{[^:{}]+\}/.test(line)) {
      flush();
      if (out.length) out.push('');
      out.push(line.trimEnd());
      continue;
    }
    paragraph.push(paragraph.length ? line.trim() : line.trimEnd());
  }
  flush();
  return out.join('\n') + '\n';
}

export function buildChordPro(meta: SongMeta, rawCifraText: string): string {
  // Acordes no começo da sílaba, não na vogal (ver moveChordsToSyllableStart).
  // Sem as linhas vazias entre as linhas da letra (ver removeBlankLines).
  const body = removeBlankLines(moveChordsToSyllableStart(chordsOverLyricsToChordPro(rawCifraText)));
  const header: string[] = [];
  header.push(`{title: ${meta.title}}`);
  header.push(`{artist: ${meta.artist}}`);
  if (meta.key) header.push(`{key: ${meta.key}}`);
  if (meta.originalMinorKey) header.push(`{originalkey: ${meta.originalMinorKey}}`);
  if (meta.capo) header.push(`{capo: ${meta.capo}}`);
  if (meta.sourceUrl) header.push(`{comment: Fonte - ${meta.sourceUrl}}`);
  if (meta.keyInferred) {
    header.push(`{comment: <Tom ${meta.key} deduzido pelos acordes - o Cifra Club não informava o tom>}`);
  }
  return `${header.join('\n')}\n\n${body}`;
}

export interface ChordProHeader {
  title?: string;
  artist?: string;
  /** Fórmula de compasso, ex: "6/8" — {tempo: 6/8} ou {time: 6/8}. */
  time?: string;
  key?: string;
  /** Presente só quando a música foi detectada num tom menor e reapresentada
   * no relativo maior (`key`) — ver SongMeta.originalMinorKey acima. */
  originalMinorKey?: string;
  capo?: string;
  /** Link da música no YouTube/Spotify — diretiva {link_musica: URL}. */
  musicLink?: string;
  comments: string[];
}

const DIRECTIVE_LINE = /^\s*\{(\w+):\s*(.*)\}\s*$/;

/** Reads the {title}/{artist}/{key}/{originalkey}/{capo}/{comment}
 * directives out of a ChordPro document, wherever they are — useful so that
 * editing the header directly in the raw text stays the single source of
 * truth. */
export function parseChordProHeader(text: string): ChordProHeader {
  const header: ChordProHeader = { comments: [] };
  for (const line of text.split('\n')) {
    const m = line.match(DIRECTIVE_LINE);
    if (!m) continue;
    const [, directive, value] = m;
    const trimmed = value.trim();
    switch (directive.toLowerCase()) {
      case 'title':
        header.title = trimmed;
        break;
      case 'artist':
        header.artist = trimmed;
        break;
      case 'tempo':
      case 'time':
        if (trimmed) header.time = trimmed;
        break;
      case 'key':
        header.key = trimmed;
        break;
      case 'originalkey':
        header.originalMinorKey = trimmed;
        break;
      case 'capo':
        header.capo = trimmed;
        break;
      case 'comment':
        header.comments.push(trimmed);
        break;
      case 'link_musica':
        if (trimmed) header.musicLink = trimmed;
        break;
    }
  }
  return header;
}

/** Matches either a `[Chord]` token or a brace tag with no `directive:`
 * prefix, e.g. "{Intro}" or "{Refrão}" (as opposed to a `{key: ...}`-style
 * header directive). Captured with a global flag so a line can be split
 * into chord/tag/lyric pieces in source order, e.g.
 * "{Intro} [1] [%] [4] [%]" or "[1] [%] {Verso 1}". */
const CHORD_OR_TAG_TOKEN = /(\[[^\]]+\]|\{[^:{}]+\})/g;

export type ChordProChunk =
  | { kind: 'chord'; chord: string | null; lyric: string }
  | { kind: 'tag'; label: string };
export type ChordProBodyLine =
  | { type: 'chords'; chunks: ChordProChunk[] }
  | { type: 'text'; text: string }
  | { type: 'blank' };

/** A body line that's nothing but a single `{tag}` — no chords, no lyrics. */
function isTagOnlyLine(
  line: ChordProBodyLine
): line is { type: 'chords'; chunks: [{ kind: 'tag'; label: string }] } {
  return line.type === 'chords' && line.chunks.length === 1 && line.chunks[0].kind === 'tag';
}

/** A body line that's purely chords with no lyric text attached — an
 * instrumental progression like "[1] [%] [4] [%]" rather than chords over
 * a sung line. */
function isChordOnlyLine(
  line: ChordProBodyLine
): line is { type: 'chords'; chunks: ChordProChunk[] } {
  return (
    line.type === 'chords' &&
    line.chunks.length > 0 &&
    line.chunks.every((c) => c.kind === 'chord' && c.lyric.trim() === '')
  );
}

/** A lone {tag} line sitting directly next to a chord-only line reads better
 * joined onto one visual row than stacked — e.g. "[1] [%] [4] [%]" followed
 * by "{Verso 1}" becomes one "1 | % | 4 | %   Verso 1" line (and the same
 * joined either way round, tag-then-chords or chords-then-tag — ChordPro
 * exports from Cifra Club put the progression before the label). Only these
 * two exact shapes qualify: a bare tag and a line with no free lyric text,
 * so a tag sitting above/below an actual sung line is left alone. */
function mergeAdjacentTagAndChordLines(lines: ChordProBodyLine[]): ChordProBodyLine[] {
  const merged: ChordProBodyLine[] = [];
  for (let i = 0; i < lines.length; i++) {
    const cur = lines[i];
    const next = lines[i + 1];
    if (next && isTagOnlyLine(cur) && isChordOnlyLine(next)) {
      merged.push({
        type: 'chords',
        chunks: [...cur.chunks, { kind: 'chord', chord: null, lyric: ' ' }, ...next.chunks],
      });
      i += 1;
      continue;
    }
    if (next && isChordOnlyLine(cur) && isTagOnlyLine(next)) {
      merged.push({
        type: 'chords',
        chunks: [...cur.chunks, { kind: 'chord', chord: null, lyric: ' ' }, ...next.chunks],
      });
      i += 1;
      continue;
    }
    merged.push(cur);
  }
  return merged;
}

/** Placeholder for a real newline that falls inside a `<...>` annotation, so
 * the line-splitting below doesn't break a multi-line annotation (e.g. a
 * long performance note) into separate, unrecognizable lines. Restored back
 * to a line break at render time — see ANNOTATION_NEWLINE usage in
 * ChordProView. U+2028 (line separator) is used since it never otherwise
 * appears in these documents. */
export const ANNOTATION_NEWLINE = String.fromCharCode(0x2028);

function protectAnnotationNewlines(text: string): string {
  return text.replace(/<[^>]*>/g, (m) => m.replace(/\n/g, ANNOTATION_NEWLINE));
}

/** A `{tag}` followed — glued or with any run of same-line whitespace in
 * between (regular space/tab, but also e.g. a non-breaking space pasted in
 * from Notion/Docs) — by a single `[progression]` bracket containing a
 * "|", e.g. "{Refrão}[ 4 | 2m | 1 | 6m ]" or "{Ponte} [ 47M | 54 | 6m7 |
 * 3m7 ]" — reads better as one badge than a tag pill glued to a separate
 * chord chunk, so it's folded into the tag's own label: "{Ponte - 47M | 54
 * | 6m7 | 3m7 }" (the tag-label extraction below trims it either way, so
 * the trailing space doesn't end up in the rendered badge). Requiring the
 * "|" is what keeps this from also swallowing "{Intro} [1] [%]" — real
 * separate chord tokens, not one progression bracket, must stay alone.
 * `[^\S\r\n]` is "whitespace that isn't a line break" — covers Unicode
 * spaces (nbsp included) without letting the match cross lines. */
const TAG_CHORD_BRACKET = /\{([^:{}]+)\}[^\S\r\n]*\[([^\]]*\|[^\]]*)\]/g;

function mergeTagWithChordBracket(text: string): string {
  return text.replace(
    TAG_CHORD_BRACKET,
    (_, tag: string, content: string) => `{${tag} - ${content.replace(/^\s+/, '')}}`
  );
}

/** Splits a ChordPro body into lines ready for a "chords above lyrics"
 * rendering: each chunk pairs a chord with the syllable/word it sits above.
 * `{tag}` tokens become their own chunk (rendered plain, not as a chord)
 * without ever inserting a line break the source didn't already have —
 * line breaks are entirely up to how the ChordPro text is written. */
export function parseChordProBody(text: string): ChordProBodyLine[] {
  const result: ChordProBodyLine[] = [];
  for (const line of protectAnnotationNewlines(mergeTagWithChordBracket(text)).split('\n')) {
    if (DIRECTIVE_LINE.test(line)) continue;
    if (line.trim() === '') {
      result.push({ type: 'blank' });
      continue;
    }
    if (!line.includes('[') && !/\{[^:{}]+\}/.test(line)) {
      result.push({ type: 'text', text: line });
      continue;
    }
    const chunks: ChordProChunk[] = [];
    let pendingChord: string | null = null;
    const flushPendingChord = () => {
      if (pendingChord !== null) {
        chunks.push({ kind: 'chord', chord: pendingChord, lyric: '' });
        pendingChord = null;
      }
    };
    for (const part of line.split(CHORD_OR_TAG_TOKEN)) {
      if (part === '') continue;
      const chordMatch = part.match(/^\[([^\]]+)\]$/);
      if (chordMatch) {
        flushPendingChord();
        pendingChord = chordMatch[1];
        continue;
      }
      const tagMatch = part.match(/^\{([^:{}]+)\}$/);
      if (tagMatch) {
        flushPendingChord();
        chunks.push({ kind: 'tag', label: tagMatch[1].trim() });
        continue;
      }
      chunks.push({ kind: 'chord', chord: pendingChord, lyric: part });
      pendingChord = null;
    }
    flushPendingChord();
    result.push({ type: 'chords', chunks });
  }
  return mergeAdjacentTagAndChordLines(result);
}

const CHORD_BRACKET = /\[([^\]]+)\]/g;

/** Rewrites every `[Chord]` token in a ChordPro document into its Nashville
 * Number equivalent relative to `key`. Directives, lyrics and blank lines are
 * left untouched — only the bracketed chord tokens change. */
/** Applies `convert` to a bracket's chord — or to each chord of a "|"
 * progression bracket like "[ A | F#m | D ]", keeping its spacing. */
function convertBracket(token: string, convert: (chord: string) => string): string {
  if (!token.includes('|')) return convert(token);
  return token
    .split('|')
    .map((part) => part.replace(/\S+/, (chord) => convert(chord)))
    .join('|');
}

export function convertChordProToNashville(chordpro: string, key: string): string {
  return chordpro.replace(
    CHORD_BRACKET,
    (_, token) => `[${convertBracket(token, (c) => chordToNashville(c, key))}]`
  );
}

/** Inverse of convertChordProToNashville: rewrites every `[degree]` token
 * back into a concrete chord for `key`. */
export function convertChordProFromNashville(chordpro: string, key: string): string {
  return chordpro.replace(
    CHORD_BRACKET,
    (_, token) => `[${convertBracket(token, (c) => nashvilleToChord(c, key))}]`
  );
}

const SECTION_CAPS_WORDS = 2;
const WORD_CHAR = /[\p{L}\p{N}_'’-]/u;
const TAG_TOKEN = /\{[^:{}]+\}/;

/** Uppercases the lyric letters of one line, skipping `[chords]`, `{tags}`
 * and `<notes>`, until `wordsLeft` words are done. A chord inside a word
 * ("Da[4]nçaremos") doesn't split it. Returns the new line and how many
 * words are still left to uppercase. */
function uppercaseLeadingWords(line: string, wordsLeft: number): { line: string; wordsLeft: number } {
  let out = '';
  let inWord = false;
  let i = 0;
  while (i < line.length) {
    const ch = line[i];
    const close = ch === '[' ? ']' : ch === '{' ? '}' : ch === '<' ? '>' : null;
    if (close) {
      const end = line.indexOf(close, i);
      const stop = end === -1 ? line.length : end + 1;
      out += line.slice(i, stop);
      // Acorde no meio da palavra não a quebra; tag e anotação quebram.
      if (ch !== '[' && inWord) {
        inWord = false;
        wordsLeft -= 1;
      }
      i = stop;
      continue;
    }
    if (WORD_CHAR.test(ch)) {
      inWord = true;
      out += wordsLeft > 0 ? ch.toLocaleUpperCase('pt-BR') : ch;
    } else {
      if (inWord) wordsLeft -= 1;
      inWord = false;
      out += ch;
    }
    i += 1;
  }
  if (inWord) wordsLeft -= 1;
  return { line: out, wordsLeft: Math.max(0, wordsLeft) };
}

/** Whether a line has lyric text to count words from — not a directive, a
 * guitar-tab line, or a line of only chords/tags/notes. */
function hasLyricText(line: string): boolean {
  if (DIRECTIVE_LINE.test(line) || TAB_LINE_RE.test(line)) return false;
  const text = line.replace(/\[[^\]]*\]|\{[^}]*\}|<[^>]*>/g, '');
  return /[\p{L}]/u.test(text);
}

/** Puts the first two lyric words of every part of the song in uppercase —
 * a part starts at each `{tag}` (Verso, Refrão, Ponte...); in a song with no
 * tags at all, at each stanza (after a blank line). Chords, tags, notes,
 * directives and tab lines are left untouched. Idempotent. */
export function uppercaseSectionStarts(chordpro: string): string {
  const lines = chordpro.split('\n');
  const hasTags = lines.some((l) => !DIRECTIVE_LINE.test(l) && TAG_TOKEN.test(l));
  let wordsLeft = hasTags ? 0 : SECTION_CAPS_WORDS;
  return lines
    .map((line) => {
      if (DIRECTIVE_LINE.test(line)) return line;
      if (hasTags) {
        const tag = line.match(TAG_TOKEN);
        if (tag) {
          // Conta só o que vem depois da tag na mesma linha.
          wordsLeft = SECTION_CAPS_WORDS;
          const cut = tag.index! + tag[0].length;
          const rest = uppercaseLeadingWords(line.slice(cut), wordsLeft);
          wordsLeft = rest.wordsLeft;
          return line.slice(0, cut) + rest.line;
        }
      } else if (line.trim() === '') {
        wordsLeft = SECTION_CAPS_WORDS;
        return line;
      }
      if (wordsLeft === 0 || !hasLyricText(line)) return line;
      const res = uppercaseLeadingWords(line, wordsLeft);
      wordsLeft = res.wordsLeft;
      return res.line;
    })
    .join('\n');
}

const VOWEL = /[aeiouáéíóúâêôãõàüy]/i;
const LETTER = /\p{L}/u;
/** Two-consonant syllable onsets in Portuguese: consonant + l/r, and the
 * digraphs ch/lh/nh. */
const ONSET_CLUSTER = /^(?:[bcdfgkptv][lr]|[cln]h)$/i;

/** How many letters before a mid-word chord belong to the syllable the chord
 * should start: "D[1]ia" → 1 (D), "tr[2m]ans" → 2 (tr), "qu[1]ero" → 2
 * (qu), "fest[1]a" → 1 (t). 0 when the chord already starts the syllable. */
function syllableOnsetLength(before: string): number {
  const c1 = before.at(-1) ?? '';
  const c0 = before.at(-2) ?? '';
  if (!LETTER.test(c1)) return 0;
  if (/u/i.test(c1) && /[qg]/i.test(c0)) return 2;
  if (VOWEL.test(c1)) return 0;
  if (LETTER.test(c0) && !VOWEL.test(c0) && ONSET_CLUSTER.test(c0 + c1)) return 2;
  return 1;
}

/** Ditongo decrescente (mesma sílaba): vogal + i/u ("ei", "ou", "éu"),
 * ou os nasais "ão", "õe", "ãe". "ia", "ua"… (hiato: "di-a") não contam. */
function isFallingDiphthong(v1: string, v2: string): boolean {
  if (/^[aeoáéóâêô]$/i.test(v1) && /^[iu]$/i.test(v2)) return true;
  if (/^[ui]$/i.test(v1) && /^[iu]$/i.test(v2) && v1.toLowerCase() !== v2.toLowerCase()) return true;
  return /^[ãõ]$/i.test(v1) && /^[oe]$/i.test(v2);
}

/** Cifra Club puts chords over the vowel ("D[1]ia", "desesper[4]ados");
 * moves each chord sitting right before a vowel inside a word back to the
 * start of its syllable ("[1]Dia", "desespe[4]rados"). Chords before a
 * consonant, at a word start or after another chord stay where they are.
 * Directives are untouched. Idempotent. */
export function moveChordsToSyllableStart(chordpro: string): string {
  return chordpro
    .split('\n')
    .map((line) => {
      if (DIRECTIVE_LINE.test(line) || !line.includes('[')) return line;
      // Pedaços alternados: texto, [acorde], texto, [acorde], ...
      const parts = line.split(/(\[[^\]]*\])/);
      for (let i = 1; i < parts.length; i += 2) {
        const before = parts[i - 1];
        const after = parts[i + 1] ?? '';
        if (/\|/.test(parts[i])) continue;
        // Não atravessa outro acorde/tag/anotação no texto de antes.
        const word = before.replace(/.*[\]}>]/, '');
        // Acorde na consoante que FECHA a sílaba ("Senho[5]r", "Jesu[1]s",
        // "fe[1]sta", "a[4]s"): volta pro começo dessa sílaba ("Se[5]nhor",
        // "Je[1]sus", "[1]festa", "[4]as"). Consoante que abre a próxima
        // sílaba ("a[1]bra", "ma[1]nhã", "a[1]sas") fica.
        const c0 = after[0] ?? '';
        const c1 = after[1] ?? '';
        const c2 = after[2] ?? '';
        const opensSyllable =
          (LETTER.test(c1) && VOWEL.test(c1)) ||
          (ONSET_CLUSTER.test(c0 + c1) && VOWEL.test(c2));
        if (LETTER.test(c0) && !VOWEL.test(c0) && !opensSyllable) {
          // Vogal(is) da sílaba antes da consoante: 1, ou 2 num ditongo.
          const v1 = word.at(-1) ?? '';
          const v0 = word.at(-2) ?? '';
          if (!VOWEL.test(v1)) continue;
          const vowels = VOWEL.test(v0) && isFallingDiphthong(v0, v1) ? 2 : 1;
          const n = vowels + syllableOnsetLength(word.slice(0, -vowels));
          if (before.length === n && i > 1) continue;
          parts[i - 1] = before.slice(0, -n);
          parts[i + 1] = before.slice(-n) + after;
          continue;
        }
        if (!VOWEL.test(c0)) continue;
        // Acorde no meio de um ditongo ("louvare[1]i", "Se[1]u"): a vogal de
        // antes é da mesma sílaba — volta até o começo dela ("louva[1]rei").
        const n = isFallingDiphthong(word.at(-1) ?? '', after[0])
          ? 1 + syllableOnsetLength(word.slice(0, -1))
          : syllableOnsetLength(word);
        if (n === 0) continue;
        // Colaria em outro acorde ("[1]D[4]ia") — deixa como está.
        if (before.length === n && i > 1) continue;
        parts[i - 1] = before.slice(0, -n);
        parts[i + 1] = before.slice(-n) + after;
      }
      // Acorde seguido de 1–2 espaços antes da letra: vira 3 espaços — a
      // marca do compasso (2 primeiros caracteres) fica no vazio, não na
      // letra. Mesma regra do alinhar.
      return parts.join('').replace(/\]( {1,2})(?=\S)/g, ']   ');
    })
    .join('\n');
}

/** Replaces "%" inside a "|" progression ("1 | % | 4") with the item before
 * it; a leading "%" takes `previous` (the song's last chord so far). */
function replacePercentInProgression(progression: string, previous: string | null): string {
  let last = previous;
  return progression
    .split('|')
    .map((part) => {
      const token = part.trim();
      if (token === '%') return last !== null ? part.replace('%', last) : part;
      if (token) last = token;
      return part;
    })
    .join('|');
}

/** For the "% → acorde anterior" option of the presentation: every `[%]`
 * ("repeat the previous chord") shows the chord that came before it in the
 * song, e.g. "[C] ... [%]" → "[C] ... [C]"; also inside "|" progressions,
 * including tag ones ("Verso - 1 | % | 4" → "Verso - 1 | 1 | 4"). A "%"
 * before any chord stays as is. Progressions don't change "the previous
 * chord" for the lines after them. */
export function replacePercentChords(lines: ChordProBodyLine[]): ChordProBodyLine[] {
  let last: string | null = null;
  return lines.map((line) => {
    if (line.type !== 'chords') return line;
    return {
      ...line,
      chunks: line.chunks.map((chunk) => {
        if (chunk.kind === 'tag') {
          const m = chunk.label.match(/^(.*? - )(.*\|.*)$/);
          return m ? { ...chunk, label: m[1] + replacePercentInProgression(m[2], last) } : chunk;
        }
        if (chunk.chord === null) return chunk;
        if (chunk.chord.includes('|')) {
          return { ...chunk, chord: replacePercentInProgression(chunk.chord, last) };
        }
        const bare = chunk.chord.replace(/\.$/, '');
        if (bare === '%') {
          return last !== null ? { ...chunk, chord: chunk.chord.replace('%', last) } : chunk;
        }
        last = bare;
        return chunk;
      }),
    };
  });
}

/** Tira de um trecho de letra o que a apresentação mostra como comentário
 * (em cinza): `<anotações>` e números ("se3rá" → "será"; "2x" some
 * inteiro). */
function stripCommentText(text: string): string {
  return text.replace(/<[^>]*>/g, '').replace(/\d+(?:x(?!\p{L}))?/gu, '');
}

/** For the "ocultar comentários" option of the presentation: removes
 * `<notes>` and numbers from the lyrics, and drops lines left with nothing
 * but whitespace (no chords, no tags). Only the presentation changes. */
export function stripComments(lines: ChordProBodyLine[]): ChordProBodyLine[] {
  return lines.flatMap((line): ChordProBodyLine[] => {
    if (line.type === 'blank') return [line];
    if (line.type === 'text') {
      const text = stripCommentText(line.text);
      return text.trim() ? [{ type: 'text', text }] : [];
    }
    const chunks = line.chunks.map((chunk) =>
      chunk.kind === 'chord' ? { ...chunk, lyric: stripCommentText(chunk.lyric) } : chunk
    );
    const keep = chunks.some((c) => c.kind === 'tag' || c.chord !== null || c.lyric.trim());
    return keep ? [{ type: 'chords', chunks }] : [];
  });
}

/** A YouTube/Spotify (or any http/https) link, normalized: adds https://
 * when missing; null when it isn't a web link. */
export function normalizeMusicLink(input: string): string | null {
  const trimmed = input.trim();
  if (!trimmed) return null;
  const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  try {
    const url = new URL(withScheme);
    return url.hostname.includes('.') ? url.toString() : null;
  } catch {
    return null;
  }
}

/** Sets the song's {link_musica: URL} directive: replaces an existing one,
 * or adds it right after the header directives at the top of the song. */
export function setMusicLink(chordpro: string, url: string): string {
  const directive = `{link_musica: ${url}}`;
  const lines = chordpro.split('\n');
  const existing = lines.findIndex((l) => /^\s*\{link_musica:/.test(l));
  if (existing >= 0) {
    lines[existing] = directive;
    return lines.join('\n');
  }
  let insertAt = 0;
  while (insertAt < lines.length && DIRECTIVE_LINE.test(lines[insertAt])) insertAt++;
  lines.splice(insertAt, 0, directive);
  return lines.join('\n');
}

// ---- Comentário do início da música --------------------------------------
// O bloco de texto antes da primeira linha com acorde ou {tag} (ex: "Tom: E
// capo casa 4 / Capo com mi..."). Na apresentação ele vai pro ícone de
// comentário (não aparece no meio da letra); no código continua no lugar,
// como anotação <...>.

const TAG_OR_CHORD = /\[[^\]]*\]|\{(?!\w+:)[^}]*\}/;

/** Linhas [start, end) do comentário do início, ou null se não houver (ou
 * se não houver música depois dele — aí o texto é a música). */
export function leadingCommentRange(lines: string[]): { start: number; end: number } | null {
  let i = 0;
  while (i < lines.length && (DIRECTIVE_LINE.test(lines[i]) || lines[i].trim() === '')) i++;
  const start = i;
  while (i < lines.length && !TAG_OR_CHORD.test(lines[i]) && !DIRECTIVE_LINE.test(lines[i])) i++;
  if (i >= lines.length || i === start) return null;
  let end = i;
  while (end > start && lines[end - 1].trim() === '') end--;
  return end > start ? { start, end } : null;
}

/** Texto do comentário do início (sem os < > da anotação), ou null. */
export function getLeadingComment(chordpro: string): string | null {
  const lines = chordpro.split('\n');
  const range = leadingCommentRange(lines);
  if (!range) return null;
  const text = lines
    .slice(range.start, range.end)
    .join('\n')
    .replace(/[<>]/g, '')
    .trim();
  return text || null;
}

/** A música sem o comentário do início (pra apresentação). */
export function withoutLeadingComment(chordpro: string): string {
  const lines = chordpro.split('\n');
  const range = leadingCommentRange(lines);
  if (!range) return chordpro;
  let end = range.end;
  while (end < lines.length && lines[end].trim() === '') end++;
  return [...lines.slice(0, range.start), ...lines.slice(end)].join('\n');
}

/** Grava (ou apaga, com texto vazio) o comentário do início, como anotação
 * <...> antes da primeira linha da música. */
export function setLeadingComment(chordpro: string, comment: string): string {
  const lines = chordpro.split('\n');
  const range = leadingCommentRange(lines);
  let at: number;
  if (range) {
    let end = range.end;
    while (end < lines.length && lines[end].trim() === '') end++;
    lines.splice(range.start, end - range.start);
    at = range.start;
  } else {
    at = 0;
    while (at < lines.length && (DIRECTIVE_LINE.test(lines[at]) || lines[at].trim() === '')) at++;
  }
  const text = comment.replace(/[<>]/g, '').trim();
  if (text) lines.splice(at, 0, `<${text}>`, '');
  return lines.join('\n');
}

// ---- Tom HMS -----------------------------------------------------------
// Tom de referência da música pro grupo ("HMS"), escolhido no ⋯ da música.
// Fica no próprio ChordPro como {tom_hms: G}.

const HMS_LINE = /^\s*\{tom_hms:\s*(.*?)\s*\}\s*$/i;

export function getHmsKey(chordpro: string): string | null {
  for (const line of chordpro.split('\n')) {
    const m = line.match(HMS_LINE);
    if (m && m[1]) return m[1];
  }
  return null;
}

/** Grava (ou apaga, com null) o tom HMS, junto das diretivas do topo. */
export function setHmsKey(chordpro: string, key: string | null): string {
  const lines = chordpro.split('\n').filter((l) => !HMS_LINE.test(l));
  if (key) {
    let at = 0;
    while (at < lines.length && DIRECTIVE_LINE.test(lines[at])) at++;
    lines.splice(at, 0, `{tom_hms: ${key}}`);
  }
  return lines.join('\n');
}

/** O tom `key` é o tom HMS da música? (compara só o tom, ex: "G" = "G (original)") */
export function isHmsKey(chordpro: string | null | undefined, key: string | null | undefined): boolean {
  if (!chordpro || !key) return false;
  const hms = getHmsKey(chordpro);
  const bare = (k: string) => k.replace(/\s.*$/, '');
  return Boolean(hms && bare(hms) === bare(key));
}

// ---- Trecho alinhado ("⇥ alinhar" no modo de edição) --------------------
// Um trecho com {alinhar: sim} logo abaixo da tag é mostrado com cada
// compasso (acorde) numa coluna da tela — ver alignedPositions e o
// ChordProView. No texto fica só a diretiva.

const ALIGN_LINE = /^\s*\{alinhar:[^}]*\}\s*$/i;

function isSectionTagLine(line: string): boolean {
  return !DIRECTIVE_LINE.test(line) && TAG_TOKEN.test(line);
}

/** Ordem (0, 1, 2…) das linhas de tag cujo trecho está alinhado. */
export function alignedSectionOrdinals(text: string): Set<number> {
  const lines = text.split('\n');
  const out = new Set<number>();
  let ord = -1;
  lines.forEach((line, i) => {
    if (!isSectionTagLine(line)) return;
    ord++;
    if (ALIGN_LINE.test(lines[i + 1] ?? '')) out.add(ord);
  });
  return out;
}

/** O trecho da tag na linha `tagLine` (índice no texto) está alinhado? */
export function isSectionAligned(text: string, tagLine: number): boolean {
  return ALIGN_LINE.test(text.split('\n')[tagLine + 1] ?? '');
}

/** Liga/desliga o alinhamento do trecho da tag na linha `tagLine` — só
 * põe/tira a diretiva {alinhar: sim}; o texto do trecho fica intacto. */
export function setSectionAligned(text: string, tagLine: number, on: boolean): string {
  const lines = text.split('\n');
  if (!isSectionTagLine(lines[tagLine] ?? '')) return text;
  const has = ALIGN_LINE.test(lines[tagLine + 1] ?? '');
  if (!on) {
    if (has) lines.splice(tagLine + 1, 1);
    return lines.join('\n');
  }
  // Só a diretiva: o texto do trecho não muda (os espaços extras são
  // ignorados na tela enquanto alinhado), então desligar volta igual.
  if (!has) lines.splice(tagLine + 1, 0, '{alinhar: sim}');
  return lines.join('\n');
}

/** Onde começa cada compasso da linha, em fração da largura: 1 → início;
 * 2 → início e meio; 3 → início, ½ e ¾; 4 → quartos; mais → iguais. */
export function alignedPositions(count: number): number[] {
  if (count <= 1) return [0];
  if (count === 2) return [0, 0.5];
  if (count === 3) return [0, 0.5, 0.75];
  if (count === 4) return [0, 0.25, 0.5, 0.75];
  return Array.from({ length: count }, (_, k) => k / count);
}

/** Linhas do trecho da tag em `tagLine`: [início, fim) — até a próxima tag. */
export function sectionBodyRange(text: string, tagLine: number): { start: number; end: number } {
  const lines = text.split('\n');
  let end = tagLine + 1;
  while (end < lines.length && !isSectionTagLine(lines[end])) end++;
  return { start: tagLine + 1, end };
}

/** Junta espaços repetidos entre as palavras de uma linha (antes de
 * alinhar). Logo depois de um acorde ("[1] Santo"), os espaços são a marca
 * do compasso sem letra ("_ _") + o espaço até a palavra: 1 ou 2 viram 3;
 * 3 ou mais ficam como estão. */
export function collapseLineSpaces(line: string): string {
  if (DIRECTIVE_LINE.test(line)) return line;
  return line.replace(/(\S)( +)(?=\S)/g, (_m, c: string, sp: string) =>
    c === ']' ? c + (sp.length < 3 ? '   ' : sp) : c + ' '
  );
}

/** Onde começa cada palavra que tem acorde, na ordem (índices na linha).
 * Cada uma (a partir da 2ª) abre um compasso; os espaços do alinhamento
 * entram logo antes dela — palavra inteira, acorde no meio ou não. */
export function chordWordStarts(line: string): number[] {
  const starts: number[] = [];
  let k = 0;
  while (k < line.length) {
    if (line[k] === ' ') {
      k++;
      continue;
    }
    const start = k;
    let hasChord = false;
    while (k < line.length && line[k] !== ' ') {
      if (line[k] === '[') {
        const e = line.indexOf(']', k);
        if (e < 0) {
          k = line.length;
          break;
        }
        if (e > k + 1) hasChord = true;
        k = e + 1;
      } else if (line[k] === '{') {
        const e = line.indexOf('}', k);
        k = e < 0 ? line.length : e + 1;
      } else k++;
    }
    if (hasChord) starts.push(start);
  }
  return starts;
}

/** Põe `counts[j]` espaços antes da (j+2)ª palavra com acorde. */
export function insertMeasureSpaces(line: string, counts: number[]): string {
  const starts = chordWordStarts(line).slice(1);
  let out = line;
  for (let j = Math.min(starts.length, counts.length) - 1; j >= 0; j--) {
    if (counts[j] > 0) out = out.slice(0, starts[j]) + ' '.repeat(counts[j]) + out.slice(starts[j]);
  }
  return out;
}

/** Linha embaixo do título: "6/8 – Vineyard" (tempo, se houver, e artista). */
export function artistLine(header: ChordProHeader): string {
  return [header.time, header.artist].filter(Boolean).join(' – ');
}

const TIME_DIRECTIVE = /^\s*\{\s*(?:tempo|time)\s*:\s*([^}]*?)\s*\}\s*$/im;

/** Fórmula de compasso da música ({tempo: 6/8} / {time: 6/8}), ou "". */
export function songTime(chordpro: string | null | undefined): string {
  return chordpro?.match(TIME_DIRECTIVE)?.[1] ?? '';
}

/** "6/8 – Vineyard": o tempo (se houver) antes do artista, como embaixo do
 * título da música — usado nas listas (músicas, setlist, buscas, Dashboard). */
export function timeAndArtist(chordpro: string | null | undefined, artist: string | null | undefined): string {
  return [songTime(chordpro), artist ?? ''].filter(Boolean).join(' – ');
}

// ---------------------------------------------------------------------------
// Trechos repetidos ("Remover trechos repetidos" da Edição rápida)

/** Um trecho que repete outro já visto antes na música (sugerido pra apagar). */
export interface RepeatedBlock {
  /** Linhas a apagar (índices em text.split('\n')) — inclui a tag da parte
   * quando a parte inteira é repetida. */
  lines: number[];
  /** Linhas do trecho original (o que fica), pra comparar. */
  originalLines: number[];
}

const TAG_ONLY_LINE = /^\s*\{([^}:]+)\}(\[[^\]]*\])?\s*$/;
const DIRECTIVE_LINE_RE = /^\s*\{[^}]*:/;

function repeatLineKey(line: string): string {
  const chords = [...line.matchAll(/\[([^\]]*)\]/g)].map((m) => m[1].trim()).filter(Boolean);
  const lyric = line
    .replace(/\[[^\]]*\]/g, '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '');
  return `${lyric}|${chords.join(',')}`;
}

/** Acha os trechos que repetem um trecho anterior: 2+ linhas seguidas de
 * letra/acordes iguais (sem ligar pra maiúsculas, pontuação e espaços) a
 * linhas que já apareceram — em outra parte ou na mesma. Uma parte que fica
 * vazia (o 2º {Refrão} inteiro) sai junto com a tag. Linha solta repetida (um
 * "Aleluia") não conta. A ideia: cada trecho com cifra aparece uma vez só. */
export function findRepeatedBlocks(text: string): RepeatedBlock[] {
  const lines = text.split('\n');
  // Linhas de conteúdo (nem vazias, nem tags, nem diretivas), em ordem.
  const content: number[] = [];
  lines.forEach((l, idx) => {
    if (l.trim() && !TAG_ONLY_LINE.test(l) && !DIRECTIVE_LINE_RE.test(l)) content.push(idx);
  });
  const keys = content.map((idx) => repeatLineKey(lines[idx]));

  const removed = new Set<number>(); // posições em `content`
  const groups: { at: number[]; orig: number[] }[] = [];
  let i = 0;
  while (i < content.length) {
    // Maior sequência (2+) a partir de i igual a uma anterior que fica.
    let bestLen = 0;
    let bestJ = -1;
    for (let j = 0; j < i; j++) {
      if (removed.has(j)) continue;
      let len = 0;
      while (
        i + len < content.length &&
        j + len < i &&
        !removed.has(j + len) &&
        keys[j + len] === keys[i + len]
      ) {
        len++;
      }
      if (len > bestLen) {
        bestLen = len;
        bestJ = j;
      }
    }
    if (bestLen >= 2) {
      const at: number[] = [];
      const orig: number[] = [];
      for (let k = 0; k < bestLen; k++) {
        removed.add(i + k);
        at.push(content[i + k]);
        orig.push(content[bestJ + k]);
      }
      groups.push({ at, orig });
      i += bestLen;
    } else i++;
  }

  // Partes (tag) que ficam sem nenhuma linha de conteúdo: a tag sai junto,
  // no grupo do trecho que vinha logo depois dela.
  const kept = new Set(content.filter((_, k) => !removed.has(k)));
  lines.forEach((l, idx) => {
    if (!TAG_ONLY_LINE.test(l)) return;
    let j = idx + 1;
    let hasContent = false;
    let hasRemoved = false;
    while (j < lines.length && !TAG_ONLY_LINE.test(lines[j])) {
      if (kept.has(j)) hasContent = true;
      else if (lines[j].trim() && !DIRECTIVE_LINE_RE.test(lines[j])) hasRemoved = true;
      j++;
    }
    if (hasContent || !hasRemoved) return;
    const g = groups.find((gr) => gr.at[0] > idx);
    if (g) g.at.unshift(idx);
  });

  return groups.map((g) => ({ lines: g.at, originalLines: g.orig }));
}

/** Apaga as linhas dos trechos repetidos (e as linhas em branco que sobram). */
export function removeRepeatedBlocks(text: string, repeats: RepeatedBlock[]): string {
  const drop = new Set(repeats.flatMap((r) => r.lines));
  return text
    .split('\n')
    .filter((_, idx) => !drop.has(idx))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/\n+$/, '\n');
}

/** Linha-marcação invisível (texto puro, sem [ ] nem { }) que delimita um
 * trecho repetido na revisão — a tela desenha a moldura entre elas. */
export const REPEAT_MARK = '\u2063repeat:';

/** Trecho (linhas from..to, inclusive) — a faixa ajustável da revisão. */
export interface LineRange {
  from: number;
  to: number;
}

/** De onde até onde vai cada trecho repetido (da 1ª à última linha). */
export function repeatRange(r: RepeatedBlock): LineRange {
  return { from: Math.min(...r.lines), to: Math.max(...r.lines) };
}

/** O texto com as marcações da revisão: início/fim de cada trecho e, antes
 * de cada linha, uma âncora com o número da linha original (a tela usa pra
 * saber onde o dedo está ao arrastar a borda do trecho). */
export function markRepeatedBlocks(text: string, ranges: LineRange[]): string {
  const lines = text.split('\n');
  const out: string[] = [];
  const TAG_ONLY = /^\s*\{[^}:]+\}\s*$/;
  lines.forEach((line, k) => {
    ranges.forEach((r, i) => {
      if (r.from === k) out.push(`${REPEAT_MARK}start:${i}`);
    });
    // Sem âncora entre "{Tag}" e a linha "[1 | 4]" logo abaixo: a tela junta
    // as duas numa só.
    if (!(k > 0 && TAG_ONLY.test(lines[k - 1]) && line.trim().startsWith('['))) {
      out.push(`${REPEAT_MARK}line:${k}`);
    }
    out.push(line);
    ranges.forEach((r) => {
      if (r.to === k) out.push(`${REPEAT_MARK}end`);
    });
  });
  out.push(`${REPEAT_MARK}line:${lines.length}`);
  return out.join('\n');
}

/** Apaga as linhas das faixas (e as linhas em branco que sobram). */
export function removeLineRanges(text: string, ranges: LineRange[]): string {
  const drop = (k: number) => ranges.some((r) => k >= r.from && k <= r.to);
  return text
    .split('\n')
    .filter((_, k) => !drop(k))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/\n+$/, '\n');
}

/** Tira as linhas vazias entre as linhas de letra/acordes ("linha, vazia,
 * linha" → "linha, linha"), juntando a letra. Fica só uma linha vazia antes
 * das tags ({Refrão}…) e depois do cabeçalho ({title: …}) — a separação
 * entre as partes; depois da tag a letra começa direto. As quebras de frase (cada linha) continuam. */
export function removeBlankLines(text: string): string {
  const lines = text.split('\n');
  const isTag = (l: string) => /^\s*\{[^}:]+\}/.test(l);
  const isDirective = (l: string) => /^\s*\{[^}]*:/.test(l);
  const out: string[] = [];
  lines.forEach((line, k) => {
    if (line.trim()) {
      out.push(line);
      return;
    }
    const prev = [...out].reverse().find((l) => l.trim());
    let j = k + 1;
    while (j < lines.length && !lines[j].trim()) j++;
    const next = lines[j];
    if (prev === undefined || next === undefined) return;
    if (out[out.length - 1]?.trim() === '') return; // já tem uma
    // Só antes da tag (e depois do cabeçalho); depois da tag a letra começa direto.
    if (isTag(next) || isDirective(prev)) out.push('');
  });
  return out.join('\n') + (text.endsWith('\n') ? '\n' : '');
}
