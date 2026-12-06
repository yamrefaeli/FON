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

function translateYtDlpErrorHe(raw) {
  const s = String(raw || '');
  if (/sign in to confirm you.?re not a bot|login_required/i.test(s)) {
    return 'יוטיוב דורש אימות לחיבור משרת ענן (יש להגדיר עוגיות יוטיוב ב-YTDLP_COOKIES_TXT או פרוקסי ב-YTDLP_PROXY)';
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

function normalizeNetscapeCookies(raw) {
  let txt = String(raw || '').trim();
  if (!txt) return { text: '', lines: 0 };
  if (!txt.includes('\n') && txt.includes('\\n')) txt = txt.replace(/\\n/g, '\n');
  txt = txt.replace(/\r\n/g, '\n');
  const rawLines = txt.split('\n');
  const validCount = rawLines.filter(l => {
    const t = l.trim();
    return t && (!t.startsWith('#') || t.startsWith('#HttpOnly_')) && t.split('\t').length >= 6;
  }).length;
  if (!validCount) return { text: '', lines: 0 };
  if (!/^# Netscape HTTP Cookie File/i.test(txt)) {
    txt = '# Netscape HTTP Cookie File\n' + txt;
  }
  return { text: txt + (txt.endsWith('\n') ? '' : '\n'), lines: validCount };
}

function getCookiesStatus() {
  if (fs.existsSync(LIVE_COOKIES_PATH)) {
    try {
      const parsed = normalizeNetscapeCookies(fs.readFileSync(LIVE_COOKIES_PATH, 'utf8'));
      if (parsed.lines > 0) return { configured: true, lines: parsed.lines, source: 'admin', text: parsed.text, path: LIVE_COOKIES_PATH };
    } catch (e) {}
  }
  const envTxt = String(process.env.YTDLP_COOKIES_TXT || '').trim();
  if (envTxt) {
    const parsed = normalizeNetscapeCookies(envTxt);
    if (parsed.lines > 0) return { configured: true, lines: parsed.lines, source: 'env_txt', text: parsed.text, path: ENV_COOKIES_PATH };
  }
  const b64 = String(process.env.YTDLP_COOKIES_B64 || '').trim();
  if (b64) {
    try {
      const parsed = normalizeNetscapeCookies(Buffer.from(b64, 'base64').toString('utf8'));
      if (parsed.lines > 0) return { configured: true, lines: parsed.lines, source: 'env_b64', text: parsed.text, path: ENV_COOKIES_PATH };
    } catch (e) {}
  }
  return { configured: false, lines: 0, source: 'none', text: '', path: '' };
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
    '--js-runtimes', 'node',
    '--extractor-args', `youtubepot-bgutilhttp:base_url=${POT_BASE_URL}`
  ];
  if (extraClientArgs) {
    args.push('--extractor-args', extraClientArgs);
  }
  if (cookiesArgs.length) {
    args.push('--sleep-requests', '1');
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
  setTimeout(() => refreshHealthState().catch(() => {}), 1000).unref();
  setTimeout(() => refreshHealthState().catch(() => {}), 8000).unref();
  setInterval(() => refreshHealthState().catch(() => {}), 60000).unref();
}

async function buildYtDlpAttempts(url = '') {
  if (WARP_PROXY && !healthState.warp_ok && Date.now() - healthState.checked_at > 5000) {
    await probeWarp();
  }
  const cStat = getCookiesStatus();
  healthState.cookies_configured = cStat.configured;
  healthState.cookies_lines = cStat.lines;

  // Retry cookies after 30 minutes in case YouTube rate-limit was transient
  const cookiesUsable = cStat.configured && (!cookiesInvalidatedAt || (Date.now() - cookiesInvalidatedAt > 30 * 60 * 1000));
  const useProxyAvailable = Boolean(WARP_PROXY && (healthState.warp_ok || healthState.proxy_configured));

  // Non-YouTube URLs (SoundCloud, podcasts, direct media): simple clean attempt without YouTube client args
  if (url && !isYouTubeUrl(url)) {
    const simple = [{ label: 'direct:generic', spec: null, useProxy: false, allowCookies: false }];
    if (useProxyAvailable) simple.unshift({ label: 'proxy:generic', spec: null, useProxy: true, allowCookies: false });
    return simple;
  }

  const clientSpecs = [];
  if (cookiesUsable) {
    clientSpecs.push(
      { label: 'cookies_tv_safari', spec: 'youtube:player_client=tv,web_safari', allowCookies: true },
      { label: 'cookies_mweb_web', spec: 'youtube:player_client=mweb,web', allowCookies: true }
    );
  }
  // Always include cookie-less PO-Token fallbacks so rotated/expired cookies NEVER block downloads
  clientSpecs.push(
    { label: 'pot_mweb_safari', spec: 'youtube:player_client=mweb,web_safari', allowCookies: false },
    { label: 'pot_tv_embedded', spec: 'youtube:player_client=tv,web_embedded;player_skip=webpage', allowCookies: false },
    { label: 'pot_android_vr', spec: 'youtube:player_client=android_vr,ios', allowCookies: false }
  );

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
  healthState.cookies_lines = cStat.lines;
  healthState.cookies_valid = cStat.configured ? !cookiesInvalidatedAt : false;
  healthState.cookies_warning = cookiesWarning;
  healthState.proxy_configured = !!USER_PROXY_URL;
  res.status(200).json({
    ok: true,
    ...healthState,
    cookies_source: cStat.source,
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
  healthState.cookies_lines = parsed.lines;
  res.json({ ok: true, cookies_configured: true, cookies_valid: true, cookies_lines: parsed.lines, message: 'עוגיות יוטיוב עודכנו בהצלחה' });
});

app.delete('/admin/cookies', checkAuth, (req, res) => {
  fs.rmSync(LIVE_COOKIES_PATH, { force: true });
  fs.rmSync(ENV_COOKIES_PATH, { force: true });
  clearCookiesInvalid();
  const cStat = getCookiesStatus();
  healthState.cookies_configured = cStat.configured;
  healthState.cookies_lines = cStat.lines;
  res.json({ ok: true, cookies_configured: cStat.configured, cookies_lines: cStat.lines, message: 'עוגיות הפעילות הוסרו' });
});

app.get('/diag', checkAuth, async (req, res) => {
  await refreshHealthState();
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
  res.json({ ok: true, health: healthState, ytdlpVerbose });
});

app.get('/', (req, res) => res.json({ service: 'fon-downloader', ok: true, warp_ok: healthState.warp_ok }));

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
      durationSec: Math.round(Number(info.duration) || 0),
      streamUrl,
      ext: info.ext || (mode === 'video' ? 'mp4' : 'm4a'),
      mimeType: mode === 'video' ? 'video/mp4' : 'audio/mp4',
      webpageUrl: info.webpage_url || url
    };
  };

  const attempts = await buildYtDlpAttempts(url);
  const errs = [];
  let skipCookies = false;
  for (const att of attempts) {
    if (skipCookies && att.allowCookies) continue;
    try {
      const result = await tryResolve(url, att);
      if (att.allowCookies) clearCookiesInvalid();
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

  // Ironclad audio fallback: if YouTube blocked datacenter IP, resolve exact track on SoundCloud via oEmbed title
  if (mode === 'audio' && isYouTubeUrl(url)) {
    const fallbackTitle = reqTitle || await fetchYouTubeOEmbedTitle(url);
    if (fallbackTitle && fallbackTitle.length >= 3) {
      try {
        const scRes = await tryResolve(`scsearch1:${fallbackTitle}`, { label: 'fallback:soundcloud', spec: null, useProxy: false, allowCookies: false });
        return res.json({ ...scRes, fallbackSource: 'soundcloud', originalTitle: fallbackTitle });
      } catch (e) {
        errs.push(`fallback:soundcloud: ${String(e.message || e).slice(0, 140)}`);
      }
    }
  }

  const summary = errs.join(' | ').slice(0, 700);
  const errorHe = translateYtDlpErrorHe(summary);
  console.warn('[resolve failed]', summary);
  return res.status(502).json({ ok: false, error: summary || 'resolve failed', errorHe, attempts: errs });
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
    const args = ['-y', '-hide_banner', '-loglevel', 'error', '-progress', 'pipe:1', '-nostats', ...ffmpegArgs];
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

    // Stall-only watchdog: kill only if silent > 6 min or total runtime > 90 min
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
    const attempts = await buildYtDlpAttempts(url);
    const errs = [];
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

    // Ironclad audio fallback: download matching track from SoundCloud via YouTube oEmbed title
    if (mode === 'audio' && isYouTubeUrl(url)) {
      const fallbackTitle = (job.title && job.title !== 'media' ? job.title : '') || await fetchYouTubeOEmbedTitle(url);
      if (fallbackTitle && fallbackTitle.length >= 3) {
        try {
          job.percent = 0;
          job.etaSec = null;
          job.phase = 'downloading';
          job.phaseDetail = 'soundcloud_fallback';
          job.downloadStartedAt = Date.now();
          await attemptOne({ label: 'fallback:soundcloud', spec: null, useProxy: false, allowCookies: false }, `scsearch1:${fallbackTitle}`);
          return;
        } catch (e) {
          errs.push(`fallback:soundcloud: ${String(e.message || e).slice(0, 140)}`);
          cleanRaw();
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
    error: job.error,
    errorHe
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
  app.listen(PORT, () => {
    console.log(`fon-downloader מאזין בפורט ${PORT} (שרת POT: ${POT_BASE_URL})`);
  });
}

module.exports = { app, translateYtDlpErrorHe, getCookiesStatus };
