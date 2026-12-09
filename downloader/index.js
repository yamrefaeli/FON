const express = require('express');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile, spawn } = require('child_process');
const execFileP = require('util').promisify(execFile);

const app = express();
app.use(express.json({ limit: '1mb' }));

const PORT = Number(process.env.PORT) || 10000;
const SECRET = String(process.env.DOWNLOADER_SECRET || '').trim();
const POT_BASE_URL = String(process.env.POT_BASE_URL || 'http://127.0.0.1:4416').trim().replace(/\/+$/, '');
const ENABLE_WARP = String(process.env.ENABLE_WARP || '').toLowerCase() === 'true';
const USER_PROXY_URL = String(process.env.YTDLP_PROXY || '').trim();
const WARP_PROXY = USER_PROXY_URL || (ENABLE_WARP ? 'http://127.0.0.1:8118' : '');
const JOBS_ROOT = path.join(os.tmpdir(), 'fon_jobs');
const LIVE_COOKIES_PATH = path.join(os.tmpdir(), 'yt_cookies_live.txt');
const ENV_COOKIES_PATH = path.join(os.tmpdir(), 'yt_cookies.txt');
fs.mkdirSync(JOBS_ROOT, { recursive: true });

const YTDLP = process.env.YTDLP_BIN || '/opt/venv/bin/yt-dlp';
const PIP = '/opt/venv/bin/pip';
const FFMPEG = process.env.FFMPEG_BIN || 'ffmpeg';
const FFPROBE = process.env.FFPROBE_BIN || 'ffprobe';
const MAX_CONCURRENT_JOBS = 2;
const MAX_DAILY_DOWNLOADS = Math.max(1, Number(process.env.MAX_DAILY_DOWNLOADS) || 50);
const JOB_TTL_MS = 20 * 60 * 1000;
const JOB_STALL_TIMEOUT_MS = 6 * 60 * 1000;
const JOB_MAX_LIFETIME_MS = 90 * 60 * 1000;
const ytdlpEnv = { ...process.env, PYTHONUNBUFFERED: '1', YT_DLP_POT_PROVIDER_URL: POT_BASE_URL };

const PHASE_HE = {
  starting: 'מתחיל הורדה',
  downloading: 'מוריד קובץ',
  converting: 'ממיר קובץ',
  splitting: 'מפצל לחלקים',
  ready: 'מוכן',
  error: 'שגיאה'
};

function getIsraelDateKey(date = new Date()) {
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jerusalem' }).format(date);
  } catch (e) {
    return date.toISOString().slice(0, 10);
  }
}

const dailyQuota = {
  day: getIsraelDateKey(),
  count: 0,
  videoIds: new Set()
};

function syncDailyQuotaDay() {
  const today = getIsraelDateKey();
  if (dailyQuota.day !== today) {
    dailyQuota.day = today;
    dailyQuota.count = 0;
    dailyQuota.videoIds.clear();
  }
  return dailyQuota;
}

function extractYtVideoId(url) {
  const s = String(url || '').trim();
  if (!isYouTubeUrl(s)) return '';
  const m = /(?:v=|youtu\.be\/|\/embed\/|\/shorts\/|\/live\/)([a-zA-Z0-9_-]{11})/.exec(s);
  return m ? m[1] : s.slice(0, 120);
}

function checkYouTubeDailyQuota(url) {
  const q = syncDailyQuotaDay();
  if (!isYouTubeUrl(url)) {
    return { allowed: true, day: q.day, used: q.count, limit: MAX_DAILY_DOWNLOADS, remaining: Math.max(0, MAX_DAILY_DOWNLOADS - q.count) };
  }
  const vid = extractYtVideoId(url);
  if (vid && q.videoIds.has(vid)) {
    return { allowed: true, alreadyCounted: true, vid, day: q.day, used: q.count, limit: MAX_DAILY_DOWNLOADS, remaining: Math.max(0, MAX_DAILY_DOWNLOADS - q.count) };
  }
  const allowed = q.count < MAX_DAILY_DOWNLOADS;
  return { allowed, alreadyCounted: false, vid, day: q.day, used: q.count, limit: MAX_DAILY_DOWNLOADS, remaining: Math.max(0, MAX_DAILY_DOWNLOADS - q.count) };
}

function recordYouTubeDownload(url) {
  const q = syncDailyQuotaDay();
  if (!isYouTubeUrl(url)) return q;
  const vid = extractYtVideoId(url);
  if (vid && q.videoIds.has(vid)) return q;
  if (vid) q.videoIds.add(vid);
  q.count++;
  return q;
}

function getDailyQuotaSnapshot() {
  const q = syncDailyQuotaDay();
  return {
    day: q.day,
    used: q.count,
    limit: MAX_DAILY_DOWNLOADS,
    remaining: Math.max(0, MAX_DAILY_DOWNLOADS - q.count)
  };
}

function translateYtDlpErrorHe(raw) {
  const s = String(raw || '');
  if (/DAILY_LIMIT_REACHED|מגבלת\s*\d+\s*ההורדות\s*היומית/i.test(s)) {
    return `הגעת למגבלת ${MAX_DAILY_DOWNLOADS} ההורדות היומית מיוטיוב לשמירה על החשבון מפני חסימה. ניתן להמשיך להוריד מחר.`;
  }
  if (/sign in to confirm you.?re not a bot|login_required/i.test(s)) {
    return 'יוטיוב דורש אימות לחיבור משרת ענן (יש לעדכן עוגיות יוטיוב בדף הניהול או להשתמש במקור חלופי)';
  }
  if (/sign in to confirm your age|age.?restricted/i.test(s)) {
    return 'הסרטון מוגבל בגיל ודורש חשבון יוטיוב מאומת';
  }
  if (/private video/i.test(s)) {
    return 'הסרטון פרטי ואינו זמין להורדה';
  }
  if (/video unavailable|this video is not available/i.test(s)) {
    return 'הסרטון אינו זמין ביוטיוב';
  }
  return 'ההורדה נכשלה מהשרת המקורי';
}

const jobs = new Map();
const safeFilename = name => (String(name || 'media').replace(/[\\/:*?"<>|\x00-\x1f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 90) || 'media');

function checkAuth(req, res, next) {
  if (!SECRET) return next();
  const provided = String(req.get('x-downloader-secret') || req.query.secret || '').trim();
  if (provided !== SECRET) return res.status(403).json({ ok: false, error: 'אין הרשאה' });
  next();
}

const AUTH_COOKIE_NAMES = new Set(['SID', 'HSID', 'SSID', 'SAPISID', '__Secure-1PSID', '__Secure-3PSID', 'LOGIN_INFO']);

function normalizeNetscapeCookies(raw) {
  let txt = String(raw || '').trim();
  if (!txt) return { text: '', lines: 0, hasAuthCookies: false };
  if (!txt.includes('\n') && txt.includes('\\n')) txt = txt.replace(/\\n/g, '\n');
  txt = txt.replace(/\r\n/g, '\n');
  const rawLines = txt.split('\n');
  let validCount = 0;
  let hasAuthCookies = false;
  for (const l of rawLines) {
    const t = l.trim();
    if (!t || (t.startsWith('#') && !t.startsWith('#HttpOnly_'))) continue;
    const cols = t.split('\t');
    if (cols.length >= 6) {
      validCount++;
      const name = String(cols[5] || '').trim();
      if (AUTH_COOKIE_NAMES.has(name)) hasAuthCookies = true;
    }
  }
  if (!validCount) return { text: '', lines: 0, hasAuthCookies: false };
  if (!/^# Netscape HTTP Cookie File/i.test(txt)) {
    txt = '# Netscape HTTP Cookie File\n' + txt;
  }
  return { text: txt + (txt.endsWith('\n') ? '' : '\n'), lines: validCount, hasAuthCookies };
}

function getCookiesStatus() {
  if (fs.existsSync(LIVE_COOKIES_PATH)) {
    try {
      const parsed = normalizeNetscapeCookies(fs.readFileSync(LIVE_COOKIES_PATH, 'utf8'));
      if (parsed.lines > 0) return { configured: true, lines: parsed.lines, hasAuthCookies: parsed.hasAuthCookies, source: 'admin', text: parsed.text, path: LIVE_COOKIES_PATH };
    } catch (e) {}
  }
  const envTxt = String(process.env.YTDLP_COOKIES_TXT || '').trim();
  if (envTxt) {
    const parsed = normalizeNetscapeCookies(envTxt);
    if (parsed.lines > 0) return { configured: true, lines: parsed.lines, hasAuthCookies: parsed.hasAuthCookies, source: 'env_txt', text: parsed.text, path: ENV_COOKIES_PATH };
  }
  const b64 = String(process.env.YTDLP_COOKIES_B64 || '').trim();
  if (b64) {
    try {
      const parsed = normalizeNetscapeCookies(Buffer.from(b64, 'base64').toString('utf8'));
      if (parsed.lines > 0) return { configured: true, lines: parsed.lines, hasAuthCookies: parsed.hasAuthCookies, source: 'env_b64', text: parsed.text, path: ENV_COOKIES_PATH };
    } catch (e) {}
  }
  return { configured: false, lines: 0, hasAuthCookies: false, source: 'none', text: '', path: '' };
}

let cookiesInvalidatedAt = 0;
let cookiesWarning = '';

function markCookiesInvalid(reason = '') {
  cookiesInvalidatedAt = Date.now();
  cookiesWarning = reason || 'עוגיות היוטיוב פגו תוקף או סובבו ע״י גוגל — עובר למצב ללא עוגיות + מקורות גיבוי';
  healthState.cookies_valid = false;
  healthState.cookies_warning = cookiesWarning;
}

function clearCookiesInvalid() {
  cookiesInvalidatedAt = 0;
  cookiesWarning = '';
  healthState.cookies_valid = true;
  healthState.cookies_warning = '';
}

function isCookiesError(msg) {
  const s = String(msg || '');
  return /cookies are no longer valid|rotated in the browser|sign in to confirm you.?re not a bot|login_required/i.test(s);
}

function isYouTubeUrl(url) {
  return /(?:youtube\.com|youtu\.be|music\.youtube\.com)/i.test(String(url || ''));
}

function isTelegramUrl(url) {
  return /(?:^https?:\/\/)?(?:www\.)?(?:t\.me|telegram\.me|telegram\.dog)\//i.test(String(url || ''));
}

async function extractTelegramDirectMedia(url) {
  try {
    const clean = String(url || '').trim();
    const m = /(?:t\.me|telegram\.me|telegram\.dog)\/(?:s\/)?([a-zA-Z0-9_]{3,64})\/(\d+)/i.exec(clean);
    if (!m) return null;
    const channel = m[1];
    const postId = m[2];
    const candidates = [
      `https://t.me/${channel}/${postId}?embed=1&single=1`,
      `https://t.me/s/${channel}/${postId}`
    ];
    for (const target of candidates) {
      try {
        const r = await fetch(target, {
          headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131.0.0.0 Safari/537.36' },
          signal: AbortSignal.timeout(9000)
        });
        if (!r.ok) continue;
        const html = await r.text();
        const decode = s => String(s || '').replace(/&amp;/g, '&').replace(/&#039;/g, "'").replace(/&quot;/g, '"');
        const vidM = /<video[^>]+src=["'](https?:\/\/[^"']+)["']/i.exec(html) || /<source[^>]+src=["'](https?:\/\/[^"']+)["']/i.exec(html);
        const audM = /<audio[^>]+src=["'](https?:\/\/[^"']+)["']/i.exec(html) || /data-audio-src=["'](https?:\/\/[^"']+)["']/i.exec(html);
        const mediaUrl = decode((vidM && vidM[1]) || (audM && audM[1]) || '');
        if (!mediaUrl) continue;
        const titleM = /<div class="tgme_widget_message_text[^"]*"[^>]*>([\s\S]*?)<\/div>/i.exec(html)
          || /<meta property="og:description" content="([^"]+)"/i.exec(html)
          || /<meta property="og:title" content="([^"]+)"/i.exec(html);
        const rawFull = titleM
          ? decode(titleM[1].replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, ' ').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim())
          : '';
        const rawTitle = rawFull.replace(/\s+/g, ' ').trim() || `${channel}_${postId}`;
        const timeM = /<time[^>]+datetime="([^"]+)"/i.exec(html);
        return {
          mediaUrl,
          isVideo: !!vidM,
          title: safeFilename(rawTitle.slice(0, 80) || `${channel}_${postId}`),
          description: rawFull.slice(0, 2500),
          uploader: `@${channel}`,
          uploadDate: timeM ? timeM[1] : '',
          ext: vidM ? 'mp4' : 'ogg'
        };
      } catch (e) {}
    }
    return null;
  } catch (e) {
    return null;
  }
}

