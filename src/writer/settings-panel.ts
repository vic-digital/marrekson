// The ⚙ Settings view in the Codex panel: default color and look for each element type and each
// character role, the order of types, and new types. Saves templates/settings.md (plus a
// template for each new type) in one commit.
import { api, ApiError } from './api';
import { LOOKS, PLAIN, looks, lookClass, lookStyle } from './codex-extension';
import { fillTemplate, makeFile } from './frontmatter';
import { getSettings, normalizeSettings, settingsData, typeSlug, ROLE_IDS, SETTINGS_PATH, SETTINGS_NOTE, type CodexSettings, type Look, type TypeSetting } from './settings';
import type { Entry } from './types';

export const SWATCHES = ['#7c3aed', '#2563eb', '#0891b2', '#059669', '#65a30d', '#ca8a04', '#ea580c', '#dc2626', '#db2777', '#9333ea', '#78716c', '#0f172a'];
const LOOK_LABELS: Record<string, string> = { text: 'Colored text', bold: 'Bold', italic: 'Italic', underline: 'Underline', box: 'Box', highlight: 'Highlight' };
const ROLE_LABELS: Record<string, [string, string]> = {
  primary: ['Primary characters', 'The four POV leads usually have colors of their own, so this rarely shows.'],
  secondary: ['Secondary characters', 'Used when a secondary character has no look of its own and its primary sets none.'],
  tertiary: ['Tertiary characters', 'Used when a tertiary character has no look of its own and its primary sets none.'],
  incidental: ['Incidental characters', 'Gray to start with, so passing names stay quiet.'],
};

export interface SettingsContext {
  /** The settings file's version, if it exists, so saving does not overwrite someone else's change. */
  sha: () => string | undefined;
  loading: () => boolean;
  templates: () => Record<string, string>;
  entries: () => Entry[];
  close: () => void;
  saved: (s: CodexSettings, sha: string | undefined, newTemplates: Record<string, string>) => void;
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, props: Record<string, unknown> = {}, ...kids: (Node | string)[]) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === 'style' || k === 'role') { if (v) node.setAttribute(k, String(v)); }
    else (node as unknown as Record<string, unknown>)[k] = v;
  }
  node.append(...kids);
  return node;
}

const clone = (s: CodexSettings): CodexSettings => JSON.parse(JSON.stringify(s));

// One draft per visit to the panel, kept while the panel re-renders.
let draft: CodexSettings | null = null;
let added = new Set<string>();
const openCards = new Set<string>();
/** Starts the next visit from the saved settings. */
export function discardSettingsDraft() { draft = null; added = new Set(); }

