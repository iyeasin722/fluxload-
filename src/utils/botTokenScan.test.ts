import test from 'node:test';
import assert from 'node:assert/strict';
import { buildBotScanSummary, maskBotToken, parseBotTokenFormat } from './botTokenScan';

test('parseBotTokenFormat extracts clean token and botId from raw tokens and Bot API URLs', () => {
  const direct = parseBotTokenFormat('  123456789:AAH1234567890abcdefghijKLMNOpqrstu  ');
  assert.equal(direct.validFormat, true);
  assert.equal(direct.botId, '123456789');
  assert.equal(direct.maskedToken, '123456789:****rstu');

  const fromUrl = parseBotTokenFormat('https://api.telegram.org/bot987654321:XYZabcdefghijKLMNOpqrstuv1234/getMe');
  assert.equal(fromUrl.validFormat, true);
  assert.equal(fromUrl.botId, '987654321');
  assert.equal(fromUrl.cleanToken, '987654321:XYZabcdefghijKLMNOpqrstuv1234');

  const invalid = parseBotTokenFormat('not-a-valid-token');
  assert.equal(invalid.validFormat, false);
  assert.equal(invalid.botId, null);
  assert.ok(invalid.error);
});

test('maskBotToken hides secret segment cleanly', () => {
  assert.equal(maskBotToken('555111222:SECRETKEY9988'), '555111222:****9988');
  assert.equal(maskBotToken(''), 'Not set');
});

test('buildBotScanSummary aggregates channel permissions, subscribers, and webhook counts', () => {
  const summary = buildBotScanSummary({
    tokenValid: true,
    botId: '123456789',
    username: 'flux_test_bot',
    commandsCount: 6,
    webhookUrl: 'https://example.com/api/bot/webhook/receive',
    pendingUpdates: 2,
    channels: [
      {
        chatId: '@FluxLoad',
        channelTitle: 'FluxLoad Official',
        reachable: true,
        status: 'administrator',
        isAdministrator: true,
        canPostMessages: true,
        canEditMessages: true,
        canDeleteMessages: false,
        membersCount: 1400,
      },
      {
        chatId: '@SecondChannel',
        channelTitle: 'Second',
        reachable: true,
        status: 'left',
        isAdministrator: false,
        canPostMessages: false,
        canEditMessages: false,
        canDeleteMessages: false,
        membersCount: 350,
      },
    ],
  });

  assert.equal(summary.tokenValid, true);
  assert.equal(summary.totalChannels, 2);
  assert.equal(summary.reachableChannels, 2);
  assert.equal(summary.adminReadyChannels, 1);
  assert.equal(summary.postReadyChannels, 1);
  assert.equal(summary.totalKnownSubscribers, 1750);
  assert.equal(summary.commandsCount, 6);
  assert.equal(summary.webhookConfigured, true);
  assert.equal(summary.pendingUpdates, 2);
});
