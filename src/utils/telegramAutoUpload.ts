import { AutoDomainQuality, normalizeAutoDomainQuality } from './domainQuality';

export type PipelineStageStatus = 'pass' | 'warn' | 'fail';

export interface PipelineDiagnosticStage {
  id: 'auth' | 'automation' | 'toolchain' | 'channels';
  title: string;
  status: PipelineStageStatus;
  summary: string;
  fixHint?: string;
}

export interface AutoUploadReadinessInput {
  hasToken: boolean;
  botAuthOk: boolean;
  botAuthError?: string | null;
  botPaused: boolean;
  autoSend: boolean;
  uploadDeliveryMode: string;
  localApiServerUrl?: string;
  ffmpegReady: boolean;
  ytDlpReady: boolean;
  enabledChannelCount: number;
  postableChannelCount: number | null;
  activeWatcherCount: number;
  floodWaitSeconds: number;
}

export interface AutoUploadReadinessReport {
  overallStatus: 'ready' | 'degraded' | 'blocked';
  canRunLiveTest: boolean;
  stages: PipelineDiagnosticStage[];
}

export interface ParsedBotUploadCommand {
  matched: boolean;
  missingUrl: boolean;
  url: string | null;
  quality: AutoDomainQuality;
  caption?: string;
}

const QUALITY_TOKEN_REGEX = /^(?:360|480|720|1080)p?$|^best$|^highest$/i;

export function parseBotUploadCommand(
  rawText: string,
  defaultQuality: string | null | undefined = '360p'
): ParsedBotUploadCommand {
  const fallbackQuality = normalizeAutoDomainQuality(defaultQuality, '360p');
  const text = typeof rawText === 'string' ? rawText.trim() : '';
  if (!text) {
    return { matched: false, missingUrl: false, url: null, quality: fallbackQuality };
  }

  const lower = text.toLowerCase();
  const urlMatch = text.match(/https?:\/\/\S+/i);

  const isPostCmd = /^\/post(?:\s|$)/i.test(lower);
  const shortcutQualityMatch = lower.match(/^\/(360p|480p|720p|1080p|best)(?:\s|$)/i);
  const isBareUrl = /^https?:\/\/\S+/i.test(text);

  if (!isPostCmd && !shortcutQualityMatch && !isBareUrl) {
    return { matched: false, missingUrl: false, url: null, quality: fallbackQuality };
  }

  if (!urlMatch) {
    const preTokens = text.replace(/^\/post\s*/i, '').trim().split(/\s+/);
    const maybeQual = preTokens[0] && QUALITY_TOKEN_REGEX.test(preTokens[0])
      ? normalizeAutoDomainQuality(preTokens[0], fallbackQuality)
      : shortcutQualityMatch
      ? normalizeAutoDomainQuality(shortcutQualityMatch[1], fallbackQuality)
      : fallbackQuality;
    return {
      matched: true,
      missingUrl: true,
      url: null,
      quality: maybeQual,
    };
  }

  const url = urlMatch[0];
  const urlIdx = text.indexOf(url);
  const beforeUrl = text.slice(0, urlIdx).trim();
  const afterUrl = text.slice(urlIdx + url.length).replace(/^[\s|:-]+/, '').trim();

  let quality: AutoDomainQuality = fallbackQuality;
  if (shortcutQualityMatch) {
    quality = normalizeAutoDomainQuality(shortcutQualityMatch[1], fallbackQuality);
  } else {
    const tokensBefore = beforeUrl
      .replace(/^\/post/i, '')
      .trim()
      .split(/\s+/)
      .filter(Boolean);
    for (const tok of tokensBefore) {
      if (QUALITY_TOKEN_REGEX.test(tok)) {
        quality = normalizeAutoDomainQuality(tok, fallbackQuality);
        break;
      }
    }
  }

  return {
    matched: true,
    missingUrl: false,
    url,
    quality,
    caption: afterUrl ? afterUrl.slice(0, 200) : undefined,
  };
}

