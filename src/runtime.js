/* ------------------------------------------------------------------
   Omega Launcher — fachada pública do runtime.
   A implementação vive em src/runtime/; aqui só reexportamos a API.
   ------------------------------------------------------------------ */
const { P, init } = require('./runtime/store');
const { events } = require('./runtime/events');
const { log, getLogs, clearLogs } = require('./runtime/logs');
const { download } = require('./runtime/http');
const {
  getManifest, listVersions, installJava, launchJava, launchJavaServer,
  ensureJavaRuntime, runtimeJavaExe, versionJavaComponent, isJavaInstalled, rulesAllow,
  nativeClassifier, mavenPath, mavenKey, mavenKeyFromPath, cleanArgs,
} = require('./runtime/java');
const {
  launchBedrock, listApks, importApk, createGenericApk, listBedrockVersions,
  externalBedrockDirs, detectMcpelauncher, buildBedrockLaunch, openMcpelauncher,
  explainBedrockError,
} = require('./runtime/bedrock');
const {
  searchMods, installMod, installModpack, listMods,
} = require('./runtime/mods');
const {
  providerForLoader, curseforgeLoaderType, buildCurseforgeSearchUrl,
  pickCurseforgeFile, normalizeCurseforgeMod, normalizeModrinthHit,
} = require('./runtime/providers');
const {
  prismRoot, listPrismInstances, launchPrismInstance, openPrism, parseIni,
  instanceSummary, prismCommand,
} = require('./runtime/prism');
const {
  getLibrary, instanceDetails, uploadBedrockFiles, adoptPrismInstance,
} = require('./runtime/store');
const {
  startLogin, logout, authStatus, getLaunchAuth,
} = require('./runtime/auth');
const {
  startGoogleLogin, logoutGoogle, googleAuthStatus, getGoogleSession,
} = require('./runtime/google');
const { getProfile, mergeProfile } = require('./runtime/profile');
const { accountConfig, saveAccountConfig, importPrismAccount } = require('./runtime/account-config');

module.exports = {
  P, events, init, log, getLogs, clearLogs,
  getLibrary, getManifest, listVersions, installJava, launchJava, launchJavaServer,
  launchBedrock, listApks, importApk, createGenericApk, download,
  ensureJavaRuntime, runtimeJavaExe, listBedrockVersions, externalBedrockDirs,
  detectMcpelauncher, buildBedrockLaunch, openMcpelauncher, explainBedrockError,
  searchMods, installMod, installModpack, listMods,
  providerForLoader, curseforgeLoaderType, buildCurseforgeSearchUrl,
  pickCurseforgeFile, normalizeCurseforgeMod, normalizeModrinthHit,
  prismRoot, listPrismInstances, launchPrismInstance, openPrism, parseIni,
  instanceSummary, prismCommand,
  instanceDetails, uploadBedrockFiles, adoptPrismInstance,
  mavenPath, mavenKey, mavenKeyFromPath, cleanArgs, rulesAllow, nativeClassifier, versionJavaComponent, isJavaInstalled,
  startLogin, logout, authStatus, getLaunchAuth,
  startGoogleLogin, logoutGoogle, googleAuthStatus, getGoogleSession,
  getProfile, mergeProfile,
  accountConfig, saveAccountConfig, importPrismAccount,
};
