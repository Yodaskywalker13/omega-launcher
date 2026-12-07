const { app, BrowserWindow, ipcMain, shell, clipboard, dialog } = require('electron');
const path = require('path');
const fs = require('fs');
const runtime = require('./runtime');

const ROOT = path.join(__dirname, '..');
const ICON = path.join(ROOT, 'assets', 'omega-icon.png');

let win;

function createWindow() {
  win = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 940,
    minHeight: 620,
    title: 'Omega Launcher',
    icon: ICON,
    backgroundColor: '#0a0f14',
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  win.once('ready-to-show', () => win.show());
  win.loadFile(path.join(__dirname, 'index.html'));

  // Diagnóstico: npm start -- --screenshot [--screenshot-tab=logs|install|mods]
  if (process.argv.includes('--screenshot')) {
    win.webContents.once('did-finish-load', () => {
      setTimeout(async () => {
        try {
          const tabArg = process.argv.find((a) => a.startsWith('--screenshot-tab='));
          const tab = tabArg ? tabArg.split('=')[1] : null;
          if (tab) {
            await win.webContents.executeJavaScript(`document.querySelector('[data-tab="${tab}"]').click()`);
            if (tab === 'mods') {
              await new Promise((r) => setTimeout(r, 600));
              await win.webContents.executeJavaScript(`(() => {
                const sel = document.querySelector('#mod-instance');
                const opt = Array.from(sel.options).find((o) => /fabric/i.test(o.textContent));
                if (opt) { sel.value = opt.value; sel.dispatchEvent(new Event('change')); }
                document.querySelector('#mod-search').value = 'sodium';
                document.querySelector('#mod-search-go').click();
              })()`);
            }
          }
          await new Promise((resolve) => setTimeout(resolve, tab === 'mods' ? 6000 : 1800));
          if (tab === 'mods') {
            const info = await win.webContents.executeJavaScript(`(() => ({
              instance: document.querySelector('#mod-instance').value,
              provider: document.querySelector('#mod-provider').textContent,
              rows: document.querySelectorAll('#mod-results .mod-row').length,
              imgs: Array.from(document.querySelectorAll('#mod-results img')).map((i) => ({ src: i.src.slice(0, 60), ok: i.complete && i.naturalWidth > 0 })),
              text: document.querySelector('#mod-results').innerText.slice(0, 200),
            }))()`);
            console.log('mods-debug:', JSON.stringify(info));
          }
          const img = await win.webContents.capturePage();
          fs.writeFileSync(`/tmp/opencode/omega-screenshot${tab ? `-${tab}` : ''}.png`, img.toPNG());
          console.log(`screenshot: /tmp/opencode/omega-screenshot${tab ? `-${tab}` : ''}.png`);
        } catch (err) {
          console.error('screenshot fail:', err.message);
        }
        app.quit();
      }, 1500);
    });
  }

  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
}

// Todo log do runtime também vai para a aba Logs da interface.
runtime.events.on('log', (entry) => {
  if (win && !win.isDestroyed()) win.webContents.send('omega:log', entry);
});

runtime.events.on('auth', (payload) => {
  if (win && !win.isDestroyed()) win.webContents.send('omega:auth', payload);
});

runtime.events.on('google', (payload) => {
  if (win && !win.isDestroyed()) win.webContents.send('omega:google', payload);
});

