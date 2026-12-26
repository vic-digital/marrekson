import type { Entry } from './types';
import { blankSceneNames } from './scenes';

export interface Hit { from: number; to: number; entry: Entry }

/** Stands in for a phrase that must not be colored. */
const BLOCK = { id: '' } as Entry;

const escapeTerm = (s: string) =>
  s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/['’]/g, "['’]").replace(/\s+/g, '\\s+');

const normalize = (s: string) => s.replace(/’/g, "'").replace(/\s+/g, ' ');

function compile(terms: string[], flags: string): RegExp | null {
  if (!terms.length) return null;
  const alt = [...terms].sort((a, b) => b.length - a.length).map(escapeTerm).join('|');
  return new RegExp(`(?<![\\p{L}\\p{N}_])(?:${alt})(?![\\p{L}\\p{N}_])`, flags);
}

// Finds every codex name and alias in a piece of text. Longest names win, so
// "Crown Heir of Troka" beats "Troka", and matches never overlap.
// An entry's `exclude` phrases ("William Wallace" on William Cavendish) are matched too, as
// blockers: being longer they swallow the name inside them, and are then dropped from the results.
export class Matcher {
  private sensitive: RegExp | null;
  private insensitive: RegExp | null;
  private exact = new Map<string, Entry>();
  private lower = new Map<string, Entry>();
  readonly size: number;

  constructor(entries: Entry[]) {
    const s: string[] = [];
    const i: string[] = [];
    for (const e of entries) {
      if (!e.track) continue;
      for (const raw of [e.name, ...e.aliases]) {
        const term = (raw || '').trim();
        if (term.length < 2) continue;
        const key = normalize(term);
        if (e.match_case) {
          if (!this.exact.has(key)) { this.exact.set(key, e); s.push(term); }
        } else if (!this.lower.has(key.toLowerCase())) {
          this.lower.set(key.toLowerCase(), e); i.push(term);
        }
      }
      for (const raw of e.exclude || []) {
        const term = (raw || '').trim();
        if (term.length < 2) continue;
        const key = normalize(term);
        if (e.match_case) { if (!this.exact.has(key)) { this.exact.set(key, BLOCK); s.push(term); } }
        else if (!this.lower.has(key.toLowerCase())) { this.lower.set(key.toLowerCase(), BLOCK); i.push(term); }
      }
    }
    this.sensitive = compile(s, 'gu');
    this.insensitive = compile(i, 'giu');
    this.size = s.length + i.length;
  }

  find(source: string): Hit[] {
    const text = blankSceneNames(source); // a scene's name is not part of the story
    const hits: Hit[] = [];
    const run = (re: RegExp | null, lookup: (m: string) => Entry | undefined) => {
      if (!re) return;
      re.lastIndex = 0;
      for (const m of text.matchAll(re)) {
        const entry = lookup(normalize(m[0]));
        if (entry) hits.push({ from: m.index!, to: m.index! + m[0].length, entry });
      }
    };
    run(this.sensitive, (m) => this.exact.get(m));
    run(this.insensitive, (m) => this.lower.get(m.toLowerCase()));
    if (!this.insensitive || !this.sensitive) return hits.filter((h) => h.entry !== BLOCK);
    hits.sort((a, b) => a.from - b.from || b.to - a.to);
    const out: Hit[] = [];
    let end = -1;
    for (const h of hits) if (h.from >= end) { out.push(h); end = h.to; }
    return out.filter((h) => h.entry !== BLOCK);
  }
}
