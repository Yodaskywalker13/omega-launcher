// Login Microsoft/Xbox para Minecraft Java (device code, sem dependências).
const fs = require('fs');
const path = require('path');
const { P, ensureDir, readJson } = require('./paths');
const { log } = require('./logs');
const { events } = require('./events');

const DEVICE_CODE_URL = 'https://login.microsoftonline.com/consumers/oauth2/v2.0/devicecode';
const TOKEN_URL = 'https://login.microsoftonline.com/consumers/oauth2/v2.0/token';
const SCOPE = 'XboxLive.signin offline_access';
const XBL_URL = 'https://user.auth.xboxlive.com/user/authenticate';
const XSTS_URL = 'https://xsts.auth.xboxlive.com/xsts/authorize';
const MC_LOGIN_URL = 'https://api.minecraftservices.com/authentication/login_with_xbox';
const MC_PROFILE_URL = 'https://api.minecraftservices.com/minecraft/profile';
const AUTH_FILE = path.join(P.data, 'auth.json');
const EXPIRY_MARGIN = 5 * 60 * 1000;

function expiresAtFrom(expiresIn, now = Date.now()) {
  return now + (Number(expiresIn) || 0) * 1000;
}

function tokenExpired(expiresAt, now = Date.now(), marginMs = EXPIRY_MARGIN) {
  return !expiresAt || Number(expiresAt) <= now + marginMs;
}

function formRequest(url, params) {
  return {
    url,
    method: 'POST',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: new URLSearchParams(params).toString(),
  };
}

function jsonRequest(url, body, headers = {}) {
  return {
    url,
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
  };
}

function buildDeviceCodeRequest(clientId) {
  return formRequest(DEVICE_CODE_URL, { client_id: clientId, scope: SCOPE });
}

function buildTokenRequest(clientId, deviceCode) {
  return formRequest(TOKEN_URL, {
    grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
    client_id: clientId,
    device_code: deviceCode,
  });
}

function buildRefreshRequest(clientId, refreshToken) {
  return formRequest(TOKEN_URL, {
    grant_type: 'refresh_token',
    client_id: clientId,
    refresh_token: refreshToken,
    scope: SCOPE,
  });
}

function buildXblRequest(accessToken) {
  return jsonRequest(XBL_URL, {
    Properties: {
      AuthMethod: 'RPS',
      SiteName: 'user.auth.xboxlive.com',
      RpsTicket: `d=${accessToken}`,
    },
    RelyingParty: 'http://auth.xboxlive.com',
    TokenType: 'JWT',
  }, { 'x-xbl-contract-version': '1' });
}

function buildXstsRequest(xblToken) {
  return jsonRequest(XSTS_URL, {
    Properties: { SandboxId: 'RETAIL', UserTokens: [xblToken] },
    RelyingParty: 'rp://api.minecraftservices.com/',
    TokenType: 'JWT',
  }, { 'x-xbl-contract-version': '1' });
}

function buildMinecraftLoginRequest(xstsToken, uhs) {
  return jsonRequest(MC_LOGIN_URL, { identityToken: `XBL3.0 x=${uhs};${xstsToken}` });
}

function buildProfileRequest(minecraftToken) {
  return {
    url: MC_PROFILE_URL,
    method: 'GET',
    headers: { Accept: 'application/json', Authorization: `Bearer ${minecraftToken}` },
  };
}

async function send(fetchImpl, descriptor) {
  const res = await fetchImpl(descriptor.url, {
    method: descriptor.method,
    headers: descriptor.headers,
    body: descriptor.body,
  });
  let data = {};
  try { data = await res.json(); } catch { /* resposta sem JSON */ }
  return { res, data };
}

function explainXstsError(code) {
  const map = {
    2148916233: 'A conta Microsoft não tem um perfil Xbox. Crie um em xbox.com e tente de novo.',
    2148916235: 'Xbox Live não está disponível neste país/região.',
    2148916236: 'A conta precisa de verificação de adulto no Xbox.',
    2148916237: 'A conta precisa de verificação de adulto no Xbox.',
    2148916238: 'Conta infantil: adicione-a a uma família do Xbox para entrar.',
  };
  return map[code] || null;
}

