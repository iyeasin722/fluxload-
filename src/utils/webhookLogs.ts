export type TelegramLogDirection = 'incoming' | 'outbound';

export type TelegramLogSource = 'webhook' | 'polling' | 'bot_api';

export type TelegramLogEventType =
  | 'webhook_message'
  | 'polling_message'
  | 'broadcast_message'
  | 'media_upload'
  | 'direct_sms'
  | 'bot_api_call';

export type TelegramLogStatus = 'delivered' | 'processed' | 'failed' | 'rejected';

export interface TelegramWebhookLogEntry {
  id: string;
  timestamp: string;
  direction: TelegramLogDirection;
  source: TelegramLogSource;
  eventType: TelegramLogEventType;
  method: string;
  status: TelegramLogStatus;
  chatId?: string;
  senderLabel?: string;
  messagePreview: string;
  latencyMs?: number;
  httpStatus?: number;
  error?: string;
  updateId?: number;
  postUrl?: string;
}

export interface WebhookLogMetrics {
  totalEvents: number;
  incomingCount: number;
  incomingProcessedCount: number;
  incomingRejectedCount: number;
  outboundBroadcastCount: number;
  outboundSuccessCount: number;
  outboundFailedCount: number;
  outboundSuccessRatePercent: number | null;
  apiCallCount: number;
  apiSuccessCount: number;
  apiSuccessRatePercent: number | null;
  avgLatencyMs: number | null;
}

export interface WebhookLogFilterOptions {
  direction?: 'all' | TelegramLogDirection;
  status?: 'all' | 'success' | 'failed';
  search?: string;
}

export interface IncomingUpdateSummary {
  updateId?: number;
  chatId?: string;
  senderLabel: string;
  method: string;
  messagePreview: string;
}

export function summarizeIncomingTelegramUpdate(upd: any): IncomingUpdateSummary {
  if (!upd || typeof upd !== 'object') {
    return {
      senderLabel: 'Unknown',
      method: 'update.invalid',
      messagePreview: 'Empty or malformed webhook payload',
    };
  }

  const updateId = typeof upd.update_id === 'number' ? upd.update_id : undefined;
  const msg = upd.message || upd.edited_message || upd.channel_post || upd.edited_channel_post;
  const callback = upd.callback_query;

  if (callback) {
    const fromUser = callback.from?.username
      ? `@${callback.from.username}`
      : callback.from?.first_name || 'User';
    const chatId = callback.message?.chat?.id ? String(callback.message.chat.id) : undefined;
    const dataStr = typeof callback.data === 'string' ? callback.data : '';
    return {
      updateId,
      chatId,
      senderLabel: fromUser,
      method: 'update.callback_query',
      messagePreview: dataStr ? `Callback: ${dataStr.slice(0, 140)}` : 'Inline callback query',
    };
  }

  if (msg) {
    const chatUsername = msg.chat?.username ? `@${msg.chat.username}` : undefined;
    const chatId = chatUsername || (msg.chat?.id !== undefined ? String(msg.chat.id) : undefined);
    const senderLabel = msg.from?.username
      ? `@${msg.from.username}`
      : msg.from?.first_name || msg.chat?.title || chatId || 'Telegram User';

    const rawText = typeof msg.text === 'string' ? msg.text.trim() : typeof msg.caption === 'string' ? msg.caption.trim() : '';
    const cmdMatch = rawText.match(/^(\/[a-zA-Z0-9_@]+)/);
    const method = upd.channel_post
      ? 'update.channel_post'
      : cmdMatch
      ? `command.${cmdMatch[1].split('@')[0].toLowerCase()}`
      : msg.video
      ? 'update.video'
      : msg.document
      ? 'update.document'
      : 'update.message';

    let preview = rawText;
    if (!preview) {
      if (msg.video) preview = `[Video: ${msg.video.file_name || 'clip.mp4'}]`;
      else if (msg.audio) preview = `[Audio: ${msg.audio.title || msg.audio.file_name || 'audio'}]`;
      else if (msg.document) preview = `[Document: ${msg.document.file_name || 'file'}]`;
      else if (msg.photo) preview = '[Photo attachment]';
      else preview = 'Update received';
    }

    return {
      updateId,
      chatId,
      senderLabel,
      method,
      messagePreview: preview.slice(0, 180),
    };
  }

  const updateKey = Object.keys(upd).find((k) => k !== 'update_id') || 'unknown';
  return {
    updateId,
    senderLabel: 'Telegram Gateway',
    method: `update.${updateKey}`,
    messagePreview: `Unhandled update type: ${updateKey}`,
  };
}

