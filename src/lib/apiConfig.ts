/**
 * Global API and Server Configuration for FluxLoad.
 * Resolves the correct backend API endpoint whether running:
 * 1. Inside local dev / containerized host (same-origin with server.ts)
 * 2. On a Custom Domain (e.g. video.yourdomain.com via CNAME/Cloudflare)
 * 3. On a remote static deployment (Vercel, Netlify, Firebase Hosting, GitHub Pages)
 *    connecting to an external backend server (Render, Railway, VPS, etc.)
 */

import { buildDirectDownloadUrl, isMobileDevice } from "../utils/mobileDownload";

const BACKEND_STORAGE_KEY = "fluxload_custom_backend_url";

/**
 * Deprecated alias for backward compatibility with older components.
 */
export const DEFAULT_CLOUD_RUN_BACKEND = "";

/**
 * Returns user-specified custom backend URL from localStorage if any.
 */
export function getCustomBackendUrl(): string {
  if (typeof window === "undefined") return "";
  try {
    return localStorage.getItem(BACKEND_STORAGE_KEY) || "";
  } catch {
    return "";
  }
}

/**
 * Persists or clears user-specified backend URL in localStorage.
 */
export function setCustomBackendUrl(url: string): void {
  if (typeof window === "undefined") return;
  try {
    if (!url) {
      localStorage.removeItem(BACKEND_STORAGE_KEY);
    } else {
      const clean = url.trim().replace(/\/+$/, "");
      localStorage.setItem(BACKEND_STORAGE_KEY, clean);
    }
  } catch {}
}

/**
 * Detects if the frontend is hosted on a static edge provider (Vercel, Netlify, etc.)
 * where Node.js / yt-dlp backend does not execute locally.
 */
export function isStaticPlatformHost(): boolean {
  if (typeof window === "undefined") return false;
  const hostname = window.location.hostname.toLowerCase();
  return (
    hostname.includes("vercel.app") ||
    hostname.includes("netlify.app") ||
    hostname.includes("web.app") ||
    hostname.includes("firebaseapp.com") ||
    hostname.includes("github.io") ||
    hostname.includes("pages.dev")
  );
}

/**
 * Returns true if running on a static host (like Vercel) but NO backend URL
 * has been configured via VITE_API_BASE_URL or in Settings.
 */
export function isMissingBackendConfig(): boolean {
  if (!isStaticPlatformHost()) return false;
  const envUrl = ((import.meta as any).env?.VITE_API_BASE_URL as string | undefined)?.trim();
  const customUrl = getCustomBackendUrl().trim();
  return !envUrl && !customUrl;
}

/**
 * Returns the effective API base URL.
 * Priority order:
 * 1. User manual override stored in localStorage
 * 2. Build-time / Environment variable VITE_API_BASE_URL (set in Vercel Dashboard)
 * 3. Default to current window origin
 */
export function getApiBaseUrl(): string {
  if (typeof window === "undefined") return "";

  // 1. Explicit user override from settings
  const custom = getCustomBackendUrl();
  if (custom) return custom.replace(/\/+$/, "");

  // 2. Vite environment variable (set in Vercel project environment settings)
  const envUrl = ((import.meta as any).env?.VITE_API_BASE_URL as string | undefined)?.trim();
  if (envUrl) {
    return envUrl.replace(/\/+$/, "");
  }

  // 3. Current origin (works when served full-stack by server.ts or local dev)
  return window.location.origin;
}

/**
 * Normalizes relative path /api/... to the full URL pointing to the active backend.
 */
export function resolveApiUrl(path: string): string {
  if (!path) return "";
  if (path.startsWith("http://") || path.startsWith("https://")) {
    return path;
  }
  const base = getApiBaseUrl();
  const normalizedPath = path.startsWith("/") ? path : `/${path}`;
  if (!base || base === window.location.origin) {
    return normalizedPath;
  }
  return `${base}${normalizedPath}`;
}

/**
 * Universal fetch wrapper that automatically resolves /api/* routes to active backend.
 */
export function apiFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  if (typeof input === "string" && input.startsWith("/api/")) {
    return fetch(resolveApiUrl(input), init);
  }
  return fetch(input, init);
}

/**
 * Robust native browser download fallback.
 * Bypasses JavaScript Blob/RAM limits and Google Cloud session wrappers.
 * Works natively on Mobile Safari, Android Chrome, and Desktop download managers.
 */
export function triggerDirectBrowserDownload(url: string, suggestedFilename: string): void {
  if (typeof window === "undefined") return;

  const targetUrl = resolveApiUrl(url);
  // Deduplicate and cleanly set ?download=true&filename=... so Express never receives array params
  const directUrl = buildDirectDownloadUrl(targetUrl, suggestedFilename);
  const mobile = isMobileDevice(navigator.userAgent, navigator.maxTouchPoints || 0);

  // Invisible anchor click — avoid target="_blank" on mobile/WebViews where popups are blocked
  const a = document.createElement("a");
  a.href = directUrl;
  a.download = suggestedFilename;
  if (!mobile) {
    a.rel = "noopener noreferrer";
  }
  a.style.display = "none";
  document.body.appendChild(a);
  a.click();

  setTimeout(() => {
    if (document.body.contains(a)) {
      document.body.removeChild(a);
    }
  }, 10000);
}

/**
 * Live test backend reachability and latency.
 */
export async function checkBackendHealth(
  targetBaseUrl?: string
): Promise<{ ok: boolean; message: string; latencyMs: number }> {
  const base = (targetBaseUrl || getApiBaseUrl()).replace(/\/+$/, "");
  const url = `${base}/api/health`;
  const start = Date.now();
  try {
    const res = await fetch(url, { method: "GET", cache: "no-store" });
    const latency = Date.now() - start;
    if (res.ok) {
      return { ok: true, message: `সার্ভার সম্পূর্ণ সক্রিয় (${latency}ms)`, latencyMs: latency };
    }
    return { ok: false, message: `HTTP ${res.status}: ${res.statusText}`, latencyMs: latency };
  } catch (err: any) {
    return {
      ok: false,
      message: err?.message || "সার্ভারে পৌঁছানো যাচ্ছে না (CORS অথবা অফলাইন)",
      latencyMs: Date.now() - start,
    };
  }
}
