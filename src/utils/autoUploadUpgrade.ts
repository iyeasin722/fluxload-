import { normalizeAutoDomainQuality } from './domainQuality';

export type RetryErrorCategory = 'auth_expired' | 'network' | 'permission' | 'file_missing' | 'other';

export interface TelegramRetryQueueItem {
  id: string;
  taskId?: string;
  title: string;
  filePath: string;
  targetChats?: string[];
  targetQuality: string;
  caption?: string;
  reasonCategory: RetryErrorCategory;
  lastError: string;
  attempts: number;
  maxAttempts: number;
  createdAt: string;
  lastAttemptAt: string;
  nextRetryAt: string;
  isCompactCopy?: boolean;
}

export interface RetryQueueSummary {
  total: number;
  authBlocked: number;
  networkWaiting: number;
  permissionBlocked: number;
  otherFailed: number;
}

export interface TranscodePlan {
  shouldTranscode: boolean;
  targetHeight: number | null;
  reason: string;
  ffmpegArgs: string[];
}

export function getQualityMaxHeight(quality?: string | null): number | null {
  const norm = normalizeAutoDomainQuality(quality, '360p');
  switch (norm) {
    case '144p':
      return 144;
    case '240p':
      return 240;
    case '360p':
      return 360;
    case '480p':
      return 480;
    case '720p':
      return 720;
    case '1080p':
      return 1080;
    case 'best':
    default:
      return null;
  }
}

export function planCompactTelegramTranscode(params: {
  filePath: string;
  sourceHeight?: number | null;
  targetQuality?: string | null;
  isAudio?: boolean;
  alreadyTranscodedCopy?: boolean;
  sourceSizeBytes?: number | null;
}): TranscodePlan {
  if (params.isAudio) {
    return {
      shouldTranscode: false,
      targetHeight: null,
      reason: 'Audio file does not require video resizing.',
      ffmpegArgs: [],
    };
  }
  if (params.alreadyTranscodedCopy) {
    return {
      shouldTranscode: false,
      targetHeight: null,
      reason: 'File is already a compact Telegram copy.',
      ffmpegArgs: [],
    };
  }

  const targetHeight = getQualityMaxHeight(params.targetQuality);
  if (!targetHeight) {
    return {
      shouldTranscode: false,
      targetHeight: null,
      reason: 'Auto-upload quality is set to Best (original file preserved).',
      ffmpegArgs: [],
    };
  }

  const sourceHeight = typeof params.sourceHeight === 'number' && Number.isFinite(params.sourceHeight)
    ? Math.round(params.sourceHeight)
    : 0;

  if (sourceHeight <= 0) {
    return {
      shouldTranscode: false,
      targetHeight,
      reason: 'Source resolution could not be detected; uploading original file.',
      ffmpegArgs: [],
    };
  }

  if (sourceHeight <= targetHeight + 16) {
    return {
      shouldTranscode: false,
      targetHeight,
      reason: `Source (${sourceHeight}p) is already within ${targetHeight}p target.`,
      ffmpegArgs: [],
    };
  }

  // Scale down while keeping even pixel dimensions for H.264 yuv420p compatibility
  const scaleFilter = `scale=-2:'min(${targetHeight},ih)'`;
  const crf = targetHeight <= 360 ? '28' : targetHeight <= 480 ? '26' : '24';

  return {
    shouldTranscode: true,
    targetHeight,
    reason: `Keeping local ${sourceHeight}p HD file intact and creating a compact ${targetHeight}p copy for Telegram.`,
    ffmpegArgs: [
      '-y',
      '-i', params.filePath,
      '-vf', scaleFilter,
      '-c:v', 'libx264',
      '-preset', 'veryfast',
      '-crf', crf,
      '-pix_fmt', 'yuv420p',
      '-c:a', 'aac',
      '-b:a', targetHeight <= 360 ? '64k' : '96k',
      '-movflags', '+faststart',
    ],
  };
}

export function isTokenExpiredError(rawError?: string | null): boolean {
  if (!rawError) return false;
  const msg = rawError.toLowerCase();
  return (
    msg.includes('unauthorized') ||
    msg.includes('invalid token') ||
    msg.includes('revoked') ||
    msg.includes('bot token not configured') ||
    msg.includes('no @botfather token') ||
    msg.includes('error 401') ||
    /\b401\b/.test(msg)
  );
}

