import { randomUUID } from 'crypto';
import { Redis } from '@upstash/redis';
import type { ChordColor } from './chordColors';
import type { PadTimbre } from './pads';
import type { SetlistNote } from './setlistNote';

const INDEX_KEY = 'songs:index';

function songKey(id: string): string {
  return `song:${id}`;
}

let client: Redis | null = null;

function getClient(): Redis {
  if (client) return client;
  const url = process.env.KV_REST_API_URL;
  const token = process.env.KV_REST_API_TOKEN;
  if (!url || !token) {
    throw new Error(
      'Banco de dados não configurado: conecte um Vercel KV / Upstash Redis ao projeto (variáveis KV_REST_API_URL e KV_REST_API_TOKEN).'
    );
  }
  client = new Redis({ url, token });
  return client;
}

export interface SavedSong {
  id: string;
  title: string;
  artist: string;
  /** Tom de referência da música. Obrigatório: o `chordpro` é sempre salvo em
   * graus (Nashville Number System), e sem o tom não há como reconvertê-lo
   * para nenhum tom concreto na visualização. */
  key: string;
  /** Concrete key the user prefers to play this song in — independent of
   * `key` (the song's original key). Defaults to `key` in the UI when unset. */
  preferredKey?: string;
  capo?: string;
  sourceUrl?: string;
  chordpro: string;
  savedAt: number;
  /** Última vez que a música foi aberta na visualização — usado pra ordenar
   * "Minhas músicas" por acesso recente (ver touchSongAccess). Ausente numa
   * música nunca reaberta desde que esse campo existe. */
  lastAccessedAt?: number;
  /** Quantos dias diferentes a música foi aberta (no máximo 1 por dia, no
   * fuso de Brasília) — ranking "Mais abertas" do Dashboard. */
  openCount?: number;
  /** Dia (AAAA-MM-DD, Brasília) da última abertura contada em openCount. */
  lastOpenDay?: string;
}

export type SavedSongInput = Omit<SavedSong, 'id' | 'savedAt'> & { id?: string };

export async function saveSong(input: SavedSongInput): Promise<SavedSong> {
  const redis = getClient();
  const id = input.id ?? randomUUID();
  const existing = input.id ? await redis.get<SavedSong>(songKey(id)) : null;
  const savedAt = existing?.savedAt ?? Date.now();

  const song: SavedSong = {
    id,
    title: input.title,
    artist: input.artist,
    key: input.key,
    preferredKey: input.preferredKey,
    capo: input.capo,
    sourceUrl: input.sourceUrl,
    chordpro: input.chordpro,
    savedAt,
    lastAccessedAt: input.lastAccessedAt ?? existing?.lastAccessedAt,
    openCount: existing?.openCount ?? input.openCount,
    lastOpenDay: existing?.lastOpenDay ?? input.lastOpenDay,
  };

  await redis.set(songKey(id), song);
  await redis.zadd(INDEX_KEY, { score: savedAt, member: id });
  return song;
}

/** Marca a música como acessada agora — chamado toda vez que ela é aberta
 * na visualização, pra "Minhas músicas" poder ordenar por acesso recente
 * sem exigir um save completo (ver SavedSong.lastAccessedAt). */
export async function touchSongAccess(id: string): Promise<void> {
  const redis = getClient();
  const song = await redis.get<SavedSong>(songKey(id));
  if (!song) return;
  song.lastAccessedAt = Date.now();
  // Conta no máximo 1 abertura por dia: no mesmo dia é a mesma sessão de
  // trabalho na música.
  const today = brazilDay(song.lastAccessedAt);
  if (song.lastOpenDay !== today) {
    song.openCount = (song.openCount ?? 0) + 1;
    song.lastOpenDay = today;
  }
  await redis.set(songKey(id), song);
}

/** Data AAAA-MM-DD no fuso de Brasília. */
export function brazilDay(ms: number): string {
  return new Date(ms).toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
}

