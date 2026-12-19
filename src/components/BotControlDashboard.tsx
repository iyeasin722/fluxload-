import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  ArrowLeft,
  Bot,
  Power,
  Send,
  Radio,
  Terminal,
  ListChecks,
  Webhook,
  RefreshCw,
  CheckCircle2,
  AlertTriangle,
  ShieldCheck,
  Plus,
  Trash2,
  ExternalLink,
  Pause,
  Play,
  RotateCcw,
  Download,
  Upload,
  Globe,
  Sliders,
  Edit3,
  Save,
  X,
  Search,
  Sparkles,
  Loader2,
  Ban,
  BarChart3,
  Link2,
  Film,
  HardDrive,
  Server,
  Copy,
  Activity,
  KeyRound,
  TrendingUp,
  Eye,
  EyeOff,
  ScanLine,
  Users,
  MessageSquare,
  UserPlus,
  Megaphone,
} from 'lucide-react';
import {
  ResponsiveContainer,
  ComposedChart,
  BarChart,
  Bar,
  Area,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ReferenceLine,
} from 'recharts';
import { apiFetch } from '../lib/apiConfig';
import { TelegramConfig } from '../types';
import { motion, animate, useReducedMotion } from 'motion/react';
import {
  formatTelegramPreviewText,
  type TelegramWebhookLogEntry,
  type WebhookLogMetrics,
} from '../utils/webhookLogs';
import {
  buildUploadBandwidthSeries,
  formatStorageBandwidth,
  type SubscriberTrendSummary,
  type UploadBandwidthPoint,
} from '../utils/deliveryAnalytics';
import type { BotAdminMember, BotUserRecord } from '../utils/botAdminAndUsers';
import type { RetryQueueSummary, TelegramRetryQueueItem } from '../utils/autoUploadUpgrade';

type BotTab = 'post' | 'hosting' | 'controls' | 'audience' | 'channels' | 'analytics' | 'broadcast' | 'queue' | 'gateway';
type PrimaryTabGroup = 'post_queue' | 'setup' | 'channels_audience' | 'broadcast_logs' | 'analytics';

interface HostingRuntime {
  mode: 'webhook' | 'polling' | 'standby';
  uptimeSeconds: number;
  nodeVersion: string;
  platform: string;
  arch: string;
  port: number;
  memoryMb: { rss: number; heapUsed: number; heapTotal: number };
  publicBaseUrl: string;
  isHttpsPublic: boolean;
  recommendedWebhookUrl: string;
  healthEndpointUrl: string;
  configuredWebhookUrl: string;
  hasWebhookSecret: boolean;
  pollingEnabled: boolean;
  pollingRunning: boolean;
  webhookUpdatesReceived: number;
  lastWebhookAt: string | null;
  lastPollAt: string | null;
  lastCommandAt: string | null;
  handledCount: number;
  lastError: string | null;
}

interface HostingPingReport {
  serverOk: boolean;
  telegramReachable: boolean;
  telegramPingMs: number;
  telegramError: string | null;
  webhookInfo: any;
  checkedAt: string;
}

interface ServerMediaFile {
  filename: string;
  sizeBytes: number;
  formattedSize: string;
  modifiedAt: string;
  mediaType: 'video' | 'audio';
}

interface BotPostResultItem {
  targetChat: string;
  channelTitle?: string;
  success: boolean;
  channelPostUrl?: string;
  error?: string;
}

interface BotControlDashboardProps {
  telegramConfig: TelegramConfig | null;
  onRefreshTelegramConfig: () => Promise<void> | void;
  onShowToast: (type: 'success' | 'error' | 'warning' | 'info', title: string, message: string) => void;
  onBackToDownloads: () => void;
  onOpenStickerMaker?: () => void;
  onOpenDomainWatchers?: () => void;
  onOpenAdsManager?: () => void;
}

interface ChannelEntry {
  chatId: string;
  channelTitle?: string;
  enabled?: boolean;
  botToken?: string;
  botUsername?: string;
  customCaption?: string;
}

interface ChannelAdminCheck {
  chatId: string;
  channelTitle: string;
  reachable: boolean;
  status: string;
  isAdministrator: boolean;
  canPostMessages: boolean;
  canEditMessages: boolean;
  canDeleteMessages: boolean;
  membersCount: number | null;
  error?: string;
}

interface QueueTask {
  id: string;
  title: string;
  url: string;
  filename: string;
  status: string;
  progress: number;
  speed: string;
  downloadedSize: string;
  totalSize: string;
  eta: string;
  error: string | null;
  telegramStatus: string | null;
  telegramProgress: number;
  telegramSpeed: string;
  telegramPostUrl: string | null;
  telegramUploading: boolean;
  telegramUploadDone: boolean;
  telegramError: string | null;
}

interface WatcherSummary {
  id: string;
  name: string;
  domainUrl: string;
  status: 'active' | 'paused';
  intervalMinutes: number;
  autoDownload: boolean;
  autoPostTelegram: boolean;
  quality?: string;
  oneVideoOneUpload: boolean;
  totalDiscovered: number;
  totalDownloaded: number;
  totalPosted: number;
  lastScanAt: string | null;
  nextScanAt: string | null;
}

interface TelegramHistoryItem {
  id: string;
  taskId?: string;
  title: string;
  filename: string;
  formattedSize: string;
  channelTitle?: string;
  targetChat: string;
  channelPostUrl?: string;
  uploadedAt: string;
  speed?: string;
  durationSeconds?: number;
  status: 'completed' | 'failed';
  error?: string;
  canRetryTask?: boolean;
}

interface ChannelAnalyticsSummary {
  totalAttempts: number;
  successfulPosts: number;
  failedPosts: number;
  successRatePercent: number;
  totalBytesDelivered: number;
  formattedTotalData: string;
  avgDurationSeconds: number;
  avgSpeedMbps: number;
}

interface ChannelDeliveryMetric {
  chatId: string;
  channelTitle: string;
  enabled: boolean;
  successfulPosts: number;
  failedPosts: number;
  totalAttempts: number;
  successRatePercent: number;
  totalBytesDelivered: number;
  formattedData: string;
  lastPostAt: string | null;
  lastStatus: 'completed' | 'failed' | 'none';
  lastError: string | null;
}

interface DailyDeliveryPoint {
  date: string;
  label: string;
  completed: number;
  failed: number;
  totalBytes: number;
  totalAttempts?: number;
  successRatePercent?: number | null;
  subscribers?: number | null;
  subscriberDelta?: number | null;
}

interface FailureBreakdownItem {
  reason: string;
  count: number;
}

interface AnalyticsPayload {
  rangeDays: number;
  summary: ChannelAnalyticsSummary;
  subscriberStats?: SubscriberTrendSummary;
  byChannel: ChannelDeliveryMetric[];
  dailySeries: DailyDeliveryPoint[];
  failureBreakdown: FailureBreakdownItem[];
  recentDeliveries: TelegramHistoryItem[];
}

interface OverviewData {
  configured: boolean;
  healthy: boolean;
  pingMs: number;
  gatewayUrl: string;
  authIssue?: {
    isAuthBlocked: boolean;
    errorMessage: string | null;
    guidanceSteps: string[];
  };
  retryQueue?: TelegramRetryQueueItem[];
  retrySummary?: RetryQueueSummary;
  config: {
    botTokenMasked: string;
    botUsername: string;
    chatId: string;
    channelTitle: string;
    botPaused: boolean;
    autoSend: boolean;
    botCommandsPollingEnabled: boolean;
    webhookUrl: string;
    removeSizeLimit: boolean;
    maxUploadGb: number;
    uploadDeliveryMode: 'smart_10gb' | 'direct_50mb' | 'local_2gb';
    localApiServerUrl: string;
    autoUploadQuality?: string;
    channelDistributionMode?: 'one_per_channel' | 'all_channels';
    nextTargetChannel?: string | null;
  };
  botProfile: {
    id?: number;
    username?: string;
    firstName?: string;
    name?: string;
    description?: string;
    shortDescription?: string;
    canJoinGroups?: boolean;
    canReadAllGroupMessages?: boolean;
    supportsInlineQueries?: boolean;
  };
  webhookInfo: {
    url?: string;
    has_custom_certificate?: boolean;
    pending_update_count?: number;
    last_error_date?: number;
    last_error_message?: string;
    max_connections?: number;
    ip_address?: string;
  } | null;
  channels: ChannelEntry[];
  queue: QueueTask[];
  telegramQueueLength: number;
  watchers: WatcherSummary[];
  history: TelegramHistoryItem[];
  analytics?: AnalyticsPayload;
  rateLimit: {
    status: 'optimal' | 'warning' | 'throttled';
    globalLimitPerSec: number;
    channelLimitPerMin: number;
    requestsLastMinute: number;
    requestsLastSecond: number;
    remainingBurst: number;
    floodWaitSeconds: number;
    safeHeadroomPercent: number;
  };
  commandListener: {
    enabled: boolean;
    running: boolean;
    lastPollAt: string | null;
    lastCommandAt: string | null;
    handledCount: number;
    lastError: string | null;
  };
  webhookLogsSummary?: WebhookLogMetrics;
  error: string | null;
  serverTime: string;
}

const DEFAULT_SLASH_COMMANDS = [
  { command: 'start', description: 'Show bot overview & available controls' },
  { command: 'status', description: 'Inspect live download queue and watcher status' },
  { command: 'post', description: 'Download & auto-post video URL (e.g. /post 360p <url>)' },
  { command: 'auto', description: 'Inspect or toggle automatic download upload' },
  { command: 'channels', description: 'List all configured Telegram broadcast channels' },
  { command: 'pause', description: 'Pause automatic posting and domain watchers' },
  { command: 'resume', description: 'Resume automatic posting and downloads' },
];

interface AutoUploadPipelineStage {
  id: 'auth' | 'automation' | 'toolchain' | 'channels';
  title: string;
  status: 'pass' | 'warn' | 'fail';
  summary: string;
  fixHint?: string;
}

interface AutoUploadTestReport {
  mode: 'diagnostic' | 'live_video' | 'live_message';
  testedAt: string;
  pingMs: number;
  botUsername: string;
  readiness: {
    overallStatus: 'ready' | 'degraded' | 'blocked';
    canRunLiveTest: boolean;
    stages: AutoUploadPipelineStage[];
  };
  environment: {
    ffmpegReady: boolean;
    ytDlpReady: boolean;
    deliveryMode: string;
    autoUploadQuality: string;
    botPaused: boolean;
    autoSend: boolean;
    activeQueueCount: number;
    activeWatcherCount: number;
  };
  channelChecks: Array<{
    chatId: string;
    channelTitle: string;
    reachable: boolean;
    isAdministrator: boolean;
    canPostMessages: boolean;
    error?: string;
  }>;
  liveTest: {
    executed: boolean;
    type: 'live_video' | 'live_message';
    success: boolean;
    taskId?: string;
    quality?: string;
    formattedSize?: string;
    totalTargets: number;
    successCount: number;
    failedCount: number;
    channelPostUrls: string[];
    results: BotPostResultItem[];
    message: string;
  } | null;
}

interface BotTokenScanReport {
  success: boolean;
  tokenValid: boolean;
  saved: boolean;
  source: 'saved' | 'input';
  scannedAt: string;
  pingMs: number;
  tokenMeta: {
    validFormat: boolean;
    botId: string | null;
    maskedToken: string;
    error?: string;
  };
  telegramError?: string;
  botInfo: {
    id: number;
    username: string;
    firstName: string;
    isBot: boolean;
    canJoinGroups: boolean;
    canReadAllGroupMessages: boolean;
    supportsInlineQueries: boolean;
    canConnectToBusiness: boolean;
    hasMainWebApp: boolean;
  } | null;
  profile: {
    name: string;
    shortDescription: string;
    description: string;
  } | null;
  webhook: {
    url: string;
    hasCustomCertificate: boolean;
    pendingUpdateCount: number;
    ipAddress: string | null;
    lastErrorMessage: string | null;
    maxConnections: number | null;
  } | null;
  defaultAdminRights: Record<string, boolean> | null;
  commands: Array<{ command: string; description: string }>;
  channels: Array<{
    chatId: string;
    channelTitle: string;
    type?: string;
    reachable: boolean;
    status: string;
    isAdministrator: boolean;
    canPostMessages: boolean;
    canEditMessages: boolean;
    canDeleteMessages: boolean;
    membersCount: number | null;
    error?: string;
  }>;
  admins?: BotAdminMember[];
  users?: BotUserRecord[];
  summary: {
    tokenValid: boolean;
    botId: string | null;
    username: string | null;
    totalChannels: number;
    reachableChannels: number;
    adminReadyChannels: number;
    postReadyChannels: number;
    totalKnownSubscribers: number;
    commandsCount: number;
    webhookConfigured: boolean;
    pendingUpdates: number;
  };
}

interface AnimatedCounterProps {
  value: number;
  decimals?: number;
  prefix?: string;
  suffix?: string;
  className?: string;
}

const AnimatedCounter: React.FC<AnimatedCounterProps> = ({
  value,
  decimals = 0,
  prefix = '',
  suffix = '',
  className = '',
}) => {
  const prefersReducedMotion = useReducedMotion();
  const safeTarget = Number.isFinite(value) ? value : 0;
  const [displayValue, setDisplayValue] = useState<number>(safeTarget);
  const currentRef = useRef<number>(safeTarget);
  const initializedRef = useRef<boolean>(false);

  useEffect(() => {
    if (prefersReducedMotion) {
      currentRef.current = safeTarget;
      setDisplayValue(safeTarget);
      return;
    }
    const fromVal = initializedRef.current ? currentRef.current : 0;
    initializedRef.current = true;

    const controls = animate(fromVal, safeTarget, {
      duration: 0.65,
      ease: [0.16, 1, 0.3, 1],
      onUpdate: (latest) => {
        currentRef.current = latest;
        setDisplayValue(latest);
      },
    });
    return () => controls.stop();
  }, [safeTarget, prefersReducedMotion]);

  const formatted =
    decimals > 0
      ? displayValue.toFixed(decimals)
      : Math.round(displayValue).toLocaleString();

  return (
    <span className={`font-mono tabular-nums ${className}`}>
      {prefix}
      {formatted}
      {suffix}
    </span>
  );
};

const AnimatedFormattedSize: React.FC<{ formatted: string; className?: string }> = ({
  formatted,
  className = '',
}) => {
  const match = String(formatted || '0 MB').trim().match(/^([\d.]+)\s*(.*)$/);
  if (!match) {
    return <span className={`font-mono tabular-nums ${className}`}>{formatted}</span>;
  }
  const num = parseFloat(match[1]) || 0;
  const unit = match[2] ? ` ${match[2]}` : '';
  const decimals = match[1].includes('.') ? Math.min(2, match[1].split('.')[1]?.length || 1) : 0;
  return <AnimatedCounter value={num} decimals={decimals} suffix={unit} className={className} />;
};

type CardPulseTone = 'cyan' | 'emerald' | 'rose' | 'indigo' | 'slate';

const PULSE_TONE_COLORS: Record<CardPulseTone, { radial: string; ring: string }> = {
  cyan: {
    radial: 'radial-gradient(120% 70% at 50% 0%, rgba(34, 211, 238, 0.14), transparent 72%)',
    ring: 'rgba(34, 211, 238, 0.35)',
  },
  emerald: {
    radial: 'radial-gradient(120% 70% at 50% 0%, rgba(16, 185, 129, 0.14), transparent 72%)',
    ring: 'rgba(16, 185, 129, 0.35)',
  },
  rose: {
    radial: 'radial-gradient(120% 70% at 50% 0%, rgba(244, 63, 94, 0.16), transparent 72%)',
    ring: 'rgba(244, 63, 94, 0.38)',
  },
  indigo: {
    radial: 'radial-gradient(120% 70% at 50% 0%, rgba(99, 102, 241, 0.14), transparent 72%)',
    ring: 'rgba(99, 102, 241, 0.35)',
  },
  slate: {
    radial: 'radial-gradient(120% 70% at 50% 0%, rgba(148, 163, 184, 0.10), transparent 72%)',
    ring: 'rgba(148, 163, 184, 0.25)',
  },
};

const AnalyticsPulseCard: React.FC<{
  tone?: CardPulseTone;
  pulseKey?: string | number;
  className?: string;
  children: React.ReactNode;
}> = ({ tone = 'cyan', pulseKey, className = '', children }) => {
  const prefersReducedMotion = useReducedMotion();
  const palette = PULSE_TONE_COLORS[tone];
  const [flashId, setFlashId] = useState(0);
  const prevKeyRef = useRef(pulseKey);

  useEffect(() => {
    if (prevKeyRef.current !== pulseKey) {
      prevKeyRef.current = pulseKey;
      setFlashId((n) => n + 1);
    }
  }, [pulseKey]);

  return (
    <motion.div
      initial={prefersReducedMotion ? false : { opacity: 0.92, y: 4 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.28, ease: [0.16, 1, 0.3, 1] }}
      className={`relative overflow-hidden bg-slate-900 border border-slate-800 rounded-xl p-4 ${className}`}
    >
      {!prefersReducedMotion && (
        <motion.div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0"
          style={{ background: palette.radial }}
          animate={{ opacity: [0.22, 0.6, 0.22] }}
          transition={{ duration: 3.4, repeat: Infinity, ease: 'easeInOut' }}
        />
      )}
      {!prefersReducedMotion && flashId > 0 && (
        <motion.div
          key={flashId}
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 rounded-xl"
          style={{ boxShadow: `inset 0 0 0 1px ${palette.ring}` }}
          initial={{ opacity: 0.85 }}
          animate={{ opacity: 0 }}
          transition={{ duration: 0.75, ease: [0.16, 1, 0.3, 1] }}
        />
      )}
      <div className="relative z-10">{children}</div>
    </motion.div>
  );
};

