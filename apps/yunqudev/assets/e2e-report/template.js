const testData = __TEST_DATA_PLACEHOLDER__;

const evidenceMap = __EVIDENCE_MAP_PLACEHOLDER__;

const statusLabels = { pass: 'PASS', fail: 'FAIL', pending: 'PENDING', blocked: 'BLOCKED' };
const autoLabels = { '已覆盖': 'pass', '手动': 'manual', '待后端': 'blocked' };

const state = {
  filters: {
    module: [],
    priority: [],
    auto: [],
    status: [],
    search: ''
  }
};

function getModules() {
  return [...new Set(testData.map(t => t.module))];
}

function getModuleCount(mod) {
  return testData.filter(t => t.module === mod).length;
}

function renderStats() {
  const total = testData.length;
  const p0 = testData.filter(t => t.priority === 'P0').length;
  const auto = testData.filter(t => t.auto === '已覆盖').length;
  const passCount = testData.filter(t => t.status === 'pass').length;
  const passRate = total > 0 ? Math.round(passCount / total * 100) : 0;

  document.getElementById('statsPanel').innerHTML = `
    <div class="hero-stat">
      <div class="hero-stat-value">${total}</div>
      <div class="hero-stat-label">总用例</div>
    </div>
    <div class="hero-stat">
      <div class="hero-stat-value">${p0}</div>
      <div class="hero-stat-label">P0 核心用例</div>
    </div>
    <div class="hero-stat">
      <div class="hero-stat-value success">${auto}</div>
      <div class="hero-stat-label">已自动化</div>
    </div>
    <div class="hero-stat">
      <div class="hero-stat-value primary">${passRate}%</div>
      <div class="hero-stat-label">通过率 (${passCount}/${total})</div>
    </div>
  `;

  document.getElementById('totalCount').textContent = total;
  document.getElementById('p0Count').textContent = p0;
  document.getElementById('p1Count').textContent = testData.filter(t => t.priority === 'P1').length;
  document.getElementById('p2Count').textContent = testData.filter(t => t.priority === 'P2').length;
}

function renderSidebar() {
  const root = buildSidebarTree(testData);
  document.getElementById('sidebarModules').innerHTML = renderSidebarTree(root, 0);
}

/** 构建侧边栏树（使用 groupIds 保证唯一性）。 */
function buildSidebarTree(data) {
  const root = new Map();
  for (const t of data) {
    const path = (t.groupPath && t.groupPath.length > 0) ? t.groupPath
      : (t.tags && t.tags.length > 0) ? t.tags
      : [t.module || '未分组'];
    const ids = (t.groupIds && t.groupIds.length > 0) ? t.groupIds : path.map((_, i) => 'noid-' + i);
    let node = root;
    for (let i = 0; i < path.length; i++) {
      const gid = ids[i] || path[i];
      if (!node.has(gid)) node.set(gid, { name: path[i], id: gid, count: 0, children: new Map() });
      node.get(gid).count++;
      node = node.get(gid).children;
    }
  }
  return root;
}

/** 递归渲染侧边栏树（可展开/收起）。 */
function renderSidebarTree(tree, depth) {
  let html = '';
  for (const node of tree.values()) {
    const hasChildren = node.children.size > 0;
    const uid = 'sb-' + node.id;

    if (hasChildren) {
      html += `
        <div class="sidebar-tree-node">
          <div class="sidebar-item sidebar-tree-toggle" onclick="toggleSidebarNode('${uid}')">
            <span class="sidebar-tree-chevron" id="${uid}-chevron">▶</span>
            <span title="${escapeHtml(node.name)}">${escapeHtml(node.name)}</span>
            <span class="sidebar-count">${node.count}</span>
          </div>
          <div class="sidebar-tree-children" id="${uid}" style="display:none">
            ${renderSidebarTree(node.children, depth + 1)}
          </div>
        </div>`;
    } else {
      html += `
        <div class="sidebar-item" onclick="filterByGroupId('${node.id}')">
          <span class="sidebar-tree-leaf"></span>
          <span title="${escapeHtml(node.name)}">${escapeHtml(node.name)}</span>
          <span class="sidebar-count">${node.count}</span>
        </div>`;
    }
  }
  return html;
}

/** 展开/收起侧边栏节点。 */
function toggleSidebarNode(id) {
  const el = document.getElementById(id);
  const chevron = document.getElementById(id + '-chevron');
  if (!el) return;
  const isHidden = el.style.display === 'none';
  el.style.display = isHidden ? '' : 'none';
  if (chevron) chevron.textContent = isHidden ? '▼' : '▶';
}

