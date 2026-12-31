// Pictures by drag and drop, or by paste, anywhere a picture can be added.
// Each such place registers itself with imageZone(); one set of page-wide listeners finds the right one.
// Shared by the writing app and the codex pages, so nothing here may import the app.

export interface Where {
  x: number;
  y: number;
  /** Dropped here, pasted with the pointer here, or pasted while typing (the pointer says nothing). */
  how: 'drop' | 'point' | 'caret';
}
export interface ImageZone {
  use: (file: File, where: Where) => void | Promise<unknown>;
  /** A large area (the text, a whole entry). A small place under the pointer, or one being typed in, goes first for a paste. */
  broad?: boolean;
  when?: () => boolean;
  /** Shows where a dragged picture would land, in place of the usual outline. */
  over?: (x: number, y: number) => void;
  out?: () => void;
}

const zones = new WeakMap<Element, ImageZone>();
export function imageZone<T extends Element>(node: T, zone: ImageZone): T { zones.set(node, zone); return node; }

type Hit = { node: Element; zone: ImageZone };
function zoneAt(from: EventTarget | null): Hit | null {
  for (let n = from instanceof Element ? from : from instanceof Node ? from.parentElement : null; n; n = n.parentElement) {
    const zone = zones.get(n);
    if (zone && (!zone.when || zone.when())) return { node: n, zone };
  }
  return null;
}

const pictureIn = (data: DataTransfer | null) => [...(data?.files || [])].find((f) => f.type.startsWith('image/'));

/** The picture in a paste. Copied text (from Word, a spreadsheet) can bring a picture of itself along: that stays text. */
function pastedPicture(data: DataTransfer | null) {
  const file = pictureIn(data);
  const text = data?.getData('text/plain').trim();
  return file && (!text || text === file.name) ? file : undefined;
}

export interface DropOptions {
  /** Tells the writer why nothing happened. */
  say: (message: string) => void;
  /** Where a paste goes when no place is under the pointer or being typed in. */
  otherwise?: () => Element | null;
}

export function installImageDrop({ say, otherwise }: DropOptions) {
  let lit: Hit | null = null;
  let ownDrag = false; // a card, a column, or a picture already on the page
  let pointer = { x: -1, y: -1, last: false };
  const busy = new WeakSet<ImageZone>();

  const light = (hit: Hit | null, x = 0, y = 0) => {
    if (lit && lit.node !== hit?.node) { lit.node.classList.remove('image-over'); lit.zone.out?.(); }
    lit = hit;
    if (!hit) return;
    if (hit.zone.over) hit.zone.over(x, y); else hit.node.classList.add('image-over');
  };
  const give = async ({ zone }: Hit, file: File, where: Where) => {
    if (busy.has(zone)) { say('The last picture is still being added. Try this one again in a moment.'); return; }
    busy.add(zone);
    try { await zone.use(file, where); } finally { busy.delete(zone); }
  };

  const track = (e: PointerEvent) => { pointer = { x: e.clientX, y: e.clientY, last: true }; };
  document.addEventListener('pointermove', track, true);
  document.addEventListener('pointerdown', track, true);
  document.addEventListener('keydown', (e) => {
    if (!e.ctrlKey && !e.metaKey && !['Control', 'Meta', 'Shift', 'Alt'].includes(e.key)) pointer.last = false;
  }, true);

  document.addEventListener('dragstart', () => { ownDrag = true; }, true);
  document.addEventListener('dragend', () => { ownDrag = false; light(null); }, true);
  document.addEventListener('dragover', (e) => {
    const types = e.dataTransfer?.types || [];
    if (ownDrag) return;
    // Some browsers hand over a picture dragged from another page only as a link; the drop explains what to do.
    if (!types.includes('Files')) { if (types.includes('text/uri-list') && types.includes('text/html') && zoneAt(e.target)) e.preventDefault(); return; }
    // Even away from any place for pictures: otherwise the browser leaves the page to open the file.
    e.preventDefault();
    e.stopPropagation();
    const hit = zoneAt(e.target);
    e.dataTransfer!.dropEffect = hit ? 'copy' : 'none';
    light(hit, e.clientX, e.clientY);
  }, true);
  document.addEventListener('dragleave', (e) => { if (!e.relatedTarget) light(null); }, true);
  document.addEventListener('drop', (e) => {
    light(null);
    if (ownDrag) { ownDrag = false; return; }
    const data = e.dataTransfer;
    const linked = !data?.files.length && /^\s*(<meta[^>]*>|<html>|<body>|<!--.*?-->|\s)*(<a\b[^>]*>\s*)?<img\b/i.test(data?.getData('text/html') || '');
    if (!data?.types.includes('Files') && !linked) return;
    e.preventDefault();
    e.stopPropagation();
    const hit = zoneAt(e.target);
    if (!hit) return;
    const file = pictureIn(data);
    if (file) void give(hit, file, { x: e.clientX, y: e.clientY, how: 'drop' });
    else say(data?.files.length ? 'That file is not a picture.' : 'That page did not hand over the picture itself. Right-click it, choose Copy image, and paste it here.');
  }, true);

  document.addEventListener('paste', (e) => {
    const file = pastedPicture(e.clipboardData);
    if (!file) return;
    const hover = zoneAt(document.elementFromPoint(pointer.x, pointer.y));
    const typing = zoneAt(document.activeElement);
    const hit = (pointer.last && hover && !hover.zone.broad ? hover : null) || typing || hover || zoneAt(otherwise?.() || null);
    if (!hit) { say('To paste a picture, point at the place where it should go, then paste.'); return; }
    e.preventDefault();
    e.stopPropagation();
    void give(hit, file, { x: pointer.x, y: pointer.y, how: pointer.last && hit.node === hover?.node ? 'point' : 'caret' });
  }, true);
}

export const UNREADABLE = 'This kind of picture can’t be used here. Save it as a PNG or JPG first.';

/** The picture as `type`, for a place whose file name is already set. Unchanged when it already fits. */
export async function pictureAs(file: File, type: string, maxBytes = 8_000_000): Promise<Blob> {
  if (file.type === type && file.size <= maxBytes) return file;
  if (type === 'image/gif') throw new Error('This place needs a GIF of 8 MB at most.');
  const bmp = await createImageBitmap(file).catch(() => { throw new Error(UNREADABLE); });
  for (let scale = Math.min(1, 4000 / Math.max(bmp.width, bmp.height)); scale > 0.05; scale *= 0.75) {
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bmp.width * scale));
    canvas.height = Math.max(1, Math.round(bmp.height * scale));
    const ctx = canvas.getContext('2d')!;
    if (type === 'image/jpeg') { ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height); } // JPG has no see-through
    ctx.drawImage(bmp, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((ok) => canvas.toBlob(ok, type, 0.9));
    if (blob && blob.type === type && blob.size <= maxBytes) return blob;
  }
  throw new Error('That picture is too large.');
}
