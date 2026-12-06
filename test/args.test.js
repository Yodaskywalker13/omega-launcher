const test = require('node:test');
const assert = require('node:assert');
const { cleanArgs } = require('../src/runtime');

test('cleanArgs substitui variáveis', () => {
  assert.deepStrictEqual(
    cleanArgs(['--gameDir', '${game_directory}', '--x'], { game_directory: '/tmp/jogo' }),
    ['--gameDir', '/tmp/jogo', '--x'],
  );
});

test('cleanArgs descarta argumento com variável não resolvida', () => {
  assert.deepStrictEqual(cleanArgs(['ok', '${faltando}']), ['ok']);
});

test('cleanArgs respeita entry.rules', () => {
  const list = [
    { value: ['--permitido'], rules: [{ action: 'allow', os: { name: 'linux' } }] },
    { value: ['--negado'], rules: [{ action: 'disallow', os: { name: 'linux' } }] },
  ];
  assert.deepStrictEqual(cleanArgs(list), ['--permitido']);
});

test('cleanArgs ignora entry.value que não é string', () => {
  assert.deepStrictEqual(
    cleanArgs([{ value: ['--ok', 42, null, '${x}'], rules: [{ action: 'allow' }] }]),
    ['--ok'],
  );
});
