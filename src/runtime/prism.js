// Prism Launcher: instâncias Java, loaders e launch pela CLI oficial.
// O Omega usa o Prism como motor Java quando ele está instalado.
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const { HOME, readJson, fileExists, dirExists } = require('./paths');
const { log } = require('./logs');

const LOADER_COMPONENTS = [
  ['net.fabricmc.fabric-loader', 'fabric'],
  ['net.minecraftforge', 'forge'],
  ['net.neoforged', 'neoforge'],
  ['org.quiltmc.quilt-loader', 'quilt'],
];

function prismRoot({ env = process.env, home = HOME } = {}) {
  const candidates = [
    env.PRISM_ROOT,
    path.join(home, '.local/share/PrismLauncher'),
    path.join(home, '.var/app/org.prismlauncher.PrismLauncher/data/PrismLauncher'),
  ].filter(Boolean);
  return candidates.find((dir) => dirExists(path.join(dir, 'instances'))) || null;
}

// Lê o formato INI usado pelo instance.cfg do Prism.
function parseIni(text) {
  const out = {};
  let section = '';
  for (const raw of String(text || '').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#') || line.startsWith(';')) continue;
    const header = line.match(/^\[(.+)\]$/);
    if (header) { section = header[1]; continue; }
    const eq = line.indexOf('=');
    if (eq < 0) continue;
    const key = line.slice(0, eq).trim();
    let value = line.slice(eq + 1).trim();
    if (value.startsWith('"') && value.endsWith('"')) value = value.slice(1, -1);
    out[section ? `${section}.${key}` : key] = value;
  }
  return out;
}

// Resume mmc-pack.json: versão do Minecraft e loader.
function instanceSummary(mmcPack = {}) {
  const components = mmcPack.components || [];
  const find = (uid) => components.find((c) => c.uid === uid);
  const mc = find('net.minecraft');
  let loader = 'vanilla';
  let loaderVersion = null;
  for (const [uid, name] of LOADER_COMPONENTS) {
    const component = find(uid);
    if (component) {
      loader = name;
      loaderVersion = component.version || null;
      break;
    }
  }
  return { version: mc ? mc.version : null, loader, loaderVersion };
}

function listPrismInstances(root = prismRoot()) {
  if (!root) return [];
  const instancesDir = path.join(root, 'instances');
  if (!dirExists(instancesDir)) return [];
  const out = [];
  for (const entry of fs.readdirSync(instancesDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const instanceDir = path.join(instancesDir, entry.name);
    const cfgFile = path.join(instanceDir, 'instance.cfg');
    if (!fileExists(cfgFile)) continue;
    const cfg = parseIni(fs.readFileSync(cfgFile, 'utf8'));
    const summary = instanceSummary(readJson(path.join(instanceDir, 'mmc-pack.json'), {}));
    const gameDir = path.join(instanceDir, 'minecraft');
    out.push({
      id: `prism:${entry.name}`,
      prismId: entry.name,
      source: 'prism',
      edition: 'Java',
      name: cfg['General.name'] || entry.name,
      uuid: cfg['General.uuid'] || null,
      version: summary.version,
      loader: summary.loader,
      loaderVersion: summary.loaderVersion,
      instanceDir,
      gameDir,
      modsDir: path.join(gameDir, 'mods'),
      subtitle: `Prism · Java ${summary.version || '?'}${summary.loader !== 'vanilla' ? ` · ${summary.loader}` : ''}`,
      badge: 'PRISM',
    });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

function prismCommand({ env = process.env, exists = fileExists } = {}) {
  const bin = env.PRISM_BIN || ['/usr/bin/prismlauncher', '/usr/local/bin/prismlauncher'].find(exists);
  if (bin) return { cmd: bin, args: [] };
  return { cmd: 'flatpak', args: ['run', 'org.prismlauncher.PrismLauncher'] };
}

// Contas já configuradas no Prism (o client ID fica no accounts.json).
function prismAccounts(root = prismRoot()) {
  if (!root) return [];
  const data = readJson(path.join(root, 'accounts.json'), { accounts: [] });
  return (data.accounts || []).map((a) => ({
    name: a.profile && a.profile.name ? a.profile.name : null,
    uuid: a.profile && a.profile.id ? a.profile.id : null,
    clientId: a['msa-client-id'] || null,
  })).filter((a) => a.name);
}

function prismMicrosoftClientId(root = prismRoot()) {
  const account = prismAccounts(root).find((a) => a.clientId);
  return account ? account.clientId : null;
}

function findPrismInstance(instanceId, root = prismRoot()) {
  return listPrismInstances(root).find((i) => i.id === instanceId || i.prismId === instanceId) || null;
}

// Inicia uma instância do Prism (o Prism cuida de conta, Java e assets).
function launchPrismInstance(instanceId, { server, offline, profile, root } = {}) {
  const inst = findPrismInstance(instanceId, root);
  if (!inst) throw new Error(`Instância do Prism não encontrada: ${instanceId}`);
  const command = prismCommand();
  const args = [...command.args, '--launch', inst.prismId];
  if (server) args.push('--server', server);
  if (offline) args.push('--offline', offline);
  if (profile) args.push('--profile', profile);
  log('info', `Iniciando Prism: ${inst.name}${server ? ` (${server})` : ''}`);
  const child = spawn(command.cmd, args, { detached: true, stdio: 'ignore' });
  child.once('error', (err) => log('error', `prism: ${err.message}`));
  child.unref();
  return { cmd: command.cmd, instance: inst.prismId, args };
}

function openPrism() {
  const command = prismCommand();
  const child = spawn(command.cmd, command.args, { detached: true, stdio: 'ignore' });
  child.once('error', (err) => log('error', `prism: ${err.message}`));
  child.unref();
  return command;
}

module.exports = {
  LOADER_COMPONENTS, prismRoot, parseIni, instanceSummary, listPrismInstances,
  prismCommand, findPrismInstance, launchPrismInstance, openPrism,
  prismAccounts, prismMicrosoftClientId,
};
