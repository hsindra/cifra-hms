// Leitura da playlist do Spotify pelo "embed" público
// (open.spotify.com/embed/playlist/<id>): a página traz a lista de faixas num
// JSON (<script id="__NEXT_DATA__">), sem login nem chave de API. A Web API
// oficial não lê mais playlists editoriais pra apps novos.

export interface SpotifyTrack {
  rank: number;
  title: string;
  artist: string;
  url: string;
}

/** Id da playlist a partir do link (open.spotify.com/playlist/<id>,
 * spotify:playlist:<id>) ou do próprio id. */
export function spotifyPlaylistId(input: string): string | null {
  const s = input.trim();
  const m =
    s.match(/playlist[/:]([A-Za-z0-9]{22})/) || s.match(/^([A-Za-z0-9]{22})$/);
  return m ? m[1] : null;
}

function trackUrl(uri: unknown, id: unknown): string {
  if (typeof uri === 'string') {
    const m = uri.match(/^spotify:track:([A-Za-z0-9]+)$/);
    if (m) return `https://open.spotify.com/track/${m[1]}`;
  }
  if (typeof id === 'string' && id) return `https://open.spotify.com/track/${id}`;
  return '';
}

function artistsOf(t: Record<string, unknown>): string {
  if (typeof t.subtitle === 'string') return t.subtitle;
  const arr = (t.artists ?? (t.album as Record<string, unknown> | undefined)?.artists) as unknown;
  if (Array.isArray(arr)) {
    return arr
      .map((a) => (a && typeof a === 'object' ? (a as Record<string, unknown>).name : a))
      .filter((n): n is string => typeof n === 'string')
      .join(', ');
  }
  return '';
}

/** Procura no JSON a maior lista de objetos com cara de faixa (título +
 * artista) — "trackList" no embed atual; aceita variações do formato. */
function findTrackArray(node: unknown, depth = 0): Record<string, unknown>[] {
  if (!node || typeof node !== 'object' || depth > 12) return [];
  let best: Record<string, unknown>[] = [];
  if (Array.isArray(node)) {
    const tracks = node.filter(
      (x): x is Record<string, unknown> =>
        !!x &&
        typeof x === 'object' &&
        (typeof (x as Record<string, unknown>).title === 'string' ||
          typeof (x as Record<string, unknown>).name === 'string') &&
        artistsOf(x as Record<string, unknown>) !== ''
    );
    if (tracks.length >= 3 && tracks.length >= node.length / 2) best = tracks;
  }
  for (const v of Object.values(node as Record<string, unknown>)) {
    const inner = findTrackArray(v, depth + 1);
    if (inner.length > best.length) best = inner;
  }
  return best;
}

/** Nome da playlist e faixas, na ordem da playlist. */
export function parseSpotifyEmbed(html: string): { name: string; tracks: SpotifyTrack[] } {
  const m = html.match(/<script[^>]*id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/);
  if (!m) return { name: '', tracks: [] };
  let data: unknown;
  try {
    data = JSON.parse(m[1]);
  } catch {
    return { name: '', tracks: [] };
  }
  const entity = (data as { props?: { pageProps?: { state?: { data?: { entity?: Record<string, unknown> } } } } })
    ?.props?.pageProps?.state?.data?.entity;
  const name = typeof entity?.name === 'string' ? entity.name : typeof entity?.title === 'string' ? entity.title : '';
  const raw = findTrackArray(entity ?? data);
  const tracks = raw
    .map((t, i) => ({
      rank: i + 1,
      title: String(t.title ?? t.name ?? '').trim(),
      artist: artistsOf(t).trim(),
      url: trackUrl(t.uri, t.id),
    }))
    .filter((t) => t.title);
  return { name, tracks };
}
