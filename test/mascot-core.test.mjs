import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const mascotCore = require('../mascot-core.js');
const crabAssets = require('../crab-assets.js');

test('all 19 crab animations have matching body & ink PNG data URIs', () => {
  const keys = Object.keys(crabAssets.CRAB_SHEETS);
  assert.equal(keys.length, 19);
  for (const key of keys) {
    const sheet = crabAssets.CRAB_SHEETS[key];
    const url = crabAssets.CRAB_SHEET_URLS[key];
    assert.ok(sheet.frames >= 1 && sheet.still >= 0 && sheet.still < sheet.frames, `invalid sheet ${key}`);
    assert.ok(url && url.body.startsWith('data:image/png;base64,'), `missing body png for ${key}`);
    assert.ok(url && url.ink.startsWith('data:image/png;base64,'), `missing ink png for ${key}`);
  }
});

test('mascot state machine handles idle, sleep/wake, extras, moments, and reactions', () => {
  const t0 = 100000;
  const stage = mascotCore.freshStage(t0);
  const around = { extras: mascotCore.CRAB_EXTRAS, extrasAllowed: true, random: () => 0.5 };

  // Starts idle
  let pick = mascotCore.decideStage(stage, t0, { state: 'idle', animation: 'idle', priority: 1 }, around);
  assert.equal(pick.key, 'idle');

  // After 35s (> EXTRA_MIN_MS + 0.5 * EXTRA_SPAN_MS = 30s), plays an idle extra
  pick = mascotCore.decideStage(stage, t0 + 35000, { state: 'idle', animation: 'idle', priority: 1 }, around);
  assert.equal(pick.key, 'idle-wave');
  assert.equal(pick.mode, 'once');
  mascotCore.finishStage(stage, 'idle-wave', t0 + 36000, () => 0.5);

  // After 60s of quiet, sleeps
  pick = mascotCore.decideStage(stage, t0 + mascotCore.SLEEP_AFTER_MS + 100, { state: 'idle', animation: 'idle', priority: 1 }, around);
  assert.equal(pick.key, 'sleeping');

  // Thinking overrides sleep
  pick = mascotCore.decideStage(stage, t0 + 70000, { state: 'thinking', animation: 'thinking', priority: 6 }, around);
  assert.equal(pick.key, 'thinking');
  assert.equal(stage.asleep, false);

  // Attention moment queues behind higher priority error moment and promotes when error expires
  assert.equal(mascotCore.takeMoment(stage, 'error', t0 + 71000), true);
  assert.equal(mascotCore.takeMoment(stage, 'attention', t0 + 71500), false);
  assert.equal(stage.queued, 'attention');
  pick = mascotCore.decideStage(stage, t0 + 72000, { state: 'idle', animation: 'idle', priority: 1 }, around);
  assert.equal(pick.key, 'error');
  pick = mascotCore.decideStage(stage, t0 + 76000, { state: 'idle', animation: 'idle', priority: 1 }, around);
  assert.equal(pick.key, 'happy');
});

test('levelFromActiveInfo maps Antigravity trajectory states accurately', () => {
  assert.equal(mascotCore.levelFromActiveInfo(null).state, 'idle');
  assert.equal(mascotCore.levelFromActiveInfo({ isRunning: true, isThinking: true }).animation, 'thinking');
  assert.equal(mascotCore.levelFromActiveInfo({ isRunning: true, isThinking: false }).animation, 'typing');
  assert.equal(mascotCore.levelFromActiveInfo({ hasError: true, isRunning: true }).animation, 'error');
  assert.equal(mascotCore.levelFromActiveInfo({ hasRunningSubagents: true }).animation, 'conducting');
  assert.equal(mascotCore.levelFromActiveInfo({ isRunning: true, hasRunningSubagents: true }).animation, 'typing');
});

test('collectRunningSubagents discovers active child/nested subagents and filters terminal states', () => {
  const parentId = 'conv-parent';
  const summaries = {
    [parentId]: { status: 1, hasRunningSubagents: true },
    'sub-2': {
      status: 2,
      summary: 'Run checks',
      createdTime: { seconds: 200 },
      trajectoryMetadata: { parentConversationId: parentId, subagentSpec: { role: 'Test Runner' } },
    },
    'sub-1': {
      status: 2,
      summary: 'Inspect code',
      createdTime: { seconds: 100 },
      trajectoryMetadata: { parentConversationId: parentId, subagentSpec: { role: 'Researcher' } },
    },
    'sub-nested': {
      status: 4,
      createdTime: { seconds: 300 },
      trajectoryMetadata: { parentConversationId: 'sub-1', rootConversationId: parentId, subagentSpec: { role: 'Nested Worker' } },
    },
    'sub-wait': {
      status: 9,
      waitingForUser: true,
      createdTime: { seconds: 400 },
      trajectoryMetadata: { parentConversationId: parentId, subagentSpec: { role: 'Browser Agent' } },
    },
    'sub-inactive': {
      status: 'INACTIVE',
      trajectoryMetadata: { parentConversationId: parentId },
    },
    'sub-not-running': {
      status: 'NOT_RUNNING',
      trajectoryMetadata: { parentConversationId: parentId },
    },
    'sub-done': {
      status: 1,
      trajectoryMetadata: { parentConversationId: parentId },
    },
    'sub-killed': {
      status: 2,
      killed: true,
      trajectoryMetadata: { parentConversationId: parentId },
    },
    'other-sub': {
      status: 2,
      trajectoryMetadata: { parentConversationId: 'other-parent' },
    },
  };

  const liveMap = {
    'sub-1': {
      status: 2,
      trajectorySlice: { stepsInSlice: [{ step: { case: 'plannerResponse', value: { thinking: 'analyzing' } }, status: 2 }] },
    },
    'sub-2': {
      status: 2,
      trajectorySlice: { stepsInSlice: [{ step: { case: 'runCommand', value: {} }, status: 2, metadata: { toolCall: { name: 'run_command' } } }] },
    },
  };

  const running = mascotCore.collectRunningSubagents(summaries, parentId, {
    getLiveState: (id) => {
      if (id === 'sub-nested') throw new Error('provider unavailable');
      return liveMap[id] || null;
    },
    fallbackSubagents: [
      { id: 'sub-killed', isRunning: true },
      { id: 'sub-done', isRunning: true },
      { id: 'sub-fb', isRunning: true, role: 'Fallback Worker', createdAtSec: 500 },
    ],
  });

  assert.deepEqual(running.map((s) => s.id), ['sub-1', 'sub-2', 'sub-nested', 'sub-wait', 'sub-fb']);
  assert.equal(running[0].role, 'Researcher');
  assert.equal(mascotCore.subagentAnimation(running[0], 0), 'thinking');
  assert.equal(running[1].toolName, 'run_command');
  assert.equal(mascotCore.subagentAnimation(running[1], 1), 'building');
  assert.equal(mascotCore.subagentAnimation(running[3], 3), 'notification');
  assert.equal(mascotCore.subagentAnimation({ exiting: true, exitOutcome: 'done' }, 0), 'happy');
  assert.equal(mascotCore.subagentAnimation({ exiting: true, exitOutcome: 'error' }, 0), 'error');
  assert.deepEqual(mascotCore.collectRunningSubagents([], parentId), []);
});
