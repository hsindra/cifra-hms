import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseTopSongsHtml, parseTopSongsMarkdown } from './cifraclubTop.ts';

test('parseTopSongsHtml: lista numerada com título e artista', () => {
  const html = `<html><body>
    <nav><a href="/estilos/gospelreligioso/">Gospel</a><a href="/mais-acessadas/">Top</a></nav>
    <ol class="top">
      ${['Bondade de Deus|isaias-saad|bondade-de-deus|Isaías Saad', 'Ninguém Explica Deus|preto-no-branco|ninguem-explica-deus|Preto no Branco', 'Lugar Secreto|gabriela-rocha|lugar-secreto|Gabriela Rocha', 'Raridade|anderson-freire|raridade|Anderson Freire', 'Aos Pés da Cruz|kemuel|aos-pes-da-cruz|Kemuel']
        .map((r, i) => {
          const [t, a, s, n] = r.split('|');
          return `<li><a href="/${a}/${s}/"><span class="top-count">${i + 1}</span><strong>${t}</strong><strong>${n}</strong></a></li>`;
        })
        .join('')}
    </ol></body></html>`;
  const songs = parseTopSongsHtml(html);
  assert.equal(songs.length, 5);
  assert.deepEqual(songs[0], {
    rank: 1,
    title: 'Bondade de Deus',
    artist: 'Isaías Saad',
    url: 'https://www.cifraclub.com.br/isaias-saad/bondade-de-deus/',
  });
  assert.equal(songs[4].title, 'Aos Pés da Cruz');
});

test('parseTopSongsMarkdown: links do markdown, sem páginas do site', () => {
  const md = [
    '[Gospel](https://www.cifraclub.com.br/estilos/gospelreligioso/)',
    '1. [**Bondade de Deus** Isaías Saad](https://www.cifraclub.com.br/isaias-saad/bondade-de-deus/)',
    '2. [Lugar Secreto Gabriela Rocha](https://www.cifraclub.com.br/gabriela-rocha/lugar-secreto/)',
  ].join('\n');
  const songs = parseTopSongsMarkdown(md);
  assert.equal(songs.length, 2);
  assert.equal(songs[0].title, 'Bondade de Deus');
  assert.equal(songs[0].artist, 'Isaías Saad');
  assert.equal(songs[1].title, 'Lugar Secreto');
  assert.equal(songs[1].artist, 'Gabriela Rocha');
});

test('parseTopSongsMarkdown: capa, videoaula e "ver mais" (raspagem do Serper)', () => {
  const md = [
    '[Aprenda a tocar &quot;Pai Nosso&quot;](https://www.cifraclub.com.br/fernandinho/pai-nosso/)',
    '[Ver mais Explorar](https://www.cifraclub.com.br/explorar/videoaulas/)',
    '[![Capa da m&#xFA;sica &quot;Bondade de Deus&quot;](https://img.x/a.jpg)](https://www.cifraclub.com.br/isaias-saad/bondade-de-deus/)',
    '[Bondade de Deus](https://www.cifraclub.com.br/isaias-saad/bondade-de-deus/)',
    '[Capa da m&#xFA;sica &quot;Lugar Secreto&quot;](https://www.cifraclub.com.br/gabriela-rocha/lugar-secreto/)',
  ].join('\n');
  const songs = parseTopSongsMarkdown(md);
  assert.deepEqual(
    songs.map((s) => `${s.rank} ${s.title} / ${s.artist}`),
    ['1 Bondade de Deus / Isaias Saad', '2 Lugar Secreto / Gabriela Rocha']
  );
});
