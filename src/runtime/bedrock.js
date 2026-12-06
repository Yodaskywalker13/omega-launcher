// Bedrock: runtime embutido, APKs e mundos do mcpelauncher.
const fs = require('fs');
const path = require('path');
const os = require('os');
const { spawn, spawnSync, execFileSync } = require('child_process');
const { HOME, P, ensureDir, readJson, writeJson, fileExists, dirExists } = require('./paths');
const { log, pipeToLog } = require('./logs');

/* ---------------- Bedrock ---------------- */

function runtimeRoot() {
  const candidates = [
    process.env.MCPELAUNCHER_RUNTIME,
    process.resourcesPath ? path.join(process.resourcesPath, 'runtime') : null,
    path.join(__dirname, '..', 'assets', 'runtime'),
    path.join(HOME, '.local/opt/appimages/mcpelauncher/usr'),
  ].filter(Boolean);
  return candidates.find((d) => fileExists(path.join(d, 'mcpelauncher-client')) || fileExists(path.join(d, 'bin', 'mcpelauncher-client'))) || null;
}

function runtimePaths(root) {
  const atRoot = fileExists(path.join(root, 'mcpelauncher-client'));
  return {
    bin: atRoot ? path.join(root, 'mcpelauncher-client') : path.join(root, 'bin', 'mcpelauncher-client'),
    lib: dirExists(path.join(root, 'lib')) ? path.join(root, 'lib') : path.join(root, 'usr', 'lib'),
    root,
  };
}

function listApks() {
  return fs.readdirSync(P.apks).filter((f) => /\.apk$/i.test(f)).map((f) => ({
    name: f, path: path.join(P.apks, f), size: fs.statSync(path.join(P.apks, f)).size,
  }));
}

function importApk(src) {
  if (!src || !fileExists(src)) throw new Error('APK não encontrado');
  const dest = path.join(P.apks, path.basename(src));
  if (!fileExists(dest)) fs.copyFileSync(src, dest);
  log('info', `APK importado: ${dest}`);
  return dest;
}

function createGenericApk() {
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

// Instalações do mcpelauncher já existentes na máquina (odd local e flatpak)
function externalBedrockDirs() {
  return [
    process.env.MCPE_DATA_DIR,
    path.join(HOME, '.local/share/mcpelauncher'),
    path.join(HOME, '.var/app/io.mrarm.mcpelauncher/data/mcpelauncher'),
  ].filter((d) => d && dirExists(d));
}

function resolveBedrockData(inst) {
  const candidates = [inst && inst.dataDir, P.bedrockData, ...externalBedrockDirs()].filter(Boolean);
  for (const dir of candidates) {
    const versions = listBedrockVersions(dir);
    if (versions.length) {
      const version = inst && inst.bedrockVersion && versions.includes(inst.bedrockVersion) ? inst.bedrockVersion : versions[0];
      return { dataDir: dir, version, gameDir: path.join(dir, 'versions', version) };
    }
  }
  return null;
}

// Traduz erros conhecidos do runtime Bedrock em orientação acionável.
function explainBedrockError(line) {
  const text = String(line || '');
  if (/pthread_sigmask|undefined symbol/i.test(text)) {
    return 'Bedrock incompatível com o runtime embutido (bug upstream: pthread_sigmask). Atualize o mcpelauncher ou use uma versão compatível.';
  }
  if (/error while loading shared libraries/i.test(text)) {
    const m = text.match(/error while loading shared libraries:?\s*([^:\s]+)/i);
    return `Biblioteca ausente no runtime: ${m ? m[1] : 'desconhecida'}.`;
  }
  if (/Permission denied/i.test(text)) return 'Runtime sem permissão de execução.';
  return null;
}

function launchBedrock(inst) {
  const root = runtimeRoot();
  if (!root) {
    log('error', 'Runtime Bedrock não encontrado');
    throw new Error('Runtime Bedrock não está embutido neste build');
  }
  const { bin, lib } = runtimePaths(root);

  // 1) onde ficam as versões: Omega, instância, ou uma instalação mcpelauncher existente
  const ownData = P.bedrockData;
  let dataDir = null;
  let version = null;
  const resolved = resolveBedrockData(inst);
  if (resolved) ({ dataDir, version } = resolved);

  // 2) sem versão: extrai o APK importado com o extrator oficial
  if (!version) {
    const apk = inst.apk && fileExists(inst.apk) ? inst.apk : (listApks()[0] || {}).path;
    if (!apk) {
      log('error', 'Bedrock: nenhum APK importado');
      throw new Error('Importe um APK do Minecraft Bedrock primeiro');
    }
    dataDir = ownData;
    const name = path.basename(apk, path.extname(apk)).replace(/[^\w.\-]+/g, '_');
    const dest = path.join(dataDir, 'versions', name);
    const extractor = path.join(path.dirname(bin), 'mcpelauncher-extract');
    log('info', `Extraindo ${path.basename(apk)} para ${dest}`);
    const r = spawnSync(fileExists(extractor) ? extractor : bin, fileExists(extractor) ? [apk, dest] : ['--import-file-path', apk], {
      env: { ...process.env, APPDIR: root, LD_LIBRARY_PATH: [lib, process.env.LD_LIBRARY_PATH || ''].filter(Boolean).join(':') },
      cwd: root, encoding: 'utf8', timeout: 10 * 60 * 1000,
    });
    if (r.stdout) r.stdout.split('\n').filter(Boolean).forEach((l) => log('game', l));
    if (r.stderr) r.stderr.split('\n').filter(Boolean).forEach((l) => log('game-err', l));
    const extracted = listBedrockVersions(dataDir);
    if (!extracted.length) throw new Error('Não foi possível extrair o APK (veja os logs)');
    version = inst.bedrockVersion && extracted.includes(inst.bedrockVersion) ? inst.bedrockVersion : extracted[0];
  }

  const gameDir = path.join(dataDir, 'versions', version);
  const cacheDir = ensureDir(path.join(dataDir, 'cache'));
  const env = { ...process.env };
  env.APPDIR = root;
  env.LD_LIBRARY_PATH = [lib, env.LD_LIBRARY_PATH || ''].filter(Boolean).join(':');
  const args = ['--game-dir', gameDir, '--data-dir', dataDir, '--cache-dir', cacheDir];
  log('info', `Iniciando Bedrock ${version} (${dataDir})`);
  const child = spawn(bin, args, { env, cwd: root, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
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
  return { cmd: 'mcpelauncher-client', version, args: args.length };
}

module.exports = {
  runtimeRoot, runtimePaths, listApks, importApk, createGenericApk,
  listBedrockVersions, externalBedrockDirs, resolveBedrockData, launchBedrock,
  explainBedrockError,
};
