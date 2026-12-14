import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeWebhookLogMetrics,
  filterWebhookLogs,
  formatTelegramPreviewText,
  summarizeIncomingTelegramUpdate,
  TelegramWebhookLogEntry,
} from './webhookLogs';

test('summarizeIncomingTelegramUpdate extracts command, sender, chat, and update_id', () => {
  const summary = summarizeIncomingTelegramUpdate({
    update_id: 90124,
    message: {
      message_id: 12,
      from: { id: 55, username: 'yeasin_dev', first_name: 'Yeasin' },
      chat: { id: 55, type: 'private' },
      text: '/post 360p https://example.com/video.mp4',
    },
  });

  assert.equal(summary.updateId, 90124);
  assert.equal(summary.chatId, '55');
  assert.equal(summary.senderLabel, '@yeasin_dev');
  assert.equal(summary.method, 'command./post');
  assert.equal(summary.messagePreview, '/post 360p https://example.com/video.mp4');
});

test('computeWebhookLogMetrics calculates incoming counts, outbound delivery rate, and latency', () => {
  const entries: TelegramWebhookLogEntry[] = [
    {
      id: '1',
      timestamp: '2026-12-13T08:50:00Z',
      direction: 'incoming',
      source: 'webhook',
      eventType: 'webhook_message',
      method: 'command./status',
      status: 'processed',
      messagePreview: '/status',
    },
    {
      id: '2',
      timestamp: '2026-12-13T08:50:01Z',
      direction: 'incoming',
      source: 'webhook',
      eventType: 'webhook_message',
      method: 'update.invalid',
      status: 'rejected',
      messagePreview: 'Unauthorized secret token',
      error: 'Invalid secret',
    },
    {
      id: '3',
      timestamp: '2026-12-13T08:50:02Z',
      direction: 'outbound',
      source: 'bot_api',
      eventType: 'media_upload',
      method: 'sendVideo',
      status: 'delivered',
      chatId: '@FluxLoad',
      messagePreview: 'Clip 360p',
      latencyMs: 300,
    },
    {
      id: '4',
      timestamp: '2026-12-13T08:50:03Z',
      direction: 'outbound',
      source: 'bot_api',
      eventType: 'broadcast_message',
      method: 'sendMessage',
      status: 'delivered',
      chatId: '@FluxLoad',
      messagePreview: 'Hello channel',
      latencyMs: 100,
    },
    {
      id: '5',
      timestamp: '2026-12-13T08:50:04Z',
      direction: 'outbound',
      source: 'bot_api',
      eventType: 'media_upload',
      method: 'sendVideo',
      status: 'failed',
      chatId: '@OtherChannel',
      messagePreview: 'Clip 360p',
      latencyMs: 200,
      error: 'Unauthorized',
    },
    {
      id: '6',
      timestamp: '2026-12-13T08:50:05Z',
      direction: 'outbound',
      source: 'bot_api',
      eventType: 'bot_api_call',
      method: 'setWebhook',
      status: 'delivered',
      messagePreview: 'Webhook registered',
      latencyMs: 200,
    },
  ];

  const metrics = computeWebhookLogMetrics(entries);
  assert.equal(metrics.totalEvents, 6);
  assert.equal(metrics.incomingCount, 2);
  assert.equal(metrics.incomingProcessedCount, 1);
  assert.equal(metrics.incomingRejectedCount, 1);
  assert.equal(metrics.outboundBroadcastCount, 3);
  assert.equal(metrics.outboundSuccessCount, 2);
  assert.equal(metrics.outboundFailedCount, 1);
  assert.equal(metrics.outboundSuccessRatePercent, 67);
  assert.equal(metrics.apiCallCount, 4);
  assert.equal(metrics.apiSuccessRatePercent, 75);
  assert.equal(metrics.avgLatencyMs, 200);
});

test('filterWebhookLogs filters by direction, status, and search term', () => {
  const entries: TelegramWebhookLogEntry[] = [
    {
      id: 'a',
      timestamp: '2026-12-13T08:50:00Z',
      direction: 'incoming',
      source: 'webhook',
      eventType: 'webhook_message',
      method: 'command./post',
      status: 'processed',
      chatId: '101',
      senderLabel: '@alice',
      messagePreview: '/post https://example.com/a',
    },
    {
      id: 'b',
      timestamp: '2026-12-13T08:51:00Z',
      direction: 'outbound',
      source: 'bot_api',
      eventType: 'media_upload',
      method: 'sendVideo',
      status: 'failed',
      chatId: '@FluxLoad',
      messagePreview: 'Upload MP4',
      error: 'Unauthorized',
    },
  ];

  assert.equal(filterWebhookLogs(entries, { direction: 'incoming' }).length, 1);
  assert.equal(filterWebhookLogs(entries, { status: 'failed' }).length, 1);
  assert.equal(filterWebhookLogs(entries, { search: '@fluxload' }).length, 1);
  assert.equal(filterWebhookLogs(entries, { search: 'unauthorized' }).length, 1);
  assert.equal(filterWebhookLogs(entries, { direction: 'incoming', status: 'failed' }).length, 0);
});

test('formatTelegramPreviewText strips HTML tags and decodes entities', () => {
  assert.equal(
    formatTelegramPreviewText('🚀 <b>Started</b> download (360P) &amp; bot auto-post <code>tgcmd_1</code>\nPublishing...'),
    '🚀 Started download (360P) & bot auto-post tgcmd_1 Publishing...'
  );
  assert.equal(
    formatTelegramPreviewText('A &lt;tag&gt; &quot;quoted&quot; &#39;ok&#39;', 20),
    'A <tag> "quoted" \'o…'
  );
});

