// Turns chapters into clean manuscripts: Word, EPUB, PDF (through the print window) and Markdown.
// Only the chapter text and title are used, plus its pictures when asked for. Headers, codex colors and
// notes never reach an export.
import { marked, type Token, type Tokens } from 'marked';
import { zipSync, strToU8 } from 'fflate';
import { splitFile } from './frontmatter';
import { findAnchors } from './para-anchor';
import { plainBreaks } from './scenes';

/** A picture ready to put in a file. */
export interface Picture { name: string; type: string; data: Uint8Array; w: number; h: number }
/** `head` goes under the title; `pics` are the ones the text's picture marks point to. */
export interface ExportChapter { title: string; body: string; head?: { pic: Picture; width: number }; pics?: Picture[] }
export interface ExportBook { title: string; author: string; subtitle: string; chapters: ExportChapter[]; titlePage?: boolean }
export type Format = 'docx' | 'epub' | 'pdf' | 'md';

interface Run { text: string; i?: boolean; b?: boolean; u?: boolean; br?: boolean }
type Block = { kind: 'p' | 'h' | 'quote'; runs: Run[] } | { kind: 'break' } | { kind: 'pic'; n: number };

export function chapterFrom(text: string, fallbackTitle: string): ExportChapter {
  const { body, data } = splitFile(text);
  const title = typeof data.title === 'string' && data.title.trim() ? data.title.trim() : fallbackTitle;
  // A scene's name is only for the writer; the reader gets the plain break.
  return { title, body: plainBreaks(body) };
}

// ---------- pictures ----------
// While exporting, a picture's place in the text is a line of its own: \uE001 and its number.
const MARK = '\uE001';
const markOf = (text: string) => { const m = text.trim().match(/^\uE001(\d+)$/); return m ? Number(m[1]) : -1; };

/** Percent of the text width for a picture: as asked, but never taller than `maxH` (both in inches). */
function fit(pic: Picture, percent: number, textW: number, maxH: number) {
  const tall = (textW * pic.h) / pic.w;
  return Math.max(5, Math.min(percent, Math.floor((maxH / tall) * 100)));
}
const PARA_WIDTH = 50;

async function loadPicture(url: string, n: number): Promise<Picture> {
  const r = await fetch(url, { credentials: 'same-origin' });
  if (!r.ok) throw new Error(`${r.status}`);
  let blob = await r.blob();
  const bmp = await createImageBitmap(blob);
  let type = blob.type;
  if (!/^image\/(jpeg|png|gif)$/.test(type)) {
    // Word and many e-readers cannot show other kinds.
    const canvas = document.createElement('canvas');
    canvas.width = bmp.width;
    canvas.height = bmp.height;
    canvas.getContext('2d')!.drawImage(bmp, 0, 0);
    blob = await new Promise<Blob>((ok, bad) => canvas.toBlob((b) => (b ? ok(b) : bad(new Error('convert'))), 'image/jpeg', 0.9));
    type = 'image/jpeg';
  }
  const ext = type === 'image/jpeg' ? 'jpg' : type.slice(6);
  return { name: `picture-${String(n).padStart(3, '0')}.${ext}`, type, data: new Uint8Array(await blob.arrayBuffer()), w: bmp.width, h: bmp.height };
}

