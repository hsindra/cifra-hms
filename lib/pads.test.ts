import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  keyPitch,
  pickPadFile,
  sectionName,
  parseSongPads,
  sectionPad,
  setSongPads,
  songSections,
  findTimbre,
  transposeMark,
  type PadFile,
} from './pads.ts';

const file = (id: string, key: string): PadFile => ({
  id, key, url: null, name: id, size: 1, contentType: 'audio/mpeg', uploadedAt: 0,
});

test('keyPitch lê a tônica, inclusive menores e bemóis', () => {
  assert.equal(keyPitch('C'), 0);
  assert.equal(keyPitch('F#m'), 6);
  assert.equal(keyPitch('Bb'), 10);
  assert.equal(keyPitch('Am'), 9);
  assert.equal(keyPitch(''), null);
  assert.equal(keyPitch('X'), null);
});

test('pickPadFile prefere o arquivo do mesmo tom', () => {
  const r = pickPadFile([file('c', 'C'), file('e', 'E')], 'E');
  assert.equal(r?.file.id, 'e');
  assert.equal(r?.semitones, 0);
});

test('pickPadFile transpõe pelo caminho mais curto', () => {
  assert.deepEqual(pickPadFile([file('c', 'C')], 'D')?.semitones, 2);
  assert.deepEqual(pickPadFile([file('c', 'C')], 'Bb')?.semitones, -2);
  const r = pickPadFile([file('c', 'C'), file('fs', 'F#')], 'G');
  assert.equal(r?.file.id, 'fs');
  assert.equal(r?.semitones, 1);
  // Empate (3 acima ou 3 abaixo): prefere transpor pra baixo.
  const t = pickPadFile([file('fs', 'F#'), file('c', 'C')], 'A');
  assert.equal(t?.file.id, 'c');
  assert.equal(t?.semitones, -3);
});

test('pickPadFile sem tom toca o primeiro sem transpor', () => {
  assert.deepEqual(pickPadFile([file('c', 'C')], undefined), { file: file('c', 'C'), semitones: 0 });
  assert.equal(pickPadFile([], 'C'), null);
});

test('sectionName tira número e progressão', () => {
  assert.equal(sectionName('Verso 2'), 'Verso');
  assert.equal(sectionName('Intro - 1 | 4'), 'Intro');
  assert.equal(sectionName('Refrão'), 'Refrão');
});

test('parseSongPads / sectionPad', () => {
  const text = '{title: X}\n{pad: Warm leve}\n{pad_trecho: Refrão = Warm intenso}\n{Verso}\n[1]la';
  const pads = parseSongPads(text);
  assert.equal(pads.base, 'Warm leve');
  assert.equal(sectionPad(pads, 'Refrão 2'), 'Warm intenso');
  assert.equal(sectionPad(pads, 'refrao'), 'Warm intenso');
  assert.equal(sectionPad(pads, 'Verso'), null);
});

test('setSongPads substitui as diretivas e mantém o resto', () => {
  const text = '{title: X}\n{key: E}\n{pad: Velho}\n\n{Verso}\n[1]la';
  const out = setSongPads(text, { base: 'Novo', sections: [{ section: 'Refrão', pad: 'Intenso' }] });
  assert.equal(
    out,
    '{title: X}\n{key: E}\n{pad: Novo}\n{pad_trecho: Refrão = Intenso}\n\n{Verso}\n[1]la'
  );
  assert.equal(setSongPads(out, { base: null, sections: [] }), '{title: X}\n{key: E}\n\n{Verso}\n[1]la');
});

test('songSections lista os trechos sem repetir', () => {
  const text = '{title: X}\n{Intro}[ 1 | 4 ]\n{Verso}\n[1]a\n{Refrão}\n[4]b\n{Verso 2}\n[1]c\n{Refrão}\n[4]d';
  assert.deepEqual(songSections(text), ['Intro', 'Verso', 'Refrão']);
});

test('findTimbre ignora maiúsculas e acentos', () => {
  const t = { id: '1', name: 'Pad Ácido', files: [], createdAt: 0 };
  assert.equal(findTimbre([t], 'pad acido')?.id, '1');
  assert.equal(findTimbre([t], null), null);
});

test('transposeMark', () => {
  assert.equal(transposeMark(0), '');
  assert.equal(transposeMark(2), '↑2');
  assert.equal(transposeMark(-3), '↓3');
});
