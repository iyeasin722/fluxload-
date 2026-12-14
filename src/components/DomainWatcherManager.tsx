import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import {
  Globe,
  Radio,
  Plus,
  Play,
  Pause,
  Trash2,
  RefreshCw,
  Clock,
  Sparkles,
  ExternalLink,
  Film,
  CheckCircle2,
  AlertCircle,
  Eye,
  Loader2,
  Send,
  Layers,
  Search,
  Zap,
  ArrowRight,
  ChevronRight,
  ShieldCheck,
  ShieldAlert,
  Calendar,
  X,
  Sliders,
  CheckSquare,
  Square,
  Download,
  Flame,
  Check,
  Gauge,
  Activity,
  ArrowDown,
  ArrowUp,
  ChevronLeft,
  ChevronsRight,
  Maximize2,
  Copy,
  Server,
  HelpCircle,
  Info,
  Lock,
} from 'lucide-react';
import { DomainWatcher, DiscoveredVideoItem } from '../types';
import {
  AUTO_DOMAIN_QUALITY_OPTIONS,
  AutoDomainQuality,
  normalizeAutoDomainQuality,
} from '../utils/domainQuality';
import {
  getApiBaseUrl,
  getCustomBackendUrl,
  setCustomBackendUrl,
  checkBackendHealth,
  DEFAULT_CLOUD_RUN_BACKEND,
  triggerDirectBrowserDownload,
  resolveApiUrl,
} from '../lib/apiConfig';

interface DomainWatcherManagerProps {
  onBackToDownloads: () => void;
  telegramConfig?: {
    configured: boolean;
    chatId?: string;
    channelTitle?: string;
    channels?: Array<{ chatId: string; channelTitle?: string; enabled?: boolean }>;
    autoSend?: boolean;
  } | null;
  onOpenSettings?: () => void;
  onOpenSpeedTest?: () => void;
}

interface DiscoveredVideoCard {
  url: string;
  title: string;
  thumbnail?: string;
  duration?: string;
  source: string;
  type: string;
  country?: string;
  period?: string;
}

