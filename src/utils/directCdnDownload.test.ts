import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isDirectHostSafeForClient,
  pickDirectProgressiveFormat,
} from './directCdnDownload';

test('isDirectHostSafeForClient rejects IP-locked YouTube, HLS/DASH, and unsafe schemes', () => {
  assert.equal(isDirectHostSafeForClient('https://rr1---sn.googlevideo.com/videoplayback').safe, false);
  assert.equal(isDirectHostSafeForClient('https://cdn.example.com/live/master.m3u8').safe, false);
  assert.equal(isDirectHostSafeForClient('javascript:alert(1)').safe, false);
  assert.equal(isDirectHostSafeForClient('https://cdn.example.com/video/clip_360p.mp4').safe, true);
});

test('pickDirectProgressiveFormat picks best progressive MP4 under requested quality', () => {
  const res = pickDirectProgressiveFormat({
    type: 'video',
    quality: '480p',
    formats: [
      { url: 'https://cdn.example.com/v1080.mp4', ext: 'mp4', vcodec: 'avc1', acodec: 'none', height: 1080 },
      { url: 'https://cdn.example.com/v720_full.mp4', ext: 'mp4', vcodec: 'avc1', acodec: 'mp4a', height: 720, tbr: 1200 },
      { url: 'https://cdn.example.com/v360_full.mp4', ext: 'mp4', vcodec: 'avc1', acodec: 'mp4a', height: 360, tbr: 450, filesize: 5242880 },
      { url: 'https://cdn.example.com/stream.m3u8', ext: 'mp4', vcodec: 'avc1', acodec: 'mp4a', height: 480, protocol: 'm3u8_native' },
    ],
  });

  assert.equal(res.eligible, true);
  assert.equal(res.candidate?.directUrl, 'https://cdn.example.com/v360_full.mp4');
  assert.equal(res.candidate?.qualityLabel, '360p');
  assert.equal(res.candidate?.filesize, 5242880);
});

test('pickDirectProgressiveFormat falls back honestly when only IP-locked YouTube URLs exist', () => {
  const res = pickDirectProgressiveFormat({
    type: 'video',
    quality: '360p',
    formats: [
      { url: 'https://rr2.googlevideo.com/videoplayback?id=1', ext: 'mp4', vcodec: 'avc1', acodec: 'mp4a', height: 360 },
    ],
  });

  assert.equal(res.eligible, false);
  assert.equal(res.candidate, null);
});
