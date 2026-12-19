import test from 'node:test';
import assert from 'node:assert/strict';
import {
  evaluateAutoUploadSystemReadiness,
  extractIncomingTelegramMediaAttachment,
  parseBotUploadCommand,
} from './telegramAutoUpload';

test('parseBotUploadCommand parses /post with explicit quality, caption, and default 360p fallback', () => {
  assert.deepEqual(parseBotUploadCommand('/post https://example.com/v1', '360p'), {
    matched: true,
    missingUrl: false,
    url: 'https://example.com/v1',
    quality: '360p',
    caption: undefined,
  });

  assert.deepEqual(
    parseBotUploadCommand('/post 720p https://example.com/v2 | Demo Title', '360p'),
    {
      matched: true,
      missingUrl: false,
      url: 'https://example.com/v2',
      quality: '720p',
      caption: 'Demo Title',
    }
  );

  assert.deepEqual(parseBotUploadCommand('/480p https://example.com/v3', '360p'), {
    matched: true,
    missingUrl: false,
    url: 'https://example.com/v3',
    quality: '480p',
    caption: undefined,
  });

  assert.deepEqual(parseBotUploadCommand('https://example.com/bare', '360p'), {
    matched: true,
    missingUrl: false,
    url: 'https://example.com/bare',
    quality: '360p',
    caption: undefined,
  });

  assert.deepEqual(parseBotUploadCommand('/post 360p', '720p'), {
    matched: true,
    missingUrl: true,
    url: null,
    quality: '360p',
  });

  assert.deepEqual(parseBotUploadCommand('/status', '360p'), {
    matched: false,
    missingUrl: false,
    url: null,
    quality: '360p',
  });
});

test('evaluateAutoUploadSystemReadiness returns ready when all stages pass', () => {
  const report = evaluateAutoUploadSystemReadiness({
    hasToken: true,
    botAuthOk: true,
    botPaused: false,
    autoSend: true,
    uploadDeliveryMode: 'smart_10gb',
    ffmpegReady: true,
    ytDlpReady: true,
    enabledChannelCount: 3,
    postableChannelCount: 3,
    activeWatcherCount: 2,
    floodWaitSeconds: 0,
  });

  assert.equal(report.overallStatus, 'ready');
  assert.equal(report.canRunLiveTest, true);
  assert.equal(report.stages.every((s) => s.status === 'pass'), true);
});

test('evaluateAutoUploadSystemReadiness returns blocked and blocks live test on unauthorized token', () => {
  const report = evaluateAutoUploadSystemReadiness({
    hasToken: true,
    botAuthOk: false,
    botAuthError: 'Unauthorized',
    botPaused: false,
    autoSend: true,
    uploadDeliveryMode: 'smart_10gb',
    ffmpegReady: true,
    ytDlpReady: true,
    enabledChannelCount: 6,
    postableChannelCount: null,
    activeWatcherCount: 0,
    floodWaitSeconds: 0,
  });

  assert.equal(report.overallStatus, 'blocked');
  assert.equal(report.canRunLiveTest, false);
  const authStage = report.stages.find((s) => s.id === 'auth');
  assert.equal(authStage?.status, 'fail');
  assert.equal(authStage?.summary, 'Unauthorized');
});

test('evaluateAutoUploadSystemReadiness returns degraded when bot is paused or only subset of channels are postable', () => {
  const report = evaluateAutoUploadSystemReadiness({
    hasToken: true,
    botAuthOk: true,
    botPaused: true,
    autoSend: true,
    uploadDeliveryMode: 'smart_10gb',
    ffmpegReady: true,
    ytDlpReady: true,
    enabledChannelCount: 4,
    postableChannelCount: 2,
    activeWatcherCount: 1,
    floodWaitSeconds: 0,
  });

  assert.equal(report.overallStatus, 'degraded');
  assert.equal(report.canRunLiveTest, true);
  assert.equal(report.stages.find((s) => s.id === 'automation')?.status, 'warn');
  assert.equal(report.stages.find((s) => s.id === 'channels')?.status, 'warn');
});

test('extractIncomingTelegramMediaAttachment detects video, video document, and caption', () => {
  const vid = extractIncomingTelegramMediaAttachment({
    video: { file_id: 'FILE_VID_1', file_name: 'clip.mp4', file_size: 4096000, mime_type: 'video/mp4' },
    caption: 'Watch now',
  });
  assert.deepEqual(vid, {
    kind: 'video',
    method: 'sendVideo',
    payloadField: 'video',
    fileId: 'FILE_VID_1',
    fileName: 'clip.mp4',
    fileSizeBytes: 4096000,
    mimeType: 'video/mp4',
    caption: 'Watch now',
  });

  const docVid = extractIncomingTelegramMediaAttachment({
    document: { file_id: 'FILE_DOC_1', file_name: 'movie.mkv', file_size: 9000000, mime_type: 'video/x-matroska' },
  });
  assert.equal(docVid?.method, 'sendVideo');
  assert.equal(docVid?.payloadField, 'video');
  assert.equal(docVid?.fileName, 'movie.mkv');

  assert.equal(extractIncomingTelegramMediaAttachment({ text: '/status' }), null);
});

