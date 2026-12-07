// Configuração de login: client IDs da Microsoft/Google e importação do Prism.
const { setClientId, configuredClientId } = require('./auth');
const { googleClientConfig, setGoogleClientConfig } = require('./google');
const { prismAccounts, prismMicrosoftClientId } = require('./prism');

function accountConfig() {
  return {
    microsoft: configuredClientId(),
    google: googleClientConfig(),
    prism: { clientId: prismMicrosoftClientId(), accounts: prismAccounts() },
  };
}

function saveAccountConfig({ microsoft, google } = {}) {
  if (microsoft !== undefined) setClientId(microsoft);
  if (google && (google.clientId !== undefined || google.clientSecret !== undefined)) {
    setGoogleClientConfig(google);
  }
  return accountConfig();
}

// Reaproveita o app registration que o Prism já usa para esta conta.
function importPrismAccount() {
  const clientId = prismMicrosoftClientId();
  if (!clientId) throw new Error('O Prism não tem nenhuma conta Microsoft configurada.');
  setClientId(clientId);
  return accountConfig();
}

module.exports = { accountConfig, saveAccountConfig, importPrismAccount };
