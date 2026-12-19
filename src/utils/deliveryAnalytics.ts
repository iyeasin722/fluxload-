export interface DailyDeliveryInput {
  date: string; // YYYY-MM-DD
  label: string;
  completed: number;
  failed: number;
  totalBytes: number;
}

export interface SubscriberSnapshot {
  date: string; // YYYY-MM-DD
  timestamp: string;
  totalSubscribers: number;
  byChannel: Record<string, number>;
}

export interface DailyDeliveryTrendPoint extends DailyDeliveryInput {
  totalAttempts: number;
  successRatePercent: number | null;
  subscribers: number | null;
  subscriberDelta: number | null;
}

export interface SubscriberTrendSummary {
  latestSubscribers: number | null;
  netChange: number | null;
  growthPercent: number | null;
  snapshotCount: number;
  lastSyncedAt: string | null;
}

export function buildTelegramTrendSeries(
  dailyBuckets: DailyDeliveryInput[],
  subscriberSnapshots: SubscriberSnapshot[]
): {
  series: DailyDeliveryTrendPoint[];
  subscriberStats: SubscriberTrendSummary;
} {
  const sortedSnapshots = [...(subscriberSnapshots || [])]
    .filter((s) => s && typeof s.date === 'string' && typeof s.totalSubscribers === 'number' && !Number.isNaN(s.totalSubscribers))
    .sort((a, b) => a.date.localeCompare(b.date));

  const snapshotByDate = new Map<string, SubscriberSnapshot>();
  for (const snap of sortedSnapshots) {
    snapshotByDate.set(snap.date, snap);
  }

  let lastKnownSubscribers: number | null = null;
  let prevDaySubscribers: number | null = null;

  const firstBucketDate = dailyBuckets[0]?.date;
  if (firstBucketDate) {
    for (const snap of sortedSnapshots) {
      if (snap.date < firstBucketDate) {
        lastKnownSubscribers = snap.totalSubscribers;
      }
    }
  }

  const series: DailyDeliveryTrendPoint[] = dailyBuckets.map((bucket) => {
    const completed = Math.max(0, Number(bucket.completed) || 0);
    const failed = Math.max(0, Number(bucket.failed) || 0);
    const totalAttempts = completed + failed;
    const successRatePercent = totalAttempts > 0 ? Math.round((completed / totalAttempts) * 100) : null;

    const exactSnap = snapshotByDate.get(bucket.date);
    const subscribers = exactSnap ? exactSnap.totalSubscribers : lastKnownSubscribers;
    if (exactSnap) {
      lastKnownSubscribers = exactSnap.totalSubscribers;
    }

    const subscriberDelta =
      subscribers !== null && prevDaySubscribers !== null ? subscribers - prevDaySubscribers : null;
    if (subscribers !== null) {
      prevDaySubscribers = subscribers;
    }

    return {
      date: bucket.date,
      label: bucket.label,
      completed,
      failed,
      totalBytes: Math.max(0, Number(bucket.totalBytes) || 0),
      totalAttempts,
      successRatePercent,
      subscribers,
      subscriberDelta,
    };
  });

  const latestSnap = sortedSnapshots.length > 0 ? sortedSnapshots[sortedSnapshots.length - 1] : null;
  const subPointsInSeries = series.filter((p) => p.subscribers !== null).map((p) => p.subscribers as number);

  let netChange: number | null = null;
  let growthPercent: number | null = null;
  if (sortedSnapshots.length >= 2 && subPointsInSeries.length >= 2) {
    const first = subPointsInSeries[0];
    const last = subPointsInSeries[subPointsInSeries.length - 1];
    netChange = last - first;
    growthPercent = first > 0 ? Number((((last - first) / first) * 100).toFixed(1)) : null;
  } else if (sortedSnapshots.length === 1) {
    netChange = 0;
    growthPercent = 0;
  }

  return {
    series,
    subscriberStats: {
      latestSubscribers: latestSnap ? latestSnap.totalSubscribers : null,
      netChange,
      growthPercent,
      snapshotCount: sortedSnapshots.length,
      lastSyncedAt: latestSnap ? latestSnap.timestamp : null,
    },
  };
}

export interface UploadBandwidthPoint {
  date: string;
  label: string;
  successfulUploads: number;
  failedUploads: number;
  totalBytes: number;
  bandwidthMb: number;
  cumulativeBandwidthMb: number;
}

export interface UploadBandwidthSummary {
  totalSuccessfulUploads: number;
  totalBandwidthBytes: number;
  totalBandwidthMb: number;
  avgMbPerUpload: number;
  peakDayLabel: string | null;
  peakDayBandwidthMb: number;
  hasSuccessfulData: boolean;
}

export function formatStorageBandwidth(mb: number): string {
  const safe = Number.isFinite(mb) && mb > 0 ? mb : 0;
  if (safe >= 1024) {
    return `${(safe / 1024).toFixed(2)} GB`;
  }
  if (safe >= 10) {
    return `${safe.toFixed(1)} MB`;
  }
  if (safe > 0) {
    return `${safe.toFixed(2)} MB`;
  }
  return '0 MB';
}

export function buildUploadBandwidthSeries(
  dailyBuckets: Array<{
    date: string;
    label: string;
    completed: number;
    failed?: number;
    totalBytes: number;
  }>
): {
  points: UploadBandwidthPoint[];
  summary: UploadBandwidthSummary;
} {
  let cumulativeBytes = 0;
  let totalSuccessfulUploads = 0;
  let totalBandwidthBytes = 0;
  let peakDayLabel: string | null = null;
  let peakDayBandwidthMb = 0;

  const points: UploadBandwidthPoint[] = (dailyBuckets || []).map((bucket) => {
    const successfulUploads = Math.max(0, Math.round(Number(bucket.completed) || 0));
    const failedUploads = Math.max(0, Math.round(Number(bucket.failed) || 0));
    const totalBytes = Math.max(0, Number(bucket.totalBytes) || 0);
    const bandwidthMb = Number((totalBytes / (1024 * 1024)).toFixed(2));

    cumulativeBytes += totalBytes;
    totalSuccessfulUploads += successfulUploads;
    totalBandwidthBytes += totalBytes;

    if (bandwidthMb > peakDayBandwidthMb) {
      peakDayBandwidthMb = bandwidthMb;
      peakDayLabel = bucket.label;
    }

    return {
      date: bucket.date,
      label: bucket.label,
      successfulUploads,
      failedUploads,
      totalBytes,
      bandwidthMb,
      cumulativeBandwidthMb: Number((cumulativeBytes / (1024 * 1024)).toFixed(2)),
    };
  });

  const totalBandwidthMb = Number((totalBandwidthBytes / (1024 * 1024)).toFixed(2));
  const avgMbPerUpload =
    totalSuccessfulUploads > 0
      ? Number((totalBandwidthMb / totalSuccessfulUploads).toFixed(2))
      : 0;

  return {
    points,
    summary: {
      totalSuccessfulUploads,
      totalBandwidthBytes,
      totalBandwidthMb,
      avgMbPerUpload,
      peakDayLabel,
      peakDayBandwidthMb,
      hasSuccessfulData: totalSuccessfulUploads > 0 || totalBandwidthBytes > 0,
    },
  };
}

