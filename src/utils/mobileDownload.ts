export function isMobileDevice(userAgent?: string, maxTouchPoints = 0): boolean {
  const ua = (userAgent || '').toLowerCase();
  if (
    /android|webos|iphone|ipad|ipod|blackberry|iemobile|opera mini|mobile|telegram|fbav|fban|instagram|line\//i.test(
      ua
    )
  ) {
    return true;
  }
  // iPadOS 13+ reports Macintosh UA with touch points
  if (ua.includes('macintosh') && maxTouchPoints > 1) {
    return true;
  }
  return false;
}

export function buildDirectDownloadUrl(
  rawUrl: string,
  suggestedFilename?: string
): string {
  if (!rawUrl || typeof rawUrl !== 'string') return '';
  const trimmed = rawUrl.trim();
  if (!trimmed) return '';

  const isAbsolute = /^https?:\/\//i.test(trimmed);
  try {
    const base = isAbsolute ? undefined : 'http://localhost.local';
    const parsed = new URL(trimmed, base);
    parsed.searchParams.set('download', 'true');
    if (suggestedFilename && suggestedFilename.trim()) {
      parsed.searchParams.set('filename', suggestedFilename.trim());
    }
    return isAbsolute
      ? parsed.toString()
      : `${parsed.pathname}${parsed.search}${parsed.hash}`;
  } catch {
    const sep = trimmed.includes('?') ? '&' : '?';
    const extra = suggestedFilename
      ? `download=true&filename=${encodeURIComponent(suggestedFilename.trim())}`
      : 'download=true';
    return `${trimmed}${sep}${extra}`;
  }
}

export function pickDownloadStrategy(params: {
  isMobile: boolean;
  forceDirect?: boolean;
}): 'direct' | 'blob' {
  if (params.forceDirect || params.isMobile) return 'direct';
  return 'blob';
}

export function extractFirstQueryString(value: unknown): string | undefined {
  if (typeof value === 'string') {
    const t = value.trim();
    return t || undefined;
  }
  if (Array.isArray(value)) {
    for (const item of value) {
      if (typeof item === 'string' && item.trim()) {
        return item.trim();
      }
    }
  }
  return undefined;
}
