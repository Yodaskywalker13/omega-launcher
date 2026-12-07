const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { detectMcpelauncher, buildBedrockLaunch, FLATPAK_ID } = require('../src/runtime/bedrock');

const fakeExec = (installed) => (cmd, args) => {
  if (cmd === 'flatpak' && args[0] === 'info' && args[1] === FLATPAK_ID) {
    return { status: installed ? 0 : 1 };
  }
  return { status: 1 };
};

test('detecta mcpelauncher via Flatpak quando não há runtime local', () => {
  const mode = detectMcpelauncher({ exec: fakeExec(true), env: {}, root: null });
  assert.deepStrictEqual(mode, { kind: 'flatpak', appId: FLATPAK_ID });
});

test('respeita MCPELAUNCHER_FLATPAK=0', () => {
  const mode = detectMcpelauncher({ exec: fakeExec(true), env: { MCPELAUNCHER_FLATPAK: '0' }, root: null });
  assert.deepStrictEqual(mode, { kind: 'none' });
});

test('detecta runtime local com binário e libs', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'omega-mcpe-'));
  try {
    fs.writeFileSync(path.join(tmp, 'mcpelauncher-client'), 'bin');
    fs.mkdirSync(path.join(tmp, 'lib'));
    const mode = detectMcpelauncher({ exec: fakeExec(false), env: {}, root: tmp });
    assert.strictEqual(mode.kind, 'local');
    assert.strictEqual(mode.bin, path.join(tmp, 'mcpelauncher-client'));
    assert.strictEqual(mode.lib, path.join(tmp, 'lib'));
    assert.strictEqual(mode.root, tmp);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('buildBedrockLaunch monta o comando Flatpak', () => {
  const launch = buildBedrockLaunch({
    mode: { kind: 'flatpak', appId: FLATPAK_ID },
    gameDir: '/jogos/versions/1.21', dataDir: '/jogos', cacheDir: '/jogos/cache', modsDir: '/jogos/mods',
  });
  assert.strictEqual(launch.cmd, 'flatpak');
  assert.deepStrictEqual(launch.args, [
    'run', '--command=mcpelauncher-client', FLATPAK_ID,
    '--game-dir', '/jogos/versions/1.21',
    '--data-dir', '/jogos',
    '--cache-dir', '/jogos/cache',
    '--mods', '/jogos/mods',
  ]);
});

test('buildBedrockLaunch monta o runtime local com APPDIR e LD_LIBRARY_PATH', () => {
  const launch = buildBedrockLaunch({
    mode: { kind: 'local', bin: '/opt/mcpe/mcpelauncher-client', lib: '/opt/mcpe/lib', root: '/opt/mcpe' },
    gameDir: '/g', dataDir: '/d', cacheDir: '/c',
  });
  assert.strictEqual(launch.cmd, '/opt/mcpe/mcpelauncher-client');
  assert.deepStrictEqual(launch.args, ['--game-dir', '/g', '--data-dir', '/d', '--cache-dir', '/c']);
  assert.strictEqual(launch.env.APPDIR, '/opt/mcpe');
  assert.match(launch.env.LD_LIBRARY_PATH, /^\/opt\/mcpe\/lib/);
});

test('buildBedrockLaunch falha sem runtime', () => {
  assert.throws(() => buildBedrockLaunch({ mode: { kind: 'none' }, gameDir: '/g', dataDir: '/d', cacheDir: '/c' }), /indisponível/);
});
