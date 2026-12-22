// Builds the name -> page lookup used to resolve [[wiki links]].
// Runs at build time, from both astro.config and the pages.
import fs from 'node:fs';
import path from 'node:path';
import YAML from 'yaml';
import { normalizeSettings, SETTINGS_PATH } from './codex-settings.mjs';

const ROOT = path.resolve(process.cwd(), 'codex');

// Type folders and their names, in codex order, from templates/settings.md (the writing app's
// ⚙ Settings). Any other folder found under codex/ is listed after them.
function typeLabels() {
  let data = {};
  try {
    const text = fs.readFileSync(path.resolve(process.cwd(), SETTINGS_PATH), 'utf8');
    const m = text.match(/^---\r?\n([\s\S]*?)\r?\n---/);
    data = (m && YAML.parse(m[1])) || {};
  } catch { data = {}; }
  const out = Object.fromEntries(normalizeSettings(data).types.map((t) => [t.folder, t.plural]));
  if (fs.existsSync(ROOT)) {
    for (const d of fs.readdirSync(ROOT, { withFileTypes: true })) {
      if (d.isDirectory() && !(d.name in out)) out[d.name] = d.name.replace(/^./, (c) => c.toUpperCase()).replace(/-/g, ' ');
    }
  }
  return out;
}
export const TYPE_LABELS = typeLabels();

export const slugify = (s) =>
  String(s).toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '')
    .replace(/['’]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

const key = (s) => String(s).trim().toLowerCase().replace(/[’]/g, "'");

function walk(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((d) => {
    const p = path.join(dir, d.name);
    return d.isDirectory() ? walk(p) : d.name.endsWith('.md') ? [p] : [];
  });
}

let cache;
export function linkTable() {
  if (cache) return cache;
  const table = new Map();
  for (const file of walk(ROOT)) {
    const text = fs.readFileSync(file, 'utf8');
    const m = text.match(/^---\n([\s\S]*?)\n---/);
    if (!m) continue;
    let data = {};
    try { data = YAML.parse(m[1]) || {}; } catch { continue; }
    const rel = path.relative(ROOT, file).replace(/\\/g, '/').replace(/\.md$/, '');
    const [type, ...rest] = rel.split('/');
    const url = `/${type}/${rest.map(slugify).join('/')}/`;
    for (const n of [data.name, ...(data.aliases || [])]) {
      if (n && !table.has(key(n))) table.set(key(n), { url, name: data.name });
    }
  }
  cache = table;
  return table;
}

export function resolve(target) {
  return linkTable().get(key(target)) || null;
}

const escapeHtml = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

// Turns "[[Target]]" or "[[Target|label]]" into an HTML link, or a muted span when no entry exists yet.
export function wikiToHtml(text) {
  return escapeHtml(text).replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (_, target, label) => {
    const hit = resolve(target);
    const shown = label || target;
    return hit
      ? `<a class="wiki" href="${hit.url}">${shown}</a>`
      : `<span class="wiki missing" title="No entry yet">${shown}</span>`;
  });
}
