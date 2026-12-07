const test = require('node:test');
const assert = require('node:assert');
const { mergeProfile, profileSummary } = require('../src/runtime/profile');

const microsoft = {
  status: 'online',
  profile: { id: 'uuid-ms', name: 'Jogador MS' },
};
const google = {
  status: 'online',
  profile: { sub: 'sub-g', name: 'Jogador Google', email: 'g@exemplo.com', picture: 'https://p' },
};

test('perfil combina Microsoft e Google ao mesmo tempo', () => {
  const profile = mergeProfile(microsoft, google);
  assert.deepStrictEqual(profile.player, { name: 'Jogador MS', uuid: 'uuid-ms', source: 'microsoft' });
  assert.deepStrictEqual(profile.linked, ['microsoft', 'google']);
  assert.strictEqual(profile.google.profile.email, 'g@exemplo.com');
});

test('perfil usa Google quando só ele está online', () => {
  const profile = mergeProfile({ status: 'offline' }, google);
  assert.deepStrictEqual(profile.player, { name: 'Jogador Google', uuid: 'sub-g', source: 'google' });
  assert.deepStrictEqual(profile.linked, ['google']);
});

test('perfil offline', () => {
  const profile = mergeProfile(null, { status: 'offline' });
  assert.strictEqual(profile.player.source, 'offline');
  assert.deepStrictEqual(profile.linked, []);
});

test('resumo do perfil não guarda tokens', () => {
  const summary = profileSummary(mergeProfile(microsoft, google));
  assert.strictEqual(summary.microsoft.name, 'Jogador MS');
  assert.strictEqual(summary.google.email, 'g@exemplo.com');
  assert.strictEqual(JSON.stringify(summary).includes('token'), false);
});
