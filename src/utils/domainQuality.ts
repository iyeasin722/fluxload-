export type AutoDomainQuality = '144p' | '240p' | '360p' | '480p' | '720p' | '1080p' | 'best';

export interface AutoDomainQualityOption {
  value: AutoDomainQuality;
  label: string;
  shortLabel: string;
  hint: string;
}

export const AUTO_DOMAIN_QUALITY_OPTIONS: AutoDomainQualityOption[] = [
  {
    value: '360p',
    label: '360p (Telegram Fast)',
    shortLabel: '360p',
    hint: 'Compact file size & fastest Telegram upload',
  },
  {
    value: '480p',
    label: '480p (SD Balanced)',
    shortLabel: '480p',
    hint: 'Balanced clarity & size',
  },
  {
    value: '720p',
    label: '720p (HD)',
    shortLabel: '720p',
    hint: 'Standard HD quality',
  },
  {
    value: '1080p',
    label: '1080p (Full HD)',
    shortLabel: '1080p',
    hint: 'Larger files, slower upload',
  },
  {
    value: '240p',
    label: '240p (Ultra Saver)',
    shortLabel: '240p',
    hint: 'Minimal bandwidth usage',
  },
  {
    value: 'best',
    label: 'Best Available',
    shortLabel: 'Best',
    hint: 'Maximum source resolution',
  },
];

const VALID_QUALITIES = new Set<string>(['144p', '240p', '360p', '480p', '720p', '1080p', 'best']);

export function normalizeAutoDomainQuality(
  input?: string | null,
  fallback: AutoDomainQuality = '360p'
): AutoDomainQuality {
  if (!input || typeof input !== 'string') return fallback;
  const cleaned = input.trim().toLowerCase();
  if (cleaned === 'auto' || cleaned === 'best') return 'best';
  const withP = /^\d{3,4}$/.test(cleaned) ? `${cleaned}p` : cleaned;
  if (VALID_QUALITIES.has(withP)) {
    return withP as AutoDomainQuality;
  }
  return fallback;
}

export function selectBestStreamVariant<
  T extends { quality: string; height: number; url: string }
>(variants: T[], requestedQuality?: string): T | null {
  if (!Array.isArray(variants) || variants.length === 0) return null;

  const sorted = [...variants].sort((a, b) => a.height - b.height);
  const reqQ = (requestedQuality || 'best').trim().toLowerCase();

  if (reqQ === 'best' || reqQ === 'auto') {
    return sorted[sorted.length - 1];
  }

  const targetH = reqQ === '4k' || reqQ === '2160p' ? 2160 : parseInt(reqQ, 10) || 720;
  const exact = sorted.find((v) => v.quality.toLowerCase() === reqQ || v.height === targetH);
  if (exact) return exact;

  const bounded = [...sorted].reverse().find((v) => v.height <= targetH);
  if (bounded) return bounded;

  // All variants exceed target height -> choose smallest available rather than largest
  return sorted[0];
}

export function shouldAutoPostTaskToTelegram(params: {
  botPaused?: boolean;
  globalAutoSend?: boolean;
  forceTelegramBroadcast?: boolean;
  skipTelegramBroadcast?: boolean;
}): boolean {
  if (params.skipTelegramBroadcast) return false;
  if (params.forceTelegramBroadcast) {
    // Respect Master Bot Pause even on watcher/queued runs unless bypassed explicitly
    return !params.botPaused;
  }
  if (params.botPaused) return false;
  if (params.globalAutoSend === false) return false;
  return true;
}

export function resolveEffectiveDownloadQuality(
  requestedQuality: string | null | undefined,
  opts: {
    botPaused?: boolean;
    autoSend?: boolean;
    autoUploadQuality?: string | null;
  }
): string {
  const explicit = typeof requestedQuality === 'string' ? requestedQuality.trim() : '';
  if (explicit) {
    return explicit;
  }
  if (!opts.botPaused && opts.autoSend !== false) {
    return normalizeAutoDomainQuality(opts.autoUploadQuality, '360p');
  }
  return 'best';
}

export function buildBoundedExtractorFormat(
  platform: 'instagram' | 'tiktok_telegram',
  quality: string | null | undefined
): string {
  const reqQ = typeof quality === 'string' ? quality.trim().toLowerCase() : '';
  const heightMap: Record<string, number> = {
    '144p': 144,
    '240p': 240,
    '360p': 360,
    '480p': 480,
    '720p': 720,
    '1080p': 1080,
  };
  const maxHeight = heightMap[reqQ];

  if (platform === 'instagram') {
    if (maxHeight) {
      return `best[height<=${maxHeight}]/bestvideo[height<=${maxHeight}]+bestaudio/best/bestvideo+bestaudio`;
    }
    return 'best/bestvideo+bestaudio/bestvideo[ext=mp4]+bestaudio[ext=m4a]';
  }

  // TikTok & Telegram: prefer universal H.264/AVC1 while respecting requested max height
  if (maxHeight) {
    return `best[height<=${maxHeight}][vcodec^=h264][ext=mp4]/best[height<=${maxHeight}][vcodec^=avc1][ext=mp4]/bestvideo[height<=${maxHeight}][vcodec^=h264]+bestaudio/bestvideo[height<=${maxHeight}][ext=mp4]+bestaudio[ext=m4a]/best[height<=${maxHeight}][ext=mp4]/best[height<=${maxHeight}]/best[vcodec^=h264][ext=mp4]/best[ext=mp4]/best`;
  }
  return 'best[vcodec^=h264][ext=mp4]/best[vcodec^=avc1][ext=mp4]/bestvideo[vcodec^=h264]+bestaudio/bestvideo[ext=mp4]+bestaudio[ext=m4a]/best[ext=mp4]/best';
}

