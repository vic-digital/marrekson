// Reads the dates a writer types ("12 Sep 1911", "1911-09-12", "12–15 Sep 1911",
// "Spring 1911", "~1912") into sortable keys for the timeline.

export interface When {
  /** Sort key, yyyymmdd. */
  start: number;
  end: number;
  /** Known only to the month, season or year. */
  rough: boolean;
  text: string;
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const SEASONS: Record<string, [number, number]> = { spring: [3, 5], summer: [6, 8], autumn: [9, 11], fall: [9, 11], winter: [12, 12] };
const PARTS: Record<string, [number, number]> = { early: [1, 4], mid: [5, 8], middle: [5, 8], late: [9, 12] };
const DAYS = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

const month = (s: string) => { const i = MONTHS.indexOf(s.slice(0, 3).toLowerCase()); return i >= 0 ? i + 1 : 0; };
const key = (y: number, m = 0, d = 0) => y * 10000 + m * 100 + d;

interface Point { y?: number; m?: number; d?: number; m2?: number; rough: boolean }

// One side of a date, possibly missing its year or month (filled in from the other side of a range).
function point(raw: string): Point | null {
  let s = raw.trim().replace(/[.,]/g, ' ').replace(/\s+/g, ' ').trim();
  let rough = false;
  if (/^(~|c |ca |circa |about |around )/i.test(s)) { rough = true; s = s.replace(/^(~|c |ca |circa |about |around )\s*/i, ''); }
  if (/\bAD$|\bCE$/i.test(s)) s = s.replace(/\s*(AD|CE)$/i, '');
  if (!s) return null;
  const toYear = (y: string) => parseInt(y, 10);
  let m: RegExpMatchArray | null;
  if ((m = s.match(/^(\d{3,4})-(\d{1,2})-(\d{1,2})$/))) return { y: toYear(m[1]), m: +m[2], d: +m[3], rough };
  if ((m = s.match(/^(\d{3,4})-(\d{1,2})$/))) return { y: toYear(m[1]), m: +m[2], rough: true };
  if ((m = s.match(/^(\d{1,2}) ([a-z]+)(?: (\d{3,4}))?$/i)) && month(m[2])) return { y: m[3] ? toYear(m[3]) : undefined, m: month(m[2]), d: +m[1], rough };
  if ((m = s.match(/^([a-z]+) (\d{1,2})(?:st|nd|rd|th)?(?: (\d{3,4}))?$/i)) && month(m[1])) return { y: m[3] ? toYear(m[3]) : undefined, m: month(m[1]), d: +m[2], rough };
  if ((m = s.match(/^([a-z]+)(?: (\d{3,4}))?$/i)) && month(m[1])) return { y: m[2] ? toYear(m[2]) : undefined, m: month(m[1]), rough: true };
  if ((m = s.match(/^(\d{1,2})$/))) return { d: +m[1], rough };
  if ((m = s.match(/^(early|mid|middle|late) ([a-z]+) (\d{3,4})$/i)) && SEASONS[m[2].toLowerCase()]) {
    // "Early Summer 1911" is June, "Mid Summer" July, "Late Summer" August.
    const first = SEASONS[m[2].toLowerCase()][0];
    const step = /^early/i.test(m[1]) ? 0 : /^late/i.test(m[1]) ? 2 : 1;
    const mo = ((first - 1 + step) % 12) + 1;
    return { y: toYear(m[3]) + (first === 12 && step > 0 ? 1 : 0), m: mo, rough: true };
  }
  if ((m = s.match(/^(early|mid|middle|late) ([a-z]+)(?: (\d{3,4}))?$/i)) && month(m[2]) && m[3]) {
    // "Early March 1945" is the 1st, "Mid March" the 15th, "Late March" the 22nd.
    const d = /^early/i.test(m[1]) ? 1 : /^late/i.test(m[1]) ? 22 : 15;
    return { y: toYear(m[3]), m: month(m[2]), d, rough: true };
  }
  if ((m = s.match(/^([a-z]+) (\d{3,4})$/i)) && SEASONS[m[1].toLowerCase()]) { const [a, b] = SEASONS[m[1].toLowerCase()]; return { y: toYear(m[2]), m: a, m2: b, rough: true }; }
  if ((m = s.match(/^([a-z]+) (\d{3,4})$/i)) && PARTS[m[1].toLowerCase()]) { const [a, b] = PARTS[m[1].toLowerCase()]; return { y: toYear(m[2]), m: a, m2: b, rough: true }; }
  if ((m = s.match(/^(\d{3,4})s$/))) return { y: toYear(m[1]), m: 1, m2: 12, rough: true };
  if ((m = s.match(/^(\d{3,4})$/))) return { y: toYear(m[1]), rough: true };
  return null;
}

const startOf = (p: Point) => key(p.y!, p.m || 1, p.d || 1);
const endOf = (p: Point) => {
  const m = p.m2 || p.m || 12;
  return key(p.y!, m, p.d || DAYS[m - 1]);
};

/** Reads a date or range. Returns null when it can't tell. */
export function parseWhen(text: unknown): When | null {
  const s = String(text ?? '').trim();
  if (!s) return null;
  const halves = s.split(/\s+(?:to|until|through|thru)\s+|\s*[–—]\s*|\s+-\s+|(?<=\d)-(?=\d{1,2}\s+(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec))|(?<=^\d{4})-(?=\d{4}$)/i);
  const a = point(halves[0]);
  const b = halves.length > 1 ? point(halves.slice(1).join(' - ')) : null;
  if (!a) return null;
  if (b) {
    // "12–15 Sep 1911": the first half borrows month and year from the second.
    if (a.y === undefined) a.y = b.y;
    if (a.m === undefined && a.d !== undefined) a.m = b.m;
    if (b.y === undefined) b.y = a.y;
    if (b.m === undefined && b.d !== undefined) b.m = a.m;
  }
  if (a.y === undefined || (b && b.y === undefined)) return null;
  const start = startOf(a);
  const end = b ? endOf(b) : endOf(a);
  return { start, end: Math.max(start, end), rough: a.rough, text: s };
}

const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** A short label for a sort key: "12 Sep 1911", or "Sep 1911" / "1911" for rough dates. */
export function formatKey(k: number, rough = false) {
  const y = Math.floor(k / 10000);
  const m = Math.floor(k / 100) % 100;
  const d = k % 100;
  if (rough) return m > 1 || d > 1 ? `~${MON[m - 1]} ${y}` : `~${y}`;
  return `${d} ${MON[m - 1]} ${y}`;
}

/**
 * The soft date: the exact day a vague date counts as ("1911" is 1 Jan 1911, "March 1945" is 1 Mar 1945,
 * "Early Summer 1911" is 1 Jun 1911), with an end date when there is one. Returns the typed text if it can't tell.
 */
export function softDate(text: unknown, endText?: unknown) {
  const w = parseWhen(text);
  if (!w) return String(text ?? '');
  const e = endText ? parseWhen(endText) : null;
  const start = formatKey(w.start);
  return e ? `${start} – ${formatKey(e.rough ? e.start : e.end)}` : start;
}

/** A date and an optional end date read together. */
export function whenOf(text: unknown, endText?: unknown): When | null {
  const w = parseWhen(text);
  if (!w) return null;
  const e = endText ? parseWhen(endText) : null;
  return e ? { ...w, end: Math.max(w.start, e.rough ? e.start : e.end) } : w;
}

/** The sort key of the day after. */
export function nextDay(k: number): number {
  const y = Math.floor(k / 10000), m = Math.floor(k / 100) % 100, d = k % 100;
  if (d < new Date(Date.UTC(y, m, 0)).getUTCDate()) return k + 1;
  return m === 12 ? key(y + 1, 1, 1) : key(y, m + 1, 1);
}