/** Cache simples (JSON) com validade, pra dados de fora (ex: mais acessadas
 * do Cifra Club) — evita gastar a raspagem a cada abertura do Dashboard. */
export async function getCached<T>(key: string): Promise<T | null> {
  return getClient().get<T>(`cache:${key}`);
}

export async function setCached<T>(key: string, value: T, seconds: number): Promise<void> {
  await getClient().set(`cache:${key}`, value, { ex: seconds });
}

export async function listSongs(): Promise<SavedSong[]> {
  const redis = getClient();
  const ids = await redis.zrange<string[]>(INDEX_KEY, 0, -1, { rev: true });
  if (!ids || ids.length === 0) return [];
  const songs = await Promise.all(ids.map((id) => redis.get<SavedSong>(songKey(id))));
  return songs.filter((s): s is SavedSong => s !== null);
}

export async function getSong(id: string): Promise<SavedSong | null> {
  const redis = getClient();
  return redis.get<SavedSong>(songKey(id));
}

export async function deleteSong(id: string): Promise<void> {
  const redis = getClient();
  await redis.del(songKey(id));
  await redis.zrem(INDEX_KEY, id);
}

const SETLIST_INDEX_KEY = 'setlists:index';

function setlistKey(id: string): string {
  return `setlist:${id}`;
}

export interface SetlistItem {
  /** Vazio quando o item é uma nota (ver `note`). */
  songId: string;
  /** Tom em que essa música toca nesse setlist específico — independente
   * do `preferredKey` da música em "Minhas músicas". Pré-preenchido a
   * partir dele ao adicionar (ver app/page.tsx), editável depois. */
  preferredKey: string;
  /** Item que é uma nota entre as músicas (sem música). */
  note?: SetlistNote;
}

export interface Setlist {
  id: string;
  name: string;
  /** Ordem de exibição = ordem do array. */
  items: SetlistItem[];
  createdAt: number;
}

export type SetlistInput = Omit<Setlist, 'id' | 'createdAt'> & { id?: string };

export async function saveSetlist(input: SetlistInput): Promise<Setlist> {
  const redis = getClient();
  const id = input.id ?? randomUUID();
  const existing = input.id ? await redis.get<Setlist>(setlistKey(id)) : null;
  const createdAt = existing?.createdAt ?? Date.now();

  const setlist: Setlist = {
    id,
    name: input.name,
    items: input.items,
    createdAt,
  };

  await redis.set(setlistKey(id), setlist);
  await redis.zadd(SETLIST_INDEX_KEY, { score: createdAt, member: id });
  return setlist;
}

export async function listSetlists(): Promise<Setlist[]> {
  const redis = getClient();
  const ids = await redis.zrange<string[]>(SETLIST_INDEX_KEY, 0, -1, { rev: true });
  if (!ids || ids.length === 0) return [];
  const setlists = await Promise.all(ids.map((id) => redis.get<Setlist>(setlistKey(id))));
  return setlists.filter((c): c is Setlist => c !== null);
}

export async function getSetlist(id: string): Promise<Setlist | null> {
  const redis = getClient();
  return redis.get<Setlist>(setlistKey(id));
}

export async function deleteSetlist(id: string): Promise<void> {
  const redis = getClient();
  await redis.del(setlistKey(id));
  await redis.zrem(SETLIST_INDEX_KEY, id);
}

/** Opções de apresentação de um setlist compartilhado, gravadas no momento
 * em que o link é criado/atualizado: o geral e o que cada música sobrepõe
 * (por songId, pra sobreviver a reordenações). */
export interface SetlistShareView {
  grau: boolean;
  hideComments: boolean;
  percent: boolean;
  songGrau: Record<string, boolean>;
  songHideComments: Record<string, boolean>;
  songPercent: Record<string, boolean>;
}

/** Link público de visualização de um setlist (/p/<token>). O setlist em si
 * é lido ao vivo — só as opções de apresentação ficam gravadas aqui. */
export interface SetlistShare {
  token: string;
  setlistId: string;
  view: SetlistShareView;
  updatedAt: number;
}

