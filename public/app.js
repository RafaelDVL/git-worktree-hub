const state = {
  repos: [],
  discovered: [],
  activeRepo: null,
  data: null,
  filter: 'all',
  viewMode: localStorage.getItem('gwh-view-mode') || 'list',
  sortBy: localStorage.getItem('gwh-sort-by') || 'recent',
  search: '',
  showBase: localStorage.getItem('gwh-show-base') === 'true',
  selectedIds: new Set(),
  expandedIds: new Set(),
  detailsCache: new Map(),
  collapsedGroups: new Set(),
  loading: false,
};

const els = {
  repoMeta: document.getElementById('repoMeta'),
  repoSelect: document.getElementById('repoSelect'),
  btnManageRepos: document.getElementById('btnManageRepos'),
  btnFetch: document.getElementById('btnFetch'),
  btnRefresh: document.getElementById('btnRefresh'),
  btnTheme: document.getElementById('btnTheme'),
  kpiAll: document.getElementById('kpiAll'),
  kpiDirty: document.getElementById('kpiDirty'),
  kpiSafe: document.getElementById('kpiSafe'),
  kpiWorktrees: document.getElementById('kpiWorktrees'),
  kpiBranchOnly: document.getElementById('kpiBranchOnly'),
  kpiStale: document.getElementById('kpiStale'),
  searchInput: document.getElementById('searchInput'),
  sortSelect: document.getElementById('sortSelect'),
  toggleShowBase: document.getElementById('toggleShowBase'),
  batchBar: document.getElementById('batchBar'),
  batchCount: document.getElementById('batchCount'),
  batchHint: document.getElementById('batchHint'),
  btnSelectSafe: document.getElementById('btnSelectSafe'),
  btnClearSelection: document.getElementById('btnClearSelection'),
  btnBatchDelete: document.getElementById('btnBatchDelete'),
  contentArea: document.getElementById('contentArea'),
  deleteLocalDialog: document.getElementById('deleteLocalDialog'),
  deleteLocalTitle: document.getElementById('deleteLocalTitle'),
  deleteLocalBody: document.getElementById('deleteLocalBody'),
  btnConfirmLocalDelete: document.getElementById('btnConfirmLocalDelete'),
  deleteOriginDialog: document.getElementById('deleteOriginDialog'),
  deleteOriginBody: document.getElementById('deleteOriginBody'),
  btnConfirmOriginDelete: document.getElementById('btnConfirmOriginDelete'),
  repoDialog: document.getElementById('repoDialog'),
  btnCloseRepoDialog: document.getElementById('btnCloseRepoDialog'),
  addRepoForm: document.getElementById('addRepoForm'),
  newRepoPath: document.getElementById('newRepoPath'),
  savedReposList: document.getElementById('savedReposList'),
  discoveredReposList: document.getElementById('discoveredReposList'),
  toastRegion: document.getElementById('toastRegion'),
  srAnnouncements: document.getElementById('srAnnouncements'),
};

async function api(url, options = {}) {
  const headers = { ...(options.headers || {}) };
  if (options.method && options.method !== 'GET') {
    headers['Content-Type'] = 'application/json';
    headers['X-Requested-With'] = 'git-worktree-hub';
  }
  const res = await fetch(url, { ...options, headers });
  const payload = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(payload.error || `Erro HTTP ${res.status}`);
  }
  return payload;
}

