// Reads the vault from disk at build time for the writing app (the same index /api/index builds from GitHub).
import fs from 'node:fs';
import path from 'node:path';
import { buildIndex } from './vault-core.mjs';

export { splitFrontmatter } from './vault-core.mjs';

function walk(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((d) => {
    const p = path.join(dir, d.name);
    return d.isDirectory() ? walk(p) : d.name.endsWith('.md') ? [p] : [];
  });
}

/** The index for the project in `root` (default: this folder). */
export function indexFromDisk(root = process.cwd()) {
  const files = new Map();
  for (const d of ['codex', 'series', 'books', 'templates']) {
    for (const f of walk(path.join(root, d))) files.set(path.relative(root, f).replace(/\\/g, '/'), fs.readFileSync(f, 'utf8'));
  }
  const marker = path.join(root, 'marrekson.md');
  if (fs.existsSync(marker)) files.set('marrekson.md', fs.readFileSync(marker, 'utf8'));
  return buildIndex(files);
}
