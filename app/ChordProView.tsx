'use client';

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  ANNOTATION_NEWLINE,
  alignedPositions,
  artistLine,
  alignedSectionOrdinals,
  getHmsKey,
  getLeadingComment,
  normalizeMusicLink,
  setLeadingComment,
  withoutLeadingComment,
  parseChordProBody,
  REPEAT_MARK,
  replacePercentChords,
  stripComments,
  parseChordProHeader,
  type ChordProChunk,
} from '@/lib/chordpro';
import { nashvilleToChord } from '@/lib/transpose';

/** Link do YouTube ganha o ícone do YouTube; qualquer outro (e o botão de
 * adicionar link), o do Spotify — o padrão. */
function isYouTubeLink(url: string): boolean {
  try {
    return /(^|\.)(youtube\.com|youtu\.be)$/i.test(new URL(url).hostname);
  } catch {
    return false;
  }
}

const YOUTUBE_ICON = (
  <svg viewBox="0 0 34 34" width="34" height="34" aria-hidden="true">
    <circle cx="17" cy="17" r="17" fill="#ff0000" />
    <path d="M13.5 11.5v11l9-5.5z" fill="#fff" />
  </svg>
);

const SPOTIFY_ICON = (
  // eslint-disable-next-line @next/next/no-img-element
  <img src="/icons/spotify.png" alt="" />
);

/** Ícone do link da música pra usar fora do topo (ex: lista de músicas):
 * YouTube ou Spotify conforme o link; sem link, o Spotify cinza. */
export function MusicLinkIcon({ url }: { url?: string }) {
  return url && isYouTubeLink(url) ? YOUTUBE_ICON : SPOTIFY_ICON;
}

const NBSP = ' ';

export type ViewKey = 'graus' | string;

/** Todas as tags de seção são azul suave; {Refrão}, {Refrão 2}, {Refrão
 * final}... ganham um azul mais forte, pra achar o refrão de relance na hora
 * de tocar. Pré-refrão e Ponte mantêm classes próprias (hoje com a mesma cor
 * das demais), caso voltem a ter destaque. A checagem de
 * "pré-refrão" precisa vir antes da de "refrão" pura, já que o rótulo
 * contém a palavra "refrão" dentro dele. */
export function tagClassName(label: string): string {
  if (/pr[eé]\s*-?\s*refr[aã]o/i.test(label)) return 'chunk-tag chunk-tag-prechorus';
  if (/refr[aã]o/i.test(label)) return 'chunk-tag chunk-tag-chorus';
  if (/ponte/i.test(label)) return 'chunk-tag chunk-tag-bridge';
  return 'chunk-tag';
}

type BodyLine = ReturnType<typeof parseChordProBody>[number];

export function hasTagChunk(line: BodyLine): boolean {
  return line.type === 'chords' && line.chunks.some((c) => c.kind === 'tag');
}

/** Para cada linha, se ela fica escondida por estar numa seção recolhida —
 * da linha seguinte à da {tag} até antes da próxima linha com tag. As
 * linhas em branco no fim da seção continuam visíveis, pra manter o
 * espaçamento entre a tag recolhida e a seção seguinte. */
function hiddenLines(lines: BodyLine[], collapsed: Set<number>): boolean[] {
  const hidden = lines.map(() => false);
  for (const start of collapsed) {
    if (!lines[start] || !hasTagChunk(lines[start])) continue;
    let end = start + 1;
    while (end < lines.length && !hasTagChunk(lines[end])) end++;
    let last = end - 1;
    while (last > start && lines[last].type === 'blank') last--;
    for (let k = start + 1; k <= last; k++) hidden[k] = true;
  }
  return hidden;
}

/** Trecho alinhado: separa as palavras da linha em compassos. Cada compasso
 * começa na cifra — acorde no meio da palavra ("gos[1]to") deixa o pedaço
 * de antes ("gos") como `tail` do compasso anterior (vai pro fim da coluna,
 * encostado na divisa); a palavra continua inteira. */
export type Measure = { units: WordPiece[][]; tail?: WordPiece[] };
export function groupMeasures(units: WordPiece[][]): Measure[] {
  const groups: Measure[] = [];
  let current: Measure = { units: [] };
  let hasChord = false;
  for (const unit of units) {
    const at = unit.findIndex(
      (pc) => pc.first && pc.chunk.kind === 'chord' && pc.chunk.chord !== null
    );
    if (at === -1 || !hasChord) {
      if (at !== -1) hasChord = true;
      current.units.push(unit);
      continue;
    }
    if (at > 0) current.tail = unit.slice(0, at);
    groups.push(current);
    current = { units: [at > 0 ? unit.slice(at) : unit] };
  }
  if (current.units.length) groups.push(current);
  return groups;
}

/** Trecho alinhado: vários espaços seguidos aparecem como um só (o texto
 * não muda — desligar o alinhamento volta a mostrar como estava). Leva junto
 * a máscara de caixa alta, letra a letra. */
export function collapseSpaces(
  text: string,
  mask: boolean[],
  /** Começo do compasso (logo depois do acorde): os espaços iniciais são a
   * marca do compasso ("_ _" + o espaço até a palavra) — 1 ou 2 viram 3. */
  measureStart = false
): { text: string; mask: boolean[] } {
  let out = '';
  const m: boolean[] = [];
  let k = 0;
  if (measureStart) {
    // 1 ou 2 espaços antes da letra viram 3; 3 ou mais ficam como estão.
    while (k < text.length && text[k] === ' ') {
      out += ' ';
      m.push(mask[k] ?? false);
      k++;
    }
    if (k > 0 && k < 3 && k < text.length) {
      while (out.length < 3) {
        out += ' ';
        m.push(false);
      }
    }
  }
  for (; k < text.length; k++) {
    if (text[k] === ' ' && out.endsWith(' ') && (!measureStart || out.trim() !== '')) continue;
    out += text[k];
    m.push(mask[k] ?? false);
  }
  return { text: out, mask: m };
}

/** Posiciona os compassos de uma linha alinhada: cada um começa na sua
 * coluna (data-pos) ou, se o anterior for comprido demais, logo depois dele
 * — sem empurrar os seguintes, que voltam pra própria coluna. A sobra vira
 * largura do compasso anterior (o pedaço de palavra antes do acorde, "le" de
 * "le[6m7]vanto", fica encostado na divisa). Se a linha não couber, quebra. */
export function fitAlignedLine(line: HTMLElement) {
  const measures = [...line.querySelectorAll<HTMLElement>(':scope > .aligned-measure')];
  line.classList.remove('aligned-wrap');
  for (const m of measures) {
    m.style.flexBasis = 'auto';
    m.style.width = '';
  }
  const total = line.clientWidth;
  const natural = measures.map((m) => m.getBoundingClientRect().width);
  let cursor = 0;
  const widths = natural.slice();
  measures.forEach((m, k) => {
    const start = Math.max(cursor, Number(m.dataset.pos ?? 0) * total);
    if (k > 0) widths[k - 1] += start - cursor;
    cursor = start + natural[k];
  });
  if (cursor > total + 1) {
    line.classList.add('aligned-wrap');
    return;
  }
  measures.forEach((m, k) => {
    m.style.width = `${widths[k]}px`;
  });
}

const LONG_PRESS_EDIT_MS = 450;

const HMS_KEY_FALLBACK = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];

/** Onde o cursor deve ficar ao abrir a edição: o trecho de letra (como no
 * código, entre acordes), qual ocorrência dele na música e a posição. */
export interface EditCaret {
  seg: string;
  occurrence: number;
  offset: number;
}

