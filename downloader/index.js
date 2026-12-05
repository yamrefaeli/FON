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
const WARP_PROXY = String(process.env.YTDLP_PROXY || 'http://127.0.0.1:8118').trim();
const JOBS_ROOT = path.join(os.tmpdir(), 'fon_jobs');
fs.mkdirSync(JOBS_ROOT, { recursive: true });

const YTDLP = process.env.YTDLP_BIN || '/opt/venv/bin/yt-dlp';
const PIP = '/opt/venv/bin/pip';
const FFMPEG = process.env.FFMPEG_BIN || 'ffmpeg';
const FFPROBE = process.env.FFPROBE_BIN || 'ffprobe';
const MAX_CONCURRENT_JOBS = 2;
const JOB_TTL_MS = 20 * 60 * 1000;
const ytdlpEnv = { ...process.env, YT_DLP_POT_PROVIDER_URL: POT_BASE_URL };

const jobs = new Map();
const safeFilename = name => (String(name || 'media').replace(/[\\/:*?"<>|\x00-\x1f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 90) || 'media');

function checkAuth(req, res, next) {
  if (!SECRET) return next();
  const provided = String(req.get('x-downloader-secret') || req.query.secret || '').trim();
  if (provided !== SECRET) return res.status(403).json({ ok: false, error: 'forbidden' });
  next();
}

function getCookiesArgs() {
  const b64 = String(process.env.YTDLP_COOKIES_B64 || '').trim();
  if (!b64) return [];
  const p = path.join(os.tmpdir(), 'yt_cookies.txt');
  try {
    const decoded = Buffer.from(b64, 'base64').toString('utf8');
    if (decoded.trim()) {
      fs.writeFileSync(p, decoded);
      return ['--cookies', p];
    }
  } catch (e) {}
  return [];
}

function baseYtDlpArgs(extraClientArgs = null, useProxy = false) {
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
  if (useProxy && WARP_PROXY) {
    args.push('--proxy', WARP_PROXY);
  }
  return [...args, ...getCookiesArgs()];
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
  checked_at: 0
};

async function probeWarp() {
  if (!WARP_PROXY) return { ok: false, ip: '', status: 'disabled' };
  try {
    const { stdout } = await execFileP('curl', [
      '-sf', '--max-time', '6', '--proxy', WARP_PROXY, 'https://www.cloudflare.com/cdn-cgi/trace'
    ], { timeout: 7500 });
    const warpMatch = /^warp=(.+)$/m.exec(stdout);
    const ipMatch = /^ip=(.+)$/m.exec(stdout);
    const warpVal = warpMatch ? warpMatch[1].trim() : '';
    const ok = /^on|plus$/i.test(warpVal);
    healthState.warp_ok = ok;
    healthState.warp_status = warpVal;
    healthState.warp_ip = ipMatch ? ipMatch[1].trim() : '';
    return { ok, ip: healthState.warp_ip, status: warpVal };
  } catch (e) {
    healthState.warp_ok = false;
    healthState.warp_status = 'err';
    return { ok: false, error: String(e.message || e).slice(0, 120) };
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
  const [pot, warp] = await Promise.all([pingPotServer(), probeWarp()]);
  healthState.pot_server_ok = pot.ok;
  healthState.pot_version = pot.version || healthState.pot_version || '';
  healthState.warp_ok = warp.ok;
  healthState.ready = !!(healthState.ytdlp_version && healthState.ffmpeg);
  healthState.checked_at = Date.now();
  return healthState;
}

setTimeout(() => refreshHealthState().catch(() => {}), 1000).unref();
setTimeout(() => refreshHealthState().catch(() => {}), 8000).unref();
setInterval(() => refreshHealthState().catch(() => {}), 60000).unref();

async function buildYtDlpAttempts() {
  if (!healthState.warp_ok && Date.now() - healthState.checked_at > 5000) {
    await probeWarp();
  }
  const clientSpecs = [
    { label: 'tv_embed', spec: 'youtube:player_client=tv,web_embedded;player_skip=webpage' },
    { label: 'mweb_safari', spec: 'youtube:player_client=mweb,tv,web_safari' },
    { label: 'ios_android', spec: 'youtube:player_client=ios_producer,android_vr,tv_downgraded' }
  ];
  const attempts = [];
  if (healthState.warp_ok) {
    for (const c of clientSpecs) attempts.push({ label: `warp:${c.label}`, spec: c.spec, useProxy: true });
    for (const c of clientSpecs.slice(0, 2)) attempts.push({ label: `direct:${c.label}`, spec: c.spec, useProxy: false });
  } else {
    for (const c of clientSpecs) attempts.push({ label: `direct:${c.label}`, spec: c.spec, useProxy: false });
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
    ], { timeout: 20000 });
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

// Background yt-dlp self-updater (non-blocking)
async function updateYtDlpQuiet() {
  try {
    console.log('[updater] checking yt-dlp update...');
    await execFileP(PIP, ['install', '--no-cache-dir', '-U', 'yt-dlp[default]'], { timeout: 120000 });
    const { stdout } = await execFileP(YTDLP, ['--version'], { timeout: 10000 });
    healthState.ytdlp_version = String(stdout).trim();
    console.log('[updater] yt-dlp version:', healthState.ytdlp_version);
  } catch (e) {
    console.warn('[updater] note:', e.message);
  }
}

setTimeout(updateYtDlpQuiet, 5 * 60 * 1000).unref();
setInterval(updateYtDlpQuiet, 12 * 3600 * 1000).unref();

// Instantaneous health check (<1ms, zero subprocesses so Render never kills busy downloads)
app.get('/health', (req, res) => {
  const activeJobs = [...jobs.values()].filter(j => j.status === 'running' || j.status === 'queued').length;
  res.status(200).json({
    ok: true,
    ...healthState,
    active_jobs: activeJobs,
    uptime_s: Math.round(process.uptime())
  });
});

app.get('/diag', checkAuth, async (req, res) => {
  await refreshHealthState();
  const testUrl = String(req.query.url || '').trim();
  let ytdlpVerbose = '';
  if (testUrl && /^https?:\/\//i.test(testUrl)) {
    const attempts = await buildYtDlpAttempts();
    const first = attempts[0];
    try {
      const { stdout, stderr } = await execFileP(YTDLP, [
        ...baseYtDlpArgs(first.spec, first.useProxy),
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

// Resolve direct stream URL + metadata via yt-dlp + bgutil + WARP
app.post('/resolve', checkAuth, async (req, res) => {
  const url = String((req.body && req.body.url) || '').trim();
  if (!url || !/^https?:\/\//i.test(url)) {
    return res.status(400).json({ ok: false, error: 'valid url required' });
  }
  const mode = String((req.body && req.body.mode) || 'audio').toLowerCase() === 'video' ? 'video' : 'audio';
  const quality = String((req.body && req.body.quality) || '480').replace(/\D/g, '') || '480';
  const fmt = formatSelector(mode, quality);
  const sortArgs = sortArgsForMode(mode, quality);

  const attempts = await buildYtDlpAttempts();
  const errs = [];
  for (const att of attempts) {
    try {
      const args = [
        ...baseYtDlpArgs(att.spec, att.useProxy),
        '--dump-single-json',
        '--skip-download',
        '-f', fmt,
        ...sortArgs,
        url
      ];
      const { stdout } = await execFileP(YTDLP, args, { timeout: 28000, maxBuffer: 8 * 1024 * 1024, env: ytdlpEnv });
      const info = JSON.parse(stdout);
      let streamUrl = info.url || '';
      if (!streamUrl && Array.isArray(info.requested_formats) && info.requested_formats.length) {
        streamUrl = info.requested_formats[0].url || '';
      }
      if (!streamUrl && Array.isArray(info.formats)) {
        const audio = info.formats.filter(f => f.url && f.acodec && f.acodec !== 'none').sort((a, b) => (b.abr || 0) - (a.abr || 0))[0];
        streamUrl = (audio && audio.url) || '';
      }
      if (!streamUrl) throw new Error('no stream url in metadata');
      return res.json({
        ok: true,
        strategy: att.label,
        title: info.title || '',
        durationSec: Math.round(Number(info.duration) || 0),
        streamUrl,
        ext: info.ext || (mode === 'video' ? 'mp4' : 'm4a'),
        mimeType: mode === 'video' ? 'video/mp4' : 'audio/mp4',
        webpageUrl: info.webpage_url || url
      });
    } catch (e) {
      const msg = String(e.stderr || e.message || e).split('\n').filter(Boolean).slice(-2).join(' ').slice(0, 220);
      errs.push(`${att.label}: ${msg}`);
    }
  }
  const summary = errs.join(' | ').slice(0, 700);
  console.warn('[resolve failed]', summary);
  return res.status(502).json({ ok: false, error: summary || 'resolve failed', attempts: errs });
});

function runYtDlpDownload(job, url, mode, quality, format, outTemplate, maxDurationSec) {
  const attemptOne = (att) => new Promise((resolve, reject) => {
    const args = [
      ...baseYtDlpArgs(att.spec, att.useProxy),
      '--newline',
      '--progress',
      '-f', formatSelector(mode, quality),
      ...sortArgsForMode(mode, quality),
      '-o', outTemplate
    ];
    if (format === 'mp3') {
      args.push('-x', '--audio-format', 'mp3', '--audio-quality', '128K');
    } else if (mode === 'video') {
      args.push('--merge-output-format', 'mp4');
    }
    if (maxDurationSec > 0) {
      args.push('--download-sections', `*0-${maxDurationSec}`);
    }
    args.push(url);

    const proc = spawn(YTDLP, args, { stdio: ['ignore', 'pipe', 'pipe'], env: ytdlpEnv });
    let errBuf = '';
    const onLine = line => {
      const m = /\[download\]\s+(\d+(?:\.\d+)?)%/.exec(line);
      if (m) {
        const pct = Math.min(99, Math.max(0, Math.round(parseFloat(m[1]))));
        if (pct > job.percent) job.percent = pct;
      } else if (/\[ExtractAudio\]|\[Merger\]|\[VideoConvertor\]/i.test(line)) {
        job.phase = 'converting';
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
    const killTimer = setTimeout(() => {
      try { proc.kill('SIGKILL'); } catch (e) {}
    }, 240000);
    proc.on('close', code => {
      clearTimeout(killTimer);
      if (code === 0) return resolve();
      reject(new Error(errBuf.trim() || `yt-dlp exit ${code}`));
    });
    proc.on('error', err => {
      clearTimeout(killTimer);
      reject(err);
    });
  });

  return (async () => {
    const attempts = await buildYtDlpAttempts();
    const errs = [];
    for (const att of attempts) {
      try {
        await attemptOne(att);
        return;
      } catch (e) {
        const msg = String(e.message || e).split('\n').filter(Boolean).slice(-2).join(' ').slice(0, 180);
        errs.push(`${att.label}: ${msg}`);
        for (const fn of fs.readdirSync(job.dir)) {
          if (fn.startsWith('raw')) fs.rmSync(path.join(job.dir, fn), { force: true });
        }
      }
    }
    throw new Error(errs.join(' | ').slice(0, 700) || 'yt-dlp download failed');
  })();
}

async function splitMediaFileClean(inputFile, outDir, ext, durationSec, maxPartBytes) {
  const stat = fs.statSync(inputFile);
  if (stat.size <= maxPartBytes) return [inputFile];

  const runSegment = async (srcFile, subDir, segSec) => {
    fs.mkdirSync(subDir, { recursive: true });
    const pattern = path.join(subDir, `part_%02d.${ext}`);
    const args = ext === 'mp4'
      ? ['-y', '-v', 'error', '-i', srcFile, '-c', 'copy', '-map', '0', '-f', 'segment', '-segment_time', String(segSec), '-reset_timestamps', '1', '-movflags', '+faststart', pattern]
      : ['-y', '-v', 'error', '-i', srcFile, '-c', 'copy', '-f', 'segment', '-segment_time', String(segSec), '-reset_timestamps', '1', pattern];
    await execFileP(FFMPEG, args, { timeout: 120000 });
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
      await execFileP(FFMPEG, ['-y', '-v', 'error', '-i', p, '-vn', '-ac', '1', '-b:a', '64k', sqPath], { timeout: 90000 });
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

  const outTemplate = path.join(job.dir, 'raw.%(ext)s');
  await runYtDlpDownload(job, url, mode, quality, format, outTemplate, maxDurationSec);

  const rawFiles = fs.readdirSync(job.dir).filter(f => f.startsWith('raw') && !f.endsWith('.part') && !f.endsWith('.ytdl'));
  if (!rawFiles.length) throw new Error('no output file produced');
  let mainFile = path.join(job.dir, rawFiles[0]);

  job.phase = 'converting';
  job.percent = 100;

  let info = await probeMedia(mainFile);
  if (maxDurationSec > 0 && info.durationSec > maxDurationSec + 6) {
    const trimmed = path.join(job.dir, `trimmed${path.extname(mainFile)}`);
    await execFileP(FFMPEG, ['-y', '-v', 'error', '-t', String(maxDurationSec), '-i', mainFile, '-c', 'copy', trimmed], { timeout: 60000 });
    fs.rmSync(mainFile, { force: true });
    mainFile = trimmed;
    info = await probeMedia(mainFile);
  }

  let finalExt = format === 'wav8k' ? 'wav' : (mode === 'video' ? 'mp4' : 'mp3');
  if (format === 'wav8k') {
    const wavOut = path.join(job.dir, 'output.wav');
    await execFileP(FFMPEG, [
      '-y', '-v', 'error',
      ...(maxDurationSec > 0 ? ['-t', String(maxDurationSec)] : []),
      '-i', mainFile, '-vn', '-ar', '8000', '-ac', '1', '-c:a', 'pcm_s16le', '-f', 'wav', wavOut
    ], { timeout: 120000 });
    fs.rmSync(mainFile, { force: true });
    mainFile = wavOut;
    info = await probeMedia(mainFile);
  } else if (finalExt === 'mp3' && !mainFile.toLowerCase().endsWith('.mp3')) {
    const mp3Out = path.join(job.dir, 'output.mp3');
    await execFileP(FFMPEG, ['-y', '-v', 'error', '-i', mainFile, '-vn', '-b:a', '128k', mp3Out], { timeout: 120000 });
    fs.rmSync(mainFile, { force: true });
    mainFile = mp3Out;
    info = await probeMedia(mainFile);
  } else if (finalExt === 'mp4' && !mainFile.toLowerCase().endsWith('.mp4')) {
    const mp4Out = path.join(job.dir, 'output.mp4');
    await execFileP(FFMPEG, ['-y', '-v', 'error', '-i', mainFile, '-c', 'copy', '-movflags', '+faststart', mp4Out], { timeout: 120000 });
    fs.rmSync(mainFile, { force: true });
    mainFile = mp4Out;
    info = await probeMedia(mainFile);
  }

  let partPaths = [mainFile];
  if (info.size > maxPartBytes && format !== 'wav8k') {
    job.phase = 'splitting';
    job.partCountEst = Math.max(2, Math.ceil(info.size / (maxPartBytes * 0.85)));
    partPaths = await splitMediaFileClean(mainFile, job.dir, finalExt, info.durationSec, maxPartBytes);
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
    percent: 0,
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
    timer: setTimeout(() => cleanupJobFiles(jobId), JOB_TTL_MS)
  };
  job.timer.unref();
  jobs.set(jobId, job);

  processJob(job, { url, mode, quality, format, maxPartMb, maxDurationSec, title })
    .catch(err => {
      job.status = 'error';
      job.phase = 'error';
      job.error = String(err.message || err).slice(0, 300);
      console.error('[job error]', jobId, job.error);
    });

  return res.json({ ok: true, jobId });
});

app.get('/jobs/:id', checkAuth, (req, res) => {
  const job = jobs.get(req.params.id);
  if (!job) return res.status(404).json({ ok: false, error: 'job not found' });
  res.json({
    ok: true,
    id: job.id,
    status: job.status,
    phase: job.phase,
    percent: job.percent,
    title: job.title,
    mode: job.mode,
    quality: job.quality,
    format: job.format,
    durationSec: job.durationSec,
    totalBytes: job.totalBytes,
    partCount: job.parts.length,
    partCountEst: job.partCountEst,
    parts: job.parts.map(({ index, filename, size, mimeType }) => ({ index, filename, size, mimeType })),
    error: job.error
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

// Scoped Open-Meteo relay over Cloudflare WARP IP (prevents shared Render IP 429s)
app.get('/open-meteo', checkAuth, async (req, res) => {
  const u = new URL('https://api.open-meteo.com/v1/forecast');
  for (const [k, v] of Object.entries(req.query || {})) {
    if (k !== 'secret' && v !== undefined) u.searchParams.set(k, String(v));
  }
  const targetUrl = u.toString();
  const attempts = healthState.warp_ok && WARP_PROXY
    ? [['-sf', '--max-time', '12', '--proxy', WARP_PROXY, targetUrl], ['-sf', '--max-time', '12', targetUrl]]
    : [['-sf', '--max-time', '12', targetUrl]];
  let lastErr = '';
  for (const args of attempts) {
    try {
      const { stdout } = await execFileP('curl', args, { timeout: 14000, maxBuffer: 4 * 1024 * 1024 });
      const data = JSON.parse(stdout);
      if (data && data.daily) return res.json(data);
    } catch (e) {
      lastErr = String(e.message || e).slice(0, 180);
    }
  }
  return res.status(502).json({ ok: false, error: lastErr || 'open-meteo relay failed' });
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

app.listen(PORT, () => {
  console.log(`fon-downloader listening on port ${PORT} (POT server: ${POT_BASE_URL})`);
});
