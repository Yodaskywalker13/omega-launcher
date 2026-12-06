const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { listWorlds } = require('../src/runtime/worlds');

function makeWorld(dir, files) {
  fs.mkdirSync(dir, { recursive: true });
  for (const [name, content] of Object.entries(files)) {
    fs.writeFileSync(path.join(dir, name), content);
  }
}

test('listWorlds encontra saves Java e mundos Bedrock', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'omega-worlds-'));
  try {
    const dataDir = path.join(tmp, 'data');
    const javaWorld = path.join(dataDir, 'instances', 'j1', 'game', 'saves', 'Meu Mundo Java');
    makeWorld(javaWorld, { 'level.dat': 'nbt' });
    fs.writeFileSync(path.join(dataDir, 'instances.json'), JSON.stringify({
      instances: [{ id: 'j1', edition: 'Java' }],
    }));

    // Bedrock em caminho aninhado (o Omega procura minecraftWorlds até 4 níveis).
    const bedrockDir = path.join(tmp, 'bedrock');
    const bedrockWorld = path.join(bedrockDir, 'games', 'com.mojang', 'minecraftWorlds', 'pasta-do-mundo');
    makeWorld(bedrockWorld, {
      'levelname.txt': '  Meu Mundo Bedrock  \n',
      'world_icon.jpeg': 'icone',
    });

    const worlds = listWorlds({ dataDir, bedrockDirs: [bedrockDir] });
    assert.strictEqual(worlds.length, 2);

    const java = worlds.find((w) => w.edition === 'Java');
    assert.ok(java);
    assert.strictEqual(java.name, 'Meu Mundo Java');
    assert.strictEqual(java.instanceId, 'j1');
    assert.strictEqual(java.path, javaWorld);
    assert.ok(java.modified);
    assert.ok(!('size' in java));

    const bedrock = worlds.find((w) => w.edition === 'Bedrock');
    assert.ok(bedrock);
    assert.strictEqual(bedrock.name, 'Meu Mundo Bedrock');
    assert.strictEqual(bedrock.path, bedrockWorld);
    assert.ok(bedrock.icon.endsWith('world_icon.jpeg'));
    assert.ok(bedrock.id.startsWith('bedrock:'));

    const withSize = listWorlds({ withSize: true, dataDir, bedrockDirs: [bedrockDir] });
    assert.ok(withSize.every((w) => w.size > 0));
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('listWorlds usa o nome da pasta quando falta levelname.txt', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'omega-worlds-'));
  try {
    const dataDir = path.join(tmp, 'data');
    fs.mkdirSync(dataDir, { recursive: true });
    const bedrockDir = path.join(tmp, 'bedrock');
    makeWorld(path.join(bedrockDir, 'minecraftWorlds', 'Sem Nome'), { 'level.dat': 'x' });

    const worlds = listWorlds({ dataDir, bedrockDirs: [bedrockDir] });
    assert.strictEqual(worlds.length, 1);
    assert.strictEqual(worlds[0].name, 'Sem Nome');
    assert.strictEqual(worlds[0].edition, 'Bedrock');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
