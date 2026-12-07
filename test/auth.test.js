const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const {
  DEVICE_CODE_URL, TOKEN_URL, XBL_URL, XSTS_URL, MC_LOGIN_URL, MC_PROFILE_URL,
  expiresAtFrom, tokenExpired, buildDeviceCodeRequest, buildTokenRequest,
  buildRefreshRequest, buildXblRequest, buildXstsRequest, buildMinecraftLoginRequest,
  writeAuth, readAuth, clearAuth, clearSession, pollForToken, setClientId,
} = require('../src/runtime/auth');

test('expiresAtFrom e tokenExpired usam margem de 5 minutos', () => {
  assert.strictEqual(expiresAtFrom(3600, 1000), 1000 + 3_600_000);
  assert.strictEqual(tokenExpired(1000 + 3_600_000, 1000, 0), false);
  assert.strictEqual(tokenExpired(1000 + 60_000, 1000), true); // faltam 60s
  assert.strictEqual(tokenExpired(null, 1000), true);
});

test('monta os corpos/URLs do device code e refresh', () => {
  const device = buildDeviceCodeRequest('client-id');
  assert.strictEqual(device.url, DEVICE_CODE_URL);
  assert.strictEqual(device.method, 'POST');
  const deviceBody = new URLSearchParams(device.body);
  assert.strictEqual(deviceBody.get('client_id'), 'client-id');
  assert.strictEqual(deviceBody.get('scope'), 'XboxLive.signin offline_access');

  const token = buildTokenRequest('client-id', 'device-code');
  assert.strictEqual(token.url, TOKEN_URL);
  const tokenBody = new URLSearchParams(token.body);
  assert.strictEqual(tokenBody.get('grant_type'), 'urn:ietf:params:oauth:grant-type:device_code');
  assert.strictEqual(tokenBody.get('device_code'), 'device-code');

  const refresh = buildRefreshRequest('client-id', 'refresh-token');
  const refreshBody = new URLSearchParams(refresh.body);
  assert.strictEqual(refreshBody.get('grant_type'), 'refresh_token');
  assert.strictEqual(refreshBody.get('refresh_token'), 'refresh-token');
});

test('monta os corpos da cadeia Xbox/Minecraft', () => {
  const xbl = buildXblRequest('msa-token');
  assert.strictEqual(xbl.url, XBL_URL);
  const xblBody = JSON.parse(xbl.body);
  assert.strictEqual(xblBody.Properties.RpsTicket, 'd=msa-token');
  assert.strictEqual(xblBody.RelyingParty, 'http://auth.xboxlive.com');
  assert.strictEqual(xbl.headers['x-xbl-contract-version'], '1');

  const xsts = buildXstsRequest('xbl-token');
  assert.strictEqual(xsts.url, XSTS_URL);
  const xstsBody = JSON.parse(xsts.body);
  assert.deepStrictEqual(xstsBody.Properties.UserTokens, ['xbl-token']);
  assert.strictEqual(xstsBody.RelyingParty, 'rp://api.minecraftservices.com/');

  const login = buildMinecraftLoginRequest('xsts-token', 'uhs-123');
  assert.strictEqual(login.url, MC_LOGIN_URL);
  assert.strictEqual(JSON.parse(login.body).identityToken, 'XBL3.0 x=uhs-123;xsts-token');
});

test('auth.json é gravado com permissão 0600', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'omega-auth-'));
  const file = path.join(tmp, 'auth.json');
  try {
    writeAuth({ clientId: 'cid', accessToken: 'token' }, file);
    assert.strictEqual(fs.statSync(file).mode & 0o777, 0o600);
    assert.deepStrictEqual(readAuth(file), { clientId: 'cid', accessToken: 'token' });
    clearAuth(file);
    assert.strictEqual(fs.existsSync(file), false);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('clearSession apaga tokens e preserva o clientId', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'omega-auth-'));
  const file = path.join(tmp, 'auth.json');
  try {
    writeAuth({ clientId: 'cid', accessToken: 'token', profile: { id: '1', name: 'A' } }, file);
    clearSession(file);
    assert.deepStrictEqual(readAuth(file), { clientId: 'cid' });
    assert.strictEqual(fs.statSync(file).mode & 0o777, 0o600);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('setClientId preserva tokens e perfil existentes', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'omega-auth-'));
  const file = path.join(tmp, 'auth.json');
  try {
    writeAuth({ accessToken: 'token', profile: { id: '1', name: 'A' } }, file);
    setClientId('novo-client', file);
    assert.deepStrictEqual(readAuth(file), {
      accessToken: 'token', profile: { id: '1', name: 'A' }, clientId: 'novo-client',
    });
    assert.strictEqual(fs.statSync(file).mode & 0o777, 0o600);
    setClientId('', file);
    assert.strictEqual(readAuth(file).clientId, undefined);
    assert.strictEqual(readAuth(file).accessToken, 'token');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('pollForToken espera authorization_pending e conclui a cadeia', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'omega-auth-'));
  const authFile = path.join(tmp, 'auth.json');
  const calls = [];
  const json = (data, status = 200) => ({
    ok: status >= 200 && status < 300,
    status,
    json: async () => data,
  });
  const fetchImpl = async (url, options = {}) => {
    calls.push({ url, options });
    if (url === TOKEN_URL) {
      const tokenCalls = calls.filter((call) => call.url === TOKEN_URL).length;
      if (tokenCalls === 1) return json({ error: 'authorization_pending' }, 400);
      return json({ access_token: 'msa-token', refresh_token: 'refresh-1', expires_in: 3600 });
    }
    if (url === XBL_URL) return json({ Token: 'xbl-token', DisplayClaims: { xui: [{ uhs: 'uhs-1' }] } });
    if (url === XSTS_URL) return json({ Token: 'xsts-token', DisplayClaims: { xui: [{ uhs: 'uhs-1' }] } });
    if (url === MC_LOGIN_URL) return json({ access_token: 'mc-token', expires_in: 3600 });
    if (url === MC_PROFILE_URL) return json({ id: 'uuid-123', name: 'Jogador' });
    return json({}, 404);
  };

  try {
    const auth = await pollForToken({
      clientId: 'client-id',
      deviceCode: 'device-code',
      interval: 1,
      expiresIn: 60,
      fetchImpl,
      sleep: async () => {},
      authFile,
    });

    assert.strictEqual(auth.profile.name, 'Jogador');
    assert.strictEqual(auth.minecraftToken, 'mc-token');
    assert.strictEqual(readAuth(authFile).accessToken, 'msa-token');
    assert.strictEqual(calls.filter((call) => call.url === TOKEN_URL).length, 2);
    assert.deepStrictEqual(
      calls.map((call) => call.url).filter((url) => url !== TOKEN_URL),
      [XBL_URL, XSTS_URL, MC_LOGIN_URL, MC_PROFILE_URL],
    );
    assert.match(calls.find((call) => call.url === MC_PROFILE_URL).options.headers.Authorization, /^Bearer mc-token$/);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
