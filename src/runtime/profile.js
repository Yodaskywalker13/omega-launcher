// Perfil do jogador: combina a conta Microsoft (jogo) e a Google (perfil).
const { P, writeJson, ensureDir } = require('./paths');
const path = require('path');
const { authStatus } = require('./auth');
const { googleAuthStatus } = require('./google');

function normalizeStatus(status) {
  if (!status || status.status !== 'online' || !status.profile) return { status: 'offline', profile: null };
  return { status: 'online', profile: status.profile };
}

function mergeProfile(microsoft, google) {
  const ms = normalizeStatus(microsoft);
  const gg = normalizeStatus(google);
  let player = { name: 'Jogador', uuid: null, source: 'offline' };
  if (ms.profile) player = { name: ms.profile.name, uuid: ms.profile.id || null, source: 'microsoft' };
  else if (gg.profile) player = { name: gg.profile.name, uuid: gg.profile.sub || null, source: 'google' };
  return {
    player,
    microsoft: ms,
    google: gg,
    linked: [
      ...(ms.status === 'online' ? ['microsoft'] : []),
      ...(gg.status === 'online' ? ['google'] : []),
    ],
  };
}

// Resumo seguro (sem tokens) gravado em profile.json.
function profileSummary(profile) {
  return {
    player: profile.player,
    linked: profile.linked,
    microsoft: profile.microsoft.status === 'online'
      ? { status: 'online', name: profile.microsoft.profile.name, id: profile.microsoft.profile.id || null }
      : { status: 'offline' },
    google: profile.google.status === 'online'
      ? {
        status: 'online',
        name: profile.google.profile.name,
        email: profile.google.profile.email || null,
        picture: profile.google.profile.picture || null,
      }
      : { status: 'offline' },
  };
}

function getProfile({ persist = true } = {}) {
  const profile = mergeProfile(authStatus(), googleAuthStatus());
  if (persist) {
    ensureDir(path.dirname(P.profile));
    writeJson(P.profile, profileSummary(profile));
  }
  return profile;
}

module.exports = { mergeProfile, profileSummary, getProfile };
