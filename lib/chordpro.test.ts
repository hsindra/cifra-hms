import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  chordsOverLyricsToChordPro,
  removeBlankLines,
  findRepeatedBlocks,
  removeRepeatedBlocks,
  timeAndArtist,
  buildChordPro,
  parseChordProHeader,
  parseChordProBody,
  removeTablature,
  ANNOTATION_NEWLINE,
} from './chordpro.ts';

const sample = `(Intro) E  B  C#m  A

E                B
Tempo perdido, ninguém quer
C#m                    A
saber, mas nós vamos viver

E  B  C#m  A
`;

test('merges chord line into the lyric line at the right column', () => {
  const out = chordsOverLyricsToChordPro(sample);
  assert.match(out, /\[E\]Tempo perdido, ni\[B\]nguém quer/);
  assert.match(out, /\[C#m\]saber, mas nós vamos vi\[A\]ver/);
});

test('renders an instrumental-only chord line as bracketed chords', () => {
  const out = chordsOverLyricsToChordPro(sample);
  assert.match(out, /\[E\] {3}\[B\] {3}\[C#m\] {3}\[A\]/);
});

test('strips Tom/Capotraste metadata lines from the body', () => {
  const withMeta = `Tom: Bm\nCapotraste na 2ª casa\n\nBm\nOla mundo\n`;
  const out = chordsOverLyricsToChordPro(withMeta);
  assert.doesNotMatch(out, /Tom:/);
  assert.doesNotMatch(out, /Capotraste/);
});

test('buildChordPro adds header directives', () => {
  const out = buildChordPro(
    { title: 'Tempo Perdido', artist: 'Legião Urbana', key: 'Bm', capo: '2' },
    sample
  );
  assert.match(out, /\{title: Tempo Perdido\}/);
  assert.match(out, /\{artist: Legião Urbana\}/);
  assert.match(out, /\{key: Bm\}/);
  assert.match(out, /\{capo: 2\}/);
});

test('parseChordProHeader reads directives wherever they are', () => {
  const doc = buildChordPro(
    { title: 'Tempo Perdido', artist: 'Legião Urbana', key: 'Bm', capo: '2' },
    sample
  );
  const header = parseChordProHeader(doc);
  assert.equal(header.title, 'Tempo Perdido');
  assert.equal(header.artist, 'Legião Urbana');
  assert.equal(header.key, 'Bm');
  assert.equal(header.capo, '2');
});

test('buildChordPro/parseChordProHeader round-trip originalMinorKey', () => {
  const doc = buildChordPro(
    { title: 'Deus da Minha Vida', artist: 'Anônimo', key: 'F', originalMinorKey: 'Dm' },
    sample
  );
  assert.match(doc, /\{originalkey: Dm\}/);
  const header = parseChordProHeader(doc);
  assert.equal(header.key, 'F');
  assert.equal(header.originalMinorKey, 'Dm');
});

test('parseChordProHeader leaves originalMinorKey undefined when absent', () => {
  const doc = buildChordPro({ title: 'X', artist: 'Y', key: 'C' }, sample);
  assert.equal(parseChordProHeader(doc).originalMinorKey, undefined);
});

test('parseChordProBody splits chord/lyric chunks and passes through plain lines', () => {
  const body = parseChordProBody('[E]Tempo perdido, ni[B]nguém quer\n\nlinha sem acorde');
  assert.equal(body.length, 3);
  assert.deepEqual(body[0], {
    type: 'chords',
    chunks: [
      { kind: 'chord', chord: 'E', lyric: 'Tempo perdido, ni' },
      { kind: 'chord', chord: 'B', lyric: 'nguém quer' },
    ],
  });
  assert.deepEqual(body[1], { type: 'blank' });
  assert.deepEqual(body[2], { type: 'text', text: 'linha sem acorde' });
});

test('parseChordProBody handles a chord with no following lyric', () => {
  const body = parseChordProBody('[E] [B] [C#m] [A]');
  assert.deepEqual(body[0], {
    type: 'chords',
    chunks: [
      { kind: 'chord', chord: 'E', lyric: ' ' },
      { kind: 'chord', chord: 'B', lyric: ' ' },
      { kind: 'chord', chord: 'C#m', lyric: ' ' },
      { kind: 'chord', chord: 'A', lyric: '' },
    ],
  });
});

test('parseChordProBody keeps a {tag} inline without forcing a line break', () => {
  const body = parseChordProBody('{Intro} [1] [%]\n[1] [%] {Verso 1}\n{Refrão}');
  assert.deepEqual(body[0], {
    type: 'chords',
    chunks: [
      { kind: 'tag', label: 'Intro' },
      { kind: 'chord', chord: null, lyric: ' ' },
      { kind: 'chord', chord: '1', lyric: ' ' },
      { kind: 'chord', chord: '%', lyric: '' },
    ],
  });
  assert.deepEqual(body[1], {
    type: 'chords',
    chunks: [
      { kind: 'chord', chord: '1', lyric: ' ' },
      { kind: 'chord', chord: '%', lyric: ' ' },
      { kind: 'tag', label: 'Verso 1' },
    ],
  });
  assert.deepEqual(body[2], {
    type: 'chords',
    chunks: [{ kind: 'tag', label: 'Refrão' }],
  });
});

test('parseChordProBody joins a lone {tag} line with the chord-only line right after it', () => {
  const body = parseChordProBody('{Verso 1}\n[1] [%] [4] [%]');
  assert.equal(body.length, 1);
  assert.deepEqual(body[0], {
    type: 'chords',
    chunks: [
      { kind: 'tag', label: 'Verso 1' },
      { kind: 'chord', chord: null, lyric: ' ' },
      { kind: 'chord', chord: '1', lyric: ' ' },
      { kind: 'chord', chord: '%', lyric: ' ' },
      { kind: 'chord', chord: '4', lyric: ' ' },
      { kind: 'chord', chord: '%', lyric: '' },
    ],
  });
});

test('parseChordProBody joins a chord-only line with the {tag} line right after it', () => {
  // A real Cifra Club export puts the chord progression before the section
  // label, the reverse of the case above — must merge either way round.
  const body = parseChordProBody('[1] [%] [4] [%]\n{Verso 1}');
  assert.equal(body.length, 1);
  assert.deepEqual(body[0], {
    type: 'chords',
    chunks: [
      { kind: 'chord', chord: '1', lyric: ' ' },
      { kind: 'chord', chord: '%', lyric: ' ' },
      { kind: 'chord', chord: '4', lyric: ' ' },
      { kind: 'chord', chord: '%', lyric: '' },
      { kind: 'chord', chord: null, lyric: ' ' },
      { kind: 'tag', label: 'Verso 1' },
    ],
  });
});

test('parseChordProBody leaves a {tag} line alone when the next line has lyrics', () => {
  const body = parseChordProBody('{Verso 1}\n[E]Tempo perdido');
  assert.equal(body.length, 2);
  assert.deepEqual(body[0], { type: 'chords', chunks: [{ kind: 'tag', label: 'Verso 1' }] });
});

test('parseChordProBody leaves a {tag} line alone when a blank line separates it from chords', () => {
  const body = parseChordProBody('{Verso 1}\n\n[1] [%]');
  assert.equal(body.length, 3);
  assert.deepEqual(body[0], { type: 'chords', chunks: [{ kind: 'tag', label: 'Verso 1' }] });
});

test('parseChordProBody keeps a multi-line <...> annotation on one logical line', () => {
  const body = parseChordProBody('<Tom: B capô 4 casa\nposição G>\n[1]Letra');
  assert.equal(body.length, 2);
  assert.deepEqual(body[0], {
    type: 'text',
    text: `<Tom: B capô 4 casa${ANNOTATION_NEWLINE}posição G>`,
  });
});

test('parseChordProBody folds a {tag}[progression] bracket into the tag label', () => {
  const body = parseChordProBody('{Refrão}[ 4 | 2m | 1 | 6m ]');
  assert.deepEqual(body[0], {
    type: 'chords',
    chunks: [{ kind: 'tag', label: 'Refrão - 4 | 2m | 1 | 6m' }],
  });
});

test('parseChordProBody folds a {tag} [progression] bracket (with a space) too', () => {
  const body = parseChordProBody('{Ponte} [ 47M | 54 | 6m7 | 3m7 ]');
  assert.deepEqual(body[0], {
    type: 'chords',
    chunks: [{ kind: 'tag', label: 'Ponte - 47M | 54 | 6m7 | 3m7' }],
  });
});

test('parseChordProBody folds a {tag} [progression] bracket separated by a non-breaking space', () => {
  const nbsp = String.fromCharCode(0x00a0);
  const body = parseChordProBody(`{Pré-Refrão}${nbsp}[ 2m | 1/3 | 49 | % ]`);
  assert.deepEqual(body[0], {
    type: 'chords',
    chunks: [{ kind: 'tag', label: 'Pré-Refrão - 2m | 1/3 | 49 | %' }],
  });
});

test('parseChordProBody leaves a spaced {tag} [chord] [chord] progression alone', () => {
  const body = parseChordProBody('{Intro} [1] [%]');
  assert.deepEqual(body[0], {
    type: 'chords',
    chunks: [
      { kind: 'tag', label: 'Intro' },
      { kind: 'chord', chord: null, lyric: ' ' },
      { kind: 'chord', chord: '1', lyric: ' ' },
      { kind: 'chord', chord: '%', lyric: '' },
    ],
  });
});

test('removeTablature strips an ASCII guitar-tab block', () => {
  const withTab = `Intro:
e|-----------------------------|
B|-----------------------------|
G|--------------2--------------|
D|----0---------2-----0--------|
A|----2---------0-----2--------|
E|----3------------------3-----|

E                B
Tempo perdido, ninguém quer`;
  const out = removeTablature(withTab);
  assert.doesNotMatch(out, /\|-+\|?/);
  assert.match(out, /Intro:/);
  assert.match(out, /Tempo perdido, ninguém quer/);
});

test('removeTablature strips a lone tab line too (e.g. a single-string riff excerpt)', () => {
  const text = 'e|-----0-----2-----|\nE                B\nTempo perdido, ninguém quer';
  const out = removeTablature(text);
  assert.doesNotMatch(out, /\|-+\|?/);
  assert.match(out, /Tempo perdido, ninguém quer/);
});

test('removeTablature recognizes bend/release technique letters (b/r), not just h/p/x', () => {
  const withTab = `[Tab - Solo Intro]
E|-----------------10---------7-------------|
B|-7b8r7---------8------8h10----10-----7----|

E                B
Tempo perdido, ninguém quer`;
  const out = removeTablature(withTab);
  assert.doesNotMatch(out, /\|-+\|?/);
  assert.doesNotMatch(out, /Tab - Solo Intro/);
  assert.match(out, /Tempo perdido, ninguém quer/);
});

test('removeTablature drops an orphaned "[Tab - ...]" label even with no tab lines under it', () => {
  const text = '[Tab - Riff Guitarra]\n\nE                B\nTempo perdido, ninguém quer';
  const out = removeTablature(text);
  assert.doesNotMatch(out, /Tab - Riff Guitarra/);
  assert.match(out, /Tempo perdido, ninguém quer/);
});

test('removeTablature leaves chord/lyric-only text untouched', () => {
  const out = removeTablature(sample);
  assert.equal(out.trim(), sample.trim());
});

test('buildChordPro notes an inferred key in a <> comment right after the source link', () => {
  const out = buildChordPro(
    { title: 'T', artist: 'A', key: 'D', sourceUrl: 'https://www.cifraclub.com.br/a/t/', keyInferred: true },
    'D  A\nla la\n'
  );
  const lines = out.split('\n');
  const i = lines.indexOf('{comment: Fonte - https://www.cifraclub.com.br/a/t/}');
  assert.ok(i >= 0);
  assert.equal(lines[i + 1], '{comment: <Tom D deduzido pelos acordes - o Cifra Club não informava o tom>}');
  assert.ok(!buildChordPro({ title: 'T', artist: 'A', key: 'D' }, 'D\n').includes('deduzido'));
});

test('turns "[Intro] A Em7 G D" into a tag with its progression', () => {
  const out = chordsOverLyricsToChordPro('[Intro] A  Em7  G  D\n');
  assert.equal(out.trim(), '{Intro}[ A | Em7 | G | D ]');
});

test('section tags carry one cycle of the section progression', () => {
  const raw = [
    '[Primeira Parte]',
    'A',
    '  Pressionados',
    'F#m',
    '    Perplexos',
    '                D',
    'Mas não desesperados',
    '         A',
    'Estamos de pé',
    'F#m',
    '    Abatidos',
    '[Sem Acordes]',
    'só letra',
  ].join('\n');
  const out = chordsOverLyricsToChordPro(raw);
  assert.ok(out.startsWith('{Primeira Parte}[ A | F#m | D ]\n'), out);
  assert.ok(out.includes('{Sem Acordes}\n'), out);
});

test('converting to Nashville converts each chord of a "|" progression bracket', async () => {
  const { convertChordProToNashville } = await import('./chordpro.ts');
  assert.equal(
    convertChordProToNashville('{Intro}[ A | Em7 | G | D ]\n[A]la', 'A'),
    '{Intro}[ 1 | 5m7 | b7 | 4 ]\n[1]la'
  );
});

test('flowSections joins each section into one line, keeping alignment spaces', async () => {
  const { flowSections } = await import('./chordpro.ts');
  const body = '{Intro}[ A | D ]\n\n{Verso}\n[A]  Pressionados\n\nMas não desanimados\n[F#m]    Perplexos\n{Refrão}\n[D]Fé\n';
  assert.equal(
    flowSections(body),
    '{Intro}[ A | D ]\n\n{Verso}\n[A]  Pressionados Mas não desanimados [F#m]    Perplexos\n\n{Refrão}\n[D]Fé\n'
  );
});

test('flowSections keeps header directives on their own lines', async () => {
  const { flowSections } = await import('./chordpro.ts');
  assert.equal(
    flowSections('{title: T}\n{key: A}\n\n{Verso}\n[1]la\nlá\n'),
    '{title: T}\n{key: A}\n\n{Verso}\n[1]la lá\n'
  );
});

test('"Intro: D D Bm Bm" becomes an Intro tag with its chords', () => {
  assert.equal(chordsOverLyricsToChordPro('Intro: D D Bm Bm\n').trim(), '{Intro}[ D | D | Bm | Bm ]');
  assert.ok(!chordsOverLyricsToChordPro('Tom: D\n').includes('{'));
  assert.ok(!chordsOverLyricsToChordPro('Refrão: Senhor\n').includes('{'));
});

test('addSectionProgressions (re)writes tag progressions from their sections', async () => {
  const { addSectionProgressions } = await import('./chordpro.ts');
  const src = [
    '{title: T}',
    '{Verso}',
    '[1]A tua [6m]graça [%] nos [4.]faz [4]faz [1]dançar [6m]com',
    '{Refrão}[ 2m | 5 ]',
    '[4]la [5]la',
    '{Intro} [1] [%] [4]',
    '{Ponte}',
    'só letra',
    '{Final}[1]fim com letra',
    '{Fim}',
    '[1]fim',
  ].join('\n');
  assert.equal(
    addSectionProgressions(src),
    [
      '{title: T}',
      '{Verso}[ 1 | 6m | 4 | 1 ]',
      '[1]A tua [6m]graça [%] nos [4.]faz [4]faz [1]dançar [6m]com',
      '{Refrão}[ 4 | 5 ]',
      '[4]la [5]la',
      '{Intro} [1] [%] [4]',
      '{Ponte}',
      'só letra',
      '{Final}[1]fim com letra',
      '{Fim} [1]',
      '[1]fim',
    ].join('\n')
  );
});

test('addSectionProgressions uses the first stanza, up to a blank line, without cycle cutting', async () => {
  const { addSectionProgressions } = await import('./chordpro.ts');
  const src = [
    '{Verso}[ 1 | 6m | 4 ]',
    'A [1]tua graça nos faz dançar',
    'Co[6m]m toda força celebrar',
    'Da[4]nçaremos gratos por [1]teu amor',
    '',
    'A [1]tua gloria nos faz cantar',
    'Po[6m]r toda terra te exaltar',
    'Ca[4]ntaremos glorias a [5]ti, Senhor',
    '',
    '{Pré-refrão}',
    '',
    'É o tr[2m]ansbordar',
    'Por nos [1/3]perdoar',
  ].join('\n');
  const out = addSectionProgressions(src).split('\n');
  assert.equal(out[0], '{Verso}[ 1 | 6m | 4 | 1 ]');
  assert.equal(out[9], '{Pré-refrão}[ 2m | 1/3 ]');
});

test('addSectionProgressions closes the cycle at 4 chords when the stanza is longer', async () => {
  const { addSectionProgressions } = await import('./chordpro.ts');
  const out = addSectionProgressions('{Refrão}\n[1]a [5]b [4.]c [6m]d\n[4]e [1]f [5]g\n');
  assert.equal(out.split('\n')[0], '{Refrão}[ 1 | 5 | 6m | 4 ]');
});

test('recognizes Brazilian/extended chord notation as chords', async () => {
  const { CHORD_TOKEN } = await import('./chordpro.ts');
  for (const c of ['B7M', 'A7M/C#', 'C7M(9)', 'F#m7(b5)', 'E°', 'G7+', 'D4', 'Dsus4', 'Cadd9', 'Am7(11)', 'Db/F', 'D#m', 'C#', 'E6', 'A4', 'D2', 'Bm7/A', 'Gmaj7', 'C9', 'Bb7(13)']) {
    assert.ok(CHORD_TOKEN.test(c), c);
  }
  for (const w of ['Esse', 'Amor', 'Deus', 'Ele', 'Cristo', 'Bom', 'Fé', 'Em7M7x']) {
    assert.ok(!CHORD_TOKEN.test(w), w);
  }
});

test('"[Intro] F# B7M" and chord lines with 7M are converted', () => {
  const out = chordsOverLyricsToChordPro('[Intro] F#  B7M  F#  B7M\n\nF#           B7M\nEsse é o meu respirar\n');
  assert.ok(out.startsWith('{Intro}[ F# | B7M | F# | B7M ]'), out);
  assert.ok(out.includes('[F#]Esse é o meu [B7M]respirar'), out);
});

test('uppercaseSectionStarts: first two lyric words of each tagged part', async () => {
  const { uppercaseSectionStarts } = await import('./chordpro.ts');
  const src = [
    '{title: Santo Espírito}',
    '{key: G}',
    '',
    '{Intro}[ 1 | 4 ]',
    '{Verso}[ 1 | 6m ]',
    'A [1]tua graça nos faz dançar',
    'Co[6m]m toda força',
    '',
    '{Refrão}',
    '[4]Da[5]nçaremos gratos por [1]ti',
    '{Ponte}',
    '[1] [4]',
    'é <nota> o transbordar',
    '{Final}[1]Santo, santo',
  ].join('\n');
  const out = uppercaseSectionStarts(src).split('\n');
  assert.equal(out[0], '{title: Santo Espírito}');
  assert.equal(out[3], '{Intro}[ 1 | 4 ]');
  assert.equal(out[5], 'A [1]TUA graça nos faz dançar');
  assert.equal(out[6], 'Co[6m]m toda força');
  assert.equal(out[9], '[4]DA[5]NÇAREMOS GRATOS por [1]ti');
  assert.equal(out[11], '[1] [4]');
  assert.equal(out[12], 'É <nota> O transbordar');
  assert.equal(out[13], '{Final}[1]SANTO, SANTO');
  assert.equal(uppercaseSectionStarts(uppercaseSectionStarts(src)), uppercaseSectionStarts(src));
});

test('uppercaseSectionStarts: stanzas when the song has no tags', async () => {
  const { uppercaseSectionStarts } = await import('./chordpro.ts');
  assert.equal(
    uppercaseSectionStarts('{title: T}\n[1]vem espírito santo\nsopra\n\n[4]tu és\n'),
    '{title: T}\n[1]VEM ESPÍRITO santo\nsopra\n\n[4]TU ÉS\n'
  );
});

test('moveChordsToSyllableStart moves chords from the vowel to the syllable start', async () => {
  const { moveChordsToSyllableStart } = await import('./chordpro.ts');
  const cases: [string, string][] = [
    ['D[1]ia', '[1]Dia'],
    ['Mas não desesper[4]ados', 'Mas não desespe[4]rados'],
    ['É o tr[2m]ansbordar', 'É o [2m]transbordar'],
    ['Eu qu[1]ero', 'Eu [1]quero'],
    ['A fest[1]a', 'A fes[1]ta'],
    ['Da[4]nçaremos', '[4]Dançaremos'],
    ['[1]Dia', '[1]Dia'],
    ['Senho[5]r', 'Se[5]nhor'],
    ['gl[1]ória e ch[4]ama', '[1]glória e [4]chama'],
    ['Po[6m]r toda', '[6m]Por toda'],
    ['{Verso}[ 1 | 4 ]', '{Verso}[ 1 | 4 ]'],
    ['{title: D[1]ia}', '{title: D[1]ia}'],
    ['[1]D[4]ia', '[1]D[4]ia'],
    ['Louvare[1]i o re[4]i', 'Louva[1]rei o [4]rei'],
    ['Se[1]u amor', '[1]Seu amor'],
    ['lo[1]uvor', '[1]louvor'],
    ['cora[5]ção e mã[1]os', 'cora[5]ção e [1]mãos'],
    ['Não importam a[4/6]s circunstâncias', 'Não importam [4/6]as circunstâncias'],
    ['e[1]m Ti', '[1]em Ti'],
    ['a[1]sas', 'a[1]sas'],
    ['[1] Tudo [4]  é', '[1]   Tudo [4]   é'],
    ['[1]   Tudo', '[1]   Tudo'],
    ['Sa[5]nto [1] ', '[5]Santo [1] '],
    ['Jesu[1]s', 'Je[1]sus'],
    ['Jes[1]us', 'Je[1]sus'],
    ['fe[1]sta', '[1]festa'],
    ['a[1]bra', 'a[1]bra'],
    ['ma[1]nhã', 'ma[1]nhã'],
    ['te[1]mpo', '[1]tempo'],
    ['Senho[5]r da cria[1]ção', 'Se[5]nhor da cria[1]ção'],
    ['nã[1]o', '[1]não'],
    ['di[1]a', 'di[1]a'],
  ];
  for (const [input, expected] of cases) {
    assert.equal(moveChordsToSyllableStart(input), expected, input);
    assert.equal(moveChordsToSyllableStart(expected), expected, `idempotent: ${expected}`);
  }
});

test('replacePercentChords shows the previous chord in place of %', async () => {
  const { replacePercentChords } = await import('./chordpro.ts');
  const lines = replacePercentChords(
    parseChordProBody('{Verso}[ 1 | % | 4 | % ]\n[%]antes [C]la [%]la [%.]la\n[G]x\n[%]y\n{Ponte}[ % | 5 ]')
  );
  const chords = lines.flatMap((l) =>
    l.type === 'chords' ? l.chunks.map((c) => (c.kind === 'tag' ? `{${c.label}}` : c.chord)) : []
  );
  assert.deepEqual(chords, ['{Verso - 1 | 1 | 4 | 4}', '%', 'C', 'C', 'C.', 'G', 'G', '{Ponte - G | 5}']);
});

test('stripComments hides <notes> and numbers in the lyrics', async () => {
  const { stripComments } = await import('./chordpro.ts');
  const lines = stripComments(
    parseChordProBody('{Verso}\n<só violão>\n[1]Nós se3rá [4]amém 2x <forte>\n\nTexto 3fim\n[1] [4]')
  );
  const out = lines.map((l) =>
    l.type === 'blank'
      ? ''
      : l.type === 'text'
        ? l.text
        : l.chunks.map((c) => (c.kind === 'tag' ? `{${c.label}}` : `[${c.chord ?? ''}]${c.lyric}`)).join('')
  );
  assert.deepEqual(out, ['{Verso}', '[1]Nós será [4]amém  ', '', 'Texto fim', '[1] [4]']);
});

test('music link directive: parse, set and normalize', async () => {
  const { setMusicLink, normalizeMusicLink } = await import('./chordpro.ts');
  const song = '{title: T}\n{key: A}\n{comment: Fonte - x}\n\n{Verso}\n[1]la';
  const withLink = setMusicLink(song, 'https://youtu.be/abc');
  assert.equal(withLink, '{title: T}\n{key: A}\n{comment: Fonte - x}\n{link_musica: https://youtu.be/abc}\n\n{Verso}\n[1]la');
  assert.equal(parseChordProHeader(withLink).musicLink, 'https://youtu.be/abc');
  assert.equal(parseChordProBody(withLink).length, parseChordProBody(song).length);
  assert.equal(
    setMusicLink(withLink, 'https://open.spotify.com/track/1'),
    withLink.replace('https://youtu.be/abc', 'https://open.spotify.com/track/1')
  );
  assert.equal(normalizeMusicLink('youtu.be/abc'), 'https://youtu.be/abc');
  assert.equal(normalizeMusicLink('não é link'), null);
  assert.equal(normalizeMusicLink(''), null);
});

import { getLeadingComment, setLeadingComment, withoutLeadingComment } from './chordpro.ts';

const withComment = '{title: X}\n{key: E}\n\n<Tom: E capo 4\nCapo com mi>\n\n{Verso}\n[1]Dos montes\n<meio>\n[4]la';

test('getLeadingComment lê o bloco antes da música, sem < >', () => {
  assert.equal(getLeadingComment(withComment), 'Tom: E capo 4\nCapo com mi');
  assert.equal(getLeadingComment('{title: X}\n{Verso}\n[1]la'), null);
  // Texto sem nenhum acorde/tag depois: é a música, não comentário.
  assert.equal(getLeadingComment('{title: X}\nsó letra\nmais letra'), null);
  // Texto solto (sem < >) antes da música também conta.
  assert.equal(getLeadingComment('{title: X}\nTom: E\n1 | 4\n\n[1]la'), 'Tom: E\n1 | 4');
});

test('withoutLeadingComment tira só o comentário do início', () => {
  assert.equal(withoutLeadingComment(withComment), '{title: X}\n{key: E}\n\n{Verso}\n[1]Dos montes\n<meio>\n[4]la');
});

test('setLeadingComment troca, cria e apaga', () => {
  assert.equal(
    setLeadingComment(withComment, 'Novo'),
    '{title: X}\n{key: E}\n\n<Novo>\n\n{Verso}\n[1]Dos montes\n<meio>\n[4]la'
  );
  assert.equal(setLeadingComment('{title: X}\n\n{Verso}\n[1]la', 'Oi'), '{title: X}\n\n<Oi>\n\n{Verso}\n[1]la');
  assert.equal(
    setLeadingComment(withComment, ''),
    '{title: X}\n{key: E}\n\n{Verso}\n[1]Dos montes\n<meio>\n[4]la'
  );
});

import { getHmsKey, setHmsKey } from './chordpro.ts';

test('tom HMS: lê, grava, troca e apaga', () => {
  const t = '{title: X}\n{key: E}\n\n{Verso}\n[1]la';
  assert.equal(getHmsKey(t), null);
  const a = setHmsKey(t, 'G');
  assert.equal(a, '{title: X}\n{key: E}\n{tom_hms: G}\n\n{Verso}\n[1]la');
  assert.equal(getHmsKey(a), 'G');
  assert.equal(getHmsKey(setHmsKey(a, 'A')), 'A');
  assert.equal(setHmsKey(a, null), t);
});

import { alignedSectionOrdinals, alignedPositions, isSectionAligned, setSectionAligned } from './chordpro.ts';

test('trecho alinhado: liga (sem mexer no texto), detecta e desliga voltando igual', () => {
  const t = '{title: X}\n{Intro}[ 1 | 4 ]\n{Refrão}\n[47M]   ÉS FIEL    em todo [1]tempo\n  [4]Em  todo\n{Verso}\n[1]Tua   doce';
  const on = setSectionAligned(t, 2, true);
  assert.equal(
    on,
    '{title: X}\n{Intro}[ 1 | 4 ]\n{Refrão}\n{alinhar: sim}\n[47M]   ÉS FIEL    em todo [1]tempo\n  [4]Em  todo\n{Verso}\n[1]Tua   doce'
  );
  assert.equal(isSectionAligned(on, 2), true);
  assert.deepEqual([...alignedSectionOrdinals(on)], [1]);
  const off = setSectionAligned(on, 2, false);
  assert.equal(off, t);
  assert.equal(isSectionAligned(off, 2), false);
  assert.deepEqual([...alignedSectionOrdinals(off)], []);
  // Linha que não é tag: não mexe.
  assert.equal(setSectionAligned(t, 3, true), t);
});

test('posições dos compassos', () => {
  assert.deepEqual(alignedPositions(2), [0, 0.5]);
  assert.deepEqual(alignedPositions(3), [0, 0.5, 0.75]);
  assert.deepEqual(alignedPositions(4), [0, 0.25, 0.5, 0.75]);
  assert.deepEqual(alignedPositions(5), [0, 0.2, 0.4, 0.6, 0.8]);
});

test('alinhar com espaços: junta espaços, acha compassos e insere espaços', async () => {
  const { collapseLineSpaces, chordWordStarts, insertMeasureSpaces, sectionBodyRange } = await import('./chordpro.ts');
  assert.equal(collapseLineSpaces('[47M]     ÉS   FIEL  em [1]tempo'), '[47M]     ÉS FIEL em [1]tempo');
  assert.equal(collapseLineSpaces('[1] Santo, [6m]  Santo [29]   Rei'), '[1]   Santo, [6m]   Santo [29]   Rei');
  assert.equal(collapseLineSpaces('[1]Santo [19]'), '[1]Santo [19]');
  const l = 'HA[47M/1]BITO EM tendas porque gos[1]to';
  assert.deepEqual(chordWordStarts(l).map((i) => l.slice(i, i + 3)), ['HA[', 'gos']);
  assert.equal(insertMeasureSpaces(l, [4]), 'HA[47M/1]BITO EM tendas porque     gos[1]to');
  assert.equal(insertMeasureSpaces('[1]a [4]b [5]c', [2, 1]), '[1]a   [4]b  [5]c');
  assert.deepEqual(sectionBodyRange('{A}\nx\ny\n{B}\nz', 0), { start: 1, end: 3 });
});

test('tempo ({tempo: 6/8} ou {time: …}) aparece antes do artista', async () => {
  const { parseChordProHeader, artistLine } = await import('./chordpro.ts');
  assert.equal(artistLine(parseChordProHeader('{title: X}\n{artist: Vineyard}\n{Tempo: 6/8}')), '6/8 – Vineyard');
  assert.equal(artistLine(parseChordProHeader('{time: 4/4}')), '4/4');
  assert.equal(artistLine(parseChordProHeader('{artist: Vineyard}')), 'Vineyard');
});

test('timeAndArtist: tempo antes do artista', () => {
  assert.equal(timeAndArtist('{title: X}\n{tempo: 6/8}\n[1]Oi', 'Vineyard'), '6/8 – Vineyard');
  assert.equal(timeAndArtist('{time: 3/4}', ''), '3/4');
  assert.equal(timeAndArtist('{title: X}', 'Vineyard'), 'Vineyard');
  assert.equal(timeAndArtist(undefined, undefined), '');
});

test('chordsOverLyricsToChordPro: linha de acordes entre parênteses', () => {
  const out = chordsOverLyricsToChordPro('( G#m  B/D#  E )\n\nE        F#\nLindo Jesus');
  assert.match(out, /^\[G#m\] {3}\[B\/D#\] {3}\[E\]\s*$/m);
});

test('findRepeatedBlocks / removeRepeatedBlocks: cada trecho uma vez só', () => {
  const text = [
    '{title: X}', //0
    '',
    '{Primeira Parte}[ 4 | 5 ]', //2
    '',
    'LINDO [4]Jesus, Rei do [5]meu', //4
    'Como [5]eu amo [4]', //5
    '',
    '[6m] [1/3]', //7
    '',
    'Lindo [4]Jesus, rei do [5]meu!', //9
    'Como [5]eu amo [4]', //10
    '',
    '{Pré-Refrão}[ 1 | 5 ]', //12
    '',
    'O que [1]posso [5]dar', //14
    'Por [2m]tudo', //15
    'O que [1]posso [5]dar', //16
    'Por [2m]tudo', //17
    '',
    '{Pré-Refrão}[ 1 | 5 ]', //19
    '',
    'O que [1]posso [5]dar', //21
    'Por [2m]tudo', //22
    '',
    '{Final}', //24
    'Aleluia', //25
    'Aleluia', //26
  ].join('\n');
  const reps = findRepeatedBlocks(text);
  assert.deepEqual(
    reps.map((r) => [r.lines, r.originalLines]),
    [
      [[9, 10], [4, 5]],
      [[16, 17], [14, 15]],
      [[19, 21, 22], [14, 15]],
    ]
  );
  const out = removeRepeatedBlocks(text, reps);
  assert.equal(
    out,
    [
      '{title: X}',
      '',
      '{Primeira Parte}[ 4 | 5 ]',
      '',
      'LINDO [4]Jesus, Rei do [5]meu',
      'Como [5]eu amo [4]',
      '',
      '[6m] [1/3]',
      '',
      '{Pré-Refrão}[ 1 | 5 ]',
      '',
      'O que [1]posso [5]dar',
      'Por [2m]tudo',
      '',
      '{Final}',
      'Aleluia',
      'Aleluia',
    ].join('\n')
  );
});
test('findRepeatedBlocks: acordes diferentes não é repetição', () => {
  assert.deepEqual(findRepeatedBlocks('A [1]b\nC [4]d\n\nA [1]b\nC [5]d'), []);
});

test('removeBlankLines: junta a letra, linha vazia só antes da tag', () => {
  const text = [
    '{title: X}',
    '{comment: oi}',
    '',
    '{Intro}[ 6m | 4 ]',
    '',
    '{Primeira Parte}[ 4 | 5 ]',
    '',
    'LINDO JE[4]SUS',
    '',
    'Como eu [5]amo',
    '',
    '',
    '( [6m]   [1/3] )',
    '',
    '{Refrão}',
    'Tu és [1]bom',
    '',
    'Justiça',
    '',
  ].join('\n');
  assert.equal(
    removeBlankLines(text),
    [
      '{title: X}',
      '{comment: oi}',
      '',
      '{Intro}[ 6m | 4 ]',
      '',
      '{Primeira Parte}[ 4 | 5 ]',
      'LINDO JE[4]SUS',
      'Como eu [5]amo',
      '( [6m]   [1/3] )',
      '',
      '{Refrão}',
      'Tu és [1]bom',
      'Justiça',
    ].join('\n') + '\n'
  );
});
