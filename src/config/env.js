// Harus menjadi modul pertama yang dimuat: menetapkan zona waktu sebelum modul lain membuat Date.
process.env.TZ = 'Asia/Jakarta';

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import dotenv from 'dotenv';
import { z } from 'zod';
import { ROOT } from './paths.js';

const ENV_PATH = path.join(ROOT, '.env');
const EXAMPLE_PATH = path.join(ROOT, '.env.example');

const randomHex = () => crypto.randomBytes(32).toString('hex');

/**
 * Pastikan .env ada dan SESSION_SECRET / APP_KEY terisi.
 * Membuat .env dari .env.example bila belum ada (lihat DECISIONS.md D-03).
 */
function ensureEnvFile() {
  let content;
  if (fs.existsSync(ENV_PATH)) {
    content = fs.readFileSync(ENV_PATH, 'utf8');
  } else if (fs.existsSync(EXAMPLE_PATH)) {
    content = fs.readFileSync(EXAMPLE_PATH, 'utf8');
  } else {
    content = 'SESSION_SECRET=\nAPP_KEY=\n';
  }
  let changed = !fs.existsSync(ENV_PATH);
  for (const key of ['SESSION_SECRET', 'APP_KEY']) {
    const re = new RegExp(`^${key}=\\s*$`, 'm');
    if (re.test(content)) {
      content = content.replace(re, `${key}=${randomHex()}`);
      changed = true;
    } else if (!new RegExp(`^${key}=`, 'm').test(content)) {
      content += `\n${key}=${randomHex()}\n`;
      changed = true;
    }
  }
  if (changed) fs.writeFileSync(ENV_PATH, content, 'utf8');
}

ensureEnvFile();
dotenv.config({ path: ENV_PATH, quiet: true });

const schema = z.object({
  NODE_ENV: z.enum(['production', 'development', 'test']).default('production'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  DB_HOST: z.string().default('127.0.0.1'),
  DB_PORT: z.coerce.number().int().default(3306),
  DB_USER: z.string().default('root'),
  DB_PASSWORD: z.string().default(''),
  DB_NAME: z.string().regex(/^[A-Za-z0-9_]+$/, 'DB_NAME hanya boleh huruf, angka, dan garis bawah').default('mediqu'),
  SESSION_SECRET: z.string().min(32, 'SESSION_SECRET minimal 32 karakter'),
  APP_KEY: z.string().regex(/^[0-9a-fA-F]{64}$/, 'APP_KEY harus 32 byte dalam format hex (64 karakter)'),
  XAMPP_PATH: z.string().default('C:\\xampp'),
  SEED_DEMO: z
    .string()
    .default('false')
    .transform((v) => v.trim().toLowerCase() === 'true'),
});

const parsed = schema.safeParse(process.env);
if (!parsed.success) {
  const issues = parsed.error.issues.map((i) => `- ${i.path.join('.')}: ${i.message}`).join('\n');
  console.error(`Konfigurasi .env tidak valid:\n${issues}`);
  process.exit(1);
}

export const env = Object.freeze(parsed.data);
export const isProduction = env.NODE_ENV === 'production';
