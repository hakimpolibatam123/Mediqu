import session from 'express-session';
import MySQLStoreFactory from 'express-mysql-session';
import { env } from './env.js';

export const SESSION_TTL_MS = 12 * 60 * 60 * 1000; // sesi berakhir setelah 12 jam (5.1)
export const SESSION_COOKIE = 'mediqu.sid';

let sessionMiddleware = null;
let store = null;

/** Dibuat setelah database siap (store sesi berada di MySQL). */
export async function initSession(pool) {
  const MySQLStore = MySQLStoreFactory(session);
  store = new MySQLStore(
    {
      clearExpired: true,
      checkExpirationInterval: 15 * 60 * 1000,
      expiration: SESSION_TTL_MS,
      createDatabaseTable: true,
      schema: { tableName: 'sessions' },
    },
    pool,
  );
  await store.onReady();
  sessionMiddleware = session({
    name: SESSION_COOKIE,
    secret: env.SESSION_SECRET,
    store,
    resave: false,
    saveUninitialized: false,
    rolling: false,
    cookie: {
      httpOnly: true,
      sameSite: 'lax',
      // Diakses lewat http (localhost / jaringan lokal), jadi cookie tidak bisa `secure`.
      secure: false,
      maxAge: SESSION_TTL_MS,
    },
  });
}

export function sessionGate(req, res, next) {
  if (!sessionMiddleware) return next(Object.assign(new Error('Sesi belum siap'), { code: 'DB_NOT_READY' }));
  return sessionMiddleware(req, res, next);
}

export async function closeSessionStore() {
  if (store) await store.close().catch(() => {});
}
