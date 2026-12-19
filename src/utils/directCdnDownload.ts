export interface YtDlpFormatEntry {
  url?: string;
  ext?: string;
  vcodec?: string;
  acodec?: string;
  height?: number;
  width?: number;
  filesize?: number;
  filesize_approx?: number;
  protocol?: string;
  format_note?: string;
  tbr?: number;
  abr?: number;
}

export interface DirectLinkCandidate {
  directUrl: string;
  ext: string;
  height: number | null;
  qualityLabel: string;
  filesize: number | null;
  isAudioOnly: boolean;
}

const IP_LOCKED_HOST_PATTERNS = [
  'googlevideo.com',
  'youtube.com',
  'youtu.be',
];

export function isDirectHostSafeForClient(rawUrl?: string | null): {
  safe: boolean;
  reason?: string;
} {
  if (!rawUrl || typeof rawUrl !== 'string') {
    return { safe: false, reason: 'Missing media URL' };
  }
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return { safe: false, reason: 'Invalid media URL' };
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return { safe: false, reason: 'Unsupported URL protocol' };
  }
  const lowerHost = parsed.hostname.toLowerCase();
  const lowerPath = parsed.pathname.toLowerCase();

  if (lowerPath.endsWith('.m3u8') || lowerPath.endsWith('.mpd')) {
    return { safe: false, reason: 'Adaptive stream (HLS/DASH) requires server muxing' };
  }
  if (IP_LOCKED_HOST_PATTERNS.some((p) => lowerHost.includes(p))) {
    return { safe: false, reason: 'YouTube stream URLs are IP-locked to the server' };
  }
  return { safe: true };
}

function parseDesiredHeight(quality?: string): number {
  const q = String(quality || '360p').toLowerCase().trim();
  if (q === 'best' || q === '4k' || q === '2160p') return 2160;
  const match = q.match(/(\d{3,4})/);
  return match ? Number(match[1]) : 720;
}

export function pickDirectProgressiveFormat(params: {
  formats: YtDlpFormatEntry[];
  type?: 'video' | 'audio';
  quality?: string;
  fallbackUrl?: string;
  fallbackExt?: string;
}): {
  eligible: boolean;
  candidate: DirectLinkCandidate | null;
  reason: string;
} {
  const desiredType = params.type === 'audio' ? 'audio' : 'video';
  const maxHeight = parseDesiredHeight(params.quality);
  const formats = Array.isArray(params.formats) ? params.formats : [];

  const usable = formats.filter((f) => {
    if (!f || !f.url) return false;
    const proto = String(f.protocol || '').toLowerCase();
    if (proto.includes('m3u8') || proto.includes('dash') || proto.includes('http_dash')) {
      return false;
    }
    const hostCheck = isDirectHostSafeForClient(f.url);
    if (!hostCheck.safe) return false;

    const vcodec = String(f.vcodec || '').toLowerCase();
    const acodec = String(f.acodec || '').toLowerCase();
    const hasVideo = Boolean(vcodec && vcodec !== 'none');
    const hasAudio = Boolean(acodec && acodec !== 'none');

    if (desiredType === 'audio') {
      return !hasVideo && hasAudio;
    }
    return hasVideo && hasAudio;
  });

  if (usable.length > 0) {
    usable.sort((a, b) => {
      if (desiredType === 'audio') {
        return (b.abr || b.tbr || 0) - (a.abr || a.tbr || 0);
      }
      const ha = a.height || 0;
      const hb = b.height || 0;
      const aUnder = ha > 0 && ha <= maxHeight;
      const bUnder = hb > 0 && hb <= maxHeight;
      if (aUnder && !bUnder) return -1;
      if (!aUnder && bUnder) return 1;
      if (aUnder && bUnder) {
        if (hb !== ha) return hb - ha;
      } else if (ha !== hb) {
        return ha - hb;
      }
      // Prefer mp4 over other containers
      const aMp4 = String(a.ext || '').toLowerCase() === 'mp4' ? 1 : 0;
      const bMp4 = String(b.ext || '').toLowerCase() === 'mp4' ? 1 : 0;
      if (bMp4 !== aMp4) return bMp4 - aMp4;
      return (b.tbr || 0) - (a.tbr || 0);
    });

    const best = usable[0];
    const h = typeof best.height === 'number' && best.height > 0 ? best.height : null;
    const ext = String(best.ext || (desiredType === 'audio' ? 'm4a' : 'mp4')).toLowerCase();
    const size =
      typeof best.filesize === 'number' && best.filesize > 0
        ? best.filesize
        : typeof best.filesize_approx === 'number' && best.filesize_approx > 0
        ? best.filesize_approx
        : null;

    return {
      eligible: true,
      candidate: {
        directUrl: best.url!,
        ext,
        height: h,
        qualityLabel: desiredType === 'audio' ? 'Direct Audio' : h ? `${h}p` : 'Direct MP4',
        filesize: size,
        isAudioOnly: desiredType === 'audio',
      },
      reason: 'Direct CDN stream available (uses ~0 MB server bandwidth).',
    };
  }

  // Fallback to top-level single URL from yt-dlp JSON if safe and non-YouTube
  if (params.fallbackUrl && isDirectHostSafeForClient(params.fallbackUrl).safe) {
    return {
      eligible: true,
      candidate: {
        directUrl: params.fallbackUrl,
        ext: String(params.fallbackExt || 'mp4').toLowerCase(),
        height: null,
        qualityLabel: desiredType === 'audio' ? 'Direct Audio' : 'Direct MP4',
        filesize: null,
        isAudioOnly: desiredType === 'audio',
      },
      reason: 'Direct CDN link available (uses ~0 MB server bandwidth).',
    };
  }

  return {
    eligible: false,
    candidate: null,
    reason: 'This video requires server processing or has an IP-locked stream URL.',
  };
}
