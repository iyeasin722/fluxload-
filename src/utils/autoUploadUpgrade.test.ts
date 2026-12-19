import test from 'node:test';
import assert from 'node:assert/strict';
import {
  planCompactTelegramTranscode,
  isTokenExpiredError,
  classifyRetryError,
  upsertRetryQueueItem,
  summarizeRetryQueue,
  isAutoRetryableOnRecovery,
  getTokenReconnectGuidance,
} from './autoUploadUpgrade';

test('planCompactTelegramTranscode keeps local HD and plans 360p copy when source exceeds target', () => {
  const plan1080 = planCompactTelegramTranscode({
    filePath: '/tmp/video_1080p.mp4',
    sourceHeight: 1080,
    targetQuality: '360p',
  });
  assert.equal(plan1080.shouldTranscode, true);
  assert.equal(plan1080.targetHeight, 360);
  assert.ok(plan1080.ffmpegArgs.some((a) => a.includes('360')));
  assert.ok(plan1080.ffmpegArgs.includes('+faststart'));

  const plan360 = planCompactTelegramTranscode({
    filePath: '/tmp/video_360p.mp4',
    sourceHeight: 360,
    targetQuality: '360p',
  });
  assert.equal(plan360.shouldTranscode, false);

  const planAudio = planCompactTelegramTranscode({
    filePath: '/tmp/audio.mp3',
    sourceHeight: 1080,
    targetQuality: '360p',
    isAudio: true,
  });
  assert.equal(planAudio.shouldTranscode, false);

  const planBest = planCompactTelegramTranscode({
    filePath: '/tmp/video_1080p.mp4',
    sourceHeight: 1080,
    targetQuality: 'best',
  });
  assert.equal(planBest.shouldTranscode, false);
});

test('classifyRetryError and isTokenExpiredError detect auth, network, and permission errors', () => {
  assert.equal(isTokenExpiredError('Unauthorized'), true);
  assert.equal(isTokenExpiredError('HTTP 401 invalid token'), true);
  assert.equal(isTokenExpiredError('Forbidden: bot is not a member'), false);

  assert.equal(classifyRetryError('Unauthorized'), 'auth_expired');
  assert.equal(classifyRetryError('fetch failed: ECONNRESET'), 'network');
  assert.equal(classifyRetryError('Too Many Requests: retry after 20'), 'network');
  assert.equal(classifyRetryError('Forbidden: bot is not an administrator'), 'permission');
  assert.equal(classifyRetryError('Media file not found on server'), 'file_missing');

  assert.equal(isAutoRetryableOnRecovery('auth_expired'), true);
  assert.equal(isAutoRetryableOnRecovery('network'), true);
  assert.equal(isAutoRetryableOnRecovery('permission'), false);
  assert.equal(isAutoRetryableOnRecovery('file_missing'), false);
});

test('upsertRetryQueueItem deduplicates by task/filePath and increments attempts', () => {
  const first = upsertRetryQueueItem([], {
    taskId: 'task-1',
    title: 'Sample HD Video',
    filePath: '/tmp/sample.mp4',
    targetChats: ['@FluxLoad'],
    targetQuality: '360p',
    error: 'Unauthorized',
    nowIso: '2026-12-18T10:00:00.000Z',
  });
  assert.equal(first.length, 1);
  assert.equal(first[0].attempts, 1);
  assert.equal(first[0].reasonCategory, 'auth_expired');

  const second = upsertRetryQueueItem(first, {
    taskId: 'task-1',
    title: 'Sample HD Video',
    filePath: '/tmp/sample.mp4',
    targetChats: ['@FluxLoad'],
    targetQuality: '360p',
    error: 'fetch failed: ETIMEDOUT',
    nowIso: '2026-12-18T10:05:00.000Z',
  });
  assert.equal(second.length, 1);
  assert.equal(second[0].attempts, 2);
  assert.equal(second[0].reasonCategory, 'network');

  const summary = summarizeRetryQueue(second);
  assert.equal(summary.total, 1);
  assert.equal(summary.networkWaiting, 1);
  assert.equal(summary.authBlocked, 0);

  const steps = getTokenReconnectGuidance('black_world722_bot');
  assert.equal(steps.length, 3);
  assert.ok(steps[0].includes('@black_world722_bot'));
});
