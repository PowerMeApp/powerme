import { mkdir, writeFile } from 'node:fs/promises';

const origin = process.env.DRIVER_WEB_ORIGIN;
const url = new URL(origin);
if (url.protocol !== 'https:' || url.origin !== origin)
  throw new Error('DRIVER_WEB_ORIGIN must be an exact HTTPS origin, without a trailing slash');
const consent = process.env.DRIVER_WEB_CONSENT_VERSION ?? '';
if (consent && !/^[A-Za-z0-9._-]{1,20}$/.test(consent))
  throw new Error('Invalid DRIVER_WEB_CONSENT_VERSION');
await mkdir('config', { recursive: true });
await writeFile(
  'config/api.local.json',
  JSON.stringify({
    API_BASE_URL: `${origin}/api/driver/v1`,
    API_CONSENT_VERSION: consent,
  }),
);
await writeFile(
  'config/vietmap.local.json',
  JSON.stringify({ tileApiKey: process.env.VIETMAP_TILE_KEY ?? '' }),
);
