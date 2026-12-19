export type AdPlacementId = 'top_banner' | 'in_feed' | 'footer_banner';
export type AdSlotMode = 'sponsor' | 'code';

export interface AdSlotConfig {
  id: AdPlacementId;
  label: string;
  sizeHint: string;
  enabled: boolean;
  mode: AdSlotMode;
  badgeLabel: string;
  title: string;
  description: string;
  ctaText: string;
  targetUrl: string;
  imageUrl: string;
  embedCode: string;
  impressions: number;
  clicks: number;
}

export interface WebsiteAdsConfig {
  globalEnabled: boolean;
  showPlaceholdersWhenEmpty: boolean;
  slots: Record<AdPlacementId, AdSlotConfig>;
  updatedAt: string;
}

export const AD_PLACEMENT_IDS: AdPlacementId[] = [
  'top_banner',
  'in_feed',
  'footer_banner',
];

export const AD_PLACEMENT_META: Record<AdPlacementId, { label: string; sizeHint: string }> = {
  top_banner: { label: 'Top Banner', sizeHint: 'Above downloader · 728×90 responsive' },
  in_feed: { label: 'In-Feed Banner', sizeHint: 'Below downloader · Flexible width' },
  footer_banner: { label: 'Footer Banner', sizeHint: 'Above footer · 728×90 responsive' },
};

export function sanitizeAdUrl(raw?: string | null): string {
  if (!raw || typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
    return '';
  } catch {
    return '';
  }
}

