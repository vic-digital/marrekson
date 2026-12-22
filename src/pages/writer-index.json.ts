import type { APIRoute } from 'astro';
import { indexFromDisk } from '../lib/vault.mjs';

export const GET: APIRoute = () =>
  new Response(JSON.stringify(indexFromDisk()), { headers: { 'Content-Type': 'application/json; charset=utf-8' } });
