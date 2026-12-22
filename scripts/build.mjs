// `npm run build`. The Cloudflare project named marrekson-demo always gets the demo, even when its build
// command is the regular one, so the full app can never go up at the public demo address by mistake.
import { execSync } from 'node:child_process';

const host = process.env.CF_PAGES_URL ? new URL(process.env.CF_PAGES_URL).hostname : '';
const demo = /(^|\.)marrekson-demo\.pages\.dev$/.test(host);
execSync(demo ? 'npm run build:demo' : 'npx astro build', { stdio: 'inherit' });
