// Left Sidebar Polish, Empty-Project Folding & Universal Conversation Mover for AGY Claude Style.
// Enhances left sidebar hierarchy with zero forced synchronous layout reads:
// - Tags project groups, header wrappers, and expanded conversation tree containers
//   for tree guide lines and active parent-folder accent linkage.
// - Detects active conversation rows (selected attribute or URL cascadeId) and
//   active top navigation items.
// - Hides "No conversations yet" / "还没有对话" placeholders by default when
//   sidebarFoldEmpty is enabled, while letting users click an empty project to
//   peek/collapse on demand and automatically clearing fold state once a chat exists.
// - Allows moving ANY conversation (workspace, general/no-workspace, or branched/forked)
//   freely between workspaces and the native non-workspace list via a floating picker menu
//   without mutating host databases or breaking React DOM reconciliation.
// Registers on globalThis.__agCsFeatures.sidebarPolish.
(function (root, factory) {
  const feature = factory();
  if (typeof module === 'object' && module.exports) module.exports = feature;
  else {
    root.__agCsFeatures = root.__agCsFeatures || {};
    root.__agCsFeatures.sidebarPolish = feature;
  }
})(typeof globalThis !== 'undefined' ? globalThis : window, function () {
  const EMPTY_PLACEHOLDER_TEXTS = new Set([
    'no conversations yet',
    '还没有对话',
    '尚無對話',
    '仲未有對話',
    '会話はまだありません',
  ]);

  const SB_ATTRS = [
    'data-ag-cs-sb-group',
    'data-ag-cs-sb-header',
    'data-ag-cs-sb-children',
    'data-ag-cs-sb-empty',
    'data-ag-cs-sb-empty-row',
    'data-ag-cs-sb-empty-body',
    'data-ag-cs-sb-folded',
    'data-ag-cs-sb-has-convos',
    'data-ag-cs-sb-has-active',
    'data-ag-cs-sb-active',
    'data-ag-cs-sb-peek',
    'data-ag-cs-sb-nav-active',
    'data-ag-cs-sb-detached',
  ];

  const GENERAL_TARGET = '__general__';
  const DETACHED_STORAGE_KEY = 'agCsDetachedConvos.v1';
  const OVERRIDES_STORAGE_KEY = 'agCsConvoOverrides.v1';
  const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const UUID_IN_TEXT_RE = /([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i;

  function looksLikeCascadeId(val) {
    return typeof val === 'string' && UUID_RE.test(val.trim());
  }

  function parseCascadeIdFromHref(href) {
    const p = String(href || '').trim();
    if (!p) return '';
    // Match forked/branched conversations first so we extract the branch's OWN id (not parent)
    const mFork = p.match(/\/forked\/[^/?#]+\/([^/?#]+)/);
    if (mFork && mFork[1]) return decodeURIComponent(mFork[1]);
    const mConvo = p.match(/\/(?:c|battle)\/([^/?#]+)/);
    if (mConvo && mConvo[1]) return decodeURIComponent(mConvo[1]);
    return '';
  }

  function extractUuidFromValue(val, depth = 0) {
    if (!val || depth > 2) return '';
    if (typeof val === 'string') {
      const trimmed = val.trim();
      if (UUID_RE.test(trimmed)) return trimmed;
      const fromPath = parseCascadeIdFromHref(trimmed);
      if (looksLikeCascadeId(fromPath)) return fromPath;
      if (trimmed.length <= 180) {
        const m = trimmed.match(UUID_IN_TEXT_RE);
        if (m) return m[1];
      }
      return '';
    }
    if (typeof val !== 'object') return '';
    if (val.$$typeof || val.nodeType || typeof val.getState === 'function') return '';
    if (Array.isArray(val)) return '';
    const priorityKeys = [
      'cascadeId',
      'conversationId',
      'trajectoryId',
      'branchId',
      'forkId',
      'id',
      'to',
      'href',
      'params',
      'conversation',
      'item',
      'summary',
      'trajectory',
      'chat',
      'session',
      'entry',
      'data',
      'node',
      'row',
    ];
    for (const k of priorityKeys) {
      if (Object.prototype.hasOwnProperty.call(val, k)) {
        const hit = extractUuidFromValue(val[k], depth + 1);
        if (hit) return hit;
      }
    }
    if (depth === 0) {
      let scanned = 0;
      for (const k of Object.keys(val)) {
        if (k === 'children' || k === 'style' || k === 'className' || k.startsWith('on')) continue;
        if (scanned++ > 24) break;
        const v = val[k];
        if (typeof v === 'string') {
          const hit = extractUuidFromValue(v, depth + 1);
          if (hit) return hit;
        }
      }
    }
    return '';
  }

  function normalizeText(raw) {
    return String(raw || '').trim().replace(/\s+/g, ' ').toLowerCase();
  }

  function isEmptyPlaceholderText(raw) {
    return EMPTY_PLACEHOLDER_TEXTS.has(normalizeText(raw));
  }

  function safeMatches(el, selector) {
    if (!el || typeof el.matches !== 'function') return false;
    try {
      return el.matches(selector);
    } catch {
      return false;
    }
  }

  function safeClosest(el, selector) {
    if (!el || typeof el.closest !== 'function') return null;
    try {
      return el.closest(selector);
    } catch {
      return null;
    }
  }

  function parseActiveCascadeId(pathname) {
    const p = String(pathname || '');
    const mFork = p.match(/^\/forked\/[^/?#]+\/([^/?#]+)/);
    if (mFork) return decodeURIComponent(mFork[1]);
    const mConvo = p.match(/^\/c\/([^/?#]+)/);
    if (mConvo) return decodeURIComponent(mConvo[1]);
    const mBattle = p.match(/^\/battle\/([^/?#]+)/);
    if (mBattle) return decodeURIComponent(mBattle[1]);
    return '';
  }

  function extractRowHref(row) {
    if (!row) return '';
    const anchor = safeMatches(row, 'a[href]') ? row : row.querySelector?.('a[href]');
    const href = String(anchor?.getAttribute?.('href') || '').trim();
    return href;
  }

  function extractRowTitle(row) {
    if (!row) return '';
    const attrTitle = String(row.getAttribute?.('title') || '').trim();
    if (attrTitle && attrTitle.length <= 160) return attrTitle;
    try {
      const cloneText = String(row.textContent || '')
        .replace(/\s+/g, ' ')
        .trim();
      if (cloneText) {
        const cleaned = cloneText.replace(/\s+(?:\d+[smhdw]|just now|刚刚|刚才)$/i, '').trim();
        return (cleaned || cloneText).slice(0, 96);
      }
    } catch {}
    return '';
  }

  function extractRowCascadeId(row, titleToIdMap = null) {
    if (!row) return '';
    const parentRow = safeClosest(row, '.agy-sidebar-row');
    const direct =
      row.getAttribute?.('data-cascade-id') ||
      row.getAttribute?.('data-conversation-id') ||
      parentRow?.getAttribute?.('data-cascade-id') ||
      parentRow?.getAttribute?.('data-conversation-id') ||
      '';
    if (direct) return String(direct).trim();

    const href = extractRowHref(row);
    const fromHref = parseCascadeIdFromHref(href);
    if (fromHref) return fromHref;

    const probeEls = [row, row.firstElementChild, parentRow, row.parentElement].filter(Boolean);
    const seenEls = new Set();
    for (const el of probeEls) {
      if (seenEls.has(el)) continue;
      seenEls.add(el);
      try {
        const fKey = Object.keys(el).find((k) => k.startsWith('__reactFiber$'));
        let f = fKey ? el[fKey] : null;
        for (let hops = 0; f && hops < 24; hops += 1) {
          if (typeof f.key === 'string') {
            const keyHit = extractUuidFromValue(f.key, 0);
            if (keyHit) return keyHit;
          }
          const p = f.memoizedProps || f.pendingProps;
          if (p && typeof p === 'object') {
            const hit = extractUuidFromValue(p, 0);
            if (hit) return hit;
          }
          f = f.return;
        }
      } catch {}
    }

    if (titleToIdMap && titleToIdMap.size > 0) {
      const title = normalizeText(extractRowTitle(row));
      if (title && titleToIdMap.has(title)) {
        return titleToIdMap.get(title) || '';
      }
    }
    return '';
  }

  function buildUniqueTitleMapFromStore(store) {
    const map = new Map();
    const dupes = new Set();
    if (!store || typeof store.getState !== 'function') return map;
    try {
      const st = store.getState() || {};
      const all = {
        ...(st.cascadeTrajectorySummaries || {}),
        ...(st.trajectorySummaries?.summaries || {}),
      };
      for (const [id, rawEntry] of Object.entries(all)) {
        if (!looksLikeCascadeId(id) || !rawEntry) continue;
        const s = rawEntry?.summary && typeof rawEntry.summary === 'object' ? rawEntry.summary : rawEntry;
        const norm = normalizeText(s?.summary || s?.title || '');
        if (!norm) continue;
        if (dupes.has(norm)) continue;
        if (map.has(norm)) {
          map.delete(norm);
          dupes.add(norm);
        } else {
          map.set(norm, id);
        }
      }
    } catch {}
    return map;
  }

  function findSidebarFiberContext() {
    if (typeof document === 'undefined') return { store: null, router: null };
    const anchors = [
      document.querySelector?.('[data-testid="conversation-list-sidebar"]'),
      document.querySelector?.('[data-testid="sidebar-navigation-items"]'),
      document.querySelector?.('[data-testid="agent-input-box"]'),
      document.querySelector?.('[data-testid="conversation-view"]'),
    ].filter(Boolean);
    let store = null;
    let router = null;
    for (const el of anchors) {
      try {
        const fKey = Object.keys(el).find((k) => k.startsWith('__reactFiber$'));
        let cur = fKey ? el[fKey] : null;
        for (let hops = 0; cur && hops < 240; hops += 1) {
          const v = cur.memoizedProps?.value;
          if (v && typeof v === 'object') {
            if (!store && v.store && typeof v.store.getState === 'function') store = v.store;
            if (!router && typeof v.navigate === 'function' && v.routesByPath) router = v;
            if (store && router) return { store, router };
          }
          cur = cur.return;
        }
      } catch {}
    }
    return { store, router };
  }

  function readSummaryTitleFromStore(store, cid) {
    if (!store || !cid) return '';
    try {
      const st = store.getState?.() || {};
      const entry =
        st.trajectorySummaries?.summaries?.[cid] ||
        st.cascadeTrajectorySummaries?.[cid] ||
        null;
      const s = entry?.summary && typeof entry.summary === 'object' ? entry.summary : entry;
      const txt = String(s?.summary || s?.title || '').trim();
      return txt.slice(0, 96);
    } catch {
      return '';
    }
  }

  function navigateToMovedConversation(cid, hiddenRowEl, savedHref, router) {
    const id = String(cid || '').trim();
    if (!id) return false;
    // Prefer clicking hidden native row first for branched/forked chats so native route params are preserved
    if (hiddenRowEl && typeof hiddenRowEl.click === 'function') {
      try {
        hiddenRowEl.click();
        return true;
      } catch {}
    }
    const href = String(savedHref || '').trim();
    if (router && typeof router.navigate === 'function') {
      try {
        if (href && href.startsWith('/forked/')) {
          router.navigate({ to: href });
          return true;
        }
        router.navigate({
          to: '/c/$cascadeId',
          params: { cascadeId: id },
          search: (prev) => prev,
        });
        return true;
      } catch {}
    }
    try {
      if (typeof window !== 'undefined' && window.history && typeof window.history.pushState === 'function') {
        const nextUrl = href && href.startsWith('/') ? href : `/c/${encodeURIComponent(id)}${window.location?.search || ''}`;
        window.history.pushState({}, '', nextUrl);
        window.dispatchEvent(new PopStateEvent('popstate'));
        return true;
      }
    } catch {}
    return false;
  }

  function findEmptyRowElement(rootEl) {
    if (!rootEl) return null;
    if (
      !rootEl.querySelector?.('button[data-testid="project-header"], [data-testid="conversation-row-sidebar"]') &&
      isEmptyPlaceholderText(rootEl.textContent)
    ) {
      let cur = rootEl;
      while (cur && cur.children && cur.children.length === 1) {
        const only = cur.children[0];
        if (!only || !isEmptyPlaceholderText(only.textContent)) break;
        cur = only;
      }
      return cur;
    }
    const all = rootEl.querySelectorAll ? Array.from(rootEl.querySelectorAll('*')) : [];
    for (const node of all) {
      if (!node || !isEmptyPlaceholderText(node.textContent)) continue;
      if (node.querySelector?.('button, a, input, [data-testid="conversation-row-sidebar"], [data-testid="project-header"]')) {
        continue;
      }
      const childWithSameText = Array.from(node.children || []).find((ch) => isEmptyPlaceholderText(ch.textContent));
      if (!childWithSameText) return node;
    }
    return null;
  }

  function isRowActive(row, activeCid) {
    if (!row) return false;
    if (
      row.getAttribute('data-selected') === 'true' ||
      row.getAttribute('aria-selected') === 'true' ||
      row.getAttribute('aria-current') === 'page' ||
      row.getAttribute('aria-current') === 'true'
    ) {
      return true;
    }
    const parentRow = safeClosest(row, '.agy-sidebar-row');
    if (
      parentRow &&
      (parentRow.getAttribute('data-selected') === 'true' ||
        parentRow.getAttribute('aria-selected') === 'true' ||
        parentRow.getAttribute('aria-current') === 'page')
    ) {
      return true;
    }
    if (row.querySelector?.('[data-selected="true"], [aria-selected="true"], [aria-current="page"]')) {
      return true;
    }
    if (activeCid) {
      const rowCid =
        row.getAttribute('data-cascade-id') ||
        row.getAttribute('data-conversation-id') ||
        parentRow?.getAttribute?.('data-cascade-id') ||
        '';
      if (rowCid && rowCid === activeCid) return true;
      const href = extractRowHref(row);
      if (href && (parseCascadeIdFromHref(href) === activeCid || href.includes(`/${activeCid}`))) {
        return true;
      }
    }
    return false;
  }

  function isHeaderBoundaryNode(el) {
    if (!el) return true;
    if (
      safeMatches(
        el,
        'button[data-testid="project-header"], [data-testid="section-header"], [data-testid="sidebar-navigation-items"], .ag-cs-ext-sidebar-sec'
      )
    ) {
      return true;
    }
    return Boolean(el.querySelector?.('button[data-testid="project-header"], [data-testid="section-header"]'));
  }

  function resolveProjectStructure(headerBtn) {
    let cand = headerBtn;
    let depth = 0;
    while (depth < 5 && cand.parentElement) {
      const p = cand.parentElement;
      if (
        p.tagName === 'BODY' ||
        p.tagName === 'HTML' ||
        safeMatches(
          p,
          '[data-testid="conversation-list-sidebar"], [data-testid="sidebar-split"], [data-testid="sidebar-navigation-items"]'
        )
      ) {
        break;
      }
      const headersInParent = p.querySelectorAll ? p.querySelectorAll('button[data-testid="project-header"]').length : 0;
      if (headersInParent > 1) break;
      if (p.querySelector?.('[data-testid="section-header"], [data-testid="sidebar-navigation-items"]')) break;
      cand = p;
      depth++;
    }

    const nextSib = cand.nextElementSibling;
    const flatFollowingSibling =
      nextSib &&
      !isHeaderBoundaryNode(nextSib) &&
      (safeMatches(nextSib, '[data-testid="conversation-row-sidebar"]') ||
        Boolean(nextSib.querySelector?.('[data-testid="conversation-row-sidebar"]')) ||
        Boolean(findEmptyRowElement(nextSib)));

    if (cand !== headerBtn && !flatFollowingSibling) {
      const directChildren = Array.from(cand.children || []);
      const headerSlot = directChildren.find((ch) => ch === headerBtn || ch.contains?.(headerBtn)) || headerBtn;
      const bodySlots = directChildren.filter((ch) => ch !== headerSlot && !ch.classList?.contains?.('ag-cs-detached-sec'));
      return { mode: 'grouped', groupEl: cand, headerSlot, bodySlots };
    }

    const headerSlot = cand;
    const bodySlots = [];
    let sib = headerSlot.nextElementSibling;
    while (sib && !isHeaderBoundaryNode(sib)) {
      if (!sib.classList?.contains?.('ag-cs-detached-sec')) {
        bodySlots.push(sib);
      }
      sib = sib.nextElementSibling;
    }
    return { mode: 'flat', groupEl: headerSlot, headerSlot, bodySlots };
  }

  function isSecondaryHeaderClick(target, headerBtn) {
    if (!target || !headerBtn) return true;
    const hitBtn = safeClosest(target, 'button, [role="button"]');
    if (hitBtn && hitBtn !== headerBtn) return true;
    if (
      safeClosest(
        target,
        '[data-testid*="new"], [data-testid*="add"], [data-testid*="create"], [data-testid*="more"], [data-testid*="menu"], [data-testid*="action"]'
      )
    ) {
      return true;
    }
    return false;
  }

  function extractWorkspaceIdentity(headerBtn) {
    const label = String(headerBtn?.textContent || '')
      .replace(/\s+/g, ' ')
      .trim();
    const id = String(
      headerBtn?.getAttribute?.('data-project-id') ||
        label ||
        headerBtn?.getAttribute?.('title') ||
        headerBtn?.getAttribute?.('aria-label') ||
        ''
    )
      .replace(/\s+/g, ' ')
      .trim();
    return { id, label: label || id };
  }

  function collectRowsInContainer(container) {
    const out = [];
    const seen = new Set();
    const add = (el) => {
      if (!el || seen.has(el) || el.closest?.('.ag-cs-detached-sec')) return;
      seen.add(el);
      out.push(el);
    };
    if (!container) return out;
    if (safeMatches(container, '[data-testid="conversation-row-sidebar"]')) add(container);
    if (container.querySelectorAll) {
      for (const r of container.querySelectorAll('[data-testid="conversation-row-sidebar"]')) {
        add(r);
      }
      // Also discover branched/forked conversation rows rendered outside conversation-row-sidebar
      for (const a of container.querySelectorAll('a[href*="/forked/"], a[href*="/c/"]')) {
        if (a.closest?.('[data-testid="conversation-row-sidebar"], [data-testid="sidebar-navigation-items"], .ag-cs-detached-sec')) {
          continue;
        }
        const host = safeClosest(a, '.agy-sidebar-row') || a;
        if (!host.querySelector?.('button[data-testid="project-header"]')) {
          add(host);
        }
      }
    }
    return out;
  }

  function create(ctx) {
    const peekEmptyKeys = new Set();
    const taggedAttrs = new Map();
    const headerKeyByEl = new WeakMap();
    const rowByCid = new Map();
    const nativeTargetByCid = new Map();
    const hrefByCid = new Map();
    const titleCache = new Map();
    const mountedGroups = new Map(); // targetKey -> { el, sig }
    let latestWorkspaces = []; // [{ id, label }]
    let moveMenuEl = null;
    let moveMenuOutsideBound = false;

    function readOverrides(cfg) {
      const map = {};
      // 1. Legacy detachedConversations -> '__general__'
      const legacyArr = Array.isArray(cfg?.detachedConversations) ? cfg.detachedConversations : null;
      if (legacyArr) {
        for (const raw of legacyArr) {
          const id = String(raw || '').trim();
          if (id) map[id] = GENERAL_TARGET;
        }
      } else {
        try {
          if (typeof localStorage !== 'undefined') {
            const raw = JSON.parse(localStorage.getItem(DETACHED_STORAGE_KEY) || '[]');
            if (Array.isArray(raw)) {
              for (const item of raw) {
                const id = String(item || '').trim();
                if (id) map[id] = GENERAL_TARGET;
              }
            }
          }
        } catch {}
      }

      // 2. Unified conversationWorkspaceOverrides
      const cfgMap = cfg?.conversationWorkspaceOverrides;
      if (cfgMap && typeof cfgMap === 'object' && !Array.isArray(cfgMap)) {
        for (const [k, v] of Object.entries(cfgMap)) {
          const cid = String(k || '').trim();
          const tgt = String(v || '').trim();
          if (cid && tgt) map[cid] = tgt;
        }
      } else {
        try {
          if (typeof localStorage !== 'undefined') {
            const raw = JSON.parse(localStorage.getItem(OVERRIDES_STORAGE_KEY) || '{}');
            if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
              for (const [k, v] of Object.entries(raw)) {
                const cid = String(k || '').trim();
                const tgt = String(v || '').trim();
                if (cid && tgt) map[cid] = tgt;
              }
            }
          }
        } catch {}
      }
      return map;
    }

    function persistOverrides(nextMap) {
      const clean = {};
      for (const [k, v] of Object.entries(nextMap || {})) {
        const cid = String(k || '').trim();
        const tgt = String(v || '').trim();
        if (cid && tgt) clean[cid] = tgt;
      }
      const nextDetached = Object.entries(clean)
        .filter(([, tgt]) => tgt === GENERAL_TARGET)
        .map(([cid]) => cid);
      try {
        if (typeof localStorage !== 'undefined') {
          localStorage.setItem(OVERRIDES_STORAGE_KEY, JSON.stringify(clean));
          localStorage.setItem(DETACHED_STORAGE_KEY, JSON.stringify(nextDetached));
        }
      } catch {}
      if (typeof ctx.saveSetting === 'function') {
        ctx.saveSetting('conversationWorkspaceOverrides', clean);
        ctx.saveSetting('detachedConversations', nextDetached);
      }
      ctx.scheduleSync?.();
    }

    function moveConversation(cid, targetKey, nativeTarget) {
      const id = String(cid || '').trim();
      if (!id) return;
      const cfg = ctx.getCfg ? ctx.getCfg() : {};
      const cur = readOverrides(cfg);
      const next = { ...cur };
      if (!targetKey || (nativeTarget && targetKey === nativeTarget)) {
        delete next[id];
      } else {
        next[id] = targetKey;
      }
      persistOverrides(next);
    }

    function closeMoveMenu() {
      if (moveMenuEl && moveMenuEl.parentElement) {
        try {
          moveMenuEl.parentElement.removeChild(moveMenuEl);
        } catch {}
      }
      moveMenuEl = null;
      if (moveMenuOutsideBound && typeof document !== 'undefined' && document.removeEventListener) {
        document.removeEventListener('pointerdown', onOutsideMenuPointer, true);
        moveMenuOutsideBound = false;
      }
    }

    function onOutsideMenuPointer(ev) {
      if (!moveMenuEl) return;
      if (ev?.target && moveMenuEl.contains?.(ev.target)) return;
      closeMoveMenu();
    }

    function openMoveMenu(anchorEl, cid, nativeTarget, isZh, clientPos = null) {
      if (typeof document === 'undefined' || typeof document.createElement !== 'function') return;
      closeMoveMenu();

      const cfg = ctx.getCfg ? ctx.getCfg() : {};
      const overrides = readOverrides(cfg);
      const hasOverride = Boolean(overrides[cid]);
      const currentLoc = overrides[cid] || nativeTarget || GENERAL_TARGET;

      const menu = document.createElement('div');
      menu.className = 'ag-cs-sb-move-menu';
      menu.setAttribute('role', 'menu');
      menu.setAttribute('data-ag-no-i18n', '');

      const hdr = document.createElement('div');
      hdr.className = 'ag-cs-sb-move-hdr';
      hdr.textContent = isZh ? '移动对话到...' : 'Move conversation to...';
      menu.appendChild(hdr);

      const addItem = ({ label, iconSvg, active, onSelect, muted = false }) => {
        const item = document.createElement('button');
        item.type = 'button';
        item.className = `ag-cs-sb-move-item${active ? ' is-current' : ''}${muted ? ' is-restore' : ''}`;
        item.setAttribute('role', 'menuitem');
        item.innerHTML = `<span class="ag-cs-sb-move-ic" aria-hidden="true">${iconSvg}</span><span class="ag-cs-sb-move-lbl"></span><span class="ag-cs-sb-move-chk" aria-hidden="true">${active ? '✓' : ''}</span>`;
        item.querySelector('.ag-cs-sb-move-lbl').textContent = label;
        item.addEventListener('pointerdown', (ev) => ev.stopPropagation());
        item.addEventListener('click', (ev) => {
          ev.preventDefault();
          ev.stopPropagation();
          closeMoveMenu();
          onSelect();
        });
        menu.appendChild(item);
      };

      const addSep = () => {
        const sep = document.createElement('div');
        sep.className = 'ag-cs-sb-move-sep';
        menu.appendChild(sep);
      };

      const chatIcon =
        '<svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M2.5 3.5h11v7.5h-6.5l-3 2.5v-2.5h-1.5z"/></svg>';
      const folderIcon =
        '<svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M2 4.5A1.5 1.5 0 013.5 3h3l1.3 1.5h4.7A1.5 1.5 0 0114 6v6a1.5 1.5 0 01-1.5 1.5h-9A1.5 1.5 0 012 12V4.5z"/></svg>';
      const restoreIcon =
        '<svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M3 7h7a3 3 0 010 6H7"/><path d="M6 4L3 7l3 3"/></svg>';

      addItem({
        label: isZh ? '无工作区（普通对话）' : 'No Workspace (General)',
        iconSvg: chatIcon,
        active: currentLoc === GENERAL_TARGET,
        onSelect: () => moveConversation(cid, GENERAL_TARGET, nativeTarget),
      });

      if (latestWorkspaces.length > 0) {
        addSep();
        for (const ws of latestWorkspaces) {
          addItem({
            label: ws.label,
            iconSvg: folderIcon,
            active: currentLoc === ws.id,
            onSelect: () => moveConversation(cid, ws.id, nativeTarget),
          });
        }
      }

      if (hasOverride) {
        addSep();
        addItem({
          label: isZh ? '恢复默认位置' : 'Restore original location',
          iconSvg: restoreIcon,
          active: false,
          muted: true,
          onSelect: () => moveConversation(cid, '', nativeTarget),
        });
      }

      document.body?.appendChild(menu);
      moveMenuEl = menu;

      // Position menu cleanly inside viewport
      try {
        const vw = window.innerWidth || 1280;
        const vh = window.innerHeight || 800;
        const rect = anchorEl?.getBoundingClientRect?.();
        let left = clientPos ? clientPos.x : rect ? rect.right + 6 : 240;
        let top = clientPos ? clientPos.y : rect ? rect.top : 120;
        const mw = menu.offsetWidth || 210;
        const mh = menu.offsetHeight || 180;
        if (left + mw > vw - 10) left = Math.max(10, (rect ? rect.left - mw - 6 : vw - mw - 10));
        if (top + mh > vh - 10) top = Math.max(10, vh - mh - 10);
        menu.style.left = `${Math.round(left)}px`;
        menu.style.top = `${Math.round(top)}px`;
      } catch {}

      if (typeof document.addEventListener === 'function' && !moveMenuOutsideBound) {
        document.addEventListener('pointerdown', onOutsideMenuPointer, true);
        moveMenuOutsideBound = true;
      }
    }

    function unmountAllMovedGroups() {
      for (const entry of mountedGroups.values()) {
        if (entry?.el && entry.el.parentElement) {
          try {
            entry.el.parentElement.removeChild(entry.el);
          } catch {}
        }
      }
      mountedGroups.clear();
    }

    function removeMoveButtons() {
      if (typeof document === 'undefined' || !document.querySelectorAll) return;
      document.querySelectorAll('.ag-cs-sb-detach-btn').forEach((btn) => {
        try {
          btn.remove();
        } catch {}
      });
    }

    function ensureRowMoveButton(row, cid, nativeTarget, isZh) {
      if (!row || !cid || typeof document === 'undefined' || typeof document.createElement !== 'function') return;
      const wrapRow = safeClosest(row, '.agy-sidebar-row') || row;
      const actionsHost =
        row.querySelector?.('.agy-row-actions') ||
        (wrapRow !== row ? wrapRow.querySelector?.('.agy-row-actions') : null) ||
        null;
      const mountHost = actionsHost || (wrapRow.tagName !== 'BUTTON' ? wrapRow : row.parentElement || row);
      if (!mountHost || typeof mountHost.appendChild !== 'function') return;

      let btn =
        mountHost.querySelector?.(':scope > .ag-cs-sb-detach-btn') ||
        wrapRow.querySelector?.('.ag-cs-sb-detach-btn') ||
        row.querySelector?.('.ag-cs-sb-detach-btn');
      if (!btn) {
        btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'ag-cs-sb-detach-btn';
        btn.setAttribute('data-ag-no-i18n', '');
        btn.innerHTML =
          '<svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2.5 5.5h9.5m0 0L9.5 3m2.5 2.5L9.5 8"/><path d="M13.5 10.5H4m0 0L6.5 8M4 10.5L6.5 13"/></svg>';
        btn.addEventListener('pointerdown', (ev) => ev.stopPropagation());
        btn.addEventListener('click', (ev) => {
          ev.preventDefault();
          ev.stopPropagation();
          if (typeof ev.stopImmediatePropagation === 'function') ev.stopImmediatePropagation();
          const targetId = btn.getAttribute('data-move-cid') || cid;
          const origTarget = btn.getAttribute('data-native-target') || nativeTarget;
          openMoveMenu(btn, targetId, origTarget, isZh);
        });
      }
      const inActions = Boolean(actionsHost);
      btn.classList.toggle('is-inline-action', inActions);
      if (inActions) {
        if (btn.parentElement !== actionsHost) {
          actionsHost.insertBefore(btn, actionsHost.firstChild);
        }
      } else if (btn.parentElement !== mountHost) {
        mountHost.appendChild(btn);
      }
      if (btn.getAttribute('data-move-cid') !== cid) btn.setAttribute('data-move-cid', cid);
      if (btn.getAttribute('data-native-target') !== nativeTarget) btn.setAttribute('data-native-target', nativeTarget);
      const lbl = isZh ? '移动到其他工作区 / 普通对话' : 'Move to workspace / General';
      if (btn.title !== lbl) {
        btn.title = lbl;
        btn.setAttribute('aria-label', lbl);
      }
    }

    function findNativeNonWorkspaceTarget(projectRowSet) {
      if (typeof document === 'undefined' || !document.querySelector) return null;
      const sidebar = document.querySelector('[data-testid="conversation-list-sidebar"]') || document;
      const allRows = sidebar.querySelectorAll
        ? Array.from(sidebar.querySelectorAll('[data-testid="conversation-row-sidebar"]'))
        : [];
      for (const r of allRows) {
        if (!r || projectRowSet.has(r)) continue;
        if (r.closest?.('.ag-cs-detached-sec')) continue;
        const itemEl = safeClosest(r, '.agy-sidebar-row') || r;
        if (itemEl.parentElement) {
          return { parent: itemEl.parentElement, before: itemEl };
        }
      }

      const secHeaders = sidebar.querySelectorAll
        ? Array.from(sidebar.querySelectorAll('[data-testid="section-header"]'))
        : [];
      for (const sh of secHeaders) {
        const txt = normalizeText(sh.textContent);
        if (!txt || /project|workspace|工作[区區]|项目|專案|扩展|extension/i.test(txt)) continue;
        if (/conversation|对话|對話|会話|playground|recent|general|无工作/i.test(txt)) {
          const next = sh.nextElementSibling;
          if (next && !isHeaderBoundaryNode(next)) {
            return { parent: next, before: next.firstChild || null };
          }
          if (sh.parentElement) {
            return { parent: sh.parentElement, before: sh.nextSibling };
          }
        }
      }

      const navItems = document.querySelector('[data-testid="sidebar-navigation-items"]');
      if (navItems && navItems.parentElement) {
        const host = navItems.parentElement;
        const extSec = host.querySelector?.(':scope > .ag-cs-ext-sidebar-sec') || null;
        const anchorAfter = extSec || navItems;
        return { parent: host, before: anchorAfter.nextSibling };
      }
      return null;
    }

    function renderMovedGroup(targetKey, host, before, cids, activeCid, store, router, isZh, inWorkspace) {
      if (!host || !Array.isArray(cids) || cids.length === 0) return false;
      let entry = mountedGroups.get(targetKey);
      if (!entry) {
        const el = document.createElement('div');
        el.className = `ag-cs-detached-sec${inWorkspace ? ' is-in-workspace' : ''}`;
        el.setAttribute('data-testid', 'ag-cs-detached-sec');
        el.setAttribute('data-ag-cs-target', targetKey);
        el.setAttribute('data-ag-no-i18n', '');
        entry = { el, sig: '' };
        mountedGroups.set(targetKey, entry);
      } else {
        entry.el.classList.toggle('is-in-workspace', Boolean(inWorkspace));
      }

      const { el } = entry;
      if (el.parentElement !== host || (before && el.nextSibling !== before)) {
        try {
          if (before && before.parentElement === host && before !== el) {
            host.insertBefore(el, before);
          } else if (el.parentElement !== host) {
            host.appendChild(el);
          }
        } catch {}
      }

      const items = cids.map((cid) => {
        const hiddenRow = rowByCid.get(cid) || null;
        const liveTitle =
          (hiddenRow ? extractRowTitle(hiddenRow) : '') ||
          readSummaryTitleFromStore(store, cid) ||
          titleCache.get(cid) ||
          (isZh ? `对话 ${cid.slice(0, 8)}` : `Chat ${cid.slice(0, 8)}`);
        if (liveTitle) titleCache.set(cid, liveTitle);
        return {
          cid,
          title: liveTitle,
          active: Boolean(activeCid && activeCid === cid),
          nativeTarget: nativeTargetByCid.get(cid) || '',
        };
      });

      const hasActive = items.some((x) => x.active);
      const sig = `${isZh ? 'zh' : 'en'}|${inWorkspace ? 'w' : 'g'}|${items.map((x) => `${x.cid}:${x.active ? 1 : 0}:${x.title}`).join('|')}`;
      if (sig === entry.sig) return hasActive;
      entry.sig = sig;

      el.textContent = '';

      for (const item of items) {
        const rowBtn = document.createElement('div');
        rowBtn.className = 'ag-cs-detached-row';
        rowBtn.setAttribute('role', 'button');
        rowBtn.setAttribute('tabindex', '0');
        rowBtn.setAttribute('data-cascade-id', item.cid);
        if (item.active) {
          rowBtn.setAttribute('data-selected', 'true');
          rowBtn.setAttribute('data-ag-cs-sb-active', '1');
        }
        rowBtn.title = item.title;

        const titleSpan = document.createElement('span');
        titleSpan.className = 'ag-cs-detached-title';
        titleSpan.textContent = item.title;

        const moveBtn = document.createElement('button');
        moveBtn.type = 'button';
        moveBtn.className = 'ag-cs-detached-restore';
        const moveLbl = isZh ? '移动到其他工作区 / 恢复默认' : 'Move / Restore';
        moveBtn.title = moveLbl;
        moveBtn.setAttribute('aria-label', moveLbl);
        moveBtn.innerHTML =
          '<svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2.5 5.5h9.5m0 0L9.5 3m2.5 2.5L9.5 8"/><path d="M13.5 10.5H4m0 0L6.5 8M4 10.5L6.5 13"/></svg>';
        moveBtn.addEventListener('pointerdown', (ev) => ev.stopPropagation());
        moveBtn.addEventListener('click', (ev) => {
          ev.preventDefault();
          ev.stopPropagation();
          openMoveMenu(moveBtn, item.cid, item.nativeTarget, isZh);
        });

        const openItem = (ev) => {
          if (ev.target && ev.target.closest?.('.ag-cs-detached-restore')) return;
          ev.preventDefault();
          ev.stopPropagation();
          const ctxNow = findSidebarFiberContext();
          navigateToMovedConversation(
            item.cid,
            rowByCid.get(item.cid) || null,
            hrefByCid.get(item.cid) || '',
            ctxNow.router || router
          );
        };
        rowBtn.addEventListener('click', openItem);
        rowBtn.addEventListener('keydown', (ev) => {
          if (ev.key === 'Enter' || ev.key === ' ') openItem(ev);
        });

        rowBtn.appendChild(titleSpan);
        rowBtn.appendChild(moveBtn);
        el.appendChild(rowBtn);
      }

      return hasActive;
    }

    function clearStaleTags(nextMap) {
      for (const [el, attrs] of taggedAttrs.entries()) {
        const keep = nextMap.get(el);
        for (const attr of attrs) {
          if (!keep || !keep.has(attr)) {
            try {
              el.removeAttribute(attr);
            } catch {}
          }
        }
      }
      taggedAttrs.clear();
      for (const [el, attrs] of nextMap.entries()) {
        taggedAttrs.set(el, attrs);
      }
    }

    function computeHeaderKey(headerBtn, occMap) {
      const raw = (
        headerBtn.getAttribute('data-project-id') ||
        headerBtn.getAttribute('title') ||
        headerBtn.getAttribute('aria-label') ||
        headerBtn.textContent ||
        ''
      )
        .trim()
        .replace(/\s+/g, ' ');
      const occ = occMap.get(raw) || 0;
      occMap.set(raw, occ + 1);
      return `${raw}#${occ}`;
    }

    function sync() {
      if (ctx.isDestroyed && ctx.isDestroyed()) return;
      const cfg = ctx.getCfg ? ctx.getCfg() : {};
      if (cfg.sidebarRestyle === false) {
        closeMoveMenu();
        unmountAllMovedGroups();
        removeMoveButtons();
        clearAllTags();
        return;
      }

      const foldEmpty = cfg.sidebarFoldEmpty !== false;
      const pathname = typeof location !== 'undefined' ? String(location.pathname || '') : '';
      const activeCid = parseActiveCascadeId(pathname);
      const overrides = readOverrides(cfg);
      const lang = String(cfg.language || 'zh-CN').toLowerCase();
      const isZh = lang.startsWith('zh') || lang === 'yue';
      const { store, router } = findSidebarFiberContext();
      const titleToIdMap = buildUniqueTitleMapFromStore(store);

      rowByCid.clear();
      nativeTargetByCid.clear();
      const nextTags = new Map();

      const mark = (el, attr, val = '1') => {
        if (!el) return;
        let set = nextTags.get(el);
        if (!set) {
          set = new Set();
          nextTags.set(el, set);
        }
        set.add(attr);
        if (el.getAttribute(attr) !== val) el.setAttribute(attr, val);
      };

      // 1. Top navigation active indicator
      const navContainer = document.querySelector?.('[data-testid="sidebar-navigation-items"]');
      if (navContainer && navContainer.querySelectorAll) {
        const navItems = Array.from(navContainer.querySelectorAll('a, button'));
        for (const item of navItems) {
          if (item.closest?.('.ag-cs-ext-sidebar-sec, .ag-cs-detached-sec')) continue;
          const href = String(item.getAttribute('href') || '');
          const matchedHref = Boolean(href && href !== '/' && pathname.startsWith(href));
          const isAct =
            item.getAttribute('data-selected') === 'true' ||
            item.getAttribute('aria-current') === 'page' ||
            item.getAttribute('aria-selected') === 'true' ||
            matchedHref;
          if (isAct) mark(item, 'data-ag-cs-sb-nav-active', '1');
        }
      }

      // 2. Discover all project groups and their native rows
      const headers = document.querySelectorAll ? Array.from(document.querySelectorAll('button[data-testid="project-header"]')) : [];
      const occMap = new Map();
      const projectRowSet = new Set();
      const projectEntries = [];
      const seenWsIds = new Set();
      latestWorkspaces = [];

      // Group overrides by targetKey
      const overridesByTarget = new Map();
      for (const [cid, tgt] of Object.entries(overrides)) {
        if (!overridesByTarget.has(tgt)) overridesByTarget.set(tgt, []);
        overridesByTarget.get(tgt).push(cid);
      }

      for (const headerBtn of headers) {
        const key = computeHeaderKey(headerBtn, occMap);
        headerKeyByEl.set(headerBtn, key);

        const wsIdent = extractWorkspaceIdentity(headerBtn);
        if (wsIdent.id && !seenWsIds.has(wsIdent.id)) {
          seenWsIds.add(wsIdent.id);
          latestWorkspaces.push(wsIdent);
        }

        const { mode, groupEl, headerSlot, bodySlots } = resolveProjectStructure(headerBtn);
        mark(groupEl, 'data-ag-cs-sb-group', '1');
        if (headerSlot && headerSlot !== groupEl) {
          mark(headerSlot, 'data-ag-cs-sb-header', '1');
        }

        const convoRows = [];
        for (const slot of bodySlots) {
          for (const r of collectRowsInContainer(slot)) {
            convoRows.push(r);
          }
        }

        const visibleRows = [];
        for (const row of convoRows) {
          projectRowSet.add(row);
          const rowCid = extractRowCascadeId(row, titleToIdMap);
          if (rowCid) {
            rowByCid.set(rowCid, row);
            nativeTargetByCid.set(rowCid, wsIdent.id);
            const h = extractRowHref(row);
            if (h) hrefByCid.set(rowCid, h);
          }
          const override = rowCid ? overrides[rowCid] : '';
          if (override && override !== wsIdent.id) {
            mark(row, 'data-ag-cs-sb-detached', '1');
            const wrapRow = safeClosest(row, '.agy-sidebar-row');
            if (wrapRow && wrapRow !== row && !wrapRow.querySelector?.('button[data-testid="project-header"]')) {
              mark(wrapRow, 'data-ag-cs-sb-detached', '1');
            }
            continue;
          }
          if (rowCid) ensureRowMoveButton(row, rowCid, wsIdent.id, isZh);
          visibleRows.push(row);
        }

        projectEntries.push({
          key,
          wsId: wsIdent.id,
          mode,
          groupEl,
          headerSlot,
          bodySlots,
          convoRows,
          visibleRows,
        });
      }

      // 3. Scan native non-workspace (General) & branched rows outside project groups
      const sidebarRoot = document.querySelector?.('[data-testid="conversation-list-sidebar"]') || null;
      if (sidebarRoot) {
        const allSidebarRows = collectRowsInContainer(sidebarRoot);
        for (const row of allSidebarRows) {
          if (projectRowSet.has(row)) continue;
          const rowCid = extractRowCascadeId(row, titleToIdMap);
          if (rowCid) {
            rowByCid.set(rowCid, row);
            nativeTargetByCid.set(rowCid, GENERAL_TARGET);
            const h = extractRowHref(row);
            if (h) hrefByCid.set(rowCid, h);
          }
          const override = rowCid ? overrides[rowCid] : '';
          if (override && override !== GENERAL_TARGET) {
            mark(row, 'data-ag-cs-sb-detached', '1');
            const wrapRow = safeClosest(row, '.agy-sidebar-row');
            if (wrapRow && wrapRow !== row && !wrapRow.querySelector?.('button[data-testid="project-header"]')) {
              mark(wrapRow, 'data-ag-cs-sb-detached', '1');
            }
            continue;
          }
          if (rowCid) ensureRowMoveButton(row, rowCid, GENERAL_TARGET, isZh);
          if (isRowActive(row, activeCid)) {
            mark(row, 'data-ag-cs-sb-active', '1');
          }
        }
      }

      // 4. Render moved conversations into target workspaces + apply project group hierarchy & empty folding
      const activeGroupTargets = new Set();

      for (const proj of projectEntries) {
        const { key, wsId, mode, groupEl, headerSlot, bodySlots, convoRows, visibleRows } = proj;
        const incomingRaw = wsId ? overridesByTarget.get(wsId) || [] : [];
        // Filter out any conversation whose native home is ALREADY this workspace
        const incoming = incomingRaw.filter((cid) => nativeTargetByCid.get(cid) !== wsId);

        let movedHasActive = false;
        if (incoming.length > 0 && typeof document !== 'undefined' && typeof document.createElement === 'function') {
          let mountParent = null;
          let mountBefore = null;
          if (mode === 'grouped' && bodySlots.length > 0 && !safeMatches(bodySlots[0], '[data-testid="conversation-row-sidebar"]')) {
            mountParent = bodySlots[0];
            mountBefore = bodySlots[0].firstChild || null;
          } else if (mode === 'grouped') {
            mountParent = groupEl;
            mountBefore = headerSlot ? headerSlot.nextSibling : null;
          } else if (headerSlot && headerSlot.parentElement) {
            mountParent = headerSlot.parentElement;
            mountBefore = headerSlot.nextSibling;
          }
          if (mountParent) {
            activeGroupTargets.add(wsId);
            movedHasActive = renderMovedGroup(wsId, mountParent, mountBefore, incoming, activeCid, store, router, isZh, true);
          }
        }

        const hasAnyVisible = visibleRows.length > 0 || incoming.length > 0;
        if (convoRows.length > 0 || incoming.length > 0) {
          peekEmptyKeys.delete(key);
          if (hasAnyVisible) {
            mark(groupEl, 'data-ag-cs-sb-has-convos', '1');
            if (mode === 'grouped' && bodySlots.length === 1 && !safeMatches(bodySlots[0], '[data-testid="conversation-row-sidebar"]')) {
              mark(bodySlots[0], 'data-ag-cs-sb-children', '1');
            } else {
              for (const slot of bodySlots) {
                if (!safeMatches(slot, '[data-testid="conversation-row-sidebar"]')) {
                  mark(slot, 'data-ag-cs-sb-children', '1');
                }
              }
            }
            let groupHasActive = movedHasActive;
            for (const row of visibleRows) {
              if (isRowActive(row, activeCid)) {
                groupHasActive = true;
                mark(row, 'data-ag-cs-sb-active', '1');
              }
            }
            if (groupHasActive) {
              mark(groupEl, 'data-ag-cs-sb-has-active', '1');
            }
          }
          // If this workspace originally had an empty placeholder ("还没有对话"), hide it while incoming moved rows exist
          if (incoming.length > 0) {
            for (const slot of bodySlots) {
              const emptyRowEl = findEmptyRowElement(slot);
              if (emptyRowEl) {
                mark(emptyRowEl, 'data-ag-cs-sb-empty-row', '1');
                mark(emptyRowEl, 'data-ag-cs-sb-folded', '1');
              }
            }
          }
          continue;
        }

        // Empty project group (no native conversations and no moved-in conversations)
        let emptyRowEl = null;
        let emptyBodyEl = null;
        for (const slot of bodySlots) {
          const found = findEmptyRowElement(slot);
          if (found) {
            emptyRowEl = found;
            emptyBodyEl = slot;
            break;
          }
        }

        const isPeeked = peekEmptyKeys.has(key);
        const hasSpin = Boolean(groupEl.querySelector?.('[data-testid="status-loading-spinner"]'));
        if (!hasSpin && (emptyRowEl || bodySlots.length === 0)) {
          mark(groupEl, 'data-ag-cs-sb-empty', '1');
          if (isPeeked) mark(groupEl, 'data-ag-cs-sb-peek', '1');
          if (emptyRowEl) {
            mark(emptyRowEl, 'data-ag-cs-sb-empty-row', '1');
            if (foldEmpty && !isPeeked) mark(emptyRowEl, 'data-ag-cs-sb-folded', '1');
          }
          if (emptyBodyEl && emptyBodyEl !== emptyRowEl && !emptyBodyEl.querySelector?.('button, [data-testid="conversation-row-sidebar"]')) {
            mark(emptyBodyEl, 'data-ag-cs-sb-empty-body', '1');
            if (foldEmpty && !isPeeked) mark(emptyBodyEl, 'data-ag-cs-sb-folded', '1');
          }
        }
      }

      // 5. Render conversations moved to General (native non-workspace list, zero custom header)
      const generalIncoming = (overridesByTarget.get(GENERAL_TARGET) || []).filter(
        (cid) => nativeTargetByCid.get(cid) !== GENERAL_TARGET
      );
      if (generalIncoming.length > 0 && typeof document !== 'undefined' && typeof document.createElement === 'function') {
        const target = findNativeNonWorkspaceTarget(projectRowSet);
        if (target && target.parent) {
          activeGroupTargets.add(GENERAL_TARGET);
          renderMovedGroup(GENERAL_TARGET, target.parent, target.before, generalIncoming, activeCid, store, router, isZh, false);
        }
      }

      // 6. Remove any stale mounted groups that no longer have incoming rows
      for (const [tgtKey, entry] of Array.from(mountedGroups.entries())) {
        if (!activeGroupTargets.has(tgtKey)) {
          if (entry?.el && entry.el.parentElement) {
            try {
              entry.el.parentElement.removeChild(entry.el);
            } catch {}
          }
          mountedGroups.delete(tgtKey);
        }
      }

      clearStaleTags(nextTags);
    }

    function clearAllTags() {
      for (const [el, attrs] of taggedAttrs.entries()) {
        for (const attr of attrs) {
          try {
            el.removeAttribute(attr);
          } catch {}
        }
      }
      taggedAttrs.clear();
      if (typeof document !== 'undefined' && document.querySelectorAll) {
        document.querySelectorAll(SB_ATTRS.map((a) => `[${a}]`).join(', ')).forEach((el) => {
          for (const attr of SB_ATTRS) el.removeAttribute(attr);
        });
      }
    }

    function onClick(ev) {
      if (ctx.isDestroyed && ctx.isDestroyed()) return false;
      const cfg = ctx.getCfg ? ctx.getCfg() : {};
      const target = ev?.target;
      if (!target) return false;

      if (moveMenuEl && !moveMenuEl.contains?.(target) && !safeClosest(target, '.ag-cs-sb-detach-btn, .ag-cs-detached-restore')) {
        closeMoveMenu();
      }

      const headerBtn = safeClosest(target, 'button[data-testid="project-header"]');
      if (headerBtn) {
        if (cfg.sidebarRestyle === false || cfg.sidebarFoldEmpty === false) {
          ctx.scheduleSync?.();
          return false;
        }
        if (isSecondaryHeaderClick(target, headerBtn)) {
          ctx.scheduleSync?.();
          return false;
        }

        sync();
        const { groupEl, bodySlots } = resolveProjectStructure(headerBtn);
        if (!groupEl || groupEl.getAttribute('data-ag-cs-sb-empty') !== '1') {
          ctx.scheduleSync?.();
          return false;
        }

        const key = headerKeyByEl.get(headerBtn) || `${normalizeText(headerBtn.textContent)}#0`;
        const hasMountedEmptyBody = bodySlots.some((s) => Boolean(findEmptyRowElement(s)));
        const currentlyPeeked = peekEmptyKeys.has(key);

        if (!currentlyPeeked) {
          peekEmptyKeys.add(key);
          if (hasMountedEmptyBody) {
            if (typeof ev.preventDefault === 'function') ev.preventDefault();
            if (typeof ev.stopPropagation === 'function') ev.stopPropagation();
            if (typeof ev.stopImmediatePropagation === 'function') ev.stopImmediatePropagation();
            sync();
            return true;
          }
          ctx.scheduleSync?.();
          return false;
        }

        peekEmptyKeys.delete(key);
        if (hasMountedEmptyBody) {
          if (typeof ev.preventDefault === 'function') ev.preventDefault();
          if (typeof ev.stopPropagation === 'function') ev.stopPropagation();
          if (typeof ev.stopImmediatePropagation === 'function') ev.stopImmediatePropagation();
          sync();
          return true;
        }
        ctx.scheduleSync?.();
        return false;
      }

      if (safeClosest(target, '[data-testid="conversation-row-sidebar"], [data-testid="sidebar-navigation-items"]')) {
        ctx.scheduleSync?.();
      }
      return false;
    }

    function onEscape() {
      if (moveMenuEl) {
        closeMoveMenu();
        return true;
      }
      return false;
    }

    // Shift + Right-Click shortcut on any sidebar conversation row opens the move menu directly
    function onContextMenu(ev) {
      if (!ev || !ev.shiftKey || (ctx.isDestroyed && ctx.isDestroyed())) return;
      const t = ev.target;
      if (!t) return;
      const movedRow = safeClosest(t, '.ag-cs-detached-row');
      if (movedRow) {
        const cid = movedRow.getAttribute('data-cascade-id') || '';
        if (!cid) return;
        ev.preventDefault();
        ev.stopPropagation();
        const cfg = ctx.getCfg ? ctx.getCfg() : {};
        const lang = String(cfg.language || 'zh-CN').toLowerCase();
        openMoveMenu(movedRow, cid, nativeTargetByCid.get(cid) || '', lang.startsWith('zh') || lang === 'yue', {
          x: ev.clientX,
          y: ev.clientY,
        });
        return;
      }
      const row = safeClosest(t, '[data-testid="conversation-row-sidebar"], .agy-sidebar-row');
      if (!row || !row.closest?.('[data-testid="conversation-list-sidebar"]')) return;
      const { store } = findSidebarFiberContext();
      const cid = extractRowCascadeId(row, buildUniqueTitleMapFromStore(store));
      if (!cid) return;
      ev.preventDefault();
      ev.stopPropagation();
      const cfg = ctx.getCfg ? ctx.getCfg() : {};
      const lang = String(cfg.language || 'zh-CN').toLowerCase();
      openMoveMenu(row, cid, nativeTargetByCid.get(cid) || '', lang.startsWith('zh') || lang === 'yue', {
        x: ev.clientX,
        y: ev.clientY,
      });
    }

    if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
      document.addEventListener('contextmenu', onContextMenu, true);
    }

    function destroy() {
      if (typeof document !== 'undefined' && typeof document.removeEventListener === 'function') {
        document.removeEventListener('contextmenu', onContextMenu, true);
      }
      closeMoveMenu();
      peekEmptyKeys.clear();
      rowByCid.clear();
      nativeTargetByCid.clear();
      hrefByCid.clear();
      titleCache.clear();
      unmountAllMovedGroups();
      removeMoveButtons();
      clearAllTags();
    }

    return {
      ownSelector: '.ag-cs-detached-sec, .ag-cs-sb-detach-btn, .ag-cs-sb-move-menu',
      sync,
      onClick,
      onEscape,
      destroy,
    };
  }

  return {
    create,
    isEmptyPlaceholderText,
    parseActiveCascadeId,
    parseCascadeIdFromHref,
    resolveProjectStructure,
    SB_ATTRS,
    GENERAL_TARGET,
  };
});