/** Adds each chapter's pictures to it, from the chapter's own header. Returns how many could not be loaded. */
export async function gatherPictures(chapters: ExportChapter[], texts: string[], url: (key: string) => string): Promise<number> {
  const wants = texts.map((t) => {
    const { data } = splitFile(t);
    const list = (Array.isArray(data.images) ? data.images : []).filter((x): x is { at: string; key: string; n?: number } => !!x && typeof x === 'object' && !!(x as { key?: unknown }).key);
    return { head: String(data.header_image || ''), width: Math.min(100, Math.max(20, Number(data.header_width) || 50)), list: list.map((x) => ({ at: String(x.at || ''), n: Number(x.n) || 0, key: String(x.key) })) };
  });
  const keys = [...new Set(wants.flatMap((w) => [w.head, ...w.list.map((x) => x.key)]).filter(Boolean))];
  const got = new Map<string, Picture>();
  let missed = 0;
  const queue = keys.map((key, i) => ({ key, i }));
  const worker = async () => {
    for (let job = queue.shift(); job; job = queue.shift()) {
      try { got.set(job.key, await loadPicture(url(job.key), job.i + 1)); } catch { missed++; }
    }
  };
  await Promise.all([worker(), worker(), worker(), worker()]);
  chapters.forEach((c, i) => {
    const w = wants[i];
    const head = got.get(w.head);
    if (head) c.head = { pic: head, width: w.width };
    const list = w.list.filter((x) => got.has(x.key));
    const lines = c.body.split('\n');
    const before = new Map<number, number[]>();
    c.pics = list.map((x) => got.get(x.key)!);
    findAnchors(lines, list).forEach((line, k) => { if (line >= 0) before.set(line, [...(before.get(line) || []), k]); });
    c.body = lines.map((text, n) => `${(before.get(n) || []).map((k) => `\n${MARK}${k}\n\n`).join('')}${text}`).join('\n');
  });
  return missed;
}

/** Every picture a book uses, once each. */
const picturesOf = (book: ExportBook) => [...new Set(book.chapters.flatMap((c) => [...(c.head ? [c.head.pic] : []), ...(c.pics || [])]))];

// ---------- Markdown to simple blocks ----------
type Style = { i?: boolean; b?: boolean; u?: boolean };
function inline(tokens: Token[] | undefined, base: Style = {}, out: Run[] = []): Run[] {
  let style = base;
  for (const t of tokens || []) {
    switch (t.type) {
      case 'em': inline((t as Tokens.Em).tokens, { ...style, i: true }, out); break;
      case 'strong': inline((t as Tokens.Strong).tokens, { ...style, b: true }, out); break;
      case 'del': case 'link': inline((t as Tokens.Del).tokens, style, out); break;
      case 'br': out.push({ text: '', br: true }); break;
      case 'text':
        if ((t as Tokens.Text).tokens?.length) inline((t as Tokens.Text).tokens, style, out);
        else out.push({ text: decode((t as Tokens.Text).text), ...style });
        break;
      case 'escape': case 'codespan': out.push({ text: decode((t as Tokens.Escape).text), ...style }); break;
      case 'html': {
        // <u>…</u> underlines; other tags (such as <mark>) are dropped.
        const tag = (t as Tokens.HTML).text.trim().toLowerCase();
        if (tag === '<u>') style = { ...style, u: true };
        else if (tag === '</u>') style = { ...style, u: base.u };
        break;
      }
      default: if ('text' in t && typeof t.text === 'string') out.push({ text: decode(t.text), ...style });
    }
  }
  return out;
}

