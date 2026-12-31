import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseSpotifyEmbed, spotifyPlaylistId } from './spotifyTop.ts';

test('spotifyPlaylistId: link, uri e id', () => {
  assert.equal(spotifyPlaylistId('https://open.spotify.com/playlist/37i9dQZF1DX6t9VrbQiaMy?si=abc'), '37i9dQZF1DX6t9VrbQiaMy');
  assert.equal(spotifyPlaylistId('spotify:playlist:37i9dQZF1DX6t9VrbQiaMy'), '37i9dQZF1DX6t9VrbQiaMy');
  assert.equal(spotifyPlaylistId('37i9dQZF1DX6t9VrbQiaMy'), '37i9dQZF1DX6t9VrbQiaMy');
  assert.equal(spotifyPlaylistId('https://open.spotify.com/track/abc'), null);
});

test('parseSpotifyEmbed: trackList do __NEXT_DATA__', () => {
  const data = {
    props: {
      pageProps: {
        state: {
          data: {
            entity: {
              name: 'Top Gospel',
              trackList: [
                { uri: 'spotify:track:AAA', title: 'Bondade de Deus', subtitle: 'Isaías Saad' },
                { uri: 'spotify:track:BBB', title: 'Lugar Secreto', subtitle: 'Gabriela Rocha' },
                { uri: 'spotify:track:CCC', title: 'Raridade', subtitle: 'Anderson Freire' },
              ],
            },
          },
        },
      },
    },
  };
  const html = `<html><script id="__NEXT_DATA__" type="application/json">${JSON.stringify(data)}</script></html>`;
  const r = parseSpotifyEmbed(html);
  assert.equal(r.name, 'Top Gospel');
  assert.deepEqual(r.tracks[1], { rank: 2, title: 'Lugar Secreto', artist: 'Gabriela Rocha', url: 'https://open.spotify.com/track/BBB' });
  assert.equal(r.tracks.length, 3);
});

test('parseSpotifyEmbed: formato com name + artists[]', () => {
  const data = { props: { pageProps: { state: { data: { entity: { title: 'X', items: [1, 2, 3].map((n) => ({ id: 'T' + n, name: 'Faixa ' + n, artists: [{ name: 'A' }, { name: 'B' }] })) } } } } } };
  const r = parseSpotifyEmbed(`<script id="__NEXT_DATA__">${JSON.stringify(data)}</script>`);
  assert.equal(r.tracks[2].artist, 'A, B');
  assert.equal(r.tracks[0].url, 'https://open.spotify.com/track/T1');
});