function shareKey(token: string): string {
  return `share:${token}`;
}

function setlistShareKey(setlistId: string): string {
  return `setlist-share:${setlistId}`;
}

/** Cria o link do setlist (ou reaproveita o que já existe) e grava as
 * opções de apresentação atuais. */
export async function upsertSetlistShare(
  setlistId: string,
  view: SetlistShareView
): Promise<SetlistShare> {
  const redis = getClient();
  const existingToken = await redis.get<string>(setlistShareKey(setlistId));
  // Sem hífens e com 128 bits aleatórios — inviável de adivinhar.
  const token = existingToken ?? randomUUID().replace(/-/g, '');
  const share: SetlistShare = { token, setlistId, view, updatedAt: Date.now() };
  await redis.set(shareKey(token), share);
  if (!existingToken) await redis.set(setlistShareKey(setlistId), token);
  return share;
}

export async function getSetlistShare(token: string): Promise<SetlistShare | null> {
  if (!/^[0-9a-f]{32}$/.test(token)) return null;
  const redis = getClient();
  return redis.get<SetlistShare>(shareKey(token));
}

const SETTINGS_KEY = 'settings';

/** General, app-wide import preferences — not tied to any one song, so
 * there's a single record instead of an indexed list (see SavedSong). */
export interface Settings {
  convertMinorToRelativeMajor: boolean;
  stripTablature: boolean;
  /** Tamanho da fonte do texto da música (letra), em rem — ajustável no
   * menu Configurações, aplicado via a custom property --lyric-font-size. */
  lyricFontSize: number;
  /** Tamanho da fonte da cifra (acordes), em rem — mesmo mecanismo, via
   * --chord-font-size. */
  chordFontSize: number;
  /** Tamanho da fonte das tags de seção ({Refrão}, {Ponte}, etc.), em rem —
   * mesmo mecanismo, via --tag-font-size. Separado do tamanho da letra
   * desde que as tags ganharam o próprio ajuste no menu Configurações. */
  tagFontSize: number;
  /** Cor dos acordes na apresentação — escolhida no menu Configurações,
   * aplicada via a custom property --chord-color (ver CHORD_COLORS). */
  chordColor: ChordColor;
  /** Quão branca é a letra da música no tema escuro, de 0.6 (cinza claro) a
   * 1 (branco puro) — luminosidade aplicada via --lyric-lightness. */
  lyricWhite: number;
  /** Tamanho do topo das músicas e do setlist: compacto (padrão) ou o
   * tamanho padrão de antes — classe .header-standard no <html>. */
  headerSize: 'compact' | 'standard';
}

export const DEFAULT_SETTINGS: Settings = {
  convertMinorToRelativeMajor: true,
  stripTablature: false,
  lyricFontSize: 0.9,
  chordFontSize: 1,
  tagFontSize: 0.9,
  chordColor: 'red',
  lyricWhite: 0.91,
  headerSize: 'compact',
};

export async function getSettings(): Promise<Settings> {
  const redis = getClient();
  const saved = await redis.get<Partial<Settings>>(SETTINGS_KEY);
  return { ...DEFAULT_SETTINGS, ...saved };
}

export async function saveSettings(settings: Settings): Promise<Settings> {
  const redis = getClient();
  await redis.set(SETTINGS_KEY, settings);
  return settings;
}

// ---- Pads do modo Show ----------------------------------------------------
// Lista pequena (alguns timbres, até 12 arquivos cada): guardada inteira numa
// chave só. Os áudios em si ficam no Vercel Blob (PadFile.url).
const PADS_KEY = 'pads';

export async function listPads(): Promise<PadTimbre[]> {
  return (await getClient().get<PadTimbre[]>(PADS_KEY)) ?? [];
}

export async function savePads(pads: PadTimbre[]): Promise<void> {
  await getClient().set(PADS_KEY, pads);
}

export function newPadId(): string {
  return randomUUID();
}
