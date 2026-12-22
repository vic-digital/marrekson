import type { WriterIndex } from '../writer/types';
export function slugify(s: unknown): string;
export function splitFrontmatter(text: string): { data: Record<string, unknown>; body: string };
export function buildIndex(files: Map<string, string>): WriterIndex;
