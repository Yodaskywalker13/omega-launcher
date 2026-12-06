const test = require('node:test');
const assert = require('node:assert');
const { explainBedrockError } = require('../src/runtime/bedrock');

test('explica erro de pthread_sigmask', () => {
  const msg = explainBedrockError('mcpelauncher-client: undefined symbol: pthread_sigmask');
  assert.match(msg, /incompatível com o runtime embutido/);
  assert.match(msg, /pthread_sigmask/);
});

test('explica biblioteca compartilhada ausente', () => {
  const msg = explainBedrockError('error while loading shared libraries: libc++.so.1: cannot open shared object file');
  assert.strictEqual(msg, 'Biblioteca ausente no runtime: libc++.so.1.');
});

test('explica falta de permissão de execução', () => {
  assert.strictEqual(
    explainBedrockError('/runtime/mcpelauncher-client: Permission denied'),
    'Runtime sem permissão de execução.',
  );
});

test('ignora linha irrelevante', () => {
  assert.strictEqual(explainBedrockError('Minecraft iniciado com sucesso'), null);
  assert.strictEqual(explainBedrockError(''), null);
});