let invidiousCache = { list: [], fetchedAt: 0 };
async function getHealthyInvidiousInstances() {
  const envCustom = String(process.env.INVIDIOUS_INSTANCES || '').split(',').map(s => s.trim().replace(/\/+$/, '')).filter(Boolean);
  if (envCustom.length) return envCustom;
  if (invidiousCache.list.length && Date.now() - invidiousCache.fetchedAt < 30 * 60 * 1000) {
    return invidiousCache.list;
  }
  try {
    const r = await fetch('https://api.invidious.io/instances.json?sort_by=type,users', {
      headers: { 'User-Agent': 'FON-Downloader/2.0', Accept: 'application/json' },
      signal: AbortSignal.timeout(6000)
    });
    if (r.ok) {
      const arr = await r.json().catch(() => []);
      const picked = [];
      for (const item of (Array.isArray(arr) ? arr : [])) {
        const host = Array.isArray(item) ? item[0] : '';
        const meta = Array.isArray(item) ? item[1] : null;
        if (host && meta && meta.type === 'https' && meta.api === true && meta.uri) {
          picked.push(String(meta.uri).replace(/\/+$/, ''));
          if (picked.length >= 6) break;
        }
      }
      if (picked.length) {
        invidiousCache = { list: picked, fetchedAt: Date.now() };
        return picked;
      }
    }
  } catch (e) {}
  return ['https://inv.nadeko.net', 'https://invidious.nerdvpn.de', 'https://yewtu.be'];
}

async function resolveViaCobaltOrInvidious(url, mode = 'audio', quality = '480') {
  const cobaltEp = String(process.env.COBALT_API_URL || '').trim();
  if (cobaltEp) {
    try {
      const r = await fetch(cobaltEp, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'User-Agent': 'FON-Downloader/2.0' },
        body: JSON.stringify({
          url,
          downloadMode: mode === 'video' ? 'auto' : 'audio',
          videoQuality: String(quality || '480'),
          audioFormat: 'mp3'
        }),
        signal: AbortSignal.timeout(9000)
      });
      if (r.ok) {
        const j = await r.json().catch(() => null);
        if (j && j.url) {
          return {
            ok: true,
            strategy: 'mirror:cobalt',
            title: j.filename || '',
            durationSec: 0,
            streamUrl: j.url,
            ext: mode === 'video' ? 'mp4' : 'mp3',
            mimeType: mode === 'video' ? 'video/mp4' : 'audio/mpeg',
            webpageUrl: url
          };
        }
      }
    } catch (e) {}
  }

  const vid = extractYtVideoId(url);
  if (!vid || vid.length !== 11) return null;
  const instances = await getHealthyInvidiousInstances();
  for (const base of instances.slice(0, 4)) {
    try {
      const r = await fetch(`${base}/api/v1/videos/${encodeURIComponent(vid)}?local=true`, {
        headers: { 'User-Agent': 'FON-Downloader/2.0', Accept: 'application/json' },
        signal: AbortSignal.timeout(6500)
      });
      if (!r.ok) continue;
      const j = await r.json().catch(() => null);
      if (!j) continue;
      if (mode === 'audio') {
        const af = (j.adaptiveFormats || [])
          .filter(f => f && f.url && String(f.type || '').startsWith('audio/'))
          .sort((a, b) => (Number(b.bitrate) || 0) - (Number(a.bitrate) || 0));
        if (af[0] && af[0].url) {
          const streamUrl = af[0].url.startsWith('/') ? `${base}${af[0].url}` : af[0].url;
          return {
            ok: true,
            strategy: `mirror:invidious:${new URL(base).hostname}`,
            title: j.title || '',
            durationSec: Math.round(Number(j.lengthSeconds) || 0),
            streamUrl,
            ext: String(af[0].container || 'm4a'),
            mimeType: 'audio/mp4',
            webpageUrl: url
          };
        }
      } else {
        const targetH = Number(quality) || 480;
        const fmts = (j.formatStreams || [])
          .filter(f => f && f.url && String(f.container || '').includes('mp4'))
          .sort((a, b) => {
            const ah = parseInt(String(a.resolution || a.qualityLabel || '360'), 10) || 360;
            const bh = parseInt(String(b.resolution || b.qualityLabel || '360'), 10) || 360;
            return Math.abs(ah - targetH) - Math.abs(bh - targetH);
          });
        if (fmts[0] && fmts[0].url) {
          const streamUrl = fmts[0].url.startsWith('/') ? `${base}${fmts[0].url}` : fmts[0].url;
          return {
            ok: true,
            strategy: `mirror:invidious:${new URL(base).hostname}`,
            title: j.title || '',
            durationSec: Math.round(Number(j.lengthSeconds) || 0),
            streamUrl,
            ext: 'mp4',
            mimeType: 'video/mp4',
            webpageUrl: url
          };
        }
      }
    } catch (e) {}
  }
  return null;
}

async function resolveAudiusFallback(title) {
  try {
    const r = await fetch(`https://api.audius.co/v1/tracks/search?query=${encodeURIComponent(title)}&limit=3`, {
      headers: { Accept: 'application/json', 'User-Agent': 'FON-Downloader/2.0' },
      signal: AbortSignal.timeout(7000)
    });
    if (!r.ok) return null;
    const j = await r.json().catch(() => null);
    const track = (j && Array.isArray(j.data) && j.data.find(t => t && t.id && (Number(t.duration) || 0) >= 45)) || (j && j.data && j.data[0]);
    if (!track || !track.id) return null;
    return {
      ok: true,
      strategy: 'fallback:audius',
      fallbackSource: 'audius',
      title: track.title || title,
      durationSec: Math.round(Number(track.duration) || 0),
      streamUrl: `https://api.audius.co/v1/tracks/${encodeURIComponent(track.id)}/stream`,
      ext: 'mp3',
      mimeType: 'audio/mpeg',
      webpageUrl: track.permalink ? `https://audius.co${track.permalink}` : ''
    };
  } catch (e) {
    return null;
  }
}

async function resolveInternetArchiveFallback(title, mode = 'audio') {
  try {
    const mt = mode === 'video' ? 'movies' : 'audio';
    const q = `mediatype:(${mt}) AND title:(${String(title).replace(/["()]/g, ' ').trim()})`;
    const r = await fetch(`https://archive.org/advancedsearch.php?q=${encodeURIComponent(q)}&fl[]=identifier&fl[]=title&rows=3&output=json`, {
      headers: { Accept: 'application/json', 'User-Agent': 'FON-Downloader/2.0' },
      signal: AbortSignal.timeout(7000)
    });
    if (!r.ok) return null;
    const j = await r.json().catch(() => null);
    const docs = (j && j.response && j.response.docs) || [];
    for (const d of docs.slice(0, 2)) {
      if (!d || !d.identifier) continue;
      const mr = await fetch(`https://archive.org/metadata/${encodeURIComponent(d.identifier)}`, {
        headers: { Accept: 'application/json', 'User-Agent': 'FON-Downloader/2.0' },
        signal: AbortSignal.timeout(6500)
      });
      if (!mr.ok) continue;
      const mj = await mr.json().catch(() => null);
      const files = (mj && Array.isArray(mj.files)) ? mj.files : [];
      const wantedRe = mode === 'video' ? /\.mp4$/i : /\.(mp3|m4a|ogg)$/i;
      const hit = files.find(f => f && f.name && wantedRe.test(f.name) && Number(f.size || 0) > 20000 && Number(f.size || 0) < 180 * 1024 * 1024);
      if (hit) {
        return {
          ok: true,
          strategy: 'fallback:archive_org',
          fallbackSource: 'archive_org',
          title: d.title || title,
          durationSec: Math.round(Number(hit.length) || 0),
          streamUrl: `https://archive.org/download/${encodeURIComponent(d.identifier)}/${encodeURIComponent(hit.name)}`,
          ext: mode === 'video' ? 'mp4' : 'mp3',
          mimeType: mode === 'video' ? 'video/mp4' : 'audio/mpeg',
          webpageUrl: `https://archive.org/details/${encodeURIComponent(d.identifier)}`
        };
      }
    }
    return null;
  } catch (e) {
    return null;
  }
}

async function downloadDirectStreamToFile(streamUrl, outPath, job, headers = {}) {
  const r = await fetch(streamUrl, {
    headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131.0.0.0 Safari/537.36', ...headers },
    redirect: 'follow',
    signal: AbortSignal.timeout(10 * 60 * 1000)
  });
  if (!r.ok || !r.body) throw new Error(`HTTP ${r.status}`);
  const totalBytes = Number(r.headers.get('content-length') || 0) || null;
  if (job && totalBytes) job.totalBytesEst = totalBytes;
  const ws = fs.createWriteStream(outPath);
  const reader = r.body.getReader();
  let got = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      got += value.length;
      if (job) {
        job.downloadedBytes = got;
        job.lastActivityAt = Date.now();
        if (totalBytes) job.percent = Math.min(99, Math.round((got / totalBytes) * 100));
      }
      if (!ws.write(value)) await new Promise(res => ws.once('drain', res));
    }
  } finally {
    await new Promise(res => ws.end(res));
  }
  if (got < 2048) throw new Error('downloaded stream empty');
  return got;
}

