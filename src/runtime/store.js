// Store: instâncias (Omega + Prism), propriedades e biblioteca do launcher.
const fs = require('fs');
const path = require('path');
const os = require('os');
const { execFileSync } = require('child_process');
const { P, ensureDir, readJson, writeJson, fileExists, dirExists, dirSize } = require('./paths');
const { log } = require('./logs');
const { listVersions } = require('./java');
const { listApks, listBedrockVersions, externalBedrockDirs, resolveBedrockData, detectMcpelauncher, collectBedrockVersions } = require('./bedrock');
const { listWorlds } = require('./worlds');
const { prismRoot, listPrismInstances, findPrismInstance } = require('./prism');

function init() {
  for (const d of [P.data, P.cache, P.versions, P.libraries, P.assets, P.apks, P.logs, P.forge, P.runtimes,
    path.join(P.assets, 'indexes'), path.join(P.assets, 'objects'),
    P.bedrockGame, P.bedrockData, P.bedrockCache]) ensureDir(d);
  if (!fileExists(P.store)) writeJson(P.store, { instances: defaultInstances() });
}

function defaultInstances() {
  return [
    {
      id: 'omega-java', name: 'Overworld', subtitle: 'Minecraft Java · motor próprio do Omega',
      edition: 'Java', family: 'java', cover: 'overworld', badge: 'JAVA',
      version: '26.3', player: 'Omega',
    },
    {
      id: 'omega-bedrock', name: 'Bedrock Edition', subtitle: 'Minecraft Bedrock · mcpelauncher',
      edition: 'Bedrock', family: 'bedrock', cover: 'bedrock', badge: 'BEDROCK',
      apk: null, imported: false,
    },
  ];
}

function storedInstances() {
  const store = readJson(P.store, { instances: [] });
  return store.instances || [];
}

function allInstances() {
  return [...storedInstances(), ...listPrismInstances()];
}

function instanceInfo(instanceId) {
  return allInstances().find((i) => i.id === instanceId) || null;
}

function instanceGameDir(instanceId) {
  const inst = instanceInfo(instanceId);
  if (inst && inst.source === 'prism') return ensureDir(inst.gameDir);
  return ensureDir(path.join(P.data, 'instances', instanceId, 'game'));
}

function instanceLoader(inst) {
  if (!inst) return null;
  if (inst.source === 'prism' || inst.source === 'adopted') return inst.loader || 'vanilla';
  const meta = readJson(path.join(P.versions, inst.version || '26.3', 'installed.json'), {});
  return meta.loader || 'vanilla';
}

// Adota uma instância do Prism: copia o diretório do jogo e passa a gerenciá-la
// com os motores do Omega (o Prism deixa de ser necessário para jogar).
function adoptPrismInstance(instanceId, { copy = true, dataDir = P.data, prismRootDir } = {}) {
  const prismInst = findPrismInstance(instanceId, prismRootDir);
  if (!prismInst) throw new Error('Instância do Prism não encontrada');
  const storeFile = dataDir === P.data ? P.store : path.join(dataDir, 'instances.json');
  const store = readJson(storeFile, { instances: defaultInstances() });
  const id = `omega-${String(prismInst.prismId).toLowerCase().replace(/[^\w.-]+/g, '-')}`;
  const existing = (store.instances || []).find((i) => i.id === id);
  if (existing) return { ...existing, already: true };
  const gameDir = path.join(dataDir, 'instances', id, 'game');
  if (copy && dirExists(prismInst.gameDir)) {
    ensureDir(path.dirname(gameDir));
    log('info', `Adotando ${prismInst.name}: copiando ${prismInst.gameDir} -> ${gameDir}...`);
    fs.cpSync(prismInst.gameDir, gameDir, { recursive: true, force: true, errorOnExist: false });
  } else {
    ensureDir(gameDir);
  }
  const entry = {
    id,
    name: prismInst.name,
    edition: 'Java',
    family: 'java',
    source: 'adopted',
    origin: 'prism',
    version: prismInst.version,
    loader: prismInst.loader,
    loaderVersion: prismInst.loaderVersion,
    memory: '4G',
    badge: 'OMEGA',
    adoptedAt: new Date().toISOString(),
  };
  store.instances = [...(store.instances || []), entry];
  writeJson(storeFile, store);
  log('info', `Instância adotada do Prism: ${prismInst.name} (${id}, ${prismInst.loader} ${prismInst.version || '?'})`);
  return entry;
}

function instanceDetails(instanceId) {
  const inst = instanceInfo(instanceId);
  if (!inst) throw new Error('Instância não encontrada');

  if (inst.edition === 'Bedrock') {
    const resolved = resolveBedrockData(inst);
    const apk = listApks()[0] || null;
    const worlds = listWorlds({ withSize: true }).filter((w) => w.edition === 'Bedrock');
    return {
      id: inst.id, name: inst.name, edition: 'Bedrock',
      version: resolved ? resolved.version : null,
      dataDir: resolved ? resolved.dataDir : null,
      gameDir: resolved ? resolved.gameDir : null,
      apk: apk ? { name: apk.name, size: apk.size } : null,
      worlds,
    };
  }

  if (inst.source === 'prism') {
    const { listMods } = require('./mods');
    const mods = listMods(instanceId);
    const worlds = listWorlds({ withSize: true }).filter((w) => w.instanceId === inst.id);
    return {
      id: inst.id, name: inst.name, edition: 'Java', source: 'prism',
      version: inst.version,
      loader: inst.loader || 'vanilla',
      loaderVersion: inst.loaderVersion || null,
      javaMajor: null, javaComponent: null,
      mods: mods.length,
      sizeBytes: dirSize(inst.gameDir),
      gameDir: inst.gameDir,
      worlds,
    };
  }

  const id = inst.version || '26.3';
  const meta = readJson(path.join(P.versions, id, 'installed.json'), {});
  const gameDir = path.join(P.data, 'instances', inst.id, 'game');
  const { listMods } = require('./mods');
  const mods = listMods(instanceId);
  const worlds = listWorlds({ withSize: true }).filter((w) => w.instanceId === inst.id);
  return {
    id: inst.id, name: inst.name, edition: inst.edition || 'Java', source: inst.source || 'omega',
    version: id,
    loader: inst.loader || meta.loader || 'vanilla',
    loaderVersion: inst.loaderVersion || meta.loaderVersion || null,
    javaMajor: meta.javaMajor || null,
    javaComponent: meta.javaComponent || null,
    mods: mods.length,
    sizeBytes: dirSize(gameDir) + dirSize(path.join(P.versions, id)),
    gameDir,
    worlds,
  };
}

