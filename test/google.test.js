const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const {
  GOOGLE_DEVICE_URL, GOOGLE_TOKEN_URL, GOOGLE_USERINFO_URL,
  buildGoogleDeviceRequest, buildGoogleTokenRequest, buildGoogleRefreshRequest,
  buildGoogleUserinfoRequest, pollGoogleToken, setGoogleClientConfig,
} = require('../src/runtime/google');

test('monta o device code do Google', () => {
  const req = buildGoogleDeviceRequest('client-id');
  assert.strictEqual(req.url, GOOGLE_DEVICE_URL);
  assert.strictEqual(req.method, 'POST');
  const body = new URLSearchParams(req.body);
  assert.strictEqual(body.get('client_id'), 'client-id');
  assert.strictEqual(body.get('scope'), 'openid email profile');
});

test('monta token e refresh do Google (com secret opcional)', () => {
  const token = buildGoogleTokenRequest('cid', 'device', 'secret');
  assert.strictEqual(token.url, GOOGLE_TOKEN_URL);
  const tokenBody = new URLSearchParams(token.body);
  assert.strictEqual(tokenBody.get('grant_type'), 'urn:ietf:params:oauth:grant-type:device_code');
  assert.strictEqual(tokenBody.get('device_code'), 'device');
  assert.strictEqual(tokenBody.get('client_secret'), 'secret');

  const refresh = buildGoogleRefreshRequest('cid', 'refresh');
  const refreshBody = new URLSearchParams(refresh.body);
  assert.strictEqual(refreshBody.get('grant_type'), 'refresh_token');
  assert.strictEqual(refreshBody.get('refresh_token'), 'refresh');
  assert.strictEqual(refreshBody.get('client_secret'), null);
});

test('monta a requisição de userinfo', () => {
  const req = buildGoogleUserinfoRequest('token');
  assert.strictEqual(req.url, GOOGLE_USERINFO_URL);
  assert.strictEqual(req.headers.Authorization, 'Bearer token');
});

test('setGoogleClientConfig grava e preserva outras chaves', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'omega-google-'));
  const file = path.join(tmp, 'config.json');
  try {
    fs.writeFileSync(file, JSON.stringify({ curseforgeApiKey: 'k' }));
    setGoogleClientConfig({ clientId: 'id-1', clientSecret: 's-1' }, file);
    assert.deepStrictEqual(JSON.parse(fs.readFileSync(file, 'utf8')), {
      curseforgeApiKey: 'k', googleClientId: 'id-1', googleClientSecret: 's-1',
    });
    setGoogleClientConfig({ clientId: 'id-2', clientSecret: '' }, file);
    assert.deepStrictEqual(JSON.parse(fs.readFileSync(file, 'utf8')), {
      curseforgeApiKey: 'k', googleClientId: 'id-2',
    });
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('pollGoogleToken espera pending e grava o perfil', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'omega-google-'));
  const file = path.join(tmp, 'google.json');
  const calls = [];
  const json = (data, status = 200) => ({ ok: status >= 200 && status < 300, status, json: async () => data });
  const fetchImpl = async (url) => {
    calls.push(url);
    if (url === GOOGLE_TOKEN_URL) {
      const n = calls.filter((u) => u === GOOGLE_TOKEN_URL).length;
      if (n === 1) return json({ error: 'authorization_pending' }, 400);
      return json({ access_token: 'google-token', refresh_token: 'refresh', expires_in: 3600 });
    }
    if (url === GOOGLE_USERINFO_URL) {
      return json({ sub: 'sub-1', name: 'Jogador Google', email: 'jogador@exemplo.com', picture: 'https://p' });
    }
    return json({}, 404);
  };
  try {
    const stored = await pollGoogleToken({
      clientId: 'cid', deviceCode: 'device', interval: 1, expiresIn: 60,
      fetchImpl, sleep: async () => {}, now: () => 1000, file,
    });
    assert.strictEqual(stored.profile.name, 'Jogador Google');
    assert.strictEqual(stored.profile.email, 'jogador@exemplo.com');
    assert.strictEqual(stored.accessToken, 'google-token');
    const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
    assert.strictEqual(saved.profile.sub, 'sub-1');
    assert.strictEqual(fs.statSync(file).mode & 0o777, 0o600);
    assert.strictEqual(calls.filter((u) => u === GOOGLE_TOKEN_URL).length, 2);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