const decode = (s: string) =>
  s.replace(/&(amp|lt|gt|quot|#39);/g, (_, e) => ({ amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'" } as Record<string, string>)[e]);

function blocks(md: string): Block[] {
  const out: Block[] = [];
  const walk = (tokens: Token[], quote = false) => {
    for (const t of tokens) {
      if (t.type === 'paragraph') {
        const runs = inline((t as Tokens.Paragraph).tokens);
        const plain = runs.map((r) => r.text).join('').trim();
        if (markOf(plain) >= 0) out.push({ kind: 'pic', n: markOf(plain) });
        else if (/^(\*\s*){3,}$|^#$/.test(plain)) out.push({ kind: 'break' });
        else out.push({ kind: quote ? 'quote' : 'p', runs });
      } else if (t.type === 'heading') out.push({ kind: 'h', runs: inline((t as Tokens.Heading).tokens) });
      else if (t.type === 'hr') out.push({ kind: 'break' });
      else if (t.type === 'blockquote') walk((t as Tokens.Blockquote).tokens, true);
      else if (t.type === 'list') for (const item of (t as Tokens.List).items) walk(item.tokens, quote);
      else if (t.type === 'text') out.push({ kind: quote ? 'quote' : 'p', runs: inline((t as Tokens.Text).tokens) || [{ text: (t as Tokens.Text).text }] });
      else if (t.type === 'code') out.push({ kind: 'p', runs: [{ text: (t as Tokens.Code).text }] });
    }
  };
  // Highlights are notes to the writer, so exports keep the words and drop the color.
  walk(marked.lexer(md.replace(/==(?=\S)(.+?)==/g, '$1').replace(/<\/?mark\b[^>]*>/gi, '')));
  return out;
}

// ---------- Markdown ----------
function toMarkdown(source: ExportBook) {
  const show = (p: Picture) => `![](images/${p.name})`;
  const book = { ...source, chapters: source.chapters.map((c) => ({ ...c, body: `${c.head ? `${show(c.head.pic)}\n\n` : ''}${c.body.trim().replace(/^\uE001(\d+)$/gm, (_, k) => show(c.pics![Number(k)]))}`.replace(/\n{3,}/g, (m) => (c.pics?.length ? '\n\n' : m)) })) };
  if (book.titlePage === false) return book.chapters.map((c) => `# ${c.title}\n\n${c.body.trim()}`).join('\n\n') + '\n';
  const parts = [`# ${book.title}`];
  if (book.author) parts.push(`*${book.author}*`);
  for (const c of book.chapters) parts.push(`## ${c.title}`, c.body.trim());
  return parts.join('\n\n') + '\n';
}

/** Pictures as zip entries; they are compressed already. */
const stored = (pics: Picture[], folder: string) => Object.fromEntries(pics.map((p): [string, [Uint8Array, { level: 0 }]] => [folder + p.name, [p.data, { level: 0 }]]));

// ---------- Word (.docx) ----------
const xml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function docxRuns(runs: Run[]) {
  return runs.map((r) => {
    if (r.br) return '<w:r><w:br/></w:r>';
    const props = `${r.b ? '<w:b/>' : ''}${r.i ? '<w:i/>' : ''}${r.u ? '<w:u w:val="single"/>' : ''}`;
    return `<w:r>${props ? `<w:rPr>${props}</w:rPr>` : ''}<w:t xml:space="preserve">${xml(r.text)}</w:t></w:r>`;
  }).join('');
}

const field = (code: string, shown: string) =>
  `<w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText xml:space="preserve"> ${code} </w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r><w:r><w:t>${shown}</w:t></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r>`;
// One footer per chapter: the chapter on the left, page / total on the right.
const footerXml = (label: string) => `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:ftr xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:p><w:pPr><w:pStyle w:val="Footer"/><w:tabs><w:tab w:val="right" w:pos="9360"/></w:tabs></w:pPr>${label ? `<w:r><w:t xml:space="preserve">${xml(label)}</w:t></w:r><w:r><w:tab/></w:r>${field('PAGE', '1')}<w:r><w:t xml:space="preserve"> / </w:t></w:r>${field('NUMPAGES', '1')}` : ''}</w:p></w:ftr>`;

function toDocx(book: ExportBook): Uint8Array {
  const P = (style: string, inner: string) => `<w:p><w:pPr><w:pStyle w:val="${style}"/></w:pPr>${inner}</w:p>`;
  const page = '<w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="720" w:footer="720" w:gutter="0"/>';
  const sect = (footerId: string) => `<w:sectPr><w:footerReference w:type="default" r:id="${footerId}"/><w:type w:val="nextPage"/>${page}</w:sectPr>`;
  const footers: string[] = [];
  const body: string[] = [];
  const pics = picturesOf(book);
  let shown = 0;
  // A picture on its own centered line, `percent` of the 6.5 inch text width.
  const picture = (p: Picture, percent: number, maxH: number) => {
    const inches = 6.5 * fit(p, percent, 6.5, maxH) / 100;
    const [cx, cy] = [Math.round(inches * 914400), Math.round((inches * p.h / p.w) * 914400)];
    const id = ++shown;
    return P('Picture', `<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${cx}" cy="${cy}"/><wp:docPr id="${id}" name="Picture ${id}"/><a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:nvPicPr><pic:cNvPr id="${id}" name="${p.name}"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="rIdP${pics.indexOf(p) + 1}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`);
  };
  const endSection = (label: string) => {
    footers.push(footerXml(label));
    body.push(`<w:p><w:pPr><w:spacing w:line="20" w:lineRule="exact"/>${sect(`rIdF${footers.length}`)}</w:pPr></w:p>`);
  };
  if (book.titlePage !== false) {
    body.push(P('Title', docxRuns([{ text: book.title }])));
    if (book.subtitle) body.push(P('Subtitle', docxRuns([{ text: book.subtitle }])));
    if (book.author) body.push(P('Author', docxRuns([{ text: book.author }])));
    endSection('');
  }
  book.chapters.forEach((c, i) => {
    body.push(P('Heading1', docxRuns([{ text: c.title }])));
    if (c.head) body.push(picture(c.head.pic, c.head.width, 5));
    let first = true;
    for (const b of blocks(c.body)) {
      if (b.kind === 'pic') { const p = c.pics?.[b.n]; if (p) body.push(picture(p, PARA_WIDTH, 4)); continue; }
      if (b.kind === 'break') { body.push(P('SceneBreak', docxRuns([{ text: '* * *' }]))); first = true; continue; }
      if (b.kind === 'h') { body.push(P('Heading2', docxRuns(b.runs))); first = true; continue; }
      body.push(P(b.kind === 'quote' ? 'Quote' : first ? 'FirstParagraph' : 'BodyText', docxRuns(b.runs)));
      first = false;
    }
    if (i < book.chapters.length - 1) endSection(shortTitle(c.title));
  });
  const last = book.chapters.at(-1);
  footers.push(footerXml(last ? shortTitle(last.title) : ''));
  const document = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"><w:body>${body.join('')}${sect(`rIdF${footers.length}`)}</w:body></w:document>`;

  const font = '<w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman" w:cs="Times New Roman" w:eastAsia="Times New Roman"/>';
  const style = (id: string, name: string, ppr: string, rpr = '', extra = '') =>
    `<w:style w:type="paragraph" w:styleId="${id}"><w:name w:val="${name}"/>${extra}<w:pPr>${ppr}</w:pPr><w:rPr>${rpr}</w:rPr></w:style>`;
  const styles = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
<w:docDefaults><w:rPrDefault><w:rPr>${font}<w:sz w:val="24"/><w:szCs w:val="24"/><w:lang w:val="en-US"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="0" w:line="480" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>
${style('Normal', 'Normal', '', '', '<w:qFormat/>')}
${style('BodyText', 'Body Text', '<w:ind w:firstLine="720"/>', '', '<w:basedOn w:val="Normal"/><w:qFormat/>')}
${style('FirstParagraph', 'First Paragraph', '<w:ind w:firstLine="0"/>', '', '<w:basedOn w:val="BodyText"/><w:next w:val="BodyText"/><w:qFormat/>')}
${style('Quote', 'Quote', '<w:ind w:left="720" w:right="720"/>', '<w:i/>', '<w:basedOn w:val="Normal"/><w:qFormat/>')}
${style('SceneBreak', 'Scene Break', '<w:jc w:val="center"/>', '', '<w:basedOn w:val="Normal"/><w:next w:val="FirstParagraph"/>')}
${style('Title', 'Title', '<w:spacing w:before="2880" w:after="240"/><w:jc w:val="center"/>', '<w:sz w:val="56"/>', '<w:basedOn w:val="Normal"/><w:qFormat/>')}
${style('Subtitle', 'Subtitle', '<w:jc w:val="center"/>', '<w:i/><w:sz w:val="28"/>', '<w:basedOn w:val="Normal"/><w:qFormat/>')}
${style('Author', 'Author', '<w:spacing w:before="480"/><w:jc w:val="center"/>', '<w:sz w:val="28"/>', '<w:basedOn w:val="Normal"/>')}
${style('Heading1', 'heading 1', '<w:keepNext/><w:spacing w:before="1440" w:after="480"/><w:jc w:val="center"/><w:outlineLvl w:val="0"/>', '<w:b/><w:sz w:val="32"/>', '<w:basedOn w:val="Normal"/><w:next w:val="FirstParagraph"/><w:qFormat/>')}
${style('Picture', 'Picture', '<w:keepNext/><w:spacing w:before="120" w:after="240" w:line="240" w:lineRule="auto"/><w:jc w:val="center"/>', '', '<w:basedOn w:val="Normal"/>')}
${style('Footer', 'footer', '', '<w:sz w:val="18"/><w:color w:val="555555"/>', '<w:basedOn w:val="Normal"/>')}
${style('Heading2', 'heading 2', '<w:keepNext/><w:spacing w:before="240" w:after="240"/><w:jc w:val="center"/><w:outlineLvl w:val="1"/>', '<w:b/>', '<w:basedOn w:val="Normal"/><w:next w:val="FirstParagraph"/><w:qFormat/>')}
</w:styles>`;
  const files = {
    '[Content_Types].xml': `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>${[...new Map(pics.map((p) => [p.name.split('.').at(-1)!, p.type]))].map(([ext, type]) => `<Default Extension="${ext}" ContentType="${type}"/>`).join('')}<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>${footers.map((_, i) => `<Override PartName="/word/footer${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.footer+xml"/>`).join('')}<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/></Types>`,
    '_rels/.rels': `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>`,
    'word/_rels/document.xml.rels': `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>${footers.map((_, i) => `<Relationship Id="rIdF${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/footer" Target="footer${i + 1}.xml"/>`).join('')}${pics.map((p, i) => `<Relationship Id="rIdP${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/${p.name}"/>`).join('')}</Relationships>`,
    ...Object.fromEntries(footers.map((f, i) => [`word/footer${i + 1}.xml`, f])),
    'docProps/core.xml': `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>${xml(book.title)}</dc:title><dc:creator>${xml(book.author)}</dc:creator></cp:coreProperties>`,
    'word/document.xml': document,
    'word/styles.xml': styles,
  };
  return zipSync({ ...Object.fromEntries(Object.entries(files).map(([k, v]) => [k, strToU8(v)])), ...stored(pics, 'word/media/') });
}

// ---------- HTML (EPUB pages and PDF) ----------
function htmlRuns(runs: Run[]) {
  return runs.map((r) => {
    if (r.br) return '<br/>';
    let s = xml(r.text);
    if (r.i) s = `<em>${s}</em>`;
    if (r.b) s = `<strong>${s}</strong>`;
    if (r.u) s = `<u>${s}</u>`;
    return s;
  }).join('');
}

/** `src` gives a picture's address: a file inside the e-book, or a temporary one for the print window. */
function chapterHtml(c: ExportChapter, src: (p: Picture) => string = (p) => `images/${p.name}`) {
  const out = [`<h1>${xml(c.title)}</h1>`];
  const picture = (p: Picture, percent: number, cls: string) => out.push(`<div class="${cls}"><img src="${xml(src(p))}" alt="" style="width:${fit(p, percent, 4.6, 4)}%"/></div>`);
  if (c.head) picture(c.head.pic, c.head.width, 'pic head');
  let first = true;
  for (const b of blocks(c.body)) {
    if (b.kind === 'pic') { const p = c.pics?.[b.n]; if (p) picture(p, PARA_WIDTH, 'pic'); continue; }
    if (b.kind === 'break') { out.push('<p class="break">* * *</p>'); first = true; continue; }
    if (b.kind === 'h') { out.push(`<h2>${htmlRuns(b.runs)}</h2>`); first = true; continue; }
    out.push(`<p${b.kind === 'quote' ? ' class="quote"' : first ? ' class="first"' : ''}>${htmlRuns(b.runs)}</p>`);
    first = false;
  }
  return out.join('\n');
}

const BOOK_CSS = `body { font-family: Georgia, 'Times New Roman', serif; line-height: 1.5; margin: 0 5%; }
h1 { text-align: center; font-weight: normal; font-size: 1.6em; margin: 3em 0 1.5em; page-break-before: always; break-before: page; }
h2 { text-align: center; font-size: 1.1em; margin: 1.5em 0 1em; }
p { margin: 0; text-indent: 1.5em; text-align: justify; }
p.first, p.break { text-indent: 0; }
p.break { text-align: center; margin: 1em 0; }
.pic { text-align: center; margin: 1em 0; page-break-inside: avoid; break-inside: avoid; page-break-after: avoid; break-after: avoid; }
.pic.head { margin: 0 0 1.5em; }
.pic img { height: auto; }
p.quote { margin: 0.5em 2em; text-indent: 0; font-style: italic; }
.titlepage { text-align: center; margin-top: 30%; }
.titlepage h1 { font-size: 2.2em; margin: 0 0 0.4em; page-break-before: avoid; break-before: auto; }
.titlepage .subtitle { font-style: italic; text-indent: 0; text-align: center; }
.titlepage .author { margin-top: 3em; text-indent: 0; text-align: center; font-size: 1.2em; }`;

function titleHtml(book: ExportBook) {
  if (book.titlePage === false) return '';
  return `<div class="titlepage"><h1>${xml(book.title)}</h1>${book.subtitle ? `<p class="subtitle">${xml(book.subtitle)}</p>` : ''}${book.author ? `<p class="author">${xml(book.author)}</p>` : ''}</div>`;
}

const page = (title: string, body: string) => `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" lang="en" xml:lang="en">
<head><meta charset="UTF-8"/><title>${xml(title)}</title><link rel="stylesheet" type="text/css" href="style.css"/></head>
<body>
${body}
</body>
</html>`;

function toEpub(book: ExportBook): Uint8Array {
  const id = `urn:uuid:${crypto.randomUUID()}`;
  const modified = new Date().toISOString().replace(/\.\d+Z$/, 'Z');
  const pics = picturesOf(book);
  const chapters = book.chapters.map((c, i) => ({ file: `chapter-${String(i + 1).padStart(3, '0')}.xhtml`, c }));
  const files: Record<string, Uint8Array | [Uint8Array, { level: 0 }]> = {
    mimetype: [strToU8('application/epub+zip'), { level: 0 }],
    'META-INF/container.xml': strToU8(`<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>`),
    'OEBPS/style.css': strToU8(BOOK_CSS),
    'OEBPS/title.xhtml': strToU8(page(book.title, titleHtml(book))),
    'OEBPS/nav.xhtml': strToU8(page('Contents', `<nav epub:type="toc" id="toc"><h1>Contents</h1><ol>${chapters.map(({ file, c }) => `<li><a href="${file}">${xml(c.title)}</a></li>`).join('')}</ol></nav>`)),
    'OEBPS/content.opf': strToU8(`<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="bookid" xml:lang="en">
<metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="bookid">${id}</dc:identifier><dc:title>${xml(book.title)}</dc:title>${book.author ? `<dc:creator>${xml(book.author)}</dc:creator>` : ''}<dc:language>en</dc:language><meta property="dcterms:modified">${modified}</meta></metadata>
<manifest><item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/><item id="css" href="style.css" media-type="text/css"/><item id="title" href="title.xhtml" media-type="application/xhtml+xml"/>${chapters.map(({ file }, i) => `<item id="c${i + 1}" href="${file}" media-type="application/xhtml+xml"/>`).join('')}${pics.map((p, i) => `<item id="p${i + 1}" href="images/${p.name}" media-type="${p.type}"/>`).join('')}</manifest>
<spine>${book.titlePage === false ? '' : '<itemref idref="title"/>'}<itemref idref="nav"/>${chapters.map((_, i) => `<itemref idref="c${i + 1}"/>`).join('')}</spine>
</package>`),
  };
  for (const { file, c } of chapters) files[`OEBPS/${file}`] = strToU8(page(c.title, chapterHtml(c)));
  Object.assign(files, stored(pics, 'OEBPS/images/'));
  return zipSync(files);
}

// "Chapter 28: Anna 8" becomes "Chap 28: Anna 8" for page footers.
export const shortTitle = (t: string) => t.replace(/^chapter\s+(\d+)\s*[:.\-–—]?\s*/i, (_, n) => `Chap ${n}: `).trim();
const cssString = (s: string) => `"${s.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, ' ')}"`;

// Each chapter gets its own named page, so its footer can show the chapter.
function printHtml(book: ExportBook, fileTitle: string, src?: (p: Picture) => string) {
  const footer = 'font-family: Georgia, serif; font-size: 8.5pt; color: #555;';
  const pages = book.chapters.map((c, i) => `@page ch${i} { @bottom-left { content: ${cssString(shortTitle(c.title))}; ${footer} } }\n.ch${i} { page: ch${i}; }`).join('\n');
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${xml(fileTitle)}</title><style>${BOOK_CSS}
@page { size: 6in 9in; margin: 0.75in 0.7in 0.85in; @bottom-right { content: counter(page) " / " counter(pages); ${footer} } }
@page titlepage { @bottom-right { content: none; } }
.titlepage { page: titlepage; }
${pages}
body { margin: 0; font-size: 11.5pt; }
.titlepage { margin-top: 2.5in; }
section > h1 { margin-top: 1.2in; }
</style></head><body>${titleHtml(book)}${book.chapters.map((c, i) => `<section class="ch${i}">${chapterHtml(c, src)}</section>`).join('\n')}</body></html>`;
}

async function printBook(book: ExportBook, fileTitle: string) {
  const urls = new Map(picturesOf(book).map((p) => [p, URL.createObjectURL(new Blob([p.data as BlobPart], { type: p.type }))]));
  const html = printHtml(book, fileTitle, (p) => urls.get(p)!);
  const frame = document.createElement('iframe');
  frame.style.cssText = 'position:fixed;width:0;height:0;border:0;right:0;bottom:0';
  document.body.append(frame);
  const doc = frame.contentDocument!;
  doc.open();
  doc.write(html);
  doc.close();
  // Every picture must be ready before the print window takes its copy.
  if (urls.size) await Promise.all([...doc.images].map((img) => img.decode().catch(() => undefined)));
  const go = () => {
    // Browsers name the saved PDF after the page title.
    const before = document.title;
    document.title = fileTitle;
    const restore = () => { document.title = before; };
    frame.contentWindow!.addEventListener('afterprint', restore, { once: true });
    frame.contentWindow!.focus();
    frame.contentWindow!.print();
    setTimeout(restore, 1000);
    setTimeout(() => { frame.remove(); for (const u of urls.values()) URL.revokeObjectURL(u); }, 60000);
  };
  if (doc.readyState === 'complete') setTimeout(go, 100);
  else frame.onload = go;
}

function download(data: Uint8Array | string, name: string, type: string) {
  const blob = new Blob([data as BlobPart], { type });
  const url = URL.createObjectURL(blob);
  const a = Object.assign(document.createElement('a'), { href: url, download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}

export async function exportBook(book: ExportBook, format: Format, fileBase: string) {
  if (format === 'pdf') return printBook(book, fileBase);
  const pics = picturesOf(book);
  if (format === 'md' && pics.length) return download(zipSync({ [`${fileBase}.md`]: strToU8(toMarkdown(book)), ...stored(pics, 'images/') }), `${fileBase}.zip`, 'application/zip');
  if (format === 'md') return download(toMarkdown(book), `${fileBase}.md`, 'text/markdown;charset=utf-8');
  if (format === 'docx') return download(toDocx(book), `${fileBase}.docx`, 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
  return download(toEpub(book), `${fileBase}.epub`, 'application/epub+zip');
}

// Exposed for tests.
export const _internal = { blocks, toDocx, toEpub, toMarkdown, chapterHtml, printHtml };
