export interface BotUserRecord {
  chatId: string;
  userId?: string;
  username?: string;
  firstName?: string;
  lastName?: string;
  displayName: string;
  chatType: 'private' | 'group' | 'supergroup' | 'channel' | 'unknown';
  chatTitle?: string;
  lastMessageText?: string;
  lastSeenAt: string;
  messageCount: number;
  source: 'webhook' | 'polling' | 'update_scan' | 'manual';
}

export interface BotAdminMember {
  chatId: string;
  channelTitle: string;
  userId: string;
  username?: string;
  displayName: string;
  isBot: boolean;
  role: 'creator' | 'administrator';
  customTitle?: string;
  canPostMessages: boolean;
  canEditMessages: boolean;
  canDeleteMessages: boolean;
  canManageChat: boolean;
  canInviteUsers: boolean;
  canPromoteMembers: boolean;
}

export function extractUserFromTelegramUpdate(
  upd: any,
  source: BotUserRecord['source'] = 'webhook'
): BotUserRecord | null {
  if (!upd || typeof upd !== 'object') return null;

  const msg = upd.message || upd.edited_message || upd.callback_query?.message || upd.channel_post;
  const from = upd.message?.from || upd.edited_message?.from || upd.callback_query?.from || upd.my_chat_member?.from;
  const chat = msg?.chat || upd.my_chat_member?.chat;

  const rawChatId = chat?.id ?? from?.id;
  if (rawChatId === undefined || rawChatId === null) return null;

  const chatId = String(rawChatId).trim();
  // Exclude synthetic local webhook probe id 0
  if (!chatId || chatId === '0') return null;

  const userId = from?.id !== undefined && from?.id !== null ? String(from.id).trim() : undefined;
  if (userId === '0') return null;

  const firstName = typeof from?.first_name === 'string' ? from.first_name.trim() : typeof chat?.first_name === 'string' ? chat.first_name.trim() : '';
  const lastName = typeof from?.last_name === 'string' ? from.last_name.trim() : typeof chat?.last_name === 'string' ? chat.last_name.trim() : '';
  const username = typeof from?.username === 'string' ? from.username.trim() : typeof chat?.username === 'string' ? chat.username.trim() : '';
  const chatTitle = typeof chat?.title === 'string' ? chat.title.trim() : '';

  const fullName = [firstName, lastName].filter(Boolean).join(' ').trim();
  const displayName = fullName || chatTitle || (username ? `@${username}` : `Chat ${chatId}`);

  const rawChatType = String(chat?.type || (from ? 'private' : 'unknown')).toLowerCase();
  const chatType: BotUserRecord['chatType'] =
    rawChatType === 'private' || rawChatType === 'group' || rawChatType === 'supergroup' || rawChatType === 'channel'
      ? rawChatType
      : 'unknown';

  const textSnippet =
    (typeof upd.message?.text === 'string' && upd.message.text) ||
    (typeof upd.message?.caption === 'string' && upd.message.caption) ||
    (typeof upd.callback_query?.data === 'string' && `[button] ${upd.callback_query.data}`) ||
    (upd.message?.video ? '[video attachment]' : upd.message?.document ? '[document attachment]' : upd.message?.photo ? '[photo]' : '');

  const unixTs = Number(msg?.date || upd.my_chat_member?.date || 0);
  const lastSeenAt =
    unixTs > 1_000_000_000 ? new Date(unixTs * 1000).toISOString() : new Date().toISOString();

  return {
    chatId,
    userId,
    username: username || undefined,
    firstName: firstName || undefined,
    lastName: lastName || undefined,
    displayName,
    chatType,
    chatTitle: chatTitle || undefined,
    lastMessageText: textSnippet ? textSnippet.slice(0, 140) : undefined,
    lastSeenAt,
    messageCount: 1,
    source,
  };
}

