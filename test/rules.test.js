const test = require('node:test');
const assert = require('node:assert');
const { rulesAllow } = require('../src/runtime');

test('rulesAllow aceita lista ausente', () => {
  assert.strictEqual(rulesAllow(undefined), true);
  assert.strictEqual(rulesAllow(null), true);
});

test('rulesAllow aceita regra allow simples', () => {
  assert.strictEqual(rulesAllow([{ action: 'allow' }]), true);
});

test('rulesAllow aplica allow e disallow por sistema operacional', () => {
  const rules = [
    { action: 'allow' },
    { action: 'disallow', os: { name: 'windows' } },
  ];
  assert.strictEqual(rulesAllow(rules), true); // linux
  const windowsRules = [
    { action: 'allow', os: { name: 'windows' } },
    { action: 'disallow', os: { name: 'linux' } },
  ];
  assert.strictEqual(rulesAllow(windowsRules), false); // linux
});

test('rulesAllow aplica regra só de arquitetura', () => {
  assert.strictEqual(rulesAllow([{ action: 'allow', arch: 'x64' }]), true);
  assert.strictEqual(rulesAllow([{ action: 'allow', arch: 'arm64' }]), false);
});
