// Run: node --test scripts/deploy-staging.test.mjs
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';

const workflow = readFileSync(
  new URL('../.github/workflows/deploy-staging.yml', import.meta.url),
  'utf8',
);
const sha = 'a'.repeat(40);
const bash =
  process.env.BASH_PATH ||
  (process.platform === 'win32' ? 'C:/Program Files/Git/bin/bash.exe' : 'bash');
const block = (key, indent) => {
  const match = workflow.match(
    new RegExp(
      `^${' '.repeat(indent)}${key}: \\|\\n((?:${' '.repeat(indent + 2)}.*\\n|\\n)+)`,
      'm',
    ),
  );
  assert.ok(match, `Missing ${key} script`);
  return match[1].replace(new RegExp(`^ {${indent + 2}}`, 'gm'), '');
};

function run(script, env = {}) {
  const dir = mkdtempSync(path.join(tmpdir(), 'powerme-deploy-'));
  try {
    const output = path.join(dir, 'output');
    writeFileSync(output, '');
    writeFileSync(
      path.join(dir, 'deploy.sh'),
      '#!/usr/bin/env bash\nprintf "DEPLOY:%s\\n" "$*"\n',
      { mode: 0o755 },
    );
    const result = spawnSync(
      bash,
      [
        '--noprofile',
        '--norc',
        '-c',
        `
      git() {
        if [ "$1" = rev-parse ]; then
          if [ "$2" = HEAD ]; then echo "$TEST_SHA"; else echo "$MAIN_SHA"; fi
        else
          printf 'GIT:%s\\n' "$*"
        fi
      }
      cd() { :; }
      ${script}
    `,
      ],
      {
        cwd: dir,
        env: {
          ...process.env,
          TEST_SHA: sha,
          MAIN_SHA: sha,
          GITHUB_OUTPUT: output,
          GITHUB_REPOSITORY_OWNER: 'PowerMeApp',
          INPUT_TAG: '',
          REF_NAME: 'main',
          AUTO_DEPLOY: 'true',
          DEPLOY_SHA: sha,
          DEPLOY_TAG: `main-${sha}`,
          ...env,
        },
        encoding: 'utf8',
      },
    );
    assert.ifError(result.error);
    return { ...result, output: readFileSync(output, 'utf8') };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test('only successful same-repo main push CI can start automatic deploy', () => {
  const expression = workflow.match(/    if: >-\n\s*\$\{\{ ([\s\S]*?) \}\}/)[1];
  const allowed = new Function('github', `return (${expression});`);
  const run = {
    conclusion: 'success',
    event: 'push',
    head_branch: 'main',
    head_repository: { full_name: 'PowerMeApp/powerme' },
  };
  const event = (changes = {}) => ({
    event_name: 'workflow_run',
    repository: 'PowerMeApp/powerme',
    event: { workflow_run: { ...run, ...changes } },
  });
  assert.equal(allowed(event()), true);
  for (const conclusion of ['failure', 'cancelled', 'skipped', 'timed_out'])
    assert.equal(allowed(event({ conclusion })), false);
  assert.equal(allowed(event({ event: 'pull_request' })), false);
  assert.equal(allowed(event({ head_branch: 'feature' })), false);
  assert.equal(allowed(event({ head_repository: { full_name: 'someone/fork' } })), false);
  for (const event_name of ['push', 'workflow_dispatch'])
    assert.equal(allowed({ event_name }), true);
  assert.match(
    workflow,
    /workflow_run:\n    workflows: \[CI\]\n    types: \[completed\]\n    branches: \[main\]/,
  );
});

test('prepare uses checked-out SHA, preserves manual tags and rejects shell input', () => {
  const script = block('run', 8);
  const auto = run(script);
  assert.equal(auto.status, 0, auto.stderr);
  assert.match(auto.output, new RegExp(`tag=main-${sha}\\nsha=${sha}\\nowner=powermeapp`));
  for (const env of [{ INPUT_TAG: 'review-56' }, { REF_NAME: 'review-56' }]) {
    const manual = run(script, { AUTO_DEPLOY: 'false', ...env });
    assert.equal(manual.status, 0, manual.stderr);
    assert.match(manual.output, /tag=review-56/);
  }
  const invalid = run(script, { AUTO_DEPLOY: 'false', INPUT_TAG: 'bad; echo injected' });
  assert.equal(invalid.status, 1);
});

test('build and image revision use the resolved SHA, not workflow_run github.sha', () => {
  assert.match(
    workflow,
    /ref: \$\{\{ github.event.workflow_run.head_sha \|\| inputs.tag \|\| github.ref \}\}/,
  );
  assert.match(workflow, /ref: \$\{\{ needs.prepare.outputs.sha \}\}/);
  assert.match(workflow, /org.opencontainers.image.revision=\$\{\{ needs.prepare.outputs.sha \}\}/);
  assert.match(workflow, /cancel-in-progress: false/);
});

test('SSH deploy pins SHA; stale main is skipped; manual rollback is allowed', () => {
  const script = block('script', 10);
  const current = run(script);
  assert.equal(current.status, 0, current.stderr);
  assert.match(current.stdout, new RegExp(`GIT:checkout --detach ${sha}`));
  assert.match(current.stdout, new RegExp(`DEPLOY:main-${sha}`));
  assert.doesNotMatch(current.stdout, /--seed/);
  const stale = run(script, { MAIN_SHA: 'b'.repeat(40) });
  assert.equal(stale.status, 0, stale.stderr);
  assert.doesNotMatch(stale.stdout, /GIT:checkout|DEPLOY:/);
  const manual = run(script, {
    AUTO_DEPLOY: 'false',
    MAIN_SHA: 'b'.repeat(40),
    DEPLOY_TAG: 'review-56',
  });
  assert.equal(manual.status, 0, manual.stderr);
  assert.match(manual.stdout, /DEPLOY:review-56/);
});
