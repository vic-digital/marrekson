// "3 of 12" in the find bar: how many matches the search found, and which one is selected.
import { ViewPlugin, type EditorView, type ViewUpdate } from '@codemirror/view';
import { getSearchQuery, searchPanelOpen, type SearchQuery } from '@codemirror/search';

const LIMIT = 20000;

export const searchCount = ViewPlugin.fromClass(class {
  query: SearchQuery | null = null;
  starts: number[] = [];
  ends: number[] = [];
  more = false;
  label: HTMLElement | null = null;

  constructor(view: EditorView) { this.refresh(view, true); }

  update(u: ViewUpdate) {
    const q = searchPanelOpen(u.state) ? getSearchQuery(u.state) : null;
    const changed = u.docChanged || !q || !this.query || !q.eq(this.query);
    if (changed || u.selectionSet || u.transactions.length) this.refresh(u.view, changed);
  }

  refresh(view: EditorView, recount: boolean) {
    const state = view.state;
    const open = searchPanelOpen(state);
    const q = open ? getSearchQuery(state) : null;
    if (recount) {
      this.query = q;
      this.starts = []; this.ends = []; this.more = false;
      if (q && q.valid && q.search) {
        const cur = q.getCursor(state);
        for (let r = cur.next(); !r.done; r = cur.next()) {
          if (this.starts.length >= LIMIT) { this.more = true; break; }
          this.starts.push(r.value.from); this.ends.push(r.value.to);
        }
      }
    }
    // The panel is drawn by CodeMirror; add the counter once it exists.
    queueMicrotask(() => this.paint(view, q));
  }

  paint(view: EditorView, q: SearchQuery | null) {
    const panel = view.dom.querySelector('.cm-search');
    if (!panel || !q) { this.label?.remove(); this.label = null; return; }
    if (!this.label || !panel.contains(this.label)) {
      this.label = document.createElement('span');
      this.label.className = 'cm-search-count';
      this.label.setAttribute('aria-live', 'polite');
      panel.querySelector('[name=select]')?.before(this.label);
    }
    const total = this.starts.length;
    const n = total ? `${total.toLocaleString()}${this.more ? '+' : ''}` : '';
    if (!q.search) { this.label.textContent = ''; return; }
    if (!total) { this.label.textContent = 'No matches'; return; }
    const sel = view.state.selection.main;
    // Binary search for a match that is exactly the selection.
    let lo = 0, hi = total - 1, at = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (this.starts[mid] < sel.from) lo = mid + 1; else if (this.starts[mid] > sel.from) hi = mid - 1; else { at = mid; break; }
    }
    this.label.textContent = at >= 0 && this.ends[at] === sel.to ? `${(at + 1).toLocaleString()} of ${n}` : `${n} ${total === 1 ? 'match' : 'matches'}`;
  }

  destroy() { this.label?.remove(); }
});
