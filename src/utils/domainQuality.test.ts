import test from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeAutoDomainQuality,
  selectBestStreamVariant,
  shouldAutoPostTaskToTelegram,
  resolveEffectiveDownloadQuality,
  buildBoundedExtractorFormat,
} from './domainQuality';

test('normalizeAutoDomainQuality defaults to 360p for empty or invalid values', () => {
  assert.equal(normalizeAutoDomainQuality(undefined), '360p');
  assert.equal(normalizeAutoDomainQuality(''), '360p');
  assert.equal(normalizeAutoDomainQuality('invalid'), '360p');
  assert.equal(normalizeAutoDomainQuality('360'), '360p');
  assert.equal(normalizeAutoDomainQuality(' 480P '), '480p');
  assert.equal(normalizeAutoDomainQuality('auto'), 'best');
  assert.equal(normalizeAutoDomainQuality('720p'), '720p');
});

test('selectBestStreamVariant picks 360p exact or closest compact stream', () => {
  const variants = [
    { quality: '240p', height: 240, url: 'https://cdn.example/240.m3u8' },
    { quality: '360p', height: 360, url: 'https://cdn.example/360.m3u8' },
    { quality: '720p', height: 720, url: 'https://cdn.example/720.m3u8' },
    { quality: '1080p', height: 1080, url: 'https://cdn.example/1080.m3u8' },
  ];

  assert.equal(selectBestStreamVariant(variants, '360p')?.quality, '360p');
  assert.equal(selectBestStreamVariant(variants, '480p')?.quality, '360p');
  assert.equal(selectBestStreamVariant(variants, 'best')?.quality, '1080p');

  // When all available variants are higher than 360p, pick the smallest (480p), not 1080p
  const hdOnly = [
    { quality: '480p', height: 480, url: 'https://cdn.example/480.m3u8' },
    { quality: '720p', height: 720, url: 'https://cdn.example/720.m3u8' },
    { quality: '1080p', height: 1080, url: 'https://cdn.example/1080.m3u8' },
  ];
  assert.equal(selectBestStreamVariant(hdOnly, '360p')?.quality, '480p');
});

test('shouldAutoPostTaskToTelegram respects skip, force, pause, and globalAutoSend flags', () => {
  assert.equal(
    shouldAutoPostTaskToTelegram({
      botPaused: false,
      globalAutoSend: true,
      skipTelegramBroadcast: true,
    }),
    false
  );
  assert.equal(
    shouldAutoPostTaskToTelegram({
      botPaused: false,
      globalAutoSend: false,
      forceTelegramBroadcast: true,
    }),
    true
  );
  assert.equal(
    shouldAutoPostTaskToTelegram({
      botPaused: true,
      globalAutoSend: true,
      forceTelegramBroadcast: true,
    }),
    false
  );
  assert.equal(
    shouldAutoPostTaskToTelegram({
      botPaused: false,
      globalAutoSend: true,
    }),
    true
  );
});

test('resolveEffectiveDownloadQuality defaults empty quality to autoUploadQuality when auto-post is active', () => {
  assert.equal(
    resolveEffectiveDownloadQuality(undefined, {
      botPaused: false,
      autoSend: true,
      autoUploadQuality: '360p',
    }),
    '360p'
  );
  assert.equal(
    resolveEffectiveDownloadQuality('', {
      botPaused: false,
      autoSend: true,
      autoUploadQuality: '480p',
    }),
    '480p'
  );
  assert.equal(
    resolveEffectiveDownloadQuality('720p', {
      botPaused: false,
      autoSend: true,
      autoUploadQuality: '360p',
    }),
    '720p'
  );
  assert.equal(
    resolveEffectiveDownloadQuality(undefined, {
      botPaused: true,
      autoSend: true,
      autoUploadQuality: '360p',
    }),
    'best'
  );
  assert.equal(
    resolveEffectiveDownloadQuality(undefined, {
      botPaused: false,
      autoSend: false,
      autoUploadQuality: '360p',
    }),
    'best'
  );
});

test('buildBoundedExtractorFormat honors 360p height caps on Instagram, TikTok, and Telegram', () => {
  const ig360 = buildBoundedExtractorFormat('instagram', '360p');
  assert.ok(ig360.includes('height<=360'));

  const igBest = buildBoundedExtractorFormat('instagram', 'best');
  assert.ok(!igBest.includes('height<='));

  const tt360 = buildBoundedExtractorFormat('tiktok_telegram', '360p');
  assert.ok(tt360.includes('height<=360'));
  assert.ok(tt360.includes('vcodec^=h264'));

  const ttBest = buildBoundedExtractorFormat('tiktok_telegram', 'best');
  assert.ok(!ttBest.includes('height<='));
});