export const DomainWatcherManager: React.FC<DomainWatcherManagerProps> = ({
  onBackToDownloads,
  telegramConfig,
  onOpenSettings,
  onOpenSpeedTest,
}) => {
  const [watchers, setWatchers] = useState<DomainWatcher[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [activeTab, setActiveTab] = useState<'explorer' | 'watchers' | 'add' | 'custom_domain'>('explorer');

  // Custom Domain Setup State ("কি ভাবে নিজের ডোমেইন এড করবো" + Auto Domain Update)
  const [customDomainInput, setCustomDomainInput] = useState(() => {
    try {
      return localStorage.getItem('fluxload_custom_domain') || 'app.yourdomain.com';
    } catch {
      return 'app.yourdomain.com';
    }
  });
  const [liveTargetHost, setLiveTargetHost] = useState(() => {
    if (typeof window !== 'undefined') {
      const h = window.location.hostname;
      return h.startsWith('ais-dev-') ? h.replace(/^ais-dev-/, 'ais-pre-') : h;
    }
    return '';
  });
  const [autoDnsWatch, setAutoDnsWatch] = useState(false);
  const [isCheckingDns, setIsCheckingDns] = useState(false);
  const [dnsResult, setDnsResult] = useState<{
    success: boolean;
    domain: string;
    targetHost: string;
    cnames: string[];
    ipAddresses: string[];
    isPointingToTarget?: boolean;
    isConfigured?: boolean;
    checkedAt?: string;
    dnsStatus?: 'connected' | 'ip_detected' | 'not_configured' | 'error';
    message: string;
  } | null>(null);
  const [copiedField, setCopiedField] = useState<string | null>(null);

  // Backend Health & Remote Deployment States
  const [backendHealthStatus, setBackendHealthStatus] = useState<{ ok: boolean; message: string; latencyMs: number } | null>(null);
  const [isTestingBackend, setIsTestingBackend] = useState(false);
  const [customBackendInput, setCustomBackendInput] = useState(() => getCustomBackendUrl() || '');

  // Card Download & Direct Device Save Tracking
  const [cardDownloads, setCardDownloads] = useState<
    Record<
      string,
      {
        taskId: string;
        progress: number;
        speed: string;
        status: 'queued' | 'downloading' | 'processing' | 'completed' | 'error';
        downloadUrl?: string;
        filename?: string;
        autoSaved?: boolean;
        error?: string;
      }
    >
  >({});

  // Country & Date Range Filters ("1 day to 365 day video so in bangladesh india nepal")
  const [selectedCountry, setSelectedCountry] = useState<'all' | 'bangladesh' | 'india' | 'nepal' | 'south_asia'>('bangladesh');
  const [selectedPeriod, setSelectedPeriod] = useState<string>('365days');

  // Domain Explorer & Video Finder ("ডোমেইন দিয়ে খুজে খুজে ডাউনলোড করা যাবে যেমন xhamster.com/video all soo")
  const [explorerUrl, setExplorerUrl] = useState('https://xhamster.com/search/bangladesh');
  const [explorerMaxItems, setExplorerMaxItems] = useState<number>(30);
  const [explorerLoading, setExplorerLoading] = useState(false);
  const [explorerResult, setExplorerResult] = useState<{
    domainUrl: string;
    pageTitle?: string;
    totalFound: number;
    videos: DiscoveredVideoCard[];
    isApprovedDomain?: boolean;
    error?: string;
  } | null>(null);
  const [selectedVideos, setSelectedVideos] = useState<Set<string>>(new Set());
  const [searchFilter, setSearchFilter] = useState('');
  const [isDownloadingAll, setIsDownloadingAll] = useState(false);
  const [downloadingUrl, setDownloadingUrl] = useState<string | null>(null);
  const [explorerQuality, setExplorerQuality] = useState<AutoDomainQuality>('360p');

  // Unlimited Video Page Add & Pagination State ("unlimite video page add")
  const [currentPage, setCurrentPage] = useState<number>(1);
  const [hasNextPage, setHasNextPage] = useState<boolean>(true);
  const [isLoadingMore, setIsLoadingMore] = useState<boolean>(false);
  const [jumpPageInput, setJumpPageInput] = useState<string>('1');

  // In-App Video Play State ("Auto Domain মনিটরের video play")
  const [playingVideo, setPlayingVideo] = useState<{
    url: string;
    title: string;
    thumbnail?: string;
    streamUrl?: string;
    embedUrl?: string;
    isLoading: boolean;
    error?: string;
    source?: string;
  } | null>(null);

  // New Watcher Form State
  const [domainInput, setDomainInput] = useState('https://xhamster.com/videos');
  const [nameInput, setNameInput] = useState('xHamster Video Watcher');
  const [intervalMinutes, setIntervalMinutes] = useState<number>(60);
  const [maxVideosPerScan, setMaxVideosPerScan] = useState<number>(15);
  const [watcherQuality, setWatcherQuality] = useState<AutoDomainQuality>('360p');
  const [autoDownload, setAutoDownload] = useState(true);
  const [autoPostTelegram, setAutoPostTelegram] = useState(true);
  const [scanImmediately, setScanImmediately] = useState(true);
  const [userAuthorized, setUserAuthorized] = useState(false);
  const [oneVideoOneUpload, setOneVideoOneUpload] = useState(true);
  const [autoMirrorUpdate, setAutoMirrorUpdate] = useState(true);

  // Edit / Update Watcher Modal State
  const [editingWatcher, setEditingWatcher] = useState<{
    id: string;
    name: string;
    domainUrl: string;
    intervalMinutes: number;
    maxVideosPerScan: number;
    quality: AutoDomainQuality;
    autoDownload: boolean;
    autoPostTelegram: boolean;
    oneVideoOneUpload: boolean;
    autoMirrorUpdate: boolean;
    userAuthorized: boolean;
    scanNow: boolean;
  } | null>(null);
  const [isUpdatingWatcher, setIsUpdatingWatcher] = useState(false);
  const [isScanningAll, setIsScanningAll] = useState(false);

  // Selected Watcher Details Modal
  const [selectedWatcher, setSelectedWatcher] = useState<DomainWatcher | null>(null);
  const [triggeringId, setTriggeringId] = useState<string | null>(null);
  const [toastMsg, setToastMsg] = useState<{ type: 'success' | 'error' | 'info'; text: string } | null>(null);

  // Live Auto Domain Download & Upload Speed Status ("Auto ডোমেইন আপলোড এর জন্য speed i see")
  const [speedStatus, setSpeedStatus] = useState<{
    isDownloading: boolean;
    isUploading: boolean;
    downloadCount: number;
    uploadCount: number;
    currentDownloadSpeed: string;
    currentUploadSpeed: string;
    activeDownload?: {
      id: string;
      title: string;
      speed: string;
      progress: number;
      downloadedSize: string;
      totalSize: string;
      eta: string;
      url?: string;
    } | null;
    activeUpload?: {
      id: string;
      title: string;
      speed: string;
      progress: number;
      eta: string;
      uploadedBytes: number;
      totalBytes: number;
      targetChat: string;
    } | null;
    serverBandwidth?: string;
  } | null>(null);

  // Real-Time SSE Connection & Live Activity Stream ("Auto Domain realtime update")
  const [realtimeStatus, setRealtimeStatus] = useState<'connecting' | 'live' | 'reconnecting'>('connecting');
  const [realtimeFeed, setRealtimeFeed] = useState<Array<{
    id: string;
    type: string;
    watcherId?: string;
    watcherName?: string;
    domainUrl?: string;
    message: string;
    timestamp: string;
  }>>([]);
  const [lastRealtimeSyncAt, setLastRealtimeSyncAt] = useState<string | null>(null);
  const selectedWatcherIdRef = useRef<string | null>(null);

  useEffect(() => {
    selectedWatcherIdRef.current = selectedWatcher?.id || null;
  }, [selectedWatcher]);

  useEffect(() => {
    if (typeof EventSource === 'undefined') return;

    const esUrl = resolveApiUrl('/api/crawler/events');
    const es = new EventSource(esUrl);

    es.onopen = () => {
      setRealtimeStatus('live');
    };

    es.addEventListener('init', (event: MessageEvent) => {
      try {
        const data = JSON.parse(event.data);
        setRealtimeStatus('live');
        setLastRealtimeSyncAt(new Date().toLocaleTimeString());
        if (Array.isArray(data.watchers)) {
          setWatchers(data.watchers);
          setIsLoading(false);
          if (selectedWatcherIdRef.current) {
            const updated = data.watchers.find((w: DomainWatcher) => w.id === selectedWatcherIdRef.current);
            if (updated) setSelectedWatcher(updated);
          }
        }
        if (data.speedStatus) {
          setSpeedStatus(data.speedStatus);
        }
        if (data.targetHost) {
          setLiveTargetHost(data.targetHost);
        }
        if (Array.isArray(data.recentEvents)) {
          setRealtimeFeed(data.recentEvents);
        }
      } catch {}
    });

    es.addEventListener('watchers:sync', (event: MessageEvent) => {
      try {
        const data = JSON.parse(event.data);
        setLastRealtimeSyncAt(new Date().toLocaleTimeString());
        if (Array.isArray(data.watchers)) {
          setWatchers(data.watchers);
          setIsLoading(false);
          if (selectedWatcherIdRef.current) {
            const updated = data.watchers.find((w: DomainWatcher) => w.id === selectedWatcherIdRef.current);
            if (updated) setSelectedWatcher(updated);
          }
        }
      } catch {}
    });

    es.addEventListener('speed:update', (event: MessageEvent) => {
      try {
        const data = JSON.parse(event.data);
        setSpeedStatus(data);
        setLastRealtimeSyncAt(new Date().toLocaleTimeString());
      } catch {}
    });

    es.addEventListener('watcher:activity', (event: MessageEvent) => {
      try {
        const evt = JSON.parse(event.data);
        setLastRealtimeSyncAt(new Date().toLocaleTimeString());
        setRealtimeFeed((prev) => {
          if (prev.some((item) => item.id === evt.id)) return prev;
          return [evt, ...prev].slice(0, 25);
        });
        if (evt.type === 'mirror_updated') {
          showToast('info', evt.message);
        }
      } catch {}
    });

    es.onerror = () => {
      setRealtimeStatus('reconnecting');
    };

    return () => {
      es.close();
    };
  }, []);

  const showToast = (type: 'success' | 'error' | 'info', text: string) => {
    setToastMsg({ type, text });
    setTimeout(() => setToastMsg(null), 5000);
  };

  const handleCopyText = (text: string, fieldId: string) => {
    try {
      navigator.clipboard.writeText(text);
      setCopiedField(fieldId);
      showToast('success', `কপি হয়েছে: ${text}`);
      setTimeout(() => setCopiedField(null), 3000);
    } catch {
      showToast('info', `কপি টেক্সট: ${text}`);
    }
  };

  useEffect(() => {
    fetch('/api/domain-info')
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (data?.targetHost) {
          setLiveTargetHost(data.targetHost);
        }
      })
      .catch(() => {});
  }, []);

  const handleCheckDomainDns = useCallback(async (silent = false) => {
    const cleanDomain = customDomainInput.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '');
    if (!cleanDomain) {
      if (!silent) showToast('error', 'দয়া করে আপনার ডোমেইনের নাম লিখুন (যেমন: app.yourdomain.com)');
      return;
    }
    try {
      localStorage.setItem('fluxload_custom_domain', cleanDomain);
    } catch {}
    if (!silent) setIsCheckingDns(true);
    try {
      const res = await fetch(`/api/check-domain-dns?domain=${encodeURIComponent(cleanDomain)}`);
      const data = await res.json();
      setDnsResult(data);
      if (data.targetHost) {
        setLiveTargetHost(data.targetHost);
      }
      if (data.isPointingToTarget) {
        setAutoDnsWatch(false);
        showToast('success', 'অভিনন্দন! ডোমেইনটি সফলভাবে অ্যাপ সার্ভারে পয়েন্ট করছে।');
      } else if (!silent) {
        if (data.isConfigured) {
          showToast('info', 'DNS রেকর্ড পাওয়া গেছে, সম্পূর্ণ কার্যকর হতে কিছুটা সময় লাগতে পারে।');
        } else {
          showToast('info', data.message || 'DNS রেকর্ড এখনো পাওয়া যায়নি।');
        }
      }
    } catch (err: any) {
      if (!silent) showToast('error', 'DNS পরীক্ষা ব্যর্থ হয়েছে: ' + err.message);
    } finally {
      if (!silent) setIsCheckingDns(false);
    }
  }, [customDomainInput]);

  useEffect(() => {
    if (!autoDnsWatch) return;
    handleCheckDomainDns(true);
    const timer = setInterval(() => {
      handleCheckDomainDns(true);
    }, 15000);
    return () => clearInterval(timer);
  }, [autoDnsWatch, handleCheckDomainDns]);

  const handleTestBackend = async (urlToTest?: string) => {
    setIsTestingBackend(true);
    try {
      const res = await checkBackendHealth(urlToTest);
      setBackendHealthStatus(res);
      if (res.ok) {
        showToast('success', `API ব্যাকএন্ড সম্পূর্ণ সক্রিয়! লেটেন্সি: ${res.latencyMs}ms`);
      } else {
        showToast('error', `ব্যাকএন্ডে সংযোগ পাওয়া যায়নি: ${res.message}`);
      }
    } catch (err: any) {
      setBackendHealthStatus({ ok: false, message: err?.message || 'Connection failed', latencyMs: 0 });
      showToast('error', 'ব্যাকএন্ড টেস্ট ব্যর্থ: ' + err.message);
    } finally {
      setIsTestingBackend(false);
    }
  };

  const handleSaveCustomBackend = (val: string) => {
    setCustomBackendUrl(val);
    setCustomBackendInput(val);
    showToast('success', val ? 'কাস্টম ব্যাকএন্ড URL সংরক্ষিত হয়েছে!' : 'স্বয়ংক্রিয় ব্যাকএন্ড ডিটেকশনে রিসেট করা হয়েছে!');
    handleTestBackend(val);
  };

  const isXHamsterDomain = (url: string) => {
    try {
      const u = url.includes('://') ? url : `https://${url}`;
      const host = new URL(u).hostname.toLowerCase();
      return host.includes('xhamster') || host.includes('xhvideotape');
    } catch {
      return false;
    }
  };

  const fetchWatchers = useCallback(async () => {
    try {
      const res = await fetch('/api/crawler/watchers');
      if (res.ok) {
        const data = await res.json();
        if (data.watchers) {
          setWatchers(data.watchers);
          if (selectedWatcher) {
            const updated = data.watchers.find((w: DomainWatcher) => w.id === selectedWatcher.id);
            if (updated) setSelectedWatcher(updated);
          }
        }
      }
    } catch (err) {
      console.error('Failed to fetch domain watchers:', err);
    } finally {
      setIsLoading(false);
    }
  }, [selectedWatcher]);

  useEffect(() => {
    fetchWatchers();
  }, [fetchWatchers]);

  // Initial auto-scan for preview if empty
  useEffect(() => {
    if (!explorerResult && !explorerLoading && explorerUrl) {
      handleSearchDomainVideos(explorerUrl);
    }
  }, []);

  // Handle Search / Crawl Domain Videos with Unlimited Pages, Country & Date Range Support
  const handleSearchDomainVideos = async (
    overrideUrl?: string,
    pageNumber: number = 1,
    append: boolean = false,
    overrideCountry?: 'all' | 'bangladesh' | 'india' | 'nepal' | 'south_asia',
    overridePeriod?: string
  ) => {
    const countryToUse = overrideCountry !== undefined ? overrideCountry : selectedCountry;
    const periodToUse = overridePeriod !== undefined ? overridePeriod : selectedPeriod;

    let target = (overrideUrl || explorerUrl).trim();
    if (!target) {
      showToast('error', 'দয়া করে একটি ডোমেইন বা পেজ URL দিন (যেমন: xhamster.com/videos)');
      return;
    }

    // Auto-route target to specific country path for xHamster if a general videos URL is provided
    if (isXHamsterDomain(target)) {
      const isGeneral = target.includes('/videos') || target.includes('/video') || !target.includes('/search/');
      if (isGeneral && countryToUse !== 'all') {
        if (countryToUse === 'bangladesh') {
          target = 'https://xhamster.com/search/bangladesh';
        } else if (countryToUse === 'india') {
          target = 'https://xhamster.com/search/indian';
        } else if (countryToUse === 'nepal') {
          target = 'https://xhamster.com/search/nepal';
        } else if (countryToUse === 'south_asia') {
          target = 'https://xhamster.com/search/desi';
        }
      }
    }

    if (append) {
      setIsLoadingMore(true);
    } else {
      setExplorerLoading(true);
      setExplorerResult(null);
      setSelectedVideos(new Set());
    }

    try {
      const res = await fetch('/api/crawler/scan-preview', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          domainUrl: target,
          maxItems: explorerMaxItems,
          page: pageNumber,
          period: periodToUse,
          country: countryToUse,
        }),
      });
      const data = await res.json();

      if (data.success && data.videos && data.videos.length > 0) {
        setCurrentPage(pageNumber);
        setJumpPageInput(String(pageNumber));
        setHasNextPage(data.hasNextPage !== false);

        if (append && explorerResult) {
          // Merge unique videos for unlimited list
          const existingUrls = new Set(explorerResult.videos.map((v) => v.url));
          const newVideos = data.videos.filter((v: DiscoveredVideoCard) => !existingUrls.has(v.url));
          const combined = [...explorerResult.videos, ...newVideos];
          setExplorerResult({
            ...explorerResult,
            videos: combined,
            totalFound: combined.length,
          });
          setSelectedVideos((prev) => {
            const next = new Set(prev);
            newVideos.forEach((v: DiscoveredVideoCard) => next.add(v.url));
            return next;
          });
          showToast('success', `✨ পেজ ${pageNumber} থেকে আরও ${newVideos.length}টি নতুন ভিডিও যোগ হয়েছে! (মোট: ${combined.length}টি)`);
        } else {
          setExplorerResult(data);
          const allUrls = new Set<string>(data.videos.map((v: any) => v.url));
          setSelectedVideos(allUrls);
          showToast('success', `পেজ ${pageNumber}: ${data.totalFound}টি ভিডিও সফলভাবে খুঁজে পাওয়া গেছে!`);
        }
      } else {
        if (append) {
          setHasNextPage(false);
          showToast('info', `পেজ ${pageNumber}-এ আর কোনো নতুন ভিডিও পাওয়া যায়নি।`);
        } else {
          setExplorerResult(data);
          showToast('info', data.error || 'এই পেজে কোনো ভিডিও পাওয়া যায়নি।');
        }
      }
    } catch (err: any) {
      showToast('error', 'ভিডিও স্ক্যান ব্যর্থ হয়েছে: ' + err.message);
    } finally {
      setExplorerLoading(false);
      setIsLoadingMore(false);
    }
  };

  // Video Play Handler ("Auto Domain মনিটরের video play")
  const handlePlayVideo = async (video: { url: string; title: string; thumbnail?: string; source?: string }) => {
    setPlayingVideo({
      url: video.url,
      title: video.title || 'Playing Video',
      thumbnail: video.thumbnail,
      source: video.source,
      isLoading: true,
    });

    try {
      const res = await fetch('/api/crawler/resolve-stream', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: video.url }),
      });
      const data = await res.json();
      if (res.ok && data.success && (data.streamUrl || data.embedUrl)) {
        setPlayingVideo((prev) => {
          if (!prev || prev.url !== video.url) return prev;
          return {
            ...prev,
            streamUrl: data.streamUrl,
            embedUrl: data.embedUrl,
            isLoading: false,
          };
        });
      } else {
        setPlayingVideo((prev) => {
          if (!prev || prev.url !== video.url) return prev;
          return {
            ...prev,
            isLoading: false,
            error: data.error || 'ভিডিও স্ট্রিম প্রস্তুত করা যায়নি। মূল ওয়েবসাইটে গিয়ে প্লে করতে পারেন।',
          };
        });
      }
    } catch (err: any) {
      setPlayingVideo((prev) => {
        if (!prev || prev.url !== video.url) return prev;
        return {
          ...prev,
          isLoading: false,
          error: 'প্লেয়ারে ত্রুটি: ' + err.message,
        };
      });
    }
  };

  // Toggle selection for single video
  const toggleSelectVideo = (url: string) => {
    setSelectedVideos((prev) => {
      const next = new Set(prev);
      if (next.has(url)) next.delete(url);
      else next.add(url);
      return next;
    });
  };

  // Select / Deselect All
  const handleSelectAll = (select: boolean) => {
    if (!explorerResult?.videos) return;
    if (select) {
      setSelectedVideos(new Set(explorerResult.videos.map((v) => v.url)));
    } else {
      setSelectedVideos(new Set());
    }
  };

  // Download All (or Selected) Videos ("All Soo")
  const handleDownloadBulk = async (onlySelected = false) => {
    if (!explorerResult?.videos || explorerResult.videos.length === 0) {
      showToast('error', 'ডাউনলোড করার মতো কোনো ভিডিও নেই।');
      return;
    }

    const targets = onlySelected
      ? explorerResult.videos.filter((v) => selectedVideos.has(v.url))
      : explorerResult.videos;

    if (targets.length === 0) {
      showToast('error', 'দয়া করে অন্তত একটি ভিডিও সিলেক্ট করুন।');
      return;
    }

    setIsDownloadingAll(true);
    try {
      const res = await fetch('/api/crawler/download-all', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          videos: targets.map((v) => ({ url: v.url, title: v.title })),
          quality: explorerQuality,
          format: 'mp4',
          autoPostTelegram: true,
          oneVideoOneUpload: true,
        }),
      });
      const data = await res.json();
      if (res.ok && data.success) {
        showToast('success', data.message || `⚡ ${targets.length}টি ভিডিও (${explorerQuality}) ১টি ১টি করে ডাউনলোড ও টেলিগ্রামে অটো-আপলোড পাইপলাইনে যুক্ত হয়েছে!`);
      } else {
        showToast('error', data.error || 'ডাউনলোড শুরু করা যায়নি।');
      }
    } catch (err: any) {
      showToast('error', err.message);
    } finally {
      setIsDownloadingAll(false);
    }
  };

  // Download Single Video & Telegram Auto-Post Pipeline
  const handleDownloadSingle = async (video: DiscoveredVideoCard, qualityOverride?: AutoDomainQuality) => {
    const selectedQuality = qualityOverride || explorerQuality;
    setDownloadingUrl(video.url);
    try {
      const res = await fetch('/api/crawler/download-single', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          url: video.url,
          title: video.title,
          quality: selectedQuality,
          format: 'mp4',
          autoPostTelegram: true,
        }),
      });
      const data = await res.json();
      if (res.ok && data.success) {
        showToast('success', `"${video.title.slice(0, 30)}..." (${selectedQuality}) ১ ভিডিও ১ আপলোড পাইপলাইনে যুক্ত হয়েছে!`);
      } else {
        showToast('error', data.error || 'ডাউনলোড ব্যর্থ হয়েছে।');
      }
    } catch (err: any) {
      showToast('error', err.message);
    } finally {
      setDownloadingUrl(null);
    }
  };

  // Direct Device Download with Live Polling & Auto-Save to Phone/PC
  const handleDownloadToDevice = async (video: DiscoveredVideoCard) => {
    const existing = cardDownloads[video.url];
    if (existing?.status === 'completed' && existing.downloadUrl) {
      const cleanTitle = (video.title || existing.filename || 'video').replace(/[<>:"/\\|?*\x00-\x1F]/g, '_').trim();
      const fn = existing.filename || `${cleanTitle}.mp4`;
      triggerDirectBrowserDownload(existing.downloadUrl, fn);
      showToast('success', `📥 ফাইলটি পুনরায় ডাউনলোড হচ্ছে: ${fn}`);
      return;
    }

    showToast('info', `"${video.title.slice(0, 30)}..." (${explorerQuality}) ডাউনলোড শুরু হচ্ছে...`);
    setCardDownloads((prev) => ({
      ...prev,
      [video.url]: {
        taskId: '',
        progress: 10,
        speed: 'শুরু হচ্ছে...',
        status: 'downloading',
      },
    }));

    try {
      const res = await fetch('/api/crawler/download-single', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          url: video.url,
          title: video.title,
          quality: explorerQuality,
          format: 'mp4',
          autoPostTelegram: false,
        }),
      });
      const data = await res.json();
      if (res.ok && data.success && data.taskId) {
        const tId = data.taskId;
        setCardDownloads((prev) => ({
          ...prev,
          [video.url]: {
            taskId: tId,
            progress: 15,
            speed: 'কানেক্ট হচ্ছে...',
            status: 'downloading',
          },
        }));

        const pollInt = setInterval(async () => {
          try {
            const sRes = await fetch(`/api/status/${tId}`);
            if (!sRes.ok) return;
            const sData = await sRes.json();

            setCardDownloads((prev) => ({
              ...prev,
              [video.url]: {
                taskId: tId,
                progress: sData.progress || 0,
                speed: sData.speed || 'ডাউনলোড চলছে...',
                status: sData.status,
                downloadUrl: sData.downloadUrl,
                filename: sData.filename,
                autoSaved: prev[video.url]?.autoSaved || false,
                error: sData.error,
              },
            }));

            if (sData.status === 'completed' && sData.downloadUrl) {
              clearInterval(pollInt);
              const cleanTitle = (video.title || sData.filename || 'video').replace(/[<>:"/\\|?*\x00-\x1F]/g, '_').trim();
              const finalFn = sData.filename || `${cleanTitle}.mp4`;

              triggerDirectBrowserDownload(sData.downloadUrl, finalFn);
              showToast('success', `🎉 "${cleanTitle.slice(0, 25)}..." আপনার ফোনে/ডিভাইসে সেভ হয়েছে!`);

              setCardDownloads((prev) => ({
                ...prev,
                [video.url]: {
                  ...prev[video.url],
                  autoSaved: true,
                },
              }));
            } else if (sData.status === 'error') {
              clearInterval(pollInt);
              showToast('error', sData.error || 'ডাউনলোড সম্পন্ন করা যায়নি।');
            }
          } catch {}
        }, 1200);
      } else {
        showToast('error', data.error || 'ডাউনলোড শুরু করা যায়নি।');
        setCardDownloads((prev) => {
          const next = { ...prev };
          delete next[video.url];
          return next;
        });
      }
    } catch (err: any) {
      showToast('error', 'ডাউনলোড সমস্যা: ' + err.message);
      setCardDownloads((prev) => {
        const next = { ...prev };
        delete next[video.url];
        return next;
      });
    }
  };

  // Handle Add New Watcher
  const handleAddWatcher = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!domainInput.trim()) {
      showToast('error', 'দয়া করে একটি সঠিক ওয়েবসাইট বা ডোমেইন URL দিন।');
      return;
    }

    const isXh = isXHamsterDomain(domainInput);
    if (!isXh && !userAuthorized) {
      const confirmAuth = window.confirm(
        'সতর্কবার্তা: এটি xhamster.com নয়। নিরাপত্তা পলিসি অনুযায়ী অনুমতি ছাড়া অন্য ডোমেইনের ভিডিও স্বয়ংক্রিয়ভাবে ডাউনলোড বা টেলিগ্রামে আপলোড হবে না।\n\nআপনি কি এই ডোমেইনটিকে বিশেষ অনুমতি দিতে চান?'
      );
      if (!confirmAuth) {
        setUserAuthorized(false);
      } else {
        setUserAuthorized(true);
      }
    }

    setIsSubmitting(true);
    try {
      const res = await fetch('/api/crawler/watchers', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          domainUrl: domainInput.trim(),
          name: nameInput.trim() || undefined,
          intervalMinutes,
          maxVideosPerScan,
          quality: watcherQuality,
          autoDownload,
          autoPostTelegram,
          oneVideoOneUpload,
          autoMirrorUpdate,
          scanNow: scanImmediately,
          userAuthorized: isXh || userAuthorized,
        }),
      });

      const data = await res.json();
      if (res.ok && data.success) {
        showToast('success', data.message || 'ডোমেন ওয়াচার সফলভাবে চালু হয়েছে!');
        setDomainInput('https://xhamster.com/videos');
        setNameInput('');
        setActiveTab('watchers');
        fetchWatchers();
      } else {
        showToast('error', data.error || 'ওয়াচার তৈরি করা যায়নি।');
      }
    } catch (err: any) {
      showToast('error', err.message);
    } finally {
      setIsSubmitting(false);
    }
  };

  // Update / Edit Existing Watcher ("Auto Domain Update")
  const handleUpdateWatcher = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingWatcher) return;
    setIsUpdatingWatcher(true);
    try {
      const res = await fetch(`/api/crawler/watchers/${editingWatcher.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(editingWatcher),
      });
      const data = await res.json();
      if (res.ok && data.success) {
        showToast('success', data.message || 'ডোমেইন ওয়াচার আপডেট হয়েছে!');
        setEditingWatcher(null);
        fetchWatchers();
      } else {
        showToast('error', data.error || 'ওয়াচার আপডেট করা যায়নি।');
      }
    } catch (err: any) {
      showToast('error', err.message);
    } finally {
      setIsUpdatingWatcher(false);
    }
  };

  // Bulk Scan / Auto-Update All Active Watchers
  const handleScanAllWatchers = async () => {
    setIsScanningAll(true);
    try {
      const res = await fetch('/api/crawler/watchers/scan-all', { method: 'POST' });
      const data = await res.json();
      if (res.ok && data.success) {
        showToast('success', data.message || 'সকল ডোমেইন অটো-আপডেট সম্পন্ন!');
        fetchWatchers();
      } else {
        showToast('error', data.error || 'অটো-আপডেট ব্যর্থ হয়েছে।');
      }
    } catch (err: any) {
      showToast('error', err.message);
    } finally {
      setIsScanningAll(false);
    }
  };

  // Toggle Authorization / Permission for a Watcher
  const handleToggleAuthorization = async (watcherId: string, currentAuthorized?: boolean) => {
    const nextAuth = !currentAuthorized;
    try {
      const res = await fetch(`/api/crawler/watchers/${watcherId}/authorize`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ authorized: nextAuth }),
      });
      const data = await res.json();
      if (res.ok && data.success) {
        showToast('info', data.message);
        fetchWatchers();
      }
    } catch (err: any) {
      showToast('error', err.message);
    }
  };

  // Trigger Immediate Scan for a Watcher
  const handleTriggerScanNow = async (watcherId: string) => {
    setTriggeringId(watcherId);
    try {
      const res = await fetch(`/api/crawler/watchers/${watcherId}/scan-now`, {
        method: 'POST',
      });
      const data = await res.json();
      if (res.ok && data.success) {
        const blkMsg = data.result?.blockedDueToPermission
          ? ' (সতর্কতা: অনুমতি না থাকায় অন্য সাইটের ভিডিও ডাউনলোড স্থগিত করা হয়েছে)'
          : '';
        showToast(
          'success',
          `স্ক্যান সম্পন্ন! ${data.result?.newVideosFound || 0}টি নতুন ভিডিও পাওয়া গেছে, ${data.result?.startedTasks || 0}টি ডাউনলোড শুরু হয়েছে।${blkMsg}`
        );
        fetchWatchers();
      } else {
        showToast('error', data.error || 'স্ক্যান শুরু করা যায়নি।');
      }
    } catch (err: any) {
      showToast('error', err.message);
    } finally {
      setTriggeringId(null);
    }
  };

  // Toggle Pause/Resume
  const handleToggleWatcher = async (watcherId: string) => {
    try {
      const res = await fetch(`/api/crawler/watchers/${watcherId}/toggle`, {
        method: 'POST',
      });
      const data = await res.json();
      if (res.ok && data.success) {
        showToast('info', data.status === 'active' ? 'ওয়াচার সক্রিয় করা হয়েছে।' : 'ওয়াচার স্থগিত (Paused) করা হয়েছে।');
        fetchWatchers();
      }
    } catch (err: any) {
      showToast('error', err.message);
    }
  };

  // Delete Watcher ("ডোমেইন ডিলেট")
  const handleDeleteWatcher = async (watcherId: string) => {
    if (!window.confirm('আপনি কি নিশ্চিত যে এই ডোমেইন ওয়াচারটি মুছে ফেলতে চান?')) return;
    try {
      const res = await fetch(`/api/crawler/watchers/${watcherId}`, {
        method: 'DELETE',
      });
      if (res.ok) {
        showToast('info', 'ডোমেইন ওয়াচার মুছে ফেলা হয়েছে।');
        if (selectedWatcher?.id === watcherId) setSelectedWatcher(null);
        fetchWatchers();
      }
    } catch (err: any) {
      showToast('error', err.message);
    }
  };

  // Delete ALL Watchers ("সকল ডোমেইন ডিলেট")
  const handleDeleteAllWatchers = async () => {
    if (!window.confirm('সতর্কবার্তা: আপনি কি সকল ডোমেইন ওয়াচার তালিকা থেকে মুছে ফেলতে চান?')) return;
    try {
      const res = await fetch('/api/crawler/watchers', {
        method: 'DELETE',
      });
      if (res.ok) {
        showToast('info', 'সকল ডোমেইন ওয়াচার মুছে ফেলা হয়েছে।');
        setSelectedWatcher(null);
        fetchWatchers();
      }
    } catch (err: any) {
      showToast('error', err.message);
    }
  };

  // Delete single discovered video inside modal
  const handleDeleteDiscoveredVideo = async (watcherId: string, videoUrl: string) => {
    try {
      const res = await fetch(`/api/crawler/watchers/${watcherId}/videos`, {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ videoUrl }),
      });
      if (res.ok) {
        showToast('info', 'ভিডিও সরানো হয়েছে।');
        fetchWatchers();
      }
    } catch (err: any) {
      showToast('error', err.message);
    }
  };

  // Clear all discovered videos inside modal
  const handleClearAllDiscoveredVideos = async (watcherId: string) => {
    if (!window.confirm('এই ওয়াচারের সকল আবিষ্কৃত ভিডিও লিস্ট পরিষ্কার করতে চান?')) return;
    try {
      const res = await fetch(`/api/crawler/watchers/${watcherId}/clear-videos`, {
        method: 'POST',
      });
      if (res.ok) {
        showToast('info', 'ভিডিও লিস্ট খালি করা হয়েছে।');
        fetchWatchers();
      }
    } catch (err: any) {
      showToast('error', err.message);
    }
  };

  // Filtered videos in Explorer
  const filteredVideos = useMemo(() => {
    if (!explorerResult?.videos) return [];
    if (!searchFilter.trim()) return explorerResult.videos;
    const q = searchFilter.toLowerCase();
    return explorerResult.videos.filter((v) => v.title.toLowerCase().includes(q) || v.url.toLowerCase().includes(q));
  }, [explorerResult, searchFilter]);

  // Aggregate stats
  const stats = useMemo(() => {
    const totalWatchers = watchers.length;
    const activeWatchers = watchers.filter((w) => w.status === 'active').length;
    const totalDiscovered = watchers.reduce((sum, w) => sum + (w.totalDiscovered || 0), 0);
    const totalDownloaded = watchers.reduce((sum, w) => sum + (w.totalDownloaded || 0), 0);
    return { totalWatchers, activeWatchers, totalDiscovered, totalDownloaded };
  }, [watchers]);

  return (
    <div className="space-y-6 max-w-5xl mx-auto pb-16 animate-in fade-in duration-300">
      {/* Toast Notification */}
      {toastMsg && (
        <div
          className={`fixed bottom-5 right-5 z-50 px-4 py-3 rounded-xl shadow-2xl flex items-center space-x-2 text-xs font-semibold backdrop-blur-md transition-all ${
            toastMsg.type === 'success'
              ? 'bg-emerald-500/90 text-white'
              : toastMsg.type === 'error'
              ? 'bg-rose-500/90 text-white'
              : 'bg-sky-500/90 text-white'
          }`}
        >
          {toastMsg.type === 'success' ? (
            <CheckCircle2 className="w-4 h-4" />
          ) : toastMsg.type === 'error' ? (
            <AlertCircle className="w-4 h-4" />
          ) : (
            <Sparkles className="w-4 h-4" />
          )}
          <span>{toastMsg.text}</span>
        </div>
      )}

      {/* Top Breadcrumb & Navigation */}
      <div className="flex items-center justify-between flex-wrap gap-3">
        <button
          type="button"
          onClick={onBackToDownloads}
          className="px-3.5 py-1.5 bg-slate-900/80 hover:bg-slate-800 border border-slate-800 text-slate-300 hover:text-white rounded-xl text-xs font-semibold transition-all flex items-center gap-1.5 cursor-pointer shadow-sm"
        >
          <span>← Back to URL Downloader</span>
        </button>

        <div className="flex items-center gap-2">
          {telegramConfig && (
            <div className="px-3 py-1 rounded-xl bg-slate-900/90 border border-slate-800 text-[11px] text-slate-300 flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse"></span>
              <span>টেলিগ্রাম: <b>{telegramConfig.channelTitle || telegramConfig.chatId || '@FluxLoad'}</b></span>
            </div>
          )}
          {onOpenSettings && (
            <button
              type="button"
              onClick={onOpenSettings}
              className="px-3 py-1 rounded-xl bg-slate-900/80 hover:bg-slate-800 border border-slate-800 text-slate-300 text-xs font-semibold cursor-pointer"
            >
              বট সেটিংস
            </button>
          )}
        </div>
      </div>

      {/* Main Hero Header */}
      <div className="p-6 rounded-2xl bg-gradient-to-br from-indigo-950/80 via-slate-900/95 to-purple-950/80 border border-indigo-500/30 shadow-xl relative overflow-hidden">
        <div className="absolute top-0 right-0 w-80 h-80 bg-indigo-500/10 rounded-full blur-3xl pointer-events-none -mr-20 -mt-20"></div>
        <div className="relative z-10">
          <div className="flex items-center space-x-2 text-indigo-400 text-xs font-bold uppercase tracking-wider mb-1.5">
            <Radio className="w-4 h-4 animate-pulse text-indigo-400" />
            <span>xHamster & Domain Video Explorer • Auto-Poster</span>
          </div>
          <h1 className="text-xl sm:text-2xl font-extrabold text-white tracking-tight flex items-center gap-2 flex-wrap">
            <span>ডোমেন ভিডিও এক্সপ্লোরার ও অটো-পোস্টার</span>
            <span className="text-xs px-2.5 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 font-bold">
              xHamster.com অনুমোদিত
            </span>
          </h1>
          <p className="text-xs sm:text-sm text-slate-300 mt-1 max-w-2xl leading-relaxed">
            <b>xhamster.com/video</b> বা যেকোনো সেকশনের সব ভিডিও খুঁজে বের করুন এবং <b>এক ক্লিকে সবগুলো ডাউনলোড (All Soo)</b> করে টেলিগ্রাম চ্যানেলে পোস্ট করুন। অনুমতি ছাড়া অন্য কোনো সাইটের ভিডিও স্বয়ংক্রিয়ভাবে আপলোড হবে না।
          </p>

          {/* Security Policy Badge */}
          <div className="mt-3.5 p-3 rounded-xl bg-slate-950/80 border border-indigo-500/30 flex items-start gap-2.5 text-xs text-slate-300">
            <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
            <div>
              <span className="font-bold text-slate-100">ডোমেইন পারমিশন পলিসি: </span>
              <span>
                <b>xhamster.com</b> সরাসরি অনুমোদিত (Pre-approved)। অন্য যেকোনো ডোমেইনের জন্য আপনার স্পষ্ট অনুমতি ছাড়া স্বয়ংক্রিয়ভাবে ভিডিও ডাউনলোড বা টেলিগ্রাম আপলোড সম্পূর্ণ বন্ধ থাকবে।
              </span>
            </div>
          </div>

          {/* Stat Cards */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mt-4">
            <div className="p-3 bg-slate-900/80 border border-indigo-500/20 rounded-xl">
              <div className="text-[10px] font-bold text-slate-400 uppercase">মোট ওয়াচার</div>
              <div className="text-lg font-black text-white mt-0.5">{stats.totalWatchers} টি</div>
            </div>
            <div className="p-3 bg-slate-900/80 border border-emerald-500/20 rounded-xl">
              <div className="text-[10px] font-bold text-emerald-400 uppercase">সক্রিয় রানিং</div>
              <div className="text-lg font-black text-emerald-300 mt-0.5">{stats.activeWatchers} টি</div>
            </div>
            <div className="p-3 bg-slate-900/80 border border-purple-500/20 rounded-xl">
              <div className="text-[10px] font-bold text-purple-400 uppercase">আবিষ্কৃত ভিডিও</div>
              <div className="text-lg font-black text-purple-300 mt-0.5">{stats.totalDiscovered} টি</div>
            </div>
            <div className="p-3 bg-slate-900/80 border border-sky-500/20 rounded-xl">
              <div className="text-[10px] font-bold text-sky-400 uppercase">অটো-ডাউনলোডেড</div>
              <div className="text-lg font-black text-sky-300 mt-0.5">{stats.totalDownloaded} টি</div>
            </div>
          </div>
        </div>
      </div>

      {/* AUTO DOMAIN LIVE SPEED & TELEGRAM UPLOAD MONITOR ("Auto ডোমেইন আপলোড এর জন্য speed i see") */}
      <div className="p-4 sm:p-5 rounded-2xl bg-slate-900/90 border border-cyan-500/30 shadow-xl space-y-3 relative overflow-hidden backdrop-blur-md">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 pb-2.5 border-b border-slate-800">
          <div className="flex items-center space-x-2.5">
            <div className="w-8 h-8 rounded-xl bg-cyan-500/15 border border-cyan-500/30 flex items-center justify-center text-cyan-400">
              <Gauge className="w-4 h-4 animate-pulse" />
            </div>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-xs sm:text-sm font-bold text-slate-100">
                  Auto ডোমেইন লাইভ স্পিড ও আপলোড মনিটর
                </span>
                <span
                  className={`text-[10px] px-2 py-0.5 rounded-full font-bold flex items-center gap-1 border ${
                    realtimeStatus === 'live'
                      ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40'
                      : 'bg-amber-500/20 text-amber-300 border-amber-500/40'
                  }`}
                >
                  <span
                    className={`w-1.5 h-1.5 rounded-full inline-block ${
                      realtimeStatus === 'live' ? 'bg-emerald-400 animate-ping' : 'bg-amber-400 animate-pulse'
                    }`}
                  />
                  <span>
                    {realtimeStatus === 'live'
                      ? `REALTIME LIVE${lastRealtimeSyncAt ? ` • ${lastRealtimeSyncAt}` : ''}`
                      : 'Reconnecting...'}
                  </span>
                </span>
                {(speedStatus?.isDownloading || speedStatus?.isUploading) ? (
                  <span className="text-[10px] px-2 py-0.5 rounded-full bg-cyan-500/20 text-cyan-300 border border-cyan-500/30 font-bold flex items-center gap-1">
                    <span className="w-1.5 h-1.5 rounded-full bg-cyan-400 animate-ping inline-block" />
                    <span>লাইভ স্ট্রিমিং চলছে</span>
                  </span>
                ) : (
                  <span className="text-[10px] px-2 py-0.5 rounded-full bg-slate-800 text-slate-400 border border-slate-750 font-bold">
                    স্ট্যান্ডবাই প্রস্তুত
                  </span>
                )}
              </div>
              <p className="text-[11px] text-slate-400">
                ডোমেইন ভিডিও ডাউনলোড স্পিড, টেলিগ্রাম অটো-পোস্ট এবং রিয়েলটাইম ডোমেইন আপডেট স্ট্রিম
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 self-start sm:self-auto">
            {onOpenSpeedTest && (
              <button
                type="button"
                onClick={onOpenSpeedTest}
                className="px-3 py-1.5 bg-gradient-to-r from-cyan-600/30 to-blue-600/30 hover:from-cyan-600/50 hover:to-blue-600/50 border border-cyan-500/40 text-cyan-300 rounded-xl text-xs font-semibold flex items-center gap-1.5 transition cursor-pointer shadow-sm"
              >
                <Activity className="w-3.5 h-3.5 text-cyan-400" />
                <span>স্পিড মিটার গেজ (Speed Test)</span>
              </button>
            )}
          </div>
        </div>

        {/* 3-Column Speed Monitor Grid */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {/* Box 1: Auto Domain Download Speed */}
          <div className={`p-3.5 rounded-xl border transition-all ${
            speedStatus?.isDownloading
              ? 'bg-cyan-950/40 border-cyan-500/50 shadow-md shadow-cyan-950/50'
              : 'bg-slate-950/60 border-slate-800'
          }`}>
            <div className="flex items-center justify-between text-[11px] mb-1.5">
              <span className="text-slate-400 font-semibold flex items-center gap-1">
                <ArrowDown className="w-3.5 h-3.5 text-cyan-400" />
                Auto Download Speed (ডাউনলোড স্পিড)
              </span>
              <span className={`text-[10px] px-2 py-0.5 rounded-full font-bold uppercase ${
                speedStatus?.isDownloading
                  ? 'bg-cyan-500/20 text-cyan-300 animate-pulse border border-cyan-500/30'
                  : 'bg-slate-800 text-slate-400'
              }`}>
                {speedStatus?.isDownloading ? 'Downloading' : 'Standby'}
              </span>
            </div>
            <div className="flex items-baseline space-x-1.5">
              <span className="text-xl sm:text-2xl font-mono font-black text-cyan-300">
                {speedStatus?.isDownloading ? speedStatus.currentDownloadSpeed : (speedStatus?.currentDownloadSpeed && speedStatus.currentDownloadSpeed !== '0 KB/s' ? speedStatus.currentDownloadSpeed : '0.0 MB/s')}
              </span>
              <span className="text-xs text-slate-400 font-mono">
                {speedStatus?.isDownloading ? `• ${speedStatus.downloadCount}টি ফাইল রানিং` : '• হাই স্পিড BDIX প্রস্তুত'}
              </span>
            </div>
            {speedStatus?.activeDownload ? (
              <div className="mt-2 text-[11px] text-slate-300 space-y-1">
                <div className="truncate font-medium text-slate-200">
                  {speedStatus.activeDownload.title}
                </div>
                <div className="flex items-center justify-between text-slate-400 font-mono text-[10px]">
                  <span>{speedStatus.activeDownload.downloadedSize} / {speedStatus.activeDownload.totalSize}</span>
                  <span>{speedStatus.activeDownload.progress}% (ETA: {speedStatus.activeDownload.eta})</span>
                </div>
                <div className="w-full bg-slate-800 h-1 rounded-full overflow-hidden">
                  <div
                    className="bg-cyan-400 h-full transition-all duration-300"
                    style={{ width: `${Math.max(5, speedStatus.activeDownload.progress)}%` }}
                  />
                </div>
              </div>
            ) : (
              <div className="text-[10px] text-slate-500 mt-1">
                ডোমেইন ওয়াচার বা Explorer থেকে ভিডিও ডাউনলোড শুরু হলে এখানে লাইভ স্পিড দেখা যাবে
              </div>
            )}
          </div>

          {/* Box 2: Auto Telegram Upload Speed */}
          <div className={`p-3.5 rounded-xl border transition-all ${
            speedStatus?.isUploading
              ? 'bg-emerald-950/40 border-emerald-500/50 shadow-md shadow-emerald-950/50'
              : 'bg-slate-950/60 border-slate-800'
          }`}>
            <div className="flex items-center justify-between text-[11px] mb-1.5">
              <span className="text-slate-400 font-semibold flex items-center gap-1">
                <Send className="w-3.5 h-3.5 text-emerald-400" />
                Auto Telegram Upload Speed (আপলোড স্পিড)
              </span>
              <span className={`text-[10px] px-2 py-0.5 rounded-full font-bold uppercase ${
                speedStatus?.isUploading
                  ? 'bg-emerald-500/20 text-emerald-300 animate-pulse border border-emerald-500/30'
                  : 'bg-slate-800 text-slate-400'
              }`}>
                {speedStatus?.isUploading ? 'Uploading' : 'Auto Ready'}
              </span>
            </div>
            <div className="flex items-baseline space-x-1.5">
              <span className="text-xl sm:text-2xl font-mono font-black text-emerald-300">
                {speedStatus?.isUploading ? speedStatus.currentUploadSpeed : (speedStatus?.currentUploadSpeed && speedStatus.currentUploadSpeed !== '0 KB/s' ? speedStatus.currentUploadSpeed : 'Ready')}
              </span>
              <span className="text-xs text-slate-400 font-mono">
                {speedStatus?.isUploading ? `• ${speedStatus.uploadCount}টি আপলোড হচ্ছে` : `• ${telegramConfig?.chatId || '@FluxLoad'}`}
              </span>
            </div>
            {speedStatus?.activeUpload ? (
              <div className="mt-2 text-[11px] text-slate-300 space-y-1">
                <div className="truncate font-medium text-slate-200">
                  {speedStatus.activeUpload.title}
                </div>
                <div className="flex items-center justify-between text-slate-400 font-mono text-[10px]">
                  <span>{speedStatus.activeUpload.targetChat}</span>
                  <span>{speedStatus.activeUpload.progress}% (ETA: {speedStatus.activeUpload.eta})</span>
                </div>
                <div className="w-full bg-slate-800 h-1 rounded-full overflow-hidden">
                  <div
                    className="bg-emerald-400 h-full transition-all duration-300"
                    style={{ width: `${Math.max(5, speedStatus.activeUpload.progress)}%` }}
                  />
                </div>
              </div>
            ) : (
              <div className="text-[10px] text-slate-500 mt-1">
                ডাউনলোড শেষে ভিডিওগুলো অটো-টেলিগ্রামে যাওয়ার সময় এখানে আপলোড স্পিড দেখতে পাবেন
              </div>
            )}
          </div>

          {/* Box 3: Network Pipeline & Routing */}
          <div className="p-3.5 rounded-xl border bg-slate-950/60 border-slate-800 hidden lg:block">
            <div className="flex items-center justify-between text-[11px] mb-1.5">
              <span className="text-slate-400 font-semibold flex items-center gap-1">
                <Zap className="w-3.5 h-3.5 text-amber-400" />
                Network Pipeline & BDIX Status
              </span>
              <span className="text-[10px] px-2 py-0.5 rounded-full bg-emerald-500/10 text-emerald-400 border border-emerald-500/20 font-mono">
                100% ONLINE
              </span>
            </div>
            <div className="text-sm font-bold text-slate-200 mt-1 flex items-center gap-2">
              <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse"></span>
              <span>BDIX & Cloud 10Gbps Engine</span>
            </div>
            <p className="text-[11px] text-slate-400 mt-1 leading-relaxed">
              ডোমেইন থেকে সরাসরি হাই-স্পিড মাল্টি-থ্রেড স্ট্রিমে ভিডিও ডাউনলোড এবং একযোগে চ্যানেলে অটো-পোস্ট হচ্ছে।
            </p>
          </div>
        </div>

        {/* Real-Time Auto Domain Activity Stream */}
        {realtimeFeed.length > 0 && (
          <div className="pt-2.5 border-t border-slate-800/80">
            <div className="flex items-center justify-between text-[11px] text-slate-400 mb-1.5">
              <span className="font-semibold flex items-center gap-1.5 text-slate-300">
                <Radio className="w-3.5 h-3.5 text-emerald-400 animate-pulse" />
                <span>রিয়েলটাইম অটো-ডোমেন আপডেট স্ট্রিম (Live Events)</span>
              </span>
              <span className="text-[10px] font-mono text-slate-500">{realtimeFeed.length} events</span>
            </div>
            <div className="max-h-24 overflow-y-auto space-y-1 pr-1">
              {realtimeFeed.slice(0, 6).map((evt) => (
                <div
                  key={evt.id}
                  className="flex items-center justify-between gap-2 px-2.5 py-1 rounded-lg bg-slate-950/70 border border-slate-800/80 text-[11px]"
                >
                  <span
                    className={`truncate ${
                      evt.type === 'mirror_updated'
                        ? 'text-cyan-300 font-semibold'
                        : evt.type === 'scan_complete'
                        ? 'text-emerald-300'
                        : evt.type === 'scan_start'
                        ? 'text-indigo-300'
                        : 'text-slate-300'
                    }`}
                  >
                    {evt.message}
                  </span>
                  <span className="text-[10px] text-slate-500 font-mono shrink-0">
                    {new Date(evt.timestamp).toLocaleTimeString()}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Tabs */}
      <div className="flex items-center gap-2 border-b border-slate-800 pb-2 flex-wrap">
        <button
          type="button"
          onClick={() => setActiveTab('explorer')}
          className={`px-4 py-2 rounded-xl text-xs font-bold transition-all flex items-center gap-2 cursor-pointer ${
            activeTab === 'explorer'
              ? 'bg-gradient-to-r from-indigo-600 to-purple-600 text-white shadow-md shadow-indigo-600/25 ring-1 ring-indigo-400/40'
              : 'bg-slate-900 text-slate-400 hover:text-slate-200 hover:bg-slate-800'
          }`}
        >
          <Search className="w-3.5 h-3.5 text-indigo-300" />
          <span>ভিডিও খুঁজুন ও ডাউনলোড (All Soo)</span>
          <span className="text-[10px] px-1.5 py-0.2 rounded-full bg-indigo-500/30 text-indigo-200 font-extrabold">
            New
          </span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('watchers')}
          className={`px-4 py-2 rounded-xl text-xs font-bold transition-all flex items-center gap-2 cursor-pointer ${
            activeTab === 'watchers'
              ? 'bg-indigo-600 text-white shadow-md shadow-indigo-600/20'
              : 'bg-slate-900 text-slate-400 hover:text-slate-200 hover:bg-slate-800'
          }`}
        >
          <Globe className="w-3.5 h-3.5" />
          <span>ডোমেন ওয়াচার তালিকা ({watchers.length})</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('add')}
          className={`px-4 py-2 rounded-xl text-xs font-bold transition-all flex items-center gap-2 cursor-pointer ${
            activeTab === 'add'
              ? 'bg-indigo-600 text-white shadow-md shadow-indigo-600/20'
              : 'bg-slate-900 text-slate-400 hover:text-slate-200 hover:bg-slate-800'
          }`}
        >
          <Plus className="w-3.5 h-3.5" />
          <span>+ নতুন ওয়াচার সেটআপ</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('custom_domain')}
          className={`px-4 py-2 rounded-xl text-xs font-bold transition-all flex items-center gap-2 cursor-pointer ${
            activeTab === 'custom_domain'
              ? 'bg-gradient-to-r from-cyan-600 to-blue-600 text-white shadow-md shadow-cyan-600/25 ring-1 ring-cyan-400/40'
              : 'bg-slate-900 text-slate-400 hover:text-slate-200 hover:bg-slate-800'
          }`}
        >
          <Server className="w-3.5 h-3.5 text-cyan-400" />
          <span>🌐 কাস্টম ডোমেইন সেটআপ (Custom Domain)</span>
        </button>
      </div>

      {/* TAB 1: DOMAIN VIDEO EXPLORER & ALL SOO DOWNLOAD */}
      {activeTab === 'explorer' && (
        <div className="space-y-5 animate-in fade-in duration-200">
          {/* Search Box Card */}
          <div className="p-5 bg-slate-900/90 border border-slate-800 rounded-2xl shadow-xl space-y-4">
            <div className="flex items-center justify-between flex-wrap gap-2 pb-2 border-b border-slate-800">
              <div>
                <h2 className="text-sm font-bold text-slate-100 flex items-center gap-2">
                  <Film className="w-4 h-4 text-indigo-400" />
                  <span>xHamster বা যেকোনো ডোমেইন দিয়ে ভিডিও খুঁজুন</span>
                </h2>
                <p className="text-xs text-slate-400 mt-0.5">
                  পেজের লিংক দিলে সব ভিডিও শনাক্ত করবে এবং এক ক্লিকে সবগুলো ডাউনলোড (All Soo) করা যাবে
                </p>
              </div>

              {/* Quick Presets */}
              <div className="flex items-center gap-1.5 flex-wrap">
                <span className="text-[10px] font-bold text-slate-400 uppercase mr-1">কুইক প্রিসেট:</span>
                <button
                  type="button"
                  onClick={() => {
                    setSelectedCountry('bangladesh');
                    setExplorerUrl('https://xhamster.com/search/bangladesh');
                    handleSearchDomainVideos('https://xhamster.com/search/bangladesh', 1, false, 'bangladesh', selectedPeriod);
                  }}
                  className={`px-2.5 py-1 rounded-lg border text-[11px] font-semibold cursor-pointer transition-colors flex items-center gap-1 ${
                    selectedCountry === 'bangladesh'
                      ? 'bg-emerald-600/30 border-emerald-500 text-emerald-300 font-bold'
                      : 'bg-emerald-950/60 hover:bg-emerald-900 border-emerald-500/40 text-emerald-300'
                  }`}
                >
                  <span>🇧🇩 বাংলাদেশ</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setSelectedCountry('india');
                    setExplorerUrl('https://xhamster.com/search/indian');
                    handleSearchDomainVideos('https://xhamster.com/search/indian', 1, false, 'india', selectedPeriod);
                  }}
                  className={`px-2.5 py-1 rounded-lg border text-[11px] font-semibold cursor-pointer transition-colors flex items-center gap-1 ${
                    selectedCountry === 'india'
                      ? 'bg-amber-600/30 border-amber-500 text-amber-300 font-bold'
                      : 'bg-amber-950/60 hover:bg-amber-900 border-amber-500/40 text-amber-300'
                  }`}
                >
                  <span>🇮🇳 ভারত</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setSelectedCountry('nepal');
                    setExplorerUrl('https://xhamster.com/search/nepal');
                    handleSearchDomainVideos('https://xhamster.com/search/nepal', 1, false, 'nepal', selectedPeriod);
                  }}
                  className={`px-2.5 py-1 rounded-lg border text-[11px] font-semibold cursor-pointer transition-colors flex items-center gap-1 ${
                    selectedCountry === 'nepal'
                      ? 'bg-sky-600/30 border-sky-500 text-sky-300 font-bold'
                      : 'bg-sky-950/60 hover:bg-sky-900 border-sky-500/40 text-sky-300'
                  }`}
                >
                  <span>🇳🇵 নেপাল</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setSelectedCountry('south_asia');
                    setExplorerUrl('https://xhamster.com/search/desi');
                    handleSearchDomainVideos('https://xhamster.com/search/desi', 1, false, 'south_asia', selectedPeriod);
                  }}
                  className={`px-2.5 py-1 rounded-lg border text-[11px] font-semibold cursor-pointer transition-colors flex items-center gap-1 ${
                    selectedCountry === 'south_asia'
                      ? 'bg-purple-600/30 border-purple-500 text-purple-300 font-bold'
                      : 'bg-purple-950/60 hover:bg-purple-900 border-purple-500/40 text-purple-300'
                  }`}
                >
                  <span>🌏 BD+IN+NP</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setSelectedCountry('all');
                    setExplorerUrl('https://xhamster.com/videos');
                    handleSearchDomainVideos('https://xhamster.com/videos', 1, false, 'all', selectedPeriod);
                  }}
                  className="px-2.5 py-1 rounded-lg bg-indigo-950/60 hover:bg-indigo-900 border border-indigo-500/30 text-indigo-300 text-[11px] font-semibold cursor-pointer transition-colors"
                >
                  🐹 গ্লোবাল
                </button>
              </div>
            </div>

            {/* Input & Search bar */}
            <div className="flex items-center gap-2 flex-wrap sm:flex-nowrap">
              <div className="relative flex-1 min-w-[280px]">
                <input
                  type="text"
                  value={explorerUrl}
                  onChange={(e) => setExplorerUrl(e.target.value)}
                  placeholder="e.g. https://xhamster.com/search/bangladesh অথবা https://xhamster.com/videos"
                  className="w-full px-4 py-2.5 bg-slate-950 border border-slate-800 rounded-xl text-xs font-mono text-slate-100 placeholder-slate-500 focus:outline-none focus:border-indigo-500 shadow-inner"
                  onKeyDown={(e) => e.key === 'Enter' && handleSearchDomainVideos()}
                />
              </div>

              <select
                value={explorerMaxItems}
                onChange={(e) => setExplorerMaxItems(Number(e.target.value))}
                className="px-3 py-2.5 bg-slate-950 border border-slate-800 rounded-xl text-xs text-slate-200 focus:outline-none focus:border-indigo-500 shrink-0"
                title="সর্বোচ্চ কয়টি ভিডিও খুঁজবে"
              >
                <option value={15}>১৫টি ভিডিও</option>
                <option value={30}>৩০টি ভিডিও</option>
                <option value={50}>৫০টি ভিডিও</option>
              </select>

              <button
                type="button"
                onClick={() => handleSearchDomainVideos(explorerUrl, 1, false)}
                disabled={explorerLoading || !explorerUrl.trim()}
                className="px-4 py-2.5 bg-gradient-to-r from-indigo-600 to-purple-600 hover:from-indigo-500 hover:to-purple-500 disabled:opacity-40 text-white rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 cursor-pointer shadow-lg shadow-indigo-600/20 shrink-0"
                title="ভিডিও খুঁজুন"
              >
                {explorerLoading ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Search className="w-4 h-4" />
                )}
                <span>ভিডিও খুঁজুন</span>
              </button>

              {/* Reload Button */}
              <button
                type="button"
                onClick={() => handleSearchDomainVideos(explorerUrl, currentPage, false)}
                disabled={explorerLoading || !explorerUrl.trim()}
                className="px-3.5 py-2.5 bg-slate-800 hover:bg-slate-700 disabled:opacity-40 text-slate-200 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 cursor-pointer border border-slate-700 shrink-0"
                title="পেজ ও ভিডিও তালিকা রিলোড / রিফ্রেশ করুন (Reload)"
              >
                <RefreshCw className={`w-3.5 h-3.5 text-cyan-400 ${explorerLoading ? 'animate-spin' : ''}`} />
                <span>রিলোড (Reload)</span>
              </button>

              {/* New Video Direct Trigger */}
              <button
                type="button"
                onClick={() => {
                  setExplorerUrl('https://xhamster.com/videos/newest');
                  handleSearchDomainVideos('https://xhamster.com/videos/newest', 1, false, 'all', '1day');
                }}
                disabled={explorerLoading}
                className="px-3.5 py-2.5 bg-gradient-to-r from-purple-600 to-pink-600 hover:from-purple-500 hover:to-pink-500 text-white rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 cursor-pointer shadow-md shadow-purple-600/20 shrink-0"
                title="আজকের নতুন ভিডিওগুলো লোড করুন (New Videos)"
              >
                <Sparkles className="w-3.5 h-3.5 text-amber-300" />
                <span>✨ নতুন ভিডিও (New)</span>
              </button>
            </div>

            {/* 1 DAY TO 365 DAY & BANGLADESH/INDIA/NEPAL DIRECT FILTERS */}
            <div className="pt-3 border-t border-slate-800/80 space-y-2.5">
              {/* Row 1: Country Filter (Bangladesh, India, Nepal, South Asia) */}
              <div className="flex flex-col sm:flex-row sm:items-center gap-2">
                <div className="flex items-center gap-1.5 text-xs font-bold text-slate-300 shrink-0">
                  <Globe className="w-3.5 h-3.5 text-emerald-400" />
                  <span>দেশ নির্বাচন (Country):</span>
                </div>
                <div className="flex items-center gap-1.5 flex-wrap">
                  {[
                    { id: 'bangladesh', label: '🇧🇩 বাংলাদেশ (Bangladesh)', query: 'https://xhamster.com/search/bangladesh' },
                    { id: 'india', label: '🇮🇳 ভারত (India / Desi)', query: 'https://xhamster.com/search/indian' },
                    { id: 'nepal', label: '🇳🇵 নেপাল (Nepal)', query: 'https://xhamster.com/search/nepal' },
                    { id: 'south_asia', label: '🌏 BD + IN + NP (South Asia)', query: 'https://xhamster.com/search/desi' },
                    { id: 'all', label: '🌐 সকল দেশ (Global)', query: 'https://xhamster.com/videos' },
                  ].map((c) => {
                    const isActive = selectedCountry === c.id;
                    return (
                      <button
                        key={c.id}
                        type="button"
                        onClick={() => {
                          setSelectedCountry(c.id as any);
                          setExplorerUrl(c.query);
                          handleSearchDomainVideos(c.query, 1, false, c.id as any, selectedPeriod);
                        }}
                        className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer flex items-center gap-1 border ${
                          isActive
                            ? 'bg-gradient-to-r from-emerald-600 to-teal-600 text-white border-emerald-400/50 shadow-md shadow-emerald-600/30 ring-1 ring-emerald-400/50'
                            : 'bg-slate-950/80 hover:bg-slate-800 text-slate-300 border-slate-800 hover:border-slate-700'
                        }`}
                      >
                        <span>{c.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Row 2: 1 Day to 365 Days Date Range Filter */}
              <div className="flex flex-col sm:flex-row sm:items-center gap-2">
                <div className="flex items-center gap-1.5 text-xs font-bold text-slate-300 shrink-0">
                  <Calendar className="w-3.5 h-3.5 text-amber-400" />
                  <span>সময়সীমা (1 Day to 365 Days):</span>
                </div>
                <div className="flex items-center gap-1.5 flex-wrap">
                  {[
                    { id: '1day', label: '⚡ ১ দিন (1 Day / Today)', desc: 'আজকের ভিডিও (Past 24 Hours)' },
                    { id: '7days', label: '📅 ৭ দিন (7 Days / Weekly)', desc: 'বিগত ১ সপ্তাহের ভিডিও' },
                    { id: '30days', label: '📆 ৩০ দিন (30 Days / Monthly)', desc: 'বিগত ১ মাসের ভিডিও' },
                    { id: '90days', label: '🗓️ ৯০ দিন (90 Days / 3 Months)', desc: 'বিগত ৩ মাসের ভিডিও' },
                    { id: '180days', label: '🌟 ১৮০ দিন (180 Days / 6 Months)', desc: 'বিগত ৬ মাসের ভিডিও' },
                    { id: '365days', label: '🏆 ৩৬৫ দিন (365 Days / 1 Year)', desc: 'বিগত ১ বছরের ভিডিও' },
                    { id: 'all', label: '♾️ সব সময় (All Time)', desc: 'সব সময়ের সেরা ভিডিও' },
                  ].map((p) => {
                    const isActive = selectedPeriod === p.id;
                    return (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => {
                          setSelectedPeriod(p.id);
                          handleSearchDomainVideos(explorerUrl, 1, false, selectedCountry, p.id);
                        }}
                        title={p.desc}
                        className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer flex items-center gap-1 border ${
                          isActive
                            ? 'bg-gradient-to-r from-amber-600 to-orange-600 text-white border-amber-400/50 shadow-md shadow-amber-600/30 ring-1 ring-amber-400/50'
                            : 'bg-slate-950/80 hover:bg-slate-800 text-slate-300 border-slate-800 hover:border-slate-700'
                        }`}
                      >
                        <span>{p.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          </div>

          {/* Results Section */}
          {explorerLoading && (
            <div className="p-12 text-center bg-slate-900/60 rounded-2xl border border-slate-800 flex flex-col items-center justify-center space-y-3">
              <Loader2 className="w-7 h-7 text-indigo-400 animate-spin" />
              <div className="text-xs font-semibold text-slate-200">
                ডোমেইন স্ক্যান চলছে... xHamster ভিডিও তালিকা প্রস্তুত করা হচ্ছে
              </div>
              <div className="text-[11px] text-slate-500 font-mono">
                বিজ্ঞাপন ও বাহ্যিক লিঙ্ক স্বয়ংক্রিয়ভাবে ফিল্টার করা হচ্ছে
              </div>
            </div>
          )}

          {!explorerLoading && explorerResult && (
            <div className="space-y-4">
              {/* Action Toolbar */}
              <div className="p-4 bg-slate-900/90 border border-slate-800 rounded-2xl flex items-center justify-between flex-wrap gap-3">
                <div className="flex items-center gap-3 flex-wrap">
                  <div className="text-xs font-bold text-slate-100 flex items-center gap-2">
                    <CheckCircle2 className="w-4 h-4 text-emerald-400" />
                    <span>মোট প্রাপ্ত ভিডিও: <b>{explorerResult.totalFound}</b> টি</span>
                  </div>

                  <span className="text-[10px] px-2 py-0.5 rounded-full bg-indigo-500/20 text-indigo-300 font-bold border border-indigo-500/30">
                    {explorerResult.pageTitle || 'xHamster Videos'}
                  </span>

                  <div className="flex items-center gap-1.5 text-xs">
                    <button
                      type="button"
                      onClick={() => handleSelectAll(selectedVideos.size < (explorerResult.videos?.length || 0))}
                      className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 text-[11px] font-semibold cursor-pointer"
                    >
                      {selectedVideos.size === (explorerResult.videos?.length || 0)
                        ? 'আনসিলেক্ট'
                        : `সব সিলেক্ট (${explorerResult.videos?.length || 0})`}
                    </button>
                  </div>
                </div>

                {/* Filter within results + Quality Selector */}
                <div className="flex items-center gap-2 flex-wrap">
                  <div className="relative">
                    <input
                      type="text"
                      value={searchFilter}
                      onChange={(e) => setSearchFilter(e.target.value)}
                      placeholder="ফলাফলে খুঁজুন..."
                      className="px-3 py-1.5 bg-slate-950 border border-slate-800 rounded-xl text-xs text-slate-200 placeholder-slate-500 focus:outline-none focus:border-indigo-500 w-36 sm:w-44"
                    />
                  </div>

                  <label className="sr-only" htmlFor="explorer-telegram-quality">
                    Telegram upload quality
                  </label>
                  <select
                    id="explorer-telegram-quality"
                    aria-label="Telegram upload quality"
                    value={explorerQuality}
                    onChange={(e) => setExplorerQuality(normalizeAutoDomainQuality(e.target.value))}
                    className="px-3 py-2 bg-slate-950 border border-emerald-500/40 rounded-xl text-xs font-semibold text-emerald-300 focus:outline-none focus:border-emerald-400 shrink-0 cursor-pointer"
                    title="Auto Domain Telegram Upload Quality"
                  >
                    {AUTO_DOMAIN_QUALITY_OPTIONS.map((q) => (
                      <option key={q.value} value={q.value} className="bg-slate-950 text-slate-100">
                        {q.label}
                      </option>
                    ))}
                  </select>

                  {/* Bulk Download Buttons */}
                  <button
                    type="button"
                    onClick={() => handleDownloadBulk(false)}
                    disabled={isDownloadingAll || explorerResult.videos.length === 0}
                    className="px-4 py-2 bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 disabled:opacity-40 text-white rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 cursor-pointer shadow-lg shadow-emerald-600/20 whitespace-nowrap shrink-0"
                    title={`সকল ভিডিও (${explorerQuality}) একসাথে ডাউনলোড করে টেলিগ্রামে পোস্ট করুন`}
                  >
                    {isDownloadingAll ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Zap className="w-3.5 h-3.5" />
                    )}
                    <span>🚀 {explorerQuality} অটো-আপলোড (All Soo)</span>
                  </button>

                  {selectedVideos.size > 0 && selectedVideos.size < explorerResult.videos.length && (
                    <button
                      type="button"
                      onClick={() => handleDownloadBulk(true)}
                      disabled={isDownloadingAll}
                      className="px-3 py-2 bg-indigo-600 hover:bg-indigo-500 text-white rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 cursor-pointer shadow-md whitespace-nowrap shrink-0"
                    >
                      <span>সিলেক্টেড ({selectedVideos.size}) · {explorerQuality}</span>
                    </button>
                  )}
                </div>
              </div>

              {/* Video Cards Grid */}
              {filteredVideos.length === 0 ? (
                <div className="p-8 text-center bg-slate-900/60 rounded-2xl border border-slate-800 text-xs text-slate-400">
                  কোনো ভিডিও পাওয়া যায়নি বা সার্চ ফিল্টারের সাথে মেলেনি।
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
                  {filteredVideos.map((video, idx) => {
                    const isSelected = selectedVideos.has(video.url);
                    const isDownloadingThis = downloadingUrl === video.url;

                    return (
                      <div
                        key={idx}
                        className={`p-3 rounded-2xl border transition-all flex flex-col justify-between space-y-3 ${
                          isSelected
                            ? 'bg-indigo-950/30 border-indigo-500/40 shadow-md shadow-indigo-500/10'
                            : 'bg-slate-900/80 border-slate-800 hover:border-slate-700'
                        }`}
                      >
                        {/* Top Thumbnail & Selection & Play Button */}
                        <div className="relative rounded-xl overflow-hidden bg-slate-950 aspect-video group">
                          {video.thumbnail ? (
                            <img
                              src={
                                video.thumbnail.startsWith('/api/proxy-image')
                                  ? resolveApiUrl(video.thumbnail)
                                  : resolveApiUrl(`/api/proxy-image?url=${encodeURIComponent(video.thumbnail)}`)
                              }
                              alt={video.title}
                              className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                              loading="lazy"
                              referrerPolicy="no-referrer"
                              onError={(e) => {
                                const target = e.currentTarget;
                                if (!target.dataset.triedFallback && video.thumbnail) {
                                  target.dataset.triedFallback = 'true';
                                  let directUrl = video.thumbnail;
                                  if (directUrl.includes('url=')) {
                                    try {
                                      directUrl = decodeURIComponent(directUrl.split('url=')[1]);
                                    } catch {}
                                  }
                                  target.src = directUrl;
                                }
                              }}
                            />
                          ) : (
                            <div className="w-full h-full flex items-center justify-center text-slate-600 bg-slate-950">
                              <Film className="w-8 h-8 text-slate-500" />
                            </div>
                          )}

                          {/* Live downloading overlay if actively saving to phone/device */}
                          {cardDownloads[video.url] && cardDownloads[video.url].status === 'downloading' && (
                            <div className="absolute inset-0 bg-slate-950/85 backdrop-blur-sm flex flex-col items-center justify-center p-3 z-30 space-y-1.5 animate-in fade-in">
                              <Loader2 className="w-6 h-6 animate-spin text-emerald-400" />
                              <span className="text-[11px] font-bold text-white font-mono">
                                {cardDownloads[video.url].progress}% ({cardDownloads[video.url].speed})
                              </span>
                              <div className="w-3/4 bg-slate-800 rounded-full h-1.5 overflow-hidden border border-slate-700">
                                <div
                                  className="bg-emerald-500 h-full rounded-full transition-all duration-300"
                                  style={{ width: `${Math.max(5, cardDownloads[video.url].progress)}%` }}
                                />
                              </div>
                              <span className="text-[10px] text-emerald-300 font-medium">ফোনে সেভ হচ্ছে...</span>
                            </div>
                          )}

                          {/* Hover Play Button Overlay */}
                          <button
                            type="button"
                            onClick={() => handlePlayVideo(video)}
                            className="absolute inset-0 m-auto w-12 h-12 rounded-full bg-indigo-600/90 hover:bg-indigo-500 text-white flex items-center justify-center shadow-xl backdrop-blur-sm opacity-90 group-hover:scale-110 group-hover:opacity-100 transition-all cursor-pointer z-10"
                            title="ইন-অ্যাপ ভিডিও প্লে করুন"
                          >
                            <Play className="w-5 h-5 fill-white ml-0.5" />
                          </button>

                          {/* Checkbox Overlay */}
                          <button
                            type="button"
                            onClick={() => toggleSelectVideo(video.url)}
                            className="absolute top-2 left-2 p-1.5 rounded-lg bg-slate-950/80 hover:bg-slate-900 text-white backdrop-blur-sm cursor-pointer transition-colors z-20"
                          >
                            {isSelected ? (
                              <CheckSquare className="w-4 h-4 text-indigo-400" />
                            ) : (
                              <Square className="w-4 h-4 text-slate-400" />
                            )}
                          </button>

                          {/* Country Badge */}
                          {video.country && (
                            <div className="absolute top-2 left-11 px-2 py-0.5 rounded bg-emerald-950/90 border border-emerald-500/40 backdrop-blur-sm text-[10px] font-bold text-emerald-300 flex items-center gap-1 z-10">
                              <span>
                                {video.country === 'bangladesh'
                                  ? '🇧🇩 BD'
                                  : video.country === 'india'
                                  ? '🇮🇳 IN'
                                  : video.country === 'nepal'
                                  ? '🇳🇵 NP'
                                  : video.country === 'south_asia'
                                  ? '🌏 Desi'
                                  : video.country}
                              </span>
                            </div>
                          )}

                          {/* Duration Badge */}
                          {video.duration && (
                            <div className="absolute bottom-2 right-2 px-1.5 py-0.5 rounded bg-black/80 backdrop-blur-sm text-[10px] font-mono font-bold text-white z-10">
                              {video.duration}
                            </div>
                          )}

                          {/* Period Badge */}
                          {video.period && video.period !== 'all' && (
                            <div className="absolute bottom-2 left-2 px-1.5 py-0.5 rounded bg-amber-950/90 border border-amber-500/40 backdrop-blur-sm text-[9px] font-bold text-amber-300 z-10">
                              {video.period === '1day'
                                ? '⚡ ১ দিন'
                                : video.period === '7days'
                                ? '📅 ৭ দিন'
                                : video.period === '30days'
                                ? '📆 ৩০ দিন'
                                : video.period === '90days'
                                ? '🗓️ ৯০ দিন'
                                : video.period === '180days'
                                ? '🌟 ১৮০ দিন'
                                : video.period === '365days'
                                ? '🏆 ৩৬৫ দিন'
                                : video.period}
                            </div>
                          )}

                          {/* Source badge */}
                          <div className="absolute top-2 right-2 px-1.5 py-0.5 rounded bg-black/70 backdrop-blur-sm text-[9px] font-bold text-slate-300 uppercase z-10">
                            xHamster
                          </div>
                        </div>

                        {/* Title & Link */}
                        <div className="space-y-1">
                          <h4
                            className="text-xs font-bold text-slate-100 line-clamp-2 leading-snug cursor-pointer hover:text-indigo-300 transition-colors"
                            title={video.title}
                            onClick={() => handlePlayVideo(video)}
                          >
                            {video.title}
                          </h4>
                          <div className="flex items-center gap-1 text-[11px] text-slate-400 font-mono truncate">
                            <span className="truncate">{video.url}</span>
                            <a
                              href={video.url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="hover:text-indigo-400 shrink-0"
                            >
                              <ExternalLink className="w-3 h-3" />
                            </a>
                          </div>
                        </div>

                        {/* Action buttons: Play, Select, Download */}
                        <div className="pt-2 border-t border-slate-800/80 flex items-center justify-between gap-1.5 flex-wrap">
                          <button
                            type="button"
                            onClick={() => toggleSelectVideo(video.url)}
                            className="text-[11px] text-slate-400 hover:text-slate-200 cursor-pointer"
                          >
                            {isSelected ? '✓ সিলেক্টেড' : '+ সিলেক্ট'}
                          </button>

                          <div className="flex items-center gap-1.5 flex-wrap justify-end">
                            {/* Button 1: Play in App */}
                            <button
                              type="button"
                              onClick={() => handlePlayVideo(video)}
                              className="px-2 py-1.5 bg-purple-600/20 hover:bg-purple-600/30 border border-purple-500/30 text-purple-300 rounded-xl text-xs font-bold transition-all flex items-center gap-1 cursor-pointer"
                              title="ইন-অ্যাপ ভিডিও প্লেয়ারে দেখুন"
                            >
                              <Play className="w-3 h-3 fill-purple-400" />
                              <span>প্লে</span>
                            </button>

                            {/* Button 2: Direct Device Download */}
                            <button
                              type="button"
                              onClick={() => handleDownloadToDevice(video)}
                              disabled={cardDownloads[video.url]?.status === 'downloading'}
                              className={`px-2.5 py-1.5 rounded-xl text-xs font-bold transition-all flex items-center gap-1 cursor-pointer border ${
                                cardDownloads[video.url]?.status === 'completed'
                                  ? 'bg-emerald-600/30 border-emerald-500/50 text-emerald-200 shadow-sm'
                                  : 'bg-cyan-600/20 hover:bg-cyan-600/30 border-cyan-500/30 text-cyan-300'
                              }`}
                              title="ভিডিওটি সরাসরি আপনার মোবাইল বা কম্পিউটারে ডাউনলোড ও সেভ করুন"
                            >
                              {cardDownloads[video.url]?.status === 'downloading' ? (
                                <>
                                  <Loader2 className="w-3 h-3 animate-spin text-cyan-300" />
                                  <span>{cardDownloads[video.url].progress}%</span>
                                </>
                              ) : cardDownloads[video.url]?.status === 'completed' ? (
                                <>
                                  <CheckCircle2 className="w-3 h-3 text-emerald-400" />
                                  <span>✅ সেভ হয়েছে</span>
                                </>
                              ) : (
                                <>
                                  <Download className="w-3 h-3 text-cyan-400" />
                                  <span>⬇️ ডাউনলোড</span>
                                </>
                              )}
                            </button>

                            {/* Button 3: Telegram Auto-Upload */}
                            <button
                              type="button"
                              onClick={() => handleDownloadSingle(video)}
                              disabled={isDownloadingThis}
                              className="px-2 py-1.5 bg-indigo-600/20 hover:bg-indigo-600/30 border border-indigo-500/30 text-indigo-300 rounded-xl text-xs font-bold transition-all flex items-center gap-1 cursor-pointer disabled:opacity-50"
                              title="১টি ভিডিও সরাসরি ডাউনলোড ও টেলিগ্রামে আপলোড করুন"
                            >
                              {isDownloadingThis ? (
                                <Loader2 className="w-3 h-3 animate-spin text-indigo-300" />
                              ) : (
                                <Send className="w-3 h-3 text-indigo-400" />
                              )}
                              <span>১ভিডিও ১আপলোড</span>
                            </button>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              {/* UNLIMITED VIDEO PAGE ADD & PAGINATION CONTROLS */}
              {explorerResult.videos.length > 0 && (
                <div className="p-4 bg-slate-900/90 border border-slate-800 rounded-2xl flex flex-col md:flex-row items-center justify-between gap-3 shadow-xl">
                  {/* Page Status & Jump */}
                  <div className="flex items-center gap-2.5 text-xs flex-wrap">
                    <div className="flex items-center gap-1.5 bg-slate-950 px-3 py-1.5 rounded-xl border border-slate-800">
                      <span className="text-slate-400">বর্তমান পেজ:</span>
                      <span className="font-mono font-bold text-indigo-400">Page {currentPage}</span>
                      <span className="text-slate-600">|</span>
                      <span className="text-slate-300 font-mono text-[11px]">মোট লোডেড: <b>{explorerResult.videos.length}</b> টি</span>
                    </div>

                    <div className="flex items-center gap-1 text-[11px]">
                      <span className="text-slate-400">পেজ নম্বর:</span>
                      <input
                        type="number"
                        min={1}
                        value={jumpPageInput}
                        onChange={(e) => setJumpPageInput(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            const p = parseInt(jumpPageInput, 10);
                            if (p > 0) handleSearchDomainVideos(explorerUrl, p, false);
                          }
                        }}
                        className="w-14 px-2 py-1 bg-slate-950 border border-slate-800 rounded-lg text-xs font-mono text-center text-slate-200 focus:outline-none focus:border-indigo-500"
                      />
                      <button
                        type="button"
                        onClick={() => {
                          const p = parseInt(jumpPageInput, 10);
                          if (p > 0) handleSearchDomainVideos(explorerUrl, p, false);
                        }}
                        disabled={explorerLoading}
                        className="px-2.5 py-1 bg-slate-800 hover:bg-slate-700 text-slate-200 rounded-lg text-xs font-semibold cursor-pointer"
                      >
                        যান
                      </button>
                    </div>
                  </div>

                  {/* Actions: Prev, Next, and UNLIMITED ADD MORE PAGES */}
                  <div className="flex items-center gap-2 flex-wrap justify-end w-full md:w-auto">
                    <button
                      type="button"
                      onClick={() => handleSearchDomainVideos(explorerUrl, Math.max(1, currentPage - 1), false)}
                      disabled={currentPage <= 1 || explorerLoading}
                      className="px-3 py-2 bg-slate-800 hover:bg-slate-700 disabled:opacity-40 text-slate-300 rounded-xl text-xs font-bold transition-all flex items-center gap-1 cursor-pointer disabled:cursor-not-allowed"
                    >
                      <ChevronLeft className="w-4 h-4" />
                      <span>পূর্ববর্তী পেজ</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => handleSearchDomainVideos(explorerUrl, currentPage + 1, false)}
                      disabled={explorerLoading || !hasNextPage}
                      className="px-3 py-2 bg-slate-800 hover:bg-slate-700 disabled:opacity-40 text-slate-200 rounded-xl text-xs font-bold transition-all flex items-center gap-1 cursor-pointer disabled:cursor-not-allowed"
                    >
                      <span>পরবর্তী পেজ ({currentPage + 1})</span>
                      <ChevronRight className="w-4 h-4" />
                    </button>

                    {/* Unlimited Video Page Add */}
                    <button
                      type="button"
                      onClick={() => handleSearchDomainVideos(explorerUrl, currentPage + 1, true)}
                      disabled={isLoadingMore || explorerLoading || !hasNextPage}
                      className="px-4 py-2 bg-gradient-to-r from-purple-600 via-indigo-600 to-pink-600 hover:from-purple-500 hover:to-pink-500 text-white rounded-xl text-xs font-black transition-all flex items-center gap-1.5 cursor-pointer shadow-lg shadow-purple-600/25 disabled:opacity-50"
                      title="পূর্বের ভিডিওগুলো ঠিক রেখে পেজ ২, ৩, ৪... আনলিমিটেড ভিডিও যোগ করুন"
                    >
                      {isLoadingMore ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Plus className="w-3.5 h-3.5 stroke-[3]" />
                      )}
                      <span>➕ আনলিমিটেড পেজ যোগ করুন (Page {currentPage + 1})</span>
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* TAB 2: ACTIVE WATCHERS LIST */}
      {activeTab === 'watchers' && (
        <div className="space-y-4">
          <div className="flex items-center justify-between flex-wrap gap-2 pb-1">
            <h3 className="text-xs font-bold text-slate-300 uppercase tracking-wider">
              চলমান ডোমেন ওয়াচার তালিকা
            </h3>

            {watchers.length > 0 && (
              <div className="flex items-center gap-2 flex-wrap">
                <button
                  type="button"
                  onClick={handleScanAllWatchers}
                  disabled={isScanningAll}
                  className="px-3 py-1.5 rounded-xl bg-indigo-600/20 hover:bg-indigo-600/30 border border-indigo-500/40 text-indigo-300 text-xs font-bold transition-colors flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                  title="সকল সক্রিয় ডোমেইন এখনই অটো-আপডেট ও স্ক্যান করুন"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${isScanningAll ? 'animate-spin' : ''}`} />
                  <span>{isScanningAll ? 'অটো-আপডেট চলছে...' : '⚡ সব অটো-আপডেট করুন'}</span>
                </button>

                <button
                  type="button"
                  onClick={handleDeleteAllWatchers}
                  className="px-3 py-1.5 rounded-xl bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/30 text-rose-300 text-xs font-semibold transition-colors flex items-center gap-1.5 cursor-pointer"
                  title="সকল ডোমেইন ওয়াচার ডিলিট করুন"
                >
                  <Trash2 className="w-3 h-3" />
                  <span>সবগুলো ডোমেন মুছুন</span>
                </button>
              </div>
            )}
          </div>

          {isLoading ? (
            <div className="p-12 text-center bg-slate-900/60 rounded-2xl border border-slate-800 flex flex-col items-center justify-center">
              <Loader2 className="w-6 h-6 text-indigo-400 animate-spin mb-2" />
              <p className="text-xs text-slate-400">ডোমেন ওয়াচার লোড হচ্ছে...</p>
            </div>
          ) : watchers.length === 0 ? (
            <div className="p-10 text-center bg-slate-900/60 rounded-2xl border border-slate-800 space-y-3">
              <div className="w-12 h-12 rounded-2xl bg-indigo-500/10 text-indigo-400 flex items-center justify-center mx-auto">
                <Globe className="w-6 h-6" />
              </div>
              <h3 className="text-sm font-bold text-slate-200">এখনো কোনো ডোমেন ওয়াচার যুক্ত করা হয়নি</h3>
              <p className="text-xs text-slate-400 max-w-md mx-auto">
                xhamster.com বা আপনার পছন্দের ডোমেইন ওয়াচার চালু করুন। এটি ব্যাকগ্রাউন্ডে নিয়মিত স্ক্যান করে ভিডিও ডাউনলোড ও টেলিগ্রাম চ্যানেলে পোস্ট করবে।
              </p>
              <button
                type="button"
                onClick={() => setActiveTab('add')}
                className="px-4 py-2 bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold rounded-xl transition-all cursor-pointer shadow-md inline-flex items-center gap-1.5"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>+ xHamster ওয়াচার চালু করুন</span>
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-3.5">
              {watchers.map((watcher) => {
                const isActive = watcher.status === 'active';
                const isRunning = watcher.status === 'running' || triggeringId === watcher.id;
                const isXh = isXHamsterDomain(watcher.domainUrl);
                const isAuthorized = isXh || Boolean(watcher.userAuthorized);

                return (
                  <div
                    key={watcher.id}
                    className={`p-4 rounded-2xl border transition-all ${
                      isRunning
                        ? 'bg-indigo-950/40 border-indigo-500/50 shadow-lg shadow-indigo-500/10'
                        : isActive
                        ? 'bg-slate-900/80 border-slate-800 hover:border-slate-700'
                        : 'bg-slate-950/60 border-slate-800/80 opacity-70'
                    }`}
                  >
                    <div className="flex items-center justify-between flex-wrap gap-3">
                      {/* Left info */}
                      <div className="flex items-center space-x-3 min-w-0">
                        <div
                          className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
                            isRunning
                              ? 'bg-indigo-500/20 text-indigo-400 animate-pulse'
                              : isXh
                              ? 'bg-emerald-500/10 text-emerald-400'
                              : 'bg-slate-800 text-slate-400'
                          }`}
                        >
                          <Globe className="w-5 h-5" />
                        </div>

                        <div className="min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <h4 className="text-xs font-bold text-slate-100 truncate">
                              {watcher.name || watcher.domainUrl}
                            </h4>

                            {/* Pre-approved or Authorization Badge */}
                            {isXh ? (
                              <span className="text-[9px] px-2 py-0.5 rounded-full font-bold bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 flex items-center gap-1">
                                <ShieldCheck className="w-2.5 h-2.5" />
                                <span>xHamster অনুমোদিত</span>
                              </span>
                            ) : isAuthorized ? (
                              <span className="text-[9px] px-2 py-0.5 rounded-full font-bold bg-sky-500/20 text-sky-300 border border-sky-500/30 flex items-center gap-1">
                                <ShieldCheck className="w-2.5 h-2.5" />
                                <span>ব্যবহারকারী অনুমোদিত</span>
                              </span>
                            ) : (
                              <span className="text-[9px] px-2 py-0.5 rounded-full font-bold bg-amber-500/20 text-amber-300 border border-amber-500/30 flex items-center gap-1">
                                <ShieldAlert className="w-2.5 h-2.5" />
                                <span>অনুমতি প্রয়োজন (ব্লকড)</span>
                              </span>
                            )}

                            {/* Status Badge */}
                            <span
                              className={`text-[9px] px-2 py-0.5 rounded-full font-bold flex items-center gap-1 ${
                                isRunning
                                  ? 'bg-indigo-500/20 text-indigo-300 border border-indigo-500/40'
                                  : isActive
                                  ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
                                  : 'bg-slate-800 text-slate-400 border border-slate-700'
                              }`}
                            >
                              {isRunning ? (
                                <>
                                  <Loader2 className="w-2.5 h-2.5 animate-spin" />
                                  <span>স্ক্যান ও অটো-পোস্ট চলছে...</span>
                                </>
                              ) : isActive ? (
                                <>
                                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-ping"></span>
                                  <span>সক্রিয় (Active)</span>
                                </>
                              ) : (
                                <span>বিরত (Paused)</span>
                              )}
                            </span>

                            {watcher.intervalMinutes > 0 && (
                              <span className="text-[10px] text-slate-400 flex items-center gap-1 font-mono">
                                <Clock className="w-3 h-3 text-slate-500" />
                                {watcher.intervalMinutes >= 60
                                  ? `প্রতি ${watcher.intervalMinutes / 60} ঘন্টা পরপর`
                                  : `প্রতি ${watcher.intervalMinutes} মিনিট পরপর`}
                              </span>
                            )}
                          </div>

                          <div className="flex items-center gap-3 text-[11px] text-slate-400 font-mono mt-0.5 truncate">
                            <a
                              href={watcher.domainUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="hover:text-indigo-400 flex items-center gap-1 truncate"
                            >
                              <span>{watcher.domainUrl}</span>
                              <ExternalLink className="w-2.5 h-2.5 shrink-0" />
                            </a>
                          </div>
                        </div>
                      </div>

                      {/* Right action buttons */}
                      <div className="flex items-center gap-2 shrink-0 flex-wrap">
                        {/* Grant / Revoke Authorization if not xhamster */}
                        {!isXh && (
                          <button
                            type="button"
                            onClick={() => handleToggleAuthorization(watcher.id, watcher.userAuthorized)}
                            className={`px-2.5 py-1.5 rounded-xl text-xs font-semibold transition-all cursor-pointer border ${
                              watcher.userAuthorized
                                ? 'bg-sky-500/10 hover:bg-sky-500/20 border-sky-500/30 text-sky-300'
                                : 'bg-amber-500/20 hover:bg-amber-500/30 border-amber-500/40 text-amber-200 animate-pulse'
                            }`}
                            title={watcher.userAuthorized ? 'অনুমতি প্রত্যাহার করুন' : 'এই ডোমেইনটিকে আপলোডের অনুমতি দিন'}
                          >
                            {watcher.userAuthorized ? '✓ অনুমোদিত' : 'অনুমতি দিন'}
                          </button>
                        )}

                        {/* Scan Now */}
                        <button
                          type="button"
                          onClick={() => handleTriggerScanNow(watcher.id)}
                          disabled={isRunning}
                          className="px-3 py-1.5 bg-indigo-600/20 hover:bg-indigo-600/30 border border-indigo-500/40 text-indigo-300 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                          title="এখনই এই ডোমেইন স্ক্যান করুন"
                        >
                          {isRunning ? (
                            <Loader2 className="w-3 h-3 animate-spin" />
                          ) : (
                            <Play className="w-3 h-3 fill-current" />
                          )}
                          <span>এখনই স্ক্যান</span>
                        </button>

                        {/* View Discovered Videos */}
                        <button
                          type="button"
                          onClick={() => setSelectedWatcher(watcher)}
                          className="px-3 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-200 rounded-xl text-xs font-semibold transition-all flex items-center gap-1.5 cursor-pointer"
                          title="আবিষ্কৃত ভিডিও লিস্ট দেখুন"
                        >
                          <Eye className="w-3 h-3 text-sky-400" />
                          <span>ভিডিও লিস্ট ({watcher.discoveredItems?.length || 0})</span>
                        </button>

                        {/* Edit / Update Watcher */}
                        <button
                          type="button"
                          onClick={() =>
                            setEditingWatcher({
                              id: watcher.id,
                              name: watcher.name || '',
                              domainUrl: watcher.domainUrl,
                              intervalMinutes: watcher.intervalMinutes,
                              maxVideosPerScan: watcher.maxVideosPerScan || 15,
                              quality: normalizeAutoDomainQuality(watcher.quality, watcher.autoPostTelegram ? '360p' : 'best'),
                              autoDownload: watcher.autoDownload,
                              autoPostTelegram: watcher.autoPostTelegram,
                              oneVideoOneUpload: watcher.oneVideoOneUpload !== false,
                              autoMirrorUpdate: watcher.autoMirrorUpdate !== false,
                              userAuthorized: Boolean(watcher.userAuthorized),
                              scanNow: false,
                            })
                          }
                          className="px-2.5 py-1.5 bg-cyan-500/10 hover:bg-cyan-500/20 border border-cyan-500/30 text-cyan-300 rounded-xl text-xs font-semibold transition-colors flex items-center gap-1 cursor-pointer"
                          title="ডোমেইন, সময় বা অটো-আপডেট সেটিংস পরিবর্তন করুন"
                        >
                          <Sliders className="w-3 h-3" />
                          <span>আপডেট</span>
                        </button>

                        {/* Pause / Resume */}
                        <button
                          type="button"
                          onClick={() => handleToggleWatcher(watcher.id)}
                          className={`p-1.5 rounded-xl border transition-colors cursor-pointer ${
                            isActive
                              ? 'bg-amber-500/10 hover:bg-amber-500/20 border-amber-500/30 text-amber-300'
                              : 'bg-emerald-500/10 hover:bg-emerald-500/20 border-emerald-500/30 text-emerald-300'
                          }`}
                          title={isActive ? 'পজ করুন' : 'পুনরায় চালু করুন'}
                        >
                          {isActive ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                        </button>

                        {/* Delete Watcher */}
                        <button
                          type="button"
                          onClick={() => handleDeleteWatcher(watcher.id)}
                          className="p-1.5 bg-slate-800/80 hover:bg-rose-500/20 hover:text-rose-400 text-slate-400 rounded-xl transition-colors cursor-pointer"
                          title="ডোমেনটি মুছে ফেলুন (Delete)"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>

                    {/* Footer counters */}
                    <div className="mt-3 pt-2.5 border-t border-slate-800/80 flex items-center justify-between text-[11px] text-slate-400 flex-wrap gap-2">
                      <div className="flex items-center gap-3 flex-wrap">
                        <span>🎯 প্রাপ্ত ভিডিও: <b className="text-slate-200 font-mono tabular-nums">{watcher.totalDiscovered || 0}</b></span>
                        <span>⬇️ ডাউনলোডেড: <b className="text-slate-200 font-mono tabular-nums">{watcher.totalDownloaded || 0}</b></span>
                        <span>📢 টেলিগ্রাম অটো-পোস্ট: <b className="text-emerald-400 font-mono">{watcher.autoPostTelegram ? 'ON' : 'OFF'}</b></span>
                        <span>🎬 কোয়ালিটি: <b className="text-cyan-300 font-mono tabular-nums">{normalizeAutoDomainQuality(watcher.quality, watcher.autoPostTelegram ? '360p' : 'best')} MP4</b></span>
                        <span>🔄 অটো মিরর: <b className="text-cyan-400 font-mono">{watcher.autoMirrorUpdate !== false ? 'ON' : 'OFF'}</b></span>
                        {watcher.resolvedMirror && (
                          <span className="text-[10px] px-1.5 py-0.5 rounded bg-cyan-950/70 border border-cyan-500/30 text-cyan-300 font-mono">
                            Mirror: {watcher.resolvedMirror}
                          </span>
                        )}
                      </div>

                      <div className="text-[10px] text-slate-500 font-mono flex items-center gap-2">
                        <span>{watcher.lastScanAt ? `সর্বশেষ: ${new Date(watcher.lastScanAt).toLocaleTimeString()}` : 'কোনো স্ক্যান হয়নি'}</span>
                        {watcher.status === 'active' && watcher.nextScanAt && (
                          <span className="text-indigo-400">• পরবর্তী: {new Date(watcher.nextScanAt).toLocaleTimeString()}</span>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* TAB 3: ADD NEW DOMAIN WATCHER */}
      {activeTab === 'add' && (
        <div className="p-5 bg-slate-900/90 border border-slate-800 rounded-2xl shadow-xl space-y-5 animate-in fade-in duration-200">
          <div className="flex items-center justify-between pb-3 border-b border-slate-800">
            <div>
              <h2 className="text-sm font-bold text-slate-100 flex items-center gap-2">
                <Globe className="w-4 h-4 text-indigo-400" />
                <span>নতুন ওয়েবসাইট ডোমেন ওয়াচার সেটআপ করুন</span>
              </h2>
              <p className="text-xs text-slate-400 mt-0.5">
                xHamster বা অনুমোদিত ওয়েবসাইটের নিয়মিত অটো-স্ক্যান ও অটো-পোস্টার চালু করুন
              </p>
            </div>
          </div>

          <form onSubmit={handleAddWatcher} className="space-y-4">
            {/* Domain URL Input */}
            <div>
              <label className="block text-xs font-semibold text-slate-200 mb-1.5">
                ওয়েবসাইট লিঙ্ক বা ডোমেইন URL (Website Domain or Page URL): <span className="text-rose-400">*</span>
              </label>
              <input
                type="text"
                value={domainInput}
                onChange={(e) => {
                  setDomainInput(e.target.value);
                  if (isXHamsterDomain(e.target.value)) {
                    setNameInput('xHamster Video Watcher');
                  }
                }}
                placeholder="e.g. https://xhamster.com/videos অথবা https://xhamster.com/video"
                className="w-full px-4 py-2.5 bg-slate-950 border border-slate-800 rounded-xl text-xs font-mono text-slate-100 placeholder-slate-500 focus:outline-none focus:border-indigo-500 shadow-inner"
                required
              />

              {/* Status indicator on input */}
              {isXHamsterDomain(domainInput) ? (
                <p className="text-[11px] text-emerald-400 mt-1 flex items-center gap-1 font-semibold">
                  <ShieldCheck className="w-3.5 h-3.5" />
                  <span>✓ xHamster.com অনুমোদিত ডোমেইন শনাক্ত হয়েছে। স্বয়ংক্রিয় ডাউনলোড ও টেলিগ্রাম পোস্ট সচল থাকবে।</span>
                </p>
              ) : (
                <p className="text-[11px] text-amber-400 mt-1 flex items-center gap-1">
                  <ShieldAlert className="w-3.5 h-3.5" />
                  <span>⚠️ এটি xHamster ডোমেইন নয়। অনুমতি ছাড়া অন্য ডোমেইনের ভিডিও স্বয়ংক্রিয়ভাবে ডাউনলোড বা আপলোড হবে না।</span>
                </p>
              )}
            </div>

            {/* If not xhamster, explicit permission checkbox */}
            {!isXHamsterDomain(domainInput) && (
              <div className="p-3 rounded-xl bg-amber-950/20 border border-amber-500/30">
                <label className="flex items-start space-x-2.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={userAuthorized}
                    onChange={(e) => setUserAuthorized(e.target.checked)}
                    className="w-4 h-4 mt-0.5 rounded border-slate-700 text-indigo-600 focus:ring-indigo-500 bg-slate-950"
                  />
                  <span className="text-xs font-bold text-amber-200">
                    আমি এই ডোমেইনের ভিডিও স্বয়ংক্রিয়ভাবে ডাউনলোড ও টেলিগ্রাম চ্যানেলে পোস্টের স্পষ্ট অনুমতি প্রদান করছি (Grant Explicit Authorization)
                  </span>
                </label>
              </div>
            )}

            {/* Watcher Name & Frequency */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-semibold text-slate-200 mb-1.5">
                  ওয়াচারের নাম (Watcher Label - Optional):
                </label>
                <input
                  type="text"
                  value={nameInput}
                  onChange={(e) => setNameInput(e.target.value)}
                  placeholder="e.g. xHamster Daily Feed"
                  className="w-full px-3.5 py-2 bg-slate-950 border border-slate-800 rounded-xl text-xs text-slate-200 placeholder-slate-500 focus:outline-none focus:border-indigo-500"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-200 mb-1.5">
                  স্ক্যানের সময় ব্যবধান (Scan Frequency):
                </label>
                <select
                  value={intervalMinutes}
                  onChange={(e) => setIntervalMinutes(Number(e.target.value))}
                  className="w-full px-3.5 py-2 bg-slate-950 border border-slate-800 rounded-xl text-xs text-slate-200 focus:outline-none focus:border-indigo-500"
                >
                  <option value={15}>প্রতি ১৫ মিনিট পরপর (Every 15 min)</option>
                  <option value={30}>প্রতি ৩০ মিনিট পরপর (Every 30 min)</option>
                  <option value={60}>প্রতি ১ ঘন্টা পরপর (Every 1 hour - Recommended)</option>
                  <option value={180}>প্রতি ৩ ঘন্টা পরপর (Every 3 hours)</option>
                  <option value={360}>প্রতি ৬ ঘন্টা পরপর (Every 6 hours)</option>
                  <option value={1440}>প্রতি ২৪ ঘন্টা / ১ দিন পরপর (Daily)</option>
                  <option value={0}>শুধুমাত্র ম্যানুয়াল (Manual scan only)</option>
                </select>
              </div>
            </div>

            {/* Max Videos, Quality & Options */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-1">
              <div>
                <label className="block text-xs font-semibold text-slate-200 mb-1.5">
                  প্রতিবার সর্বোচ্চ কয়টি নতুন ভিডিও খুঁজবে (Max Videos Per Scan):
                </label>
                <select
                  value={maxVideosPerScan}
                  onChange={(e) => setMaxVideosPerScan(Number(e.target.value))}
                  className="w-full px-3.5 py-2 bg-slate-950 border border-slate-800 rounded-xl text-xs text-slate-200 focus:outline-none focus:border-indigo-500"
                >
                  <option value={5}>সর্বোচ্চ ৫টি ভিডিও</option>
                  <option value={15}>সর্বোচ্চ ১৫টি ভিডিও (Recommended)</option>
                  <option value={30}>সর্বোচ্চ ৩০টি ভিডিও</option>
                  <option value={50}>সর্বোচ্চ ৫০টি ভিডিও</option>
                </select>
              </div>

              <div>
                <label htmlFor="watcher-add-quality" className="block text-xs font-semibold text-slate-200 mb-1.5">
                  টেলিগ্রাম অটো-আপলোড কোয়ালিটি (Upload Quality):
                </label>
                <select
                  id="watcher-add-quality"
                  value={watcherQuality}
                  onChange={(e) => setWatcherQuality(normalizeAutoDomainQuality(e.target.value))}
                  className="w-full px-3.5 py-2 bg-slate-950 border border-emerald-500/40 rounded-xl text-xs font-semibold text-emerald-300 focus:outline-none focus:border-emerald-400"
                >
                  {AUTO_DOMAIN_QUALITY_OPTIONS.map((q) => (
                    <option key={q.value} value={q.value} className="bg-slate-950 text-slate-100">
                      {q.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="space-y-2 pt-1">
                <label className="flex items-center space-x-2.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={autoDownload}
                    onChange={(e) => setAutoDownload(e.target.checked)}
                    className="w-4 h-4 rounded border-slate-700 text-indigo-600 focus:ring-indigo-500 bg-slate-950"
                  />
                  <span className="text-xs font-semibold text-slate-200">
                    ✓ নতুন ভিডিও পেলে স্বয়ংক্রিয় ডাউনলোড (Auto-Download)
                  </span>
                </label>

                <label className="flex items-center space-x-2.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={autoPostTelegram}
                    onChange={(e) => setAutoPostTelegram(e.target.checked)}
                    className="w-4 h-4 rounded border-slate-700 text-indigo-600 focus:ring-indigo-500 bg-slate-950"
                  />
                  <span className="text-xs font-semibold text-slate-200">
                    ✓ ডাউনলোড শেষ হলে টেলিগ্রাম চ্যানেলে অটো-পোস্ট (Auto-Post)
                  </span>
                </label>

                <label className="flex items-center space-x-2.5 cursor-pointer bg-slate-950/60 p-2 rounded-xl border border-slate-800">
                  <input
                    type="checkbox"
                    checked={oneVideoOneUpload}
                    onChange={(e) => setOneVideoOneUpload(e.target.checked)}
                    className="w-4 h-4 rounded border-slate-700 text-emerald-500 focus:ring-emerald-500 bg-slate-950"
                  />
                  <span className="text-xs font-bold text-emerald-300 flex items-center gap-1.5">
                    <Zap className="w-3.5 h-3.5 text-emerald-400" />
                    ⚡ ১ ভিডিও ১ আপলোড পাইপলাইন (1 Video 1 Upload - একটি ডাউনলোড শেষ হলে সাথে সাথে আপলোড, এরপর পরেরটি)
                  </span>
                </label>

                <label className="flex items-center space-x-2.5 cursor-pointer bg-slate-950/60 p-2 rounded-xl border border-slate-800">
                  <input
                    type="checkbox"
                    checked={autoMirrorUpdate}
                    onChange={(e) => setAutoMirrorUpdate(e.target.checked)}
                    className="w-4 h-4 rounded border-slate-700 text-cyan-500 focus:ring-cyan-500 bg-slate-950"
                  />
                  <span className="text-xs font-semibold text-cyan-300">
                    🔄 ডোমেইন ব্লক হলে অটো মিরর আপডেট (Auto Domain Mirror Update)
                  </span>
                </label>

                <label className="flex items-center space-x-2.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={scanImmediately}
                    onChange={(e) => setScanImmediately(e.target.checked)}
                    className="w-4 h-4 rounded border-slate-700 text-indigo-600 focus:ring-indigo-500 bg-slate-950"
                  />
                  <span className="text-xs text-slate-300">
                    সেভ করার সাথে সাথে প্রথম স্ক্যান শুরু করুন (Scan Now)
                  </span>
                </label>
              </div>

            {/* Submit Button */}
            <div className="flex items-center justify-end gap-3 pt-3 border-t border-slate-800">
              <button
                type="button"
                onClick={() => setActiveTab('watchers')}
                className="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded-xl text-xs font-semibold cursor-pointer"
              >
                বাতিল
              </button>
              <button
                type="submit"
                disabled={isSubmitting || !domainInput.trim()}
                className="px-5 py-2.5 bg-gradient-to-r from-indigo-600 to-purple-600 hover:from-indigo-500 hover:to-purple-500 disabled:opacity-40 text-white rounded-xl text-xs font-bold transition-all flex items-center gap-2 cursor-pointer shadow-lg shadow-indigo-600/20"
              >
                {isSubmitting ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Zap className="w-4 h-4" />
                )}
                <span>ডোমেন ওয়াচার চালু করুন</span>
              </button>
            </div>
          </form>
        </div>
      )}

      {/* TAB 4: CONNECT CUSTOM DOMAIN ("কি ভাবে নিজের ডোমেইন এড করবো") */}
      {activeTab === 'custom_domain' && (
        <div className="space-y-5 animate-in fade-in duration-200">
          {/* Header Card */}
          <div className="p-5 bg-slate-900/90 border border-slate-800 rounded-2xl shadow-xl space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-slate-800">
              <div className="flex items-center space-x-3">
                <div className="w-10 h-10 rounded-xl bg-cyan-500/15 border border-cyan-500/30 flex items-center justify-center text-cyan-400 shrink-0">
                  <Server className="w-5 h-5" />
                </div>
                <div>
                  <h2 className="text-sm sm:text-base font-bold text-slate-100 flex items-center gap-2">
                    <span>নিজের পার্সোনাল ডোমেইন সংযুক্ত করুন (Custom Domain Setup)</span>
                    <span className="text-[10px] px-2 py-0.5 rounded-full bg-cyan-500/20 text-cyan-300 border border-cyan-500/30 font-bold">
                      Free SSL Included
                    </span>
                  </h2>
                  <p className="text-xs text-slate-400 mt-0.5">
                    আপনার কেনা নিজস্ব ডোমেইন (যেমন: <b className="text-slate-200">app.yourdomain.com</b> অথবা <b className="text-slate-200">video.yourdomain.com</b>) দিয়ে সরাসরি এই FluxLoad অ্যাপটি লাইভ চালান।
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2 self-start sm:self-auto">
                <span className="text-xs font-mono px-3 py-1.5 rounded-xl bg-slate-950 border border-slate-800 text-slate-300 flex items-center gap-1.5">
                  <Lock className="w-3.5 h-3.5 text-emerald-400" />
                  <span>HTTPS / SSL অটোমেটিক</span>
                </span>
              </div>
            </div>

            {/* Interactive Domain Input & Record Generator */}
            <div className="space-y-4 pt-1">
              <div>
                <label className="block text-xs font-semibold text-slate-200 mb-1.5">
                  ১. আপনার ডোমেইন বা সাব-ডোমেইনের নাম লিখুন:
                </label>
                <div className="flex items-center gap-2 flex-wrap sm:flex-nowrap">
                  <div className="relative flex-1 min-w-[260px]">
                    <input
                      type="text"
                      value={customDomainInput}
                      onChange={(e) => setCustomDomainInput(e.target.value)}
                      placeholder="e.g. app.yourdomain.com অথবা video.yourdomain.com"
                      className="w-full px-4 py-2.5 bg-slate-950 border border-slate-800 rounded-xl text-xs font-mono text-cyan-300 placeholder-slate-500 focus:outline-none focus:border-cyan-500 shadow-inner"
                      onKeyDown={(e) => e.key === 'Enter' && handleCheckDomainDns(false)}
                    />
                  </div>

                  <button
                    type="button"
                    onClick={() => handleCheckDomainDns(false)}
                    disabled={isCheckingDns || !customDomainInput.trim()}
                    className="px-4 py-2.5 bg-gradient-to-r from-cyan-600 to-blue-600 hover:from-cyan-500 hover:to-blue-500 disabled:opacity-40 text-white rounded-xl text-xs font-bold transition-all flex items-center gap-2 cursor-pointer shadow-lg shadow-cyan-600/20 shrink-0"
                  >
                    {isCheckingDns ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <Activity className="w-4 h-4" />
                    )}
                    <span>🔍 DNS স্ট্যাটাস চেক করুন (Verify)</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setAutoDnsWatch((prev) => !prev)}
                    className={`px-3.5 py-2.5 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 cursor-pointer border shrink-0 ${
                      autoDnsWatch
                        ? 'bg-emerald-500/20 border-emerald-500/50 text-emerald-300 animate-pulse'
                        : 'bg-slate-800 hover:bg-slate-700 border-slate-700 text-slate-300'
                    }`}
                    title="প্রতি ১৫ সেকেন্ড পরপর স্বয়ংক্রিয়ভাবে ডোমেইন DNS আপডেট চেক করবে"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${autoDnsWatch ? 'animate-spin' : ''}`} />
                    <span>{autoDnsWatch ? 'অটো চেক চালু (15s)' : '🔄 অটো DNS ওয়াচ'}</span>
                  </button>
                </div>
                <p className="text-[11px] text-slate-400 mt-1.5">
                  টিপস: সাব-ডোমেইন (যেমন: <b className="text-slate-300">video.yourdomain.com</b> বা <b className="text-slate-300">app.yourdomain.com</b>) ব্যবহার করা সবচেয়ে সহজ ও নির্ভরযোগ্য। সার্ভার হোস্ট স্বয়ংক্রিয়ভাবে আপডেট থাকে।
                </p>
              </div>

              {/* DNS Verification Result Banner */}
              {dnsResult && (
                <div
                  className={`p-4 rounded-xl border flex items-start gap-3 text-xs animate-in fade-in duration-200 ${
                    dnsResult.isPointingToTarget
                      ? 'bg-emerald-950/40 border-emerald-500/40 text-emerald-200'
                      : dnsResult.isConfigured
                      ? 'bg-amber-950/40 border-amber-500/40 text-amber-200'
                      : 'bg-slate-950/80 border-slate-800 text-slate-300'
                  }`}
                >
                  {dnsResult.isPointingToTarget ? (
                    <CheckCircle2 className="w-5 h-5 text-emerald-400 shrink-0 mt-0.5" />
                  ) : dnsResult.isConfigured ? (
                    <Clock className="w-5 h-5 text-amber-400 shrink-0 mt-0.5 animate-pulse" />
                  ) : (
                    <AlertCircle className="w-5 h-5 text-sky-400 shrink-0 mt-0.5" />
                  )}

                  <div className="space-y-1 flex-1">
                    <div className="font-bold text-sm">
                      {dnsResult.isPointingToTarget
                        ? '✓ ডোমেইন সফলভাবে কানেক্ট হয়েছে!'
                        : dnsResult.isConfigured
                        ? '⏳ DNS রেকর্ড পাওয়া গেছে (প্রপাগেশন চলছে)'
                        : 'DNS রেকর্ড পাওয়া যায়নি'}
                    </div>
                    <div className="leading-relaxed">{dnsResult.message}</div>
                    {dnsResult.ipAddresses && dnsResult.ipAddresses.length > 0 && (
                      <div className="text-[11px] font-mono text-slate-400 pt-1">
                        আইপি অ্যাড্রেস: {dnsResult.ipAddresses.join(', ')}
                      </div>
                    )}
                    {dnsResult.cnames && dnsResult.cnames.length > 0 && (
                      <div className="text-[11px] font-mono text-slate-400">
                        CNAME রেকর্ড: {dnsResult.cnames.join(', ')}
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* Auto-Generated DNS Table to Copy */}
              <div className="p-4 bg-slate-950 rounded-xl border border-slate-800 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-slate-200 flex items-center gap-1.5">
                    <Zap className="w-3.5 h-3.5 text-amber-400" />
                    <span>২. আপনার ডোমেইন কন্ট্রোল প্যানেলে নিচের রেকর্ডটি বসান (DNS Record):</span>
                  </span>
                  <span className="text-[10px] text-slate-400 font-mono">1-Click Copy Ready</span>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                  {/* Record Type */}
                  <div className="p-3 bg-slate-900/80 rounded-xl border border-slate-800 flex items-center justify-between">
                    <div>
                      <div className="text-[10px] uppercase font-bold text-slate-400">রেকর্ড টাইপ (Type)</div>
                      <div className="text-sm font-black text-cyan-300 font-mono mt-0.5">CNAME</div>
                    </div>
                    <span className="text-[10px] px-2 py-0.5 rounded bg-cyan-950 text-cyan-300 border border-cyan-500/30 font-semibold">
                      Required
                    </span>
                  </div>

                  {/* Name / Host */}
                  <div className="p-3 bg-slate-900/80 rounded-xl border border-slate-800 flex items-center justify-between">
                    <div className="min-w-0 pr-2">
                      <div className="text-[10px] uppercase font-bold text-slate-400">নাম / হোস্ট (Name / Host)</div>
                      <div className="text-sm font-black text-white font-mono mt-0.5 truncate">
                        {customDomainInput.includes('.') ? customDomainInput.split('.')[0] : 'video'}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleCopyText(customDomainInput.includes('.') ? customDomainInput.split('.')[0] : 'video', 'host')}
                      className="px-2.5 py-1 bg-slate-800 hover:bg-slate-700 text-slate-200 rounded-lg text-xs font-semibold flex items-center gap-1 cursor-pointer transition-colors shrink-0"
                    >
                      {copiedField === 'host' ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5 text-slate-400" />}
                      <span>{copiedField === 'host' ? 'কপি হয়েছে' : 'কপি'}</span>
                    </button>
                  </div>

                  {/* Target / Value */}
                  <div className="p-3 bg-slate-900/80 rounded-xl border border-slate-800 flex items-center justify-between">
                    <div className="min-w-0 pr-2">
                      <div className="text-[10px] uppercase font-bold text-slate-400">টার্গেট / ভ্যালু (Auto-Updated Target)</div>
                      <div className="text-xs font-mono text-slate-200 mt-1 truncate" title={liveTargetHost}>
                        {liveTargetHost || 'Detecting...'}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleCopyText(liveTargetHost, 'target')}
                      className="px-2.5 py-1 bg-cyan-600/20 hover:bg-cyan-600/30 border border-cyan-500/30 text-cyan-300 rounded-lg text-xs font-semibold flex items-center gap-1 cursor-pointer transition-colors shrink-0"
                    >
                      {copiedField === 'target' ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                      <span>{copiedField === 'target' ? 'কপি হয়েছে' : 'কপি ভ্যালু'}</span>
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* 3 Step-by-Step Provider Guides */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {/* Guide 1: Cloudflare (Recommended) */}
            <div className="p-4 bg-slate-900/80 border border-orange-500/30 rounded-2xl shadow-lg space-y-3">
              <div className="flex items-center gap-2 text-orange-400 font-bold text-xs pb-2 border-b border-slate-800">
                <span className="w-2 h-2 rounded-full bg-orange-400"></span>
                <span>পদ্ধতি ১: Cloudflare (সবচেয়ে সহজ - ফ্রি SSL)</span>
              </div>
              <ol className="text-xs text-slate-300 space-y-2 list-decimal list-inside leading-relaxed">
                <li>Cloudflare Dashboard-এ গিয়ে আপনার ডোমেইনে প্রবেশ করুন।</li>
                <li>বামের মেন্যু থেকে <b>DNS &gt; Records</b>-এ ক্লিক করুন।</li>
                <li><b>Add record</b> চাপুন:
                  <ul className="list-disc list-inside pl-3 pt-1 text-[11px] text-slate-400 font-mono space-y-0.5">
                    <li>Type: <b>CNAME</b></li>
                    <li>Name: <b>video</b> (বা <b>app</b>)</li>
                    <li className="break-all">Target: <b>{liveTargetHost}</b></li>
                    <li>Proxy: <b>Proxied (Orange Cloud)</b></li>
                  </ul>
                </li>
                <li><b>Save</b> করুন। Cloudflare নিজে থেকেই ফ্রি SSL সার্টিফিকেট সক্রিয় করে দেবে।</li>
              </ol>
            </div>

            {/* Guide 2: Namecheap / GoDaddy / Hostinger */}
            <div className="p-4 bg-slate-900/80 border border-blue-500/30 rounded-2xl shadow-lg space-y-3">
              <div className="flex items-center gap-2 text-blue-400 font-bold text-xs pb-2 border-b border-slate-800">
                <span className="w-2 h-2 rounded-full bg-blue-400"></span>
                <span>পদ্ধতি ২: Namecheap / GoDaddy / Hostinger</span>
              </div>
              <ol className="text-xs text-slate-300 space-y-2 list-decimal list-inside leading-relaxed">
                <li>যেখান থেকে ডোমেন কিনেছেন সেখানে লগইন করুন।</li>
                <li><b>DNS Management / Advanced DNS</b> সেকশনে যান।</li>
                <li><b>Add New Record</b> ক্লিক করুন:
                  <ul className="list-disc list-inside pl-3 pt-1 text-[11px] text-slate-400 font-mono space-y-0.5">
                    <li>Type: <b>CNAME Record</b></li>
                    <li>Host: <b>video</b> (বা আপনার পছন্দের নাম)</li>
                    <li className="break-all">Value: <b>{liveTargetHost}</b></li>
                    <li>TTL: <b>Automatic</b></li>
                  </ul>
                </li>
                <li>Save করুন। ৫ থেকে ৩০ মিনিটের মধ্যে বিশ্বব্যাপী কার্যকর হয়ে যাবে।</li>
              </ol>
            </div>

            {/* Guide 3: Firebase Hosting Custom Domain */}
            <div className="p-4 bg-slate-900/80 border border-amber-500/30 rounded-2xl shadow-lg space-y-3">
              <div className="flex items-center gap-2 text-amber-400 font-bold text-xs pb-2 border-b border-slate-800">
                <span className="w-2 h-2 rounded-full bg-amber-400"></span>
                <span>পদ্ধতি ৩: Firebase Console Custom Domain</span>
              </div>
              <ol className="text-xs text-slate-300 space-y-2 list-decimal list-inside leading-relaxed">
                <li><a href="https://console.firebase.google.com/project/titanium-emitter-4xctm/hosting" target="_blank" rel="noopener noreferrer" className="text-amber-300 underline font-semibold">Firebase Console Hosting</a>-এ যান।</li>
                <li><b>"Add custom domain"</b> বাটনে ক্লিক করুন।</li>
                <li>আপনার ডোমেইনের নাম লিখুন (যেমন: <b>video.yourdomain.com</b>)।</li>
                <li>Google আপনাকে একটি ভেরিফিকেশন A রেকর্ড বা CNAME রেকর্ড দেখাবে, সেটি ডোমেন প্যানেলে যুক্ত করুন।</li>
                <li>Google Managed SSL সহ সরাসরি লাইভ হয়ে যাবে।</li>
              </ol>
            </div>
          </div>

          {/* CRITICAL EXPLANATION: Why Downloads Fail on Hosted Domains & Permanent Solutions */}
          <div className="p-5 bg-gradient-to-br from-amber-950/30 via-slate-900/90 to-slate-950 border border-amber-500/40 rounded-2xl shadow-xl space-y-4">
            <div className="flex items-center gap-3 pb-3 border-b border-slate-800">
              <div className="w-9 h-9 rounded-xl bg-amber-500/20 border border-amber-500/40 flex items-center justify-center text-amber-400 shrink-0">
                <HelpCircle className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-sm font-bold text-amber-300 flex items-center gap-2">
                  <span>কেন হোস্ট করার পর সেখান থেকে ডাউনলোড কাজ করে না, আর এখান থেকেই কাজ করে?</span>
                  <span className="text-[10px] px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 font-bold">
                    ফিক্স করা হয়েছে ✓
                  </span>
                </h3>
                <p className="text-xs text-slate-400 mt-0.5">
                  নিচে ৩টি মূল কারণ এবং এর স্থায়ী সমাধান দেওয়া হলো:
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
              {/* Reason 1: Static Hosting without Node/FFmpeg */}
              <div className="p-3.5 bg-slate-950/70 rounded-xl border border-slate-800 space-y-2">
                <div className="font-bold text-slate-200 flex items-center gap-1.5 text-rose-300">
                  <span>⚠️ ১. Vercel বা স্ট্যাটিক হোস্টিং</span>
                </div>
                <p className="text-slate-400 leading-relaxed text-[11px]">
                  আপনি যদি শুধু <b className="text-slate-300">dist/</b> ফোল্ডার বা গিটহাব দিয়ে Vercel/Netlify/Firebase-এ হোস্ট করেন, সেখানে Node.js ও FFmpeg ব্যাকএন্ড সার্ভার চলে না। ফলে <code className="text-cyan-300 font-mono">/api/download</code> কল করলে 404 পেত।
                </p>
                <div className="p-2 rounded-lg bg-emerald-950/40 border border-emerald-500/30 text-[11px] text-emerald-300">
                  <b>✓ স্থায়ী সমাধান:</b> আমরা পুরো অ্যাপে <b>Universal Fetch Bridge</b> চালু করেছি। এখন আপনার হোস্টেড সাইট সরাসরি আমাদের ক্লাউড ব্যাকএন্ডের সাথে যুক্ত হয়ে নির্বিঘ্নে ডাউনলোড সম্পন্ন করবে!
                </div>
              </div>

              {/* Reason 2: Cloudflare Host Header Mismatch */}
              <div className="p-3.5 bg-slate-950/70 rounded-xl border border-slate-800 space-y-2">
                <div className="font-bold text-slate-200 flex items-center gap-1.5 text-amber-300">
                  <span>☁️ ২. Cloudflare Host Header ড্রপ</span>
                </div>
                <p className="text-slate-400 leading-relaxed text-[11px]">
                  Cloudflare-এ CNAME সেট করার পর যদি প্রক্সি (Orange Cloud) অন থাকে, Cloudflare বাই-ডিফল্ট আপনার কাস্টম ডোমেইনটিকে Host Header হিসেবে পাঠায়, যা Cloud Run চিনে না পেরে রিকোয়েস্ট আটকে দেয়।
                </p>
                <div className="p-2 rounded-lg bg-amber-950/40 border border-amber-500/30 text-[11px] text-amber-300">
                  <b>✓ দ্রুত সমাধান:</b> Cloudflare DNS-এ প্রক্সিটি বন্ধ করে <b className="text-white">DNS-Only (Grey Cloud)</b> রাখুন, অথবা Cloudflare Rules-এ Host Header Override চালু করুন।
                </div>
              </div>

              {/* Reason 3: Direct Download vs Blob RAM */}
              <div className="p-3.5 bg-slate-950/70 rounded-xl border border-slate-800 space-y-2">
                <div className="font-bold text-slate-200 flex items-center gap-1.5 text-cyan-300">
                  <span>📥 ৩. ব্রাউজার মেমরি ও CORS</span>
                </div>
                <p className="text-slate-400 leading-relaxed text-[11px]">
                  বড় ভিডিওর ক্ষেত্রে ইন-মেমোরি ব্লব বা কুকি চেকের কারণে অনেক ব্রাউজার ডাউনলোড আটকাতো। এখন আমরা ফুল-স্ট্যাক ডায়নামিক CORS হেডার চালু করেছি।
                </p>
                <div className="p-2 rounded-lg bg-cyan-950/40 border border-cyan-500/30 text-[11px] text-cyan-300">
                  <b>✓ সরাসরি বাটন:</b> প্রতিটি ভিডিও কার্ডে <b className="text-white">"Direct Save / সরাসরি ডাউনলোড"</b> বাটন যুক্ত করা হয়েছে, যা ব্রাউজারের নিজস্ব ইঞ্জিন দিয়ে ১০০% নিশ্চিত ডাউনলোড করে দেয়।
                </div>
              </div>
            </div>

            {/* Live Backend Connection Tester */}
            <div className="pt-3 border-t border-slate-800 flex flex-col sm:flex-row items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <div className={`w-2.5 h-2.5 rounded-full ${backendHealthStatus?.ok ? 'bg-emerald-400 animate-pulse' : 'bg-cyan-400'}`}></div>
                <span className="text-xs text-slate-300">
                  বর্তমান ব্যাকএন্ড API:{' '}
                  <b className="font-mono text-cyan-300 text-[11px]">
                    {getApiBaseUrl() || window.location.origin}
                  </b>
                </span>
                {backendHealthStatus && (
                  <span className={`text-[10px] px-2 py-0.5 rounded font-mono ${backendHealthStatus.ok ? 'bg-emerald-950 text-emerald-300 border border-emerald-500/30' : 'bg-rose-950 text-rose-300 border border-rose-500/30'}`}>
                    {backendHealthStatus.message}
                  </span>
                )}
              </div>

              <div className="flex items-center gap-2 w-full sm:w-auto">
                <button
                  type="button"
                  onClick={() => handleTestBackend()}
                  disabled={isTestingBackend}
                  className="px-3 py-1.5 bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 hover:text-white rounded-xl text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer shadow-sm shrink-0"
                >
                  {isTestingBackend ? <Loader2 className="w-3.5 h-3.5 animate-spin text-cyan-400" /> : <Activity className="w-3.5 h-3.5 text-emerald-400" />}
                  <span>⚡ টেস্ট API কানেকশন</span>
                </button>

                {getCustomBackendUrl() && (
                  <button
                    type="button"
                    onClick={() => handleSaveCustomBackend('')}
                    className="px-2.5 py-1.5 bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/30 text-rose-300 rounded-xl text-xs font-semibold cursor-pointer transition-colors"
                  >
                    স্বয়ংক্রিয়তে রিসেট
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* EDIT / UPDATE WATCHER MODAL */}
      {editingWatcher && (
        <div className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-4">
          <form
            onSubmit={handleUpdateWatcher}
            className="bg-slate-900 border border-slate-800 rounded-2xl max-w-lg w-full p-5 space-y-4 shadow-2xl animate-in zoom-in-95 duration-200"
          >
            <div className="flex items-center justify-between pb-3 border-b border-slate-800">
              <h3 className="text-sm font-bold text-slate-100 flex items-center gap-2">
                <Sliders className="w-4 h-4 text-cyan-400" />
                <span>ডোমেইন ওয়াচার আপডেট করুন (Auto Domain Update)</span>
              </h3>
              <button
                type="button"
                onClick={() => setEditingWatcher(null)}
                className="p-1 text-slate-400 hover:text-white rounded-lg hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3 text-xs">
              <div>
                <label className="block font-semibold text-slate-300 mb-1">ডোমেইন বা ওয়েবসাইট URL</label>
                <input
                  type="text"
                  value={editingWatcher.domainUrl}
                  onChange={(e) => setEditingWatcher({ ...editingWatcher, domainUrl: e.target.value })}
                  className="w-full px-3.5 py-2 bg-slate-950 border border-slate-800 rounded-xl font-mono text-slate-100 focus:outline-none focus:border-cyan-500"
                  required
                />
              </div>

              <div>
                <label className="block font-semibold text-slate-300 mb-1">ওয়াচারের নাম</label>
                <input
                  type="text"
                  value={editingWatcher.name}
                  onChange={(e) => setEditingWatcher({ ...editingWatcher, name: e.target.value })}
                  className="w-full px-3.5 py-2 bg-slate-950 border border-slate-800 rounded-xl text-slate-100 focus:outline-none focus:border-cyan-500"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block font-semibold text-slate-300 mb-1">অটো-স্ক্যান সময়</label>
                  <select
                    value={editingWatcher.intervalMinutes}
                    onChange={(e) => setEditingWatcher({ ...editingWatcher, intervalMinutes: Number(e.target.value) })}
                    className="w-full px-3 py-2 bg-slate-950 border border-slate-800 rounded-xl text-slate-200 focus:outline-none focus:border-cyan-500"
                  >
                    <option value={15}>প্রতি ১৫ মিনিট</option>
                    <option value={30}>প্রতি ৩০ মিনিট</option>
                    <option value={60}>প্রতি ১ ঘন্টা</option>
                    <option value={180}>প্রতি ৩ ঘন্টা</option>
                    <option value={360}>প্রতি ৬ ঘন্টা</option>
                    <option value={1440}>প্রতি ২৪ ঘন্টা</option>
                    <option value={0}>ম্যানুয়াল</option>
                  </select>
                </div>

                <div>
                  <label className="block font-semibold text-slate-300 mb-1">সর্বোচ্চ ভিডিও/স্ক্যান</label>
                  <select
                    value={editingWatcher.maxVideosPerScan}
                    onChange={(e) => setEditingWatcher({ ...editingWatcher, maxVideosPerScan: Number(e.target.value) })}
                    className="w-full px-3 py-2 bg-slate-950 border border-slate-800 rounded-xl text-slate-200 focus:outline-none focus:border-cyan-500"
                  >
                    <option value={5}>৫টি</option>
                    <option value={15}>১৫টি</option>
                    <option value={30}>৩০টি</option>
                    <option value={50}>৫০টি</option>
                  </select>
                </div>

                <div>
                  <label htmlFor="watcher-edit-quality" className="block font-semibold text-slate-300 mb-1">আপলোড কোয়ালিটি</label>
                  <select
                    id="watcher-edit-quality"
                    value={editingWatcher.quality}
                    onChange={(e) => setEditingWatcher({ ...editingWatcher, quality: normalizeAutoDomainQuality(e.target.value) })}
                    className="w-full px-3 py-2 bg-slate-950 border border-emerald-500/40 rounded-xl text-emerald-300 font-semibold focus:outline-none focus:border-emerald-400"
                  >
                    {AUTO_DOMAIN_QUALITY_OPTIONS.map((q) => (
                      <option key={q.value} value={q.value} className="bg-slate-950 text-slate-100">
                        {q.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="space-y-2 pt-1">
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={editingWatcher.autoMirrorUpdate}
                    onChange={(e) => setEditingWatcher({ ...editingWatcher, autoMirrorUpdate: e.target.checked })}
                    className="w-4 h-4 rounded border-slate-700 bg-slate-950 text-cyan-500"
                  />
                  <span className="text-cyan-300 font-semibold">🔄 ডোমেইন ব্লক হলে অটো মিরর আপডেট</span>
                </label>

                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={editingWatcher.autoDownload}
                    onChange={(e) => setEditingWatcher({ ...editingWatcher, autoDownload: e.target.checked })}
                    className="w-4 h-4 rounded border-slate-700 bg-slate-950 text-indigo-500"
                  />
                  <span className="text-slate-200">✓ স্বয়ংক্রিয় ডাউনলোড (Auto-Download)</span>
                </label>

                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={editingWatcher.autoPostTelegram}
                    onChange={(e) => setEditingWatcher({ ...editingWatcher, autoPostTelegram: e.target.checked })}
                    className="w-4 h-4 rounded border-slate-700 bg-slate-950 text-indigo-500"
                  />
                  <span className="text-slate-200">✓ টেলিগ্রাম অটো-পোস্ট</span>
                </label>

                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={editingWatcher.oneVideoOneUpload}
                    onChange={(e) => setEditingWatcher({ ...editingWatcher, oneVideoOneUpload: e.target.checked })}
                    className="w-4 h-4 rounded border-slate-700 bg-slate-950 text-emerald-500"
                  />
                  <span className="text-emerald-300 font-semibold">⚡ ১ ভিডিও ১ আপলোড পাইপলাইন</span>
                </label>

                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={editingWatcher.scanNow}
                    onChange={(e) => setEditingWatcher({ ...editingWatcher, scanNow: e.target.checked })}
                    className="w-4 h-4 rounded border-slate-700 bg-slate-950 text-indigo-500"
                  />
                  <span className="text-slate-300">আপডেটের সাথে সাথেই স্ক্যান শুরু করুন</span>
                </label>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-800">
              <button
                type="button"
                onClick={() => setEditingWatcher(null)}
                className="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-semibold rounded-xl cursor-pointer"
              >
                বাতিল
              </button>
              <button
                type="submit"
                disabled={isUpdatingWatcher}
                className="px-4 py-2 bg-gradient-to-r from-cyan-600 to-indigo-600 hover:from-cyan-500 hover:to-indigo-500 text-white text-xs font-bold rounded-xl cursor-pointer flex items-center gap-1.5 disabled:opacity-50"
              >
                {isUpdatingWatcher ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <CheckCircle2 className="w-3.5 h-3.5" />}
                <span>আপডেট সেভ করুন</span>
              </button>
            </div>
          </form>
        </div>
      )}

      {/* DISCOVERED VIDEOS MODAL WITH INDIVIDUAL & BULK DELETE */}
      {selectedWatcher && (
        <div className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-slate-900 border border-slate-800 rounded-2xl max-w-2xl w-full p-5 space-y-4 shadow-2xl max-h-[85vh] flex flex-col animate-in zoom-in-95 duration-200">
            <div className="flex items-center justify-between pb-3 border-b border-slate-800">
              <div>
                <h3 className="text-sm font-bold text-slate-100 flex items-center gap-2">
                  <Film className="w-4 h-4 text-indigo-400" />
                  <span>{selectedWatcher.name} - আবিষ্কৃত ভিডিওসমূহ ({selectedWatcher.discoveredItems?.length || 0})</span>
                </h3>
                <p className="text-xs text-slate-400 font-mono truncate max-w-md">
                  {selectedWatcher.domainUrl}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedWatcher(null)}
                className="p-1 text-slate-400 hover:text-white rounded-lg hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Quick Actions inside modal */}
            {/* Quick Actions inside modal */}
            <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-800/80 text-xs flex-wrap">
              <div className="flex items-center gap-2 flex-wrap">
                <button
                  type="button"
                  onClick={() => handleTriggerScanNow(selectedWatcher.id)}
                  disabled={triggeringId === selectedWatcher.id}
                  className="px-3 py-1.5 rounded-xl bg-indigo-600/20 hover:bg-indigo-600/30 border border-indigo-500/30 text-indigo-300 font-bold transition-all flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                  title="ডোমেনটি রিলোড করে নতুন ভিডিও খুঁজুন (Reload & Check for New Videos)"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${triggeringId === selectedWatcher.id ? 'animate-spin' : ''}`} />
                  <span>{triggeringId === selectedWatcher.id ? 'রিলোড হচ্ছে...' : '🔄 রিলোড ও নতুন ভিডিও চেক'}</span>
                </button>

                {selectedWatcher.discoveredItems && selectedWatcher.discoveredItems.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      const watcherQuality = normalizeAutoDomainQuality(
                        selectedWatcher.quality,
                        selectedWatcher.autoPostTelegram ? '360p' : 'best'
                      );
                      const vids = selectedWatcher.discoveredItems.map((item) => ({
                        url: item.url,
                        title: item.title,
                      }));
                      fetch('/api/crawler/download-all', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({
                          videos: vids,
                          quality: watcherQuality,
                          format: 'mp4',
                          autoPostTelegram: true,
                          oneVideoOneUpload: true,
                        }),
                      })
                        .then((r) => r.json())
                        .then((d) => {
                          if (d.success) showToast('success', `${vids.length}টি ভিডিও (${watcherQuality}) ১ ভিডিও ১ আপলোড পাইপলাইনে যুক্ত হয়েছে!`);
                        })
                        .catch((e) => showToast('error', e.message));
                    }}
                    className="px-3 py-1.5 rounded-xl bg-emerald-600/20 hover:bg-emerald-600/30 border border-emerald-500/30 text-emerald-300 font-bold transition-all flex items-center gap-1.5 cursor-pointer"
                  >
                    <Zap className="w-3.5 h-3.5" />
                    <span>সবগুলো {normalizeAutoDomainQuality(selectedWatcher.quality, '360p')} অটো-আপলোড</span>
                  </button>
                )}
              </div>

              {selectedWatcher.discoveredItems && selectedWatcher.discoveredItems.length > 0 && (
                <button
                  type="button"
                  onClick={() => handleClearAllDiscoveredVideos(selectedWatcher.id)}
                  className="px-3 py-1.5 rounded-xl bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/30 text-rose-300 font-semibold transition-all flex items-center gap-1.5 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>সকল হিস্ট্রি ক্লিয়ার</span>
                </button>
              )}
            </div>

            <div className="flex-1 overflow-y-auto space-y-2 pr-1">
              {!selectedWatcher.discoveredItems || selectedWatcher.discoveredItems.length === 0 ? (
                <div className="p-8 text-center text-slate-400 text-xs">
                  এই ডোমেইনে এখনো কোনো ভিডিও প্রসেস হয়নি। 'এখনই স্ক্যান' বাটনে ক্লিক করে চেক করতে পারেন।
                </div>
              ) : (
                selectedWatcher.discoveredItems.map((item, idx) => (
                  <div
                    key={idx}
                    className="p-3 rounded-xl bg-slate-950 border border-slate-800/80 flex items-center justify-between gap-3 text-xs"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="font-semibold text-slate-200 truncate">{item.title || 'Untitled Video'}</div>
                      <div className="text-[11px] text-slate-400 font-mono truncate">{item.url}</div>
                      <div className="text-[10px] text-slate-500 mt-0.5">
                        {new Date(item.foundAt).toLocaleString()}
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      {item.status === 'downloading' || (speedStatus?.activeDownload && speedStatus.activeDownload.url === item.url) ? (
                        <span className="text-[10px] font-mono font-bold px-2.5 py-0.5 rounded-full bg-cyan-500/20 text-cyan-300 border border-cyan-500/40 flex items-center gap-1 animate-pulse shadow-sm">
                          <span className="w-1.5 h-1.5 rounded-full bg-cyan-400 animate-ping inline-block" />
                          <span>⚡ {speedStatus?.currentDownloadSpeed && speedStatus.currentDownloadSpeed !== '0 KB/s' ? speedStatus.currentDownloadSpeed : 'ডাউনলোড চলছে'}</span>
                        </span>
                      ) : (
                        <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 border border-emerald-500/30">
                          শনাক্ত হয়েছে ✓
                        </span>
                      )}

                      <button
                        type="button"
                        onClick={() => handlePlayVideo(item)}
                        className="p-1.5 text-purple-400 hover:text-purple-200 bg-purple-950/60 hover:bg-purple-900 border border-purple-500/30 rounded-lg cursor-pointer transition-colors"
                        title="ইন-অ্যাপ ভিডিও প্লে করুন"
                      >
                        <Play className="w-3.5 h-3.5 fill-purple-400" />
                      </button>

                      <button
                        type="button"
                        onClick={() => handleDownloadSingle(
                          {
                            url: item.url,
                            title: item.title,
                            source: selectedWatcher.name,
                            type: 'video',
                          },
                          normalizeAutoDomainQuality(selectedWatcher.quality, '360p')
                        )}
                        className="p-1.5 text-emerald-400 hover:text-emerald-200 bg-emerald-950/60 hover:bg-emerald-900 border border-emerald-500/30 rounded-lg cursor-pointer transition-colors"
                        title="১ ভিডিও ১ আপলোড (ডাউনলোড ও টেলিগ্রামে পোস্ট)"
                      >
                        <Send className="w-3.5 h-3.5" />
                      </button>

                      <a
                        href={item.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="p-1.5 text-slate-400 hover:text-indigo-400 bg-slate-900 rounded-lg"
                        title="সরাসরি লিঙ্ক দেখুন"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                      </a>

                      <button
                        type="button"
                        onClick={() => handleDeleteDiscoveredVideo(selectedWatcher.id, item.url)}
                        className="p-1.5 text-slate-500 hover:text-rose-400 hover:bg-rose-500/10 rounded-lg cursor-pointer transition-colors"
                        title="এই ভিডিওটি সরান"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>

            <div className="pt-3 border-t border-slate-800 flex justify-end">
              <button
                type="button"
                onClick={() => setSelectedWatcher(null)}
                className="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-semibold rounded-xl cursor-pointer"
              >
                বন্ধ করুন
              </button>
            </div>
          </div>
        </div>
      )}

      {/* IN-APP VIDEO PLAYER MODAL ("Auto Domain মনিটরের video play") */}
      {playingVideo && (
        <div className="fixed inset-0 z-50 bg-slate-950/85 backdrop-blur-md flex items-center justify-center p-3 sm:p-5 animate-in fade-in duration-150">
          <div className="bg-slate-900 border border-slate-800 rounded-2xl max-w-3xl w-full p-4 sm:p-5 space-y-3.5 shadow-2xl flex flex-col max-h-[90vh] animate-in zoom-in-95 duration-200">
            {/* Header */}
            <div className="flex items-center justify-between gap-3 pb-2.5 border-b border-slate-800">
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <span className="px-2 py-0.5 rounded-md bg-purple-500/20 text-purple-300 font-bold text-[10px] uppercase border border-purple-500/30 flex items-center gap-1">
                    <Play className="w-2.5 h-2.5 fill-purple-400" />
                    <span>Auto Domain Player</span>
                  </span>
                  <h3 className="text-xs sm:text-sm font-bold text-slate-100 truncate">
                    {playingVideo.title}
                  </h3>
                </div>
                <p className="text-[11px] text-slate-400 font-mono truncate mt-0.5">
                  {playingVideo.url}
                </p>
              </div>

              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => handlePlayVideo({
                    url: playingVideo.url,
                    title: playingVideo.title,
                    thumbnail: playingVideo.thumbnail,
                    source: playingVideo.source,
                  })}
                  disabled={playingVideo.isLoading}
                  className="px-2.5 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold flex items-center gap-1 cursor-pointer transition-colors border border-slate-700"
                  title="ভিডিও প্লেয়ার পুনরায় লোড / রিফ্রেশ করুন (Reload Video)"
                >
                  <RefreshCw className={`w-3.5 h-3.5 text-cyan-400 ${playingVideo.isLoading ? 'animate-spin' : ''}`} />
                  <span className="hidden sm:inline">রিলোড (Reload)</span>
                </button>

                <button
                  type="button"
                  onClick={() => setPlayingVideo(null)}
                  className="p-1.5 text-slate-400 hover:text-white rounded-lg hover:bg-slate-800 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* Video Player Display */}
            <div className="relative rounded-xl overflow-hidden bg-black aspect-video flex items-center justify-center border border-slate-800/80 shadow-inner">
              {playingVideo.isLoading ? (
                <div className="flex flex-col items-center justify-center space-y-2.5 text-slate-400 p-6">
                  <Loader2 className="w-8 h-8 text-indigo-400 animate-spin" />
                  <span className="text-xs font-semibold text-slate-200">
                    ভিডিও স্ট্রিম প্রস্তুত হচ্ছে (BDIX / Direct Stream)...
                  </span>
                  <span className="text-[10px] text-slate-500 font-mono">
                    সরাসরি হাই-স্পিড ভিডিও স্ট্রিমিং লোড হচ্ছে
                  </span>
                </div>
              ) : playingVideo.streamUrl ? (
                <video
                  key={playingVideo.streamUrl}
                  src={playingVideo.streamUrl}
                  poster={playingVideo.thumbnail}
                  controls
                  autoPlay
                  playsInline
                  className="w-full h-full object-contain bg-black"
                />
              ) : playingVideo.embedUrl ? (
                <iframe
                  src={playingVideo.embedUrl}
                  title={playingVideo.title}
                  className="w-full h-full border-0"
                  allow="accelerometer; autoplay; encrypted-media; gyroscope; picture-in-picture; fullscreen"
                  allowFullScreen
                />
              ) : (
                <div className="flex flex-col items-center justify-center p-6 text-center space-y-2">
                  <AlertCircle className="w-8 h-8 text-amber-400" />
                  <div className="text-xs font-semibold text-slate-200">
                    {playingVideo.error || 'এই ভিডিওটির লাইভ প্রিভিউ সরাসরি প্লে করা যায়নি।'}
                  </div>
                  <div className="text-[11px] text-slate-400 max-w-md">
                    আপনি সরাসরি 'রিলোড' বাটনে ক্লিক করে আবার চেষ্টা করতে পারেন অথবা '১ ভিডিও ১ আপলোড' বাটনে ক্লিক করে ফুল স্পিডে টেলিগ্রামে নিতে পারেন।
                  </div>
                  <div className="flex items-center justify-center gap-2 mt-2">
                    <button
                      type="button"
                      onClick={() => handlePlayVideo({
                        url: playingVideo.url,
                        title: playingVideo.title,
                        thumbnail: playingVideo.thumbnail,
                        source: playingVideo.source,
                      })}
                      className="px-3.5 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer shadow-md"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      <span>রিলোড ভিডিও (Reload)</span>
                    </button>
                    <a
                      href={playingVideo.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="px-3.5 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      <span>সাইটে দেখুন</span>
                    </a>
                  </div>
                </div>
              )}
            </div>

            {/* Footer Quick Controls */}
            <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-800/80 flex-wrap text-xs">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    navigator.clipboard.writeText(playingVideo.url);
                    showToast('success', 'ভিডিও লিঙ্ক কপি করা হয়েছে!');
                  }}
                  className="px-2.5 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 font-semibold flex items-center gap-1 cursor-pointer"
                >
                  <Copy className="w-3.5 h-3.5" />
                  <span>লিঙ্ক কপি</span>
                </button>

                <a
                  href={playingVideo.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="px-2.5 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 font-semibold flex items-center gap-1"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  <span>মূল ওয়েবসাইট</span>
                </a>
              </div>

              <div className="flex items-center gap-2 flex-wrap justify-end">
                {/* Direct Download to Phone / PC */}
                <button
                  type="button"
                  onClick={() => {
                    handleDownloadToDevice({
                      url: playingVideo.url,
                      title: playingVideo.title,
                      source: playingVideo.source || 'domain',
                      type: 'video',
                    });
                  }}
                  className="px-3.5 py-2 bg-gradient-to-r from-cyan-600 to-blue-600 hover:from-cyan-500 hover:to-blue-500 text-white rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 cursor-pointer shadow-md shadow-cyan-600/20"
                  title="ভিডিওটি সরাসরি আপনার মোবাইল বা কম্পিউটারে ডাউনলোড করুন"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>⬇️ ডিভাইসে ডাউনলোড</span>
                </button>

                {/* Telegram Auto-Post */}
                <button
                  type="button"
                  onClick={() => {
                    handleDownloadSingle({
                      url: playingVideo.url,
                      title: playingVideo.title,
                      source: playingVideo.source || 'domain',
                      type: 'video',
                    });
                  }}
                  className="px-3.5 py-2 bg-gradient-to-r from-indigo-600 to-purple-600 hover:from-indigo-500 hover:to-purple-500 text-white rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 cursor-pointer shadow-md shadow-indigo-600/20"
                >
                  <Send className="w-3.5 h-3.5" />
                  <span>⚡ ১ ভিডিও ১ আপলোড</span>
                </button>

                <button
                  type="button"
                  onClick={() => setPlayingVideo(null)}
                  className="px-3 py-2 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded-xl text-xs font-semibold cursor-pointer"
                >
                  বন্ধ করুন
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
