// Login Google (device code, sem dependências) para o perfil do jogador.
// O perfil combina a identidade Microsoft (jogo) com a Google (perfil).
const fs = require('fs');
const path = require('path');
const { P, ensureDir, readJson, writeJson } = require('./paths');
const { log } = require('./logs');
const { events } = require('./events');

const GOOGLE_DEVICE_URL = 'https://oauth2.googleapis.com/device/code';
const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token';
const GOOGLE_USERINFO_URL = 'https://openidconnect.googleapis.com/v1/userinfo';
const GOOGLE_SCOPE = 'openid email profile';
const GOOGLE_FILE = P.googleAuth;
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
    headers: { Accept: 'application/json', 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(params).toString(),
  };
}

function buildGoogleDeviceRequest(clientId, scope = GOOGLE_SCOPE) {
  return formRequest(GOOGLE_DEVICE_URL, { client_id: clientId, scope });
}

function buildGoogleTokenRequest(clientId, deviceCode, clientSecret) {
  const params = {
    client_id: clientId,
    device_code: deviceCode,
    grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
  };
  if (clientSecret) params.client_secret = clientSecret;
  return formRequest(GOOGLE_TOKEN_URL, params);
}

function buildGoogleRefreshRequest(clientId, refreshToken, clientSecret) {
  const params = { client_id: clientId, refresh_token: refreshToken, grant_type: 'refresh_token' };
  if (clientSecret) params.client_secret = clientSecret;
  return formRequest(GOOGLE_TOKEN_URL, params);
}

