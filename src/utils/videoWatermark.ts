export type WatermarkOverlayMode = 'sticker' | 'text' | 'both';

export type WatermarkPosition =
  | 'top-left'
  | 'top-right'
  | 'bottom-left'
  | 'bottom-right'
  | 'center';

export interface VideoWatermarkConfig {
  mode: WatermarkOverlayMode;
  position: WatermarkPosition;
  opacity: number;
  scalePercent: number;
  marginPx: number;
  text: string;
  textColor: string;
  fontSize: number;
  textBgOpacity: number;
}

export const DEFAULT_VIDEO_WATERMARK_CONFIG: VideoWatermarkConfig = {
  mode: 'both',
  position: 'bottom-right',
  opacity: 0.88,
  scalePercent: 18,
  marginPx: 20,
  text: '@FluxLoad',
  textColor: '#ffffff',
  fontSize: 28,
  textBgOpacity: 0.45,
};

const VALID_MODES = new Set<WatermarkOverlayMode>(['sticker', 'text', 'both']);
const VALID_POSITIONS = new Set<WatermarkPosition>([
  'top-left',
  'top-right',
  'bottom-left',
  'bottom-right',
  'center',
]);

export function clampNumber(value: unknown, min: number, max: number, fallback: number): number {
  const num = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.min(max, Math.max(min, num));
}

export function sanitizeHexColor(value: unknown, fallback = '#ffffff'): string {
  const raw = typeof value === 'string' ? value.trim() : '';
  return /^#[0-9a-fA-F]{6}$/.test(raw) ? raw.toLowerCase() : fallback;
}

export function normalizeWatermarkConfig(
  input: Partial<VideoWatermarkConfig> | undefined | null
): VideoWatermarkConfig {
  const src = input || {};
  const mode = VALID_MODES.has(src.mode as WatermarkOverlayMode)
    ? (src.mode as WatermarkOverlayMode)
    : DEFAULT_VIDEO_WATERMARK_CONFIG.mode;
  const position = VALID_POSITIONS.has(src.position as WatermarkPosition)
    ? (src.position as WatermarkPosition)
    : DEFAULT_VIDEO_WATERMARK_CONFIG.position;

  const rawText = typeof src.text === 'string' ? src.text.replace(/[\r\n]+/g, ' ').trim() : '';
  const text = rawText.slice(0, 80) || DEFAULT_VIDEO_WATERMARK_CONFIG.text;

  return {
    mode,
    position,
    opacity: Number(clampNumber(src.opacity, 0.1, 1, DEFAULT_VIDEO_WATERMARK_CONFIG.opacity).toFixed(2)),
    scalePercent: Math.round(clampNumber(src.scalePercent, 8, 45, DEFAULT_VIDEO_WATERMARK_CONFIG.scalePercent)),
    marginPx: Math.round(clampNumber(src.marginPx, 4, 96, DEFAULT_VIDEO_WATERMARK_CONFIG.marginPx)),
    text,
    textColor: sanitizeHexColor(src.textColor, DEFAULT_VIDEO_WATERMARK_CONFIG.textColor),
    fontSize: Math.round(clampNumber(src.fontSize, 14, 72, DEFAULT_VIDEO_WATERMARK_CONFIG.fontSize)),
    textBgOpacity: Number(
      clampNumber(src.textBgOpacity, 0, 0.9, DEFAULT_VIDEO_WATERMARK_CONFIG.textBgOpacity).toFixed(2)
    ),
  };
}

