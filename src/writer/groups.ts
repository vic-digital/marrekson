// How codex entries are grouped: the order of types, character roles (primary, secondary,
// incidental), secondary elements filed under a primary, and the color toggles above the editor.
import { linkLabel, linkTarget } from './frontmatter';
import type { Entry } from './types';

/** Types in the order the codex lists them come from the codex settings. */
import { getSettings, withDefaults } from './settings';
export { folderRank, folderOrder } from './settings';

export const ROLES = [
  { id: 'primary', label: 'Primary' },
  { id: 'secondary', label: 'Secondary' },
  { id: 'tertiary', label: 'Tertiary' },
  { id: 'incidental', label: 'Incidental' },
];
export const roleOf = (e: Entry) => (e.folder !== 'characters' ? '' : e.role === 'primary' || e.role === 'tertiary' || e.role === 'incidental' ? e.role : 'secondary');
/** Roles that can be filed under a primary and take its secondary look. */
export const isUnderRole = (role: string) => role === 'secondary' || role === 'tertiary';

/** Finds the entry a header value points at: "[[anna|Anna]]", "[[Anna]]" or "Anna". */
export function resolveRef(entries: Entry[], ref: string): Entry | null {
  const raw = (ref || '').trim();
  if (!raw) return null;
  const name = linkLabel(raw).toLowerCase();
  const file = linkTarget(raw).toLowerCase();
  return entries.find((e) => e.path.toLowerCase().endsWith(`/${file}.md`))
    || entries.find((e) => e.name.toLowerCase() === name || e.aliases.some((a) => a.toLowerCase() === name)) || null;
}

export const primaries = (entries: Entry[]) => entries.filter((e) => roleOf(e) === 'primary').sort((a, b) => a.name.localeCompare(b.name));

/** Whether an entry is a secondary element (secondary characters always are). */
export const isSecondary = (e: Entry) => (e.folder === 'characters' ? isUnderRole(roleOf(e)) : !!e.secondary);

/** The primary character a secondary element is filed under, if one is set. */
export function ownerOf(entries: Entry[], e: Entry): Entry | null {
  if (!isSecondary(e) || !e.secondary_to) return null;
  const p = resolveRef(entries, e.secondary_to);
  return p && roleOf(p) === 'primary' && p.id !== e.id ? p : null;
}

/** Characters a plotline belongs to. */
export const plotlineCharacters = (entries: Entry[], e: Entry) =>
  e.folder === 'plotlines' ? (e.characters || []).map((c) => resolveRef(entries, c)).filter((x): x is Entry => !!x && x.folder === 'characters') : [];

/** A secondary element with no look of its own takes its primary's default secondary look. */
// Its own color wins; a plain look ("colored text" only) counts as not set.
export function withInheritedLook(entries: Entry[], e: Entry): Entry {
  if (e.color) return e;
  const p = ownerOf(entries, e);
  if (!p || !(p.secondary_color || p.secondary_style?.length)) return e;
  const plain = !e.style?.length || (e.style.length === 1 && e.style[0] === 'text');
  return {
    ...e,
    color: p.secondary_color || '',
    style: plain && p.secondary_style?.length ? p.secondary_style : e.style,
    highlight_color: e.highlight_color || p.secondary_highlight_color || '',
  };
}

// ----- color toggles above the editor -----
// Kept simple: the four character roles and Places (places, buildings, cities and nations).
// Only Primary is on at first. Other entry types are not colored for now.
export interface Lens { id: string; label: string; on: boolean; title: string }
const LENSES: Lens[] = [
  { id: 'primary', label: 'Primary', on: true, title: 'Primary characters' },
  { id: 'secondary', label: 'Secondary', on: false, title: 'Secondary characters, and other entries marked as secondary' },
  { id: 'tertiary', label: 'Tertiary', on: false, title: 'Tertiary characters: important, but below the secondary tier' },
  { id: 'incidental', label: 'Incidental', on: false, title: 'Incidental characters' },
  { id: 'places', label: 'Places', on: false, title: 'Places, buildings, cities and nations' },
  // Every entry of every type (lore, organizations, artifacts, creatures, events too): shows what has an entry and what doesn't.
  { id: 'all', label: 'All', on: false, title: 'Every codex entry of every type, so you can spot names that have no entry yet' },
];
export const lensList = (): Lens[] => LENSES;
const PLACE_FOLDERS = ['places', 'nations', 'buildings', 'cities'];

export function lensOf(e: Entry): string {
  if (e.folder === 'characters') return roleOf(e);
  if (PLACE_FOLDERS.includes(e.folder)) return 'places';
  if (e.secondary) return 'secondary';
  return e.folder;
}

const LENS_KEY = 'writer-lenses-v2';
export function loadLenses(): Set<string> {
  try {
    const saved = JSON.parse(localStorage.getItem(LENS_KEY) || 'null');
    if (Array.isArray(saved)) return new Set<string>(saved.filter((x) => LENSES.some((l) => l.id === x)));
  } catch { /* ignore */ }
  return new Set(LENSES.filter((l) => l.on).map((l) => l.id));
}
export const saveLenses = (on: Set<string>) => localStorage.setItem(LENS_KEY, JSON.stringify([...on]));

/** The color a point-of-view character has in the text: its own, its primary's, its role's, or the plain character color. Empty when the name has no codex entry. */
export function povColor(entries: Entry[], pov: unknown): string {
  const e = resolveRef(entries.filter((x) => x.folder === 'characters'), String(pov || ''));
  return e ? withDefaults(withInheritedLook(entries, e), roleOf(e)).color || 'var(--cx-characters)' : '';
}
