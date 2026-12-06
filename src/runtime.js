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
  ensureJavaRuntime, runtimeJavaExe, versionJavaComponent, rulesAllow,
  nativeClassifier, mavenPath, mavenKey, mavenKeyFromPath, cleanArgs,
} = require('./runtime/java');
const {
  launchBedrock, listApks, importApk, createGenericApk,
  listBedrockVersions, externalBedrockDirs,
} = require('./runtime/bedrock');
const {
  searchMods, installMod, installModpack, listMods,
} = require('./runtime/mods');
const {
  getLibrary, instanceDetails, uploadBedrockFiles,
} = require('./runtime/store');
const {
  startLogin, logout, authStatus, getLaunchAuth,
} = require('./runtime/auth');

module.exports = {
  P, events, init, log, getLogs, clearLogs,
  getLibrary, getManifest, listVersions, installJava, launchJava, launchJavaServer,
  launchBedrock, listApks, importApk, createGenericApk, download,
  ensureJavaRuntime, runtimeJavaExe, listBedrockVersions, externalBedrockDirs,
  searchMods, installMod, installModpack, listMods,
  instanceDetails, uploadBedrockFiles,
  mavenPath, mavenKey, mavenKeyFromPath, cleanArgs, rulesAllow, nativeClassifier, versionJavaComponent,
  startLogin, logout, authStatus, getLaunchAuth,
};