export function sanitizeWatermarkTextForDrawtext(text: string): string {
  return String(text || '')
    .replace(/[\r\n]+/g, ' ')
    .trim()
    .slice(0, 80)
    .replace(/\\/g, '\\\\')
    .replace(/:/g, '\\:')
    .replace(/'/g, "\\'")
    .replace(/%/g, '\\%');
}

export function getOverlayCoordinates(
  position: WatermarkPosition,
  marginPx: number
): { x: string; y: string } {
  const m = Math.max(0, Math.round(marginPx));
  switch (position) {
    case 'top-left':
      return { x: `${m}`, y: `${m}` };
    case 'top-right':
      return { x: `main_w-overlay_w-${m}`, y: `${m}` };
    case 'bottom-left':
      return { x: `${m}`, y: `main_h-overlay_h-${m}` };
    case 'center':
      return { x: `(main_w-overlay_w)/2`, y: `(main_h-overlay_h)/2` };
    case 'bottom-right':
    default:
      return { x: `main_w-overlay_w-${m}`, y: `main_h-overlay_h-${m}` };
  }
}

export function getDrawtextCoordinates(
  position: WatermarkPosition,
  marginPx: number,
  stackOppositeVertical = false
): { x: string; y: string } {
  const m = Math.max(0, Math.round(marginPx));
  if (stackOppositeVertical) {
    // When combining sticker + text, keep text neatly stacked opposite or beside without overlapping the sticker
    switch (position) {
      case 'top-left':
        return { x: `w-tw-${m}`, y: `${m}` };
      case 'top-right':
        return { x: `${m}`, y: `${m}` };
      case 'bottom-left':
        return { x: `w-tw-${m}`, y: `h-th-${m}` };
      case 'center':
        return { x: `(w-tw)/2`, y: `h-th-${m}` };
      case 'bottom-right':
      default:
        return { x: `${m}`, y: `h-th-${m}` };
    }
  }

  switch (position) {
    case 'top-left':
      return { x: `${m}`, y: `${m}` };
    case 'top-right':
      return { x: `w-tw-${m}`, y: `${m}` };
    case 'bottom-left':
      return { x: `${m}`, y: `h-th-${m}` };
    case 'center':
      return { x: `(w-tw)/2`, y: `(h-th)/2` };
    case 'bottom-right':
    default:
      return { x: `w-tw-${m}`, y: `h-th-${m}` };
  }
}

export function buildWatermarkFilterComplex(opts: {
  hasSticker: boolean;
  config: VideoWatermarkConfig;
  fontFile?: string;
}): { filterComplex: string; mapVideo: string; appliedModes: WatermarkOverlayMode } {
  const cfg = normalizeWatermarkConfig(opts.config);
  const useSticker = opts.hasSticker && (cfg.mode === 'sticker' || cfg.mode === 'both');
  const useText = (cfg.mode === 'text' || cfg.mode === 'both') && Boolean(cfg.text.trim());

  const fontFile = (opts.fontFile || '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf').replace(
    /:/g,
    '\\:'
  );
  const safeText = sanitizeWatermarkTextForDrawtext(cfg.text);
  const scaleFactor = (cfg.scalePercent / 100).toFixed(3);
  const textCoords = getDrawtextCoordinates(cfg.position, cfg.marginPx, useSticker && useText);

  const drawtextParts = [
    `fontfile=${fontFile}`,
    `text='${safeText}'`,
    `fontsize=${cfg.fontSize}`,
    `fontcolor=${cfg.textColor}@${cfg.opacity.toFixed(2)}`,
    `x=${textCoords.x}`,
    `y=${textCoords.y}`,
  ];
  if (cfg.textBgOpacity > 0) {
    drawtextParts.push(`box=1`, `boxcolor=black@${cfg.textBgOpacity.toFixed(2)}`, `boxborderw=8`);
  }
  const drawtextExpr = `drawtext=${drawtextParts.join(':')}`;

  if (useSticker && useText) {
    const ovCoords = getOverlayCoordinates(cfg.position, cfg.marginPx);
    const filterComplex =
      `[1:v]format=rgba,colorchannelmixer=aa=${cfg.opacity.toFixed(2)}[wm];` +
      `[wm][0:v]scale2ref=w=main_w*${scaleFactor}:h=ow/mdar[wm_s][base];` +
      `[base][wm_s]overlay=${ovCoords.x}:${ovCoords.y},${drawtextExpr}[vout]`;
    return { filterComplex, mapVideo: '[vout]', appliedModes: 'both' };
  }

  if (useSticker) {
    const ovCoords = getOverlayCoordinates(cfg.position, cfg.marginPx);
    const filterComplex =
      `[1:v]format=rgba,colorchannelmixer=aa=${cfg.opacity.toFixed(2)}[wm];` +
      `[wm][0:v]scale2ref=w=main_w*${scaleFactor}:h=ow/mdar[wm_s][base];` +
      `[base][wm_s]overlay=${ovCoords.x}:${ovCoords.y}[vout]`;
    return { filterComplex, mapVideo: '[vout]', appliedModes: 'sticker' };
  }

  // Text only
  return {
    filterComplex: `[0:v]${drawtextExpr}[vout]`,
    mapVideo: '[vout]',
    appliedModes: 'text',
  };
}
