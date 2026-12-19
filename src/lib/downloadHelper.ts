/**
 * Bulletproof media downloader for AI Studio Cloud Run, Custom Domains, and Remote Hosts.
 * Handles:
 * 1. Same-origin and cross-origin download URLs via resolveApiUrl()
 * 2. Automatic fallback to native browser direct download (<a download> / window.open) if fetch/Blob fails
 * 3. Prevention of duplicate in-flight downloads
 * 4. Interception and auto-recovery from Google Cloud Run cookie check redirects
 */

import { resolveApiUrl, triggerDirectBrowserDownload } from './apiConfig';
import { isMobileDevice, pickDownloadStrategy } from '../utils/mobileDownload';

export { triggerDirectBrowserDownload };

export interface DownloadProgressCallback {
  (progress: {
    loaded: number;
    total: number;
    percent: number;
    loadedFormatted: string;
    totalFormatted: string;
  }): void;
}

function formatBytes(bytes: number): string {
  if (bytes <= 0 || isNaN(bytes)) return '0 MB';
  const mb = bytes / (1024 * 1024);
  if (mb < 1000) return `${mb.toFixed(1)} MB`;
  return `${(mb / 1024).toFixed(2)} GB`;
}

// In-flight and recent download lock to guarantee 1 video = 1 save, never 2 times
const ongoingDownloads = new Set<string>();
const recentCompletedDownloads = new Map<string, number>();

export async function downloadFileWithBlob(
  url: string,
  suggestedFilename: string,
  onProgress?: DownloadProgressCallback,
  force: boolean = false
): Promise<void> {
  // Normalize keys to prevent duplicate saves across slightly different sanitizations or URLs
  const fileKey = suggestedFilename.toLowerCase().replace(/[^a-z0-9]/g, '');
  const urlKey = url.toLowerCase().split('?')[0].trim();
  const now = Date.now();

  if (!force) {
    if (ongoingDownloads.has(fileKey) || ongoingDownloads.has(urlKey)) {
      console.log(`[downloadFileWithBlob] Blocked duplicate in-flight save for: ${suggestedFilename}`);
      return;
    }
    const lastSavedFile = recentCompletedDownloads.get(fileKey) || 0;
    const lastSavedUrl = recentCompletedDownloads.get(urlKey) || 0;
    if (now - lastSavedFile < 20000 || now - lastSavedUrl < 20000) {
      console.log(`[downloadFileWithBlob] Blocked duplicate save within 20s for: ${suggestedFilename}`);
      return;
    }
  }

  ongoingDownloads.add(fileKey);
  ongoingDownloads.add(urlKey);
  recentCompletedDownloads.set(fileKey, now);
  recentCompletedDownloads.set(urlKey, now);

  const targetUrl = resolveApiUrl(url);
  const mobile =
    typeof navigator !== 'undefined' &&
    isMobileDevice(navigator.userAgent, navigator.maxTouchPoints || 0);

  // On mobile phones & in-app WebViews, stream directly via native OS download manager
  // to avoid JS RAM exhaustion and blocked async blob clicks.
  if (pickDownloadStrategy({ isMobile: mobile }) === 'direct') {
    try {
      triggerDirectBrowserDownload(targetUrl, suggestedFilename);
      if (onProgress) {
        onProgress({
          loaded: 1,
          total: 1,
          percent: 100,
          loadedFormatted: 'Sent to phone',
          totalFormatted: 'Direct',
        });
      }
      return;
    } finally {
      ongoingDownloads.delete(fileKey);
      ongoingDownloads.delete(urlKey);
    }
  }

  try {
    // Check if target is same-origin
    const isSameOrigin =
      typeof window !== 'undefined' &&
      (targetUrl.startsWith('/') || targetUrl.startsWith(window.location.origin));

    // Try fetch with appropriate credentials mode
    let response: Response;
    try {
      response = await fetch(targetUrl, {
        method: 'GET',
        credentials: isSameOrigin ? 'include' : 'same-origin',
        headers: {
          Accept: '*/*',
        },
      });
    } catch (networkErr: any) {
      console.warn('[downloadFileWithBlob] Initial fetch failed, trying fallback without credentials:', networkErr);
      // Fallback try without credentials for cross-origin / custom domains
      response = await fetch(targetUrl, {
        method: 'GET',
        headers: {
          Accept: '*/*',
        },
      });
    }

    if (!response.ok) {
      throw new Error(`Server returned HTTP ${response.status} ${response.statusText}`);
    }

    const contentType = response.headers.get('content-type') || '';
    if (contentType.includes('text/html')) {
      const htmlText = await response.text();
      if (htmlText.includes('cookie') || htmlText.includes('Cookie check') || htmlText.length < 15000) {
        throw new Error('Google Cloud session check intercepted this stream. Triggering direct browser download...');
      }
    }

    // Parse total size
    const contentLength = response.headers.get('content-length');
    const total = contentLength ? parseInt(contentLength, 10) : 0;

    // Stream chunks to show live progress and assemble blob
    let blob: Blob;

    if (response.body && window.ReadableStream && onProgress) {
      const reader = response.body.getReader();
      const chunks: Uint8Array[] = [];
      let receivedBytes = 0;

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          chunks.push(value);
          receivedBytes += value.length;
          if (onProgress) {
            const percent = total > 0 ? Math.min(100, Math.round((receivedBytes / total) * 100)) : 0;
            onProgress({
              loaded: receivedBytes,
              total: total || receivedBytes,
              percent,
              loadedFormatted: formatBytes(receivedBytes),
              totalFormatted: formatBytes(total || receivedBytes),
            });
          }
        }
      }

      blob = new Blob(chunks, { type: contentType || 'application/octet-stream' });
    } else {
      blob = await response.blob();
    }

    // Double check that blob is not the 10.1 KB HTML error
    if (blob.size < 15000 && contentType.includes('html')) {
      throw new Error('Downloaded file is an authentication check, not media.');
    }

    // Trigger browser download via object URL
    const blobUrl = window.URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.style.display = 'none';
    anchor.href = blobUrl;
    anchor.download = suggestedFilename;

    document.body.appendChild(anchor);
    anchor.click();

    setTimeout(() => {
      if (document.body.contains(anchor)) {
        document.body.removeChild(anchor);
      }
      window.URL.revokeObjectURL(blobUrl);
    }, 60000);
  } catch (err: any) {
    console.warn('[downloadFileWithBlob] In-memory blob download failed or was blocked. Initiating direct browser stream fallback:', err);
    // Automatic failover: direct native browser download!
    triggerDirectBrowserDownload(targetUrl, suggestedFilename);
  } finally {
    ongoingDownloads.delete(fileKey);
    ongoingDownloads.delete(urlKey);
  }
}
