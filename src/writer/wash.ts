// POV color washes on Board cards and Timeline entries. Blues and purples read darker than
// greens and oranges on the page, so they get a brighter, more saturated tint and a stronger wash.
function hexToHsl(hex: string): [number, number, number] | null {
  const m = hex.trim().match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i);
  if (!m) return null;
  const h = m[1].length === 3 ? m[1].split('').map((c) => c + c).join('') : m[1];
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);
  const max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2;
  if (max === min) return [0, 0, l * 100];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  const hue = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [hue * 60, s * 100, l * 100];
}

/** Inline style for an element washed in a POV color: sets --lead (edge) and --wash (strength). */
export function washStyle(color: string | undefined | null): string {
  if (!color) return '';
  const hsl = hexToHsl(color);
  if (hsl && hsl[0] >= 200 && hsl[0] <= 300 && hsl[1] > 15) {
    const [h, s, l] = hsl;
    const lead = `hsl(${Math.round(h)} ${Math.round(Math.max(s, 85))}% ${Math.round(Math.min(Math.max(l + 6, 62), 70))}%)`;
    return `--lead: ${lead}; --wash: 26%`;
  }
  return `--lead: ${color}`;
}
