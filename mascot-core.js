(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.__agCsMascotCore = factory();
})(typeof globalThis !== 'undefined' ? globalThis : window, function () {
  const MIN_SHOW_MS = 1000;
  const SLEEP_AFTER_MS = 60000;
  const EXTRA_MIN_MS = 20000;
  const EXTRA_SPAN_MS = 20000;
  const REACTION_PRIORITY = 10;
  const CRAB_EXTRAS = ['idle-look', 'idle-wave', 'idle-laptop'];

  const MOMENTS = {
    error: { state: 'error', animation: 'error', priority: 8, holdMs: 4800 },
    attention: { state: 'attention', animation: 'happy', priority: 5, holdMs: 5200 },
  };

  function freshStage(now) {
    return {
      sessionId: null,
      level: { state: 'idle', animation: 'idle', priority: 1 },
      moment: null,
      queued: null,
      reaction: null,
      extra: null,
      waking: false,
      asleep: false,
      quietSince: now,
      nextExtraAt: 0,
      current: null,
      animation: null,
      timer: null,
      clicks: [],
      press: null,
    };
  }

  function startMoment(stage, name, now) {
    const next = MOMENTS[name];
    stage.moment = { state: next.state, animation: next.animation, priority: next.priority, until: now + next.holdMs };
  }

  function takeMoment(stage, name, now) {
    if (!MOMENTS[name]) return false;
    if (stage.moment !== null && now < stage.moment.until && stage.moment.priority > MOMENTS[name].priority) {
      stage.queued = name;
      return false;
    }
    startMoment(stage, name, now);
    return true;
  }

  function levelFromActiveInfo(info) {
    if (!info) return { state: 'idle', animation: 'idle', priority: 1 };
    if (info.hasError) return { state: 'error', animation: 'error', priority: 8 };
    if (info.isThinking) return { state: 'thinking', animation: 'thinking', priority: 6 };
    if (info.isRunning) return { state: 'typing', animation: 'typing', priority: 5 };
    if (info.hasRunningSubagents) return { state: 'conducting', animation: 'conducting', priority: 4 };
    return { state: 'idle', animation: 'idle', priority: 1 };
  }

  function tsToMsSafe(ts) {
    if (!ts) return 0;
    if (typeof ts === 'number' && Number.isFinite(ts)) return ts > 1e12 ? ts : ts * 1000;
    if (typeof ts === 'string') {
      const p = Date.parse(ts);
      return Number.isFinite(p) ? p : 0;
    }
    if (typeof ts === 'object' && ts.seconds != null) {
      const sec = Number(ts.seconds);
      const nanos = Number(ts.nanos || 0);
      if (Number.isFinite(sec)) return sec * 1000 + Math.floor(nanos / 1e6);
    }
    return 0;
  }

  function classifySubagentPhaseFromLiveState(liveState) {
    if (!liveState || typeof liveState !== 'object') return null;
    const steps = Array.isArray(liveState.trajectorySlice?.stepsInSlice)
      ? liveState.trajectorySlice.stepsInSlice
      : [];
    const lastStep = steps.length > 0 ? steps[steps.length - 1] : null;
    const lastCase = String(lastStep?.step?.case || '').toLowerCase();
    const lastStatus = Number(lastStep?.status || 0);
    const lastVal = lastStep?.step?.value || {};
    const toolName = String(lastStep?.metadata?.toolCall?.name || '').trim();
    const statusNum = Number(liveState.status || 0);
    const liveRunning = statusNum === 2 || statusNum === 4 || liveState.fullyIdle === false;

    let phase = liveRunning ? 'running' : 'idle';
    let isThinking = false;
    let isBuilding = false;
    let hasError = false;
    let isWaiting = statusNum === 9;

    if (lastCase === 'errormessage' || lastStatus === 4 || lastStatus === 6) {
      hasError = true;
      phase = 'error';
    } else if (lastStep?.waitingForUser || lastVal?.waitingForUser) {
      isWaiting = true;
      phase = 'waiting';
    } else if (
      lastCase === 'plannerresponse' &&
      typeof lastVal.thinking === 'string' &&
      lastVal.thinking.length > 0 &&
      !lastVal.response
    ) {
      isThinking = true;
      phase = 'thinking';
    } else if (
      lastCase &&
      lastCase !== 'plannerresponse' &&
      lastCase !== 'userinput' &&
      lastCase !== 'systemmessage' &&
      lastCase !== 'checkpoint' &&
      (lastStatus === 1 || lastStatus === 2 || liveRunning)
    ) {
      isBuilding = true;
      phase = 'building';
    } else if (liveRunning) {
      phase = 'typing';
    }

    return {
      liveRunning,
      phase,
      isThinking,
      isBuilding,
      isWaiting,
      hasError,
      toolName,
      stepCount: Math.max(Number(liveState.trajectorySlice?.totalStepsLength || 0), steps.length),
    };
  }

  function collectRunningSubagents(allSummaries, parentCascadeId, opts = {}) {
    const cid = String(parentCascadeId || '').trim();
    if (!cid) return [];
    const liveLookup = typeof opts.getLiveState === 'function' ? opts.getLiveState : null;
    const fallbackList = Array.isArray(opts.fallbackSubagents) ? opts.fallbackSubagents : [];
    const byId = new Map();
    const seenSummaryIds = new Set();

    if (allSummaries && typeof allSummaries === 'object' && !Array.isArray(allSummaries)) {
      for (const [subId, rawEntry] of Object.entries(allSummaries)) {
        if (!rawEntry || !subId || subId === cid) continue;
        const s = rawEntry?.summary && typeof rawEntry.summary === 'object' ? rawEntry.summary : rawEntry;
        const meta = s.trajectoryMetadata && typeof s.trajectoryMetadata === 'object' ? s.trajectoryMetadata : {};
        const parentId = String(meta.parentConversationId || s.parentConversationId || '');
        const rootId = String(meta.rootConversationId || '');
        if (parentId !== cid && rootId !== cid) continue;
        seenSummaryIds.add(subId);

        const isKilled = Boolean(s.killed);
        const rawStatus =
          s.status !== undefined && s.status !== null && s.status !== ''
            ? s.status
            : s.runStatus ?? s.cascadeStatus ?? s.executionStatus ?? s.state ?? '';
        const numStatus =
          typeof rawStatus === 'number'
            ? rawStatus
            : /^\d+$/.test(String(rawStatus))
            ? Number(rawStatus)
            : NaN;
        const rawUpper = String(rawStatus).toUpperCase();

        let liveState = null;
        if (liveLookup) {
          try {
            liveState = liveLookup(subId);
          } catch {}
        }
        const liveInfo = classifySubagentPhaseFromLiveState(liveState);

        const isWaiting = Boolean(
          !isKilled &&
            (s.waitingForUser === true ||
              s.needsApproval === true ||
              numStatus === 9 ||
              /\b(?:WAITING_FOR_USER|AWAITING|APPROVAL|PERMISSION|PENDING_CONFIRMATION|NEEDS_INPUT)\b/.test(rawUpper) ||
              liveInfo?.isWaiting)
        );
        const isRunning = Boolean(
          !isKilled &&
            (numStatus === 2 ||
              numStatus === 4 ||
              isWaiting ||
              s.isRunning === true ||
              s.running === true ||
              s.notFullyIdle === true ||
              s.hasActivity === true ||
              s.hasRunningSubagents === true ||
              /\b(?:RUNNING|GENERATING|IN_PROGRESS|ACTIVE|EXECUTING|STREAMING|WORKING)\b/.test(rawUpper) ||
              liveInfo?.liveRunning)
        );
        if (!isRunning) continue;

        const role = String(
          meta.subagentSpec?.role ||
            meta.subagentSpec?.typeName ||
            s.subagentRole ||
            s.summary ||
            ''
        ).trim();
        const createdMs = tsToMsSafe(meta.createdAt || s.createdTime);
        const stepCount = Math.max(Number(s.stepCount) || 0, Number(liveInfo?.stepCount) || 0);

        byId.set(subId, {
          id: subId,
          shortId: subId.slice(0, 8),
          role: role || `Subagent ${subId.slice(0, 6)}`,
          summary: String(s.summary || '').trim(),
          status: numStatus || (isWaiting ? 9 : 2),
          isRunning: true,
          isWaiting,
          isThinking: Boolean(liveInfo?.isThinking),
          isBuilding: Boolean(liveInfo?.isBuilding),
          hasError: Boolean(liveInfo?.hasError),
          phase: isWaiting ? 'waiting' : liveInfo?.phase || 'running',
          toolName: liveInfo?.toolName || '',
          stepCount,
          createdMs,
        });
      }
    }

    for (const fb of fallbackList) {
      if (!fb || !fb.id || !fb.isRunning) continue;
      const fbId = String(fb.id).trim();
      if (!fbId || fbId === cid) continue;
      if (byId.has(fbId)) {
        const cur = byId.get(fbId);
        if (!cur.summary && fb.summary) cur.summary = String(fb.summary);
        const fbSteps = Number(fb.steps);
        if (!cur.stepCount && Number.isFinite(fbSteps)) cur.stepCount = fbSteps;
        const fbCreated = Number(fb.createdAtSec);
        if (!cur.createdMs && Number.isFinite(fbCreated) && fbCreated > 0) cur.createdMs = fbCreated * 1000;
        continue;
      }
      if (seenSummaryIds.has(fbId)) continue;
      const role = String(fb.role || fb.summary || '').trim();
      const fbSteps = Number(fb.steps);
      const fbCreated = Number(fb.createdAtSec);
      byId.set(fbId, {
        id: fbId,
        shortId: String(fb.shortId || fbId.slice(0, 8)),
        role: role || `Subagent ${fbId.slice(0, 6)}`,
        summary: String(fb.summary || '').trim(),
        status: Number(fb.status) || 2,
        isRunning: true,
        isWaiting: false,
        isThinking: false,
        isBuilding: false,
        hasError: false,
        phase: 'running',
        toolName: '',
        stepCount: Number.isFinite(fbSteps) ? fbSteps : 0,
        createdMs: Number.isFinite(fbCreated) && fbCreated > 0 ? fbCreated * 1000 : 0,
      });
    }

    return Array.from(byId.values()).sort((a, b) => {
      const ca = a.createdMs || 0;
      const cb = b.createdMs || 0;
      if (ca !== cb) return ca - cb;
      return a.id.localeCompare(b.id);
    });
  }

  function subagentAnimation(sub, index = 0) {
    if (!sub) return 'typing';
    if (sub.exiting) return sub.exitOutcome === 'error' ? 'error' : 'happy';
    if (sub.hasError) return 'error';
    if (sub.isWaiting || sub.phase === 'waiting') return 'notification';
    if (sub.isThinking || sub.phase === 'thinking') return 'thinking';
    if (sub.isBuilding || sub.phase === 'building') return 'building';
    if (sub.phase === 'typing') return 'typing';
    // When detailed live step phase is unavailable, alternate gently so parallel mini-Clawds feel alive
    const cycle = ['typing', 'building', 'thinking'];
    return cycle[Math.abs(Number(index) || 0) % cycle.length];
  }

  function decideStage(stage, now, level, around) {
    if (stage.moment !== null && now >= stage.moment.until) {
      stage.moment = null;
      if (stage.queued !== null) startMoment(stage, stage.queued, now);
      stage.queued = null;
    }
    if (stage.reaction !== null) {
      return { key: stage.reaction.key, mode: stage.reaction.mode, priority: REACTION_PRIORITY };
    }
    const held = stage.moment;
    const pick = held !== null && held.priority >= level.priority ? held : level;
    if (pick.state !== 'idle') {
      stage.asleep = false;
      stage.waking = false;
      stage.extra = null;
      stage.nextExtraAt = 0;
      stage.quietSince = now;
      return { key: pick.animation, mode: 'loop', priority: pick.priority };
    }
    if (!stage.asleep && now - stage.quietSince >= SLEEP_AFTER_MS) {
      stage.asleep = true;
      stage.extra = null;
    }
    if (stage.asleep) return { key: 'sleeping', mode: 'loop', priority: 1 };
    if (stage.waking) return { key: 'waking', mode: 'once', priority: 1 };
    if (stage.extra === null && around.extrasAllowed && around.extras.length > 0) {
      if (stage.nextExtraAt === 0) {
        stage.nextExtraAt = now + EXTRA_MIN_MS + around.random() * EXTRA_SPAN_MS;
      } else if (now >= stage.nextExtraAt) {
        stage.extra = around.extras[Math.floor(around.random() * around.extras.length)];
      }
    }
    if (stage.extra !== null) return { key: stage.extra, mode: 'once', priority: 1 };
    return { key: 'idle', mode: 'loop', priority: 1 };
  }

  function finishStage(stage, key, now, random) {
    if (stage.reaction !== null && stage.reaction.key === key && !stage.reaction.fresh) stage.reaction = null;
    if (stage.extra === key) {
      stage.extra = null;
      stage.nextExtraAt = now + EXTRA_MIN_MS + random() * EXTRA_SPAN_MS;
    }
    if (key === 'waking') stage.waking = false;
  }

  function switchSettles(stage, next, now) {
    const current = stage.current;
    return (
      current === null ||
      current.mode !== 'loop' ||
      current.priority === REACTION_PRIORITY ||
      next.priority > current.priority ||
      now - current.start >= MIN_SHOW_MS
    );
  }

  function nextDecisionAt(stage, now, waitSettle, playMs) {
    let at = Infinity;
    if (stage.moment !== null) at = Math.min(at, stage.moment.until);
    if (waitSettle && stage.current !== null) at = Math.min(at, stage.current.start + MIN_SHOW_MS);
    if (stage.current !== null && stage.current.mode === 'once' && stage.current.done !== true) {
      at = Math.min(at, stage.current.start + playMs(stage.current.key));
    }
    if (!stage.asleep && stage.level !== null && stage.level.state === 'idle') {
      at = Math.min(at, stage.quietSince + SLEEP_AFTER_MS);
    }
    if (stage.extra === null && stage.nextExtraAt > now) at = Math.min(at, stage.nextExtraAt);
    return at;
  }

  function cellSize(sheet, gutter) {
    return [sheet.box[2] + gutter * 2, sheet.box[3] + gutter * 2];
  }

  function frameOffset(sheet, frame, gutter) {
    const [cw, ch] = cellSize(sheet, gutter);
    const cols = sheet.columns || 8;
    return `translate(${-((frame % cols) * cw + gutter) * 2}px, ${-(Math.floor(frame / cols) * ch + gutter) * 2}px)`;
  }

  return {
    MIN_SHOW_MS,
    SLEEP_AFTER_MS,
    EXTRA_MIN_MS,
    EXTRA_SPAN_MS,
    REACTION_PRIORITY,
    CRAB_EXTRAS,
    MOMENTS,
    freshStage,
    takeMoment,
    levelFromActiveInfo,
    classifySubagentPhaseFromLiveState,
    collectRunningSubagents,
    subagentAnimation,
    decideStage,
    finishStage,
    switchSettles,
    nextDecisionAt,
    cellSize,
    frameOffset,
  };
});
