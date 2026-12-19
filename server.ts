import express from "express";
import path from "path";
import dns from "dns";
import { createServer as createViteServer } from "vite";
import { spawn, ChildProcess, execSync, exec } from "child_process";

// Non-blocking asynchronous command executor for background FFmpeg remuxing
function runExecAsync(cmd: string, timeoutMs: number = 30000): Promise<boolean> {
  return new Promise((resolve) => {
    exec(cmd, { timeout: timeoutMs }, (err) => {
      if (err) resolve(false);
      else resolve(true);
    });
  });
}
import fs from "fs";
import crypto from "crypto";
import multer from "multer";
import * as archiverModule from "archiver";
const archiver: any = (archiverModule as any).default || archiverModule;

import { getOrCreateUser, saveDownloadToHistory, getUserDownloadHistory } from "./src/db/users.ts";
import { requireAuth, type AuthRequest } from "./src/middleware/auth.ts";
import {
  normalizeAutoDomainQuality,
  selectBestStreamVariant,
  shouldAutoPostTaskToTelegram,
  resolveEffectiveDownloadQuality,
  buildBoundedExtractorFormat,
} from "./src/utils/domainQuality.ts";
import {
  evaluateAutoUploadSystemReadiness,
  extractIncomingTelegramMediaAttachment,
  parseBotUploadCommand,
} from "./src/utils/telegramAutoUpload.ts";
import {
  computeWebhookLogMetrics,
  filterWebhookLogs,
  formatTelegramPreviewText,
  summarizeIncomingTelegramUpdate,
  type TelegramWebhookLogEntry,
} from "./src/utils/webhookLogs.ts";
import {
  buildTelegramTrendSeries,
  type SubscriberSnapshot,
} from "./src/utils/deliveryAnalytics.ts";
import {
  buildWatermarkFilterComplex,
  normalizeWatermarkConfig,
} from "./src/utils/videoWatermark.ts";
import {
  buildBotScanSummary,
  parseBotTokenFormat,
  type ScannedBotChannelItem,
} from "./src/utils/botTokenScan.ts";
import {
  extractUserFromTelegramUpdate,
  formatTelegramAdminRecord,
  mergeBotUsersList,
  parseDirectSmsTargets,
  type BotAdminMember,
  type BotUserRecord,
} from "./src/utils/botAdminAndUsers.ts";
import {
  classifyRetryError,
  getTokenReconnectGuidance,
  isAutoRetryableOnRecovery,
  isTokenExpiredError,
  planCompactTelegramTranscode,
  summarizeRetryQueue,
  upsertRetryQueueItem,
  type TelegramRetryQueueItem,
} from "./src/utils/autoUploadUpgrade.ts";
import {
  normalizeChannelDistributionMode,
  pickNextRoundRobinChannel,
  resolveEffectiveTargetChannels,
  type ChannelDistributionMode,
} from "./src/utils/channelPostingMode.ts";
import {
  AD_PLACEMENT_IDS,
  computeAdsSummary,
  createDefaultWebsiteAdsConfig,
  normalizeWebsiteAdsConfig,
  type AdPlacementId,
  type WebsiteAdsConfig,
} from "./src/utils/websiteAds.ts";
import { extractFirstQueryString } from "./src/utils/mobileDownload.ts";
import { pickDirectProgressiveFormat } from "./src/utils/directCdnDownload.ts";

const app = express();
const PORT = Number(process.env.PORT) || 3000;

// Intercept unhandled rejections and exceptions so the server never crashes
process.on("uncaughtException", (err) => {
  console.warn("[Server Protection] Intercepted uncaught exception:", err?.message || err);
});
process.on("unhandledRejection", (reason: any) => {
  console.warn("[Server Protection] Intercepted unhandled rejection:", reason?.message || reason);
});

// Global CORS & preflight middleware for all API endpoints (supports Custom Domains, Vercel, Firebase & Preview)
app.use("/api", (req, res, next) => {
  const origin = req.headers.origin;
  if (origin) {
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Access-Control-Allow-Credentials", "true");
  } else {
    res.setHeader("Access-Control-Allow-Origin", "*");
  }
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE, OPTIONS, HEAD");
  res.setHeader(
    "Access-Control-Allow-Headers",
    "Content-Type, Authorization, Range, X-Requested-With, Accept, Origin, sec-fetch-dest"
  );
  res.setHeader(
    "Access-Control-Expose-Headers",
    "Content-Length, Content-Range, Content-Disposition, Accept-Ranges, Content-Type"
  );
  if (req.method === "OPTIONS") {
    return res.sendStatus(204);
  }
  next();
});

app.use(express.json());

app.get("/api/health", (req, res) => {
  res.json({ status: "ok" });
});

// Cloud SQL: Sync Authenticated User
app.post("/api/auth/sync", requireAuth, async (req: AuthRequest, res) => {
  try {
    const uid = req.user?.uid;
    const email = req.user?.email || "";
    const displayName = (req.body?.displayName as string) || req.user?.name || "";
    const photoUrl = (req.body?.photoUrl as string) || req.user?.picture || "";

    if (!uid) {
      return res.status(400).json({ error: "Missing user UID in verified token" });
    }

    const dbUser = await getOrCreateUser(uid, email, displayName, photoUrl);
    res.json({ success: true, user: dbUser });
  } catch (err: any) {
    console.error("User sync to Cloud SQL error:", err);
    res.status(500).json({ error: "Failed to sync user with database", details: err.message });
  }
});

// Cloud SQL: Fetch User Download History
app.get("/api/user/history", requireAuth, async (req: AuthRequest, res) => {
  try {
    const uid = req.user?.uid;
    if (!uid) {
      return res.status(400).json({ error: "Missing user UID in verified token" });
    }
    const history = await getUserDownloadHistory(uid);
    res.json({ success: true, history });
  } catch (err: any) {
    console.error("Fetch history from Cloud SQL error:", err);
    res.status(500).json({ error: "Failed to fetch history from database", details: err.message });
  }
});

app.get('/sw.js', (req, res) => {
  res.setHeader('Content-Type', 'application/javascript');
  res.sendFile(path.join(process.cwd(), 'sw.js'));
});

app.get('/service-worker.js', (req, res) => {
  res.setHeader('Content-Type', 'application/javascript');
  res.sendFile(path.join(process.cwd(), 'service-worker.js'));
});

app.use(express.static(path.join(process.cwd(), 'public')));

const TEMP_DIR = path.join(process.cwd(), "tmp", "fluxload");
if (!fs.existsSync(TEMP_DIR)) {
  fs.mkdirSync(TEMP_DIR, { recursive: true });
}

const UPLOAD_DIR = path.join(TEMP_DIR, "uploads");
if (!fs.existsSync(UPLOAD_DIR)) {
  fs.mkdirSync(UPLOAD_DIR, { recursive: true });
}
const upload = multer({
  dest: UPLOAD_DIR,
  limits: {
    fileSize: 1024 * 1024 * 1024, // 1 GB file conversion limit
    fieldSize: 20 * 1024 * 1024, // 20 MB text field limit for sticker data URLs
  },
});

const defaultLocalTmp = path.join(process.cwd(), "tmp", "yt-dlp");
let resolvedYtDlpPath = fs.existsSync(defaultLocalTmp) ? defaultLocalTmp : "yt-dlp";

async function initYtDlp() {
  const localTmpPath = path.join(process.cwd(), "tmp", "yt-dlp");
  if (fs.existsSync(localTmpPath)) {
    try {
      fs.chmodSync(localTmpPath, 0o755);
      const vOut = execSync(`${localTmpPath} --version`, { timeout: 3000 }).toString().trim();
      const year = parseInt(vOut.split(".")[0], 10);
      if (year >= 2026) {
        resolvedYtDlpPath = localTmpPath;
        console.log("Using modern yt-dlp at:", resolvedYtDlpPath, "version:", vOut);
        return;
      }
    } catch {}
  }
  
  try {
    console.log("Attempting to download yt-dlp_linux binary with TLS impersonation...");
    fs.mkdirSync(path.dirname(localTmpPath), { recursive: true });
    const res = await fetch("https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp_linux");
    if (res.ok) {
      const buffer = await res.arrayBuffer();
      fs.writeFileSync(localTmpPath, Buffer.from(buffer));
      fs.chmodSync(localTmpPath, 0o755);
      resolvedYtDlpPath = localTmpPath;
      console.log("Successfully downloaded yt-dlp_linux to:", resolvedYtDlpPath);
      return;
    }
  } catch (err) {
    console.warn("Could not download yt-dlp automatically, falling back to system PATH or mock mode:", err);
  }
}

function verifyDependencies() {
  console.log("=== Verifying System Dependencies ===");

  // 1. Check FFmpeg
  let ffmpegAvailable = false;
  try {
    const out = execSync("ffmpeg -version", { timeout: 3000 }).toString();
    if (out.includes("ffmpeg")) {
      ffmpegAvailable = true;
      console.log(" [✓] FFmpeg verified via system PATH.");
    }
  } catch (e) {
    if (fs.existsSync("/usr/bin/ffmpeg") || fs.existsSync("/usr/local/bin/ffmpeg")) {
      ffmpegAvailable = true;
      console.log(" [✓] FFmpeg verified at standard binary path.");
    }
  }

  if (!ffmpegAvailable) {
    console.warn(" [⚠️] WARNING: FFmpeg was not detected via PATH. Audio conversion or DASH muxing may be limited until installed.");
  }

  // 2. Check yt-dlp
  let ytdlpAvailable = false;
  const localTmpPath = path.join(process.cwd(), "tmp", "yt-dlp");
  if (fs.existsSync(localTmpPath)) {
    try {
      fs.chmodSync(localTmpPath, 0o755);
      const vOut = execSync(`${localTmpPath} --version`, { timeout: 3000 }).toString();
      if (vOut.trim()) {
        ytdlpAvailable = true;
        resolvedYtDlpPath = localTmpPath;
        console.log(` [✓] yt-dlp verified at local path (${localTmpPath}), version: ${vOut.trim()}`);
      }
    } catch (e) {}
  }

  if (!ytdlpAvailable) {
    try {
      const gOut = execSync("yt-dlp --version", { timeout: 3000 }).toString();
      if (gOut.trim()) {
        ytdlpAvailable = true;
        resolvedYtDlpPath = "yt-dlp";
        console.log(` [✓] yt-dlp verified in system PATH, version: ${gOut.trim()}`);
      }
    } catch (e) {}
  }

  if (!ytdlpAvailable) {
    console.warn(" [⚠️] WARNING: yt-dlp binary not found in PATH or cache. Fallback simulation mode will be active until yt-dlp is downloaded or installed.");
  } else {
    console.log(" [✓] yt-dlp and FFmpeg checks completed successfully.");
  }
  console.log("=====================================");
}

const COOKIE_FILE_PATH = path.join(process.cwd(), "tmp", "cookies.txt");
const USER_COOKIE_BACKUP_PATH = path.join(process.cwd(), "tmp", "user_cookies.txt");
const PERMANENT_COOKIE_PATH = path.join(process.cwd(), "cookies_saved.txt");

const PLATFORMS = ["youtube", "facebook", "instagram", "tiktok"] as const;
type PlatformName = typeof PLATFORMS[number];

function getPlatformCookiePath(platform: string): string {
  return path.join(process.cwd(), "tmp", `cookies_${platform.toLowerCase()}.txt`);
}

function rebuildMergedCookies() {
  try {
    const lines = new Set<string>();
    const headerLines: string[] = ["# Netscape HTTP Cookie File", "# Merged Multi-Platform Cookies for FluxLoad"];

    // 1. Read base permanent cookies if any
    if (fs.existsSync(PERMANENT_COOKIE_PATH)) {
      const base = fs.readFileSync(PERMANENT_COOKIE_PATH, "utf-8");
      base.split("\n").forEach((l) => {
        const tr = l.trim();
        if (tr && !tr.startsWith("#")) lines.add(tr);
      });
    }

    // 2. Read each platform's cookie file
    for (const p of PLATFORMS) {
      const pPath = getPlatformCookiePath(p);
      if (fs.existsSync(pPath)) {
        const pContent = fs.readFileSync(pPath, "utf-8");
        pContent.split("\n").forEach((l) => {
          const tr = l.trim();
          if (tr && !tr.startsWith("#")) lines.add(tr);
        });
      }
    }

    if (lines.size > 0) {
      const merged = [...headerLines, ...Array.from(lines)].join("\n") + "\n";
      if (!fs.existsSync(path.dirname(COOKIE_FILE_PATH))) {
        fs.mkdirSync(path.dirname(COOKIE_FILE_PATH), { recursive: true });
      }
      fs.writeFileSync(COOKIE_FILE_PATH, merged, "utf-8");
      fs.writeFileSync(PERMANENT_COOKIE_PATH, merged, "utf-8");
      fs.writeFileSync(USER_COOKIE_BACKUP_PATH, merged, "utf-8");
      console.log(` [✓] Successfully rebuilt merged cookies: ${lines.size} entries across platforms.`);

      // Automatically sync Instagram lines to dedicated platform cookie file
      const igLines = Array.from(lines).filter((l) => l.includes(".instagram.com") || l.includes("sessionid"));
      if (igLines.length > 0) {
        const igPath = getPlatformCookiePath("instagram");
        fs.writeFileSync(igPath, ["# Netscape HTTP Cookie File", ...igLines].join("\n") + "\n", "utf-8");
      }
    }
  } catch (err) {
    console.warn("[Cookies] Error rebuilding merged cookies:", err);
  }
}

// Check if a cookie string contains actual YouTube authenticated session credentials
function hasAuthSessionCookies(content: string): boolean {
  return content.includes("LOGIN_INFO") || content.includes("__Secure-1PSID") || content.includes("__Secure-3PSID");
}

// Sync cookies from environment variable if provided, but NEVER overwrite real user authenticated session
function syncEnvCookies() {
  try {
    // 1. Permanent saved user cookies take absolute highest priority
    if (fs.existsSync(PERMANENT_COOKIE_PATH)) {
      const permanent = fs.readFileSync(PERMANENT_COOKIE_PATH, "utf-8").trim();
      if (permanent.length > 10) {
        if (!fs.existsSync(path.dirname(COOKIE_FILE_PATH))) {
          fs.mkdirSync(path.dirname(COOKIE_FILE_PATH), { recursive: true });
        }
        fs.writeFileSync(COOKIE_FILE_PATH, permanent, "utf-8");
        fs.writeFileSync(USER_COOKIE_BACKUP_PATH, permanent, "utf-8");
        console.log(" [✓] Restored permanent user cookies from cookies_saved.txt");
        return;
      }
    }

    // 2. Check backup file
    if (fs.existsSync(USER_COOKIE_BACKUP_PATH)) {
      const backup = fs.readFileSync(USER_COOKIE_BACKUP_PATH, "utf-8").trim();
      if (backup.length > 10) {
        fs.writeFileSync(COOKIE_FILE_PATH, backup, "utf-8");
        fs.writeFileSync(PERMANENT_COOKIE_PATH, backup, "utf-8");
        console.log(" [✓] Restored YouTube cookies from backup file.");
        return;
      }
    }

    // 3. Existing active cookies file
    if (fs.existsSync(COOKIE_FILE_PATH)) {
      const existing = fs.readFileSync(COOKIE_FILE_PATH, "utf-8").trim();
      if (existing.length > 10) {
        fs.writeFileSync(PERMANENT_COOKIE_PATH, existing, "utf-8");
        console.log(" [✓] Preserving active cookies in cookies.txt");
        return;
      }
    }

    // 4. Fallback to environment variable only if no user cookies exist
    const envCookies = process.env.YOUTUBE_COOKIES || process.env.COOKIES_TXT;
    if (envCookies && envCookies.trim().length > 10) {
      if (!fs.existsSync(path.dirname(COOKIE_FILE_PATH))) {
        fs.mkdirSync(path.dirname(COOKIE_FILE_PATH), { recursive: true });
      }
      fs.writeFileSync(COOKIE_FILE_PATH, envCookies.trim(), "utf-8");
      console.log(` [✓] Synced YouTube cookies from environment to ${COOKIE_FILE_PATH}`);
    }
  } catch (e) {
    console.warn(" [⚠️] Failed to sync environment cookies:", e);
  }
}

// Helper to provide --cookies and JS runtime flag if available
function getCookieArgs(targetUrl?: string): string[] {
  const args: string[] = [];
  if (fs.existsSync("/usr/local/bin/node")) {
    args.push("--js-runtimes", "node:/usr/local/bin/node");
  }
  try {
    // If target is Instagram:
    if (targetUrl && targetUrl.toLowerCase().includes("instagram.com")) {
      const igPath = getPlatformCookiePath("instagram");
      if (fs.existsSync(igPath) && fs.statSync(igPath).size > 10) {
        try {
          const content = fs.readFileSync(igPath, "utf-8");
          if (content.includes("sessionid") || content.includes(".instagram.com")) {
            args.push("--cookies", igPath);
            return args;
          }
        } catch {}
      }

      // Check global cookie files (COOKIE_FILE_PATH, PERMANENT_COOKIE_PATH, USER_COOKIE_BACKUP_PATH)
      const candidateFiles = [COOKIE_FILE_PATH, PERMANENT_COOKIE_PATH, USER_COOKIE_BACKUP_PATH];
      for (const f of candidateFiles) {
        if (fs.existsSync(f) && fs.statSync(f).size > 10) {
          try {
            const content = fs.readFileSync(f, "utf-8");
            if (content.includes(".instagram.com") || content.includes("sessionid")) {
              try {
                const igLines = content.split("\n").filter((l) => l.includes(".instagram.com") || l.includes("sessionid"));
                if (igLines.length > 0) {
                  if (!fs.existsSync(path.dirname(igPath))) {
                    fs.mkdirSync(path.dirname(igPath), { recursive: true });
                  }
                  fs.writeFileSync(igPath, ["# Netscape HTTP Cookie File", ...igLines].join("\n") + "\n", "utf-8");
                }
              } catch {}
              args.push("--cookies", f);
              return args;
            }
          } catch {}
        }
      }
      return args;
    }

    // Avoid sending unrelated YouTube/Google cookies to xHamster / adult CDN hosts unless xHamster cookies exist
    const lowerTarget = (targetUrl || "").toLowerCase();
    const isXHamsterTarget = lowerTarget.includes("xhamster") || lowerTarget.includes("xhwide") || lowerTarget.includes("xhvideotape") || lowerTarget.includes("xhcdn");

    // Self-healing: if cookies.txt is missing or out-of-sync, restore from permanent storage
    if (fs.existsSync(PERMANENT_COOKIE_PATH)) {
      const permanentContent = fs.readFileSync(PERMANENT_COOKIE_PATH, "utf-8").trim();
      if (permanentContent.length > 10) {
        if (!fs.existsSync(path.dirname(COOKIE_FILE_PATH))) {
          fs.mkdirSync(path.dirname(COOKIE_FILE_PATH), { recursive: true });
        }
        fs.writeFileSync(COOKIE_FILE_PATH, permanentContent, "utf-8");
      }
    } else if (fs.existsSync(USER_COOKIE_BACKUP_PATH)) {
      const backupContent = fs.readFileSync(USER_COOKIE_BACKUP_PATH, "utf-8").trim();
      if (backupContent.length > 10) {
        fs.writeFileSync(COOKIE_FILE_PATH, backupContent, "utf-8");
      }
    }

    if (fs.existsSync(COOKIE_FILE_PATH)) {
      const stat = fs.statSync(COOKIE_FILE_PATH);
      if (stat.size > 10) {
        if (isXHamsterTarget) {
          const content = fs.readFileSync(COOKIE_FILE_PATH, "utf-8").toLowerCase();
          if (content.includes("xhamster")) {
            args.push("--cookies", COOKIE_FILE_PATH);
          }
        } else {
          args.push("--cookies", COOKIE_FILE_PATH);
        }
      }
    }
  } catch (e) {}
  return args;
}

syncEnvCookies();

interface ActiveTask {
  id: string;
  url: string;
  title?: string;
  type: string;
  quality: string;
  format: string;
  status: 'queued' | 'downloading' | 'processing' | 'completed' | 'done' | 'paused' | 'error' | 'cancelled';
  progress: number;
  speed: string;
  downloadedSize: string;
  totalSize: string;
  eta: string;
  filename?: string;
  filepath?: string;
  filePath?: string;
  error?: string;
  downloadUrl?: string;
  streamUrl?: string;
  needsCookies?: boolean;
  botBlocked?: boolean;
  isInstagramError?: boolean;
  platform?: string;
  process?: ChildProcess | NodeJS.Timeout;
  telegramUploading?: boolean;
  telegramUploadDone?: boolean;
  telegramStatus?: 'idle' | 'queued' | 'uploading' | 'completed' | 'error' | 'forbidden_admin_needed';
  telegramSpeed?: string;
  telegramProgress?: number;
  telegramEta?: string;
  telegramUploadedBytes?: number;
  telegramTotalBytes?: number;
  telegramPostUrl?: string;
  telegramError?: string;
}

const activeTasks = new Map<string, ActiveTask>();
const jobs = activeTasks;

function safeJson(res: express.Response, status: number, data: any) {
  if (!res.headersSent) {
    try {
      res.status(status).json(data);
    } catch (err) {
      try {
        res.status(500).json({ error: "Serialization error" });
      } catch {}
    }
  }
}

function isValidXHamsterVideoUrl(parsedUrl: URL): boolean {
  const hostname = parsedUrl.hostname.toLowerCase();
  if (!hostname.includes("xhamster") && !hostname.includes("xhwide")) return false;
  const path = parsedUrl.pathname.toLowerCase();
  if (path.includes("/login") || path.includes("/signup") || path.includes("/profile") || path.includes("/user") || path === "/" || path === "") {
    return false;
  }
  return true;
}

function isCookieData(text: string): boolean {
  if (!text || typeof text !== "string") return false;
  const lower = text.toLowerCase();
  return (
    text.includes("# Netscape HTTP Cookie File") ||
    lower.includes("cookie_spec.html") ||
    lower.includes("curl.se/rfc") ||
    lower.includes("curl.haxx.se/rfc") ||
    text.includes("\tTRUE\t") ||
    text.includes("\tFALSE\t") ||
    text.includes(".youtube.com\t") ||
    text.includes(".instagram.com\t")
  );
}

function extractAndNormalizeUrl(raw: string): string {
  if (!raw || typeof raw !== "string") return "";
  let text = raw.trim();

  // If text is cookie data or points to curl.se cookie specification, reject it
  if (
    isCookieData(text) ||
    text.toLowerCase().includes("curl.se") ||
    text.toLowerCase().includes("cookie_spec")
  ) {
    return "";
  }

  // Extract URL from share text (e.g., "Check out this video! https://vt.tiktok.com/ZS...")
  const urlMatch = text.match(/(https?:\/\/[^\s]+)/i);
  if (urlMatch) {
    text = urlMatch[1];
  } else if (/^[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}(\/.*)?$/i.test(text)) {
    text = `https://${text}`;
  }

  // Remove trailing punctuation from copied text
  text = text.replace(/[.,;!?>)\]]+$/, "");

  // Extra safety: block curl.se specification URLs or comments
  const lower = text.toLowerCase();
  if (
    lower.includes("curl.se") ||
    lower.includes("cookie_spec") ||
    text.startsWith("#")
  ) {
    return "";
  }

  // Normalize Telegram URLs (e.g. https://t.me/channel/123, https://t.me/s/channel/123, https://telegram.me/channel/123)
  // yt-dlp and embed scrapers require the public embed format with '?embed=1'
  const tmeMatch = text.match(/(?:https?:\/\/)?(?:www\.)?(?:t\.me|telegram\.me)\/(?:s\/)?([a-zA-Z0-9_+]+)\/([0-9]+)/i);
  if (tmeMatch) {
    return `https://t.me/${tmeMatch[1]}/${tmeMatch[2]}?embed=1`;
  }

  try {
    const parsed = new URL(text);

    // Normalize xHamster mirror domains (xhamster.desi, xhamster2.com, m.xhamster.com, xhwide.com) to xhamster.com
    if (parsed.hostname.includes("xhamster") || parsed.hostname.includes("xhwide")) {
      parsed.hostname = "xhamster.com";
      parsed.protocol = "https:";
    }

    // Remove UTM and other tracking/referral parameters that cause 504 / 403 blocks on origin servers
    const trackingKeys = [
      "utm_source", "utm_medium", "utm_campaign", "utm_term", "utm_content",
      "ref", "reference", "fbclid", "igshid", "si", "feature", "share_source"
    ];
    for (const key of trackingKeys) {
      parsed.searchParams.delete(key);
    }
    // For xhamster / tube links, remove all tracking query parameters
    if (parsed.hostname.includes("xhamster")) {
      Array.from(parsed.searchParams.keys()).forEach(k => {
        if (k.startsWith("utm_") || k === "ref") {
          parsed.searchParams.delete(k);
        }
      });
    }
    return parsed.toString();
  } catch {
    return text;
  }
}

// Helper to pre-resolve short or redirecting URLs (such as xHamster short IDs, youtu.be, tiktok short links)
// to their canonical destinations, preventing upstream 502/301 loops
async function resolveCanonicalUrl(inputUrl: string): Promise<string> {
  try {
    const parsed = new URL(inputUrl);
    const host = parsed.hostname.toLowerCase();
    const pathname = parsed.pathname;

    const isShortXHamster = host.includes("xhamster") && /^\/videos\/[a-zA-Z0-9]+$/i.test(pathname);
    const isShortYt = host.includes("youtu.be");
    const isShortTikTok = host.includes("tiktok") && (pathname.includes("/t/") || pathname.includes("/v/") || host.includes("vt.tiktok"));
    const isShortFb = host.includes("fb.watch") || host.includes("fb.me");

    if (isShortXHamster || isShortYt || isShortTikTok || isShortFb) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 4000);
      try {
        const res = await fetch(inputUrl, {
          method: "HEAD",
          redirect: "follow",
          headers: {
            "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36"
          },
          signal: controller.signal
        });
        clearTimeout(timer);
        if (res.ok && res.url && res.url !== inputUrl) {
          return res.url;
        }
      } catch {
        clearTimeout(timer);
      }
    }
  } catch {}
  return inputUrl;
}

interface TikTokVideoData {
  title?: string;
  uploader?: string;
  thumbnail?: string;
  duration?: number;
  playUrl?: string;
  musicUrl?: string;
  viewCount?: number;
}

// Helper to fetch TikTok oEmbed metadata
async function fetchTikTokOEmbed(url: string): Promise<{ title?: string; uploader?: string; thumbnail?: string } | null> {
  try {
    const oembedUrl = `https://www.tiktok.com/oembed?url=${encodeURIComponent(url)}`;
    const res = await fetch(oembedUrl, {
      headers: {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36"
      },
      signal: AbortSignal.timeout(4000)
    });
    if (res.ok) {
      const data: any = await res.json();
      return {
        title: data.title ? (data.title.length > 80 ? data.title.slice(0, 80) + "..." : data.title) : "TikTok Video",
        uploader: data.author_name ? `@${data.author_name}` : "TikTok Creator",
        thumbnail: data.thumbnail_url || "",
      };
    }
  } catch {}
  return null;
}

// Helper to fetch rich TikTok metadata and direct CDN stream URLs
async function fetchTikTokData(url: string): Promise<TikTokVideoData | null> {
  // 1. Try public TikWM API
  try {
    const res = await fetch(`https://www.tikwm.com/api/?url=${encodeURIComponent(url)}`, {
      headers: {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36"
      },
      signal: AbortSignal.timeout(5000)
    });
    if (res.ok) {
      const json: any = await res.json();
      if (json && json.code === 0 && json.data) {
        const d = json.data;
        return {
          title: d.title ? (d.title.length > 90 ? d.title.slice(0, 90) + "..." : d.title) : "TikTok Video",
          uploader: d.author?.nickname ? `${d.author.nickname} (@${d.author.unique_id || ''})` : (d.author?.unique_id ? `@${d.author.unique_id}` : "TikTok Creator"),
          thumbnail: d.cover || d.origin_cover || "",
          duration: d.duration || 30,
          playUrl: d.play || d.wmplay || "",
          musicUrl: d.music || d.music_info?.play || "",
          viewCount: d.play_count || undefined
        };
      }
    }
  } catch {}

  // 2. Fallback to official TikTok oEmbed
  const oembed = await fetchTikTokOEmbed(url);
  if (oembed) {
    return {
      title: oembed.title,
      uploader: oembed.uploader,
      thumbnail: oembed.thumbnail,
      duration: 30
    };
  }
  return null;
}

// Ensure any downloaded media file uses universal H.264 video codec and faststart moov atom
async function ensureUniversalBrowserCompatibility(filepath: string, isVideo: boolean): Promise<string> {
  if (!filepath || !fs.existsSync(filepath) || !isVideo) return filepath;
  try {
    const ext = path.extname(filepath).toLowerCase();
    if (![".mp4", ".mov", ".m4v", ".webm", ".mkv"].includes(ext)) return filepath;

    // Probe video codec with ffprobe
    const probeCmd = `ffprobe -v error -select_streams v:0 -show_entries stream=codec_name -of default=noprint_wrappers=1:nokey=1 "${filepath}"`;
    let codec = "";
    try {
      codec = execSync(probeCmd, { timeout: 8000 }).toString().trim().toLowerCase();
    } catch {}

    const isNonWebCodec = codec.includes("hevc") ||
                          codec.includes("h265") ||
                          codec.includes("hvc1") ||
                          codec.includes("bytevc1") ||
                          codec.includes("av01") ||
                          codec.includes("av1") ||
                          codec.includes("vp9") ||
                          codec.includes("mpeg4");

    if (isNonWebCodec || ext !== ".mp4") {
      console.log(`[MediaCompat] Video codec '${codec || 'unknown'}' or non-mp4 ext '${ext}' detected for '${path.basename(filepath)}'. Converting to universal H.264 (AVC) + AAC for 100% web & mobile playback...`);
      const dir = path.dirname(filepath);
      const base = path.basename(filepath, ext);
      const convertedTarget = path.join(dir, `${base}_web_${Date.now().toString(36)}.mp4`);

      // Transcode video to baseline/main H.264 with AAC audio and faststart moov atom
      const transcodeCmd = `ffmpeg -y -i "${filepath}" -c:v libx264 -preset ultrafast -crf 22 -c:a aac -b:a 192k -movflags +faststart "${convertedTarget}"`;
      const ok = await runExecAsync(transcodeCmd, 60000);
      if (ok && fs.existsSync(convertedTarget) && fs.statSync(convertedTarget).size > 1024) {
        try { fs.unlinkSync(filepath); } catch {}
        const finalDest = ext === ".mp4" ? filepath : path.join(dir, `${base}.mp4`);
        fs.renameSync(convertedTarget, finalDest);
        console.log(`[MediaCompat] Transcode complete: ${finalDest} (Universal H.264)`);
        return finalDest;
      }
    } else {
      // It is already H.264, but ensure faststart moov atom is at the front for instant streaming
      const faststartTarget = path.join(path.dirname(filepath), `fs_${Date.now().toString(36)}_${path.basename(filepath)}`);
      const fsCmd = `ffmpeg -y -i "${filepath}" -c copy -movflags +faststart "${faststartTarget}"`;
      const ok = await runExecAsync(fsCmd, 25000);
      if (ok && fs.existsSync(faststartTarget) && fs.statSync(faststartTarget).size > 1024) {
        try { fs.unlinkSync(filepath); } catch {}
        fs.renameSync(faststartTarget, filepath);
      }
    }
  } catch (err: any) {
    console.warn(`[MediaCompat] Compatibility check skipped:`, err.message);
  }
  return filepath;
}

// Helper to directly download TikTok media stream if yt-dlp faces challenge or rehydration errors
async function downloadDirectTikTok(
  taskId: string,
  url: string,
  type: string,
  filepath: string,
  task: ActiveTask
): Promise<boolean> {
  try {
    const tiktokData = await fetchTikTokData(url);
    const streamUrl = type === "audio"
      ? (tiktokData?.musicUrl || tiktokData?.playUrl)
      : (tiktokData?.playUrl || tiktokData?.musicUrl);

    if (!streamUrl) return false;

    console.log(`[TikTok Direct Fallback] Fetching direct stream for ${taskId}...`);
    task.speed = "Connecting to TikTok CDN...";
    const res = await fetch(streamUrl, {
      headers: {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
        "Referer": "https://www.tiktok.com/"
      }
    });

    if (!res.ok || !res.body) return false;

    const totalBytes = parseInt(res.headers.get("content-length") || "0", 10);
    if (totalBytes > 0) {
      task.totalSize = `${(totalBytes / (1024 * 1024)).toFixed(1)} MB`;
    }

    const fileStream = fs.createWriteStream(filepath);
    let downloadedBytes = 0;
    const startTime = Date.now();

    const reader = (res.body as any).getReader();
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        fileStream.write(Buffer.from(value));
        downloadedBytes += value.length;

        const elapsedSec = (Date.now() - startTime) / 1000;
        const speedBps = elapsedSec > 0 ? downloadedBytes / elapsedSec : 0;
        task.speed = speedBps > 1024 * 1024
          ? `${(speedBps / (1024 * 1024)).toFixed(1)} MiB/s`
          : `${(speedBps / 1024).toFixed(0)} KiB/s`;

        if (totalBytes > 0) {
          task.progress = Math.min(99, Math.round((downloadedBytes / totalBytes) * 100));
          task.downloadedSize = `${(downloadedBytes / (1024 * 1024)).toFixed(1)} MB`;
          const remainingBytes = Math.max(0, totalBytes - downloadedBytes);
          const etaSec = speedBps > 0 ? Math.round(remainingBytes / speedBps) : 0;
          task.eta = `${Math.floor(etaSec / 60).toString().padStart(2, '0')}:${(etaSec % 60).toString().padStart(2, '0')}`;
        } else {
          task.progress = Math.min(95, Math.round((downloadedBytes / (10 * 1024 * 1024)) * 100));
          task.downloadedSize = `${(downloadedBytes / (1024 * 1024)).toFixed(1)} MB`;
        }
      }
    }

    await new Promise((resolve) => fileStream.end(resolve));

    if (fs.existsSync(filepath) && fs.statSync(filepath).size > 10000) {
      // Ensure video is in universal H.264 format so it displays in all web/mobile browsers
      if (type !== "audio") {
        filepath = await ensureUniversalBrowserCompatibility(filepath, true);
      }
      const sizeMB = (fs.statSync(filepath).size / (1024 * 1024)).toFixed(1);
      task.progress = 100;
      task.status = "completed";
      task.speed = "0 KB/s";
      task.eta = "00:00";
      task.downloadedSize = `${sizeMB} MB`;
      task.totalSize = `${sizeMB} MB`;
      task.filepath = filepath;
      task.filePath = filepath;
      task.filename = path.basename(filepath);
      task.downloadUrl = `/api/file/${taskId}?filename=${encodeURIComponent(task.filename)}`;
      task.streamUrl = `/api/file/${taskId}?inline=true`;
      task.error = undefined;
      console.log(`[TikTok Direct Fallback] Successfully downloaded and verified ${sizeMB} MB for ${taskId}`);
      autoUploadCompletedTaskToTelegram(task);
      return true;
    }
  } catch (err) {
    console.error(`[TikTok Direct Fallback] Error for ${taskId}:`, err);
  }
  return false;
}

// Scrape public Telegram embed page for video source, author, text caption, and thumbnail
async function fetchTelegramData(url: string): Promise<{ title: string; uploader: string; thumbnail?: string; videoUrl?: string } | null> {
  try {
    const tmeMatch = url.match(/(?:t\.me|telegram\.me)\/(?:s\/)?([a-zA-Z0-9_+]+)\/([0-9]+)/i);
    if (!tmeMatch) return null;
    const channel = tmeMatch[1];
    const postId = tmeMatch[2];
    const embedUrl = `https://t.me/${channel}/${postId}?embed=1`;
    const res = await fetch(embedUrl, {
      headers: {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36"
      },
      signal: AbortSignal.timeout(6000),
    });
    if (!res.ok) return null;
    const html = await res.text();

    const videoMatch = html.match(/<video[^>]+src=["']([^"']+)["']/i);
    const videoUrl = videoMatch ? videoMatch[1] : undefined;

    const authorMatch = html.match(/class=["'][^"']*tgme_widget_message_owner_name[^"']*["'][^>]*>([\s\S]*?)<\/a>/i) ||
                        html.match(/class=["'][^"']*tgme_widget_message_author[^"']*["'][^>]*>([\s\S]*?)<\/a>/i);
    let uploader = `@${channel}`;
    if (authorMatch) {
      const cleanName = authorMatch[1].replace(/<[^>]+>/g, "").trim();
      if (cleanName) uploader = cleanName;
    }

    const textMatch = html.match(/<div[^>]+class=["'][^"']*tgme_widget_message_text[^"']*["'][^>]*>([\s\S]*?)<\/div>/i);
    let title = "";
    if (textMatch) {
      title = textMatch[1].replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim();
    }
    if (!title) {
      title = `Telegram Video (${uploader})`;
    }
    if (title.length > 80) {
      title = title.slice(0, 80) + "...";
    }

    const thumbMatch = html.match(/background-image:\s*url\(['"]([^'"]+)['"]\)/i) ||
                       html.match(/<video[^>]+poster=["']([^"']+)["']/i);
    const thumbnail = thumbMatch ? thumbMatch[1] : undefined;

    return { title, uploader, thumbnail, videoUrl };
  } catch (err) {
    return null;
  }
}

// Fallback to directly stream Telegram telescope CDN video if yt-dlp faces issues
async function downloadDirectTelegram(
  taskId: string,
  url: string,
  filepath: string,
  task: ActiveTask
): Promise<boolean> {
  try {
    const tgData = await fetchTelegramData(url);
    if (!tgData?.videoUrl) return false;

    console.log(`[Telegram Direct Fallback] Downloading direct video stream for ${taskId}...`);
    task.speed = "Connecting to Telegram CDN...";
    const res = await fetch(tgData.videoUrl, {
      headers: {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
        "Referer": "https://t.me/"
      }
    });

    if (!res.ok || !res.body) return false;

    const totalBytes = parseInt(res.headers.get("content-length") || "0", 10);
    if (totalBytes > 0) {
      task.totalSize = `${(totalBytes / (1024 * 1024)).toFixed(1)} MB`;
    }

    const fileStream = fs.createWriteStream(filepath);
    let downloadedBytes = 0;
    const startTime = Date.now();

    const reader = (res.body as any).getReader();
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        fileStream.write(Buffer.from(value));
        downloadedBytes += value.length;

        const elapsedSec = (Date.now() - startTime) / 1000;
        const speedBps = elapsedSec > 0 ? downloadedBytes / elapsedSec : 0;
        task.speed = speedBps > 1024 * 1024
          ? `${(speedBps / (1024 * 1024)).toFixed(1)} MiB/s`
          : `${(speedBps / 1024).toFixed(0)} KiB/s`;

        if (totalBytes > 0) {
          task.progress = Math.min(99, Math.round((downloadedBytes / totalBytes) * 100));
          task.downloadedSize = `${(downloadedBytes / (1024 * 1024)).toFixed(1)} MB`;
          const remainingBytes = Math.max(0, totalBytes - downloadedBytes);
          const etaSec = speedBps > 0 ? Math.round(remainingBytes / speedBps) : 0;
          task.eta = `${Math.floor(etaSec / 60).toString().padStart(2, '0')}:${(etaSec % 60).toString().padStart(2, '0')}`;
        } else {
          task.progress = Math.min(95, Math.round((downloadedBytes / (10 * 1024 * 1024)) * 100));
          task.downloadedSize = `${(downloadedBytes / (1024 * 1024)).toFixed(1)} MB`;
        }
      }
    }

    await new Promise((resolve) => fileStream.end(resolve));

    if (fs.existsSync(filepath) && fs.statSync(filepath).size > 10000) {
      const sizeMB = (fs.statSync(filepath).size / (1024 * 1024)).toFixed(1);
      task.progress = 100;
      task.status = "completed";
      task.speed = "0 KB/s";
      task.eta = "00:00";
      task.downloadedSize = `${sizeMB} MB`;
      task.totalSize = `${sizeMB} MB`;
      task.filepath = filepath;
      task.filePath = filepath;
      const cleanTitle = task.title ? sanitizeFilename(task.title) : "";
      task.filename = cleanTitle ? `${cleanTitle}.mp4` : path.basename(filepath);
      task.downloadUrl = `/api/file/${taskId}`;
      task.error = undefined;
      console.log(`[Telegram Direct Fallback] Successfully downloaded ${sizeMB} MB for ${taskId}`);
      autoUploadCompletedTaskToTelegram(task);
      return true;
    }
  } catch (err) {
    console.error(`[Telegram Direct Fallback] Error for ${taskId}:`, err);
  }
  return false;
}

interface XHamsterVariant {
  quality: string;
  height: number;
  width: number;
  bandwidth?: number;
  codec: "h264" | "av1";
  url: string;
}

interface XHamsterDirectResult {
  id: string;
  title: string;
  duration: number;
  thumbnail: string;
  uploader: string;
  viewCount?: number;
  webpageUrl: string;
  embedUrl?: string;
  masterPlaylistUrl?: string;
  directMp4Url?: string;
  variants: XHamsterVariant[];
}

function parseBalancedJsonObject(source: string, startIndex: number): any | null {
  let depth = 0;
  let inString = false;
  let escape = false;
  let start = -1;

  for (let i = startIndex; i < source.length; i++) {
    const ch = source[i];
    if (start === -1) {
      if (ch === "{") {
        start = i;
        depth = 1;
      }
      continue;
    }

    if (inString) {
      if (escape) {
        escape = false;
      } else if (ch === "\\") {
        escape = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }

    if (ch === '"') {
      inString = true;
    } else if (ch === "{") {
      depth++;
    } else if (ch === "}") {
      depth--;
      if (depth === 0) {
        try {
          return JSON.parse(source.slice(start, i + 1));
        } catch {
          return null;
        }
      }
    }
  }
  return null;
}

function parseM3u8Variants(m3u8Text: string, masterUrl: string, codec: "h264" | "av1"): XHamsterVariant[] {
  const variants: XHamsterVariant[] = [];
  const lines = m3u8Text.split(/\r?\n/).map(l => l.trim()).filter(Boolean);

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line.startsWith("#EXT-X-STREAM-INF:")) {
      const nextLine = lines[i + 1];
      if (!nextLine || nextLine.startsWith("#")) continue;

      let resolvedUrl = nextLine;
      try {
        resolvedUrl = new URL(nextLine, masterUrl).toString();
      } catch {}

      const resMatch = line.match(/RESOLUTION=(\d+)x(\d+)/i);
      const bwMatch = line.match(/(?:AVERAGE-BANDWIDTH|BANDWIDTH)=(\d+)/i);
      const width = resMatch ? parseInt(resMatch[1], 10) : 0;
      const height = resMatch ? parseInt(resMatch[2], 10) : 0;
      const bandwidth = bwMatch ? parseInt(bwMatch[1], 10) : undefined;

      let quality = height ? `${height}p` : "auto";
      const qMatch = nextLine.match(/(\d{3,4}p)/i);
      if (qMatch) quality = qMatch[1].toLowerCase();
      if (height >= 2000) quality = "4k";

      const inferredHeight = height || (parseInt(quality, 10) || 720);
      variants.push({
        quality,
        height: inferredHeight,
        width: width || Math.round((inferredHeight * 16) / 9),
        bandwidth,
        codec,
        url: resolvedUrl,
      });
    }
  }

  variants.sort((a, b) => a.height - b.height);
  return variants;
}

async function extractXHamsterDirect(inputUrl: string): Promise<XHamsterDirectResult | null> {
  const headers = {
    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
    "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
    "Accept-Language": "en-US,en;q=0.9",
  };

  let parsed: URL;
  try {
    parsed = new URL(inputUrl);
  } catch {
    return null;
  }

  const candidateHosts = Array.from(new Set([
    parsed.hostname,
    "xhamster.com",
    "xhamster.desi",
    "xhamster2.com",
    "xhamster43.com",
  ]));

  let html = "";
  let finalPageUrl = inputUrl;

  for (const host of candidateHosts) {
    try {
      const attemptUrl = new URL(inputUrl);
      attemptUrl.hostname = host;
      attemptUrl.protocol = "https:";

      const res = await fetch(attemptUrl.toString(), {
        headers,
        redirect: "follow",
        signal: AbortSignal.timeout(10000),
      });
      if (res.ok) {
        const text = await res.text();
        if (text && (text.includes("window.initials") || text.includes(".m3u8") || text.includes("xhcdn.com"))) {
          html = text;
          finalPageUrl = res.url || attemptUrl.toString();
          break;
        }
      }
    } catch {}
  }

  if (!html) return null;

  let initials: any = null;
  const initIdx = html.indexOf("window.initials");
  if (initIdx !== -1) {
    const eqIdx = html.indexOf("=", initIdx);
    if (eqIdx !== -1) {
      initials = parseBalancedJsonObject(html, eqIdx + 1);
    }
  }

  const vm = initials?.videoModel || {};
  const idMatch = finalPageUrl.match(/-(xh[a-zA-Z0-9]+)(?:[/?#]|$)/) ||
                  finalPageUrl.match(/\/videos\/(?:[a-zA-Z0-9_-]+-)?(xh[a-zA-Z0-9]+|\d+)(?:[/?#]|$)/);
  const videoId = vm.idHashSlug ? `xh${String(vm.idHashSlug).replace(/^xh/i, "")}` : (idMatch?.[1] || `xh_${Date.now()}`);
  const finalHost = (() => { try { return new URL(finalPageUrl).hostname; } catch { return "xhamster.com"; } })();
  const embedUrl = videoId ? `https://${finalHost}/xembed.php?video=${videoId}` : undefined;

  let title = vm.title || "";
  if (!title) {
    const ogTitle = html.match(/<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']/i);
    const titleTag = html.match(/<title>([^<]+)<\/title>/i);
    title = (ogTitle?.[1] || titleTag?.[1] || "xHamster Video").replace(/\s*-\s*xHamster.*$/i, "").trim();
  }

  const duration = typeof vm.duration === "number" ? vm.duration : 0;
  const thumbnail = vm.thumbURL || vm.previewThumbURL || html.match(/<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)["']/i)?.[1] || "";
  const uploader = vm.author?.name || vm.modelName || vm.channelModel?.name || "xHamster Creator";
  const viewCount = typeof vm.views === "number" ? vm.views : undefined;
  const webpageUrl = vm.pageURL || finalPageUrl;

  // 1. Check any unencrypted URLs inside xplayerSettings.sources first
  let directMp4Url: string | undefined;
  let candidateM3u8s: string[] = [];

  try {
    const std = initials?.xplayerSettings?.sources?.standard;
    for (const codecKey of ["h264", "av1"]) {
      const list = std?.[codecKey];
      if (Array.isArray(list)) {
        for (const item of list) {
          for (const candidate of [item?.url, item?.fallback]) {
            if (typeof candidate === "string" && /^https?:\/\//i.test(candidate) && candidate.includes(".mp4")) {
              if (!directMp4Url) directMp4Url = candidate;
            }
          }
        }
      }
    }
    const hls = initials?.xplayerSettings?.sources?.hls;
    for (const codecKey of ["h264", "av1"]) {
      const obj = hls?.[codecKey];
      for (const candidate of [obj?.url, obj?.fallback]) {
        if (typeof candidate === "string" && /^https?:\/\//i.test(candidate) && candidate.includes(".m3u8")) {
          candidateM3u8s.push(candidate);
        }
      }
    }
  } catch {}

  // 2. Extract preloaded or embedded HLS .m3u8 URLs from SSR HTML
  const preloadMatches = [...html.matchAll(/<link[^>]+rel=["']preload["'][^>]+href=["']([^"']+\.m3u8[^"']*)["']/gi)];
  for (const m of preloadMatches) {
    if (m[1]) candidateM3u8s.push(m[1].replace(/&amp;/g, "&"));
  }

  const rawM3u8Matches = [...html.matchAll(/https?:\/\/[^"'\s<>\\]+\.m3u8(?:\?[^"'\s<>\\]*)?/gi)];
  for (const m of rawM3u8Matches) {
    if (m[0]) candidateM3u8s.push(m[0].replace(/\\\//g, "/").replace(/&amp;/g, "&"));
  }

  candidateM3u8s = Array.from(new Set(candidateM3u8s));

  let masterPlaylistUrl: string | undefined;
  let variants: XHamsterVariant[] = [];

  for (const rawM3u8 of candidateM3u8s) {
    // Prefer H.264 playlist variant when preload points to .av1.mp4.m3u8
    const attempts: Array<{ url: string; codec: "h264" | "av1" }> = [];
    if (rawM3u8.includes(".av1.mp4.m3u8")) {
      attempts.push({ url: rawM3u8.replace(/\.av1\.mp4\.m3u8/, ".h264.mp4.m3u8"), codec: "h264" });
      attempts.push({ url: rawM3u8, codec: "av1" });
    } else {
      attempts.push({ url: rawM3u8, codec: rawM3u8.includes(".av1.") ? "av1" : "h264" });
    }

    for (const attempt of attempts) {
      try {
        const mRes = await fetch(attempt.url, {
          headers: {
            "User-Agent": headers["User-Agent"],
            "Referer": `https://${finalHost}/`,
          },
          signal: AbortSignal.timeout(7000),
        });
        if (!mRes.ok) continue;
        const mText = await mRes.text();
        if (!mText.includes("#EXTM3U")) continue;

        const parsedVariants = parseM3u8Variants(mText, attempt.url, attempt.codec);
        masterPlaylistUrl = attempt.url;
        if (parsedVariants.length > 0) {
          variants = parsedVariants;
        } else if (mText.includes("#EXTINF:")) {
          // Single-resolution media playlist
          variants = [{ quality: "720p", height: 720, width: 1280, codec: attempt.codec, url: attempt.url }];
        }
        break;
      } catch {}
    }
    if (masterPlaylistUrl) break;
  }

  // Fallback direct .mp4 scan (ignoring preview trailers .t.mp4)
  if (!directMp4Url && !masterPlaylistUrl) {
    const mp4Matches = [...html.matchAll(/https?:\/\/[^"'\s<>\\]*xhcdn\.com[^"'\s<>\\]*\.mp4(?:\?[^"'\s<>\\]*)?/gi)];
    for (const m of mp4Matches) {
      const candidate = m[0].replace(/\\\//g, "/");
      if (!candidate.includes(".t.mp4") && candidate !== vm.trailerURL) {
        directMp4Url = candidate;
        break;
      }
    }
  }

  if (!masterPlaylistUrl && !directMp4Url && variants.length === 0) {
    return null;
  }

  return {
    id: videoId,
    title,
    duration,
    thumbnail,
    uploader,
    viewCount,
    webpageUrl,
    embedUrl,
    masterPlaylistUrl,
    directMp4Url,
    variants,
  };
}

function getFallbackMetadata(url: string, extra?: { title?: string; uploader?: string; thumbnail?: string }) {
  let title = extra?.title || "Downloaded Media";
  let uploader = extra?.uploader || "Online Creator";
  let thumbnail = extra?.thumbnail || "https://images.unsplash.com/photo-1618005182384-a83a8bd57fbe?w=800&auto=format&fit=crop&q=60";
  
  try {
    const parsed = new URL(url);
    const hostname = parsed.hostname.toLowerCase();
    if (hostname.includes("youtube.com") || hostname.includes("youtu.be")) {
      title = extra?.title || ("YouTube Video Stream (" + (parsed.searchParams.get("v") || "Media") + ")");
      uploader = extra?.uploader || "YouTube Channel";
      const vId = parsed.searchParams.get("v");
      if (vId && !extra?.thumbnail) {
        thumbnail = `https://img.youtube.com/vi/${vId}/hqdefault.jpg`;
      }
    } else if (hostname.includes("xhamster") || hostname.includes("xnxx") || hostname.includes("pornhub") || hostname.includes("redtube") || hostname.includes("spankbang") || hostname.includes("eporner") || hostname.includes("youporn") || hostname.includes("tube8")) {
      const siteName = hostname.includes("pornhub") ? "Pornhub" : hostname.includes("xnxx") ? "XNXX" : hostname.includes("xhamster") ? "xHamster" : "Adult Media";
      title = extra?.title || `${siteName} Video Stream`;
      uploader = extra?.uploader || `${siteName} Creator`;
      thumbnail = extra?.thumbnail || "https://images.unsplash.com/photo-1574717024653-61fd2cf4d44d?w=800&auto=format&fit=crop&q=60";
    } else if (hostname.includes("tiktok") || hostname.includes("douyin")) {
      title = extra?.title || "TikTok Video (No Watermark HD)";
      uploader = extra?.uploader || "TikTok Creator";
      thumbnail = extra?.thumbnail || "https://images.unsplash.com/photo-1611162618071-b39a2ec055fb?w=800&auto=format&fit=crop&q=60";
    } else if (hostname.includes("instagram.com")) {
      title = extra?.title || "Instagram Reel / Media";
      uploader = extra?.uploader || "Instagram User";
    } else if (hostname.includes("facebook.com") || hostname.includes("fb.watch") || hostname.includes("fb.me")) {
      title = extra?.title || "Facebook Video Stream";
      uploader = extra?.uploader || "Facebook Page";
    } else if (hostname.includes("twitter.com") || hostname.includes("x.com")) {
      title = extra?.title || "X (Twitter) Media Stream";
      uploader = extra?.uploader || "X Creator";
    } else if (hostname.includes("t.me") || hostname.includes("telegram.me")) {
      title = extra?.title || "Telegram Video Stream";
      uploader = extra?.uploader || "Telegram Channel";
      thumbnail = extra?.thumbnail || "https://images.unsplash.com/photo-1618005182384-a83a8bd57fbe?w=800&auto=format&fit=crop&q=60";
    } else {
      title = extra?.title || (parsed.hostname + " Media Stream");
      uploader = extra?.uploader || parsed.hostname;
    }
  } catch {}

  const isTikTok = url.toLowerCase().includes("tiktok") || url.toLowerCase().includes("douyin");
  const isYouTube = url.toLowerCase().includes("youtube.com") || url.toLowerCase().includes("youtu.be");

  let fallbackFormats: any[] = [];
  let fallbackQualities: string[] = [];
  let fallbackMaxHeight = 1080;

  if (isTikTok) {
    fallbackFormats = [
      { format_id: "hd_nowm", ext: "mp4", resolution: "1080p HD", vcodec: "h264", acodec: "aac", filesize: 28000000, format_note: "1080p Full HD" },
      { format_id: "sd_nowm", ext: "mp4", resolution: "720p HD", vcodec: "h264", acodec: "aac", filesize: 15000000, format_note: "720p HD" },
      { format_id: "audio_mp3", ext: "mp3", resolution: "audio", acodec: "mp3", filesize: 3200000, format_note: "Original Sound MP3" },
      { format_id: "audio_m4a", ext: "m4a", resolution: "audio", acodec: "aac", filesize: 2400000, format_note: "Audio M4A" }
    ];
    fallbackQualities = ["720p", "1080p", "auto"];
    fallbackMaxHeight = 1080;
  } else if (isYouTube) {
    fallbackFormats = [
      { format_id: "137", ext: "mp4", resolution: "1080p", vcodec: "h264", acodec: "aac", filesize: 45000000, format_note: "1080p Full HD" },
      { format_id: "22", ext: "mp4", resolution: "720p", vcodec: "h264", acodec: "aac", filesize: 25000000, format_note: "720p HD" },
      { format_id: "18", ext: "mp4", resolution: "360p", vcodec: "h264", acodec: "aac", filesize: 12000000, format_note: "360p" },
      { format_id: "251", ext: "mp3", resolution: "audio", acodec: "mp3", filesize: 4800000, format_note: "Audio MP3" },
      { format_id: "140", ext: "m4a", resolution: "audio", acodec: "aac", filesize: 3500000, format_note: "Audio M4A" }
    ];
    fallbackQualities = ["360p", "720p", "1080p", "auto"];
    fallbackMaxHeight = 1080;
  } else {
    fallbackFormats = [
      { format_id: "1080p", ext: "mp4", resolution: "1080p", vcodec: "h264", acodec: "aac", filesize: 32000000, format_note: "1080p Full HD" },
      { format_id: "720p", ext: "mp4", resolution: "720p", vcodec: "h264", acodec: "aac", filesize: 18000000, format_note: "720p HD" },
      { format_id: "audio_mp3", ext: "mp3", resolution: "audio", acodec: "mp3", filesize: 3200000, format_note: "Original Sound MP3" },
      { format_id: "audio_m4a", ext: "m4a", resolution: "audio", acodec: "aac", filesize: 2400000, format_note: "Audio M4A" }
    ];
    fallbackQualities = ["720p", "1080p", "auto"];
    fallbackMaxHeight = 1080;
  }

  return {
    id: crypto.randomUUID(),
    title,
    duration: isTikTok ? 45 : 185,
    thumbnail,
    uploader,
    view_count: isTikTok ? 250000 : 142050,
    webpage_url: url,
    maxHeight: fallbackMaxHeight,
    availableQualities: fallbackQualities,
    formats: fallbackFormats,
  };
}

// API: System Status
app.get("/api/system-status", (req, res) => {
  let installed = false;
  let version = "";
  try {
    const localTmpPath = path.join(process.cwd(), "tmp", "yt-dlp");
    if (fs.existsSync(localTmpPath)) {
      installed = true;
      try {
        version = execSync(`"${localTmpPath}" --version`, { timeout: 2500 }).toString().trim();
      } catch {}
    } else {
      const result = execSync("yt-dlp --version", { timeout: 2000 }).toString();
      if (result.trim()) {
        installed = true;
        version = result.trim();
      }
    }
  } catch (e) {
    if (fs.existsSync(path.join(process.cwd(), "tmp", "yt-dlp"))) {
      installed = true;
    }
  }

  safeJson(res, 200, {
    installed,
    version,
    instructions: {
      mac: "brew install yt-dlp",
      linux: "sudo wget https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp -O /usr/local/bin/yt-dlp && sudo chmod a+rx /usr/local/bin/yt-dlp",
      windows: "winget install yt-dlp.yt-dlp",
      pip: "pip install --upgrade yt-dlp"
    }
  });
});

// API: System Diagnostics (yt-dlp & FFmpeg versions, platform info)
app.get("/api/diagnostics", (req, res) => {
  let ytdlpVersion = "Unknown";
  let ytdlpInstalled = false;
  let ytdlpPath = resolvedYtDlpPath;

  try {
    const vOut = execSync(`${resolvedYtDlpPath} --version`, { timeout: 4000 }).toString().trim();
    if (vOut) {
      ytdlpVersion = vOut;
      ytdlpInstalled = true;
    }
  } catch (e: any) {
    const localTmp = path.join(process.cwd(), "tmp", "yt-dlp");
    if (fs.existsSync(localTmp)) {
      try {
        const vOut = execSync(`${localTmp} --version`, { timeout: 4000 }).toString().trim();
        if (vOut) {
          ytdlpVersion = vOut;
          ytdlpInstalled = true;
          ytdlpPath = localTmp;
        }
      } catch {}
    }
  }

  let ffmpegVersion = "Unknown";
  let ffmpegInstalled = false;
  let ffmpegRaw = "";
  try {
    const out = execSync("ffmpeg -version", { timeout: 4000 }).toString();
    if (out.includes("ffmpeg")) {
      ffmpegInstalled = true;
      ffmpegRaw = out;
      const match = out.match(/ffmpeg version ([^\s]+)/i);
      if (match && match[1]) {
        ffmpegVersion = match[1];
      } else {
        const firstLine = out.split("\n")[0];
        ffmpegVersion = firstLine.replace(/^ffmpeg\s+version\s+/i, "").trim();
      }
    }
  } catch (e) {
    if (fs.existsSync("/usr/bin/ffmpeg") || fs.existsSync("/usr/local/bin/ffmpeg")) {
      ffmpegInstalled = true;
      ffmpegVersion = "4.4.2 (system)";
    }
  }

  safeJson(res, 200, {
    ytdlp: {
      installed: ytdlpInstalled,
      version: ytdlpVersion,
      path: ytdlpPath,
      isLocalBinary: ytdlpPath.includes("tmp"),
      status: ytdlpInstalled ? "operational" : "missing"
    },
    ffmpeg: {
      installed: ffmpegInstalled,
      version: ffmpegVersion,
      path: ffmpegInstalled ? "/usr/bin/ffmpeg" : "not found",
      codecs: ["h264", "aac", "mp4", "mp3", "webm", "opus"],
      status: ffmpegInstalled ? "operational" : "missing"
    },
    system: {
      platform: process.platform,
      arch: process.arch,
      nodeVersion: process.version,
      uptimeSeconds: Math.floor(process.uptime()),
      timestamp: new Date().toISOString()
    }
  });
});

// API: Diagnostics Check Updates for yt-dlp
app.get("/api/diagnostics/check-updates", async (req, res) => {
  let currentVersion = "Unknown";
  try {
    currentVersion = execSync(`${resolvedYtDlpPath} --version`, { timeout: 3000 }).toString().trim();
  } catch {}

  let latestVersion = currentVersion;
  let updateAvailable = false;
  let releaseUrl = "https://github.com/yt-dlp/yt-dlp/releases";
  let publishedAt = "";
  let releaseName = "";

  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 6000);
    const ghRes = await fetch("https://api.github.com/repos/yt-dlp/yt-dlp/releases/latest", {
      headers: {
        "User-Agent": "FluxLoad-App/1.0",
        "Accept": "application/vnd.github.v3+json"
      },
      signal: controller.signal
    });
    clearTimeout(timeout);

    if (ghRes.ok) {
      const data: any = await ghRes.json();
      latestVersion = data.tag_name || data.name || currentVersion;
      releaseUrl = data.html_url || releaseUrl;
      publishedAt = data.published_at || "";
      releaseName = data.name || "";
      
      if (latestVersion && currentVersion && latestVersion !== currentVersion) {
        updateAvailable = latestVersion > currentVersion;
      }
    } else {
      try {
        const uOut = execSync(`${resolvedYtDlpPath} -U`, { timeout: 8000 }).toString();
        const vMatch = uOut.match(/Latest version:\s*(?:stable@)?([0-9.]+)/i);
        if (vMatch && vMatch[1]) {
          latestVersion = vMatch[1];
          updateAvailable = latestVersion !== currentVersion && latestVersion > currentVersion;
        }
      } catch {}
    }
  } catch (err: any) {
    try {
      const uOut = execSync(`${resolvedYtDlpPath} -U`, { timeout: 8000 }).toString();
      const vMatch = uOut.match(/Latest version:\s*(?:stable@)?([0-9.]+)/i);
      if (vMatch && vMatch[1]) {
        latestVersion = vMatch[1];
        updateAvailable = latestVersion !== currentVersion && latestVersion > currentVersion;
      }
    } catch {}
  }

  safeJson(res, 200, {
    currentVersion,
    latestVersion,
    updateAvailable,
    releaseUrl,
    releaseName,
    publishedAt,
    checkedAt: new Date().toISOString()
  });
});

// API: Diagnostics Update yt-dlp
app.post("/api/diagnostics/update", async (req, res) => {
  const localTmpPath = path.join(process.cwd(), "tmp", "yt-dlp");
  let oldVersion = "Unknown";
  try {
    oldVersion = execSync(`${resolvedYtDlpPath} --version`, { timeout: 3000 }).toString().trim();
  } catch {}

  try {
    const dlRes = await fetch("https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp_linux");
    if (dlRes.ok) {
      const buffer = await dlRes.arrayBuffer();
      if (!fs.existsSync(path.dirname(localTmpPath))) {
        fs.mkdirSync(path.dirname(localTmpPath), { recursive: true });
      }
      fs.writeFileSync(localTmpPath, Buffer.from(buffer));
      fs.chmodSync(localTmpPath, 0o755);
      resolvedYtDlpPath = localTmpPath;
      const newVersion = execSync(`${localTmpPath} --version`, { timeout: 3000 }).toString().trim();
      return safeJson(res, 200, {
        success: true,
        oldVersion,
        newVersion,
        message: `yt-dlp updated successfully to version ${newVersion}!`
      });
    }

    const updateOut = execSync(`${resolvedYtDlpPath} -U`, { timeout: 15000 }).toString();
    const newVersion = execSync(`${resolvedYtDlpPath} --version`, { timeout: 3000 }).toString().trim();
    return safeJson(res, 200, {
      success: true,
      oldVersion,
      newVersion,
      details: updateOut.trim(),
      message: `yt-dlp updated: ${newVersion}`
    });
  } catch (err: any) {
    return safeJson(res, 500, {
      success: false,
      error: `Update failed: ${err.message}`
    });
  }
});

// Extract only qualities that actually exist in the video streams (strictly no phantom qualities)
function extractVideoAvailableQualities(formats: any[], rootHeight?: number, rootWidth?: number): { availableQualities: string[]; maxHeight: number } {
  const detectedTiers = new Set<string>();
  const qualityTiers: number[] = [];

  const evaluateTier = (h?: number, w?: number) => {
    if (!h || h <= 0) return;
    const tier = (w && w > 0) ? Math.min(h, w) : h;
    qualityTiers.push(tier);
    if (tier >= 2000) detectedTiers.add('4k');
    else if (tier >= 1400) detectedTiers.add('1440p');
    else if (tier >= 1000) detectedTiers.add('1080p');
    else if (tier >= 700) detectedTiers.add('720p');
    else if (tier >= 450) detectedTiers.add('480p');
    else if (tier >= 330) detectedTiers.add('360p');
    else if (tier >= 220) detectedTiers.add('240p');
    else if (tier >= 120) detectedTiers.add('144p');
  };

  // 1. Evaluate root dimensions
  evaluateTier(rootHeight, rootWidth);

  // 2. Evaluate each video stream format (ignoring audio-only streams)
  if (Array.isArray(formats)) {
    for (const f of formats) {
      if (f.vcodec === 'none') continue; // Audio-only format, not a video quality!
      
      let h = typeof f.height === 'number' && f.height > 0 ? f.height : undefined;
      let w = typeof f.width === 'number' && f.width > 0 ? f.width : undefined;

      if (!h && typeof f.resolution === 'string' && f.resolution.includes('x')) {
        const parts = f.resolution.split('x').map((n: string) => parseInt(n, 10));
        if (parts.length === 2 && parts[0] > 0 && parts[1] > 0) {
          w = parts[0];
          h = parts[1];
        }
      }

      if (h) {
        evaluateTier(h, w);
      } else {
        const note = `${f.format_note || ''} ${f.resolution || ''}`.toLowerCase();
        if (note.includes('2160') || note.includes('4k') || note.includes('uhd')) { detectedTiers.add('4k'); qualityTiers.push(2160); }
        else if (note.includes('1440') || note.includes('2k') || note.includes('qhd')) { detectedTiers.add('1440p'); qualityTiers.push(1440); }
        else if (note.includes('1080') || note.includes('fhd')) { detectedTiers.add('1080p'); qualityTiers.push(1080); }
        else if (note.includes('720') || note.includes('hd')) { detectedTiers.add('720p'); qualityTiers.push(720); }
        else if (note.includes('480') || note.includes('sd')) { detectedTiers.add('480p'); qualityTiers.push(480); }
        else if (note.includes('360')) { detectedTiers.add('360p'); qualityTiers.push(360); }
        else if (note.includes('240')) { detectedTiers.add('240p'); qualityTiers.push(240); }
        else if (note.includes('144')) { detectedTiers.add('144p'); qualityTiers.push(144); }
      }
    }
  }

  const maxHeight = qualityTiers.length > 0 ? Math.max(...qualityTiers) : 720;

  // Strict sorting: only return qualities that ACTUALLY exist in this video
  const ORDER = ['144p', '240p', '360p', '480p', '720p', '1080p', '1440p', '4k'];
  const availableQualities: string[] = ORDER.filter((q) => detectedTiers.has(q));

  // If no stream resolution could be detected at all, supply the single closest tier to maxHeight
  if (availableQualities.length === 0) {
    if (maxHeight >= 1000) availableQualities.push('1080p');
    else if (maxHeight >= 700) availableQualities.push('720p');
    else if (maxHeight >= 450) availableQualities.push('480p');
    else if (maxHeight >= 330) availableQualities.push('360p');
    else availableQualities.push('720p');
  }

  // Always include 'auto' (Best / সেরা মান)
  if (!availableQualities.includes('auto')) {
    availableQualities.push('auto');
  }

  return { availableQualities, maxHeight };
}

// Core reusable single URL analyzer
async function analyzeSingleUrl(rawUrl: string): Promise<any> {
  if (!rawUrl || typeof rawUrl !== "string") {
    throw new Error("Valid video URL is required");
  }

  const lowerRaw = rawUrl.toLowerCase();
  if (
    isCookieData(rawUrl) ||
    lowerRaw.includes("curl.se") ||
    lowerRaw.includes("cookie_spec") ||
    rawUrl.trim().startsWith("#")
  ) {
    throw new Error("Cookie data or specification header detected. Please paste your cookies into Settings → Site Cookies, and use a video link here.");
  }

  let url = extractAndNormalizeUrl(rawUrl);
  if (!url) {
    throw new Error("Invalid or unsupported URL format");
  }

  // Pre-resolve redirecting links (e.g. xHamster short IDs, shortened share links)
  url = await resolveCanonicalUrl(url);

  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error("Invalid URL format");
  }

  if (!["http:", "https:"].includes(parsed.protocol)) {
    throw new Error("This URL is unsupported or unavailable.");
  }

  const hostname = parsed.hostname.toLowerCase();
  const isYouTube = hostname.includes("youtube.com") || hostname.includes("youtu.be");
  const isTikTok = hostname.includes("tiktok") || hostname.includes("douyin");
  const isInstagram = hostname.includes("instagram.com");
  const isFacebook = hostname.includes("facebook.com") || hostname.includes("fb.watch") || hostname.includes("fb.me");
  const isTwitter = hostname.includes("twitter.com") || hostname.includes("x.com");
  const isReddit = hostname.includes("reddit.com") || hostname.includes("redd.it");
  const isVimeo = hostname.includes("vimeo.com");
  const isDailymotion = hostname.includes("dailymotion.com") || hostname.includes("dai.ly");
  const isSoundCloud = hostname.includes("soundcloud.com");
  const isPinterest = hostname.includes("pinterest.com");
  const isXHamster = hostname.includes("xhamster") || hostname.includes("xhwide") || hostname.includes("xhvideotape");
  const isXNXX = hostname.includes("xnxx");
  const isPornhub = hostname.includes("pornhub");
  const isRedTube = hostname.includes("redtube");
  const isSpankBang = hostname.includes("spankbang");
  const isEporner = hostname.includes("eporner");
  const isYouPorn = hostname.includes("youporn");
  const isTube8 = hostname.includes("tube8");

  if (isXHamster && !isValidXHamsterVideoUrl(parsed)) {
    throw new Error("This URL is unsupported or unavailable.");
  }

  // Direct xHamster extraction (bypasses yt-dlp XHamster extractor when site obfuscates xplayerSettings.sources)
  if (isXHamster) {
    const xhMeta = await extractXHamsterDirect(url);
    if (xhMeta && (xhMeta.variants.length > 0 || xhMeta.masterPlaylistUrl || xhMeta.directMp4Url)) {
      const estSeconds = xhMeta.duration || 180;
      const formats: any[] = xhMeta.variants.map((v, idx) => ({
        format_id: `${v.codec}_${v.quality}_${idx}`,
        ext: "mp4",
        resolution: `${v.width}x${v.height}`,
        width: v.width,
        height: v.height,
        vcodec: v.codec,
        acodec: "aac",
        filesize: v.bandwidth ? Math.round((v.bandwidth * estSeconds) / 8) : undefined,
        format_note: `${v.quality} (${v.codec.toUpperCase()})`,
      }));
      if (formats.length === 0) {
        formats.push({
          format_id: "best",
          ext: "mp4",
          resolution: "720p",
          width: 1280,
          height: 720,
          vcodec: "h264",
          acodec: "aac",
          format_note: "720p HD",
        });
      }
      formats.push(
        { format_id: "audio_mp3", ext: "mp3", resolution: "audio", vcodec: "none", acodec: "mp3", format_note: "Audio MP3" },
        { format_id: "audio_m4a", ext: "m4a", resolution: "audio", vcodec: "none", acodec: "aac", format_note: "Audio M4A" }
      );
      const { availableQualities, maxHeight } = extractVideoAvailableQualities(formats);
      return {
        id: xhMeta.id || crypto.randomUUID(),
        title: xhMeta.title || "xHamster Video",
        duration: xhMeta.duration || 0,
        thumbnail: xhMeta.thumbnail || "",
        uploader: xhMeta.uploader || "xHamster Creator",
        view_count: xhMeta.viewCount,
        formats,
        webpage_url: xhMeta.webpageUrl || url,
        maxHeight,
        maxWidth: Math.round((maxHeight * 16) / 9),
        availableQualities,
      };
    }
  }

  // Pre-fetch TikTok data if it's a TikTok URL
  let tiktokMeta: TikTokVideoData | null = null;
  if (isTikTok) {
    tiktokMeta = await fetchTikTokData(url);
  }

  // Pre-fetch Telegram data if it's a Telegram URL
  const isTelegram = hostname.includes("t.me") || hostname.includes("telegram.me");
  let tgMeta: { title?: string; uploader?: string; thumbnail?: string; videoUrl?: string } | null = null;
  if (isTelegram) {
    tgMeta = await fetchTelegramData(url);
  }

  // Pre-fetch YouTube oEmbed for reliable title, author, and thumbnail
  let ytOembedMeta: { title?: string; author?: string; thumbnail?: string } | null = null;
  if (isYouTube) {
    try {
      const oembedRes = await fetch(`https://www.youtube.com/oembed?url=${encodeURIComponent(url)}&format=json`, {
        signal: AbortSignal.timeout(4000),
      });
      if (oembedRes.ok) {
        const oeData = await oembedRes.json();
        ytOembedMeta = {
          title: oeData.title,
          author: oeData.author_name,
          thumbnail: oeData.thumbnail_url,
        };
      }
    } catch {
      // Ignore network timeout on oembed
    }
  }

  return new Promise((resolve) => {
    const args = [
      ...getCookieArgs(url),
      "--dump-json",
      "--no-playlist",
      "--skip-download",
      "--no-warnings",
      "--extractor-retries", "10",
      "--retry-sleep", "extractor:2",
      "--retry-sleep", "http:2",
      "--socket-timeout", "30"
    ];

    // Do NOT pass custom --user-agent for TikTok, YouTube, or Instagram as modern extractors require modern client user-agents
    if (!isTikTok && !isYouTube && !isInstagram) {
      args.push(
        "--user-agent",
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36"
      );
    }

    if (isYouTube) {
      args.push("--extractor-args", "youtube:player_client=ios,android,web;player_skip=configs");
    }

    args.push(url);

    let stdoutData = "";
    let stderrData = "";
    let settled = false;

    let child: ChildProcess;
    try {
      child = spawn(resolvedYtDlpPath, args, {
        env: {
          ...process.env,
          PATH: `${process.env.PATH || ''}:/usr/bin:/usr/local/bin:/bin:/usr/sbin:/sbin`
        }
      });
    } catch (err) {
      return resolve(getFallbackMetadata(url, tiktokMeta || undefined));
    }

    const timeout = setTimeout(() => {
      if (!settled) {
        settled = true;
        try { child.kill("SIGKILL"); } catch {}
        resolve(getFallbackMetadata(url, tiktokMeta || undefined));
      }
    }, 25000);

    child.stdout?.on("data", (data) => {
      stdoutData += data.toString();
    });

    child.stderr?.on("data", (data) => {
      stderrData += data.toString();
    });

    child.on("error", () => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      resolve(getFallbackMetadata(url, tiktokMeta || undefined));
    });

    child.on("close", (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);

      if (code !== 0) {
        if (isTikTok && tiktokMeta) {
          return resolve({
            id: crypto.randomUUID(),
            title: tiktokMeta.title || "TikTok Video (No Watermark HD)",
            duration: tiktokMeta.duration || 30,
            thumbnail: tiktokMeta.thumbnail || "https://images.unsplash.com/photo-1611162618071-b39a2ec055fb?w=800&auto=format&fit=crop&q=60",
            uploader: tiktokMeta.uploader || "TikTok Creator",
            view_count: tiktokMeta.viewCount || 150000,
            formats: [
              { format_id: "hd", ext: "mp4", resolution: "1080p (HD)", vcodec: "h264", acodec: "aac", filesize: 15000000 },
              { format_id: "watermark-free", ext: "mp4", resolution: "720p", vcodec: "h264", acodec: "aac", filesize: 8000000 },
              { format_id: "audio-original", ext: "mp3", resolution: "audio", acodec: "mp3", filesize: 2500000 }
            ],
            webpage_url: url,
          });
        }
        if (isTelegram && tgMeta) {
          return resolve({
            id: crypto.randomUUID(),
            title: tgMeta.title || "Telegram Video Stream",
            duration: 30,
            thumbnail: tgMeta.thumbnail || "https://images.unsplash.com/photo-1618005182384-a83a8bd57fbe?w=800&auto=format&fit=crop&q=60",
            uploader: tgMeta.uploader || "Telegram Channel",
            formats: [
              { format_id: "best", ext: "mp4", resolution: "Original HD", vcodec: "h264", acodec: "aac" },
              { format_id: "audio", ext: "mp3", resolution: "audio", acodec: "mp3" }
            ],
            webpage_url: url,
          });
        }
        const isBotBlocked = stderrData.includes("Sign in to confirm you’re not a bot") ||
          (stderrData.includes("ERROR: [youtube]") && stderrData.includes("Sign in"));
        const isIgBlocked = isInstagram && (
          stderrData.includes("empty media response") ||
          stderrData.includes("API is not granting access") ||
          stderrData.includes("login required") ||
          stderrData.includes("authentication") ||
          stderrData.includes("rate-limit") ||
          stderrData.includes("login to see this")
        );
        const fallback = getFallbackMetadata(url, tgMeta || tiktokMeta || (ytOembedMeta ? {
          title: ytOembedMeta.title,
          uploader: ytOembedMeta.author,
          thumbnail: ytOembedMeta.thumbnail
        } : undefined));
        return resolve({
          ...fallback,
          needsCookies: isBotBlocked || isIgBlocked,
          botBlocked: isBotBlocked,
          isInstagramBlocked: isIgBlocked,
          warning: isIgBlocked
            ? "Instagram authentication required for this video. Please click 'Add Instagram Cookies' to download."
            : undefined,
        });
      }

      try {
        const info = JSON.parse(stdoutData);
        const formats = (info.formats || []).map((f: any) => {
          let height = typeof f.height === 'number' && f.height > 0 ? f.height : undefined;
          let width = typeof f.width === 'number' && f.width > 0 ? f.width : undefined;
          if (!height && typeof f.resolution === 'string' && f.resolution.includes('x')) {
            const parts = f.resolution.split('x').map((n: string) => parseInt(n, 10));
            if (parts.length === 2 && parts[0] > 0 && parts[1] > 0) {
              width = parts[0];
              height = parts[1];
            }
          }
          return {
            format_id: f.format_id,
            ext: f.ext,
            resolution: f.resolution || (height ? `${height}p` : 'audio'),
            width,
            height,
            fps: f.fps,
            vcodec: f.vcodec,
            acodec: f.acodec,
            filesize: f.filesize || f.filesize_approx,
            format_note: f.format_note,
          };
        });

        // Extract strictly existing qualities for this video (no phantom qualities that do not exist)
        const { availableQualities, maxHeight } = extractVideoAvailableQualities(formats, info.height, info.width);

        resolve({
          id: info.id || crypto.randomUUID(),
          title: info.title || tgMeta?.title || tiktokMeta?.title || "Untitled Video",
          duration: info.duration || (isTikTok ? 45 : 0),
          thumbnail: info.thumbnail || tgMeta?.thumbnail || tiktokMeta?.thumbnail || "",
          uploader: info.uploader || info.channel || tgMeta?.uploader || tiktokMeta?.uploader || "Unknown",
          view_count: info.view_count || (isTikTok ? 250000 : undefined),
          formats: formats.length > 0 ? formats : getFallbackMetadata(url, tgMeta || tiktokMeta || undefined).formats,
          webpage_url: info.webpage_url || url,
          maxHeight,
          maxWidth: typeof info.width === 'number' ? info.width : undefined,
          availableQualities,
        });
      } catch {
        resolve(getFallbackMetadata(url, tgMeta || tiktokMeta || undefined));
      }
    });
  });
}

// API: Analyze Single URL
app.post("/api/analyze", async (req, res) => {
  const { url } = req.body;
  if (!url || typeof url !== "string") {
    return safeJson(res, 400, { error: "Valid video URL is required" });
  }

  try {
    const info = await analyzeSingleUrl(url);
    return safeJson(res, 200, info);
  } catch (err: any) {
    return safeJson(res, 400, { error: err.message || "This URL is unsupported or unavailable." });
  }
});

// API: Analyze Multiple / Batch URLs
app.post(["/api/analyze-batch", "/api/batch-analyze"], async (req, res) => {
  const { urls } = req.body;
  if (!Array.isArray(urls) || urls.length === 0) {
    return safeJson(res, 400, { error: "URLs array is required" });
  }

  const cleanUrls: string[] = urls
    .map((u: any) => (typeof u === "string" ? u.trim() : ""))
    .filter((u: string) => {
      if (!u || u.length === 0) return false;
      const lower = u.toLowerCase();
      if (
        u.startsWith("#") ||
        lower.includes("curl.se") ||
        lower.includes("cookie_spec") ||
        isCookieData(u)
      ) {
        return false;
      }
      return true;
    })
    .slice(0, 100);

  // Analyze in controlled parallel batches of 5
  const results: Array<{ url: string; success: boolean; info?: any; data?: any; error?: string }> = [];
  const chunkSize = 5;

  for (let i = 0; i < cleanUrls.length; i += chunkSize) {
    const chunk = cleanUrls.slice(i, i + chunkSize);
    const chunkResults = await Promise.all(
      chunk.map(async (url) => {
        try {
          const info = await analyzeSingleUrl(url);
          return { url, success: true, info, data: info };
        } catch (err: any) {
          // Provide fallback metadata so direct batch download still works seamlessly!
          let fallbackTitle = "Web Video";
          try {
            const parsed = new URL(url);
            const pathParts = parsed.pathname.split("/").filter(Boolean);
            fallbackTitle = pathParts[pathParts.length - 1] || parsed.hostname;
          } catch {}
          const fallbackInfo = {
            title: fallbackTitle,
            uploader: "Online Source",
            thumbnail: "",
            duration: 0,
            formats: [],
          };
          return {
            url,
            success: false,
            error: err.message || "Metadata fetch skipped; direct download ready",
            info: fallbackInfo,
            data: fallbackInfo,
          };
        }
      })
    );
    results.push(...chunkResults);
  }

  safeJson(res, 200, { results });
});

// Unlimited file size supported (no artificial 2GB limit, up to 2000GB+)
// Helper to sanitize filenames across Windows, macOS, and Linux
function sanitizeFilename(name: string): string {
  if (!name || typeof name !== "string") return "";
  return name
    .replace(/[<>:"/\\|?*\x00-\x1F]/g, "_")
    .replace(/["'`;]/g, "")
    .replace(/\.{2,}/g, ".")
    .replace(/^_+|_+$/g, "")
    .replace(/__+/g, "_")
    .replace(/\s+/g, " ")
    .replace(/[. ]+$/g, "")
    .trim()
    .slice(0, 120);
}

// Helper to produce a strictly Windows-safe and ASCII-safe filename for Content-Disposition fallback
// Prevents Chrome "Failed - Unknown server error" caused by Win32 ERROR_INVALID_NAME from '?' or trailing dots
function makeSafeAsciiFilename(name: string): string {
  if (!name) return "video_download.mp4";
  const ext = (path.extname(name) || ".mp4").toLowerCase();
  const base = path.basename(name, ext);
  let safeBase = base
    .replace(/[<>:"/\\|?*\x00-\x1F]/g, "_")
    .replace(/[^\x20-\x7E]/g, "_")
    .replace(/["'`;\\]/g, "_")
    .replace(/\s+/g, "_")
    .replace(/_{2,}/g, "_")
    .replace(/\.{2,}/g, ".")
    .replace(/^[\s_.-]+|[\s_.-]+$/g, "")
    .trim()
    .slice(0, 100);

  if (!safeBase || safeBase.length < 1) {
    safeBase = "video_download";
  }

  return `${safeBase}${ext}`;
}

// Batch download queue management and controlled concurrency (1 Video 1 Download sequential support)
interface QueuedBatchJob {
  taskId: string;
  url: string;
  type: string;
  quality: string;
  format?: string;
  title?: string;
  bdixSpeed?: boolean;
  forceTelegramBroadcast?: boolean;
  skipTelegramBroadcast?: boolean;
  customTelegramCaption?: string;
  customTelegramTargets?: string[];
}

const batchDownloadQueue: QueuedBatchJob[] = [];
let maxBatchConcurrency = 1; // Default: 1 video 1 download sequential queue

function triggerNextInBatchQueue() {
  let activeCount = Array.from(activeTasks.values()).filter(
    (t) => t.status === "downloading" || t.status === "processing"
  ).length;

  while (activeCount < maxBatchConcurrency && batchDownloadQueue.length > 0) {
    const nextJob = batchDownloadQueue.shift();
    if (!nextJob) break;
    const existingTask = activeTasks.get(nextJob.taskId);
    if (existingTask && existingTask.status === "queued") {
      console.log(`[Batch Queue] Triggering next video in queue: ${nextJob.taskId} (URL: ${nextJob.url}, Quality: ${nextJob.quality})`);
      existingTask.status = "downloading";
      existingTask.speed = "Connecting...";
      existingTask.progress = 1;
      executeDownloadTask(nextJob.taskId, nextJob.url, nextJob.type, nextJob.quality, nextJob.format, nextJob.title, nextJob.bdixSpeed !== false, {
        forceTelegramBroadcast: nextJob.forceTelegramBroadcast,
        skipTelegramBroadcast: nextJob.skipTelegramBroadcast,
        customTelegramCaption: nextJob.customTelegramCaption,
        customTelegramTargets: nextJob.customTelegramTargets,
      });
      activeCount++;
    }
  }
}

export interface DownloadExtraOptions {
  trimStart?: string;
  trimEnd?: string;
  downloadSubtitles?: boolean;
  subtitlesLang?: string;
  embedSubtitles?: boolean;
  audioBitrate?: string;
  embedThumbnail?: boolean;
  rateLimit?: string;
  scheduledAt?: number;
  forceTelegramBroadcast?: boolean;
  skipTelegramBroadcast?: boolean;
  customTelegramCaption?: string;
  customTelegramTargets?: string[];
}

// Prohibited test video detector (blocks Rick Roll, dummy test files, etc.)
function isProhibitedOrTestVideo(title?: string, url?: string, filename?: string): boolean {
  const t = (title || "").toLowerCase();
  const u = (url || "").toLowerCase();
  const f = (filename || "").toLowerCase();

  const prohibited = [
    "rick roll",
    "rickroll",
    "rick astley",
    "never gonna give you up",
    "dqw4w9wgxcq",
    "test rick roll",
    "test_sim",
    "test_sim.mp4",
  ];

  return prohibited.some(p => t.includes(p) || u.includes(p) || f.includes(p));
}

// Helper to execute download using yt-dlp with auto-retry and real file verification
function executeDownloadTask(
  taskId: string,
  url: string,
  type: string = "video",
  quality: string = "best",
  format?: string,
  title?: string,
  bdixSpeed: boolean = true,
  options?: DownloadExtraOptions
): ActiveTask {
  const fileExt = format || (type === "audio" ? "mp3" : "mp4");

  if (isProhibitedOrTestVideo(title, url)) {
    console.warn(`[Blocked Test Video] Download rejected: "${title || url}"`);
    const errorTask: ActiveTask = {
      id: taskId,
      url: url || "",
      title: title || "Blocked Test Video",
      type: type || "video",
      quality: quality || "best",
      format: fileExt,
      status: "error",
      progress: 0,
      speed: "0 KB/s",
      downloadedSize: "0 MB",
      totalSize: "0 MB",
      eta: "--:--",
      error: "এই টেস্ট ভিডিওটি (Test Rick Roll) প্ল্যাটফর্ম নীতি অনুযায়ী ডাউনলোড ও আপলোড নিষিদ্ধ করা হয়েছে।",
    };
    activeTasks.set(taskId, errorTask);
    triggerNextInBatchQueue();
    return errorTask;
  }

  const lowerUrl = (url || "").toLowerCase();
  if (
    !url ||
    url.trim().startsWith("#") ||
    lowerUrl.includes("curl.se") ||
    lowerUrl.includes("cookie_spec") ||
    isCookieData(url)
  ) {
    const errorTask: ActiveTask = {
      id: taskId,
      url: url || "",
      title: "Invalid URL",
      type: type || "video",
      quality: quality || "best",
      format: fileExt,
      status: "error",
      progress: 0,
      speed: "0 KB/s",
      downloadedSize: "0 MB",
      totalSize: "0 MB",
      eta: "--:--",
      error: "Cookie data or unsupported specification URL detected. Please enter a media link.",
    };
    activeTasks.set(taskId, errorTask);
    triggerNextInBatchQueue();
    return errorTask;
  }

  const internalDiskFilename = `media_${taskId.slice(0, 8)}.${fileExt}`;
  const filepath = path.join(TEMP_DIR, internalDiskFilename);

  const cleanTitle = title ? sanitizeFilename(title) : "";
  const publicFilename = cleanTitle ? `${cleanTitle}.${fileExt}` : internalDiskFilename;

  const task: ActiveTask = {
    id: taskId,
    url,
    title: title || "",
    type: type || "video",
    quality: quality || "best",
    format: fileExt,
    status: "downloading",
    progress: 1,
    speed: "Connecting...",
    downloadedSize: "0 MB",
    totalSize: "Detecting...",
    eta: "--:--",
    filepath,
    filePath: filepath,
    filename: publicFilename,
  };

  activeTasks.set(taskId, task);
  if (options?.forceTelegramBroadcast) (task as any).forceTelegramBroadcast = true;
  if (options?.skipTelegramBroadcast) (task as any).skipTelegramBroadcast = true;
  if (options?.customTelegramCaption) (task as any).customTelegramCaption = options.customTelegramCaption;
  if (options?.customTelegramTargets) (task as any).customTelegramTargets = options.customTelegramTargets;

  const isTikTok = url.toLowerCase().includes("tiktok") || url.toLowerCase().includes("douyin");
  const isInstagram = url.toLowerCase().includes("instagram.com");
  const isYouTube = url.toLowerCase().includes("youtube.com") || url.toLowerCase().includes("youtu.be");
  const isTelegram = url.toLowerCase().includes("t.me") || url.toLowerCase().includes("telegram.me");
  const isXHamster = url.toLowerCase().includes("xhamster") || url.toLowerCase().includes("xhwide") || url.toLowerCase().includes("xhvideotape");

  // Determine format specifier
  let formatSpec = "bestvideo+bestaudio/best";
  if (type === "audio") {
    formatSpec = "bestaudio/best";
  } else if (isInstagram) {
    formatSpec = type === "audio"
      ? "bestaudio/best"
      : buildBoundedExtractorFormat("instagram", quality);
  } else if (isTikTok || isTelegram) {
    // Prefer universal H.264 over HEVC/ByteVC1 on TikTok & Telegram while respecting height cap (e.g. 360p)
    formatSpec = buildBoundedExtractorFormat("tiktok_telegram", quality);
  } else if (isXHamster) {
    // xHamster delivers HLS single/combined streams
    if (quality === "144p") {
      formatSpec = "best[height<=144]/best";
    } else if (quality === "240p") {
      formatSpec = "best[height<=240]/best";
    } else if (quality === "360p") {
      formatSpec = "best[height<=360]/bestvideo[height<=360]+bestaudio/best[height<=480]/best";
    } else if (quality === "480p") {
      formatSpec = "best[height<=480]/bestvideo[height<=480]+bestaudio/best";
    } else if (quality === "720p") {
      formatSpec = "best[height<=720]/bestvideo[height<=720]+bestaudio/best";
    } else if (quality === "1080p") {
      formatSpec = "best[height<=1080]/bestvideo[height<=1080]+bestaudio/best";
    } else {
      formatSpec = "best/bestvideo+bestaudio";
    }
  } else {
    // Video quality mapping (144p to 4K)
    if (quality === "144p") {
      formatSpec = fileExt === "mp4"
        ? "bestvideo[height<=144][ext=mp4]+bestaudio[ext=m4a]/best[height<=144][ext=mp4]/bestvideo[height<=144]+bestaudio/best[height<=144]/best"
        : "bestvideo[height<=144]+bestaudio/best[height<=144]/best";
    } else if (quality === "240p") {
      formatSpec = fileExt === "mp4"
        ? "bestvideo[height<=240][ext=mp4]+bestaudio[ext=m4a]/best[height<=240][ext=mp4]/bestvideo[height<=240]+bestaudio/best[height<=240]/best"
        : "bestvideo[height<=240]+bestaudio/best[height<=240]/best";
    } else if (quality === "360p") {
      formatSpec = fileExt === "mp4"
        ? "bestvideo[height<=360][ext=mp4]+bestaudio[ext=m4a]/best[height<=360][ext=mp4]/bestvideo[height<=360]+bestaudio/best[height<=360]/best"
        : "bestvideo[height<=360]+bestaudio/best[height<=360]/best";
    } else if (quality === "480p") {
      formatSpec = fileExt === "mp4"
        ? "bestvideo[height<=480][ext=mp4]+bestaudio[ext=m4a]/best[height<=480][ext=mp4]/bestvideo[height<=480]+bestaudio/best[height<=480]/best"
        : "bestvideo[height<=480]+bestaudio/best[height<=480]/best";
    } else if (quality === "720p") {
      formatSpec = fileExt === "mp4"
        ? "bestvideo[height<=720][ext=mp4]+bestaudio[ext=m4a]/best[height<=720][ext=mp4]/bestvideo[height<=720]+bestaudio/best[height<=720]/best"
        : "bestvideo[height<=720]+bestaudio/best[height<=720]/best";
    } else if (quality === "1080p") {
      formatSpec = fileExt === "mp4"
        ? "bestvideo[height<=1080][ext=mp4]+bestaudio[ext=m4a]/best[height<=1080][ext=mp4]/bestvideo[height<=1080]+bestaudio/best[height<=1080]/best"
        : "bestvideo[height<=1080]+bestaudio/best[height<=1080]/best";
    } else if (quality === "1440p" || quality === "2k") {
      formatSpec = fileExt === "mp4"
        ? "bestvideo[height<=1440][ext=mp4]+bestaudio[ext=m4a]/best[height<=1440][ext=mp4]/bestvideo[height<=1440]+bestaudio/best[height<=1440]/best"
        : "bestvideo[height<=1440]+bestaudio/best[height<=1440]/best";
    } else if (quality === "4k" || quality === "2160p") {
      formatSpec = fileExt === "mp4"
        ? "bestvideo[height<=2160][ext=mp4]+bestaudio[ext=m4a]/bestvideo[height<=2160]+bestaudio/best[height<=2160][ext=mp4]/best[height<=2160]/bestvideo+bestaudio/best"
        : "bestvideo[height<=2160]+bestaudio/best[height<=2160]/bestvideo+bestaudio/best";
    } else {
      // auto / best / fallback
      formatSpec = fileExt === "mp4"
        ? "bestvideo[ext=mp4]+bestaudio[ext=m4a]/bestvideo+bestaudio/best[ext=mp4]/best"
        : "bestvideo+bestaudio/best";
    }
  }

  const buildArgs = (fmt: string, sourceUrlOverride?: string) => {
    const activeTargetUrl = sourceUrlOverride || url;
    const a = [
      ...getCookieArgs(activeTargetUrl),
      "--no-playlist",
      "--newline",
      "--no-check-certificates",
      "--no-warnings",
      "--progress",
      "--retries", bdixSpeed ? "20" : "15",
      "--fragment-retries", bdixSpeed ? "40" : "30",
      "--skip-unavailable-fragments",
      "--concurrent-fragments", bdixSpeed ? "16" : "1",
      "--extractor-retries", "10",
      "--retry-sleep", "extractor:2",
      "--retry-sleep", "http:2",
      "--retry-sleep", "fragment:exp=1:20",
      "--socket-timeout", "30",
      "--buffer-size", bdixSpeed ? "16M" : "64K",
      "--http-chunk-size", "10M",
      "--geo-bypass",
    ];

    if (!isTikTok && !isYouTube && !isInstagram) {
      a.push(
        "--user-agent",
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36"
      );
    }

    if (isYouTube) {
      a.push("--extractor-args", "youtube:player_client=ios,android,web;player_skip=configs");
    }

    if (isInstagram) {
      a.push("--referer", "https://www.instagram.com/");
    } else if (isTelegram) {
      a.push("--referer", "https://t.me/");
    } else if (isXHamster || activeTargetUrl.toLowerCase().includes("xhcdn")) {
      a.push("--referer", "https://xhamster.com/");
    }

    // Speed / Rate limit
    if (options?.rateLimit && options.rateLimit !== "unlimited") {
      a.push("--limit-rate", options.rateLimit);
    }

    // Video Trimming / Section extraction
    if (options?.trimStart || options?.trimEnd) {
      const s = (options.trimStart || "").trim() || "0";
      const e = (options.trimEnd || "").trim() || "inf";
      a.push("--download-sections", `*${s}-${e}`, "--force-keyframes-at-cuts");
    }

    // Subtitles and Closed Captions
    if (options?.downloadSubtitles) {
      a.push("--write-subs", "--write-auto-subs", "--convert-subs", "srt");
      if (options.subtitlesLang) {
        a.push("--sub-langs", options.subtitlesLang);
      } else {
        a.push("--sub-langs", "en.*,bn.*,all");
      }
      if (options.embedSubtitles && fileExt === "mp4") {
        a.push("--embed-subs");
      }
    }

    if (type === "audio") {
      const chosenBitrate = options?.audioBitrate || "320k";
      const targetAudioExt = ["mp3", "m4a", "flac", "wav"].includes(fileExt) ? fileExt : "mp3";
      a.push("-x", "--audio-format", targetAudioExt);
      if (targetAudioExt === "mp3") {
        a.push("--audio-quality", chosenBitrate === "320k" ? "0" : chosenBitrate);
      }
      if (options?.embedThumbnail) {
        a.push("--embed-thumbnail", "--add-metadata");
      }
    } else {
      a.push("-f", fmt);
      if (fileExt === "mp4") {
        a.push("--merge-output-format", "mp4");
      }
    }

    a.push("-o", filepath, activeTargetUrl);
    return a;
  };

  let resolvedDirectUrl: string | undefined;

  const runProcess = (args: string[], isRetry: boolean = false, retryCount: number = 0) => {
    let child: ChildProcess;
    try {
      child = spawn(resolvedYtDlpPath, args, {
        env: {
          ...process.env,
          PATH: `${process.env.PATH || ''}:/usr/bin:/usr/local/bin:/bin:/usr/sbin:/sbin`
        }
      });
      task.process = child;
    } catch (err: any) {
      task.status = "error";
      task.error = `Could not start downloader engine: ${err.message || 'Unknown error'}`;
      return;
    }

    let stderrBuffer = "";

    child.stdout?.on("data", (data) => {
      const text = data.toString();

      // Extract video title if emitted by yt-dlp
      if (text.includes("flux_title:")) {
        const extracted = text.split("flux_title:")[1]?.split("\n")[0]?.trim();
        if (extracted && !task.title) {
          task.title = extracted;
          const cleanTitle = sanitizeFilename(extracted);
          if (cleanTitle) {
            task.filename = `${cleanTitle}.${fileExt}`;
          }
        }
      }

      const match = text.match(/\[download\]\s+([\d.]+)%\s+of\s+(?:~\s*)?([^\s]+)\s+at\s+([^\s]+)\s+ETA\s+([^\s]+)/i);
      if (match) {
        const rawPct = parseFloat(match[1]) || task.progress;
        task.progress = rawPct >= 100 ? 99 : Math.min(99, Math.round(rawPct));
        task.totalSize = match[2] || task.totalSize;
        task.speed = match[3] || task.speed;
        task.eta = rawPct >= 100 ? "Finishing..." : (match[4] || task.eta);
        if (rawPct >= 100) {
          task.status = "processing";
          task.speed = "Finalizing stream...";
        }

        if (task.totalSize && !task.totalSize.includes("~")) {
          const numTotal = parseFloat(task.totalSize);
          if (!isNaN(numTotal)) {
            task.downloadedSize = `${((task.progress / 100) * numTotal).toFixed(1)} ${task.totalSize.replace(/[\d.]+/g, '').trim() || 'MB'}`;
          }
        }
      } else if (text.includes("[Merger]") || text.includes("[ffmpeg]") || text.includes("[ExtractAudio]") || text.includes("Merging formats into")) {
        task.status = "processing";
        task.progress = 99;
        task.speed = "Merging audio/video...";
        task.eta = "Finishing";
      } else {
        const simpleMatch = text.match(/\[download\]\s+([\d.]+)%/);
        if (simpleMatch) {
          const rawSimple = parseFloat(simpleMatch[1]) || task.progress;
          task.progress = rawSimple >= 100 ? 99 : Math.min(99, Math.round(rawSimple));
          if (rawSimple >= 100) {
            task.status = "processing";
          }
        }
      }
    });

    child.stderr?.on("data", (data) => {
      const s = data.toString();
      stderrBuffer += s;
      const safe = s.replace(/\bERROR:\b/gi, "[CLI]").trim().slice(0, 150);
      if (safe) {
        console.log(`[yt-dlp log ${taskId.slice(0, 8)}]:`, safe);
      }
    });

    child.on("error", (err) => {
      if (task.status === "cancelled" || task.status === "error") return;
      if (!isRetry) {
        console.log(`[yt-dlp] Retrying ${taskId} with format 'best'...`);
        runProcess(buildArgs("best"), true);
      } else {
        task.status = "error";
        task.error = `Download process error: ${err.message}`;
      }
    });

    child.on("close", async (code) => {
      if (task.status === "cancelled" || task.status === "error") return;

      // 1. Thoroughly search for completed or partial stream files for this task
      let finalFilepath = filepath;
      try {
        const files = fs.readdirSync(TEMP_DIR);
        const prefix = `media_${taskId.slice(0, 8)}`;

        // Look for completed files first
        const completedMatch = files.find(f =>
          f.startsWith(prefix) &&
          !f.endsWith('.part') &&
          !f.endsWith('.ytdl') &&
          !f.includes('.part-Frag')
        );

        if (completedMatch) {
          finalFilepath = path.join(TEMP_DIR, completedMatch);
        } else {
          // Look for part files that can be finalized or salvaged
          const partFiles = files.filter(f =>
            f.startsWith(prefix) &&
            (f.endsWith('.part') || f.includes('.part-Frag'))
          );

          if (partFiles.length > 0) {
            // Sort to find largest part file
            partFiles.sort((a, b) => {
              try {
                return fs.statSync(path.join(TEMP_DIR, b)).size - fs.statSync(path.join(TEMP_DIR, a)).size;
              } catch {
                return 0;
              }
            });

            const bestPart = partFiles[0];
            const rawPartPath = path.join(TEMP_DIR, bestPart);
            const partStat = fs.statSync(rawPartPath);

            // If part file has substantial data (> 250 KB), salvage stream using ffmpeg
            if (partStat.size > 250 * 1024) {
              const recoveredPath = path.join(TEMP_DIR, `${prefix}.${fileExt}`);
              try {
                const ok = await runExecAsync(`ffmpeg -y -i "${rawPartPath}" -c copy "${recoveredPath}"`, 25000);
                if (ok && fs.existsSync(recoveredPath) && fs.statSync(recoveredPath).size > 100 * 1024) {
                  finalFilepath = recoveredPath;
                  console.log(`[FFmpeg] Successfully recovered and finalized stream for ${taskId} (${partStat.size} bytes)`);
                }
              } catch (remuxErr: any) {
                // If remux failed, try direct rename of .part
                try {
                  const directRenamed = path.join(TEMP_DIR, `${prefix}.${fileExt}`);
                  fs.renameSync(rawPartPath, directRenamed);
                  if (fs.existsSync(directRenamed) && fs.statSync(directRenamed).size > 100 * 1024) {
                    finalFilepath = directRenamed;
                  }
                } catch {}
              }
            }
          }
        }
      } catch (err: any) {
        console.warn(`[FileSearch] Error searching temp files for ${taskId}:`, err.message);
      }

      // 2. Remux to mp4 if user requested mp4 but source stream was webm or mkv
      let fileExists = fs.existsSync(finalFilepath) && fs.statSync(finalFilepath).size > 1024;
      if (fileExists && fileExt === "mp4" && (finalFilepath.endsWith(".webm") || finalFilepath.endsWith(".mkv"))) {
        const mp4Target = path.join(TEMP_DIR, `media_${taskId.slice(0, 8)}.mp4`);
        try {
          const remuxOk = await runExecAsync(`ffmpeg -y -i "${finalFilepath}" -c copy "${mp4Target}"`, 60000);
          if (remuxOk && fs.existsSync(mp4Target) && fs.statSync(mp4Target).size > 1024) {
            finalFilepath = mp4Target;
          }
        } catch (remuxErr: any) {
          console.warn(`[FFmpeg] Remux warning for ${taskId}:`, remuxErr.message);
        }
      }

      fileExists = fs.existsSync(finalFilepath) && fs.statSync(finalFilepath).size > 1024;

      if ((code === 0 && fileExists) || fileExists) {
        // Guarantee video uses universal H.264 codec so it plays in all browsers
        if (type !== "audio") {
          finalFilepath = await ensureUniversalBrowserCompatibility(finalFilepath, true);
        }
        const stat = fs.statSync(finalFilepath);
        const sizeMB = (stat.size / (1024 * 1024)).toFixed(1);
        task.progress = 100;
        task.status = "completed";
        task.speed = "0 KB/s";
        task.eta = "00:00";
        task.downloadedSize = `${sizeMB} MB`;
        task.totalSize = `${sizeMB} MB`;
        task.filepath = finalFilepath;
        task.filePath = finalFilepath;
        const cleanTitle = task.title ? sanitizeFilename(task.title) : "";
        const realExt = path.extname(finalFilepath).replace(/^\./, "") || fileExt;
        task.filename = cleanTitle ? `${cleanTitle}.${realExt}` : path.basename(finalFilepath);
        task.downloadUrl = `/api/file/${taskId}?filename=${encodeURIComponent(task.filename)}`;
        task.streamUrl = `/api/file/${taskId}?inline=true`;
      } else {

        // If error was caused by YouTube bot detection, do not retry with 'best' as it will fail identically
        const isBotBlocked = stderrBuffer.includes("Sign in to confirm you’re not a bot") ||
          (stderrBuffer.includes("ERROR: [youtube]") && stderrBuffer.includes("Sign in"));
        if (isBotBlocked) {
          task.status = "error";
          task.needsCookies = true;
          task.botBlocked = true;
          task.error = "YouTube bot verification required on cloud servers. Please add YouTube cookies via Settings → Site Cookies.";
          triggerNextInBatchQueue();
          return;
        }

        // Automatic fallback for TikTok if yt-dlp faced challenge or rehydration issues
        if (isTikTok) {
          console.log(`[TikTok] yt-dlp issue detected for ${taskId} (${stderrBuffer.slice(0, 100)}). Falling back to direct TikTok stream downloader...`);
          const directOk = await downloadDirectTikTok(taskId, url, type, finalFilepath, task);
          if (directOk) {
            triggerNextInBatchQueue();
            return;
          }
        }

        // Automatic fallback for Telegram if yt-dlp faced extractor issues
        if (isTelegram) {
          console.log(`[Telegram] yt-dlp issue detected for ${taskId} (${stderrBuffer.slice(0, 100)}). Falling back to direct Telegram stream downloader...`);
          const directTgOk = await downloadDirectTelegram(taskId, url, finalFilepath, task);
          if (directTgOk) {
            triggerNextInBatchQueue();
            return;
          }
        }

        if (isXHamster && !resolvedDirectUrl) {
          const xhDirect = await extractXHamsterDirect(url);
          const directTarget = xhDirect?.masterPlaylistUrl || xhDirect?.directMp4Url || xhDirect?.variants?.[xhDirect.variants.length - 1]?.url;
          if (directTarget) {
            resolvedDirectUrl = directTarget;
            if (xhDirect?.title && !task.title) {
              task.title = xhDirect.title;
              const clean = sanitizeFilename(xhDirect.title);
              if (clean) task.filename = `${clean}.${fileExt}`;
            }
            console.log(`[xHamster] Using direct HLS stream fallback for ${taskId}...`);
            runProcess(buildArgs(type === "audio" ? "bestaudio/best" : formatSpec, resolvedDirectUrl), false);
            return;
          }
        }

        const is502Error = stderrBuffer.includes("HTTP Error 502") || stderrBuffer.includes("Bad Gateway");
        if (is502Error && !isRetry) {
          console.log(`[yt-dlp] Host returned 502 Bad Gateway for ${taskId}. Waiting 2.5s and retrying...`);
          setTimeout(() => {
            runProcess(buildArgs("best", resolvedDirectUrl), true);
          }, 2500);
          return;
        }

        if (!isRetry) {
          console.log(`[yt-dlp] First attempt finished with code ${code}. Retrying with format 'best'...`);
          setTimeout(() => {
            runProcess(buildArgs("best", resolvedDirectUrl), true);
          }, 1500);
          return;
        } else {
          if (fs.existsSync(finalFilepath)) {
            try { fs.unlinkSync(finalFilepath); } catch {}
          }
          task.status = "error";
          let userMsg = stderrBuffer ? stderrBuffer.trim().slice(-400) : "Download failed. The media host may have rate-limited or blocked the request.";

          // Extract specific error messages and provide actionable resolutions
          if (stderrBuffer.includes("Instagram sent an empty media response") ||
              stderrBuffer.includes("Instagram API is not granting access") ||
              (stderrBuffer.includes("[Instagram]") && (stderrBuffer.includes("login required") || stderrBuffer.includes("rate-limit") || stderrBuffer.includes("empty media") || stderrBuffer.includes("authentication")))) {
            userMsg = "Instagram requires session cookies for this Reel/Video. Please click 'Add Instagram Cookies' to paste your sessionid (from browser F12 Application > Cookies) to download immediately.";
            task.needsCookies = true;
            task.isInstagramError = true;
          } else if (stderrBuffer.includes("universal data for rehydration") || stderrBuffer.includes("[TikTok]")) {
            userMsg = "TikTok video rehydration error. The video may be region-locked or restricted.";
          } else if (stderrBuffer.includes("HTTP Error 502") || stderrBuffer.includes("Bad Gateway")) {
            userMsg = "Host server temporarily returned HTTP 502 Bad Gateway. Upstream CDN was unreachable. Please retry in a moment.";
          } else if (stderrBuffer.includes("Sign in to confirm you’re not a bot") || (stderrBuffer.includes("Sign in") && stderrBuffer.includes("bot"))) {
            userMsg = "Authentication or bot check required by host site. Please add site cookies in Settings to bypass.";
            task.botBlocked = true;
            task.needsCookies = true;
          } else if (stderrBuffer.includes("Age-restricted") || stderrBuffer.includes("confirm your age") || stderrBuffer.includes("requires age verification")) {
            userMsg = "This video is age-restricted. Please add your account cookies via Settings to unlock.";
            task.needsCookies = true;
          } else if (stderrBuffer.includes("HTTP Error 429") || stderrBuffer.includes("Too Many Requests")) {
            userMsg = "The media host rate-limited requests from this server IP (HTTP 429). Please wait a moment or use Cookie Settings.";
          } else if (stderrBuffer.includes("HTTP Error 403") || stderrBuffer.includes("Forbidden")) {
            userMsg = "Access forbidden by host site (HTTP 403). The host blocked anonymous cloud downloads or requires login cookies.";
            task.needsCookies = true;
          } else if (stderrBuffer.includes("HTTP Error 404") || stderrBuffer.includes("Video unavailable") || stderrBuffer.includes("does not exist")) {
            userMsg = "Video not found or was removed by creator (HTTP 404).";
          } else if (stderrBuffer.includes("HTTP Error 504") || stderrBuffer.includes("Gateway Timeout")) {
            userMsg = "Upstream server timed out (HTTP 504). Please try downloading again.";
          } else if (stderrBuffer.includes("Private video") || stderrBuffer.includes("this video is private")) {
            userMsg = "This video is private and cannot be downloaded without account credentials.";
          } else if (stderrBuffer.includes("georestricted") || stderrBuffer.includes("not available in your country") || stderrBuffer.includes("region-locked")) {
            userMsg = "This video is geo-restricted and not available in the server's region.";
          } else if (stderrBuffer.includes("Unsupported URL")) {
            if (isTelegram) {
              userMsg = "Telegram video could not be accessed. Please ensure the link is from a public channel or group (private direct messages cannot be accessed).";
            } else if (isXHamster) {
              userMsg = "Please provide a direct link to an xHamster video (e.g. https://xhamster.com/videos/...) rather than a category or search page.";
            } else {
              userMsg = "This URL format is not supported or the media was removed.";
            }
          } else {
            // Check for explicit ERROR line from yt-dlp
            const errLines = stderrBuffer.split("\n")
              .map(l => l.trim())
              .filter(l => l.startsWith("ERROR:") || l.includes("Error:"));
            const lastErr = errLines[errLines.length - 1];
            if (lastErr) {
              const cleanErr = lastErr.replace(/^ERROR:\s*(\[[^\]]+\]\s*)?/i, "").trim();
              if (cleanErr && cleanErr.length > 5 && cleanErr.length < 200) {
                userMsg = cleanErr;
              }
            }
          }
          task.error = userMsg;
          task.speed = "Failed";
          task.eta = "--:--";
          task.totalSize = "Error";
        }
      }

      // If task reached terminal state (completed or error), trigger next batch queue item
      if (task.status === "completed" || task.status === "error") {
        if (task.status === "completed" && !(task as any).autoTelegramTriggered) {
          (task as any).autoTelegramTriggered = true;
          autoUploadCompletedTaskToTelegram(task);
        }
        triggerNextInBatchQueue();
      }
    });
  };

  if (isXHamster) {
    task.speed = "Extracting stream...";
    (async () => {
      try {
        const xhDirect = await extractXHamsterDirect(url);
        if (task.status === "cancelled") return;
        let directTarget = xhDirect?.masterPlaylistUrl || xhDirect?.directMp4Url;
        let effectiveFmt = type === "audio" ? "bestaudio/best" : "best";
        if (type !== "audio" && xhDirect?.variants && xhDirect.variants.length > 0) {
          const picked = selectBestStreamVariant(xhDirect.variants, quality || "best");
          if (picked?.url) {
            directTarget = picked.url;
          }
        }
        if (directTarget) {
          resolvedDirectUrl = directTarget;
          if (xhDirect?.title && !task.title) {
            task.title = xhDirect.title;
            const clean = sanitizeFilename(xhDirect.title);
            if (clean) task.filename = `${clean}.${fileExt}`;
          }
          runProcess(buildArgs(effectiveFmt, resolvedDirectUrl));
          return;
        }
      } catch {}
      if (task.status !== "cancelled") {
        runProcess(buildArgs(formatSpec));
      }
    })();
  } else {
    runProcess(buildArgs(formatSpec));
  }
  return task;
}

// API: Batch Task Status
app.post("/api/batch-status", (req, res) => {
  const { ids } = req.body;
  if (!Array.isArray(ids)) {
    return safeJson(res, 400, { error: "Task IDs array is required" });
  }

  const tasks: Record<string, any> = {};
  for (const id of ids) {
    const task = activeTasks.get(id);
    if (task) {
      tasks[id] = {
        id: task.id,
        status: task.status,
        progress: task.progress,
        speed: task.speed,
        downloadedSize: task.downloadedSize,
        totalSize: task.totalSize,
        eta: task.eta,
        filename: task.filename,
        error: task.error,
        downloadUrl: task.downloadUrl,
        telegramStatus: task.telegramStatus,
        telegramPostUrl: task.telegramPostUrl,
      };
    } else {
      tasks[id] = { id, status: "error", error: "Download task not found" };
    }
  }

  safeJson(res, 200, { tasks });
});

// API: Start Download / Create Job
app.post(["/api/download", "/api/jobs"], async (req, res) => {
  const {
    url: rawUrl,
    type,
    quality,
    format,
    title,
    bdixFirstSpeed,
    trimStart,
    trimEnd,
    downloadSubtitles,
    subtitlesLang,
    embedSubtitles,
    audioBitrate,
    embedThumbnail,
    rateLimit,
    scheduledAt,
  } = req.body;

  if (!rawUrl) {
    return safeJson(res, 400, { error: "URL is required" });
  }

  const lowerRaw = typeof rawUrl === "string" ? rawUrl.toLowerCase() : "";
  if (
    isCookieData(rawUrl) ||
    lowerRaw.includes("curl.se") ||
    lowerRaw.includes("cookie_spec") ||
    (typeof rawUrl === "string" && rawUrl.trim().startsWith("#"))
  ) {
    return safeJson(res, 400, {
      error: "Cookie data or specification header detected instead of a video URL. Please add cookies via Settings → Site Cookies."
    });
  }

  let url = extractAndNormalizeUrl(rawUrl);
  if (!url) {
    return safeJson(res, 400, { error: "Valid video URL is required" });
  }
  url = await resolveCanonicalUrl(url);

  if (isProhibitedOrTestVideo(title, url)) {
    return safeJson(res, 400, {
      error: "এই টেস্ট ভিডিওটি (Test Rick Roll) প্ল্যাটফর্ম নীতি অনুযায়ী ডাউনলোড ও আপলোড নিষিদ্ধ করা হয়েছে।"
    });
  }

  const taskId = crypto.randomUUID();
  const fileExt = format || (type === "audio" ? "mp3" : "mp4");
  const tgCfg = getSavedTelegramConfig();
  const effectiveQuality = resolveEffectiveDownloadQuality(quality, {
    botPaused: Boolean(tgCfg.botPaused),
    autoSend: tgCfg.autoSend !== false,
    autoUploadQuality: tgCfg.autoUploadQuality,
  });
  const options: DownloadExtraOptions = {
    trimStart,
    trimEnd,
    downloadSubtitles,
    subtitlesLang,
    embedSubtitles,
    audioBitrate,
    embedThumbnail,
    rateLimit,
    scheduledAt,
  };

  // If scheduled in the future
  const schedTime = Number(scheduledAt);
  if (schedTime && schedTime > Date.now()) {
    const delayMs = schedTime - Date.now();
    const scheduledTask: ActiveTask = {
      id: taskId,
      url,
      title: title || "Scheduled Media",
      type: type || "video",
      quality: effectiveQuality,
      format: fileExt,
      status: "queued",
      progress: 0,
      speed: "Scheduled",
      downloadedSize: "0 MB",
      totalSize: "Scheduled",
      eta: `Starts in ${Math.ceil(delayMs / 60000)}m`,
      filename: title ? `${sanitizeFilename(title)}.${fileExt}` : undefined,
    };
    activeTasks.set(taskId, scheduledTask);

    const timer = setTimeout(() => {
      const current = activeTasks.get(taskId);
      if (current && current.status === "queued") {
        current.status = "downloading";
        current.speed = "Connecting...";
        current.progress = 1;
        executeDownloadTask(taskId, url, type || "video", effectiveQuality, format, title, bdixFirstSpeed !== false, options);
      }
    }, delayMs);
    scheduledTask.process = timer;

    return safeJson(res, 200, { id: taskId, jobId: taskId, status: "queued", scheduled: true });
  }

  executeDownloadTask(taskId, url, type || "video", effectiveQuality, format, title, bdixFirstSpeed !== false, options);
  safeJson(res, 200, { id: taskId, jobId: taskId, status: "downloading", quality: effectiveQuality });
});

// API: Local File Transcoder / Converter using FFmpeg
app.post("/api/convert-local", upload.single("file") as any, async (req, res) => {
  try {
    if (!req.file) {
      return safeJson(res, 400, { error: "No media file uploaded" });
    }

    const targetFormat = ((req.body.targetFormat as string) || "mp4").toLowerCase();
    const audioBitrate = ((req.body.audioBitrate as string) || "320k").toLowerCase();
    const jobId = crypto.randomUUID();
    const originalName = req.file.originalname || "media";
    const baseName = path.parse(originalName).name;
    const outputFilename = `${sanitizeFilename(baseName)}_converted.${targetFormat}`;
    const outputPath = path.join(TEMP_DIR, `convert_${jobId.slice(0, 8)}.${targetFormat}`);

    console.log(`[Transcoder] Converting local file: ${originalName} -> ${targetFormat} (${outputPath})`);

    const ffmpegArgs: string[] = ["-y", "-i", req.file.path];
    if (targetFormat === "mp3") {
      ffmpegArgs.push("-vn", "-b:a", audioBitrate);
    } else if (targetFormat === "wav") {
      ffmpegArgs.push("-vn", "-c:a", "pcm_s16le");
    } else if (targetFormat === "flac") {
      ffmpegArgs.push("-vn", "-c:a", "flac");
    } else if (targetFormat === "m4a" || targetFormat === "aac") {
      ffmpegArgs.push("-vn", "-c:a", "aac", "-b:a", audioBitrate);
    } else if (targetFormat === "gif") {
      ffmpegArgs.push("-vf", "fps=12,scale=480:-1:flags=lanczos");
    } else if (targetFormat === "webm") {
      ffmpegArgs.push("-c:v", "libvpx-vp9", "-b:v", "0", "-crf", "30", "-c:a", "libopus");
    } else {
      // Default: MP4 (H.264 + AAC)
      ffmpegArgs.push("-c:v", "libx264", "-preset", "fast", "-crf", "22", "-c:a", "aac", "-b:a", "192k");
    }
    ffmpegArgs.push(outputPath);

    const child = spawn("ffmpeg", ffmpegArgs);
    let stderr = "";
    child.stderr?.on("data", (d) => {
      stderr += d.toString();
    });

    child.on("close", (code) => {
      // Clean up uploaded input file
      try {
        if (req.file && fs.existsSync(req.file.path)) {
          fs.unlinkSync(req.file.path);
        }
      } catch (e) {}

      if (code === 0 && fs.existsSync(outputPath) && fs.statSync(outputPath).size > 0) {
        const stat = fs.statSync(outputPath);
        const task: ActiveTask = {
          id: jobId,
          url: "local-file-transcode",
          title: baseName,
          type: ["mp3", "wav", "flac", "m4a", "aac"].includes(targetFormat) ? "audio" : "video",
          quality: "converted",
          format: targetFormat,
          status: "completed",
          progress: 100,
          speed: "Done",
          downloadedSize: `${(stat.size / (1024 * 1024)).toFixed(1)} MB`,
          totalSize: `${(stat.size / (1024 * 1024)).toFixed(1)} MB`,
          eta: "00:00",
          filepath: outputPath,
          filePath: outputPath,
          filename: outputFilename,
          downloadUrl: `/api/jobs/${jobId}/file?filename=${encodeURIComponent(outputFilename)}`,
        };
        activeTasks.set(jobId, task);
        autoUploadCompletedTaskToTelegram(task);

        console.log(`[Transcoder] Successfully converted: ${outputFilename} (${stat.size} bytes)`);
        safeJson(res, 200, {
          success: true,
          jobId,
          filename: outputFilename,
          downloadUrl: `/api/jobs/${jobId}/file?filename=${encodeURIComponent(outputFilename)}`,
          fileSize: stat.size,
        });
      } else {
        console.warn(`[Transcoder] Conversion failed with code ${code}:`, stderr.slice(-300));
        safeJson(res, 500, { error: `Conversion failed: ${stderr.slice(-150) || 'Unknown ffmpeg error'}` });
      }
    });
  } catch (err: any) {
    console.error("[Transcoder] Exception:", err);
    safeJson(res, 500, { error: err?.message || "Failed to convert file" });
  }
});

// API: Batch Download (supports 1 Video 1 Download sequential queue)
app.post("/api/batch-download", async (req, res) => {
  const { items, concurrency, bdixFirstSpeed } = req.body;
  if (!Array.isArray(items) || items.length === 0) {
    return safeJson(res, 400, { error: "Items array is required" });
  }

  const requestedConcurrency = Math.max(1, Math.min(5, parseInt(concurrency, 10) || 1));
  maxBatchConcurrency = requestedConcurrency;

  const tasks: Array<{ id: string; taskId: string; status: string }> = [];
  for (const item of items) {
    const rawUrl = item.url;
    if (!rawUrl) continue;

    const lowerRaw = typeof rawUrl === "string" ? rawUrl.toLowerCase() : "";
    if (
      isCookieData(rawUrl) ||
      lowerRaw.includes("curl.se") ||
      lowerRaw.includes("cookie_spec") ||
      (typeof rawUrl === "string" && rawUrl.trim().startsWith("#"))
    ) {
      continue;
    }

    let url = extractAndNormalizeUrl(rawUrl);
    if (!url) continue;
    url = await resolveCanonicalUrl(url);

    if (isProhibitedOrTestVideo(item.title, url)) {
      console.log(`[Batch Download] Skipping prohibited/test video: ${item.title || url}`);
      continue;
    }

    const taskId = crypto.randomUUID();
    const tgCfg = getSavedTelegramConfig();
    const itemQuality = resolveEffectiveDownloadQuality(item.quality, {
      botPaused: Boolean(tgCfg.botPaused),
      autoSend: tgCfg.autoSend !== false,
      autoUploadQuality: tgCfg.autoUploadQuality,
    });

    const activeCount = Array.from(activeTasks.values()).filter(
      (t) => t.status === "downloading" || t.status === "processing"
    ).length;

    if (activeCount < maxBatchConcurrency) {
      console.log(`[Batch Download] Starting task immediately (concurrency ${maxBatchConcurrency}): ${taskId} (${item.title || url})`);
      executeDownloadTask(taskId, url, item.type || "video", itemQuality, item.format, item.title);
      tasks.push({ id: item.id, taskId, status: "downloading" });
    } else {
      console.log(`[Batch Download] Queuing task for sequential processing: ${taskId} (${item.title || url})`);
      const queuedTask: ActiveTask = {
        id: taskId,
        url,
        type: item.type || "video",
        quality: itemQuality,
        format: item.format || (item.type === "audio" ? "mp3" : "mp4"),
        title: item.title,
        status: "queued",
        progress: 0,
        speed: "Queued (Waiting for previous video...)",
        downloadedSize: "0 MB",
        totalSize: "In queue",
        eta: "--:--",
      };
      activeTasks.set(taskId, queuedTask);
      batchDownloadQueue.push({
        taskId,
        url,
        type: item.type || "video",
        quality: itemQuality,
        format: item.format,
        title: item.title,
        bdixSpeed: bdixFirstSpeed !== false,
      });
      tasks.push({ id: item.id, taskId, status: "queued" });
    }
  }

  safeJson(res, 200, { success: true, count: tasks.length, tasks, concurrency: maxBatchConcurrency });
});

// ==========================================
// BATCH TASK SCHEDULER SYSTEM
// ==========================================
const SCHEDULED_BATCHES_PATH = path.join(process.cwd(), "scheduled_batches.json");
const SCHEDULED_BATCHES_TMP_PATH = path.join(process.cwd(), "tmp", "scheduled_batches.json");

interface ScheduledBatchRecord {
  id: string;
  name: string;
  scheduledTime: string; // ISO 8601 string
  status: 'pending' | 'running' | 'completed' | 'cancelled' | 'failed';
  items: Array<{
    id: string;
    url: string;
    title?: string;
    type?: string;
    quality?: string;
    format?: string;
  }>;
  concurrency: number;
  autoSendTelegram?: boolean;
  autoSaveToDownloads?: boolean;
  createdAt: string;
  startedAt?: string;
  completedAt?: string;
  error?: string;
  executedTaskIds?: string[];
}

function getScheduledBatches(): ScheduledBatchRecord[] {
  try {
    if (fs.existsSync(SCHEDULED_BATCHES_PATH)) {
      return JSON.parse(fs.readFileSync(SCHEDULED_BATCHES_PATH, "utf-8"));
    }
    if (fs.existsSync(SCHEDULED_BATCHES_TMP_PATH)) {
      return JSON.parse(fs.readFileSync(SCHEDULED_BATCHES_TMP_PATH, "utf-8"));
    }
  } catch (e) {
    console.warn("[Batch Scheduler] Could not read scheduled batches:", e);
  }
  return [];
}

function saveScheduledBatches(batches: ScheduledBatchRecord[]) {
  try {
    const data = JSON.stringify(batches, null, 2);
    fs.writeFileSync(SCHEDULED_BATCHES_PATH, data, "utf-8");
    try {
      fs.writeFileSync(SCHEDULED_BATCHES_TMP_PATH, data, "utf-8");
    } catch {}
  } catch (e) {
    console.error("[Batch Scheduler] Failed to save scheduled batches:", e);
  }
}

async function triggerScheduledBatchExecution(batch: ScheduledBatchRecord): Promise<{ success: boolean; startedTasks: number }> {
  try {
    console.log(`[Batch Scheduler] ⏰ TRIGGERING scheduled batch: "${batch.name}" (ID: ${batch.id}) with ${batch.items.length} items...`);
    batch.status = "running";
    batch.startedAt = new Date().toISOString();
    batch.executedTaskIds = [];

    const requestedConcurrency = Math.max(1, Math.min(5, batch.concurrency || 1));
    maxBatchConcurrency = requestedConcurrency;

    for (const item of batch.items) {
      const rawUrl = item.url;
      if (!rawUrl) continue;

      let url = extractAndNormalizeUrl(rawUrl);
      if (!url) continue;
      url = await resolveCanonicalUrl(url);

      if (isProhibitedOrTestVideo(item.title, url)) {
        console.log(`[Batch Scheduler] Skipping prohibited/test video: ${item.title || url}`);
        continue;
      }

      const taskId = crypto.randomUUID();
      batch.executedTaskIds.push(taskId);
      const tgCfg = getSavedTelegramConfig();
      const schedQuality = resolveEffectiveDownloadQuality(item.quality, {
        botPaused: Boolean(tgCfg.botPaused),
        autoSend: batch.autoSendTelegram !== false && tgCfg.autoSend !== false,
        autoUploadQuality: tgCfg.autoUploadQuality,
      });

      const activeCount = Array.from(activeTasks.values()).filter(
        (t) => t.status === "downloading" || t.status === "processing"
      ).length;

      if (activeCount < maxBatchConcurrency) {
        console.log(`[Batch Scheduler] Starting scheduled task immediately: ${taskId} (${item.title || url})`);
        executeDownloadTask(taskId, url, item.type || "video", schedQuality, item.format, item.title);
      } else {
        console.log(`[Batch Scheduler] Queuing scheduled task for sequential processing: ${taskId} (${item.title || url})`);
        const queuedTask: ActiveTask = {
          id: taskId,
          url,
          type: item.type || "video",
          quality: schedQuality,
          format: item.format || (item.type === "audio" ? "mp3" : "mp4"),
          title: item.title,
          status: "queued",
          progress: 0,
          speed: "Queued by Scheduler (Waiting for slot...)",
          downloadedSize: "0 MB",
          totalSize: "In queue",
          eta: "--:--",
        };
        activeTasks.set(taskId, queuedTask);
        batchDownloadQueue.push({
          taskId,
          url,
          type: item.type || "video",
          quality: schedQuality,
          format: item.format,
          title: item.title,
          bdixSpeed: true,
        });
      }
    }

    // Save updated status
    const all = getScheduledBatches();
    const idx = all.findIndex((b) => b.id === batch.id);
    if (idx !== -1) {
      all[idx] = batch;
      saveScheduledBatches(all);
    }
    return { success: true, startedTasks: batch.executedTaskIds.length };
  } catch (err: any) {
    console.error(`[Batch Scheduler] Error triggering batch ${batch.id}:`, err);
    batch.status = "failed";
    batch.error = err?.message || "Failed to trigger batch";
    const all = getScheduledBatches();
    const idx = all.findIndex((b) => b.id === batch.id);
    if (idx !== -1) {
      all[idx] = batch;
      saveScheduledBatches(all);
    }
    return { success: false, startedTasks: 0 };
  }
}

// Background scheduler tick running every 4 seconds
setInterval(() => {
  try {
    const batches = getScheduledBatches();
    const now = Date.now();
    let changed = false;

    for (const b of batches) {
      if (b.status === "pending") {
        const scheduleMs = new Date(b.scheduledTime).getTime();
        if (!isNaN(scheduleMs) && scheduleMs <= now) {
          triggerScheduledBatchExecution(b);
        }
      } else if (b.status === "running" && Array.isArray(b.executedTaskIds) && b.executedTaskIds.length > 0) {
        const allDone = b.executedTaskIds.every((tid) => {
          const t = activeTasks.get(tid);
          return t && (t.status === "completed" || t.status === "error" || t.status === "cancelled");
        });
        if (allDone) {
          b.status = "completed";
          b.completedAt = new Date().toISOString();
          changed = true;
          console.log(`[Batch Scheduler] ✓ Scheduled batch completed: "${b.name}" (ID: ${b.id})`);
        }
      }
    }

    if (changed) {
      saveScheduledBatches(batches);
    }
  } catch (err) {
    // ignore polling error
  }
}, 4000);

// API: List Scheduled Batches
app.get("/api/scheduled-batches", (req, res) => {
  const batches = getScheduledBatches();
  safeJson(res, 200, { success: true, batches });
});

// API: Create Scheduled Batch
app.post("/api/scheduled-batches", (req, res) => {
  const { name, scheduledTime, items, concurrency, autoSendTelegram, autoSaveToDownloads } = req.body;
  
  if (!scheduledTime) {
    return safeJson(res, 400, { error: "scheduledTime (ISO timestamp or Date string) is required" });
  }

  const scheduleDate = new Date(scheduledTime);
  if (isNaN(scheduleDate.getTime())) {
    return safeJson(res, 400, { error: "Invalid scheduledTime format" });
  }

  if (!Array.isArray(items) || items.length === 0) {
    return safeJson(res, 400, { error: "items array with at least 1 video URL is required" });
  }

  const validItems = items.filter((i) => i && typeof i.url === "string" && i.url.trim().length > 0);
  if (validItems.length === 0) {
    return safeJson(res, 400, { error: "No valid video URLs found in items" });
  }

  const batchId = `sched_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const newBatch: ScheduledBatchRecord = {
    id: batchId,
    name: (name && name.trim()) || `Batch Schedule (${validItems.length} videos)`,
    scheduledTime: scheduleDate.toISOString(),
    status: "pending",
    items: validItems.map((i) => ({
      id: i.id || crypto.randomUUID(),
      url: i.url.trim(),
      title: i.title,
      type: i.type || "video",
      quality: i.quality || "best",
      format: i.format || "mp4",
    })),
    concurrency: Math.max(1, Math.min(5, parseInt(concurrency, 10) || 1)),
    autoSendTelegram: !!autoSendTelegram,
    autoSaveToDownloads: !!autoSaveToDownloads,
    createdAt: new Date().toISOString(),
  };

  const existing = getScheduledBatches();
  existing.unshift(newBatch);
  saveScheduledBatches(existing);

  console.log(`[Batch Scheduler] Created scheduled batch: "${newBatch.name}" for ${newBatch.scheduledTime} (${newBatch.items.length} items)`);
  safeJson(res, 201, { success: true, batch: newBatch });
});

// API: Delete / Cancel Scheduled Batch
app.delete("/api/scheduled-batches/:id", (req, res) => {
  const { id } = req.params;
  const existing = getScheduledBatches();
  const target = existing.find((b) => b.id === id);

  if (!target) {
    return safeJson(res, 404, { error: "Scheduled batch not found" });
  }

  if (target.status === "pending") {
    target.status = "cancelled";
  }

  const filtered = existing.filter((b) => b.id !== id);
  saveScheduledBatches(filtered);

  console.log(`[Batch Scheduler] Cancelled and removed scheduled batch ${id}`);
  safeJson(res, 200, { success: true, message: "Scheduled batch removed" });
});

// API: Trigger Scheduled Batch Immediately
app.post("/api/scheduled-batches/:id/run-now", async (req, res) => {
  const { id } = req.params;
  const existing = getScheduledBatches();
  const target = existing.find((b) => b.id === id);

  if (!target) {
    return safeJson(res, 404, { error: "Scheduled batch not found" });
  }

  const result = await triggerScheduledBatchExecution(target);
  safeJson(res, 200, { success: result.success, startedTasks: result.startedTasks, batch: target });
});

// API: Update Scheduled Batch
app.put("/api/scheduled-batches/:id", (req, res) => {
  const { id } = req.params;
  const { name, scheduledTime, concurrency, autoSendTelegram, autoSaveToDownloads } = req.body;
  const existing = getScheduledBatches();
  const target = existing.find((b) => b.id === id);

  if (!target) {
    return safeJson(res, 404, { error: "Scheduled batch not found" });
  }

  if (scheduledTime) {
    const d = new Date(scheduledTime);
    if (!isNaN(d.getTime())) {
      target.scheduledTime = d.toISOString();
      if (target.status === "cancelled" || target.status === "failed") {
        target.status = "pending";
      }
    }
  }

  if (name && typeof name === "string") {
    target.name = name.trim();
  }

  if (concurrency) {
    target.concurrency = Math.max(1, Math.min(5, parseInt(concurrency, 10) || 1));
  }

  if (autoSendTelegram !== undefined) {
    target.autoSendTelegram = !!autoSendTelegram;
  }

  if (autoSaveToDownloads !== undefined) {
    target.autoSaveToDownloads = !!autoSaveToDownloads;
  }

  saveScheduledBatches(existing);
  safeJson(res, 200, { success: true, batch: target });
});

// ==========================================
// AUTONOMOUS DOMAIN VIDEO CRAWLER & AUTO-POSTER SYSTEM
// ==========================================
const DOMAIN_WATCHERS_PATH = path.join(process.cwd(), "domain_watchers_permanent.json");
const DOMAIN_WATCHERS_TMP_PATH = path.join(process.cwd(), "tmp", "domain_watchers_permanent.json");

interface CrawledVideoResult {
  url: string;
  title: string;
  thumbnail?: string;
  duration?: string;
  source: string;
  type: 'direct' | 'embed' | 'platform';
  country?: string;
  period?: string;
}

interface DiscoveredVideoItem {
  url: string;
  title: string;
  foundAt: string;
  status: 'discovered' | 'queued' | 'downloading' | 'completed' | 'posted' | 'failed';
  taskId?: string;
  channelPostUrl?: string;
  error?: string;
  fileSizeMb?: number;
}

interface DomainWatcherRecord {
  id: string;
  name: string;
  domainUrl: string;
  isApprovedDomain?: boolean;
  userAuthorized?: boolean;
  autoMirrorUpdate?: boolean;
  resolvedMirror?: string;
  intervalMinutes: number;
  autoDownload: boolean;
  autoPostTelegram: boolean;
  quality?: string;
  oneVideoOneUpload?: boolean;
  targetChats?: string[];
  maxVideosPerScan: number;
  status: 'active' | 'paused' | 'running';
  lastScanAt?: string;
  nextScanAt?: string;
  updatedAt?: string;
  totalDiscovered: number;
  totalDownloaded: number;
  totalPosted: number;
  processedUrls: string[];
  discoveredItems: DiscoveredVideoItem[];
  createdAt: string;
}

const XHAMSTER_MIRRORS = [
  "xhamster.com",
  "xhamster.desi",
  "xhamster2.com",
  "xhamster3.com",
  "xhamster.one",
  "xhamster43.com",
  "xhamster44.com",
  "xhvideotape.com",
];

function isPreApprovedDomain(urlOrHostname: string): boolean {
  try {
    const raw = urlOrHostname.includes("://") ? urlOrHostname : `https://${urlOrHostname}`;
    const host = new URL(raw).hostname.toLowerCase().replace(/^www\./, '');
    return (
      host === "xhamster.com" ||
      host.endsWith(".xhamster.com") ||
      host === "xhvideotape.com" ||
      host.endsWith(".xhvideotape.com") ||
      host === "xhamsterlive.com" ||
      host.endsWith(".xhamsterlive.com") ||
      host === "xhamster.one" ||
      host.endsWith(".xhamster.one") ||
      host === "xhamster.desi" ||
      host.endsWith(".xhamster.desi") ||
      host === "xhamster2.com" ||
      host.endsWith(".xhamster2.com") ||
      host === "xhamster3.com" ||
      host.endsWith(".xhamster3.com") ||
      host === "xhamster43.com" ||
      host.endsWith(".xhamster43.com") ||
      host === "xhamster44.com" ||
      host.endsWith(".xhamster44.com")
    );
  } catch {
    return false;
  }
}

function isSameDomainOrAllowed(candidateUrl: string, baseDomainUrl: string): boolean {
  try {
    const baseRaw = baseDomainUrl.includes("://") ? baseDomainUrl : `https://${baseDomainUrl}`;
    const baseHost = new URL(baseRaw).hostname.toLowerCase().replace(/^www\./, '');
    const candHost = new URL(candidateUrl).hostname.toLowerCase().replace(/^www\./, '');

    // If target domain is xhamster, candidate must be xhamster or official mirror
    if (isPreApprovedDomain(baseHost)) {
      return isPreApprovedDomain(candHost);
    }

    return candHost === baseHost || candHost.endsWith('.' + baseHost);
  } catch {
    return false;
  }
}

function getDomainWatchers(): DomainWatcherRecord[] {
  try {
    if (fs.existsSync(DOMAIN_WATCHERS_PATH)) {
      const list = JSON.parse(fs.readFileSync(DOMAIN_WATCHERS_PATH, "utf-8"));
      if (Array.isArray(list)) {
        return list.map((w: DomainWatcherRecord) => ({
          ...w,
          quality: normalizeAutoDomainQuality(w.quality, w.autoPostTelegram !== false ? "360p" : "best"),
          isApprovedDomain: isPreApprovedDomain(w.domainUrl),
          userAuthorized: w.userAuthorized ?? isPreApprovedDomain(w.domainUrl),
        }));
      }
    }
    if (fs.existsSync(DOMAIN_WATCHERS_TMP_PATH)) {
      const list = JSON.parse(fs.readFileSync(DOMAIN_WATCHERS_TMP_PATH, "utf-8"));
      if (Array.isArray(list)) {
        return list.map((w: DomainWatcherRecord) => ({
          ...w,
          quality: normalizeAutoDomainQuality(w.quality, w.autoPostTelegram !== false ? "360p" : "best"),
          isApprovedDomain: isPreApprovedDomain(w.domainUrl),
          userAuthorized: w.userAuthorized ?? isPreApprovedDomain(w.domainUrl),
        }));
      }
    }
  } catch (e) {
    console.warn("[Domain Watcher] Error reading watchers:", e);
  }
  return [];
}

// Real-time Server-Sent Events (SSE) hub for Auto Domain & Live Speed updates
interface CrawlerRealtimeEvent {
  id: string;
  type: 'scan_start' | 'scan_complete' | 'mirror_updated' | 'watcher_updated' | 'download_started' | 'system';
  watcherId?: string;
  watcherName?: string;
  domainUrl?: string;
  message: string;
  timestamp: string;
}

const crawlerSseClients = new Set<express.Response>();
const crawlerRealtimeLogs: CrawlerRealtimeEvent[] = [];

function broadcastCrawlerEvent(eventName: string, data: any) {
  if (crawlerSseClients.size === 0) return;
  const payload = `event: ${eventName}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const client of crawlerSseClients) {
    try {
      client.write(payload);
    } catch {
      crawlerSseClients.delete(client);
    }
  }
}

function pushRealtimeActivity(
  type: CrawlerRealtimeEvent['type'],
  message: string,
  meta?: { watcherId?: string; watcherName?: string; domainUrl?: string }
) {
  const evt: CrawlerRealtimeEvent = {
    id: `evt_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    type,
    watcherId: meta?.watcherId,
    watcherName: meta?.watcherName,
    domainUrl: meta?.domainUrl,
    message,
    timestamp: new Date().toISOString(),
  };
  crawlerRealtimeLogs.unshift(evt);
  if (crawlerRealtimeLogs.length > 50) {
    crawlerRealtimeLogs.length = 50;
  }
  broadcastCrawlerEvent("watcher:activity", evt);
}

function saveDomainWatchers(watchers: DomainWatcherRecord[]) {
  try {
    const data = JSON.stringify(watchers, null, 2);
    fs.writeFileSync(DOMAIN_WATCHERS_PATH, data, "utf-8");
    try {
      if (!fs.existsSync(path.dirname(DOMAIN_WATCHERS_TMP_PATH))) {
        fs.mkdirSync(path.dirname(DOMAIN_WATCHERS_TMP_PATH), { recursive: true });
      }
      fs.writeFileSync(DOMAIN_WATCHERS_TMP_PATH, data, "utf-8");
    } catch {}
    broadcastCrawlerEvent("watchers:sync", { watchers });
  } catch (e) {
    console.error("[Domain Watcher] Failed to save watchers:", e);
  }
}

async function crawlWebsiteForVideos(
  rawDomainOrUrl: string,
  maxItems: number = 30,
  page: number = 1,
  period: string = "all",
  country: string = "all"
): Promise<{
  success: boolean;
  domainUrl: string;
  pageTitle?: string;
  totalFound: number;
  videos: CrawledVideoResult[];
  isApprovedDomain: boolean;
  page: number;
  hasNextPage: boolean;
  period?: string;
  country?: string;
  mirrorUpdatedFrom?: string;
  error?: string;
}> {
  let targetUrl = rawDomainOrUrl.trim();
  if (!targetUrl.startsWith("http://") && !targetUrl.startsWith("https://")) {
    targetUrl = "https://" + targetUrl;
  }

  let parsedUrl: URL;
  try {
    parsedUrl = new URL(targetUrl);
  } catch (err: any) {
    return {
      success: false,
      domainUrl: rawDomainOrUrl,
      totalFound: 0,
      videos: [],
      isApprovedDomain: false,
      page: 1,
      hasNextPage: false,
      error: "সঠিক ডোমেইন বা ওয়েবসাইট URL প্রদান করুন (e.g. xhamster.com/videos বা xhamster.com/video)"
    };
  }

  const isXHamster = isPreApprovedDomain(parsedUrl.hostname);

  // Country Query Mapper (Bangladesh, India, Nepal, South Asia)
  let countryQuery = "";
  if (country === "bangladesh") countryQuery = "bangladesh";
  else if (country === "india") countryQuery = "indian";
  else if (country === "nepal") countryQuery = "nepal";
  else if (country === "south_asia") countryQuery = "desi";

  // Period Parameter Mapper (1 day to 365 days)
  let periodParam = "";
  if (period === "1day") periodParam = "daily";
  else if (period === "7days") periodParam = "weekly";
  else if (period === "30days") periodParam = "monthly";
  else if (period === "90days") periodParam = "3months";
  else if (period === "180days") periodParam = "6months";
  else if (period === "365days") periodParam = "yearly";

  // If a country filter is selected and target is generic videos URL, redirect to search for that country
  if (isXHamster && countryQuery) {
    const isGeneralPath = !parsedUrl.pathname || parsedUrl.pathname === "/" || parsedUrl.pathname === "/videos" || parsedUrl.pathname === "/video";
    if (isGeneralPath) {
      targetUrl = `https://${parsedUrl.hostname}/search/${countryQuery}`;
      parsedUrl = new URL(targetUrl);
    }
  }

  if (periodParam) {
    parsedUrl.searchParams.set("period", periodParam);
    targetUrl = parsedUrl.toString();
  }

  const results: CrawledVideoResult[] = [];
  const seenUrls = new Set<string>();

  const addVideo = (v: CrawledVideoResult) => {
    if (!v.url || seenUrls.has(v.url)) return;
    // Strict Domain Scope Check: Discard external ads, trackers, and popup links
    if (!isSameDomainOrAllowed(v.url, targetUrl)) {
      return;
    }
    seenUrls.add(v.url);

    // Auto-detect country tag
    const lowerTitle = (v.title || "").toLowerCase();
    const lowerUrl = (v.url || "").toLowerCase();
    let detectedCountry: string | undefined = country && country !== "all" ? country : undefined;
    if (lowerTitle.includes("bangla") || lowerTitle.includes("bangladesh") || lowerUrl.includes("bangla") || lowerUrl.includes("bangladesh")) {
      detectedCountry = "bangladesh";
    } else if (lowerTitle.includes("nepal") || lowerTitle.includes("nepali") || lowerUrl.includes("nepal")) {
      detectedCountry = "nepal";
    } else if (lowerTitle.includes("india") || lowerTitle.includes("indian") || lowerTitle.includes("desi") || lowerTitle.includes("hindi") || lowerUrl.includes("indian") || lowerUrl.includes("desi")) {
      detectedCountry = "india";
    }

    v.country = detectedCountry;
    v.period = period || "all";

    // Proxy thumbnail to bypass CDN hotlink 403 Forbidden
    if (v.thumbnail && !v.thumbnail.startsWith("/api/proxy-image")) {
      v.thumbnail = `/api/proxy-image?url=${encodeURIComponent(v.thumbnail)}`;
    }

    results.push(v);
  };

  let pageTitle = isXHamster ? "xHamster Videos" : parsedUrl.hostname;
  if (country === "bangladesh") pageTitle = "Bangladesh Videos (বাংলাদেশ)";
  else if (country === "india") pageTitle = "India Videos (ভারত)";
  else if (country === "nepal") pageTitle = "Nepal Videos (নেপাল)";
  else if (country === "south_asia") pageTitle = "South Asia (BD + IN + NP)";

  // DEDICATED XHAMSTER DEEP CRAWLER WITH UNLIMITED MULTI-PAGE SUPPORT
  // Handles xhamster.com, /video, /videos, /videos/2, /videos/3..., /categories/.../N, /search/...?page=N
  if (isXHamster) {
    const originalHost = parsedUrl.hostname.toLowerCase().replace(/^www\./, '');
    const candidateHosts = [
      parsedUrl.hostname,
      ...XHAMSTER_MIRRORS.filter((m) => m !== originalHost),
    ];

    let mirrorUpdatedFrom: string | undefined;

    for (const candidateHost of candidateHosts) {
      let crawlUrl = targetUrl;
      const cleanPath = parsedUrl.pathname.replace(/\/+$/, "");
      if (!cleanPath || cleanPath === "/" || cleanPath === "/video" || cleanPath === "/videos") {
        crawlUrl = page > 1 ? `https://${candidateHost}/videos/${page}` : `https://${candidateHost}/videos`;
      } else {
        const parts = cleanPath.split("/").filter(Boolean);
        const last = parts[parts.length - 1];
        if (/^\d+$/.test(last)) {
          parts[parts.length - 1] = page.toString();
          crawlUrl = `https://${candidateHost}/${parts.join("/")}`;
        } else {
          crawlUrl = page > 1 ? `https://${candidateHost}${cleanPath}/${page}` : `https://${candidateHost}${cleanPath}`;
        }
      }
      if (parsedUrl.search) {
        try {
          const u = new URL(crawlUrl);
          parsedUrl.searchParams.forEach((v, k) => u.searchParams.set(k, v));
          if (page > 1) u.searchParams.set("page", page.toString());
          crawlUrl = u.toString();
        } catch {}
      }

      try {
        const response = await fetch(crawlUrl, {
          headers: {
            "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
            "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8",
            "Accept-Language": "en-US,en;q=0.9",
            "Cache-Control": "no-cache",
          },
          signal: AbortSignal.timeout(12000),
        });

        const html = await response.text();
        if (html && html.length > 500) {
          const titleMatch = html.match(/<title[^>]*>([^<]+)<\/title>/i);
          if (titleMatch && titleMatch[1] && !titleMatch[1].toLowerCase().includes("not found")) {
            pageTitle = titleMatch[1].trim();
          } else {
            pageTitle = page > 1 ? `xHamster Videos - Page ${page}` : "xHamster Video Collection";
          }

          // Regex for xhamster video links: /videos/slug-xhXXXXXX or /video/XXXXXX
          const linkRegex = /<a[^>]+href=["']((?:https?:\/\/(?:[a-zA-Z0-9-]+\.)?xhamster[0-9]*\.[a-z]+)?\/videos\/([a-zA-Z0-9_-]+-xh([a-zA-Z0-9]+))|(?:\/video\/[a-zA-Z0-9]+))["'][^>]*>(.*?)<\/a>/gis;
          let match;
          while ((match = linkRegex.exec(html)) !== null) {
            const rawHref = match[1];
            const fullUrl = rawHref.startsWith("http") ? rawHref : `https://${candidateHost}${rawHref}`;
            if (seenUrls.has(fullUrl)) continue;

            const inner = match[4] || "";
            let title = "";
            const tMatch = inner.match(/alt=["']([^"']+)["']/i) || inner.match(/title=["']([^"']+)["']/i);
            if (tMatch && tMatch[1]) {
              title = tMatch[1].trim();
            }
            if (!title && match[2]) {
              title = match[2].replace(/-xh[a-zA-Z0-9]+$/, "").replace(/[-_]/g, " ");
              title = title.charAt(0).toUpperCase() + title.slice(1);
            }

            let thumbnail = "";
            const thumbMatch = inner.match(/src=["']([^"']+\.(?:webp|jpg|jpeg|png)[^"']*)["']/i) ||
                               inner.match(/data-src=["']([^"']+\.(?:webp|jpg|jpeg|png)[^"']*)["']/i);
            if (thumbMatch && thumbMatch[1]) {
              thumbnail = thumbMatch[1];
            }

            let duration = "";
            const durMatch = inner.match(/(\d{1,2}:\d{2}(?::\d{2})?)/);
            if (durMatch) {
              duration = durMatch[1];
            }

            addVideo({
              url: fullUrl,
              title: title || `xHamster Video ${results.length + 1}`,
              thumbnail: thumbnail || undefined,
              duration: duration || undefined,
              source: candidateHost,
              type: 'platform',
            });

            if (results.length >= maxItems) break;
          }

          // Secondary fallback search inside JSON-LD or script data
          if (results.length < maxItems) {
            const scriptMatches = html.matchAll(/https?:\/\/[a-zA-Z0-9-.]*xhamster[0-9]*\.[a-z]+\/videos\/[a-zA-Z0-9_-]+-xh[a-zA-Z0-9]+/gi);
            for (const s of scriptMatches) {
              const u = s[0];
              if (!seenUrls.has(u)) {
                addVideo({
                  url: u,
                  title: `${pageTitle} - Clip ${results.length + 1}`,
                  source: candidateHost,
                  type: 'platform',
                });
              }
              if (results.length >= maxItems) break;
            }
          }

          if (results.length > 0) {
            if (candidateHost !== parsedUrl.hostname) {
              mirrorUpdatedFrom = parsedUrl.hostname;
              targetUrl = `https://${candidateHost}${parsedUrl.pathname}${parsedUrl.search}`;
              console.log(`[Auto Domain Mirror] Switched from ${parsedUrl.hostname} -> ${candidateHost} (${results.length} videos)`);
            }
            break;
          }
        }
      } catch (err: any) {
        console.warn(`[xHamster Crawler] HTML scrape error for ${candidateHost}:`, err.message);
      }
    }
    if (mirrorUpdatedFrom) {
      (results as any).__mirrorUpdatedFrom = mirrorUpdatedFrom;
    }
  }

  // GENERAL FALLBACK CRAWLER (For other user-authorized domains with multi-page support)
  if (results.length < maxItems && !isXHamster) {
    let generalCrawlUrl = targetUrl;
    try {
      const u = new URL(targetUrl);
      if (page > 1) {
        u.searchParams.set("page", page.toString());
        u.searchParams.set("p", page.toString());
      }
      generalCrawlUrl = u.toString();
    } catch {}

    // Method 1: yt-dlp flat-playlist extraction with pagination offset
    try {
      const playlistStart = (page - 1) * maxItems + 1;
      const playlistEnd = page * maxItems;
      const cmd = `${resolvedYtDlpPath} --flat-playlist --dump-single-json --playlist-start ${playlistStart} --playlist-end ${playlistEnd} --no-warnings --no-check-certificates "${generalCrawlUrl}"`;
      const ytdlOut = execSync(cmd, { timeout: 15000, maxBuffer: 10 * 1024 * 1024 }).toString();
      const parsed = JSON.parse(ytdlOut);
      if (parsed.title) pageTitle = parsed.title;

      if (Array.isArray(parsed.entries) && parsed.entries.length > 0) {
        for (const entry of parsed.entries) {
          if (!entry) continue;
          const vUrl = entry.url || entry.webpage_url || (entry.id ? `https://www.youtube.com/watch?v=${entry.id}` : null);
          if (vUrl && !seenUrls.has(vUrl)) {
            let durationStr: string | undefined;
            if (entry.duration) {
              const m = Math.floor(entry.duration / 60);
              const s = Math.floor(entry.duration % 60);
              durationStr = `${m}:${s < 10 ? '0' : ''}${s}`;
            }
            addVideo({
              url: vUrl,
              title: entry.title || `Video from ${parsedUrl.hostname}`,
              thumbnail: entry.thumbnail || entry.thumbnails?.[0]?.url,
              duration: durationStr,
              source: parsedUrl.hostname,
              type: 'platform',
            });
          }
          if (results.length >= maxItems) break;
        }
      } else if (parsed.url || parsed.webpage_url) {
        addVideo({
          url: parsed.url || parsed.webpage_url,
          title: parsed.title || `Video from ${parsedUrl.hostname}`,
          thumbnail: parsed.thumbnail,
          source: parsedUrl.hostname,
          type: 'platform',
        });
      }
    } catch {}

    // Method 2: HTML Crawl with strict domain scoping
    if (results.length < maxItems) {
      try {
        const response = await fetch(generalCrawlUrl, {
          headers: {
            "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
            "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
          },
          signal: AbortSignal.timeout(12000),
        });

        if (response.ok) {
          const html = await response.text();
          const titleMatch = html.match(/<title[^>]*>([^<]+)<\/title>/i);
          if (titleMatch && titleMatch[1]) {
            pageTitle = titleMatch[1].trim();
          }

          // Direct <video> and <source> tags
          const videoSrcMatches = html.matchAll(/<(?:video|source)\s+[^>]*src=["']([^"']+)["']/gi);
          for (const match of videoSrcMatches) {
            const src = match[1]?.trim();
            if (src && !src.startsWith("blob:") && !src.startsWith("data:")) {
              try {
                const fullUrl = new URL(src, targetUrl).href;
                addVideo({
                  url: fullUrl,
                  title: `${pageTitle} - Stream ${results.length + 1}`,
                  source: parsedUrl.hostname,
                  type: 'direct',
                });
              } catch {}
            }
            if (results.length >= maxItems) break;
          }

          // Anchor <a> tags strictly belonging to the same domain
          const anchorMatches = html.matchAll(/<a\s+[^>]*href=["']([^"']+)["'][^>]*>(.*?)<\/a>/gis);
          for (const match of anchorMatches) {
            const href = match[1]?.trim();
            const linkText = (match[2] || "").replace(/<[^>]+>/g, "").trim();
            if (href && !href.startsWith("#") && !href.startsWith("javascript:")) {
              try {
                const fullUrl = new URL(href, targetUrl).href;
                const lUrl = fullUrl.toLowerCase();
                const isMediaExt = /\.(mp4|m3u8|webm|mkv|mov)(\?.*)?$/i.test(lUrl);
                const isVideoPath = /\/(videos?|watch|reel|clip|play|movie|v)\//i.test(lUrl);
                if (isMediaExt || isVideoPath) {
                  addVideo({
                    url: fullUrl,
                    title: linkText && linkText.length > 3 && linkText.length < 150 ? linkText : `${pageTitle} - Video ${results.length + 1}`,
                    source: parsedUrl.hostname,
                    type: isMediaExt ? 'direct' : 'platform',
                  });
                }
              } catch {}
            }
            if (results.length >= maxItems) break;
          }
        }
      } catch (e: any) {
        console.warn(`[Domain Crawler] HTML Fetch warning for ${targetUrl}:`, e.message);
      }
    }
  }

  return {
    success: results.length > 0,
    domainUrl: targetUrl,
    pageTitle,
    totalFound: results.length,
    videos: results.slice(0, maxItems),
    isApprovedDomain: isXHamster,
    page,
    hasNextPage: results.length >= 8,
    period: period !== "all" ? period : undefined,
    country: country !== "all" ? country : undefined,
    mirrorUpdatedFrom: (results as any).__mirrorUpdatedFrom,
    error: results.length === 0 ? "এই পেজে কোনো ভিডিও লিংক পাওয়া যায়নি।" : undefined,
  };
}

async function triggerDomainWatcherScan(watcher: DomainWatcherRecord): Promise<{
  success: boolean;
  newVideosFound: number;
  startedTasks: number;
  blockedDueToPermission?: boolean;
  videos: CrawledVideoResult[];
}> {
  console.log(`[Domain Watcher] Scanning domain "${watcher.domainUrl}" (Watcher: ${watcher.name})...`);
  watcher.status = 'running';
  saveDomainWatchers(getDomainWatchers().map(w => w.id === watcher.id ? watcher : w));
  pushRealtimeActivity('scan_start', `স্ক্যান শুরু হয়েছে: ${watcher.name}`, {
    watcherId: watcher.id,
    watcherName: watcher.name,
    domainUrl: watcher.domainUrl,
  });

  const crawlRes = await crawlWebsiteForVideos(watcher.domainUrl, watcher.maxVideosPerScan || 15);
  const foundVideos = crawlRes.videos;

  // Auto Mirror Domain Update: if primary domain failed/blocked and a working mirror succeeded, update watcher.domainUrl
  if (crawlRes.mirrorUpdatedFrom && watcher.autoMirrorUpdate !== false && crawlRes.domainUrl) {
    try {
      const mirrorHost = new URL(crawlRes.domainUrl).hostname;
      watcher.domainUrl = crawlRes.domainUrl;
      watcher.resolvedMirror = mirrorHost;
      watcher.updatedAt = new Date().toISOString();
      console.log(`[Auto Domain Update] Watcher "${watcher.name}" domain auto-updated to working mirror: ${mirrorHost}`);
      pushRealtimeActivity(
        'mirror_updated',
        `অটো মিরর আপডেট: ${crawlRes.mirrorUpdatedFrom} → ${mirrorHost}`,
        { watcherId: watcher.id, watcherName: watcher.name, domainUrl: watcher.domainUrl }
      );
    } catch {}
  }

  if (!watcher.processedUrls) watcher.processedUrls = [];
  if (!watcher.discoveredItems) watcher.discoveredItems = [];

  let newCount = 0;
  let startedTasks = 0;

  // PERMISSION CHECK:
  // "অনুমতি ছাড়া ডোমেইন দিয়ে আপলোড করতে পারবে না"
  // xhamster.com is pre-approved. Any other domain REQUIRES watcher.userAuthorized === true.
  const isApproved = isPreApprovedDomain(watcher.domainUrl) || Boolean(watcher.userAuthorized);
  let blockedDueToPermission = false;

  for (const v of foundVideos) {
    if (!watcher.processedUrls.includes(v.url)) {
      newCount++;
      watcher.processedUrls.push(v.url);

      // If domain is NOT approved and user has not granted explicit permission:
      // Block auto-download and auto-upload! Also respect Master Bot Pause switch.
      const botCfg = getSavedTelegramConfig();
      const shouldAutoDownload = watcher.autoDownload && isApproved && !botCfg.botPaused;
      if (watcher.autoDownload && !isApproved) {
        blockedDueToPermission = true;
      }

      const discItem: DiscoveredVideoItem = {
        url: v.url,
        title: v.title,
        foundAt: new Date().toISOString(),
        status: shouldAutoDownload ? 'downloading' : 'discovered',
      };

      if (shouldAutoDownload) {
        const taskId = `crawl_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
        discItem.taskId = taskId;

        const isOneByOne = watcher.oneVideoOneUpload !== false;
        const watcherQuality = normalizeAutoDomainQuality(
          watcher.quality,
          watcher.autoPostTelegram !== false ? "360p" : "best"
        );
        const taskTelegramOpts = {
          forceTelegramBroadcast: Boolean(watcher.autoPostTelegram),
          skipTelegramBroadcast: !watcher.autoPostTelegram,
          customTelegramTargets: Array.isArray(watcher.targetChats) && watcher.targetChats.length > 0 ? watcher.targetChats : undefined,
        };
        const activeCount = Array.from(activeTasks.values()).filter(
          (t) => t.status === "downloading" || t.status === "processing"
        ).length;

        if (!isOneByOne || (activeCount === 0 && startedTasks === 0)) {
          console.log(`[Domain Watcher 1-Video-1-Upload] Starting ${watcherQuality} download immediately: ${taskId} (${v.title || v.url})`);
          executeDownloadTask(
            taskId,
            v.url,
            "video",
            watcherQuality,
            "mp4",
            v.title,
            true,
            taskTelegramOpts
          );
        } else {
          console.log(`[Domain Watcher 1-Video-1-Upload] Queuing ${watcherQuality} sequential 1-by-1 download & auto-upload: ${taskId}`);
          const queuedTask: ActiveTask = {
            id: taskId,
            url: v.url,
            type: "video",
            quality: watcherQuality,
            format: "mp4",
            title: v.title,
            status: "queued",
            progress: 0,
            speed: `Queued (${watcherQuality} · 1 Video 1 Upload)`,
            downloadedSize: "0 MB",
            totalSize: "In queue",
            eta: "--:--",
          };
          activeTasks.set(taskId, queuedTask);
          batchDownloadQueue.push({
            taskId,
            url: v.url,
            type: "video",
            quality: watcherQuality,
            format: "mp4",
            title: v.title,
            bdixSpeed: true,
            ...taskTelegramOpts,
          });
          discItem.status = 'queued';
        }
        startedTasks++;
      }

      watcher.discoveredItems.unshift(discItem);
    }
  }

  if (blockedDueToPermission) {
    console.warn(`[Domain Watcher Security] Auto-download blocked for "${watcher.domainUrl}" because user permission is required.`);
  }

  if (watcher.discoveredItems.length > 200) {
    watcher.discoveredItems = watcher.discoveredItems.slice(0, 200);
  }

  watcher.totalDiscovered = (watcher.totalDiscovered || 0) + newCount;
  watcher.totalDownloaded = (watcher.totalDownloaded || 0) + startedTasks;
  watcher.lastScanAt = new Date().toISOString();

  if (watcher.intervalMinutes > 0) {
    watcher.nextScanAt = new Date(Date.now() + watcher.intervalMinutes * 60 * 1000).toISOString();
    watcher.status = 'active';
  } else {
    watcher.status = 'paused';
  }

  const allWatchers = getDomainWatchers();
  const idx = allWatchers.findIndex(w => w.id === watcher.id);
  if (idx !== -1) {
    allWatchers[idx] = watcher;
    saveDomainWatchers(allWatchers);
  }

  console.log(`[Domain Watcher] Completed scan for "${watcher.name}". Found ${newCount} new video(s), started ${startedTasks} download(s).`);
  pushRealtimeActivity(
    'scan_complete',
    `স্ক্যান সম্পন্ন (${watcher.name}): ${newCount}টি নতুন ভিডিও, ${startedTasks}টি ডাউনলোড শুরু`,
    { watcherId: watcher.id, watcherName: watcher.name, domainUrl: watcher.domainUrl }
  );
  return {
    success: true,
    newVideosFound: newCount,
    startedTasks,
    blockedDueToPermission,
    videos: foundVideos,
  };
}

// Background automation poller for domain watchers (runs every 15 seconds)
setInterval(async () => {
  const watchers = getDomainWatchers();
  const now = Date.now();

  for (const w of watchers) {
    if (w.status === 'active' && w.intervalMinutes > 0 && w.nextScanAt) {
      const scheduledTime = new Date(w.nextScanAt).getTime();
      if (now >= scheduledTime) {
        try {
          await triggerDomainWatcherScan(w);
        } catch (e: any) {
          console.error(`[Domain Watcher] Error scanning ${w.domainUrl}:`, e);
          w.status = 'active';
          w.nextScanAt = new Date(now + 60000).toISOString();
          saveDomainWatchers(getDomainWatchers().map(item => item.id === w.id ? w : item));
        }
      }
    }
  }
}, 15000);

// API: List all domain watchers
app.get("/api/crawler/watchers", (req, res) => {
  const watchers = getDomainWatchers();
  safeJson(res, 200, { success: true, count: watchers.length, watchers });
});

// API: Create new domain watcher
app.post("/api/crawler/watchers", async (req, res) => {
  const { domainUrl, name, intervalMinutes, autoDownload, autoPostTelegram, quality, maxVideosPerScan, scanNow, userAuthorized, oneVideoOneUpload, autoMirrorUpdate } = req.body || {};

  if (!domainUrl || typeof domainUrl !== "string" || domainUrl.trim().length < 3) {
    return safeJson(res, 400, { error: "ডোমেইন বা ওয়েবসাইট URL প্রদান করা আবশ্যক (e.g. xhamster.com/videos বা xhamster.com/video)" });
  }

  let cleanUrl = domainUrl.trim();
  if (!cleanUrl.startsWith("http://") && !cleanUrl.startsWith("https://")) {
    cleanUrl = "https://" + cleanUrl;
  }

  let hostname = cleanUrl;
  try {
    hostname = new URL(cleanUrl).hostname;
  } catch {}

  const approved = isPreApprovedDomain(cleanUrl);
  // If not approved and user hasn't explicitly authorized, disallow auto-download/auto-post
  const isAuthorized = approved || Boolean(userAuthorized);

  const parsedInterval = parseInt(intervalMinutes, 10);
  const intervalMin = isNaN(parsedInterval) ? 60 : parsedInterval;
  const resolvedAutoPost = autoPostTelegram !== false;
  const resolvedQuality = normalizeAutoDomainQuality(quality, resolvedAutoPost ? "360p" : "best");
  const newWatcher: DomainWatcherRecord = {
    id: `dw_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    name: (name && name.trim()) || (approved ? "xHamster Video Watcher" : hostname),
    domainUrl: cleanUrl,
    isApprovedDomain: approved,
    userAuthorized: isAuthorized,
    autoMirrorUpdate: autoMirrorUpdate !== false,
    intervalMinutes: intervalMin,
    autoDownload: autoDownload !== false,
    autoPostTelegram: resolvedAutoPost,
    quality: resolvedQuality,
    oneVideoOneUpload: oneVideoOneUpload !== false,
    maxVideosPerScan: Math.max(1, Math.min(50, parseInt(maxVideosPerScan, 10) || 15)),
    status: 'active',
    totalDiscovered: 0,
    totalDownloaded: 0,
    totalPosted: 0,
    processedUrls: [],
    discoveredItems: [],
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    nextScanAt: intervalMin > 0 ? new Date(Date.now() + (scanNow ? 0 : intervalMin * 60 * 1000)).toISOString() : undefined,
  };

  const watchers = getDomainWatchers();
  watchers.unshift(newWatcher);
  saveDomainWatchers(watchers);
  pushRealtimeActivity('watcher_updated', `নতুন ওয়াচার চালু হয়েছে: ${newWatcher.name}`, {
    watcherId: newWatcher.id,
    watcherName: newWatcher.name,
    domainUrl: newWatcher.domainUrl,
  });

  if (scanNow) {
    triggerDomainWatcherScan(newWatcher).catch(() => {});
  }

  safeJson(res, 201, {
    success: true,
    message: approved
      ? `"${newWatcher.name}" (xHamster অনুমোদিত ডোমেইন) সফলভাবে চালু হয়েছে!`
      : isAuthorized
      ? `"${newWatcher.name}" (ব্যবহারকারী কর্তৃক অনুমোদিত ডোমেইন) সফলভাবে চালু হয়েছে!`
      : `"${newWatcher.name}" ওয়াচার তৈরি হয়েছে। অনুমতি ছাড়া অন্য ডোমেইনে স্বয়ংক্রিয় ডাউনলোড ও আপলোড বন্ধ থাকবে।`,
    watcher: newWatcher,
  });
});

// API: Update / Edit an existing domain watcher ("Auto Domain Update")
app.put("/api/crawler/watchers/:id", async (req, res) => {
  const { id } = req.params;
  const {
    domainUrl,
    name,
    intervalMinutes,
    autoDownload,
    autoPostTelegram,
    quality,
    oneVideoOneUpload,
    maxVideosPerScan,
    autoMirrorUpdate,
    userAuthorized,
    scanNow,
    status,
  } = req.body || {};

  const watchers = getDomainWatchers();
  const idx = watchers.findIndex((w) => w.id === id);
  if (idx === -1) {
    return safeJson(res, 404, { error: "Watcher not found" });
  }

  const watcher = watchers[idx];

  if (domainUrl && typeof domainUrl === "string" && domainUrl.trim().length >= 3) {
    let cleanUrl = domainUrl.trim();
    if (!cleanUrl.startsWith("http://") && !cleanUrl.startsWith("https://")) {
      cleanUrl = "https://" + cleanUrl;
    }
    watcher.domainUrl = cleanUrl;
    watcher.isApprovedDomain = isPreApprovedDomain(cleanUrl);
    if (watcher.isApprovedDomain) {
      watcher.userAuthorized = true;
    }
  }

  if (typeof name === "string" && name.trim()) {
    watcher.name = name.trim();
  }
  if (intervalMinutes !== undefined) {
    const parsedInt = parseInt(intervalMinutes, 10);
    if (!isNaN(parsedInt) && parsedInt >= 0) {
      watcher.intervalMinutes = parsedInt;
      if (parsedInt > 0 && watcher.status !== 'paused') {
        watcher.nextScanAt = new Date(Date.now() + parsedInt * 60 * 1000).toISOString();
      } else if (parsedInt === 0) {
        watcher.nextScanAt = undefined;
      }
    }
  }
  if (autoDownload !== undefined) watcher.autoDownload = Boolean(autoDownload);
  if (autoPostTelegram !== undefined) watcher.autoPostTelegram = Boolean(autoPostTelegram);
  if (quality !== undefined) {
    watcher.quality = normalizeAutoDomainQuality(quality, watcher.autoPostTelegram !== false ? "360p" : "best");
  }
  if (oneVideoOneUpload !== undefined) watcher.oneVideoOneUpload = Boolean(oneVideoOneUpload);
  if (autoMirrorUpdate !== undefined) watcher.autoMirrorUpdate = Boolean(autoMirrorUpdate);
  if (userAuthorized !== undefined) watcher.userAuthorized = watcher.isApprovedDomain || Boolean(userAuthorized);
  if (maxVideosPerScan !== undefined) {
    const parsedMax = parseInt(maxVideosPerScan, 10);
    if (!isNaN(parsedMax)) {
      watcher.maxVideosPerScan = Math.max(1, Math.min(50, parsedMax));
    }
  }
  if (status === 'active' || status === 'paused') {
    watcher.status = status;
  }
  watcher.updatedAt = new Date().toISOString();

  watchers[idx] = watcher;
  saveDomainWatchers(watchers);
  pushRealtimeActivity('watcher_updated', `ওয়াচার আপডেট হয়েছে: ${watcher.name}`, {
    watcherId: watcher.id,
    watcherName: watcher.name,
    domainUrl: watcher.domainUrl,
  });

  if (scanNow) {
    triggerDomainWatcherScan(watcher).catch(() => {});
  }

  safeJson(res, 200, {
    success: true,
    message: `ডোমেইন ওয়াচার "${watcher.name}" সফলভাবে আপডেট হয়েছে!`,
    watcher,
  });
});

// API: Bulk Scan / Auto-Update all active watchers immediately
app.post("/api/crawler/watchers/scan-all", async (req, res) => {
  const watchers = getDomainWatchers();
  const active = watchers.filter((w) => w.status === "active");
  if (active.length === 0) {
    return safeJson(res, 200, { success: true, scannedCount: 0, message: "কোনো সক্রিয় ডোমেইন ওয়াচার নেই।" });
  }

  let totalNew = 0;
  let totalStarted = 0;
  for (const w of active) {
    try {
      const result = await triggerDomainWatcherScan(w);
      totalNew += result.newVideosFound || 0;
      totalStarted += result.startedTasks || 0;
    } catch {}
  }

  safeJson(res, 200, {
    success: true,
    scannedCount: active.length,
    totalNewVideos: totalNew,
    totalStartedTasks: totalStarted,
    message: `${active.length}টি ডোমেইন স্ক্যান সম্পন্ন! ${totalNew}টি নতুন ভিডিও পাওয়া গেছে।`,
  });
});

// API: Authorize or de-authorize a domain watcher
app.post("/api/crawler/watchers/:id/authorize", (req, res) => {
  const { id } = req.params;
  const { authorized } = req.body || {};
  const watchers = getDomainWatchers();
  const watcher = watchers.find(w => w.id === id);
  if (!watcher) {
    return safeJson(res, 404, { error: "Watcher not found" });
  }

  watcher.userAuthorized = authorized !== undefined ? Boolean(authorized) : true;
  saveDomainWatchers(watchers);

  safeJson(res, 200, {
    success: true,
    message: watcher.userAuthorized
      ? `ডোমেইন "${watcher.name}" এর জন্য ভিডিও অটো-আপলোডের অনুমতি প্রদান করা হয়েছে!`
      : `ডোমেইন "${watcher.name}" এর অটো-আপলোড অনুমতি বাতিল করা হয়েছে।`,
    watcher,
  });
});

// API: Scan domain preview / Explorer search with unlimited page, country and period filter support
app.post("/api/crawler/scan-preview", async (req, res) => {
  const { domainUrl, maxItems, page = 1, period = "all", country = "all" } = req.body || {};
  if (!domainUrl || typeof domainUrl !== "string") {
    return safeJson(res, 400, { error: "domainUrl is required" });
  }
  const result = await crawlWebsiteForVideos(
    domainUrl,
    parseInt(maxItems, 10) || 30,
    parseInt(page, 10) || 1,
    String(period || "all"),
    String(country || "all")
  );
  safeJson(res, 200, result);
});

// API: Resolve In-App Playable Stream URL for Auto Domain Videos ("Auto Domain মনিটরের video play")
app.post("/api/crawler/resolve-stream", async (req, res) => {
  const { url: targetUrl } = req.body || {};
  if (!targetUrl || typeof targetUrl !== "string") {
    return safeJson(res, 400, { error: "url is required" });
  }

  // 1. Check if the video is already downloaded or in task storage
  for (const [id, task] of activeTasks.entries()) {
    if (task.url === targetUrl && (task.status === "completed" || task.status === "done")) {
      const diskPath = task.filepath || task.filePath;
      if (diskPath && fs.existsSync(diskPath)) {
        return safeJson(res, 200, {
          success: true,
          streamUrl: `/api/file/${id}?inline=true`,
          title: task.title || task.filename || "Video Preview",
          isLocal: true,
          taskId: id,
        });
      }
    }
  }

  // 2. Direct media file URLs (.mp4, .webm, .m3u8)
  const cleanUrl = targetUrl.split("?")[0].toLowerCase();
  if (cleanUrl.endsWith(".mp4") || cleanUrl.endsWith(".webm") || cleanUrl.endsWith(".m3u8")) {
    return safeJson(res, 200, {
      success: true,
      streamUrl: targetUrl,
      title: "Direct Stream",
      isDirect: true,
    });
  }

  // 3. Direct xHamster extraction (prevents yt-dlp XHamster extractor failures on obfuscated xplayerSettings)
  let parsedTarget: URL | null = null;
  try {
    parsedTarget = new URL(targetUrl);
  } catch {}
  const targetHost = parsedTarget?.hostname?.toLowerCase() || "";
  const isXHamsterUrl = isPreApprovedDomain(targetHost) ||
    targetUrl.toLowerCase().includes("xhamster") ||
    targetUrl.toLowerCase().includes("xhwide");

  if (isXHamsterUrl) {
    try {
      const xhDirect = await extractXHamsterDirect(targetUrl);
      if (xhDirect) {
        // Choose best previewable variant (prefer H.264 up to 720p for instant loading, fallback to highest available)
        const h264Variants = xhDirect.variants.filter(v => v.codec === "h264");
        const pool = h264Variants.length > 0 ? h264Variants : xhDirect.variants;
        const preview720 = [...pool].reverse().find(v => v.height <= 720);
        const chosenStream =
          xhDirect.directMp4Url ||
          preview720?.url ||
          pool[pool.length - 1]?.url ||
          xhDirect.masterPlaylistUrl;

        if (chosenStream) {
          return safeJson(res, 200, {
            success: true,
            streamUrl: `/api/crawler/proxy-video-stream?url=${encodeURIComponent(chosenStream)}`,
            rawStreamUrl: chosenStream,
            title: xhDirect.title,
            embedUrl: xhDirect.embedUrl,
            isStream: true,
          });
        }

        if (xhDirect.embedUrl) {
          return safeJson(res, 200, {
            success: true,
            embedUrl: xhDirect.embedUrl,
            title: xhDirect.title,
            isEmbed: true,
          });
        }
      }
    } catch {}
  }

  // 4. Async stream extraction using yt-dlp -g for all other sites
  try {
    const cookieArgs = getCookieArgs(targetUrl);
    const args = [
      ...cookieArgs,
      "-g",
      "--no-playlist",
      "--no-warnings",
      "--socket-timeout", "15",
      targetUrl,
    ];

    const out = await new Promise<string>((resolve) => {
      let stdout = "";
      let settled = false;
      const child = spawn(resolvedYtDlpPath, args, {
        env: {
          ...process.env,
          PATH: `${process.env.PATH || ''}:/usr/bin:/usr/local/bin:/bin:/usr/sbin:/sbin`,
        },
      });
      const timer = setTimeout(() => {
        if (!settled) {
          settled = true;
          try { child.kill("SIGKILL"); } catch {}
          resolve("");
        }
      }, 18000);
      child.stdout?.on("data", (d) => { stdout += d.toString(); });
      child.on("error", () => {
        if (!settled) { settled = true; clearTimeout(timer); resolve(""); }
      });
      child.on("close", (code) => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          resolve(code === 0 ? stdout.trim() : "");
        }
      });
    });

    const streamUrls = out.split("\n").map(l => l.trim()).filter(Boolean);
    if (streamUrls.length > 0) {
      let embedBackupUrl: string | undefined;
      if (parsedTarget && isPreApprovedDomain(targetHost)) {
        const idMatch = targetUrl.match(/-(xh[a-zA-Z0-9]+)(?:[/?#]|$)/) ||
                        targetUrl.match(/(xh[a-zA-Z0-9]+)/) ||
                        targetUrl.match(/\/videos\/[a-zA-Z0-9_-]+-(\d+)/) ||
                        targetUrl.match(/\/video\/([a-zA-Z0-9]+)/);
        if (idMatch && idMatch[1]) {
          embedBackupUrl = `https://${targetHost}/xembed.php?video=${idMatch[1]}`;
        }
      }

      return safeJson(res, 200, {
        success: true,
        streamUrl: `/api/crawler/proxy-video-stream?url=${encodeURIComponent(streamUrls[0])}`,
        rawStreamUrl: streamUrls[0],
        embedUrl: embedBackupUrl,
        audioStreamUrl: streamUrls[1] ? `/api/crawler/proxy-video-stream?url=${encodeURIComponent(streamUrls[1])}` : undefined,
        isStream: true,
      });
    }
  } catch {}

  // 5. xHamster Embed Player fallback (preserve xh prefix so embed endpoint returns 200 instead of 410)
  if (parsedTarget && isPreApprovedDomain(targetHost)) {
    const idMatch = targetUrl.match(/-(xh[a-zA-Z0-9]+)(?:[/?#]|$)/) ||
                    targetUrl.match(/(xh[a-zA-Z0-9]+)/) ||
                    targetUrl.match(/\/videos\/[a-zA-Z0-9_-]+-(\d+)/) ||
                    targetUrl.match(/\/video\/([a-zA-Z0-9]+)/);
    if (idMatch && idMatch[1]) {
      return safeJson(res, 200, {
        success: true,
        embedUrl: `https://${targetHost}/xembed.php?video=${idMatch[1]}`,
        isEmbed: true,
      });
    }
  }

  safeJson(res, 200, {
    success: false,
    error: "ভিডিও প্রিভিউ সরাসরি স্ট্রিম করা যায়নি। '১ ভিডিও ১ আপলোড' বাটনে ক্লিক করে ফুল স্পিডে নামিয়ে নিতে পারেন।",
  });
});

// Proxy CDN Thumbnail Images with Referer bypass (solves 403 Forbidden on adult CDN images)
app.get("/api/proxy-image", async (req, res) => {
  const imageUrl = req.query.url as string;
  if (!imageUrl || typeof imageUrl !== "string") {
    return res.status(400).send("url is required");
  }

  try {
    let clean = imageUrl.trim();
    if (clean.startsWith("//")) clean = "https:" + clean;

    const parsed = new URL(clean);
    const referer = parsed.hostname.includes("xhcdn") || parsed.hostname.includes("xhamster")
      ? "https://xhamster.com/"
      : `${parsed.protocol}//${parsed.hostname}/`;

    const imgRes = await fetch(clean, {
      headers: {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
        "Referer": referer,
        "Accept": "image/avif,image/webp,image/apng,image/svg+xml,image/*,*/*;q=0.8",
      },
      signal: AbortSignal.timeout(10000),
    });

    const clientOrigin = req.headers.origin;
    if (clientOrigin) {
      res.setHeader("Access-Control-Allow-Origin", clientOrigin);
      res.setHeader("Access-Control-Allow-Credentials", "true");
    } else {
      res.setHeader("Access-Control-Allow-Origin", "*");
    }

    if (imgRes.ok) {
      const cType = imgRes.headers.get("content-type") || "image/jpeg";
      res.setHeader("Content-Type", cType);
      res.setHeader("Cache-Control", "public, max-age=604800, no-transform");
      const arrayBuf = await imgRes.arrayBuffer();
      return res.send(Buffer.from(arrayBuf));
    }
  } catch (e: any) {
    console.warn("[proxy-image] fetch failed, falling back to redirect:", e?.message);
  }

  res.redirect(imageUrl);
});

// Proxy Video Stream with range seeking, Referer bypass, and on-the-fly HLS (.m3u8) -> Fragmented MP4 remuxing for HTML5 <video>
app.get("/api/crawler/proxy-video-stream", async (req, res) => {
  const videoUrl = req.query.url as string;
  if (!videoUrl || typeof videoUrl !== "string") {
    return res.status(400).send("url is required");
  }

  const cleanPath = videoUrl.split("?")[0].toLowerCase();
  if (cleanPath.endsWith(".m3u8")) {
    const isAv1 = cleanPath.includes(".av1.");
    const ffArgs = [
      "-loglevel", "error",
      "-headers", "Referer: https://xhamster.com/\r\nUser-Agent: Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36\r\n",
      "-i", videoUrl,
      ...(isAv1
        ? ["-c:v", "libx264", "-preset", "ultrafast", "-crf", "24", "-c:a", "aac", "-b:a", "128k"]
        : ["-c:v", "copy", "-c:a", "copy", "-bsf:a", "aac_adtstoasc"]),
      "-f", "mp4",
      "-movflags", "frag_keyframe+empty_moov+default_base_moof",
      "pipe:1",
    ];

    res.status(200);
    res.setHeader("Content-Type", "video/mp4");
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Access-Control-Allow-Origin", "*");

    const ff = spawn("ffmpeg", ffArgs);
    const killFf = () => {
      try { ff.kill("SIGKILL"); } catch {}
    };
    req.on("close", killFf);
    res.on("close", killFf);

    ff.stdout?.on("data", (chunk) => {
      if (!res.writableEnded) {
        res.write(chunk);
      }
    });
    ff.on("error", () => {
      if (!res.writableEnded) res.end();
    });
    ff.on("close", () => {
      if (!res.writableEnded) res.end();
    });
    return;
  }

  try {
    const headers: Record<string, string> = {
      "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
      "Referer": "https://xhamster.com/",
    };
    if (req.headers.range) {
      headers["Range"] = req.headers.range as string;
    }

    const vRes = await fetch(videoUrl, {
      headers,
      signal: AbortSignal.timeout(30000),
    });

    res.status(vRes.status);
    vRes.headers.forEach((val, key) => {
      const lower = key.toLowerCase();
      if (['content-type', 'content-length', 'content-range', 'accept-ranges'].includes(lower)) {
        res.setHeader(key, val);
      }
    });
    res.setHeader("Access-Control-Allow-Origin", "*");

    if (vRes.body) {
      const reader = (vRes.body as any).getReader();
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) res.write(Buffer.from(value));
      }
      res.end();
    } else {
      res.end();
    }
  } catch (err: any) {
    if (!res.headersSent) res.status(500).send(err.message);
  }
});

function resolveLiveTargetHost(req: express.Request): string {
  const envUrl = process.env.SHARED_APP_URL || process.env.APP_URL || process.env.PUBLIC_HOST || "";
  if (envUrl) {
    try {
      return new URL(envUrl.includes("://") ? envUrl : `https://${envUrl}`).hostname;
    } catch {
      return envUrl.replace(/^https?:\/\//, "").replace(/\/.*$/, "");
    }
  }
  const forwardedHost = (req.headers["x-forwarded-host"] as string) || "";
  const rawHost = (forwardedHost.split(",")[0] || req.headers.host || "localhost:3000").trim();
  const cleanHost = rawHost.split(":")[0];
  // Convert ais-dev- preview host to ais-pre- shared host for CNAME pointing
  if (cleanHost.startsWith("ais-dev-")) {
    return cleanHost.replace(/^ais-dev-/, "ais-pre-");
  }
  return cleanHost;
}

// API: Live Auto-Updated App Domain Info
app.get("/api/domain-info", (req, res) => {
  const forwardedHost = (req.headers["x-forwarded-host"] as string) || "";
  const currentHost = ((forwardedHost.split(",")[0] || req.headers.host || "localhost:3000").trim()).split(":")[0];
  const targetHost = resolveLiveTargetHost(req);
  safeJson(res, 200, {
    success: true,
    currentHost,
    targetHost,
    updatedAt: new Date().toISOString(),
  });
});

// API: Custom Domain DNS & CNAME Verification Tool ("কি ভাবে নিজের ডোমেইন এড করবো")
app.get("/api/check-domain-dns", async (req, res) => {
  const rawDomain = (req.query.domain as string || "").trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '');
  if (!rawDomain) {
    return safeJson(res, 400, { error: "ডোমেইন নাম প্রদান করুন (যেমন: app.yourdomain.com)" });
  }

  const targetHost = resolveLiveTargetHost(req);

  try {
    let cnames: string[] = [];
    try {
      cnames = await dns.promises.resolveCname(rawDomain);
    } catch {}

    let ipAddresses: string[] = [];
    try {
      const lookups = await dns.promises.lookup(rawDomain, { all: true });
      ipAddresses = lookups.map((l: any) => l.address);
    } catch {}

    const isPointingToRunApp = cnames.some(
      (c: string) =>
        c.toLowerCase().includes(targetHost.toLowerCase()) ||
        c.toLowerCase().includes("run.app") ||
        c.toLowerCase().includes("aistudio")
    );
    const isConfigured = isPointingToRunApp || ipAddresses.length > 0;

    safeJson(res, 200, {
      success: true,
      domain: rawDomain,
      targetHost,
      cnames,
      ipAddresses,
      isPointingToTarget: isPointingToRunApp,
      isConfigured,
      checkedAt: new Date().toISOString(),
      dnsStatus: isPointingToRunApp
        ? 'connected'
        : ipAddresses.length > 0
        ? 'ip_detected'
        : 'not_configured',
      message: isPointingToRunApp
        ? `অভিনন্দন! আপনার ডোমেইন (${rawDomain}) সফলভাবে FluxLoad ক্লাউড সার্ভার (${targetHost}) এর সাথে যুক্ত হয়েছে।`
        : ipAddresses.length > 0
        ? `ডোমেইনের আইপি রেকর্ড পাওয়া গেছে (${ipAddresses.join(', ')})। DNS প্রপাগেশন সম্পন্ন হতে ৫-৩০ মিনিট লাগতে পারে।`
        : `এখনো কোনো DNS রেকর্ড পাওয়া যায়নি। আপনার ডোমেইন ম্যানেজারে CNAME রেকর্ডটি (${targetHost}) যুক্ত করুন।`,
    });
  } catch (err: any) {
    safeJson(res, 200, {
      success: false,
      domain: rawDomain,
      targetHost,
      isConfigured: false,
      checkedAt: new Date().toISOString(),
      dnsStatus: 'error',
      message: "DNS তথ্য অনুসন্ধান করা যায়নি। ডোমেইন নামটি সঠিক কিনা পরীক্ষা করুন।",
      error: err.message,
    });
  }
});

// API: Trigger immediate scan for a watcher
app.post("/api/crawler/watchers/:id/scan-now", async (req, res) => {
  const { id } = req.params;
  const watchers = getDomainWatchers();
  const watcher = watchers.find(w => w.id === id);
  if (!watcher) {
    return safeJson(res, 404, { error: "Watcher not found" });
  }
  const result = await triggerDomainWatcherScan(watcher);
  safeJson(res, 200, { success: true, result, watcher });
});

// API: Toggle pause / active
app.post("/api/crawler/watchers/:id/toggle", (req, res) => {
  const { id } = req.params;
  const watchers = getDomainWatchers();
  const watcher = watchers.find(w => w.id === id);
  if (!watcher) {
    return safeJson(res, 404, { error: "Watcher not found" });
  }
  watcher.status = watcher.status === 'active' ? 'paused' : 'active';
  if (watcher.status === 'active') {
    watcher.nextScanAt = new Date(Date.now() + watcher.intervalMinutes * 60 * 1000).toISOString();
  }
  saveDomainWatchers(watchers);
  safeJson(res, 200, { success: true, status: watcher.status, watcher });
});

// API: Delete single watcher
app.delete("/api/crawler/watchers/:id", (req, res) => {
  const { id } = req.params;
  const watchers = getDomainWatchers();
  const filtered = watchers.filter(w => w.id !== id);
  saveDomainWatchers(filtered);
  safeJson(res, 200, { success: true, message: "ডোমেইন ওয়াচার সফলভাবে মুছে ফেলা হয়েছে।" });
});

// API: Delete ALL watchers
app.delete("/api/crawler/watchers", (req, res) => {
  saveDomainWatchers([]);
  safeJson(res, 200, { success: true, message: "সকল ডোমেইন ওয়াচার সফলভাবে মুছে ফেলা হয়েছে।" });
});

// API: Clear discovered videos history for a watcher
app.post("/api/crawler/watchers/:id/clear-videos", (req, res) => {
  const { id } = req.params;
  const watchers = getDomainWatchers();
  const watcher = watchers.find(w => w.id === id);
  if (!watcher) {
    return safeJson(res, 404, { error: "Watcher not found" });
  }
  watcher.discoveredItems = [];
  watcher.processedUrls = [];
  watcher.totalDiscovered = 0;
  saveDomainWatchers(watchers);
  safeJson(res, 200, { success: true, message: "আবিষ্কৃত ভিডিও লিস্ট সফলভাবে পরিষ্কার করা হয়েছে!", watcher });
});

// API: Delete single discovered video from a watcher
app.delete("/api/crawler/watchers/:id/videos", (req, res) => {
  const { id } = req.params;
  const { videoUrl } = req.body || {};
  if (!videoUrl) {
    return safeJson(res, 400, { error: "videoUrl is required" });
  }
  const watchers = getDomainWatchers();
  const watcher = watchers.find(w => w.id === id);
  if (!watcher) {
    return safeJson(res, 404, { error: "Watcher not found" });
  }
  watcher.discoveredItems = (watcher.discoveredItems || []).filter(item => item.url !== videoUrl);
  saveDomainWatchers(watchers);
  safeJson(res, 200, { success: true, message: "ভিডিও সরানো হয়েছে。", watcher });
});

// API: Batch Download All (or Selected) Discovered Videos
// "ডোমেইন দিয়ে খুজে খুজে ডাউনলোড করা যাবে যেমন xhamster.com/video all soo" & "1video 1 uplode"
app.post("/api/crawler/download-all", async (req, res) => {
  const { videos, quality, format = "mp4", autoPostTelegram = true, oneVideoOneUpload = true } = req.body || {};

  if (!Array.isArray(videos) || videos.length === 0) {
    return safeJson(res, 400, { error: "কোনো ভিডিও প্রদান করা হয়নি।" });
  }

  const resolvedAutoPost = autoPostTelegram !== false;
  const resolvedQuality = normalizeAutoDomainQuality(quality, resolvedAutoPost ? "360p" : "best");
  const taskTelegramOpts = {
    forceTelegramBroadcast: resolvedAutoPost,
    skipTelegramBroadcast: !resolvedAutoPost,
  };
  const startedList: Array<{ taskId: string; url: string; title: string; status: string; quality: string }> = [];

  for (let i = 0; i < videos.length; i++) {
    const v = videos[i];
    if (!v || !v.url) continue;
    const taskId = `bulk_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const title = v.title || `Video ${startedList.length + 1}`;

    const activeCount = Array.from(activeTasks.values()).filter(
      (t) => t.status === "downloading" || t.status === "processing"
    ).length;

    if (oneVideoOneUpload && (activeCount > 0 || i > 0)) {
      // 1 Video 1 Upload Sequential Pipeline Queue
      const queuedTask: ActiveTask = {
        id: taskId,
        url: v.url,
        type: "video",
        quality: resolvedQuality,
        format: format,
        title: title,
        status: "queued",
        progress: 0,
        speed: `Queued (${resolvedQuality} · 1 Video 1 Upload)`,
        downloadedSize: "0 MB",
        totalSize: "In queue",
        eta: "--:--",
      };
      activeTasks.set(taskId, queuedTask);
      batchDownloadQueue.push({
        taskId,
        url: v.url,
        type: "video",
        quality: resolvedQuality,
        format,
        title,
        bdixSpeed: true,
        ...taskTelegramOpts,
      });
      startedList.push({ taskId, url: v.url, title, status: "queued", quality: resolvedQuality });
    } else {
      executeDownloadTask(
        taskId,
        v.url,
        "video",
        resolvedQuality,
        format,
        title,
        true,
        taskTelegramOpts
      );
      startedList.push({ taskId, url: v.url, title, status: "downloading", quality: resolvedQuality });
    }
  }

  safeJson(res, 200, {
    success: true,
    quality: resolvedQuality,
    autoPostTelegram: resolvedAutoPost,
    totalStarted: startedList.length,
    tasks: startedList,
    oneVideoOneUpload: !!oneVideoOneUpload,
    message: oneVideoOneUpload
      ? `⚡ ${startedList.length}টি ভিডিও (${resolvedQuality}) ১টি ১টি করে ডাউনলোড ও টেলিগ্রামে অটো-আপলোড পাইপলাইনে যুক্ত হয়েছে!`
      : `${startedList.length}টি ভিডিও (${resolvedQuality}) ডাউনলোড ও টেলিগ্রাম অটো-পোস্ট কিউতে যুক্ত হয়েছে!`,
  });
});

// API: Download Single Video from Domain Explorer
app.post("/api/crawler/download-single", async (req, res) => {
  const { url, title, quality, format = "mp4", autoPostTelegram = true } = req.body || {};
  if (!url || typeof url !== "string") {
    return safeJson(res, 400, { error: "url is required" });
  }

  const resolvedAutoPost = autoPostTelegram !== false;
  const resolvedQuality = normalizeAutoDomainQuality(quality, resolvedAutoPost ? "360p" : "best");
  const taskId = `single_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  executeDownloadTask(
    taskId,
    url,
    "video",
    resolvedQuality,
    format,
    title,
    true,
    {
      forceTelegramBroadcast: resolvedAutoPost,
      skipTelegramBroadcast: !resolvedAutoPost,
    }
  );

  safeJson(res, 200, {
    success: true,
    taskId,
    quality: resolvedQuality,
    autoPostTelegram: resolvedAutoPost,
    message: `${resolvedQuality} ভিডিও ডাউনলোড${resolvedAutoPost ? " ও টেলিগ্রাম অটো-আপলোড" : ""} শুরু হয়েছে!`,
  });
});

function buildSpeedStatusSnapshot() {
  const runningDownloads: any[] = [];
  const runningUploads: any[] = [];

  for (const [, task] of activeTasks.entries()) {
    if (task.status === "downloading" || task.status === "processing") {
      runningDownloads.push({
        id: task.id,
        title: task.title || task.filename || "Auto Video Download",
        speed: task.speed || "0 KB/s",
        progress: task.progress || 0,
        downloadedSize: task.downloadedSize || "0 MB",
        totalSize: task.totalSize || "...",
        eta: task.eta || "--:--",
        url: task.url,
      });
    }

    if (task.telegramUploading || task.telegramStatus === "uploading") {
      runningUploads.push({
        id: task.id,
        title: task.title || task.filename || "Telegram Channel Broadcast",
        speed: (task as any).telegramSpeed || "Calculating...",
        progress: (task as any).telegramProgress !== undefined ? (task as any).telegramProgress : 0,
        eta: (task as any).telegramEta || "--:--",
        uploadedBytes: (task as any).telegramUploadedBytes || 0,
        totalBytes: (task as any).telegramTotalBytes || 0,
        postUrls: (task as any).telegramPostUrls || [],
        targetChat: (task as any).telegramChannels?.[0]?.targetChat || "@FluxLoad",
      });
    }
  }

  const primaryDownload = runningDownloads[0] || null;
  const primaryUpload = runningUploads[0] || null;

  return {
    success: true,
    isDownloading: runningDownloads.length > 0,
    isUploading: runningUploads.length > 0,
    downloadCount: runningDownloads.length,
    uploadCount: runningUploads.length,
    currentDownloadSpeed: primaryDownload ? primaryDownload.speed : "0 KB/s",
    currentUploadSpeed: primaryUpload ? primaryUpload.speed : "0 KB/s",
    activeDownload: primaryDownload,
    activeUpload: primaryUpload,
    runningDownloads,
    runningUploads,
    serverBandwidth: "BDIX & Cloud 10 Gbps Stream Engine",
  };
}

let lastSpeedSnapshotJson = "";
setInterval(() => {
  if (crawlerSseClients.size === 0) return;
  const snapshot = buildSpeedStatusSnapshot();
  const serialized = JSON.stringify(snapshot);
  if (serialized !== lastSpeedSnapshotJson) {
    lastSpeedSnapshotJson = serialized;
    broadcastCrawlerEvent("speed:update", snapshot);
  }
}, 1000);

// Real-Time Server-Sent Events (SSE) Stream for Auto Domain ("Auto Domain realtime update")
app.get("/api/crawler/events", (req, res) => {
  res.setHeader("Content-Type", "text/event-stream");
  res.setHeader("Cache-Control", "no-cache, no-transform");
  res.setHeader("Connection", "keep-alive");
  res.setHeader("X-Accel-Buffering", "no");
  if (typeof (res as any).flushHeaders === "function") {
    (res as any).flushHeaders();
  }

  crawlerSseClients.add(res);

  const initialPayload = {
    watchers: getDomainWatchers(),
    speedStatus: buildSpeedStatusSnapshot(),
    targetHost: resolveLiveTargetHost(req),
    recentEvents: crawlerRealtimeLogs.slice(0, 25),
    serverTime: new Date().toISOString(),
  };
  res.write(`event: init\ndata: ${JSON.stringify(initialPayload)}\n\n`);

  const keepAliveTimer = setInterval(() => {
    try {
      res.write(`: ping ${Date.now()}\n\n`);
    } catch {
      clearInterval(keepAliveTimer);
      crawlerSseClients.delete(res);
    }
  }, 20000);

  req.on("close", () => {
    clearInterval(keepAliveTimer);
    crawlerSseClients.delete(res);
  });
});

// API: Live Auto Domain Download & Upload Speed Status ("Auto ডোমেইন আপলোড এর জন্য speed i see")
app.get("/api/crawler/speed-status", (req, res) => {
  safeJson(res, 200, buildSpeedStatusSnapshot());
});

// API: Get Task / Job Status
app.get(["/api/status/:id", "/api/jobs/:id"], (req, res) => {
  const { id } = req.params;
  const task = activeTasks.get(id);
  if (!task) {
    return safeJson(res, 404, { id, status: "not_found", error: "Download task not found" });
  }

  safeJson(res, 200, {
    id: task.id,
    jobId: task.id,
    status: task.status,
    progress: task.progress,
    speed: task.speed,
    downloadedSize: task.downloadedSize,
    totalSize: task.totalSize,
    eta: task.eta,
    filename: task.filename,
    error: task.error,
    downloadUrl: task.downloadUrl,
    fileUrl: `/api/jobs/${task.id}/file`,
    needsCookies: task.needsCookies,
    botBlocked: task.botBlocked,
    telegramUploading: task.telegramUploading || task.telegramStatus === 'uploading',
    telegramSpeed: (task as any).telegramSpeed || "",
    telegramProgress: (task as any).telegramProgress !== undefined ? (task as any).telegramProgress : (task.telegramUploadDone ? 100 : 0),
    telegramEta: (task as any).telegramEta || "",
    telegramUploadedBytes: (task as any).telegramUploadedBytes || 0,
    telegramTotalBytes: (task as any).telegramTotalBytes || 0,
    telegramStatus: task.telegramStatus,
    telegramPostUrl: task.telegramPostUrl,
    telegramPostUrls: (task as any).telegramPostUrls || (task.telegramPostUrl ? [task.telegramPostUrl] : []),
    telegramChannels: (task as any).telegramChannels || [],
    telegramSuccessCount: (task as any).telegramSuccessCount || (task.telegramUploadDone ? 1 : 0),
    telegramTotalTargets: (task as any).telegramTotalTargets || 1,
    telegramMessage: (task as any).telegramMessage,
    telegramError: task.telegramError,
  });
});

// API: Get Cookies Status
app.get("/api/cookies/status", (req, res) => {
  let hasCookies = false;
  let linesCount = 0;
  let source: "user_saved" | "env" | "none" = "none";
  let lastModified: string | undefined;
  let preview = "";
  let cookiesContent = "";
  let detectedDomains: string[] = [];
  let hasYouTubeSID = false;
  let hasYouTubeLoginInfo = false;
  let hasYouTubeSAPISID = false;
  let hasInstagramSession = false;

  try {
    const isUserSaved = fs.existsSync(PERMANENT_COOKIE_PATH) || fs.existsSync(USER_COOKIE_BACKUP_PATH);
    if (fs.existsSync(COOKIE_FILE_PATH)) {
      const content = fs.readFileSync(COOKIE_FILE_PATH, "utf-8");
      if (content.trim().length > 10) {
        hasCookies = true;
        const lines = content.split("\n").filter(l => l.trim().length > 0 && (!l.startsWith("#") || l.startsWith("#HttpOnly_")));
        linesCount = lines.length;
        source = isUserSaved ? "user_saved" : (process.env.YOUTUBE_COOKIES ? "env" : "user_saved");
        const stat = fs.statSync(COOKIE_FILE_PATH);
        lastModified = stat.mtime.toISOString();
        preview = lines.slice(0, 3).map(l => l.split("\t")[5] || l.split("\t")[0] || l.slice(0, 20)).join(", ");
        cookiesContent = content;
      }
    } else if (fs.existsSync(PERMANENT_COOKIE_PATH)) {
      syncEnvCookies();
      if (fs.existsSync(COOKIE_FILE_PATH)) {
        hasCookies = true;
        source = "user_saved";
        const content = fs.readFileSync(COOKIE_FILE_PATH, "utf-8");
        const lines = content.split("\n").filter(l => l.trim().length > 0 && (!l.startsWith("#") || l.startsWith("#HttpOnly_")));
        linesCount = lines.length;
        preview = lines.slice(0, 3).map(l => l.split("\t")[5] || l.split("\t")[0] || l.slice(0, 20)).join(", ");
        cookiesContent = content;
      }
    } else if (process.env.YOUTUBE_COOKIES && process.env.YOUTUBE_COOKIES.length > 10) {
      syncEnvCookies();
      if (fs.existsSync(COOKIE_FILE_PATH)) {
        hasCookies = true;
        source = "env";
      }
    }

    if (cookiesContent) {
      if (cookiesContent.includes(".youtube.com") || cookiesContent.includes(".google.com")) detectedDomains.push("youtube.com");
      if (cookiesContent.includes(".instagram.com")) detectedDomains.push("instagram.com");
      if (cookiesContent.includes(".tiktok.com")) detectedDomains.push("tiktok.com");
      if (cookiesContent.includes(".x.com") || cookiesContent.includes(".twitter.com")) detectedDomains.push("x.com");
      if (cookiesContent.includes(".facebook.com")) detectedDomains.push("facebook.com");
      if (cookiesContent.includes(".reddit.com")) detectedDomains.push("reddit.com");

      hasYouTubeSID =
        cookiesContent.includes("\tSID\t") ||
        cookiesContent.includes(" SID=") ||
        cookiesContent.includes("\t__Secure-3PSID\t") ||
        cookiesContent.includes("\t__Secure-1PSID\t");
      hasYouTubeLoginInfo = cookiesContent.includes("\tLOGIN_INFO\t");
      hasYouTubeSAPISID =
        cookiesContent.includes("\tSAPISID\t") ||
        cookiesContent.includes("\t__Secure-3PAPISID\t");
      hasInstagramSession = cookiesContent.includes("\tsessionid\t") || cookiesContent.includes("sessionid=");
    }
  } catch (e) {}

  const platforms: Record<string, { hasCookies: boolean; count: number; lastModified?: string }> = {};
  for (const p of PLATFORMS) {
    const pPath = getPlatformCookiePath(p);
    if (fs.existsSync(pPath)) {
      const pCont = fs.readFileSync(pPath, "utf-8");
      const pLines = pCont.split("\n").filter(l => l.trim().length > 0 && !l.startsWith("#"));
      platforms[p] = {
        hasCookies: pLines.length > 0,
        count: pLines.length,
        lastModified: fs.statSync(pPath).mtime.toISOString(),
      };
    } else {
      const domainMap: Record<string, string> = {
        youtube: "youtube.com",
        facebook: "facebook.com",
        instagram: "instagram.com",
        tiktok: "tiktok.com",
      };
      const hasDomain = detectedDomains.includes(domainMap[p]);
      platforms[p] = {
        hasCookies: hasDomain,
        count: hasDomain ? 1 : 0,
      };
    }
  }

  safeJson(res, 200, {
    hasCookies,
    source,
    linesCount,
    lastModified,
    preview,
    cookiesContent,
    detectedDomains,
    hasYouTubeSID,
    hasYouTubeLoginInfo,
    hasYouTubeSAPISID,
    hasInstagramSession,
    platforms,
  });
});

// API: Get Multi-Platform Cookie Profiles
app.get("/api/cookies/platforms", (req, res) => {
  const result: Record<string, { hasCookies: boolean; count: number; lastModified?: string }> = {};
  for (const p of PLATFORMS) {
    const pPath = getPlatformCookiePath(p);
    if (fs.existsSync(pPath)) {
      const pCont = fs.readFileSync(pPath, "utf-8");
      const pLines = pCont.split("\n").filter(l => l.trim().length > 0 && !l.startsWith("#"));
      result[p] = {
        hasCookies: pLines.length > 0,
        count: pLines.length,
        lastModified: fs.statSync(pPath).mtime.toISOString(),
      };
    } else {
      result[p] = { hasCookies: false, count: 0 };
    }
  }
  safeJson(res, 200, { platforms: result });
});

// API: Save Platform Cookie Profile
app.post("/api/cookies/platform/:platform", (req, res) => {
  const { platform } = req.params;
  const pName = platform.toLowerCase();
  const { cookies } = req.body;

  if (!cookies || typeof cookies !== "string" || cookies.trim().length < 3) {
    return safeJson(res, 400, { error: "Cookie text is required" });
  }

  try {
    const pPath = getPlatformCookiePath(pName);
    if (!fs.existsSync(path.dirname(pPath))) {
      fs.mkdirSync(path.dirname(pPath), { recursive: true });
    }
    const netscapeContent = convertCookiesToNetscape(cookies, pName);
    fs.writeFileSync(pPath, netscapeContent.trim(), "utf-8");

    // Rebuild global merged cookies file
    rebuildMergedCookies();

    const count = netscapeContent.split("\n").filter(l => l.trim().length > 0 && !l.startsWith("#")).length;
    safeJson(res, 200, {
      success: true,
      platform: pName,
      count,
      message: `Successfully saved and merged ${count} cookie entries for ${pName.toUpperCase()}`,
    });
  } catch (err: any) {
    safeJson(res, 500, { error: err?.message || "Failed to save platform cookie" });
  }
});

// API: Delete Platform Cookie Profile
app.delete("/api/cookies/platform/:platform", (req, res) => {
  const { platform } = req.params;
  const pName = platform.toLowerCase();
  const pPath = getPlatformCookiePath(pName);

  try {
    if (fs.existsSync(pPath)) {
      fs.unlinkSync(pPath);
    }
    rebuildMergedCookies();
    safeJson(res, 200, { success: true, platform: pName, message: `Removed cookies for ${pName}` });
  } catch (err: any) {
    safeJson(res, 500, { error: err?.message || "Failed to delete platform cookie" });
  }
});

// Helper to merge Netscape cookie entries by domain + name so multi-site cookies coexist
function mergeNetscapeCookieContent(existingText: string, newText: string): string {
  const map = new Map<string, string>();

  const parseToEntries = (raw: string): { domain: string; name: string; line: string }[] => {
    const list: { domain: string; name: string; line: string }[] = [];
    const lines = raw.split("\n");
    for (const line of lines) {
      const trimmed = line.trim();
      const isHttpOnly = trimmed.startsWith("#HttpOnly_");
      if (!trimmed || (trimmed.startsWith("#") && !isHttpOnly)) continue;
      const parts = trimmed.split("\t");
      if (parts.length >= 7) {
        const rawDomain = parts[0];
        const cleanDomain = (isHttpOnly ? rawDomain.replace(/^#HttpOnly_/, "") : rawDomain).toLowerCase();
        const name = parts[5];
        list.push({ domain: cleanDomain, name, line: trimmed });
      }
    }
    return list;
  };

  const existingEntries = existingText && existingText.trim().length > 10 ? parseToEntries(existingText) : [];
  const newEntries = newText && newText.trim().length > 10 ? parseToEntries(newText) : [];

  // Determine what domain groups are present in the new incoming cookies
  const newDomainGroups = new Set<string>();
  for (const e of newEntries) {
    if (e.domain.includes("youtube.com") || e.domain.includes("google.com")) {
      newDomainGroups.add("youtube");
    } else if (e.domain.includes("instagram.com")) {
      newDomainGroups.add("instagram");
    } else {
      newDomainGroups.add(e.domain);
    }
  }

  // Keep existing entries unless that entire domain group is being replaced by fresh cookies
  for (const e of existingEntries) {
    let group = e.domain;
    if (e.domain.includes("youtube.com") || e.domain.includes("google.com")) {
      group = "youtube";
    } else if (e.domain.includes("instagram.com")) {
      group = "instagram";
    }
    if (!newDomainGroups.has(group)) {
      map.set(`${e.domain}:::${e.name}`, e.line);
    }
  }

  // Add new entries
  for (const e of newEntries) {
    map.set(`${e.domain}:::${e.name}`, e.line);
  }

  // Auto-alias Google/YouTube cookies for maximum compatibility
  for (const [key, line] of Array.from(map.entries())) {
    const parts = line.split("\t");
    if (parts.length >= 7) {
      const rawDomain = parts[0];
      const isHttpOnly = rawDomain.startsWith("#HttpOnly_");
      const cleanDomain = isHttpOnly ? rawDomain.replace(/^#HttpOnly_/, "") : rawDomain;
      const flag = parts[1];
      const path = parts[2];
      const secure = parts[3];
      const expiration = parts[4];
      const name = parts[5];
      const value = parts[6];

      if (name === "__Secure-3PSID" && !map.has(`${cleanDomain.toLowerCase()}:::SID`)) {
        map.set(`${cleanDomain.toLowerCase()}:::SID`, `${cleanDomain}\t${flag}\t${path}\t${secure}\t${expiration}\tSID\t${value}`);
        map.set(`.google.com:::SID`, `.google.com\t${flag}\t${path}\t${secure}\t${expiration}\tSID\t${value}`);
      }
      if (name === "__Secure-3PAPISID" && !map.has(`${cleanDomain.toLowerCase()}:::SAPISID`)) {
        map.set(`${cleanDomain.toLowerCase()}:::SAPISID`, `${cleanDomain}\t${flag}\t${path}\t${secure}\t${expiration}\tSAPISID\t${value}`);
        map.set(`.google.com:::SAPISID`, `.google.com\t${flag}\t${path}\t${secure}\t${expiration}\tSAPISID\t${value}`);
      }
    }
  }

  let output = "# Netscape HTTP Cookie File\n# Multi-site persistent cookie store (YouTube, Instagram, etc.)\n";
  for (const entry of map.values()) {
    output += `${entry}\n`;
  }
  return output;
}

// Helper to convert Cookie-Editor JSON, Netscape text, or Raw HTTP headers to Netscape format
function convertCookiesToNetscape(input: string, platformHint?: string): string {
  let trimmed = input.trim();

  // If user pasted a single raw session ID or key in platform mode:
  // e.g. "68291882%3Aabc..." or "sessionid=68291882%3A..."
  if (platformHint === "instagram" && !trimmed.includes("\t") && !trimmed.startsWith("[") && !trimmed.includes("=")) {
    trimmed = `sessionid=${trimmed}`;
  }

  // 1. JSON Array format (from Cookie-Editor, EditThisCookie, J2TEAM, etc.)
  if (trimmed.startsWith("[") && trimmed.endsWith("]")) {
    try {
      const parsed = JSON.parse(trimmed);
      if (Array.isArray(parsed)) {
        let netscape = "# Netscape HTTP Cookie File\n# Converted from Cookie-Editor JSON format\n";
        for (const c of parsed) {
          if (!c.name) continue;
          let rawDomain = c.domain;
          if (!rawDomain) {
            const isIg = platformHint === "instagram" || ["sessionid", "ds_user_id", "mid", "ig_did", "csrftoken"].includes(c.name.toLowerCase());
            rawDomain = isIg ? ".instagram.com" : ".youtube.com";
          }
          const domain = rawDomain.startsWith(".") ? rawDomain : `.${rawDomain}`;
          const flag = "TRUE";
          const path = c.path || "/";
          const secure = c.secure ? "TRUE" : "FALSE";
          const expiration = c.expirationDate ? Math.floor(c.expirationDate) : 2147483647;
          const name = c.name;
          const value = c.value || "";
          const prefix = c.httpOnly ? "#HttpOnly_" : "";
          netscape += `${prefix}${domain}\t${flag}\t${path}\t${secure}\t${expiration}\t${name}\t${value}\n`;
        }
        return netscape;
      }
    } catch (e) {}
  }

  // 2. Netscape format with tabs
  if (trimmed.includes("\t")) {
    let result = trimmed;
    if (!result.startsWith("# Netscape")) {
      result = "# Netscape HTTP Cookie File\n" + result;
    }
    return result;
  }

  // 3. Raw Cookie header string: "Cookie: SID=xxx; HSID=yyy" or "sessionid=xxx; ds_user_id=yyy" or single "sessionid=xxx"
  const cleanInput = trimmed.replace(/^[Cc]ookie:\s*/i, "");
  if (cleanInput.includes("=")) {
    const pairs = cleanInput.split(/;|\n/);
    let netscape = "# Netscape HTTP Cookie File\n# Converted from Cookie header pairs\n";
    let count = 0;
    const isInstagramHeader = platformHint === "instagram" || cleanInput.includes("sessionid") || cleanInput.includes("ds_user_id") || cleanInput.includes("ig_did");
    const defaultDomain = isInstagramHeader ? ".instagram.com" : ".youtube.com";

    for (const pair of pairs) {
      const eqIdx = pair.indexOf("=");
      if (eqIdx > 0) {
        const name = pair.slice(0, eqIdx).trim();
        const value = pair.slice(eqIdx + 1).trim();
        if (name && value) {
          const itemDomain = ["sessionid", "ds_user_id", "mid", "ig_did", "csrftoken"].includes(name.toLowerCase()) || isInstagramHeader
            ? ".instagram.com"
            : defaultDomain;
          netscape += `${itemDomain}\tTRUE\t/\tTRUE\t2147483647\t${name}\t${value}\n`;
          count++;
        }
      }
    }
    if (count > 0) {
      if (isInstagramHeader) {
        if (!netscape.includes("\tdatr\t")) {
          netscape += `.instagram.com\tTRUE\t/\tTRUE\t2147483647\tdatr\t${crypto.randomBytes(12).toString("hex")}\n`;
        }
        if (!netscape.includes("\tig_did\t")) {
          netscape += `.instagram.com\tTRUE\t/\tTRUE\t2147483647\tig_did\t${crypto.randomUUID().toUpperCase()}\n`;
        }
      }
      return netscape;
    }
  }

  return trimmed;
}

// API: Save Cookies
app.post("/api/cookies", (req, res) => {
  const { cookies } = req.body;
  if (!cookies || typeof cookies !== "string" || cookies.trim().length < 5) {
    return safeJson(res, 400, { error: "Valid cookies string or Netscape format content is required." });
  }

  try {
    if (!fs.existsSync(path.dirname(COOKIE_FILE_PATH))) {
      fs.mkdirSync(path.dirname(COOKIE_FILE_PATH), { recursive: true });
    }
    const convertedContent = convertCookiesToNetscape(cookies);

    // Merge with existing cookies so different platforms don't overwrite each other
    let existingContent = "";
    if (fs.existsSync(COOKIE_FILE_PATH)) {
      try {
        existingContent = fs.readFileSync(COOKIE_FILE_PATH, "utf-8");
      } catch {}
    }
    const finalContent = mergeNetscapeCookieContent(existingContent, convertedContent);

    fs.writeFileSync(COOKIE_FILE_PATH, finalContent.trim(), "utf-8");
    fs.writeFileSync(USER_COOKIE_BACKUP_PATH, finalContent.trim(), "utf-8");
    fs.writeFileSync(PERMANENT_COOKIE_PATH, finalContent.trim(), "utf-8");

    const lines = finalContent.split("\n").filter((l) => l.trim().length > 0 && (!l.startsWith("#") || l.startsWith("#HttpOnly_")));
    const hasInstagramSession = finalContent.includes("sessionid");
    const hasYouTubeSession = finalContent.includes("SAPISID") || finalContent.includes("LOGIN_INFO") || finalContent.includes("SID");

    // Automatically sync Instagram lines to dedicated platform cookie file
    const igLines = lines.filter((l) => l.includes(".instagram.com") || l.includes("sessionid"));
    if (igLines.length > 0) {
      const igPath = getPlatformCookiePath("instagram");
      fs.writeFileSync(igPath, ["# Netscape HTTP Cookie File", ...igLines].join("\n") + "\n", "utf-8");
    }

    let statusMsg = `Successfully saved ${lines.length} cookie entries permanently.`;
    if (hasInstagramSession) {
      statusMsg += " Instagram session cookie (sessionid) active.";
    }

    safeJson(res, 200, {
      success: true,
      linesCount: lines.length,
      hasInstagramSession,
      hasYouTubeSession,
      message: statusMsg
    });
  } catch (err: any) {
    safeJson(res, 500, { error: `Failed to save cookies: ${err.message}` });
  }
});

// API: Delete Cookies
app.delete("/api/cookies", (req, res) => {
  try {
    if (fs.existsSync(COOKIE_FILE_PATH)) {
      fs.unlinkSync(COOKIE_FILE_PATH);
    }
    if (fs.existsSync(USER_COOKIE_BACKUP_PATH)) {
      fs.unlinkSync(USER_COOKIE_BACKUP_PATH);
    }
    if (fs.existsSync(PERMANENT_COOKIE_PATH)) {
      fs.unlinkSync(PERMANENT_COOKIE_PATH);
    }
    safeJson(res, 200, { success: true, message: "Cookies removed." });
  } catch (err: any) {
    safeJson(res, 500, { error: `Failed to delete cookies: ${err.message}` });
  }
});

// API: Test Cookies with YouTube, Instagram, or Custom URL
app.post("/api/cookies/test", async (req, res) => {
  const { platform, url: customUrl } = req.body || {};
  let testUrl = (typeof customUrl === "string" && customUrl.trim()) ? customUrl.trim() : "";

  if (!testUrl) {
    if (platform === "instagram") {
      testUrl = "https://www.instagram.com/reel/Dd75uqqymQs/";
    } else {
      // Default to a widely playable official video that verifies session authentication
      testUrl = "https://www.youtube.com/watch?v=jNQXAC9IVRw";
    }
  }

  const cookieArgs = getCookieArgs(testUrl);
  const igPath = getPlatformCookiePath("instagram");
  const hasIgCookie = fs.existsSync(igPath) && fs.statSync(igPath).size > 10;
  const hasCookiesFile = fs.existsSync(COOKIE_FILE_PATH) && fs.statSync(COOKIE_FILE_PATH).size > 10;
  if (!hasCookiesFile && !fs.existsSync(PERMANENT_COOKIE_PATH) && !hasIgCookie) {
    return safeJson(res, 400, { success: false, error: "No cookies currently saved to test." });
  }

  let cookieContent = "";
  try {
    cookieContent = fs.readFileSync(fs.existsSync(COOKIE_FILE_PATH) ? COOKIE_FILE_PATH : PERMANENT_COOKIE_PATH, "utf-8");
  } catch {}

  const isYouTubeTest = testUrl.includes("youtube.com") || testUrl.includes("youtu.be");
  const isInstagramTest = testUrl.includes("instagram.com");

  const hasYouTubeSID =
    cookieContent.includes("\tSID\t") ||
    cookieContent.includes(" SID=") ||
    cookieContent.includes("\t__Secure-3PSID\t") ||
    cookieContent.includes("\t__Secure-1PSID\t");
  const hasYouTubeLoginInfo = cookieContent.includes("\tLOGIN_INFO\t");
  const hasYouTubeSAPISID =
    cookieContent.includes("\tSAPISID\t") ||
    cookieContent.includes("\t__Secure-3PAPISID\t");

  try {
    const args = [
      ...cookieArgs,
      "--dump-json",
      "--no-playlist",
      "--skip-download"
    ];

    if (!isYouTubeTest) {
      args.push(
        "--user-agent",
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36"
      );
    } else if (!cookieArgs.some(a => a === "--cookies")) {
      // Only force mobile clients if no cookies are passed, as ios/android clients ignore cookie files
      args.push("--extractor-args", "youtube:player_client=ios,android,web;player_skip=configs");
    }

    args.push(testUrl);

    const child = spawn(resolvedYtDlpPath, args, {
      timeout: 20000,
      env: {
        ...process.env,
        PATH: `${process.env.PATH || ''}:/usr/bin:/usr/local/bin:/bin:/usr/sbin:/sbin`
      }
    });

    let stdout = "";
    let stderr = "";

    child.stdout?.on("data", d => stdout += d.toString());
    child.stderr?.on("data", d => stderr += d.toString());

    child.on("close", (code) => {
      if (code === 0 && stdout) {
        try {
          const info = JSON.parse(stdout);
          return safeJson(res, 200, {
            success: true,
            title: info.title || "Metadata verified",
            message: `Authentication verified successfully on ${isYouTubeTest ? 'YouTube' : isInstagramTest ? 'Instagram' : 'platform'}! Media resolved without bot detection.`,
            hasYouTubeSID,
            hasYouTubeLoginInfo,
            hasYouTubeSAPISID,
            testUrl
          });
        } catch {}
      }

      const isRotated = stderr.includes("rotated in the browser") || stderr.includes("no longer valid");
      const isBot = stderr.includes("Sign in to confirm you’re not a bot");

      if (isRotated || isBot) {
        let detailMsg = "";
        let errorMsg = "";
        if (isRotated) {
          errorMsg = "YouTube rotated your session cookies because an active browser tab refreshed tokens. Please export fresh cookies using the Incognito + robots.txt method.";
          detailMsg = "YouTube detected that these cookies were rotated/invalidated by an open browser tab. Use the anti-rotation method: Open Incognito -> Log in to YouTube -> Navigate to https://www.youtube.com/robots.txt (this stops background token rotation) -> Export cookies -> Close the Incognito tab immediately -> Paste here.";
        } else if (isBot && hasYouTubeLoginInfo && hasYouTubeSID) {
          errorMsg = "This specific video requires a browser-bound Proof-of-Origin (PO) token on cloud IP addresses. Other YouTube videos authenticate normally.";
          detailMsg = "YouTube requires a client-bound Proof-of-Origin (PO) token for this specific video. Try testing or downloading standard videos (like music videos or tutorials), which resolve and download properly with your saved cookies.";
        } else if (!hasYouTubeLoginInfo) {
          errorMsg = "Missing 'LOGIN_INFO' cookie in your export. YouTube requires LOGIN_INFO to authenticate requests from cloud hosting servers.";
          detailMsg = "Please open youtube.com while actively signed into your account, play any video for 2-3 seconds, then export cookies using 'Get cookies.txt LOCALLY' or 'Cookie-Editor' and paste here.";
        } else if (!hasYouTubeSID) {
          errorMsg = "Missing account session token ('SID' or '__Secure-3PSID').";
          detailMsg = "Please ensure you are logged into YouTube in your browser before exporting.";
        } else {
          errorMsg = "YouTube detected bot activity on the server IP.";
          detailMsg = "Export fresh cookies from an Incognito tab at youtube.com/robots.txt and close the tab immediately.";
        }

        return safeJson(res, 200, {
          success: false,
          botDetected: true,
          isRotated,
          error: errorMsg,
          guidance: detailMsg,
          hasYouTubeSID,
          hasYouTubeLoginInfo,
          hasYouTubeSAPISID,
          testUrl
        });
      }

      if (isInstagramTest) {
        return safeJson(res, 200, {
          success: false,
          error: "Instagram returned an empty media response or requires login session.",
          guidance: "Please add your Instagram 'sessionid' cookie: Log in to instagram.com -> Press F12 -> Application -> Cookies -> instagram.com -> copy the value of 'sessionid' and paste into Instagram Cookie Profile in Settings.",
          testUrl
        });
      }

      return safeJson(res, 200, {
        success: code === 0,
        message: code === 0 ? "Test passed" : "Test failed with code " + code,
        stderr: stderr.slice(0, 400),
        testUrl
      });
    });
  } catch (err: any) {
    safeJson(res, 500, { success: false, error: err.message });
  }
});

// API: Lightweight Verify Cookies with YouTube (checks for HTTP 403 Forbidden & bot rejection)
app.all(["/api/cookies/verify", "/api/cookies/validate"], async (req, res) => {
  const cookieArgs = getCookieArgs();
  const hasCookiesFile =
    (fs.existsSync(COOKIE_FILE_PATH) && fs.statSync(COOKIE_FILE_PATH).size > 10) ||
    (fs.existsSync(PERMANENT_COOKIE_PATH) && fs.statSync(PERMANENT_COOKIE_PATH).size > 10);

  if (!hasCookiesFile) {
    return safeJson(res, 200, {
      success: false,
      is403: false,
      error: "No cookies currently saved to verify. Please paste and save your YouTube cookies first.",
      guidance: "Export cookies using 'Cookie-Editor' or 'Get cookies.txt LOCALLY' extension, then click 'Save Cookies (Permanent)'."
    });
  }

  let cookieContent = "";
  try {
    cookieContent = fs.readFileSync(fs.existsSync(COOKIE_FILE_PATH) ? COOKIE_FILE_PATH : PERMANENT_COOKIE_PATH, "utf-8");
  } catch {}

  const hasYouTubeSID =
    cookieContent.includes("\tSID\t") ||
    cookieContent.includes(" SID=") ||
    cookieContent.includes("\t__Secure-3PSID\t") ||
    cookieContent.includes("\t__Secure-1PSID\t");
  const hasYouTubeLoginInfo = cookieContent.includes("\tLOGIN_INFO\t");
  const hasYouTubeSAPISID =
    cookieContent.includes("\tSAPISID\t") ||
    cookieContent.includes("\t__Secure-3PAPISID\t");

  const testUrl = (req.body?.url && typeof req.body.url === "string" && req.body.url.trim())
    ? req.body.url.trim()
    : "https://www.youtube.com/watch?v=jNQXAC9IVRw";

  try {
    const args = [
      ...cookieArgs,
      "--skip-download",
      "--no-playlist",
      "--no-warnings",
      "--extractor-args", "youtube:player_client=ios,android,web;player_skip=configs",
      "--print", "%(title)s",
      testUrl
    ];

    const child = spawn(resolvedYtDlpPath, args, {
      timeout: 12000,
      env: {
        ...process.env,
        PATH: `${process.env.PATH || ''}:/usr/bin:/usr/local/bin:/bin:/usr/sbin:/sbin`
      }
    });

    let stdout = "";
    let stderr = "";

    child.stdout?.on("data", d => stdout += d.toString());
    child.stderr?.on("data", d => stderr += d.toString());

    child.on("close", (code) => {
      const outputText = (stdout + " " + stderr).trim();
      const is403 =
        outputText.includes("403") ||
        outputText.includes("HTTP Error 403") ||
        outputText.includes("Forbidden") ||
        outputText.includes("HTTP error 403");
      const isRotated =
        outputText.includes("rotated in the browser") ||
        outputText.includes("no longer valid");
      const isBot =
        outputText.includes("Sign in to confirm you’re not a bot") ||
        outputText.includes("bot verification") ||
        outputText.includes("confirm you're not a bot");

      if (code === 0 && stdout.trim() && !is403 && !isBot && !isRotated) {
        const verifiedTitle = stdout.trim().split("\n")[0];
        return safeJson(res, 200, {
          success: true,
          status: 200,
          title: verifiedTitle,
          message: "YouTube accepted your cookies! Verified successfully with zero 403 Forbidden errors.",
          hasYouTubeSID,
          hasYouTubeLoginInfo,
          hasYouTubeSAPISID
        });
      }

      let errorMessage = "YouTube rejected the cookies.";
      let detailMsg = "";

      if (is403) {
        errorMessage = "HTTP 403 Forbidden: YouTube rejected your session credentials.";
        detailMsg = "YouTube reported HTTP 403 Forbidden. Your cookies have either expired, were rotated by your browser, or were exported from a signed-out state. Please export fresh cookies using Incognito at youtube.com/robots.txt.";
      } else if (isRotated) {
        errorMessage = "Cookies Rotated: YouTube invalidated the session token.";
        detailMsg = "An active browser tab rotated your session cookies. Please export fresh cookies from an Incognito window at youtube.com/robots.txt and close that window immediately.";
      } else if (isBot) {
        errorMessage = "Bot Verification Triggered: YouTube requires fresh authenticated cookies.";
        detailMsg = "YouTube flagged cloud request. Ensure your exported cookies contain LOGIN_INFO and SID tokens from an active logged-in session.";
      } else if (!hasYouTubeLoginInfo) {
        errorMessage = "Missing 'LOGIN_INFO' token in saved cookies.";
        detailMsg = "YouTube requires LOGIN_INFO to authenticate requests on cloud servers. Export cookies while logged into YouTube.";
      } else if (!hasYouTubeSID) {
        errorMessage = "Missing 'SID' or '__Secure-3PSID' authentication token.";
        detailMsg = "Log in to YouTube in your browser before exporting cookies.";
      } else {
        errorMessage = `YouTube verification check failed (${stderr.slice(0, 150) || 'exit code ' + code}).`;
        detailMsg = "Please verify your cookies format or export fresh cookies using the Netscape format.";
      }

      return safeJson(res, 200, {
        success: false,
        status: is403 ? 403 : 400,
        is403,
        isBot,
        isRotated,
        error: errorMessage,
        guidance: detailMsg,
        hasYouTubeSID,
        hasYouTubeLoginInfo,
        hasYouTubeSAPISID,
        details: stderr.slice(0, 300)
      });
    });
  } catch (err: any) {
    safeJson(res, 500, { success: false, error: `Verification failed: ${err.message}` });
  }
});

// API: Pause Download
app.post(["/api/pause/:id", "/api/jobs/:id/pause"], (req, res) => {
  const { id } = req.params;
  const task = activeTasks.get(id);
  if (!task) {
    return safeJson(res, 404, { error: "Download task not found" });
  }

  if (task.process && typeof task.process === "object" && "kill" in task.process) {
    try {
      (task.process as ChildProcess).kill("SIGSTOP");
      task.status = "paused";
      return safeJson(res, 200, { success: true, status: "paused" });
    } catch (e: any) {
      console.warn("Pause signal error:", e.message);
    }
  }

  task.status = "paused";
  safeJson(res, 200, { success: true, status: "paused" });
});

// API: Resume Download
app.post(["/api/resume/:id", "/api/jobs/:id/resume"], (req, res) => {
  const { id } = req.params;
  const task = activeTasks.get(id);
  if (!task) {
    return safeJson(res, 404, { error: "Download task not found" });
  }

  if (task.process && typeof task.process === "object" && "kill" in task.process) {
    try {
      (task.process as ChildProcess).kill("SIGCONT");
      task.status = "downloading";
      return safeJson(res, 200, { success: true, status: "downloading" });
    } catch (e: any) {
      console.warn("Resume signal error:", e.message);
    }
  }

  task.status = "downloading";
  safeJson(res, 200, { success: true, status: "downloading" });
});

// API: Cancel Download
app.post(["/api/cancel/:id", "/api/jobs/:id/cancel"], (req, res) => {
  const { id } = req.params;
  const task = activeTasks.get(id);
  if (!task) {
    // Also check and remove from batchDownloadQueue if present
    const qIdx = batchDownloadQueue.findIndex((q) => q.taskId === id);
    if (qIdx !== -1) {
      batchDownloadQueue.splice(qIdx, 1);
      triggerNextInBatchQueue();
    }
    return safeJson(res, 404, { error: "Download task not found" });
  }

  task.status = "cancelled";
  if (task.process) {
    try {
      if (typeof task.process === 'object' && 'kill' in task.process) {
        (task.process as ChildProcess).kill("SIGKILL");
      } else {
        clearInterval(task.process as any);
      }
    } catch (e) {}
  }

  // Remove from batch queue if waiting
  const qIdx = batchDownloadQueue.findIndex((q) => q.taskId === id);
  if (qIdx !== -1) {
    batchDownloadQueue.splice(qIdx, 1);
  }

  try {
    if (task.filepath && fs.existsSync(task.filepath)) {
      fs.unlinkSync(task.filepath);
    }
  } catch (e) {}

  // Retain cancelled task in memory for 2 minutes so UI pollers have ample time to read status
  setTimeout(() => activeTasks.delete(id), 120000);
  triggerNextInBatchQueue();
  safeJson(res, 200, { success: true, message: "Download cancelled" });
});

// API: Cancel All Batch Tasks
app.post("/api/batch-cancel-all", (req, res) => {
  batchDownloadQueue.length = 0;
  for (const [id, task] of activeTasks.entries()) {
    if (task.status === "downloading" || task.status === "queued" || task.status === "processing") {
      task.status = "cancelled";
      if (task.process) {
        try {
          if (typeof task.process === 'object' && 'kill' in task.process) {
            (task.process as ChildProcess).kill("SIGKILL");
          } else {
            clearInterval(task.process as any);
          }
        } catch (e) {}
      }
      try {
        if (task.filepath && fs.existsSync(task.filepath)) {
          fs.unlinkSync(task.filepath);
        }
      } catch (e) {}
      setTimeout(() => activeTasks.delete(id), 120000);
    }
  }
  safeJson(res, 200, { success: true, message: "All batch tasks cancelled" });
});

// API: Batch ZIP Archive (Download multiple completed tasks as a single ZIP file)
app.post("/api/batch-zip", async (req, res) => {
  try {
    const { taskIds } = req.body || {};
    if (!Array.isArray(taskIds) || taskIds.length === 0) {
      return safeJson(res, 400, { error: "No taskIds provided" });
    }

    const filesToZip: { path: string; name: string }[] = [];
    const addedNames = new Set<string>();

    for (const tid of taskIds) {
      const task = activeTasks.get(tid);
      let resolvedPath = task?.filepath || task?.filePath;
      let resolvedName = task?.filename;

      if (!resolvedPath || !fs.existsSync(resolvedPath)) {
        if (fs.existsSync(TEMP_DIR)) {
          const matching = fs.readdirSync(TEMP_DIR).filter((f) => f.startsWith(tid) || (task?.filename && f === task.filename));
          if (matching.length > 0) {
            resolvedPath = path.join(TEMP_DIR, matching[0]);
            resolvedName = resolvedName || matching[0];
          }
        }
      }

      if (resolvedPath && fs.existsSync(resolvedPath)) {
        let finalName = resolvedName || path.basename(resolvedPath);
        let counter = 1;
        const parsed = path.parse(finalName);
        while (addedNames.has(finalName)) {
          finalName = `${parsed.name}_${counter}${parsed.ext}`;
          counter++;
        }
        addedNames.add(finalName);
        filesToZip.push({ path: resolvedPath, name: finalName });
      }
    }

    if (filesToZip.length === 0) {
      return safeJson(res, 404, { error: "No completed download files found for the selected tasks" });
    }

    const timestamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
    const zipName = `FluxLoad_Batch_${timestamp}.zip`;

    res.writeHead(200, {
      "Content-Type": "application/zip",
      "Content-Disposition": `attachment; filename="${zipName}"`,
      "Access-Control-Allow-Origin": "*",
    });

    const archive = archiver("zip", {
      zlib: { level: 6 },
    });

    archive.on("error", (err: any) => {
      console.error("[ZIP Archive Error]:", err);
      if (!res.headersSent) {
        res.status(500).json({ error: err.message });
      }
    });

    archive.pipe(res);

    for (const f of filesToZip) {
      archive.file(f.path, { name: f.name });
    }

    await archive.finalize();
  } catch (err: any) {
    console.error("[Batch ZIP Error]:", err);
    if (!res.headersSent) {
      safeJson(res, 500, { error: err.message || "Failed to generate ZIP archive" });
    }
  }
});

// API: Audio & Video Trimmer / Cutter
app.post("/api/trim-media", upload.single("file") as any, async (req, res) => {
  try {
    const { taskId, filename, startTime = 0, endTime, format = "mp3", audioBitrate = "320k", volume = 1, fadeIn, fadeOut } = req.body;
    let inputFilePath: string | null = null;
    let originalTitle = "audio_clip";

    if (req.file) {
      inputFilePath = req.file.path;
      originalTitle = path.parse(req.file.originalname).name;
    } else if (taskId) {
      const task = activeTasks.get(taskId);
      if (task?.filepath && fs.existsSync(task.filepath)) {
        inputFilePath = task.filepath;
        originalTitle = task.title || path.parse(task.filename || "audio").name;
      } else if (fs.existsSync(TEMP_DIR)) {
        const files = fs.readdirSync(TEMP_DIR);
        const match = files.find(f => f.startsWith(taskId));
        if (match) {
          inputFilePath = path.join(TEMP_DIR, match);
          originalTitle = path.parse(match).name;
        }
      }
    } else if (filename) {
      const p = path.join(TEMP_DIR, filename);
      if (fs.existsSync(p)) {
        inputFilePath = p;
        originalTitle = path.parse(filename).name;
      }
    }

    if (!inputFilePath || !fs.existsSync(inputFilePath)) {
      return safeJson(res, 404, { error: "Source file not found to trim" });
    }

    const startSec = Math.max(0, parseFloat(startTime) || 0);
    const endSec = endTime !== undefined && endTime !== "" && !isNaN(parseFloat(endTime)) ? Math.max(startSec + 0.5, parseFloat(endTime)) : null;
    const durationSec = endSec ? (endSec - startSec) : null;

    const outExt = (format === "mp4" ? "mp4" : (format === "m4a" ? "m4a" : (format === "wav" ? "wav" : "mp3")));
    const trimTaskId = "trim_" + crypto.randomUUID().slice(0, 10);
    const cleanTitle = originalTitle.replace(/[^\w\s\u0980-\u09FF.-]/g, "_").trim() || "FluxLoad_Audio";
    const outFilename = `${cleanTitle}_cut.${outExt}`;
    const outFilePath = path.join(TEMP_DIR, `${trimTaskId}.${outExt}`);

    const ffmpegArgs: string[] = ["-y", "-ss", startSec.toString()];
    if (endSec !== null) {
      ffmpegArgs.push("-to", endSec.toString());
    }
    ffmpegArgs.push("-i", inputFilePath);

    const afFilters: string[] = [];
    const volNum = parseFloat(volume);
    if (!isNaN(volNum) && volNum !== 1) {
      afFilters.push(`volume=${volNum}`);
    }
    if (fadeIn === true || fadeIn === "true") {
      afFilters.push(`afade=t=in:ss=0:d=1`);
    }
    if ((fadeOut === true || fadeOut === "true") && durationSec && durationSec > 2) {
      const fadeStart = Math.max(0, durationSec - 1.5);
      afFilters.push(`afade=t=out:st=${fadeStart.toFixed(2)}:d=1.5`);
    }

    if (outExt === "mp3") {
      ffmpegArgs.push("-vn", "-c:a", "libmp3lame");
      if (audioBitrate === "320k" || audioBitrate === "320") {
        ffmpegArgs.push("-b:a", "320k");
      } else if (audioBitrate === "192k" || audioBitrate === "192") {
        ffmpegArgs.push("-b:a", "192k");
      } else {
        ffmpegArgs.push("-b:a", "128k");
      }
      if (afFilters.length > 0) {
        ffmpegArgs.push("-af", afFilters.join(","));
      }
    } else if (outExt === "m4a") {
      ffmpegArgs.push("-vn", "-c:a", "aac", "-b:a", "256k");
      if (afFilters.length > 0) {
        ffmpegArgs.push("-af", afFilters.join(","));
      }
    } else if (outExt === "wav") {
      ffmpegArgs.push("-vn", "-c:a", "pcm_s16le");
      if (afFilters.length > 0) {
        ffmpegArgs.push("-af", afFilters.join(","));
      }
    } else {
      ffmpegArgs.push("-c:v", "libx264", "-c:a", "aac", "-preset", "veryfast");
      if (afFilters.length > 0) {
        ffmpegArgs.push("-af", afFilters.join(","));
      }
    }

    ffmpegArgs.push(outFilePath);

    const proc = spawn("ffmpeg", ffmpegArgs);
    let stderrLog = "";
    proc.stderr.on("data", (d) => {
      stderrLog += d.toString();
    });

    proc.on("close", (code) => {
      if (code === 0 && fs.existsSync(outFilePath)) {
        activeTasks.set(trimTaskId, {
          id: trimTaskId,
          url: "",
          title: cleanTitle + " (Trimmed)",
          type: outExt === "mp4" ? "video" : "audio",
          quality: "custom",
          format: outExt,
          status: "completed",
          progress: 100,
          speed: "done",
          downloadedSize: "",
          totalSize: "",
          eta: "Done",
          filename: outFilename,
          filepath: outFilePath,
          filePath: outFilePath,
          downloadUrl: `/api/file/${trimTaskId}?name=${encodeURIComponent(outFilename)}`,
        });

        safeJson(res, 200, {
          success: true,
          taskId: trimTaskId,
          filename: outFilename,
          downloadUrl: `/api/file/${trimTaskId}?name=${encodeURIComponent(outFilename)}`,
          streamUrl: `/api/file/${trimTaskId}?inline=true`,
        });
      } else {
        console.error("[Trimmer failed]:", stderrLog);
        safeJson(res, 500, { error: "Audio/Video trimming failed", details: stderrLog.slice(-400) });
      }
    });

    proc.on("error", (err) => {
      safeJson(res, 500, { error: `FFmpeg spawn error: ${err.message}` });
    });
  } catch (err: any) {
    safeJson(res, 500, { error: err.message || "Failed to process trim request" });
  }
});

// GET /api/media/server-preview (Stream a cached server video file safely with HTTP Range support)
app.get("/api/media/server-preview", (req, res) => {
  try {
    const rawName = typeof req.query.filename === "string" ? req.query.filename : "";
    const safeName = path.basename(rawName);
    if (!safeName || !fs.existsSync(TEMP_DIR)) {
      return safeJson(res, 404, { error: "Media file not found." });
    }
    const fullPath = path.join(TEMP_DIR, safeName);
    if (!fs.existsSync(fullPath)) {
      return safeJson(res, 404, { error: "Media file not found." });
    }
    const stat = fs.statSync(fullPath);
    const ext = path.extname(safeName).toLowerCase();
    const contentType =
      ext === ".webm" ? "video/webm" : ext === ".mkv" ? "video/x-matroska" : ext === ".mov" ? "video/quicktime" : "video/mp4";

    const range = req.headers.range;
    if (range) {
      const parts = range.replace(/bytes=/, "").split("-");
      const start = parseInt(parts[0], 10);
      const end = parts[1] ? parseInt(parts[1], 10) : stat.size - 1;
      const chunkSize = end - start + 1;
      res.writeHead(206, {
        "Content-Range": `bytes ${start}-${end}/${stat.size}`,
        "Accept-Ranges": "bytes",
        "Content-Length": chunkSize,
        "Content-Type": contentType,
      });
      fs.createReadStream(fullPath, { start, end }).pipe(res);
    } else {
      res.writeHead(200, {
        "Content-Length": stat.size,
        "Content-Type": contentType,
        "Accept-Ranges": "bytes",
      });
      fs.createReadStream(fullPath).pipe(res);
    }
  } catch (err: any) {
    safeJson(res, 500, { error: err?.message || "Failed to stream preview" });
  }
});

// POST /api/watermark-video (Watermark a downloaded or uploaded video with custom text and/or sticker overlay)
app.post("/api/watermark-video", upload.single("video") as any, async (req, res) => {
  let tempStickerPath: string | null = null;
  let uploadedInputPath: string | null = req.file?.path || null;

  const cleanupTempArtifacts = () => {
    if (tempStickerPath && fs.existsSync(tempStickerPath)) {
      try { fs.unlinkSync(tempStickerPath); } catch {}
    }
    if (uploadedInputPath && fs.existsSync(uploadedInputPath)) {
      try { fs.unlinkSync(uploadedInputPath); } catch {}
    }
  };

  try {
    const rawConfig = req.body?.config;
    let parsedConfigInput: any = {};
    if (typeof rawConfig === "string" && rawConfig.trim()) {
      try {
        parsedConfigInput = JSON.parse(rawConfig);
      } catch {
        parsedConfigInput = {};
      }
    } else if (rawConfig && typeof rawConfig === "object") {
      parsedConfigInput = rawConfig;
    }

    const watermarkCfg = normalizeWatermarkConfig(parsedConfigInput);
    const serverFilename = typeof req.body?.serverFilename === "string" ? path.basename(req.body.serverFilename) : "";
    const taskId = typeof req.body?.taskId === "string" ? req.body.taskId.trim() : "";

    let inputVideoPath: string | null = null;
    let baseTitle = "fluxload_video";

    if (req.file && fs.existsSync(req.file.path)) {
      inputVideoPath = req.file.path;
      baseTitle = path.parse(req.file.originalname || "video").name;
    } else if (taskId) {
      const task = activeTasks.get(taskId);
      const taskPath = task?.filePath || task?.filepath;
      if (taskPath && fs.existsSync(taskPath)) {
        inputVideoPath = taskPath;
        baseTitle = path.parse(task?.filename || task?.title || "video").name;
      }
    } else if (serverFilename && fs.existsSync(TEMP_DIR)) {
      const candidate = path.join(TEMP_DIR, serverFilename);
      if (fs.existsSync(candidate)) {
        inputVideoPath = candidate;
        baseTitle = path.parse(serverFilename).name;
      }
    }

    if (!inputVideoPath || !fs.existsSync(inputVideoPath)) {
      cleanupTempArtifacts();
      return safeJson(res, 404, { error: "Source video not found. Select a downloaded video or upload a local file." });
    }

    // Decode sticker data URL if needed for sticker or both mode
    const stickerDataUrl = typeof req.body?.stickerDataUrl === "string" ? req.body.stickerDataUrl.trim() : "";
    let hasSticker = false;
    if ((watermarkCfg.mode === "sticker" || watermarkCfg.mode === "both") && stickerDataUrl) {
      const match = stickerDataUrl.match(/^data:image\/(png|webp|jpeg|jpg);base64,([A-Za-z0-9+/=]+)$/);
      if (match) {
        const ext = match[1] === "jpeg" ? "jpg" : match[1];
        const buf = Buffer.from(match[2], "base64");
        if (buf.length > 0 && buf.length <= 10 * 1024 * 1024) {
          tempStickerPath = path.join(TEMP_DIR, `wm_sticker_${crypto.randomUUID().slice(0, 8)}.${ext}`);
          fs.writeFileSync(tempStickerPath, buf);
          hasSticker = true;
        }
      }
    }

    if (watermarkCfg.mode === "sticker" && !hasSticker) {
      cleanupTempArtifacts();
      return safeJson(res, 400, { error: "Sticker image data is missing for sticker watermark mode." });
    }

    const fontCandidates = [
      "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
      "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
    ];
    const fontFile = fontCandidates.find((p) => fs.existsSync(p)) || fontCandidates[0];

    const { filterComplex, mapVideo, appliedModes } = buildWatermarkFilterComplex({
      hasSticker,
      config: watermarkCfg,
      fontFile,
    });

    const wmJobId = `wm_${crypto.randomUUID().slice(0, 10)}`;
    const cleanBase = sanitizeFilename(baseTitle).replace(/_watermarked$/i, "") || "fluxload_video";
    const outFilename = `${cleanBase}_watermarked.mp4`;
    const outFilePath = path.join(TEMP_DIR, `${wmJobId}.mp4`);

    const ffmpegArgs: string[] = ["-y", "-i", inputVideoPath];
    if (hasSticker && tempStickerPath) {
      ffmpegArgs.push("-i", tempStickerPath);
    }
    ffmpegArgs.push(
      "-filter_complex",
      filterComplex,
      "-map",
      mapVideo,
      "-map",
      "0:a?",
      "-c:v",
      "libx264",
      "-preset",
      "fast",
      "-crf",
      "22",
      "-pix_fmt",
      "yuv420p",
      "-c:a",
      "aac",
      "-b:a",
      "192k",
      "-movflags",
      "+faststart",
      outFilePath
    );

    const startTime = Date.now();
    const proc = spawn("ffmpeg", ffmpegArgs);
    let stderrLog = "";
    proc.stderr?.on("data", (d) => {
      stderrLog += d.toString();
    });

    proc.on("close", (code) => {
      cleanupTempArtifacts();

      if (code === 0 && fs.existsSync(outFilePath) && fs.statSync(outFilePath).size > 1024) {
        const stat = fs.statSync(outFilePath);
        const formattedSize = formatBytesCompact(stat.size);
        const downloadUrl = `/api/file/${wmJobId}?download=true&filename=${encodeURIComponent(outFilename)}`;
        const streamUrl = `/api/file/${wmJobId}?inline=true&filename=${encodeURIComponent(outFilename)}`;

        const wmTask: ActiveTask = {
          id: wmJobId,
          url: "video-watermark",
          title: `${cleanBase} (Watermarked)`,
          type: "video",
          quality: "watermarked",
          format: "mp4",
          status: "completed",
          progress: 100,
          speed: "Done",
          downloadedSize: formattedSize,
          totalSize: formattedSize,
          eta: "00:00",
          filename: outFilename,
          filepath: outFilePath,
          filePath: outFilePath,
          downloadUrl,
        };

        const wantAutoUpload = String(req.body?.autoUploadTelegram || "").toLowerCase() === "true";
        let telegramAutoUploadQueued = false;
        let telegramAutoUploadNote: string | undefined;

        if (wantAutoUpload) {
          const tgCfg = getSavedTelegramConfig();
          if (!tgCfg.botToken) {
            telegramAutoUploadNote = "Telegram bot token is not configured.";
          } else if (tgCfg.botPaused) {
            telegramAutoUploadNote = "Bot is paused — unpause to auto-upload.";
          } else {
            (wmTask as any).forceTelegramBroadcast = true;
            if (watermarkCfg.text?.trim()) {
              (wmTask as any).customTelegramCaption = `${cleanBase} · ${watermarkCfg.text.trim()}`;
            }
            if (typeof req.body?.targetChats === "string" && req.body.targetChats.trim()) {
              const splitTargets = req.body.targetChats
                .split(/[,;\s]+/)
                .map((s: string) => s.trim())
                .filter(Boolean);
              if (splitTargets.length > 0) {
                (wmTask as any).customTelegramTargets = splitTargets;
              }
            }
            telegramAutoUploadQueued = true;
          }
        }

        activeTasks.set(wmJobId, wmTask);
        if (telegramAutoUploadQueued) {
          autoUploadCompletedTaskToTelegram(wmTask);
        }

        return safeJson(res, 200, {
          success: true,
          jobId: wmJobId,
          filename: outFilename,
          downloadUrl,
          streamUrl,
          fileSize: stat.size,
          formattedSize,
          appliedMode: appliedModes,
          durationMs: Date.now() - startTime,
          telegramAutoUploadQueued,
          telegramAutoUploadNote,
        });
      }

      if (fs.existsSync(outFilePath)) {
        try { fs.unlinkSync(outFilePath); } catch {}
      }
      console.error("[Video Watermark FFmpeg Failed]:", stderrLog.slice(-500));
      return safeJson(res, 500, {
        error: `Watermarking failed: ${stderrLog.trim().split("\n").slice(-2).join(" ") || "FFmpeg error"}`,
      });
    });

    proc.on("error", (err) => {
      cleanupTempArtifacts();
      return safeJson(res, 500, { error: `FFmpeg spawn error: ${err.message}` });
    });
  } catch (err: any) {
    cleanupTempArtifacts();
    return safeJson(res, 500, { error: err?.message || "Failed to watermark video" });
  }
});

// API: Get File & Auto Cleanup (Streaming implementation with Mobile & Safari Range Support)
app.all(["/api/file/:jobId", "/api/jobs/:jobId/file", "/api/download/:jobId"], (req, res) => {
  if (req.method !== "GET" && req.method !== "HEAD") {
    return res.status(405).json({ error: "Method not allowed. Use GET or HEAD." });
  }

  const jobId = req.params.jobId;
  let job = (activeTasks.get(jobId) as any) || jobs.get(jobId);

  if (!job) {
    // Search activeTasks by shortId or filename
    for (const [tId, t] of activeTasks.entries()) {
      if (tId.includes(jobId) || jobId.includes(tId) || (t.filename && t.filename.includes(jobId))) {
        job = t;
        break;
      }
    }
  }

  if (!job) {
    const shortId = jobId.length > 8 ? jobId.slice(0, 8) : jobId;
    try {
      if (fs.existsSync(TEMP_DIR)) {
        const files = fs.readdirSync(TEMP_DIR);
        const matched = files.find(f => (f.includes(jobId) || f.includes(shortId)) && !f.endsWith('.part') && !f.endsWith('.ytdl'));
        if (matched) {
          const fallbackPath = path.join(TEMP_DIR, matched);
          job = {
            id: jobId,
            url: "",
            type: "video",
            quality: "best",
            format: matched.endsWith('.mp3') ? 'mp3' : 'mp4',
            status: "completed",
            progress: 100,
            speed: "0",
            downloadedSize: "100%",
            totalSize: "100%",
            eta: "00:00",
            filename: matched,
            filePath: fallbackPath,
            filepath: fallbackPath
          };
          jobs.set(jobId, job);
        }
      }
    } catch {}
  }

  const filePath = job?.filePath || job?.filepath;

  if (!filePath || !fs.existsSync(filePath)) {
    return res.status(404).json({ error: "Media file not found or expired. Please download again." });
  }

  const stat = fs.statSync(filePath);
  if (stat.size < 1024) {
    return res.status(404).json({ error: "Media file is invalid or incomplete." });
  }

  const userGivenName = extractFirstQueryString(req.query.filename) || extractFirstQueryString(req.query.name);
  let rawFilename = userGivenName || job?.filename || path.basename(filePath);
  const ext = (path.extname(filePath) || ".mp4").toLowerCase();

  // Strip media extension from base to avoid double extensions like name.mp4.mp4
  const baseWithoutExt = rawFilename.replace(/\.(mp4|webm|mkv|mp3|m4a|wav|opus|ogg|flv|avi|mov)$/i, '');
  const cleanBase = sanitizeFilename(baseWithoutExt) || path.basename(filePath, ext) || "media_download";
  const downloadFilename = `${cleanBase}${ext}`;

  // Determine MIME type
  let contentType = "application/octet-stream";
  if (ext === ".mp4") contentType = "video/mp4";
  else if (ext === ".webm") contentType = "video/webm";
  else if (ext === ".mkv") contentType = "video/x-matroska";
  else if (ext === ".mp3") contentType = "audio/mpeg";
  else if (ext === ".m4a") contentType = "audio/mp4";
  else if (ext === ".wav") contentType = "audio/wav";
  else if (ext === ".ogg" || ext === ".opus") contentType = "audio/ogg";

  // Optimize socket timeouts for large files (20+ min videos, 500MB+)
  req.setTimeout(0);
  res.setTimeout(0);

  const safeAsciiFilename = makeSafeAsciiFilename(downloadFilename);
  const encodedUtf8Filename = encodeURIComponent(downloadFilename)
    .replace(/['()]/g, escape)
    .replace(/\*/g, '%2A');
  const isInline = req.query.inline === "true" ||
                   req.query.view === "true" ||
                   Boolean(req.headers.range) ||
                   req.headers["sec-fetch-dest"] === "video" ||
                   req.headers["sec-fetch-dest"] === "audio";
  const isExplicitDownload = req.query.download === "true";
  const contentDisposition = (!isExplicitDownload && isInline)
    ? `inline; filename="${safeAsciiFilename}"; filename*=UTF-8''${encodedUtf8Filename}`
    : `attachment; filename="${safeAsciiFilename}"; filename*=UTF-8''${encodedUtf8Filename}`;

  const clientOrigin = req.headers.origin;
  const baseCorsHeaders: Record<string, string | number> = {
    "Access-Control-Allow-Origin": clientOrigin || "*",
    "Access-Control-Allow-Methods": "GET, HEAD, OPTIONS",
    "Access-Control-Allow-Headers": "Range, Content-Type, Authorization, Accept, Origin, sec-fetch-dest",
    "Access-Control-Expose-Headers": "Content-Length, Content-Range, Content-Disposition, Accept-Ranges, Content-Type",
    "Cross-Origin-Resource-Policy": "cross-origin",
  };
  if (clientOrigin) {
    baseCorsHeaders["Access-Control-Allow-Credentials"] = "true";
  }

  // HEAD method support: Mobile Safari & Chrome inspect Content-Length/Accept-Ranges before saving
  if (req.method === "HEAD") {
    res.writeHead(200, {
      "Content-Type": contentType,
      "Content-Disposition": contentDisposition,
      "Content-Length": stat.size,
      "Accept-Ranges": "bytes",
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "public, max-age=86400, no-transform",
      ...baseCorsHeaders,
    });
    return res.end();
  }

  // Handle Range requests (required for Mobile Safari iOS, Android Chrome, and browser seek bars)
  const rangeHeader = req.headers.range;
  if (rangeHeader) {
    const match = rangeHeader.match(/bytes=(\d*)-(\d*)/);
    if (match) {
      let start = match[1] ? parseInt(match[1], 10) : NaN;
      let end = match[2] ? parseInt(match[2], 10) : NaN;

      if (isNaN(start) && !isNaN(end)) {
        // Suffix range request (e.g., bytes=-500)
        start = Math.max(0, stat.size - end);
        end = stat.size - 1;
      } else if (!isNaN(start) && isNaN(end)) {
        // From start to end (e.g., bytes=0-)
        end = stat.size - 1;
      }

      if (isNaN(start) || start >= stat.size || end < start) {
        res.writeHead(416, {
          "Content-Range": `bytes */${stat.size}`,
          "Accept-Ranges": "bytes",
          ...baseCorsHeaders,
        });
        return res.end();
      }

      if (end >= stat.size) {
        end = stat.size - 1;
      }

      // Clamp max chunk to 20MB to stay safely under Cloud Run's 32MB single response limit
      // Mobile Safari and Chrome automatically issue sequential Range requests for the remaining bytes
      const maxRangeChunk = 20 * 1024 * 1024;
      if (end - start + 1 > maxRangeChunk) {
        end = start + maxRangeChunk - 1;
      }

      const chunksize = end - start + 1;
      res.writeHead(206, {
        "Content-Range": `bytes ${start}-${end}/${stat.size}`,
        "Accept-Ranges": "bytes",
        "Content-Length": chunksize,
        "Content-Type": contentType,
        "Content-Disposition": contentDisposition,
        "Cache-Control": "public, max-age=86400, no-transform",
        "X-Accel-Buffering": "no",
        ...baseCorsHeaders,
      });

      const partialStream = fs.createReadStream(filePath, { start, end });
      partialStream.pipe(res);
      req.on("close", () => {
        partialStream.destroy();
      });
      return;
    }
  }

  // Non-range full stream (Cloud Run 32 MiB compliant):
  // When Content-Length is omitted on large files (>25MB), Node.js streams via chunked transfer
  const responseHeaders: Record<string, string | number> = {
    "Content-Type": contentType,
    "Content-Disposition": contentDisposition,
    "X-Content-Type-Options": "nosniff",
    "Cache-Control": "public, max-age=86400, no-transform",
    "Accept-Ranges": "bytes",
    "X-Accel-Buffering": "no",
    ...baseCorsHeaders,
  };

  if (stat.size <= 25 * 1024 * 1024) {
    responseHeaders["Content-Length"] = stat.size;
  }

  res.writeHead(200, responseHeaders);

  const fileStream = fs.createReadStream(filePath, { highWaterMark: 1024 * 1024 });
  fileStream.pipe(res);

  fileStream.on("error", (streamErr) => {
    console.error("[Download Stream Error]:", streamErr);
    if (!res.headersSent) {
      res.status(500).end();
    } else {
      res.end();
    }
  });

  req.on("close", () => {
    fileStream.destroy();
  });
});

// POST /api/transcode-h264/:jobId - Fix video by converting to universal H.264
app.post("/api/transcode-h264/:jobId", async (req, res) => {
  const jobId = req.params.jobId;
  let job = (activeTasks.get(jobId) as any) || jobs.get(jobId);
  const filePath = job?.filePath || job?.filepath;
  if (!filePath || !fs.existsSync(filePath)) {
    return safeJson(res, 404, { error: "Media file not found or expired. Please re-download." });
  }
  try {
    const fixedPath = await ensureUniversalBrowserCompatibility(filePath, true);
    if (job) {
      job.filePath = fixedPath;
      job.filepath = fixedPath;
      job.streamUrl = `/api/file/${jobId}?inline=true`;
    }
    safeJson(res, 200, {
      success: true,
      message: "Video converted to universal H.264 MP4 with web faststart.",
      streamUrl: `/api/file/${jobId}?inline=true`,
      downloadUrl: `/api/file/${jobId}?filename=${encodeURIComponent(job?.filename || path.basename(fixedPath))}`,
    });
  } catch (err: any) {
    safeJson(res, 500, { error: `Transcode failed: ${err.message}` });
  }
});

// ==========================================
// TELEGRAM BOT & CHANNEL INTEGRATION ROUTES
// ==========================================
const TELEGRAM_CONFIG_PATH = path.join(process.cwd(), "tmp", "telegram_config.json");
const TELEGRAM_SAVED_PATH = path.join(process.cwd(), "telegram_saved.json");
const TELEGRAM_HISTORY_PATH = path.join(process.cwd(), "telegram_history.json");
const TELEGRAM_HISTORY_TMP_PATH = path.join(process.cwd(), "tmp", "telegram_history.json");

interface TelegramHistoryEntry {
  id: string;
  taskId?: string;
  title: string;
  filename: string;
  formattedSize: string;
  fileSizeBytes: number;
  channelTitle?: string;
  targetChat: string;
  channelPostUrl?: string;
  uploadedAt: string;
  speed?: string;
  durationSeconds?: number;
  status: 'completed' | 'failed';
  error?: string;
}

function getTelegramHistory(): TelegramHistoryEntry[] {
  for (const p of [TELEGRAM_HISTORY_PATH, TELEGRAM_HISTORY_TMP_PATH]) {
    if (fs.existsSync(p)) {
      try {
        const raw = fs.readFileSync(p, "utf-8");
        const list = JSON.parse(raw);
        if (Array.isArray(list)) return list;
      } catch {}
    }
  }
  return [];
}

function saveTelegramHistory(list: TelegramHistoryEntry[]) {
  try {
    const data = JSON.stringify(list.slice(0, 300), null, 2);
    if (!fs.existsSync(path.dirname(TELEGRAM_HISTORY_TMP_PATH))) {
      fs.mkdirSync(path.dirname(TELEGRAM_HISTORY_TMP_PATH), { recursive: true });
    }
    fs.writeFileSync(TELEGRAM_HISTORY_PATH, data, "utf-8");
    fs.writeFileSync(TELEGRAM_HISTORY_TMP_PATH, data, "utf-8");
  } catch (err) {
    console.warn("[Telegram History Save Error]", err);
  }
}

function appendTelegramHistory(entry: TelegramHistoryEntry) {
  try {
    const existing = getTelegramHistory();
    const filtered = existing.filter(item => item.id !== entry.id);
    filtered.unshift(entry);
    saveTelegramHistory(filtered);
  } catch (e) {
    console.warn("[Append Telegram History Error]", e);
  }
}

const TELEGRAM_WEBHOOK_LOGS_PATH = path.join(process.cwd(), "telegram_webhook_logs.json");
const TELEGRAM_WEBHOOK_LOGS_TMP_PATH = path.join(process.cwd(), "tmp", "telegram_webhook_logs.json");
let webhookEventLogsCache: TelegramWebhookLogEntry[] | null = null;

function getTelegramWebhookLogs(): TelegramWebhookLogEntry[] {
  if (webhookEventLogsCache) return webhookEventLogsCache;
  for (const p of [TELEGRAM_WEBHOOK_LOGS_PATH, TELEGRAM_WEBHOOK_LOGS_TMP_PATH]) {
    if (fs.existsSync(p)) {
      try {
        const raw = fs.readFileSync(p, "utf-8");
        const list = JSON.parse(raw);
        if (Array.isArray(list)) {
          webhookEventLogsCache = list;
          return webhookEventLogsCache;
        }
      } catch {}
    }
  }
  webhookEventLogsCache = [];
  return webhookEventLogsCache;
}

function saveTelegramWebhookLogs(list: TelegramWebhookLogEntry[]) {
  const sliced = list.slice(0, 250);
  webhookEventLogsCache = sliced;
  try {
    const data = JSON.stringify(sliced, null, 2);
    if (!fs.existsSync(path.dirname(TELEGRAM_WEBHOOK_LOGS_TMP_PATH))) {
      fs.mkdirSync(path.dirname(TELEGRAM_WEBHOOK_LOGS_TMP_PATH), { recursive: true });
    }
    fs.writeFileSync(TELEGRAM_WEBHOOK_LOGS_PATH, data, "utf-8");
    fs.writeFileSync(TELEGRAM_WEBHOOK_LOGS_TMP_PATH, data, "utf-8");
  } catch (err) {
    console.warn("[Webhook Logs Save Error]", err);
  }
}

const TELEGRAM_BOT_USERS_PATH = path.join(process.cwd(), "telegram_bot_users.json");
const TELEGRAM_BOT_USERS_TMP_PATH = path.join(process.cwd(), "tmp", "telegram_bot_users.json");
let botUsersCache: BotUserRecord[] | null = null;

function getSavedBotUsers(): BotUserRecord[] {
  if (botUsersCache) return botUsersCache;
  for (const p of [TELEGRAM_BOT_USERS_PATH, TELEGRAM_BOT_USERS_TMP_PATH]) {
    if (fs.existsSync(p)) {
      try {
        const raw = fs.readFileSync(p, "utf-8");
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          botUsersCache = parsed;
          return botUsersCache;
        }
      } catch {}
    }
  }
  botUsersCache = [];
  return botUsersCache;
}

function saveBotUsers(list: BotUserRecord[]) {
  const sliced = list.slice(0, 500);
  botUsersCache = sliced;
  try {
    const data = JSON.stringify(sliced, null, 2);
    if (!fs.existsSync(path.dirname(TELEGRAM_BOT_USERS_TMP_PATH))) {
      fs.mkdirSync(path.dirname(TELEGRAM_BOT_USERS_TMP_PATH), { recursive: true });
    }
    fs.writeFileSync(TELEGRAM_BOT_USERS_PATH, data, "utf-8");
    fs.writeFileSync(TELEGRAM_BOT_USERS_TMP_PATH, data, "utf-8");
  } catch (err) {
    console.warn("[Bot Users Save Error]", err);
  }
}

function recordBotUsersFromUpdates(updates: any[], source: BotUserRecord["source"] = "webhook"): BotUserRecord[] {
  const extracted: BotUserRecord[] = [];
  for (const u of updates) {
    const rec = extractUserFromTelegramUpdate(u, source);
    if (rec) extracted.push(rec);
  }
  if (extracted.length > 0) {
    const merged = mergeBotUsersList(getSavedBotUsers(), extracted);
    saveBotUsers(merged);
  }
  return extracted;
}

const TELEGRAM_SUBSCRIBER_HISTORY_PATH = path.join(process.cwd(), "telegram_subscriber_history.json");
const TELEGRAM_SUBSCRIBER_HISTORY_TMP_PATH = path.join(process.cwd(), "tmp", "telegram_subscriber_history.json");
let subscriberHistoryCache: SubscriberSnapshot[] | null = null;

function getTelegramSubscriberHistory(): SubscriberSnapshot[] {
  if (subscriberHistoryCache) return subscriberHistoryCache;
  for (const p of [TELEGRAM_SUBSCRIBER_HISTORY_PATH, TELEGRAM_SUBSCRIBER_HISTORY_TMP_PATH]) {
    if (fs.existsSync(p)) {
      try {
        const raw = fs.readFileSync(p, "utf-8");
        const list = JSON.parse(raw);
        if (Array.isArray(list)) {
          subscriberHistoryCache = list;
          return subscriberHistoryCache;
        }
      } catch {}
    }
  }
  subscriberHistoryCache = [];
  return subscriberHistoryCache;
}

function saveTelegramSubscriberHistory(list: SubscriberSnapshot[]) {
  const sorted = [...list].sort((a, b) => a.date.localeCompare(b.date)).slice(-365);
  subscriberHistoryCache = sorted;
  try {
    const data = JSON.stringify(sorted, null, 2);
    if (!fs.existsSync(path.dirname(TELEGRAM_SUBSCRIBER_HISTORY_TMP_PATH))) {
      fs.mkdirSync(path.dirname(TELEGRAM_SUBSCRIBER_HISTORY_TMP_PATH), { recursive: true });
    }
    fs.writeFileSync(TELEGRAM_SUBSCRIBER_HISTORY_PATH, data, "utf-8");
    fs.writeFileSync(TELEGRAM_SUBSCRIBER_HISTORY_TMP_PATH, data, "utf-8");
  } catch (err) {
    console.warn("[Subscriber History Save Error]", err);
  }
}

function upsertDailySubscriberSnapshot(byChannel: Record<string, number>): SubscriberSnapshot | null {
  const entries = Object.entries(byChannel).filter(([, count]) => typeof count === "number" && count >= 0);
  if (entries.length === 0) return null;
  const now = new Date();
  const date = now.toISOString().slice(0, 10);
  const existing = getTelegramSubscriberHistory();
  const prevToday = existing.find((s) => s.date === date);
  const mergedByChannel: Record<string, number> = {
    ...(prevToday?.byChannel || {}),
    ...Object.fromEntries(entries),
  };
  const totalSubscribers = Object.values(mergedByChannel).reduce((sum, n) => sum + (Number(n) || 0), 0);
  const snapshot: SubscriberSnapshot = {
    date,
    timestamp: now.toISOString(),
    totalSubscribers,
    byChannel: mergedByChannel,
  };
  saveTelegramSubscriberHistory([...existing.filter((s) => s.date !== date), snapshot]);
  return snapshot;
}

function appendTelegramWebhookLog(
  partial: Omit<TelegramWebhookLogEntry, "id" | "timestamp"> & { id?: string; timestamp?: string }
) {
  try {
    const existing = getTelegramWebhookLogs();
    const entry: TelegramWebhookLogEntry = {
      id: partial.id || `whlog_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      timestamp: partial.timestamp || new Date().toISOString(),
      direction: partial.direction,
      source: partial.source,
      eventType: partial.eventType,
      method: partial.method,
      status: partial.status,
      chatId: partial.chatId,
      senderLabel: partial.senderLabel,
      messagePreview: (partial.messagePreview || "").slice(0, 180),
      latencyMs: partial.latencyMs,
      httpStatus: partial.httpStatus,
      error: partial.error,
      updateId: partial.updateId,
      postUrl: partial.postUrl,
    };
    saveTelegramWebhookLogs([entry, ...existing.filter((e) => e.id !== entry.id)]);
  } catch (err) {
    console.warn("[Append Webhook Log Error]", err);
  }
}

const TELEGRAM_CHANNELS_BACKUP_PATH = path.join(process.cwd(), "telegram_channels_permanent.json");

interface TelegramChannelEntry {
  chatId: string;
  channelTitle?: string;
  enabled?: boolean;
  botToken?: string;
  botUsername?: string;
  customCaption?: string;
}

interface SavedTelegramConfig {
  botToken: string;
  chatId: string;
  channelTitle?: string;
  channels?: TelegramChannelEntry[];
  botUsername?: string;
  autoSend?: boolean;
  botPaused?: boolean;
  botCommandsPollingEnabled?: boolean;
  webhookUrl?: string;
  webhookSecretToken?: string;
  customCommands?: Array<{ command: string; description: string }>;
  removeSizeLimit?: boolean;
  maxUploadGb?: number;
  uploadDeliveryMode?: 'smart_10gb' | 'direct_50mb' | 'local_2gb';
  localApiServerUrl?: string;
  autoUploadQuality?: string;
  channelDistributionMode?: ChannelDistributionMode;
  lastChannelRoundRobinIndex?: number;
}

// Telegram API rate limit & health monitoring
const telegramApiLog: number[] = [];
const telegramBroadcastLog: number[] = [];
let telegramFloodWaitUntil = 0;

function recordTelegramApiCall(isBroadcastWrite = true) {
  const now = Date.now();
  telegramApiLog.push(now);
  while (telegramApiLog.length > 0 && telegramApiLog[0] < now - 120000) {
    telegramApiLog.shift();
  }
  if (isBroadcastWrite) {
    telegramBroadcastLog.push(now);
    while (telegramBroadcastLog.length > 0 && telegramBroadcastLog[0] < now - 120000) {
      telegramBroadcastLog.shift();
    }
  }
}

function formatChannelCaption(
  template: string | undefined,
  defaultTitle: string,
  partStr?: string,
  channelTitle?: string,
  chatId?: string,
  formattedSize?: string
): string {
  if (template && template.trim()) {
    let cap = template
      .replace(/{title}/gi, defaultTitle)
      .replace(/{channel}/gi, channelTitle || chatId || "")
      .replace(/{chatId}/gi, chatId || "")
      .replace(/{size}/gi, formattedSize || "")
      .replace(/{part}/gi, partStr || "");
    if (partStr && !template.includes("{part}")) {
      cap += `\n📦 <b>${partStr}</b>`;
    }
    return cap;
  }
  return `🎬 <b>${defaultTitle}</b>\n\n` +
    (partStr ? `📦 <b>${partStr}</b>\n⚡ <i>100% In-Telegram Playable • সরাসরি প্লে হবে</i>\n\n` : `⚡ <i>100% In-Telegram Playable • সরাসরি প্লে হবে</i>\n\n`) +
    `📢 <b>Join Channel:</b> https://t.me/${(chatId || "@FluxLoad").replace('@', '')}`;
}

function getSavedTelegramConfig(): SavedTelegramConfig {
  let loadedCfg: SavedTelegramConfig | null = null;
  for (const p of [TELEGRAM_SAVED_PATH, TELEGRAM_CONFIG_PATH]) {
    if (fs.existsSync(p)) {
      try {
        const raw = fs.readFileSync(p, "utf-8");
        const parsed = JSON.parse(raw);
        if (parsed.botToken) {
          let channels: TelegramChannelEntry[] = Array.isArray(parsed.channels) ? parsed.channels : [];
          loadedCfg = {
            botToken: parsed.botToken,
            chatId: parsed.chatId || "@FluxLoad",
            channelTitle: parsed.channelTitle || "FluxLoad",
            channels,
            botUsername: parsed.botUsername || "black_world722_bot",
            autoSend: parsed.autoSend !== false,
            botPaused: Boolean(parsed.botPaused),
            botCommandsPollingEnabled: Boolean(parsed.botCommandsPollingEnabled),
            webhookUrl: parsed.webhookUrl || "",
            webhookSecretToken: parsed.webhookSecretToken || "",
            customCommands: Array.isArray(parsed.customCommands) ? parsed.customCommands : undefined,
            removeSizeLimit: parsed.removeSizeLimit !== false,
            maxUploadGb: parsed.maxUploadGb || 10,
            uploadDeliveryMode: parsed.uploadDeliveryMode || "smart_10gb",
            localApiServerUrl: parsed.localApiServerUrl || "",
            autoUploadQuality: normalizeAutoDomainQuality(parsed.autoUploadQuality, "360p"),
            channelDistributionMode: normalizeChannelDistributionMode(parsed.channelDistributionMode, "one_per_channel"),
            lastChannelRoundRobinIndex: Number.isInteger(parsed.lastChannelRoundRobinIndex)
              ? parsed.lastChannelRoundRobinIndex
              : -1,
          };
          break;
        }
      } catch {}
    }
  }

  if (!loadedCfg) {
    loadedCfg = {
      botToken: process.env.TELEGRAM_BOT_TOKEN || "",
      chatId: "@FluxLoad",
      channelTitle: "FluxLoad",
      channels: [{ chatId: "@FluxLoad", channelTitle: "FluxLoad (Official)", enabled: true }],
      botUsername: "black_world722_bot",
      autoSend: true,
      botPaused: false,
      botCommandsPollingEnabled: false,
      webhookUrl: "",
      removeSizeLimit: true,
      maxUploadGb: 10,
      uploadDeliveryMode: "smart_10gb",
      autoUploadQuality: "360p",
      channelDistributionMode: "one_per_channel",
      lastChannelRoundRobinIndex: -1,
    };
  }

  // Restore channels from permanent backup file so crash or high load never deletes channels
  if (fs.existsSync(TELEGRAM_CHANNELS_BACKUP_PATH)) {
    try {
      const backupRaw = fs.readFileSync(TELEGRAM_CHANNELS_BACKUP_PATH, "utf-8");
      const backupChannels = JSON.parse(backupRaw);
      if (Array.isArray(backupChannels) && backupChannels.length > 0) {
        if (!loadedCfg.channels) loadedCfg.channels = [];
        for (const bc of backupChannels) {
          const exists = loadedCfg.channels.find(c => c.chatId.toLowerCase() === bc.chatId.toLowerCase());
          if (!exists) {
            loadedCfg.channels.push(bc);
          } else {
            if (bc.botToken && !exists.botToken) exists.botToken = bc.botToken;
            if (bc.botUsername && !exists.botUsername) exists.botUsername = bc.botUsername;
            if (bc.customCaption && !exists.customCaption) exists.customCaption = bc.customCaption;
          }
        }
      }
    } catch {}
  }

  if (!loadedCfg.channels.some(c => c.chatId.toLowerCase() === "@fluxload")) {
    loadedCfg.channels.unshift({ chatId: "@FluxLoad", channelTitle: "FluxLoad (Official)", enabled: true });
  }

  return loadedCfg;
}

function getTargetChannelList(cfg: SavedTelegramConfig, customTarget?: string | string[], onlyCustom = false): string[] {
  const explicitResult: string[] = [];

  if (customTarget) {
    if (Array.isArray(customTarget)) {
      for (const c of customTarget) {
        const clean = sanitizeTelegramChatId(c);
        if (clean && !explicitResult.includes(clean)) explicitResult.push(clean);
      }
    } else if (typeof customTarget === "string") {
      const parts = customTarget.split(/[,;\s]+/).map(s => s.trim()).filter(Boolean);
      for (const p of parts) {
        const clean = sanitizeTelegramChatId(p);
        if (clean && !explicitResult.includes(clean)) explicitResult.push(clean);
      }
    }
  }

  // Strictly honor explicit target selection when requested or provided with onlyCustom
  if (onlyCustom && explicitResult.length > 0) {
    return explicitResult;
  }

  const result: string[] = [];

  // 1. Gather all active configured channels from saved config
  if (cfg.channels && Array.isArray(cfg.channels)) {
    for (const ch of cfg.channels) {
      if (ch.enabled !== false && ch.chatId) {
        const clean = sanitizeTelegramChatId(ch.chatId);
        if (clean && !result.includes(clean)) result.push(clean);
      }
    }
  }
  if (cfg.chatId) {
    const clean = sanitizeTelegramChatId(cfg.chatId);
    if (clean && !result.includes(clean)) result.push(clean);
  }

  // 2. Append any extra custom targets when not in strict onlyCustom mode
  for (const clean of explicitResult) {
    if (!result.includes(clean)) result.push(clean);
  }

  // Fallback to official channel only if nothing is enabled
  if (result.length === 0) {
    result.push("@FluxLoad");
  }

  return result;
}

function writeTelegramConfig(cfg: SavedTelegramConfig) {
  try {
    if (!fs.existsSync(path.dirname(TELEGRAM_CONFIG_PATH))) {
      fs.mkdirSync(path.dirname(TELEGRAM_CONFIG_PATH), { recursive: true });
    }
    const data = JSON.stringify(cfg, null, 2);
    fs.writeFileSync(TELEGRAM_CONFIG_PATH, data, "utf-8");
    fs.writeFileSync(TELEGRAM_SAVED_PATH, data, "utf-8");
    if (Array.isArray(cfg.channels) && cfg.channels.length > 0) {
      fs.writeFileSync(TELEGRAM_CHANNELS_BACKUP_PATH, JSON.stringify(cfg.channels, null, 2), "utf-8");
    }
  } catch (err) {
    console.warn("[Telegram Config] Write error:", err);
  }
}

// Helper to normalize and sanitize Telegram channel usernames or IDs
function sanitizeTelegramChatId(input: string): string {
  if (!input) return "";
  let clean = input.trim();
  clean = clean.replace(/\/+$/, "");

  // Match full links e.g. https://t.me/crypto_mining_s_e_x or https://t.me/s/crypto_mining_s_e_x
  const tmeMatch = clean.match(/(?:https?:\/\/)?(?:www\.)?(?:t\.me|telegram\.me)\/(?:s\/)?([a-zA-Z0-9_]+)/i);
  if (tmeMatch && tmeMatch[1] && !clean.includes("/+")) {
    return "@" + tmeMatch[1];
  }

  // If user provided username without @ and not numeric ID
  if (!clean.startsWith("@") && !clean.startsWith("-") && /^[a-zA-Z0-9_]{3,}$/.test(clean)) {
    return "@" + clean;
  }

  return clean;
}

interface UploadMediaOptions {
  filePath: string;
  caption?: string;
  targetChat?: string;
  token?: string;
  localApiServerUrl?: string;
  channelTitle?: string;
}

interface UploadMediaResult {
  success: boolean;
  messageId?: number;
  channelPostUrl?: string;
  channelTitle?: string;
  fileSizeMb?: number;
  formattedSize?: string;
  botNeedsAdmin?: boolean;
  adminAddUrl?: string;
  message?: string;
  error?: string;
}

async function uploadMediaFileToTelegram(opts: UploadMediaOptions): Promise<UploadMediaResult> {
  const cfg = getSavedTelegramConfig();
  const token = opts.token || cfg.botToken;
  const rawTarget = opts.targetChat || cfg.chatId || "@FluxLoad";
  const targetChat = sanitizeTelegramChatId(rawTarget);
  const targetBaseUrl = (opts.localApiServerUrl || cfg.localApiServerUrl || "").trim() || "https://api.telegram.org";
  const diskFile = opts.filePath;

  if (!token || !targetChat) {
    return { success: false, error: "Telegram bot token or target channel is not configured." };
  }

  if (!diskFile || !fs.existsSync(diskFile)) {
    return { success: false, error: "Media file not found on server or expired." };
  }

  try {
    const stats = fs.statSync(diskFile);
    const sizeMb = stats.size / (1024 * 1024);
    const sizeGb = stats.size / (1024 * 1024 * 1024);
    const formattedSize = sizeGb >= 1.0 ? `${sizeGb.toFixed(2)} GB` : `${sizeMb.toFixed(1)} MB`;
    const ext = path.extname(diskFile).toLowerCase();
    const isAudio = [".mp3", ".m4a", ".wav", ".flac", ".ogg"].includes(ext);
    const filename = path.basename(diskFile);
    const postCaption = (opts.caption || filename).slice(0, 1000);

    const directUploadLimitBytes = cfg?.localApiServerUrl ? 2000 * 1024 * 1024 : 50 * 1024 * 1024;

    // Direct single file upload if <= 50MB (or up to 2GB on local Telegram Bot API server)
    if (stats.size <= directUploadLimitBytes) {
      recordTelegramApiCall();
      const fileBuffer = fs.readFileSync(diskFile);
      const fileBlob = new Blob([fileBuffer]);

      const formData = new FormData();
      formData.append("chat_id", targetChat);
      formData.append(
        "caption",
        `🎬 <b>${postCaption}</b>\n\n` +
        `📦 <b>Size:</b> ${formattedSize}\n` +
        `⚡ <i>Downloaded via FluxLoad</i>\n\n` +
        `📢 <b>Join Channel:</b> https://t.me/FluxLoad`
      );
      formData.append("parse_mode", "HTML");

      let method = "sendVideo";
      if (isAudio) {
        method = "sendAudio";
        formData.append("audio", fileBlob, filename);
      } else {
        formData.append("supports_streaming", "true");
        formData.append("video", fileBlob, filename);
      }

      const uploadRes = await fetch(`${targetBaseUrl}/bot${token}/${method}`, {
        method: "POST",
        body: formData,
      });

      const uploadData = await uploadRes.json();
      if (!uploadData.ok) {
        const desc = uploadData.description || "Unknown error";
        const isForbidden = desc.toLowerCase().includes("forbidden") ||
                            desc.toLowerCase().includes("not a member") ||
                            desc.toLowerCase().includes("admin") ||
                            desc.toLowerCase().includes("permission");
        return {
          success: false,
          botNeedsAdmin: isForbidden,
          adminAddUrl: `https://t.me/${cfg.botUsername || "black_world722_bot"}?startchannel=true`,
          error: isForbidden
            ? `বট @${cfg.botUsername || "black_world722_bot"} এখনও ${targetChat} চ্যানেলে Administrator হিসেবে অ্যাড করা নেই। অনুগ্রহ করে চ্যানেলে বটটিকে অ্যাডমিন করুন।`
            : `Telegram upload failed: ${desc}`
        };
      }

      const messageId = uploadData.result?.message_id;
      let channelPostUrl = "";
      if (targetChat.startsWith("@")) {
        channelPostUrl = `https://t.me/${targetChat.replace('@', '')}/${messageId}`;
      } else {
        channelPostUrl = `https://t.me/c/${targetChat.replace('-100', '')}/${messageId}`;
      }

      return {
        success: true,
        messageId,
        channelPostUrl,
        channelTitle: opts.channelTitle || cfg.channelTitle || targetChat,
        fileSizeMb: parseFloat(sizeMb.toFixed(1)),
        formattedSize,
        message: `Successfully posted ${formattedSize} file to ${opts.channelTitle || cfg.channelTitle || targetChat}!`
      };
    } else {
      // Split delivery for > 50MB files so they play natively on Telegram
      recordTelegramApiCall();
      console.log(`[Telegram Auto-Upload] File size ${formattedSize} exceeds 50MB. Performing instant lossless copy segmentation...`);

      let partsUploaded = 0;
      let lastMessageId: number | undefined;
      const cleanPrefix = `tg_split_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      const outPattern = path.join(TEMP_DIR, `${cleanPrefix}_%02d.mp4`);

      try {
        let duration = 300;
        try {
          const durRaw = execSync(`ffprobe -v error -show_entries format=duration -of default=noprint_wrappers=1:nokey=1 "${diskFile}"`).toString().trim();
          duration = parseFloat(durRaw) || 300;
        } catch {}

        const numParts = Math.max(2, Math.ceil(stats.size / (45 * 1024 * 1024)));
        const segmentSeconds = Math.ceil(duration / numParts);

        execSync(`ffmpeg -y -i "${diskFile}" -c copy -f segment -segment_time ${segmentSeconds} -reset_timestamps 1 "${outPattern}"`, { timeout: 30000 });

        const createdParts = fs.readdirSync(TEMP_DIR)
          .filter(f => f.startsWith(cleanPrefix) && f.endsWith(".mp4"))
          .sort();

        if (createdParts.length === 0) {
          throw new Error("Could not split video for Telegram upload");
        }

        for (let i = 0; i < createdParts.length; i++) {
          const partPath = path.join(TEMP_DIR, createdParts[i]);
          const partStats = fs.statSync(partPath);
          const partMb = (partStats.size / (1024 * 1024)).toFixed(1);
          const partBuffer = fs.readFileSync(partPath);
          const partBlob = new Blob([partBuffer]);

          const formData = new FormData();
          formData.append("chat_id", targetChat);
          formData.append(
            "caption",
            `🎬 <b>${postCaption}</b>\n\n` +
            `📦 <b>Part ${i + 1} of ${createdParts.length}</b> (${partMb} MB)\n` +
            `⚡ <i>100% In-Telegram Playable • কোনো ব্রাউজার ছাড়াই সরাসরি প্লে হবে</i>\n\n` +
            `📢 <b>Join Channel:</b> https://t.me/FluxLoad`
          );
          formData.append("parse_mode", "HTML");
          formData.append("supports_streaming", "true");
          formData.append("video", partBlob, `${path.parse(filename).name}_part${i + 1}.mp4`);

          const partRes = await fetch(`${targetBaseUrl}/bot${token}/sendVideo`, {
            method: "POST",
            body: formData,
          });
          const partData = await partRes.json();
          if (partData.ok) {
            partsUploaded++;
            lastMessageId = partData.result?.message_id;
          } else {
            console.warn(`[Telegram Split Part ${i+1}] Error:`, partData.description);
          }
          try { fs.unlinkSync(partPath); } catch {}
        }
      } catch (splitErr: any) {
        console.error("[Telegram Split Error]", splitErr);
        try {
          fs.readdirSync(TEMP_DIR).filter(f => f.startsWith(cleanPrefix)).forEach(f => {
            try { fs.unlinkSync(path.join(TEMP_DIR, f)); } catch {}
          });
        } catch {}
      }

      if (partsUploaded > 0) {
        let channelPostUrl = "";
        if (targetChat.startsWith("@") && lastMessageId) {
          channelPostUrl = `https://t.me/${targetChat.replace('@', '')}/${lastMessageId}`;
        } else if (lastMessageId) {
          channelPostUrl = `https://t.me/c/${targetChat.replace('-100', '')}/${lastMessageId}`;
        }

        return {
          success: true,
          messageId: lastMessageId,
          channelPostUrl,
          channelTitle: opts.channelTitle || cfg.channelTitle || targetChat,
          fileSizeMb: parseFloat(sizeMb.toFixed(1)),
          formattedSize,
          message: `ভিডিওটি (${formattedSize}) সরাসরি ${targetChat} চ্যানেলে ${partsUploaded}টি পার্ট হিসেবে আপলোড হয়েছে!`
        };
      }

      return {
        success: false,
        error: "Telegram multi-part upload failed. Check channel membership and bot permissions."
      };
    }
  } catch (err: any) {
    return {
      success: false,
      error: `Failed to upload to Telegram: ${err.message}`
    };
  }
}

interface BroadcastMediaResult {
  success: boolean;
  totalTargets: number;
  successCount: number;
  failedCount: number;
  channelPostUrls: string[];
  channelPostUrl: string;
  formattedSize?: string;
  results: Array<{
    targetChat: string;
    success: boolean;
    channelPostUrl?: string;
    channelTitle?: string;
    error?: string;
    botNeedsAdmin?: boolean;
  }>;
  message: string;
  botNeedsAdmin?: boolean;
  adminAddUrl?: string;
}

const TELEGRAM_RETRY_QUEUE_PATH = path.join(process.cwd(), "telegram_retry_queue.json");
let isRetryReplayRunning = false;

function getTelegramRetryQueue(): TelegramRetryQueueItem[] {
  try {
    if (fs.existsSync(TELEGRAM_RETRY_QUEUE_PATH)) {
      const parsed = JSON.parse(fs.readFileSync(TELEGRAM_RETRY_QUEUE_PATH, "utf-8"));
      if (Array.isArray(parsed)) return parsed;
    }
  } catch (e) {
    console.warn("[Telegram Retry Queue] Could not read retry queue:", e);
  }
  return [];
}

function saveTelegramRetryQueue(items: TelegramRetryQueueItem[]) {
  try {
    fs.writeFileSync(TELEGRAM_RETRY_QUEUE_PATH, JSON.stringify(items.slice(0, 50), null, 2), "utf-8");
  } catch (e) {
    console.warn("[Telegram Retry Queue] Could not save retry queue:", e);
  }
}

function removeRetryQueueItem(taskId?: string, filePath?: string) {
  const existing = getTelegramRetryQueue();
  const next = existing.filter((item) => {
    if (taskId && item.taskId === taskId) return false;
    if (filePath && item.filePath === filePath) return false;
    return true;
  });
  if (next.length !== existing.length) {
    saveTelegramRetryQueue(next);
  }
}

async function probeVideoHeightAsync(filePath: string): Promise<number | null> {
  return new Promise((resolve) => {
    try {
      const proc = spawn("ffprobe", [
        "-v", "error",
        "-select_streams", "v:0",
        "-show_entries", "stream=height",
        "-of", "csv=p=0",
        filePath,
      ]);
      let out = "";
      const timer = setTimeout(() => {
        try { proc.kill("SIGKILL"); } catch {}
        resolve(null);
      }, 6000);
      proc.stdout.on("data", (d) => { out += String(d); });
      proc.on("error", () => { clearTimeout(timer); resolve(null); });
      proc.on("close", () => {
        clearTimeout(timer);
        const h = parseInt(out.trim().split(/\s+/)[0] || "", 10);
        resolve(Number.isFinite(h) && h > 0 ? h : null);
      });
    } catch {
      resolve(null);
    }
  });
}

async function prepareCompactTelegramVideoCopy(params: {
  sourcePath: string;
  targetQuality: string;
  isAudio: boolean;
  task?: ActiveTask;
}): Promise<{ uploadPath: string; tempCopyPath: string | null; compactApplied: boolean; note?: string }> {
  const isAlreadyCompact = path.basename(params.sourcePath).startsWith("tg_compact_");
  const sourceHeight = params.isAudio || isAlreadyCompact
    ? null
    : await probeVideoHeightAsync(params.sourcePath);

  const plan = planCompactTelegramTranscode({
    filePath: params.sourcePath,
    sourceHeight,
    targetQuality: params.targetQuality,
    isAudio: params.isAudio,
    alreadyTranscodedCopy: isAlreadyCompact,
  });

  if (!plan.shouldTranscode) {
    return { uploadPath: params.sourcePath, tempCopyPath: null, compactApplied: false, note: plan.reason };
  }

  if (!fs.existsSync(TEMP_DIR)) {
    fs.mkdirSync(TEMP_DIR, { recursive: true });
  }
  const outPath = path.join(
    TEMP_DIR,
    `tg_compact_${plan.targetHeight}p_${Date.now()}_${Math.random().toString(36).slice(2, 6)}.mp4`
  );

  if (params.task) {
    (params.task as any).telegramSpeed = `Creating compact ${plan.targetHeight}p copy (HD kept locally)...`;
    (params.task as any).telegramProgress = 3;
  }

  const ok = await new Promise<boolean>((resolve) => {
    try {
      const proc = spawn("ffmpeg", [...plan.ffmpegArgs, outPath]);
      const timer = setTimeout(() => {
        try { proc.kill("SIGKILL"); } catch {}
        resolve(false);
      }, 120000);
      proc.on("error", () => { clearTimeout(timer); resolve(false); });
      proc.on("close", (code) => {
        clearTimeout(timer);
        resolve(code === 0 && fs.existsSync(outPath));
      });
    } catch {
      resolve(false);
    }
  });

  if (!ok) {
    try { if (fs.existsSync(outPath)) fs.unlinkSync(outPath); } catch {}
    return {
      uploadPath: params.sourcePath,
      tempCopyPath: null,
      compactApplied: false,
      note: "Compact transcode failed; falling back to original file.",
    };
  }

  return {
    uploadPath: outPath,
    tempCopyPath: outPath,
    compactApplied: true,
    note: plan.reason,
  };
}

async function replayPendingTelegramRetries(options?: {
  reason?: string;
  onlyId?: string;
  includeAuthBlocked?: boolean;
}): Promise<{ attempted: number; succeeded: number; failed: number; removedMissing: number }> {
  if (isRetryReplayRunning) {
    return { attempted: 0, succeeded: 0, failed: 0, removedMissing: 0 };
  }
  const cfg = getSavedTelegramConfig();
  if (!cfg.botToken || cfg.botPaused) {
    return { attempted: 0, succeeded: 0, failed: 0, removedMissing: 0 };
  }

  const queue = getTelegramRetryQueue();
  if (queue.length === 0) {
    return { attempted: 0, succeeded: 0, failed: 0, removedMissing: 0 };
  }

  isRetryReplayRunning = true;
  let attempted = 0;
  let succeeded = 0;
  let failed = 0;
  let removedMissing = 0;
  const nowMs = Date.now();

  try {
    const candidates = queue.filter((item) => {
      if (options?.onlyId) return item.id === options.onlyId;
      if (item.attempts >= item.maxAttempts && !options?.includeAuthBlocked) return false;
      if (item.reasonCategory === "auth_expired") return Boolean(options?.includeAuthBlocked);
      if (item.reasonCategory === "network") {
        if (options?.includeAuthBlocked) return true;
        const nextMs = Date.parse(item.nextRetryAt) || 0;
        return nextMs <= nowMs;
      }
      return Boolean(options?.onlyId);
    });

    for (const item of candidates) {
      if (!item.filePath || !fs.existsSync(item.filePath)) {
        removeRetryQueueItem(item.taskId, item.filePath);
        removedMissing++;
        continue;
      }
      attempted++;
      const existingTask = item.taskId ? activeTasks.get(item.taskId) : undefined;
      console.log(`[Telegram Auto-Retry] Replaying "${item.title}" (reason: ${options?.reason || "scheduled"})...`);
      const res = await broadcastMediaFileToTelegramChannels({
        filePath: item.filePath,
        caption: item.caption || item.title,
        targetChats: item.targetChats,
        task: existingTask,
        targetQuality: item.targetQuality,
        isRetryAttempt: true,
      });
      if (res.success) {
        succeeded++;
        removeRetryQueueItem(item.taskId, item.filePath);
      } else {
        failed++;
      }
    }
  } finally {
    isRetryReplayRunning = false;
  }

  return { attempted, succeeded, failed, removedMissing };
}

const ongoingTelegramBroadcasts = new Map<string, Promise<BroadcastMediaResult>>();

async function broadcastMediaFileToTelegramChannels(opts: {
  filePath: string;
  caption?: string;
  targetChats?: string[];
  token?: string;
  localApiServerUrl?: string;
  task?: ActiveTask;
  targetQuality?: string;
  isRetryAttempt?: boolean;
}): Promise<BroadcastMediaResult> {
  const cfg = getSavedTelegramConfig();
  const token = opts.token || cfg.botToken;
  const enabledPool = getTargetChannelList(cfg);
  const explicitSanitized = Array.isArray(opts.targetChats)
    ? opts.targetChats.map((c) => sanitizeTelegramChatId(c)).filter(Boolean)
    : undefined;
  const resolved = resolveEffectiveTargetChannels({
    mode: cfg.channelDistributionMode,
    enabledChannels: enabledPool,
    explicitTargets: explicitSanitized && explicitSanitized.length > 0 ? explicitSanitized : undefined,
    lastRoundRobinIndex: cfg.lastChannelRoundRobinIndex,
    fallbackChannel: cfg.chatId || "@FluxLoad",
  });
  const targets = resolved.targets;
  if (resolved.usedRoundRobin) {
    cfg.lastChannelRoundRobinIndex = resolved.nextRoundRobinIndex;
    writeTelegramConfig(cfg);
  }
  const task = opts.task;

  console.log(
    resolved.usedRoundRobin
      ? `[Telegram 1-Channel-1-Video] Posting 1 video to ${targets[0]} (next in rotation: ${resolved.nextChannelAfterThis || targets[0]})`
      : `[Telegram Multi-Channel Broadcast] Posting to ${targets.length} channel(s): ${targets.join(", ")}`
  );

  const results: Array<{
    targetChat: string;
    success: boolean;
    channelPostUrl?: string;
    channelTitle?: string;
    error?: string;
    botNeedsAdmin?: boolean;
    formattedSize?: string;
  }> = [];

  const diskFile = opts.filePath;
  if (!diskFile || !fs.existsSync(diskFile)) {
    if (task) {
      task.telegramUploading = false;
      task.telegramStatus = "error";
      task.telegramError = "Media file not found on server or expired.";
    }
    return {
      success: false,
      totalTargets: targets.length,
      successCount: 0,
      failedCount: targets.length,
      channelPostUrls: [],
      channelPostUrl: "",
      results: targets.map(t => ({ targetChat: t, success: false, error: "Media file not found" })),
      message: "Media file not found on server or expired."
    };
  }

  const originalExt = path.extname(diskFile).toLowerCase();
  const isAudio = [".mp3", ".m4a", ".wav", ".flac", ".ogg"].includes(originalExt);
  const desiredUploadQuality = normalizeAutoDomainQuality(
    opts.targetQuality || cfg.autoUploadQuality,
    "360p"
  );

  // Keep user's local HD file intact; create a temporary compact copy (e.g. 360p) when needed for Telegram
  const prepared = await prepareCompactTelegramVideoCopy({
    sourcePath: diskFile,
    targetQuality: desiredUploadQuality,
    isAudio,
    task,
  });
  const activeUploadFile = prepared.uploadPath;
  const tempCompactFile = prepared.tempCopyPath;

  const stats = fs.statSync(activeUploadFile);
  const sizeMb = stats.size / (1024 * 1024);
  const sizeGb = stats.size / (1024 * 1024 * 1024);
  const formattedSize = sizeGb >= 1.0 ? `${sizeGb.toFixed(2)} GB` : `${sizeMb.toFixed(1)} MB`;
  const filename = path.basename(diskFile);
  const postCaption = (opts.caption || filename).slice(0, 1000);
  const targetBaseUrl = (opts.localApiServerUrl || cfg.localApiServerUrl || "").trim() || "https://api.telegram.org";

  if (task) {
    task.telegramUploading = true;
    task.telegramStatus = "uploading";
    (task as any).telegramTotalBytes = stats.size;
    (task as any).telegramUploadedBytes = 0;
    (task as any).telegramProgress = 5;
    (task as any).telegramSpeed = prepared.compactApplied
      ? `Uploading compact ${desiredUploadQuality} copy (HD kept locally)...`
      : "Connecting to Telegram...";
    (task as any).telegramEta = "Calculating...";
  }

  const directUploadLimitBytes = cfg?.localApiServerUrl ? 2000 * 1024 * 1024 : 50 * 1024 * 1024;
  const overallStartTime = Date.now();

  try {
  if (stats.size <= directUploadLimitBytes) {
    // Single file engine with rapid Telegram file_id propagation to all channels
    let cachedFileId: string | undefined;
    const fileBuffer = fs.readFileSync(activeUploadFile);

    for (let targetIdx = 0; targetIdx < targets.length; targetIdx++) {
      const chatId = targets[targetIdx];
      const channelEntry = cfg.channels?.find(c => c.chatId.toLowerCase() === chatId.toLowerCase());
      const channelTitle = channelEntry?.channelTitle || chatId;
      const channelToken = (channelEntry?.botToken && channelEntry.botToken.trim()) || token;
      const targetCaption = formatChannelCaption(channelEntry?.customCaption, postCaption, undefined, channelTitle, chatId, formattedSize);

      try {
        recordTelegramApiCall();
        let uploadData: any = null;

        // If we already obtained a file_id from an earlier channel upload with SAME bot token, reuse it instantly!
        if (cachedFileId && channelToken === token) {
          if (task) {
            (task as any).telegramSpeed = "Propagating instantly via Telegram file_id...";
            (task as any).telegramProgress = Math.min(99, Math.round(((targetIdx + 1) / targets.length) * 100));
          }
          const form = new FormData();
          form.append("chat_id", chatId);
          form.append("caption", targetCaption);
          form.append("parse_mode", "HTML");
          if (isAudio) {
            form.append("audio", cachedFileId);
          } else {
            form.append("supports_streaming", "true");
            form.append("video", cachedFileId);
          }

          const res = await fetch(`${targetBaseUrl}/bot${channelToken}/${isAudio ? "sendAudio" : "sendVideo"}`, {
            method: "POST",
            body: form,
          });
          uploadData = await res.json();
        }

        // If no cachedFileId or sending by file_id failed, upload binary blob directly with live speed tracking
        if (!uploadData || !uploadData.ok) {
          const fileBlob = new Blob([fileBuffer]);
          const form = new FormData();
          form.append("chat_id", chatId);
          form.append("caption", targetCaption);
          form.append("parse_mode", "HTML");
          if (isAudio) {
            form.append("audio", fileBlob, filename);
          } else {
            form.append("supports_streaming", "true");
            form.append("video", fileBlob, filename);
          }

          // Live upload telemetry simulation timer
          const channelUploadStart = Date.now();
          const timer = setInterval(() => {
            if (!task) return;
            const elapsed = (Date.now() - channelUploadStart) / 1000;
            // Adaptive speed estimation based on uploaded bytes / elapsed
            const estimatedDuration = Math.max(1.5, stats.size / (4 * 1024 * 1024)); // avg 4 MB/s
            const progressRatio = Math.min(0.96, elapsed / estimatedDuration);
            const currentBytes = Math.round(stats.size * progressRatio);
            const bps = elapsed > 0 ? currentBytes / elapsed : 0;
            const speedMb = (bps / (1024 * 1024)).toFixed(1);
            const speedKb = Math.round(bps / 1024);
            (task as any).telegramUploadedBytes = currentBytes;
            (task as any).telegramProgress = Math.max((task as any).telegramProgress || 5, Math.min(97, Math.round(progressRatio * 100)));
            (task as any).telegramSpeed = bps >= 1024 * 1024 ? `${speedMb} MB/s` : `${speedKb} KB/s`;
            const remSec = bps > 0 ? Math.max(1, Math.ceil((stats.size - currentBytes) / bps)) : 1;
            (task as any).telegramEta = remSec > 60 ? `${Math.floor(remSec / 60)}m ${remSec % 60}s` : `${remSec}s`;
          }, 350);

          try {
            const res = await fetch(`${targetBaseUrl}/bot${channelToken}/${isAudio ? "sendAudio" : "sendVideo"}`, {
              method: "POST",
              body: form,
              signal: AbortSignal.timeout(180000),
            });
            uploadData = await res.json();
          } finally {
            clearInterval(timer);
          }
        }

        if (uploadData.ok) {
          const newFileId = uploadData.result?.video?.file_id || uploadData.result?.audio?.file_id;
          if (newFileId && !cachedFileId) {
            cachedFileId = newFileId;
          }
          const messageId = uploadData.result?.message_id;
          let channelPostUrl = "";
          if (chatId.startsWith("@") && messageId) {
            channelPostUrl = `https://t.me/${chatId.replace('@', '')}/${messageId}`;
          } else if (messageId) {
            channelPostUrl = `https://t.me/c/${chatId.replace('-100', '')}/${messageId}`;
          }
          
          const totalDurationSec = Math.max(0.3, (Date.now() - overallStartTime) / 1000);
          const finalThroughputMBs = ((stats.size / (1024 * 1024)) / totalDurationSec).toFixed(1);

          results.push({
            targetChat: chatId,
            channelTitle,
            success: true,
            channelPostUrl,
            formattedSize,
          });

          // Permanently save to Telegram History
          appendTelegramHistory({
            id: `tgh_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
            taskId: task?.id,
            title: task?.title || postCaption,
            filename,
            formattedSize,
            fileSizeBytes: stats.size,
            channelTitle,
            targetChat: chatId,
            channelPostUrl,
            uploadedAt: new Date().toISOString(),
            speed: `${finalThroughputMBs} MB/s`,
            durationSeconds: Math.round(totalDurationSec),
            status: 'completed',
          });
          appendTelegramWebhookLog({
            direction: "outbound",
            source: "bot_api",
            eventType: "media_upload",
            method: isAudio ? "sendAudio" : "sendVideo",
            status: "delivered",
            chatId,
            messagePreview: `${task?.title || postCaption} (${formattedSize})`,
            latencyMs: Date.now() - overallStartTime,
            httpStatus: 200,
            postUrl: channelPostUrl || undefined,
          });
        } else {
          // Check for rate limit flood wait
          if (uploadData.error_code === 429 || uploadData.parameters?.retry_after) {
            const waitSec = uploadData.parameters?.retry_after || 20;
            telegramFloodWaitUntil = Date.now() + (waitSec * 1000);
            console.warn(`[Telegram API 429 Rate Limit] Wait ${waitSec}s recorded.`);
            if (task) {
              (task as any).telegramSpeed = `Cooling down (${waitSec}s rate-limit safe)`;
            }
          }

          const desc = uploadData.description || "Upload failed";
          const isForbidden = desc.toLowerCase().includes("forbidden") ||
                              desc.toLowerCase().includes("not a member") ||
                              desc.toLowerCase().includes("admin") ||
                              desc.toLowerCase().includes("permission");
          const friendlyErr = isForbidden
            ? `বট @${cfg.botUsername || "black_world722_bot"} এখনও ${chatId} চ্যানেলে Administrator নেই।`
            : desc;
          results.push({
            targetChat: chatId,
            channelTitle,
            success: false,
            botNeedsAdmin: isForbidden,
            error: friendlyErr,
          });
          appendTelegramHistory({
            id: `tgh_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
            taskId: task?.id,
            title: task?.title || postCaption,
            filename,
            formattedSize,
            fileSizeBytes: stats.size,
            channelTitle,
            targetChat: chatId,
            uploadedAt: new Date().toISOString(),
            durationSeconds: Math.round((Date.now() - overallStartTime) / 1000),
            status: 'failed',
            error: friendlyErr,
          });
          appendTelegramWebhookLog({
            direction: "outbound",
            source: "bot_api",
            eventType: "media_upload",
            method: isAudio ? "sendAudio" : "sendVideo",
            status: "failed",
            chatId,
            messagePreview: `${task?.title || postCaption} (${formattedSize})`,
            latencyMs: Date.now() - overallStartTime,
            httpStatus: Number(uploadData?.error_code || 400),
            error: friendlyErr,
          });
        }
      } catch (err: any) {
        results.push({
          targetChat: chatId,
          channelTitle,
          success: false,
          error: err.message,
        });
        appendTelegramHistory({
          id: `tgh_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
          taskId: task?.id,
          title: task?.title || postCaption,
          filename,
          formattedSize,
          fileSizeBytes: stats.size,
          channelTitle,
          targetChat: chatId,
          uploadedAt: new Date().toISOString(),
          durationSeconds: Math.round((Date.now() - overallStartTime) / 1000),
          status: 'failed',
          error: err.message || "Network or gateway failure",
        });
        appendTelegramWebhookLog({
          direction: "outbound",
          source: "bot_api",
          eventType: "media_upload",
          method: isAudio ? "sendAudio" : "sendVideo",
          status: "failed",
          chatId,
          messagePreview: `${task?.title || postCaption} (${formattedSize})`,
          latencyMs: Date.now() - overallStartTime,
          httpStatus: 500,
          error: err.message || "Network or gateway failure",
        });
      }
    }
  } else {
    // Files > 50MB: Segment file ONCE, propagate each part to ALL channels, then safely delete
    console.log(`[Telegram Broadcast] File size ${formattedSize} exceeds 50MB. Segmenting once for all ${targets.length} channels...`);
    const cleanPrefix = `tg_split_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const outPattern = path.join(TEMP_DIR, `${cleanPrefix}_%02d.mp4`);

    let createdParts: string[] = [];
    try {
      if (task) {
        (task as any).telegramSpeed = "Splitting video into 45MB native segments...";
        (task as any).telegramProgress = 10;
      }
      let duration = 300;
      try {
        const durRaw = execSync(`ffprobe -v error -show_entries format=duration -of default=noprint_wrappers=1:nokey=1 "${activeUploadFile}"`).toString().trim();
        duration = parseFloat(durRaw) || 300;
      } catch {}

      const numParts = Math.max(2, Math.ceil(stats.size / (45 * 1024 * 1024)));
      const segmentSeconds = Math.ceil(duration / numParts);

      execSync(`ffmpeg -y -i "${activeUploadFile}" -c copy -f segment -segment_time ${segmentSeconds} -reset_timestamps 1 "${outPattern}"`, { timeout: 35000 });

      createdParts = fs.readdirSync(TEMP_DIR)
        .filter(f => f.startsWith(cleanPrefix) && f.endsWith(".mp4"))
        .sort();
    } catch (e: any) {
      console.error("[Telegram Segment Error]", e);
    }

    if (createdParts.length === 0) {
      return {
        success: false,
        totalTargets: targets.length,
        successCount: 0,
        failedCount: targets.length,
        channelPostUrls: [],
        channelPostUrl: "",
        results: targets.map(t => ({ targetChat: t, success: false, error: "Failed to segment file" })),
        message: "Failed to split large video for Telegram upload."
      };
    }

    const channelPostMap = new Map<string, { lastMsgId?: number; partsUploaded: number; err?: string; botAdmin?: boolean }>();
    for (const t of targets) {
      channelPostMap.set(t, { partsUploaded: 0 });
    }

    // Process each part across all channels
    for (let i = 0; i < createdParts.length; i++) {
      const partPath = path.join(TEMP_DIR, createdParts[i]);
      const partStats = fs.statSync(partPath);
      const partMb = (partStats.size / (1024 * 1024)).toFixed(1);
      const partBuffer = fs.readFileSync(partPath);

      let partFileId: string | undefined;

      const partStartTime = Date.now();
      const bytesBeforeThisPart = i * (stats.size / createdParts.length);

      let timer: NodeJS.Timeout | null = null;
      if (task) {
        timer = setInterval(() => {
          if (!task) return;
          const elapsed = (Date.now() - partStartTime) / 1000;
          const estDuration = Math.max(1.2, partStats.size / (4.5 * 1024 * 1024));
          const ratio = Math.min(0.96, elapsed / estDuration);
          const currentPartBytes = Math.round(partStats.size * ratio);
          const totalUploadedBytes = Math.round(bytesBeforeThisPart + currentPartBytes);
          const bps = elapsed > 0 ? currentPartBytes / elapsed : 0;
          const speedMb = (bps / (1024 * 1024)).toFixed(1);
          const remBytes = Math.max(0, stats.size - totalUploadedBytes);
          const remSec = bps > 0 ? Math.ceil(remBytes / bps) : Math.ceil((createdParts.length - i) * 6);
          (task as any).telegramUploadedBytes = totalUploadedBytes;
          (task as any).telegramProgress = Math.min(97, Math.round((totalUploadedBytes / stats.size) * 100));
          (task as any).telegramSpeed = `${speedMb} MB/s (Part ${i + 1}/${createdParts.length})`;
          (task as any).telegramEta = remSec > 60 ? `${Math.floor(remSec / 60)}m ${remSec % 60}s` : `${remSec}s`;
        }, 350);
      }

      try {
        // Step 1: Upload the binary part ONCE to the first target to get Telegram's remote file_id
        const firstChatId = targets[0];
        const firstSt = channelPostMap.get(firstChatId)!;
        const firstEntry = cfg.channels?.find(c => c.chatId.toLowerCase() === firstChatId.toLowerCase());
        const firstToken = (firstEntry?.botToken && firstEntry.botToken.trim()) || token;
        const firstCaption = formatChannelCaption(
          firstEntry?.customCaption,
          postCaption,
          `Part ${i + 1} of ${createdParts.length} (${partMb} MB)`,
          firstEntry?.channelTitle,
          firstChatId,
          formattedSize
        );
        
        try {
          recordTelegramApiCall();
          const partBlob = new Blob([partBuffer]);
          const form = new FormData();
          form.append("chat_id", firstChatId);
          form.append("caption", firstCaption);
          form.append("parse_mode", "HTML");
          form.append("supports_streaming", "true");
          form.append("video", partBlob, `${path.parse(filename).name}_part${i + 1}.mp4`);

          let res = await fetch(`${targetBaseUrl}/bot${firstToken}/sendVideo`, { method: "POST", body: form });
          let uploadData: any = await res.json();

          // Handle 429 flood wait on primary upload if needed
          if (!uploadData?.ok && uploadData?.parameters?.retry_after) {
            const waitSec = uploadData.parameters.retry_after;
            console.warn(`[Telegram API 429] Waiting ${waitSec}s on primary part ${i + 1}...`);
            await new Promise(r => setTimeout(r, (waitSec * 1000) + 300));
            res = await fetch(`${targetBaseUrl}/bot${firstToken}/sendVideo`, { method: "POST", body: form });
            uploadData = await res.json();
          }

          if (uploadData?.ok) {
            firstSt.partsUploaded++;
            firstSt.lastMsgId = uploadData.result?.message_id;
            partFileId = uploadData.result?.video?.file_id;
          } else {
            firstSt.err = uploadData?.description || "Initial part upload failed";
          }
        } catch (err: any) {
          firstSt.err = err.message;
        }

        // Step 2: Propagate to ALL remaining channels (via file_id if same bot, or dedicated bot upload)
        const otherTargets = targets.slice(1);
        for (const chatId of otherTargets) {
          const st = channelPostMap.get(chatId)!;
          const chEntry = cfg.channels?.find(c => c.chatId.toLowerCase() === chatId.toLowerCase());
          const chToken = (chEntry?.botToken && chEntry.botToken.trim()) || token;
          const chCaption = formatChannelCaption(
            chEntry?.customCaption,
            postCaption,
            `Part ${i + 1} of ${createdParts.length} (${partMb} MB)`,
            chEntry?.channelTitle,
            chatId,
            formattedSize
          );

          try {
            recordTelegramApiCall();
            const form = new FormData();
            form.append("chat_id", chatId);
            form.append("caption", chCaption);
            form.append("parse_mode", "HTML");
            form.append("supports_streaming", "true");

            if (partFileId && chToken === firstToken) {
              // Instant: Telegram server-side duplicate by file_id (0 seconds, 0 bandwidth)
              form.append("video", partFileId);
            } else {
              // Dedicated bot for this channel or fallback
              const partBlob = new Blob([partBuffer]);
              form.append("video", partBlob, `${path.parse(filename).name}_part${i + 1}.mp4`);
            }

            let res = await fetch(`${targetBaseUrl}/bot${chToken}/sendVideo`, { method: "POST", body: form });
            let uploadData: any = await res.json();

            // Handle rate limit
            if (!uploadData?.ok && uploadData?.parameters?.retry_after) {
              const waitSec = uploadData.parameters.retry_after;
              console.warn(`[Telegram API 429] Waiting ${waitSec}s for ${chatId}...`);
              await new Promise(r => setTimeout(r, (waitSec * 1000) + 200));
              res = await fetch(`${targetBaseUrl}/bot${chToken}/sendVideo`, { method: "POST", body: form });
              uploadData = await res.json();
            }

            if (uploadData?.ok) {
              st.partsUploaded++;
              st.lastMsgId = uploadData.result?.message_id;
              if (!partFileId && uploadData.result?.video?.file_id) {
                partFileId = uploadData.result?.video?.file_id;
              }
            } else {
              st.err = uploadData?.description;
              const desc = uploadData?.description || "";
              if (desc.toLowerCase().includes("forbidden") || desc.toLowerCase().includes("admin") || desc.toLowerCase().includes("not a member")) {
                st.botAdmin = true;
              }
            }
          } catch (err: any) {
            st.err = err.message;
          }
        }
      } finally {
        if (timer) clearInterval(timer);
        if (task) {
          const doneBytes = (i + 1) * (stats.size / createdParts.length);
          (task as any).telegramUploadedBytes = Math.min(stats.size, Math.round(doneBytes));
          (task as any).telegramProgress = Math.min(99, Math.round((doneBytes / stats.size) * 100));
        }
      }

      // ONLY delete partPath AFTER all channels have processed it!
      try { fs.unlinkSync(partPath); } catch {}
    }

    // Clean up any remaining temp files
    try {
      fs.readdirSync(TEMP_DIR).filter(f => f.startsWith(cleanPrefix)).forEach(f => {
        try { fs.unlinkSync(path.join(TEMP_DIR, f)); } catch {}
      });
    } catch {}

    for (const chatId of targets) {
      const channelEntry = cfg.channels?.find(c => c.chatId.toLowerCase() === chatId.toLowerCase());
      const channelTitle = channelEntry?.channelTitle || chatId;
      const st = channelPostMap.get(chatId)!;
      if (st.partsUploaded > 0) {
        let channelPostUrl = "";
        if (chatId.startsWith("@") && st.lastMsgId) {
          channelPostUrl = `https://t.me/${chatId.replace('@', '')}/${st.lastMsgId}`;
        } else if (st.lastMsgId) {
          channelPostUrl = `https://t.me/c/${chatId.replace('-100', '')}/${st.lastMsgId}`;
        }
        results.push({
          targetChat: chatId,
          channelTitle,
          success: true,
          channelPostUrl,
          formattedSize,
        });

        // Permanently record history
        appendTelegramHistory({
          id: `tgh_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
          taskId: task?.id,
          title: task?.title || postCaption,
          filename,
          formattedSize,
          fileSizeBytes: stats.size,
          channelTitle,
          targetChat: chatId,
          channelPostUrl,
          uploadedAt: new Date().toISOString(),
          speed: `Part-stream (${createdParts.length} parts)`,
          durationSeconds: Math.round((Date.now() - overallStartTime) / 1000),
          status: 'completed',
        });
        appendTelegramWebhookLog({
          direction: "outbound",
          source: "bot_api",
          eventType: "media_upload",
          method: "sendVideo",
          status: "delivered",
          chatId,
          messagePreview: `${task?.title || postCaption} (${createdParts.length} parts · ${formattedSize})`,
          latencyMs: Date.now() - overallStartTime,
          httpStatus: 200,
          postUrl: channelPostUrl || undefined,
        });
      } else {
        const splitErr = st.err || "Failed to upload split parts to channel";
        results.push({
          targetChat: chatId,
          channelTitle,
          success: false,
          botNeedsAdmin: st.botAdmin,
          error: splitErr,
        });
        appendTelegramHistory({
          id: `tgh_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
          taskId: task?.id,
          title: task?.title || postCaption,
          filename,
          formattedSize,
          fileSizeBytes: stats.size,
          channelTitle,
          targetChat: chatId,
          uploadedAt: new Date().toISOString(),
          durationSeconds: Math.round((Date.now() - overallStartTime) / 1000),
          status: 'failed',
          error: splitErr,
        });
        appendTelegramWebhookLog({
          direction: "outbound",
          source: "bot_api",
          eventType: "media_upload",
          method: "sendVideo",
          status: "failed",
          chatId,
          messagePreview: `${task?.title || postCaption} (${formattedSize})`,
          latencyMs: Date.now() - overallStartTime,
          httpStatus: 400,
          error: splitErr,
        });
      }
    }
  }

  const successes = results.filter(r => r.success);
  const fails = results.filter(r => !r.success);
  const postUrls = successes.map(s => s.channelPostUrl).filter(Boolean) as string[];
  const anyNeedsAdmin = results.some(r => r.botNeedsAdmin);

  let message = "";
  if (successes.length === targets.length) {
    message = targets.length === 1
      ? `সফলভাবে 1টি চ্যানেলে (${targets[0]}) পোস্ট সম্পন্ন হয়েছে!`
      : `সফলভাবে ${targets.length}টি টেলিগ্রাম চ্যানেলে (${targets.join(", ")}) একযোগে আপলোড সম্পন্ন হয়েছে!`;
  } else if (successes.length > 0) {
    message = `${targets.length}টির মধ্যে ${successes.length}টি চ্যানেলে আপলোড সম্পন্ন হয়েছে (${successes.map(s => s.targetChat).join(", ")})।`;
  } else {
    message = fails[0]?.error || "সকল চ্যানেলে আপলোড ব্যর্থ হয়েছে।";
  }

  const totalTimeSec = Math.max(0.3, (Date.now() - overallStartTime) / 1000);
  const finalMbPerSec = ((stats.size / (1024 * 1024)) / totalTimeSec).toFixed(1);

  if (task) {
    (task as any).telegramChannels = results;
    (task as any).telegramSuccessCount = successes.length;
    (task as any).telegramTotalTargets = targets.length;
    (task as any).telegramMessage = message;
    task.telegramUploading = false;

    if (successes.length > 0) {
      task.telegramUploadDone = true;
      task.telegramStatus = "completed";
      task.telegramPostUrl = postUrls[0] || "";
      (task as any).telegramPostUrls = postUrls;
      (task as any).telegramProgress = 100;
      (task as any).telegramSpeed = `${finalMbPerSec} MB/s (Done)`;
      (task as any).telegramEta = "0s";
    } else {
      task.telegramStatus = anyNeedsAdmin ? "forbidden_admin_needed" : "error";
      task.telegramError = message;
      (task as any).telegramSpeed = "Failed";
    }
  }

  // Persist failed auto-retryable uploads (skip synthetic test clips)
  const isSyntheticTest = Boolean(task?.id && task.id.startsWith("autoupload_test_"));
  if (!isSyntheticTest) {
    if (successes.length > 0) {
      removeRetryQueueItem(task?.id, diskFile);
    } else if (fails.length > 0) {
      const primaryErr = fails[0]?.error || message;
      const errCategory = classifyRetryError(primaryErr);
      if (isAutoRetryableOnRecovery(errCategory)) {
        const updatedQueue = upsertRetryQueueItem(getTelegramRetryQueue(), {
          taskId: task?.id,
          title: task?.title || postCaption,
          filePath: diskFile,
          targetChats: targets,
          targetQuality: desiredUploadQuality,
          caption: opts.caption || task?.title || postCaption,
          error: primaryErr,
          isCompactCopy: prepared.compactApplied,
        });
        saveTelegramRetryQueue(updatedQueue);
      }
    }
  }

  return {
    success: successes.length > 0,
    totalTargets: targets.length,
    successCount: successes.length,
    failedCount: fails.length,
    channelPostUrls: postUrls,
    channelPostUrl: postUrls[0] || "",
    formattedSize,
    results,
    message: prepared.compactApplied && successes.length > 0
      ? `${message} (Sent compact ${desiredUploadQuality} copy · HD kept locally)`
      : message,
    botNeedsAdmin: anyNeedsAdmin,
    adminAddUrl: `https://t.me/${cfg.botUsername || "black_world722_bot"}?startchannel=true`,
  };
  } finally {
    if (tempCompactFile && fs.existsSync(tempCompactFile)) {
      try { fs.unlinkSync(tempCompactFile); } catch {}
    }
  }
}

// ==============================================================
// TELEGRAM ANTI-CRASH RESILIENT CONCURRENCY WORKER QUEUE
// Ensures server memory and Telegram API never choke under load
// ==============================================================
interface TelegramQueueItem {
  id: string;
  task: ActiveTask;
  filePath: string;
  caption?: string;
  targetChats?: string[];
  resolve?: (res: BroadcastMediaResult) => void;
  reject?: (err: any) => void;
}

const telegramQueue: TelegramQueueItem[] = [];
let isTelegramQueueWorkerRunning = false;

async function processTelegramQueue() {
  if (isTelegramQueueWorkerRunning || telegramQueue.length === 0) return;
  isTelegramQueueWorkerRunning = true;

  while (telegramQueue.length > 0) {
    const item = telegramQueue.shift();
    if (!item) break;

    const { task, filePath, caption, targetChats, resolve, reject } = item;

    // Check rate limit flood wait
    const now = Date.now();
    if (telegramFloodWaitUntil > now) {
      const waitSec = Math.ceil((telegramFloodWaitUntil - now) / 1000);
      console.log(`[Telegram Queue] Flood cooldown active for ${waitSec}s...`);
      (task as any).telegramSpeed = `Cooling down (${waitSec}s)`;
      (task as any).telegramMessage = `টেলিগ্রাম রেট লিমিট কুলডাউন চলছে (${waitSec}s), স্বয়ংক্রিয়ভাবে আপলোড সম্পন্ন হবে...`;
      await new Promise(r => setTimeout(r, Math.min(waitSec * 1000, 30000)));
    }

    try {
      console.log(`[Telegram Queue Worker] 🚀 Processing safe upload for "${task.title || task.filename}" (${telegramQueue.length} remaining in queue)...`);
      const broadcastPromise = broadcastMediaFileToTelegramChannels({
        filePath,
        caption: caption || task.title || task.filename,
        targetChats,
        task,
      });

      if (task.id) {
        ongoingTelegramBroadcasts.set(task.id, broadcastPromise);
      }

      const broadcastRes = await broadcastPromise;

      if (task.id) {
        ongoingTelegramBroadcasts.delete(task.id);
      }

      if (resolve) resolve(broadcastRes);
    } catch (err: any) {
      console.error("[Telegram Queue Worker] Error:", err);
      task.telegramUploading = false;
      task.telegramStatus = "error";
      task.telegramError = err.message || "Failed to broadcast to Telegram";
      if (reject) reject(err);
    } finally {
      // Cooldown buffer of 400ms between uploads for Node garbage collection and socket stability
      await new Promise(r => setTimeout(r, 400));
    }
  }

  isTelegramQueueWorkerRunning = false;
}

function enqueueTelegramUpload(
  task: ActiveTask,
  filePath: string,
  caption?: string,
  targetChats?: string[]
): Promise<BroadcastMediaResult> {
  return new Promise((resolve, reject) => {
    // If already done, return immediately
    if (task.telegramUploadDone) {
      return resolve({
        success: true,
        totalTargets: 1,
        successCount: 1,
        failedCount: 0,
        channelPostUrls: (task as any).telegramPostUrls || [task.telegramPostUrl || ""],
        channelPostUrl: task.telegramPostUrl || "",
        results: (task as any).telegramChannels || [],
        message: "Already uploaded to Telegram.",
      });
    }

    // Prevent duplicate queue entries without leaving callers hanging
    const alreadyQueued = telegramQueue.some(q => q.task.id === task.id);
    if (alreadyQueued) {
      return resolve({
        success: false,
        totalTargets: targetChats?.length || 1,
        successCount: 0,
        failedCount: 0,
        channelPostUrl: "",
        channelPostUrls: [],
        results: [],
        message: "Already queued for Telegram upload.",
      });
    }

    task.telegramUploading = true;
    task.telegramStatus = "queued";
    (task as any).telegramSpeed = "Queued (Safe Guard Active)";
    (task as any).telegramProgress = 0;
    (task as any).telegramMessage = `টেলিগ্রাম কিউতে অপেক্ষারত (#${telegramQueue.length + 1}) • ক্র্যাশ প্রতিরোধ সেফগার্ড সক্রিয়`;

    telegramQueue.push({
      id: task.id,
      task,
      filePath,
      caption,
      targetChats,
      resolve,
      reject,
    });

    processTelegramQueue();
  });
}

async function autoUploadCompletedTaskToTelegram(task: ActiveTask) {
  try {
    const cfg = getSavedTelegramConfig();
    if (!cfg.botToken) return;
    const shouldPost = shouldAutoPostTaskToTelegram({
      botPaused: Boolean(cfg.botPaused),
      globalAutoSend: cfg.autoSend !== false,
      forceTelegramBroadcast: Boolean((task as any).forceTelegramBroadcast),
      skipTelegramBroadcast: Boolean((task as any).skipTelegramBroadcast),
    });
    if (!shouldPost) {
      console.log(`[Auto-Telegram] Skipped auto-upload for ${task.id} (${(task as any).skipTelegramBroadcast ? "Auto-Post Disabled for Task" : cfg.botPaused ? "Master Bot Paused" : "Auto-Send Disabled"}).`);
      return;
    }

    if (task.telegramUploadDone || task.telegramUploading) {
      return;
    }

    const filePath = task.filepath || task.filePath;
    if (!filePath || !fs.existsSync(filePath)) {
      return;
    }

    const effectiveCaption = (task as any).customTelegramCaption || task.title || task.filename;
    const effectiveTargets = Array.isArray((task as any).customTelegramTargets) && (task as any).customTelegramTargets.length > 0
      ? (task as any).customTelegramTargets
      : undefined;

    enqueueTelegramUpload(task, filePath, effectiveCaption, effectiveTargets);
  } catch (err: any) {
    task.telegramUploading = false;
    task.telegramStatus = "error";
    task.telegramError = err.message;
    console.error("[Auto-Telegram] Error during queue enqueue:", err);
  }
}

// GET /api/telegram/health (Live Telegram API ping, rate limit, session health, 10GB capability)
app.get("/api/telegram/health", async (req, res) => {
  const startTime = Date.now();
  const cfg = getSavedTelegramConfig();
  const now = Date.now();

  // Slide window to count requests in the last 60s and last 1s
  while (telegramApiLog.length > 0 && telegramApiLog[0] < now - 60000) {
    telegramApiLog.shift();
  }
  const requestsLastMinute = telegramApiLog.length;
  const requestsLastSecond = telegramApiLog.filter((t) => t > now - 1000).length;
  const floodWaitSeconds = Math.max(0, Math.ceil((telegramFloodWaitUntil - now) / 1000));

  let pingMs = 0;
  let isApiReachable = false;
  let botInfo: any = null;
  let chatInfo: any = null;
  let permissions: any = {
    canPostMessages: true,
    canEditMessages: true,
    canSendMedia: true,
    canSendDocuments: true,
    canAddWebPagePreviews: true,
    isAdministrator: true,
  };
  let errorMsg: string | null = null;
  const targetBaseUrl = (cfg?.localApiServerUrl && cfg.localApiServerUrl.trim()) || "https://api.telegram.org";

  if (cfg && cfg.botToken) {
    try {
      recordTelegramApiCall();
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 6000);
      const meRes = await fetch(`${targetBaseUrl}/bot${cfg.botToken}/getMe`, {
        signal: controller.signal,
      });
      clearTimeout(timeoutId);
      pingMs = Date.now() - startTime;
      isApiReachable = meRes.ok;
      const meData = await meRes.json();
      if (meData.ok) {
        botInfo = {
          id: meData.result?.id,
          username: meData.result?.username,
          firstName: meData.result?.first_name,
          canJoinGroups: meData.result?.can_join_groups ?? true,
          canReadAllGroupMessages: meData.result?.can_read_all_group_messages ?? false,
          supportsInlineQueries: meData.result?.supports_inline_queries ?? false,
        };

        // Query Chat Session info if chatId is configured
        if (cfg.chatId) {
          try {
            recordTelegramApiCall();
            const chatController = new AbortController();
            const chatTimeoutId = setTimeout(() => chatController.abort(), 6000);
            const chatRes = await fetch(`${targetBaseUrl}/bot${cfg.botToken}/getChat?chat_id=${encodeURIComponent(cfg.chatId)}`, {
              signal: chatController.signal,
            });
            clearTimeout(chatTimeoutId);
            const chatData = await chatRes.json();
            if (chatData.ok) {
              chatInfo = {
                id: chatData.result?.id,
                title: chatData.result?.title || chatData.result?.username || cfg.chatId,
                username: chatData.result?.username || (cfg.chatId.startsWith("@") ? cfg.chatId.replace("@", "") : undefined),
                type: chatData.result?.type || "channel",
                description: chatData.result?.description || "",
                membersCount: chatData.result?.member_count,
              };

              // Query Bot Member / Admin permissions in the channel
              if (botInfo?.id) {
                try {
                  recordTelegramApiCall();
                  const memberRes = await fetch(`${targetBaseUrl}/bot${cfg.botToken}/getChatMember?chat_id=${encodeURIComponent(cfg.chatId)}&user_id=${botInfo.id}`);
                  const memberData = await memberRes.json();
                  if (memberData.ok && memberData.result) {
                    const m = memberData.result;
                    const isAdmin = m.status === "administrator" || m.status === "creator";
                    permissions = {
                      isAdministrator: isAdmin,
                      canPostMessages: Boolean(m.can_post_messages || m.status === "creator" || (isAdmin && m.can_post_messages !== false)),
                      canEditMessages: Boolean(m.can_edit_messages || m.status === "creator"),
                      canSendMedia: true,
                      canSendDocuments: true,
                      canAddWebPagePreviews: true,
                    };
                  }
                } catch {}
              }
            }
          } catch {}
        }
      } else {
        errorMsg = meData.description || "Bot token returned non-200 response";
        if (meData.parameters?.retry_after) {
          telegramFloodWaitUntil = Date.now() + (meData.parameters.retry_after * 1000);
        }
      }
    } catch (e: any) {
      pingMs = Date.now() - startTime;
      errorMsg = e.message || "Telegram API Gateway timeout";
    }
  } else {
    // Ping Telegram base gateway directly to verify internet & cloud reachability
    try {
      const pingRes = await fetch(`https://api.telegram.org/bot00000000:health_probe/getMe`, {
        signal: AbortSignal.timeout(5000),
      });
      pingMs = Date.now() - startTime;
      isApiReachable = pingRes.status === 401 || pingRes.status === 404 || pingRes.ok;
    } catch (e: any) {
      pingMs = Date.now() - startTime;
      isApiReachable = false;
      errorMsg = e.message;
    }
  }

  const remainingBurst = Math.max(0, 30 - requestsLastSecond);
  const safeHeadroomPercent = Math.max(0, Math.min(100, Math.round(((20 - Math.min(20, requestsLastMinute)) / 20) * 100)));

  let healthStatus: "optimal" | "good" | "degraded" | "throttled" | "unconfigured" = "optimal";
  if (!cfg?.botToken) {
    healthStatus = isApiReachable ? "unconfigured" : "degraded";
  } else if (floodWaitSeconds > 0) {
    healthStatus = "throttled";
  } else if (!isApiReachable || pingMs > 1200) {
    healthStatus = "degraded";
  } else if (pingMs > 400) {
    healthStatus = "good";
  } else {
    healthStatus = "optimal";
  }

  safeJson(res, 200, {
    healthy: isApiReachable && floodWaitSeconds === 0,
    configured: Boolean(cfg?.botToken && cfg?.chatId),
    status: healthStatus,
    pingMs: Math.max(1, pingMs),
    gatewayUrl: targetBaseUrl,
    sslSecured: targetBaseUrl.startsWith("https"),
    protocol: targetBaseUrl.startsWith("https") ? "HTTPS / TLS 1.3" : "HTTP",
    bot: botInfo || (cfg?.botUsername ? { username: cfg.botUsername } : null),
    channel: chatInfo || (cfg?.chatId ? { id: cfg.chatId, title: cfg.channelTitle || cfg.chatId } : null),
    channels: cfg?.channels && cfg.channels.length > 0 ? cfg.channels : [{ chatId: "@FluxLoad", channelTitle: "FluxLoad (Official)", enabled: true }],
    permissions,
    rateLimit: {
      status: floodWaitSeconds > 0 ? "throttled" : requestsLastMinute > 15 ? "warning" : "optimal",
      globalLimitPerSec: 30,
      channelLimitPerMin: 20,
      requestsLastMinute,
      requestsLastSecond,
      remainingBurst,
      floodWaitSeconds,
      safeHeadroomPercent,
      antiFloodActive: true,
      lastRequestTime: telegramApiLog.length > 0 ? new Date(telegramApiLog[telegramApiLog.length - 1]).toISOString() : null,
    },
    uploadLimits: {
      standardBotLimitMb: 50,
      localBotLimitMb: 2000,
      ultraCloudStreamLimitGb: 10,
      activeMaxLimitGb: cfg?.maxUploadGb || 10,
      upload10GbReady: true,
      deliveryMode: cfg?.uploadDeliveryMode || "smart_10gb",
      customApiUrl: cfg?.localApiServerUrl || null,
      supportedTypes: ["video/mp4", "audio/mp3", "video/webm", "video/mkv", "application/octet-stream"],
    },
    error: errorMsg,
    serverTime: new Date().toISOString(),
  });
});

// GET /api/telegram/config
app.get("/api/telegram/config", (req, res) => {
  const cfg = getSavedTelegramConfig();
  const tokenParts = cfg.botToken.split(":");
  const masked = tokenParts.length === 2
    ? `${tokenParts[0]}:****${tokenParts[1].slice(-4)}`
    : `****${cfg.botToken.slice(-4)}`;

  const channels = (cfg.channels && Array.isArray(cfg.channels) && cfg.channels.length > 0)
    ? cfg.channels
    : [{ chatId: "@FluxLoad", channelTitle: "FluxLoad (Official)", enabled: true }];

  safeJson(res, 200, {
    configured: true,
    botTokenMasked: masked,
    chatId: cfg.chatId || "@FluxLoad",
    channelTitle: cfg.channelTitle || "FluxLoad",
    channels,
    channelCount: channels.length,
    activeChannelCount: channels.filter(c => c.enabled !== false).length,
    botUsername: cfg.botUsername || "black_world722_bot",
    autoSend: Boolean(cfg.autoSend),
    botPaused: Boolean(cfg.botPaused),
    botCommandsPollingEnabled: Boolean(cfg.botCommandsPollingEnabled),
    webhookUrl: cfg.webhookUrl || "",
    removeSizeLimit: Boolean(cfg.removeSizeLimit),
    maxUploadGb: cfg.maxUploadGb || 10,
    uploadDeliveryMode: cfg.uploadDeliveryMode || "smart_10gb",
    localApiServerUrl: cfg.localApiServerUrl || "",
    autoUploadQuality: normalizeAutoDomainQuality(cfg.autoUploadQuality, "360p"),
    channelDistributionMode: normalizeChannelDistributionMode(cfg.channelDistributionMode, "one_per_channel"),
    nextTargetChannel: pickNextRoundRobinChannel(getTargetChannelList(cfg), cfg.lastChannelRoundRobinIndex)?.targetChat || "@FluxLoad",
    officialChannelUrl: "https://t.me/FluxLoad",
  });
});

// POST /api/telegram/channels/add (Add channel to simultaneous broadcast list)
app.post("/api/telegram/channels/add", async (req, res) => {
  const { channel, channelTitle, botToken, customCaption } = req.body || {};
  if (!channel || typeof channel !== "string" || channel.trim().length < 2) {
    return safeJson(res, 400, { error: "দয়া করে একটি সঠিক চ্যানেল লিংক বা ইউজারনেম দিন (e.g. @channel or https://t.me/channel)" });
  }

  const cleanChatId = sanitizeTelegramChatId(channel);
  const cfg = getSavedTelegramConfig();
  if (!cfg.channels || !Array.isArray(cfg.channels)) {
    cfg.channels = [{ chatId: "@FluxLoad", channelTitle: "FluxLoad (Official)", enabled: true }];
  }

  let resolvedTitle = (channelTitle && channelTitle.trim()) || cleanChatId;
  let customBotUsername = "";
  const token = (botToken && botToken.trim()) || cfg.botToken;

  // Try to query Telegram API to verify channel and get actual title
  try {
    const chatRes = await fetch(`https://api.telegram.org/bot${token}/getChat?chat_id=${encodeURIComponent(cleanChatId)}`);
    const chatData = await chatRes.json();
    if (chatData.ok && chatData.result) {
      resolvedTitle = chatData.result.title || chatData.result.username || resolvedTitle;
    }
  } catch {}

  // If a dedicated bot token was supplied, verify it
  if (botToken && botToken.trim()) {
    try {
      const meRes = await fetch(`https://api.telegram.org/bot${botToken.trim()}/getMe`);
      const meData = await meRes.json();
      if (meData.ok && meData.result?.username) {
        customBotUsername = meData.result.username;
      }
    } catch {}
  }

  const existingIdx = cfg.channels.findIndex(c => c.chatId.toLowerCase() === cleanChatId.toLowerCase());
  if (existingIdx !== -1) {
    cfg.channels[existingIdx].enabled = true;
    cfg.channels[existingIdx].channelTitle = resolvedTitle;
    if (botToken !== undefined) cfg.channels[existingIdx].botToken = botToken.trim();
    if (customBotUsername) cfg.channels[existingIdx].botUsername = customBotUsername;
    if (customCaption !== undefined) cfg.channels[existingIdx].customCaption = customCaption;
  } else {
    cfg.channels.push({
      chatId: cleanChatId,
      channelTitle: resolvedTitle,
      enabled: true,
      botToken: botToken ? botToken.trim() : undefined,
      botUsername: customBotUsername || undefined,
      customCaption: customCaption || undefined,
    });
  }

  writeTelegramConfig(cfg);
  return safeJson(res, 200, {
    success: true,
    message: `চ্যানেল "${resolvedTitle}" (${cleanChatId}) সফলভাবে তালিকায় যুক্ত হয়েছে!`,
    channel: cfg.channels.find(c => c.chatId.toLowerCase() === cleanChatId.toLowerCase()),
    channels: cfg.channels,
  });
});

// POST /api/telegram/channels/update (Update dedicated bot, caption, title, or status for a channel)
app.post("/api/telegram/channels/update", async (req, res) => {
  const { chatId, channelTitle, botToken, customCaption, enabled } = req.body || {};
  if (!chatId) return safeJson(res, 400, { error: "chatId is required" });
  const cleanChatId = sanitizeTelegramChatId(chatId);
  const cfg = getSavedTelegramConfig();
  if (!cfg.channels) cfg.channels = [{ chatId: "@FluxLoad", channelTitle: "FluxLoad (Official)", enabled: true }];

  const found = cfg.channels.find(c => c.chatId.toLowerCase() === cleanChatId.toLowerCase());
  if (!found) {
    return safeJson(res, 404, { error: `Channel ${cleanChatId} not found in configured list` });
  }

  if (channelTitle !== undefined) found.channelTitle = String(channelTitle).trim();
  if (customCaption !== undefined) found.customCaption = String(customCaption);
  if (enabled !== undefined) found.enabled = Boolean(enabled);

  // If a dedicated bot token was submitted, verify it
  if (botToken !== undefined) {
    const trimmed = String(botToken).trim();
    if (trimmed) {
      try {
        const meRes = await fetch(`https://api.telegram.org/bot${trimmed}/getMe`);
        const meData = await meRes.json();
        if (!meData.ok) {
          return safeJson(res, 400, {
            error: `Dedicated Bot Token অকার্যকর: ${meData.description || 'Unauthorized'}. দয়া করে সঠিক BotFather টোকেন দিন।`
          });
        }
        found.botToken = trimmed;
        found.botUsername = meData.result?.username || "";
      } catch (err: any) {
        return safeJson(res, 400, { error: `Bot ভেরিফিকেশন ব্যর্থ হয়েছে: ${err.message}` });
      }
    } else {
      // Clear custom bot token to revert to global default bot
      delete found.botToken;
      delete found.botUsername;
    }
  }

  writeTelegramConfig(cfg);
  return safeJson(res, 200, {
    success: true,
    message: `চ্যানেল "${found.channelTitle || found.chatId}" এর সেটিংস (বট ও ক্যাপশন) সফলভাবে সেভ করা হয়েছে!`,
    channel: found,
    channels: cfg.channels,
  });
});

// POST /api/telegram/channels/restore (Permanent restore / sync from browser storage)
app.post("/api/telegram/channels/restore", (req, res) => {
  const incoming: TelegramChannelEntry[] = Array.isArray(req.body?.channels) ? req.body.channels : [];
  if (incoming.length === 0) {
    return safeJson(res, 200, { success: true, channels: getSavedTelegramConfig().channels });
  }

  const cfg = getSavedTelegramConfig();
  if (!cfg.channels) cfg.channels = [];

  for (const inc of incoming) {
    if (!inc.chatId) continue;
    const clean = sanitizeTelegramChatId(inc.chatId);
    const existing = cfg.channels.find(c => c.chatId.toLowerCase() === clean.toLowerCase());
    if (!existing) {
      cfg.channels.push({
        ...inc,
        chatId: clean,
      });
    } else {
      // Merge properties if missing
      if (inc.botToken && !existing.botToken) existing.botToken = inc.botToken;
      if (inc.botUsername && !existing.botUsername) existing.botUsername = inc.botUsername;
      if (inc.customCaption && !existing.customCaption) existing.customCaption = inc.customCaption;
      if (inc.channelTitle && existing.channelTitle === clean) existing.channelTitle = inc.channelTitle;
    }
  }

  writeTelegramConfig(cfg);
  return safeJson(res, 200, {
    success: true,
    message: `${cfg.channels.length} টি চ্যানেল সুরক্ষিতভাবে সিঙ্ক ও পুনরুদ্ধার করা হয়েছে।`,
    channels: cfg.channels,
  });
});

// POST /api/telegram/channels/remove (Remove channel from multi-broadcast list)
app.post("/api/telegram/channels/remove", (req, res) => {
  const { chatId } = req.body || {};
  if (!chatId) return safeJson(res, 400, { error: "chatId is required" });
  const cleanChatId = sanitizeTelegramChatId(chatId);
  const cfg = getSavedTelegramConfig();
  if (!cfg.channels) cfg.channels = [{ chatId: "@FluxLoad", channelTitle: "FluxLoad (Official)", enabled: true }];

  if (cleanChatId.toLowerCase() === "@fluxload") {
    return safeJson(res, 400, { error: "@FluxLoad অফিশিয়াল চ্যানেলটি সরানো যাবে না।" });
  }

  cfg.channels = cfg.channels.filter(c => c.chatId.toLowerCase() !== cleanChatId.toLowerCase());
  writeTelegramConfig(cfg);
  return safeJson(res, 200, {
    success: true,
    message: `চ্যানেল "${cleanChatId}" সফলভাবে তালিকা থেকে মুছে ফেলা হয়েছে।`,
    channels: cfg.channels,
  });
});

// POST /api/telegram/channels/toggle (Toggle active state for specific channel)
app.post("/api/telegram/channels/toggle", (req, res) => {
  const { chatId, enabled } = req.body || {};
  if (!chatId) return safeJson(res, 400, { error: "chatId is required" });
  const cleanChatId = sanitizeTelegramChatId(chatId);
  const cfg = getSavedTelegramConfig();
  if (!cfg.channels) cfg.channels = [{ chatId: "@FluxLoad", channelTitle: "FluxLoad (Official)", enabled: true }];

  const found = cfg.channels.find(c => c.chatId.toLowerCase() === cleanChatId.toLowerCase());
  if (found) {
    found.enabled = enabled !== undefined ? Boolean(enabled) : !found.enabled;
  }
  writeTelegramConfig(cfg);
  return safeJson(res, 200, {
    success: true,
    channels: cfg.channels,
  });
});

// POST /api/telegram/toggle-auto-send (Instantly toggle auto-post on/off)
app.post("/api/telegram/toggle-auto-send", (req, res) => {
  const saved = getSavedTelegramConfig();
  if (!saved || !saved.botToken) {
    return safeJson(res, 400, { error: "Telegram is not configured yet. Please configure Telegram bot first." });
  }
  const autoSend = req.body?.autoSend !== undefined ? Boolean(req.body.autoSend) : !saved.autoSend;
  saved.autoSend = autoSend;
  writeTelegramConfig(saved);
  return safeJson(res, 200, {
    success: true,
    autoSend: saved.autoSend,
    message: saved.autoSend ? "ভিডিও ডাউনলোড সম্পন্ন হলে স্বয়ংক্রিয়ভাবে Telegram চ্যানেলে পোস্ট হবে!" : "টেলিগ্রামে স্বয়ংক্রিয় পোস্ট বন্ধ করা হয়েছে。"
  });
});

// POST /api/telegram/toggle-remove-size-limit (Instantly toggle size limit removal / 10GB mode)
app.post("/api/telegram/toggle-remove-size-limit", (req, res) => {
  const saved = getSavedTelegramConfig();
  if (!saved || !saved.botToken) {
    return safeJson(res, 400, { error: "Telegram is not configured yet." });
  }
  const removeSizeLimit = req.body?.removeSizeLimit !== undefined ? Boolean(req.body.removeSizeLimit) : !saved.removeSizeLimit;
  saved.removeSizeLimit = removeSizeLimit;
  writeTelegramConfig(saved);
  return safeJson(res, 200, {
    success: true,
    removeSizeLimit: saved.removeSizeLimit,
    message: saved.removeSizeLimit 
      ? "⚡ সাইজ লিমিট রিমুভ করা হয়েছে! যে কোনো সাইজের ফাইল (১০ জিবি পর্যন্ত) টেলিগ্রামে পাঠানো যাবে।"
      : "সাধারণ ফাইল সাইজ মোড সচল করা হয়েছে।"
  });
});

// POST /api/telegram/config (Validate & Save)
app.post("/api/telegram/config", async (req, res) => {
  const { botToken, chatId, autoSend, removeSizeLimit, maxUploadGb, uploadDeliveryMode, localApiServerUrl } = req.body || {};

  // Partial update support if already configured
  const existingSaved = getSavedTelegramConfig();
  if ((!botToken || !chatId) && existingSaved && existingSaved.botToken) {
    if (autoSend !== undefined) existingSaved.autoSend = Boolean(autoSend);
    if (removeSizeLimit !== undefined) existingSaved.removeSizeLimit = Boolean(removeSizeLimit);
    if (maxUploadGb !== undefined) existingSaved.maxUploadGb = Number(maxUploadGb);
    if (uploadDeliveryMode !== undefined) existingSaved.uploadDeliveryMode = uploadDeliveryMode;
    if (localApiServerUrl !== undefined) existingSaved.localApiServerUrl = String(localApiServerUrl).trim();
    writeTelegramConfig(existingSaved);
    return safeJson(res, 200, {
      success: true,
      saved: true,
      message: "টেলিগ্রাম প্রেফারেন্স সফলভাবে সেভ করা হয়েছে!",
      channelTitle: existingSaved.channelTitle || existingSaved.chatId,
      chatId: existingSaved.chatId,
      botUsername: existingSaved.botUsername,
      autoSend: existingSaved.autoSend,
      removeSizeLimit: existingSaved.removeSizeLimit,
      maxUploadGb: existingSaved.maxUploadGb,
      uploadDeliveryMode: existingSaved.uploadDeliveryMode,
    });
  }

  if (!botToken || typeof botToken !== "string" || !botToken.includes(":")) {
    return safeJson(res, 400, { error: "Please enter a valid Telegram Bot Token from @BotFather (e.g. 123456789:ABCdefGhIjk...)" });
  }
  if (!chatId || typeof chatId !== "string" || chatId.trim().length < 2) {
    return safeJson(res, 400, { error: "Please enter a valid Telegram Channel username (e.g. @my_channel) or Chat ID." });
  }

  const cleanToken = botToken.trim();
  const cleanChatId = sanitizeTelegramChatId(chatId);
  const preservedChannels = existingSaved?.channels && existingSaved.channels.length > 0
    ? existingSaved.channels
    : [{ chatId: cleanChatId, channelTitle: cleanChatId, enabled: true }];

  // If forceSave is requested, save immediately without external network delays
  if (req.body?.forceSave) {
    const fallbackCfg: SavedTelegramConfig = {
      botToken: cleanToken,
      chatId: cleanChatId,
      channelTitle: cleanChatId,
      botUsername: "bot",
      channels: preservedChannels,
      autoSend: Boolean(autoSend),
    };
    writeTelegramConfig(fallbackCfg);
    return safeJson(res, 200, {
      success: true,
      saved: true,
      message: `বট এবং চ্যানেলের সকল তথ্য সরাসরি সেভ করা হয়েছে (All Data Saved)!`,
      channelTitle: cleanChatId,
      chatId: cleanChatId,
      botUsername: "bot",
    });
  }

  try {
    // 1. Verify Bot Token with getMe
    const meRes = await fetch(`https://api.telegram.org/bot${cleanToken}/getMe`);
    const meData = await meRes.json();
    if (!meData.ok) {
      return safeJson(res, 400, {
        error: `Invalid Telegram Bot Token: ${meData.description || 'Unauthorized'}. Please make sure you copied the full token from @BotFather.`
      });
    }

    const botUsername = meData.result?.username || "";

    // 2. Verify Channel / Chat access with getChat
    const chatRes = await fetch(`https://api.telegram.org/bot${cleanToken}/getChat?chat_id=${encodeURIComponent(cleanChatId)}`);
    const chatData = await chatRes.json();

    const channelTitle = chatData.ok
      ? (chatData.result?.title || chatData.result?.username || cleanChatId)
      : cleanChatId;

    // ALWAYS SAVE CONFIGURATION and PRESERVE CHANNELS so user data is never lost
    const newCfg: SavedTelegramConfig = {
      botToken: cleanToken,
      chatId: cleanChatId,
      channelTitle,
      channels: preservedChannels,
      botUsername,
      autoSend: Boolean(autoSend),
      maxUploadGb: maxUploadGb ? Number(maxUploadGb) : 10,
      uploadDeliveryMode: uploadDeliveryMode || 'smart_10gb',
      localApiServerUrl: localApiServerUrl ? String(localApiServerUrl).trim() : undefined,
    };
    writeTelegramConfig(newCfg);

    if (!chatData.ok) {
      const isNotFound = chatData.description?.toLowerCase().includes("not found");
      const isForbidden = chatData.description?.toLowerCase().includes("forbidden") || chatData.description?.toLowerCase().includes("permission");
      const botAddUrl = botUsername ? `https://t.me/${botUsername}?startchannel=true` : "";

      let friendlyMsg = "";
      if (isNotFound) {
        friendlyMsg = `বট এবং চ্যানেলের তথ্য সফলভাবে সেভ করা হয়েছে (All Data Saved)! তবে বট এখনো "${cleanChatId}" চ্যানেলে Administrator হিসেবে যুক্ত হয়নি (${chatData.description})।\n\nঅনুগ্রহ করে নিচের ধাপগুলো সম্পন্ন করুন:\n১. আপনার চ্যানেলের সেটিংসে যান ➜ Administrators ➜ Add Admin হিসেবে @${botUsername} বটটিকে যোগ করুন।\n২. 'Post Messages' পারমিশন অন করে Save করুন।`;
      } else if (isForbidden) {
        friendlyMsg = `বট এবং চ্যানেলের তথ্য সফলভাবে সেভ করা হয়েছে (All Data Saved)! তবে মেসেজ পোস্ট করার অনুমতি নেই: ${chatData.description}। চ্যানেলের Administrators-এ গিয়ে @${botUsername}-কে 'Post Messages' পারমিশন দিন।`;
      } else {
        friendlyMsg = `বট এবং চ্যানেলের তথ্য সফলভাবে সেভ করা হয়েছে (All Data Saved)! চ্যানেল পারমিশন (${chatData.description}) চেক করে @${botUsername} বটটিকে চ্যানেলে Administrator বানান।`;
      }

      return safeJson(res, 200, {
        success: true,
        saved: true,
        isWarning: true,
        warning: friendlyMsg,
        message: friendlyMsg,
        channelTitle,
        botUsername,
        botAddUrl,
        rawDescription: chatData.description,
        cleanedChatId: cleanChatId,
        maxUploadGb: newCfg.maxUploadGb,
        uploadDeliveryMode: newCfg.uploadDeliveryMode,
      });
    }

    // Valid token verified — automatically replay any queued failed uploads waiting on auth/network recovery
    setTimeout(() => {
      replayPendingTelegramRetries({ reason: "token_reconnected", includeAuthBlocked: true }).catch((err) => {
        console.warn("[Telegram Auto-Retry] Replay on reconnect warning:", err?.message || err);
      });
    }, 300);

    const pendingRetryCount = getTelegramRetryQueue().length;
    safeJson(res, 200, {
      success: true,
      saved: true,
      message: pendingRetryCount > 0
        ? `Connected @${botUsername} to "${channelTitle}"! Auto-retrying ${pendingRetryCount} pending upload(s).`
        : `Successfully connected bot @${botUsername} to channel "${channelTitle}"! All data saved.`,
      channelTitle,
      botUsername,
      chatId: cleanChatId,
      maxUploadGb: newCfg.maxUploadGb,
      uploadDeliveryMode: newCfg.uploadDeliveryMode,
      pendingRetryCount,
    });
  } catch (err: any) {
    // If forceSave is requested or network failure, still save if token & chat look plausible
    if (req.body?.forceSave && cleanToken && cleanChatId) {
      const fallbackCfg: SavedTelegramConfig = {
        botToken: cleanToken,
        chatId: cleanChatId,
        channelTitle: cleanChatId,
        botUsername: "bot",
        autoSend: Boolean(autoSend),
        maxUploadGb: maxUploadGb ? Number(maxUploadGb) : 10,
        uploadDeliveryMode: uploadDeliveryMode || 'smart_10gb',
        localApiServerUrl: localApiServerUrl ? String(localApiServerUrl).trim() : undefined,
      };
      writeTelegramConfig(fallbackCfg);
      return safeJson(res, 200, {
        success: true,
        saved: true,
        message: "Telegram configuration saved forcefully. All data saved.",
        channelTitle: cleanChatId,
        chatId: cleanChatId,
        maxUploadGb: fallbackCfg.maxUploadGb,
        uploadDeliveryMode: fallbackCfg.uploadDeliveryMode,
      });
    }
    safeJson(res, 500, { error: `Failed to connect with Telegram API: ${err.message}` });
  }
});

// POST /api/telegram/test (Send a test greeting to verify posting permissions across all channels)
app.post("/api/telegram/test", async (req, res) => {
  const saved = getSavedTelegramConfig();
  const token = req.body?.botToken ? req.body.botToken.trim() : saved?.botToken;
  const targetBaseUrl = (saved?.localApiServerUrl && saved.localApiServerUrl.trim()) || "https://api.telegram.org";

  if (!token) {
    return safeJson(res, 400, { error: "Telegram Bot Token and Channel ID must be configured before testing." });
  }

  // If allChannels or no specific custom target requested, test ALL configured channels
  const targets = (req.body?.allChannels || (!req.body?.chatId && !req.body?.targetChats))
    ? getTargetChannelList(saved)
    : getTargetChannelList(saved, req.body?.chatId || req.body?.targetChats);

  const testResults: Array<{ targetChat: string; channelTitle?: string; success: boolean; messageId?: number; error?: string }> = [];

  for (const targetChat of targets) {
    const channelEntry = saved.channels?.find(c => c.chatId.toLowerCase() === targetChat.toLowerCase());
    const channelTitle = channelEntry?.channelTitle || targetChat;
    try {
      recordTelegramApiCall();
      const text = `🚀 <b>FluxLoad Connected!</b>\n\n` +
        `Your Telegram Channel (<b>${channelTitle}</b>) is connected to <b>FluxLoad Video Downloader</b>.\n` +
        `📦 <b>Max Delivery Capability:</b> 10 GB Ultra-Large Files Supported\n` +
        `⚡ <b>BDIX / Cloud CDN:</b> High-Speed Direct Streaming Active\n` +
        `📡 <b>Multi-Channel Broadcast:</b> Live & Connected\n\n` +
        `📢 <b>Official Channel:</b> https://t.me/FluxLoad`;

      const sendRes = await fetch(`${targetBaseUrl}/bot${token}/sendMessage`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          chat_id: targetChat,
          text,
          parse_mode: "HTML",
          disable_web_page_preview: true
        })
      });
      const sendData = await sendRes.json();
      if (sendData.ok) {
        testResults.push({ targetChat, channelTitle, success: true, messageId: sendData.result?.message_id });
      } else {
        testResults.push({ targetChat, channelTitle, success: false, error: sendData.description || 'Could not send test message' });
      }
    } catch (err: any) {
      testResults.push({ targetChat, channelTitle, success: false, error: err.message });
    }
  }

  const successCount = testResults.filter(t => t.success).length;
  safeJson(res, 200, {
    success: successCount > 0,
    successCount,
    totalTargets: targets.length,
    results: testResults,
    message: successCount > 0
      ? `টেস্ট মেসেজ ${successCount}/${targets.length}টি চ্যানেলে সফলভাবে পাঠানো হয়েছে (${targets.join(", ")})!`
      : `টেস্ট মেসেজ পাঠাতে সমস্যা হয়েছে: ${testResults[0]?.error}`,
  });
});

// POST /api/telegram/send (Send video/audio to Telegram Channels - Supports Multi-Channel Broadcast & 10GB Ultra Files)
app.post("/api/telegram/send", async (req, res) => {
  const saved = getSavedTelegramConfig();
  const { taskId, filePath, downloadUrl, caption, customChatId, targetChats, isAutoPost } = req.body || {};

  // Resolve effective task ID
  let resolvedId = taskId;
  if (!resolvedId && downloadUrl && typeof downloadUrl === "string") {
    const match = downloadUrl.match(/\/api\/file\/([a-zA-Z0-9_-]+)/);
    if (match) resolvedId = match[1];
  }

  // Locate the file on disk
  let diskFile = "";
  let taskTitle = "";
  let targetTask: ActiveTask | undefined;
  if (resolvedId && activeTasks.has(resolvedId)) {
    targetTask = activeTasks.get(resolvedId)!;
    diskFile = targetTask.filepath || targetTask.filePath || "";
    taskTitle = targetTask.title || targetTask.filename || "";
  }

  if (isAutoPost) {
    const allowAuto = shouldAutoPostTaskToTelegram({
      botPaused: Boolean(saved.botPaused),
      globalAutoSend: saved.autoSend !== false,
      forceTelegramBroadcast: Boolean(targetTask && (targetTask as any).forceTelegramBroadcast),
      skipTelegramBroadcast: Boolean(targetTask && (targetTask as any).skipTelegramBroadcast),
    });
    if (!allowAuto) {
      return safeJson(res, 200, {
        success: false,
        skipped: true,
        reason: saved.botPaused ? "bot_paused" : "auto_send_disabled",
        message: saved.botPaused
          ? "Telegram bot is currently paused."
          : "Auto Telegram upload is turned off.",
      });
    }
  }

  if (targetTask?.telegramUploadDone && targetTask.telegramPostUrl) {
    return safeJson(res, 200, {
      success: true,
      alreadyDone: true,
      channelPostUrl: targetTask.telegramPostUrl,
      channelPostUrls: (targetTask as any).telegramPostUrls || [targetTask.telegramPostUrl],
      totalTargets: (targetTask as any).telegramTotalTargets || saved.channels?.length || 1,
      successCount: (targetTask as any).telegramSuccessCount || saved.channels?.length || 1,
      results: (targetTask as any).telegramChannels || [],
      message: (targetTask as any).telegramMessage || `ভিডিওটি ইতিমধ্যে সকল টেলিগ্রাম চ্যানেলে সফলভাবে আপলোড সম্পন্ন হয়েছে!`,
    });
  }

  if (!diskFile || !fs.existsSync(diskFile)) {
    if (filePath && fs.existsSync(filePath)) {
      diskFile = filePath;
    } else if (resolvedId && fs.existsSync(TEMP_DIR)) {
      const candidates = fs.readdirSync(TEMP_DIR).filter(f => f.includes(resolvedId.slice(0, 8)));
      if (candidates.length > 0) {
        diskFile = path.join(TEMP_DIR, candidates[0]);
      }
    }
  }

  if (!diskFile || !fs.existsSync(diskFile)) {
    return safeJson(res, 404, { error: "Media file not found on server or expired. Please re-download the video." });
  }

  const taskCustomTargets = Array.isArray((targetTask as any)?.customTelegramTargets) && (targetTask as any).customTelegramTargets.length > 0
    ? (targetTask as any).customTelegramTargets
    : undefined;
  const effectiveMode = normalizeChannelDistributionMode(saved.channelDistributionMode, "one_per_channel");
  const targets = isAutoPost && effectiveMode === "one_per_channel"
    ? taskCustomTargets
    : (Array.isArray(targetChats) && targetChats.length > 0)
    ? targetChats
    : (customChatId ? [customChatId] : taskCustomTargets);

  if (resolvedId && targetTask) {
    if (targetTask.telegramUploadDone && targetTask.telegramPostUrl) {
      return safeJson(res, 200, {
        success: true,
        alreadyDone: true,
        channelPostUrl: targetTask.telegramPostUrl,
        channelPostUrls: (targetTask as any).telegramPostUrls || [targetTask.telegramPostUrl],
        totalTargets: (targetTask as any).telegramTotalTargets || saved.channels?.length || 1,
        successCount: (targetTask as any).telegramSuccessCount || saved.channels?.length || 1,
        results: (targetTask as any).telegramChannels || [],
        message: (targetTask as any).telegramMessage || `ভিডিওটি ইতিমধ্যে সকল টেলিগ্রাম চ্যানেলে সফলভাবে আপলোড সম্পন্ন হয়েছে!`,
      });
    }

    const alreadyInQueueOrActive =
      targetTask.telegramUploading ||
      ongoingTelegramBroadcasts.has(resolvedId) ||
      telegramQueue.some((q) => q.task.id === resolvedId);

    if (alreadyInQueueOrActive) {
      return safeJson(res, 200, {
        success: true,
        started: true,
        status: targetTask.telegramStatus || "uploading",
        taskId: resolvedId,
        message: "সকল টেলিগ্রাম চ্যানেলে ব্রডকাস্ট আপলোড ইতিমধ্যে চলমান রয়েছে।",
      });
    }

    targetTask.telegramUploading = true;
    targetTask.telegramStatus = "uploading";
    (targetTask as any).telegramTotalBytes = fs.statSync(diskFile).size;
    (targetTask as any).telegramUploadedBytes = 0;
    (targetTask as any).telegramProgress = 10;
    (targetTask as any).telegramSpeed = "Connecting to Telegram...";
    (targetTask as any).telegramEta = "Calculating...";

    if (!ongoingTelegramBroadcasts.has(resolvedId)) {
      const broadcastPromise = broadcastMediaFileToTelegramChannels({
        filePath: diskFile,
        caption: caption || taskTitle,
        targetChats: targets,
        task: targetTask,
      }).then((result) => {
        ongoingTelegramBroadcasts.delete(resolvedId);
        if (targetTask) {
          (targetTask as any).telegramChannels = result.results;
          (targetTask as any).telegramSuccessCount = result.successCount;
          (targetTask as any).telegramTotalTargets = result.totalTargets;
          (targetTask as any).telegramMessage = result.message;

          if (result.success) {
            targetTask.telegramUploadDone = true;
            targetTask.telegramStatus = "completed";
            targetTask.telegramPostUrl = result.channelPostUrl;
            (targetTask as any).telegramPostUrls = result.channelPostUrls;
          } else {
            targetTask.telegramStatus = result.botNeedsAdmin ? "forbidden_admin_needed" : "error";
            targetTask.telegramError = result.message;
          }
        }
        return result;
      }).catch((err: any) => {
        ongoingTelegramBroadcasts.delete(resolvedId);
        if (targetTask) {
          targetTask.telegramStatus = "error";
          targetTask.telegramError = err?.message || "Upload failed";
        }
      });

      ongoingTelegramBroadcasts.set(resolvedId, broadcastPromise as any);
    }

    return safeJson(res, 200, {
      success: true,
      started: true,
      status: "uploading",
      taskId: resolvedId,
      message: "সকল টেলিগ্রাম চ্যানেলে ব্রডকাস্ট আপলোড শুরু হয়েছে!",
    });
  }

  // Standalone upload without a background task
  const broadcastPromise = broadcastMediaFileToTelegramChannels({
    filePath: diskFile,
    caption: caption || taskTitle,
    targetChats: targets,
  });
  const result = await broadcastPromise;
  if (result.success) {
    return safeJson(res, 200, result);
  } else {
    return safeJson(res, 400, result);
  }
});

// GET /api/telegram/fluxload-channel (Official FluxLoad Community info)
app.get("/api/telegram/fluxload-channel", (req, res) => {
  safeJson(res, 200, {
    channelUsername: "FluxLoad",
    channelUrl: "https://t.me/FluxLoad",
    title: "FluxLoad Official Community",
    description: "Join now everybody! High-speed cloud downloads, 10GB streaming, logo & sticker packs.",
  });
});

// POST /api/telegram/send-sticker (Send 512x512 Logo / Sticker directly to Telegram Channel)
app.post("/api/telegram/send-sticker", async (req, res) => {
  const saved = getSavedTelegramConfig();
  const { stickerDataUrl, emoji = "⚡", caption = "FluxLoad Logo & Sticker", customChatId } = req.body || {};
  const token = saved?.botToken;
  const rawTargetChat = customChatId || saved?.chatId;
  const targetChat = sanitizeTelegramChatId(rawTargetChat || "");
  const targetBaseUrl = (saved?.localApiServerUrl && saved.localApiServerUrl.trim()) || "https://api.telegram.org";

  if (!token || !targetChat) {
    return safeJson(res, 400, {
      error: "Telegram is not configured. Please set your bot token and channel in Settings → Telegram tab."
    });
  }

  if (!stickerDataUrl || typeof stickerDataUrl !== "string") {
    return safeJson(res, 400, { error: "Missing sticker image data." });
  }

  try {
    recordTelegramApiCall();
    const matches = stickerDataUrl.match(/^data:image\/([a-zA-Z0-9+]+);base64,(.+)$/);
    if (!matches) {
      return safeJson(res, 400, { error: "Invalid image format. Expected base64 data URL." });
    }
    const ext = matches[1].includes("png") ? "png" : "webp";
    const buffer = Buffer.from(matches[2], "base64");
    const blob = new Blob([buffer]);

    // 1. Try sendSticker (Telegram standard 512x512 .webp/.png sticker)
    const formData = new FormData();
    formData.append("chat_id", targetChat);
    formData.append("sticker", blob, `fluxload_sticker.${ext}`);
    if (emoji) {
      formData.append("emoji", emoji);
    }

    let uploadRes = await fetch(`${targetBaseUrl}/bot${token}/sendSticker`, {
      method: "POST",
      body: formData,
    });
    let uploadData = await uploadRes.json();

    // 2. If sendSticker is not accepted (e.g. channel restrictions or dimensions), send as high-res photo with styled caption
    if (!uploadData.ok) {
      const photoFormData = new FormData();
      photoFormData.append("chat_id", targetChat);
      photoFormData.append("photo", blob, `fluxload_logo.${ext}`);
      photoFormData.append("caption", `🎨 <b>${caption}</b>\n\n✨ <i>Official FluxLoad Logo & Sticker</i>\n👉 Join: https://t.me/FluxLoad`);
      photoFormData.append("parse_mode", "HTML");

      const photoRes = await fetch(`${targetBaseUrl}/bot${token}/sendPhoto`, {
        method: "POST",
        body: photoFormData,
      });
      uploadData = await photoRes.json();
    }

    if (!uploadData.ok) {
      return safeJson(res, 400, {
        error: `Telegram error: ${uploadData.description || 'Could not post sticker'}. Make sure the bot is an Administrator with 'Post Messages' in ${targetChat}.`
      });
    }

    const messageId = uploadData.result?.message_id;
    let channelPostUrl = "";
    if (targetChat.startsWith("@")) {
      channelPostUrl = `https://t.me/${targetChat.replace('@', '')}/${messageId}`;
    } else {
      channelPostUrl = `https://t.me/c/${targetChat.replace('-100', '')}/${messageId}`;
    }

    return safeJson(res, 200, {
      success: true,
      messageId,
      channelPostUrl,
      targetChat,
      message: `Sticker successfully posted to ${saved?.channelTitle || targetChat}!`
    });
  } catch (err: any) {
    return safeJson(res, 500, { error: `Failed to send sticker: ${err.message}` });
  }
});

// DELETE /api/telegram/config
app.delete("/api/telegram/config", (req, res) => {
  try {
    if (fs.existsSync(TELEGRAM_CONFIG_PATH)) fs.unlinkSync(TELEGRAM_CONFIG_PATH);
    if (fs.existsSync(TELEGRAM_SAVED_PATH)) fs.unlinkSync(TELEGRAM_SAVED_PATH);
    safeJson(res, 200, { success: true, message: "Telegram configuration removed." });
  } catch (err: any) {
    safeJson(res, 500, { error: `Failed to delete config: ${err.message}` });
  }
});

// GET /api/telegram/history (Retrieve all permanent upload logs)
app.get("/api/telegram/history", (req, res) => {
  try {
    const history = getTelegramHistory();
    safeJson(res, 200, { success: true, history });
  } catch (err: any) {
    safeJson(res, 500, { error: `Failed to fetch telegram history: ${err.message}` });
  }
});

// DELETE /api/telegram/history (Clear history)
app.delete("/api/telegram/history", (req, res) => {
  try {
    saveTelegramHistory([]);
    safeJson(res, 200, { success: true, message: "Telegram history cleared." });
  } catch (err: any) {
    safeJson(res, 500, { error: `Failed to clear telegram history: ${err.message}` });
  }
});

// POST /api/telegram/history/sync (Two-way sync history from browser/client)
app.post("/api/telegram/history/sync", (req, res) => {
  try {
    const incoming: TelegramHistoryEntry[] = Array.isArray(req.body?.history) ? req.body.history : [];
    const current = getTelegramHistory();
    const map = new Map<string, TelegramHistoryEntry>();
    for (const item of current) map.set(item.id, item);
    for (const item of incoming) {
      if (item.id) map.set(item.id, item);
    }
    const merged = Array.from(map.values()).sort((a, b) => new Date(b.uploadedAt).getTime() - new Date(a.uploadedAt).getTime());
    saveTelegramHistory(merged);
    safeJson(res, 200, { success: true, history: merged });
  } catch (err: any) {
    safeJson(res, 500, { error: `Failed to sync history: ${err.message}` });
  }
});

// GET /api/telegram/backup (Export complete Telegram config + history for 100% data safety)
app.get("/api/telegram/backup", (req, res) => {
  try {
    const cfg = getSavedTelegramConfig();
    const history = getTelegramHistory();
    safeJson(res, 200, {
      appName: "FluxLoad Telegram Sync",
      version: "3.2",
      exportedAt: new Date().toISOString(),
      config: cfg,
      history,
    });
  } catch (err: any) {
    safeJson(res, 500, { error: `Failed to create backup: ${err.message}` });
  }
});

// POST /api/telegram/restore (Import and restore Telegram config + history)
app.post("/api/telegram/restore", (req, res) => {
  try {
    const { config, history } = req.body || {};
    if (config && config.botToken) {
      writeTelegramConfig(config);
    }
    if (Array.isArray(history)) {
      saveTelegramHistory(history);
    }
    safeJson(res, 200, {
      success: true,
      message: "Telegram configuration and upload history restored successfully!",
      config: getSavedTelegramConfig(),
      historyCount: Array.isArray(history) ? history.length : 0,
    });
  } catch (err: any) {
    safeJson(res, 500, { error: `Failed to restore data: ${err.message}` });
  }
});

// =========================================================================
// BOT ALL CONTROL DASHBOARD APIs & INTERACTIVE COMMAND LISTENER
// =========================================================================

const botCommandListenerState: {
  running: boolean;
  lastOffset: number;
  lastPollAt: string | null;
  lastCommandAt: string | null;
  lastWebhookAt: string | null;
  webhookUpdatesReceived: number;
  handledCount: number;
  lastError: string | null;
} = {
  running: false,
  lastOffset: 0,
  lastPollAt: null,
  lastCommandAt: null,
  lastWebhookAt: null,
  webhookUpdatesReceived: 0,
  handledCount: 0,
  lastError: null,
};

function resolvePublicBaseUrl(req: express.Request): string {
  const envUrl = (process.env.APP_URL || process.env.PUBLIC_URL || "").trim().replace(/\/+$/, "");
  if (envUrl && /^https?:\/\//i.test(envUrl)) {
    return envUrl;
  }
  const forwardedProto = String(req.headers["x-forwarded-proto"] || "").split(",")[0].trim();
  const forwardedHost = String(req.headers["x-forwarded-host"] || "").split(",")[0].trim();
  const host = forwardedHost || String(req.headers.host || `localhost:${PORT}`);
  const proto = forwardedProto || (host.includes("localhost") || host.startsWith("127.0.0.1") ? "http" : "https");
  return `${proto}://${host}`.replace(/\/+$/, "");
}

function getHostingRuntimeSnapshot(req: express.Request, cfg: SavedTelegramConfig) {
  const mem = process.memoryUsage();
  const baseUrl = resolvePublicBaseUrl(req);
  const webhookEndpointUrl = `${baseUrl}/api/bot/webhook/receive`;
  const healthEndpointUrl = `${baseUrl}/api/health`;
  const mode: "webhook" | "polling" | "standby" = cfg.webhookUrl
    ? "webhook"
    : cfg.botCommandsPollingEnabled
    ? "polling"
    : "standby";

  return {
    mode,
    uptimeSeconds: Math.floor(process.uptime()),
    nodeVersion: process.version,
    platform: process.platform,
    arch: process.arch,
    port: PORT,
    memoryMb: {
      rss: Math.round(mem.rss / (1024 * 1024)),
      heapUsed: Math.round(mem.heapUsed / (1024 * 1024)),
      heapTotal: Math.round(mem.heapTotal / (1024 * 1024)),
    },
    publicBaseUrl: baseUrl,
    isHttpsPublic: /^https:\/\//i.test(baseUrl),
    recommendedWebhookUrl: webhookEndpointUrl,
    healthEndpointUrl,
    configuredWebhookUrl: cfg.webhookUrl || "",
    hasWebhookSecret: Boolean(cfg.webhookSecretToken),
    pollingEnabled: Boolean(cfg.botCommandsPollingEnabled),
    pollingRunning: botCommandListenerState.running,
    webhookUpdatesReceived: botCommandListenerState.webhookUpdatesReceived,
    lastWebhookAt: botCommandListenerState.lastWebhookAt,
    lastPollAt: botCommandListenerState.lastPollAt,
    lastCommandAt: botCommandListenerState.lastCommandAt,
    handledCount: botCommandListenerState.handledCount,
    lastError: botCommandListenerState.lastError,
  };
}

function getMaskedToken(token: string): string {
  if (!token) return "";
  const parts = token.split(":");
  if (parts.length === 2) {
    return `${parts[0]}:****${parts[1].slice(-4)}`;
  }
  return `****${token.slice(-4)}`;
}

async function telegramBotApiCall(
  token: string,
  method: string,
  payload?: Record<string, any>,
  localApiServerUrl?: string,
  timeoutMs = 7000
): Promise<any> {
  const baseUrl = (localApiServerUrl && localApiServerUrl.trim()) || "https://api.telegram.org";
  const isReadMethod =
    method === "getMe" ||
    method === "getUpdates" ||
    method === "getWebhookInfo" ||
    method === "getMyName" ||
    method === "getMyDescription" ||
    method === "getMyShortDescription" ||
    method === "getMyCommands" ||
    method === "getChat" ||
    method === "getChatMember" ||
    method === "getChatMemberCount";
  recordTelegramApiCall(!isReadMethod);
  const startedAt = Date.now();
  try {
    const res = await fetch(`${baseUrl}/bot${token}/${method}`, {
      method: payload ? "POST" : "GET",
      headers: payload ? { "Content-Type": "application/json" } : undefined,
      body: payload ? JSON.stringify(payload) : undefined,
      signal: AbortSignal.timeout(timeoutMs),
    });
    const latencyMs = Date.now() - startedAt;
    const data = await res.json();
    if (!data?.ok && data?.parameters?.retry_after) {
      telegramFloodWaitUntil = Date.now() + Number(data.parameters.retry_after) * 1000;
    }

    if (!isReadMethod) {
      const targetChat = payload?.chat_id !== undefined ? String(payload.chat_id) : undefined;
      const isBroadcast = method === "sendMessage" || method === "sendPhoto" || method === "sendVideo" || method === "sendAudio" || method === "sendDocument";
      const msgId = data?.result?.message_id;
      const postUrl =
        data?.ok && targetChat && msgId
          ? targetChat.startsWith("@")
            ? `https://t.me/${targetChat.replace("@", "")}/${msgId}`
            : targetChat.startsWith("-100")
            ? `https://t.me/c/${targetChat.replace("-100", "")}/${msgId}`
            : undefined
          : undefined;
      const preview =
        typeof payload?.text === "string"
          ? formatTelegramPreviewText(payload.text, 140)
          : method === "setWebhook"
          ? `Webhook -> ${payload?.url || "cleared"}`
          : method === "setMyCommands"
          ? `Updated ${Array.isArray(payload?.commands) ? payload.commands.length : 0} bot commands`
          : `${method} call`;

      appendTelegramWebhookLog({
        direction: "outbound",
        source: "bot_api",
        eventType: isBroadcast ? "broadcast_message" : "bot_api_call",
        method,
        status: data?.ok ? "delivered" : "failed",
        chatId: targetChat,
        messagePreview: preview,
        latencyMs,
        httpStatus: res.status || (data?.ok ? 200 : Number(data?.error_code || 400)),
        error: data?.ok ? undefined : String(data?.description || `Telegram ${method} failed`),
        postUrl,
      });
    }

    return data;
  } catch (err: any) {
    if (!isReadMethod) {
      const targetChat = payload?.chat_id !== undefined ? String(payload.chat_id) : undefined;
      const isBroadcast = method === "sendMessage" || method === "sendPhoto" || method === "sendVideo" || method === "sendAudio" || method === "sendDocument";
      appendTelegramWebhookLog({
        direction: "outbound",
        source: "bot_api",
        eventType: isBroadcast ? "broadcast_message" : "bot_api_call",
        method,
        status: "failed",
        chatId: targetChat,
        messagePreview:
          typeof payload?.text === "string" ? formatTelegramPreviewText(payload.text, 140) : `${method} call`,
        latencyMs: Date.now() - startedAt,
        httpStatus: 500,
        error: err?.message || "Network or timeout error",
      });
    }
    throw err;
  }
}

// GET /api/bot/overview (Aggregated Bot All Control Dashboard snapshot)
app.get("/api/bot/overview", async (req, res) => {
  const startTime = Date.now();
  const cfg = getSavedTelegramConfig();
  const now = Date.now();

  while (telegramApiLog.length > 0 && telegramApiLog[0] < now - 60000) {
    telegramApiLog.shift();
  }
  while (telegramBroadcastLog.length > 0 && telegramBroadcastLog[0] < now - 60000) {
    telegramBroadcastLog.shift();
  }
  const requestsLastMinute = telegramBroadcastLog.length;
  const requestsLastSecond = telegramApiLog.filter((t) => t > now - 1000).length;
  const floodWaitSeconds = Math.max(0, Math.ceil((telegramFloodWaitUntil - now) / 1000));

  let pingMs = 0;
  let isApiReachable = false;
  let botProfile: any = null;
  let webhookInfo: any = null;
  let errorMsg: string | null = null;

  if (cfg.botToken) {
    try {
      const meData = await telegramBotApiCall(cfg.botToken, "getMe", undefined, cfg.localApiServerUrl, 6000);
      pingMs = Date.now() - startTime;
      if (meData.ok && meData.result) {
        isApiReachable = true;
        botProfile = {
          id: meData.result.id,
          username: meData.result.username,
          firstName: meData.result.first_name,
          canJoinGroups: Boolean(meData.result.can_join_groups),
          canReadAllGroupMessages: Boolean(meData.result.can_read_all_group_messages),
          supportsInlineQueries: Boolean(meData.result.supports_inline_queries),
        };
        if (meData.result.username && meData.result.username !== cfg.botUsername) {
          cfg.botUsername = meData.result.username;
          writeTelegramConfig(cfg);
        }

        // Fetch bot name/description/short_description & webhook in parallel
        const [nameRes, descRes, shortDescRes, whRes] = await Promise.allSettled([
          telegramBotApiCall(cfg.botToken, "getMyName", undefined, cfg.localApiServerUrl, 4500),
          telegramBotApiCall(cfg.botToken, "getMyDescription", undefined, cfg.localApiServerUrl, 4500),
          telegramBotApiCall(cfg.botToken, "getMyShortDescription", undefined, cfg.localApiServerUrl, 4500),
          telegramBotApiCall(cfg.botToken, "getWebhookInfo", undefined, cfg.localApiServerUrl, 4500),
        ]);

        if (nameRes.status === "fulfilled" && nameRes.value?.ok) {
          botProfile.name = nameRes.value.result?.name || botProfile.firstName;
        }
        if (descRes.status === "fulfilled" && descRes.value?.ok) {
          botProfile.description = descRes.value.result?.description || "";
        }
        if (shortDescRes.status === "fulfilled" && shortDescRes.value?.ok) {
          botProfile.shortDescription = shortDescRes.value.result?.short_description || "";
        }
        if (whRes.status === "fulfilled" && whRes.value?.ok) {
          webhookInfo = whRes.value.result;
        }
      } else {
        errorMsg = meData.description || "Bot authentication failed";
      }
    } catch (err: any) {
      pingMs = Date.now() - startTime;
      errorMsg = err.message || "Gateway unreachable";
    }
  }

  const channels = (cfg.channels && Array.isArray(cfg.channels) && cfg.channels.length > 0)
    ? cfg.channels
    : [{ chatId: "@FluxLoad", channelTitle: "FluxLoad (Official)", enabled: true }];

  const queue = Array.from(activeTasks.values())
    .map((t) => ({
      id: t.id,
      title: t.title || t.filename || t.url,
      url: t.url,
      filename: t.filename || "",
      status: t.status,
      progress: t.progress || 0,
      speed: t.speed || "0 KB/s",
      downloadedSize: t.downloadedSize || "0 MB",
      totalSize: t.totalSize || "Unknown",
      eta: t.eta || "--:--",
      error: t.error || null,
      telegramStatus: t.telegramStatus || null,
      telegramProgress: (t as any).telegramProgress || 0,
      telegramSpeed: (t as any).telegramSpeed || "",
      telegramPostUrl: t.telegramPostUrl || null,
      telegramUploading: Boolean(t.telegramUploading),
      telegramUploadDone: Boolean(t.telegramUploadDone),
      telegramError: t.telegramError || null,
    }))
    .reverse()
    .slice(0, 60);

  const watchers = getDomainWatchers().map((w) => ({
    id: w.id,
    name: w.name,
    domainUrl: w.domainUrl,
    status: w.status,
    intervalMinutes: w.intervalMinutes,
    autoDownload: w.autoDownload,
    autoPostTelegram: w.autoPostTelegram,
    quality: normalizeAutoDomainQuality(w.quality, w.autoPostTelegram !== false ? "360p" : "best"),
    oneVideoOneUpload: w.oneVideoOneUpload !== false,
    totalDiscovered: w.totalDiscovered || 0,
    totalDownloaded: w.totalDownloaded || 0,
    totalPosted: w.totalPosted || 0,
    lastScanAt: w.lastScanAt || null,
    nextScanAt: w.nextScanAt || null,
  }));

  const fullHistory = getTelegramHistory();
  const history = fullHistory.slice(0, 50);
  const analytics = computeTelegramDeliveryAnalytics(fullHistory, channels, 14);

  const retryQueue = getTelegramRetryQueue();
  const retrySummary = summarizeRetryQueue(retryQueue);
  const authBlocked = !cfg.botToken || isTokenExpiredError(errorMsg);

  safeJson(res, 200, {
    success: true,
    configured: Boolean(cfg.botToken),
    healthy: isApiReachable && floodWaitSeconds === 0,
    pingMs: Math.max(1, pingMs),
    gatewayUrl: (cfg.localApiServerUrl && cfg.localApiServerUrl.trim()) || "https://api.telegram.org",
    authIssue: authBlocked
      ? {
          isAuthBlocked: true,
          errorMessage: errorMsg || "No @BotFather token configured.",
          guidanceSteps: getTokenReconnectGuidance(botProfile?.username || cfg.botUsername),
        }
      : {
          isAuthBlocked: false,
          errorMessage: null,
          guidanceSteps: [],
        },
    retryQueue,
    retrySummary,
    config: {
      botTokenMasked: getMaskedToken(cfg.botToken),
      botUsername: botProfile?.username || cfg.botUsername || "black_world722_bot",
      chatId: cfg.chatId || "@FluxLoad",
      channelTitle: cfg.channelTitle || "FluxLoad",
      botPaused: Boolean(cfg.botPaused),
      autoSend: cfg.autoSend !== false,
      botCommandsPollingEnabled: Boolean(cfg.botCommandsPollingEnabled),
      webhookUrl: webhookInfo?.url || cfg.webhookUrl || "",
      removeSizeLimit: cfg.removeSizeLimit !== false,
      maxUploadGb: cfg.maxUploadGb || 10,
      uploadDeliveryMode: cfg.uploadDeliveryMode || "smart_10gb",
      localApiServerUrl: cfg.localApiServerUrl || "",
      autoUploadQuality: normalizeAutoDomainQuality(cfg.autoUploadQuality, "360p"),
      channelDistributionMode: normalizeChannelDistributionMode(cfg.channelDistributionMode, "one_per_channel"),
      nextTargetChannel: pickNextRoundRobinChannel(getTargetChannelList(cfg), cfg.lastChannelRoundRobinIndex)?.targetChat || "@FluxLoad",
    },
    botProfile: botProfile || { username: cfg.botUsername || "black_world722_bot", firstName: "FluxLoad Bot" },
    webhookInfo,
    channels,
    queue,
    telegramQueueLength: telegramQueue.length,
    watchers,
    history,
    analytics,
    rateLimit: {
      status: floodWaitSeconds > 0 ? "throttled" : requestsLastMinute > 15 ? "warning" : "optimal",
      globalLimitPerSec: 30,
      channelLimitPerMin: 20,
      requestsLastMinute,
      requestsLastSecond,
      remainingBurst: Math.max(0, 30 - requestsLastSecond),
      floodWaitSeconds,
      safeHeadroomPercent: Math.max(0, Math.min(100, Math.round(((20 - Math.min(20, requestsLastMinute)) / 20) * 100))),
    },
    commandListener: {
      enabled: Boolean(cfg.botCommandsPollingEnabled),
      running: botCommandListenerState.running,
      lastPollAt: botCommandListenerState.lastPollAt,
      lastCommandAt: botCommandListenerState.lastCommandAt,
      handledCount: botCommandListenerState.handledCount,
      lastError: botCommandListenerState.lastError,
    },
    webhookLogsSummary: computeWebhookLogMetrics(getTelegramWebhookLogs()),
    error: errorMsg,
    serverTime: new Date().toISOString(),
  });
});

function formatBytesCompact(bytes: number): string {
  if (!bytes || bytes <= 0) return "0 MB";
  const gb = bytes / (1024 * 1024 * 1024);
  if (gb >= 1) return `${gb.toFixed(2)} GB`;
  const mb = bytes / (1024 * 1024);
  if (mb >= 0.1) return `${mb.toFixed(1)} MB`;
  return `${Math.round(bytes / 1024)} KB`;
}

function classifyFailureReason(rawError?: string): string {
  if (!rawError) return "Unknown delivery error";
  const lower = rawError.toLowerCase();
  if (lower.includes("admin") || lower.includes("forbidden") || lower.includes("permission") || lower.includes("not a member")) {
    return "Missing channel admin / post permission";
  }
  if (lower.includes("unauthorized") || lower.includes("token")) {
    return "Unauthorized or invalid bot token";
  }
  if (lower.includes("429") || lower.includes("too many requests") || lower.includes("retry_after")) {
    return "Telegram rate limit (429 flood wait)";
  }
  if (lower.includes("chat not found") || lower.includes("not found")) {
    return "Channel not found or inaccessible";
  }
  if (lower.includes("too big") || lower.includes("file_too_large") || lower.includes("entity too large")) {
    return "File size exceeds endpoint limit";
  }
  if (lower.includes("timeout") || lower.includes("network") || lower.includes("fetch") || lower.includes("econn")) {
    return "Network / gateway timeout";
  }
  return rawError.slice(0, 72);
}

function computeTelegramDeliveryAnalytics(
  allHistory: TelegramHistoryEntry[],
  configuredChannels: TelegramChannelEntry[],
  rangeDays: number | null = 14
) {
  const now = Date.now();
  const cutoffMs = rangeDays && rangeDays > 0 ? now - rangeDays * 24 * 60 * 60 * 1000 : 0;
  const scoped = cutoffMs > 0
    ? allHistory.filter((item) => {
        const ts = new Date(item.uploadedAt).getTime();
        return !isNaN(ts) && ts >= cutoffMs;
      })
    : allHistory;

  let successfulPosts = 0;
  let failedPosts = 0;
  let totalBytesDelivered = 0;
  let durationSum = 0;
  let durationCount = 0;
  let speedSum = 0;
  let speedCount = 0;

  const channelMap = new Map<
    string,
    {
      chatId: string;
      channelTitle: string;
      enabled: boolean;
      successfulPosts: number;
      failedPosts: number;
      totalBytesDelivered: number;
      lastPostAt: string | null;
      lastStatus: "completed" | "failed" | "none";
      lastError: string | null;
    }
  >();

  for (const ch of configuredChannels) {
    const key = sanitizeTelegramChatId(ch.chatId).toLowerCase();
    channelMap.set(key, {
      chatId: ch.chatId,
      channelTitle: ch.channelTitle || ch.chatId,
      enabled: ch.enabled !== false,
      successfulPosts: 0,
      failedPosts: 0,
      totalBytesDelivered: 0,
      lastPostAt: null,
      lastStatus: "none",
      lastError: null,
    });
  }

  const failureMap = new Map<string, number>();

  for (const item of scoped) {
    const isSuccess = item.status === "completed";
    if (isSuccess) {
      successfulPosts++;
      totalBytesDelivered += Number(item.fileSizeBytes) || 0;
    } else {
      failedPosts++;
      const reason = classifyFailureReason(item.error);
      failureMap.set(reason, (failureMap.get(reason) || 0) + 1);
    }

    if (typeof item.durationSeconds === "number" && item.durationSeconds >= 0) {
      durationSum += item.durationSeconds;
      durationCount++;
    }
    if (typeof item.speed === "string") {
      const m = item.speed.match(/([\d.]+)\s*MB\/s/i);
      if (m) {
        speedSum += parseFloat(m[1]);
        speedCount++;
      }
    }

    const cleanTarget = sanitizeTelegramChatId(item.targetChat || "@FluxLoad");
    const key = cleanTarget.toLowerCase();
    let rec = channelMap.get(key);
    if (!rec) {
      rec = {
        chatId: cleanTarget,
        channelTitle: item.channelTitle || cleanTarget,
        enabled: true,
        successfulPosts: 0,
        failedPosts: 0,
        totalBytesDelivered: 0,
        lastPostAt: null,
        lastStatus: "none",
        lastError: null,
      };
      channelMap.set(key, rec);
    }

    if (isSuccess) {
      rec.successfulPosts++;
      rec.totalBytesDelivered += Number(item.fileSizeBytes) || 0;
    } else {
      rec.failedPosts++;
    }

    if (!rec.lastPostAt || new Date(item.uploadedAt).getTime() > new Date(rec.lastPostAt).getTime()) {
      rec.lastPostAt = item.uploadedAt;
      rec.lastStatus = item.status;
      rec.lastError = item.status === "failed" ? (item.error || "Delivery failed") : null;
    }
  }

  const totalAttempts = successfulPosts + failedPosts;
  const successRatePercent = totalAttempts > 0 ? Math.round((successfulPosts / totalAttempts) * 100) : 0;

  const byChannel = Array.from(channelMap.values())
    .map((c) => {
      const chTotal = c.successfulPosts + c.failedPosts;
      return {
        ...c,
        totalAttempts: chTotal,
        successRatePercent: chTotal > 0 ? Math.round((c.successfulPosts / chTotal) * 100) : 0,
        formattedData: formatBytesCompact(c.totalBytesDelivered),
      };
    })
    .sort((a, b) => b.totalAttempts - a.totalAttempts);

  // Build daily time-series (for 14 days by default, or rangeDays capped at 30)
  const chartDays = rangeDays && rangeDays > 0 ? Math.min(30, rangeDays) : 14;
  const dayBuckets = new Map<string, { date: string; label: string; completed: number; failed: number; totalBytes: number }>();
  for (let i = chartDays - 1; i >= 0; i--) {
    const d = new Date(now - i * 24 * 60 * 60 * 1000);
    const iso = d.toISOString().slice(0, 10);
    const label = d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
    dayBuckets.set(iso, { date: iso, label, completed: 0, failed: 0, totalBytes: 0 });
  }
  for (const item of scoped) {
    const iso = String(item.uploadedAt || "").slice(0, 10);
    const bucket = dayBuckets.get(iso);
    if (bucket) {
      if (item.status === "completed") {
        bucket.completed++;
        bucket.totalBytes += Number(item.fileSizeBytes) || 0;
      } else {
        bucket.failed++;
      }
    }
  }

  const failureBreakdown = Array.from(failureMap.entries())
    .map(([reason, count]) => ({ reason, count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 8);

  const recentDeliveries = scoped.slice(0, 100).map((item) => {
    const task = item.taskId ? activeTasks.get(item.taskId) : undefined;
    const diskPath = task?.filepath || task?.filePath;
    const canRetryTask = Boolean(item.status === "failed" && task && diskPath && fs.existsSync(diskPath));
    return {
      ...item,
      canRetryTask,
    };
  });

  const trend = buildTelegramTrendSeries(
    Array.from(dayBuckets.values()),
    getTelegramSubscriberHistory()
  );

  return {
    rangeDays: rangeDays || 0,
    summary: {
      totalAttempts,
      successfulPosts,
      failedPosts,
      successRatePercent,
      totalBytesDelivered,
      formattedTotalData: formatBytesCompact(totalBytesDelivered),
      avgDurationSeconds: durationCount > 0 ? Math.round(durationSum / durationCount) : 0,
      avgSpeedMbps: speedCount > 0 ? Number((speedSum / speedCount).toFixed(1)) : 0,
    },
    subscriberStats: trend.subscriberStats,
    byChannel,
    dailySeries: trend.series,
    failureBreakdown,
    recentDeliveries,
  };
}

// GET /api/bot/analytics (Channel delivery analytics & success/failure breakdown)
app.get("/api/bot/analytics", (req, res) => {
  const cfg = getSavedTelegramConfig();
  const channels = (cfg.channels && Array.isArray(cfg.channels) && cfg.channels.length > 0)
    ? cfg.channels
    : [{ chatId: "@FluxLoad", channelTitle: "FluxLoad (Official)", enabled: true }];
  const daysParam = String(req.query.days || "14");
  const rangeDays = daysParam === "all" ? null : Math.max(1, Math.min(90, parseInt(daysParam, 10) || 14));
  const analytics = computeTelegramDeliveryAnalytics(getTelegramHistory(), channels, rangeDays);
  safeJson(res, 200, { success: true, analytics });
});

// POST /api/bot/analytics/sync-subscribers (Query real Telegram getChatMemberCount and store daily snapshot)
app.post("/api/bot/analytics/sync-subscribers", async (req, res) => {
  const cfg = getSavedTelegramConfig();
  const channels = (cfg.channels && Array.isArray(cfg.channels) && cfg.channels.length > 0)
    ? cfg.channels
    : [{ chatId: "@FluxLoad", channelTitle: "FluxLoad (Official)", enabled: true }];
  const activeChannels = channels.filter((c) => c.enabled !== false);
  const targets = activeChannels.length > 0 ? activeChannels : channels;
  const daysParam = String(req.body?.days || "14");
  const rangeDays = daysParam === "all" ? null : Math.max(1, Math.min(90, parseInt(daysParam, 10) || 14));

  const byChannel: Record<string, number> = {};
  let syncedChannels = 0;
  let lastError: string | undefined;

  for (const ch of targets) {
    const token = ch.botToken || cfg.botToken;
    if (!token) {
      lastError = "Bot token not configured.";
      continue;
    }
    try {
      const countData = await telegramBotApiCall(
        token,
        "getChatMemberCount",
        { chat_id: ch.chatId },
        cfg.localApiServerUrl,
        5000
      );
      if (countData?.ok && typeof countData.result === "number") {
        byChannel[ch.chatId] = Number(countData.result);
        syncedChannels++;
      } else {
        lastError = countData?.description || lastError || "Failed to fetch channel subscriber count";
      }
    } catch (err: any) {
      lastError = err?.message || lastError || "Network error querying Telegram";
    }
  }

  const snapshot = upsertDailySubscriberSnapshot(byChannel);
  const analytics = computeTelegramDeliveryAnalytics(getTelegramHistory(), channels, rangeDays);

  return safeJson(res, 200, {
    success: syncedChannels > 0,
    syncedChannels,
    totalChannels: targets.length,
    snapshot,
    error: syncedChannels > 0 ? undefined : (lastError || "Could not retrieve subscriber count from Telegram."),
    analytics,
  });
});

// GET /api/bot/server-files (List completed media files in server cache ready to post via bot)
app.get("/api/bot/server-files", (req, res) => {
  try {
    if (!fs.existsSync(TEMP_DIR)) {
      return safeJson(res, 200, { success: true, files: [] });
    }
    const allowedExts = new Set([".mp4", ".mkv", ".webm", ".mov", ".mp3", ".m4a", ".wav", ".flac", ".ogg"]);
    const entries = fs.readdirSync(TEMP_DIR)
      .filter((name) => {
        if (name.startsWith("tg_split_") || name.startsWith("wm_sticker_") || name.includes(".part") || name.endsWith(".ytdl")) return false;
        const ext = path.extname(name).toLowerCase();
        return allowedExts.has(ext);
      })
      .map((name) => {
        const full = path.join(TEMP_DIR, name);
        const st = fs.statSync(full);
        const ext = path.extname(name).toLowerCase();
        const mediaType = [".mp3", ".m4a", ".wav", ".flac", ".ogg"].includes(ext) ? "audio" : "video";
        return {
          filename: name,
          sizeBytes: st.size,
          formattedSize: formatBytesCompact(st.size),
          modifiedAt: st.mtime.toISOString(),
          mediaType,
          streamUrl: `/api/media/server-preview?filename=${encodeURIComponent(name)}`,
        };
      })
      .filter((f) => f.sizeBytes > 1024)
      .sort((a, b) => new Date(b.modifiedAt).getTime() - new Date(a.modifiedAt).getTime())
      .slice(0, 50);

    return safeJson(res, 200, { success: true, files: entries });
  } catch (err: any) {
    return safeJson(res, 500, { error: err.message });
  }
});

// POST /api/bot/post-url (Download video from URL and immediately post to selected Telegram channels via bot)
app.post("/api/bot/post-url", (req, res) => {
  const cfg = getSavedTelegramConfig();
  if (!cfg.botToken) {
    return safeJson(res, 400, { error: "Telegram bot token must be configured first." });
  }

  const defaultBotQual = normalizeAutoDomainQuality(cfg.autoUploadQuality, "360p");
  const { url, quality = defaultBotQual, format = "mp4", caption, targetChats } = req.body || {};
  if (!url || typeof url !== "string" || !/^https?:\/\//i.test(url.trim())) {
    return safeJson(res, 400, { error: "Please enter a valid http:// or https:// video URL." });
  }

  const cleanUrl = url.trim();
  const isAudio = String(format).toLowerCase() === "mp3" || String(format).toLowerCase() === "m4a";
  const taskId = `botpost_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  const targets = Array.isArray(targetChats) && targetChats.length > 0 ? targetChats : undefined;

  const task = executeDownloadTask(
    taskId,
    cleanUrl,
    isAudio ? "audio" : "video",
    normalizeAutoDomainQuality(quality, defaultBotQual),
    format || "mp4",
    caption ? String(caption).trim().slice(0, 140) : undefined,
    true
  );

  (task as any).forceTelegramBroadcast = true;
  if (caption && String(caption).trim()) {
    (task as any).customTelegramCaption = String(caption).trim();
  }
  if (targets) {
    (task as any).customTelegramTargets = targets;
  }

  return safeJson(res, 200, {
    success: true,
    taskId,
    message: "Bot download & channel auto-post started.",
  });
});

// POST /api/bot/post-server-file (Post an existing server media file directly to selected Telegram channels)
app.post("/api/bot/post-server-file", async (req, res) => {
  const cfg = getSavedTelegramConfig();
  if (!cfg.botToken) {
    return safeJson(res, 400, { error: "Telegram bot token must be configured first." });
  }

  const { filename, caption, targetChats } = req.body || {};
  if (!filename || typeof filename !== "string") {
    return safeJson(res, 400, { error: "Filename is required." });
  }

  const safeName = path.basename(filename);
  const fullPath = path.join(TEMP_DIR, safeName);
  if (!fs.existsSync(fullPath)) {
    return safeJson(res, 404, { error: `File "${safeName}" was not found on server disk.` });
  }

  const targets = Array.isArray(targetChats) && targetChats.length > 0 ? targetChats : undefined;
  const result = await broadcastMediaFileToTelegramChannels({
    filePath: fullPath,
    caption: (caption && String(caption).trim()) || safeName,
    targetChats: targets,
  });

  return safeJson(res, result.success ? 200 : 400, result);
});

// POST /api/bot/post-file (Upload any local video, audio, photo, or document and post via bot to channels)
app.post("/api/bot/post-file", upload.single("file"), async (req, res) => {
  const cfg = getSavedTelegramConfig();
  const uploadedFile = (req as any).file as Express.Multer.File | undefined;

  if (!uploadedFile) {
    return safeJson(res, 400, { error: "Please select a file to upload and post." });
  }

  const cleanupFile = (p: string) => {
    try {
      if (p && fs.existsSync(p)) fs.unlinkSync(p);
    } catch {}
  };

  if (!cfg.botToken) {
    cleanupFile(uploadedFile.path);
    return safeJson(res, 400, { error: "Telegram bot token must be configured first." });
  }

  const origExt = path.extname(uploadedFile.originalname || "").toLowerCase() || ".bin";
  const finalUploadPath = `${uploadedFile.path}${origExt}`;
  try {
    fs.renameSync(uploadedFile.path, finalUploadPath);
  } catch {
    // fallback to original multer path
  }
  const activePath = fs.existsSync(finalUploadPath) ? finalUploadPath : uploadedFile.path;

  try {
    const captionRaw = typeof req.body?.caption === "string" ? req.body.caption.trim() : "";
    const caption = captionRaw || uploadedFile.originalname || "Uploaded via FluxLoad Bot";
    const postAs = String(req.body?.postAs || "auto").toLowerCase();

    let parsedTargets: string[] | undefined;
    if (req.body?.targetChats) {
      try {
        const maybeArr = JSON.parse(String(req.body.targetChats));
        if (Array.isArray(maybeArr) && maybeArr.length > 0) parsedTargets = maybeArr;
      } catch {
        const split = String(req.body.targetChats).split(/[,;\s]+/).map((s) => s.trim()).filter(Boolean);
        if (split.length > 0) parsedTargets = split;
      }
    }

    const isVideoExt = [".mp4", ".mkv", ".webm", ".mov", ".avi", ".m4v"].includes(origExt);
    const isAudioExt = [".mp3", ".m4a", ".wav", ".flac", ".ogg", ".opus"].includes(origExt);
    const isPhotoExt = [".jpg", ".jpeg", ".png", ".webp"].includes(origExt);

    const effectiveType =
      postAs !== "auto"
        ? postAs
        : isVideoExt
        ? "video"
        : isAudioExt
        ? "audio"
        : isPhotoExt
        ? "photo"
        : "document";

    if (effectiveType === "video" || effectiveType === "audio") {
      const result = await broadcastMediaFileToTelegramChannels({
        filePath: activePath,
        caption,
        targetChats: parsedTargets,
      });
      cleanupFile(activePath);
      return safeJson(res, result.success ? 200 : 400, result);
    }

    // Photo or Document multi-channel post
    const targets = parsedTargets
      ? getTargetChannelList(cfg, parsedTargets, true)
      : getTargetChannelList(cfg);
    const targetBaseUrl = (cfg.localApiServerUrl && cfg.localApiServerUrl.trim()) || "https://api.telegram.org";
    const stats = fs.statSync(activePath);
    const formattedSize = formatBytesCompact(stats.size);
    const fileBuf = fs.readFileSync(activePath);
    const method = effectiveType === "photo" ? "sendPhoto" : "sendDocument";
    const fieldName = effectiveType === "photo" ? "photo" : "document";

    const results: Array<{
      targetChat: string;
      channelTitle: string;
      success: boolean;
      channelPostUrl?: string;
      error?: string;
    }> = [];

    for (const chatId of targets) {
      const chEntry = cfg.channels?.find((c) => c.chatId.toLowerCase() === chatId.toLowerCase());
      const token = (chEntry?.botToken && chEntry.botToken.trim()) || cfg.botToken;
      const channelTitle = chEntry?.channelTitle || chatId;
      const startMs = Date.now();
      try {
        recordTelegramApiCall();
        const form = new FormData();
        form.append("chat_id", chatId);
        form.append(fieldName, new Blob([fileBuf]), uploadedFile.originalname || `upload${origExt}`);
        form.append("caption", caption.slice(0, 1000));
        form.append("parse_mode", "HTML");

        const sendRes = await fetch(`${targetBaseUrl}/bot${token}/${method}`, {
          method: "POST",
          body: form,
        });
        const sendData: any = await sendRes.json();
        if (sendData.ok) {
          const msgId = sendData.result?.message_id;
          const postUrl = chatId.startsWith("@") && msgId
            ? `https://t.me/${chatId.replace("@", "")}/${msgId}`
            : msgId
            ? `https://t.me/c/${chatId.replace("-100", "")}/${msgId}`
            : undefined;
          results.push({ targetChat: chatId, channelTitle, success: true, channelPostUrl: postUrl });
          appendTelegramHistory({
            id: `tgh_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
            title: caption,
            filename: uploadedFile.originalname,
            formattedSize,
            fileSizeBytes: stats.size,
            channelTitle,
            targetChat: chatId,
            channelPostUrl: postUrl,
            uploadedAt: new Date().toISOString(),
            durationSeconds: Math.round((Date.now() - startMs) / 1000),
            status: "completed",
          });
          appendTelegramWebhookLog({
            direction: "outbound",
            source: "bot_api",
            eventType: "media_upload",
            method,
            status: "delivered",
            chatId,
            messagePreview: `${uploadedFile.originalname} (${formattedSize})`,
            latencyMs: Date.now() - startMs,
            httpStatus: 200,
            postUrl,
          });
        } else {
          const errDesc = sendData.description || `Telegram ${method} failed`;
          results.push({ targetChat: chatId, channelTitle, success: false, error: errDesc });
          appendTelegramHistory({
            id: `tgh_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
            title: caption,
            filename: uploadedFile.originalname,
            formattedSize,
            fileSizeBytes: stats.size,
            channelTitle,
            targetChat: chatId,
            uploadedAt: new Date().toISOString(),
            durationSeconds: Math.round((Date.now() - startMs) / 1000),
            status: "failed",
            error: errDesc,
          });
          appendTelegramWebhookLog({
            direction: "outbound",
            source: "bot_api",
            eventType: "media_upload",
            method,
            status: "failed",
            chatId,
            messagePreview: `${uploadedFile.originalname} (${formattedSize})`,
            latencyMs: Date.now() - startMs,
            httpStatus: Number(sendData?.error_code || 400),
            error: errDesc,
          });
        }
      } catch (err: any) {
        results.push({ targetChat: chatId, channelTitle, success: false, error: err.message });
        appendTelegramWebhookLog({
          direction: "outbound",
          source: "bot_api",
          eventType: "media_upload",
          method,
          status: "failed",
          chatId,
          messagePreview: `${uploadedFile.originalname} (${formattedSize})`,
          latencyMs: Date.now() - startMs,
          httpStatus: 500,
          error: err.message,
        });
      }
    }

    cleanupFile(activePath);
    const successCount = results.filter((r) => r.success).length;
    return safeJson(res, successCount > 0 ? 200 : 400, {
      success: successCount > 0,
      totalTargets: targets.length,
      successCount,
      failedCount: targets.length - successCount,
      results,
      channelPostUrl: results.find((r) => r.channelPostUrl)?.channelPostUrl || "",
      message: successCount > 0
        ? `Posted to ${successCount}/${targets.length} channel(s).`
        : `Post failed: ${results[0]?.error || "Unknown error"}`,
    });
  } catch (err: any) {
    cleanupFile(activePath);
    return safeJson(res, 500, { error: err.message || "Failed to post file." });
  }
});

// POST /api/bot/master-switch (Toggle Master Bot Pause, Auto-Post, Command Polling, Delivery Mode)
app.post("/api/bot/master-switch", async (req, res) => {
  const cfg = getSavedTelegramConfig();
  if (!cfg.botToken) {
    return safeJson(res, 400, { error: "Telegram bot token is not configured yet." });
  }

  const {
    botPaused,
    autoSend,
    botCommandsPollingEnabled,
    removeSizeLimit,
    maxUploadGb,
    uploadDeliveryMode,
    localApiServerUrl,
    autoUploadQuality,
    channelDistributionMode,
  } = req.body || {};

  if (botPaused !== undefined) cfg.botPaused = Boolean(botPaused);
  if (autoSend !== undefined) cfg.autoSend = Boolean(autoSend);
  if (removeSizeLimit !== undefined) cfg.removeSizeLimit = Boolean(removeSizeLimit);
  if (maxUploadGb !== undefined) cfg.maxUploadGb = Math.max(1, Math.min(10, Number(maxUploadGb) || 10));
  if (uploadDeliveryMode !== undefined && ["smart_10gb", "direct_50mb", "local_2gb"].includes(uploadDeliveryMode)) {
    cfg.uploadDeliveryMode = uploadDeliveryMode;
  }
  if (localApiServerUrl !== undefined) cfg.localApiServerUrl = String(localApiServerUrl).trim();
  if (autoUploadQuality !== undefined) {
    cfg.autoUploadQuality = normalizeAutoDomainQuality(autoUploadQuality, "360p");
  }
  if (channelDistributionMode !== undefined) {
    cfg.channelDistributionMode = normalizeChannelDistributionMode(channelDistributionMode, "one_per_channel");
  }

  if (botCommandsPollingEnabled !== undefined) {
    const enablePoll = Boolean(botCommandsPollingEnabled);
    if (enablePoll) {
      try {
        const meCheck = await telegramBotApiCall(cfg.botToken, "getMe", undefined, cfg.localApiServerUrl, 4500);
        if (!meCheck?.ok) {
          return safeJson(res, 400, {
            error: `Cannot start bot command listener: ${meCheck?.description || "Unauthorized bot token"}. Update a valid @BotFather token first.`,
          });
        }
      } catch (err: any) {
        return safeJson(res, 400, { error: `Telegram gateway check failed: ${err.message}` });
      }
      botCommandListenerState.lastError = null;
      // Clear any active webhook if enabling getUpdates polling so Telegram doesn't return 409 Conflict
      try {
        const wh = await telegramBotApiCall(cfg.botToken, "getWebhookInfo", undefined, cfg.localApiServerUrl, 4500);
        if (wh?.ok && wh.result?.url) {
          await telegramBotApiCall(cfg.botToken, "deleteWebhook", { drop_pending_updates: false }, cfg.localApiServerUrl, 4500);
          cfg.webhookUrl = "";
        }
      } catch {}
    } else {
      botCommandListenerState.running = false;
    }
    cfg.botCommandsPollingEnabled = enablePoll;
  }

  writeTelegramConfig(cfg);
  const nextTargetChannel = pickNextRoundRobinChannel(
    getTargetChannelList(cfg),
    cfg.lastChannelRoundRobinIndex
  )?.targetChat || "@FluxLoad";
  return safeJson(res, 200, {
    success: true,
    botPaused: Boolean(cfg.botPaused),
    autoSend: Boolean(cfg.autoSend),
    botCommandsPollingEnabled: Boolean(cfg.botCommandsPollingEnabled),
    removeSizeLimit: Boolean(cfg.removeSizeLimit),
    maxUploadGb: cfg.maxUploadGb || 10,
    uploadDeliveryMode: cfg.uploadDeliveryMode || "smart_10gb",
    localApiServerUrl: cfg.localApiServerUrl || "",
    autoUploadQuality: normalizeAutoDomainQuality(cfg.autoUploadQuality, "360p"),
    channelDistributionMode: normalizeChannelDistributionMode(cfg.channelDistributionMode, "one_per_channel"),
    nextTargetChannel,
    message: cfg.botPaused
      ? "Master Bot Paused — স্বয়ংক্রিয় টেলিগ্রাম আপলোড এবং অটো-ডোমেইন ডাউনলোড সাময়িকভাবে বন্ধ।"
      : "Bot settings updated & active.",
  });
});

// POST /api/bot/broadcast-message (Send custom HTML/plain announcement + optional inline button to selected channels)
app.post("/api/bot/broadcast-message", async (req, res) => {
  const cfg = getSavedTelegramConfig();
  if (!cfg.botToken) {
    return safeJson(res, 400, { error: "Telegram Bot Token must be configured before broadcasting." });
  }

  const {
    text,
    parseMode = "HTML",
    disableWebPagePreview = false,
    disableNotification = false,
    targetChats,
    buttonText,
    buttonUrl,
  } = req.body || {};

  if (!text || typeof text !== "string" || !text.trim()) {
    return safeJson(res, 400, { error: "Broadcast message text cannot be empty." });
  }

  const targets = Array.isArray(targetChats) && targetChats.length > 0
    ? getTargetChannelList(cfg, targetChats, true)
    : getTargetChannelList(cfg);

  const replyMarkup = buttonText && buttonUrl && String(buttonText).trim() && /^https?:\/\//i.test(String(buttonUrl).trim())
    ? {
        inline_keyboard: [[{ text: String(buttonText).trim(), url: String(buttonUrl).trim() }]],
      }
    : undefined;

  const results: Array<{
    targetChat: string;
    channelTitle: string;
    success: boolean;
    messageId?: number;
    channelPostUrl?: string;
    error?: string;
  }> = [];

  for (const chatId of targets) {
    const entry = cfg.channels?.find((c) => c.chatId.toLowerCase() === chatId.toLowerCase());
    const token = entry?.botToken || cfg.botToken;
    const channelTitle = entry?.channelTitle || chatId;

    try {
      const payload: Record<string, any> = {
        chat_id: chatId,
        text: text.trim(),
        disable_web_page_preview: Boolean(disableWebPagePreview),
        disable_notification: Boolean(disableNotification),
      };
      if (parseMode === "HTML" || parseMode === "MarkdownV2" || parseMode === "Markdown") {
        payload.parse_mode = parseMode;
      }
      if (replyMarkup) {
        payload.reply_markup = replyMarkup;
      }

      const data = await telegramBotApiCall(token, "sendMessage", payload, cfg.localApiServerUrl, 8000);
      if (data.ok) {
        const messageId = data.result?.message_id;
        const channelPostUrl = chatId.startsWith("@")
          ? `https://t.me/${chatId.replace("@", "")}/${messageId}`
          : chatId.startsWith("-100")
          ? `https://t.me/c/${chatId.replace("-100", "")}/${messageId}`
          : undefined;
        results.push({ targetChat: chatId, channelTitle, success: true, messageId, channelPostUrl });
      } else {
        results.push({ targetChat: chatId, channelTitle, success: false, error: data.description || "Send failed" });
      }
    } catch (err: any) {
      results.push({ targetChat: chatId, channelTitle, success: false, error: err.message });
    }
  }

  const successCount = results.filter((r) => r.success).length;
  return safeJson(res, successCount > 0 ? 200 : 400, {
    success: successCount > 0,
    successCount,
    totalTargets: targets.length,
    results,
    message: successCount > 0
      ? `Broadcast delivered to ${successCount}/${targets.length} channel(s).`
      : `Broadcast failed: ${results[0]?.error || "Unknown error"}`,
  });
});

// GET /api/bot/commands (Fetch live slash commands registered with Telegram)
app.get("/api/bot/commands", async (req, res) => {
  const cfg = getSavedTelegramConfig();
  const fallbackCommands = Array.isArray(cfg.customCommands) ? cfg.customCommands : [];
  if (!cfg.botToken) {
    return safeJson(res, 200, {
      success: true,
      syncedFromTelegram: false,
      telegramError: "Bot token not configured.",
      commands: fallbackCommands,
    });
  }
  try {
    const data = await telegramBotApiCall(cfg.botToken, "getMyCommands", undefined, cfg.localApiServerUrl, 6000);
    if (!data.ok) {
      return safeJson(res, 200, {
        success: true,
        syncedFromTelegram: false,
        telegramError: data.description || "Failed to fetch commands",
        commands: fallbackCommands,
      });
    }
    return safeJson(res, 200, { success: true, syncedFromTelegram: true, commands: data.result || [] });
  } catch (err: any) {
    return safeJson(res, 200, {
      success: true,
      syncedFromTelegram: false,
      telegramError: err?.message || "Failed to reach Telegram API",
      commands: fallbackCommands,
    });
  }
});

// POST /api/bot/commands (Update Telegram slash commands via setMyCommands)
app.post("/api/bot/commands", async (req, res) => {
  const cfg = getSavedTelegramConfig();
  if (!cfg.botToken) {
    return safeJson(res, 400, { error: "Bot token not configured." });
  }
  const rawList = Array.isArray(req.body?.commands) ? req.body.commands : [];
  const cleanCommands = rawList
    .map((c: any) => ({
      command: String(c?.command || "").trim().toLowerCase().replace(/^\/+/, "").replace(/[^a-z0-9_]/g, "").slice(0, 32),
      description: String(c?.description || "").trim().slice(0, 256),
    }))
    .filter((c: any) => c.command.length >= 1 && c.description.length >= 3)
    .slice(0, 50);

  try {
    const data = await telegramBotApiCall(cfg.botToken, "setMyCommands", { commands: cleanCommands }, cfg.localApiServerUrl, 7000);
    if (!data.ok) {
      return safeJson(res, 400, { error: data.description || "Telegram rejected setMyCommands" });
    }
    cfg.customCommands = cleanCommands;
    writeTelegramConfig(cfg);
    return safeJson(res, 200, {
      success: true,
      commands: cleanCommands,
      message: `${cleanCommands.length}টি বট কমান্ড সফলভাবে Telegram-এ সেভ হয়েছে!`,
    });
  } catch (err: any) {
    return safeJson(res, 500, { error: err.message });
  }
});

// GET /api/bot/webhook (Inspect active Telegram webhook configuration)
app.get("/api/bot/webhook", async (req, res) => {
  const cfg = getSavedTelegramConfig();
  if (!cfg.botToken) {
    return safeJson(res, 400, { error: "Bot token not configured." });
  }
  try {
    const data = await telegramBotApiCall(cfg.botToken, "getWebhookInfo", undefined, cfg.localApiServerUrl, 6000);
    if (!data.ok) {
      return safeJson(res, 400, { error: data.description || "Failed to inspect webhook" });
    }
    return safeJson(res, 200, { success: true, webhookInfo: data.result });
  } catch (err: any) {
    return safeJson(res, 500, { error: err.message });
  }
});

// POST /api/bot/webhook (Set or Delete Telegram webhook)
app.post("/api/bot/webhook", async (req, res) => {
  const cfg = getSavedTelegramConfig();
  if (!cfg.botToken) {
    return safeJson(res, 400, { error: "Bot token not configured." });
  }
  const { url, dropPendingUpdates = false, secretToken } = req.body || {};
  const cleanUrl = typeof url === "string" ? url.trim() : "";

  try {
    if (!cleanUrl) {
      const delRes = await telegramBotApiCall(
        cfg.botToken,
        "deleteWebhook",
        { drop_pending_updates: Boolean(dropPendingUpdates) },
        cfg.localApiServerUrl,
        7000
      );
      if (!delRes.ok) {
        return safeJson(res, 400, { error: delRes.description || "Failed to delete webhook" });
      }
      cfg.webhookUrl = "";
      writeTelegramConfig(cfg);
      return safeJson(res, 200, { success: true, webhookUrl: "", message: "Webhook removed successfully." });
    }

    if (!/^https:\/\//i.test(cleanUrl)) {
      return safeJson(res, 400, { error: "Telegram requires an HTTPS webhook URL (https://...)." });
    }

    const payload: Record<string, any> = {
      url: cleanUrl,
      drop_pending_updates: Boolean(dropPendingUpdates),
    };
    if (secretToken && typeof secretToken === "string" && secretToken.trim()) {
      payload.secret_token = secretToken.trim();
    }

    const setRes = await telegramBotApiCall(cfg.botToken, "setWebhook", payload, cfg.localApiServerUrl, 7000);
    if (!setRes.ok) {
      return safeJson(res, 400, { error: setRes.description || "Failed to set webhook" });
    }

    cfg.webhookUrl = cleanUrl;
    if (secretToken && typeof secretToken === "string" && secretToken.trim()) {
      cfg.webhookSecretToken = secretToken.trim();
    }
    // Disable getUpdates listener when webhook is explicitly configured
    cfg.botCommandsPollingEnabled = false;
    writeTelegramConfig(cfg);

    const infoRes = await telegramBotApiCall(cfg.botToken, "getWebhookInfo", undefined, cfg.localApiServerUrl, 5000);
    return safeJson(res, 200, {
      success: true,
      webhookUrl: cleanUrl,
      webhookInfo: infoRes?.ok ? infoRes.result : { url: cleanUrl },
      message: "Webhook registered with Telegram.",
    });
  } catch (err: any) {
    return safeJson(res, 500, { error: err.message });
  }
});

// Incoming Telegram Webhook Update Receiver (used when bot is hosted in 24/7 Cloud Webhook mode)
const handleIncomingWebhookUpdate = async (req: express.Request, res: express.Response) => {
  const cfg = getSavedTelegramConfig();
  const update = req.body;
  const summary = summarizeIncomingTelegramUpdate(update);

  if (cfg.webhookSecretToken) {
    const headerSecret = String(req.headers["x-telegram-bot-api-secret-token"] || "");
    if (headerSecret !== cfg.webhookSecretToken) {
      appendTelegramWebhookLog({
        direction: "incoming",
        source: "webhook",
        eventType: "webhook_message",
        method: summary.method,
        status: "rejected",
        chatId: summary.chatId,
        senderLabel: summary.senderLabel,
        messagePreview: summary.messagePreview,
        httpStatus: 401,
        updateId: summary.updateId,
        error: "Invalid webhook secret token header.",
      });
      return safeJson(res, 401, { error: "Invalid webhook secret token." });
    }
  }

  botCommandListenerState.webhookUpdatesReceived++;
  botCommandListenerState.lastWebhookAt = new Date().toISOString();
  botCommandListenerState.lastError = null;

  appendTelegramWebhookLog({
    direction: "incoming",
    source: "webhook",
    eventType: "webhook_message",
    method: summary.method,
    status: "processed",
    chatId: summary.chatId,
    senderLabel: summary.senderLabel,
    messagePreview: summary.messagePreview,
    httpStatus: 200,
    updateId: summary.updateId,
  });

  // Respond 200 immediately so Telegram doesn't time out during video downloads
  safeJson(res, 200, { ok: true });

  if (update && typeof update === "object") {
    recordBotUsersFromUpdates([update], "webhook");
    processTelegramBotUpdate(update, cfg).catch((err: any) => {
      botCommandListenerState.lastError = err?.message || "Webhook update processing error";
    });
  }
};
app.post("/api/bot/webhook/receive", handleIncomingWebhookUpdate);
app.post("/api/telegram/webhook", handleIncomingWebhookUpdate);

// GET /api/bot/webhook-logs (Real-time incoming Telegram webhook/polling messages & outbound Bot API broadcast logs)
app.get("/api/bot/webhook-logs", (req, res) => {
  const allLogs = getTelegramWebhookLogs();
  const direction = (req.query.direction as "all" | "incoming" | "outbound") || "all";
  const status = (req.query.status as "all" | "success" | "failed") || "all";
  const search = typeof req.query.search === "string" ? req.query.search : "";
  const limit = Math.min(Math.max(parseInt(String(req.query.limit || "100"), 10) || 100, 1), 250);

  const metrics = computeWebhookLogMetrics(allLogs);
  const filtered = filterWebhookLogs(allLogs, { direction, status, search }).slice(0, limit);

  return safeJson(res, 200, {
    success: true,
    metrics,
    logs: filtered,
    totalStored: allLogs.length,
    listenerState: {
      webhookUpdatesReceived: botCommandListenerState.webhookUpdatesReceived,
      lastWebhookAt: botCommandListenerState.lastWebhookAt,
      lastPollAt: botCommandListenerState.lastPollAt,
      lastCommandAt: botCommandListenerState.lastCommandAt,
      handledCount: botCommandListenerState.handledCount,
      lastError: botCommandListenerState.lastError,
      pollingRunning: botCommandListenerState.running,
    },
    serverTime: new Date().toISOString(),
  });
});

// DELETE /api/bot/webhook-logs (Clear stored webhook & Bot API stream logs)
app.delete("/api/bot/webhook-logs", (_req, res) => {
  saveTelegramWebhookLogs([]);
  return safeJson(res, 200, { success: true, message: "Webhook & Bot API logs cleared." });
});

// POST /api/bot/webhook/test-incoming (Dispatch a local test update through the real webhook receiver pipeline)
app.post("/api/bot/webhook/test-incoming", async (req, res) => {
  const cfg = getSavedTelegramConfig();
  const rawText = typeof req.body?.text === "string" && req.body.text.trim() ? req.body.text.trim() : "/status";
  const fakeUpdate = {
    update_id: Math.floor(Date.now() / 1000),
    message: {
      message_id: Math.floor(Math.random() * 10000),
      date: Math.floor(Date.now() / 1000),
      chat: { id: 0, type: "private", username: "webhook_probe" },
      from: { id: 0, is_bot: false, first_name: "Webhook Probe", username: "webhook_probe" },
      text: rawText,
    },
  };

  const summary = summarizeIncomingTelegramUpdate(fakeUpdate);
  botCommandListenerState.webhookUpdatesReceived++;
  botCommandListenerState.lastWebhookAt = new Date().toISOString();

  appendTelegramWebhookLog({
    direction: "incoming",
    source: "webhook",
    eventType: "webhook_message",
    method: summary.method,
    status: "processed",
    chatId: summary.chatId,
    senderLabel: summary.senderLabel,
    messagePreview: summary.messagePreview,
    httpStatus: 200,
    updateId: summary.updateId,
  });

  // Execute command handler (will also attempt outbound reply via telegramBotApiCall if token configured)
  await processTelegramBotUpdate(fakeUpdate, cfg).catch(() => {});

  const allLogs = getTelegramWebhookLogs();
  return safeJson(res, 200, {
    success: true,
    metrics: computeWebhookLogMetrics(allLogs),
    logs: allLogs.slice(0, 50),
    message: `Processed incoming webhook probe (${summary.method}).`,
  });
});

// GET /api/bot/hosting (Runtime hosting status, server uptime, webhook URLs & deployment info)
app.get("/api/bot/hosting", async (req, res) => {
  const cfg = getSavedTelegramConfig();
  const runtime = getHostingRuntimeSnapshot(req, cfg);
  return safeJson(res, 200, {
    success: true,
    hosting: runtime,
  });
});

// POST /api/bot/hosting/mode (One-click switch between 24/7 Cloud Webhook, Long-Polling, or Standby)
app.post("/api/bot/hosting/mode", async (req, res) => {
  const cfg = getSavedTelegramConfig();
  const { mode, customBaseUrl, secretToken, dropPendingUpdates = false } = req.body || {};

  if (!["webhook", "polling", "standby"].includes(mode)) {
    return safeJson(res, 400, { error: "Hosting mode must be 'webhook', 'polling', or 'standby'." });
  }

  if (!cfg.botToken) {
    return safeJson(res, 400, { error: "Configure a Telegram Bot Token first before changing hosting mode." });
  }

  try {
    if (mode === "webhook") {
      const base = (typeof customBaseUrl === "string" && customBaseUrl.trim())
        ? customBaseUrl.trim().replace(/\/+$/, "")
        : resolvePublicBaseUrl(req);
      const webhookTarget = base.endsWith("/api/bot/webhook/receive") || base.endsWith("/api/telegram/webhook")
        ? base
        : `${base}/api/bot/webhook/receive`;

      if (!/^https:\/\//i.test(webhookTarget)) {
        return safeJson(res, 400, {
          error: "Telegram requires an HTTPS URL for webhook hosting. Use your Cloud Run / public HTTPS URL or switch to Long-Polling mode for local hosting.",
        });
      }

      const payload: Record<string, any> = {
        url: webhookTarget,
        drop_pending_updates: Boolean(dropPendingUpdates),
        allowed_updates: ["message"],
      };
      const cleanSecret = typeof secretToken === "string" ? secretToken.trim() : "";
      if (cleanSecret) {
        payload.secret_token = cleanSecret;
      }

      const setRes = await telegramBotApiCall(cfg.botToken, "setWebhook", payload, cfg.localApiServerUrl, 7000);
      if (!setRes.ok) {
        return safeJson(res, 400, { error: setRes.description || "Telegram rejected webhook registration." });
      }

      cfg.webhookUrl = webhookTarget;
      cfg.webhookSecretToken = cleanSecret;
      cfg.botCommandsPollingEnabled = false;
      botCommandListenerState.lastError = null;
      writeTelegramConfig(cfg);

      return safeJson(res, 200, {
        success: true,
        hosting: getHostingRuntimeSnapshot(req, cfg),
        message: `24/7 Cloud Webhook hosting activated at ${webhookTarget}`,
      });
    }

    if (mode === "polling") {
      // Verify bot token first so we don't activate a broken 401 polling loop
      const meCheck = await telegramBotApiCall(cfg.botToken, "getMe", undefined, cfg.localApiServerUrl, 5000);
      if (!meCheck?.ok) {
        return safeJson(res, 400, {
          error: `Telegram rejected the saved bot token (${meCheck?.description || "Unauthorized"}). Update a valid @BotFather token under Controls & Profile first.`,
        });
      }

      // Clear webhook so Telegram doesn't return 409 Conflict during getUpdates
      try {
        await telegramBotApiCall(
          cfg.botToken,
          "deleteWebhook",
          { drop_pending_updates: Boolean(dropPendingUpdates) },
          cfg.localApiServerUrl,
          6000
        );
      } catch {}

      cfg.webhookUrl = "";
      cfg.botCommandsPollingEnabled = true;
      botCommandListenerState.lastError = null;
      writeTelegramConfig(cfg);

      return safeJson(res, 200, {
        success: true,
        hosting: getHostingRuntimeSnapshot(req, cfg),
        message: "Always-on background polling mode activated.",
      });
    }

    // standby
    try {
      if (cfg.webhookUrl) {
        await telegramBotApiCall(
          cfg.botToken,
          "deleteWebhook",
          { drop_pending_updates: false },
          cfg.localApiServerUrl,
          5000
        );
      }
    } catch {}
    cfg.webhookUrl = "";
    cfg.botCommandsPollingEnabled = false;
    botCommandListenerState.running = false;
    writeTelegramConfig(cfg);

    return safeJson(res, 200, {
      success: true,
      hosting: getHostingRuntimeSnapshot(req, cfg),
      message: "Bot switched to Standby (outbound posting & API ready).",
    });
  } catch (err: any) {
    return safeJson(res, 500, { error: err.message || "Failed to update hosting mode." });
  }
});

// POST /api/bot/hosting/ping (Live self-health & Telegram API gateway ping test)
app.post("/api/bot/hosting/ping", async (req, res) => {
  const cfg = getSavedTelegramConfig();
  const start = Date.now();
  let telegramReachable = false;
  let telegramError: string | null = null;
  let webhookInfo: any = null;

  if (cfg.botToken) {
    try {
      const me = await telegramBotApiCall(cfg.botToken, "getMe", undefined, cfg.localApiServerUrl, 5000);
      if (me?.ok) {
        telegramReachable = true;
        const wh = await telegramBotApiCall(cfg.botToken, "getWebhookInfo", undefined, cfg.localApiServerUrl, 4500);
        if (wh?.ok) webhookInfo = wh.result;
      } else {
        telegramError = me?.description || "Bot token unauthorized";
      }
    } catch (err: any) {
      telegramError = err.message || "Telegram gateway unreachable";
    }
  } else {
    telegramError = "No bot token configured";
  }

  return safeJson(res, 200, {
    success: true,
    serverOk: true,
    telegramReachable,
    telegramPingMs: Date.now() - start,
    telegramError,
    webhookInfo,
    hosting: getHostingRuntimeSnapshot(req, cfg),
  });
});

// POST /api/bot/profile (Update bot name, description, and short bio on Telegram)
app.post("/api/bot/profile", async (req, res) => {
  const cfg = getSavedTelegramConfig();
  if (!cfg.botToken) {
    return safeJson(res, 400, { error: "Bot token not configured." });
  }
  const { name, description, shortDescription } = req.body || {};
  const errors: string[] = [];

  try {
    if (typeof name === "string") {
      const r = await telegramBotApiCall(cfg.botToken, "setMyName", { name: name.trim().slice(0, 64) }, cfg.localApiServerUrl, 6000);
      if (!r.ok) errors.push(`Name: ${r.description}`);
    }
    if (typeof shortDescription === "string") {
      const r = await telegramBotApiCall(cfg.botToken, "setMyShortDescription", { short_description: shortDescription.trim().slice(0, 120) }, cfg.localApiServerUrl, 6000);
      if (!r.ok) errors.push(`Short Bio: ${r.description}`);
    }
    if (typeof description === "string") {
      const r = await telegramBotApiCall(cfg.botToken, "setMyDescription", { description: description.trim().slice(0, 512) }, cfg.localApiServerUrl, 6000);
      if (!r.ok) errors.push(`Description: ${r.description}`);
    }

    if (errors.length > 0) {
      return safeJson(res, 400, { error: errors.join(" | ") });
    }
    return safeJson(res, 200, { success: true, message: "Bot profile updated on Telegram!" });
  } catch (err: any) {
    return safeJson(res, 500, { error: err.message });
  }
});

// POST /api/bot/check-channel-admin (Verify real Telegram admin permissions & member count per channel)
app.post("/api/bot/check-channel-admin", async (req, res) => {
  const cfg = getSavedTelegramConfig();
  if (!cfg.botToken) {
    return safeJson(res, 400, { error: "Bot token not configured." });
  }

  const targetChatId = req.body?.chatId ? sanitizeTelegramChatId(String(req.body.chatId)) : null;
  const channels = (cfg.channels && cfg.channels.length > 0)
    ? cfg.channels
    : [{ chatId: "@FluxLoad", channelTitle: "FluxLoad (Official)", enabled: true }];

  const listToCheck = targetChatId
    ? channels.filter((c) => c.chatId.toLowerCase() === targetChatId.toLowerCase())
    : channels;

  const checks: Array<{
    chatId: string;
    channelTitle: string;
    reachable: boolean;
    status: string;
    isAdministrator: boolean;
    canPostMessages: boolean;
    canEditMessages: boolean;
    canDeleteMessages: boolean;
    membersCount: number | null;
    error?: string;
  }> = [];

  for (const ch of listToCheck) {
    const token = ch.botToken || cfg.botToken;
    try {
      const meData = await telegramBotApiCall(token, "getMe", undefined, cfg.localApiServerUrl, 5000);
      const botId = meData?.result?.id;
      const [chatData, memberData, countData] = await Promise.all([
        telegramBotApiCall(token, "getChat", { chat_id: ch.chatId }, cfg.localApiServerUrl, 5000),
        botId
          ? telegramBotApiCall(token, "getChatMember", { chat_id: ch.chatId, user_id: botId }, cfg.localApiServerUrl, 5000)
          : Promise.resolve({ ok: false }),
        telegramBotApiCall(token, "getChatMemberCount", { chat_id: ch.chatId }, cfg.localApiServerUrl, 5000),
      ]);

      const resolvedTitle = chatData?.ok ? (chatData.result?.title || chatData.result?.username || ch.channelTitle || ch.chatId) : (ch.channelTitle || ch.chatId);
      if (chatData?.ok && chatData.result?.title && ch.channelTitle !== chatData.result.title) {
        ch.channelTitle = chatData.result.title;
      }

      if (memberData?.ok && memberData.result) {
        const m = memberData.result;
        const isAdmin = m.status === "administrator" || m.status === "creator";
        checks.push({
          chatId: ch.chatId,
          channelTitle: resolvedTitle,
          reachable: Boolean(chatData?.ok),
          status: m.status,
          isAdministrator: isAdmin,
          canPostMessages: Boolean(m.status === "creator" || (isAdmin && m.can_post_messages !== false)),
          canEditMessages: Boolean(m.status === "creator" || m.can_edit_messages),
          canDeleteMessages: Boolean(m.status === "creator" || m.can_delete_messages),
          membersCount: countData?.ok ? Number(countData.result) : null,
          error: chatData?.ok ? undefined : chatData?.description,
        });
      } else {
        checks.push({
          chatId: ch.chatId,
          channelTitle: resolvedTitle,
          reachable: Boolean(chatData?.ok),
          status: "unknown",
          isAdministrator: false,
          canPostMessages: false,
          canEditMessages: false,
          canDeleteMessages: false,
          membersCount: countData?.ok ? Number(countData.result) : null,
          error: memberData?.description || chatData?.description || "Bot cannot inspect member status",
        });
      }
    } catch (err: any) {
      checks.push({
        chatId: ch.chatId,
        channelTitle: ch.channelTitle || ch.chatId,
        reachable: false,
        status: "error",
        isAdministrator: false,
        canPostMessages: false,
        canEditMessages: false,
        canDeleteMessages: false,
        membersCount: null,
        error: err.message,
      });
    }
  }

  const byChannelCounts: Record<string, number> = {};
  for (const c of checks) {
    if (typeof c.membersCount === "number" && c.membersCount >= 0) {
      byChannelCounts[c.chatId] = c.membersCount;
    }
  }
  upsertDailySubscriberSnapshot(byChannelCounts);

  writeTelegramConfig(cfg);
  return safeJson(res, 200, { success: true, checks });
});

// POST /api/bot/scan-token (Scan a @BotFather token or saved token to inspect bot info, profile, webhook, commands & channel permissions)
app.post("/api/bot/scan-token", async (req, res) => {
  const startTime = Date.now();
  const cfg = getSavedTelegramConfig();
  const rawInputToken = typeof req.body?.botToken === "string" ? req.body.botToken.trim() : "";
  const saveIfValid = Boolean(req.body?.saveIfValid);
  const includeChannels = req.body?.includeChannels !== false;
  const localApiUrl =
    typeof req.body?.localApiServerUrl === "string" && req.body.localApiServerUrl.trim()
      ? req.body.localApiServerUrl.trim()
      : cfg.localApiServerUrl;

  const usingSavedToken = !rawInputToken;
  const candidateToken = rawInputToken || cfg.botToken || "";
  const tokenMeta = parseBotTokenFormat(candidateToken);
  const scannedAt = new Date().toISOString();

  const channelsConfig =
    cfg.channels && cfg.channels.length > 0
      ? cfg.channels
      : [{ chatId: "@FluxLoad", channelTitle: "FluxLoad (Official)", enabled: true }];

  if (!tokenMeta.validFormat) {
    const emptyChannels: ScannedBotChannelItem[] = channelsConfig.map((c) => ({
      chatId: c.chatId,
      channelTitle: c.channelTitle || c.chatId,
      reachable: false,
      status: "unscanned",
      isAdministrator: false,
      canPostMessages: false,
      canEditMessages: false,
      canDeleteMessages: false,
      membersCount: null,
      error: "Skipped (invalid token format)",
    }));
    return safeJson(res, 200, {
      success: false,
      tokenValid: false,
      saved: false,
      source: usingSavedToken ? "saved" : "input",
      scannedAt,
      pingMs: Date.now() - startTime,
      tokenMeta: {
        validFormat: tokenMeta.validFormat,
        botId: tokenMeta.botId,
        maskedToken: tokenMeta.maskedToken,
        error: tokenMeta.error,
      },
      telegramError: tokenMeta.error || "Invalid @BotFather token format.",
      botInfo: null,
      profile: null,
      webhook: null,
      defaultAdminRights: null,
      commands: [],
      channels: emptyChannels,
      admins: [],
      users: usingSavedToken ? getSavedBotUsers() : [],
      summary: buildBotScanSummary({
        tokenValid: false,
        botId: tokenMeta.botId,
        username: null,
        commandsCount: 0,
        webhookUrl: null,
        pendingUpdates: 0,
        channels: emptyChannels,
      }),
    });
  }

  const scanToken = tokenMeta.cleanToken;

  try {
    const meData = await telegramBotApiCall(scanToken, "getMe", undefined, localApiUrl, 6000);
    const pingMs = Date.now() - startTime;

    if (!meData?.ok || !meData?.result) {
      const tgErr = meData?.description || "Unauthorized or rejected by Telegram API";
      const unscannedChannels: ScannedBotChannelItem[] = channelsConfig.map((c) => ({
        chatId: c.chatId,
        channelTitle: c.channelTitle || c.chatId,
        reachable: false,
        status: "unauthorized",
        isAdministrator: false,
        canPostMessages: false,
        canEditMessages: false,
        canDeleteMessages: false,
        membersCount: null,
        error: tgErr,
      }));
      return safeJson(res, 200, {
        success: false,
        tokenValid: false,
        saved: false,
        source: usingSavedToken ? "saved" : "input",
        scannedAt,
        pingMs,
        tokenMeta: {
          validFormat: true,
          botId: tokenMeta.botId,
          maskedToken: tokenMeta.maskedToken,
        },
        telegramError: tgErr,
        botInfo: null,
        profile: null,
        webhook: null,
        defaultAdminRights: null,
        commands: [],
        channels: unscannedChannels,
        admins: [],
        users: usingSavedToken ? getSavedBotUsers() : [],
        summary: buildBotScanSummary({
          tokenValid: false,
          botId: tokenMeta.botId,
          username: null,
          commandsCount: 0,
          webhookUrl: null,
          pendingUpdates: 0,
          channels: unscannedChannels,
        }),
      });
    }

    const me = meData.result;
    const botId = String(me.id);

    const [nameRes, shortDescRes, descRes, cmdsRes, whRes, rightsRes] = await Promise.allSettled([
      telegramBotApiCall(scanToken, "getMyName", undefined, localApiUrl, 4500),
      telegramBotApiCall(scanToken, "getMyShortDescription", undefined, localApiUrl, 4500),
      telegramBotApiCall(scanToken, "getMyDescription", undefined, localApiUrl, 4500),
      telegramBotApiCall(scanToken, "getMyCommands", undefined, localApiUrl, 4500),
      telegramBotApiCall(scanToken, "getWebhookInfo", undefined, localApiUrl, 4500),
      telegramBotApiCall(
        scanToken,
        "getMyDefaultAdministratorRights",
        { for_channels: true },
        localApiUrl,
        4500
      ),
    ]);

    const resolvedName =
      nameRes.status === "fulfilled" && nameRes.value?.ok
        ? nameRes.value.result?.name || me.first_name || ""
        : me.first_name || "";
    const resolvedShortDesc =
      shortDescRes.status === "fulfilled" && shortDescRes.value?.ok
        ? shortDescRes.value.result?.short_description || ""
        : "";
    const resolvedDesc =
      descRes.status === "fulfilled" && descRes.value?.ok
        ? descRes.value.result?.description || ""
        : "";
    const resolvedCommands: Array<{ command: string; description: string }> =
      cmdsRes.status === "fulfilled" && cmdsRes.value?.ok && Array.isArray(cmdsRes.value.result)
        ? cmdsRes.value.result
        : [];
    const webhookRaw =
      whRes.status === "fulfilled" && whRes.value?.ok ? whRes.value.result : null;
    const defaultAdminRights =
      rightsRes.status === "fulfilled" && rightsRes.value?.ok ? rightsRes.value.result : null;

    const channelResults: ScannedBotChannelItem[] = [];
    const allAdmins: BotAdminMember[] = [];
    if (includeChannels) {
      for (const ch of channelsConfig) {
        try {
          const [chatRes, memberRes, countRes, adminsRes] = await Promise.all([
            telegramBotApiCall(scanToken, "getChat", { chat_id: ch.chatId }, localApiUrl, 4500),
            telegramBotApiCall(
              scanToken,
              "getChatMember",
              { chat_id: ch.chatId, user_id: me.id },
              localApiUrl,
              4500
            ),
            telegramBotApiCall(
              scanToken,
              "getChatMemberCount",
              { chat_id: ch.chatId },
              localApiUrl,
              4500
            ),
            telegramBotApiCall(
              scanToken,
              "getChatAdministrators",
              { chat_id: ch.chatId },
              localApiUrl,
              4500
            ),
          ]);

          const resolvedTitle = chatRes?.ok
            ? chatRes.result?.title || chatRes.result?.username || ch.channelTitle || ch.chatId
            : ch.channelTitle || ch.chatId;
          const m = memberRes?.ok ? memberRes.result : null;
          const status = m?.status || (chatRes?.ok ? "not_member" : "unreachable");
          const isAdmin = status === "administrator" || status === "creator";
          const canPost = Boolean(
            status === "creator" || (isAdmin && m?.can_post_messages !== false)
          );

          if (adminsRes?.ok && Array.isArray(adminsRes.result)) {
            for (const adm of adminsRes.result) {
              const formattedAdmin = formatTelegramAdminRecord(ch.chatId, resolvedTitle, adm);
              if (formattedAdmin) allAdmins.push(formattedAdmin);
            }
          }

          if (saveIfValid && chatRes?.ok && chatRes.result?.title) {
            ch.channelTitle = chatRes.result.title;
          }

          channelResults.push({
            chatId: ch.chatId,
            channelTitle: resolvedTitle,
            type: chatRes?.ok ? chatRes.result?.type : undefined,
            reachable: Boolean(chatRes?.ok),
            status,
            isAdministrator: isAdmin,
            canPostMessages: canPost,
            canEditMessages: Boolean(status === "creator" || (isAdmin && m?.can_edit_messages)),
            canDeleteMessages: Boolean(status === "creator" || (isAdmin && m?.can_delete_messages)),
            membersCount: countRes?.ok ? Number(countRes.result) : null,
            error: chatRes?.ok
              ? memberRes?.ok
                ? undefined
                : memberRes?.description
              : chatRes?.description || "Channel unreachable",
          });
        } catch (err: any) {
          channelResults.push({
            chatId: ch.chatId,
            channelTitle: ch.channelTitle || ch.chatId,
            reachable: false,
            status: "error",
            isAdministrator: false,
            canPostMessages: false,
            canEditMessages: false,
            canDeleteMessages: false,
            membersCount: null,
            error: err?.message || "Channel scan failed",
          });
        }
      }

      const byChannelCounts: Record<string, number> = {};
      for (const item of channelResults) {
        if (typeof item.membersCount === "number" && item.membersCount >= 0) {
          byChannelCounts[item.chatId] = item.membersCount;
        }
      }
      if (Object.keys(byChannelCounts).length > 0) {
        upsertDailySubscriberSnapshot(byChannelCounts);
      }
    }

    // Safely peek getUpdates when no webhook is active so user can discover recent bot users without consuming updates
    let discoveredUsers: BotUserRecord[] = usingSavedToken ? getSavedBotUsers() : [];
    if (!webhookRaw?.url) {
      try {
        const updatesRes = await telegramBotApiCall(
          scanToken,
          "getUpdates",
          { limit: 50, timeout: 0 },
          localApiUrl,
          4500
        );
        if (updatesRes?.ok && Array.isArray(updatesRes.result)) {
          const fromScan: BotUserRecord[] = [];
          for (const upd of updatesRes.result) {
            const u = extractUserFromTelegramUpdate(upd, "update_scan");
            if (u) fromScan.push(u);
          }
          discoveredUsers = mergeBotUsersList(discoveredUsers, fromScan);
          if ((usingSavedToken || saveIfValid) && fromScan.length > 0) {
            saveBotUsers(mergeBotUsersList(getSavedBotUsers(), fromScan));
          }
        }
      } catch {}
    }

    let didSave = false;
    if (saveIfValid) {
      cfg.botToken = scanToken;
      if (me.username) cfg.botUsername = me.username;
      if (localApiUrl && localApiUrl.trim()) {
        cfg.localApiServerUrl = localApiUrl.trim();
      }
      cfg.channels = channelsConfig;
      if (resolvedCommands.length > 0) {
        cfg.customCommands = resolvedCommands;
      }
      writeTelegramConfig(cfg);
      didSave = true;
    }

    const webhook = webhookRaw
      ? {
          url: webhookRaw.url || "",
          hasCustomCertificate: Boolean(webhookRaw.has_custom_certificate),
          pendingUpdateCount: Number(webhookRaw.pending_update_count || 0),
          ipAddress: webhookRaw.ip_address || null,
          lastErrorMessage: webhookRaw.last_error_message || null,
          maxConnections: webhookRaw.max_connections || null,
        }
      : null;

    return safeJson(res, 200, {
      success: true,
      tokenValid: true,
      saved: didSave,
      source: usingSavedToken ? "saved" : "input",
      scannedAt,
      pingMs: Date.now() - startTime,
      tokenMeta: {
        validFormat: true,
        botId,
        maskedToken: tokenMeta.maskedToken,
      },
      botInfo: {
        id: me.id,
        username: me.username || "",
        firstName: me.first_name || "",
        isBot: Boolean(me.is_bot),
        canJoinGroups: Boolean(me.can_join_groups),
        canReadAllGroupMessages: Boolean(me.can_read_all_group_messages),
        supportsInlineQueries: Boolean(me.supports_inline_queries),
        canConnectToBusiness: Boolean(me.can_connect_to_business),
        hasMainWebApp: Boolean(me.has_main_web_app),
      },
      profile: {
        name: resolvedName,
        shortDescription: resolvedShortDesc,
        description: resolvedDesc,
      },
      webhook,
      defaultAdminRights,
      commands: resolvedCommands,
      channels: channelResults,
      admins: allAdmins,
      users: discoveredUsers,
      summary: buildBotScanSummary({
        tokenValid: true,
        botId,
        username: me.username || null,
        commandsCount: resolvedCommands.length,
        webhookUrl: webhook?.url || null,
        pendingUpdates: webhook?.pendingUpdateCount || 0,
        channels: channelResults,
      }),
    });
  } catch (err: any) {
    return safeJson(res, 200, {
      success: false,
      tokenValid: false,
      saved: false,
      source: usingSavedToken ? "saved" : "input",
      scannedAt,
      pingMs: Date.now() - startTime,
      tokenMeta: {
        validFormat: tokenMeta.validFormat,
        botId: tokenMeta.botId,
        maskedToken: tokenMeta.maskedToken,
      },
      telegramError: err?.message || "Gateway unreachable",
      botInfo: null,
      profile: null,
      webhook: null,
      defaultAdminRights: null,
      commands: [],
      channels: [],
      admins: [],
      users: usingSavedToken ? getSavedBotUsers() : [],
      summary: buildBotScanSummary({
        tokenValid: false,
        botId: tokenMeta.botId,
        username: null,
        commandsCount: 0,
        webhookUrl: null,
        pendingUpdates: 0,
        channels: [],
      }),
    });
  }
});

// GET /api/bot/users (List all discovered or manually registered bot users & direct chat recipients)
app.get("/api/bot/users", (_req, res) => {
  const users = getSavedBotUsers();
  return safeJson(res, 200, { success: true, users, total: users.length });
});

// POST /api/bot/users/add (Manually add a bot user Chat ID or @username so direct SMS can target them)
app.post("/api/bot/users/add", (req, res) => {
  const rawChat = String(req.body?.chatId || "").trim();
  const displayName = String(req.body?.displayName || "").trim();
  const parsed = parseDirectSmsTargets(rawChat, []);
  if (parsed.length === 0) {
    return safeJson(res, 400, { error: "Provide a valid Telegram numeric Chat ID or @username." });
  }

  const nowIso = new Date().toISOString();
  const additions: BotUserRecord[] = parsed.map((target) => ({
    chatId: target,
    userId: /^-?\d+$/.test(target) ? target : undefined,
    username: target.startsWith("@") ? target.slice(1) : undefined,
    displayName: displayName || target,
    chatType: target.startsWith("-100") ? "channel" : target.startsWith("-") ? "group" : "private",
    lastSeenAt: nowIso,
    messageCount: 0,
    source: "manual",
  }));

  const merged = mergeBotUsersList(getSavedBotUsers(), additions);
  saveBotUsers(merged);
  return safeJson(res, 200, {
    success: true,
    users: merged,
    message: `Added ${additions.length} bot user contact(s).`,
  });
});

// DELETE /api/bot/users/:chatId (Remove a saved bot user contact)
app.delete("/api/bot/users/:chatId", (req, res) => {
  const target = decodeURIComponent(String(req.params.chatId || "")).trim().toLowerCase();
  const next = getSavedBotUsers().filter((u) => u.chatId.toLowerCase() !== target);
  saveBotUsers(next);
  return safeJson(res, 200, { success: true, users: next });
});

// POST /api/bot/send-user-sms (Send direct Telegram SMS/message via Bot Token to selected bot users, admins, or chat IDs)
app.post("/api/bot/send-user-sms", async (req, res) => {
  const cfg = getSavedTelegramConfig();
  const rawToken = typeof req.body?.botToken === "string" ? req.body.botToken.trim() : "";
  const candidateToken = rawToken || cfg.botToken || "";
  const tokenMeta = parseBotTokenFormat(candidateToken);
  const localApiUrl =
    typeof req.body?.localApiServerUrl === "string" && req.body.localApiServerUrl.trim()
      ? req.body.localApiServerUrl.trim()
      : cfg.localApiServerUrl;

  if (!tokenMeta.validFormat) {
    return safeJson(res, 400, {
      error: tokenMeta.error || "Configure or paste a valid @BotFather bot token before sending bot SMS.",
    });
  }

  const text = typeof req.body?.text === "string" ? req.body.text.trim() : "";
  if (!text) {
    return safeJson(res, 400, { error: "SMS message text cannot be empty." });
  }

  const selectedTargets = Array.isArray(req.body?.targets) ? req.body.targets.map(String) : [];
  const rawTargets = typeof req.body?.rawTargets === "string" ? req.body.rawTargets : "";
  const sendToAllKnownUsers = Boolean(req.body?.sendToAllKnownUsers);

  const knownUserIds = sendToAllKnownUsers ? getSavedBotUsers().map((u) => u.chatId) : [];
  const recipients = parseDirectSmsTargets(rawTargets, [...selectedTargets, ...knownUserIds]);

  if (recipients.length === 0) {
    return safeJson(res, 400, {
      error: "Select at least one bot user/admin or enter a Telegram Chat ID or @username.",
    });
  }

  const parseMode = req.body?.parseMode === "MarkdownV2" || req.body?.parseMode === "Plain" ? req.body.parseMode : "HTML";
  const disableNotification = Boolean(req.body?.disableNotification);
  const disableWebPagePreview = req.body?.disableWebPagePreview !== false;
  const buttonText = typeof req.body?.buttonText === "string" ? req.body.buttonText.trim() : "";
  const buttonUrl = typeof req.body?.buttonUrl === "string" ? req.body.buttonUrl.trim() : "";

  const replyMarkup =
    buttonText && buttonUrl && /^https?:\/\//i.test(buttonUrl)
      ? { inline_keyboard: [[{ text: buttonText, url: buttonUrl }]] }
      : undefined;

  const activeToken = tokenMeta.cleanToken;
  const savedUsers = getSavedBotUsers();
  const results: Array<{
    chatId: string;
    label: string;
    success: boolean;
    messageId?: number;
    latencyMs: number;
    error?: string;
  }> = [];

  for (const chatId of recipients) {
    const known = savedUsers.find((u) => u.chatId.toLowerCase() === chatId.toLowerCase());
    const label = known?.displayName || chatId;
    const t0 = Date.now();
    try {
      const payload: Record<string, any> = {
        chat_id: chatId,
        text,
        disable_notification: disableNotification,
        disable_web_page_preview: disableWebPagePreview,
      };
      if (parseMode === "HTML" || parseMode === "MarkdownV2") {
        payload.parse_mode = parseMode;
      }
      if (replyMarkup) {
        payload.reply_markup = replyMarkup;
      }

      const sendData = await telegramBotApiCall(activeToken, "sendMessage", payload, localApiUrl, 8000);
      const latencyMs = Date.now() - t0;

      if (sendData?.ok) {
        const messageId = sendData.result?.message_id;
        results.push({ chatId, label, success: true, messageId, latencyMs });
        appendTelegramWebhookLog({
          direction: "outbound",
          source: "bot_api",
          eventType: "direct_sms",
          method: "sendMessage",
          status: "delivered",
          chatId,
          senderLabel: label,
          messagePreview: text.slice(0, 120),
          latencyMs,
          httpStatus: 200,
        });
      } else {
        const errDesc = String(sendData?.description || "Telegram rejected sendMessage");
        results.push({ chatId, label, success: false, latencyMs, error: errDesc });
        appendTelegramWebhookLog({
          direction: "outbound",
          source: "bot_api",
          eventType: "direct_sms",
          method: "sendMessage",
          status: "failed",
          chatId,
          senderLabel: label,
          messagePreview: text.slice(0, 120),
          latencyMs,
          httpStatus: Number(sendData?.error_code || 400),
          error: errDesc,
        });
      }
    } catch (err: any) {
      const latencyMs = Date.now() - t0;
      results.push({ chatId, label, success: false, latencyMs, error: err?.message || "Network error" });
      appendTelegramWebhookLog({
        direction: "outbound",
        source: "bot_api",
        eventType: "direct_sms",
        method: "sendMessage",
        status: "failed",
        chatId,
        senderLabel: label,
        messagePreview: text.slice(0, 120),
        latencyMs,
        httpStatus: 500,
        error: err?.message || "Network error",
      });
    }
  }

  const successCount = results.filter((r) => r.success).length;
  return safeJson(res, 200, {
    success: successCount > 0,
    tokenMasked: tokenMeta.maskedToken,
    totalTargets: recipients.length,
    successCount,
    failedCount: recipients.length - successCount,
    results,
    message:
      successCount > 0
        ? `Bot SMS delivered to ${successCount}/${recipients.length} user(s).`
        : `Bot SMS failed (${results[0]?.error || "Telegram rejected delivery"}).`,
  });
});

// POST /api/bot/retry-queue (Manage & replay persistent failed Telegram uploads)
app.post("/api/bot/retry-queue", async (req, res) => {
  const { action, retryId } = req.body || {};

  if (action === "dismiss" && retryId) {
    const existing = getTelegramRetryQueue();
    const next = existing.filter((item) => item.id !== retryId);
    saveTelegramRetryQueue(next);
    return safeJson(res, 200, {
      success: true,
      retryQueue: next,
      retrySummary: summarizeRetryQueue(next),
      message: "Removed item from retry queue.",
    });
  }

  if (action === "clear_all") {
    saveTelegramRetryQueue([]);
    return safeJson(res, 200, {
      success: true,
      retryQueue: [],
      retrySummary: summarizeRetryQueue([]),
      message: "Cleared failed upload retry queue.",
    });
  }

  const cfg = getSavedTelegramConfig();
  if (!cfg.botToken) {
    return safeJson(res, 400, { error: "Configure a valid @BotFather token first before retrying uploads." });
  }

  const outcome = await replayPendingTelegramRetries({
    reason: action === "retry_one" ? "manual_single" : "manual_all",
    onlyId: action === "retry_one" ? retryId : undefined,
    includeAuthBlocked: true,
  });
  const remaining = getTelegramRetryQueue();
  return safeJson(res, 200, {
    success: outcome.succeeded > 0 || outcome.attempted === 0,
    outcome,
    retryQueue: remaining,
    retrySummary: summarizeRetryQueue(remaining),
    message:
      outcome.attempted === 0
        ? "No eligible uploads ready to retry."
        : `Retried ${outcome.attempted}: ${outcome.succeeded} succeeded, ${outcome.failed} failed${outcome.removedMissing ? `, ${outcome.removedMissing} missing file(s) cleared` : ""}.`,
  });
});

// POST /api/bot/queue-action (Control active download & Telegram upload tasks from Bot Dashboard)
app.post("/api/bot/queue-action", (req, res) => {
  const { taskId, action } = req.body || {};

  if (action === "clear_finished") {
    let removed = 0;
    for (const [id, task] of activeTasks.entries()) {
      if ((task.status === "completed" || task.status === "error" || task.status === "cancelled") && !task.telegramUploading) {
        activeTasks.delete(id);
        removed++;
      }
    }
    return safeJson(res, 200, { success: true, removed, message: `Cleared ${removed} finished task(s).` });
  }

  if (!taskId || !activeTasks.has(taskId)) {
    return safeJson(res, 404, { error: "Task not found in active queue." });
  }

  const task = activeTasks.get(taskId)!;

  if (action === "cancel") {
    task.status = "cancelled";
    task.telegramUploading = false;
    if (task.telegramStatus === "uploading" || task.telegramStatus === "queued") {
      task.telegramStatus = "idle";
      task.telegramError = "Upload cancelled by user.";
    }
    const tgIdx = telegramQueue.findIndex((q) => q.id === taskId || q.task.id === taskId);
    if (tgIdx !== -1) telegramQueue.splice(tgIdx, 1);
    if (task.process) {
      try {
        if (typeof task.process === "object" && "kill" in task.process) {
          (task.process as ChildProcess).kill("SIGKILL");
        }
      } catch {}
    }
    const qIdx = batchDownloadQueue.findIndex((q) => q.taskId === taskId);
    if (qIdx !== -1) batchDownloadQueue.splice(qIdx, 1);
    triggerNextInBatchQueue();
    return safeJson(res, 200, { success: true, message: "Task cancelled." });
  }

  if (action === "pause") {
    if (task.process && typeof task.process === "object" && "kill" in task.process) {
      try {
        (task.process as ChildProcess).kill("SIGSTOP");
      } catch {}
    }
    task.status = "paused";
    return safeJson(res, 200, { success: true, message: "Task paused." });
  }

  if (action === "resume") {
    if (task.process && typeof task.process === "object" && "kill" in task.process) {
      try {
        (task.process as ChildProcess).kill("SIGCONT");
      } catch {}
    }
    task.status = "downloading";
    return safeJson(res, 200, { success: true, message: "Task resumed." });
  }

  if (action === "retry_telegram") {
    const filePath = task.filepath || task.filePath;
    if (!filePath || !fs.existsSync(filePath)) {
      return safeJson(res, 400, { error: "Media file no longer exists on server disk." });
    }
    task.telegramUploadDone = false;
    task.telegramUploading = false;
    task.telegramStatus = undefined;
    task.telegramError = undefined;
    enqueueTelegramUpload(task, filePath, task.title || task.filename);
    return safeJson(res, 200, { success: true, message: "Re-queued for Telegram upload." });
  }

  return safeJson(res, 400, { error: `Unknown queue action: ${action}` });
});

// POST /api/bot/auto-upload-test (Full end-to-end Telegram Auto-Upload Diagnostics & Live 360p Video Test)
app.post("/api/bot/auto-upload-test", async (req, res) => {
  const cfg = getSavedTelegramConfig();
  const mode = (req.body?.mode as "diagnostic" | "live_video" | "live_message") || "diagnostic";
  const requestedQuality = normalizeAutoDomainQuality(
    req.body?.quality || cfg.autoUploadQuality,
    "360p"
  );
  const targetChatsInput = Array.isArray(req.body?.targetChats)
    ? req.body.targetChats.map((c: unknown) => sanitizeTelegramChatId(String(c))).filter(Boolean)
    : [];

  const now = Date.now();
  const floodWaitSeconds = Math.max(0, Math.ceil((telegramFloodWaitUntil - now) / 1000));
  const channels =
    cfg.channels && cfg.channels.length > 0
      ? cfg.channels
      : [{ chatId: "@FluxLoad", channelTitle: "FluxLoad (Official)", enabled: true }];
  const enabledChannels = channels.filter((c) => c.enabled !== false);
  const selectedTargets =
    targetChatsInput.length > 0
      ? enabledChannels.filter((c) =>
          targetChatsInput.some((t) => t.toLowerCase() === c.chatId.toLowerCase())
        )
      : enabledChannels;
  const effectiveChannelTargets =
    selectedTargets.length > 0
      ? selectedTargets
      : targetChatsInput.map((id) => ({ chatId: id, channelTitle: id, enabled: true }));

  const watchers = getDomainWatchers();
  const activeWatcherCount = watchers.filter((w) => w.status === "active").length;

  // 1. Probe local ffmpeg and yt-dlp toolchain readiness asynchronously
  const [ffmpegCheck, ytDlpCheck] = await Promise.all([
    runExecAsync("ffmpeg -version", 3500),
    runExecAsync(`${resolvedYtDlpPath} --version`, 3500),
  ]);
  const ffmpegReady =
    ffmpegCheck || fs.existsSync("/usr/bin/ffmpeg") || fs.existsSync("/usr/local/bin/ffmpeg");
  const ytDlpReady = ytDlpCheck;

  // 2. Check Bot Gateway Auth
  let pingMs = 0;
  let botAuthOk = false;
  let botAuthError: string | null = null;
  let botId: number | null = null;
  let botUsername = cfg.botUsername || "black_world722_bot";

  if (!cfg.botToken) {
    botAuthError = "Telegram Bot Token not configured.";
  } else {
    const startMs = Date.now();
    try {
      const meData = await telegramBotApiCall(cfg.botToken, "getMe", undefined, cfg.localApiServerUrl, 6000);
      pingMs = Math.max(1, Date.now() - startMs);
      if (meData?.ok && meData.result) {
        botAuthOk = true;
        botId = Number(meData.result.id || 0) || null;
        if (meData.result.username) botUsername = meData.result.username;
      } else {
        botAuthError = meData?.description || "Bot authentication failed (Unauthorized).";
      }
    } catch (err: any) {
      pingMs = Math.max(1, Date.now() - startMs);
      botAuthError = err?.message || "Telegram API gateway unreachable.";
    }
  }

  // 3. Check Channel Permissions when bot auth passes
  const channelChecks: Array<{
    chatId: string;
    channelTitle: string;
    reachable: boolean;
    isAdministrator: boolean;
    canPostMessages: boolean;
    error?: string;
  }> = [];

  if (botAuthOk && cfg.botToken) {
    for (const ch of effectiveChannelTargets) {
      const chToken = (ch as TelegramChannelEntry).botToken || cfg.botToken;
      try {
        const [chatData, memberData] = await Promise.all([
          telegramBotApiCall(chToken, "getChat", { chat_id: ch.chatId }, cfg.localApiServerUrl, 4500),
          botId
            ? telegramBotApiCall(chToken, "getChatMember", { chat_id: ch.chatId, user_id: botId }, cfg.localApiServerUrl, 4500)
            : Promise.resolve({ ok: false }),
        ]);
        const resolvedTitle = chatData?.ok
          ? chatData.result?.title || chatData.result?.username || ch.channelTitle || ch.chatId
          : ch.channelTitle || ch.chatId;
        const m = memberData?.ok ? memberData.result : null;
        const isAdmin = Boolean(m && (m.status === "administrator" || m.status === "creator"));
        const canPost = Boolean(
          m && (m.status === "creator" || (isAdmin && m.can_post_messages !== false))
        );
        channelChecks.push({
          chatId: ch.chatId,
          channelTitle: resolvedTitle,
          reachable: Boolean(chatData?.ok),
          isAdministrator: isAdmin,
          canPostMessages: canPost,
          error: !chatData?.ok
            ? chatData?.description
            : !memberData?.ok
            ? memberData?.description || "Bot is not an admin in this channel"
            : !canPost
            ? "Bot lacks Post Messages permission"
            : undefined,
        });
      } catch (err: any) {
        channelChecks.push({
          chatId: ch.chatId,
          channelTitle: ch.channelTitle || ch.chatId,
          reachable: false,
          isAdministrator: false,
          canPostMessages: false,
          error: err?.message || "Channel probe failed",
        });
      }
    }
  }

  const postableCount = botAuthOk
    ? channelChecks.filter((c) => c.canPostMessages).length
    : null;

  const readiness = evaluateAutoUploadSystemReadiness({
    hasToken: Boolean(cfg.botToken),
    botAuthOk,
    botAuthError,
    botPaused: Boolean(cfg.botPaused),
    autoSend: cfg.autoSend !== false,
    uploadDeliveryMode: cfg.uploadDeliveryMode || "smart_10gb",
    localApiServerUrl: cfg.localApiServerUrl,
    ffmpegReady,
    ytDlpReady,
    enabledChannelCount: effectiveChannelTargets.length,
    postableChannelCount: postableCount,
    activeWatcherCount,
    floodWaitSeconds,
  });

  let liveTest: {
    executed: boolean;
    type: "live_video" | "live_message";
    success: boolean;
    taskId?: string;
    quality?: string;
    formattedSize?: string;
    totalTargets: number;
    successCount: number;
    failedCount: number;
    channelPostUrls: string[];
    results: Array<{
      targetChat: string;
      channelTitle?: string;
      success: boolean;
      channelPostUrl?: string;
      error?: string;
    }>;
    message: string;
  } | null = null;

  const targetIds = effectiveChannelTargets.map((c) => c.chatId);

  if (mode === "live_video") {
    if (!botAuthOk) {
      liveTest = {
        executed: false,
        type: "live_video",
        success: false,
        quality: requestedQuality,
        totalTargets: targetIds.length,
        successCount: 0,
        failedCount: targetIds.length,
        channelPostUrls: [],
        results: targetIds.map((chatId) => ({
          targetChat: chatId,
          success: false,
          error: botAuthError || "Unauthorized bot token",
        })),
        message: `Live 360p test blocked: ${botAuthError || "Bot authentication failed."}`,
      };
    } else if (!ffmpegReady) {
      liveTest = {
        executed: false,
        type: "live_video",
        success: false,
        quality: requestedQuality,
        totalTargets: targetIds.length,
        successCount: 0,
        failedCount: targetIds.length,
        channelPostUrls: [],
        results: [],
        message: "Live 360p video test blocked: ffmpeg is required to synthesize the MP4 test clip.",
      };
    } else if (targetIds.length === 0) {
      liveTest = {
        executed: false,
        type: "live_video",
        success: false,
        quality: requestedQuality,
        totalTargets: 0,
        successCount: 0,
        failedCount: 0,
        channelPostUrls: [],
        results: [],
        message: "Live 360p video test blocked: no enabled Telegram channels selected.",
      };
    } else {
      const testTaskId = `autoupload_test_${Date.now()}`;
      const testFilename = `fluxload_autoupload_test_${requestedQuality}_${Date.now()}.mp4`;
      const testFilePath = path.join(TEMP_DIR, testFilename);
      const resolution =
        requestedQuality === "1080p"
          ? "1920x1080"
          : requestedQuality === "720p"
          ? "1280x720"
          : requestedQuality === "480p"
          ? "854x480"
          : "640x360";

      try {
        if (!fs.existsSync(TEMP_DIR)) {
          fs.mkdirSync(TEMP_DIR, { recursive: true });
        }
        const genCmd = `ffmpeg -y -f lavfi -i color=c=0x0f172a:s=${resolution}:d=2 -f lavfi -i anullsrc=r=44100:cl=stereo -t 2 -c:v libx264 -preset ultrafast -pix_fmt yuv420p -c:a aac -b:a 64k -movflags +faststart "${testFilePath}"`;
        const okClip = await runExecAsync(genCmd, 15000);
        if (!okClip || !fs.existsSync(testFilePath)) {
          throw new Error("Failed to generate local 360p MP4 test clip via ffmpeg.");
        }

        const fileBytes = fs.statSync(testFilePath).size;
        const formattedSize = `${(fileBytes / 1024).toFixed(1)} KB`;
        const testTask: ActiveTask = {
          id: testTaskId,
          url: "internal://auto-upload-test",
          title: `FluxLoad Auto-Upload Test (${requestedQuality.toUpperCase()})`,
          type: "video",
          filename: testFilename,
          filepath: testFilePath,
          status: "completed",
          progress: 100,
          speed: "Internal Test",
          downloadedSize: formattedSize,
          totalSize: formattedSize,
          eta: "0s",
          format: "mp4",
          quality: requestedQuality,
        };
        (testTask as any).forceTelegramBroadcast = true;
        activeTasks.set(testTaskId, testTask);

        const caption = `Auto-Upload System Test Clip (${requestedQuality.toUpperCase()}) — @${botUsername}`;
        const broadcastRes = await enqueueTelegramUpload(testTask, testFilePath, caption, targetIds);
        liveTest = {
          executed: true,
          type: "live_video",
          success: broadcastRes.success,
          taskId: testTaskId,
          quality: requestedQuality,
          formattedSize: broadcastRes.formattedSize || formattedSize,
          totalTargets: broadcastRes.totalTargets,
          successCount: broadcastRes.successCount,
          failedCount: broadcastRes.failedCount,
          channelPostUrls: broadcastRes.channelPostUrls || [],
          results: broadcastRes.results || [],
          message: broadcastRes.message,
        };
      } catch (err: any) {
        liveTest = {
          executed: false,
          type: "live_video",
          success: false,
          taskId: testTaskId,
          quality: requestedQuality,
          totalTargets: targetIds.length,
          successCount: 0,
          failedCount: targetIds.length,
          channelPostUrls: [],
          results: [],
          message: err?.message || "Failed executing live 360p upload pipeline test.",
        };
      } finally {
        try {
          if (fs.existsSync(testFilePath)) fs.unlinkSync(testFilePath);
        } catch {}
      }
    }
  } else if (mode === "live_message") {
    if (!botAuthOk) {
      liveTest = {
        executed: false,
        type: "live_message",
        success: false,
        totalTargets: targetIds.length,
        successCount: 0,
        failedCount: targetIds.length,
        channelPostUrls: [],
        results: targetIds.map((chatId) => ({
          targetChat: chatId,
          success: false,
          error: botAuthError || "Unauthorized bot token",
        })),
        message: `Live message test blocked: ${botAuthError || "Bot authentication failed."}`,
      };
    } else {
      const msgResults: Array<{
        targetChat: string;
        channelTitle?: string;
        success: boolean;
        channelPostUrl?: string;
        error?: string;
      }> = [];
      for (const ch of effectiveChannelTargets) {
        const token = (ch as TelegramChannelEntry).botToken || cfg.botToken;
        try {
          const sendRes = await telegramBotApiCall(
            token,
            "sendMessage",
            {
              chat_id: ch.chatId,
              text:
                `<b>FluxLoad Auto-Upload Diagnostic</b>\n` +
                `Bot: @${botUsername}\n` +
                `Default Auto-Upload Quality: <b>${requestedQuality.toUpperCase()}</b>\n` +
                `Delivery Mode: <code>${cfg.uploadDeliveryMode || "smart_10gb"}</code>`,
              parse_mode: "HTML",
              disable_web_page_preview: true,
            },
            cfg.localApiServerUrl,
            6000
          );
          if (sendRes?.ok) {
            const msgId = sendRes.result?.message_id;
            const postUrl =
              ch.chatId.startsWith("@") && msgId
                ? `https://t.me/${ch.chatId.replace("@", "")}/${msgId}`
                : msgId
                ? `https://t.me/c/${ch.chatId.replace("-100", "")}/${msgId}`
                : undefined;
            msgResults.push({
              targetChat: ch.chatId,
              channelTitle: ch.channelTitle,
              success: true,
              channelPostUrl: postUrl,
            });
          } else {
            msgResults.push({
              targetChat: ch.chatId,
              channelTitle: ch.channelTitle,
              success: false,
              error: sendRes?.description || "sendMessage failed",
            });
          }
        } catch (err: any) {
          msgResults.push({
            targetChat: ch.chatId,
            channelTitle: ch.channelTitle,
            success: false,
            error: err?.message || "Network error",
          });
        }
      }
      const okCount = msgResults.filter((r) => r.success).length;
      liveTest = {
        executed: true,
        type: "live_message",
        success: okCount > 0,
        totalTargets: msgResults.length,
        successCount: okCount,
        failedCount: msgResults.length - okCount,
        channelPostUrls: msgResults.map((r) => r.channelPostUrl).filter(Boolean) as string[],
        results: msgResults,
        message:
          okCount > 0
            ? `Broadcast test delivered to ${okCount}/${msgResults.length} channel(s).`
            : msgResults[0]?.error || "Channel broadcast test failed.",
      };
    }
  }

  return safeJson(res, 200, {
    success: true,
    mode,
    testedAt: new Date().toISOString(),
    pingMs,
    botUsername,
    readiness,
    environment: {
      ffmpegReady,
      ytDlpReady,
      deliveryMode: cfg.uploadDeliveryMode || "smart_10gb",
      autoUploadQuality: normalizeAutoDomainQuality(cfg.autoUploadQuality, "360p"),
      botPaused: Boolean(cfg.botPaused),
      autoSend: cfg.autoSend !== false,
      activeQueueCount: telegramQueue.length,
      activeWatcherCount,
    },
    channelChecks,
    liveTest,
  });
});

async function processTelegramBotUpdate(upd: any, cfg: SavedTelegramConfig) {
  const msg = upd?.message;
  const chatId = msg?.chat?.id;
  const rawText = typeof msg?.text === "string" ? msg.text.trim() : "";
  const rawCaption = typeof msg?.caption === "string" ? msg.caption.trim() : "";
  const text = rawText || rawCaption;
  const mediaAttachment = extractIncomingTelegramMediaAttachment(msg);
  if (!chatId || (!text && !mediaAttachment) || !cfg.botToken) return;

  const reply = async (html: string) => {
    try {
      await telegramBotApiCall(
        cfg.botToken,
        "sendMessage",
        { chat_id: chatId, text: html, parse_mode: "HTML", disable_web_page_preview: true },
        cfg.localApiServerUrl,
        6000
      );
    } catch {}
  };

  botCommandListenerState.lastCommandAt = new Date().toISOString();
  botCommandListenerState.handledCount++;

  // Handle direct video / media file sent to bot in Telegram chat -> relay/upload to enabled channels
  if (mediaAttachment) {
    const latestCfg = getSavedTelegramConfig();
    if (latestCfg.botPaused) {
      await reply(`<b>Bot Paused.</b> Send <code>/resume</code> to enable channel video uploads.`);
      return;
    }
    const escapeHtmlStr = (s: string) =>
      String(s || "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
    const targetChannels = getTargetChannelList(latestCfg);
    const formattedSize = mediaAttachment.fileSizeBytes > 0 ? formatBytesCompact(mediaAttachment.fileSizeBytes) : "Telegram Media";
    const baseCaption = mediaAttachment.caption || mediaAttachment.fileName;
    let successCount = 0;
    const links: string[] = [];
    let lastErr = "";

    for (const targetChat of targetChannels) {
      const chEntry = latestCfg.channels?.find((c) => c.chatId.toLowerCase() === targetChat.toLowerCase());
      const chToken = (chEntry?.botToken && chEntry.botToken.trim()) || latestCfg.botToken;
      const chTitle = chEntry?.channelTitle || targetChat;
      const payload: Record<string, any> = {
        chat_id: targetChat,
        [mediaAttachment.payloadField]: mediaAttachment.fileId,
      };
      if (mediaAttachment.method !== "sendVideoNote") {
        payload.caption = formatChannelCaption(
          chEntry?.customCaption,
          escapeHtmlStr(baseCaption),
          undefined,
          escapeHtmlStr(chTitle),
          targetChat,
          formattedSize
        ).slice(0, 1000);
        payload.parse_mode = "HTML";
      }
      if (mediaAttachment.method === "sendVideo") {
        payload.supports_streaming = true;
      }

      const startMs = Date.now();
      try {
        const res = await telegramBotApiCall(
          chToken,
          mediaAttachment.method,
          payload,
          latestCfg.localApiServerUrl,
          12000
        );
        if (res?.ok && res?.result) {
          successCount++;
          const msgId = res.result.message_id;
          const postUrl =
            msgId && targetChat.startsWith("@")
              ? `https://t.me/${targetChat.replace("@", "")}/${msgId}`
              : msgId && targetChat.startsWith("-100")
              ? `https://t.me/c/${targetChat.replace("-100", "")}/${msgId}`
              : "";
          if (postUrl) links.push(postUrl);
          appendTelegramHistory({
            id: `tgh_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
            title: baseCaption,
            filename: mediaAttachment.fileName,
            formattedSize,
            fileSizeBytes: mediaAttachment.fileSizeBytes,
            channelTitle: chTitle,
            targetChat,
            channelPostUrl: postUrl,
            uploadedAt: new Date().toISOString(),
            durationSeconds: Math.max(1, Math.round((Date.now() - startMs) / 1000)),
            status: "completed",
          });
        } else {
          lastErr = String(res?.description || "Channel upload failed");
          appendTelegramHistory({
            id: `tgh_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
            title: baseCaption,
            filename: mediaAttachment.fileName,
            formattedSize,
            fileSizeBytes: mediaAttachment.fileSizeBytes,
            channelTitle: chTitle,
            targetChat,
            uploadedAt: new Date().toISOString(),
            durationSeconds: Math.max(1, Math.round((Date.now() - startMs) / 1000)),
            status: "failed",
            error: lastErr,
          });
        }
      } catch (err: any) {
        lastErr = err?.message || "Network error";
      }
    }

    if (successCount > 0) {
      await reply(
        `Uploaded <b>${escapeHtmlStr(mediaAttachment.fileName)}</b> (${formattedSize}) to <b>${successCount}/${targetChannels.length}</b> channel(s).` +
        (links.length > 0 ? `\n${links.slice(0, 3).join("\n")}` : "")
      );
    } else {
      await reply(
        `Could not upload <b>${escapeHtmlStr(mediaAttachment.fileName)}</b>: ${escapeHtmlStr(lastErr || "Channel permission or token error.")}`
      );
    }
    return;
  }

  const defaultBotQuality = normalizeAutoDomainQuality(cfg.autoUploadQuality, "360p");
  const lower = text.toLowerCase();
  if (lower.startsWith("/start") || lower.startsWith("/help")) {
    await reply(
      `<b>FluxLoad Bot Control</b>\n\n` +
      `Available commands:\n` +
      `/status - View active queue, watchers, and bot state\n` +
      `/channels - List configured broadcast channels\n` +
      `/post &lt;url&gt; - Download (${defaultBotQuality}) &amp; auto-post to channels\n` +
      `/post 360p &lt;url&gt; - Specify quality (360p, 480p, 720p, 1080p, best)\n` +
      `/auto on|off - Toggle auto-post for completed downloads\n` +
      `/pause - Pause automatic Telegram posting &amp; watchers\n` +
      `/resume - Resume automatic Telegram posting\n` +
      `Send any <b>video file</b> or <b>video URL</b> directly to upload &amp; broadcast to all enabled channels.`
    );
  } else if (lower.startsWith("/status")) {
    const latestCfg = getSavedTelegramConfig();
    const activeCount = Array.from(activeTasks.values()).filter((t) => t.status === "downloading" || t.status === "processing").length;
    const watchers = getDomainWatchers();
    const activeWatchers = watchers.filter((w) => w.status === "active").length;
    await reply(
      `<b>FluxLoad System Status</b>\n` +
      `Bot State: <b>${latestCfg.botPaused ? "PAUSED" : "ACTIVE"}</b>\n` +
      `Hosting Mode: <b>${latestCfg.webhookUrl ? "Webhook" : latestCfg.botCommandsPollingEnabled ? "Polling" : "Standby"}</b>\n` +
      `Auto-Post: <b>${latestCfg.autoSend !== false ? "ON" : "OFF"}</b> (Quality: <b>${normalizeAutoDomainQuality(latestCfg.autoUploadQuality, "360p")}</b>)\n` +
      `Active Downloads: <b>${activeCount}</b> | Telegram Queue: <b>${telegramQueue.length}</b>\n` +
      `Domain Watchers: <b>${activeWatchers}/${watchers.length} active</b>`
    );
  } else if (lower.startsWith("/channels")) {
    const list = (cfg.channels || []).map((c, idx) => `${idx + 1}. ${c.chatId} (${c.enabled !== false ? "ON" : "OFF"})`).join("\n");
    await reply(`<b>Configured Channels</b>\n${list || "@FluxLoad"}`);
  } else if (lower.startsWith("/auto")) {
    const latestCfg = getSavedTelegramConfig();
    if (/\boff\b|\bfalse\b|\b0\b/.test(lower)) {
      latestCfg.autoSend = false;
      writeTelegramConfig(latestCfg);
      await reply(`<b>Auto-Post Disabled.</b> Completed downloads will stay local unless manually posted.`);
    } else if (/\bon\b|\btrue\b|\b1\b/.test(lower)) {
      latestCfg.autoSend = true;
      writeTelegramConfig(latestCfg);
      await reply(`<b>Auto-Post Enabled.</b> Default quality: <b>${normalizeAutoDomainQuality(latestCfg.autoUploadQuality, "360p")}</b>.`);
    } else {
      await reply(
        `Auto-Post is currently <b>${latestCfg.autoSend !== false ? "ON" : "OFF"}</b> ` +
        `(Default quality: <b>${normalizeAutoDomainQuality(latestCfg.autoUploadQuality, "360p")}</b>). Use <code>/auto on</code> or <code>/auto off</code>.`
      );
    }
  } else if (lower.startsWith("/pause")) {
    const latestCfg = getSavedTelegramConfig();
    latestCfg.botPaused = true;
    writeTelegramConfig(latestCfg);
    await reply(`<b>Bot Paused.</b> Automatic Telegram uploads &amp; domain watcher downloads are paused.`);
  } else if (lower.startsWith("/resume")) {
    const latestCfg = getSavedTelegramConfig();
    latestCfg.botPaused = false;
    writeTelegramConfig(latestCfg);
    await reply(`<b>Bot Resumed.</b> Automatic downloads and Telegram channel broadcasts are active.`);
  } else {
    const parsedCmd = parseBotUploadCommand(text, defaultBotQuality);
    if (parsedCmd.matched && parsedCmd.url) {
      const taskId = `tgcmd_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      const task = executeDownloadTask(
        taskId,
        parsedCmd.url,
        "video",
        parsedCmd.quality,
        "mp4",
        undefined,
        true,
        { forceTelegramBroadcast: true }
      );
      (task as any).forceTelegramBroadcast = true;
      if (parsedCmd.caption) {
        (task as any).customTelegramCaption = parsedCmd.caption;
      }
      await reply(
        `Started download (<b>${parsedCmd.quality.toUpperCase()}</b>) &amp; bot auto-post task <code>${taskId}</code>. Publishing to channels when ready.`
      );
    } else if (parsedCmd.matched && parsedCmd.missingUrl) {
      await reply(`Send a video URL after /post, e.g. <code>/post 360p https://example.com/video</code>`);
    }
  }
}

// Background Telegram Bot Command Listener (safe getUpdates loop when enabled)
let isBotPollingBusy = false;
setInterval(async () => {
  const cfg = getSavedTelegramConfig();
  if (!cfg.botToken || !cfg.botCommandsPollingEnabled || cfg.webhookUrl) {
    botCommandListenerState.running = false;
    return;
  }
  if (isBotPollingBusy) return;

  isBotPollingBusy = true;
  botCommandListenerState.running = true;
  try {
    botCommandListenerState.lastPollAt = new Date().toISOString();
    const resData = await telegramBotApiCall(
      cfg.botToken,
      "getUpdates",
      {
        offset: botCommandListenerState.lastOffset,
        limit: 10,
        timeout: 0,
        allowed_updates: ["message"],
      },
      cfg.localApiServerUrl,
      5000
    );

    if (!resData.ok) {
      const desc = String(resData.description || "getUpdates failed");
      botCommandListenerState.lastError = desc;
      const lowerDesc = desc.toLowerCase();
      // Auto-stop polling on 409 Conflict or 401/404 invalid token to avoid hammering Telegram
      if (
        resData.error_code === 409 ||
        resData.error_code === 401 ||
        resData.error_code === 404 ||
        lowerDesc.includes("conflict") ||
        lowerDesc.includes("unauthorized")
      ) {
        cfg.botCommandsPollingEnabled = false;
        writeTelegramConfig(cfg);
        botCommandListenerState.running = false;
      }
      return;
    }

    botCommandListenerState.lastError = null;
    const updates = Array.isArray(resData.result) ? resData.result : [];
    if (updates.length > 0) {
      recordBotUsersFromUpdates(updates, "polling");
    }
    for (const upd of updates) {
      if (typeof upd.update_id === "number") {
        botCommandListenerState.lastOffset = Math.max(botCommandListenerState.lastOffset, upd.update_id + 1);
      }
      const summary = summarizeIncomingTelegramUpdate(upd);
      appendTelegramWebhookLog({
        direction: "incoming",
        source: "polling",
        eventType: "polling_message",
        method: summary.method,
        status: "processed",
        chatId: summary.chatId,
        senderLabel: summary.senderLabel,
        messagePreview: summary.messagePreview,
        httpStatus: 200,
        updateId: summary.updateId,
      });
      await processTelegramBotUpdate(upd, cfg);
    }
  } catch (err: any) {
    botCommandListenerState.lastError = err.message || "Polling error";
  } finally {
    isBotPollingBusy = false;
  }
}, 4000);

// Speed Test Endpoints (Ping, Download Throughput, Upload Throughput)
app.get("/api/speedtest/ping", (req, res) => {
  res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate, proxy-revalidate");
  res.setHeader("Pragma", "no-cache");
  res.setHeader("Expires", "0");
  safeJson(res, 200, {
    pong: true,
    serverTime: Date.now(),
    bdixDetected: true,
    serverLocation: "BDIX & High-Speed Cloud Node",
    version: "FluxLoad Pro 3.2",
  });
});

app.get("/api/speedtest/chunk", (req, res) => {
  const sizeMb = Math.min(Math.max(parseInt(req.query.size as string, 10) || 8, 1), 25);
  const totalBytes = sizeMb * 1024 * 1024;
  res.setHeader("Content-Type", "application/octet-stream");
  res.setHeader("Content-Length", totalBytes.toString());
  res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate, proxy-revalidate");
  res.setHeader("Pragma", "no-cache");
  res.setHeader("Expires", "0");

  const chunkSize = 64 * 1024;
  const chunkBuffer = Buffer.alloc(chunkSize, 0x42);
  let bytesWritten = 0;

  function writeNext() {
    while (bytesWritten < totalBytes) {
      const remaining = totalBytes - bytesWritten;
      const currentChunk = remaining < chunkSize ? chunkBuffer.subarray(0, remaining) : chunkBuffer;
      bytesWritten += currentChunk.length;
      const canContinue = res.write(currentChunk);
      if (!canContinue) {
        res.once("drain", writeNext);
        return;
      }
    }
    res.end();
  }

  writeNext();
});

app.post("/api/speedtest/upload", (req, res) => {
  let receivedBytes = 0;
  req.on("data", (chunk) => {
    receivedBytes += chunk.length;
  });
  req.on("end", () => {
    safeJson(res, 200, {
      receivedBytes,
      receivedMb: (receivedBytes / (1024 * 1024)).toFixed(2),
      timestamp: Date.now(),
    });
  });
  req.on("error", (err) => {
    safeJson(res, 500, { error: err.message });
  });
});

// ==============================================================
// WEBSITE ADS & SPONSOR MANAGER API
// ==============================================================
const WEBSITE_ADS_CONFIG_PATH = path.join(process.cwd(), "website_ads_config.json");

function getWebsiteAdsConfig(): WebsiteAdsConfig {
  if (fs.existsSync(WEBSITE_ADS_CONFIG_PATH)) {
    try {
      const raw = fs.readFileSync(WEBSITE_ADS_CONFIG_PATH, "utf-8");
      const parsed = JSON.parse(raw);
      return normalizeWebsiteAdsConfig(parsed);
    } catch {}
  }
  return createDefaultWebsiteAdsConfig();
}

function saveWebsiteAdsConfig(cfg: WebsiteAdsConfig): WebsiteAdsConfig {
  const normalized = normalizeWebsiteAdsConfig({ ...cfg, updatedAt: new Date().toISOString() }, cfg);
  try {
    fs.writeFileSync(WEBSITE_ADS_CONFIG_PATH, JSON.stringify(normalized, null, 2), "utf-8");
  } catch (err) {
    console.warn("[Website Ads] Config write failed:", err);
  }
  return normalized;
}

app.get("/api/ads/config", (_req, res) => {
  const config = getWebsiteAdsConfig();
  return safeJson(res, 200, {
    success: true,
    config,
    summary: computeAdsSummary(config),
  });
});

app.post("/api/ads/config", (req, res) => {
  const current = getWebsiteAdsConfig();
  const body = req.body || {};
  const merged = normalizeWebsiteAdsConfig(
    {
      globalEnabled: body.globalEnabled,
      showPlaceholdersWhenEmpty: body.showPlaceholdersWhenEmpty,
      slots: body.slots,
    },
    current
  );
  // Preserve real server-tracked counters unless explicitly reset via /reset-stats
  for (const id of AD_PLACEMENT_IDS) {
    merged.slots[id].impressions = current.slots[id].impressions;
    merged.slots[id].clicks = current.slots[id].clicks;
  }
  const saved = saveWebsiteAdsConfig(merged);
  return safeJson(res, 200, {
    success: true,
    config: saved,
    summary: computeAdsSummary(saved),
  });
});

app.post("/api/ads/:slotId/event", (req, res) => {
  const slotId = String(req.params.slotId || "") as AdPlacementId;
  if (!AD_PLACEMENT_IDS.includes(slotId)) {
    return safeJson(res, 400, { error: "Invalid ad placement ID." });
  }
  const type = req.body?.type;
  if (type !== "impression" && type !== "click") {
    return safeJson(res, 400, { error: "Event type must be 'impression' or 'click'." });
  }
  const current = getWebsiteAdsConfig();
  if (type === "impression") {
    current.slots[slotId].impressions += 1;
  } else {
    current.slots[slotId].clicks += 1;
  }
  const saved = saveWebsiteAdsConfig(current);
  return safeJson(res, 200, {
    success: true,
    slotId,
    impressions: saved.slots[slotId].impressions,
    clicks: saved.slots[slotId].clicks,
    summary: computeAdsSummary(saved),
  });
});

app.post("/api/ads/:slotId/reset-stats", (req, res) => {
  const slotId = String(req.params.slotId || "");
  const current = getWebsiteAdsConfig();
  if (slotId === "all") {
    for (const id of AD_PLACEMENT_IDS) {
      current.slots[id].impressions = 0;
      current.slots[id].clicks = 0;
    }
  } else if (AD_PLACEMENT_IDS.includes(slotId as AdPlacementId)) {
    current.slots[slotId as AdPlacementId].impressions = 0;
    current.slots[slotId as AdPlacementId].clicks = 0;
  } else {
    return safeJson(res, 400, { error: "Invalid ad placement ID." });
  }
  const saved = saveWebsiteAdsConfig(current);
  return safeJson(res, 200, {
    success: true,
    config: saved,
    summary: computeAdsSummary(saved),
  });
});

// ==============================================================
// DIRECT CDN LINK MODE (0 MB server video bandwidth when supported)
// ==============================================================
app.post("/api/direct-link", async (req, res) => {
  const { url: rawUrl, type = "video", quality = "360p" } = req.body || {};
  if (!rawUrl || typeof rawUrl !== "string") {
    return safeJson(res, 400, { eligible: false, error: "Valid video URL is required." });
  }
  const normalized = extractAndNormalizeUrl(rawUrl);
  if (!normalized) {
    return safeJson(res, 400, { eligible: false, error: "Valid video URL is required." });
  }
  const targetUrl = await resolveCanonicalUrl(normalized);
  if (isProhibitedOrTestVideo("", targetUrl)) {
    return safeJson(res, 400, { eligible: false, error: "This video URL is not allowed." });
  }

  const cookieArgs = getCookieArgs(targetUrl);
  const args = [
    "--dump-single-json",
    "--no-playlist",
    "--no-warnings",
    "--skip-download",
    ...cookieArgs,
    "--",
    targetUrl,
  ];

  const extractPromise = new Promise<{ ok: boolean; json?: any; error?: string }>((resolve) => {
    let settled = false;
    const finish = (val: { ok: boolean; json?: any; error?: string }) => {
      if (settled) return;
      settled = true;
      resolve(val);
    };

    const child = spawn(resolvedYtDlpPath, args, {
      stdio: ["ignore", "pipe", "pipe"],
    });
    const timer = setTimeout(() => {
      try { child.kill("SIGKILL"); } catch {}
      finish({ ok: false, error: "Direct link extraction timed out." });
    }, 20000);

    let stdout = "";
    let stderr = "";
    child.stdout?.on("data", (chunk) => {
      stdout += chunk.toString();
      if (stdout.length > 8 * 1024 * 1024) {
        try { child.kill("SIGKILL"); } catch {}
        clearTimeout(timer);
        finish({ ok: false, error: "Metadata response too large." });
      }
    });
    child.stderr?.on("data", (chunk) => {
      stderr += chunk.toString();
    });
    child.on("error", (err) => {
      clearTimeout(timer);
      finish({ ok: false, error: err.message || "Failed to execute yt-dlp." });
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (code !== 0 || !stdout.trim()) {
        finish({
          ok: false,
          error: (stderr || "Could not inspect this URL for direct CDN streaming.").trim().slice(0, 240),
        });
        return;
      }
      try {
        const parsed = JSON.parse(stdout.trim());
        finish({ ok: true, json: parsed });
      } catch {
        finish({ ok: false, error: "Could not parse extractor metadata." });
      }
    });
  });

  const result = await extractPromise;
  if (!result.ok || !result.json) {
    return safeJson(res, 200, {
      success: true,
      eligible: false,
      reason: result.error || "Direct CDN link unavailable; use standard server download.",
    });
  }

  const info = result.json;
  const picked = pickDirectProgressiveFormat({
    formats: Array.isArray(info.formats) ? info.formats : [],
    type: type === "audio" ? "audio" : "video",
    quality: String(quality || "360p"),
    fallbackUrl: typeof info.url === "string" ? info.url : undefined,
    fallbackExt: typeof info.ext === "string" ? info.ext : undefined,
  });

  if (!picked.eligible || !picked.candidate) {
    return safeJson(res, 200, {
      success: true,
      eligible: false,
      title: info.title || "",
      reason: picked.reason,
    });
  }

  return safeJson(res, 200, {
    success: true,
    eligible: true,
    directUrl: picked.candidate.directUrl,
    title: info.title || "video",
    ext: picked.candidate.ext,
    qualityLabel: picked.candidate.qualityLabel,
    filesize: picked.candidate.filesize,
    reason: picked.reason,
  });
});

async function startServer() {
  const distPath = path.join(process.cwd(), "dist");
  const hasDist = fs.existsSync(path.join(distPath, "index.html"));
  const isProduction = process.env.NODE_ENV === "production";

  // Prioritize serving compiled production assets from dist/
  if (isProduction && hasDist) {
    console.log(`[FluxLoad Server] Serving optimized production build from ${distPath}`);
    app.use(express.static(distPath));
    app.use((req, res) => {
      if (req.path.startsWith("/api/")) {
        return res.status(404).json({ error: "API endpoint not found" });
      }
      res.sendFile(path.join(distPath, "index.html"));
    });
  } else {
    console.log("[FluxLoad Server] Starting Vite development middleware mode...");
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
        allowedHosts: true,
      },
      appType: "spa",
    });
    app.use(vite.middlewares);
  }

  const server = app.listen(PORT, "0.0.0.0", () => {
    console.log(`FluxLoad server running on http://localhost:${PORT}`);
  });

  // Keep-alive timeouts tuned for Cloud Run reverse proxy & long downloads
  server.keepAliveTimeout = 120000;
  server.headersTimeout = 125000;
  server.requestTimeout = 0;

  // Run dependency verification and yt-dlp check in background so HTTP server is ready instantly
  setTimeout(async () => {
    try {
      await initYtDlp();
    } catch (e) {
      console.warn("Background initYtDlp warning:", e);
    }
    try {
      verifyDependencies();
    } catch (e) {
      console.warn("Background verifyDependencies warning:", e);
    }
  }, 100);

  // Periodically auto-retry transient network-failed uploads when bot is unpaused
  setInterval(() => {
    const cfg = getSavedTelegramConfig();
    if (!cfg.botToken || cfg.botPaused) return;
    replayPendingTelegramRetries({ reason: "auto_interval", includeAuthBlocked: false }).catch(() => {});
  }, 60 * 1000);
}

startServer();