export function classifyRetryError(rawError?: string | null): RetryErrorCategory {
  if (!rawError) return 'other';
  const msg = rawError.toLowerCase();
  if (isTokenExpiredError(rawError)) return 'auth_expired';
  if (
    msg.includes('not found on server') ||
    msg.includes('media file not found') ||
    msg.includes('enoent')
  ) {
    return 'file_missing';
  }
  if (
    msg.includes('forbidden') ||
    msg.includes('not a member') ||
    msg.includes('administrator') ||
    msg.includes('permission') ||
    msg.includes('chat not found')
  ) {
    return 'permission';
  }
  if (
    msg.includes('timeout') ||
    msg.includes('timed out') ||
    msg.includes('econnreset') ||
    msg.includes('etimedout') ||
    msg.includes('enotfound') ||
    msg.includes('fetch failed') ||
    msg.includes('network') ||
    msg.includes('429') ||
    msg.includes('too many requests') ||
    msg.includes('bad gateway') ||
    msg.includes('service unavailable')
  ) {
    return 'network';
  }
  return 'other';
}

export function isAutoRetryableOnRecovery(category: RetryErrorCategory): boolean {
  return category === 'auth_expired' || category === 'network';
}

export function upsertRetryQueueItem(
  existing: TelegramRetryQueueItem[],
  incoming: {
    id?: string;
    taskId?: string;
    title: string;
    filePath: string;
    targetChats?: string[];
    targetQuality?: string;
    caption?: string;
    error: string;
    isCompactCopy?: boolean;
    nowIso?: string;
    maxAttempts?: number;
  }
): TelegramRetryQueueItem[] {
  const nowIso = incoming.nowIso || new Date().toISOString();
  const nowMs = Date.parse(nowIso) || Date.now();
  const category = classifyRetryError(incoming.error);
  const keyMatch = (item: TelegramRetryQueueItem) =>
    (incoming.taskId && item.taskId === incoming.taskId) || item.filePath === incoming.filePath;

  const existingItem = existing.find(keyMatch);
  const attempts = (existingItem?.attempts || 0) + 1;
  const maxAttempts = existingItem?.maxAttempts || incoming.maxAttempts || 5;
  // Exponential backoff capped at 15 minutes for network errors; auth waits for token update
  const backoffMs = category === 'auth_expired'
    ? 60 * 60 * 1000
    : Math.min(15 * 60 * 1000, Math.pow(2, Math.min(attempts, 4)) * 30 * 1000);

  const nextItem: TelegramRetryQueueItem = {
    id: existingItem?.id || incoming.id || `retry_${nowMs}_${Math.random().toString(36).slice(2, 7)}`,
    taskId: incoming.taskId || existingItem?.taskId,
    title: incoming.title || existingItem?.title || 'Queued Media',
    filePath: incoming.filePath,
    targetChats: incoming.targetChats && incoming.targetChats.length > 0 ? incoming.targetChats : existingItem?.targetChats,
    targetQuality: normalizeAutoDomainQuality(incoming.targetQuality || existingItem?.targetQuality, '360p'),
    caption: incoming.caption || existingItem?.caption,
    reasonCategory: category,
    lastError: incoming.error,
    attempts,
    maxAttempts,
    createdAt: existingItem?.createdAt || nowIso,
    lastAttemptAt: nowIso,
    nextRetryAt: new Date(nowMs + backoffMs).toISOString(),
    isCompactCopy: Boolean(incoming.isCompactCopy ?? existingItem?.isCompactCopy),
  };

  return [nextItem, ...existing.filter((item) => !keyMatch(item))].slice(0, 50);
}

export function summarizeRetryQueue(items: TelegramRetryQueueItem[]): RetryQueueSummary {
  const summary: RetryQueueSummary = {
    total: items.length,
    authBlocked: 0,
    networkWaiting: 0,
    permissionBlocked: 0,
    otherFailed: 0,
  };
  for (const item of items) {
    if (item.reasonCategory === 'auth_expired') summary.authBlocked++;
    else if (item.reasonCategory === 'network') summary.networkWaiting++;
    else if (item.reasonCategory === 'permission') summary.permissionBlocked++;
    else summary.otherFailed++;
  }
  return summary;
}

export function getTokenReconnectGuidance(botUsername?: string): string[] {
  const handle = botUsername ? `@${botUsername.replace(/^@/, '')}` : 'your bot';
  return [
    `Open @BotFather in Telegram, select ${handle}, and tap API Token (or /revoke to generate a fresh token).`,
    'Paste the new token in Bot Setup & Token below and click Save & Verify Connection.',
    'Confirm your bot is an Administrator with Post Messages permission in each target channel — failed uploads will auto-retry.',
  ];
}
