import test from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeChannelDistributionMode,
  pickNextRoundRobinChannel,
  resolveEffectiveTargetChannels,
} from './channelPostingMode';

test('normalizeChannelDistributionMode defaults to one_per_channel', () => {
  assert.equal(normalizeChannelDistributionMode(undefined), 'one_per_channel');
  assert.equal(normalizeChannelDistributionMode(''), 'one_per_channel');
  assert.equal(normalizeChannelDistributionMode('1to1'), 'one_per_channel');
  assert.equal(normalizeChannelDistributionMode('round_robin'), 'one_per_channel');
  assert.equal(normalizeChannelDistributionMode('all_channels'), 'all_channels');
  assert.equal(normalizeChannelDistributionMode('broadcast'), 'all_channels');
});

test('pickNextRoundRobinChannel cycles cleanly across enabled channels', () => {
  const channels = ['@Ch1', '@Ch2', '@Ch3'];
  const r1 = pickNextRoundRobinChannel(channels, -1);
  assert.deepEqual(r1, { targetChat: '@Ch1', nextIndex: 0 });
  const r2 = pickNextRoundRobinChannel(channels, r1!.nextIndex);
  assert.deepEqual(r2, { targetChat: '@Ch2', nextIndex: 1 });
  const r3 = pickNextRoundRobinChannel(channels, r2!.nextIndex);
  assert.deepEqual(r3, { targetChat: '@Ch3', nextIndex: 2 });
  const r4 = pickNextRoundRobinChannel(channels, r3!.nextIndex);
  assert.deepEqual(r4, { targetChat: '@Ch1', nextIndex: 0 });
});

test('resolveEffectiveTargetChannels sends 1 video to 1 channel in one_per_channel mode', () => {
  const channels = ['@FluxLoad', '@GlobalCommunityOfficial', '@Secret_Hub_BD'];
  const first = resolveEffectiveTargetChannels({
    mode: 'one_per_channel',
    enabledChannels: channels,
    lastRoundRobinIndex: -1,
  });
  assert.deepEqual(first.targets, ['@FluxLoad']);
  assert.equal(first.usedRoundRobin, true);
  assert.equal(first.nextRoundRobinIndex, 0);
  assert.equal(first.nextChannelAfterThis, '@GlobalCommunityOfficial');

  const second = resolveEffectiveTargetChannels({
    mode: 'one_per_channel',
    enabledChannels: channels,
    lastRoundRobinIndex: first.nextRoundRobinIndex,
  });
  assert.deepEqual(second.targets, ['@GlobalCommunityOfficial']);
  assert.equal(second.nextRoundRobinIndex, 1);
  assert.equal(second.nextChannelAfterThis, '@Secret_Hub_BD');
});

test('resolveEffectiveTargetChannels strictly honors explicit single-channel selection without injecting others', () => {
  const explicit = resolveEffectiveTargetChannels({
    mode: 'all_channels',
    enabledChannels: ['@FluxLoad', '@GlobalCommunityOfficial', '@Secret_Hub_BD'],
    explicitTargets: ['@Secret_Hub_BD'],
    lastRoundRobinIndex: 0,
  });
  assert.deepEqual(explicit.targets, ['@Secret_Hub_BD']);
  assert.equal(explicit.usedRoundRobin, false);
  assert.equal(explicit.nextRoundRobinIndex, 0);

  const broadcastAll = resolveEffectiveTargetChannels({
    mode: 'all_channels',
    enabledChannels: ['@FluxLoad', '@GlobalCommunityOfficial', '@Secret_Hub_BD'],
    lastRoundRobinIndex: 0,
  });
  assert.deepEqual(broadcastAll.targets, ['@FluxLoad', '@GlobalCommunityOfficial', '@Secret_Hub_BD']);
});