/** Trecho/posição da letra embaixo do dedo (x, y) dentro do pedaço `el`. */
function caretAt(card: HTMLElement, el: HTMLElement, x: number, y: number): EditCaret {
  const seg = el.dataset.seg ?? '';
  const base = Number(el.dataset.segAt ?? 0);
  let local = 0;
  const doc = document as Document & {
    caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null;
  };
  let node: Node | null = null;
  let off = 0;
  if (doc.caretRangeFromPoint) {
    const r = doc.caretRangeFromPoint(x, y);
    if (r) {
      node = r.startContainer;
      off = r.startOffset;
    }
  } else if (doc.caretPositionFromPoint) {
    const pos = doc.caretPositionFromPoint(x, y);
    if (pos) {
      node = pos.offsetNode;
      off = pos.offset;
    }
  }
  if (node && el.contains(node)) {
    const range = document.createRange();
    range.setStart(el, 0);
    range.setEnd(node, off);
    local = range.toString().length;
  }
  // Ocorrência do trecho (mesmo texto) na música, contando o início de cada
  // trecho (data-seg-at = 0) até o pedaço tocado.
  let occurrence = -1;
  for (const piece of card.querySelectorAll<HTMLElement>('[data-seg]')) {
    if (piece.dataset.seg === seg && piece.dataset.segAt === '0') occurrence++;
    if (piece === el) break;
  }
  return { seg, occurrence: Math.max(0, occurrence), offset: base + local };
}

/** Modo Show: o trecho com complemento tocando (da tag até antes da próxima
 * tag, sem as linhas em branco do fim) vai dentro de uma moldura animada. */
function groupSections(
  lines: BodyLine[],
  liveLine: number | null,
  rendered: React.ReactNode[]
): React.ReactNode {
  if (liveLine === null || !lines[liveLine] || !hasTagChunk(lines[liveLine])) return rendered;
  let end = liveLine + 1;
  while (end < lines.length && !hasTagChunk(lines[end])) end++;
  let last = end - 1;
  while (last > liveLine && lines[last].type === 'blank') last--;
  return [
    ...rendered.slice(0, liveLine),
    <div key={`live-${liveLine}`} className="show-section-live">
      {rendered.slice(liveLine, last + 1)}
    </div>,
    ...rendered.slice(last + 1),
  ];
}

export interface RepeatMarks {
  keep: boolean[];
  onToggle: (i: number) => void;
  /** Dedo na alça de cima/baixo do trecho: começa a arrastar a borda. */
  onHandleDown: (i: number, edge: 'top' | 'bottom', e: React.PointerEvent) => void;
}

/** Revisão dos trechos repetidos: envolve as linhas entre as marcações
 * (REPEAT_MARK start:N … end) numa moldura vermelha, com o botão sai/fica. */
function wrapRepeatMarks(
  lines: BodyLine[],
  rendered: React.ReactNode[],
  marks: RepeatMarks
): React.ReactNode[] {
  const out: React.ReactNode[] = [];
  let i = 0;
  while (i < lines.length) {
    const l = lines[i];
    const m = l.type === 'text' ? l.text.match(new RegExp(`^${REPEAT_MARK}start:(\\d+)`)) : null;
    if (!m) {
      out.push(rendered[i]);
      i++;
      continue;
    }
    const n = Number(m[1]);
    let j = i + 1;
    const inner: React.ReactNode[] = [];
    while (j < lines.length) {
      const lj = lines[j];
      if (lj.type === 'text' && lj.text.startsWith(`${REPEAT_MARK}end`)) break;
      inner.push(rendered[j]);
      j++;
    }
    const keep = marks.keep[n];
    out.push(
      <div key={`rep-g${n}`} className={keep ? 'repeat-mark repeat-mark-keep' : 'repeat-mark'}>
        <button
          type="button"
          className="repeat-mark-toggle"
          onClick={(e) => {
            e.stopPropagation();
            marks.onToggle(n);
          }}
        >
          {keep ? 'Fica · tocar pra remover' : '✓ Sai · tocar pra manter'}
        </button>
        {!keep && (
          <span
            className="repeat-handle repeat-handle-top"
            aria-label="Arrastar o início do trecho"
            onPointerDown={(e) => marks.onHandleDown(n, 'top', e)}
          />
        )}
        {inner}
        {!keep && (
          <span
            className="repeat-handle repeat-handle-bottom"
            aria-label="Arrastar o fim do trecho"
            onPointerDown={(e) => marks.onHandleDown(n, 'bottom', e)}
          />
        )}
      </div>
    );
    i = j + 1;
  }
  return out;
}

type AnnotationSegment ={ text: string; isAnnotation: boolean };

/** Splits a string on `<...>` spans, e.g. "Ei <suave> agora" ->
 * ["Ei ", {annotation: "suave"}, " agora"] — used to render performance
 * notes in a muted, slightly smaller style within any lyric/text line. */
function splitAnnotations(str: string): AnnotationSegment[] {
  return str
    .split(/(<[^>]*>)/g)
    .filter((part) => part !== '')
    .map((part) => {
      const m = part.match(/^<([^>]*)>$/);
      return m ? { text: m[1], isAnnotation: true } : { text: part, isAnnotation: false };
    });
}

/** Renders a line/chunk's text, wrapping any `<nota>` annotation in a muted
 * span. When `highlightFirstTwo` is set, also underlines the first two
 * letters of the leading plain segment as the chord's beat mark — skipped
 * when the text starts with an annotation, since there's no syllable there
 * to mark. */
export interface WordPiece {
  chunk: ChordProChunk;
  index: number;
  /** The slice of the chunk's lyric in this piece. */
  lyric: string;
  /** First piece of its chunk — the one the chord sits on. */
  first: boolean;
  /** Where `lyric` starts inside the chunk's own lyric (toque longo → editar
   * com o cursor no lugar). */
  inChunk: number;
  /** Where `lyric` starts in the line's lyric text (tags count as 1 char) —
   * see capsMask. */
  offset: number;
}

/** Groups a line's chunks into whole words, so the line only wraps between
 * words when it overflows the frame — never inside a word that has a chord
 * in the middle ("desesper[4]ados"). Each chunk's lyric is split after its
 * whitespace runs; a `<nota>` stays in one piece. */
/** Quantas letras da letra cabem na largura de uma letra do acorde. */
const CHORD_CHAR_WIDTH = 1.4;

export function toWordUnits(chunks: ChordProChunk[]): WordPiece[][] {
  const units: WordPiece[][] = [];
  let current: WordPiece[] = [];
  let offset = 0;
  const close = () => {
    if (current.length) units.push(current);
    current = [];
  };
  chunks.forEach((chunk, index) => {
    if (chunk.kind === 'tag') {
      close();
      units.push([{ chunk, index, lyric: '', first: true, offset, inChunk: 0 }]);
      offset += 1;
      return;
    }
    const pieces = chunk.lyric.match(/(?:<[^>]*>|\S)*\s*/g)?.filter(Boolean) ?? [];
    if (pieces.length === 0) pieces.push('');
    // Acorde sobre um espaço ("[2m] Teu"): o espaço sozinho é mais estreito
    // que o acorde e a coluna abriria um vão — junta com a palavra seguinte.
    if (chunk.chord !== null && pieces.length > 1 && pieces[0].trim() === '') {
      pieces.splice(0, 2, pieces[0] + pieces[1]);
    }
    // Mesmo problema quando a palavra embaixo do acorde é mais curta que ele
    // ("[47M]é meu"): a coluna teria a largura do acorde e abriria um vão até
    // a palavra seguinte. Junta palavras até o trecho ficar pelo menos tão
    // largo quanto o acorde (acorde é negrito e maior: ~1.4 letra por letra).
    if (chunk.chord !== null) {
      const minChars = Math.ceil(chunk.chord.length * CHORD_CHAR_WIDTH) + 1;
      while (pieces.length > 1 && pieces[0].length < minChars) {
        pieces.splice(0, 2, pieces[0] + pieces[1]);
      }
    }
    let inChunk = 0;
    pieces.forEach((lyric, k) => {
      current.push({ chunk, index, lyric, first: k === 0, offset, inChunk });
      offset += lyric.length;
      inChunk += lyric.length;
      if (/\s$/.test(lyric)) close();
    });
  });
  close();
  return units;
}

