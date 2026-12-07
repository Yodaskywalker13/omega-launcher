// Mundos Java (saves por instância) e Bedrock (minecraftWorlds do mcpelauncher).
const fs = require('fs');
const path = require('path');
const { P, readJson, fileExists, dirExists, dirSize } = require('./paths');
const { externalBedrockDirs } = require('./bedrock');
const { listPrismInstances } = require('./prism');

function mtimeMs(file) {
  try { return fs.statSync(file).mtimeMs; } catch { return 0; }
}

function modifiedIso(ms) {
  return ms ? new Date(ms).toISOString() : null;
}

// Procura diretórios "minecraftWorlds" até 4 níveis abaixo da raiz.
function findMinecraftWorlds(root, maxDepth = 4, depth = 0, found = [], seen = new Set()) {
  if (!root || !dirExists(root)) return found;
  let real = root;
  try { real = fs.realpathSync(root); } catch { /* usa o caminho original */ }
  if (seen.has(real)) return found;
  seen.add(real);

  let entries;
  try { entries = fs.readdirSync(root, { withFileTypes: true }); } catch { return found; }
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const full = path.join(root, entry.name);
    if (entry.name === 'minecraftWorlds') {
      found.push(full);
    } else if (depth < maxDepth) {
      findMinecraftWorlds(full, maxDepth, depth + 1, found, seen);
    }
  }
  return found;
}

function javaWorlds(dataDir, withSize) {
  const storeFile = dataDir === P.data ? P.store : path.join(dataDir, 'instances.json');
  const store = readJson(storeFile, { instances: [] });
  const sources = (store.instances || [])
    .filter((inst) => inst.edition === 'Java')
    .map((inst) => ({ id: inst.id, saves: path.join(dataDir, 'instances', inst.id, 'game', 'saves') }));
  // Instâncias do Prism só entram quando lemos os dados reais do Omega.
  if (dataDir === P.data) {
    for (const inst of listPrismInstances()) {
      sources.push({ id: inst.id, saves: path.join(inst.gameDir, 'saves') });
    }
  }
  const worlds = [];
  for (const source of sources) {
    const saves = source.saves;
    if (!dirExists(saves)) continue;
    let entries;
    try { entries = fs.readdirSync(saves, { withFileTypes: true }); } catch { continue; }
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const worldPath = path.join(saves, entry.name);
      const levelDat = path.join(worldPath, 'level.dat');
      const item = {
        id: `java:${source.id}:${entry.name}`,
        name: entry.name,
        edition: 'Java',
        instanceId: source.id,
        path: worldPath,
        modified: modifiedIso(mtimeMs(levelDat) || mtimeMs(worldPath)),
      };
      if (withSize) item.size = dirSize(worldPath);
      worlds.push(item);
    }
  }
  return worlds;
}

function bedrockWorlds(dataDirs, withSize) {
  const worlds = [];
  const seenDirs = new Set();
  for (const dataDir of dataDirs) {
    if (!dataDir) continue;
    let real = dataDir;
    try { real = fs.realpathSync(dataDir); } catch { /* usa o caminho original */ }
    if (seenDirs.has(real)) continue;
    seenDirs.add(real);

    for (const root of findMinecraftWorlds(dataDir)) {
      let entries;
      try { entries = fs.readdirSync(root, { withFileTypes: true }); } catch { continue; }
      for (const entry of entries) {
        if (!entry.isDirectory()) continue;
        const worldPath = path.join(root, entry.name);
        const nameFile = path.join(worldPath, 'levelname.txt');
        let name = entry.name;
        try {
          const text = fs.readFileSync(nameFile, 'utf8').trim();
          if (text) name = text;
        } catch { /* usa o nome da pasta */ }
        const iconFile = path.join(worldPath, 'world_icon.jpeg');
        const item = {
          id: `bedrock:${dataDir}:${entry.name}`,
          name,
          edition: 'Bedrock',
          path: worldPath,
          modified: modifiedIso(mtimeMs(nameFile) || mtimeMs(worldPath)),
        };
        if (fileExists(iconFile)) item.icon = iconFile;
        if (withSize) item.size = dirSize(worldPath);
        worlds.push(item);
      }
    }
  }
  return worlds;
}

function listWorlds({ withSize = false, dataDir = P.data, bedrockDirs } = {}) {
  const dirs = (bedrockDirs || [P.bedrockData, ...externalBedrockDirs()]).filter(Boolean);
  return [
    ...javaWorlds(dataDir, withSize),
    ...bedrockWorlds(dirs, withSize),
  ];
}

module.exports = { listWorlds, findMinecraftWorlds };
