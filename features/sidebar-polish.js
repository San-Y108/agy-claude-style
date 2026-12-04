// Left Sidebar Polish, Empty-Project Folding & Universal Conversation Mover for AGY Claude Style.
// Enhances left sidebar hierarchy with zero forced synchronous layout reads:
// - Tags project groups, header wrappers, and expanded conversation tree containers
//   for tree guide lines and active parent-folder accent linkage.
// - Reliably detects active conversation ID across URL routes, [data-testid="conversation-view"],
//   React Fiber cascadeContext, and native selected attributes.
// - Hides "No conversations yet" / "还没有对话" placeholders by default when
//   sidebarFoldEmpty is enabled, while letting users click an empty project to
//   peek/collapse on demand and automatically clearing fold state once a chat exists.
// - Allows moving ANY conversation (workspace, general/no-workspace, or branched/forked)
//   freely between workspaces and the native non-workspace list:
//   * Never mounts inside a horizontal flex header row (fixes collapsed/flat workspace clipping).
//   * Enforces "Mount-Before-Hide" + General fallback so moved conversations NEVER vanish.
//   * Zero DOM mutations inside React-owned sidebar rows (uses body-mounted float button on native rows
//     and inline move + restore buttons on plugin-owned moved rows).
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
    'data-ag-cs-sb-group-mode',
    'data-ag-cs-sb-header',
    'data-ag-cs-sb-children',
    'data-ag-cs-sb-empty',
    'data-ag-cs-sb-empty-row',
    'data-ag-cs-sb-empty-body',
    'data-ag-cs-sb-folded',
    'data-ag-cs-sb-has-convos',
    'data-ag-cs-sb-has-moved',
    'data-ag-cs-sb-moved-collapsed',
    'data-ag-cs-sb-has-active',
    'data-ag-cs-sb-active',
    'data-ag-cs-sb-peek',
    'data-ag-cs-sb-nav-active',
    'data-ag-cs-sb-detached',
  ];

  const GENERAL_TARGET = '__general__';
  const DETACHED_STORAGE_KEY = 'agCsDetachedConvos.v1';
  const OVERRIDES_STORAGE_KEY = 'agCsConvoOverrides.v1';
  const META_STORAGE_KEY = 'agCsConvoMeta.v1';
  const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const UUID_IN_TEXT_RE = /([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i;
  const SAFE_ROW_PROP_KEYS = [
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
  ];

  const HORIZ_FLEX_CLASS_RE = /\b(?:flex-row|inline-flex|items-center|justify-between|grid-cols-)\b/;
  const FLEX_COL_CLASS_RE = /\bflex-col(?:umn)?\b/;
  const FLEX_CLASS_RE = /\bflex\b/;

  function isAppRootStore(s) {
    if (!s || typeof s.getState !== 'function') return false;
    try {
      const st = s.getState();
      return Boolean(
        st &&
          typeof st === 'object' &&
          ('trajectorySummaries' in st ||
            'cascadeTrajectorySummaries' in st ||
            'userStatus' in st ||
            'conversation' in st)
      );
    } catch {
      return false;
    }
  }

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

  function extractRowUuidFromProps(val, depth = 0) {
    if (!val || depth > 3) return '';
    if (typeof val === 'string') {
      const trimmed = val.trim();
      if (UUID_RE.test(trimmed)) return trimmed;
      const fromPath = parseCascadeIdFromHref(trimmed);
      if (looksLikeCascadeId(fromPath)) return fromPath;
      if (depth === 0 && trimmed.length <= 140) {
        const m = trimmed.match(UUID_IN_TEXT_RE);
        if (m) return m[1];
      }
      return '';
    }
    if (typeof val !== 'object') return '';
    if (val.$$typeof || val.nodeType || typeof val.getState === 'function' || Array.isArray(val)) return '';
    // Never read from global app/context/sidebar state objects
    if (val.store || val.routesByPath || val.cascadeContext || val.activeCascadeId || val.selectedCascadeId) {
      return '';
    }
    for (const k of SAFE_ROW_PROP_KEYS) {
      if (Object.prototype.hasOwnProperty.call(val, k)) {
        const hit = extractRowUuidFromProps(val[k], depth + 1);
        if (hit) return hit;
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
    const mFork = p.match(/\/forked\/[^/?#]+\/([^/?#]+)/);
    if (mFork && mFork[1]) return decodeURIComponent(mFork[1]);
    const mConvo = p.match(/\/c\/([^/?#]+)/);
    if (mConvo && mConvo[1]) return decodeURIComponent(mConvo[1]);
    const mBattle = p.match(/\/battle\/([^/?#]+)/);
    if (mBattle && mBattle[1]) return decodeURIComponent(mBattle[1]);
    return '';
  }

  function resolveActiveCascadeIdFromDomAndFiber(pathname, store = null) {
    const fromUrl = parseActiveCascadeId(pathname);
    if (fromUrl) return fromUrl;

    // Check Redux conversation slice (`conversation.convoState.cascadeId`)
    if (store && typeof store.getState === 'function') {
      try {
        const convoState = store.getState()?.conversation?.convoState;
        if (convoState && typeof convoState === 'object') {
          const stCid =
            (convoState.type === 'active' && convoState.cascadeId) ||
            convoState.parentConversationId ||
            convoState.cascadeId ||
            '';
          if (typeof stCid === 'string' && stCid.trim().length >= 8) {
            return stCid.trim();
          }
        }
      } catch {}
    }

    if (typeof document === 'undefined' || typeof document.querySelectorAll !== 'function') return '';

    // 1. Check main [data-testid="conversation-view"][data-cascade-id] (excluding subagent/side-question panes)
    const views = Array.from(document.querySelectorAll('[data-testid="conversation-view"][data-cascade-id]')).filter(
      (el) => !el.closest?.('[data-testid="subagent-tab-conversation"], [data-testid="side-question-tab-conversation"]')
    );
    for (const v of views) {
      try {
        if (typeof window !== 'undefined' && typeof window.getComputedStyle === 'function') {
          const st = window.getComputedStyle(v);
          if (st && (st.display === 'none' || st.visibility === 'hidden')) continue;
        }
      } catch {}
      const cid = String(v.getAttribute?.('data-cascade-id') || '').trim();
      if (cid) return cid;
    }
    if (views.length > 0) {
      const cid = String(views[0].getAttribute?.('data-cascade-id') || '').trim();
      if (cid) return cid;
    }

    // 2. Check React Fiber props & context dependencies on main conversation-view / agent-input-box
    const readObjCid = (v) => {
      if (!v || typeof v !== 'object') return '';
      const raw =
        v.cascadeContext?.state?.cascadeId ||
        v.cascadeContext?.state?.conversationId ||
        v.cascadeId ||
        v.conversationId ||
        v.trajectory?.cascadeId ||
        v.cascadeContext?.state?.agentStateProvider?.getState?.()?.conversationId ||
        v.agentStateProvider?.getState?.()?.conversationId ||
        '';
      return typeof raw === 'string' && raw.trim().length >= 8 ? raw.trim() : '';
    };

    const probeTargets = [
      document.querySelector?.('[data-testid="agent-input-box"]'),
      document.querySelector?.('[data-testid="conversation-view"]'),
    ].filter(Boolean);
    for (const el of probeTargets) {
      if (el.closest?.('[data-testid="subagent-tab-conversation"], [data-testid="side-question-tab-conversation"]')) {
        continue;
      }
      try {
        const fKey = Object.keys(el).find((k) => k.startsWith('__reactFiber$'));
        let cur = fKey ? el[fKey] : null;
        for (let hops = 0; cur && hops < 160; hops += 1) {
          const directHit = readObjCid(cur.memoizedProps) || readObjCid(cur.memoizedProps?.value);
          if (directHit) return directHit;
          for (let d = cur.dependencies && cur.dependencies.firstContext; d; d = d.next) {
            const ctxHit = readObjCid(d.memoizedValue);
            if (ctxHit) return ctxHit;
          }
          cur = cur.return;
        }
      } catch {}
    }

    return '';
  }

  function extractRowHref(row) {
    if (!row) return '';
    const anchor = safeMatches(row, 'a[href]') ? row : row.querySelector?.('a[href]');
    return String(anchor?.getAttribute?.('href') || '').trim();
  }

  function extractRowTitle(row) {
    if (!row) return '';
    const attrTitle = String(row.getAttribute?.('title') || '').trim();
    if (attrTitle && attrTitle.length <= 160) return attrTitle;
    try {
      const cloneText = String(row.textContent || '')
        .replace(/[\u200B-\u200D\uFEFF]/g, '')
        .replace(/\s+/g, ' ')
        .trim();
      if (cloneText) {
        const cleaned = cloneText
          .replace(/\s+(?:\d+\s*(?:[smhdw]|秒|分钟|小时|天|周|个月|年)前?|just\s*now|刚刚|刚才)$/i, '')
          .trim();
        return (cleaned || cloneText).slice(0, 96);
      }
    } catch {}
    return '';
  }

  function isContextOrContainerFiber(f, rowScopeEl) {
    if (!f) return true;
    // Stop at React Context Providers
    const v = f.memoizedProps?.value;
    if (v && typeof v === 'object' && (v.store || v.routesByPath || v.cascadeContext)) return true;
    // Stop immediately if we crossed into an ancestor DOM element outside this single row
    const sn = f.stateNode;
    if (sn && sn !== rowScopeEl && sn.nodeType === 1) {
      if (rowScopeEl && typeof rowScopeEl.contains === 'function' && !rowScopeEl.contains(sn)) {
        // Allow wrapper `.agy-sidebar-row` only if it holds at most 1 conversation row
        if (typeof sn.querySelectorAll === 'function') {
          if (sn.querySelectorAll('[data-testid="conversation-row-sidebar"]').length > 1) return true;
        }
        if (safeMatches(sn, '[data-testid="conversation-list-sidebar"], [data-testid="sidebar-split"]')) return true;
        if (!sn.classList?.contains?.('agy-sidebar-row')) return true;
      }
    }
    return false;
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

    const href = extractRowHref(row) || (parentRow && parentRow !== row ? extractRowHref(parentRow) : '');
    const fromHref = parseCascadeIdFromHref(href);
    if (fromHref) return fromHref;

    // Strictly row-scoped React Fiber lookup (up to 14 hops for Radix/Tooltip wrappers, bounded to this row)
    const rowScope = parentRow && !parentRow.querySelector?.('button[data-testid="project-header"]') ? parentRow : row;
    const probeEls = [row, row.firstElementChild, parentRow].filter(Boolean);
    const seenEls = new Set();
    for (const el of probeEls) {
      if (seenEls.has(el)) continue;
      seenEls.add(el);
      try {
        const fKey = Object.keys(el).find((k) => k.startsWith('__reactFiber$'));
        let f = fKey ? el[fKey] : null;
        for (let hops = 0; f && hops < 14; hops += 1) {
          if (hops > 0 && isContextOrContainerFiber(f, rowScope)) break;
          if (typeof f.key === 'string') {
            const keyHit = extractRowUuidFromProps(f.key, 0);
            if (keyHit) return keyHit;
          }
          const p = f.memoizedProps || f.pendingProps;
          if (p && typeof p === 'object') {
            const hit = extractRowUuidFromProps(p, 0);
            if (hit) return hit;
          }
          f = f.return;
        }
      } catch {}
    }

    // Safe fallback: exact unique title match from Redux trajectorySummaries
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

  function findSidebarFiberContext(cachedStore = null, cachedRouter = null) {
    let rootStore = isAppRootStore(cachedStore) ? cachedStore : null;
    let fallbackStore = cachedStore && typeof cachedStore.getState === 'function' ? cachedStore : null;
    let router = cachedRouter && typeof cachedRouter.navigate === 'function' ? cachedRouter : null;
    if (!router && typeof window !== 'undefined' && window.__TSR_ROUTER__ && typeof window.__TSR_ROUTER__.navigate === 'function') {
      router = window.__TSR_ROUTER__;
    }
    if (rootStore && router) return { store: rootStore, router };
    if (typeof document === 'undefined') return { store: rootStore || fallbackStore, router };

    const inspectFiber = (f) => {
      if (!f) return;
      const p = f.memoizedProps;
      if (p && typeof p === 'object') {
        if (p.store && typeof p.store.getState === 'function') {
          if (isAppRootStore(p.store)) rootStore = rootStore || p.store;
          else if (!fallbackStore) fallbackStore = p.store;
        }
        const v = p.value;
        if (v && typeof v === 'object') {
          if (v.store && typeof v.store.getState === 'function') {
            if (isAppRootStore(v.store)) rootStore = rootStore || v.store;
            else if (!fallbackStore) fallbackStore = v.store;
          }
          if (!router && typeof v.navigate === 'function' && v.routesByPath) router = v;
        }
      }
      for (let d = f.dependencies && f.dependencies.firstContext; d; d = d.next) {
        const mv = d.memoizedValue;
        if (!mv || typeof mv !== 'object') continue;
        if (mv.store && typeof mv.store.getState === 'function') {
          if (isAppRootStore(mv.store)) rootStore = rootStore || mv.store;
          else if (!fallbackStore) fallbackStore = mv.store;
        }
        if (!router && typeof mv.navigate === 'function' && mv.routesByPath) router = mv;
      }
    };

    const anchors = [
      document.querySelector?.('[data-testid="conversation-list-sidebar"]'),
      document.querySelector?.('[data-testid="sidebar-navigation-items"]'),
      document.querySelector?.('[data-testid="agent-input-box"]'),
      document.querySelector?.('[data-testid="conversation-view"]'),
      document.getElementById?.('root')?.firstElementChild,
    ].filter(Boolean);

    for (const el of anchors) {
      try {
        const fKey = Object.keys(el).find((k) => k.startsWith('__reactFiber$'));
        let cur = fKey ? el[fKey] : null;
        for (let hops = 0; cur && hops < 260; hops += 1) {
          inspectFiber(cur);
          if (rootStore && router) return { store: rootStore, router };
          cur = cur.return;
        }
      } catch {}
    }

    // Downward fallback from #root container fiber (mirrors branch-edit & extensions-dock)
    if (!rootStore || !router) {
      try {
        const rootEl = document.getElementById?.('root') || document.body?.firstElementChild;
        const rKey = rootEl && Object.keys(rootEl).find((k) => k.startsWith('__reactFiber$') || k.startsWith('__reactContainer$'));
        if (rKey && rootEl[rKey]) {
          const seen = new Set();
          const stack = [rootEl[rKey]];
          let steps = 0;
          while (stack.length && steps < 4000 && (!rootStore || !router)) {
            steps += 1;
            const f = stack.pop();
            if (!f || seen.has(f)) continue;
            seen.add(f);
            inspectFiber(f);
            if (f.child) stack.push(f.child);
            if (f.sibling) stack.push(f.sibling);
          }
        }
      } catch {}
    }

    return { store: rootStore || fallbackStore, router };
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
    if (hiddenRowEl && hiddenRowEl.isConnected) {
      const clickTarget =
        (safeMatches(hiddenRowEl, 'a[href], button, [role="button"]') ? hiddenRowEl : null) ||
        hiddenRowEl.querySelector?.('a[href], [role="button"]') ||
        hiddenRowEl;
      if (clickTarget && typeof clickTarget.click === 'function') {
        try {
          clickTarget.click();
          return true;
        } catch {}
      }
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
      } catch {
        try {
          router.navigate({ to: href && href.startsWith('/') ? href : `/c/${encodeURIComponent(id)}` });
          return true;
        } catch {}
      }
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

  function isRowActive(row, activeCid, knownRowCid = '') {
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
      if (knownRowCid && knownRowCid === activeCid) return true;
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

  function isInlineHeaderControl(node) {
    if (!node || node.nodeType !== 1) return false;
    const tag = String(node.tagName || '').toUpperCase();
    if (tag === 'BUTTON' || tag === 'SVG' || tag === 'SPAN') return true;
    if (node.getAttribute?.('role') === 'button') return true;
    if (node.classList?.contains?.('agy-row-actions')) return true;
    const tid = String(node.getAttribute?.('data-testid') || '').toLowerCase();
    if (tid && /(?:new|add|create|more|menu|action)/.test(tid)) return true;
    // Small wrapper holding only buttons/icons (e.g. trailing action bar on project header row)
    if (
      node.querySelector?.('button, [role="button"]') &&
      !node.querySelector?.('[data-testid="conversation-row-sidebar"], a[href*="/c/"], a[href*="/forked/"]') &&
      !findEmptyRowElement(node)
    ) {
      return true;
    }
    return false;
  }

  // Detects whether `el` is a single horizontal header bar (e.g. `.agy-sidebar-row.flex.items-center`)
  // rather than a vertical project group container. Prevents mounting `.ag-cs-detached-sec` horizontally
  // inside a 28px header flex row when a workspace is collapsed or rendered via flat siblings!
  function isHorizontalHeaderWrapper(el, headerBtn) {
    if (!el || el === headerBtn) return true;
    if (el.classList?.contains?.('agy-sidebar-row')) return true;

    const cls = typeof el.className === 'string' ? el.className : '';
    if (cls) {
      if (FLEX_COL_CLASS_RE.test(cls)) return false;
      if (HORIZ_FLEX_CLASS_RE.test(cls) || FLEX_CLASS_RE.test(cls)) return true;
    }

    try {
      if (typeof window !== 'undefined' && typeof window.getComputedStyle === 'function') {
        const cs = window.getComputedStyle(el);
        if (cs) {
          const disp = String(cs.display || '');
          const dir = String(cs.flexDirection || '');
          if ((disp === 'flex' || disp === 'inline-flex') && !dir.startsWith('column')) {
            return true;
          }
        }
      }
    } catch {}

    // If `el` contains conversation rows or an empty-placeholder body, it IS a vertical group
    if (
      el.querySelector?.('[data-testid="conversation-row-sidebar"], a[href*="/c/"], a[href*="/forked/"]') ||
      findEmptyRowElement(el)
    ) {
      return false;
    }

    // Check direct children other than the child containing `headerBtn` and our `.ag-cs-detached-sec`
    const children = Array.from(el.children || []).filter((ch) => !ch.classList?.contains?.('ag-cs-detached-sec'));
    const otherChildren = children.filter((ch) => ch !== headerBtn && !ch.contains?.(headerBtn));
    if (otherChildren.length > 0 && otherChildren.every(isInlineHeaderControl)) {
      return true;
    }
    // Single-level wrapper directly around `<button data-testid="project-header">` with no body siblings:
    // if `el.parentElement` exists and `el === headerBtn.parentElement` with only `headerBtn` inside,
    // check if `el.parentElement` directly holds multiple `project-header`s (flat list of wrapped header buttons)
    if (otherChildren.length === 0 && el === headerBtn.parentElement && el.parentElement) {
      const siblingHeaders = el.parentElement.querySelectorAll
        ? el.parentElement.querySelectorAll('button[data-testid="project-header"]').length
        : 0;
      if (siblingHeaders > 1) return true;
    }

    return false;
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

    // Skip our own mounted group nodes so flat/grouped detection never oscillates across syncs
    let nextSib = cand.nextElementSibling;
    while (nextSib && nextSib.classList?.contains?.('ag-cs-detached-sec')) {
      nextSib = nextSib.nextElementSibling;
    }
    const flatFollowingSibling =
      nextSib &&
      !isHeaderBoundaryNode(nextSib) &&
      (safeMatches(nextSib, '[data-testid="conversation-row-sidebar"]') ||
        Boolean(nextSib.querySelector?.('[data-testid="conversation-row-sidebar"]')) ||
        Boolean(findEmptyRowElement(nextSib)));

    if (cand !== headerBtn && !flatFollowingSibling && !isHorizontalHeaderWrapper(cand, headerBtn)) {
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
      .replace(/[\u200B-\u200D\uFEFF]/g, '')
      .replace(/\s+/g, ' ')
      .trim();
    const id = String(
      headerBtn?.getAttribute?.('data-project-id') ||
        label ||
        headerBtn?.getAttribute?.('title') ||
        headerBtn?.getAttribute?.('aria-label') ||
        ''
    )
      .replace(/[\u200B-\u200D\uFEFF]/g, '')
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

  function findInteractiveSidebarRow(target, cidByRow) {
    if (!target || !target.closest) return null;
    const direct = safeClosest(target, '[data-testid="conversation-row-sidebar"]');
    if (direct && direct.closest?.('[data-testid="conversation-list-sidebar"]')) return direct;
    const linkRow = safeClosest(target, 'a[href*="/forked/"], a[href*="/c/"]');
    if (linkRow && linkRow.closest?.('[data-testid="conversation-list-sidebar"]') && !linkRow.closest?.('[data-testid="sidebar-navigation-items"]')) {
      const host = safeClosest(linkRow, '.agy-sidebar-row') || linkRow;
      if (cidByRow?.has?.(host)) return host;
      return linkRow;
    }
    const wrapRow = safeClosest(target, '.agy-sidebar-row');
    if (wrapRow && wrapRow.closest?.('[data-testid="conversation-list-sidebar"]') && !wrapRow.querySelector?.('button[data-testid="project-header"]')) {
      const inner = wrapRow.querySelector?.('[data-testid="conversation-row-sidebar"]');
      if (inner) return inner;
      if (cidByRow?.has?.(wrapRow)) return wrapRow;
    }
    return null;
  }

  function create(ctx) {
    const peekEmptyKeys = new Set();
    const collapsedMovedWs = new Set(); // Workspace IDs whose moved-in conversations were manually collapsed
    const taggedAttrs = new Map();
    const headerKeyByEl = new WeakMap();
    const wsIdByHeaderEl = new WeakMap();
    const rowByCid = new Map();
    const cidByRow = new WeakMap();
    const nativeTargetByCid = new Map();
    const hrefByCid = new Map();
    const titleCache = new Map();
    const mountedGroups = new Map(); // targetKey -> { el, sig }
    let latestWorkspaces = []; // [{ id, label }]
    let cachedStore = null;
    let cachedRouter = null;
    let lastAutoRevealedActiveCid = '';
    let metaDirty = false;
    let moveMenuEl = null;
    let moveMenuOutsideBound = false;
    let floatBtnEl = null;
    let floatTarget = null; // { row, cid, nativeTarget }
    let floatHideTimer = null;

    // Hydrate persisted conversation title/href metadata so moved conversations keep real titles across reloads
    try {
      if (typeof localStorage !== 'undefined') {
        const savedMeta = JSON.parse(localStorage.getItem(META_STORAGE_KEY) || '{}');
        if (savedMeta && typeof savedMeta === 'object') {
          for (const [cid, entry] of Object.entries(savedMeta)) {
            if (!cid || !entry || typeof entry !== 'object') continue;
            if (typeof entry.t === 'string' && entry.t) titleCache.set(cid, entry.t);
            if (typeof entry.h === 'string' && entry.h) hrefByCid.set(cid, entry.h);
            if (typeof entry.n === 'string' && entry.n) nativeTargetByCid.set(cid, entry.n);
          }
        }
      }
    } catch {}

    function flushMetaCache(overrides) {
      if (!metaDirty || typeof localStorage === 'undefined') return;
      metaDirty = false;
      try {
        const out = {};
        const keepIds = new Set(Object.keys(overrides || {}));
        for (const cid of titleCache.keys()) {
          if (keepIds.size < 200) keepIds.add(cid);
        }
        let count = 0;
        for (const cid of keepIds) {
          if (count >= 200) break;
          const t = titleCache.get(cid) || '';
          const h = hrefByCid.get(cid) || '';
          const n = nativeTargetByCid.get(cid) || '';
          if (t || h || n) {
            out[cid] = { ...(t ? { t } : {}), ...(h ? { h } : {}), ...(n ? { n } : {}) };
            count += 1;
          }
        }
        localStorage.setItem(META_STORAGE_KEY, JSON.stringify(out));
      } catch {}
    }

    function recordConvoMeta(cid, title, href, nativeTarget) {
      if (!cid) return;
      if (title && titleCache.get(cid) !== title) {
        titleCache.set(cid, title);
        metaDirty = true;
      }
      if (href && hrefByCid.get(cid) !== href) {
        hrefByCid.set(cid, href);
        metaDirty = true;
      }
      if (nativeTarget && nativeTargetByCid.get(cid) !== nativeTarget) {
        nativeTargetByCid.set(cid, nativeTarget);
        metaDirty = true;
      }
    }

    function readOverrides(cfg) {
      const cfgMap = cfg?.conversationWorkspaceOverrides;
      const hasExplicitMap = cfgMap && typeof cfgMap === 'object' && !Array.isArray(cfgMap);
      const map = {};

      if (hasExplicitMap && Object.keys(cfgMap).length > 0) {
        for (const [k, v] of Object.entries(cfgMap)) {
          const cid = String(k || '').trim();
          const tgt = String(v || '').trim();
          if (cid && tgt) map[cid] = tgt;
        }
        return map;
      }

      if (!hasExplicitMap) {
        try {
          if (typeof localStorage !== 'undefined') {
            const raw = JSON.parse(localStorage.getItem(OVERRIDES_STORAGE_KEY) || '{}');
            if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
              for (const [k, v] of Object.entries(raw)) {
                const cid = String(k || '').trim();
                const tgt = String(v || '').trim();
                if (cid && tgt) map[cid] = tgt;
              }
              if (Object.keys(map).length > 0) return map;
            }
          }
        } catch {}
      }

      // Migrate legacy detachedConversations only if present and non-empty
      if (Array.isArray(cfg?.detachedConversations) && cfg.detachedConversations.length > 0) {
        for (const raw of cfg.detachedConversations) {
          const id = String(raw || '').trim();
          if (id) map[id] = GENERAL_TARGET;
        }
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
      try {
        if (typeof localStorage !== 'undefined') {
          localStorage.setItem(OVERRIDES_STORAGE_KEY, JSON.stringify(clean));
          localStorage.removeItem(DETACHED_STORAGE_KEY);
        }
      } catch {}
      const cfg = ctx.getCfg ? ctx.getCfg() : {};
      if (typeof ctx.saveSetting === 'function') {
        ctx.saveSetting('conversationWorkspaceOverrides', clean);
        if (Array.isArray(cfg?.detachedConversations) && cfg.detachedConversations.length > 0) {
          ctx.saveSetting('detachedConversations', []);
        }
      }
      ctx.scheduleSync?.();
    }

    function moveConversation(cid, targetKey, nativeTarget) {
      const id = String(cid || '').trim();
      if (!id) return;
      const cfg = ctx.getCfg ? ctx.getCfg() : {};
      const cur = readOverrides(cfg);
      const next = { ...cur };
      const knownNative = nativeTarget || nativeTargetByCid.get(id) || '';
      if (!targetKey || (knownNative && targetKey === knownNative)) {
        delete next[id];
      } else {
        next[id] = targetKey;
        // Always expand the destination workspace so the newly moved conversation is immediately visible!
        collapsedMovedWs.delete(targetKey);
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
      const knownNative = nativeTarget || nativeTargetByCid.get(cid) || '';
      const currentLoc = overrides[cid] || knownNative || GENERAL_TARGET;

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
        const icSpan = document.createElement('span');
        icSpan.className = 'ag-cs-sb-move-ic';
        icSpan.setAttribute('aria-hidden', 'true');
        icSpan.innerHTML = iconSvg;
        const lblSpan = document.createElement('span');
        lblSpan.className = 'ag-cs-sb-move-lbl';
        lblSpan.textContent = label;
        const chkSpan = document.createElement('span');
        chkSpan.className = 'ag-cs-sb-move-chk';
        chkSpan.setAttribute('aria-hidden', 'true');
        chkSpan.textContent = active ? '✓' : '';
        item.appendChild(icSpan);
        item.appendChild(lblSpan);
        item.appendChild(chkSpan);
        item.addEventListener('pointerdown', (ev) => ev.stopPropagation());
        item.addEventListener('click', (ev) => {
          ev.preventDefault();
          ev.stopPropagation();
          closeMoveMenu();
          hideFloatMoveBtn(true);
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
        onSelect: () => moveConversation(cid, GENERAL_TARGET, knownNative),
      });

      const wsOptions = [...latestWorkspaces];
      // Ensure currently assigned workspace is always listed even if its header isn't mounted
      if (hasOverride && currentLoc !== GENERAL_TARGET && !wsOptions.some((w) => w.id === currentLoc)) {
        wsOptions.unshift({ id: currentLoc, label: currentLoc });
      }

      if (wsOptions.length > 0) {
        addSep();
        for (const ws of wsOptions) {
          addItem({
            label: ws.label,
            iconSvg: folderIcon,
            active: currentLoc === ws.id,
            onSelect: () => moveConversation(cid, ws.id, knownNative),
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
          onSelect: () => moveConversation(cid, '', knownNative),
        });
      }

      document.body?.appendChild(menu);
      moveMenuEl = menu;

      try {
        const vw = window.innerWidth || 1280;
        const vh = window.innerHeight || 800;
        const rect = anchorEl?.getBoundingClientRect?.();
        let left = clientPos ? clientPos.x : rect ? rect.right + 6 : 240;
        let top = clientPos ? clientPos.y : rect ? rect.top : 120;
        const mw = menu.offsetWidth || 210;
        const mh = menu.offsetHeight || 180;
        if (left + mw > vw - 10) left = Math.max(10, rect ? rect.left - mw - 6 : vw - mw - 10);
        if (top + mh > vh - 10) top = Math.max(10, vh - mh - 10);
        menu.style.left = `${Math.round(left)}px`;
        menu.style.top = `${Math.round(top)}px`;
      } catch {}

      if (typeof document.addEventListener === 'function' && !moveMenuOutsideBound) {
        document.addEventListener('pointerdown', onOutsideMenuPointer, true);
        moveMenuOutsideBound = true;
      }
    }

    const MOVE_ARROWS_SVG =
      '<svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2.5 5.5h9.5m0 0L9.5 3m2.5 2.5L9.5 8"/><path d="M13.5 10.5H4m0 0L6.5 8M4 10.5L6.5 13"/></svg>';

    // Single body-mounted floating hover button for React-owned native sidebar rows (ZERO mutations inside native rows)
    function ensureFloatMoveBtn() {
      if (floatBtnEl || typeof document === 'undefined' || typeof document.createElement !== 'function') return floatBtnEl;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'ag-cs-sb-float-move-btn';
      btn.setAttribute('data-ag-no-i18n', '');
      btn.innerHTML = MOVE_ARROWS_SVG;
      btn.addEventListener('pointerenter', () => {
        if (floatHideTimer) {
          clearTimeout(floatHideTimer);
          floatHideTimer = null;
        }
      });
      btn.addEventListener('pointerleave', () => hideFloatMoveBtn(false));
      btn.addEventListener('pointerdown', (ev) => ev.stopPropagation());
      btn.addEventListener('click', (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        if (typeof ev.stopImmediatePropagation === 'function') ev.stopImmediatePropagation();
        if (!floatTarget || !floatTarget.cid) return;
        const cfg = ctx.getCfg ? ctx.getCfg() : {};
        const lang = String(cfg.language || 'zh-CN').toLowerCase();
        openMoveMenu(btn, floatTarget.cid, floatTarget.nativeTarget, lang.startsWith('zh') || lang === 'yue');
      });
      document.body?.appendChild(btn);
      floatBtnEl = btn;
      return btn;
    }

    function hideFloatMoveBtn(immediate = false) {
      if (floatHideTimer) {
        clearTimeout(floatHideTimer);
        floatHideTimer = null;
      }
      if (moveMenuEl && !immediate) return;
      const doHide = () => {
        floatHideTimer = null;
        if (moveMenuEl && !immediate) return;
        if (floatBtnEl) floatBtnEl.classList.remove('is-show');
        floatTarget = null;
      };
      if (immediate) doHide();
      else floatHideTimer = setTimeout(doHide, 160);
    }

    function positionFloatMoveBtn(row, cid, nativeTarget) {
      const btn = ensureFloatMoveBtn();
      if (!btn || !row || !cid) return;
      if (floatHideTimer) {
        clearTimeout(floatHideTimer);
        floatHideTimer = null;
      }
      const rect = row.getBoundingClientRect?.();
      if (!rect || rect.width <= 0 || rect.height <= 0) {
        hideFloatMoveBtn(true);
        return;
      }
      floatTarget = { row, cid, nativeTarget };
      const cfg = ctx.getCfg ? ctx.getCfg() : {};
      const lang = String(cfg.language || 'zh-CN').toLowerCase();
      const isZh = lang.startsWith('zh') || lang === 'yue';
      const lbl = isZh ? '移动到其他工作区 / 普通对话' : 'Move to workspace / General';
      if (btn.title !== lbl) {
        btn.title = lbl;
        btn.setAttribute('aria-label', lbl);
      }
      // Position to the left of native trailing `...` action icon (~30px from right edge of row)
      const x = Math.max(8, Math.round(rect.right - 30));
      const y = Math.round(rect.top + (rect.height - 20) / 2);
      btn.style.left = `${x}px`;
      btn.style.top = `${y}px`;
      btn.classList.add('is-show');
    }

    let lastHoverSyncAt = 0;

    function onSidebarPointerOver(ev) {
      if (ctx.isDestroyed && ctx.isDestroyed()) return;
      const cfg = ctx.getCfg ? ctx.getCfg() : {};
      if (cfg.sidebarRestyle === false) return;
      const t = ev?.target;
      if (!t || !t.closest) return;
      if (t.closest('.ag-cs-sb-float-move-btn, .ag-cs-sb-move-menu')) return;

      // Plugin-owned moved rows already carry inline Move + Restore buttons — hide floating button cleanly
      if (safeClosest(t, '.ag-cs-detached-row')) {
        hideFloatMoveBtn(true);
        return;
      }

      const row = findInteractiveSidebarRow(t, cidByRow);
      if (row) {
        let cid = cidByRow.get(row) || '';
        if (!cid && Date.now() - lastHoverSyncAt > 400) {
          lastHoverSyncAt = Date.now();
          sync();
          cid = cidByRow.get(row) || '';
        }
        if (cid) {
          positionFloatMoveBtn(row, cid, nativeTargetByCid.get(cid) || '');
          return;
        }
      }

      if (!t.closest('[data-testid="conversation-list-sidebar"]')) {
        hideFloatMoveBtn(false);
      } else if (floatTarget && !floatTarget.row?.contains?.(t)) {
        hideFloatMoveBtn(false);
      }
    }

    function onSidebarScroll() {
      if (floatBtnEl && floatBtnEl.classList.contains('is-show')) {
        hideFloatMoveBtn(true);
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

    function findNativeNonWorkspaceTarget(projectRowSet) {
      if (typeof document === 'undefined' || !document.querySelector) return null;
      const sidebar = document.querySelector('[data-testid="conversation-list-sidebar"]') || document;
      const allRows = sidebar.querySelectorAll
        ? Array.from(sidebar.querySelectorAll('[data-testid="conversation-row-sidebar"]'))
        : [];
      for (const r of allRows) {
        if (!r || projectRowSet.has(r)) continue;
        if (r.closest?.('.ag-cs-detached-sec')) continue;
        // Keep anchoring to the native General list container even when `r` itself is detached/hidden,
        // so the General target container NEVER jumps between sync passes!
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
          let next = sh.nextElementSibling;
          while (next && next.classList?.contains?.('ag-cs-detached-sec')) {
            next = next.nextElementSibling;
          }
          if (next && !isHeaderBoundaryNode(next)) {
            const firstReal = Array.from(next.children || []).find((c) => !c.classList?.contains?.('ag-cs-detached-sec')) || null;
            return { parent: next, before: firstReal };
          }
          if (sh.parentElement) {
            return { parent: sh.parentElement, after: sh };
          }
        }
      }

      const navItems = document.querySelector('[data-testid="sidebar-navigation-items"]');
      if (navItems && navItems.parentElement) {
        const host = navItems.parentElement;
        const extSec = host.querySelector?.(':scope > .ag-cs-ext-sidebar-sec') || null;
        return { parent: host, after: extSec || navItems };
      }

      if (sidebar !== document && sidebar.firstElementChild) {
        return { parent: sidebar, before: null };
      }
      return null;
    }

    function placeElementIdempotently(el, host, anchor) {
      if (!el || !host) return false;
      if (anchor?.after) {
        const afterEl = anchor.after;
        if (afterEl.parentElement !== host) return false;
        if (el.parentElement === host && afterEl.nextSibling === el) return true;
        try {
          host.insertBefore(el, afterEl.nextSibling);
          return el.parentElement === host;
        } catch {
          return false;
        }
      }
      const beforeEl = anchor?.before || null;
      if (beforeEl && beforeEl.parentElement === host && beforeEl !== el) {
        if (el.parentElement === host && el.nextSibling === beforeEl) return true;
        try {
          host.insertBefore(el, beforeEl);
          return el.parentElement === host;
        } catch {
          return false;
        }
      }
      if (el.parentElement === host && el.nextSibling === null) return true;
      try {
        host.appendChild(el);
        return el.parentElement === host;
      } catch {
        return false;
      }
    }

    function renderMovedGroup(targetKey, host, anchor, itemEntries, activeCid, store, router, isZh, inWorkspace) {
      if (!host || !Array.isArray(itemEntries) || itemEntries.length === 0) {
        return { mounted: false, hasActive: false };
      }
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
      const placed = placeElementIdempotently(el, host, anchor);
      if (!placed) {
        return { mounted: false, hasActive: false };
      }

      const items = itemEntries.map((spec) => {
        const cid = typeof spec === 'string' ? spec : spec.cid;
        const badgeLabel = typeof spec === 'object' && spec.badge ? String(spec.badge) : '';
        const hiddenRow = rowByCid.get(cid) || null;
        const liveTitle =
          (hiddenRow ? extractRowTitle(hiddenRow) : '') ||
          readSummaryTitleFromStore(store, cid) ||
          titleCache.get(cid) ||
          (isZh ? `对话 ${cid.slice(0, 8)}` : `Chat ${cid.slice(0, 8)}`);
        if (liveTitle && !liveTitle.startsWith('对话 ') && !liveTitle.startsWith('Chat ')) {
          recordConvoMeta(cid, liveTitle, '', '');
        }
        const savedHref = hrefByCid.get(cid) || '';
        return {
          cid,
          title: liveTitle,
          badge: badgeLabel,
          isFork: savedHref.includes('/forked/'),
          active: Boolean(activeCid && activeCid === cid),
          nativeTarget: nativeTargetByCid.get(cid) || '',
        };
      });

      const hasActive = items.some((x) => x.active);
      const sig = `${isZh ? 'zh' : 'en'}|${inWorkspace ? 'w' : 'g'}|${items
        .map((x) => `${x.cid}:${x.active ? 1 : 0}:${x.isFork ? 1 : 0}:${x.badge}:${x.title}`)
        .join('|')}`;
      if (sig === entry.sig) return { mounted: true, hasActive };
      entry.sig = sig;

      el.textContent = '';

      const forkMiniSvg =
        '<svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="4.5" cy="4" r="1.6"/><circle cx="11.5" cy="4" r="1.6"/><circle cx="8" cy="12" r="1.6"/><path d="M4.5 5.6v1.2a2 2 0 002 2h3a2 2 0 002-2V5.6"/><path d="M8 8.8v1.6"/></svg>';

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
        rowBtn.title = item.badge ? `${item.title} (${item.badge})` : item.title;

        if (item.isFork) {
          const icSpan = document.createElement('span');
          icSpan.className = 'ag-cs-detached-icon';
          icSpan.innerHTML = forkMiniSvg;
          rowBtn.appendChild(icSpan);
        }

        const titleSpan = document.createElement('span');
        titleSpan.className = 'ag-cs-detached-title';
        titleSpan.textContent = item.title;
        rowBtn.appendChild(titleSpan);

        if (item.badge) {
          const badgeSpan = document.createElement('span');
          badgeSpan.className = 'ag-cs-detached-ws-pill';
          badgeSpan.textContent = item.badge;
          rowBtn.appendChild(badgeSpan);
        }

        const actionsWrap = document.createElement('div');
        actionsWrap.className = 'ag-cs-detached-actions';

        const moveBtn = document.createElement('button');
        moveBtn.type = 'button';
        moveBtn.className = 'ag-cs-detached-act ag-cs-detached-move';
        const moveLbl = isZh ? '切换工作区 / 普通对话' : 'Switch workspace / General';
        moveBtn.title = moveLbl;
        moveBtn.setAttribute('aria-label', moveLbl);
        moveBtn.innerHTML = MOVE_ARROWS_SVG;
        moveBtn.addEventListener('pointerdown', (ev) => ev.stopPropagation());
        moveBtn.addEventListener('click', (ev) => {
          ev.preventDefault();
          ev.stopPropagation();
          const cfgNow = ctx.getCfg ? ctx.getCfg() : {};
          const langNow = String(cfgNow.language || 'zh-CN').toLowerCase();
          openMoveMenu(
            moveBtn,
            item.cid,
            nativeTargetByCid.get(item.cid) || item.nativeTarget,
            langNow.startsWith('zh') || langNow === 'yue'
          );
        });

        const restoreBtn = document.createElement('button');
        restoreBtn.type = 'button';
        restoreBtn.className = 'ag-cs-detached-act ag-cs-detached-restore';
        const restoreLbl = isZh ? '恢复默认位置' : 'Restore original';
        restoreBtn.title = restoreLbl;
        restoreBtn.setAttribute('aria-label', restoreLbl);
        restoreBtn.innerHTML =
          '<svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 7h7a3 3 0 010 6H7"/><path d="M6 4L3 7l3 3"/></svg>';
        restoreBtn.addEventListener('pointerdown', (ev) => ev.stopPropagation());
        restoreBtn.addEventListener('click', (ev) => {
          ev.preventDefault();
          ev.stopPropagation();
          hideFloatMoveBtn(true);
          moveConversation(item.cid, '', nativeTargetByCid.get(item.cid) || item.nativeTarget);
        });

        actionsWrap.appendChild(moveBtn);
        actionsWrap.appendChild(restoreBtn);
        rowBtn.appendChild(actionsWrap);

        const openItem = (ev) => {
          if (ev.target && ev.target.closest?.('.ag-cs-detached-actions')) return;
          ev.preventDefault();
          ev.stopPropagation();
          const ctxNow = findSidebarFiberContext(cachedStore, cachedRouter);
          if (ctxNow.store) cachedStore = ctxNow.store;
          if (ctxNow.router) cachedRouter = ctxNow.router;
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

        el.appendChild(rowBtn);
      }

      return { mounted: true, hasActive };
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
        hideFloatMoveBtn(true);
        unmountAllMovedGroups();
        clearAllTags();
        return;
      }

      const foldEmpty = cfg.sidebarFoldEmpty !== false;
      const pathname = typeof location !== 'undefined' ? String(location.pathname || '') : '';
      const { store, router } = findSidebarFiberContext(cachedStore, cachedRouter);
      if (store) cachedStore = store;
      if (router) cachedRouter = router;
      let activeCid = resolveActiveCascadeIdFromDomAndFiber(pathname, store);
      const overrides = readOverrides(cfg);
      const lang = String(cfg.language || 'zh-CN').toLowerCase();
      const isZh = lang.startsWith('zh') || lang === 'yue';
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

      // 2. Discover all project groups and native rows, and validate UUID uniqueness
      const headers = document.querySelectorAll ? Array.from(document.querySelectorAll('button[data-testid="project-header"]')) : [];
      const occMap = new Map();
      const projectRowSet = new Set();
      const projectEntries = [];
      const seenWsIds = new Set();
      const rawRowRecords = []; // { row, rawCid, nativeTarget }
      const cidCounts = new Map();
      latestWorkspaces = [];

      for (const headerBtn of headers) {
        const key = computeHeaderKey(headerBtn, occMap);
        headerKeyByEl.set(headerBtn, key);

        const wsIdent = extractWorkspaceIdentity(headerBtn);
        wsIdByHeaderEl.set(headerBtn, wsIdent.id);
        if (wsIdent.id && !seenWsIds.has(wsIdent.id)) {
          seenWsIds.add(wsIdent.id);
          latestWorkspaces.push(wsIdent);
        }

        const { mode, groupEl, headerSlot, bodySlots } = resolveProjectStructure(headerBtn);
        mark(groupEl, 'data-ag-cs-sb-group', '1');
        mark(groupEl, 'data-ag-cs-sb-group-mode', mode);
        if (headerSlot && headerSlot !== groupEl) {
          mark(headerSlot, 'data-ag-cs-sb-header', '1');
        }

        const convoRows = [];
        for (const slot of bodySlots) {
          for (const r of collectRowsInContainer(slot)) {
            convoRows.push(r);
            projectRowSet.add(r);
            const rawCid = extractRowCascadeId(r, titleToIdMap);
            rawRowRecords.push({ row: r, rawCid, nativeTarget: wsIdent.id });
            if (rawCid) cidCounts.set(rawCid, (cidCounts.get(rawCid) || 0) + 1);
          }
        }

        projectEntries.push({
          key,
          wsId: wsIdent.id,
          headerBtn,
          mode,
          groupEl,
          headerSlot,
          bodySlots,
          convoRows,
        });
      }

      const generalRows = [];
      const sidebarRoot = document.querySelector?.('[data-testid="conversation-list-sidebar"]') || null;
      if (sidebarRoot) {
        const allSidebarRows = collectRowsInContainer(sidebarRoot);
        for (const row of allSidebarRows) {
          if (projectRowSet.has(row)) continue;
          const rawCid = extractRowCascadeId(row, titleToIdMap);
          generalRows.push(row);
          rawRowRecords.push({ row, rawCid, nativeTarget: GENERAL_TARGET });
          if (rawCid) cidCounts.set(rawCid, (cidCounts.get(rawCid) || 0) + 1);
        }
      }

      // Uniqueness safety gate: reject any CID matched by >1 DOM row so ambiguous IDs can NEVER corrupt the sidebar
      for (const rec of rawRowRecords) {
        const safeCid = rec.rawCid && cidCounts.get(rec.rawCid) === 1 ? rec.rawCid : '';
        if (safeCid) {
          cidByRow.set(rec.row, safeCid);
          rowByCid.set(safeCid, rec.row);
          const h = extractRowHref(rec.row);
          const t = extractRowTitle(rec.row);
          recordConvoMeta(safeCid, t, h, rec.nativeTarget);
          // Fallback activeCid detection if native row carries `data-selected="true"`
          if (!activeCid && isRowActive(rec.row, '')) {
            activeCid = safeCid;
          }
        } else {
          cidByRow.delete(rec.row);
        }
      }

      // Auto-reveal workspace if the newly switched active conversation lives inside it
      if (activeCid && activeCid !== lastAutoRevealedActiveCid) {
        lastAutoRevealedActiveCid = activeCid;
        const activeTarget = overrides[activeCid];
        if (activeTarget && activeTarget !== GENERAL_TARGET) {
          collapsedMovedWs.delete(activeTarget);
        }
      }

      // Group overrides by targetKey (with resilient fallback if workspace header gained/lost a trailing numeric badge)
      const exactWsIds = new Set(projectEntries.map((p) => p.wsId).filter(Boolean));
      const strippedWsMap = new Map();
      const strippedDupes = new Set();
      for (const p of projectEntries) {
        if (!p.wsId) continue;
        const base = p.wsId.replace(/\s+\d+$/, '').trim();
        if (!base || base === p.wsId) continue;
        if (strippedDupes.has(base)) continue;
        if (strippedWsMap.has(base)) {
          strippedWsMap.delete(base);
          strippedDupes.add(base);
        } else {
          strippedWsMap.set(base, p.wsId);
        }
      }
      const resolveTargetWsId = (tgt) => {
        if (!tgt || tgt === GENERAL_TARGET || exactWsIds.has(tgt)) return tgt;
        const base = tgt.replace(/\s+\d+$/, '').trim();
        if (exactWsIds.has(base)) return base;
        if (strippedWsMap.has(base)) return strippedWsMap.get(base);
        return tgt;
      };

      const overridesByTarget = new Map();
      for (const [cid, rawTgt] of Object.entries(overrides)) {
        const tgt = resolveTargetWsId(rawTgt);
        if (!overridesByTarget.has(tgt)) overridesByTarget.set(tgt, []);
        overridesByTarget.get(tgt).push(cid);
      }

      // 3. Render moved conversations into target workspaces FIRST (Mount-Before-Hide safety invariant!)
      const activeGroupTargets = new Set();
      const confirmedHandledCids = new Set(); // Native rows are ONLY hidden if their CID is in confirmedHandledCids

      for (const proj of projectEntries) {
        const { key, wsId, mode, groupEl, headerSlot, bodySlots, convoRows } = proj;
        // Whenever React has native rows expanded inside this workspace, keep moved-in rows expanded in lockstep
        if (convoRows.length > 0 && wsId && collapsedMovedWs.has(wsId)) {
          collapsedMovedWs.delete(wsId);
        }
        const incomingRaw = wsId ? overridesByTarget.get(wsId) || [] : [];
        // Exclude conversations whose native home IS already this workspace (when natively expanded, show native row!)
        const incoming = incomingRaw.filter((cid) => {
          const nat = nativeTargetByCid.get(cid);
          if (nat === wsId && rowByCid.has(cid)) return false;
          return true;
        });

        const isMovedCollapsed = Boolean(wsId && collapsedMovedWs.has(wsId));
        let movedHasActive = false;
        let movedMounted = false;

        if (incoming.length > 0 && typeof document !== 'undefined' && typeof document.createElement === 'function') {
          if (isMovedCollapsed) {
            // User explicitly collapsed this workspace header: mark handled & preserve active accent on header!
            mark(groupEl, 'data-ag-cs-sb-moved-collapsed', '1');
            movedHasActive = incoming.some((cid) => Boolean(activeCid && activeCid === cid));
            for (const cid of incoming) confirmedHandledCids.add(cid);
          } else {
            const mountParent = mode === 'grouped' ? groupEl : headerSlot?.parentElement || null;
            if (mountParent && headerSlot) {
              const res = renderMovedGroup(
                wsId,
                mountParent,
                { after: headerSlot },
                incoming,
                activeCid,
                store,
                router,
                isZh,
                true
              );
              if (res.mounted) {
                movedMounted = true;
                movedHasActive = res.hasActive;
                activeGroupTargets.add(wsId);
                mark(groupEl, 'data-ag-cs-sb-has-moved', '1');
                for (const cid of incoming) confirmedHandledCids.add(cid);
              }
            }
          }
        }

        proj.incoming = incoming;
        proj.movedMounted = movedMounted;
        proj.movedHasActive = movedHasActive;
        proj.isMovedCollapsed = isMovedCollapsed;
      }

      // 4. Render General (no-workspace) moved conversations + any Orphaned-Workspace fallback conversations
      //    (Guarantees that if a target workspace header is not mounted in the sidebar, the conversation NEVER disappears!)
      const generalSpecs = [];
      const seenGeneralCids = new Set();

      for (const cid of overridesByTarget.get(GENERAL_TARGET) || []) {
        if (nativeTargetByCid.get(cid) === GENERAL_TARGET && rowByCid.has(cid)) continue;
        seenGeneralCids.add(cid);
        generalSpecs.push({ cid, badge: '' });
      }

      for (const [cid, tgt] of Object.entries(overrides)) {
        if (tgt === GENERAL_TARGET || confirmedHandledCids.has(cid) || seenGeneralCids.has(cid)) continue;
        // If native row is already inside `tgt` and mounted, no fallback needed
        if (nativeTargetByCid.get(cid) === tgt && rowByCid.has(cid)) continue;
        seenGeneralCids.add(cid);
        generalSpecs.push({ cid, badge: tgt });
      }

      if (generalSpecs.length > 0 && typeof document !== 'undefined' && typeof document.createElement === 'function') {
        const target = findNativeNonWorkspaceTarget(projectRowSet);
        if (target && target.parent) {
          const res = renderMovedGroup(GENERAL_TARGET, target.parent, target, generalSpecs, activeCid, store, router, isZh, false);
          if (res.mounted) {
            activeGroupTargets.add(GENERAL_TARGET);
            for (const spec of generalSpecs) confirmedHandledCids.add(spec.cid);
          }
        }
      }

      // 5. Apply hide marks ONLY to native rows whose moved mirror is confirmed handled, and compute group hierarchy
      for (const proj of projectEntries) {
        const { key, wsId, mode, groupEl, bodySlots, convoRows, incoming, movedMounted, movedHasActive, isMovedCollapsed } = proj;
        const visibleRows = [];

        for (const row of convoRows) {
          const rowCid = cidByRow.get(row) || '';
          const override = rowCid ? overrides[rowCid] : '';
          if (override && override !== wsId && confirmedHandledCids.has(rowCid)) {
            mark(row, 'data-ag-cs-sb-detached', '1');
            const wrapRow = safeClosest(row, '.agy-sidebar-row');
            if (wrapRow && wrapRow !== row && !wrapRow.querySelector?.('button[data-testid="project-header"]')) {
              mark(wrapRow, 'data-ag-cs-sb-detached', '1');
            }
            continue;
          }
          visibleRows.push(row);
        }

        const hasAnyVisible = visibleRows.length > 0 || movedMounted;
        if (convoRows.length > 0 || incoming.length > 0) {
          peekEmptyKeys.delete(key);
          if (hasAnyVisible || isMovedCollapsed) {
            mark(groupEl, 'data-ag-cs-sb-has-convos', '1');
            if (visibleRows.length > 0) {
              if (mode === 'grouped' && bodySlots.length === 1 && !safeMatches(bodySlots[0], '[data-testid="conversation-row-sidebar"]')) {
                mark(bodySlots[0], 'data-ag-cs-sb-children', '1');
              } else {
                for (const slot of bodySlots) {
                  if (!safeMatches(slot, '[data-testid="conversation-row-sidebar"]')) {
                    mark(slot, 'data-ag-cs-sb-children', '1');
                  }
                }
              }
            }
            let groupHasActive = movedHasActive;
            for (const row of visibleRows) {
              if (isRowActive(row, activeCid, cidByRow.get(row) || '')) {
                groupHasActive = true;
                mark(row, 'data-ag-cs-sb-active', '1');
              }
            }
            if (groupHasActive) {
              mark(groupEl, 'data-ag-cs-sb-has-active', '1');
            }
          }
          // When a workspace has moved-in conversations (or all its native conversations moved out), hide "No conversations yet"
          for (const slot of bodySlots) {
            const emptyRowEl = findEmptyRowElement(slot);
            if (emptyRowEl) {
              mark(emptyRowEl, 'data-ag-cs-sb-empty-row', '1');
              mark(emptyRowEl, 'data-ag-cs-sb-folded', '1');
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

      for (const row of generalRows) {
        const rowCid = cidByRow.get(row) || '';
        const override = rowCid ? overrides[rowCid] : '';
        if (override && override !== GENERAL_TARGET && confirmedHandledCids.has(rowCid)) {
          mark(row, 'data-ag-cs-sb-detached', '1');
          const wrapRow = safeClosest(row, '.agy-sidebar-row');
          if (wrapRow && wrapRow !== row && !wrapRow.querySelector?.('button[data-testid="project-header"]')) {
            mark(wrapRow, 'data-ag-cs-sb-detached', '1');
          }
          continue;
        }
        if (isRowActive(row, activeCid, rowCid)) {
          mark(row, 'data-ag-cs-sb-active', '1');
        }
      }

      // 6. Remove stale mounted groups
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
      flushMetaCache(overrides);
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

      if (
        moveMenuEl &&
        !moveMenuEl.contains?.(target) &&
        !safeClosest(target, '.ag-cs-sb-float-move-btn, .ag-cs-detached-actions')
      ) {
        closeMoveMenu();
      }

      const headerBtn = safeClosest(target, 'button[data-testid="project-header"]');
      if (headerBtn) {
        if (cfg.sidebarRestyle === false) {
          ctx.scheduleSync?.();
          return false;
        }
        if (isSecondaryHeaderClick(target, headerBtn)) {
          ctx.scheduleSync?.();
          return false;
        }

        sync();
        const wsId = wsIdByHeaderEl.get(headerBtn) || extractWorkspaceIdentity(headerBtn).id;
        const overrides = readOverrides(cfg);
        const hasIncomingMoved = Boolean(
          wsId &&
            Object.entries(overrides).some(([cid, tgt]) => {
              if (tgt !== wsId) return false;
              return !(nativeTargetByCid.get(cid) === wsId && rowByCid.has(cid));
            })
        );

        const { groupEl, bodySlots } = resolveProjectStructure(headerBtn);
        const nativeRowsInGroup = bodySlots.reduce((acc, s) => acc + collectRowsInContainer(s).length, 0);

        if (hasIncomingMoved) {
          if (nativeRowsInGroup > 0) {
            // Natively expanded workspace is being clicked to collapse -> collapse moved rows in lockstep with React
            collapsedMovedWs.add(wsId);
            ctx.scheduleSync?.();
            return false;
          }
          // Workspace has 0 mounted native rows: toggle moved-rows visibility while letting React handle any native rows
          if (collapsedMovedWs.has(wsId)) collapsedMovedWs.delete(wsId);
          else collapsedMovedWs.add(wsId);
          ctx.scheduleSync?.();
          return false;
        }
        if (wsId && collapsedMovedWs.has(wsId)) {
          collapsedMovedWs.delete(wsId);
        }

        if (cfg.sidebarFoldEmpty === false || !groupEl || groupEl.getAttribute('data-ag-cs-sb-empty') !== '1') {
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
      const row = findInteractiveSidebarRow(t, cidByRow);
      if (!row) return;
      const cid = cidByRow.get(row) || '';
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
      document.addEventListener('pointerover', onSidebarPointerOver, true);
      document.addEventListener('contextmenu', onContextMenu, true);
      document.addEventListener('scroll', onSidebarScroll, true);
    }

    function destroy() {
      if (typeof document !== 'undefined' && typeof document.removeEventListener === 'function') {
        document.removeEventListener('pointerover', onSidebarPointerOver, true);
        document.removeEventListener('contextmenu', onContextMenu, true);
        document.removeEventListener('scroll', onSidebarScroll, true);
      }
      closeMoveMenu();
      hideFloatMoveBtn(true);
      if (floatBtnEl && floatBtnEl.parentElement) {
        try {
          floatBtnEl.parentElement.removeChild(floatBtnEl);
        } catch {}
      }
      floatBtnEl = null;
      peekEmptyKeys.clear();
      collapsedMovedWs.clear();
      rowByCid.clear();
      nativeTargetByCid.clear();
      hrefByCid.clear();
      titleCache.clear();
      unmountAllMovedGroups();
      clearAllTags();
    }

    return {
      ownSelector: '.ag-cs-detached-sec, .ag-cs-sb-float-move-btn, .ag-cs-sb-move-menu',
      sync,
      onClick,
      onEscape,
      destroy,
    };
  }

  return {
    create,
    isEmptyPlaceholderText,
    isHorizontalHeaderWrapper,
    parseActiveCascadeId,
    parseCascadeIdFromHref,
    resolveActiveCascadeIdFromDomAndFiber,
    resolveProjectStructure,
    SB_ATTRS,
    GENERAL_TARGET,
  };
});