export const BotControlDashboard: React.FC<BotControlDashboardProps> = ({
  telegramConfig,
  onRefreshTelegramConfig,
  onShowToast,
  onBackToDownloads,
  onOpenStickerMaker,
  onOpenAdsManager,
  onOpenDomainWatchers,
}) => {
  const [activeTab, setActiveTab] = useState<BotTab>('post');
  const [overview, setOverview] = useState<OverviewData | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [actionBusy, setActionBusy] = useState<string | null>(null);

  // Credentials & Delivery State
  const [botTokenInput, setBotTokenInput] = useState('');
  const [primaryChatInput, setPrimaryChatInput] = useState('');
  const [localApiInput, setLocalApiInput] = useState('');

  // Bot Profile State
  const [profileName, setProfileName] = useState('');
  const [profileShortDesc, setProfileShortDesc] = useState('');
  const [profileDesc, setProfileDesc] = useState('');
  const profileInitializedRef = useRef(false);

  // Channels & Permissions State
  const [adminChecks, setAdminChecks] = useState<Record<string, ChannelAdminCheck>>({});
  const [newChannelInput, setNewChannelInput] = useState('');
  const [newChannelTitle, setNewChannelTitle] = useState('');
  const [newChannelBotToken, setNewChannelBotToken] = useState('');
  const [newChannelCaption, setNewChannelCaption] = useState('');
  const [showAddChannel, setShowAddChannel] = useState(false);
  const [editingChannel, setEditingChannel] = useState<ChannelEntry | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editBotToken, setEditBotToken] = useState('');
  const [editCaption, setEditCaption] = useState('');

  // Broadcast State
  const [broadcastText, setBroadcastText] = useState('');
  const [broadcastParseMode, setBroadcastParseMode] = useState<'HTML' | 'MarkdownV2' | 'Plain'>('HTML');
  const [broadcastSelectedChats, setBroadcastSelectedChats] = useState<string[]>([]);
  const [broadcastDisablePreview, setBroadcastDisablePreview] = useState(true);
  const [broadcastSilent, setBroadcastSilent] = useState(false);
  const [broadcastBtnText, setBroadcastBtnText] = useState('');
  const [broadcastBtnUrl, setBroadcastBtnUrl] = useState('');
  const [broadcastResults, setBroadcastResults] = useState<
    Array<{ targetChat: string; channelTitle: string; success: boolean; channelPostUrl?: string; error?: string }>
  >([]);

  // Commands State
  const [slashCommands, setSlashCommands] = useState<Array<{ command: string; description: string }>>([]);
  const [commandsLoaded, setCommandsLoaded] = useState(false);

  // Webhook State
  const [webhookInput, setWebhookInput] = useState('');
  const [webhookSecret, setWebhookSecret] = useState('');
  const [dropPendingUpdates, setDropPendingUpdates] = useState(false);
  const webhookInitRef = useRef(false);

  // History filter & Restore ref
  const [historyFilter, setHistoryFilter] = useState('');
  const restoreFileInputRef = useRef<HTMLInputElement>(null);

  // Analytics & Delivery Stats state
  const [analyticsRange, setAnalyticsRange] = useState<'7' | '14' | '30' | 'all'>('14');
  const [analyticsData, setAnalyticsData] = useState<AnalyticsPayload | null>(null);
  const [analyticsLoading, setAnalyticsLoading] = useState(false);
  const [analyticsChartMode, setAnalyticsChartMode] = useState<'combined' | 'success_rate' | 'subscribers'>('combined');
  const [bandwidthChartMode, setBandwidthChartMode] = useState<'combined' | 'uploads' | 'bandwidth'>('combined');
  const [analyticsStatusFilter, setAnalyticsStatusFilter] = useState<'all' | 'completed' | 'failed'>('all');
  const [analyticsChannelFilter, setAnalyticsChannelFilter] = useState<string>('all');
  const [analyticsSearch, setAnalyticsSearch] = useState('');

  // Bot to Post State
  const [postSourceMode, setPostSourceMode] = useState<'url' | 'file' | 'server'>('url');
  const [postUrl, setPostUrl] = useState('');
  const [postQuality, setPostQuality] = useState<'best' | '1080p' | '720p' | '480p' | '360p'>('360p');
  const [postFormat, setPostFormat] = useState<'mp4' | 'mp3'>('mp4');
  const [postCaption, setPostCaption] = useState('');
  const [postSelectedChats, setPostSelectedChats] = useState<string[]>([]);
  const [postFiles, setPostFiles] = useState<File[]>([]);
  const [isPostDropActive, setIsPostDropActive] = useState(false);
  const [batchUploadProgress, setBatchUploadProgress] = useState<{
    current: number;
    total: number;
    filename: string;
  } | null>(null);
  const [postFileAs, setPostFileAs] = useState<'auto' | 'video' | 'audio' | 'photo' | 'document'>('auto');
  const [serverFiles, setServerFiles] = useState<ServerMediaFile[]>([]);
  const [serverFilesLoading, setServerFilesLoading] = useState(false);
  const [activeBotPostTaskId, setActiveBotPostTaskId] = useState<string | null>(null);
  const [postResults, setPostResults] = useState<BotPostResultItem[]>([]);
  const [postSummaryMsg, setPostSummaryMsg] = useState<string | null>(null);
  const postFileInputRef = useRef<HTMLInputElement>(null);

  // Bot Hosting State
  const [hosting, setHosting] = useState<HostingRuntime | null>(null);
  const [hostingLoading, setHostingLoading] = useState(false);
  const [hostingSelectedMode, setHostingSelectedMode] = useState<'webhook' | 'polling' | 'standby'>('webhook');
  const [hostingBaseUrlInput, setHostingBaseUrlInput] = useState('');
  const [hostingSecretInput, setHostingSecretInput] = useState('');
  const [hostingDropPending, setHostingDropPending] = useState(false);
  const [hostingBlueprint, setHostingBlueprint] = useState<'cloudrun' | 'vps' | 'localapi' | 'keepalive'>('cloudrun');
  const [hostingPingReport, setHostingPingReport] = useState<HostingPingReport | null>(null);
  const hostingBaseInitRef = useRef(false);

  // Auto-Upload System & Pipeline Test State
  const [autoUploadTestReport, setAutoUploadTestReport] = useState<AutoUploadTestReport | null>(null);
  const [autoUploadTestQuality, setAutoUploadTestQuality] = useState<'360p' | '480p' | '720p' | '1080p' | 'best'>('360p');
  const [autoUploadTestTargetChats, setAutoUploadTestTargetChats] = useState<string[]>([]);
  const autoUploadQualityInitRef = useRef(false);

  // Bot Token & Deep Ecosystem Scan State
  const [tokenScanReport, setTokenScanReport] = useState<BotTokenScanReport | null>(null);
  const [showBotTokenInput, setShowBotTokenInput] = useState(false);
  const tokenAutoScanInitRef = useRef(false);

  // Admins & Bot User SMS State
  const [botUsers, setBotUsers] = useState<BotUserRecord[]>([]);
  const [botUsersLoading, setBotUsersLoading] = useState(false);
  const [newBotUserChatId, setNewBotUserChatId] = useState('');
  const [newBotUserName, setNewBotUserName] = useState('');
  const [botUsersSearch, setBotUsersSearch] = useState('');
  const [adminChannelFilter, setAdminChannelFilter] = useState('all');
  const [smsSelectedTargets, setSmsSelectedTargets] = useState<string[]>([]);
  const [smsRawTargets, setSmsRawTargets] = useState('');
  const [smsSendToAllUsers, setSmsSendToAllUsers] = useState(false);
  const [smsText, setSmsText] = useState('');
  const [smsParseMode, setSmsParseMode] = useState<'HTML' | 'MarkdownV2' | 'Plain'>('HTML');
  const [smsSilent, setSmsSilent] = useState(false);
  const [smsDisablePreview, setSmsDisablePreview] = useState(true);
  const [smsBtnText, setSmsBtnText] = useState('');
  const [smsBtnUrl, setSmsBtnUrl] = useState('');
  const [smsResults, setSmsResults] = useState<
    Array<{ chatId: string; label: string; success: boolean; messageId?: number; latencyMs: number; error?: string }>
  >([]);
  const [smsSummaryMsg, setSmsSummaryMsg] = useState<string | null>(null);

  // Real-Time Telegram Webhook & Bot API Log Viewer State
  const [webhookLogs, setWebhookLogs] = useState<TelegramWebhookLogEntry[]>([]);
  const [webhookLogMetrics, setWebhookLogMetrics] = useState<WebhookLogMetrics | null>(null);
  const [webhookLogsLoading, setWebhookLogsLoading] = useState(false);
  const [webhookLogDirection, setWebhookLogDirection] = useState<'all' | 'incoming' | 'outbound'>('all');
  const [webhookLogStatus, setWebhookLogStatus] = useState<'all' | 'success' | 'failed'>('all');
  const [webhookLogSearch, setWebhookLogSearch] = useState('');
  const [webhookLogLiveStream, setWebhookLogLiveStream] = useState(true);
  const [webhookLogLastSyncedAt, setWebhookLogLastSyncedAt] = useState<string | null>(null);

  const loadHosting = useCallback(async () => {
    setHostingLoading(true);
    try {
      const res = await apiFetch('/api/bot/hosting');
      if (res.ok) {
        const data = await res.json();
        if (data.hosting) {
          setHosting(data.hosting);
          setHostingSelectedMode(data.hosting.mode);
          if (!hostingBaseInitRef.current && data.hosting.publicBaseUrl) {
            setHostingBaseUrlInput(data.hosting.publicBaseUrl);
            hostingBaseInitRef.current = true;
          }
        }
      }
    } catch {
      // keep previous snapshot
    } finally {
      setHostingLoading(false);
    }
  }, []);

  const loadServerFiles = useCallback(async () => {
    setServerFilesLoading(true);
    try {
      const res = await apiFetch('/api/bot/server-files');
      if (res.ok) {
        const data = await res.json();
        setServerFiles(Array.isArray(data.files) ? data.files : []);
      }
    } catch {
      // keep previous list
    } finally {
      setServerFilesLoading(false);
    }
  }, []);

  const loadAnalytics = useCallback(async (days: '7' | '14' | '30' | 'all', isSilent = false) => {
    if (!isSilent) setAnalyticsLoading(true);
    try {
      const res = await apiFetch(`/api/bot/analytics?days=${days}`);
      if (res.ok) {
        const data = await res.json();
        if (data.analytics) {
          setAnalyticsData(data.analytics);
        }
      }
    } catch {
      // keep existing snapshot
    } finally {
      if (!isSilent) setAnalyticsLoading(false);
    }
  }, []);

  const handleSyncSubscribers = useCallback(async () => {
    setActionBusy('sync-subscribers');
    try {
      const res = await apiFetch('/api/bot/analytics/sync-subscribers', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ days: analyticsRange }),
      });
      const data = await res.json();
      if (data?.analytics) {
        setAnalyticsData(data.analytics);
      }
      if (data?.success) {
        onShowToast(
          'success',
          'Subscribers Synced',
          `Recorded ${data.snapshot?.totalSubscribers?.toLocaleString() ?? 0} subscribers across ${data.syncedChannels}/${data.totalChannels} channel(s).`
        );
      } else {
        onShowToast(
          'warning',
          'Subscriber Sync Blocked',
          data?.error || 'Telegram rejected getChatMemberCount — verify your bot token and channel admin access.'
        );
      }
    } catch (err: any) {
      onShowToast('error', 'Sync Failed', err?.message || 'Could not reach server to sync channel subscribers.');
    } finally {
      setActionBusy(null);
    }
  }, [analyticsRange, onShowToast]);

  const loadOverview = useCallback(async (isSilent = false) => {
    if (!isSilent) setRefreshing(true);
    try {
      const res = await apiFetch('/api/bot/overview');
      if (res.ok) {
        const data: OverviewData = await res.json();
        setOverview(data);
        if (data.analytics && analyticsRange === '14') {
          setAnalyticsData(data.analytics);
        }

        if (!profileInitializedRef.current && data.botProfile) {
          setProfileName(data.botProfile.name || data.botProfile.firstName || '');
          setProfileShortDesc(data.botProfile.shortDescription || '');
          setProfileDesc(data.botProfile.description || '');
          profileInitializedRef.current = true;
        }
        if (!webhookInitRef.current) {
          setWebhookInput(data.config.webhookUrl || '');
          webhookInitRef.current = true;
        }
        setLocalApiInput((prev) => (prev === '' && data.config.localApiServerUrl ? data.config.localApiServerUrl : prev));
        setPrimaryChatInput((prev) => (prev === '' && data.config.chatId ? data.config.chatId : prev));
        if (!autoUploadQualityInitRef.current && data.config.autoUploadQuality) {
          const normQ = (['360p', '480p', '720p', '1080p', 'best'].includes(data.config.autoUploadQuality)
            ? data.config.autoUploadQuality
            : '360p') as '360p' | '480p' | '720p' | '1080p' | 'best';
          setAutoUploadTestQuality(normQ);
          setPostQuality(normQ);
          autoUploadQualityInitRef.current = true;
        }
      }
    } catch {
      // silent retry on poll
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [analyticsRange]);

  const loadCommands = useCallback(async () => {
    try {
      const res = await apiFetch('/api/bot/commands');
      if (res.ok) {
        const data = await res.json();
        setSlashCommands(Array.isArray(data.commands) ? data.commands : []);
        setCommandsLoaded(true);
      }
    } catch {}
  }, []);

  useEffect(() => {
    loadOverview();
  }, [loadOverview]);

  useEffect(() => {
    if (activeTab === 'analytics') {
      loadAnalytics(analyticsRange);
    }
  }, [activeTab, analyticsRange, loadAnalytics]);

  useEffect(() => {
    if (activeTab === 'broadcast' && !commandsLoaded) {
      loadCommands();
    }
  }, [activeTab, commandsLoaded, loadCommands]);

  useEffect(() => {
    if (activeTab === 'post' && postSourceMode === 'server') {
      loadServerFiles();
    }
  }, [activeTab, postSourceMode, loadServerFiles]);

  useEffect(() => {
    if (activeTab === 'hosting') {
      loadHosting();
    }
  }, [activeTab, loadHosting]);

  const handleRunAutoUploadTest = useCallback(
    async (mode: 'diagnostic' | 'live_video' | 'live_message', isSilent = false) => {
      if (!isSilent) setActionBusy(`auto-upload-${mode}`);
      try {
        const res = await apiFetch('/api/bot/auto-upload-test', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            mode,
            quality: autoUploadTestQuality,
            targetChats: autoUploadTestTargetChats.length > 0 ? autoUploadTestTargetChats : undefined,
          }),
        });
        const data: AutoUploadTestReport = await res.json();
        if (res.ok && data?.readiness) {
          setAutoUploadTestReport(data);
          if (!isSilent) {
            if (mode === 'diagnostic') {
              if (data.readiness.overallStatus === 'ready') {
                onShowToast('success', 'Auto-Upload System Ready', 'All 4 auto-upload pipeline stages passed.');
              } else if (data.readiness.overallStatus === 'degraded') {
                onShowToast('warning', 'System Degraded', 'Check warning stages in Auto-Upload System diagnostics.');
              } else {
                onShowToast('error', 'Pipeline Blocked', 'One or more required auto-upload stages failed.');
              }
            } else if (data.liveTest?.success) {
              onShowToast('success', 'Live Upload Test Passed', data.liveTest.message);
              loadOverview(true);
            } else {
              onShowToast('error', 'Live Upload Test Failed', data.liveTest?.message || 'Test upload could not complete.');
            }
          }
        } else if (!isSilent) {
          onShowToast('error', 'Auto-Upload Test Error', (data as any)?.error || 'Diagnostic request failed.');
        }
      } catch (err: any) {
        if (!isSilent) {
          onShowToast('error', 'Auto-Upload Test Error', err.message || 'Network failure');
        }
      } finally {
        if (!isSilent) setActionBusy(null);
      }
    },
    [autoUploadTestQuality, autoUploadTestTargetChats, loadOverview, onShowToast]
  );

  const handleScanBotToken = useCallback(
    async (opts?: { useSavedToken?: boolean; saveIfValid?: boolean; silent?: boolean }) => {
      if (!opts?.silent) {
        setActionBusy(opts?.saveIfValid ? 'scan-and-save-token' : 'scan-token');
      }
      try {
        const res = await apiFetch('/api/bot/scan-token', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            botToken: opts?.useSavedToken ? '' : botTokenInput.trim(),
            localApiServerUrl: localApiInput.trim() || undefined,
            saveIfValid: Boolean(opts?.saveIfValid),
            includeChannels: true,
          }),
        });
        const data: BotTokenScanReport = await res.json();
        setTokenScanReport(data);

        if (data?.tokenValid && data?.profile) {
          setProfileName(data.profile.name || data.botInfo?.firstName || '');
          setProfileShortDesc(data.profile.shortDescription || '');
          setProfileDesc(data.profile.description || '');
        }

        if (data?.saved) {
          setBotTokenInput('');
          await Promise.all([loadOverview(true), onRefreshTelegramConfig()]);
          handleRunAutoUploadTest('diagnostic', true);
        }

        if (!opts?.silent) {
          if (data?.tokenValid) {
            const botHandleLabel = data.summary.username
              ? `@${data.summary.username}`
              : `Bot #${data.summary.botId || data.tokenMeta.botId || ''}`;
            onShowToast(
              'success',
              data.saved ? 'Token Scanned & Saved' : 'Bot Token Scan Complete',
              `Authenticated ${botHandleLabel} · ${data.summary.postReadyChannels}/${data.summary.totalChannels} channel(s) ready to post.`
            );
          } else if (data?.tokenMeta?.validFormat) {
            onShowToast(
              'warning',
              'Token Rejected by Telegram',
              data.telegramError || 'Bot token format is valid, but Telegram API returned Unauthorized.'
            );
          } else {
            onShowToast(
              'error',
              'Invalid Bot Token Format',
              data.telegramError || data.tokenMeta?.error || 'Expected a valid @BotFather token.'
            );
          }
        }
      } catch (err: any) {
        if (!opts?.silent) {
          onShowToast('error', 'Token Scan Failed', err?.message || 'Could not reach Bot Scan endpoint.');
        }
      } finally {
        if (!opts?.silent) setActionBusy(null);
      }
    },
    [botTokenInput, localApiInput, loadOverview, onRefreshTelegramConfig, handleRunAutoUploadTest, onShowToast]
  );

  const loadBotUsers = useCallback(async (isSilent = false) => {
    if (!isSilent) setBotUsersLoading(true);
    try {
      const res = await apiFetch('/api/bot/users');
      if (res.ok) {
        const data = await res.json();
        setBotUsers(Array.isArray(data.users) ? data.users : []);
      }
    } catch {
      // preserve current user list on transient failures
    } finally {
      if (!isSilent) setBotUsersLoading(false);
    }
  }, []);

  const handleAddBotUser = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newBotUserChatId.trim()) return;
    setActionBusy('add-bot-user');
    try {
      const res = await apiFetch('/api/bot/users/add', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          chatId: newBotUserChatId.trim(),
          displayName: newBotUserName.trim() || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        onShowToast('error', 'Add User Failed', data.error || 'Could not add bot user contact.');
      } else {
        setBotUsers(Array.isArray(data.users) ? data.users : []);
        setNewBotUserChatId('');
        setNewBotUserName('');
        onShowToast('success', 'Bot User Saved', data.message || 'Recipient added to bot SMS directory.');
      }
    } catch (err: any) {
      onShowToast('error', 'Add User Error', err?.message || 'Request failed');
    } finally {
      setActionBusy(null);
    }
  };

  const handleDeleteBotUser = async (chatId: string) => {
    setActionBusy(`del-user-${chatId}`);
    try {
      const res = await apiFetch(`/api/bot/users/${encodeURIComponent(chatId)}`, { method: 'DELETE' });
      const data = await res.json();
      if (res.ok && Array.isArray(data.users)) {
        setBotUsers(data.users);
        setSmsSelectedTargets((prev) => prev.filter((id) => id.toLowerCase() !== chatId.toLowerCase()));
      }
    } finally {
      setActionBusy(null);
    }
  };

  const handleSendUserSms = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!smsText.trim()) return;
    setActionBusy('send-user-sms');
    setSmsResults([]);
    setSmsSummaryMsg(null);
    try {
      const res = await apiFetch('/api/bot/send-user-sms', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          botToken: botTokenInput.trim() || undefined,
          localApiServerUrl: localApiInput.trim() || undefined,
          targets: smsSelectedTargets,
          rawTargets: smsRawTargets,
          sendToAllKnownUsers: smsSendToAllUsers,
          text: smsText.trim(),
          parseMode: smsParseMode,
          disableNotification: smsSilent,
          disableWebPagePreview: smsDisablePreview,
          buttonText: smsBtnText.trim() || undefined,
          buttonUrl: smsBtnUrl.trim() || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        onShowToast('error', 'Bot SMS Blocked', data.error || 'Provide valid recipients and bot token.');
        setSmsSummaryMsg(data.error || 'Delivery aborted.');
      } else {
        setSmsResults(Array.isArray(data.results) ? data.results : []);
        setSmsSummaryMsg(data.message || null);
        if (data.success) {
          onShowToast('success', 'Bot SMS Delivered', data.message || `Sent to ${data.successCount} user(s).`);
        } else {
          onShowToast('warning', 'Bot SMS Rejected', data.message || 'Telegram rejected message delivery.');
        }
      }
    } catch (err: any) {
      onShowToast('error', 'SMS Request Error', err?.message || 'Failed to reach server.');
    } finally {
      setActionBusy(null);
    }
  };

  useEffect(() => {
    if (activeTab === 'controls' && autoUploadTestReport === null) {
      handleRunAutoUploadTest('diagnostic', true);
    }
    if ((activeTab === 'controls' || activeTab === 'audience') && !tokenAutoScanInitRef.current) {
      tokenAutoScanInitRef.current = true;
      handleScanBotToken({ useSavedToken: true, silent: true });
    }
    if (activeTab === 'audience') {
      loadBotUsers(true);
    }
  }, [activeTab, autoUploadTestReport, handleRunAutoUploadTest, handleScanBotToken, loadBotUsers]);

  const loadWebhookLogs = useCallback(
    async (isSilent = false) => {
      if (!isSilent) setWebhookLogsLoading(true);
      try {
        const params = new URLSearchParams({
          direction: webhookLogDirection,
          status: webhookLogStatus,
          limit: '120',
        });
        if (webhookLogSearch.trim()) {
          params.set('search', webhookLogSearch.trim());
        }
        const res = await apiFetch(`/api/bot/webhook-logs?${params.toString()}`);
        if (res.ok) {
          const data = await res.json();
          setWebhookLogs(Array.isArray(data.logs) ? data.logs : []);
          if (data.metrics) setWebhookLogMetrics(data.metrics);
          setWebhookLogLastSyncedAt(data.serverTime || new Date().toISOString());
        }
      } catch {
        // retain current log buffer on transient errors
      } finally {
        if (!isSilent) setWebhookLogsLoading(false);
      }
    },
    [webhookLogDirection, webhookLogStatus, webhookLogSearch]
  );

  const handleTestIncomingWebhook = async () => {
    setActionBusy('webhook-test-incoming');
    try {
      const res = await apiFetch('/api/bot/webhook/test-incoming', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: '/status' }),
      });
      const data = await res.json();
      if (!res.ok) {
        onShowToast('error', 'Webhook Probe Failed', data.error || 'Could not trigger test update.');
      } else {
        onShowToast('success', 'Incoming Webhook Logged', data.message || 'Simulated /status update recorded.');
        await Promise.all([loadWebhookLogs(true), loadOverview(true)]);
      }
    } catch (err: any) {
      onShowToast('error', 'Webhook Probe Error', err.message || 'Request failed');
    } finally {
      setActionBusy(null);
    }
  };

  const handleClearWebhookLogs = async () => {
    setActionBusy('clear-webhook-logs');
    try {
      const res = await apiFetch('/api/bot/webhook-logs', { method: 'DELETE' });
      if (res.ok) {
        setWebhookLogs([]);
        await Promise.all([loadWebhookLogs(true), loadOverview(true)]);
        onShowToast('info', 'Webhook Stream Cleared', 'Cleared stored webhook and Bot API logs.');
      }
    } catch (err: any) {
      onShowToast('error', 'Clear Failed', err.message);
    } finally {
      setActionBusy(null);
    }
  };

  useEffect(() => {
    if (activeTab === 'gateway') {
      loadWebhookLogs();
    }
  }, [activeTab, loadWebhookLogs]);

  // Real-time stream polling while viewing Webhook & Logs tab
  useEffect(() => {
    if (activeTab !== 'gateway' || !webhookLogLiveStream) return;
    const timer = setInterval(() => {
      loadWebhookLogs(true);
    }, 2500);
    return () => clearInterval(timer);
  }, [activeTab, webhookLogLiveStream, loadWebhookLogs]);

  // Fast background polling while active tasks/uploads exist or user is inspecting queue or analytics
  useEffect(() => {
    const hasLiveWork =
      overview?.queue.some(
        (t) =>
          t.status === 'downloading' ||
          t.status === 'processing' ||
          t.status === 'queued' ||
          t.telegramUploading
      ) ||
      activeTab === 'queue' ||
      activeTab === 'analytics' ||
      Boolean(activeBotPostTaskId);

    const interval = setInterval(() => {
      loadOverview(true);
      if (activeTab === 'analytics') {
        loadAnalytics(analyticsRange, true);
      }
    }, hasLiveWork ? 2500 : 10000);

    return () => clearInterval(interval);
  }, [overview?.queue, activeTab, analyticsRange, activeBotPostTaskId, loadOverview, loadAnalytics]);

  const updateMasterSwitch = async (patch: Record<string, any>, label: string) => {
    setActionBusy(label);
    try {
      const res = await apiFetch('/api/bot/master-switch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      });
      const data = await res.json();
      if (!res.ok) {
        onShowToast('error', 'Bot Update Failed', data.error || 'Could not update bot setting.');
      } else {
        onShowToast('success', 'Bot Updated', data.message || 'Setting applied successfully.');
        await Promise.all([loadOverview(true), onRefreshTelegramConfig()]);
      }
    } catch (err: any) {
      onShowToast('error', 'Request Error', err.message);
    } finally {
      setActionBusy(null);
    }
  };

  const jumpToTokenInput = useCallback(() => {
    setActiveTab('controls');
    setTimeout(() => {
      const el = document.getElementById('bot-token-scan-input') as HTMLInputElement | null;
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'center' });
        el.focus();
      }
    }, 80);
  }, []);

  const handleRetryQueueAction = async (
    action: 'retry_all' | 'retry_one' | 'dismiss' | 'clear_all',
    retryId?: string
  ) => {
    setActionBusy(`retry-${action}-${retryId || 'all'}`);
    try {
      const res = await apiFetch('/api/bot/retry-queue', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, retryId }),
      });
      const data = await res.json();
      if (!res.ok) {
        onShowToast('error', 'Retry Queue Error', data.error || 'Could not process retry action.');
      } else {
        onShowToast(
          data.success ? 'success' : 'warning',
          action === 'dismiss' || action === 'clear_all' ? 'Retry Queue Updated' : 'Auto-Retry Complete',
          data.message || 'Retry queue updated.'
        );
        await loadOverview(true);
      }
    } catch (err: any) {
      onShowToast('error', 'Retry Queue Error', err.message);
    } finally {
      setActionBusy(null);
    }
  };

  const handleSaveCredentials = async (e: React.FormEvent) => {
    e.preventDefault();
    setActionBusy('credentials');
    try {
      const payload: Record<string, any> = {
        localApiServerUrl: localApiInput.trim(),
      };
      if (botTokenInput.trim()) payload.botToken = botTokenInput.trim();
      if (primaryChatInput.trim()) payload.chatId = primaryChatInput.trim();

      const res = await apiFetch('/api/telegram/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) {
        onShowToast('error', 'Save Failed', data.error || 'Failed to save credentials.');
      } else {
        setBotTokenInput('');
        onShowToast(data.isWarning ? 'warning' : 'success', 'Credentials Saved', data.message || 'Bot credentials updated.');
        await Promise.all([loadOverview(true), onRefreshTelegramConfig()]);
      }
    } catch (err: any) {
      onShowToast('error', 'Save Error', err.message);
    } finally {
      setActionBusy(null);
    }
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setActionBusy('profile');
    try {
      const res = await apiFetch('/api/bot/profile', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: profileName,
          shortDescription: profileShortDesc,
          description: profileDesc,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        onShowToast('error', 'Profile Update Failed', data.error || 'Telegram rejected profile change.');
      } else {
        onShowToast('success', 'Bot Profile Updated', data.message || 'Updated bot name and descriptions on Telegram.');
        loadOverview(true);
      }
    } catch (err: any) {
      onShowToast('error', 'Profile Error', err.message);
    } finally {
      setActionBusy(null);
    }
  };

  const handleCheckChannelAdmin = async (chatId?: string) => {
    setActionBusy(chatId ? `check-${chatId}` : 'check-all');
    try {
      const res = await apiFetch('/api/bot/check-channel-admin', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(chatId ? { chatId } : {}),
      });
      const data = await res.json();
      if (res.ok && Array.isArray(data.checks)) {
        setAdminChecks((prev) => {
          const next = { ...prev };
          for (const c of data.checks) {
            next[c.chatId.toLowerCase()] = c;
          }
          return next;
        });
        onShowToast('info', 'Permissions Verified', `Checked ${data.checks.length} channel(s) against Telegram API.`);
        loadOverview(true);
      } else {
        onShowToast('error', 'Verification Failed', data.error || 'Could not inspect channel permissions.');
      }
    } catch (err: any) {
      onShowToast('error', 'Verification Error', err.message);
    } finally {
      setActionBusy(null);
    }
  };

  const handleAddChannel = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newChannelInput.trim()) return;
    setActionBusy('add-channel');
    try {
      const res = await apiFetch('/api/telegram/channels/add', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          channel: newChannelInput.trim(),
          channelTitle: newChannelTitle.trim() || undefined,
          botToken: newChannelBotToken.trim() || undefined,
          customCaption: newChannelCaption.trim() || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        onShowToast('error', 'Add Channel Failed', data.error || 'Could not add channel.');
      } else {
        setNewChannelInput('');
        setNewChannelTitle('');
        setNewChannelBotToken('');
        setNewChannelCaption('');
        setShowAddChannel(false);
        onShowToast('success', 'Channel Added', data.message || 'Channel added to broadcast list.');
        await Promise.all([loadOverview(true), onRefreshTelegramConfig()]);
      }
    } catch (err: any) {
      onShowToast('error', 'Error', err.message);
    } finally {
      setActionBusy(null);
    }
  };

  const handleToggleChannel = async (ch: ChannelEntry) => {
    setActionBusy(`toggle-${ch.chatId}`);
    try {
      const res = await apiFetch('/api/telegram/channels/toggle', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ chatId: ch.chatId, enabled: ch.enabled === false }),
      });
      if (res.ok) {
        await Promise.all([loadOverview(true), onRefreshTelegramConfig()]);
      }
    } finally {
      setActionBusy(null);
    }
  };

  const handleSaveChannelEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingChannel) return;
    setActionBusy('save-channel-edit');
    try {
      const res = await apiFetch('/api/telegram/channels/update', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          chatId: editingChannel.chatId,
          channelTitle: editTitle,
          botToken: editBotToken,
          customCaption: editCaption,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        onShowToast('error', 'Update Failed', data.error || 'Could not update channel settings.');
      } else {
        setEditingChannel(null);
        onShowToast('success', 'Channel Updated', data.message || 'Channel settings saved.');
        await Promise.all([loadOverview(true), onRefreshTelegramConfig()]);
      }
    } catch (err: any) {
      onShowToast('error', 'Error', err.message);
    } finally {
      setActionBusy(null);
    }
  };

  const handleRemoveChannel = async (chatId: string) => {
    setActionBusy(`remove-${chatId}`);
    try {
      const res = await apiFetch('/api/telegram/channels/remove', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ chatId }),
      });
      const data = await res.json();
      if (!res.ok) {
        onShowToast('error', 'Remove Failed', data.error || 'Cannot remove channel.');
      } else {
        onShowToast('info', 'Channel Removed', data.message || `Removed ${chatId}.`);
        await Promise.all([loadOverview(true), onRefreshTelegramConfig()]);
      }
    } finally {
      setActionBusy(null);
    }
  };

  const handleTestBroadcastAll = async () => {
    setActionBusy('test-all');
    try {
      const res = await apiFetch('/api/telegram/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ allChannels: true }),
      });
      const data = await res.json();
      if (data.success) {
        onShowToast('success', 'Test Broadcast Sent', data.message || 'Sent test message to active channels.');
      } else {
        onShowToast('error', 'Test Broadcast Failed', data.message || data.error || 'Delivery failed.');
      }
    } catch (err: any) {
      onShowToast('error', 'Error', err.message);
    } finally {
      setActionBusy(null);
    }
  };

  const handleSendCustomBroadcast = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!broadcastText.trim()) return;
    setActionBusy('broadcast');
    setBroadcastResults([]);
    try {
      const res = await apiFetch('/api/bot/broadcast-message', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          text: broadcastText,
          parseMode: broadcastParseMode,
          disableWebPagePreview: broadcastDisablePreview,
          disableNotification: broadcastSilent,
          targetChats: broadcastSelectedChats.length > 0 ? broadcastSelectedChats : undefined,
          buttonText: broadcastBtnText.trim() || undefined,
          buttonUrl: broadcastBtnUrl.trim() || undefined,
        }),
      });
      const data = await res.json();
      if (Array.isArray(data.results)) {
        setBroadcastResults(data.results);
      }
      if (res.ok && data.success) {
        onShowToast('success', 'Broadcast Delivered', data.message || 'Message delivered to channels.');
      } else {
        onShowToast('error', 'Broadcast Failed', data.message || data.error || 'Could not send message.');
      }
    } catch (err: any) {
      onShowToast('error', 'Broadcast Error', err.message);
    } finally {
      setActionBusy(null);
    }
  };

  const handleBotPostUrl = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!postUrl.trim()) return;
    setActionBusy('bot-post-url');
    setPostResults([]);
    setPostSummaryMsg(null);
    try {
      const res = await apiFetch('/api/bot/post-url', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          url: postUrl.trim(),
          quality: postQuality,
          format: postFormat,
          caption: postCaption.trim() || undefined,
          targetChats: postSelectedChats.length > 0 ? postSelectedChats : undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        onShowToast('error', 'Bot Post Failed', data.error || 'Could not start download & post.');
      } else {
        setActiveBotPostTaskId(data.taskId || null);
        setPostSummaryMsg(data.message || 'Download & Telegram auto-post queued.');
        onShowToast('success', 'Bot Post Started', 'Downloading media and publishing directly to Telegram...');
        setPostUrl('');
        loadOverview(true);
      }
    } catch (err: any) {
      onShowToast('error', 'Bot Post Error', err.message);
    } finally {
      setActionBusy(null);
    }
  };

  const handleAddPostFiles = useCallback((fileList: FileList | File[] | null) => {
    if (!fileList) return;
    const incoming = Array.from(fileList);
    if (incoming.length === 0) return;
    setPostFiles((prev) => {
      const seen = new Set(prev.map((f) => `${f.name}-${f.size}-${f.lastModified}`));
      const next = [...prev];
      for (const f of incoming) {
        const key = `${f.name}-${f.size}-${f.lastModified}`;
        if (!seen.has(key)) {
          seen.add(key);
          next.push(f);
        }
      }
      return next;
    });
  }, []);

  const handleRemovePostFile = useCallback((index: number) => {
    setPostFiles((prev) => prev.filter((_, idx) => idx !== index));
  }, []);

  const handleBotPostFile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (postFiles.length === 0) return;
    setActionBusy('bot-post-file');
    setPostResults([]);
    setPostSummaryMsg(null);

    const aggregatedResults: BotPostResultItem[] = [];
    let succeededFiles = 0;
    let lastErrorMsg = '';

    try {
      for (let i = 0; i < postFiles.length; i++) {
        const file = postFiles[i];
        setBatchUploadProgress({
          current: i + 1,
          total: postFiles.length,
          filename: file.name,
        });

        const form = new FormData();
        form.append('file', file);
        form.append('postAs', postFileAs);
        if (postCaption.trim()) form.append('caption', postCaption.trim());
        if (postSelectedChats.length > 0) {
          form.append('targetChats', JSON.stringify(postSelectedChats));
        }

        const res = await apiFetch('/api/bot/post-file', {
          method: 'POST',
          body: form,
        });
        const data = await res.json();
        if (Array.isArray(data.results)) {
          aggregatedResults.push(...data.results);
        }
        if (res.ok && data.success) {
          succeededFiles++;
        } else {
          lastErrorMsg = data.message || data.error || 'Telegram rejected the upload.';
        }
      }

      setPostResults(aggregatedResults);
      const summaryText =
        succeededFiles === postFiles.length
          ? `Uploaded ${succeededFiles}/${postFiles.length} file(s) to Telegram channels.`
          : `Uploaded ${succeededFiles}/${postFiles.length} file(s). ${lastErrorMsg}`;
      setPostSummaryMsg(summaryText);

      if (succeededFiles > 0) {
        onShowToast('success', 'Video Posted via Bot', summaryText);
        if (succeededFiles === postFiles.length) {
          setPostFiles([]);
          if (postFileInputRef.current) postFileInputRef.current.value = '';
        }
        loadOverview(true);
      } else {
        onShowToast('error', 'Upload Failed', lastErrorMsg || 'Could not post video via bot.');
      }
    } catch (err: any) {
      onShowToast('error', 'Upload Error', err.message);
    } finally {
      setBatchUploadProgress(null);
      setActionBusy(null);
    }
  };

  const handleBotPostServerFile = async (filename: string) => {
    setActionBusy(`bot-post-srv-${filename}`);
    setPostResults([]);
    setPostSummaryMsg(null);
    try {
      const res = await apiFetch('/api/bot/post-server-file', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          filename,
          caption: postCaption.trim() || undefined,
          targetChats: postSelectedChats.length > 0 ? postSelectedChats : undefined,
        }),
      });
      const data = await res.json();
      if (Array.isArray(data.results)) setPostResults(data.results);
      setPostSummaryMsg(data.message || data.error || null);
      if (res.ok && data.success) {
        onShowToast('success', 'Posted to Channels', data.message || `Posted ${filename}.`);
        loadOverview(true);
      } else {
        onShowToast('error', 'Post Failed', data.message || data.error || 'Could not post server file.');
      }
    } catch (err: any) {
      onShowToast('error', 'Server Post Error', err.message);
    } finally {
      setActionBusy(null);
    }
  };

  const handleSaveCommands = async () => {
    setActionBusy('save-commands');
    try {
      const res = await apiFetch('/api/bot/commands', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ commands: slashCommands }),
      });
      const data = await res.json();
      if (!res.ok) {
        onShowToast('error', 'Command Update Failed', data.error || 'Could not update bot commands.');
      } else {
        setSlashCommands(data.commands || []);
        onShowToast('success', 'Bot Commands Updated', data.message || 'Saved commands to Telegram.');
      }
    } catch (err: any) {
      onShowToast('error', 'Error', err.message);
    } finally {
      setActionBusy(null);
    }
  };

  const handleSaveWebhook = async (remove = false) => {
    setActionBusy(remove ? 'delete-webhook' : 'save-webhook');
    try {
      const res = await apiFetch('/api/bot/webhook', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          url: remove ? '' : webhookInput.trim(),
          secretToken: webhookSecret.trim() || undefined,
          dropPendingUpdates,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        onShowToast('error', 'Webhook Failed', data.error || 'Could not update webhook.');
      } else {
        if (remove) setWebhookInput('');
        onShowToast('success', 'Webhook Updated', data.message || 'Webhook state updated.');
        loadOverview(true);
      }
    } catch (err: any) {
      onShowToast('error', 'Webhook Error', err.message);
    } finally {
      setActionBusy(null);
    }
  };

  const handleApplyHostingMode = async (modeToApply: 'webhook' | 'polling' | 'standby') => {
    setActionBusy(`hosting-${modeToApply}`);
    try {
      const res = await apiFetch('/api/bot/hosting/mode', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode: modeToApply,
          customBaseUrl: hostingBaseUrlInput.trim() || undefined,
          secretToken: hostingSecretInput.trim() || undefined,
          dropPendingUpdates: hostingDropPending,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        onShowToast('error', 'Hosting Update Failed', data.error || 'Could not switch bot hosting mode.');
      } else {
        if (data.hosting) setHosting(data.hosting);
        onShowToast('success', 'Hosting Mode Updated', data.message || `Bot switched to ${modeToApply}.`);
        await Promise.all([loadOverview(true), onRefreshTelegramConfig()]);
      }
    } catch (err: any) {
      onShowToast('error', 'Hosting Request Error', err.message);
    } finally {
      setActionBusy(null);
    }
  };

  const handleHostingPingCheck = async () => {
    setActionBusy('hosting-ping');
    try {
      const res = await apiFetch('/api/bot/hosting/ping', { method: 'POST' });
      const data = await res.json();
      if (data.hosting) setHosting(data.hosting);
      setHostingPingReport({
        serverOk: Boolean(data.serverOk),
        telegramReachable: Boolean(data.telegramReachable),
        telegramPingMs: Number(data.telegramPingMs || 0),
        telegramError: data.telegramError || null,
        webhookInfo: data.webhookInfo || null,
        checkedAt: new Date().toISOString(),
      });
      if (data.telegramReachable) {
        onShowToast('success', 'Host & Bot Online', `Server healthy · Telegram responded in ${data.telegramPingMs}ms.`);
      } else {
        onShowToast('warning', 'Server Online · Bot Token Notice', data.telegramError || 'Server running; Telegram needs valid bot token.');
      }
    } catch (err: any) {
      onShowToast('error', 'Health Probe Error', err.message);
    } finally {
      setActionBusy(null);
    }
  };

  const handleGenerateHostingSecret = () => {
    const bytes = new Uint8Array(16);
    crypto.getRandomValues(bytes);
    const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
    setHostingSecretInput(hex);
  };

  const handleCopyText = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      onShowToast('info', 'Copied', `${label} copied to clipboard.`);
    } catch {
      onShowToast('error', 'Copy Failed', 'Clipboard permission unavailable.');
    }
  };

  const handleDownloadBlueprint = (filename: string, content: string) => {
    const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
    onShowToast('info', 'Config Downloaded', `Saved ${filename}.`);
  };

  const handleQueueAction = async (taskId: string, action: 'cancel' | 'pause' | 'resume' | 'retry_telegram' | 'clear_finished') => {
    setActionBusy(`q-${action}-${taskId}`);
    try {
      const res = await apiFetch('/api/bot/queue-action', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ taskId, action }),
      });
      const data = await res.json();
      if (!res.ok) {
        onShowToast('error', 'Queue Action Failed', data.error || 'Operation failed.');
      } else {
        onShowToast('info', 'Queue Updated', data.message || 'Updated task.');
        loadOverview(true);
      }
    } finally {
      setActionBusy(null);
    }
  };

  const handleToggleWatcher = async (w: WatcherSummary) => {
    setActionBusy(`w-toggle-${w.id}`);
    try {
      const nextStatus = w.status === 'active' ? 'paused' : 'active';
      const res = await apiFetch(`/api/crawler/watchers/${w.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: nextStatus }),
      });
      if (res.ok) {
        onShowToast('info', 'Watcher Updated', `${w.name} is now ${nextStatus}.`);
        loadOverview(true);
      }
    } finally {
      setActionBusy(null);
    }
  };

  const handleScanWatcherNow = async (w: WatcherSummary) => {
    setActionBusy(`w-scan-${w.id}`);
    try {
      const res = await apiFetch(`/api/crawler/watchers/${w.id}/scan`, { method: 'POST' });
      const data = await res.json();
      if (res.ok) {
        onShowToast('success', 'Scan Triggered', `${w.name}: found ${data.newVideosFound ?? 0} new video(s).`);
        loadOverview(true);
      } else {
        onShowToast('error', 'Scan Error', data.error || 'Failed to scan.');
      }
    } finally {
      setActionBusy(null);
    }
  };

  const handleExportBackup = async () => {
    setActionBusy('backup');
    try {
      const res = await apiFetch('/api/telegram/backup');
      if (res.ok) {
        const data = await res.json();
        const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `fluxload-bot-backup-${new Date().toISOString().slice(0, 10)}.json`;
        a.click();
        URL.revokeObjectURL(url);
        onShowToast('success', 'Backup Exported', 'Downloaded bot configuration and upload logs.');
      }
    } finally {
      setActionBusy(null);
    }
  };

  const handleImportBackup = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setActionBusy('restore');
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      const res = await apiFetch('/api/telegram/restore', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(parsed),
      });
      const data = await res.json();
      if (res.ok) {
        onShowToast('success', 'Backup Restored', data.message || 'Restored bot configuration.');
        await Promise.all([loadOverview(true), onRefreshTelegramConfig()]);
      } else {
        onShowToast('error', 'Restore Failed', data.error || 'Invalid backup file.');
      }
    } catch (err: any) {
      onShowToast('error', 'Invalid JSON', err.message);
    } finally {
      setActionBusy(null);
      if (restoreFileInputRef.current) restoreFileInputRef.current.value = '';
    }
  };

  const handleClearHistory = async () => {
    setActionBusy('clear-history');
    try {
      const res = await apiFetch('/api/telegram/history', { method: 'DELETE' });
      if (res.ok) {
        onShowToast('info', 'History Cleared', 'Cleared all Telegram upload logs.');
        loadOverview(true);
      }
    } finally {
      setActionBusy(null);
    }
  };

  const cfg = overview?.config;
  const botUsername = cfg?.botUsername || telegramConfig?.botUsername || 'black_world722_bot';
  const channels = overview?.channels || telegramConfig?.channels || [];
  const activeChannelCount = channels.filter((c) => c.enabled !== false).length;
  const activeDownloadsCount = overview?.queue.filter((q) => q.status === 'downloading' || q.status === 'processing' || q.status === 'queued').length || 0;
  const activeUploadsCount = overview?.queue.filter((q) => q.telegramUploading).length || 0;
  const activeWatchersCount = overview?.watchers.filter((w) => w.status === 'active').length || 0;
  const filteredHistory = (overview?.history || []).filter((h) => {
    if (!historyFilter.trim()) return true;
    const q = historyFilter.toLowerCase();
    return (
      (h.title || '').toLowerCase().includes(q) ||
      (h.targetChat || '').toLowerCase().includes(q) ||
      (h.channelTitle || '').toLowerCase().includes(q)
    );
  });

  const retryItems = overview?.retryQueue || [];
  const retryCount = retryItems.length;

  const activeGroup: PrimaryTabGroup =
    activeTab === 'post' || activeTab === 'queue'
      ? 'post_queue'
      : activeTab === 'controls' || activeTab === 'hosting'
      ? 'setup'
      : activeTab === 'channels' || activeTab === 'audience'
      ? 'channels_audience'
      : activeTab === 'broadcast' || activeTab === 'gateway'
      ? 'broadcast_logs'
      : 'analytics';

  const navTabs: Array<{
    group: PrimaryTabGroup;
    defaultTab: BotTab;
    label: string;
    icon: React.ReactNode;
    subTabs: Array<{ id: BotTab; label: string }>;
  }> = [
    {
      group: 'post_queue',
      defaultTab: 'post',
      label: retryCount > 0 ? `Post & Queue (${activeDownloadsCount + activeUploadsCount + retryCount})` : `Post & Queue`,
      icon: <Send className="w-3.5 h-3.5 shrink-0" />,
      subTabs: [
        { id: 'post', label: 'Bot to Post' },
        { id: 'queue', label: retryCount > 0 ? `Active Queue & Retries (${retryCount} failed)` : `Active Queue (${activeDownloadsCount + activeUploadsCount})` },
      ],
    },
    {
      group: 'setup',
      defaultTab: 'controls',
      label: 'Bot Setup & Token',
      icon: <Sliders className="w-3.5 h-3.5 shrink-0" />,
      subTabs: [
        { id: 'controls', label: 'Token, Auto-360p & Pipeline Test' },
        { id: 'hosting', label: 'Bot Hosting Mode' },
      ],
    },
    {
      group: 'channels_audience',
      defaultTab: 'channels',
      label: `Channels & Audience (${activeChannelCount}/${channels.length})`,
      icon: <Radio className="w-3.5 h-3.5 shrink-0" />,
      subTabs: [
        { id: 'channels', label: `Channels (${activeChannelCount}/${channels.length})` },
        { id: 'audience', label: 'Admins & User SMS' },
      ],
    },
    {
      group: 'broadcast_logs',
      defaultTab: 'broadcast',
      label: 'Broadcast & Logs',
      icon: <Terminal className="w-3.5 h-3.5 shrink-0" />,
      subTabs: [
        { id: 'broadcast', label: 'Broadcast & Commands' },
        { id: 'gateway', label: 'Webhook & Logs' },
      ],
    },
    {
      group: 'analytics',
      defaultTab: 'analytics',
      label: 'Analytics',
      icon: <BarChart3 className="w-3.5 h-3.5 shrink-0" />,
      subTabs: [],
    },
  ];
  const currentGroupMeta = navTabs.find((t) => t.group === activeGroup);

  const activeBotPostTask =
    overview?.queue.find((q) => q.id === activeBotPostTaskId) ||
    overview?.queue.find((q) => q.id.startsWith('botpost_')) ||
    null;

  const activeAnalytics = analyticsData || overview?.analytics || null;
  const filteredAnalyticsDeliveries = (activeAnalytics?.recentDeliveries || []).filter((item) => {
    if (analyticsStatusFilter !== 'all' && item.status !== analyticsStatusFilter) return false;
    if (
      analyticsChannelFilter !== 'all' &&
      item.targetChat.toLowerCase() !== analyticsChannelFilter.toLowerCase()
    ) {
      return false;
    }
    if (analyticsSearch.trim()) {
      const q = analyticsSearch.toLowerCase();
      return (
        (item.title || '').toLowerCase().includes(q) ||
        (item.targetChat || '').toLowerCase().includes(q) ||
        (item.error || '').toLowerCase().includes(q)
      );
    }
    return true;
  });

  return (
    <section aria-label="Bot Control Console" className="w-full space-y-4">
      {/* Top Action Header Bar */}
      <div className="bg-slate-900 border border-slate-800 rounded-xl p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="flex items-start sm:items-center gap-3.5 min-w-0">
          <button
            type="button"
            onClick={onBackToDownloads}
            className="px-3 py-2 bg-slate-950 hover:bg-slate-800 border border-slate-800 text-slate-300 hover:text-white rounded-lg text-xs font-semibold transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Back</span>
          </button>

          <div className="w-10 h-10 rounded-lg bg-slate-950 border border-slate-800 flex items-center justify-center text-cyan-400 shrink-0">
            <Bot className="w-5 h-5" />
          </div>

          <div className="min-w-0">
            <div className="flex items-center gap-2.5 flex-wrap">
              <h2 className="text-base sm:text-lg font-bold text-slate-100 tracking-tight truncate">
                Bot Control Console
              </h2>
              <span className="text-xs font-mono text-cyan-400 whitespace-nowrap">
                @{botUsername}
              </span>
              <span className="text-slate-600 text-xs">·</span>
              <span
                className={`text-xs font-semibold whitespace-nowrap ${
                  cfg?.botPaused
                    ? 'text-amber-400'
                    : overview?.healthy
                    ? 'text-emerald-400'
                    : 'text-rose-400'
                }`}
              >
                {cfg?.botPaused ? 'Master Paused' : overview?.healthy ? 'Online' : 'Degraded'}
              </span>
            </div>
            <p className="text-xs text-slate-400 mt-0.5 truncate">
              Unified control for master automation, multi-channel permissions, announcements, slash commands, queues, and webhooks
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 flex-wrap sm:flex-nowrap shrink-0">
          <button
            type="button"
            onClick={() => updateMasterSwitch({ botPaused: !cfg?.botPaused }, 'master-pause')}
            disabled={actionBusy !== null || !overview?.configured}
            className={`px-3.5 py-2 rounded-lg text-xs font-semibold border transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50 ${
              cfg?.botPaused
                ? 'bg-emerald-600 hover:bg-emerald-500 border-emerald-500 text-white'
                : 'bg-amber-500/15 hover:bg-amber-500/25 border-amber-500/40 text-amber-300'
            }`}
          >
            <Power className="w-3.5 h-3.5" />
            <span>{cfg?.botPaused ? 'Resume Bot' : 'Pause All Bot'}</span>
          </button>

          {onOpenAdsManager && (
            <button
              type="button"
              onClick={onOpenAdsManager}
              className="px-3 py-2 bg-slate-950 hover:bg-slate-800 border border-slate-800 text-slate-300 hover:text-white rounded-lg text-xs font-medium transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Megaphone className="w-3.5 h-3.5 text-amber-400" />
              <span>Ads</span>
            </button>
          )}

          {onOpenStickerMaker && (
            <button
              type="button"
              onClick={onOpenStickerMaker}
              className="px-3 py-2 bg-slate-950 hover:bg-slate-800 border border-slate-800 text-slate-300 hover:text-white rounded-lg text-xs font-medium transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Sparkles className="w-3.5 h-3.5 text-amber-400" />
              <span>Sticker Studio</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => loadOverview(false)}
            disabled={refreshing}
            className="px-3 py-2 bg-slate-950 hover:bg-slate-800 border border-slate-800 text-slate-300 hover:text-white rounded-lg text-xs font-medium transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin text-cyan-400' : ''}`} />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {/* 4-Column Telemetry KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <AnalyticsPulseCard
          tone={overview?.healthy ? 'emerald' : 'rose'}
          pulseKey={overview?.pingMs}
        >
          <div className="text-[11px] font-medium text-slate-400 uppercase tracking-wider">Gateway Latency</div>
          <div className="mt-1.5 flex items-baseline justify-between gap-2">
            <span className="text-xl font-bold font-mono tabular-nums text-slate-100">
              {overview ? <AnimatedCounter value={overview.pingMs} suffix=" ms" /> : '—'}
            </span>
            <span className={`text-xs font-medium ${overview?.healthy ? 'text-emerald-400' : 'text-rose-400'}`}>
              <AnimatedCounter value={overview?.rateLimit.safeHeadroomPercent ?? 100} suffix="% headroom" />
            </span>
          </div>
          <div className="mt-1 text-[11px] text-slate-500 font-mono truncate">
            {overview?.gatewayUrl || 'https://api.telegram.org'}
          </div>
        </AnalyticsPulseCard>

        <AnalyticsPulseCard
          tone="cyan"
          pulseKey={`${activeChannelCount}-${channels.length}`}
        >
          <div className="text-[11px] font-medium text-slate-400 uppercase tracking-wider">Broadcast Channels</div>
          <div className="mt-1.5 flex items-baseline justify-between gap-2">
            <span className="text-xl font-bold font-mono tabular-nums text-slate-100">
              <AnimatedCounter value={activeChannelCount} /> / <AnimatedCounter value={channels.length} />
            </span>
            <span className="text-xs font-medium text-cyan-400">
              {cfg?.autoSend !== false ? 'Auto-Post On' : 'Auto-Post Off'}
            </span>
          </div>
          <div className="mt-1 text-[11px] text-slate-500 truncate">
            Primary: {cfg?.chatId || '@FluxLoad'}
          </div>
        </AnalyticsPulseCard>

        <AnalyticsPulseCard
          tone={activeDownloadsCount + activeUploadsCount > 0 ? 'cyan' : 'slate'}
          pulseKey={`${activeDownloadsCount}-${activeUploadsCount}-${overview?.telegramQueueLength ?? 0}`}
        >
          <div className="text-[11px] font-medium text-slate-400 uppercase tracking-wider">Active Pipeline</div>
          <div className="mt-1.5 flex items-baseline justify-between gap-2">
            <span className="text-xl font-bold font-mono tabular-nums text-slate-100">
              <AnimatedCounter value={activeDownloadsCount} suffix=" DL" /> ·{' '}
              <AnimatedCounter value={activeUploadsCount} suffix=" UL" />
            </span>
            <span className="text-xs font-medium text-slate-400 font-mono tabular-nums">
              <AnimatedCounter value={overview?.telegramQueueLength ?? 0} suffix=" queued" />
            </span>
          </div>
          <div className="mt-1 text-[11px] text-slate-500 font-mono tabular-nums">
            Limit: {cfg?.removeSizeLimit !== false ? `${cfg?.maxUploadGb || 10} GB Ultra` : '50 MB Standard'}
          </div>
        </AnalyticsPulseCard>

        <AnalyticsPulseCard
          tone="indigo"
          pulseKey={`${overview?.history.length ?? 0}-${activeWatchersCount}-${overview?.commandListener.handledCount ?? 0}`}
        >
          <div className="text-[11px] font-medium text-slate-400 uppercase tracking-wider">Watchers & History</div>
          <div className="mt-1.5 flex items-baseline justify-between gap-2">
            <span className="text-xl font-bold font-mono tabular-nums text-slate-100">
              <AnimatedCounter value={overview?.history.length ?? 0} suffix=" posts" />
            </span>
            <span className="text-xs font-medium text-indigo-400 font-mono tabular-nums">
              <AnimatedCounter value={activeWatchersCount} />/
              <AnimatedCounter value={overview?.watchers.length ?? 0} suffix=" watchers" />
            </span>
          </div>
          <div className="mt-1 text-[11px] text-slate-500 font-mono tabular-nums">
            Cmd Listener:{' '}
            {overview?.healthy && overview?.commandListener.running
              ? `On (${overview.commandListener.handledCount})`
              : overview?.commandListener.lastError
              ? 'Auth Error'
              : 'Off'}
          </div>
        </AnalyticsPulseCard>
      </div>

      {/* Global Token Expiry & Reconnect Guidance Banner */}
      {overview?.authIssue?.isAuthBlocked && (
        <div
          role="alert"
          className="bg-amber-500/10 border border-amber-500/40 rounded-xl p-4 space-y-3"
        >
          <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
            <div className="flex items-start gap-2.5 min-w-0">
              <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
              <div className="min-w-0 space-y-1">
                <div className="text-xs font-bold text-amber-200 flex items-center flex-wrap gap-2">
                  <span>Telegram Bot Token Expired or Unauthorized</span>
                  {retryCount > 0 && (
                    <span className="font-mono text-[11px] text-amber-300">
                      · {retryCount} upload{retryCount === 1 ? '' : 's'} queued for auto-retry
                    </span>
                  )}
                </div>
                <div className="text-[11px] text-amber-200/80 font-mono truncate">
                  {overview.authIssue.errorMessage || overview.error || 'Telegram rejected the saved bot token.'}
                </div>
                {overview.authIssue.guidanceSteps?.length > 0 && (
                  <ol className="text-[11px] text-amber-100/90 space-y-0.5 pt-1 list-decimal list-inside">
                    {overview.authIssue.guidanceSteps.map((step, idx) => (
                      <li key={idx}>{step}</li>
                    ))}
                  </ol>
                )}
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0 flex-wrap sm:flex-nowrap">
              <button
                type="button"
                onClick={jumpToTokenInput}
                className="px-3.5 py-2 bg-amber-500 hover:bg-amber-400 text-slate-950 rounded-lg text-xs font-bold whitespace-nowrap cursor-pointer"
              >
                Paste New Token &amp; Reconnect
              </button>
              {retryCount > 0 && (
                <button
                  type="button"
                  onClick={() => setActiveTab('queue')}
                  className="px-3 py-2 bg-slate-950/70 hover:bg-slate-900 border border-amber-500/40 text-amber-200 rounded-lg text-xs font-semibold whitespace-nowrap cursor-pointer"
                >
                  View Retry Queue ({retryCount})
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Streamlined 5-Tab Primary Navigation */}
      <div className="space-y-2">
        <div className="bg-slate-900 border border-slate-800 rounded-xl p-1.5 grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-1">
          {navTabs.map((tab) => {
            const isActive = activeGroup === tab.group;
            return (
              <button
                key={tab.group}
                type="button"
                onClick={() => {
                  if (!isActive) setActiveTab(tab.defaultTab);
                }}
                className={`flex items-center justify-center gap-2 px-3 py-2 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                  isActive
                    ? 'bg-cyan-600 text-white'
                    : 'text-slate-400 hover:text-slate-100 hover:bg-slate-800/70'
                }`}
              >
                {tab.icon}
                <span className="truncate">{tab.label}</span>
              </button>
            );
          })}
        </div>

        {/* Inline Sub-View Switcher (when group has 2 focused tools) */}
        {currentGroupMeta && currentGroupMeta.subTabs.length > 0 && (
          <div className="flex items-center gap-1.5 px-1 overflow-x-auto">
            {currentGroupMeta.subTabs.map((sub) => {
              const activeSub = activeTab === sub.id;
              return (
                <button
                  key={sub.id}
                  type="button"
                  onClick={() => setActiveTab(sub.id)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors whitespace-nowrap cursor-pointer ${
                    activeSub
                      ? 'bg-slate-800 border-slate-700 text-cyan-300'
                      : 'bg-transparent border-transparent text-slate-400 hover:text-slate-200 hover:bg-slate-900'
                  }`}
                >
                  {sub.label}
                </button>
              );
            })}
          </div>
        )}
      </div>

      {loading && !overview ? (
        <div className="bg-slate-900 border border-slate-800 rounded-xl p-10 flex items-center justify-center gap-2.5 text-sm text-slate-400">
          <Loader2 className="w-4 h-4 animate-spin text-cyan-400" />
          <span>Loading live bot telemetry...</span>
        </div>
      ) : (
        <>
          {/* TAB 0: BOT TO POST */}
          {activeTab === 'post' && (
            <div className="space-y-4">

              <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
                {/* Left Column: Media Source & Publish Controls */}
                <div className="lg:col-span-7 bg-slate-900 border border-slate-800 rounded-xl p-5 space-y-5">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div>
                      <h3 className="text-sm font-bold text-slate-100">Bot to Post Media</h3>
                      <p className="text-xs text-slate-400 mt-0.5">
                        Publish videos, audio, photos, or cached media straight to your Telegram channels
                      </p>
                    </div>

                    <div className="flex items-center gap-1 p-1 bg-slate-950 border border-slate-800 rounded-lg self-start sm:self-auto">
                      {(
                        [
                          { id: 'url', label: 'Video URL', icon: <Link2 className="w-3.5 h-3.5" /> },
                          { id: 'file', label: 'Upload Video', icon: <Upload className="w-3.5 h-3.5" /> },
                          { id: 'server', label: 'Server Media', icon: <HardDrive className="w-3.5 h-3.5" /> },
                        ] as const
                      ).map((mode) => (
                        <button
                          key={mode.id}
                          type="button"
                          onClick={() => setPostSourceMode(mode.id)}
                          className={`flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium whitespace-nowrap cursor-pointer transition-colors ${
                            postSourceMode === mode.id
                              ? 'bg-cyan-600 text-white'
                              : 'text-slate-400 hover:text-slate-100'
                          }`}
                        >
                          {mode.icon}
                          <span>{mode.label}</span>
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Shared Optional Caption */}
                  <div>
                    <label className="block text-[11px] font-medium text-slate-400 mb-1">
                      Post Caption (Optional — supports HTML; defaults to media title or filename)
                    </label>
                    <textarea
                      rows={2}
                      value={postCaption}
                      onChange={(e) => setPostCaption(e.target.value)}
                      placeholder="Watch full video · Powered by FluxLoad"
                      className="w-full px-3 py-2 bg-slate-950 border border-slate-800 focus:border-cyan-500 rounded-lg text-xs text-slate-100 outline-none resize-y"
                    />
                  </div>

                  {postSourceMode === 'url' && (
                    <form onSubmit={handleBotPostUrl} className="space-y-4">
                      <div>
                        <label className="block text-[11px] font-medium text-slate-400 mb-1">
                          Video or Audio URL (YouTube, TikTok, Instagram, Direct MP4, etc.)
                        </label>
                        <input
                          type="url"
                          required
                          value={postUrl}
                          onChange={(e) => setPostUrl(e.target.value)}
                          placeholder="https://..."
                          className="w-full px-3 py-2.5 bg-slate-950 border border-slate-800 focus:border-cyan-500 rounded-lg text-xs font-mono text-slate-100 outline-none"
                        />
                      </div>

                      <div className="grid grid-cols-2 gap-3">
                        <div>
                          <label className="block text-[11px] font-medium text-slate-400 mb-1">
                            Quality
                          </label>
                          <select
                            value={postQuality}
                            onChange={(e) => setPostQuality(e.target.value as any)}
                            className="w-full px-3 py-2 bg-slate-950 border border-slate-800 focus:border-cyan-500 rounded-lg text-xs text-slate-100 outline-none"
                          >
                            <option value="360p">360p (Telegram Fast)</option>
                            <option value="480p">480p Compact</option>
                            <option value="720p">720p HD</option>
                            <option value="1080p">1080p Full HD</option>
                            <option value="best">Best Available</option>
                          </select>
                        </div>
                        <div>
                          <label className="block text-[11px] font-medium text-slate-400 mb-1">
                            Format
                          </label>
                          <select
                            value={postFormat}
                            onChange={(e) => setPostFormat(e.target.value as any)}
                            className="w-full px-3 py-2 bg-slate-950 border border-slate-800 focus:border-cyan-500 rounded-lg text-xs text-slate-100 outline-none"
                          >
                            <option value="mp4">MP4 Video</option>
                            <option value="mp3">MP3 Audio</option>
                          </select>
                        </div>
                      </div>

                      <button
                        type="submit"
                        disabled={actionBusy !== null || !postUrl.trim()}
                        className="w-full py-2.5 px-4 bg-cyan-600 hover:bg-cyan-500 disabled:opacity-50 text-white rounded-lg text-xs font-semibold transition-colors flex items-center justify-center gap-2 cursor-pointer"
                      >
                        {actionBusy === 'bot-post-url' ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Send className="w-3.5 h-3.5" />
                        )}
                        <span>Download & Post via Bot</span>
                      </button>
                    </form>
                  )}

                  {postSourceMode === 'file' && (
                    <form onSubmit={handleBotPostFile} className="space-y-4">
                      <div>
                        <label className="block text-[11px] font-medium text-slate-400 mb-1.5">
                          Drag &amp; Drop or Choose Videos (Files &gt;50MB split automatically in Smart 10GB mode)
                        </label>
                        <div
                          onDragOver={(e) => {
                            e.preventDefault();
                            setIsPostDropActive(true);
                          }}
                          onDragLeave={() => setIsPostDropActive(false)}
                          onDrop={(e) => {
                            e.preventDefault();
                            setIsPostDropActive(false);
                            handleAddPostFiles(e.dataTransfer.files);
                          }}
                          className={`border border-dashed rounded-xl p-5 text-center transition-colors ${
                            isPostDropActive
                              ? 'border-cyan-400 bg-cyan-500/10'
                              : 'border-slate-700 bg-slate-950/70 hover:border-slate-600'
                          }`}
                        >
                          <Upload className="w-5 h-5 text-cyan-400 mx-auto mb-2" />
                          <div className="text-xs font-semibold text-slate-200">
                            Drop MP4, MKV, MOV, WebM, or Audio files here
                          </div>
                          <div className="text-[11px] text-slate-400 mt-0.5 mb-3">
                            Queue single or multiple videos to broadcast sequentially via your Telegram bot
                          </div>
                          <label className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-slate-900 hover:bg-slate-800 border border-slate-700 text-cyan-300 rounded-lg text-xs font-semibold cursor-pointer">
                            <Plus className="w-3.5 h-3.5" />
                            <span>Browse Video Files</span>
                            <input
                              ref={postFileInputRef}
                              type="file"
                              multiple
                              accept="video/*,audio/*,image/*,.mp4,.mkv,.webm,.mov,.avi,.m4v,.mp3,.m4a"
                              onChange={(e) => handleAddPostFiles(e.target.files)}
                              className="sr-only"
                            />
                          </label>
                        </div>

                        {postFiles.length > 0 && (
                          <div className="mt-3 divide-y divide-slate-800 border border-slate-800 rounded-lg max-h-44 overflow-y-auto">
                            {postFiles.map((file, idx) => (
                              <div
                                key={`${file.name}-${file.size}-${idx}`}
                                className="flex items-center justify-between gap-2 px-3 py-2 bg-slate-950/80 text-xs"
                              >
                                <div className="flex items-center gap-2 min-w-0">
                                  <Film className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
                                  <span className="text-slate-200 truncate">{file.name}</span>
                                </div>
                                <div className="flex items-center gap-2.5 shrink-0">
                                  <span className="text-[11px] font-mono tabular-nums text-cyan-400">
                                    {(file.size / (1024 * 1024)).toFixed(2)} MB
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() => handleRemovePostFile(idx)}
                                    disabled={actionBusy === 'bot-post-file'}
                                    aria-label={`Remove ${file.name}`}
                                    className="text-slate-500 hover:text-rose-400 cursor-pointer"
                                  >
                                    <X className="w-3.5 h-3.5" />
                                  </button>
                                </div>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>

                      <div>
                        <label className="block text-[11px] font-medium text-slate-400 mb-1">
                          Telegram Post Type
                        </label>
                        <select
                          value={postFileAs}
                          onChange={(e) => setPostFileAs(e.target.value as any)}
                          className="w-full px-3 py-2 bg-slate-950 border border-slate-800 focus:border-cyan-500 rounded-lg text-xs text-slate-100 outline-none"
                        >
                          <option value="auto">Auto-Detect (Video / Audio / Photo / Document)</option>
                          <option value="video">Video (Streamable)</option>
                          <option value="audio">Audio Track</option>
                          <option value="photo">Photo</option>
                          <option value="document">Document / File</option>
                        </select>
                      </div>

                      {batchUploadProgress && (
                        <div className="px-3 py-2 bg-cyan-500/10 border border-cyan-500/30 rounded-lg flex items-center justify-between gap-2 text-xs text-cyan-200">
                          <span className="truncate font-medium">
                            Uploading {batchUploadProgress.current}/{batchUploadProgress.total}: {batchUploadProgress.filename}
                          </span>
                          <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0 text-cyan-400" />
                        </div>
                      )}

                      <button
                        type="submit"
                        disabled={actionBusy !== null || postFiles.length === 0}
                        className="w-full py-2.5 px-4 bg-cyan-600 hover:bg-cyan-500 disabled:opacity-50 text-white rounded-lg text-xs font-semibold transition-colors flex items-center justify-center gap-2 cursor-pointer"
                      >
                        {actionBusy === 'bot-post-file' ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Upload className="w-3.5 h-3.5" />
                        )}
                        <span>
                          {postFiles.length > 1
                            ? `Upload & Post ${postFiles.length} Videos via Bot`
                            : 'Upload & Post Video via Bot'}
                        </span>
                      </button>
                    </form>
                  )}

                  {postSourceMode === 'server' && (
                    <div className="space-y-3">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-medium text-slate-300">
                          Ready Media on Server ({serverFiles.length})
                        </span>
                        <button
                          type="button"
                          onClick={loadServerFiles}
                          disabled={serverFilesLoading}
                          className="px-2.5 py-1 bg-slate-950 hover:bg-slate-800 border border-slate-800 text-slate-300 rounded-lg text-xs font-medium flex items-center gap-1.5 cursor-pointer"
                        >
                          <RefreshCw className={`w-3 h-3 ${serverFilesLoading ? 'animate-spin text-cyan-400' : ''}`} />
                          <span>Refresh</span>
                        </button>
                      </div>

                      {serverFilesLoading && serverFiles.length === 0 ? (
                        <div className="py-8 flex items-center justify-center gap-2 text-xs text-slate-400 border border-slate-800 rounded-lg">
                          <Loader2 className="w-4 h-4 animate-spin text-cyan-400" />
                          <span>Scanning server media folder...</span>
                        </div>
                      ) : serverFiles.length === 0 ? (
                        <div className="py-8 text-center text-xs text-slate-500 border border-dashed border-slate-800 rounded-lg">
                          No completed media files cached on server yet.
                        </div>
                      ) : (
                        <div className="divide-y divide-slate-800 border border-slate-800 rounded-lg max-h-72 overflow-y-auto">
                          {serverFiles.map((file) => (
                            <div
                              key={file.filename}
                              className="p-3 bg-slate-950/60 flex items-center justify-between gap-3"
                            >
                              <div className="min-w-0 flex items-center gap-2.5">
                                <Film className="w-4 h-4 text-cyan-400 shrink-0" />
                                <div className="min-w-0">
                                  <div className="text-xs font-medium text-slate-100 truncate">
                                    {file.filename}
                                  </div>
                                  <div className="text-[11px] font-mono tabular-nums text-slate-400">
                                    {file.mediaType.toUpperCase()} · {file.formattedSize} ·{' '}
                                    {new Date(file.modifiedAt).toLocaleDateString()}
                                  </div>
                                </div>
                              </div>
                              <button
                                type="button"
                                onClick={() => handleBotPostServerFile(file.filename)}
                                disabled={actionBusy !== null}
                                className="px-3 py-1.5 bg-cyan-600 hover:bg-cyan-500 disabled:opacity-50 text-white rounded-lg text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
                              >
                                {actionBusy === `bot-post-srv-${file.filename}` ? (
                                  <Loader2 className="w-3 h-3 animate-spin" />
                                ) : (
                                  <Send className="w-3 h-3" />
                                )}
                                <span>Post Now</span>
                              </button>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </div>

                {/* Right Column: Target Channels & Live Delivery Status */}
                <div className="lg:col-span-5 space-y-4">
                  <div className="bg-slate-900 border border-slate-800 rounded-xl p-5 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <h4 className="text-sm font-bold text-slate-100">Target Channels</h4>
                        <p className="text-[11px] text-slate-400 mt-0.5">
                          {postSelectedChats.length > 0
                            ? `Posting only to ${postSelectedChats.length} selected channel(s)`
                            : cfg?.channelDistributionMode !== 'all_channels'
                            ? `1 Channel · 1 Video mode — next post goes to ${cfg?.nextTargetChannel || channels.find(c => c.enabled !== false)?.chatId || '@FluxLoad'}`
                            : `Posting to all ${activeChannelCount} enabled channel(s)`}
                        </p>
                      </div>
                      {postSelectedChats.length > 0 && (
                        <button
                          type="button"
                          onClick={() => setPostSelectedChats([])}
                          className="text-xs text-cyan-400 hover:underline cursor-pointer"
                        >
                          Use Default Mode
                        </button>
                      )}
                    </div>

                    <div className="divide-y divide-slate-800 border border-slate-800 rounded-lg max-h-56 overflow-y-auto">
                      {channels.map((ch) => {
                        const checked = postSelectedChats.includes(ch.chatId);
                        return (
                          <label
                            key={ch.chatId}
                            className="flex items-center justify-between gap-2 px-3 py-2.5 bg-slate-950/50 hover:bg-slate-950 cursor-pointer text-xs"
                          >
                            <div className="flex items-center gap-2.5 min-w-0">
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={(e) => {
                                  if (e.target.checked) {
                                    setPostSelectedChats((prev) => [...prev, ch.chatId]);
                                  } else {
                                    setPostSelectedChats((prev) => prev.filter((id) => id !== ch.chatId));
                                  }
                                }}
                                className="rounded border-slate-700 bg-slate-950 text-cyan-500"
                              />
                              <div className="min-w-0">
                                <div className="font-medium text-slate-100 truncate">
                                  {ch.channelTitle || ch.chatId}
                                </div>
                                <div className="text-[11px] font-mono text-slate-400 truncate">
                                  {ch.chatId}
                                </div>
                              </div>
                            </div>
                            <span
                              className={`text-[11px] font-medium shrink-0 ${
                                ch.enabled !== false ? 'text-emerald-400' : 'text-slate-500'
                              }`}
                            >
                              {ch.enabled !== false ? 'Enabled' : 'Paused'}
                            </span>
                          </label>
                        );
                      })}
                    </div>
                  </div>

                  {/* Live Bot-Post Task Status (for URL mode) */}
                  {activeBotPostTask && (
                    <div className="bg-slate-900 border border-slate-800 rounded-xl p-5 space-y-3">
                      <div className="flex items-center justify-between gap-2">
                        <h4 className="text-xs font-bold text-slate-100 uppercase tracking-wider">
                          Live URL Post Progress
                        </h4>
                        <span className="text-[11px] font-mono text-cyan-400">
                          {activeBotPostTask.telegramUploading
                            ? 'Uploading to Telegram'
                            : activeBotPostTask.telegramUploadDone
                            ? 'Posted'
                            : activeBotPostTask.status}
                        </span>
                      </div>

                      <div className="text-xs font-medium text-slate-200 truncate">
                        {activeBotPostTask.title || activeBotPostTask.url}
                      </div>

                      <div className="space-y-1.5">
                        <div className="flex justify-between text-[11px] font-mono tabular-nums text-slate-400">
                          <span>Download: {Math.round(activeBotPostTask.progress)}%</span>
                          <span>{activeBotPostTask.speed || activeBotPostTask.downloadedSize}</span>
                        </div>
                        <div className="w-full h-1.5 bg-slate-950 rounded-full overflow-hidden">
                          <div
                            className="h-full bg-cyan-500 transition-all"
                            style={{ width: `${Math.min(100, activeBotPostTask.progress)}%` }}
                          />
                        </div>
                      </div>

                      {(activeBotPostTask.telegramUploading ||
                        activeBotPostTask.telegramUploadDone ||
                        activeBotPostTask.telegramStatus) && (
                        <div className="space-y-1.5 pt-2 border-t border-slate-800">
                          <div className="flex justify-between text-[11px] font-mono tabular-nums text-slate-400">
                            <span>Telegram: {Math.round(activeBotPostTask.telegramProgress || 0)}%</span>
                            <span>{activeBotPostTask.telegramSpeed || activeBotPostTask.telegramStatus || ''}</span>
                          </div>
                          <div className="w-full h-1.5 bg-slate-950 rounded-full overflow-hidden">
                            <div
                              className={`h-full transition-all ${
                                activeBotPostTask.telegramError
                                  ? 'bg-rose-500'
                                  : activeBotPostTask.telegramUploadDone
                                  ? 'bg-emerald-500'
                                  : 'bg-indigo-500'
                              }`}
                              style={{ width: `${Math.min(100, activeBotPostTask.telegramProgress || 0)}%` }}
                            />
                          </div>
                        </div>
                      )}

                      {activeBotPostTask.telegramError && (
                        <div className="text-xs text-rose-400 bg-rose-500/10 border border-rose-500/30 rounded-lg px-3 py-2">
                          {activeBotPostTask.telegramError}
                        </div>
                      )}

                      {activeBotPostTask.error && (
                        <div className="text-xs text-rose-400 bg-rose-500/10 border border-rose-500/30 rounded-lg px-3 py-2">
                          {activeBotPostTask.error}
                        </div>
                      )}

                      {activeBotPostTask.telegramPostUrl && (
                        <a
                          href={activeBotPostTask.telegramPostUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-400 hover:underline"
                        >
                          <ExternalLink className="w-3.5 h-3.5" />
                          <span>Open Posted Message on Telegram</span>
                        </a>
                      )}
                    </div>
                  )}

                  {/* Direct Delivery Results (for File & Server Media mode) */}
                  {(postResults.length > 0 || postSummaryMsg) && (
                    <div className="bg-slate-900 border border-slate-800 rounded-xl p-5 space-y-3">
                      <h4 className="text-xs font-bold text-slate-100 uppercase tracking-wider">
                        Bot Delivery Report
                      </h4>
                      {postSummaryMsg && (
                        <div className="text-xs text-slate-300">{postSummaryMsg}</div>
                      )}
                      {postResults.length > 0 && (
                        <div className="space-y-1.5">
                          {postResults.map((r) => (
                            <div
                              key={r.targetChat}
                              className="flex items-center justify-between gap-2 text-xs px-3 py-2 bg-slate-950 border border-slate-800 rounded-lg"
                            >
                              <div className="min-w-0">
                                <div className="font-mono text-slate-200 truncate">{r.targetChat}</div>
                                {r.error && (
                                  <div className="text-[11px] text-rose-400 truncate">{r.error}</div>
                                )}
                              </div>
                              {r.success ? (
                                r.channelPostUrl ? (
                                  <a
                                    href={r.channelPostUrl}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="text-emerald-400 hover:underline font-medium shrink-0 inline-flex items-center gap-1"
                                  >
                                    <span>Open Post</span>
                                    <ExternalLink className="w-3 h-3" />
                                  </a>
                                ) : (
                                  <span className="text-emerald-400 font-medium shrink-0">Posted</span>
                                )
                              ) : (
                                <span className="text-rose-400 font-medium shrink-0">Failed</span>
                              )}
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}

                  {/* Telegram Chat Direct Video Upload Guide */}
                  <div className="bg-slate-900 border border-slate-800 rounded-xl p-5 space-y-2.5">
                    <h4 className="text-sm font-bold text-slate-100">Telegram Chat Video Auto-Upload</h4>
                    <p className="text-xs text-slate-400">
                      Send any video file or link directly to{' '}
                      <span className="font-mono text-cyan-400">@{botUsername}</span> in Telegram to auto-upload across enabled channels.
                    </p>
                    <div className="text-[11px] font-mono text-slate-300 space-y-1 pt-1 border-t border-slate-800">
                      <div>Direct Video File · Auto-relays streamable video + caption</div>
                      <div>/post 360p &lt;url&gt; · Downloads &amp; uploads video automatically</div>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* TAB: BOT HOSTING & RUNTIME */}
          {activeTab === 'hosting' && (() => {
            const uptimeSec = hosting?.uptimeSeconds ?? 0;
            const upDays = Math.floor(uptimeSec / 86400);
            const upHours = Math.floor((uptimeSec % 86400) / 3600);
            const upMins = Math.floor((uptimeSec % 3600) / 60);
            const upSecs = uptimeSec % 60;
            const uptimeFormatted = `${upDays > 0 ? `${upDays}d ` : ''}${String(upHours).padStart(2, '0')}h ${String(upMins).padStart(2, '0')}m ${String(upSecs).padStart(2, '0')}s`;

            const resolvedBase = (hostingBaseUrlInput.trim() || hosting?.publicBaseUrl || window.location.origin).replace(/\/+$/, '');
            const previewWebhookUrl = resolvedBase.endsWith('/api/bot/webhook/receive')
              ? resolvedBase
              : `${resolvedBase}/api/bot/webhook/receive`;
            const previewHealthUrl = `${resolvedBase}/api/health`;

            const cloudRunSnippet = `# Build and deploy 24/7 bot server to Google Cloud Run (always-on CPU)
gcloud run deploy fluxload-bot \\
  --source . \\
  --region asia-southeast1 \\
  --port 3000 \\
  --allow-unauthenticated \\
  --min-instances 1 \\
  --memory 2Gi \\
  --set-env-vars "NODE_ENV=production,TELEGRAM_BOT_TOKEN=<YOUR_BOT_TOKEN>,APP_URL=${resolvedBase}"

# Or run locally with Docker (Dockerfile already configured in root):
docker build -t fluxload-bot .
docker run -d --name fluxload-bot -p 3000:3000 \\
  -e TELEGRAM_BOT_TOKEN="<YOUR_BOT_TOKEN>" \\
  -e APP_URL="${resolvedBase}" \\
  --restart unless-stopped fluxload-bot`;

            const vpsSnippet = `// ecosystem.config.cjs — Run FluxLoad Bot 24/7 with PM2 on any Linux VPS
module.exports = {
  apps: [
    {
      name: "fluxload-bot",
      script: "npm",
      args: "run start",
      env: {
        NODE_ENV: "production",
        PORT: 3000,
        TELEGRAM_BOT_TOKEN: "<YOUR_BOT_TOKEN>",
        APP_URL: "${resolvedBase}"
      },
      autorestart: true,
      max_memory_restart: "1500M"
    }
  ]
};

// Terminal setup:
// npm install && npm run build
// pm2 start ecosystem.config.cjs && pm2 save && pm2 startup`;

            const localApiSnippet = `# Host your own Local Telegram Bot API server to upload up to 2 GB files directly
# Get API_ID and API_HASH from https://my.telegram.org
docker run -d --name telegram-bot-api \\
  -p 8081:8081 \\
  -e TELEGRAM_API_ID="<YOUR_API_ID>" \\
  -e TELEGRAM_API_HASH="<YOUR_API_HASH>" \\
  -e TELEGRAM_LOCAL=1 \\
  --restart unless-stopped \\
  aiogram/telegram-bot-api:latest

# Then paste http://localhost:8081 (or your VPS IP:8081) into Controls -> Local Bot API Server URL`;

            const keepAliveSnippet = `# Keep-Alive Health Monitor URL (returns HTTP 200 {"status":"ok"})
${previewHealthUrl}

# Cron or Cloud Scheduler probe (runs every 5 minutes to keep free-tier containers warm):
*/5 * * * * curl -fsS "${previewHealthUrl}" > /dev/null

# Telegram Webhook Receiver Endpoint (receives instant bot updates from Telegram):
${previewWebhookUrl}`;

            const blueprintMap = {
              cloudrun: { filename: 'cloudrun-deploy.sh', content: cloudRunSnippet },
              vps: { filename: 'ecosystem.config.cjs', content: vpsSnippet },
              localapi: { filename: 'local-bot-api.sh', content: localApiSnippet },
              keepalive: { filename: 'keepalive-endpoints.txt', content: keepAliveSnippet },
            };
            const currentBlueprint = blueprintMap[hostingBlueprint];

            return (
              <div className="space-y-4">

                {/* 4-Column Runtime Hosting KPI Strip */}
                <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                  <div className="bg-slate-900 border border-slate-800 rounded-xl p-4">
                    <div className="text-[11px] font-medium text-slate-400 uppercase tracking-wider">
                      Hosting Mode
                    </div>
                    <div className="mt-1.5 flex items-baseline justify-between gap-2">
                      <span className="text-base sm:text-lg font-bold text-slate-100">
                        {hosting?.mode === 'webhook'
                          ? 'Cloud Webhook'
                          : hosting?.mode === 'polling'
                          ? 'Long-Polling'
                          : 'Standby'}
                      </span>
                      <span
                        className={`text-xs font-medium ${
                          hosting?.mode === 'standby'
                            ? 'text-slate-400'
                            : !overview?.healthy
                            ? 'text-amber-400'
                            : hosting?.mode === 'webhook' || hosting?.pollingRunning
                            ? 'text-emerald-400'
                            : 'text-slate-400'
                        }`}
                      >
                        {hosting?.mode === 'standby'
                          ? 'Outbound Only'
                          : !overview?.healthy
                          ? 'Auth Required'
                          : hosting?.mode === 'webhook' || hosting?.pollingRunning
                          ? 'Listener On'
                          : 'Paused'}
                      </span>
                    </div>
                    <div className="mt-1 text-[11px] font-mono tabular-nums text-slate-500">
                      Port {hosting?.port ?? 3000} · {hosting?.isHttpsPublic ? 'HTTPS Ready' : 'Local HTTP'}
                    </div>
                  </div>

                  <div className="bg-slate-900 border border-slate-800 rounded-xl p-4">
                    <div className="text-[11px] font-medium text-slate-400 uppercase tracking-wider">
                      Server Uptime
                    </div>
                    <div className="mt-1.5 flex items-baseline justify-between gap-2">
                      <span className="text-base sm:text-lg font-bold font-mono tabular-nums text-slate-100">
                        {uptimeFormatted}
                      </span>
                      <span className="text-xs font-medium text-cyan-400 font-mono">
                        {hosting?.nodeVersion || 'Node.js'}
                      </span>
                    </div>
                    <div className="mt-1 text-[11px] font-mono text-slate-500">
                      {hosting ? `${hosting.platform}/${hosting.arch}` : 'Container Host'}
                    </div>
                  </div>

                  <div className="bg-slate-900 border border-slate-800 rounded-xl p-4">
                    <div className="text-[11px] font-medium text-slate-400 uppercase tracking-wider">
                      Process Memory
                    </div>
                    <div className="mt-1.5 flex items-baseline justify-between gap-2">
                      <span className="text-base sm:text-lg font-bold font-mono tabular-nums text-slate-100">
                        {hosting ? `${hosting.memoryMb.rss} MB` : '—'}
                      </span>
                      <span className="text-xs font-mono tabular-nums text-slate-400">
                        {hosting ? `${hosting.memoryMb.heapUsed}/${hosting.memoryMb.heapTotal} MB heap` : '—'}
                      </span>
                    </div>
                    <div className="mt-1 text-[11px] text-slate-500">Single-process Node server</div>
                  </div>

                  <div className="bg-slate-900 border border-slate-800 rounded-xl p-4">
                    <div className="text-[11px] font-medium text-slate-400 uppercase tracking-wider">
                      Incoming Events
                    </div>
                    <div className="mt-1.5 flex items-baseline justify-between gap-2">
                      <span className="text-base sm:text-lg font-bold font-mono tabular-nums text-slate-100">
                        {hosting?.handledCount ?? 0} cmds
                      </span>
                      <span className="text-xs font-mono tabular-nums text-indigo-400">
                        {hosting?.webhookUpdatesReceived ?? 0} webhooks
                      </span>
                    </div>
                    <div className="mt-1 text-[11px] text-slate-500 truncate">
                      {hosting?.lastCommandAt
                        ? `Last: ${new Date(hosting.lastCommandAt).toLocaleTimeString()}`
                        : 'Awaiting first command'}
                    </div>
                  </div>
                </div>

                {/* Hosting Mode Switcher + Live Endpoint Diagnostics */}
                <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
                  {/* Left: Mode Switcher */}
                  <div className="lg:col-span-7 bg-slate-900 border border-slate-800 rounded-xl p-5 space-y-5">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div>
                        <h3 className="text-sm font-bold text-slate-100">Bot Hosting Mode</h3>
                        <p className="text-xs text-slate-400 mt-0.5">
                          Choose how this hosted server receives Telegram bot commands (/start, /status, /post, video links)
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={loadHosting}
                        disabled={hostingLoading}
                        className="px-3 py-1.5 bg-slate-950 hover:bg-slate-800 border border-slate-800 text-slate-300 rounded-lg text-xs font-medium flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer self-start sm:self-auto"
                      >
                        <RefreshCw className={`w-3.5 h-3.5 ${hostingLoading ? 'animate-spin text-cyan-400' : ''}`} />
                        <span>Refresh</span>
                      </button>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                      {(
                        [
                          {
                            id: 'webhook',
                            title: '24/7 Cloud Webhook',
                            desc: 'Instant HTTPS push for Cloud Run & VPS',
                          },
                          {
                            id: 'polling',
                            title: 'Background Polling',
                            desc: 'No domain needed (Docker / local)',
                          },
                          {
                            id: 'standby',
                            title: 'Standby Mode',
                            desc: 'Outbound channel posting only',
                          },
                        ] as const
                      ).map((m) => (
                        <button
                          key={m.id}
                          type="button"
                          onClick={() => setHostingSelectedMode(m.id)}
                          className={`p-3 rounded-lg border text-left transition-colors cursor-pointer ${
                            hostingSelectedMode === m.id
                              ? 'bg-cyan-500/15 border-cyan-500/50 text-cyan-200'
                              : 'bg-slate-950 border-slate-800 text-slate-300 hover:border-slate-700'
                          }`}
                        >
                          <div className="text-xs font-semibold">{m.title}</div>
                          <div className="text-[11px] text-slate-400 mt-0.5">{m.desc}</div>
                        </button>
                      ))}
                    </div>

                    {hostingSelectedMode === 'webhook' && (
                      <div className="space-y-4 pt-2 border-t border-slate-800">
                        <div>
                          <label className="block text-[11px] font-medium text-slate-400 mb-1">
                            Public HTTPS App URL (Telegram pushes updates to /api/bot/webhook/receive)
                          </label>
                          <input
                            type="url"
                            value={hostingBaseUrlInput}
                            onChange={(e) => setHostingBaseUrlInput(e.target.value)}
                            placeholder="https://your-service.run.app"
                            className="w-full px-3 py-2 bg-slate-950 border border-slate-800 focus:border-cyan-500 rounded-lg text-xs font-mono text-slate-100 outline-none"
                          />
                          <div className="mt-1 text-[11px] font-mono text-slate-400 truncate">
                            Receiver endpoint: {previewWebhookUrl}
                          </div>
                        </div>

                        <div>
                          <label className="block text-[11px] font-medium text-slate-400 mb-1">
                            Webhook Secret Token (Optional — verifies X-Telegram-Bot-Api-Secret-Token)
                          </label>
                          <div className="flex items-center gap-2">
                            <input
                              type="text"
                              value={hostingSecretInput}
                              onChange={(e) => setHostingSecretInput(e.target.value)}
                              placeholder={
                                hosting?.hasWebhookSecret
                                  ? 'Secret saved on server (enter new value to rotate)'
                                  : 'Optional secret string'
                              }
                              className="flex-1 px-3 py-2 bg-slate-950 border border-slate-800 focus:border-cyan-500 rounded-lg text-xs font-mono text-slate-100 outline-none"
                            />
                            <button
                              type="button"
                              onClick={handleGenerateHostingSecret}
                              className="px-3 py-2 bg-slate-950 hover:bg-slate-800 border border-slate-800 text-slate-200 rounded-lg text-xs font-medium flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
                            >
                              <KeyRound className="w-3.5 h-3.5 text-cyan-400" />
                              <span>Generate</span>
                            </button>
                          </div>
                        </div>

                        <label className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={hostingDropPending}
                            onChange={(e) => setHostingDropPending(e.target.checked)}
                            className="rounded border-slate-700 bg-slate-950 text-cyan-500"
                          />
                          <span>Drop queued pending updates when switching</span>
                        </label>

                        <button
                          type="button"
                          onClick={() => handleApplyHostingMode('webhook')}
                          disabled={actionBusy !== null}
                          className="w-full py-2.5 px-4 bg-cyan-600 hover:bg-cyan-500 disabled:opacity-50 text-white rounded-lg text-xs font-semibold transition-colors flex items-center justify-center gap-2 cursor-pointer"
                        >
                          {actionBusy === 'hosting-webhook' ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <Webhook className="w-3.5 h-3.5" />
                          )}
                          <span>Activate 24/7 Cloud Webhook Hosting</span>
                        </button>
                      </div>
                    )}

                    {hostingSelectedMode === 'polling' && (
                      <div className="space-y-4 pt-2 border-t border-slate-800">
                        <p className="text-xs text-slate-300 leading-relaxed">
                          Background Long-Polling fetches bot commands every 4 seconds directly inside Node.js without needing a public HTTPS domain or reverse proxy. Any conflicting webhook is cleared automatically.
                        </p>
                        <button
                          type="button"
                          onClick={() => handleApplyHostingMode('polling')}
                          disabled={actionBusy !== null}
                          className="w-full py-2.5 px-4 bg-cyan-600 hover:bg-cyan-500 disabled:opacity-50 text-white rounded-lg text-xs font-semibold transition-colors flex items-center justify-center gap-2 cursor-pointer"
                        >
                          {actionBusy === 'hosting-polling' ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <Play className="w-3.5 h-3.5" />
                          )}
                          <span>Activate Background Polling Mode</span>
                        </button>
                      </div>
                    )}

                    {hostingSelectedMode === 'standby' && (
                      <div className="space-y-4 pt-2 border-t border-slate-800">
                        <p className="text-xs text-slate-300 leading-relaxed">
                          Standby mode disables incoming chat command listeners while keeping Bot-to-Post, Channel Broadcasts, and scheduled batch uploads ready.
                        </p>
                        <button
                          type="button"
                          onClick={() => handleApplyHostingMode('standby')}
                          disabled={actionBusy !== null}
                          className="w-full py-2.5 px-4 bg-slate-800 hover:bg-slate-700 disabled:opacity-50 text-slate-100 rounded-lg text-xs font-semibold transition-colors flex items-center justify-center gap-2 cursor-pointer"
                        >
                          {actionBusy === 'hosting-standby' ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <Pause className="w-3.5 h-3.5" />
                          )}
                          <span>Switch Bot to Standby Mode</span>
                        </button>
                      </div>
                    )}
                  </div>

                  {/* Right: Hosted Endpoints & Live Connectivity Check */}
                  <div className="lg:col-span-5 bg-slate-900 border border-slate-800 rounded-xl p-5 space-y-4">
                    <div>
                      <h4 className="text-sm font-bold text-slate-100">Hosted Endpoints & Health Probe</h4>
                      <p className="text-xs text-slate-400 mt-0.5">
                        Endpoints exposed by this server on port {hosting?.port ?? 3000}
                      </p>
                    </div>

                    <div className="space-y-3">
                      <div>
                        <div className="text-[11px] font-medium text-slate-400 mb-1">
                          Webhook Receiver (POST)
                        </div>
                        <div className="flex items-center gap-2">
                          <input
                            type="text"
                            readOnly
                            value={previewWebhookUrl}
                            className="flex-1 px-3 py-2 bg-slate-950 border border-slate-800 rounded-lg text-[11px] font-mono text-slate-200 outline-none"
                          />
                          <button
                            type="button"
                            onClick={() => handleCopyText(previewWebhookUrl, 'Webhook URL')}
                            className="px-2.5 py-2 bg-slate-950 hover:bg-slate-800 border border-slate-800 text-slate-300 rounded-lg text-xs cursor-pointer shrink-0"
                            title="Copy Webhook URL"
                          >
                            <Copy className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>

                      <div>
                        <div className="text-[11px] font-medium text-slate-400 mb-1">
                          Keep-Alive Health Endpoint (GET)
                        </div>
                        <div className="flex items-center gap-2">
                          <input
                            type="text"
                            readOnly
                            value={previewHealthUrl}
                            className="flex-1 px-3 py-2 bg-slate-950 border border-slate-800 rounded-lg text-[11px] font-mono text-slate-200 outline-none"
                          />
                          <button
                            type="button"
                            onClick={() => handleCopyText(previewHealthUrl, 'Health Endpoint URL')}
                            className="px-2.5 py-2 bg-slate-950 hover:bg-slate-800 border border-slate-800 text-slate-300 rounded-lg text-xs cursor-pointer shrink-0"
                            title="Copy Health URL"
                          >
                            <Copy className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={handleHostingPingCheck}
                      disabled={actionBusy !== null}
                      className="w-full py-2 px-4 bg-slate-950 hover:bg-slate-800 border border-slate-700 text-slate-100 rounded-lg text-xs font-semibold transition-colors flex items-center justify-center gap-2 cursor-pointer"
                    >
                      {actionBusy === 'hosting-ping' ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin text-cyan-400" />
                      ) : (
                        <Activity className="w-3.5 h-3.5 text-cyan-400" />
                      )}
                      <span>Run Live Hosting & Gateway Check</span>
                    </button>

                    {hostingPingReport && (
                      <div className="bg-slate-950 border border-slate-800 rounded-lg p-3.5 space-y-2 text-xs">
                        <div className="flex items-center justify-between">
                          <span className="text-slate-400">Host Server</span>
                          <span className="font-mono text-emerald-400 font-medium">
                            {hostingPingReport.serverOk ? 'HTTP 200 OK' : 'Unreachable'}
                          </span>
                        </div>
                        <div className="flex items-center justify-between">
                          <span className="text-slate-400">Telegram Bot API</span>
                          <span
                            className={`font-mono font-medium ${
                              hostingPingReport.telegramReachable ? 'text-emerald-400' : 'text-rose-400'
                            }`}
                          >
                            {hostingPingReport.telegramReachable
                              ? `Online · ${hostingPingReport.telegramPingMs}ms`
                              : 'Auth Error'}
                          </span>
                        </div>
                        {hostingPingReport.telegramError && (
                          <div className="text-[11px] font-mono text-rose-400 pt-1 border-t border-slate-800">
                            {hostingPingReport.telegramError}
                          </div>
                        )}
                        <div className="text-[11px] font-mono text-slate-500">
                          Checked at {new Date(hostingPingReport.checkedAt).toLocaleTimeString()}
                        </div>
                      </div>
                    )}
                  </div>
                </div>

                {/* Self-Hosting & Cloud Deployment Blueprints */}
                <div className="bg-slate-900 border border-slate-800 rounded-xl p-5 space-y-4">
                  <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
                    <div>
                      <h4 className="text-sm font-bold text-slate-100">24/7 Cloud & Self-Hosting Blueprints</h4>
                      <p className="text-xs text-slate-400 mt-0.5">
                        Ready-to-deploy commands and process configurations for running your bot permanently
                      </p>
                    </div>

                    <div className="flex items-center gap-1 p-1 bg-slate-950 border border-slate-800 rounded-lg overflow-x-auto">
                      {(
                        [
                          { id: 'cloudrun', label: 'Cloud Run & Docker' },
                          { id: 'vps', label: 'VPS (PM2 Daemon)' },
                          { id: 'localapi', label: '2GB Bot API Server' },
                          { id: 'keepalive', label: 'Uptime Keep-Alive' },
                        ] as const
                      ).map((bp) => (
                        <button
                          key={bp.id}
                          type="button"
                          onClick={() => setHostingBlueprint(bp.id)}
                          className={`px-3 py-1.5 rounded-md text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                            hostingBlueprint === bp.id
                              ? 'bg-cyan-600 text-white'
                              : 'text-slate-400 hover:text-slate-100'
                          }`}
                        >
                          {bp.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="relative">
                    <pre className="p-4 bg-slate-950 border border-slate-800 rounded-lg text-xs font-mono text-slate-200 overflow-x-auto leading-relaxed">
                      {currentBlueprint.content}
                    </pre>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[11px] font-mono text-slate-400">
                      File: {currentBlueprint.filename} · Default Port: {hosting?.port ?? 3000}
                    </span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => handleCopyText(currentBlueprint.content, currentBlueprint.filename)}
                        className="px-3 py-1.5 bg-slate-950 hover:bg-slate-800 border border-slate-800 text-slate-200 rounded-lg text-xs font-medium flex items-center gap-1.5 cursor-pointer"
                      >
                        <Copy className="w-3.5 h-3.5" />
                        <span>Copy Script</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDownloadBlueprint(currentBlueprint.filename, currentBlueprint.content)}
                        className="px-3 py-1.5 bg-cyan-600 hover:bg-cyan-500 text-white rounded-lg text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                      >
                        <Download className="w-3.5 h-3.5" />
                        <span>Download {currentBlueprint.filename}</span>
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            );
          })()}

          {/* TAB 1: CONTROLS & PROFILE */}
          {activeTab === 'controls' && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
              {/* Left Column: Automation Switches & Delivery Engine */}
              <div className="lg:col-span-7 bg-slate-900 border border-slate-800 rounded-xl p-5 space-y-5">
                <div>
                  <h3 className="text-sm font-bold text-slate-100">Automation & Master Switches</h3>
                  <p className="text-xs text-slate-400 mt-0.5">
                    Real-time switches synchronized with server background workers
                  </p>
                </div>

                <div className="divide-y divide-slate-800">
                  {/* Master Bot Pause */}
                  <div className="py-3.5 first:pt-0 flex items-center justify-between gap-4">
                    <div>
                      <div className="text-xs font-semibold text-slate-100">Master Bot Status</div>
                      <div className="text-xs text-slate-400 mt-0.5">
                        When paused, auto-uploads and auto-domain crawler downloads are suspended globally
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => updateMasterSwitch({ botPaused: !cfg?.botPaused }, 'switch-pause')}
                      disabled={actionBusy !== null}
                      className={`px-3 py-1.5 rounded-lg text-xs font-semibold border whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                        !cfg?.botPaused
                          ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                          : 'bg-amber-500/15 border-amber-500/40 text-amber-300'
                      }`}
                    >
                      {cfg?.botPaused ? 'Paused · Click to Resume' : 'Active · Click to Pause'}
                    </button>
                  </div>

                  {/* Auto-Post Finished Downloads */}
                  <div className="py-3.5 flex items-center justify-between gap-4">
                    <div>
                      <div className="text-xs font-semibold text-slate-100">Auto-Post Completed Downloads</div>
                      <div className="text-xs text-slate-400 mt-0.5">
                        Automatically upload every finished download to all enabled Telegram channels
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => updateMasterSwitch({ autoSend: !(cfg?.autoSend !== false) }, 'switch-autosend')}
                      disabled={actionBusy !== null}
                      className={`px-3 py-1.5 rounded-lg text-xs font-semibold border whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                        cfg?.autoSend !== false
                          ? 'bg-cyan-500/15 border-cyan-500/40 text-cyan-300'
                          : 'bg-slate-950 border-slate-700 text-slate-400'
                      }`}
                    >
                      {cfg?.autoSend !== false ? 'Enabled' : 'Disabled'}
                    </button>
                  </div>

                  {/* Interactive Bot Command Polling (getUpdates) */}
                  <div className="py-3.5 flex items-center justify-between gap-4">
                    <div>
                      <div className="text-xs font-semibold text-slate-100">Interactive Telegram Chat Commands</div>
                      <div className="text-xs text-slate-400 mt-0.5">
                        Respond to /status, /channels, /pause, /resume, and direct video links sent in Telegram chat
                      </div>
                      {overview?.commandListener.lastError && (
                        <div className="text-[11px] text-rose-400 mt-1 font-mono">
                          Last listener notice: {overview.commandListener.lastError}
                        </div>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        updateMasterSwitch(
                          { botCommandsPollingEnabled: !cfg?.botCommandsPollingEnabled },
                          'switch-polling'
                        )
                      }
                      disabled={actionBusy !== null}
                      className={`px-3 py-1.5 rounded-lg text-xs font-semibold border whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                        cfg?.botCommandsPollingEnabled
                          ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                          : 'bg-slate-950 border-slate-700 text-slate-400'
                      }`}
                    >
                      {cfg?.botCommandsPollingEnabled ? 'Listening' : 'Off'}
                    </button>
                  </div>

                  {/* Default Bot Auto-Upload Quality */}
                  <div className="py-3.5 flex items-center justify-between gap-4">
                    <div>
                      <div className="text-xs font-semibold text-slate-100">Default Bot Auto-Upload Quality</div>
                      <div className="text-xs text-slate-400 mt-0.5">
                        Keeps downloaded HD videos locally and auto-sends a compact copy to Telegram
                      </div>
                    </div>
                    <select
                      value={cfg?.autoUploadQuality || '360p'}
                      onChange={(e) => {
                        const q = e.target.value as '360p' | '480p' | '720p' | '1080p' | 'best';
                        setAutoUploadTestQuality(q);
                        updateMasterSwitch({ autoUploadQuality: q }, 'switch-auto-quality');
                      }}
                      disabled={actionBusy !== null}
                      className="px-3 py-1.5 bg-slate-950 border border-slate-800 focus:border-cyan-500 rounded-lg text-xs font-semibold text-slate-100 outline-none cursor-pointer shrink-0"
                    >
                      <option value="360p">360p (Telegram Fast)</option>
                      <option value="480p">480p Compact</option>
                      <option value="720p">720p HD</option>
                      <option value="1080p">1080p Full HD</option>
                      <option value="best">Best Available</option>
                    </select>
                  </div>

                  {/* Channel Posting Mode: 1 Channel -> 1 Video vs All Channels */}
                  <div className="py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div>
                      <div className="text-xs font-semibold text-slate-100">Channel Posting Mode</div>
                      <div className="text-xs text-slate-400 mt-0.5">
                        {cfg?.channelDistributionMode !== 'all_channels'
                          ? `1 video posts to 1 unique channel in rotation (next: ${cfg?.nextTargetChannel || channels.find(c => c.enabled !== false)?.chatId || '@FluxLoad'})`
                          : `Broadcasts every video simultaneously to all ${activeChannelCount} enabled channel(s)`}
                      </div>
                    </div>
                    <div className="inline-flex items-center bg-slate-950 border border-slate-800 rounded-lg p-0.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => updateMasterSwitch({ channelDistributionMode: 'one_per_channel' }, 'switch-channel-mode')}
                        disabled={actionBusy !== null}
                        className={`px-3 py-1.5 rounded-md text-xs font-semibold whitespace-nowrap cursor-pointer transition-colors ${
                          cfg?.channelDistributionMode !== 'all_channels'
                            ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
                            : 'text-slate-400 hover:text-slate-200 border border-transparent'
                        }`}
                      >
                        1 Channel · 1 Video
                      </button>
                      <button
                        type="button"
                        onClick={() => updateMasterSwitch({ channelDistributionMode: 'all_channels' }, 'switch-channel-mode')}
                        disabled={actionBusy !== null}
                        className={`px-3 py-1.5 rounded-md text-xs font-semibold whitespace-nowrap cursor-pointer transition-colors ${
                          cfg?.channelDistributionMode === 'all_channels'
                            ? 'bg-cyan-500/20 text-cyan-300 border border-cyan-500/40'
                            : 'text-slate-400 hover:text-slate-200 border border-transparent'
                        }`}
                      >
                        All Channels
                      </button>
                    </div>
                  </div>

                  {/* 10GB Ultra Size Limit Removal */}
                  <div className="py-3.5 last:pb-0 flex items-center justify-between gap-4">
                    <div>
                      <div className="text-xs font-semibold text-slate-100">Remove 50MB Size Limit (10 GB Mode)</div>
                      <div className="text-xs text-slate-400 mt-0.5">
                        Splits or streams large files cleanly up to {cfg?.maxUploadGb || 10} GB per post
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        updateMasterSwitch({ removeSizeLimit: !(cfg?.removeSizeLimit !== false) }, 'switch-sizelimit')
                      }
                      disabled={actionBusy !== null}
                      className={`px-3 py-1.5 rounded-lg text-xs font-semibold border whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                        cfg?.removeSizeLimit !== false
                          ? 'bg-cyan-500/15 border-cyan-500/40 text-cyan-300'
                          : 'bg-slate-950 border-slate-700 text-slate-400'
                      }`}
                    >
                      {cfg?.removeSizeLimit !== false ? '10 GB Active' : '50 MB Standard'}
                    </button>
                  </div>
                </div>

                {/* Delivery Engine Mode Selector */}
                <div className="pt-4 border-t border-slate-800 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-slate-200">Delivery Mode</span>
                    <span className="text-[11px] font-mono text-slate-400">
                      Current: {cfg?.uploadDeliveryMode || 'smart_10gb'}
                    </span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    {[
                      { id: 'smart_10gb', title: 'Smart 10GB Auto-Split', desc: 'Auto chunking >50MB' },
                      { id: 'local_2gb', title: 'Local Bot API (2GB)', desc: 'Self-hosted gateway' },
                      { id: 'direct_50mb', title: 'Direct Telegram API', desc: 'Standard 50MB limit' },
                    ].map((m) => (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => updateMasterSwitch({ uploadDeliveryMode: m.id }, `mode-${m.id}`)}
                        disabled={actionBusy !== null}
                        className={`p-3 rounded-lg border text-left transition-colors cursor-pointer ${
                          cfg?.uploadDeliveryMode === m.id
                            ? 'bg-cyan-500/10 border-cyan-500/50 text-cyan-200'
                            : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-slate-200 hover:border-slate-700'
                        }`}
                      >
                        <div className="text-xs font-semibold">{m.title}</div>
                        <div className="text-[11px] text-slate-500 mt-0.5">{m.desc}</div>
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {/* Right Column: Credentials & Bot Profile */}
              <div className="lg:col-span-5 space-y-4">
                <form
                  onSubmit={handleSaveCredentials}
                  className="bg-slate-900 border border-slate-800 rounded-xl p-5 space-y-3.5"
                >
                  <div className="flex items-center justify-between">
                    <h3 className="text-sm font-bold text-slate-100">Bot Token & Primary Channel</h3>
                    <span className="text-[11px] font-mono text-slate-400">{cfg?.botTokenMasked || 'Not set'}</span>
                  </div>

                  <div>
                    <label htmlFor="bot-token-scan-input" className="block text-[11px] font-medium text-slate-400 mb-1">
                      Bot Token (@BotFather or Telegram API URL)
                    </label>
                    <div className="relative">
                      <input
                        id="bot-token-scan-input"
                        type={showBotTokenInput ? 'text' : 'password'}
                        value={botTokenInput}
                        onChange={(e) => setBotTokenInput(e.target.value)}
                        placeholder="Paste token (123456:ABC...) or leave blank to scan active token"
                        className="w-full pl-3 pr-9 py-2 bg-slate-950 border border-slate-800 focus:border-cyan-500 rounded-lg text-xs text-slate-100 font-mono outline-none"
                      />
                      <button
                        type="button"
                        onClick={() => setShowBotTokenInput((v) => !v)}
                        aria-label={showBotTokenInput ? 'Hide bot token' : 'Show bot token'}
                        className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-500 hover:text-slate-300 p-1 cursor-pointer"
                      >
                        {showBotTokenInput ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                      </button>
                    </div>
                  </div>

                  <div>
                    <label className="block text-[11px] font-medium text-slate-400 mb-1">
                      Primary Channel Username / Chat ID
                    </label>
                    <input
                      type="text"
                      value={primaryChatInput}
                      onChange={(e) => setPrimaryChatInput(e.target.value)}
                      placeholder="@FluxLoad or -100..."
                      className="w-full px-3 py-2 bg-slate-950 border border-slate-800 focus:border-cyan-500 rounded-lg text-xs text-slate-100 font-mono outline-none"
                    />
                  </div>

                  <div>
                    <label className="block text-[11px] font-medium text-slate-400 mb-1">
                      Custom Local Bot API URL (Optional, 2GB Direct)
                    </label>
                    <input
                      type="text"
                      value={localApiInput}
                      onChange={(e) => setLocalApiInput(e.target.value)}
                      placeholder="https://api.telegram.org (default)"
                      className="w-full px-3 py-2 bg-slate-950 border border-slate-800 focus:border-cyan-500 rounded-lg text-xs text-slate-100 font-mono outline-none"
                    />
                  </div>

                  <div className="space-y-2 pt-0.5">
                    <button
                      type="submit"
                      disabled={actionBusy !== null}
                      className="w-full py-2 px-4 bg-cyan-600 hover:bg-cyan-500 text-white text-xs font-semibold rounded-lg transition-colors flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                    >
                      <Save className="w-3.5 h-3.5" />
                      <span>{actionBusy === 'credentials' ? 'Verifying & Saving...' : 'Save & Verify Connection'}</span>
                    </button>

                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        onClick={() => handleScanBotToken({ useSavedToken: !botTokenInput.trim() })}
                        disabled={actionBusy !== null}
                        className="py-2 px-3 bg-slate-950 hover:bg-slate-800 border border-slate-700 text-slate-200 text-xs font-semibold rounded-lg transition-colors flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer disabled:opacity-50"
                      >
                        {actionBusy === 'scan-token' ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin text-cyan-400" />
                        ) : (
                          <ScanLine className="w-3.5 h-3.5 text-cyan-400" />
                        )}
                        <span>{botTokenInput.trim() ? 'Scan Input Token' : 'Scan Token & Info'}</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => handleScanBotToken({ useSavedToken: true })}
                        disabled={actionBusy !== null}
                        className="py-2 px-3 bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 text-xs font-semibold rounded-lg transition-colors flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer disabled:opacity-50"
                      >
                        <RefreshCw className="w-3.5 h-3.5 text-slate-400" />
                        <span>Scan Saved Bot</span>
                      </button>
                    </div>
                  </div>
                </form>

                <form
                  onSubmit={handleSaveProfile}
                  className="bg-slate-900 border border-slate-800 rounded-xl p-5 space-y-3"
                >
                  <h3 className="text-sm font-bold text-slate-100">Telegram Bot Identity</h3>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-400 mb-1">Bot Display Name</label>
                    <input
                      type="text"
                      value={profileName}
                      onChange={(e) => setProfileName(e.target.value)}
                      maxLength={64}
                      placeholder="FluxLoad Bot"
                      className="w-full px-3 py-2 bg-slate-950 border border-slate-800 focus:border-cyan-500 rounded-lg text-xs text-slate-100 outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-400 mb-1">Short Bio (About)</label>
                    <input
                      type="text"
                      value={profileShortDesc}
                      onChange={(e) => setProfileShortDesc(e.target.value)}
                      maxLength={120}
                      placeholder="High-speed video downloader & channel broadcaster"
                      className="w-full px-3 py-2 bg-slate-950 border border-slate-800 focus:border-cyan-500 rounded-lg text-xs text-slate-100 outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-400 mb-1">Full Description</label>
                    <textarea
                      rows={2}
                      value={profileDesc}
                      onChange={(e) => setProfileDesc(e.target.value)}
                      maxLength={512}
                      placeholder="Shown before /start in Telegram chat..."
                      className="w-full px-3 py-2 bg-slate-950 border border-slate-800 focus:border-cyan-500 rounded-lg text-xs text-slate-100 outline-none resize-none"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={actionBusy !== null || !overview?.configured}
                    className="w-full py-2 px-4 bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-100 text-xs font-semibold rounded-lg transition-colors flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                  >
                    <Edit3 className="w-3.5 h-3.5" />
                    <span>{actionBusy === 'profile' ? 'Updating Telegram...' : 'Update Bot Profile'}</span>
                  </button>
                </form>
              </div>

              {/* Full-Width Bot Token & Deep Ecosystem Scanner */}
              <div
                data-testid="bot-token-scanner-panel"
                className="lg:col-span-12 bg-slate-900 border border-slate-800 rounded-xl p-5 space-y-4"
              >
                <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 pb-4 border-b border-slate-800">
                  <div>
                    <div className="flex items-center gap-2.5 flex-wrap">
                      <h3 className="text-sm font-bold text-slate-100">Bot Token &amp; Deep Ecosystem Scan</h3>
                      {tokenScanReport && (
                        <span
                          className={`text-xs font-mono font-semibold uppercase ${
                            tokenScanReport.tokenValid
                              ? tokenScanReport.summary.postReadyChannels > 0
                                ? 'text-emerald-400'
                                : 'text-amber-400'
                              : 'text-rose-400'
                          }`}
                        >
                          ·{' '}
                          {tokenScanReport.tokenValid
                            ? tokenScanReport.summary.username
                              ? `@${tokenScanReport.summary.username}`
                              : `Bot #${tokenScanReport.summary.botId || ''}`
                            : tokenScanReport.tokenMeta.validFormat
                            ? 'Auth Rejected'
                            : 'Invalid Format'}
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-slate-400 mt-0.5">
                      Inspect any @BotFather token or saved credentials for Bot ID, profile, commands, webhook queue &amp; channel permissions
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => handleScanBotToken({ useSavedToken: !botTokenInput.trim() })}
                      disabled={actionBusy !== null}
                      className="px-3.5 py-2 bg-slate-950 hover:bg-slate-800 border border-slate-700 text-slate-200 rounded-lg text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
                    >
                      {actionBusy === 'scan-token' ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin text-cyan-400" />
                      ) : (
                        <ScanLine className="w-3.5 h-3.5 text-cyan-400" />
                      )}
                      <span>{botTokenInput.trim() ? 'Scan Pasted Token' : 'Scan Active Token & Info'}</span>
                    </button>

                    {tokenScanReport?.tokenValid && tokenScanReport.source === 'input' && !tokenScanReport.saved && (
                      <button
                        type="button"
                        onClick={() => handleScanBotToken({ useSavedToken: false, saveIfValid: true })}
                        disabled={actionBusy !== null}
                        className="px-3.5 py-2 bg-emerald-600 hover:bg-emerald-500 text-white rounded-lg text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
                      >
                        {actionBusy === 'scan-and-save-token' ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Save className="w-3.5 h-3.5" />
                        )}
                        <span>Save Scanned Token &amp; Apply Info</span>
                      </button>
                    )}
                  </div>
                </div>

                {tokenScanReport ? (
                  <>
                    {/* Token Auth & Format Banner */}
                    <div
                      className={`p-3.5 rounded-lg border flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs ${
                        tokenScanReport.tokenValid
                          ? 'bg-emerald-500/5 border-emerald-500/30 text-emerald-200'
                          : 'bg-rose-500/5 border-rose-500/30 text-rose-200'
                      }`}
                    >
                      <div className="flex items-start gap-2.5 min-w-0">
                        {tokenScanReport.tokenValid ? (
                          <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                        ) : (
                          <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
                        )}
                        <div className="min-w-0">
                          <div className="font-semibold text-slate-100">
                            {tokenScanReport.tokenValid
                              ? `Token Verified (${tokenScanReport.source === 'input' ? 'Input' : 'Saved'}) — ${
                                  tokenScanReport.summary.username
                                    ? `@${tokenScanReport.summary.username}`
                                    : `Bot #${tokenScanReport.summary.botId || ''}`
                                }`
                              : tokenScanReport.tokenMeta.validFormat
                              ? `Format Valid (Bot ID #${tokenScanReport.tokenMeta.botId}), Telegram Rejected Auth`
                              : 'Invalid Token Format'}
                          </div>
                          <div className="text-[11px] font-mono text-slate-300 mt-0.5 break-all">
                            Token: {tokenScanReport.tokenMeta.maskedToken || 'None'}
                            {tokenScanReport.telegramError ? ` · Error: ${tokenScanReport.telegramError}` : ''}
                          </div>
                        </div>
                      </div>
                      <div className="text-[11px] font-mono tabular-nums text-slate-400 shrink-0">
                        {new Date(tokenScanReport.scannedAt).toLocaleTimeString()} · {tokenScanReport.pingMs} ms
                      </div>
                    </div>

                    {/* 4-Column Summary Strip */}
                    <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                      <div className="p-3 bg-slate-950 border border-slate-800 rounded-lg">
                        <div className="text-[11px] text-slate-400 uppercase tracking-wider">Token &amp; Bot ID</div>
                        <div className="text-sm font-bold font-mono tabular-nums text-slate-100 mt-1">
                          {tokenScanReport.tokenMeta.botId ? `#${tokenScanReport.tokenMeta.botId}` : 'N/A'}
                        </div>
                        <div className="text-[11px] text-slate-400 mt-0.5">
                          {tokenScanReport.tokenValid
                            ? 'getMe Authorized'
                            : tokenScanReport.tokenMeta.validFormat
                            ? 'Revoked / Unauthorized'
                            : 'Check @BotFather format'}
                        </div>
                      </div>

                      <div className="p-3 bg-slate-950 border border-slate-800 rounded-lg">
                        <div className="text-[11px] text-slate-400 uppercase tracking-wider">Channels Ready</div>
                        <div className="text-sm font-bold font-mono tabular-nums text-slate-100 mt-1">
                          {tokenScanReport.summary.postReadyChannels} / {tokenScanReport.summary.totalChannels}
                        </div>
                        <div className="text-[11px] text-slate-400 mt-0.5">
                          {tokenScanReport.summary.reachableChannels} reachable via API
                        </div>
                      </div>

                      <div className="p-3 bg-slate-950 border border-slate-800 rounded-lg">
                        <div className="text-[11px] text-slate-400 uppercase tracking-wider">Known Subscribers</div>
                        <div className="text-sm font-bold font-mono tabular-nums text-slate-100 mt-1">
                          {tokenScanReport.tokenValid
                            ? tokenScanReport.summary.totalKnownSubscribers.toLocaleString()
                            : 'Unavailable'}
                        </div>
                        <div className="text-[11px] text-slate-400 mt-0.5">Sum across scanned chats</div>
                      </div>

                      <div className="p-3 bg-slate-950 border border-slate-800 rounded-lg">
                        <div className="text-[11px] text-slate-400 uppercase tracking-wider">Commands &amp; Queue</div>
                        <div className="text-sm font-bold font-mono tabular-nums text-slate-100 mt-1">
                          {tokenScanReport.summary.commandsCount} cmd · {tokenScanReport.summary.pendingUpdates} pending
                        </div>
                        <div className="text-[11px] text-slate-400 mt-0.5">
                          {tokenScanReport.summary.webhookConfigured ? 'Webhook active' : 'Polling / No webhook'}
                        </div>
                      </div>
                    </div>

                    {/* Bot Identity, Commands & Webhook Details */}
                    {tokenScanReport.tokenValid && tokenScanReport.botInfo && (
                      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                        <div className="p-4 bg-slate-950 border border-slate-800 rounded-lg space-y-3">
                          <div className="flex items-center justify-between">
                            <span className="text-xs font-bold text-slate-100">Bot Profile &amp; Capabilities</span>
                            <span className="text-[11px] font-mono text-cyan-400">
                              @{tokenScanReport.botInfo.username}
                            </span>
                          </div>
                          <div className="space-y-1.5 text-xs">
                            <div className="flex justify-between gap-2">
                              <span className="text-slate-400">Display Name</span>
                              <span className="text-slate-100 font-medium text-right">
                                {tokenScanReport.profile?.name || tokenScanReport.botInfo.firstName || '—'}
                              </span>
                            </div>
                            <div className="flex justify-between gap-2">
                              <span className="text-slate-400">Short About</span>
                              <span className="text-slate-300 text-right max-w-[260px] truncate">
                                {tokenScanReport.profile?.shortDescription || 'Not set'}
                              </span>
                            </div>
                            <div className="flex justify-between gap-2">
                              <span className="text-slate-400">Group Privacy / Join</span>
                              <span className="text-slate-200 font-mono">
                                {tokenScanReport.botInfo.canJoinGroups ? 'Can join groups' : 'Direct only'} ·{' '}
                                {tokenScanReport.botInfo.canReadAllGroupMessages ? 'Reads all' : 'Privacy on'}
                              </span>
                            </div>
                            <div className="flex justify-between gap-2">
                              <span className="text-slate-400">Inline &amp; Business</span>
                              <span className="text-slate-200 font-mono">
                                Inline: {tokenScanReport.botInfo.supportsInlineQueries ? 'Yes' : 'No'} · Business:{' '}
                                {tokenScanReport.botInfo.canConnectToBusiness ? 'Yes' : 'No'}
                              </span>
                            </div>
                          </div>

                          <div className="pt-2 border-t border-slate-800">
                            <div className="text-[11px] font-semibold text-slate-400 mb-1.5">
                              Registered Slash Commands ({tokenScanReport.commands.length})
                            </div>
                            {tokenScanReport.commands.length > 0 ? (
                              <div className="space-y-1 max-h-28 overflow-y-auto pr-1">
                                {tokenScanReport.commands.map((c) => (
                                  <div key={c.command} className="flex items-center justify-between gap-2 text-[11px]">
                                    <span className="font-mono text-cyan-400">/{c.command}</span>
                                    <span className="text-slate-400 truncate">{c.description}</span>
                                  </div>
                                ))}
                              </div>
                            ) : (
                              <div className="text-[11px] text-slate-500">No commands registered on BotFather yet.</div>
                            )}
                          </div>
                        </div>

                        <div className="p-4 bg-slate-950 border border-slate-800 rounded-lg space-y-3">
                          <div className="flex items-center justify-between">
                            <span className="text-xs font-bold text-slate-100">Webhook &amp; Channel Admin Rights</span>
                            <span className="text-[11px] font-mono text-slate-400">
                              {tokenScanReport.webhook?.url ? 'Webhook Mode' : 'Polling Mode'}
                            </span>
                          </div>
                          <div className="space-y-1.5 text-xs">
                            <div className="flex justify-between gap-2">
                              <span className="text-slate-400">Webhook URL</span>
                              <span className="text-slate-200 font-mono truncate max-w-[260px]">
                                {tokenScanReport.webhook?.url || 'None (getUpdates polling)'}
                              </span>
                            </div>
                            <div className="flex justify-between gap-2">
                              <span className="text-slate-400">Pending Updates</span>
                              <span className="text-slate-200 font-mono tabular-nums">
                                {tokenScanReport.webhook?.pendingUpdateCount ?? 0}
                              </span>
                            </div>
                            {tokenScanReport.webhook?.lastErrorMessage && (
                              <div className="text-[11px] text-amber-300 bg-amber-500/10 border border-amber-500/20 rounded px-2.5 py-1.5">
                                Webhook Error: {tokenScanReport.webhook.lastErrorMessage}
                              </div>
                            )}
                          </div>

                          <div className="pt-2 border-t border-slate-800">
                            <div className="text-[11px] font-semibold text-slate-400 mb-1.5">
                              Default Channel Admin Rights
                            </div>
                            {tokenScanReport.defaultAdminRights ? (
                              <div className="grid grid-cols-2 gap-1.5 text-[11px] font-mono">
                                {[
                                  ['can_post_messages', 'Post Messages'],
                                  ['can_edit_messages', 'Edit Messages'],
                                  ['can_delete_messages', 'Delete Messages'],
                                  ['can_manage_chat', 'Manage Chat'],
                                ].map(([key, label]) => (
                                  <div key={key} className="flex items-center justify-between bg-slate-900 px-2 py-1 rounded">
                                    <span className="text-slate-400">{label}</span>
                                    <span
                                      className={
                                        tokenScanReport.defaultAdminRights?.[key]
                                          ? 'text-emerald-400'
                                          : 'text-slate-500'
                                      }
                                    >
                                      {tokenScanReport.defaultAdminRights?.[key] ? 'Yes' : 'No'}
                                    </span>
                                  </div>
                                ))}
                              </div>
                            ) : (
                              <div className="text-[11px] text-slate-500">Default channel rights not configured.</div>
                            )}
                          </div>
                        </div>
                      </div>
                    )}

                    {/* Multi-Channel Scan Table */}
                    {tokenScanReport.channels.length > 0 && (
                      <div className="border border-slate-800 rounded-lg overflow-hidden bg-slate-950">
                        <div className="px-3.5 py-2 border-b border-slate-800 flex items-center justify-between">
                          <span className="text-xs font-semibold text-slate-200 flex items-center gap-1.5">
                            <Users className="w-3.5 h-3.5 text-cyan-400" />
                            <span>Scanned Channels &amp; Permissions ({tokenScanReport.channels.length})</span>
                          </span>
                        </div>
                        <div className="divide-y divide-slate-800">
                          {tokenScanReport.channels.map((ch) => (
                            <div
                              key={ch.chatId}
                              className="px-3.5 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                            >
                              <div className="min-w-0">
                                <div className="flex items-center gap-2">
                                  <span className="font-semibold text-slate-100 truncate">{ch.channelTitle}</span>
                                  <span className="font-mono text-[11px] text-slate-400">{ch.chatId}</span>
                                </div>
                                {ch.error && <div className="text-[11px] text-rose-400 truncate mt-0.5">{ch.error}</div>}
                              </div>

                              <div className="flex flex-wrap items-center gap-3 text-[11px] font-mono tabular-nums shrink-0">
                                <span
                                  className={
                                    ch.canPostMessages
                                      ? 'text-emerald-400'
                                      : ch.reachable
                                      ? 'text-amber-400'
                                      : 'text-rose-400'
                                  }
                                >
                                  {ch.canPostMessages
                                    ? 'Can Post'
                                    : ch.status === 'unauthorized'
                                    ? 'Blocked (Auth)'
                                    : ch.status === 'unscanned'
                                    ? 'Unscanned'
                                    : 'No Post Access'}
                                </span>
                                {ch.reachable && <span className="text-slate-400">Role: {ch.status}</span>}
                                <span className="text-slate-300">
                                  {ch.membersCount !== null ? `${ch.membersCount.toLocaleString()} members` : '—'}
                                </span>
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                    {/* Scanned Channel Admins & Discovered Users Quick Summary */}
                    {tokenScanReport.tokenValid && (
                      <div className="p-3.5 bg-slate-950 border border-slate-800 rounded-lg flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                        <div className="text-xs text-slate-300">
                          <span className="font-semibold text-slate-100">
                            {(tokenScanReport.admins || []).length} Admin Role(s)
                          </span>{' '}
                          across scanned channels &middot;{' '}
                          <span className="font-semibold text-slate-100">
                            {(tokenScanReport.users || []).length} Bot User(s)
                          </span>{' '}
                          discovered for direct SMS
                        </div>
                        <button
                          type="button"
                          onClick={() => setActiveTab('audience')}
                          className="px-3 py-1.5 bg-cyan-600 hover:bg-cyan-500 text-white text-xs font-semibold rounded-lg transition-colors inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
                        >
                          <MessageSquare className="w-3.5 h-3.5" />
                          <span>Open Admins &amp; User SMS</span>
                        </button>
                      </div>
                    )}
                  </>
                ) : (
                  <div className="p-6 text-center text-xs text-slate-400 bg-slate-950 border border-slate-800 rounded-lg">
                    Paste any @BotFather token above and click &ldquo;Scan Token &amp; Info&rdquo; to inspect bot details, commands, webhook queue, and channel permissions.
                  </div>
                )}
              </div>

              {/* Full-Width Auto-Upload System & Live Pipeline Test Panel */}
              <div className="lg:col-span-12 bg-slate-900 border border-slate-800 rounded-xl p-5 space-y-4">
                <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 pb-4 border-b border-slate-800">
                  <div>
                    <div className="flex items-center gap-2.5 flex-wrap">
                      <h3 className="text-sm font-bold text-slate-100">Telegram Auto-Upload System &amp; Pipeline Test</h3>
                      {autoUploadTestReport && (
                        <span
                          className={`text-xs font-mono font-semibold uppercase ${
                            autoUploadTestReport.readiness.overallStatus === 'ready'
                              ? 'text-emerald-400'
                              : autoUploadTestReport.readiness.overallStatus === 'degraded'
                              ? 'text-amber-400'
                              : 'text-rose-400'
                          }`}
                        >
                          · {autoUploadTestReport.readiness.overallStatus}
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-slate-400 mt-0.5">
                      Verify Bot Auth, Auto-Post Queue, FFmpeg/yt-dlp binaries, channel admin permissions, or dispatch a live synthetic {autoUploadTestQuality.toUpperCase()} MP4 test upload
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <select
                      aria-label="Auto-upload test video quality"
                      value={autoUploadTestQuality}
                      onChange={(e) => setAutoUploadTestQuality(e.target.value as any)}
                      className="px-2.5 py-2 bg-slate-950 border border-slate-800 focus:border-cyan-500 rounded-lg text-xs font-mono text-slate-200 outline-none cursor-pointer"
                    >
                      <option value="360p">360p Clip</option>
                      <option value="480p">480p Clip</option>
                      <option value="720p">720p Clip</option>
                      <option value="1080p">1080p Clip</option>
                    </select>

                    <button
                      type="button"
                      onClick={() => handleRunAutoUploadTest('diagnostic')}
                      disabled={actionBusy !== null}
                      className="px-3.5 py-2 bg-slate-950 hover:bg-slate-800 border border-slate-700 text-slate-200 rounded-lg text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
                    >
                      {actionBusy === 'auto-upload-diagnostic' ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin text-cyan-400" />
                      ) : (
                        <Activity className="w-3.5 h-3.5 text-cyan-400" />
                      )}
                      <span>Run System Check</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => handleRunAutoUploadTest('live_message')}
                      disabled={actionBusy !== null}
                      className="px-3.5 py-2 bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-100 rounded-lg text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
                    >
                      {actionBusy === 'auto-upload-live_message' ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Send className="w-3.5 h-3.5 text-indigo-400" />
                      )}
                      <span>Test Text Broadcast</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => handleRunAutoUploadTest('live_video')}
                      disabled={actionBusy !== null}
                      className="px-3.5 py-2 bg-cyan-600 hover:bg-cyan-500 text-white rounded-lg text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
                    >
                      {actionBusy === 'auto-upload-live_video' ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Play className="w-3.5 h-3.5" />
                      )}
                      <span>Run Live {autoUploadTestQuality.toUpperCase()} Video Test</span>
                    </button>
                  </div>
                </div>

                {/* Target Channel Scope Selector */}
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="flex flex-wrap items-center gap-3">
                    <span className="text-[11px] font-medium text-slate-400 uppercase tracking-wider">
                      Test Target Channels:
                    </span>
                    <button
                      type="button"
                      onClick={() => setAutoUploadTestTargetChats([])}
                      className={`text-xs font-medium cursor-pointer ${
                        autoUploadTestTargetChats.length === 0 ? 'text-cyan-400 underline' : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      All Enabled ({activeChannelCount})
                    </button>
                    {channels.filter((c) => c.enabled !== false).map((ch) => {
                      const active = autoUploadTestTargetChats.includes(ch.chatId);
                      return (
                        <label key={ch.chatId} className="inline-flex items-center gap-1.5 text-xs text-slate-300 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={active}
                            onChange={(e) => {
                              if (e.target.checked) {
                                setAutoUploadTestTargetChats((prev) => [...prev, ch.chatId]);
                              } else {
                                setAutoUploadTestTargetChats((prev) => prev.filter((id) => id !== ch.chatId));
                              }
                            }}
                            className="rounded border-slate-700 bg-slate-950 text-cyan-500"
                          />
                          <span className="font-mono">{ch.chatId}</span>
                        </label>
                      );
                    })}
                  </div>

                  {autoUploadTestReport && (
                    <span className="text-[11px] font-mono tabular-nums text-slate-500">
                      Last verified: {new Date(autoUploadTestReport.testedAt).toLocaleTimeString()} · Gateway {autoUploadTestReport.pingMs} ms
                    </span>
                  )}
                </div>

                {/* 4-Stage Pipeline Status Matrix */}
                {autoUploadTestReport ? (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    {autoUploadTestReport.readiness.stages.map((st) => (
                      <div
                        key={st.id}
                        className="p-3.5 bg-slate-950 border border-slate-800 rounded-lg flex items-start gap-3"
                      >
                        {st.status === 'pass' ? (
                          <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                        ) : st.status === 'warn' ? (
                          <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                        ) : (
                          <Ban className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
                        )}
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-semibold text-slate-100">{st.title}</span>
                            <span
                              className={`text-[11px] font-mono uppercase ${
                                st.status === 'pass'
                                  ? 'text-emerald-400'
                                  : st.status === 'warn'
                                  ? 'text-amber-400'
                                  : 'text-rose-400'
                              }`}
                            >
                              {st.status}
                            </span>
                          </div>
                          <p className="text-xs text-slate-300 mt-0.5">{st.summary}</p>
                          {st.fixHint && (
                            <p className="text-[11px] text-slate-400 mt-1">Fix: {st.fixHint}</p>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="p-6 text-center text-xs text-slate-400 bg-slate-950 border border-slate-800 rounded-lg">
                    Click &ldquo;Run System Check&rdquo; or &ldquo;Run Live 360p Video Test&rdquo; to inspect all 4 auto-upload pipeline stages.
                  </div>
                )}

                {/* Live Upload Test Delivery Result Report */}
                {autoUploadTestReport?.liveTest && (
                  <div
                    className={`p-4 rounded-lg border space-y-2.5 ${
                      autoUploadTestReport.liveTest.success
                        ? 'bg-emerald-500/5 border-emerald-500/30'
                        : 'bg-rose-500/5 border-rose-500/30'
                    }`}
                  >
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                      <div className="text-xs font-semibold text-slate-100">
                        {autoUploadTestReport.liveTest.type === 'live_video'
                          ? `Live ${(autoUploadTestReport.liveTest.quality || '360p').toUpperCase()} Video Auto-Upload Test`
                          : 'Live Channel Message Test'}{' '}
                        —{' '}
                        <span className={autoUploadTestReport.liveTest.success ? 'text-emerald-400' : 'text-rose-400'}>
                          {autoUploadTestReport.liveTest.successCount}/{autoUploadTestReport.liveTest.totalTargets} Delivered
                        </span>
                      </div>
                      <div className="text-[11px] font-mono tabular-nums text-slate-400">
                        {autoUploadTestReport.liveTest.taskId ? `Task ${autoUploadTestReport.liveTest.taskId}` : 'Pre-flight check'}
                        {autoUploadTestReport.liveTest.formattedSize ? ` · ${autoUploadTestReport.liveTest.formattedSize}` : ''}
                      </div>
                    </div>

                    <div className="text-xs text-slate-300">{autoUploadTestReport.liveTest.message}</div>

                    {autoUploadTestReport.liveTest.results.length > 0 && (
                      <div className="divide-y divide-slate-800 border border-slate-800 rounded-lg bg-slate-950/70">
                        {autoUploadTestReport.liveTest.results.map((r) => (
                          <div
                            key={r.targetChat}
                            className="px-3 py-2 flex items-center justify-between gap-3 text-xs"
                          >
                            <div className="min-w-0">
                              <span className="font-mono text-slate-200">{r.targetChat}</span>
                              {r.error && <div className="text-[11px] text-rose-400 truncate">{r.error}</div>}
                            </div>
                            {r.success ? (
                              r.channelPostUrl ? (
                                <a
                                  href={r.channelPostUrl}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="text-emerald-400 hover:underline font-medium shrink-0 inline-flex items-center gap-1"
                                >
                                  <span>View Post</span>
                                  <ExternalLink className="w-3 h-3" />
                                </a>
                              ) : (
                                <span className="text-emerald-400 font-medium shrink-0">Delivered</span>
                              )
                            ) : (
                              <span className="text-rose-400 font-medium shrink-0">Failed</span>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* TAB 2: CHANNELS & ADMIN PERMISSIONS */}
          {activeTab === 'channels' && (
            <div className="bg-slate-900 border border-slate-800 rounded-xl p-5 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <h3 className="text-sm font-bold text-slate-100">Connected Channels & Admin Rights</h3>
                  <p className="text-xs text-slate-400 mt-0.5">
                    Manage multi-channel broadcast targets, custom per-channel bots, caption templates, and live permissions
                  </p>
                </div>
                <div className="flex items-center gap-2 flex-wrap shrink-0">
                  <button
                    type="button"
                    onClick={() => handleCheckChannelAdmin()}
                    disabled={actionBusy !== null}
                    className="px-3 py-1.5 bg-slate-950 hover:bg-slate-800 border border-slate-700 text-slate-200 rounded-lg text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap cursor-pointer disabled:opacity-50"
                  >
                    <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
                    <span>{actionBusy === 'check-all' ? 'Checking...' : 'Verify Admin Rights'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleTestBroadcastAll}
                    disabled={actionBusy !== null}
                    className="px-3 py-1.5 bg-slate-950 hover:bg-slate-800 border border-slate-700 text-slate-200 rounded-lg text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap cursor-pointer disabled:opacity-50"
                  >
                    <Send className="w-3.5 h-3.5 text-cyan-400" />
                    <span>{actionBusy === 'test-all' ? 'Testing...' : 'Send Test Post'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowAddChannel(!showAddChannel)}
                    className="px-3 py-1.5 bg-cyan-600 hover:bg-cyan-500 text-white rounded-lg text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Add Channel</span>
                  </button>
                </div>
              </div>

              {showAddChannel && (
                <form
                  onSubmit={handleAddChannel}
                  className="bg-slate-950 border border-slate-800 rounded-lg p-4 grid grid-cols-1 md:grid-cols-2 gap-3"
                >
                  <div>
                    <label className="block text-[11px] font-medium text-slate-400 mb-1">
                      Channel Username / Link / ID *
                    </label>
                    <input
                      type="text"
                      required
                      value={newChannelInput}
                      onChange={(e) => setNewChannelInput(e.target.value)}
                      placeholder="@channel or https://t.me/channel"
                      className="w-full px-3 py-2 bg-slate-900 border border-slate-800 focus:border-cyan-500 rounded-lg text-xs text-slate-100 font-mono outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-400 mb-1">
                      Display Name (Optional)
                    </label>
                    <input
                      type="text"
                      value={newChannelTitle}
                      onChange={(e) => setNewChannelTitle(e.target.value)}
                      placeholder="Auto-detected if left blank"
                      className="w-full px-3 py-2 bg-slate-900 border border-slate-800 focus:border-cyan-500 rounded-lg text-xs text-slate-100 outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-400 mb-1">
                      Dedicated Bot Token (Optional)
                    </label>
                    <input
                      type="password"
                      value={newChannelBotToken}
                      onChange={(e) => setNewChannelBotToken(e.target.value)}
                      placeholder="Uses primary bot if empty"
                      className="w-full px-3 py-2 bg-slate-900 border border-slate-800 focus:border-cyan-500 rounded-lg text-xs text-slate-100 font-mono outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-400 mb-1">
                      Custom Caption Template (Optional)
                    </label>
                    <input
                      type="text"
                      value={newChannelCaption}
                      onChange={(e) => setNewChannelCaption(e.target.value)}
                      placeholder="Variables: {title}, {size}, {channel}, {part}"
                      className="w-full px-3 py-2 bg-slate-900 border border-slate-800 focus:border-cyan-500 rounded-lg text-xs text-slate-100 outline-none"
                    />
                  </div>
                  <div className="md:col-span-2 flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setShowAddChannel(false)}
                      className="px-3 py-1.5 text-xs text-slate-400 hover:text-slate-200 cursor-pointer"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      disabled={actionBusy !== null}
                      className="px-4 py-1.5 bg-cyan-600 hover:bg-cyan-500 text-white rounded-lg text-xs font-semibold cursor-pointer"
                    >
                      Save Channel
                    </button>
                  </div>
                </form>
              )}

              {editingChannel && (
                <form
                  onSubmit={handleSaveChannelEdit}
                  className="bg-slate-950 border border-cyan-500/40 rounded-lg p-4 space-y-3"
                >
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-cyan-300 font-mono">
                      Editing {editingChannel.chatId}
                    </span>
                    <button
                      type="button"
                      onClick={() => setEditingChannel(null)}
                      className="text-slate-400 hover:text-white cursor-pointer"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[11px] text-slate-400 mb-1">Channel Title</label>
                      <input
                        type="text"
                        value={editTitle}
                        onChange={(e) => setEditTitle(e.target.value)}
                        className="w-full px-3 py-2 bg-slate-900 border border-slate-800 rounded-lg text-xs text-slate-100 outline-none"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] text-slate-400 mb-1">
                        Dedicated Bot Token (Leave blank to use default bot)
                      </label>
                      <input
                        type="password"
                        value={editBotToken}
                        onChange={(e) => setEditBotToken(e.target.value)}
                        placeholder={editingChannel.botToken ? 'Token configured (leave blank to clear)' : 'Default bot'}
                        className="w-full px-3 py-2 bg-slate-900 border border-slate-800 rounded-lg text-xs text-slate-100 font-mono outline-none"
                      />
                    </div>
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-400 mb-1">
                      Custom HTML Caption Template ({'{title}'}, {'{size}'}, {'{channel}'}, {'{part}'})
                    </label>
                    <textarea
                      rows={2}
                      value={editCaption}
                      onChange={(e) => setEditCaption(e.target.value)}
                      className="w-full px-3 py-2 bg-slate-900 border border-slate-800 rounded-lg text-xs text-slate-100 outline-none resize-none"
                    />
                  </div>
                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setEditingChannel(null)}
                      className="px-3 py-1.5 text-xs text-slate-400 hover:text-slate-200 cursor-pointer"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      disabled={actionBusy !== null}
                      className="px-4 py-1.5 bg-cyan-600 hover:bg-cyan-500 text-white rounded-lg text-xs font-semibold cursor-pointer"
                    >
                      Save Settings
                    </button>
                  </div>
                </form>
              )}

              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-800 text-[11px] font-semibold text-slate-400 uppercase tracking-wider">
                      <th className="py-2.5 pr-4">Channel</th>
                      <th className="py-2.5 pr-4">Bot Assignment</th>
                      <th className="py-2.5 pr-4">Admin & Posting Rights</th>
                      <th className="py-2.5 pr-4">Broadcast</th>
                      <th className="py-2.5 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800 text-xs">
                    {channels.map((ch) => {
                      const check = adminChecks[ch.chatId.toLowerCase()];
                      const isOfficial = ch.chatId.toLowerCase() === '@fluxload';
                      const tmeHref = ch.chatId.startsWith('@')
                        ? `https://t.me/${ch.chatId.replace('@', '')}`
                        : null;

                      return (
                        <tr key={ch.chatId} className="hover:bg-slate-950/60">
                          <td className="py-3 pr-4">
                            <div className="font-semibold text-slate-100">{ch.channelTitle || ch.chatId}</div>
                            <div className="text-[11px] font-mono text-slate-400 mt-0.5 flex items-center gap-2">
                              <span>{ch.chatId}</span>
                              {check?.membersCount !== null && check?.membersCount !== undefined && (
                                <>
                                  <span className="text-slate-600">·</span>
                                  <span className="tabular-nums text-slate-300">
                                    {check.membersCount.toLocaleString()} members
                                  </span>
                                </>
                              )}
                            </div>
                          </td>
                          <td className="py-3 pr-4 text-slate-300 font-mono text-[11px]">
                            {ch.botUsername ? `@${ch.botUsername} (Dedicated)` : `@${botUsername} (Primary)`}
                          </td>
                          <td className="py-3 pr-4">
                            {check ? (
                              check.isAdministrator ? (
                                <div className="text-emerald-400 font-medium">
                                  Admin · {check.canPostMessages ? 'Can Post' : 'No Post Right'}
                                  {check.canEditMessages ? ' · Edit' : ''}
                                </div>
                              ) : (
                                <div className="text-rose-400 font-medium">
                                  {check.error || `Status: ${check.status}`}
                                </div>
                              )
                            ) : (
                              <button
                                type="button"
                                onClick={() => handleCheckChannelAdmin(ch.chatId)}
                                className="text-cyan-400 hover:text-cyan-300 text-xs underline cursor-pointer"
                              >
                                Check live permissions
                              </button>
                            )}
                          </td>
                          <td className="py-3 pr-4">
                            <button
                              type="button"
                              onClick={() => handleToggleChannel(ch)}
                              className={`font-semibold cursor-pointer ${
                                ch.enabled !== false ? 'text-emerald-400' : 'text-slate-500'
                              }`}
                            >
                              {ch.enabled !== false ? 'Enabled' : 'Paused'}
                            </button>
                          </td>
                          <td className="py-3 text-right">
                            <div className="inline-flex items-center gap-2">
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingChannel(ch);
                                  setEditTitle(ch.channelTitle || '');
                                  setEditBotToken('');
                                  setEditCaption(ch.customCaption || '');
                                }}
                                className="p-1.5 text-slate-400 hover:text-cyan-400 rounded-md hover:bg-slate-800 cursor-pointer"
                                title="Edit channel bot & caption"
                              >
                                <Edit3 className="w-3.5 h-3.5" />
                              </button>
                              {tmeHref && (
                                <a
                                  href={tmeHref}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="p-1.5 text-slate-400 hover:text-sky-400 rounded-md hover:bg-slate-800"
                                  title="Open on Telegram"
                                >
                                  <ExternalLink className="w-3.5 h-3.5" />
                                </a>
                              )}
                              {!isOfficial && (
                                <button
                                  type="button"
                                  onClick={() => handleRemoveChannel(ch.chatId)}
                                  className="p-1.5 text-slate-400 hover:text-rose-400 rounded-md hover:bg-slate-800 cursor-pointer"
                                  title="Remove channel"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* TAB: ADMINS & USER SMS (BOT TOKEN -> SEE ALL ADMINS + SEND DIRECT USER SMS) */}
          {activeTab === 'audience' && (() => {
            const scannedAdmins = tokenScanReport?.admins || [];
            const uniqueAdminChannels = Array.from(new Set(scannedAdmins.map((a) => a.chatId)));
            const filteredAdmins = scannedAdmins.filter((a) =>
              adminChannelFilter === 'all' ? true : a.chatId === adminChannelFilter
            );

            // Merge persisted botUsers with any freshly scanned users from external token scan
            const combinedUsersMap = new Map<string, BotUserRecord>();
            for (const u of botUsers) {
              combinedUsersMap.set(u.chatId.toLowerCase(), u);
            }
            for (const u of tokenScanReport?.users || []) {
              if (!combinedUsersMap.has(u.chatId.toLowerCase())) {
                combinedUsersMap.set(u.chatId.toLowerCase(), u);
              }
            }
            const combinedUsers = Array.from(combinedUsersMap.values());
            const filteredUsers = combinedUsers.filter((u) => {
              if (!botUsersSearch.trim()) return true;
              const q = botUsersSearch.toLowerCase();
              return (
                (u.displayName || '').toLowerCase().includes(q) ||
                (u.username || '').toLowerCase().includes(q) ||
                u.chatId.toLowerCase().includes(q) ||
                (u.lastMessageText || '').toLowerCase().includes(q)
              );
            });

            const usingCustomToken = Boolean(botTokenInput.trim());

            return (
              <div className="space-y-4">
                {/* Token Target & Scan Header */}
                <div className="bg-slate-900 border border-slate-800 rounded-xl p-5 space-y-3">
                  <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                    <div>
                      <div className="flex items-center gap-2.5 flex-wrap">
                        <h3 className="text-sm font-bold text-slate-100">
                          Bot Token Admin Explorer &amp; Direct User SMS
                        </h3>
                        {tokenScanReport && (
                          <span
                            className={`text-xs font-mono font-semibold uppercase ${
                              tokenScanReport.tokenValid ? 'text-emerald-400' : 'text-rose-400'
                            }`}
                          >
                            ·{' '}
                            {tokenScanReport.tokenValid
                              ? `@${tokenScanReport.summary.username || tokenScanReport.summary.botId}`
                              : tokenScanReport.telegramError || 'Unauthorized'}
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-slate-400 mt-0.5">
                        Inspect every channel creator &amp; administrator, discover users who messaged your bot, and send direct SMS using any bot token
                      </p>
                    </div>

                    <button
                      type="button"
                      onClick={() => {
                        handleScanBotToken({ useSavedToken: !botTokenInput.trim() });
                        loadBotUsers(true);
                      }}
                      disabled={actionBusy !== null}
                      className="px-4 py-2 bg-cyan-600 hover:bg-cyan-500 text-white rounded-lg text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
                    >
                      {actionBusy === 'scan-token' ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <ScanLine className="w-3.5 h-3.5" />
                      )}
                      <span>{usingCustomToken ? 'Scan Pasted Token Admins & Users' : 'Scan All Admins & Bot Users'}</span>
                    </button>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-12 gap-3 pt-1">
                    <div className="md:col-span-8 relative">
                      <label htmlFor="audience-bot-token-input" className="sr-only">
                        Bot Token Override for Admin Scan and User SMS
                      </label>
                      <input
                        id="audience-bot-token-input"
                        type={showBotTokenInput ? 'text' : 'password'}
                        value={botTokenInput}
                        onChange={(e) => setBotTokenInput(e.target.value)}
                        placeholder="Optional @BotFather token override (leave blank to use saved active bot token)"
                        className="w-full pl-3 pr-9 py-2 bg-slate-950 border border-slate-800 focus:border-cyan-500 rounded-lg text-xs text-slate-100 font-mono outline-none"
                      />
                      <button
                        type="button"
                        onClick={() => setShowBotTokenInput((v) => !v)}
                        aria-label={showBotTokenInput ? 'Hide token override' : 'Show token override'}
                        className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-500 hover:text-slate-300 p-1 cursor-pointer"
                      >
                        {showBotTokenInput ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                      </button>
                    </div>

                    <div className="md:col-span-4 px-3 py-2 bg-slate-950 border border-slate-800 rounded-lg flex items-center justify-between text-xs font-mono">
                      <span className="text-slate-400">Active Token:</span>
                      <span className="text-slate-200 truncate max-w-[180px]">
                        {usingCustomToken ? 'Using Pasted Input' : cfg?.botTokenMasked || 'Not set'}
                      </span>
                    </div>
                  </div>
                </div>

                {/* Panel 1: All Channel & Bot Admins */}
                <div
                  data-testid="bot-admins-panel"
                  className="bg-slate-900 border border-slate-800 rounded-xl overflow-hidden"
                >
                  <div className="p-4 border-b border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div>
                      <h4 className="text-sm font-bold text-slate-100">
                        All Bot &amp; Channel Admins ({filteredAdmins.length})
                      </h4>
                      <p className="text-xs text-slate-400 mt-0.5">
                        Creators, human moderators, and bots with administrator privileges retrieved from Telegram API
                      </p>
                    </div>

                    <select
                      aria-label="Filter admins by channel"
                      value={adminChannelFilter}
                      onChange={(e) => setAdminChannelFilter(e.target.value)}
                      className="px-3 py-1.5 bg-slate-950 border border-slate-800 focus:border-cyan-500 rounded-lg text-xs font-mono text-slate-200 outline-none"
                    >
                      <option value="all">All Channels ({scannedAdmins.length})</option>
                      {uniqueAdminChannels.map((cid) => (
                        <option key={cid} value={cid}>
                          {cid}
                        </option>
                      ))}
                    </select>
                  </div>

                  {filteredAdmins.length > 0 ? (
                    <div className="overflow-x-auto">
                      <table className="w-full text-left border-collapse">
                        <thead>
                          <tr className="border-b border-slate-800 bg-slate-950/60 text-[11px] font-semibold text-slate-400 uppercase tracking-wider">
                            <th className="py-2.5 px-4">Admin User</th>
                            <th className="py-2.5 px-4">Channel</th>
                            <th className="py-2.5 px-4">Role &amp; Type</th>
                            <th className="py-2.5 px-4">Permissions</th>
                            <th className="py-2.5 px-4 text-right">Direct Action</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-800 text-xs">
                          {filteredAdmins.map((adm) => {
                            const perms: string[] = [];
                            if (adm.canPostMessages) perms.push('Post');
                            if (adm.canEditMessages) perms.push('Edit');
                            if (adm.canDeleteMessages) perms.push('Delete');
                            if (adm.canManageChat) perms.push('Manage');
                            if (adm.canInviteUsers) perms.push('Invite');
                            if (adm.canPromoteMembers) perms.push('Promote');

                            return (
                              <tr key={`${adm.chatId}-${adm.userId}`} className="hover:bg-slate-950/50">
                                <td className="py-2.5 px-4">
                                  <div className="font-semibold text-slate-100">{adm.displayName}</div>
                                  <div className="text-[11px] font-mono text-slate-400">
                                    {adm.username ? `@${adm.username} · ` : ''}ID #{adm.userId}
                                  </div>
                                </td>
                                <td className="py-2.5 px-4">
                                  <div className="text-slate-200 font-medium">{adm.channelTitle}</div>
                                  <div className="text-[11px] font-mono text-slate-500">{adm.chatId}</div>
                                </td>
                                <td className="py-2.5 px-4 font-mono text-[11px]">
                                  <div className={adm.role === 'creator' ? 'text-amber-300 font-semibold' : 'text-cyan-300'}>
                                    {adm.role === 'creator' ? 'Owner / Creator' : adm.customTitle || 'Administrator'}
                                  </div>
                                  <div className="text-slate-500">{adm.isBot ? 'Bot Account' : 'Human Admin'}</div>
                                </td>
                                <td className="py-2.5 px-4 text-[11px] text-slate-300 font-mono">
                                  {perms.length > 0 ? perms.join(' · ') : 'Basic Admin'}
                                </td>
                                <td className="py-2.5 px-4 text-right">
                                  {!adm.isBot && (
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setSmsSelectedTargets((prev) =>
                                          prev.includes(adm.userId) ? prev : [...prev, adm.userId]
                                        );
                                        document
                                          .querySelector('[data-testid="bot-user-sms-panel"]')
                                          ?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
                                      }}
                                      className="px-2.5 py-1 bg-slate-950 hover:bg-slate-800 border border-slate-700 text-cyan-300 rounded text-[11px] font-semibold whitespace-nowrap cursor-pointer"
                                    >
                                      Target SMS
                                    </button>
                                  )}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  ) : (
                    <div className="p-6 text-center text-xs text-slate-400">
                      {tokenScanReport && !tokenScanReport.tokenValid
                        ? `Cannot list channel admins while token auth is rejected (${tokenScanReport.telegramError || 'Unauthorized'}). Paste a valid @BotFather token above and click "Scan All Admins & Bot Users".`
                        : 'No channel administrators retrieved yet. Ensure the bot is added to your channels and click "Scan All Admins & Bot Users".'}
                    </div>
                  )}
                </div>

                {/* Panel 2 + Panel 3 Grid: Bot Users Directory + Direct Bot User SMS Composer */}
                <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
                  {/* Left: Discovered Bot Users & Manual Contacts */}
                  <div
                    data-testid="bot-users-panel"
                    className="lg:col-span-5 bg-slate-900 border border-slate-800 rounded-xl p-5 flex flex-col gap-3.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <h4 className="text-sm font-bold text-slate-100">
                          Bot Users &amp; Recipients ({combinedUsers.length})
                        </h4>
                        <p className="text-xs text-slate-400 mt-0.5">
                          Users captured from webhooks, polling, updates scan, or added manually
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => loadBotUsers(false)}
                        disabled={botUsersLoading}
                        aria-label="Refresh bot users"
                        className="p-2 bg-slate-950 hover:bg-slate-800 border border-slate-800 text-slate-300 rounded-lg cursor-pointer"
                      >
                        <RefreshCw className={`w-3.5 h-3.5 ${botUsersLoading ? 'animate-spin text-cyan-400' : ''}`} />
                      </button>
                    </div>

                    {/* Add Manual User ID / @username */}
                    <form onSubmit={handleAddBotUser} className="grid grid-cols-12 gap-2">
                      <input
                        type="text"
                        value={newBotUserChatId}
                        onChange={(e) => setNewBotUserChatId(e.target.value)}
                        placeholder="User Chat ID or @username"
                        className="col-span-6 px-2.5 py-2 bg-slate-950 border border-slate-800 focus:border-cyan-500 rounded-lg text-xs text-slate-100 font-mono outline-none"
                      />
                      <input
                        type="text"
                        value={newBotUserName}
                        onChange={(e) => setNewBotUserName(e.target.value)}
                        placeholder="Label (opt.)"
                        className="col-span-4 px-2.5 py-2 bg-slate-950 border border-slate-800 focus:border-cyan-500 rounded-lg text-xs text-slate-100 outline-none"
                      />
                      <button
                        type="submit"
                        disabled={actionBusy !== null || !newBotUserChatId.trim()}
                        aria-label="Add bot user contact"
                        className="col-span-2 py-2 bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-100 rounded-lg text-xs font-semibold flex items-center justify-center cursor-pointer disabled:opacity-50"
                      >
                        <UserPlus className="w-3.5 h-3.5" />
                      </button>
                    </form>

                    {/* Search + Quick Select All / Clear */}
                    <div className="flex items-center gap-2">
                      <div className="relative flex-1">
                        <Search className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-1/2 -translate-y-1/2" />
                        <input
                          type="text"
                          value={botUsersSearch}
                          onChange={(e) => setBotUsersSearch(e.target.value)}
                          placeholder="Search user name, @handle, or ID..."
                          className="w-full pl-8 pr-3 py-1.5 bg-slate-950 border border-slate-800 focus:border-cyan-500 rounded-lg text-xs text-slate-100 outline-none"
                        />
                      </div>
                      <button
                        type="button"
                        onClick={() => setSmsSelectedTargets(filteredUsers.map((u) => u.chatId))}
                        disabled={filteredUsers.length === 0}
                        className="px-2.5 py-1.5 bg-slate-950 hover:bg-slate-800 border border-slate-800 text-slate-300 rounded-lg text-[11px] font-medium cursor-pointer disabled:opacity-40"
                      >
                        Select All
                      </button>
                      <button
                        type="button"
                        onClick={() => setSmsSelectedTargets([])}
                        className="px-2.5 py-1.5 bg-slate-950 hover:bg-slate-800 border border-slate-800 text-slate-400 rounded-lg text-[11px] font-medium cursor-pointer"
                      >
                        Clear
                      </button>
                    </div>

                    {/* Users List */}
                    <div className="divide-y divide-slate-800 border border-slate-800 rounded-lg bg-slate-950 max-h-80 overflow-y-auto">
                      {filteredUsers.length > 0 ? (
                        filteredUsers.map((u) => {
                          const checked = smsSelectedTargets.includes(u.chatId);
                          return (
                            <div key={u.chatId} className="px-3 py-2.5 flex items-center justify-between gap-2 text-xs">
                              <label className="flex items-start gap-2.5 min-w-0 flex-1 cursor-pointer">
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  onChange={(e) => {
                                    if (e.target.checked) {
                                      setSmsSelectedTargets((prev) => [...prev, u.chatId]);
                                    } else {
                                      setSmsSelectedTargets((prev) => prev.filter((id) => id !== u.chatId));
                                    }
                                  }}
                                  className="mt-0.5 rounded border-slate-700 bg-slate-900 text-cyan-500"
                                />
                                <div className="min-w-0 flex-1">
                                  <div className="flex items-center gap-1.5">
                                    <span className="font-semibold text-slate-100 truncate">{u.displayName}</span>
                                    <span className="text-[10px] font-mono text-slate-500 uppercase">{u.chatType}</span>
                                  </div>
                                  <div className="text-[11px] font-mono text-slate-400 truncate">
                                    {u.username ? `@${u.username} · ` : ''}{u.chatId}
                                    {u.messageCount > 0 ? ` · ${u.messageCount} msg` : ''}
                                  </div>
                                  {u.lastMessageText && (
                                    <div className="text-[11px] text-slate-500 truncate mt-0.5">
                                      Last: {u.lastMessageText}
                                    </div>
                                  )}
                                </div>
                              </label>
                              <button
                                type="button"
                                onClick={() => handleDeleteBotUser(u.chatId)}
                                aria-label={`Remove ${u.displayName}`}
                                className="p-1 text-slate-500 hover:text-rose-400 shrink-0 cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          );
                        })
                      ) : (
                        <div className="p-6 text-center text-xs text-slate-500">
                          No bot users recorded yet. Users who send /start or message your bot are auto-saved here, or add a Chat ID above.
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Right: Bot User SMS Composer (sendMessage) */}
                  <form
                    data-testid="bot-user-sms-panel"
                    onSubmit={handleSendUserSms}
                    className="lg:col-span-7 bg-slate-900 border border-slate-800 rounded-xl p-5 space-y-4"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <h4 className="text-sm font-bold text-slate-100">Bot User SMS Sender (sendMessage)</h4>
                        <p className="text-xs text-slate-400 mt-0.5">
                          Send direct Telegram messages from your bot to selected users, admins, or all discovered bot subscribers
                        </p>
                      </div>
                      <select
                        aria-label="SMS parse mode"
                        value={smsParseMode}
                        onChange={(e) => setSmsParseMode(e.target.value as any)}
                        className="px-2.5 py-1.5 bg-slate-950 border border-slate-800 rounded-lg text-xs text-slate-200 outline-none"
                      >
                        <option value="HTML">HTML</option>
                        <option value="MarkdownV2">MarkdownV2</option>
                        <option value="Plain">Plain Text</option>
                      </select>
                    </div>

                    {/* Target Summary & Custom Recipients */}
                    <div className="space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                        <span className="text-slate-400">
                          Selected from list:{' '}
                          <span className="font-mono font-semibold text-cyan-400">
                            {smsSelectedTargets.length} user(s)
                          </span>
                        </span>
                        <label className="inline-flex items-center gap-2 text-xs text-slate-200 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={smsSendToAllUsers}
                            onChange={(e) => setSmsSendToAllUsers(e.target.checked)}
                            className="rounded border-slate-700 bg-slate-950 text-cyan-500"
                          />
                          <span>Send to ALL Discovered Bot Users ({combinedUsers.length})</span>
                        </label>
                      </div>

                      <div>
                        <label htmlFor="bot-sms-raw-targets" className="block text-[11px] font-medium text-slate-400 mb-1">
                          Direct Chat IDs or @usernames (comma or newline separated)
                        </label>
                        <input
                          id="bot-sms-raw-targets"
                          type="text"
                          value={smsRawTargets}
                          onChange={(e) => setSmsRawTargets(e.target.value)}
                          placeholder="e.g., 512345678, @username, -100123456789"
                          className="w-full px-3 py-2 bg-slate-950 border border-slate-800 focus:border-cyan-500 rounded-lg text-xs text-slate-100 font-mono outline-none"
                        />
                      </div>
                    </div>

                    <div>
                      <label htmlFor="bot-sms-message-body" className="block text-[11px] font-medium text-slate-400 mb-1">
                        SMS Message Body
                      </label>
                      <textarea
                        id="bot-sms-message-body"
                        rows={4}
                        required
                        value={smsText}
                        onChange={(e) => setSmsText(e.target.value)}
                        placeholder={
                          smsParseMode === 'HTML'
                            ? '<b>Important Notice:</b> New video uploads are live on @FluxLoad!'
                            : 'Write direct message to send to bot users...'
                        }
                        className="w-full p-3 bg-slate-950 border border-slate-800 focus:border-cyan-500 rounded-lg text-xs text-slate-100 font-mono outline-none resize-y"
                      />
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <input
                        type="text"
                        value={smsBtnText}
                        onChange={(e) => setSmsBtnText(e.target.value)}
                        placeholder="Optional Inline Button Label"
                        className="px-3 py-2 bg-slate-950 border border-slate-800 focus:border-cyan-500 rounded-lg text-xs text-slate-100 outline-none"
                      />
                      <input
                        type="url"
                        value={smsBtnUrl}
                        onChange={(e) => setSmsBtnUrl(e.target.value)}
                        placeholder="https://t.me/FluxLoad (Button URL)"
                        className="px-3 py-2 bg-slate-950 border border-slate-800 focus:border-cyan-500 rounded-lg text-xs text-slate-100 font-mono outline-none"
                      />
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                      <div className="flex flex-wrap items-center gap-4 text-xs text-slate-300">
                        <label className="inline-flex items-center gap-1.5 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={smsSilent}
                            onChange={(e) => setSmsSilent(e.target.checked)}
                            className="rounded border-slate-700 bg-slate-950 text-cyan-500"
                          />
                          <span>Silent SMS</span>
                        </label>
                        <label className="inline-flex items-center gap-1.5 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={smsDisablePreview}
                            onChange={(e) => setSmsDisablePreview(e.target.checked)}
                            className="rounded border-slate-700 bg-slate-950 text-cyan-500"
                          />
                          <span>Disable Link Preview</span>
                        </label>
                      </div>

                      <button
                        type="submit"
                        disabled={actionBusy !== null || !smsText.trim()}
                        className="px-4 py-2 bg-cyan-600 hover:bg-cyan-500 text-white text-xs font-semibold rounded-lg transition-colors flex items-center gap-1.5 whitespace-nowrap cursor-pointer disabled:opacity-50"
                      >
                        {actionBusy === 'send-user-sms' ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Send className="w-3.5 h-3.5" />
                        )}
                        <span>Send Bot SMS</span>
                      </button>
                    </div>

                    <div className="text-[11px] text-slate-500">
                      Note: Per Telegram Bot API policy, bots can send direct private messages only to users who have initiated a conversation with the bot via /start or an active channel/group chat ID.
                    </div>

                    {/* Per-User SMS Delivery Receipt */}
                    {(smsResults.length > 0 || smsSummaryMsg) && (
                      <div className="border-t border-slate-800 pt-3 space-y-2">
                        {smsSummaryMsg && (
                          <div className="text-xs font-semibold text-slate-200">{smsSummaryMsg}</div>
                        )}
                        {smsResults.length > 0 && (
                          <div className="divide-y divide-slate-800 border border-slate-800 rounded-lg bg-slate-950 max-h-44 overflow-y-auto">
                            {smsResults.map((r) => (
                              <div key={r.chatId} className="px-3 py-2 flex items-center justify-between gap-2 text-xs">
                                <div className="min-w-0">
                                  <div className="font-mono text-slate-200 truncate">
                                    {r.label} ({r.chatId})
                                  </div>
                                  {r.error && <div className="text-[11px] text-rose-400 truncate">{r.error}</div>}
                                </div>
                                <div className="font-mono tabular-nums text-[11px] shrink-0">
                                  {r.success ? (
                                    <span className="text-emerald-400">
                                      Sent #{r.messageId} · {r.latencyMs}ms
                                    </span>
                                  ) : (
                                    <span className="text-rose-400">Failed · {r.latencyMs}ms</span>
                                  )}
                                </div>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    )}
                  </form>
                </div>
              </div>
            );
          })()}

          {/* TAB 3: BROADCAST COMPOSER & SLASH COMMANDS */}
          {activeTab === 'broadcast' && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
              {/* Left: Announcement Broadcaster */}
              <form
                onSubmit={handleSendCustomBroadcast}
                className="lg:col-span-7 bg-slate-900 border border-slate-800 rounded-xl p-5 space-y-4"
              >
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-bold text-slate-100">Custom Channel Broadcast</h3>
                    <p className="text-xs text-slate-400 mt-0.5">
                      Post formatted notices, updates, or inline link buttons directly across your channels
                    </p>
                  </div>
                  <select
                    value={broadcastParseMode}
                    onChange={(e) => setBroadcastParseMode(e.target.value as any)}
                    className="px-2.5 py-1.5 bg-slate-950 border border-slate-800 rounded-lg text-xs text-slate-200 outline-none"
                  >
                    <option value="HTML">HTML</option>
                    <option value="MarkdownV2">MarkdownV2</option>
                    <option value="Plain">Plain Text</option>
                  </select>
                </div>

                {/* Target Channels Selection */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-[11px] text-slate-400">
                    <span>
                      Target Channels ({broadcastSelectedChats.length === 0 ? `All ${activeChannelCount} Active` : `${broadcastSelectedChats.length} Selected`})
                    </span>
                    {broadcastSelectedChats.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setBroadcastSelectedChats([])}
                        className="text-cyan-400 hover:underline cursor-pointer"
                      >
                        Reset to All Active
                      </button>
                    )}
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {channels.map((ch) => {
                      const selected = broadcastSelectedChats.includes(ch.chatId);
                      return (
                        <button
                          key={ch.chatId}
                          type="button"
                          onClick={() =>
                            setBroadcastSelectedChats((prev) =>
                              prev.includes(ch.chatId) ? prev.filter((id) => id !== ch.chatId) : [...prev, ch.chatId]
                            )
                          }
                          className={`px-2.5 py-1 rounded-lg text-xs font-mono border cursor-pointer transition-colors ${
                            selected
                              ? 'bg-cyan-600/20 border-cyan-500 text-cyan-200'
                              : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-slate-200'
                          }`}
                        >
                          {ch.chatId}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div>
                  <textarea
                    rows={5}
                    value={broadcastText}
                    onChange={(e) => setBroadcastText(e.target.value)}
                    placeholder="<b>New Release!</b>&#10;Write your Telegram announcement here..."
                    className="w-full p-3 bg-slate-950 border border-slate-800 focus:border-cyan-500 rounded-lg text-xs text-slate-100 font-mono outline-none resize-y"
                  />
                  <div className="flex items-center justify-between mt-1 text-[11px] text-slate-500 font-mono">
                    <span>Supports &lt;b&gt;, &lt;i&gt;, &lt;code&gt;, &lt;a href="..."&gt; in HTML mode</span>
                    <span className="tabular-nums">{broadcastText.length} / 4096</span>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] text-slate-400 mb-1">Inline Button Label (Optional)</label>
                    <input
                      type="text"
                      value={broadcastBtnText}
                      onChange={(e) => setBroadcastBtnText(e.target.value)}
                      placeholder="Watch Now / Open Site"
                      className="w-full px-3 py-2 bg-slate-950 border border-slate-800 rounded-lg text-xs text-slate-100 outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-400 mb-1">Inline Button URL (https://...)</label>
                    <input
                      type="url"
                      value={broadcastBtnUrl}
                      onChange={(e) => setBroadcastBtnUrl(e.target.value)}
                      placeholder="https://t.me/FluxLoad"
                      className="w-full px-3 py-2 bg-slate-950 border border-slate-800 rounded-lg text-xs text-slate-100 font-mono outline-none"
                    />
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                  <div className="flex items-center gap-4 text-xs text-slate-300">
                    <label className="inline-flex items-center gap-1.5 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={broadcastDisablePreview}
                        onChange={(e) => setBroadcastDisablePreview(e.target.checked)}
                        className="accent-cyan-500"
                      />
                      <span>Disable link preview</span>
                    </label>
                    <label className="inline-flex items-center gap-1.5 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={broadcastSilent}
                        onChange={(e) => setBroadcastSilent(e.target.checked)}
                        className="accent-cyan-500"
                      />
                      <span>Silent send</span>
                    </label>
                  </div>

                  <button
                    type="submit"
                    disabled={actionBusy !== null || !broadcastText.trim()}
                    className="px-4 py-2 bg-cyan-600 hover:bg-cyan-500 text-white rounded-lg text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap cursor-pointer disabled:opacity-50"
                  >
                    <Send className="w-3.5 h-3.5" />
                    <span>{actionBusy === 'broadcast' ? 'Broadcasting...' : 'Send Broadcast'}</span>
                  </button>
                </div>

                {broadcastResults.length > 0 && (
                  <div className="border-t border-slate-800 pt-3 space-y-1.5">
                    {broadcastResults.map((r) => (
                      <div key={r.targetChat} className="flex items-center justify-between text-xs">
                        <span className="font-mono text-slate-300">{r.targetChat}</span>
                        {r.success ? (
                          <div className="flex items-center gap-2 text-emerald-400">
                            <span>Delivered</span>
                            {r.channelPostUrl && (
                              <a
                                href={r.channelPostUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="text-cyan-400 hover:underline flex items-center gap-1"
                              >
                                <span>View</span>
                                <ExternalLink className="w-3 h-3" />
                              </a>
                            )}
                          </div>
                        ) : (
                          <span className="text-rose-400">{r.error}</span>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </form>

              {/* Right: Slash Command Registry */}
              <div className="lg:col-span-5 bg-slate-900 border border-slate-800 rounded-xl p-5 space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-bold text-slate-100">Bot Slash Commands</h3>
                    <p className="text-xs text-slate-400 mt-0.5">
                      Sync Telegram menu commands (setMyCommands)
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setSlashCommands(DEFAULT_SLASH_COMMANDS)}
                      className="px-2.5 py-1.5 bg-slate-950 hover:bg-slate-800 border border-slate-800 text-slate-300 rounded-lg text-[11px] font-medium cursor-pointer whitespace-nowrap"
                    >
                      Load Defaults
                    </button>
                    <button
                      type="button"
                      onClick={loadCommands}
                      className="p-1.5 bg-slate-950 hover:bg-slate-800 border border-slate-800 text-slate-300 rounded-lg cursor-pointer"
                      title="Reload from Telegram"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                <div className="space-y-2 max-h-72 overflow-y-auto pr-1">
                  {slashCommands.length === 0 ? (
                    <div className="text-xs text-slate-500 py-6 text-center border border-dashed border-slate-800 rounded-lg">
                      No bot commands registered yet. Click &ldquo;Load Defaults&rdquo; or add a command.
                    </div>
                  ) : (
                    slashCommands.map((cmd, idx) => (
                      <div key={idx} className="flex items-center gap-2">
                        <input
                          type="text"
                          value={cmd.command}
                          onChange={(e) =>
                            setSlashCommands((prev) =>
                              prev.map((item, i) => (i === idx ? { ...item, command: e.target.value } : item))
                            )
                          }
                          placeholder="command"
                          className="w-28 px-2.5 py-1.5 bg-slate-950 border border-slate-800 rounded-lg text-xs font-mono text-cyan-300 outline-none shrink-0"
                        />
                        <input
                          type="text"
                          value={cmd.description}
                          onChange={(e) =>
                            setSlashCommands((prev) =>
                              prev.map((item, i) => (i === idx ? { ...item, description: e.target.value } : item))
                            )
                          }
                          placeholder="Command description..."
                          className="flex-1 min-w-0 px-2.5 py-1.5 bg-slate-950 border border-slate-800 rounded-lg text-xs text-slate-100 outline-none"
                        />
                        <button
                          type="button"
                          onClick={() => setSlashCommands((prev) => prev.filter((_, i) => i !== idx))}
                          className="p-1.5 text-slate-500 hover:text-rose-400 cursor-pointer shrink-0"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))
                  )}
                </div>

                <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-800">
                  <button
                    type="button"
                    onClick={() => setSlashCommands((prev) => [...prev, { command: '', description: '' }])}
                    className="px-3 py-1.5 bg-slate-950 hover:bg-slate-800 border border-slate-800 text-slate-200 rounded-lg text-xs font-medium flex items-center gap-1 cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Add Command</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleSaveCommands}
                    disabled={actionBusy !== null}
                    className="px-4 py-1.5 bg-cyan-600 hover:bg-cyan-500 text-white rounded-lg text-xs font-semibold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                  >
                    <Save className="w-3.5 h-3.5" />
                    <span>{actionBusy === 'save-commands' ? 'Saving...' : 'Sync to Telegram'}</span>
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* TAB 4: LIVE QUEUE & DOMAIN WATCHERS */}
          {activeTab === 'queue' && (
            <div className="space-y-4">
              {/* Active Downloads & Telegram Upload Pipeline */}
              <div className="bg-slate-900 border border-slate-800 rounded-xl p-5 space-y-4">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <h3 className="text-sm font-bold text-slate-100">Active Downloads & Telegram Queue</h3>
                    <p className="text-xs text-slate-400 mt-0.5">
                      Real-time task progress, upload throughput, pause/cancel, and manual re-upload triggers
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleQueueAction('all', 'clear_finished')}
                    disabled={actionBusy !== null}
                    className="px-3 py-1.5 bg-slate-950 hover:bg-slate-800 border border-slate-800 text-slate-300 rounded-lg text-xs font-medium whitespace-nowrap cursor-pointer"
                  >
                    Clear Finished
                  </button>
                </div>

                {!overview?.queue.length ? (
                  <div className="py-8 text-center text-xs text-slate-500 border border-dashed border-slate-800 rounded-lg">
                    No active download or upload tasks in server memory.
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse">
                      <thead>
                        <tr className="border-b border-slate-800 text-[11px] font-semibold text-slate-400 uppercase tracking-wider">
                          <th className="py-2 pr-4">Task</th>
                          <th className="py-2 pr-4">Download</th>
                          <th className="py-2 pr-4">Telegram Broadcast</th>
                          <th className="py-2 text-right">Controls</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-800 text-xs">
                        {overview.queue.map((t) => (
                          <tr key={t.id} className="hover:bg-slate-950/60">
                            <td className="py-3 pr-4 max-w-xs">
                              <div className="font-semibold text-slate-100 truncate">{t.title}</div>
                              <div className="text-[11px] font-mono text-slate-500 truncate mt-0.5">{t.id}</div>
                            </td>
                            <td className="py-3 pr-4">
                              <div className="flex items-center gap-2 font-mono tabular-nums">
                                <span
                                  className={
                                    t.status === 'completed'
                                      ? 'text-emerald-400'
                                      : t.status === 'error'
                                      ? 'text-rose-400'
                                      : 'text-cyan-400'
                                  }
                                >
                                  {t.status} · {t.progress}%
                                </span>
                                <span className="text-slate-500">{t.speed}</span>
                              </div>
                              {t.error && <div className="text-[11px] text-rose-400 mt-0.5 truncate max-w-xs">{t.error}</div>}
                            </td>
                            <td className="py-3 pr-4 font-mono tabular-nums">
                              {t.telegramUploadDone ? (
                                <div className="flex items-center gap-2 text-emerald-400">
                                  <span>Posted</span>
                                  {t.telegramPostUrl && (
                                    <a
                                      href={t.telegramPostUrl}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      className="text-cyan-400 hover:underline inline-flex items-center gap-1"
                                    >
                                      <span>Open</span>
                                      <ExternalLink className="w-3 h-3" />
                                    </a>
                                  )}
                                </div>
                              ) : t.telegramUploading ? (
                                <span className="text-sky-400">
                                  {t.telegramStatus} · {t.telegramProgress}% {t.telegramSpeed}
                                </span>
                              ) : t.telegramError ? (
                                <span className="text-rose-400">{t.telegramError}</span>
                              ) : (
                                <span className="text-slate-500">Pending / Manual</span>
                              )}
                            </td>
                            <td className="py-3 text-right">
                              <div className="inline-flex items-center gap-1.5">
                                {t.status === 'downloading' && (
                                  <button
                                    type="button"
                                    onClick={() => handleQueueAction(t.id, 'pause')}
                                    className="p-1.5 text-amber-400 hover:bg-slate-800 rounded-md cursor-pointer"
                                    title="Pause download"
                                  >
                                    <Pause className="w-3.5 h-3.5" />
                                  </button>
                                )}
                                {t.status === 'paused' && (
                                  <button
                                    type="button"
                                    onClick={() => handleQueueAction(t.id, 'resume')}
                                    className="p-1.5 text-emerald-400 hover:bg-slate-800 rounded-md cursor-pointer"
                                    title="Resume download"
                                  >
                                    <Play className="w-3.5 h-3.5" />
                                  </button>
                                )}
                                {(t.status === 'downloading' || t.status === 'queued' || t.status === 'paused') && (
                                  <button
                                    type="button"
                                    onClick={() => handleQueueAction(t.id, 'cancel')}
                                    className="p-1.5 text-rose-400 hover:bg-slate-800 rounded-md cursor-pointer"
                                    title="Cancel task"
                                  >
                                    <Ban className="w-3.5 h-3.5" />
                                  </button>
                                )}
                                {t.status === 'completed' && !t.telegramUploading && (
                                  <button
                                    type="button"
                                    onClick={() => handleQueueAction(t.id, 'retry_telegram')}
                                    className="px-2 py-1 bg-slate-950 hover:bg-slate-800 border border-slate-700 text-cyan-300 rounded-md text-[11px] font-medium cursor-pointer flex items-center gap-1"
                                  >
                                    <RotateCcw className="w-3 h-3" />
                                    <span>Post Now</span>
                                  </button>
                                )}
                              </div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

              {/* Persistent Failed Upload Auto-Retry Queue */}
              <div className="bg-slate-900 border border-slate-800 rounded-xl p-5 space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <h3 className="text-sm font-bold text-slate-100">
                      Auto-Retry Queue (Failed Uploads)
                      {retryCount > 0 && (
                        <span className="ml-2 font-mono text-xs font-medium text-amber-400">
                          {retryCount} pending
                        </span>
                      )}
                    </h3>
                    <p className="text-xs text-slate-400 mt-0.5">
                      Failed uploads are saved safely and auto-replay once your bot token is reconnected or network recovers
                    </p>
                  </div>
                  {retryCount > 0 && (
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => handleRetryQueueAction('retry_all')}
                        disabled={actionBusy !== null}
                        className="px-3 py-1.5 bg-cyan-600 hover:bg-cyan-500 text-white rounded-lg text-xs font-semibold whitespace-nowrap cursor-pointer disabled:opacity-50 inline-flex items-center gap-1.5"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        <span>Retry All ({retryCount})</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleRetryQueueAction('clear_all')}
                        disabled={actionBusy !== null}
                        className="px-3 py-1.5 bg-slate-950 hover:bg-slate-800 border border-slate-800 text-slate-300 rounded-lg text-xs font-medium whitespace-nowrap cursor-pointer disabled:opacity-50"
                      >
                        Clear All
                      </button>
                    </div>
                  )}
                </div>

                {retryCount === 0 ? (
                  <div className="py-6 text-center text-xs text-slate-500 border border-dashed border-slate-800 rounded-lg">
                    No failed uploads waiting for auto-retry.
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse">
                      <thead>
                        <tr className="border-b border-slate-800 text-[11px] font-semibold text-slate-400 uppercase tracking-wider">
                          <th className="py-2 pr-4">Video</th>
                          <th className="py-2 pr-4">Quality · Reason</th>
                          <th className="py-2 pr-4">Attempts</th>
                          <th className="py-2 text-right">Actions</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-800 text-xs">
                        {retryItems.map((item) => (
                          <tr key={item.id} className="hover:bg-slate-950/60">
                            <td className="py-3 pr-4 max-w-xs">
                              <div className="font-semibold text-slate-100 truncate">{item.title}</div>
                              <div className="text-[11px] font-mono text-slate-500 truncate mt-0.5">
                                {item.targetChats?.join(', ') || '@FluxLoad'}
                              </div>
                            </td>
                            <td className="py-3 pr-4">
                              <div className="font-mono text-[11px] text-amber-300">
                                {item.targetQuality.toUpperCase()} · {item.reasonCategory === 'auth_expired' ? 'Waiting for valid token' : item.reasonCategory === 'network' ? 'Network retry pending' : item.reasonCategory}
                              </div>
                              <div className="text-[11px] text-slate-400 truncate max-w-xs mt-0.5">{item.lastError}</div>
                            </td>
                            <td className="py-3 pr-4 font-mono tabular-nums text-slate-300">
                              {item.attempts}/{item.maxAttempts}
                            </td>
                            <td className="py-3 text-right">
                              <div className="inline-flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => handleRetryQueueAction('retry_one', item.id)}
                                  disabled={actionBusy !== null}
                                  className="px-2.5 py-1 bg-slate-950 hover:bg-slate-800 border border-slate-700 text-cyan-300 rounded-md text-[11px] font-medium cursor-pointer"
                                >
                                  Retry Now
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleRetryQueueAction('dismiss', item.id)}
                                  disabled={actionBusy !== null}
                                  className="px-2 py-1 bg-slate-950 hover:bg-slate-800 border border-slate-800 text-slate-400 hover:text-rose-300 rounded-md text-[11px] font-medium cursor-pointer"
                                >
                                  Remove
                                </button>
                              </div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

              {/* Domain Watchers Quick Control */}
              <div className="bg-slate-900 border border-slate-800 rounded-xl p-5 space-y-4">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <h3 className="text-sm font-bold text-slate-100">Auto-Domain Crawler Watchers</h3>
                    <p className="text-xs text-slate-400 mt-0.5">
                      Control automated site scanners connected to Telegram auto-posting
                    </p>
                  </div>
                  {onOpenDomainWatchers && (
                    <button
                      type="button"
                      onClick={onOpenDomainWatchers}
                      className="px-3 py-1.5 bg-slate-950 hover:bg-slate-800 border border-slate-800 text-cyan-300 rounded-lg text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                    >
                      <Globe className="w-3.5 h-3.5" />
                      <span>Open Full Crawler Studio</span>
                    </button>
                  )}
                </div>

                {!overview?.watchers.length ? (
                  <div className="py-6 text-center text-xs text-slate-500 border border-dashed border-slate-800 rounded-lg">
                    No domain watchers configured.
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse">
                      <thead>
                        <tr className="border-b border-slate-800 text-[11px] font-semibold text-slate-400 uppercase tracking-wider">
                          <th className="py-2 pr-4">Watcher</th>
                          <th className="py-2 pr-4">Status · Interval</th>
                          <th className="py-2 pr-4">Totals</th>
                          <th className="py-2 text-right">Controls</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-800 text-xs">
                        {overview.watchers.map((w) => (
                          <tr key={w.id} className="hover:bg-slate-950/60">
                            <td className="py-3 pr-4">
                              <div className="font-semibold text-slate-100">{w.name}</div>
                              <div className="text-[11px] font-mono text-slate-400 truncate max-w-xs">{w.domainUrl}</div>
                            </td>
                            <td className="py-3 pr-4 font-mono tabular-nums">
                              <span className={w.status === 'active' ? 'text-emerald-400' : 'text-amber-400'}>
                                {w.status}
                              </span>
                              <span className="text-slate-600"> · </span>
                              <span className="text-cyan-300">{w.quality || '360p'}</span>
                              <span className="text-slate-600"> · </span>
                              <span className="text-slate-300">{w.intervalMinutes}m</span>
                            </td>
                            <td className="py-3 pr-4 font-mono tabular-nums text-slate-300">
                              {w.totalDiscovered} found · {w.totalDownloaded} DL · {w.totalPosted} posted
                            </td>
                            <td className="py-3 text-right">
                              <div className="inline-flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => handleToggleWatcher(w)}
                                  disabled={actionBusy !== null}
                                  className="px-2.5 py-1 bg-slate-950 hover:bg-slate-800 border border-slate-800 rounded-md text-[11px] text-slate-200 cursor-pointer"
                                >
                                  {w.status === 'active' ? 'Pause' : 'Resume'}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleScanWatcherNow(w)}
                                  disabled={actionBusy !== null}
                                  className="px-2.5 py-1 bg-cyan-600 hover:bg-cyan-500 text-white rounded-md text-[11px] font-semibold cursor-pointer"
                                >
                                  Scan Now
                                </button>
                              </div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* TAB 5: WEBHOOK, RATE LIMIT & REAL-TIME BOT API LOGS */}
          {activeTab === 'gateway' && (() => {
            const whMetrics = webhookLogMetrics || overview?.webhookLogsSummary || {
              totalEvents: 0,
              incomingCount: 0,
              incomingProcessedCount: 0,
              incomingRejectedCount: 0,
              outboundBroadcastCount: 0,
              outboundSuccessCount: 0,
              outboundFailedCount: 0,
              outboundSuccessRatePercent: null,
              apiCallCount: 0,
              apiSuccessCount: 0,
              apiSuccessRatePercent: null,
              avgLatencyMs: null,
            };

            return (
            <div className="space-y-4">
              {/* 4-Column Real-Time Webhook & Broadcast Delivery KPI Strip */}
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                <div className="bg-slate-900 border border-slate-800 rounded-xl p-4">
                  <div className="text-[11px] font-medium text-slate-400">Outbound Broadcast Rate</div>
                  <div className="mt-1.5 flex items-baseline justify-between gap-2">
                    <span className="text-xl font-bold font-mono tabular-nums text-slate-100">
                      {whMetrics.outboundSuccessRatePercent !== null
                        ? `${whMetrics.outboundSuccessRatePercent}%`
                        : '—'}
                    </span>
                    <span className="text-xs font-mono tabular-nums text-slate-400">
                      {whMetrics.outboundSuccessCount}/{whMetrics.outboundBroadcastCount} sent
                    </span>
                  </div>
                  <div className="mt-1 text-[11px] font-mono tabular-nums text-slate-500">
                    {whMetrics.outboundFailedCount > 0 ? (
                      <span className="text-rose-400">{whMetrics.outboundFailedCount} failed deliveries</span>
                    ) : (
                      'Zero outbound drops'
                    )}
                  </div>
                </div>

                <div className="bg-slate-900 border border-slate-800 rounded-xl p-4">
                  <div className="text-[11px] font-medium text-slate-400">Incoming Bot Messages</div>
                  <div className="mt-1.5 flex items-baseline justify-between gap-2">
                    <span className="text-xl font-bold font-mono tabular-nums text-cyan-400">
                      {whMetrics.incomingCount}
                    </span>
                    <span className="text-xs font-mono tabular-nums text-slate-400">
                      {whMetrics.incomingProcessedCount} processed
                    </span>
                  </div>
                  <div className="mt-1 text-[11px] font-mono tabular-nums text-slate-500">
                    {whMetrics.incomingRejectedCount > 0 ? (
                      <span className="text-rose-400">{whMetrics.incomingRejectedCount} rejected secret</span>
                    ) : (
                      'Webhook & polling listener'
                    )}
                  </div>
                </div>

                <div className="bg-slate-900 border border-slate-800 rounded-xl p-4">
                  <div className="text-[11px] font-medium text-slate-400">Bot API Call Health</div>
                  <div className="mt-1.5 flex items-baseline justify-between gap-2">
                    <span className="text-xl font-bold font-mono tabular-nums text-slate-100">
                      {whMetrics.apiSuccessRatePercent !== null
                        ? `${whMetrics.apiSuccessRatePercent}%`
                        : '—'}
                    </span>
                    <span className="text-xs font-mono tabular-nums text-slate-400">
                      {whMetrics.avgLatencyMs !== null ? `${whMetrics.avgLatencyMs} ms avg` : 'No latency yet'}
                    </span>
                  </div>
                  <div className="mt-1 text-[11px] font-mono tabular-nums text-slate-500">
                    {whMetrics.apiCallCount} tracked Bot API requests
                  </div>
                </div>

                <div className="bg-slate-900 border border-slate-800 rounded-xl p-4">
                  <div className="text-[11px] font-medium text-slate-400">Webhook Stream Status</div>
                  <div className="mt-1.5 flex items-baseline justify-between gap-2">
                    <span
                      className={`text-base sm:text-lg font-bold ${
                        webhookLogLiveStream ? 'text-emerald-400' : 'text-slate-300'
                      }`}
                    >
                      {webhookLogLiveStream ? 'Live · 2.5s' : 'Stream Paused'}
                    </span>
                    <span className="text-xs font-mono tabular-nums text-slate-400">
                      {whMetrics.totalEvents} events
                    </span>
                  </div>
                  <div className="mt-1 text-[11px] font-mono tabular-nums text-slate-500 truncate">
                    {webhookLogLastSyncedAt
                      ? `Synced ${new Date(webhookLogLastSyncedAt).toLocaleTimeString()}`
                      : 'Waiting for traffic'}
                  </div>
                </div>
              </div>

              {/* Dedicated Real-Time Webhook & Bot API Event Log Viewer */}
              <div className="bg-slate-900 border border-slate-800 rounded-xl p-5 space-y-4">
                <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3">
                  <div>
                    <h3 className="text-sm font-bold text-slate-100">
                      Real-Time Telegram Webhook &amp; Bot API Log Stream
                    </h3>
                    <p className="text-xs text-slate-400 mt-0.5">
                      Monitor incoming bot messages, webhook receiver probes, and outbound channel delivery outcomes live
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => setWebhookLogLiveStream((v) => !v)}
                      className={`px-3 py-1.5 rounded-lg text-xs font-semibold border whitespace-nowrap shrink-0 cursor-pointer flex items-center gap-1.5 transition-colors ${
                        webhookLogLiveStream
                          ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                          : 'bg-slate-950 border-slate-700 text-slate-300 hover:bg-slate-800'
                      }`}
                    >
                      <Activity className="w-3.5 h-3.5" />
                      <span>{webhookLogLiveStream ? 'Live Stream On' : 'Resume Stream'}</span>
                    </button>

                    <button
                      type="button"
                      onClick={handleTestIncomingWebhook}
                      disabled={actionBusy !== null}
                      className="px-3 py-1.5 bg-cyan-600 hover:bg-cyan-500 text-white rounded-lg text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
                    >
                      {actionBusy === 'webhook-test-incoming' ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Webhook className="w-3.5 h-3.5" />
                      )}
                      <span>Test Incoming Webhook</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => loadWebhookLogs(false)}
                      disabled={webhookLogsLoading}
                      className="px-3 py-1.5 bg-slate-950 hover:bg-slate-800 border border-slate-800 text-slate-200 rounded-lg text-xs font-medium flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${webhookLogsLoading ? 'animate-spin text-cyan-400' : ''}`} />
                      <span>Refresh</span>
                    </button>

                    <button
                      type="button"
                      onClick={handleClearWebhookLogs}
                      disabled={actionBusy !== null}
                      className="px-3 py-1.5 bg-slate-950 hover:bg-slate-800 border border-slate-800 text-rose-300 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      Clear Stream
                    </button>
                  </div>
                </div>

                {/* Filter & Search Toolbar */}
                <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 pt-2 border-t border-slate-800">
                  <div className="flex flex-wrap items-center gap-2">
                    <div className="flex items-center gap-1 p-1 bg-slate-950 border border-slate-800 rounded-lg">
                      {(
                        [
                          { id: 'all', label: 'All Events' },
                          { id: 'incoming', label: 'Incoming Messages' },
                          { id: 'outbound', label: 'Outbound Bot API' },
                        ] as const
                      ).map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => setWebhookLogDirection(opt.id)}
                          className={`px-3 py-1.5 rounded-md text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                            webhookLogDirection === opt.id
                              ? 'bg-cyan-600 text-white'
                              : 'text-slate-400 hover:text-slate-100'
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>

                    <div className="flex items-center gap-1 p-1 bg-slate-950 border border-slate-800 rounded-lg">
                      {(
                        [
                          { id: 'all', label: 'All Outcomes' },
                          { id: 'success', label: 'Delivered' },
                          { id: 'failed', label: 'Failed' },
                        ] as const
                      ).map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => setWebhookLogStatus(opt.id)}
                          className={`px-3 py-1.5 rounded-md text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                            webhookLogStatus === opt.id
                              ? 'bg-slate-800 text-slate-100'
                              : 'text-slate-400 hover:text-slate-100'
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="relative">
                    <Search className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={webhookLogSearch}
                      onChange={(e) => setWebhookLogSearch(e.target.value)}
                      placeholder="Filter method, @channel, or error..."
                      className="pl-8 pr-3 py-1.5 bg-slate-950 border border-slate-800 focus:border-cyan-500 rounded-lg text-xs text-slate-100 outline-none w-full sm:w-64"
                    />
                  </div>
                </div>

                {/* High-Density Real-Time Event Log Table */}
                {webhookLogsLoading && webhookLogs.length === 0 ? (
                  <div className="py-10 flex items-center justify-center gap-2 text-xs text-slate-400 border border-slate-800 rounded-lg">
                    <Loader2 className="w-4 h-4 animate-spin text-cyan-400" />
                    <span>Loading webhook &amp; Bot API stream...</span>
                  </div>
                ) : webhookLogs.length === 0 ? (
                  <div className="py-10 px-4 text-center space-y-2.5 border border-dashed border-slate-800 rounded-lg">
                    <div className="text-xs font-semibold text-slate-200">
                      No Webhook or Bot API Events Recorded Yet
                    </div>
                    <p className="text-xs text-slate-500 max-w-md mx-auto">
                      Incoming messages to your webhook receiver and outbound channel broadcasts will appear here in real time.
                    </p>
                    <button
                      type="button"
                      onClick={handleTestIncomingWebhook}
                      disabled={actionBusy !== null}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-cyan-600 hover:bg-cyan-500 text-white rounded-lg text-xs font-semibold whitespace-nowrap cursor-pointer"
                    >
                      <Webhook className="w-3.5 h-3.5" />
                      <span>Test Incoming Webhook</span>
                    </button>
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse">
                      <thead>
                        <tr className="border-b border-slate-800 text-[11px] font-semibold text-slate-400">
                          <th className="py-2 pr-4">Time</th>
                          <th className="py-2 pr-4">Direction · Source</th>
                          <th className="py-2 pr-4">Method · Target</th>
                          <th className="py-2 pr-4">Payload &amp; Diagnostics</th>
                          <th className="py-2 pr-4 text-right">Latency</th>
                          <th className="py-2 text-right">Outcome</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-800 text-xs">
                        {webhookLogs.map((log) => {
                          const isOk = log.status === 'delivered' || log.status === 'processed';
                          const sourceLabel =
                            log.source === 'webhook'
                              ? 'Webhook'
                              : log.source === 'polling'
                              ? 'Polling'
                              : 'Bot API';
                          return (
                            <tr key={log.id} className="hover:bg-slate-950/60">
                              <td className="py-2.5 pr-4 font-mono tabular-nums text-slate-400 whitespace-nowrap">
                                {new Date(log.timestamp).toLocaleTimeString()}
                              </td>
                              <td className="py-2.5 pr-4 whitespace-nowrap font-mono text-xs">
                                <span
                                  className={
                                    log.direction === 'incoming' ? 'text-cyan-400 font-semibold' : 'text-indigo-400 font-semibold'
                                  }
                                >
                                  {log.direction === 'incoming' ? 'IN' : 'OUT'}
                                </span>
                                <span className="text-slate-600"> · </span>
                                <span className="text-slate-300">{sourceLabel}</span>
                              </td>
                              <td className="py-2.5 pr-4 whitespace-nowrap">
                                <div className="font-mono text-slate-100">{log.method}</div>
                                {(log.chatId || log.senderLabel) && (
                                  <div className="text-[11px] font-mono text-slate-400">
                                    {log.chatId || log.senderLabel}
                                  </div>
                                )}
                              </td>
                              <td className="py-2.5 pr-4 max-w-md">
                                <div className="text-slate-200 truncate">
                                  {formatTelegramPreviewText(log.messagePreview, 180)}
                                </div>
                                {log.error && (
                                  <div className="text-[11px] font-mono text-rose-400 truncate mt-0.5">
                                    {log.httpStatus ? `HTTP ${log.httpStatus} · ` : ''}
                                    {log.error}
                                  </div>
                                )}
                              </td>
                              <td className="py-2.5 pr-4 text-right font-mono tabular-nums text-slate-400 whitespace-nowrap">
                                {typeof log.latencyMs === 'number' ? `${log.latencyMs} ms` : '—'}
                              </td>
                              <td className="py-2.5 text-right whitespace-nowrap">
                                {isOk ? (
                                  log.postUrl ? (
                                    <a
                                      href={log.postUrl}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      className="inline-flex items-center gap-1 text-emerald-400 hover:underline font-medium"
                                    >
                                      <CheckCircle2 className="w-3.5 h-3.5" />
                                      <span>{log.status === 'processed' ? 'Processed' : 'Delivered'}</span>
                                    </a>
                                  ) : (
                                    <span className="inline-flex items-center gap-1 text-emerald-400 font-medium">
                                      <CheckCircle2 className="w-3.5 h-3.5" />
                                      <span>{log.status === 'processed' ? 'Processed' : 'Delivered'}</span>
                                    </span>
                                  )
                                ) : (
                                  <span className="inline-flex items-center gap-1 text-rose-400 font-medium">
                                    <AlertTriangle className="w-3.5 h-3.5" />
                                    <span>{log.status === 'rejected' ? 'Rejected' : 'Failed'}</span>
                                  </span>
                                )}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
                {/* Webhook Controller */}
                <div className="lg:col-span-7 bg-slate-900 border border-slate-800 rounded-xl p-5 space-y-4">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <h3 className="text-sm font-bold text-slate-100">Telegram Webhook Management</h3>
                      <p className="text-xs text-slate-400 mt-0.5">
                        Inspect, register, or remove the bot webhook endpoint (setting a webhook stops getUpdates polling)
                      </p>
                    </div>
                    <span className="text-xs font-mono text-slate-400">
                      {overview?.webhookInfo?.url ? 'Webhook Active' : 'Polling / Direct'}
                    </span>
                  </div>

                  {overview?.webhookInfo && (
                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 bg-slate-950 border border-slate-800 rounded-lg p-3 text-xs">
                      <div>
                        <div className="text-[11px] text-slate-500">Pending Updates</div>
                        <div className="font-mono tabular-nums text-slate-100 font-semibold mt-0.5">
                          {overview.webhookInfo.pending_update_count ?? 0}
                        </div>
                      </div>
                      <div>
                        <div className="text-[11px] text-slate-500">Max Connections</div>
                        <div className="font-mono tabular-nums text-slate-100 font-semibold mt-0.5">
                          {overview.webhookInfo.max_connections ?? 40}
                        </div>
                      </div>
                      <div className="col-span-2 sm:col-span-1">
                        <div className="text-[11px] text-slate-500">Webhook IP</div>
                        <div className="font-mono tabular-nums text-slate-300 mt-0.5 truncate">
                          {overview.webhookInfo.ip_address || 'None'}
                        </div>
                      </div>
                      {overview.webhookInfo.last_error_message && (
                        <div className="col-span-2 sm:col-span-3 text-[11px] text-rose-400 font-mono">
                          Last error: {overview.webhookInfo.last_error_message}
                        </div>
                      )}
                    </div>
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[11px] text-slate-400 mb-1">HTTPS Webhook URL</label>
                      <input
                        type="url"
                        value={webhookInput}
                        onChange={(e) => setWebhookInput(e.target.value)}
                        placeholder="https://your-domain.com/telegram-webhook"
                        className="w-full px-3 py-2 bg-slate-950 border border-slate-800 focus:border-cyan-500 rounded-lg text-xs font-mono text-slate-100 outline-none"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] text-slate-400 mb-1">Secret Token (Optional)</label>
                      <input
                        type="password"
                        value={webhookSecret}
                        onChange={(e) => setWebhookSecret(e.target.value)}
                        placeholder="X-Telegram-Bot-Api-Secret-Token"
                        className="w-full px-3 py-2 bg-slate-950 border border-slate-800 focus:border-cyan-500 rounded-lg text-xs font-mono text-slate-100 outline-none"
                      />
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <label className="inline-flex items-center gap-1.5 text-xs text-slate-300 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={dropPendingUpdates}
                        onChange={(e) => setDropPendingUpdates(e.target.checked)}
                        className="accent-cyan-500"
                      />
                      <span>Drop pending updates on change</span>
                    </label>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => handleSaveWebhook(true)}
                        disabled={actionBusy !== null}
                        className="px-3 py-1.5 bg-slate-950 hover:bg-slate-800 border border-slate-700 text-rose-300 rounded-lg text-xs font-medium cursor-pointer"
                      >
                        Delete Webhook
                      </button>
                      <button
                        type="button"
                        onClick={() => handleSaveWebhook(false)}
                        disabled={actionBusy !== null || !webhookInput.trim()}
                        className="px-4 py-1.5 bg-cyan-600 hover:bg-cyan-500 text-white rounded-lg text-xs font-semibold cursor-pointer disabled:opacity-50"
                      >
                        Set Webhook
                      </button>
                    </div>
                  </div>
                </div>

                {/* Anti-Flood & Backup Card */}
                <div className="lg:col-span-5 bg-slate-900 border border-slate-800 rounded-xl p-5 space-y-4">
                  <div>
                    <h3 className="text-sm font-bold text-slate-100">Rate Limit & Config Backup</h3>
                    <p className="text-xs text-slate-400 mt-0.5">
                      Anti-flood safety headroom and full JSON export/restore
                    </p>
                  </div>

                  <div className="space-y-2 text-xs">
                    <div className="flex items-center justify-between font-mono tabular-nums">
                      <span className="text-slate-400">Requests (last 60s)</span>
                      <span className="text-slate-100 font-semibold">
                        {overview?.rateLimit.requestsLastMinute ?? 0} / {overview?.rateLimit.channelLimitPerMin ?? 20}
                      </span>
                    </div>
                    <div className="w-full h-1.5 bg-slate-950 rounded-full overflow-hidden">
                      <div
                        className="h-full bg-emerald-500 transition-all"
                        style={{ width: `${overview?.rateLimit.safeHeadroomPercent ?? 100}%` }}
                      />
                    </div>
                    <div className="flex items-center justify-between font-mono tabular-nums pt-1">
                      <span className="text-slate-400">Burst Capacity Remaining</span>
                      <span className="text-cyan-400 font-semibold">
                        {overview?.rateLimit.remainingBurst ?? 30} / 30 req/s
                      </span>
                    </div>
                    <div className="flex items-center justify-between font-mono tabular-nums">
                      <span className="text-slate-400">Flood Cooldown</span>
                      <span className={overview?.rateLimit.floodWaitSeconds ? 'text-rose-400' : 'text-emerald-400'}>
                        {overview?.rateLimit.floodWaitSeconds ? `${overview.rateLimit.floodWaitSeconds}s wait` : '0s (Clear)'}
                      </span>
                    </div>
                  </div>

                  <div className="pt-3 border-t border-slate-800 flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={handleExportBackup}
                      disabled={actionBusy !== null}
                      className="flex-1 px-3 py-2 bg-slate-950 hover:bg-slate-800 border border-slate-800 text-slate-200 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer"
                    >
                      <Download className="w-3.5 h-3.5 text-cyan-400" />
                      <span>Export JSON</span>
                    </button>
                    <input
                      ref={restoreFileInputRef}
                      type="file"
                      accept=".json"
                      onChange={handleImportBackup}
                      className="hidden"
                    />
                    <button
                      type="button"
                      onClick={() => restoreFileInputRef.current?.click()}
                      disabled={actionBusy !== null}
                      className="flex-1 px-3 py-2 bg-slate-950 hover:bg-slate-800 border border-slate-800 text-slate-200 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer"
                    >
                      <Upload className="w-3.5 h-3.5 text-emerald-400" />
                      <span>Restore JSON</span>
                    </button>
                  </div>
                </div>
              </div>

              {/* Recent Telegram Upload Logs */}
              <div className="bg-slate-900 border border-slate-800 rounded-xl p-5 space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <h3 className="text-sm font-bold text-slate-100">Bot Upload Logs</h3>
                    <p className="text-xs text-slate-400 mt-0.5">
                      Recent channel broadcasts and error diagnostics
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <div className="relative">
                      <Search className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-1/2 -translate-y-1/2" />
                      <input
                        type="text"
                        value={historyFilter}
                        onChange={(e) => setHistoryFilter(e.target.value)}
                        placeholder="Filter title or @channel..."
                        className="pl-8 pr-3 py-1.5 bg-slate-950 border border-slate-800 focus:border-cyan-500 rounded-lg text-xs text-slate-100 outline-none w-48"
                      />
                    </div>
                    <button
                      type="button"
                      onClick={handleClearHistory}
                      disabled={actionBusy !== null}
                      className="px-3 py-1.5 bg-slate-950 hover:bg-slate-800 border border-slate-800 text-rose-300 rounded-lg text-xs font-medium whitespace-nowrap cursor-pointer"
                    >
                      Clear Logs
                    </button>
                  </div>
                </div>

                {filteredHistory.length === 0 ? (
                  <div className="py-8 text-center text-xs text-slate-500 border border-dashed border-slate-800 rounded-lg">
                    No upload logs recorded yet.
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse">
                      <thead>
                        <tr className="border-b border-slate-800 text-[11px] font-semibold text-slate-400 uppercase tracking-wider">
                          <th className="py-2 pr-4">Media</th>
                          <th className="py-2 pr-4">Channel</th>
                          <th className="py-2 pr-4">Size · Time</th>
                          <th className="py-2 text-right">Status</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-800 text-xs">
                        {filteredHistory.map((item) => (
                          <tr key={item.id} className="hover:bg-slate-950/60">
                            <td className="py-2.5 pr-4 max-w-xs">
                              <div className="font-medium text-slate-100 truncate">{item.title || item.filename}</div>
                              {item.error && <div className="text-[11px] text-rose-400 truncate">{item.error}</div>}
                            </td>
                            <td className="py-2.5 pr-4 font-mono text-slate-300 whitespace-nowrap">
                              {item.targetChat}
                            </td>
                            <td className="py-2.5 pr-4 font-mono tabular-nums text-slate-400 whitespace-nowrap">
                              {item.formattedSize} · {new Date(item.uploadedAt).toLocaleString()}
                            </td>
                            <td className="py-2.5 text-right whitespace-nowrap">
                              {item.status === 'completed' ? (
                                item.channelPostUrl ? (
                                  <a
                                    href={item.channelPostUrl}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="inline-flex items-center gap-1 text-emerald-400 hover:underline font-medium"
                                  >
                                    <CheckCircle2 className="w-3.5 h-3.5" />
                                    <span>Posted</span>
                                  </a>
                                ) : (
                                  <span className="text-emerald-400 font-medium">Completed</span>
                                )
                              ) : (
                                <span className="inline-flex items-center gap-1 text-rose-400 font-medium">
                                  <AlertTriangle className="w-3.5 h-3.5" />
                                  <span>Failed</span>
                                </span>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </div>
            );
          })()}

          {/* TAB 6: CHANNEL ANALYTICS & DELIVERY STATS */}
          {activeTab === 'analytics' && (
            <div className="space-y-4">
              {/* Timeframe Toolbar */}
              <div className="bg-slate-900 border border-slate-800 rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <h3 className="text-sm font-bold text-slate-100">Channel Analytics & Auto-Post Delivery Stats</h3>
                  <p className="text-xs text-slate-400 mt-0.5">
                    Monitor delivery success rates, per-channel throughput, failure causes, and retryable video auto-posts
                  </p>
                </div>

                <div className="flex items-center gap-1 p-1 bg-slate-950 border border-slate-800 rounded-lg shrink-0">
                  {(
                    [
                      { id: '7', label: '7 Days' },
                      { id: '14', label: '14 Days' },
                      { id: '30', label: '30 Days' },
                      { id: 'all', label: 'All Time' },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setAnalyticsRange(opt.id)}
                      className={`px-3 py-1.5 rounded-md text-xs font-semibold whitespace-nowrap transition-colors cursor-pointer ${
                        analyticsRange === opt.id
                          ? 'bg-cyan-600 text-white'
                          : 'text-slate-400 hover:text-slate-100'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* 4-Column Delivery Summary Row */}
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                <AnalyticsPulseCard
                  tone="cyan"
                  pulseKey={`${activeAnalytics?.summary.successRatePercent ?? 0}-${activeAnalytics?.summary.totalAttempts ?? 0}`}
                >
                  <div className="text-[11px] font-medium text-slate-400">Delivery Success Rate</div>
                  <div className="mt-1.5 flex items-baseline justify-between gap-2">
                    <span className="text-xl font-bold font-mono tabular-nums text-slate-100">
                      {activeAnalytics ? (
                        <AnimatedCounter value={activeAnalytics.summary.successRatePercent} suffix="%" />
                      ) : (
                        '—'
                      )}
                    </span>
                    <span className="text-xs font-mono tabular-nums text-slate-400">
                      <AnimatedCounter value={activeAnalytics?.summary.totalAttempts ?? 0} suffix=" total" />
                    </span>
                  </div>
                  <div className="mt-1 text-[11px] text-slate-500 font-mono tabular-nums">
                    {analyticsLoading ? (
                      'Refreshing...'
                    ) : (
                      <AnimatedCounter value={activeAnalytics?.summary.successfulPosts ?? 0} suffix=" posted" />
                    )}
                  </div>
                </AnalyticsPulseCard>

                <AnalyticsPulseCard
                  tone="emerald"
                  pulseKey={`${activeAnalytics?.summary.successfulPosts ?? 0}-${activeAnalytics?.summary.avgSpeedMbps ?? 0}`}
                >
                  <div className="text-[11px] font-medium text-slate-400">Successful Video Posts</div>
                  <div className="mt-1.5 flex items-baseline justify-between gap-2">
                    <span className="text-xl font-bold font-mono tabular-nums text-emerald-400">
                      <AnimatedCounter value={activeAnalytics?.summary.successfulPosts ?? 0} />
                    </span>
                    <span className="text-xs font-mono tabular-nums text-slate-400">
                      {activeAnalytics?.summary.avgSpeedMbps ? (
                        <AnimatedCounter
                          value={activeAnalytics.summary.avgSpeedMbps}
                          decimals={1}
                          suffix=" MB/s"
                        />
                      ) : (
                        '—'
                      )}
                    </span>
                  </div>
                  <div className="mt-1 text-[11px] text-slate-500">Completed auto-posts</div>
                </AnalyticsPulseCard>

                <AnalyticsPulseCard
                  tone={(activeAnalytics?.summary.failedPosts ?? 0) > 0 ? 'rose' : 'emerald'}
                  pulseKey={activeAnalytics?.summary.failedPosts ?? 0}
                >
                  <div className="text-[11px] font-medium text-slate-400">Failed Video Posts</div>
                  <div className="mt-1.5 flex items-baseline justify-between gap-2">
                    <span
                      className={`text-xl font-bold font-mono tabular-nums ${
                        (activeAnalytics?.summary.failedPosts ?? 0) > 0 ? 'text-rose-400' : 'text-emerald-400'
                      }`}
                    >
                      <AnimatedCounter value={activeAnalytics?.summary.failedPosts ?? 0} />
                    </span>
                    <span className="text-xs font-medium text-slate-400">
                      {(activeAnalytics?.summary.failedPosts ?? 0) > 0 ? 'Needs attention' : 'All clear'}
                    </span>
                  </div>
                  <div className="mt-1 text-[11px] text-slate-500">Logged errors & drops</div>
                </AnalyticsPulseCard>

                <AnalyticsPulseCard
                  tone="indigo"
                  pulseKey={`${activeAnalytics?.summary.totalBytesDelivered ?? 0}-${activeAnalytics?.summary.avgDurationSeconds ?? 0}`}
                >
                  <div className="text-[11px] font-medium text-slate-400">Total Media Delivered</div>
                  <div className="mt-1.5 flex items-baseline justify-between gap-2">
                    <span className="text-xl font-bold font-mono tabular-nums text-slate-100">
                      <AnimatedFormattedSize
                        formatted={activeAnalytics?.summary.formattedTotalData || '0 MB'}
                      />
                    </span>
                    <span className="text-xs font-mono tabular-nums text-slate-400">
                      {activeAnalytics?.summary.avgDurationSeconds ? (
                        <AnimatedCounter
                          value={activeAnalytics.summary.avgDurationSeconds}
                          suffix="s avg"
                        />
                      ) : (
                        '—'
                      )}
                    </span>
                  </div>
                  <div className="mt-1 text-[11px] text-slate-500">Across active channels</div>
                </AnalyticsPulseCard>
              </div>

              {/* Dedicated Recharts Delivery Success Rate & Subscriber Growth Chart */}
              {(() => {
                const trendSeries = activeAnalytics?.dailySeries || [];
                const subStats = activeAnalytics?.subscriberStats;
                const hasRatePoints = trendSeries.some((p) => typeof p.successRatePercent === 'number');
                const hasSubscriberPoints = trendSeries.some((p) => typeof p.subscribers === 'number');
                const latestSubText =
                  typeof subStats?.latestSubscribers === 'number'
                    ? subStats.latestSubscribers.toLocaleString()
                    : 'Not synced';

                return (
                  <div className="bg-slate-900 border border-slate-800 rounded-xl p-5 space-y-4">
                    <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <TrendingUp className="w-4 h-4 text-emerald-400 shrink-0" />
                          <h4 className="text-sm font-bold text-slate-100">
                            Telegram Delivery Success Rate & Subscriber Growth
                          </h4>
                        </div>
                        <p className="text-xs text-slate-400 mt-0.5">
                          Track daily broadcast delivery success rates (%) alongside real Telegram channel subscriber trends
                        </p>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        <div className="flex items-center gap-1 p-1 bg-slate-950 border border-slate-800 rounded-lg">
                          {(
                            [
                              { id: 'combined', label: 'Combined Trend' },
                              { id: 'success_rate', label: 'Success Rate' },
                              { id: 'subscribers', label: 'Subscribers' },
                            ] as const
                          ).map((modeOpt) => (
                            <button
                              key={modeOpt.id}
                              type="button"
                              onClick={() => setAnalyticsChartMode(modeOpt.id)}
                              className={`px-2.5 py-1 rounded-md text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                                analyticsChartMode === modeOpt.id
                                  ? 'bg-slate-800 text-white'
                                  : 'text-slate-400 hover:text-slate-200'
                              }`}
                            >
                              {modeOpt.label}
                            </button>
                          ))}
                        </div>

                        <button
                          type="button"
                          onClick={handleSyncSubscribers}
                          disabled={actionBusy === 'sync-subscribers'}
                          className="px-3 py-1.5 bg-slate-950 hover:bg-slate-800 border border-slate-700 text-cyan-300 rounded-lg text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
                        >
                          <RefreshCw
                            className={`w-3.5 h-3.5 ${actionBusy === 'sync-subscribers' ? 'animate-spin' : ''}`}
                          />
                          <span>{actionBusy === 'sync-subscribers' ? 'Syncing...' : 'Sync Subscribers'}</span>
                        </button>
                      </div>
                    </div>

                    {/* Clean Unboxed Summary Metadata & Series Key */}
                    <div className="flex flex-wrap items-center justify-between gap-3 text-xs border-b border-slate-800/80 pb-3">
                      <div className="flex flex-wrap items-center gap-2 text-slate-400 font-mono tabular-nums">
                        <span>
                          Avg Success Rate:{' '}
                          <strong className="text-emerald-400">
                            {activeAnalytics && activeAnalytics.summary.totalAttempts > 0
                              ? `${activeAnalytics.summary.successRatePercent}%`
                              : '—'}
                          </strong>
                        </span>
                        <span aria-hidden="true" className="text-slate-600">·</span>
                        <span>
                          Channel Subscribers:{' '}
                          <strong className="text-cyan-400">{latestSubText}</strong>
                          {typeof subStats?.netChange === 'number' && subStats.snapshotCount >= 2 && (
                            <span
                              className={`ml-1.5 ${
                                subStats.netChange >= 0 ? 'text-emerald-400' : 'text-rose-400'
                              }`}
                            >
                              ({subStats.netChange >= 0 ? `+${subStats.netChange}` : subStats.netChange}
                              {typeof subStats.growthPercent === 'number'
                                ? ` / ${subStats.growthPercent >= 0 ? `+${subStats.growthPercent}%` : `${subStats.growthPercent}%`}`
                                : ''})
                            </span>
                          )}
                        </span>
                        <span aria-hidden="true" className="text-slate-600">·</span>
                        <span>Snapshots: {subStats?.snapshotCount ?? 0}d</span>
                      </div>

                      <div className="flex items-center gap-3 text-xs text-slate-400 shrink-0">
                        {analyticsChartMode !== 'subscribers' && (
                          <span className="text-emerald-400 font-medium">Broadcast Success Rate (%)</span>
                        )}
                        {analyticsChartMode === 'combined' && (
                          <span aria-hidden="true" className="text-slate-600">·</span>
                        )}
                        {analyticsChartMode !== 'success_rate' && (
                          <span className="text-cyan-400 font-medium">Subscriber Count</span>
                        )}
                      </div>
                    </div>

                    <div className="h-72 w-full">
                      {trendSeries.length > 0 ? (
                        <ResponsiveContainer width="100%" height="100%">
                          <ComposedChart
                            data={trendSeries}
                            margin={{ top: 10, right: 12, left: -12, bottom: 0 }}
                          >
                            <defs>
                              <linearGradient id="deliverySuccessRateFill" x1="0" y1="0" x2="0" y2="1">
                                <stop offset="5%" stopColor="#10b981" stopOpacity={0.28} />
                                <stop offset="95%" stopColor="#10b981" stopOpacity={0.02} />
                              </linearGradient>
                              <linearGradient id="subscriberTrendFill" x1="0" y1="0" x2="0" y2="1">
                                <stop offset="5%" stopColor="#06b6d4" stopOpacity={0.22} />
                                <stop offset="95%" stopColor="#06b6d4" stopOpacity={0.02} />
                              </linearGradient>
                            </defs>
                            <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" vertical={false} />
                            <XAxis
                              dataKey="label"
                              tick={{ fill: '#94a3b8', fontSize: 11 }}
                              axisLine={{ stroke: '#1e293b' }}
                              tickLine={false}
                            />
                            {analyticsChartMode !== 'subscribers' && (
                              <YAxis
                                yAxisId="rate"
                                domain={[0, 100]}
                                tickFormatter={(v) => `${v}%`}
                                tick={{ fill: '#94a3b8', fontSize: 11 }}
                                axisLine={false}
                                tickLine={false}
                              />
                            )}
                            {analyticsChartMode !== 'success_rate' && (
                              <YAxis
                                yAxisId="subs"
                                orientation={analyticsChartMode === 'subscribers' ? 'left' : 'right'}
                                allowDecimals={false}
                                tickFormatter={(v) =>
                                  Number(v) >= 1000 ? `${(Number(v) / 1000).toFixed(1)}k` : String(v)
                                }
                                tick={{ fill: '#94a3b8', fontSize: 11 }}
                                axisLine={false}
                                tickLine={false}
                              />
                            )}
                            <Tooltip
                              content={({ active, payload, label }) => {
                                if (!active || !payload || payload.length === 0) return null;
                                const point = payload[0]?.payload as DailyDeliveryPoint | undefined;
                                if (!point) return null;
                                return (
                                  <div className="bg-slate-950 border border-slate-800 rounded-lg px-3 py-2.5 text-xs space-y-1 shadow-lg">
                                    <div className="font-semibold text-slate-100">{label}</div>
                                    <div className="font-mono tabular-nums text-emerald-400">
                                      Success Rate:{' '}
                                      {typeof point.successRatePercent === 'number'
                                        ? `${point.successRatePercent}% (${point.completed}/${point.totalAttempts ?? point.completed + point.failed})`
                                        : 'No broadcasts'}
                                    </div>
                                    <div className="font-mono tabular-nums text-cyan-400">
                                      Subscribers:{' '}
                                      {typeof point.subscribers === 'number'
                                        ? `${point.subscribers.toLocaleString()}${
                                            typeof point.subscriberDelta === 'number' && point.subscriberDelta !== 0
                                              ? ` (${point.subscriberDelta > 0 ? `+${point.subscriberDelta}` : point.subscriberDelta})`
                                              : ''
                                          }`
                                        : 'Not synced'}
                                    </div>
                                  </div>
                                );
                              }}
                            />
                            {analyticsChartMode !== 'subscribers' && hasRatePoints && (
                              <ReferenceLine
                                yAxisId="rate"
                                y={80}
                                stroke="#334155"
                                strokeDasharray="4 4"
                              />
                            )}
                            {analyticsChartMode !== 'subscribers' && (
                              <Area
                                yAxisId="rate"
                                type="monotone"
                                dataKey="successRatePercent"
                                name="Success Rate (%)"
                                stroke="#10b981"
                                strokeWidth={2.5}
                                fill="url(#deliverySuccessRateFill)"
                                dot={{ r: 3.5, fill: '#10b981', stroke: '#020617', strokeWidth: 1.5 }}
                                activeDot={{ r: 5 }}
                                connectNulls={false}
                              />
                            )}
                            {analyticsChartMode !== 'success_rate' && (
                              <Line
                                yAxisId="subs"
                                type="monotone"
                                dataKey="subscribers"
                                name="Channel Subscribers"
                                stroke="#06b6d4"
                                strokeWidth={2.5}
                                dot={{ r: 3.5, fill: '#06b6d4', stroke: '#020617', strokeWidth: 1.5 }}
                                activeDot={{ r: 5 }}
                                connectNulls
                              />
                            )}
                          </ComposedChart>
                        </ResponsiveContainer>
                      ) : (
                        <div className="h-full flex items-center justify-center text-xs text-slate-500 border border-dashed border-slate-800 rounded-lg">
                          No timeline buckets available for this range.
                        </div>
                      )}
                    </div>

                    {(!hasRatePoints || !hasSubscriberPoints) && (
                      <div className="text-[11px] text-slate-500 flex flex-wrap items-center justify-between gap-2 pt-1">
                        <span>
                          {!hasRatePoints && !hasSubscriberPoints
                            ? 'Waiting for broadcast deliveries and channel subscriber syncs.'
                            : !hasSubscriberPoints
                            ? 'Subscriber trend awaits your first valid getChatMemberCount sync via Sync Subscribers.'
                            : 'Broadcast success rate points appear on days with completed or failed channel posts.'}
                        </span>
                      </div>
                    )}
                  </div>
                );
              })()}

              {/* Daily Successful Video Auto-Uploads & Storage Bandwidth Chart */}
              {(() => {
                const { points: bwPoints, summary: bwSummary } = buildUploadBandwidthSeries(
                  activeAnalytics?.dailySeries || []
                );
                return (
                  <div className="bg-slate-900 border border-slate-800 rounded-xl p-5 space-y-4">
                    <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <HardDrive className="w-4 h-4 text-sky-400 shrink-0" />
                          <h4 className="text-sm font-bold text-slate-100">
                            Daily Successful Video Auto-Uploads &amp; Storage Bandwidth
                          </h4>
                        </div>
                        <p className="text-xs text-slate-400 mt-0.5">
                          Track completed Telegram video auto-uploads alongside daily storage bandwidth delivered (MB / GB)
                        </p>
                      </div>

                      <div className="flex items-center gap-1 p-1 bg-slate-950 border border-slate-800 rounded-lg shrink-0">
                        {(
                          [
                            { id: 'combined', label: 'Combined' },
                            { id: 'uploads', label: 'Auto-Uploads' },
                            { id: 'bandwidth', label: 'Bandwidth' },
                          ] as const
                        ).map((opt) => (
                          <button
                            key={opt.id}
                            type="button"
                            onClick={() => setBandwidthChartMode(opt.id)}
                            className={`px-2.5 py-1 rounded-md text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                              bandwidthChartMode === opt.id
                                ? 'bg-slate-800 text-white'
                                : 'text-slate-400 hover:text-slate-200'
                            }`}
                          >
                            {opt.label}
                          </button>
                        ))}
                      </div>
                    </div>

                    {/* Clean Unboxed Summary Metadata & Series Key */}
                    <div className="flex flex-wrap items-center justify-between gap-3 text-xs border-b border-slate-800/80 pb-3">
                      <div className="flex flex-wrap items-center gap-2 text-slate-400 font-mono tabular-nums">
                        <span>
                          Successful Uploads:{' '}
                          <strong className="text-emerald-400">{bwSummary.totalSuccessfulUploads}</strong>
                        </span>
                        <span aria-hidden="true" className="text-slate-600">·</span>
                        <span>
                          Total Bandwidth:{' '}
                          <strong className="text-sky-400">
                            {formatStorageBandwidth(bwSummary.totalBandwidthMb)}
                          </strong>
                        </span>
                        <span aria-hidden="true" className="text-slate-600">·</span>
                        <span>
                          Avg / Upload:{' '}
                          <strong className="text-slate-200">
                            {bwSummary.totalSuccessfulUploads > 0
                              ? formatStorageBandwidth(bwSummary.avgMbPerUpload)
                              : '—'}
                          </strong>
                        </span>
                        {bwSummary.peakDayLabel && (
                          <>
                            <span aria-hidden="true" className="text-slate-600">·</span>
                            <span>
                              Peak:{' '}
                              <strong className="text-slate-200">
                                {bwSummary.peakDayLabel} ({formatStorageBandwidth(bwSummary.peakDayBandwidthMb)})
                              </strong>
                            </span>
                          </>
                        )}
                      </div>

                      <div className="flex items-center gap-3 text-xs text-slate-400 shrink-0">
                        {bandwidthChartMode !== 'bandwidth' && (
                          <span className="text-emerald-400 font-medium">Successful Uploads</span>
                        )}
                        {bandwidthChartMode === 'combined' && (
                          <span aria-hidden="true" className="text-slate-600">·</span>
                        )}
                        {bandwidthChartMode !== 'uploads' && (
                          <span className="text-sky-400 font-medium">Storage Bandwidth (MB)</span>
                        )}
                      </div>
                    </div>

                    <div className="h-64 w-full">
                      {bwPoints.length > 0 ? (
                        <ResponsiveContainer width="100%" height="100%">
                          <ComposedChart
                            data={bwPoints}
                            margin={{ top: 10, right: 16, left: -12, bottom: 0 }}
                          >
                            <defs>
                              <linearGradient id="storageBandwidthFill" x1="0" y1="0" x2="0" y2="1">
                                <stop offset="5%" stopColor="#38bdf8" stopOpacity={0.3} />
                                <stop offset="95%" stopColor="#38bdf8" stopOpacity={0.02} />
                              </linearGradient>
                            </defs>
                            <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" vertical={false} />
                            <XAxis
                              dataKey="label"
                              tick={{ fill: '#94a3b8', fontSize: 11 }}
                              axisLine={{ stroke: '#1e293b' }}
                              tickLine={false}
                            />
                            {bandwidthChartMode !== 'bandwidth' && (
                              <YAxis
                                yAxisId="uploads"
                                allowDecimals={false}
                                domain={[0, (max: number) => Math.max(4, Math.ceil(max))]}
                                tick={{ fill: '#94a3b8', fontSize: 11 }}
                                axisLine={false}
                                tickLine={false}
                              />
                            )}
                            {bandwidthChartMode !== 'uploads' && (
                              <YAxis
                                yAxisId="bw"
                                orientation={bandwidthChartMode === 'bandwidth' ? 'left' : 'right'}
                                width={68}
                                domain={[0, (max: number) => Math.max(10, Math.ceil(max * 1.15))]}
                                tickFormatter={(v) => {
                                  const num = Number(v);
                                  if (!Number.isFinite(num) || num <= 0) return '0 MB';
                                  if (num >= 1024) return `${(num / 1024).toFixed(1)} GB`;
                                  return `${Math.round(num)} MB`;
                                }}
                                tick={{ fill: '#94a3b8', fontSize: 11 }}
                                axisLine={false}
                                tickLine={false}
                              />
                            )}
                            <Tooltip
                              cursor={{ fill: 'rgba(148, 163, 184, 0.06)' }}
                              content={({ active, payload, label }) => {
                                if (!active || !payload || payload.length === 0) return null;
                                const pt = payload[0]?.payload as UploadBandwidthPoint | undefined;
                                if (!pt) return null;
                                return (
                                  <div className="bg-slate-950 border border-slate-800 rounded-lg px-3 py-2.5 text-xs space-y-1 shadow-lg">
                                    <div className="font-semibold text-slate-100">{label}</div>
                                    <div className="font-mono tabular-nums text-emerald-400">
                                      Successful Auto-Uploads: {pt.successfulUploads}
                                    </div>
                                    <div className="font-mono tabular-nums text-sky-400">
                                      Daily Bandwidth: {formatStorageBandwidth(pt.bandwidthMb)}
                                    </div>
                                    <div className="font-mono tabular-nums text-slate-400">
                                      Cumulative: {formatStorageBandwidth(pt.cumulativeBandwidthMb)}
                                    </div>
                                  </div>
                                );
                              }}
                            />
                            {bandwidthChartMode !== 'bandwidth' && (
                              <Bar
                                yAxisId="uploads"
                                dataKey="successfulUploads"
                                name="Successful Auto-Uploads"
                                fill="#10b981"
                                radius={[4, 4, 0, 0]}
                                maxBarSize={28}
                              />
                            )}
                            {bandwidthChartMode !== 'uploads' && (
                              <Area
                                yAxisId="bw"
                                type="monotone"
                                dataKey="bandwidthMb"
                                name="Storage Bandwidth (MB)"
                                stroke="#38bdf8"
                                strokeWidth={2.25}
                                fill="url(#storageBandwidthFill)"
                                dot={{ r: 3, fill: '#38bdf8', stroke: '#020617', strokeWidth: 1.5 }}
                                activeDot={{ r: 5 }}
                              />
                            )}
                          </ComposedChart>
                        </ResponsiveContainer>
                      ) : (
                        <div className="h-full flex items-center justify-center text-xs text-slate-500 border border-dashed border-slate-800 rounded-lg">
                          No upload bandwidth history available for this range.
                        </div>
                      )}
                    </div>

                    {!bwSummary.hasSuccessfulData && (
                      <div className="text-[11px] text-slate-500 pt-1">
                        No successful Telegram video auto-uploads recorded in this range yet — once a valid @BotFather token delivers videos, daily upload counts and MB/GB bandwidth will plot here automatically.
                      </div>
                    )}
                  </div>
                );
              })()}

              {/* Daily Delivery Chart + Failure Diagnostics */}
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
                <div className="lg:col-span-7 bg-slate-900 border border-slate-800 rounded-xl p-5 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h4 className="text-sm font-bold text-slate-100">Daily Auto-Post Volume</h4>
                      <p className="text-xs text-slate-400 mt-0.5">
                        Successful vs failed video deliveries per day
                      </p>
                    </div>
                    <div className="flex items-center gap-3 text-xs text-slate-400">
                      <span className="text-emerald-400 font-medium">Successful</span>
                      <span aria-hidden="true">·</span>
                      <span className="text-rose-400 font-medium">Failed</span>
                    </div>
                  </div>

                  <div className="h-56 w-full">
                    {activeAnalytics && activeAnalytics.dailySeries.length > 0 ? (
                      <ResponsiveContainer width="100%" height="100%">
                        <BarChart data={activeAnalytics.dailySeries} margin={{ top: 8, right: 8, left: -20, bottom: 0 }}>
                          <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" vertical={false} />
                          <XAxis
                            dataKey="label"
                            tick={{ fill: '#94a3b8', fontSize: 11 }}
                            axisLine={{ stroke: '#1e293b' }}
                            tickLine={false}
                          />
                          <YAxis
                            allowDecimals={false}
                            tick={{ fill: '#94a3b8', fontSize: 11 }}
                            axisLine={false}
                            tickLine={false}
                          />
                          <Tooltip
                            contentStyle={{
                              backgroundColor: '#020617',
                              borderColor: '#1e293b',
                              borderRadius: '8px',
                              fontSize: '12px',
                              color: '#f1f5f9',
                            }}
                          />
                          <Bar dataKey="completed" name="Successful" stackId="a" fill="#10b981" radius={[0, 0, 0, 0]} />
                          <Bar dataKey="failed" name="Failed" stackId="a" fill="#f43f5e" radius={[4, 4, 0, 0]} />
                        </BarChart>
                      </ResponsiveContainer>
                    ) : (
                      <div className="h-full flex items-center justify-center text-xs text-slate-500 border border-dashed border-slate-800 rounded-lg">
                        No delivery timeline data recorded yet.
                      </div>
                    )}
                  </div>
                </div>

                <div className="lg:col-span-5 bg-slate-900 border border-slate-800 rounded-xl p-5 space-y-4">
                  <div>
                    <h4 className="text-sm font-bold text-slate-100">Failure Diagnostics</h4>
                    <p className="text-xs text-slate-400 mt-0.5">
                      Top reasons why scheduled or automatic channel posts failed
                    </p>
                  </div>

                  {!activeAnalytics?.failureBreakdown.length ? (
                    <div className="h-44 flex flex-col items-center justify-center text-center border border-dashed border-slate-800 rounded-lg px-4">
                      <CheckCircle2 className="w-5 h-5 text-emerald-400 mb-1.5" />
                      <div className="text-xs font-semibold text-slate-200">Zero Delivery Failures</div>
                      <div className="text-[11px] text-slate-500 mt-0.5">
                        No failed Telegram auto-posts recorded in this timeframe.
                      </div>
                    </div>
                  ) : (
                    <div className="space-y-3">
                      {activeAnalytics.failureBreakdown.map((item) => {
                        const maxCount = Math.max(1, activeAnalytics.failureBreakdown[0]?.count || 1);
                        const pct = Math.round((item.count / maxCount) * 100);
                        return (
                          <div key={item.reason} className="space-y-1">
                            <div className="flex items-center justify-between gap-2 text-xs">
                              <span className="text-slate-200 truncate">{item.reason}</span>
                              <span className="font-mono tabular-nums text-rose-400 font-semibold shrink-0">
                                {item.count}
                              </span>
                            </div>
                            <div className="w-full h-1.5 bg-slate-950 rounded-full overflow-hidden">
                              <div className="h-full bg-rose-500" style={{ width: `${pct}%` }} />
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>

              {/* Per-Channel Delivery Performance Table */}
              <div className="bg-slate-900 border border-slate-800 rounded-xl p-5 space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div>
                    <h4 className="text-sm font-bold text-slate-100">Per-Channel Performance Breakdown</h4>
                    <p className="text-xs text-slate-400 mt-0.5">
                      Click any channel row to filter the delivery ledger below
                    </p>
                  </div>
                  {analyticsChannelFilter !== 'all' && (
                    <button
                      type="button"
                      onClick={() => setAnalyticsChannelFilter('all')}
                      className="text-xs text-cyan-400 hover:underline cursor-pointer self-start sm:self-auto"
                    >
                      Clear channel filter ({analyticsChannelFilter})
                    </button>
                  )}
                </div>

                {!activeAnalytics?.byChannel.length ? (
                  <div className="py-8 text-center text-xs text-slate-500 border border-dashed border-slate-800 rounded-lg">
                    No channels available for analytics.
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse">
                      <thead>
                        <tr className="border-b border-slate-800 text-[11px] font-semibold text-slate-400 uppercase tracking-wider">
                          <th className="py-2 pr-4">Channel</th>
                          <th className="py-2 pr-4">Successful</th>
                          <th className="py-2 pr-4">Failed</th>
                          <th className="py-2 pr-4">Success Rate</th>
                          <th className="py-2 pr-4">Data Sent</th>
                          <th className="py-2 text-right">Last Post</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-800 text-xs">
                        {activeAnalytics.byChannel.map((ch) => {
                          const isSelected = analyticsChannelFilter.toLowerCase() === ch.chatId.toLowerCase();
                          return (
                            <tr
                              key={ch.chatId}
                              onClick={() =>
                                setAnalyticsChannelFilter(isSelected ? 'all' : ch.chatId)
                              }
                              className={`cursor-pointer transition-colors ${
                                isSelected ? 'bg-cyan-500/10' : 'hover:bg-slate-950/60'
                              }`}
                            >
                              <td className="py-3 pr-4">
                                <div className="font-semibold text-slate-100">{ch.channelTitle}</div>
                                <div className="text-[11px] font-mono text-slate-400 mt-0.5">
                                  {ch.chatId} · {ch.enabled ? 'Enabled' : 'Paused'}
                                </div>
                              </td>
                              <td className="py-3 pr-4 font-mono tabular-nums text-emerald-400 font-semibold">
                                {ch.successfulPosts}
                              </td>
                              <td
                                className={`py-3 pr-4 font-mono tabular-nums font-semibold ${
                                  ch.failedPosts > 0 ? 'text-rose-400' : 'text-slate-400'
                                }`}
                              >
                                {ch.failedPosts}
                              </td>
                              <td className="py-3 pr-4">
                                <div className="flex items-center gap-2">
                                  <div className="w-20 h-1.5 bg-slate-950 rounded-full overflow-hidden">
                                    <div
                                      className={`h-full ${
                                        ch.totalAttempts === 0
                                          ? 'bg-slate-700'
                                          : ch.successRatePercent >= 80
                                          ? 'bg-emerald-500'
                                          : ch.successRatePercent >= 50
                                          ? 'bg-amber-500'
                                          : 'bg-rose-500'
                                      }`}
                                      style={{ width: `${ch.totalAttempts > 0 ? ch.successRatePercent : 0}%` }}
                                    />
                                  </div>
                                  <span className="font-mono tabular-nums text-slate-200">
                                    {ch.totalAttempts > 0 ? `${ch.successRatePercent}%` : '—'}
                                  </span>
                                </div>
                              </td>
                              <td className="py-3 pr-4 font-mono tabular-nums text-slate-300 whitespace-nowrap">
                                {ch.formattedData}
                              </td>
                              <td className="py-3 text-right">
                                {ch.lastPostAt ? (
                                  <div>
                                    <div
                                      className={`font-medium ${
                                        ch.lastStatus === 'completed' ? 'text-emerald-400' : 'text-rose-400'
                                      }`}
                                    >
                                      {ch.lastStatus === 'completed' ? 'Delivered' : 'Failed'}
                                    </div>
                                    <div className="text-[11px] font-mono tabular-nums text-slate-500">
                                      {new Date(ch.lastPostAt).toLocaleString()}
                                    </div>
                                  </div>
                                ) : (
                                  <span className="text-slate-500">No posts yet</span>
                                )}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

              {/* Filterable Delivery Attempts Ledger */}
              <div className="bg-slate-900 border border-slate-800 rounded-xl p-5 space-y-4">
                <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
                  <div>
                    <h4 className="text-sm font-bold text-slate-100">Recent Auto-Post Deliveries</h4>
                    <p className="text-xs text-slate-400 mt-0.5">
                      Complete audit trail of successful uploads and failed broadcast errors
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <div className="flex items-center gap-1 p-1 bg-slate-950 border border-slate-800 rounded-lg">
                      {(
                        [
                          { id: 'all', label: 'All' },
                          { id: 'completed', label: 'Successful' },
                          { id: 'failed', label: 'Failed' },
                        ] as const
                      ).map((f) => (
                        <button
                          key={f.id}
                          type="button"
                          onClick={() => setAnalyticsStatusFilter(f.id)}
                          className={`px-2.5 py-1 rounded-md text-xs font-medium whitespace-nowrap cursor-pointer transition-colors ${
                            analyticsStatusFilter === f.id
                              ? 'bg-slate-800 text-white'
                              : 'text-slate-400 hover:text-slate-200'
                          }`}
                        >
                          {f.label}
                        </button>
                      ))}
                    </div>

                    <div className="relative">
                      <Search className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-1/2 -translate-y-1/2" />
                      <input
                        type="text"
                        value={analyticsSearch}
                        onChange={(e) => setAnalyticsSearch(e.target.value)}
                        placeholder="Search video or error..."
                        className="pl-8 pr-3 py-1.5 bg-slate-950 border border-slate-800 focus:border-cyan-500 rounded-lg text-xs text-slate-100 outline-none w-48"
                      />
                    </div>
                  </div>
                </div>

                {filteredAnalyticsDeliveries.length === 0 ? (
                  <div className="py-8 text-center text-xs text-slate-500 border border-dashed border-slate-800 rounded-lg">
                    No matching delivery attempts found.
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse">
                      <thead>
                        <tr className="border-b border-slate-800 text-[11px] font-semibold text-slate-400 uppercase tracking-wider">
                          <th className="py-2 pr-4">Video</th>
                          <th className="py-2 pr-4">Channel</th>
                          <th className="py-2 pr-4">Size · Speed</th>
                          <th className="py-2 pr-4">Timestamp</th>
                          <th className="py-2 text-right">Delivery Status</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-800 text-xs">
                        {filteredAnalyticsDeliveries.map((item) => (
                          <tr key={item.id} className="hover:bg-slate-950/60">
                            <td className="py-2.5 pr-4 max-w-xs">
                              <div className="font-medium text-slate-100 truncate">{item.title || item.filename}</div>
                              {item.error && (
                                <div className="text-[11px] text-rose-400 truncate mt-0.5" title={item.error}>
                                  {item.error}
                                </div>
                              )}
                            </td>
                            <td className="py-2.5 pr-4 font-mono text-slate-300 whitespace-nowrap">
                              {item.targetChat}
                            </td>
                            <td className="py-2.5 pr-4 font-mono tabular-nums text-slate-400 whitespace-nowrap">
                              {item.formattedSize}{item.speed ? ` · ${item.speed}` : ''}
                            </td>
                            <td className="py-2.5 pr-4 font-mono tabular-nums text-slate-400 whitespace-nowrap">
                              {new Date(item.uploadedAt).toLocaleString()}
                            </td>
                            <td className="py-2.5 text-right whitespace-nowrap">
                              <div className="inline-flex items-center gap-2">
                                {item.status === 'completed' ? (
                                  item.channelPostUrl ? (
                                    <a
                                      href={item.channelPostUrl}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      className="inline-flex items-center gap-1 text-emerald-400 hover:underline font-medium"
                                    >
                                      <CheckCircle2 className="w-3.5 h-3.5" />
                                      <span>Posted</span>
                                    </a>
                                  ) : (
                                    <span className="text-emerald-400 font-medium">Successful</span>
                                  )
                                ) : (
                                  <>
                                    <span className="inline-flex items-center gap-1 text-rose-400 font-medium">
                                      <AlertTriangle className="w-3.5 h-3.5" />
                                      <span>Failed</span>
                                    </span>
                                    {item.canRetryTask && item.taskId && (
                                      <button
                                        type="button"
                                        onClick={() => handleQueueAction(item.taskId!, 'retry_telegram')}
                                        className="px-2 py-1 bg-slate-950 hover:bg-slate-800 border border-slate-700 text-cyan-300 rounded-md text-[11px] font-medium cursor-pointer inline-flex items-center gap-1"
                                      >
                                        <RotateCcw className="w-3 h-3" />
                                        <span>Retry</span>
                                      </button>
                                    )}
                                  </>
                                )}
                              </div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </div>
          )}
        </>
      )}
    </section>
  );
};
