// Builds the writing app's index (codex entries, chapter titles, books, templates, settings) from a
// project's files. No file system here: the build reads files from disk (vault.mjs) and the
// Pages Function /api/index reads them from the project's GitHub repository.
import YAML from 'yaml';
import { normalizeSettings, SETTINGS_PATH } from './codex-settings.mjs';

export const slugify = (s) =>
  String(s).toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '')
    .replace(/['’]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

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
const dirname = (p) => p.split('/').slice(0, -1).join('/');
const basename = (p, ext = '') => { const b = p.split('/').at(-1); return ext && b.endsWith(ext) ? b.slice(0, -ext.length) : b; };

/** files: Map of repository path -> text (Markdown files only). */
export function buildIndex(files) {
  const md = [...files.keys()].filter((p) => p.endsWith('.md')).sort();
  const read = (p) => splitFrontmatter(files.get(p) || '');
  const bookFiles = md.filter((p) => /^(series|books)\//.test(p));
  const project = files.has('marrekson.md') ? read('marrekson.md').data : {};
  const bookWord = asText(project.words?.book).trim() || 'Book';
  return {
    builtAt: new Date().toISOString(),
    project: { name: asText(project.name), words: project.words && typeof project.words === 'object' ? project.words : {} },
    entries: md.filter((p) => p.startsWith('codex/')).map((rel) => entryOf(rel, read(rel))),
    chapterTitles: Object.fromEntries(bookFiles.filter((p) => /\/chapters\//.test(p)).map((p) => [p, read(p).data.title]).filter(([, t]) => t).map(([p, t]) => [p, String(t)])),
    bookNames: Object.fromEntries(bookFiles.filter((p) => basename(p) === 'book.md').map((p) => {
      const { data } = read(p);
      return [dirname(p), data.number ? `${bookWord} ${data.number}: ${data.name}` : String(data.name || basename(dirname(p)))];
    })),
    books: Object.fromEntries(bookFiles.filter((p) => basename(p) === 'book.md').map((p) => {
      const { data } = read(p);
      // The series' own number (series.md one folder up) orders series in the chapter list.
      const seriesFile = `${dirname(dirname(p))}/series.md`;
      const seriesNumber = files.has(seriesFile) ? Number(read(seriesFile).data.number) || null : null;
      return [dirname(p), {
        name: asText(data.name) || basename(dirname(p)), number: data.number ?? null, seriesNumber,
        series: asText(data.series), author: asText(data.author), leads: asList(data.leads), parts: asList(data.parts),
      }];
    })),
    templates: Object.fromEntries(md.filter((p) => /^templates\/[^/]+\.md$/.test(p) && basename(p, '.md') !== 'settings').map((p) => [basename(p, '.md'), files.get(p)])),
    settings: normalizeSettings(files.has(SETTINGS_PATH) ? read(SETTINGS_PATH).data : {}),
  };
}

function entryOf(rel, { data, body }) {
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
}