export function evaluateAutoUploadSystemReadiness(
  input: AutoUploadReadinessInput
): AutoUploadReadinessReport {
  const stages: PipelineDiagnosticStage[] = [];

  // 1. Bot Gateway & Auth
  if (!input.hasToken) {
    stages.push({
      id: 'auth',
      title: 'Bot Token & Gateway Auth',
      status: 'fail',
      summary: 'No @BotFather token configured.',
      fixHint: 'Save a valid Telegram Bot Token in Controls & Profile.',
    });
  } else if (!input.botAuthOk) {
    stages.push({
      id: 'auth',
      title: 'Bot Token & Gateway Auth',
      status: 'fail',
      summary: input.botAuthError || 'Bot authentication failed (Unauthorized).',
      fixHint: 'Update your @BotFather token in Controls & Profile and refresh.',
    });
  } else if (input.floodWaitSeconds > 0) {
    stages.push({
      id: 'auth',
      title: 'Bot Token & Gateway Auth',
      status: 'warn',
      summary: `Bot authenticated, rate-limit cooldown (${input.floodWaitSeconds}s remaining).`,
      fixHint: 'Wait for flood cooldown to clear before sending test broadcasts.',
    });
  } else {
    stages.push({
      id: 'auth',
      title: 'Bot Token & Gateway Auth',
      status: 'pass',
      summary: 'Bot token verified against Telegram Bot API.',
    });
  }

  // 2. Automation & Delivery Engine
  const localModeMissingUrl =
    input.uploadDeliveryMode === 'local_2gb' && !String(input.localApiServerUrl || '').trim();

  if (input.botPaused) {
    stages.push({
      id: 'automation',
      title: 'Auto-Upload Queue & Switches',
      status: 'warn',
      summary: 'Master Bot is currently PAUSED. Background auto-uploads are suspended.',
      fixHint: 'Click Resume Bot in the top header or Master Switches.',
    });
  } else if (!input.autoSend) {
    stages.push({
      id: 'automation',
      title: 'Auto-Upload Queue & Switches',
      status: 'warn',
      summary: 'Auto-Post Completed Downloads is OFF (manual Telegram posts still work).',
      fixHint: 'Enable "Auto-Post Completed Downloads" to auto-send every download.',
    });
  } else if (localModeMissingUrl) {
    stages.push({
      id: 'automation',
      title: 'Auto-Upload Queue & Switches',
      status: 'fail',
      summary: 'Delivery mode is set to Local Bot API (2GB), but Local API Server URL is empty.',
      fixHint: 'Enter your Local Bot API URL or switch to Smart 10GB Auto-Split.',
    });
  } else {
    stages.push({
      id: 'automation',
      title: 'Auto-Upload Queue & Switches',
      status: 'pass',
      summary: `Auto-Post ON (${input.uploadDeliveryMode || 'smart_10gb'}) · ${input.activeWatcherCount} active watcher(s).`,
    });
  }

  // 3. Media Toolchain (FFmpeg & yt-dlp)
  if (!input.ffmpegReady && !input.ytDlpReady) {
    stages.push({
      id: 'toolchain',
      title: 'Media Toolchain (FFmpeg & yt-dlp)',
      status: 'fail',
      summary: 'Neither ffmpeg nor yt-dlp was detected on the server.',
      fixHint: 'Install ffmpeg and yt-dlp or check Server Dependencies.',
    });
  } else if (!input.ffmpegReady || !input.ytDlpReady) {
    const missing = !input.ffmpegReady ? 'ffmpeg' : 'yt-dlp';
    stages.push({
      id: 'toolchain',
      title: 'Media Toolchain (FFmpeg & yt-dlp)',
      status: 'warn',
      summary: `${missing} not verified; partial media pipeline available.`,
      fixHint: `Verify ${missing} binary installation in the server container.`,
    });
  } else {
    stages.push({
      id: 'toolchain',
      title: 'Media Toolchain (FFmpeg & yt-dlp)',
      status: 'pass',
      summary: 'ffmpeg fast-start/split & yt-dlp extractor binaries ready.',
    });
  }

  // 4. Broadcast Channels & Admin Permissions
  if (input.enabledChannelCount <= 0) {
    stages.push({
      id: 'channels',
      title: 'Broadcast Channels & Permissions',
      status: 'fail',
      summary: 'No enabled broadcast channels configured.',
      fixHint: 'Enable at least one Telegram channel in Channels.',
    });
  } else if (!input.botAuthOk || input.postableChannelCount === null) {
    stages.push({
      id: 'channels',
      title: 'Broadcast Channels & Permissions',
      status: 'warn',
      summary: `${input.enabledChannelCount} channel(s) configured — admin permissions cannot be verified until Bot Token is valid.`,
      fixHint: 'Fix Bot Token auth first, then re-run System Check.',
    });
  } else if (input.postableChannelCount === 0) {
    stages.push({
      id: 'channels',
      title: 'Broadcast Channels & Permissions',
      status: 'fail',
      summary: `Bot lacks posting admin rights on all ${input.enabledChannelCount} enabled channel(s).`,
      fixHint: 'Promote the bot to Administrator with "Post Messages" permission in each channel.',
    });
  } else if (input.postableChannelCount < input.enabledChannelCount) {
    stages.push({
      id: 'channels',
      title: 'Broadcast Channels & Permissions',
      status: 'warn',
      summary: `${input.postableChannelCount}/${input.enabledChannelCount} enabled channel(s) verified with posting permission.`,
      fixHint: 'Check failing channel admin rights in the Channels tab.',
    });
  } else {
    stages.push({
      id: 'channels',
      title: 'Broadcast Channels & Permissions',
      status: 'pass',
      summary: `All ${input.postableChannelCount}/${input.enabledChannelCount} enabled channel(s) verified ready for posting.`,
    });
  }

  const hasFail = stages.some((s) => s.status === 'fail');
  const hasWarn = stages.some((s) => s.status === 'warn');
  const overallStatus: 'ready' | 'degraded' | 'blocked' = hasFail
    ? 'blocked'
    : hasWarn
    ? 'degraded'
    : 'ready';

  const canRunLiveTest =
    input.hasToken &&
    input.botAuthOk &&
    input.ffmpegReady &&
    input.enabledChannelCount > 0 &&
    input.floodWaitSeconds === 0;

  return {
    overallStatus,
    canRunLiveTest,
    stages,
  };
}

