const test = require('node:test');
const assert = require('node:assert');
const { nativeClassifier } = require('../src/runtime');

test('nativeClassifier prefere natives-linux-64', () => {
  const linux64 = { path: 'natives-64.jar', url: 'https://exemplo/64.jar' };
  const linux = { path: 'natives.jar', url: 'https://exemplo/32.jar' };
  const lib = { downloads: { classifiers: { 'natives-linux': linux, 'natives-linux-64': linux64 } } };
  assert.deepStrictEqual(nativeClassifier(lib), linux64);
});

test('nativeClassifier cai para natives-linux', () => {
  const linux = { path: 'natives.jar', url: 'https://exemplo/32.jar' };
  const lib = { downloads: { classifiers: { 'natives-linux': linux } } };
  assert.deepStrictEqual(nativeClassifier(lib), linux);
});

test('nativeClassifier devolve null sem classifiers', () => {
  assert.strictEqual(nativeClassifier({ downloads: {} }), null);
  assert.strictEqual(nativeClassifier({}), null);
});