async function fetchYouTubeOEmbedTitle(url) {
  try {
    const u = `https://www.youtube.com/oembed?url=${encodeURIComponent(url)}&format=json`;
    const r = await fetch(u, { signal: AbortSignal.timeout(5000) });
    if (!r.ok) return '';
    const j = await r.json().catch(() => null);
    if (!j || !j.title) return '';
    const clean = String(j.title)
      .replace(/\s*[\(\[](?:official\s*(?:music\s*)?video|official\s*audio|lyric\s*video|lyrics|hd|4k|קליפ\s*רשמי|הקליפ\s*הרשמי|מילים)[\)\]]/gi, '')
      .replace(/\s+/g, ' ')
      .trim();
    return clean;
  } catch (e) {
    return '';
  }
}

function getCookiesArgs(allowCookies = true) {
  if (!allowCookies) return [];
  const st = getCookiesStatus();
  if (!st.configured || !st.text) return [];
  try {
    if (st.path === ENV_COOKIES_PATH) {
      fs.writeFileSync(ENV_COOKIES_PATH, st.text, { mode: 0o600 });
    }
    return ['--cookies', st.path];
  } catch (e) {}
  return [];
}

function baseYtDlpArgs(extraClientArgs = null, useProxy = false, allowCookies = true) {
  const cookiesArgs = getCookiesArgs(allowCookies);
  const args = [
    '--no-playlist',
    '--no-warnings',
    '--no-check-certificates',
    '--force-ipv4',
    '--concurrent-fragments', '1',
    '--js-runtimes', 'node',
    '--extractor-args', `youtubepot-bgutilhttp:base_url=${POT_BASE_URL}`
  ];
  if (extraClientArgs) {
    args.push('--extractor-args', extraClientArgs);
  }
  if (cookiesArgs.length) {
    args.push('--sleep-requests', '1.5');
  }
  if (useProxy && WARP_PROXY) {
    args.push('--proxy', WARP_PROXY);
  }
  return [...args, ...cookiesArgs];
}

function formatSelector(mode, quality) {
  if (mode === 'audio') {
    return 'bestaudio[ext=m4a]/bestaudio[ext=webm]/bestaudio/best';
  }
  const q = [360, 480, 720, 1080].includes(Number(quality)) ? Number(quality) : 480;
  return `bestvideo*[height<=${q}][ext=mp4]+bestaudio[ext=m4a]/bestvideo*[height<=${q}]+bestaudio/best[height<=${q}]/best`;
}

function sortArgsForMode(mode, quality) {
  if (mode !== 'video') return [];
  const q = [360, 480, 720, 1080].includes(Number(quality)) ? Number(quality) : 480;
  return ['-S', `res:${q},ext:mp4:m4a`];
}

async function pingPotServer() {
  try {
    const r = await fetch(`${POT_BASE_URL}/ping`, { signal: AbortSignal.timeout(2500) });
    if (!r.ok) return { ok: false };
    const j = await r.json().catch(() => ({}));
    return { ok: true, version: j.version || '' };
  } catch (e) {
    return { ok: false, error: e.message };
  }
}

async function ensurePotReady(maxWaitMs = 24000) {
  if (healthState.pot_server_ok) return true;
  const waitMs = process.uptime() < 45 ? Math.max(maxWaitMs, 24000) : Math.min(maxWaitMs, 5000);
  const deadline = Date.now() + waitMs;
  while (Date.now() < deadline) {
    const ping = await pingPotServer();
    if (ping.ok) {
      healthState.pot_server_ok = true;
      healthState.pot_version = ping.version || healthState.pot_version || '';
      return true;
    }
    await new Promise(r => setTimeout(r, 600));
  }
  return false;
}

const healthState = {
  ready: false,
  ytdlp_version: '',
  ffmpeg: false,
  pot_server_ok: false,
  pot_version: '',
  warp_ok: false,
  warp_ip: '',
  warp_status: '',
  proxy_configured: !!USER_PROXY_URL,
  cookies_configured: false,
  has_auth_cookies: false,
  cookies_valid: true,
  cookies_warning: '',
  cookies_lines: 0,
  checked_at: 0
};

async function probeWarp() {
  if (!WARP_PROXY) {
    healthState.warp_ok = false;
    healthState.warp_ip = '';
    healthState.warp_status = 'disabled';
    return { ok: false, ip: '', status: 'disabled', proxy_configured: !!USER_PROXY_URL };
  }
  try {
    const { stdout } = await execFileP('curl', [
      '-sf', '--max-time', '6', '--proxy', WARP_PROXY, 'https://www.cloudflare.com/cdn-cgi/trace'
    ], { timeout: 7500 });
    const warpMatch = /^warp=(.+)$/m.exec(stdout);
    const ipMatch = /^ip=(.+)$/m.exec(stdout);
    const warpVal = warpMatch ? warpMatch[1].trim() : '';
    const ip = ipMatch ? ipMatch[1].trim() : '';
    const ok = /^on|plus$/i.test(warpVal) || (!!USER_PROXY_URL && !!ip);
    healthState.warp_ok = ok;
    healthState.warp_status = warpVal || (ok ? 'proxy_ok' : 'err');
    healthState.warp_ip = ip;
    return { ok, ip, status: healthState.warp_status, proxy_configured: !!USER_PROXY_URL };
  } catch (e) {
    healthState.warp_ok = false;
    healthState.warp_status = 'err';
    return { ok: false, error: String(e.message || e).slice(0, 120), proxy_configured: !!USER_PROXY_URL };
  }
}

async function refreshHealthState() {
  if (!healthState.ytdlp_version) {
    try {
      const { stdout } = await execFileP(YTDLP, ['--version'], { timeout: 6000 });
      healthState.ytdlp_version = String(stdout).trim();
    } catch (e) {}
  }
  if (!healthState.ffmpeg) {
    try {
      await execFileP(FFMPEG, ['-version'], { timeout: 6000 });
      healthState.ffmpeg = true;
    } catch (e) {}
  }
  const cStat = getCookiesStatus();
  healthState.cookies_configured = cStat.configured;
  healthState.has_auth_cookies = !!cStat.hasAuthCookies;
  healthState.cookies_lines = cStat.lines;
  healthState.cookies_valid = cStat.configured ? !cookiesInvalidatedAt : false;
  healthState.cookies_warning = cookiesWarning;
  healthState.proxy_configured = !!USER_PROXY_URL;
  const [pot, warp] = await Promise.all([pingPotServer(), probeWarp()]);
  healthState.pot_server_ok = pot.ok;
  healthState.pot_version = pot.version || healthState.pot_version || '';
  healthState.warp_ok = warp.ok;
  healthState.ready = !!(healthState.ytdlp_version && healthState.ffmpeg);
  healthState.checked_at = Date.now();
  return healthState;
}

if (require.main === module) {
  setTimeout(() => refreshHealthState().catch(() => {}), 2000).unref();
  setTimeout(() => refreshHealthState().catch(() => {}), 10000).unref();
  setTimeout(() => refreshHealthState().catch(() => {}), 22000).unref();
  setTimeout(() => refreshHealthState().catch(() => {}), 35000).unref();
  setInterval(() => refreshHealthState().catch(() => {}), 60000).unref();
}

async function buildYtDlpAttempts(url = '') {
  if (WARP_PROXY && !healthState.warp_ok && Date.now() - healthState.checked_at > 5000) {
    await probeWarp();
  }
  const cStat = getCookiesStatus();
  healthState.cookies_configured = cStat.configured;
  healthState.cookies_lines = cStat.lines;

  const cookiesUsable = cStat.configured && (!cookiesInvalidatedAt || (Date.now() - cookiesInvalidatedAt > 30 * 60 * 1000));
  const useProxyAvailable = Boolean(WARP_PROXY && (healthState.warp_ok || healthState.proxy_configured));

  // Non-YouTube URLs (SoundCloud, Audius, Internet Archive, Dailymotion, PeerTube, Vimeo, Telegram, podcasts):
  if (url && !isYouTubeUrl(url)) {
    const simple = [{ label: 'direct:generic', spec: null, useProxy: false, allowCookies: false }];
    if (useProxyAvailable) simple.unshift({ label: 'proxy:generic', spec: null, useProxy: true, allowCookies: false });
    return simple;
  }

  // Cookie-less PO-Token clients FIRST to preserve account cookies and avoid bot-lock after 2 downloads
  const potSpecs = [
    { label: 'pot_mweb', spec: 'youtube:player_client=mweb;player_skip=webpage', allowCookies: false },
    { label: 'pot_tv_simply', spec: 'youtube:player_client=tv_simply,tv_embedded;player_skip=webpage', allowCookies: false },
    { label: 'pot_android_vr', spec: 'youtube:player_client=android_vr,ios;player_skip=webpage,configs', allowCookies: false },
    { label: 'pot_web_safari', spec: 'youtube:player_client=web_safari,mweb', allowCookies: false }
  ];
  const cookieSpecs = cookiesUsable ? [
    { label: 'cookies_tv_mweb', spec: 'youtube:player_client=tv,mweb', allowCookies: true },
    { label: 'cookies_web_safari', spec: 'youtube:player_client=web_safari,web', allowCookies: true }
  ] : [];

  const preferCookies = String(process.env.PREFER_COOKIES_FIRST || '').toLowerCase() === 'true';
  const clientSpecs = preferCookies ? [...cookieSpecs, ...potSpecs] : [...potSpecs, ...cookieSpecs];

  const attempts = [];
  if (useProxyAvailable) {
    for (const c of clientSpecs) attempts.push({ label: `proxy:${c.label}`, spec: c.spec, useProxy: true, allowCookies: c.allowCookies });
    for (const c of clientSpecs) attempts.push({ label: `direct:${c.label}`, spec: c.spec, useProxy: false, allowCookies: c.allowCookies });
  } else {
    for (const c of clientSpecs) attempts.push({ label: `direct:${c.label}`, spec: c.spec, useProxy: false, allowCookies: c.allowCookies });
  }
  return attempts;
}

async function probeMedia(file) {
  try {
    const { stdout } = await execFileP(FFPROBE, [
      '-v', 'error',
      '-show_entries', 'format=duration,size,bit_rate',
      '-of', 'json',
      file
    ], { timeout: 25000 });
    const j = JSON.parse(stdout || '{}');
    const fmt = j.format || {};
    return {
      durationSec: Math.round(Number(fmt.duration) || 0),
      size: Number(fmt.size) || fs.statSync(file).size
    };
  } catch (e) {
    return { durationSec: 0, size: fs.existsSync(file) ? fs.statSync(file).size : 0 };
  }
}

function cleanupJobFiles(jobId) {
  const job = jobs.get(jobId);
  if (job && job.timer) clearTimeout(job.timer);
  jobs.delete(jobId);
  fs.rm(path.join(JOBS_ROOT, jobId), { recursive: true, force: true }, () => {});
}

function scheduleJobCleanup(jobId, delayMs = JOB_TTL_MS) {
  const job = jobs.get(jobId);
  if (!job) return;
  if (job.timer) clearTimeout(job.timer);
  job.timer = setTimeout(() => {
    const cur = jobs.get(jobId);
    if (!cur) return;
    const age = Date.now() - (cur.createdAt || Date.now());
    if ((cur.status === 'running' || cur.status === 'queued') && age < JOB_MAX_LIFETIME_MS) {
      scheduleJobCleanup(jobId, 15 * 60 * 1000);
      return;
    }
    cleanupJobFiles(jobId);
  }, delayMs);
  if (job.timer.unref) job.timer.unref();
}

