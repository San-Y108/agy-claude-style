import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

function createMockDom() {
  let mutationCount = 0;

  function makeNode(tag, { attrs = {}, text = '' } = {}) {
    const listeners = new Map();
    const el = {
      nodeType: tag === 'document' ? 9 : 1,
      tagName: String(tag || 'div').toUpperCase(),
      attributes: { ...attrs },
      children: [],
      parentElement: null,
      style: {},
      _ownText: text,
      get isConnected() {
        let cur = this;
        while (cur) {
          if (cur.tagName === 'DOCUMENT') return true;
          cur = cur.parentElement;
        }
        return false;
      },
      get className() {
        return this.attributes.class || '';
      },
      set className(v) {
        this.setAttribute('class', String(v || ''));
      },
      get title() {
        return this.attributes.title || '';
      },
      set title(v) {
        this.setAttribute('title', String(v || ''));
      },
      get innerHTML() {
        return this._ownText;
      },
      set innerHTML(v) {
        mutationCount += 1;
        this.children = [];
        this._ownText = String(v || '').replace(/<[^>]+>/g, '');
      },
      get textContent() {
        if (this.children.length === 0) return this._ownText;
        return (this._ownText || '') + this.children.map((c) => c.textContent).join(' ');
      },
      set textContent(v) {
        mutationCount += 1;
        for (const ch of this.children) ch.parentElement = null;
        this.children = [];
        this._ownText = String(v || '');
      },
      get firstElementChild() {
        return this.children[0] || null;
      },
      get nextSibling() {
        return this.nextElementSibling;
      },
      get nextElementSibling() {
        if (!this.parentElement) return null;
        const idx = this.parentElement.children.indexOf(this);
        return idx >= 0 && idx + 1 < this.parentElement.children.length ? this.parentElement.children[idx + 1] : null;
      },
      classList: {
        contains(cls) {
          return (el.getAttribute('class') || '').split(/\s+/).filter(Boolean).includes(cls);
        },
        add(cls) {
          if (!this.contains(cls)) {
            const cur = (el.getAttribute('class') || '').split(/\s+/).filter(Boolean);
            cur.push(cls);
            el.setAttribute('class', cur.join(' '));
          }
        },
        remove(cls) {
          if (this.contains(cls)) {
            const cur = (el.getAttribute('class') || '').split(/\s+/).filter(Boolean).filter((x) => x !== cls);
            el.setAttribute('class', cur.join(' '));
          }
        },
        toggle(cls, force) {
          const want = force !== undefined ? Boolean(force) : !this.contains(cls);
          if (want) this.add(cls);
          else this.remove(cls);
          return want;
        },
      },
      getAttribute(k) {
        return Object.prototype.hasOwnProperty.call(this.attributes, k) ? this.attributes[k] : null;
      },
      setAttribute(k, v) {
        const next = String(v);
        if (this.attributes[k] !== next) {
          mutationCount += 1;
          this.attributes[k] = next;
        }
      },
      removeAttribute(k) {
        if (Object.prototype.hasOwnProperty.call(this.attributes, k)) {
          mutationCount += 1;
          delete this.attributes[k];
        }
      },
      hasAttribute(k) {
        return Object.prototype.hasOwnProperty.call(this.attributes, k);
      },
      appendChild(ch) {
        if (ch.parentElement) ch.parentElement.removeChild(ch);
        mutationCount += 1;
        ch.parentElement = this;
        this.children.push(ch);
        return ch;
      },
      insertBefore(ch, ref) {
        if (!ref) return this.appendChild(ch);
        const refIdx = this.children.indexOf(ref);
        if (refIdx < 0) return this.appendChild(ch);
        if (ch.parentElement) ch.parentElement.removeChild(ch);
        mutationCount += 1;
        ch.parentElement = this;
        const nextIdx = this.children.indexOf(ref);
        this.children.splice(nextIdx, 0, ch);
        return ch;
      },
      removeChild(ch) {
        const idx = this.children.indexOf(ch);
        if (idx >= 0) {
          mutationCount += 1;
          this.children.splice(idx, 1);
          ch.parentElement = null;
        }
        return ch;
      },
      contains(target) {
        let cur = target;
        while (cur) {
          if (cur === this) return true;
          cur = cur.parentElement;
        }
        return false;
      },
      addEventListener(type, fn) {
        if (!listeners.has(type)) listeners.set(type, []);
        listeners.get(type).push(fn);
      },
      removeEventListener(type, fn) {
        if (!listeners.has(type)) return;
        listeners.set(
          type,
          listeners.get(type).filter((x) => x !== fn)
        );
      },
      dispatch(type, ev = {}) {
        const eventObj = {
          target: this,
          preventDefault() {
            this.defaultPrevented = true;
          },
          stopPropagation() {
            this.stopped = true;
          },
          stopImmediatePropagation() {
            this.stopped = true;
          },
          ...ev,
        };
        for (const fn of listeners.get(type) || []) {
          fn(eventObj);
        }
        return eventObj;
      },
      getBoundingClientRect() {
        return { left: 10, top: 80, right: 240, bottom: 108, width: 230, height: 28 };
      },
      matches(sel) {
        return sel.split(',').some((rawPart) => {
          let part = rawPart.trim();
          if (!part) return false;
          if (part.startsWith(':scope > ')) part = part.slice(':scope > '.length).trim();
          const tagMatch = /^([a-zA-Z0-9_-]+)/.exec(part);
          let rest = part;
          if (tagMatch) {
            if (this.tagName !== tagMatch[1].toUpperCase()) return false;
            rest = part.slice(tagMatch[1].length);
          }
          const classMatches = [...rest.matchAll(/\.([a-zA-Z0-9_-]+)/g)];
          for (const cm of classMatches) {
            if (!this.classList.contains(cm[1])) return false;
          }
          const attrMatches = [...rest.matchAll(/\[([^\]=*~]+)(\*)?(?:="([^"]*)")?\]/g)];
          for (const m of attrMatches) {
            const [, attrName, isContains, expected] = m;
            const actual = this.getAttribute(attrName);
            if (expected === undefined) {
              if (actual === null) return false;
            } else if (isContains === '*') {
              if (actual === null || !actual.includes(expected)) return false;
            } else if (actual !== expected) {
              return false;
            }
          }
          return true;
        });
      },
      closest(sel) {
        let cur = this;
        while (cur && cur.nodeType === 1) {
          if (cur.matches(sel)) return cur;
          cur = cur.parentElement;
        }
        return null;
      },
      querySelectorAll(sel) {
        const out = [];
        if (sel.trim().startsWith(':scope > ')) {
          const subSel = sel.trim().slice(':scope > '.length).trim();
          for (const ch of this.children) {
            if (ch.matches(subSel)) out.push(ch);
          }
          return out;
        }
        const walk = (n) => {
          for (const ch of n.children) {
            if (ch.matches(sel)) out.push(ch);
            walk(ch);
          }
        };
        walk(this);
        return out;
      },
      querySelector(sel) {
        return this.querySelectorAll(sel)[0] || null;
      },
    };
    return el;
  }

  const doc = makeNode('document');
  const body = makeNode('body');
  doc.body = body;
  doc.appendChild(body);
  doc.createElement = (tag) => makeNode(tag);
  doc.getElementById = (id) => doc.querySelector(`[id="${id}"]`);

  return {
    doc,
    body,
    makeNode,
    getMutations: () => mutationCount,
    resetMutations: () => {
      mutationCount = 0;
    },
  };
}

function loadSidebarPolish(doc, { pathname = '/', localStoreObj = {} } = {}) {
  const src = fs.readFileSync(new URL('../features/sidebar-polish.js', import.meta.url), 'utf8');
  const ls = new Map(Object.entries(localStoreObj));
  const sandbox = {
    globalThis: {},
    window: {
      innerWidth: 1440,
      innerHeight: 900,
      location: { pathname, search: '' },
    },
    document: doc,
    location: { pathname, search: '' },
    localStorage: {
      getItem: (k) => (ls.has(k) ? ls.get(k) : null),
      setItem: (k, v) => ls.set(k, String(v)),
      removeItem: (k) => ls.delete(k),
    },
    setTimeout,
    clearTimeout,
    module: { exports: {} },
  };
  vm.runInNewContext(src, sandbox);
  return { sidebarPolish: sandbox.module.exports, ls };
}

test('sidebar-mover mounts vertically below collapsed horizontal workspace header rows and highlights active Electron conversation', () => {
  const CID_ACTIVE = '40dd3823-52c5-43be-9f77-2061c9befb7b';
  const CID_GEN = '11111111-2222-3333-4444-555555555555';
  const CID_BRANCH = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
  const CID_PARENT = '99999999-8888-7777-6666-555555555555';

  const { doc, body, makeNode, getMutations, resetMutations } = createMockDom();
  const rootSidebar = makeNode('div', { attrs: { 'data-testid': 'conversation-list-sidebar' } });
  body.appendChild(rootSidebar);

  // Electron active conversation-view (location.pathname is '/', NOT '/c/...')
  const convoView = makeNode('div', {
    attrs: { 'data-testid': 'conversation-view', 'data-cascade-id': CID_ACTIVE },
  });
  body.appendChild(convoView);

  // Attach BOTH a local sub-store (closer) AND the real App Root Store (higher up) on Fiber
  const localLexicalStore = { getState: () => ({ editorText: 'hi' }) };
  const appRootStore = {
    getState: () => ({
      conversation: { convoState: { type: 'active', cascadeId: CID_ACTIVE } },
      trajectorySummaries: {
        summaries: {
          [CID_ACTIVE]: { summary: '自由切换工作区修复对话' },
          [CID_GEN]: { summary: '普通无工作区对话' },
          [CID_BRANCH]: { summary: '旁支实验对话' },
        },
      },
    }),
  };
  const navigated = [];
  const mockRouter = {
    routesByPath: { '/c/$cascadeId': true },
    navigate(arg) {
      navigated.push(arg);
    },
  };
  rootSidebar.__reactFiber$test = {
    memoizedProps: { store: localLexicalStore },
    return: {
      memoizedProps: { store: appRootStore, value: mockRouter },
      return: null,
    },
  };

  // Flat-sibling workspace list (React.Fragment layout where each header is a horizontal `.agy-sidebar-row.flex.items-center`)
  const projectsList = makeNode('div', { attrs: { class: 'flex flex-col' } });
  rootSidebar.appendChild(projectsList);

  // Workspace 1: `autoresearch` (expanded, contains CID_ACTIVE natively via Radix wrapper Fibers)
  const ws1HeaderRow = makeNode('div', { attrs: { class: 'agy-sidebar-row flex items-center justify-between' } });
  const ws1Btn = makeNode('button', { attrs: { 'data-testid': 'project-header' }, text: 'autoresearch' });
  const ws1Actions = makeNode('div', { attrs: { class: 'agy-row-actions' } });
  ws1Actions.appendChild(makeNode('button', { attrs: { 'data-testid': 'new-project-conversation' }, text: '+' }));
  ws1HeaderRow.appendChild(ws1Btn);
  ws1HeaderRow.appendChild(ws1Actions);
  projectsList.appendChild(ws1HeaderRow);

  const ws1Body = makeNode('div', { attrs: { class: 'flex flex-col' } });
  const ws1NativeRow = makeNode('div', {
    attrs: { 'data-testid': 'conversation-row-sidebar' },
    text: '自由切换工作区修复对话 2m',
  });
  // Simulate 9 Radix wrapper fibers before reaching ConversationItem props
  let fiberChain = {
    memoizedProps: { conversation: { cascadeId: CID_ACTIVE } },
    return: rootSidebar.__reactFiber$test,
  };
  for (let i = 0; i < 8; i++) {
    fiberChain = { memoizedProps: {}, stateNode: ws1NativeRow, return: fiberChain };
  }
  ws1NativeRow.__reactFiber$row = fiberChain;
  ws1Body.appendChild(ws1NativeRow);
  projectsList.appendChild(ws1Body);

  // Workspace 2: `agent协作调度` (COLLAPSED! No body sibling — next sibling is Workspace 3!)
  const ws2HeaderRow = makeNode('div', { attrs: { class: 'agy-sidebar-row flex items-center justify-between' } });
  const ws2Btn = makeNode('button', { attrs: { 'data-testid': 'project-header' }, text: 'agent协作调度' });
  const ws2Actions = makeNode('div', { attrs: { class: 'agy-row-actions' } });
  ws2Actions.appendChild(makeNode('button', { attrs: { 'data-testid': 'new-project-conversation' }, text: '+' }));
  ws2HeaderRow.appendChild(ws2Btn);
  ws2HeaderRow.appendChild(ws2Actions);
  projectsList.appendChild(ws2HeaderRow);

  // Workspace 3: `白化病紫外线` (COLLAPSED!)
  const ws3HeaderRow = makeNode('div', { attrs: { class: 'agy-sidebar-row flex items-center justify-between' } });
  const ws3Btn = makeNode('button', { attrs: { 'data-testid': 'project-header' }, text: '白化病紫外线' });
  ws3HeaderRow.appendChild(ws3Btn);
  projectsList.appendChild(ws3HeaderRow);

  // General (non-workspace) conversations section + branched `/forked/...` conversation
  const genList = makeNode('div', { attrs: { class: 'general-list' } });
  const genRow = makeNode('div', {
    attrs: { 'data-testid': 'conversation-row-sidebar' },
    text: '普通无工作区对话',
  });
  genRow.__reactFiber$row = {
    memoizedProps: { cascadeId: CID_GEN },
    return: null,
  };
  const branchRow = makeNode('a', {
    attrs: { href: `/forked/${CID_PARENT}/${CID_BRANCH}`, class: 'agy-sidebar-row' },
    text: '旁支实验对话',
  });
  genList.appendChild(genRow);
  genList.appendChild(branchRow);
  rootSidebar.appendChild(genList);

  const { sidebarPolish } = loadSidebarPolish(doc, { pathname: '/' });
  const cfg = {
    language: 'zh-CN',
    sidebarRestyle: true,
    sidebarFoldEmpty: true,
    conversationWorkspaceOverrides: {
      [CID_ACTIVE]: 'agent协作调度',
    },
    detachedConversations: [],
  };
  const inst = sidebarPolish.create({
    getCfg: () => cfg,
    isDestroyed: () => false,
    saveSetting: (k, v) => {
      cfg[k] = v;
    },
    scheduleSync: () => inst.sync(),
  });

  inst.sync();

  // 1. CRITICAL: `.ag-cs-detached-sec` MUST NOT be mounted inside the horizontal `ws2HeaderRow`!
  //    It MUST be mounted in `projectsList` directly AFTER `ws2HeaderRow` and BEFORE `ws3HeaderRow`!
  assert.equal(ws2HeaderRow.querySelector('.ag-cs-detached-sec'), null, 'must never mount inside horizontal flex header row');
  const ws2MountedSec = ws2HeaderRow.nextElementSibling;
  assert.ok(ws2MountedSec, 'moved group must exist right after collapsed workspace header row');
  assert.equal(ws2MountedSec.getAttribute('data-ag-cs-target'), 'agent协作调度');
  assert.equal(ws2MountedSec.nextElementSibling, ws3HeaderRow);

  // 2. Active conversation row under `agent协作调度` is visible AND highlighted as active!
  const movedActiveRow = ws2MountedSec.querySelector('.ag-cs-detached-row');
  assert.ok(movedActiveRow);
  assert.equal(movedActiveRow.getAttribute('data-cascade-id'), CID_ACTIVE);
  assert.equal(movedActiveRow.getAttribute('data-selected'), 'true');
  assert.equal(movedActiveRow.getAttribute('data-ag-cs-sb-active'), '1');
  assert.equal(movedActiveRow.querySelector('.ag-cs-detached-title').textContent, '自由切换工作区修复对话');

  // 3. `agent协作调度` header gets `data-ag-cs-sb-has-active="1"`, while `autoresearch` does NOT, and native row is hidden
  assert.equal(ws2HeaderRow.getAttribute('data-ag-cs-sb-has-active'), '1');
  assert.equal(ws1HeaderRow.getAttribute('data-ag-cs-sb-has-active'), null);
  assert.equal(ws1NativeRow.getAttribute('data-ag-cs-sb-detached'), '1');

  // 4. Repeated sync() must produce ZERO DOM mutations (100% idempotent — zero flickering!)
  resetMutations();
  inst.sync();
  inst.sync();
  assert.equal(getMutations(), 0, 'repeated sync() calls must cause 0 DOM mutations');

  // 5. Move both General conversation AND `/forked/...` Branched conversation into `白化病紫外线`
  cfg.conversationWorkspaceOverrides = {
    [CID_ACTIVE]: 'agent协作调度',
    [CID_GEN]: '白化病紫外线',
    [CID_BRANCH]: '白化病紫外线',
  };
  inst.sync();

  const ws3MountedSec = ws3HeaderRow.nextElementSibling;
  assert.ok(ws3MountedSec && ws3MountedSec.getAttribute('data-ag-cs-target') === '白化病紫外线');
  const ws3Rows = ws3MountedSec.querySelectorAll('.ag-cs-detached-row');
  assert.equal(ws3Rows.length, 2);
  assert.equal(ws3Rows[0].getAttribute('data-cascade-id'), CID_GEN);
  assert.equal(ws3Rows[1].getAttribute('data-cascade-id'), CID_BRANCH);
  assert.ok(ws3Rows[1].querySelector('.ag-cs-detached-icon'), 'branched conversation shows fork icon');
  assert.equal(genRow.getAttribute('data-ag-cs-sb-detached'), '1');
  assert.equal(branchRow.getAttribute('data-ag-cs-sb-detached'), '1');

  // Clicking branched moved row navigates via router to `/forked/...`
  ws3Rows[1].dispatch('click');
  assert.equal(navigated.at(-1)?.to, `/forked/${CID_PARENT}/${CID_BRANCH}`);

  // 6. Inline Move button on `.ag-cs-detached-row` opens menu and switches `CID_ACTIVE` to General (`__general__`)
  const inlineMoveBtn = movedActiveRow.querySelector('.ag-cs-detached-move');
  assert.ok(inlineMoveBtn, 'moved row has dedicated inline move button');
  inlineMoveBtn.dispatch('click');
  const menu = body.querySelector('.ag-cs-sb-move-menu');
  assert.ok(menu, 'workspace switcher menu opens');
  const menuItems = menu.querySelectorAll('.ag-cs-sb-move-item');
  // First item is "无工作区（普通对话）"
  menuItems[0].dispatch('click');
  assert.equal(cfg.conversationWorkspaceOverrides[CID_ACTIVE], '__general__');

  const genMountedSec = genList.querySelector('.ag-cs-detached-sec');
  assert.ok(genMountedSec, 'conversation moved to General renders inside native General list');
  assert.equal(genMountedSec.querySelector('.ag-cs-detached-row')?.getAttribute('data-cascade-id'), CID_ACTIVE);

  // Check idempotency across syncs even when native `genRow` in `genList` has `data-ag-cs-sb-detached="1"`!
  resetMutations();
  inst.sync();
  assert.equal(getMutations(), 0, 'General container anchor never jumps when native general rows are detached');

  // 7. Never-Vanish Guarantee: assigning a conversation to an unmounted/missing workspace falls back to General with workspace pill!
  cfg.conversationWorkspaceOverrides = {
    [CID_ACTIVE]: '不存在的工作区',
    [CID_GEN]: '白化病紫外线',
  };
  inst.sync();
  const fallbackSec = genList.querySelector('.ag-cs-detached-sec');
  assert.ok(fallbackSec, 'orphaned workspace target falls back to General so conversation never vanishes');
  const fallbackRow = fallbackSec.querySelector('.ag-cs-detached-row');
  assert.equal(fallbackRow.getAttribute('data-cascade-id'), CID_ACTIVE);
  assert.equal(fallbackRow.querySelector('.ag-cs-detached-ws-pill')?.textContent, '不存在的工作区');

  // 8. Clicking a workspace header with moved-in conversations toggles collapsing/expanding them cleanly
  assert.ok(projectsList.querySelector('[data-ag-cs-target="白化病紫外线"]'), 'ws3 moved rows start expanded');
  inst.onClick({ target: ws3Btn, preventDefault() {}, stopPropagation() {} });
  inst.sync();
  assert.equal(projectsList.querySelector('[data-ag-cs-target="白化病紫外线"]'), null, '1st header click collapses moved rows');
  assert.equal(ws3HeaderRow.getAttribute('data-ag-cs-sb-moved-collapsed'), '1');
  inst.onClick({ target: ws3Btn, preventDefault() {}, stopPropagation() {} });
  inst.sync();
  assert.ok(projectsList.querySelector('[data-ag-cs-target="白化病紫外线"]'), '2nd header click expands moved rows back');

  // 9. Clicking inline Restore (`↩`) clears override AND clears legacy `detachedConversations`
  cfg.conversationWorkspaceOverrides = { [CID_ACTIVE]: '不存在的工作区' };
  cfg.detachedConversations = [CID_ACTIVE];
  inst.sync();
  const fallbackRow2 = genList.querySelector('.ag-cs-detached-row');
  const restoreBtn = fallbackRow2.querySelector('.ag-cs-detached-restore');
  restoreBtn.dispatch('click');
  assert.deepEqual( { ...cfg.conversationWorkspaceOverrides }, {});
  assert.deepEqual([...cfg.detachedConversations], []);
  assert.equal(ws1NativeRow.getAttribute('data-ag-cs-sb-detached'), null, 'native row is visible again after restore');

  inst.destroy();
});

test('sidebar-mover preserves native row visibility if no mount container exists anywhere (Mount-Before-Hide invariant)', () => {
  const CID = '40dd3823-52c5-43be-9f77-2061c9befb7b';
  const { doc, makeNode } = createMockDom();
  // Detached orphan row with no conversation-list-sidebar, no section-header, and no project-header
  const loneRow = makeNode('div', {
    attrs: { 'data-testid': 'conversation-row-sidebar', 'data-cascade-id': CID },
    text: '孤立对话',
  });
  // Put inside a minimal sidebar with createElement disabled to simulate total mount failure
  const rootSidebar = makeNode('div', { attrs: { 'data-testid': 'conversation-list-sidebar' } });
  rootSidebar.appendChild(loneRow);
  doc.body.appendChild(rootSidebar);
  doc.createElement = undefined; // Simulate failure to mount mirror group

  const { sidebarPolish } = loadSidebarPolish(doc, { pathname: `/c/${CID}` });
  const inst = sidebarPolish.create({
    getCfg: () => ({
      sidebarRestyle: true,
      conversationWorkspaceOverrides: { [CID]: 'agent协作调度' },
    }),
    isDestroyed: () => false,
  });

  inst.sync();
  assert.equal(
    loneRow.getAttribute('data-ag-cs-sb-detached'),
    null,
    'native row MUST NOT be hidden if mirror group could not be mounted'
  );
  inst.destroy();
});
