import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const CONFIG_DIR = path.join(os.homedir(), '.git-worktree-hub');
const CONFIG_FILE = path.join(CONFIG_DIR, 'config.json');

export function normalizeRepoPath(inputPath) {
  return path.resolve(String(inputPath || '').trim());
}

export function isGitRepository(repoPath) {
  if (!repoPath) return false;
  try {
    const resolved = normalizeRepoPath(repoPath);
    if (!fs.existsSync(resolved)) return false;
    return fs.existsSync(path.join(resolved, '.git'));
  } catch {
    return false;
  }
}

export function loadConfig(initialRepoPath = null) {
  let config = { repos: [], activeRepo: null };

  if (fs.existsSync(CONFIG_FILE)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8'));
      if (Array.isArray(parsed.repos)) {
        config.repos = parsed.repos
          .filter((r) => r && typeof r.path === 'string')
          .map((r) => ({
            path: normalizeRepoPath(r.path),
            name: r.name || path.basename(normalizeRepoPath(r.path)),
          }));
      }
      if (typeof parsed.activeRepo === 'string') {
        config.activeRepo = normalizeRepoPath(parsed.activeRepo);
      }
    } catch {
      // Ignore corrupt config and rebuild cleanly
    }
  }

  // Deduplicate existing entries and remove non-existent ones only if empty
  const seen = new Set();
  config.repos = config.repos.filter((r) => {
    const key = r.path.toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });

  if (initialRepoPath && isGitRepository(initialRepoPath)) {
    const norm = normalizeRepoPath(initialRepoPath);
    if (!seen.has(norm.toLowerCase())) {
      config.repos.unshift({ path: norm, name: path.basename(norm) });
      seen.add(norm.toLowerCase());
    }
    config.activeRepo = norm;
  }

  if (config.repos.length === 0 && isGitRepository(process.cwd())) {
    const cwdNorm = normalizeRepoPath(process.cwd());
    config.repos.push({ path: cwdNorm, name: path.basename(cwdNorm) });
    if (!config.activeRepo) config.activeRepo = cwdNorm;
  }

  if (!config.activeRepo && config.repos.length > 0) {
    config.activeRepo = config.repos[0].path;
  }

  saveConfig(config);
  return config;
}

export function saveConfig(config) {
  fs.mkdirSync(CONFIG_DIR, { recursive: true });
  fs.writeFileSync(CONFIG_FILE, JSON.stringify(config, null, 2), 'utf8');
}

export function addRepo(repoPath) {
  const norm = normalizeRepoPath(repoPath);
  if (!isGitRepository(norm)) {
    throw new Error(`O caminho informado não é um repositório Git válido: ${norm}`);
  }
  const config = loadConfig();
  const existing = config.repos.find((r) => r.path.toLowerCase() === norm.toLowerCase());
  if (!existing) {
    config.repos.push({ path: norm, name: path.basename(norm) });
  }
  config.activeRepo = norm;
  saveConfig(config);
  return config;
}

export function removeRepo(repoPath) {
  const norm = normalizeRepoPath(repoPath);
  const config = loadConfig();
  config.repos = config.repos.filter((r) => r.path.toLowerCase() !== norm.toLowerCase());
  if (config.activeRepo && config.activeRepo.toLowerCase() === norm.toLowerCase()) {
    config.activeRepo = config.repos[0]?.path || null;
  }
  saveConfig(config);
  return config;
}

export function setActiveRepo(repoPath) {
  const norm = normalizeRepoPath(repoPath);
  const config = loadConfig();
  const exists = config.repos.some((r) => r.path.toLowerCase() === norm.toLowerCase());
  if (!exists) {
    return addRepo(norm);
  }
  config.activeRepo = norm;
  saveConfig(config);
  return config;
}
