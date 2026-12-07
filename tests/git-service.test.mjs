import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  deleteLocalItem,
  deleteRemoteBranch,
  extractGroup,
  getItemDetails,
  inspectRepo,
} from '../src/git-service.mjs';

function runGit(args, cwd) {
  return execFileSync('git', args, { cwd, encoding: 'utf8', windowsHide: true }).trim();
}

function createFixtureRepo() {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'gwh-test-'));
  const bareOrigin = path.join(tempRoot, 'origin.git');
  const repoDir = path.join(tempRoot, 'workspace');
  const wtMerged = path.join(tempRoot, 'wt-merged');
  const wtSquash = path.join(tempRoot, 'wt-squash');
  const wtDirty = path.join(tempRoot, 'wt-dirty');

  fs.mkdirSync(bareOrigin, { recursive: true });
  runGit(['init', '--bare', '-b', 'develop'], bareOrigin);

  runGit(['clone', bareOrigin, repoDir], tempRoot);
  runGit(['config', 'user.name', 'Test User'], repoDir);
  runGit(['config', 'user.email', 'test@example.com'], repoDir);

  fs.writeFileSync(path.join(repoDir, 'README.md'), '# Repo\n', 'utf8');
  runGit(['add', '.'], repoDir);
  runGit(['commit', '-m', 'chore: init'], repoDir);
  runGit(['push', '-u', 'origin', 'develop'], repoDir);

  // 1. Direct merged branch + worktree
  runGit(['worktree', 'add', '-b', 'claude/101-merged-feature', wtMerged, 'develop'], repoDir);
  fs.writeFileSync(path.join(wtMerged, 'merged.txt'), 'done\n', 'utf8');
  runGit(['add', '.'], wtMerged);
  runGit(['commit', '-m', 'feat: merged feature [#101]'], wtMerged);
  runGit(['push', '-u', 'origin', 'claude/101-merged-feature'], wtMerged);
  runGit(['merge', '--no-ff', 'claude/101-merged-feature', '-m', 'Merge 101'], repoDir);
  runGit(['push', 'origin', 'develop'], repoDir);

  // 2. Squash-merged branch (2 commits squashed into 1) + worktree (also on origin)
  runGit(['worktree', 'add', '-b', 'claude/202-squash-feature', wtSquash, 'develop'], repoDir);
  fs.writeFileSync(path.join(wtSquash, 'squash.txt'), 'squashed part 1\n', 'utf8');
  runGit(['add', '.'], wtSquash);
  runGit(['commit', '-m', 'feat: squash part 1 [#202]'], wtSquash);
  fs.writeFileSync(path.join(wtSquash, 'squash-2.txt'), 'squashed part 2\n', 'utf8');
  runGit(['add', '.'], wtSquash);
  runGit(['commit', '-m', 'feat: squash part 2 [#202]'], wtSquash);
  runGit(['push', '-u', 'origin', 'claude/202-squash-feature'], wtSquash);
  runGit(['merge', '--squash', 'claude/202-squash-feature'], repoDir);
  runGit(['commit', '-m', 'Merged PR: #202 squash'], repoDir);
  runGit(['push', 'origin', 'develop'], repoDir);

  // 3. Open branch + dirty worktree
  runGit(['worktree', 'add', '-b', 'claude/347-dirty-work', wtDirty, 'develop'], repoDir);
  fs.writeFileSync(path.join(wtDirty, 'committed.txt'), 'v1\n', 'utf8');
  runGit(['add', '.'], wtDirty);
  runGit(['commit', '-m', 'wip: start [#347]'], wtDirty);
  fs.writeFileSync(path.join(wtDirty, 'committed.txt'), 'v2 uncommitted\n', 'utf8');
  fs.writeFileSync(path.join(wtDirty, 'untracked.txt'), 'new file\n', 'utf8');

  return { tempRoot, repoDir, wtMerged, wtSquash, wtDirty };
}

