// Reads the vault (codex entries, chapters, templates) at build time for the writing app.
import fs from 'node:fs';
import path from 'node:path';
import YAML from 'yaml';
import { slugify } from './links.mjs';
import { normalizeSettings, SETTINGS_PATH } from './codex-settings.mjs';

const ROOT = process.cwd();

function walk(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((d) => {
    const p = path.join(dir, d.name);
    return d.isDirectory() ? walk(p) : d.name.endsWith('.md') ? [p] : [];
  });
}

export function splitFrontmatter(text) {
  const m = text.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?/);
  if (!m) return { data: {}, body: text };
  let data = {};
  try { data = YAML.parse(m[1]) || {}; } catch { data = {}; }
  return { data, body: text.slice(m[0].length) };
}

const LOOKS = ['text', 'bold', 'italic', 'underline', 'box', 'highlight'];
const asList = (v) => (Array.isArray(v) ? v.map(String) : v ? [String(v)] : []);
const asText = (v) => (v == null ? '' : String(v));

export function codexEntries() {
  return walk(path.join(ROOT, 'codex')).map((file) => {
    const rel = path.relative(ROOT, file).replace(/\\/g, '/');
    const { data, body } = splitFrontmatter(fs.readFileSync(file, 'utf8'));
    const [, folder, ...rest] = rel.replace(/\.md$/, '').split('/');
    return {
      id: `${folder}/${rest.join('/')}`,
      path: rel,
      folder,
      url: `/${folder}/${rest.map(slugify).join('/')}/`,
      type: asText(data.type),
      name: asText(data.name) || rest.at(-1),
      aliases: asList(data.aliases),
      exclude: asList(data.exclude),
      summary: asText(data.summary),
      image: asText(data.image),
      music: asList(data.music),
      track: data.track !== false,
      match_case: data.match_case !== false,
      status: asText(data.status),
      color: /^#[0-9a-fA-F]{3,8}$/.test(asText(data.color)) ? asText(data.color) : '',
      style: asList(data.style).flatMap((s) => s.split(/[\s,]+/)).filter((s) => LOOKS.includes(s) || s === 'plain'),
      highlight_color: /^#[0-9a-fA-F]{3,8}$/.test(asText(data.highlight_color)) ? asText(data.highlight_color) : '',
      tags: asList(data.tags),
      role: folder === 'characters' ? (['primary', 'secondary', 'tertiary', 'incidental'].includes(asText(data.role)) ? asText(data.role) : 'secondary') : '',
      secondary: data.secondary === true,
      secondary_to: asText(data.secondary_to),
      characters: asList(data.characters),
      secondary_color: /^#[0-9a-fA-F]{3,8}$/.test(asText(data.secondary_color)) ? asText(data.secondary_color) : '',
      secondary_style: asList(data.secondary_style).flatMap((s) => s.split(/[\s,]+/)).filter((s) => LOOKS.includes(s) || s === 'plain'),
      secondary_highlight_color: /^#[0-9a-fA-F]{3,8}$/.test(asText(data.secondary_highlight_color)) ? asText(data.secondary_highlight_color) : '',
      facts: {
        home: asText(data.home),
        members: asList(data.members),
        nation: asText(data.nation),
        organizations: asList(data.organizations),
        parents: asList(data.parents),
        adoptive_parents: asList(data.adoptive_parents),
        spouse: asText(data.spouse),
        children: asList(data.children),
        born: asText(data.born),
        died: asText(data.died),
        date: asText(data.date),
        place: asList(data.place),
        participants: asList(data.participants),
      },
      excerpt: body.trim().slice(0, 1200),
    };
  });
}

const bookFiles = () => ['series', 'books'].flatMap((d) => walk(path.join(ROOT, d)));

export function chapterTitles() {
  const out = {};
  for (const file of bookFiles()) {
    const rel = path.relative(ROOT, file).replace(/\\/g, '/');
    if (!/\/chapters\//.test(rel)) continue;
    const { data } = splitFrontmatter(fs.readFileSync(file, 'utf8'));
    if (data.title) out[rel] = String(data.title);
  }
  return out;
}

export function books() {
  const out = {};
  for (const file of bookFiles()) {
    if (path.basename(file) !== 'book.md') continue;
    const rel = path.relative(ROOT, path.dirname(file)).replace(/\\/g, '/');
    const { data } = splitFrontmatter(fs.readFileSync(file, 'utf8'));
    // The series' own number (series.md one folder up) orders series in the chapter list.
    const seriesFile = path.join(path.dirname(path.dirname(file)), 'series.md');
    const seriesNumber = fs.existsSync(seriesFile) ? Number(splitFrontmatter(fs.readFileSync(seriesFile, 'utf8')).data.number) || null : null;
    out[rel] = {
      name: asText(data.name) || path.basename(path.dirname(file)), number: data.number ?? null, seriesNumber,
      series: asText(data.series), author: asText(data.author),
      leads: asList(data.leads), parts: asList(data.parts),
    };
  }
  return out;
}

export function bookNames() {
  const out = {};
  for (const file of bookFiles()) {
    if (path.basename(file) !== 'book.md') continue;
    const rel = path.relative(ROOT, path.dirname(file)).replace(/\\/g, '/');
    const { data } = splitFrontmatter(fs.readFileSync(file, 'utf8'));
    out[rel] = data.number ? `Book ${data.number}: ${data.name}` : String(data.name || path.basename(path.dirname(file)));
  }
  return out;
}

export function templates() {
  const out = {};
  for (const file of walk(path.join(ROOT, 'templates'))) {
    const name = path.basename(file, '.md');
    if (name !== 'settings') out[name] = fs.readFileSync(file, 'utf8');
  }
  return out;
}

/** Codex settings (types, colors, looks) from templates/settings.md. */
export function codexSettings() {
  const file = path.join(ROOT, SETTINGS_PATH);
  return normalizeSettings(fs.existsSync(file) ? splitFrontmatter(fs.readFileSync(file, 'utf8')).data : {});
}