// Note: Do NOT run `pip install -U yt-dlp` at runtime, as pip temporarily unlinks /opt/venv/bin/yt-dlp
// causing ENOENT crashes on active downloads. yt-dlp is kept fresh at Docker build time.

// Instantaneous health check (<1ms, zero subprocesses so Render never kills busy downloads)
app.get('/health', (req, res) => {
  const activeJobs = [...jobs.values()].filter(j => j.status === 'running' || j.status === 'queued').length;
  const cStat = getCookiesStatus();
  healthState.cookies_configured = cStat.configured;
  healthState.has_auth_cookies = !!cStat.hasAuthCookies;
  healthState.cookies_lines = cStat.lines;
  healthState.cookies_valid = cStat.configured ? !cookiesInvalidatedAt : false;
  healthState.cookies_warning = cookiesWarning;
  healthState.proxy_configured = !!USER_PROXY_URL;
  res.status(200).json({
    ok: true,
    ...healthState,
    cookies_source: cStat.source,
    daily_downloads: getDailyQuotaSnapshot(),
    active_jobs: activeJobs,
    uptime_s: Math.round(process.uptime())
  });
});

app.post('/admin/cookies', checkAuth, (req, res) => {
  const b = req.body || {};
  let raw = typeof b.cookies_txt === 'string' ? b.cookies_txt : '';
  if (!raw && typeof b.cookies_b64 === 'string' && b.cookies_b64.trim()) {
    try { raw = Buffer.from(b.cookies_b64.trim(), 'base64').toString('utf8'); } catch (e) {}
  }
  const parsed = normalizeNetscapeCookies(raw);
  if (!parsed.lines) {
    return res.status(400).json({ ok: false, error: 'קובץ עוגיות לא תקין או ריק (נדרש פורמט Netscape cookies.txt)' });
  }
  fs.writeFileSync(LIVE_COOKIES_PATH, parsed.text, { mode: 0o600 });
  clearCookiesInvalid();
  healthState.cookies_configured = true;
  healthState.has_auth_cookies = !!parsed.hasAuthCookies;
  healthState.cookies_lines = parsed.lines;
  res.json({
    ok: true,
    cookies_configured: true,
    has_auth_cookies: !!parsed.hasAuthCookies,
    cookies_valid: true,
    cookies_lines: parsed.lines,
    message: parsed.hasAuthCookies
      ? 'עוגיות יוטיוב מאומתות עודכנו בהצלחה'
      : 'קובץ העוגיות עודכן, אך לא נמצאו בו עוגיות התחברות (SID/SAPISID/LOGIN_INFO) — ייתכן שיוטיוב יבקש אימות'
  });
});

app.delete('/admin/cookies', checkAuth, (req, res) => {
  fs.rmSync(LIVE_COOKIES_PATH, { force: true });
  fs.rmSync(ENV_COOKIES_PATH, { force: true });
  clearCookiesInvalid();
  const cStat = getCookiesStatus();
  healthState.cookies_configured = cStat.configured;
  healthState.has_auth_cookies = !!cStat.hasAuthCookies;
  healthState.cookies_lines = cStat.lines;
  res.json({ ok: true, cookies_configured: cStat.configured, has_auth_cookies: !!cStat.hasAuthCookies, cookies_lines: cStat.lines, message: 'עוגיות הפעילות הוסרו' });
});

app.post('/admin/quota/reset', checkAuth, (req, res) => {
  const q = syncDailyQuotaDay();
  const used = Number(req.body && req.body.used);
  if (Number.isFinite(used) && used >= 0) {
    q.count = Math.min(MAX_DAILY_DOWNLOADS, Math.round(used));
  } else {
    q.count = 0;
    q.videoIds.clear();
  }
  res.json({ ok: true, daily_downloads: getDailyQuotaSnapshot(), message: 'מכסת ההורדות היומית עודכנה' });
});