function renderModuleFilters() {
  const modules = getModules();
  document.getElementById('moduleFilters').innerHTML = modules.map(mod =>
    `<button class="pill" data-filter-type="module" data-filter-value="${mod}" onclick="togglePill(this)">${mod}</button>`
  ).join('');
}

function togglePill(el) {
  const type = el.dataset.filterType;
  const value = el.dataset.filterValue;
  el.classList.toggle('active');
  if (el.classList.contains('active')) {
    if (!state.filters[type].includes(value)) state.filters[type].push(value);
  } else {
    state.filters[type] = state.filters[type].filter(v => v !== value);
  }
  applyFilters();
}

function filterByModule(mod) {
  // mod 可以是名称或 id，同时匹配 tags / groupPath / groupIds
  state.filters.module = [mod];
  state.filters.priority = [];
  state.filters.auto = [];
  state.filters.status = [];
  document.querySelectorAll('.pill').forEach(p => {
    p.classList.toggle('active', p.dataset.filterType === 'module' && p.dataset.filterValue === mod);
  });
  applyFilters();
  scrollToMain();
}

function filterByGroupId(gid) {
  state.filters.module = [gid];
  state.filters.priority = [];
  state.filters.auto = [];
  state.filters.status = [];
  document.querySelectorAll('.pill').forEach(p => {
    p.classList.toggle('active', p.dataset.filterType === 'module' && p.dataset.filterValue === gid);
  });
  applyFilters();
  scrollToMain();
}

function filterByPriority(p) {
  state.filters.priority = [p];
  state.filters.module = [];
  state.filters.auto = [];
  state.filters.status = [];
  document.querySelectorAll('.pill').forEach(pill => {
    pill.classList.toggle('active', pill.dataset.filterType === 'priority' && pill.dataset.filterValue === p);
  });
  applyFilters();
  scrollToMain();
}

