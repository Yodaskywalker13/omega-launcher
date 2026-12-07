const test = require('node:test');
const assert = require('node:assert');
const {
  providerForLoader, curseforgeLoaderType, curseforgeHeaders,
  buildCurseforgeSearchUrl, buildCurseforgeFilesUrl,
  normalizeModrinthHit, normalizeCurseforgeMod, pickCurseforgeFile,
  curseforgeRequiredDependencies, normalizeCurseforgeFile,
} = require('../src/runtime/providers');

test('cada loader usa a fonte oficial do seu ecossistema', () => {
  assert.strictEqual(providerForLoader('fabric'), 'modrinth');
  assert.strictEqual(providerForLoader('quilt'), 'modrinth');
  assert.strictEqual(providerForLoader('forge'), 'curseforge');
  assert.strictEqual(providerForLoader('neoforge'), 'curseforge');
  assert.strictEqual(providerForLoader('vanilla'), null);
});

test(' curseforgeLoaderType mapeia os loaders', () => {
  assert.strictEqual(curseforgeLoaderType('forge'), 1);
  assert.strictEqual(curseforgeLoaderType('fabric'), 4);
  assert.strictEqual(curseforgeLoaderType('quilt'), 5);
  assert.strictEqual(curseforgeLoaderType('neoforge'), 6);
  assert.strictEqual(curseforgeLoaderType('vanilla'), null);
});

test('curseforgeHeaders exige API key', () => {
  assert.throws(() => curseforgeHeaders(null), /API key/);
  assert.deepStrictEqual(curseforgeHeaders('chave'), { Accept: 'application/json', 'x-api-key': 'chave' });
});

test('buildCurseforgeSearchUrl monta filtros de jogo, loader e versão', () => {
  const url = new URL(buildCurseforgeSearchUrl({
    query: 'jei', gameVersion: '1.20.1', loader: 'forge', limit: 12, offset: 24,
  }));
  assert.strictEqual(url.origin + url.pathname, 'https://api.curseforge.com/v1/mods/search');
  assert.strictEqual(url.searchParams.get('gameId'), '432');
  assert.strictEqual(url.searchParams.get('classId'), '6');
  assert.strictEqual(url.searchParams.get('searchFilter'), 'jei');
  assert.strictEqual(url.searchParams.get('gameVersion'), '1.20.1');
  assert.strictEqual(url.searchParams.get('modLoaderType'), '1');
  assert.strictEqual(url.searchParams.get('pageSize'), '12');
  assert.strictEqual(url.searchParams.get('index'), '24');
});

test('buildCurseforgeFilesUrl aponta para os arquivos do mod', () => {
  const url = new URL(buildCurseforgeFilesUrl(238222, { gameVersion: '1.20.1', loader: 'forge' }));
  assert.strictEqual(url.pathname, '/v1/mods/238222/files');
  assert.strictEqual(url.searchParams.get('gameVersion'), '1.20.1');
  assert.strictEqual(url.searchParams.get('modLoaderType'), '1');
});

test('normaliza resultados dos dois provedores', () => {
  const modrinth = normalizeModrinthHit({
    project_id: 'abc', slug: 'jei', title: 'JEI', description: 'Receitas',
    icon_url: 'https://i/jei.png', downloads: 1000, project_type: 'mod', categories: ['fabric'],
  });
  assert.deepStrictEqual(
    { id: modrinth.id, provider: modrinth.provider, title: modrinth.title, downloads: modrinth.downloads },
    { id: 'abc', provider: 'modrinth', title: 'JEI', downloads: 1000 },
  );

  const curseforge = normalizeCurseforgeMod({
    id: 238222, slug: 'jei', name: 'JEI', summary: 'Receitas',
    logo: { thumbnailUrl: 'https://i/jei.png' }, downloadCount: 2000,
    categories: [{ name: 'Forge' }],
  });
  assert.strictEqual(curseforge.id, '238222');
  assert.strictEqual(curseforge.provider, 'curseforge');
  assert.strictEqual(curseforge.title, 'JEI');
  assert.strictEqual(curseforge.downloads, 2000);
  assert.deepStrictEqual(curseforge.categories, ['Forge']);
});

test('pickCurseforgeFile prefere release compatível e com download', () => {
  const files = [
    { id: 1, fileDate: '2024-01-01', gameVersions: ['1.20.1', 'Forge'], releaseType: 2, downloadUrl: 'https://a' },
    { id: 2, fileDate: '2024-05-01', gameVersions: ['1.20.1', 'Forge'], releaseType: 1, downloadUrl: 'https://b' },
    { id: 3, fileDate: '2024-06-01', gameVersions: ['1.21', 'Forge'], releaseType: 1, downloadUrl: 'https://c' },
    { id: 4, fileDate: '2024-07-01', gameVersions: ['1.20.1', 'Forge'], releaseType: 1, downloadUrl: null },
  ];
  assert.strictEqual(pickCurseforgeFile(files, { gameVersion: '1.20.1' }).id, 2);
  assert.strictEqual(pickCurseforgeFile(files, { gameVersion: '1.21' }).id, 3);
  assert.strictEqual(pickCurseforgeFile([], {}), null);
});

test('dependências obrigatórias do CurseForge viram o formato interno', () => {
  const deps = curseforgeRequiredDependencies({
    dependencies: [
      { modId: 111, relationType: 3 },
      { modId: 222, relationType: 2 },
      { modId: 333, relationType: 3 },
    ],
  });
  assert.deepStrictEqual(deps, [
    { project_id: '111', dependency_type: 'required' },
    { project_id: '333', dependency_type: 'required' },
  ]);
});

test('normalizeCurseforgeFile gera versão instalável', () => {
  const version = normalizeCurseforgeFile({
    id: 9, displayName: 'JEI 1.0', fileName: 'jei-1.0.jar', downloadUrl: 'https://cdn/jei.jar',
    dependencies: [{ modId: 111, relationType: 3 }],
  }, 238222);
  assert.strictEqual(version.id, '9');
  assert.strictEqual(version.project_id, '238222');
  assert.strictEqual(version.version_number, 'JEI 1.0');
  assert.deepStrictEqual(version.files, [{ filename: 'jei-1.0.jar', url: 'https://cdn/jei.jar', primary: true }]);
  assert.deepStrictEqual(version.dependencies, [{ project_id: '111', dependency_type: 'required' }]);
});
