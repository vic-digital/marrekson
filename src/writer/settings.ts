// Codex settings in the writing app: element types (order, names, default color and look) and
// the default look for each character role. Saved in templates/settings.md.
import { normalizeSettings, type CodexSettings, type Look, type TypeSetting } from '../lib/codex-settings.mjs';
import type { Entry } from './types';

export { SETTINGS_PATH, normalizeSettings, settingsData, typeSlug, ROLE_IDS, SETTINGS_NOTE } from '../lib/codex-settings.mjs';
export type { CodexSettings, Look, TypeSetting };

let current: CodexSettings = normalizeSettings({});
const listeners = new Set<() => void>();

export const getSettings = () => current;
export function setSettings(s: CodexSettings) {
  current = s;
  applyTypeCss();
  for (const fn of listeners) fn();
}
export const onSettings = (fn: () => void) => { listeners.add(fn); };

export const typeByFolder = (folder: string): TypeSetting | undefined => current.types.find((t) => t.folder === folder);
export const folderOf = (type: string) => current.types.find((t) => t.type === type)?.folder ?? (type === 'lore' ? 'lore' : `${type}s`);
export const typeLabel = (folder: string) => typeByFolder(folder)?.label ?? folder;
export const pluralLabel = (folder: string) => typeByFolder(folder)?.plural ?? folder;
export const folderOrder = () => current.types.map((t) => t.folder);
export const folderRank = (folder: string) => {
  const i = current.types.findIndex((t) => t.folder === folder);
  return i < 0 ? current.types.length : i;
};

/** A "colored text" only look, or none, counts as no look of its own. */
const plainish = (style?: string[]) => !style?.length || (style.length === 1 && style[0] === 'text');

/**
 * Fills in what an entry leaves blank from the role default (characters) and then the type default.
 * The type color itself comes through CSS, so it follows light and dark mode.
 */
export function withDefaults(e: Entry, role: string): Entry {
  if (e.style?.includes('plain')) return e;
  const r: Look | undefined = role ? current.roles[role] : undefined;
  const t = typeByFolder(e.folder);
  const style = plainish(e.style) ? (r?.style.length ? r.style : t?.style.length ? t.style : e.style) : e.style;
  const color = e.color || r?.color || '';
  const highlight_color = e.highlight_color || r?.highlight_color || t?.highlight_color || '';
  if (style === e.style && color === (e.color || '') && highlight_color === (e.highlight_color || '')) return e;
  return { ...e, style, color, highlight_color };
}

// Type colors as CSS: a set color replaces the built-in one in both light and dark mode,
// and new types get their dot, badge and name colors too.
function applyTypeCss() {
  let tag = document.getElementById('codex-settings-css');
  if (!tag) {
    tag = document.createElement('style');
    tag.id = 'codex-settings-css';
    document.head.append(tag);
  }
  const ok = (f: string) => /^[a-z0-9-]+$/.test(f);
  const types = current.types.filter((t) => ok(t.folder));
  const vars = types.filter((t) => t.color).map((t) => `--cx-${t.folder}: ${t.color};`).join(' ');
  tag.textContent = [
    vars ? `:root, :root[data-theme='dark'] { ${vars} }` : '',
    ...types.map((t) => `.cx-${t.folder} { --cxc-d: var(--cx-${t.folder}, var(--accent)); } .cx-bg-${t.folder} { --c: var(--cx-${t.folder}, var(--accent)); }`),
  ].join('\n');
}
