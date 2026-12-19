import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ExternalLink, Megaphone, Settings2 } from 'lucide-react';
import {
  buildSandboxedAdSrcDoc,
  clampAdFrameHeight,
  sanitizeAdImageUrl,
  sanitizeAdUrl,
  shouldRenderAdSlot,
  type AdPlacementId,
  type WebsiteAdsConfig,
} from '../utils/websiteAds';
import { apiFetch } from '../lib/apiConfig';

interface AdBannerSlotProps {
  config: WebsiteAdsConfig | null;
  slotId: AdPlacementId;
  onOpenAdsManager?: () => void;
  className?: string;
}

export const AdBannerSlot: React.FC<AdBannerSlotProps> = ({
  config,
  slotId,
  onOpenAdsManager,
  className = '',
}) => {
  const mode = shouldRenderAdSlot(config, slotId);
  const impressionSentForKey = useRef<string | null>(null);
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const slot = config?.slots[slotId];
  const [frameState, setFrameState] = useState<{ hasContent: boolean; height: number }>({
    hasContent: false,
    height: 0,
  });

  const codeSrcDoc = useMemo(() => {
    if (mode !== 'live' || !slot || slot.mode !== 'code') return '';
    return buildSandboxedAdSrcDoc(slot.embedCode, slotId);
  }, [mode, slot, slotId]);

  useEffect(() => {
    setFrameState({ hasContent: false, height: 0 });
  }, [codeSrcDoc]);

  useEffect(() => {
    if (mode !== 'live' || !slot || slot.mode !== 'code') return;
    const handleMessage = (event: MessageEvent) => {
      if (event.source !== iframeRef.current?.contentWindow) return;
      const data = event.data as {
        type?: unknown;
        slotId?: unknown;
        hasContent?: unknown;
        height?: unknown;
      } | null;
      if (!data || data.type !== 'fluxload-ad-size' || data.slotId !== slotId) return;
      const hasContent = Boolean(data.hasContent);
      const height = hasContent ? clampAdFrameHeight(data.height) : 0;
      setFrameState((prev) =>
        prev.hasContent === (hasContent && height > 0) && prev.height === height
          ? prev
          : { hasContent: hasContent && height > 0, height }
      );
    };
    window.addEventListener('message', handleMessage);
    return () => window.removeEventListener('message', handleMessage);
  }, [mode, slot, slotId]);

  useEffect(() => {
    if (mode !== 'live' || !slot) return;
    const key = `${slotId}:${slot.mode}:${slot.title}:${slot.targetUrl}:${slot.embedCode.slice(0, 32)}`;
    if (impressionSentForKey.current === key) return;
    impressionSentForKey.current = key;
    apiFetch(`/api/ads/${slotId}/event`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ type: 'impression' }),
    }).catch(() => {});
  }, [mode, slotId, slot]);

  if (mode === 'hidden' || !slot) return null;

  const handleTrackClick = () => {
    apiFetch(`/api/ads/${slotId}/event`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ type: 'click' }),
    }).catch(() => {});
  };

  if (mode === 'placeholder') {
    return (
      <section
        aria-label="Ad placement available"
        className={`w-full rounded-xl border border-dashed border-slate-700/90 bg-slate-900/50 px-4 py-3.5 sm:px-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${className}`}
      >
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-9 h-9 rounded-lg bg-slate-800 border border-slate-700 flex items-center justify-center shrink-0">
            <Megaphone className="w-4 h-4 text-amber-400" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              <span>Sponsored Slot</span>
              <span className="text-slate-600">·</span>
              <span className="text-amber-400/90 normal-case tracking-normal font-medium">
                {slot.label}
              </span>
            </div>
            <p className="text-xs sm:text-sm text-slate-200 font-medium truncate">
              Add a custom sponsor banner or Adsterra / Monetag / AdSense code here.
            </p>
          </div>
        </div>

        {onOpenAdsManager && (
          <button
            type="button"
            onClick={onOpenAdsManager}
            className="px-3.5 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-semibold text-slate-100 flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
          >
            <Settings2 className="w-3.5 h-3.5 text-cyan-400" />
            <span>Manage Ads</span>
          </button>
        )}
      </section>
    );
  }

  // Live External Network Code (strictly sandboxed iframe; collapses cleanly if script injects no visible banner)
  if (slot.mode === 'code') {
    const isVisible = frameState.hasContent && frameState.height > 0;
    return (
      <section
        aria-label={slot.badgeLabel || 'Advertisement'}
        aria-hidden={!isVisible}
        data-ad-slot={slotId}
        data-ad-visible={isVisible ? 'true' : 'false'}
        className={
          isVisible
            ? `w-full rounded-xl border border-slate-800 bg-slate-900/70 px-3 py-2.5 ${className}`
            : 'w-full h-0 overflow-hidden m-0 p-0 border-0 pointer-events-none'
        }
      >
        {isVisible && (
          <div className="flex items-center justify-between mb-1.5 px-1">
            <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
              {slot.badgeLabel || 'Sponsored'}
            </span>
            {onOpenAdsManager && (
              <button
                type="button"
                onClick={onOpenAdsManager}
                className="text-[10px] text-slate-500 hover:text-cyan-400 cursor-pointer transition-colors"
              >
                Manage Ads
              </button>
            )}
          </div>
        )}
        <iframe
          ref={iframeRef}
          title={`${slot.label} Advertisement`}
          srcDoc={codeSrcDoc}
          sandbox="allow-scripts allow-popups allow-popups-to-escape-sandbox allow-top-navigation-by-user-activation"
          referrerPolicy="origin"
          style={isVisible ? { height: `${frameState.height}px`, width: '100%' } : { height: '0px', width: '100%' }}
          className="w-full border-0 bg-transparent rounded-lg overflow-hidden block"
        />
      </section>
    );
  }

  // Live Custom Sponsor Banner
  const safeHref = sanitizeAdUrl(slot.targetUrl);
  const safeImg = sanitizeAdImageUrl(slot.imageUrl);

  return (
    <section
      aria-label={`${slot.badgeLabel || 'Sponsored'}: ${slot.title}`}
      className={`w-full rounded-xl border border-slate-800 bg-slate-900/85 hover:border-cyan-500/40 transition-colors overflow-hidden ${className}`}
    >
      <div className="px-4 py-3.5 sm:px-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3.5">
        <div className="flex items-center gap-3.5 min-w-0">
          {safeImg ? (
            <img
              src={safeImg}
              alt={slot.title}
              className="w-14 h-14 sm:w-16 sm:h-12 rounded-lg object-cover border border-slate-700/80 shrink-0 bg-slate-950"
            />
          ) : (
            <div className="w-10 h-10 rounded-lg bg-cyan-500/10 border border-cyan-500/30 flex items-center justify-center shrink-0">
              <Megaphone className="w-4 h-4 text-cyan-400" />
            </div>
          )}

          <div className="min-w-0">
            <div className="flex items-center gap-2 text-[10px] font-semibold uppercase tracking-wider text-amber-400">
              <span>{slot.badgeLabel || 'Sponsored'}</span>
              {onOpenAdsManager && (
                <>
                  <span className="text-slate-600">·</span>
                  <button
                    type="button"
                    onClick={onOpenAdsManager}
                    className="normal-case tracking-normal font-normal text-slate-500 hover:text-cyan-400 cursor-pointer transition-colors"
                  >
                    Manage
                  </button>
                </>
              )}
            </div>
            <h4 className="text-sm font-bold text-slate-100 truncate mt-0.5">{slot.title}</h4>
            {slot.description && (
              <p className="text-xs text-slate-400 line-clamp-1 mt-0.5">{slot.description}</p>
            )}
          </div>
        </div>

        {safeHref && (
          <a
            href={safeHref}
            target="_blank"
            rel="noopener noreferrer sponsored"
            onClick={handleTrackClick}
            className="px-4 py-2 rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white text-xs font-semibold flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
          >
            <span>{slot.ctaText || 'Learn More'}</span>
            <ExternalLink className="w-3.5 h-3.5" />
          </a>
        )}
      </div>
    </section>
  );
};
