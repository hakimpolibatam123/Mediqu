import mysql from 'mysql2/promise';
import { env } from './env.js';
import { logger } from '../services/logger.js';

const RETRY_MS = 5000;

const CONNECTION_ERROR_CODES = new Set([
  'ECONNREFUSED',
  'ECONNRESET',
  'ETIMEDOUT',
  'EHOSTUNREACH',
  'ENOTFOUND',
  'PROTOCOL_CONNECTION_LOST',
  'ER_CON_COUNT_ERROR',
  'ER_SERVER_SHUTDOWN',
  'POOL_CLOSED',
  'DB_NOT_READY',
]);

const state = {
  pool: null,
  ready: false,
  status: 'connecting', // connecting | ready | error
  lastError: null,
};

export function isConnectionError(err) {
  return Boolean(err && (CONNECTION_ERROR_CODES.has(err.code) || err.fatal === true));
}

const baseOptions = () => ({
  host: env.DB_HOST,
  port: env.DB_PORT,
  user: env.DB_USER,
  password: env.DB_PASSWORD,
  charset: 'UTF8MB4_UNICODE_CI',
  timezone: '+07:00',
  dateStrings: ['DATE'],
  decimalNumbers: true,
  connectTimeout: 5000,
});

/** Koneksi tunggal (untuk pembuatan database & migrasi multi-statement). */
export async function openConnection({ withDatabase = true, multipleStatements = false } = {}) {
  const conn = await mysql.createConnection({
    ...baseOptions(),
    ...(withDatabase ? { database: env.DB_NAME } : {}),
    multipleStatements,
  });
  await conn.query("SET time_zone = '+07:00'");
  return conn;
}

async function ensureDatabase() {
  const conn = await openConnection({ withDatabase: false });
  try {
    await conn.query(
      `CREATE DATABASE IF NOT EXISTS \`${env.DB_NAME}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`,
    );
  } finally {
    await conn.end();
  }
}

function createAppPool() {
  const pool = mysql.createPool({
    ...baseOptions(),
    database: env.DB_NAME,
    waitForConnections: true,
    connectionLimit: 10,
    enableKeepAlive: true,
  });
  // Semua DATETIME disimpan sebagai WIB, termasuk CURRENT_TIMESTAMP di sisi server.
  pool.pool.on('connection', (conn) => {
    conn.query("SET time_zone = '+07:00'");
  });
  return pool;
}

export function getPool() {
  if (!state.pool || !state.ready) {
    const err = new Error('Database belum siap');
    err.code = 'DB_NOT_READY';
    throw err;
  }
  return state.pool;
}

export const isDbReady = () => state.ready;
export const getDbStatus = () => ({ status: state.status, ready: state.ready });

/** Jalankan fn(conn) di dalam transaksi database. */
export async function withTransaction(fn) {
  const conn = await getPool().getConnection();
  try {
    await conn.beginTransaction();
    const result = await fn(conn);
    await conn.commit();
    return result;
  } catch (err) {
    try {
      await conn.rollback();
    } catch {
      /* abaikan */
    }
    throw err;
  } finally {
    conn.release();
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Sambungkan ke MySQL; jika gagal, coba ulang setiap 5 detik tanpa crash.
 * Setelah tersambung: buat database, lalu jalankan onReady (migrasi, data awal, sesi).
 */
export async function connectWithRetry({ onReady }) {
  let attempt = 0;
  for (;;) {
    attempt += 1;
    try {
      state.status = 'connecting';
      await ensureDatabase();
      state.pool = createAppPool();
      await onReady(state.pool);
      state.ready = true;
      state.status = 'ready';
      state.lastError = null;
      logger.info(`Database "${env.DB_NAME}" siap (${env.DB_HOST}:${env.DB_PORT}).`);
      return state.pool;
    } catch (err) {
      state.ready = false;
      state.lastError = err;
      if (state.pool) {
        await state.pool.end().catch(() => {});
        state.pool = null;
      }
      if (isConnectionError(err)) {
        state.status = 'connecting';
        if (attempt === 1 || attempt % 12 === 0) {
          logger.warn(`Menunggu database (${err.code || err.message}). Mencoba lagi setiap 5 detik.`);
        }
      } else {
        state.status = 'error';
        logger.error('Gagal menyiapkan database', { err });
      }
      await sleep(RETRY_MS);
    }
  }
}

export async function closeDb() {
  state.ready = false;
  if (state.pool) {
    await state.pool.end().catch(() => {});
    state.pool = null;
  }
}
