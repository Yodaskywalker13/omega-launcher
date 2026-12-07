const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { parseIni, instanceSummary, listPrismInstances, prismAccounts, prismMicrosoftClientId } = require('../src/runtime/prism');

test('parseIni lê seções, comentários e valores com =', () => {
  const ini = parseIni([
    '# comentário',
    '[General]',
    'name=Meu Mundo',
    'uuid=abc=123',
    'quoted="valor com espaço"',
    '',
    '[UI]',
    'mods_Page\\Columns="x"',
  ].join('\n'));
  assert.strictEqual(ini['General.name'], 'Meu Mundo');
  assert.strictEqual(ini['General.uuid'], 'abc=123');
  assert.strictEqual(ini['General.quoted'], 'valor com espaço');
  assert.strictEqual(ini['UI.mods_Page\\Columns'], 'x');
});

test('instanceSummary identifica Minecraft e loaders', () => {
  const fabric = instanceSummary({
    components: [
      { uid: 'net.minecraft', version: '1.21.4' },
      { uid: 'net.fabricmc.fabric-loader', version: '0.16.9' },
    ],
  });
  assert.deepStrictEqual(fabric, { version: '1.21.4', loader: 'fabric', loaderVersion: '0.16.9' });

  const forge = instanceSummary({
    components: [
      { uid: 'net.minecraft', version: '1.20.1' },
      { uid: 'net.minecraftforge', version: '47.2.0' },
    ],
  });
  assert.deepStrictEqual(forge, { version: '1.20.1', loader: 'forge', loaderVersion: '47.2.0' });

  const vanilla = instanceSummary({ components: [{ uid: 'net.minecraft', version: '1.21.4' }] });
  assert.deepStrictEqual(vanilla, { version: '1.21.4', loader: 'vanilla', loaderVersion: null });
});

test('listPrismInstances lê instance.cfg e mmc-pack.json', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'omega-prism-'));
  try {
    const root = path.join(tmp, 'PrismLauncher');
    const inst = path.join(root, 'instances', 'Fabric World');
    fs.mkdirSync(inst, { recursive: true });
    fs.writeFileSync(path.join(inst, 'instance.cfg'), '[General]\nname=Fabric World\nuuid=uuid-1\n');
    fs.writeFileSync(path.join(inst, 'mmc-pack.json'), JSON.stringify({
      components: [
        { uid: 'net.minecraft', version: '1.21.4' },
        { uid: 'net.fabricmc.fabric-loader', version: '0.16.9' },
      ],
    }));

    const instances = listPrismInstances(root);
    assert.strictEqual(instances.length, 1);
    const [item] = instances;
    assert.strictEqual(item.id, 'prism:Fabric World');
    assert.strictEqual(item.prismId, 'Fabric World');
    assert.strictEqual(item.name, 'Fabric World');
    assert.strictEqual(item.version, '1.21.4');
    assert.strictEqual(item.loader, 'fabric');
    assert.strictEqual(item.loaderVersion, '0.16.9');
    assert.strictEqual(item.gameDir, path.join(inst, 'minecraft'));
    assert.strictEqual(item.modsDir, path.join(inst, 'minecraft', 'mods'));
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('listPrismInstances devolve [] sem raiz', () => {
  assert.deepStrictEqual(listPrismInstances(null), []);
});

test('prismAccounts lê contas e o client ID Microsoft do Prism', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'omega-prism-'));
  try {
    const root = path.join(tmp, 'PrismLauncher');
    fs.mkdirSync(root, { recursive: true });
    fs.writeFileSync(path.join(root, 'accounts.json'), JSON.stringify({
      accounts: [
        { profile: { name: 'A', id: 'u1' }, 'msa-client-id': 'cid-1' },
        { profile: { name: 'B', id: 'u2' } },
      ],
    }));
    assert.deepStrictEqual(prismAccounts(root), [
      { name: 'A', uuid: 'u1', clientId: 'cid-1' },
      { name: 'B', uuid: 'u2', clientId: null },
    ]);
    assert.strictEqual(prismMicrosoftClientId(root), 'cid-1');
    assert.deepStrictEqual(prismAccounts(path.join(tmp, 'nada')), []);
    assert.strictEqual(prismMicrosoftClientId(path.join(tmp, 'nada')), null);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
