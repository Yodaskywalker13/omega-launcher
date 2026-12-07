const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { detectMcpelauncher, buildBedrockLaunch, collectBedrockVersions, resolveBedrockData, runtimePaths, FLATPAK_ID } = require('../src/runtime/bedrock');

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

test('runtimePaths reconhece o layout embutido (app/ + usr/)', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'omega-mcpe-'));
  try {
    const app = path.join(tmp, 'app');
    const usr = path.join(tmp, 'usr');
    fs.mkdirSync(path.join(app, 'bin'), { recursive: true });
    fs.mkdirSync(path.join(app, 'lib'));
    fs.mkdirSync(path.join(usr, 'lib/x86_64-linux-gnu'), { recursive: true });
    fs.writeFileSync(path.join(app, 'bin', 'mcpelauncher-client'), 'bin');
    fs.writeFileSync(path.join(usr, 'lib/x86_64-linux-gnu/ld-linux-x86-64.so.2'), 'loader');

    const paths = runtimePaths(tmp);
    assert.strictEqual(paths.layout, 'bundled');
    assert.strictEqual(paths.app, app);
    assert.strictEqual(paths.usr, usr);
    assert.strictEqual(paths.bin, path.join(app, 'bin', 'mcpelauncher-client'));
    assert.strictEqual(paths.ui, path.join(app, 'bin', 'mcpelauncher-ui-qt'));
    assert.strictEqual(paths.loader, path.join(usr, 'lib/x86_64-linux-gnu/ld-linux-x86-64.so.2'));
    assert.match(paths.libPath, /app\/lib/);
    assert.match(paths.libPath, /usr\/lib\/x86_64-linux-gnu/);

    const mode = detectMcpelauncher({ exec: fakeExec(false), env: {}, root: tmp });
    assert.strictEqual(mode.kind, 'local');
    assert.strictEqual(mode.layout, 'bundled');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('buildBedrockLaunch embutido executa pelo loader do runtime', () => {
  const mode = {
    kind: 'local', layout: 'bundled', root: '/rt',
    app: '/rt/app', usr: '/rt/usr',
    loader: '/rt/usr/lib/x86_64-linux-gnu/ld-linux-x86-64.so.2',
    libPath: '/rt/app/lib:/rt/usr/lib',
    bin: '/rt/app/bin/mcpelauncher-client',
  };
  const launch = buildBedrockLaunch({ mode, gameDir: '/g', dataDir: '/d', cacheDir: '/c' });
  assert.strictEqual(launch.cmd, mode.loader);
  assert.deepStrictEqual(launch.args, [
    '--library-path', mode.libPath, mode.bin,
    '--game-dir', '/g', '--data-dir', '/d', '--cache-dir', '/c',
  ]);
  assert.strictEqual(launch.env.APPDIR, '/rt/app');
  assert.match(launch.env.XDG_DATA_DIRS, /^\/rt\/usr\/share/);
});

function makeVersionDir(root, version) {
  const dir = path.join(root, 'versions', version);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'AndroidManifest.xml'), 'manifest');
  return dir;
}

test('collectBedrockVersions deduplica versões mantendo o primeiro diretório', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'omega-mcpe-'));
  try {
    const a = path.join(tmp, 'a');
    const b = path.join(tmp, 'b');
    makeVersionDir(a, '1.20.0');
    makeVersionDir(a, '1.21.0');
    makeVersionDir(b, '1.21.0');
    makeVersionDir(b, '1.22.0');
    const list = collectBedrockVersions([a, b]);
    assert.deepStrictEqual(list.map((v) => `${v.dir === a ? 'a' : 'b'}:${v.version}`), [
      'a:1.21.0', 'a:1.20.0', 'b:1.22.0',
    ]);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('resolveBedrockData procura a versão pedida em todos os diretórios', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'omega-mcpe-'));
  try {
    const a = path.join(tmp, 'a');
    const b = path.join(tmp, 'b');
    makeVersionDir(a, '1.20.0');
    makeVersionDir(b, '1.21.0');

    const wanted = resolveBedrockData({ bedrockVersion: '1.21.0' }, { dataDirs: [a, b] });
    assert.strictEqual(wanted.dataDir, b);
    assert.strictEqual(wanted.version, '1.21.0');
    assert.strictEqual(wanted.gameDir, path.join(b, 'versions', '1.21.0'));

    const fallback = resolveBedrockData({}, { dataDirs: [a, b] });
    assert.strictEqual(fallback.dataDir, a);
    assert.strictEqual(fallback.version, '1.20.0');

    assert.strictEqual(resolveBedrockData({}, { dataDirs: [path.join(tmp, 'vazio')] }), null);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
