const fs = require('fs');
const path = require('path');

const LOGS_DIR = path.join(__dirname, '..', 'logs');
const MAX_LOG_FILES = 7;

function ensureLogsDir() {
  if (!fs.existsSync(LOGS_DIR)) {
    fs.mkdirSync(LOGS_DIR, { recursive: true });
  }
}

function rotateLogFiles() {
  ensureLogsDir();
  const files = fs.readdirSync(LOGS_DIR)
    .filter(f => f.match(/^\d{4}-\d{2}-\d{2}\.log$/))
    .sort()
    .reverse();

  for (const f of files.slice(MAX_LOG_FILES)) {
    fs.unlinkSync(path.join(LOGS_DIR, f));
  }
}

function timestamp() {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

function logFileName() {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}.log`;
}

function write(level, message, err) {
  const ts = timestamp();
  let line = `[${ts}] [${level}] ${message}`;
  if (err && err.stack) {
    line += '\n' + err.stack;
  }
  console.log(line);
  try {
    ensureLogsDir();
    fs.appendFileSync(path.join(LOGS_DIR, logFileName()), line + '\n');
  } catch (_) { /* best-effort file write */ }
}

// Rotate on startup
rotateLogFiles();

module.exports = {
  info: (message) => write('INFO', message),
  warn: (message) => write('WARN', message),
  error: (message, err) => write('ERROR', message, err),
};
