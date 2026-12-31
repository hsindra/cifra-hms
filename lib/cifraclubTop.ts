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
  'explorar', 'video', 'videos', 'aulas', 'playlists', 'noticias',
]);

function songPath(href: string): string | null {
  const m = href.match(/^(?:https?:\/\/(?:www\.|m\.)?cifraclub\.com\.br)?(\/([a-z0-9-]+)\/([a-z0-9-]+)\/)(?:[#?].*)?$/i);
  if (!m || NON_ARTIST_PATHS.has(m[2].toLowerCase())) return null;
  return m[1].toLowerCase();
}

function fold(t: string): string {
  return t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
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
    const linkText = $(el).text().replace(/\s+/g, ' ').trim();
    if (!parts.length && linkText && !titleFrom(linkText)) return;
    const title =
      (parts[0] && titleFrom(parts[0])) ||
      titleFrom($(el).attr('title') ?? '') ||
      titleFrom($(el).find('img').attr('alt') ?? '') ||
      prettySlug(songSlug);
    const artist = parts[1] && parts[1] !== title ? parts[1] : prettySlug(artistSlug);
    seen.add(path);
    out.push({ rank: out.length + 1, title, artist, url: `${BASE_URL}${path}` });
  });
  return out;
}

/** Decodifica entidades HTML ("m&#xFA;sica", "&quot;"). */
function decodeEntities(t: string): string {
  return t
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&quot;/g, '"')
    .replace(/&apos;|&#39;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ');
}

/** Texto de link que não é título de música (videoaula, "ver mais"...). */
const NOT_TITLE = /^(aprenda a tocar|ver mais|explorar|ver todas|mais acessadas|videoaula|assista)/i;

/** Título a partir do texto de um link: tira a marcação, decodifica e
 * aproveita o texto alternativo da capa ('Capa da música "X"'). */
function titleFrom(raw: string): string | null {
  let t = decodeEntities(raw)
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\*\*|__|`/g, '')
    .replace(/\s+/g, ' ')
    .replace(/^\s*\d+[º.]?\s+/, '')
    .trim();
  const capa = t.match(/^capa d[aoe]s? (?:m[uú]sica|cifra|[aá]lbum)\s*["“]?([^"”]+)["”]?/i);
  if (capa) t = capa[1].trim();
  if (!t || NOT_TITLE.test(t)) return null;
  return t;
}

/** O mesmo, a partir do markdown da raspagem do Serper: links
 * "[texto](https://www.cifraclub.com.br/artista/musica/)" — cada música
 * pode ter vários (capa, título); fica o melhor texto de cada uma. */
export function parseTopSongsMarkdown(markdown: string): TopSong[] {
  const order: string[] = [];
  const texts = new Map<string, string[]>();
  // Link com imagem dentro ("[![alt](img)](url)") ou link comum.
  const LINK = /\[((?:!\[[^\]]*\]\([^)]*\)|[^\]])*)\]\((https?:\/\/[^)\s]+)\)/g;
  for (const m of markdown.matchAll(LINK)) {
    const path = songPath(m[2]);
    if (!path) continue;
    if (!texts.has(path)) {
      texts.set(path, []);
      order.push(path);
    }
    texts.get(path)!.push(m[1]);
  }
  const out: TopSong[] = [];
  for (const path of order) {
    const cands = texts.get(path)!;
    const titles = cands.map(titleFrom).filter((t): t is string => !!t);
    // Só videoaula/"ver mais" apontando pra música: não é item da lista.
    if (!titles.length) continue;
    const [, artistSlug, songSlug] = path.split('/');
    const artistGuess = prettySlug(artistSlug);
    // Prefere um texto que não seja a capa (costuma vir com o artista).
    let title = titles.find((t) => !/^capa/i.test(t)) ?? titles[0];
    let artist = artistGuess;
    // "Título Artista" / "Título - Artista": separa o artista do fim (sem
    // olhar acento — o endereço não tem) e usa o nome escrito, com acento.
    const plainTitle = fold(title);
    const plainArtist = fold(artistGuess);
    if (plainTitle.endsWith(' ' + plainArtist) && title.length === plainTitle.length) {
      artist = title.slice(title.length - artistGuess.length).trim();
      title = title.slice(0, title.length - artistGuess.length).replace(/\s+[-–]\s*$/, '').trim();
    }
    if (!title) title = prettySlug(songSlug);
    out.push({ rank: out.length + 1, title, artist, url: `${BASE_URL}${path}` });
  }
  return out;
}
