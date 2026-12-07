import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
export const SRC_DIR = path.join(ROOT, 'src');
export const VIEWS_DIR = path.join(SRC_DIR, 'views');
export const PUBLIC_DIR = path.join(ROOT, 'public');
export const MIGRATIONS_DIR = path.join(ROOT, 'migrations');
export const LOGS_DIR = path.join(ROOT, 'logs');
export const UPLOADS_DIR = path.join(ROOT, 'uploads');
export const BACKUPS_DIR = path.join(ROOT, 'backups');
export const NODE_MODULES_DIR = path.join(ROOT, 'node_modules');
