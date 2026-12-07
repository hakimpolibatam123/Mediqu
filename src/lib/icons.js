import fs from 'node:fs';
import path from 'node:path';
import { NODE_MODULES_DIR } from '../config/paths.js';
import { logger } from '../services/logger.js';

// Ikon Lucide (lucide-static) di-inline sebagai SVG: 20 px, stroke 1.75 (Bagian 9.4).
const ICON_DIR = path.join(NODE_MODULES_DIR, 'lucide-static', 'icons');
const cache = new Map();

function load(name) {
  if (cache.has(name)) return cache.get(name);
  let svg = '';
  if (/^[a-z0-9-]+$/.test(name)) {
    try {
      svg = fs
        .readFileSync(path.join(ICON_DIR, `${name}.svg`), 'utf8')
        .replace(/<!--[\s\S]*?-->/g, '')
        .replace(/\s+/g, ' ')
        .trim();
    } catch {
      logger.warn(`Ikon tidak ditemukan: ${name}`);
    }
  }
  cache.set(name, svg);
  return svg;
}

export function icon(name, { size = 20, className = '' } = {}) {
  const svg = load(name);
  if (!svg) return '';
  return svg
    .replace(/\sclass="[^"]*"/, ` class="icon${className ? ` ${className}` : ''}"`)
    .replace(/\swidth="\d+"/, ` width="${size}"`)
    .replace(/\sheight="\d+"/, ` height="${size}"`)
    .replace(/\sstroke-width="[\d.]+"/, ' stroke-width="1.75"')
    .replace('<svg ', '<svg aria-hidden="true" focusable="false" ');
}
