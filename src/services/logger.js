import fs from 'node:fs';
import path from 'node:path';
import dayjs from 'dayjs';
import { LOGS_DIR } from '../config/paths.js';

const LOG_FILE = path.join(LOGS_DIR, 'app.log');
const KEEP_DAYS = 14;

fs.mkdirSync(LOGS_DIR, { recursive: true });

let currentDate = dayjs().format('YYYY-MM-DD');

function prune() {
  const files = fs
    .readdirSync(LOGS_DIR)
    .filter((f) => /^app-\d{4}-\d{2}-\d{2}\.log$/.test(f))
    .sort()
    .reverse();
  for (const f of files.slice(KEEP_DAYS)) {
    try {
      fs.unlinkSync(path.join(LOGS_DIR, f));
    } catch {
      /* abaikan */
    }
  }
}

function archive(dateLabel) {
  if (!fs.existsSync(LOG_FILE)) return;
  const target = path.join(LOGS_DIR, `app-${dateLabel}.log`);
  try {
    if (fs.existsSync(target)) {
      fs.appendFileSync(target, fs.readFileSync(LOG_FILE));
      fs.unlinkSync(LOG_FILE);
    } else {
      fs.renameSync(LOG_FILE, target);
    }
  } catch {
    /* jika gagal rotasi, tetap tulis ke app.log */
  }
  prune();
}

// Saat start: arsipkan app.log dari hari sebelumnya.
if (fs.existsSync(LOG_FILE)) {
  const fileDate = dayjs(fs.statSync(LOG_FILE).mtime).format('YYYY-MM-DD');
  if (fileDate !== currentDate) archive(fileDate);
}

function rotateIfNeeded() {
  const today = dayjs().format('YYYY-MM-DD');
  if (today !== currentDate) {
    archive(currentDate);
    currentDate = today;
  }
}

function serializeMeta(meta) {
  if (!meta) return '';
  if (meta instanceof Error) return `\n${meta.stack || meta.message}`;
  try {
    const { err, ...rest } = meta;
    const extra = Object.keys(rest).length ? ` ${JSON.stringify(rest)}` : '';
    return err instanceof Error ? `${extra}\n${err.stack || err.message}` : extra;
  } catch {
    return '';
  }
}

function write(level, message, meta) {
  rotateIfNeeded();
  const line = `${dayjs().format('YYYY-MM-DD HH:mm:ss')} [${level}] ${message}${serializeMeta(meta)}\n`;
  try {
    fs.appendFileSync(LOG_FILE, line, 'utf8');
  } catch {
    /* disk penuh / terkunci: jangan sampai aplikasi crash karena log */
  }
  const out = level === 'ERROR' || level === 'WARN' ? process.stderr : process.stdout;
  out.write(line);
}

export const logger = {
  info: (msg, meta) => write('INFO', msg, meta),
  warn: (msg, meta) => write('WARN', msg, meta),
  error: (msg, meta) => write('ERROR', msg, meta),
};
