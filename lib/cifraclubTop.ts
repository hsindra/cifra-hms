import * as cheerio from 'cheerio';

/** Leitura da lista "mais acessadas" do Cifra Club (Dashboard). Separado de
 * cifraclub.ts pra poder testar sem as dependências da importação. */

const BASE_URL = 'https://www.cifraclub.com.br';

export interface TopSong {
  rank: number;
  title: string;
  artist: string;
  url: string;
}

// Primeiro segmento de caminho que não é artista (páginas do próprio site).
const NON_ARTIST_PATHS = new Set([
  'mais-acessadas', 'estilos', 'novidades', 'blog', 'academy', 'aprenda', 'top', 'letras',
  'palco', 'contribuir', 'videoaulas', 'cursos', 'afinador', 'metronomo', 'dicionario',
  'artistas', 'musico', 'login', 'cadastro', 'busca', 'app', 'sobre', 'contato', 'termos',
  'privacidade', 'pro', 'listas', 'escola', 'acordes', 'campo-harmonico', 'radio',
]);

function songPath(href: string): string | null {
  const m = href.match(/^(?:https?:\/\/(?:www\.|m\.)?cifraclub\.com\.br)?(\/([a-z0-9-]+)\/([a-z0-9-]+)\/)(?:[#?].*)?$/i);
  if (!m || NON_ARTIST_PATHS.has(m[2].toLowerCase())) return null;
  return m[1].toLowerCase();
}

function prettySlug(slug: string): string {
  return slug.replace(/-/g, ' ').replace(/\b\p{L}/gu, (c) => c.toUpperCase());
}

/** Lista de "mais acessadas" a partir do HTML: links /artista/musica/ na
 * ordem da página, com título e artista dos elementos internos do link. */
export function parseTopSongsHtml(html: string): TopSong[] {
  const $ = cheerio.load(html);
  const out: TopSong[] = [];
  const seen = new Set<string>();
  // Preferência pela lista numerada (ol/li); se não houver, qualquer link.
  const anchors = $('ol li a[href]').length >= 5 ? $('ol li a[href]') : $('a[href]');
  anchors.each((_, el) => {
    const path = songPath($(el).attr('href') ?? '');
    if (!path || seen.has(path)) return;
    const parts = $(el)
      .find('strong, b, span, p, h2, h3')
      .map((__, c) => $(c).clone().children().remove().end().text().replace(/\s+/g, ' ').trim())
      .get()
      .filter((t) => t && !/^\d+º?$/.test(t));
    const [, artistSlug, songSlug] = path.split('/');
    const title = parts[0] || $(el).attr('title') || prettySlug(songSlug);
    const artist = parts[1] && parts[1] !== title ? parts[1] : prettySlug(artistSlug);
    seen.add(path);
    out.push({ rank: out.length + 1, title, artist, url: `${BASE_URL}${path}` });
  });
  return out;
}

/** O mesmo, a partir do markdown da raspagem do Serper:
 * "[Título Artista](https://www.cifraclub.com.br/artista/musica/)". */
export function parseTopSongsMarkdown(markdown: string): TopSong[] {
  const out: TopSong[] = [];
  const seen = new Set<string>();
  for (const m of markdown.matchAll(/\[([^\]]*)\]\((https?:\/\/[^)\s]+)\)/g)) {
    const path = songPath(m[2]);
    if (!path || seen.has(path)) continue;
    const [, artistSlug, songSlug] = path.split('/');
    const pieces = m[1]
      .split(/\*\*|\n|\\n|<br\s*\/?>/)
      .map((t) => t.replace(/^\s*\d+[º.]?\s+/, '').trim())
      .filter(Boolean);
    const artistGuess = prettySlug(artistSlug);
    let title = pieces[0] || prettySlug(songSlug);
    let artist = pieces[1] || artistGuess;
    // "Título Artista" num pedaço só: corta o artista do fim, se bater.
    if (pieces.length === 1 && title.toLowerCase().endsWith(artistGuess.toLowerCase())) {
      title = title.slice(0, -artistGuess.length).trim() || title;
      artist = artistGuess;
    }
    seen.add(path);
    out.push({ rank: out.length + 1, title, artist, url: `${BASE_URL}${path}` });
  }
  return out;
}