async function authenticateMinecraft({ accessToken, fetchImpl = globalThis.fetch, now = () => Date.now() }) {
  const xbl = await send(fetchImpl, buildXblRequest(accessToken));
  if (!xbl.res.ok || !xbl.data.Token) {
    throw new Error(`Falha na autenticação Xbox Live (HTTP ${xbl.res.status}).`);
  }
  const xblUhs = xbl.data.DisplayClaims && xbl.data.DisplayClaims.xui
    && xbl.data.DisplayClaims.xui[0] && xbl.data.DisplayClaims.xui[0].uhs;

  const xsts = await send(fetchImpl, buildXstsRequest(xbl.data.Token));
  if (!xsts.res.ok || !xsts.data.Token) {
    const friendly = explainXstsError(xsts.data.XErr);
    throw new Error(friendly || `Falha na autorização XSTS (HTTP ${xsts.res.status}).`);
  }
  const xstsUhs = xsts.data.DisplayClaims && xsts.data.DisplayClaims.xui
    && xsts.data.DisplayClaims.xui[0] && xsts.data.DisplayClaims.xui[0].uhs;

  const mcLogin = await send(fetchImpl, buildMinecraftLoginRequest(xsts.data.Token, xstsUhs || xblUhs));
  if (!mcLogin.res.ok || !mcLogin.data.access_token) {
    throw new Error(`Falha ao entrar nos serviços do Minecraft (HTTP ${mcLogin.res.status}).`);
  }

  const profile = await send(fetchImpl, buildProfileRequest(mcLogin.data.access_token));
  if (!profile.res.ok || !profile.data.id || !profile.data.name) {
    if (profile.res.status === 404) {
      throw new Error('A conta não possui Minecraft: Java Edition.');
    }
    throw new Error(`Falha ao ler o perfil do Minecraft (HTTP ${profile.res.status}).`);
  }

  return {
    minecraftToken: mcLogin.data.access_token,
    minecraftExpiresAt: expiresAtFrom(mcLogin.data.expires_in, now()),
    profile: { id: profile.data.id, name: profile.data.name },
  };
}

function writeAuth(auth, file = AUTH_FILE) {
  ensureDir(path.dirname(file));
  fs.writeFileSync(file, JSON.stringify(auth, null, 2), { mode: 0o600 });
  try { fs.chmodSync(file, 0o600); } catch { /* melhor esforço */ }
  return file;
}

function readAuth(file = AUTH_FILE) {
  return readJson(file, null);
}

function clearAuth(file = AUTH_FILE) {
  try { fs.rmSync(file, { force: true }); } catch { /* ignore */ }
}

// Logout/expiração apagam tokens, mas preservam um clientId configurado no auth.json.
function clearSession(file = AUTH_FILE) {
  const auth = readAuth(file);
  clearAuth(file);
  if (auth && auth.clientId) writeAuth({ clientId: auth.clientId }, file);
}

function configuredClientId() {
  const env = process.env.OMEGA_MSA_CLIENT_ID;
  if (env && String(env).trim()) return String(env).trim();
  const auth = readAuth();
  if (auth && auth.clientId) return auth.clientId;
  return null;
}

// Grava só o clientId, preservando tokens/perfil existentes.
function setClientId(clientId, file = AUTH_FILE) {
  const auth = readAuth(file) || {};
  const value = String(clientId || '').trim();
  if (value) auth.clientId = value; else delete auth.clientId;
  writeAuth(auth, file);
  return auth;
}

async function completeLogin(oauth, {
  clientId, fetchImpl = globalThis.fetch, now = () => Date.now(), authFile = AUTH_FILE,
} = {}) {
  const minecraft = await authenticateMinecraft({
    accessToken: oauth.access_token, fetchImpl, now,
  });
  const auth = {
    clientId,
    accessToken: oauth.access_token,
    refreshToken: oauth.refresh_token || null,
    expiresAt: expiresAtFrom(oauth.expires_in, now()),
    minecraftToken: minecraft.minecraftToken,
    minecraftExpiresAt: minecraft.minecraftExpiresAt,
    profile: minecraft.profile,
  };
  writeAuth(auth, authFile);
  return auth;
}

async function pollForToken({
  clientId, deviceCode, interval = 5, expiresIn = 900,
  fetchImpl = globalThis.fetch, sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  now = () => Date.now(), authFile = AUTH_FILE,
} = {}) {
  if (!clientId) throw new Error('Client ID da Microsoft ausente.');
  const deadline = now() + (Number(expiresIn) || 900) * 1000;
  let waitSeconds = Math.max(1, Number(interval) || 5);

  while (now() < deadline) {
    const token = await send(fetchImpl, buildTokenRequest(clientId, deviceCode));
    const data = token.data || {};
    if (data.access_token) {
      const auth = await completeLogin(data, { clientId, fetchImpl, now, authFile });
      events.emit('auth', { status: 'online', profile: auth.profile });
      return auth;
    }
    if (data.error === 'authorization_pending') {
      await sleep(waitSeconds * 1000);
      continue;
    }
    if (data.error === 'slow_down') {
      waitSeconds += 5;
      await sleep(waitSeconds * 1000);
      continue;
    }
    if (data.error === 'expired_token') throw new Error('O código de login expirou. Tente de novo.');
    if (data.error === 'authorization_declined') throw new Error('Login cancelado no navegador.');
    if (data.error === 'bad_verification_code') throw new Error('Código de login inválido.');
    if (!token.res.ok) {
      throw new Error(`Falha no login Microsoft${data.error ? `: ${data.error}` : ''}.`);
    }
    await sleep(waitSeconds * 1000);
  }
  throw new Error('O código de login expirou. Tente de novo.');
}

