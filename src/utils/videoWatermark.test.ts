import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildWatermarkFilterComplex,
  normalizeWatermarkConfig,
  sanitizeWatermarkTextForDrawtext,
  getOverlayCoordinates,
} from './videoWatermark';

test('normalizeWatermarkConfig clamps bounds and falls back safely for invalid colors or modes', () => {
  const cfg = normalizeWatermarkConfig({
    mode: 'invalid' as any,
    position: 'center',
    opacity: 5,
    scalePercent: 2,
    marginPx: 500,
    textColor: 'javascript:alert(1)',
    fontSize: 120,
    textBgOpacity: -1,
    text: '  FluxLoad\nOfficial  ',
  });

  assert.equal(cfg.mode, 'both');
  assert.equal(cfg.position, 'center');
  assert.equal(cfg.opacity, 1);
  assert.equal(cfg.scalePercent, 8);
  assert.equal(cfg.marginPx, 96);
  assert.equal(cfg.textColor, '#ffffff');
  assert.equal(cfg.fontSize, 72);
  assert.equal(cfg.textBgOpacity, 0);
  assert.equal(cfg.text, 'FluxLoad Official');
});

test('sanitizeWatermarkTextForDrawtext escapes colons, quotes, backslashes, and percent signs', () => {
  const escaped = sanitizeWatermarkTextForDrawtext("100% @Flux:Load's \\Clip");
  assert.equal(escaped, "100\\% @Flux\\:Load\\'s \\\\Clip");
});

test('getOverlayCoordinates maps corner and center positions with margin', () => {
  assert.deepEqual(getOverlayCoordinates('top-left', 16), { x: '16', y: '16' });
  assert.deepEqual(getOverlayCoordinates('bottom-right', 24), {
    x: 'main_w-overlay_w-24',
    y: 'main_h-overlay_h-24',
  });
  assert.deepEqual(getOverlayCoordinates('center', 20), {
    x: '(main_w-overlay_w)/2',
    y: '(main_h-overlay_h)/2',
  });
});

test('buildWatermarkFilterComplex produces valid ffmpeg filtergraph for sticker, text, and both modes', () => {
  const stickerOnly = buildWatermarkFilterComplex({
    hasSticker: true,
    config: normalizeWatermarkConfig({ mode: 'sticker', position: 'top-right', scalePercent: 20, opacity: 0.75 }),
  });
  assert.equal(stickerOnly.appliedModes, 'sticker');
  assert.match(stickerOnly.filterComplex, /scale2ref=w=main_w\*0\.200:h=ow\/mdar/);
  assert.match(stickerOnly.filterComplex, /overlay=main_w-overlay_w-20:20\[vout\]$/);

  const textOnly = buildWatermarkFilterComplex({
    hasSticker: false,
    config: normalizeWatermarkConfig({ mode: 'text', position: 'bottom-left', text: 'FluxLoad:HD', textBgOpacity: 0 }),
  });
  assert.equal(textOnly.appliedModes, 'text');
  assert.match(textOnly.filterComplex, /^\[0:v\]drawtext=/);
  assert.match(textOnly.filterComplex, /text='FluxLoad\\:HD'/);
  assert.doesNotMatch(textOnly.filterComplex, /box=1/);

  const combined = buildWatermarkFilterComplex({
    hasSticker: true,
    config: normalizeWatermarkConfig({ mode: 'both', position: 'bottom-right', text: '@FluxLoad' }),
  });
  assert.equal(combined.appliedModes, 'both');
  assert.match(combined.filterComplex, /overlay=main_w-overlay_w-20:main_h-overlay_h-20,drawtext=/);
  assert.match(combined.filterComplex, /:x=20:y=h-th-20:box=1:boxcolor=black@0\.45:boxborderw=8\[vout\]$/);
});
