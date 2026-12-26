// Scene breaks as they are saved in a chapter's text. A break is a line of its own:
//   * * *                                   a break with the default name ("Chapter 5 - Scene 2")
//   * * * <!-- scene: The lamp room -->     a break the writer named
// Older chapters also use `---`, sometimes with a `* * *` right after it; the pair is one break.
// `{scene}` in a name stands for the default name, so "{scene}: The lamp room" follows renumbering.
// Names are for the writer only: exports, word counts, search and codex matching never see them.

const LINE = /^[ \t]*(?:(?:\*[ \t]*){3,}(?:<!--\s*scene:(.*?)-->)?|(?:-[ \t]*){3,})[ \t]*$/;
const NAMES = /[ \t]*<!--\s*scene:.*?-->/g;
const TOKEN = '{scene}';

export interface SceneBreak {
  /** Where the break's line (or run of lines) starts and ends, in characters from the start of the text. */
  from: number;
  to: number;
  /** The scene that starts here: 2 for the first break, as the text before it is Scene 1. (1 for a break with no text before it.) */
  scene: number;
  /** The name as saved ('' for the default). `sceneName` turns it into what the writer sees. */
  name: string;
}

/** The saved name if this line is a scene break ('' for the default name), or null if it is ordinary text. */
export const breakName = (line: string): string | null => {
  const m = LINE.exec(line);
  return m && (m[1] || '').trim();
};

/** Every scene break in a chapter's text, in order. Break lines with only blank space between them are one break. */
export function sceneBreaks(text: string): SceneBreak[] {
  const out: SceneBreak[] = [];
  let from = 0;
  let scene = 1;
  let open: SceneBreak | null = null; // the break the lines being read may still belong to
  let begun = false; // there is a scene before the next break
  for (const line of text.split('\n')) {
    const name = breakName(line);
    const to = from + line.length;
    if (name !== null) {
      if (open) { open.to = to; open.name ||= name; }
      else { if (begun) scene++; out.push(open = { from, to, scene, name }); }
    } else if (line.trim()) { open = null; begun = true; }
    from = to + 1;
  }
  return out;
}

export const defaultSceneName = (chapter: string, scene: number) => `${chapter} - Scene ${scene}`;

/** What the writer sees for a saved name. */
export const sceneName = (saved: string, standard: string) => (saved ? saved.split(TOKEN).join(standard) : standard);

/** The line to save for a name as the writer typed it. */
export function breakLine(typed = '', standard = '') {
  let name = typed.replace(/\s+/g, ' ').replace(/--+>?/g, '–').trim();
  // The default name followed by more words keeps its numbers up to date.
  if (standard && name.startsWith(standard) && !/^\p{N}/u.test(name.slice(standard.length))) name = TOKEN + name.slice(standard.length);
  return !name || name === TOKEN ? '* * *' : `* * * <!-- scene: ${name} -->`;
}

/** The text with scene names taken out and the breaks left in. */
export const withoutSceneNames = (text: string) => text.replace(NAMES, '');

/** The same, but every other character stays where it was. */
export const blankSceneNames = (text: string) => (text.includes('<!--') ? text.replace(NAMES, (m) => ' '.repeat(m.length)) : text);

/** The text as a reader gets it: every break is a plain `* * *`. */
export function plainBreaks(text: string) {
  let out = '';
  let at = 0;
  for (const b of sceneBreaks(text)) { out += `${text.slice(at, b.from)}* * *`; at = b.to; }
  return out + text.slice(at);
}
