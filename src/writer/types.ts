export interface Entry {
  id: string;
  path: string;
  folder: string;
  url: string;
  type: string;
  name: string;
  aliases: string[];
  /** Phrases that contain one of this entry's names but are not it ("William Wallace"). Never colored. */
  exclude?: string[];
  summary: string;
  image: string;
  music?: string[];
  track: boolean;
  match_case: boolean;
  status: string;
  color?: string;
  style?: string[];
  highlight_color?: string;
  tags?: string[];
  /** Characters only: primary, secondary, tertiary or incidental. */
  role?: string;
  /** Non-characters: tagged as a secondary element. */
  secondary?: boolean;
  /** The primary character this entry belongs under ([[link]] or name). */
  secondary_to?: string;
  /** Plotlines: the characters they belong to. */
  characters?: string[];
  /** Primaries: the default look for their secondary elements. */
  secondary_color?: string;
  secondary_style?: string[];
  secondary_highlight_color?: string;
  facts: Record<string, string | string[]>;
  excerpt: string;
  pending?: boolean;
  savedAt?: number;
}

export interface WriterIndex {
  builtAt: string;
  /** From the project's marrekson.md. */
  project?: { name: string; words: Record<string, unknown> };
  entries: Entry[];
  chapterTitles: Record<string, string>;
  bookNames: Record<string, string>;
  books?: Record<string, BookInfo>;
  templates: Record<string, string>;
  /** Codex settings from templates/settings.md. */
  settings?: unknown;
}

export interface TreeFile { path: string; sha: string; size: number }

export interface BookInfo { name: string; number: number | null; seriesNumber?: number | null; series: string; author: string; leads?: string[]; parts?: string[] }