async function startLogin({ fetchImpl = globalThis.fetch } = {}) {
  const clientId = configuredClientId();
  if (!clientId) {
    const msg = 'Login Microsoft indisponível: configure OMEGA_MSA_CLIENT_ID ou o campo clientId em ~/.local/share/omega-launcher/auth.json. O launcher continua em modo offline.';
    log('error', msg);
    events.emit('auth', { status: 'error', error: msg });
    throw new Error(msg);
  }

  const device = await (async () => {
    try {
      return await send(fetchImpl, buildDeviceCodeRequest(clientId));
    } catch (err) {
      const msg = `Falha de rede ao iniciar o login Microsoft: ${err.message}`;
      log('error', msg);
      events.emit('auth', { status: 'error', error: msg });
      throw new Error(msg);
    }
  })();
  const data = device.data || {};
  if (!device.res.ok || !data.device_code || !data.user_code) {
    const msg = `Não foi possível iniciar o login Microsoft (HTTP ${device.res.status}).`;
    log('error', msg);
    events.emit('auth', { status: 'error', error: msg });
    throw new Error(msg);
  }
  const payload = {
    userCode: data.user_code,
    verificationUri: data.verification_uri || data.verification_url,
    expiresIn: data.expires_in || 900,
  };
  log('info', `Login Microsoft aguardando código ${payload.userCode}`);
  events.emit('auth', { status: 'pending', ...payload });

  pollForToken({
    clientId,
    deviceCode: data.device_code,
    interval: data.interval,
    expiresIn: payload.expiresIn,
    fetchImpl,
  }).catch((err) => {
    log('error', `Login Microsoft: ${err.message}`);
    events.emit('auth', { status: 'offline', error: err.message });
  });

  return payload;
}

function authStatus() {
  const auth = readAuth();
  const online = !!(auth && auth.profile && auth.minecraftToken);
  return {
    status: online ? 'online' : 'offline',
    profile: online ? { id: auth.profile.id, name: auth.profile.name } : null,
    configured: !!configuredClientId(),
  };
}

function logout() {
  clearSession();
  log('info', 'Conta Microsoft desconectada; Java volta ao modo offline.');
  events.emit('auth', { status: 'offline' });
  return { status: 'offline' };
}

async function refreshMicrosoftToken(auth, { fetchImpl = globalThis.fetch } = {}) {
  const clientId = auth.clientId || configuredClientId();
  if (!clientId) throw new Error('Client ID da Microsoft ausente.');
  const token = await send(fetchImpl, buildRefreshRequest(clientId, auth.refreshToken));
  const data = token.data || {};
  if (!token.res.ok || !data.access_token) {
    throw new Error(data.error_description || data.error || `HTTP ${token.res.status}`);
  }
  return {
    accessToken: data.access_token,
    refreshToken: data.refresh_token || auth.refreshToken,
    expiresAt: expiresAtFrom(data.expires_in),
  };
}

async function getLaunchAuth() {
  let auth = readAuth();
  if (!auth || !auth.refreshToken) return null;
  let changed = false;

  if (!auth.accessToken || tokenExpired(auth.expiresAt)) {
    try {
      const refreshed = await refreshMicrosoftToken(auth);
      auth = { ...auth, ...refreshed };
      changed = true;
    } catch (err) {
      log('error', `Sessão Microsoft expirou: ${err.message}. Voltando ao modo offline.`);
      clearSession();
      events.emit('auth', { status: 'offline', error: 'Sessão Microsoft expirada. Entre de novo.' });
      return null;
    }
  }

  if (!auth.minecraftToken || !auth.profile || tokenExpired(auth.minecraftExpiresAt)) {
    try {
      const minecraft = await authenticateMinecraft({ accessToken: auth.accessToken });
      auth = {
        ...auth,
        minecraftToken: minecraft.minecraftToken,
        minecraftExpiresAt: minecraft.minecraftExpiresAt,
        profile: minecraft.profile,
      };
      changed = true;
    } catch (err) {
      log('error', `Falha ao renovar o token do Minecraft: ${err.message}`);
      return null;
    }
  }

  if (changed) writeAuth(auth);
  return {
    accessToken: auth.minecraftToken,
    uuid: auth.profile.id,
    name: auth.profile.name,
  };
}

module.exports = {
  AUTH_FILE, DEVICE_CODE_URL, TOKEN_URL, XBL_URL, XSTS_URL, MC_LOGIN_URL, MC_PROFILE_URL,
  expiresAtFrom, tokenExpired,
  buildDeviceCodeRequest, buildTokenRequest, buildRefreshRequest, buildXblRequest,
  buildXstsRequest, buildMinecraftLoginRequest, buildProfileRequest,
  writeAuth, readAuth, clearAuth, clearSession, configuredClientId, setClientId,
  pollForToken, startLogin, logout, authStatus, getLaunchAuth,
  authenticateMinecraft, refreshMicrosoftToken,
};
