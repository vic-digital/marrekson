import type { APIRoute } from 'astro';
import { codexEntries, chapterTitles, bookNames, books, templates, codexSettings } from '../lib/vault.mjs';

export const GET: APIRoute = () =>
  new Response(
    JSON.stringify({
      builtAt: new Date().toISOString(),
      entries: codexEntries(),
      chapterTitles: chapterTitles(),
      bookNames: bookNames(),
      books: books(),
      templates: templates(),
      settings: codexSettings(),
    }),
    { headers: { 'Content-Type': 'application/json; charset=utf-8' } },
  );
