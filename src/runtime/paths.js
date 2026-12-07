// Caminhos e utilitários de arquivos do Omega Launcher.
const fs = require('fs');
const path = require('path');
const os = require('os');

const HOME = os.homedir();
const DATA = path.join(HOME, '.local/share/omega-launcher');
const P = {
  data: DATA,
  store: path.join(DATA, 'instances.json'),
  config: path.join(DATA, 'config.json'),
  profile: path.join(DATA, 'profile.json'),
  googleAuth: path.join(DATA, 'google.json'),
  cache: path.join(DATA, 'cache'),
  versions: path.join(DATA, 'versions'),
  libraries: path.join(DATA, 'libraries'),
  assets: path.join(DATA, 'assets'),
  bedrock: path.join(DATA, 'bedrock'),
  bedrockGame: path.join(DATA, 'bedrock', 'game'),
  bedrockData: path.join(DATA, 'bedrock', 'data'),
  bedrockCache: path.join(DATA, 'bedrock', 'cache'),
  apks: path.join(DATA, 'bedrock', 'apks'),
  logs: path.join(DATA, 'logs'),
  forge: path.join(DATA, 'forge'),
  runtimes: path.join(DATA, 'runtimes'),
};
const LOG_FILE = path.join(P.logs, 'launcher.log');

function ensureDir(d) {
  fs.mkdirSync(d, { recursive: true });
  return d;
}

function readJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; }
}

function writeJson(file, data) {
  ensureDir(path.dirname(file));
  fs.writeFileSync(file, JSON.stringify(data, null, 2));
}

function fileExists(f) {
  try { return fs.statSync(f).isFile(); } catch { return false; }
}

function dirExists(f) {
  try { return fs.statSync(f).isDirectory(); } catch { return false; }
}

function dirSize(dir) {
  if (!dirExists(dir)) return 0;
  let total = 0;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, entry.name);
    try {
      if (entry.isDirectory()) total += dirSize(p);
      else if (entry.isFile()) total += fs.statSync(p).size;
    } catch { /* arquivo sumiu no meio: ignora */ }
  }
  return total;
}

module.exports = {
  HOME, DATA, P, LOG_FILE, ensureDir, readJson, writeJson, fileExists, dirExists, dirSize,
};
