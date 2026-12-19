import test from 'node:test';
import assert from 'node:assert/strict';
import {
  extractUserFromTelegramUpdate,
  formatTelegramAdminRecord,
  mergeBotUsersList,
  parseDirectSmsTargets,
} from './botAdminAndUsers';

test('extractUserFromTelegramUpdate extracts sender and chat metadata while ignoring local probe id 0', () => {
  const probe = extractUserFromTelegramUpdate({
    update_id: 1,
    message: {
      chat: { id: 0, type: 'private', username: 'webhook_probe' },
      from: { id: 0, first_name: 'Probe', username: 'webhook_probe' },
      text: '/status',
    },
  });
  assert.equal(probe, null);

  const real = extractUserFromTelegramUpdate(
    {
      update_id: 42,
      message: {
        date: 1765980000,
        chat: { id: 512345678, type: 'private', username: 'rahim_bd', first_name: 'Rahim', last_name: 'Uddin' },
        from: { id: 512345678, first_name: 'Rahim', last_name: 'Uddin', username: 'rahim_bd' },
        text: '/start',
      },
    },
    'polling'
  );
  assert.ok(real);
  assert.equal(real.chatId, '512345678');
  assert.equal(real.username, 'rahim_bd');
  assert.equal(real.displayName, 'Rahim Uddin');
  assert.equal(real.chatType, 'private');
  assert.equal(real.lastMessageText, '/start');
  assert.equal(real.source, 'polling');
});

test('mergeBotUsersList deduplicates by chatId and accumulates message counts', () => {
  const merged = mergeBotUsersList(
    [
      {
        chatId: '1001',
        displayName: 'User One',
        chatType: 'private',
        lastSeenAt: '2026-12-17T01:00:00.000Z',
        messageCount: 2,
        source: 'webhook',
      },
    ],
    [
      {
        chatId: '1001',
        username: 'user_one',
        displayName: 'User One Updated',
        chatType: 'private',
        lastMessageText: '/status',
        lastSeenAt: '2026-12-17T02:00:00.000Z',
        messageCount: 1,
        source: 'polling',
      },
      {
        chatId: '2002',
        displayName: 'User Two',
        chatType: 'private',
        lastSeenAt: '2026-12-17T03:00:00.000Z',
        messageCount: 1,
        source: 'update_scan',
      },
    ]
  );

  assert.equal(merged.length, 2);
  assert.equal(merged[0].chatId, '2002');
  assert.equal(merged[1].chatId, '1001');
  assert.equal(merged[1].messageCount, 3);
  assert.equal(merged[1].username, 'user_one');
  assert.equal(merged[1].lastMessageText, '/status');
});

test('formatTelegramAdminRecord maps creator and administrator permissions properly', () => {
  const creator = formatTelegramAdminRecord('@FluxLoad', 'FluxLoad Official', {
    status: 'creator',
    user: { id: 9988, is_bot: false, first_name: 'Yeasin', username: 'yeasin_admin' },
  });
  assert.ok(creator);
  assert.equal(creator.role, 'creator');
  assert.equal(creator.canPostMessages, true);
  assert.equal(creator.canPromoteMembers, true);
  assert.equal(creator.isBot, false);

  const botAdmin = formatTelegramAdminRecord('@FluxLoad', 'FluxLoad Official', {
    status: 'administrator',
    can_post_messages: true,
    can_edit_messages: false,
    can_delete_messages: true,
    can_manage_chat: false,
    can_invite_users: true,
    can_promote_members: false,
    user: { id: 88874, is_bot: true, first_name: 'FluxBot', username: 'black_world722_bot' },
  });
  assert.ok(botAdmin);
  assert.equal(botAdmin.role, 'administrator');
  assert.equal(botAdmin.isBot, true);
  assert.equal(botAdmin.canPostMessages, true);
  assert.equal(botAdmin.canEditMessages, false);
});

test('parseDirectSmsTargets normalizes t.me links, numeric IDs, and usernames without duplicates', () => {
  const targets = parseDirectSmsTargets(
    '512345678, https://t.me/rahim_bd\nkarim_user -100998877 @Rahim_BD',
    ['512345678', '777888']
  );
  assert.deepEqual(targets, ['512345678', '777888', '@rahim_bd', '@karim_user', '-100998877']);
});