function uploadBedrockFiles(instanceId, kind, files) {
  const inst = instanceInfo(instanceId);
  if (!inst) throw new Error('Instância não encontrada');
  const resolved = resolveBedrockData(inst);
  const dataDir = resolved ? resolved.dataDir : P.bedrockData;
  const mojang = path.join(dataDir, 'games', 'com.mojang');
  const roots = {
    resource: path.join(mojang, 'resource_packs'),
    addon: path.join(mojang, 'behavior_packs'),
  };

  const installed = [];
  for (const file of files || []) {
    if (!fileExists(file)) continue;
    const base = path.basename(file, path.extname(file)).replace(/[^\w.\- ]+/g, '_');
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'omega-pack-'));
    try {
      if (/\.(zip|mcpack|mcaddon)$/i.test(file)) execFileSync('unzip', ['-qo', file, '-d', tmp]);
      else fs.copyFileSync(file, path.join(tmp, path.basename(file)));

      for (const entry of fs.readdirSync(tmp)) {
        const src = path.join(tmp, entry);
        // classifica pelo manifest do pack (resources = resource pack, data = behavior/addon)
        let target = kind;
        const manifest = readJson(path.join(src, 'manifest.json'), null);
        if (manifest && Array.isArray(manifest.modules)) {
          const types = manifest.modules.map((m) => m.type).filter(Boolean);
          if (types.includes('resources')) target = 'resource';
          else if (types.includes('data')) target = 'addon';
        }
        const destRoot = ensureDir(roots[target] || roots.addon);
        const dest = path.join(destRoot, entry);
        fs.rmSync(dest, { recursive: true, force: true });
        fs.cpSync(src, dest, { recursive: true });
        installed.push(dest);
      }
      log('info', `Pacote Bedrock instalado: ${path.basename(file)} (${installed.length})`);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  }
  return installed;
}

function getLibrary() {
  init();
  const bedrockVersions = collectBedrockVersions([P.bedrockData, ...externalBedrockDirs()]);
  const instances = allInstances().map((i) => {
    if (i.source === 'prism') {
      return {
        ...i,
        installed: true,
        loader: i.loader || 'vanilla',
        loaderVersion: i.loaderVersion || null,
        subtitle: i.subtitle || `Prism · Java ${i.version || '?'}`,
      };
    }
    if (i.source === 'adopted') {
      const meta = readJson(path.join(P.versions, i.version || '', 'installed.json'), null);
      return {
        ...i,
        gameDir: path.join(P.data, 'instances', i.id, 'game'),
        loader: i.loader || (meta && meta.loader) || 'vanilla',
        loaderVersion: i.loaderVersion || (meta && meta.loaderVersion) || null,
        subtitle: `Adotada do Prism · Java ${i.version || '?'}${i.loader && i.loader !== 'vanilla' ? ` · ${i.loader}` : ''}`,
        badge: 'OMEGA',
        installed: !!meta,
        needsInstall: !meta,
      };
    }
    const meta = i.edition === 'Java'
      ? readJson(path.join(P.versions, i.version || '26.3', 'installed.json'), null)
      : null;
    const loader = meta && meta.loader && meta.loader !== 'vanilla' ? ` · ${meta.loader}` : '';
    const bedVer = i.bedrockVersion && bedrockVersions.some((b) => b.version === i.bedrockVersion)
      ? i.bedrockVersion
      : (bedrockVersions[0] || {}).version;
    return {
      ...i,
      source: 'omega',
      loader: meta ? (meta.loader || 'vanilla') : null,
      loaderVersion: meta ? (meta.loaderVersion || null) : null,
      bedrockVersion: bedVer || i.bedrockVersion || null,
      subtitle: i.edition === 'Java'
        ? `Java ${i.version || '26.3'}${loader} · motor do Omega`
        : (bedVer ? `Bedrock ${bedVer} · mcpelauncher` : 'Bedrock · importe um APK'),
      badge: i.edition === 'Java' ? 'JAVA' : 'BEDROCK',
      installed: i.edition !== 'Java' || !!meta,
    };
  });
  const apks = listApks();
  const worlds = listWorlds();
  const root = prismRoot();
  const runtime = detectMcpelauncher();
  return {
    instances,
    worlds,
    servers: require('../servers.js'),
    apks,
    bedrockVersions,
    bedrockRuntime: { kind: runtime.kind, appId: runtime.appId || null },
    prism: { root, available: !!root },
    versions: listVersions(40),
    counts: {
      bedrock: instances.filter((i) => i.edition === 'Bedrock').length,
      java: instances.filter((i) => i.edition === 'Java').length,
      worlds: worlds.length,
      prism: instances.filter((i) => i.source === 'prism').length,
    },
  };
}

module.exports = {
  defaultInstances, init, allInstances, instanceInfo, instanceGameDir, instanceLoader,
  adoptPrismInstance, instanceDetails, uploadBedrockFiles, getLibrary,
};