function escapeHtml(str) {
  return String(str ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function formatDateTime(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return new Intl.DateTimeFormat('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    year: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  }).format(d);
}

function formatRelative(iso) {
  if (!iso) return 'sem data';
  const diffMs = Date.now() - new Date(iso).getTime();
  if (Number.isNaN(diffMs)) return 'sem data';
  const mins = Math.floor(diffMs / 60000);
  if (mins < 1) return 'agora mesmo';
  if (mins < 60) return `há ${mins} min`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `há ${hours}h`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `há ${days} dia${days > 1 ? 's' : ''}`;
  const months = Math.floor(days / 30);
  return `há ${months} ${months > 1 ? 'meses' : 'mês'}`;
}

function isStale(item) {
  if (item.isBase || !item.lastActivityAt) return false;
  const ageDays = (Date.now() - new Date(item.lastActivityAt).getTime()) / (1000 * 60 * 60 * 24);
  return ageDays > 7;
}

function canDeleteItem(item) {
  if (item.isBase) return false;
  if (item.worktree && item.worktree.isMain) return false;
  return true;
}

function showToast(message, type = 'info') {
  const toast = document.createElement('div');
  toast.className = `toast is-${type}`;
  toast.setAttribute('popover', 'manual');

  const span = document.createElement('span');
  span.textContent = message;

  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'btn btn-ghost btn-sm';
  closeBtn.textContent = '✕';
  closeBtn.setAttribute('aria-label', 'Fechar notificação');
  closeBtn.addEventListener('click', () => removeToast());

  toast.append(span, closeBtn);
  els.toastRegion.appendChild(toast);

  const offset = (els.toastRegion.children.length - 1) * 56;
  toast.style.bottom = `${16 + offset}px`;

  if (typeof toast.showPopover === 'function') {
    toast.showPopover();
  }

  if (typeof document.ariaNotify === 'function') {
    document.ariaNotify(message);
  } else {
    els.srAnnouncements.textContent = message;
  }

  let timer = setTimeout(() => {
    if (!toast.contains(document.activeElement)) {
      removeToast();
    }
  }, 4500);

  function removeToast() {
    clearTimeout(timer);
    if (typeof toast.hidePopover === 'function' && toast.matches(':popover-open')) {
      toast.hidePopover();
    }
    toast.remove();
  }
}

/* Theme toggle following Modern Web Guidance two-state pattern */
function setupThemeToggle() {
  const meta = document.querySelector('meta[name="color-scheme"]');
  const getSystem = () => (window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');

  els.btnTheme.addEventListener('click', () => {
    const stored = localStorage.getItem('gwh-color-scheme');
    const rendered = stored || getSystem();
    const target = rendered === 'dark' ? 'light' : 'dark';

    if (target === getSystem()) {
      localStorage.removeItem('gwh-color-scheme');
      meta.content = 'light dark';
    } else {
      localStorage.setItem('gwh-color-scheme', target);
      meta.content = target;
    }
  });

  window.addEventListener('storage', (e) => {
    if (e.key === 'gwh-color-scheme') {
      meta.content = e.newValue || 'light dark';
    }
  });
}

/* Data Loading */
async function loadRepos() {
  const res = await api('/api/repos');
  state.repos = res.repos || [];
  state.discovered = res.discovered || [];
  state.activeRepo = res.activeRepo;
  renderRepoSelect();
}

function renderRepoSelect() {
  els.repoSelect.innerHTML = '';
  if (state.repos.length === 0) {
    const opt = document.createElement('option');
    opt.value = '';
    opt.textContent = 'Nenhum repositório';
    els.repoSelect.appendChild(opt);
    return;
  }
  for (const repo of state.repos) {
    const opt = document.createElement('option');
    opt.value = repo.path;
    opt.textContent = repo.name;
    opt.title = repo.path;
    opt.selected = state.activeRepo && repo.path.toLowerCase() === state.activeRepo.toLowerCase();
    els.repoSelect.appendChild(opt);
  }
}

async function inspectActiveRepo() {
  if (!state.activeRepo) {
    els.repoMeta.textContent = 'Adicione um repositório Git para começar';
    els.contentArea.innerHTML = '<div class="empty-state">Nenhum repositório Git cadastrado. Clique em <strong>+ Repos</strong> no topo.</div>';
    return;
  }

  state.loading = true;
  els.btnRefresh.disabled = true;
  els.contentArea.innerHTML = '<div class="loading-state">Inspecionando worktrees, alterações pendentes e merges…</div>';

  try {
    const data = await api(`/api/inspect?repo=${encodeURIComponent(state.activeRepo)}`);
    state.data = data;
    state.detailsCache.clear();
    // Keep only still-existing selected IDs
    const validIds = new Set(data.items.map((i) => i.id));
    for (const id of [...state.selectedIds]) {
      if (!validIds.has(id)) state.selectedIds.delete(id);
    }
    renderAll();
  } catch (err) {
    els.contentArea.innerHTML = `<div class="empty-state">${escapeHtml(err.message)}</div>`;
    showToast(err.message, 'error');
  } finally {
    state.loading = false;
    els.btnRefresh.disabled = false;
  }
}

/* Filtering & Sorting */
function getVisibleItems() {
  if (!state.data) return [];
  const q = state.search.trim().toLowerCase();

  const filtered = state.data.items.filter((item) => {
    if (!state.showBase && item.isBase) return false;

    if (state.filter === 'dirty' && item.dirty.total === 0) return false;
    if (state.filter === 'safe' && !item.safeToDelete) return false;
    if (state.filter === 'worktrees' && !item.worktree) return false;
    if (state.filter === 'branch-only' && (item.kind !== 'branch-only' || item.isBase)) return false;
    if (state.filter === 'stale' && !isStale(item)) return false;

    if (q) {
      const hay = [
        item.branch || '',
        item.subject || '',
        item.group?.label || '',
        item.worktree?.shortPath || '',
      ]
        .join(' ')
        .toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  return filtered.sort((a, b) => {
    const ta = a.lastActivityAt ? new Date(a.lastActivityAt).getTime() : 0;
    const tb = b.lastActivityAt ? new Date(b.lastActivityAt).getTime() : 0;

    if (state.sortBy === 'oldest') return ta - tb;
    if (state.sortBy === 'name') return (a.branch || '').localeCompare(b.branch || '', 'pt-BR');
    if (state.sortBy === 'dirty') {
      if (b.dirty.total !== a.dirty.total) return b.dirty.total - a.dirty.total;
      return tb - ta;
    }
    if (state.sortBy === 'safe') {
      if (Number(b.safeToDelete) !== Number(a.safeToDelete)) return Number(b.safeToDelete) - Number(a.safeToDelete);
      return tb - ta;
    }
    return tb - ta;
  });
}

function renderAll() {
  if (!state.data) return;
  const { summary, baseRef, durationMs, repoPath } = state.data;

  els.repoMeta.textContent = `${repoPath} · base: ${baseRef || 'sem base'} · ${durationMs}ms`;

  const nonBaseCount = state.data.items.filter((i) => !i.isBase).length;
  const staleCount = state.data.items.filter((i) => isStale(i)).length;

  els.kpiAll.textContent = state.showBase ? summary.totalItems : nonBaseCount;
  els.kpiDirty.textContent = summary.dirtyCount;
  els.kpiSafe.textContent = summary.safeToDeleteCount;
  els.kpiWorktrees.textContent = summary.worktrees;
  els.kpiBranchOnly.textContent = summary.branchOnly;
  els.kpiStale.textContent = staleCount;

  const dirtyCard = document.querySelector('.kpi-card[data-filter="dirty"]');
  dirtyCard.classList.toggle('has-alert', summary.dirtyCount > 0);

  renderBatchBar();
  renderItems();
}

function renderBatchBar() {
  const safeCount = state.data ? state.data.summary.safeToDeleteCount : 0;
  const selectedCount = state.selectedIds.size;

  if (selectedCount === 0 && safeCount === 0) {
    els.batchBar.hidden = true;
    return;
  }

  els.batchBar.hidden = false;
  els.batchCount.textContent =
    selectedCount > 0
      ? `${selectedCount} item${selectedCount > 1 ? 'ns' : ''} selecionado${selectedCount > 1 ? 's' : ''}`
      : `${safeCount} pronto${safeCount > 1 ? 's' : ''} para faxina segura`;
  els.batchHint.textContent =
    selectedCount > 0
      ? 'Ao apagar, se houver branch na origin, perguntaremos em seguida.'
      : 'Limpas e já integradas na branch base.';

  els.btnSelectSafe.hidden = safeCount === 0;
  els.btnClearSelection.hidden = selectedCount === 0;
  els.btnBatchDelete.hidden = selectedCount === 0;
}

function statusBadgesHtml(item) {
  const badges = [];
  if (item.dirty.total > 0) {
    badges.push(`<span class="badge badge-dirty" title="${item.dirty.staged} staged, ${item.dirty.unstaged} modificados, ${item.dirty.untracked} novos">⚠ ${item.dirty.total} pendente${item.dirty.total > 1 ? 's' : ''}</span>`);
  }

  if (item.isBase) {
    badges.push('<span class="badge badge-base">Base</span>');
  } else if (item.mergeStatus === 'merged') {
    badges.push('<span class="badge badge-safe">Mergeada</span>');
  } else if (item.mergeStatus === 'squash-merged') {
    badges.push('<span class="badge badge-safe">Squash-merged</span>');
  } else if (item.mergeStatus === 'cherry-merged') {
    badges.push('<span class="badge badge-safe">Integrada</span>');
  } else if (item.mergeStatus === 'detached') {
    badges.push('<span class="badge badge-open">Detached HEAD</span>');
  } else {
    badges.push('<span class="badge badge-open">Aberta</span>');
  }

  if (item.worktree) {
    if (item.worktree.isMain) {
      badges.push('<span class="badge badge-base">Raiz principal</span>');
    } else {
      badges.push('<span class="badge badge-info">Worktree</span>');
    }
  }

  if (item.hasOrigin && !item.isBase) {
    badges.push('<span class="badge badge-origin">origin</span>');
  }

  return badges.join('');
}

function itemRowHtml(item) {
  const deletable = canDeleteItem(item);
  const checked = state.selectedIds.has(item.id) ? 'checked' : '';
  const expanded = state.expandedIds.has(item.id);
  const dirtyClass = item.dirty.total > 0 ? 'is-dirty' : '';
  const displayName = item.branch || `(HEAD ${item.shortSha})`;

  const wtLine = item.worktree
    ? `<div class="item-wt-path" title="${escapeHtml(item.worktree.path)}">📁 ${escapeHtml(item.worktree.shortPath)}</div>`
    : '';

  const dateSource =
    item.lastActivitySource === 'disk'
      ? '<span class="date-disk-tag">editado em disco</span>'
      : 'último commit';

  const abHtml =
    item.isBase || !state.data?.baseRef
      ? '<span class="muted">—</span>'
      : `<span class="ab-pill" title="Commits à frente / atrás de ${escapeHtml(state.data.baseRef)}">
           <span class="ab-ahead">+${item.aheadBase}</span>
           <span class="ab-behind">-${item.behindBase}</span>
         </span>`;

  const explorerBtns = item.worktree
    ? `<button type="button" class="btn btn-ghost btn-sm" data-action="open-explorer" data-id="${escapeHtml(item.id)}" title="Abrir pasta no Explorer">Pasta</button>
       <button type="button" class="btn btn-ghost btn-sm" data-action="open-vscode" data-id="${escapeHtml(item.id)}" title="Abrir no VS Code">VS Code</button>`
    : '';

  const deleteBtn = deletable
    ? `<button type="button" class="btn btn-danger-ghost btn-sm" data-action="delete" data-id="${escapeHtml(item.id)}">Apagar</button>`
    : `<button type="button" class="btn btn-ghost btn-sm" disabled title="Protegida (branch base ou raiz principal)">Protegida</button>`;

  return `
    <div class="item-row ${dirtyClass}" data-id="${escapeHtml(item.id)}">
      <div class="item-main">
        <div>
          <input
            type="checkbox"
            class="item-check"
            data-action="select"
            data-id="${escapeHtml(item.id)}"
            ${checked}
            ${deletable ? '' : 'disabled'}
            aria-label="Selecionar ${escapeHtml(displayName)}"
          >
        </div>

        <div class="item-col-name">
          <div class="item-title-line">
            <span class="branch-name">${escapeHtml(displayName)}</span>
            ${statusBadgesHtml(item)}
          </div>
          <div class="item-subject" title="${escapeHtml(item.subject)}">${escapeHtml(item.subject || '(sem mensagem)')}</div>
          ${wtLine}
        </div>

        <div class="item-col-date">
          <div class="date-primary">${escapeHtml(formatRelative(item.lastActivityAt))}</div>
          <div class="date-secondary">${escapeHtml(formatDateTime(item.lastActivityAt))} · ${dateSource}</div>
        </div>

        <div class="item-col-diff">
          ${abHtml}
        </div>

        <div class="item-col-actions">
          <button type="button" class="btn btn-secondary btn-sm" data-action="details" data-id="${escapeHtml(item.id)}">
            ${expanded ? 'Ocultar' : 'Detalhes'}
          </button>
          ${explorerBtns}
          ${deleteBtn}
        </div>
      </div>
      ${expanded ? renderDetailsHtml(item) : ''}
    </div>
  `;
}

function renderDetailsHtml(item) {
  const details = state.detailsCache.get(item.id);
  if (!details) {
    return '<div class="item-details"><span class="muted">Carregando arquivos pendentes e commits…</span></div>';
  }

  const filesHtml =
    details.files.length === 0
      ? '<p class="muted" style="margin:0;font-size:12px;">Nenhuma alteração pendente no disco.</p>'
      : `<ul class="file-list">${details.files
          .map(
            (f) => `<li class="file-item">
              <span><span class="file-code kind-${escapeHtml(f.kind)}">${escapeHtml(f.code)}</span>${escapeHtml(f.path)}</span>
              <span class="muted">${f.mtimeAt ? escapeHtml(formatDateTime(f.mtimeAt)) : ''}</span>
            </li>`
          )
          .join('')}</ul>`;

  const commitsHtml =
    details.commitsAhead.length === 0
      ? `<p class="muted" style="margin:0;font-size:12px;">Nenhum commit exclusivo à frente de ${escapeHtml(state.data?.baseRef || 'base')}.</p>`
      : `<ul class="commit-list">${details.commitsAhead
          .map(
            (c) => `<li class="commit-item">
              <span><strong>${escapeHtml(c.sha)}</strong> ${escapeHtml(c.subject)}</span>
              <span class="muted">${escapeHtml(formatDateTime(c.date))}</span>
            </li>`
          )
          .join('')}</ul>`;

  const diffStatHtml = details.diffStat
    ? `<pre class="diff-stat">${escapeHtml(details.diffStat)}</pre>`
    : '';

  return `
    <div class="item-details">
      <div class="details-grid">
        <div class="details-card">
          <h3>Alterações pendentes (${details.files.length})</h3>
          ${filesHtml}
          ${diffStatHtml}
        </div>
        <div class="details-card">
          <h3>Commits fora da ${escapeHtml(state.data?.baseRef || 'base')} (${details.commitsAhead.length})</h3>
          ${commitsHtml}
        </div>
      </div>
    </div>
  `;
}

function renderItems() {
  const items = getVisibleItems();
  if (items.length === 0) {
    els.contentArea.innerHTML = '<div class="empty-state">Nenhum item encontrado com os filtros atuais.</div>';
    return;
  }

  if (state.viewMode === 'list') {
    els.contentArea.innerHTML = `<div class="list-shell">${items.map(itemRowHtml).join('')}</div>`;
    return;
  }

  // Grouped view
  const groups = new Map();
  for (const item of items) {
    const key = item.group?.key || 'other';
    if (!groups.has(key)) {
      groups.set(key, {
        key,
        label: item.group?.label || 'Outras',
        items: [],
        dirtyCount: 0,
        safeCount: 0,
        latestTs: 0,
      });
    }
    const g = groups.get(key);
    g.items.push(item);
    if (item.dirty.total > 0) g.dirtyCount++;
    if (item.safeToDelete) g.safeCount++;
    const ts = item.lastActivityAt ? new Date(item.lastActivityAt).getTime() : 0;
    if (ts > g.latestTs) g.latestTs = ts;
  }

  const orderedGroups = [...groups.values()].sort((a, b) => {
    if (a.dirtyCount !== b.dirtyCount && state.sortBy === 'dirty') return b.dirtyCount - a.dirtyCount;
    if (b.items.length !== a.items.length && a.key.startsWith('card-') && b.key.startsWith('card-')) {
      return b.latestTs - a.latestTs;
    }
    return b.latestTs - a.latestTs;
  });

  els.contentArea.innerHTML = orderedGroups
    .map((g) => {
      const collapsed = state.collapsedGroups.has(g.key) ? 'is-collapsed' : '';
      const badges = [
        `<span class="badge badge-open">${g.items.length}</span>`,
        g.dirtyCount > 0 ? `<span class="badge badge-dirty">⚠ ${g.dirtyCount} com pendências</span>` : '',
        g.safeCount > 0 ? `<span class="badge badge-safe">${g.safeCount} pronta${g.safeCount > 1 ? 's' : ''}</span>` : '',
      ].join('');

      return `
        <div class="group-box ${collapsed}" data-group="${escapeHtml(g.key)}">
          <button type="button" class="group-header" data-action="toggle-group" data-group="${escapeHtml(g.key)}">
            <span class="group-title-wrap">
              <span class="group-chevron" aria-hidden="true">▾</span>
              <span>${escapeHtml(g.label)}</span>
            </span>
            <span class="group-badges">${badges}</span>
          </button>
          <div class="group-items">
            ${g.items.map(itemRowHtml).join('')}
          </div>
        </div>
      `;
    })
    .join('');
}

/* Details lazy-load */
async function toggleDetails(item) {
  if (state.expandedIds.has(item.id)) {
    state.expandedIds.delete(item.id);
    renderItems();
    return;
  }

  state.expandedIds.add(item.id);
  renderItems();

  if (!state.detailsCache.has(item.id)) {
    try {
      const params = new URLSearchParams({ repo: state.activeRepo });
      if (item.branch) params.set('branch', item.branch);
      if (item.worktree?.path) params.set('worktreePath', item.worktree.path);
      const details = await api(`/api/details?${params.toString()}`);
      state.detailsCache.set(item.id, details);
      renderItems();
    } catch (err) {
      showToast(`Erro ao carregar detalhes: ${err.message}`, 'error');
    }
  }
}

/* Safe Delete Flow: Step 1 Local -> Step 2 Optional Origin */
function openLocalDeleteModal(items) {
  const isBatch = items.length > 1;
  const single = items[0];

  els.deleteLocalTitle.textContent = isBatch
    ? `Apagar ${items.length} itens localmente`
    : `Apagar ${single.branch || single.worktree?.shortPath}`;

  const totalDirty = items.reduce((acc, i) => acc + i.dirty.total, 0);
  const unmergedItems = items.filter((i) => !i.isIntegrated && !i.isBase && i.branch);

  const listPreview = items
    .map((i) => {
      const wtTag = i.worktree ? ` + worktree (${escapeHtml(i.worktree.shortPath)})` : '';
      const dirtyTag = i.dirty.total > 0 ? ` — ⚠ ${i.dirty.total} pendente(s)` : '';
      return `<li><code>${escapeHtml(i.branch || '(detached)')}</code>${wtTag}${dirtyTag}</li>`;
    })
    .join('');

  const optionsHtml = !isBatch
    ? `
      ${
        single.worktree
          ? `<label class="check-option">
               <input type="checkbox" id="chkRemoveWorktree" checked>
               <span>Remover pasta da worktree (<code>${escapeHtml(single.worktree.shortPath)}</code>)</span>
             </label>`
          : ''
      }
      ${
        single.branch
          ? `<label class="check-option">
               <input type="checkbox" id="chkRemoveBranch" checked>
               <span>Apagar branch local (<code>${escapeHtml(single.branch)}</code>)</span>
             </label>`
          : ''
      }
    `
    : `<ul style="margin:0;padding-left:18px;font-size:12.5px;display:flex;flex-direction:column;gap:4px;">${listPreview}</ul>`;

  const dirtyWarning =
    totalDirty > 0
      ? `<div class="callout callout-danger">
           <strong>Atenção: ${totalDirty} arquivo(s) sem commit serão perdidos permanentemente!</strong>
           <label class="check-option" style="margin-top:8px;">
             <input type="checkbox" id="chkForceDirty">
             <span>Entendo que vou perder as alterações pendentes no disco.</span>
           </label>
         </div>`
      : '';

  const unmergedWarning =
    unmergedItems.length > 0
      ? `<div class="callout callout-warn">
           <strong>${unmergedItems.length} branch(es) ainda têm commits fora da ${escapeHtml(state.data?.baseRef || 'base')}.</strong>
           <label class="check-option" style="margin-top:8px;">
             <input type="checkbox" id="chkForceUnmerged">
             <span>Confirmar exclusão forçada (<code>git branch -D</code>).</span>
           </label>
         </div>`
      : `<div class="callout callout-safe">
           Exclusão segura: sem pendências no disco e já integrada na ${escapeHtml(state.data?.baseRef || 'base')}.
         </div>`;

  els.deleteLocalBody.innerHTML = `
    ${optionsHtml}
    ${dirtyWarning}
    ${unmergedWarning}
  `;

  const syncConfirmState = () => {
    const needDirty = totalDirty > 0;
    const needUnmerged = unmergedItems.length > 0;
    const okDirty = !needDirty || Boolean(document.getElementById('chkForceDirty')?.checked);
    const okUnmerged = !needUnmerged || Boolean(document.getElementById('chkForceUnmerged')?.checked);
    const hasAction =
      isBatch ||
      Boolean(document.getElementById('chkRemoveWorktree')?.checked) ||
      Boolean(document.getElementById('chkRemoveBranch')?.checked);
    els.btnConfirmLocalDelete.disabled = !(okDirty && okUnmerged && hasAction);
  };

  els.deleteLocalBody.querySelectorAll('input[type="checkbox"]').forEach((cb) => {
    cb.addEventListener('change', syncConfirmState);
  });
  syncConfirmState();

  return new Promise((resolve) => {
    const onClose = () => {
      const choice = els.deleteLocalDialog.returnValue;
      els.deleteLocalDialog.returnValue = '';
      if (choice !== 'confirm') {
        resolve(null);
        return;
      }
      resolve({
        removeWorktree: isBatch ? true : Boolean(document.getElementById('chkRemoveWorktree')?.checked),
        removeBranch: isBatch ? true : Boolean(document.getElementById('chkRemoveBranch')?.checked),
        force: totalDirty > 0 || unmergedItems.length > 0 || items.some((i) => i.mergeStatus === 'squash-merged' || i.mergeStatus === 'cherry-merged'),
      });
    };
    els.deleteLocalDialog.addEventListener('close', onClose, { once: true });
    els.deleteLocalDialog.showModal();
  });
}

function openOriginDeleteModal(branchesOnOrigin) {
  const isMultiple = branchesOnOrigin.length > 1;
  els.deleteOriginBody.innerHTML = `
    <div class="callout callout-safe">
      A limpeza local foi concluída com sucesso.
    </div>
    <p style="margin:0;font-size:13px;">
      ${
        isMultiple
          ? 'As branches abaixo ainda existem no repositório remoto (<code>origin</code>). Marque as que deseja apagar lá também:'
          : `A branch <code>${escapeHtml(branchesOnOrigin[0])}</code> ainda existe no repositório remoto (<code>origin</code>). Deseja apagar lá também?`
      }
    </p>
    ${
      isMultiple
        ? `<div style="display:flex;flex-direction:column;gap:6px;">
             ${branchesOnOrigin
               .map(
                 (b) => `<label class="check-option">
                   <input type="checkbox" class="chk-origin-branch" value="${escapeHtml(b)}" checked>
                   <code>origin/${escapeHtml(b)}</code>
                 </label>`
               )
               .join('')}
           </div>`
        : ''
    }
  `;

  return new Promise((resolve) => {
    const onClose = () => {
      const choice = els.deleteOriginDialog.returnValue;
      els.deleteOriginDialog.returnValue = '';
      if (choice !== 'delete') {
        resolve([]);
        return;
      }
      if (!isMultiple) {
        resolve([branchesOnOrigin[0]]);
        return;
      }
      const checked = [...els.deleteOriginBody.querySelectorAll('.chk-origin-branch:checked')].map((el) => el.value);
      resolve(checked);
    };
    els.deleteOriginDialog.addEventListener('close', onClose, { once: true });
    els.deleteOriginDialog.showModal();
  });
}

async function runDeleteFlow(items) {
  const config = await openLocalDeleteModal(items);
  if (!config) return;

  const branchesToAskOrigin = [];
  const errors = [];
  let deletedCount = 0;

  for (const item of items) {
    try {
      const res = await api('/api/delete-local', {
        method: 'POST',
        body: JSON.stringify({
          repo: state.activeRepo,
          branch: item.branch,
          worktreePath: item.worktree?.path || null,
          removeWorktree: config.removeWorktree && Boolean(item.worktree),
          removeBranch: config.removeBranch && Boolean(item.branch),
          force: config.force || item.mergeStatus === 'squash-merged' || item.mergeStatus === 'cherry-merged',
        }),
      });
      deletedCount++;
      state.selectedIds.delete(item.id);
      if (config.removeBranch && res.existsOnOrigin && res.branch) {
        branchesToAskOrigin.push(res.branch);
      }
    } catch (err) {
      errors.push(`${item.branch || item.worktree?.shortPath}: ${err.message}`);
    }
  }

  await inspectActiveRepo();

  if (errors.length > 0) {
    showToast(`Falha em ${errors.length} item(ns): ${errors[0]}`, 'error');
  } else if (deletedCount > 0) {
    showToast(`${deletedCount} item(ns) apagado(s) localmente.`, 'success');
  }

  // Step 2: Ask about origin ONLY AFTER local deletion succeeded
  if (branchesToAskOrigin.length > 0) {
    const chosenRemote = await openOriginDeleteModal(branchesToAskOrigin);
    if (chosenRemote.length > 0) {
      let remoteOk = 0;
      const remoteErrs = [];
      for (const branch of chosenRemote) {
        try {
          await api('/api/delete-remote', {
            method: 'POST',
            body: JSON.stringify({ repo: state.activeRepo, branch }),
          });
          remoteOk++;
        } catch (err) {
          remoteErrs.push(`${branch}: ${err.message}`);
        }
      }
      await inspectActiveRepo();
      if (remoteErrs.length > 0) {
        showToast(`Erro ao apagar na origin: ${remoteErrs[0]}`, 'error');
      } else {
        showToast(`${remoteOk} branch(es) apagada(s) na origin.`, 'success');
      }
    }
  }
}

/* Repo Manager Modal */
function renderRepoDialogLists() {
  const savedSet = new Set(state.repos.map((r) => r.path.toLowerCase()));

  els.savedReposList.innerHTML =
    state.repos.length === 0
      ? '<p class="muted" style="margin:0;">Nenhum repositório salvo.</p>'
      : state.repos
          .map(
            (r) => `<div class="repo-entry">
              <div>
                <strong>${escapeHtml(r.name)}</strong>
                <div class="repo-entry-path">${escapeHtml(r.path)}</div>
              </div>
              <div style="display:flex;gap:6px;">
                <button type="button" class="btn btn-secondary btn-sm" data-repo-action="select" data-path="${escapeHtml(r.path)}">Abrir</button>
                <button type="button" class="btn btn-danger-ghost btn-sm" data-repo-action="remove" data-path="${escapeHtml(r.path)}">Remover</button>
              </div>
            </div>`
          )
          .join('');

  const availableDiscovered = state.discovered.filter((d) => !savedSet.has(d.path.toLowerCase()));
  els.discoveredReposList.innerHTML =
    availableDiscovered.length === 0
      ? '<p class="muted" style="margin:0;">Todos os repositórios encontrados já estão salvos.</p>'
      : availableDiscovered
          .map(
            (d) => `<div class="repo-entry">
              <div>
                <strong>${escapeHtml(d.name)}</strong>
                <div class="repo-entry-path">${escapeHtml(d.path)}</div>
              </div>
              <button type="button" class="btn btn-primary btn-sm" data-repo-action="add" data-path="${escapeHtml(d.path)}">Adicionar</button>
            </div>`
          )
          .join('');
}

/* Event Bindings */
function bindEvents() {
  els.repoSelect.addEventListener('change', async () => {
    const nextPath = els.repoSelect.value;
    if (!nextPath) return;
    await api('/api/repos/active', { method: 'POST', body: JSON.stringify({ path: nextPath }) });
    state.activeRepo = nextPath;
    state.selectedIds.clear();
    state.expandedIds.clear();
    await inspectActiveRepo();
  });

  els.btnRefresh.addEventListener('click', () => inspectActiveRepo());

  els.btnFetch.addEventListener('click', async () => {
    if (!state.activeRepo) return;
    els.btnFetch.disabled = true;
    try {
      await api('/api/fetch', { method: 'POST', body: JSON.stringify({ repo: state.activeRepo }) });
      showToast('Fetch & prune concluído.', 'success');
      await inspectActiveRepo();
    } catch (err) {
      showToast(`Erro no fetch: ${err.message}`, 'error');
    } finally {
      els.btnFetch.disabled = false;
    }
  });

  document.querySelectorAll('.kpi-card').forEach((card) => {
    card.addEventListener('click', () => {
      document.querySelectorAll('.kpi-card').forEach((c) => c.classList.remove('is-active'));
      card.classList.add('is-active');
      state.filter = card.dataset.filter;
      renderItems();
    });
  });

  document.querySelectorAll('.seg-btn').forEach((btn) => {
    btn.classList.toggle('is-active', btn.dataset.view === state.viewMode);
    btn.addEventListener('click', () => {
      document.querySelectorAll('.seg-btn').forEach((b) => b.classList.remove('is-active'));
      btn.classList.add('is-active');
      state.viewMode = btn.dataset.view;
      localStorage.setItem('gwh-view-mode', state.viewMode);
      renderItems();
    });
  });

  els.sortSelect.value = state.sortBy;
  els.sortSelect.addEventListener('change', () => {
    state.sortBy = els.sortSelect.value;
    localStorage.setItem('gwh-sort-by', state.sortBy);
    renderItems();
  });

  els.toggleShowBase.checked = state.showBase;
  els.toggleShowBase.addEventListener('change', () => {
    state.showBase = els.toggleShowBase.checked;
    localStorage.setItem('gwh-show-base', String(state.showBase));
    renderAll();
  });

  els.searchInput.addEventListener('input', () => {
    state.search = els.searchInput.value;
    renderItems();
  });

  els.btnSelectSafe.addEventListener('click', () => {
    if (!state.data) return;
    for (const item of state.data.items) {
      if (item.safeToDelete) state.selectedIds.add(item.id);
    }
    renderAll();
  });

  els.btnClearSelection.addEventListener('click', () => {
    state.selectedIds.clear();
    renderAll();
  });

  els.btnBatchDelete.addEventListener('click', () => {
    if (!state.data) return;
    const selected = state.data.items.filter((i) => state.selectedIds.has(i.id) && canDeleteItem(i));
    if (selected.length > 0) runDeleteFlow(selected);
  });

  // Delegated clicks inside contentArea
  els.contentArea.addEventListener('click', async (e) => {
    const target = e.target.closest('[data-action]');
    if (!target) return;
    const action = target.dataset.action;

    if (action === 'toggle-group') {
      const groupKey = target.dataset.group;
      if (state.collapsedGroups.has(groupKey)) state.collapsedGroups.delete(groupKey);
      else state.collapsedGroups.add(groupKey);
      renderItems();
      return;
    }

    const id = target.dataset.id;
    const item = state.data?.items.find((i) => i.id === id);
    if (!item) return;

    if (action === 'select') {
      if (target.checked) state.selectedIds.add(id);
      else state.selectedIds.delete(id);
      renderBatchBar();
      return;
    }

    if (action === 'details') {
      await toggleDetails(item);
      return;
    }

    if (action === 'open-explorer' || action === 'open-vscode') {
      if (!item.worktree?.path) return;
      try {
        await api('/api/open', {
          method: 'POST',
          body: JSON.stringify({
            path: item.worktree.path,
            tool: action === 'open-explorer' ? 'explorer' : 'vscode',
          }),
        });
      } catch (err) {
        showToast(err.message, 'error');
      }
      return;
    }

    if (action === 'delete') {
      await runDeleteFlow([item]);
    }
  });

  // Repo dialog
  els.btnManageRepos.addEventListener('click', async () => {
    await loadRepos();
    renderRepoDialogLists();
    els.repoDialog.showModal();
  });

  els.btnCloseRepoDialog.addEventListener('click', () => els.repoDialog.close());

  els.addRepoForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const p = els.newRepoPath.value.trim();
    if (!p) return;
    try {
      await api('/api/repos', { method: 'POST', body: JSON.stringify({ path: p }) });
      els.newRepoPath.value = '';
      await loadRepos();
      renderRepoDialogLists();
      await inspectActiveRepo();
      showToast('Repositório adicionado.', 'success');
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  els.repoDialog.addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-repo-action]');
    if (!btn) return;
    const action = btn.dataset.repoAction;
    const repoPath = btn.dataset.path;
    try {
      if (action === 'add') {
        await api('/api/repos', { method: 'POST', body: JSON.stringify({ path: repoPath }) });
        showToast('Repositório adicionado.', 'success');
      } else if (action === 'select') {
        await api('/api/repos/active', { method: 'POST', body: JSON.stringify({ path: repoPath }) });
        els.repoDialog.close();
      } else if (action === 'remove') {
        await api('/api/repos', { method: 'DELETE', body: JSON.stringify({ path: repoPath }) });
        showToast('Repositório removido da lista.', 'info');
      }
      await loadRepos();
      renderRepoDialogLists();
      await inspectActiveRepo();
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  // Fallback light-dismiss for browsers without dialog closedby="any"
  if (!('closedBy' in HTMLDialogElement.prototype)) {
    const outside = (e, dialog) => {
      const r = dialog.getBoundingClientRect();
      return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
    };
    for (const dialog of document.querySelectorAll('dialog[closedby="any"]')) {
      let pressedOutside = false;
      dialog.addEventListener('pointerdown', (e) => { pressedOutside = outside(e, dialog); });
      dialog.addEventListener('pointerup', (e) => { if (pressedOutside && outside(e, dialog)) dialog.close(); });
    }
  }
}

async function init() {
  setupThemeToggle();
  bindEvents();
  try {
    await loadRepos();
    await inspectActiveRepo();
  } catch (err) {
    showToast(err.message, 'error');
  }
}

init();
