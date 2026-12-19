export interface ParsedBotTokenResult {
  validFormat: boolean;
  cleanToken: string;
  botId: string | null;
  maskedToken: string;
  error?: string;
}

export interface ScannedBotChannelItem {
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
}

export interface BotScanSummary {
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
}

export function maskBotToken(token: string): string {
  const clean = String(token || '').trim();
  if (!clean) return 'Not set';
  const parts = clean.split(':');
  if (parts.length === 2 && parts[0]) {
    const tail = parts[1].length >= 4 ? parts[1].slice(-4) : parts[1];
    return `${parts[0]}:****${tail}`;
  }
  return clean.length > 6 ? `****${clean.slice(-4)}` : '****';
}

export function parseBotTokenFormat(rawInput: string): ParsedBotTokenResult {
  let clean = String(rawInput || '').trim();
  if (!clean) {
    return {
      validFormat: false,
      cleanToken: '',
      botId: null,
      maskedToken: 'Not set',
      error: 'Bot token is empty.',
    };
  }

  // Strip full Telegram API URL if user pasted https://api.telegram.org/bot<TOKEN>/getMe
  const urlMatch = clean.match(/\/bot(\d{5,15}:[A-Za-z0-9_-]{20,})(?:\/|$)/i);
  if (urlMatch) {
    clean = urlMatch[1];
  } else if (/^bot\d{5,15}:/i.test(clean)) {
    clean = clean.slice(3);
  }

  const parts = clean.split(':');
  const botId = parts.length === 2 && /^\d{5,15}$/.test(parts[0]) ? parts[0] : null;
  const validFormat = /^\d{5,15}:[A-Za-z0-9_-]{20,}$/.test(clean);

  return {
    validFormat,
    cleanToken: clean,
    botId,
    maskedToken: maskBotToken(clean),
    error: validFormat
      ? undefined
      : 'Invalid @BotFather token format. Expected <bot_id>:<secret> (e.g., 123456789:ABCdef...).',
  };
}

export function buildBotScanSummary(input: {
  tokenValid: boolean;
  botId: string | null;
  username: string | null;
  commandsCount: number;
  webhookUrl?: string | null;
  pendingUpdates?: number;
  channels: ScannedBotChannelItem[];
}): BotScanSummary {
  const channels = Array.isArray(input.channels) ? input.channels : [];
  let reachableChannels = 0;
  let adminReadyChannels = 0;
  let postReadyChannels = 0;
  let totalKnownSubscribers = 0;

  for (const ch of channels) {
    if (ch.reachable) reachableChannels++;
    if (ch.isAdministrator) adminReadyChannels++;
    if (ch.canPostMessages) postReadyChannels++;
    if (typeof ch.membersCount === 'number' && Number.isFinite(ch.membersCount)) {
      totalKnownSubscribers += ch.membersCount;
    }
  }

  return {
    tokenValid: Boolean(input.tokenValid),
    botId: input.botId,
    username: input.username,
    totalChannels: channels.length,
    reachableChannels,
    adminReadyChannels,
    postReadyChannels,
    totalKnownSubscribers,
    commandsCount: Math.max(0, Math.round(input.commandsCount || 0)),
    webhookConfigured: Boolean(input.webhookUrl && input.webhookUrl.trim()),
    pendingUpdates: Math.max(0, Math.round(input.pendingUpdates || 0)),
  };
}
