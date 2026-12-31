import { NextRequest, NextResponse } from 'next/server';
import { fetchViaScraperApi } from '@/lib/cifraclub';
import { parseSpotifyEmbed, spotifyPlaylistId, type SpotifyTrack } from '@/lib/spotifyTop';
import { brazilDay, getCached, setCached } from '@/lib/store';

export const dynamic = 'force-dynamic';

// Playlist escolhida (link colado no card): guardada "pra sempre".
const PLAYLIST_KEY = 'spotify-top-playlist';
const PLAYLIST_SECONDS = 10 * 365 * 24 * 60 * 60;
// Lista lida: vale só no mesmo dia (Brasília), como a do Cifra Club.
const LIST_SECONDS = 2 * 24 * 60 * 60;

interface Cached {
  playlistId: string;
  name: string;
  tracks: SpotifyTrack[];
  fetchedAt: number;
  day: string;
}

const listKey = (id: string) => `spotify-top:${id}`;

async function currentPlaylistId(): Promise<string | null> {
  const saved = await getCached<string>(PLAYLIST_KEY).catch(() => null);
  return saved || spotifyPlaylistId(process.env.SPOTIFY_TOP_PLAYLIST ?? '') || null;
}

/** Lê o embed público da playlist: direto e, se falhar, pelo ScraperAPI. */
async function fetchPlaylist(id: string): Promise<{ name: string; tracks: SpotifyTrack[]; tried: string[] }> {
  const url = `https://open.spotify.com/embed/playlist/${id}`;
  const tried: string[] = [];
  try {
    const res = await fetch(url, {
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36',
        'Accept-Language': 'pt-BR,pt;q=0.9',
      },
      signal: AbortSignal.timeout(15_000),
      cache: 'no-store',
    });
    if (res.ok) {
      const parsed = parseSpotifyEmbed(await res.text());
      if (parsed.tracks.length) return { ...parsed, tried };
      tried.push('direto: sem faixas na página');
    } else tried.push(`direto: HTTP ${res.status}`);
  } catch {
    tried.push('direto: erro de rede');
  }
  const proxy = await fetchViaScraperApi(url);
  if (proxy.ok && proxy.html) {
    const parsed = parseSpotifyEmbed(proxy.html);
    if (parsed.tracks.length) return { ...parsed, tried };
    tried.push('scraperapi: sem faixas na página');
  } else tried.push(`scraperapi: ${proxy.error || `HTTP ${proxy.status}`}`);
  return { name: '', tracks: [], tried };
}

async function load(id: string, refresh: boolean): Promise<NextResponse> {
  if (!refresh) {
    const cached = await getCached<Cached>(listKey(id)).catch(() => null);
    if (cached?.tracks?.length && cached.day === brazilDay(Date.now())) {
      return NextResponse.json({ ...cached, cached: true });
    }
  }
  const { name, tracks, tried } = await fetchPlaylist(id);
  if (!tracks.length) {
    return NextResponse.json(
      { error: 'Não consegui ler a playlist do Spotify agora.', playlistId: id, tried },
      { status: 502 }
    );
  }
  const value: Cached = { playlistId: id, name, tracks: tracks.slice(0, 50), fetchedAt: Date.now(), day: brazilDay(Date.now()) };
  await setCached(listKey(id), value, LIST_SECONDS).catch(() => null);
  return NextResponse.json(value);
}

// Top da playlist do Spotify pro Dashboard (1 leitura por dia).
export async function GET(req: NextRequest) {
  try {
    const id = await currentPlaylistId();
    if (!id) return NextResponse.json({ needsPlaylist: true });
    return await load(id, req.nextUrl.searchParams.get('refresh') === '1');
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : 'Erro no Spotify.' }, { status: 500 });
  }
}

// Escolhe a playlist (link colado no card): lê já e, se der certo, guarda.
export async function POST(req: NextRequest) {
  try {
    const body = await req.json().catch(() => ({}));
    const id = spotifyPlaylistId(String(body?.url ?? ''));
    if (!id) {
      return NextResponse.json({ error: 'Link de playlist do Spotify inválido.' }, { status: 400 });
    }
    const res = await load(id, true);
    if (res.ok) await setCached(PLAYLIST_KEY, id, PLAYLIST_SECONDS);
    return res;
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : 'Erro no Spotify.' }, { status: 500 });
  }
}
