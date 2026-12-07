// HTTP: downloads, JSON e execução paralela.
const fs = require('fs');
const path = require('path');
const https = require('https');
const http = require('http');
const { ensureDir } = require('./paths');

function download(url, dest, onProgress, depth = 0) {
  return new Promise((resolve, reject) => {
    if (depth > 6) return reject(new Error('Muitos redirecionamentos'));
    ensureDir(path.dirname(dest));
    const req = https.get(url, { headers: { 'User-Agent': 'OmegaLauncher/0.2' } }, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        res.resume();
        return download(res.headers.location, dest, onProgress, depth + 1).then(resolve, reject);
      }
      if (res.statusCode !== 200) {
        res.resume();
        return reject(new Error(`HTTP ${res.statusCode} em ${url}`));
      }
      const total = Number(res.headers['content-length'] || 0);
      const tmp = dest + '.part';
      const out = fs.createWriteStream(tmp);
      let got = 0;
      res.on('data', (chunk) => {
        got += chunk.length;
        if (onProgress) onProgress(got, total);
      });
      res.pipe(out);
      out.on('finish', () => {
        out.close(() => { fs.renameSync(tmp, dest); resolve(dest); });
      });
      out.on('error', reject);
    });
    req.on('error', reject);
    req.setTimeout(60000, () => req.destroy(new Error('timeout')));
  });
}

function fetchJson(url, options = 0) {
  const opts = typeof options === 'number' ? { depth: options } : (options || {});
  const depth = opts.depth || 0;
  const headers = {
    'User-Agent': 'OmegaLauncher/0.2 (launcher Minecraft independente)',
    ...(opts.headers || {}),
  };
  return new Promise((resolve, reject) => {
    if (depth > 6) return reject(new Error('Muitos redirecionamentos'));
    const lib = url.startsWith('http:') ? http : https;
    const req = lib.get(url, { headers }, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        res.resume();
        return fetchJson(res.headers.location, { ...opts, depth: depth + 1 }).then(resolve, reject);
      }
      if (res.statusCode !== 200) {
        res.resume();
        return reject(new Error(`HTTP ${res.statusCode} em ${url}`));
      }
      let data = '';
      res.setEncoding('utf8');
      res.on('data', (c) => { data += c; });
      res.on('end', () => {
        try { resolve(JSON.parse(data)); } catch (err) { reject(new Error(`Resposta inválida de ${url}: ${err.message}`)); }
      });
    });
    req.on('error', reject);
    req.setTimeout(60000, () => req.destroy(new Error('timeout')));
  });
}

async function parallel(items, limit, fn) {
  const results = [];
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      results[i] = await fn(items[i], i);
    }
  });
  await Promise.all(workers);
  return results;
}

module.exports = { download, fetchJson, parallel };