/** Pedaços da letra: números e palavras (o resto, como espaços e pontuação,
 * fica entre eles). */
const LYRIC_TOKEN = /(\d+)|([\p{L}'’_-]+)/gu;

function isAllCaps(word: string): boolean {
  return /\p{Lu}/u.test(word) && word === word.toLocaleUpperCase('pt-BR');
}

/** Quais caracteres da letra são "texto em caixa alta" (amarelo): palavras
 * de 2+ letras em maiúsculas, e letras soltas maiúsculas ao lado de outra
 * palavra maiúscula ("A TUA", "É O"), pra um "A" ou "É" de começo de frase
 * não ficar amarelo à toa. Calculado na linha inteira (ver chords-line), já que a tela desenha
 * cada palavra separada. */
export function capsMask(text: string): boolean[] {
  const mask: boolean[] = new Array(text.length).fill(false);
  const words = [...text.matchAll(LYRIC_TOKEN)].filter((m) => !m[1]);
  const caps = (m: RegExpMatchArray | undefined) => !!m && isAllCaps(m[0]);
  words.forEach((m, i) => {
    const long = m[0].replace(/[^\p{L}]/gu, '').length >= 2;
    if (caps(m) && (long || caps(words[i - 1]) || caps(words[i + 1]))) {
      mask.fill(true, m.index!, m.index! + m[0].length);
    }
  });
  return mask;
}

/** Letra com destaques: qualquer número ("3te", "se3rá") em cinza claro e o
 * texto em caixa alta (ver capsMask) em amarelo. `mask` vem da linha
 * inteira quando o trecho é parte dela. */
function renderLyricText(
  text: string,
  highlightFirstTwo = false,
  mask: boolean[] = capsMask(text)
): React.ReactNode {
  const styled: { text: string; cls: string }[] = [];
  let last = 0;
  for (const m of text.matchAll(LYRIC_TOKEN)) {
    if (m.index! > last) styled.push({ text: text.slice(last, m.index), cls: '' });
    styled.push({
      text: m[0],
      cls: m[1] ? 'lyric-count' : mask[m.index!] ? 'lyric-caps' : '',
    });
    last = m.index! + m[0].length;
  }
  if (last < text.length) styled.push({ text: text.slice(last), cls: '' });
  const render = (parts: typeof styled) =>
    parts.map((p, i) =>
      p.cls ? (
        <span key={i} className={p.cls}>
          {p.text}
        </span>
      ) : (
        p.text
      )
    );
  if (!highlightFirstTwo) return render(styled);

  // Marca de tempo nos 2 primeiros caracteres — cortada depois de classificar
  // o trecho inteiro, pra "TUA" não virar "TU" + "A" na hora de decidir a cor.
  const head: typeof styled = [];
  const tail: typeof styled = [];
  let left = 2;
  for (const p of styled) {
    if (left <= 0) tail.push(p);
    else if (p.text.length <= left) {
      head.push(p);
      left -= p.text.length;
    } else {
      head.push({ ...p, text: p.text.slice(0, left) });
      tail.push({ ...p, text: p.text.slice(left) });
      left = 0;
    }
  }
  return (
    <>
      <span className="chunk-lyric-highlight">{render(head)}</span>
      {render(tail)}
    </>
  );
}

export function renderAnnotated(
  str: string,
  highlightFirstTwo: boolean,
  mask: boolean[] = capsMask(str)
): React.ReactNode {
  // Posição de cada pedaço em `str` (as anotações perdem o "<" e ">").
  let pos = 0;
  return splitAnnotations(str).map((seg, k) => {
    const from = pos + (seg.isAnnotation ? 1 : 0);
    pos += seg.text.length + (seg.isAnnotation ? 2 : 0);
    const segMask = mask.slice(from, from + seg.text.length);
    if (seg.isAnnotation) {
      const lines = seg.text.split(ANNOTATION_NEWLINE);
      return (
        <span key={k} className="view-annotation">
          {lines.map((l, li) => (
            <span key={li}>
              {li > 0 && <br />}
              {l}
            </span>
          ))}
        </span>
      );
    }
    if (highlightFirstTwo && k === 0) {
      return (
        <span key={k}>
          {renderLyricText(seg.text, true, segMask)}
        </span>
      );
    }
    return <span key={k}>{renderLyricText(seg.text, false, segMask)}</span>;
  });
}

interface KeySelect {
  options: string[];
  /** Highlighted em vermelho no combo, pra distinguir do `preferredKey`
   * (destacado em azul) — ver Discovery/setlists.md. */
  originalKey?: string;
  onChange: (key: string) => void;
}

/** Botão ⋯ com o menu de opções da música, pra telas fora da apresentação
 * (edição da letra, código). Fecha ao tocar fora ou ao escolher uma ação. */
export function SongOptionsMenu({
  children,
  floating = false,
}: {
  children: React.ReactNode;
  /** Abre em position: fixed, embaixo do botão — pra quando o botão está
   * numa barra com rolagem (que cortaria o menu), como a do código. */
  floating?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ top: number; right: number; maxH: number } | null>(null);
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: Event) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', close);
    return () => document.removeEventListener('pointerdown', close);
  }, [open]);
  return (
    <span className="song-options" ref={ref}>
      <button
        type="button"
        className="view-action view-action-accent"
        aria-label="Mais opções"
        title="Mais opções"
        aria-expanded={open}
        onClick={(e) => {
          if (floating) {
            // Fecha o teclado (no código o texto fica focado): o menu usa a
            // altura da tela toda e aparece inteiro, sem rolagem.
            (document.activeElement as HTMLElement | null)?.blur?.();
            const r = e.currentTarget.getBoundingClientRect();
            setPos({
              top: r.bottom + 6,
              right: Math.max(8, window.innerWidth - r.right),
              // Só limita (com rolagem) se nem a tela inteira couber.
              maxH: Math.max(160, window.innerHeight - r.bottom - 14),
            });
          }
          setOpen((v) => !v);
        }}
      >
        <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor">
          <circle cx="5" cy="12" r="2" />
          <circle cx="12" cy="12" r="2" />
          <circle cx="19" cy="12" r="2" />
        </svg>
      </button>
      {open && (
        <span
          style={
            floating && pos
              ? {
                  position: 'fixed',
                  top: pos.top,
                  right: pos.right,
                  left: 'auto',
                  maxHeight: pos.maxH,
                  overflowY: 'auto',
                  zIndex: 1000,
                }
              : undefined
          }
          className="menu-dropdown song-options-menu"
          onClick={(e) => {
            const item = (e.target as HTMLElement).closest('.menu-item-button');
            if (item && !item.hasAttribute('data-keep-open')) setOpen(false);
          }}
        >
          {children}
        </span>
      )}
    </span>
  );
}

