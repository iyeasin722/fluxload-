export type ChannelDistributionMode = 'one_per_channel' | 'all_channels';

export function normalizeChannelDistributionMode(
  input?: string | null,
  fallback: ChannelDistributionMode = 'one_per_channel'
): ChannelDistributionMode {
  if (!input || typeof input !== 'string') return fallback;
  const cleaned = input.trim().toLowerCase();
  if (cleaned === 'all_channels' || cleaned === 'all' || cleaned === 'broadcast') {
    return 'all_channels';
  }
  if (
    cleaned === 'one_per_channel' ||
    cleaned === 'single' ||
    cleaned === 'round_robin' ||
    cleaned === '1to1'
  ) {
    return 'one_per_channel';
  }
  return fallback;
}

export function pickNextRoundRobinChannel(
  enabledChannels: string[],
  lastIndex = -1
): { targetChat: string; nextIndex: number } | null {
  const unique = Array.from(
    new Set(
      (enabledChannels || [])
        .map((c) => String(c || '').trim())
        .filter(Boolean)
    )
  );
  if (unique.length === 0) return null;
  const safeLast = Number.isInteger(lastIndex) ? lastIndex : -1;
  const nextIndex = ((safeLast + 1) % unique.length + unique.length) % unique.length;
  return {
    targetChat: unique[nextIndex],
    nextIndex,
  };
}

export function resolveEffectiveTargetChannels(params: {
  mode?: string | null;
  enabledChannels: string[];
  explicitTargets?: string[];
  lastRoundRobinIndex?: number;
  fallbackChannel?: string;
}): {
  targets: string[];
  mode: ChannelDistributionMode;
  usedRoundRobin: boolean;
  nextRoundRobinIndex: number;
  nextChannelAfterThis: string | null;
} {
  const mode = normalizeChannelDistributionMode(params.mode, 'one_per_channel');
  const enabledUnique = Array.from(
    new Set(
      (params.enabledChannels || [])
        .map((c) => String(c || '').trim())
        .filter(Boolean)
    )
  );
  const explicitUnique = Array.from(
    new Set(
      (params.explicitTargets || [])
        .map((c) => String(c || '').trim())
        .filter(Boolean)
    )
  );
  const fallback = String(params.fallbackChannel || '@FluxLoad').trim() || '@FluxLoad';
  const pool = enabledUnique.length > 0 ? enabledUnique : [fallback];
  const currentIdx = Number.isInteger(params.lastRoundRobinIndex)
    ? (params.lastRoundRobinIndex as number)
    : -1;

  // Explicit selection from user strictly sends ONLY to those selected channel(s)
  if (explicitUnique.length > 0) {
    const previewNext = pickNextRoundRobinChannel(pool, currentIdx);
    return {
      targets: explicitUnique,
      mode,
      usedRoundRobin: false,
      nextRoundRobinIndex: currentIdx,
      nextChannelAfterThis: previewNext?.targetChat || null,
    };
  }

  // 1 Channel -> 1 Video Post (round-robin across enabled channels)
  if (mode === 'one_per_channel') {
    const picked = pickNextRoundRobinChannel(pool, currentIdx);
    if (!picked) {
      return {
        targets: [fallback],
        mode,
        usedRoundRobin: false,
        nextRoundRobinIndex: -1,
        nextChannelAfterThis: fallback,
      };
    }
    const following = pickNextRoundRobinChannel(pool, picked.nextIndex);
    return {
      targets: [picked.targetChat],
      mode,
      usedRoundRobin: true,
      nextRoundRobinIndex: picked.nextIndex,
      nextChannelAfterThis: following?.targetChat || picked.targetChat,
    };
  }

  // Broadcast to all enabled channels simultaneously
  return {
    targets: pool,
    mode,
    usedRoundRobin: false,
    nextRoundRobinIndex: currentIdx,
    nextChannelAfterThis: null,
  };
}