app.get('/admin', (req, res) => {
  const prefillSecret = String(req.query.secret || '').replace(/[<>"'&]/g, '');
  res.type('text/html').send(`<!DOCTYPE html>
<html lang="he" dir="rtl">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>ניהול שרת ההורדות — FON Downloader</title>
  <style>
    body{font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;background:#0f172a;color:#e2e8f0;margin:0;padding:24px;line-height:1.5}
    .wrap{max-width:740px;margin:0 auto}
    .card{background:#1e293b;border:1px solid #334155;border-radius:14px;padding:20px;margin-bottom:18px;box-shadow:0 8px 24px rgba(0,0,0,.25)}
    h1{margin:0 0 6px;font-size:22px;color:#38bdf8}
    h2{margin:0 0 12px;font-size:16px;color:#f8fafc}
    .grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:10px}
    .stat{background:#0f172a;border:1px solid #334155;border-radius:10px;padding:10px 12px}
    .stat .k{font-size:12px;color:#94a3b8}
    .stat .v{font-size:15px;font-weight:700;margin-top:2px}
    .ok{color:#4ade80}.warn{color:#fbbf24}.bad{color:#f87171}
    input,textarea{width:100%;box-sizing:border-box;background:#0f172a;color:#f1f5f9;border:1px solid #475569;border-radius:10px;padding:10px;font-family:inherit;font-size:14px;margin-bottom:10px}
    textarea{min-height:120px;font-family:monospace;font-size:12px;direction:ltr}
    .drop{border:2px dashed #38bdf8;border-radius:12px;padding:22px;text-align:center;cursor:pointer;background:rgba(56,189,248,.06);margin-bottom:12px}
    .drop.over{background:rgba(56,189,248,.16)}
    button{background:#0284c7;color:#fff;border:none;border-radius:10px;padding:10px 16px;font-size:14px;font-weight:600;cursor:pointer;margin-left:8px;margin-bottom:6px}
    button.sec{background:#475569}
    button.danger{background:#b91c1c}
    pre{background:#020617;border:1px solid #334155;border-radius:10px;padding:12px;overflow:auto;direction:ltr;text-align:left;font-size:12px;max-height:260px}
    .msg{padding:10px 12px;border-radius:10px;margin-top:10px;display:none}
  </style>
</head>
<body>
<div class="wrap">
  <div class="card">
    <h1>ניהול שרת ההורדות (fon-downloader)</h1>
    <div style="color:#94a3b8;font-size:13px">ניהול עוגיות יוטיוב, מגבלת 50 הורדות יומית ובדיקת תקינות</div>
  </div>
  <div class="card">
    <h2>סטטוס חי</h2>
    <div id="stats" class="grid">טוען נתונים...</div>
  </div>
  <div class="card">
    <h2>מפתח גישה (DOWNLOADER_SECRET)</h2>
    <input id="sec" type="password" placeholder="הדבק את DOWNLOADER_SECRET" value="${prefillSecret}" />
    <div class="drop" id="drop" onclick="document.getElementById('fileIn').click()">
      גרור ושחרר כאן קובץ <b>cookies.txt</b> או לחץ לבחירת קובץ
      <input id="fileIn" type="file" accept=".txt,text/plain" style="display:none" />
    </div>
    <textarea id="txt" placeholder="# Netscape HTTP Cookie File&#10;או הדבק כאן את תוכן קובץ cookies.txt..."></textarea>
    <div>
      <button onclick="saveCookies()">שמור ועדכן עוגיות</button>
      <button class="sec" onclick="loadHealth()">רענן סטטוס</button>
      <button class="sec" onclick="resetQuota()">אפס מונה יומי</button>
      <button class="danger" onclick="delCookies()">מחק עוגיות</button>
    </div>
    <div id="msg" class="msg"></div>
  </div>
  <div class="card">
    <h2>בדיקת קישור יוטיוב (/diag)</h2>
    <input id="testUrl" type="text" dir="ltr" value="https://www.youtube.com/watch?v=jNQXAC9IVRw" />
    <button onclick="runDiag()">הרץ בדיקה</button>
    <pre id="diagOut" style="display:none"></pre>
  </div>
</div>
<script>
const secEl = document.getElementById('sec');
if (secEl.value) localStorage.setItem('dl_sec', secEl.value);
else secEl.value = localStorage.getItem('dl_sec') || '';
secEl.addEventListener('change', () => localStorage.setItem('dl_sec', secEl.value.trim()));
function headers(json){ const h={}; if(json) h['Content-Type']='application/json'; if(secEl.value.trim()) h['x-downloader-secret']=secEl.value.trim(); return h; }
function showMsg(text, ok){ const m=document.getElementById('msg'); m.style.display='block'; m.style.background=ok?'rgba(34,197,94,.16)':'rgba(239,68,68,.18)'; m.style.border='1px solid '+(ok?'#22c55e':'#ef4444'); m.textContent=text; }
async function loadHealth(){
  try{
    const r = await fetch('/health'); const j = await r.json();
    const d = j.daily_downloads || {};
    document.getElementById('stats').innerHTML = [
      ['מכסה יומית', (d.used||0)+' / '+(d.limit||50)+' ('+(d.day||'')+')', (d.remaining>5?'ok':'warn')],
      ['PO-Token Server', j.pot_server_ok ? 'פעיל '+(j.pot_version||'') : 'לא זמין', j.pot_server_ok?'ok':'bad'],
      ['עוגיות מוגדרות', j.cookies_configured ? (j.cookies_lines+' שורות ('+j.cookies_source+')') : 'לא', j.cookies_configured?'ok':'warn'],
      ['עוגיות התחברות', j.has_auth_cookies ? 'קיימות (SID/LOGIN)' : 'חסרות', j.has_auth_cookies?'ok':'warn'],
      ['תוקף עוגיות', j.cookies_valid ? 'תקין' : 'פג תוקף / נדחה', j.cookies_valid?'ok':'bad'],
      ['גרסת yt-dlp', j.ytdlp_version || 'טוען...', 'ok']
    ].map(([k,v,c])=>'<div class="stat"><div class="k">'+k+'</div><div class="v '+c+'">'+v+'</div></div>').join('');
  }catch(e){ document.getElementById('stats').textContent='שגיאה בטעינת סטטוס: '+e.message; }
}
const drop = document.getElementById('drop');
drop.addEventListener('dragover', e=>{e.preventDefault();drop.classList.add('over');});
drop.addEventListener('dragleave', ()=>drop.classList.remove('over'));
drop.addEventListener('drop', async e=>{e.preventDefault();drop.classList.remove('over'); if(e.dataTransfer.files[0]) document.getElementById('txt').value=await e.dataTransfer.files[0].text();});
document.getElementById('fileIn').addEventListener('change', async e=>{ if(e.target.files[0]) document.getElementById('txt').value=await e.target.files[0].text(); });
async function saveCookies(){
  const txt = document.getElementById('txt').value;
  if(!txt.trim()) return showMsg('יש לבחור קובץ או להדביק עוגיות קודם', false);
  const r = await fetch('/admin/cookies', {method:'POST', headers:headers(true), body:JSON.stringify({cookies_txt:txt})});
  const j = await r.json(); showMsg(j.message||j.error||'הושלם', !!j.ok); loadHealth();
}
async function delCookies(){
  const r = await fetch('/admin/cookies', {method:'DELETE', headers:headers(false)});
  const j = await r.json(); showMsg(j.message||j.error||'הוסר', !!j.ok); loadHealth();
}
async function resetQuota(){
  const r = await fetch('/admin/quota/reset', {method:'POST', headers:headers(true), body:'{}'});
  const j = await r.json(); showMsg(j.message||j.error||'אופס', !!j.ok); loadHealth();
}
async function runDiag(){
  const u = document.getElementById('testUrl').value.trim();
  const out = document.getElementById('diagOut'); out.style.display='block'; out.textContent='בודק...';
  const r = await fetch('/diag?url='+encodeURIComponent(u), {headers:headers(false)});
  const j = await r.json(); out.textContent = j.ytdlpVerbose || JSON.stringify(j,null,2); loadHealth();
}
loadHealth();
</script>
</body>
</html>`);
});

app.get('/diag', checkAuth, async (req, res) => {
  await Promise.all([refreshHealthState(), ensurePotReady(4000)]);
  const testUrl = String(req.query.url || '').trim();
  let ytdlpVerbose = '';
  if (testUrl && /^https?:\/\//i.test(testUrl)) {
    const attempts = await buildYtDlpAttempts(testUrl);
    const first = attempts[0];
    try {
      const { stdout, stderr } = await execFileP(YTDLP, [
        ...baseYtDlpArgs(first.spec, first.useProxy, first.allowCookies),
        '-v', '--simulate', '--skip-download', testUrl
      ], { timeout: 25000, maxBuffer: 4 * 1024 * 1024, env: ytdlpEnv });
      ytdlpVerbose = (stdout + '\n' + stderr).slice(0, 3500);
    } catch (e) {
      ytdlpVerbose = String((e.stdout || '') + '\n' + (e.stderr || '') + '\n' + e.message).slice(0, 3500);
    }
  }
  res.json({ ok: true, health: healthState, daily_downloads: getDailyQuotaSnapshot(), ytdlpVerbose });
});

app.get('/', (req, res) => res.json({ service: 'fon-downloader', ok: true, warp_ok: healthState.warp_ok, daily_downloads: getDailyQuotaSnapshot() }));

// Resolve direct stream URL + metadata via yt-dlp + bgutil + cookie-less & SoundCloud fallbacks
app.post('/resolve', checkAuth, async (req, res) => {
  const url = String((req.body && req.body.url) || '').trim();
  if (!url || !/^https?:\/\//i.test(url)) {
    return res.status(400).json({ ok: false, error: 'valid url required' });
  }
  const mode = String((req.body && req.body.mode) || 'audio').toLowerCase() === 'video' ? 'video' : 'audio';
  const quality = String((req.body && req.body.quality) || '480').replace(/\D/g, '') || '480';
  const reqTitle = String((req.body && req.body.title) || '').trim();
  const fmt = formatSelector(mode, quality);
  const sortArgs = sortArgsForMode(mode, quality);

  if (isTelegramUrl(url)) {
    const tg = await extractTelegramDirectMedia(url);
    if (tg && tg.mediaUrl) {
      return res.json({
        ok: true,
        strategy: 'direct:telegram_web',
        title: tg.title || reqTitle || 'מדיה מטלגרם',
        description: tg.description || '',
        uploader: tg.uploader || '',
        uploadDate: tg.uploadDate || '',
        durationSec: 0,
        streamUrl: tg.mediaUrl,
        ext: tg.ext,
        mimeType: tg.isVideo ? 'video/mp4' : 'audio/ogg',
        webpageUrl: url
      });
    }
  }

  if (isYouTubeUrl(url)) await ensurePotReady(22000);

  const tryResolve = async (targetUrl, att) => {
    const args = [
      ...baseYtDlpArgs(att.spec, att.useProxy, att.allowCookies),
      '--dump-single-json',
      '--skip-download',
      '-f', fmt,
      ...sortArgs,
      targetUrl
    ];
    const { stdout } = await execFileP(YTDLP, args, { timeout: 26000, maxBuffer: 8 * 1024 * 1024, env: ytdlpEnv });
    const parsed = JSON.parse(stdout);
    const info = (parsed && Array.isArray(parsed.entries) && parsed.entries[0]) ? parsed.entries[0] : parsed;
    let streamUrl = info.url || '';
    if (!streamUrl && Array.isArray(info.requested_formats) && info.requested_formats.length) {
      streamUrl = info.requested_formats[0].url || '';
    }
    if (!streamUrl && Array.isArray(info.formats)) {
      const audio = info.formats.filter(f => f.url && f.acodec && f.acodec !== 'none').sort((a, b) => (b.abr || 0) - (a.abr || 0))[0];
      streamUrl = (audio && audio.url) || '';
    }
    if (!streamUrl) throw new Error('no stream url in metadata');
    return {
      ok: true,
      strategy: att.label,
      title: info.title || reqTitle || '',
      description: String(info.description || '').trim().slice(0, 2500),
      uploader: String(info.uploader || info.channel || info.uploader_id || '').trim().slice(0, 120),
      uploadDate: String(info.upload_date || '').trim(),
      timestamp: Number(info.timestamp || 0) || 0,
      durationSec: Math.round(Number(info.duration) || 0),
      streamUrl,
      ext: info.ext || (mode === 'video' ? 'mp4' : 'm4a'),
      mimeType: mode === 'video' ? 'video/mp4' : 'audio/mp4',
      webpageUrl: info.webpage_url || url
    };
  };

  const quota = checkYouTubeDailyQuota(url);
  const errs = [];
  if (quota.allowed) {
    const attempts = await buildYtDlpAttempts(url);
    let skipCookies = false;
    for (const att of attempts) {
      if (skipCookies && att.allowCookies) continue;
      try {
        const result = await tryResolve(url, att);
        if (att.allowCookies) clearCookiesInvalid();
        if (isYouTubeUrl(url)) recordYouTubeDownload(url);
        return res.json(result);
      } catch (e) {
        const fullMsg = String(e.stderr || e.message || e);
        const msg = fullMsg.split('\n').filter(Boolean).slice(-2).join(' ').slice(0, 220);
        errs.push(`${att.label}: ${msg}`);
        if (att.allowCookies && isCookiesError(fullMsg)) {
          markCookiesInvalid();
          skipCookies = true;
        }
      }
    }
  } else {
    errs.push(`DAILY_LIMIT_REACHED: ${quota.used}/${quota.limit}`);
  }

  // Cobalt / Invidious public mirror fallback for YouTube (both audio and video!)
  if (isYouTubeUrl(url)) {
    const mirror = await resolveViaCobaltOrInvidious(url, mode, quality);
    if (mirror && mirror.streamUrl) {
      return res.json(mirror);
    }
  }

  // Multi-source global free media fallbacks if YouTube is blocked or hit daily limit
  if (isYouTubeUrl(url)) {
    const fallbackTitle = reqTitle || await fetchYouTubeOEmbedTitle(url);
    if (fallbackTitle && fallbackTitle.length >= 3) {
      if (mode === 'audio') {
        try {
          const scRes = await tryResolve(`scsearch1:${fallbackTitle}`, { label: 'fallback:soundcloud', spec: null, useProxy: false, allowCookies: false });
          return res.json({ ...scRes, fallbackSource: 'soundcloud', originalTitle: fallbackTitle });
        } catch (e) {
          errs.push(`fallback:soundcloud: ${String(e.message || e).slice(0, 140)}`);
        }
        const audRes = await resolveAudiusFallback(fallbackTitle);
        if (audRes && audRes.streamUrl) return res.json({ ...audRes, originalTitle: fallbackTitle });
      }
      const iaRes = await resolveInternetArchiveFallback(fallbackTitle, mode);
      if (iaRes && iaRes.streamUrl) return res.json({ ...iaRes, originalTitle: fallbackTitle });
    }
  }

  const summary = errs.join(' | ').slice(0, 700);
  const errorHe = translateYtDlpErrorHe(summary);
  console.warn('[resolve failed]', summary);
  const code = !quota.allowed ? 'DAILY_LIMIT_REACHED' : undefined;
  return res.status(code ? 429 : 502).json({ ok: false, ...(code ? { code } : {}), error: summary || 'resolve failed', errorHe, attempts: errs });
});

function parseEtaVal(raw) {
  const s = String(raw || '').trim();
  if (!s || /^(NA|None|Unknown|~)$/i.test(s)) return null;
  if (/^\d+(?:\.\d+)?$/.test(s)) return Math.max(0, Math.round(parseFloat(s)));
  const parts = s.split(':').map(x => Number(x));
  if (parts.some(n => !Number.isFinite(n))) return null;
  if (parts.length === 2) return Math.max(0, Math.round(parts[0] * 60 + parts[1]));
  if (parts.length === 3) return Math.max(0, Math.round(parts[0] * 3600 + parts[1] * 60 + parts[2]));
  return null;
}

function parseNumVal(raw) {
  const s = String(raw || '').trim();
  if (!s || /^(NA|None|Unknown)$/i.test(s)) return null;
  const n = Number(s);
  return Number.isFinite(n) ? Math.round(n) : null;
}

function runFfmpegWithProgress(ffmpegArgs, durationSec, job, stallMs = JOB_STALL_TIMEOUT_MS) {
  return new Promise((resolve, reject) => {
    const args = ['-y', '-hide_banner', '-loglevel', 'error', '-threads', '1', '-progress', 'pipe:1', '-nostats', ...ffmpegArgs];
    const proc = spawn(FFMPEG, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    const startedAt = Date.now();
    let lastActivity = Date.now();
    let errBuf = '';
    let rem = '';

    const handleLine = line => {
      const l = String(line || '').trim();
      if (!l) return;
      lastActivity = Date.now();
      if (job) job.lastActivityAt = lastActivity;
      const m = /^out_time_(?:us|ms)=(\d+)/.exec(l);
      if (m && durationSec > 0 && job) {
        const outSec = Number(m[1]) / 1e6;
        const pct = Math.min(99, Math.max(0, Math.round((outSec / durationSec) * 100)));
        if (pct > (job.convertPercent || 0)) {
          job.convertPercent = pct;
        }
        if (pct >= 4) {
          const convElapsedSec = Math.max(1, (Date.now() - (job.convertStartedAt || startedAt)) / 1000);
          job.convertEtaSec = Math.max(1, Math.round(convElapsedSec * ((100 - pct) / pct)));
        }
      }
    };

    proc.stdout.on('data', chunk => {
      rem += chunk.toString('utf8');
      const lines = rem.split(/\r?\n/);
      rem = lines.pop() || '';
      for (const l of lines) handleLine(l);
    });
    proc.stderr.on('data', d => {
      lastActivity = Date.now();
      if (job) job.lastActivityAt = lastActivity;
      errBuf = (errBuf + d.toString('utf8')).slice(-2000);
    });

    const watchdog = setInterval(() => {
      const now = Date.now();
      if (now - lastActivity > stallMs || now - startedAt > 60 * 60 * 1000) {
        clearInterval(watchdog);
        try { proc.kill('SIGKILL'); } catch (e) {}
      }
    }, 15000);
    if (watchdog.unref) watchdog.unref();

    proc.on('close', code => {
      clearInterval(watchdog);
      if (code === 0) return resolve();
      reject(new Error(errBuf.trim() || `ffmpeg exit ${code}`));
    });
    proc.on('error', err => {
      clearInterval(watchdog);
      reject(err);
    });
  });
}

function runYtDlpDownload(job, url, mode, quality, format, outTemplate, maxDurationSec) {
  const attemptOne = (att, targetUrl = url) => new Promise((resolve, reject) => {
    const args = [
      ...baseYtDlpArgs(att.spec, att.useProxy, att.allowCookies),
      '--newline',
      '--progress',
      '--progress-delta', '1',
      '--progress-template', 'download:FONPROG|%(progress._percent_str)s|%(progress.eta)s|%(progress.speed)s|%(progress.downloaded_bytes)s|%(progress.total_bytes)s|%(progress.total_bytes_estimate)s',
      '--progress-template', 'postprocess:FONPP|%(progress.status)s|%(progress.postprocessor)s',
      '-f', formatSelector(mode, quality),
      ...sortArgsForMode(mode, quality),
      '-o', outTemplate
    ];
    // For mp3, download best native audio first (100% progress visibility), then convert via runFfmpegWithProgress
    if (mode === 'video') {
      args.push('--merge-output-format', 'mp4');
    }
    if (maxDurationSec > 0) {
      args.push('--download-sections', `*0-${maxDurationSec}`);
    }
    args.push(targetUrl);

    const proc = spawn(YTDLP, args, { stdio: ['ignore', 'pipe', 'pipe'], env: ytdlpEnv });
    const startedAt = Date.now();
    let lastActivity = Date.now();
    let errBuf = '';
    let lastRawPct = 0;
    let streamIdx = 0;

    const onLine = line => {
      const s = String(line || '').trim();
      if (!s) return;
      lastActivity = Date.now();
      job.lastActivityAt = lastActivity;

      if (s.startsWith('FONPROG|')) {
        const parts = s.split('|');
        const rawPct = parseFloat(String(parts[1] || '').replace('%', '').trim());
        if (Number.isFinite(rawPct)) {
          if (rawPct < 15 && lastRawPct > 80) streamIdx++;
          lastRawPct = rawPct;
          const mappedPct = mode === 'video'
            ? (streamIdx === 0 ? Math.round(rawPct * 0.85) : Math.round(85 + rawPct * 0.14))
            : Math.round(rawPct * 0.99);
          const capped = Math.min(99, Math.max(0, mappedPct));
          if (capped > job.percent) job.percent = capped;
        }
        const dlB = parseNumVal(parts[4]);
        const totB = parseNumVal(parts[5]) ?? parseNumVal(parts[6]);
        const spd = parseNumVal(parts[3]);
        if (dlB != null) job.downloadedBytes = dlB;
        if (totB != null) job.totalBytesEst = totB;
        if (spd != null) job.speedBps = spd;

        let eta = parseEtaVal(parts[2]);
        if (eta == null && job.percent >= 5) {
          const dlElapsedSec = Math.max(1, (Date.now() - (job.downloadStartedAt || startedAt)) / 1000);
          eta = Math.max(1, Math.round(dlElapsedSec * ((100 - job.percent) / job.percent)));
        }
        if (eta != null) job.etaSec = eta;
        return;
      }

      if (s.startsWith('FONPP|')) {
        const ppParts = s.split('|');
        if (ppParts[1] !== 'finished') {
          job.phase = 'converting';
          job.percent = 100;
          job.etaSec = 0;
          if (!job.convertStartedAt) job.convertStartedAt = Date.now();
          job.phaseDetail = ppParts[2] || 'merging';
        }
        return;
      }

      const m = /\[download\]\s+(\d+(?:\.\d+)?)%(?:.*?ETA\s+([\d:]+))?/i.exec(s);
      if (m) {
        const rawPct = parseFloat(m[1]);
        if (rawPct < 15 && lastRawPct > 80) streamIdx++;
        lastRawPct = rawPct;
        const mappedPct = mode === 'video'
          ? (streamIdx === 0 ? Math.round(rawPct * 0.85) : Math.round(85 + rawPct * 0.14))
          : Math.round(rawPct * 0.99);
        const pct = Math.min(99, Math.max(0, mappedPct));
        if (pct > job.percent) job.percent = pct;
        const eta = parseEtaVal(m[2]);
        if (eta != null) job.etaSec = eta;
      } else if (/\[ExtractAudio\]|\[Merger\]|\[VideoConvertor\]/i.test(s)) {
        job.phase = 'converting';
        job.percent = 100;
        job.etaSec = 0;
        if (!job.convertStartedAt) job.convertStartedAt = Date.now();
      }
    };

    let rem = '';
    const feed = chunk => {
      rem += chunk.toString('utf8');
      const lines = rem.split(/\r?\n/);
      rem = lines.pop() || '';
      for (const l of lines) onLine(l);
    };
    proc.stdout.on('data', feed);
    proc.stderr.on('data', d => {
      errBuf = (errBuf + d.toString('utf8')).slice(-2500);
      feed(d);
    });

    const watchdog = setInterval(() => {
      const now = Date.now();
      if (now - lastActivity > JOB_STALL_TIMEOUT_MS || now - startedAt > JOB_MAX_LIFETIME_MS) {
        clearInterval(watchdog);
        try { proc.kill('SIGKILL'); } catch (e) {}
      }
    }, 15000);
    if (watchdog.unref) watchdog.unref();

    proc.on('close', code => {
      clearInterval(watchdog);
      if (code === 0) return resolve();
      reject(new Error(errBuf.trim() || `yt-dlp exit ${code}`));
    });
    proc.on('error', err => {
      clearInterval(watchdog);
      reject(err);
    });
  });

  const cleanRaw = () => {
    for (const fn of fs.readdirSync(job.dir)) {
      if (fn.startsWith('raw')) fs.rmSync(path.join(job.dir, fn), { force: true });
    }
  };

  return (async () => {
    // Public Telegram post direct media extraction
    if (isTelegramUrl(url)) {
      const tg = await extractTelegramDirectMedia(url);
      if (tg && tg.mediaUrl) {
        try {
          job.phase = 'downloading';
          job.phaseDetail = 'telegram_direct';
          if ((!job.title || job.title === 'media') && tg.title) job.title = tg.title;
          await downloadDirectStreamToFile(tg.mediaUrl, path.join(job.dir, `raw.${tg.ext}`), job);
          return;
        } catch (e) {
          cleanRaw();
        }
      }
    }

    if (isYouTubeUrl(url)) await ensurePotReady(22000);
    const quota = checkYouTubeDailyQuota(url);
    const errs = [];
    if (quota.allowed) {
      const attempts = await buildYtDlpAttempts(url);
      let skipCookies = false;
      for (const att of attempts) {
        if (skipCookies && att.allowCookies) continue;
        try {
          job.percent = 0;
          job.etaSec = null;
          job.phase = 'downloading';
          job.downloadStartedAt = Date.now();
          await attemptOne(att, url);
          if (att.allowCookies) clearCookiesInvalid();
          if (isYouTubeUrl(url)) recordYouTubeDownload(url);
          return;
        } catch (e) {
          const fullMsg = String(e.message || e);
          const msg = fullMsg.split('\n').filter(Boolean).slice(-2).join(' ').slice(0, 180);
          errs.push(`${att.label}: ${msg}`);
          if (att.allowCookies && isCookiesError(fullMsg)) {
            markCookiesInvalid();
            skipCookies = true;
          }
          cleanRaw();
        }
      }
    } else {
      errs.push(`DAILY_LIMIT_REACHED: ${quota.used}/${quota.limit}`);
    }

    // Cobalt / Invidious public mirror fallback for YouTube (audio & video)
    if (isYouTubeUrl(url)) {
      const mirror = await resolveViaCobaltOrInvidious(url, mode, quality);
      if (mirror && mirror.streamUrl) {
        try {
          job.percent = 0;
          job.phase = 'downloading';
          job.phaseDetail = mirror.strategy;
          if ((!job.title || job.title === 'media') && mirror.title) job.title = safeFilename(mirror.title);
          await downloadDirectStreamToFile(mirror.streamUrl, path.join(job.dir, `raw.${mirror.ext || (mode === 'video' ? 'mp4' : 'm4a')}`), job);
          return;
        } catch (e) {
          errs.push(`${mirror.strategy}: ${String(e.message || e).slice(0, 140)}`);
          cleanRaw();
        }
      }
    }

    // Multi-source global free media fallbacks: SoundCloud -> Audius -> Internet Archive
    if (isYouTubeUrl(url)) {
      const fallbackTitle = (job.title && job.title !== 'media' ? job.title : '') || await fetchYouTubeOEmbedTitle(url);
      if (fallbackTitle && fallbackTitle.length >= 3) {
        if (mode === 'audio') {
          try {
            job.percent = 0;
            job.etaSec = null;
            job.phase = 'downloading';
            job.phaseDetail = 'soundcloud_fallback';
            job.fallbackSource = 'soundcloud';
            job.downloadStartedAt = Date.now();
            await attemptOne({ label: 'fallback:soundcloud', spec: null, useProxy: false, allowCookies: false }, `scsearch1:${fallbackTitle}`);
            return;
          } catch (e) {
            errs.push(`fallback:soundcloud: ${String(e.message || e).slice(0, 140)}`);
            cleanRaw();
          }

          const aud = await resolveAudiusFallback(fallbackTitle);
          if (aud && aud.streamUrl) {
            try {
              job.percent = 0;
              job.phase = 'downloading';
              job.phaseDetail = 'audius_fallback';
              job.fallbackSource = 'audius';
              await downloadDirectStreamToFile(aud.streamUrl, path.join(job.dir, 'raw.mp3'), job);
              return;
            } catch (e) {
              errs.push(`fallback:audius: ${String(e.message || e).slice(0, 140)}`);
              cleanRaw();
            }
          }
        }

        const ia = await resolveInternetArchiveFallback(fallbackTitle, mode);
        if (ia && ia.streamUrl) {
          try {
            job.percent = 0;
            job.phase = 'downloading';
            job.phaseDetail = 'archive_org_fallback';
            job.fallbackSource = 'archive_org';
            await downloadDirectStreamToFile(ia.streamUrl, path.join(job.dir, `raw.${ia.ext}`), job);
            return;
          } catch (e) {
            errs.push(`fallback:archive_org: ${String(e.message || e).slice(0, 140)}`);
            cleanRaw();
          }
        }
      }
    }

    throw new Error(errs.join(' | ').slice(0, 700) || 'yt-dlp download failed');
  })();
}

async function splitMediaFileClean(inputFile, outDir, ext, durationSec, maxPartBytes, job = null) {
  const stat = fs.statSync(inputFile);
  if (stat.size <= maxPartBytes) return [inputFile];

  const runSegment = async (srcFile, subDir, segSec) => {
    if (job) job.lastActivityAt = Date.now();
    fs.mkdirSync(subDir, { recursive: true });
    const pattern = path.join(subDir, `part_%02d.${ext}`);
    const args = ext === 'mp4'
      ? ['-y', '-v', 'error', '-i', srcFile, '-c', 'copy', '-map', '0', '-f', 'segment', '-segment_time', String(segSec), '-reset_timestamps', '1', '-movflags', '+faststart', pattern]
      : ['-y', '-v', 'error', '-i', srcFile, '-c', 'copy', '-f', 'segment', '-segment_time', String(segSec), '-reset_timestamps', '1', pattern];
    await execFileP(FFMPEG, args, { timeout: 15 * 60 * 1000 });
    if (job) job.lastActivityAt = Date.now();
    return fs.readdirSync(subDir).filter(f => f.startsWith('part_')).sort().map(f => path.join(subDir, f));
  };

  const dur = durationSec > 0 ? durationSec : 300;
  let segSec = Math.max(20, Math.floor(dur * ((maxPartBytes * 0.84) / stat.size)));
  let parts = await runSegment(inputFile, path.join(outDir, 'split1'), segSec);

  // If any keyframe-heavy MP4/MP3 chunk still exceeded maxPartBytes, tighten segment size once
  if (parts.some(p => fs.statSync(p).size > maxPartBytes)) {
    const tightSec = Math.max(15, Math.floor(segSec * 0.55));
    const tighter = await runSegment(inputFile, path.join(outDir, 'split2'), tightSec);
    if (tighter.length) parts = tighter;
  }

  // Final guarantee for audio: re-encode any still-oversized part at 64k mono
  const finalParts = [];
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i];
    if (fs.statSync(p).size <= maxPartBytes) {
      finalParts.push(p);
      continue;
    }
    if (ext === 'mp3') {
      const sqPath = p.replace(/\.mp3$/i, '_64k.mp3');
      await execFileP(FFMPEG, ['-y', '-v', 'error', '-i', p, '-vn', '-ac', '1', '-b:a', '64k', sqPath], { timeout: 15 * 60 * 1000 });
      if (job) job.lastActivityAt = Date.now();
      if (fs.statSync(sqPath).size <= maxPartBytes) {
        finalParts.push(sqPath);
        continue;
      }
    }
    // Split oversized chunk directly in half by duration
    const subInfo = await probeMedia(p);
    const halfSec = Math.max(10, Math.floor((subInfo.durationSec || 60) * 0.45));
    const subParts = await runSegment(p, path.join(outDir, `sub_${i}`), halfSec);
    const nonEmpty = subParts.filter(sp => fs.existsSync(sp) && fs.statSync(sp).size > 0);
    finalParts.push(...(nonEmpty.length ? nonEmpty : [p]));
  }
  return finalParts.length ? finalParts : parts;
}

async function processJob(job, params) {
  const { url, mode, quality, format, maxPartMb, maxDurationSec, title } = params;
  const maxPartBytes = Math.min(23, Math.max(1, Number(maxPartMb) || 18)) * 1024 * 1024;
  job.status = 'running';
  job.phase = 'downloading';
  job.downloadStartedAt = Date.now();
  job.lastActivityAt = Date.now();

  const outTemplate = path.join(job.dir, 'raw.%(ext)s');
  await runYtDlpDownload(job, url, mode, quality, format, outTemplate, maxDurationSec);

  const rawFiles = fs.readdirSync(job.dir).filter(f => f.startsWith('raw') && !f.endsWith('.part') && !f.endsWith('.ytdl'));
  if (!rawFiles.length) throw new Error('no output file produced');
  let mainFile = path.join(job.dir, rawFiles[0]);

  job.phase = 'converting';
  job.percent = 100;
  job.etaSec = 0;
  job.convertStartedAt = Date.now();
  job.convertPercent = 0;
  job.convertEtaSec = null;
  job.lastActivityAt = Date.now();

  let info = await probeMedia(mainFile);
  if (maxDurationSec > 0 && info.durationSec > maxDurationSec + 6) {
    const trimmed = path.join(job.dir, `trimmed${path.extname(mainFile)}`);
    job.phaseDetail = 'trimming';
    await runFfmpegWithProgress(['-t', String(maxDurationSec), '-i', mainFile, '-c', 'copy', trimmed], Math.min(maxDurationSec, info.durationSec), job);
    fs.rmSync(mainFile, { force: true });
    mainFile = trimmed;
    info = await probeMedia(mainFile);
    job.convertPercent = 0;
  }

  let finalExt = format === 'wav8k' ? 'wav' : (mode === 'video' ? 'mp4' : 'mp3');
  if (format === 'wav8k') {
    const wavOut = path.join(job.dir, 'output.wav');
    job.phaseDetail = 'wav8k';
    await runFfmpegWithProgress([
      ...(maxDurationSec > 0 ? ['-t', String(maxDurationSec)] : []),
      '-i', mainFile, '-vn', '-ar', '8000', '-ac', '1', '-c:a', 'pcm_s16le', '-f', 'wav', wavOut
    ], info.durationSec, job);
    fs.rmSync(mainFile, { force: true });
    mainFile = wavOut;
    info = await probeMedia(mainFile);
  } else if (finalExt === 'mp3' && !mainFile.toLowerCase().endsWith('.mp3')) {
    const mp3Out = path.join(job.dir, 'output.mp3');
    job.phaseDetail = 'mp3';
    await runFfmpegWithProgress(['-i', mainFile, '-vn', '-b:a', '128k', mp3Out], info.durationSec, job);
    fs.rmSync(mainFile, { force: true });
    mainFile = mp3Out;
    info = await probeMedia(mainFile);
  } else if (finalExt === 'mp4' && !mainFile.toLowerCase().endsWith('.mp4')) {
    const mp4Out = path.join(job.dir, 'output.mp4');
    job.phaseDetail = 'mp4';
    await runFfmpegWithProgress(['-i', mainFile, '-c', 'copy', '-movflags', '+faststart', mp4Out], info.durationSec, job);
    fs.rmSync(mainFile, { force: true });
    mainFile = mp4Out;
    info = await probeMedia(mainFile);
  }
  job.convertPercent = 100;
  job.convertEtaSec = 0;

  let partPaths = [mainFile];
  if (info.size > maxPartBytes && format !== 'wav8k') {
    job.phase = 'splitting';
    job.phaseDetail = 'segmenting';
    job.partCountEst = Math.max(2, Math.ceil(info.size / (maxPartBytes * 0.85)));
    partPaths = await splitMediaFileClean(mainFile, job.dir, finalExt, info.durationSec, maxPartBytes, job);
  }

  const baseName = safeFilename(title || job.title || 'media');
  const mime = finalExt === 'mp4' ? 'video/mp4' : (finalExt === 'wav' ? 'audio/wav' : 'audio/mpeg');
  const totalParts = partPaths.length;

  job.parts = partPaths.map((p, idx) => ({
    index: idx,
    path: p,
    filename: totalParts > 1 ? `${baseName}_part_${idx + 1}_of_${totalParts}.${finalExt}` : `${baseName}.${finalExt}`,
    size: fs.statSync(p).size,
    mimeType: mime
  }));
  job.durationSec = info.durationSec;
  job.totalBytes = job.parts.reduce((s, x) => s + x.size, 0);
  job.phase = 'ready';
  job.status = 'ready';
  job.percent = 100;
  job.etaSec = 0;
  job.lastActivityAt = Date.now();
  scheduleJobCleanup(job.id, JOB_TTL_MS);
}

app.post('/jobs', checkAuth, (req, res) => {
  const b = req.body || {};
  const url = String(b.url || '').trim();
  if (!url || !/^https?:\/\//i.test(url)) {
    return res.status(400).json({ ok: false, error: 'valid url required' });
  }
  const activeCount = [...jobs.values()].filter(j => j.status === 'running' || j.status === 'queued').length;
  if (activeCount >= MAX_CONCURRENT_JOBS) {
    return res.status(429).json({ ok: false, error: 'downloader busy, try again shortly' });
  }

  const mode = String(b.mode || 'audio').toLowerCase() === 'video' ? 'video' : 'audio';
  const quota = checkYouTubeDailyQuota(url);
  if (!quota.allowed && mode !== 'audio') {
    const limitMsg = `הגעת למגבלת ${MAX_DAILY_DOWNLOADS} ההורדות היומית מיוטיוב לשמירה על החשבון מפני חסימה. ניתן להמשיך להוריד מחר.`;
    return res.status(429).json({ ok: false, code: 'DAILY_LIMIT_REACHED', error: limitMsg, errorHe: limitMsg, daily_downloads: getDailyQuotaSnapshot() });
  }
  const quality = String(b.quality || (mode === 'video' ? '480' : '128')).replace(/\D/g, '') || '480';
  const format = ['mp3', 'mp4', 'wav8k'].includes(String(b.format || '').toLowerCase())
    ? String(b.format).toLowerCase()
    : (mode === 'video' ? 'mp4' : 'mp3');
  const maxPartMb = Number(b.maxPartMb) || 18;
  const maxDurationSec = Math.max(0, Math.round(Number(b.maxDurationSec) || 0));
  const title = safeFilename(b.title || '');

  const jobId = 'dl_' + Date.now().toString(36) + crypto.randomBytes(3).toString('hex');
  const dir = path.join(JOBS_ROOT, jobId);
  fs.mkdirSync(dir, { recursive: true });

  const job = {
    id: jobId,
    dir,
    status: 'queued',
    phase: 'starting',
    phaseDetail: '',
    percent: 0,
    etaSec: null,
    speedBps: null,
    downloadedBytes: 0,
    totalBytesEst: null,
    convertPercent: 0,
    convertEtaSec: null,
    title,
    mode,
    quality: mode === 'video' ? `${quality}p` : '128k',
    format,
    durationSec: 0,
    totalBytes: 0,
    partCountEst: 1,
    parts: [],
    error: '',
    createdAt: Date.now(),
    downloadStartedAt: 0,
    convertStartedAt: 0,
    lastActivityAt: Date.now(),
    timer: null
  };
  jobs.set(jobId, job);
  scheduleJobCleanup(jobId, JOB_TTL_MS);

  processJob(job, { url, mode, quality, format, maxPartMb, maxDurationSec, title })
    .catch(err => {
      job.status = 'error';
      job.phase = 'error';
      job.error = String(err.message || err).slice(0, 300);
      job.lastActivityAt = Date.now();
      scheduleJobCleanup(jobId, JOB_TTL_MS);
      console.error('[job error]', jobId, job.error);
    });

  return res.json({ ok: true, jobId });
});

app.get('/jobs/:id', checkAuth, (req, res) => {
  const job = jobs.get(req.params.id);
  if (!job) return res.status(404).json({ ok: false, error: 'המשימה לא נמצאה' });
  const errorHe = job.error ? translateYtDlpErrorHe(job.error) : '';
  const code = /^DAILY_LIMIT_REACHED/i.test(job.error || '') ? 'DAILY_LIMIT_REACHED' : '';
  res.json({
    ok: true,
    id: job.id,
    status: job.status,
    phase: job.phase,
    phaseHe: PHASE_HE[job.phase] || job.phase,
    phaseDetail: job.phaseDetail || '',
    percent: job.percent,
    etaSec: job.etaSec,
    speedBps: job.speedBps,
    downloadedBytes: job.downloadedBytes,
    totalBytesEst: job.totalBytesEst,
    convertPercent: job.convertPercent,
    convertEtaSec: job.convertEtaSec,
    lastActivityAt: job.lastActivityAt,
    title: job.title,
    mode: job.mode,
    quality: job.quality,
    format: job.format,
    durationSec: job.durationSec,
    totalBytes: job.totalBytes,
    partCount: job.parts.length,
    partCountEst: job.partCountEst,
    parts: job.parts.map(({ index, filename, size, mimeType }) => ({ index, filename, size, mimeType })),
    fallbackSource: job.fallbackSource || '',
    error: job.error,
    errorHe,
    ...(code ? { code } : {})
  });
});

app.get('/jobs/:id/part/:idx', checkAuth, (req, res) => {
  const job = jobs.get(req.params.id);
  if (!job) return res.status(404).json({ ok: false, error: 'job not found' });
  const idx = parseInt(req.params.idx, 10);
  const part = job.parts[idx];
  if (!part || !fs.existsSync(part.path)) {
    return res.status(404).json({ ok: false, error: 'part not found' });
  }
  res.setHeader('Content-Type', part.mimeType);
  res.setHeader('Content-Length', String(part.size));
  res.setHeader('Content-Disposition', `attachment; filename="${encodeURIComponent(part.filename)}"`);
  fs.createReadStream(part.path).pipe(res);
});

app.delete('/jobs/:id', checkAuth, (req, res) => {
  cleanupJobFiles(req.params.id);
  res.json({ ok: true });
});

// ============================================================================
// Distributed Edge / Relay Cache Layer (/cache/* + /open-meteo)
// ============================================================================
const edgeCacheMap = new Map();
const cacheStats = { hits: 0, misses: 0 };

function pruneEdgeCache() {
  const now = Date.now();
  for (const [k, v] of edgeCacheMap.entries()) {
    if (v.expiresAt <= now) edgeCacheMap.delete(k);
  }
  while (edgeCacheMap.size > 300) {
    edgeCacheMap.delete(edgeCacheMap.keys().next().value);
  }
}

async function serveCachedFetch(req, res, { cacheKey, ttlMs, fetcher, contentType = 'application/json' }) {
  const now = Date.now();
  const hit = edgeCacheMap.get(cacheKey);
  if (hit && hit.expiresAt > now) {
    cacheStats.hits++;
    res.setHeader('X-Edge-Cache', 'HIT');
    res.setHeader('X-Cache-Age', String(Math.floor((now - hit.storedAt) / 1000)));
    res.setHeader('Cache-Control', `public, max-age=${Math.max(1, Math.floor((hit.expiresAt - now) / 1000))}`);
    res.type(contentType).send(hit.body);
    return;
  }

  try {
    const body = await fetcher();
    cacheStats.misses++;
    edgeCacheMap.set(cacheKey, { body, storedAt: now, expiresAt: now + ttlMs });
    if (edgeCacheMap.size > 300) pruneEdgeCache();
    res.setHeader('X-Edge-Cache', 'MISS');
    res.setHeader('X-Cache-Age', '0');
    res.setHeader('Cache-Control', `public, max-age=${Math.max(1, Math.floor(ttlMs / 1000))}`);
    res.type(contentType).send(body);
  } catch (e) {
    if (hit) {
      res.setHeader('X-Edge-Cache', 'STALE');
      res.type(contentType).send(hit.body);
      return;
    }
    res.status(502).json({ ok: false, error: String(e.message || e).slice(0, 180) });
  }
}

async function handleOpenMeteoCached(req, res) {
  const u = new URL('https://api.open-meteo.com/v1/forecast');
  for (const [k, v] of Object.entries(req.query || {})) {
    if (k !== 'secret' && v !== undefined) u.searchParams.set(k, String(v));
  }
  const latNum = Number(req.query.latitude);
  const lonNum = Number(req.query.longitude);
  const days = String(req.query.forecast_days || '14');
  const cacheKey = Number.isFinite(latNum) && Number.isFinite(lonNum)
    ? `om:${latNum.toFixed(2)},${lonNum.toFixed(2)},${days}`
    : `om:${u.search}`;

  await serveCachedFetch(req, res, {
    cacheKey,
    ttlMs: 15 * 60 * 1000,
    fetcher: async () => {
      const targetUrl = u.toString();
      const attempts = healthState.warp_ok && WARP_PROXY
        ? [['-sf', '--max-time', '12', '--proxy', WARP_PROXY, targetUrl], ['-sf', '--max-time', '12', targetUrl]]
        : [['-sf', '--max-time', '12', targetUrl]];
      let lastErr = '';
      for (const args of attempts) {
        try {
          const { stdout } = await execFileP('curl', args, { timeout: 14000, maxBuffer: 4 * 1024 * 1024 });
          const data = JSON.parse(stdout);
          if (data && data.daily) return JSON.stringify(data);
        } catch (e) {
          lastErr = String(e.message || e).slice(0, 180);
        }
      }
      throw new Error(lastErr || 'open-meteo relay failed');
    }
  });
}

app.get(['/open-meteo', '/cache/open-meteo'], checkAuth, handleOpenMeteoCached);

app.get('/cache/ims', checkAuth, async (req, res) => {
  await serveCachedFetch(req, res, {
    cacheKey: 'ims:all',
    ttlMs: 15 * 60 * 1000,
    fetcher: async () => {
      const [r1, r2] = await Promise.allSettled([
        fetch('https://ims.gov.il/sites/default/files/ims_data/xml_files/isr_country.xml', {
          headers: { 'User-Agent': 'Mozilla/5.0 (compatible; FON/5.0)' },
          signal: AbortSignal.timeout(9000)
        }),
        fetch('https://ims.gov.il/sites/default/files/ims_data/xml_files/isr_cities.xml', {
          headers: { 'User-Agent': 'Mozilla/5.0 (compatible; FON/5.0)' },
          signal: AbortSignal.timeout(9000)
        })
      ]);
      const countryXmlB64 = r1.status === 'fulfilled' && r1.value.ok
        ? Buffer.from(await r1.value.arrayBuffer()).toString('base64')
        : '';
      const citiesXmlB64 = r2.status === 'fulfilled' && r2.value.ok
        ? Buffer.from(await r2.value.arrayBuffer()).toString('base64')
        : '';
      if (!countryXmlB64 && !citiesXmlB64) throw new Error('IMS XML upstream unavailable');
      return JSON.stringify({ ok: true, countryXmlB64, citiesXmlB64, cachedAt: Date.now() });
    }
  });
});

app.get('/cache/stop/:code', checkAuth, async (req, res) => {
  const code = String(req.params.code || '').replace(/\D/g, '');
  if (code.length < 4 || code.length > 5) return res.status(400).json({ ok: false, error: 'invalid stop code' });
  await serveCachedFetch(req, res, {
    cacheKey: `stop:${code}`,
    ttlMs: 24 * 3600 * 1000,
    fetcher: async () => {
      const r = await fetch(`https://open-bus-stride-api.hasadna.org.il/gtfs_stops/list?code=${encodeURIComponent(code)}&limit=5`, {
        headers: { 'User-Agent': 'KavAI-Cache/1.0', Accept: 'application/json' },
        signal: AbortSignal.timeout(7000)
      });
      if (!r.ok) throw new Error(`Stride HTTP ${r.status}`);
      const rows = await r.json();
      return JSON.stringify(rows);
    }
  });
});

app.get('/cache/siri/:code', checkAuth, async (req, res) => {
  const code = String(req.params.code || '').replace(/\D/g, '');
  if (code.length < 4 || code.length > 5) return res.status(400).json({ ok: false, error: 'invalid stop code' });
  await serveCachedFetch(req, res, {
    cacheKey: `siri:${code}`,
    ttlMs: 25 * 1000,
    fetcher: async () => {
      const r = await fetch(`https://curlbus.app/${encodeURIComponent(code)}`, {
        headers: { Accept: 'application/json', 'User-Agent': 'KavAI-Cache/1.0' },
        signal: AbortSignal.timeout(5500)
      });
      if (!r.ok) throw new Error(`CurlBus HTTP ${r.status}`);
      return await r.text();
    }
  });
});

app.get(['/cache/stats', '/cache/health'], checkAuth, (req, res) => {
  pruneEdgeCache();
  const total = cacheStats.hits + cacheStats.misses;
  res.json({
    ok: true,
    entries: edgeCacheMap.size,
    hits: cacheStats.hits,
    misses: cacheStats.misses,
    hit_rate_pct: total ? Math.round((cacheStats.hits / total) * 100) : 0
  });
});

// Lightweight live radio sample endpoint (optional offload)
app.get('/radio/sample', checkAuth, async (req, res) => {
  const url = String(req.query.url || '').trim();
  const sec = Math.min(25, Math.max(4, parseInt(req.query.sec, 10) || 12));
  if (!url || !/^https?:\/\//i.test(url)) return res.status(400).send('bad url');
  const tmpWav = path.join(os.tmpdir(), 'rad_' + crypto.randomBytes(4).toString('hex') + '.wav');
  try {
    await execFileP(FFMPEG, [
      '-y', '-v', 'error',
      '-user_agent', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/126.0.0.0',
      '-reconnect', '1', '-reconnect_streamed', '1', '-reconnect_delay_max', '2',
      '-i', url, '-t', String(sec), '-vn', '-ar', '8000', '-ac', '1', '-c:a', 'pcm_s16le', '-f', 'wav', tmpWav
    ], { timeout: (sec + 12) * 1000 });
    const stat = fs.statSync(tmpWav);
    if (stat.size < 4000) throw new Error('empty stream');
    res.setHeader('Content-Type', 'audio/wav');
    res.setHeader('Content-Length', String(stat.size));
    const rs = fs.createReadStream(tmpWav);
    rs.on('close', () => fs.rm(tmpWav, { force: true }, () => {}));
    rs.pipe(res);
  } catch (e) {
    fs.rm(tmpWav, { force: true }, () => {});
    res.status(502).send(e.message || 'radio stream failed');
  }
});

if (require.main === module) {
  app.listen(PORT, '0.0.0.0', () => {
    console.log(`fon-downloader מאזין בפורט ${PORT} (שרת POT: ${POT_BASE_URL}, מגבלה יומית: ${MAX_DAILY_DOWNLOADS})`);
  });
}

module.exports = { app, translateYtDlpErrorHe, getCookiesStatus, checkYouTubeDailyQuota, recordYouTubeDownload, MAX_DAILY_DOWNLOADS };