export function sanitizeAdImageUrl(raw?: string | null): string {
  if (!raw || typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  if (!trimmed) return '';
  if (trimmed.startsWith('/') && !trimmed.startsWith('//')) {
    return trimmed;
  }
  return sanitizeAdUrl(trimmed);
}

export function createDefaultAdSlot(id: AdPlacementId): AdSlotConfig {
  const meta = AD_PLACEMENT_META[id];
  return {
    id,
    label: meta.label,
    sizeHint: meta.sizeHint,
    enabled: false,
    mode: 'sponsor',
    badgeLabel: 'Sponsored',
    title: '',
    description: '',
    ctaText: 'Learn More',
    targetUrl: '',
    imageUrl: '',
    embedCode: '',
    impressions: 0,
    clicks: 0,
  };
}

export function createDefaultWebsiteAdsConfig(): WebsiteAdsConfig {
  return {
    globalEnabled: true,
    showPlaceholdersWhenEmpty: true,
    slots: {
      top_banner: createDefaultAdSlot('top_banner'),
      in_feed: createDefaultAdSlot('in_feed'),
      footer_banner: createDefaultAdSlot('footer_banner'),
    },
    updatedAt: new Date().toISOString(),
  };
}

export function normalizeAdSlot(
  id: AdPlacementId,
  input?: Partial<AdSlotConfig> | null,
  existing?: AdSlotConfig | null
): AdSlotConfig {
  const base = existing ? { ...existing } : createDefaultAdSlot(id);
  const meta = AD_PLACEMENT_META[id];
  const src = input || {};

  const mode: AdSlotMode =
    src.mode === 'code' || src.mode === 'sponsor' ? src.mode : base.mode;

  const impressions =
    typeof src.impressions === 'number' && Number.isFinite(src.impressions)
      ? Math.max(0, Math.floor(src.impressions))
      : base.impressions;

  const clicks =
    typeof src.clicks === 'number' && Number.isFinite(src.clicks)
      ? Math.max(0, Math.floor(src.clicks))
      : base.clicks;

  return {
    id,
    label: meta.label,
    sizeHint: meta.sizeHint,
    enabled: src.enabled !== undefined ? Boolean(src.enabled) : base.enabled,
    mode,
    badgeLabel:
      src.badgeLabel !== undefined
        ? String(src.badgeLabel).trim().slice(0, 24) || 'Sponsored'
        : base.badgeLabel,
    title:
      src.title !== undefined ? String(src.title).trim().slice(0, 90) : base.title,
    description:
      src.description !== undefined
        ? String(src.description).trim().slice(0, 180)
        : base.description,
    ctaText:
      src.ctaText !== undefined
        ? String(src.ctaText).trim().slice(0, 32) || 'Learn More'
        : base.ctaText,
    targetUrl:
      src.targetUrl !== undefined ? sanitizeAdUrl(src.targetUrl) : sanitizeAdUrl(base.targetUrl),
    imageUrl:
      src.imageUrl !== undefined
        ? sanitizeAdImageUrl(src.imageUrl)
        : sanitizeAdImageUrl(base.imageUrl),
    embedCode:
      src.embedCode !== undefined
        ? String(src.embedCode).trim().slice(0, 12000)
        : base.embedCode,
    impressions,
    clicks,
  };
}

export function normalizeWebsiteAdsConfig(
  input?: Partial<WebsiteAdsConfig> | null,
  existing?: WebsiteAdsConfig | null
): WebsiteAdsConfig {
  const base = existing || createDefaultWebsiteAdsConfig();
  const src = input || {};
  const inputSlots = (src.slots || {}) as Partial<Record<AdPlacementId, Partial<AdSlotConfig>>>;

  return {
    globalEnabled:
      src.globalEnabled !== undefined ? Boolean(src.globalEnabled) : base.globalEnabled,
    showPlaceholdersWhenEmpty:
      src.showPlaceholdersWhenEmpty !== undefined
        ? Boolean(src.showPlaceholdersWhenEmpty)
        : base.showPlaceholdersWhenEmpty,
    slots: {
      top_banner: normalizeAdSlot('top_banner', inputSlots.top_banner, base.slots.top_banner),
      in_feed: normalizeAdSlot('in_feed', inputSlots.in_feed, base.slots.in_feed),
      footer_banner: normalizeAdSlot(
        'footer_banner',
        inputSlots.footer_banner,
        base.slots.footer_banner
      ),
    },
    updatedAt:
      typeof src.updatedAt === 'string' && src.updatedAt.trim()
        ? src.updatedAt
        : new Date().toISOString(),
  };
}

export function isSlotConfiguredAndLive(slot: AdSlotConfig): boolean {
  if (!slot.enabled) return false;
  if (slot.mode === 'code') {
    return slot.embedCode.trim().length > 0;
  }
  return Boolean(slot.title.trim() && sanitizeAdUrl(slot.targetUrl));
}

export function shouldRenderAdSlot(
  config: WebsiteAdsConfig | null | undefined,
  slotId: AdPlacementId
): 'live' | 'placeholder' | 'hidden' {
  if (!config || !config.globalEnabled) return 'hidden';
  const slot = config.slots[slotId];
  if (slot && isSlotConfiguredAndLive(slot)) {
    return 'live';
  }
  // Only show one tasteful placeholder (in_feed) when no ad slot is currently live
  const anyLive = AD_PLACEMENT_IDS.some((id) => isSlotConfiguredAndLive(config.slots[id]));
  if (config.showPlaceholdersWhenEmpty && !anyLive && slotId === 'in_feed') {
    return 'placeholder';
  }
  return 'hidden';
}

export function computeAdsSummary(config: WebsiteAdsConfig): {
  activeSlots: number;
  totalSlots: number;
  totalImpressions: number;
  totalClicks: number;
  ctrPercent: number | null;
} {
  let activeSlots = 0;
  let totalImpressions = 0;
  let totalClicks = 0;

  for (const id of AD_PLACEMENT_IDS) {
    const slot = config.slots[id];
    if (config.globalEnabled && isSlotConfiguredAndLive(slot)) {
      activeSlots++;
    }
    totalImpressions += slot.impressions || 0;
    totalClicks += slot.clicks || 0;
  }

  return {
    activeSlots,
    totalSlots: AD_PLACEMENT_IDS.length,
    totalImpressions,
    totalClicks,
    ctrPercent:
      totalImpressions > 0 ? Math.round((totalClicks / totalImpressions) * 1000) / 10 : null,
  };
}

export function clampAdFrameHeight(rawHeight: unknown): number {
  if (typeof rawHeight !== 'number' || !Number.isFinite(rawHeight)) return 0;
  if (rawHeight <= 0) return 0;
  return Math.max(60, Math.min(600, Math.ceil(rawHeight)));
}

export function buildSandboxedAdSrcDoc(embedCode: string, slotId: AdPlacementId = 'in_feed'): string {
  const safeSlotJson = JSON.stringify(slotId);
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<style>
  html, body {
    margin: 0;
    padding: 0;
    background: transparent;
    display: flex;
    align-items: center;
    justify-content: center;
    width: 100%;
    overflow: hidden;
    font-family: system-ui, -apple-system, sans-serif;
    color: #e2e8f0;
  }
  img, iframe {
    max-width: 100%;
    border: 0;
  }
</style>
</head>
<body>${embedCode}
<script>
(function () {
  var SLOT_ID = ${safeSlotJson};
  var IGNORED = { SCRIPT: 1, STYLE: 1, META: 1, LINK: 1, NOSCRIPT: 1, TEMPLATE: 1 };
  function detectContent() {
    var body = document.body;
    if (!body) return { hasContent: false, height: 0 };
    var hasVisible = false;
    var maxBottom = 0;
    var nodes = body.querySelectorAll('*');
    for (var i = 0; i < nodes.length; i++) {
      var el = nodes[i];
      if (IGNORED[el.tagName]) continue;
      var rect = el.getBoundingClientRect();
      if (rect.width >= 10 && rect.height >= 10) {
        hasVisible = true;
        if (rect.bottom > maxBottom) maxBottom = rect.bottom;
      }
    }
    if (!hasVisible && (body.textContent || '').trim().length > 0) {
      hasVisible = true;
    }
    var h = hasVisible ? Math.ceil(Math.max(maxBottom, body.scrollHeight || 0)) : 0;
    return { hasContent: hasVisible && h > 0, height: h };
  }
  function report() {
    try {
      var info = detectContent();
      parent.postMessage({
        type: 'fluxload-ad-size',
        slotId: SLOT_ID,
        hasContent: info.hasContent,
        height: info.height
      }, '*');
    } catch (e) {}
  }
  report();
  window.addEventListener('load', report);
  setTimeout(report, 400);
  setTimeout(report, 1500);
  setTimeout(report, 3500);
  try {
    if (window.MutationObserver && document.body) {
      new MutationObserver(report).observe(document.body, { childList: true, subtree: true, attributes: true });
    }
    if (window.ResizeObserver && document.body) {
      new ResizeObserver(report).observe(document.body);
    }
  } catch (e) {}
})();
</script>
</body>
</html>`;
}
