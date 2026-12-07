const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { adoptPrismInstance } = require('../src/runtime/store');

test('adoptPrismInstance copia a instância e registra no store', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'omega-adopt-'));
  try {
    const prismRoot = path.join(tmp, 'PrismLauncher');
    const prismInstance = path.join(prismRoot, 'instances', 'Meu Mundo');
    fs.mkdirSync(path.join(prismInstance, 'minecraft', 'mods'), { recursive: true });
    fs.writeFileSync(path.join(prismInstance, 'instance.cfg'), '[General]\nname=Meu Mundo\n');
    fs.writeFileSync(path.join(prismInstance, 'mmc-pack.json'), JSON.stringify({
      components: [
        { uid: 'net.minecraft', version: '1.21.4' },
        { uid: 'net.fabricmc.fabric-loader', version: '0.16.9' },
      ],
    }));
    fs.writeFileSync(path.join(prismInstance, 'minecraft', 'mods', 'sodium.jar'), 'jar');

    const dataDir = path.join(tmp, 'data');
    fs.mkdirSync(dataDir, { recursive: true });
    fs.writeFileSync(path.join(dataDir, 'instances.json'), JSON.stringify({ instances: [] }));

    const entry = adoptPrismInstance('prism:Meu Mundo', { dataDir, prismRootDir: prismRoot });
    assert.strictEqual(entry.id, 'omega-meu-mundo');
    assert.strictEqual(entry.name, 'Meu Mundo');
    assert.strictEqual(entry.loader, 'fabric');
    assert.strictEqual(entry.version, '1.21.4');
    assert.strictEqual(entry.source, 'adopted');
    assert.ok(fs.existsSync(path.join(dataDir, 'instances', 'omega-meu-mundo', 'game', 'mods', 'sodium.jar')));

    const store = JSON.parse(fs.readFileSync(path.join(dataDir, 'instances.json'), 'utf8'));
    assert.strictEqual(store.instances.length, 1);
    assert.strictEqual(store.instances[0].id, 'omega-meu-mundo');

    const again = adoptPrismInstance('prism:Meu Mundo', { dataDir, prismRootDir: prismRoot });
    assert.strictEqual(again.already, true);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
