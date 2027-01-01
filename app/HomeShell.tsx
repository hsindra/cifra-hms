'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import {
  DndContext,
  PointerSensor,
  TouchSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
} from '@dnd-kit/core';
import {
  SortableContext,
  arrayMove,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import type { ResolvedSetlist, SongLookupResponse } from '@/lib/types';
import {
  addSectionProgressions,
  flowSections,
  moveChordsToSyllableStart,
  removeBlankLines,
  findRepeatedBlocks,
  markRepeatedBlocks,
  removeLineRanges,
  repeatRange,
  type LineRange,
  type RepeatedBlock,
  parseChordProHeader,
  setMusicLink,
  uppercaseSectionStarts,
  setHmsKey,
  timeAndArtist,
  getHmsKey,
  isHmsKey,
} from '@/lib/chordpro';

const UNDO_MAX_STEPS = 100;

/** Quanto tempo segurar o nome do setlist pra abrir o campo de renomear. */
const LONG_PRESS_MS = 550;

const CHORD_COLOR_OPTIONS: { value: ChordColor; label: string }[] = [
  { value: 'red', label: 'Vermelho' },
  { value: 'orange', label: 'Laranja' },
  { value: 'yellow', label: 'Amarelo' },
  { value: 'blue', label: 'Azul claro' },
];

// Lápis: editar a letra direto na apresentação (ChordProEditView).
const PENCIL_ICON = (
  <svg
    width="16"
    height="16"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    <path d="M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5z" />
  </svg>
);

/** Gesto de deslizar pra esquerda que recolhe uma música do setlist. */
const SWIPE_MIN_DISTANCE = 60;
const SWIPE_MAX_MS = 700;
const UNDO_TYPING_GROUP_MS = 1000;

const FLOW_BUTTON_TITLE = 'Juntar linhas de cada seção (quebra pela largura da tela)';
const TAG_CHORDS_BUTTON_TITLE = 'Montar nas tags a sequência de acordes da seção';

/** Atalhos de criar tag de seção no editor de código — o rótulo segue o
 * mesmo texto que ChordProView usa pra colorir a tag (refrão, ponte...). */
/** Ícones (14px, traço) dos itens do menu ☰. */
const NAV_ICONS: Record<string, React.ReactNode> = {
  music: (
    <>
      <path d="M9 18V5l12-2v13" /><circle cx="6" cy="18" r="3" /><circle cx="18" cy="16" r="3" />
    </>
  ),
  list: (
    <>
      <line x1="8" y1="6" x2="21" y2="6" /><line x1="8" y1="12" x2="21" y2="12" /><line x1="8" y1="18" x2="21" y2="18" /><line x1="3" y1="6" x2="3.01" y2="6" /><line x1="3" y1="12" x2="3.01" y2="12" /><line x1="3" y1="18" x2="3.01" y2="18" />
    </>
  ),
  pads: (
    <>
      <path d="M22 12h-4l-3 9L9 3l-3 9H2" />
    </>
  ),
  dups: (
    <>
      <rect x="9" y="9" width="13" height="13" rx="2" /><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
    </>
  ),
  trash: (
    <>
      <polyline points="3 6 5 6 21 6" /><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" /><path d="M10 11v6M14 11v6" /><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2" />
    </>
  ),
  convert: (
    <>
      <path d="M17 1l4 4-4 4" /><path d="M3 11V9a4 4 0 0 1 4-4h14" /><path d="M7 23l-4-4 4-4" /><path d="M21 13v2a4 4 0 0 1-4 4H3" />
    </>
  ),
  cut: (
    <>
      <circle cx="6" cy="6" r="3" /><circle cx="6" cy="18" r="3" /><line x1="20" y1="4" x2="8.12" y2="15.88" /><line x1="14.47" y1="14.48" x2="20" y2="20" /><line x1="8.12" y1="8.12" x2="12" y2="12" />
    </>
  ),
  type: (
    <>
      <polyline points="4 7 4 4 20 4 20 7" /><line x1="9" y1="20" x2="15" y2="20" /><line x1="12" y1="4" x2="12" y2="20" />
    </>
  ),
  chord: (
    <>
      <path d="M9 18V5l12-2v13" /><circle cx="6" cy="18" r="3" />
    </>
  ),
  tag: (
    <>
      <path d="M20.59 13.41 13.42 20.58a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82z" /><line x1="7" y1="7" x2="7.01" y2="7" />
    </>
  ),
  color: (
    <>
      <path d="M12 2.69l5.66 5.66a8 8 0 1 1-11.31 0z" />
    </>
  ),
  top: (
    <>
      <rect x="3" y="3" width="18" height="18" rx="2" /><line x1="3" y1="9" x2="21" y2="9" />
    </>
  ),
  sun: (
    <>
      <circle cx="12" cy="12" r="4" /><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M4.93 19.07l1.41-1.41M17.66 6.34l1.41-1.41" />
    </>
  ),
  dashboard: (
    <>
      <line x1="18" y1="20" x2="18" y2="10" />
      <line x1="12" y1="20" x2="12" y2="4" />
      <line x1="6" y1="20" x2="6" y2="14" />
    </>
  ),
  logout: (
    <>
      <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" /><polyline points="16 17 21 12 16 7" /><line x1="21" y1="12" x2="9" y2="12" />
    </>
  ),
};

function navIcon(name: string) {
  return (
    <svg
      className="menu-icon"
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {NAV_ICONS[name]}
    </svg>
  );
}

const SECTION_TAG_BUTTONS = [
  { letter: 'V', label: 'Verso' },
  { letter: 'Pr', label: 'Pré-refrão' },
  { letter: 'R', label: 'Refrão' },
  { letter: 'P', label: 'Ponte' },
];

// Ícone de etiqueta (tag).
const TAG_CHORDS_ICON = (
  <svg
    width="16"
    height="16"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    <path d="M20.59 13.41 13.42 20.58a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82z" />
    <circle cx="7" cy="7" r="1.5" />
  </svg>
);

// Ícone "quebra automática de texto": linhas com uma seta de retorno.
const FLOW_ICON = (
  <svg
    width="16"
    height="16"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    <path d="M3 6h18" />
    <path d="M3 12h15a3 3 0 0 1 0 6h-4" />
    <path d="m16 16-2 2 2 2" />
    <path d="M3 18h7" />
  </svg>
);
import { songMatchScore, MATCH_THRESHOLD } from '@/lib/fuzzyMatch';
import type { Setlist, SavedSong } from '@/lib/store';
import { CHORD_COLORS, type ChordColor } from '@/lib/chordColors';
import ChordProView, { MusicLinkIcon, SongOptionsMenu, type EditCaret } from './ChordProView';
import PadsLibrary from './PadsLibrary';
import Dashboard, { type DashDetail, type DashTab } from './Dashboard';
import SetlistNoteBlock from './SetlistNoteBlock';
import { NOTE_COLORS, type SetlistNote } from '@/lib/setlistNote';
import SongPadsSheet from './SongPadsSheet';
import { getPadEngine, type PadEngineState, type PadSlot } from '@/lib/padEngine';
import {
  findTimbre,
  parseSongPads,
  pickPadFile,
  keyPitch,
  sectionPad,
  transposeMark,
  type PadTimbre,
} from '@/lib/pads';
import ChordProEditView from './ChordProEditView';
import { useDampedTouchScroll } from './useDampedTouchScroll';
import { keyOption, spellKeyLike } from '@/lib/transpose';

type Mode = 'search' | 'saved' | 'setlists' | 'pads' | 'dashboard';
type ViewMode = 'view' | 'edit' | 'code';

const KEY_OPTIONS = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];
// Espelha lib/store.ts DEFAULT_SETTINGS — usados como base do "100%" nos
// controles de tamanho de fonte (não importa DEFAULT_SETTINGS diretamente
// porque lib/store.ts puxa dependências server-only pro bundle do cliente).
const DEFAULT_LYRIC_FONT_SIZE = 0.9;
const DEFAULT_CHORD_FONT_SIZE = 1;
const DEFAULT_TAG_FONT_SIZE = 0.9;
const DEFAULT_LYRIC_WHITE = 0.91;

/** Falls back to the first concrete key when the song's original/saved key
 * isn't one of the ones the preferred-key combo offers (e.g. a minor key). */
/** Tom no nome do combo (KEY_OPTIONS): "F#" → "Gb", "C#" → "Db". Antes, um
 * tom com sustenido não achava opção e virava C — e a cifra inteira era
 * transposta pra C (Tu És Bom). */
function normalizeKey(key: string | undefined): string {
  if (key && KEY_OPTIONS.includes(key)) return key;
  return keyOption(key, KEY_OPTIONS) ?? KEY_OPTIONS[0];
}

/** Combo de tom editável, no mesmo visual do badge "Tom: X" — usado nas
 * listas compactas (lista de setlists e topo da tela de setlist aberto)
 * pra permitir trocar o tom sem precisar rolar até o bloco de acordes da
 * música. stopPropagation porque essas listas às vezes ficam dentro de um
 * card inteiro clicável (abre o setlist ao clicar em qualquer lugar). */