export function renderSettings(body: HTMLElement, ctx: SettingsContext) {
  const back = el('button', { type: 'button', className: 'link' }, '← All entries');
  back.onclick = () => { draft = null; added = new Set(); ctx.close(); };
  body.append(back, el('h2', { className: 'settings-title' }, 'Codex settings'));
  if (ctx.loading()) { body.append(el('p', { className: 'quiet' }, 'Loading…')); return; }
  if (!draft) { draft = clone(getSettings()); added = new Set(); }
  const d = draft;
  const rerender = () => { body.replaceChildren(); renderSettings(body, ctx); };

  const error = el('p', { className: 'error', role: 'alert' });
  const actions = () => {
    const save = el('button', { type: 'button', className: 'primary' }, 'Save');
    const cancel = el('button', { type: 'button' }, 'Cancel');
    save.onclick = () => void doSave(save);
    cancel.onclick = () => { draft = null; added = new Set(); ctx.close(); };
    return el('div', { className: 'actions settings-actions' }, cancel, save);
  };
  async function doSave(btn: HTMLButtonElement) {
    error.textContent = '';
    for (const b of body.querySelectorAll<HTMLButtonElement>('.settings-actions button')) b.disabled = true;
    btn.textContent = 'Saving…';
    const clean = normalizeSettings(settingsData(d));
    const files: { path: string; content: string; sha?: string }[] = [{ path: SETTINGS_PATH, content: makeFile(settingsData(clean), SETTINGS_NOTE), sha: ctx.sha() }];
    const newTemplates: Record<string, string> = {};
    const have = ctx.templates();
    for (const t of clean.types) {
      if (!added.has(t.folder) || have[t.type]) continue;
      const base = have.lore || '---\ntype: lore\nname: ""\naliases: []\nsummary: ""\ntags: []\nsecondary: false\nsecondary_to: ""\ncolor: ""\nstyle: ""\nstatus: draft\n---\n\n## Overview\n\n## Notes\n';
      newTemplates[t.type] = fillTemplate(base, { type: t.type });
      files.push({ path: `templates/${t.type}.md`, content: newTemplates[t.type] });
    }
    try {
      const res = await api.batch(files, 'Update codex settings');
      const sha = res.files.find((f) => f.path === SETTINGS_PATH)?.sha || undefined;
      draft = null;
      added = new Set();
      ctx.saved(clean, sha, newTemplates);
    } catch (err) {
      error.textContent = err instanceof ApiError && err.status === 409
        ? 'The settings were changed somewhere else. Go back to All entries and open Settings again, then redo your change.'
        : err instanceof ApiError ? err.message : 'Could not save the settings.';
      for (const b of body.querySelectorAll<HTMLButtonElement>('.settings-actions button')) b.disabled = false;
      btn.textContent = 'Save';
    }
  }

  body.append(actions(), el('p', { className: 'quiet' }, 'The default color and look for each kind of entry. An entry’s own color and look always win, then the look its primary sets for secondary elements, then the role, then the type.'));

  // ----- element types -----
  body.append(el('h3', { className: 'settings-head' }, 'Element types'));
  const count = (folder: string) => ctx.entries().filter((e) => e.folder === folder).length;
  d.types.forEach((t, i) => {
    const key = `type:${t.folder}`;
    const card = el('details', { className: 'settings-card', open: openCards.has(key) });
    card.addEventListener('toggle', () => { if (card.open) openCards.add(key); else openCards.delete(key); });
    const dot = el('span', { className: `dot cx-bg-${t.folder}` });
    const sample = el('span', {}, t.plural);
    const name = el('span', { className: 'settings-name' }, t.plural);
    const paintHead = () => {
      dot.setAttribute('style', t.color ? `--c: ${t.color}` : '');
      sample.className = `${lookClass({ folder: t.folder, style: t.style })} preview`;
      sample.setAttribute('style', lookStyle(t));
      sample.textContent = t.label;
      name.textContent = t.plural;
    };
    card.append(el('summary', {}, dot, name, el('small', {}, `${count(t.folder)}${added.has(t.folder) ? ' · new' : ''}`), sample));

    const single = el('input', { value: t.label });
    const plural = el('input', { value: t.plural });
    single.oninput = () => { t.label = single.value.trim() || t.label; paintHead(); };
    plural.oninput = () => { t.plural = plural.value.trim() || t.plural; paintHead(); };
    card.append(el('div', { className: 'settings-names' },
      el('label', {}, 'Name for one', single), el('label', {}, 'Name for several', plural)));
    card.append(lookEditor(t, t.folder, 'Built-in', 'Use the built-in color for this type (it changes with dark mode)', paintHead));

    if (t.folder !== 'characters') {
      const moves = el('div', { className: 'settings-moves' }, el('small', {}, 'Order in the codex:'));
      const up = el('button', { type: 'button', className: 'link', disabled: i <= 1 }, '↑ Move up');
      const down = el('button', { type: 'button', className: 'link', disabled: i >= d.types.length - 1 }, '↓ Move down');
      up.onclick = () => { [d.types[i - 1], d.types[i]] = [d.types[i], d.types[i - 1]]; rerender(); };
      down.onclick = () => { [d.types[i + 1], d.types[i]] = [d.types[i], d.types[i + 1]]; rerender(); };
      moves.append(up, down);
      card.append(moves);
    } else {
      card.append(el('p', { className: 'quiet' }, 'Characters always come first in the codex.'));
    }
    paintHead();
    body.append(card);
  });

  // ----- new type -----
  const addBox = el('details', { className: 'settings-card settings-add', open: openCards.has('add') });
  addBox.addEventListener('toggle', () => { if (addBox.open) openCards.add('add'); else openCards.delete('add'); });
  const one = el('input', { placeholder: 'e.g. Faction', autocomplete: 'off' });
  const many = el('input', { placeholder: 'e.g. Factions', autocomplete: 'off' });
  let manyTouched = false;
  one.oninput = () => { if (!manyTouched) many.value = one.value.trim() ? `${one.value.trim()}s` : ''; };
  many.oninput = () => { manyTouched = true; };
  const color = el('input', { type: 'color', value: SWATCHES[(d.types.length * 5) % SWATCHES.length], title: 'Its color' });
  const addErr = el('p', { className: 'error', role: 'alert' });
  const add = el('button', { type: 'button' }, 'Add type');
  add.onclick = () => {
    const label = one.value.trim();
    const pluralName = many.value.trim() || `${label}s`;
    const type = typeSlug(label);
    const folder = typeSlug(pluralName);
    if (!type || !folder) { addErr.textContent = 'Give the new type a name.'; return; }
    if (['settings', 'scrap', 'book', 'series', 'chapter', 'card'].includes(type)) { addErr.textContent = 'That name is used by the app. Try another.'; return; }
    if (d.types.some((x) => x.type === type || x.folder === folder)) { addErr.textContent = `There is already a type called ${label}.`; return; }
    d.types.push({ type, folder, label, plural: pluralName, color: color.value, style: [], highlight_color: '' });
    added.add(folder);
    openCards.delete('add');
    openCards.add(`type:${folder}`);
    rerender();
  };
  addBox.append(el('summary', {}, el('span', { className: 'settings-name' }, '+ Add an element type')),
    el('p', { className: 'quiet' }, 'New entries of this type go in their own folder in the codex, and the type shows up in New codex entry, the codex list and the codex site. Names can be changed later.'),
    el('div', { className: 'settings-names' }, el('label', {}, 'Name for one', one), el('label', {}, 'Name for several', many)),
    el('label', { className: 'check' }, color, 'Color'), add, addErr);
  body.append(addBox);

  // ----- roles -----
  body.append(el('h3', { className: 'settings-head' }, 'Character roles'));
  for (const id of ROLE_IDS) {
    const r = d.roles[id];
    const [title, note] = ROLE_LABELS[id] || [id, ''];
    const key = `role:${id}`;
    const card = el('details', { className: 'settings-card', open: openCards.has(key) });
    card.addEventListener('toggle', () => { if (card.open) openCards.add(key); else openCards.delete(key); });
    const dot = el('span', { className: 'dot cx-bg-characters' });
    const sample = el('span', {}, 'Name');
    const paintHead = () => {
      dot.setAttribute('style', r.color ? `--c: ${r.color}` : '');
      sample.className = `${lookClass({ folder: 'characters', style: r.style })} preview`;
      sample.setAttribute('style', lookStyle(r));
    };
    card.append(el('summary', {}, dot, el('span', { className: 'settings-name' }, title), sample),
      el('p', { className: 'quiet' }, note),
      lookEditor(r, 'characters', 'Type color', 'Use the Characters color', paintHead));
    paintHead();
    body.append(card);
  }

  body.append(error, actions());
}

