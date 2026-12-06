const test = require('node:test');
const assert = require('node:assert');
const { resolveModDependencies } = require('../src/runtime/mods');

function version(project, deps = []) {
  return {
    id: `${project}-version`,
    project_id: project,
    version_number: '1.0.0',
    dependencies: deps,
    files: [{ filename: `${project}.jar`, url: `https://exemplo.invalid/${project}.jar`, primary: true }],
  };
}

test('resolve dependências obrigatórias em ordem, com ciclo e tipos ignorados', async () => {
  const graph = {
    root: version('root', [
      { project_id: 'a', dependency_type: 'required' },
      { project_id: 'opcional', dependency_type: 'optional' },
      { project_id: 'embutido', dependency_type: 'embedded' },
      { project_id: 'incompativel', dependency_type: 'incompatible' },
    ]),
    a: version('a', [{ project_id: 'b', dependency_type: 'required' }]),
    b: version('b', [{ project_id: 'root', dependency_type: 'required' }]), // ciclo
  };
  const calls = [];
  const resolve = async (id, opts) => {
    calls.push({ id, opts });
    return graph[id] || null;
  };

  const result = await resolveModDependencies('root', {
    loader: 'fabric', version: '1.20.1', resolve, warn: () => {},
  });

  assert.deepStrictEqual(result.map((v) => v.project_id), ['b', 'a', 'root']);
  assert.deepStrictEqual(calls.map((c) => c.id), ['root', 'a', 'b']);
  assert.ok(calls.every((c) => c.opts.loader === 'fabric' && c.opts.version === '1.20.1'));
});

test('dependência sem versão compatível gera aviso e não derruba o mod raiz', async () => {
  const graph = {
    root: version('root', [{ project_id: 'sumiu', dependency_type: 'required' }]),
  };
  const warnings = [];
  const result = await resolveModDependencies('root', {
    loader: 'forge', version: '1.21', resolve: async (id) => graph[id] || null,
    warn: (msg) => warnings.push(msg),
  });

  assert.deepStrictEqual(result.map((v) => v.project_id), ['root']);
  assert.strictEqual(warnings.length, 1);
  assert.match(warnings[0], /incompatível/);
  assert.match(warnings[0], /sumiu/);
});

test('respeita a profundidade máxima de 8 níveis', async () => {
  const graph = {};
  for (let i = 0; i < 12; i++) {
    graph[`d${i}`] = version(`d${i}`, i < 11 ? [{ project_id: `d${i + 1}`, dependency_type: 'required' }] : []);
  }
  graph.root = version('root', [{ project_id: 'd0', dependency_type: 'required' }]);

  const result = await resolveModDependencies('root', {
    loader: 'fabric', version: '1.20.1', resolve: async (id) => graph[id] || null,
    warn: () => {},
  });

  const ids = result.map((v) => v.project_id);
  assert.strictEqual(ids[ids.length - 1], 'root');
  assert.ok(ids.includes('d7')); // 8 níveis de dependência
  assert.ok(!ids.includes('d8')); // nono nível fica de fora
});

test('aplica o teto de 30 versões sem perder o mod raiz', async () => {
  const deps = Array.from({ length: 40 }, (_, i) => ({
    project_id: `dep${i}`, dependency_type: 'required',
  }));
  const graph = { root: version('root', deps) };
  for (const dep of deps) graph[dep.project_id] = version(dep.project_id);

  const result = await resolveModDependencies('root', {
    loader: 'fabric', version: '1.20.1', resolve: async (id) => graph[id] || null,
    warn: () => {},
  });

  assert.strictEqual(result.length, 30);
  assert.strictEqual(result[result.length - 1].project_id, 'root');
  assert.strictEqual(new Set(result.map((v) => v.project_id)).size, 30);
});
