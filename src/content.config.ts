import { defineCollection, z } from 'astro:content';
import { glob } from 'astro/loaders';

const list = z.array(z.string()).nullish().transform((v) => v ?? []);
const text = z.union([z.string(), z.number()]).nullish().transform((v) => (v == null ? '' : String(v)));

const codex = defineCollection({
  loader: glob({ pattern: '**/*.md', base: './codex' }),
  schema: z.object({
    type: z.string(),
    name: z.string(),
    aliases: list,
    summary: text,
    image: text,
    music: list,
    theme: text,
    home: text,
    members: list,
    nation: text,
    organizations: list,
    parents: list,
    adoptive_parents: list,
    spouse: text,
    children: list,
    born: text,
    died: text,
    date: text,
    place: z.union([z.string(), z.array(z.string())]).nullish().transform((v) => (v == null ? [] : Array.isArray(v) ? v : v ? [v] : [])),
    participants: list,
    related: list,
    first_appears: z.number().nullish(),
    spoiler_level: z.number().nullish(),
    tags: list,
    role: text,
    secondary: z.boolean().nullish(),
    secondary_to: text,
    characters: list,
    status: z.enum(['stub', 'draft', 'final']).default('draft'),
  }).passthrough(),
});

export const collections = { codex };
