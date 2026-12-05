import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';

test('web configuration contains only public HTTPS API, consent and tile configuration', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'driver-web-'));
  try {
    const configure = (origin) =>
      spawnSync(
        process.execPath,
        [fileURLToPath(new URL('../apps/mobile/tool/configure_web.mjs', import.meta.url))],
        {
          cwd: dir,
          env: {
            ...process.env,
            DRIVER_WEB_ORIGIN: origin,
            DRIVER_WEB_CONSENT_VERSION: 'wp3-test-v1',
            VIETMAP_TILE_KEY: '',
          },
          encoding: 'utf8',
        },
      );
    for (const origin of [
      'http://driver.example',
      'https://driver.example/',
      'https://user:pass@driver.example',
      'https://driver.example/path',
    ]) {
      assert.notEqual(configure(origin).status, 0);
      assert.equal(existsSync(path.join(dir, 'config')), false);
    }
    assert.equal(configure('https://driver.example').status, 0);
    assert.deepEqual(JSON.parse(readFileSync(path.join(dir, 'config/api.local.json'))), {
      API_BASE_URL: 'https://driver.example/api/driver/v1',
      API_CONSENT_VERSION: 'wp3-test-v1',
    });
    assert.deepEqual(JSON.parse(readFileSync(path.join(dir, 'config/vietmap.local.json'))), {
      tileApiKey: '',
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
