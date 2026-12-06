// Logs do launcher: arquivo, evento e encanamento da saída dos jogos.
const fs = require('fs');
const { P, LOG_FILE, ensureDir } = require('./paths');
const { events } = require('./events');

function log(level, msg) {
  const line = `[${new Date().toISOString()}] [${String(level).toUpperCase()}] ${msg}`;
  try {
    ensureDir(P.logs);
    fs.appendFileSync(LOG_FILE, line + '\n');
  } catch { /* nunca deixa o log derrubar o launcher */ }
  events.emit('log', { level, msg: String(msg), line });
}

function getLogs(limit = 500) {
  try {
    const text = fs.readFileSync(LOG_FILE, 'utf8').replace(/\n$/, '');
    if (!text) return [];
    return text.split('\n').slice(-limit);
  } catch { return []; }
}

function clearLogs() {
  try { ensureDir(P.logs); fs.writeFileSync(LOG_FILE, ''); } catch { /* ignore */ }
}

// transform opcional: recebe a linha original e pode devolver uma mensagem
// extra (string) ou { level, msg }. A linha original sempre é registrada.
function pipeToLog(stream, level, transform) {
  if (!stream) return;
  let buf = '';
  const emitLine = (line) => {
    log(level, line);
    if (!transform) return;
    let extra = null;
    try { extra = transform(line); } catch { return; }
    if (typeof extra === 'string' && extra) log('error', extra);
    else if (extra && extra.msg) log(extra.level || 'error', extra.msg);
  };
  stream.setEncoding('utf8');
  stream.on('data', (chunk) => {
    buf += chunk;
    const lines = buf.split('\n');
    buf = lines.pop();
    for (const line of lines) if (line.trim()) emitLine(line);
  });
  stream.on('end', () => { if (buf.trim()) emitLine(buf); });
}

module.exports = { log, getLogs, clearLogs, pipeToLog };
