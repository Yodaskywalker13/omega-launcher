// Catálogo de mods: cada loader usa a fonte oficial do seu ecossistema.
// Fabric/Quilt -> Modrinth · Forge/NeoForge -> CurseForge.
const MODRINTH = 'modrinth';
const CURSEFORGE = 'curseforge';

const CURSEFORGE_GAME_ID = 432; // Minecraft
const CURSEFORGE_MOD_CLASS = 6;
const CURSEFORGE_BASE = 'https://api.curseforge.com/v1';

function providerForLoader(loader) {
  const l = String(loader || '').toLowerCase();
  if (l === 'fabric' || l === 'quilt') return MODRINTH;
  if (l === 'forge' || l === 'neoforge') return CURSEFORGE;
  return null;
}

// IDs de modLoaderType da API do CurseForge.
function curseforgeLoaderType(loader) {
  return ({ forge: 1, fabric: 4, quilt: 5, neoforge: 6 })[String(loader || '').toLowerCase()] || null;
}

function configApiKey(config = {}) {
  return process.env.CURSEFORGE_API_KEY || config.curseforgeApiKey || null;
}

function curseforgeHeaders(apiKey) {
  if (!apiKey) throw new Error('CurseForge exige uma API key: defina CURSEFORGE_API_KEY ou curseforgeApiKey em ~/.local/share/omega-launcher/config.json');
  return { Accept: 'application/json', 'x-api-key': apiKey };
}

function buildCurseforgeSearchUrl({ query = '', gameVersion, loader, limit = 20, offset = 0 } = {}) {
  const params = new URLSearchParams();
  params.set('gameId', String(CURSEFORGE_GAME_ID));
  params.set('classId', String(CURSEFORGE_MOD_CLASS));
  params.set('searchFilter', query);
  params.set('sortField', '2'); // popularidade
  params.set('sortOrder', 'desc');
  params.set('pageSize', String(limit));
  params.set('index', String(offset));
  if (gameVersion) params.set('gameVersion', gameVersion);
  const loaderType = curseforgeLoaderType(loader);
  if (loaderType) params.set('modLoaderType', String(loaderType));
  return `${CURSEFORGE_BASE}/mods/search?${params.toString()}`;
}

function buildCurseforgeFilesUrl(projectId, { gameVersion, loader } = {}) {
  const params = new URLSearchParams();
  if (gameVersion) params.set('gameVersion', gameVersion);
  const loaderType = curseforgeLoaderType(loader);
  if (loaderType) params.set('modLoaderType', String(loaderType));
  const qs = params.toString();
  return `${CURSEFORGE_BASE}/mods/${encodeURIComponent(projectId)}/files${qs ? `?${qs}` : ''}`;
}

function normalizeModrinthHit(hit) {
  return {
    id: String(hit.project_id || hit.id),
    provider: MODRINTH,
    slug: hit.slug || null,
    title: hit.title,
    description: hit.description || '',
    icon: hit.icon_url || null,
    downloads: hit.downloads || 0,
    projectType: hit.project_type || 'mod',
    categories: hit.categories || [],
  };
}

function normalizeCurseforgeMod(mod) {
  return {
    id: String(mod.id),
    provider: CURSEFORGE,
    slug: mod.slug || null,
    title: mod.name,
    description: mod.summary || '',
    icon: (mod.logo && mod.logo.thumbnailUrl) || null,
    downloads: mod.downloadCount || 0,
    projectType: 'mod',
    categories: (mod.categories || []).map((c) => c.name).filter(Boolean),
  };
}

function sortCurseforgeFiles(files) {
  return [...(files || [])].sort((a, b) => {
    const date = String(b.fileDate || '').localeCompare(String(a.fileDate || ''));
    if (date) return date;
    return Number(b.id || 0) - Number(a.id || 0);
  });
}

// Escolhe o arquivo mais recente compatível e que tenha download liberado.
function pickCurseforgeFile(files, { gameVersion } = {}) {
  const usable = (files || []).filter((f) => f && f.downloadUrl);
  const compatible = gameVersion
    ? usable.filter((f) => (f.gameVersions || []).includes(gameVersion))
    : usable;
  const pool = compatible.length ? compatible : usable;
  const releases = pool.filter((f) => f.releaseType === 1);
  return sortCurseforgeFiles(releases.length ? releases : pool)[0] || null;
}

// relationType 3 = dependência obrigatória.
function curseforgeRequiredDependencies(file) {
  return (file && file.dependencies || [])
    .filter((d) => d && d.relationType === 3 && d.modId)
    .map((d) => ({ project_id: String(d.modId), dependency_type: 'required' }));
}

function normalizeCurseforgeFile(file, projectId) {
  if (!file) return null;
  return {
    id: String(file.id),
    project_id: String(projectId),
    version_number: file.displayName || file.fileName,
    files: [{ filename: file.fileName, url: file.downloadUrl, primary: true }],
    dependencies: curseforgeRequiredDependencies(file),
  };
}

module.exports = {
  MODRINTH, CURSEFORGE, CURSEFORGE_GAME_ID, CURSEFORGE_MOD_CLASS,
  providerForLoader, curseforgeLoaderType, configApiKey, curseforgeHeaders,
  buildCurseforgeSearchUrl, buildCurseforgeFilesUrl,
  normalizeModrinthHit, normalizeCurseforgeMod, pickCurseforgeFile,
  curseforgeRequiredDependencies, normalizeCurseforgeFile,
};
