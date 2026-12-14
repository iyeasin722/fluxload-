import test from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeAutoDomainQuality,
  selectBestStreamVariant,
  shouldAutoPostTaskToTelegram,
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
