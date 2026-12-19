import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildTelegramTrendSeries,
  buildUploadBandwidthSeries,
  formatStorageBandwidth,
  DailyDeliveryInput,
  SubscriberSnapshot,
} from './deliveryAnalytics';

test('buildTelegramTrendSeries computes daily successRatePercent and keeps subscribers null when unsynced', () => {
  const buckets: DailyDeliveryInput[] = [
    { date: '2026-12-15', label: 'Dec 15', completed: 3, failed: 1, totalBytes: 1024 },
    { date: '2026-12-16', label: 'Dec 16', completed: 0, failed: 2, totalBytes: 0 },
    { date: '2026-12-17', label: 'Dec 17', completed: 0, failed: 0, totalBytes: 0 },
  ];

  const { series, subscriberStats } = buildTelegramTrendSeries(buckets, []);

  assert.equal(series[0].totalAttempts, 4);
  assert.equal(series[0].successRatePercent, 75);
  assert.equal(series[0].subscribers, null);

  assert.equal(series[1].totalAttempts, 2);
  assert.equal(series[1].successRatePercent, 0);

  assert.equal(series[2].totalAttempts, 0);
  assert.equal(series[2].successRatePercent, null);

  assert.equal(subscriberStats.latestSubscribers, null);
  assert.equal(subscriberStats.netChange, null);
  assert.equal(subscriberStats.snapshotCount, 0);
});

test('buildTelegramTrendSeries maps subscriber snapshots, carries forward gaps, and calculates growth', () => {
  const buckets: DailyDeliveryInput[] = [
    { date: '2026-12-14', label: 'Dec 14', completed: 2, failed: 0, totalBytes: 500 },
    { date: '2026-12-15', label: 'Dec 15', completed: 1, failed: 1, totalBytes: 300 },
    { date: '2026-12-16', label: 'Dec 16', completed: 4, failed: 0, totalBytes: 900 },
  ];
  const snapshots: SubscriberSnapshot[] = [
    {
      date: '2026-12-13',
      timestamp: '2026-12-13T12:00:00Z',
      totalSubscribers: 1000,
      byChannel: { '@FluxLoad': 1000 },
    },
    {
      date: '2026-12-15',
      timestamp: '2026-12-15T12:00:00Z',
      totalSubscribers: 1050,
      byChannel: { '@FluxLoad': 1050 },
    },
    {
      date: '2026-12-16',
      timestamp: '2026-12-16T12:00:00Z',
      totalSubscribers: 1100,
      byChannel: { '@FluxLoad': 1100 },
    },
  ];

  const { series, subscriberStats } = buildTelegramTrendSeries(buckets, snapshots);

  assert.equal(series[0].subscribers, 1000);
  assert.equal(series[0].subscriberDelta, null);

  assert.equal(series[1].subscribers, 1050);
  assert.equal(series[1].subscriberDelta, 50);
  assert.equal(series[1].successRatePercent, 50);

  assert.equal(series[2].subscribers, 1100);
  assert.equal(series[2].subscriberDelta, 50);
  assert.equal(series[2].successRatePercent, 100);

  assert.equal(subscriberStats.latestSubscribers, 1100);
  assert.equal(subscriberStats.netChange, 100);
  assert.equal(subscriberStats.growthPercent, 10);
  assert.equal(subscriberStats.snapshotCount, 3);
});

test('buildUploadBandwidthSeries computes daily MB, cumulative MB, peak day, and average', () => {
  const mb = 1024 * 1024;
  const { points, summary } = buildUploadBandwidthSeries([
    { date: '2026-12-15', label: 'Dec 15', completed: 2, failed: 0, totalBytes: 12 * mb },
    { date: '2026-12-16', label: 'Dec 16', completed: 5, failed: 1, totalBytes: 38 * mb },
    { date: '2026-12-17', label: 'Dec 17', completed: 1, failed: 0, totalBytes: 6 * mb },
  ]);

  assert.equal(points.length, 3);
  assert.equal(points[0].bandwidthMb, 12);
  assert.equal(points[0].cumulativeBandwidthMb, 12);
  assert.equal(points[1].bandwidthMb, 38);
  assert.equal(points[1].cumulativeBandwidthMb, 50);
  assert.equal(points[2].cumulativeBandwidthMb, 56);

  assert.equal(summary.totalSuccessfulUploads, 8);
  assert.equal(summary.totalBandwidthMb, 56);
  assert.equal(summary.avgMbPerUpload, 7);
  assert.equal(summary.peakDayLabel, 'Dec 16');
  assert.equal(summary.peakDayBandwidthMb, 38);
  assert.equal(summary.hasSuccessfulData, true);
});

test('buildUploadBandwidthSeries handles empty/zero-success state honestly', () => {
  const { points, summary } = buildUploadBandwidthSeries([
    { date: '2026-12-17', label: 'Dec 17', completed: 0, failed: 24, totalBytes: 0 },
  ]);
  assert.equal(points[0].successfulUploads, 0);
  assert.equal(points[0].bandwidthMb, 0);
  assert.equal(summary.hasSuccessfulData, false);
  assert.equal(summary.avgMbPerUpload, 0);
  assert.equal(summary.peakDayLabel, null);

  assert.equal(formatStorageBandwidth(0), '0 MB');
  assert.equal(formatStorageBandwidth(4.25), '4.25 MB');
  assert.equal(formatStorageBandwidth(128.44), '128.4 MB');
  assert.equal(formatStorageBandwidth(2048), '2.00 GB');
});

