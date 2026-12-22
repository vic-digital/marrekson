// Codex settings: the element types (their order, names, default color and look) and the
// default look for each character role. Stored in templates/settings.md, read by the codex
// site at build time and by the writing app, which can change them in its ⚙ Settings panel.

export const SETTINGS_PATH = 'templates/settings.md';

/** The built-in types, in codex order. A blank color means the built-in color for the theme. */
export const DEFAULT_TYPES = [
  ['character', 'characters', 'Character', 'Characters'],
  ['plotline', 'plotlines', 'Plotline', 'Plotlines'],
  ['place', 'places', 'Place', 'Places'],
  ['lore', 'lore', 'Lore', 'Lore'],
  ['organization', 'organizations', 'Organization', 'Organizations'],
  ['nation', 'nations', 'Nation', 'Nations'],
  ['artifact', 'artifacts', 'Artifact', 'Artifacts'],
  ['creature', 'creatures', 'Creature', 'Creatures'],
  ['event', 'events', 'Event', 'Events'],
].map(([type, folder, label, plural]) => ({ type, folder, label, plural, color: '', style: [], highlight_color: '' }));

export const ROLE_IDS = ['primary', 'secondary', 'tertiary', 'incidental'];
export const DEFAULT_ROLES = {
  primary: { color: '', style: [], highlight_color: '' },
  secondary: { color: '', style: [], highlight_color: '' },
  tertiary: { color: '', style: [], highlight_color: '' },
  incidental: { color: '#8b8b94', style: [], highlight_color: '' },
};

const STYLE_WORDS = ['text', 'bold', 'italic', 'underline', 'box', 'highlight', 'plain'];
const text = (v) => (v == null ? '' : String(v).trim());
const hex = (v) => (/^#[0-9a-fA-F]{3,8}$/.test(text(v)) ? text(v) : '');
const styles = (v) => {
  const raw = Array.isArray(v) ? v.map(String) : text(v).split(/[\s,]+/);
  const list = raw.flatMap((s) => s.split(/[\s,]+/)).filter((s) => STYLE_WORDS.includes(s));
  return list.includes('plain') ? ['plain'] : [...new Set(list)];
};
export const typeSlug = (s) =>
  text(s).toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    .replace(/['’]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

const look = (raw, base) => ({
  color: raw && 'color' in raw ? hex(raw.color) : base.color,
  style: raw && 'style' in raw ? styles(raw.style) : base.style,
  highlight_color: raw && 'highlight_color' in raw ? hex(raw.highlight_color) : base.highlight_color,
});

/** Turns the settings file's header (or nothing) into complete settings. */
export function normalizeSettings(data) {
  const given = Array.isArray(data?.types) ? data.types : [];
  const seen = new Set();
  const types = [];
  for (const raw of given) {
    if (!raw || typeof raw !== 'object') continue;
    const type = typeSlug(raw.type);
    const builtIn = DEFAULT_TYPES.find((t) => t.type === type);
    const folder = builtIn ? builtIn.folder : typeSlug(raw.folder) || `${type}s`;
    if (!type || seen.has(folder)) continue;
    seen.add(folder);
    const label = text(raw.label) || builtIn?.label || type.replace(/^./, (c) => c.toUpperCase());
    types.push({ type, folder, label, plural: text(raw.plural) || builtIn?.plural || `${label}s`, ...look(raw, builtIn || DEFAULT_TYPES[0]) });
  }
  for (const t of DEFAULT_TYPES) if (!seen.has(t.folder)) types.push({ ...t });
  // Characters always come first: the codex list is built around them.
  types.sort((a, b) => (a.folder === 'characters' ? -1 : b.folder === 'characters' ? 1 : 0));
  const roles = {};
  for (const id of ROLE_IDS) roles[id] = look(data?.roles?.[id], DEFAULT_ROLES[id]);
  return { types, roles };
}

/** The settings file's header, in the order the panel shows things. */
export function settingsData(s) {
  const clean = (o) => {
    const out = {};
    if (o.color) out.color = o.color;
    if (o.style?.length) out.style = o.style;
    if (o.highlight_color) out.highlight_color = o.highlight_color;
    return out;
  };
  return {
    type: 'settings',
    types: s.types.map((t) => ({ type: t.type, folder: t.folder, label: t.label, plural: t.plural, ...clean(t) })),
    roles: Object.fromEntries(ROLE_IDS.map((id) => [id, { color: s.roles[id].color, style: s.roles[id].style, highlight_color: s.roles[id].highlight_color }])),
  };
}

export const SETTINGS_NOTE = `# Codex settings

The writing app changes this file from its ⚙ Settings button in the Codex panel.

- **types**: the kinds of codex entry, in the order the codex lists them. \`folder\` is the folder under \`codex/\`.
  A blank \`color\` uses the built-in color for light or dark mode. \`style\` is any of text, bold, italic,
  underline, box, highlight, or plain (no color or styling).
- **roles**: the default look for primary, secondary, tertiary and incidental characters.

An entry's own color and look always win, then its primary's look for secondary elements,
then the role default, then the type default.
`;
