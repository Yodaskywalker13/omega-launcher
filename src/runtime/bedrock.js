// Bedrock: runtime do mcpelauncher (Flatpak ou instalação local), APKs e mundos.
const fs = require('fs');
const path = require('path');
const os = require('os');
const { spawn, spawnSync, execFileSync } = require('child_process');
const { HOME, P, ensureDir, readJson, writeJson, fileExists, dirExists } = require('./paths');
const { log, pipeToLog } = require('./logs');

const FLATPAK_ID = 'io.mrarm.mcpelauncher';

/* ---------------- Runtime ---------------- */

function isRuntimeDir(dir) {
  return fileExists(path.join(dir, 'mcpelauncher-client'))
    || fileExists(path.join(dir, 'bin', 'mcpelauncher-client'))
    || fileExists(path.join(dir, 'app', 'bin', 'mcpelauncher-client'));
}

function runtimeRoot() {
  const candidates = [
    process.env.MCPELAUNCHER_RUNTIME,
    process.resourcesPath ? path.join(process.resourcesPath, 'runtime') : null,
    path.join(__dirname, '..', 'assets', 'runtime'),
    path.join(HOME, '.local/opt/appimages/mcpelauncher/usr'),
  ].filter(Boolean);
  return candidates.find((d) => isRuntimeDir(d)) || null;
}

function runtimePaths(root) {
  // Layout embutido no AppImage/.deb: app/ (montado em /app) + usr/ (montado em /usr).
  if (fileExists(path.join(root, 'app', 'bin', 'mcpelauncher-client'))) {
    const app = path.join(root, 'app');
    const usr = path.join(root, 'usr');
    const loader = [
      path.join(usr, 'lib/x86_64-linux-gnu/ld-linux-x86-64.so.2'),
      path.join(usr, 'lib/ld-linux-x86-64.so.2'),
    ].find((f) => fileExists(f)) || null;
    const libPath = [
      path.join(app, 'lib'),
      path.join(usr, 'lib'),
      path.join(usr, 'lib/x86_64-linux-gnu'),
    ].filter((d) => dirExists(d)).join(':');
    return {
      root, layout: 'bundled', app, usr, loader, libPath,
      bin: path.join(app, 'bin', 'mcpelauncher-client'),
      ui: path.join(app, 'bin', 'mcpelauncher-ui-qt'),
      extract: path.join(app, 'bin', 'mcpelauncher-extract'),
      lib: path.join(app, 'lib'),
      shim: path.join(root, 'shim'),
    };
  }
  const atRoot = fileExists(path.join(root, 'mcpelauncher-client'));
  return {
    root, layout: 'legacy',
    bin: atRoot ? path.join(root, 'mcpelauncher-client') : path.join(root, 'bin', 'mcpelauncher-client'),
    lib: dirExists(path.join(root, 'lib')) ? path.join(root, 'lib') : path.join(root, 'usr', 'lib'),
  };
}

// Ambiente equivalente ao sandbox do Flatpak para o runtime embutido.
function runtimeEnv(mode) {
  const env = { ...process.env };
  if (mode.app) env.APPDIR = mode.app;
  if (mode.usr) {
    env.XDG_DATA_DIRS = [path.join(mode.usr, 'share'), mode.app ? path.join(mode.app, 'share') : null,
      '/usr/local/share', '/usr/share'].filter(Boolean).join(':');
    env.XDG_CONFIG_DIRS = [path.join(mode.usr, 'etc/xdg'), mode.app ? path.join(mode.app, 'etc/xdg') : null,
      '/etc/xdg'].filter(Boolean).join(':');
  }
  return env;
}

function flatpakInstalled({ exec = spawnSync } = {}) {
  try {
    const r = exec('flatpak', ['info', FLATPAK_ID], { encoding: 'utf8', timeout: 15000 });
    return !!r && r.status === 0;
  } catch { return false; }
}

// Detecta como o mcpelauncher está disponível: runtime local, Flatpak ou nada.
// `root` e `exec` são injetáveis para os testes.
function detectMcpelauncher({ exec = spawnSync, env = process.env, root } = {}) {
  const runtime = root !== undefined ? root : (env.MCPELAUNCHER_RUNTIME || runtimeRoot());
  if (runtime) return { kind: 'local', root: runtime, ...runtimePaths(runtime) };
  if (env.MCPELAUNCHER_FLATPAK !== '0' && flatpakInstalled({ exec })) {
    return { kind: 'flatpak', appId: FLATPAK_ID };
  }
  return { kind: 'none' };
}

