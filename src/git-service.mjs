import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export const PROTECTED_BRANCHES = new Set(['main', 'master', 'develop', 'dev', 'production', 'prod']);

async function git(args, cwd, { allowFailure = false, maxBuffer = 10 * 1024 * 1024 } = {}) {
  try {
    const { stdout } = await execFileAsync('git', args, {
      cwd,
      encoding: 'utf8',
      maxBuffer,
      windowsHide: true,
    });
    return stdout.trimEnd();
  } catch (err) {
    if (allowFailure) return '';
    const msg = (err.stderr || err.stdout || err.message || 'Erro ao executar git').trim();
    const error = new Error(msg);
    error.code = err.code;
    throw error;
  }
}

async function mapPool(items, concurrency, fn) {
  const results = new Array(items.length);
  let index = 0;

  async function worker() {
    while (index < items.length) {
      const current = index++;
      results[current] = await fn(items[current], current);
    }
  }

  const workers = Array.from({ length: Math.min(concurrency, items.length) }, () => worker());
  await Promise.all(workers);
  return results;
}

function normalizePath(p) {
  return path.resolve(p).replace(/\\/g, '/');
}

function samePath(a, b) {
  return normalizePath(a).toLowerCase() === normalizePath(b).toLowerCase();
}

export function extractGroup({ branch, subject, isBase }) {
  if (isBase) return { key: 'base', label: 'Branches Base' };
  const name = branch || '';
  const lower = name.toLowerCase();

  if (lower.startsWith('release/')) return { key: 'release', label: 'Releases' };
  if (lower.startsWith('hotfix/')) return { key: 'hotfix', label: 'Hotfixes' };

  const branchNumMatch = name.match(/(?:^|\/)(\d{2,5})[-_]/);
  if (branchNumMatch) {
    return { key: `card-${branchNumMatch[1]}`, label: `Card #${branchNumMatch[1]}` };
  }
  const subjectNumMatch = (subject || '').match(/\[#(\d{2,5})\]/);
  if (subjectNumMatch) {
    return { key: `card-${subjectNumMatch[1]}`, label: `Card #${subjectNumMatch[1]}` };
  }

  if (lower.includes('poc-') || lower.includes('-poc')) return { key: 'poc', label: 'POCs & Experimentos' };

  const slashIdx = name.indexOf('/');
  if (slashIdx > 0) {
    const prefix = name.slice(0, slashIdx);
    return { key: `prefix-${prefix}`, label: `Prefixo ${prefix}/` };
  }

  return { key: 'other', label: 'Outras' };
}

export async function detectBaseRef(repoPath) {
  const candidates = [
    'refs/remotes/origin/develop',
    'refs/remotes/origin/main',
    'refs/remotes/origin/master',
    'refs/heads/develop',
    'refs/heads/main',
    'refs/heads/master',
  ];

  for (const ref of candidates) {
    const sha = await git(['rev-parse', '--verify', ref], repoPath, { allowFailure: true });
    if (sha) {
      return ref.replace(/^refs\/remotes\//, '').replace(/^refs\/heads\//, '');
    }
  }
  return null;
}

async function parseWorktrees(repoPath) {
  const raw = await git(['worktree', 'list', '--porcelain'], repoPath);
  const worktrees = [];
  let cur = null;

  for (const line of raw.split(/\r?\n/)) {
    if (!line.trim()) {
      if (cur) worktrees.push(cur);
      cur = null;
      continue;
    }
    const idx = line.indexOf(' ');
    const key = idx === -1 ? line : line.slice(0, idx);
    const val = idx === -1 ? '' : line.slice(idx + 1);

    if (key === 'worktree') {
      if (cur) worktrees.push(cur);
      cur = {
        path: val,
        normalizedPath: normalizePath(val),
        head: '',
        branch: null,
        detached: false,
        bare: false,
        locked: false,
        prunable: false,
      };
    } else if (cur) {
      if (key === 'HEAD') cur.head = val;
      else if (key === 'branch') cur.branch = val.replace(/^refs\/heads\//, '');
      else if (key === 'detached') cur.detached = true;
      else if (key === 'bare') cur.bare = true;
      else if (key === 'locked') cur.locked = true;
      else if (key === 'prunable') cur.prunable = true;
    }
  }
  if (cur) worktrees.push(cur);

  // First entry from git worktree list is always the main worktree
  return worktrees.map((wt, idx) => ({
    ...wt,
    isMain: idx === 0,
    shortPath: idx === 0 ? path.basename(wt.path) : path.relative(repoPath, wt.path) || wt.path,
  }));
}

async function inspectWorktreeStatus(wt) {
  const exists = fs.existsSync(wt.path);
  if (!exists) {
    return {
      ...wt,
      exists: false,
      dirty: { total: 0, staged: 0, unstaged: 0, untracked: 0 },
      latestDirtyAt: null,
      lastCommitAt: null,
      lastCommitSubject: '',
    };
  }

  const [statusRaw, logRaw] = await Promise.all([
    git(['status', '--porcelain=v1', '-uall'], wt.path, { allowFailure: true }),
    git(['log', '-1', '--format=%cI|%s'], wt.path, { allowFailure: true }),
  ]);

  const lines = statusRaw ? statusRaw.split(/\r?\n/).filter(Boolean) : [];
  let staged = 0;
  let unstaged = 0;
  let untracked = 0;
  let latestMtimeMs = null;

  for (const line of lines) {
    const x = line[0];
    const y = line[1];
    if (x === '?' && y === '?') {
      untracked++;
    } else {
      if (x !== ' ' && x !== '?') staged++;
      if (y !== ' ' && y !== '?') unstaged++;
    }

    const rawRel = line.slice(3).trim();
    const cleaned = rawRel.replace(/^"|"$/g, '').split(' -> ').pop();
    try {
      const stat = fs.statSync(path.join(wt.path, cleaned));
      if (latestMtimeMs === null || stat.mtimeMs > latestMtimeMs) {
        latestMtimeMs = stat.mtimeMs;
      }
    } catch {
      // File may have been deleted in working tree; ignore mtime
    }
  }

  const sepIdx = logRaw.indexOf('|');
  const lastCommitAt = sepIdx > 0 ? logRaw.slice(0, sepIdx) : null;
  const lastCommitSubject = sepIdx > 0 ? logRaw.slice(sepIdx + 1) : '';

  return {
    ...wt,
    exists: true,
    dirty: { total: lines.length, staged, unstaged, untracked },
    latestDirtyAt: latestMtimeMs ? new Date(latestMtimeMs).toISOString() : null,
    lastCommitAt,
    lastCommitSubject,
  };
}

async function checkBranchMergeStatus(repoPath, branchName, baseRef, mergedSet) {
  if (PROTECTED_BRANCHES.has(branchName)) return 'base';
  if (!baseRef) return 'open';
  if (mergedSet.has(branchName)) return 'merged';

  // Check patch-equivalent commits (rebase / cherry-pick)
  const cherry = await git(['cherry', baseRef, branchName], repoPath, { allowFailure: true });
  if (cherry) {
    const lines = cherry.split(/\r?\n/).filter(Boolean);
    if (lines.length > 0 && lines.every((l) => l.startsWith('-'))) {
      return 'cherry-merged';
    }
  }

  // Check squash-merge (Azure DevOps / GitHub squash PRs)
  const mergeBase = await git(['merge-base', baseRef, branchName], repoPath, { allowFailure: true });
  if (mergeBase) {
    const tree = await git(['rev-parse', `${branchName}^{tree}`], repoPath, { allowFailure: true });
    if (tree) {
      const synthetic = await git(['commit-tree', tree, '-p', mergeBase, '-m', '_'], repoPath, { allowFailure: true });
      if (synthetic) {
        const squashCherry = await git(['cherry', baseRef, synthetic], repoPath, { allowFailure: true });
        if (squashCherry.startsWith('-')) {
          return 'squash-merged';
        }
      }
    }
  }

  return 'open';
}

export async function inspectRepo(repoPath) {
  const startedAt = Date.now();
  const resolved = path.resolve(repoPath);

  if (!fs.existsSync(resolved)) {
    throw new Error(`Diretório não encontrado: ${resolved}`);
  }

  // Verify valid git repo
  const topLevel = await git(['rev-parse', '--show-toplevel'], resolved);
  const rootPath = path.resolve(topLevel);

  const [baseRef, rawWorktrees, rawBranches, rawRemotes] = await Promise.all([
    detectBaseRef(rootPath),
    parseWorktrees(rootPath),
    git(
      [
        'for-each-ref',
        '--sort=-committerdate',
        'refs/heads/',
        '--format=%(refname:short)%09%(committerdate:iso-strict)%09%(upstream:short)%09%(upstream:track)%09%(objectname:short)%09%(subject)',
      ],
      rootPath
    ),
    git(['for-each-ref', 'refs/remotes/origin/', '--format=%(refname:short)'], rootPath, { allowFailure: true }),
  ]);

  const remoteBranches = new Set(
    rawRemotes
      .split(/\r?\n/)
      .filter(Boolean)
      .map((r) => r.replace(/^origin\//, ''))
      .filter((r) => r !== 'HEAD')
  );

  const mergedRaw = baseRef
    ? await git(['branch', '--merged', baseRef, '--format=%(refname:short)'], rootPath, { allowFailure: true })
    : '';
  const mergedSet = new Set(mergedRaw.split(/\r?\n/).filter(Boolean));

  const inspectedWorktrees = await mapPool(rawWorktrees, 6, inspectWorktreeStatus);

  const worktreeByBranch = new Map();
  const detachedWorktrees = [];
  for (const wt of inspectedWorktrees) {
    if (wt.branch) {
      worktreeByBranch.set(wt.branch, wt);
    } else {
      detachedWorktrees.push(wt);
    }
  }

  const branchLines = rawBranches ? rawBranches.split(/\r?\n/).filter(Boolean) : [];
  const parsedBranches = branchLines.map((line) => {
    const [name, commitAt, upstream, upstreamTrack, shortSha, ...subjectParts] = line.split('\t');
    return {
      name,
      commitAt: commitAt || null,
      upstream: upstream || null,
      upstreamTrack: upstreamTrack || '',
      shortSha: shortSha || '',
      subject: subjectParts.join('\t') || '',
    };
  });

  const branchItems = await mapPool(parsedBranches, 6, async (b) => {
    const wt = worktreeByBranch.get(b.name) || null;
    const isBase = PROTECTED_BRANCHES.has(b.name);
    const hasOrigin = remoteBranches.has(b.name);

    const [aheadBehindRaw, mergeStatus] = await Promise.all([
      baseRef
        ? git(['rev-list', '--left-right', '--count', `${baseRef}...${b.name}`], rootPath, { allowFailure: true })
        : Promise.resolve(''),
      checkBranchMergeStatus(rootPath, b.name, baseRef, mergedSet),
    ]);

    let behindBase = 0;
    let aheadBase = 0;
    if (aheadBehindRaw) {
      const parts = aheadBehindRaw.trim().split(/\s+/).map(Number);
      if (parts.length === 2 && !Number.isNaN(parts[0]) && !Number.isNaN(parts[1])) {
        behindBase = parts[0];
        aheadBase = parts[1];
      }
    }

    const dirty = wt ? wt.dirty : { total: 0, staged: 0, unstaged: 0, untracked: 0 };
    const latestDirtyAt = wt ? wt.latestDirtyAt : null;
    const lastCommitAt = b.commitAt || (wt ? wt.lastCommitAt : null);

    let lastActivityAt = lastCommitAt;
    let lastActivitySource = 'commit';
    if (latestDirtyAt && (!lastCommitAt || new Date(latestDirtyAt) > new Date(lastCommitAt))) {
      lastActivityAt = latestDirtyAt;
      lastActivitySource = 'disk';
    }

    const isIntegrated = mergeStatus === 'merged' || mergeStatus === 'cherry-merged' || mergeStatus === 'squash-merged';
    const safeToDelete = !isBase && !(wt && wt.isMain) && dirty.total === 0 && isIntegrated;

    const group = extractGroup({ branch: b.name, subject: b.subject, isBase });

    return {
      id: `branch:${b.name}`,
      kind: wt ? 'worktree+branch' : 'branch-only',
      branch: b.name,
      isBase,
      shortSha: b.shortSha,
      subject: b.subject,
      upstream: b.upstream,
      upstreamTrack: b.upstreamTrack,
      hasOrigin,
      aheadBase,
      behindBase,
      mergeStatus,
      isIntegrated,
      safeToDelete,
      dirty,
      latestDirtyAt,
      lastCommitAt,
      lastActivityAt,
      lastActivitySource,
      group,
      worktree: wt
        ? {
            path: wt.path,
            shortPath: wt.shortPath,
            isMain: wt.isMain,
            exists: wt.exists,
            locked: wt.locked,
            prunable: wt.prunable,
            detached: wt.detached,
          }
        : null,
    };
  });

  // Include detached worktrees (if any) so nothing is hidden
  const detachedItems = detachedWorktrees.map((wt) => {
    const lastActivityAt =
      wt.latestDirtyAt && (!wt.lastCommitAt || new Date(wt.latestDirtyAt) > new Date(wt.lastCommitAt))
        ? wt.latestDirtyAt
        : wt.lastCommitAt;
    return {
      id: `wt:${wt.normalizedPath}`,
      kind: 'detached-worktree',
      branch: null,
      isBase: false,
      shortSha: wt.head ? wt.head.slice(0, 7) : '',
      subject: wt.lastCommitSubject || '(Detached HEAD)',
      upstream: null,
      upstreamTrack: '',
      hasOrigin: false,
      aheadBase: 0,
      behindBase: 0,
      mergeStatus: 'detached',
      isIntegrated: false,
      safeToDelete: !wt.isMain && wt.dirty.total === 0,
      dirty: wt.dirty,
      latestDirtyAt: wt.latestDirtyAt,
      lastCommitAt: wt.lastCommitAt,
      lastActivityAt,
      lastActivitySource: wt.latestDirtyAt ? 'disk' : 'commit',
      group: { key: 'detached', label: 'Detached HEAD' },
      worktree: {
        path: wt.path,
        shortPath: wt.shortPath,
        isMain: wt.isMain,
        exists: wt.exists,
        locked: wt.locked,
        prunable: wt.prunable,
        detached: true,
      },
    };
  });

  const items = [...branchItems, ...detachedItems].sort((a, b) => {
    const ta = a.lastActivityAt ? new Date(a.lastActivityAt).getTime() : 0;
    const tb = b.lastActivityAt ? new Date(b.lastActivityAt).getTime() : 0;
    return tb - ta;
  });

  const summary = {
    totalItems: items.length,
    worktrees: inspectedWorktrees.length,
    linkedWorktrees: inspectedWorktrees.filter((w) => !w.isMain).length,
    branches: branchItems.length,
    branchOnly: branchItems.filter((i) => i.kind === 'branch-only' && !i.isBase).length,
    dirtyCount: items.filter((i) => i.dirty.total > 0).length,
    safeToDeleteCount: items.filter((i) => i.safeToDelete).length,
    openCount: items.filter((i) => !i.isBase && !i.isIntegrated && i.dirty.total === 0).length,
    withOriginCount: items.filter((i) => !i.isBase && i.hasOrigin).length,
  };

  return {
    repoPath: rootPath,
    repoName: path.basename(rootPath),
    baseRef,
    inspectedAt: new Date().toISOString(),
    durationMs: Date.now() - startedAt,
    summary,
    items,
  };
}

export async function getItemDetails(repoPath, { branch, worktreePath }) {
  const rootPath = path.resolve(await git(['rev-parse', '--show-toplevel'], path.resolve(repoPath)));
  const baseRef = await detectBaseRef(rootPath);

  const details = {
    files: [],
    diffStat: '',
    commitsAhead: [],
  };

  if (worktreePath && fs.existsSync(worktreePath)) {
    const [statusRaw, diffUnstaged, diffStaged] = await Promise.all([
      git(['status', '--porcelain=v1', '-uall'], worktreePath, { allowFailure: true }),
      git(['diff', '--stat'], worktreePath, { allowFailure: true }),
      git(['diff', '--cached', '--stat'], worktreePath, { allowFailure: true }),
    ]);

    const lines = statusRaw ? statusRaw.split(/\r?\n/).filter(Boolean) : [];
    details.files = lines.map((line) => {
      const code = line.slice(0, 2);
      const rawRel = line.slice(3).trim();
      const filePath = rawRel.replace(/^"|"$/g, '');
      const targetRel = filePath.split(' -> ').pop();
      let mtimeAt = null;
      try {
        const stat = fs.statSync(path.join(worktreePath, targetRel));
        mtimeAt = stat.mtime.toISOString();
      } catch {
        // deleted
      }
      let kind = 'modified';
      if (code === '??') kind = 'untracked';
      else if (code.includes('D')) kind = 'deleted';
      else if (code.includes('A')) kind = 'added';
      else if (code.includes('R')) kind = 'renamed';

      return { code, kind, path: filePath, mtimeAt };
    });

    details.diffStat = [diffStaged ? `Staged:\n${diffStaged}` : '', diffUnstaged ? `Working tree:\n${diffUnstaged}` : '']
      .filter(Boolean)
      .join('\n\n');
  }

  if (branch && baseRef && !PROTECTED_BRANCHES.has(branch)) {
    const commitsRaw = await git(
      ['log', `${baseRef}..${branch}`, '-n', '25', '--format=%h%x09%cI%x09%s'],
      rootPath,
      { allowFailure: true }
    );
    details.commitsAhead = commitsRaw
      ? commitsRaw.split(/\r?\n/).filter(Boolean).map((l) => {
          const [sha, date, ...subj] = l.split('\t');
          return { sha, date, subject: subj.join('\t') };
        })
      : [];
  }

  return details;
}

export async function fetchPrune(repoPath) {
  const rootPath = path.resolve(await git(['rev-parse', '--show-toplevel'], path.resolve(repoPath)));
  const output = await git(['fetch', '--all', '--prune'], rootPath);
  await git(['worktree', 'prune'], rootPath, { allowFailure: true });
  return { ok: true, output };
}

export async function deleteLocalItem(repoPath, { branch, worktreePath, removeWorktree = true, removeBranch = true, force = false }) {
  const rootPath = path.resolve(await git(['rev-parse', '--show-toplevel'], path.resolve(repoPath)));
  const worktrees = await parseWorktrees(rootPath);
  const mainWt = worktrees.find((w) => w.isMain);

  const actions = [];

  if (removeWorktree && worktreePath) {
    const match = worktrees.find((w) => samePath(w.path, worktreePath));
    if (!match) {
      throw new Error(`Worktree não encontrada na lista oficial do repositório: ${worktreePath}`);
    }
    if (match.isMain) {
      throw new Error('Não é permitido remover a worktree principal do repositório.');
    }
    const args = ['worktree', 'remove'];
    if (force) args.push('--force');
    args.push('--', match.path);
    await git(args, rootPath);
    actions.push(`Worktree removida: ${match.shortPath}`);
  }

  if (removeBranch && branch) {
    if (PROTECTED_BRANCHES.has(branch)) {
      throw new Error(`A branch "${branch}" é protegida e não pode ser apagada.`);
    }
    if (mainWt && mainWt.branch === branch) {
      throw new Error(`A branch "${branch}" está aberta na worktree principal. Troque de branch antes de apagar.`);
    }
    const flag = force ? '-D' : '-d';
    try {
      await git(['branch', flag, '--', branch], rootPath);
    } catch (err) {
      // If branch was squash-merged, git branch -d refuses even though it's safe; caller passes force=true when confirmed
      throw err;
    }
    actions.push(`Branch local apagada: ${branch}`);
  }

  // Check if the branch still exists on origin so the UI can ask the user
  let existsOnOrigin = false;
  if (branch && !PROTECTED_BRANCHES.has(branch)) {
    const remoteRef = await git(['rev-parse', '--verify', `refs/remotes/origin/${branch}`], rootPath, {
      allowFailure: true,
    });
    existsOnOrigin = Boolean(remoteRef);
  }

  return {
    ok: true,
    actions,
    branch,
    existsOnOrigin,
  };
}

export async function deleteRemoteBranch(repoPath, { branch }) {
  if (!branch || PROTECTED_BRANCHES.has(branch)) {
    throw new Error(`A branch "${branch}" é protegida e não pode ser apagada na origin.`);
  }
  const rootPath = path.resolve(await git(['rev-parse', '--show-toplevel'], path.resolve(repoPath)));
  await git(['push', 'origin', '--delete', branch], rootPath);
  return {
    ok: true,
    message: `Branch origin/${branch} apagada no repositório remoto.`,
  };
}

export async function openPathInTool(targetPath, tool) {
  const resolved = path.resolve(targetPath);
  if (!fs.existsSync(resolved)) {
    throw new Error(`Pasta não encontrada: ${resolved}`);
  }

  if (tool === 'explorer') {
    if (process.platform === 'win32') {
      execFile('explorer.exe', [resolved], { windowsHide: false });
      return { ok: true };
    }
    throw new Error('Abrir no Explorer só é suportado no Windows.');
  }

  if (tool === 'vscode') {
    const cmd = process.platform === 'win32' ? 'code.cmd' : 'code';
    execFile(cmd, [resolved], { windowsHide: true });
    return { ok: true };
  }

  throw new Error(`Ferramenta desconhecida: ${tool}`);
}

export function discoverNearbyRepos() {
  const home = os.homedir();
  const roots = [
    path.join(home, 'Documents'),
    path.join(home, 'Documents', 'Projetos'),
    path.join(home, 'Projects'),
    path.join(home, 'projects'),
    path.join(home, 'repos'),
    path.join(home, 'dev'),
    path.join(home, 'code'),
    path.join(home, 'workspace'),
  ];
  const found = [];
  const seen = new Set();

  for (const base of roots) {
    if (!fs.existsSync(base)) continue;
    let entries = [];
    try {
      entries = fs.readdirSync(base, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      if (entry.name.startsWith('.')) continue;
      const full = path.join(base, entry.name);
      if (fs.existsSync(path.join(full, '.git'))) {
        const key = full.toLowerCase();
        if (!seen.has(key)) {
          seen.add(key);
          found.push({ name: entry.name, path: full });
        }
      }
    }
  }

  return found.sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
}
