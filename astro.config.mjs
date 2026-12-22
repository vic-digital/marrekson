import { defineConfig } from 'astro/config';
import remarkWikiLinks from './src/lib/remark-wikilinks.mjs';

export default defineConfig({
  markdown: { remarkPlugins: [remarkWikiLinks] },
  trailingSlash: 'always',
});