test('extractGroup groups cards, themes and prefixes cleanly', () => {
  assert.deepEqual(extractGroup({ branch: 'claude/347-checkout-flow', subject: '', isBase: false }), {
    key: 'card-347',
    label: 'Card #347',
  });
  assert.deepEqual(extractGroup({ branch: 'feat/billing-export', subject: '', isBase: false }), {
    key: 'prefix-feat',
    label: 'Prefixo feat/',
  });
  assert.deepEqual(extractGroup({ branch: 'develop', subject: '', isBase: true }), {
    key: 'base',
    label: 'Branches Base',
  });
  assert.deepEqual(extractGroup({ branch: 'release/2026-01-15-v1', subject: '', isBase: false }), {
    key: 'release',
    label: 'Releases',
  });
});

test('inspectRepo detects dirty worktrees, direct merges, squash merges and safe deletion', async (t) => {
  const fixture = createFixtureRepo();
  t.after(() => fs.rmSync(fixture.tempRoot, { recursive: true, force: true }));

  const data = await inspectRepo(fixture.repoDir);
  assert.equal(data.baseRef, 'origin/develop');
  assert.equal(data.summary.worktrees, 4);
  assert.equal(data.summary.dirtyCount, 1);
  assert.equal(data.summary.safeToDeleteCount, 2);

  const byBranch = new Map(data.items.map((i) => [i.branch, i]));

  const merged = byBranch.get('claude/101-merged-feature');
  assert.equal(merged.mergeStatus, 'merged');
  assert.equal(merged.safeToDelete, true);
  assert.equal(merged.hasOrigin, true);

  const squash = byBranch.get('claude/202-squash-feature');
  assert.equal(squash.mergeStatus, 'squash-merged');
  assert.equal(squash.safeToDelete, true);
  assert.equal(squash.hasOrigin, true);

  const dirty = byBranch.get('claude/347-dirty-work');
  assert.equal(dirty.mergeStatus, 'open');
  assert.equal(dirty.dirty.total, 2);
  assert.equal(dirty.dirty.unstaged, 1);
  assert.equal(dirty.dirty.untracked, 1);
  assert.equal(dirty.safeToDelete, false);
  assert.equal(dirty.lastActivitySource, 'disk');
  assert.equal(dirty.group.label, 'Card #347');

  const details = await getItemDetails(fixture.repoDir, {
    branch: dirty.branch,
    worktreePath: dirty.worktree.path,
  });
  assert.equal(details.files.length, 2);
  assert.equal(details.commitsAhead.length, 1);
});

test('deleteLocalItem blocks protected branches and supports local-then-origin flow', async (t) => {
  const fixture = createFixtureRepo();
  t.after(() => fs.rmSync(fixture.tempRoot, { recursive: true, force: true }));

  await assert.rejects(
    () =>
      deleteLocalItem(fixture.repoDir, {
        branch: 'develop',
        worktreePath: fixture.repoDir,
        removeWorktree: true,
        removeBranch: true,
        force: true,
      }),
    /worktree principal/i
  );

  // Delete squash-merged worktree + local branch, verify existsOnOrigin = true
  const localRes = await deleteLocalItem(fixture.repoDir, {
    branch: 'claude/202-squash-feature',
    worktreePath: fixture.wtSquash,
    removeWorktree: true,
    removeBranch: true,
    force: true,
  });
  assert.equal(localRes.ok, true);
  assert.equal(localRes.existsOnOrigin, true);
  assert.equal(fs.existsSync(fixture.wtSquash), false);

  // Now delete remote branch on origin
  const remoteRes = await deleteRemoteBranch(fixture.repoDir, {
    branch: 'claude/202-squash-feature',
  });
  assert.equal(remoteRes.ok, true);

  // Protected remote branch must be blocked
  await assert.rejects(
    () => deleteRemoteBranch(fixture.repoDir, { branch: 'develop' }),
    /protegida/i
  );
});

test('HTTP server serves health and blocks mutating requests without security header', async (t) => {
  const { startServer } = await import('../src/server.mjs');
  const started = await startServer({ port: 0 });
  t.after(() => started.server.close());

  const healthRes = await fetch(`${started.url}/api/health`);
  assert.equal(healthRes.status, 200);
  const health = await healthRes.json();
  assert.equal(health.ok, true);

  const csrfRes = await fetch(`${started.url}/api/delete-local`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ branch: 'develop' }),
  });
  assert.equal(csrfRes.status, 403);
});