function scrollToMain() {
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function getFilteredData() {
  return testData.filter(t => {
    if (state.filters.module.length > 0) {
      const tags = (t.tags || []).concat([t.module || '']);
      const gids = t.groupIds || [];
      const hit = state.filters.module.some(m => tags.includes(m) || gids.includes(m));
      if (!hit) return false;
    }
    if (state.filters.priority.length > 0 && !state.filters.priority.includes(t.priority)) return false;
    if (state.filters.auto.length > 0 && !state.filters.auto.includes(t.auto)) return false;
    if (state.filters.status.length > 0 && !state.filters.status.includes(t.status)) return false;
    if (state.filters.search) {
      const s = state.filters.search.toLowerCase();
      const haystack = (t.id + ' ' + t.title + ' ' + (t.tags || []).join(' ') + ' ' + t.given + ' ' + t.then).toLowerCase();
      if (!haystack.includes(s)) return false;
    }
    return true;
  });
}

function renderAvatar(assignee) {
  if (assignee === '-' || !assignee) {
    return '<div class="avatar unassigned">?</div>';
  }
  return `<div class="avatar wells" title="${assignee}">${assignee}</div>`;
}

function renderCard(tc) {
  const whenItems = Array.isArray(tc.when) ? tc.when : [tc.when];
  const autoClass = autoLabels[tc.auto] || 'manual';
  const dataHtml = tc.data ? `<div class="test-data"><span class="test-data-label">DATA</span>${escapeHtml(tc.data)}</div>` : '';
  const bugHtml = tc.bug ? `<span class="bug-tag" title="${escapeHtml(tc.bug)}">⚠ ${escapeHtml(tc.bug.length > 30 ? tc.bug.slice(0, 30) + '…' : tc.bug)}</span>` : '';
  const tagsHtml = (tc.tags || []).map(t => `<span class="tag" onclick="searchTag('${t}')">@${t}</span>`).join('');

  // severity badge
  const severityColors = { critical: '#e5484d', high: '#f5a623', medium: '#f5a623', low: 'var(--ink-subtle)' };
  const severityHtml = tc.severity ? `<span class="severity-badge severity-${tc.severity}" style="border-color:${severityColors[tc.severity] || 'var(--ink-subtle)'};color:${severityColors[tc.severity] || 'var(--ink-subtle)'}">${tc.severity}</span>` : '';

  // category badge
  const categoryHtml = tc.category ? `<span class="category-badge">${tc.category}</span>` : '';

  const evidence = evidenceMap[tc.id];
  let evidenceHtml = '';
  if (evidence && evidence.length > 0) {
    const videoEvidence = evidence.filter(e => e.type === 'video');
    const imageEvidence = evidence.filter(e => !e.type || e.type === 'image');
    let videoHtml = '';
    let imageHtml = '';

    if (videoEvidence.length > 0) {
      videoHtml = videoEvidence.map(e => `
        <div class="card-evidence-video">
          <video controls preload="auto" src="${e.file}"></video>
          <span class="card-evidence-caption">${e.label}</span>
        </div>
      `).join('');
    }

    if (imageEvidence.length > 0) {
      imageHtml = imageEvidence.map((e, i) => `
        <div class="card-evidence-item" onclick="event.stopPropagation();openLightbox('${e.file}')">
          <img src="${e.file}" alt="${e.label}" loading="lazy" />
          <span class="card-evidence-caption">${i + 1}. ${e.label}</span>
        </div>
      `).join('');
    }

    evidenceHtml = `
      <div class="card-evidence">
        ${videoHtml ? '<div class="card-evidence-videos">' + videoHtml + '</div>' : ''}
        ${imageHtml ? '<div class="card-evidence-grid">' + imageHtml + '</div>' : ''}
      </div>
    `;
  }

  // repro steps block
  const reproHtml = (tc.reproSteps && tc.reproSteps.length > 0) ? `
    <div class="repro-block">
      <div class="repro-header">REPRO STEPS</div>
      <ol class="repro-list">
        ${tc.reproSteps.map((s, i) => `<li value="${i + 1}">${escapeHtml(s)}</li>`).join('')}
      </ol>
    </div>
  ` : '';

  return `
    <div class="test-card" data-priority="${tc.priority}" data-module="${tc.module}" data-status="${tc.status}" data-auto="${tc.auto}">
      <div class="test-card-header" onclick="this.parentElement.classList.toggle('expanded')">
        <div class="test-card-left">
          <span class="test-card-id" onclick="event.stopPropagation();copyId('${tc.id}', event)" title="点击复制">${tc.id}</span>
          <span class="test-card-priority">${tc.priority}</span>
          ${severityHtml}
          ${categoryHtml}
          <span class="test-card-title">${escapeHtml(tc.title)}</span>
          ${evidence ? '<span class="has-evidence-badge"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="2" ry="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21"/></svg></span>' : ''}
        </div>
        <div class="test-card-right">
          ${bugHtml}
          <span class="auto-badge ${autoClass}">${tc.auto}</span>
          <span class="status-dot ${tc.status}"></span>
          <span class="status-label ${tc.status}">${statusLabels[tc.status]}</span>
          ${renderAvatar(tc.assignee)}
        </div>
      </div>
      <div class="test-card-body">
        <div class="gwt-block">
          <div class="gwt-row">
            <span class="gwt-label given">GIVEN</span>
            <span class="gwt-text">${escapeHtml(tc.given)}</span>
          </div>
          <div class="gwt-row">
            <span class="gwt-label when">WHEN</span>
            <ul class="gwt-list">
              ${whenItems.map(w => `<li>${escapeHtml(w)}</li>`).join('')}
            </ul>
          </div>
          <div class="gwt-row">
            <span class="gwt-label then">THEN</span>
            <span class="gwt-text">${escapeHtml(tc.then)}</span>
          </div>
        </div>
        ${reproHtml}
        ${dataHtml}
        ${evidenceHtml}
        <div class="test-card-footer">
          <div class="tag-list">${tagsHtml}</div>
          <div class="footer-right">
            <span style="font-size:12px;color:var(--ink-tertiary)">${tc.module}</span>
            ${renderAvatar(tc.assignee)}
          </div>
        </div>
      </div>
    </div>
  `;
}

function searchTag(tag) {
  document.getElementById('searchInput').value = '@' + tag;
  state.filters.search = '@' + tag;
  applyFilters();
}

function escapeHtml(str) {
  if (!str) return '';
  return str.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
}

function copyId(id, ev) {
  var el = ev ? ev.target : null;
  navigator.clipboard.writeText(id).then(() => {
    if (el) {
      var rect = el.getBoundingClientRect();
      var existing = document.getElementById('toast');
      if (existing) existing.remove();
      var t = document.createElement('div');
      t.id = 'toast';
      t.innerHTML = id + ' 已复制 <span style="color:var(--semantic-success);margin-left:4px;">✓</span>';
      t.style.cssText = 'position:fixed;left:' + (rect.left + rect.width / 2) + 'px;top:' + (rect.top - 40) + 'px;transform:translateX(-50%);background:var(--surface-2);color:var(--ink-muted);font-family:var(--font-sans);font-size:12px;font-weight:500;line-height:1.4;letter-spacing:0;padding:4px 12px;border-radius:9999px;border:1px solid var(--hairline);opacity:0;transition:opacity 200ms ease;z-index:9999;pointer-events:none;white-space:nowrap;';
      document.body.appendChild(t);
      requestAnimationFrame(function() { t.style.opacity = '1'; });
      setTimeout(function() {
        t.style.opacity = '0';
        setTimeout(function() { t.remove(); }, 200);
      }, 1500);
    }
  });
}

function applyFilters() {
  state.filters.search = document.getElementById('searchInput').value;
  const filtered = getFilteredData();
  const container = document.getElementById('testContainer');
  const empty = document.getElementById('emptyState');
  const countEl = document.getElementById('resultCount');
  if (countEl) {
    countEl.textContent = filtered.length === testData.length
      ? '共 ' + filtered.length + ' 条'
      : filtered.length + ' / ' + testData.length + ' 条';
  }

  if (filtered.length === 0) {
    container.innerHTML = '';
    empty.style.display = 'block';
    return;
  }
  empty.style.display = 'none';

  // 构建路径（优先用 groupPath + groupIds）
  const casesWithPath = filtered.map(t => {
    const path = (t.groupPath && t.groupPath.length > 0) ? t.groupPath
      : (t.tags && t.tags.length > 0) ? t.tags
      : [t.module || '未分组'];
    const ids = (t.groupIds && t.groupIds.length > 0) ? t.groupIds : path.map((_, i) => 'noid-' + i);
    return { ...t, _path: path, _ids: ids };
  });

  // 构建树
  const tree = buildGroupTree(casesWithPath);
  container.innerHTML = renderGroupTree(tree, 0);
}

/** 树节点（用 id 保证唯一性）。 */
function buildGroupTree(cases) {
  const root = { name: '', id: 'root', children: new Map(), cases: [] };
  for (const tc of cases) {
    const path = tc._path;
    const ids = tc._ids;
    let node = root;
    for (let i = 0; i < path.length; i++) {
      const gid = ids[i] || path[i];
      if (!node.children.has(gid)) {
        node.children.set(gid, { name: path[i], id: gid, children: new Map(), cases: [] });
      }
      node = node.children.get(gid);
    }
    node.cases.push(tc);
  }
  return root;
}

/** 递归渲染分组树。 */
function renderGroupTree(node, depth) {
  let html = '';
  for (const child of node.children.values()) {
    html += renderGroupNode(child, depth);
  }
  // 顶级无分组的用例
  if (depth === 0 && node.cases.length > 0) {
    html += renderCasesFlat(node.cases);
  }
  return html;
}

/** 渲染单个分组节点（含子节点递归）。 */
function renderGroupNode(node, depth) {
  const allCases = collectAllCases(node);
  const passN = allCases.filter(t => t.status === 'pass').length;
  const totalN = allCases.length;

  // 有直接用例，或者到达叶子节点
  const hasDirectCases = node.cases.length > 0;
  const hasChildren = node.children.size > 0;

  let header;
  if (depth === 0) {
    // 顶级分组：大标题
    header = `
      <div class="module-section" id="mod-${node.id}">
        <div class="module-header" onclick="this.parentElement.classList.toggle('collapsed')">
          <span class="module-chevron">
            <svg width="12" height="12" viewBox="0 0 12 12" fill="none">
              <path d="M3 4.5L6 7.5L9 4.5" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>
            </svg>
          </span>
          <span class="module-title">${escapeHtml(node.name)}</span>
          <span class="module-count">${totalN} 条用例</span>
          <span class="module-badge">${passN}/${totalN} 通过</span>
        </div>
      `;
  } else {
    // 子分组：小标题
    header = `
      <div class="subgroup-section" id="mod-${node.id}">
        <div class="subgroup-header" onclick="this.parentElement.classList.toggle('collapsed')">
          <span class="subgroup-chevron">
            <svg width="10" height="10" viewBox="0 0 12 12" fill="none">
              <path d="M3 4.5L6 7.5L9 4.5" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>
            </svg>
          </span>
          <span class="subgroup-title">${escapeHtml(node.name)}</span>
          <span class="subgroup-count">${totalN}</span>
          <span class="subgroup-badge">${passN}/${totalN}</span>
        </div>
      `;
  }

  let body = `<div class="${depth === 0 ? 'module-content' : 'subgroup-content'}">`;

  // 直接用例
  if (hasDirectCases) {
    body += node.cases.map(renderCard).join('');
  }

  // 递归子分组
  if (hasChildren) {
    for (const child of node.children.values()) {
      body += renderGroupNode(child, depth + 1);
    }
  }

  body += '</div>';
  return header + body + '</div>';
}

/** 渲染无分组的用例（平铺）。 */
function renderCasesFlat(cases) {
  const passN = cases.filter(t => t.status === 'pass').length;
  return `
    <div class="module-section">
      <div class="module-header" onclick="this.parentElement.classList.toggle('collapsed')">
        <span class="module-chevron">
          <svg width="12" height="12" viewBox="0 0 12 12" fill="none">
            <path d="M3 4.5L6 7.5L9 4.5" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>
          </svg>
        </span>
        <span class="module-title">未分组</span>
        <span class="module-count">${cases.length} 条用例</span>
        <span class="module-badge">${passN}/${cases.length} 通过</span>
      </div>
      <div class="module-content">
        ${cases.map(renderCard).join('')}
      </div>
    </div>
  `;
}

/** 收集节点下所有用例（含子节点）。 */
function collectAllCases(node) {
  const all = [...node.cases];
  for (const child of node.children.values()) {
    all.push(...collectAllCases(child));
  }
  return all;
}

function escapeForId(str) {
  return String(str).replace(/[^a-zA-Z0-9\u4e00-\u9fa5]/g, '_');
}

function openLightbox(src) {
  let lb = document.getElementById('lightbox');
  if (!lb) {
    lb = document.createElement('div');
    lb.id = 'lightbox';
    lb.className = 'lightbox';
    lb.onclick = () => lb.classList.remove('open');
    document.body.appendChild(lb);
  }
  lb.innerHTML = `<img src="${src}" />`;
  lb.classList.add('open');
}

function initTheme() {
  const isDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
  document.documentElement.setAttribute('data-theme', isDark ? 'dark' : 'light');
  updateThemeIcon(isDark ? 'dark' : 'light');
}

function toggleTheme() {
  const html = document.documentElement;
  const current = html.getAttribute('data-theme') || 'dark';
  const next = current === 'dark' ? 'light' : 'dark';
  html.setAttribute('data-theme', next);
  updateThemeIcon(next);
}

function updateThemeIcon(theme) {
  const icon = document.getElementById('themeIcon');
  if (!icon) return;
  if (theme === 'light') {
    icon.innerHTML = '<path d="M8 1.5a.75.75 0 01.75.75v1a.75.75 0 01-1.5 0v-1A.75.75 0 018 1.5zM8 12a4 4 0 100-8 4 4 0 000 8zm0 1.5a.75.75 0 01.75.75v1a.75.75 0 01-1.5 0v-1A.75.75 0 018 13.5zM3.5 6a.75.75 0 01-.75-.75v-1a.75.75 0 011.5 0v1A.75.75 0 013.5 6zm9.01 6.44a.75.75 0 01-1.06 1.06l-.71-.71a.75.75 0 011.06-1.06l.71.71zM4.25 11.73a.75.75 0 010 1.06l-.71.71a.75.75 0 11-1.06-1.06l.71-.71a.75.75 0 011.06 0zM2.5 8a.75.75 0 01-.75.75h-1a.75.75 0 010-1.5h1A.75.75 0 012.5 8z"/>';
  } else {
    icon.innerHTML = '<path d="M12.3 4.7a.75.75 0 00-.9 1.2 4.5 4.5 0 01-5.4 7.2.75.75 0 00-.9 1.2 6 6 0 007.2-9.6zM8 0a.75.75 0 01.75.75v1.5a.75.75 0 01-1.5 0V.75A.75.75 0 018 0zm0 13a.75.75 0 01.75.75v1.5a.75.75 0 01-1.5 0v-1.5A.75.75 0 018 13zM2.5 5.5a.75.75 0 01-.75.75H.75a.75.75 0 010-1.5h1a.75.75 0 01.75.75zm13 0a.75.75 0 01-.75.75h-1a.75.75 0 010-1.5h1a.75.75 0 01.75.75zM4.5 2.5a.75.75 0 01-1.06 1.06l-.5-.5a.75.75 0 011.06-1.06l.5.5zm8.06 9.06a.75.75 0 011.06 1.06l-.5.5a.75.75 0 01-1.06-1.06l.5-.5zM4.5 11.5l-.5.5a.75.75 0 01-1.06-1.06l.5-.5a.75.75 0 011.06 1.06zm8.06-9l-.5.5a.75.75 0 01-1.06-1.06l.5-.5a.75.75 0 011.06 1.06z"/>';
  }
}

window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', (e) => {
  initTheme();
});

document.addEventListener('DOMContentLoaded', () => {
  initTheme();
  document.getElementById('navDate').textContent = new Date().toLocaleDateString('zh-CN', { year:'numeric', month:'short', day:'numeric' });
  renderStats();
  renderSidebar();
  renderModuleFilters();
  applyFilters();
});