// Comando de launch do Bedrock. Função pura para os testes.
function buildBedrockLaunch({ mode, gameDir, dataDir, cacheDir, modsDir }) {
  const baseArgs = ['--game-dir', gameDir, '--data-dir', dataDir, '--cache-dir', cacheDir];
  if (modsDir) baseArgs.push('--mods', modsDir);
  if (mode && mode.kind === 'flatpak') {
    return {
      cmd: 'flatpak',
      args: ['run', '--command=mcpelauncher-client', mode.appId || FLATPAK_ID, ...baseArgs],
      env: { ...process.env },
    };
  }
  if (mode && mode.kind === 'local') {
    const env = runtimeEnv(mode);
    if (mode.loader) {
      return {
        cmd: mode.loader,
        args: ['--library-path', mode.libPath, mode.bin, ...baseArgs],
        cwd: mode.root,
        env,
      };
    }
    env.APPDIR = mode.root;
    env.LD_LIBRARY_PATH = [mode.lib, process.env.LD_LIBRARY_PATH || ''].filter(Boolean).join(':');
    return { cmd: mode.bin, args: baseArgs, cwd: mode.root, env };
  }
  throw new Error('Runtime Bedrock indisponível (instale o mcpelauncher).');
}

/* ---------------- APKs ---------------- */

function listApks() {
  if (!dirExists(P.apks)) return [];
  return fs.readdirSync(P.apks).filter((f) => /\.apk$/i.test(f)).map((f) => ({
    name: f, path: path.join(P.apks, f), size: fs.statSync(path.join(P.apks, f)).size,
  }));
}

function importApk(src) {
  if (!src || !fileExists(src)) throw new Error('APK não encontrado');
  ensureDir(P.apks);
  const dest = path.join(P.apks, path.basename(src));
  if (!fileExists(dest)) fs.copyFileSync(src, dest);
  log('info', `APK importado: ${dest}`);
  return dest;
}