export function mergeBotUsersList(
  existing: BotUserRecord[],
  incoming: BotUserRecord[],
  maxLimit = 500
): BotUserRecord[] {
  const byChatId = new Map<string, BotUserRecord>();

  for (const item of Array.isArray(existing) ? existing : []) {
    if (!item?.chatId) continue;
    byChatId.set(item.chatId.toLowerCase(), { ...item });
  }

  for (const item of Array.isArray(incoming) ? incoming : []) {
    if (!item?.chatId) continue;
    const key = item.chatId.toLowerCase();
    const prev = byChatId.get(key);
    if (!prev) {
      byChatId.set(key, { ...item, messageCount: Math.max(1, item.messageCount || 1) });
    } else {
      const prevTs = new Date(prev.lastSeenAt || 0).getTime();
      const nextTs = new Date(item.lastSeenAt || 0).getTime();
      byChatId.set(key, {
        ...prev,
        userId: item.userId || prev.userId,
        username: item.username || prev.username,
        firstName: item.firstName || prev.firstName,
        lastName: item.lastName || prev.lastName,
        displayName: item.displayName || prev.displayName,
        chatType: item.chatType !== 'unknown' ? item.chatType : prev.chatType,
        chatTitle: item.chatTitle || prev.chatTitle,
        lastMessageText: item.lastMessageText || prev.lastMessageText,
        lastSeenAt: nextTs >= prevTs ? item.lastSeenAt : prev.lastSeenAt,
        messageCount: prev.messageCount + Math.max(1, item.messageCount || 1),
        source: item.source !== 'manual' ? item.source : prev.source,
      });
    }
  }

  return Array.from(byChatId.values())
    .sort((a, b) => new Date(b.lastSeenAt || 0).getTime() - new Date(a.lastSeenAt || 0).getTime())
    .slice(0, maxLimit);
}

export function formatTelegramAdminRecord(
  chatId: string,
  channelTitle: string,
  member: any
): BotAdminMember | null {
  if (!member || !member.user || member.user.id === undefined || member.user.id === null) {
    return null;
  }
  const role: BotAdminMember['role'] = member.status === 'creator' ? 'creator' : 'administrator';
  const u = member.user;
  const fullName = [u.first_name, u.last_name].filter(Boolean).join(' ').trim();
  const displayName = fullName || (u.username ? `@${u.username}` : `User ${u.id}`);

  return {
    chatId,
    channelTitle: channelTitle || chatId,
    userId: String(u.id),
    username: typeof u.username === 'string' && u.username ? u.username : undefined,
    displayName,
    isBot: Boolean(u.is_bot),
    role,
    customTitle: typeof member.custom_title === 'string' && member.custom_title.trim() ? member.custom_title.trim() : undefined,
    canPostMessages: role === 'creator' ? true : member.can_post_messages !== false && Boolean(member.can_post_messages ?? true),
    canEditMessages: role === 'creator' ? true : Boolean(member.can_edit_messages),
    canDeleteMessages: role === 'creator' ? true : Boolean(member.can_delete_messages),
    canManageChat: role === 'creator' ? true : Boolean(member.can_manage_chat),
    canInviteUsers: role === 'creator' ? true : Boolean(member.can_invite_users),
    canPromoteMembers: role === 'creator' ? true : Boolean(member.can_promote_members),
  };
}

export function parseDirectSmsTargets(rawInput: string, selectedChatIds: string[]): string[] {
  const result: string[] = [];
  const seen = new Set<string>();

  const pushClean = (val: string) => {
    let clean = String(val || '').trim();
    if (!clean) return;
    // Extract username from https://t.me/username link
    const tmeMatch = clean.match(/^(?:https?:\/\/)?(?:www\.)?(?:t\.me|telegram\.me)\/([A-Za-z0-9_]{3,})(?:\/.*)?$/i);
    if (tmeMatch && tmeMatch[1]) {
      clean = `@${tmeMatch[1]}`;
    } else if (!clean.startsWith('@') && !/^-?\d+$/.test(clean) && /^[A-Za-z][A-Za-z0-9_]{2,}$/.test(clean)) {
      clean = `@${clean}`;
    }
    const key = clean.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      result.push(clean);
    }
  };

  for (const id of Array.isArray(selectedChatIds) ? selectedChatIds : []) {
    pushClean(id);
  }

  if (typeof rawInput === 'string' && rawInput.trim()) {
    const parts = rawInput.split(/[\s,;]+/).filter(Boolean);
    for (const part of parts) {
      pushClean(part);
    }
  }

  return result;
}