/** Color, look and highlight pickers for one default look. Changes the look in place. */
function lookEditor(look: Look, folder: string, defLabel: string, defTitle: string, changed: () => void) {
  const box = el('div', { className: 'look-editor' });
  const chosen = new Set(look.style.length ? looks(look.style) : ['text']);
  const store = () => {
    look.style = chosen.has(PLAIN) ? [PLAIN] : LOOKS.filter((l) => chosen.has(l));
    if (look.style.length === 1 && look.style[0] === 'text') look.style = [];
  };
  const swatchRow = (get: () => string, put: (c: string) => void, label: string, title: string) => {
    const row = el('div', { className: 'swatches' });
    const picker = el('input', { type: 'color', value: get() || '#7c3aed', title: 'Any color' });
    const def = el('button', { type: 'button', className: 'swatch default', title }, label);
    def.dataset.color = '';
    def.onclick = () => { put(''); paint(); };
    row.append(def);
    for (const c of SWATCHES) {
      const b = el('button', { type: 'button', className: 'swatch', title: c });
      b.style.background = c;
      b.dataset.color = c;
      b.onclick = () => { put(c); picker.value = c; paint(); };
      row.append(b);
    }
    picker.oninput = () => { put(picker.value); paint(); };
    row.append(picker);
    return row;
  };
  const colorRow = swatchRow(() => look.color, (c) => { look.color = c; if (c && chosen.has(PLAIN)) { chosen.clear(); chosen.add('text'); boxes.get('text')!.checked = true; } store(); }, defLabel, defTitle);
  const hlRow = swatchRow(() => look.highlight_color, (c) => { look.highlight_color = c; }, 'Same color', 'Highlight in the main color');
  const lookBox = el('div', { className: 'looks' });
  const boxes = new Map<string, HTMLInputElement>();
  for (const l of LOOKS) {
    const cb = el('input', { type: 'checkbox', checked: chosen.has(l) });
    cb.onchange = () => { chosen.delete(PLAIN); if (cb.checked) chosen.add(l); else chosen.delete(l); store(); paint(); };
    boxes.set(l, cb);
    lookBox.append(el('label', { className: 'check' }, cb, LOOK_LABELS[l]));
  }
  const clear = el('button', { type: 'button', className: 'link remove-all', title: 'No color, highlight or styling: names look like the rest of the text' }, '✕ Remove all');
  clear.onclick = () => { chosen.clear(); chosen.add(PLAIN); look.color = ''; look.highlight_color = ''; for (const cb of boxes.values()) cb.checked = false; store(); paint(); };
  lookBox.append(clear);
  const hlField = el('div', { className: 'hl-field' }, el('div', { className: 'field-label' }, 'Highlight color'), hlRow);
  const preview = el('span', {}, 'Sample name');
  box.append(el('div', { className: 'field-label' }, 'Color'), colorRow, el('div', { className: 'field-label' }, 'Look'), lookBox, hlField,
    el('p', { className: 'preview-line' }, 'Preview: ', preview));
  function paint() {
    for (const [row, val] of [[colorRow, look.color], [hlRow, look.highlight_color]] as const)
      for (const b of row.querySelectorAll<HTMLButtonElement>('button')) b.setAttribute('aria-pressed', String((b.dataset.color || '') === val));
    hlField.hidden = !chosen.has('highlight');
    preview.className = `${lookClass({ folder, style: look.style })} preview`;
    preview.setAttribute('style', lookStyle(look));
    changed();
  }
  paint();
  return box;
}