function createGenericApk() {
  ensureDir(P.apks);
  const name = 'Minecraft-generic.apk';
  const dest = path.join(P.apks, name);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'omega-apk-'));
  try {
    fs.mkdirSync(path.join(tmp, 'assets'), { recursive: true });
    fs.writeFileSync(path.join(tmp, 'AndroidManifest.xml'),
      '<?xml version="1.0" encoding="utf-8"?>\n<manifest xmlns:android="http://schemas.android.com/apk/res/android" package="com.mojang.minecraftpe" android:versionName="generic-test" android:versionCode="1">\n  <application android:label="Minecraft Generic (teste)" />\n</manifest>\n');
    fs.writeFileSync(path.join(tmp, 'classes.dex'), 'dex\n035\0omega-generic-apk-placeholder');
    fs.writeFileSync(path.join(tmp, 'assets', 'omega-generic.txt'), 'APK genérico criado pelo Omega Launcher apenas para testar o fluxo de importação.\nUm APK real do Minecraft Bedrock é necessário para jogar.\n');
    execFileSync('zip', ['-qr', dest, '.'], { cwd: tmp });
    log('warn', `APK genérico criado em ${dest} (só para teste do fluxo; não é o jogo).`);
    return dest;
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

/* ---------------- Versões e dados ---------------- */

function listBedrockVersions(dataDir) {
  const vdir = path.join(dataDir, 'versions');
  if (!dirExists(vdir)) return [];
  const num = (s) => (String(s).match(/\d+/g) || []).map(Number);
  const cmp = (a, b) => {
    const x = num(a); const y = num(b);
    for (let i = 0; i < Math.max(x.length, y.length); i++) {
      const d = (y[i] || 0) - (x[i] || 0);
      if (d) return d;
    }
    return 0;
  };
  return fs.readdirSync(vdir)
    .filter((f) => dirExists(path.join(vdir, f)) && fileExists(path.join(vdir, f, 'AndroidManifest.xml')))
    .sort(cmp);
}

// Instalações do mcpelauncher já existentes na máquina (local e Flatpak).
function externalBedrockDirs() {
  return [
    process.env.MCPE_DATA_DIR,
    path.join(HOME, '.local/share/mcpelauncher'),
    path.join(HOME, '.var/app/io.mrarm.mcpelauncher/data/mcpelauncher'),
  ].filter((d) => d && dirExists(d));
}

function resolveBedrockData(inst, { dataDirs } = {}) {
  const candidates = (dataDirs || [inst && inst.dataDir, P.bedrockData, ...externalBedrockDirs()]).filter(Boolean);
  const wanted = inst && inst.bedrockVersion;
  if (wanted) {
    for (const dir of candidates) {
      if (listBedrockVersions(dir).includes(wanted)) {
        return { dataDir: dir, version: wanted, gameDir: path.join(dir, 'versions', wanted) };
      }
    }
  }
  for (const dir of candidates) {
    const versions = listBedrockVersions(dir);
    if (versions.length) {
      return { dataDir: dir, version: versions[0], gameDir: path.join(dir, 'versions', versions[0]) };
    }
  }
  return null;
}

// Lista versões de vários diretórios sem duplicar a mesma versão (o primeiro vence).
function collectBedrockVersions(dirs = []) {
  const out = [];
  const seen = new Set();
  for (const dir of dirs.filter(Boolean)) {
    for (const version of listBedrockVersions(dir)) {
      if (seen.has(version)) continue;
      seen.add(version);
      out.push({ dir, version });
    }
  }
  return out;
}

/* ---------------- Launch ---------------- */

// Traduz erros conhecidos do runtime Bedrock em orientação acionável.
function explainBedrockError(line) {
  const text = String(line || '');
  if (/pthread_sigmask|undefined symbol/i.test(text)) {
    return 'Bedrock incompatível com o runtime embutido do mcpelauncher (bug upstream: pthread_sigmask). Atualize o mcpelauncher ou use uma versão compatível.';
  }
  if (/error while loading shared libraries/i.test(text)) {
    const m = text.match(/error while loading shared libraries:?\s*([^:\s]+)/i);
    return `Biblioteca ausente no runtime: ${m ? m[1] : 'desconhecida'}.`;
  }
  if (/Permission denied/i.test(text)) return 'Runtime sem permissão de execução.';
  return null;
}

function extractApk(apk, dest, mode = detectMcpelauncher()) {
  ensureDir(path.dirname(dest));
  let r;
  if (mode.kind === 'flatpak') {
    r = spawnSync('flatpak', ['run', '--command=mcpelauncher-extract', mode.appId || FLATPAK_ID, apk, dest], {
      encoding: 'utf8', timeout: 10 * 60 * 1000,
    });
  } else if (mode.kind === 'local') {
    const extractor = mode.extract || path.join(path.dirname(mode.bin), 'mcpelauncher-extract');
    const bin = fileExists(extractor) ? extractor : mode.bin;
    const args = fileExists(extractor) ? [apk, dest] : ['--import-file-path', apk];
    const env = runtimeEnv(mode);
    if (mode.loader) {
      r = spawnSync(mode.loader, ['--library-path', mode.libPath, bin, ...args], {
        env, cwd: mode.root, encoding: 'utf8', timeout: 10 * 60 * 1000,
      });
    } else {
      env.APPDIR = mode.root;
      env.LD_LIBRARY_PATH = [mode.lib, process.env.LD_LIBRARY_PATH || ''].filter(Boolean).join(':');
      r = spawnSync(bin, args, { env, cwd: mode.root, encoding: 'utf8', timeout: 10 * 60 * 1000 });
    }
  } else {
    throw new Error('mcpelauncher não encontrado para extrair o APK.');
  }
  if (r.stdout) r.stdout.split('\n').filter(Boolean).forEach((l) => log('game', l));
  if (r.stderr) r.stderr.split('\n').filter(Boolean).forEach((l) => log('game-err', l));
  return r.status === 0;
}

function launchBedrock(inst) {
  const mode = detectMcpelauncher();
  if (mode.kind === 'none') {
    log('error', 'mcpelauncher não encontrado');
    throw new Error('mcpelauncher não encontrado. Instale o Flatpak io.mrarm.mcpelauncher ou defina MCPELAUNCHER_RUNTIME.');
  }

  let dataDir = null;
  let version = null;
  const resolved = resolveBedrockData(inst);
  if (resolved) ({ dataDir, version } = resolved);

  if (!version) {
    const apk = inst.apk && fileExists(inst.apk) ? inst.apk : (listApks()[0] || {}).path;
    if (!apk) {
      log('error', 'Bedrock: nenhum APK importado');
      throw new Error('Importe um APK do Minecraft Bedrock primeiro');
    }
    dataDir = P.bedrockData;
    const name = path.basename(apk, path.extname(apk)).replace(/[^\w.\-]+/g, '_');
    const dest = path.join(dataDir, 'versions', name);
    log('info', `Extraindo ${path.basename(apk)} para ${dest}`);
    extractApk(apk, dest, mode);
    const extracted = listBedrockVersions(dataDir);
    if (!extracted.length) throw new Error('Não foi possível extrair o APK (veja os logs)');
    version = inst.bedrockVersion && extracted.includes(inst.bedrockVersion) ? inst.bedrockVersion : extracted[0];
  }

  const gameDir = path.join(dataDir, 'versions', version);
  const cacheDir = ensureDir(path.join(dataDir, 'cache'));
  const modsDir = inst && inst.modsDir && dirExists(inst.modsDir) ? inst.modsDir : null;
  const launch = buildBedrockLaunch({ mode, gameDir, dataDir, cacheDir, modsDir });
  log('info', `Iniciando Bedrock ${version} via mcpelauncher (${mode.kind}) em ${dataDir}`);
  const child = spawn(launch.cmd, launch.args, {
    env: launch.env, cwd: launch.cwd, detached: true, stdio: ['ignore', 'pipe', 'pipe'],
  });
  pipeToLog(child.stdout, 'game');
  const explained = new Set();
  pipeToLog(child.stderr, 'game-err', (line) => {
    const hint = explainBedrockError(line);
    if (!hint || explained.has(hint)) return null;
    explained.add(hint);
    return hint;
  });
  child.once('error', (err) => log('error', `bedrock: ${err.message}`));
  child.on('exit', (code, signal) => {
    log(code ? 'error' : 'info', `Bedrock terminou (código ${code}${signal ? `, sinal ${signal}` : ''})`);
  });
  child.unref();
  return { cmd: launch.cmd, version, args: launch.args.length, runtime: mode.kind };
}

function openMcpelauncher(mode = detectMcpelauncher()) {
  if (mode.kind === 'flatpak') {
    const child = spawn('flatpak', ['run', mode.appId || FLATPAK_ID], { detached: true, stdio: 'ignore' });
    child.once('error', (err) => log('error', `mcpelauncher: ${err.message}`));
    child.unref();
    return { cmd: 'flatpak', args: ['run', mode.appId || FLATPAK_ID] };
  }
  if (mode.kind === 'local') {
    const ui = mode.ui || path.join(path.dirname(mode.bin), 'mcpelauncher-ui-qt');
    const bin = fileExists(ui) ? ui : mode.bin;
    const env = runtimeEnv(mode);
    // Mesma base de dados usada pelo launch (login e jogo no mesmo perfil).
    const resolved = resolveBedrockData();
    const dataDir = (resolved && resolved.dataDir) || P.bedrockData;
    env.XDG_DATA_HOME = path.dirname(dataDir);
    if (mode.app) {
      env.QT_PLUGIN_PATH = [path.join(mode.app, 'lib/plugins'), mode.usr ? path.join(mode.usr, 'lib/plugins') : null]
        .filter((d) => d && dirExists(d)).join(':');
      env.QML_IMPORT_PATH = [path.join(mode.app, 'qml'), mode.usr ? path.join(mode.usr, 'lib/qml') : null]
        .filter((d) => d && dirExists(d)).join(':');
      env.QML2_IMPORT_PATH = env.QML_IMPORT_PATH;
      env.QTWEBENGINEPROCESS_PATH = path.join(mode.app, 'lib/libexec/QtWebEngineProcess');
      env.QTWEBENGINE_LOCALES_PATH = path.join(mode.app, 'translations/qtwebengine_locales');
      env.QTWEBENGINE_RESOURCES_PATH = path.join(mode.app, 'resources');
      env.QT_QPA_PLATFORMTHEME = 'gtk3';
      env.QT_QUICK_CONTROLS_HOVER_ENABLED = '1';
      env.QML_DISABLE_DISK_CACHE = '1';
      delete env.ALSA_CONFIG_PATH;
    }
    if (mode.shim && dirExists(mode.shim)) {
      env.LD_LIBRARY_PATH = [mode.shim, mode.lib, process.env.LD_LIBRARY_PATH || ''].filter(Boolean).join(':');
    }
    const args = mode.loader ? ['--library-path', mode.libPath, bin] : [];
    const cmd = mode.loader || bin;
    const child = spawn(cmd, args, { detached: true, stdio: 'ignore', env, cwd: mode.root });
    child.once('error', (err) => log('error', `mcpelauncher: ${err.message}`));
    child.unref();
    return { cmd, args };
  }
  throw new Error('mcpelauncher não encontrado.');
}

module.exports = {
  FLATPAK_ID, runtimeRoot, runtimePaths, flatpakInstalled, detectMcpelauncher, buildBedrockLaunch,
  listApks, importApk, createGenericApk, listBedrockVersions, externalBedrockDirs,
  resolveBedrockData, collectBedrockVersions, extractApk, launchBedrock, openMcpelauncher, explainBedrockError,
};
