#!/usr/bin/env node
import { execFile } from 'node:child_process';
import path from 'node:path';
import { startServer } from '../src/server.mjs';

function parseArgs(argv) {
  const opts = { port: 4321, repo: null, open: true };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--no-open') {
      opts.open = false;
    } else if (arg === '--port' && argv[i + 1]) {
      opts.port = Number(argv[++i]) || 4321;
    } else if (arg === '--repo' && argv[i + 1]) {
      opts.repo = path.resolve(argv[++i]);
    } else if (!arg.startsWith('-') && !opts.repo) {
      opts.repo = path.resolve(arg);
    }
  }
  return opts;
}

function openBrowser(url) {
  if (process.platform === 'win32') {
    execFile('cmd.exe', ['/c', 'start', '', url], { windowsHide: true });
  } else if (process.platform === 'darwin') {
    execFile('open', [url]);
  } else {
    execFile('xdg-open', [url]);
  }
}

async function isAlreadyRunning(port) {
  try {
    const res = await fetch(`http://127.0.0.1:${port}/api/health`);
    if (!res.ok) return false;
    const data = await res.json();
    return data && data.name === 'git-worktree-hub';
  } catch {
    return false;
  }
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));

  if (await isAlreadyRunning(opts.port)) {
    const url = `http://127.0.0.1:${opts.port}`;
    console.log(`Git Worktree Hub já está rodando em ${url}`);
    if (opts.open) openBrowser(url);
    return;
  }

  try {
    const { url } = await startServer({ port: opts.port, initialRepo: opts.repo });
    console.log(`Git Worktree Hub rodando em ${url}`);
    console.log('Pressione Ctrl+C para encerrar.');
    if (opts.open) openBrowser(url);
  } catch (err) {
    if (err.code === 'EADDRINUSE') {
      const { url } = await startServer({ port: 0, initialRepo: opts.repo });
      console.log(`Porta ${opts.port} ocupada; rodando em ${url}`);
      console.log('Pressione Ctrl+C para encerrar.');
      if (opts.open) openBrowser(url);
    } else {
      console.error('Erro ao iniciar Git Worktree Hub:', err.message);
      process.exit(1);
    }
  }
}

main();