function renderTomSelect(
  value: string,
  originalKey: string | undefined,
  onChange: (k: string) => void,
  /** Tom HMS da música: marca a opção e, se for o escolhido, azul escuro. */
  hmsKey?: string | null
) {
  const bare = (k: string) => k.replace(/\s.*$/, '');
  const isHmsSelected = Boolean(hmsKey && bare(hmsKey) === bare(value));
  return (
    <label
      className={isHmsSelected ? 'tom-select tom-select-sm tom-select-hms' : 'tom-select tom-select-sm'}
      onClick={(e) => e.stopPropagation()}
    >
      <span className="tom-select-label">Tom</span>
      {/* O combo fechado mostra só o tom (texto próprio); o <select>
          invisível por cima abre a lista com os rótulos completos. */}
      <span className="tom-select-value">{value}</span>
      <select className="tom-select-native" value={value} onChange={(e) => onChange(e.target.value)}>
        {KEY_OPTIONS.map((k) => {
          const isOriginal = k === originalKey;
          const isPreferred = k === value;
          const isHms = Boolean(hmsKey && bare(hmsKey) === k);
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
  );
}

/** Uma linha do sumário do setlist (título + tom) enquanto o modo "Ordenar"
 * está ligado — ganha a alcinha de arrastar e o X de remover; fora desse
 * modo a lista usa o <li> simples (título clicável rola até a música). */
function SortableTocRow({
  id,
  number,
  title,
  artist,
  preferredKey,
  originalKey,
  onKeyChange,
  onRemove,
  note,
  hmsKey,
}: {
  id: string;
  number: number;
  /** Item que é uma nota: mostra o texto, sem número nem tom. */
  note?: SetlistNote;
  hmsKey?: string | null;
  title: string;
  artist?: string;
  preferredKey: string;
  originalKey: string | undefined;
  onKeyChange: (k: string) => void;
  onRemove: () => void;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id,
  });
  return (
    <li
      ref={setNodeRef}
      className={isDragging ? 'setlist-toc-row dragging' : 'setlist-toc-row'}
      style={{ transform: CSS.Transform.toString(transform), transition }}
    >
      <button
        type="button"
        className="reorder-handle"
        aria-label="Arrastar"
        {...attributes}
        {...listeners}
      >
        <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor">
          <circle cx="9" cy="6" r="1.5" />
          <circle cx="15" cy="6" r="1.5" />
          <circle cx="9" cy="12" r="1.5" />
          <circle cx="15" cy="12" r="1.5" />
          <circle cx="9" cy="18" r="1.5" />
          <circle cx="15" cy="18" r="1.5" />
        </svg>
      </button>
      {note ? (
        <>
          <span className="setlist-toc-note-icon" aria-hidden="true">✎</span>
          <span className="setlist-toc-title-btn setlist-toc-note"
                        style={noteTextStyle(note)}>
            {note.text.split('\n')[0] || 'Nota'}
          </span>
        </>
      ) : (
        <>
          <span className="setlist-toc-num">{number}</span>
          <span className="setlist-toc-title-btn">
            {title}
            {artist && <small className="setlist-toc-artist">{artist}</small>}
          </span>
          {renderTomSelect(preferredKey, originalKey, onKeyChange, hmsKey)}
        </>
      )}
      <button type="button" className="reorder-remove" aria-label="Remover" onClick={onRemove}>
        ×
      </button>
    </li>
  );
}

interface ViewerMeta {
  id?: string;
  sourceUrl?: string;
}

// Client-side heuristic only, to decide which field to send — doesn't import
// lib/cifraclub.ts here since that pulls in server-only scraping deps. The
// API route re-validates with the real normalizeCifraUrl().
function looksLikeCifraUrl(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed) return false;
  const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  try {
    return /(^|\.)cifraclub\.com\.br$/i.test(new URL(withScheme).hostname);
  } catch {
    return false;
  }
}

// Só troca o URL na barra de endereço (history.pushState) em vez de usar o
// router do Next — assim a navegação entre música/setlist/listas continua
// usando o estado local existente (instantânea, sem refetch), e o URL vira
// só um espelho pra permitir link direto/compartilhável. As rotas reais em
// app/song/[id] e app/setlist/[id] existem só pra resolver o load a frio.
function navigateTo(path: string) {
  if (window.location.pathname !== path) {
    window.history.pushState(null, '', path);
  }
}

/** Músicas por página na lista "Músicas". */
const SONG_PAGE_SIZE = 10;

/** Nome "normalizado" pra achar músicas duplicadas: sem acento, maiúscula
 * nem pontuação, espaços juntados. */
function dupTitleKey(title: string): string {
  return title
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/** Altura da área do relógio/notch (env(safe-area-inset-top)), medida
 * uma vez com um elemento de teste. */
let cachedSafeTop: number | null = null;
function safeAreaTop(): number {
  if (cachedSafeTop !== null) return cachedSafeTop;
  const probe = document.createElement('div');
  probe.style.cssText = 'position:fixed;top:0;visibility:hidden;padding-top:env(safe-area-inset-top,0px)';
  document.body.appendChild(probe);
  cachedSafeTop = parseFloat(getComputedStyle(probe).paddingTop) || 0;
  probe.remove();
  return cachedSafeTop;
}

/** Cor do texto da nota (lista do topo / reordenar). */
function noteTextStyle(note: SetlistNote): React.CSSProperties {
  return { '--note-text': (NOTE_COLORS[note.color] ?? NOTE_COLORS.yellow).text } as React.CSSProperties;
}

/** "N músicas" contando só as músicas (notas não contam). */
function songCountLabel(items: { note?: unknown }[]): string {
  const n = items.filter((it) => !it.note).length;
  return n === 1 ? '1 música' : `${n} músicas`;
}

/** Número de cada música na ordem do setlist (notas ficam sem número). */
function songNumbers(items: { note?: unknown }[]): (number | null)[] {
  let n = 0;
  return items.map((it) => (it.note ? null : ++n));
}

/** Janela do duplo toque nas músicas do setlist. */
const DOUBLE_TAP_MS = 350;

export default function Home({
  initialSongId,
  initialSetlistId,
}: {
  initialSongId?: string;
  initialSetlistId?: string;
}) {
  const [mode, setMode] = useState<Mode>('saved');
  const [song, setSong] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [results, setResults] = useState<SongLookupResponse[] | null>(null);

  const [chordpro, setChordpro] = useState<string | null>(null);
  // Pilha de versões do texto ChordPro antes de cada edição (digitação ou
  // atalho) — cada clique em "Desfazer" volta uma, sem depender do undo
  // nativo do navegador (inconsistente com textarea controlado por React).
  // Digitação seguida (pausas < 1s) conta como uma edição só.
  const [undoStack, setUndoStack] = useState<string[]>([]);
  // "Desfazer" da edição rápida (⋯): o texto de antes da última ação
  // (caixa alta / sílabas) — só vale enquanto nada mais mudou depois.
  // Código: lista de tags (botão { }) aberta embaixo da barra de atalhos.
  const [tagPickerOpen, setTagPickerOpen] = useState(false);
  const [tagPickerText, setTagPickerText] = useState('');
  // Dashboard: card aberto em "Ver top 50" (voltar volta pro Dashboard).
  const [dashDetail, setDashDetail] = useState<DashDetail | null>(null);
  const [dashTab, setDashTab] = useState<DashTab>('top');
  const [dashboardOpening, setDashboardOpening] = useState<string | null>(null);
  const [quickUndo, setQuickUndo] = useState<{ before: string; after: string } | null>(null);
  // "Remover trechos repetidos": revisão antes de apagar (cada trecho pode
  // ser desmarcado).
  const [repeatReview, setRepeatReview] = useState<{
    text: string;
    save: (next: string) => void;
    repeats: RepeatedBlock[];
    /** Faixa de cada trecho — ajustável arrastando a borda da moldura. */
    ranges: LineRange[];
    keep: boolean[];
    /** Aberto na tela de código: mostra o código riscado (remove tudo ou nada). */
    code: boolean;
  } | null>(null);
  const lastTypingAtRef = useRef(0);
  const codeTextareaRef = useRef<HTMLTextAreaElement>(null);
  /** Tooltip dos atalhos do código: aparece segurando o botão (toque longo),
   * já que no celular o `title` nativo não aparece. */
  const [shortcutTip, setShortcutTip] = useState<{ text: string; x: number; y: number } | null>(null);
  const shortcutTipTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const shortcutTipShown = useRef(false);
  // Setlist de onde a música individual foi aberta via link "código" (ver
  // openSavedForCodeEdit) — se presente, o voltar (Visualização ou Código)
  // reabre esse setlist em vez de ir pra tela inicial.
  const [returnToSetlistId, setReturnToSetlistId] = useState<string | null>(null);

  // ---- Modo Show (pads) ----
  const [padTimbres, setPadTimbres] = useState<PadTimbre[] | null>(null);
  const padTimbresRef = useRef<PadTimbre[] | null>(null);
  const [padSheet, setPadSheet] = useState<{
    title: string;
    text: string;
    onSave: (next: string) => void;
  } | null>(null);
  /** Nota do setlist em edição (id) e menu do "+" (música / nota). */
  const [editingNoteId, setEditingNoteId] = useState<string | null>(null);
  const [addMenuOpen, setAddMenuOpen] = useState(false);
  const addMenuRef = useRef<HTMLDivElement>(null);
  const notePersistTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** Toque longo na letra: onde pôr o cursor ao abrir a edição (música
   * aberta / música do setlist). */
  const [editCaret, setEditCaret] = useState<EditCaret | null>(null);
  const [setlistEditCaret, setSetlistEditCaret] = useState<EditCaret | null>(null);
  const suppressSetlistClick = useRef(false);
  const [showOn, setShowOn] = useState(false);
  /** Música cuja base está tocando: 'single' (música aberta) ou 's:<índice>'. */
  const [showSong, setShowSong] = useState<string | null>(null);
  const showSongRef = useRef<string | null>(null);
  showSongRef.current = showSong;
  /** Trecho com complemento tocando: linha da tag dentro da música. */
  const [showLive, setShowLive] = useState<{ song: string; line: number } | null>(null);
  const [padState, setPadState] = useState<PadEngineState | null>(null);
  const [showVolumeOpen, setShowVolumeOpen] = useState(false);
  /** Tom da música cuja base está tocando (mostrado no botão do Show). */
  const [showKey, setShowKey] = useState<string | null>(null);
  const [showPillTop, setShowPillTop] = useState<number | undefined>(undefined);
  /** Música logo abaixo da barra do Show (a que o play da barra toca). */
  const [showTarget, setShowTarget] = useState<number | null>(null);
  const lastShowSongRef = useRef<{ ref: string; text: string; key: string } | null>(null);
  /** Nome do setlist de origem, mostrado no "Voltar para …". */
  const [returnToSetlistName, setReturnToSetlistName] = useState<string | null>(null);
  const [viewerMeta, setViewerMeta] = useState<ViewerMeta>({});
  const [viewMode, setViewMode] = useState<ViewMode>('view');
  const [showGrau, setShowGrau] = useState(true);
  const [preferredKey, setPreferredKey] = useState<string>(KEY_OPTIONS[0]);
  const [showBeatMark, setShowBeatMark] = useState(true);
  const [saving, setSaving] = useState(false);
  const [saveMessage, setSaveMessage] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const [navMenuOpen, setNavMenuOpen] = useState(false);
  const navMenuRef = useRef<HTMLDivElement>(null);
  // Preferências gerais (menu Configurações) — persistem no banco (GET/PUT
  // /api/settings), não por música: são sobre COMO importar. Os defaults
  // aqui só valem até a primeira leitura do servidor completar.
  const [convertMinorToRelativeMajor, setConvertMinorToRelativeMajor] = useState(true);
  const [stripTablature, setStripTablature] = useState(false);
  const [lyricFontSize, setLyricFontSize] = useState(0.9);
  const [chordColor, setChordColor] = useState<ChordColor>('red');
  // Cor dos acordes vale pra tela toda (música, setlist, edição).
  useEffect(() => {
    document.documentElement.style.setProperty('--chord-color', CHORD_COLORS[chordColor]);
  }, [chordColor]);
  // Tamanho do topo das músicas/setlist: compacto (padrão) ou padrão.
  const [headerSize, setHeaderSize] = useState<'compact' | 'standard'>('compact');
  useEffect(() => {
    document.documentElement.classList.toggle('header-standard', headerSize === 'standard');
  }, [headerSize]);
  // Brilho da letra (tema escuro): de cinza claro a branco puro.
  const [lyricWhite, setLyricWhite] = useState(DEFAULT_LYRIC_WHITE);
  useEffect(() => {
    document.documentElement.style.setProperty('--lyric-lightness', `${Math.round(lyricWhite * 100)}%`);
  }, [lyricWhite]);
  const [chordFontSize, setChordFontSize] = useState(1);
  const [tagFontSize, setTagFontSize] = useState(0.9);
  const [showSaveCopy, setShowSaveCopy] = useState(false);
  const [copyTitle, setCopyTitle] = useState('');
  const [copySaving, setCopySaving] = useState(false);

  const [savedSongs, setSavedSongs] = useState<SavedSong[] | null>(null);
  const [savedLoading, setSavedLoading] = useState(false);
  const [savedError, setSavedError] = useState<string | null>(null);
  const [songSortMode, setSongSortMode] = useState<'alphabetical' | 'recent' | 'key'>('recent');
  // Filtro "Duplicadas": só as músicas repetidas, agrupadas pelo nome.
  const [songOnlyDups, setSongOnlyDups] = useState(false);
  // Filtro "tom favorito" (♥): só as músicas cujo tom favorito é esse.
  const [songFavFilter, setSongFavFilter] = useState('');
  // Modo "Excluir" da lista: lixeira em cada música; as marcadas saem juntas.
  const [songDeleteMode, setSongDeleteMode] = useState(false);
  const [songsMarked, setSongsMarked] = useState<Set<string>>(new Set());
  const [songsDeleting, setSongsDeleting] = useState(false);
  // Mesmo modo pra lista de setlists (aberto pelo menu ☰).
  const [setlistDeleteMode, setSetlistDeleteMode] = useState(false);
  const [setlistsMarked, setSetlistsMarked] = useState<Set<string>>(new Set());
  const [setlistsDeleting, setSetlistsDeleting] = useState(false);
  const [songKeyFilter, setSongKeyFilter] = useState('');
  /** Página atual da lista de músicas (0 = primeira), SONG_PAGE_SIZE por página. */
  const [songPage, setSongPage] = useState(0);
  const songListTopRef = useRef<HTMLDivElement>(null);
  const [setlistPage, setSetlistPage] = useState(0);
  const setlistListTopRef = useRef<HTMLDivElement>(null);

  const [setlists, setSetlists] = useState<Setlist[] | null>(null);
  const [setlistsLoading, setSetlistsLoading] = useState(false);
  const [setlistsError, setSetlistsError] = useState<string | null>(null);

  const [creatingSetlist, setCreatingSetlist] = useState(false);
  const [setlistName, setSetlistName] = useState('');
  const [draftItems, setDraftItems] = useState<{ song: SavedSong; preferredKey: string }[]>([]);
  const [setlistSongQuery, setSetlistSongQuery] = useState('');
  const [setlistSearchResults, setSetlistSearchResults] = useState<SongLookupResponse[] | null>(
    null
  );
  const [setlistSearching, setSetlistSearching] = useState(false);
  const [setlistPickerError, setSetlistPickerError] = useState<string | null>(null);
  const [setlistAddingResult, setSetlistAddingResult] = useState<SongLookupResponse | null>(null);
  const [savingSetlist, setSavingSetlist] = useState(false);
  const [setlistFormError, setSetlistFormError] = useState<string | null>(null);

  const [openSetlist, setOpenSetlist] = useState<ResolvedSetlist | null>(null);
  // Rolagem por toque mais contida na música/setlist; no Dashboard, a nativa.
  useDampedTouchScroll(!(mode === 'dashboard' && !chordpro && !openSetlist));
  const [openSetlistError, setOpenSetlistError] = useState<string | null>(null);
  const [setlistNotice, setSetlistNotice] = useState<string | null>(null);
  // Renomear o setlist: segurar o dedo (ou o clique) no nome abre o campo.
  const [renamingSetlist, setRenamingSetlist] = useState(false);
  const [setlistCopied, setSetlistCopied] = useState(false);
  const [sharingSetlist, setSharingSetlist] = useState(false);
  const [setlistNameDraft, setSetlistNameDraft] = useState('');
  const setlistNamePressRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [exportingPdf, setExportingPdf] = useState(false);
  const [applyingSetlistCaps, setApplyingSetlistCaps] = useState(false);
  const [setlistGrau, setSetlistGrau] = useState(true);
  // Opções gerais do setlist (engrenagem) — valem pra todas as músicas; o
  // menu ⋯ de cada música sobrepõe, até mexerem aqui de novo.
  const [setlistPercent, setSetlistPercent] = useState(false);
  const [setlistHideComments, setSetlistHideComments] = useState(false);
  // Grau por música no setlist (caixa "grau" de cada música), por índice —
  // sobrepõe o setlistGrau geral. Mexer no geral, abrir outro setlist ou
  // reordenar/remover músicas (que muda os índices) zera tudo.
  const [setlistSongGrau, setSetlistSongGrau] = useState<Record<number, boolean>>({});
  // Músicas recolhidas no setlist (só o título aparece), por índice — zera
  // nas mesmas situações do grau por música, exceto ao mexer no grau geral.
  const [setlistSongCollapsed, setSetlistSongCollapsed] = useState<Record<number, boolean>>({});
  // "Substituir % pelo acorde anterior" por música do setlist (menu ⋯).
  const [setlistSongPercent, setSetlistSongPercent] = useState<Record<number, boolean>>({});
  // "Ocultar comentários" por música do setlist (menu ⋯).
  const [setlistSongHideComments, setSetlistSongHideComments] = useState<Record<number, boolean>>(
    {}
  );
  // Música do setlist em edição da letra (lápis), por índice.
  const [setlistSongEditing, setSetlistSongEditing] = useState<number | null>(null);
  const [addingToSetlist, setAddingToSetlist] = useState(false);
  const [reorderingSetlist, setReorderingSetlist] = useState(false);
  const [setlistMenuOpen, setSetlistMenuOpen] = useState(false);
  const setlistMenuRef = useRef<HTMLDivElement>(null);
  const [expandedSetlistIds, setExpandedSetlistIds] = useState<Set<string>>(new Set());
  const setlistSongBlockRefs = useRef<Map<number, HTMLDivElement>>(new Map());

  const header = chordpro ? parseChordProHeader(chordpro) : null;

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    await runSongSearch(song);
  }

  /** Busca por nome (ou link) — o campo do topo e o Dashboard (faixa do
   * Spotify que ainda não está salva). */
  async function runSongSearch(song: string) {
    setMode('search');
    setLoading(true);
    setError(null);
    setResults(null);
    closeViewer();
    try {
      const body = {
        ...(looksLikeCifraUrl(song) ? { url: song } : { song }),
        convertMinorToRelativeMajor,
        stripTablature,
      };
      const res = await fetch('/api/search', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || 'Erro ao buscar a música.');
        return;
      }
      const found = data.results as SongLookupResponse[];
      setResults(found);
      if (data.webSearchError) {
        // Só vieram músicas salvas — avisa e não abre direto, senão o aviso some.
        setError(`Mostrando só músicas salvas. ${data.webSearchError}`);
        return;
      }
      // Busca por nome sempre mostra a lista pra escolher — só URL colada abre direto.
      if ('url' in body && found.length === 1) openResult(found[0]);
    } catch {
      setError('Falha de rede ao buscar a música.');
    } finally {
      setLoading(false);
    }
  }

  // Fecha qualquer tela de setlist aberta — chamado sempre que uma música
  // individual é aberta (ex: via typeahead), já que as duas visualizações
  // não fazem sentido lado a lado.
  function closeSetlistUi() {
    setOpenSetlist(null);
    setOpenSetlistError(null);
    setSetlistNotice(null);
    setRenamingSetlist(false);
    setCreatingSetlist(false);
    setAddingToSetlist(false);
    setReorderingSetlist(false);
    setSetlistMenuOpen(false);
    setSetlistSongQuery('');
    setSetlistSearchResults(null);
    setSetlistPickerError(null);
  }

  // Best-effort, mesma política do tom preferencial: marca o acesso agora
  // (server) e já reflete na lista local (otimista), sem esperar resposta.
  function touchSongAccess(id: string) {
    const now = Date.now();
    // Mesma regra do servidor: conta 1 abertura por dia (Brasília).
    const today = new Date(now).toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
    setSavedSongs(
      (list) =>
        list?.map((s) =>
          s.id === id
            ? {
                ...s,
                lastAccessedAt: now,
                ...(s.lastOpenDay !== today
                  ? { openCount: (s.openCount ?? 0) + 1, lastOpenDay: today }
                  : {}),
              }
            : s
        ) ?? null
    );
    fetch(`/api/songs/${id}/access`, { method: 'POST' }).catch(() => null);
  }

  function openResult(result: SongLookupResponse) {
    setChordpro(result.chordpro);
    setUndoStack([]);
    setQuickUndo(null);
    setReturnToSetlistId(null);
    setViewerMeta({ id: result.id, sourceUrl: result.sourceUrl });
    setViewMode('view');
    setShowGrau(true);
    setPreferredKey(normalizeKey(result.preferredKey || result.key));
    setSaveMessage(null);
    setDirty(false);
    setMenuOpen(false);
    closeSetlistUi();
    if (result.id) touchSongAccess(result.id);
  }

  function openSaved(entry: SavedSong) {
    setChordpro(entry.chordpro);
    setUndoStack([]);
    setQuickUndo(null);
    setReturnToSetlistId(null);
    setViewerMeta({ id: entry.id, sourceUrl: entry.sourceUrl });
    setViewMode('view');
    setShowGrau(true);
    setPreferredKey(normalizeKey(entry.preferredKey || entry.key));
    setSaveMessage(null);
    setDirty(false);
    setMenuOpen(false);
    closeSetlistUi();
    touchSongAccess(entry.id);
  }

  // Usado pelo link "código" na visualização de setlist — sai do setlist e
  // abre a música individual já no modo de edição do código ChordPro,
  // lembrando o setlist de origem pra "voltar" reabri-lo (ver
  // handleBackFromSong). openSaved já limpa o setlist aberto (closeSetlistUi)
  // — por isso o id é lido antes, e o novo estado setado depois dela.
  function openSavedForCodeEdit(entry: SavedSong) {
    const fromSetlistId = openSetlist?.id ?? null;
    const fromSetlistName = openSetlist?.name ?? null;
    // flushSync: o editor precisa estar na tela ainda dentro do toque, pra o
    // foco abrir o teclado no iPhone (fora do toque o iOS ignora o focus).
    flushSync(() => {
      openSaved(entry);
      setReturnToSetlistId(fromSetlistId);
      setReturnToSetlistName(fromSetlistName);
      setViewMode('code');
    });
    navigateTo(`/song/${entry.id}`);
    focusCodeEditor();
  }

  const SHORTCUT_TIP_MS = 450;

  function startShortcutTip(e: React.PointerEvent) {
    const btn = (e.target as HTMLElement).closest('button');
    if (!btn) return;
    const text = btn.getAttribute('title') || btn.getAttribute('aria-label');
    if (!text) return;
    shortcutTipShown.current = false;
    if (shortcutTipTimer.current) clearTimeout(shortcutTipTimer.current);
    shortcutTipTimer.current = setTimeout(() => {
      const r = btn.getBoundingClientRect();
      // Centralizado no botão, sem sair da tela nas pontas.
      const x = Math.min(Math.max(r.left + r.width / 2, 110), window.innerWidth - 110);
      shortcutTipShown.current = true;
      setShortcutTip({ text, x, y: r.bottom + 8 });
    }, SHORTCUT_TIP_MS);
  }

  function endShortcutTip() {
    if (shortcutTipTimer.current) clearTimeout(shortcutTipTimer.current);
    shortcutTipTimer.current = null;
  }

  // O tooltip fica na tela até tocar em qualquer outro lugar.
  useEffect(() => {
    if (!shortcutTip) return;
    const hide = () => setShortcutTip(null);
    document.addEventListener('pointerdown', hide, true);
    return () => document.removeEventListener('pointerdown', hide, true);
  }, [shortcutTip]);

  // ---- Modo Show ----------------------------------------------------------
  const PADS_CACHE_KEY = 'cifrax-pads';

  /** Lista de pads: do servidor (e guarda no aparelho), ou a cópia do
   * aparelho quando sem internet. */
  async function loadPadTimbres(): Promise<PadTimbre[]> {
    try {
      const res = await fetch('/api/pads');
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);
      padTimbresRef.current = data.pads;
      setPadTimbres(data.pads);
      try {
        localStorage.setItem(PADS_CACHE_KEY, JSON.stringify(data.pads));
      } catch {
        /* sem armazenamento */
      }
      return data.pads;
    } catch {
      let cached: PadTimbre[] = [];
      try {
        cached = JSON.parse(localStorage.getItem(PADS_CACHE_KEY) || '[]');
      } catch {
        /* nada guardado */
      }
      padTimbresRef.current = cached;
      setPadTimbres(cached);
      return cached;
    }
  }

  useEffect(() => getPadEngine().subscribe(setPadState), []);

  function padSlot(name: string | null, key: string): PadSlot | null {
    const timbre = findTimbre(padTimbresRef.current ?? [], name);
    if (!timbre) return null;
    const pick = pickPadFile(timbre.files, key);
    if (!pick) return null;
    return {
      fileId: pick.file.id,
      url: pick.file.url,
      semitones: pick.semitones,
      // Transposto: mostra quanto e de qual arquivo (ex: "Warm (E) ↑2 de D").
      label: pick.semitones
        ? `${timbre.name} (${key}) ${transposeMark(pick.semitones)} de ${pick.file.key}`
        : `${timbre.name} (${key})`,
    };
  }

  /** Toca o pad de base da música (o complemento anterior sai). */
  async function startShowSong(ref: string, text: string, key: string) {
    const engine = getPadEngine();
    engine.unlock();
    lastShowSongRef.current = { ref, text, key };
    setShowSong(ref);
    setShowKey(key);
    engine.setMediaTitle(`${parseChordProHeader(text).title || 'Pad'} · Tom ${key}`);
    setShowLive(null);
    if (!padTimbresRef.current) await loadPadTimbres();
    const pads = parseSongPads(text);
    void engine.play('comp', null);
    await engine.play('base', padSlot(pads.base, key));
    // Já prepara o primeiro complemento, pra entrar sem demora.
    if (pads.sections[0]) engine.preload(padSlot(pads.sections[0].pad, key));
  }

  /** Toque na tag do trecho: entra o complemento dele por cima da base; de
   * novo no mesmo trecho (ou num trecho sem complemento), sai. */
  async function toggleShowSection(ref: string, text: string, key: string, label: string, line: number) {
    const engine = getPadEngine();
    engine.unlock();
    if (showSong !== ref) await startShowSong(ref, text, key);
    const padName = sectionPad(parseSongPads(text), label);
    const same = showLive?.song === ref && showLive.line === line;
    if (!padName || same) {
      setShowLive(null);
      await engine.play('comp', null);
      return;
    }
    setShowLive({ song: ref, line });
    await engine.play('comp', padSlot(padName, key));
  }

  function showProps(ref: string, text: string, key: string) {
    if (!showOn) return undefined;
    const pads = parseSongPads(text);
    return {
      liveLine: showLive?.song === ref ? showLive.line : null,
      hasPad: (label: string) => Boolean(sectionPad(pads, label)),
      onSectionTap: (label: string, line: number) => toggleShowSection(ref, text, key, label, line),
    };
  }

  function stopShowSound() {
    getPadEngine().stopAll();
    setShowSong(null);
    setShowLive(null);
  }

  const showPlaying = Boolean(padState?.base || padState?.comp);
  const showExpanded = showOn && !showPlaying && !padState?.loading;
  // Música que o play da barra vai tocar: a de baixo da barra (setlist) ou
  // a música aberta.
  const showTargetItem = openSetlist && showTarget !== null ? openSetlist.items[showTarget] : null;
  const showTargetInfo = showTargetItem?.song
    ? { key: showTargetItem.preferredKey, hasPad: Boolean(parseSongPads(showTargetItem.song.chordpro).base) }
    : chordpro && !openSetlist
      ? { key: preferredKey, hasPad: Boolean(parseSongPads(chordpro).base) }
      : null;
  const showAvailable = Boolean(
    (openSetlist && !creatingSetlist) || (chordpro && header && viewMode === 'view')
  );

  /** Play/pausa do botão do Show. Sem nada tocado ainda no setlist, toca a
   * música que está na tela. */
  function handleShowPlayPause() {
    const engine = getPadEngine();
    engine.unlock();
    if (showPlaying) {
      stopShowSound();
      return;
    }
    if (chordpro && !openSetlist) {
      void startShowSong('single', chordpro, preferredKey);
      return;
    }
    // Setlist: toca a música que está logo abaixo da barra.
    const target = showTarget ?? mostVisibleSetlistSong();
    if (target !== null) startShowSetlistSong(target);
  }

  /** Bottom da barra do Show (onde o título da música deve ficar). */
  function showBarBottom(): number {
    return (showPillTop ?? safeAreaTop() + 2) + 40 + 10;
  }

  /** Música do setlist que ocupa mais espaço na tela (abaixo da barra). */
  function mostVisibleSetlistSong(): number | null {
    const top = showBarBottom();
    let best: number | null = null;
    let bestArea = 0;
    for (const [i, el] of setlistSongBlockRefs.current.entries()) {
      if (openSetlist?.items[i]?.note) continue;
      const r = el.getBoundingClientRect();
      const visible = Math.min(r.bottom, window.innerHeight) - Math.max(r.top, top);
      if (visible > bestArea) {
        bestArea = visible;
        best = i;
      }
    }
    return best;
  }

  function toggleShow() {
    if (showOn) {
      stopShowSound();
      setShowOn(false);
      setShowVolumeOpen(false);
      return;
    }
    getPadEngine().unlock();
    setShowOn(true);
    void loadPadTimbres();

    // Música aberta sozinha: já começa a base dela.
    if (chordpro && !openSetlist) void startShowSong('single', chordpro, preferredKey);
  }

  function songHasPads(text: string): boolean {
    const pads = parseSongPads(text);
    return Boolean(pads.base || pads.sections.length);
  }

  function openPadSheet(title: string, text: string, onSave: (next: string) => void) {
    setPadSheet({ title, text, onSave });
    void loadPadTimbres();
  }

  /** Abre o editor de código já com o cursor no texto (teclado aberto). */
  function openCodeEditor() {
    flushSync(() => setViewMode('code'));
    focusCodeEditor();
  }

  function focusCodeEditor() {
    const el = codeTextareaRef.current;
    if (!el) return;
    el.focus({ preventScroll: true });
    el.setSelectionRange(0, 0);
    el.scrollTop = 0;
  }

  function closeViewer() {
    setChordpro(null);
    setUndoStack([]);
    setQuickUndo(null);
    setViewerMeta({});
    setShowGrau(true);
    setPreferredKey(KEY_OPTIONS[0]);
    setSaveMessage(null);
    setDirty(false);
    setMenuOpen(false);
    setReturnToSetlistId(null);
    setReturnToSetlistName(null);
  }

  /** Voltar a partir da música individual: se ela foi aberta pelo link
   * "código" de dentro de um setlist (ver openSavedForCodeEdit), tanto o
   * voltar da Visualização quanto o do Código devem reabrir esse mesmo
   * setlist, em vez de ir pra tela inicial. */
  function handleBackFromSong() {
    const setlistId = returnToSetlistId;
    closeViewer();
    if (setlistId) {
      setMode('setlists');
      navigateTo(`/setlist/${setlistId}`);
      openSetlistById(setlistId);
    } else {
      navigateTo('/');
    }
  }

  async function handleLogout() {
    setNavMenuOpen(false);
    await fetch('/api/auth/logout', { method: 'POST' }).catch(() => null);
    window.location.href = '/login';
  }

  async function loadSongById(id: string): Promise<boolean> {
    try {
      const res = await fetch(`/api/songs/${id}`);
      const data = await res.json();
      if (!res.ok || !data.song) return false;
      openSaved(data.song as SavedSong);
      return true;
    } catch {
      return false;
    }
  }

  // Abre direto a música/setlist do link (load a frio via /song/[id] ou
  // /setlist/[id]) assim que a tela monta.
  useEffect(() => {
    if (initialSongId) {
      loadSongById(initialSongId);
    } else if (initialSetlistId) {
      setMode('setlists');
      openSetlistById(initialSetlistId);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Suporte a voltar/avançar do navegador entre as URLs que a própria app
  // empurra via navigateTo (não usa o router do Next — ver navigateTo acima).
  useEffect(() => {
    function handlePopState() {
      const path = window.location.pathname;
      const songMatch = path.match(/^\/song\/([^/]+)\/?$/);
      const setlistMatch = path.match(/^\/setlist\/([^/]+)\/?$/);
      if (songMatch) {
        loadSongById(decodeURIComponent(songMatch[1]));
      } else if (setlistMatch) {
        setMode('setlists');
        openSetlistById(decodeURIComponent(setlistMatch[1]));
      } else {
        closeViewer();
        closeSetlistUi();
      }
    }
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function handleDownload() {
    if (!chordpro || !header) return;
    const blob = new Blob([chordpro], { type: 'text/plain;charset=utf-8' });
    const downloadUrl = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = downloadUrl;
    a.download = `${header.artist || 'Artista'} - ${header.title || 'musica'}.cho`;
    a.click();
    URL.revokeObjectURL(downloadUrl);
  }

  /** Toda edição do código (digitação ou atalho) passa por aqui, pra
   * empilhar o valor anterior — é o que o botão "Desfazer" restaura, um nível
   * por clique. `typing` agrupa uma sequência de teclas numa entrada só. */
  function updateChordpro(next: string, { typing = false }: { typing?: boolean } = {}) {
    const now = Date.now();
    const continuesTyping = typing && now - lastTypingAtRef.current < UNDO_TYPING_GROUP_MS;
    lastTypingAtRef.current = typing ? now : 0;
    if (chordpro !== null && !continuesTyping) {
      setUndoStack((stack) => [...stack, chordpro].slice(-UNDO_MAX_STEPS));
    }
    setChordpro(next);
    setDirty(true);
    setSaveMessage(null);
  }

  function handleUndoEdit() {
    if (undoStack.length === 0) return;
    setChordpro(undoStack[undoStack.length - 1]);
    setUndoStack(undoStack.slice(0, -1));
    lastTypingAtRef.current = 0;
    setDirty(true);
    setSaveMessage(null);
  }

  /** Botão "juntar linhas": junta as linhas de cada seção numa só, pra
   * quebrar pela largura da tela em vez das quebras curtas do Cifra Club.
   * Passa por updateChordpro, então "Desfazer" volta ao original. */
  function handleFlowSections() {
    if (!chordpro) return;
    const next = flowSections(chordpro);
    if (next !== chordpro) updateChordpro(next);
  }

  /** Botão "acordes nas tags": cada {tag} de seção ganha (ou tem refeita) a sequência
   * de acordes da sua seção (ver addSectionProgressions).
   * Também desfazível. */
  function handleAddSectionProgressions() {
    if (!chordpro) return;
    const next = addSectionProgressions(chordpro);
    if (next !== chordpro) updateChordpro(next);
  }

  /** Botões V/Pr/R/P: insere "{Rótulo}" exatamente onde está o cursor, sem
   * quebrar linha, substituindo a seleção quando houver uma. */
  function insertSectionTag(label: string) {
    const el = codeTextareaRef.current;
    if (!el || chordpro === null) return;
    const start = el.selectionStart;
    const end = el.selectionEnd;
    const insertion = `{${label}}`;
    updateChordpro(chordpro.slice(0, start) + insertion + chordpro.slice(end));
    const cursor = start + insertion.length;
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(cursor, cursor);
    });
  }

  /** Lista do botão { } no código: nomes de tag (os comuns + os que já
   * existem na música); tocar num insere no cursor. Dá pra digitar outro. */
  function renderTagPicker() {
    if (!tagPickerOpen) return null;
    const existing = chordpro
      ? [...chordpro.matchAll(/\{([^:{}]+)\}/g)].map((m) => m[1].replace(/\s*-.*$/, '').trim())
      : [];
    const names = [
      ...new Set([
        'Intro',
        ...SECTION_TAG_BUTTONS.map((b) => b.label),
        'Verso 2',
        'Interlúdio',
        'Solo',
        'Final',
        ...existing,
      ]),
    ].filter(Boolean);
    const q = tagPickerText.trim().toLowerCase();
    const shown = q ? names.filter((n) => n.toLowerCase().includes(q)) : names;
    const apply = (label: string) => {
      if (!label.trim()) return;
      insertSectionTag(label.trim());
      setTagPickerText('');
      setTagPickerOpen(false);
    };
    return (
      <div className="tag-picker">
        <input
          value={tagPickerText}
          onChange={(e) => setTagPickerText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              apply(shown[0] && q && shown[0].toLowerCase() === q ? shown[0] : tagPickerText);
            }
            if (e.key === 'Escape') setTagPickerOpen(false);
          }}
          placeholder="Nome da tag (ou toque numa abaixo)"
          aria-label="Nome da tag"
        />
        <div className="tag-picker-list">
          {shown.map((n) => (
            <button
              key={n}
              type="button"
              className="tag-picker-item"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => apply(n)}
            >
              {n}
            </button>
          ))}
          {q && !names.some((n) => n.toLowerCase() === q) && (
            <button
              type="button"
              className="tag-picker-item tag-picker-new"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => apply(tagPickerText)}
            >
              + {`{${tagPickerText.trim()}}`}
            </button>
          )}
        </div>
      </div>
    );
  }

  /** Botão de atalho "%": insere "[%]" (acorde "repete o anterior", notação
   * usada nas progressões instrumentais) na posição do cursor no textarea,
   * substituindo a seleção quando houver uma. */
  function insertPercentChord() {
    const el = codeTextareaRef.current;
    if (!el || chordpro === null) return;
    const start = el.selectionStart;
    const end = el.selectionEnd;
    const insertion = '[%]';
    updateChordpro(chordpro.slice(0, start) + insertion + chordpro.slice(end));
    const cursor = start + insertion.length;
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(cursor, cursor);
    });
  }

  async function handleSave() {
    if (!chordpro || !header) return;
    setSaving(true);
    setSaveMessage(null);
    try {
      const endpoint = viewerMeta.id ? `/api/songs/${viewerMeta.id}` : '/api/songs';
      const method = viewerMeta.id ? 'PUT' : 'POST';
      const res = await fetch(endpoint, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: header.title || 'Sem título',
          artist: header.artist || '',
          key: header.key,
          preferredKey,
          capo: header.capo,
          sourceUrl: viewerMeta.sourceUrl,
          chordpro,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setSaveMessage(data.error || 'Erro ao salvar.');
        return;
      }
      setViewerMeta((m) => ({ ...m, id: data.song.id }));
      navigateTo(`/song/${data.song.id}`);
      setSaveMessage('Salvo!');
      setDirty(false);
      if (savedSongs) loadSavedSongs();
    } catch {
      setSaveMessage('Falha de rede ao salvar.');
    } finally {
      setSaving(false);
    }
  }

  // Muda o tom preferencial imediatamente na tela e, se a música já estiver
  // salva, persiste em segundo plano — sem exigir um "Salvar" manual.
  async function handlePreferredKeyChange(newKey: string) {
    setPreferredKey(newKey);
    if (!chordpro || !header || !viewerMeta.id) return;
    try {
      await fetch(`/api/songs/${viewerMeta.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: header.title || 'Sem título',
          artist: header.artist || '',
          key: header.key,
          preferredKey: newKey,
          capo: header.capo,
          sourceUrl: viewerMeta.sourceUrl,
          chordpro,
        }),
      });
      if (savedSongs) loadSavedSongs();
    } catch {
      // Best-effort: a escolha já vale pra sessão atual mesmo se a
      // persistência falhar; o usuário pode tentar de novo depois.
    }
  }

  async function handleSaveCopy() {
    if (!chordpro || !header) return;
    const title = copyTitle.trim() || `${header.title || 'Sem título'}_copy`;
    setCopySaving(true);
    setSaveMessage(null);
    try {
      const titledChordpro = /^\s*\{title:[^}]*\}\s*$/im.test(chordpro)
        ? chordpro.replace(/^\s*\{title:[^}]*\}\s*$/im, `{title: ${title}}`)
        : chordpro;
      const res = await fetch('/api/songs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title,
          artist: header.artist || '',
          key: header.key,
          preferredKey,
          capo: header.capo,
          sourceUrl: viewerMeta.sourceUrl,
          chordpro: titledChordpro,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setSaveMessage(data.error || 'Erro ao salvar cópia.');
        return;
      }
      setChordpro(titledChordpro);
      setUndoStack([]);
    setQuickUndo(null);
      setViewerMeta((m) => ({ ...m, id: data.song.id }));
      navigateTo(`/song/${data.song.id}`);
      setSaveMessage('Cópia salva!');
      setShowSaveCopy(false);
      setMenuOpen(false);
      loadSavedSongs();
    } catch {
      setSaveMessage('Falha de rede ao salvar cópia.');
    } finally {
      setCopySaving(false);
    }
  }

  // Auto-save: while editing the raw ChordPro code, persist automatically a
  // moment after the user stops typing (creates the song on first edit if it
  // isn't saved yet, same as the manual save button). Fora do código, só uma
  // música já salva é gravada sozinha (ex: ajuste de acordes pelo menu).
  useEffect(() => {
    if (!dirty || saving || (viewMode === 'view' && !viewerMeta.id)) return;
    const timer = setTimeout(() => {
      handleSave();
    }, 1200);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chordpro, dirty, viewMode, saving, viewerMeta.id]);

  async function loadSavedSongs() {
    setSavedLoading(true);
    setSavedError(null);
    try {
      const res = await fetch('/api/songs');
      const data = await res.json();
      if (!res.ok) {
        setSavedError(data.error || 'Erro ao carregar músicas salvas.');
        return;
      }
      setSavedSongs(data.songs as SavedSong[]);
    } catch {
      setSavedError('Falha de rede ao carregar músicas salvas.');
    } finally {
      setSavedLoading(false);
    }
  }

  // Na página Músicas, o que está na busca filtra a lista enquanto digita
  // (nome ou artista, sem ligar pra acento/maiúscula; cada palavra digitada
  // tem que aparecer).
  const listFilterActive = mode === 'saved' && !chordpro && !openSetlist && !results;
  const listQuery = listFilterActive ? song.trim() : '';
  const visibleSavedSongs = useMemo(() => {
    if (!savedSongs) return null;
    const plain = (t: string) =>
      t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
    const words = plain(listQuery).split(/\s+/).filter(Boolean);
    const filtered = savedSongs.filter((s) => {
      if (songKeyFilter && (s.preferredKey || s.key) !== songKeyFilter) return false;
      if (songFavFilter && (getHmsKey(s.chordpro) ?? '').replace(/\s.*$/, '') !== songFavFilter) return false;
      if (words.length === 0) return true;
      const hay = plain(`${s.title} ${s.artist ?? ''}`);
      return words.every((w) => hay.includes(w));
    });
    let sorted = [...filtered];
    if (songOnlyDups) {
      // Duplicadas: mesmo nome (sem acento/maiúscula/pontuação) ou mesmo link
      // de origem — agrupadas pelo nome.
      const counts = new Map<string, number>();
      const urls = new Map<string, number>();
      for (const s of savedSongs) {
        counts.set(dupTitleKey(s.title), (counts.get(dupTitleKey(s.title)) ?? 0) + 1);
        if (s.sourceUrl) urls.set(s.sourceUrl, (urls.get(s.sourceUrl) ?? 0) + 1);
      }
      sorted = sorted.filter(
        (s) => (counts.get(dupTitleKey(s.title)) ?? 0) > 1 || (s.sourceUrl ? (urls.get(s.sourceUrl) ?? 0) > 1 : false)
      );
      sorted.sort(
        (a, b) =>
          dupTitleKey(a.title).localeCompare(dupTitleKey(b.title), 'pt-BR') ||
          (b.lastAccessedAt ?? b.savedAt) - (a.lastAccessedAt ?? a.savedAt)
      );
    } else if (songSortMode === 'recent') {
      sorted.sort((a, b) => (b.lastAccessedAt ?? b.savedAt) - (a.lastAccessedAt ?? a.savedAt));
    } else if (songSortMode === 'key') {
      sorted.sort((a, b) => (a.preferredKey || a.key).localeCompare(b.preferredKey || b.key));
    } else {
      sorted.sort((a, b) => a.title.localeCompare(b.title, 'pt-BR'));
    }
    return sorted;
  }, [savedSongs, songSortMode, songKeyFilter, listQuery, songOnlyDups, songFavFilter]);

  // Mudou ordem ou filtro: volta pra primeira página.
  useEffect(() => {
    setSongPage(0);
  }, [songSortMode, songKeyFilter, listQuery, songOnlyDups, songFavFilter]);

  const songPageCount = visibleSavedSongs
    ? Math.max(1, Math.ceil(visibleSavedSongs.length / SONG_PAGE_SIZE))
    : 1;
  // Página atual limitada ao total (ex: depois de excluir músicas).
  const currentSongPage = Math.min(songPage, songPageCount - 1);
  const songPageStart = currentSongPage * SONG_PAGE_SIZE;
  const pagedSavedSongs = visibleSavedSongs
    ? visibleSavedSongs.slice(songPageStart, songPageStart + SONG_PAGE_SIZE)
    : null;

  /** Faixa do modo Excluir (músicas ou setlists): quantas marcadas,
   * "Excluir N" (com confirmação) e "Cancelar". */
  function renderDeleteBar(o: {
    noun: [string, string];
    marked: Set<string>;
    deleting: boolean;
    onCancel: () => void;
    onConfirm: () => Promise<void>;
  }) {
    const n = o.marked.size;
    const label = (k: number) => (k === 1 ? `1 ${o.noun[0]}` : `${k} ${o.noun[1]}`);
    return (
      <div className="song-delete-bar">
        <span>
          {n === 0 ? `Toque na lixeira ${o.noun[0] === 'música' ? 'das músicas' : 'dos setlists'} que quer excluir.` : `${label(n)} marcad${o.noun[0] === 'música' ? 'a' : 'o'}${n === 1 ? '' : 's'}`}
        </span>
        <span className="song-delete-actions">
          <button type="button" className="song-delete-cancel" onClick={o.onCancel} disabled={o.deleting}>
            Cancelar
          </button>
          <button
            type="button"
            className="song-delete-confirm"
            disabled={n === 0 || o.deleting}
            onClick={async () => {
              if (!window.confirm(`Excluir ${label(n)}? Não dá pra desfazer.`)) return;
              await o.onConfirm();
            }}
          >
            {o.deleting ? 'Excluindo…' : n > 0 ? `Excluir ${n}` : 'Excluir'}
          </button>
        </span>
      </div>
    );
  }

  /** Paginador "‹ 1 de N ›" (lista de músicas e lista de setlists). */
  function renderPager(current: number, count: number, go: (page: number) => void, label: string) {
    if (count <= 1) return null;
    return (
      <nav className="song-pager" aria-label={label}>
        <button
          type="button"
          className="view-action view-action-accent"
          aria-label="Página anterior"
          title="Página anterior"
          disabled={current === 0}
          onClick={() => go(current - 1)}
        >
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <polyline points="15 18 9 12 15 6" />
          </svg>
        </button>
        <span className="song-pager-label">
          <b>{current + 1}</b> de {count}
        </span>
        <button
          type="button"
          className="view-action view-action-accent"
          aria-label="Próxima página"
          title="Próxima página"
          disabled={current >= count - 1}
          onClick={() => go(current + 1)}
        >
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <polyline points="9 18 15 12 9 6" />
          </svg>
        </button>
      </nav>
    );
  }

  // Lista de setlists: mesma paginação da lista de músicas.
  const setlistPageCount = setlists ? Math.max(1, Math.ceil(setlists.length / SONG_PAGE_SIZE)) : 1;
  const currentSetlistPage = Math.min(setlistPage, setlistPageCount - 1);
  const pagedSetlists = setlists
    ? setlists.slice(currentSetlistPage * SONG_PAGE_SIZE, (currentSetlistPage + 1) * SONG_PAGE_SIZE)
    : null;

  function goToSetlistPage(page: number) {
    setSetlistPage(Math.max(0, Math.min(page, setlistPageCount - 1)));
    setlistListTopRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  function goToSongPage(page: number) {
    setSongPage(Math.max(0, Math.min(page, songPageCount - 1)));
    // O paginador fica embaixo da lista: leva de volta pro começo dela.
    songListTopRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  // Lista de músicas: link (Spotify/YouTube) de cada uma, lido do código, e
  // o grupo de cada linha — a letra inicial na ordem A–Z, o tom na ordem por
  // tom, nenhum nas recentes.
  const savedSongLinks = useMemo(
    () => new Map((savedSongs ?? []).map((s) => [s.id, parseChordProHeader(s.chordpro).musicLink])),
    [savedSongs]
  );
  function songGroupLabel(song: SavedSong): string | null {
    if (songOnlyDups) return dupTitleKey(song.title);
    if (songSortMode === 'key') return `Tom ${song.preferredKey || song.key}`;
    if (songSortMode !== 'alphabetical') return null;
    const first = song.title
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .trim()
      .charAt(0)
      .toUpperCase();
    return /[A-Z]/.test(first) ? first : '#';
  }

  // Fecha o menu de opções da música ao clicar fora dele.
  useEffect(() => {
    if (!menuOpen) return;
    function handleClickOutside(e: MouseEvent) {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    }
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [menuOpen]);

  // Fecha o menu de navegação (Músicas/Setlists) ao clicar fora dele.
  useEffect(() => {
    if (!navMenuOpen) return;
    function handleClickOutside(e: MouseEvent) {
      if (navMenuRef.current && !navMenuRef.current.contains(e.target as Node)) {
        setNavMenuOpen(false);
      }
    }
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [navMenuOpen]);

  // Fecha o menu de configurações do setlist ao clicar fora dele.
  useEffect(() => {
    if (!setlistMenuOpen) return;
    function handleClickOutside(e: MouseEvent) {
      if (setlistMenuRef.current && !setlistMenuRef.current.contains(e.target as Node)) {
        setSetlistMenuOpen(false);
      }
    }
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [setlistMenuOpen]);

  // Fecha o formulário de "salvar cópia" junto com o menu.
  useEffect(() => {
    if (!menuOpen) setShowSaveCopy(false);
  }, [menuOpen]);

  // Carrega as músicas salvas assim que a tela abre (não só ao trocar de aba),
  // pra já ter dados disponíveis pro autocomplete enquanto o usuário digita.
  useEffect(() => {
    loadSavedSongs();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Lê as preferências de importação salvas no banco.
  useEffect(() => {
    fetch('/api/settings')
      .then((res) => res.json())
      .then((data) => {
        if (!data.settings) return;
        setConvertMinorToRelativeMajor(data.settings.convertMinorToRelativeMajor);
        setStripTablature(data.settings.stripTablature);
        setLyricFontSize(data.settings.lyricFontSize);
        setChordFontSize(data.settings.chordFontSize);
        setTagFontSize(data.settings.tagFontSize);
        if (data.settings.chordColor in CHORD_COLORS) setChordColor(data.settings.chordColor);
        if (typeof data.settings.lyricWhite === 'number') setLyricWhite(data.settings.lyricWhite);
        if (data.settings.headerSize === 'standard') setHeaderSize('standard');
      })
      .catch(() => {
        // Sem banco configurado (ex: dev local) ou falha de rede — os
        // defaults locais já em uso continuam valendo pra sessão.
      });
  }, []);

  // Muda a preferência imediatamente na tela e persiste em segundo plano —
  // mesma política de melhor esforço do tom preferencial da música.
  async function updateSettings(patch: {
    convertMinorToRelativeMajor?: boolean;
    stripTablature?: boolean;
    lyricFontSize?: number;
    chordFontSize?: number;
    tagFontSize?: number;
    chordColor?: ChordColor;
    lyricWhite?: number;
    headerSize?: 'compact' | 'standard';
  }) {
    const next = {
      convertMinorToRelativeMajor:
        patch.convertMinorToRelativeMajor ?? convertMinorToRelativeMajor,
      stripTablature: patch.stripTablature ?? stripTablature,
      lyricFontSize: patch.lyricFontSize ?? lyricFontSize,
      chordFontSize: patch.chordFontSize ?? chordFontSize,
      tagFontSize: patch.tagFontSize ?? tagFontSize,
      chordColor: patch.chordColor ?? chordColor,
      lyricWhite: patch.lyricWhite ?? lyricWhite,
      headerSize: patch.headerSize ?? headerSize,
    };
    setConvertMinorToRelativeMajor(next.convertMinorToRelativeMajor);
    setStripTablature(next.stripTablature);
    setLyricFontSize(next.lyricFontSize);
    setChordFontSize(next.chordFontSize);
    setTagFontSize(next.tagFontSize);
    setChordColor(next.chordColor);
    setLyricWhite(next.lyricWhite);
    setHeaderSize(next.headerSize);
    try {
      await fetch('/api/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(next),
      });
    } catch {
      // ignorado — melhor esforço
    }
  }

  // Sugestões de músicas já salvas, calculadas ao vivo enquanto o usuário
  // digita (não precisa ser um match exato/completo).
  const typeaheadMatches = useMemo(() => {
    const query = song.trim();
    if (query.length < 2 || !savedSongs || results) return [];
    return savedSongs
      .map((s) => ({ s, score: songMatchScore(query, s.title, s.artist, { prefixLast: true }) }))
      .filter((m) => m.score >= MATCH_THRESHOLD)
      .sort((a, b) => b.score - a.score)
      .slice(0, 5)
      .map((m) => m.s);
  }, [song, savedSongs, results]);

  function openTypeaheadMatch(entry: SavedSong) {
    setSong('');
    openSaved(entry);
    navigateTo(`/song/${entry.id}`);
  }

  // Sugestões ao vivo (músicas já salvas) enquanto o usuário digita no
  // buscador de músicas dentro do criador/editor de setlist — mesma lógica
  // do typeahead da busca principal, some assim que uma busca é disparada.
  const setlistTypeaheadMatches = useMemo(() => {
    const query = setlistSongQuery.trim();
    if (query.length < 2 || !savedSongs || setlistSearchResults) return [];
    return savedSongs
      .map((s) => ({ s, score: songMatchScore(query, s.title, s.artist, { prefixLast: true }) }))
      .filter((m) => m.score >= MATCH_THRESHOLD)
      .sort((a, b) => b.score - a.score)
      .slice(0, 5)
      .map((m) => m.s);
  }, [setlistSongQuery, savedSongs, setlistSearchResults]);

  async function handleDeleteSaved(id: string) {
    await fetch(`/api/songs/${id}`, { method: 'DELETE' }).catch(() => null);
    setSavedSongs((list) => list?.filter((s) => s.id !== id) ?? null);
    if (viewerMeta.id === id) {
      closeViewer();
      navigateTo('/');
    }
  }

  function switchMode(next: Mode) {
    setMode(next);
    setSongDeleteMode(false);
    setSongsMarked(new Set());
    setSetlistDeleteMode(false);
    setSetlistsMarked(new Set());
    setSongOnlyDups(false);
    setError(null);
    setResults(null);
    closeViewer();
    closeSetlistUi();
    setNavMenuOpen(false);
    navigateTo('/');
    if (next === 'saved') loadSavedSongs();
    if (next === 'setlists') loadSetlists();
    setDashDetail(null);
    if (next === 'dashboard') {
      loadSavedSongs();
      loadSetlists();
    }
  }

  /** Dashboard → música do Cifra Club que ainda não está salva: busca pelo
   * link e abre (com "Salvar música" no topo, como uma busca normal). */
  async function openCifraUrl(url: string) {
    setDashboardOpening(url);
    setError(null);
    try {
      const res = await fetch('/api/search', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url, convertMinorToRelativeMajor, stripTablature }),
      });
      const data = await res.json();
      const found = (data.results ?? []) as SongLookupResponse[];
      if (!res.ok || !found.length) {
        setError(data.error || 'Não consegui abrir essa música do Cifra Club.');
        return;
      }
      openResult(found[0]);
    } catch {
      setError('Falha de rede ao abrir a música do Cifra Club.');
    } finally {
      setDashboardOpening(null);
    }
  }

  /** Dashboard (Spotify): busca a cifra pelo nome e já abre o primeiro
   * resultado, sem a lista pra escolher. */
  async function openFirstSearchResult(query: string) {
    setDashboardOpening(query);
    setError(null);
    try {
      const res = await fetch('/api/search', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ song: query, convertMinorToRelativeMajor, stripTablature }),
      });
      const data = await res.json();
      const found = (data.results ?? []) as SongLookupResponse[];
      if (!res.ok || !found.length) {
        setError(data.error || `Não achei a cifra de "${query}".`);
        return;
      }
      openResult(found[0]);
    } catch {
      setError('Falha de rede ao buscar a música.');
    } finally {
      setDashboardOpening(null);
    }
  }

  async function loadSetlists() {
    setSetlistsLoading(true);
    setSetlistsError(null);
    try {
      const res = await fetch('/api/setlists');
      const data = await res.json();
      if (!res.ok) {
        setSetlistsError(data.error || 'Erro ao carregar setlists.');
        return;
      }
      const sorted = [...(data.setlists as Setlist[])].sort((a, b) => b.createdAt - a.createdAt);
      setSetlists(sorted);
      // Primeira carga da tela: o mais recente já abre expandido. Não
      // reaplica em recargas seguintes, pra não desfazer o que o usuário
      // já expandiu/recolheu manualmente.
      if (setlists === null && sorted.length > 0) {
        setExpandedSetlistIds(new Set([sorted[0].id]));
      }
    } catch {
      setSetlistsError('Falha de rede ao carregar setlists.');
    } finally {
      setSetlistsLoading(false);
    }
  }

  function startCreatingSetlist() {
    setCreatingSetlist(true);
    setSetlistName('');
    setDraftItems([]);
    setSetlistSongQuery('');
    setSetlistSearchResults(null);
    setSetlistPickerError(null);
    setSetlistFormError(null);
  }

  function addDraftItem(s: SavedSong) {
    setDraftItems((items) => [...items, { song: s, preferredKey: s.preferredKey || s.key }]);
  }

  async function saveNewSetlist() {
    const name = setlistName.trim();
    if (!name || draftItems.length === 0) return;
    setSavingSetlist(true);
    setSetlistFormError(null);
    try {
      const res = await fetch('/api/setlists', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name,
          items: draftItems.map((d) => ({ songId: d.song.id, preferredKey: d.preferredKey })),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setSetlistFormError(data.error || 'Erro ao salvar o setlist.');
        return;
      }
      setCreatingSetlist(false);
      loadSetlists();
    } catch {
      setSetlistFormError('Falha de rede ao salvar o setlist.');
    } finally {
      setSavingSetlist(false);
    }
  }

  function toggleSetlistMarked(id: string) {
    setSetlistsMarked((m) => {
      const next = new Set(m);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  async function handleDeleteSetlist(id: string) {
    await fetch(`/api/setlists/${id}`, { method: 'DELETE' }).catch(() => null);
    setSetlists((list) => list?.filter((c) => c.id !== id) ?? null);
    if (openSetlist?.id === id) {
      closeSetlistUi();
      navigateTo('/');
    }
  }

  // Rola até o card da música dentro do setlist aberto, ao clicar num item
  // da lista de músicas logo abaixo do título.
  function scrollToSetlistSong(index: number) {
    setlistSongBlockRefs.current.get(index)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  // Toque simples numa música do setlist posiciona ela (mesma regra do
  // duplo toque); duplo toque/clique pula pra próxima. Detectado
  // na mão a partir de dois cliques seguidos (em vez do evento dblclick),
  // porque no celular o dblclick não chega de forma confiável.
  const lastSetlistTapRef = useRef<{ time: number; x: number; y: number; index: number } | null>(
    null
  );
  // Toque simples espera a janela do duplo toque passar antes de rolar.
  const setlistSingleTapTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Deslizar o dedo da direita pra esquerda numa música expandida do setlist
  // recolhe a música (ver handleSetlistSongTouchEnd).
  const setlistSwipeRef = useRef<{ x: number; y: number; time: number } | null>(null);

  function handleSetlistSongTouchStart(e: React.TouchEvent) {
    if (e.touches.length !== 1 || (e.target as Element).closest('.chordpro-edit-view')) {
      setlistSwipeRef.current = null;
      return;
    }
    const t = e.touches[0];
    setlistSwipeRef.current = { x: t.clientX, y: t.clientY, time: performance.now() };
  }

  function handleSetlistSongTouchEnd(e: React.TouchEvent, index: number) {
    const start = setlistSwipeRef.current;
    setlistSwipeRef.current = null;
    if (!start || setlistSongCollapsed[index]) return;
    const t = e.changedTouches[0];
    const dx = t.clientX - start.x;
    const dy = t.clientY - start.y;
    // Gesto horizontal claro, pra esquerda, e rápido — não confunde com a
    // rolagem vertical da página.
    const isSwipeLeft =
      dx < -SWIPE_MIN_DISTANCE &&
      Math.abs(dy) < Math.abs(dx) / 2 &&
      performance.now() - start.time < SWIPE_MAX_MS;
    if (!isSwipeLeft) return;
    setSetlistSongCollapsed((prev) => ({ ...prev, [index]: true }));
    // Recolher uma música longa no meio dela tiraria o título da tela.
    const block = setlistSongBlockRefs.current.get(index);
    if (block && block.getBoundingClientRect().top < 0) {
      requestAnimationFrame(() => block.scrollIntoView({ block: 'start' }));
    }
  }

  /** Recolhe/expande uma música do setlist. Expandir uma quando todas
   * estavam recolhidas leva ela pro topo da tela, pra começar a leitura. */
  function toggleSetlistSongCollapsed(index: number) {
    if (!setlistSongCollapsed[index]) {
      setSetlistSongCollapsed((prev) => ({ ...prev, [index]: true }));
      return;
    }
    const allCollapsed = !!openSetlist?.items.every((it, i) => it.note || setlistSongCollapsed[i]);
    // flushSync: a música já aberta quando a rolagem medir a posição.
    flushSync(() => setSetlistSongCollapsed((prev) => ({ ...prev, [index]: false })));
    if (allCollapsed) scrollToSetlistSong(index);
    if (showOn && showSong !== `s:${index}`) startShowSetlistSong(index);
  }

  /** "Gerar PDF": a apresentação atual, sem quebra de página — a música (ou
   * cada música do setlist) inteira numa página do tamanho dela. */
  async function handleExportPdf() {
    if (exportingPdf) return;
    const showingSetlist = mode === 'setlists' && !chordpro && openSetlist;
    let pages: HTMLElement[][] = [];
    let title = '';
    if (showingSetlist) {
      const heading = document.querySelector<HTMLElement>('.setlist-print-title');
      // Uma página por música; a nota vai junto (em cima) da música seguinte
      // — ou da anterior, se for a última coisa do setlist.
      let pending: HTMLElement[] = heading ? [heading] : [];
      for (const el of document.querySelectorAll<HTMLElement>('.setlist-song-block, .setlist-note-block')) {
        if (el.classList.contains('setlist-note-block')) pending.push(el);
        else {
          pages.push([...pending, el]);
          pending = [];
        }
      }
      if (pending.length && pages.length) pages[pages.length - 1].push(...pending);
      title = openSetlist.name;
    } else if (chordpro) {
      const song = document.querySelector<HTMLElement>('.print-area.print-only');
      if (song) pages = [[song]];
      title = header?.title || 'Música';
    }
    if (pages.length === 0) return;
    setExportingPdf(true);
    try {
      const { exportPagesToPdf, pdfFilename } = await import('@/lib/pdfExport');
      await exportPagesToPdf(pages, pdfFilename(title));
    } catch {
      window.alert('Não foi possível gerar o PDF.');
    } finally {
      setExportingPdf(false);
    }
  }

  /** Botão copiar da capa do setlist: nome do setlist e, em cada linha,
   * "- Música - Tom" (o tom escolhido no setlist). */
  async function copySetlistToClipboard() {
    if (!openSetlist) return;
    const text = [
      openSetlist.name,
      ...openSetlist.items.map((item) =>
        item.note
          ? `  (${item.note.text.split('\n')[0] || 'nota'})`
          : `- ${item.song?.title || 'Música removida'} - ${item.preferredKey}`
      ),
    ].join('\n');
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      // Sem a API de área de transferência (contexto não seguro, permissão):
      // o jeito antigo, com um textarea temporário.
      const area = document.createElement('textarea');
      area.value = text;
      area.setAttribute('readonly', '');
      area.style.cssText = 'position:fixed;opacity:0;';
      document.body.appendChild(area);
      area.select();
      document.execCommand('copy');
      area.remove();
    }
    setSetlistCopied(true);
    setTimeout(() => setSetlistCopied(false), 1800);
  }

  /** Compartilhar: cria/atualiza o link público do setlist com as opções
   * de apresentação atuais (gerais e por música, convertidas de índice pra
   * songId) e abre o compartilhamento do celular — ou copia o link. */
  async function shareSetlist() {
    if (!openSetlist || sharingSetlist) return;
    const bySongId = (flags: Record<number, boolean>) =>
      Object.fromEntries(
        Object.entries(flags)
          .map(([i, v]) => [openSetlist.items[Number(i)]?.songId, v] as const)
          .filter(([id]) => id)
      );
    setSharingSetlist(true);
    setOpenSetlistError(null);
    try {
      const res = await fetch(`/api/setlists/${openSetlist.id}/share`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          grau: setlistGrau,
          hideComments: setlistHideComments,
          percent: setlistPercent,
          songGrau: bySongId(setlistSongGrau),
          songHideComments: bySongId(setlistSongHideComments),
          songPercent: bySongId(setlistSongPercent),
        }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.path) throw new Error(data?.error || 'Erro ao gerar o link.');
      const url = `${window.location.origin}${data.path}`;
      if (navigator.share) {
        try {
          await navigator.share({ title: openSetlist.name, url });
          return;
        } catch (err) {
          // Cancelado pelo usuário: nada a fazer. Outro erro: cai pra cópia.
          if (err instanceof Error && err.name === 'AbortError') return;
        }
      }
      await navigator.clipboard.writeText(url).catch(() => null);
      setSetlistNotice(`Link copiado: ${url}`);
    } catch (err) {
      setOpenSetlistError(err instanceof Error ? err.message : 'Erro ao gerar o link.');
    } finally {
      setSharingSetlist(false);
    }
  }

  function startSetlistNamePress() {
    if (!openSetlist || renamingSetlist) return;
    setlistNamePressRef.current = setTimeout(() => {
      setlistNamePressRef.current = null;
      setSetlistNameDraft(openSetlist.name);
      setRenamingSetlist(true);
    }, LONG_PRESS_MS);
  }

  function cancelSetlistNamePress() {
    if (setlistNamePressRef.current) clearTimeout(setlistNamePressRef.current);
    setlistNamePressRef.current = null;
  }

  /** Salva o nome novo do setlist (vazio ou igual: só fecha o campo). */
  function commitSetlistRename() {
    if (!openSetlist) return;
    const name = setlistNameDraft.trim();
    setRenamingSetlist(false);
    if (!name || name === openSetlist.name) return;
    setOpenSetlist((prev) => (prev ? { ...prev, name } : prev));
    setSetlists((prev) => (prev ? prev.map((sl) => (sl.id === openSetlist.id ? { ...sl, name } : sl)) : prev));
    persistSetlistItems(openSetlist.id, name, openSetlist.items);
  }

  /** Grava um novo código ChordPro numa música salva, mantendo o resto. */
  async function putSongChordpro(song: SavedSong, chordpro: string): Promise<SavedSong> {
    const res = await fetch(`/api/songs/${song.id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: song.title,
        artist: song.artist,
        key: song.key,
        preferredKey: song.preferredKey,
        capo: song.capo,
        sourceUrl: song.sourceUrl,
        chordpro,
      }),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok || !data?.song) throw new Error(data?.error || 'Erro ao salvar a música.');
    return data.song as SavedSong;
  }

  /** Reflete músicas recém-salvas no setlist aberto e na lista de salvas. */
  function applySavedSongsToSetlist(saved: Map<string, SavedSong>) {
    if (saved.size === 0) return;
    setOpenSetlist((prev) =>
      prev
        ? {
            ...prev,
            items: prev.items.map((item) =>
              item.song && saved.has(item.song.id) ? { ...item, song: saved.get(item.song.id)! } : item
            ),
          }
        : prev
    );
    setSavedSongs((prev) => (prev ? prev.map((s) => saved.get(s.id) ?? s) : prev));
  }

  /** Edição da letra de uma música do setlist (lápis): mostra na hora e
   * salva a música. */
  async function saveSetlistSongText(song: SavedSong, chordpro: string) {
    applySavedSongsToSetlist(new Map([[song.id, { ...song, chordpro }]]));
    try {
      applySavedSongsToSetlist(new Map([[song.id, await putSongChordpro(song, chordpro)]]));
      setOpenSetlistError(null);
    } catch (err) {
      setOpenSetlistError(err instanceof Error ? err.message : 'Erro ao salvar a música.');
    }
  }

  /** Menu do setlist → "Caixa alta nas partes": aplica uppercaseSectionStarts
   * (duas primeiras palavras de cada parte em caixa alta) no código de cada
   * música do setlist e salva as que mudarem. */
  async function applyCapsToSetlistSongs() {
    if (!openSetlist || applyingSetlistCaps) return;
    const songs = new Map<string, SavedSong>();
    for (const item of openSetlist.items) if (item.song) songs.set(item.song.id, item.song);
    const changed = [...songs.values()]
      .map((song) => ({ song, chordpro: uppercaseSectionStarts(song.chordpro) }))
      .filter(({ song, chordpro }) => chordpro !== song.chordpro);
    if (changed.length === 0) {
      setSetlistNotice('Todas as músicas do setlist já estão com a caixa alta nas partes.');
      return;
    }
    if (
      !window.confirm(
        `Colocar em caixa alta as duas primeiras palavras de cada parte em ${changed.length} música(s) deste setlist? As músicas serão salvas.`
      )
    ) {
      return;
    }
    setApplyingSetlistCaps(true);
    setSetlistNotice(null);
    setRenamingSetlist(false);
    setOpenSetlistError(null);
    const saved = new Map<string, SavedSong>();
    const failed: string[] = [];
    for (const { song, chordpro } of changed) {
      try {
        saved.set(song.id, await putSongChordpro(song, chordpro));
      } catch {
        failed.push(song.title);
      }
    }
    applySavedSongsToSetlist(saved);
    setApplyingSetlistCaps(false);
    if (failed.length) setOpenSetlistError(`Não foi possível salvar: ${failed.join(', ')}.`);
    if (saved.size) setSetlistNotice(`Caixa alta aplicada em ${saved.size} música(s).`);
  }

  /** Show: toca a base da música `index` do setlist aberto. */
  function startShowSetlistSong(index: number) {
    const item = openSetlist?.items[index];
    if (!item?.song) return;
    void startShowSong(`s:${index}`, item.song.chordpro, item.preferredKey);
  }

  function handleSetlistSongClick(e: React.MouseEvent, index: number) {
    // O toque longo que abriu a edição não conta como toque na música.
    if (suppressSetlistClick.current) {
      suppressSetlistClick.current = false;
      return;
    }
    // Show: libera o áudio ainda dentro do toque (regra do iOS).
    if (showOn) getPadEngine().unlock();
    // Cliques em controles (tom, tags, links...) não contam como toque na tela.
    // O card recolhido também: o toque nele só expande a música.
    if (
      (e.target as Element).closest(
        'button, a, select, input, textarea, label, [contenteditable], .chordpro-view-collapsed'
      )
    ) {
      lastSetlistTapRef.current = null;
      if (setlistSingleTapTimer.current) clearTimeout(setlistSingleTapTimer.current);
      return;
    }
    const now = performance.now();
    const prev = lastSetlistTapRef.current;
    const isDoubleTap =
      prev !== null &&
      prev.index === index &&
      now - prev.time < DOUBLE_TAP_MS &&
      Math.hypot(e.clientX - prev.x, e.clientY - prev.y) < 40;
    if (setlistSingleTapTimer.current) clearTimeout(setlistSingleTapTimer.current);
    if (!isDoubleTap) {
      lastSetlistTapRef.current = { time: now, x: e.clientX, y: e.clientY, index };
      // Sem segundo toque a tempo: posiciona a música tocada.
      setlistSingleTapTimer.current = setTimeout(() => {
        setlistSingleTapTimer.current = null;
        lastSetlistTapRef.current = null;
        scrollToSetlistSongStart(index);
        if (showOn && showSong !== `s:${index}`) startShowSetlistSong(index);
      }, DOUBLE_TAP_MS);
      return;
    }
    lastSetlistTapRef.current = null;
    // O duplo clique no desktop seleciona a palavra embaixo do cursor.
    window.getSelection()?.removeAllRanges();
    // Próxima música recolhida: expande antes de rolar (flushSync pra ela já
    // estar renderizada aberta quando a rolagem medir o conteúdo).
    // Próxima *música* (pula as notas).
    let next = index + 1;
    while (openSetlist && next < openSetlist.items.length && openSetlist.items[next].note) next++;
    if (!openSetlist || next >= openSetlist.items.length) return;
    if (setlistSongCollapsed[next]) {
      flushSync(() => setSetlistSongCollapsed((prev) => ({ ...prev, [next]: false })));
    }
    // Show com pad tocando: a próxima entra nos 3/4 de baixo e a música
    // atual (com a borda de tocando) fica no 1/4 de cima. O pad não troca:
    // só um toque na próxima posiciona ela no topo e toca o pad dela.
    // Mesmo tom da que está tocando (mesmo pad): vai direto pra próxima,
    // que passa a ser a música tocando — o pad continua sem reiniciar.
    const nextItem = openSetlist.items[next];
    const sameKey =
      showOn &&
      showSong !== null &&
      showKey !== null &&
      keyPitch(nextItem.preferredKey) !== null &&
      keyPitch(nextItem.preferredKey) === keyPitch(showKey);
    if (sameKey) {
      scrollToSetlistSongStart(next);
      startShowSetlistSong(next);
    } else if (showOn && showSong) {
      scrollToSetlistSongPeek(next);
    } else {
      scrollToSetlistSongStart(next);
    }
  }

  /** Rola até o começo da música `index` ficar a 1/4 da altura da tela. */
  function scrollToSetlistSongPeek(index: number) {
    const block = setlistSongBlockRefs.current.get(index);
    if (!block) return;
    const top = window.scrollY + block.getBoundingClientRect().top - window.innerHeight * 0.25;
    window.scrollTo({ top: Math.max(0, top), behavior: 'smooth' });
  }

  /** Como scrollToSetlistSong, mas pra quando a música não cabe inteira na
   * tela: pula o cabeçalho (título, tom...) e deixa no topo a linha da
   * primeira tag da música, seja ela qual for — ou, sem tags, a linha da
   * primeira cifra. */
  function scrollToSetlistSongStart(index: number) {
    const block = setlistSongBlockRefs.current.get(index);
    if (!block) return;
    if (block.getBoundingClientRect().height <= window.innerHeight) {
      scrollToSetlistSong(index);
      return;
    }
    // Primeira tag da música (Verso, Refrão, Intro... qualquer uma); sem
    // tags, o primeiro acorde.
    const target =
      block.querySelector<HTMLElement>('[data-section-tag]') ??
      block.querySelector<HTMLElement>('[data-chord]');
    const line = target?.closest<HTMLElement>('.view-line') ?? target ?? block;
    line.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  function toggleSetlistExpanded(id: string) {
    setExpandedSetlistIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  async function openSetlistById(id: string) {
    setOpenSetlistError(null);
    setSetlistNotice(null);
    setRenamingSetlist(false);
    setSetlistGrau(true);
    setSetlistSongGrau({});
    setSetlistSongCollapsed({});
    setSetlistSongEditing(null);
    setSetlistSongPercent({});
    setSetlistSongHideComments({});
    setAddingToSetlist(false);
    try {
      const res = await fetch(`/api/setlists/${id}`);
      const data = await res.json();
      if (!res.ok) {
        setOpenSetlistError(data.error || 'Erro ao carregar o setlist.');
        return;
      }
      setOpenSetlist(data.setlist as ResolvedSetlist);
    } catch {
      setOpenSetlistError('Falha de rede ao carregar o setlist.');
    }
  }

  // Best-effort, mesma política do tom preferencial da música individual:
  // a mudança já vale na tela mesmo se a persistência falhar.
  async function persistSetlistItems(
    id: string,
    name: string,
    items: { songId: string; preferredKey: string; note?: SetlistNote }[]
  ) {
    try {
      await fetch(`/api/setlists/${id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name,
          items: items.map((i) =>
            i.note ? { note: i.note } : { songId: i.songId, preferredKey: i.preferredKey }
          ),
        }),
      });
    } catch {
      // ignorado — melhor esforço
    }
  }

  // ---- Notas entre as músicas ---------------------------------------------
  /** Cria uma nota vazia na posição `at` e já abre a edição dela. */
  function addNoteAt(at: number) {
    if (!openSetlist) return;
    const note: SetlistNote = {
      id: crypto.randomUUID(),
      text: '',
      color: 'yellow',
      size: 'm',
    };
    const items = [...openSetlist.items];
    items.splice(Math.max(0, Math.min(at, items.length)), 0, {
      songId: '',
      preferredKey: '',
      song: null,
      note,
    });
    // Os estados por índice (recolhida, grau, ...) deslocam com a inserção.
    const shift = <T,>(m: Record<number, T>) =>
      Object.fromEntries(Object.entries(m).map(([k, v]) => [Number(k) >= at ? Number(k) + 1 : Number(k), v]));
    setSetlistSongCollapsed((m) => shift(m));
    setSetlistSongGrau((m) => shift(m));
    setSetlistSongPercent((m) => shift(m));
    setSetlistSongHideComments((m) => shift(m));
    flushSync(() => {
      setOpenSetlist({ ...openSetlist, items });
      setEditingNoteId(note.id);
      setAddMenuOpen(false);
    });
    persistSetlistItems(openSetlist.id, openSetlist.name, items);
    const el = setlistSongBlockRefs.current.get(at);
    el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }

  /** Mudou o texto/cor/tamanho: aparece na hora e grava logo depois. */
  function updateNote(note: SetlistNote) {
    if (!openSetlist) return;
    const items = openSetlist.items.map((it) => (it.note?.id === note.id ? { ...it, note } : it));
    const updated = { ...openSetlist, items };
    setOpenSetlist(updated);
    if (notePersistTimer.current) clearTimeout(notePersistTimer.current);
    notePersistTimer.current = setTimeout(
      () => persistSetlistItems(updated.id, updated.name, items),
      700
    );
  }

  function removeNote(id: string) {
    if (!openSetlist) return;
    const index = openSetlist.items.findIndex((it) => it.note?.id === id);
    if (index < 0) return;
    if (notePersistTimer.current) clearTimeout(notePersistTimer.current);
    setEditingNoteId(null);
    removeSetlistItem(index);
  }

  /** Fechou a edição: nota vazia some; senão grava na hora. */
  function closeNote(id: string) {
    const item = openSetlist?.items.find((it) => it.note?.id === id);
    if (item?.note && !item.note.text.trim()) {
      removeNote(id);
      return;
    }
    setEditingNoteId(null);
    if (notePersistTimer.current && openSetlist) {
      clearTimeout(notePersistTimer.current);
      notePersistTimer.current = null;
      persistSetlistItems(openSetlist.id, openSetlist.name, openSetlist.items);
    }
  }

  // Menu do "+": fecha ao tocar fora.
  useEffect(() => {
    if (!addMenuOpen) return;
    const close = (e: Event) => {
      if (!addMenuRef.current?.contains(e.target as Node)) setAddMenuOpen(false);
    };
    document.addEventListener('pointerdown', close);
    return () => document.removeEventListener('pointerdown', close);
  }, [addMenuOpen]);

  function addSongToOpenSetlist(s: SavedSong) {
    if (!openSetlist) return;
    const updatedItems = [
      ...openSetlist.items,
      { songId: s.id, preferredKey: s.preferredKey || s.key, song: s },
    ];
    setOpenSetlist({ ...openSetlist, items: updatedItems });
    persistSetlistItems(openSetlist.id, openSetlist.name, updatedItems);
  }

  function updateSetlistItemKey(index: number, newKey: string) {
    if (!openSetlist) return;
    const updatedItems = openSetlist.items.map((it, i) =>
      i === index ? { ...it, preferredKey: newKey } : it
    );
    setOpenSetlist({ ...openSetlist, items: updatedItems });
    persistSetlistItems(openSetlist.id, openSetlist.name, updatedItems);
  }

  function removeSetlistItem(index: number) {
    if (!openSetlist) return;
    const updatedItems = openSetlist.items.filter((_, i) => i !== index);
    setSetlistSongGrau({});
    setSetlistSongCollapsed({});
    setSetlistSongEditing(null);
    setSetlistSongPercent({});
    setSetlistSongHideComments({});
    setOpenSetlist({ ...openSetlist, items: updatedItems });
    persistSetlistItems(openSetlist.id, openSetlist.name, updatedItems);
  }

  const setlistTocSensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 150, tolerance: 8 } })
  );

  function handleSetlistTocDragEnd(e: DragEndEvent) {
    const { active, over } = e;
    if (!openSetlist || !over || active.id === over.id) return;
    const ids = openSetlist.items.map((item, i) => `${item.songId}::${i}`);
    const oldIndex = ids.indexOf(String(active.id));
    const newIndex = ids.indexOf(String(over.id));
    if (oldIndex === -1 || newIndex === -1) return;
    const updatedItems = arrayMove(openSetlist.items, oldIndex, newIndex);
    setSetlistSongGrau({});
    setSetlistSongCollapsed({});
    setSetlistSongEditing(null);
    setSetlistSongPercent({});
    setSetlistSongHideComments({});
    setOpenSetlist({ ...openSetlist, items: updatedItems });
    persistSetlistItems(openSetlist.id, openSetlist.name, updatedItems);
  }

  // Mesma ideia, mas pra editar o tom direto na lista de setlists (card
  // recolhido/expandido), sem precisar abrir o setlist.
  function updateSetlistListItemKey(setlistId: string, index: number, newKey: string) {
    if (!setlists) return;
    const target = setlists.find((s) => s.id === setlistId);
    if (!target) return;
    const updatedItems = target.items.map((it, i) =>
      i === index ? { ...it, preferredKey: newKey } : it
    );
    setSetlists(setlists.map((s) => (s.id === setlistId ? { ...s, items: updatedItems } : s)));
    persistSetlistItems(setlistId, target.name, updatedItems);
  }

  // Busca dentro do construtor de setlist (criação ou "adicionar música" num
  // setlist já aberto) — mesmo mecanismo da busca geral: músicas salvas +
  // resultados do Cifra Club (ver handleSubmit).
  async function searchSetlistSongs(query: string) {
    const trimmed = query.trim();
    if (!trimmed) return;
    setSetlistSearching(true);
    setSetlistPickerError(null);
    try {
      const body = {
        ...(looksLikeCifraUrl(trimmed) ? { url: trimmed } : { song: trimmed }),
        convertMinorToRelativeMajor,
        stripTablature,
      };
      const res = await fetch('/api/search', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const data = await res.json();
      if (!res.ok) {
        setSetlistPickerError(data.error || 'Erro ao buscar a música.');
        setSetlistSearchResults(null);
        return;
      }
      setSetlistSearchResults(data.results as SongLookupResponse[]);
      if (data.webSearchError) {
        setSetlistPickerError(`Mostrando só músicas salvas. ${data.webSearchError}`);
      }
    } catch {
      setSetlistPickerError('Falha de rede ao buscar a música.');
      setSetlistSearchResults(null);
    } finally {
      setSetlistSearching(false);
    }
  }

  // Adiciona um resultado da busca ao setlist — se ainda não estiver salva
  // (sem `id`), salva primeiro (mesmo payload de handleSave) antes de
  // adicionar, já que um item de setlist sempre referencia uma música salva.
  async function addSetlistSearchResult(
    result: SongLookupResponse,
    onAdd: (s: SavedSong) => void
  ) {
    setSetlistAddingResult(result);
    setSetlistPickerError(null);
    try {
      let song: SavedSong;
      if (result.id) {
        song = savedSongs?.find((s) => s.id === result.id) ?? {
          id: result.id,
          title: result.title,
          artist: result.artist,
          key: result.key,
          preferredKey: result.preferredKey,
          capo: result.capo,
          sourceUrl: result.sourceUrl,
          chordpro: result.chordpro,
          savedAt: Date.now(),
        };
      } else {
        const res = await fetch('/api/songs', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            title: result.title,
            artist: result.artist,
            key: result.key,
            preferredKey: result.preferredKey,
            capo: result.capo,
            sourceUrl: result.sourceUrl,
            chordpro: result.chordpro,
          }),
        });
        const data = await res.json();
        if (!res.ok) {
          setSetlistPickerError(data.error || 'Erro ao salvar a música.');
          return;
        }
        song = data.song as SavedSong;
        loadSavedSongs();
      }
      onAdd(song);
    } catch {
      setSetlistPickerError('Falha de rede ao salvar a música.');
    } finally {
      setSetlistAddingResult(null);
    }
  }

  /** Músicas que já estão no setlist em que a busca vai adicionar. */
  function setlistTargetSongs(): SavedSong[] {
    if (creatingSetlist) return draftItems.map((it) => it.song);
    return (openSetlist?.items ?? []).flatMap((it) => (it.song ? [it.song] : []));
  }

  /** O resultado da busca já está no setlist? Pela música salva (id) ou,
   * quando houver, pelo link do Cifra Club — nunca por link vazio (músicas
   * sem link apareciam todas como já adicionadas). */
  function isResultInSetlist(r: { id?: string; sourceUrl?: string }): boolean {
    return setlistTargetSongs().some(
      (song) => (r.id && song.id === r.id) || (r.sourceUrl && song.sourceUrl === r.sourceUrl)
    );
  }

  function renderSetlistSongPicker(onAdd: (s: SavedSong) => void) {
    function selectTypeaheadMatch(s: SavedSong) {
      onAdd(s);
      setSetlistSongQuery('');
    }

    return (
      <div className="setlist-picker">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            searchSetlistSongs(setlistSongQuery);
          }}
        >
          <div className="search-input-wrap">
            <input
              placeholder="Música, artista + música, ou cole uma URL do Cifra Club"
              value={setlistSongQuery}
              onChange={(e) => setSetlistSongQuery(e.target.value)}
              autoComplete="off"
            />
            {setlistSongQuery && (
              <button
                type="button"
                className="clear-input-button"
                aria-label="Limpar"
                title="Limpar"
                onClick={() => setSetlistSongQuery('')}
              >
                <svg
                  width="14"
                  height="14"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <line x1="18" y1="6" x2="6" y2="18" />
                  <line x1="6" y1="6" x2="18" y2="18" />
                </svg>
              </button>
            )}
          </div>
          <button type="submit" disabled={setlistSearching} aria-label="Buscar" title="Buscar">
            <svg
              width="16"
              height="16"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <circle cx="11" cy="11" r="7" />
              <line x1="21" y1="21" x2="16.65" y2="16.65" />
            </svg>
          </button>
        </form>
        {setlistTypeaheadMatches.length > 0 && (
          <ul className="typeahead typeahead-inline">
            {setlistTypeaheadMatches.map((s) => (
              <li key={s.id}>
                <button
                  type="button"
                  className="result-item"
                  onClick={() => selectTypeaheadMatch(s)}
                >
                  <span className="result-title">
                    {s.title} <span className="badge">Salva</span>
                  </span>
                  <span className="result-artist">{timeAndArtist(s.chordpro, s.artist)}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
        {setlistSearching && <p className="meta">Buscando…</p>}
        {setlistPickerError && <p className="error">{setlistPickerError}</p>}
        {setlistSearchResults &&
          !setlistSearching &&
          (setlistSearchResults.length === 0 ? (
            <p className="meta">Nenhuma música encontrada.</p>
          ) : (
            <ul className="pick-list">
              {setlistSearchResults.map((r, i) => {
                const added = isResultInSetlist(r);
                const busy = setlistAddingResult === r;
                const label = added
                  ? `${r.title} adicionada`
                  : busy
                    ? `Adicionando ${r.title}…`
                    : `Adicionar ${r.title}`;
                return (
                  <li key={r.sourceUrl || `${r.title}-${i}`} className="pick-row">
                    <span className="pick-text">
                      <span className="pick-title">{r.title}</span>
                      <span className="pick-meta">
                        {r.id && <span className="pick-saved">Salva</span>}
                        <span className="pick-meta-text">
                          {timeAndArtist(r.chordpro, r.artist)}
                          {r.key && (
                            <>
                              {' · Tom '}
                              <b>{r.key}</b>
                            </>
                          )}
                          {r.capo ? ` · Capo ${r.capo}ª` : ''}
                        </span>
                      </span>
                    </span>
                    <button
                      type="button"
                      className={
                        added
                          ? 'view-action view-action-accent pick-add done'
                          : 'view-action view-action-accent pick-add'
                      }
                      onClick={() => addSetlistSearchResult(r, onAdd)}
                      disabled={busy || added}
                      aria-label={label}
                      title={label}
                    >
                      {added ? (
                        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
                          <polyline points="20 6 9 17 4 12" />
                        </svg>
                      ) : busy ? (
                        <svg className="pick-spin" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round">
                          <path d="M21 12a9 9 0 1 1-6.2-8.6" />
                        </svg>
                      ) : (
                        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round">
                          <line x1="12" y1="5" x2="12" y2="19" />
                          <line x1="5" y1="12" x2="19" y2="12" />
                        </svg>
                      )}
                    </button>
                  </li>
                );
              })}
            </ul>
          ))}
      </div>
    );
  }

  // A "primeira tela" é a busca em branco, sem nada ainda buscado/aberto —
  // o menu de navegação fica escondido só nela.
  /** Seção "Edição rápida" do ⋯ (música aberta e músicas do setlist, na
   * apresentação e na edição): sílabas, caixa alta e desfazer. */
  /** "Alinhar acordes…": abre a edição e faz os botões "alinhar" das tags
   * piscarem — o alinhamento é escolhido parte por parte, lá. */
  function showAlignHint(openEdit: () => void) {
    setMenuOpen(false);
    openEdit();
    setSaveMessage("Toque em 'alinhar' na parte que quiser.");
    window.setTimeout(() => {
      document.body.classList.add('align-hint');
      window.setTimeout(() => document.body.classList.remove('align-hint'), 2400);
    }, 250);
  }

  function renderQuickEditItems(text: string, save: (next: string) => void, openEdit?: () => void) {
    return (
      <>
        <p className="menu-section-title">Edição rápida</p>
        <button
          type="button"
          className="menu-item-button"
          onClick={() => {
            setMenuOpen(false);
            const next = moveChordsToSyllableStart(text);
            if (next === text) {
              setSaveMessage('Nenhum acorde para ajustar.');
              return;
            }
            setQuickUndo({ before: text, after: next });
            save(next);
            setSaveMessage('Acordes ajustados.');
          }}
        >
          <svg
            className="menu-icon"
            width="14"
            height="14"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="M19 12H5" />
            <polyline points="11 6 5 12 11 18" />
          </svg>
          Acordes no início da sílaba
        </button>
        <button
          type="button"
          className="menu-item-button"
          onClick={() => {
            setMenuOpen(false);
            // Duas primeiras palavras de cada parte em caixa alta.
            const next = uppercaseSectionStarts(text);
            if (next !== text) {
              setQuickUndo({ before: text, after: next });
              save(next);
            }
          }}
        >
          <svg
            className="menu-icon"
            width="14"
            height="14"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="M4 20 9 4l5 16" />
            <path d="M5.5 15h7" />
            <path d="M15 20V10h3.5a2.5 2.5 0 0 1 0 5H15h4a2.5 2.5 0 0 1 0 5h-4" />
          </svg>
          Caixa alta nas partes
        </button>
        <button
          type="button"
          className="menu-item-button"
          onClick={() => {
            setMenuOpen(false);
            const repeats = findRepeatedBlocks(text);
            if (!repeats.length) {
              setSaveMessage('Nenhum trecho repetido.');
              return;
            }
            (document.activeElement as HTMLElement | null)?.blur();
            setRepeatReview({
              text,
              save,
              repeats,
              ranges: repeats.map(repeatRange),
              keep: repeats.map(() => false),
              code: codeScreenOpen,
            });
          }}
        >
          <svg
            className="menu-icon"
            width="14"
            height="14"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <rect x="9" y="9" width="13" height="13" rx="2" />
            <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
            <line x1="12" y1="15.5" x2="19" y2="15.5" />
          </svg>
          Remover trechos repetidos
        </button>
        <button
          type="button"
          className="menu-item-button"
          onClick={() => {
            setMenuOpen(false);
            const next = removeBlankLines(text);
            if (next === text) {
              setSaveMessage('Nenhuma linha vazia pra remover.');
              return;
            }
            setQuickUndo({ before: text, after: next });
            save(next);
            setSaveMessage('Linhas vazias removidas. Dá pra desfazer no ⋯.');
          }}
        >
          <svg
            className="menu-icon"
            width="14"
            height="14"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <line x1="4" y1="6" x2="20" y2="6" />
            <line x1="4" y1="18" x2="20" y2="18" />
            <polyline points="9 10 12 13 15 10" />
          </svg>
          Remover linhas vazias
        </button>
        {openEdit && (
          <button type="button" className="menu-item-button" onClick={() => showAlignHint(openEdit)}>
            <svg
              className="menu-icon"
              width="14"
              height="14"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <line x1="3" y1="6" x2="3" y2="18" />
              <line x1="12" y1="6" x2="12" y2="18" />
              <line x1="21" y1="6" x2="21" y2="18" />
              <polyline points="6 10 9 12 6 14" />
              <polyline points="15 10 18 12 15 14" />
            </svg>
            Alinhar acordes…
          </button>
        )}
        <button
          type="button"
          className="menu-item-button"
          disabled={!quickUndo || quickUndo.after !== text}
          onClick={() => {
            setMenuOpen(false);
            if (!quickUndo || quickUndo.after !== text) return;
            save(quickUndo.before);
            setQuickUndo(null);
            setSaveMessage('Desfeito.');
          }}
        >
          <svg
            className="menu-icon"
            width="14"
            height="14"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="M9 14 4 9l5-5" />
            <path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11" />
          </svg>
          Desfazer
        </button>
      </>
    );
  }

  /** Arrasta a borda (cima/baixo) da moldura de um trecho: a borda encaixa
   * na linha mais perto do dedo (âncoras data-src-line) e não passa do outro
   * lado do trecho nem por cima dos trechos vizinhos. Perto da borda da tela,
   * a lista rola sozinha. */
  function startRepeatDrag(n: number, edge: 'top' | 'bottom', e: React.PointerEvent) {
    e.preventDefault();
    e.stopPropagation();
    const handle = e.currentTarget as HTMLElement;
    const scroller = handle.closest('.repeat-review-song') as HTMLElement | null;
    if (!scroller) return;
    handle.setPointerCapture?.(e.pointerId);
    let lastY = e.clientY;
    const apply = (y: number) => {
      const anchors = [...scroller.querySelectorAll<HTMLElement>('[data-src-line]')];
      if (!anchors.length) return;
      let best = anchors[0];
      let bestD = Infinity;
      for (const a of anchors) {
        const d = Math.abs(a.getBoundingClientRect().top - y);
        if (d < bestD) {
          bestD = d;
          best = a;
        }
      }
      const k = Number(best.dataset.srcLine);
      setRepeatReview((rv) => {
        if (!rv) return rv;
        const others = rv.ranges.filter((_, j) => j !== n);
        const cur = rv.ranges[n];
        let { from, to } = cur;
        if (edge === 'top') {
          // Não passa do fim do trecho nem entra no trecho de cima.
          const floor = Math.max(0, ...others.filter((o) => o.to < cur.from).map((o) => o.to + 1));
          from = Math.min(Math.max(k, floor), to);
        } else {
          const lines = rv.text.split('\n').length;
          const ceil = Math.min(lines - 1, ...others.filter((o) => o.from > cur.to).map((o) => o.from - 1));
          to = Math.max(Math.min(k - 1, ceil), from);
        }
        if (from === cur.from && to === cur.to) return rv;
        return { ...rv, ranges: rv.ranges.map((r, j) => (j === n ? { from, to } : r)) };
      });
    };
    let raf = 0;
    const autoScroll = () => {
      const box = scroller.getBoundingClientRect();
      const step = lastY < box.top + 60 ? -8 : lastY > box.bottom - 60 ? 8 : 0;
      if (step) {
        scroller.scrollTop += step;
        apply(lastY);
      }
      raf = requestAnimationFrame(autoScroll);
    };
    raf = requestAnimationFrame(autoScroll);
    const move = (ev: PointerEvent) => {
      ev.preventDefault();
      lastY = ev.clientY;
      apply(ev.clientY);
    };
    const up = () => {
      cancelAnimationFrame(raf);
      handle.removeEventListener('pointermove', move);
      handle.removeEventListener('pointerup', up);
      handle.removeEventListener('pointercancel', up);
    };
    handle.addEventListener('pointermove', move);
    handle.addEventListener('pointerup', up);
    handle.addEventListener('pointercancel', up);
  }

  /** Revisão do "Remover trechos repetidos": a própria música, igual à tela
   * normal, com os trechos que saem numa moldura vermelha hachurada (tocar
   * alterna sai/fica); confirmar apaga, e o Desfazer traz de volta. */
  function renderRepeatReview() {
    if (!repeatReview) return null;
    const { text, save, ranges, keep, code } = repeatReview;
    const chosen = ranges.filter((_, i) => !keep[i]);
    const reviewHeader = parseChordProHeader(text);
    // Cada trecho de ponta a ponta (inclui a linha em branco entre a tag e a letra).
    const dropLines = new Set(
      ranges.flatMap((r) => Array.from({ length: r.to - r.from + 1 }, (_, k) => r.from + k))
    );
    return (
      <div className="repeat-review" role="dialog" aria-label="Trechos repetidos">
        <div className="repeat-review-top">
          <b>Trechos repetidos</b>
          <span>
            {code ? 'O riscado sai.' : 'Em vermelho o que sai. Toque no trecho pra manter.'}
          </span>
        </div>
        {code ? (
          <pre className="repeat-review-code">
            {text.split('\n').map((l, n) => (
              <div key={n} className={dropLines.has(n) ? 'repeat-code-line repeat-code-drop' : 'repeat-code-line'}>
                {l || ' '}
              </div>
            ))}
          </pre>
        ) : (
        <div className="repeat-review-song">
          <ChordProView
            text={markRepeatedBlocks(text, ranges)}
            viewKey={showGrau ? 'graus' : reviewHeader.key || preferredKey}
            preferredKey={reviewHeader.key || preferredKey}
            lyricFontSize={lyricFontSize}
            chordFontSize={chordFontSize}
            tagFontSize={tagFontSize}
            repeatMarks={{
              keep,
              onToggle: (n) =>
                setRepeatReview((rv) => rv && { ...rv, keep: rv.keep.map((k, j) => (j === n ? !k : k)) }),
              onHandleDown: (n, edge, e) => startRepeatDrag(n, edge, e),
            }}
          />
        </div>
        )}
        <div className="repeat-review-actions">
          <button type="button" className="repeat-cancel" onClick={() => setRepeatReview(null)}>
            Cancelar
          </button>
          <button
            type="button"
            className="repeat-confirm"
            disabled={chosen.length === 0}
            onClick={() => {
              const next = removeLineRanges(text, chosen);
              setRepeatReview(null);
              if (next === text) return;
              setQuickUndo({ before: text, after: next });
              save(next);
              setSaveMessage(
                `${chosen.length} trecho${chosen.length === 1 ? '' : 's'} removido${chosen.length === 1 ? '' : 's'}. Dá pra desfazer no ⋯.`
              );
            }}
          >
            {code ? `Remover tudo (${chosen.length})` : `Remover ${chosen.length}`}
          </button>
        </div>
      </div>
    );
  }

  /** Itens do menu ⋯ da música aberta (o que ficava na engrenagem): grau,
   * compasso, ajustes do código, pads, baixar, salvar cópia e apagar. */
  function renderSongMenuItems() {
    return (
      <>
        <label className="menu-toggle">
          <svg
            className="menu-icon"
            width="14"
            height="14"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <circle cx="12" cy="12" r="9" />
            <polyline points="12 7 12 12 15 14" />
          </svg>
          Compasso
          <span className="switch">
            <input
              type="checkbox"
              checked={showBeatMark}
              onChange={(e) => setShowBeatMark(e.target.checked)}
            />
            <span className="switch-track" />
          </span>
        </label>
        {chordpro &&
          renderQuickEditItems(
            chordpro,
            (next) => updateChordpro(next),
            () => setViewMode('edit')
          )}
        <div className="menu-divider" />
        <button
          type="button"
          className="menu-item-button"
          onClick={() => {
            setMenuOpen(false);
            if (chordpro) {
              openPadSheet(header?.title || 'Música', chordpro, (next) => updateChordpro(next));
            }
          }}
        >
          <svg
            className="menu-icon"
            width="14"
            height="14"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="M3 12h3l3-8 4 16 3-8h5" />
          </svg>
          Pads da música (Show)…
        </button>
        <button
          type="button"
          className="menu-item-button"
          onClick={() => {
            handleDownload();
            setMenuOpen(false);
          }}
        >
          <svg
            className="menu-icon"
            width="14"
            height="14"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="M12 3v12" />
            <polyline points="7 10 12 15 17 10" />
            <path d="M5 21h14" />
          </svg>
          Baixar .cho
        </button>
        {showSaveCopy ? (
          <div className="save-copy-form">
            <input
              type="text"
              value={copyTitle}
              onChange={(e) => setCopyTitle(e.target.value)}
              autoFocus
            />
            <button type="button" onClick={handleSaveCopy} disabled={copySaving}>
              {copySaving ? 'Salvando…' : 'Salvar'}
            </button>
          </div>
        ) : (
          <button
            type="button"
            className="menu-item-button"
            data-keep-open=""
            onClick={() => {
              setCopyTitle(`${header?.title || 'Sem título'}_copy`);
              setShowSaveCopy(true);
            }}
          >
            <svg
              className="menu-icon"
              width="14"
              height="14"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <rect x="9" y="9" width="11" height="11" rx="2" />
              <path d="M5 15H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v1" />
            </svg>
            Salvar cópia
          </button>
        )}
        {viewerMeta.id && (
          <button
            type="button"
            className="menu-item-button danger"
            onClick={() => {
              handleDeleteSaved(viewerMeta.id!);
              setMenuOpen(false);
            }}
          >
            <svg
              className="menu-icon"
              width="14"
              height="14"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <polyline points="3 6 5 6 21 6" />
              <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" />
              <path d="M10 11v6" />
              <path d="M14 11v6" />
              <path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2" />
            </svg>
            Apagar
          </button>
        )}
      </>
    );
  }

  /** Atalhos da edição do código (%, tags, quebra de linha, tags com
   * acordes e desfazer). */
  function renderCodeShortcuts() {
    return (
      <>
        <button
          type="button"
          className="view-action view-action-accent"
          title="Inserir [%] (repete o acorde anterior)"
          aria-label="Inserir [%]"
          onClick={insertPercentChord}
        >
          %
        </button>
        <button
          type="button"
          className={tagPickerOpen ? 'view-action view-action-accent active' : 'view-action view-action-accent'}
          title="Inserir tag de parte ({Verso}, {Refrão}…) no cursor"
          aria-label="Inserir tag"
          aria-expanded={tagPickerOpen}
          onClick={() => setTagPickerOpen((v) => !v)}
        >
          {'{ }'}
        </button>
        <button
          type="button"
          className="view-action view-action-accent"
          title={FLOW_BUTTON_TITLE}
          aria-label={FLOW_BUTTON_TITLE}
          onClick={handleFlowSections}
        >
          {FLOW_ICON}
        </button>
        <button
          type="button"
          className="view-action view-action-accent"
          title={TAG_CHORDS_BUTTON_TITLE}
          aria-label={TAG_CHORDS_BUTTON_TITLE}
          onClick={handleAddSectionProgressions}
        >
          {TAG_CHORDS_ICON}
        </button>
        <button
          type="button"
          className="view-action view-action-accent"
          title="Desfazer última edição"
          aria-label="Desfazer última edição"
          disabled={undoStack.length === 0}
          onClick={handleUndoEdit}
        >
          <svg
            width="16"
            height="16"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="M9 14 4 9l5-5" />
            <path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11" />
          </svg>
        </button>
      </>
    );
  }

  /** Botão + dropdown do menu de navegação (hambúrguer) — extraído pra
   * função porque é renderizado em dois lugares diferentes: flutuando no
   * canto superior direito fora da música/setlist, ou alinhado dentro do
   * view-tabs (ao lado da engrenagem) quando uma música está aberta. */
  function renderNavMenuButton(buttonClassName = 'icon-button') {
    return (
      <>
          <button
            type="button"
            className={buttonClassName}
            aria-label="Navegação"
            title="Navegação"
            aria-haspopup="true"
            aria-expanded={navMenuOpen}
            onClick={() => setNavMenuOpen((v) => !v)}
          >
            <svg
              width="16"
              height="16"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <line x1="3" y1="6" x2="21" y2="6" />
              <line x1="3" y1="12" x2="21" y2="12" />
              <line x1="3" y1="18" x2="21" y2="18" />
            </svg>
          </button>
          {navMenuOpen && (
            <div className="menu-dropdown">
              <button
                type="button"
                className={mode === 'saved' ? 'menu-item-button active' : 'menu-item-button'}
                onClick={() => switchMode('saved')}
              >
                {navIcon('music')}
                Músicas
              </button>
              <button
                type="button"
                className={mode === 'setlists' ? 'menu-item-button active' : 'menu-item-button'}
                onClick={() => switchMode('setlists')}
              >
                {navIcon('list')}
                Setlists
              </button>
              <button
                type="button"
                className={mode === 'pads' ? 'menu-item-button active' : 'menu-item-button'}
                onClick={() => switchMode('pads')}
              >
                {navIcon('pads')}
                Pads (Show)
              </button>
              <button
                type="button"
                className={mode === 'dashboard' ? 'menu-item-button active' : 'menu-item-button'}
                onClick={() => switchMode('dashboard')}
              >
                {navIcon('dashboard')}
                Dashboard
              </button>
              <div className="menu-divider" />
              <p className="menu-section-title">Organizar</p>
              <button
                type="button"
                className={songOnlyDups && mode === 'saved' ? 'menu-item-button active' : 'menu-item-button'}
                onClick={() => {
                  switchMode('saved');
                  setSongOnlyDups(true);
                }}
              >
                {navIcon('dups')}
                Filtrar duplicadas
              </button>
              {/* Um "Excluir" só: na página Setlists abre as lixeiras dos
                  setlists; nas outras, das músicas (mantendo o filtro de
                  duplicadas, se estiver ligado). */}
              <button
                type="button"
                className="menu-item-button danger"
                onClick={() => {
                  if (mode === 'setlists') {
                    switchMode('setlists');
                    setSetlistDeleteMode(true);
                  } else {
                    const keepDups = songOnlyDups && mode === 'saved';
                    switchMode('saved');
                    setSongOnlyDups(keepDups);
                    setSongDeleteMode(true);
                  }
                }}
              >
                {navIcon('trash')}
                Excluir
              </button>

              <div className="menu-divider" />
              <p className="menu-section-title">Configurações</p>

              <label className="menu-toggle">
                {navIcon('convert')}
                Converter tom menor no relativo maior ao importar
                <span className="switch">
                  <input
                    type="checkbox"
                    checked={convertMinorToRelativeMajor}
                    onChange={(e) =>
                      updateSettings({ convertMinorToRelativeMajor: e.target.checked })
                    }
                  />
                  <span className="switch-track" />
                </span>
              </label>
              <label className="menu-toggle">
                {navIcon('cut')}
                Eliminar tablaturas ao importar
                <span className="switch">
                  <input
                    type="checkbox"
                    checked={stripTablature}
                    onChange={(e) => updateSettings({ stripTablature: e.target.checked })}
                  />
                  <span className="switch-track" />
                </span>
              </label>

              <div className="menu-font-control">
                <span className="menu-font-control-label">
                  {navIcon('type')}
                  Tamanho da fonte do texto da música
                </span>
                <span className="menu-font-control-input">
                  <input
                    type="range"
                    min={0.6}
                    max={1.6}
                    step={0.05}
                    value={lyricFontSize}
                    onChange={(e) => updateSettings({ lyricFontSize: Number(e.target.value) })}
                    onDoubleClick={() => updateSettings({ lyricFontSize: DEFAULT_LYRIC_FONT_SIZE })}
                    aria-label="Tamanho da fonte do texto da música"
                    title="Duplo clique para restaurar 100%"
                  />
                  <span className="menu-font-control-value">
                    {Math.round((lyricFontSize / DEFAULT_LYRIC_FONT_SIZE) * 100)}%
                  </span>
                </span>
              </div>
              <div className="menu-font-control">
                <span className="menu-font-control-label">
                  {navIcon('chord')}
                  Tamanho da fonte da cifra
                </span>
                <span className="menu-font-control-input">
                  <input
                    type="range"
                    min={0.6}
                    max={1.6}
                    step={0.05}
                    value={chordFontSize}
                    onChange={(e) => updateSettings({ chordFontSize: Number(e.target.value) })}
                    onDoubleClick={() => updateSettings({ chordFontSize: DEFAULT_CHORD_FONT_SIZE })}
                    aria-label="Tamanho da fonte da cifra"
                    title="Duplo clique para restaurar 100%"
                  />
                  <span className="menu-font-control-value">
                    {Math.round((chordFontSize / DEFAULT_CHORD_FONT_SIZE) * 100)}%
                  </span>
                </span>
              </div>
              <div className="menu-font-control">
                <span className="menu-font-control-label">
                  {navIcon('tag')}
                  Tamanho da fonte da tag
                </span>
                <span className="menu-font-control-input">
                  <input
                    type="range"
                    min={0.6}
                    max={1.6}
                    step={0.05}
                    value={tagFontSize}
                    onChange={(e) => updateSettings({ tagFontSize: Number(e.target.value) })}
                    onDoubleClick={() => updateSettings({ tagFontSize: DEFAULT_TAG_FONT_SIZE })}
                    aria-label="Tamanho da fonte da tag"
                    title="Duplo clique para restaurar 100%"
                  />
                  <span className="menu-font-control-value">
                    {Math.round((tagFontSize / DEFAULT_TAG_FONT_SIZE) * 100)}%
                  </span>
                </span>
              </div>
              <div className="menu-font-control">
                <span className="menu-font-control-label">
                  {navIcon('color')}
                  Cor das cifras
                </span>
                <span className="chord-color-options" role="radiogroup" aria-label="Cor das cifras">
                  {CHORD_COLOR_OPTIONS.map(({ value, label }) => (
                    <button
                      key={value}
                      type="button"
                      role="radio"
                      aria-checked={chordColor === value}
                      aria-label={label}
                      title={label}
                      className={chordColor === value ? 'chord-color-swatch active' : 'chord-color-swatch'}
                      style={{ background: CHORD_COLORS[value] }}
                      onClick={() => updateSettings({ chordColor: value })}
                    />
                  ))}
                </span>
              </div>
              <div className="menu-font-control">
                <span className="menu-font-control-label">
                  {navIcon('top')}
                  Tamanho do topo
                </span>
                <span className="segmented" role="radiogroup" aria-label="Tamanho do topo">
                  {(
                    [
                      ['compact', 'Compacto'],
                      ['standard', 'Padrão'],
                    ] as const
                  ).map(([value, label]) => (
                    <button
                      key={value}
                      type="button"
                      role="radio"
                      aria-checked={headerSize === value}
                      className={headerSize === value ? 'segmented-option active' : 'segmented-option'}
                      onClick={() => updateSettings({ headerSize: value })}
                    >
                      {label}
                    </button>
                  ))}
                </span>
              </div>
              <div className="menu-font-control">
                <span className="menu-font-control-label">
                  {navIcon('sun')}
                  Brilho da letra
                </span>
                <span className="menu-font-control-input">
                  <input
                    type="range"
                    min={0.6}
                    max={1}
                    step={0.01}
                    value={lyricWhite}
                    onChange={(e) => updateSettings({ lyricWhite: Number(e.target.value) })}
                    onDoubleClick={() => updateSettings({ lyricWhite: DEFAULT_LYRIC_WHITE })}
                    aria-label="Brilho da letra"
                    title="Mais à direita, mais branco. Duplo clique para restaurar o padrão"
                  />
                  <span className="menu-font-control-value">
                    {lyricWhite >= 1 ? 'Máx.' : `${Math.round(lyricWhite * 100)}%`}
                  </span>
                </span>
              </div>
              <button
                type="button"
                className="menu-item-button"
                title={
                  !chordpro && !openSetlist
                    ? 'Abra uma música ou um setlist para gerar o PDF'
                    : undefined
                }
                disabled={(!chordpro && !openSetlist) || exportingPdf}
                onClick={() => {
                  setNavMenuOpen(false);
                  handleExportPdf();
                }}
              >
                <svg
                  className="menu-icon"
                  width="14"
                  height="14"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <path d="M6 9V2h12v7" />
                  <path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2" />
                  <rect x="6" y="14" width="12" height="8" />
                </svg>
                {exportingPdf ? 'Gerando PDF…' : 'Gerar PDF'}
              </button>

              <div className="menu-divider" />
              <button type="button" className="menu-item-button" onClick={handleLogout}>
                {navIcon('logout')}
                Sair
              </button>
            </div>
          )}
      </>
    );
  }

  // Código em foco no iPhone (PWA): o teclado empurra a página e uma barra
  // "grudada" no topo some atrás da barra de status. Em vez disso, o card do
  // código vira fixo, do tamanho exato da área visível (visualViewport) —
  // atalhos no topo, texto rolando por dentro, teclado embaixo.
  // O cursor do toque longo vale só pra edição que ele abriu.
  useEffect(() => {
    if (viewMode !== 'edit') setEditCaret(null);
  }, [viewMode]);
  useEffect(() => {
    if (setlistSongEditing === null) setSetlistEditCaret(null);
  }, [setlistSongEditing]);

  // Saiu do setlist/música em que o Show estava: para o som.
  const showContext = openSetlist ? `set:${openSetlist.id}` : chordpro ? `song:${viewerMeta.id ?? ''}` : null;
  useEffect(() => {
    if (!showOn) return;
    stopShowSound();
    setShowOn(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showContext]);

  // Botão do Show: no topo da página fica na altura da linha "Voltar"; ao
  // rolar, gruda no canto superior (abaixo da área do relógio/notch).
  useEffect(() => {
    if (!showAvailable) return;
    let raf = 0;
    const update = () => {
      raf = 0;
      const row = document.querySelector<HTMLElement>('.back-row');
      const safeTop = safeAreaTop();
      // Logo abaixo da área do relógio/notch.
      const minTop = safeTop + 2;
      if (!row) return setShowPillTop(minTop);
      const r = row.getBoundingClientRect();
      setShowPillTop(Math.max(minTop, r.top + (r.height - 40) / 2));
    };
    const onScroll = () => {
      if (!raf) raf = requestAnimationFrame(update);
    };
    update();
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onScroll);
    return () => {
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onScroll);
      if (raf) cancelAnimationFrame(raf);
    };
  }, [showAvailable]);

  // Barra do Show esticada (ligou o Show ou pausou): a música mais visível
  // vem com o título logo abaixo da barra — é ela que o play da barra toca.
  useEffect(() => {
    if (!showExpanded || !openSetlist) return;
    // Acabou de tocar numa música sem pad: a barra fala dela; senão (ligou o
    // Show ou pausou), da mais visível.
    const tapped = showSong?.startsWith('s:') ? Number(showSong.slice(2)) : null;
    const target = tapped ?? mostVisibleSetlistSong();
    setShowTarget(target);
    if (target === null) return;
    const el = setlistSongBlockRefs.current.get(target);
    if (!el) return;
    const top = window.scrollY + el.getBoundingClientRect().top - showBarBottom();
    window.scrollTo({ top: Math.max(0, top), behavior: 'smooth' });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showExpanded, openSetlist?.id]);

  // Rolou a tela com a barra esticada: o play passa a valer pra música que
  // ficou mais visível.
  useEffect(() => {
    if (!showExpanded || !openSetlist) return;
    let raf = 0;
    const onScroll = () => {
      if (raf) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        // Durante a rolagem automática até a música tocada, não troca.
        if (showSongRef.current?.startsWith('s:')) return;
        setShowTarget(mostVisibleSetlistSong());
      });
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      window.removeEventListener('scroll', onScroll);
      if (raf) cancelAnimationFrame(raf);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showExpanded, openSetlist?.id]);

  const codeScreenOpen = Boolean(chordpro) && viewMode === 'code';
  useEffect(() => {
    if (!codeScreenOpen) return;
    const root = document.documentElement;
    const vv = window.visualViewport;
    const apply = () => {
      root.style.setProperty('--vv-top', `${vv ? vv.offsetTop : 0}px`);
      root.style.setProperty('--vv-height', `${vv ? vv.height : window.innerHeight}px`);
    };
    apply();
    vv?.addEventListener('resize', apply);
    vv?.addEventListener('scroll', apply);
    document.body.classList.add('code-focus-lock');
    return () => {
      vv?.removeEventListener('resize', apply);
      vv?.removeEventListener('scroll', apply);
      document.body.classList.remove('code-focus-lock');
    };
  }, [codeScreenOpen]);



  // Pra onde o "‹ Voltar para …" leva: música aberta de um setlist volta
  // pro setlist; senão volta pra lista de onde veio.
  const backLabel = chordpro
    ? returnToSetlistId
      ? returnToSetlistName || 'o setlist'
      : mode === 'saved'
        ? 'Músicas'
        : mode === 'setlists'
          ? 'Setlists'
          : mode === 'dashboard'
            ? 'Dashboard'
            : 'Início'
    : openSetlist
      ? 'Setlists'
      : mode === 'dashboard' && dashDetail
        ? 'Dashboard'
        : 'Músicas';

  function handleBackRow() {
    if (!chordpro && !openSetlist && mode === 'dashboard' && dashDetail) {
      setDashDetail(null);
      window.scrollTo({ top: 0 });
      return;
    }
    if (!chordpro && !openSetlist && (mode === 'pads' || mode === 'dashboard')) {
      switchMode('saved');
      return;
    }
    if (chordpro) {
      handleBackFromSong();
    } else {
      closeSetlistUi();
      navigateTo('/');
    }
  }

  return (
    <main>
      {/* Topo igual em todas as telas: nome do app, busca e ☰ na mesma
          linha. Some só enquanto o código da música está sendo digitado
          (ver .code-card-focused). */}
      <div className="search-field">
        <div className="app-header">
          <h1 className="app-brand">
            Cifra<span>X</span>
          </h1>
          <form className="app-search" onSubmit={handleSubmit}>
          <div className="search-input-wrap search-input-main">
            {/* Lupa dentro do campo: toca pra buscar (ou Enter no teclado). */}
            <button
              type="submit"
              className="search-submit-inside"
              disabled={loading}
              aria-label="Buscar"
              title="Buscar"
            >
              <svg
                width="16"
                height="16"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <circle cx="11" cy="11" r="7" />
                <line x1="21" y1="21" x2="16.65" y2="16.65" />
              </svg>
            </button>
            <input
              placeholder="Buscar música…"
              value={song}
              onChange={(e) => setSong(e.target.value)}
              autoComplete="off"
              required
            />
            {song && (
              <button
                type="button"
                className="clear-input-button"
                aria-label="Limpar"
                title="Limpar"
                onClick={() => setSong('')}
              >
                <svg
                  width="14"
                  height="14"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <line x1="18" y1="6" x2="6" y2="18" />
                  <line x1="6" y1="6" x2="18" y2="18" />
                </svg>
              </button>
            )}
          </div>
          </form>
          <div className="menu-wrap app-header-menu" ref={navMenuRef}>
            {renderNavMenuButton('view-action view-action-accent')}
          </div>
        </div>
        {loading && <p className="meta">Buscando…</p>}

        {typeaheadMatches.length > 0 && !listFilterActive && (
          <ul className="typeahead">
            {typeaheadMatches.map((s) => (
              <li key={s.id}>
                <button
                  type="button"
                  className="result-item"
                  onClick={() => openTypeaheadMatch(s)}
                >
                  <span className="result-title">
                    {s.title} <span className="badge">Salva</span>
                  </span>
                  <span className="result-artist">{timeAndArtist(s.chordpro, s.artist)}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>

      {/* Telas internas (música e setlist aberto): o voltar fica sempre aqui,
          dizendo pra onde volta. */}
      {(chordpro || openSetlist || mode === 'pads' || mode === 'dashboard') && (
        <div className="back-row">
          <button
            type="button"
            className="view-action view-action-accent"
            onClick={handleBackRow}
            aria-label={`Voltar para ${backLabel}`}
            title={`Voltar para ${backLabel}`}
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <polyline points="15 18 9 12 15 6" />
            </svg>
          </button>
          <button type="button" className="back-row-label" onClick={handleBackRow}>
            Voltar para <b>{backLabel}</b>
          </button>
          {chordpro && header && !viewerMeta.id && (
            <button type="button" className="back-row-save" onClick={handleSave} disabled={saving}>
              {saving ? 'Salvando…' : 'Salvar música'}
            </button>
          )}
          {chordpro && saveMessage && <span className="save-message">{saveMessage}</span>}
        </div>
      )}

      {mode === 'pads' && !chordpro && !openSetlist && <PadsLibrary />}

      {mode === 'dashboard' && !chordpro && !openSetlist && (
        <>
          {dashboardOpening && <p className="meta dash-opening">Abrindo a música…</p>}
          {error && <p className="error">{error}</p>}
          <Dashboard
            songs={savedSongs}
            setlists={setlists}
            onOpenSong={(s) => openSaved(s)}
            onOpenUrl={(url) => openCifraUrl(url)}
            onSearchSong={(q) => void openFirstSearchResult(q)}
            detail={dashDetail}
            tab={dashTab}
            onTab={setDashTab}
            onSetFavKey={async (song, key) => {
              const chordpro = setHmsKey(song.chordpro, key);
              setSavedSongs((list) => list?.map((s) => (s.id === song.id ? { ...s, chordpro } : s)) ?? null);
              try {
                const saved = await putSongChordpro(song, chordpro);
                setSavedSongs((list) => list?.map((s) => (s.id === song.id ? saved : s)) ?? null);
              } catch (err) {
                setSavedSongs((list) => list?.map((s) => (s.id === song.id ? song : s)) ?? null);
                window.alert(err instanceof Error ? err.message : 'Erro ao salvar o tom favorito.');
              }
            }}
            onDeleteSong={(song) => {
              if (!window.confirm(`Excluir "${song.title}"${song.artist ? ` (${song.artist})` : ''}? Não dá pra desfazer.`)) return;
              void handleDeleteSaved(song.id);
            }}
            onDetail={(d) => {
              setDashDetail(d);
              window.scrollTo({ top: 0 });
            }}
          />
        </>
      )}

      {!openSetlist && !chordpro && mode !== 'pads' && mode !== 'dashboard' && (
        <div className="view-tabs">
          <div className="segmented segmented-tabs" role="tablist">
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'saved'}
              className={mode === 'saved' ? 'segmented-option active' : 'segmented-option'}
              onClick={() => switchMode('saved')}
            >
              Músicas
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'setlists'}
              className={mode === 'setlists' ? 'segmented-option active' : 'segmented-option'}
              onClick={() => switchMode('setlists')}
            >
              Setlists
            </button>
          </div>
        </div>
      )}

      {mode === 'search' && error && <p className="error">{error}</p>}

      {mode === 'search' && results && results.length > 0 && !chordpro && (
        <ul className="results">
          {results.map((r) => (
            <li key={r.sourceUrl}>
              <button
                className="result-item"
                onClick={() => {
                  openResult(r);
                  if (r.id) navigateTo(`/song/${r.id}`);
                }}
              >
                <span className="result-title">
                  {r.title} {r.id && <span className="badge">Salva</span>}
                </span>
                <span className="result-artist">
                  {timeAndArtist(r.chordpro, r.artist)}
                  {r.key ? ` · Tom: ${r.key}` : ''}
                  {r.capo ? ` · Capotraste: ${r.capo}ª casa` : ''}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}

      {mode === 'saved' && !chordpro && (
        <>
          {savedSongs && savedSongs.length > 0 && (
            <div className="song-list-toolbar" ref={songListTopRef}>
              <label className="toolbar-select toolbar-select-icon" title="Ordenar">
                {/* Ordenar: ícone ⇅ no lugar da palavra. */}
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M7 4v16M3 8l4-4 4 4" />
                  <path d="M17 20V4M13 16l4 4 4-4" />
                </svg>
                <select
                  aria-label="Ordenar"
                  value={songSortMode}
                  onChange={(e) =>
                    setSongSortMode(e.target.value as 'alphabetical' | 'recent' | 'key')
                  }
                >
                  <option value="alphabetical">A–Z</option>
                  <option value="recent">Recentes</option>
                  <option value="key">Tom</option>
                </select>
              </label>
              <label
                className={songKeyFilter ? 'toolbar-select toolbar-overlay active' : 'toolbar-select toolbar-overlay'}
                title="Filtrar pelo tom"
              >
                {/* "Todos" não aparece: só "Tom", ou "Tom A" com um escolhido. */}
                Tom
                {songKeyFilter && <b>{songKeyFilter}</b>}
                <select aria-label="Filtrar pelo tom" value={songKeyFilter} onChange={(e) => setSongKeyFilter(e.target.value)}>
                  <option value="">Todos</option>
                  {KEY_OPTIONS.map((k) => (
                    <option key={k} value={k}>
                      {k}
                    </option>
                  ))}
                </select>
              </label>
              <label
                className={songFavFilter ? 'toolbar-select toolbar-fav active' : 'toolbar-select toolbar-fav'}
                title="Filtrar pelo tom favorito"
              >
                <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                  <path d="M12 21s-7.5-4.6-9.6-9.2C.9 8.4 3 4.5 6.9 4.5c2.1 0 3.6 1.2 5.1 3 1.5-1.8 3-3 5.1-3 3.9 0 6 3.9 4.5 7.3C19.5 16.4 12 21 12 21z" />
                </svg>
                {songFavFilter && <b>{songFavFilter}</b>}
                <select
                  aria-label="Tom favorito"
                  value={songFavFilter}
                  onChange={(e) => setSongFavFilter(e.target.value)}
                >
                  <option value="">Todos</option>
                  {KEY_OPTIONS.map((k) => (
                    <option key={k} value={k}>
                      {k} ♥
                    </option>
                  ))}
                </select>
              </label>
            </div>
          )}
          {songOnlyDups && (
            <div className="song-filter-banner">
              <span>Mostrando só as músicas duplicadas</span>
              <button
                type="button"
                className="song-filter-clear"
                aria-label="Ver todas as músicas"
                title="Ver todas as músicas"
                onClick={() => setSongOnlyDups(false)}
              >
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
                  <line x1="18" y1="6" x2="6" y2="18" />
                  <line x1="6" y1="6" x2="18" y2="18" />
                </svg>
              </button>
            </div>
          )}
          {songDeleteMode &&
            renderDeleteBar({
              noun: ['música', 'músicas'],
              marked: songsMarked,
              deleting: songsDeleting,
              onCancel: () => {
                setSongDeleteMode(false);
                setSongsMarked(new Set());
              },
              onConfirm: async () => {
                setSongsDeleting(true);
                for (const id of songsMarked) await handleDeleteSaved(id);
                setSongsDeleting(false);
                setSongsMarked(new Set());
                setSongDeleteMode(false);
              },
            })}
          {savedLoading && <p className="meta">Carregando…</p>}
          {savedError && <p className="error">{savedError}</p>}
          {savedSongs && savedSongs.length === 0 && !savedLoading && (
            <p className="meta">Nenhuma música salva ainda.</p>
          )}
          {visibleSavedSongs && visibleSavedSongs.length === 0 && savedSongs && savedSongs.length > 0 && (
            <p className="meta">
              {listQuery
                ? `Nenhuma música salva com “${listQuery}”. Toque em buscar (ou Enter) pra procurar na internet.`
                : songOnlyDups
                  ? 'Nenhuma música duplicada. 🎉'
                  : songFavFilter
                  ? `Nenhuma música com tom favorito ${songFavFilter}.`
                  : 'Nenhuma música salva nesse tom.'}
            </p>
          )}
          {pagedSavedSongs && pagedSavedSongs.length > 0 && (
            <>
            <ul className="song-list">
              {pagedSavedSongs.map((s, i) => {
                const group = songGroupLabel(s);
                // Início de página sempre mostra o grupo (letra/tom) atual.
                const showGroup = group !== null && group !== (i > 0 ? songGroupLabel(pagedSavedSongs[i - 1]) : null);
                const link = savedSongLinks.get(s.id);
                return (
                  <li
                    key={s.id}
                    className={
                      (showGroup ? 'song-row song-row-first' : 'song-row') +
                      (songsMarked.has(s.id) ? ' song-row-marked' : '')
                    }
                  >
                    {showGroup && (
                      <span className="song-list-group">{songOnlyDups ? s.title : group}</span>
                    )}
                    <div className="song-row-main">
                      <button
                        type="button"
                        className="song-row-open"
                        onClick={() => {
                          // Abriu a música: a busca (que filtrava a lista)
                          // sai, junto com as sugestões e o teclado.
                          setSong('');
                          (document.activeElement as HTMLElement | null)?.blur();
                          openSaved(s);
                          navigateTo(`/song/${s.id}`);
                        }}
                      >
                        <span className="song-row-title">{s.title}</span>
                        {timeAndArtist(s.chordpro, s.artist) && (
                          <span className="song-row-artist">{timeAndArtist(s.chordpro, s.artist)}</span>
                        )}
                      </button>
                      {link ? (
                        <a
                          className="song-row-link"
                          href={link}
                          target="_blank"
                          rel="noreferrer"
                          aria-label="Ouvir a música"
                          title="Ouvir a música"
                        >
                          <MusicLinkIcon url={link} />
                        </a>
                      ) : (
                        <span className="song-row-link song-row-link-empty" aria-hidden="true">
                          <MusicLinkIcon />
                        </span>
                      )}
                      <span
                        className={
                          isHmsKey(s.chordpro, s.preferredKey || s.key)
                            ? 'tom-select tom-select-sm tom-select-hms'
                            : 'tom-select tom-select-sm'
                        }
                      >
                        <span className="tom-select-label">Tom</span>
                        <strong>{s.preferredKey || s.key}</strong>
                      </span>
                      {songDeleteMode && (
                        <button
                          type="button"
                          className={songsMarked.has(s.id) ? 'song-row-trash on' : 'song-row-trash'}
                          aria-pressed={songsMarked.has(s.id)}
                          aria-label={songsMarked.has(s.id) ? `Desmarcar ${s.title}` : `Marcar ${s.title} pra excluir`}
                          onClick={() =>
                            setSongsMarked((m) => {
                              const next = new Set(m);
                              if (next.has(s.id)) next.delete(s.id);
                              else next.add(s.id);
                              return next;
                            })
                          }
                        >
                          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                            <polyline points="3 6 5 6 21 6" />
                            <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" />
                            <path d="M10 11v6M14 11v6M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2" />
                          </svg>
                        </button>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
            <div className="song-list-footer">
              {visibleSavedSongs && (
                <span className="song-list-count">
                  {visibleSavedSongs.length === 1 ? '1 música' : `${visibleSavedSongs.length} músicas`}
                </span>
              )}
              {renderPager(currentSongPage, songPageCount, goToSongPage, 'Páginas da lista de músicas')}
            </div>
            </>
          )}
        </>
      )}

      {mode === 'setlists' && !chordpro && !openSetlist && !creatingSetlist && (
        <>
          <div className="actions setlist-list-actions" ref={setlistListTopRef}>
            <button type="button" onClick={startCreatingSetlist}>
              + Criar setlist
            </button>
          </div>
          {setlistsLoading && <p className="meta">Carregando…</p>}
          {setlistsError && <p className="error">{setlistsError}</p>}
          {setlists && setlists.length === 0 && !setlistsLoading && (
            <p className="meta">Nenhum setlist criado ainda.</p>
          )}
          {setlistDeleteMode &&
            renderDeleteBar({
              noun: ['setlist', 'setlists'],
              marked: setlistsMarked,
              deleting: setlistsDeleting,
              onCancel: () => {
                setSetlistDeleteMode(false);
                setSetlistsMarked(new Set());
              },
              onConfirm: async () => {
                setSetlistsDeleting(true);
                for (const id of setlistsMarked) await handleDeleteSetlist(id);
                setSetlistsDeleting(false);
                setSetlistsMarked(new Set());
                setSetlistDeleteMode(false);
              },
            })}
          {pagedSetlists && pagedSetlists.length > 0 && (
            <>
            <ul className="results">
              {pagedSetlists.map((c) => {
                const expanded = expandedSetlistIds.has(c.id);
                return (
                  <li
                    key={c.id}
                    className={
                      (expanded ? 'result-item setlist-card expanded' : 'result-item setlist-card') +
                      (setlistsMarked.has(c.id) ? ' setlist-card-marked' : '')
                    }
                    role="button"
                    tabIndex={0}
                    onClick={() => {
                      if (setlistDeleteMode) {
                        toggleSetlistMarked(c.id);
                        return;
                      }
                      openSetlistById(c.id);
                      navigateTo(`/setlist/${c.id}`);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        openSetlistById(c.id);
                        navigateTo(`/setlist/${c.id}`);
                      }
                    }}
                  >
                    {/* Recolher/expandir no topo à esquerda, antes do nome. */}
                    <div className="setlist-card-head">
                      <button
                        type="button"
                        className={expanded ? 'view-action view-action-accent setlist-expand-toggle expanded' : 'view-action view-action-accent setlist-expand-toggle'}
                        onClick={(e) => {
                          e.stopPropagation();
                          toggleSetlistExpanded(c.id);
                        }}
                        aria-label={expanded ? 'Recolher' : 'Expandir'}
                        title={expanded ? 'Recolher' : 'Expandir'}
                        aria-expanded={expanded}
                      >
                        <svg
                          width="16"
                          height="16"
                          viewBox="0 0 24 24"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="2"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        >
                          <polyline points="6 9 12 15 18 9" />
                        </svg>
                      </button>
                      <span className="setlist-card-open">
                        <span className="result-title">
                          {c.name}{' '}
                          <span className="badge">{songCountLabel(c.items)}</span>
                        </span>
                      </span>
                      {setlistDeleteMode && (
                        <button
                          type="button"
                          className={setlistsMarked.has(c.id) ? 'song-row-trash on' : 'song-row-trash'}
                          aria-pressed={setlistsMarked.has(c.id)}
                          aria-label={setlistsMarked.has(c.id) ? `Desmarcar ${c.name}` : `Marcar ${c.name} pra excluir`}
                          onClick={(e) => {
                            e.stopPropagation();
                            toggleSetlistMarked(c.id);
                          }}
                        >
                          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                            <polyline points="3 6 5 6 21 6" />
                            <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" />
                            <path d="M10 11v6M14 11v6M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2" />
                          </svg>
                        </button>
                      )}
                    </div>
                    {expanded && (
                      <ul className="setlist-expanded-list setlist-card-list">
                        {c.items.map((item, i) => {
                          if (item.note) return null;
                          const song = savedSongs?.find((s) => s.id === item.songId);
                          return (
                            <li key={i}>
                              <span className="setlist-toc-num">{songNumbers(c.items)[i]}</span>
                              <span className="setlist-card-song">{song?.title || 'Música removida'}</span>
                              {renderTomSelect(
                                item.preferredKey,
                                song?.key,
                                (k) => updateSetlistListItemKey(c.id, i, k),
                                song ? getHmsKey(song.chordpro) : null
                              )}
                            </li>
                          );
                        })}
                      </ul>
                    )}
                  </li>
                );
              })}
            </ul>
            {renderPager(currentSetlistPage, setlistPageCount, goToSetlistPage, 'Páginas da lista de setlists')}
            </>
          )}
        </>
      )}

      {mode === 'setlists' && !chordpro && creatingSetlist && (
        <div className="setlist-builder">
          <button
            type="button"
            className="back-button"
            onClick={() => setCreatingSetlist(false)}
            aria-label="Voltar"
            title="Voltar"
          >
            <svg
              width="20"
              height="20"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <polyline points="15 18 9 12 15 6" />
            </svg>
          </button>

          <label className="setlist-name-field">
            Nome do setlist
            <input
              value={setlistName}
              onChange={(e) => setSetlistName(e.target.value)}
              placeholder="ex: culto 02/08/26"
            />
          </label>

          {renderSetlistSongPicker(addDraftItem)}

          <p className="meta">Músicas no setlist ({draftItems.length})</p>
          {draftItems.length === 0 ? (
            <p className="meta">Nenhuma música adicionada ainda.</p>
          ) : (
            <ul className="results">
              {draftItems.map((d, i) => (
                <li key={`${d.song.id}-${i}`} className="saved-item">
                  <span className="result-item setlist-pick-row">
                    <span className="result-title">
                      {i + 1}. {d.song.title}
                    </span>
                    <span
                      className={
                        isHmsKey(d.song.chordpro, d.preferredKey) ? 'badge badge-tom badge-tom-hms' : 'badge badge-tom'
                      }
                    >
                      {d.preferredKey}
                    </span>
                  </span>
                  <button
                    type="button"
                    className="icon-button danger"
                    onClick={() => setDraftItems((items) => items.filter((_, j) => j !== i))}
                    aria-label="Remover"
                    title="Remover"
                  >
                    ×
                  </button>
                </li>
              ))}
            </ul>
          )}

          {setlistFormError && <p className="error">{setlistFormError}</p>}

          <div className="actions">
            <button
              type="button"
              onClick={saveNewSetlist}
              disabled={savingSetlist || !setlistName.trim() || draftItems.length === 0}
            >
              {savingSetlist ? 'Salvando…' : 'Salvar setlist'}
            </button>
          </div>
        </div>
      )}

      {mode === 'setlists' && !chordpro && openSetlist && (
        <div className="setlist-view">
          {/* Capa do setlist: nome, quantidade e botões; a lista de músicas
              (setlist-toc) continua o mesmo cartão logo abaixo. */}
          <div
            className={
              openSetlist.items.length > 0 || addingToSetlist
                ? 'setlist-view-header setlist-hero-top has-list'
                : 'setlist-view-header setlist-hero-top'
            }
          >
            <div className="setlist-hero-title">
              <span className="setlist-hero-kicker">Setlist</span>
              {renamingSetlist ? (
                <input
                  className="setlist-name-input"
                  value={setlistNameDraft}
                  onChange={(e) => setSetlistNameDraft(e.target.value)}
                  onBlur={commitSetlistRename}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') e.currentTarget.blur();
                    if (e.key === 'Escape') setRenamingSetlist(false);
                  }}
                  aria-label="Nome do setlist"
                  autoFocus
                />
              ) : (
                <h2
                  className="setlist-view-name"
                  title="Segure para renomear"
                  onPointerDown={startSetlistNamePress}
                  onPointerUp={cancelSetlistNamePress}
                  onPointerLeave={cancelSetlistNamePress}
                  onPointerCancel={cancelSetlistNamePress}
                  onContextMenu={(e) => e.preventDefault()}
                >
                  {openSetlist.name}
                </h2>
              )}
              <span className="setlist-hero-count">
                {songCountLabel(openSetlist.items)}
              </span>
            </div>
            {openSetlist.items.length > 0 &&
              (() => {
                const allCollapsed = openSetlist.items.every((it, i) => it.note || setlistSongCollapsed[i]);
                const label = allCollapsed ? 'Expandir todas' : 'Recolher todas';
                return (
                  <button
                    type="button"
                    className="icon-button setlist-collapse-fab"
                    aria-label={label}
                    title={label}
                    onClick={() =>
                      setSetlistSongCollapsed(
                        allCollapsed
                          ? {}
                          : Object.fromEntries(openSetlist.items.map((_, i) => [i, true]))
                      )
                    }
                  >
                    <svg
                      width="22"
                      height="22"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    >
                      {allCollapsed ? (
                        <>
                          <path d="m7 15 5 5 5-5" />
                          <path d="m7 9 5-5 5 5" />
                        </>
                      ) : (
                        <>
                          <path d="m7 20 5-5 5 5" />
                          <path d="m7 4 5 5 5-5" />
                        </>
                      )}
                    </svg>
                  </button>
                );
              })()}
            <button
              type="button"
              className={setlistCopied ? 'view-action view-action-accent active' : 'view-action view-action-accent'}
              aria-label={setlistCopied ? 'Lista copiada' : 'Copiar lista (músicas e tons)'}
              title={setlistCopied ? 'Lista copiada!' : 'Copiar lista (músicas e tons)'}
              onClick={copySetlistToClipboard}
            >
              {setlistCopied ? (
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                  <polyline points="20 6 9 17 4 12" />
                </svg>
              ) : (
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <rect x="9" y="9" width="11" height="11" rx="2" />
                  <path d="M5 15H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v1" />
                </svg>
              )}
            </button>
            <button
              type="button"
              className={
                reorderingSetlist
                  ? 'view-action view-action-accent active'
                  : 'view-action view-action-accent'
              }
              aria-label="Ordenar"
              title="Ordenar"
              aria-pressed={reorderingSetlist}
              onClick={() => {
                setReorderingSetlist((v) => !v);
                setAddingToSetlist(false);
              }}
            >
              <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor">
                <path
                  fillRule="evenodd"
                  d="M11.5 15a.5.5 0 0 0 .5-.5V2.707l3.146 3.147a.5.5 0 0 0 .708-.708l-4-4a.5.5 0 0 0-.708 0l-4 4a.5.5 0 1 0 .708.708L11 2.707V14.5a.5.5 0 0 0 .5.5zm-7-14a.5.5 0 0 1 .5.5v11.793l3.146-3.147a.5.5 0 0 1 .708.708l-4 4a.5.5 0 0 1-.708 0l-4-4a.5.5 0 0 1 .708-.708L4 13.293V1.5a.5.5 0 0 1 .5-.5z"
                />
              </svg>
            </button>
            <div className="menu-wrap setlist-add-wrap" ref={addMenuRef}>
              <button
                type="button"
                className={addingToSetlist ? 'view-action view-action-accent active' : 'view-action view-action-accent'}
                aria-label="Adicionar música ou nota"
                aria-pressed={addingToSetlist}
                title="Adicionar música ou nota"
                aria-haspopup="true"
                aria-expanded={addMenuOpen}
                onClick={() => {
                  // Busca aberta: o + fecha ela; senão abre o menu música/nota.
                  if (addingToSetlist) {
                    setAddingToSetlist(false);
                    return;
                  }
                  setAddMenuOpen((v) => !v);
                }}
              >
                <svg
                  width="16"
                  height="16"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <line x1="12" y1="5" x2="12" y2="19" />
                  <line x1="5" y1="12" x2="19" y2="12" />
                </svg>
              </button>
              {addMenuOpen && (
                <div className="menu-dropdown setlist-add-menu">
                  <button
                    type="button"
                    className="menu-item-button"
                    onClick={() => {
                      setAddMenuOpen(false);
                      setAddingToSetlist(true);
                      setReorderingSetlist(false);
                      setSetlistSongQuery('');
                      setSetlistSearchResults(null);
                      setSetlistPickerError(null);
                    }}
                  >
                    <span className="menu-icon" aria-hidden="true">♪</span>
                    Adicionar música
                  </button>
                  <button
                    type="button"
                    className="menu-item-button"
                    onClick={() => addNoteAt(0)}
                  >
                    <span className="menu-icon" aria-hidden="true">✎</span>
                    Adicionar nota
                  </button>
                </div>
              )}
            </div>
            <button
              type="button"
              className="view-action view-action-accent"
              aria-label="Compartilhar link do setlist"
              title="Compartilhar link (só visualização)"
              disabled={sharingSetlist}
              onClick={shareSetlist}
            >
              <svg
                width="16"
                height="16"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M4 12v7a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-7" />
                <polyline points="16 6 12 2 8 6" />
                <line x1="12" y1="2" x2="12" y2="15" />
              </svg>
            </button>
            <div className="menu-wrap setlist-hero-menu" ref={setlistMenuRef}>
              <button
                type="button"
                className="view-action view-action-accent"
                aria-label="Configurações"
                title="Configurações"
                aria-haspopup="true"
                aria-expanded={setlistMenuOpen}
                onClick={() => setSetlistMenuOpen((v) => !v)}
              >
                <svg
                  width="16"
                  height="16"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <circle cx="12" cy="12" r="3" />
                  <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
                </svg>
              </button>

              {setlistMenuOpen && (
                <div className="menu-dropdown">
                  <label className="menu-toggle">
                    <svg
                      className="menu-icon"
                      width="14"
                      height="14"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    >
                      <line x1="4" y1="9" x2="20" y2="9" />
                      <line x1="4" y1="15" x2="20" y2="15" />
                      <line x1="10" y1="3" x2="8" y2="21" />
                      <line x1="16" y1="3" x2="14" y2="21" />
                    </svg>
                    Grau
                    <span className="switch">
                      <input
                        type="checkbox"
                        checked={setlistGrau}
                        onChange={(e) => {
                          setSetlistGrau(e.target.checked);
                          setSetlistSongGrau({});
                        }}
                      />
                      <span className="switch-track" />
                    </span>
                  </label>
                  <label className="menu-toggle">
                    Ocultar comentários
                    <span className="switch">
                      <input
                        type="checkbox"
                        checked={setlistHideComments}
                        onChange={(e) => {
                          setSetlistHideComments(e.target.checked);
                          setSetlistSongHideComments({});
                        }}
                      />
                      <span className="switch-track" />
                    </span>
                  </label>
                  <label className="menu-toggle">
                    Substituir % pelo acorde anterior
                    <span className="switch">
                      <input
                        type="checkbox"
                        checked={setlistPercent}
                        onChange={(e) => {
                          setSetlistPercent(e.target.checked);
                          setSetlistSongPercent({});
                        }}
                      />
                      <span className="switch-track" />
                    </span>
                  </label>
                  <button
                    type="button"
                    className="menu-item-button"
                    disabled={applyingSetlistCaps}
                    onClick={() => {
                      setSetlistMenuOpen(false);
                      applyCapsToSetlistSongs();
                    }}
                  >
                    <svg
                      className="menu-icon"
                      width="14"
                      height="14"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    >
                      <path d="M4 20 9 4l5 16" />
                      <path d="M5.5 15h7" />
                      <path d="M15 20V10h3.5a2.5 2.5 0 0 1 0 5H15h4a2.5 2.5 0 0 1 0 5h-4" />
                    </svg>
                    {applyingSetlistCaps ? 'Aplicando caixa alta…' : 'Caixa alta nas partes'}
                  </button>
                  <button
                    type="button"
                    className="menu-item-button danger"
                    onClick={() => {
                      handleDeleteSetlist(openSetlist.id);
                      setSetlistMenuOpen(false);
                    }}
                  >
                    <svg
                      className="menu-icon"
                      width="14"
                      height="14"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    >
                      <polyline points="3 6 5 6 21 6" />
                      <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" />
                      <path d="M10 11v6" />
                      <path d="M14 11v6" />
                      <path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2" />
                    </svg>
                    Excluir setlist
                  </button>
                </div>
              )}
            </div>
          </div>

          {addingToSetlist && (
            <div
              className={
                openSetlist.items.length > 0
                  ? 'setlist-add-panel setlist-add-panel-hero'
                  : 'setlist-add-panel setlist-add-panel-hero is-last'
              }
            >
              <div className="setlist-add-panel-header">
                <h3>Adicionar música</h3>
                <button
                  type="button"
                  className="icon-button"
                  aria-label="Fechar"
                  title="Fechar"
                  onClick={() => setAddingToSetlist(false)}
                >
                  <svg
                    width="16"
                    height="16"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  >
                    <line x1="18" y1="6" x2="6" y2="18" />
                    <line x1="6" y1="6" x2="18" y2="18" />
                  </svg>
                </button>
              </div>
              {renderSetlistSongPicker(addSongToOpenSetlist)}
            </div>
          )}

          <div className="print-area">
          <h2 className="setlist-print-title print-only">{openSetlist.name}</h2>
          {openSetlist.items.length > 0 &&
            (reorderingSetlist ? (
              <DndContext
                sensors={setlistTocSensors}
                collisionDetection={closestCenter}
                onDragEnd={handleSetlistTocDragEnd}
              >
                <SortableContext
                  items={openSetlist.items.map((item, i) => `${item.songId}::${i}`)}
                  strategy={verticalListSortingStrategy}
                >
                  <ul className="setlist-expanded-list setlist-toc setlist-hero-list">
                    {openSetlist.items.map((item, i) => (
                      <SortableTocRow
                        key={`${item.songId}::${i}`}
                        id={`${item.songId}::${i}`}
                        number={songNumbers(openSetlist.items)[i] ?? 0}
                        note={item.note}
                        hmsKey={item.song ? getHmsKey(item.song.chordpro) : null}
                        title={item.song?.title || 'Música removida'}
                        artist={timeAndArtist(item.song?.chordpro, item.song?.artist) || undefined}
                        preferredKey={item.preferredKey}
                        originalKey={item.song?.key}
                        onKeyChange={(k) => updateSetlistItemKey(i, k)}
                        onRemove={() => removeSetlistItem(i)}
                      />
                    ))}
                  </ul>
                </SortableContext>
              </DndContext>
            ) : (
              <ul className="setlist-expanded-list setlist-toc setlist-hero-list">
                {openSetlist.items.map((item, i) =>
                  item.note ? (
                    // Na capa, a nota só aparece enquanto organiza/adiciona.
                    !addingToSetlist ? null : (
                    <li key={`note-${item.note.id}`} className="setlist-toc-note-row">
                      <span className="setlist-toc-note-icon" aria-hidden="true">✎</span>
                      <button
                        type="button"
                        className="setlist-toc-title-btn setlist-toc-note"
                        style={noteTextStyle(item.note)}
                        onClick={() => scrollToSetlistSong(i)}
                      >
                        {item.note.text.split('\n')[0] || 'Nota'}
                      </button>
                    </li>
                    )
                  ) : (
                  <li key={`${item.songId}-${i}`}>
                    <span className="setlist-toc-num">{songNumbers(openSetlist.items)[i]}</span>
                    <button
                      type="button"
                      className="setlist-toc-title-btn"
                      onClick={() => scrollToSetlistSong(i)}
                    >
                      {item.song?.title || 'Música removida'}
                      {timeAndArtist(item.song?.chordpro, item.song?.artist) && (
                        <small className="setlist-toc-artist">
                          {timeAndArtist(item.song?.chordpro, item.song?.artist)}
                        </small>
                      )}
                    </button>
                    {renderTomSelect(
                      item.preferredKey,
                      item.song?.key ?? undefined,
                      (k) => updateSetlistItemKey(i, k),
                      item.song ? getHmsKey(item.song.chordpro) : null
                    )}
                  </li>
                  )
                )}
              </ul>
            ))}

          {openSetlistError && <p className="error">{openSetlistError}</p>}
          {setlistNotice && <p className="meta">{setlistNotice}</p>}

            {openSetlist.items.length === 0 ? (
              <p className="meta">Nenhuma música neste setlist ainda — toque em Adicionar.</p>
            ) : (
              openSetlist.items.map((item, i) =>
                item.note ? (
                  <div
                    key={`note-${item.note.id}`}
                    className="setlist-note-block"
                    ref={(el) => {
                      if (el) setlistSongBlockRefs.current.set(i, el);
                      else setlistSongBlockRefs.current.delete(i);
                    }}
                  >
                    <SetlistNoteBlock
                      note={item.note}
                      editing={editingNoteId === item.note.id}
                      onStartEdit={() => flushSync(() => setEditingNoteId(item.note!.id))}
                      onChange={updateNote}
                      onClose={() => closeNote(item.note!.id)}
                      onDelete={() => removeNote(item.note!.id)}
                    />
                  </div>
                ) : (
                <div
                  key={`${item.songId}-${i}`}
                  className={
                    showOn && showSong === `s:${i}` && (padState?.base || padState?.comp)
                      ? 'setlist-song-block show-playing'
                      : 'setlist-song-block'
                  }
                  onClick={(e) => handleSetlistSongClick(e, i)}
                  onTouchStart={handleSetlistSongTouchStart}
                  onTouchEnd={(e) => handleSetlistSongTouchEnd(e, i)}
                  ref={(el) => {
                    if (el) setlistSongBlockRefs.current.set(i, el);
                    else setlistSongBlockRefs.current.delete(i);
                  }}
                >
                  {item.song ? (
                    <ChordProView
                      text={item.song.chordpro}
                      viewKey={(setlistSongGrau[i] ?? setlistGrau) ? 'graus' : spellKeyLike(item.preferredKey, item.song?.key)}
                      preferredKey={item.preferredKey}
                      sourceUrl={item.song.sourceUrl}
                      showBeatMark={showBeatMark}
                      lyricFontSize={lyricFontSize}
                      chordFontSize={chordFontSize}
                      tagFontSize={tagFontSize}
                      keySelect={{
                        options: KEY_OPTIONS,
                        originalKey: item.song.key,
                        onChange: (k) => updateSetlistItemKey(i, k),
                      }}
                      onEditCode={() => openSavedForCodeEdit(item.song!)}
                      onEditText={() =>
                        setSetlistSongEditing(setlistSongEditing === i ? null : i)
                      }
                      editing={setlistSongEditing === i}
                      editBody={
                        <ChordProEditView
                          inline
                          text={item.song.chordpro}
                          viewKey={(setlistSongGrau[i] ?? setlistGrau) ? 'graus' : spellKeyLike(item.preferredKey, item.song?.key)}
                          onChange={(next) => saveSetlistSongText(item.song!, next)}
                          initialCaret={setlistEditCaret}
                          showBeatMark={showBeatMark}
                          lyricFontSize={lyricFontSize}
                          chordFontSize={chordFontSize}
                          tagFontSize={tagFontSize}
                        />
                      }
                      extraMenu={renderQuickEditItems(
                        item.song.chordpro,
                        (next) => saveSetlistSongText(item.song!, next),
                        () => setSetlistSongEditing(i)
                      )}
                      onAddMusicLink={(url) =>
                        saveSetlistSongText(item.song!, setMusicLink(item.song!.chordpro, url))
                      }
                      onScrollToTop={() => scrollToSetlistSong(i)}
                      onScrollToSetlistTop={() => window.scrollTo({ top: 0, behavior: 'smooth' })}
                      grauToggle={{
                        checked: setlistSongGrau[i] ?? setlistGrau,
                        onChange: (checked) =>
                          setSetlistSongGrau((prev) => ({ ...prev, [i]: checked })),
                      }}
                      percentToggle={{
                        checked: setlistSongPercent[i] ?? setlistPercent,
                        onChange: (checked) =>
                          setSetlistSongPercent((prev) => ({ ...prev, [i]: checked })),
                      }}
                      hideCommentsToggle={{
                        checked: setlistSongHideComments[i] ?? setlistHideComments,
                        onChange: (checked) =>
                          setSetlistSongHideComments((prev) => ({ ...prev, [i]: checked })),
                      }}
                      songCollapse={{
                        collapsed: !!setlistSongCollapsed[i],
                        onToggle: () => toggleSetlistSongCollapsed(i),
                      }}
                      show={showProps(`s:${i}`, item.song.chordpro, item.preferredKey)}
                      onAddNoteAfter={() => addNoteAt(i + 1)}
                      onHmsKeyChange={(k) =>
                        saveSetlistSongText(item.song!, setHmsKey(item.song!.chordpro, k))
                      }
                      onLongPressEdit={(caret) => {
                        suppressSetlistClick.current = true;
                        setTimeout(() => (suppressSetlistClick.current = false), 600);
                        flushSync(() => {
                          setSetlistEditCaret(caret);
                          setSetlistSongEditing(i);
                        });
                      }}
                      onConfigurePads={() =>
                        openPadSheet(item.song!.title, item.song!.chordpro, (next) =>
                          saveSetlistSongText(item.song!, next)
                        )
                      }
                      commentButton={{
                        onSave: (next) => saveSetlistSongText(item.song!, next),
                      }}
                      padButton={{
                        configured: songHasPads(item.song.chordpro),
                        onClick: () =>
                          openPadSheet(item.song!.title, item.song!.chordpro, (next) =>
                            saveSetlistSongText(item.song!, next)
                          ),
                      }}
                    />
                  ) : (
                    <div className="chordpro-view">
                      <p className="meta">Música removida</p>
                    </div>
                  )}
                </div>
                )
              )
            )}
          </div>
        </div>
      )}

      {chordpro &&
        header &&
        (viewMode === 'code' ? (
          // Editor do código em tela cheia (do tamanho da área visível acima
          // do teclado): só a barra de atalhos e o texto.
          <div className="chordpro-view code-card code-card-focused">
            {/* Atalhos do código. O mousedown não tira o foco do texto: o
                teclado continua aberto e a barra fica onde está. */}
            <div
              className="code-shortcuts"
              onMouseDown={(e) => e.preventDefault()}
              onPointerDown={startShortcutTip}
              onPointerUp={endShortcutTip}
              onPointerCancel={endShortcutTip}
              onPointerLeave={endShortcutTip}
              onContextMenu={(e) => e.preventDefault()}
              onClickCapture={(e) => {
                // Toque longo só mostra o tooltip — não aciona o botão.
                if (shortcutTipShown.current) {
                  e.preventDefault();
                  e.stopPropagation();
                  shortcutTipShown.current = false;
                }
              }}
            >
              <button
                type="button"
                className="view-action view-action-accent code-shortcuts-back"
                onClick={handleBackRow}
                aria-label={`Voltar para ${backLabel}`}
                title={`Voltar para ${backLabel}`}
              >
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <polyline points="15 18 9 12 15 6" />
                </svg>
              </button>
              <button
                type="button"
                className="view-action view-action-accent active code-shortcuts-music"
                onClick={() => setViewMode('view')}
                aria-label="Voltar para a música"
                title="Voltar para a música"
              >
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M9 18V5l12-2v13" />
                  <circle cx="6" cy="18" r="3" />
                  <circle cx="18" cy="16" r="3" />
                </svg>
              </button>
              {renderCodeShortcuts()}
              <SongOptionsMenu floating>{renderSongMenuItems()}</SongOptionsMenu>
            </div>
            {renderTagPicker()}
            {shortcutTip && (
              <div
                className="shortcut-tip"
                role="tooltip"
                style={{ left: shortcutTip.x, top: shortcutTip.y }}
              >
                {shortcutTip.text}
              </div>
            )}
            <textarea
              ref={codeTextareaRef}
              value={chordpro}
              onChange={(e) => updateChordpro(e.target.value, { typing: true })}
            />
          </div>
        ) : (
          <div
            className={
              showOn && showSong === 'single' && (padState?.base || padState?.comp)
                ? 'show-song show-playing'
                : 'show-song'
            }
          >
            <ChordProView
              text={chordpro}
              viewKey={showGrau ? 'graus' : spellKeyLike(preferredKey, header?.key)}
              preferredKey={preferredKey}
              sourceUrl={viewerMeta.sourceUrl}
              showBeatMark={showBeatMark}
              lyricFontSize={lyricFontSize}
              chordFontSize={chordFontSize}
              tagFontSize={tagFontSize}
              keySelect={{
                options: KEY_OPTIONS,
                originalKey: header.key ? normalizeKey(header.key) : header.key,
                onChange: handlePreferredKeyChange,
              }}
              onAddMusicLink={(url) => updateChordpro(setMusicLink(chordpro, url))}
              onEditText={() => setViewMode(viewMode === 'edit' ? 'view' : 'edit')}
              grauToggle={{ checked: showGrau, onChange: setShowGrau }}
              editing={viewMode === 'edit'}
              editBody={
                <ChordProEditView
                  inline
                  text={chordpro}
                  viewKey={showGrau ? 'graus' : spellKeyLike(preferredKey, header?.key)}
                  onChange={(next) => updateChordpro(next)}
                  initialCaret={editCaret}
                  showBeatMark={showBeatMark}
                  lyricFontSize={lyricFontSize}
                  chordFontSize={chordFontSize}
                  tagFontSize={tagFontSize}
                />
              }
              onEditCode={openCodeEditor}
              extraMenu={renderSongMenuItems()}
              show={showProps('single', chordpro, preferredKey)}
              onHmsKeyChange={(k) => updateChordpro(setHmsKey(chordpro, k))}
              onLongPressEdit={(caret) =>
                flushSync(() => {
                  setEditCaret(caret);
                  setViewMode('edit');
                })
              }
              commentButton={{
                onSave: (next) => updateChordpro(next),
              }}
              padButton={{
                configured: songHasPads(chordpro),
                onClick: () =>
                  openPadSheet(header.title || 'Música', chordpro, (next) => updateChordpro(next)),
              }}
            />
          </div>
        ))}

      {/* Sempre no DOM (independente da aba Visualização/Código aberta na
          tela), só visível ao imprimir/gerar PDF — ver .print-only no CSS. */}
      {chordpro && header && (
        <div className="print-area print-only">
          <ChordProView
            text={chordpro}
            viewKey={showGrau ? 'graus' : spellKeyLike(preferredKey, header?.key)}
            preferredKey={preferredKey}
            sourceUrl={viewerMeta.sourceUrl}
            showBeatMark={showBeatMark}
            lyricFontSize={lyricFontSize}
            chordFontSize={chordFontSize}
            tagFontSize={tagFontSize}
          />
        </div>
      )}

      {/* Modo Show: botão flutuante no canto superior direito (alinhado à
          linha do "Voltar" no topo da página). Desligado: "▶ Show". Ligado:
          play/pausa + o tom; a seta abre volume, detalhes e "Sair do Show". */}
      {showAvailable && (
        <div className="show-pill-wrap" style={{ top: showPillTop }}>
          {!showOn ? (
            <button type="button" className="show-pill show-pill-off" onClick={toggleShow}>
              <svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor">
                <path d="M8 5v14l11-7z" />
              </svg>
              Show
            </button>
          ) : (
            // Show ligado sem pad tocando: a pílula se estica pra esquerda e
            // vira uma barra flutuante com a instrução; com pad, encolhe.
            <div className={showExpanded ? 'show-pill show-pill-expanded' : 'show-pill'}>
              <button
                type="button"
                className="show-pill-pp"
                aria-label={showPlaying ? 'Pausar o pad' : 'Tocar o pad'}
                title={showPlaying ? 'Pausar o pad' : 'Tocar o pad'}
                onClick={handleShowPlayPause}
              >
                {showPlaying ? (
                  <svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor">
                    <rect x="6" y="5" width="4" height="14" rx="1" />
                    <rect x="14" y="5" width="4" height="14" rx="1" />
                  </svg>
                ) : (
                  <svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor">
                    <path d="M8 5v14l11-7z" />
                  </svg>
                )}
              </button>
              <span className="show-pill-key">{padState?.loading ? '…' : showKey || '♪'}</span>
              <button
                type="button"
                className="show-pill-hint"
                aria-live="polite"
                onClick={handleShowPlayPause}
              >
                {padState?.loading ? (
                  <b>Carregando o pad…</b>
                ) : padState?.error ? (
                  <b>{padState.error}</b>
                ) : showTargetInfo && !showTargetInfo.hasPad ? (
                  <>
                    <b>Esta música não tem pad</b>
                    <small>toque no ícone de pad dela pra escolher</small>
                  </>
                ) : showTargetInfo ? (
                  <>
                    <b>Tocar pad {showTargetInfo.key}</b>
                    <small>ou toque em outra música</small>
                  </>
                ) : (
                  <b>Toque numa música pra tocar o pad</b>
                )}
              </button>
              {showExpanded && getPadEngine().canPickOutput() && (
                <button
                  type="button"
                  className="show-pill-output"
                  aria-label="Saída de áudio (Bluetooth / AirPlay)"
                  title="Saída de áudio (Bluetooth / AirPlay)"
                  onClick={() => getPadEngine().pickOutput()}
                >
                  <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M5 17H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2h-1" />
                    <polygon points="12 15 17 21 7 21 12 15" />
                  </svg>
                </button>
              )}
              <button
                type="button"
                className={showVolumeOpen ? 'show-pill-more open' : 'show-pill-more'}
                aria-label="Volume e opções do Show"
                title="Volume e opções do Show"
                onClick={() => setShowVolumeOpen((v) => !v)}
              >
                <svg width="13" height="8" viewBox="4.8 7.8 14.4 8.4" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
                  <polyline points="6 9 12 15 18 9" />
                </svg>
              </button>
            </div>
          )}
          {showOn && showVolumeOpen && (
            <div className="show-panel">
              <label>
                <span>Base</span>
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.05}
                  value={padState?.volume.base ?? 0.8}
                  onChange={(e) => getPadEngine().setVolume('base', Number(e.target.value))}
                />
              </label>
              <label>
                <span>Complemento</span>
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.05}
                  value={padState?.volume.comp ?? 0.7}
                  onChange={(e) => getPadEngine().setVolume('comp', Number(e.target.value))}
                />
              </label>
              <p className="show-panel-detail">
                {padState?.error
                  ? padState.error
                  : padState?.base || padState?.comp
                    ? [padState.base?.label, padState.comp?.label].filter(Boolean).join(' · ')
                    : showSong
                      ? 'Música sem pad de base — toque no ícone de pad da música pra escolher.'
                      : openSetlist
                        ? 'Toque numa música pra tocar o pad dela.'
                        : 'Toque no play pra começar.'}
              </p>
              <button type="button" className="show-panel-exit" onClick={toggleShow}>
                Sair do Show
              </button>
            </div>
          )}
        </div>
      )}

      {padSheet && (
        <SongPadsSheet
          title={padSheet.title}
          text={padSheet.text}
          timbres={padTimbres}
          onClose={() => setPadSheet(null)}
          onSave={padSheet.onSave}
          onManage={() => {
            setPadSheet(null);
            switchMode('pads');
          }}
        />
      )}

      {renderRepeatReview()}

      <footer className="disclaimer">
        Uso pessoal/educacional. Letras e cifras pertencem aos respectivos autores e ao Cifra
        Club — respeite os direitos autorais ao compartilhar os arquivos gerados.
      </footer>
    </main>
  );
}