export default function ChordProView({
  text,
  viewKey,
  preferredKey,
  sourceUrl,
  showBeatMark = true,
  showArtist = true,
  lyricFontSize,
  chordFontSize,
  tagFontSize,
  keySelect,
  onEditCode,
  onAddMusicLink,
  onEditText,
  editing = false,
  editBody,
  onScrollToTop,
  onScrollToSetlistTop,
  grauToggle,
  percentToggle,
  hideCommentsToggle,
  percentAsPrevious = false,
  hideCommentsFixed = false,
  songCollapse,
  headerActions,
  show,
  onConfigurePads,
  padButton,
  commentButton,
  onLongPressEdit,
  onAddNoteAfter,
  onHmsKeyChange,
  extraMenu,
  repeatMarks,
}: {
  text: string;
  viewKey: ViewKey;
  preferredKey: string;
  /** Revisão de "Remover trechos repetidos": o texto vem com marcações
   * (markRepeatedBlocks) e cada trecho ganha moldura; tocar alterna sai/fica. */
  repeatMarks?: RepeatMarks;
  /** Botões da tela da música (visualização, editar, código, ⚙), no canto
   * direito do título — mesma posição dos botões da capa do setlist. */
  headerActions?: React.ReactNode;
  /** Modo Show ligado: tocar na tag do trecho aciona o complemento do pad
   * (em vez de recolher), e o trecho com complemento tocando ganha a moldura
   * animada. `liveLine` é a linha da tag do trecho que está tocando. */
  show?: {
    liveLine: number | null;
    hasPad: (label: string) => boolean;
    onSectionTap: (label: string, line: number) => void;
  };
  /** Item "Pads…" no menu ⋯ (escolher o pad de base e os complementos). */
  onConfigurePads?: () => void;
  /** Ícone de pad ao lado do link da música: roxo (cor do Show) quando a
   * música tem pad, cinza quando não tem — o toque abre a configuração. */
  padButton?: { configured: boolean; onClick: () => void };
  /** Ícone de comentário ao lado do Cifra Club: o comentário do início da
   * música (antes do primeiro acorde/tag) sai da letra e fica nele. Azul com
   * comentário, cinza sem; o toque abre pra ler/editar. */
  commentButton?: { onSave: (next: string) => void };
  /** Toque longo numa palavra da letra: abre a edição da letra com o cursor
   * naquele ponto (chamado ao soltar o dedo, pra o iOS deixar abrir o
   * teclado). */
  onLongPressEdit?: (caret: EditCaret) => void;
  /** Item "Adicionar nota depois desta música" no menu ⋯ (setlist). */
  onAddNoteAfter?: () => void;
  /** Combo "Tom HMS" no menu ⋯: o tom de referência da música pro grupo. */
  onHmsKeyChange?: (key: string | null) => void;
  /** Mais itens no menu ⋯ (música aberta: o que ficava na engrenagem). */
  extraMenu?: React.ReactNode;
  sourceUrl?: string;
  showBeatMark?: boolean;
  /** false na visualização de setlist, pra manter cada card enxuto — a
   * música individual continua mostrando o artista normalmente. */
  showArtist?: boolean;
  /** Tamanho da fonte do texto da música (letra), em rem — configurável
   * no menu Configurações (ver Settings em lib/store.ts). */
  lyricFontSize?: number;
  /** Tamanho da fonte da cifra (acordes), em rem — mesmo mecanismo. */
  chordFontSize?: number;
  /** Tamanho da fonte das tags de seção ({Refrão}, {Ponte}, etc.), em rem —
   * mesmo mecanismo. */
  tagFontSize?: number;
  /** Quando presente, o badge de tom vira um `<select>` editável (usado na
   * visualização de setlist, onde o tom por música pode ser ajustado
   * direto na tela) — sem isso, o badge é só texto (música individual). */
  keySelect?: KeySelect;
  /** Quando presente, mostra um link "Editar código" ao lado do link do
   * Cifra Club, que abre a música individual já no modo de código ChordPro
   * (usado na visualização de setlist — a música individual já tem sua
   * própria aba de código, então não precisa deste link). */
  onEditCode?: () => void;
  /** Quando presente e a música não tem {link_musica: ...}, o botão de play
   * abre um campo pra colar o link (YouTube/Spotify) e chama isto com ele.
   * Com link, o play só abre o link — trocar/apagar é pelo código. */
  onAddMusicLink?: (url: string) => void;
  /** Quando presente, mostra um lápis antes do ícone de código, que edita a
   * letra direto na apresentação (usado na visualização de setlist). */
  onEditText?: () => void;
  /** Editando a letra na própria tela: o ícone de editar fica marcado (tocar
   * nele de novo conclui) e o corpo é trocado por editBody. */
  editing?: boolean;
  editBody?: React.ReactNode;
  /** Quando presente, mostra um botão "topo" no fim da música que rola a
   * tela até o início dela (usado na visualização de setlist). */
  onScrollToTop?: () => void;
  /** Quando presente, ao lado do "topo da música" aparece o "topo do
   * setlist", que rola até a capa do setlist. */
  onScrollToSetlistTop?: () => void;
  /** Quando presente, o menu ⋯ (depois do ícone de código) tem a opção
   * "Grau": marcada, a música aparece em graus; desmarcada, em cifras no tom
   * escolhido (usado na visualização de setlist, por música). */
  grauToggle?: { checked: boolean; onChange: (checked: boolean) => void };
  /** Quando presente, o menu ⋯ tem a opção "% → acorde anterior": marcada,
   * cada [%] aparece como o acorde que veio antes (ver replacePercentChords).
   * Só a apresentação muda, não o código. */
  percentToggle?: { checked: boolean; onChange: (checked: boolean) => void };
  /** Quando presente, o menu ⋯ tem "Ocultar comentários": marcada, some o
   * que aparece em cinza — `<anotações>` e números na letra (ver
   * stripComments). Só a apresentação muda, não o código. */
  hideCommentsToggle?: { checked: boolean; onChange: (checked: boolean) => void };
  /** Mesmas opções sem o menu ⋯ (link público do setlist): ligadas fixas. */
  percentAsPrevious?: boolean;
  hideCommentsFixed?: boolean;
  /** Quando presente, o título vira um botão que recolhe/expande a música:
   * recolhida, só o título aparece (usado na visualização de setlist). */
  songCollapse?: { collapsed: boolean; onToggle: () => void };
}) {
  const header = parseChordProHeader(text);
  // Com o ícone de comentário, o comentário do início sai da apresentação.
  const leadingComment = commentButton ? getLeadingComment(text) : null;

  // Painel do comentário (abre logo abaixo dos ícones, empurrando a letra):
  // edita ali mesmo e salva sozinho ~0,7 s depois de parar de digitar, ou ao
  // fechar.
  const [commentOpen, setCommentOpen] = useState(false);
  const [commentDraft, setCommentDraft] = useState('');
  const commentTextRef = useRef(text);
  commentTextRef.current = text;
  const commentSaved = useRef('');
  const commentTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const commentAreaRef = useRef<HTMLTextAreaElement>(null);

  function flushComment(value: string) {
    if (commentTimer.current) clearTimeout(commentTimer.current);
    commentTimer.current = null;
    if (!commentButton || value.trim() === commentSaved.current.trim()) return;
    commentSaved.current = value;
    commentButton.onSave(setLeadingComment(commentTextRef.current, value));
  }

  function toggleComment() {
    if (commentOpen) {
      flushComment(commentDraft);
      setCommentOpen(false);
      return;
    }
    const current = getLeadingComment(text) ?? '';
    commentSaved.current = current;
    setCommentDraft(current);
    setCommentOpen(true);
  }

  // Altura do campo acompanha o texto (sem barra de rolagem).
  useEffect(() => {
    const el = commentAreaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${el.scrollHeight}px`;
  }, [commentDraft, commentOpen]);

  // Toque longo numa palavra → editar com o cursor ali.
  const pressRef = useRef<{
    el: HTMLElement;
    x: number;
    y: number;
    caret: EditCaret;
    armed: boolean;
    timer: ReturnType<typeof setTimeout>;
  } | null>(null);
  const swallowClick = useRef(false);

  function cancelPress() {
    const p = pressRef.current;
    if (!p) return;
    clearTimeout(p.timer);
    p.el.classList.remove('press-armed');
    pressRef.current = null;
  }

  function onBodyPointerDown(e: React.PointerEvent) {
    if (!onLongPressEdit || e.button > 0) return;
    const el = (e.target as HTMLElement).closest<HTMLElement>('[data-seg]');
    const card = e.currentTarget as HTMLElement;
    if (!el || !card.contains(el)) return;
    const caret = caretAt(card, el, e.clientX, e.clientY);
    cancelPress();
    const timer = setTimeout(() => {
      if (!pressRef.current) return;
      pressRef.current.armed = true;
      el.classList.add('press-armed');
    }, LONG_PRESS_EDIT_MS);
    pressRef.current = { el, x: e.clientX, y: e.clientY, caret, armed: false, timer };
  }

  function onBodyPointerMove(e: React.PointerEvent) {
    const p = pressRef.current;
    if (p && Math.hypot(e.clientX - p.x, e.clientY - p.y) > 10) cancelPress();
  }

  function onBodyPointerUp() {
    const p = pressRef.current;
    if (!p) return;
    const fire = p.armed;
    const caret = p.caret;
    cancelPress();
    if (fire && onLongPressEdit) {
      swallowClick.current = true;
      onLongPressEdit(caret);
    }
  }

  // Saiu da tela com algo pendente: grava.
  const commentDraftRef = useRef(commentDraft);
  commentDraftRef.current = commentDraft;
  useEffect(
    () => () => {
      if (commentTimer.current) flushComment(commentDraftRef.current);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  );
  const bodyText = leadingComment ? withoutLeadingComment(text) : text;
  const parsedLines = parseChordProBody(bodyText);
  // Trechos alinhados ({alinhar: sim} abaixo da tag), pela ordem das tags.
  const alignedOrds = alignedSectionOrdinals(bodyText);
  const percentOn = percentToggle ? percentToggle.checked : percentAsPrevious;
  const withPercent = percentOn ? replacePercentChords(parsedLines) : parsedLines;
  const hideComments = hideCommentsToggle ? hideCommentsToggle.checked : hideCommentsFixed;
  const lines = hideComments ? stripComments(withPercent) : withPercent;
  // Ordem do trecho (tag) de cada linha, pra saber quais estão alinhados.
  const sectionOrd: number[] = [];
  {
    let ord = -1;
    lines.forEach((l, i) => {
      if (hasTagChunk(l)) ord++;
      sectionOrd[i] = ord;
    });
  }

  // Linha alinhada que não cabe na tela nem apertando os compassos: deixa
  // quebrar (a prioridade é a letra caber).
  const viewRootRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const root = viewRootRef.current;
    if (!root || alignedOrds.size === 0) return;
    const fit = () => {
      for (const el of root.querySelectorAll<HTMLElement>('.aligned-line')) fitAlignedLine(el);
    };
    fit();
    window.addEventListener('resize', fit);
    return () => window.removeEventListener('resize', fit);
  });
  // Campo pra colar o link da música (play sem link).
  const [linkFormOpen, setLinkFormOpen] = useState(false);
  const [linkDraft, setLinkDraft] = useState('');
  const [linkError, setLinkError] = useState<string | null>(null);
  const linkInputRef = useRef<HTMLInputElement>(null);
  // O foco no campo é dado pelo app (autoFocus, ainda dentro do toque — no
  // iPhone o teclado só abre assim), mas o celular não rola até ele e o
  // teclado o cobre: traz o campo pro meio da tela, e de novo quando o
  // teclado termina de abrir (a área visível encolhe).
  useEffect(() => {
    if (!linkFormOpen) return;
    const reveal = () => linkInputRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    const focusTimer = setTimeout(reveal, 60);
    const keyboardTimer = setTimeout(reveal, 450);
    const viewport = window.visualViewport;
    viewport?.addEventListener('resize', reveal);
    return () => {
      clearTimeout(focusTimer);
      clearTimeout(keyboardTimer);
      viewport?.removeEventListener('resize', reveal);
    };
  }, [linkFormOpen]);
  function submitMusicLink(e: React.FormEvent) {
    e.preventDefault();
    const url = normalizeMusicLink(linkDraft);
    if (!url) {
      setLinkError('Cole um link do YouTube ou do Spotify.');
      return;
    }
    onAddMusicLink?.(url);
    setLinkFormOpen(false);
    setLinkDraft('');
    setLinkError(null);
  }

  // Toque longo num ícone do topo: tooltip com o nome (data-tip, aria-label
  // ou title), acima do ícone.
  const [actionTip, setActionTip] = useState<{ text: string; x: number; y: number } | null>(null);
  const actionTipTimer = useRef<number | null>(null);
  const actionTipHide = useRef<number | null>(null);
  const actionTipShown = useRef(false);
  function startActionTip(e: React.PointerEvent) {
    const el = (e.target as HTMLElement).closest<HTMLElement>('button, a, label');
    if (!el || !e.currentTarget.contains(el)) return;
    const text = el.dataset.tip || el.getAttribute('aria-label') || el.getAttribute('title');
    if (!text) return;
    actionTipShown.current = false;
    if (actionTipTimer.current) window.clearTimeout(actionTipTimer.current);
    actionTipTimer.current = window.setTimeout(() => {
      const r = el.getBoundingClientRect();
      const root = viewRootRef.current?.getBoundingClientRect();
      actionTipShown.current = true;
      if (actionTipHide.current) window.clearTimeout(actionTipHide.current);
      setActionTip({ text, x: r.left + r.width / 2 - (root?.left ?? 0), y: r.top - (root?.top ?? 0) - 8 });
    }, 450);
  }
  function endActionTip() {
    if (actionTipTimer.current) {
      window.clearTimeout(actionTipTimer.current);
      actionTipTimer.current = null;
    }
    if (actionTipShown.current) {
      if (actionTipHide.current) window.clearTimeout(actionTipHide.current);
      actionTipHide.current = window.setTimeout(() => setActionTip(null), 1400);
    }
  }

  // Menu ⋯ da música (grau, % → acorde anterior); fecha ao tocar fora.
  const [optionsOpen, setOptionsOpen] = useState(false);
  const optionsRef = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!optionsOpen) return;
    const close = (e: Event) => {
      if (!optionsRef.current?.contains(e.target as Node)) setOptionsOpen(false);
    };
    document.addEventListener('pointerdown', close);
    return () => document.removeEventListener('pointerdown', close);
  }, [optionsOpen]);
  // Seções recolhidas, pelo índice da linha que tem a {tag}. Zera quando o
  // texto muda, já que os índices deixam de bater com as linhas.
  const [collapsed, setCollapsed] = useState<Set<number>>(() => new Set());
  // Ocultar comentários tira linhas, o que também desloca os índices.
  useEffect(() => setCollapsed(new Set()), [text, hideComments]);
  const hidden = hiddenLines(lines, collapsed);

  function toggleSection(lineIndex: number) {
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(lineIndex)) next.delete(lineIndex);
      else next.add(lineIndex);
      return next;
    });
  }

  /** Só a primeira tag da linha ganha a seta e o clique — a seção é da
   * linha, não de cada tag. */
  function renderTag(label: string, lineIndex: number, isToggle: boolean, extraClass = '') {
    const className = `${extraClass}${tagClassName(label)}`;
    // data-section-tag / data-chord marcam o DOM pra quem precisa achar
    // seções e cifras na tela (ver scrollToSetlistSongStart em HomeShell).
    // Uma tag com a progressão embutida ("Intro - 1 | 4") conta como cifra.
    const marks = {
      'data-section-tag': label,
      ...(label.includes('|') ? { 'data-chord': '' } : {}),
    };
    if (!isToggle) {
      return (
        <span className={className} {...marks}>
          {label}
        </span>
      );
    }
    if (show) {
      const withPad = show.hasPad(label);
      const live = show.liveLine === lineIndex;
      return (
        <button
          type="button"
          {...marks}
          className={`${className} chunk-tag-toggle${withPad ? ' chunk-tag-pad' : ''}${live ? ' chunk-tag-live' : ''}`}
          aria-pressed={live}
          title={withPad ? (live ? 'Tirar o complemento' : 'Tocar o complemento') : label}
          onClick={(e) => {
            e.stopPropagation();
            show.onSectionTap(label, lineIndex);
          }}
        >
          {withPad && (
            <span className="chunk-tag-pad-icon" aria-hidden="true">
              <i />
              <i />
              <i />
            </span>
          )}
          {label}
        </button>
      );
    }
    const isCollapsed = collapsed.has(lineIndex);
    return (
      <button
        type="button"
        {...marks}
        className={`${className} chunk-tag-toggle`}
        aria-expanded={!isCollapsed}
        title={isCollapsed ? 'Expandir seção' : 'Recolher seção'}
        onClick={() => toggleSection(lineIndex)}
      >
        <span className="chunk-tag-chevron" aria-hidden="true">
          {isCollapsed ? '▸' : '▾'}
        </span>
        {label}
      </button>
    );
  }
  const fontVars = {
    ...(lyricFontSize != null ? { '--lyric-font-size': `${lyricFontSize}rem` } : {}),
    ...(chordFontSize != null ? { '--chord-font-size': `${chordFontSize}rem` } : {}),
    ...(tagFontSize != null ? { '--tag-font-size': `${tagFontSize}rem` } : {}),
  } as React.CSSProperties;

  function displayChord(chord: string): string {
    const clean = chord.endsWith('.') ? chord.slice(0, -1) : chord;
    if (viewKey === 'graus') return clean;
    try {
      return nashvilleToChord(clean, viewKey);
    } catch {
      return clean;
    }
  }

  // Combo do tom e ícone do link da música: aparecem na barra de ações da
  // música aberta e também na recolhida (ver songCollapse).
  // Tom HMS da música: marca a opção no combo e, quando é o tom escolhido,
  // o combo fica no azul escuro (o mesmo do Refrão).
  const hmsKey = getHmsKey(text);
  const sameKey = (a: string | null | undefined, b: string | null | undefined) =>
    Boolean(a && b && a.replace(/\s.*$/, '') === b.replace(/\s.*$/, ''));
  const tomIsHms = sameKey(hmsKey, preferredKey);
  const tomControl = keySelect ? (
    <label className={tomIsHms ? 'tom-select tom-select-hms' : 'tom-select'}>
      <span className="tom-select-label">Tom</span>
      {/* O combo fechado mostra só o tom (texto próprio); o <select>
          invisível por cima abre a lista com os rótulos completos. */}
      <span className="tom-select-value">{preferredKey}</span>
      <select className="tom-select-native" value={preferredKey} onChange={(e) => keySelect.onChange(e.target.value)}>
        {keySelect.options.map((k) => {
          const isOriginal = k === keySelect.originalKey;
          const isPreferred = k === preferredKey;
          const isHms = sameKey(k, hmsKey);
          return (
            <option
              key={k}
              value={k}
              style={{
                color: isPreferred ? '#4f9dff' : isOriginal ? '#ff6b6b' : undefined,
                fontWeight: isPreferred || isOriginal ? 700 : undefined,
              }}
            >
              {k}
              {isOriginal && isHms
                  ? ' (original) ♥'
                  : isOriginal
                    ? ' (original)'
                    : isHms
                      ? ' ♥'
                      : ''}
            </option>
          );
        })}
      </select>
    </label>
  ) : (
    <span className={tomIsHms ? 'tom-select tom-select-hms' : 'tom-select'}>
      <span className="tom-select-label">Tom</span>
      <strong>{preferredKey}</strong>
    </span>
  );
  function musicLinkControl(onAddClick: () => void = () => setLinkFormOpen((v) => !v)) {
    return header.musicLink ? (
      <a
        className="view-action view-action-image"
        href={header.musicLink}
        target="_blank"
        rel="noreferrer"
        aria-label="Ouvir a música"
        title="Ouvir a música"
      >
        {isYouTubeLink(header.musicLink) ? YOUTUBE_ICON : SPOTIFY_ICON}
      </a>
    ) : (
      onAddMusicLink && (
        <button
          type="button"
          className="view-action view-action-image view-action-empty"
          aria-label="Adicionar link da música"
          title="Adicionar link da música (Spotify ou YouTube)"
          aria-expanded={linkFormOpen}
          onClick={onAddClick}
        >
          {SPOTIFY_ICON}
        </button>
      )
    );
  }

  const title = header.title || 'Sem título';
  if (songCollapse?.collapsed) {
    return (
      // O card recolhido inteiro expande a música ao toque, não só o título.
      <div
        className="chordpro-view chordpro-view-collapsed"
        style={fontVars}
        role="button"
        tabIndex={0}
        aria-expanded={false}
        onClick={songCollapse.onToggle}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            songCollapse.onToggle();
          }
        }}
      >
        <h2 className="view-title">
          <span className="view-title-toggle">
            <span className="chunk-tag-chevron" aria-hidden="true">▸</span>
            {title}
          </span>
        </h2>
        {/* Recolhida: só o tom e o link da música; o resto, depois de aberta.
            Mexer neles não expande o card. */}
        <div className="view-actions view-actions-collapsed" onClick={(e) => e.stopPropagation()}>
          {tomControl}
          {musicLinkControl(() => {
            setLinkFormOpen(true);
            songCollapse.onToggle();
          })}
        </div>
      </div>
    );
  }

  const titleBlock = (
    <>
      <h2 className="view-title">
        {songCollapse ? (
          <button type="button" className="view-title-toggle" onClick={songCollapse.onToggle} aria-expanded>
            <span className="chunk-tag-chevron" aria-hidden="true">▾</span>
            {title}
          </button>
        ) : (
          title
        )}
      </h2>
      {showArtist && artistLine(header) && <p className="view-artist-line">{artistLine(header)}</p>}
    </>
  );

  return (
    <div
      className={editing ? 'chordpro-view chordpro-view-editing' : 'chordpro-view'}
      style={fontVars}
      ref={viewRootRef}
    >
      {editing && (
        // Etiqueta no canto superior direito, por cima (não empurra o título).
        <span className="editing-badge" aria-hidden="true">
          Editando
        </span>
      )}
      {headerActions ? (
        <div className="view-title-row">
          <div className="view-title-text">{titleBlock}</div>
          {headerActions}
        </div>
      ) : (
        titleBlock
      )}
      {/* Barra de ações: tom e, ao lado, os botões redondos iguais — o mesmo
          topo na tela da música e no setlist. */}
      <div
        className="view-actions"
        onPointerDown={startActionTip}
        onPointerUp={endActionTip}
        onPointerCancel={endActionTip}
        onPointerLeave={endActionTip}
        onContextMenu={(e) => e.preventDefault()}
        onClickCapture={(e) => {
          // Toque longo só mostra o nome — não aciona o botão.
          if (actionTipShown.current) {
            actionTipShown.current = false;
            e.preventDefault();
            e.stopPropagation();
          }
        }}
      >
        {actionTip && (
          <span className="action-tip" role="tooltip" style={{ left: actionTip.x, top: actionTip.y }}>
            {actionTip.text}
          </span>
        )}
        <div className="view-actions-key">
          {tomControl}
        </div>
        <div className="view-actions-buttons">
          {musicLinkControl()}
          {padButton && (
            <button
              type="button"
              className={padButton.configured ? 'view-action pad-button pad-button-on' : 'view-action pad-button'}
              onClick={padButton.onClick}
              aria-label={padButton.configured ? 'Pads da música' : 'Adicionar pad à música'}
              title={padButton.configured ? 'Pads da música' : 'Adicionar pad à música'}
            >
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round">
                <line x1="4" y1="10" x2="4" y2="14" />
                <line x1="8" y1="7" x2="8" y2="17" />
                <line x1="12" y1="4" x2="12" y2="20" />
                <line x1="16" y1="7" x2="16" y2="17" />
                <line x1="20" y1="10" x2="20" y2="14" />
              </svg>
            </button>
          )}
          {sourceUrl && (
            <a
              className="view-action view-action-image"
              href={sourceUrl}
              target="_blank"
              rel="noreferrer"
              aria-label="Abrir no Cifra Club"
              title="Abrir no Cifra Club"
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src="/icons/cifraclub.png" alt="" />
            </a>
          )}
          {commentButton && (
            <button
              type="button"
              className={
                commentOpen
                  ? 'view-action view-action-accent comment-button active'
                  : leadingComment
                    ? 'view-action view-action-accent comment-button'
                    : 'view-action comment-button comment-button-empty'
              }
              onClick={toggleComment}
              aria-expanded={commentOpen}
              aria-label={leadingComment ? 'Comentário da música' : 'Adicionar comentário'}
              title={leadingComment ? 'Comentário da música' : 'Adicionar comentário'}
            >
              <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
                {leadingComment && (
                  <>
                    <line x1="8" y1="9" x2="16" y2="9" />
                    <line x1="8" y1="13" x2="13" y2="13" />
                  </>
                )}
              </svg>
            </button>
          )}
          {grauToggle && (
            <button
              type="button"
              className={
                grauToggle.checked ? 'view-action view-action-accent active' : 'view-action view-action-accent'
              }
              aria-pressed={grauToggle.checked}
              aria-label={grauToggle.checked ? 'Grau (ligado)' : 'Grau'}
              data-tip={grauToggle.checked ? 'Grau: ligado — toque pra ver os acordes' : 'Grau: mostrar os acordes em graus'}
              onClick={() => grauToggle.onChange(!grauToggle.checked)}
            >
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <line x1="4" y1="9" x2="20" y2="9" />
                <line x1="4" y1="15" x2="20" y2="15" />
                <line x1="10" y1="3" x2="8" y2="21" />
                <line x1="16" y1="3" x2="14" y2="21" />
              </svg>
            </button>
          )}
          {onEditText && (
            <button
              type="button"
              className={editing ? 'view-action view-action-accent active' : 'view-action view-action-accent'}
              onClick={onEditText}
              aria-pressed={editing}
              aria-label={editing ? 'Concluir edição' : 'Editar letra'}
              title={editing ? 'Concluir edição' : 'Editar letra'}
            >
              <svg
                width="18"
                height="18"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5z" />
              </svg>
            </button>
          )}
          {onEditCode && (
            <button
              type="button"
              className="view-action view-action-accent"
              onClick={onEditCode}
              aria-label="Código ChordPro"
              title="Código ChordPro"
            >
              <svg width="18" height="18" viewBox="0 0 16 16" fill="currentColor">
                <path d="M10.478 1.647a.5.5 0 1 0-.956-.294l-4 13a.5.5 0 0 0 .956.294l4-13zM4.854 4.146a.5.5 0 0 1 0 .708L1.707 8l3.147 3.146a.5.5 0 0 1-.708.708l-3.5-3.5a.5.5 0 0 1 0-.708l3.5-3.5a.5.5 0 0 1 .708 0zm6.292 0a.5.5 0 0 0 0 .708L14.293 8l-3.147 3.146a.5.5 0 0 0 .708.708l3.5-3.5a.5.5 0 0 0 0-.708l-3.5-3.5a.5.5 0 0 0-.708 0z" />
              </svg>
            </button>
          )}
            {(grauToggle || percentToggle || hideCommentsToggle || onConfigurePads || onAddNoteAfter || onHmsKeyChange || extraMenu) && (
              <span className="song-options" ref={optionsRef}>
                <button
                  type="button"
                  className="view-action view-action-accent"
                  aria-label="Mais opções"
                  title="Mais opções"
                  aria-expanded={optionsOpen}
                  onClick={() => setOptionsOpen((v) => !v)}
                >
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor">
                    <circle cx="5" cy="12" r="2" />
                    <circle cx="12" cy="12" r="2" />
                    <circle cx="19" cy="12" r="2" />
                  </svg>
                </button>
                {optionsOpen && (
                  <span
                    className="menu-dropdown song-options-menu"
                    onClick={(e) => {
                      // Ação escolhida: fecha o menu (o "Salvar cópia" fica
                      // aberto, porque mostra o campo do nome ali dentro).
                      const item = (e.target as HTMLElement).closest('.menu-item-button');
                      if (item && !item.hasAttribute('data-keep-open')) setOptionsOpen(false);
                    }}
                  >
                    {onHmsKeyChange && (
                      <label className="menu-toggle hms-key-row">
                        <svg className="menu-icon" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                          <path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z" />
                        </svg>
                        Tom favorito
                        <span className="tom-select tom-select-hms tom-select-sm">
                          <select
                            value={hmsKey ?? ''}
                            onChange={(e) => onHmsKeyChange(e.target.value || null)}
                            aria-label="Tom favorito"
                          >
                            <option value="">—</option>
                            {(keySelect?.options ?? HMS_KEY_FALLBACK).map((k) => (
                              <option key={k} value={k}>
                                {k}
                              </option>
                            ))}
                          </select>
                        </span>
                      </label>
                    )}
                    {hideCommentsToggle && (
                      <label className="menu-toggle">
                        Ocultar comentários
                        <span className="switch">
                          <input
                            type="checkbox"
                            checked={hideCommentsToggle.checked}
                            onChange={(e) => hideCommentsToggle.onChange(e.target.checked)}
                          />
                          <span className="switch-track" />
                        </span>
                      </label>
                    )}
                    {extraMenu}
                    {onAddNoteAfter && (
                      <button
                        type="button"
                        className="menu-item-button"
                        onClick={() => {
                          setOptionsOpen(false);
                          onAddNoteAfter();
                        }}
                      >
                        Adicionar nota depois desta música
                      </button>
                    )}
                    {onConfigurePads && (
                      <button
                        type="button"
                        className="menu-item-button"
                        onClick={() => {
                          setOptionsOpen(false);
                          onConfigurePads();
                        }}
                      >
                        Pads da música (Show)…
                      </button>
                    )}
                    {percentToggle && (
                      <label className="menu-toggle">
                        Substituir % pelo acorde anterior
                        <span className="switch">
                          <input
                            type="checkbox"
                            checked={percentToggle.checked}
                            onChange={(e) => percentToggle.onChange(e.target.checked)}
                          />
                          <span className="switch-track" />
                        </span>
                      </label>
                    )}
                  </span>
                )}
              </span>
            )}
        </div>
      </div>
      {commentButton && commentOpen && (
        <div className="comment-panel">
          <textarea
            ref={commentAreaRef}
            className="comment-panel-text"
            value={commentDraft}
            placeholder="Escreva um comentário (tom, capotraste, levada…)"
            rows={2}
            onChange={(e) => {
              const value = e.target.value;
              setCommentDraft(value);
              if (commentTimer.current) clearTimeout(commentTimer.current);
              commentTimer.current = setTimeout(() => flushComment(value), 700);
            }}
          />
          <button
            type="button"
            className="comment-panel-close"
            aria-label="Fechar comentário"
            title="Fechar comentário"
            onClick={toggleComment}
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round">
              <line x1="18" y1="6" x2="6" y2="18" />
              <line x1="6" y1="6" x2="18" y2="18" />
            </svg>
          </button>
        </div>
      )}
      {linkFormOpen && !header.musicLink && (
        <form className="music-link-form" onSubmit={submitMusicLink}>
          <input
            type="url"
            inputMode="url"
            ref={linkInputRef}
            placeholder="Link do YouTube ou Spotify"
            value={linkDraft}
            onChange={(e) => {
              setLinkDraft(e.target.value);
              setLinkError(null);
            }}
            autoFocus
          />
          <button type="submit">Salvar</button>
          {linkError && <p className="error">{linkError}</p>}
        </form>
      )}
      {header.originalMinorKey && (
        <p className="key-disclaimer">
          {`Tom original é em tom menor (${header.originalMinorKey}) e está apresentada em (${header.key}) maior relativo.`}
        </p>
      )}
      {editing && editBody ? editBody : (
      <div
        className={onLongPressEdit ? 'view-body view-body-pressable' : 'view-body'}
        onPointerDown={onBodyPointerDown}
        onPointerMove={onBodyPointerMove}
        onPointerUp={onBodyPointerUp}
        onPointerCancel={cancelPress}
        onContextMenu={onLongPressEdit ? (e) => e.preventDefault() : undefined}
        onClickCapture={(e) => {
          if (swallowClick.current) {
            swallowClick.current = false;
            e.stopPropagation();
            e.preventDefault();
          }
        }}
      >
        {(repeatMarks ? (r: React.ReactNode[]) => wrapRepeatMarks(lines, r, repeatMarks) : (r: React.ReactNode[]) => groupSections(lines, show ? show.liveLine : null, r))(lines.map((line, i) => {
          if (line.type === 'text' && line.text.startsWith(REPEAT_MARK)) {
            const anchor = line.text.match(new RegExp(`^${REPEAT_MARK}line:(\\d+)`));
            return anchor ? <span key={i} className="repeat-anchor" data-src-line={anchor[1]} /> : null;
          }
          if (hidden[i]) return null;
          if (line.type === 'blank') return <div key={i} className="view-blank" />;
          if (line.type === 'text') {
            return (
              <p key={i} className="view-line" data-seg={line.text} data-seg-at={0}>
                {renderAnnotated(line.text, false)}
              </p>
            );
          }
          // Uma linha que só tem {tag} + acorde(s) sem letra (ex: "{Verso 1}
          // [1 | 4 | 1 | 47M]") não é um par "acorde em cima da sílaba" — é
          // rótulo + progressão. Empilhar em duas linhas (o layout normal de
          // chord-over-lyric) faria o rótulo e a progressão parecerem
          // desalinhados; aqui os dois ficam lado a lado, na mesma linha.
          const hasTag = line.chunks.some((c) => c.kind === 'tag');
          const firstTag = line.chunks.findIndex((c) => c.kind === 'tag');
          const hasRealLyric = line.chunks.some((c) => c.kind === 'chord' && c.lyric.trim() !== '');
          // Linha só de acordes ("[6m]   [1/3]", uma passagem instrumental):
          // também lado a lado, com espaço fixo entre eles — como acorde em
          // cima de espaços, eles saíam colados ("6m1/3") e com "_" embaixo.
          const chordOnly =
            !hasTag && !hasRealLyric && line.chunks.some((c) => c.kind === 'chord' && c.chord !== null);
          if ((hasTag || chordOnly) && !hasRealLyric) {
            return (
              <p key={i} className={chordOnly ? 'view-line view-line-chords' : 'view-line'}>
                {line.chunks
                  .filter((c) => c.kind === 'tag' || c.chord !== null)
                  .map((chunk, j, shown) => (
                    <span key={j}>
                      {j > 0 && '  '}
                      {chunk.kind === 'tag' ? (
                        renderTag(chunk.label, i, shown.findIndex((c) => c.kind === 'tag') === j)
                      ) : (
                        <span
                          className={
                            chunk.chord!.includes('|')
                              ? 'chunk-chord chunk-chord-plain'
                              : 'chunk-chord'
                          }
                          data-chord=""
                        >
                          {displayChord(chunk.chord!)}
                        </span>
                      )}
                    </span>
                  ))}
              </p>
            );
          }
          // Caixa alta decidida na linha inteira, com as palavras que um
          // acorde divide ("DA[5]NÇAREMOS") juntas; tag conta como 1 espaço.
          const lineCaps = capsMask(
            line.chunks.map((c) => (c.kind === 'tag' ? ' ' : c.lyric)).join('')
          );
          const units = toWordUnits(line.chunks);
          const alignedLine =
            alignedOrds.has(sectionOrd[i]) &&
            line.chunks.some((c) => c.kind === 'chord' && c.chord !== null);
          const renderUnit = (unit: WordPiece[], u: number, extraClass = '') => (
            <span className={`chunk-word${extraClass}`} key={u}>
              {unit.map(({ chunk, index: j, lyric, first, offset, inChunk }, k) =>
                chunk.kind === 'tag' ? (
                  <span className="chunk" key={k}>
                    <span className="chunk-chord">{NBSP}</span>
                    {renderTag(chunk.label, i, j === firstTag, 'chunk-lyric ')}
                  </span>
                ) : (
                  <span className="chunk" key={k}>
                    <span
                      className={
                        first && chunk.chord !== null && chunk.chord.includes('|')
                          ? 'chunk-chord chunk-chord-plain'
                          : 'chunk-chord'
                      }
                      data-chord={first && chunk.chord !== null ? '' : undefined}
                    >
                      {first && chunk.chord !== null ? displayChord(chunk.chord) : NBSP}
                    </span>
                    <span
                      className="chunk-lyric"
                      data-seg={chunk.lyric}
                      data-seg-at={inChunk}
                    >
                      {lyric
                        ? (() => {
                            const mask = lineCaps.slice(offset, offset + lyric.length);
                            const shown = alignedLine
                              ? collapseSpaces(lyric, mask, first && chunk.chord !== null)
                              : { text: lyric, mask };
                            return renderAnnotated(
                              shown.text,
                              first &&
                                chunk.chord !== null &&
                                showBeatMark &&
                                !chunk.chord.endsWith('.') &&
                                !chunk.chord.includes('|'),
                              shown.mask
                            );
                          })()
                        : NBSP}
                    </span>
                  </span>
                )
              )}
            </span>
          );
          // Trecho alinhado: cada compasso (palavras a partir de um acorde)
          // começa numa coluna da tela — ver alignedPositions.
          if (alignedLine) {
            // Cada compasso começa na CIFRA: acorde no meio da palavra
            // ("gos[1]to") deixa o pedaço de antes ("gos") no fim do compasso
            // anterior, encostado na divisa — a palavra continua inteira.
            const groups = groupMeasures(units);
            const pos = alignedPositions(groups.length);
            let u = 0;
            return (
              <div key={i} className="view-line chords-line aligned-line">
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
            <div key={i} className="view-line chords-line">
              {units.map((unit, u) => renderUnit(unit, u))}
            </div>
          );
        }))}
      </div>
      )}
      {onScrollToTop && (
        <p className="view-footer">
          <button type="button" className="source-link" onClick={onScrollToTop}>
            <svg
              width="12"
              height="12"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <line x1="12" y1="19" x2="12" y2="5" />
              <polyline points="5 12 12 5 19 12" />
            </svg>
            topo da música
          </button>
          {onScrollToSetlistTop && (
            <button type="button" className="source-link" onClick={onScrollToSetlistTop}>
              <svg
                width="12"
                height="12"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <polyline points="17 11 12 6 7 11" />
                <polyline points="17 18 12 13 7 18" />
              </svg>
              topo do setlist
            </button>
          )}
        </p>
      )}
    </div>
  );
}
