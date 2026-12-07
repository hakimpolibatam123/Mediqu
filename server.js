import { env } from './src/config/env.js'; // harus pertama: memuat .env & zona waktu Asia/Jakarta
import { createApp } from './src/app.js';
import { connectWithRetry, closeDb } from './src/config/db.js';
import { initSession, closeSessionStore } from './src/config/session.js';
import { runMigrations } from './src/services/migrations.js';
import { ensureInitialData } from './src/services/bootstrap.js';
import { logger } from './src/services/logger.js';

const app = createApp();

const server = app.listen(env.PORT, '0.0.0.0', () => {
  logger.info(`MediQu berjalan di http://localhost:${env.PORT}`);
});

server.on('error', (err) => {
  if (err.code === 'EADDRINUSE') {
    logger.error(`Port ${env.PORT} sudah dipakai aplikasi lain. Tutup aplikasi tersebut atau ubah PORT di .env.`);
  } else {
    logger.error('Server gagal berjalan', { err });
  }
  process.exit(1);
});

// Jangan crash jika MySQL belum menyala: coba lagi setiap 5 detik, sementara itu tampilkan halaman menunggu.
connectWithRetry({
  onReady: async (pool) => {
    await runMigrations();
    await ensureInitialData(pool);
    await initSession(pool);
  },
});

process.on('unhandledRejection', (reason) => {
  logger.error('Unhandled promise rejection', { err: reason instanceof Error ? reason : new Error(String(reason)) });
});

let shuttingDown = false;
async function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info(`Menghentikan MediQu (${signal})…`);
  server.close();
  await closeSessionStore();
  await closeDb();
  process.exit(0);
}
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
