import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildSandboxedAdSrcDoc,
  clampAdFrameHeight,
  computeAdsSummary,
  createDefaultWebsiteAdsConfig,
  normalizeWebsiteAdsConfig,
  sanitizeAdImageUrl,
  sanitizeAdUrl,
  shouldRenderAdSlot,
} from './websiteAds';

test('sanitizeAdUrl and sanitizeAdImageUrl allow only safe protocols and relative image paths', () => {
  assert.equal(sanitizeAdUrl('https://example.com/offer'), 'https://example.com/offer');
  assert.equal(sanitizeAdUrl('http://example.com/ad'), 'http://example.com/ad');
  assert.equal(sanitizeAdUrl('javascript:alert(1)'), '');
  assert.equal(sanitizeAdUrl('data:text/html,<script>alert(1)</script>'), '');
  assert.equal(sanitizeAdImageUrl('/banner.png'), '/banner.png');
  assert.equal(sanitizeAdImageUrl('//evil.com/x.png'), '');
  assert.equal(sanitizeAdImageUrl('https://cdn.example.com/ad.webp'), 'https://cdn.example.com/ad.webp');
});

test('shouldRenderAdSlot shows only one placeholder when no live ads exist and switches to live when configured', () => {
  const cfg = createDefaultWebsiteAdsConfig();
  assert.equal(shouldRenderAdSlot(cfg, 'top_banner'), 'hidden');
  assert.equal(shouldRenderAdSlot(cfg, 'in_feed'), 'placeholder');
  assert.equal(shouldRenderAdSlot(cfg, 'footer_banner'), 'hidden');

  const withLiveTop = normalizeWebsiteAdsConfig(
    {
      slots: {
        ...cfg.slots,
        top_banner: {
          ...cfg.slots.top_banner,
          enabled: true,
          mode: 'sponsor',
          title: 'Fast Cloud VPS',
          targetUrl: 'https://example.com/vps',
        },
      },
    },
    cfg
  );

  assert.equal(shouldRenderAdSlot(withLiveTop, 'top_banner'), 'live');
  assert.equal(shouldRenderAdSlot(withLiveTop, 'in_feed'), 'hidden');
  assert.equal(shouldRenderAdSlot({ ...withLiveTop, globalEnabled: false }, 'top_banner'), 'hidden');
});

test('computeAdsSummary calculates real active slots, totals, and CTR cleanly', () => {
  const cfg = createDefaultWebsiteAdsConfig();
  const updated = normalizeWebsiteAdsConfig(
    {
      slots: {
        ...cfg.slots,
        in_feed: {
          ...cfg.slots.in_feed,
          enabled: true,
          mode: 'sponsor',
          title: 'Sponsor Title',
          targetUrl: 'https://example.com',
          impressions: 200,
          clicks: 9,
        },
        footer_banner: {
          ...cfg.slots.footer_banner,
          enabled: true,
          mode: 'code',
          embedCode: '<div>Ad</div>',
          impressions: 100,
          clicks: 6,
        },
      },
    },
    cfg
  );

  const summary = computeAdsSummary(updated);
  assert.equal(summary.activeSlots, 2);
  assert.equal(summary.totalSlots, 3);
  assert.equal(summary.totalImpressions, 300);
  assert.equal(summary.totalClicks, 15);
  assert.equal(summary.ctrPercent, 5);

  const emptySummary = computeAdsSummary(createDefaultWebsiteAdsConfig());
  assert.equal(emptySummary.ctrPercent, null);
  assert.equal(emptySummary.activeSlots, 0);
});

test('buildSandboxedAdSrcDoc wraps snippet in isolated HTML document with resize reporter', () => {
  const doc = buildSandboxedAdSrcDoc('<a href="https://example.com">Sponsor</a>', 'footer_banner');
  assert.match(doc, /<!DOCTYPE html>/);
  assert.match(doc, /<a href="https:\/\/example\.com">Sponsor<\/a>/);
  assert.match(doc, /fluxload-ad-size/);
  assert.match(doc, /"footer_banner"/);
});

test('clampAdFrameHeight clamps invalid, zero, small, and oversized iframe heights safely', () => {
  assert.equal(clampAdFrameHeight(0), 0);
  assert.equal(clampAdFrameHeight(-20), 0);
  assert.equal(clampAdFrameHeight(Number.NaN), 0);
  assert.equal(clampAdFrameHeight('90'), 0);
  assert.equal(clampAdFrameHeight(24), 60);
  assert.equal(clampAdFrameHeight(120.2), 121);
  assert.equal(clampAdFrameHeight(1500), 600);
});
