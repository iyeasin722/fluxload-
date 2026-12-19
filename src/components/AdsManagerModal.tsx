import React, { useEffect, useState } from 'react';
import {
  Code2,
  ExternalLink,
  Image as ImageIcon,
  Loader2,
  Megaphone,
  RotateCcw,
  Save,
  X,
} from 'lucide-react';
import {
  AD_PLACEMENT_IDS,
  computeAdsSummary,
  sanitizeAdImageUrl,
  sanitizeAdUrl,
  type AdPlacementId,
  type WebsiteAdsConfig,
} from '../utils/websiteAds';
import { apiFetch } from '../lib/apiConfig';

interface AdsManagerModalProps {
  isOpen: boolean;
  onClose: () => void;
  config: WebsiteAdsConfig | null;
  onConfigSaved: (nextConfig: WebsiteAdsConfig) => void;
  onShowToast?: (
    type: 'success' | 'error' | 'warning' | 'info',
    title: string,
    message: string
  ) => void;
}

export const AdsManagerModal: React.FC<AdsManagerModalProps> = ({
  isOpen,
  onClose,
  config,
  onConfigSaved,
  onShowToast,
}) => {
  const [draft, setDraft] = useState<WebsiteAdsConfig | null>(config);
  const [activeSlot, setActiveSlot] = useState<AdPlacementId>('in_feed');
  const [saving, setSaving] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [validationError, setValidationError] = useState<string | null>(null);

  useEffect(() => {
    if (isOpen && config) {
      setDraft(JSON.parse(JSON.stringify(config)));
      setValidationError(null);
    }
  }, [isOpen, config]);

  if (!isOpen || !draft) return null;

  const slot = draft.slots[activeSlot];
  const summary = computeAdsSummary(draft);

  const updateSlot = (patch: Partial<typeof slot>) => {
    setValidationError(null);
    setDraft((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        slots: {
          ...prev.slots,
          [activeSlot]: {
            ...prev.slots[activeSlot],
            ...patch,
          },
        },
      };
    });
  };

  const handleSave = async () => {
    setValidationError(null);

    // Client-side validation for active sponsor banners
    for (const id of AD_PLACEMENT_IDS) {
      const s = draft.slots[id];
      if (!s.enabled) continue;
      if (s.mode === 'sponsor') {
        if (!s.title.trim()) {
          setActiveSlot(id);
          setValidationError(`${s.label}: Sponsor title is required when enabled.`);
          return;
        }
        if (!sanitizeAdUrl(s.targetUrl)) {
          setActiveSlot(id);
          setValidationError(`${s.label}: Enter a valid http:// or https:// target URL.`);
          return;
        }
        if (s.imageUrl.trim() && !sanitizeAdImageUrl(s.imageUrl)) {
          setActiveSlot(id);
          setValidationError(`${s.label}: Image URL must start with https://, http://, or /.`);
          return;
        }
      } else if (!s.embedCode.trim()) {
        setActiveSlot(id);
        setValidationError(`${s.label}: Paste an ad network snippet before enabling code mode.`);
        return;
      }
    }

    setSaving(true);
    try {
      const res = await apiFetch('/api/ads/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          globalEnabled: draft.globalEnabled,
          showPlaceholdersWhenEmpty: draft.showPlaceholdersWhenEmpty,
          slots: draft.slots,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data?.config) {
        throw new Error(data?.error || 'Failed to save ad settings.');
      }
      setDraft(data.config);
      onConfigSaved(data.config);
      onShowToast?.('success', 'Ads Updated', 'Website ad placements saved and live.');
      onClose();
    } catch (err: any) {
      setValidationError(err?.message || 'Failed to save ad settings.');
    } finally {
      setSaving(false);
    }
  };

  const handleResetStats = async () => {
    setResetting(true);
    try {
      const res = await apiFetch(`/api/ads/${activeSlot}/reset-stats`, {
        method: 'POST',
      });
      const data = await res.json();
      if (res.ok && data?.config) {
        setDraft(data.config);
        onConfigSaved(data.config);
        onShowToast?.('info', 'Stats Reset', `Cleared counters for ${slot.label}.`);
      }
    } catch {}
    setResetting(false);
  };

  const previewImg = sanitizeAdImageUrl(slot.imageUrl);

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/85 flex items-center justify-center p-3 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Website Ads Manager"
    >
      <div className="w-full max-w-3xl max-h-[92vh] bg-slate-900 border border-slate-800 rounded-2xl shadow-2xl flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-800 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-lg bg-amber-500/15 border border-amber-500/30 flex items-center justify-center shrink-0">
              <Megaphone className="w-4 h-4 text-amber-400" />
            </div>
            <div className="min-w-0">
              <h2 className="text-base font-bold text-slate-100 truncate">Website Ads Manager</h2>
              <p className="text-xs text-slate-400 truncate">
                Configure sponsor banners or sandboxed Adsterra, Monetag, and AdSense slots
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Ads Manager"
            className="p-2 rounded-lg text-slate-400 hover:text-slate-100 hover:bg-slate-800 cursor-pointer transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Scrollable Body */}
        <div className="p-5 overflow-y-auto space-y-5">
          {/* Global Controls + Real Stats */}
          <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
            <div className="md:col-span-7 bg-slate-950/70 border border-slate-800 rounded-xl p-4 space-y-3">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <div className="text-xs font-semibold text-slate-100">Website Ads</div>
                  <div className="text-[11px] text-slate-400">
                    Master switch for all 3 website placements
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    setDraft((prev) =>
                      prev ? { ...prev, globalEnabled: !prev.globalEnabled } : prev
                    )
                  }
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold border cursor-pointer transition-colors ${
                    draft.globalEnabled
                      ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                      : 'bg-slate-900 border-slate-700 text-slate-400'
                  }`}
                >
                  {draft.globalEnabled ? 'Enabled' : 'Paused'}
                </button>
              </div>
              <div className="pt-2.5 border-t border-slate-800/80 flex items-center justify-between gap-3">
                <div>
                  <div className="text-xs font-semibold text-slate-200">
                    Show Placeholder Slot When Empty
                  </div>
                  <div className="text-[11px] text-slate-400">
                    Displays 1 &ldquo;Sponsored Slot&rdquo; card until a live ad is enabled
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    setDraft((prev) =>
                      prev
                        ? {
                            ...prev,
                            showPlaceholdersWhenEmpty: !prev.showPlaceholdersWhenEmpty,
                          }
                        : prev
                    )
                  }
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold border cursor-pointer transition-colors ${
                    draft.showPlaceholdersWhenEmpty
                      ? 'bg-cyan-500/15 border-cyan-500/40 text-cyan-300'
                      : 'bg-slate-900 border-slate-700 text-slate-400'
                  }`}
                >
                  {draft.showPlaceholdersWhenEmpty ? 'Shown' : 'Hidden'}
                </button>
              </div>
            </div>

            <div className="md:col-span-5 grid grid-cols-2 gap-2.5">
              <div className="bg-slate-950/70 border border-slate-800 rounded-xl p-3">
                <div className="text-[10px] uppercase tracking-wider text-slate-500 font-semibold">
                  Active Slots
                </div>
                <div className="text-xl font-bold font-mono tabular-nums text-slate-100 mt-1">
                  {summary.activeSlots} / {summary.totalSlots}
                </div>
              </div>
              <div className="bg-slate-950/70 border border-slate-800 rounded-xl p-3">
                <div className="text-[10px] uppercase tracking-wider text-slate-500 font-semibold">
                  CTR
                </div>
                <div className="text-xl font-bold font-mono tabular-nums text-cyan-300 mt-1">
                  {summary.ctrPercent !== null ? `${summary.ctrPercent}%` : '—'}
                </div>
              </div>
              <div className="bg-slate-950/70 border border-slate-800 rounded-xl p-3">
                <div className="text-[10px] uppercase tracking-wider text-slate-500 font-semibold">
                  Impressions
                </div>
                <div className="text-lg font-bold font-mono tabular-nums text-slate-100 mt-1">
                  {summary.totalImpressions.toLocaleString()}
                </div>
              </div>
              <div className="bg-slate-950/70 border border-slate-800 rounded-xl p-3">
                <div className="text-[10px] uppercase tracking-wider text-slate-500 font-semibold">
                  Clicks
                </div>
                <div className="text-lg font-bold font-mono tabular-nums text-emerald-300 mt-1">
                  {summary.totalClicks.toLocaleString()}
                </div>
              </div>
            </div>
          </div>

          {/* Slot Tabs */}
          <div className="flex flex-wrap gap-2 border-b border-slate-800 pb-3">
            {AD_PLACEMENT_IDS.map((id) => {
              const s = draft.slots[id];
              const isSelected = activeSlot === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => {
                    setActiveSlot(id);
                    setValidationError(null);
                  }}
                  className={`px-3.5 py-2 rounded-lg text-xs font-semibold border cursor-pointer transition-colors flex items-center gap-2 ${
                    isSelected
                      ? 'bg-cyan-600 border-cyan-500 text-white'
                      : 'bg-slate-950 border-slate-800 text-slate-300 hover:border-slate-700'
                  }`}
                >
                  <span>{s.label}</span>
                  <span
                    className={`text-[10px] font-mono ${
                      isSelected
                        ? 'text-cyan-100'
                        : s.enabled
                        ? 'text-emerald-400'
                        : 'text-slate-500'
                    }`}
                  >
                    {s.enabled ? 'ON' : 'OFF'}
                  </span>
                </button>
              );
            })}
          </div>

          {/* Selected Slot Editor */}
          <div className="space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-bold text-slate-100">{slot.label}</h3>
                <p className="text-xs text-slate-400">
                  {slot.sizeHint} · {slot.impressions.toLocaleString()} impressions ·{' '}
                  {slot.clicks.toLocaleString()} clicks
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleResetStats}
                  disabled={resetting || (slot.impressions === 0 && slot.clicks === 0)}
                  className="px-2.5 py-1.5 rounded-lg bg-slate-950 border border-slate-800 text-[11px] font-medium text-slate-400 hover:text-slate-200 disabled:opacity-40 flex items-center gap-1 cursor-pointer"
                >
                  <RotateCcw className="w-3 h-3" />
                  <span>Reset</span>
                </button>
                <button
                  type="button"
                  onClick={() => updateSlot({ enabled: !slot.enabled })}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold border cursor-pointer transition-colors ${
                    slot.enabled
                      ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                      : 'bg-slate-950 border-slate-700 text-slate-400'
                  }`}
                >
                  {slot.enabled ? 'Slot Live' : 'Slot Off'}
                </button>
              </div>
            </div>

            {/* Mode Switch */}
            <div className="inline-flex bg-slate-950 border border-slate-800 rounded-lg p-0.5">
              <button
                type="button"
                onClick={() => updateSlot({ mode: 'sponsor' })}
                className={`px-3 py-1.5 rounded-md text-xs font-semibold flex items-center gap-1.5 cursor-pointer transition-colors ${
                  slot.mode === 'sponsor'
                    ? 'bg-slate-800 text-slate-100'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                <ImageIcon className="w-3.5 h-3.5" />
                <span>Sponsor Banner</span>
              </button>
              <button
                type="button"
                onClick={() => updateSlot({ mode: 'code' })}
                className={`px-3 py-1.5 rounded-md text-xs font-semibold flex items-center gap-1.5 cursor-pointer transition-colors ${
                  slot.mode === 'code'
                    ? 'bg-slate-800 text-slate-100'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                <Code2 className="w-3.5 h-3.5" />
                <span>Ad Network Code</span>
              </button>
            </div>

            {slot.mode === 'sponsor' ? (
              <div className="space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] font-medium text-slate-300 mb-1">
                      Sponsor Title
                    </label>
                    <input
                      type="text"
                      value={slot.title}
                      onChange={(e) => updateSlot({ title: e.target.value })}
                      placeholder="e.g. Fast Cloud Hosting — 50% Off"
                      className="w-full px-3 py-2 bg-slate-950 border border-slate-800 focus:border-cyan-500 rounded-lg text-xs text-slate-100 outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-300 mb-1">
                      Target URL (https://...)
                    </label>
                    <input
                      type="url"
                      value={slot.targetUrl}
                      onChange={(e) => updateSlot({ targetUrl: e.target.value })}
                      placeholder="https://example.com/offer"
                      className="w-full px-3 py-2 bg-slate-950 border border-slate-800 focus:border-cyan-500 rounded-lg text-xs text-slate-100 outline-none"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-[11px] font-medium text-slate-300 mb-1">
                    Short Description (optional)
                  </label>
                  <input
                    type="text"
                    value={slot.description}
                    onChange={(e) => updateSlot({ description: e.target.value })}
                    placeholder="One crisp line explaining the sponsor offer"
                    className="w-full px-3 py-2 bg-slate-950 border border-slate-800 focus:border-cyan-500 rounded-lg text-xs text-slate-100 outline-none"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block text-[11px] font-medium text-slate-300 mb-1">
                      Button Text
                    </label>
                    <input
                      type="text"
                      value={slot.ctaText}
                      onChange={(e) => updateSlot({ ctaText: e.target.value })}
                      placeholder="Learn More"
                      className="w-full px-3 py-2 bg-slate-950 border border-slate-800 focus:border-cyan-500 rounded-lg text-xs text-slate-100 outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-300 mb-1">
                      Badge Label
                    </label>
                    <input
                      type="text"
                      value={slot.badgeLabel}
                      onChange={(e) => updateSlot({ badgeLabel: e.target.value })}
                      placeholder="Sponsored"
                      className="w-full px-3 py-2 bg-slate-950 border border-slate-800 focus:border-cyan-500 rounded-lg text-xs text-slate-100 outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-300 mb-1">
                      Image / Logo URL (optional)
                    </label>
                    <input
                      type="text"
                      value={slot.imageUrl}
                      onChange={(e) => updateSlot({ imageUrl: e.target.value })}
                      placeholder="https://.../banner.png"
                      className="w-full px-3 py-2 bg-slate-950 border border-slate-800 focus:border-cyan-500 rounded-lg text-xs text-slate-100 outline-none"
                    />
                  </div>
                </div>

                {/* Live Sponsor Preview */}
                <div className="pt-2">
                  <div className="text-[10px] uppercase tracking-wider font-semibold text-slate-500 mb-1.5">
                    Live Preview
                  </div>
                  <div className="rounded-xl border border-slate-800 bg-slate-950/90 px-4 py-3 flex items-center justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      {previewImg ? (
                        <img
                          src={previewImg}
                          alt="Ad preview"
                          className="w-12 h-10 rounded-lg object-cover border border-slate-700 shrink-0"
                        />
                      ) : (
                        <div className="w-9 h-9 rounded-lg bg-cyan-500/10 border border-cyan-500/30 flex items-center justify-center shrink-0">
                          <Megaphone className="w-4 h-4 text-cyan-400" />
                        </div>
                      )}
                      <div className="min-w-0">
                        <div className="text-[10px] font-semibold uppercase tracking-wider text-amber-400">
                          {slot.badgeLabel || 'Sponsored'}
                        </div>
                        <div className="text-xs font-bold text-slate-100 truncate">
                          {slot.title || 'Your sponsor headline appears here'}
                        </div>
                        <div className="text-[11px] text-slate-400 truncate">
                          {slot.description || 'Short offer description goes here.'}
                        </div>
                      </div>
                    </div>
                    <span className="px-3 py-1.5 rounded-lg bg-cyan-600 text-white text-[11px] font-semibold inline-flex items-center gap-1 shrink-0">
                      <span>{slot.ctaText || 'Learn More'}</span>
                      <ExternalLink className="w-3 h-3" />
                    </span>
                  </div>
                </div>
              </div>
            ) : (
              <div className="space-y-2.5">
                <label className="block text-[11px] font-medium text-slate-300">
                  Ad Network HTML / Script Snippet (runs isolated in a sandboxed iframe)
                </label>
                <textarea
                  rows={5}
                  value={slot.embedCode}
                  onChange={(e) => updateSlot({ embedCode: e.target.value })}
                  placeholder="Paste Adsterra, Monetag, or AdSense banner snippet here..."
                  className="w-full px-3 py-2.5 bg-slate-950 border border-slate-800 focus:border-cyan-500 rounded-lg text-xs font-mono text-slate-100 outline-none resize-y"
                />
                <p className="text-[11px] text-slate-400 leading-relaxed">
                  Tip: Google AdSense rarely approves video downloader tools or 18+ Telegram hubs.
                  Direct sponsor banners or banner snippets from Adsterra/Monetag usually work
                  more reliably. Snippets are sandboxed so they cannot access user accounts or app
                  storage.
                </p>
              </div>
            )}

            {validationError && (
              <div
                role="alert"
                className="px-3.5 py-2.5 rounded-lg border border-rose-500/40 bg-rose-500/10 text-xs text-rose-200"
              >
                {validationError}
              </div>
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="px-5 py-3.5 border-t border-slate-800 bg-slate-950/60 flex items-center justify-end gap-2.5">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-lg border border-slate-700 bg-slate-900 hover:bg-slate-800 text-xs font-semibold text-slate-300 cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={handleSave}
            disabled={saving}
            className="px-4 py-2 rounded-lg bg-cyan-600 hover:bg-cyan-500 disabled:opacity-50 text-xs font-semibold text-white flex items-center gap-1.5 cursor-pointer"
          >
            {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
            <span>Save Ad Settings</span>
          </button>
        </div>
      </div>
    </div>
  );
};