export function isSuccessLogStatus(status: TelegramLogStatus): boolean {
  return status === 'delivered' || status === 'processed';
}

export function computeWebhookLogMetrics(logs: TelegramWebhookLogEntry[]): WebhookLogMetrics {
  const safeLogs = Array.isArray(logs) ? logs : [];
  let incomingCount = 0;
  let incomingProcessedCount = 0;
  let incomingRejectedCount = 0;

  let outboundBroadcastCount = 0;
  let outboundSuccessCount = 0;
  let outboundFailedCount = 0;

  let apiCallCount = 0;
  let apiSuccessCount = 0;
  let latencySum = 0;
  let latencyCount = 0;

  for (const item of safeLogs) {
    if (!item) continue;
    if (item.direction === 'incoming') {
      incomingCount++;
      if (item.status === 'processed' || item.status === 'delivered') {
        incomingProcessedCount++;
      } else {
        incomingRejectedCount++;
      }
    } else if (item.direction === 'outbound') {
      if (typeof item.latencyMs === 'number' && Number.isFinite(item.latencyMs) && item.latencyMs >= 0) {
        latencySum += item.latencyMs;
        latencyCount++;
      }

      if (item.eventType === 'broadcast_message' || item.eventType === 'media_upload') {
        outboundBroadcastCount++;
        if (isSuccessLogStatus(item.status)) {
          outboundSuccessCount++;
        } else {
          outboundFailedCount++;
        }
      } else {
        apiCallCount++;
        if (isSuccessLogStatus(item.status)) {
          apiSuccessCount++;
        }
      }
    }
  }

  const totalApiObserved = apiCallCount + outboundBroadcastCount;
  const totalApiSuccessObserved = apiSuccessCount + outboundSuccessCount;

  return {
    totalEvents: safeLogs.length,
    incomingCount,
    incomingProcessedCount,
    incomingRejectedCount,
    outboundBroadcastCount,
    outboundSuccessCount,
    outboundFailedCount,
    outboundSuccessRatePercent:
      outboundBroadcastCount > 0
        ? Math.round((outboundSuccessCount / outboundBroadcastCount) * 100)
        : null,
    apiCallCount: totalApiObserved,
    apiSuccessCount: totalApiSuccessObserved,
    apiSuccessRatePercent:
      totalApiObserved > 0
        ? Math.round((totalApiSuccessObserved / totalApiObserved) * 100)
        : null,
    avgLatencyMs: latencyCount > 0 ? Math.round(latencySum / latencyCount) : null,
  };
}

export function filterWebhookLogs(
  logs: TelegramWebhookLogEntry[],
  filters: WebhookLogFilterOptions = {}
): TelegramWebhookLogEntry[] {
  const directionFilter = filters.direction || 'all';
  const statusFilter = filters.status || 'all';
  const searchLower = (filters.search || '').trim().toLowerCase();

  return (Array.isArray(logs) ? logs : []).filter((item) => {
    if (directionFilter !== 'all' && item.direction !== directionFilter) {
      return false;
    }
    if (statusFilter === 'success' && !isSuccessLogStatus(item.status)) {
      return false;
    }
    if (statusFilter === 'failed' && isSuccessLogStatus(item.status)) {
      return false;
    }
    if (searchLower) {
      const hay = [
        item.method,
        item.chatId || '',
        item.senderLabel || '',
        item.messagePreview,
        item.error || '',
        item.source,
      ]
        .join(' ')
        .toLowerCase();
      if (!hay.includes(searchLower)) {
        return false;
      }
    }
    return true;
  });
}

export function formatTelegramPreviewText(raw: string, maxLen = 140): string {
  const plain = String(raw || '')
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
  if (plain.length <= maxLen) return plain;
  return `${plain.slice(0, Math.max(0, maxLen - 1)).trimEnd()}…`;
}

