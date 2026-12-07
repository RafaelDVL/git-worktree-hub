import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { addRepo, loadConfig, removeRepo, setActiveRepo } from './config.mjs';
import {
  deleteLocalItem,
  deleteRemoteBranch,
  discoverNearbyRepos,
  fetchPrune,
  getItemDetails,
  inspectRepo,
  openPathInTool,
} from './git-service.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PUBLIC_DIR = path.resolve(__dirname, '..', 'public');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
};

function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

async function readJsonBody(req) {
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > 1024 * 1024) {
      throw new Error('Payload muito grande.');
    }
    chunks.push(chunk);
  }
  if (chunks.length === 0) return {};
  const raw = Buffer.concat(chunks).toString('utf8');
  return raw ? JSON.parse(raw) : {};
}

function assertLocalMutationHeader(req) {
  if (req.headers['x-requested-with'] !== 'git-worktree-hub') {
    const err = new Error('Requisição bloqueada: cabeçalho de segurança ausente.');
    err.statusCode = 403;
    throw err;
  }
}

function serveStatic(req, res, pathname) {
  const safePath = pathname === '/' ? '/index.html' : pathname;
  const resolved = path.resolve(PUBLIC_DIR, `.${safePath}`);
  if (!resolved.startsWith(PUBLIC_DIR) || !fs.existsSync(resolved) || fs.statSync(resolved).isDirectory()) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not Found');
    return;
  }
  const ext = path.extname(resolved).toLowerCase();
  res.writeHead(200, {
    'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
    'Cache-Control': 'no-cache',
  });
  fs.createReadStream(resolved).pipe(res);
}

export function createAppServer({ initialRepo = null } = {}) {
  loadConfig(initialRepo);

  return http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url || '/', `http://${req.headers.host || '127.0.0.1'}`);
      const { pathname } = url;

      if (!pathname.startsWith('/api/')) {
        if (req.method !== 'GET' && req.method !== 'HEAD') {
          sendJson(res, 405, { error: 'Método não permitido.' });
          return;
        }
        serveStatic(req, res, pathname);
        return;
      }

      if (pathname === '/api/health' && req.method === 'GET') {
        sendJson(res, 200, { ok: true, name: 'git-worktree-hub' });
        return;
      }

      if (pathname === '/api/repos' && req.method === 'GET') {
        const config = loadConfig();
        sendJson(res, 200, {
          ...config,
          discovered: discoverNearbyRepos(),
        });
        return;
      }

      if (pathname === '/api/repos' && req.method === 'POST') {
        assertLocalMutationHeader(req);
        const body = await readJsonBody(req);
        const config = addRepo(body.path);
        sendJson(res, 200, config);
        return;
      }

      if (pathname === '/api/repos/active' && req.method === 'POST') {
        assertLocalMutationHeader(req);
        const body = await readJsonBody(req);
        const config = setActiveRepo(body.path);
        sendJson(res, 200, config);
        return;
      }

      if (pathname === '/api/repos' && req.method === 'DELETE') {
        assertLocalMutationHeader(req);
        const body = await readJsonBody(req);
        const config = removeRepo(body.path);
        sendJson(res, 200, config);
        return;
      }

      if (pathname === '/api/inspect' && req.method === 'GET') {
        const config = loadConfig();
        const repoPath = url.searchParams.get('repo') || config.activeRepo;
        if (!repoPath) {
          sendJson(res, 400, { error: 'Nenhum repositório selecionado.' });
          return;
        }
        const data = await inspectRepo(repoPath);
        sendJson(res, 200, data);
        return;
      }

      if (pathname === '/api/details' && req.method === 'GET') {
        const config = loadConfig();
        const repoPath = url.searchParams.get('repo') || config.activeRepo;
        const branch = url.searchParams.get('branch') || null;
        const worktreePath = url.searchParams.get('worktreePath') || null;
        if (!repoPath) {
          sendJson(res, 400, { error: 'Nenhum repositório selecionado.' });
          return;
        }
        const details = await getItemDetails(repoPath, { branch, worktreePath });
        sendJson(res, 200, details);
        return;
      }

      if (pathname === '/api/fetch' && req.method === 'POST') {
        assertLocalMutationHeader(req);
        const body = await readJsonBody(req);
        const config = loadConfig();
        const repoPath = body.repo || config.activeRepo;
        const result = await fetchPrune(repoPath);
        sendJson(res, 200, result);
        return;
      }

      if (pathname === '/api/delete-local' && req.method === 'POST') {
        assertLocalMutationHeader(req);
        const body = await readJsonBody(req);
        const config = loadConfig();
        const repoPath = body.repo || config.activeRepo;
        const result = await deleteLocalItem(repoPath, {
          branch: body.branch,
          worktreePath: body.worktreePath,
          removeWorktree: body.removeWorktree !== false,
          removeBranch: body.removeBranch !== false,
          force: Boolean(body.force),
        });
        sendJson(res, 200, result);
        return;
      }

      if (pathname === '/api/delete-remote' && req.method === 'POST') {
        assertLocalMutationHeader(req);
        const body = await readJsonBody(req);
        const config = loadConfig();
        const repoPath = body.repo || config.activeRepo;
        const result = await deleteRemoteBranch(repoPath, { branch: body.branch });
        sendJson(res, 200, result);
        return;
      }

      if (pathname === '/api/open' && req.method === 'POST') {
        assertLocalMutationHeader(req);
        const body = await readJsonBody(req);
        const result = await openPathInTool(body.path, body.tool);
        sendJson(res, 200, result);
        return;
      }

      sendJson(res, 404, { error: `Rota não encontrada: ${pathname}` });
    } catch (err) {
      const status = err.statusCode || 400;
      sendJson(res, status, { error: err.message || 'Erro interno.' });
    }
  });
}

export function startServer({ port = 4321, initialRepo = null } = {}) {
  const server = createAppServer({ initialRepo });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => {
      const address = server.address();
      resolve({ server, port: address.port, url: `http://127.0.0.1:${address.port}` });
    });
  });
}