function buildGoogleUserinfoRequest(accessToken) {
  return {
    url: GOOGLE_USERINFO_URL,
    method: 'GET',
    headers: { Accept: 'application/json', Authorization: `Bearer ${accessToken}` },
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

function configuredGoogleClientId() {
  const env = process.env.OMEGA_GOOGLE_CLIENT_ID;
  if (env && String(env).trim()) return String(env).trim();
  const config = readJson(P.config, {});
  if (config.googleClientId) return config.googleClientId;
  const stored = readJson(GOOGLE_FILE, {});
  return stored.clientId || null;
}

function configuredGoogleClientSecret() {
  return process.env.OMEGA_GOOGLE_CLIENT_SECRET || readJson(P.config, {}).googleClientSecret || null;
}

function googleClientConfig() {
  const config = readJson(P.config, {});
  return {
    clientId: configuredGoogleClientId(),
    clientSecret: process.env.OMEGA_GOOGLE_CLIENT_SECRET || config.googleClientSecret || null,
  };
}

// Grava os IDs do Google em config.json, preservando outras chaves.
function setGoogleClientConfig({ clientId, clientSecret } = {}, file = P.config) {
  const config = readJson(file, {});
  const id = String(clientId || '').trim();
  const secret = String(clientSecret || '').trim();
  if (id) config.googleClientId = id; else delete config.googleClientId;
  if (secret) config.googleClientSecret = secret; else delete config.googleClientSecret;
  ensureDir(path.dirname(file));
  fs.writeFileSync(file, JSON.stringify(config, null, 2));
  return config;
}

function writeGoogle(data, file = GOOGLE_FILE) {
  ensureDir(path.dirname(file));
  fs.writeFileSync(file, JSON.stringify(data, null, 2), { mode: 0o600 });
  try { fs.chmodSync(file, 0o600); } catch { /* melhor esforço */ }
  return file;
}

function readGoogle(file = GOOGLE_FILE) {
  return readJson(file, null);
}

function clearGoogle(file = GOOGLE_FILE) {
  const stored = readGoogle(file);
  try { fs.rmSync(file, { force: true }); } catch { /* ignore */ }
  if (stored && stored.clientId) writeGoogle({ clientId: stored.clientId }, file);
}

async function fetchGoogleProfile(accessToken, fetchImpl = globalThis.fetch) {
  const info = await send(fetchImpl, buildGoogleUserinfoRequest(accessToken));
  if (!info.res.ok || !info.data.sub) {
    throw new Error(`Não foi possível ler o perfil Google (HTTP ${info.res.status}).`);
  }
  return {
    sub: info.data.sub,
    name: info.data.name || info.data.email || 'Conta Google',
    email: info.data.email || null,
    picture: info.data.picture || null,
  };
}

async function pollGoogleToken({
  clientId, clientSecret, deviceCode, interval = 5, expiresIn = 900,
  fetchImpl = globalThis.fetch, sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  now = () => Date.now(), file = GOOGLE_FILE,
} = {}) {
  if (!clientId) throw new Error('Client ID do Google ausente.');
  const deadline = now() + (Number(expiresIn) || 900) * 1000;
  let waitSeconds = Math.max(1, Number(interval) || 5);

  while (now() < deadline) {
    const token = await send(fetchImpl, buildGoogleTokenRequest(clientId, deviceCode, clientSecret));
    const data = token.data || {};
    if (data.access_token) {
      const profile = await fetchGoogleProfile(data.access_token, fetchImpl);
      const stored = {
        clientId,
        accessToken: data.access_token,
        refreshToken: data.refresh_token || null,
        expiresAt: expiresAtFrom(data.expires_in, now()),
        profile,
      };
      writeGoogle(stored, file);
      events.emit('google', { status: 'online', profile });
      return stored;
    }
    if (data.error === 'authorization_pending') { await sleep(waitSeconds * 1000); continue; }
    if (data.error === 'slow_down') { waitSeconds += 5; await sleep(waitSeconds * 1000); continue; }
    if (data.error === 'expired_token') throw new Error('O código de login Google expirou. Tente de novo.');
    if (data.error === 'access_denied') throw new Error('Login Google cancelado.');
    if (!token.res.ok) throw new Error(`Falha no login Google${data.error ? `: ${data.error}` : ''}.`);
    await sleep(waitSeconds * 1000);
  }
  throw new Error('O código de login Google expirou. Tente de novo.');
}

async function startGoogleLogin({ fetchImpl = globalThis.fetch } = {}) {
  const clientId = configuredGoogleClientId();
  if (!clientId) {
    const msg = 'Login Google indisponível: configure OMEGA_GOOGLE_CLIENT_ID (ou googleClientId em config.json).';
    log('warn', msg);
    events.emit('google', { status: 'error', error: msg });
    throw new Error(msg);
  }
  const device = await send(fetchImpl, buildGoogleDeviceRequest(clientId));
  const data = device.data || {};
  if (!device.res.ok || !data.device_code || !data.user_code) {
    const msg = `Não foi possível iniciar o login Google (HTTP ${device.res.status}).`;
    log('error', msg);
    events.emit('google', { status: 'error', error: msg });
    throw new Error(msg);
  }
  const payload = {
    userCode: data.user_code,
    verificationUri: data.verification_url || data.verification_uri,
    expiresIn: data.expires_in || 900,
  };
  log('info', `Login Google aguardando código ${payload.userCode}`);
  events.emit('google', { status: 'pending', ...payload });

  pollGoogleToken({
    clientId,
    clientSecret: configuredGoogleClientSecret(),
    deviceCode: data.device_code,
    interval: data.interval,
    expiresIn: payload.expiresIn,
    fetchImpl,
  }).catch((err) => {
    log('error', `Login Google: ${err.message}`);
    events.emit('google', { status: 'offline', error: err.message });
  });

  return payload;
}

function googleAuthStatus() {
  const stored = readGoogle();
  const online = !!(stored && stored.profile && stored.accessToken);
  return {
    status: online ? 'online' : 'offline',
    profile: online ? { ...stored.profile } : null,
    configured: !!configuredGoogleClientId(),
  };
}

function logoutGoogle() {
  clearGoogle();
  log('info', 'Conta Google desconectada do perfil.');
  events.emit('google', { status: 'offline' });
  return { status: 'offline' };
}

async function getGoogleSession({ fetchImpl = globalThis.fetch } = {}) {
  let stored = readGoogle();
  if (!stored || !stored.refreshToken) return null;
  if (!stored.accessToken || tokenExpired(stored.expiresAt)) {
    const clientId = stored.clientId || configuredGoogleClientId();
    const token = await send(fetchImpl, buildGoogleRefreshRequest(clientId, stored.refreshToken, configuredGoogleClientSecret()));
    const data = token.data || {};
    if (!token.res.ok || !data.access_token) {
      logoutGoogle();
      return null;
    }
    stored = {
      ...stored,
      accessToken: data.access_token,
      expiresAt: expiresAtFrom(data.expires_in),
    };
    writeGoogle(stored);
  }
  return { accessToken: stored.accessToken, profile: stored.profile };
}

module.exports = {
  GOOGLE_DEVICE_URL, GOOGLE_TOKEN_URL, GOOGLE_USERINFO_URL, GOOGLE_SCOPE, GOOGLE_FILE,
  expiresAtFrom, tokenExpired,
  buildGoogleDeviceRequest, buildGoogleTokenRequest, buildGoogleRefreshRequest, buildGoogleUserinfoRequest,
  configuredGoogleClientId, configuredGoogleClientSecret, googleClientConfig, setGoogleClientConfig,
  writeGoogle, readGoogle, clearGoogle, fetchGoogleProfile, pollGoogleToken,
  startGoogleLogin, googleAuthStatus, logoutGoogle, getGoogleSession,
};
