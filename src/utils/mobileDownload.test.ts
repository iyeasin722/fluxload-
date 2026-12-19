import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildDirectDownloadUrl,
  extractFirstQueryString,
  isMobileDevice,
  pickDownloadStrategy,
} from './mobileDownload';

test('isMobileDevice detects Android, iOS, iPadOS, and in-app WebViews', () => {
  assert.equal(isMobileDevice('Mozilla/5.0 (Linux; Android 14; Pixel 8) Chrome/120.0'), true);
  assert.equal(isMobileDevice('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Safari/604.1'), true);
  assert.equal(isMobileDevice('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Safari/605.1', 5), true);
  assert.equal(isMobileDevice('Mozilla/5.0 (Linux; Android 13) Telegram-Android/10.5', 0), true);
  assert.equal(isMobileDevice('Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/120.0', 0), false);
});

test('buildDirectDownloadUrl deduplicates filename and download params cleanly', () => {
  const rel = buildDirectDownloadUrl('/api/file/abc123?filename=old.mp4', 'new_video.mp4');
  assert.equal(rel, '/api/file/abc123?filename=new_video.mp4&download=true');

  const abs = buildDirectDownloadUrl(
    'https://ais-pre-example.run.app/api/file/abc123?filename=a.mp4&download=false',
    'b.mp4'
  );
  assert.equal(abs, 'https://ais-pre-example.run.app/api/file/abc123?filename=b.mp4&download=true');
});

test('pickDownloadStrategy uses direct OS download on mobile and blob on desktop', () => {
  assert.equal(pickDownloadStrategy({ isMobile: true }), 'direct');
  assert.equal(pickDownloadStrategy({ isMobile: false, forceDirect: true }), 'direct');
  assert.equal(pickDownloadStrategy({ isMobile: false }), 'blob');
});

test('extractFirstQueryString handles duplicated Express array query params', () => {
  assert.equal(extractFirstQueryString('video.mp4'), 'video.mp4');
  assert.equal(extractFirstQueryString(['first.mp4', 'second.mp4']), 'first.mp4');
  assert.equal(extractFirstQueryString(['', 'fallback.mp4']), 'fallback.mp4');
  assert.equal(extractFirstQueryString(undefined), undefined);
});