export interface IncomingTelegramMediaAttachment {
  kind: 'video' | 'video_note' | 'document' | 'audio' | 'photo';
  method: 'sendVideo' | 'sendVideoNote' | 'sendDocument' | 'sendAudio' | 'sendPhoto';
  payloadField: 'video' | 'video_note' | 'document' | 'audio' | 'photo';
  fileId: string;
  fileName: string;
  fileSizeBytes: number;
  mimeType?: string;
  caption?: string;
}

export function extractIncomingTelegramMediaAttachment(
  msg: any
): IncomingTelegramMediaAttachment | null {
  if (!msg || typeof msg !== 'object') return null;
  const caption = typeof msg.caption === 'string' && msg.caption.trim() ? msg.caption.trim() : undefined;

  if (msg.video && typeof msg.video.file_id === 'string') {
    return {
      kind: 'video',
      method: 'sendVideo',
      payloadField: 'video',
      fileId: msg.video.file_id,
      fileName: msg.video.file_name || 'telegram_video.mp4',
      fileSizeBytes: Number(msg.video.file_size) || 0,
      mimeType: msg.video.mime_type,
      caption,
    };
  }

  if (msg.video_note && typeof msg.video_note.file_id === 'string') {
    return {
      kind: 'video_note',
      method: 'sendVideoNote',
      payloadField: 'video_note',
      fileId: msg.video_note.file_id,
      fileName: 'video_note.mp4',
      fileSizeBytes: Number(msg.video_note.file_size) || 0,
      mimeType: 'video/mp4',
      caption,
    };
  }

  if (msg.document && typeof msg.document.file_id === 'string') {
    const fileName = String(msg.document.file_name || 'document.bin');
    const mime = String(msg.document.mime_type || '').toLowerCase();
    const isVideoDoc =
      mime.startsWith('video/') || /\.(mp4|mkv|webm|mov|avi|m4v)$/i.test(fileName);
    return {
      kind: 'document',
      method: isVideoDoc ? 'sendVideo' : 'sendDocument',
      payloadField: isVideoDoc ? 'video' : 'document',
      fileId: msg.document.file_id,
      fileName,
      fileSizeBytes: Number(msg.document.file_size) || 0,
      mimeType: msg.document.mime_type,
      caption,
    };
  }

  if (msg.audio && typeof msg.audio.file_id === 'string') {
    return {
      kind: 'audio',
      method: 'sendAudio',
      payloadField: 'audio',
      fileId: msg.audio.file_id,
      fileName: msg.audio.file_name || msg.audio.title || 'audio.mp3',
      fileSizeBytes: Number(msg.audio.file_size) || 0,
      mimeType: msg.audio.mime_type,
      caption,
    };
  }

  if (Array.isArray(msg.photo) && msg.photo.length > 0) {
    const best = msg.photo[msg.photo.length - 1];
    if (best && typeof best.file_id === 'string') {
      return {
        kind: 'photo',
        method: 'sendPhoto',
        payloadField: 'photo',
        fileId: best.file_id,
        fileName: 'photo.jpg',
        fileSizeBytes: Number(best.file_size) || 0,
        caption,
      };
    }
  }

  return null;
}

