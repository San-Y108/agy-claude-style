// Left Sidebar Polish & Empty-Project Folding for AGY Claude Style.
// Enhances left sidebar hierarchy with zero forced synchronous layout reads:
// - Tags project groups, header wrappers, and expanded conversation tree containers
//   for tree guide lines and active parent-folder accent linkage.
// - Detects active conversation rows (selected attribute or URL cascadeId) and
//   active top navigation items.
// - Hides "No conversations yet" / "还没有对话" placeholders by default when
//   sidebarFoldEmpty is enabled, while letting users click an empty project to
//   peek/collapse on demand and automatically clearing fold state once a chat exists.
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

  const DETACHED_STORAGE_KEY = 'agCsDetachedConvos.v1';
  const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const UUID_IN_TEXT_RE = /([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i;

  function looksLikeCascadeId(val) {
    return typeof val === 'string' && UUID_RE.test(val.trim());
  }

  function extractUuidFromValue(val, depth = 0) {
    if (!val || depth > 2) return '';
    if (typeof val === 'string') {
      const trimmed = val.trim();
      if (UUID_RE.test(trimmed)) return trimmed;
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

    const anchor = safeMatches(row, 'a[href]') ? row : row.querySelector?.('a[href]');
    const href = String(anchor?.getAttribute?.('href') || '');
    if (href) {
      const m = href.match(/\/(?:c|battle)\/([^/?#]+)/);
      if (m && m[1]) return decodeURIComponent(m[1]);
    }

    // Read-only React Fiber lookup (checks fiber.key + memoizedProps/pendingProps across row, child, and parent)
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

    // Fallback: exact unique title match from Redux trajectorySummaries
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
        const meta = s?.trajectoryMetadata || {};
        if (meta.parentConversationId || Number(meta.nestingDepth || 0) > 0) continue;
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

  function extractRowTitle(row) {
    if (!row) return '';
    const attrTitle = String(row.getAttribute?.('title') || '').trim();
    if (attrTitle && attrTitle.length <= 160) return attrTitle;
    try {
      const cloneText = String(row.textContent || '')
        .replace(/\s+/g, ' ')
        .trim();
      if (cloneText) {
        // Strip trailing short relative timestamps like "5m", "2h", "刚刚"
        const cleaned = cloneText.replace(/\s+(?:\d+[smhdw]|just now|刚刚|刚才)$/i, '').trim();
        return (cleaned || cloneText).slice(0, 96);
      }
    } catch {}
    return '';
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

  function navigateToDetachedConversation(cid, hiddenRowEl, router) {
    const id = String(cid || '').trim();
    if (!id) return false;
    if (router && typeof router.navigate === 'function') {
      try {
        router.navigate({
          to: '/c/$cascadeId',
          params: { cascadeId: id },
          search: (prev) => prev,
        });
        return true;
      } catch {}
    }
    if (hiddenRowEl && typeof hiddenRowEl.click === 'function') {
      try {
        hiddenRowEl.click();
        return true;
      } catch {}
    }
    try {
      if (typeof window !== 'undefined' && window.history && typeof window.history.pushState === 'function') {
        const nextUrl = `/c/${encodeURIComponent(id)}${window.location?.search || ''}`;
        window.history.pushState({}, '', nextUrl);
        window.dispatchEvent(new PopStateEvent('popstate'));
        return true;
      }
    } catch {}
    return false;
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
    const mConvo = p.match(/^\/c\/([^/?#]+)/);
    if (mConvo) return decodeURIComponent(mConvo[1]);
    const mBattle = p.match(/^\/battle\/([^/?#]+)/);
    if (mBattle) return decodeURIComponent(mBattle[1]);
    const mFork = p.match(/^\/forked\/[^/?#]+\/([^/?#]+)/);
    if (mFork) return decodeURIComponent(mFork[1]);
    return '';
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
      const anchor = safeMatches(row, 'a[href]') ? row : row.querySelector?.('a[href]');
      const href = String(anchor?.getAttribute?.('href') || '');
      if (href && (href.includes(`/c/${activeCid}`) || href.includes(`/${activeCid}`))) {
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

    // Detect flat sibling layout (when parent directly holds multiple projects' rows without per-project wrappers)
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
      const bodySlots = directChildren.filter((ch) => ch !== headerSlot);
      return { mode: 'grouped', groupEl: cand, headerSlot, bodySlots };
    }

    // Flat sibling fallback: headerSlot is `cand` (or `headerBtn`), bodySlots are consecutive siblings before next project/section
    const headerSlot = cand;
    const bodySlots = [];
    let sib = headerSlot.nextElementSibling;
    while (sib && !isHeaderBoundaryNode(sib)) {
      bodySlots.push(sib);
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

  function create(ctx) {
    const peekEmptyKeys = new Set();
    const taggedAttrs = new Map();
    const headerKeyByEl = new WeakMap();
    const rowByCid = new Map();
    const titleCache = new Map();
    let detachedSecEl = null;
    let lastDetachedSig = '';

    function readDetachedList(cfg) {
      const out = [];
      const seen = new Set();
      const addAll = (arr) => {
        if (!Array.isArray(arr)) return;
        for (const item of arr) {
          const id = String(item || '').trim();
          if (id && !seen.has(id)) {
            seen.add(id);
            out.push(id);
          }
        }
      };
      addAll(cfg?.detachedConversations);
      try {
        if (typeof localStorage !== 'undefined') {
          const raw = JSON.parse(localStorage.getItem(DETACHED_STORAGE_KEY) || '[]');
          if (Array.isArray(raw) && !Array.isArray(cfg?.detachedConversations)) {
            addAll(raw);
          }
        }
      } catch {}
      return out;
    }

    function persistDetachedList(nextList) {
      const clean = Array.from(new Set(nextList.map((x) => String(x || '').trim()).filter(Boolean)));
      try {
        if (typeof localStorage !== 'undefined') {
          localStorage.setItem(DETACHED_STORAGE_KEY, JSON.stringify(clean));
        }
      } catch {}
      if (typeof ctx.saveSetting === 'function') {
        ctx.saveSetting('detachedConversations', clean);
      }
      ctx.scheduleSync?.();
    }

    function detachConversation(cid) {
      const id = String(cid || '').trim();
      if (!id) return;
      const cfg = ctx.getCfg ? ctx.getCfg() : {};
      const cur = readDetachedList(cfg);
      if (cur.includes(id)) return;
      persistDetachedList([id, ...cur]);
    }

    function restoreConversation(cid) {
      const id = String(cid || '').trim();
      if (!id) return;
      const cfg = ctx.getCfg ? ctx.getCfg() : {};
      const cur = readDetachedList(cfg);
      persistDetachedList(cur.filter((x) => x !== id));
    }

    function unmountDetachedSection() {
      if (detachedSecEl && detachedSecEl.parentElement) {
        try {
          detachedSecEl.parentElement.removeChild(detachedSecEl);
        } catch {}
      }
      detachedSecEl = null;
      lastDetachedSig = '';
    }

    function removeDetachButtons() {
      if (typeof document === 'undefined' || !document.querySelectorAll) return;
      document.querySelectorAll('.ag-cs-sb-detach-btn').forEach((btn) => {
        try {
          btn.remove();
        } catch {}
      });
    }

    function ensureRowDetachButton(row, cid, isZh) {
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
          '<svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 3H3v10h10v-3"/><path d="M9 2h5v5"/><path d="M14 2L7.5 8.5"/></svg>';
        btn.addEventListener('pointerdown', (ev) => ev.stopPropagation());
        btn.addEventListener('click', (ev) => {
          ev.preventDefault();
          ev.stopPropagation();
          if (typeof ev.stopImmediatePropagation === 'function') ev.stopImmediatePropagation();
          const targetId = btn.getAttribute('data-detach-cid') || cid;
          detachConversation(targetId);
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
      if (btn.getAttribute('data-detach-cid') !== cid) btn.setAttribute('data-detach-cid', cid);
      const lbl = isZh ? '移至普通对话（从工作区隐藏）' : 'Move to General (hide from workspace)';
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

      // Fallback 1: native non-project section header (e.g. "Conversations" / "对话" / "Playground")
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

      // Fallback 2: directly after top nav / extensions section (without adding any custom header)
      const navItems = document.querySelector('[data-testid="sidebar-navigation-items"]');
      if (navItems && navItems.parentElement) {
        const host = navItems.parentElement;
        const extSec = host.querySelector?.(':scope > .ag-cs-ext-sidebar-sec') || null;
        const anchorAfter = extSec || navItems;
        return { parent: host, before: anchorAfter.nextSibling };
      }
      return null;
    }

    function syncDetachedSection(detachedList, activeCid, store, router, isZh, projectRowSet) {
      if (
        !Array.isArray(detachedList) ||
        detachedList.length === 0 ||
        typeof document === 'undefined' ||
        typeof document.createElement !== 'function'
      ) {
        unmountDetachedSection();
        return;
      }
      const target = findNativeNonWorkspaceTarget(projectRowSet);
      if (!target || !target.parent) {
        unmountDetachedSection();
        return;
      }

      if (!detachedSecEl) {
        detachedSecEl = document.createElement('div');
        detachedSecEl.className = 'ag-cs-detached-sec';
        detachedSecEl.setAttribute('data-testid', 'ag-cs-detached-sec');
        detachedSecEl.setAttribute('data-ag-no-i18n', '');
      }
      const { parent: host, before } = target;
      if (detachedSecEl.parentElement !== host || (before && detachedSecEl.nextSibling !== before)) {
        try {
          if (before && before.parentElement === host && before !== detachedSecEl) {
            host.insertBefore(detachedSecEl, before);
          } else if (detachedSecEl.parentElement !== host) {
            host.appendChild(detachedSecEl);
          }
        } catch {}
      }

      const items = detachedList.map((cid) => {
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
        };
      });

      const sig = `${isZh ? 'zh' : 'en'}|${items.map((x) => `${x.cid}:${x.active ? 1 : 0}:${x.title}`).join('|')}`;
      if (sig === lastDetachedSig) return;
      lastDetachedSig = sig;

      detachedSecEl.textContent = '';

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

        const restoreBtn = document.createElement('button');
        restoreBtn.type = 'button';
        restoreBtn.className = 'ag-cs-detached-restore';
        const restoreLbl = isZh ? '放回原工作区' : 'Restore to workspace';
        restoreBtn.title = restoreLbl;
        restoreBtn.setAttribute('aria-label', restoreLbl);
        restoreBtn.innerHTML =
          '<svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 7h7a3 3 0 010 6H7"/><path d="M6 4L3 7l3 3"/></svg>';
        restoreBtn.addEventListener('pointerdown', (ev) => ev.stopPropagation());
        restoreBtn.addEventListener('click', (ev) => {
          ev.preventDefault();
          ev.stopPropagation();
          restoreConversation(item.cid);
        });

        const openItem = (ev) => {
          if (ev.target && ev.target.closest?.('.ag-cs-detached-restore')) return;
          ev.preventDefault();
          ev.stopPropagation();
          const ctxNow = findSidebarFiberContext();
          navigateToDetachedConversation(item.cid, rowByCid.get(item.cid) || null, ctxNow.router || router);
        };
        rowBtn.addEventListener('click', openItem);
        rowBtn.addEventListener('keydown', (ev) => {
          if (ev.key === 'Enter' || ev.key === ' ') openItem(ev);
        });

        rowBtn.appendChild(titleSpan);
        rowBtn.appendChild(restoreBtn);
        detachedSecEl.appendChild(rowBtn);
      }
    }

    function applyTag(el, attr, val) {
      if (!el) return;
      let set = taggedAttrs.get(el);
      if (!set) {
        set = new Set();
        taggedAttrs.set(el, set);
      }
      set.add(attr);
      if (el.getAttribute(attr) !== val) el.setAttribute(attr, val);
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
        unmountDetachedSection();
        removeDetachButtons();
        clearAllTags();
        return;
      }

      const foldEmpty = cfg.sidebarFoldEmpty !== false;
      const pathname = typeof location !== 'undefined' ? String(location.pathname || '') : '';
      const activeCid = parseActiveCascadeId(pathname);
      const detachedList = readDetachedList(cfg);
      const detachedSet = new Set(detachedList);
      const lang = String(cfg.language || 'zh-CN').toLowerCase();
      const isZh = lang.startsWith('zh') || lang === 'yue';
      const { store, router } = findSidebarFiberContext();
      const titleToIdMap = buildUniqueTitleMapFromStore(store);
      rowByCid.clear();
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

      // 1. Top navigation active indicator (New Conversation / Automations / Customizations)
      const navContainer = document.querySelector?.('[data-testid="sidebar-navigation-items"]');
      if (navContainer && navContainer.querySelectorAll) {
        const navItems = Array.from(navContainer.querySelectorAll('a, button'));
        for (const item of navItems) {
          if (item.closest?.('.ag-cs-ext-sidebar-sec')) continue;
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

      // 2. Project groups, conversation tree hierarchy, active parent linkage, and empty folding
      const headers = document.querySelectorAll ? Array.from(document.querySelectorAll('button[data-testid="project-header"]')) : [];
      const occMap = new Map();
      const projectRowSet = new Set();

      for (const headerBtn of headers) {
        const key = computeHeaderKey(headerBtn, occMap);
        headerKeyByEl.set(headerBtn, key);

        const { mode, groupEl, headerSlot, bodySlots } = resolveProjectStructure(headerBtn);
        mark(groupEl, 'data-ag-cs-sb-group', '1');
        if (headerSlot && headerSlot !== groupEl) {
          mark(headerSlot, 'data-ag-cs-sb-header', '1');
        }

        const convoRows = [];
        for (const slot of bodySlots) {
          if (safeMatches(slot, '[data-testid="conversation-row-sidebar"]')) {
            convoRows.push(slot);
          }
          if (slot.querySelectorAll) {
            for (const r of slot.querySelectorAll('[data-testid="conversation-row-sidebar"]')) {
              convoRows.push(r);
            }
          }
        }

        if (convoRows.length > 0) {
          peekEmptyKeys.delete(key);
          const visibleRows = [];
          for (const row of convoRows) {
            projectRowSet.add(row);
            const rowCid = extractRowCascadeId(row, titleToIdMap);
            if (rowCid) rowByCid.set(rowCid, row);
            if (rowCid && detachedSet.has(rowCid)) {
              mark(row, 'data-ag-cs-sb-detached', '1');
              const wrapRow = safeClosest(row, '.agy-sidebar-row');
              if (wrapRow && wrapRow !== row && !wrapRow.querySelector?.('button[data-testid="project-header"]')) {
                mark(wrapRow, 'data-ag-cs-sb-detached', '1');
              }
              continue;
            }
            if (rowCid) ensureRowDetachButton(row, rowCid, isZh);
            visibleRows.push(row);
          }

          if (visibleRows.length > 0) {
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
            let groupHasActive = false;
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
          continue;
        }

        // Check if this project group is empty (no conversations, possibly showing empty placeholder)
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

      syncDetachedSection(detachedList, activeCid, store, router, isZh, projectRowSet);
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

        // Ensure group attributes reflect current DOM before checking empty state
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

    function destroy() {
      peekEmptyKeys.clear();
      rowByCid.clear();
      titleCache.clear();
      unmountDetachedSection();
      removeDetachButtons();
      clearAllTags();
    }

    return {
      ownSelector: '.ag-cs-detached-sec, .ag-cs-sb-detach-btn',
      sync,
      onClick,
      destroy,
    };
  }

  return {
    create,
    isEmptyPlaceholderText,
    parseActiveCascadeId,
    resolveProjectStructure,
    SB_ATTRS,
  };
});