app.whenReady().then(() => {
  runtime.init();
  runtime.log('info', 'Omega Launcher iniciado');
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

/* ---------------- IPC ---------------- */

ipcMain.handle('omega:getLibrary', () => runtime.getLibrary());
ipcMain.handle('omega:authStatus', () => runtime.authStatus());
ipcMain.handle('omega:authLogin', () => runtime.startLogin());
ipcMain.handle('omega:authLogout', () => runtime.logout());
ipcMain.handle('omega:getProfile', () => runtime.getProfile());
ipcMain.handle('omega:accountConfig', () => runtime.accountConfig());
ipcMain.handle('omega:saveAccountConfig', (_event, cfg) => runtime.saveAccountConfig(cfg || {}));
ipcMain.handle('omega:importPrismAccount', () => runtime.importPrismAccount());
ipcMain.handle('omega:googleStatus', () => runtime.googleAuthStatus());
ipcMain.handle('omega:googleLogin', () => runtime.startGoogleLogin());
ipcMain.handle('omega:googleLogout', () => runtime.logoutGoogle());
ipcMain.handle('omega:openPrism', () => runtime.openPrism());
ipcMain.handle('omega:openMcpelauncher', () => runtime.openMcpelauncher());
ipcMain.handle('omega:listVersions', async () => {
  if (!runtime.listVersions(1).length) await runtime.getManifest();
  return runtime.listVersions(40);
});

ipcMain.handle('omega:installJava', async (event, id, options) => {
  await runtime.listVersions(40);
  await runtime.installJava(id, options || {}, (progress) => {
    event.sender.send('omega:progress', progress);
  });
  return runtime.getLibrary();
});

ipcMain.handle('omega:importApk', async () => {
  const result = await dialog.showOpenDialog(win, {
    title: 'Importar APK do Minecraft Bedrock',
    filters: [{ name: 'APK Android', extensions: ['apk'] }],
    properties: ['openFile'],
  });
  if (result.canceled || !result.filePaths[0]) return null;
  const file = runtime.importApk(result.filePaths[0]);
  return { name: path.basename(file), path: file };
});

ipcMain.handle('omega:genericApk', () => {
  const file = runtime.createGenericApk();
  return { name: path.basename(file), path: file };
});

ipcMain.handle('omega:launch', async (event, item) => {
  if (!item) throw new Error('Instância inválida');
  if (item.edition === 'Bedrock' || item.family === 'bedrock') {
    return runtime.launchBedrock(item);
  }
  if (item.source === 'prism') {
    return runtime.launchPrismInstance(item.prismId || item.id, { server: item.server });
  }
  if (item.source === 'adopted') {
    if (!runtime.isJavaInstalled(item.version)) {
      await runtime.installJava(item.version, {
        loader: item.loader || 'vanilla',
        memory: item.memory || '4G',
        javaRuntime: true,
      }, (progress) => event.sender.send('omega:progress', progress));
    }
    return runtime.launchJava(item);
  }
  if (item.action === 'server') {
    return runtime.launchJavaServer(item.address);
  }
  return runtime.launchJava(item);
});

ipcMain.handle('omega:openPath', async (_event, p) => {
  if (p) await shell.openPath(p);
});

ipcMain.handle('omega:openExternal', async (_event, url) => {
  if (/^https?:/.test(String(url))) await shell.openExternal(url);
});

ipcMain.handle('omega:instanceDetails', (_event, id) => runtime.instanceDetails(id));
ipcMain.handle('omega:adoptInstance', (_event, id) => runtime.adoptPrismInstance(id));

ipcMain.handle('omega:uploadBedrock', async (_event, instanceId, kind) => {
  const isResource = kind === 'resource';
  const result = await dialog.showOpenDialog(win, {
    title: isResource ? 'Enviar resource pack do Bedrock' : 'Enviar complemento do Bedrock',
    filters: [{ name: 'Pacotes Bedrock', extensions: ['mcpack', 'mcaddon', 'zip'] }],
    properties: ['openFile', 'multiSelections'],
  });
  if (result.canceled || !result.filePaths.length) return null;
  return runtime.uploadBedrockFiles(instanceId, isResource ? 'resource' : 'addon', result.filePaths);
});

ipcMain.handle('omega:copy', async (_event, text) => {
  clipboard.writeText(String(text || ''));
});

/* logs */

ipcMain.handle('omega:getLogs', (_event, limit) => runtime.getLogs(limit || 500));
ipcMain.handle('omega:clearLogs', () => runtime.clearLogs());
ipcMain.handle('omega:openLogs', () => shell.openPath(runtime.P.logs));
ipcMain.handle('omega:logClient', (_event, level, msg) => {
  runtime.log(level === 'error' ? 'error' : level === 'warn' ? 'warn' : 'info', `[interface] ${msg}`);
});

/* mods / modpacks */

ipcMain.handle('omega:searchMods', (_event, opts) => runtime.searchMods(opts || {}));
ipcMain.handle('omega:installMod', (_event, instanceId, projectId) => runtime.installMod(instanceId, projectId));
ipcMain.handle('omega:installModpack', (_event, instanceId, projectId) => runtime.installModpack(instanceId, projectId));
ipcMain.handle('omega:listMods', (_event, instanceId) => runtime.listMods(instanceId));
