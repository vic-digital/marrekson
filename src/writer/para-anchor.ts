// Ties a picture to its paragraph by the paragraph's opening words. Used by the editor and by exports.
import { withoutSceneNames } from './scenes';

/** `at`: the paragraph's opening words. `n`: which one, when several paragraphs start the same (0 or absent: the first). */
export interface Anchor { at: string; n?: number }

/** The opening words that tie a picture to its paragraph: plain text, first 60 characters. */
export const anchorOf = (line: string) => withoutSceneNames(line).replace(/[*_=]|<\/?(u|mark)\b[^>]*>|\\/g, '').replace(/\s+/g, ' ').trim().slice(0, 60);

/** The anchor for one line of a chapter, or null for a line a picture can't belong to (blank, a scene break). */
export function anchorAt(lines: string[], i: number): Anchor | null {
  const at = anchorOf(lines[i] || '');
  if (!at) return null;
  let n = 0;
  for (let k = 0; k < i; k++) if (anchorOf(lines[k]) === at) n++;
  return n ? { at, n } : { at };
}

/**
 * The line each picture belongs to (-1 when its paragraph is gone). A paragraph with exactly those opening
 * words comes first; one that only begins with them (a short paragraph that has grown) is the fallback.
 */
export function findAnchors(lines: string[], anchors: Anchor[]): number[] {
  const all = lines.map(anchorOf);
  return anchors.map(({ at, n = 0 }) => {
    if (!at) return -1;
    const exact = all.flatMap((a, i) => (a === at ? [i] : []));
    if (exact.length) return exact[Math.min(n, exact.length - 1)];
    return all.findIndex((a) => a.startsWith(at));
  });
}
