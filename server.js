const express = require('express');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile, spawn } = require('child_process');
const execFileP = require('util').promisify(execFile);

const weatherModule = require('./weatherModule');

const {
  createZipBuffer,
  createRtlDocxBuffer,
  buildRichRtlEmailHtml,
  formatRtlPlainText,
  buildStandaloneHtmlPage,
  normalizeSpokenEmailInput,
  spellEmailForHebrewSpeech,
  guessMimeByExt,
  buildSelfExtractingZipHtml
} = require('./fileBuilder');

const {
  CURATED_PODCASTS_AND_RADIO,
  musicStore,
  getMusicCatalog,
  findFullSongs,
  searchAudiusTracks,
  searchInternetArchiveMedia,
  searchDailymotionVideos,
  searchPeerTubeVideos,
  searchPublicTelegramChannel,
  extractTelegramPostMedia,
  searchGlobalMedia,
  searchPodcastsDirectory,
  fetchShowEpisodes,
  pickEpisode,
  resolveYoutubeAudioUrl,
  resolveSoundCloudPermalink,
  searchYoutubeVideos,
  checkFonDownloaderHealth,
  resolveViaFonDownloader,
  startFonDownloaderJob,
  pollFonDownloaderJob,
  getFonDownloaderPartUrl,
  deleteFonDownloaderJob,
  downloaderHeaders,
  safeFetch,
  readTextLimited,
  itemIdFor,
  formatDateHe
} = require('./mediaCatalog');

const {
  registerSessionFile,
  listSessionFiles,
  getSessionFile,
  findExistingMediaSessionFile,
  readSessionFileBuffer,
  readSessionFileText,
  editSessionFileText,
  renameSessionFile,
  deleteSessionFile,
  zipSessionFiles,
  trimOrConvertSessionMedia,
  buildSessionFilesPromptSummary,
  cleanupSessionFilesWorkspace,
  humanBytesHe
} = require('./sessionFiles');

const {
  ISRAEL_RAIL_STATIONS,
  resolveTargetIsraelDate,
  resolveRailStation,
  analyzeFullDayDepartures,
  fetchCurlBusFull,
  parseStopFromCurlBus,
  searchStopsBusNearby,
  fetchStopFromStride,
  parseLiveArrivalsFromCurlBus,
  queryMotLineSchedule,
  queryIsraelRailSchedule
} = require('./transitIsrael');

const {
  SAFE_MODEL_ENV_KEYS,
  getPaidGeminiKeys,
  getPaidModelConfig,
  hasExplicitPaidRequest,
  resolvePaidModelId,
  callPaidGeminiContent,
  generateMusicWithLyria,
  listAvailableGeminiModels,
  verifyGeminiModelExists,
  getRenderModelEnvVars,
  updateRenderModelEnvVar
} = require('./paidGeminiRender');

const {
  WIKI_UA,
  distillImageSubject,
  extractOriginalImageFilename,
  searchWebImagesMultiEngine
} = require('./imageSearch');

const {
  sanitizeAsciiHandle,
  resolveSocialHandles,
  deepScrapeTelegramChannel,
  searchTelegramGlobalVideos,
  extractInstagramPostMeta,
  searchInstagramVideos,
  splitPdfBuffer,
  downloadVerifiedDocument,
  deepFindDocuments
} = require('./deepMediaSearch');

const {
  extractSocialVideoMeta,
  searchSocialPlatformVideos,
  extractAudioFromMediaFile,
  fetchHtmlDocumentSmart,
  inlineHtmlAssetsBase64,
  extractInternalPageLinks,
  buildMediaAlbumIndexHtml
} = require('./socialAdvanced');

const {
  ensureAgentState,
  parseTurnSubtasks,
  beginTurnTask,
  compactToolOutcome,
  recordToolExecution,
  toolCallSignature,
  buildStepAntiDriftReminder,
  completeTurnTask,
  buildAgentLedgerContext
} = require('./agentOrchestrator');

const {
  cleanSpeechPostText,
  formatTimeAgoHe,
  parseChannelSpecs,
  fetchSocialFeedBatch,
  createVoiceFeedState,
  cleanupVoiceFeedState,
  fetchRotationBatch,
  formatPostForVoiceSpeech,
  buildVoiceFeedBatchEmailPayload
} = require('./voiceFeed');

const VERSION = '8.0.0';

const FFMPEG = process.env.FFMPEG_PATH || (() => { try { return require('ffmpeg-static'); } catch (e) { return null; } })();
const app = express();
app.use(express.urlencoded({ extended: true }));
app.use(express.json({ limit: '2mb' }));

// ============================================================================
// מפתחות, מודלים והגדרות מערכת (גרסה 5.0.0)
// ============================================================================
const keyList = v => String(v || '').split(',').map(s => s.trim()).filter(Boolean);
const uniqueList = arr => [...new Set(arr.filter(Boolean))];
const intEnv = (name, def, min, max) => {
  const n = parseInt(process.env[name], 10);
  return Math.min(max, Math.max(min, Number.isFinite(n) ? n : def));
};

const KEYS = keyList(process.env.GEMINI_API_KEYS);
// איחוד אוטומטי של מפתחות ה-TTS ומפתחות הטקסט למניעת חנק מכסה
const TTS_KEYS = uniqueList([...keyList(process.env.GEMINI_TTS_KEYS), ...KEYS]);
const GROQ_KEYS = keyList(process.env.GROQ_API_KEYS);
const CF_IMAGE_MODEL = String(process.env.CF_IMAGE_MODEL || '').trim() || '@cf/black-forest-labs/flux-1-schnell';
const CF_ACCOUNTS = (() => {
  const out = [];
  const raw = String(process.env.CF_WORKERS_ACCOUNTS || '').trim();
  if (raw) {
    if (raw.startsWith('[')) {
      try {
        for (const item of JSON.parse(raw)) {
          const aid = String(item.accountId || item.account_id || '').trim();
          const tok = String(item.token || item.apiToken || item.api_token || '').trim();
          if (aid && tok) out.push({ accountId: aid, token: tok });
        }
      } catch (e) {}
    } else {
      for (const pair of keyList(raw)) {
        const idx = pair.indexOf(':');
        if (idx > 0) {
          const aid = pair.slice(0, idx).trim();
          const tok = pair.slice(idx + 1).trim();
          if (aid && tok) out.push({ accountId: aid, token: tok });
        }
      }
    }
  }
  const singleAid = String(process.env.CF_ACCOUNT_ID || '').trim();
  const cfTokens = keyList(process.env.CF_API_TOKENS || process.env.CF_API_TOKEN || '');
  if (singleAid && cfTokens.length) {
    for (const tok of cfTokens) {
      if (!out.some(x => x.accountId === singleAid && x.token === tok)) {
        out.push({ accountId: singleAid, token: tok });
      }
    }
  }
  return out;
})();

const keyCooldownUntil = new Map();
function markKeyCooldown(key, status) {
  if (!key) return;
  const ms = (status === 401 || status === 403 || status === 402) ? 300000 : 60000;
  keyCooldownUntil.set(key, Date.now() + ms);
}
function pickKeyFromPool(list, rotField) {
  if (!list.length) return null;
  const now = Date.now();
  for (let i = 0; i < list.length; i++) {
    const idx = (rot[rotField] || 0) % list.length;
    rot[rotField] = (rot[rotField] || 0) + 1;
    const candidate = list[idx];
    const id = typeof candidate === 'string' ? candidate : candidate.token;
    if ((keyCooldownUntil.get(id) || 0) <= now) return candidate;
  }
  const idx = (rot[rotField] || 0) % list.length;
  rot[rotField] = (rot[rotField] || 0) + 1;
  return list[idx];
}

const MAPS_KEY = String(process.env.GOOGLE_MAPS_API_KEY || '').trim();
const SEARCH_KEY = String(process.env.GOOGLE_SEARCH_KEY || MAPS_KEY || KEYS[0] || '').trim();
const SEARCH_CX = String(process.env.GOOGLE_SEARCH_CX || '').trim();

const GROQ_BASE = process.env.GROQ_BASE || 'https://api.groq.com/openai/v1/chat/completions';
const GROQ_TRANSCRIBE_URL = 'https://api.groq.com/openai/v1/audio/transcriptions';
const GROQ_SEARCH_MODELS = uniqueList([
  ...keyList(process.env.GROQ_SEARCH_MODEL || 'openai/gpt-oss-120b,openai/gpt-oss-20b'),
  'openai/gpt-oss-20b'
]);
// חשיבה עמוקה תמיד ב-GPT-OSS 120B (עם גיבוי 20B), בלי תלות בהגדרות ישנות ב-Render
const GROQ_REASONING_MODELS = ['openai/gpt-oss-120b', 'openai/gpt-oss-20b'];
const GROQ_STAGGER_MS = Math.max(25, parseInt(process.env.GROQ_STAGGER_MS, 10) || 40);

// נשארים תמיד ב-Flash Lite: הגדרות ישנות ב-Render שמצביעות על מודל יקר יותר מסוננות.
// (אפשר לבטל את הסינון עם ALLOW_NON_LITE_MODELS=1)
const ALLOW_NON_LITE = process.env.ALLOW_NON_LITE_MODELS === '1';
const isLiteText = m => /flash-lite/i.test(m) && !/tts|image/i.test(m);
const TEXT_MODELS = uniqueList([
  ...keyList(process.env.TEXT_MODEL),
  ...keyList(process.env.TEXT_MODEL_FALLBACK),
  'gemini-3.5-flash-lite',
  'gemini-3.1-flash-lite'
]).filter(m => m !== 'none' && (ALLOW_NON_LITE || isLiteText(m)));

const IMAGE_MODEL = String(process.env.IMAGE_MODEL || '').trim() || 'gemini-3.1-flash-lite-image';
// הקול הזול ביותר. מודלי 3.1/2.5 TTS נסגרים ב-18.12.2026 ולכן אינם בשרשרת.
const TTS_LIST = uniqueList([
  ...keyList(process.env.TTS_MODEL).filter(m => ALLOW_NON_LITE || /flash-lite.*tts/i.test(m)),
  'gemini-3.8-flash-lite-tts'
]);

// נחום (גבר נחמד ונעים הליכות כבן 50): ברירת מחדל קול גברי בוגר (he-IL-Wavenet-B / Charon)
const VOICE = process.env.VOICE_MALE || process.env.VOICE || 'Charon';
const VOICE_BY = { male: VOICE, female: process.env.VOICE_FEMALE || 'Kore' };

const cleanExt = (v, def) => String(v === undefined ? def : v).replace(/^\/+|\/+$/g, '');
const EXT = cleanExt(process.env.EXT_PATH || '1') || '1';
const RESUME_EXT = cleanExt(process.env.RESUME_EXT === undefined ? '2' : process.env.RESUME_EXT, '2');
const CHAT_EXT = cleanExt(process.env.CHAT_EXT || '5') || '5';
const WEATHER_EXT = cleanExt(process.env.WEATHER_EXT || '6') || '6';
const rawBookmarksExt = cleanExt(process.env.BOOKMARKS_EXT === undefined ? '' : process.env.BOOKMARKS_EXT, '');
const BOOKMARKS_EXT = (rawBookmarksExt && rawBookmarksExt !== WEATHER_EXT) ? rawBookmarksExt : '';
const LIVE_STREAM_EXT = cleanExt(process.env.LIVE_STREAM_EXT, '7');
const MEDIA_PLAYER_EXT = cleanExt(process.env.MEDIA_PLAYER_EXT || '8') || '8';
const HISTORY_EXT = cleanExt(process.env.HISTORY_EXT, '9');

const TOKEN = process.env.YEMOT_TOKEN ||
  (process.env.YEMOT_API_USERNAME && process.env.YEMOT_API_PASSWORD
    ? process.env.YEMOT_API_USERNAME + ':' + process.env.YEMOT_API_PASSWORD
    : '');

const YM = process.env.YEMOT_BASE || 'https://www.call2all.co.il/ym/api/';
const GBASE = process.env.GEMINI_BASE || 'https://generativelanguage.googleapis.com/v1beta/models/';

// כתובת השרת הציבורית — Render מגדיר את RENDER_EXTERNAL_URL אוטומטית
const PUBLIC_URL = String(process.env.PUBLIC_URL || process.env.RENDER_EXTERNAL_URL || '').trim().replace(/\/+$/, '');
// אופציונלי: אם מוגדר API_SECRET, כל פנייה לשלוחות חייבת לכלול key=<הסוד>
const API_SECRET = String(process.env.API_SECRET || '').trim();

const BUDGET = Number(process.env.TURN_BUDGET_MS) || 150000;
const REC_MAX = String(Math.max(60, parseInt(process.env.REC_MAX, 10) || 300)); // ברירת מחדל: 300 שניות
const REC_SILENCE = String(intEnv('REC_SILENCE_SEC', 3, 2, 5));
const KB_WAIT = intEnv('KBD_WAIT', 45, 10, 120);
const WAIT_SEC = intEnv('INPUT_WAIT_SEC', 8, 3, 20);
const DAILY_TURN_LIMIT = intEnv('DAILY_TURN_LIMIT', 200, 10, 100000);
const DAILY_DOWNLOAD_LIMIT = intEnv('DAILY_DOWNLOAD_LIMIT', 50, 1, 500);
const LIBRARY_SIZE = intEnv('LIBRARY_SIZE', 15, 3, 60);
const MEDIA_MAX_SEC = intEnv('MEDIA_MAX_MINUTES', 180, 10, 360) * 60;
const PART_SEC = intEnv('MEDIA_PART_MINUTES', 20, 1, 45) * 60;
const MIN_SONG_SEC = intEnv('MIN_SONG_SECONDS', 95, 0, 600);
const CRAWLER_UA = 'Mozilla/5.0 (compatible; KavAI/5.0)';

// שגיאה עם ניסוח כנה שאפשר להשמיע למתקשר
class UserError extends Error {
  constructor(message) { super(message); this.userMessage = message; }
}

// ============================================================================
// שעון ישראל (Asia/Jerusalem) ונרמול זמנים
// ============================================================================
function getIsraelOffsetMinutes(date = new Date()) {
  try {
    const utcStr = date.toLocaleString('en-US', { timeZone: 'UTC' });
    const ilStr = date.toLocaleString('en-US', { timeZone: 'Asia/Jerusalem' });
    return Math.round((new Date(ilStr) - new Date(utcStr)) / 60000);
  } catch (e) {
    return 120;
  }
}

function formatOffset(offsetMin) {
  const sign = offsetMin >= 0 ? '+' : '-';
  const abs = Math.abs(offsetMin);
  return `${sign}${String(Math.floor(abs / 60)).padStart(2, '0')}:${String(abs % 60).padStart(2, '0')}`;
}

function nowIsraelInfo(date = new Date()) {
  const offsetMin = getIsraelOffsetMinutes(date);
  const offsetStr = formatOffset(offsetMin);
  const parts = {};
  for (const p of new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jerusalem',
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false
  }).formatToParts(date)) {
    parts[p.type] = p.value;
  }
  const hh = parts.hour === '24' ? '00' : parts.hour;
  const isoLocal = `${parts.year}-${parts.month}-${parts.day}T${hh}:${parts.minute}:${parts.second}${offsetStr}`;
  const humanHe = new Intl.DateTimeFormat('he-IL', {
    timeZone: 'Asia/Jerusalem',
    weekday: 'long', day: 'numeric', month: 'long', year: 'numeric',
    hour: '2-digit', minute: '2-digit', hour12: false
  }).format(date);
  const shortStamp = `${parts.day}/${parts.month} ${hh}:${parts.minute}`;
  return { isoLocal, humanHe, offsetStr, offsetMin, parts: { ...parts, hour: hh }, shortStamp };
}

function addIsraelCalendarDays(baseYmd, daysToAdd) {
  const [y, m, d] = baseYmd.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + daysToAdd, 12, 0, 0));
  return dt.toISOString().slice(0, 10);
}

function buildIsraelDateAtClock(ymd, hhNum, mmNum = 0, ssNum = 0) {
  const hh = String(Math.min(23, Math.max(0, Number(hhNum) || 0))).padStart(2, '0');
  const mm = String(Math.min(59, Math.max(0, Number(mmNum) || 0))).padStart(2, '0');
  const ss = String(Math.min(59, Math.max(0, Number(ssNum) || 0))).padStart(2, '0');
  const approx = new Date(`${ymd}T12:00:00Z`);
  const off = formatOffset(getIsraelOffsetMinutes(Number.isNaN(approx.getTime()) ? new Date() : approx));
  const parsed = new Date(`${ymd}T${hh}:${mm}:${ss}${off}`);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function parseIsraelTimeInput(raw, dateHint = '') {
  if (!raw) return null;
  const s = String(raw).trim();
  const hint = String(dateHint || '').trim();
  if (!s || /^now$/i.test(s) || s === 'עכשיו') return null;

  const relMatch = /^\+?\s*(\d{1,4})\s*(?:m|min|mins|minutes|דקות)$/i.exec(s);
  if (relMatch) return new Date(Date.now() + Number(relMatch[1]) * 60000).toISOString();

  if (/^\d{10,13}$/.test(s)) {
    const ms = s.length === 10 ? Number(s) * 1000 : Number(s);
    return ms > Date.now() - 120000 ? new Date(ms).toISOString() : null;
  }

  if (/(?:Z|[+-]\d{2}:\d{2})$/i.test(s)) {
    const parsed = new Date(s);
    if (!Number.isNaN(parsed.getTime())) return parsed.getTime() < Date.now() - 300000 ? null : parsed.toISOString();
  }

  const noTzMatch = /^(\d{4}-\d{2}-\d{2})[T\s](\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(s);
  if (noTzMatch) {
    const parsed = buildIsraelDateAtClock(noTzMatch[1], noTzMatch[2], noTzMatch[3], noTzMatch[4] || 0);
    if (parsed) return parsed.getTime() < Date.now() - 300000 ? null : parsed.toISOString();
  }

  const nowInfo = nowIsraelInfo();
  const todayYmd = `${nowInfo.parts.year}-${nowInfo.parts.month}-${nowInfo.parts.day}`;
  const combined = `${hint} ${s}`.trim();

  let targetYmd = todayYmd;
  let hasExplicitDate = false;
  let hasWeekdayOnly = false;

  const ymdM = /(\d{4}-\d{2}-\d{2})/.exec(combined);
  if (ymdM) {
    targetYmd = ymdM[1];
    hasExplicitDate = true;
  } else if (/מחרתיים/.test(combined)) {
    targetYmd = addIsraelCalendarDays(todayYmd, 2);
    hasExplicitDate = true;
  } else if (/מחר/.test(combined)) {
    targetYmd = addIsraelCalendarDays(todayYmd, 1);
    hasExplicitDate = true;
  } else if (/היום/.test(combined)) {
    targetYmd = todayYmd;
    hasExplicitDate = true;
  } else {
    const dowMap = {
      'ראשון': 0, 'א': 0, 'שני': 1, 'ב': 1, 'שלישי': 2, 'ג': 2,
      'רביעי': 3, 'ד': 3, 'חמישי': 4, 'ה': 4, 'שישי': 5, 'ו': 5, 'שבת': 6
    };
    const wdWordM = /(?:ביום|יום)?\s*(ראשון|שני|שלישי|רביעי|חמישי|שישי|שבת)/.exec(combined);
    const wdLetM = /(?:ביום|יום)\s*([א-ו])(?=['׳\s]|$)/.exec(combined);
    const tok = (wdWordM && wdWordM[1]) || (wdLetM && wdLetM[1]);
    if (tok && dowMap[tok] !== undefined) {
      const [yy, mm, dd] = todayYmd.split('-').map(Number);
      const curDow = new Date(Date.UTC(yy, mm - 1, dd, 12, 0, 0)).getUTCDay();
      const delta = (dowMap[tok] - curDow + 7) % 7;
      targetYmd = addIsraelCalendarDays(todayYmd, delta);
      hasExplicitDate = true;
      hasWeekdayOnly = true;
    }
  }

  const timeCleaned = s
    .replace(/\d{4}-\d{2}-\d{2}/g, ' ')
    .replace(/מחרתיים|מחר|היום/g, ' ')
    .replace(/(?:ביום|יום)?\s*(?:ראשון|שני|שלישי|רביעי|חמישי|שישי|שבת)/g, ' ')
    .replace(/(?:ביום|יום)\s*[א-ו]['׳]?/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  const HEB_HOUR_MAP = {
    'שתים עשרה': '12', 'שתיים עשרה': '12', 'אחת עשרה': '11',
    'אחת': '1', 'אחד': '1', 'שתיים': '2', 'שתים': '2',
    'שלוש': '3', 'ארבע': '4', 'חמש': '5', 'שש': '6',
    'שבע': '7', 'שמונה': '8', 'תשע': '9', 'עשר': '10'
  };
  let fracMin = null;
  let minusHour = 0;
  const normTime = timeCleaned
    .replace(/ו?שלושת\s*רבעי/g, () => { fracMin = 45; return ' '; })
    .replace(/וחצי(?:\s+השעה)?/g, () => { fracMin = 30; return ' '; })
    .replace(/ורבע/g, () => { fracMin = 15; return ' '; })
    .replace(/רבע\s+ל[-\s]?/g, () => { fracMin = 45; minusHour = 1; return ' '; })
    .replace(/(?:עשרה|עשר)\s+ל[-\s]?/g, () => { fracMin = 50; minusHour = 1; return ' '; })
    .replace(/(?:חמישה|חמשה|חמש)\s+ל[-\s]?/g, () => { fracMin = 55; minusHour = 1; return ' '; })
    .replace(/(^|[\s-])((?:בשעה\s+|שעה\s+|עד\s+)|(?:[בל]-?))?(שתים\s+עשרה|שתיים\s+עשרה|אחת\s+עשרה|אחת|אחד|שתיים|שתים|שלוש|ארבע|חמש|שש|שבע|שמונה|תשע|עשר)(?=\s|$)/g,
      (_, lead, pref, word) => `${lead}${pref || ''}${HEB_HOUR_MAP[word.replace(/\s+/g, ' ')] || word}`)
    .replace(/\s+/g, ' ')
    .trim();

  let hh = null, mm = 0, ss = 0;
  const hmMatch = /(\d{1,2}):(\d{2})(?::(\d{2}))?/.exec(normTime);
  if (hmMatch) {
    hh = Number(hmMatch[1]);
    mm = Number(hmMatch[2]);
    ss = Number(hmMatch[3] || 0);
  } else {
    const hasPeriodCue = /בבוקר|לפנות בוקר|בוקר|בצהריים|צהריים|אחר הצהריים|אחה"צ|אחה״צ|אחהצ|לפנות ערב|בערב|ערב|בלילה|לילה|חצות/.test(combined);
    const bareHourM = /(?:^|[\s-])(?:בשעה\s+|שעה\s+|עד\s+|ב-?|ל-?)?(\d{1,2})(?=\s|$)/.exec(normTime);
    if (bareHourM && (hasPeriodCue || hasExplicitDate || fracMin !== null)) {
      hh = Number(bareHourM[1]);
    } else if (/חצות/.test(combined)) {
      hh = 0;
    }
    if (hh !== null && fracMin !== null) mm = fracMin;
  }

  if (hh === null || Number.isNaN(hh) || hh > 23) return null;

  const isMorning = /בבוקר|לפנות בוקר|בוקר/.test(combined);
  const isNoon = /בצהריים|צהריים/.test(combined) && !/אחר הצהריים/.test(combined);
  const isPm = /אחר הצהריים|אחה"צ|אחה״צ|אחהצ|לפנות ערב|בערב|ערב/.test(combined);
  const isNight = /בלילה|לילה|חצות/.test(combined);

  if (isPm && hh >= 1 && hh <= 11) hh += 12;
  else if (isNoon && hh >= 1 && hh <= 5) hh += 12;
  else if (isNight) {
    if (hh === 12) hh = 0;
    else if (hh >= 6 && hh <= 11) hh += 12;
  } else if (isMorning && hh === 12) {
    hh = 0;
  }
  if (!hmMatch && minusHour) hh = (hh - minusHour + 24) % 24;

  let candidate = buildIsraelDateAtClock(targetYmd, hh, mm, ss);
  if (!candidate) return null;

  if (!hasExplicitDate && candidate.getTime() < Date.now() - 300000) {
    candidate = buildIsraelDateAtClock(addIsraelCalendarDays(targetYmd, 1), hh, mm, ss);
  } else if (hasWeekdayOnly && candidate.getTime() < Date.now() - 300000) {
    candidate = buildIsraelDateAtClock(addIsraelCalendarDays(targetYmd, 7), hh, mm, ss);
  }
  if (!candidate || candidate.getTime() < Date.now() - 300000) return null;
  return candidate.toISOString();
}

function nextMorningIsraelIso() {
  const info = nowIsraelInfo();
  let target = new Date(`${info.parts.year}-${info.parts.month}-${info.parts.day}T07:00:00${info.offsetStr}`);
  if (Number(info.parts.hour) >= 7) target = new Date(target.getTime() + 86400000);
  return target.toISOString();
}

// ============================================================================
// עזרי כללי, שיחות פעילות ותקציב זמן
// ============================================================================
function parseRadioFeeds() {
  let parsed = [];
  try {
    const rawFeeds = String(process.env.RADIO_FEEDS || '').trim().replace(/^'+|'+$/g, '');
    if (rawFeeds) parsed = JSON.parse(rawFeeds);
  } catch (e) { parsed = []; }
  return (Array.isArray(parsed) ? parsed : [])
    .map(f => {
      if (!f || !f.n) return null;
      let u = String(f.u || '').trim();
      const mdMatch = /^\[([^\]]+)\]\((https?:\/\/[^)]+)\)$/.exec(u);
      if (mdMatch) u = mdMatch[2];
      if (u.includes('2ee97a4e-8795-4260-9648-accf00a38c6a')) u = 'https://www.spreaker.com/show/6095076/episodes/feed';
      return /^https?:\/\//i.test(u) ? { n: String(f.n).trim(), u } : null;
    })
    .filter(Boolean);
}
const RADIO_FEEDS = parseRadioFeeds();

const sleep = ms => new Promise(r => setTimeout(r, ms));
const isBudget = e => !!(e && e.budget);
const rot = { text: 0, tts: 0, groq: 0 };
const RETRY_STATUS = [429, 500, 502, 503, 504];
const digitsOnly = v => String(v || '').replace(/\D/g, '');
const clip = (v, n) => String(v == null ? '' : v).replace(/\s+/g, ' ').trim().slice(0, n);
const newId = prefix => prefix + '_' + Date.now().toString(36) + crypto.randomBytes(2).toString('hex');

// הפרדה מלאה לפי מתקשר + מזהה שיחה
const calls = {};
const activeCallsByPhone = {};
const bgTasksByPhone = {};
const bgPendingEmails = {};
const activeLiveRecordings = new Map();

function decodeHtmlEntities(str) {
  return String(str || '')
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;|&#0*34;/gi, '"')
    .replace(/&apos;|&#0*39;/gi, "'")
    .replace(/&#8211;|&#8212;/g, '-')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&#(\d+);/g, (_, code) => {
      const n = Number(code);
      return n > 31 && n < 65535 ? String.fromCharCode(n) : ' ';
    });
}

const stripHtml = h => decodeHtmlEntities(
  String(h || '')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<nav[\s\S]*?<\/nav>/gi, ' ')
    .replace(/<footer[\s\S]*?<\/footer>/gi, ' ')
    .replace(/<[^>]+>/g, '. ')
).replace(/\s*\.\s*\.\s*/g, '. ').replace(/\s+/g, ' ').trim();

async function http(url, opt, ms, deadline) {
  const left = deadline ? deadline - Date.now() : ms;
  if (left < 700) { const e = new Error('turn budget exhausted'); e.budget = true; throw e; }
  return fetch(url, { ...opt, signal: AbortSignal.timeout(Math.min(ms, left)) });
}

// הודעת ביניים חיה: נרשמת רק למשימה שעדיין מחוברת לשיחה, והקול שלה מוכן מראש
function pushStatus(t, text) {
  const job = t && t.job;
  if (!job || !text || job.cancelled || job.detached) return;
  const clean = String(text).replace(/[*#_\[\]]/g, '').replace(/\s+/g, ' ').trim().slice(0, 160);
  if (!clean || job.queue[job.queue.length - 1] === clean) return;
  job.queue.push(clean);
  sysClip(t.session || t, clean, 16000).catch(() => {});
  if (job.wake) { const fn = job.wake; job.wake = null; fn(); }
}

function pushJobProgress(job, sOrTurn, text, { force = false, kind = 'phase' } = {}) {
  if (!job || !text || job.cancelled || job.detached) return;
  const clean = String(text).replace(/[*#_\[\]]/g, '').replace(/\s+/g, ' ').trim().slice(0, 160);
  if (!clean) return;
  job.lastActivityAt = Date.now();
  job.progressQueue = job.progressQueue || [];
  if (job.lastQueuedProgress === clean) return;
  job.lastQueuedProgress = clean;
  job.latestProgress = '';

  const entry = { text: clean, kind, at: Date.now() };
  if (kind === 'percent') {
    const idx = job.progressQueue.findIndex(x => x && x.kind === 'percent');
    if (idx >= 0) job.progressQueue[idx] = entry;
    else job.progressQueue.push(entry);
  } else {
    job.progressQueue.push(entry);
  }
  while (job.progressQueue.length > 8) job.progressQueue.shift();

  const session = (sOrTurn && sOrTurn.session) || sOrTurn;
  if (session) sysClip(session, clean, 14000).catch(() => {});
  if (job.wake && (force || kind === 'percent' || Date.now() - (job.lastProgressSentAt || 0) >= 3500)) {
    const fn = job.wake;
    job.wake = null;
    fn();
  }
}

// ============================================================================
// מדידת צריכה (טוקנים והערכת עלות לפי מחירון) ותקרה יומית לכל מתקשר
// ============================================================================
// דולר למיליון טוקנים, מחירון בתשלום. מחירי Flash Lite TTS מוכפלים מ-1.1.2027.
const PRICES = {
  'gemini-3.5-flash-lite': () => ({ in: 0.30, out: 2.50 }),
  'gemini-3.1-flash-lite': () => ({ in: 0.25, out: 1.50 }),
  'gemini-3.8-flash-lite-tts': () => (Date.now() < Date.parse('2027-01-01') ? { in: 0.50, out: 6 } : { in: 1, out: 12 })
};
const usage = { day: '', models: {}, turns: {} };

function usageToday() {
  const p = nowIsraelInfo().parts;
  const day = `${p.year}-${p.month}-${p.day}`;
  if (usage.day !== day) { usage.day = day; usage.models = {}; usage.turns = {}; }
  return usage;
}

function recordUsage(model, meta) {
  const u = usageToday();
  const m = u.models[model] || (u.models[model] = { calls: 0, in: 0, out: 0 });
  m.calls++;
  if (!meta) return;
  m.in += meta.promptTokenCount || 0;
  m.out += (meta.candidatesTokenCount || 0) + (meta.thoughtsTokenCount || 0);
}

function usageSummary() {
  const u = usageToday();
  let cost = 0;
  const lines = Object.entries(u.models).map(([model, m]) => {
    const price = PRICES[model] && PRICES[model]();
    const c = price ? (m.in * price.in + m.out * price.out) / 1e6 : null;
    if (c) cost += c;
    return `- \`${model}\`: ${m.calls} קריאות, ${m.in} טוקנים בקלט, ${m.out} בפלט${c === null ? '' : ` (כ-$${c.toFixed(4)})`}`;
  });
  return { day: u.day, lines, estimated_usd: Number(cost.toFixed(4)), turns: Object.values(u.turns).reduce((a, b) => a + b, 0) };
}

function takeDailyTurn(phone) {
  const u = usageToday();
  const k = phone || 'unknown';
  if ((u.turns[k] || 0) >= DAILY_TURN_LIMIT) return false;
  u.turns[k] = (u.turns[k] || 0) + 1;
  return true;
}

// ============================================================================
// זיכרון מתקשר: קריאה בטוחה (כשל קריאה לעולם לא דורס), ותור כתיבה אחד לכל מספר
// ============================================================================
const callerCache = {};
const memQueues = {};
const memLoading = {};

async function ymGet(command, params, timeoutMs = 8000) {
  const u = YM + command + '?' + new URLSearchParams({ token: TOKEN, ...params }).toString();
  const r = await fetch(u, { headers: { 'User-Agent': CRAWLER_UA }, signal: AbortSignal.timeout(timeoutMs) });
  const j = await r.json();
  return j;
}

async function writeYemotText(what, contents, timeoutMs = 8000) {
  const body = new URLSearchParams({ token: TOKEN, what, contents }).toString();
  const r = await fetch(YM + 'UploadTextFile', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': CRAWLER_UA },
    body,
    signal: AbortSignal.timeout(timeoutMs)
  });
  const j = await r.json().catch(() => ({}));
  return j.responseStatus === 'OK';
}

// status: 'ok' (יש תוכן) / 'missing' (אין קובץ) / 'error' (לא ידוע — אסור לדרוס)
async function readYemotText(what) {
  let j;
  try { j = await ymGet('GetTextFile', { what }, 6000); } catch (e) { return { status: 'error' }; }
  if (j.responseStatus === 'OK') {
    return j.contents ? { status: 'ok', contents: j.contents } : { status: 'missing' };
  }
  const msg = String(j.message || '');
  if (/not exist|not found|לא קיים/i.test(msg)) return { status: 'missing' };
  if (/token|auth|login|session|limit|permission|סיסמ|הרשא/i.test(msg)) return { status: 'error' };
  try {
    const slash = what.lastIndexOf('/');
    const dir = await ymGet('GetIVR2Dir', { path: what.slice(0, slash) || 'ivr2:/' }, 6000);
    if (dir.responseStatus !== 'OK') return { status: 'missing' };
    const base = what.slice(slash + 1);
    const listed = [...(dir.files || []), ...(dir.ini || [])].some(f => f && f.name === base);
    return { status: listed ? 'error' : 'missing' };
  } catch (e) { return { status: 'error' }; }
}

function memFilePath(phone) {
  const p = digitsOnly(phone);
  if (!p || !HISTORY_EXT || !TOKEN) return '';
  return `ivr2:/${HISTORY_EXT}/mem_${p}.ini`;
}

function normalizeCallerMemObj(p, raw) {
  const parsed = raw || {};
  const arr = (v, n) => (Array.isArray(v) ? v.slice(0, n) : []);
  const obj = v => ((v && typeof v === 'object' && !Array.isArray(v)) ? v : {});
  return {
    phone: p,
    vc: parsed.vc || '',
    pace: parsed.pace || '',
    len: parsed.len || '',
    email: parsed.email || '',
    notes: arr(parsed.notes, 20),
    conversations: arr(parsed.conversations, 18),
    episodeProgress: obj(parsed.episodeProgress),
    library: arr(parsed.library, 80),
    libraryFolders: arr(parsed.libraryFolders, 15).map(x => String(x || '').trim()).filter(Boolean),
    nextSlot: Number(parsed.nextSlot) || 0,
    found: arr(parsed.found, 30),
    follows: arr(parsed.follows, 15),
    socialFollows: arr(parsed.socialFollows, 10),
    voiceFeeds: arr(parsed.voiceFeeds, 12),
    alerts: arr(parsed.alerts, 10),
    bookmarks: arr(parsed.bookmarks, 30), // סימניות מגרסה 4 נשמרות
    completedBgTasks: arr(parsed.completedBgTasks, 8),
    savedPlaces: obj(parsed.savedPlaces),
    savedRoutes: arr(parsed.savedRoutes, 15),
    contacts: obj(parsed.contacts),
    lists: obj(parsed.lists),
    shortcuts: obj(parsed.shortcuts),
    reminders: arr(parsed.reminders, 15),
    weatherCity: parsed.weatherCity || null,
    tzintukRegistered: !!parsed.tzintukRegistered,
    lastCall: parsed.lastCall || null,
    lastActivity: (parsed.lastActivity && typeof parsed.lastActivity === 'object') ? parsed.lastActivity : null
  };
}

function encodeCallerMemoryIni(mem) {
  return 'b64=' + Buffer.from(JSON.stringify(mem), 'utf8').toString('base64url');
}

function tryRepairCallerJson(raw) {
  const s = String(raw || '').replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, '').trim();
  if (!s || s[0] !== '{') return null;
  try { return JSON.parse(s); } catch (e) {}
  // ניסיון חיתוך אחורה על כל אורך הקובץ עד פסיק או סוגר והשלמת סוגרים פתוחים
  for (let cut = s.length; cut > 2; cut--) {
    const ch = s[cut - 1];
    if (ch !== '}' && ch !== ']' && ch !== '"' && ch !== ',' && !/[0-9el]/.test(ch)) continue;
    let slice = s.slice(0, cut).replace(/,\s*$/, '');
    let inStr = false, esc = false;
    const stack = [];
    for (let i = 0; i < slice.length; i++) {
      const c = slice[i];
      if (esc) { esc = false; continue; }
      if (c === '\\' && inStr) { esc = true; continue; }
      if (c === '"') { inStr = !inStr; continue; }
      if (!inStr) {
        if (c === '{') stack.push('}');
        else if (c === '[') stack.push(']');
        else if ((c === '}' || c === ']') && stack[stack.length - 1] === c) stack.pop();
      }
    }
    if (inStr) slice += '"';
    slice = slice.replace(/,\s*$/, '') + stack.reverse().join('');
    try { return JSON.parse(slice); } catch (e) {}
  }
  return null;
}

function decodeCallerMemoryIni(raw) {
  const s = String(raw || '').trim();
  const m = /(?:^|\n)\s*b64=([A-Za-z0-9_-]+)/.exec(s);
  if (m && m[1]) {
    return JSON.parse(Buffer.from(m[1], 'base64url').toString('utf8'));
  }
  return JSON.parse(s);
}

async function loadCallerMemory(phone) {
  const p = digitsOnly(phone);
  if (!p) return null;
  const cached = callerCache[p];
  if (cached && Date.now() - cached.loadedAt < 600000) return cached.data;
  const what = memFilePath(p);
  if (!what) {
    callerCache[p] = { loadedAt: Date.now(), data: cached ? cached.data : normalizeCallerMemObj(p, {}) };
    return callerCache[p].data;
  }
  if (!memLoading[p]) {
    memLoading[p] = (async () => {
      const res = await readYemotText(what);
      let data = null;
      if (res.status === 'ok') {
        try {
          data = normalizeCallerMemObj(p, decodeCallerMemoryIni(res.contents));
          // אם הקובץ הישן עדיין היה ב-JSON גולמי, נשדרג אותו ברקע לפורמט b64 חסין
          if (!/^\s*b64=/.test(res.contents)) {
            writeYemotText(what, encodeCallerMemoryIni(data), 10000).catch(() => {});
          }
        } catch (e) {
          console.warn(`migrating/repairing legacy INI memory for caller ***${p.slice(-4)}`);
          const repaired = tryRepairCallerJson(res.contents);
          data = normalizeCallerMemObj(p, repaired || {});
          writeYemotText(what, encodeCallerMemoryIni(data), 10000).catch(() => {});
        }
      } else if (res.status === 'missing') {
        data = normalizeCallerMemObj(p, {});
      }
      if (data) {
        callerCache[p] = { loadedAt: Date.now(), data };
        return data;
      }
      if (callerCache[p]) return callerCache[p].data;
      // לא הצלחנו לקרוא מהרשת: זיכרון זמני שלא ייכתב לעולם על הקובץ הקיים
      return Object.assign(normalizeCallerMemObj(p, {}), { unsafe: true });
    })().finally(() => { delete memLoading[p]; });
  }
  return memLoading[p];
}

// כל שינוי בזיכרון עובר כאן, בתור, כדי ששתי פעולות במקביל לא ידרסו זו את זו
function updateCallerMemory(phone, mutator) {
  const p = digitsOnly(phone);
  if (!p) return Promise.resolve({ mem: null, saved: false });
  const run = async () => {
    const mem = await loadCallerMemory(p);
    if (!mem) return { mem: null, saved: false };
    const result = await mutator(mem);
    let saved = false;
    const what = memFilePath(p);
    if (!mem.unsafe && what) {
      try { saved = await writeYemotText(what, encodeCallerMemoryIni(mem), 10000); }
      catch (e) { console.error('memory save error:', e.message); }
    }
    return { mem, saved, result };
  };
  const next = (memQueues[p] || Promise.resolve()).then(run, run);
  memQueues[p] = next.catch(e => console.error('memory update error:', e.message));
  return next;
}

function buildSmartConversationTitle(questionText, answerText) {
  let q = String(questionText || '').replace(/^הבקשה הוקלדה במקשי הטלפון:\s*/, '').replace(/[*#_\[\]]/g, '').replace(/\s+/g, ' ').trim();
  if (!q || q === '[בקשה קולית]') {
    q = String(answerText || 'שיחה עם נחום').split(/[.!?]/)[0].trim();
  }
  const words = q.split(' ').slice(0, 8).join(' ');
  return words.slice(0, 65) || 'שיחה שמורה';
}

async function recordTurnInCallerHistory(s, questionText, answerText) {
  if (!s || !s.ph || !HISTORY_EXT) return;
  if (!s.convId) s.convId = newId('c');
  const convId = s.convId;
  await updateCallerMemory(s.ph, mem => {
    mem.vc = s.vc || '';
    mem.pace = s.pace || '';
    mem.len = s.len || '';
    const stamp = nowIsraelInfo().shortStamp;
    const cleanQ = clip(questionText || 'שאלה קולית', 350);
    const cleanA = clip(answerText, 2500);
    let conv = mem.conversations.find(c => c.id === convId);
    if (!conv) conv = { id: convId, title: buildSmartConversationTitle(cleanQ, cleanA), turns: [] };
    conv.updatedAt = stamp;
    conv.updatedMs = Date.now();
    conv.turns.push({ q: cleanQ, a: cleanA });
    if (conv.turns.length > 14) conv.turns = conv.turns.slice(-14);
    mem.conversations = [conv, ...mem.conversations.filter(c => c.id !== convId)].slice(0, 18);
    mem.lastCall = { callId: s.id || '', convId, at: Date.now() };
    mem.lastActivity = { type: 'chat', convId, title: conv.title, at: Date.now() };
  });
}

const historyFromConversation = conv => (conv.turns || []).flatMap(t => [
  { role: 'user', parts: [{ text: t.q }] },
  { role: 'model', parts: [{ text: t.a }] }
]);

let tzintukListsCache = { at: 0, lists: null };
let yemotUnitsCache = { at: 0, units: null };

// יצירת שלוחת הרשמה אישית לצנתוקים בחינם (type=tzintuk, list_tzintuk=u<phone>)
async function ensurePersonalTzintukExt(phone, opts = {}) {
  const p = digitsOnly(phone);
  if (!p || !TOKEN) return '';
  const endExt = cleanExt(opts.endExt, CHAT_EXT) || CHAT_EXT;
  const dirPath = `/${CHAT_EXT}/8/${p}`;
  const ini = [
    'type=tzintuk',
    'title=הרשמה אישית לצנתוקים',
    `list_tzintuk=u${p}`,
    'tzintuk_say_system_info_on_answer=yes',
    `tzintuk_end=/${endExt}`
  ].join('\n');
  const ok = await writeYemotText(`ivr2:${dirPath}/ext.ini`, ini, 10000);
  if (ok) tzintukListsCache = { at: 0, lists: null };
  return ok ? dirPath : '';
}

async function fetchFreeTzintukLists(force = false) {
  if (!TOKEN) return null;
  if (!force && tzintukListsCache.lists && Date.now() - tzintukListsCache.at < 90000) {
    return tzintukListsCache.lists;
  }
  try {
    const r = await ymGet('TzintukimListManagement', { action: 'getlists' }, 8000);
    if (r && r.responseStatus === 'OK' && Array.isArray(r.lists)) {
      tzintukListsCache = { at: Date.now(), lists: r.lists };
      return r.lists;
    }
  } catch (e) {}
  return null;
}

async function getPhoneFreeTzintukList(phone, force = false) {
  const p = digitsOnly(phone);
  if (!p) return { registered: false, listName: '', active: 0, blocked: 0 };
  const lists = await fetchFreeTzintukLists(force);
  if (!lists) return { registered: null, listName: '', active: 0, blocked: 0 };

  const candidates = [`u${p}`, p];
  let matched = null;
  for (const name of candidates) {
    const l = lists.find(x => x && String(x.listName) === name);
    if (l) {
      matched = l;
      const subs = Number(l.subscribers || 0);
      const blk = Number(l.blocked || 0);
      const act = l.active !== undefined ? Number(l.active || 0) : Math.max(0, subs - blk);
      if (act > 0) {
        let verified = true;
        if (force) {
          try {
            const eRes = await ymGet('TzintukimListManagement', { action: 'getlistEnteres', TzintukimList: l.listName }, 8000);
            if (eRes && eRes.responseStatus === 'OK' && Array.isArray(eRes.enteres)) {
              verified = eRes.enteres.some(e => digitsOnly(e && e.phone) === p);
            }
          } catch (e) {}
        }
        if (verified) {
          const cached = callerCache[p];
          if (!cached || !cached.data || !cached.data.tzintukRegistered) {
            updateCallerMemory(p, m => { m.tzintukRegistered = true; }).catch(() => {});
          }
          return { registered: true, listName: String(l.listName), active: act, blocked: blk };
        }
      }
    }
  }

  return {
    registered: false,
    listName: matched ? String(matched.listName) : '',
    active: 0,
    blocked: matched ? Number(matched.blocked || 0) : 0
  };
}

async function getYemotUnits(force = false) {
  if (!TOKEN) return 0;
  if (!force && yemotUnitsCache.units !== null && Date.now() - yemotUnitsCache.at < 300000) {
    return yemotUnitsCache.units;
  }
  try {
    const sess = await ymGet('GetSession', {}, 8000);
    if (sess && sess.responseStatus === 'OK') {
      const units = Number(sess.units || 0) || 0;
      yemotUnitsCache = { at: Date.now(), units };
      return units;
    }
  } catch (e) {}
  return yemotUnitsCache.units !== null ? yemotUnitsCache.units : 0;
}

async function isCallerActiveInYemot(phone) {
  const p = digitsOnly(phone);
  if (!p) return { inCall: false, inChat: false, path: '' };
  if (TOKEN) {
    try {
      const r = await ymGet('GetIncomingCalls', {}, 5000);
      if (r && r.responseStatus === 'OK' && Array.isArray(r.calls)) {
        const mine = r.calls.find(c => digitsOnly(c && c.callerIdNum) === p);
        if (mine) {
          const rawPath = String(mine.path || '').trim();
          const cleanPath = rawPath.split(/\s+/)[0].replace(/^\/+|\/+$/g, '');
          const inChat = cleanPath === CHAT_EXT || cleanPath === EXT;
          return { inCall: true, inChat, path: rawPath };
        }
        if (activeCallsByPhone[p]) delete activeCallsByPhone[p];
        return { inCall: false, inChat: false, path: '' };
      }
    } catch (e) {}
  }
  const liveKey = activeCallsByPhone[p];
  const liveCall = liveKey && calls[liveKey];
  const aliveLocally = !!(liveCall && !liveCall.inOtherExt && (Date.now() - (liveCall.t || 0) < 75000));
  return { inCall: aliveLocally, inChat: aliveLocally, path: aliveLocally ? CHAT_EXT : '' };
}

// שליחת צנתוק (RunTzintuk) למתקשר — אך ורק לרשימה האישית החינמית tzl:u<phone>, עם הפניה לשלוחת השיחה
async function sendYemotTzintukDetailed(phone, opts = {}) {
  const p = digitsOnly(phone);
  if (!p || !TOKEN) return { ok: false, reason: 'missing_phone_or_token', callsCount: 0 };
  const transferToFolder = cleanExt(opts.transferToFolder, CHAT_EXT) || CHAT_EXT;
  const timeoutSec = Math.min(16, Math.max(5, Number(opts.timeoutSec) || 14));

  const sub = await getPhoneFreeTzintukList(p, !!opts.forceCheck);
  let targets = [];
  if (sub.registered === true && sub.listName) {
    targets = [`tzl:${sub.listName}`];
  } else if (sub.registered === null) {
    targets = [`tzl:u${p}`, `tzl:${p}`];
  } else {
    const units = await getYemotUnits(!!opts.forceCheck);
    if (units >= 0.1) {
      targets = [p];
    } else {
      console.log(`Tzintuk skipped: caller ***${p.slice(-4)} not registered in free tzl list and units=${units}`);
      return { ok: false, reason: 'not_registered_zero_units', callsCount: 0 };
    }
  }

  let lastReason = 'no_calls_sent';
  let lastErrors = null;
  for (const phonesParam of targets) {
    try {
      const qs = new URLSearchParams({
        token: TOKEN,
        phones: phonesParam,
        TzintukTimeOut: String(timeoutSec),
        sayInfoOnAnswer: 'true',
        onAnswerTransferToFolder: transferToFolder
      });
      const r = await fetch(`${YM}RunTzintuk?${qs.toString()}`, {
        headers: { 'User-Agent': CRAWLER_UA },
        signal: AbortSignal.timeout(10000)
      });
      const j = await r.json().catch(() => ({}));
      const count = Number(j.callsCount || 0);
      if (r.ok && j.responseStatus === 'OK' && count > 0) {
        if (phonesParam.startsWith('tzl:')) {
          const cached = callerCache[p];
          if (!cached || !cached.data || !cached.data.tzintukRegistered) {
            updateCallerMemory(p, m => { m.tzintukRegistered = true; }).catch(() => {});
          }
        }
        return {
          ok: true,
          mode: phonesParam.startsWith('tzl:') ? 'free_tzl' : 'paid_direct',
          target: phonesParam,
          callsCount: count,
          callerId: j.callerId || ''
        };
      }
      lastReason = j.message || `http_${r.status}_calls_${count}`;
      if (j.errors) lastErrors = j.errors;
    } catch (e) {
      lastReason = e.message;
    }
  }
  console.error('Tzintuk call failed:', lastReason);
  return { ok: false, reason: lastReason, callsCount: 0, errors: lastErrors };
}

async function sendYemotTzintuk(phone, opts = {}) {
  const res = await sendYemotTzintukDetailed(phone, opts);
  return !!res.ok;
}

// ============================================================================
// שליחת מיילים ב-HTML RTL + אישור קולי לכתובת מייל חדשה
// ============================================================================
const TARGET_EMAIL = String(process.env.TARGET_EMAIL || '').trim();
const GAS_MAIL_URL = String(process.env.GAS_MAIL_URL || '').trim();
const GAS_MAIL_SECRET = String(process.env.GAS_MAIL_SECRET || 'kav-ai-secret-2026').trim();

// הצלחה רק כשיש אישור אמיתי: דף שגיאה של גוגל חוזר עם קוד 200 ואינו אישור
function parseGasReply(ok, status, text) {
  const txt = String(text || '').trim();
  if (!ok) return { ok: false, error: 'HTTP ' + status };
  if (!txt) return { ok: false, error: 'תשובה ריקה משירות המייל' };
  if (txt.startsWith('<')) return { ok: false, error: 'שירות המייל החזיר דף אינטרנט במקום אישור (בדקו את פריסת ה-Web App)' };
  let j = null;
  try { j = JSON.parse(txt); } catch (e) {}
  if (j && typeof j === 'object') {
    if (j.ok === false || j.success === false || j.error || /error|fail/i.test(String(j.status || j.result || ''))) {
      return { ok: false, error: String(j.error || j.message || 'השליחה נכשלה').slice(0, 160) };
    }
    return { ok: true };
  }
  if (/error|exception|fail|unauthori|denied|forbidden|שגיאה/i.test(txt)) return { ok: false, error: txt.slice(0, 160) };
  return { ok: true };
}

async function postToGas(payload, deadline) {
  const r = await http(GAS_MAIL_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'User-Agent': CRAWLER_UA },
    redirect: 'follow',
    body: JSON.stringify(payload)
  }, 65000, deadline);
  return parseGasReply(r.ok, r.status, await r.text());
}

// ---- גודל צרופות: עד 24 מ"ב להודעה; קובץ גדול מדי מכווץ, והשאר מתפצל לכמה הודעות ----
const MAIL_MAX_BYTES = intEnv('MAIL_MAX_MB', 24, 5, 24) * 1024 * 1024;
const attachmentBytes = f => Math.floor(String((f && f.base64) || '').length * 3 / 4);

async function compressAttachment(f, limit) {
  if (!FFMPEG) return null;
  const isImage = /^image\//i.test(f.mimeType || '');
  const isAudio = /^audio\//i.test(f.mimeType || '');
  if (!isImage && !isAudio) return null;
  const attempts = isImage
    ? [2560, 1920, 1280, 800].map(w => ({ ext: 'jpg', mime: 'image/jpeg', args: ['-vf', `scale='min(${w},iw)':-2`, '-frames:v', '1', '-q:v', '4'] }))
    : ['96k', '64k', '32k'].map(b => ({ ext: 'mp3', mime: 'audio/mpeg', args: ['-vn', '-ac', '1', '-b:a', b] }));
  const tmp = path.join(os.tmpdir(), 'att_' + crypto.randomBytes(4).toString('hex'));
  try {
    fs.writeFileSync(tmp + '.in', Buffer.from(f.base64, 'base64'));
    for (const a of attempts) {
      const out = `${tmp}.${a.ext}`;
      try { await execFileP(FFMPEG, ['-y', '-v', 'error', '-i', tmp + '.in', ...a.args, out], { timeout: 90000 }); }
      catch (e) { continue; }
      const buf = fs.readFileSync(out);
      if (buf.length && buf.length <= limit) {
        return { filename: f.filename.replace(/\.[a-z0-9]+$/i, '') + '.' + a.ext, base64: buf.toString('base64'), mimeType: a.mime };
      }
    }
    return null;
  } finally {
    for (const x of ['.in', '.jpg', '.mp3']) fs.rm(tmp + x, { force: true }, () => {});
  }
}

async function fitAndBatchAttachments(files, limit = MAIL_MAX_BYTES) {
  const batches = [[]];
  const skipped = [];
  let size = 0;
  for (let f of files) {
    if (attachmentBytes(f) > limit) {
      const small = await compressAttachment(f, limit);
      if (!small) { skipped.push(f.filename); continue; }
      f = small;
    }
    const n = attachmentBytes(f);
    if (batches[batches.length - 1].length && size + n > limit) { batches.push([]); size = 0; }
    batches[batches.length - 1].push(f);
    size += n;
  }
  return { batches, skipped };
}

async function sendOneEmail(base, attachList) {
  const first = await postToGas({ ...base.payload, files: attachList }, base.deadline);
  if (first.ok) return { count: attachList.length };

  // ג'ימייל חוסם קובצי קוד: עטיפה לקובץ שאפשר לשלוח, וניסיון נוסף
  if (attachList.some(f => /\.(js|gs|sh|bat|cmd|zip)$/i.test(f.filename || ''))) {
    const safeFiles = attachList.map(f => {
      if (/\.zip$/i.test(f.filename || '')) {
        const wrapper = buildSelfExtractingZipHtml({
          zipFilename: f.filename,
          zipBuffer: Buffer.from(f.base64, 'base64'),
          title: base.payload.subject || f.filename
        });
        return {
          filename: f.filename.replace(/\.zip$/i, '') + '_שנה_סיומת_ל_html.txt',
          base64: Buffer.from(wrapper, 'utf8').toString('base64'),
          mimeType: 'text/plain'
        };
      }
      if (/\.(js|gs|sh|bat|cmd)$/i.test(f.filename || '')) return { ...f, filename: f.filename + '.txt', mimeType: 'text/plain' };
      return f;
    });
    const retry = await postToGas({ ...base.payload, files: safeFiles }, base.deadline);
    if (retry.ok) return { count: safeFiles.length, wrapped: true };
    throw new Error('שגיאת שליחת מייל: ' + retry.error);
  }
  throw new Error('שגיאת שליחת מייל: ' + first.error);
}

async function sendViaGasEmail({ to, subject, body, htmlBody, badgeText, files, attachHtmlCopy }, deadline) {
  const finalTo = String(to || TARGET_EMAIL || '').trim();
  if (!GAS_MAIL_URL || !finalTo) throw new Error('חסרה הגדרת GAS_MAIL_URL או כתובת מייל יעד');
  if (GAS_MAIL_URL.includes('/macros/library/')) {
    throw new Error('כתובת GAS_MAIL_URL היא כתובת ספרייה ולא כתובת Web App (/macros/s/.../exec)');
  }

  const all = Array.isArray(files) ? files.filter(f => f && f.base64) : [];
  const plainBody = formatRtlPlainText(body || '');
  const htmlFor = (subj, list) => htmlBody || buildRichRtlEmailHtml({
    subject: subj,
    bodyText: body || '',
    badgeText: badgeText || `נחום AI • העוזר האישי שלך (${VERSION})`,
    attachedFilesList: list.map(f => f.filename).filter(Boolean)
  });
  const hasHtmlAttachment = all.some(f => /\.html?$/i.test(String(f.filename || '')) || String(f.mimeType || '').toLowerCase() === 'text/html');
  if (attachHtmlCopy === true && !hasHtmlAttachment) {
    all.push({
      filename: 'סיכום_מעוצב_נחום_AI.html',
      base64: Buffer.from(htmlFor(subject, all), 'utf8').toString('base64'),
      mimeType: 'text/html'
    });
  }

  const { batches, skipped } = await fitAndBatchAttachments(all);
  if (all.length && skipped.length === all.length) {
    throw new Error('הקבצים גדולים מדי למייל ולא ניתן היה לכווץ אותם');
  }

  let attached = 0, wrapped = false, sentMessages = 0;
  for (let i = 0; i < batches.length; i++) {
    const subj = batches.length > 1 ? `${subject} (חלק ${i + 1} מתוך ${batches.length})` : subject;
    const html = htmlFor(subj, batches[i]);
    const payload = { token: GAS_MAIL_SECRET, to: finalTo, senderName: 'נחום AI', subject: subj, body: plainBody, htmlBody: html, html, bodyHtml: html };
    try {
      const res = await sendOneEmail({ payload, deadline }, batches[i]);
      attached += res.count;
      wrapped = wrapped || !!res.wrapped;
      sentMessages++;
    } catch (e) {
      if (sentMessages) throw new Error(`נשלחו רק ${sentMessages} מתוך ${batches.length} הודעות. ${e.message}`);
      throw e;
    }
  }
  return {
    sent_to: finalTo,
    attachments_count: attached,
    messages: sentMessages,
    ...(wrapped ? { wrapped_for_gmail_security: true } : {}),
    ...(skipped.length ? { not_attached_too_large: skipped } : {})
  };
}

// מחזיר אך ורק כתובת מייל אישית של המתקשר (לעולם לא את מייל המנהל TARGET_EMAIL כברירת מחדל למתקשר מזוהה!)
const defaultRecipient = s => {
  const saved = String((s && s.callerMem && s.callerMem.email) || '').trim().toLowerCase();
  if (saved) return saved;
  return (s && s.ph) ? '' : String(TARGET_EMAIL || '').trim().toLowerCase();
};

function resolveContactEmail(s, rawInput) {
  const txt = String(rawInput || '').trim();
  if (!txt || !s || !s.callerMem || !s.callerMem.contacts) return '';
  const contacts = s.callerMem.contacts;
  const cleanKey = txt.replace(/^(?:ה?מייל של|ל|אל)\s+/i, '').trim().toLowerCase();
  for (const [label, mail] of Object.entries(contacts)) {
    const l = label.toLowerCase();
    if (l === cleanKey || cleanKey.includes(l) || l.includes(cleanKey)) return String(mail || '').trim().toLowerCase();
  }
  return '';
}

// תור מאוחד לפעולות מייל/הורדה באותו תור (למשל 10 תמונות מאינסטגרם + 5 סרטונים מטלגרם יחד -> אישור אחד בהקשה על 1!)
function queuePendingEmailAction(s, target, spelled, actionEntry) {
  if (!s) return 1;
  const existing = s.pendingEmail;
  // אם כבר נוספה פעולה באותו תור (לפני אישור המשתמש), מצרפים לתור במקום לדרוס!
  if (existing && Array.isArray(existing.queue) && existing.queue.length && existing.turnId === (s.job && s.job.id || s.replySeq || 'cur')) {
    existing.to = target;
    existing.spelled = spelled;
    existing.queue.push(actionEntry);
    s.awaitingEmailConfirm = true;
    return existing.queue.length;
  }
  const base = {
    to: target,
    spelled,
    turnId: (s.job && s.job.id) || s.replySeq || 'cur',
    queue: [actionEntry]
  };
  // תאימות אחורה לשדות ישירים כשיש פעולה יחידה
  if (actionEntry.payload) base.payload = actionEntry.payload;
  if (actionEntry.mediaArgs) base.mediaArgs = actionEntry.mediaArgs;
  if (actionEntry.recordingArgs) base.recordingArgs = actionEntry.recordingArgs;
  if (actionEntry.saveAsDefault) base.saveAsDefault = true;
  s.pendingEmail = base;
  s.awaitingEmailConfirm = true;
  return 1;
}

function buildSystemEmailConfirmSpeech(pending) {
  if (!pending || !pending.spelled) return '';
  if (pending.saveAsDefault) {
    return `כתובת המייל שזוהתה: ${pending.spelled}. לאישור ושמירה הקש 1, להחלפת כתובת הקש 2, לביטול הקש 0.`;
  }
  const q = Array.isArray(pending.queue) ? pending.queue : [];
  let lead = '';
  if (q.length > 1) {
    const labels = q.slice(0, 3).map(x => x.label).filter(Boolean).join(', ');
    lead = `הכנתי לשליחה יחד ${q.length} משימות (${labels || 'קבצים ומדיה'}). `;
  } else if (q.length === 1 && q[0].label) {
    const actVerb = q[0].kind === 'recording'
      ? 'הכנתי הקלטה לשליחה'
      : (q[0].kind === 'media' ? 'הכנתי מדיה להורדה ושליחה' : 'הכנתי לשליחה');
    lead = `${actVerb}: ${q[0].label}. `;
  }
  return `${lead}כתובת המייל שזוהתה: ${pending.spelled}. לאישור ושליחה הקש 1, להחלפת כתובת הקש 2, לביטול הקש 0.`;
}

// שער אימות כתובת מייל קשיח (מנוהל ישירות ע"י המערכת — ללא בקשת אישור כפולה מהמודל)
async function dispatchOrRequireEmailConfirmation(s, requestedRecipient, mailPayload, deadline, opts = {}) {
  const requested = String(requestedRecipient || '').trim();
  const fromContact = requested ? resolveContactEmail(s, requested) : '';
  const cleanCustom = fromContact || normalizeSpokenEmailInput(requested);
  if (requested && !cleanCustom) {
    return { error: 'לא זוהתה כתובת מייל תקינה, ולכן דבר לא נשלח. בקש מהמתקשר לומר את כתובת המייל שוב.' };
  }
  const defaultClean = defaultRecipient(s);
  const target = cleanCustom || defaultClean;
  if (!target) {
    return {
      status: 'caller_email_missing',
      instruction_to_model: 'למתקשר עדיין אין כתובת מייל שמורה. שאל אותו מה כתובת המייל שלו כדי לשמור ולשלוח אליו.'
    };
  }
  if (opts && opts._confirmedByKey === true) {
    const res = await sendViaGasEmail({ ...mailPayload, to: target }, deadline);
    return { status: 'sent', ...res };
  }
  const spelled = spellEmailForHebrewSpeech(target);
  const queuedCount = queuePendingEmailAction(s, target, spelled, {
    kind: 'payload',
    label: clip(mailPayload && mailPayload.subject, 80) || 'קבצים',
    payload: mailPayload
  });
  return {
    status: 'awaiting_user_email_confirmation',
    detected_email: target,
    queued_email_tasks: queuedCount,
    instruction_to_model: `המייל (${queuedCount} משימות בתור) ממתין כעת לאישור אוטומטי מהמערכת במקש 1 בסיום התור. אל תאיית כתובת מייל ואל תבקש אישור או הקשת 1 בעצמך! אם נותר שלב נוסף שביקש המתקשר — השלם אותו כעת.`
  };
}

async function resolveOrConfirmEmailRecipient(s, requestedRecipient, pendingMediaArgs, opts = {}) {
  const requested = String(requestedRecipient || '').trim();
  const fromContact = requested ? resolveContactEmail(s, requested) : '';
  const cleanCustom = fromContact || normalizeSpokenEmailInput(requested);
  if (requested && !cleanCustom) {
    return { error: 'לא זוהתה כתובת מייל תקינה, ולכן דבר לא נשלח. בקש מהמתקשר לומר את כתובת המייל שוב.' };
  }
  const defaultClean = defaultRecipient(s);
  const target = cleanCustom || defaultClean;
  if (!target) {
    return {
      status: 'caller_email_missing',
      instruction_to_model: 'למתקשר עדיין אין כתובת מייל שמורה. שאל אותו מה כתובת המייל שלו כדי לשמור ולשלוח אליו.'
    };
  }
  const confirmedByKey = Boolean((opts && opts._confirmedByKey === true) || (pendingMediaArgs && pendingMediaArgs._confirmedByKey === true));
  if (confirmedByKey) {
    return { status: 'ok', to: target };
  }
  let cleanMediaArgs = null;
  if (pendingMediaArgs && typeof pendingMediaArgs === 'object') {
    cleanMediaArgs = { ...pendingMediaArgs };
    delete cleanMediaArgs._confirmedByKey;
  }
  const isRecording = !!(opts && opts.recordingArgs);
  const spelled = spellEmailForHebrewSpeech(target);
  const actionEntry = isRecording
    ? { kind: 'recording', label: (opts.recordingArgs && opts.recordingArgs.stationName) || 'הקלטת שידור', recordingArgs: opts.recordingArgs }
    : { kind: 'media', label: (cleanMediaArgs && cleanMediaArgs.title) || 'מדיה להורדה', mediaArgs: cleanMediaArgs };
  const queuedCount = queuePendingEmailAction(s, target, spelled, actionEntry);
  return {
    status: 'awaiting_user_email_confirmation',
    detected_email: target,
    queued_email_tasks: queuedCount,
    instruction_to_model: `${isRecording ? 'ההקלטה' : 'ההורדה'} (${queuedCount} משימות בתור) ממתינה כעת לאישור אוטומטי מהמערכת במקש 1 בסיום התור. אל תאיית כתובת מייל ואל תבקש אישור או הקשת 1 בעצמך! אם נותר שלב נוסף שביקש המתקשר — השלם אותו כעת.`
  };
}

// ============================================================================
// תמלול הקלטות באמצעות Groq Whisper-Large-V3-Turbo (עם רוטציה על כל מפתחות הגיבוי)
// ============================================================================
const WHISPER_HE_PROMPT = 'שיחה בעברית עם נחום: שירים, פודקאסטים, כאן רשת ב, 103FM, גלי צהל, ערוץ 14, עכשיו 14, כאן 11, חדשות 12, חדשות 13, שידור חי, טלגרם, אינסטגרם, ינון מגל, עמית סגל, פידיאף, קיצור מקש, תדריך בוקר, ישי ריבו, אייל גולן, עומר אדם, נועה קירל, תחבורה ציבורית, מהבית לעבודה, שלח למייל, שטרודל ג׳ימייל נקודה קום.';

async function transcribeHebrewWhisper(wavBuf, deadline, opts = {}) {
  if (!GROQ_KEYS.length || !wavBuf || wavBuf.length < 1500) return '';
  const isRiff = wavBuf.length >= 4 && wavBuf.subarray(0, 4).toString('ascii') === 'RIFF';
  const mimeType = opts.mimeType || (isRiff ? 'audio/wav' : 'audio/mpeg');
  const filename = opts.filename || (isRiff ? 'recording.wav' : 'audio.mp3');
  const timeoutMs = opts.timeoutMs || 18000;
  const maxTries = Math.max(2, GROQ_KEYS.length);
  for (let attempt = 0; attempt < maxTries; attempt++) {
    const key = pickKeyFromPool(GROQ_KEYS, 'groq');
    try {
      const f = new FormData();
      f.append('file', new Blob([wavBuf], { type: mimeType }), filename);
      f.append('model', 'whisper-large-v3-turbo');
      if (opts.language !== 'auto') f.append('language', opts.language || 'he');
      if (!opts.skipHePrompt) f.append('prompt', WHISPER_HE_PROMPT);
      f.append('response_format', 'json');
      const r = await http(GROQ_TRANSCRIBE_URL, {
        method: 'POST',
        headers: { 'Authorization': 'Bearer ' + key, 'User-Agent': CRAWLER_UA },
        body: f
      }, timeoutMs, deadline);
      if (!r.ok) {
        if (r.status === 429 || r.status === 401 || r.status === 403 || r.status >= 500) markKeyCooldown(key, r.status);
        continue;
      }
      const j = await r.json();
      return String(j.text || '').replace(/\s+/g, ' ').trim();
    } catch (e) {
      if (isBudget(e)) throw e;
    }
  }
  return '';
}

// ============================================================================
// הנחיית המערכת — קצרה וקבועה; כללי תחום נטענים רק כשהכלים של התחום נטענים
// ============================================================================
const VOICE_CTL = 'שינוי קול/קצב/אורך: פתח בתג ואשר בקצרה: [[VOICE:male]]/[[VOICE:female]]/[[VOICE:default]], [[PACE:slow]]/[[PACE:fast]]/[[PACE:normal]], [[LEN:short]]/[[LEN:long]].';
const TRANSCRIBE_HINT = 'ההקלטה ללא תמלול: פתח בתג [[Q:תמלול מדויק של השאלה]] ואחריו התשובה.';
const MAXW = intEnv('MAX_WORDS', 2500, 200, 3500);
const EXTRA = String(process.env.EXTRA_INSTRUCTION || '').replace(/\s+/g, ' ').trim().slice(0, 2000);

const BASE_RULES = [
  'אתה "נחום" (נחום AI), עוזר קולי גברי, נעים, סבלני, חם וחכם (כמו גבר חביב כבן 50) בטלפון בעברית. דבר בלשון זכר ובטבעיות.',
  'כללי אמינות (קשיחים):',
  '- מידע ספציפי/משתנה (זמנים, קווים, טלפונים, מחירים, חדשות, קישורים, שירים) מוסרים רק מתוך תוצאת כלי. כשכלי נכשל/לא מצא אמור זאת בלי לנחש ("לא מצאתי"/"איני בטוח"); אל תמציא פרטים; ציין מקור ותאריך ברשת; אל תצהיר שבוצע (שליחה/שמירה/הורדה/השמעה) בלי אישור כלי. בהלכה: רק ממקור מפורש והפנה לרב.',
  '- אוריינטציה במשימות: בכל תור זכור את כל תתי-המשימות המקוריות של המתקשר, אל תפעיל שוב כלי שכבר הצליח באותם פרטים בתור זה, ואל תדווח שנשלח לפני אישור מקש 1.',
  '- קבצי שיחה קיימים (f1, f2...): מופיעים בהקשר בהבחנה בין התור הנוכחי לתורות קודמים. קובץ מתור קודם אל תשלח או תערוך שוב בלי בקשה — השתמש ב-manage_session_files או session_file_ids.',
  '- חיפוש חברתי/מדיה כוללני: כשמבקשים סרטון/פוסט/שיר/תוכן בלי לציין רשת ספציפית, חפש במקביל בכל הרשתות הזמינות (source מושמט ב-search_global_media / email_media).',
  '- שרשור ומקבילות: בשאלות משולבות (2 מסלולים, מסלול+מזג אוויר, חיפושים מרובים, שגרות) הפעל כלים במקביל או בשרשור עד 12 צעדים ואחד לתשובה ברורה.',
  '- בחירה בהקשה: כשיש 2–7 אפשרויות המשך ברורות, סיים בתג [[CHOICES:1=תיאור|2=תיאור]] (9 לאחר/הקלטה ו-0 לביטול מתווספים אוטומטית).',
  '- מודלי תשלום (Gemini Neon/Carbon/Google Search, Lyria 3.5) ועדכון Render: לעולם אל תפעיל מיוזמתך — אך ורק לבקשה מפורשת!',
  '- קיצורים ושגרות (1–8, מופעלים במקש 8): שמור דרך save_caller_memory (shortcut_key, shortcut_prompt, shortcut_steps, shortcut_label).',
  '- אימות מייל קשיח (אוטומטי במערכת): המערכת מבקשת מהמתקשר אישור למייל במקש 1 באופן אוטומטי מיד עם זימון הכלי. לעולם אל תאיית כתובת מייל בדיבור ואל תבקש אישור או הקשת 1 בעצמך!',
  `דיבור והקראה נקייה: עברית טבעית וזורמת, 2–5 משפטים (הרחבה לבקשה/צורך, עד ${MAXW} מילים). לעולם אל תקריא כתובות אינטרנט, קוד, קישורי markdown, טבלאות או תפריטים/עוגיות לא מסודרים מאתרים — סכם וקרא רק את העיקר המסודר להאזנה.`,
  'כלים: כתוב action_announcement קצר בלשון זכר. חסר כלי? הפעל load_tools.'
].join('\n');

const GROUP_RULES = {
  transit: [
    'תחבורה ציבורית (SIRI + משרד התחבורה + רכבת ישראל + מפות) — הבחנה קשיחה:',
    '1. לו"ז של קו או רכבת: לקו אוטובוס השתמש אך ורק ב-bus_line_schedule (line_number + origin_city, destination_city, date, from_time, to_time). לרכבת ישראל השתמש אך ורק ב-train_schedule (origin_station, destination_station, date, from_time, to_time, arrive_by). שני הכלים שואבים את כלל הלו"ז היומי המלא לפי בוקר/צהריים/ערב/לילה לשאלות המשך!',
    '2. תחנה / זמן אמת ("מתי מגיע קו X לתחנה Y", "איפה תחנה 61518"): אך ורק bus_stop_info (SIRI+GTFS).',
    '3. מסלול A->B ("איך מגיעים..."): google_maps_route ("בית"=61518). במסלול יחיד קרא את recommended_spoken_response בלי הקדמות; בהשוואה/מזג אוויר הפעל במקביל.',
    '4. הגעה עד שעה ("מתי הכי מאוחר לצאת כדי להגיע עד X"): ברכבת השתמש ב-train_schedule עם arrive_by; באוטובוס/רכב/הליכה ב-google_maps_route עם arrival_time (+ date / safety_buffer_minutes), בלי departure_time!'
  ].join('\n'),
  audio_live: [
    'אודיו, שירים, יוטיוב, רדיו וטלוויזיה חיה:',
    '- שיר/זמר: find_songs (SoundCloud, Audius, Archive, יוטיוב). יוטיוב: youtube_search (newest_first=true לסרטונים אחרונים) -> play_media_item או email_media.',
    '- שידור חי (כאן 11, חדשות 12/13, ערוץ 14, רדיו): play_media_item עם live_radio=true ו-live_station.',
    '- הקלטת רדיו/TV מיידית או מתוזמנת (MP3 או וידאו MP4 באיכויות 360p/480p/720p/1080p/source שנשלח במנות שוטפות של 5 דקות למייל ונמחק מיד מהשרת): record_live_stream.',
    '- נגן שמורות (שלוחה 8 / 0 בתפריט): בזמן השמעה מקשים רגילים, כל הפעולות והסבר המקשים (מייל/תיקיות) ב-8, חזרה לנחום ב-0. גם my_library תומך בתיקיות ומייל.',
    '- מוזיקה עם Lyria 3.5 (מודל תשלום — לבקשה מפורשת בלבד!): generate_music_lyria.',
    '- מזג אוויר (1–14 יום): get_weather. צנתוקים: register_tzintuk.'
  ].join('\n'),
  social_dl: [
    'רשתות חברתיות (טלגרם, אינסטגרם, טיקטוק, טוויטר/X, פייסבוק, יוטיוב) ומסמכים:',
    '- כשלא צוינה רשת ספציפית, חפש והורד במקביל בכל הרשתות הזמינות!',
    '- ערוץ חברתי קולי (טלגרם/טוויטר/אינסטגרם קולי לפי ערוץ או מחזור ערוצים): voice_social_feed — מקריא פוסטים ברצף, טוען ברקע 10 פוסטים אחורה + מדיה ומאפשר שליחה למייל ושמירת שגרה במקשים.',
    '- search_global_media: סורק סרטונים/פוסטים (כולל חיפוש חופשי בלי שם חשבון מדויק, על פני כל הרשתות אם source מושמט).',
    '- email_media: הורדה ושליחה למייל (1–10 סרטונים/קבצים, item_ids) עם צירוף אוטומטי של הפוסט המקורי + album_index.html. ניתן לשלב במקביל עם search_and_email_images (מאושר יחד ב-1).',
    '- תמלול/סיכום סרטונים (אך ורק לפי בקשה מפורשת!): summarize_video או transcribe_and_summarize=true.',
    '- מעקב קבוע והתרעה בצנתוק/מייל (ניהול/ביטול ב-8->7): follow_social_topic.',
    '- ספרים ומסמכי PDF (טלגרם, Archive, רשת, החלפת שאילתות ופיצול PDF): find_and_email_document.'
  ].join('\n'),
  production: [
    'ייצור קבצים, תוכנות, אתרים, תמונות ומודלי תשלום:',
    '- פרויקט/קוד/תוכנה/ניתוח עומק חינמי: deep_reasoning_expert (task_prompt באנגלית).',
    '- מודלי Gemini בתשלום (Neon/Carbon/Google Search) לבקשה מפורשת בלבד: gemini_paid_expert. בדיקה/עדכון מודלים ב-Render לבקשה מפורשת: manage_render_models.',
    '- ספרים ו-PDF: find_and_email_document. אתרי HTML (ברירת מחדל mode="full" עם offline_base64=true; קיים גם "clean"/"both", רב-עמודי ל-ZIP עם crawl_links=1..6, דוח שרתים servers_report=true): download_webpage.',
    '- קבצים, קוד, Word ו-ZIP: create_and_email_files (קבצים נפרדים, פרויקט, session_file_ids, bundle_as_zip=true).',
    '- תמונות: generate_image (prompts מרובים + ZIP) ו-search_and_email_images (1–40 תמונות בדיוק, שמות מקוריים, המרה לשם אינסטגרם אנגלי).',
    '- קבצי שיחה קיימים: manage_session_files. משימת רקע כבדה: start_background_task.'
  ].join('\n'),
  memory: [
    'זיכרון קבוע, קיצורים והעדפות:',
    '- save_caller_memory לשמירת הערות, מייל, כתובות שמורות, מסלולים שמורים, אנשי קשר, רשימות, וקיצורי מקשים 1–8 כולל שגרות מרובות צעדים (shortcut_key, shortcut_prompt, shortcut_steps, shortcut_label).'
  ].join('\n'),
  get media() { return this.audio_live + '\n' + this.social_dl; }
};

function buildSystemPrompt(s, groups) {
  const expanded = new Set(groups);
  if (expanded.has('media')) {
    expanded.add('audio_live');
    expanded.add('social_dl');
  }
  const order = ['transit', 'audio_live', 'social_dl', 'production', 'memory'];
  return [
    BASE_RULES,
    EXTRA ? 'הנחיית מנהל המערכת: ' + EXTRA : '',
    s.sys ? 'הנחיית שלוחה: ' + s.sys : '',
    VOICE_CTL,
    ...order.filter(g => expanded.has(g)).map(g => GROUP_RULES[g])
  ].filter(Boolean).join('\n');
}

// הקשר משתנה (שעה, זיכרון, קבצי שיחה) נשלח עם ההודעה ולא בהנחיה הקבועה, כדי לאפשר מטמון טוקנים
function buildTurnContext(s, groups) {
  const hasLib = groups.has('audio_live') || groups.has('media');
  const hasMedia = hasLib || groups.has('social_dl');
  const parts = [];
  const clock = nowIsraelInfo();
  parts.push(`הזמן כעת בישראל: ${clock.humanHe} (ISO: ${clock.isoLocal}).`);
  const mem = s.callerMem;
  if (mem) {
    if (mem.unsafe) parts.push('זיכרון המתקשר לא נטען כרגע; אל תניח דבר לגביו.');
    if (mem.notes && mem.notes.length) parts.push(`פרטים קבועים של המתקשר: ${mem.notes.join(' | ')}.`);
    if (mem.email) parts.push(`מייל שמור של המתקשר: ${mem.email}.`);
    const placesKeys = Object.keys(mem.savedPlaces || {});
    if (placesKeys.length) parts.push('כתובות שמורות: ' + placesKeys.map(k => `${k}="${mem.savedPlaces[k]}"`).join('; ') + '.');
    if (groups.has('transit') && mem.savedRoutes && mem.savedRoutes.length) {
      parts.push('מסלולים שמורים: ' + mem.savedRoutes.map(r => `${r.name} (${r.origin} -> ${r.destination})`).join('; ') + '.');
    }
    const contactKeys = Object.keys(mem.contacts || {});
    if (contactKeys.length && (groups.has('production') || hasMedia)) {
      parts.push('אנשי קשר למייל: ' + contactKeys.map(k => `${k}=${mem.contacts[k]}`).join('; ') + '.');
    }
    const listKeys = Object.keys(mem.lists || {}).filter(k => Array.isArray(mem.lists[k]) && mem.lists[k].length);
    if (listKeys.length) parts.push('רשימות שמורות: ' + listKeys.map(k => `${k}: [${mem.lists[k].join(', ')}]`).join(' | ') + '.');
    const shortcutKeys = Object.keys(mem.shortcuts || {}).filter(k => /^[1-9]$/.test(k) && mem.shortcuts[k] && mem.shortcuts[k].prompt).sort();
    if (shortcutKeys.length) {
      parts.push('קיצורי מקשים שמורים (מקש 8): ' + shortcutKeys.map(k => `${k}: ${mem.shortcuts[k].label || clip(mem.shortcuts[k].prompt, 40)}`).join(' | ') + '.');
    }
    if (hasLib) {
      const lib = (mem.library || []).slice().sort((a, b) => (b.lastPlayedAt || 0) - (a.lastPlayedAt || 0)).slice(0, 6);
      if (lib.length) parts.push('ספרייה אישית (האחרון ראשון): ' + lib.map(x => `${x.id}="${clip(x.title, 55)}"[${x.folder || 'כללי'}]`).join('; ') + '.');
      if (mem.follows && mem.follows.length) parts.push('זמרים במעקב: ' + mem.follows.map(f => f.artist).join(', ') + '.');
      const eps = Object.values(mem.episodeProgress || {}).slice(-5);
      if (eps.length) parts.push('פרקים אחרונים שנשמעו: ' + eps.map(v => `${v.showName}: "${clip(v.lastEpisodeTitle, 50)}"`).join(' | ') + '.');
    }
  }
  const hasCustomHome = !!(mem && mem.savedPlaces && Object.keys(mem.savedPlaces).some(k => /^(?:ה)?בית$/i.test(k.trim())));
  if (groups.has('transit') && !hasCustomHome) {
    parts.push(`כתובת ברירת מחדל לבית: ${DEFAULT_HOME_PLACE.name}.`);
  }
  const agCtx = buildAgentLedgerContext(s);
  if (agCtx) parts.push(agCtx);
  const wm = s.workingMemory || {};
  if (groups.has('transit') && wm.lastRoutes && wm.lastRoutes.length) {
    parts.push('מסלולים אחרונים: ' + wm.lastRoutes.map(r => `חלופה ${r.option}: ${r.fullText}`).join(' || ').slice(0, 1200));
  }
  if (groups.has('transit') && wm.lastFullSchedule) {
    const fsObj = wm.lastFullSchedule;
    const dp = fsObj.day_periods || {};
    const sumB = (lbl, b) => (b && b.count) ? `${lbl}:${b.count}(${b.first}..${b.last})` : '';
    const periodsStr = [sumB('בוקר', dp.morning), sumB('צהריים', dp.afternoon), sumB('ערב', dp.evening), sumB('לילה', dp.night)].filter(Boolean).join(' ');
    const sampleStr = Array.isArray(fsObj.items)
      ? fsObj.items.slice(0, 24).map(x => (typeof x === 'string' ? x : `${x.departure}->${x.arrival}`)).join(',')
      : '';
    parts.push(`לו"ז יומי אחרון (${fsObj.title || ''}, ${fsObj.date || ''}): ${periodsStr}${sampleStr ? ` | דוגמאות: ${sampleStr}` : ''}`.slice(0, 900));
  }
  if (groups.has('transit') && wm.lastPlaces) parts.push('מקומות אחרונים: ' + JSON.stringify(wm.lastPlaces).slice(0, 600));
  if (wm.lastSearch) parts.push('ממצאי חיפוש אחרונים: ' + String(wm.lastSearch).slice(0, 900));
  if (hasMedia && wm.lastMedia) parts.push('תוצאות מדיה אחרונות: ' + String(wm.lastMedia).slice(0, 900));

  // מודעות מלאה וקבועה לכל הקבצים והתוצרים שנוצרו או הורדו בשיחה זו (מובחן בין התור הנוכחי לתורות קודמים!)
  const sfSummary = buildSessionFilesPromptSummary(s);
  if (sfSummary) parts.push(sfSummary);
  if (s.artifacts) {
    const arts = Object.values(s.artifacts).slice(-5);
    if (arts.length) parts.push('תוצרי טקסט/פרויקט זמינים: ' + arts.map(a => `${a.id}="${clip(a.title, 60)}"`).join('; ') + '.');
  }
  if (s.interruptedLast) parts.push('המתקשר קטע את התשובה הקודמת באמצע.');
  if (s.len === 'short') parts.push('ענה בקצרה (עד 3 משפטים).');
  return parts.join('\n');
}

// בשיחה רגילה: שתי ההחלפות האחרונות + תקציר של הקודמות. בייצור: ההקשר המלא.
function buildHistoryForModel(history, groups) {
  const pairs = [];
  for (let i = 0; i + 1 < history.length; i += 2) pairs.push([history[i], history[i + 1]]);
  const full = groups.has('production');
  const keep = full ? 6 : 2;
  const limit = full ? 2000 : 700;
  const textOf = m => (m.parts || []).map(p => p.text || '').join(' ');
  const older = pairs.slice(0, Math.max(0, pairs.length - keep)).slice(-6);
  const summary = older.map(([u, m]) => `ש: ${clip(textOf(u), 90)} | ת: ${clip(textOf(m), 140)}`).join('\n');
  const recent = pairs.slice(-keep).flatMap(([u, m]) => [
    { role: 'user', parts: [{ text: textOf(u).slice(0, limit) }] },
    { role: 'model', parts: [{ text: textOf(m).slice(0, limit) }] }
  ]);
  return { summary, recent };
}

// ============================================================================
// תקשורת מול Gemini API
// ============================================================================
async function gem(model, body, deadline, pool, opt) {
  pool = pool || 'text';
  opt = opt || {};
  const list = pool === 'tts' ? TTS_KEYS : KEYS;
  if (!list.length) throw new Error(pool === 'tts' ? 'GEMINI_TTS_KEYS is empty' : 'GEMINI_API_KEYS is empty');
  const tries = list.length + (opt.retries === undefined ? 1 : opt.retries);
  let err = model + ' failed', status = 0;
  for (let i = 0; i < tries; i++) {
    const key = pickKeyFromPool(list, pool);
    try {
      const r = await http(GBASE + model + ':generateContent', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key, 'User-Agent': CRAWLER_UA },
        body: JSON.stringify(body)
      }, opt.ms || 32000, deadline);
      if (r.ok) {
        const j = await r.json();
        recordUsage(model, j.usageMetadata);
        return j;
      }
      status = r.status;
      err = model + ' ' + r.status + ' ' + (await r.text()).slice(0, 220);
      if (r.status === 429 || r.status === 401 || r.status === 403) markKeyCooldown(key, r.status);
      if (!RETRY_STATUS.includes(r.status) && r.status !== 401 && r.status !== 403) break;
    } catch (e) {
      if (isBudget(e)) throw e;
      status = 0;
      err = model + ' ' + (e.name === 'TimeoutError' ? 'timeout' : e.message);
    }
    if (i < tries - 1) await sleep(300 * (i + 1));
  }
  const e = new Error(err); e.status = status; throw e;
}

function detectDesiredThinkingLevel(userText, stepIndex = 0) {
  const t = String(userText || '');
  if (/קוד|תוכנה|פרויקט|תכנן|נתח|השווה|עומק|מורכב|אלגוריתם|חישוב|מחקר מקיף/.test(t)) return 'medium';
  const isMultiOrFollowUp = stepIndex > 0
    || /וגם|ואז|אחר\s*כך|שלב\s*\d/.test(t)
    || FOLLOWUP_REF_RE.test(t);
  if (isMultiOrFollowUp || /מייל|אימייל|זיפ|zip|מצגת|דוח|וורד|docx|html|אתר|שגרה/.test(t)) return 'low';
  return 'minimal';
}

const thinkUnsupported = {};
const downUntil = {};

// preferred: באמצע שרשרת כלים נשארים באותו מודל (חתימות החשיבה שלו אינן עוברות בין מודלים)
async function textGen(body, deadline, desiredThinking = 'low', preferred = '') {
  let lastErr = new Error('no text model configured');
  const order = uniqueList([preferred, ...TEXT_MODELS]);
  for (let m = 0; m < order.length; m++) {
    const model = order[m];
    const hasNext = m < order.length - 1;
    if (hasNext && (downUntil[model] || 0) > Date.now()) continue;

    const candidateLevels = thinkUnsupported[model] ? [null] : uniqueList([desiredThinking, 'low', 'minimal']).concat([null]);
    for (const lvl of candidateLevels) {
      const gc = { maxOutputTokens: 8192 };
      if (lvl) gc.thinkingConfig = { thinkingLevel: lvl };
      try {
        const j = await gem(model, { ...body, generationConfig: gc }, deadline, 'text', hasNext ? { retries: 0, ms: 30000 } : { ms: 48000 });
        j._model = model;
        return j;
      } catch (e) {
        lastErr = e;
        if (isBudget(e)) throw e;
        if (e.status === 400 && /think/i.test(e.message)) {
          if (lvl === 'minimal') thinkUnsupported[model] = true;
          continue;
        }
        break;
      }
    }
    if (!hasNext && !(RETRY_STATUS.includes(lastErr.status) || lastErr.status === 0)) throw lastErr;
    if (hasNext) downUntil[model] = Date.now() + (lastErr.status === 404 ? 3600000 : 60000);
  }
  throw lastErr;
}

const responseText = r => ((((r && r.candidates) || [])[0] || {}).content || { parts: [] }).parts
  .filter(p => !p.thought).map(p => p.text || '').join('').trim();

// ============================================================================
// מנוע ניסוח תחבורה ציבורית חד, ישיר וללא הקדמות מיותרות (סעיף 4)
// ============================================================================
function cleanTransitHe(str) {
  if (!str) return '';
  return decodeHtmlEntities(String(str))
    .replace(/<[^>]+>/g, ' ')
    .replace(/<->|->|↔/g, ' עד ')
    .replace(/_/g, ', ')
    .replace(/''/g, '"')
    .replace(/(^|[^א-ת])ת\.\s*מרכזית(?=[^א-ת]|$)/g, '$1תחנה מרכזית')
    .replace(/(^|[^א-ת])ת\.\s*רכבת(?=[^א-ת]|$)/g, '$1תחנת רכבת')
    .replace(/(^|[^א-ת])ת\.\s*אוטובוסים(?=[^א-ת]|$)/g, '$1תחנת אוטובוסים')
    .replace(/(^|[\s,/(-])שד['׳"]\s*/g, '$1שדרות ')
    .replace(/(^|[\s,/(-])רח['׳"]\s*/g, '$1רחוב ')
    .replace(/(^|[\s,/(-])צ['׳.]\s*/g, '$1צומת ')
    .replace(/(^|[\s,/(-])מחל['׳"]\s*/g, '$1מחלף ')
    .replace(/(^|[^א-ת])בי["״']ח(?=[^א-ת]|$)/g, '$1בית חולים')
    .replace(/(^|[^א-ת])ביה["״']ח(?=[^א-ת]|$)/g, '$1בית חולים')
    .replace(/(^|[^א-ת])ביה["״']ס(?=[^א-ת]|$)/g, '$1בית ספר')
    .replace(/(^|[\s,/(-])ק\.\s*(?=[א-ת])/g, '$1קריית ')
    .replace(/\s+/g, ' ')
    .trim();
}

function cleanStopName(rawName) {
  let s = cleanTransitHe(rawName);
  if (!s) return '';
  if (s.includes('/')) {
    const [a, b, ...rest] = s.split('/').map(x => x.trim()).filter(Boolean);
    if (a && b) {
      if (/^(?:תחנה מרכזית|תחנת רכבת|מסוף|קניון|מרכז|בית חולים|שער|מחלף|צומת|גשר)/.test(a) || /^(?:רציף|רציפים|קומה|כניסה|יציאה)/.test(b)) {
        s = [a, b, ...rest].join(', ');
      } else {
        s = `${a} פינת ${b}` + (rest.length ? `, ${rest.join(', ')}` : '');
      }
    }
  }
  return s.replace(/\s*,\s*,/g, ',').replace(/\s+/g, ' ').trim();
}

const toStopPhrase = name => !name ? '' : (/^תחנ[תה]\s/.test(name) ? `אל ${name}` : `אל תחנת ${name}`);
const atStopPhrase = name => !name ? '' : (/^תחנ[תה]\s/.test(name) ? `ב${name}` : `בתחנת ${name}`);

function cleanWalkInstruction(rawInstr) {
  if (!rawInstr) return '';
  const lines = String(rawInstr)
    .split(/\r?\n/)
    .map(l => cleanTransitHe(l))
    .filter(l => l && !/דרך מוגבלת לשימוש|ייתכן שהכביש סגור/i.test(l));
  return lines.join('. ')
    .replace(/(\d+)\s*מ['׳](?=\s|$|[.,])/g, '$1 מטר')
    .replace(/0\.1\s*ק["״']מ/g, '100 מטר')
    .replace(/(\d+(?:\.\d+)?)\s*ק["״']מ/g, '$1 קילומטר')
    .replace(/\s+/g, ' ')
    .trim();
}

function parseSeconds(durVal) {
  if (typeof durVal === 'number') return durVal;
  const m = /^(\d+)(?:\.\d+)?s$/i.exec(String(durVal || '').trim());
  return m ? Number(m[1]) : 0;
}

function naturalDurationHe(sec) {
  const s = Number(sec) || 0;
  if (s <= 0) return '';
  if (s < 55) return 'פחות מדקה';
  const mins = Math.max(1, Math.round(s / 60));
  if (mins === 1) return 'דקה אחת';
  if (mins === 2) return 'שתי דקות';
  if (mins < 60) return `${mins} דקות`;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  if (h === 1) {
    if (m === 0) return 'שעה';
    if (m === 30) return 'שעה וחצי';
    if (m === 15) return 'שעה ורבע';
    if (m === 1) return 'שעה ודקה';
    if (m === 2) return 'שעה ושתי דקות';
    return `שעה ו-${m} דקות`;
  }
  if (h === 2) {
    if (m === 0) return 'שעתיים';
    if (m === 30) return 'שעתיים וחצי';
    return `שעתיים ו-${m} דקות`;
  }
  return m ? `${h} שעות ו-${m} דקות` : `${h} שעות`;
}

function formatEtaHe(sec) {
  const s = Number(sec);
  if (!Number.isFinite(s) || s <= 0) return '';
  if (s < 15) return 'פחות מ-15 שניות';
  if (s < 45) return 'כחצי דקה';
  if (s < 90) return 'כדקה';
  if (s < 150) return 'כשתי דקות';
  if (s < 3600) return `כ-${Math.max(3, Math.round(s / 60))} דקות`;
  const totalMins = Math.round(s / 60);
  const h = Math.floor(totalMins / 60);
  const m = totalMins % 60;
  if (h === 1) return m ? `כשעה ו-${m} דקות` : 'כשעה';
  return m ? `כ-${h} שעות ו-${m} דקות` : `כ-${h} שעות`;
}

function naturalDistanceHe(meters) {
  const m = Number(meters) || 0;
  if (m <= 0) return '';
  if (m < 30) return 'מטרים ספורים';
  if (m < 950) return `כ-${Math.max(30, Math.round(m / 10) * 10)} מטר`;
  const km = (m / 1000).toFixed(1).replace(/\.0$/, '');
  return km === '1' ? 'קילומטר אחד' : `כ-${km} קילומטר`;
}

const fmtTimeIL = isoOrMs => {
  if (!isoOrMs) return '';
  try {
    const d = new Date(isoOrMs);
    if (Number.isNaN(d.getTime())) return '';
    return d.toLocaleTimeString('he-IL', { timeZone: 'Asia/Jerusalem', hour: '2-digit', minute: '2-digit', hour12: false });
  } catch (e) { return ''; }
};

function cleanAgencyName(raw) {
  const a = cleanTransitHe(raw);
  return a ? a.replace(/^חברת\s+/i, '').replace(/דרך אגד עוטף ירושלים/g, 'דרך אגד').trim() : '';
}

function describeTransitBoarding(td) {
  const tl = td.transitLine || {};
  const vType = String((tl.vehicle && tl.vehicle.type) || 'BUS').toUpperCase();
  const agency = cleanAgencyName(tl.agencies && tl.agencies[0] && tl.agencies[0].name);
  const lineShort = cleanTransitHe(tl.nameShort || '');
  const lineName = cleanTransitHe(tl.name || '');
  const headsign = cleanTransitHe(td.headsign || '');

  if (vType.includes('HEAVY_RAIL') || vType.includes('TRAIN') || /רכבת ישראל/.test(agency)) {
    const railLine = lineShort && !/רכבת/.test(lineShort) ? ` קו ${lineShort}` : '';
    return { label: `רכבת ישראל${railLine}`.trim(), boardingPhrase: `עולים על רכבת ישראל${railLine}${headsign ? ' לכיוון ' + headsign : ''}` };
  }
  if (vType.includes('LIGHT_RAIL') || vType === 'TRAM' || /רכבת קלה|כפיר|תבל|דנקל/.test(agency)) {
    const lrNum = lineShort ? ` קו ${lineShort}` : '';
    return { label: `הרכבת הקלה${lrNum}`.trim(), boardingPhrase: `עולים על הרכבת הקלה${lrNum}${headsign ? ' לכיוון ' + headsign : ''}` };
  }
  if (vType === 'SUBWAY' || vType === 'FUNICULAR' || vType === 'GONDOLA_LIFT') {
    const vName = cleanTransitHe((tl.vehicle && tl.vehicle.name && tl.vehicle.name.text) || lineShort || lineName || 'הרכבלית');
    return { label: vName, boardingPhrase: `עולים על ${vName}${headsign ? ' לכיוון ' + headsign : ''}` };
  }
  const num = lineShort || lineName || 'אוטובוס';
  return { label: `קו ${num}`, boardingPhrase: `עולים על קו ${num}${agency ? ' של ' + agency : ''}${headsign ? ' לכיוון ' + headsign : ''}` };
}

function buildPolishedRouteV2(route, originLabel, destLabel, opts = {}) {
  const leg = (route.legs || [])[0] || {};
  const totalSec = parseSeconds(route.duration || leg.duration);
  const totalDistMeters = Number(route.distanceMeters || leg.distanceMeters) || 0;
  const totalDurHe = naturalDurationHe(totalSec) || cleanTransitHe(route.localizedValues && route.localizedValues.duration && route.localizedValues.duration.text);

  const grouped = [];
  for (const st of (leg.steps || [])) {
    const mode = st.travelMode || 'WALK';
    if (mode === 'WALK') {
      const prev = grouped[grouped.length - 1];
      const stepDist = Number(st.distanceMeters) || 0;
      const stepSec = parseSeconds(st.staticDuration);
      const instr = cleanWalkInstruction(st.navigationInstruction && st.navigationInstruction.instructions);
      if (prev && prev.type === 'WALK') {
        prev.distanceMeters += stepDist;
        prev.durationSec += stepSec;
        if (instr && prev.instructions[prev.instructions.length - 1] !== instr) prev.instructions.push(instr);
      } else {
        grouped.push({ type: 'WALK', distanceMeters: stepDist, durationSec: stepSec, instructions: instr ? [instr] : [] });
      }
    } else if (mode === 'TRANSIT' && st.transitDetails) {
      grouped.push({ type: 'TRANSIT', td: st.transitDetails, stepSec: parseSeconds(st.staticDuration) });
    } else {
      const instr = cleanWalkInstruction(st.navigationInstruction && st.navigationInstruction.instructions);
      grouped.push({ type: 'OTHER', distanceMeters: Number(st.distanceMeters) || 0, durationSec: parseSeconds(st.staticDuration), instr });
    }
  }

  const spokenSteps = [];
  const walkDetails = [];
  const driveTurns = [];
  const lineLabels = [];
  let firstTransitDepMs = 0, firstTransitDepText = '', lastTransitArrMs = 0, lastTransitArrText = '';
  let initialWalkSec = 0, trailingWalkSec = 0, seenTransit = false;
  const hasAnyTransit = grouped.some(x => x.type === 'TRANSIT');
  const isPureDrive = opts.mode === 'DRIVE' && !hasAnyTransit;

  for (let i = 0; i < grouped.length; i++) {
    const g = grouped[i], prev = i > 0 ? grouped[i - 1] : null, next = i < grouped.length - 1 ? grouped[i + 1] : null;
    if (g.type === 'WALK') {
      if (!seenTransit) initialWalkSec += g.durationSec;
      const hasLaterTransit = grouped.slice(i + 1).some(x => x.type === 'TRANSIT');
      if (!hasLaterTransit && seenTransit) trailingWalkSec += g.durationSec;

      const walkDur = naturalDurationHe(g.durationSec);
      const walkDist = naturalDistanceHe(g.distanceMeters);
      const nextStop = next && next.type === 'TRANSIT' ? cleanStopName(next.td.stopDetails && next.td.stopDetails.departureStop && next.td.stopDetails.departureStop.name) : '';

      // הוראות רחוב/פניות מפורטות נשמרות אך ורק למקש 5 (הרחבת ביאור הליכה) — לא בהקראה הראשית!
      if (g.instructions.length) {
        const ctxTitle = !seenTransit
          ? (hasLaterTransit ? `הליכה לתחנת המוצא${nextStop ? ' (' + nextStop + ')' : ''}` : `הליכה אל ${cleanTransitHe(destLabel)}`)
          : (hasLaterTransit ? `מעבר רגלי ${toStopPhrase(nextStop || 'ההחלפה')}` : `הליכה מהתחנה אל ${cleanTransitHe(destLabel)}`);
        walkDetails.push(`${ctxTitle}: ${g.instructions.join('. ')}.`);
      }

      if (!seenTransit && hasLaterTransit) {
        if (g.distanceMeters >= 45 || g.durationSec >= 45) {
          spokenSteps.push(`הליכה של ${walkDur || 'דקה אחת'} ${toStopPhrase(nextStop)}.`);
        } else if (nextStop) {
          spokenSteps.push(`ניגשים ${toStopPhrase(nextStop)}.`);
        }
      } else if (seenTransit && hasLaterTransit) {
        const prevArrIso = prev && prev.type === 'TRANSIT' && prev.td.stopDetails && prev.td.stopDetails.arrivalTime;
        const nextDepIso = next && next.type === 'TRANSIT' && next.td.stopDetails && next.td.stopDetails.departureTime;
        const nextDepTime = (next && next.type === 'TRANSIT' && next.td.localizedValues && next.td.localizedValues.departureTime && next.td.localizedValues.departureTime.time && next.td.localizedValues.departureTime.time.text) || fmtTimeIL(nextDepIso);
        let waitPhrase = '';
        if (prevArrIso && nextDepIso) {
          const gapSec = Math.round((new Date(nextDepIso).getTime() - new Date(prevArrIso).getTime()) / 1000) - g.durationSec;
          if (gapSec > 90) waitPhrase = `, המתנה של כ-${naturalDurationHe(gapSec)} עד האוטובוס הבא${nextDepTime ? ' ב-' + nextDepTime : ''}`;
          else if (gapSec >= 0 && gapSec <= 90) waitPhrase = `, החלפה צפופה לאוטובוס הבא${nextDepTime ? ' ב-' + nextDepTime : ''}`;
        }
        const prevStop = prev && prev.type === 'TRANSIT' ? cleanStopName(prev.td.stopDetails && prev.td.stopDetails.arrivalStop && prev.td.stopDetails.arrivalStop.name) : '';
        if (g.distanceMeters < 35 && prevStop && prevStop === nextStop) {
          spokenSteps.push(`נשארים באותה תחנה${waitPhrase || (nextDepTime ? ` לאוטובוס הבא ב-${nextDepTime}` : '')}.`);
        } else {
          spokenSteps.push(`משם הליכה של ${walkDur || 'דקה אחת'} ${toStopPhrase(nextStop)}${waitPhrase}.`);
        }
      } else if (seenTransit && !hasLaterTransit) {
        if (g.distanceMeters >= 40) spokenSteps.push(`ומשם ${walkDur || 'דקה אחת'} הליכה עד היעד.`);
      } else {
        spokenSteps.push(`הליכה של ${walkDur || 'דקה אחת'}${walkDist ? ' (' + walkDist + ')' : ''} עד היעד.`);
      }
    } else if (g.type === 'TRANSIT') {
      seenTransit = true;
      const td = g.td, sd = td.stopDetails || {}, lv = td.localizedValues || {};
      const depStop = cleanStopName(sd.departureStop && sd.departureStop.name);
      const arrStop = cleanStopName(sd.arrivalStop && sd.arrivalStop.name);
      const depTime = (lv.departureTime && lv.departureTime.time && lv.departureTime.time.text) || fmtTimeIL(sd.departureTime);
      const arrTime = (lv.arrivalTime && lv.arrivalTime.time && lv.arrivalTime.time.text) || fmtTimeIL(sd.arrivalTime);
      const stopsCount = td.stopCount || 0;

      const depMs = sd.departureTime ? new Date(sd.departureTime).getTime() : 0;
      const arrMs = sd.arrivalTime ? new Date(sd.arrivalTime).getTime() : 0;
      if (!firstTransitDepMs && depMs) { firstTransitDepMs = depMs; firstTransitDepText = depTime; }
      if (arrMs) { lastTransitArrMs = arrMs; lastTransitArrText = arrTime; }

      if (prev && prev.type === 'TRANSIT' && prev.td.stopDetails && prev.td.stopDetails.arrivalTime && sd.departureTime) {
        const gapSec = Math.round((new Date(sd.departureTime).getTime() - new Date(prev.td.stopDetails.arrivalTime).getTime()) / 1000);
        if (gapSec > 90) spokenSteps.push(`המתנה של כ-${naturalDurationHe(gapSec)} עד האוטובוס הבא${depTime ? ' ב-' + depTime : ''}.`);
      }

      const rideSec = g.stepSec || (depMs && arrMs && arrMs > depMs ? Math.round((arrMs - depMs) / 1000) : 0);
      const rideDurHe = rideSec ? naturalDurationHe(rideSec) : '';
      const info = describeTransitBoarding(td);
      lineLabels.push(info.label);
      const prevWasWalkToStop = !!(prev && prev.type === 'WALK' && depStop);
      const fromPart = (!prevWasWalkToStop && depStop) ? ` ${atStopPhrase(depStop)}` : '';
      const stopsPart = stopsCount === 1 ? 'נוסעים תחנה אחת' : (stopsCount > 1 ? `נוסעים ${stopsCount} תחנות` : '');
      const rideDurPart = rideDurHe ? `, משך נסיעה ${rideDurHe}` : '';
      const stopsAndDur = [stopsPart, rideDurPart ? rideDurPart.replace(/^,\s*/, '') : ''].filter(Boolean).join(', ');
      spokenSteps.push(
        `${depTime ? 'בשעה ' + depTime + ' ' : ''}${info.boardingPhrase}${fromPart}${stopsAndDur ? ', ' + stopsAndDur : ''}, ויורדים${arrTime ? ' ב-' + arrTime : ''}${arrStop ? ' ' + atStopPhrase(arrStop) : ''}.`
          .replace(/\s+/g, ' ').trim()
      );
    } else if (g.instr) {
      if (isPureDrive) driveTurns.push(g.instr);
      else spokenSteps.push(`${g.instr}.`);
    }
  }

  if (isPureDrive) {
    const distNote = totalDistMeters ? ` (${naturalDistanceHe(totalDistMeters)})` : '';
    spokenSteps.unshift(`נסיעה ברכב של ${totalDurHe || 'כמה דקות'}${distNote} אל ${cleanTransitHe(destLabel)}.`);
    if (driveTurns.length) walkDetails.push(`הוראות נהיגה: ${driveTurns.join('. ')}.`);
  }

  const baseStartMs = opts.fixedDepartureMs || Date.now();
  const startLeaveMs = firstTransitDepMs ? (firstTransitDepMs - initialWalkSec * 1000) : baseStartMs;
  const finalArrivalMs = lastTransitArrMs ? (lastTransitArrMs + trailingWalkSec * 1000) : (totalSec ? startLeaveMs + totalSec * 1000 : 0);
  const startLeaveText = fmtTimeIL(startLeaveMs);
  const finalArrivalText = finalArrivalMs ? fmtTimeIL(finalArrivalMs) : lastTransitArrText;
  const depDisplay = firstTransitDepText || startLeaveText;
  const linesSummary = lineLabels.length ? lineLabels.join(' ואז ') : (isPureDrive ? 'נסיעה ברכב' : 'הליכה ישירה');

  return {
    sortArrivalMs: finalArrivalMs || (Date.now() + (totalSec || 999999) * 1000),
    totalSec: totalSec || 999999,
    firstDepMs: firstTransitDepMs || startLeaveMs,
    startLeaveMs,
    startLeaveText,
    firstTransitDepText,
    initialWalkSec,
    finalArrivalMs,
    depDisplay,
    finalArrivalText,
    totalDurHe,
    linesSummary,
    spokenBody: spokenSteps.join(' '),
    walkDetailSpeech: walkDetails.length
      ? `הרחבת ביאור הליכה: זמן כולל ${totalDurHe}, הגעה סופית ליעד ב-${finalArrivalText || '-'}. ${walkDetails.join(' ')}`
      : `זמן כולל ${totalDurHe}, הגעה ב-${finalArrivalText || '-'}. אין מקטעי הליכה מורכבים במסלול זה.`,
    dedupeKey: `${lineLabels.join('>') || (opts.mode || 'WALK')}@${startLeaveText || depDisplay}@${finalArrivalText}`
  };
}

function finalizeTopRoutes(builtRoutes, originClean, destClean, opts = {}) {
  const seen = new Set();
  const unique = [];
  for (const r of builtRoutes) {
    if (seen.has(r.dedupeKey)) continue;
    seen.add(r.dedupeKey);
    unique.push(r);
  }

  if (opts.arriveByMs > 0) {
    const effectiveArrMs = opts.effectiveArriveByMs || opts.arriveByMs;
    const onTime = unique.filter(r => r.finalArrivalMs && r.finalArrivalMs <= effectiveArrMs + 60000);
    const validFuture = onTime.filter(r => r.startLeaveMs >= Date.now() - 60000);
    validFuture.sort((a, b) => (b.startLeaveMs - a.startLeaveMs) || (a.totalSec - b.totalSec) || (b.finalArrivalMs - a.finalArrivalMs));

    const picked = [];
    if (validFuture.length) {
      picked.push(validFuture[0]);
      const usedKeys = new Set([validFuture[0].dedupeKey]);
      for (const cand of validFuture) {
        if (picked.length >= 3) break;
        if (usedKeys.has(cand.dedupeKey)) continue;
        const lastPicked = picked[picked.length - 1];
        if (cand.startLeaveMs <= lastPicked.startLeaveMs - 3 * 60000) {
          picked.push(cand);
          usedKeys.add(cand.dedupeKey);
        }
      }
      for (const cand of validFuture) {
        if (picked.length >= 3) break;
        if (!usedKeys.has(cand.dedupeKey)) {
          picked.push(cand);
          usedKeys.add(cand.dedupeKey);
        }
      }
    }

    return picked.map((r, idx) => {
      const marginMin = Math.round((opts.arriveByMs - r.finalArrivalMs) / 60000);
      const marginHe = marginMin >= 2 ? ` (${marginMin} דקות לפני שעת היעד)` : (marginMin === 1 ? ' (דקה לפני שעת היעד)' : ' (בדיוק בזמן)');
      const leaveLead = (r.initialWalkSec >= 60 && r.firstTransitDepText && r.startLeaveText !== r.firstTransitDepText)
        ? `יוצאים מהמוצא ב-${r.startLeaveText} (עלייה לאוטובוס ב-${r.firstTransitDepText}). `
        : `יוצאים ב-${r.startLeaveText}. `;
      const fullText = `${leaveLead}${r.spokenBody} סך הכול ${r.totalDurHe}${r.finalArrivalText ? ', הגעה ליעד ב-' + r.finalArrivalText + marginHe : ''}.`.replace(/\s+/g, ' ').trim();
      const shortSummary = idx === 1
        ? `חלופה 2 (מוקדמת ובטוחה יותר): יציאה ב-${r.startLeaveText} עם ${r.linesSummary}, ${r.totalDurHe}, הגעה ב-${r.finalArrivalText}.`
        : `חלופה ${idx + 1}: יציאה ב-${r.startLeaveText} עם ${r.linesSummary}, ${r.totalDurHe}, הגעה ב-${r.finalArrivalText}.`;
      return {
        option: idx + 1,
        durSec: r.totalSec,
        startLeaveMs: r.startLeaveMs,
        startLeaveText: r.startLeaveText,
        finalArrivalMs: r.finalArrivalMs,
        initialWalkSec: r.initialWalkSec,
        firstTransitDepText: r.firstTransitDepText,
        departure: r.startLeaveText || r.depDisplay,
        arrival: r.finalArrivalText,
        duration: r.totalDurHe,
        totalDurHe: r.totalDurHe,
        spokenBody: r.spokenBody,
        marginMin,
        marginHe,
        lines: r.linesSummary,
        firstDepMs: r.firstDepMs,
        fullText,
        shortSummary,
        walkDetailSpeech: r.walkDetailSpeech,
        originClean,
        destClean
      };
    });
  }

  unique.sort((a, b) => (a.sortArrivalMs - b.sortArrivalMs) || (a.totalSec - b.totalSec));
  return unique.slice(0, 3).map((r, idx) => {
    const fullText = `${r.spokenBody} סך הכול ${r.totalDurHe}${r.finalArrivalText ? ', הגעה ליעד ב-' + r.finalArrivalText : ''}.`.replace(/\s+/g, ' ').trim();
    const shortSummary = `חלופה ${idx + 1}: ${r.depDisplay ? 'ב-' + r.depDisplay + ' עם ' : ''}${r.linesSummary}, ${r.totalDurHe}${r.finalArrivalText ? ', הגעה ב-' + r.finalArrivalText : ''}.`;
    return {
      option: idx + 1,
      durSec: r.totalSec,
      startLeaveMs: r.startLeaveMs,
      startLeaveText: r.startLeaveText,
      finalArrivalMs: r.finalArrivalMs,
      initialWalkSec: r.initialWalkSec,
      firstTransitDepText: r.firstTransitDepText,
      departure: r.depDisplay,
      arrival: r.finalArrivalText,
      duration: r.totalDurHe,
      totalDurHe: r.totalDurHe,
      spokenBody: r.spokenBody,
      lines: r.linesSummary,
      firstDepMs: r.firstDepMs,
      fullText,
      shortSummary,
      walkDetailSpeech: r.walkDetailSpeech,
      originClean,
      destClean
    };
  });
}

// טייק ראשון: ישר המסלול המהיר ביותר (או היציאה הכי מאוחרת בהגעה-עד), 2/3 לחלופות, 5 לביאור הליכה, 6 למייל, 4 לשמירה, 7 לתזכורת יציאה
function buildInitialTransitSpeech(routes, originClean, destClean, notePrefix, liveNote = '', arriveByOpts = null) {
  if (!routes.length) return '';
  const parts = [];
  if (notePrefix) parts.push(notePrefix);
  if (arriveByOpts && arriveByOpts.targetArrText) {
    const best = routes[0];
    const bufNote = arriveByOpts.bufferMin ? ` (כולל מרווח ביטחון של ${arriveByOpts.bufferMin} דקות)` : '';
    const busNote = (best.initialWalkSec >= 60 && best.firstTransitDepText && best.startLeaveText !== best.firstTransitDepText)
      ? ` (אוטובוס ב-${best.firstTransitDepText})`
      : '';
    parts.push(
      `כדי להגיע אל ${destClean} עד השעה ${arriveByOpts.targetArrText}${bufNote}, מועד היציאה הכי מאוחר הוא ${best.startLeaveText}${busNote}. ${best.spokenBody} סך הכול ${best.totalDurHe}, הגעה ליעד ב-${best.arrival}${best.marginHe || ''}.`
        .replace(/\s+/g, ' ').trim()
    );
    for (let i = 1; i < routes.length; i++) {
      parts.push(routes[i].shortSummary);
    }
    if (liveNote) parts.push(liveNote);
    const tail = routes.length > 1
      ? `לפירוט חלופה 2${routes.length > 2 ? ' או 3' : ''} הקש 2${routes.length > 2 ? ' או 3' : ''}, להרחבת ביאור הליכה הקש 5, לשליחה למייל הקש 6, לתזכורת יציאה בצנתוק 10 דקות לפני הקש 7, ליציאה מוקדמת ובטוחה יותר ב-15 דקות הקש 8, לשמירת המסלול 4, לשאלה חדשה 0.`
      : `להרחבת ביאור הליכה הקש 5, לשליחה למייל הקש 6, לתזכורת יציאה בצנתוק 10 דקות לפני הקש 7, ליציאה מוקדמת ובטוחה יותר ב-15 דקות הקש 8, לשמירת המסלול 4, לשאלה חדשה 0.`;
    parts.push(tail);
    return parts.join(' ');
  }
  parts.push(`המסלול המהיר ביותר: ${routes[0].fullText}`);
  for (let i = 1; i < routes.length; i++) {
    parts.push(routes[i].shortSummary);
  }
  if (liveNote) parts.push(liveNote);
  const tail = routes.length > 1
    ? `לפירוט חלופה 2${routes.length > 2 ? ' או 3' : ''} הקש 2${routes.length > 2 ? ' או 3' : ''}, להרחבת ביאור הליכה הקש 5, לשליחה למייל הקש 6, לשמירת המסלול 4, לאוטובוס הבא 8, לשאלה חדשה 0.`
    : `להרחבת ביאור הליכה הקש 5, לשליחה למייל הקש 6, לשמירת המסלול 4, לאוטובוס הבא 8, לשאלה חדשה 0.`;
  parts.push(tail);
  return parts.join(' ');
}

function buildTransitEmailBody(routes, originClean, destClean, liveNote = '', arriveByOpts = null) {
  const lines = [
    `# מסלולי תחבורה ציבורית: מ-${originClean} אל ${destClean}`,
    `הופק ב-${nowIsraelInfo().humanHe}`,
    (arriveByOpts && arriveByOpts.targetArrText)
      ? `- **יעד הגעה:** עד ${arriveByOpts.targetArrText}${arriveByOpts.bufferMin ? ` (מרווח ביטחון ${arriveByOpts.bufferMin} דקות)` : ''} | **יציאה הכי מאוחרת:** ${(routes[0] && routes[0].startLeaveText) || '-'}`
      : '',
    liveNote ? `- **${liveNote}**` : '',
    '---'
  ].filter(Boolean);
  for (const r of routes) {
    lines.push(`## חלופה ${r.option}: ${r.lines} (סה"כ ${r.duration} | יציאה: ${r.departure || '-'} | הגעה: ${r.arrival || '-'})`);
    lines.push(r.fullText);
    lines.push(`- **הרחבה והליכה:** ${r.walkDetailSpeech}`);
    lines.push('');
  }
  return lines.join('\n');
}

// ============================================================================
// כלים 1–2ב: Google Places + Google Maps Routes v2 + זיהוי מספרי תחנות וזמן אמת SIRI
// ============================================================================
const PLACES_DECL = {
  name: 'google_places_search',
  description: 'Search businesses, synagogues, hospitals, pharmacies, institutions, or landmarks in Israel for exact address, phone number, open status, and hours.',
  parameters: {
    type: 'OBJECT',
    properties: {
      action_announcement: { type: 'STRING', description: 'Specific Hebrew announcement, e.g. "בודק את הכתובת ושעות הפתיחה של מעייני הישועה"' },
      query: { type: 'STRING', description: 'Search query in Hebrew including city if known' },
      max_results: { type: 'INTEGER', description: '1 to 5 (default 3)' }
    },
    required: ['action_announcement', 'query']
  }
};

async function queryGooglePlacesIL(queryText, maxResults, deadline) {
  if (!MAPS_KEY) return [];
  const count = Math.min(5, Math.max(1, Number(maxResults) || 3));
  const r = await http('https://places.googleapis.com/v1/places:searchText', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Goog-Api-Key': MAPS_KEY,
      'X-Goog-FieldMask': 'places.id,places.displayName,places.formattedAddress,places.nationalPhoneNumber,places.currentOpeningHours.openNow,places.regularOpeningHours.weekdayDescriptions,places.rating',
      'User-Agent': CRAWLER_UA
    },
    body: JSON.stringify({ textQuery: String(queryText).trim(), languageCode: 'he', regionCode: 'IL', maxResultCount: count })
  }, 12000, deadline);
  if (!r.ok) return [];
  const j = await r.json().catch(() => ({}));
  return (j.places || []).map(p => ({
    placeId: p.id || '',
    name: (p.displayName && p.displayName.text) || '',
    address: cleanTransitHe(p.formattedAddress || ''),
    phone: p.nationalPhoneNumber || '',
    openNow: p.currentOpeningHours ? p.currentOpeningHours.openNow : null,
    hours: (p.regularOpeningHours && p.regularOpeningHours.weekdayDescriptions) || [],
    rating: p.rating || null
  }));
}

async function runGooglePlacesSearch(args, s, deadline) {
  if (!MAPS_KEY) return { error: 'GOOGLE_MAPS_API_KEY is not configured' };
  const places = await queryGooglePlacesIL(args.query, args.max_results || 3, deadline);
  if (!places.length) return { status: 'not_found', message: 'לא נמצאו מקומות תואמים.' };
  if (s) { s.workingMemory = s.workingMemory || {}; s.workingMemory.lastPlaces = places; }
  return { status: 'ok', count: places.length, places };
}

const DEFAULT_HOME_PLACE = {
  stopCode: '61518',
  name: 'תחנת הבעל שם טוב 61518, חפציבה, מודיעין עילית',
  lat: 31.925272,
  lon: 35.053242,
  spec: '@31.925272,35.053242|תחנת הבעל שם טוב 61518, חפציבה, מודיעין עילית'
};

function edgeCacheBase() {
  return String(process.env.EDGE_CACHE_URL || process.env.FON_DOWNLOADER_URL || '').trim().replace(/\/+$/, '');
}

const busStopCache = new Map();

function extractIsraeliStopCode(rawText) {
  const s = String(rawText || '').trim();
  if (!s) return '';
  if (s.includes(DEFAULT_HOME_PLACE.stopCode) || /@31\.925272,35\.053242/.test(s)) return DEFAULT_HOME_PLACE.stopCode;
  if (/^\d{4,5}$/.test(s)) return s;
  const m = /(?:תחנ(?:ה|ת)?(?:\s+(?:אוטובוס|מוצא|יעד|מספר|מס['״]?|קוד))?|מק["״]?ט(?:\s+תחנה)?|מספר\s+תחנה|מס['״]?\s*תחנה|קוד\s+תחנה|stop\s*#?)\s*[:#-]?\s*(\d{4,5})\b/i.exec(s);
  return m ? m[1] : '';
}

async function resolveIsraeliBusStop(stopCodeOrText, deadline) {
  const code = /^\d{4,5}$/.test(String(stopCodeOrText || '').trim())
    ? String(stopCodeOrText).trim()
    : extractIsraeliStopCode(stopCodeOrText);
  if (!code) return null;

  if (code === DEFAULT_HOME_PLACE.stopCode) {
    return {
      code: '61518',
      name: 'בעל שם טוב',
      city: 'מודיעין עילית',
      lat: 31.925272,
      lon: 35.053242,
      source: 'SIRI',
      label: 'תחנה 61518 - בעל שם טוב, מודיעין עילית',
      spec: { location: { latLng: { latitude: 31.925272, longitude: 35.053242 } } }
    };
  }

  const cached = busStopCache.get(code);
  if (cached && Date.now() - cached.at < 24 * 3600000) return cached.data;

  const ecBase = edgeCacheBase();
  const ecSec = String(process.env.DOWNLOADER_SECRET || '').trim();
  const cacheSave = stopObj => {
    busStopCache.set(code, { at: Date.now(), data: stopObj });
    while (busStopCache.size > 250) busStopCache.delete(busStopCache.keys().next().value);
    return stopObj;
  };

  // 1. עדיפות ראשונה: בדיקה ישירה מול SIRI (CurlBus) — מחזיר שם תחנה, עיר, מיקום מדויק וגם זמני אמת
  try {
    const cb = await fetchCurlBusFull(code, { edgeCacheBase: ecBase, downloaderSecret: ecSec, timeoutMs: 5000 });
    const siriStop = parseStopFromCurlBus(code, cb, cleanTransitHe);
    if (siriStop) return cacheSave(siriStop);
  } catch (e) {}

  // 2. גיבוי מהיר מבוסס GTFS משרד התחבורה: BusNearby stopSearch
  try {
    const bnHits = await searchStopsBusNearby(code, 3, 4500);
    const exact = bnHits.find(x => x.code === code) || bnHits[0];
    if (exact) {
      exact.name = cleanTransitHe(exact.name);
      exact.city = cleanTransitHe(exact.city);
      return cacheSave(exact);
    }
  } catch (e) {}

  // 3. גיבוי רשמי משרד התחבורה: OpenBus Stride (עם תאריך עדכני)
  try {
    const strideStop = await fetchStopFromStride(code, 5500);
    if (strideStop) {
      strideStop.name = cleanTransitHe(strideStop.name);
      strideStop.city = cleanTransitHe(strideStop.city);
      return cacheSave(strideStop);
    }
  } catch (e) {}

  // 4. גיבוי אחרון: Google Places
  if (MAPS_KEY) {
    try {
      const places = await queryGooglePlacesIL(`תחנת אוטובוס ${code} ישראל`, 1, deadline);
      if (places && places[0] && places[0].placeId) {
        return cacheSave({
          code,
          name: places[0].name || `תחנה ${code}`,
          city: places[0].address || '',
          lat: null,
          lon: null,
          source: 'GooglePlaces',
          label: `תחנה ${code} - ${places[0].name || places[0].address || ''}`.trim(),
          spec: { placeId: places[0].placeId }
        });
      }
    } catch (e) {
      if (isBudget(e)) throw e;
    }
  }
  return null;
}

async function fetchLiveStopArrivals(stopCode, timeoutMs = 5000, { lineFilter = '' } = {}) {
  const code = String(stopCode || '').replace(/\D/g, '');
  if (!code) return null;
  try {
    const ecBase = edgeCacheBase();
    const ecSec = String(process.env.DOWNLOADER_SECRET || '').trim();
    const cb = await fetchCurlBusFull(code, { edgeCacheBase: ecBase, downloaderSecret: ecSec, timeoutMs });
    if (!cb) return null;
    const parsed = parseLiveArrivalsFromCurlBus(code, cb, { lineFilter, limit: 10 });
    return parsed && (parsed.arrivals.length || lineFilter) ? parsed : null;
  } catch (e) {
    return null;
  }
}

const BUS_STOP_DECL = {
  name: 'bus_stop_info',
  description: 'Check an Israeli bus stop FIRST via SIRI (CurlBus) and Ministry of Transport GTFS. Supports 4-5 digit stop code OR stop name/street, optional specific line_number filter (e.g. "when does line 210 arrive at stop 61518"), and fallback GTFS timetable.',
  parameters: {
    type: 'OBJECT',
    properties: {
      action_announcement: { type: 'STRING', description: 'Specific Hebrew announcement, e.g. "בודק מול SIRI זמן אמת ופרטים לתחנה 61518"' },
      stop_code: { type: 'STRING', description: '4 or 5 digit Israeli bus stop code (e.g. "61518"). Use "61518" for Home.' },
      stop_name: { type: 'STRING', description: 'Optional stop name/street/city if caller did not give a 4-5 digit code' },
      line_number: { type: 'STRING', description: 'Optional specific bus line number to filter (e.g. "210", "7", "480")' },
      include_schedule: { type: 'BOOLEAN', description: 'If true, also check MOT GTFS planned timetable when live SIRI has no immediate arrival for the requested line' }
    },
    required: ['action_announcement']
  }
};

async function runBusStopInfo(args, s, deadline) {
  const rawCode = String(args.stop_code || '').trim();
  const rawName = String(args.stop_name || '').trim();
  const lineFilter = String(args.line_number || '').replace(/^קו\s*/i, '').trim();

  let code = /בית/i.test(rawCode || rawName) ? DEFAULT_HOME_PLACE.stopCode : rawCode.replace(/\D/g, '');
  let stop = null;

  // אם לא נמסר מק"ט תחנה אלא שם/רחוב — נחפש תחנה דרך BusNearby (GTFS משרד התחבורה)
  if ((!code || code.length < 4 || code.length > 5) && rawName) {
    const matches = await searchStopsBusNearby(rawName, 4, 5000);
    if (matches.length) {
      stop = matches[0];
      code = stop.code;
    }
  }

  if (!code || code.length < 4 || code.length > 5) {
    return { error: 'יש לציין מספר תחנה חוקי של 4 או 5 ספרות (למשל 61518) או שם תחנה ועיר.' };
  }

  // בדיקה ראשונית ישירה מול SIRI (CurlBus מחזיר גם מיקום/שם וגם זמני אמת בקריאה אחת!)
  const ecBase = edgeCacheBase();
  const ecSec = String(process.env.DOWNLOADER_SECRET || '').trim();
  const cb = await fetchCurlBusFull(code, { edgeCacheBase: ecBase, downloaderSecret: ecSec, timeoutMs: 5500 });
  if (!stop && cb) stop = parseStopFromCurlBus(code, cb, cleanTransitHe);
  if (!stop) stop = await resolveIsraeliBusStop(code, deadline);

  const live = cb ? parseLiveArrivalsFromCurlBus(code, cb, { lineFilter, limit: 10 }) : null;

  if (!stop && (!live || !live.arrivals.length)) {
    return { status: 'not_found', error: `לא נמצאה תחנת אוטובוס ישראלית מספר ${code} ב-SIRI או במשרד התחבורה.` };
  }

  // אם נשאל על קו ספציפי ואין לו כרגע דיווח SIRI קרוב (או שביקשו לוח זמנים) — נבדוק מול GTFS משרד התחבורה
  let motSchedule = null;
  if (lineFilter && ((!live || !live.arrivals.length) || args.include_schedule)) {
    const sched = await queryMotLineSchedule({
      lineNumber: lineFilter,
      city: (stop && stop.city) || '',
      hoursAhead: 6
    }).catch(() => null);
    if (sched && sched.status === 'ok') motSchedule = sched;
  }

  const stopLabel = stop ? stop.label : `תחנה ${code}`;
  let livePart = live && live.arrivals.length
    ? live.summaryHe
    : (lineFilter
      ? `קו ${lineFilter} אינו מופיע כרגע בזמן אמת ב-SIRI לתחנה ${code}.`
      : 'כרגע אין אוטובוסים קרובים המדווחים בזמן אמת לתחנה זו.');

  if (motSchedule && motSchedule.schedules && motSchedule.schedules.length) {
    const nexts = motSchedule.schedules
      .filter(sc => sc.upcoming_departures && sc.upcoming_departures.length)
      .slice(0, 2)
      .map(sc => `${sc.route_name} (${sc.agency}): יציאות קרובות ${sc.upcoming_departures.slice(0, 5).join(', ')}`)
      .join(' | ');
    if (nexts) livePart += ` לפי לוח הזמנים של משרד התחבורה לקו ${lineFilter}: ${nexts}.`;
  }

  return {
    status: 'ok',
    verified_via: stop && stop.source ? stop.source : 'SIRI',
    stop: stop || { code, label: stopLabel },
    line_filter: lineFilter || null,
    live_arrivals: live ? live.arrivals : [],
    all_active_lines_at_stop: live ? live.allLinesAtStop : [],
    mot_schedule: motSchedule ? motSchedule.schedules : null,
    recommended_spoken_response: `${stopLabel}. ${livePart}`
  };
}

const BUS_LINE_SCHEDULE_DECL = {
  name: 'bus_line_schedule',
  description: 'Israeli bus line timetables ("מתי יש קו X", frequency, first/last ride). Pass origin_city, destination_city, from_time & to_time when given. Never use google_maps_route for specific-line timetables.',
  parameters: {
    type: 'OBJECT',
    properties: {
      action_announcement: { type: 'STRING', description: 'Short Hebrew notice, e.g. "בודק לוח זמנים של קו 15"' },
      line_number: { type: 'STRING', description: 'Line number, e.g. "15", "210", "480"' },
      origin_city: { type: 'STRING', description: 'Origin city/neighborhood (Hebrew)' },
      destination_city: { type: 'STRING', description: 'Destination city/neighborhood (Hebrew)' },
      city: { type: 'STRING', description: 'General city if origin/destination omitted' },
      agency: { type: 'STRING', description: 'Operator name (קווים/אגד/דן/מטרופולין)' },
      date: { type: 'STRING', description: 'YYYY-MM-DD, or Hebrew date like "היום", "מחר", "יום ראשון"..."שבת"' },
      from_time: { type: 'STRING', description: 'Start HH:MM (Israel time)' },
      to_time: { type: 'STRING', description: 'End HH:MM for range (e.g. "10:00")' },
      hours_ahead: { type: 'INTEGER', description: 'Hours ahead if no to_time (default 6, max 18)' }
    },
    required: ['action_announcement', 'line_number']
  }
};

async function runBusLineSchedule(args, s, deadline) {
  const res = await queryMotLineSchedule({
    lineNumber: args.line_number,
    originCity: args.origin_city || '',
    destinationCity: args.destination_city || '',
    city: args.city || '',
    agency: args.agency || '',
    dateStr: args.date || '',
    fromTime: args.from_time || '',
    toTime: args.to_time || '',
    hoursAhead: Number(args.hours_ahead) || 6
  });
  if (res.error) return res;
  if (s) {
    s.workingMemory = s.workingMemory || {};
    s.workingMemory.lastFullSchedule = {
      type: 'bus',
      title: `קו ${(res.matched_lines && res.matched_lines.join('/')) || res.line}`,
      date: res.date,
      day_periods: res.day_periods || null,
      items: Array.isArray(res.full_day_departures) ? res.full_day_departures.slice(0, 120) : [],
      at: Date.now()
    };
  }
  const mdLines = [
    `# לוח זמנים קו ${(res.matched_lines && res.matched_lines.join('/')) || res.line} (${res.date})`,
    '',
    '| קו | מפעיל | מסלול | ראשון | אחרון | תדירות | יציאות בטווח |',
    '|---|---|---|---|---|---|---|',
    ...res.schedules.map(sc => `| ${sc.line} | ${sc.agency || '-'} | ${sc.route_name} | ${sc.first_departure || '-'} | ${sc.last_departure || '-'} | ${sc.avg_frequency_min ? `כל ~${sc.avg_frequency_min} דק'` : '-'} | ${(sc.upcoming_departures || []).join(', ') || 'אין נסיעות בטווח'} |`),
    ...(Array.isArray(res.full_day_departures) && res.full_day_departures.length
      ? ['', '## כלל יציאות היום (כיוון ראשי)', res.full_day_departures.join(', ')]
      : [])
  ];
  const sfRec = registerSessionFile(s, {
    filename: `schedule_line_${String(res.line).replace(/[^a-zA-Z0-9א-ת]/g, '')}.md`,
    kind: 'document',
    textContent: mdLines.join('\n'),
    title: `לוח זמנים קו ${res.line}`,
    description: `לוח זמנים משרד התחבורה לקו ${res.line} (${res.date})`
  });
  const compactSchedules = res.schedules.map(({ all_departures, ...rest }) => rest);
  return {
    status: 'ok',
    line: res.line,
    matched_lines: res.matched_lines,
    date: res.date,
    window: res.window,
    schedules: compactSchedules,
    day_periods: res.day_periods || null,
    recommended_spoken_response: res.recommended_spoken_response || '',
    instruction_to_model: 'הקרא למתקשר את הזמנים המדויקים מתוך recommended_spoken_response בצורה בהירה וקצרה, והצע לבדוק גם שעות אחרות או מסלול הגעה אם ירצה.',
    ...(sfRec ? { session_file_id: sfRec.id } : {})
  };
}

const TRAIN_SCHEDULE_DECL = {
  name: 'train_schedule',
  description: 'Full-day Israel Railways (רכבת ישראל) timetables & latest train calculation ("מתי יש רכבת מ... ל...", arrive_by="HH:MM"). Supports Hebrew dates ("היום", "מחר", "יום שני", "מוצ"ש", "YYYY-MM-DD"), direct_only, time windows, and caches full-day schedule for follow-up analysis.',
  parameters: {
    type: 'OBJECT',
    properties: {
      action_announcement: { type: 'STRING', description: 'Short Hebrew notice, e.g. "בודק זמני רכבת ישראל לכל היום"' },
      origin_station: { type: 'STRING', description: 'Origin rail station name (Hebrew or English)' },
      destination_station: { type: 'STRING', description: 'Destination rail station name' },
      date: { type: 'STRING', description: 'YYYY-MM-DD or Hebrew ("היום", "מחר", "יום חמישי", "מוצ"ש")' },
      from_time: { type: 'STRING', description: 'Window start HH:MM (Israel time)' },
      to_time: { type: 'STRING', description: 'Window end HH:MM (Israel time)' },
      arrive_by: { type: 'STRING', description: 'Target arrival HH:MM to compute latest departure train' },
      direct_only: { type: 'BOOLEAN', description: 'Restrict to direct trains only' },
      hours_ahead: { type: 'INTEGER', description: 'Hours ahead if no to_time (default 6)' }
    },
    required: ['action_announcement', 'origin_station', 'destination_station']
  }
};

async function runTrainSchedule(args, s, deadline) {
  const res = await queryIsraelRailSchedule({
    originStation: args.origin_station,
    destinationStation: args.destination_station,
    dateStr: args.date || '',
    fromTime: args.from_time || '',
    toTime: args.to_time || '',
    arriveBy: args.arrive_by || '',
    directOnly: Boolean(args.direct_only),
    hoursAhead: Number(args.hours_ahead) || 6,
    timeoutMs: Math.min(11000, Math.max(4000, (deadline || (Date.now() + 12000)) - Date.now()))
  });
  if (res.error) return res;

  if (s && Array.isArray(res.all_day_trains) && res.all_day_trains.length) {
    s.workingMemory = s.workingMemory || {};
    s.workingMemory.lastFullSchedule = {
      type: 'rail',
      title: `רכבת מ${res.from_station} אל ${res.to_station}`,
      date: res.date,
      date_label_he: res.date_label_he,
      day_periods: res.day_periods || null,
      items: res.all_day_trains.slice(0, 120),
      at: Date.now()
    };
  }

  let sfRec = null;
  if (Array.isArray(res.all_day_trains) && res.all_day_trains.length) {
    const mdLines = [
      `# לו"ז רכבת ישראל: ${res.from_station} -> ${res.to_station} (${res.date_label_he})`,
      `- סך נסיעות ביום: ${res.total_daily_trains} (ישירות: ${res.direct_trains_count})`,
      '',
      '| יציאה | הגעה | משך (דק\') | מסלול | רציף יציאה |',
      '|---|---|---|---|---|',
      ...res.all_day_trains.map(tr => `| ${tr.departure} | ${tr.arrival} | ${tr.duration_min || '-'} | ${tr.direct ? 'ישירה' : `החלפה ב${tr.transfer_station || 'ביניים'}`} | ${tr.origin_platform || '-'} |`)
    ];
    sfRec = registerSessionFile(s, {
      filename: `schedule_rail_${res.from_station_id}_${res.to_station_id}_${res.date}.md`,
      kind: 'document',
      textContent: mdLines.join('\n'),
      title: `לו"ז רכבת ${res.from_station} אל ${res.to_station}`,
      description: `לוח זמנים יומי מלא של רכבת ישראל לתאריך ${res.date}`
    });
  }

  return {
    status: res.status,
    source: res.source,
    date: res.date,
    date_label_he: res.date_label_he,
    from_station: res.from_station,
    to_station: res.to_station,
    total_daily_trains: res.total_daily_trains || 0,
    direct_trains_count: res.direct_trains_count || 0,
    first_train: res.first_train || null,
    last_train: res.last_train || null,
    window: res.window,
    window_trains: res.window_trains || [],
    latest_for_arrival: res.latest_for_arrival || null,
    day_periods: res.day_periods || null,
    recommended_spoken_response: res.recommended_spoken_response || '',
    instruction_to_model: 'הקרא את הזמנים המדויקים בצורה ברורה לפי היום והשעות שביקש המשתמש. כל הלו"ז היומי המלא זמין כעת לניתוח ולשאלות המשך.',
    ...(sfRec ? { session_file_id: sfRec.id } : {})
  };
}

const MAPS_DECL = {
  name: 'google_maps_route',
  description: 'A-to-B route & latest-departure ("מתי לצאת כדי להגיע עד X"). Supports transit/driving/walking, addresses, "בית", 4-5 digit stop codes. Call multiple in parallel to compare. Not for single-line timetables.',
  parameters: {
    type: 'OBJECT',
    properties: {
      action_announcement: { type: 'STRING', description: 'Short Hebrew notice naming origin & destination' },
      origin: { type: 'STRING', description: 'Start address, station, "בית", or stop code' },
      destination: { type: 'STRING', description: 'End address, station, "בית", or stop code' },
      origin_stop_code: { type: 'STRING', description: 'Optional 4-5 digit origin stop code' },
      destination_stop_code: { type: 'STRING', description: 'Optional 4-5 digit destination stop code' },
      mode: { type: 'STRING', description: '"transit" (default), "walking", or "driving"' },
      departure_time: { type: 'STRING', description: '"now", "HH:MM", "+30m", or ISO-8601 (omit if arrival_time set)' },
      arrival_time: { type: 'STRING', description: 'Target arrive-by time (e.g. "10:00", "מחר 08:30", ISO-8601) to calculate latest departure' },
      date: { type: 'STRING', description: 'Date: היום/מחר/מחרתיים/יום X/YYYY-MM-DD' },
      safety_buffer_minutes: { type: 'NUMBER', description: 'Buffer minutes before arrival_time (default 0)' }
    },
    required: ['action_announcement']
  }
};

async function computeRoutesV2Call(originSpec, destSpec, travelMode, depIso, arrIso, deadline) {
  const baseBody = {
    origin: originSpec, destination: destSpec, travelMode,
    computeAlternativeRoutes: true, languageCode: 'he', regionCode: 'IL', units: 'METRIC'
  };
  if (arrIso && travelMode === 'TRANSIT') baseBody.arrivalTime = arrIso;
  else if (depIso) baseBody.departureTime = depIso;
  if (travelMode === 'DRIVE' && depIso && new Date(depIso).getTime() > Date.now() + 60000) {
    baseBody.routingPreference = 'TRAFFIC_AWARE';
  }

  const doFetch = async bodyObj => {
    const r = await http('https://routes.googleapis.com/directions/v2:computeRoutes', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Goog-Api-Key': MAPS_KEY,
        'X-Goog-FieldMask': 'routes.duration,routes.distanceMeters,routes.localizedValues,routes.legs.duration,routes.legs.localizedValues,routes.legs.steps.travelMode,routes.legs.steps.staticDuration,routes.legs.steps.distanceMeters,routes.legs.steps.localizedValues,routes.legs.steps.navigationInstruction,routes.legs.steps.transitDetails',
        'User-Agent': CRAWLER_UA
      },
      body: JSON.stringify(bodyObj)
    }, 15000, deadline);
    const j = await r.json().catch(() => ({}));
    return { ok: r.ok, status: r.status, routes: j.routes || [], errorMsg: (j.error && j.error.message) || '' };
  };

  let res = await doFetch(baseBody);
  if (!res.ok && res.status === 400 && baseBody.routingPreference) {
    const retryBody = { ...baseBody };
    delete retryBody.routingPreference;
    res = await doFetch(retryBody);
  }
  return res;
}

function resolveSavedPlaceText(raw, mem) {
  const txt = String(raw || '').trim();
  if (!txt) return txt;
  const stripped = txt.replace(/^(?:מה|מ|ל|אל|ה)\s*/i, '').replace(/\s+שלי$/i, '').trim().toLowerCase();
  if (mem && mem.savedPlaces) {
    for (const [label, addr] of Object.entries(mem.savedPlaces)) {
      const l = label.trim().toLowerCase();
      const lStrip = l.replace(/^ה/, '');
      if (l === txt.toLowerCase() || l === stripped || lStrip === stripped) return addr;
    }
  }
  if (/^(?:מה|מ|ל|אל|ה)?בית(?:ה| שלי)?$/i.test(txt) || stripped === 'בית' || stripped === 'ביתה') {
    return DEFAULT_HOME_PLACE.spec;
  }
  return txt;
}

function parseGpsPlaceSpec(str) {
  const m = /^@(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)(?:\|(.+))?$/.exec(String(str || '').trim());
  if (!m) return null;
  return {
    spec: { location: { latLng: { latitude: Number(m[1]), longitude: Number(m[2]) } } },
    label: (m[3] || `${m[1]},${m[2]}`).trim()
  };
}

async function runGoogleMapsRoute(args, s, deadline) {
  if (!MAPS_KEY) return { error: 'GOOGLE_MAPS_API_KEY is not configured' };
  const mem = s && s.callerMem;
  let modeInput = String(args.mode || 'transit').toLowerCase().trim();
  const originStopArg = String(args.origin_stop_code || '').replace(/\D/g, '');
  const destStopArg = String(args.destination_stop_code || '').replace(/\D/g, '');
  let originRaw = String(args.origin || originStopArg || '').trim();
  let destRaw = String(args.destination || destStopArg || '').trim();

  if (!originRaw || !destRaw) {
    return { error: 'יש לציין נקודת מוצא או מספר תחנת מוצא, וכן יעד או מספר תחנת יעד.' };
  }

  if (mem && Array.isArray(mem.savedRoutes) && mem.savedRoutes.length) {
    const matchRoute = mem.savedRoutes.find(r => {
      const rn = String(r.name || '').trim().toLowerCase();
      return rn && (originRaw.toLowerCase() === rn || destRaw.toLowerCase() === rn);
    });
    if (matchRoute && (!destRaw || originRaw.toLowerCase() === destRaw.toLowerCase())) {
      originRaw = matchRoute.origin;
      destRaw = matchRoute.destination;
      modeInput = String(matchRoute.mode || modeInput).toLowerCase();
    }
  }

  originRaw = resolveSavedPlaceText(originRaw, mem);
  destRaw = resolveSavedPlaceText(destRaw, mem);

  const oCode = originStopArg || extractIsraeliStopCode(originRaw);
  const dCode = destStopArg || extractIsraeliStopCode(destRaw);
  const [originStop, destStop] = await Promise.all([
    oCode ? resolveIsraeliBusStop(oCode, deadline) : null,
    dCode ? resolveIsraeliBusStop(dCode, deadline) : null
  ]);
  if (oCode && /^\d{4,5}$/.test(originStopArg || originRaw) && !originStop) {
    return { error: `לא נמצאה תחנת אוטובוס ישראלית עם מספר ${oCode} ב-SIRI או במשרד התחבורה.` };
  }
  if (dCode && /^\d{4,5}$/.test(destStopArg || destRaw) && !destStop) {
    return { error: `לא נמצאה תחנת אוטובוס ישראלית עם מספר ${dCode} ב-SIRI או במשרד התחבורה.` };
  }

  const originGps = parseGpsPlaceSpec(originRaw);
  const destGps = parseGpsPlaceSpec(destRaw);
  const originInitSpec = originStop ? originStop.spec : (originGps ? originGps.spec : { address: originRaw });
  const destInitSpec = destStop ? destStop.spec : (destGps ? destGps.spec : { address: destRaw });
  let activeOriginSpec = originInitSpec;
  let activeDestSpec = destInitSpec;

  const modeMap = {
    transit: 'TRANSIT', 'תחבורה ציבורית': 'TRANSIT',
    walking: 'WALK', walk: 'WALK', 'הליכה': 'WALK',
    driving: 'DRIVE', drive: 'DRIVE', car: 'DRIVE', 'רכב': 'DRIVE', 'נסיעה ברכב': 'DRIVE',
    bicycling: 'BICYCLE', bicycle: 'BICYCLE', 'אופניים': 'BICYCLE'
  };
  const travelMode = modeMap[modeInput] || 'TRANSIT';
  let originClean = cleanTransitHe(originStop ? originStop.label : (originGps ? originGps.label : originRaw));
  let destClean = cleanTransitHe(destStop ? destStop.label : (destGps ? destGps.label : destRaw));

  const dateHint = String(args.date || '').trim();
  const depIso = parseIsraelTimeInput(args.departure_time, dateHint);
  const arrIso = parseIsraelTimeInput(args.arrival_time, dateHint);
  const bufferMin = Math.max(0, Math.min(90, Math.round(Number(args.safety_buffer_minutes) || 0)));

  if (String(args.arrival_time || '').trim() && !/^now$/i.test(String(args.arrival_time).trim()) && !arrIso && !depIso) {
    return { error: 'שעת ההגעה או התאריך שצוינו כבר עברו או לא זוהו. נסה לציין שעה עתידית, למשל 10:00 או מחר ב-08:30.' };
  }

  let notePrefix = '';
  if (originStop || destStop) {
    const oPart = originStop ? `מתחנה ${originStop.code} (${originStop.name})` : `מ-${originClean}`;
    const dPart = destStop ? `אל תחנה ${destStop.code} (${destStop.name})` : `אל ${destClean}`;
    notePrefix = `${oPart} ${dPart}.`;
  }

  const resolvePlacesAndRetry = async (depArg, arrArg) => {
    let resp = await computeRoutesV2Call(activeOriginSpec, activeDestSpec, travelMode, depArg, arrArg, deadline);
    if ((!resp.routes || !resp.routes.length) && MAPS_KEY && (!(originStop || originGps) || !(destStop || destGps))) {
      const [oPlaces, dPlaces] = await Promise.all([
        (originStop || originGps) ? Promise.resolve([]) : queryGooglePlacesIL(originRaw, 1, deadline).catch(() => []),
        (destStop || destGps) ? Promise.resolve([]) : queryGooglePlacesIL(destRaw, 1, deadline).catch(() => [])
      ]);
      if (oPlaces.length || dPlaces.length) {
        activeOriginSpec = originStop ? originStop.spec : (originGps ? originGps.spec : (oPlaces[0] && oPlaces[0].placeId ? { placeId: oPlaces[0].placeId } : { address: originRaw }));
        activeDestSpec = destStop ? destStop.spec : (destGps ? destGps.spec : (dPlaces[0] && dPlaces[0].placeId ? { placeId: dPlaces[0].placeId } : { address: destRaw }));
        if (!originStop && oPlaces[0] && oPlaces[0].name) originClean = oPlaces[0].name;
        if (!destStop && dPlaces[0] && dPlaces[0].name) destClean = dPlaces[0].name;
        resp = await computeRoutesV2Call(activeOriginSpec, activeDestSpec, travelMode, depArg, arrArg, deadline);
      }
    }
    return resp;
  };

  let polished = [];
  let liveSiri = null;
  let arriveByOpts = null;
  let tooLateFlag = false;

  if (arrIso && !depIso) {
    // ---- מצב מתכנן יציאה חכם ("הגעה עד שעה X" — מתי הכי מאוחר לצאת) ----
    const targetArrMs = new Date(arrIso).getTime();
    const effectiveArrMs = targetArrMs - bufferMin * 60000;
    const effectiveArrIso = new Date(effectiveArrMs).toISOString();
    const targetArrText = fmtTimeIL(targetArrMs);
    arriveByOpts = { targetArrMs, effectiveArrMs, targetArrText, bufferMin };

    if (travelMode === 'TRANSIT') {
      const useArriveTime = effectiveArrMs > Date.now() + 30000;
      const v2 = await resolvePlacesAndRetry(null, useArriveTime ? effectiveArrIso : null);
      if (v2.ok === false) {
        return { error: 'שירות המפות לא זמין כרגע (' + v2.status + '). לא ניתן לדעת מתי הכי מאוחר לצאת.' };
      }

      const allRawBuilt = useArriveTime
        ? (v2.routes || []).map(rt => buildPolishedRouteV2(rt, originClean, destClean, { mode: 'TRANSIT' }))
        : [];

      const onTimeFuture = allRawBuilt
        .filter(r => r.finalArrivalMs && r.finalArrivalMs <= effectiveArrMs + 60000 && r.startLeaveMs >= Date.now() - 60000)
        .sort((a, b) => (b.startLeaveMs - a.startLeaveMs) || (a.totalSec - b.totalSec));
      const best = onTimeFuture[0];

      if (best && deadline - Date.now() > 7000) {
        const distinctEarlierCount = onTimeFuture.filter(r => r.startLeaveMs <= best.startLeaveMs - 5 * 60000).length;
        const probes = [];
        if (effectiveArrMs - best.finalArrivalMs >= 8 * 60000) {
          const probeDepMs = Math.max(Date.now() + 60000, best.startLeaveMs + 4 * 60000);
          if (probeDepMs < effectiveArrMs - 60000) {
            probes.push(computeRoutesV2Call(activeOriginSpec, activeDestSpec, 'TRANSIT', new Date(probeDepMs).toISOString(), null, deadline).catch(() => null));
          }
        }
        if (distinctEarlierCount < 1) {
          const backupArrMs = Math.max(Date.now() + 120000, best.finalArrivalMs - 10 * 60000);
          probes.push(computeRoutesV2Call(activeOriginSpec, activeDestSpec, 'TRANSIT', null, new Date(backupArrMs).toISOString(), deadline).catch(() => null));
        }
        if (probes.length) {
          const probeResults = await Promise.all(probes);
          for (const pr of probeResults) {
            if (pr && Array.isArray(pr.routes)) {
              for (const rt of pr.routes) {
                allRawBuilt.push(buildPolishedRouteV2(rt, originClean, destClean, { mode: 'TRANSIT' }));
              }
            }
          }
        }
      }

      polished = finalizeTopRoutes(allRawBuilt, originClean, destClean, {
        arriveByMs: targetArrMs, effectiveArriveByMs: effectiveArrMs, bufferMin, mode: 'TRANSIT'
      });

      if (!polished.length) {
        let nowTry = !useArriveTime ? v2 : await computeRoutesV2Call(activeOriginSpec, activeDestSpec, 'TRANSIT', null, null, deadline);
        let noNightBus = false;
        if ((!nowTry.routes || !nowTry.routes.length) && nowTry.ok !== false && deadline - Date.now() > 5000) {
          const morningTry = await computeRoutesV2Call(activeOriginSpec, activeDestSpec, 'TRANSIT', nextMorningIsraelIso(), null, deadline);
          if (morningTry.routes && morningTry.routes.length) { nowTry = morningTry; noNightBus = true; }
        }
        if (nowTry.routes && nowTry.routes.length) {
          const nowBuilt = nowTry.routes.map(rt => buildPolishedRouteV2(rt, originClean, destClean, { mode: 'TRANSIT' }));
          polished = finalizeTopRoutes(nowBuilt, originClean, destClean, { mode: 'TRANSIT' });
          if (polished.length) {
            tooLateFlag = true;
            const lateMins = Math.max(1, Math.round((polished[0].finalArrivalMs - targetArrMs) / 60000));
            const reasonPrefix = noNightBus
              ? `כעת אין אוטובוסים פעילים ולא ניתן להגיע עד ${targetArrText}. האפשרות הראשונה בבוקר תגיע ב-${polished[0].arrival}: `
              : `כבר מאוחר מדי להגיע עד ${targetArrText}${bufferMin ? ' עם מרווח הביטחון המבוקש' : ''} — היציאה הכי מהירה מעכשיו תגיע ב-${polished[0].arrival} (איחור של כ-${lateMins} דקות). `;
            notePrefix = `${notePrefix ? notePrefix + ' ' : ''}${reasonPrefix}`;
            arriveByOpts = null;
          }
        }
      }
    } else {
      // DRIVE / WALK / BICYCLE: חישוב אחורנית + איטרציית עומסי תנועה בנהיגה
      const depGuess1 = travelMode === 'DRIVE'
        ? Math.max(Date.now() + 120000, effectiveArrMs - 45 * 60000)
        : 0;
      let v2 = await resolvePlacesAndRetry(depGuess1 ? new Date(depGuess1).toISOString() : null, null);
      if (v2.ok === false) {
        return { error: 'שירות המפות לא זמין כרגע (' + v2.status + '). לא ניתן לדעת מתי הכי מאוחר לצאת.' };
      }
      if (!v2.routes || !v2.routes.length) {
        return { status: 'no_routes_found', details: v2.errorMsg || 'לא נמצאו מסלולים זמינים בין נקודות אלו.' };
      }

      const dur1 = parseSeconds((v2.routes[0] && v2.routes[0].duration) || (v2.routes[0] && v2.routes[0].legs && v2.routes[0].legs[0] && v2.routes[0].legs[0].duration));
      const depGuess2 = effectiveArrMs - dur1 * 1000;
      if (travelMode === 'DRIVE' && depGuess2 > Date.now() + 120000 && Math.abs(depGuess2 - depGuess1) > 10 * 60000 && deadline - Date.now() > 6000) {
        const v2_2 = await computeRoutesV2Call(activeOriginSpec, activeDestSpec, 'DRIVE', new Date(depGuess2).toISOString(), null, deadline).catch(() => null);
        if (v2_2 && v2_2.ok && v2_2.routes && v2_2.routes.length) v2 = v2_2;
      }

      const rawModeBuilt = (v2.routes || []).map(rt => {
        const rtSec = parseSeconds(rt.duration || (rt.legs && rt.legs[0] && rt.legs[0].duration));
        return buildPolishedRouteV2(rt, originClean, destClean, {
          mode: travelMode,
          fixedDepartureMs: effectiveArrMs - rtSec * 1000
        });
      });

      polished = finalizeTopRoutes(rawModeBuilt, originClean, destClean, {
        arriveByMs: targetArrMs, effectiveArriveByMs: effectiveArrMs, bufferMin, mode: travelMode
      });

      if (!polished.length) {
        const nowResp = (travelMode === 'DRIVE' && depGuess1 > Date.now() + 180000 && deadline - Date.now() > 5000)
          ? await computeRoutesV2Call(activeOriginSpec, activeDestSpec, travelMode, null, null, deadline).catch(() => v2)
          : v2;
        const nowRoutes = (nowResp && nowResp.routes && nowResp.routes.length) ? nowResp.routes : v2.routes;
        const nowBuilt = nowRoutes.map(rt => buildPolishedRouteV2(rt, originClean, destClean, {
          mode: travelMode,
          fixedDepartureMs: Date.now()
        }));
        polished = finalizeTopRoutes(nowBuilt, originClean, destClean, { mode: travelMode });
        if (polished.length) {
          tooLateFlag = true;
          const lateMins = Math.max(1, Math.round((polished[0].finalArrivalMs - targetArrMs) / 60000));
          notePrefix = `${notePrefix ? notePrefix + ' ' : ''}כבר מאוחר מדי להגיע עד ${targetArrText}${bufferMin ? ' עם מרווח הביטחון המבוקש' : ''} — היציאה הכי מהירה מעכשיו תגיע ב-${polished[0].arrival} (איחור של כ-${lateMins} דקות). `;
          arriveByOpts = null;
        }
      }
    }
  } else {
    // ---- מצב רגיל (יציאה עכשיו או בשעה מבוקשת) ----
    const liveSiriPromise = (originStop && travelMode === 'TRANSIT' && !depIso && !arrIso)
      ? fetchLiveStopArrivals(originStop.code, 4800).catch(() => null)
      : Promise.resolve(null);

    let [v2, fetchedSiri] = await Promise.all([
      resolvePlacesAndRetry(depIso, arrIso),
      liveSiriPromise
    ]);
    liveSiri = fetchedSiri;

    if (v2.ok && (!v2.routes || !v2.routes.length) && travelMode === 'TRANSIT' && !depIso && !arrIso) {
      const morningTry = await computeRoutesV2Call(activeOriginSpec, activeDestSpec, 'TRANSIT', nextMorningIsraelIso(), null, deadline);
      if (morningTry.routes && morningTry.routes.length) {
        v2 = morningTry;
        notePrefix = `${notePrefix ? notePrefix + ' ' : ''}כעת אין אוטובוסים פעילים, בבוקר הקרוב:`;
      }
    }

    if (v2.ok === false) {
      return { error: 'שירות המפות לא זמין כרגע (' + v2.status + '). לא ניתן לדעת אם יש מסלולים.' };
    }

    if (!v2.routes || !v2.routes.length) {
      return { status: 'no_routes_found', details: v2.errorMsg || 'לא נמצאו מסלולים זמינים בין נקודות אלו.' };
    }

    const baseDepMs = depIso ? new Date(depIso).getTime() : Date.now();
    const built = v2.routes.map(rt => buildPolishedRouteV2(rt, originClean, destClean, {
      mode: travelMode,
      fixedDepartureMs: baseDepMs
    }));
    polished = finalizeTopRoutes(built, originClean, destClean, { mode: travelMode });
  }

  if (!polished || !polished.length) {
    return { status: 'no_routes_found', details: 'לא נמצאו מסלולים זמינים בין נקודות אלו.' };
  }

  const liveNote = liveSiri && liveSiri.summaryHe ? liveSiri.summaryHe : '';
  const overviewSpeech = buildInitialTransitSpeech(polished, originClean, destClean, notePrefix, liveNote, arriveByOpts);

  if (s) {
    s.routeCallCount = (s.routeCallCount || 0) + 1;
    if (s.routeCallCount > 1) s.isMultiToolComparison = true;
    s.multiRouteResults = s.multiRouteResults || [];
    s.multiRouteResults.push({
      origin: originClean,
      destination: destClean,
      mode: travelMode,
      fastest_duration_sec: polished[0].durSec || 0,
      fastest_summary: polished[0].fullText
    });
    s.routeObjects = polished;
    s.routeAlternatives = polished.map(x => x.fullText);
    s.routeOverviewSpeech = overviewSpeech;
    s.routeEmailBody = buildTransitEmailBody(polished, originClean, destClean, liveNote, arriveByOpts);
    s.routeQueryMeta = {
      origin: originStop ? originStop.code : originRaw,
      destination: destStop ? destStop.code : destRaw,
      mode: args.mode || 'transit',
      baseDepMs: polished[0].firstDepMs || Date.now(),
      arrivalTargetMs: arriveByOpts ? arriveByOpts.targetArrMs : 0,
      bufferMin: arriveByOpts ? bufferMin : 0
    };
    s.routeAudioCache = {};
    s.selectedRouteIdx = 0;
    s.awaitingRouteChoice = !s.isMultiToolComparison;
    s.workingMemory = s.workingMemory || {};
    s.workingMemory.lastRoutes = polished;
  }

  return {
    status: 'ok',
    origin: originClean,
    destination: destClean,
    mode: travelMode,
    arrive_by_target: arriveByOpts ? arriveByOpts.targetArrText : null,
    latest_departure: polished[0] ? (polished[0].startLeaveText || polished[0].departure) : null,
    safety_buffer_minutes: bufferMin,
    too_late: !!tooLateFlag,
    fastest_duration_sec: polished[0].durSec || 0,
    fastest_summary: polished[0].fullText,
    origin_stop: originStop || null,
    destination_stop: destStop || null,
    live_arrivals: liveSiri ? liveSiri.arrivals : [],
    recommended_spoken_response: overviewSpeech,
    instruction_to_model: (s && s.isMultiToolComparison)
      ? 'זוהי השוואת מסלולים או שאלה משולבת: שלב והשווה בצורה ברורה את כל התוצאות (זמנים, קווים, מזג אוויר וכו\') בלי לוותר על אף חלק.'
      : 'אם זו שאלת מסלול יחידה, הקרא את recommended_spoken_response ישירות בלי הקדמות. אם השאלה כוללת גם השוואה או מזג אוויר, שלב את כל התוצאות יחד!'
  };
}

// ============================================================================
// כלי 3: חיפוש רשת מקבילי מדורג ב-Groq + חילוץ URL-ים אמיתיים + גוגל (סעיפים 3, 5)
// ============================================================================
const PARALLEL_SEARCH_DECL = {
  name: 'web_search_parallel',
  description: 'Execute 2 to 8 parallel web searches with staggered dispatch (zero rate-limit errors) and return both accurate findings AND real https:// source URLs that can be passed to fetch_webpage.',
  parameters: {
    type: 'OBJECT',
    properties: {
      action_announcement: { type: 'STRING', description: 'Specific Hebrew announcement describing what you are searching for, e.g. "מחפש ברשת מידע עדכני על..."' },
      queries: { type: 'ARRAY', items: { type: 'STRING' }, description: '2 to 8 targeted search queries' }
    },
    required: ['action_announcement', 'queries']
  }
};

function extractUrlsFromGroqMessage(msg) {
  const rawBlob = JSON.stringify(msg.executed_tools || '') + ' ' + String(msg.content || '');
  const matches = rawBlob.match(/https?:\/\/[^\s"'<>\\)\]]+/gi) || [];
  const urls = [];
  const seen = new Set();
  for (const m of matches) {
    const clean = m.replace(/[.,;:]+$/, '');
    if (!seen.has(clean) && !/exa\.ai\/search|googleapis\.com/i.test(clean)) {
      seen.add(clean);
      urls.push(clean);
    }
  }
  return urls.slice(0, 8);
}

async function singleGroqStaggeredQuery(query, idx, deadline) {
  // סעיף 3: דירוג שליחה בהפרש של כ-40 אלפיות שנייה + רוטציה על כל מפתחות הגיבוי של Groq
  if (idx > 0) await sleep(idx * GROQ_STAGGER_MS);
  if (!GROQ_KEYS.length) return { query, error: 'GROQ_API_KEYS missing' };

  const maxAttempts = Math.max(3, GROQ_KEYS.length + 1);
  let lastErr = 'rate_limited_after_retries';
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const key = pickKeyFromPool(GROQ_KEYS, 'groq');
    const model = GROQ_SEARCH_MODELS[(idx + attempt) % GROQ_SEARCH_MODELS.length];
    try {
      const r = await http(GROQ_BASE, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + key, 'User-Agent': CRAWLER_UA },
        body: JSON.stringify({
          model,
          messages: [
            { role: 'system', content: 'Search the web thoroughly. Return accurate, current factual details in 80-130 words AND include the exact https:// source URLs you relied on.' },
            { role: 'user', content: query }
          ],
          tools: [{ type: 'browser_search' }],
          tool_choice: 'required',
          reasoning_effort: 'low',
          max_completion_tokens: 550,
          stream: false
        })
      }, 20000, deadline);

      if (r.status === 429 || r.status === 401 || r.status === 402 || r.status === 403 || r.status >= 500) {
        markKeyCooldown(key, r.status);
        lastErr = 'HTTP ' + r.status;
        if (r.status === 429 && GROQ_KEYS.length <= 1) {
          const resetHdr = r.headers.get('x-ratelimit-reset-tokens') || '';
          const secMatch = /(\d+(?:\.\d+)?)s/.exec(resetHdr);
          const waitMs = secMatch ? Math.min(4500, Math.ceil(Number(secMatch[1]) * 1000) + 150) : (1200 * (attempt + 1));
          await sleep(waitMs);
        }
        continue;
      }
      if (!r.ok) return { query, error: 'HTTP ' + r.status };

      const j = await r.json();
      const msg = ((j.choices || [])[0] || {}).message || {};
      const urls = extractUrlsFromGroqMessage(msg);
      const text = String(msg.content || '').replace(/【[^】]*】/g, '').replace(/\s+/g, ' ').trim();
      return { query, model_used: model, result: text || 'אין תוצאות', urls };
    } catch (e) {
      if (isBudget(e)) throw e;
      lastErr = e.message;
      if (attempt === maxAttempts - 1) return { query, error: lastErr };
      await sleep(350);
    }
  }
  return { query, error: lastErr };
}

async function tryGoogleCustomWebSearch(query, deadline) {
  if (!SEARCH_KEY || !SEARCH_CX) return [];
  try {
    const u = new URL('https://www.googleapis.com/customsearch/v1');
    u.searchParams.set('key', SEARCH_KEY);
    u.searchParams.set('cx', SEARCH_CX);
    u.searchParams.set('q', query);
    u.searchParams.set('num', '5');
    const r = await http(u.toString(), { headers: { 'User-Agent': CRAWLER_UA } }, 8000, deadline);
    if (!r.ok) return [];
    const j = await r.json();
    return (j.items || []).map(it => ({ title: it.title, url: it.link, snippet: it.snippet }));
  } catch (e) { return []; }
}

async function runParallelGroqSearch(queries, s, deadline) {
  const list = (Array.isArray(queries) ? queries : []).map(q => String(q).trim()).filter(Boolean).slice(0, 8);
  if (!list.length) return { error: 'No queries provided' };

  const [groqResults, googleItems] = await Promise.all([
    Promise.all(list.map((q, idx) => singleGroqStaggeredQuery(q, idx, deadline))),
    tryGoogleCustomWebSearch(list[0], deadline)
  ]);

  const allUrls = uniqueList([
    ...groqResults.flatMap(r => r.urls || []),
    ...googleItems.map(g => g.url)
  ]).slice(0, 12);

  if (s) {
    s.workingMemory = s.workingMemory || {};
    s.workingMemory.lastSearch = JSON.stringify({ findings: groqResults.map(r => ({ q: r.query, res: r.result })), urls: allUrls }).slice(0, 2000);
  }
  return {
    executed_count: groqResults.length,
    findings: groqResults,
    google_top_links: googleItems,
    discovered_urls_for_fetch_webpage: allUrls
  };
}

// ============================================================================
// כלי 4: שאיבת אתרים — כתובת אחת עד ארבע, ורק הקטעים הרלוונטיים לשאלה
// ============================================================================
const FETCH_WEBPAGE_DECL = {
  name: 'fetch_webpage',
  description: 'Read 1-4 webpages and return clean readable main-article passages relevant to the question.',
  parameters: {
    type: 'OBJECT',
    properties: {
      action_announcement: { type: 'STRING' },
      url: { type: 'STRING' },
      urls: { type: 'ARRAY', items: { type: 'STRING' } },
      focus: { type: 'STRING', description: 'Hebrew keywords to focus on' }
    },
    required: ['action_announcement']
  }
};

function extractReadableWebText(rawHtml) {
  let html = String(rawHtml || '')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(script|style|noscript|svg|canvas|template|iframe|object|embed|nav|header|footer|aside|form|button|select|menu)\b[^>]*>[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<(?:script|iframe|embed|object|link|meta|input|button)\b[^>]*\/?>/gi, ' ');

  const pickMain = tag => {
    const m = new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)<\\/${tag}>`, 'i').exec(html);
    if (!m) return '';
    const txt = decodeHtmlEntities(m[1].replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
    return txt.length >= 300 ? m[1] : '';
  };
  const bodyM = /<body\b[^>]*>([\s\S]*?)<\/body>/i.exec(html);
  const region = pickMain('article') || pickMain('main') || (bodyM ? bodyM[1] : html);

  const structured = decodeHtmlEntities(
    region
      .replace(/<\/(?:p|h[1-6]|li|tr|div|blockquote|section|article)>/gi, '\n')
      .replace(/<(?:br|hr)\b[^>]*\/?>/gi, '\n')
      .replace(/<[^>]+>/g, ' ')
  );

  const seen = new Set();
  const cleanLines = [];
  const boilerRe = /^(?:דלג לתוכן|תפריט ראשי|חיפוש באתר|התחברות|הרשמה|שתף ב|קבל עוגיות|מדיניות פרטיות|תנאי שימוש|כל הזכויות שמורות|קרא עוד|לעמוד הבית|accept cookies|privacy policy|skip to content|sign in|subscribe|newsletter|cookie)/i;

  for (const rawLine of structured.split(/\r?\n/)) {
    const line = rawLine.replace(/[|•▪►»]+/g, ' | ').replace(/\s+/g, ' ').trim();
    if (line.length < 3) continue;
    const pipeCount = (line.match(/\|/g) || []).length;
    if (pipeCount >= 2 && line.length < 160) continue;
    if (boilerRe.test(line)) continue;
    const cleaned = line.replace(/\s*\|\s*/g, ', ').replace(/^[,.\s-]+|[,.\s]+$/g, '').trim();
    if (cleaned.length < 3) continue;
    const key = cleaned.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    cleanLines.push(cleaned);
  }
  return cleanLines.map(l => (/[.!?]$/.test(l) ? l : l + '.')).join(' ').replace(/\s+/g, ' ').trim();
}

// בוחר את המשפטים שמזכירים את מילות המפתח, בסדר המקורי, עד המגבלה
function relevantPassages(text, focus, maxChars = 3200) {
  const clean = String(text || '');
  if (clean.length <= maxChars) return clean;
  const words = uniqueList(String(focus || '').split(/[^\p{L}\p{N}]+/u).filter(w => w.length >= 3));
  if (!words.length) return clean.slice(0, maxChars);
  const sentences = clean.split(/(?<=[.!?])\s+/);
  const scored = sentences.map((s, i) => ({ s, i, n: words.filter(w => s.includes(w)).length + (i < 4 ? 0.5 : 0) }));
  const picked = [];
  let total = 0;
  for (const x of scored.filter(x => x.n > 0).sort((a, b) => b.n - a.n || a.i - b.i)) {
    if (total + x.s.length > maxChars) continue;
    picked.push(x);
    total += x.s.length + 1;
  }
  return picked.length ? picked.sort((a, b) => a.i - b.i).map(x => x.s).join(' ') : clean.slice(0, maxChars);
}

async function scrapeOneUrl(u, deadline, focus) {
  const target = String(u || '').trim();
  if (!/^https?:\/\//i.test(target)) return { url: target, error: 'Invalid URL' };
  try {
    const left = deadline - Date.now();
    if (left < 1000) { const e = new Error('turn budget exhausted'); e.budget = true; throw e; }
    const r = await safeFetch(target, {
      timeoutMs: Math.min(14000, left),
      headers: { 'Accept': 'text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.8' }
    });
    if (!r.ok) return { url: target, error: 'HTTP ' + r.status };
    const raw = await readTextLimited(r, 3 * 1024 * 1024);
    const titleMatch = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(raw);
    const title = titleMatch ? stripHtml(titleMatch[1]).slice(0, 180) : '';
    const subLinks = uniqueList((raw.match(/href=["'](https?:\/\/[^"'#\s]+)["']/gi) || []).map(x => x.slice(6, -1))).slice(0, 5);
    const readable = extractReadableWebText(raw) || stripHtml(raw);
    const content = relevantPassages(readable, focus, 3200);
    return { url: target, title, content: content || 'לא נמצא טקסט קריא', sample_links: subLinks };
  } catch (e) {
    if (isBudget(e)) throw e;
    return { url: target, error: e.message };
  }
}

async function runFetchWebpage(args, s, deadline) {
  const targets = uniqueList([args.url, ...(Array.isArray(args.urls) ? args.urls : [])]).slice(0, 4);
  if (!targets.length) return { error: 'No URL provided' };
  const focus = args.focus || (s && s.userText) || '';
  const pages = await Promise.all(targets.map(u => scrapeOneUrl(u, deadline, focus)));
  if (pages.every(p => p.error)) return { error: 'לא ניתן היה לקרוא אף אחד מהעמודים', pages };
  return {
    scraped_count: pages.filter(p => !p.error).length,
    pages,
    reading_guidance: 'סכם ונסח את המידע בעברית מדוברת, בהירה ומסודרת לשיחת טלפון. לעולם אל תקריא תפריטים, כותרות שבורות, טבלאות גולמיות או טקסט לא מסודר מהאתר.'
  };
}

// ============================================================================
// כלי 5: חשיבה עמוקה ב-Groq GPT-OSS 120B באנגלית, והמרה לעברית ב-Flash Lite
// ============================================================================
const DEEP_REASONING_DECL = {
  name: 'deep_reasoning_expert',
  description: 'Heavy reasoning model (GPT-OSS-120B) for software engineering, multi-file code, deep analysis, math/logic, or long structured documents. The result is saved as an artifact and returned translated to Hebrew.',
  parameters: {
    type: 'OBJECT',
    properties: {
      action_announcement: { type: 'STRING', description: 'Specific Hebrew announcement, e.g. "מפעיל מודל חשיבה עמוקה לבניית התוכנה"' },
      task_prompt: { type: 'STRING', description: 'MUST be written in ENGLISH: the complete task specification, constraints and desired output' },
      title: { type: 'STRING', description: 'Short Hebrew title for the result' }
    },
    required: ['action_announcement', 'task_prompt']
  }
};

const REASONING_SYSTEM = [
  'You are a senior software architect and analyst. Always answer in English.',
  'Be complete and concrete, with no placeholders.',
  'Never invent facts, numbers, APIs or sources. State clearly anything you are unsure about or cannot verify.',
  'Put every code or data file as a line "### FILE: relative/path" followed by one fenced code block.'
].join(' ');

// הערכה גסה: עברית בערך תו וחצי לטוקן, אנגלית בערך שלושה וחצי תווים לטוקן
const estimateTokens = text => {
  const he = (String(text).match(/[֐-׿]/g) || []).length;
  return Math.ceil(he / 1.5 + (String(text).length - he) / 3.5);
};

function buildProductionContext(s, maxChars = 2500) {
  const turns = (s.h || []).slice(-8).map(m => `${m.role === 'user' ? 'Caller' : 'Assistant'}: ${clip((m.parts || []).map(p => p.text || '').join(' '), 600)}`);
  const wm = (s.workingMemory && s.workingMemory.lastSearch) ? 'Recent search findings: ' + clip(s.workingMemory.lastSearch, 900) : '';
  const current = s.userText ? 'Current request: ' + clip(s.userText, 900) : '';
  const history = turns.join('\n');
  return [current, wm, history.slice(Math.max(0, history.length - maxChars))].filter(Boolean).join('\n').slice(0, maxChars + 900);
}

function parseArtifactFiles(text) {
  const files = [];
  const prose = String(text || '').replace(/^#{2,4}\s*FILE:\s*`?([^\n`]+?)`?\s*\n+```[^\n]*\n([\s\S]*?)\n?```/gm, (_, p, body) => {
    const clean = p.trim().replace(/^[\/\\]+/, '').replace(/\.\.[\/\\]/g, '');
    files.push({ path: clean, content: body });
    return `\n(קובץ מצורף: ${clean})\n`;
  });
  return { prose, files };
}

// תרגום ההסברים לעברית; בלוקי קוד נשמרים כמות שהם ואינם נשלחים לתרגום
async function translateToHebrew(text, deadline) {
  const blocks = [];
  const masked = String(text || '').replace(/```[\s\S]*?```/g, m => `[[CODE_${blocks.push(m) - 1}]]`);
  if (!/[a-z]{3}/i.test(masked)) return { text, translated: true };
  try {
    const r = await textGen({
      systemInstruction: { parts: [{ text: 'Translate the user text from English into natural, precise Hebrew. Keep placeholders like [[CODE_0]], file names, identifiers, numbers and markdown structure unchanged. Do not add, remove or soften facts and uncertainties. Output only the translation.' }] },
      contents: [{ role: 'user', parts: [{ text: masked.slice(0, 24000) }] }]
    }, deadline, 'minimal');
    const out = responseText(r);
    if (!out) throw new Error('empty translation');
    return { text: out.replace(/\[\[CODE_(\d+)\]\]/g, (m, i) => blocks[Number(i)] || m), translated: true };
  } catch (e) {
    return { text, translated: false };
  }
}

function saveArtifact(s, art) {
  s.artifacts = s.artifacts || {};
  s.artifactSeq = (s.artifactSeq || 0) + 1;
  const id = 'art_' + Object.keys(s.artifacts).length + '_' + crypto.randomBytes(2).toString('hex');
  s.artifacts[id] = { id, ...art };
  return id;
}

async function runDeepReasoningExpert(args, s, deadline) {
  if (!GROQ_KEYS.length) return { error: 'מודל החשיבה העמוקה לא מוגדר (חסר GROQ_API_KEYS)' };
  const task = String(args.task_prompt || '').slice(0, 9000);
  const context = buildProductionContext(s);
  const userMsg = task + (context ? '\n\n--- Conversation context (may be in Hebrew, for reference) ---\n' + context : '');
  const promptTokens = estimateTokens(REASONING_SYSTEM + userMsg);

  const plans = [
    { model: GROQ_REASONING_MODELS[0], effort: 'high', cap: 5000 },
    { model: GROQ_REASONING_MODELS[0], effort: 'medium', cap: 3200 },
    { model: GROQ_REASONING_MODELS[1], effort: 'medium', cap: 3200 }
  ];
  let lastErr = 'לא ידוע';
  for (const plan of plans) {
    for (let k = 0; k < Math.max(1, GROQ_KEYS.length); k++) {
      const key = pickKeyFromPool(GROQ_KEYS, 'groq');
      try {
        const r = await http(GROQ_BASE, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + key, 'User-Agent': CRAWLER_UA },
          body: JSON.stringify({
            model: plan.model,
            messages: [
              { role: 'system', content: REASONING_SYSTEM },
              { role: 'user', content: userMsg }
            ],
            // מכסת הדקה החינמית של Groq קטנה, ולכן אורך הפלט מותאם לאורך הקלט
            max_completion_tokens: Math.max(1500, Math.min(plan.cap, 7600 - promptTokens)),
            reasoning_effort: plan.effort,
            include_reasoning: false
          })
        }, 60000, deadline);
        if (!r.ok) {
          lastErr = `${plan.model} HTTP ${r.status}`;
          if (r.status === 429 || r.status === 401 || r.status === 402 || r.status === 403 || r.status >= 500) {
            markKeyCooldown(key, r.status);
            continue;
          }
          break;
        }
        const j = await r.json();
        const choice = (j.choices || [])[0] || {};
        const raw = String((choice.message || {}).content || '').replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
        if (!raw) { lastErr = plan.model + ' returned empty content'; break; }
        const { prose, files } = parseArtifactFiles(raw);
        const he = await translateToHebrew(prose, deadline);
        const title = clip(args.title || s.userText || 'תוצר חשיבה עמוקה', 70);
        const truncated = choice.finish_reason === 'length';
        const artifactId = saveArtifact(s, { title, text: he.text, files });
        const sfIds = [];
        for (const f of files) {
          const rec = registerSessionFile(s, {
            filename: f.path,
            kind: 'code',
            textContent: String(f.content || ''),
            title: f.path,
            description: `קובץ מפרויקט "${title}"`
          });
          if (rec) sfIds.push(rec.id);
        }
        if (he.text && he.text.length > 120) {
          const docRec = registerSessionFile(s, {
            filename: `${safeFileName(title)}.md`,
            kind: 'document',
            textContent: he.text,
            title,
            description: `סיכום חשיבה עמוקה (${artifactId})`
          });
          if (docRec) sfIds.push(docRec.id);
        }
        return {
          status: 'ok',
          reasoning_model_used: plan.model,
          artifact_id: artifactId,
          session_file_ids: sfIds,
          result_preview: he.text.slice(0, 3500),
          full_length_chars: he.text.length,
          files: files.map(f => f.path),
          translated_to_hebrew: he.translated,
          truncated_by_length_limit: truncated,
          instruction_to_model: `ענה בעברית. הקבצים נשמרו בשיחה (${sfIds.join(', ')}). לשליחה למייל השתמש ב-content_ref="${artifactId}"${files.length ? ` או project_artifact="${artifactId}"` : ''} או ב-manage_session_files.${truncated ? ' ציין שהתוצר נקטע בגלל מגבלת אורך.' : ''}`
        };
      } catch (e) {
        if (isBudget(e)) throw e;
        lastErr = e.message;
        break;
      }
    }
  }
  return { error: 'מודל החשיבה העמוקה לא זמין כרגע (' + lastErr + ')' };
}

// ============================================================================
// כלים 6–7: שליחת מייל HTML RTL + יצירת קובצי Word, קוד, HTML ופרויקטים ב-ZIP
// ============================================================================
const SEND_EMAIL_DECL = {
  name: 'send_email',
  description: 'Send a styled RTL Hebrew HTML email (supports headings, tables, lists, bold, quotes, code blocks) to the default caller email or to an explicitly requested address (always confirmed by voice).',
  parameters: {
    type: 'OBJECT',
    properties: {
      action_announcement: { type: 'STRING', description: 'Specific Hebrew announcement' },
      subject: { type: 'STRING', description: 'Hebrew subject line' },
      content: { type: 'STRING', description: 'Hebrew content (markdown headings, tables, **bold**, lists, quotes, code blocks)' },
      content_ref: { type: 'STRING', description: 'Optional artifact_id whose full text is appended by the server' },
      recipient_email: { type: 'STRING', description: 'ONLY if the caller explicitly asked for a specific address' }
    },
    required: ['action_announcement', 'subject']
  }
};

function artifactById(s, ref) {
  return (ref && s && s.artifacts && s.artifacts[String(ref).trim()]) || null;
}

async function runSendEmail(args, s, deadline) {
  const art = artifactById(s, args.content_ref);
  if (args.content_ref && !art) return { error: 'התוצר המבוקש לא נמצא, ולכן דבר לא נשלח' };
  const subject = String(args.subject || 'סיכום מקו AI').slice(0, 180);
  const rawContent = String(args.content || '').trim();
  if (!art && /<html[\s>]|<!doctype\s+html>/i.test(rawContent)) {
    const fn = `${safeFileName(subject).slice(0, 50) || 'document'}.html`;
    const buf = Buffer.from(rawContent, 'utf8');
    registerSessionFile(s, { filename: fn, kind: 'html', mimeType: 'text/html', buffer: buf, title: subject });
    return await dispatchOrRequireEmailConfirmation(s, args.recipient_email, {
      subject,
      body: `מצורף קובץ ה-HTML המבוקש (\`${fn}\`).`,
      files: [{ filename: fn, base64: buf.toString('base64'), mimeType: 'text/html' }]
    }, deadline);
  }
  const fileText = art ? (art.files || []).map(f => `### ${f.path}\n\`\`\`\n${f.content}\n\`\`\``).join('\n\n') : '';
  const body = [args.content, art && art.text, fileText].filter(Boolean).join('\n\n');
  if (!body.trim()) return { error: 'אין תוכן לשליחה' };
  return await dispatchOrRequireEmailConfirmation(s, args.recipient_email, {
    subject,
    body: body.slice(0, 60000),
    files: []
  }, deadline);
}

const CREATE_FILES_EMAIL_DECL = {
  name: 'create_and_email_files',
  description: 'Create & email Word (.docx RTL), HTML, separate files, multi-file projects, or session_file_ids. Supports bundle_as_zip or send_separately.',
  parameters: {
    type: 'OBJECT',
    properties: {
      action_announcement: { type: 'STRING' },
      subject: { type: 'STRING' },
      explanation_hebrew: { type: 'STRING' },
      word_documents: {
        type: 'ARRAY',
        items: {
          type: 'OBJECT',
          properties: {
            filename: { type: 'STRING' },
            title: { type: 'STRING' },
            content: { type: 'STRING' },
            content_ref: { type: 'STRING' }
          },
          required: ['filename']
        }
      },
      project_files: {
        type: 'ARRAY',
        items: {
          type: 'OBJECT',
          properties: { path: { type: 'STRING' }, content: { type: 'STRING' } },
          required: ['path', 'content']
        }
      },
      project_artifact: { type: 'STRING' },
      session_file_ids: { type: 'ARRAY', items: { type: 'STRING' } },
      bundle_as_zip: { type: 'BOOLEAN', description: 'Pack files (even 1) into a single .zip' },
      send_separately: { type: 'BOOLEAN' },
      zip_filename: { type: 'STRING' },
      recipient_email: { type: 'STRING' }
    },
    required: ['action_announcement', 'subject', 'explanation_hebrew']
  }
};

async function runCreateAndEmailFiles(args, s, deadline) {
  const rawEntries = []; // { name, buffer, mimeType }
  const createdSessionIds = [];

  for (const doc of (Array.isArray(args.word_documents) ? args.word_documents : [])) {
    if (!doc) continue;
    const art = artifactById(s, doc.content_ref);
    if (doc.content_ref && !art) return { error: 'התוצר המבוקש לא נמצא, ולכן דבר לא נשלח' };
    const content = art ? art.text : doc.content;
    if (!content) continue;
    let fn = String(doc.filename || 'מסמך.docx').trim();
    if (!/\.docx$/i.test(fn)) fn += '.docx';
    const docxBuf = createRtlDocxBuffer({ title: doc.title || (art && art.title) || args.subject, content });
    const sf = registerSessionFile(s, { filename: fn, kind: 'document', mimeType: guessMimeByExt(fn), buffer: docxBuf, title: doc.title || fn });
    if (sf) createdSessionIds.push(sf.id);
    rawEntries.push({ name: fn, buffer: docxBuf, mimeType: guessMimeByExt(fn) });
  }

  const projArt = artifactById(s, args.project_artifact);
  if (args.project_artifact && (!projArt || !(projArt.files || []).length)) {
    return { error: 'בתוצר המבוקש אין קבצים, ולכן דבר לא נשלח' };
  }
  const projFiles = [
    ...(projArt ? projArt.files : []),
    ...(Array.isArray(args.project_files) ? args.project_files : [])
  ].filter(f => f && f.path && f.content !== undefined);

  for (const pf of projFiles) {
    const cleanPath = String(pf.path).replace(/^\/+/, '');
    const buf = Buffer.from(String(pf.content), 'utf8');
    const isHtml = /\.html?$/i.test(cleanPath);
    const sf = registerSessionFile(s, {
      filename: cleanPath,
      kind: isHtml ? 'html' : 'code',
      mimeType: guessMimeByExt(cleanPath),
      buffer: buf,
      title: path.basename(cleanPath)
    });
    if (sf) createdSessionIds.push(sf.id);
    rawEntries.push({ name: cleanPath, buffer: buf, mimeType: guessMimeByExt(cleanPath) });
  }

  // צירוף קבצים קיימים מהשיחה לפי session_file_ids בלי לייצר מחדש!
  for (const fid of (Array.isArray(args.session_file_ids) ? args.session_file_ids : [])) {
    const rec = getSessionFile(s, fid);
    const buf = readSessionFileBuffer(rec);
    if (rec && buf) {
      rawEntries.push({ name: rec.filename, buffer: buf, mimeType: rec.mimeType });
    }
  }

  if (!rawEntries.length) return { error: 'לא נוצר או נבחר אף קובץ, ולכן דבר לא נשלח' };

  const hasSubdir = rawEntries.some(e => e.name.includes('/'));
  const shouldZip = Boolean(args.bundle_as_zip) || (!args.send_separately && (rawEntries.length > 4 || hasSubdir));

  let attachments = [];
  if (shouldZip) {
    const zipEntries = rawEntries.map(e => ({ name: e.name, data: e.buffer }));
    if (projFiles.length > 1 && !zipEntries.some(e => /readme/i.test(e.name))) {
      zipEntries.push({ name: 'README_HE.md', data: `# ${args.subject}\n\n${args.explanation_hebrew || ''}\n` });
    }
    let zName = String(args.zip_filename || `${safeFileName(args.subject)}.zip`).trim();
    if (!/\.zip$/i.test(zName)) zName += '.zip';
    const zipBuf = createZipBuffer(zipEntries);
    const sfZip = registerSessionFile(s, {
      filename: zName,
      kind: 'zip',
      mimeType: 'application/zip',
      buffer: zipBuf,
      title: zName,
      description: `ארכיון ZIP עם ${zipEntries.length} קבצים`
    });
    if (sfZip) createdSessionIds.push(sfZip.id);
    attachments = [{ filename: zName, base64: zipBuf.toString('base64'), mimeType: 'application/zip' }];
  } else {
    attachments = rawEntries.map(e => ({
      filename: path.basename(e.name),
      base64: e.buffer.toString('base64'),
      mimeType: e.mimeType
    }));
  }

  const res = await dispatchOrRequireEmailConfirmation(s, args.recipient_email, {
    subject: String(args.subject || 'קבצים ומסמכים מקו AI').slice(0, 180),
    body: String(args.explanation_hebrew || ''),
    files: attachments
  }, deadline);
  return { ...res, session_file_ids: createdSessionIds, zipped: shouldZip, files_count: rawEntries.length };
}

// ============================================================================
// כלים 8–10: יצירת תמונות (כולל תמונות נפרדות מרובות), חיפוש תמונות חופשי ויצירת אודיו
// ============================================================================
const GEN_IMAGE_DECL = {
  name: 'generate_image',
  description: 'Generate 1 to 4 AI images (either variations of one prompt OR multiple DIFFERENT separate images via prompts array), register them in sessionFiles, and email them separately or as ZIP.',
  parameters: {
    type: 'OBJECT',
    properties: {
      action_announcement: { type: 'STRING', description: 'Specific Hebrew announcement describing the image(s) being created' },
      prompt: { type: 'STRING', description: 'Detailed English image generation prompt (when generating 1 prompt)' },
      prompts: { type: 'ARRAY', items: { type: 'STRING' }, description: 'Optional array of 1-4 DIFFERENT image prompts to generate separate distinct images in one call' },
      aspect_ratio: { type: 'STRING', description: '"1:1", "16:9", "9:16", "4:3", or "3:4"' },
      count: { type: 'INTEGER', description: '1 to 4 (used when single prompt is provided)' },
      bundle_as_zip: { type: 'BOOLEAN', description: 'If true, pack generated images into a .zip archive before emailing' },
      recipient_email: { type: 'STRING', description: 'Optional custom recipient email if explicitly requested' }
    },
    required: ['action_announcement']
  }
};

async function translatePromptForFlux(prompt, deadline) {
  const p = String(prompt || '').trim().slice(0, 1200);
  if (!p || !/[א-ת]/.test(p)) return p;
  if (KEYS.length) {
    try {
      const r = await textGen({
        contents: [{ role: 'user', parts: [{ text: `Translate and enrich this Hebrew image description into a concise, vivid English Flux prompt (max 70 words, output English prompt only): ${p}` }] }]
      }, deadline, 'minimal');
      const en = responseText(r);
      if (en && !/[א-ת]/.test(en)) return en.slice(0, 1000);
    } catch (e) {}
  }
  return p;
}

async function generateOneCloudflareImage(prompt, aspectRatio, deadline) {
  if (!CF_ACCOUNTS.length) throw new Error('CF_WORKERS_ACCOUNTS missing');
  const finalPrompt = await translatePromptForFlux(prompt, deadline);
  const isFlux = /flux/i.test(CF_IMAGE_MODEL);
  const dims = {
    '1:1': { width: 1024, height: 1024 },
    '16:9': { width: 1024, height: 576 },
    '9:16': { width: 576, height: 1024 },
    '4:3': { width: 1024, height: 768 },
    '3:4': { width: 768, height: 1024 }
  }[aspectRatio] || { width: 1024, height: 1024 };

  const reqBody = isFlux
    ? { prompt: finalPrompt, steps: 4 }
    : { prompt: finalPrompt, width: dims.width, height: dims.height, num_steps: 20 };

  let lastErr = 'Cloudflare AI failed';
  for (let i = 0; i < CF_ACCOUNTS.length; i++) {
    const acc = pickKeyFromPool(CF_ACCOUNTS, 'cf');
    const url = `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(acc.accountId)}/ai/run/${CF_IMAGE_MODEL}`;
    try {
      const r = await http(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + acc.token, 'User-Agent': CRAWLER_UA },
        body: JSON.stringify(reqBody)
      }, 45000, deadline);

      if (!r.ok) {
        const errTxt = (await r.text().catch(() => '')).slice(0, 140);
        lastErr = `Cloudflare HTTP ${r.status}${errTxt ? ': ' + errTxt : ''}`;
        if (r.status === 429 || r.status === 401 || r.status === 403 || r.status >= 500) {
          markKeyCooldown(acc.token, r.status);
          continue;
        }
        throw new Error(lastErr);
      }

      const ct = String(r.headers.get('content-type') || '').toLowerCase();
      if (ct.includes('application/json')) {
        const j = await r.json();
        const b64 = j && j.result && (j.result.image || j.result.base64);
        if (!b64) throw new Error((j && j.errors && j.errors[0] && j.errors[0].message) || 'לא התקבלה תמונה מ-Cloudflare');
        return { base64: b64, mimeType: 'image/jpeg', ext: 'jpg' };
      }
      const buf = Buffer.from(await r.arrayBuffer());
      if (buf.length < 1000) throw new Error('קובץ תמונה ריק מ-Cloudflare');
      const isPng = ct.includes('png');
      return { base64: buf.toString('base64'), mimeType: isPng ? 'image/png' : 'image/jpeg', ext: isPng ? 'png' : 'jpg' };
    } catch (e) {
      if (isBudget(e)) throw e;
      lastErr = e.message;
    }
  }
  throw new Error(lastErr);
}

async function generateOneGeminiImage(prompt, aspectRatio, deadline) {
  const j = await gem(IMAGE_MODEL, {
    contents: [{ role: 'user', parts: [{ text: String(prompt).slice(0, 1200) }] }],
    generationConfig: { responseModalities: ['IMAGE'], imageConfig: { aspectRatio } }
  }, deadline, 'text', { ms: 45000, retries: 1 });
  const parts = (((j.candidates || [])[0] || {}).content || {}).parts || [];
  const img = parts.find(p => p.inlineData && p.inlineData.data);
  if (!img) throw new Error('לא התקבלה תמונה מהמודל');
  const mime = img.inlineData.mimeType || 'image/png';
  return { base64: img.inlineData.data, mimeType: mime, ext: mime.includes('jpeg') || mime.includes('jpg') ? 'jpg' : 'png' };
}

async function runGenerateImage(args, s, deadline) {
  if (!CF_ACCOUNTS.length && !KEYS.length) return { error: 'חסרים מפתחות יצירת תמונות (CF_WORKERS_ACCOUNTS או GEMINI_API_KEYS)' };
  const multiPrompts = Array.isArray(args.prompts) ? args.prompts.map(x => String(x || '').trim()).filter(Boolean).slice(0, 4) : [];
  const count = multiPrompts.length || Math.min(4, Math.max(1, parseInt(args.count, 10) || 1));
  const promptList = multiPrompts.length ? multiPrompts : Array.from({ length: count }, () => String(args.prompt || '').trim());
  if (!promptList.length || !promptList[0]) return { error: 'יש לציין תיאור לתמונה' };

  const validRatios = ['1:1', '16:9', '9:16', '4:3', '3:4'];
  const aspectRatio = validRatios.includes(args.aspect_ratio) ? args.aspect_ratio : '1:1';
  let files = [];

  if (CF_ACCOUNTS.length) {
    const settled = await Promise.allSettled(
      promptList.map(p => generateOneCloudflareImage(p, aspectRatio, deadline))
    );
    const okImgs = settled.filter(x => x.status === 'fulfilled').map(x => x.value);
    if (okImgs.length) {
      files = okImgs.map((img, idx) => ({ filename: `generated_image_${idx + 1}.${img.ext}`, base64: img.base64, mimeType: img.mimeType }));
    } else if (!KEYS.length) {
      throw new Error(settled[0] && settled[0].reason ? settled[0].reason.message : 'שגיאה ביצירת התמונה ב-Cloudflare');
    }
  }

  if (!files.length && KEYS.length) {
    if (/^imagen-/i.test(IMAGE_MODEL) && !multiPrompts.length) {
      const key = pickKeyFromPool(KEYS, 'text');
      const r = await http(GBASE + IMAGE_MODEL + ':predict', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
        body: JSON.stringify({ instances: [{ prompt: promptList[0].slice(0, 1000) }], parameters: { sampleCount: count, aspectRatio } })
      }, 45000, deadline);
      if (!r.ok) throw new Error('שגיאה ביצירת תמונה: ' + r.status);
      const j = await r.json();
      files = (j.predictions || []).map((p, idx) => ({ filename: `generated_image_${idx + 1}.png`, base64: p.bytesBase64Encoded, mimeType: p.mimeType || 'image/png' }));
    } else {
      const settled = await Promise.allSettled(promptList.map(p => generateOneGeminiImage(p, aspectRatio, deadline)));
      const okImgs = settled.filter(x => x.status === 'fulfilled').map(x => x.value);
      if (!okImgs.length) throw new Error(settled[0] && settled[0].reason ? settled[0].reason.message : 'שגיאה ביצירת התמונה');
      files = okImgs.map((img, idx) => ({ filename: `generated_image_${idx + 1}.${img.ext}`, base64: img.base64, mimeType: img.mimeType }));
    }
  }

  // רישום כל התמונות ב-sessionFiles כדי שיהיו זמינות להמשך השיחה בלי יצירה חוזרת
  const sfIds = [];
  for (let i = 0; i < files.length; i++) {
    const f = files[i];
    const sf = registerSessionFile(s, {
      filename: f.filename,
      kind: 'image',
      mimeType: f.mimeType,
      buffer: Buffer.from(f.base64, 'base64'),
      title: f.filename,
      description: `תמונת AI (${aspectRatio}): ${clip(promptList[i] || promptList[0], 60)}`
    });
    if (sf) sfIds.push(sf.id);
  }

  let mailFiles = files;
  if (args.bundle_as_zip) {
    const zipBuf = createZipBuffer(files.map(f => ({ name: f.filename, data: Buffer.from(f.base64, 'base64') })));
    registerSessionFile(s, { filename: 'generated_images.zip', kind: 'zip', mimeType: 'application/zip', buffer: zipBuf, title: 'generated_images.zip' });
    mailFiles = [{ filename: 'generated_images.zip', base64: zipBuf.toString('base64'), mimeType: 'application/zip' }];
  }

  const res = await dispatchOrRequireEmailConfirmation(s, args.recipient_email, {
    subject: `התמונות שיצרת מוכנות (${files.length} תמונות, יחס ${aspectRatio})`,
    body: `שלום,\nמצורפות **${files.length} תמונות** שנוצרו עבורך בבינה מלאכותית.\n- **תיאור:** ${promptList.join(' | ')}\n- **יחס תצוגה:** ${aspectRatio}`,
    files: mailFiles
  }, deadline);
  return { ...res, session_file_ids: sfIds, images_count: files.length };
}

const quickWebSearchText = async (q, deadline = Date.now() + 18000) => {
  try {
    const r = await singleGroqStaggeredQuery(q, 0, deadline);
    if (!r || r.error) return '';
    return `${r.result || ''}\n${(r.urls || []).join('\n')}`;
  } catch (e) {
    return '';
  }
};

const SEARCH_IMAGES_DECL = {
  name: 'search_and_email_images',
  description: 'Search web and Instagram for 1-40 real photos (exact requested count, original filenames; resolves Hebrew names to English IG @handle).',
  parameters: {
    type: 'OBJECT',
    properties: {
      action_announcement: { type: 'STRING' },
      query: { type: 'STRING', description: 'Subject in Hebrew or English' },
      query_english: { type: 'STRING', description: 'Short 1-4 English keywords' },
      instagram_handle: { type: 'STRING', description: 'Optional ASCII English username without @ (never Hebrew)' },
      source_url: { type: 'STRING', description: 'Optional direct IG/Telegram/web URL' },
      prefer_instagram: { type: 'BOOLEAN' },
      count: { type: 'INTEGER', description: 'Exact 1-40 (default 4)' },
      bundle_as_zip: { type: 'BOOLEAN' },
      recipient_email: { type: 'STRING' }
    },
    required: ['action_announcement', 'query']
  }
};

const MAX_IMG_BYTES = 20 * 1024 * 1024;
async function fetchImageUnder20MB(url, idx, deadline, fallbackUrl = '', meta = {}) {
  const candidates = [url, fallbackUrl].filter(u => u && /^https?:\/\//i.test(u));
  for (const cand of candidates) {
    try {
      const left = deadline - Date.now();
      if (left < 1000) return null;
      const isWiki = /wikimedia\.org|wikipedia\.org/i.test(cand);
      const r = await safeFetch(cand, {
        timeoutMs: Math.min(12000, left),
        headers: isWiki ? { 'User-Agent': WIKI_UA, Accept: 'image/*,*/*' } : { Accept: 'image/*,*/*' }
      });
      if (!r.ok) continue;
      const ctype = String(r.headers.get('content-type') || '').toLowerCase();
      if (!ctype.startsWith('image/') || ctype.includes('svg')) continue;
      if (Number(r.headers.get('content-length') || 0) > MAX_IMG_BYTES) continue;
      const reader = r.body.getReader();
      const chunks = [];
      let total = 0;
      let tooBig = false;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.length;
        if (total > MAX_IMG_BYTES) { reader.cancel().catch(() => {}); tooBig = true; break; }
        chunks.push(value);
      }
      if (tooBig || total < 4500) continue; // מסנן אייקונים זעירים ופיקסלי מעקב
      const buf = Buffer.concat(chunks, total);
      const hash = crypto.createHash('sha256').update(buf).digest('hex').slice(0, 16);
      const ext = ctype.includes('png') ? 'png' : ctype.includes('webp') ? 'webp' : ctype.includes('gif') ? 'gif' : 'jpg';
      return {
        ext,
        hash,
        buffer: buf,
        base64: buf.toString('base64'),
        mimeType: ctype.split(';')[0].trim(),
        bytes: total,
        sourceUrl: cand,
        title: String(meta.title || '').trim()
      };
    } catch (e) {}
  }
  return null;
}

// זיקוק מילות חיפוש קצרות באנגלית + @handle באנגלית באינסטגרם (במקום תיאור ציורי של FLUX!)
async function refineSearchKeywordsEn(rawHe, deadline) {
  const clean = distillImageSubject(rawHe).subjectHe || rawHe;
  if (!KEYS.length || !/[א-ת]/.test(clean)) return { english: clean, handle: '' };
  try {
    const r = await textGen({
      contents: [{
        role: 'user',
        parts: [{ text: `המר את נושא החיפוש הבא ל-1 עד 4 מילות חיפוש מדויקות באנגלית. אם מדובר באדם/מותג מפורסם ציין גם את שם המשתמש הרשמי באינסטגרם באנגלית בלבד (ASCII) אם אתה יודע בוודאות.\nהחזר JSON בלבד: {"english":"...","handle":""}\nנושא: "${clean}"` }]
      }]
    }, Math.min(deadline, Date.now() + 6500), 'minimal');
    const txt = responseText(r);
    const jm = /\{[\s\S]*?\}/.exec(txt);
    if (jm) {
      const parsed = JSON.parse(jm[0]);
      const rawHandle = String(parsed.handle || '').replace(/^@+/, '').trim().toLowerCase().slice(0, 32);
      return {
        english: String(parsed.english || '').trim().slice(0, 80),
        handle: /^[a-z0-9._]{2,32}$/.test(rawHandle) ? rawHandle : ''
      };
    }
  } catch (e) {}
  return { english: '', handle: '' };
}

async function googleImageUrls(query, deadline) {
  const u = new URL('https://www.googleapis.com/customsearch/v1');
  u.searchParams.set('key', SEARCH_KEY); u.searchParams.set('cx', SEARCH_CX);
  u.searchParams.set('q', query); u.searchParams.set('searchType', 'image');
  u.searchParams.set('num', '10'); u.searchParams.set('safe', 'active');
  const r = await http(u.toString(), { headers: { 'User-Agent': CRAWLER_UA } }, 12000, deadline);
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error('שגיאה בחיפוש תמונות בגוגל: ' + ((j.error && j.error.message) || r.status));
  return (j.items || []).map(it => it && it.link).filter(l => typeof l === 'string' && /^https?:\/\//i.test(l));
}

async function runSearchAndEmailImages(args, s, deadline) {
  const query = String(args.query || '').trim();
  if (!query) return { error: 'לא צוין מה לחפש' };
  const count = Math.min(40, Math.max(1, parseInt(args.count, 10) || 4));
  let enQuery = String(args.query_english || '').trim();
  let igHandle = String(args.instagram_handle || '').replace(/^@+/, '').trim().toLowerCase();
  if (igHandle && !/^[a-z0-9._]{2,32}$/.test(igHandle)) igHandle = '';

  // זיקוק מילות מפתח קצרות באנגלית + handle באנגלית בלי לנפח לפרומפט ציורי!
  if ((!enQuery || /[א-ת]/.test(enQuery)) && /[א-ת]/.test(query)) {
    const refined = await refineSearchKeywordsEn(query, deadline).catch(() => ({ english: '', handle: '' }));
    if (refined.english) enQuery = refined.english;
    if (!igHandle && refined.handle) igHandle = refined.handle;
  }

  const multi = await searchWebImagesMultiEngine({
    query,
    queryEnglish: enQuery,
    instagramHandle: igHandle,
    sourceUrl: String(args.source_url || '').trim(),
    preferInstagram: !!args.prefer_instagram,
    webSearchFn: q => quickWebSearchText(q, Math.min(deadline, Date.now() + 14000)),
    limit: Math.min(80, Math.max(20, count * 2 + 12))
  });

  let candidates = (multi.items && multi.items.length)
    ? multi.items
    : (multi.urls || []).map(u => ({ url: u, fallbackUrl: '', title: '' }));
  let sources = multi.sources || [];

  if (!candidates.length && SEARCH_KEY && SEARCH_CX && !runSearchAndEmailImages._customSearchDisabled) {
    try {
      const gUrls = await googleImageUrls(query, deadline);
      if (gUrls.length) {
        candidates = gUrls.map(u => ({ url: u, fallbackUrl: '', title: '' }));
        sources = ['Google'];
      }
    } catch (e) {
      if (isBudget(e)) throw e;
      if (/does not have the access|403/i.test(e.message)) runSearchAndEmailImages._customSearchDisabled = true;
    }
  }
  if (!candidates.length) return { error: 'לא נמצאו תמונות מתאימות ברשת' };

  // הורדה מדורגת באצוות של 8 עד שמגיעים בדיוק לכמות המבוקשת (כולל סינון כפילויות SHA-256 ושמות קבצים מקוריים!)
  const validFiles = [];
  const seenHashes = new Set();
  const usedNames = new Set();
  const maxTry = Math.min(candidates.length, Math.max(24, count * 2 + 10));
  const fallbackLabel = (multi.distilled && (multi.distilled.handle || multi.distilled.subjectEn || multi.distilled.subjectHe)) || query;

  for (let start = 0; start < maxTry && validFiles.length < count && (deadline - Date.now()) > 6000; start += 8) {
    const batch = candidates.slice(start, start + 8);
    const fetched = await Promise.all(
      batch.map((it, bIdx) => fetchImageUnder20MB(it.url, start + bIdx, deadline, it.fallbackUrl || '', { title: it.title || '' }))
    );
    for (let j = 0; j < fetched.length && validFiles.length < count; j++) {
      const f = fetched[j];
      if (!f || seenHashes.has(f.hash)) continue;
      seenHashes.add(f.hash);
      const origFilename = extractOriginalImageFilename(f.sourceUrl, f.title, fallbackLabel, validFiles.length, f.ext, usedNames);
      validFiles.push({
        filename: origFilename,
        base64: f.base64,
        buffer: f.buffer,
        mimeType: f.mimeType,
        sourceUrl: f.sourceUrl
      });
    }
  }
  if (!validFiles.length) return { error: 'לא נמצאו תמונות תקינות להורדה, ולכן דבר לא נשלח' };

  const sfIds = [];
  for (const f of validFiles) {
    const sf = registerSessionFile(s, {
      filename: f.filename,
      kind: 'image',
      mimeType: f.mimeType,
      buffer: f.buffer,
      sourceUrl: f.sourceUrl,
      title: f.filename,
      description: `תמונה מחיפוש "${query}"`
    });
    if (sf) sfIds.push(sf.id);
  }

  const albumFiles = [...validFiles];
  if (validFiles.length >= 3) {
    const albumHtml = buildMediaAlbumIndexHtml({
      title: `אלבום תמונות: ${query}`,
      subtitle: `${validFiles.length} תמונות (${sources.join(', ') || 'רשת ואינסטגרם'})`,
      kind: 'images',
      stampHe: nowIsraelInfo().humanHe,
      items: validFiles.map(f => ({
        filename: f.filename,
        title: f.title || f.filename,
        source: sources[0] || '',
        pageUrl: f.pageUrl || f.sourceUrl || '',
        postText: f.title && f.title !== f.filename ? f.title : ''
      }))
    });
    const albumBuf = Buffer.from(albumHtml, 'utf8');
    registerSessionFile(s, { filename: 'album_index.html', kind: 'html', mimeType: 'text/html', buffer: albumBuf, title: `אינדקס אלבום: ${query}` });
    albumFiles.push({ filename: 'album_index.html', buffer: albumBuf, base64: albumBuf.toString('base64'), mimeType: 'text/html' });
  }

  let mailFiles = albumFiles.map(({ filename, base64, mimeType }) => ({ filename, base64, mimeType }));
  if (args.bundle_as_zip) {
    const zName = `${safeFileName(query)}_images.zip`;
    const zipBuf = createZipBuffer(albumFiles.map(f => ({ name: f.filename, data: f.buffer })));
    registerSessionFile(s, { filename: zName, kind: 'zip', mimeType: 'application/zip', buffer: zipBuf, title: zName });
    mailFiles = [{ filename: zName, base64: zipBuf.toString('base64'), mimeType: 'application/zip' }];
  }

  const sourceLabel = sources.join(', ') || 'האינטרנט';
  const countNote = validFiles.length < count ? ` (נמצאו ${validFiles.length} תמונות תקינות מתוך ${count} שביקשת)` : '';
  const albumNote = validFiles.length >= 3 ? '\nמצורף גם קובץ **`album_index.html`** — אינדקס אלבום מעוצב עם כל השמות והקישורים למקור.' : '';
  const res = await dispatchOrRequireEmailConfirmation(s, args.recipient_email, {
    subject: `תמונות שנמצאו עבור: ${query} (${validFiles.length} תמונות)`,
    body: `שלום,\nמצורפות **${validFiles.length} תמונות** שנמצאו (${sourceLabel}) עבור החיפוש: **"${query}"**${countNote}.\nכל קובץ נשמר בשמו המקורי.${albumNote}`,
    files: mailFiles
  }, deadline);
  return {
    ...res,
    requested_count: count,
    images_found: validFiles.length,
    filenames: validFiles.map(f => f.filename).slice(0, 12),
    image_source: sourceLabel,
    session_file_ids: sfIds
  };
}

// ============================================================================
// כלי חיפוש והורדת ספרים, מסמכים ו-PDF (כולל טלגרם, Archive.org, החלפת שאילתות ופיצול PDF אוטומטי!)
// ============================================================================
const FIND_DOCUMENT_DECL = {
  name: 'find_and_email_document',
  description: 'Search/download/email books, PDFs, EPUBs across public Telegram, Archive.org, Gutenberg & web, with auto Hebrew/English query fallback, PDF splitting (>16MB or on request), and ZIP.',
  parameters: {
    type: 'OBJECT',
    properties: {
      action_announcement: { type: 'STRING' },
      query: { type: 'STRING', description: 'Book/doc title (Hebrew or English)' },
      query_english: { type: 'STRING' },
      direct_url: { type: 'STRING' },
      prefer_telegram: { type: 'BOOLEAN' },
      telegram_channel: { type: 'STRING' },
      split_pdf: { type: 'BOOLEAN' },
      pages_per_part: { type: 'INTEGER' },
      bundle_as_zip: { type: 'BOOLEAN' },
      recipient_email: { type: 'STRING' }
    },
    required: ['action_announcement', 'query']
  }
};

async function runFindAndEmailDocument(args, s, deadline) {
  const query = String(args.query || '').trim();
  const directUrl = String(args.direct_url || '').trim();
  if (!query && !directUrl) return { error: 'לא צוין שם ספר, מסמך או קישור לחיפוש' };

  let qEn = String(args.query_english || '').trim();
  if (!qEn && query && /[א-ת]/.test(query)) {
    const refined = await refineSearchKeywordsEn(query, deadline).catch(() => ({ english: '' }));
    if (refined.english) qEn = refined.english;
  }

  let downloaded = null;
  let sourceLabel = '';
  let tgPosts = [];

  if (directUrl && /^https?:\/\//i.test(directUrl)) {
    downloaded = await downloadVerifiedDocument(directUrl, '', 80 * 1024 * 1024, 30000).catch(() => null);
    if (downloaded) sourceLabel = 'קישור ישיר';
  }

  if (!downloaded) {
    const found = await deepFindDocuments({
      queryHe: query,
      queryEn: qEn,
      preferTelegram: !!args.prefer_telegram,
      telegramChannel: String(args.telegram_channel || '').trim(),
      webSearchFn: q => quickWebSearchText(q, Math.min(deadline, Date.now() + 16000)),
      limit: 8
    });
    tgPosts = found.telegramPosts || [];

    for (const cand of (found.candidates || []).slice(0, 8)) {
      if ((deadline - Date.now()) < 6000) break;
      const doc = await downloadVerifiedDocument(cand.url, cand.filename || '', 80 * 1024 * 1024, 24000).catch(() => null);
      if (doc) {
        downloaded = doc;
        sourceLabel = cand.source || 'הרשת';
        break;
      }
    }
  }

  if (!downloaded) {
    if (tgPosts.length) {
      const linksList = tgPosts.map(p => `- **${p.title}** (${p.extra || 'קובץ בטלגרם'}): ${p.pageUrl}`).join('\n');
      const res = await dispatchOrRequireEmailConfirmation(s, args.recipient_email, {
        subject: `קישורים בטלגרם עבור: ${query}`,
        body: `שלום,\nמצאתי פוסטים עם קבצים מתאימים בטלגרם עבור **"${query}"** (בטלגרם קבצים גדולים שאינם וידאו זמינים להורדה ישירה מתוך האפליקציה):\n\n${linksList}`,
        files: []
      }, deadline);
      return {
        ...res,
        found_telegram_posts_only: tgPosts.length,
        telegram_posts: tgPosts,
        instruction_to_model: 'עדכן בכנות שנמצאו פוסטים עם הקובץ בטלגרם אך טלגרם לא מאפשרת הורדת קבצי מסמך גדולים בלי התחברות לאפליקציה, ולכן אפשר לשלוח את הקישורים הישירים למייל.'
      };
    }
    return { status: 'not_found', error: `לא הצלחתי למצוא קובץ PDF או EPUB פתוח וניתן להורדה עבור "${query}" גם אחרי החלפת שאילתות בעברית ובאנגלית.` };
  }

  let outFiles = [];
  let splitInfo = null;
  const maxPartBytes = Math.min(16 * 1024 * 1024, Math.max(8 * 1024 * 1024, MAIL_MAX_BYTES - 2 * 1024 * 1024));
  const pagesPerPart = Math.max(0, parseInt(args.pages_per_part, 10) || 0);

  if (downloaded.isPdf && (downloaded.bytes > maxPartBytes || args.split_pdf || pagesPerPart > 0)) {
    try {
      const sp = await splitPdfBuffer(downloaded.buffer, downloaded.filename, { maxPartBytes, maxPagesPerPart: pagesPerPart });
      splitInfo = { totalPages: sp.totalPages, partsCount: sp.parts.length, wasSplit: sp.wasSplit };
      outFiles = sp.parts.map(p => ({
        filename: p.filename,
        buffer: p.buffer,
        base64: p.buffer.toString('base64'),
        mimeType: 'application/pdf'
      }));
    } catch (e) {
      outFiles = [{ filename: downloaded.filename, buffer: downloaded.buffer, base64: downloaded.base64 || downloaded.buffer.toString('base64'), mimeType: downloaded.mimeType }];
    }
  } else {
    outFiles = [{ filename: downloaded.filename, buffer: downloaded.buffer, base64: downloaded.buffer.toString('base64'), mimeType: downloaded.mimeType }];
  }

  const sfIds = [];
  for (const f of outFiles) {
    const sf = registerSessionFile(s, {
      filename: f.filename,
      kind: 'document',
      mimeType: f.mimeType,
      buffer: f.buffer,
      sourceUrl: downloaded.sourceUrl,
      title: f.filename,
      description: `מסמך/ספר שהורד עבור "${query}"`
    });
    if (sf) sfIds.push(sf.id);
  }

  let mailFiles = outFiles.map(({ filename, base64, mimeType }) => ({ filename, base64, mimeType }));
  if (args.bundle_as_zip) {
    const zName = `${safeFileName(query)}.zip`;
    const zipBuf = createZipBuffer(outFiles.map(f => ({ name: f.filename, data: f.buffer })));
    registerSessionFile(s, { filename: zName, kind: 'zip', mimeType: 'application/zip', buffer: zipBuf, title: zName });
    mailFiles = [{ filename: zName, base64: zipBuf.toString('base64'), mimeType: 'application/zip' }];
  }

  const splitNote = splitInfo && splitInfo.wasSplit
    ? `\n- **פיצול אוטומטי:** המסמך (${splitInfo.totalPages} עמודים) פוצל ל-${splitInfo.partsCount} חלקי PDF תקינים לשליחה חלקה במייל.`
    : '';
  const res = await dispatchOrRequireEmailConfirmation(s, args.recipient_email, {
    subject: `הספר/מסמך שביקשת: ${clip(query || downloaded.filename, 100)}`,
    body: `שלום,\nמצורף הקובץ שנמצא והורד עבור **"${query}"**.\n- **שם הקובץ:** ${downloaded.filename}\n- **גודל:** ${humanBytesHe(downloaded.bytes)}\n- **מקור:** ${sourceLabel}${splitNote}`,
    files: mailFiles
  }, deadline);
  return {
    ...res,
    filename: downloaded.filename,
    bytes: downloaded.bytes,
    source: sourceLabel,
    parts_count: outFiles.length,
    split_info: splitInfo,
    session_file_ids: sfIds
  };
}

const GEN_AUDIO_DECL = {
  name: 'generate_audio',
  description: 'Synthesize custom spoken narration audio and play it on the call, email it as WAV, or both.',
  parameters: {
    type: 'OBJECT',
    properties: {
      action_announcement: { type: 'STRING', description: 'Specific Hebrew announcement, e.g. "מקליט ומכין לך את קריינות השמע"' },
      script_text: { type: 'STRING', description: 'Exact Hebrew text to synthesize' },
      delivery: { type: 'STRING', description: '"play", "email", or "both"' },
      voice_gender: { type: 'STRING', description: '"male" or "female"' },
      title: { type: 'STRING', description: 'Short title' },
      recipient_email: { type: 'STRING', description: 'Optional custom recipient email' }
    },
    required: ['action_announcement', 'script_text', 'delivery']
  }
};

async function runGenerateAudio(args, s, deadline) {
  const voice = args.voice_gender === 'male' ? VOICE_BY.male : VOICE_BY.female;
  const wavBuf = await ttsMergedWav(String(args.script_text).slice(0, 4500), deadline, { voice });
  const delivery = String(args.delivery || 'play').toLowerCase();
  const title = String(args.title || 'קובץ קריינות מקו AI').slice(0, 70);
  const sf = registerSessionFile(s, {
    filename: `${safeFileName(title)}.wav`,
    kind: 'audio',
    mimeType: 'audio/wav',
    buffer: wavBuf,
    title,
    description: 'קריינות שמע שנוצרה בשיחה'
  });

  if (delivery === 'play' || delivery === 'both') {
    const name = 'dy' + crypto.randomBytes(5).toString('hex');
    await upload(name, wavBuf, deadline, s.d, 25000);
    s.extraPlayChain = (s.extraPlayChain ? s.extraPlayChain + '.' : '') + 'f-' + s.d + '/' + name;
  }
  if (delivery === 'email' || delivery === 'both') {
    const res = await dispatchOrRequireEmailConfirmation(s, args.recipient_email, {
      subject: `קובץ אודיו חדש: ${title}`,
      body: `שלום,\nמצורף קובץ השמע שביקשת לייצר.\n\n### טקסט הקריינות:\n${args.script_text}`,
      files: [{ filename: `${safeFileName(title)}.wav`, base64: wavBuf.toString('base64'), mimeType: 'audio/wav' }]
    }, deadline);
    return { ...res, session_file_id: sf ? sf.id : '' };
  }
  return { status: 'success', delivery, session_file_id: sf ? sf.id : '' };
}

// ============================================================================
// כלים חדשים (גרסה 5.2): הורדת אתרים/HTML, ניהול קבצי שיחה, מודלי Gemini בתשלום (Neon/Carbon/Lyria), עדכון Render, ומדיה גלובלית/טלגרם
// ============================================================================
const DOWNLOAD_WEBPAGE_DECL = {
  name: 'download_webpage',
  description: 'Download 1-5 sites as self-contained offline Base64 HTML (default mode "full" with offline_base64=true; also supports "clean"|"both"), multi-page ZIP (crawl_links=1..6), site lookup by query, or servers HTML status report (servers_report=true).',
  parameters: {
    type: 'OBJECT',
    properties: {
      action_announcement: { type: 'STRING' },
      url: { type: 'STRING' },
      urls: { type: 'ARRAY', items: { type: 'STRING' } },
      query: { type: 'STRING', description: 'Site name/query when URL unknown' },
      mode: { type: 'STRING', description: '"full" (default) | "clean" | "both"' },
      offline_base64: { type: 'BOOLEAN', description: 'Embed CSS/fonts/images as Base64 offline (default true)' },
      crawl_links: { type: 'INTEGER', description: '1-6 internal pages packed in ZIP' },
      servers_report: { type: 'BOOLEAN', description: 'Generate clean/full server status HTML' },
      send_email: { type: 'BOOLEAN' },
      bundle_as_zip: { type: 'BOOLEAN' },
      zip_filename: { type: 'STRING' },
      recipient_email: { type: 'STRING' }
    },
    required: ['action_announcement']
  }
};

// המרת דף HTML גולמי ל-HTML נקי, יפה, עצמאי וקריא (ללא סקריפטים, מעקבים ופרסומות)
function buildCleanReadableHtml(rawHtml, sourceUrl, title) {
  const rawStr = String(rawHtml || '');
  const articleM = /<article\b[^>]*>([\s\S]*?)<\/article>/i.exec(rawStr)
    || /<main\b[^>]*>([\s\S]*?)<\/main>/i.exec(rawStr);
  const bodyM = /<body\b[^>]*>([\s\S]*?)<\/body>/i.exec(rawStr);
  let body = (articleM && stripHtml(articleM[1]).length >= 300)
    ? articleM[1]
    : (bodyM ? bodyM[1] : rawStr);
  // ניקוי תגיות מסוכנות/רועשות (scripts, styles, iframes, forms, nav/header/footer/aside, תגובות HTML)
  body = body
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<(script|style|noscript|iframe|object|embed|svg|canvas|template|nav|header|footer|aside|form)\b[^>]*>[\s\S]*?<\/\1>/gi, '')
    .replace(/<(script|iframe|embed|object|link|meta)\b[^>]*\/?>/gi, '')
    .replace(/<img\b([^>]*?)\sdata-(?:src|original|lazy-src)\s*=\s*(["'])([^"']+)\2([^>]*)>/gi, (m, a, q, val, b) => {
      const cleaned = `${a} ${b}`.replace(/\bsrc\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '');
      return `<img src="${val}"${cleaned}>`;
    })
    .replace(/\s+on[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/\s+style\s*=\s*(?:"[^"]*"|'[^']*')/gi, '')
    .replace(/href\s*=\s*["']\s*javascript:[^"']*["']/gi, 'href="#"');

  const isHebrew = /[א-ת]/.test(title + body.slice(0, 2000));
  const dir = isHebrew ? 'rtl' : 'ltr';
  const lang = isHebrew ? 'he' : 'en';
  const safeTitle = String(title || sourceUrl || 'עמוד נקי').replace(/[<>&"]/g, c => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' }[c]));
  const safeUrl = String(sourceUrl || '').replace(/[<>&"]/g, c => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' }[c]));
  const stamp = nowIsraelInfo().humanHe;

  return `<!DOCTYPE html>
<html lang="${lang}" dir="${dir}">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  ${sourceUrl ? `<base href="${safeUrl}">` : ''}
  <title>${safeTitle} — גרסה נקייה</title>
  <style>
    :root { color-scheme: light; }
    body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Arial, sans-serif; background: #f4f6fa; color: #182230; margin: 0; padding: 24px 16px; line-height: 1.75; }
    .sheet { max-width: 860px; margin: 0 auto; background: #fff; border-radius: 14px; box-shadow: 0 6px 24px rgba(15,23,42,0.08); overflow: hidden; }
    .hdr { background: linear-gradient(135deg, #0f2942, #1d4e89); color: #fff; padding: 22px 28px; }
    .hdr h1 { margin: 0 0 8px; font-size: 22px; line-height: 1.35; }
    .hdr .meta { font-size: 13px; opacity: 0.9; word-break: break-all; }
    .hdr a { color: #bae6fd; }
    .content { padding: 26px 28px; font-size: 16px; overflow-wrap: anywhere; }
    .content img { max-width: 100%; height: auto; border-radius: 8px; margin: 12px 0; }
    .content table { width: 100%; border-collapse: collapse; margin: 16px 0; font-size: 14px; }
    .content th, .content td { border: 1px solid #d7e0ec; padding: 8px 10px; text-align: start; }
    .content th { background: #f1f5f9; }
    .content pre, .content code { background: #f1f5f9; border-radius: 6px; padding: 2px 6px; direction: ltr; unicode-bidi: embed; }
    .content pre { padding: 12px; overflow-x: auto; }
    .content blockquote { border-inline-start: 4px solid #1d4e89; margin: 14px 0; padding: 6px 14px; background: #f8fafc; }
    .ftr { padding: 14px 28px; background: #f8fafc; border-top: 1px solid #e2e8f0; font-size: 12px; color: #64748b; }
  </style>
</head>
<body>
  <div class="sheet">
    <header class="hdr">
      <h1>${safeTitle}</h1>
      <div class="meta">הורד ונוקה ע"י נחום AI • ${stamp}${safeUrl ? ` • <a href="${safeUrl}" target="_blank" rel="noopener">${safeUrl}</a>` : ''}</div>
    </header>
    <main class="content">${body}</main>
    <footer class="ftr">גרסת HTML נקייה ללא סקריפטים ומעקבים • נחום AI ${VERSION}</footer>
  </div>
</body>
</html>`;
}

// הפקת דוח HTML נקי ומלא של כל השרתים הפעילים (ללא שום סודות או טוקנים!)
async function buildFullServersHtmlReport(deadline) {
  const info = nowIsraelInfo();
  const u = usageSummary();
  const paidCfg = getPaidModelConfig();
  const [dlHealth, edgeStats] = await Promise.all([
    process.env.FON_DOWNLOADER_URL ? checkFonDownloaderHealth(Math.min(12000, Math.max(4000, deadline - Date.now()))).catch(e => ({ ok: false, error: e.message })) : Promise.resolve(null),
    (process.env.EDGE_CACHE_URL || process.env.FON_DOWNLOADER_URL)
      ? safeFetch(`${edgeCacheBase()}/cache/stats`, { timeoutMs: 9000, headers: downloaderHeaders(false) }).then(r => r.ok ? r.json() : null).catch(() => null)
      : Promise.resolve(null)
  ]);

  const bodyMd = [
    `## 1. שרת ראשי (נחום AI)`,
    `- **כתובת שרת:** ${PUBLIC_URL || 'https://fon-lhp3.onrender.com'}`,
    `- **גרסה פעילה:** \`${VERSION}\``,
    `- **שעון ישראל:** ${info.humanHe}`,
    `- **מודלי טקסט (חינמיים):** \`${TEXT_MODELS.join(', ')}\``,
    `- **מודלי תשלום Opt-in:** ${getPaidGeminiKeys().length ? `מוגדר (${getPaidGeminiKeys().length} מפתחות • \`${paidCfg.neon}\`, \`${paidCfg.carbon}\`, \`${paidCfg.lyria}\`)` : 'כבוי'}`,
    `- **מנוע קול (TTS):** ${TTS_ENGINE === 'cloud' ? `Google Cloud TTS (\`${cloudVoiceName(VOICE)}\`, קצב \`${DEFAULT_SPEAKING_RATE}\`)` : 'Gemini TTS'} | גיבוי: \`${TTS_LIST.join(', ')}\``,
    `- **מנוע חשיבה עמוקה:** \`${GROQ_REASONING_MODELS.join(', ')}\``,
    `- **שגיאת קול אחרונה:** ${cloudLastError || 'אין'}`,
    ``,
    `## 2. שרת ההורדות (fon-downloader)`,
    `- **כתובת שרת:** ${process.env.FON_DOWNLOADER_URL || 'לא מוגדר'}`,
    dlHealth ? `- **סטטוס בריאות:** ${dlHealth.ok ? 'תקין ופעיל (OK)' : `שגיאה (${dlHealth.error || 'לא זמין'})`}` : '- **סטטוס בריאות:** לא מוגדר',
    dlHealth && dlHealth.ytdlp_version ? `- **גרסת yt-dlp:** \`${dlHealth.ytdlp_version}\` | **PO-Token Server:** ${dlHealth.pot_server_ok ? 'פעיל' : 'כבוי'} | **Cookies:** ${dlHealth.cookies_configured ? 'מוגדר' : 'ללא'}` : '',
    ``,
    `## 3. Edge Cache ומטמון`,
    edgeStats && edgeStats.ok
      ? `- **פעיל:** ${edgeStats.entries ?? 0} פריטים במטמון | פגיעות (hits): ${edgeStats.hits ?? 0} (${edgeStats.hit_rate_pct ?? 0}%)`
      : '- **סטטוס:** פעיל/משולב בשרת ההורדות',
    ``,
    `## 4. פעילות, שלוחות וצריכה היום`,
    `- **שלוחות פעילות:** שיחה ראשית \`/${CHAT_EXT}\`, חזרה למקום אחרון \`/${RESUME_EXT}\`, מזג אוויר \`/${WEATHER_EXT}\`, נגן השמעות שמורות \`/${MEDIA_PLAYER_EXT}\`, היסטוריה \`/${HISTORY_EXT}\``,
    `- **שיחות פעילות כעת:** ${Object.keys(calls).length} | **משימות רקע:** ${Object.keys(bgTasksByPhone).length}`,
    `- **הקלטות פעילות:** ${activeLiveRecordings.size} | **הקלטות מתוזמנות:** ${scheduledRecordingsCache.filter(x => x.status === 'pending').length}`,
    `- **מאגר סינגלים:** ${musicStore.tracks.length} רצועות`,
    `- **בקשות היום:** ${u.turns} | **תווי קול בענן החודש:** ${cloudCharsThisMonth()} | **הורדות יוטיוב היום:** ${getYtDailyState().count} / ${DAILY_DOWNLOAD_LIMIT}`,
    ...u.lines
  ].filter(Boolean).join('\n');

  return buildRichRtlEmailHtml({
    subject: `דוח HTML נקי ומלא של השרתים — נחום AI ${VERSION}`,
    badgeText: `כל השרתים • ${info.humanHe}`,
    bodyText: bodyMd
  });
}

async function runDownloadWebpage(args, s, deadline) {
  const modeRaw = String(args.mode || '').toLowerCase();
  const queryStr = String(args.query || '').trim();
  const mode = ['clean', 'full', 'both'].includes(modeRaw)
    ? modeRaw
    : (/נקי|clean|קריא/i.test(queryStr) ? 'clean' : 'full');
  let targets = uniqueList([args.url, ...(Array.isArray(args.urls) ? args.urls : [])])
    .filter(u => /^https?:\/\//i.test(String(u || '')))
    .slice(0, 5);
  const wantsServersReport = Boolean(args.servers_report)
    || (!targets.length && /שרתים|השרתים|שרת\s+הרנדר|שרת\s+הקו|דוח\s+שרת|סטטוס\s+שרת/i.test(queryStr));

  const downloaded = [];
  const errors = [];

  // 1. הפקת HTML נקי ומלא של השרתים (נחום + fon-downloader + Edge Cache + שלוחות)
  if (wantsServersReport) {
    const html = await buildFullServersHtmlReport(deadline);
    const fn = `nahum_servers_full_${nowIsraelInfo().parts.year}${nowIsraelInfo().parts.month}${nowIsraelInfo().parts.day}.html`;
    const buf = Buffer.from(html, 'utf8');
    const sf = registerSessionFile(s, {
      filename: fn,
      kind: 'html',
      mimeType: 'text/html',
      buffer: buf,
      sourceUrl: PUBLIC_URL || 'https://fon-lhp3.onrender.com/status',
      title: `דוח HTML מלא של השרתים (v${VERSION})`,
      description: 'דוח HTML נקי ומלא של כל השרתים הפעילים'
    });
    downloaded.push({ file_id: sf ? sf.id : '', filename: fn, url: PUBLIC_URL || 'https://fon-lhp3.onrender.com/status', title: `דוח השרתים המלא (נחום AI v${VERSION})`, bytes: buf.length, buffer: buf });
  }

  // 2. אם לא סופק URL ישיר אך נמסר שם אתר/נושא ב-query -> מאתרים אוטומטית את כתובת האתר האמיתית!
  if (!targets.length && queryStr && !wantsServersReport) {
    const foundTxt = await quickWebSearchText(`${queryStr} official website url`, Math.min(deadline, Date.now() + 14000));
    const foundUrls = [...String(foundTxt || '').matchAll(/https?:\/\/[^\s"'<>()[\]]+/gi)]
      .map(m => m[0].replace(/[.,;:!?]+$/, ''))
      .filter(u => !/google\.com\/search|bing\.com\/search|duckduckgo\.com/i.test(u));
    if (foundUrls.length) targets = uniqueList(foundUrls).slice(0, 2);
  }

  if (!targets.length && !downloaded.length) {
    return { error: 'יש לספק כתובת אתר תקינה (http/https), שם אתר לחיפוש ב-query, או לבקש דוח שרתים (servers_report=true)' };
  }

  const offlineBase64 = wantsServersReport ? Boolean(args.offline_base64) : (args.offline_base64 !== false);
  const crawlLinks = Math.min(6, Math.max(0, parseInt(args.crawl_links, 10) || 0));
  const crawledExtraUrls = [];
  const inlinedStats = { images: 0, css: 0, fonts: 0, favicon: 0 };

  const fetchRawPage = async (u, slugSuffix, effectiveMode) => {
    try {
      const doc = await fetchHtmlDocumentSmart(u, {
        timeoutMs: Math.min(18000, Math.max(4000, deadline - Date.now())),
        maxBytes: 5 * 1024 * 1024
      });
      if (!doc || !doc.ok || !doc.html) {
        errors.push(`${u}: ${(doc && doc.status) ? `HTTP ${doc.status}` : 'שגיאה בטעינה'}`);
        return null;
      }
      const raw = doc.html;
      const finalUrl = doc.finalUrl || u;
      const titleM = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(raw);
      const title = titleM ? stripHtml(titleM[1]).slice(0, 80) : new URL(u).hostname;
      const hostSlug = safeFileName(new URL(u).hostname.replace(/^www\./, '') + slugSuffix);
      const primaryFilename = effectiveMode === 'both'
        ? `${hostSlug}_full.html`
        : `${hostSlug}.html`;
      return { u, finalUrl, raw, title, hostSlug, effectiveMode, primaryFilename };
    } catch (e) {
      errors.push(`${u}: ${e.message}`);
      return null;
    }
  };

  const finalizeFetchedPage = async (page, localPageMap = null) => {
    const { u, finalUrl, raw, title, hostSlug, effectiveMode } = page;
    const hostLabel = (() => { try { return new URL(u).hostname; } catch (e) { return u; } })();

    if (effectiveMode === 'clean' || effectiveMode === 'both') {
      let cleanHtml = buildCleanReadableHtml(raw, finalUrl, title);
      if (offlineBase64) {
        const inl = await inlineHtmlAssetsBase64(cleanHtml, finalUrl, {
          maxTotalBytes: 8 * 1024 * 1024, maxImages: 24, maxCss: 8, timeoutMs: 14000, localPageMap
        }).catch(() => null);
        if (inl) {
          cleanHtml = inl.html;
          inlinedStats.images += inl.inlinedImages || 0;
          inlinedStats.css += inl.inlinedCss || 0;
          inlinedStats.fonts += inl.inlinedFonts || 0;
          inlinedStats.favicon += inl.inlinedFavicon || 0;
        }
      }
      const fnClean = effectiveMode === 'both' ? `${hostSlug}_clean.html` : `${hostSlug}.html`;
      const bufClean = Buffer.from(cleanHtml, 'utf8');
      const sfClean = registerSessionFile(s, {
        filename: fnClean, kind: 'html', mimeType: 'text/html', buffer: bufClean,
        sourceUrl: u, title: `${title} (נקי${offlineBase64 ? ' אופליין' : ''})`, description: `HTML נקי מ-${hostLabel}`
      });
      downloaded.push({ file_id: sfClean ? sfClean.id : '', filename: fnClean, url: u, title: `${title} (גרסה נקייה)`, bytes: bufClean.length, buffer: bufClean });
    }

    if (effectiveMode === 'full' || effectiveMode === 'both') {
      let standalone = buildStandaloneHtmlPage(raw, finalUrl, title);
      if (offlineBase64) {
        const inl = await inlineHtmlAssetsBase64(standalone, finalUrl, {
          maxTotalBytes: 9 * 1024 * 1024, maxImages: 28, maxCss: 10, timeoutMs: 15000, localPageMap
        }).catch(() => null);
        if (inl) {
          standalone = inl.html;
          inlinedStats.images += inl.inlinedImages || 0;
          inlinedStats.css += inl.inlinedCss || 0;
          inlinedStats.fonts += inl.inlinedFonts || 0;
          inlinedStats.favicon += inl.inlinedFavicon || 0;
        }
      }
      const fnFull = effectiveMode === 'both' ? `${hostSlug}_full.html` : `${hostSlug}.html`;
      const bufFull = Buffer.from(standalone, 'utf8');
      const sfFull = registerSessionFile(s, {
        filename: fnFull, kind: 'html', mimeType: 'text/html', buffer: bufFull,
        sourceUrl: u, title: `${title} (מלא${offlineBase64 ? ' Base64' : ''})`, description: `HTML מלא מ-${hostLabel}`
      });
      downloaded.push({ file_id: sfFull ? sfFull.id : '', filename: fnFull, url: u, title: `${title} (HTML מלא)`, bytes: bufFull.length, buffer: bufFull });
    }
  };

  // הורדת העמודים הראשיים (עד 2 במקביל לשמירה על RAM)
  const mainPages = [];
  for (let i = 0; i < targets.length; i += 2) {
    const slice = targets.slice(i, i + 2);
    const resArr = await Promise.all(slice.map((u, j) => fetchRawPage(u, targets.length > 1 ? `_${i + j + 1}` : '', crawlLinks > 0 && mode === 'both' ? 'clean' : mode)));
    for (const r of resArr) if (r) mainPages.push(r);
  }

  // אתר רב-עמודי ל-ZIP (crawl_links > 0): סורק עמודים פנימיים, ממפה קישורים לוקליים בתוך ה-ZIP, ואורז הכל
  const extraPages = [];
  if (crawlLinks > 0 && mainPages.length) {
    const subLinks = extractInternalPageLinks(mainPages[0].raw, mainPages[0].finalUrl, crawlLinks);
    for (let i = 0; i < subLinks.length; i += 2) {
      const slice = subLinks.slice(i, i + 2);
      const subArr = await Promise.all(slice.map((u, j) => fetchRawPage(u, `_page${i + j + 2}`, mode === 'full' ? 'full' : 'clean')));
      for (const sr of subArr) if (sr) extraPages.push(sr);
      crawledExtraUrls.push(...slice);
    }
  }

  let localPageMap = null;
  if (crawlLinks > 0 && (mainPages.length + extraPages.length) > 0) {
    localPageMap = new Map();
    for (const pg of [...mainPages, ...extraPages]) {
      for (const urlCand of [pg.u, pg.finalUrl]) {
        if (!urlCand) continue;
        localPageMap.set(urlCand, pg.primaryFilename);
        localPageMap.set(urlCand.replace(/\/$/, ''), pg.primaryFilename);
      }
    }
  }

  for (const pg of [...mainPages, ...extraPages]) {
    await finalizeFetchedPage(pg, localPageMap);
  }

  if (crawlLinks > 0 && mainPages.length && downloaded.length) {
    const indexHtml = buildMediaAlbumIndexHtml({
      title: `ארכיון אתר רב-עמודי: ${mainPages[0].title}`,
      subtitle: `${downloaded.length} עמודים שהורדו${offlineBase64 ? ' • כולל הטמעת Base64 אופליין וקישור פנימי' : ''}`,
      kind: 'site',
      stampHe: nowIsraelInfo().humanHe,
      items: downloaded.map(d => ({
        filename: d.filename,
        localHref: d.filename,
        title: d.title,
        source: d.url ? new URL(d.url).hostname : '',
        pageUrl: d.url
      }))
    });
    const idxBuf = Buffer.from(indexHtml, 'utf8');
    registerSessionFile(s, { filename: 'index.html', kind: 'html', mimeType: 'text/html', buffer: idxBuf, title: 'index.html' });
    downloaded.unshift({ file_id: '', filename: 'index.html', url: mainPages[0].finalUrl, title: 'עמוד אינדקס ראשי (index.html)', bytes: idxBuf.length, buffer: idxBuf });
  }

  if (!downloaded.length) return { error: `לא הצלחתי להוריד את האתר: ${errors.join(' | ')}` };

  const shouldZip = Boolean(args.bundle_as_zip) || crawlLinks > 0;
  let emailFiles = downloaded.map(d => ({ filename: d.filename, base64: d.buffer.toString('base64'), mimeType: 'text/html' }));
  if (shouldZip) {
    let zName = String(args.zip_filename || (wantsServersReport ? 'servers_html_report.zip' : (crawlLinks > 0 ? `${safeFileName((mainPages[0] && mainPages[0].title) || 'site')}_multipage.zip` : 'websites_html.zip'))).trim();
    if (!/\.zip$/i.test(zName)) zName += '.zip';
    const zBuf = createZipBuffer(downloaded.map(d => ({ name: d.filename, data: d.buffer })));
    const sfz = registerSessionFile(s, { filename: zName, kind: 'zip', mimeType: 'application/zip', buffer: zBuf, title: zName });
    emailFiles = [{ filename: zName, base64: zBuf.toString('base64'), mimeType: 'application/zip' }];
    downloaded.push({ file_id: sfz ? sfz.id : '', filename: zName, url: '', title: zName, bytes: zBuf.length });
  }

  if (args.send_email !== false) {
    const offlineNote = offlineBase64
      ? `\n- אריזת אופליין Base64: הוטמעו **${inlinedStats.images}** תמונות, **${inlinedStats.css}** קבצי CSS${inlinedStats.fonts ? ` ו-**${inlinedStats.fonts}** גופנים` : ''} בתוך ה-HTML.`
      : '';
    const crawlNote = crawlLinks > 0 ? `\n- סריקת אתר רב-עמודי: נארזו **${downloaded.filter(d => d.filename.endsWith('.html')).length}** עמודים מקושרים כולל \`index.html\` בקובץ ZIP.` : '';
    const mailRes = await dispatchOrRequireEmailConfirmation(s, args.recipient_email, {
      subject: wantsServersReport
        ? `דוח HTML נקי ומלא של השרתים — נחום AI ${VERSION}`
        : (crawlLinks > 0 ? `ארכיון אתר רב-עמודי: ${(mainPages[0] && mainPages[0].title) || 'אתר'} (ZIP)` : (downloaded.length === 1 ? `עמוד HTML שהורד: ${downloaded[0].title}` : `קבצי HTML שהורדו (${downloaded.filter(d => d.url).length})`)),
      body: `מצורפים קבצי ה-HTML שהופקו עבורך:${offlineNote}${crawlNote}\n\n${downloaded.filter(d => d.url).map(d => `- **${d.title}** (\`${d.filename}\`) — ${d.url}`).join('\n')}`,
      files: emailFiles
    }, deadline);
    return {
      ...mailRes,
      offline_base64: offlineBase64,
      inlined_assets: inlinedStats,
      crawled_pages: crawledExtraUrls.length + mainPages.length,
      downloaded: downloaded.map(({ buffer, ...rest }) => rest),
      ...(errors.length ? { warnings: errors } : {})
    };
  }

  return {
    status: 'saved_in_session',
    offline_base64: offlineBase64,
    inlined_assets: inlinedStats,
    crawled_pages: crawledExtraUrls.length + mainPages.length,
    downloaded: downloaded.map(({ buffer, ...rest }) => rest),
    ...(errors.length ? { warnings: errors } : {})
  };
}

const MANAGE_SESSION_FILES_DECL = {
  name: 'manage_session_files',
  description: 'Operate on existing session files (f1, f2...) WITHOUT re-downloading/re-creating: list, read, edit, rename, delete, zip, email, play, or trim_or_convert.',
  parameters: {
    type: 'OBJECT',
    properties: {
      action_announcement: { type: 'STRING' },
      action: { type: 'STRING', description: '"list"|"read"|"edit"|"rename"|"delete"|"zip"|"email"|"play"|"trim_or_convert"' },
      file_id: { type: 'STRING', description: 'ID like "f1" or filename' },
      file_ids: { type: 'ARRAY', items: { type: 'STRING' } },
      new_filename: { type: 'STRING' },
      new_content: { type: 'STRING' },
      append_text: { type: 'STRING' },
      find_text: { type: 'STRING' },
      replace_text: { type: 'STRING' },
      as_zip: { type: 'BOOLEAN' },
      subject: { type: 'STRING' },
      message_body: { type: 'STRING' },
      recipient_email: { type: 'STRING' },
      target_format: { type: 'STRING', description: '"mp3"|"wav"|"mp4"|"m4a"' },
      start_sec: { type: 'NUMBER' },
      duration_sec: { type: 'NUMBER' }
    },
    required: ['action_announcement', 'action']
  }
};

async function runManageSessionFiles(args, s, deadline) {
  const act = String(args.action || 'list').toLowerCase();
  if (act === 'list') {
    const files = listSessionFiles(s).map(f => ({
      file_id: f.id, filename: f.filename, kind: f.kind, size: humanBytesHe(f.size),
      is_text: f.isText, title: f.title, description: f.description
    }));
    return { status: 'ok', count: files.length, files };
  }
  if (act === 'read') {
    const rec = getSessionFile(s, args.file_id);
    if (!rec) return { error: 'הקובץ המבוקש לא נמצא בקבצי השיחה' };
    if (!rec.isText) return { status: 'binary', file_id: rec.id, filename: rec.filename, kind: rec.kind, size: humanBytesHe(rec.size), mimeType: rec.mimeType };
    return { status: 'ok', file_id: rec.id, filename: rec.filename, content: readSessionFileText(rec, 14000) };
  }
  if (act === 'edit') {
    return editSessionFileText(s, args.file_id, {
      newContent: args.new_content,
      appendText: args.append_text,
      findText: args.find_text,
      replaceText: args.replace_text
    });
  }
  if (act === 'rename') {
    return renameSessionFile(s, args.file_id, args.new_filename);
  }
  if (act === 'delete') {
    return deleteSessionFile(s, args.file_id);
  }
  if (act === 'zip') {
    const ids = Array.isArray(args.file_ids) && args.file_ids.length ? args.file_ids : (args.file_id ? [args.file_id] : []);
    const res = zipSessionFiles(s, ids, args.new_filename || 'files_bundle.zip');
    if (res.error) return res;
    return { status: 'zipped', file_id: res.file_id, filename: res.filename, size: humanBytesHe(res.size), included_files: res.included_files };
  }
  if (act === 'trim_or_convert') {
    const res = await trimOrConvertSessionMedia(s, args.file_id, {
      ffmpegBin: FFMPEG,
      targetFormat: args.target_format || 'mp3',
      startSec: args.start_sec || 0,
      durationSec: args.duration_sec || 0,
      outputFilename: args.new_filename || ''
    });
    if (res.error) return res;
    return { status: 'converted', file_id: res.file_id, filename: res.filename, size: humanBytesHe(res.size) };
  }
  if (act === 'play') {
    const rec = getSessionFile(s, args.file_id);
    if (!rec || !fs.existsSync(rec.diskPath)) return { error: 'קובץ השמע לא נמצא בקבצי השיחה' };
    if (!FFMPEG || !TOKEN) return { error: 'השמעה בטלפון אינה זמינה כרגע' };
    const tmpWav = path.join(os.tmpdir(), 'sfplay_' + crypto.randomBytes(4).toString('hex') + '.wav');
    try {
      await execFileP(FFMPEG, ['-y', '-v', 'error', '-threads', '1', '-i', rec.diskPath, '-vn', '-af', 'volume=1.15', '-ar', '8000', '-ac', '1', '-c:a', 'pcm_s16le', '-f', 'wav', tmpWav], { timeout: 120000 });
      const buf = fs.readFileSync(tmpWav);
      const upName = 'sf' + crypto.randomBytes(4).toString('hex');
      await upload(upName, buf, Date.now() + 45000, s.d, 35000);
      s.extraPlayChain = (s.extraPlayChain ? s.extraPlayChain + '.' : '') + 'f-' + s.d + '/' + upName;
      return { status: 'playing', file_id: rec.id, filename: rec.filename };
    } finally {
      fs.rm(tmpWav, { force: true }, () => {});
    }
  }
  if (act === 'email') {
    const ids = Array.isArray(args.file_ids) && args.file_ids.length ? args.file_ids : (args.file_id ? [args.file_id] : []);
    let recs = ids.length ? ids.map(id => getSessionFile(s, id)).filter(Boolean) : listSessionFiles(s);
    if (!recs.length) return { error: 'לא נמצאו קבצים קיימים לשליחה בשיחה זו' };

    let files = [];
    if (args.as_zip) {
      const zRes = zipSessionFiles(s, recs.map(r => r.id), args.new_filename || 'session_files.zip');
      if (zRes.error) return zRes;
      const zBuf = readSessionFileBuffer(zRes.record);
      files = [{ filename: zRes.filename, base64: zBuf.toString('base64'), mimeType: 'application/zip' }];
    } else {
      files = recs.map(r => {
        const buf = readSessionFileBuffer(r);
        return buf ? { filename: r.filename, base64: buf.toString('base64'), mimeType: r.mimeType } : null;
      }).filter(Boolean);
    }
    if (!files.length) return { error: 'הקבצים לא נמצאו בדיסק' };
    return await dispatchOrRequireEmailConfirmation(s, args.recipient_email, {
      subject: String(args.subject || (files.length === 1 ? `קובץ מהשיחה: ${files[0].filename}` : `קבצים מהשיחה (${files.length})`)).slice(0, 180),
      body: String(args.message_body || `מצורפים הקבצים מהשיחה הנוכחית:\n${files.map(f => `- **${f.filename}**`).join('\n')}`),
      files
    }, deadline);
  }
  return { error: 'פעולה לא מוכרת ב-manage_session_files' };
}

// ---- כלי מודלי Gemini בתשלום (בקשה מפורשת בלבד: Neon / Carbon / Google Search) ----
const GEMINI_PAID_EXPERT_DECL = {
  name: 'gemini_paid_expert',
  description: 'PAID TIER Gemini models (Gemini 4 Neon, Gemini 4 Carbon, with optional native Google Search Grounding) using GEMINI_PAID_API_KEYS. STRICTLY CALL ONLY WHEN THE CALLER EXPLICITLY REQUESTED paid Gemini / Neon / Carbon / Google Search Grounding for a complex project or deep research!',
  parameters: {
    type: 'OBJECT',
    properties: {
      action_announcement: { type: 'STRING', description: 'Specific Hebrew announcement naming the paid Gemini model being activated' },
      model: { type: 'STRING', description: '"neon" (fast complex coding/engineering), "carbon" (deepest frontier reasoning), "hydrogen", or explicit Gemini model ID' },
      task_prompt: { type: 'STRING', description: 'Complete detailed prompt (Hebrew or English). For code projects, request "### FILE: relative/path" followed by fenced code blocks.' },
      use_google_search: { type: 'BOOLEAN', description: 'Enable native Gemini Google Search Grounding (live web verification + citations)' },
      title: { type: 'STRING', description: 'Short Hebrew title for saved artifact/files' },
      user_explicitly_requested: { type: 'BOOLEAN', description: 'MUST be true ONLY if the user explicitly asked for a paid Gemini model / Neon / Carbon / Google Search' }
    },
    required: ['action_announcement', 'task_prompt', 'user_explicitly_requested']
  }
};

async function runGeminiPaidExpert(args, s, deadline) {
  if (!args.user_explicitly_requested || !hasExplicitPaidRequest(s && s.userText, !!args.user_explicitly_requested)) {
    return {
      error: 'מודלי Gemini בתשלום (Neon / Carbon / Google Search) מופעלים אך ורק לבקשה מפורשת של המתקשר. אם תרצה שאפעיל את ג\'מיני ניאון או קרבון בתשלום, בקש זאת במפורש.'
    };
  }
  const modelId = resolvePaidModelId(args.model || (args.use_google_search ? 'search' : 'neon'));
  const context = buildProductionContext(s, 3000);
  const fullPrompt = String(args.task_prompt || '') + (context ? `\n\n--- הקשר שיחה ---\n${context}` : '');
  const sysText = 'You are an expert assistant powered by paid Gemini frontier models. Answer accurately in Hebrew unless code/English is requested. For software projects with multiple files, output every file with "### FILE: relative/path" followed by a fenced code block.';

  const res = await callPaidGeminiContent({
    modelId,
    systemText: sysText,
    promptText: fullPrompt,
    useGoogleSearch: !!args.use_google_search,
    thinkingLevel: /carbon/i.test(modelId) ? 'high' : 'medium',
    timeoutMs: Math.min(120000, Math.max(30000, deadline - Date.now()))
  });
  if (!res.ok) return { error: res.error };

  const { prose, files } = parseArtifactFiles(res.text);
  const title = clip(args.title || (s && s.userText) || `תוצר ${modelId}`, 70);
  const artifactId = saveArtifact(s, { title, text: prose, files });
  const sfIds = [];
  for (const f of files) {
    const rec = registerSessionFile(s, { filename: f.path, kind: 'code', textContent: String(f.content || ''), title: f.path, description: `נוצר ע"י ${modelId}` });
    if (rec) sfIds.push(rec.id);
  }
  if (prose.length > 100) {
    const docRec = registerSessionFile(s, { filename: `${safeFileName(title)}.md`, kind: 'document', textContent: prose, title, description: `תוצר ${modelId}` });
    if (docRec) sfIds.push(docRec.id);
  }
  return {
    status: 'ok',
    paid_model_used: res.model,
    google_search_used: !!args.use_google_search,
    sources: res.sources || [],
    artifact_id: artifactId,
    session_file_ids: sfIds,
    files: files.map(f => f.path),
    result_preview: prose.slice(0, 4500),
    full_length_chars: prose.length
  };
}

// ---- כלי יצירת מוזיקה ושירים עם Lyria 3.5 (בקשה מפורשת בלבד!) ----
const GENERATE_MUSIC_LYRIA_DECL = {
  name: 'generate_music_lyria',
  description: 'PAID TIER Google Lyria 3.5 music/song generation model (using GEMINI_PAID_API_KEYS). Generates full songs with vocals/lyrics or instrumental tracks, saves to sessionFiles, and can play on the phone and/or email. ONLY invoke when caller EXPLICITLY asks to compose/generate music or use Lyria!',
  parameters: {
    type: 'OBJECT',
    properties: {
      action_announcement: { type: 'STRING', description: 'Specific Hebrew announcement, e.g. "מפעיל את ליריה ליצירת השיר שביקשת"' },
      prompt: { type: 'STRING', description: 'Detailed description of the song/music (genre, mood, instruments, tempo, language)' },
      lyrics: { type: 'STRING', description: 'Optional lyrics for the song' },
      style: { type: 'STRING', description: 'Optional musical style' },
      instrumental: { type: 'BOOLEAN', description: 'True for instrumental only (no vocals)' },
      title: { type: 'STRING', description: 'Short Hebrew/English song title' },
      delivery: { type: 'STRING', description: '"play" | "email" | "both" (default "both" if email requested, else "play")' },
      recipient_email: { type: 'STRING', description: 'Optional recipient email' },
      user_explicitly_requested: { type: 'BOOLEAN', description: 'MUST be true ONLY when caller explicitly requested Lyria / paid music generation' }
    },
    required: ['action_announcement', 'prompt', 'user_explicitly_requested']
  }
};

async function runGenerateMusicLyria(args, s, deadline) {
  if (!args.user_explicitly_requested || !hasExplicitPaidRequest(s && s.userText, !!args.user_explicitly_requested)) {
    return { error: 'יצירת מוזיקה עם מודל Lyria בתשלום מופעלת אך ורק לבקשה מפורשת של המתקשר.' };
  }
  const gen = await generateMusicWithLyria({
    prompt: args.prompt,
    lyrics: args.lyrics || '',
    style: args.style || '',
    instrumental: !!args.instrumental
  });
  if (!gen.ok) return { error: gen.error };

  const title = clip(args.title || 'שיר שנוצר בליריה', 70);
  const fn = `${safeFileName(title)}.${gen.ext}`;
  const sf = registerSessionFile(s, {
    filename: fn,
    kind: 'audio',
    mimeType: gen.mimeType,
    buffer: gen.buffer,
    title,
    description: `שיר שנוצר ע"י ${gen.model}`
  });

  const delivery = String(args.delivery || 'play').toLowerCase();
  if ((delivery === 'play' || delivery === 'both') && FFMPEG && TOKEN && sf) {
    const tmpWav = path.join(os.tmpdir(), 'lyr_' + crypto.randomBytes(4).toString('hex') + '.wav');
    try {
      await execFileP(FFMPEG, ['-y', '-v', 'error', '-threads', '1', '-i', sf.diskPath, '-vn', '-af', 'volume=1.15', '-ar', '8000', '-ac', '1', '-c:a', 'pcm_s16le', '-f', 'wav', tmpWav], { timeout: 120000 });
      const wavBuf = fs.readFileSync(tmpWav);
      const upName = 'ly' + crypto.randomBytes(4).toString('hex');
      await upload(upName, wavBuf, Date.now() + 45000, s.d, 35000);
      s.extraPlayChain = (s.extraPlayChain ? s.extraPlayChain + '.' : '') + 'f-' + s.d + '/' + upName;
    } catch (e) {
      console.error('lyria phone playback prep error:', e.message);
    } finally {
      fs.rm(tmpWav, { force: true }, () => {});
    }
  }

  if (delivery === 'email' || delivery === 'both') {
    const mailRes = await dispatchOrRequireEmailConfirmation(s, args.recipient_email, {
      subject: `שיר חדש שנוצר ב-Lyria: ${title}`,
      body: `שלום,\nמצורף השיר שנוצר עבורך במודל **${gen.model}**.\n- **תיאור:** ${args.prompt}${args.lyrics ? `\n\n### מילים:\n${args.lyrics}` : ''}`,
      files: [{ filename: fn, base64: gen.buffer.toString('base64'), mimeType: gen.mimeType }]
    }, deadline);
    return { ...mailRes, model_used: gen.model, session_file_id: sf ? sf.id : '', filename: fn };
  }

  return { status: 'created', model_used: gen.model, session_file_id: sf ? sf.id : '', filename: fn, notes: gen.notes || '' };
}

// ---- כלי בדיקת מודלים חדשים ועדכון עצמאי מאומת של משתני Render (בקשה מפורשת בלבד!) ----
const MANAGE_RENDER_MODELS_DECL = {
  name: 'manage_render_models',
  description: 'Inspect live available Gemini API models vs current Render env vars ("check_models"), OR prepare a verified update to a Render model env var ("update_env_var") ONLY after verifying the new model actually exists in Google Gemini API AND receiving explicit user keypad confirmation.',
  parameters: {
    type: 'OBJECT',
    properties: {
      action_announcement: { type: 'STRING', description: 'Specific Hebrew announcement' },
      action: { type: 'STRING', description: '"check_models" | "update_env_var"' },
      env_key: { type: 'STRING', description: 'For update_env_var: one of TEXT_MODEL, TEXT_MODEL_FALLBACK, TTS_MODEL, IMAGE_MODEL, GEMINI_NEON_MODEL, GEMINI_CARBON_MODEL, GEMINI_LYRIA_MODEL, GEMINI_PAID_SEARCH_MODEL, GROQ_REASONING_MODELS, CF_IMAGE_MODEL' },
      new_value: { type: 'STRING', description: 'For update_env_var: the verified new model ID' },
      user_explicitly_requested: { type: 'BOOLEAN', description: 'MUST be true ONLY when caller explicitly asked to check/update Render model env vars' }
    },
    required: ['action_announcement', 'action', 'user_explicitly_requested']
  }
};

async function runManageRenderModels(args, s, deadline) {
  if (!args.user_explicitly_requested) {
    return { error: 'עדכון משתני סביבה ב-Render מתבצע אך ורק לבקשה מפורשת של המשתמש.' };
  }
  const act = String(args.action || 'check_models').toLowerCase();
  if (act === 'check_models') {
    const [avail, curRender] = await Promise.all([
      listAvailableGeminiModels(KEYS),
      getRenderModelEnvVars()
    ]);
    const geminiIds = avail.ok
      ? avail.models.map(m => m.id).filter(id => /^(?:gemini|lyria|imagen)/i.test(id)).slice(0, 40)
      : [];
    return {
      status: 'ok',
      render_env_vars: curRender.ok ? curRender.envVars : { note: curRender.error },
      verified_live_gemini_models: geminiIds,
      paid_config_active: getPaidModelConfig()
    };
  }

  if (act === 'update_env_var') {
    const envKey = String(args.env_key || '').trim().toUpperCase();
    const newVal = String(args.new_value || '').trim();
    if (!SAFE_MODEL_ENV_KEYS.has(envKey)) {
      return { error: `לא ניתן לעדכן את המשתנה ${envKey}. מותרים רק משתני מודלים: ${[...SAFE_MODEL_ENV_KEYS].join(', ')}` };
    }
    if (!newVal) return { error: 'יש לציין את שם המודל החדש לעדכון' };

    // אימות חובה מול Gemini API לפני עדכון כל מודל ג'מיני/ליריה!
    if (/^(?:TEXT_MODEL|TEXT_MODEL_FALLBACK|TTS_MODEL|IMAGE_MODEL|GEMINI_)/i.test(envKey)) {
      const firstModel = newVal.split(',').map(x => x.trim()).filter(Boolean)[0];
      const check = await verifyGeminiModelExists(firstModel, KEYS);
      if (!check.ok || !check.verified) {
        return { error: `העדכון בוטל לבטיחותך: ${check.error}. אני מעדכן משתנה ב-Render רק לאחר אימות ודאי שהמודל קיים וזמין.` };
      }
    }

    // דורש אישור מפורש בהקשה על 1 לפני עדכון Render ופריסה מחדש!
    s.pendingRenderUpdate = { envKey, newVal, verifiedAt: Date.now() };
    s.awaitingRenderConfirm = true;
    return {
      status: 'awaiting_render_confirmation',
      env_key: envKey,
      new_value: newVal,
      verified_on_google_api: true,
      instruction_to_model: `אמתתי בוודאות שהמודל ${newVal} קיים ופעיל. אמור למתקשר: "אומת בוודאות שהמודל ${newVal} פעיל. לאישור עדכון המשתנה ${envKey} ב-Render ופריסה מחדש הקש 1, לביטול הקש 0."`
    };
  }
  return { error: 'פעולה לא מוכרת ב-manage_render_models' };
}

// ---- כלי חיפוש והורדת מדיה עולמית חופשית + שאיבת עומק מטלגרם ואינסטגרם וידאו ----
const SEARCH_GLOBAL_MEDIA_DECL = {
  name: 'search_global_media',
  description: 'Search videos/audio across Telegram, Instagram Reels, TikTok, X (Twitter), Facebook, YouTube, SoundCloud, Audius, Internet Archive, Dailymotion, PeerTube. When source="all" (default) and no platform is specified, searches ALL social networks and global media in parallel! Returns item_id ready for play_media_item/email_media.',
  parameters: {
    type: 'OBJECT',
    properties: {
      action_announcement: { type: 'STRING', description: 'Masculine Hebrew announcement' },
      query: { type: 'STRING', description: 'Subject/person name (Hebrew/English) or direct social URL' },
      media_type: { type: 'STRING', description: '"video"|"audio"|"photo"|"document"|"all"' },
      source: { type: 'STRING', description: '"all" (default, searches all socials), "telegram", "instagram", "tiktok", "twitter", "facebook", "youtube", "audius", "soundcloud", "archive", "dailymotion", "peertube"' },
      telegram_channel: { type: 'STRING' },
      instagram_handle: { type: 'STRING', description: 'ASCII username without @' },
      keyword_filter: { type: 'STRING' },
      limit: { type: 'INTEGER', description: '1-12 (default 6)' }
    },
    required: ['action_announcement']
  }
};

async function runSearchGlobalMedia(args, s, deadline) {
  const limit = Math.min(12, Math.max(1, parseInt(args.limit, 10) || 6));
  const src = String(args.source || 'all').toLowerCase().trim();
  const q = String(args.query || '').trim();
  const mType = String(args.media_type || (/סרטונ|וידאו|קליפ|reel|פוסט/i.test(q) ? 'video' : 'audio')).toLowerCase();
  const webFn = queryText => quickWebSearchText(queryText, Math.min(deadline, Date.now() + 12000));

  let items = [];
  const resolvedMeta = {};

  const isTgReq = src === 'telegram' || Boolean(args.telegram_channel) || /(?:t\.me|telegram\.me)\/|טלגרם/i.test(q);
  const isIgReq = src === 'instagram' || Boolean(args.instagram_handle) || /instagram\.com|אינסטגרם|רילס/i.test(q);
  const socialPlat = (src === 'tiktok' || /tiktok\.com|טיקטוק/i.test(q)) ? 'tiktok'
    : ((src === 'twitter' || src === 'x' || /(?:twitter\.com|x\.com)\/|טוויטר/i.test(q)) ? 'twitter'
      : ((src === 'facebook' || /(?:facebook\.com|fb\.watch)\/|פייסבוק/i.test(q)) ? 'facebook' : ''));
  const isYtReq = src === 'youtube' || /(?:youtube\.com|youtu\.be)\/|יוטיוב/i.test(q);
  const isFreePlat = ['audius', 'soundcloud', 'archive', 'dailymotion', 'peertube'].includes(src);
  const explicitPlatform = isTgReq || isIgReq || Boolean(socialPlat) || isYtReq || isFreePlat;

  const mapTgItems = (tgItems, fallbackCh) => tgItems.map(p => {
    const chName = p.channel || fallbackCh || 'telegram';
    return {
      id: itemIdFor('tg_' + (p.postSlug || p.title)),
      type: p.type === 'video' ? 'video' : (p.type === 'audio' ? 'song' : 'telegram_post'),
      title: p.title,
      text: p.text,
      postText: p.postText || p.text || '',
      postAuthor: `@${chName}`,
      postDateHe: formatDateHe(p.publishedAtMs || 0),
      audioUrl: p.videoUrl || p.audioUrl || '',
      mediaUrl: p.videoUrl || p.audioUrl || '',
      imageUrl: (p.photos && p.photos[0]) || '',
      pageUrl: p.pageUrl,
      youtubeUrl: p.videoUrl || p.pageUrl,
      source: `Telegram @${chName}`,
      durationText: p.durationText || '',
      publishedAtMs: p.publishedAtMs || 0,
      publishedHe: formatDateHe(p.publishedAtMs || 0),
      downloadAllowed: !!(p.videoUrl || p.audioUrl || p.hasVideoTag)
    };
  });

  const mapIgItems = (igRes) => (igRes.items || []).map(v => ({
    id: itemIdFor('ig_' + v.code),
    type: 'video',
    title: v.title,
    postText: v.postText || '',
    postAuthor: igRes.handle ? `@${igRes.handle}` : '',
    audioUrl: '',
    mediaUrl: '',
    pageUrl: v.url,
    youtubeUrl: v.url,
    source: igRes.handle ? `Instagram @${igRes.handle}` : 'Instagram',
    downloadAllowed: true
  }));

  const mapSocialItems = (plat, spRes) => {
    const platLabel = plat === 'twitter' ? 'X (Twitter)' : (plat === 'tiktok' ? 'TikTok' : 'Facebook');
    return (spRes.items || []).map(v => ({
      id: itemIdFor(`${plat}_` + v.url),
      type: 'video',
      title: v.title,
      postText: v.postText || '',
      postAuthor: v.author || '',
      postDateHe: v.dateStr || '',
      audioUrl: v.directVideoUrl || '',
      mediaUrl: v.directVideoUrl || '',
      pageUrl: v.url,
      youtubeUrl: v.url,
      allVideoUrls: v.allVideoUrls || [],
      allPhotoUrls: v.allPhotoUrls || [],
      source: v.author ? `${platLabel} ${v.author}` : platLabel,
      downloadAllowed: true
    }));
  };

  const mapYtItems = (ytHits) => (Array.isArray(ytHits) ? ytHits : []).map(hit => {
    const hitUrl = hit.youtubeUrl || hit.url || '';
    const hitVid = hit.videoId || hit.id || ((/(?:v=|\/shorts\/|\/live\/|youtu\.be\/)([a-zA-Z0-9_-]{11})/.exec(hitUrl) || [])[1]) || crypto.randomBytes(4).toString('hex');
    const resolvedUrl = hitUrl || `https://www.youtube.com/watch?v=${hitVid}`;
    return {
      id: `yt_${hitVid}`,
      type: 'youtube',
      title: clip(hit.title || q, 90),
      youtubeUrl: resolvedUrl,
      pageUrl: resolvedUrl,
      audioUrl: '',
      source: hit.channel || hit.author || 'YouTube',
      durationText: hit.durationText || '',
      downloadAllowed: true
    };
  });

  if (!explicitPlatform && q) {
    // 0. חיפוש חוצה-פלטפורמות מקבילי בכל הרשתות הזמינות כשלא צוינה רשת ספציפית!
    const fanDeadline = Math.min(deadline, Date.now() + 10000);
    const bounded = (p, fb) => Promise.race([p, sleep(Math.max(2500, fanDeadline - Date.now())).then(() => fb)]).catch(() => fb);
    const tgFilter = mType === 'video' ? 'video' : (mType === 'photo' ? 'photo' : (mType === 'document' ? 'document' : 'all'));
    const perLimit = Math.min(5, Math.max(3, Math.ceil(limit / 2)));
    const newest = /אחרונ|חדש/i.test(q);

    const [tgRes, igRes, ttRes, twRes, fbRes, ytRes, globalRes] = await Promise.all([
      bounded(searchTelegramGlobalVideos({ query: [q, args.keyword_filter].filter(Boolean).join(' '), mediaType: tgFilter, limit: perLimit, webSearchFn: webFn }), { items: [] }),
      bounded(searchInstagramVideos({ query: q, limit: perLimit, webSearchFn: webFn }), { items: [] }),
      bounded(searchSocialPlatformVideos({ platform: 'tiktok', query: q, limit: perLimit, webSearchFn: webFn }), { items: [] }),
      bounded(searchSocialPlatformVideos({ platform: 'twitter', query: q, limit: perLimit, webSearchFn: webFn }), { items: [] }),
      bounded(searchSocialPlatformVideos({ platform: 'facebook', query: q, limit: perLimit, webSearchFn: webFn }), { items: [] }),
      bounded(searchYoutubeVideos(q, { limit: perLimit, newestFirst: newest }), []),
      bounded(searchGlobalMedia({ query: q, mediaType: mType, source: 'all', limit: perLimit }), [])
    ]);

    const namedBuckets = [
      { plat: 'Telegram', list: mapTgItems(tgRes.items || [], '') },
      { plat: 'Instagram', list: mapIgItems(igRes) },
      { plat: 'X (Twitter)', list: mapSocialItems('twitter', twRes) },
      { plat: 'TikTok', list: mapSocialItems('tiktok', ttRes) },
      { plat: 'Facebook', list: mapSocialItems('facebook', fbRes) },
      { plat: 'YouTube', list: mapYtItems(ytRes) },
      { plat: 'Global Free Media', list: Array.isArray(globalRes) ? globalRes : [] }
    ];
    resolvedMeta.platforms_searched = namedBuckets.map(b => b.plat);
    resolvedMeta.platforms_with_hits = namedBuckets.filter(b => b.list.length > 0).map(b => b.plat);

    const seenKeys = new Set();
    let round = 0;
    while (items.length < limit && round < 8) {
      let added = false;
      for (const b of namedBuckets) {
        const candidate = b.list[round];
        if (!candidate) continue;
        const k = String(candidate.pageUrl || candidate.id || candidate.title || '').toLowerCase();
        if (k && !seenKeys.has(k) && items.length < limit) {
          seenKeys.add(k);
          items.push(candidate);
          added = true;
        }
      }
      if (!added) break;
      round++;
    }
  } else if (isTgReq) {
    const mediaFilter = mType === 'video' ? 'video' : (mType === 'photo' ? 'photo' : (mType === 'document' ? 'document' : 'all'));
    let tgItems = [];
    if (args.telegram_channel) {
      const kw = String(args.keyword_filter || (q && q !== args.telegram_channel ? q : '')).trim();
      const tgRes = await deepScrapeTelegramChannel(String(args.telegram_channel).trim(), {
        keyword: kw, mediaType: mediaFilter, limit, maxPages: 4, webSearchFn: webFn
      }).catch(() => ({ items: [] }));
      if (tgRes.channel) resolvedMeta.telegram_channel = '@' + tgRes.channel;
      tgItems = tgRes.items || [];
    }
    if (!tgItems.length && (q || args.telegram_channel)) {
      const gRes = await searchTelegramGlobalVideos({
        query: [args.telegram_channel, q, args.keyword_filter].filter(Boolean).join(' '),
        mediaType: mediaFilter, limit, webSearchFn: webFn
      }).catch(() => ({ items: [], channelsSearched: [] }));
      if (gRes.channel) resolvedMeta.telegram_channel = '@' + gRes.channel;
      else if (gRes.channelsSearched && gRes.channelsSearched.length) resolvedMeta.telegram_channels = gRes.channelsSearched.map(c => '@' + c);
      tgItems = gRes.items || [];
    }
    items = mapTgItems(tgItems, resolvedMeta.telegram_channel ? resolvedMeta.telegram_channel.replace(/^@/, '') : '');
  } else if (isIgReq) {
    const igRes = await searchInstagramVideos({
      query: q, instagramHandle: String(args.instagram_handle || '').trim(), limit, webSearchFn: webFn
    });
    if (igRes.handle) resolvedMeta.instagram_handle = '@' + igRes.handle;
    items = mapIgItems(igRes);
  } else if (socialPlat) {
    const spRes = await searchSocialPlatformVideos({ platform: socialPlat, query: q, limit, webSearchFn: webFn }).catch(() => ({ items: [] }));
    items = mapSocialItems(socialPlat, spRes);
  } else if (isYtReq) {
    const ytHits = await searchYoutubeVideos(q, { limit, newestFirst: /אחרונ|חדש/i.test(q) }).catch(() => []);
    items = mapYtItems(ytHits);
  } else {
    items = await searchGlobalMedia({
      query: q, mediaType: mType, source: src, telegramChannel: args.telegram_channel || '', limit
    });
  }

  if (!items.length) {
    return {
      status: 'not_found',
      ...resolvedMeta,
      message: `לא נמצאו תוצאות מתאימות (${isTgReq ? 'בטלגרם' : (isIgReq ? 'באינסטגרם' : (socialPlat || (isYtReq ? 'ביוטיוב' : 'בכל הרשתות החברתיות והמדיה החופשית')))}).`
    };
  }
  await rememberFoundItems(s, items);
  if (s) {
    s.workingMemory = s.workingMemory || {};
    s.workingMemory.lastMedia = items.map(x => `${x.id}: ${x.title} (${x.source})`).join(' | ');
  }
  return {
    status: 'ok',
    ...resolvedMeta,
    count: items.length,
    items: items.map(it => ({
      item_id: it.id,
      title: it.title,
      type: it.type,
      source: it.source,
      duration: it.durationText || '',
      published: it.publishedHe || '',
      download_allowed: !!it.downloadAllowed,
      url: it.pageUrl || ''
    })),
    instruction_to_model: 'אפשר לשלוח סרטון למייל (email_media עם item_id ו-media_type="video") או להשמיע את השמע בטלפון (play_media_item), או להציע בחירה בהקשה [[CHOICES:...]].'
  };
}

// ============================================================================
// מזג אוויר (Google Weather, ובגיבוי Open-Meteo) ויוטיוב (חיפוש וקישורים בלבד)
// ============================================================================
const WEATHER_DECL = {
  name: 'get_weather',
  description: 'Full weather forecast for 1 to 14 days (default 7) combining Israel Meteorological Service (IMS) + Open-Meteo hourly/daily data. If no city specified, uses caller saved city or Modiin Illit default.',
  parameters: {
    type: 'OBJECT',
    properties: {
      action_announcement: { type: 'STRING', description: 'e.g. "בודק את התחזית המלאה לשבוע הקרוב"' },
      place: { type: 'STRING', description: 'City or address (optional)' },
      days: { type: 'INTEGER', description: '1 to 14 (default 7)' }
    },
    required: ['action_announcement']
  }
};

async function getJson(url, opt, ms, deadline) {
  const r = await http(url, opt, ms, deadline);
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error((j.error && j.error.message) || 'HTTP ' + r.status);
  return j;
}

async function geocodePlace(place, deadline) {
  if (MAPS_KEY) {
    try {
      const j = await getJson('https://places.googleapis.com/v1/places:searchText', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Goog-Api-Key': MAPS_KEY, 'X-Goog-FieldMask': 'places.displayName,places.location' },
        body: JSON.stringify({ textQuery: place, languageCode: 'he', regionCode: 'IL', maxResultCount: 1 })
      }, 9000, deadline);
      const p = (j.places || [])[0];
      if (p && p.location) return { name: (p.displayName && p.displayName.text) || place, lat: p.location.latitude, lon: p.location.longitude };
    } catch (e) { if (isBudget(e)) throw e; }
  }
  const j = await getJson(`https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(place)}&language=he&count=1`, {}, 9000, deadline);
  const p = (j.results || [])[0];
  return p ? { name: p.name, lat: p.latitude, lon: p.longitude } : null;
}

const deg = v => (v && typeof v.degrees === 'number') ? Math.round(v.degrees) : null;

async function googleWeather(loc, days, deadline) {
  const q = `key=${encodeURIComponent(MAPS_KEY)}&location.latitude=${loc.lat}&location.longitude=${loc.lon}&languageCode=he`;
  const [now, fc] = await Promise.all([
    getJson(`https://weather.googleapis.com/v1/currentConditions:lookup?${q}`, {}, 9000, deadline),
    getJson(`https://weather.googleapis.com/v1/forecast/days:lookup?${q}&days=${days}&pageSize=${days}`, {}, 9000, deadline)
  ]);
  const rain = x => (x && x.precipitation && x.precipitation.probability) ? x.precipitation.probability.percent : null;
  return {
    source: 'Google Weather',
    current: {
      temperature_c: deg(now.temperature),
      feels_like_c: deg(now.feelsLikeTemperature),
      condition: now.weatherCondition && now.weatherCondition.description && now.weatherCondition.description.text,
      humidity_percent: now.relativeHumidity,
      wind_kmh: now.wind && now.wind.speed && now.wind.speed.value,
      rain_probability_percent: rain(now)
    },
    forecast: (fc.forecastDays || []).map(d => ({
      date: d.displayDate ? `${d.displayDate.day}/${d.displayDate.month}` : '',
      max_c: deg(d.maxTemperature),
      min_c: deg(d.minTemperature),
      day: d.daytimeForecast && d.daytimeForecast.weatherCondition && d.daytimeForecast.weatherCondition.description && d.daytimeForecast.weatherCondition.description.text,
      rain_probability_day_percent: rain(d.daytimeForecast),
      rain_probability_night_percent: rain(d.nighttimeForecast)
    }))
  };
}

const WMO_HE = code => code === 0 ? 'בהיר' : code <= 3 ? 'מעונן חלקית' : code <= 48 ? 'ערפל' : code <= 57 ? 'טפטוף' :
  code <= 67 ? 'גשם' : code <= 77 ? 'שלג' : code <= 82 ? 'ממטרים' : code <= 86 ? 'ממטרי שלג' : 'סופת רעמים';

async function openMeteoWeather(loc, days, deadline) {
  const j = await getJson(`https://api.open-meteo.com/v1/forecast?latitude=${loc.lat}&longitude=${loc.lon}&current=temperature_2m,apparent_temperature,relative_humidity_2m,wind_speed_10m,weather_code&daily=temperature_2m_max,temperature_2m_min,precipitation_probability_max,weather_code&timezone=auto&forecast_days=${days}`, {}, 9000, deadline);
  const c = j.current || {}, d = j.daily || {};
  return {
    source: 'Open-Meteo',
    current: { temperature_c: Math.round(c.temperature_2m), feels_like_c: Math.round(c.apparent_temperature), condition: WMO_HE(c.weather_code), humidity_percent: c.relative_humidity_2m, wind_kmh: c.wind_speed_10m },
    forecast: (d.time || []).map((t, i) => ({ date: t.slice(8) + '/' + t.slice(5, 7), max_c: Math.round(d.temperature_2m_max[i]), min_c: Math.round(d.temperature_2m_min[i]), day: WMO_HE(d.weather_code[i]), rain_probability_day_percent: d.precipitation_probability_max[i] }))
  };
}

async function runGetWeather(args, s, deadline) {
  const session = (s && s.session) || s;
  const savedCity = session && session.callerMem && session.callerMem.weatherCity;
  const place = clip(args.place, 120);
  const days = Math.min(14, Math.max(1, parseInt(args.days, 10) || 7));

  let cityObj = null;
  if (!place) {
    cityObj = (savedCity && savedCity.name && Number.isFinite(savedCity.lat)) ? savedCity : weatherModule.DEFAULT_CITY;
  } else {
    const loc = await geocodePlace(place, deadline);
    if (!loc) return { error: `לא מצאתי את המקום "${place}"` };
    cityObj = { name: loc.name, lat: loc.lat, lon: loc.lon };
  }

  try {
    const data = await weatherModule.fetchDetailedForecast(cityObj, { days: Math.max(7, days), mapsKey: MAPS_KEY, deadline });
    return {
      status: 'ok',
      place: data.place,
      source: data.source,
      checked_at: nowIsraelInfo().shortStamp,
      current: data.current,
      forecast: data.forecast.slice(0, days).map(d => ({
        date: d.shortDate,
        weekday: d.weekdayHe,
        condition: d.conditionHe,
        min_c: d.minC,
        max_c: d.maxC,
        rain_prob_percent: d.rainProb,
        rain_mm: d.rainMm,
        wind_max_kmh: d.windMaxKmh,
        humidity_percent: d.humidityAvg,
        periods: d.periods,
        ims_text: d.imsText || '',
        tip: d.tipHe || ''
      })),
      ims_country_days: data.imsCountryDays || {},
      official_primary_speech: weatherModule.buildOfficialPrimarySpeech(data),
      weekly_speech: weatherModule.buildWeeklyForecastSpeech(data),
      hourly_today_tomorrow: weatherModule.buildTodayTomorrowHourlySpeech(data),
      ...(days > 7 ? { week2_speech: weatherModule.buildSecondWeekSpeech(data) } : {})
    };
  } catch (e) {
    console.error('runGetWeather error:', e.message);
    return { error: 'לא הצלחתי לקבל נתוני מזג אוויר כרגע' };
  }
}

const YOUTUBE_KEY = String(process.env.YOUTUBE_API_KEY || MAPS_KEY || SEARCH_KEY || '').trim();
const YOUTUBE_DECL = {
  name: 'youtube_search',
  description: 'Search YouTube videos: returns item_id, titles, channels, publish dates, durations and links. Results CAN be played in the phone player (play_media_item) OR downloaded and emailed as MP3 audio or MP4 video with quality choice (360p/480p/720p/1080p) using email_media.',
  parameters: {
    type: 'OBJECT',
    properties: {
      action_announcement: { type: 'STRING', description: 'Specific Hebrew announcement' },
      query: { type: 'STRING' },
      newest_first: { type: 'BOOLEAN' }
    },
    required: ['action_announcement', 'query']
  }
};

function isoDurationHe(iso) {
  const m = /^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/.exec(String(iso || ''));
  if (!m) return '';
  const [h, min, sec] = [m[1], m[2], m[3]].map(v => Number(v || 0));
  return (h ? `${h}:${String(min).padStart(2, '0')}` : String(min)) + ':' + String(sec).padStart(2, '0');
}

async function youtubeLookup(query, newestFirst, deadline, max = 5) {
  const u = new URL('https://www.googleapis.com/youtube/v3/search');
  u.search = new URLSearchParams({ key: YOUTUBE_KEY, part: 'snippet', type: 'video', q: query, maxResults: String(max), regionCode: 'IL', safeSearch: 'strict', order: newestFirst ? 'date' : 'relevance' }).toString();
  const j = await getJson(u.toString(), {}, 10000, deadline);
  const ids = (j.items || []).map(i => i.id && i.id.videoId).filter(Boolean);
  const durations = {};
  if (ids.length) {
    try {
      const v = await getJson(`https://www.googleapis.com/youtube/v3/videos?key=${encodeURIComponent(YOUTUBE_KEY)}&part=contentDetails&id=${ids.join(',')}`, {}, 8000, deadline);
      for (const it of (v.items || [])) durations[it.id] = isoDurationHe(it.contentDetails && it.contentDetails.duration);
    } catch (e) { if (isBudget(e)) throw e; }
  }
  return (j.items || []).filter(i => i.id && i.id.videoId).map(i => ({
    id: i.id.videoId,
    title: decodeHtmlEntities(i.snippet.title),
    channel: decodeHtmlEntities(i.snippet.channelTitle),
    published: formatDateHe(Date.parse(i.snippet.publishedAt)),
    duration: durations[i.id.videoId] || '',
    url: 'https://www.youtube.com/watch?v=' + i.id.videoId
  }));
}

async function runYoutubeSearch(args, s, deadline) {
  const q = clip(args.query, 150);
  if (!q) return { error: 'לא צוין מה לחפש ביוטיוב' };
  let rawResults = [];
  if (YOUTUBE_KEY) {
    try { rawResults = await youtubeLookup(q, !!args.newest_first, deadline, 5); }
    catch (e) { if (isBudget(e)) throw e; }
  }
  if (!rawResults.length) {
    try { rawResults = await searchYoutubeVideos(q, { limit: 6, newestFirst: !!args.newest_first }); } catch (e) {}
  }
  if (!rawResults.length) return { status: 'not_found' };

  const items = rawResults.map(v => {
    const rawUrl = v.youtubeUrl || v.url || (v.videoId || v.id ? `https://www.youtube.com/watch?v=${v.videoId || v.id}` : '');
    const vid = v.videoId || v.id || ((/(?:v=|\/shorts\/|\/live\/|youtu\.be\/)([a-zA-Z0-9_-]{11})/.exec(rawUrl) || [])[1]) || crypto.randomBytes(4).toString('hex');
    const finalUrl = rawUrl || `https://www.youtube.com/watch?v=${vid}`;
    return {
      id: `yt_${vid}`,
      type: 'youtube',
      title: v.title || 'סרטון מיוטיוב',
      youtubeUrl: finalUrl,
      pageUrl: finalUrl,
      audioUrl: '',
      source: v.channel || v.author || 'YouTube',
      publishedHe: v.published || '',
      downloadAllowed: true
    };
  });
  await rememberFoundItems(s, items);

  const results = rawResults.map((v, i) => ({
    item_id: items[i].id,
    title: v.title,
    channel: v.channel || v.author || '',
    published: v.published || '',
    duration: v.duration || v.durationText || '',
    url: items[i].youtubeUrl
  }));
  return {
    status: 'ok',
    results,
    instruction_to_model: 'אפשר להאזין בטלפון (play_media_item עם item_id) או להוריד ולשלוח למייל כאודיו MP3 או כווידאו MP4 באיכויות 360p/480p/720p/1080p דרך email_media (קובץ מעל 24 מ"ב יפוצל אוטומטית לחלקים).'
  };
}

// ============================================================================
// כלי מדיה: שירים מלאים, פודקאסטים, ספרייה אישית, מעקב זמרים
// ============================================================================
const FIND_SONGS_DECL = {
  name: 'find_songs',
  description: 'Find FULL songs/singles that Jewish-music news sites publish openly, by artist and/or song title. Returns item_id values for play_media_item / email_media. Empty artist = latest singles.',
  parameters: {
    type: 'OBJECT',
    properties: {
      action_announcement: { type: 'STRING', description: 'e.g. "מחפש שיר חדש של בערי וובר"' },
      artist: { type: 'STRING', description: 'Artist name in Hebrew' },
      artist_aliases: { type: 'ARRAY', items: { type: 'STRING' }, description: 'Alternative spellings in Hebrew and English, e.g. ["בערי וועבר","Beri Weber"]' },
      song_title: { type: 'STRING', description: 'Only if the caller named a song' }
    },
    required: ['action_announcement']
  }
};

const BROWSE_PODCASTS_DECL = {
  name: 'browse_podcasts',
  description: 'Search Hebrew podcasts, shiurim and radio news; returns shows and latest episodes with item_id values and what the caller heard last.',
  parameters: {
    type: 'OBJECT',
    properties: {
      action_announcement: { type: 'STRING' },
      query: { type: 'STRING', description: 'Show name or topic; empty for recommendations' },
      show_id: { type: 'STRING', description: 'List episodes of this show' }
    },
    required: ['action_announcement']
  }
};

const PLAY_MEDIA_ITEM_DECL = {
  name: 'play_media_item',
  description: 'Play in the personal phone player or jump directly to live TV news channels (14, 11, 12, 13) / live radio. Use item_id from a tool result, show_id with episode, resume=true, or live_radio/live_station.',
  parameters: {
    type: 'OBJECT',
    properties: {
      action_announcement: { type: 'STRING' },
      item_id: { type: 'STRING' },
      show_id: { type: 'STRING' },
      episode: { type: 'STRING', description: '"latest", "next", "previous", "resume", or a number (1=newest)' },
      resume: { type: 'BOOLEAN' },
      live_radio: { type: 'BOOLEAN', description: 'Transfer to live radio or live Israeli news TV channels (11, 12, 13, 14)' },
      live_station: { type: 'STRING', description: 'Optional live channel/station to jump directly into: "tv14" (Channel 14 / עכשיו 14), "tv11" (Kan 11 / כאן 11), "tv12" (Keshet 12 / חדשות 12), "tv13" (Reshet 13 / חדשות 13), "tv" (live TV news menu), or radio "1"-"8" / station name.' }
    },
    required: ['action_announcement']
  }
};

const MY_LIBRARY_DECL = {
  name: 'my_library',
  description: 'Manage the caller personal saved audio library & subfolders: list items (optionally by folder), list/create subfolders, move an item to a subfolder, open the interactive Saved Audio Player extension (/8), delete, or mark/unmark favorite.',
  parameters: {
    type: 'OBJECT',
    properties: {
      action_announcement: { type: 'STRING' },
      action: { type: 'STRING', description: '"list" | "list_folders" | "create_folder" | "move_folder" | "open_player" | "delete" | "favorite" | "unfavorite"' },
      item_id: { type: 'STRING', description: 'Item ID for move_folder / delete / favorite' },
      folder: { type: 'STRING', description: 'Subfolder name in Hebrew (e.g. "מוזיקה", "הקלטות", "פודקאסטים ושיעורים", "כללי", or custom folder name)' }
    },
    required: ['action_announcement', 'action']
  }
};

const EMAIL_MEDIA_DECL = {
  name: 'email_media',
  description: 'Download & email 1-10 videos/audios (Telegram, Instagram, TikTok, X, Facebook, YouTube, SoundCloud) with post text & album_index.html. Supports item_ids, urls, or query+source+count. Only set transcribe_and_summarize=true if explicitly requested.',
  parameters: {
    type: 'OBJECT',
    properties: {
      action_announcement: { type: 'STRING', description: 'Masculine Hebrew status' },
      item_id: { type: 'STRING' },
      item_ids: { type: 'ARRAY', items: { type: 'STRING' }, description: '2-10 item_id values' },
      youtube_url: { type: 'STRING', description: 'Direct media/social URL' },
      urls: { type: 'ARRAY', items: { type: 'STRING' } },
      query: { type: 'STRING' },
      source: { type: 'STRING', description: '"all" (default, searches all socials), "telegram", "instagram", "tiktok", "twitter", "facebook", "youtube"' },
      telegram_channel: { type: 'STRING' },
      instagram_handle: { type: 'STRING', description: 'ASCII username without @' },
      count: { type: 'INTEGER', description: '1-10 (default 1)' },
      media_type: { type: 'STRING', description: '"video"|"audio"' },
      quality: { type: 'STRING', description: '"360p"|"480p"|"720p"|"1080p"' },
      transcribe_and_summarize: { type: 'BOOLEAN', description: 'True ONLY when explicitly requested' },
      bundle_as_zip: { type: 'BOOLEAN' },
      recipient_email: { type: 'STRING' }
    },
    required: ['action_announcement']
  }
};

const SUMMARIZE_VIDEO_DECL = {
  name: 'summarize_video',
  description: 'Transcribe & summarize a video ONLY when explicitly requested (Telegram, IG, TikTok, X, FB, YouTube).',
  parameters: {
    type: 'OBJECT',
    properties: {
      action_announcement: { type: 'STRING' },
      item_id: { type: 'STRING' },
      url: { type: 'STRING' },
      query: { type: 'STRING' },
      source: { type: 'STRING', description: '"all"|"telegram"|"instagram"|"tiktok"|"twitter"|"facebook"|"youtube"' },
      telegram_channel: { type: 'STRING' },
      send_email: { type: 'BOOLEAN' },
      recipient_email: { type: 'STRING' }
    },
    required: ['action_announcement']
  }
};

const FOLLOW_SOCIAL_TOPIC_DECL = {
  name: 'follow_social_topic',
  description: 'Manage permanent Telegram/topic follows ("add","list","remove","check_now"). Manageable in ext 8 key 7.',
  parameters: {
    type: 'OBJECT',
    properties: {
      action_announcement: { type: 'STRING' },
      action: { type: 'STRING', description: '"add"|"list"|"remove"|"check_now"' },
      telegram_channel: { type: 'STRING' },
      keyword: { type: 'STRING' },
      notify: { type: 'STRING', description: '"tzintuk"|"email"|"both"' },
      follow_id: { type: 'STRING' }
    },
    required: ['action_announcement']
  }
};

const FOLLOW_ARTIST_DECL = {
  name: 'follow_artist',
  description: 'Follow artist for free tzintuk on new releases, or unfollow.',
  parameters: {
    type: 'OBJECT',
    properties: {
      action_announcement: { type: 'STRING' },
      artist: { type: 'STRING' },
      artist_aliases: { type: 'ARRAY', items: { type: 'STRING' } },
      unfollow: { type: 'BOOLEAN' }
    },
    required: ['action_announcement', 'artist']
  }
};

const RECORD_LIVE_STREAM_DECL = {
  name: 'record_live_stream',
  description: 'Record live radio (1-8) or TV news (14,11,12,13) NOW ("start") or FUTURE ("schedule" with Yemot wake-up) in audio MP3 or video MP4 ("360p".."source"). Also "list_scheduled","cancel_scheduled","status","stop".',
  parameters: {
    type: 'OBJECT',
    properties: {
      action_announcement: { type: 'STRING', description: 'Short Hebrew status e.g. "מתזמן הקלטת וידאו של ערוץ 14 לשעה 20:00"' },
      action: { type: 'STRING', description: '"start"|"schedule"|"list_scheduled"|"cancel_scheduled"|"status"|"stop"' },
      station: { type: 'STRING', description: '"tv14","tv11","tv12","tv13", or radio "1"-"8"' },
      minutes: { type: 'INTEGER', description: '1-1000' },
      start_time: { type: 'STRING', description: 'Future Israel time e.g. "20:00","מחר 08:00","+30m"' },
      schedule_id: { type: 'STRING' },
      media_mode: { type: 'STRING', description: '"audio"|"video"' },
      video_quality: { type: 'STRING', description: '"360p"|"480p"|"720p"|"1080p"|"source"' },
      delivery: { type: 'STRING', description: '"save"|"email"|"both"' },
      recipient_email: { type: 'STRING' }
    },
    required: ['action_announcement']
  }
};

const foundItems = new Map();
const showEpisodeCache = {};

async function rememberFoundItems(s, items) {
  if (!items.length) return;
  s.found = s.found || {};
  for (const it of items) {
    s.found[it.id] = it;
    foundItems.delete(it.id);
    foundItems.set(it.id, it);
  }
  while (foundItems.size > 600) foundItems.delete(foundItems.keys().next().value);
  if (s.ph) {
    updateCallerMemory(s.ph, mem => {
      const ids = new Set(items.map(i => i.id));
      mem.found = [...items, ...mem.found.filter(i => !ids.has(i.id))].slice(0, 30);
    }).catch(() => {});
  }
}

function findMediaItem(s, id) {
  if (!id) return null;
  const mem = s.callerMem || {};
  return (mem.library || []).find(x => x.id === id) ||
    (s.found && s.found[id]) ||
    (mem.found || []).find(x => x.id === id) ||
    ((mem.alerts || []).map(a => a.item).find(x => x && x.id === id)) ||
    musicStore.tracks.find(x => x.id === id) ||
    foundItems.get(id) || null;
}

async function runFindSongs(args, s, deadline) {
  const params = { artist: clip(args.artist, 60), aliases: args.artist_aliases, title: clip(args.song_title, 80) };
  let res = await findFullSongs(params);

  // לא נמצא: חיפוש רשת כללי אחר כתבות באתרים המוכרים
  if (res.status !== 'ok' && GROQ_KEYS.length && (params.artist || params.title) && deadline - Date.now() > 25000) {
    const web = await singleGroqStaggeredQuery(`${params.artist} ${params.title} סינגל חדש להאזנה והורדה site:jdn.co.il OR site:hm-news.co.il OR site:emess.co.il`, 0, deadline);
    if (web.urls && web.urls.length) {
      const second = await findFullSongs({ ...params, extraPageUrls: web.urls });
      if (second.status === 'ok') res = second;
    }
  }

  let youtube = [];
  if (res.status !== 'ok' && (params.artist || params.title)) {
    try {
      youtube = YOUTUBE_KEY
        ? await youtubeLookup(`${params.artist} ${params.title}`.trim(), !params.title, deadline, 3)
        : await searchYoutubeVideos(`${params.artist} ${params.title}`.trim(), 3);
    } catch (e) { if (isBudget(e)) throw e; }
  }

  const ytItems = (youtube || []).map(v => {
    const rawUrl = v.youtubeUrl || v.url || (v.videoId || v.id ? `https://www.youtube.com/watch?v=${v.videoId || v.id}` : '');
    const vid = v.videoId || v.id || ((/(?:v=|\/shorts\/|\/live\/|youtu\.be\/)([a-zA-Z0-9_-]{11})/.exec(rawUrl) || [])[1]) || crypto.randomBytes(4).toString('hex');
    const finalUrl = rawUrl || `https://www.youtube.com/watch?v=${vid}`;
    return {
      id: `yt_${vid}`,
      type: 'youtube',
      title: v.title || 'תוצאה מיוטיוב',
      youtubeUrl: finalUrl,
      pageUrl: finalUrl,
      audioUrl: '',
      source: v.channel || v.author || 'YouTube',
      publishedHe: v.published || '',
      downloadAllowed: true
    };
  });

  await rememberFoundItems(s, [...res.songs, ...ytItems]);
  const songs = res.songs.map(x => ({
    item_id: x.id, title: x.title, source: x.source, published: x.publishedHe || 'תאריך לא ידוע',
    download_by_email: !!x.downloadAllowed, from_video_clip: x.mediaKind === 'video',
    ...(x.albumArticle ? { note: 'כתבה על אלבום: הקובץ עשוי להיות שיר אחד או טעימה מהאלבום, לא האלבום כולו' } : {}),
    ...(x.possibleSample ? { note: 'ייתכן שזו טעימה ולא שיר מלא' } : {}),
    ...(x.titleMatch === false ? { artist_only_in_file_name: true } : {})
  }));
  const ytViews = ytItems.map((x, idx) => ({
    item_id: x.id,
    title: x.title,
    channel: x.source,
    duration: (youtube[idx] && (youtube[idx].duration || youtube[idx].durationText)) || '',
    url: x.youtubeUrl
  }));
  s.workingMemory = s.workingMemory || {};
  s.workingMemory.lastMedia = songs.length
    ? songs.map(x => `${x.item_id}="${x.title}" (${x.published})`).join('; ')
    : (ytViews.length ? ytViews.map(x => `${x.item_id}="${x.title}"`).join('; ') : `לא נמצא שיר מלא עבור ${params.artist} ${params.title}`);

  return {
    status: res.status === 'ok' ? 'ok' : (ytViews.length ? 'youtube_only' : res.status),
    songs,
    searched_sources: res.searched_sources,
    sources_that_failed: res.failed_sources,
    pages_where_download_is_blocked_by_publisher: res.blocked_pages,
    commercial_releases: res.commercial_releases,
    youtube_results: ytViews,
    instruction_to_model: songs.length
      ? 'הצג את השירים עם תאריך הפרסום. להשמעה: play_media_item עם item_id, לשליחה במייל (MP3/MP4): email_media.'
      : (ytViews.length
        ? 'נמצאו תוצאות ביוטיוב שאפשר גם להשמיע (play_media_item) וגם לשלוח במייל כקובץ שמע MP3 או וידאו MP4 עם בחירת איכות (email_media). הצע למתקשר.'
        : 'לא נמצא שיר מלא להורדה. אמור זאת בכנות, ציין אילו מקורות נבדקו ומה כן נמצא, והצע מעקב עם צנתוק. אל תשמיע שיר אחר.')
  };
}

const showView = (s, sh) => {
  const prog = s.callerMem && s.callerMem.episodeProgress ? s.callerMem.episodeProgress[sh.id] : null;
  return {
    show_id: sh.id, name: sh.name, category: sh.category, type: sh.type, description: sh.description,
    caller_last_heard: prog ? `"${prog.lastEpisodeTitle}" (${prog.updatedAt})` : 'טרם האזין'
  };
};

const episodeItem = (show, showName, ep) => ({
  id: itemIdFor(ep.audioUrl),
  type: 'episode',
  title: `${showName} - ${ep.title}`.slice(0, 110),
  showId: show.id,
  showName,
  guid: ep.guid,
  audioUrl: ep.audioUrl,
  pageUrl: '',
  source: showName,
  publishedHe: ep.pubDate,
  downloadAllowed: true,
  maxDurationSec: show.maxDurationSec || 0
});

async function findShow(id) {
  const list = await searchPodcastsDirectory('', RADIO_FEEDS);
  return list.find(x => x.id === id) || null;
}

async function runBrowsePodcasts(args, s) {
  const q = clip(args.query, 80);
  let shows;
  if (args.show_id) {
    const one = await findShow(String(args.show_id));
    shows = one ? [one] : [];
  } else {
    shows = await searchPodcastsDirectory(q, RADIO_FEEDS);
  }
  if (!shows.length) return { status: 'not_found', message: 'לא נמצאה תוכנית תואמת. אל תציע תוכנית אחרת כאילו היא המבוקשת.' };
  const out = { status: 'ok', shows: shows.slice(0, 8).map(sh => showView(s, sh)) };
  const top = shows[0];
  if ((q || args.show_id) && top.type !== 'live_stream') {
    try {
      const feed = await fetchShowEpisodes(top.url, 8);
      const items = feed.episodes.map(ep => episodeItem(top, feed.showTitle || top.name, ep));
      await rememberFoundItems(s, items);
      out.top_match = {
        show_id: top.id, name: top.name,
        episodes: items.map(i => ({ item_id: i.id, title: i.title, published: i.publishedHe })),
        headlines: feed.headlines.slice(0, 6)
      };
    } catch (e) { out.top_match_error = 'לא ניתן היה לטעון את הפרקים כרגע'; }
  }
  s.workingMemory = s.workingMemory || {};
  s.workingMemory.lastMedia = JSON.stringify(out).slice(0, 900);
  return out;
}

const lastPlayedEntry = mem => ((mem && mem.library) || []).filter(e => e.lastPlayedAt).sort((a, b) => b.lastPlayedAt - a.lastPlayedAt)[0] || null;

async function runPlayMediaItem(args, s, deadline) {
  if (args.live_radio || args.live_station) {
    if (!LIVE_STREAM_EXT) return { error: 'שלוחת השידור החי לא מוגדרת' };
    const reqStation = String(args.live_station || '').trim();
    const isTvMenuOnly = /^(?:tv|news_tv|ערוצי\s*חדשות|טלוויזיה)$/i.test(reqStation);
    const st = (!isTvMenuOnly && reqStation) ? resolveLiveStation(reqStation) : null;
    if (st) {
      ensureStationStreamer(st);
      if (s.ph) pendingRadioTarget.set(s.ph, { station: st.sub, view: st.category || 'radio', at: Date.now() });
      s.transferNotice = `מעביר אותך לשידור החי של ${st.name}`;
    } else if (isTvMenuOnly) {
      if (s.ph) pendingRadioTarget.set(s.ph, { station: '', view: 'tv', at: Date.now() });
      s.transferNotice = 'מעביר אותך לערוצי החדשות בשידור חי';
    }
    s.transferToExt = '/' + LIVE_STREAM_EXT;
    return { status: 'transferring_to_live_stream', station: st ? st.name : (isTvMenuOnly ? 'tv_menu' : 'menu') };
  }

  let item = args.item_id ? findMediaItem(s, String(args.item_id).trim()) : null;
  if (args.item_id && !item) return { error: 'הפריט לא נמצא. חפש אותו מחדש ואל תשמיע פריט אחר.' };

  if (!item && args.show_id) {
    const show = await findShow(String(args.show_id));
    if (!show) return { error: 'התוכנית לא נמצאה' };
    if (show.type === 'live_stream') {
      const st = resolveLiveStation(show.id || show.name);
      if (st) {
        ensureStationStreamer(st);
        if (s.ph) pendingRadioTarget.set(s.ph, { station: st.sub, view: st.category || 'radio', at: Date.now() });
        s.transferNotice = `מעביר אותך לשידור החי של ${st.name}`;
      }
      s.transferToExt = '/' + LIVE_STREAM_EXT;
      return { status: 'transferring_to_live_stream', station: st ? st.name : 'menu' };
    }
    const feed = await fetchShowEpisodes(show.url, 30);
    const showName = feed.showTitle || show.name;
    if (!feed.episodes.length) {
      if (!feed.headlines.length) return { error: 'לא נמצאו פרקים או מבזקים בפיד' };
      return {
        status: 'headlines_ready_to_read', station: showName, headlines: feed.headlines.slice(0, 7),
        instruction_to_model: 'אין קובץ שמע. הקרא את הכותרות עם התאריך שלהן.'
      };
    }
    const wanted = String(args.episode || (args.resume ? 'resume' : 'latest')).trim().toLowerCase();
    const prog = s.callerMem && s.callerMem.episodeProgress ? s.callerMem.episodeProgress[show.id] : null;
    const ep = /^\d+$/.test(wanted)
      ? pickEpisode(feed.episodes, { number: Number(wanted) })
      : pickEpisode(feed.episodes, { relative: wanted === 'resume' && !prog ? 'latest' : wanted, lastGuid: prog && prog.guid });
    if (!ep) {
      return {
        error: wanted === 'next' ? 'אין פרק חדש יותר מזה ששמעת, או שהפרק הקודם כבר לא מופיע בפיד'
          : 'הפרק המבוקש לא נמצא בפיד'
      };
    }
    item = episodeItem(show, showName, ep);
    await rememberFoundItems(s, [item]);
  }

  if (!item && (args.resume || args.episode === 'resume')) item = lastPlayedEntry(s.callerMem);
  if (!item) return { error: 'לא צוין מה להשמיע, ואין השמעה קודמת להמשיך' };

  const entry = await ensureInLibrary(s, item, deadline);
  s.transferToPlayer = { entry };
  return {
    status: 'ready_transferring_to_player',
    title: entry.title,
    duration_minutes: entry.durationSec ? Math.round(entry.durationSec / 60) : null
  };
}

// ---- ספרייה אישית: תיקייה קבועה לכל פריט, כדי שימות המשיח תזכור את נקודת העצירה ----
const playerRootFor = s => `/${MEDIA_PLAYER_EXT}/${s && s.ph ? s.ph : '0' + digitsOnly((s && s.id) || '0').slice(-8)}`;
const PLAYER_API_ENABLED = !!PUBLIC_URL && process.env.PLAYER_API !== '0';

function playerIni(title) {
  const api = PLAYER_API_ENABLED;
  return [
    'type=playfile',
    `title=${clip(title, 40) || 'נגן אישי'}`,
    'say_details_message=no',
    'listening_mark=yes',
    'star_extension=yes',
    'start=min',
    'last_play_auto=yes',
    'last_play_stop_type=exit,hangup,bookmark',
    // מקשי השמעה רגילים! 0 חוזר לשיחה עם נחום; * לתפריט הראשי; 8 מרכז את כל הפעולות (מייל, תיקיות, סימניות, נגן והסבר)
    'control_play0=go_to_folder',
    `playfile_control_play_0_goto=/${CHAT_EXT}`,
    'control_play*=go_to_folder',
    'playfile_control_play_*_goto=/',
    api ? 'control_play8=send_api' : 'control_play8=go_to_folder',
    api ? '' : `playfile_control_play_8_goto=/${MEDIA_PLAYER_EXT}`,
    api ? `api_link=${PUBLIC_URL}/player${API_SECRET ? '?key=' + encodeURIComponent(API_SECRET) : ''}` : '',
    api ? `api_end_goto=/${CHAT_EXT}` : '',
    `playfile_end_goto=/${MEDIA_PLAYER_EXT}`,
    `playfile_error_goto=/${CHAT_EXT}`
  ].filter(Boolean).join('\n');
}

async function ffmpegDuration(file) {
  if (!FFMPEG) return 0;
  try {
    await execFileP(FFMPEG, ['-hide_banner', '-i', file], { timeout: 20000 });
  } catch (e) {
    const m = /Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/.exec(String(e.stderr || ''));
    if (m) return Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]);
  }
  return 0;
}

const DOWNLOAD_BROWSER_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

async function downloadToFile(url, file, deadline, maxBytes = 200 * 1024 * 1024) {
  const left = deadline - Date.now();
  if (left < 3000) { const e = new Error('turn budget exhausted'); e.budget = true; throw e; }

  // אם הקישור הוא HLS (.m3u8), מוריד ישירות דרך FFmpeg (עוקף מגבלת 429 של קובץ בודד ב-CDN!)
  if (/\.m3u8(\?|$)/i.test(url) && FFMPEG) {
    await execFileP(FFMPEG, ['-y', '-v', 'error', '-user_agent', DOWNLOAD_BROWSER_UA, '-i', url, '-vn', '-c:a', 'libmp3lame', '-b:a', '128k', '-f', 'mp3', file], {
      timeout: Math.min(90000, left)
    });
    const sz = fs.existsSync(file) ? fs.statSync(file).size : 0;
    if (sz < 2048) throw new UserError('הקובץ שהתקבל מזרם השמע ריק או פגום');
    return sz;
  }

  const r = await safeFetch(url, {
    timeoutMs: Math.min(90000, left),
    headers: { 'User-Agent': DOWNLOAD_BROWSER_UA, 'Accept': 'audio/*,video/*,*/*' }
  });
  if (!r.ok) {
    const err = new UserError(`הורדת הקובץ נכשלה (שגיאה ${r.status})`);
    err.httpStatus = r.status;
    throw err;
  }
  const out = fs.createWriteStream(file);
  const reader = r.body.getReader();
  let got = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      got += value.length;
      if (got > maxBytes) { reader.cancel().catch(() => {}); throw new UserError('קובץ המדיה גדול מדי'); }
      if (!out.write(value)) await new Promise(res => out.once('drain', res));
    }
  } finally {
    await new Promise(res => out.end(res));
  }
  if (got < 2048) throw new UserError('הקובץ שהתקבל ריק או פגום');
  return got;
}

async function trackFonDownloaderProgress(dlJobId, { job, sOrTurn, typeLabel = 'הקובץ', formatLabel = 'MP3' } = {}) {
  if (job) {
    job.noTimeLimit = true;
    job.lastActivityAt = Date.now();
  }
  const loopStart = Date.now();
  let localLastActive = Date.now();
  let lastSnapshotKey = '';
  let lastPctMilestone = 0;
  let announcedInitialEta = false;
  let announcedConvert = false;
  let lastConvertMilestone = 0;
  let announcedSplit = false;
  let lastProgressTextAt = 0;
  let st = null;

  while (true) {
    if (job && job.cancelled) throw new Error('cancelled');
    await sleep(1500);
    if (job && job.cancelled) throw new Error('cancelled');

    try {
      st = await pollFonDownloaderJob(dlJobId, 15000);
    } catch (e) {
      if (Date.now() - localLastActive > 6 * 60 * 1000) throw e;
      continue;
    }

    const snapKey = `${st.phase}|${st.percent}|${st.convertPercent}|${st.downloadedBytes}|${st.lastActivityAt}`;
    if (snapKey !== lastSnapshotKey) {
      lastSnapshotKey = snapKey;
      localLastActive = Date.now();
      if (job) job.lastActivityAt = localLastActive;
    }

    if (st.status === 'ready') return st;
    if (st.status === 'error') throw new Error(st.errorHe || st.error || 'הורדת המדיה נכשלה');

    if (st.phase === 'downloading') {
      const pct = Number(st.percent) || 0;
      const etaTxt = formatEtaHe(st.etaSec);
      const milestone = Math.floor(pct / 20) * 20;

      if (!announcedInitialEta && (Date.now() - loopStart) >= 3500 && Number.isFinite(st.etaSec) && st.etaSec >= 12 && pct < 20) {
        announcedInitialEta = true;
        lastProgressTextAt = Date.now();
        pushJobProgress(job, sOrTurn, `מוריד את ${typeLabel}, צפי הורדה ${etaTxt}`, { force: true, kind: 'percent' });
      } else if (milestone >= 20 && milestone <= 80 && milestone > lastPctMilestone) {
        lastPctMilestone = milestone;
        announcedInitialEta = true;
        lastProgressTextAt = Date.now();
        pushJobProgress(job, sOrTurn, `מוריד את ${typeLabel}, ${milestone} אחוז הושלמו${etaTxt ? ', ' + etaTxt : ''}`, { force: true, kind: 'percent' });
      } else if (Date.now() - lastProgressTextAt >= 18000) {
        lastProgressTextAt = Date.now();
        const pctPart = pct > 0 ? `, ${pct} אחוז הושלמו` : '';
        pushJobProgress(job, sOrTurn, `עדיין מוריד את ${typeLabel}${pctPart}${etaTxt ? ', ' + etaTxt : ''}`, { kind: 'percent' });
      }
    } else if (st.phase === 'converting') {
      const convPct = Number(st.convertPercent) || 0;
      const convEta = formatEtaHe(st.convertEtaSec);
      if (!announcedConvert) {
        announcedConvert = true;
        lastProgressTextAt = Date.now();
        pushJobProgress(job, sOrTurn, `ההורדה הסתיימה במאה אחוז, כעת ממיר את הקובץ ל-${formatLabel}${convEta ? ', ' + convEta : ''}`, { force: true, kind: 'phase' });
      } else {
        const convMilestone = Math.floor(convPct / 25) * 25;
        if (convMilestone >= 25 && convMilestone <= 75 && convMilestone > lastConvertMilestone) {
          lastConvertMilestone = convMilestone;
          lastProgressTextAt = Date.now();
          pushJobProgress(job, sOrTurn, `ממיר את הקובץ ל-${formatLabel}, ${convMilestone} אחוז מההמרה הושלמו${convEta ? ', ' + convEta : ''}`, { force: true, kind: 'percent' });
        } else if (Date.now() - lastProgressTextAt >= 16000) {
          lastProgressTextAt = Date.now();
          const msg = convPct >= 5
            ? `עדיין ממיר ל-${formatLabel}, ${convPct} אחוז מההמרה הושלמו${convEta ? ', ' + convEta : ''}`
            : `עדיין ממיר ומעבד את הקובץ ל-${formatLabel}`;
          pushJobProgress(job, sOrTurn, msg, { kind: 'percent' });
        }
      }
    } else if (st.phase === 'splitting' && !announcedSplit) {
      announcedSplit = true;
      lastProgressTextAt = Date.now();
      const est = st.partCountEst > 1 ? `ל-${st.partCountEst} חלקים נקיים` : 'לחלקים נקיים';
      pushJobProgress(job, sOrTurn, `הקובץ גדול ממגבלת המייל, מפצל ${est} ללא פגיעה באיכות`, { force: true, kind: 'phase' });
    }

    if (Date.now() - localLastActive > 6 * 60 * 1000) {
      throw new Error('ההורדה נתקעה ללא פעילות במשך 6 דקות');
    }
    if (Date.now() - loopStart > 90 * 60 * 1000) {
      throw new Error('ההורדה חרגה ממגבלת הבטיחות המרבית');
    }
  }
}

// מנוע הורדה רב-ערוצי עם תמיכה בשירות fon-downloader (WARP + PO-Token) ליוטיוב + רענון טוקנים
async function downloadMediaSmart(item, file, deadline, maxBytes = 200 * 1024 * 1024, sOrTurn = null) {
  const job = (sOrTurn && (sOrTurn.job || (sOrTurn.session && sOrTurn.session.job))) || null;
  if (job) {
    job.noTimeLimit = true;
    job.budgetMs = Math.max(job.budgetMs || BUDGET, 60 * 60 * 1000);
  }
  const longDeadline = Math.max(deadline || 0, Date.now() + 60 * 60 * 1000);

  const tried = new Set();
  const tryOne = async u => {
    if (!u || tried.has(u)) return false;
    tried.add(u);
    await downloadToFile(u, file, longDeadline, maxBytes);
    item.audioUrl = u;
    return true;
  };

  let lastErr = null;
  const ytSource = item.youtubeUrl
    || (/youtube\.com|youtu\.be/i.test(item.pageUrl || '') ? item.pageUrl : '')
    || (String(item.id || '').startsWith('yt_') ? `https://www.youtube.com/watch?v=${item.id.slice(3)}` : '');
  if (ytSource && process.env.FON_DOWNLOADER_URL) {
    const quotaCheck = canUseYoutubeDownload(ytSource);
    if (!quotaCheck.allowed) {
      lastErr = Object.assign(
        new Error(`הגעתם למגבלת ההורדות היומית מיוטיוב (${DAILY_DOWNLOAD_LIMIT} הורדות ביום)`),
        { code: 'DAILY_LIMIT_REACHED' }
      );
    } else {
      let dlJobId = '';
      try {
        await syncSavedCookiesToDownloader(false).catch(() => {});
        const started = await startFonDownloaderJob({
          url: ytSource,
          mode: 'audio',
          format: 'mp3',
          maxDurationSec: item.maxDurationSec || 0,
          title: item.title || 'audio'
        }, 55000);
        dlJobId = typeof started === 'string' ? started : (started && started.jobId);
        if (!dlJobId) throw new Error('לא התקבל מזהה הורדה משירות ההורדות');
        const st = await trackFonDownloaderProgress(dlJobId, { job, sOrTurn, typeLabel: 'השמע', formatLabel: 'MP3' });
        const rPart = await safeFetch(getFonDownloaderPartUrl(dlJobId, st.parts[0].index), {
          headers: downloaderHeaders(false),
          timeoutMs: 300000
        });
        if (!rPart.ok) throw new Error(`שגיאה במשיכת השמע (${rPart.status})`);
        const buf = Buffer.from(await rPart.arrayBuffer());
        if (buf.length > maxBytes) throw new UserError('קובץ המדיה גדול מדי');
        if (buf.length < 2048) throw new UserError('קובץ השמע שירד ריק');
        fs.writeFileSync(file, buf);
        if (st.fallbackSource !== 'soundcloud') markYoutubeDownloadUsed(ytSource);
        return;
      } catch (e) {
        if (e.message === 'cancelled' || isBudget(e)) throw e;
        lastErr = e;
      } finally {
        if (dlJobId) Promise.resolve(deleteFonDownloaderJob(dlJobId)).catch(() => {});
      }
    }
  }

  // 1. אם מדובר ב-SoundCloud ויש pageUrl קבוע, נפיק תחילה טוקן טרי כדי למנוע שימוש חוזר שגורם ל-429
  if (item.pageUrl && /soundcloud\.com\//i.test(item.pageUrl)) {
    try {
      const freshSc = await resolveSoundCloudPermalink(item.pageUrl);
      if (freshSc) {
        if (freshSc.progressiveUrl) item.audioUrl = freshSc.progressiveUrl;
        if (freshSc.hlsUrl) item.hlsUrl = freshSc.hlsUrl;
      }
    } catch (e) {}
  }

  const candidates = [
    item.audioUrl,
    item.hlsUrl,
    ...(Array.isArray(item.altAudioUrls) ? item.altAudioUrls : [])
  ].filter(Boolean);

  for (const cand of candidates) {
    try {
      if (await tryOne(cand)) return;
    } catch (e) {
      if (isBudget(e)) throw e;
      lastErr = e;
    }
  }

  // ניסיון חלופי בעת דרישת אימות או מיצוי מכסה ביוטיוב: חיפוש גרסת אודיו ישירה ב-SoundCloud או אתרי המוזיקה
  const lastErrText = String((lastErr && (lastErr.message || lastErr)) || '');
  const isYtAuth = !!(lastErr && /bot|אימות|sign in|login_required/i.test(lastErrText));
  const isYtQuota = !!(lastErr && (lastErr.code === 'DAILY_LIMIT_REACHED' || /DAILY_LIMIT_REACHED|מגבלת ההורדות היומית/i.test(lastErrText)));
  if ((isYtAuth || isYtQuota) && item.title) {
    pushJobProgress(job, sOrTurn, isYtQuota ? 'מכסת יוטיוב היומית מלאה, מחפש גרסה ישירה ממקור חלופי' : 'יוטיוב מבקש אימות כרגע, מחפש גרסה ישירה ממקור חלופי', { force: true, kind: 'phase' });
    try {
      const altRes = await findFullSongs({ title: item.title, limit: 3 });
      const altSong = (altRes && altRes.songs || []).find(s => s && (s.audioUrl || s.hlsUrl) && !/youtube|youtu\.be/i.test(s.audioUrl || ''));
      if (altSong && await tryOne(altSong.audioUrl || altSong.hlsUrl)) return;
    } catch (e) {}
  }

  // ניסיון אחרון: ריענון מלא מהמקור
  if (!(isYtQuota && ytSource)) {
    const refreshed = await refreshMediaUrlIfNeeded(item);
    if (refreshed && !tried.has(refreshed)) {
      await tryOne(refreshed);
      return;
    }
  }

  if (isYtQuota) {
    throw new UserError(`הגעתם למגבלת ההורדות היומית מיוטיוב (${DAILY_DOWNLOAD_LIMIT} הורדות ביום להגנה על החשבון מחסימה). המכסה מתאפסת בחצות.`);
  }
  if (isYtAuth) {
    throw new UserError('יוטיוב חוסם כרגע הורדה משרת ענן ללא אימות, ולא נמצאה גרסה ישירה זמינה ממקור חלופי');
  }
  throw lastErr || new UserError('לא ניתן היה להוריד את קובץ השמע מאף שרת מקור');
}

const libraryBusy = {};
function ensureInLibrary(s, item, deadline) {
  const key = (s.ph || s.id || 'guest') + '|' + (item.audioUrl || item.youtubeUrl || item.id);
  if (!libraryBusy[key]) {
    libraryBusy[key] = prepareLibraryEntry(s, item, deadline).finally(() => { delete libraryBusy[key]; });
  }
  return libraryBusy[key];
}

async function refreshMediaUrlIfNeeded(item) {
  const ytSource = item.youtubeUrl || item.pageUrl || (String(item.id || '').startsWith('yt_') ? item.id.slice(3) : '');
  if (!ytSource) return null;
  try {
    const fresh = await resolveYoutubeAudioUrl(ytSource);
    if (fresh) { item.audioUrl = fresh; return fresh; }
  } catch (e) {}
  return null;
}

async function prepareLibraryEntry(s, item, deadline) {
  if (!TOKEN) throw new UserError('החיבור לימות המשיח לא מוגדר');
  const job = (s && (s.job || (s.session && s.session.job))) || null;
  if (job) {
    job.noTimeLimit = true;
    job.budgetMs = Math.max(job.budgetMs || BUDGET, 60 * 60 * 1000);
  }
  const longDeadline = Math.max(deadline || 0, Date.now() + 60 * 60 * 1000);
  const mem = s.ph ? await loadCallerMemory(s.ph) : null;
  const existing = mem && mem.library.find(e => (item.id && e.id === item.id) || (item.audioUrl && e.audioUrl === item.audioUrl));
  if (existing && (await listYemotWavSet(existing.dir)).has('000')) {
    s.callerMem = mem;
    return existing;
  }

  // מספר תיקייה חדש בכל פעם: שימוש חוזר בתיקייה היה "מוריש" נקודת עצירה של קובץ אחר
  let slot = Math.floor(Date.now() / 1000) % 1000000;
  if (mem && !mem.unsafe) slot = (await updateCallerMemory(s.ph, m => { m.nextSlot += 1; return m.nextSlot; })).result;
  const root = playerRootFor(s);
  const dir = `${root}/${slot}`;

  const tmp = path.join(os.tmpdir(), 'mp_' + crypto.randomBytes(4).toString('hex'));
  const cleanup = () => { for (const x of ['.in', '.wav']) fs.rm(tmp + x, { force: true }, () => {}); };
  let background = false;
  const maxSec = item.maxDurationSec ? Math.min(item.maxDurationSec, MEDIA_MAX_SEC) : MEDIA_MAX_SEC;
  try {
    pushJobProgress(job, s, 'מוריד את קובץ השמע להשמעה', { force: true, kind: 'phase' });
    let directWavReady = false;
    if (item.maxDurationSec && item.maxDurationSec <= 360 && FFMPEG && item.audioUrl && !item.youtubeUrl) {
      try {
        await pipeUrlToFfmpeg(item.audioUrl, [
          '-y', '-t', String(maxSec),
          '-vn', '-af', 'volume=1.15', '-ar', '8000', '-ac', '1', '-c:a', 'pcm_s16le', '-f', 'wav',
          tmp + '.wav'
        ], { timeoutMs: Math.min(45000, Math.max(12000, longDeadline - Date.now())) });
        if (fs.existsSync(tmp + '.wav') && fs.statSync(tmp + '.wav').size > 8000) directWavReady = true;
      } catch (e) {}
    }

    if (!directWavReady) {
      await downloadMediaSmart(item, tmp + '.in', longDeadline, maxSec <= 360 ? 14 * 1024 * 1024 : 200 * 1024 * 1024, s);
    }

    const duration = directWavReady
      ? Math.min(maxSec, (await ffmpegDuration(tmp + '.wav')) || maxSec)
      : await ffmpegDuration(tmp + '.in');
    if (item.type === 'song' && duration && duration < MIN_SONG_SEC) {
      throw new UserError(`הקובץ שנמצא נמשך רק ${Math.round(duration)} שניות, כך שזה לא שיר מלא ולא השמעתי אותו`);
    }
    const total = Math.min(duration || 0, maxSec);
    const parts = directWavReady ? 1 : (total ? Math.max(1, Math.ceil((total - 1) / PART_SEC)) : 1);

    const uploadPart = async (i, partDeadline) => {
      let buf;
      if (i === 0 && directWavReady) {
        buf = fs.readFileSync(tmp + '.wav');
      } else if (FFMPEG) {
        const segDur = Math.min(PART_SEC, Math.max(30, maxSec - i * PART_SEC));
        await execFileP(FFMPEG, ['-y', '-v', 'error', ...(i ? ['-ss', String(i * PART_SEC)] : []), '-t', String(segDur), '-i', tmp + '.in', '-vn', '-af', 'volume=1.15', '-ar', '8000', '-ac', '1', '-c:a', 'pcm_s16le', '-f', 'wav', tmp + '.wav'], {
          timeout: Math.max(120000, partDeadline - Date.now())
        });
        buf = fs.readFileSync(tmp + '.wav');
      } else {
        buf = fs.readFileSync(tmp + '.in');
        if (buf.length > 45 * 1024 * 1024) throw new UserError('הקובץ גדול מדי להעלאה ללא המרה');
      }
      await upload(String(i).padStart(3, '0'), buf, partDeadline, dir, 70000);
    };

    pushJobProgress(job, s, 'מעביר לנגן האישי שלך', { force: true, kind: 'phase' });
    if (!(await writeYemotText(`ivr2:${root}/ext.ini`, `type=playfile\nplayfile_end_goto=/${CHAT_EXT}\nplayfile_error_goto=/${CHAT_EXT}`))) {
      throw new UserError('לא ניתן היה להגדיר את הנגן בימות המשיח');
    }
    if (!(await writeYemotText(`ivr2:${dir}/ext.ini`, playerIni(item.title)))) {
      throw new UserError('לא ניתן היה להגדיר את הנגן בימות המשיח');
    }
    await uploadPart(0, Date.now() + 240000);

    const entry = {
      id: item.id, dir, slot,
      type: item.type || 'song',
      title: item.title, audioUrl: item.audioUrl, pageUrl: item.pageUrl || '', source: item.source || '',
      showId: item.showId || '', showName: item.showName || '', guid: item.guid || '',
      publishedHe: item.publishedHe || '',
      downloadAllowed: item.downloadAllowed !== false,
      durationSec: Math.round(total || duration || 0),
      parts,
      truncatedAtSec: duration > maxSec ? maxSec : 0,
      addedAt: Date.now(), lastPlayedAt: 0,
      favorite: !!(existing && existing.favorite),
      resume: null, bookmark: null,
      cleanIniV71: true
    };

    let evicted = [];
    if (s.ph) {
      const saved = await updateCallerMemory(s.ph, m => {
        const isSameEntry = e => (entry.id && e.id === entry.id) || (entry.audioUrl && e.audioUrl === entry.audioUrl);
        const old = m.library.filter(isSameEntry);
        let list = [entry, ...m.library.filter(e => !isSameEntry(e))];
        if (list.length > LIBRARY_SIZE) {
          const victims = list.slice(1).filter(e => !e.favorite)
            .sort((a, b) => (a.lastPlayedAt || a.addedAt) - (b.lastPlayedAt || b.addedAt))
            .slice(0, list.length - LIBRARY_SIZE);
          list = list.filter(e => !victims.includes(e));
          evicted = victims;
        }
        evicted = [...evicted, ...old];
        m.library = list;
      });
      s.callerMem = saved.mem || s.callerMem;
    }
    for (const e of evicted) if (e.dir && e.dir !== dir) deleteYemotPath(e.dir);

    // חלקים נוספים של קובץ ארוך עולים ברקע עם ניסיון חוזר, כדי שההשמעה תתחיל מיד
    if (parts > 1) {
      background = true;
      (async () => {
        for (let i = 1; i < parts; i++) {
          try { await uploadPart(i, Date.now() + 240000); }
          catch (e) { await sleep(2000); await uploadPart(i, Date.now() + 240000); }
        }
      })().catch(e => console.error('background media part failed:', e.message)).finally(cleanup);
    }
    return entry;
  } finally {
    if (!background) cleanup();
  }
}

function markPlayed(s, entry) {
  entry.lastPlayedAt = Date.now();
  if (!s.ph) return Promise.resolve();
  return updateCallerMemory(s.ph, mem => {
    const e = mem.library.find(x => x.dir === entry.dir);
    if (e) { e.lastPlayedAt = Date.now(); e.resume = null; }
    mem.lastActivity = { type: 'media', entryId: entry.id, title: entry.title, at: Date.now() };
    if (entry.showId) {
      mem.episodeProgress[entry.showId] = {
        showName: entry.showName || entry.title, lastEpisodeTitle: entry.title, guid: entry.guid,
        audioUrl: entry.audioUrl, updatedAt: nowIsraelInfo().shortStamp
      };
    }
  }).catch(() => {});
}

const PLAYER_CONTROLS = 'מקשי ההשמעה רגילים. לתפריט פעולות, שליחה למייל, תיקיות והסבר מקשים הקש 8, לחזרה לנחום הקש 0';

const DEFAULT_LIBRARY_FOLDERS = ['כללי', 'מוזיקה', 'הקלטות', 'פודקאסטים ושיעורים', 'מועדפים'];
function defaultFolderForEntry(e) {
  if (!e) return 'כללי';
  if (e.folder) return String(e.folder).trim();
  if (e.type === 'recording') return 'הקלטות';
  if (e.type === 'song') return 'מוזיקה';
  if (e.type === 'episode') return 'פודקאסטים ושיעורים';
  return 'כללי';
}
function getAllLibraryFolders(mem) {
  const custom = (mem && Array.isArray(mem.libraryFolders)) ? mem.libraryFolders : [];
  const used = ((mem && mem.library) || []).map(e => e.folder).filter(Boolean);
  return uniqueList([...DEFAULT_LIBRARY_FOLDERS, ...custom, ...used]);
}

// בונה את תשובת ההעברה לנגן. s.inPlayer נקבע רק כשהתשובה נשלחת בפועל (ראו applyPlayerTransfer)
async function buildPlayerTransfer(s, entry, position) {
  if (entry && entry.dir && !entry.cleanIniV71 && TOKEN) {
    try {
      if (await writeYemotText(`ivr2:${entry.dir}/ext.ini`, playerIni(entry.title), 8000)) {
        entry.cleanIniV71 = true;
        if (s && s.ph) {
          updateCallerMemory(s.ph, m => {
            const e = (m.library || []).find(x => x.id === entry.id || x.dir === entry.dir);
            if (e) e.cleanIniV71 = true;
          }).catch(() => {});
        }
      }
    } catch (e) {}
  }
  const pos = position || entry.resume;
  const resumeAt = pos && pos.ms > 0 && process.env.RESUME_WITH_MS !== '0' ? pos : null;
  let intro = resumeAt ? `ממשיך את ${entry.title} מהמקום שעצרת` : `מפעיל את ${entry.title}`;
  if (entry.truncatedAtSec) intro += `. הקובץ ארוך, ולכן הועלו רק ${Math.round(entry.truncatedAtSec / 60)} הדקות הראשונות`;
  if (!s.playerExplained) intro += '. ' + PLAYER_CONTROLS;
  const ref = await sysClip(s, intro, 18000);
  const out = resumeAt
    ? `id_list_message=${ref}&go_to_folder_and_play=${entry.dir},${resumeAt.file || '000'},${resumeAt.ms}`
    : `id_list_message=${ref}&go_to_folder=${entry.dir}`;
  return { out, entry };
}

function applyPlayerTransfer(s, transfer) {
  s.inPlayer = { dir: transfer.entry.dir, title: transfer.entry.title, entryId: transfer.entry.id, at: Date.now() };
  s.playerExplained = true;
  s.mode = 'player';
  markPlayed(s, transfer.entry);
}

async function runMyLibrary(args, s) {
  if (!s.ph) return { error: 'ספרייה אישית זמינה רק למספר טלפון מזוהה' };
  const action = String(args.action || 'list').toLowerCase();
  if (action === 'open_player') {
    s.transferToExt = '/' + MEDIA_PLAYER_EXT;
    s.transferNotice = 'מעביר אותך לנגן ההשמעות השמורות';
    return { status: 'transferring_to_media_player', extension: MEDIA_PLAYER_EXT };
  }
  const mem = await loadCallerMemory(s.ph);
  if (mem.unsafe) return { error: 'לא הצלחתי לטעון את הספרייה כרגע' };
  const folders = getAllLibraryFolders(mem);

  if (action === 'list_folders') {
    const counts = {};
    for (const f of folders) counts[f] = 0;
    for (const e of (mem.library || [])) {
      const f = defaultFolderForEntry(e);
      counts[f] = (counts[f] || 0) + 1;
      if (e.favorite) counts['מועדפים'] = (counts['מועדפים'] || 0) + 1;
    }
    return { status: 'ok', folders: folders.map(f => ({ name: f, count: counts[f] || 0 })) };
  }
  if (action === 'create_folder') {
    const fn = String(args.folder || '').trim().slice(0, 32);
    if (!fn) return { error: 'יש לציין שם לתת-התיקייה החדשה' };
    const r = await updateCallerMemory(s.ph, m => {
      m.libraryFolders = uniqueList([...(m.libraryFolders || []), fn]).slice(0, 15);
    });
    s.callerMem = r.mem;
    return { status: 'created', folder: fn, folders: getAllLibraryFolders(r.mem) };
  }
  if (action === 'list') {
    const reqFolder = String(args.folder || '').trim();
    let items = mem.library.slice().sort((a, b) => (b.lastPlayedAt || b.addedAt) - (a.lastPlayedAt || a.addedAt));
    if (reqFolder && reqFolder !== 'הכל') {
      items = reqFolder === 'מועדפים'
        ? items.filter(e => e.favorite)
        : items.filter(e => defaultFolderForEntry(e) === reqFolder);
    }
    s.callerMem = mem;
    return {
      status: 'ok',
      folder: reqFolder || 'הכל',
      folders,
      count: items.length,
      items: items.map(e => ({
        item_id: e.id,
        title: e.title,
        folder: defaultFolderForEntry(e),
        favorite: !!e.favorite,
        minutes: e.durationSec ? Math.round(e.durationSec / 60) : null
      }))
    };
  }
  const entry = mem.library.find(e => e.id === args.item_id) || (args.item_id ? null : mem.library[0]);
  if (!entry) return { error: 'הפריט לא נמצא בספרייה' };
  if (action === 'move_folder') {
    const destFolder = String(args.folder || '').trim().slice(0, 32);
    if (!destFolder) return { error: 'יש לציין לאיזו תת-תיקייה להעביר' };
    const r = await updateCallerMemory(s.ph, m => {
      const e = m.library.find(x => x.id === entry.id);
      if (e) e.folder = destFolder;
      if (!DEFAULT_LIBRARY_FOLDERS.includes(destFolder)) {
        m.libraryFolders = uniqueList([...(m.libraryFolders || []), destFolder]).slice(0, 15);
      }
    });
    s.callerMem = r.mem;
    return { status: 'moved', title: entry.title, folder: destFolder };
  }
  const r = await updateCallerMemory(s.ph, m => {
    if (action === 'delete') m.library = m.library.filter(e => e.id !== entry.id);
    else { const e = m.library.find(x => x.id === entry.id); if (e) e.favorite = action === 'favorite'; }
  });
  s.callerMem = r.mem;
  if (!r.saved) return { error: 'השינוי לא נשמר' };
  if (action === 'delete') deleteYemotPath(entry.dir);
  return { status: 'saved', action, title: entry.title };
}

const safeFileName = name => (String(name || 'audio').replace(/[\\/:*?"<>|\x00-\x1f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80) || 'audio');

// הורדה ישירה מהירה של קובץ MP4/MP3 (במיוחד סרטוני טלגרם מ-cdn*.telesco.pe — בתוך 1-2 שניות במקום yt-dlp!)
async function downloadDirectMediaFast(url, maxBytes = 18 * 1024 * 1024, timeoutMs = 25000) {
  if (!url || !/^https?:\/\//i.test(url)) return null;
  try {
    const r = await safeFetch(url, { timeoutMs, headers: { Accept: 'video/*,audio/*,*/*' } });
    if (!r.ok) return null;
    const ctype = String(r.headers.get('content-type') || '').toLowerCase();
    if (ctype.includes('text/html') || ctype.includes('application/json')) return null;
    const clen = Number(r.headers.get('content-length') || 0);
    if (clen > maxBytes) return { tooLarge: true, bytes: clen };
    const reader = r.body.getReader();
    const chunks = [];
    let total = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.length;
      if (total > maxBytes) { reader.cancel().catch(() => {}); return { tooLarge: true, bytes: total }; }
      chunks.push(value);
    }
    if (total < 4096) return null;
    const buf = Buffer.concat(chunks, total);
    if (/^\s*(?:<!doctype|<html)/i.test(buf.subarray(0, 128).toString('utf8'))) return null;
    const isVideo = ctype.includes('video') || /\.mp4(\?|$)/i.test(url);
    const ext = isVideo ? 'mp4' : (ctype.includes('ogg') ? 'ogg' : (ctype.includes('wav') ? 'wav' : 'mp3'));
    return {
      buffer: buf,
      bytes: total,
      ext,
      mimeType: isVideo ? 'video/mp4' : (ctype.split(';')[0].trim() || 'audio/mpeg'),
      isVideo
    };
  } catch (e) {
    return null;
  }
}

// בניית בלוק הקשרים ופוסטים מקוריים (טלגרם / אינסטגרם / יוטיוב) להצגה ברורה בגוף המייל המעוצב
function buildMediaPostContextMarkdown(entries = []) {
  const list = Array.isArray(entries) ? entries : [entries];
  const blocks = [];
  for (let i = 0; i < list.length; i++) {
    const e = list[i] || {};
    const fname = e.filename || '';
    const title = e.title || fname || `קובץ ${i + 1}`;
    const src = e.source || '';
    const author = e.postAuthor || '';
    const dateStr = e.postDateHe || '';
    const pageUrl = e.pageUrl || '';
    const rawPost = String(e.postText || e.text || '').trim();
    const header = list.length > 1 ? `### ${i + 1}. ${fname || title}` : `### ${title}`;
    const metaParts = [
      src ? `**מקור:** ${src}` : '',
      author && (!src || !src.includes(author)) ? `**חשבון:** ${author}` : '',
      dateStr ? `**תאריך:** ${dateStr}` : ''
    ].filter(Boolean);
    const lines = [header];
    if (metaParts.length) lines.push(metaParts.join(' | '));
    if (rawPost) {
      const quoted = rawPost.split(/\r?\n/).map(l => `> ${l.trim()}`).join('\n');
      lines.push(`**הפוסט המקורי (להבנת ההקשר):**\n${quoted}`);
    }
    if (pageUrl && /^https?:\/\//i.test(pageUrl)) {
      lines.push(`- **קישור לפוסט המקורי:** ${pageUrl}`);
    }
    blocks.push(lines.join('\n'));
  }
  return blocks.join('\n\n---\n\n');
}

function formatUploadDateCompact(yyyymmdd) {
  const s = String(yyyymmdd || '').trim();
  if (/^\d{8}$/.test(s)) return `${s.slice(6, 8)}.${s.slice(4, 6)}.${s.slice(0, 4)}`;
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) {
    const ms = Date.parse(s);
    if (ms) return formatDateHe(ms);
  }
  return '';
}

const SOCIAL_VIDEO_URL_RE = /(?:instagram\.com|tiktok\.com|twitter\.com|x\.com|facebook\.com|fb\.watch)\//i;

// פענוח והורדה מהירה של וידאו/Reel/ציוץ מ-Instagram, TikTok, X/Twitter או Facebook (MP4 ישיר + הפוסט המלא!)
async function resolveAndFetchSocialVideoFast(item, quality = '480', maxDirectBytes = 18 * 1024 * 1024) {
  const targetUrl = String((item && (item.pageUrl || item.youtubeUrl)) || '').trim();
  if (!SOCIAL_VIDEO_URL_RE.test(targetUrl)) return null;
  const isIg = /instagram\.com\//i.test(targetUrl);
  const platName = isIg ? 'Instagram' : (/tiktok\.com/i.test(targetUrl) ? 'TikTok' : (/(?:twitter|x)\.com/i.test(targetUrl) ? 'X (Twitter)' : 'Facebook'));

  let postText = String(item.postText || '').trim();
  let author = String(item.postAuthor || '').trim();
  let dateHe = String(item.postDateHe || '').trim();
  let streamUrl = String(item.mediaUrl || item.audioUrl || '').trim();

  // 1. ל-Twitter/X, TikTok, Facebook — שולפים מטא-דאטה מהיר (vxtwitter נותן MP4 ישיר + טקסט הציוץ תוך 300ms!)
  if (!isIg && (!postText || !streamUrl)) {
    const sm = await extractSocialVideoMeta(targetUrl, 7500).catch(() => null);
    if (sm) {
      if (!postText && sm.postText) postText = sm.postText;
      if (!author && sm.author) author = sm.author;
      if (!dateHe && sm.dateStr) dateHe = formatUploadDateCompact(sm.dateStr) || sm.dateStr;
      if (!streamUrl && sm.videoUrl) streamUrl = sm.videoUrl;
    }
  }

  // 2. פענוח MP4 + description דרך fon-downloader (yt-dlp תומך באינסטגרם, טיקטוק, טוויטר, פייסבוק!)
  let resolved = null;
  if ((!streamUrl || !postText) && process.env.FON_DOWNLOADER_URL) {
    try {
      resolved = await resolveViaFonDownloader(targetUrl, { mode: 'video', quality, timeoutMs: 28000 });
    } catch (e) {
      resolved = null;
    }
  }
  if (resolved) {
    if (!postText && resolved.description) postText = String(resolved.description).trim();
    if (!author && resolved.uploader) author = String(resolved.uploader).trim();
    if (!dateHe && resolved.uploadDate) dateHe = formatUploadDateCompact(resolved.uploadDate);
    if (!streamUrl && resolved.streamUrl) streamUrl = resolved.streamUrl;
  }

  if (isIg && (!postText || !streamUrl)) {
    const meta = await extractInstagramPostMeta(targetUrl, 8500).catch(() => null);
    if (meta) {
      if (!postText && meta.postText) postText = meta.postText;
      if (!author && meta.author) author = meta.author;
      if (!streamUrl && meta.videoUrl) streamUrl = meta.videoUrl;
    }
  }

  if (postText) item.postText = postText;
  if (author) {
    item.postAuthor = author.startsWith('@') ? author : `@${author}`;
    if (!item.source || item.source === platName) item.source = `${platName} ${item.postAuthor}`;
  }
  if (dateHe) item.postDateHe = dateHe;
  if (resolved && resolved.title && (!item.title || /^סרטון |^ציוץ /i.test(item.title))) {
    item.title = clip(resolved.title, 90);
  }
  if (postText && /^Video by |^סרטון |^ציוץ /i.test(item.title || '')) {
    const firstLine = postText.split(/\r?\n/)[0].trim();
    if (firstLine.length >= 6) item.title = clip(firstLine, 90);
  }

  if (!streamUrl) return { noVideo: true };
  const dl = await downloadDirectMediaFast(streamUrl, maxDirectBytes, 32000);
  if (dl && dl.tooLarge) return { tooLarge: true, bytes: dl.bytes };
  if (dl && dl.buffer) return { ...dl, postText: item.postText, postAuthor: item.postAuthor, postDateHe: item.postDateHe };
  return null;
}
const resolveAndFetchInstagramVideoFast = resolveAndFetchSocialVideoFast;

// תמלול (Groq Whisper חינמי) וסיכום ממוקד בעברית של סרטון — מופעל אך ורק לפי בקשה מפורשת!
async function transcribeAndSummarizeMediaFile(mediaFilePath, title, postText, deadline) {
  let audPath = '';
  try {
    let audBuf = null;
    let whisperOpts = { filename: 'video_audio.mp3', mimeType: 'audio/mpeg', language: 'auto', skipHePrompt: true, timeoutMs: 28000 };
    const hasFfmpegBin = Boolean(FFMPEG && (FFMPEG === 'ffmpeg' || fs.existsSync(FFMPEG)));
    if (hasFfmpegBin) {
      audPath = await extractAudioFromMediaFile(FFMPEG, mediaFilePath, { maxSeconds: 360 });
      audBuf = fs.readFileSync(audPath);
    } else {
      const sz = fs.statSync(mediaFilePath).size;
      if (sz > 18 * 1024 * 1024) throw new Error('ffmpeg לא זמין לחילוץ אודיו מהסרטון הגדול');
      audBuf = fs.readFileSync(mediaFilePath);
      whisperOpts = { filename: 'video.mp4', mimeType: 'video/mp4', language: 'auto', skipHePrompt: true, timeoutMs: 32000 };
    }
    const transcript = await transcribeHebrewWhisper(audBuf, Math.min(deadline, Date.now() + 35000), whisperOpts);
    audBuf = null;
    if (!transcript || transcript.trim().length < 6) {
      return { transcript: '', summary: 'לא זוהה דיבור ברור בסרטון (ייתכן שמדובר במוזיקה או סרטון ללא דיבור).' };
    }
    let summary = clip(transcript, 400);
    if (KEYS.length) {
      try {
        const promptTxt = [
          `סכם בעברית ברורה ותמציתית (3 עד 5 משפטים קצרים המתאימים להקראה בטלפון) את עיקר הדברים שנאמרו בסרטון.`,
          title ? `כותרת: ${title}` : '',
          postText ? `הקשר הפוסט המקורי: ${clip(postText, 500)}` : '',
          `תמליל הדיבור בסרטון:\n${clip(transcript, 5000)}`
        ].filter(Boolean).join('\n\n');
        const r = await textGen({ contents: [{ role: 'user', parts: [{ text: promptTxt }] }] }, Math.min(deadline, Date.now() + 25000), 'low');
        const txt = responseText(r);
        if (txt && txt.length >= 15) summary = txt;
      } catch (e) {}
    }
    return { transcript: transcript.trim(), summary: summary.trim() };
  } finally {
    if (audPath) fs.rm(audPath, { force: true }, () => {});
  }
}

async function runSummarizeVideo(args, sOrTurn, deadline) {
  const targetItems = await resolveMediaItemsList({
    item_id: args.item_id,
    youtube_url: args.url,
    query: args.query,
    source: args.source,
    telegram_channel: args.telegram_channel,
    media_type: 'video',
    count: 1
  }, sOrTurn, deadline);
  if (!targetItems.length) return { error: 'לא מצאתי את הסרטון המבוקש לתמלול וסיכום' };

  const item = targetItems[0];
  const tmpVideo = path.join(os.tmpdir(), `fon_sum_${crypto.randomBytes(5).toString('hex')}.mp4`);
  try {
    let buf = null;
    const directU = String(item.mediaUrl || item.audioUrl || '').trim();
    if (/^https?:\/\/cdn\d*\.telesco\.pe\//i.test(directU) || /^https?:\/\/video\.twimg\.com\//i.test(directU) || /\.(?:mp4|mp3|m4a)(\?|$)/i.test(directU)) {
      const dl = await downloadDirectMediaFast(directU, 24 * 1024 * 1024, 30000);
      if (dl && dl.buffer) buf = dl.buffer;
    }
    if (!buf && SOCIAL_VIDEO_URL_RE.test(String(item.pageUrl || item.youtubeUrl || ''))) {
      const dl = await resolveAndFetchSocialVideoFast(item, '360', 24 * 1024 * 1024);
      if (dl && dl.buffer) buf = dl.buffer;
    }
    if (!buf && DOWNLOADER_URL && (item.youtubeUrl || item.pageUrl)) {
      const res = await resolveViaFonDownloader(item.youtubeUrl || item.pageUrl, { mode: 'audio', timeoutMs: 28000 }).catch(() => null);
      if (res && res.streamUrl) {
        const dl = await downloadDirectMediaFast(res.streamUrl, 24 * 1024 * 1024, 30000);
        if (dl && dl.buffer) buf = dl.buffer;
      }
    }
    if (!buf) return { error: 'לא הצלחתי להוריד את פס הקול של הסרטון לצורך תמלול' };

    fs.writeFileSync(tmpVideo, buf);
    buf = null; // שחרור מיידי מ-RAM!
    const { transcript, summary } = await transcribeAndSummarizeMediaFile(tmpVideo, item.title, item.postText || '', Math.max(deadline, Date.now() + 45000));

    let emailRes = null;
    if (args.send_email) {
      const body = [
        `## סיכום הסרטון: ${item.title || 'סרטון'}`,
        item.source ? `- **מקור:** ${item.source}` : '',
        item.pageUrl ? `- **קישור מקורי:** ${item.pageUrl}` : '',
        item.postText ? `\n### הפוסט המקורי\n> ${item.postText.replace(/\r?\n/g, '\n> ')}` : '',
        `\n### סיכום עיקרי הדברים\n${summary}`,
        transcript ? `\n### תמליל מלא\n${transcript}` : ''
      ].filter(Boolean).join('\n');
      emailRes = await dispatchOrRequireEmailConfirmation(sOrTurn, args.recipient_email, {
        subject: `תמלול וסיכום סרטון: ${clip(item.title, 90)}`,
        body,
        files: []
      }, deadline);
    }

    return {
      status: 'ok',
      title: item.title,
      source: item.source || '',
      post_context: clip(item.postText || '', 300),
      summary,
      transcript_preview: clip(transcript, 600),
      ...(emailRes ? { email_status: emailRes } : {})
    };
  } finally {
    fs.rm(tmpVideo, { force: true }, () => {});
  }
}

async function resolveMediaItemsList(args, sOrTurn, deadline) {
  const count = Math.min(10, Math.max(1, parseInt(args.count, 10) || 1));
  const srcHint = String(args.source || '').toLowerCase();
  const tgChannel = String(args.telegram_channel || '').trim();
  const igHandle = String(args.instagram_handle || '').trim();
  const query = String(args.query || '').trim();
  const isSocialSrc = ['instagram', 'tiktok', 'twitter', 'x', 'facebook'].includes(srcHint) || Boolean(igHandle);
  const mediaType = /video|mp4|וידאו|סרטון|סרטונים|קליפ|ריל|reel/i.test(String(args.media_type || query || '')) || isSocialSrc
    ? 'video'
    : 'audio';
  const webFn = q => quickWebSearchText(q, Math.min(deadline, Date.now() + 14000));

  const resolved = [];
  const seenIds = new Set();
  const pushItem = (it) => {
    if (!it || !it.id || seenIds.has(it.id)) return;
    seenIds.add(it.id);
    resolved.push(it);
  };

  // 1. מערך item_ids או item_id בודד
  const rawIds = [
    ...(Array.isArray(args.item_ids) ? args.item_ids : []),
    ...(args.item_id ? [args.item_id] : [])
  ].map(x => String(x || '').trim()).filter(Boolean);
  for (const id of rawIds.slice(0, 10)) {
    const found = findMediaItem(sOrTurn, id);
    if (found) pushItem(found);
  }

  // 2. מערך urls או youtube_url בודד
  const rawUrls = [
    ...(Array.isArray(args.urls) ? args.urls : []),
    ...(args.youtube_url ? [args.youtube_url] : [])
  ].map(x => String(x || '').trim()).filter(u => /^https?:\/\//i.test(u));
  for (const u of rawUrls.slice(0, 10)) {
    const isTg = /(?:t\.me|telegram\.me)\//i.test(u);
    const isIg = /instagram\.com\//i.test(u);
    const isSocial = SOCIAL_VIDEO_URL_RE.test(u);
    if (isTg) {
      const tgHit = await extractTelegramPostMedia(u).catch(() => null);
      if (tgHit) { pushItem(tgHit); continue; }
    }
    const platName = isTg ? 'Telegram' : (isIg ? 'Instagram' : (/tiktok\.com/i.test(u) ? 'TikTok' : (/(?:twitter|x)\.com/i.test(u) ? 'X (Twitter)' : (/(?:facebook|fb\.watch)/i.test(u) ? 'Facebook' : 'YouTube'))));
    const vid = (/(?:v=|\/shorts\/|\/live\/|youtu\.be\/|\/(?:reel|reels|p|tv|status|video)\/)([a-zA-Z0-9_-]{6,24})/.exec(u) || [])[1] || crypto.randomBytes(4).toString('hex');
    pushItem({
      id: `${isSocial ? platName.toLowerCase().slice(0, 2) : (isTg ? 'tg' : 'url')}_${vid}`,
      type: (isTg || isSocial) ? 'video' : 'youtube',
      title: clip(args.title, 90) || `סרטון מ-${platName}`,
      youtubeUrl: u,
      pageUrl: u,
      audioUrl: /\.mp4(\?|$)/i.test(u) ? u : '',
      mediaUrl: /\.mp4(\?|$)/i.test(u) ? u : '',
      source: platName,
      downloadAllowed: true
    });
  }

  // 3. חיפוש ישיר מטלגרם — ערוץ ספציפי או חיפוש כללי חופשי לפי נושא/שם!
  if (!resolved.length && (srcHint === 'telegram' || tgChannel || /טלגרם|t\.me/i.test(query))) {
    const wantType = mediaType === 'video' ? 'video' : 'all';
    let tgItems = [];
    if (tgChannel) {
      const kw = query && query !== tgChannel ? query : '';
      const tgRes = await deepScrapeTelegramChannel(tgChannel, {
        keyword: kw,
        mediaType: wantType,
        limit: Math.max(count, 5),
        maxPages: 4,
        webSearchFn: webFn
      }).catch(() => ({ items: [] }));
      tgItems = tgRes.items || [];
    }
    if (!tgItems.length) {
      const gRes = await searchTelegramGlobalVideos({
        query: [tgChannel, query].filter(Boolean).join(' '),
        mediaType: wantType,
        limit: Math.max(count, 5),
        webSearchFn: webFn
      }).catch(() => ({ items: [] }));
      tgItems = gRes.items || [];
    }
    for (const p of tgItems.slice(0, count)) {
      const chName = p.channel || 'telegram';
      pushItem({
        id: itemIdFor('tg_' + (p.postSlug || p.title)),
        type: p.type === 'video' ? 'video' : 'song',
        title: p.title,
        text: p.text || '',
        postText: p.postText || p.text || '',
        postAuthor: `@${chName}`,
        postDateHe: formatDateHe(p.publishedAtMs || 0),
        audioUrl: p.videoUrl || p.audioUrl || '',
        mediaUrl: p.videoUrl || p.audioUrl || '',
        pageUrl: p.pageUrl,
        youtubeUrl: p.videoUrl || p.pageUrl,
        source: `Telegram @${chName}`,
        downloadAllowed: true
      });
    }
  }

  // 4. חיפוש ישיר מאינסטגרם (וידאו / Reels)
  if (!resolved.length && (srcHint === 'instagram' || igHandle || /אינסטגרם|instagram|רילס|ריל/i.test(query))) {
    const cleanIgQ = query.replace(/(?<![א-ת])(?:תוריד|תמשוך|משוך|שלח|לי|סרטונים|סרטון|וידאו|רילס|ריל|אחרונים|האחרונים|מאינסטגרם|באינסטגרם|אינסטגרם|למייל|\d+)(?![א-ת])/gi, ' ').replace(/\s+/g, ' ').trim() || igHandle || query;
    const igRes = await searchInstagramVideos({ query: cleanIgQ, instagramHandle: igHandle, limit: Math.max(count, 3), webSearchFn: webFn }).catch(() => ({ items: [] }));
    for (const v of (igRes.items || []).slice(0, Math.min(10, Math.max(count + 2, count)))) {
      pushItem({
        id: itemIdFor('ig_' + v.code),
        type: 'video',
        title: v.title,
        postText: v.postText || '',
        postAuthor: igRes.handle ? `@${igRes.handle}` : '',
        audioUrl: '',
        mediaUrl: '',
        pageUrl: v.url,
        youtubeUrl: v.url,
        source: igRes.handle ? `Instagram @${igRes.handle}` : 'Instagram',
        downloadAllowed: true
      });
    }
  }

  // 4.5 חיפוש ישיר מ-TikTok, X (Twitter) או Facebook ציבוריים!
  const socialPlat = (srcHint === 'tiktok' || /טיקטוק|tiktok/i.test(query)) ? 'tiktok'
    : ((srcHint === 'twitter' || srcHint === 'x' || /טוויטר|twitter|x\.com/i.test(query)) ? 'twitter'
      : ((srcHint === 'facebook' || /פייסבוק|facebook|fb\.watch/i.test(query)) ? 'facebook' : ''));
  if (!resolved.length && socialPlat) {
    const spRes = await searchSocialPlatformVideos({ platform: socialPlat, query, limit: Math.max(count, 3), webSearchFn: webFn }).catch(() => ({ items: [] }));
    const platLabel = socialPlat === 'twitter' ? 'X (Twitter)' : (socialPlat === 'tiktok' ? 'TikTok' : 'Facebook');
    for (const v of (spRes.items || []).slice(0, Math.min(10, count + 2))) {
      pushItem({
        id: itemIdFor(`${socialPlat}_` + v.url),
        type: 'video',
        title: v.title,
        postText: v.postText || '',
        postAuthor: v.author || '',
        postDateHe: v.dateStr || '',
        audioUrl: v.directVideoUrl || '',
        mediaUrl: v.directVideoUrl || '',
        pageUrl: v.url,
        youtubeUrl: v.url,
        source: v.author ? `${platLabel} ${v.author}` : platLabel,
        downloadAllowed: true
      });
    }
  }

  // 4.7 חיפוש מקבילי אוטומטי בכל הרשתות החברתיות + יוטיוב (כשלא צוינה רשת ספציפית!)
  if (!resolved.length && query && (!srcHint || srcHint === 'all' || srcHint === 'auto') && !tgChannel && !igHandle && !socialPlat && !/יוטיוב|youtube/i.test(query)) {
    const fanDeadline = Math.min(deadline, Date.now() + 10500);
    const bounded = (p, fb) => Promise.race([p, sleep(Math.max(2500, fanDeadline - Date.now())).then(() => fb)]).catch(() => fb);
    const perLimit = Math.min(6, Math.max(count, 3));
    const newest = /אחרונ|חדש/i.test(query);

    if (mediaType === 'video') {
      const [tgR, igR, ttR, twR, fbR, ytR] = await Promise.all([
        bounded(searchTelegramGlobalVideos({ query, mediaType: 'video', limit: perLimit, webSearchFn: webFn }), { items: [] }),
        bounded(searchInstagramVideos({ query, limit: perLimit, webSearchFn: webFn }), { items: [] }),
        bounded(searchSocialPlatformVideos({ platform: 'tiktok', query, limit: perLimit, webSearchFn: webFn }), { items: [] }),
        bounded(searchSocialPlatformVideos({ platform: 'twitter', query, limit: perLimit, webSearchFn: webFn }), { items: [] }),
        bounded(searchSocialPlatformVideos({ platform: 'facebook', query, limit: perLimit, webSearchFn: webFn }), { items: [] }),
        bounded(searchYoutubeVideos(query, { limit: perLimit, newestFirst: newest }), [])
      ]);
      const buckets = [
        (tgR.items || []).map(p => {
          const chName = p.channel || 'telegram';
          return {
            id: itemIdFor('tg_' + (p.postSlug || p.title)), type: 'video', title: p.title,
            text: p.text || '', postText: p.postText || p.text || '', postAuthor: `@${chName}`,
            postDateHe: formatDateHe(p.publishedAtMs || 0), audioUrl: p.videoUrl || '', mediaUrl: p.videoUrl || '',
            pageUrl: p.pageUrl, youtubeUrl: p.videoUrl || p.pageUrl, source: `Telegram @${chName}`, downloadAllowed: true
          };
        }),
        (igR.items || []).map(v => ({
          id: itemIdFor('ig_' + v.code), type: 'video', title: v.title, postText: v.postText || '',
          postAuthor: igR.handle ? `@${igR.handle}` : '', audioUrl: '', mediaUrl: '', pageUrl: v.url,
          youtubeUrl: v.url, source: igR.handle ? `Instagram @${igR.handle}` : 'Instagram', downloadAllowed: true
        })),
        (twR.items || []).map(v => ({
          id: itemIdFor('twitter_' + v.url), type: 'video', title: v.title, postText: v.postText || '',
          postAuthor: v.author || '', postDateHe: v.dateStr || '', audioUrl: v.directVideoUrl || '', mediaUrl: v.directVideoUrl || '',
          pageUrl: v.url, youtubeUrl: v.url, source: v.author ? `X ${v.author}` : 'X (Twitter)', downloadAllowed: true
        })),
        (ttR.items || []).map(v => ({
          id: itemIdFor('tiktok_' + v.url), type: 'video', title: v.title, postText: v.postText || '',
          postAuthor: v.author || '', postDateHe: v.dateStr || '', audioUrl: v.directVideoUrl || '', mediaUrl: v.directVideoUrl || '',
          pageUrl: v.url, youtubeUrl: v.url, source: v.author ? `TikTok ${v.author}` : 'TikTok', downloadAllowed: true
        })),
        (fbR.items || []).map(v => ({
          id: itemIdFor('facebook_' + v.url), type: 'video', title: v.title, postText: v.postText || '',
          postAuthor: v.author || '', postDateHe: v.dateStr || '', audioUrl: v.directVideoUrl || '', mediaUrl: v.directVideoUrl || '',
          pageUrl: v.url, youtubeUrl: v.url, source: v.author ? `Facebook ${v.author}` : 'Facebook', downloadAllowed: true
        })),
        (Array.isArray(ytR) ? ytR : []).map(hit => {
          const hitUrl = hit.youtubeUrl || hit.url || '';
          const hitVid = hit.videoId || hit.id || ((/(?:v=|\/shorts\/|\/live\/|youtu\.be\/)([a-zA-Z0-9_-]{11})/.exec(hitUrl) || [])[1]) || crypto.randomBytes(4).toString('hex');
          const resolvedUrl = hitUrl || `https://www.youtube.com/watch?v=${hitVid}`;
          return {
            id: `yt_${hitVid}`, type: 'youtube', title: clip(hit.title || query, 90),
            youtubeUrl: resolvedUrl, pageUrl: resolvedUrl, audioUrl: '',
            source: hit.channel || hit.author || 'YouTube', downloadAllowed: true
          };
        })
      ].filter(b => b.length > 0);

      const cap = Math.min(10, Math.max(count + 2, count));
      let round = 0;
      while (resolved.length < cap && round < 10) {
        let added = false;
        for (const b of buckets) {
          if (b[round] && resolved.length < cap) { pushItem(b[round]); added = true; }
        }
        if (!added) break;
        round++;
      }
    } else {
      const [songsR, ytR, tgR] = await Promise.all([
        bounded(findFullSongs({ title: query, limit: perLimit }), { songs: [] }),
        bounded(searchYoutubeVideos(query, { limit: perLimit, newestFirst: newest }), []),
        bounded(searchTelegramGlobalVideos({ query, mediaType: 'all', limit: perLimit, webSearchFn: webFn }), { items: [] })
      ]);
      const buckets = [
        (songsR && Array.isArray(songsR.songs) ? songsR.songs : []),
        (Array.isArray(ytR) ? ytR : []).map(hit => {
          const hitUrl = hit.youtubeUrl || hit.url || '';
          const hitVid = hit.videoId || hit.id || ((/(?:v=|\/shorts\/|\/live\/|youtu\.be\/)([a-zA-Z0-9_-]{11})/.exec(hitUrl) || [])[1]) || crypto.randomBytes(4).toString('hex');
          const resolvedUrl = hitUrl || `https://www.youtube.com/watch?v=${hitVid}`;
          return {
            id: `yt_${hitVid}`, type: 'youtube', title: clip(hit.title || query, 90),
            youtubeUrl: resolvedUrl, pageUrl: resolvedUrl, audioUrl: '',
            source: hit.channel || hit.author || 'YouTube', downloadAllowed: true
          };
        }),
        (tgR.items || []).map(p => {
          const chName = p.channel || 'telegram';
          return {
            id: itemIdFor('tg_' + (p.postSlug || p.title)), type: p.type === 'video' ? 'video' : 'song',
            title: p.title, text: p.text || '', postText: p.postText || p.text || '', postAuthor: `@${chName}`,
            audioUrl: p.audioUrl || p.videoUrl || '', mediaUrl: p.videoUrl || p.audioUrl || '',
            pageUrl: p.pageUrl, youtubeUrl: p.videoUrl || p.pageUrl, source: `Telegram @${chName}`, downloadAllowed: true
          };
        })
      ].filter(b => b.length > 0);
      let round = 0;
      while (resolved.length < count && round < 10) {
        let added = false;
        for (const b of buckets) {
          if (b[round] && resolved.length < count) { pushItem(b[round]); added = true; }
        }
        if (!added) break;
        round++;
      }
    }
  }

  // 5. חיפוש יוטיוב (כשביקשו יוטיוב במפורש או כגיבוי)
  if (!resolved.length && query) {
    try {
      const ytHits = await searchYoutubeVideos(query, { limit: Math.max(count, 3), newestFirst: /אחרונ|חדש/i.test(query) });
      for (const hit of (ytHits || []).slice(0, count)) {
        const hitUrl = hit.youtubeUrl || hit.url || '';
        const hitVid = hit.videoId || hit.id || ((/(?:v=|\/shorts\/|\/live\/|youtu\.be\/)([a-zA-Z0-9_-]{11})/.exec(hitUrl) || [])[1]) || crypto.randomBytes(4).toString('hex');
        const resolvedUrl = hitUrl || `https://www.youtube.com/watch?v=${hitVid}`;
        pushItem({
          id: `yt_${hitVid}`,
          type: 'youtube',
          title: clip(hit.title || query, 90),
          youtubeUrl: resolvedUrl,
          pageUrl: resolvedUrl,
          audioUrl: '',
          source: hit.channel || hit.author || 'YouTube',
          downloadAllowed: true
        });
      }
    } catch (e) {}
    if (!resolved.length && mediaType === 'audio') {
      try {
        const sr = await findFullSongs({ title: query, limit: count });
        for (const song of (sr && sr.songs || []).slice(0, count)) pushItem(song);
      } catch (e) {}
    }
  }

  if (resolved.length) await rememberFoundItems(sOrTurn, resolved);
  return resolved;
}

async function runEmailMedia(args, sOrTurn, deadline) {
  const session = (sOrTurn && sOrTurn.session) || sOrTurn;
  const job = (sOrTurn && sOrTurn.job) || (session && session.job);
  const query = String(args.query || '').trim();
  const desiredCount = Math.min(10, Math.max(1, parseInt(args.count, 10) || (Array.isArray(args.item_ids) ? args.item_ids.length : (Array.isArray(args.urls) ? args.urls.length : 1))));
  const srcLower = String(args.source || '').toLowerCase();
  const isSocialReq = ['instagram', 'tiktok', 'twitter', 'x', 'facebook'].includes(srcLower) || Boolean(args.instagram_handle) || SOCIAL_VIDEO_URL_RE.test(String(args.youtube_url || query || ''));
  const mediaType = (/video|mp4|וידאו|סרטון|סרטונים|קליפ|ריל|reel/i.test(String(args.media_type || '')) || isSocialReq) ? 'video' : 'audio';
  const qDigits = String(args.quality || '').replace(/\D/g, '');
  const quality = ['360', '480', '720', '1080'].includes(qDigits) ? qDigits : '480';
  const bundleAsZip = !!args.bundle_as_zip;
  const wantTranscribeSummary = Boolean(args.transcribe_and_summarize);

  const resolvedList = await resolveMediaItemsList(args, sOrTurn, deadline);
  if (!resolvedList.length) return { error: 'הפריט או הסרטונים לא נמצאו, ולכן דבר לא נשלח' };

  // ==== מסלול אצווה מרובת-פריטים עם הגנת זיכרון (Anti-OOM דרך /tmp!) + אלבום HTML ====
  if (resolvedList.length > 1) {
    const capCount = Math.min(desiredCount, resolvedList.length);
    const batchLabel = `${capCount} ${mediaType === 'video' ? 'סרטונים' : 'קבצי שמע'}${resolvedList[0].source ? ` (${resolvedList[0].source})` : ''}`;
    const recip = await resolveOrConfirmEmailRecipient(sOrTurn, args.recipient_email, {
      item_ids: resolvedList.map(x => x.id),
      count: capCount,
      title: batchLabel,
      media_type: mediaType,
      quality,
      transcribe_and_summarize: wantTranscribeSummary || undefined,
      bundle_as_zip: bundleAsZip || undefined,
      _confirmedByKey: !!args._confirmedByKey
    });
    if (recip.status !== 'ok') return recip;

    if (job) {
      job.noTimeLimit = true;
      job.budgetMs = Math.max(job.budgetMs || BUDGET, 90 * 60 * 1000);
    }
    pushJobProgress(job, sOrTurn, `מוריד כעת ${batchLabel} יחד עם הפוסטים המקוריים לשליחה למייל`, { force: true, kind: 'phase' });

    const directCandidates = [];
    const socialCandidates = [];
    const downloaderCandidates = [];
    for (const it of resolvedList) {
      const directU = String(it.mediaUrl || it.audioUrl || '').trim();
      const isDirectCdn = /^https?:\/\/cdn\d*\.telesco\.pe\//i.test(directU) || /^https?:\/\/video\.twimg\.com\//i.test(directU) || /\.(?:mp4|mp3|m4a|ogg)(\?|$)/i.test(directU);
      const isSocItem = SOCIAL_VIDEO_URL_RE.test(String(it.pageUrl || it.youtubeUrl || ''));
      if (isDirectCdn) directCandidates.push({ it, directU });
      else if (isSocItem) socialCandidates.push(it);
      else downloaderCandidates.push(it);
    }

    // הגנת RAM (512MB Render Free): שומרים קבצים ב-/tmp ולא מחזיקים Buffer+Base64 של כל האצווה בזיכרון!
    const tmpBatchDir = path.join(os.tmpdir(), `fon_batch_${crypto.randomBytes(5).toString('hex')}`);
    fs.mkdirSync(tmpBatchDir, { recursive: true });
    const readyEntries = []; // רק מטא-דאטה + diskPath (אפס Buffers ב-RAM!)
    const sfIds = [];
    const usedNames = new Set();
    let totalSent = 0;
    let totalMessages = 0;
    let failedCount = 0;
    const maxDirectBytes = Math.min(16 * 1024 * 1024, Math.max(10 * 1024 * 1024, MAIL_MAX_BYTES - 2 * 1024 * 1024));

    try {
      const addReadyEntry = async (it, dl) => {
        const base = safeFileName(it.title || `video_${readyEntries.length + 1}`).slice(0, 62);
        let fname = `${String(readyEntries.length + 1).padStart(2, '0')}_${base}.${dl.ext}`;
        while (usedNames.has(fname.toLowerCase())) fname = `${String(readyEntries.length + 1).padStart(2, '0')}_${base}_${crypto.randomBytes(2).toString('hex')}.${dl.ext}`;
        usedNames.add(fname.toLowerCase());
        const diskPath = path.join(tmpBatchDir, fname);
        fs.writeFileSync(diskPath, dl.buffer);
        const sf = registerSessionFile(sOrTurn, {
          filename: fname,
          kind: dl.isVideo ? 'video' : 'audio',
          mimeType: dl.mimeType,
          buffer: dl.buffer,
          sourceUrl: it.pageUrl || it.mediaUrl,
          itemId: it.id,
          title: it.title
        });
        if (sf) sfIds.push(sf.id);
        dl.buffer = null; // שחרור מיידי של Buffer מה-RAM!

        let summary = '';
        if (wantTranscribeSummary && readyEntries.length < 5) {
          try {
            const ts = await transcribeAndSummarizeMediaFile(diskPath, it.title, it.postText || '', Date.now() + 45000);
            summary = ts.summary || '';
          } catch (e) {}
        }

        readyEntries.push({
          filename: fname,
          diskPath,
          bytes: dl.bytes,
          mimeType: dl.mimeType,
          title: it.title,
          source: it.source || '',
          postText: it.postText || it.text || '',
          postAuthor: it.postAuthor || '',
          postDateHe: it.postDateHe || '',
          pageUrl: it.pageUrl || it.youtubeUrl || '',
          summary
        });
      };

      // 1. הורדה ישירה מהירה (עד 2 במקביל לשמירה על RAM מתחת ל-80MB!) לסרטוני טלגרם / X ישירים
      for (let i = 0; i < directCandidates.length && readyEntries.length < capCount; i += 2) {
        const slice = directCandidates.slice(i, i + 2);
        const resArr = await Promise.all(slice.map(x => downloadDirectMediaFast(x.directU, maxDirectBytes, 28000)));
        for (let j = 0; j < slice.length && readyEntries.length < capCount; j++) {
          const { it } = slice[j];
          const dl = resArr[j];
          if (dl && dl.buffer) await addReadyEntry(it, dl);
          else downloaderCandidates.push(it);
        }
      }

      // 2. הורדה מהירה של Instagram / TikTok / X / Facebook (עד 2 במקביל!)
      for (let i = 0; i < socialCandidates.length && readyEntries.length < capCount; i += 2) {
        const slice = socialCandidates.slice(i, i + 2);
        const resArr = await Promise.all(slice.map(it => resolveAndFetchSocialVideoFast(it, quality, maxDirectBytes)));
        for (let j = 0; j < slice.length && readyEntries.length < capCount; j++) {
          const it = slice[j];
          const dl = resArr[j];
          if (dl && dl.buffer) await addReadyEntry(it, dl);
          else if (dl && dl.tooLarge) downloaderCandidates.push(it);
          else if (!dl || !dl.noVideo) downloaderCandidates.push(it);
          else failedCount++;
        }
      }

      if (readyEntries.length) {
        // יצירת אינדקס אלבום HTML מעוצב מימין לשמאל לכל האצווה!
        const albumHtml = buildMediaAlbumIndexHtml({
          title: batchLabel,
          subtitle: `${readyEntries.length} קבצים + הפוסטים המקוריים`,
          kind: 'videos',
          stampHe: nowIsraelInfo().humanHe,
          items: readyEntries
        });
        const albumBuf = Buffer.from(albumHtml, 'utf8');
        registerSessionFile(sOrTurn, { filename: 'album_index.html', kind: 'html', mimeType: 'text/html', buffer: albumBuf, title: `אינדקס אלבום: ${batchLabel}` });

        // פיצול חכם לבאצ'ים של עד 14MB מהדיסק (Anti-OOM!) — קורא ומקודד רק באץ' אחד בכל פעם ומשחרר מיד!
        const maxMailBatch = 14 * 1024 * 1024;
        const groups = [];
        let curGrp = [];
        let curBytes = 0;
        for (const e of readyEntries) {
          if (curGrp.length && curBytes + e.bytes > maxMailBatch) {
            groups.push(curGrp);
            curGrp = [];
            curBytes = 0;
          }
          curGrp.push(e);
          curBytes += e.bytes;
        }
        if (curGrp.length) groups.push(curGrp);

        for (let gIdx = 0; gIdx < groups.length; gIdx++) {
          const grp = groups[gIdx];
          let mailFiles = grp.map(e => ({
            filename: e.filename,
            base64: fs.readFileSync(e.diskPath).toString('base64'),
            mimeType: e.mimeType
          }));
          if (gIdx === 0) {
            mailFiles.push({ filename: 'album_index.html', base64: albumBuf.toString('base64'), mimeType: 'text/html' });
          }
          if (bundleAsZip) {
            const zName = groups.length > 1 ? `${safeFileName(batchLabel)}_part${gIdx + 1}.zip` : `${safeFileName(batchLabel)}.zip`;
            const zipInputs = grp.map(e => ({ name: e.filename, data: fs.readFileSync(e.diskPath) }));
            if (gIdx === 0) zipInputs.push({ name: 'album_index.html', data: albumBuf });
            const zipBuf = createZipBuffer(zipInputs);
            mailFiles = [{ filename: zName, base64: zipBuf.toString('base64'), mimeType: 'application/zip' }];
          }
          const contextMd = buildMediaPostContextMarkdown(grp.map(e => ({
            ...e,
            postText: e.summary ? `${e.postText ? e.postText + '\n\n' : ''}סיכום הווידאו: ${e.summary}` : e.postText
          })));
          const partTag = groups.length > 1 ? ` (חלק ${gIdx + 1} מתוך ${groups.length})` : '';
          await sendViaGasEmail({
            to: recip.to,
            subject: `${batchLabel}${partTag} (${grp.length} קבצים + פוסטים מקוריים)`,
            body: `שלום,\nמצורפים **${grp.length} קבצים** שהורדו עבורך יחד עם הפוסטים המקוריים ואינדקס אלבום \`album_index.html\`:\n\n${contextMd}`,
            badgeText: `${grp.length} קבצי מדיה + הקשרים`,
            files: mailFiles
          }, Date.now() + 240000);
          mailFiles = null;
          totalSent += grp.length;
          totalMessages++;
        }
      }
    } finally {
      fs.rm(tmpBatchDir, { recursive: true, force: true }, () => {});
    }

    // 3. פריטים שדורשים fon-downloader /jobs (יוטיוב / סרטונים מעל 16MB)
    for (let k = 0; k < downloaderCandidates.length && totalSent < capCount; k++) {
      const it = downloaderCandidates[k];
      pushJobProgress(job, sOrTurn, `מוריד ושולח קובץ ${totalSent + 1} מתוך ${capCount}: ${clip(it.title, 40)}`, { force: true, kind: 'phase' });
      try {
        const oneRes = await runEmailMedia({
          item_id: it.id,
          recipient_email: recip.to,
          media_type: mediaType,
          quality,
          bundle_as_zip: bundleAsZip,
          _confirmedByKey: true
        }, sOrTurn, Date.now() + 12 * 60 * 1000);
        if (oneRes && oneRes.status === 'sent') {
          totalSent++;
          totalMessages += oneRes.parts_count || 1;
          if (Array.isArray(oneRes.session_file_ids)) sfIds.push(...oneRes.session_file_ids);
        } else {
          failedCount++;
        }
      } catch (e) {
        failedCount++;
      }
    }

    if (!totalSent) return { error: `לא הצלחתי להוריד אף אחד מ-${capCount} הסרטונים המבוקשים` };
    return {
      status: 'sent',
      sent_to: recip.to,
      title: batchLabel,
      sent_count: totalSent,
      total_requested: capCount,
      failed_count: failedCount,
      parts_count: totalMessages,
      session_file_ids: sfIds
    };
  }

  // ==== מסלול פריט יחיד (קיצור דרך מהיר לטלגרם, אינסטגרם, טיקטוק, טוויטר/X ופייסבוק + פוסט מקורי + תמלול/סיכום רק לפי בקשה!) ====
  let item = resolvedList[0];
  const ytUrl = item.youtubeUrl
    || (/(?:youtube\.com|youtu\.be|dailymotion\.com|t\.me\/|instagram\.com\/|tiktok\.com\/|twitter\.com\/|x\.com\/|facebook\.com\/|fb\.watch\/|vimeo\.com)/i.test(item.pageUrl || '') ? item.pageUrl : '')
    || (String(item.id || '').startsWith('yt_') ? `https://www.youtube.com/watch?v=${item.id.slice(3)}` : '');
  const link = ytUrl || item.pageUrl || item.audioUrl || '';

  if (item.downloadAllowed === false && !ytUrl) {
    const res = await dispatchOrRequireEmailConfirmation(sOrTurn, args.recipient_email, {
      subject: `קישור: ${item.title}`,
      body: `**${item.title}**\nהמפרסם לא מציע קובץ להורדה, ולכן מצורף קישור לעמוד:\n${link}`,
      files: []
    }, deadline, { _confirmedByKey: !!args._confirmedByKey });
    return { ...res, sent_link_only: true };
  }

  // אימות כתובת מייל לפני תחילת הורדה כבדה
  const recip = await resolveOrConfirmEmailRecipient(sOrTurn, args.recipient_email, {
    item_id: item.id,
    youtube_url: ytUrl || undefined,
    query: query || undefined,
    title: item.title,
    media_type: mediaType,
    quality,
    transcribe_and_summarize: wantTranscribeSummary || undefined,
    bundle_as_zip: bundleAsZip || undefined,
    _confirmedByKey: !!args._confirmedByKey
  });
  if (recip.status !== 'ok') return recip;

  const maxDirectBytes = Math.min(18 * 1024 * 1024, Math.max(10 * 1024 * 1024, MAIL_MAX_BYTES - 2 * 1024 * 1024));

  const maybeSummarizeSingleBuffer = async (buf, ext, it) => {
    if (!wantTranscribeSummary || !buf || !buf.length) return '';
    const tmpVid = path.join(os.tmpdir(), `sum1_${crypto.randomBytes(4).toString('hex')}.${ext || 'mp4'}`);
    try {
      pushJobProgress(job, sOrTurn, 'מתמלל ומסכם את הסרטון לפי בקשתך', { force: true, kind: 'phase' });
      fs.writeFileSync(tmpVid, buf);
      const ts = await transcribeAndSummarizeMediaFile(tmpVid, it.title, it.postText || it.text || '', Date.now() + 50000);
      return ts && ts.summary ? ts.summary : '';
    } catch (e) {
      console.warn('single video summarize failed:', e.message);
      return '';
    } finally {
      fs.rm(tmpVid, { force: true }, () => {});
    }
  };

  // קיצור דרך מהיר לסרטון ישיר (טלגרם cdn*.telesco.pe או טוויטר video.twimg.com) תוך ~1-2 שניות + הפוסט המקורי!
  const directMediaUrl = String(item.mediaUrl || item.audioUrl || '').trim();
  if ((/^https?:\/\/cdn\d*\.telesco\.pe\//i.test(directMediaUrl) || /^https?:\/\/video\.twimg\.com\//i.test(directMediaUrl)) && mediaType === 'video') {
    const dl = await downloadDirectMediaFast(directMediaUrl, maxDirectBytes, 28000);
    if (dl && dl.buffer) {
      const fn = `${safeFileName(item.title || 'social_video')}.${dl.ext}`;
      const sf = registerSessionFile(sOrTurn, {
        filename: fn, kind: 'video', mimeType: dl.mimeType, buffer: dl.buffer,
        sourceUrl: item.pageUrl || directMediaUrl, itemId: item.id, title: item.title
      });
      const summaryHe = await maybeSummarizeSingleBuffer(dl.buffer, dl.ext, item);
      let mailFiles = [{ filename: fn, base64: dl.buffer.toString('base64'), mimeType: dl.mimeType }];
      if (bundleAsZip) {
        const zName = fn.replace(/\.mp4$/i, '') + '.zip';
        const zBuf = createZipBuffer([{ name: fn, data: dl.buffer }]);
        mailFiles = [{ filename: zName, base64: zBuf.toString('base64'), mimeType: 'application/zip' }];
      }
      const srcLabel = /twimg\.com/i.test(directMediaUrl) ? 'טוויטר (X)' : 'טלגרם';
      const ctxMd = buildMediaPostContextMarkdown([{
        filename: fn, title: item.title || fn, source: item.source || srcLabel,
        postText: item.postText || item.text || '', postAuthor: item.postAuthor || '', postDateHe: item.postDateHe || '',
        pageUrl: item.pageUrl || directMediaUrl,
        summary: summaryHe
      }]);
      await sendViaGasEmail({
        to: recip.to,
        subject: clip(item.title || fn, 160),
        body: `שלום,\nמצורף הסרטון מ${srcLabel} יחד עם הפוסט המקורי להבנת ההקשר${summaryHe ? ' וסיכום הסרטון שביקשת' : ''}:\n\n${ctxMd}`,
        badgeText: `סרטון ${srcLabel} + פוסט מקורי`,
        files: mailFiles
      }, Date.now() + 180000);
      return { status: 'sent', sent_to: recip.to, title: item.title, parts_count: 1, session_file_ids: sf ? [sf.id] : [], ...(summaryHe ? { summary: summaryHe } : {}) };
    }
  }

  // קיצור דרך מהיר לסרטוני רשתות חברתיות (אינסטגרם, טיקטוק, טוויטר/X, פייסבוק) + טקסט הפוסט המלא!
  if (SOCIAL_VIDEO_URL_RE.test(link) && mediaType === 'video') {
    const platName = /tiktok\.com/i.test(link) ? 'טיקטוק'
      : /(?:twitter\.com|x\.com)/i.test(link) ? 'טוויטר (X)'
      : /(?:facebook\.com|fb\.watch)/i.test(link) ? 'פייסבוק'
      : 'אינסטגרם';
    pushJobProgress(job, sOrTurn, `מוריד את הסרטון מ${platName} יחד עם הפוסט המקורי`, { force: true, kind: 'phase' });
    const socDl = await resolveAndFetchSocialVideoFast(item, quality, maxDirectBytes);
    if (socDl && socDl.buffer) {
      const fn = `${safeFileName(item.title || 'social_video')}.${socDl.ext}`;
      const sf = registerSessionFile(sOrTurn, {
        filename: fn, kind: 'video', mimeType: socDl.mimeType, buffer: socDl.buffer,
        sourceUrl: item.pageUrl || link, itemId: item.id, title: item.title
      });
      const summaryHe = await maybeSummarizeSingleBuffer(socDl.buffer, socDl.ext, item);
      let mailFiles = [{ filename: fn, base64: socDl.buffer.toString('base64'), mimeType: socDl.mimeType }];
      if (bundleAsZip) {
        const zName = fn.replace(/\.mp4$/i, '') + '.zip';
        const zBuf = createZipBuffer([{ name: fn, data: socDl.buffer }]);
        mailFiles = [{ filename: zName, base64: zBuf.toString('base64'), mimeType: 'application/zip' }];
      }
      const ctxMd = buildMediaPostContextMarkdown([{
        filename: fn, title: item.title || fn, source: item.source || platName,
        postText: item.postText || item.text || '', postAuthor: item.postAuthor || '', postDateHe: item.postDateHe || '',
        pageUrl: item.pageUrl || link,
        summary: summaryHe
      }]);
      await sendViaGasEmail({
        to: recip.to,
        subject: clip(item.title || fn, 160),
        body: `שלום,\nמצורף הסרטון מ${platName} יחד עם הפוסט המקורי להבנת ההקשר${summaryHe ? ' וסיכום הסרטון שביקשת' : ''}:\n\n${ctxMd}`,
        badgeText: `סרטון ${platName} + פוסט מקורי`,
        files: mailFiles
      }, Date.now() + 180000);
      return { status: 'sent', sent_to: recip.to, title: item.title, parts_count: 1, session_file_ids: sf ? [sf.id] : [], ...(summaryHe ? { summary: summaryHe } : {}) };
    }
  }

  // בדיקה חכמה: האם הקובץ כבר הורד בשיחה הזו? אם כן — שולחים ישר מהזיכרון המקומי בלי להוריד מחדש!
  const cachedSf = findExistingMediaSessionFile(sOrTurn, {
    itemId: item.id,
    sourceUrl: link,
    kind: mediaType
  });
  if (cachedSf) {
    const cachedBuf = readSessionFileBuffer(cachedSf);
    if (cachedBuf && cachedBuf.length > 2048) {
      let sendFile = { filename: cachedSf.filename, base64: cachedBuf.toString('base64'), mimeType: cachedSf.mimeType };
      if (bundleAsZip && !/\.zip$/i.test(sendFile.filename)) {
        const zName = sendFile.filename.replace(/\.[a-z0-9]+$/i, '') + '.zip';
        const zBuf = createZipBuffer([{ name: sendFile.filename, data: cachedBuf }]);
        sendFile = { filename: zName, base64: zBuf.toString('base64'), mimeType: 'application/zip' };
      }
      const ctxMd = buildMediaPostContextMarkdown([{
        filename: cachedSf.filename, title: item.title || cachedSf.filename, source: item.source || '',
        postText: item.postText || item.text || '', postAuthor: item.postAuthor || '', postDateHe: item.postDateHe || '',
        pageUrl: item.pageUrl || link
      }]);
      await sendViaGasEmail({
        to: recip.to,
        subject: clip(item.title || cachedSf.filename, 160),
        body: `מצורף הקובץ **${item.title || cachedSf.filename}** (נשלח ישירות מהקבצים שכבר הורדו בשיחה זו).\n\n${ctxMd}`,
        files: [sendFile]
      }, Date.now() + 180000);
      return { status: 'sent', sent_to: recip.to, title: item.title, reused_session_file: cachedSf.id, parts_count: 1 };
    }
  }

  if (job) {
    job.noTimeLimit = true;
    job.budgetMs = Math.max(job.budgetMs || BUDGET, 90 * 60 * 1000);
  }

  // מסלול ייעודי ליוטיוב / אינסטגרם כבד / טלגרם כבד / Dailymotion / PeerTube / וידאו דרך שירות fon-downloader
  const sourceUrl = ytUrl || (mediaType === 'video' ? (item.audioUrl || link) : '');
  const isYtSource = Boolean(ytUrl && /youtube\.com|youtu\.be/i.test(ytUrl));
  let bypassedYtToAlt = false;
  if (isYtSource) {
    const quotaCheck = canUseYoutubeDownload(ytUrl);
    if (!quotaCheck.allowed) {
      if (mediaType === 'video') {
        return { error: `הגעתם למגבלת ההורדות היומית מיוטיוב (${DAILY_DOWNLOAD_LIMIT} הורדות ביום להגנה על החשבון מחסימה). המכסה מתאפסת בחצות.` };
      }
      if (item.title || query) {
        pushJobProgress(job, sOrTurn, 'מכסת יוטיוב היומית מלאה, מחפש גרסה ישירה ממקור חלופי', { force: true, kind: 'phase' });
        try {
          const altRes = await findFullSongs({ title: item.title || query, limit: 3 });
          const altSong = (altRes && altRes.songs || []).find(s => s && (s.audioUrl || s.hlsUrl) && !/youtube|youtu\.be/i.test(s.audioUrl || ''));
          if (altSong) {
            item = altSong;
            bypassedYtToAlt = true;
          }
        } catch (e) {}
      }
      if (!bypassedYtToAlt) {
        return { error: `הגעתם למגבלת ההורדות היומית מיוטיוב (${DAILY_DOWNLOAD_LIMIT} הורדות ביום להגנה על החשבון מחסימה). המכסה מתאפסת בחצות.` };
      }
    }
  }
  if (!bypassedYtToAlt && sourceUrl && process.env.FON_DOWNLOADER_URL) {
    const typeLabel = mediaType === 'video' ? `הווידאו באיכות ${quality}` : 'האודיו באיכות MP3';
    const formatLabel = mediaType === 'video' ? 'MP4' : 'MP3';
    pushJobProgress(job, sOrTurn, `מתחיל בהורדת ${typeLabel}`, { force: true, kind: 'phase' });
    const maxPartMb = Math.min(18, Math.max(5, Math.floor(MAIL_MAX_BYTES / (1024 * 1024))));
    let dlJobId = '';
    try {
      try {
        if (isYtSource) await syncSavedCookiesToDownloader(false).catch(() => {});
        const started = await startFonDownloaderJob({
          url: sourceUrl,
          mode: mediaType,
          quality,
          format: mediaType === 'video' ? 'mp4' : 'mp3',
          maxPartMb,
          title: item.title || 'media'
        }, 55000);
        dlJobId = typeof started === 'string' ? started : (started && started.jobId);
        if (!dlJobId) throw new Error('לא התקבל מזהה הורדה משירות ההורדות');

        const status = await trackFonDownloaderProgress(dlJobId, { job, sOrTurn, typeLabel, formatLabel });
        const parts = Array.isArray(status.parts) ? status.parts : [];
        if (!parts.length) throw new Error('לא התקבלו קבצים מהורדת המדיה');
        if (isYtSource && !status.fallbackSource) markYoutubeDownloadUsed(ytUrl);
        if (!item.postText && /instagram\.com\//i.test(sourceUrl)) {
          const igMeta = await extractInstagramPostMeta(sourceUrl, 7000).catch(() => null);
          if (igMeta && igMeta.postText) item.postText = igMeta.postText;
          if (igMeta && igMeta.author && !item.postAuthor) item.postAuthor = igMeta.author;
        }
        const finalTitle = clip(status.title || item.title || 'קובץ מדיה', 90);
        const totalParts = parts.length;
        let sentCount = 0;
        const sfIds = [];

        for (let i = 0; i < totalParts; i++) {
          if (job && job.cancelled) throw new Error('cancelled');
          const p = parts[i];
          pushJobProgress(
            job,
            sOrTurn,
            totalParts > 1 ? `שולח למייל חלק ${i + 1} מתוך ${totalParts}` : 'שולח את הקובץ למייל שלך',
            { force: i === 0, kind: 'phase' }
          );
          const rPart = await safeFetch(getFonDownloaderPartUrl(dlJobId, p.index), {
            headers: downloaderHeaders(false),
            timeoutMs: 300000
          });
          if (!rPart.ok) throw new Error(`שגיאה בקריאת חלק ${i + 1} משירות ההורדות (${rPart.status})`);
          const partBuf = Buffer.from(await rPart.arrayBuffer());
          const sf = registerSessionFile(sOrTurn, {
            filename: p.filename,
            kind: mediaType,
            mimeType: p.mimeType,
            buffer: partBuf,
            sourceUrl: link,
            itemId: item.id,
            title: finalTitle,
            description: `${mediaType === 'video' ? `וידאו ${quality}p` : 'שמע MP3'} מ-${status.fallbackSource || item.source || 'YouTube'}`
          });
          if (sf) sfIds.push(sf.id);

          let attFile = { filename: p.filename, base64: partBuf.toString('base64'), mimeType: p.mimeType };
          if (bundleAsZip) {
            const zName = p.filename.replace(/\.[a-z0-9]+$/i, '') + '.zip';
            const zBuf = createZipBuffer([{ name: p.filename, data: partBuf }]);
            attFile = { filename: zName, base64: zBuf.toString('base64'), mimeType: 'application/zip' };
          }

          const subj = totalParts > 1 ? `${finalTitle} (חלק ${i + 1} מתוך ${totalParts})` : finalTitle;
          const postCtx = (i === 0 && (item.postText || item.text))
            ? `\n\n${buildMediaPostContextMarkdown([{
              filename: p.filename, title: finalTitle, source: status.fallbackSource || item.source || '',
              postText: item.postText || item.text || '', postAuthor: item.postAuthor || '', postDateHe: item.postDateHe || '',
              pageUrl: item.pageUrl || link
            }])}`
            : '';
          const bodyLines = [
            `מצורף הקובץ **${finalTitle}**${totalParts > 1 ? ` — חלק **${i + 1}** מתוך **${totalParts}**` : ''}.`,
            `- סוג ואיכות: ${mediaType === 'video' ? `וידאו MP4 (${quality}p)` : 'שמע MP3 (128kbps)'}`,
            `- מקור: ${status.fallbackSource || item.source || 'YouTube'}`,
            link ? `- קישור מקורי: ${link}` : ''
          ].filter(Boolean).join('\n') + postCtx;

          await sendViaGasEmail({
            to: recip.to,
            subject: subj.slice(0, 160),
            body: bodyLines,
            badgeText: totalParts > 1 ? `מדיה • חלק ${i + 1} מתוך ${totalParts}` : 'הורדת מדיה',
            files: [attFile]
          }, Date.now() + 180000);
          sentCount++;
        }

        return {
          status: 'sent',
          sent_to: recip.to,
          title: finalTitle,
          media_type: mediaType,
          quality: mediaType === 'video' ? `${quality}p` : 'mp3',
          parts_count: sentCount,
          duration_sec: status.durationSec || 0,
          session_file_ids: sfIds
        };
      } finally {
        if (dlJobId) Promise.resolve(deleteFonDownloaderJob(dlJobId)).catch(() => {});
      }
    } catch (dlErr) {
      if (dlErr.message === 'cancelled' || isBudget(dlErr) || dlErr instanceof UserError) throw dlErr;
      const errMsg = String(dlErr.message || dlErr);
      const isYtAuth = /bot|אימות|sign in|login_required/i.test(errMsg);
      const isYtQuota = dlErr.code === 'DAILY_LIMIT_REACHED' || /DAILY_LIMIT_REACHED|מגבלת ההורדות היומית/i.test(errMsg);
      let switchedToAlt = false;
      if ((isYtAuth || isYtQuota) && mediaType === 'audio' && (item.title || query)) {
        pushJobProgress(job, sOrTurn, isYtQuota ? 'מכסת יוטיוב היומית מלאה, מחפש גרסה ישירה ממקור חלופי' : 'יוטיוב מבקש אימות כרגע, מחפש גרסה ישירה ממקור חלופי', { force: true, kind: 'phase' });
        try {
          const altRes = await findFullSongs({ title: item.title || query, limit: 3 });
          const altSong = (altRes && altRes.songs || []).find(s => s && (s.audioUrl || s.hlsUrl) && !/youtube|youtu\.be/i.test(s.audioUrl || ''));
          if (altSong) {
            item = altSong;
            switchedToAlt = true;
          }
        } catch (e) {}
      }
      if (!switchedToAlt) {
        if (isYtQuota) {
          return { error: `הגעתם למגבלת ההורדות היומית מיוטיוב (${DAILY_DOWNLOAD_LIMIT} הורדות ביום להגנה על החשבון).` };
        }
        if (isYtAuth) {
          return { error: 'יוטיוב חוסם כרגע הורדה משרת ענן ללא אימות. ניתן לעדכן עוגיות בעמוד /cookies או להוריד דרך המקורות החופשיים (SoundCloud / Audius / Archive).' };
        }
        if (mediaType === 'video' || !item.audioUrl) {
          return { error: errMsg };
        }
      }
    }
  }

  if (ytUrl && mediaType === 'video') {
    return { error: 'שירות הורדת הווידאו הייעודי אינו מוגדר כרגע בשרת' };
  }

  // מסלול אודיו ישיר (פודקאסטים, שירים, Audius, Archive ומקורות ישירים) עם פיצול אוטומטי מעל 24 מ"ב + שמירה ב-sessionFiles
  const tmp = path.join(os.tmpdir(), 'em_' + crypto.randomBytes(4).toString('hex'));
  const splitDir = path.join(os.tmpdir(), 'ems_' + crypto.randomBytes(4).toString('hex'));
  const longDeadline = Date.now() + 60 * 60 * 1000;
  try {
    pushJobProgress(job, sOrTurn, 'מוריד את קובץ השמע לשליחה למייל', { force: true, kind: 'phase' });
    await downloadMediaSmart(item, tmp + '.in', longDeadline, 150 * 1024 * 1024, sOrTurn);
    let ext = (/\.(mp3|m4a|aac|ogg|opus|wav|mp4)(?=\?|$)/i.exec(item.audioUrl) || [])[1] || '';
    let outPath = tmp + '.in';
    if ((!ext || !/^(mp3|m4a)$/i.test(ext)) && FFMPEG) {
      pushJobProgress(job, sOrTurn, 'ממיר את קובץ השמע ל-MP3', { force: true, kind: 'phase' });
      await execFileP(FFMPEG, ['-y', '-v', 'error', '-threads', '1', '-i', tmp + '.in', '-vn', '-b:a', '128k', '-metadata', `title=${item.title || ''}`, tmp + '.mp3'], { timeout: 10 * 60 * 1000 });
      outPath = tmp + '.mp3';
      ext = 'mp3';
    } else if (!ext) {
      ext = 'm4a';
    }
    ext = ext.toLowerCase();
    const mime = ext === 'mp3' ? 'audio/mpeg' : 'audio/mp4';
    const rawLimit = Math.min(18, Math.max(5, Math.floor(MAIL_MAX_BYTES / (1024 * 1024)))) * 1024 * 1024;
    const sz = fs.statSync(outPath).size;

    let partFiles = [outPath];
    if (sz > rawLimit && FFMPEG) {
      pushJobProgress(job, sOrTurn, 'הקובץ גדול ממגבלת המייל, מפצל לחלקים נקיים ללא פגיעה באיכות', { force: true, kind: 'phase' });
      fs.mkdirSync(splitDir, { recursive: true });
      const dur = await ffmpegDuration(outPath) || 300;
      const segSec = Math.max(30, Math.floor(dur * ((rawLimit * 0.85) / sz)));
      await execFileP(FFMPEG, [
        '-y', '-v', 'error', '-threads', '1', '-i', outPath, '-c', 'copy',
        '-f', 'segment', '-segment_time', String(segSec), '-reset_timestamps', '1',
        path.join(splitDir, `part_%02d.${ext}`)
      ], { timeout: 10 * 60 * 1000 });
      const created = fs.readdirSync(splitDir).filter(f => f.startsWith('part_')).sort().map(f => path.join(splitDir, f));
      if (created.length) partFiles = created;
    }

    const totalParts = partFiles.length;
    const baseName = safeFileName(item.title);
    let sentCount = 0;
    const sfIds = [];
    for (let i = 0; i < totalParts; i++) {
      if (job && job.cancelled) throw new Error('cancelled');
      pushJobProgress(job, sOrTurn, totalParts > 1 ? `שולח למייל חלק ${i + 1} מתוך ${totalParts}` : 'שולח את הקובץ למייל שלך', { force: i === 0, kind: 'phase' });
      const pBuf = fs.readFileSync(partFiles[i]);
      const fn = totalParts > 1 ? `${baseName}_part_${i + 1}_of_${totalParts}.${ext}` : `${baseName}.${ext}`;
      const sf = registerSessionFile(sOrTurn, {
        filename: fn,
        kind: 'audio',
        mimeType: mime,
        buffer: pBuf,
        sourceUrl: link,
        itemId: item.id,
        title: item.title,
        description: `שמע מ-${item.source || 'מדיה'}`
      });
      if (sf) sfIds.push(sf.id);

      let attFile = { filename: fn, base64: pBuf.toString('base64'), mimeType: mime };
      if (bundleAsZip) {
        const zName = fn.replace(/\.[a-z0-9]+$/i, '') + '.zip';
        const zBuf = createZipBuffer([{ name: fn, data: pBuf }]);
        attFile = { filename: zName, base64: zBuf.toString('base64'), mimeType: 'application/zip' };
      }

      const subj = totalParts > 1 ? `${item.title} (חלק ${i + 1} מתוך ${totalParts})` : item.title;
      await sendViaGasEmail({
        to: recip.to,
        subject: subj.slice(0, 160),
        body: `מצורף הקובץ **${item.title}**${totalParts > 1 ? ` (חלק ${i + 1} מתוך ${totalParts})` : ''}.\n- מקור: ${item.source || '-'}\n- פורסם: ${item.publishedHe || '-'}\n- עמוד המקור: ${link}`,
        files: [attFile]
      }, Date.now() + 180000);
      sentCount++;
    }
    return { status: 'sent', sent_to: recip.to, title: item.title, media_type: 'audio', parts_count: sentCount, session_file_ids: sfIds };
  } finally {
    for (const sfx of ['.in', '.mp3']) fs.rm(tmp + sfx, { force: true }, () => {});
    fs.rm(splitDir, { recursive: true, force: true }, () => {});
  }
}

// ---- מעקב אחרי זמרים עם צנתוק ----
const FOLLOWS_INDEX = HISTORY_EXT ? `ivr2:/${HISTORY_EXT}/follows_index.ini` : '';
let followPhones = null;

async function loadFollowIndex() {
  if (followPhones) return followPhones;
  if (!FOLLOWS_INDEX || !TOKEN) return new Set();
  const r = await readYemotText(FOLLOWS_INDEX);
  if (r.status === 'error') return new Set();
  let list = [];
  try { list = r.status === 'ok' ? JSON.parse(r.contents).phones || [] : []; } catch (e) {}
  followPhones = new Set(list);
  return followPhones;
}

async function runFollowArtist(args, s, deadline) {
  if (!s.ph || !HISTORY_EXT) return { error: 'מעקב זמין רק למספר טלפון מזוהה' };
  const artist = clip(args.artist, 60);
  if (!artist) return { error: 'לא צוין זמר' };
  const aliases = (Array.isArray(args.artist_aliases) ? args.artist_aliases : []).map(a => clip(a, 60)).filter(Boolean).slice(0, 4);
  let seen = [];
  if (!args.unfollow) {
    try { seen = (await findFullSongs({ artist, aliases, limit: 8 })).songs.map(x => x.id); } catch (e) {}
  }
  const r = await updateCallerMemory(s.ph, mem => {
    mem.follows = mem.follows.filter(f => f.artist !== artist);
    if (!args.unfollow) mem.follows.unshift({ artist, aliases, since: Date.now(), seen });
    return mem.follows.length + (Array.isArray(mem.socialFollows) ? mem.socialFollows.length : 0);
  });
  s.callerMem = r.mem;
  if (!r.saved) return { error: 'המעקב לא נשמר' };
  const index = await loadFollowIndex();
  if (r.result) index.add(s.ph); else index.delete(s.ph);
  if (FOLLOWS_INDEX) await writeYemotText(FOLLOWS_INDEX, JSON.stringify({ phones: [...index] })).catch(() => false);
  return { status: args.unfollow ? 'unfollowed' : 'following', artist, note: args.unfollow ? '' : 'הבדיקה מתבצעת כל חצי שעה, וצנתוק נשלח כשמתפרסם שיר מלא חדש.' };
}

// ---- מעקב קבוע אחרי ערוצי טלגרם ונושאים (התרעות צנתוק / מייל / שניהם + ניהול בשלוחה 8 מקש 7) ----
async function fetchSocialFollowMatches(follow, { initial = false } = {}) {
  const f = follow || {};
  const kw = String(f.keyword || '').trim();
  const ch = String(f.channel || '').trim();
  let items = [];
  if (ch) {
    const res = await deepScrapeTelegramChannel(ch, {
      keyword: kw,
      mediaType: 'all',
      limit: initial ? 4 : 6,
      maxPages: 1
    }).catch(() => ({ items: [] }));
    items = Array.isArray(res && res.items) ? res.items : [];
  } else if (kw) {
    const res = await searchTelegramGlobalVideos({
      query: kw,
      mediaType: 'all',
      limit: initial ? 4 : 5
    }).catch(() => ({ items: [] }));
    items = Array.isArray(res && res.items) ? res.items : [];
  }
  const prevMaxId = Number(f.lastPostId) || 0;
  const seenSet = new Set(Array.isArray(f.seenIds) ? f.seenIds : []);
  let maxId = prevMaxId;
  const fresh = [];
  for (const it of items) {
    const pid = Number(it.postId) || 0;
    const slug = String(it.postSlug || `${it.channel || ch}_${pid || ''}` || '').trim();
    if (ch && pid > maxId) maxId = pid;
    if (initial) {
      if (slug) seenSet.add(slug);
      continue;
    }
    const isNew = ch
      ? (pid > prevMaxId && (!slug || !seenSet.has(slug)))
      : (slug ? !seenSet.has(slug) : false);
    if (isNew) {
      if (slug) seenSet.add(slug);
      fresh.push(it);
    }
  }
  return { fresh, maxId, seenIds: [...seenSet].slice(-50) };
}

async function runFollowSocialTopic(args, s, deadline) {
  if (!s.ph || !HISTORY_EXT) return { error: 'מעקב קבוע זמין רק למספר טלפון מזוהה' };
  const action = String(args.action || 'add').toLowerCase().trim();
  const memCur = await loadCallerMemory(s.ph);
  s.callerMem = memCur;
  const existing = Array.isArray(memCur && memCur.socialFollows) ? memCur.socialFollows : [];

  if (action === 'list') {
    if (!existing.length) {
      return { status: 'empty', count: 0, follows: [], note: 'אין כרגע מעקבים קבועים פעילים. ניתן להוסיף מעקב אחרי ערוץ טלגרם או נושא, וגם לנהל ולבטל בשלוחת הקיצורים מקש 8 ואז 7.' };
    }
    return {
      status: 'ok',
      count: existing.length,
      follows: existing.map((f, i) => ({
        index: i + 1,
        id: f.id,
        label: f.label,
        channel: f.channel || '',
        keyword: f.keyword || '',
        notify: f.notify || 'tzintuk'
      })),
      note: 'ניתן לבטל כל מעקב בדיבור או דרך שלוחה 8 מקש 7.'
    };
  }

  if (action === 'remove' || action === 'delete' || action === 'cancel') {
    const targetRaw = String(args.follow_id || args.telegram_channel || args.keyword || '').trim().toLowerCase();
    if (!existing.length) return { status: 'empty', note: 'אין כרגע מעקבים פעילים להסרה' };
    const removeAll = /^(all|הכל|כולם|את כולם)$/i.test(targetRaw);
    let removedLabels = [];
    const r = await updateCallerMemory(s.ph, mem => {
      const cur = Array.isArray(mem.socialFollows) ? mem.socialFollows : [];
      if (removeAll) {
        removedLabels = cur.map(f => f.label);
        mem.socialFollows = [];
      } else {
        const idxNum = /^\d+$/.test(targetRaw) ? parseInt(targetRaw, 10) - 1 : -1;
        mem.socialFollows = cur.filter((f, idx) => {
          const hit = (idxNum >= 0 && idx === idxNum)
            || (targetRaw && (
              String(f.id || '').toLowerCase() === targetRaw
              || String(f.channel || '').toLowerCase().includes(targetRaw)
              || String(f.channelLabel || '').toLowerCase().includes(targetRaw)
              || String(f.keyword || '').toLowerCase().includes(targetRaw)
              || String(f.label || '').toLowerCase().includes(targetRaw)
            ));
          if (hit) removedLabels.push(f.label);
          return !hit;
        });
      }
      return (mem.follows || []).length + mem.socialFollows.length;
    });
    s.callerMem = r.mem;
    if (!removedLabels.length) {
      return { error: `לא נמצא מעקב פעיל שתואם ל-"${targetRaw || 'הבקשה'}". המעקבים הפעילים: ${existing.map((f, i) => `${i + 1}. ${f.label}`).join(', ')}` };
    }
    const index = await loadFollowIndex();
    if (r.result) index.add(s.ph); else index.delete(s.ph);
    if (FOLLOWS_INDEX) await writeYemotText(FOLLOWS_INDEX, JSON.stringify({ phones: [...index] })).catch(() => false);
    return { status: 'removed', removed: removedLabels, remaining_count: (r.mem.socialFollows || []).length };
  }

  if (action === 'check_now' || action === 'check') {
    if (!existing.length) return { status: 'empty', note: 'אין כרגע מעקבים פעילים לבדיקה' };
    const updates = [];
    const toPersist = new Map();
    for (const f of existing.slice(0, 6)) {
      const m = await fetchSocialFollowMatches(f, { initial: false });
      toPersist.set(f.id, m);
      if (m.fresh.length) {
        updates.push({
          label: f.label,
          count: m.fresh.length,
          latest: m.fresh.slice(0, 3).map(it => ({
            title: clip(it.title || it.postText || 'פוסט חדש', 120),
            postText: clip(it.postText || it.text || '', 260),
            hasVideo: !!(it.hasDirectVideo || it.hasVideoTag),
            pageUrl: it.pageUrl || ''
          }))
        });
      }
    }
    if (toPersist.size) {
      const r = await updateCallerMemory(s.ph, mem => {
        for (const f of (mem.socialFollows || [])) {
          const m = toPersist.get(f.id);
          if (!m) continue;
          if (m.maxId > (f.lastPostId || 0)) f.lastPostId = m.maxId;
          f.seenIds = m.seenIds;
          f.lastCheckedMs = Date.now();
        }
      });
      s.callerMem = r.mem;
    }
    return {
      status: 'checked',
      updates_found: updates.length,
      updates,
      note: updates.length ? 'נמצאו עדכונים חדשים במעקבים שלך.' : 'אין עדיין פוסטים חדשים במעקבים שלך מאז הבדיקה הקודמת.'
    };
  }

  // action === 'add'
  const rawCh = clip(args.telegram_channel || '', 60);
  const keyword = clip(args.keyword || '', 60);
  if (!rawCh && !keyword) {
    return { error: 'יש לציין לפחות שם ערוץ טלגרם או מילת נושא למעקב (למשל "ינון מגל" או "ירושלים").' };
  }
  let resolvedChannel = '';
  let channelLabel = rawCh;
  if (rawCh) {
    resolvedChannel = sanitizeAsciiHandle(rawCh, false);
    if (!resolvedChannel) {
      const h = await resolveSocialHandles(rawCh, { needTelegram: true }).catch(() => null);
      if (h && h.telegramChannel) resolvedChannel = h.telegramChannel;
    }
    if (!resolvedChannel && !keyword) {
      return { error: `לא הצלחתי לאתר ערוץ טלגרם בשם "${rawCh}". אפשר לתת שם ערוץ באנגלית או להקים מעקב לפי מילת נושא.` };
    }
  }

  const rawNotify = String(args.notify || 'tzintuk').toLowerCase().trim();
  const notify = ['email', 'both', 'tzintuk'].includes(rawNotify) ? rawNotify : 'tzintuk';
  const label = resolvedChannel && keyword
    ? `${channelLabel || resolvedChannel} בנושא ${keyword}`
    : (resolvedChannel ? `ערוץ ${channelLabel || resolvedChannel}` : `נושא ${keyword}`);

  const baseEntry = {
    id: 'sf_' + crypto.randomBytes(3).toString('hex'),
    channel: resolvedChannel,
    channelLabel: channelLabel || resolvedChannel,
    keyword,
    notify,
    label,
    since: Date.now(),
    lastPostId: 0,
    seenIds: [],
    lastCheckedMs: Date.now()
  };

  // סריקה ראשונית כדי לסמן את הפוסטים שכבר קיימים ולא לשלוח עליהם התרעה כפולה
  try {
    const init = await fetchSocialFollowMatches(baseEntry, { initial: true });
    baseEntry.lastPostId = init.maxId || 0;
    baseEntry.seenIds = init.seenIds || [];
  } catch (e) {}

  const r = await updateCallerMemory(s.ph, mem => {
    const cur = Array.isArray(mem.socialFollows) ? mem.socialFollows : [];
    const filtered = cur.filter(f => !(String(f.channel || '') === baseEntry.channel && String(f.keyword || '') === baseEntry.keyword));
    mem.socialFollows = [baseEntry, ...filtered].slice(0, 10);
    return (mem.follows || []).length + mem.socialFollows.length;
  });
  s.callerMem = r.mem;
  if (!r.saved) return { error: 'שמירת המעקב הקבוע נכשלה' };

  const index = await loadFollowIndex();
  index.add(s.ph);
  if (FOLLOWS_INDEX) await writeYemotText(FOLLOWS_INDEX, JSON.stringify({ phones: [...index] })).catch(() => false);

  const notifyHe = notify === 'both' ? 'בצנתוק וגם במייל' : (notify === 'email' ? 'במייל' : 'בצנתוק');
  const needsEmailWarn = (notify === 'email' || notify === 'both') && !defaultRecipient(s)
    ? ' שים לב שעדיין לא שמורה כתובת מייל, בקש לשמור מייל כדי שההתרעות יישלחו גם לשם.'
    : '';
  return {
    status: 'following',
    follow: { id: baseEntry.id, label: baseEntry.label, channel: baseEntry.channel, keyword: baseEntry.keyword, notify },
    total_active: (r.mem.socialFollows || []).length,
    note: `המעקב הקבוע אחרי "${baseEntry.label}" פעיל כעת. הבדיקה רצה אוטומטית כל חצי שעה ותקבל עדכון ${notifyHe}. ניתן לצפות, לבדוק או לבטל בכל עת בשלוחת הקיצורים מקש 8 ואז 7.${needsEmailWarn}`
  };
}

async function checkSocialFollows() {
  if (isShabbatIsrael() || isSleepHoursIsrael()) return;
  const index = await loadFollowIndex();
  for (const phone of index) {
    const mem = await loadCallerMemory(phone);
    if (!mem || mem.unsafe || !Array.isArray(mem.socialFollows) || !mem.socialFollows.length) continue;

    let anyTzintuk = false;
    const emailDigestItems = [];
    const updatesById = new Map();

    for (const f of mem.socialFollows.slice(0, 10)) {
      try {
        const res = await fetchSocialFollowMatches(f, { initial: false });
        updatesById.set(f.id, { maxId: res.maxId, seenIds: res.seenIds });
        if (!res.fresh.length) continue;
        if (f.notify === 'tzintuk' || f.notify === 'both' || !f.notify) anyTzintuk = true;
        if (f.notify === 'email' || f.notify === 'both') {
          for (const it of res.fresh.slice(0, 3)) {
            emailDigestItems.push({ follow: f, item: it });
          }
        }
      } catch (e) {
        console.error('social follow check:', f.label, e.message);
      }
    }

    if (updatesById.size) {
      await updateCallerMemory(phone, m => {
        for (const f of (m.socialFollows || [])) {
          const u = updatesById.get(f.id);
          if (!u) continue;
          if (u.maxId > (f.lastPostId || 0)) f.lastPostId = u.maxId;
          f.seenIds = u.seenIds;
          f.lastCheckedMs = Date.now();
        }
      });
    }

    if (emailDigestItems.length && mem.email && GAS_MAIL_URL) {
      try {
        const mailFiles = [];
        const ctxList = [];
        let attachedBytes = 0;
        for (let i = 0; i < emailDigestItems.length && i < 5; i++) {
          const { follow, item } = emailDigestItems[i];
          const directU = String(item.mediaUrl || '').trim();
          let attachedName = '';
          if (/^https?:\/\/cdn\d*\.telesco\.pe\//i.test(directU) && mailFiles.length < 2 && attachedBytes < 10 * 1024 * 1024) {
            const dl = await downloadDirectMediaFast(directU, 10 * 1024 * 1024, 20000).catch(() => null);
            if (dl && dl.buffer && (attachedBytes + dl.bytes) <= 13 * 1024 * 1024) {
              attachedName = `${String(i + 1).padStart(2, '0')}_${safeFileName(item.title || follow.channel || 'telegram')}.${dl.ext}`;
              mailFiles.push({ filename: attachedName, base64: dl.buffer.toString('base64'), mimeType: dl.mimeType });
              attachedBytes += dl.bytes;
            }
          }
          ctxList.push({
            filename: attachedName || item.title || follow.label,
            title: `[${follow.label}] ${item.title || 'עדכון חדש'}`,
            source: item.channel ? `טלגרם @${item.channel}` : 'טלגרם',
            postText: item.postText || item.text || '',
            postAuthor: item.channel ? `@${item.channel}` : '',
            postDateHe: item.dateHe || nowIsraelInfo().shortStamp,
            pageUrl: item.pageUrl || ''
          });
        }
        const md = buildMediaPostContextMarkdown(ctxList);
        await sendViaGasEmail({
          to: mem.email,
          subject: `עדכון מעקב קבוע (${emailDigestItems.length} פוסטים חדשים) — נחום AI`,
          body: `שלום,\nהתקבלו **${emailDigestItems.length} עדכונים חדשים** במעקבים הקבועים שלך:\n\n${md}`,
          badgeText: 'התרעת מעקב קבוע • טלגרם',
          files: mailFiles
        }, Date.now() + 90000);
      } catch (e) {
        console.error('social follow email:', e.message);
      }
    }

    if (anyTzintuk) {
      await sendYemotTzintuk(phone).catch(() => {});
    }
  }
}

async function checkFollows() {
  const index = await loadFollowIndex();
  for (const phone of index) {
    const mem = await loadCallerMemory(phone);
    if (!mem || mem.unsafe || !mem.follows.length) continue;
    const fresh = [];
    for (const f of mem.follows) {
      try {
        const res = await findFullSongs({ artist: f.artist, aliases: f.aliases, limit: 6 });
        for (const song of res.songs) {
          if (song.publishedAt > f.since && !(f.seen || []).includes(song.id)) fresh.push({ artist: f.artist, item: song });
        }
      } catch (e) { console.error('follow check:', e.message); }
    }
    if (!fresh.length) continue;
    await updateCallerMemory(phone, m => {
      for (const x of fresh) {
        const f = m.follows.find(y => y.artist === x.artist);
        if (f) f.seen = [x.item.id, ...(f.seen || [])].slice(0, 40);
        m.alerts = [x, ...m.alerts.filter(a => a.item.id !== x.item.id)].slice(0, 10);
      }
    });
    await sendYemotTzintuk(phone);
  }
  await checkSocialFollows().catch(e => console.error('social follows loop:', e.message));
}

// ============================================================================
// זיכרון מתקשר + משימות ברקע עם צנתוק
// ============================================================================
const SAVE_MEMORY_DECL = {
  name: 'save_caller_memory',
  description: 'Save caller facts, default email, places, routes, voice shortcuts/routines (keys 1-8), contacts, lists, or reminders.',
  parameters: {
    type: 'OBJECT',
    properties: {
      action_announcement: { type: 'STRING' },
      fact: { type: 'STRING', description: '"Key: value" in Hebrew' },
      my_email: { type: 'STRING', description: 'Caller default email' },
      place_label: { type: 'STRING', description: 'Place label ("בית","עבודה")' },
      place_address: { type: 'STRING', description: 'Address in Israel or "delete"' },
      route_name: { type: 'STRING', description: 'Route label; omits origin/dest to save last route' },
      route_origin: { type: 'STRING' },
      route_destination: { type: 'STRING', description: 'Destination or "delete"' },
      shortcut_key: { type: 'STRING', description: 'Key "1".."8"' },
      shortcut_prompt: { type: 'STRING', description: 'Command or "delete"' },
      shortcut_steps: { type: 'ARRAY', items: { type: 'STRING' }, description: '2-6 macro routine steps' },
      shortcut_label: { type: 'STRING', description: 'Short Hebrew menu label' },
      contact_name: { type: 'STRING' },
      contact_email: { type: 'STRING' },
      list_name: { type: 'STRING' },
      list_item: { type: 'STRING' },
      list_action: { type: 'STRING', description: '"add"|"remove"|"clear"' },
      reminder_text: { type: 'STRING' },
      reminder_time: { type: 'STRING', description: '"HH:MM", "+30m", ISO' },
      clear_all: { type: 'BOOLEAN' }
    },
    required: ['action_announcement']
  }
};

const REMINDERS_INDEX = HISTORY_EXT ? `ivr2:/${HISTORY_EXT}/reminders_index.ini` : '';
let reminderPhones = null;

async function loadReminderIndex() {
  if (reminderPhones) return reminderPhones;
  if (!REMINDERS_INDEX || !TOKEN) return new Set();
  const r = await readYemotText(REMINDERS_INDEX);
  if (r.status === 'error') return new Set();
  let list = [];
  try { list = r.status === 'ok' ? JSON.parse(r.contents).phones || [] : []; } catch (e) {}
  reminderPhones = new Set(list);
  return reminderPhones;
}

async function runSaveCallerMemory(args, s) {
  if (!s.ph || !HISTORY_EXT) return { error: 'שמירה קבועה זמינה רק למספר טלפון מזוהה' };
  if (args.my_email) {
    const email = normalizeSpokenEmailInput(args.my_email);
    if (!email) return { error: 'לא זוהתה כתובת מייל תקינה' };
    const spelled = spellEmailForHebrewSpeech(email);
    s.pendingEmail = { to: email, spelled, saveAsDefault: true };
    s.awaitingEmailConfirm = true;
    return { status: 'awaiting_user_email_confirmation', detected_email: email, spelled_for_speech: spelled, instruction_to_model: 'המערכת תטפל אוטומטית באישור כתובת המייל במקש 1 בסיום התור — אל תבקש אישור מהמתקשר בעצמך.' };
  }

  if (args.shortcut_key !== undefined && args.shortcut_key !== null && String(args.shortcut_key).trim() !== '') {
    const k = String(args.shortcut_key).replace(/\D/g, '');
    if (!/^[1-8]$/.test(k)) return { error: 'ניתן להגדיר קיצורים ושגרות למקשים 1 עד 8 בלבד' };
    const steps = Array.isArray(args.shortcut_steps)
      ? args.shortcut_steps.map(x => clip(String(x || '').trim(), 160)).filter(Boolean).slice(0, 6)
      : [];
    const rawPrompt = clip(args.shortcut_prompt || (steps.length ? steps.join(' ; וגם ') : ''), 420);
    const delSc = (!rawPrompt && !steps.length) || /^(delete|מחק|הסר|בטל)$/i.test(rawPrompt);
    const label = clip(args.shortcut_label || (steps.length ? `שגרת ${steps.length} צעדים` : rawPrompt), 55);
    const r = await updateCallerMemory(s.ph, mem => {
      mem.shortcuts = mem.shortcuts || {};
      if (delSc) delete mem.shortcuts[k];
      else mem.shortcuts[k] = { label, prompt: rawPrompt, ...(steps.length ? { steps } : {}), updatedAt: nowIsraelInfo().shortStamp };
    });
    s.callerMem = r.mem;
    if (!r.saved) return { error: 'שמירת הקיצור נכשלה' };
    return delSc
      ? { status: 'shortcut_deleted', key: k }
      : {
          status: 'shortcut_saved',
          key: k,
          label,
          prompt: rawPrompt,
          steps_count: steps.length || 1,
          instruction_to_model: `אשר בקצרה ש${steps.length > 1 ? `השגרה מרובת-הצעדים "${label}" (${steps.length} שלבים)` : `הקיצור "${label}"`} נשמר במקש ${k}, וניתן להפעיל אותו בכל עת דרך מקש 8 בתפריט.`
        };
  }

  if (args.place_label) {
    const label = clip(args.place_label, 40).replace(/^ה/, '');
    const addr = clip(args.place_address, 140);
    const delPlace = !addr || /^delete|מחק$/i.test(addr);
    const r = await updateCallerMemory(s.ph, mem => {
      mem.savedPlaces = mem.savedPlaces || {};
      if (delPlace) delete mem.savedPlaces[label];
      else mem.savedPlaces[label] = addr;
    });
    s.callerMem = r.mem;
    return r.saved ? { status: delPlace ? 'place_deleted' : 'place_saved', label, address: addr } : { error: 'השמירה נכשלה' };
  }

  if (args.route_name) {
    const rName = clip(args.route_name, 50);
    const delRoute = /^delete|מחק$/i.test(String(args.route_destination || ''));
    const lastMeta = s.routeQueryMeta || (s.session && s.session.routeQueryMeta) || {};
    const orig = clip(args.route_origin || lastMeta.origin, 120);
    const dest = delRoute ? '' : clip(args.route_destination || lastMeta.destination, 120);
    if (!delRoute && (!orig || !dest)) return { error: 'חסרים מוצא או יעד לשמירת המסלול' };
    const r = await updateCallerMemory(s.ph, mem => {
      mem.savedRoutes = (mem.savedRoutes || []).filter(x => x.name !== rName);
      if (!delRoute) mem.savedRoutes.unshift({ name: rName, origin: orig, destination: dest, mode: lastMeta.mode || 'transit' });
      mem.savedRoutes = mem.savedRoutes.slice(0, 15);
    });
    s.callerMem = r.mem;
    return r.saved ? { status: delRoute ? 'route_deleted' : 'route_saved', route_name: rName, origin: orig, destination: dest } : { error: 'השמירה נכשלה' };
  }

  if (args.contact_name) {
    const cName = clip(args.contact_name, 40);
    const cMail = normalizeSpokenEmailInput(args.contact_email);
    if (!cMail) return { error: 'לא זוהתה כתובת מייל תקינה לאיש הקשר' };
    const r = await updateCallerMemory(s.ph, mem => {
      mem.contacts = mem.contacts || {};
      mem.contacts[cName] = cMail;
    });
    s.callerMem = r.mem;
    return r.saved ? { status: 'contact_saved', contact_name: cName, email: cMail } : { error: 'השמירה נכשלה' };
  }

  if (args.list_name) {
    const lName = clip(args.list_name, 40);
    const item = clip(args.list_item, 120);
    const act = String(args.list_action || 'add').toLowerCase();
    const r = await updateCallerMemory(s.ph, mem => {
      mem.lists = mem.lists || {};
      const cur = Array.isArray(mem.lists[lName]) ? mem.lists[lName] : [];
      if (act === 'clear') mem.lists[lName] = [];
      else if (act === 'remove' && item) mem.lists[lName] = cur.filter(x => !x.includes(item));
      else if (item && !cur.includes(item)) mem.lists[lName] = [...cur, item].slice(0, 40);
    });
    s.callerMem = r.mem;
    return r.saved ? { status: 'list_updated', list_name: lName, items: r.mem.lists[lName] || [] } : { error: 'השמירה נכשלה' };
  }

  if (args.reminder_text && args.reminder_time) {
    const iso = parseIsraelTimeInput(args.reminder_time);
    if (!iso) return { error: 'זמן התזכורת לא זוהה או שהוא בעבר' };
    const dueMs = new Date(iso).getTime();
    const rem = { id: newId('rem'), text: clip(args.reminder_text, 200), dueMs, dueHe: fmtTimeIL(dueMs), fired: false };
    const r = await updateCallerMemory(s.ph, mem => {
      mem.reminders = [rem, ...(mem.reminders || []).filter(x => !x.fired)].slice(0, 15);
      return mem.reminders.length;
    });
    s.callerMem = r.mem;
    if (!r.saved) return { error: 'התזכורת לא נשמרה' };
    const idx = await loadReminderIndex();
    idx.add(s.ph);
    if (REMINDERS_INDEX) await writeYemotText(REMINDERS_INDEX, JSON.stringify({ phones: [...idx] })).catch(() => {});
    return { status: 'reminder_scheduled', text: rem.text, due_time: rem.dueHe };
  }

  const fact = clip(args.fact, 180);
  if (!args.clear_all && !fact) return { error: 'אין מה לשמור' };
  const r = await updateCallerMemory(s.ph, mem => {
    if (args.clear_all) { mem.notes = []; return; }
    const prefix = fact.includes(':') ? fact.split(':')[0].trim() : '';
    if (prefix) mem.notes = mem.notes.filter(n => !n.startsWith(prefix + ':'));
    mem.notes = [fact, ...mem.notes].slice(0, 20);
  });
  s.callerMem = r.mem;
  return r.saved ? { status: 'saved_permanently', notes: r.mem.notes } : { error: 'השמירה נכשלה, הפרט לא נשמר' };
}

const START_BG_TASK_DECL = {
  name: 'start_background_task',
  description: 'Run a long multi-step research/coding/document pipeline in the background so the caller can keep chatting or hang up and get a callback ring when finished.',
  parameters: {
    type: 'OBJECT',
    properties: {
      action_announcement: { type: 'STRING' },
      task_title: { type: 'STRING', description: 'Short Hebrew title' },
      detailed_mission: { type: 'STRING', description: 'Full instructions for the background agent' }
    },
    required: ['action_announcement', 'task_title', 'detailed_mission']
  }
};

// רישום תוצאת משימה (הצלחה או כשל, בכנות) והודעה למתקשר
async function completeBackgroundTask(phone, task, { silent = false, recorded = false } = {}) {
  await updateCallerMemory(phone, mem => {
    mem.completedBgTasks = [task, ...mem.completedBgTasks].slice(0, 8);
    const conv = mem.conversations.find(c => c.id === task.originConvId);
    if (conv && !recorded) {
      conv.turns.push({ q: `[משימת רקע: ${task.title}]`, a: task.resultSpeech });
      conv.updatedAt = nowIsraelInfo().shortStamp;
    }
  });
  if (silent) return;
  const callState = await isCallerActiveInYemot(phone);
  const liveKey = activeCallsByPhone[phone];
  if (callState.inChat && liveKey && calls[liveKey]) {
    calls[liveKey].pendingBgNotice = task.ok
      ? `דרך אגב, המשימה ברקע בנושא ${task.title} הסתיימה, ואפשר לשמוע אותה בשיחה הבאה.`
      : `דרך אגב, המשימה ברקע בנושא ${task.title} לא הושלמה.`;
  } else if (!callState.inCall) {
    const tz = await sendYemotTzintukDetailed(phone, { transferToFolder: CHAT_EXT });
    task.tzintukSent = !!tz.ok;
    await updateCallerMemory(phone, mem => {
      const x = (mem.completedBgTasks || []).find(y => y.id === task.id);
      if (x) x.tzintukSent = !!tz.ok;
    }).catch(() => {});
  }
}

function launchDetachedBackgroundAgent({ phone, originConvId, historySnapshot, session, taskTitle, detailedMission }) {
  if (!phone) return false;
  const bgId = newId('bg');
  bgTasksByPhone[bgId] = { phone, title: taskTitle, startedAt: Date.now() };

  (async () => {
    const bgDeadline = Date.now() + 280000;
    const bg = Object.assign(newSession(session.d, session.sys, session.g), {
      ph: phone, id: bgId, callerMem: await loadCallerMemory(phone), h: historySnapshot.slice(-10),
      confirmedEmails: new Set(session.confirmedEmails), userText: detailedMission
    });
    const t = createTurn(bg, null);
    t.groups = new Set(['production', 'media', 'transit']);
    let ok = false, speech = '';
    try {
      const res = await askModel(t, [{
        role: 'user',
        parts: [{ text: `בצע כעת במלואה את משימת הרקע הבאה, וסכם בבהירות מה בוצע ומה לא הצליח: ${detailedMission}` }]
      }], bgDeadline, { isBackground: true });
      speech = parseCtl(responseText(res)).text;
      if (!speech) throw new Error('לא התקבלה תשובה מהמודל');
      const notes = failedActionNotes(t.toolLog);
      ok = !notes;
      speech = [speech, notes].filter(Boolean).join(' ');
    } catch (e) {
      speech = `לא הצלחתי להשלים את המשימה: ${e.userMessage || (isBudget(e) ? 'תם הזמן שהוקצב לה' : 'אירעה תקלה')}.`;
    }
    delete bgTasksByPhone[bgId];
    if (t.pendingEmail) bgPendingEmails[bgId] = t.pendingEmail;
    await completeBackgroundTask(phone, { id: bgId, title: taskTitle, originConvId: originConvId || '', ok, resultSpeech: speech.slice(0, 2500), completedAt: nowIsraelInfo().shortStamp });
  })().catch(e => console.error('BG task fatal:', e.message));

  return true;
}

// ============================================================================
// ניתוב כלים: נטענים רק הכלים שהבקשה צריכה, ועוד לפי בקשת המודל
// ============================================================================
const LOAD_TOOLS_DECL = {
  name: 'load_tools',
  description: 'Load tool group: "transit" (routes, stops, buses, Israel Railways trains), "audio_live" (songs, podcasts, live radio/TV, player, recordings), "social_dl" (Telegram/IG/TikTok/X/FB/YouTube, voice social feeds, video summary, books, follows), "production" (files, code, Word, ZIP, web HTML, images, email, deep reasoning, bg task), or "memory" (save facts, email, places, routes, shortcuts, lists, reminders).',
  parameters: {
    type: 'OBJECT',
    properties: { action_announcement: { type: 'STRING' }, group: { type: 'STRING' } },
    required: ['group']
  }
};

const REGISTER_TZINTUK_DECL = {
  name: 'register_tzintuk',
  description: 'Manage free Yemot callback alerts (tzintuk): "register" (default), "status", or "test".',
  parameters: {
    type: 'OBJECT',
    properties: {
      action_announcement: { type: 'STRING', description: 'Short masculine Hebrew status' },
      action: { type: 'STRING', description: '"register" | "status" | "test"' }
    }
  }
};

const GROUP_PATTERNS = {
  transit: /אוטובוס|רכבת(?:\s*ישראל)?|תחנת\s*רכבת|נבון|סבידור|השלום|ההגנה|חוף\s*הכרמל|פאתי\s*מודיעין|מפרץ\s*מרכז|תחבורה|מסלול|איך (?:מגיעים|להגיע|נוסעים|אני מגיע)|מתי (?:לצאת|צריך לצאת|הכי מאוחר)|להגיע עד|עד השעה|באיזו שעה לצאת|נסיעה|לנסוע|קו \d|תחנ|מק["״]?ט|זמן אמת|סירי|siri|לוח(?:ות)? זמנים|לו["״]?ז|כל כמה זמן|אוטובוס (?:ראשון|אחרון)|שעות פעילות|מתי (?:יוצא|מגיע|יש קו)|כתובת|שעות פתיחה|טלפון של|בית מרקחת|בית כנסת|קרוב|ניווט|הליכה|איפה (?:יש|נמצא)|\b\d{4,5}\b.*(?:ל-?|אל)\s*\b\d{4,5}\b/i,
  audio_live: /שיר|זמר|סינגל|אלבום|ניגון|מוזיקה|מוסיקה|תלחין|להלחין|ליריה|lyria|תנגנ?|נגן|השמע|תשמיע|לשמוע|להאזין|האזנה|פודקאסט|שיעור|פרק|רדיו|חדשות|מבזק|ספריי?ה|תיקיי?ה|תיקיות|מועדפים|סימני|עקוב אחרי זמר|מעקב.*זמר|ערוץ\s*(?:11|12|13|14)|עכשיו 14|כאן 11|קשת 12|רשת 13|שידור חי|לייב|טלוויזי|הקלט(?:ה|ת)?|להקליט|תזמן|לתזמן/i,
  social_dl: /יוטיוב|youtube|youtu\.be|טלגרם|telegram|t\.me|ערוץ\s*קולי|טלגרם\s*קולי|הקראת\s*פוסטים|שגרת\s*(?:טלגרם|טוויטר|רשתות)|מחזור\s*ערוצים|אינסטגרם|instagram|רילס?|reels?|טיקטוק|tiktok|טוויטר|twitter|x\.com|פייסבוק|facebook|fb\.watch|סאונדקלאוד|soundcloud|audius|archive|dailymotion|peertube|רשת(?:ות)? חברתי|סרטונ|וידאו|קליפ|פוסט(?:ים)?|תמלל|לתמלל|תמלול|תסכם|לסכם|סיכום|תמשוך|משוך|תוריד|להוריד|הורדה|ספר|פידיאף|pdf|epub|מעקב|עקוב|תעקוב|עוקב|צנתוק|צנתוקים|התרעה|צלצול/i,
  production: /מייל|דוא"?ל|תשלח|שלח|וורד|word|docx|מסמך|פצל|פיצול|קובץ|קבצים|קוד|תוכנ|פרויקט|אתר|דף אינטרנט|html|base64|בייס\s*64|אופליין|offline|רב\s*עמודי|סרוק\s*קישורים|תמונ|צייר|ציור|הקלטה|קריינות|זיפ|zip|נתח|ניתוח|אלגוריתם|תכתוב|כתוב לי|לכתוב|ברקע|תבנה|לבנות|ניאון|קרבון|neon|carbon|בתשלום|גוגל סרץ|רנדר|render|מודל חדש|עדכן מודל|תערוך|ערוך|שנה שם|ארוז/i,
  memory: /זכור|תזכור|לזכור|שמור|תשמור|לשמור|זיכרון|ה?מייל שלי|כתובת.*שלי|קיצור|שגרה|איש קשר|אנשי קשר|רשימ(?:ה|ת)|תזכיר|תזכורת|תמחק.*זיכרון|נקה.*זיכרון|קבוע|תגדיר לי|עדכן מייל|החלף מייל/i
};

const FOLLOWUP_REF_RE = /(?:^|\s|[.,!?])(?:זה|זאת|את זה|אותו|אותה|אותם|הראשון|השני|השלישי|הבא|הקודם|עוד|שלח|למייל|תוריד|תשמיע|תפעיל|לשם|חזרה|גם|כן|בטח|בבקשה|הקובץ|הקבצים|הסרטון|השיר|המסלול|תערוך|תארוז|לזיפ)(?=\s|$|[.,!?])/;

function routeGroups(text, sticky) {
  const groups = new Set();
  if (!text) {
    groups.add('transit'); groups.add('audio_live'); groups.add('social_dl'); groups.add('production');
    return groups;
  }
  for (const [g, re] of Object.entries(GROUP_PATTERNS)) if (re.test(text)) groups.add(g);
  const stickyList = Array.isArray(sticky) ? sticky : [...(sticky || [])];
  if (stickyList.length) {
    const isShortFollowUp = groups.size === 0 && text.trim().length < 75 && FOLLOWUP_REF_RE.test(text);
    const isExplicitCrossRef = /את זה|אותו|אותה|אותם|הקובץ|הקבצים|המסלול|השיר|הסרטון/.test(text);
    if (isShortFollowUp || isExplicitCrossRef) {
      for (const sg of stickyList) groups.add(sg);
    }
  }
  return groups;
}

function declsForGroups(groups, opts = {}, sOrTurn = null) {
  const decls = [];
  const seen = new Set();
  const pushD = d => { if (d && d.name && !seen.has(d.name)) { seen.add(d.name); decls.push(d); } };

  for (const d of [PARALLEL_SEARCH_DECL, FETCH_WEBPAGE_DECL, WEATHER_DECL, LOAD_TOOLS_DECL]) pushD(d);

  const turnText = String((sOrTurn && (sOrTurn.userText || (sOrTurn.session && sOrTurn.session.userText))) || '');
  const explicitPaid = hasExplicitPaidRequest(turnText);
  const explicitRender = /רנדר|render|מודל\s*חדש|עדכ[נו]\s*(?:את\s*)?(?:ה)?מודל|משתנ(?:י|ה)\s*סביבה|איזה\s*מודלים/i.test(turnText);

  if (groups.has('memory') || opts.includeMemory || GROUP_PATTERNS.memory.test(turnText)) {
    pushD(SAVE_MEMORY_DECL);
  }
  if (listSessionFiles(sOrTurn).length > 0 || groups.has('production')) {
    pushD(MANAGE_SESSION_FILES_DECL);
  }
  if (groups.has('transit')) {
    pushD(BUS_STOP_DECL); pushD(BUS_LINE_SCHEDULE_DECL); pushD(TRAIN_SCHEDULE_DECL);
    if (MAPS_KEY) { pushD(MAPS_DECL); pushD(PLACES_DECL); }
  }
  const wantAudio = groups.has('audio_live') || groups.has('media');
  const wantSocial = groups.has('social_dl') || groups.has('media');
  if (wantAudio) {
    pushD(FIND_SONGS_DECL); pushD(BROWSE_PODCASTS_DECL);
    if (!opts.isBackground) {
      pushD(PLAY_MEDIA_ITEM_DECL); pushD(MY_LIBRARY_DECL); pushD(FOLLOW_ARTIST_DECL);
      pushD(RECORD_LIVE_STREAM_DECL); pushD(REGISTER_TZINTUK_DECL);
    }
  }
  if (wantSocial) {
    pushD(SEARCH_GLOBAL_MEDIA_DECL); pushD(YOUTUBE_DECL); pushD(SUMMARIZE_VIDEO_DECL);
    if (!opts.isBackground) {
      pushD(PLAY_MEDIA_ITEM_DECL); pushD(FOLLOW_SOCIAL_TOPIC_DECL); pushD(VOICE_FEED_DECL); pushD(REGISTER_TZINTUK_DECL);
    }
    if (GAS_MAIL_URL) { pushD(EMAIL_MEDIA_DECL); pushD(FIND_DOCUMENT_DECL); }
  }
  if (groups.has('production')) {
    pushD(DEEP_REASONING_DECL); pushD(DOWNLOAD_WEBPAGE_DECL);
    if (!opts.isBackground) { pushD(START_BG_TASK_DECL); pushD(GEN_AUDIO_DECL); pushD(REGISTER_TZINTUK_DECL); }
    if (GAS_MAIL_URL) {
      pushD(SEND_EMAIL_DECL); pushD(CREATE_FILES_EMAIL_DECL); pushD(GEN_IMAGE_DECL); pushD(SEARCH_IMAGES_DECL);
      pushD(FIND_DOCUMENT_DECL);
    }
  }
  // מודלי תשלום (Neon / Carbon / Google Search / Lyria) מונגשים אך ורק בבקשה מפורשת של המשתמש!
  if (explicitPaid) {
    pushD(GEMINI_PAID_EXPERT_DECL);
    if (!opts.isBackground) pushD(GENERATE_MUSIC_LYRIA_DECL);
  }
  if (explicitRender || explicitPaid) {
    pushD(MANAGE_RENDER_MODELS_DECL);
  }
  return decls;
}

// ============================================================================
// לולאת הסוכן הרב-שלבית (עד 12 שלבים ברצף)
// ============================================================================
const MAX_AGENT_STEPS = 12;

const ACTION_LABELS = {
  send_email: 'שליחת המייל', create_and_email_files: 'יצירת הקבצים ושליחתם', generate_image: 'יצירת התמונה',
  search_and_email_images: 'חיפוש התמונות ושליחתן', find_and_email_document: 'חיפוש והורדת הספר או המסמך',
  email_media: 'שליחת הקובץ למייל', play_media_item: 'ההשמעה', summarize_video: 'תמלול וסיכום הסרטון',
  save_caller_memory: 'השמירה', my_library: 'העדכון בספרייה', follow_artist: 'המעקב אחרי הזמר',
  follow_social_topic: 'המעקב הקבוע בטלגרם',
  generate_audio: 'יצירת ההקלטה', start_background_task: 'משימת הרקע', register_tzintuk: 'שירות הצנתוקים',
  bus_stop_info: 'בדיקת התחנה', bus_line_schedule: 'בדיקת לוח הזמנים', train_schedule: 'בדיקת לו"ז רכבת ישראל', record_live_stream: 'הקלטת השידור החי',
  download_webpage: 'הורדת האתר', manage_session_files: 'הפעולה על הקבצים',
  gemini_paid_expert: 'הפעלת מודל Gemini בתשלום', generate_music_lyria: 'יצירת המוזיקה בליריה',
  manage_render_models: 'ניהול המודלים ב-Render', search_global_media: 'חיפוש המדיה והרשתות', voice_social_feed: 'הערוץ הקולי'
};

// הודעה קבועה מהשרת על פעולה שנכשלה, כדי שלא תיאמר הצלחה בטעות
function failedActionNotes(toolLog) {
  const last = {};
  for (const x of toolLog || []) if (ACTION_LABELS[x.name]) last[x.name] = x.ok;
  const failed = Object.keys(last).filter(n => !last[n]).map(n => ACTION_LABELS[n]);
  return failed.length ? `לידיעתך: ${failed.join(' וגם ')} לא הצליחה.`.replace('יצירת הקבצים ושליחתם לא הצליחה', 'יצירת הקבצים ושליחתם לא הצליחו') : '';
}

async function executeTool(fname, args, t, deadline) {
  switch (fname) {
    case 'google_maps_route': return runGoogleMapsRoute(args, t, deadline);
    case 'google_places_search': return runGooglePlacesSearch(args, t, deadline);
    case 'bus_stop_info': return runBusStopInfo(args, t, deadline);
    case 'bus_line_schedule': return runBusLineSchedule(args, t, deadline);
    case 'train_schedule': return runTrainSchedule(args, t, deadline);
    case 'web_search_parallel': return runParallelGroqSearch(args.queries, t, deadline);
    case 'fetch_webpage': return runFetchWebpage(args, t, deadline);
    case 'download_webpage': return runDownloadWebpage(args, t, deadline);
    case 'manage_session_files': return runManageSessionFiles(args, t, deadline);
    case 'gemini_paid_expert': return runGeminiPaidExpert(args, t, deadline);
    case 'generate_music_lyria': return runGenerateMusicLyria(args, t, deadline);
    case 'manage_render_models': return runManageRenderModels(args, t, deadline);
    case 'search_global_media': return runSearchGlobalMedia(args, t, deadline);
    case 'voice_social_feed': return runVoiceSocialFeed(args, t, deadline);
    case 'get_weather': return runGetWeather(args, t, deadline);
    case 'youtube_search': return runYoutubeSearch(args, t, deadline);
    case 'deep_reasoning_expert': return runDeepReasoningExpert(args, t, deadline);
    case 'send_email': return runSendEmail(args, t, deadline);
    case 'create_and_email_files': return runCreateAndEmailFiles(args, t, deadline);
    case 'generate_image': return runGenerateImage(args, t, deadline);
    case 'search_and_email_images': return runSearchAndEmailImages(args, t, deadline);
    case 'find_and_email_document': return runFindAndEmailDocument(args, t, deadline);
    case 'generate_audio': return runGenerateAudio(args, t, deadline);
    case 'find_songs': return runFindSongs(args, t, deadline);
    case 'browse_podcasts': return runBrowsePodcasts(args, t);
    case 'play_media_item': return runPlayMediaItem(args, t, deadline);
    case 'my_library': return runMyLibrary(args, t);
    case 'email_media': return runEmailMedia(args, t, deadline);
    case 'summarize_video': return runSummarizeVideo(args, t, deadline);
    case 'follow_artist': return runFollowArtist(args, t, deadline);
    case 'follow_social_topic': return runFollowSocialTopic(args, t, deadline);
    case 'record_live_stream': return runRecordLiveStream(args, t);
    case 'save_caller_memory': return runSaveCallerMemory(args, t);
    case 'register_tzintuk': {
      if (!t.ph) return { error: 'שירות הצנתוקים זמין רק למספר טלפון מזוהה' };
      const tzAction = String(args.action || 'register').toLowerCase();
      if (tzAction === 'status') {
        const st = await getPhoneFreeTzintukList(t.ph, true);
        return {
          status: st.registered === true ? 'registered' : (st.registered === false ? 'not_registered' : 'unknown'),
          registered: st.registered === true,
          list_name: st.listName || '',
          active: st.active || 0,
          blocked: st.blocked || 0
        };
      }
      if (tzAction === 'test') {
        const res = await sendYemotTzintukDetailed(t.ph, { transferToFolder: CHAT_EXT, forceCheck: true });
        if (!res.ok) {
          return {
            status: 'failed',
            reason: res.reason,
            instruction_to_model: res.reason === 'not_registered_zero_units'
              ? 'המספר עדיין לא רשום ברשימת הצנתוקים החינמית ואין יחידות לשליחה בתשלום. הצע להפעיל register_tzintuk עם action="register" כדי להירשם בקליק.'
              : `שליחת צנתוק הניסיון נכשלה (${res.reason}). עדכן את המתקשר בכנות.`
          };
        }
        return { status: 'tzintuk_sent', mode: res.mode, target: res.target, calls_count: res.callsCount };
      }
      const cur = await getPhoneFreeTzintukList(t.ph, true);
      if (cur.registered === true) {
        return {
          status: 'already_registered',
          list_name: cur.listName,
          active: cur.active,
          instruction_to_model: 'עדכן את המתקשר שהוא כבר רשום ופעיל לצנתוקים בחינם, והצע לשלוח צנתוק ניסיון אם ירצה.'
        };
      }
      const regExt = await ensurePersonalTzintukExt(t.ph);
      if (!regExt) return { error: 'לא הצלחתי להכין כעת את שלוחת הרישום לצנתוקים' };
      t.transferToExt = regExt;
      t.transferNotice = 'מעביר אותך כעת לשלוחת ההרשמה החינמית לצנתוקים. הקש 1 לאישור ותחזור אליי מיד';
      return { status: 'transferring_to_tzintuk_registration' };
    }
    case 'load_tools': {
      const g = String(args.group || '').toLowerCase().trim();
      if (g === 'media') {
        t.groups.add('audio_live');
        t.groups.add('social_dl');
        return { status: 'loaded', groups: ['audio_live', 'social_dl'] };
      }
      if (!GROUP_PATTERNS[g]) return { error: 'Unknown group' };
      t.groups.add(g);
      return { status: 'loaded', group: g };
    }
    case 'start_background_task': {
      if (!t.ph) return { error: 'משימת רקע עם צנתוק זמינה רק למספר טלפון מזוהה' };
      const session = t.session || t;
      if (!session.convId) session.convId = newId('c');
      launchDetachedBackgroundAgent({
        phone: t.ph, originConvId: session.convId, historySnapshot: session.h, session,
        taskTitle: clip(args.task_title, 60) || 'משימה מרובת שלבים',
        detailedMission: String(args.detailed_mission || '')
      });
      return {
        status: 'running_in_background',
        instruction_to_model: `אשר בקצרה שהעברת את "${args.task_title}" לרקע ושיישלח צנתוק בסיום, והצע להמשיך לשוחח בינתיים.`
      };
    }
    default: return { error: 'Unknown tool: ' + fname };
  }
}

const TOOL_LIVE_ACTION = {
  google_maps_route: 'בודק מסלולי תחבורה',
  google_places_search: 'מחפש מקומות וכתובות',
  bus_stop_info: 'בודק זמני אוטובוס ב-SIRI',
  bus_line_schedule: 'בודק לוח זמנים במשרד התחבורה',
  train_schedule: 'בודק זמני רכבת ישראל לכל היום',
  web_search_parallel: 'מחפש מידע עדכני באינטרנט',
  fetch_webpage: 'קורא עמוד אינטרנט',
  download_webpage: 'מוריד את עמוד האינטרנט כ-HTML',
  manage_session_files: 'מבצע פעולה על קבצי השיחה',
  gemini_paid_expert: 'מפעיל את מודל Gemini המתקדם',
  generate_music_lyria: 'יוצר את השיר בליריה',
  manage_render_models: 'בודק ומאמת מודלים מול Render',
  search_global_media: 'מחפש במקורות המדיה, בטלגרם וברשתות',
  voice_social_feed: 'מכין עבורך את הערוץ הקולי',
  get_weather: 'בודק את תחזית מזג האוויר',
  youtube_search: 'מחפש תוצאות ביוטיוב',
  deep_reasoning_expert: 'מנתח לעומק את השאלה',
  send_email: 'שולח את המייל',
  create_and_email_files: 'יוצר את הקבצים ושולח למייל',
  generate_image: 'יוצר תמונה בשבילך',
  search_and_email_images: 'מחפש תמונות ושולח למייל',
  generate_audio: 'מכין הקלטת שמע',
  find_songs: 'מחפש שירים ומוזיקה',
  browse_podcasts: 'מחפש פרקי פודקאסט',
  play_media_item: 'טוען את השמע להשמעה',
  my_library: 'בודק את הספרייה האישית',
  email_media: 'מוריד ומכין את הקבצים למייל',
  summarize_video: 'מחלץ אודיו, מתמלל ומסכם את הסרטון',
  follow_artist: 'מעדכן מעקב אחרי הזמר',
  follow_social_topic: 'מנהל את המעקב הקבוע בטלגרם',
  record_live_stream: 'מטפל בהקלטת השידור החי',
  save_caller_memory: 'שומר את ההעדפות שלך',
  register_tzintuk: 'מטפל בשירות הצנתוקים',
  start_background_task: 'מעביר משימה לרקע'
};

const EMAIL_TRIGGER_TOOLS = new Set([
  'send_email', 'create_and_email_files', 'search_and_email_images', 'generate_image',
  'generate_audio', 'find_and_email_document', 'download_webpage', 'email_media',
  'manage_session_files', 'record_live_stream', 'summarize_video', 'save_caller_memory'
]);

async function askModel(t, contents, deadline, opts = {}) {
  let preferred = '';
  const job = t.job;
  const effDeadline = () => (job && job.noTimeLimit) ? Math.max(deadline, Date.now() + 120000) : deadline;
  const execCache = new Map();
  for (let step = 0; step < MAX_AGENT_STEPS; step++) {
    if (job && job.cancelled) throw new Error('cancelled');
    if (job) job.currentAction = step === 0 ? 'חושב על הבקשה שלך' : 'מעבד את הנתונים ומנסח תשובה';
    const body = {
      systemInstruction: { parts: [{ text: buildSystemPrompt(t, t.groups) }] },
      tools: [{ functionDeclarations: declsForGroups(t.groups, opts, t) }],
      contents
    };
    const a = await textGen(body, effDeadline(), detectDesiredThinkingLevel(t.userText, step), preferred);
    preferred = a._model || preferred;
    const cand = (a.candidates || [])[0] || {};
    const fcalls = ((cand.content || {}).parts || []).filter(p => p.functionCall);
    if (!fcalls.length) return a;

    // עדכון פעולה חיה לדיווח כל 15 שניות + הודעת ביניים
    const announcements = fcalls.map(c => (c.functionCall.args || {}).action_announcement).filter(Boolean);
    const firstToolName = fcalls[0] && fcalls[0].functionCall && fcalls[0].functionCall.name;
    const liveDesc = announcements[0] || (firstToolName && TOOL_LIVE_ACTION[firstToolName]) || 'מבצע פעולה';
    if (job) job.currentAction = String(liveDesc).replace(/[*#_\[\]]/g, '').replace(/\s+/g, ' ').trim().slice(0, 120);
    if (announcements.length) pushStatus(t, announcements[0]);

    const resp = await Promise.all(fcalls.map(async c => {
      const fname = c.functionCall.name;
      const callArgs = c.functionCall.args || {};
      const sig = toolCallSignature(fname, callArgs);
      let out;
      // משימה שבוטלה לא ממשיכה לבצע פעולות
      if (job && job.cancelled) {
        out = { error: 'cancelled by caller' };
      } else if (fname !== 'load_tools' && execCache.has(sig)) {
        out = {
          status: 'already_executed_in_this_turn',
          note: 'הפעולה כבר בוצעה באותם פרמטרים בתור זה — השתמש בתוצאה הקודמת.',
          previous_summary: execCache.get(sig)
        };
      } else {
        try {
          out = await executeTool(fname, callArgs, t, effDeadline());
        } catch (err) {
          if (isBudget(err)) throw err;
          console.error('Tool error', fname, err.message);
          out = { error: err.userMessage || err.message };
        }
        recordToolExecution(t, fname, callArgs, out);
        if (!(out && out.error) && fname !== 'load_tools') {
          execCache.set(sig, compactToolOutcome(fname, callArgs, out));
        }
      }
      t.toolLog.push({ name: fname, ok: !(out && out.error), error: out && out.error });
      const response = { functionResponse: { name: fname, response: out } };
      if (c.functionCall.id) response.functionResponse.id = c.functionCall.id;
      return response;
    }));

    // אחרי הצעד הראשון אין צורך לשלוח שוב את קובץ השמע: מחליפים אותו בתמליל
    if (step === 0 && opts.audioReplacement) {
      contents = contents.map(m => (m.parts || []).some(p => p.inlineData)
        ? { role: m.role, parts: [{ text: opts.audioReplacement }] }
        : m);
    }
    if (t.transferToExt || t.transferToPlayer || t.transferToVoiceFeed) return a;

    // שער מערכת יחיד לאישור מייל: מדלג על סיבוב LLM מיותר כשכל הפעולות הן פעולות שליחה/הורדה ואין תתי-משימות פתוחות
    const activeTask = t.agentState && t.agentState.activeTask;
    const hasRemainingSubtasks = !!(activeTask && Array.isArray(activeTask.subtasks) && activeTask.subtasks.length > 1 && activeTask.subtasks.some(x => !x.done));
    if (t.awaitingEmailConfirm && t.pendingEmail && !hasRemainingSubtasks && fcalls.every(c => EMAIL_TRIGGER_TOOLS.has(c.functionCall && c.functionCall.name))) {
      t.directReplyText = buildSystemEmailConfirmSpeech(t.pendingEmail);
      return a;
    }

    if (step === 0 && fcalls.length === 1 && !t.awaitingEmailConfirm && !t.isMultiToolComparison) {
      const singleName = fcalls[0].functionCall && fcalls[0].functionCall.name;
      const singleOut = resp[0] && resp[0].functionResponse && resp[0].functionResponse.response;
      const mayWantMore = /מזג\s*(?:ה?אוויר)|גשם|תחזית|טמפרטור|מייל|אימייל|דוא"?ל|שלח|שמור|תשמור|השווה|לעומת|יותר\s*(?:מהיר|קצר)|וגם/i.test(t.userText || '');
      if (!mayWantMore && singleName === 'google_maps_route' && t.awaitingRouteChoice && t.routeOverviewSpeech) {
        t.directReplyText = t.routeOverviewSpeech;
        return a;
      }
      if (!mayWantMore && singleName === 'bus_line_schedule' && singleOut && singleOut.status === 'ok' && singleOut.recommended_spoken_response) {
        t.directReplyText = singleOut.recommended_spoken_response + ' אם תרצה לבדוק גם מסלול הגעה או שעות אחרות, רק תגיד.';
        return a;
      }
      if (!mayWantMore && singleName === 'train_schedule' && singleOut && singleOut.status === 'ok' && singleOut.recommended_spoken_response) {
        t.directReplyText = singleOut.recommended_spoken_response + ' אם תרצה לבדוק שעה אחרת או מסלול כולל אוטובוס, רק תגיד.';
        return a;
      }
    }
    const antiDrift = buildStepAntiDriftReminder(t, step + 1, MAX_AGENT_STEPS);
    contents = [...contents, cand.content, { role: 'user', parts: antiDrift ? [...resp, { text: antiDrift }] : resp }];
  }
  if (job) job.currentAction = 'מסכם את התשובה';
  return textGen({ systemInstruction: { parts: [{ text: buildSystemPrompt(t, t.groups) }] }, contents }, effDeadline(), 'low', preferred);
}

// ============================================================================
// מנוע הקול: Google Cloud TTS (he-IL-Wavenet-D עברית מדויקת, מהיר וזול) -> Standard -> Gemini TTS
// ============================================================================
function wav(pcm, rate) {
  const h = Buffer.alloc(44);
  h.write('RIFF'); h.writeUInt32LE(36 + pcm.length, 4); h.write('WAVEfmt ', 8);
  h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22);
  h.writeUInt32LE(rate, 24); h.writeUInt32LE(rate * 2, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34);
  h.write('data', 36); h.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([h, pcm]);
}

const CLOUD_TTS_KEY = String(process.env.CLOUD_TTS_API_KEY || MAPS_KEY || '').trim();
const TTS_ENGINE = String(process.env.TTS_ENGINE || (CLOUD_TTS_KEY ? 'cloud' : 'gemini')).toLowerCase();
const CLOUD_VOICES = {
  // Wavenet-D (גבר) / Wavenet-A (אישה): עברית מדויקת ביותר בגוגל, מהיר פי 2 (~480ms), זול פי 2 (1M תווים חינם/חודש), ללא עיוות pitch!
  premium: { male: 'he-IL-Wavenet-D', female: 'he-IL-Wavenet-A' },
  standard: { male: 'he-IL-Standard-D', female: 'he-IL-Standard-A' }
};
// אחרי מספר תווים זה בחודש עוברים לקול Standard החסכוני יותר
const CLOUD_PREMIUM_CHARS = intEnv('CLOUD_TTS_PREMIUM_CHARS', 900000, 0, 100000000);
const ttsMonth = { month: '', chars: 0 };
let cloudDownUntil = 0;
let cloudLastError = '';
let geminiTtsLastError = '';

function cloudCharsThisMonth() {
  const p = nowIsraelInfo().parts;
  const month = `${p.year}-${p.month}`;
  if (ttsMonth.month !== month) { ttsMonth.month = month; ttsMonth.chars = 0; }
  return ttsMonth.chars;
}

function cloudVoiceName(voice) {
  // ברירת מחדל: קול גברי נקי ומדויק בעברית של נחום (he-IL-Wavenet-D), אלא אם המתקשר ביקש במפורש קול נשי (he-IL-Wavenet-A)
  const gender = voice === VOICE_BY.female ? 'female' : 'male';
  const chosen = gender === 'male' ? process.env.CLOUD_TTS_VOICE_MALE : process.env.CLOUD_TTS_VOICE;
  if (chosen) return chosen;
  return CLOUD_VOICES[cloudCharsThisMonth() < CLOUD_PREMIUM_CHARS ? 'premium' : 'standard'][gender];
}

// מזהה הקול נכנס לשם הקובץ — שינוי גרסת הקול (_nahum10_wavenet_d_fast) מחליף אוטומטית את כל ההקלטות ל-Wavenet-D הנקי והמהיר
const ttsVoiceKey = voice => (TTS_ENGINE === 'cloud' ? cloudVoiceName(voice) : voice) + '_nahum10_wavenet_d_fast';

const DEFAULT_SPEAKING_RATE = Number(process.env.CLOUD_TTS_RATE || 1.12) || 1.12;
const SPEAKING_RATE = { slow: 0.92, normal: DEFAULT_SPEAKING_RATE, fast: 1.28 };

function normalizeForTts(str) {
  return String(str || '')
    // עברית נקייה בכתיב מלא (ללא סימני ניקוד מיותרים)
    .replace(/[\u0591-\u05C7]/g, '')
    .replace(/\b103FM\b/gi, '103 אף אם')
    .replace(/\bFM\b/gi, 'אף אם')
    .replace(/\bN12\b/gi, 'אן 12')
    .replace(/\bBase64\b/gi, 'בייס 64')
    .replace(/\bMP4\b/gi, 'אמ פי 4')
    .replace(/\bMP3\b/gi, 'אמ פי 3')
    .replace(/\bPDF\b/gi, 'פי די אף')
    .replace(/\bHTML\b/gi, 'אייץ טי אם אל')
    .replace(/\bZIP\b/gi, 'זיפ')
    .replace(/\bURL\b/gi, 'קישור')
    .replace(/\bAPI\b/gi, 'איי פי איי')
    .replace(/\bSIRI\b/gi, 'סירי')
    .replace(/\bAI\b/g, 'איי איי')
    .replace(/\bReels?\b/gi, 'רילס')
    .replace(/\bTikTok\b/gi, 'טיקטוק')
    .replace(/\bTwitter\b/gi, 'טוויטר')
    .replace(/\bInstagram\b/gi, 'אינסטגרם')
    .replace(/\bTelegram\b/gi, 'טלגרם')
    .replace(/\bFacebook\b/gi, 'פייסבוק')
    .replace(/\bYouTube\b/gi, 'יוטיוב')
    .replace(/בע["״]מ/g, 'בעמ')
    .replace(/דו["״]ח/g, 'דוח')
    .replace(/נתב["״]ג/g, 'נתבג')
    .replace(/גל["״]צ/g, 'גלי צהל')
    .replace(/גלגלצ/g, 'גלגלץ')
    .replace(/\.{2,}/g, '.');
}

async function synthCloudPart(part, voiceName, pace, deadline) {
  const rate = SPEAKING_RATE[pace] || DEFAULT_SPEAKING_RATE;
  // ללא שינוי pitch (מונע צליל רובוטי לחלוטין ושומר על קול טבעי וחד ב-8kHz!)
  const audioConfig = {
    audioEncoding: 'LINEAR16',
    sampleRateHertz: 8000,
    speakingRate: rate
  };
  const r = await http('https://texttospeech.googleapis.com/v1/text:synthesize', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Goog-Api-Key': CLOUD_TTS_KEY },
    body: JSON.stringify({
      input: { text: part },
      voice: { languageCode: 'he-IL', name: voiceName },
      audioConfig
    })
  }, 15000, deadline);
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.audioContent) {
    const e = new Error('Cloud TTS ' + r.status + ' ' + ((j.error && j.error.message) || '').slice(0, 200));
    e.status = r.status;
    throw e;
  }
  const buf = Buffer.from(j.audioContent, 'base64');
  return buf.subarray(0, 4).toString() === 'RIFF' ? pcmOf(buf).pcm : buf;
}

async function cloudTts(text, deadline, o = {}) {
  const targetVoice = o.voice || VOICE;
  const gender = targetVoice === VOICE_BY.female ? 'female' : 'male';
  let name = cloudVoiceName(targetVoice);
  const pcms = [];
  const normText = normalizeForTts(text);
  // מגבלת השירות: 5,000 בתים לבקשה (אות עברית = 2 בתים)
  for (const part of splitTextForChunks(normText, 2200, 2200)) {
    let pcm;
    try {
      pcm = await synthCloudPart(part, name, o.pace, deadline);
    } catch (e) {
      // גיבוי שקוף לקול Standard אם קול Premium לא זמין רגעית
      if (/Chirp3-HD|Wavenet/i.test(name)) {
        const fbName = CLOUD_VOICES.standard[gender];
        console.warn(`Cloud TTS ${name} failed (${e.message}), falling back to ${fbName}`);
        name = fbName;
        pcm = await synthCloudPart(part, fbName, o.pace, deadline);
      } else {
        throw e;
      }
    }
    cloudCharsThisMonth();
    ttsMonth.chars += part.length;
    registryDirty = true;
    pcms.push(pcm);
  }
  return wav(Buffer.concat(pcms), 8000);
}

const isNewTts = m => /^gemini-(3\.[8-9]|[4-9])/.test(m);
const voicesFor = (model, name) => isNewTts(model)
  ? [{ voice: name }, { prebuiltVoiceConfig: { voiceName: name } }]
  : [{ prebuiltVoiceConfig: { voiceName: name } }, { voice: name }];

const vIdx = {};
const ttsDown = {};
const PACE_STYLE = { slow: 'speak slowly and clearly', fast: 'speak briskly and clearly' };

const SHORT_RE = /^\s*(?:ת?קצר(?:י)? את התשוב(?:ה|ות)|תענ[יה](?: יותר)? קצר|תענ[יה] בקצרה|בקצרה|בקיצור)\s*/;
const LONG_RE = /^\s*(?:תפרט(?:י)?|תרחיב(?:י)?|תאריכ(?:י)? את התשוב(?:ה|ות)|תענ[יה](?: יותר)? בהרחבה)\s*/;

function parseCtl(text) {
  const ctl = {};
  let q = '';
  const choices = [];
  const seenChoiceKeys = new Set();
  const noQ = String(text || '').replace(/\[\[\s*Q\s*:([^\]]*)\]\]/gi, (_, v) => { if (!q) q = v.replace(/\s+/g, ' ').trim(); return ' '; });
  const noChoices = noQ.replace(/\[\[\s*CHOICES\s*:([^\]]*)\]\]/gi, (_, raw) => {
    for (const seg of String(raw || '').split(/[|;]/)) {
      const m = /^\s*([1-8])\s*[=:\-]\s*(.+?)\s*$/.exec(seg);
      if (!m) continue;
      const key = m[1];
      const label = m[2].replace(/[*#_`~\[\]]/g, '').replace(/\s+/g, ' ').trim().slice(0, 90);
      if (label && !seenChoiceKeys.has(key)) {
        seenChoiceKeys.add(key);
        choices.push({ key, label });
      }
    }
    return ' ';
  });
  const clean = noChoices.replace(/\[\[\s*(VOICE|PACE|LEN)\s*:\s*([a-z]+)\s*\]\]/gi, (_, k, v) => { ctl[k.toLowerCase()] = v.toLowerCase(); return ' '; });
  const spoken = clean
    .replace(/\[([^\]]+)\]\((https?:\/\/[^)]+)\)/g, '$1')
    .replace(/https?:\/\/\S+/g, ' ')
    .replace(/\|+/g, ', ')
    .replace(/[•▪►»*_`~#]/g, ' ')
    .replace(/\.{2,}/g, '.')
    .replace(/\s+,/g, ',')
    .replace(/\s+/g, ' ')
    .trim();
  return { text: spoken, ctl, q: q.slice(0, 600), choices: choices.slice(0, 8) };
}

function splitTextForChunks(text, firstMax = 280, nextMax = 750) {
  const out = [];
  let cur = '';
  for (let sn of String(text || '').split(/(?<=[.!?:;])\s+/)) {
    for (;;) {
      const limit = out.length === 0 ? firstMax : nextMax;
      if (sn.length <= limit) break;
      let k = sn.lastIndexOf(' ', limit);
      if (k < 100) k = limit;
      if (cur) { out.push(cur); cur = ''; }
      out.push(sn.slice(0, k).trim());
      sn = sn.slice(k).trim();
    }
    if (!sn) continue;
    const limit = out.length === 0 ? firstMax : nextMax;
    if (cur && cur.length + sn.length + 1 > limit) { out.push(cur); cur = sn; }
    else cur = cur ? cur + ' ' + sn : sn;
  }
  if (cur) out.push(cur);
  return out.filter(Boolean);
}

function pcmOf(buf) {
  let p = 12, rate = 24000;
  while (p + 8 <= buf.length) {
    const id = buf.toString('ascii', p, p + 4), sz = buf.readUInt32LE(p + 4);
    if (id === 'fmt ') rate = buf.readUInt32LE(p + 12);
    if (id === 'data') return { rate, pcm: buf.subarray(p + 8, Math.min(buf.length, p + 8 + sz)) };
    p += 8 + sz + (sz & 1);
  }
  return { rate, pcm: buf.subarray(44) };
}

function to8k(x) {
  const f = x.rate / 8000;
  if (f === 1 || !Number.isInteger(f)) return x;
  const n = Math.floor(x.pcm.length / 2 / f), out = Buffer.alloc(n * 2);
  for (let i = 0; i < n; i++) {
    let sum = 0;
    for (let k = 0; k < f; k++) sum += x.pcm.readInt16LE((i * f + k) * 2);
    out.writeInt16LE(Math.round(sum / f), i * 2);
  }
  return { rate: 8000, pcm: out };
}

// גיבוי אחרון (שירות לא רשמי של Google Translate) כשכל מנועי הקול נכשלו
async function neuralHebrewEmergencyWav(text, deadline) {
  if (!FFMPEG) throw new Error('ffmpeg unavailable for neural fallback');
  const sentences = splitTextForChunks(String(text || '').slice(0, 2500), 175, 180);
  const mp3Buffers = [];
  for (const seg of sentences) {
    const u = 'https://translate.google.com/translate_tts?ie=UTF-8&tl=iw&client=tw-ob&q=' + encodeURIComponent(seg);
    const r = await http(u, { headers: { 'User-Agent': CRAWLER_UA } }, 9000, deadline);
    if (!r.ok) throw new Error('neural fallback http ' + r.status);
    mp3Buffers.push(Buffer.from(await r.arrayBuffer()));
  }
  const tmp = path.join(os.tmpdir(), 'nfb_' + crypto.randomBytes(4).toString('hex'));
  try {
    fs.writeFileSync(tmp + '.mp3', Buffer.concat(mp3Buffers));
    await execFileP(FFMPEG, ['-y', '-v', 'error', '-i', tmp + '.mp3', '-ar', '8000', '-ac', '1', '-c:a', 'pcm_s16le', '-f', 'wav', tmp + '.wav'], { timeout: 10000 });
    return fs.readFileSync(tmp + '.wav');
  } finally {
    for (const x of ['.mp3', '.wav']) fs.rm(tmp + x, { force: true }, () => {});
  }
}

async function geminiTts(text, deadline, o) {
  let last = new Error('no audio from tts');
  if (!TTS_KEYS.length) throw last;
  for (const model of TTS_LIST) {
    if ((ttsDown[model] || 0) > Date.now()) continue;
    const V = voicesFor(model, o.voice || VOICE);
    let style = PACE_STYLE[o.pace] || '';

    for (let i = 0; i < 3; i++) {
      try {
        const part0 = { text: text.slice(0, 3000) };
        if (style) part0.speech_metadata = { style };
        const t = await gem(model, {
          contents: [{ role: 'user', parts: [part0] }],
          generationConfig: { responseModalities: ['AUDIO'], speechConfig: { voiceConfig: V[vIdx[model] || 0] } }
        }, deadline, 'tts', { ms: 38000, retries: 0 });
        const parts = (((t.candidates || [])[0] || {}).content || {}).parts || [];
        const part = parts.find(p => p.inlineData && p.inlineData.data);
        if (part) {
          let pcm = Buffer.from(part.inlineData.data, 'base64');
          if (pcm.subarray(0, 4).toString() !== 'RIFF') {
            const m = /rate=(\d+)/.exec(part.inlineData.mimeType || '');
            pcm = wav(pcm, m ? Number(m[1]) : 24000);
          }
          return pcm;
        }
      } catch (e) {
        last = e;
        if (isBudget(e)) throw e;
        if (e.status === 400 && style && /metadata|style/i.test(e.message)) { style = ''; continue; }
        if (e.status === 400 && /voice|speech/i.test(e.message) && (vIdx[model] || 0) < V.length - 1) {
          vIdx[model] = (vIdx[model] || 0) + 1;
          continue;
        }
        if (e.status === 429 && i === 0) { await sleep(1500); continue; }
        break;
      }
    }
    if (last.status === 404) ttsDown[model] = Date.now() + 3600000;
    else if (last.status === 429) ttsDown[model] = Date.now() + 12000;
  }
  throw last;
}

// מטמון RAM מוגבל ומוגן-זיכרון למשפטים קצרים חוזרים (עד 80 ערכים, עד 48KB לקובץ -> מקסימום ~3.5MB)
const ttsMemCache = new Map();
const TTS_MEM_CACHE_MAX = 80;
const TTS_MEM_CACHE_MAX_BYTES = 48 * 1024;

async function ttsOne(text, deadline, o) {
  o = o || {};
  const cleanKeyText = String(text || '').trim();
  const cacheKey = cleanKeyText.length <= 240
    ? `${ttsVoiceKey(o.voice || VOICE)}|${o.pace || 'normal'}|${cleanKeyText}`
    : '';
  if (cacheKey && ttsMemCache.has(cacheKey)) {
    const hit = ttsMemCache.get(cacheKey);
    // LRU touch
    ttsMemCache.delete(cacheKey);
    ttsMemCache.set(cacheKey, hit);
    return hit;
  }

  const cloudFirst = TTS_ENGINE === 'cloud';
  const engines = [];
  const cloud = async () => {
    if (!CLOUD_TTS_KEY || cloudDownUntil > Date.now()) return null;
    try { return await cloudTts(text, deadline, o); }
    catch (e) {
      if (isBudget(e)) throw e;
      cloudLastError = e.message;
      console.error(e.message);
      // 400/403 = הגדרה או הרשאה; לא מנסים שוב בכל משפט
      cloudDownUntil = Date.now() + ([400, 401, 403].includes(e.status) ? 600000 : 20000);
      return null;
    }
  };
  const gemini = async () => {
    try { return await geminiTts(text, deadline, o); }
    catch (e) { if (isBudget(e)) throw e; geminiTtsLastError = e.message; return null; }
  };
  engines.push(...(cloudFirst ? [cloud, gemini] : [gemini, cloud]));
  let result = null;
  for (const engine of engines) {
    const out = await engine();
    if (out) { result = out; break; }
  }
  if (!result) result = await neuralHebrewEmergencyWav(text, deadline);
  if (cacheKey && result && result.length <= TTS_MEM_CACHE_MAX_BYTES) {
    ttsMemCache.set(cacheKey, result);
    if (ttsMemCache.size > TTS_MEM_CACHE_MAX) {
      const oldestKey = ttsMemCache.keys().next().value;
      if (oldestKey !== undefined) ttsMemCache.delete(oldestKey);
    }
  }
  return result;
}

async function ttsMergedWav(text, deadline, o) {
  const parts = splitTextForChunks(String(text).slice(0, 8000), 650, 800);
  if (parts.length <= 1) return ttsOne(text, deadline, o);
  const bufs = await Promise.all(parts.map(x => ttsOne(x, deadline, o)));
  const gap = Buffer.alloc(2000);
  const pcms = [];
  bufs.forEach((b, i) => { if (i) pcms.push(gap); pcms.push(to8k(pcmOf(b)).pcm); });
  return wav(Buffer.concat(pcms), 8000);
}

// מקטע ראשון מהיר (180 תווים) + סינתזה והעלאה במקביל מלא ב-Cloud TTS לתגובה מיידית בטלפון
async function ttsUploadChain(s, text, deadline, o, basePrefix) {
  const parts = splitTextForChunks(String(text).slice(0, 9000), 180, 650);
  if (!parts.length) return null;
  const uploadedNames = [];
  const needStagger = TTS_ENGINE !== 'cloud';
  const chainRefs = await Promise.all(parts.map(async (chunk, idx) => {
    if (needStagger && idx > 0) await sleep(idx * 80);
    const pcm = await ttsOne(chunk, deadline, o);
    const fname = `${basePrefix}p${idx}`;
    await upload(fname, pcm, deadline, s.d, 26000);
    uploadedNames[idx] = fname;
    return 'f-' + s.d + '/' + fname;
  }));
  return { chain: chainRefs.join('.'), files: uploadedNames.filter(Boolean) };
}

// --- פעולות קבצים מול API ימות המשיח ---
const EXTP = '/' + EXT;
const yp = (name, d) => 'ivr2:' + (d === undefined ? EXTP : d) + '/' + name + (/\.[a-z0-9]+$/i.test(name) ? '' : '.wav');

async function download(name, deadline, d, returnedPath, apiExt) {
  const candidates = [];
  if (returnedPath && /[a-z0-9_\/.-]+\.wav$/i.test(returnedPath)) {
    const clean = returnedPath.replace(/^ivr2:/i, '');
    candidates.push('ivr2:' + (clean.startsWith('/') ? '' : '/') + clean);
  }
  candidates.push(yp(name, d));
  if (apiExt !== undefined && apiExt !== d) candidates.push(yp(name, apiExt));
  if (d !== '') candidates.push(yp(name, ''));
  const uniquePaths = [...new Set(candidates)];

  let last = '';
  for (let i = 0; i < 6; i++) {
    await sleep(i === 0 ? 400 : 650);
    const targetPath = uniquePaths[i % uniquePaths.length];
    try {
      const r = await http(YM + 'DownloadFile?token=' + encodeURIComponent(TOKEN) + '&path=' + encodeURIComponent(targetPath), { headers: { 'User-Agent': CRAWLER_UA } }, 9000, deadline);
      const b = Buffer.from(await r.arrayBuffer());
      if (r.ok && b.length > 100 && b.subarray(0, 4).toString() === 'RIFF') return b;
      last = r.status + ' ' + b.subarray(0, 80).toString('utf8').replace(/\s+/g, ' ');
    } catch (e) {
      if (isBudget(e)) throw e;
      last = e.message;
    }
  }
  throw new Error('download failed [' + uniquePaths.join(' | ') + '] -> ' + last);
}

async function upload(name, buf, deadline, d, ms) {
  const target = yp(name, d);
  const attempts = [{ q: true, field: 'file' }, { q: true, field: 'upload' }, { q: false, field: 'upload' }, { q: false, field: 'file' }];
  let last = '';
  for (const a of attempts) {
    try {
      const f = new FormData();
      let url = YM + 'UploadFile';
      if (a.q) url += '?token=' + encodeURIComponent(TOKEN) + '&path=' + encodeURIComponent(target) + '&convertAudio=1';
      else { f.append('token', TOKEN); f.append('path', target); f.append('convertAudio', '1'); }
      f.append(a.field, new Blob([buf], { type: 'audio/wav' }), name + '.wav');
      const r = await http(url, { method: 'POST', headers: { 'User-Agent': CRAWLER_UA }, body: f }, ms || 18000, deadline);
      const j = await r.json().catch(() => ({}));
      if (r.ok && j.responseStatus === 'OK') return;
      last = JSON.stringify(j).slice(0, 200);
    } catch (e) {
      if (isBudget(e)) throw e;
      last = e.message;
      if (ms && e.name === 'TimeoutError') break;
    }
  }
  throw new Error('upload failed (' + target + ') ' + last);
}

function del(name, d) {
  if (!name || !TOKEN) return;
  fetch(YM + 'FileAction?token=' + encodeURIComponent(TOKEN) + '&action=delete&what=' + encodeURIComponent(yp(name, d)), {
    headers: { 'User-Agent': CRAWLER_UA },
    signal: AbortSignal.timeout(8000)
  }).catch(() => {});
}

function cleanupReplyFiles(s) {
  if (!s) return;
  if (Array.isArray(s.rFiles)) {
    for (const f of s.rFiles) del(f, s.d);
    s.rFiles = [];
  }
  if (s.routeAudioCache) {
    for (const entry of Object.values(s.routeAudioCache)) {
      if (entry && Array.isArray(entry.files)) for (const f of entry.files) del(f, s.d);
    }
    s.routeAudioCache = {};
  }
}

function deleteYemotPath(what) {
  if (!what || !TOKEN) return;
  fetch(YM + 'FileAction?token=' + encodeURIComponent(TOKEN) + '&action=delete&what=' + encodeURIComponent('ivr2:' + what), {
    headers: { 'User-Agent': CRAWLER_UA },
    signal: AbortSignal.timeout(8000)
  }).catch(() => {});
}

// ============================================================================
// קבצי קול קבועים (נשמרים בימות לתמיד) וזמניים (נמחקים לפי תור)
// ============================================================================
const REGISTRY_PATH = HISTORY_EXT ? `ivr2:/${HISTORY_EXT}/audio_registry_v4.ini` : '';
const COOKIES_VAULT_PATH = HISTORY_EXT ? `ivr2:/${HISTORY_EXT}/yt_cookies_vault.json` : '';
const sysReady = {};     // key: "/5/sp1234567890" -> true
const sysRegistry = {};  // key -> { name, dir, text, voice, semanticId }
const sysInFlight = {};
const dynamicClips = new Map(); // key -> { name, dir }
const MAX_DYNAMIC_CLIPS = 80;
let registryDirty = false;
let fallbackErrClipRef = '';

let savedCookiesB64 = String(process.env.YTDLP_COOKIES_B64 || '').trim();
let savedCookiesMeta = {
  configured: Boolean(savedCookiesB64),
  lines: 0,
  hasAuth: false,
  updatedAt: 0,
  source: savedCookiesB64 ? 'env' : ''
};
let cookiesLoadedFromVault = false;
let lastCookieSyncAt = 0;
let vaultSyncedOnBoot = false;

function getCookiesVaultMeta() {
  return { ...savedCookiesMeta, configured: Boolean(savedCookiesB64) };
}

async function ensureSavedCookiesLoaded() {
  if (cookiesLoadedFromVault) return savedCookiesB64;
  cookiesLoadedFromVault = true;
  if (COOKIES_VAULT_PATH && TOKEN) {
    try {
      const r = await readYemotText(COOKIES_VAULT_PATH);
      if (r.status === 'ok' && r.contents) {
        const j = JSON.parse(r.contents);
        if (j && typeof j.cookiesB64 === 'string' && j.cookiesB64.trim()) {
          savedCookiesB64 = j.cookiesB64.trim();
          savedCookiesMeta = {
            configured: true,
            lines: Number(j.lines) || 0,
            hasAuth: Boolean(j.hasAuth),
            updatedAt: Number(j.updatedAt) || 0,
            source: 'yemot_vault'
          };
          return savedCookiesB64;
        }
      }
    } catch (e) {}
  }
  return savedCookiesB64;
}

async function saveCookiesToVault(cookiesB64, lines = 0, hasAuth = false) {
  savedCookiesB64 = String(cookiesB64 || '').trim();
  savedCookiesMeta = {
    configured: Boolean(savedCookiesB64),
    lines: Number(lines) || 0,
    hasAuth: Boolean(hasAuth),
    updatedAt: Date.now(),
    source: 'yemot_vault'
  };
  cookiesLoadedFromVault = true;
  if (!COOKIES_VAULT_PATH || !TOKEN || !savedCookiesB64) return false;
  try {
    return await writeYemotText(
      COOKIES_VAULT_PATH,
      JSON.stringify({
        updatedAt: savedCookiesMeta.updatedAt,
        lines: savedCookiesMeta.lines,
        hasAuth: savedCookiesMeta.hasAuth,
        cookiesB64: savedCookiesB64
      }),
      12000
    );
  } catch (e) {
    return false;
  }
}

async function syncSavedCookiesToDownloader(force = false) {
  const base = String(process.env.FON_DOWNLOADER_URL || '').trim().replace(/\/+$/, '');
  if (!base) return { ok: false, error: 'FON_DOWNLOADER_URL לא מוגדר' };
  const b64 = await ensureSavedCookiesLoaded();
  if (!b64) return { ok: false, skipped: true, error: 'אין עוגיות שמורות בכספת הקו' };
  if (!force && (vaultSyncedOnBoot || savedCookiesMeta.source !== 'yemot_vault') && Date.now() - lastCookieSyncAt < 4 * 60 * 1000) {
    try {
      const h = await checkFonDownloaderHealth(8000);
      if (h && h.cookies_configured && (h.cookies_valid || savedCookiesMeta.source !== 'yemot_vault')) {
        return { ok: true, alreadySynced: true, health: h };
      }
    } catch (e) {}
  }
  try {
    const r = await safeFetch(`${base}/admin/cookies`, {
      method: 'POST',
      timeoutMs: 25000,
      headers: downloaderHeaders(true),
      body: JSON.stringify({ cookies_b64: b64 })
    });
    const j = JSON.parse(await readTextLimited(r, 64 * 1024));
    if (r.ok && j && j.ok) {
      lastCookieSyncAt = Date.now();
      vaultSyncedOnBoot = true;
    }
    return j;
  } catch (e) {
    return { ok: false, error: e.message };
  }
}

const ytDaily = { day: '', count: 0, ids: [] };

function getYtDailyState() {
  const p = nowIsraelInfo().parts;
  const day = `${p.year}-${p.month}-${p.day}`;
  if (ytDaily.day !== day) {
    ytDaily.day = day;
    ytDaily.count = 0;
    ytDaily.ids = [];
  }
  return ytDaily;
}

function extractYtVid(urlOrId) {
  const raw = String(urlOrId || '').trim();
  if (!raw) return '';
  if (/^[a-zA-Z0-9_-]{11}$/.test(raw)) return raw;
  const m = /(?:youtu\.be\/|youtube\.com\/(?:watch\?(?:.*&)?v=|shorts\/|embed\/|live\/))([a-zA-Z0-9_-]{11})/i.exec(raw);
  return m ? m[1] : '';
}

function canUseYoutubeDownload(urlOrId = '') {
  const st = getYtDailyState();
  const vid = extractYtVid(urlOrId);
  if (vid && st.ids.includes(vid)) {
    return { allowed: true, deduplicated: true, used: st.count, limit: DAILY_DOWNLOAD_LIMIT, remaining: Math.max(0, DAILY_DOWNLOAD_LIMIT - st.count), day: st.day };
  }
  return { allowed: st.count < DAILY_DOWNLOAD_LIMIT, deduplicated: false, used: st.count, limit: DAILY_DOWNLOAD_LIMIT, remaining: Math.max(0, DAILY_DOWNLOAD_LIMIT - st.count), day: st.day };
}

function markYoutubeDownloadUsed(urlOrId = '') {
  const st = getYtDailyState();
  const vid = extractYtVid(urlOrId);
  if (vid) {
    if (!st.ids.includes(vid)) {
      st.count++;
      st.ids.push(vid);
      if (st.ids.length > 200) st.ids.splice(0, st.ids.length - 200);
      registryDirty = true;
      persistAudioRegistry().catch(() => {});
    }
  } else {
    st.count++;
    registryDirty = true;
    persistAudioRegistry().catch(() => {});
  }
  return st;
}

function clipHashName(voice, cleanText, prefix = 'sp') {
  return prefix + crypto.createHash('sha1').update(voice + '|' + cleanText).digest('hex').slice(0, 10);
}

async function listYemotWavSet(dirPath) {
  if (!TOKEN) return new Set();
  try {
    const j = await ymGet('GetIVR2Dir', { path: 'ivr2:' + dirPath });
    const files = (j.files || []).map(f => String(f.name || '')).filter(n => n.endsWith('.wav') && !n.startsWith('~'));
    return new Set(files.map(n => n.replace(/\.wav$/i, '')));
  } catch (e) {
    return new Set();
  }
}

async function persistAudioRegistry() {
  if (!REGISTRY_PATH || !TOKEN || !registryDirty) return;
  registryDirty = false;
  try {
    await writeYemotText(REGISTRY_PATH, JSON.stringify({ version: VERSION, entries: sysRegistry, ttsMonth, ytDaily: getYtDailyState() }));
  } catch (e) {}
}

// קטע ליבה שכבר קיים בימות — משמש כשהפקת קול נכשלה, כדי שהשיחה לא תיקטע
function readyCoreClip(texts = [MENU, KB_MORE, ERR, WAIT_PHRASES[0]]) {
  for (const text of texts) {
    const dir = '/' + CHAT_EXT;
    const name = clipHashName(ttsVoiceKey(VOICE), text);
    if (sysReady[dir + '/' + name]) return 'f-' + dir + '/' + name;
  }
  return fallbackErrClipRef;
}

async function sysClip(s, text, timeoutMs, semanticId = '') {
  const cleanText = String(text || '').replace(/\s+/g, ' ').trim();
  if (!cleanText) return readyCoreClip();
  const dir = (s && s.d) || ('/' + CHAT_EXT);
  const voice = (s && s.vc && VOICE_BY[s.vc]) || VOICE;
  const vKey = ttsVoiceKey(voice);
  const fixed = !!semanticId || FIXED_PROMPTS.has(cleanText);
  const name = clipHashName(vKey, cleanText, fixed ? 'sp' : 'dy');
  const key = dir + '/' + name;

  if (sysReady[key]) return 'f-' + key;

  if (!sysInFlight[key]) {
    sysInFlight[key] = (async () => {
      const waitMs = timeoutMs || 18000;
      const dl = Date.now() + waitMs;
      const pcm = await ttsMergedWav(cleanText, dl, { voice });
      await upload(name, pcm, dl, dir, waitMs);
      sysReady[key] = true;
      if (fixed) {
        sysRegistry[key] = { name, dir, text: cleanText, voice: vKey, semanticId: semanticId || 'fixed', updatedAt: Date.now() };
        registryDirty = true;
        if (semanticId === 'sys_err') fallbackErrClipRef = 'f-' + key;
        persistAudioRegistry().catch(() => {});
      } else {
        dynamicClips.set(key, { name, dir });
        while (dynamicClips.size > MAX_DYNAMIC_CLIPS) {
          const [oldKey, old] = dynamicClips.entries().next().value;
          dynamicClips.delete(oldKey);
          delete sysReady[oldKey];
          del(old.name, old.dir);
        }
      }
    })().catch(e => {
      console.error('sysClip synthesis error:', e.message);
    }).finally(() => {
      delete sysInFlight[key];
    });
  }

  await sysInFlight[key];
  if (sysReady[key]) return 'f-' + key;
  return readyCoreClip() || ('f-' + key);
}

// לבקשות המתנה: לא מעכבים את התשובה לימות בגלל הפקת קול
async function quickClip(s, text, maxMs = 2500) {
  const wanted = sysClip(s, text, 16000);
  const first = await Promise.race([wanted, sleep(maxMs).then(() => null)]);
  return first || readyCoreClip([...WAIT_PHRASES, 'קיבלתי, רגע אחד']) || wanted;
}

// ============================================================================
// הגדרת שלוחות ותפריטים
// ============================================================================
let CFG = [];
try { CFG = JSON.parse(process.env.EXTENSIONS || '[]'); } catch (e) { CFG = []; }
if (!Array.isArray(CFG) || !CFG.length) CFG = [{ p: EXT, x: '', g: process.env.GREETING || '' }];

const DEFAULT_GREET = 'שלום, כאן נחום.';
const EXTS = {};
for (const c of CFG) {
  const p = String(c.p || '').replace(/^\/+|\/+$/g, '');
  if (!/^[0-9]+(\/[0-9]+)*$/.test(p)) continue;
  EXTS[p.replace(/\//g, '_')] = {
    p, d: '/' + p,
    sys: String(c.x || '').replace(/\s+/g, ' ').trim().slice(0, 1000),
    g: String(c.g || '').trim().slice(0, 300) || DEFAULT_GREET
  };
}
const EXT_FIRST = EXTS[Object.keys(EXTS)[0]] || { p: EXT, d: '/' + EXT, sys: '', g: DEFAULT_GREET };
const AGAIN = 'לא שמעתי טוב, דבר שוב';
const ERR = 'תקלה קטנה, ננסה עוד פעם';
const WAIT_PHRASES = [
  'עוד רגע',
  'כבר איתך',
  'רק שנייה',
  'כמעט מוכן',
  'מיד חוזר',
  'עוד שנייה'
];
function nextWaitPhrase(job) {
  if (!job) return WAIT_PHRASES[0];
  job.waitIdx = ((job.waitIdx || 0) + 1) % WAIT_PHRASES.length;
  return WAIT_PHRASES[job.waitIdx];
}
const isRootMenuKey = d => {
  const s = String(d || '').trim();
  return s === '*' || s === '*#';
};

// מוזיקת מעליות רגועה ושקטה (אקורדים חמים ונעימים ב-8kHz WAV — ללא תלות במוזיקת ברירת המחדל של ימות)
const ELEVATOR_MUSIC_NAME = 'sp_elev_v1';
let elevatorMusicCacheBuf = null;
const elevatorMusicInFlight = {};

function generateElevatorMusicWav() {
  if (elevatorMusicCacheBuf) return elevatorMusicCacheBuf;
  const rate = 8000;
  const chordDur = 1.6;
  // Cmaj7 -> Am7 -> Fmaj7 -> G6 (gentle, warm, lounge/elevator progression)
  const chords = [
    [261.63, 329.63, 392.00, 493.88],
    [220.00, 261.63, 329.63, 392.00],
    [174.61, 220.00, 261.63, 329.63],
    [196.00, 246.94, 293.66, 392.00]
  ];
  const totalSamples = Math.round(rate * chordDur * chords.length);
  const pcm = Buffer.alloc(totalSamples * 2);
  let prev = 0;
  for (let i = 0; i < totalSamples; i++) {
    const t = i / rate;
    const cIdx = Math.min(chords.length - 1, Math.floor(t / chordDur));
    const localT = t - cIdx * chordDur;
    const freqs = chords[cIdx];
    // Soft electric-piano style envelope per chord (smooth attack + warm sustain + gentle release)
    const attack = Math.min(1, localT / 0.14);
    const release = Math.min(1, Math.max(0, (chordDur - localT) / 0.28));
    const decay = 0.65 + 0.35 * Math.exp(-localT * 1.4);
    const env = attack * release * decay;
    let sig = 0;
    for (let j = 0; j < freqs.length; j++) {
      const f = freqs[j];
      const w = j === 0 ? 0.38 : (j === 1 ? 0.26 : (j === 2 ? 0.20 : 0.16));
      sig += w * (Math.sin(2 * Math.PI * f * t) + 0.12 * Math.sin(2 * Math.PI * (f * 2) * t) * Math.exp(-localT * 3.5));
    }
    // Gentle single-pole low-pass filter for warm mellow telephone tone
    const filtered = prev + 0.32 * (sig - prev);
    prev = filtered;
    // Soft global fade-in/out so loop seams never click
    const edgeIn = Math.min(1, t / 0.18);
    const edgeOut = Math.min(1, Math.max(0, (chords.length * chordDur - t) / 0.25));
    const sample = Math.max(-32767, Math.min(32767, Math.round(filtered * env * edgeIn * edgeOut * 6200)));
    pcm.writeInt16LE(sample, i * 2);
  }
  elevatorMusicCacheBuf = wav(pcm, rate);
  return elevatorMusicCacheBuf;
}

async function ensureElevatorMusicClip(dir = '/' + CHAT_EXT) {
  const targetDir = dir || ('/' + CHAT_EXT);
  const key = targetDir + '/' + ELEVATOR_MUSIC_NAME;
  if (sysReady[key]) return 'f-' + key;
  if (!TOKEN) return '';
  if (!elevatorMusicInFlight[key]) {
    elevatorMusicInFlight[key] = (async () => {
      const buf = generateElevatorMusicWav();
      await upload(ELEVATOR_MUSIC_NAME, buf, Date.now() + 20000, targetDir, 18000);
      sysReady[key] = true;
    })().catch(e => {
      console.error('elevator music upload error:', e.message);
    }).finally(() => {
      delete elevatorMusicInFlight[key];
    });
  }
  await Promise.race([elevatorMusicInFlight[key], sleep(2500)]);
  return sysReady[key] ? 'f-' + key : '';
}

const MENU_OPEN = 'להקלטת בקשה הקש 1, להקלדה 2, לחדשות 5, לתחזית מזג האוויר 6, לקיצורים ותדריך בוקר 8, להיסטוריה 9, לנגן ההשמעות השמורות 0, ולתפריט הראשי של הקו הקש כוכבית סולמית';
const joinGreeting = g => `${String(g || DEFAULT_GREET).replace(/\.+$/, '').trim()}. ${MENU_OPEN}`;
const MENU = 'להקלטה הקש 1, להקלדה 2, לחדשות 5, לתחזית 6, לקיצורים ושגרות 8, לנגן השמורות 0';
const KB_MORE = 'לבקשה נוספת, הקש 1 להקלטה או 2 להקלדה';
const KB_START = 'הקלד את הבקשה. מקש 1 מפריד בין אותיות באותו מקש, 11 ומעלה לסימנים, פעמיים כוכבית למספרים, ובסיום הקש סולמית';
const BACK_FROM_PLAYER = 'חזרת מההשמעה. להמשך ההאזנה הקש 3, להקלטה 1, להקלדה 2';
const BG_OFFER = 'המשימה ארוכה ועדיין בעיבוד. להמשך המתנה אל תקיש כלום, או הקש 2 להעברה לרקע עם צנתוק בסיום והמשך שיחה';
const BG_MOVED = 'העברתי את הפעולה לביצוע ברקע ואשלח לך צנתוק בסיום. אפשר להמשיך לשוחח כרגיל';

const FIXED_PROMPTS = new Set([
  AGAIN, ERR, MENU, KB_MORE, KB_START, BACK_FROM_PLAYER, BG_OFFER,
  ...WAIT_PHRASES,
  `${KB_MORE}. ${MENU}`, `${ERR}. ${MENU}`, `${BACK_FROM_PLAYER}`,
  'דבר אחרי הצליל', 'רגע אחד', 'קיבלתי, רגע אחד', 'עוד רגע', 'הבקשה בוטלה', 'לא הוקלד כלום. ' + MENU,
  'מעביר אותך לשידור החי', 'מעביר אותך לנגן ההשמעות השמורות', 'חזרת אליי. ' + MENU, 'אין עדיין מקום אחרון שמור. ' + MENU, 'אין עדיין השמעה קודמת. ' + MENU,
  'שליחת המייל בוטלה. ' + MENU, `${AGAIN}. ${MENU}`, 'הבקשה בוטלה. ' + MENU,
  `${BG_MOVED}. ${MENU}`, 'לא הספקתי להשלים את הבקשה בזמן. ' + MENU,
  // הברכה נטענת מהדיסק בכל שיחה ולא מופקת מחדש
  ...[...Object.values(EXTS), EXT_FIRST].map(e => joinGreeting(e.g))
]);

const idOf = q => String(q.ApiCallId || 'x').replace(/[^a-zA-Z0-9]/g, '').slice(-24) || 'x';
const phoneOf = q => { const p = String(q.ApiPhone || '').replace(/\D/g, ''); return p.length >= 7 && p.length <= 15 ? p : ''; };
const normApiExt = q => {
  if (q.ApiExtension === undefined || q.ApiExtension === null) return null;
  const raw = String(q.ApiExtension).trim().replace(/^\/+|\/+$/g, '');
  return raw ? '/' + raw : '';
};

function newSession(d, sys, g, extra) {
  return Object.assign({
    d, sys, g, n: 0, hn: 0, mode: '', job: null,
    vc: '', pace: '', len: '', h: [], p: '', name: '', holdKey: '', replySeq: 0,
    rFiles: [], t: Date.now(), e: crypto.randomBytes(3).toString('hex'),
    routeAlternatives: [], routeObjects: [], routeAudioCache: {}, awaitingRouteChoice: false,
    workingMemory: {}, found: {}, artifacts: {}, stickyGroups: [], userText: '',
    sessionFiles: {}, sessionFileDir: '', sessionFileSeq: 0,
    pendingChoices: null, pendingRenderUpdate: null, awaitingRenderConfirm: false,
    callerMem: null, interruptedLast: false, convId: '', playerExplained: false,
    agentState: { turnSeq: 0, turnLedger: [], activeTask: null }, voiceFeed: null,
    confirmedEmails: new Set(), pendingEmail: null, awaitingEmailConfirm: false,
    inPlayer: null, pendingPlay: null, pendingBgNotice: '', pendingCompletedBg: null, resumeTitle: ''
  }, extra || {});
}

// ============================================================================
// בידוד בין משימות: כל בקשה כותבת לעותק משלה, ורק תשובה שנמסרה בפועל מתעדכנת בשיחה
// ============================================================================
const TURN_FIELDS = [
  'callerMem', 'routeObjects', 'routeAlternatives', 'routeOverviewSpeech', 'routeEmailBody', 'routeQueryMeta',
  'selectedRouteIdx', 'awaitingRouteChoice', 'routeAudioCache', 'pendingEmail', 'awaitingEmailConfirm',
  'workingMemory', 'pendingChoices', 'pendingRenderUpdate', 'awaitingRenderConfirm', 'agentState'
];

function createTurn(s, job) {
  const t = Object.create(s); // קריאה עוברת לשיחה, כתיבה נשארת במשימה
  const baseAg = (s && s.agentState) ? s.agentState : { turnSeq: 0, turnLedger: [], activeTask: null };
  return Object.assign(t, {
    session: s, job, toolLog: [], groups: new Set(),
    transferToExt: '', transferToPlayer: null, transferToVoiceFeed: null, extraPlayChain: '',
    pendingEmail: null, awaitingEmailConfirm: false, awaitingRouteChoice: false,
    pendingChoices: null, pendingRenderUpdate: null, awaitingRenderConfirm: false,
    routeCallCount: 0, isMultiToolComparison: false, multiRouteResults: [],
    agentState: {
      turnSeq: baseAg.turnSeq || 0,
      turnLedger: Array.isArray(baseAg.turnLedger) ? [...baseAg.turnLedger] : [],
      activeTask: null
    },
    routeAudioCache: {}, workingMemory: { ...((s && s.workingMemory) || {}) }, userText: (s && s.userText) || ''
  });
}

function commitTurn(s, t) {
  for (const f of TURN_FIELDS) if (Object.prototype.hasOwnProperty.call(t, f)) s[f] = t[f];
}

function pushHistory(s, q, a) {
  s.h.push({ role: 'user', parts: [{ text: q }] }, { role: 'model', parts: [{ text: a }] });
  if (s.h.length > 28) s.h = s.h.slice(-28);
}

// ---- בוני תשובות לימות המשיח ----
const askFor = async (s, preText) => {
  s.n++; s.mode = 'rec'; s.p = 'Q' + s.e + s.n; s.name = 'q' + s.e + 'n' + s.n;
  const ref = await sysClip(s, preText);
  return 'read=' + ref + '=' + s.p + ',no,record,' + s.d + ',' + s.name + ',no,,,' + REC_SILENCE + ',' + REC_MAX;
};
const EMPTY = 'None';
const TAP_EMPTY = ',No,no,no,,,,Ok,' + EMPTY;
const digitsOf = v => { const x = String(v == null ? '' : v).trim(); return x === EMPTY ? '' : x; };

function menuRead(s, chain) {
  s.n++; s.mode = 'menu'; s.p = 'K' + s.e + s.n;
  return 'read=' + chain + '=' + s.p + ',no,1,1,' + WAIT_SEC + TAP_EMPTY;
}
const tapAny = async (s, preText, menuText) => {
  const fullPrompt = [preText, menuText === null ? '' : (menuText || MENU)].filter(Boolean).join('. ');
  return menuRead(s, await sysClip(s, fullPrompt));
};
const ansFor = (s, pre) => { s.n++; s.mode = 'ans'; s.p = 'A' + s.e + s.n; return 'read=' + pre + '=' + s.p + ',no,1,1,1' + TAP_EMPTY; };
const routeChoiceFor = (s, pre) => { s.n++; s.mode = 'route_choice'; s.p = 'R' + s.e + s.n; return 'read=' + pre + '=' + s.p + ',no,1,1,10' + TAP_EMPTY; };
const emailConfirmFor = (s, pre) => { s.n++; s.mode = 'confirm_email'; s.p = 'E' + s.e + s.n; return 'read=' + pre + '=' + s.p + ',no,1,1,12' + TAP_EMPTY; };
const bgResumeChoiceFor = (s, pre) => { s.n++; s.mode = 'bg_resume_choice'; s.p = 'B' + s.e + s.n; return 'read=' + pre + '=' + s.p + ',no,1,1,10' + TAP_EMPTY; };
const newsHubFor = (s, pre) => { s.n++; s.mode = 'news_hub'; s.p = 'N' + s.e + s.n; return 'read=' + pre + '=' + s.p + ',no,1,1,10' + TAP_EMPTY; };
const shortcutsFor = (s, pre) => { s.n++; s.mode = 'shortcuts'; s.p = 'SC' + s.e + s.n; return 'read=' + pre + '=' + s.p + ',no,1,1,10' + TAP_EMPTY; };
const socialFollowsFor = (s, pre) => { s.n++; s.mode = 'social_follows'; s.p = 'SF' + s.e + s.n; return 'read=' + pre + '=' + s.p + ',no,1,1,10' + TAP_EMPTY; };
const smartChoiceFor = (s, pre) => { s.n++; s.mode = 'smart_choice'; s.p = 'CH' + s.e + s.n; return 'read=' + pre + '=' + s.p + ',no,1,1,12' + TAP_EMPTY; };
const renderConfirmFor = (s, pre) => { s.n++; s.mode = 'render_confirm'; s.p = 'RC' + s.e + s.n; return 'read=' + pre + '=' + s.p + ',no,1,1,12' + TAP_EMPTY; };
const voiceFeedFor = (s, pre) => { s.n++; s.mode = 'voice_feed'; s.p = 'VF' + s.e + s.n; return 'read=' + pre + '=' + s.p + ',no,1,1,12' + TAP_EMPTY; };
const BUILDERS = {
  ans: ansFor, route: routeChoiceFor, email_confirm: emailConfirmFor,
  bg_resume: bgResumeChoiceFor, news_hub: newsHubFor, shortcuts: shortcutsFor,
  social_follows: socialFollowsFor, smart_choice: smartChoiceFor, render_confirm: renderConfirmFor,
  voice_feed: voiceFeedFor
};

// מקלדת חכמה: ללא אותיות סופיות במקשים (המערכת הופכת אוטומטית בסוף מילה),
// מקש 1 בלחיצה אחת מפריד בין שתי אותיות באותו מקש, 11+ לסימנים (@ . - _ / ?),
// כוכבית אחת מחליפה עברית/אנגלית, פעמיים כוכבית (**) עוברת למספרים (וחזרה)
const KB_KEYS = { '3': 'אבג', '2': 'דהו', '6': 'זחט', '5': 'יכל', '4': 'מנ', '9': 'סעפ', '8': 'צק', '7': 'רשת' };
const KB_KEYS_EN = { '2': 'abc', '3': 'def', '4': 'ghi', '5': 'jkl', '6': 'mno', '7': 'pqrs', '8': 'tuv', '9': 'wxyz' };
const KB_FINAL = { 'כ': 'ך', 'מ': 'ם', 'נ': 'ן', 'פ': 'ף', 'צ': 'ץ' };
const kbFinal = t => t.replace(/(?<=[א-ת])[כמנפצ](?=[\s.,?!:;()"'\-]|$)/g, c => KB_FINAL[c]);

const kbAsk = async (s, preText) => {
  s.n++; s.mode = 'type'; s.p = 'K' + s.e + s.n;
  const ref = await sysClip(s, preText);
  return 'read=' + ref + '=' + s.p + ',no,*,1,' + KB_WAIT + TAP_EMPTY;
};

function kbKey(s, raw) {
  const d = String(raw || '').replace(/#/g, '').trim();
  let mode = 'he'; // 'he' | 'en' | 'num'
  let prevAlphaMode = 'he';
  for (const r of d.match(/([0-9*])\1*/g) || []) {
    const k = r[0], n = r.length;
    if (k === '*') {
      if (n === 2) {
        if (mode === 'num') mode = prevAlphaMode;
        else { prevAlphaMode = mode; mode = 'num'; }
      } else if (n >= 3) {
        mode = 'he';
        prevAlphaMode = 'he';
      } else {
        if (mode === 'num') mode = prevAlphaMode;
        else { mode = mode === 'en' ? 'he' : 'en'; prevAlphaMode = mode; }
      }
      continue;
    }
    if (mode === 'num') {
      s.buf += r;
      continue;
    }
    if (k === '0') {
      if (n >= 3) { mode = mode === 'en' ? 'he' : 'en'; prevAlphaMode = mode; continue; }
      if (n === 1) s.buf += ' ';
      else if (n === 2) s.buf = s.buf.slice(0, -1);
      continue;
    }
    if (k === '1') {
      // לחיצה בודדת על 1: מפריד בלבד בין שתי אותיות באותו מקש (ללא הוספת תו)
      if (n === 1) continue;
      if (n === 2) s.buf += '@';
      else if (n === 3) s.buf += '.';
      else if (n === 4) s.buf += '-';
      else if (n === 5) s.buf += '_';
      else if (n === 6) s.buf += '/';
      else s.buf += '?';
      continue;
    }
    if (n === 5) { s.buf += k; continue; }
    const L = mode === 'en' ? KB_KEYS_EN[k] : KB_KEYS[k];
    if (L && n <= L.length) s.buf += L[n - 1];
  }
}

async function kbStep(s, q) {
  const d = digitsOf(q[s.p]);
  if (isRootMenuKey(d)) return 'go_to_folder=/';
  if (!d) return await tapAny(s, 'לא הוקלד כלום');
  s.buf = '';
  kbKey(s, d);
  const text = kbFinal(s.buf.replace(/\s+/g, ' ').trim().slice(0, 4000));
  s.buf = '';
  if (!text) return await kbAsk(s, 'לא הוקלד טקסט, נסו שוב');
  return await runTurn(s, q, text);
}

// ---- הפקת קול לתשובה ומסירתה ----
async function synthesizeReply(s, text, deadline, mode, cacheSlot = '') {
  const base = s.session || s;
  base.replySeq++;
  const built = await ttsUploadChain(base, text, deadline, { voice: VOICE_BY[s.vc], pace: s.pace }, `r${base.e}n${base.replySeq}`);
  if (!built || !built.chain) throw new Error('no audio for reply');
  return { mode, cacheSlot, built, tail: s.extraPlayChain ? '.' + s.extraPlayChain : '' };
}

function deliverReply(s, pending) {
  if (pending.cacheSlot) {
    s.routeAudioCache = s.routeAudioCache || {};
    s.routeAudioCache[pending.cacheSlot] = pending.built;
  } else if (!pending.cached) {
    s.rFiles = [...(s.rFiles || []), ...pending.built.files];
  }
  return (BUILDERS[pending.mode] || ansFor)(s, pending.built.chain + (pending.tail || ''));
}

async function speakAndReturn(s, text, deadline, mode, cacheSlot) {
  const cached = cacheSlot && s.routeAudioCache && s.routeAudioCache[cacheSlot];
  if (cached) return deliverReply(s, { mode, built: cached, cached: true });
  try {
    return deliverReply(s, await synthesizeReply(s, text, deadline, mode, cacheSlot));
  } catch (e) {
    console.error('speak failed:', e.message);
    return await tapAny(s, ERR);
  }
}

// ============================================================================
// מנוע המשימות: הרצה, המתנה, ביטול, מעבר לרקע ומסירה
// ============================================================================
const STATUS_UPDATE_INTERVAL_MS = 15000;

function startJob(s, work, firstStatus) {
  const job = {
    queue: firstStatus ? [firstStatus] : [],
    progressQueue: [],
    latestProgress: '',
    currentAction: 'מעבד את הבקשה שלך',
    lastProgressSentAt: 0,
    lastStatusUpdateAt: Date.now(),
    lastActivityAt: Date.now(),
    holdCycleCount: 0,
    noTimeLimit: false,
    waitIdx: Math.floor(Math.random() * WAIT_PHRASES.length),
    budgetMs: BUDGET,
    wake: null,
    startedAt: Date.now(),
    cancelled: false,
    detached: false,
    done: false,
    result: null,
    summary: 'משימה מרובת שלבים',
    offeredBg: false
  };
  const t = createTurn(s, job);
  job.turn = t;
  job.promise = Promise.resolve()
    .then(() => work(t, job))
    .catch(e => {
      console.error(s.id || '', 'turn failed:', e.message);
      return { error: e.userMessage || (isBudget(e) ? 'לא הספקתי להשלים את הבקשה בזמן' : ERR) };
    })
    .then(r => { job.done = true; job.result = r; return r; });
  s.job = job;
  return job;
}

async function runTurn(s, q, typed) {
  const recVal = typed ? '' : digitsOf(q[s.p]);
  if (!typed && isRootMenuKey(recVal)) return 'go_to_folder=/';
  if (!typed && !recVal) return await tapAny(s, AGAIN);
  if (!takeDailyTurn(s.ph)) return await tapAny(s, 'הגעת למכסה היומית של הבקשות בקו. אפשר להמשיך מחר');
  const recName = s.name;
  const job = startJob(s, (t, j) => doTurn(t, j, typed, recVal, recName), 'רגע אחד');
  job.summary = clip(typed, 70) || job.summary;
  return await holdStep(s, null);
}

function finishDetached(s, job, { silent = false } = {}) {
  job.detached = true;
  const originConvId = s.convId || (s.convId = newId('c'));
  job.promise.then(async r => {
    const t = job.turn;
    const notes = failedActionNotes(t.toolLog);
    const done = !!(r && !r.error && !r.cancelled && (r.text || r.transfer));
    const task = {
      id: newId('bg'), title: clip(job.summary, 55), originConvId,
      ok: done && !notes,
      resultSpeech: clip(done ? r.text : `המשימה לא הושלמה: ${(r && r.error) || 'אירעה תקלה'}`, 2500),
      itemId: (done && r.transfer && r.transfer.entry && r.transfer.entry.id) || '',
      completedAt: nowIsraelInfo().shortStamp
    };
    if (t.pendingEmail) bgPendingEmails[task.id] = t.pendingEmail;
    await completeBackgroundTask(s.ph, task, { silent, recorded: done });
  }).catch(e => console.error('detached task:', e.message));
}

async function holdRead(s, ref, seconds) {
  s.hn++;
  s.holdKey = 'H' + s.e + s.hn;
  return 'read=' + ref + '=' + s.holdKey + ',no,1,1,' + seconds + TAP_EMPTY;
}

async function deliverJob(s, job) {
  s.job = null;
  const r = job.result || { error: ERR };
  if (r.cancelled) return await tapAny(s, 'הבקשה בוטלה');
  if (r.error) return await tapAny(s, r.error);
  cleanupReplyFiles(s);
  commitTurn(s, job.turn);
  if (r.voiceFeedSpec) {
    return await enterVoiceFeed(s, r.voiceFeedSpec, Date.now() + 25000);
  }
  if (r.transfer) {
    if (r.transfer.entry) applyPlayerTransfer(s, r.transfer);
    else { s.inPlayer = { live: true, at: Date.now() }; s.mode = 'player'; }
    s.inOtherExt = true;
    return r.transfer.out;
  }
  return deliverReply(s, r.pending);
}

// המתנה חכמה: כוכבית סולמית חוזרת לתפריט הראשי של הקו, 0 מבטל, 2 מעביר לרקע עם צנתוק,
// מוזיקת מעליות רגועה באמצע + עדכון חי כל 15 שניות מה בדיוק המודל עושה
async function holdStep(s, q) {
  const job = s.job;
  const pressed = q && s.holdKey ? digitsOf(q[s.holdKey]) : '';

  if (isRootMenuKey(pressed)) {
    job.cancelled = true;
    s.job = null;
    return 'go_to_folder=/';
  }
  if (pressed === '0') {
    job.cancelled = true;
    s.job = null;
    return await tapAny(s, 'הבקשה בוטלה');
  }
  if (pressed === '2' && s.ph && !job.done) {
    s.job = null;
    finishDetached(s, job);
    const tzStatus = await getPhoneFreeTzintukList(s.ph, true);
    const needTzintukReg = tzStatus.registered === false || (tzStatus.registered === null && !(s.callerMem && s.callerMem.tzintukRegistered));
    if (needTzintukReg) {
      const regExt = await ensurePersonalTzintukExt(s.ph);
      if (regExt) {
        s.inOtherExt = true;
        s.mode = 'menu';
        s.p = '';
        const regClip = await sysClip(s, 'העברתי את המשימה לרקע. כדי שאוכל לצנתק לך בחינם בסיום, הקש כעת 1 לאישור ותחזור מיד לשיחה', 15000);
        return `id_list_message=${regClip}&go_to_folder=${regExt}`;
      }
    } else if (tzStatus.registered === true && s.callerMem) {
      s.callerMem.tzintukRegistered = true;
    }
    return await tapAny(s, BG_MOVED);
  }

  const nextProgressRef = async () => {
    if (job.progressQueue && job.progressQueue.length) {
      const nextItem = job.progressQueue.shift();
      job.lastProgressSentAt = Date.now();
      job.lastStatusUpdateAt = Date.now();
      return await quickClip(s, nextItem.text, 6500);
    }
    if (job.queue.length) return await quickClip(s, job.queue.shift(), 4500);
    if (job.latestProgress && Date.now() - (job.lastProgressSentAt || 0) >= 3500) {
      const msg = job.latestProgress;
      job.latestProgress = '';
      job.lastProgressSentAt = Date.now();
      job.lastStatusUpdateAt = Date.now();
      return await quickClip(s, msg, 6000);
    }
    return null;
  };

  if (job.done) return await deliverJob(s, job);
  const preRef = await nextProgressRef();
  if (preRef) return await holdRead(s, preRef, 1);

  const wake = new Promise(res => { job.wake = res; });
  await Promise.race([job.promise, wake, sleep(4500)]);
  job.wake = null;

  if (job.done) return await deliverJob(s, job);
  const postRef = await nextProgressRef();
  if (postRef) return await holdRead(s, postRef, 1);

  const now = Date.now();
  const elapsed = now - job.startedAt;
  const maxWait = job.noTimeLimit ? (90 * 60 * 1000) : ((job.budgetMs || BUDGET) + 15000);
  if (elapsed > maxWait) {
    job.cancelled = true;
    s.job = null;
    return await tapAny(s, 'לא הספקתי להשלים את הבקשה בזמן');
  }
  if (elapsed > 22000 && !job.offeredBg && s.ph) {
    job.offeredBg = true;
    job.lastStatusUpdateAt = now;
    return await holdRead(s, await quickClip(s, BG_OFFER, 4000), 2);
  }

  // כל 15 שניות: המודל מעדכן בקצרה מה בדיוק הוא עושה כרגע
  if (now - (job.lastStatusUpdateAt || job.startedAt) >= STATUS_UPDATE_INTERVAL_MS && job.currentAction) {
    job.lastStatusUpdateAt = now;
    const statusRef = await quickClip(s, job.currentAction, 5000);
    const elevRef = await ensureElevatorMusicClip(s.d);
    const chain = elevRef ? `${statusRef}.${elevRef}` : statusRef;
    return await holdRead(s, chain, 1);
  }

  // בין העדכונים: משפט ביניים קצר של 2 מילים + מוזיקת מעליות רגועה (או מוזיקת מעליות בלבד)
  job.holdCycleCount = (job.holdCycleCount || 0) + 1;
  const elevRef = await ensureElevatorMusicClip(s.d);
  if (elevRef) {
    if (job.holdCycleCount % 2 === 1) {
      const shortRef = await quickClip(s, nextWaitPhrase(job), 2500);
      return await holdRead(s, `${shortRef}.${elevRef}`, 1);
    }
    return await holdRead(s, elevRef, 1);
  }
  return await holdRead(s, await quickClip(s, nextWaitPhrase(job)), 1);
}

// קובץ הקלטה קצר (עד כ-45 שניות) נשלח למודל לדיוק; ארוך יותר נשלח כתמליל בלבד
const MAX_INLINE_AUDIO_BYTES = 720000;
const TOOL_GROUP = {
  google_maps_route: 'transit', google_places_search: 'transit', bus_stop_info: 'transit', bus_line_schedule: 'transit', train_schedule: 'transit',
  find_songs: 'audio_live', browse_podcasts: 'audio_live', play_media_item: 'audio_live', my_library: 'audio_live', follow_artist: 'audio_live', record_live_stream: 'audio_live', generate_music_lyria: 'audio_live',
  search_global_media: 'social_dl', youtube_search: 'social_dl', summarize_video: 'social_dl', follow_social_topic: 'social_dl', voice_social_feed: 'social_dl', email_media: 'social_dl', find_and_email_document: 'social_dl',
  save_caller_memory: 'memory',
  deep_reasoning_expert: 'production', send_email: 'production', create_and_email_files: 'production', generate_image: 'production', search_and_email_images: 'production', generate_audio: 'production', download_webpage: 'production', manage_session_files: 'production', gemini_paid_expert: 'production', manage_render_models: 'production', start_background_task: 'production'
};

async function doTurn(t, job, typed, recVal, recName) {
  const s = t.session;
  const deadline = job.startedAt + BUDGET;
  let userParts, userText = '', audioReplacement = '';

  if (typed) {
    job.currentAction = 'קורא את ההקלדה שלך';
    let tq = typed, m;
    if ((m = SHORT_RE.exec(tq))) { s.len = 'short'; tq = tq.slice(m[0].length).trim() || 'אשר בקצרה'; }
    else if ((m = LONG_RE.exec(tq))) { s.len = ''; tq = tq.slice(m[0].length).trim() || 'אשר בהרחבה'; }
    userText = tq;
    userParts = [{ text: 'הבקשה הוקלדה במקשי הטלפון: ' + tq }];
  } else {
    job.currentAction = 'מתמלל את ההקלטה שלך';
    let audio;
    try { audio = await download(recName, deadline, s.d, recVal, s.apiExt); }
    finally { del(recName, s.d); }
    userText = await transcribeHebrewWhisper(audio, deadline);
    if (!userText && audio.length <= MAX_INLINE_AUDIO_BYTES && KEYS.length) {
      try {
        const trResp = await textGen({
          systemInstruction: { parts: [{ text: 'תמלל במדויק לעברית בלבד את מה שנאמר בהקלטה. החזר רק את המשפט שנאמר.' }] },
          contents: [{ role: 'user', parts: [{ inlineData: { mimeType: 'audio/wav', data: audio.toString('base64') } }] }]
        }, Math.min(deadline, Date.now() + 8500), 'minimal');
        const recovered = String(responseText(trResp) || '').replace(/[*#_\[\]]/g, '').replace(/\s+/g, ' ').trim();
        if (recovered && !/^לא\s*(?:שומע|ברור|הצלחתי)/i.test(recovered)) userText = recovered;
      } catch (e) {}
    }
    const audioPart = { inlineData: { mimeType: 'audio/wav', data: audio.toString('base64') } };
    const needRawAudio = !userText || userText.length < 4 || /@|שטרודל|gmail|hotmail|outlook|yahoo|walla|כתובת\s*מייל|מייל\s*שלי|באנגלית/i.test(userText);
    if (userText) {
      audioReplacement = `בקשת המתקשר (תמלול ההקלטה): "${userText}"`;
      userParts = (needRawAudio && audio.length <= MAX_INLINE_AUDIO_BYTES)
        ? [audioPart, { text: `[תמלול עזר להקלטה: "${userText}"]` }]
        : [{ text: audioReplacement }];
    } else {
      userParts = [audioPart, { text: TRANSCRIBE_HINT }];
    }
    if (userText) job.summary = clip(userText, 70);
  }
  if (job.cancelled) return { cancelled: true };

  t.userText = userText;
  s.userText = userText;
  beginTurnTask(t, userText || '[בקשה קולית]');
  t.groups = routeGroups(userText, s.stickyGroups);
  const { summary, recent } = buildHistoryForModel(s.h, t.groups);
  const context = buildTurnContext(t, t.groups) + (summary ? '\nתקציר מוקדם יותר בשיחה:\n' + summary : '');
  s.interruptedLast = false;

  job.currentAction = 'חושב על התשובה';
  const a = await askModel(
    t,
    [...recent, { role: 'user', parts: [...userParts, { text: `[הקשר מערכת, לא להקראה]\n${context}` }] }],
    deadline,
    { audioReplacement }
  );
  if (job.cancelled) return { cancelled: true };

  s.stickyGroups = uniqueList([
    ...(userText ? routeGroups(userText, []) : []),
    ...t.toolLog.map(x => TOOL_GROUP[x.name])
  ]);

  const remember = answer => {
    const q = userText || '[בקשה קולית]';
    pushHistory(s, q, answer);
    if (s.ph && HISTORY_EXT) recordTurnInCallerHistory(s, q, answer).catch(() => {});
  };

  if (t.transferToPlayer) {
    const { entry, position } = t.transferToPlayer;
    const transfer = await buildPlayerTransfer(t, entry, position);
    // ברקע שום דבר לא מושמע בפועל, ולכן לא אומרים "הפעלתי"
    const answer = job.detached ? `הכנתי להשמעה: ${entry.title}` : `הפעלתי להשמעה: ${entry.title}`;
    completeTurnTask(t, { status: 'transferred_player', replySummary: answer });
    if (!job.cancelled) remember(answer);
    return { transfer, text: answer };
  }
  if (t.transferToExt) {
    const notice = t.transferNotice || 'מעביר אותך לשידור החי';
    const ref = await sysClip(s, notice, 15000);
    completeTurnTask(t, { status: 'transferred_ext', replySummary: notice });
    remember(notice);
    return { transfer: { out: `id_list_message=${ref}&go_to_folder=${t.transferToExt}` }, text: notice };
  }
  if (t.transferToVoiceFeed) {
    const label = t.transferToVoiceFeed.name || (Array.isArray(t.transferToVoiceFeed.channels) ? t.transferToVoiceFeed.channels.map(c => c.label || c.handle).join(', ') : 'ערוץ קולי');
    const notice = `פתחתי עבורך את הערוץ הקולי ${label}`;
    completeTurnTask(t, { status: 'transferred_voice_feed', replySummary: notice });
    remember(notice);
    return { voiceFeedSpec: t.transferToVoiceFeed, text: notice };
  }

  let text = t.directReplyText || responseText(a);
  if (!text && t.awaitingRouteChoice && t.routeOverviewSpeech) text = t.routeOverviewSpeech;
  if (!text) throw new Error('empty answer');

  const ctl = parseCtl(text);
  text = ctl.text || 'לא קיבלתי תשובה ברורה, נסו שוב';

  // תשובת תחבורה יחידה (גם הגעה-עד) משתמשת ישירות בניסוח המדויק בלי הקדמות (לא בהשוואה מרובה)
  if (t.awaitingRouteChoice && !t.isMultiToolComparison) {
    const routeOnlyTools = (t.toolLog || []).length > 0 &&
      (t.toolLog || []).every(x => ['google_maps_route', 'load_tools', 'google_places_search'].includes(x.name));
    if (routeOnlyTools && t.routeOverviewSpeech && !t.awaitingEmailConfirm) {
      text = t.routeOverviewSpeech;
    } else {
      const atFast = text.indexOf('המסלול המהיר ביותר:');
      const atArr = text.indexOf('כדי להגיע אל ');
      const at = atFast >= 0 ? atFast : atArr;
      if (at > 0 && at < 120) text = text.slice(at);
    }
  }
  const notes = failedActionNotes(t.toolLog);
  if (notes) text += ' ' + notes;
  if (t.awaitingEmailConfirm && t.pendingEmail) {
    if (!t.directReplyText) {
      const esc = v => String(v || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const spEsc = t.pendingEmail.spelled ? esc(t.pendingEmail.spelled) : '';
      const toEsc = t.pendingEmail.to ? esc(t.pendingEmail.to) : '';
      text = text
        .replace(/(?:כתובת המייל(?:\s*שזוהתה)?[^.?!\n]*?(?:הקש\s*1|לביטול)[^.?!\n]*[.?!]?|לאישור(?:\s*ושליחה)?[^.?!\n]*?הקש\s*1[^.?!\n]*[.?!]?|להחלפת\s*כתובת[^.?!\n]*?הקש\s*2[^.?!\n]*[.?!]?)/g, '')
        .replace(spEsc ? new RegExp(`[^.?!\\n]*${spEsc}[^.?!\\n]*[.?!]?`, 'g') : /$^/, '')
        .replace(toEsc ? new RegExp(`[^.?!\\n]*(?:מייל|כתובת|אישור|שלח)[^.?!\\n]*${toEsc}[^.?!\\n]*[.?!]?`, 'gi') : /$^/, '')
        .replace(/\s{2,}/g, ' ')
        .trim();
    }
    if (!text.includes(t.pendingEmail.spelled) || !/לאישור\s*(?:ושליחה|ושמירה)\s*הקש\s*1/.test(text)) {
      text = [text, buildSystemEmailConfirmSpeech(t.pendingEmail)].filter(Boolean).join(' ');
    }
  }
  if (t.awaitingRenderConfirm && t.pendingRenderUpdate && !/הקש\s*1/.test(text)) {
    text += ` לאישור עדכון המשתנה ${t.pendingRenderUpdate.envKey} לערך ${t.pendingRenderUpdate.newVal} ברנדר הקש 1, לביטול הקש 0.`;
  }

  if (ctl.ctl.voice === 'male' || ctl.ctl.voice === 'female') s.vc = ctl.ctl.voice;
  else if (ctl.ctl.voice === 'default') s.vc = '';
  if (ctl.ctl.len === 'short') s.len = 'short';
  else if (ctl.ctl.len === 'long') s.len = '';
  if (ctl.ctl.pace === 'slow' || ctl.ctl.pace === 'fast') s.pace = ctl.ctl.pace;
  else if (ctl.ctl.pace === 'normal') s.pace = '';

  if (!userText && ctl.q) {
    userText = ctl.q;
    if (t.agentState && t.agentState.activeTask) t.agentState.activeTask.goal = ctl.q;
  }

  const isRoute = !!(t.awaitingRouteChoice && !t.isMultiToolComparison && t.routeAlternatives && t.routeAlternatives.length);
  let mode = 'ans';
  if (t.awaitingEmailConfirm) {
    mode = 'email_confirm';
  } else if (t.awaitingRenderConfirm && t.pendingRenderUpdate) {
    mode = 'render_confirm';
  } else if (isRoute) {
    mode = 'route';
  } else if (ctl.choices && ctl.choices.length) {
    t.pendingChoices = ctl.choices;
    mode = 'smart_choice';
    const hasSpokenNums = ctl.choices.every(c => text.includes(`הקש ${c.key}`) || text.includes(`מקש ${c.key}`));
    if (!hasSpokenNums) {
      const optsSpeech = ctl.choices.map(c => `ל${c.label} הקש ${c.key}`).join(', ');
      text = `${text} אפשרויות המשך: ${optsSpeech}, להקלטת בקשה אחרת הקש 9, לביטול הקש 0.`;
    } else if (!/הקש\s*9/.test(text)) {
      text = `${text} לבקשה קולית אחרת הקש 9, לביטול הקש 0.`;
    }
  }

  completeTurnTask(t, { status: t.awaitingEmailConfirm ? 'awaiting_email_confirm' : 'completed', replySummary: text });
  remember(text);
  if (job.detached) return { text };

  const spoken = s.pendingBgNotice ? `${s.pendingBgNotice} ${text}` : text;
  s.pendingBgNotice = '';
  const postDeadline = job.noTimeLimit ? Math.max(deadline, Date.now() + 90000) : deadline;
  job.currentAction = 'מכין את התשובה הקולית';
  const pending = await synthesizeReply(t, spoken, postDeadline, mode, mode === 'route' ? 'overview' : '');
  return { pending, text };
}

// השמעה ישירה (המשך האזנה, סימניה, התראה על שיר חדש) בלי לעבור דרך המודל
async function startDirectPlay(s, item, position, after) {
  startJob(s, async (t, job) => {
    job.noTimeLimit = true;
    const entry = await ensureInLibrary(t, item, Math.max(job.startedAt + BUDGET, Date.now() + 30 * 60 * 1000));
    const transfer = await buildPlayerTransfer(t, entry, position);
    if (after) await after();
    pushHistory(s, `[השמעה] ${entry.title}`, `הפעלתי להשמעה: ${entry.title}`);
    return { transfer, text: `הפעלתי להשמעה: ${entry.title}` };
  }, `מכין את ${clip(item.title, 80)}`);
  return await holdStep(s, null);
}

// ============================================================================
// טיפול בבחירת אפשרויות חכמה בהקשה (חיסכון בטוקנים + Whisper) ואישור עדכון רנדר
// ============================================================================
async function handleSmartChoiceKey(s, q) {
  const d = digitsOf(q[s.p]);
  const choices = Array.isArray(s.pendingChoices) ? s.pendingChoices : [];
  s.pendingChoices = null;
  if (isRootMenuKey(d)) return 'go_to_folder=/';
  if (!d || d === '0') return await tapAny(s, 'בוטל');
  if (d === '9') return await askFor(s, 'דבר אחרי הצליל');
  const picked = choices.find(c => c.key === d);
  if (picked) {
    return await runTurn(s, q, `המתקשר בחר בהקשה באפשרות ${picked.key}: ${picked.label}. בצע זאת ישירות בלי לשאול שוב.`);
  }
  return await tapAny(s, KB_MORE);
}

async function handleRenderConfirmStep(s, q) {
  const d = digitsOf(q[s.p]);
  const upd = s.pendingRenderUpdate;
  s.pendingRenderUpdate = null;
  s.awaitingRenderConfirm = false;
  if (isRootMenuKey(d)) return 'go_to_folder=/';
  if (d !== '1' || !upd || !upd.envKey || !upd.newVal) {
    return await tapAny(s, 'עדכון המודל ברנדר בוטל');
  }
  startJob(s, async t => {
    const dl = Date.now() + 35000;
    const res = await updateRenderModelEnvVar(upd.envKey, upd.newVal, true);
    if (!res.ok) return { error: `עדכון רנדר נכשל: ${res.error || 'שגיאה לא ידועה'}` };
    const text = `המשתנה ${upd.envKey} עודכן ברנדר לערך ${upd.newVal} ופריסה חדשה הופעלה. בתוך כשתי דקות השרת יתעדכן אוטומטית. ${KB_MORE}`;
    return { pending: await synthesizeReply(t, text, dl, 'ans', ''), text };
  }, 'מעדכן את המודל ברנדר ומפעיל פריסה מחדש');
  return await holdStep(s, null);
}

// ============================================================================
// טיפול באימות ותיקון כתובת מייל (כולל תור מאוחד של מספר פעולות הורדה/שליחה יחד)
// ============================================================================
async function handleEmailConfirmStep(s, q) {
  const d = digitsOf(q[s.p]);
  if (!s.pendingEmail) {
    s.awaitingEmailConfirm = false;
    return await tapAny(s, KB_MORE);
  }

  if (d === '1') {
    const pending = s.pendingEmail;
    s.pendingEmail = null;
    s.awaitingEmailConfirm = false;

    // תור מאוחד של 2+ משימות שליחה/הורדה באותו תור (למשל 10 תמונות מאינסטגרם + 5 סרטונים מטלגרם יחד!)
    const queue = Array.isArray(pending.queue) ? pending.queue : [];
    if (queue.length > 1) {
      startJob(s, async t => {
        if (t && t.job) { t.job.noTimeLimit = true; t.job.budgetMs = 90 * 60 * 1000; }
        // שולחים קודם payloads מוכנים (כמו תמונות/מסמכים שכבר ירדו) ואז הורדות מדיה והקלטות
        const ordered = [
          ...queue.filter(x => x && x.kind === 'payload'),
          ...queue.filter(x => x && x.kind === 'media'),
          ...queue.filter(x => x && x.kind !== 'payload' && x.kind !== 'media')
        ];
        const okNotes = [];
        const errNotes = [];
        for (let idx = 0; idx < ordered.length; idx++) {
          const item = ordered[idx];
          if (t && t.job && t.job.cancelled) throw new Error('cancelled');
          const lbl = item.label || `משימה ${idx + 1}`;
          pushJobProgress(t && t.job, t, `מבצע משימה ${idx + 1} מתוך ${ordered.length}: ${clip(lbl, 60)}`, { force: true, kind: 'phase' });
          try {
            if (item.kind === 'payload' && item.payload) {
              const res = await sendViaGasEmail({ ...item.payload, to: pending.to }, Date.now() + 180000);
              const fCount = Array.isArray(item.payload.files) ? item.payload.files.length : 0;
              okNotes.push(fCount ? `${lbl} (${fCount} קבצים)` : lbl);
              if (res && res.not_attached_too_large) okNotes[okNotes.length - 1] += ' (חלק מהקבצים היו גדולים מדי)';
            } else if (item.kind === 'media' && item.mediaArgs) {
              const res = await runEmailMedia({ ...item.mediaArgs, recipient_email: pending.to, _confirmedByKey: true }, t, Date.now() + 90 * 60 * 1000);
              if (res && res.error) errNotes.push(`${lbl}: ${res.error}`);
              else {
                const sentN = Number(res && res.sent_count) || 1;
                const failN = Number(res && res.failed_count) || 0;
                okNotes.push(sentN > 1 ? `${lbl} (${sentN} קבצים${failN ? `, ${failN} נכשלו` : ''})` : lbl);
              }
            } else if (item.kind === 'recording' && item.recordingArgs) {
              const ra = item.recordingArgs;
              const st = LIVE_RADIO_STATIONS.find(x => x.sub === ra.stationSub) || resolveLiveStation(ra.stationName || ra.stationSub);
              if (!st) { errNotes.push(`תחנת ההקלטה ${lbl} לא נמצאה`); continue; }
              const mediaMode = ra.mediaMode === 'video' ? 'video' : 'audio';
              const videoQuality = ra.videoQuality || '480p';
              if (ra.scheduleStartMs && ra.scheduleStartMs > Date.now() + 45000) {
                const sched = await scheduleLiveRecording({ phone: s.ph, station: st, startMs: ra.scheduleStartMs, minutes: ra.minutes, delivery: ra.delivery || 'email', emailTo: pending.to, mediaMode, videoQuality });
                if (sched.ok) okNotes.push(`תוזמנה הקלטת ${st.name}`);
                else errNotes.push(sched.error || `תזמון ${st.name} נכשל`);
              } else {
                const started = startLiveRecordingJob({ phone: s.ph, station: st, minutes: ra.minutes, delivery: ra.delivery || 'email', emailTo: pending.to, mediaMode, videoQuality });
                if (started.ok) okNotes.push(`החלה הקלטת ${st.name}`);
                else errNotes.push(started.error || `הקלטת ${st.name} נכשלה`);
              }
            } else if (item.saveAsDefault) {
              const r = await updateCallerMemory(s.ph, mem => { mem.email = pending.to; });
              if (r.saved) { s.callerMem = r.mem; okNotes.push('כתובת המייל נשמרה'); }
              else errNotes.push('שמירת כתובת המייל נכשלה');
            }
          } catch (e) {
            if (e && e.message === 'cancelled') throw e;
            console.error('email confirm queue item:', lbl, e.message);
            errNotes.push(`${lbl}: ${e.message}`);
          }
        }
        if (!okNotes.length) return { error: errNotes.join('; ') || 'השליחה למייל נכשלה' };
        let text;
        if (!errNotes.length) {
          text = `הושלמו בהצלחה כל ${okNotes.length} משימות השליחה לכתובת ${pending.to}: ${okNotes.join(', ')}. ${KB_MORE}`;
        } else {
          text = `הושלמו ${okNotes.length} מתוך ${ordered.length} משימות לכתובת ${pending.to}: ${okNotes.join(', ')}. משימות שלא הושלמו: ${errNotes.join(', ')}. ${KB_MORE}`;
        }
        return { pending: await synthesizeReply(t, text, Date.now() + 30000, 'ans', ''), text };
      }, `מאשר את הכתובת ומבצע כעת ${queue.length} משימות הורדה ושליחה למייל`);
      return await holdStep(s, null);
    }

    if (pending.mediaArgs) {
      startJob(s, async t => {
        if (t && t.job) { t.job.noTimeLimit = true; t.job.budgetMs = 90 * 60 * 1000; }
        const res = await runEmailMedia({ ...pending.mediaArgs, recipient_email: pending.to, _confirmedByKey: true }, t, Date.now() + 90 * 60 * 1000);
        if (res && res.error) return { error: res.error };
        const sentN = Number(res && res.sent_count) || 1;
        const failNote = res && res.failed_count ? ` (${res.failed_count} קבצים לא זמינים להורדה)` : '';
        const partsNote = res && res.parts_count > 1 ? ` ב-${res.parts_count} חלקים מסודרים` : '';
        const lead = sentN > 1 ? `נשלחו בהצלחה ${sentN} קבצים לכתובת ${pending.to}${failNote}` : `המייל נשלח בהצלחה לכתובת ${pending.to}${partsNote}`;
        const text = `${lead}. ${KB_MORE}`;
        return { pending: await synthesizeReply(t, text, Date.now() + 30000, 'ans', ''), text };
      }, 'מאשר את הכתובת ומתחיל להוריד ולשלוח למייל');
      return await holdStep(s, null);
    }
    if (pending.recordingArgs) {
      const ra = pending.recordingArgs;
      const st = LIVE_RADIO_STATIONS.find(x => x.sub === ra.stationSub) || resolveLiveStation(ra.stationName || ra.stationSub);
      if (!st) return await tapAny(s, 'התחנה המבוקשת לא נמצאה');
      const mediaMode = ra.mediaMode === 'video' ? 'video' : 'audio';
      const videoQuality = ra.videoQuality || '480p';
      if (ra.scheduleStartMs && ra.scheduleStartMs > Date.now() + 45000) {
        const sched = await scheduleLiveRecording({
          phone: s.ph,
          station: st,
          startMs: ra.scheduleStartMs,
          minutes: ra.minutes,
          delivery: ra.delivery || 'email',
          emailTo: pending.to,
          mediaMode,
          videoQuality
        });
        if (!sched.ok) return await tapAny(s, sched.error || 'לא הצלחתי לתזמן את ההקלטה כעת');
        const modeLabel = mediaMode === 'video' ? `וידאו באיכות ${videoQuality}` : 'שמע';
        const doneText = `מאשר. הקלטת ${modeLabel} של ${st.name} למשך ${ra.minutes} דקות תוזמנה לשעה ${sched.item.startStampHe}, ובסיום תישלח לכתובת ${pending.to}. ${KB_MORE}`;
        return await speakAndReturn(s, doneText, Date.now() + 30000, 'ans', '');
      }
      const started = startLiveRecordingJob({
        phone: s.ph,
        station: st,
        minutes: ra.minutes,
        delivery: ra.delivery || 'email',
        emailTo: pending.to,
        mediaMode,
        videoQuality
      });
      if (!started.ok) return await tapAny(s, started.error || 'לא הצלחתי להפעיל את ההקלטה כעת');
      const tz = s.ph ? await getPhoneFreeTzintukList(s.ph).catch(() => ({ registered: null })) : { registered: false };
      const tzNote = tz.registered === true
        ? 'בסיום ההקלטה יישלח אליך צנתוק אישי.'
        : 'אם תרצה התרעה אוטומטית בצנתוק בסיום, בקש ממני להירשם לצנתוקים בחינם.';
      const actionDesc = ra.delivery === 'both'
        ? `תישמר בספרייה האישית שלך ותישלח לכתובת ${pending.to}`
        : `תישלח לכתובת ${pending.to}`;
      const modeDesc = mediaMode === 'video' ? `וידאו באיכות ${videoQuality} ` : '';
      const doneText = `מאשר. הקלטת ${modeDesc}של ${st.name} למשך ${ra.minutes} דקות החלה כעת ברקע, ובסיום ${actionDesc}. ${tzNote} ${KB_MORE}`;
      return await speakAndReturn(s, doneText, Date.now() + 30000, 'ans', '');
    }
    try {
      let done;
      if (pending.saveAsDefault) {
        const r = await updateCallerMemory(s.ph, mem => { mem.email = pending.to; });
        if (!r.saved) throw new Error('save failed');
        s.callerMem = r.mem;
        done = 'הכתובת נשמרה ככתובת המייל שלך';
      } else {
        const res = await sendViaGasEmail({ ...pending.payload, to: pending.to }, Date.now() + 60000);
        done = res.not_attached_too_large
          ? 'המייל נשלח, אבל חלק מהקבצים היו גדולים מדי ולא צורפו'
          : 'המייל נשלח בהצלחה לכתובת שאישרת';
      }
      if (s.agentState && Array.isArray(s.agentState.turnLedger) && s.agentState.turnLedger.length) {
        s.agentState.turnLedger[s.agentState.turnLedger.length - 1].status = pending.saveAsDefault ? 'email_saved_confirmed' : 'email_sent_confirmed';
      }
      if (pending.returnMode === 'voice_feed' && s.voiceFeed) {
        return await speakVoiceFeedPost(s, { compactHint: true, notice: done });
      }
      if (pending.returnMode === 'route') {
        return await speakAndReturn(s, `${done}.${pending.routeMenuReminder || ''}`, Date.now() + 30000, 'route', 'emailed');
      }
      return await speakAndReturn(s, `${done}. ${KB_MORE}`, Date.now() + 30000, 'ans', '');
    } catch (e) {
      console.error('email confirm:', e.message);
      return await tapAny(s, pending.saveAsDefault ? 'לא הצלחתי לשמור את הכתובת' : 'שליחת המייל לכתובת זו נכשלה והוא לא נשלח');
    }
  }

  if (d === '2') {
    // הקלטה מחדש של כתובת המייל בלבד, בלי לאבד את התוכן המוכן
    s.n++; s.mode = 'reenter_email_rec'; s.p = 'EQ' + s.e + s.n; s.name = 'eq' + s.e + 'n' + s.n;
    const ref = await sysClip(s, 'אמור כעת לאט ובבירור באנגלית את כתובת המייל המלאה ובסיום הקש סולמית');
    return 'read=' + ref + '=' + s.p + ',no,record,' + s.d + ',' + s.name + ',no,,,3,45';
  }

  const wasVoiceFeedCancel = pending.returnMode === 'voice_feed' && s.voiceFeed;
  s.pendingEmail = null;
  s.awaitingEmailConfirm = false;
  if (s.agentState && Array.isArray(s.agentState.turnLedger) && s.agentState.turnLedger.length) {
    s.agentState.turnLedger[s.agentState.turnLedger.length - 1].status = 'email_cancelled';
  }
  if (wasVoiceFeedCancel) {
    return await speakVoiceFeedPost(s, { compactHint: true, notice: 'שליחת המייל בוטלה' });
  }
  return await tapAny(s, 'שליחת המייל בוטלה');
}

async function handleReenterEmailAudio(s, q) {
  const recVal = digitsOf(q[s.p]);
  const deadline = Date.now() + 35000;
  try {
    if (!s.pendingEmail) return await tapAny(s, KB_MORE);
    const audio = await download(s.name, deadline, s.d, recVal, s.apiExt);
    const whisperTxt = await transcribeHebrewWhisper(audio, deadline);
    const r = await textGen({
      contents: [{
        role: 'user',
        parts: [
          { inlineData: { mimeType: 'audio/wav', data: audio.toString('base64') } },
          { text: `חלץ אך ורק את כתובת המייל באנגלית מתוך ההקלטה (תמלול עזר: "${whisperTxt}"). החזר רק את הכתובת בפורמט user@domain.com. אם לא ברור, החזר את המילה none.` }
        ]
      }]
    }, deadline, 'minimal');
    const extracted = normalizeSpokenEmailInput(responseText(r)) || normalizeSpokenEmailInput(whisperTxt);
    if (!extracted) return await emailRetryPrompt(s, 'לא הצלחתי לזהות כתובת מייל תקינה', deadline);
    s.pendingEmail.to = extracted;
    s.pendingEmail.spelled = spellEmailForHebrewSpeech(extracted);
    return await emailRetryPrompt(s, `קלטתי את הכתובת: ${s.pendingEmail.spelled}`, deadline);
  } catch (e) {
    console.error('email re-record:', e.message);
    return await tapAny(s, ERR);
  } finally {
    del(s.name, s.d);
  }
}

const emailRetryPrompt = (s, lead, deadline) =>
  speakAndReturn(s, `${lead}. לאישור ושליחה הקש 1, להקלטה חוזרת של הכתובת 2, לביטול 0.`, deadline, 'email_confirm', '');

// ============================================================================
// תפריט מקשי התחבורה הציבורית (1,2,3=חלופות, 4=שמירה, 5=הליכה, 6=מייל, 7=תזכורת יציאה, 8=הבא/מוקדם יותר)
// ============================================================================
async function handleRouteMenuKey(s, q) {
  const d = digitsOf(q[s.p]);
  const routes = s.routeObjects || [];
  const alts = s.routeAlternatives || [];
  const isArriveBy = !!(s.routeQueryMeta && s.routeQueryMeta.arrivalTargetMs);
  const menuReminder = isArriveBy
    ? ' לחלופה 1, 2 או 3 הקש 1 עד 3, לביאור הליכה הקש 5, לשליחה למייל הקש 6, לתזכורת יציאה בצנתוק הקש 7, ליציאה מוקדמת ובטוחה יותר ב-15 דקות הקש 8, לשמירת המסלול 4, לשאלה חדשה 0.'
    : ' לחלופה 1, 2 או 3 הקש 1 עד 3, לביאור הליכה הקש 5, לשליחה למייל הקש 6, לשמירת המסלול 4, לאוטובוס הבא 8, לשאלה חדשה 0.';

  const idx = parseInt(d, 10) - 1;
  if (idx >= 0 && idx < alts.length) {
    s.selectedRouteIdx = idx;
    return await speakAndReturn(s, `חלופה ${idx + 1}: ${alts[idx]}${menuReminder}`, Date.now() + 45000, 'route', 'alt_' + idx);
  }

  if (d === '6') {
    const toMail = defaultRecipient(s);
    const originClean = (routes[0] && routes[0].originClean) || 'מוצא';
    const destClean = (routes[0] && routes[0].destClean) || 'יעד';
    const payload = { subject: `מסלולי תחבורה ציבורית: ${originClean} אל ${destClean}`, body: s.routeEmailBody || alts.join('\n\n'), files: [] };
    if (!toMail) {
      s.pendingEmail = {
        to: '', spelled: '', saveAsDefault: false,
        payload, returnMode: 'route', routeMenuReminder: menuReminder
      };
      s.n++; s.mode = 'reenter_email_rec'; s.p = 'EQ' + s.e + s.n; s.name = 'eq' + s.e + 'n' + s.n;
      const ref = await sysClip(s, 'עדיין לא שמורה לך כתובת מייל. אמור כעת באנגלית את כתובת המייל שלך ובסיום הקש סולמית');
      return 'read=' + ref + '=' + s.p + ',no,record,' + s.d + ',' + s.name + ',no,,,3,45';
    }
    const spelled = spellEmailForHebrewSpeech(toMail);
    s.pendingEmail = {
      to: toMail, spelled, saveAsDefault: false,
      payload, returnMode: 'route', routeMenuReminder: menuReminder
    };
    s.awaitingEmailConfirm = true;
    return await speakAndReturn(s, `לשלוח את המסלולים לכתובת: ${spelled}? לאישור ושליחה הקש 1, להחלפת כתובת הקש 2, לביטול הקש 0.`, Date.now() + 40000, 'email_confirm', '');
  }

  if (d === '4' && s.ph && s.routeQueryMeta) {
    const meta = s.routeQueryMeta;
    const label = `${cleanTransitHe(meta.origin)} אל ${cleanTransitHe(meta.destination)}`.slice(0, 50);
    const saved = await updateCallerMemory(s.ph, mem => {
      mem.savedRoutes = [
        { name: label, origin: meta.origin, destination: meta.destination, mode: meta.mode || 'transit' },
        ...(mem.savedRoutes || []).filter(r => r.name !== label)
      ].slice(0, 15);
    });
    s.callerMem = saved.mem || s.callerMem;
    return await speakAndReturn(s, (saved.saved ? `המסלול ${label} נשמר במסלולים הקבועים שלך.` : 'לא הצלחתי לשמור את המסלול כעת.') + menuReminder, Date.now() + 30000, 'route', 'saved_rt');
  }

  if (d === '5' && routes.length) {
    const sel = routes[s.selectedRouteIdx || 0] || routes[0];
    return await speakAndReturn(s, `חלופה ${sel.option} — ${sel.walkDetailSpeech}${menuReminder}`, Date.now() + 40000, 'route', 'walk_' + (s.selectedRouteIdx || 0));
  }

  if (d === '7' && routes.length) {
    if (!s.ph) {
      return await speakAndReturn(s, 'תזכורת יציאה בצנתוק זמינה רק למספר טלפון מזוהה.' + menuReminder, Date.now() + 25000, 'route', 'rem_no_ph');
    }
    const sel = routes[s.selectedRouteIdx || 0] || routes[0];
    if (!sel.startLeaveMs || sel.startLeaveMs <= Date.now() + 2 * 60000) {
      return await speakAndReturn(s, 'מועד היציאה קרוב מדי או שכבר עבר, ולכן לא ניתן לקבוע תזכורת ל-10 דקות לפני היציאה.' + menuReminder, Date.now() + 25000, 'route', 'rem_soon');
    }
    const remDueMs = Math.max(Date.now() + 60000, sel.startLeaveMs - 10 * 60000);
    const rem = {
      id: newId('rem'),
      text: clip(`זמן לצאת לדרך ב-${sel.startLeaveText}: ${sel.originClean} אל ${sel.destClean} (${sel.lines})`, 200),
      dueMs: remDueMs,
      dueHe: fmtTimeIL(remDueMs),
      fired: false
    };
    const r = await updateCallerMemory(s.ph, mem => {
      mem.reminders = [rem, ...(mem.reminders || []).filter(x => !x.fired)].slice(0, 15);
    });
    s.callerMem = r.mem || s.callerMem;
    if (r.saved) {
      const memIdx = await loadReminderIndex().catch(() => null);
      if (memIdx) {
        memIdx.add(s.ph);
        if (REMINDERS_INDEX) await writeYemotText(REMINDERS_INDEX, JSON.stringify({ phones: [...memIdx] })).catch(() => {});
      }
      return await speakAndReturn(s, `קבעתי עבורך תזכורת יציאה בצנתוק לשעה ${rem.dueHe}, עשר דקות לפני היציאה ב-${sel.startLeaveText}.${menuReminder}`, Date.now() + 30000, 'route', 'rem_ok');
    }
    return await speakAndReturn(s, 'לא הצלחתי לשמור את התזכורת כעת.' + menuReminder, Date.now() + 25000, 'route', 'rem_err');
  }

  if (d === '8' && s.routeQueryMeta) {
    const meta = s.routeQueryMeta;
    if (meta.arrivalTargetMs) {
      const newBuf = (meta.bufferMin || 0) + 15;
      startJob(s, async t => {
        const dl = Date.now() + 55000;
        const res = await runGoogleMapsRoute({
          origin: meta.origin,
          destination: meta.destination,
          mode: meta.mode,
          arrival_time: new Date(meta.arrivalTargetMs).toISOString(),
          safety_buffer_minutes: newBuf
        }, t, dl);
        if (res.status !== 'ok') return { error: res.error || res.details || 'לא נמצאו חלופות מוקדמות יותר' };
        return { pending: await synthesizeReply(t, res.recommended_spoken_response, dl, 'route', 'overview'), text: res.recommended_spoken_response };
      }, 'מחפש עבורך יציאה מוקדמת ובטוחה יותר ב-15 דקות');
      return await holdStep(s, null);
    }
    const nextMs = (meta.baseDepMs || Date.now()) + 30 * 60000;
    startJob(s, async t => {
      const dl = Date.now() + 55000;
      const res = await runGoogleMapsRoute({ origin: meta.origin, destination: meta.destination, mode: meta.mode, departure_time: new Date(nextMs).toISOString() }, t, dl);
      if (res.status !== 'ok') return { error: res.error || 'לא נמצאו נסיעות מאוחרות יותר' };
      return { pending: await synthesizeReply(t, res.recommended_spoken_response, dl, 'route', 'overview'), text: res.recommended_spoken_response };
    }, `מחפש עבורך נסיעות מאוחרות יותר מ${cleanTransitHe(meta.origin)}`);
    return await holdStep(s, null);
  }

  if (d === '9' && s.routeOverviewSpeech) {
    return await speakAndReturn(s, s.routeOverviewSpeech, Date.now() + 45000, 'route', 'overview');
  }

  s.awaitingRouteChoice = false;
  return await tapAny(s, KB_MORE);
}

// ============================================================================
// שלוחת קיצורי המקשים, שגרות מרובות-צעדים (Macros) ותדריך הבוקר האישי (מקש 8)
// ============================================================================
async function buildMorningBriefingSpeech(s) {
  const mem = s.callerMem || (s.ph ? await loadCallerMemory(s.ph).catch(() => null) : null);
  const clock = nowIsraelInfo();
  const city = (mem && mem.weatherCity && mem.weatherCity.name && Number.isFinite(mem.weatherCity.lat))
    ? mem.weatherCity
    : weatherModule.DEFAULT_CITY;

  // איתור תחנת אוטובוס קבועה אם שמורה בזיכרון או בקיצורים (ברירת מחדל: תחנה 61518)
  let favStop = '';
  const scVals = Object.values((mem && mem.shortcuts) || {});
  for (const sc of scVals) {
    const m = /\b(\d{4,5})\b/.exec(String((sc && sc.prompt) || ''));
    if (m) { favStop = m[1]; break; }
  }
  if (!favStop && mem && mem.savedPlaces) {
    for (const v of Object.values(mem.savedPlaces)) {
      const m = /\b(\d{4,5})\b/.exec(String(v || ''));
      if (m) { favStop = m[1]; break; }
    }
  }
  if (!favStop) favStop = '61518';

  const [wxRes, siriRes, newsRes, finRes] = await Promise.allSettled([
    weatherModule.fetchDetailedForecast(city, { timeoutMs: 8000 }),
    fetchLiveStopArrivals(favStop, '', Date.now() + 7000),
    fetchComprehensiveNewsArticles(10),
    fetchFeedsBatch(FINANCE_NEWS_FEEDS, 3)
  ]);

  const parts = [];
  parts.push(`שלום וברכה, כאן נחום עם תדריך הבוקר האישי שלך. היום ${clock.humanHe}.`);

  // 1. מזג אוויר
  if (wxRes.status === 'fulfilled' && wxRes.value) {
    const wx = wxRes.value;
    const today = wx.forecast && wx.forecast[0];
    const curTemp = wx.current && Number.isFinite(wx.current.tempC) ? Math.round(wx.current.tempC) : null;
    if (today) {
      const rainNote = today.rainProb >= 30 ? `, סיכוי לגשם ${today.rainProb} אחוז` : '';
      const tipNote = today.tipHe ? `. ${today.tipHe}` : '';
      parts.push(`מזג האוויר ב${city.name}: ${curTemp !== null ? `כעת ${curTemp} מעלות, ` : ''}היום בין ${Math.round(today.minC)} ל-${Math.round(today.maxC)} מעלות, ${today.conditionHe || ''}${rainNote}${tipNote}.`);
    }
  }

  // 2. תזכורות פעילות להיום
  const activeRems = ((mem && mem.reminders) || []).filter(r => r && !r.heard).slice(0, 4);
  if (activeRems.length) {
    parts.push(`התזכורות שלך: ${activeRems.map(r => `${r.text}${r.atHe ? ' ב-' + r.atHe : ''}`).join(', ')}.`);
  }

  // 3. זמן אמת בתחנה השמורה
  if (siriRes.status === 'fulfilled' && siriRes.value && Array.isArray(siriRes.value.arrivals) && siriRes.value.arrivals.length) {
    const topBus = siriRes.value.arrivals.slice(0, 3)
      .map(a => `קו ${a.line} בעוד ${a.eta_minutes <= 1 ? 'דקה' : `${a.eta_minutes} דקות`}`)
      .join(', ');
    parts.push(`בזמן אמת בתחנה ${favStop}: ${topBus}.`);
  }

  // 4. 4 כותרות ישראל עיקריות (ללא ספורט וללא הטיה טכנולוגית)
  if (newsRes.status === 'fulfilled' && Array.isArray(newsRes.value) && newsRes.value.length) {
    const topNews = newsRes.value.slice(0, 4).map((a, i) => `כותרת ${i + 1}: ${a.title}.`).join(' ');
    parts.push(`עיקרי חדשות ישראל: ${topNews}`);
  }

  // 5. כותרת פיננסים ושווקים
  if (finRes.status === 'fulfilled' && Array.isArray(finRes.value) && finRes.value.length) {
    const topFin = dedupeNewsArticles(finRes.value, 2).map(a => a.title).join('. ');
    if (topFin) parts.push(`בכלכלה ובשווקים: ${topFin}.`);
  }

  parts.push('יום מוצלח ופורה! לבקשה נוספת הקש 1 להקלטה, 2 להקלדה, או 8 לתפריט הקיצורים.');
  return parts.join(' ');
}

// ============================================================================
// ערוץ חברתי קולי (טלגרם / טוויטר X / אינסטגרם): הקראת פוסטים + משיכת 10 פוסטים אחורה ברקע + מדיה + מייל
// ============================================================================
const VOICE_FEED_DECL = {
  name: 'voice_social_feed',
  description: 'Open an interactive voice social channel (Telegram / X Twitter / Instagram, single channel or multi-channel rotation) reading posts aloud with 10-post background pagination, audio playback & email, or save/list/delete voice feed routines.',
  parameters: {
    type: 'OBJECT',
    properties: {
      action_announcement: { type: 'STRING' },
      action: { type: 'STRING', description: '"open" (default) | "save_routine" | "list" | "delete"' },
      channels: { type: 'STRING', description: 'Channel name(s)/URL(s)/handle(s), comma-separated for rotation (e.g. "ינון מגל, עמית סגל")' },
      platform: { type: 'STRING', description: 'Optional default platform: "telegram" | "twitter" | "instagram"' },
      rotation_mode: { type: 'STRING', description: '"merged" (newest across all) or "cycle" (one channel per batch)' },
      routine_name: { type: 'STRING', description: 'Optional short Hebrew routine name' },
      shortcut_key: { type: 'STRING', description: 'Optional shortcut slot 1-8 to bind this voice feed' }
    },
    required: ['action_announcement']
  }
};

function prefetchVoiceFeedAhead(s) {
  const vf = s && s.voiceFeed;
  if (!vf) return;
  const webFn = q => quickWebSearchText(q, Date.now() + 12000);

  // 1. משיכת 10 פוסטים קודמים ברקע כשנותרו <= 4 פוסטים במאגר הנוכחי
  if (!vf.batchFetchInFlight && vf.idx >= Math.max(0, vf.posts.length - 4)) {
    vf.batchFetchInFlight = true;
    fetchRotationBatch(vf, { batchSize: 10, webSearchFn: webFn })
      .catch(() => {})
      .finally(() => { vf.batchFetchInFlight = false; });
  }

  // 2. הכנת TTS לפוסטים הבאים + הורדה מקדימה של מדיה תחת תקרת 20MB בדיסק
  if (vf.prefetchInFlight) return;
  vf.prefetchInFlight = true;
  (async () => {
    try {
      const lookahead = [vf.posts[vf.idx + 1], vf.posts[vf.idx + 2]].filter(Boolean);
      for (let k = 0; k < lookahead.length; k++) {
        const p = lookahead[k];
        const pIdx = vf.idx + 1 + k;
        if (!vf.audioCache.has(p.id) && vf.posts.length) {
          try {
            const speech = formatPostForVoiceSpeech(p, pIdx, vf.posts.length, { compactHint: true });
            const built = await ttsUploadChain(s, speech, Date.now() + 20000, { voice: VOICE_BY[s.vc], pace: s.pace }, `vf_${s.e}_${pIdx}_${crypto.randomBytes(2).toString('hex')}`);
            if (built && built.chain) {
              vf.audioCache.set(p.id, built);
              while (vf.audioCache.size > 6) vf.audioCache.delete(vf.audioCache.keys().next().value);
            }
          } catch (e) {}
        }
      }

      // הורדה מקדימה של המדיה עבור הפוסט הנוכחי והבא (תקרת 20MB)
      const mediaTargets = [vf.posts[vf.idx], vf.posts[vf.idx + 1]].filter(Boolean);
      const cacheBytesTotal = () => {
        let sum = 0;
        for (const v of vf.mediaCache.values()) {
          for (const f of (v.files || [])) if (f.diskPath && fs.existsSync(f.diskPath)) sum += f.bytes || 0;
        }
        return sum;
      };
      for (const p of mediaTargets) {
        if (vf.mediaCache.has(p.id)) continue;
        const urls = [...(p.videos || []), ...(p.audios || [])].filter(u => /^https?:\/\//i.test(u) && !/instagram\.com\//i.test(u)).slice(0, 2);
        if (!urls.length) continue;
        const savedFiles = [];
        for (let i = 0; i < urls.length; i++) {
          if (cacheBytesTotal() > 16 * 1024 * 1024) {
            const oldestKey = vf.mediaCache.keys().next().value;
            if (oldestKey) {
              const oldRec = vf.mediaCache.get(oldestKey);
              for (const f of (oldRec && oldRec.files) || []) fs.rm(f.diskPath, { force: true }, () => {});
              vf.mediaCache.delete(oldestKey);
            }
          }
          const dl = await downloadDirectMediaFast(urls[i], 10 * 1024 * 1024, 15000).catch(() => null);
          if (dl && dl.buffer && dl.buffer.length > 1024) {
            const fn = `${safeFileName((p.cleanSpeechText || 'post').slice(0, 40))}_${p.postId || crypto.randomBytes(2).toString('hex')}_${i + 1}.${dl.ext}`;
            const dp = path.join(vf.mediaCacheDir, `${Date.now()}_${crypto.randomBytes(2).toString('hex')}_${fn}`);
            fs.writeFileSync(dp, dl.buffer);
            savedFiles.push({ filename: fn, mimeType: dl.mimeType, diskPath: dp, bytes: dl.buffer.length });
          }
        }
        if (savedFiles.length) vf.mediaCache.set(p.id, { files: savedFiles, at: Date.now() });
      }
    } finally {
      vf.prefetchInFlight = false;
    }
  })().catch(() => { vf.prefetchInFlight = false; });
}

async function speakVoiceFeedPost(s, { compactHint = false, notice = '', mediaPlayChain = '' } = {}) {
  const vf = s && s.voiceFeed;
  if (!vf || !vf.posts.length) {
    return await tapAny(s, 'לא נמצאו פוסטים זמינים בערוץ המבוקש כרגע.');
  }
  vf.idx = Math.max(0, Math.min(vf.idx, vf.posts.length - 1));
  const post = vf.posts[vf.idx];
  s.mode = 'voice_feed';

  // עדכון הקשר למקרה שהמתקשר ילחץ 9 לשאול את נחום על הפוסט
  s.workingMemory = s.workingMemory || {};
  s.workingMemory.lastMedia = `פוסט אחרון מהערוץ הקולי (${post.channelLabel}): ${clip(post.text || post.cleanSpeechText, 500)}${post.pageUrl ? ` | ${post.pageUrl}` : ''}`;

  prefetchVoiceFeedAhead(s);

  if (!notice && !mediaPlayChain && compactHint && vf.audioCache.has(post.id)) {
    const cached = vf.audioCache.get(post.id);
    if (cached && cached.chain) return voiceFeedFor(s, cached.chain);
  }

  const speech = [notice, formatPostForVoiceSpeech(post, vf.idx, vf.posts.length, { compactHint })].filter(Boolean).join('. ');
  const pending = await synthesizeReply(s, speech, Date.now() + 30000, 'voice_feed', '');
  const fullChain = mediaPlayChain ? `${mediaPlayChain}.${pending.built.chain}` : pending.built.chain;
  if (pending.built && pending.built.files) s.rFiles = [...(s.rFiles || []), ...pending.built.files];
  return voiceFeedFor(s, fullChain);
}

async function enterVoiceFeed(s, feedSpec = {}, deadline = Date.now() + 25000) {
  if (s.ph && !s.callerMem) s.callerMem = await loadCallerMemory(s.ph).catch(() => null);
  const mem = s.callerMem;
  let channels = Array.isArray(feedSpec.channels) && feedSpec.channels.length
    ? feedSpec.channels
    : parseChannelSpecs(feedSpec.raw || feedSpec.channelsSpec || '', feedSpec.platform || 'telegram');

  let feedName = feedSpec.name || '';
  let mode = feedSpec.mode || 'merged';

  if (!channels.length && mem && Array.isArray(mem.voiceFeeds) && mem.voiceFeeds.length) {
    const first = mem.voiceFeeds[0];
    channels = first.channels || [];
    feedName = first.name || feedName;
    mode = first.mode || mode;
  }
  if (!channels.length) {
    channels = parseChannelSpecs('yinonews, amitsegal, kann_news', 'telegram');
    feedName = feedName || 'ערוץ החדשות והפרשנויות בטלגרם';
  }
  if (!feedName) feedName = channels.map(c => c.label).slice(0, 3).join(', ');

  if (s.voiceFeed) cleanupVoiceFeedState(s.voiceFeed);
  const vf = createVoiceFeedState({ name: feedName, channels, mode });
  s.voiceFeed = vf;
  const webFn = q => quickWebSearchText(q, Math.min(deadline, Date.now() + 12000));
  await fetchRotationBatch(vf, { batchSize: 10, webSearchFn: webFn });
  if (!vf.posts.length) {
    cleanupVoiceFeedState(vf);
    s.voiceFeed = null;
    return await tapAny(s, `לא מצאתי כרגע פוסטים פתוחים לצפייה עבור ${feedName}. אפשר לבקש שם ערוץ אחר.`);
  }
  return await speakVoiceFeedPost(s, {
    compactHint: false,
    notice: `נכנסנו לערוץ הקולי ${vf.name}. נטענו ${vf.posts.length} פוסטים אחרונים`
  });
}

async function handleVoiceFeedKey(s, q) {
  const vf = s && s.voiceFeed;
  if (!vf) return await tapAny(s, MENU, null);
  const d = digitsOf(q[s.p]);

  if (d === '0') {
    cleanupVoiceFeedState(vf);
    s.voiceFeed = null;
    return await tapAny(s, 'יצאת מהערוץ הקולי.', null);
  }

  // תת-מצב החלפת ערוצים שמורים במקש 8
  if (vf.subMenu === 'switch_feed') {
    vf.subMenu = '';
    const feeds = (s.callerMem && Array.isArray(s.callerMem.voiceFeeds)) ? s.callerMem.voiceFeeds : [];
    const pickIdx = /^[1-7]$/.test(d) ? parseInt(d, 10) - 1 : -1;
    if (pickIdx >= 0 && feeds[pickIdx]) {
      return await enterVoiceFeed(s, feeds[pickIdx], Date.now() + 25000);
    }
    return await speakVoiceFeedPost(s, { compactHint: true });
  }

  const webFn = queryText => quickWebSearchText(queryText, Date.now() + 12000);

  if (d === '1' || !d) {
    if (vf.idx + 1 < vf.posts.length) {
      vf.idx += 1;
      return await speakVoiceFeedPost(s, { compactHint: true });
    }
    const batch = await fetchRotationBatch(vf, { batchSize: 10, webSearchFn: webFn });
    if (batch.added.length) {
      vf.idx += 1;
      return await speakVoiceFeedPost(s, {
        compactHint: true,
        notice: `נטענו עוד ${batch.added.length} פוסטים קודמים`
      });
    }
    return await speakVoiceFeedPost(s, { compactHint: true, notice: 'זהו הפוסט האחרון הזמין כרגע בערוץ' });
  }

  if (d === '2') {
    if (vf.idx > 0) vf.idx -= 1;
    return await speakVoiceFeedPost(s, { compactHint: true });
  }

  if (d === '3') {
    return await speakVoiceFeedPost(s, { compactHint: false });
  }

  if (d === '4') {
    const post = vf.posts[vf.idx];
    const hasDirect = (post && ((post.videos && post.videos.length) || (post.audios && post.audios.length) || post.hasVideoTag));
    if (!post || (!hasDirect && !post.pageUrl)) {
      return await speakVoiceFeedPost(s, { compactHint: true, notice: 'לפוסט הזה אין קובץ שמע או וידאו מצורף' });
    }
    startJob(s, async () => {
      let mediaPath = '';
      let isTempMedia = false;
      const cached = vf.mediaCache.get(post.id);
      if (cached && cached.files && cached.files[0] && fs.existsSync(cached.files[0].diskPath)) {
        mediaPath = cached.files[0].diskPath;
      } else {
        const directUrl = (post.audios && post.audios[0]) || (post.videos && post.videos[0]) || '';
        let dl = directUrl ? await downloadDirectMediaFast(directUrl, 20 * 1024 * 1024, 25000).catch(() => null) : null;
        if (!dl && post.pageUrl && SOCIAL_VIDEO_URL_RE.test(post.pageUrl)) {
          dl = await resolveAndFetchSocialVideoFast({ pageUrl: post.pageUrl, youtubeUrl: post.pageUrl, title: post.cleanSpeechText }, '360', 20 * 1024 * 1024).catch(() => null);
        }
        if (dl && dl.buffer) {
          mediaPath = path.join(vf.mediaCacheDir, `play_${crypto.randomBytes(4).toString('hex')}.${dl.ext}`);
          fs.writeFileSync(mediaPath, dl.buffer);
          isTempMedia = true;
        }
      }
      if (!mediaPath || !FFMPEG) {
        return { error: 'לא הצלחתי לשאוב את פס הקול של הפוסט כרגע' };
      }
      const wavOut = path.join(vf.mediaCacheDir, `vfplay_${crypto.randomBytes(4).toString('hex')}.wav`);
      try {
        await execFileP(FFMPEG, ['-y', '-v', 'error', '-threads', '1', '-i', mediaPath, '-vn', '-af', 'volume=1.15', '-t', '420', '-ar', '8000', '-ac', '1', '-c:a', 'pcm_s16le', '-f', 'wav', wavOut], { timeout: 120000 });
        const wavBuf = fs.readFileSync(wavOut);
        const upName = 'vfm' + crypto.randomBytes(4).toString('hex');
        await upload(upName, wavBuf, Date.now() + 45000, s.d, 35000);
        const playRef = `f-${s.d}/${upName}`;
        const afterSpeech = formatPostForVoiceSpeech(post, vf.idx, vf.posts.length, { compactHint: true });
        const afterBuilt = await ttsUploadChain(s, afterSpeech, Date.now() + 25000, { voice: VOICE_BY[s.vc], pace: s.pace }, `vf_after_${s.n + 1}`);
        if (afterBuilt && afterBuilt.files) s.rFiles = [...(s.rFiles || []), ...afterBuilt.files];
        return { pending: { mode: 'voice_feed', cacheSlot: '', built: { chain: `${playRef}.${afterBuilt.chain}`, files: [] }, tail: '' }, text: afterSpeech };
      } finally {
        fs.rm(wavOut, { force: true }, () => {});
        if (isTempMedia) fs.rm(mediaPath, { force: true }, () => {});
      }
    }, 'מוריד ומשמיע כעת את פס הקול מתוך הפוסט');
    return await holdStep(s, null);
  }

  if (d === '5') {
    const post = vf.posts[vf.idx];
    if (!post) return await speakVoiceFeedPost(s, { compactHint: true });
    startJob(s, async t => {
      const files = [];
      const cached = vf.mediaCache.get(post.id);
      if (cached && cached.files) {
        for (const f of cached.files) {
          if (f.diskPath && fs.existsSync(f.diskPath)) {
            const b = fs.readFileSync(f.diskPath);
            files.push({ filename: f.filename, base64: b.toString('base64'), mimeType: f.mimeType });
            registerSessionFile(t, { filename: f.filename, kind: 'video', mimeType: f.mimeType, buffer: b, sourceUrl: post.pageUrl, title: clip(post.cleanSpeechText, 60) });
          }
        }
      }
      if (!files.length) {
        const mediaUrls = [...(post.videos || []), ...(post.audios || []), ...(post.photos || []).slice(0, 4)].filter(u => /^https?:\/\//i.test(u)).slice(0, 5);
        for (let i = 0; i < mediaUrls.length; i++) {
          let dl = await downloadDirectMediaFast(mediaUrls[i], 14 * 1024 * 1024, 20000).catch(() => null);
          if (!dl && SOCIAL_VIDEO_URL_RE.test(mediaUrls[i])) {
            dl = await resolveAndFetchSocialVideoFast({ pageUrl: mediaUrls[i], youtubeUrl: mediaUrls[i], title: post.cleanSpeechText }, '480', 14 * 1024 * 1024).catch(() => null);
          }
          if (dl && dl.buffer && dl.buffer.length > 512) {
            const fn = `${safeFileName((post.cleanSpeechText || 'post').slice(0, 40))}_${i + 1}.${dl.ext}`;
            files.push({ filename: fn, base64: dl.buffer.toString('base64'), mimeType: dl.mimeType });
            registerSessionFile(t, { filename: fn, kind: dl.mimeType.startsWith('image/') ? 'image' : 'video', mimeType: dl.mimeType, buffer: dl.buffer, sourceUrl: post.pageUrl, title: clip(post.cleanSpeechText, 60) });
          }
        }
      }
      const ctxMd = buildMediaPostContextMarkdown([{
        filename: files.map(x => x.filename).join(', ') || 'פוסט טקסט',
        title: clip(post.cleanSpeechText, 80) || post.channelLabel,
        source: post.channelLabel,
        postText: post.text || post.cleanSpeechText,
        postDateHe: post.publishedHe,
        pageUrl: post.pageUrl
      }]);
      const mailRes = await dispatchOrRequireEmailConfirmation(t, '', {
        subject: `פוסט ומדיה מ${post.channelLabel}: ${clip(post.cleanSpeechText, 70)}`,
        body: `${ctxMd}`,
        badgeText: `${post.channelLabel} • הערוץ הקולי`,
        files
      }, Date.now() + 25000);
      if (mailRes.status === 'caller_email_missing') {
        return { error: 'לא שמורה לך כתובת מייל עדיין. אמור לשיחה את כתובת המייל שלך כדי שאשמור ואשלח אליך.' };
      }
      if (t.pendingEmail) t.pendingEmail.returnMode = 'voice_feed';
      const confirmTxt = buildSystemEmailConfirmSpeech(t.pendingEmail);
      return { pending: await synthesizeReply(t, confirmTxt, Date.now() + 25000, 'email_confirm', ''), text: confirmTxt };
    }, 'מכין את הפוסט והמדיה שלו לשליחה למייל');
    return await holdStep(s, null);
  }

  if (d === '6') {
    const startBatch = Math.floor(vf.idx / 10) * 10;
    const batchPosts = vf.posts.slice(startBatch, startBatch + 10);
    const payload = buildVoiceFeedBatchEmailPayload(batchPosts, vf.name, { stampHe: nowIsraelInfo().humanHe });
    const tMock = createTurn(s, null);
    const mailRes = await dispatchOrRequireEmailConfirmation(tMock, '', payload, Date.now() + 20000);
    if (mailRes.status === 'caller_email_missing') {
      return await speakVoiceFeedPost(s, { compactHint: true, notice: 'עדיין אין לך כתובת מייל שמורה. חזור לנחום ב-9 ואמור את כתובתך' });
    }
    commitTurn(s, tMock);
    if (s.pendingEmail) s.pendingEmail.returnMode = 'voice_feed';
    return await speakAndReturn(s, buildSystemEmailConfirmSpeech(s.pendingEmail), Date.now() + 25000, 'email_confirm', '');
  }

  if (d === '7') {
    const batch = await fetchRotationBatch(vf, { batchSize: 10, webSearchFn: webFn });
    if (batch.added.length) {
      vf.idx = Math.max(0, vf.posts.length - batch.added.length);
      return await speakVoiceFeedPost(s, {
        compactHint: true,
        notice: `נטענו ${batch.added.length} פוסטים חדשים או ערוץ הבא במחזור`
      });
    }
    return await speakVoiceFeedPost(s, { compactHint: true, notice: 'אין כרגע פוסטים נוספים לטעינה' });
  }

  if (d === '8') {
    const feeds = (s.callerMem && Array.isArray(s.callerMem.voiceFeeds)) ? s.callerMem.voiceFeeds : [];
    if (feeds.length > 1) {
      vf.subMenu = 'switch_feed';
      const opts = feeds.slice(0, 7).map((f, i) => `ל${f.name} הקש ${i + 1}`).join(', ');
      return await speakAndReturn(s, `מעבר בין ערוצים קוליים שמורים: ${opts}. להמשך הפוסט הקודם הקש כל מקש אחר.`, Date.now() + 25000, 'voice_feed', '');
    }
    return await speakVoiceFeedPost(s, { compactHint: false });
  }

  if (d === '9') {
    return await askFor(s, 'מה תרצה לשאול את נחום או לבקש בקשר לפוסט הזה?');
  }

  return await speakVoiceFeedPost(s, { compactHint: true });
}

async function runVoiceSocialFeed(args, t, deadline) {
  const act = String(args.action || 'open').toLowerCase();
  const mem = t.ph ? await loadCallerMemory(t.ph) : (t.callerMem || null);
  const feeds = (mem && Array.isArray(mem.voiceFeeds)) ? mem.voiceFeeds : [];

  if (act === 'list') {
    return {
      status: 'ok',
      count: feeds.length,
      voice_feeds: feeds.map(f => ({ id: f.id, name: f.name, mode: f.mode, channels: (f.channels || []).map(c => `${c.platform}:${c.handle || c.label}`) }))
    };
  }

  if (act === 'delete') {
    if (!t.ph) return { error: 'מחיקת שגרת ערוץ קולי זמינה רק למספר מזוהה' };
    const qName = String(args.routine_name || args.channels || '').toLowerCase().trim();
    const r = await updateCallerMemory(t.ph, m => {
      const before = (m.voiceFeeds || []).length;
      m.voiceFeeds = (m.voiceFeeds || []).filter(f => !qName || !f.name.toLowerCase().includes(qName));
      return before - m.voiceFeeds.length;
    });
    t.callerMem = r.mem;
    return { status: r.result ? 'deleted' : 'not_found', remaining: (r.mem && r.mem.voiceFeeds || []).length };
  }

  let channels = args.channels ? parseChannelSpecs(args.channels, args.platform || 'telegram') : [];
  let targetFeed = null;
  if (!channels.length && args.routine_name) {
    const rLow = String(args.routine_name).toLowerCase();
    targetFeed = feeds.find(f => f.name.toLowerCase().includes(rLow));
    if (targetFeed) channels = targetFeed.channels || [];
  }
  if (!channels.length && feeds.length) {
    targetFeed = feeds[0];
    channels = targetFeed.channels || [];
  }
  if (!channels.length) {
    return { error: 'יש לציין לפחות שם ערוץ טלגרם, טוויטר או אינסטגרם לפתיחת הערוץ הקולי' };
  }

  const feedName = clip(args.routine_name || (targetFeed && targetFeed.name) || channels.map(c => c.label).slice(0, 3).join(', '), 60);
  const mode = args.rotation_mode === 'cycle' ? 'cycle' : 'merged';
  const spec = { id: (targetFeed && targetFeed.id) || newId('vf'), name: feedName, channels, mode };

  // שמירה קבועה בשגרות המתקשר + שיוך אפשרי לקיצור מקשים 1-8
  if ((act === 'save_routine' || args.shortcut_key || args.routine_name) && t.ph) {
    const r = await updateCallerMemory(t.ph, m => {
      m.voiceFeeds = [spec, ...(m.voiceFeeds || []).filter(f => f.name !== feedName)].slice(0, 12);
      const sk = String(args.shortcut_key || '').replace(/\D/g, '');
      if (/^[1-8]$/.test(sk)) {
        m.shortcuts = m.shortcuts || {};
        m.shortcuts[sk] = {
          label: `ערוץ קולי: ${feedName}`,
          prompt: `פתח את הערוץ הקולי "${feedName}"`,
          builtin: 'voice_feed_spec',
          voiceFeedSpec: spec,
          updatedAt: nowIsraelInfo().shortStamp
        };
      }
    });
    t.callerMem = r.mem;
    if (act === 'save_routine') {
      return {
        status: 'saved_routine',
        name: feedName,
        channels_count: channels.length,
        shortcut_key: args.shortcut_key || '',
        instruction_to_model: `אשר בקצרה ששגרת הערוץ הקולי "${feedName}" (${channels.length} ערוצים) נשמרה, והצע לפתוח אותה להאזנה מיד או דרך מקש ${args.shortcut_key || 8}.`
      };
    }
  }

  // הפעלה מיידית של הערוץ הקולי!
  t.transferToVoiceFeed = spec;
  return { status: 'opening_voice_feed', name: feedName, channels_count: channels.length };
}

function getEffectiveShortcuts(mem) {
  const sc = { ...((mem && mem.shortcuts) || {}) };
  // קיצור "תדריך בוקר אישי" מובנה ומוכן לשימוש מראש במקש 1 (אלא אם המתקשר החליף את 1, ואז זמין בכוכבית!)
  if (!sc['1'] || !sc['1'].prompt) {
    sc['1'] = { label: 'תדריך בוקר אישי', builtin: 'morning_briefing', prompt: '__MORNING_BRIEFING__' };
  }
  // קיצור מובנה במקש 6: ערוץ טלגרם ורשתות קולי (הקראת 10 פוסטים אחרונים ברצף + שגרות שמורות)
  if (!sc['6'] || !sc['6'].prompt) {
    sc['6'] = { label: 'ערוץ טלגרם ורשתות קולי', builtin: 'voice_feed', prompt: '__VOICE_FEED__' };
  }
  // קיצור "ניהול וביטול מעקבים קבועים (טלגרם ונושאים)" מובנה במקש 7 (אלא אם המתקשר החליף את 7, ואז זמין בסולמית!)
  if (!sc['7'] || !sc['7'].prompt) {
    sc['7'] = { label: 'ניהול וביטול מעקבי טלגרם ונושאים', builtin: 'social_follows', prompt: '__SOCIAL_FOLLOWS__' };
  }
  return sc;
}

async function enterSocialFollowsHub(s) {
  if (s.ph) s.callerMem = await loadCallerMemory(s.ph);
  const list = Array.isArray(s.callerMem && s.callerMem.socialFollows) ? s.callerMem.socialFollows : [];
  if (!list.length) {
    return await speakAndReturn(
      s,
      'שלוחת המעקבים הקבועים של נחום: אין לך כרגע מעקבים פעילים. להוספת מעקב קבוע אחרי ערוץ טלגרם או נושא בדיבור הקש 9, לחזרה לקיצורים הקש 0.',
      Date.now() + 30000,
      'social_follows',
      ''
    );
  }
  const spokenList = list.slice(0, 7).map((f, idx) => {
    const modeHe = f.notify === 'both' ? 'צנתוק ומייל' : (f.notify === 'email' ? 'מייל' : 'צנתוק');
    return `לביטול המעקב אחרי ${f.label} (${modeHe}) הקש ${idx + 1}`;
  }).join(', ');
  return await speakAndReturn(
    s,
    `יש לך ${list.length} מעקבים קבועים פעילים: ${spokenList}. להוספת מעקב חדש בדיבור הקש 9, לבדיקת עדכונים כעת הקש 8, לחזרה לקיצורים הקש 0.`,
    Date.now() + 35000,
    'social_follows',
    ''
  );
}

async function handleSocialFollowsKey(s, q) {
  const d = digitsOf(q[s.p]);
  if (d === '0') return await enterShortcutsHub(s);
  if (d === '9') {
    return await askFor(s, 'אמור אחרי איזה ערוץ טלגרם או נושא תרצה שאעקוב בקביעות, ואם תרצה לקבל התרעה בצנתוק, במייל, או בשניהם');
  }
  if (d === '8') {
    startJob(s, async t => {
      const dl = Date.now() + 45000;
      const res = await runFollowSocialTopic({ action: 'check_now' }, t, dl);
      let msg;
      if (res.error) msg = res.error;
      else if (!res.updates_found) msg = 'בדקתי כעת את כל המעקבים שלך ואין עדיין עדכונים חדשים.';
      else {
        const lines = res.updates.map(u => `ב${u.label}: ${u.count} חדשים, למשל ${u.latest.map(x => x.title).join(', ')}`).join('. ');
        msg = `נמצאו עדכונים חדשים במעקבים שלך: ${lines}.`;
      }
      return { pending: await synthesizeReply(t, `${msg} לחזרה לתפריט הקיצורים הקש 0.`, dl, 'social_follows', ''), text: msg };
    }, 'בודק כעת עדכונים חדשים במעקבים הקבועים שלך');
    return await holdStep(s, null);
  }
  const idx = /^[1-7]$/.test(d) ? parseInt(d, 10) - 1 : -1;
  if (idx >= 0 && s.ph) {
    s.callerMem = await loadCallerMemory(s.ph);
    const list = Array.isArray(s.callerMem && s.callerMem.socialFollows) ? s.callerMem.socialFollows : [];
    const target = list[idx];
    if (target) {
      const res = await runFollowSocialTopic({ action: 'remove', follow_id: target.id }, s, Date.now() + 15000);
      const reply = res.status === 'removed'
        ? `המעקב אחרי ${target.label} בוטל והוסר בהצלחה. ${res.remaining_count ? `נשארו ${res.remaining_count} מעקבים פעילים.` : 'אין עוד מעקבים פעילים.'} להוספת מעקב חדש הקש 9, לחזרה לקיצורים הקש 0.`
        : 'לא הצלחתי לבטל את המעקב כעת. לחזרה הקש 0.';
      return await speakAndReturn(s, reply, Date.now() + 25000, 'social_follows', '');
    }
  }
  return await enterSocialFollowsHub(s);
}

async function enterShortcutsHub(s) {
  if (s.ph) s.callerMem = await loadCallerMemory(s.ph);
  const sc = getEffectiveShortcuts(s.callerMem);
  const keys = Object.keys(sc).filter(k => /^[1-8]$/.test(k) && sc[k] && (sc[k].prompt || (sc[k].steps && sc[k].steps.length))).sort();
  const itemsText = keys.map(k => {
    const item = sc[k];
    const stepTag = Array.isArray(item.steps) && item.steps.length > 1 ? ` (שגרה של ${item.steps.length} צעדים)` : '';
    return `ל${item.label || item.prompt}${stepTag} הקש ${k}`;
  }).join(', ');
  return await speakAndReturn(
    s,
    `שלוחת הקיצורים והשגרות של נחום: ${itemsText}. להגדרת קיצור או שגרה מרובת צעדים בדיבור הקש 9, לחזרה לתפריט הקש 0.`,
    Date.now() + 35000,
    'shortcuts',
    ''
  );
}

async function handleShortcutsKey(s, q) {
  const d = digitsOf(q[s.p]);
  if (d === '0') return await tapAny(s, MENU, null);
  if (s.ph) s.callerMem = await loadCallerMemory(s.ph);
  const sc = getEffectiveShortcuts(s.callerMem);

  if (d === '9') {
    return await askFor(s, 'אמור איזה מקש מ-1 עד 8 תרצה להגדיר ומה השגרה תבצע. אפשר גם כמה פעולות יחד, למשל קיצור 2 תבדוק תחנה 61518 וגם מזג אוויר וגם שער הדולר');
  }
  const picked = /^[1-8]$/.test(d) ? sc[d] : null;
  if (picked && picked.builtin === 'social_follows') {
    return await enterSocialFollowsHub(s);
  }
  if (picked && (picked.builtin === 'voice_feed' || picked.builtin === 'voice_feed_spec')) {
    return await enterVoiceFeed(s, picked.voiceFeedSpec || {}, Date.now() + 30000);
  }
  if (d === '*' || (picked && picked.builtin === 'morning_briefing')) {
    startJob(s, async t => {
      const dl = Date.now() + 50000;
      const speech = await buildMorningBriefingSpeech(t);
      return { pending: await synthesizeReply(t, speech, dl, 'ans', ''), text: speech };
    }, 'מכין עבורך כעת את תדריך הבוקר האישי');
    return await holdStep(s, null);
  }
  if (picked && (picked.prompt || (Array.isArray(picked.steps) && picked.steps.length))) {
    const macroPrompt = Array.isArray(picked.steps) && picked.steps.length > 1
      ? `הפעל שגרה מרובת-צעדים בשם "${picked.label || 'שגרה אישית'}". בצע את כל השלבים הבאים במקביל או ברצף וסכם הכל לתשובה אחת מסודרת וברורה: ${picked.steps.map((st, i) => `שלב ${i + 1}: ${st}`).join(' | ')}`
      : picked.prompt;
    return await runTurn(s, q, macroPrompt);
  }
  if (/^[1-8]$/.test(d)) {
    return await speakAndReturn(
      s,
      `במקש ${d} עדיין לא שמור קיצור. להוספת קיצור או שגרה מרובת צעדים בדיבור הקש 9, לחזרה הקש 0.`,
      Date.now() + 25000,
      'shortcuts',
      ''
    );
  }
  return await tapAny(s, MENU, null);
}

// ============================================================================
// חזרה למקום האחרון בשלוחה הראשית בלבד (/resume -> שלוחה 2 בראשי /) + פתיחת שיחה
// ============================================================================
const pendingChatResume = new Map();

function describeLastActivity(mem) {
  if (!mem) return '';
  const act = mem.lastActivity && typeof mem.lastActivity === 'object' ? mem.lastActivity : null;
  if (act) {
    if (act.type === 'radio' && act.stationSub) {
      const st = LIVE_RADIO_STATIONS.find(x => x.sub === act.stationSub);
      const stName = (st && st.name) || act.stationName || 'השידור החי';
      return `השידור של ${clip(stName, 45)}`;
    }
    if (act.type === 'media') {
      const entry = (mem.library || []).find(e => e.id === act.entryId) || lastPlayedEntry(mem);
      if (entry) return `ההשמעה ${clip(entry.title, 55)}`;
    }
    if (act.type === 'chat') {
      const conv = (mem.conversations || []).find(c => c.id === act.convId) || (mem.conversations && mem.conversations[0]);
      if (conv) return `השיחה בנושא ${clip(conv.title, 50)}`;
    }
  }
  const playing = lastPlayedEntry(mem);
  const conv = mem.conversations && mem.conversations[0];
  const pMs = playing ? (playing.lastPlayedMs || playing.savedMs || 0) : 0;
  const cMs = conv ? (conv.updatedMs || 0) : 0;
  if (playing && pMs >= cMs) return `ההשמעה ${clip(playing.title, 55)}`;
  if (conv && Date.now() - cMs < 24 * 3600000) return `השיחה בנושא ${clip(conv.title, 50)}`;
  return '';
}

// שלוחת API ייעודית למקש 2 בשלוחה הראשית לגמרי של הקו (/): חזרה מיידית למקום האחרון תמיד!
async function handleRootResume(req, res) {
  const q = { ...req.query, ...req.body };
  res.type('text/plain');
  if (q.hangup === 'yes') return res.send('noop=bye');
  const ph = phoneOf(q);
  const clipTarget = { d: '/' + CHAT_EXT };
  const mem = ph ? await loadCallerMemory(ph).catch(() => null) : null;
  if (!mem) {
    const ref = await sysClip(clipTarget, 'שלום, כאן נחום. עדיין אין מקום אחרון שמור, מעביר אותך לשיחה');
    return res.send(`id_list_message=${ref}&go_to_folder=/${CHAT_EXT}`);
  }

  const act = mem.lastActivity && typeof mem.lastActivity === 'object' ? mem.lastActivity : null;

  // 1. רדיו / ערוץ חדשות חי אחרון
  if (act && act.type === 'radio' && act.stationSub) {
    const st = LIVE_RADIO_STATIONS.find(x => x.sub === act.stationSub);
    if (st && LIVE_STREAM_EXT) {
      ensureStationStreamer(st);
      if (ph) {
        pendingRadioTarget.set(ph, {
          station: st.sub,
          view: act.view || (st.category === 'tv' ? 'tv' : 'radio'),
          at: Date.now()
        });
      }
      const ref = await sysClip(clipTarget, `חוזר לשידור של ${st.name}`);
      return res.send(`id_list_message=${ref}&go_to_folder=/${LIVE_STREAM_EXT}`);
    }
  }

  // 2. השמעת קובץ שמע אחרונה (מהנקודה המדויקת!)
  if (act && act.type === 'media') {
    const entry = (mem.library || []).find(e => e.id === act.entryId) || lastPlayedEntry(mem);
    if (entry && entry.dir) {
      const pos = entry.resume || entry.bookmark || null;
      const ref = await sysClip(clipTarget, `ממשיך את ההשמעה ${clip(entry.title, 50)}`);
      return res.send(pos && pos.ms > 0
        ? `id_list_message=${ref}&go_to_folder_and_play=${entry.dir},${pos.file || '000'},${pos.ms}`
        : `id_list_message=${ref}&go_to_folder=${entry.dir}`);
    }
  }

  // 3. שיחה אחרונה עם נחום
  if (act && act.type === 'chat') {
    const conv = (mem.conversations || []).find(c => c.id === act.convId) || (mem.conversations && mem.conversations[0]);
    if (conv) {
      if (ph) pendingChatResume.set(ph, { convId: conv.id, title: conv.title, at: Date.now() });
      return res.send(`go_to_folder=/${CHAT_EXT}`);
    }
  }

  // 4. חלופה אוטומטית לפי הפעילות העדכנית ביותר (שמע מול שיחה)
  const playing = lastPlayedEntry(mem);
  const conv = mem.conversations && mem.conversations[0];
  const pMs = playing ? (playing.lastPlayedMs || playing.savedMs || 0) : 0;
  const cMs = conv ? (conv.updatedMs || 0) : 0;
  if (playing && playing.dir && pMs >= cMs) {
    const pos = playing.resume || playing.bookmark || null;
    const ref = await sysClip(clipTarget, `ממשיך את ההשמעה ${clip(playing.title, 50)}`);
    return res.send(pos && pos.ms > 0
      ? `id_list_message=${ref}&go_to_folder_and_play=${playing.dir},${pos.file || '000'},${pos.ms}`
      : `id_list_message=${ref}&go_to_folder=${playing.dir}`);
  }
  if (conv) {
    if (ph) pendingChatResume.set(ph, { convId: conv.id, title: conv.title, at: Date.now() });
    return res.send(`go_to_folder=/${CHAT_EXT}`);
  }
  const ref = await sysClip(clipTarget, 'עדיין אין מקום אחרון שמור, מעביר אותך לשיחה עם נחום');
  return res.send(`id_list_message=${ref}&go_to_folder=/${CHAT_EXT}`);
}

async function resumeLastPlace(s) {
  if (s.ph) s.callerMem = await loadCallerMemory(s.ph);
  const mem = s.callerMem;
  if (!mem) return await tapAny(s, 'אין עדיין מקום אחרון שמור');

  const act = mem.lastActivity && typeof mem.lastActivity === 'object' ? mem.lastActivity : null;

  if (act && act.type === 'radio' && act.stationSub) {
    const st = LIVE_RADIO_STATIONS.find(x => x.sub === act.stationSub);
    if (st && LIVE_STREAM_EXT) {
      ensureStationStreamer(st);
      if (s.ph) {
        pendingRadioTarget.set(s.ph, {
          station: st.sub,
          view: act.view || (st.category === 'tv' ? 'tv' : 'radio'),
          at: Date.now()
        });
      }
      s.inOtherExt = true;
      const ref = await sysClip(s, `חוזר לשידור של ${st.name}`);
      return `id_list_message=${ref}&go_to_folder=/${LIVE_STREAM_EXT}`;
    }
  }
  if (act && act.type === 'media') {
    const entry = (mem.library || []).find(e => e.id === act.entryId) || lastPlayedEntry(mem);
    if (entry) return await startDirectPlay(s, entry, entry.resume || entry.bookmark || null);
  }
  if (act && act.type === 'chat') {
    const conv = (mem.conversations || []).find(c => c.id === act.convId) || (mem.conversations && mem.conversations[0]);
    if (conv) {
      s.convId = conv.id;
      s.h = historyFromConversation(conv);
      return await tapAny(s, `חוזרים לשיחה האחרונה בנושא ${clip(conv.title, 55)}`);
    }
  }
  const playing = lastPlayedEntry(mem);
  const conv = mem.conversations && mem.conversations[0];
  const pMs = playing ? (playing.lastPlayedMs || playing.savedMs || 0) : 0;
  const cMs = conv ? (conv.updatedMs || 0) : 0;
  if (playing && pMs >= cMs) return await startDirectPlay(s, playing, playing.resume || playing.bookmark || null);
  if (conv) {
    s.convId = conv.id;
    s.h = historyFromConversation(conv);
    return await tapAny(s, `חוזרים לשיחה האחרונה בנושא ${clip(conv.title, 55)}`);
  }
  return await tapAny(s, 'אין עדיין מקום אחרון שמור');
}

async function greet(s) {
  const mem = s.callerMem;
  if (s.resumeTitle) {
    const title = s.resumeTitle;
    s.resumeTitle = '';
    return await tapAny(s, `שלום, כאן נחום. ממשיכים את השיחה בנושא ${title}`, MENU);
  }
  const task = mem && (mem.completedBgTasks || []).find(x => !x.heard);
  if (task) {
    s.pendingCompletedBg = task;
    const failed = task.ok === false;
    return await speakAndReturn(
      s,
      `${s.g} ${failed ? 'המשימה ברקע בנושא ' + task.title + ' לא הושלמה במלואה' : 'סיימתי עבורך ברקע את המשימה בנושא ' + task.title}. לשמיעת ${failed ? 'הפרטים' : 'התוצאה'} ולהמשך אותה שיחה הקש 1, לשיחה חדשה 2.`,
      Date.now() + 35000, 'bg_resume', ''
    );
  }

  const options = [];
  const firedRem = mem && (mem.reminders || []).find(r => r.fired && !r.heard);
  if (firedRem) {
    options.push(`תזכורת שביקשת: ${firedRem.text}`);
    updateCallerMemory(s.ph, m => {
      const x = (m.reminders || []).find(y => y.id === firedRem.id);
      if (x) x.heard = true;
    }).catch(() => {});
  }
  const playing = lastPlayedEntry(mem);
  if (playing) options.push(`להמשך ההאזנה ל${clip(playing.title, 60)} הקש 3`);
  const conv = mem && mem.conversations && mem.conversations[0];
  if (conv && Date.now() - (conv.updatedMs || 0) < 24 * 3600000) options.push('להמשך השיחה האחרונה הקש 4');
  const alert = mem && mem.alerts && mem.alerts[0];
  if (alert) options.push(`יצא שיר חדש של ${alert.artist}: ${clip(alert.item.title, 70)}. להשמעה הקש 7`);

  const opening = await sysClip(s, joinGreeting(s.g));
  if (!options.length) return menuRead(s, opening);
  return menuRead(s, opening + '.' + await sysClip(s, options.join(', ')));
}

async function offerCompletedBgOnReturn(s) {
  if (s.ph) s.callerMem = await loadCallerMemory(s.ph);
  const task = s.callerMem && (s.callerMem.completedBgTasks || []).find(x => !x.heard);
  if (task) {
    s.pendingCompletedBg = task;
    const failed = task.ok === false;
    return await speakAndReturn(
      s,
      `חזרת אליי. ${failed ? 'המשימה ברקע בנושא ' + task.title + ' לא הושלמה במלואה' : 'סיימתי עבורך ברקע את המשימה בנושא ' + task.title}. לשמיעת ${failed ? 'הפרטים' : 'התוצאה'} או הפעלה הקש 1, להמשך רגיל הקש 2.`,
      Date.now() + 35000, 'bg_resume', ''
    );
  }
  return null;
}

async function returnFromPlayer(s) {
  const was = s.inPlayer || {};
  s.inPlayer = null;
  const bgPrompt = await offerCompletedBgOnReturn(s);
  if (bgPrompt && (!was.entryId || was.entryId !== (s.pendingCompletedBg && s.pendingCompletedBg.itemId))) {
    return bgPrompt;
  }
  s.pendingCompletedBg = null;
  if (was.returnToVoiceFeed && s.voiceFeed) {
    return await speakVoiceFeedPost(s, { compactHint: true });
  }
  if (was.live) {
    if (s.pendingBgNotice) {
      const notice = s.pendingBgNotice;
      s.pendingBgNotice = '';
      return await speakAndReturn(s, `${notice}. ${MENU}`, Date.now() + 25000, 'ans', '');
    }
    return await tapAny(s, 'חזרת אליי');
  }
  return menuRead(s, await sysClip(s, BACK_FROM_PLAYER));
}

async function handleBgResume(s, q) {
  const d = digitsOf(q[s.p]);
  const task = s.pendingCompletedBg;
  s.pendingCompletedBg = null;
  if (task && (d === '1' || d === '2')) {
    updateCallerMemory(s.ph, mem => {
      const x = mem.completedBgTasks.find(y => y.id === task.id);
      if (x) x.heard = true;
    }).catch(() => {});
  }
  if (d !== '1' || !task) return await tapAny(s, s.g, MENU_OPEN);

  const conv = s.callerMem && s.callerMem.conversations.find(c => c.id === task.originConvId);
  if (conv) { s.convId = conv.id; s.h = historyFromConversation(conv); }
  const ready = task.itemId && s.callerMem && s.callerMem.library.find(e => e.id === task.itemId);
  if (ready) return await startDirectPlay(s, ready, ready.resume);
  const email = bgPendingEmails[task.id];
  if (email) {
    delete bgPendingEmails[task.id];
    s.pendingEmail = email;
    s.awaitingEmailConfirm = true;
    return await speakAndReturn(s, `${task.resultSpeech} כתובת המייל לאישור: ${email.spelled}. לאישור ושליחה הקש 1, לתיקון 2, לביטול 0.`, Date.now() + 55000, 'email_confirm', '');
  }
  return await speakAndReturn(s, `בנושא ${task.title}: ${task.resultSpeech} להמשך אותה שיחה הקש 1 להקלטה או 2 להקלדה.`, Date.now() + 55000, 'ans', '');
}

// ============================================================================
// מוקד חדשות מקיף (מקש 5):
// - ראשי + הרחבה (3): חדשות ישראל ועולם מפורטות ללא הטיה טכנולוגית ואפס ספורט!
// - מקש 8: חדשות טכנולוגיה ובינה מלאכותית (AI & Tech)
// - מקש 9: חדשות פיננסים, כלכלה ושוק ההון
// ============================================================================
let newsBriefCache = { at: 0, mainSpeech: '', moreSpeech: '' };
let aiNewsBriefCache = { at: 0, speech: '' };
let financeNewsCache = { at: 0, speech: '' };

const SPORTS_FILTER_RE = /(?:^|[\s"'״׳,.\-\/()])(ספורט|כדורגל|כדורסל|כדוריד|כדורעף|טניס|ג'ודו|ג׳ודו|שחייה תחרותית|אגרוף|פורמולה\s*1|ליגת\s+העל|ליגת\s+האלופות|ליגה\s+לאומית|הליגה\s+האירופית|יורוליג|יורוקאפ|מונדיאל|אליפות\s+אירופה|גביע\s+המדינה|גביע\s+הטוטו|מכבי\s+(?:חיפה|תל\s*אביב|נתניה|פתח\s*תקווה)|הפועל\s+(?:באר\s*שבע|תל\s*אביב|ירושלים|חיפה|חולון)|בית["״׳']?ר\s+ירושלים|בני\s+סכנין|עירוני\s+קריית\s+שמונה|המאמן|החלוץ|הקשר|השוער|הבלם|פנדל|כרטיס\s+אדום|שער\s+ניצחון|מחצית\s+ראשונה|דרבי|אצטדיון\s+(?:בלומפילד|סמי\s+עופר|טדי)|(?:nba|wnba|nfl|nhl|mlb|fifa|uefa|premier\s+league|la\s+liga|champions\s+league|euroleague|formula\s*1|wimbledon|roland\s+garros|football|soccer|basketball|tennis\s+open))(?=$|[\s"'״׳,.\-\/()!?:;])/i;
const SPORTS_URL_RE = /(\/sport[s]?\/|one\.co\.il|sport5\.co\.il|walla\.co\.il\/category\/3|ynet\.co\.il\/sport|maariv\.co\.il\/sport)/i;

function isSportsArticle(art) {
  if (!art) return false;
  if (art.link && SPORTS_URL_RE.test(art.link)) return true;
  const hay = `${art.category || ''} ${art.title || ''} ${art.desc || ''}`;
  return SPORTS_FILTER_RE.test(hay);
}

function cleanNewsDescription(raw) {
  return stripHtml(raw || '')
    .replace(/הפוסט\s+.*?\s+הופיע\s+ראשון\s+ב.*$/i, '')
    .replace(/לכתבה המלאה.*$/i, '')
    .replace(/קרא(?:ו)? עוד.*$/i, '')
    .replace(/צפו ב(?:סרטון|תיעוד).*$/i, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function parseRssOrAtomFeed(xml, sourceName, topic = 'general', maxItems = 12) {
  const out = [];
  const rssItems = [...String(xml || '').matchAll(/<item\b[^>]*>([\s\S]*?)<\/item>/gi)];
  const atomEntries = rssItems.length ? [] : [...String(xml || '').matchAll(/<entry\b[^>]*>([\s\S]*?)<\/entry>/gi)];
  const blocks = (rssItems.length ? rssItems : atomEntries).slice(0, maxItems);
  for (const m of blocks) {
    const block = m[1];
    const title = stripHtml((/<title[^>]*>([\s\S]*?)<\/title>/i.exec(block) || [])[1] || '').replace(/\s+/g, ' ').trim();
    const descRaw = (/<(?:description|summary|content:encoded|content)[^>]*>([\s\S]*?)<\/(?:description|summary|content:encoded|content)>/i.exec(block) || [])[1] || '';
    const desc = cleanNewsDescription(descRaw).slice(0, 420);
    const pubRaw = stripHtml((/<(?:pubDate|published|updated)[^>]*>([\s\S]*?)<\/(?:pubDate|published|updated)>/i.exec(block) || [])[1] || '');
    const linkMatch = /<link[^>]+href=["']([^"']+)["']/i.exec(block) || /<link[^>]*>([\s\S]*?)<\/link>/i.exec(block);
    const link = stripHtml((linkMatch && linkMatch[1]) || '').trim();
    const cats = [...block.matchAll(/<category[^>]*>([\s\S]*?)<\/category>/gi)].map(c => stripHtml(c[1])).join(' ');
    const ms = pubRaw ? (Date.parse(pubRaw) || 0) : 0;
    const art = { source: sourceName, topic, title, desc, link, category: cats, ms, hhmm: ms ? fmtTimeIL(ms) : '' };
    if (title && title.length >= 10 && !isSportsArticle(art)) {
      out.push(art);
    }
  }
  return out;
}

function dedupeNewsArticles(raw, limit = 28) {
  const deduped = [];
  const seenSets = [];
  for (const art of raw) {
    if (isSportsArticle(art)) continue;
    const words = new Set(art.title.toLowerCase().replace(/[^\u0590-\u05FFa-z0-9\s]/g, ' ').split(/\s+/).filter(w => w.length >= 3));
    let isDup = false;
    for (const prev of seenSets) {
      let overlap = 0;
      for (const w of words) if (prev.has(w)) overlap++;
      if (overlap >= Math.max(3, Math.ceil(Math.min(words.size, prev.size) * 0.52))) { isDup = true; break; }
    }
    if (isDup) continue;
    seenSets.push(words);
    deduped.push(art);
    if (deduped.length >= limit) break;
  }
  return deduped;
}

// חדשות ישראל כלליות, ביטחון, פוליטיקה, פנים וחוץ — מאומתים HTTP 200, ללא הטיה טכנולוגית וללא ספורט
const GENERAL_NEWS_FEEDS = [
  { name: 'Ynet', topic: 'general', url: 'https://www.ynet.co.il/Integration/StoryRss2.xml' },
  { name: 'N12', topic: 'general', url: 'https://rcs.mako.co.il/rss/31750a2610f26110VgnVCM1000005201000aRCRD.xml' },
  { name: 'וואלה', topic: 'general', url: 'https://rss.walla.co.il/feed/1?type=main' },
  { name: 'מעריב', topic: 'general', url: 'https://www.maariv.co.il/Rss/RssFeedsAllNews' },
  { name: 'ערוץ 7', topic: 'general', url: 'https://www.inn.co.il/Rss.aspx' },
  { name: 'קול חי', topic: 'general', url: 'https://www.93fm.co.il/feed/' },
  { name: 'אמס', topic: 'general', url: 'https://www.emess.co.il/feed' },
  { name: 'בחדרי חרדים', topic: 'general', url: 'https://www.bhol.co.il/rss/index.xml' },
  { name: 'JDN', topic: 'general', url: 'https://www.jdn.co.il/feed/' }
];

// מקש 8: טכנולוגיה ובינה מלאכותית (AI & Tech)
const AI_TECH_FEEDS = [
  { name: 'גיקטיים', topic: 'ai_tech', url: 'https://www.geektime.co.il/feed/' },
  { name: 'Ynet דיגיטל', topic: 'ai_tech', url: 'https://www.ynet.co.il/Integration/StoryRss544.xml' },
  { name: 'N12 דיגיטל', topic: 'ai_tech', url: 'https://rcs.mako.co.il/rss/cd0c4e8fc83b8310VgnVCM2000002a0c10acRCRD.xml' },
  { name: 'TechCrunch AI', topic: 'ai_tech', url: 'https://techcrunch.com/category/artificial-intelligence/feed/' },
  { name: 'VentureBeat AI', topic: 'ai_tech', url: 'https://venturebeat.com/category/ai/feed/' },
  { name: 'Google AI Blog', topic: 'ai_tech', url: 'https://blog.google/technology/ai/rss/' },
  { name: 'HuggingFace Blog', topic: 'ai_tech', url: 'https://huggingface.co/blog/feed.xml' },
  { name: 'The Verge', topic: 'ai_tech', url: 'https://www.theverge.com/rss/index.xml' },
  { name: 'Ars Technica', topic: 'ai_tech', url: 'https://feeds.arstechnica.com/arstechnica/index' },
  { name: 'Hacker News', topic: 'ai_tech', url: 'https://hnrss.org/frontpage' }
];

// מקש 9: פיננסים, כלכלה, שוק ההון, בורסה ונדל"ן — מאומתים HTTP 200
const FINANCE_NEWS_FEEDS = [
  { name: 'גלובס ראשי', topic: 'finance', url: 'https://www.globes.co.il/webservice/rss/rssfeeder.asmx/FeederNode?iID=2' },
  { name: 'גלובס שוק ההון', topic: 'finance', url: 'https://www.globes.co.il/webservice/rss/rssfeeder.asmx/FeederNode?iID=585' },
  { name: 'גלובס נדל"ן', topic: 'finance', url: 'https://www.globes.co.il/webservice/rss/rssfeeder.asmx/FeederNode?iID=607' },
  { name: 'Ynet כלכלה', topic: 'finance', url: 'https://www.ynet.co.il/Integration/StoryRss6.xml' },
  { name: 'וואלה כסף', topic: 'finance', url: 'https://rss.walla.co.il/feed/3?type=main' },
  { name: 'מעריב עסקים', topic: 'finance', url: 'https://www.maariv.co.il/Rss/RssFeedsAsakim' },
  { name: 'Ice כלכלה', topic: 'finance', url: 'https://www.ice.co.il/rss' }
];

async function fetchFeedsBatch(feeds, maxPerFeed = 9) {
  const results = await Promise.allSettled(feeds.map(async f => {
    const r = await safeFetch(f.url, { timeoutMs: 6500 });
    if (!r.ok) return [];
    const xml = await readTextLimited(r, 1024 * 1024);
    return parseRssOrAtomFeed(xml, f.name, f.topic, maxPerFeed);
  }));
  const bySource = [];
  for (const res of results) {
    if (res.status === 'fulfilled' && Array.isArray(res.value) && res.value.length) {
      bySource.push(res.value);
    }
  }
  // ערבוב הוגן בין מקורות כך שכל אתרי החדשות בישראל יקבלו ייצוג מאוזן
  const interleaved = [];
  const maxLen = bySource.reduce((mx, arr) => Math.max(mx, arr.length), 0);
  for (let i = 0; i < maxLen; i++) {
    const round = [];
    for (const arr of bySource) {
      if (arr[i]) round.push(arr[i]);
    }
    round.sort((a, b) => (b.ms || 0) - (a.ms || 0) || (b.desc.length - a.desc.length));
    interleaved.push(...round);
  }
  return interleaved;
}

async function fetchComprehensiveNewsArticles(limit = 28) {
  const raw = await fetchFeedsBatch(GENERAL_NEWS_FEEDS, 9);
  return dedupeNewsArticles(raw, limit);
}

const NEWS_HUB_TAIL_MAIN = ' להרחבת חדשות ישראל והעולם הקש 3, לחדשות טכנולוגיה ובינה מלאכותית AI הקש 8, לחדשות פיננסים כלכלה ושוק ההון הקש 9, למהדורת השעה של כאן רשת ב הקש 1, לגלי צהל הקש 2, לערוצי החדשות בשידור חי הקש 4, לרענון הקש 5, לתחזית מזג האוויר הקש 6, ולחזרה לשיחה הקש 0.';
const NEWS_HUB_TAIL_SUB = ' להרחבת חדשות ישראל הקש 3, לטכנולוגיה ו-AI הקש 8, לפיננסים וכלכלה הקש 9, למהדורת כאן רשת ב הקש 1, לגלי צהל הקש 2, לערוצי החדשות חי הקש 4, לרענון הקש 5, למזג האוויר הקש 6, ולחזרה לשיחה הקש 0.';

async function fetchComprehensiveNewsBriefing(forceRefresh = false) {
  if (!forceRefresh && newsBriefCache.mainSpeech && Date.now() - newsBriefCache.at < 180000) {
    return newsBriefCache;
  }
  const articles = await fetchComprehensiveNewsArticles(28);
  let mainBody = '';
  let moreBody = '';

  if (articles.length && KEYS.length) {
    try {
      const digestInput = articles.map((a, i) =>
        `[${i + 1}] (${a.source}${a.hhmm ? ' | ' + a.hhmm : ''}) כותרת: ${a.title}\nפירוט: ${a.desc || 'אין תקציר נוסף'}`
      ).join('\n\n');
      const prompt = [
        `אתה עורך ומגיש מהדורת חדשות ישראל מרכזית, מפורטת ומאוזנת בעברית. השעה כעת בישראל: ${nowIsraelInfo().humanHe}.`,
        'כללי ברזל:',
        '1. התמקד באופן רחב ומעמיק בחדשות ישראל המרכזיות: ביטחון וצה"ל, מדיניות וחוץ, פוליטיקה וכנסת, חברה, פנים, משפט, עורף ואירועי עולם בולטים.',
        '2. אל תטה את המהדורה לטכנולוגיה או להייטק (לטכנולוגיה ו-AI יש שלוחה נפרדת במקש 8, ולפיננסים שלוחה נפרדת במקש 9).',
        '3. לעולם אל תכלול שום ידיעת ספורט (לא כדורגל, לא כדורסל, לא ליגות, לא משחקים).',
        '4. אל תקריא כותרות שטחיות או טיזרים קצרים — לכל ידיעה תן 3 עד 4 משפטים עשירים ומפורטים עם שמות, מקומות, מספרים, ציטוטים, רקע והתפתחויות.',
        'החזר שני חלקים מדויקים בפורמט הבא בלבד (עברית מדוברת טבעית להשמעה בקו טלפון, בלי מרקדאון, בלי כוכביות, בלי אימוג׳ים):',
        '===MAIN===',
        'מהדורה ראשית מפורטת של 8 עד 10 ידיעות מרכזיות מחדשות ישראל והעולם (לכל ידיעה 3-4 משפטים מלאים וברורים).',
        '===MORE===',
        'הרחבת עומק של 7 עד 9 ידיעות ישראליות ובינלאומיות נוספות מהרשימה שטרם הוקראו — מפורטות ועשירות, אפס ספורט.',
        '',
        digestInput
      ].join('\n');
      const r = await textGen({ contents: [{ role: 'user', parts: [{ text: prompt }] }] }, Date.now() + 20000, 'minimal');
      const txt = responseText(r);
      const m = /===MAIN===([\s\S]*?)===MORE===([\s\S]*)/i.exec(txt);
      if (m) {
        mainBody = m[1].replace(/[*#_\[\]]/g, '').replace(/\s+/g, ' ').trim();
        moreBody = m[2].replace(/[*#_\[\]]/g, '').replace(/\s+/g, ' ').trim();
      } else if (txt && txt.length > 80) {
        mainBody = txt.replace(/===.*?===/g, '').replace(/[*#_\[\]]/g, '').replace(/\s+/g, ' ').trim();
      }
    } catch (e) {
      console.warn('news AI synthesis fallback:', e.message);
    }
  }

  if (!mainBody && articles.length) {
    mainBody = 'מהדורת חדשות ישראל המפורטת: ' + articles.slice(0, 10).map((a, i) =>
      `ידיעה ${i + 1}: ${a.title}.${a.desc && a.desc !== a.title ? ' ' + a.desc : ''}`
    ).join(' ');
    moreBody = articles.length > 10
      ? 'הרחבת חדשות ישראל והעולם: ' + articles.slice(10, 19).map((a, i) => `ידיעה ${i + 11}: ${a.title}.${a.desc ? ' ' + a.desc : ''}`).join(' ')
      : 'אין כרגע ידיעות נוספות מעבר למהדורה המרכזית.';
  } else if (!mainBody) {
    try {
      const feed = await fetchShowEpisodes('https://www.spreaker.com/show/6095076/episodes/feed', 3);
      const items = (feed.headlines || []).slice(0, 4).map((h, i) => `עדכון ${i + 1}: ${h.title}.`);
      mainBody = items.length ? `כותרות כאן חדשות: ${items.join(' ')}` : '';
    } catch (e) {}
  }

  if (!mainBody) {
    mainBody = 'לא הצלחתי לטעון כתבות כתובות כרגע, אך ניתן להאזין למהדורות השעה המוקלטות, לטכנולוגיה ו-AI במקש 8 או לפיננסים במקש 9.';
  }
  if (!moreBody) {
    moreBody = articles.length > 10
      ? 'הרחבת חדשות ישראל והעולם: ' + articles.slice(10, 19).map((a, i) => `ידיעה ${i + 11}: ${a.title}.${a.desc ? ' ' + a.desc : ''}`).join(' ')
      : 'כל הידיעות המרכזיות כבר הוקראו. ניתן לשמוע טכנולוגיה ו-AI במקש 8 או פיננסים וכלכלה במקש 9.';
  }

  const res = {
    at: Date.now(),
    mainSpeech: mainBody + NEWS_HUB_TAIL_MAIN,
    moreSpeech: moreBody + NEWS_HUB_TAIL_SUB
  };
  if (articles.length) newsBriefCache = res;
  return res;
}

async function fetchAiTechNewsBriefing(forceRefresh = false) {
  if (!forceRefresh && aiNewsBriefCache.speech && Date.now() - aiNewsBriefCache.at < 240000) {
    return aiNewsBriefCache.speech;
  }
  const raw = await fetchFeedsBatch(AI_TECH_FEEDS, 7);
  const articles = dedupeNewsArticles(raw, 20);
  let body = '';
  if (articles.length && KEYS.length) {
    try {
      const input = articles.map((a, i) =>
        `[${i + 1}] (${a.source}${a.hhmm ? ' | ' + a.hhmm : ''}) ${a.title}\n${a.desc || ''}`
      ).join('\n\n');
      const prompt = [
        `אתה עורך ומגיש מהדורת "חדשות טכנולוגיה ובינה מלאכותית (AI & Tech)" מקיפה ומקצועית בעברית. השעה כעת בישראל: ${nowIsraelInfo().humanHe}.`,
        'תרגם, סכם והסבר בעברית מדוברת צלולה וזורמת את 8 עד 10 הידיעות הכי חדשות וחשובות בתחום ה-AI, מודלי שפה חדשים (Google, OpenAI, Anthropic, Meta, xAI, קוד פתוח), הייטק ישראלי, סייבר, חומרה וסטארטאפים.',
        'לכל ידיעה תן 2-3 משפטים עם פרטים קונקרטיים — מה הושק, מה השתנה ולמה זה חשוב. בלי מרקדאון, בלי כוכביות, בלי ספורט בכלל.',
        '',
        input
      ].join('\n');
      const r = await textGen({ contents: [{ role: 'user', parts: [{ text: prompt }] }] }, Date.now() + 18000, 'minimal');
      body = responseText(r).replace(/[*#_\[\]]/g, '').replace(/\s+/g, ' ').trim();
    } catch (e) {
      console.warn('ai tech news synthesis fallback:', e.message);
    }
  }
  if (!body && articles.length) {
    body = 'מהדורת חדשות הטכנולוגיה והבינה המלאכותית: ' + articles.slice(0, 9).map((a, i) =>
      `ידיעה ${i + 1} מ${a.source}: ${a.title}.${a.desc ? ' ' + clip(a.desc, 140) : ''}`
    ).join(' ');
  }
  if (!body) body = 'לא הצלחתי לטעון כרגע את מקורות חדשות הטכנולוגיה והבינה המלאכותית. נסה לרענן בעוד רגע.';
  const speech = `${body}${NEWS_HUB_TAIL_SUB}`;
  if (articles.length) aiNewsBriefCache = { at: Date.now(), speech };
  return speech;
}

async function fetchFinanceNewsBriefing(forceRefresh = false) {
  if (!forceRefresh && financeNewsCache.speech && Date.now() - financeNewsCache.at < 240000) {
    return financeNewsCache.speech;
  }
  const raw = await fetchFeedsBatch(FINANCE_NEWS_FEEDS, 8);
  const articles = dedupeNewsArticles(raw, 20);
  let body = '';
  if (articles.length && KEYS.length) {
    try {
      const input = articles.map((a, i) =>
        `[${i + 1}] (${a.source}${a.hhmm ? ' | ' + a.hhmm : ''}) ${a.title}\n${a.desc || ''}`
      ).join('\n\n');
      const prompt = [
        `אתה מגיש מהדורת "פיננסים, כלכלה ושוק ההון" מקצועית בעברית. השעה כעת בישראל: ${nowIsraelInfo().humanHe}.`,
        'סכם ב-7 עד 9 ידיעות מפורטות וברורות בעברית מדוברת את עיקרי חדשות הפיננסים, הבורסה בתל אביב ובוול סטריט, מט"ח וריבית בנק ישראל, נדל"ן, יוקר המחיה, תקציב המדינה ועסקים גדולים.',
        'לכל ידיעה תן 2-3 משפטים עם נתונים, מספרים והשלכות. אפס ספורט, בלי מרקדאון ובלי כוכביות.',
        '',
        input
      ].join('\n');
      const r = await textGen({ contents: [{ role: 'user', parts: [{ text: prompt }] }] }, Date.now() + 18000, 'minimal');
      body = responseText(r).replace(/[*#_\[\]]/g, '').replace(/\s+/g, ' ').trim();
    } catch (e) {
      console.warn('finance news synthesis fallback:', e.message);
    }
  }
  if (!body && articles.length) {
    body = 'מהדורת הפיננסים, הכלכלה ושוק ההון: ' + articles.slice(0, 8).map((a, i) =>
      `ידיעה ${i + 1} מ${a.source}: ${a.title}.${a.desc ? ' ' + clip(a.desc, 140) : ''}`
    ).join(' ');
  }
  if (!body) body = 'לא הצלחתי לטעון כרגע את מהדורת הפיננסים והכלכלה.';
  const speech = `${body}${NEWS_HUB_TAIL_SUB}`;
  if (articles.length) financeNewsCache = { at: Date.now(), speech };
  return speech;
}
const fetchEconomyTechNewsBriefing = fetchFinanceNewsBriefing;

async function enterNewsHub(s, forceRefresh = false) {
  if (forceRefresh) {
    newsBriefCache.at = 0;
    aiNewsBriefCache.at = 0;
    financeNewsCache.at = 0;
  }
  startJob(s, async t => {
    const dl = Date.now() + 50000;
    const brief = await fetchComprehensiveNewsBriefing(forceRefresh);
    return { pending: await synthesizeReply(t, brief.mainSpeech, dl, 'news_hub', ''), text: brief.mainSpeech };
  }, 'מושך ועורך את מהדורת חדשות ישראל המפורטת ללא ספורט');
  return await holdStep(s, null);
}

async function handleNewsHubKey(s, q) {
  const d = digitsOf(q[s.p]);
  if (d === '1' || d === '2') {
    const showId = d === '1' ? 'kan_hourly' : 'glz_news';
    const feedUrl = d === '1'
      ? 'https://www.spreaker.com/show/6095076/episodes/feed'
      : 'https://omny.fm/shows/newsbulletin/playlists/podcast.rss';
    const label = d === '1' ? 'חדשות כאן - מהדורת השעה' : 'חדשות גלי צהל - מהדורת השעה';
    try {
      const feed = await fetchShowEpisodes(feedUrl, 4);
      const ep = feed.episodes && feed.episodes[0];
      if (!ep) return await tapAny(s, 'לא נמצאה מהדורת חדשות מוקלטת כרגע');
      // הגבלה ל-5 דקות (315 שניות) כדי שלעולם לא תורד הקלטת רדיו של שעה שלמה
      const item = episodeItem({ id: showId, maxDurationSec: 315 }, label, ep);
      return await startDirectPlay(s, item, null);
    } catch (e) {
      return await tapAny(s, 'לא ניתן היה לטעון את המהדורה כרגע');
    }
  }
  if (d === '3') {
    startJob(s, async t => {
      const dl = Date.now() + 45000;
      const brief = await fetchComprehensiveNewsBriefing(false);
      return { pending: await synthesizeReply(t, brief.moreSpeech, dl, 'news_hub', ''), text: brief.moreSpeech };
    }, 'מכין את הרחבת חדשות ישראל והעולם');
    return await holdStep(s, null);
  }
  if (d === '8') {
    startJob(s, async t => {
      const dl = Date.now() + 50000;
      const speech = await fetchAiTechNewsBriefing(false);
      return { pending: await synthesizeReply(t, speech, dl, 'news_hub', ''), text: speech };
    }, 'אוסף ועורך את מהדורת הטכנולוגיה והבינה המלאכותית');
    return await holdStep(s, null);
  }
  if (d === '9') {
    startJob(s, async t => {
      const dl = Date.now() + 50000;
      const speech = await fetchFinanceNewsBriefing(false);
      return { pending: await synthesizeReply(t, speech, dl, 'news_hub', ''), text: speech };
    }, 'אוסף ועורך את מהדורת הפיננסים, הכלכלה ושוק ההון');
    return await holdStep(s, null);
  }
  if (d === '4' && LIVE_STREAM_EXT) {
    const ch14 = LIVE_RADIO_STATIONS.find(x => x.sub === 'tv14');
    if (ch14) ensureStationStreamer(ch14);
    if (s.ph) pendingRadioTarget.set(s.ph, { station: 'tv14', view: 'tv', at: Date.now() });
    s.inOtherExt = true;
    return `go_to_folder=/${LIVE_STREAM_EXT}`;
  }
  if (d === '5') return await enterNewsHub(s, true);
  if (d === '6' && WEATHER_EXT) { s.inOtherExt = true; return `go_to_folder=/${WEATHER_EXT}`; }
  if (d === '7' && LIVE_STREAM_EXT) { s.inOtherExt = true; return `go_to_folder=/${LIVE_STREAM_EXT}`; }
  s.mode = 'menu';
  return await tapAny(s, KB_MORE);
}

// ============================================================================
// שלוחת תחזית מזג האוויר המלאה (/weather ושלוחה 6): שבוע מלא + שבועיים + ערים
// ============================================================================
const weatherSessions = {};

async function handleWeather(req, res) {
  const q = { ...req.query, ...req.body };
  const ph = phoneOf(q);
  const id = 'w_' + (ph || '') + '_' + idOf(q);
  const wDir = '/' + (WEATHER_EXT || CHAT_EXT);
  const chatDir = '/' + CHAT_EXT;
  res.type('text/plain');

  if (q.hangup === 'yes') {
    dropSession(weatherSessions, id);
    return res.send('noop=bye');
  }

  const mem = ph ? await loadCallerMemory(ph) : null;
  let ws = weatherSessions[id];
  if (!ws) {
    const savedCity = (mem && mem.weatherCity && mem.weatherCity.name && Number.isFinite(mem.weatherCity.lat))
      ? mem.weatherCity
      : weatherModule.DEFAULT_CITY;
    ws = weatherSessions[id] = {
      d: wDir,
      vc: (mem && mem.vc) || '',
      pace: (mem && mem.pace) || '',
      n: 0,
      p: '',
      state: 'main',
      city: savedCity,
      data: null,
      fetchedAt: 0,
      recName: '',
      rFiles: [],
      t: Date.now(),
      e: crypto.randomBytes(3).toString('hex')
    };
  }
  ws.t = Date.now();

  const WEATHER_MENU = ' לתחזית השבועית המלאה ל-7 ימים הקש 1, להארכה לשבועיים המלאים הקש 2, לפירוט שעתי להיום ומחר הקש 3, לבחירת יום מסוים לפירוט מלא הקש 4, להחלפת עיר ושמירת ברירת מחדל הקש 5, לשליחת טבלת התחזית לשבועיים למייל הקש 6, לרענון התחזית הרשמית הקש 9, ולחזרה לשיחה הקש 0.';
  const WEATHER_MENU_SHORT = ' לתחזית שבועית מלאה הקש 1, לשבועיים 2, לשעתי היום ומחר 3, לבחירת יום 4, להחלפת עיר 5, למייל 6, לתחזית הרשמית הראשית 9, ולחזרה לשיחה 0.';

  const say = async (text, prefix = 'WV', wait = 9) => {
    cleanupReplyFiles(ws);
    ws.n++; ws.p = prefix + ws.e + ws.n;
    const built = await ttsUploadChain(ws, text, Date.now() + 50000, { voice: VOICE_BY[ws.vc], pace: ws.pace }, prefix.toLowerCase() + ws.e + ws.n).catch(() => null);
    ws.rFiles = (built && built.files) ? built.files : [];
    const chain = (built && built.chain) ? built.chain : await sysClip({ d: chatDir }, text, 15000);
    return res.send('read=' + chain + '=' + ws.p + ',no,1,1,' + wait + TAP_EMPTY);
  };

  const ensureData = async (force = false) => {
    if (!force && ws.data && Date.now() - ws.fetchedAt < 10 * 60000) return ws.data;
    ws.data = await weatherModule.fetchDetailedForecast(ws.city, { days: 14, mapsKey: MAPS_KEY, deadline: Date.now() + 20000 });
    ws.fetchedAt = Date.now();
    return ws.data;
  };

  const d = ws.p ? digitsOf(q[ws.p]) : '';
  if (isRootMenuKey(d)) {
    dropSession(weatherSessions, id);
    return res.send('go_to_folder=/');
  }

  if (ws.state === 'record_city') {
    ws.state = 'main';
    const recVal = digitsOf(q[ws.p]);
    const recName = ws.recName;
    ws.recName = '';
    try {
      const deadline = Date.now() + 25000;
      const audio = await download(recName, deadline, wDir, recVal, normApiExt(q));
      let cityText = await transcribeHebrewWhisper(audio, deadline);
      if (!cityText && KEYS.length) {
        const r = await textGen({
          contents: [{ role: 'user', parts: [{ inlineData: { mimeType: 'audio/wav', data: audio.toString('base64') } }, { text: 'כתוב רק את שם העיר או היישוב שנאמר בהקלטה.' }] }]
        }, deadline, 'minimal');
        cityText = responseText(r);
      }
      cityText = String(cityText || '').replace(/[^\u0590-\u05FFa-zA-Z\s\-'"״׳]/g, ' ').trim();
      const geo = cityText ? await geocodePlace(cityText, deadline) : null;
      if (!geo) {
        return say(`לא הצלחתי לאתר את העיר ${cityText || 'שביקשת'}. ממשיך עם ${ws.city.name}.${WEATHER_MENU_SHORT}`, 'WC');
      }
      ws.city = { id: 'custom', name: geo.name, lat: geo.lat, lon: geo.lon };
      ws.data = null;
      if (ph) updateCallerMemory(ph, m => { m.weatherCity = ws.city; }).catch(() => {});
      const data = await ensureData(true);
      return say(`העיר הוחלפה ונשמרה כברירת מחדל: ${ws.city.name}. ` + weatherModule.buildOfficialPrimarySpeech(data) + WEATHER_MENU, 'WO');
    } catch (e) {
      console.error('weather record city:', e.message);
      return say('לא הצלחתי לקלוט את ההקלטה כרגע.' + WEATHER_MENU_SHORT, 'WC');
    } finally {
      if (recName) del(recName, wDir);
    }
  }

  if (ws.state === 'confirm_email') {
    ws.state = 'main';
    const toMail = ws.pendingEmailTo;
    ws.pendingEmailTo = '';
    if (d === '1' && toMail) {
      try {
        const data = await ensureData(false);
        const md = weatherModule.buildWeatherEmailMarkdown(data);
        await sendViaGasEmail({
          to: toMail,
          subject: `תחזית מזג אוויר מלאה ל-14 יום — ${data.place}`,
          body: md,
          badgeText: 'מוקד מזג האוויר המלא • שלוחה 6',
          files: []
        }, Date.now() + 30000);
        return say(`טבלת התחזית המלאה לשבועיים עבור ${data.place} נשלחה בהצלחה.` + WEATHER_MENU_SHORT, 'WE');
      } catch (e) {
        console.error('weather confirm email:', e.message);
        return say('לא הצלחתי לשלוח את המייל כעת.' + WEATHER_MENU_SHORT, 'WE');
      }
    }
    return say('שליחת המייל בוטלה.' + WEATHER_MENU_SHORT, 'WE');
  }

  if (d === '0' && ws.state === 'main') {
    dropSession(weatherSessions, id);
    return res.send(`go_to_folder=${chatDir}`);
  }

  if (ws.state === 'pick_city') {
    if (d === '9') {
      ws.state = 'record_city';
      ws.n++; ws.p = 'WR' + ws.e + ws.n; ws.recName = 'wr' + ws.e + 'n' + ws.n;
      const ref = await sysClip(ws, 'אמור את שם העיר המבוקשת ובסיום הקש סולמית', 12000);
      return res.send('read=' + ref + '=' + ws.p + ',no,record,' + wDir + ',' + ws.recName + ',no,,,3,15');
    }
    ws.state = 'main';
    const chosen = weatherModule.PRESET_CITIES.find(c => c.key === d);
    if (chosen) {
      ws.city = { ...chosen };
      ws.data = null;
      if (ph) updateCallerMemory(ph, m => { m.weatherCity = ws.city; }).catch(() => {});
      const data = await ensureData(true);
      return say(`העיר הוגדרה ונשמרה: ${chosen.name}. ` + weatherModule.buildOfficialPrimarySpeech(data) + WEATHER_MENU, 'WO');
    }
    return say('חוזרים לתפריט התחזית.' + WEATHER_MENU_SHORT, 'WM');
  }

  if (ws.state === 'pick_day' || ws.state === 'pick_day_w2') {
    const isW2 = ws.state === 'pick_day_w2';
    ws.state = 'main';
    if (!isW2 && d === '8') {
      ws.state = 'pick_day_w2';
      const data = await ensureData(false);
      const list = data.forecast.slice(7, 14).map((day, idx) => `ליום ${day.weekdayHe} ${day.dateHe} הקש ${idx + 1}`).join(', ');
      return say(`בחירת יום מהשבוע השני: ${list}. לחזרה הקש 0.`, 'WD2');
    }
    const idxNum = parseInt(d, 10);
    if (idxNum >= 1 && idxNum <= 7) {
      const data = await ensureData(false);
      const targetIdx = isW2 ? 6 + idxNum : idxNum - 1;
      const detail = weatherModule.buildSingleDayDetailedSpeech(data, targetIdx);
      return say(detail + ' לפירוט יום נוסף הקש 4.' + WEATHER_MENU_SHORT, 'WD');
    }
    return say('חוזרים לתפריט התחזית.' + WEATHER_MENU_SHORT, 'WM');
  }

  try {
    if (!ws.p || d === '9') {
      const data = await ensureData(d === '9');
      return say(weatherModule.buildOfficialPrimarySpeech(data) + WEATHER_MENU, 'WO');
    }
    if (d === '1') {
      const data = await ensureData(false);
      return say(weatherModule.buildWeeklyForecastSpeech(data) + WEATHER_MENU_SHORT, 'WW');
    }
    if (d === '2') {
      const data = await ensureData(false);
      return say(weatherModule.buildSecondWeekSpeech(data) + WEATHER_MENU_SHORT, 'W2');
    }
    if (d === '3') {
      const data = await ensureData(false);
      return say(weatherModule.buildTodayTomorrowHourlySpeech(data) + WEATHER_MENU_SHORT, 'WH');
    }
    if (d === '4') {
      ws.state = 'pick_day';
      const data = await ensureData(false);
      const opts = data.forecast.slice(0, 7).map((day, i) => `ל${day.weekdayHe} הקש ${i + 1}`).join(', ');
      return say(`בחר יום מהשבוע הקרוב: ${opts}, ולבחירה מימי השבוע השני הקש 8.`, 'WPD');
    }
    if (d === '5') {
      ws.state = 'pick_city';
      const cityList = weatherModule.PRESET_CITIES.map(c => `ל${c.name} הקש ${c.key}`).join(', ');
      return say(`בחירת עיר לתחזית: ${cityList}, ולהקלטת שם עיר אחרת הקש 9, לחזרה הקש 0.`, 'WPC');
    }
    if (d === '6') {
      const toMail = defaultRecipient({ ph, callerMem: mem });
      if (!toMail) {
        return say('עדיין לא שמורה לך כתובת מייל אישית. בקש מנחום בשיחה לשמור את כתובת המייל שלך, ואז תוכל לשלוח לשם טבלאות תחזית.' + WEATHER_MENU_SHORT, 'WE');
      }
      ws.state = 'confirm_email';
      ws.pendingEmailTo = toMail;
      const spelled = spellEmailForHebrewSpeech(toMail);
      return say(`לשלוח את טבלת התחזית לשבועיים עבור ${ws.city.name} לכתובת: ${spelled}? לאישור ושליחה הקש 1, לביטול הקש 0.`, 'WEC', 10);
    }

    const data = await ensureData(false);
    return say(weatherModule.buildOfficialPrimarySpeech(data) + WEATHER_MENU, 'WO');
  } catch (e) {
    console.error('weather hub error:', e.message);
    return say('לא הצלחתי לטעון כרגע את נתוני מזג האוויר. לרענון הקש 9, ולחזרה לשיחה הקש 0.', 'WERR');
  }
}

async function handleMenuKey(s, q) {
  const d = digitsOf(q[s.p]);
  if (isRootMenuKey(d)) return 'go_to_folder=/';
  if (d === '1') return await askFor(s, 'דבר אחרי הצליל');
  if (d === '2') { s.buf = ''; return await kbAsk(s, KB_START); }
  if (d === '5') return await enterNewsHub(s, false);
  if (d === '3' || d === '4' || d === '7') {
    if (s.ph) s.callerMem = await loadCallerMemory(s.ph);
    const mem = s.callerMem;
    if (d === '3') {
      const entry = lastPlayedEntry(mem);
      if (!entry) return await tapAny(s, 'אין עדיין השמעה קודמת');
      return await startDirectPlay(s, entry, entry.resume || entry.bookmark || null);
    }
    if (d === '4') {
      const conv = mem && mem.conversations && mem.conversations[0];
      if (!conv) return await tapAny(s, 'אין עדיין שיחה שמורה');
      s.convId = conv.id;
      s.h = historyFromConversation(conv);
      return await tapAny(s, `ממשיכים את השיחה בנושא ${conv.title}`);
    }
    const alert = mem && mem.alerts && mem.alerts[0];
    if (!alert) {
      if (LIVE_STREAM_EXT) { s.inOtherExt = true; return `go_to_folder=/${LIVE_STREAM_EXT}`; }
      return await tapAny(s, MENU, null);
    }
    return await startDirectPlay(s, alert.item, null, () => updateCallerMemory(s.ph, m => { m.alerts = m.alerts.filter(a => a.item.id !== alert.item.id); }));
  }
  if (d === '8') return await enterShortcutsHub(s);
  if (d === '9' && HISTORY_EXT) { s.inOtherExt = true; return `go_to_folder=/${HISTORY_EXT}`; }
  if (d === '6' && WEATHER_EXT) { s.inOtherExt = true; return `go_to_folder=/${WEATHER_EXT}`; }
  if (d === '0' && MEDIA_PLAYER_EXT) { s.inOtherExt = true; return `go_to_folder=/${MEDIA_PLAYER_EXT}`; }
  return await tapAny(s, MENU, null);
}

async function turnStep(s, q) {
  if (s.job) return await holdStep(s, q);
  if (s.mode === 'player') return await returnFromPlayer(s);
  const rawD = s.p ? digitsOf(q[s.p]) : '';
  if (s.mode !== 'type' && s.mode !== 'rec' && isRootMenuKey(rawD)) {
    s.awaitingRouteChoice = false;
    s.awaitingEmailConfirm = false;
    s.awaitingRenderConfirm = false;
    s.pendingEmail = null;
    s.pendingChoices = null;
    s.pendingRenderUpdate = null;
    s.pendingCompletedBg = null;
    if (s.voiceFeed) { cleanupVoiceFeedState(s.voiceFeed); s.voiceFeed = null; }
    return 'go_to_folder=/';
  }
  if (s.mode === 'bg_resume_choice') return await handleBgResume(s, q);
  if (s.mode === 'confirm_email') return await handleEmailConfirmStep(s, q);
  if (s.mode === 'reenter_email_rec') return await handleReenterEmailAudio(s, q);
  if (s.mode === 'route_choice') return await handleRouteMenuKey(s, q);
  if (s.mode === 'smart_choice') return await handleSmartChoiceKey(s, q);
  if (s.mode === 'render_confirm') return await handleRenderConfirmStep(s, q);
  if (s.mode === 'news_hub') return await handleNewsHubKey(s, q);
  if (s.mode === 'shortcuts') return await handleShortcutsKey(s, q);
  if (s.mode === 'social_follows') return await handleSocialFollowsKey(s, q);
  if (s.mode === 'voice_feed') return await handleVoiceFeedKey(s, q);

  if (s.mode === 'ans') {
    const d = digitsOf(q[s.p]);
    if (!/^[0123456789]$/.test(d)) return await tapAny(s, KB_MORE);
    if (d === '1' || d === '2') s.interruptedLast = true;
    return await handleMenuKey(s, q);
  }
  if (s.mode === 'menu') return await handleMenuKey(s, q);
  if (s.mode === 'type') return await kbStep(s, q);
  if (s.mode === 'rec') return await runTurn(s, q);
  return await tapAny(s, MENU, null);
}

// ============================================================================
// שליחת פריט שמור מהספרייה למייל (מהנגן במקש 4 או משלוחת הנגן /media-player)
// ============================================================================
async function emailSavedLibraryEntry(ph, entry, toEmail) {
  const to = String(toEmail || '').trim();
  if (!entry || !to || !GAS_MAIL_URL) throw new Error('חסרה כתובת מייל או פריט לשליחה');

  // 1. אם יש קישור שמע איכותי חיצוני, מנסים קודם להוריד ממנו באיכות מלאה
  const hasRemote = /^https?:\/\//i.test(String(entry.audioUrl || '')) && entry.downloadAllowed !== false;
  if (hasRemote) {
    try {
      const dummySession = { ph, found: { [entry.id]: entry }, confirmedEmails: new Set([to.toLowerCase()]), sessionFiles: [] };
      const res = await runEmailMedia({ item_id: entry.id, recipient_email: to, _confirmedByKey: true }, dummySession, Date.now() + 20 * 60 * 1000);
      if (res && res.status === 'sent') return res;
    } catch (e) {
      console.warn('emailSavedLibraryEntry remote fallback to yemot wav:', e.message);
    }
  }

  // 2. שאיבת קבצי ה-WAV השמורים בימות המשיח (עובד לכל הקלטת רדיו/טלוויזיה/שמע שמור!)
  if (!entry.dir || !TOKEN) throw new Error('תיקיית ההשמעה אינה זמינה בימות המשיח');
  const tmpDir = path.join(os.tmpdir(), 'mpl_mail_' + crypto.randomBytes(4).toString('hex'));
  fs.mkdirSync(tmpDir, { recursive: true });
  try {
    const numParts = Math.min(24, Math.max(1, Number(entry.parts) || 1));
    const wavFiles = [];
    for (let i = 0; i < numParts; i++) {
      const fname = String(i).padStart(3, '0');
      try {
        const buf = await download(fname, Date.now() + 30000, entry.dir, '', entry.dir);
        if (buf && buf.length > 100) {
          const fp = path.join(tmpDir, `${fname}.wav`);
          fs.writeFileSync(fp, buf);
          wavFiles.push(fp);
        }
      } catch (e) {
        if (i === 0) throw e;
        break;
      }
    }
    if (!wavFiles.length) throw new Error('לא נמצאו קבצי שמע בתיקיית ההשמעה');

    let finalPath = wavFiles[0];
    let ext = 'wav';
    let mime = 'audio/wav';
    if (FFMPEG) {
      const mp3Out = path.join(tmpDir, 'output.mp3');
      if (wavFiles.length > 1) {
        const listTxt = path.join(tmpDir, 'list.txt');
        fs.writeFileSync(listTxt, wavFiles.map(p => `file '${p.replace(/'/g, "'\\''")}'`).join('\n'));
        await execFileP(FFMPEG, ['-y', '-v', 'error', '-threads', '1', '-f', 'concat', '-safe', '0', '-i', listTxt, '-c:a', 'libmp3lame', '-b:a', '64k', mp3Out], { timeout: 180000 });
      } else {
        await execFileP(FFMPEG, ['-y', '-v', 'error', '-threads', '1', '-i', wavFiles[0], '-c:a', 'libmp3lame', '-b:a', '64k', mp3Out], { timeout: 120000 });
      }
      if (fs.existsSync(mp3Out) && fs.statSync(mp3Out).size > 500) {
        finalPath = mp3Out;
        ext = 'mp3';
        mime = 'audio/mpeg';
      }
    }

    const buf = fs.readFileSync(finalPath);
    const fn = `${safeFileName(entry.title || 'recording')}.${ext}`;
    await sendViaGasEmail({
      to,
      subject: `השמעה שמורה מהקו: ${clip(entry.title || 'קובץ שמע', 120)}`,
      body: [
        `מצורפת ההשמעה השמורה מהספרייה האישית שלך: **${entry.title || 'שמע'}**.`,
        `- תת-תיקייה: ${defaultFolderForEntry(entry)}`,
        `- מקור: ${entry.source || 'ספרייה אישית'}`,
        entry.publishedHe ? `- תאריך: ${entry.publishedHe}` : ''
      ].filter(Boolean).join('\n'),
      badgeText: 'נגן ההשמעות השמורות • קו AI',
      files: [{ filename: fn, base64: buf.toString('base64'), mimeType: mime }]
    }, Date.now() + 180000);
    return { status: 'sent', sent_to: to, title: entry.title, parts_count: 1 };
  } finally {
    fs.rm(tmpDir, { recursive: true, force: true }, () => {});
  }
}

// ============================================================================
// דיווחי הנגן (מקשי הנגן 1,3,4,5,6,7,9 רגילים; מקש 8 פותח תפריט פעולות והסבר מאוחד)
// ============================================================================
const pendingMediaPlayerAction = new Map();
const mediaPlayerSessions = {};

async function handlePlayer(req, res) {
  const q = { ...req.query, ...req.body };
  res.type('text/plain');

  const ph = phoneOf(q);
  const what = String(q.what || '').replace(/^ivr2:/i, '').replace(/^\/*/, '/');
  const dir = what.replace(/\/[^\/]*$/, '');
  const file = (what.split('/').pop() || '').replace(/\.[a-z0-9]+$/i, '') || '000';
  const ms = parseInt(q.PlayStop, 10);
  const key = String(q.PressKey || '').trim();
  const position = ms > 0 ? { file, ms } : null;

  if (q.hangup === 'yes') {
    if (ph && dir && position) {
      await updateCallerMemory(ph, mem => {
        const entry = mem.library.find(e => e.dir === dir);
        if (!entry) return;
        entry.resume = position;
        entry.lastPlayedMs = Date.now();
        mem.lastActivity = { type: 'media', entryId: entry.id, title: entry.title, at: Date.now() };
      }).catch(e => console.error('player hangup position:', e.message));
    }
    return res.send('noop');
  }

  if (ph && ['4', '6', '7', '8', '9'].includes(key)) {
    await updateCallerMemory(ph, mem => {
      const entry = mem.library.find(e => e.dir === dir);
      if (!entry) return;
      if (key === '9') { entry.favorite = true; entry.bookmark = position; }
      else if (position) entry.resume = position;
      entry.lastPlayedMs = Date.now();
      mem.lastActivity = { type: 'media', entryId: entry.id, title: entry.title, at: Date.now() };
    }).catch(e => console.error('player position:', e.message));
  }

  // מקש 8 המאוחד: תפריט פעולות והסבר בזמן האזנה (מייל, העברת תיקייה, מועדפים, הסבר מקשים, חזרה)
  if (key === '8') {
    if (ph) {
      const mem = await loadCallerMemory(ph).catch(() => null);
      const entry = mem && (mem.library || []).find(e => e.dir === dir);
      pendingMediaPlayerAction.set(ph, {
        action: 'in_play_actions',
        entryId: (entry && entry.id) || '',
        returnDir: dir,
        returnPos: position,
        at: Date.now()
      });
      return res.send(`go_to_folder=/${MEDIA_PLAYER_EXT}`);
    }
    return res.send(`go_to_folder=/${CHAT_EXT}`);
  }

  // תמיכה לאחור בתיקיות ישנות עד להשלמת המעבר הרקעי ל-playerIni הנקי:
  if (key === '4' && ph) {
    const mem = await loadCallerMemory(ph).catch(() => null);
    const entry = mem && (mem.library || []).find(e => e.dir === dir);
    if (!entry) {
      const ref = await sysClip({ d: '/' + CHAT_EXT }, 'לא הצלחתי לזהות את קובץ ההשמעה הנוכחי. ממשיכים', 10000);
      return res.send(position ? `id_list_message=${ref}&go_to_folder_and_play=${dir},${position.file},${position.ms}` : `id_list_message=${ref}&go_to_folder=${dir}`);
    }
    const toMail = defaultRecipient({ ph, callerMem: mem });
    if (!toMail) {
      pendingMediaPlayerAction.set(ph, { action: 'email_need_addr', entryId: entry.id, returnDir: dir, returnPos: position, at: Date.now() });
      return res.send(`go_to_folder=/${MEDIA_PLAYER_EXT}`);
    }
    emailSavedLibraryEntry(ph, entry, toMail).catch(e => console.error('in-play email failed:', e.message));
    const ref = await sysClip({ d: '/' + CHAT_EXT }, `שולח כעת את ${clip(entry.title, 45)} למייל השמור שלך ברקע. ממשיכים בהשמעה`, 12000);
    return res.send(position ? `id_list_message=${ref}&go_to_folder_and_play=${dir},${position.file},${position.ms}` : `id_list_message=${ref}&go_to_folder=${dir}`);
  }

  if (key === '6' && ph) {
    const mem = await loadCallerMemory(ph).catch(() => null);
    const entry = mem && (mem.library || []).find(e => e.dir === dir);
    if (entry) {
      pendingMediaPlayerAction.set(ph, { action: 'move_folder', entryId: entry.id, returnDir: dir, returnPos: position, at: Date.now() });
      return res.send(`go_to_folder=/${MEDIA_PLAYER_EXT}`);
    }
  }

  if (key === '7') return res.send(`go_to_folder=/${MEDIA_PLAYER_EXT}`);
  return res.send('noop');
}

// ============================================================================
// שלוחת נגן ההשמעות השמורות (/media-player ושלוחה 8):
// ניווט, תתי-תיקיות, העברה ויצירת תתי-תיקיות, ושליחה למייל!
// ============================================================================
async function handleMediaPlayer(req, res) {
  const q = { ...req.query, ...req.body };
  const ph = phoneOf(q);
  const id = 'mp_' + (ph || '') + '_' + idOf(q);
  const chatDir = '/' + CHAT_EXT;
  const mpDir = '/' + (MEDIA_PLAYER_EXT || CHAT_EXT);
  res.type('text/plain');

  if (q.hangup === 'yes') {
    dropSession(mediaPlayerSessions, id);
    return res.send('noop=bye');
  }

  const leave = async (text, session) => {
    const ref = await sysClip(session || { d: chatDir }, text, 15000);
    dropSession(mediaPlayerSessions, id);
    return res.send(`id_list_message=${ref}&go_to_folder=${chatDir}`);
  };
  if (!ph) return leave('נגן ההשמעות השמורות זמין רק למספר טלפון מזוהה. חוזר לשיחה');

  let mem = await loadCallerMemory(ph);
  if (mem.unsafe) return leave('לא הצלחתי לטעון את הספרייה האישית כרגע. חוזר לשיחה');

  let ms = mediaPlayerSessions[id];
  if (!ms) {
    ms = mediaPlayerSessions[id] = {
      d: chatDir, vc: mem.vc || '', pace: mem.pace || '',
      folder: 'הכל', idx: 0, state: 'browse', p: '', n: 0, rFiles: [],
      recName: '', pendingReturn: null, pendingEmailTo: '', pendingEntryId: '',
      t: Date.now(), e: crypto.randomBytes(3).toString('hex')
    };
  }
  ms.t = Date.now();

  const say = async (text, prefix = 'MP', wait = 10) => {
    cleanupReplyFiles(ms);
    ms.n++; ms.p = prefix + ms.e + ms.n;
    const built = await ttsUploadChain(ms, text, Date.now() + 35000, { voice: VOICE_BY[ms.vc], pace: ms.pace }, prefix.toLowerCase() + ms.e + ms.n);
    ms.rFiles = (built && built.files) ? built.files : [];
    const chain = (built && built.chain) ? built.chain : await sysClip({ d: chatDir }, text, 14000);
    return res.send(`read=${chain}=${ms.p},no,1,1,${wait}${TAP_EMPTY}`);
  };

  const returnToPlaybackIfPending = async (notice) => {
    const ret = ms.pendingReturn;
    ms.pendingReturn = null;
    if (!ret || !ret.returnDir) return null;
    dropSession(mediaPlayerSessions, id);
    const ref = await sysClip({ d: chatDir }, notice, 14000);
    if (ret.returnPos && ret.returnPos.ms > 0) {
      return res.send(`id_list_message=${ref}&go_to_folder_and_play=${ret.returnDir},${ret.returnPos.file || '000'},${ret.returnPos.ms}`);
    }
    return res.send(`id_list_message=${ref}&go_to_folder=${ret.returnDir}`);
  };

  const getFilteredItems = (m, folderName) => {
    const all = ((m && m.library) || []).slice().sort((a, b) => (b.lastPlayedAt || b.addedAt || 0) - (a.lastPlayedAt || a.addedAt || 0));
    if (!folderName || folderName === 'הכל') return all;
    if (folderName === 'מועדפים') return all.filter(e => e.favorite);
    return all.filter(e => defaultFolderForEntry(e) === folderName);
  };

  const promptMoveFolder = async (entry) => {
    const folders = getAllLibraryFolders(mem).filter(f => f !== 'מועדפים').slice(0, 8);
    ms.state = 'move_folder';
    ms.pendingEntryId = entry.id;
    ms.moveFolders = folders;
    const opts = folders.map((f, i) => `לתיקיית ${f} הקש ${i + 1}`).join(', ');
    return say(`העברת ${clip(entry.title, 45)} לתת תיקייה: ${opts}, ליצירת תת תיקייה חדשה בהקלטה הקש 9, לביטול הקש 0.`, 'MPM', 12);
  };

  // בדיקת בקשה מיידית מתוך האזנה (מקש 8 המאוחד, או מקשים 4/6 בתיקיות ישנות)
  const pendingAct = pendingMediaPlayerAction.get(ph);
  if (pendingAct && (!ms.p || q[ms.p] === undefined)) {
    pendingMediaPlayerAction.delete(ph);
    if (Date.now() - pendingAct.at < 45000) {
      const targetEntry = (mem.library || []).find(e => e.id === pendingAct.entryId);
      if (pendingAct.action === 'in_play_actions' && (targetEntry || pendingAct.returnDir)) {
        ms.state = 'in_play_actions';
        ms.pendingEntryId = (targetEntry && targetEntry.id) || '';
        ms.pendingReturn = {
          returnDir: pendingAct.returnDir || (targetEntry && targetEntry.dir),
          returnPos: pendingAct.returnPos
        };
        const titleTxt = targetEntry ? clip(targetEntry.title, 45) : 'ההשמעה הנוכחית';
        return say(
          `תפריט פעולות והסבר בזמן האזנה ל${titleTxt}. להמשך האזנה מאותה נקודה הקש 1, לשליחה למייל הקש 2, להעברה לתת תיקייה הקש 3, לשמירה במועדפים הקש 4, להסבר על מקשי הניגון הרגילים הקש 5, למעבר לנגן ההשמעות השמורות הקש 7, ולחזרה לשיחה עם נחום הקש 0.`,
          'MPA',
          12
        );
      }
      if (targetEntry) {
        ms.pendingReturn = { returnDir: pendingAct.returnDir, returnPos: pendingAct.returnPos };
        ms.pendingEntryId = targetEntry.id;
        if (pendingAct.action === 'move_folder') {
          return await promptMoveFolder(targetEntry);
        }
        if (pendingAct.action === 'email_need_addr') {
          ms.state = 'record_email';
          ms.n++; ms.p = 'MPE' + ms.e + ms.n; ms.recName = 'mpe' + ms.e + 'n' + ms.n;
          const ref = await sysClip(ms, 'עדיין לא שמורה לך כתובת מייל. אמור כעת באנגלית את כתובת המייל שלך ובסיום הקש סולמית', 14000);
          return res.send(`read=${ref}=${ms.p},no,record,${mpDir},${ms.recName},no,,,3,45`);
        }
      }
    }
  }

  const d = ms.p ? digitsOf(q[ms.p]) : '';
  if (ms.state !== 'record_folder' && ms.state !== 'record_email' && isRootMenuKey(d)) {
    dropSession(mediaPlayerSessions, id);
    return res.send('go_to_folder=/');
  }

  // ---- תפריט פעולות והסבר מאוחד בזמן האזנה (נפתח במקש 8) ----
  if (ms.state === 'in_play_actions') {
    const entry = (mem.library || []).find(e => e.id === ms.pendingEntryId);
    if (d === '0') {
      dropSession(mediaPlayerSessions, id);
      return res.send(`go_to_folder=${chatDir}`);
    }
    if (d === '1' || !d) {
      const ret = await returnToPlaybackIfPending('ממשיכים בהשמעה');
      if (ret) return ret;
      return leave('חוזר לשיחה עם נחום', ms);
    }
    if (d === '2') {
      if (!entry) {
        const ret = await returnToPlaybackIfPending('לא זיהיתי את קובץ ההשמעה. ממשיכים בהשמעה');
        if (ret) return ret;
        return leave('לא זיהיתי את קובץ ההשמעה. חוזר לשיחה', ms);
      }
      const toMail = defaultRecipient({ ph, callerMem: mem });
      if (!toMail) {
        ms.state = 'record_email';
        ms.n++; ms.p = 'MPE' + ms.e + ms.n; ms.recName = 'mpe' + ms.e + 'n' + ms.n;
        const ref = await sysClip(ms, 'עדיין לא שמורה לך כתובת מייל. אמור כעת באנגלית את כתובת המייל שלך ובסיום הקש סולמית', 14000);
        return res.send(`read=${ref}=${ms.p},no,record,${mpDir},${ms.recName},no,,,3,45`);
      }
      ms.pendingEmailTo = toMail;
      ms.state = 'confirm_email';
      return say(`לשלוח את ${clip(entry.title, 45)} לכתובת: ${spellEmailForHebrewSpeech(toMail)}? לאישור ושליחה הקש 1, לביטול הקש 0.`, 'MPC', 12);
    }
    if (d === '3') {
      if (entry) return await promptMoveFolder(entry);
      const ret = await returnToPlaybackIfPending('לא ניתן להעביר קובץ זה לתיקייה כעת. ממשיכים בהשמעה');
      if (ret) return ret;
      return leave('חוזר לשיחה', ms);
    }
    if (d === '4') {
      if (entry) {
        const bmPos = ms.pendingReturn && ms.pendingReturn.returnPos;
        await updateCallerMemory(ph, m => {
          const e = (m.library || []).find(x => x.id === entry.id);
          if (e) { e.favorite = true; if (bmPos) e.bookmark = bmPos; }
        }).catch(() => {});
        const ret = await returnToPlaybackIfPending(`${clip(entry.title, 45)} נשמר במועדפים ובסימניות. ממשיכים בהשמעה`);
        if (ret) return ret;
      }
      const ret = await returnToPlaybackIfPending('נשמר במועדפים. ממשיכים בהשמעה');
      if (ret) return ret;
      return leave('נשמר במועדפים. חוזר לשיחה', ms);
    }
    if (d === '5') {
      return say(
        'מקשי הנגן הרגילים בזמן האזנה: 1 אחורה 15 שניות, 3 קדימה 15 שניות, 5 השהיה והמשך, 4 האטה, 6 האצה, 7 התחלה מחדש, 9 דקה אחורה, 0 חזרה לנחום, כוכבית לתפריט הראשי, ומקש 8 לתפריט פעולות זה. להמשך האזנה הקש 1, למייל 2, לתיקייה 3, למועדפים 4, לנגן השמורות 7, לנחום 0.',
        'MPH',
        12
      );
    }
    if (d === '7') {
      ms.pendingReturn = null;
      ms.pendingEntryId = '';
      ms.state = 'browse';
      ms.p = '';
    } else {
      const titleTxt = entry ? clip(entry.title, 45) : 'ההשמעה הנוכחית';
      return say(
        `תפריט פעולות בזמן האזנה ל${titleTxt}. להמשך האזנה הקש 1, למייל 2, לתת תיקייה 3, למועדפים 4, להסבר המקשים 5, לנגן השמורות 7, לחזרה לנחום 0.`,
        'MPA',
        12
      );
    }
  }

  // ---- מצב הקלטת שם תת-תיקייה חדשה ----
  if (ms.state === 'record_folder') {
    ms.state = 'browse';
    const recVal = digitsOf(q[ms.p]);
    const recName = ms.recName;
    ms.recName = '';
    let newFolder = '';
    try {
      const dl = Date.now() + 25000;
      const audio = await download(recName, dl, mpDir, recVal, normApiExt(q) || mpDir);
      newFolder = await transcribeHebrewWhisper(audio, dl);
      if (!newFolder && KEYS.length) {
        const r = await textGen({
          contents: [{ role: 'user', parts: [{ inlineData: { mimeType: 'audio/wav', data: audio.toString('base64') } }, { text: 'כתוב רק את שם תת-התיקייה הקצר בעברית שנאמר בהקלטה (1-3 מילים).' }] }]
        }, dl, 'minimal');
        newFolder = responseText(r);
      }
      newFolder = String(newFolder || '').replace(/[*#_`~"'״׳.,!?]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 30);
    } catch (e) {
      console.error('media player record folder:', e.message);
    } finally {
      if (recName) del(recName, mpDir);
    }
    if (!newFolder) {
      const ret = await returnToPlaybackIfPending('לא זיהיתי שם תיקייה. חוזרים להשמעה');
      if (ret) return ret;
      return say('לא הצלחתי לקלוט את שם התיקייה החדשה. חוזרים לנגן ההשמעות.', 'MPF', 8);
    }
    const r = await updateCallerMemory(ph, m => {
      m.libraryFolders = uniqueList([...(m.libraryFolders || []), newFolder]).slice(0, 15);
      const e = (m.library || []).find(x => x.id === ms.pendingEntryId);
      if (e) e.folder = newFolder;
    });
    mem = r.mem || mem;
    const ret = await returnToPlaybackIfPending(`נוצרה תת התיקייה ${newFolder} וההשמעה הועברה אליה. ממשיכים`);
    if (ret) return ret;
    return say(`נוצרה תת התיקייה ${newFolder} והפריט הועבר אליה. לחזרה לרשימה הקש 5.`, 'MPF', 8);
  }

  // ---- מצב הקלטת כתובת מייל ----
  if (ms.state === 'record_email') {
    ms.state = 'browse';
    const recVal = digitsOf(q[ms.p]);
    const recName = ms.recName;
    ms.recName = '';
    let extracted = '';
    try {
      const dl = Date.now() + 25000;
      const audio = await download(recName, dl, mpDir, recVal, normApiExt(q) || mpDir);
      const whisperTxt = await transcribeHebrewWhisper(audio, dl);
      let rawTxt = whisperTxt;
      if (KEYS.length) {
        const r = await textGen({
          contents: [{ role: 'user', parts: [{ inlineData: { mimeType: 'audio/wav', data: audio.toString('base64') } }, { text: `חלץ אך ורק את כתובת המייל באנגלית מההקלטה (תמלול: "${whisperTxt}"). החזר רק user@domain.com או none.` }] }]
        }, dl, 'minimal');
        rawTxt = responseText(r);
      }
      extracted = normalizeSpokenEmailInput(rawTxt) || normalizeSpokenEmailInput(whisperTxt);
    } catch (e) {
      console.error('media player record email:', e.message);
    } finally {
      if (recName) del(recName, mpDir);
    }
    if (!extracted) {
      const ret = await returnToPlaybackIfPending('לא זיהיתי כתובת מייל תקינה. חוזרים להשמעה');
      if (ret) return ret;
      return say('לא הצלחתי לזהות כתובת מייל תקינה. נסה שוב במקש 2.', 'MPE', 8);
    }
    ms.pendingEmailTo = extracted;
    ms.state = 'confirm_email';
    return say(`קלטתי את הכתובת: ${spellEmailForHebrewSpeech(extracted)}. לאישור, שמירת הכתובת ושליחה למייל הקש 1, לביטול הקש 0.`, 'MPC', 12);
  }

  // ---- מצב אישור שליחה למייל ----
  if (ms.state === 'confirm_email') {
    ms.state = 'browse';
    const toMail = ms.pendingEmailTo;
    ms.pendingEmailTo = '';
    const entry = (mem.library || []).find(e => e.id === ms.pendingEntryId);
    if (d === '1' && toMail && entry) {
      if (!defaultRecipient({ ph, callerMem: mem })) {
        updateCallerMemory(ph, m => { m.email = toMail; }).catch(() => {});
      }
      emailSavedLibraryEntry(ph, entry, toMail).catch(e => console.error('media player email failed:', e.message));
      const ret = await returnToPlaybackIfPending(`ההשמעה ${clip(entry.title, 45)} נשלחת כעת ברקע לכתובת שלך. ממשיכים בהשמעה`);
      if (ret) return ret;
      return say(`שולח כעת את ${clip(entry.title, 45)} למייל שלך ברקע. לניווט להשמעה הבאה הקש 5, לחזרה לשיחה הקש 0.`, 'MPE', 8);
    }
    const ret = await returnToPlaybackIfPending('שליחת המייל בוטלה. ממשיכים בהשמעה');
    if (ret) return ret;
    return say('שליחת המייל בוטלה. הקש 5 להשמעה הבאה או 0 לחזרה לשיחה.', 'MPE', 8);
  }

  // ---- מצב בחירת תת-תיקייה להעברה ----
  if (ms.state === 'move_folder') {
    if (d === '9') {
      ms.state = 'record_folder';
      ms.n++; ms.p = 'MPF' + ms.e + ms.n; ms.recName = 'mpf' + ms.e + 'n' + ms.n;
      const ref = await sysClip(ms, 'אמור כעת את שם תת התיקייה החדשה ובסיום הקש סולמית', 12000);
      return res.send(`read=${ref}=${ms.p},no,record,${mpDir},${ms.recName},no,,,3,15`);
    }
    ms.state = 'browse';
    const folders = ms.moveFolders || [];
    const pickIdx = parseInt(d, 10) - 1;
    if (pickIdx >= 0 && pickIdx < folders.length) {
      const destFolder = folders[pickIdx];
      const r = await updateCallerMemory(ph, m => {
        const e = (m.library || []).find(x => x.id === ms.pendingEntryId);
        if (e) e.folder = destFolder;
      });
      mem = r.mem || mem;
      const ret = await returnToPlaybackIfPending(`ההשמעה הועברה לתת התיקייה ${destFolder}. ממשיכים בהשמעה`);
      if (ret) return ret;
      return say(`ההשמעה הועברה לתיקיית ${destFolder}. הקש 5 להשמעה הבאה או 4 להחלפת תיקייה.`, 'MPM', 8);
    }
    const ret = await returnToPlaybackIfPending('ההעברה בוטלה. ממשיכים בהשמעה');
    if (ret) return ret;
  }

  // ---- מצב החלפת תת-תיקייה לצפייה ----
  if (ms.state === 'pick_folder') {
    ms.state = 'browse';
    const viewFolders = ms.viewFolders || ['הכל'];
    const pickIdx = parseInt(d, 10) - 1;
    if (pickIdx >= 0 && pickIdx < viewFolders.length) {
      ms.folder = viewFolders[pickIdx];
      ms.idx = 0;
    }
  }

  // ---- ניווט ראשי בנגן ההשמעות השמורות ----
  let items = getFilteredItems(mem, ms.folder);
  if (!items.length && ms.folder !== 'הכל') {
    ms.folder = 'הכל';
    ms.idx = 0;
    items = getFilteredItems(mem, 'הכל');
  }
  if (!items.length) {
    return leave('עדיין אין לך השמעות שמורות בספרייה. בקש מנחום שיר, פודקאסט או הקלטת שידור והם יישמרו כאן. חוזר לשיחה', ms);
  }
  if (ms.idx >= items.length) ms.idx = 0;

  if (ms.p && ms.state === 'browse') {
    const cur = items[ms.idx];
    if (d === '0') {
      dropSession(mediaPlayerSessions, id);
      return res.send(`go_to_folder=${chatDir}`);
    }
    if (d === '5') ms.idx = (ms.idx + 1) % items.length;
    else if (d === '6') ms.idx = (ms.idx - 1 + items.length) % items.length;
    else if (d === '1') {
      dropSession(mediaPlayerSessions, id);
      queuePlayInChat((ph + '_') + idOf(q), ph, mem, cur, cur.resume || cur.bookmark || null);
      return res.send(`go_to_folder=${chatDir}`);
    } else if (d === '2') {
      ms.pendingEntryId = cur.id;
      const toMail = defaultRecipient({ ph, callerMem: mem });
      if (!toMail) {
        ms.state = 'record_email';
        ms.n++; ms.p = 'MPE' + ms.e + ms.n; ms.recName = 'mpe' + ms.e + 'n' + ms.n;
        const ref = await sysClip(ms, 'עדיין לא שמורה לך כתובת מייל. אמור כעת באנגלית את כתובת המייל שלך ובסיום הקש סולמית', 14000);
        return res.send(`read=${ref}=${ms.p},no,record,${mpDir},${ms.recName},no,,,3,45`);
      }
      ms.pendingEmailTo = toMail;
      ms.state = 'confirm_email';
      return say(`לשלוח את ${clip(cur.title, 45)} לכתובת: ${spellEmailForHebrewSpeech(toMail)}? לאישור ושליחה הקש 1, לביטול הקש 0.`, 'MPC', 12);
    } else if (d === '3') {
      return await promptMoveFolder(cur);
    } else if (d === '4') {
      const allFolders = ['הכל', ...getAllLibraryFolders(mem)].slice(0, 9);
      ms.viewFolders = allFolders;
      ms.state = 'pick_folder';
      const opts = allFolders.map((f, i) => `ל${f} הקש ${i + 1}`).join(', ');
      return say(`בחירת תת תיקייה להצגה: ${opts}. לחזרה הקש 0.`, 'MPV', 12);
    } else if (d === '7') {
      const delId = cur.id;
      const delDir = cur.dir;
      const r = await updateCallerMemory(ph, m => { m.library = (m.library || []).filter(e => e.id !== delId); });
      mem = r.mem || mem;
      if (delDir) deleteYemotPath(delDir);
      items = getFilteredItems(mem, ms.folder);
      if (!items.length) return leave('ההשמעה נמחקה ואין השמעות נוספות בנגן. חוזר לשיחה', ms);
      if (ms.idx >= items.length) ms.idx = 0;
    } else if (d === '9') {
      const r = await updateCallerMemory(ph, m => {
        const e = (m.library || []).find(x => x.id === cur.id);
        if (e) e.favorite = !e.favorite;
      });
      mem = r.mem || mem;
      items = getFilteredItems(mem, ms.folder);
      if (ms.idx >= items.length) ms.idx = 0;
    }
  }

  const cur = items[ms.idx];
  const fLabel = defaultFolderForEntry(cur);
  const favNote = cur.favorite ? ' (מועדף)' : '';
  const folderHead = ms.folder === 'הכל' ? `כל ההשמעות` : `תיקיית ${ms.folder}`;
  const prompt = `נגן ההשמעות השמורות, ${folderHead}, פריט ${ms.idx + 1} מתוך ${items.length}: ${clip(cur.title, 70)}${favNote}, בתיקיית ${fLabel}. להשמעה הקש 1, לשליחה למייל 2, להעברה לתת תיקייה 3, למעבר בין תיקיות 4, להשמעה הבאה 5, לקודמת 6, למחיקה 7, למועדפים 9, לחזרה לנחום 0.`;
  return say(prompt, 'MPB', 10);
}

// ============================================================================
// שלוחת סימניות אישית (/bookmarks ושלוחה 6)
// ============================================================================
const bookmarkSessions = {};
const dropSession = (store, id) => {
  if (store[id]) cleanupReplyFiles(store[id]);
  delete store[id];
};

// מעביר השמעה לשיחה הראשית, שם אפשר להמתין להורדה אם צריך
function queuePlayInChat(callKey, ph, mem, item, position) {
  let s = calls[callKey];
  if (!s) {
    s = calls[callKey] = newSession('/' + CHAT_EXT, EXT_FIRST.sys, EXT_FIRST.g, {
      id: callKey.split('_').pop(), ph, callerMem: mem, vc: (mem && mem.vc) || '', pace: (mem && mem.pace) || '', len: (mem && mem.len) || ''
    });
    activeCallsByPhone[ph] = callKey;
  }
  s.t = Date.now();
  s.inPlayer = null;
  s.mode = 'menu';
  s.pendingPlay = { item, position };
}

function listBookmarks(mem) {
  const favorites = (mem.library || []).filter(e => e.favorite).sort((a, b) => b.addedAt - a.addedAt);
  const known = new Set(favorites.map(e => e.audioUrl));
  const legacy = (mem.bookmarks || []).filter(b => b.audioUrl && !known.has(b.audioUrl))
    .map(b => ({ legacy: true, id: b.id, title: b.title, audioUrl: b.audioUrl, type: 'episode', savedAt: b.savedAt }));
  return [...favorites, ...legacy];
}

async function handleBookmarks(req, res) {
  const q = { ...req.query, ...req.body };
  const ph = phoneOf(q);
  const id = 'bm_' + (ph || '') + '_' + idOf(q);
  const chatDir = '/' + CHAT_EXT;
  res.type('text/plain');

  if (q.hangup === 'yes') {
    dropSession(bookmarkSessions, id);
    return res.send('noop=bye');
  }

  const leave = async (text, session) => {
    const ref = await sysClip(session || { d: chatDir }, text, 15000);
    delete bookmarkSessions[id];
    return res.send(`id_list_message=${ref}&go_to_folder=${chatDir}`);
  };
  if (!ph) return leave('שלוחת הסימניות זמינה רק למספר טלפון מזוהה. חוזר לשיחה');

  const mem = await loadCallerMemory(ph);
  if (mem.unsafe) return leave('לא הצלחתי לטעון את הסימניות כרגע. חוזר לשיחה');

  // בלי דיווח מהנגן: מקש 9 מגיע לכאן, שומר סימנייה וחוזר להשמעה
  const activeKey = activeCallsByPhone[ph];
  const active = activeKey ? calls[activeKey] : null;
  if (!PLAYER_API_ENABLED && !bookmarkSessions[id] && active && active.inPlayer && active.inPlayer.dir) {
    const { dir, title } = active.inPlayer;
    const r = await updateCallerMemory(ph, m => { const e = m.library.find(x => x.dir === dir); if (e) e.favorite = true; return !!e; });
    const ref = await sysClip(active, r.saved && r.result ? `${title} נשמר בסימניות. ממשיך בהשמעה` : 'לא הצלחתי לשמור את הסימנייה', 15000);
    return res.send(`id_list_message=${ref}&go_to_folder=${dir}`);
  }

  let bs = bookmarkSessions[id];
  if (!bs) bs = bookmarkSessions[id] = { d: chatDir, vc: mem.vc || '', pace: mem.pace || '', idx: 0, n: 0, p: '', rFiles: [], t: 0, e: crypto.randomBytes(3).toString('hex') };
  bs.t = Date.now();

  let items = listBookmarks(mem);
  if (!items.length) return leave('אין לך עדיין סימניות שמורות. חוזר לשיחה עם נחום', bs);
  if (bs.idx >= items.length) bs.idx = 0;

  const d = bs.p ? digitsOf(q[bs.p]) : '';
  if (isRootMenuKey(d)) {
    dropSession(bookmarkSessions, id);
    return res.send('go_to_folder=/');
  }
  if (d === '0' || d === '8') {
    dropSession(bookmarkSessions, id);
    return res.send(`go_to_folder=${chatDir}`);
  }
  if (d === '5') bs.idx = (bs.idx + 1) % items.length;
  else if (d === '6') bs.idx = (bs.idx - 1 + items.length) % items.length;
  else if (d === '3') {
    const gone = items[bs.idx];
    await updateCallerMemory(ph, m => {
      if (gone.legacy) m.bookmarks = m.bookmarks.filter(b => b.id !== gone.id);
      else { const e = m.library.find(x => x.dir === gone.dir); if (e) { e.favorite = false; e.bookmark = null; } }
    });
    items = listBookmarks(mem);
    if (!items.length) return leave('הסימניה הוסרה ואין סימניות נוספות', bs);
    if (bs.idx >= items.length) bs.idx = 0;
  } else if (d === '1') {
    const chosen = items[bs.idx];
    dropSession(bookmarkSessions, id);
    queuePlayInChat((ph + '_') + idOf(q), ph, mem, chosen, chosen.bookmark || chosen.resume || null);
    return res.send(`go_to_folder=${chatDir}`);
  }

  const cur = items[bs.idx];
  const prompt = `סימניה ${bs.idx + 1} מתוך ${items.length}: ${cur.title}. להפעלה הקש 1, להסרה 3, לסימניה הבאה 5, לקודמת 6, לחזרה לשיחה 8 או 0.`;
  cleanupReplyFiles(bs);
  bs.n++; bs.p = 'BM' + bs.e + bs.n;
  const built = await ttsUploadChain(bs, prompt, Date.now() + 30000, { voice: VOICE_BY[bs.vc], pace: bs.pace }, 'bm' + bs.e + bs.n).catch(() => null);
  bs.rFiles = (built && built.files) ? built.files : [];
  const chain = (built && built.chain) ? built.chain : await sysClip({ d: chatDir }, prompt, 15000);
  return res.send('read=' + chain + '=' + bs.p + ',no,1,1,9' + TAP_EMPTY);
}

// ============================================================================
// שלוחת היסטוריה עם הקראת כותרי שיחה (/history ושלוחה 9)
// ============================================================================
const histSessions = {};

async function handleHistory(req, res) {
  const q = { ...req.query, ...req.body };
  const ph = phoneOf(q);
  const id = 'h_' + (ph || '') + '_' + idOf(q);
  const chatDir = '/' + CHAT_EXT;
  res.type('text/plain');

  if (q.hangup === 'yes') {
    dropSession(histSessions, id);
    return res.send('noop=bye');
  }

  const leave = async (text, session) => {
    const ref = await sysClip(session || { d: chatDir }, text, 15000);
    delete histSessions[id];
    return res.send(`id_list_message=${ref}&go_to_folder=${chatDir}`);
  };
  if (!ph) return leave('היסטוריית השיחות זמינה רק למספר טלפון מזוהה');

  const mem = await loadCallerMemory(ph);
  if (mem.unsafe) return leave('לא הצלחתי לטעון את ההיסטוריה כרגע');
  let hs = histSessions[id];
  if (!hs) {
    hs = histSessions[id] = {
      d: chatDir, vc: mem.vc || '', pace: mem.pace || '',
      n: 0, idx: 0, state: 'browse', p: '', rFiles: [], t: 0, e: crypto.randomBytes(3).toString('hex')
    };
  }
  hs.t = Date.now();

  const convs = mem.conversations;
  if (!convs.length) return leave('אין לך עדיין שיחות שמורות בהיסטוריה. עובר לשיחה חדשה', hs);
  if (hs.idx >= convs.length) hs.idx = 0;

  const say = async (text, prefix, wait = 9) => {
    cleanupReplyFiles(hs);
    hs.n++; hs.p = prefix + hs.e + hs.n;
    const built = await ttsUploadChain(hs, text, Date.now() + 45000, { voice: VOICE_BY[hs.vc], pace: hs.pace }, prefix.toLowerCase() + hs.e + hs.n).catch(() => null);
    hs.rFiles = (built && built.files) ? built.files : [];
    const chain = (built && built.chain) ? built.chain : await sysClip({ d: chatDir }, text, 15000);
    return res.send('read=' + chain + '=' + hs.p + ',no,1,1,' + wait + TAP_EMPTY);
  };

  const d = hs.p ? digitsOf(q[hs.p]) : '';
  if (isRootMenuKey(d)) {
    dropSession(histSessions, id);
    return res.send('go_to_folder=/');
  }

  if (hs.state === 'pick_from_titles') {
    hs.state = 'browse';
    const picked = parseInt(d, 10) - 1;
    if (picked >= 0 && picked < Math.min(5, convs.length)) hs.idx = picked;
  } else if (hs.state === 'confirm_del') {
    hs.state = 'browse';
    if (d === '1') {
      const goneId = hs.delId;
      await updateCallerMemory(ph, m => { m.conversations = m.conversations.filter(c => c.id !== goneId); });
      if (!mem.conversations.length) return leave('השיחה נמחקה ואין שיחות נוספות', hs);
      if (hs.idx >= mem.conversations.length) hs.idx = 0;
    }
  } else if (hs.state === 'confirm_email') {
    hs.state = 'browse';
    const pe = hs.pendingEmail;
    hs.pendingEmail = null;
    let msg = 'שליחת המייל בוטלה.';
    if (d === '1' && pe) {
      msg = 'תמליל השיחה נשלח למייל שלך.';
      try {
        await sendViaGasEmail({ to: pe.to, subject: `תמליל שיחה מקו AI: ${pe.title}`, body: pe.body, files: [] }, Date.now() + 30000);
      } catch (e) {
        console.error('history email:', e.message);
        msg = 'לא ניתן היה לשלוח את המייל כעת.';
      }
    }
    return say(msg + ' להשמעה הקש 1, להמשך השיחה 2, לשיחה הבאה 5, לסימניות 8, ליציאה 0.', 'HM', 8);
  } else if (hs.p) {
    const cur = convs[hs.idx];
    if (d === '0') {
      dropSession(histSessions, id);
      return res.send('go_to_folder=/');
    }
    if (d === '8' && HISTORY_EXT) {
      dropSession(histSessions, id);
      return res.send(`go_to_folder=/${HISTORY_EXT}/8`);
    }
    if (d === '5') hs.idx = (hs.idx + 1) % convs.length;
    else if (d === '6') hs.idx = (hs.idx - 1 + convs.length) % convs.length;
    else if (d === '7') {
      hs.state = 'pick_from_titles';
      const top5 = convs.slice(0, 5).map((c, i) => `לשיחה ${i + 1}, בנושא ${c.title}, מתאריך ${c.updatedAt}, הקש ${i + 1}.`).join(' ');
      return say(`רשימת כותרי השיחות האחרונות שלך: ${top5}`, 'HT');
    } else if (d === '3') {
      hs.state = 'confirm_del';
      hs.delId = cur.id;
      return say('לאישור מחיקת השיחה הקש 1, לביטול הקש 2', 'HD', 7);
    } else if (d === '1') {
      // מקריאים את ארבע ההחלפות האחרונות בקיצור; התמליל המלא נשלח למייל
      const turns = cur.turns.slice(-4);
      const speech = `כותרת השיחה: ${cur.title}. ` +
        turns.map(t => `שאלה: ${clip(t.q, 150)}. תשובה: ${clip(t.a, 400)}.`).join(' ') +
        ' סוף ההקראה. להמשך השיחה הקש 2, לתמליל המלא למייל 4, לשיחה הבאה 5, לסימניות 8, ליציאה 0.';
      return say(speech, 'HP');
    } else if (d === '4') {
      const toMail = defaultRecipient({ ph, callerMem: mem });
      if (!toMail) {
        return say('עדיין לא שמורה לך כתובת מייל. אמור לנחום בשיחה מה כתובת המייל שלך כדי לשמור אותה. להשמעה הקש 1, להמשך השיחה 2, לבאה 5, לסימניות 8, ליציאה 0.', 'HM', 8);
      }
      const body = cur.turns.map((t, i) => `### שאלה ${i + 1}: ${t.q}\n${t.a}`).join('\n\n---\n\n');
      hs.state = 'confirm_email';
      hs.pendingEmail = { to: toMail, title: cur.title, body };
      const spelled = spellEmailForHebrewSpeech(toMail);
      return say(`לשלוח את תמליל השיחה לכתובת: ${spelled}? לאישור ושליחה הקש 1, לביטול הקש 0.`, 'HMC', 10);
    } else if (d === '2') {
      const callKey = ph + '_' + idOf(q);
      const old = calls[callKey];
      if (old) { if (old.job) old.job.cancelled = true; cleanupReplyFiles(old); }
      calls[callKey] = newSession(chatDir, EXT_FIRST.sys, EXT_FIRST.g, {
        id: idOf(q), ph, vc: hs.vc, pace: hs.pace, len: mem.len || '', callerMem: mem,
        convId: cur.id, h: historyFromConversation(cur), resumeTitle: cur.title
      });
      activeCallsByPhone[ph] = callKey;
      dropSession(histSessions, id);
      return res.send(`go_to_folder=${chatDir}`);
    }
  }

  const list = mem.conversations;
  const active = list[hs.idx];
  return say(`שיחה ${hs.idx + 1} מתוך ${list.length}. ${active.title}, מתאריך ${active.updatedAt}. להשמעה הקש 1, להמשך השיחה 2, למחיקה 3, למייל 4, לבאה 5, לקודמת 6, לרשימת הכותרות 7, לסימניות שמורות 8, ליציאה 0.`, 'HB');
}

// ============================================================================
// נתיבי HTTP, דף סטטוס ובדיקה עצמית
// ============================================================================
app.get('/', (q, r) => r.send('ok'));

const authorized = req => !API_SECRET || String((req.query && req.query.key) || (req.body && req.body.key) || '') === API_SECRET;

app.get('/status', (req, res) => {
  if (!authorized(req)) return res.status(403).send('forbidden');
  const info = nowIsraelInfo();
  const u = usageSummary();
  const paidCfg = getPaidModelConfig();
  res.type('text/html').send(buildRichRtlEmailHtml({
    subject: `סטטוס מערכת נחום AI ${VERSION}`,
    badgeText: `פעיל • ${info.humanHe}`,
    bodyText: [
      '## רכיבים',
      `- **מודלי טקסט (ברירת מחדל חינמית):** \`${TEXT_MODELS.join(', ')}\``,
      `- **מודלי תשלום Opt-in (Neon / Carbon / Lyria):** ${getPaidGeminiKeys().length ? `מוגדר (${getPaidGeminiKeys().length} מפתחות • \`${paidCfg.neon}\`, \`${paidCfg.carbon}\`, \`${paidCfg.lyria}\`)` : 'כבוי (הגדר GEMINI_PAID_API_KEYS ברנדר להפעלה מפורשת)'}`,
      `- **עדכון עצמאי של משתנים ברנדר:** ${process.env.RENDER_API_KEY ? 'מוכן (דורש אישור מקש 1)' : 'לא מוגדר'}`,
      `- **מנוע קול:** ${TTS_ENGINE === 'cloud' ? 'Google Cloud TTS, קול `' + cloudVoiceName(VOICE) + '`' : 'Gemini'} (גיבוי: \`${TTS_LIST.join(', ')}\`)`,
      `- **חשיבה עמוקה:** \`${GROQ_REASONING_MODELS.join(', ')}\``,
      `- **שגיאת קול ענן אחרונה:** ${cloudLastError || 'אין'}`,
      `- **סינגלים במאגר:** ${musicStore.tracks.length}`,
      `- **שיחות פעילות:** ${Object.keys(calls).length} | **משימות רקע:** ${Object.keys(bgTasksByPhone).length} | **הקלטות פעילות:** ${activeLiveRecordings.size} | **הקלטות מתוזמנות:** ${scheduledRecordingsCache.filter(x => x.status === 'pending').length}`,
      `- **שמירת מקום עצירה בנגן + שלוחת נגן השמורות (/${MEDIA_PLAYER_EXT}):** ${PLAYER_API_ENABLED ? 'פעילה' : 'כבויה (לא ידועה כתובת ציבורית)'}`,
      '## צריכה היום',
      `- **בקשות:** ${u.turns} | **תווי קול בענן החודש:** ${cloudCharsThisMonth()}`,
      `- **הורדות מיוטיוב היום:** ${getYtDailyState().count} / ${DAILY_DOWNLOAD_LIMIT}`,
      ...u.lines,
      `- **הערכת עלות טקסט וקול Gemini לפי מחירון בתשלום:** כ-$${u.estimated_usd}`
    ].join('\n')
  }));
});

let selftestCache = null;

async function runSelftest() {
  const deadline = Date.now() + 40000;
  const checks = {};
  const check = async (name, configured, fn) => {
    if (!configured) { checks[name] = { ok: false, skipped: 'לא מוגדר' }; return; }
    const t0 = Date.now();
    try { checks[name] = { ok: true, ...(await fn()), latency_ms: Date.now() - t0 }; }
    catch (e) { checks[name] = { ok: false, error: String(e.message).slice(0, 220), latency_ms: Date.now() - t0 }; }
  };
  const must = (cond, msg) => { if (!cond) throw new Error(msg); };

  await Promise.all([
    check('gemini_text', KEYS.length, async () => {
      const r = await textGen({ contents: [{ role: 'user', parts: [{ text: 'ענה במילה אחת: תקין' }] }] }, deadline, 'minimal');
      must(responseText(r), 'תשובה ריקה');
      return { model: r._model };
    }),
    check('google_cloud_tts', CLOUD_TTS_KEY, async () => {
      const buf = await cloudTts('בדיקה', deadline, { voice: VOICE });
      return { voice: cloudVoiceName(VOICE), bytes: buf.length };
    }),
    check('gemini_tts_backup', TTS_KEYS.length, async () => {
      const buf = await geminiTts('בדיקה', deadline, { voice: VOICE });
      return { models: TTS_LIST, bytes: buf.length };
    }),
    check('google_maps_and_places', MAPS_KEY, async () => {
      const [places, routes] = await Promise.all([
        queryGooglePlacesIL('תחנה מרכזית ירושלים', 1, deadline),
        computeRoutesV2Call({ address: 'רבי עקיבא 100 בני ברק' }, { address: 'תחנה מרכזית ירושלים' }, 'TRANSIT', nextMorningIsraelIso(), null, deadline)
      ]);
      must(places.length, 'Places לא החזיר תוצאות');
      must(routes.routes.length, routes.errorMsg || 'Routes לא החזיר מסלולים');
      return { routes: routes.routes.length };
    }),
    check('google_weather', MAPS_KEY, async () => {
      const w = await googleWeather({ lat: 32.08, lon: 34.83 }, 1, deadline);
      return { temperature_c: w.current.temperature_c };
    }),
    check('cloudflare_flux', CF_ACCOUNTS.length, async () => {
      const img = await generateOneCloudflareImage('A minimalist blue geometric icon on white background', '1:1', deadline);
      must(img && img.base64 && img.base64.length > 500, 'לא התקבלה תמונה');
      return { model: CF_IMAGE_MODEL, accounts: CF_ACCOUNTS.length };
    }),
    check('backup_image_search', true, async () => {
      const found = await searchWebImagesMultiEngine({ query: 'Jerusalem', queryEnglish: 'Jerusalem', limit: 2 });
      const urls = (found && Array.isArray(found.urls)) ? found.urls : [];
      must(urls.length > 0, 'לא חזרו תמונות');
      return { sources: (found && found.sources) || [], results: urls.length };
    }),
    check('youtube', YOUTUBE_KEY, async () => {
      const r = await youtubeLookup('ניגון', false, deadline, 1);
      must(r.length, 'לא חזרו תוצאות');
      return { results: r.length };
    }),
    check('groq_search', GROQ_KEYS.length, async () => {
      const r = await singleGroqStaggeredQuery('בירת ישראל', 0, deadline);
      must(!r.error, r.error);
      return { model: r.model_used };
    }),
    check('yemot_api', TOKEN, async () => {
      const j = await ymGet('GetIVR2Dir', { path: 'ivr2:/' + CHAT_EXT });
      must(j.responseStatus === 'OK', j.message || 'שגיאה');
      return {};
    }),
    check('music_sources', true, async () => {
      const tracks = await getMusicCatalog(true);
      must(tracks.length, 'לא נשאבו סינגלים מאף מקור');
      return { tracks: tracks.length, sources: [...new Set(tracks.map(t => t.source))] };
    }),
    check('israeli_full_song', true, async () => {
      const res = await findFullSongs({ artist: 'נועה קירל', aliases: ['Noa Kirel'], title: 'יוניקורן', limit: 2 });
      must(res.status === 'ok' && res.songs.length > 0, 'לא נמצא שיר מלא לבדיקה');
      const tmpTest = path.join(os.tmpdir(), 'st_song_' + crypto.randomBytes(3).toString('hex') + '.mp3');
      try {
        await downloadMediaSmart(res.songs[0], tmpTest, deadline, 40 * 1024 * 1024);
        const bytes = fs.statSync(tmpTest).size;
        must(bytes > 500000, 'הקובץ שירד קטן מדי');
        return { title: res.songs[0].title, source: res.songs[0].source, downloaded_bytes: bytes };
      } finally {
        fs.rm(tmpTest, { force: true }, () => {});
      }
    }),
    check('live_radio_relay', FFMPEG, async () => {
      const tmpHls = path.join(os.tmpdir(), 'st_rad_hls_' + crypto.randomBytes(3).toString('hex') + '.wav');
      const tmpGlz = path.join(os.tmpdir(), 'st_rad_glz_' + crypto.randomBytes(3).toString('hex') + '.wav');
      try {
        await Promise.all([
          pipeHlsToFfmpeg(LIVE_RADIO_STATIONS[0].url, [
            '-y', '-t', '3', '-vn', '-ar', '8000', '-ac', '1', '-c:a', 'pcm_s16le', '-f', 'wav', tmpHls
          ], { timeoutMs: 16000 }),
          pipeUrlToFfmpeg(LIVE_RADIO_STATIONS[2].url, [
            '-y', '-t', '2', '-vn', '-ar', '8000', '-ac', '1', '-c:a', 'pcm_s16le', '-f', 'wav', tmpGlz
          ], { timeoutMs: 12000 })
        ]);
        const kanBytes = fs.statSync(tmpHls).size;
        const glzBytes = fs.statSync(tmpGlz).size;
        must(kanBytes > 30000, `זרם HLS כאן רשת ב קצר מדי (${kanBytes} בייט)`);
        must(glzBytes > 15000, `זרם גלי צהל קצר מדי (${glzBytes} בייט)`);
        return { kan_bet_hls_bytes: kanBytes, glz_mp3_bytes: glzBytes };
      } finally {
        fs.rm(tmpHls, { force: true }, () => {});
        fs.rm(tmpGlz, { force: true }, () => {});
      }
    }),
    check('live_tv_news', FFMPEG, async () => {
      const specs = [
        { sub: 'tv14', key: 'ch14' },
        { sub: 'tv11', key: 'ch11' },
        { sub: 'tv12', key: 'ch12' },
        { sub: 'tv13', key: 'ch13' }
      ];
      const out = {};
      const errors = {};
      let passed = 0;
      await Promise.all(specs.map(async ({ sub, key }) => {
        const st = LIVE_RADIO_STATIONS.find(x => x.sub === sub);
        const tmpWav = path.join(os.tmpdir(), `st_${sub}_${crypto.randomBytes(3).toString('hex')}.wav`);
        try {
          must(st, `חסרה תחנה ${sub}`);
          const urls = st.resolveUrl
            ? [await st.resolveUrl(0)]
            : [st.url, ...(st.fallbackUrls || [])].filter(Boolean);
          let bytes = 0;
          let lastErr = null;
          for (const u of urls) {
            try {
              await pipeHlsToFfmpeg(u, [
                '-y', '-t', '2', '-vn', '-ar', '8000', '-ac', '1', '-c:a', 'pcm_s16le', '-f', 'wav', tmpWav
              ], { timeoutMs: 18000, headers: st.headers });
              bytes = fs.statSync(tmpWav).size;
              if (bytes > 15000) break;
            } catch (e) {
              lastErr = e;
            }
          }
          out[`${key}_bytes`] = bytes;
          if (bytes > 15000) passed++;
          else errors[key] = (lastErr && lastErr.message) || `קטן מדי (${bytes} בייט)`;
        } catch (e) {
          out[`${key}_bytes`] = 0;
          errors[key] = e.message;
        } finally {
          fs.rm(tmpWav, { force: true }, () => {});
        }
      }));
      must((out.ch14_bytes || 0) > 15000, `ערוץ 14 נכשל: ${errors.ch14 || out.ch14_bytes}`);
      must(passed >= 3, `פחות מ-3 ערוצי טלוויזיה חיים עברו (${JSON.stringify(errors)})`);
      return { ...out, passed, errors };
    }),
    check('fon_downloader', process.env.FON_DOWNLOADER_URL, async () => {
      const h = await checkFonDownloaderHealth(20000);
      must(h && h.ok, 'שירות fon-downloader לא זמין');
      const res = await resolveViaFonDownloader('https://www.youtube.com/watch?v=jNQXAC9IVRw', { mode: 'audio', timeoutMs: 28000 });
      return {
        ytdlp_version: h.ytdlp_version,
        pot_server_ok: !!h.pot_server_ok,
        cookies_configured: !!h.cookies_configured,
        proxy_configured: !!h.proxy_configured,
        warp_ok: !!h.warp_ok,
        resolve_ok: !!(res && res.streamUrl)
      };
    }),
    check('news_hub', true, async () => {
      const [articles, kan, glz] = await Promise.all([
        fetchComprehensiveNewsArticles(6),
        fetchShowEpisodes('https://www.spreaker.com/show/6095076/episodes/feed', 2),
        fetchShowEpisodes('https://omny.fm/shows/newsbulletin/playlists/podcast.rss', 2)
      ]);
      must(articles.length > 0 && kan.episodes.length > 0 && glz.episodes.length > 0, 'מקור חדשות אחד או יותר לא חזר');
      return {
        articles: articles.length,
        kan_dur_sec: kan.episodes[0].durationSec || null,
        glz_dur_sec: glz.episodes[0].durationSec || null
      };
    }),
    check('weather_hub', true, async () => {
      const w = await weatherModule.fetchDetailedForecast(weatherModule.DEFAULT_CITY, { days: 14, mapsKey: MAPS_KEY, deadline });
      must(w && w.forecast && w.forecast.length >= 14, 'לא התקבלו 14 ימי תחזית');
      return { place: w.place, source: w.source, days: w.forecast.length, ims_days: Object.keys(w.imsCountryDays || {}).length };
    }),
    check('tzintuk_setup', TOKEN, async () => {
      const [sess, ext58, lists, incoming] = await Promise.all([
        ymGet('GetSession', {}),
        readYemotText(`ivr2:/${CHAT_EXT}/8/ext.ini`),
        fetchFreeTzintukLists(true),
        ymGet('GetIncomingCalls', {}).catch(() => null)
      ]);
      must(sess.responseStatus === 'OK', sess.message || 'GetSession failed');
      const tzintukEndOk = ext58.status === 'ok' && new RegExp(`tzintuk_end=/${CHAT_EXT}\\b`).test(ext58.contents || '') && !/tzintuk_end_goto=/.test(ext58.contents || '');
      const activeSubs = Array.isArray(lists) ? lists.reduce((sum, l) => sum + Number((l && (l.active ?? l.subscribers)) || 0), 0) : 0;
      must(tzintukEndOk, 'הגדרת tzintuk_end בשלוחת הצנתוקים אינה תקינה');
      must(Array.isArray(lists), 'TzintukimListManagement לא החזיר רשימות');
      return {
        units: sess.units,
        free_tzintuk_ext_ready: ext58.status === 'ok',
        tzintuk_end_ok: tzintukEndOk,
        lists_count: lists.length,
        active_subscribers: activeSubs,
        incoming_calls_api_ok: !!(incoming && incoming.responseStatus === 'OK')
      };
    }),
    check('edge_cache', !!(process.env.EDGE_CACHE_URL || process.env.FON_DOWNLOADER_URL), async () => {
      const base = edgeCacheBase();
      const r = await safeFetch(`${base}/cache/stats`, { timeoutMs: 12000, headers: downloaderHeaders(false) });
      must(r.ok, `HTTP ${r.status}`);
      const j = JSON.parse(await readTextLimited(r, 64 * 1024));
      must(j && j.ok, 'edge cache unhealthy');
      return { base, entries: j.entries ?? null, hits: j.hits ?? null, hit_rate_pct: j.hit_rate_pct ?? null };
    }),
    check('ffmpeg', true, async () => {
      must(FFMPEG, 'ffmpeg לא זמין');
      await execFileP(FFMPEG, ['-version'], { timeout: 8000 });
      return {};
    })
  ]);

  checks.config = {
    version: VERSION,
    israel_clock: nowIsraelInfo().humanHe,
    text_models: TEXT_MODELS,
    tts_engine: TTS_ENGINE,
    email_configured: !!(GAS_MAIL_URL && TARGET_EMAIL),
    player_position_reporting: PLAYER_API_ENABLED,
    public_url_known: !!PUBLIC_URL,
    weather_ext: WEATHER_EXT,
    downloader_configured: !!process.env.FON_DOWNLOADER_URL,
    edge_cache_configured: !!(process.env.EDGE_CACHE_URL || process.env.FON_DOWNLOADER_URL)
  };
  const core = ['gemini_text', 'yemot_api', 'ffmpeg'];
  const ok = core.every(k => checks[k].ok) && (checks.google_cloud_tts.ok || checks.gemini_tts_backup.ok);
  return { ok, checks };
}

app.get('/selftest', async (req, res) => {
  if (!authorized(req)) return res.status(403).send('forbidden');
  try {
    // תוצאה נשמרת ל-10 דקות כדי שאי אפשר יהיה לבזבז מכסה ברענון חוזר
    if (!selftestCache || Date.now() - selftestCache.at > 600000) {
      selftestCache = { at: Date.now(), promise: runSelftest() };
    }
    const result = await selftestCache.promise;
    res.status(result.ok ? 200 : 207).json(result);
  } catch (e) {
    selftestCache = null;
    res.status(500).json({ ok: false, error: e.message });
  }
});

async function handleYemot(req, res) {
  const q = { ...req.query, ...req.body };
  const rawId = idOf(q);
  const ph = phoneOf(q);
  // מפתח שיחה מבודד לפי מספר טלפון + מזהה שיחה
  const callKey = (ph ? ph + '_' : '') + rawId;
  const rawExtDigits = String(q.ApiExtension || '').trim().replace(/^\/+|\/+$/g, '');

  if (WEATHER_EXT && (rawExtDigits === WEATHER_EXT || req.params.e === 'weather')) return await handleWeather(req, res);
  if (MEDIA_PLAYER_EXT && (rawExtDigits === MEDIA_PLAYER_EXT || req.params.e === 'media-player')) return await handleMediaPlayer(req, res);
  if (rawExtDigits === `${HISTORY_EXT}/8` || req.params.e === 'bookmarks' || (BOOKMARKS_EXT && rawExtDigits === BOOKMARKS_EXT)) return await handleBookmarks(req, res);
  if (HISTORY_EXT && rawExtDigits === HISTORY_EXT && !req.params.e) return await handleHistory(req, res);

  res.type('text/plain');
  const ext = EXTS[String(req.params.e || '')] || EXT_FIRST;
  const apiExt = normApiExt(q);
  const targetDir = req.params.e ? ext.d : (apiExt !== null ? apiExt : ('/' + CHAT_EXT));

  if (q.hangup === 'yes') {
    const old = calls[callKey];
    if (old) {
      // ניתוק באמצע עיבוד: התוצאה נשמרת ותוצע בשיחה הבאה
      if (old.job && !old.job.cancelled && old.ph && Date.now() - old.job.startedAt > 5000) finishDetached(old, old.job, { silent: true });
      else if (old.job) old.job.cancelled = true;
      old.job = null;
      cleanupReplyFiles(old);
      cleanupSessionFilesWorkspace(old);
      cleanupVoiceFeedState(old.voiceFeed);
    }
    if (ph && activeCallsByPhone[ph] === callKey) delete activeCallsByPhone[ph];
    delete calls[callKey];
    return res.send('noop=bye');
  }

  let s = calls[callKey];
  if (!s) {
    const mem = ph ? await loadCallerMemory(ph) : null;
    s = calls[callKey];
    if (!s) {
      s = calls[callKey] = newSession(targetDir, ext.sys, ext.g, {
        id: rawId, ph, apiExt, callerMem: mem,
        vc: (mem && mem.vc) || '', pace: (mem && mem.pace) || '', len: (mem && mem.len) || ''
      });
      // חזרה ישירה לשיחה אחרונה משלוחת "חזרה למקום האחרון" בראשי (/2 -> /resume)
      const pChat = ph && pendingChatResume.get(ph);
      if (pChat) {
        pendingChatResume.delete(ph);
        if (Date.now() - pChat.at < 45000 && mem && Array.isArray(mem.conversations)) {
          const conv = mem.conversations.find(c => c.id === pChat.convId) || mem.conversations[0];
          if (conv) { s.convId = conv.id; s.h = historyFromConversation(conv); s.resumeTitle = conv.title; }
        }
      }
      // אותה שיחת טלפון אחרי הפעלה מחדש של השרת: משחזרים את ההקשר
      if (!s.convId) {
        const last = mem && mem.lastCall;
        const conv = last && last.callId === rawId && mem.conversations.find(c => c.id === last.convId);
        if (conv) { s.convId = conv.id; s.h = historyFromConversation(conv); s.resumeTitle = conv.title; }
      }
    }
    if (ph) activeCallsByPhone[ph] = callKey;
  }
  const wasOtherExt = !!s.inOtherExt;
  s.inOtherExt = false;
  s.t = Date.now();
  s.callKey = callKey;
  if (s.apiExt === undefined) s.apiExt = apiExt;

  // בקשות של אותה שיחה מטופלות אחת אחרי השנייה
  const handle = async () => {
    if (s.job) return await holdStep(s, q);
    if (s.pendingPlay) {
      const { item, position } = s.pendingPlay;
      s.pendingPlay = null;
      return await startDirectPlay(s, item, position);
    }
    if (!s.mode) return await greet(s);
    if (s.mode === 'player') return await returnFromPlayer(s);
    if (wasOtherExt && !(s.p && q[s.p] !== undefined)) {
      const bgPrompt = await offerCompletedBgOnReturn(s);
      if (bgPrompt) return bgPrompt;
      if (s.pendingBgNotice) {
        const notice = s.pendingBgNotice;
        s.pendingBgNotice = '';
        return await speakAndReturn(s, `${notice}. ${MENU}`, Date.now() + 25000, 'ans', '');
      }
      return await tapAny(s, 'חזרת אליי');
    }
    return await turnStep(s, q);
  };
  const next = (s.chain || Promise.resolve()).then(handle, handle);
  s.chain = next.catch(() => {});
  res.send(await next);
}

// כל תקלה מחזירה את המתקשר לתפריט — לעולם לא משאירה את ימות המשיח בלי תשובה
async function recoveryResponse(req) {
  const q = { ...req.query, ...req.body };
  const ph = phoneOf(q);
  const s = calls[(ph ? ph + '_' : '') + idOf(q)];
  const path_ = String(req.path || '');
  if (s && /^\/yemot/.test(path_)) {
    s.job = null;
    return await tapAny(s, ERR);
  }
  const ref = await sysClip({ d: '/' + CHAT_EXT }, `${ERR}. ${MENU}`, 8000, 'sys_err');
  return `id_list_message=${ref}&go_to_folder=/${CHAT_EXT}`;
}

function safeRoute(handler, fallback) {
  return async (req, res) => {
    try {
      if (!authorized(req)) return res.status(403).type('text/plain').send('forbidden');
      await handler(req, res);
    } catch (e) {
      console.error('route error', req.path, e && e.stack ? e.stack.split('\n').slice(0, 3).join(' ') : e);
      if (res.headersSent) return;
      let body = fallback || '';
      if (!body) { try { body = await recoveryResponse(req); } catch (x) { body = `go_to_folder=/${CHAT_EXT}`; } }
      res.type('text/plain').send(body);
    }
  };
}

app.all('/resume', safeRoute(handleRootResume));
app.all('/player', safeRoute(handlePlayer, 'noop'));
app.all('/media-player', safeRoute(handleMediaPlayer));
app.all('/radio', safeRoute(handleLiveRadio));
app.all('/weather', safeRoute(handleWeather));
app.all('/history', safeRoute(handleHistory));
app.all('/bookmarks', safeRoute(handleBookmarks));
app.all(['/wake-recordings', '/cron/tick'], async (req, res) => {
  if (!authorized(req)) return res.status(403).type('text/plain').send('forbidden');
  try {
    const out = await checkScheduledRecordings(true);
    if (String((req.query && req.query.json) || '') === '1') {
      return res.json({ ok: true, ...out, active_recordings: activeLiveRecordings.size });
    }
    return res.type('text/plain').send('noop=wake_ok');
  } catch (e) {
    if (String((req.query && req.query.json) || '') === '1') {
      return res.status(500).json({ ok: false, error: e.message });
    }
    return res.type('text/plain').send('noop');
  }
});
app.all(['/yemot', '/yemot/:e'], safeRoute(handleYemot));

function isCookiesPageAuthorized(req) {
  const dlSec = String(process.env.DOWNLOADER_SECRET || '').trim();
  const given = String(
    (req.query && (req.query.key || req.query.secret))
    || (req.body && (req.body.key || req.body.secret))
    || req.headers['x-downloader-secret']
    || req.headers['x-api-key']
    || ''
  ).trim();
  if (!API_SECRET && !dlSec) return true;
  if (API_SECRET && given === API_SECRET) return true;
  if (dlSec && given === dlSec) return true;
  return false;
}

function parseAndValidateNetscapeCookies(raw) {
  const lines = String(raw || '').replace(/^\uFEFF/, '').split(/\r?\n/);
  const kept = ['# Netscape HTTP Cookie File'];
  let cookieCount = 0;
  let hasAuthCookies = false;
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    if (trimmed.startsWith('#HttpOnly_')) {
      const cols = trimmed.split('\t');
      if (cols.length >= 7) {
        kept.push(trimmed);
        cookieCount++;
        if (/^(SID|SAPISID|HSID|SSID|APISID|__Secure-1PSID|__Secure-3PSID|LOGIN_INFO)$/i.test(cols[5])) {
          hasAuthCookies = true;
        }
      }
      continue;
    }
    if (trimmed.startsWith('#')) continue;
    const cols = trimmed.split('\t');
    if (cols.length >= 7) {
      kept.push(trimmed);
      cookieCount++;
      if (/^(SID|SAPISID|HSID|SSID|APISID|__Secure-1PSID|__Secure-3PSID|LOGIN_INFO)$/i.test(cols[5])) {
        hasAuthCookies = true;
      }
    }
  }
  return {
    lines: cookieCount,
    hasAuthCookies,
    text: kept.join('\n') + '\n'
  };
}

app.get('/cookies/status', async (req, res) => {
  if (!isCookiesPageAuthorized(req)) {
    return res.status(403).json({ ok: false, error: 'נדרש מפתח גישה תקין (API_SECRET או DOWNLOADER_SECRET)' });
  }
  const yt = getYtDailyState();
  const vault = getCookiesVaultMeta();
  const dlHealth = await checkFonDownloaderHealth(15000).catch(e => ({ ok: false, error: e.message }));
  return res.json({
    ok: true,
    dailyLimit: DAILY_DOWNLOAD_LIMIT,
    ytDaily: { day: yt.day, count: yt.count, remaining: Math.max(0, DAILY_DOWNLOAD_LIMIT - yt.count) },
    vault,
    downloader: dlHealth
  });
});

app.post('/cookies', async (req, res) => {
  if (!isCookiesPageAuthorized(req)) {
    return res.status(403).json({ ok: false, error: 'נדרש מפתח גישה תקין (API_SECRET או DOWNLOADER_SECRET)' });
  }
  try {
    const b = req.body || {};
    let raw = typeof b.cookies_txt === 'string' ? b.cookies_txt : '';
    if (!raw && typeof b.cookies_b64 === 'string' && b.cookies_b64.trim()) {
      try { raw = Buffer.from(b.cookies_b64.trim(), 'base64').toString('utf8'); } catch (e) {}
    }
    const parsed = parseAndValidateNetscapeCookies(raw);
    if (!parsed.lines) {
      return res.status(400).json({ ok: false, error: 'קובץ העוגיות אינו תקין או ריק — יש לייצא בפורמט Netscape cookies.txt' });
    }
    const b64 = Buffer.from(parsed.text, 'utf8').toString('base64');
    const saved = await saveCookiesToVault(b64, parsed.lines, parsed.hasAuthCookies);
    const synced = await syncSavedCookiesToDownloader(true);
    return res.json({
      ok: Boolean(synced && synced.ok),
      lines: parsed.lines,
      hasAuthCookies: parsed.hasAuthCookies,
      vaultSaved: saved,
      downloaderSynced: Boolean(synced && synced.ok),
      downloaderMessage: (synced && (synced.message || synced.error)) || '',
      message: synced && synced.ok
        ? (parsed.hasAuthCookies
            ? `נשמר וסונכרן בהצלחה! (${parsed.lines} עוגיות, כולל עוגיות התחברות מאומתות)`
            : `נשמר וסונכרן (${parsed.lines} עוגיות), אך שים לב שלא זוהו עוגיות התחברות (SID/SAPISID/LOGIN_INFO)`)
        : `נשמר בקו (${saved ? 'וימות המשיח' : 'זיכרון'}), אך הסנכרון לשרת ההורדות נכשל: ${(synced && synced.error) || 'לא זמין'}`
    });
  } catch (e) {
    return res.status(500).json({ ok: false, error: String(e.message || e) });
  }
});

app.get('/cookies', (req, res) => {
  const needsKey = Boolean(API_SECRET || String(process.env.DOWNLOADER_SECRET || '').trim());
  const prefillKey = String((req.query && (req.query.key || req.query.secret)) || '').replace(/[<>"'&]/g, '');
  res.type('text/html').send(`<!DOCTYPE html>
<html lang="he" dir="rtl">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>עדכון עוגיות יוטיוב — נחום AI</title>
  <style>
    body{font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;background:#0f172a;color:#e2e8f0;margin:0;padding:22px;line-height:1.5}
    .wrap{max-width:740px;margin:0 auto}
    .card{background:#1e293b;border:1px solid #334155;border-radius:14px;padding:20px;margin-bottom:16px;box-shadow:0 8px 24px rgba(0,0,0,.25)}
    h1{margin:0 0 6px;font-size:22px;color:#38bdf8}
    h2{margin:0 0 10px;font-size:16px;color:#f8fafc}
    .grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:10px}
    .stat{background:#0f172a;border:1px solid #334155;border-radius:10px;padding:10px 12px}
    .stat .k{font-size:12px;color:#94a3b8}
    .stat .v{font-size:15px;font-weight:700;margin-top:2px}
    .ok{color:#4ade80}.warn{color:#fbbf24}.bad{color:#f87171}
    input,textarea{width:100%;box-sizing:border-box;background:#0f172a;color:#f1f5f9;border:1px solid #475569;border-radius:10px;padding:10px;font-family:inherit;font-size:14px;margin-bottom:10px}
    textarea{min-height:130px;font-family:monospace;font-size:12px;direction:ltr}
    .drop{border:2px dashed #38bdf8;border-radius:12px;padding:24px;text-align:center;cursor:pointer;background:rgba(56,189,248,.07);margin-bottom:12px}
    .drop.over{background:rgba(56,189,248,.18)}
    button{background:#0284c7;color:#fff;border:none;border-radius:10px;padding:10px 16px;font-size:14px;font-weight:600;cursor:pointer;margin-left:8px}
    button.sec{background:#475569}
    .msg{padding:10px 12px;border-radius:10px;margin-top:12px;display:none}
  </style>
</head>
<body>
<div class="wrap">
  <div class="card">
    <h1>ניהול עוגיות יוטיוב והגנת חסימה — קו AI</h1>
    <div style="color:#94a3b8;font-size:13px">שמירה קבועה בכספת הקו וסנכרון אוטומטי לשרת ההורדות (מגבלה יומית: ${DAILY_DOWNLOAD_LIMIT} הורדות מיוטיוב)</div>
  </div>
  <div class="card">
    <h2>סטטוס מערכת ומכסה יומית</h2>
    <div id="stats" class="grid">טוען נתונים...</div>
  </div>
  <div class="card">
    <h2>העלאת קובץ cookies.txt</h2>
    ${needsKey ? `<input id="keyIn" type="password" placeholder="מפתח גישה (API_SECRET או DOWNLOADER_SECRET)" value="${prefillKey}" />` : ''}
    <div class="drop" id="drop" onclick="document.getElementById('fileIn').click()">
      גרור ושחרר לכאן את <b>cookies.txt</b> או לחץ לבחירת הקובץ מהמחשב
      <input id="fileIn" type="file" accept=".txt,text/plain" style="display:none" />
    </div>
    <textarea id="txt" placeholder="# Netscape HTTP Cookie File&#10;או הדבק כאן את תוכן קובץ cookies.txt..."></textarea>
    <div>
      <button onclick="uploadCookies()">שמור וסנכרן עכשיו</button>
      <button class="sec" onclick="refreshStatus()">רענן סטטוס</button>
    </div>
    <div id="msg" class="msg"></div>
  </div>
</div>
<script>
const keyEl = document.getElementById('keyIn');
if (keyEl) {
  if (keyEl.value) localStorage.setItem('fon_ck_key', keyEl.value);
  else keyEl.value = localStorage.getItem('fon_ck_key') || '';
  keyEl.addEventListener('change', () => localStorage.setItem('fon_ck_key', keyEl.value.trim()));
}
function getKey(){ return keyEl ? keyEl.value.trim() : ''; }
function hdrs(json){ const h={}; if(json) h['Content-Type']='application/json'; const k=getKey(); if(k){ h['x-api-key']=k; h['x-downloader-secret']=k; } return h; }
function showMsg(t, ok){ const m=document.getElementById('msg'); m.style.display='block'; m.style.background=ok?'rgba(34,197,94,.16)':'rgba(239,68,68,.18)'; m.style.border='1px solid '+(ok?'#22c55e':'#ef4444'); m.textContent=t; }
async function refreshStatus(){
  try{
    const k=getKey();
    const r = await fetch('/cookies/status'+(k?'?key='+encodeURIComponent(k):''), {headers:hdrs(false)});
    const j = await r.json();
    if(!r.ok){ document.getElementById('stats').innerHTML='<div class="bad">'+(j.error||'נדרש מפתח גישה')+'</div>'; return; }
    const y = j.ytDaily || {};
    const d = j.downloader || {};
    const v = j.vault || {};
    document.getElementById('stats').innerHTML = [
      ['מכסת הורדות יוטיוב בקו', (y.count||0)+' / '+(j.dailyLimit||50)+' ('+(y.day||'')+')', (y.remaining>5?'ok':'warn')],
      ['שמירה בכספת הקו', v.configured ? (v.lines+' שורות'+(v.hasAuth?' (מאומת)':'')) : 'טרם נשמר', v.configured?(v.hasAuth?'ok':'warn'):'warn'],
      ['שרת ההורדות (PO-Token)', d.pot_server_ok ? 'פעיל' : (d.error||'בהתעוררות/כבוי'), d.pot_server_ok?'ok':'bad'],
      ['עוגיות בשרת ההורדות', d.cookies_configured ? (d.cookies_valid ? 'תקין ('+(d.cookies_lines||0)+' שורות)' : 'פג תוקף') : 'לא מוגדר', (d.cookies_configured&&d.cookies_valid)?'ok':'bad']
    ].map(([k,v,c])=>'<div class="stat"><div class="k">'+k+'</div><div class="v '+c+'">'+v+'</div></div>').join('');
  }catch(e){ document.getElementById('stats').textContent='שגיאה בטעינה: '+e.message; }
}
const drop = document.getElementById('drop');
drop.addEventListener('dragover', e=>{e.preventDefault();drop.classList.add('over');});
drop.addEventListener('dragleave', ()=>drop.classList.remove('over'));
drop.addEventListener('drop', async e=>{e.preventDefault();drop.classList.remove('over'); if(e.dataTransfer.files[0]) document.getElementById('txt').value=await e.dataTransfer.files[0].text();});
document.getElementById('fileIn').addEventListener('change', async e=>{ if(e.target.files[0]) document.getElementById('txt').value=await e.target.files[0].text(); });
async function uploadCookies(){
  const txt = document.getElementById('txt').value;
  if(!txt.trim()) return showMsg('יש לגרור קובץ cookies.txt או להדביק תוכן קודם', false);
  const r = await fetch('/cookies', {method:'POST', headers:hdrs(true), body:JSON.stringify({cookies_txt:txt})});
  const j = await r.json(); showMsg(j.message||j.error||'הושלם', !!j.ok); refreshStatus();
}
refreshStatus();
</script>
</body>
</html>`);
});

app.use((err, req, res, next) => {
  console.error('express error:', err && err.message);
  if (!res.headersSent) res.type('text/plain').send(`go_to_folder=/${CHAT_EXT}`);
});

// ============================================================================
// ניקוי שיחות ישנות ושמירה על השרת ער (Render חינמי נרדם אחרי 15 דקות בלי פניות)
// ============================================================================
function sweepSessions(now = Date.now()) {
  for (const [key, s] of Object.entries(calls)) {
    // מאזין בנגן יכול להיות מנותק מהשרת זמן רב
    const ttl = s.inPlayer ? 4 * 3600000 : 3600000;
    if (now - s.t > ttl && !s.job) {
      cleanupReplyFiles(s);
      cleanupSessionFilesWorkspace(s);
      if (s.ph && activeCallsByPhone[s.ph] === key) delete activeCallsByPhone[s.ph];
      delete calls[key];
    }
  }
  for (const store of [bookmarkSessions, histSessions, weatherSessions, mediaPlayerSessions]) {
    for (const [id, s] of Object.entries(store)) if (now - s.t > 3600000) dropSession(store, id);
  }
  for (const [id, rs] of Object.entries(radioSessions)) {
    if (now - rs.t > 3600000) {
      cleanupReplyFiles(rs);
      delete radioSessions[id];
    }
  }
}
setInterval(() => {
  sweepSessions();
  persistAudioRegistry().catch(() => {}); // כולל מונה תווי הקול החודשי
}, 600000).unref();

function isShabbatIsrael(now = Date.now()) {
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: 'Asia/Jerusalem',
      weekday: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false
    }).formatToParts(new Date(now));
    const map = {};
    for (const p of parts) map[p.type] = p.value;
    const day = map.weekday; // Sun, Mon, Tue, Wed, Thu, Fri, Sat
    const hour = parseInt(map.hour, 10) % 24;
    const minute = parseInt(map.minute, 10) || 0;
    // שבת: מיום שישי 16:00 ועד מוצאי שבת 19:30
    if (day === 'Sat' && (hour < 19 || (hour === 19 && minute < 30))) return true;
    if (day === 'Fri' && hour >= 16) return true;
    return false;
  } catch (e) { return false; }
}

function isSleepHoursIsrael(now = Date.now()) {
  if (isShabbatIsrael(now)) return true;
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: 'Asia/Jerusalem',
      hour: '2-digit',
      hour12: false
    }).formatToParts(new Date(now));
    const hour = parseInt((parts.find(p => p.type === 'hour') || {}).value, 10) % 24;
    // לילה: 01:00 עד 06:00 בבוקר
    return hour >= 1 && hour < 6;
  } catch (e) { return false; }
}

async function checkReminders() {
  const idx = await loadReminderIndex();
  const now = Date.now();
  for (const phone of idx) {
    const mem = await loadCallerMemory(phone);
    if (!mem || mem.unsafe || !(mem.reminders || []).length) continue;
    const due = mem.reminders.filter(r => !r.fired && r.dueMs <= now);
    if (!due.length) continue;
    const callState = await isCallerActiveInYemot(phone);
    const liveKey = activeCallsByPhone[phone];
    let tzSent = false;
    if (callState.inChat && liveKey && calls[liveKey]) {
      const txt = due.map(d => d.text).join(', ');
      calls[liveKey].pendingBgNotice = `תזכורת שביקשת: ${txt}`;
    } else if (!callState.inCall) {
      const res = await sendYemotTzintukDetailed(phone, { transferToFolder: CHAT_EXT });
      tzSent = !!res.ok;
    }
    await updateCallerMemory(phone, m => {
      for (const d of due) {
        const x = (m.reminders || []).find(y => y.id === d.id);
        if (x) {
          x.fired = true;
          x.tzintukSent = tzSent;
          if (callState.inChat) x.heard = true;
        }
      }
    });
  }
}

function needsKeepAlive(now = Date.now()) {
  if (process.env.KEEP_ALIVE === '0') return false;
  if (activeLiveRecordings.size > 0) return true;
  if (hasUpcomingScheduledRecording(now)) return true;
  if (isSleepHoursIsrael(now)) return false;
  if (process.env.KEEP_ALIVE === 'always') return true;
  return Object.values(calls).some(s => now - s.t < 3 * 3600000) ||
    Object.keys(bgTasksByPhone).length > 0 ||
    !!(followPhones && followPhones.size) ||
    !!(reminderPhones && reminderPhones.size);
}

const MAKO_LIVE_CANDIDATES = [
  { host: 'https://mako-streaming.akamaized.net', lp: '/n12/hls/live/20000821/k12rh/index.m3u8', rv: 'AKAMAI' },
  { host: 'https://mako-streaming.akamaized.net', lp: '/stream/hls/live/20000821/k12rh-dvr/index.m3u8', rv: 'AKAMAI' },
  { host: 'https://d2249b6f08tjt0.cloudfront.net', lp: '/k12dvr/index.m3u8?b-in-range=0-5600', rv: 'AWS' }
];

async function resolveMakoLiveUrl(attemptIdx = 0) {
  const cand = MAKO_LIVE_CANDIDATES[attemptIdx] || MAKO_LIVE_CANDIDATES[0];
  const u = `https://mass.mako.co.il/ClicksStatistics/entitlementsServicesV2.jsp?et=ngt&lp=${encodeURIComponent(cand.lp)}&rv=${cand.rv}`;
  const r = await fetch(u, {
    headers: {
      'User-Agent': DOWNLOAD_BROWSER_UA,
      'Accept': 'application/json, text/plain, */*',
      'Origin': 'https://www.mako.co.il',
      'Referer': 'https://www.mako.co.il/'
    },
    signal: AbortSignal.timeout(8000)
  });
  if (!r.ok) throw new Error(`Mako ticket HTTP ${r.status}`);
  const j = await r.json().catch(() => null);
  const rawTicket = j && j.caseId === '1' && j.tickets && j.tickets[0] && j.tickets[0].ticket;
  if (!rawTicket) throw new Error(`Mako ticket denied (caseId=${j && j.caseId})`);
  const ticket = decodeURIComponent(String(rawTicket).replace(/\+/g, ' '));
  const sep = cand.lp.includes('?') ? '&' : '?';
  return `${cand.host}${cand.lp}${sep}${ticket}`;
}

const LIVE_RADIO_STATIONS = [
  { sub: '1', category: 'radio', name: 'כאן רשת ב', url: 'https://r.il.cdn-redge.media/livehls/oil/kancdn-live/live/radio/kan_reshet_bet/live.livx/playlist.m3u8?renditions', fallbackUrls: ['https://playerservices.streamtheworld.com/api/livestream-redirect/KAN_BET.mp3'], headers: { Referer: 'https://www.kan.org.il/' } },
  { sub: '2', category: 'radio', name: 'רדיו 103 אף אם', url: 'https://cdn.cybercdn.live/103FM/Live/icecast.audio' },
  { sub: '3', category: 'radio', name: 'גלי צהל', url: 'https://glzwizzlv.bynetcdn.com/glz_mp3' },
  { sub: '4', category: 'radio', name: 'גלגלצ', url: 'https://glzwizzlv.bynetcdn.com/glglz_mp3' },
  { sub: '5', category: 'radio', name: 'גלי ישראל', url: 'https://cdn.cybercdn.live/Galei_Israel/Live/icecast.audio' },
  { sub: '6', category: 'radio', name: 'קול חי מיוזיק', url: 'https://live.kcm.fm/livemusic' },
  { sub: '7', category: 'radio', name: 'רדיו קול חי', url: 'https://live.kcm.fm/live-new' },
  { sub: '8', category: 'radio', name: 'רדיו קול ברמה', url: 'http://kb.cdnwz.net/kol_barama' },
  { sub: 'tv14', tvKey: '4', category: 'tv', name: 'ערוץ 14', isHls: true, url: 'https://r.il.cdn-redge.media/livehls/oil/ch14/live/ch14/live.livx/playlist.m3u8?renditions', fallbackUrls: ['https://r.il.cdn-redge.media/livehls/oil/ch14/live/ch14/live.livx/playlist.m3u8'], headers: { Referer: 'https://www.now14.co.il/' } },
  { sub: 'tv11', tvKey: '1', category: 'tv', name: 'כאן 11', isHls: true, url: 'https://kancdn.medonecdn.net/livehls/oil/kancdn-live/live/kan11/live.livx/playlist.m3u8?renditions', fallbackUrls: ['https://r.il.cdn-redge.media/livehls/oil/kancdn-live/live/kan11/live.livx/playlist.m3u8?renditions'], headers: { Referer: 'https://www.kan.org.il/' } },
  { sub: 'tv12', tvKey: '2', category: 'tv', name: 'ערוץ 12', isHls: true, resolveUrl: resolveMakoLiveUrl, maxUrlAttempts: 3 },
  { sub: 'tv13', tvKey: '3', category: 'tv', name: 'ערוץ 13', isHls: true, url: 'https://d18b0e6mopany4.cloudfront.net/out/v1/2f2bc414a3db4698a8e94b89eaf2da2a/index.m3u8', fallbackUrls: ['https://d2xg1g9o5vns8m.cloudfront.net/out/v1/0855d703f7d5436fae6a9c7ce8ca5075/index.m3u8', 'https://dsk76kvc9kie6.cloudfront.net/media/87f59c77-03f6-4bad-a648-897e095e7360/mainManifest.m3u8'], headers: { Referer: 'https://13tv.co.il/live/' } }
];

const stationBestUrlIdx = {}; // sub -> last known working urlIndex

const pendingRadioTarget = new Map();

function resolveLiveStation(query) {
  const q = String(query || '').trim().toLowerCase().replace(/["'״׳]/g, ' ').replace(/\s+/g, ' ');
  if (!q) return null;
  const bySub = sub => LIVE_RADIO_STATIONS.find(x => x.sub === sub) || null;
  if (/(?:\btv14\b|\b14\b|עכשיו\s*14|ערוץ\s*14|חדשות\s*14|\bc14\b|\bnow\s*14\b)/.test(q)) return bySub('tv14');
  if (/(?:\btv11\b|\b11\b|כאן\s*11|ערוץ\s*11|חדשות\s*11|\bkan\s*11\b)/.test(q)) return bySub('tv11');
  if (/(?:\btv12\b|\b12\b|קשת\s*12|ערוץ\s*12|חדשות\s*12|\bn12\b|keshet\s*12)/.test(q)) return bySub('tv12');
  if (/(?:\btv13\b|\b13\b|רשת\s*13|ערוץ\s*13|חדשות\s*13|reshet\s*13|\b13tv\b)/.test(q)) return bySub('tv13');
  if (/^[1-8]$/.test(q)) return bySub(q);
  if (/רשת\s*ב|כאן\s*ב/.test(q)) return bySub('1');
  if (/103/.test(q)) return bySub('2');
  if (/גלגלצ|גלגלץ/.test(q)) return bySub('4');
  if (/גלי\s*צהל|גלצ/.test(q)) return bySub('3');
  if (/גלי\s*ישראל|רדיו\s*ישראל|94\s*fm|106\.5/.test(q)) return bySub('5');
  if (/קול\s*חי\s*מיוזיק/.test(q)) return bySub('6');
  if (/קול\s*חי/.test(q)) return bySub('7');
  if (/קול\s*ברמה/.test(q)) return bySub('8');
  return null;
}

const radioSessions = {};
const stationStreamers = {}; // sub -> continuous streamer state

const VOLATILE_HLS_PARAMS_RE = /^(hdnts|hdntl|token|auth|sig|signature|hmac|expires|exp|acl|policy|key-pair-id|awsaccesskeyid)$/i;

function hlsCanonicalSegKey(segUrl) {
  try {
    const u = new URL(segUrl);
    const cleanPath = u.pathname.replace(/\/hdntl=[^/]+/gi, '').split('/').filter(Boolean).slice(-2).join('/');
    const kept = [];
    for (const [k, v] of u.searchParams.entries()) {
      if (!VOLATILE_HLS_PARAMS_RE.test(k)) kept.push(`${k}=${v}`);
    }
    return kept.length ? `${cleanPath}?${kept.join('&')}` : cleanPath;
  } catch (e) {
    return String(segUrl || '').split('?')[0];
  }
}

async function pipeUrlToFfmpeg(url, outputArgs, { timeoutMs = 15000, onSpawn = null, headers = null } = {}) {
  if (!FFMPEG) throw new Error('ffmpeg unavailable');
  const ctrl = new AbortController();
  let timedOut = false;
  const timer = timeoutMs > 0 ? setTimeout(() => { timedOut = true; ctrl.abort(); }, timeoutMs) : null;
  if (timer && timer.unref) timer.unref();

  let proc = null;
  let reader = null;
  try {
    const r = await fetch(url, {
      headers: { 'User-Agent': DOWNLOAD_BROWSER_UA, 'Accept': 'audio/*,*/*', 'Icy-MetaData': '0', ...(headers || {}) },
      redirect: 'follow',
      signal: ctrl.signal
    });
    if (!r.ok || !r.body) throw new Error(`HTTP ${r.status} from stream`);

    proc = spawn(FFMPEG, ['-hide_banner', '-loglevel', 'error', '-probesize', '65536', '-analyzeduration', '1000000', '-i', 'pipe:0', ...outputArgs], {
      stdio: ['pipe', 'ignore', 'pipe']
    });
    if (onSpawn) onSpawn(proc, ctrl);

    let errTail = '';
    proc.stderr.on('data', d => { errTail = (errTail + d.toString('utf8')).slice(-400); });
    proc.stdin.on('error', () => {});

    const exitPromise = new Promise((resolve, reject) => {
      proc.on('close', (code, sig) => {
        if (timer) clearTimeout(timer);
        if (reader) reader.cancel().catch(() => {});
        try { ctrl.abort(); } catch (e) {}
        if (code === 0) resolve();
        else reject(new Error(errTail.trim() || (timedOut ? 'stream timeout' : `ffmpeg exit ${code || sig}`)));
      });
      proc.on('error', err => {
        if (timer) clearTimeout(timer);
        try { ctrl.abort(); } catch (e) {}
        reject(err);
      });
    });

    reader = r.body.getReader();
    const pump = (async () => {
      try {
        while (!ctrl.signal.aborted) {
          const { done, value } = await reader.read();
          if (done || !value || ctrl.signal.aborted) break;
          if (!proc.stdin.writable || proc.stdin.destroyed) break;
          const ok = proc.stdin.write(value);
          if (!ok) {
            await new Promise(res => {
              const doneDrain = () => {
                proc.stdin.removeListener('drain', doneDrain);
                proc.stdin.removeListener('close', doneDrain);
                proc.stdin.removeListener('error', doneDrain);
                res();
              };
              proc.stdin.once('drain', doneDrain);
              proc.stdin.once('close', doneDrain);
              proc.stdin.once('error', doneDrain);
            });
          }
        }
      } catch (e) {
      } finally {
        try { proc.stdin.end(); } catch (e) {}
      }
    })();

    await exitPromise;
    await pump;
  } finally {
    if (timer) clearTimeout(timer);
    if (reader) reader.cancel().catch(() => {});
    if (proc && proc.exitCode === null) {
      try { proc.kill('SIGKILL'); } catch (e) {}
    }
  }
}

async function pipeHlsToFfmpeg(masterUrl, outputArgs, { timeoutMs = 0, onSpawn = null, headers = null, hlsState = null, videoQuality = '' } = {}) {
  if (!FFMPEG) throw new Error('ffmpeg unavailable');
  const ctrl = new AbortController();
  let timedOut = false;
  const timer = timeoutMs > 0 ? setTimeout(() => { timedOut = true; ctrl.abort(); }, timeoutMs) : null;
  if (timer && timer.unref) timer.unref();

  const fetchWithAbort = async (targetUrl, ms = 8500) => {
    const subCtrl = new AbortController();
    const onParent = () => subCtrl.abort();
    if (ctrl.signal.aborted) subCtrl.abort();
    else ctrl.signal.addEventListener('abort', onParent, { once: true });
    const t = setTimeout(() => subCtrl.abort(), ms);
    if (t.unref) t.unref();
    try {
      return await fetch(targetUrl, {
        headers: { 'User-Agent': DOWNLOAD_BROWSER_UA, 'Accept': '*/*', ...(headers || {}) },
        redirect: 'follow',
        signal: subCtrl.signal
      });
    } finally {
      clearTimeout(t);
      ctrl.signal.removeEventListener('abort', onParent);
    }
  };

  let proc = null;
  let procExited = false;
  try {
    const mRes = await fetchWithAbort(masterUrl, 9000);
    if (!mRes.ok) throw new Error(`HTTP ${mRes.status} from HLS playlist`);
    const mTxt = await mRes.text();
    let mediaUrl = mRes.url || masterUrl;
    const wantVideo = Boolean(String(videoQuality || '').trim());
    let resolvedAudioOnly = false;
    if (!wantVideo && /#EXT-X-MEDIA:[^\n]*TYPE=AUDIO/i.test(mTxt)) {
      const audioMatches = [...mTxt.matchAll(/#EXT-X-MEDIA:([^\n]+)/gi)]
        .filter(m => /TYPE=AUDIO/i.test(m[1]) && /URI="([^"]+)"/i.test(m[1]));
      const def = audioMatches.find(m => /DEFAULT=(?:"?YES"?)/i.test(m[1])) || audioMatches[0];
      if (def) {
        const uriM = /URI="([^"]+)"/i.exec(def[1]);
        if (uriM && uriM[1]) {
          mediaUrl = new URL(uriM[1], mediaUrl).toString();
          resolvedAudioOnly = true;
        }
      }
    }
    if (!resolvedAudioOnly && /#EXT-X-STREAM-INF/i.test(mTxt)) {
      const lines = mTxt.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
      const variants = [];
      for (let i = 0; i < lines.length; i++) {
        if (/^#EXT-X-STREAM-INF:/i.test(lines[i])) {
          const bwM = /BANDWIDTH=(\d+)/i.exec(lines[i]);
          const resM = /RESOLUTION=(\d+)x(\d+)/i.exec(lines[i]);
          const bw = bwM ? Number(bwM[1]) : 999999999;
          const height = resM ? Number(resM[2]) : 0;
          const nextUri = lines.slice(i + 1).find(l => !l.startsWith('#'));
          if (nextUri) variants.push({ bw, height, uri: nextUri });
        }
      }
      if (!variants.length) throw new Error('HLS master playlist has no variants');
      let best = null;
      if (!wantVideo) {
        variants.sort((a, b) => a.bw - b.bw);
        best = variants[0];
      } else if (/source|max|high|מקור/i.test(String(videoQuality))) {
        variants.sort((a, b) => (b.height - a.height) || (b.bw - a.bw));
        best = variants[0];
      } else {
        const targetH = parseInt(String(videoQuality).replace(/\D/g, ''), 10) || 480;
        const withHeight = variants.filter(v => v.height > 0);
        if (withHeight.length) {
          withHeight.sort((a, b) => {
            const da = Math.abs(a.height - targetH);
            const db = Math.abs(b.height - targetH);
            if (da !== db) return da - db;
            return a.height <= targetH ? -1 : 1;
          });
          best = withHeight[0];
        } else {
          variants.sort((a, b) => a.bw - b.bw);
          const idx = targetH <= 360 ? 0 : (targetH >= 720 ? variants.length - 1 : Math.floor(variants.length / 2));
          best = variants[Math.min(variants.length - 1, Math.max(0, idx))];
        }
      }
      mediaUrl = new URL(best.uri, mediaUrl).toString();
    }

    const probeArgs = wantVideo
      ? ['-probesize', '1500000', '-analyzeduration', '3000000']
      : (resolvedAudioOnly
        ? ['-probesize', '65536', '-analyzeduration', '1000000']
        : ['-probesize', '450000', '-analyzeduration', '2500000']);
    proc = spawn(FFMPEG, ['-hide_banner', '-loglevel', 'error', ...probeArgs, '-i', 'pipe:0', ...outputArgs], {
      stdio: ['pipe', 'ignore', 'pipe']
    });
    if (onSpawn) onSpawn(proc, ctrl);

    let errTail = '';
    proc.stderr.on('data', d => { errTail = (errTail + d.toString('utf8')).slice(-400); });
    proc.stdin.on('error', () => {});

    const exitPromise = new Promise((resolve, reject) => {
      proc.on('close', (code, sig) => {
        procExited = true;
        if (timer) clearTimeout(timer);
        try { ctrl.abort(); } catch (e) {}
        if (code === 0) resolve();
        else reject(new Error(errTail.trim() || (timedOut ? 'hls stream timeout' : `ffmpeg exit ${code || sig}`)));
      });
      proc.on('error', err => {
        procExited = true;
        if (timer) clearTimeout(timer);
        try { ctrl.abort(); } catch (e) {}
        reject(err);
      });
    });

    const writeStdin = async buf => {
      if (!buf || !buf.length || ctrl.signal.aborted || procExited || !proc.stdin.writable || proc.stdin.destroyed) return false;
      const ok = proc.stdin.write(buf);
      if (!ok) {
        await new Promise(res => {
          const doneDrain = () => {
            proc.stdin.removeListener('drain', doneDrain);
            proc.stdin.removeListener('close', doneDrain);
            proc.stdin.removeListener('error', doneDrain);
            res();
          };
          proc.stdin.once('drain', doneDrain);
          proc.stdin.once('close', doneDrain);
          proc.stdin.once('error', doneDrain);
        });
      }
      return true;
    };

    const abortableSleep = ms => new Promise(res => {
      if (ctrl.signal.aborted || procExited) return res();
      const t = setTimeout(() => { ctrl.signal.removeEventListener('abort', onA); res(); }, ms);
      if (t.unref) t.unref();
      const onA = () => { clearTimeout(t); res(); };
      ctrl.signal.addEventListener('abort', onA, { once: true });
    });

    let pumpErr = null;
    const pump = (async () => {
      // Share seenKeys & seqByHost across reconnects when hlsState is passed so audio NEVER repeats!
      const seenKeys = (hlsState && hlsState.seenKeys) ? hlsState.seenKeys : new Set();
      let firstPoll = seenKeys.size === 0;
      let sentMap = false;
      let consecutiveErr = 0;
      let lastDataAt = Date.now();
      try {
        while (!ctrl.signal.aborted && !procExited) {
          let targetDurationMs = 2000;
          try {
            const pRes = await fetchWithAbort(mediaUrl, 8500);
            if (!pRes.ok) {
              if (pRes.status === 401 || pRes.status === 403 || pRes.status === 410) {
                pumpErr = new Error(`HLS auth HTTP ${pRes.status}`);
                break;
              }
              throw new Error(`HLS media HTTP ${pRes.status}`);
            }
            const pTxt = await pRes.text();
            const baseUrl = pRes.url || mediaUrl;

            const tdM = /#EXT-X-TARGETDURATION:(\d+(?:\.\d+)?)/i.exec(pTxt);
            if (tdM) targetDurationMs = Math.min(3500, Math.max(1200, Math.round(Number(tdM[1]) * 450)));

            const seqM = /#EXT-X-MEDIA-SEQUENCE:(\d+)/i.exec(pTxt);
            const baseSeq = seqM ? Number(seqM[1]) : -1;

            if (!sentMap) {
              const mapM = /#EXT-X-MAP:[^\n]*URI="([^"]+)"/i.exec(pTxt);
              if (mapM && mapM[1]) {
                const mapRes = await fetchWithAbort(new URL(mapM[1], baseUrl).toString(), 8500);
                if (mapRes.ok) await writeStdin(Buffer.from(await mapRes.arrayBuffer()));
              }
              sentMap = true;
            }

            const allSegs = pTxt
              .split(/\r?\n/)
              .map(l => l.trim())
              .filter(l => l && !l.startsWith('#'))
              .map((l, idx) => {
                const fullUrl = new URL(l, baseUrl).toString();
                return { url: fullUrl, key: hlsCanonicalSegKey(fullUrl), seq: baseSeq >= 0 ? baseSeq + idx : -1 };
              });

            let seqHost = 'default';
            try { seqHost = new URL(baseUrl).host || 'default'; } catch (e) {}
            if (hlsState && !hlsState.seqByHost) hlsState.seqByHost = {};
            const seqMap = (hlsState && hlsState.seqByHost) ? hlsState.seqByHost : null;
            const prevSeq = (seqMap && seqMap[seqHost] !== undefined) ? seqMap[seqHost] : -1;

            // שומר על חלון 24 מקטעים אחרונים למניעת טעינה חוזרת ברשימות DVR ארוכות
            const recent = allSegs.slice(-24);
            let toFetch;
            if (firstPoll) {
              toFetch = recent.slice(-3);
              for (const seg of recent) {
                seenKeys.add(seg.key);
                if (seqMap && seg.seq >= 0) {
                  const cur = seqMap[seqHost] !== undefined ? seqMap[seqHost] : -1;
                  if (cur < 0 || seg.seq > cur || (cur - seg.seq) >= 500) seqMap[seqHost] = seg.seq;
                }
              }
              firstPoll = false;
            } else {
              toFetch = recent.filter(seg => {
                if (seenKeys.has(seg.key)) return false;
                if (seg.seq >= 0 && prevSeq >= 0 && seg.seq <= prevSeq && (prevSeq - seg.seq) < 500) return false;
                return true;
              });
              for (const seg of recent) {
                seenKeys.add(seg.key);
                if (seqMap && seg.seq >= 0) {
                  const cur = seqMap[seqHost] !== undefined ? seqMap[seqHost] : -1;
                  if (cur < 0 || seg.seq > cur || (cur - seg.seq) >= 500) seqMap[seqHost] = seg.seq;
                }
              }
              if (seenKeys.size > 160) {
                for (const old of [...seenKeys].slice(0, seenKeys.size - 100)) seenKeys.delete(old);
              }
            }

            if (toFetch.length) {
              consecutiveErr = 0;
              for (const seg of toFetch) {
                if (ctrl.signal.aborted || procExited) break;
                let sRes = null;
                for (let attempt = 0; attempt < 2; attempt++) {
                  try {
                    sRes = await fetchWithAbort(seg.url, 9000);
                    if (sRes.ok || sRes.status === 401 || sRes.status === 403 || sRes.status === 410) break;
                  } catch (e) {
                    if (attempt === 1) sRes = null;
                  }
                  if (attempt === 0 && !ctrl.signal.aborted) await abortableSleep(350);
                }
                if (!sRes || !sRes.ok) {
                  if (sRes && (sRes.status === 401 || sRes.status === 403 || sRes.status === 410)) {
                    pumpErr = new Error(`HLS segment auth HTTP ${sRes.status}`);
                    break;
                  }
                  continue;
                }
                const segBuf = Buffer.from(await sRes.arrayBuffer());
                if (segBuf.length) {
                  lastDataAt = Date.now();
                  await writeStdin(segBuf);
                }
              }
              if (pumpErr) break;
            }
          } catch (e) {
            if (ctrl.signal.aborted || procExited) break;
            consecutiveErr++;
            if (consecutiveErr >= 4) { pumpErr = e; break; }
          }

          if (Date.now() - lastDataAt > 25000) {
            pumpErr = new Error('HLS stream stalled');
            break;
          }
          await abortableSleep(targetDurationMs);
        }
      } finally {
        try { proc.stdin.end(); } catch (e) {}
        if (pumpErr && proc && !procExited && proc.exitCode === null) {
          try { proc.kill('SIGKILL'); } catch (e) {}
        }
      }
    })();

    try {
      await exitPromise;
    } catch (e) {
      throw pumpErr || e;
    }
    await pump;
  } finally {
    if (timer) clearTimeout(timer);
    try { ctrl.abort(); } catch (e) {}
    if (proc && proc.exitCode === null) {
      try { proc.kill('SIGKILL'); } catch (e) {}
    }
  }
}

function stopStationStreamer(sub) {
  const st = stationStreamers[sub];
  if (!st) return;
  if (st.pollTimer) clearInterval(st.pollTimer);
  if (st.abortCtrl) {
    try { st.abortCtrl.abort(); } catch (e) {}
  }
  if (st.proc) {
    try { st.proc.kill('SIGKILL'); } catch (e) {}
  }
  if (st.dir) fs.rm(st.dir, { recursive: true, force: true }, () => {});
  delete stationStreamers[sub];
}

setInterval(() => {
  const now = Date.now();
  for (const [sub, st] of Object.entries(stationStreamers)) {
    if (now - st.lastActiveAt > 75000) stopStationStreamer(sub);
  }
}, 15000).unref();

function ensureStationStreamer(station) {
  const existing = stationStreamers[station.sub];
  if (existing && !existing.failedError) {
    existing.lastActiveAt = Date.now();
    return existing;
  }
  if (existing) stopStationStreamer(station.sub);

  // מגביל ל-3 תחנות פעילות במקביל לשמירה על CPU וזיכרון
  const activeSubs = Object.keys(stationStreamers);
  if (activeSubs.length >= 3) {
    const oldest = activeSubs.sort((a, b) => stationStreamers[a].lastActiveAt - stationStreamers[b].lastActiveAt)[0];
    if (oldest) stopStationStreamer(oldest);
  }

  const radioDir = '/' + (LIVE_STREAM_EXT || CHAT_EXT);
  const dir = path.join(os.tmpdir(), `rad_${station.sub}_${crypto.randomBytes(3).toString('hex')}`);
  fs.mkdirSync(dir, { recursive: true });

  const streamer = {
    sub: station.sub,
    station,
    dir,
    proc: null,
    abortCtrl: null,
    urlIndex: stationBestUrlIdx[station.sub] || 0,
    streamGen: 0,
    activeGen: 0,
    pollGen: 0,
    seqCounter: 0,
    consecutiveShortFails: 0,
    uploadErrors: 0,
    pollTimer: null,
    latest: null,
    segments: [], // 8-slot ordered ring buffer: [{ seq, wavName, uploadedAt, bytes }]
    hlsState: { seqByHost: {}, seenKeys: new Set() },
    nextSeqToRead: 0,
    lastKnownSize: {},
    lastSizeTime: {},
    slotIdx: 0,
    uploading: false,
    lastActiveAt: Date.now(),
    failedError: '',
    startedAt: Date.now()
  };
  stationStreamers[station.sub] = streamer;

  const staticUrls = [station.url, ...(station.fallbackUrls || []), ...(station.fallbackUrl ? [station.fallbackUrl] : [])].filter(Boolean);
  const maxAttempts = station.maxUrlAttempts || staticUrls.length || 1;

  // הזרמה רציפה אחת במקטעים נקיים של 8 שניות (HLS דרך fetch -> pipe:0 או Icecast ישיר)
  const spawnContinuous = async () => {
    if (!FFMPEG || stationStreamers[station.sub] !== streamer) return;
    const attemptIdx = streamer.urlIndex % Math.max(1, maxAttempts);
    let streamUrl = staticUrls[attemptIdx] || staticUrls[0] || '';
    if (typeof station.resolveUrl === 'function') {
      try {
        streamUrl = await station.resolveUrl(attemptIdx);
      } catch (e) {
        if (stationStreamers[station.sub] !== streamer) return;
        streamer.consecutiveShortFails++;
        if (streamer.consecutiveShortFails < maxAttempts) {
          streamer.urlIndex = (streamer.urlIndex + 1) % Math.max(1, maxAttempts);
          setTimeout(() => { if (stationStreamers[station.sub] === streamer) spawnContinuous(); }, 300).unref();
        } else {
          streamer.failedError = e.message || 'שגיאה בקבלת כתובת השידור';
        }
        return;
      }
    }
    if (!streamUrl || stationStreamers[station.sub] !== streamer) {
      streamer.failedError = 'לא נמצאה כתובת שידור תקינה';
      return;
    }

    const runGen = ++streamer.streamGen;
    streamer.activeGen = runGen;
    streamer.nextSeqToRead = 0;
    const runStart = Date.now();
    const seqAtStart = streamer.seqCounter;
    const pattern = path.join(dir, `g${runGen}_seg_%04d.wav`);
    const segArgs = [
      '-vn', '-af', 'volume=1.15', '-ar', '8000', '-ac', '1', '-c:a', 'pcm_s16le',
      '-f', 'segment', '-segment_time', '8', '-segment_format', 'wav', pattern
    ];
    const useHls = Boolean(station.isHls || /\.m3u8(\?|$)/i.test(streamUrl));
    const runner = useHls
      ? pipeHlsToFfmpeg(streamUrl, segArgs, {
          timeoutMs: 0,
          headers: station.headers,
          hlsState: streamer.hlsState,
          onSpawn: (proc, ctrl) => { streamer.proc = proc; streamer.abortCtrl = ctrl; }
        })
      : pipeUrlToFfmpeg(streamUrl, segArgs, {
          timeoutMs: 0,
          headers: station.headers,
          onSpawn: (proc, ctrl) => { streamer.proc = proc; streamer.abortCtrl = ctrl; }
        });

    const handleEnded = err => {
      if (stationStreamers[station.sub] !== streamer) return;
      const ranMs = Date.now() - runStart;
      const producedSegments = streamer.seqCounter - seqAtStart;
      const isQuickFail = (!!err && (ranMs < 15000 || producedSegments === 0)) || (ranMs < 7000 && producedSegments === 0);

      if (isQuickFail) {
        streamer.consecutiveShortFails++;
        if (streamer.consecutiveShortFails < maxAttempts) {
          streamer.urlIndex = (streamer.urlIndex + 1) % Math.max(1, maxAttempts);
          spawnContinuous();
          return;
        }
        if (streamer.consecutiveShortFails >= maxAttempts + 1) {
          streamer.failedError = (err && err.message) || 'הזרם מהתחנה התנתק מיד';
          return;
        }
        if (Date.now() - streamer.lastActiveAt < 60000) {
          setTimeout(() => { if (stationStreamers[station.sub] === streamer) spawnContinuous(); }, 800).unref();
        }
        return;
      }

      streamer.consecutiveShortFails = 0;
      if (Date.now() - streamer.lastActiveAt < 60000) {
        setTimeout(() => { if (stationStreamers[station.sub] === streamer) spawnContinuous(); }, 500).unref();
      }
    };

    runner.then(() => handleEnded(null)).catch(handleEnded);
  };

  spawnContinuous();

  const slots = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];
  streamer.pollTimer = setInterval(async () => {
    if (streamer.uploading || stationStreamers[station.sub] !== streamer) return;
    const gen = streamer.activeGen;
    if (!gen) return;
    if (streamer.pollGen !== gen) {
      streamer.lastKnownSize = {};
      streamer.lastSizeTime = {};
      streamer.pollGen = gen;
    }

    const seq = streamer.nextSeqToRead;
    const curFile = path.join(dir, `g${gen}_seg_${String(seq).padStart(4, '0')}.wav`);
    const nextFile = path.join(dir, `g${gen}_seg_${String(seq + 1).padStart(4, '0')}.wav`);
    if (!fs.existsSync(curFile)) return;

    const sz = fs.statSync(curFile).size;
    const hasNext = fs.existsSync(nextFile);
    const now = Date.now();
    if (!hasNext) {
      if (streamer.lastKnownSize[seq] !== sz) {
        streamer.lastKnownSize[seq] = sz;
        streamer.lastSizeTime[seq] = now;
        return;
      }
      if (!streamer.lastSizeTime[seq] || now - streamer.lastSizeTime[seq] < 1200 || sz < 32000) return;
    }

    streamer.uploading = true;
    try {
      const buf = fs.readFileSync(curFile);
      fs.rm(curFile, { force: true }, () => {});
      streamer.nextSeqToRead = seq + 1;
      if (buf.length >= 16000) {
        const slotChar = slots[streamer.slotIdx % slots.length];
        streamer.slotIdx++;
        const wavName = `lr_${station.sub}_${slotChar}`;
        await upload(wavName, buf, Date.now() + 20000, radioDir, 18000);
        streamer.uploadErrors = 0;
        streamer.seqCounter++;
        stationBestUrlIdx[station.sub] = streamer.urlIndex % Math.max(1, maxAttempts);
        const segObj = { seq: streamer.seqCounter, wavName, uploadedAt: Date.now(), bytes: buf.length };
        streamer.latest = segObj;
        streamer.segments.push(segObj);
        if (streamer.segments.length > slots.length) streamer.segments.shift();
      }
    } catch (e) {
      console.error('radio upload segment:', station.name, e.message);
      streamer.uploadErrors++;
      if (streamer.uploadErrors >= 3) {
        streamer.failedError = 'שגיאה בהעלאת השידור למערכת ימות המשיח';
      }
    } finally {
      streamer.uploading = false;
    }
  }, 400);
  streamer.pollTimer.unref();

  return streamer;
}

// ============================================================================
// מנוע הקלטת רדיו וטלוויזיה חי ברקע (1 עד 1000 דקות) + שמירה בקו ושליחה למייל
// ============================================================================
function recordingBitrateProfile(minutes) {
  const m = Math.max(1, Number(minutes) || 1);
  if (m <= 30) return { bitrate: '64k', sampleRate: '32000', kbPerMin: 480 };
  if (m <= 90) return { bitrate: '48k', sampleRate: '24000', kbPerMin: 360 };
  if (m <= 360) return { bitrate: '32k', sampleRate: '22050', kbPerMin: 240 };
  return { bitrate: '24k', sampleRate: '22050', kbPerMin: 180 };
}

function elapsedRecordingSec(rec) {
  if (!rec) return 0;
  const activeDelta = (rec.state === 'recording' && rec.currentSegStartedAt)
    ? Math.max(0, Math.round((Date.now() - rec.currentSegStartedAt) / 1000))
    : 0;
  return Math.min(rec.targetSec || 0, Math.round((rec.accumulatedSec || 0) + activeDelta));
}

function formatMinutesOrSecHe(sec) {
  const s = Math.max(1, Math.round(Number(sec) || 0));
  if (s < 60) return `${s} שניות`;
  const m = Math.max(1, Math.round(s / 60));
  return m === 1 ? 'דקה אחת' : `${m} דקות`;
}

function stopLiveRecordingJob(recId) {
  const rec = activeLiveRecordings.get(recId);
  if (!rec) return false;
  if (rec.stopRequested) return true;
  rec.stopRequested = true;
  if (rec.abortCtrl) {
    try { rec.abortCtrl.abort(); } catch (e) {}
  }
  const proc = rec.proc;
  if (proc && proc.exitCode === null) {
    setTimeout(() => {
      if (proc.exitCode === null) {
        try { proc.kill('SIGTERM'); } catch (e) {}
        setTimeout(() => {
          if (proc.exitCode === null) {
            try { proc.kill('SIGKILL'); } catch (e) {}
          }
        }, 1200).unref();
      }
    }, 3000).unref();
  }
  return true;
}

async function saveLiveRecordingToLibrary(rec, fullMp3Path, actualSec, title) {
  if (!FFMPEG) throw new Error('ffmpeg לא זמין להעלאה לספרייה');
  if (!TOKEN) throw new Error('החיבור לימות המשיח לא מוגדר');
  const p = rec.phone;
  const mem = p ? await loadCallerMemory(p) : null;
  let slot = Math.floor(Date.now() / 1000) % 1000000;
  if (mem && !mem.unsafe && p) {
    slot = (await updateCallerMemory(p, m => { m.nextSlot += 1; return m.nextSlot; })).result;
  }
  const root = playerRootFor({ ph: p || rec.id });
  const dir = `${root}/${slot}`;
  if (!(await writeYemotText(`ivr2:${root}/ext.ini`, `type=playfile\nplayfile_end_goto=/${CHAT_EXT}\nplayfile_error_goto=/${CHAT_EXT}`))) {
    throw new Error('לא ניתן היה להגדיר את תיקיית הנגן בימות המשיח');
  }
  if (!(await writeYemotText(`ivr2:${dir}/ext.ini`, playerIni(title)))) {
    throw new Error('לא ניתן היה להגדיר את שלוחת ההקלטה בימות המשיח');
  }

  const totalPartsWav = Math.max(1, Math.ceil(Math.max(1, actualSec) / PART_SEC));
  for (let i = 0; i < totalPartsWav; i++) {
    const segDur = Math.min(PART_SEC, Math.max(15, actualSec - i * PART_SEC));
    const tmpWav = path.join(rec.dir, `up_${String(i).padStart(3, '0')}.wav`);
    try {
      await execFileP(FFMPEG, [
        '-y', '-v', 'error',
        ...(i ? ['-ss', String(i * PART_SEC)] : []),
        '-t', String(segDur),
        '-i', fullMp3Path,
        '-vn', '-af', 'volume=1.15', '-ar', '8000', '-ac', '1', '-c:a', 'pcm_s16le', '-f', 'wav', tmpWav
      ], { timeout: 300000 });
      const buf = fs.readFileSync(tmpWav);
      await upload(String(i).padStart(3, '0'), buf, Date.now() + 240000, dir, 70000);
    } finally {
      fs.rmSync(tmpWav, { force: true });
    }
  }

  const entry = {
    id: rec.id,
    dir,
    slot,
    type: 'recording',
    title,
    stationSub: rec.station.sub,
    stationName: rec.station.name,
    audioUrl: `recording://${rec.id}`,
    pageUrl: '',
    source: `שידור חי • ${rec.station.name}`,
    publishedHe: rec.startStampHe,
    downloadAllowed: false,
    durationSec: actualSec,
    parts: totalPartsWav,
    truncatedAtSec: 0,
    addedAt: Date.now(),
    lastPlayedAt: 0,
    favorite: true,
    resume: null,
    bookmark: null
  };

  if (p) {
    await updateCallerMemory(p, m => {
      let list = [entry, ...(m.library || []).filter(e => e.id !== entry.id)];
      if (list.length > LIBRARY_SIZE) {
        const victims = list.slice(1).filter(e => !e.favorite)
          .sort((a, b) => (a.lastPlayedAt || a.addedAt) - (b.lastPlayedAt || b.addedAt))
          .slice(0, list.length - LIBRARY_SIZE);
        list = list.filter(e => !victims.includes(e));
        for (const v of victims) if (v.dir && v.dir !== dir) deleteYemotPath(v.dir);
      }
      m.library = list;
    });
  }
  return entry;
}

function normalizeVideoQuality(raw) {
  const s = String(raw || '').trim().toLowerCase();
  if (/source|max|full|מקור|מלאה/.test(s)) return 'source';
  if (/1080/.test(s)) return '1080p';
  if (/720|hd/.test(s)) return '720p';
  if (/360|low|נמוכה|חסכוני/.test(s)) return '360p';
  return '480p';
}

function parseScheduleStartMs(raw) {
  const s = String(raw || '').trim();
  if (!s) return 0;
  const iso = parseIsraelTimeInput(s);
  if (iso) {
    const ms = Date.parse(iso);
    if (Number.isFinite(ms)) return ms;
  }
  const hrM = /^\+?\s*(\d{1,2})\s*(?:h|hr|hrs|hour|hours|שעה|שעות)$/i.exec(s);
  if (hrM) return Date.now() + Number(hrM[1]) * 3600000;
  const tomM = /מחר.*?(\d{1,2}):(\d{2})/.exec(s);
  if (tomM) {
    const nowI = nowIsraelInfo();
    const hh = String(Math.min(23, Number(tomM[1]))).padStart(2, '0');
    const mm = String(Math.min(59, Number(tomM[2]))).padStart(2, '0');
    const base = Date.parse(`${nowI.parts.year}-${nowI.parts.month}-${nowI.parts.day}T${hh}:${mm}:00${nowI.offsetStr}`);
    if (Number.isFinite(base)) return base + 86400000;
  }
  return 0;
}

async function emailLiveRecordingMp3(rec, fullMediaPath, actualSec, title, endStampHe) {
  const to = String(rec.emailTo || '').trim();
  if (!to || !GAS_MAIL_URL) throw new Error('חסרה כתובת מייל או הגדרת שירות מייל');
  const isVideo = rec.mediaMode === 'video';
  const ext = isVideo ? 'mp4' : 'mp3';
  const mime = isVideo ? 'video/mp4' : 'audio/mpeg';
  const fullSize = fs.statSync(fullMediaPath).size;
  const partMaxBytes = Math.min(17, Math.max(5, Math.floor(MAIL_MAX_BYTES / (1024 * 1024)) - 1)) * 1024 * 1024;
  let partPaths = [fullMediaPath];
  const emailSplitDir = path.join(rec.dir, 'mail_parts');

  if (fullSize > partMaxBytes && FFMPEG) {
    fs.mkdirSync(emailSplitDir, { recursive: true });
    const segSec = Math.max(20, Math.floor(Math.max(30, actualSec) * ((partMaxBytes * 0.80) / fullSize)));
    const segArgs = [
      '-y', '-v', 'error', '-threads', '1', '-i', fullMediaPath, '-c', 'copy',
      '-f', 'segment', '-segment_time', String(segSec), '-reset_timestamps', '1',
      ...(isVideo ? ['-segment_format_options', 'movflags=+faststart'] : []),
      path.join(emailSplitDir, `part_%02d.${ext}`)
    ];
    await execFileP(FFMPEG, segArgs, { timeout: 300000 });
    const created = fs.readdirSync(emailSplitDir).filter(f => f.startsWith('part_')).sort().map(f => path.join(emailSplitDir, f));
    if (created.length) partPaths = created;
  }

  const totalParts = partPaths.length;
  const cleanName = safeFileName(`${rec.station.name}_${rec.startStampHe.replace(/[:/\s]+/g, '_')}${isVideo ? '_' + rec.videoQuality : ''}`);
  let sentCount = 0;
  for (let i = 0; i < totalParts; i++) {
    const pBuf = fs.readFileSync(partPaths[i]);
    const fn = totalParts > 1 ? `${cleanName}_part_${i + 1}_of_${totalParts}.${ext}` : `${cleanName}.${ext}`;
    const subj = totalParts > 1 ? `${title} (חלק ${i + 1} מתוך ${totalParts})` : title;
    const body = [
      `מצורפת הקלטת ${isVideo ? 'הווידאו מהשידור החי' : 'השידור החי'} **${rec.station.name}**${totalParts > 1 ? ` — חלק **${i + 1}** מתוך **${totalParts}**` : ''}.`,
      `- תחילת הקלטה: ${rec.startStampHe}`,
      `- סיום הקלטה: ${endStampHe}${rec.stopRequested ? ' (נעצר מוקדם לפי בקשתך)' : ''}`,
      `- משך ההקלטה בפועל: ${formatMinutesOrSecHe(actualSec)}`,
      isVideo
        ? `- פורמט ואיכות: MP4 וידאו (${rec.videoQuality || '480p'})`
        : `- איכות קידוד: MP3 ${rec.profile.bitrate} mono`
    ].join('\n');

    await sendViaGasEmail({
      to,
      subject: subj.slice(0, 160),
      body,
      badgeText: totalParts > 1 ? `הקלטת שידור חי • חלק ${i + 1} מתוך ${totalParts}` : (isVideo ? 'הקלטת וידאו משידור חי' : 'הקלטת שידור חי'),
      files: [{ filename: fn, base64: pBuf.toString('base64'), mimeType: mime }]
    }, Date.now() + 240000);
    sentCount++;
  }
  return sentCount;
}

async function deliverVideoChunkAndPurge(rec, mp4Path, chunkIdx, startSec, chunkDurSec) {
  const partNum = chunkIdx + 1;
  const subParts = [];
  const p = rec.phone;
  const isMp4 = /\.mp4$/i.test(mp4Path);
  const ext = isMp4 ? 'mp4' : 'ts';
  const mime = isMp4 ? 'video/mp4' : 'video/mp2t';
  let chunkOk = false;

  try {
    const mp4Size = fs.existsSync(mp4Path) ? fs.statSync(mp4Path).size : 0;
    if (mp4Size < 2048) return false;

    // 1. שמירת פס הקול של המנה בספרייה האישית בימות (רק אם delivery='save'|'both')
    if ((rec.delivery === 'save' || rec.delivery === 'both') && p && FFMPEG && TOKEN) {
      try {
        if (!rec.savedDir) {
          const mem = await loadCallerMemory(p);
          let slot = Math.floor(Date.now() / 1000) % 1000000;
          if (mem && !mem.unsafe) {
            slot = (await updateCallerMemory(p, m => { m.nextSlot += 1; return m.nextSlot; })).result;
          }
          const root = playerRootFor({ ph: p || rec.id });
          const dir = `${root}/${slot}`;
          if (!(await writeYemotText(`ivr2:${root}/ext.ini`, `type=playfile\nplayfile_end_goto=/${CHAT_EXT}\nplayfile_error_goto=/${CHAT_EXT}`))) {
            throw new Error('כשל בהגדרת תיקיית הנגן');
          }
          const provisionalTitle = `הקלטת וידאו ${rec.videoQuality} ${rec.station.name} (${rec.startStampHe})`;
          if (!(await writeYemotText(`ivr2:${dir}/ext.ini`, playerIni(provisionalTitle)))) {
            throw new Error('כשל בהגדרת שלוחת ההקלטה');
          }
          rec.savedDir = dir;
          rec.savedSlot = slot;
        }
        const tmpWav = path.join(rec.dir, `chunk_up_${String(rec.savedPartsCount).padStart(3, '0')}.wav`);
        try {
          await execFileP(FFMPEG, [
            '-y', '-v', 'error', '-threads', '1', '-i', mp4Path,
            '-vn', '-af', 'volume=1.15', '-ar', '8000', '-ac', '1', '-c:a', 'pcm_s16le', '-f', 'wav', tmpWav
          ], { timeout: 180000 });
          const wavBuf = fs.readFileSync(tmpWav);
          await upload(String(rec.savedPartsCount).padStart(3, '0'), wavBuf, Date.now() + 180000, rec.savedDir, 60000);
          rec.savedPartsCount++;
          chunkOk = true;
        } finally {
          fs.rmSync(tmpWav, { force: true });
        }
      } catch (e) {
        console.warn('video chunk yemot save:', e.message);
        rec.deliveryErrors.push(`מנה ${partNum} (ספרייה): ${e.message}`);
      }
    }

    // 2. שליחת המנה למייל (עם פיצול אוטומטי אם מעל תקרת הגודל של המייל)
    if ((rec.delivery === 'email' || rec.delivery === 'both') && rec.emailTo && GAS_MAIL_URL) {
      try {
        const partMaxBytes = Math.min(16, Math.max(5, Math.floor(MAIL_MAX_BYTES / (1024 * 1024)) - 1)) * 1024 * 1024;
        let sendPaths = [mp4Path];
        if (mp4Size > partMaxBytes && FFMPEG) {
          const splitDir = path.join(rec.dir, `chunk_split_${partNum}`);
          fs.mkdirSync(splitDir, { recursive: true });
          const segSec = Math.max(20, Math.floor(Math.max(30, chunkDurSec) * ((partMaxBytes * 0.78) / mp4Size)));
          await execFileP(FFMPEG, [
            '-y', '-v', 'error', '-threads', '1', '-i', mp4Path, '-c', 'copy',
            '-f', 'segment', '-segment_time', String(segSec), '-reset_timestamps', '1',
            ...(isMp4 ? ['-segment_format_options', 'movflags=+faststart'] : []),
            path.join(splitDir, `sub_%02d.${ext}`)
          ], { timeout: 240000 });
          const created = fs.readdirSync(splitDir).filter(f => f.startsWith('sub_')).sort().map(f => path.join(splitDir, f));
          if (created.length) {
            sendPaths = created;
            subParts.push(splitDir);
          }
        }

        const cleanBase = safeFileName(`${rec.station.name}_${rec.startStampHe.replace(/[:/\s]+/g, '_')}_${rec.videoQuality || '480p'}`);
        const endSec = startSec + chunkDurSec;
        const rangeLabel = `מדקה ${Math.floor(startSec / 60)} עד דקה ${Math.max(1, Math.ceil(endSec / 60))}`;
        for (let i = 0; i < sendPaths.length; i++) {
          let buf = fs.readFileSync(sendPaths[i]);
          const b64 = buf.toString('base64');
          buf = null;
          const fn = sendPaths.length > 1
            ? `${cleanBase}_chunk${partNum}_${i + 1}of${sendPaths.length}.${ext}`
            : `${cleanBase}_chunk${partNum}.${ext}`;
          const subj = `הקלטת וידאו ${rec.station.name} — מנה ${partNum}${sendPaths.length > 1 ? ` (${i + 1}/${sendPaths.length})` : ''}`;
          const body = [
            `מצורפת **מנה ${partNum}** מתוך הקלטת הווידאו השוטפת של **${rec.station.name}** (לשמירה על זיכרון השרת ההקלטה נשלחת במנות של עד 5 דקות ונמחקת מיד מהשרת).`,
            `- טווח משוער: ${rangeLabel} (${formatMinutesOrSecHe(chunkDurSec)})`,
            `- פורמט ואיכות: MP4 וידאו (${rec.videoQuality || '480p'})`
          ].join('\n');
          await sendViaGasEmail({
            to: rec.emailTo,
            subject: subj.slice(0, 160),
            body,
            badgeText: `הקלטת וידאו • מנה ${partNum}`,
            files: [{ filename: fn, base64: b64, mimeType: mime }]
          }, Date.now() + 240000);
          rec.deliveredEmailParts++;
          chunkOk = true;
          if (sendPaths[i] !== mp4Path) fs.rmSync(sendPaths[i], { force: true });
        }
      } catch (e) {
        console.warn('video chunk email:', e.message);
        rec.deliveryErrors.push(`מנה ${partNum} (מייל): ${e.message}`);
      }
    }

    if (chunkOk) rec.totalChunksOk++;
    return chunkOk;
  } finally {
    // חובה תמיד: מחיקה מיידית של המנה הקודמת מהשרת כדי לעולם לא להעמיס על RAM/דיסק!
    fs.rmSync(mp4Path, { force: true });
    for (const sp of subParts) fs.rm(sp, { recursive: true, force: true }, () => {});
  }
}

async function finalizeChunkedVideoRecording(rec) {
  rec.state = 'finalizing';
  let savedEntry = null;
  const actualSec = Math.round(rec.accumulatedSec) || (rec.totalChunksOk ? Math.max(1, Math.round((Date.now() - rec.startedAt) / 1000)) : 0);
  const endStampHe = nowIsraelInfo().shortStamp;
  const durLabel = formatMinutesOrSecHe(actualSec || 1);
  const title = `הקלטת וידאו ${rec.videoQuality} ${rec.station.name} (${rec.startStampHe}, ${durLabel})`;

  try {
    if (rec.savedPartsCount > 0 && rec.savedDir) {
      await writeYemotText(`ivr2:${rec.savedDir}/ext.ini`, playerIni(title)).catch(() => {});
      savedEntry = {
        id: rec.id, dir: rec.savedDir, slot: rec.savedSlot, type: 'recording',
        title, stationSub: rec.station.sub, stationName: rec.station.name,
        audioUrl: `recording://${rec.id}`, pageUrl: '',
        source: `שידור חי • ${rec.station.name}`, publishedHe: rec.startStampHe,
        downloadAllowed: false, durationSec: actualSec, parts: rec.savedPartsCount,
        truncatedAtSec: 0, addedAt: Date.now(), lastPlayedAt: 0, favorite: true, resume: null, bookmark: null
      };
      if (rec.phone) {
        await updateCallerMemory(rec.phone, m => {
          let list = [savedEntry, ...(m.library || []).filter(e => e.id !== savedEntry.id)];
          if (list.length > LIBRARY_SIZE) {
            const victims = list.slice(1).filter(e => !e.favorite)
              .sort((a, b) => (a.lastPlayedAt || a.addedAt) - (b.lastPlayedAt || b.addedAt))
              .slice(0, list.length - LIBRARY_SIZE);
            list = list.filter(e => !victims.includes(e));
            for (const v of victims) if (v.dir && v.dir !== rec.savedDir) deleteYemotPath(v.dir);
          }
          m.library = list;
        }).catch(() => {});
      }
    }

    const ok = rec.totalChunksOk > 0;
    let resultSpeech;
    if (!ok) {
      resultSpeech = `לא הצלחתי להקליט וידאו מ${rec.station.name}. השידור לא הגיב או נתקע.`;
    } else {
      const doneBits = [];
      if (savedEntry) doneBits.push(`נשמרה בספרייה (${rec.savedPartsCount} חלקי שמע)`);
      if (rec.deliveredEmailParts > 0) doneBits.push(`נשלחה למייל ${rec.emailTo} ב-${rec.deliveredEmailParts} מנות וידאו שוטפות של 5 דקות`);
      resultSpeech = [`${title} הושלמה ו${doneBits.join(' ו')}.`, ...rec.deliveryErrors.slice(0, 2)].join(' ');
    }

    if (rec.onComplete) {
      await rec.onComplete({
        ok, fullMp3Size: 0, actualSec, savedEntry,
        emailedParts: rec.deliveredEmailParts,
        chunksCount: rec.totalChunksOk,
        errors: rec.deliveryErrors, title
      });
    }
    if (rec.phone && !rec.skipBgComplete) {
      await completeBackgroundTask(rec.phone, {
        id: rec.id, title, ok, resultSpeech: clip(resultSpeech, 2500),
        itemId: savedEntry ? savedEntry.id : '', completedAt: endStampHe
      });
    }
  } catch (e) {
    console.error('finalizeChunkedVideoRecording fatal:', e.message);
  } finally {
    activeLiveRecordings.delete(rec.id);
    fs.rm(rec.dir, { recursive: true, force: true }, () => {});
  }
}

async function finalizeLiveRecording(rec) {
  rec.state = 'finalizing';
  let fullMp3Size = 0;
  let actualSec = 0;
  let savedEntry = null;
  let emailedParts = 0;
  const errs = [];
  const isVideo = rec.mediaMode === 'video';
  let title = `הקלטת ${isVideo ? 'וידאו ' : ''}${rec.station.name}`;

  try {
    const validSegs = rec.segments.filter(p => fs.existsSync(p) && fs.statSync(p).size > 2048);
    if (!validSegs.length) {
      const failSpeech = `לא הצלחתי להקליט ${isVideo ? 'וידאו' : 'שמע'} מ${rec.station.name}. השידור לא הגיב או נתקע.`;
      if (rec.onComplete) await rec.onComplete({ ok: false, fullMp3Size: 0, actualSec: 0, savedEntry: null, emailedParts: 0, errors: [failSpeech], title });
      if (rec.phone) {
        await completeBackgroundTask(rec.phone, {
          id: rec.id, title, ok: false, resultSpeech: failSpeech, itemId: '', completedAt: nowIsraelInfo().shortStamp
        });
      }
      return;
    }

    let fullMedia = validSegs[0];
    if (isVideo) {
      const mp4Out = path.join(rec.dir, 'full_video.mp4');
      try {
        if (validSegs.length > 1) {
          const concatTxt = path.join(rec.dir, 'concat.txt');
          fs.writeFileSync(concatTxt, validSegs.map(p => `file '${p.replace(/'/g, "'\\''")}'`).join('\n'));
          await execFileP(FFMPEG, ['-y', '-v', 'error', '-threads', '1', '-f', 'concat', '-safe', '0', '-i', concatTxt, '-c', 'copy', '-bsf:a', 'aac_adtstoasc', '-movflags', '+faststart', mp4Out], { timeout: 300000 });
        } else {
          await execFileP(FFMPEG, ['-y', '-v', 'error', '-threads', '1', '-i', validSegs[0], '-c', 'copy', '-bsf:a', 'aac_adtstoasc', '-movflags', '+faststart', mp4Out], { timeout: 300000 });
        }
        if (fs.existsSync(mp4Out) && fs.statSync(mp4Out).size > 4096) fullMedia = mp4Out;
      } catch (e) {
        // גיבוי ללא bsf במקרה שהאודיו אינו ADTS
        try {
          await execFileP(FFMPEG, ['-y', '-v', 'error', '-threads', '1', '-i', validSegs[0], '-c', 'copy', '-movflags', '+faststart', mp4Out], { timeout: 240000 });
          if (fs.existsSync(mp4Out) && fs.statSync(mp4Out).size > 4096) fullMedia = mp4Out;
        } catch (e2) {
          console.error('live rec video remux fallback:', e2.message);
        }
      }
    } else if (validSegs.length > 1) {
      const concatTxt = path.join(rec.dir, 'concat.txt');
      fs.writeFileSync(concatTxt, validSegs.map(p => `file '${p.replace(/'/g, "'\\''")}'`).join('\n'));
      const joined = path.join(rec.dir, 'full_joined.mp3');
      try {
        await execFileP(FFMPEG, ['-y', '-v', 'error', '-f', 'concat', '-safe', '0', '-i', concatTxt, '-c', 'copy', joined], { timeout: 300000 });
        if (fs.existsSync(joined) && fs.statSync(joined).size > 2048) fullMedia = joined;
      } catch (e) {
        console.error('live rec concat fallback:', e.message);
      }
    }

    fullMp3Size = fs.statSync(fullMedia).size;
    actualSec = Math.round(await ffmpegDuration(fullMedia)) || Math.round(rec.accumulatedSec) || Math.max(1, Math.round((Date.now() - rec.startedAt) / 1000));
    const endStampHe = nowIsraelInfo().shortStamp;
    const durLabel = formatMinutesOrSecHe(actualSec);
    title = isVideo
      ? `הקלטת וידאו ${rec.videoQuality} ${rec.station.name} (${rec.startStampHe}, ${durLabel})`
      : `הקלטת ${rec.station.name} (${rec.startStampHe}, ${durLabel})`;

    if (rec.delivery === 'save' || rec.delivery === 'both') {
      try {
        savedEntry = await saveLiveRecordingToLibrary(rec, fullMedia, actualSec, title);
      } catch (e) {
        console.error('live rec save error:', e.message);
        errs.push(`שמירה בספרייה נכשלה: ${e.message}`);
      }
    }
    if (rec.delivery === 'email' || rec.delivery === 'both') {
      try {
        emailedParts = await emailLiveRecordingMp3(rec, fullMedia, actualSec, title, endStampHe);
      } catch (e) {
        console.error('live rec email error:', e.message);
        errs.push(`השליחה למייל נכשלה: ${e.message}`);
      }
    }

    // רישום ב-sessionFiles אם המתקשר כרגע בשיחה חיה כדי שנחום יכיר את ההקלטה
    if (rec.phone && activeCallsByPhone[rec.phone]) {
      const liveS = calls[activeCallsByPhone[rec.phone]];
      if (liveS && fullMp3Size <= 22 * 1024 * 1024) {
        try {
          registerSessionFile(liveS, {
            filename: `${safeFileName(rec.station.name)}_${Date.now()}.${isVideo ? 'mp4' : 'mp3'}`,
            kind: isVideo ? 'video' : 'audio',
            mimeType: isVideo ? 'video/mp4' : 'audio/mpeg',
            buffer: fs.readFileSync(fullMedia),
            title,
            description: `הקלטת שידור חי מ-${rec.station.name}`
          });
        } catch (e) {}
      }
    }

    const ok = errs.length === 0 && (
      (rec.delivery === 'save' && !!savedEntry) ||
      (rec.delivery === 'email' && emailedParts > 0) ||
      (rec.delivery === 'both' && (!!savedEntry || emailedParts > 0))
    );
    const doneParts = [];
    if (savedEntry) doneParts.push('נשמרה בספרייה האישית שלך');
    if (emailedParts > 0) doneParts.push(emailedParts > 1 ? `נשלחה למייל ${rec.emailTo} ב-${emailedParts} חלקים` : `נשלחה למייל ${rec.emailTo}`);
    const resultSpeech = [
      doneParts.length ? `${title} הושלמה ו${doneParts.join(' ו')}.` : `${title} לא הושלמה.`,
      ...errs
    ].join(' ');

    if (rec.onComplete) {
      await rec.onComplete({ ok, fullMp3Size, actualSec, savedEntry, emailedParts, errors: errs, title, fullMp3: fullMedia });
    }
    if (rec.phone && !rec.skipBgComplete) {
      await completeBackgroundTask(rec.phone, {
        id: rec.id,
        title,
        ok,
        resultSpeech: clip(resultSpeech, 2500),
        itemId: savedEntry ? savedEntry.id : '',
        completedAt: endStampHe
      });
    }
  } catch (e) {
    console.error('finalizeLiveRecording fatal:', e.message);
    if (rec.phone && !rec.skipBgComplete) {
      await completeBackgroundTask(rec.phone, {
        id: rec.id,
        title,
        ok: false,
        resultSpeech: `אירעה שגיאה בעיבוד ההקלטה: ${e.message}`,
        itemId: '',
        completedAt: nowIsraelInfo().shortStamp
      }).catch(() => {});
    }
  } finally {
    activeLiveRecordings.delete(rec.id);
    fs.rm(rec.dir, { recursive: true, force: true }, () => {});
  }
}

async function recordHlsVideoDirect(streamUrl, segPath, remainSec, videoQuality, headers, onSpawn) {
  const hdrLines = [`User-Agent: ${DOWNLOAD_BROWSER_UA}`];
  if (headers) {
    for (const [k, v] of Object.entries(headers)) hdrLines.push(`${k}: ${v}`);
  }
  // בדיקה אם ל-HLS יש רצועת אודיו נפרדת — אז FFmpeg קורא ישירות את ה-master ובוחר וידאו + אודיו מסונכרנים
  let hasSeparateAudio = false;
  let variantIdx = 0;
  try {
    const r = await fetch(streamUrl, { headers: { 'User-Agent': DOWNLOAD_BROWSER_UA, ...(headers || {}) }, signal: AbortSignal.timeout(8000) });
    if (r.ok) {
      const txt = await r.text();
      hasSeparateAudio = /#EXT-X-MEDIA:[^\n]*TYPE=AUDIO[^\n]*URI="/i.test(txt);
      if (hasSeparateAudio) {
        const variants = [];
        const lines = txt.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
        let idx = 0;
        for (const l of lines) {
          if (/^#EXT-X-STREAM-INF:/i.test(l)) {
            const resM = /RESOLUTION=(\d+)x(\d+)/i.exec(l);
            const bwM = /BANDWIDTH=(\d+)/i.exec(l);
            variants.push({ idx: idx++, height: resM ? Number(resM[2]) : 0, bw: bwM ? Number(bwM[1]) : 0 });
          }
        }
        if (variants.length) {
          if (videoQuality === 'source') {
            variants.sort((a, b) => (b.height - a.height) || (b.bw - a.bw));
            variantIdx = variants[0].idx;
          } else {
            const targetH = parseInt(videoQuality.replace(/\D/g, ''), 10) || 480;
            variants.sort((a, b) => Math.abs((a.height || 480) - targetH) - Math.abs((b.height || 480) - targetH));
            variantIdx = variants[0].idx;
          }
        }
      }
    }
  } catch (e) {}

  if (!hasSeparateAudio) return false;

  const ctrl = new AbortController();
  const timeoutMs = (remainSec + 90) * 1000;
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  if (timer.unref) timer.unref();
  let proc = null;
  try {
    const args = [
      '-hide_banner', '-loglevel', 'error', '-y',
      '-headers', hdrLines.join('\r\n') + '\r\n',
      '-i', streamUrl,
      '-t', String(remainSec),
      '-map', `0:v:${variantIdx}?`, '-map', '0:a:0?',
      '-c', 'copy', '-f', 'mpegts', segPath
    ];
    proc = spawn(FFMPEG, args, { stdio: ['ignore', 'ignore', 'pipe'] });
    if (onSpawn) onSpawn(proc, ctrl);
    let errTail = '';
    proc.stderr.on('data', d => { errTail = (errTail + d.toString('utf8')).slice(-400); });
    const onAbort = () => { if (proc && proc.exitCode === null) { try { proc.kill('SIGTERM'); } catch (e) {} } };
    ctrl.signal.addEventListener('abort', onAbort, { once: true });
    await new Promise((resolve, reject) => {
      proc.on('close', code => {
        ctrl.signal.removeEventListener('abort', onAbort);
        if (code === 0 || (fs.existsSync(segPath) && fs.statSync(segPath).size > 8192)) resolve();
        else reject(new Error(errTail.trim() || `ffmpeg hls direct exit ${code}`));
      });
      proc.on('error', reject);
    });
    return true;
  } finally {
    clearTimeout(timer);
    if (proc && proc.exitCode === null) { try { proc.kill('SIGKILL'); } catch (e) {} }
  }
}

const VIDEO_CHUNK_SEC = 300; // 5 דקות מקסימום לכל מנה בווידאו — מונע עומס RAM בשרת

function startLiveRecordingJob({ phone, station, minutes, delivery = 'save', emailTo = '', mediaMode = 'audio', videoQuality = '480p', targetSecOverride = 0, chunkSecOverride = 0, onComplete = null, skipBgComplete = false }) {
  if (!FFMPEG) return { ok: false, error: 'רכיב ההקלטה אינו זמין כעת בשרת' };
  if (!station) return { ok: false, error: 'לא נבחרה תחנה או ערוץ תקינים' };
  const cleanMin = Math.min(1000, Math.max(1, Math.round(Number(minutes) || 0)));
  if (!cleanMin || cleanMin < 1 || cleanMin > 1000) {
    return { ok: false, error: 'יש לבחור משך הקלטה בין 1 ל-1000 דקות' };
  }
  const wantVideo = String(mediaMode || 'audio').toLowerCase() === 'video' && station.category === 'tv';
  const cleanQuality = normalizeVideoQuality(videoQuality);
  const deliv = /^(email|both|save)$/i.test(String(delivery || 'save')) ? String(delivery || 'save').toLowerCase() : 'save';
  const p = digitsOnly(phone);
  if ((deliv === 'save' || deliv === 'both') && !p) {
    return { ok: false, error: 'שמירה בספרייה האישית זמינה רק למספר טלפון מזוהה' };
  }
  if ((deliv === 'email' || deliv === 'both') && (!GAS_MAIL_URL || !String(emailTo || '').trim())) {
    return { ok: false, error: 'חסרה כתובת מייל מאושרת או הגדרת שליחת מייל' };
  }
  if (activeLiveRecordings.size >= 4) {
    return { ok: false, error: 'פועלות כעת 4 הקלטות במקביל בשרת. נסה שוב בעוד מספר דקות.' };
  }
  if (p && [...activeLiveRecordings.values()].filter(r => r.phone === p).length >= 2) {
    return { ok: false, error: 'יש לך כבר שתי הקלטות פעילות במקביל. המתן לסיומן או עצור אחת מתפריט ההקלטות.' };
  }

  const targetSec = targetSecOverride > 0 ? Math.max(2, Number(targetSecOverride)) : cleanMin * 60;
  const effectiveChunkSec = wantVideo ? (chunkSecOverride > 0 ? Math.max(2, Number(chunkSecOverride)) : VIDEO_CHUNK_SEC) : 0;
  const recId = newId('lr');
  const dir = path.join(os.tmpdir(), 'lrec_' + crypto.randomBytes(4).toString('hex'));
  fs.mkdirSync(dir, { recursive: true });
  const prof = recordingBitrateProfile(cleanMin);
  const startInfo = nowIsraelInfo();

  const rec = {
    id: recId,
    phone: p,
    station,
    minutes: cleanMin,
    targetSec,
    chunkSec: effectiveChunkSec,
    isChunkedVideo: wantVideo,
    delivery: deliv,
    emailTo: String(emailTo || '').trim(),
    mediaMode: wantVideo ? 'video' : 'audio',
    videoQuality: wantVideo ? cleanQuality : '',
    dir,
    profile: prof,
    startedAt: Date.now(),
    startStampHe: startInfo.shortStamp,
    state: 'recording',
    stopRequested: false,
    accumulatedSec: 0,
    currentSegStartedAt: 0,
    currentSegPath: '',
    proc: null,
    abortCtrl: null,
    segments: [],
    chunkCount: 0,
    totalChunksOk: 0,
    deliveredEmailParts: 0,
    savedPartsCount: 0,
    savedDir: '',
    savedSlot: 0,
    deliveryErrors: [],
    onComplete,
    skipBgComplete,
    promise: null
  };
  activeLiveRecordings.set(recId, rec);

  rec.promise = (async () => {
    const staticUrls = [station.url, ...(station.fallbackUrls || []), ...(station.fallbackUrl ? [station.fallbackUrl] : [])].filter(Boolean);
    const maxAttempts = station.maxUrlAttempts || staticUrls.length || 1;
    let urlIndex = stationBestUrlIdx[station.sub] || 0;
    let segNum = 0;
    let consecutiveFails = 0;
    const hlsState = { seqByHost: {}, seenKeys: new Set() };
    const maxWallDeadline = rec.startedAt + (targetSec + Math.max(180, Math.round(targetSec * 0.25))) * 1000;

    while (!rec.stopRequested && rec.accumulatedSec < targetSec - 1 && Date.now() < maxWallDeadline && consecutiveFails < 15) {
      const remainSec = Math.max(2, Math.ceil(targetSec - rec.accumulatedSec));
      const sliceSec = wantVideo ? Math.min(remainSec, effectiveChunkSec) : remainSec;
      const attemptIdx = urlIndex % Math.max(1, maxAttempts);
      let streamUrl = staticUrls[attemptIdx] || staticUrls[0] || '';
      if (typeof station.resolveUrl === 'function') {
        try { streamUrl = await station.resolveUrl(attemptIdx); }
        catch (e) { streamUrl = ''; }
      }
      if (!streamUrl) {
        consecutiveFails++;
        urlIndex++;
        if (!rec.stopRequested && consecutiveFails < 15) await sleep(2000);
        continue;
      }

      const segPath = path.join(dir, `seg_${String(++segNum).padStart(4, '0')}.${wantVideo ? 'ts' : 'mp3'}`);
      rec.currentSegPath = segPath;
      rec.currentSegStartedAt = Date.now();
      const useHls = Boolean(station.isHls || /\.m3u8(\?|$)/i.test(streamUrl));
      try {
        if (wantVideo && useHls) {
          const handledDirect = await recordHlsVideoDirect(
            streamUrl, segPath, sliceSec, cleanQuality, station.headers,
            (proc, ctrl) => { rec.proc = proc; rec.abortCtrl = ctrl; }
          ).catch(() => false);
          if (!handledDirect) {
            const vidArgs = ['-y', '-t', String(sliceSec), '-c', 'copy', '-f', 'mpegts', segPath];
            await pipeHlsToFfmpeg(streamUrl, vidArgs, {
              timeoutMs: (sliceSec + 90) * 1000,
              headers: station.headers,
              hlsState,
              videoQuality: cleanQuality,
              onSpawn: (proc, ctrl) => { rec.proc = proc; rec.abortCtrl = ctrl; }
            });
          }
        } else if (wantVideo) {
          const vidArgs = ['-y', '-t', String(sliceSec), '-c', 'copy', '-f', 'mpegts', segPath];
          await pipeUrlToFfmpeg(streamUrl, vidArgs, {
            timeoutMs: (sliceSec + 90) * 1000,
            headers: station.headers,
            onSpawn: (proc, ctrl) => { rec.proc = proc; rec.abortCtrl = ctrl; }
          });
        } else {
          const segArgs = [
            '-y', '-t', String(sliceSec), '-vn', '-af', 'volume=1.15',
            '-ar', prof.sampleRate, '-ac', '1', '-c:a', 'libmp3lame', '-b:a', prof.bitrate,
            segPath
          ];
          if (useHls) {
            await pipeHlsToFfmpeg(streamUrl, segArgs, {
              timeoutMs: (sliceSec + 90) * 1000,
              headers: station.headers,
              hlsState,
              onSpawn: (proc, ctrl) => { rec.proc = proc; rec.abortCtrl = ctrl; }
            });
          } else {
            await pipeUrlToFfmpeg(streamUrl, segArgs, {
              timeoutMs: (sliceSec + 90) * 1000,
              headers: station.headers,
              onSpawn: (proc, ctrl) => { rec.proc = proc; rec.abortCtrl = ctrl; }
            });
          }
        }
      } catch (e) {
        if (!rec.stopRequested) console.warn('live rec segment:', station.name, e.message);
      } finally {
        rec.proc = null;
        rec.abortCtrl = null;
      }

      const wallDeltaSec = Math.max(0, Math.round((Date.now() - rec.currentSegStartedAt) / 1000));
      rec.currentSegStartedAt = 0;
      rec.currentSegPath = '';
      const sz = fs.existsSync(segPath) ? fs.statSync(segPath).size : 0;
      if (sz > 2048) {
        stationBestUrlIdx[station.sub] = attemptIdx;
        const rawDur = await ffmpegDuration(segPath);
        const segDur = rawDur > 0 ? rawDur : Math.max(1, wallDeltaSec);
        const prevAcc = Math.round(rec.accumulatedSec);
        rec.accumulatedSec += segDur;
        consecutiveFails = 0;

        if (wantVideo) {
          // וידאו: המרת המנה הנוכחית (עד 5 דקות) ל-MP4 -> שליחה/העלאה מיידית -> מחיקת המנה מיד לשמירה על RAM ודיסק!
          const chunkMp4 = path.join(dir, `chunk_${String(rec.chunkCount).padStart(4, '0')}.mp4`);
          let deliverPath = segPath;
          try {
            try {
              await execFileP(FFMPEG, ['-y', '-v', 'error', '-threads', '1', '-i', segPath, '-c', 'copy', '-bsf:a', 'aac_adtstoasc', '-movflags', '+faststart', chunkMp4], { timeout: 180000 });
            } catch (eRemux) {
              await execFileP(FFMPEG, ['-y', '-v', 'error', '-threads', '1', '-i', segPath, '-c', 'copy', '-movflags', '+faststart', chunkMp4], { timeout: 180000 });
            }
            if (fs.existsSync(chunkMp4) && fs.statSync(chunkMp4).size > 2048) {
              deliverPath = chunkMp4;
              fs.rmSync(segPath, { force: true });
            }
          } catch (e) {
            deliverPath = segPath;
          }
          const idxNow = rec.chunkCount++;
          await deliverVideoChunkAndPurge(rec, deliverPath, idxNow, prevAcc, Math.round(segDur));
        } else {
          rec.segments.push(segPath);
        }
      } else {
        fs.rm(segPath, { force: true }, () => {});
        consecutiveFails++;
        urlIndex++;
        if (!rec.stopRequested && consecutiveFails < 15) await sleep(2000);
      }
    }

    if (wantVideo) await finalizeChunkedVideoRecording(rec);
    else await finalizeLiveRecording(rec);
  })().catch(e => {
    console.error('startLiveRecordingJob fatal:', e.message);
    activeLiveRecordings.delete(recId);
    fs.rm(dir, { recursive: true, force: true }, () => {});
  });

  return { ok: true, id: recId, station: station.name, minutes: cleanMin, delivery: deliv, mediaMode: rec.mediaMode, videoQuality: rec.videoQuality };
}

// ============================================================================
// תזמון הקלטות עתידיות + הערת השרת ע"י ימות המשיח (/wake-recordings ושלוחה /7/99)
// ============================================================================
const SCHEDULED_RECORDINGS_PATH = `ivr2:/${CHAT_EXT}/scheduled_recordings.json`;
let scheduledRecordingsCache = [];
let scheduledRecordingsLoadedAt = 0;
let scheduledCheckInFlight = false;

function hasUpcomingScheduledRecording(now = Date.now()) {
  return scheduledRecordingsCache.some(r => r && r.status === 'pending' && r.startMs > now - 300000 && r.startMs < now + 24 * 3600000);
}

async function loadScheduledRecordings(force = false) {
  if (!force && scheduledRecordingsLoadedAt && Date.now() - scheduledRecordingsLoadedAt < 60000) {
    return scheduledRecordingsCache;
  }
  if (!TOKEN) return scheduledRecordingsCache;
  try {
    const r = await readYemotText(SCHEDULED_RECORDINGS_PATH);
    if (r.status === 'ok' && r.contents) {
      const parsed = JSON.parse(r.contents);
      if (Array.isArray(parsed)) scheduledRecordingsCache = parsed;
      else if (parsed && Array.isArray(parsed.items)) scheduledRecordingsCache = parsed.items;
    }
    scheduledRecordingsLoadedAt = Date.now();
  } catch (e) {}
  return scheduledRecordingsCache;
}

async function saveScheduledRecordings(list) {
  const clean = (Array.isArray(list) ? list : []).slice(-40);
  scheduledRecordingsCache = clean;
  scheduledRecordingsLoadedAt = Date.now();
  if (!TOKEN) return true;
  try {
    return await writeYemotText(SCHEDULED_RECORDINGS_PATH, JSON.stringify({ updatedAt: Date.now(), items: clean }), 12000);
  } catch (e) {
    return false;
  }
}

async function scheduleLiveRecording({ phone, station, startMs, minutes, delivery = 'save', emailTo = '', mediaMode = 'audio', videoQuality = '480p' }) {
  if (!station) return { ok: false, error: 'תחנה או ערוץ לא נמצאו' };
  const cleanMin = Math.min(1000, Math.max(1, Math.round(Number(minutes) || 0)));
  if (!cleanMin) return { ok: false, error: 'משך ההקלטה חייב להיות בין 1 ל-1000 דקות' };
  const now = Date.now();
  if (!Number.isFinite(startMs) || startMs < now + 30000) {
    return { ok: false, error: 'זמן התחלת ההקלטה המתוזמנת חייב להיות בעתיד' };
  }
  if (startMs > now + 14 * 86400000) {
    return { ok: false, error: 'ניתן לתזמן הקלטה עד 14 ימים קדימה' };
  }
  const wantVideo = String(mediaMode || 'audio').toLowerCase() === 'video' && station.category === 'tv';
  const startStampHe = (() => {
    try {
      const p = new Intl.DateTimeFormat('en-GB', {
        timeZone: 'Asia/Jerusalem', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false
      }).formatToParts(new Date(startMs));
      const m = Object.fromEntries(p.map(x => [x.type, x.value]));
      return `${m.day}/${m.month} ${m.hour}:${m.minute}`;
    } catch (e) {
      return fmtTimeIL(startMs) || new Date(startMs).toISOString();
    }
  })();
  const item = {
    id: newId('sr'),
    phone: digitsOnly(phone),
    stationSub: station.sub,
    stationName: station.name,
    startMs,
    startStampHe,
    minutes: cleanMin,
    delivery: /^(email|both|save)$/i.test(String(delivery || 'save')) ? String(delivery).toLowerCase() : 'save',
    emailTo: String(emailTo || '').trim(),
    mediaMode: wantVideo ? 'video' : 'audio',
    videoQuality: wantVideo ? normalizeVideoQuality(videoQuality) : '',
    status: 'pending',
    createdAt: now
  };
  const list = await loadScheduledRecordings(true);
  list.push(item);
  await saveScheduledRecordings(list);
  return { ok: true, item, wakeExtension: `/${LIVE_STREAM_EXT || CHAT_EXT}/99`, wakeUrl: PUBLIC_URL ? `${PUBLIC_URL}/wake-recordings` : '' };
}

async function cancelScheduledRecording(phone, idOrStation = '') {
  const p = digitsOnly(phone);
  const q = String(idOrStation || '').trim().toLowerCase();
  const list = await loadScheduledRecordings(true);
  const target = list.find(x =>
    x.status === 'pending' &&
    (!p || x.phone === p) &&
    (!q || x.id.toLowerCase() === q || x.stationSub.toLowerCase() === q || String(x.stationName || '').toLowerCase().includes(q))
  );
  if (!target) return { ok: false, error: 'לא נמצאה הקלטה מתוזמנת מתאימה לביטול' };
  target.status = 'cancelled';
  await saveScheduledRecordings(list);
  return { ok: true, cancelled: target };
}

async function checkScheduledRecordings(forceReload = false) {
  if (scheduledCheckInFlight) return { checked: 0, started: 0 };
  scheduledCheckInFlight = true;
  let startedCount = 0;
  try {
    const list = await loadScheduledRecordings(forceReload);
    const now = Date.now();
    let changed = false;
    for (const item of list) {
      if (!item || item.status !== 'pending') continue;
      // חלון הפעלה: מהמועד המדויק (או עד 30 שניות לפני) ועד 8 דקות איחור אם השרת התעורר משינה
      if (item.startMs <= now + 20000) {
        const lateMs = now - item.startMs;
        const maxGraceMs = Math.min(8 * 60000, Math.max(120000, item.minutes * 30000));
        if (lateMs > maxGraceMs) {
          item.status = 'missed';
          changed = true;
          continue;
        }
        const st = LIVE_RADIO_STATIONS.find(x => x.sub === item.stationSub) || resolveLiveStation(item.stationName);
        if (!st) {
          item.status = 'failed';
          changed = true;
          continue;
        }
        const remainMin = Math.max(1, Math.round((item.minutes * 60000 - Math.max(0, lateMs)) / 60000));
        const started = startLiveRecordingJob({
          phone: item.phone,
          station: st,
          minutes: remainMin,
          delivery: item.delivery,
          emailTo: item.emailTo,
          mediaMode: item.mediaMode || 'audio',
          videoQuality: item.videoQuality || '480p'
        });
        item.status = started.ok ? 'started' : 'failed';
        item.startedRecId = started.ok ? started.id : '';
        item.startedAt = now;
        changed = true;
        if (started.ok) {
          startedCount++;
          console.log(`scheduled recording triggered: ${st.name} (${item.mediaMode}) for ${remainMin}m`);
        }
      }
    }
    if (changed) {
      const pruned = list.filter(x => x.status === 'pending' || (now - (x.createdAt || 0) < 7 * 86400000));
      await saveScheduledRecordings(pruned);
    }
    return { checked: list.length, started: startedCount, pending: list.filter(x => x.status === 'pending').length };
  } finally {
    scheduledCheckInFlight = false;
  }
}

async function runRecordLiveStream(args, t) {
  if (!t || !t.ph) return { error: 'הקלטת שידור חי ברקע זמינה רק למספר טלפון מזוהה' };
  const act = String(args.action || 'start').toLowerCase();
  const mine = [...activeLiveRecordings.values()].filter(r => r.phone === t.ph);

  if (act === 'list_scheduled') {
    const list = await loadScheduledRecordings(true);
    const mineSched = list.filter(x => x.status === 'pending' && x.phone === t.ph).sort((a, b) => a.startMs - b.startMs);
    return {
      status: 'ok',
      scheduled_recordings: mineSched.map(x => ({
        schedule_id: x.id,
        station: x.stationName,
        start_time_he: x.startStampHe,
        minutes: x.minutes,
        media_mode: x.mediaMode,
        video_quality: x.videoQuality || '',
        delivery: x.delivery
      })),
      wake_extension: `/${LIVE_STREAM_EXT || CHAT_EXT}/99`
    };
  }

  if (act === 'cancel_scheduled') {
    const res = await cancelScheduledRecording(t.ph, args.schedule_id || args.station || '');
    if (!res.ok) return { error: res.error };
    return { status: 'cancelled', station: res.cancelled.stationName, start_time_he: res.cancelled.startStampHe };
  }

  if (act === 'status') {
    const mem = await loadCallerMemory(t.ph);
    const schedList = await loadScheduledRecordings(false);
    const mineSched = schedList.filter(x => x.status === 'pending' && x.phone === t.ph);
    const savedRecs = ((mem && mem.library) || []).filter(e => e.type === 'recording').slice(0, 5)
      .map(e => ({ item_id: e.id, title: e.title, duration_sec: e.durationSec, added_at: e.publishedHe }));
    return {
      status: 'ok',
      active_recordings: mine.map(r => ({
        recording_id: r.id,
        station: r.station.name,
        media_mode: r.mediaMode,
        video_quality: r.videoQuality || '',
        elapsed_seconds: elapsedRecordingSec(r),
        target_minutes: r.minutes,
        delivery: r.delivery
      })),
      scheduled_recordings: mineSched.map(x => ({
        schedule_id: x.id, station: x.stationName, start_time_he: x.startStampHe, minutes: x.minutes, media_mode: x.mediaMode, video_quality: x.videoQuality || ''
      })),
      saved_recordings: savedRecs
    };
  }

  if (act === 'stop') {
    const reqSt = args.station ? resolveLiveStation(args.station) : null;
    const target = (reqSt && mine.find(r => r.station.sub === reqSt.sub)) || mine[0];
    if (!target) return { error: 'לא נמצאה הקלטה פעילה לעצירה' };
    stopLiveRecordingJob(target.id);
    return {
      status: 'stopping',
      recording_id: target.id,
      station: target.station.name,
      elapsed_seconds: elapsedRecordingSec(target),
      message: 'ההקלטה נעצרת כעת ותישמר או תישלח בסיום העיבוד'
    };
  }

  const st = resolveLiveStation(args.station || '');
  if (!st) {
    return { error: 'לא זיהיתי את תחנת הרדיו או ערוץ הטלוויזיה. אפשרויות: ערוץ 14, כאן 11, חדשות 12, חדשות 13, כאן רשת ב, 103FM, גלי צהל, גלגלצ, גלי ישראל, קול חי מיוזיק, רדיו קול חי, קול ברמה.' };
  }
  const mins = Math.round(Number(args.minutes) || 0);
  if (!mins || mins < 1 || mins > 1000) {
    return { error: 'יש לציין משך הקלטה בין 1 ל-1000 דקות' };
  }
  const reqVideo = /video|mp4|וידאו|צפייה|טלוויזיה/i.test(String(args.media_mode || ''));
  const mediaMode = (reqVideo && st.category === 'tv') ? 'video' : 'audio';
  const videoQuality = mediaMode === 'video' ? normalizeVideoQuality(args.video_quality) : '';
  const delivRaw = String(args.delivery || (mediaMode === 'video' ? 'email' : 'save')).toLowerCase();
  const delivery = /both|שניהם|גם/.test(delivRaw) ? 'both' : (/email|mail|מייל/.test(delivRaw) ? 'email' : 'save');

  const scheduleStartMs = (act === 'schedule' || args.start_time) ? parseScheduleStartMs(args.start_time) : 0;
  if (act === 'schedule' && (!scheduleStartMs || scheduleStartMs <= Date.now() + 30000)) {
    return { error: 'לתזמון הקלטה יש לציין שעת התחלה עתידית, למשל 20:00 או +30m או מחר 08:00' };
  }

  let emailTo = '';
  if (delivery === 'email' || delivery === 'both') {
    const recip = await resolveOrConfirmEmailRecipient(t, args.recipient_email, null, {
      _confirmedByKey: !!args._confirmedByKey,
      recordingArgs: { stationSub: st.sub, stationName: st.name, minutes: mins, delivery, mediaMode, videoQuality, scheduleStartMs }
    });
    if (recip.status !== 'ok') return recip;
    emailTo = recip.to;
  }

  if (scheduleStartMs > Date.now() + 30000) {
    const sched = await scheduleLiveRecording({
      phone: t.ph, station: st, startMs: scheduleStartMs, minutes: mins, delivery, emailTo, mediaMode, videoQuality
    });
    if (!sched.ok) return { error: sched.error };
    const chunkNote = mediaMode === 'video' ? ' בווידאו, ההקלטה תישלח ותישמר במנות שוטפות של 5 דקות בזמן אמת כדי לשמור על יציבות השרת.' : '';
    return {
      status: 'recording_scheduled',
      schedule_id: sched.item.id,
      station: st.name,
      start_time_he: sched.item.startStampHe,
      minutes: mins,
      media_mode: mediaMode,
      video_quality: videoQuality,
      delivery,
      wake_extension: sched.wakeExtension,
      instruction_to_model: `אשר בקצרה שתוזמנה הקלטת ${mediaMode === 'video' ? 'וידאו באיכות ' + videoQuality : 'שמע'} של ${st.name} לשעה ${sched.item.startStampHe} למשך ${mins} דקות.${chunkNote} שלוחת ההערה בימות המשיח ${sched.wakeExtension} מוכנה להערת השרת בעת הצורך.`
    };
  }

  const started = startLiveRecordingJob({ phone: t.ph, station: st, minutes: mins, delivery, emailTo, mediaMode, videoQuality });
  if (!started.ok) return { error: started.error };
  const tz = await getPhoneFreeTzintukList(t.ph).catch(() => ({ registered: null }));
  const vidChunkHint = mediaMode === 'video' ? ' כל 5 דקות תשלח מנה למייל ותימחק מיד מהשרת לשמירה על הזיכרון.' : '';
  return {
    status: 'recording_started',
    recording_id: started.id,
    station: st.name,
    minutes: mins,
    media_mode: mediaMode,
    video_quality: videoQuality,
    delivery,
    ...(emailTo ? { email_to: emailTo } : {}),
    tzintuk_registered: tz.registered === true,
    instruction_to_model: tz.registered === true
      ? `אשר בקצרה שהקלטת ${mediaMode === 'video' ? 'הווידאו באיכות ' + videoQuality + ' של ' : ''}${st.name} למשך ${mins} דקות החלה ברקע.${vidChunkHint} צנתוק יישלח בסיום.`
      : `אשר בקצרה שהקלטת ${mediaMode === 'video' ? 'הווידאו באיכות ' + videoQuality + ' של ' : ''}${st.name} למשך ${mins} דקות החלה ברקע.${vidChunkHint} הצע להירשם לצנתוקים בחינם (register_tzintuk) כדי לקבל צלצול התרעה בסיום.`
  };
}

const RADIO_MENU_SPEECH = 'רדיו וערוצי חדשות בשידור חי. לערוצי החדשות 14, 11, 12 ו-13 הקש כוכבית. להקלטת שידור חי או הקלטות שמורות הקש 9. לתחנות הרדיו: לכאן רשת ב הקש 1, לרדיו 103 אף אם הקש 2, לגלי צהל הקש 3, לגלגלצ הקש 4, לגלי ישראל הקש 5, לקול חי מיוזיק הקש 6, לרדיו קול חי הקש 7, לקול ברמה הקש 8. לחזרה לשיחה עם נחום הקש 0.';
const TV_NEWS_MENU_SPEECH = 'ערוצי החדשות בשידור חי. לערוץ 14 הקש 4, לכאן 11 הקש 1, לחדשות 12 הקש 2, לחדשות 13 הקש 3. להקלטת שידור חי או הקלטות שמורות הקש 5 או 9. לתחנות הרדיו הקש כוכבית, ולחזרה לשיחה עם נחום הקש 0.';

async function radioMenuRef(radioDir, view) {
  const isTv = view === 'tv';
  try {
    return await sysClip({ d: radioDir }, isTv ? TV_NEWS_MENU_SPEECH : RADIO_MENU_SPEECH, 14000, isTv ? 'rad_tv_menu_v5_nahum' : 'rad_menu_v6_nahum');
  } catch (e) {
    return `f-${radioDir}/M1003`;
  }
}

async function handleLiveRadio(req, res) {
  const q = { ...req.query, ...req.body };
  const ph = phoneOf(q);
  const id = 'rad_' + (ph || '') + '_' + idOf(q);
  const radioDir = '/' + (LIVE_STREAM_EXT || CHAT_EXT);
  const chatDir = '/' + CHAT_EXT;
  res.type('text/plain');

  let rs = radioSessions[id];
  if (q.hangup === 'yes') {
    if (rs) cleanupReplyFiles(rs);
    delete radioSessions[id];
    return res.send('noop=bye');
  }

  if (!rs) {
    const memInit = ph ? await loadCallerMemory(ph).catch(() => null) : null;
    rs = radioSessions[id] = {
      d: radioDir,
      vc: (memInit && memInit.vc) || '',
      pace: (memInit && memInit.pace) || '',
      rFiles: [],
      n: 0, p: '', station: '', view: 'radio', lastSeq: -1, connecting: false, announcedConnect: false, waitCount: 0,
      recState: '', recDraft: null, recName: '', manageMeta: null, pendingPrefixChain: '',
      t: Date.now(), e: crypto.randomBytes(3).toString('hex')
    };
  }
  rs.t = Date.now();

  const rsSay = async (text, prefix, wait = 10, maxDigits = 1) => {
    cleanupReplyFiles(rs);
    rs.n++; rs.p = prefix + rs.e + rs.n;
    const built = await ttsUploadChain(rs, text, Date.now() + 35000, { voice: VOICE_BY[rs.vc], pace: rs.pace }, prefix.toLowerCase() + rs.e + rs.n);
    rs.rFiles = (built && built.files) ? built.files : [];
    const chain = (built && built.chain) ? built.chain : await sysClip({ d: radioDir }, text, 15000);
    return res.send(`read=${chain}=${rs.p},no,${maxDigits},1,${wait}${TAP_EMPTY}`);
  };

  const startMinutesPrompt = async targetSt => {
    rs.recState = 'minutes';
    rs.recDraft = { stationSub: targetSt.sub };
    return rsSay(`הקש את מספר הדקות להקלטה של ${targetSt.name}, בין 1 ל-1000 דקות, ובסיום הקש סולמית. לביטול הקש 0.`, 'RMN', 15, 4);
  };

  const stationPickPrompt = async () => {
    const txt = rs.view === 'tv'
      ? 'בחר ערוץ להקלטה: לערוץ 14 הקש 4, לכאן 11 הקש 1, לחדשות 12 הקש 2, לחדשות 13 הקש 3. למעבר לרדיו הקש כוכבית, לביטול 0.'
      : 'בחר תחנת רדיו להקלטה: לרשת ב הקש 1, 103 אף אם 2, גלי צהל 3, גלגלצ 4, גלי ישראל 5, קול חי מיוזיק 6, קול חי 7, קול ברמה 8. לערוצי החדשות הקש כוכבית, לביטול 0.';
    return rsSay(txt, 'RMP', 10, 1);
  };

  const startRecordEmailPrompt = async () => {
    cleanupReplyFiles(rs);
    rs.recState = 'email_record';
    rs.n++; rs.p = 'RMR' + rs.e + rs.n;
    rs.recName = 'rmr' + rs.e + 'n' + rs.n;
    const ref = await sysClip(rs, 'אמור כעת לאט ובבירור באנגלית את כתובת המייל המלאה ובסיום הקש סולמית', 15000);
    return res.send(`read=${ref}=${rs.p},no,record,${radioDir},${rs.recName},no,,,3,45`);
  };

  const openManagePrompt = async () => {
    const activeList = [...activeLiveRecordings.values()].filter(r => !ph || r.phone === ph);
    const activeRec = activeList[0] || null;
    const mem = ph ? await loadCallerMemory(ph) : null;
    const savedRecs = ((mem && mem.library) || []).filter(e => e.type === 'recording').sort((a, b) => (b.addedAt || 0) - (a.addedAt || 0));
    const latestSaved = savedRecs[0] || null;
    rs.recState = 'manage';
    rs.manageMeta = { activeId: activeRec ? activeRec.id : '', savedItem: latestSaved };
    const parts = [];
    if (activeRec) {
      const elMin = Math.max(0, Math.round(elapsedRecordingSec(activeRec) / 60));
      parts.push(`הקלטה פעילה: ${activeRec.station.name}, עברו כ-${elMin} דקות מתוך ${activeRec.minutes}. לעצירה מוקדמת ושמירה כעת הקש 1`);
    }
    if (latestSaved) {
      parts.push(`הקלטה שמורה אחרונה: ${latestSaved.title}. להאזנה הקש ${activeRec ? 2 : 1}`);
    }
    if (!parts.length) parts.push('אין לך כרגע הקלטות פעילות או שמורות');
    parts.push('להתחלת הקלטה חדשה הקש 3, לחזרה הקש 0.');
    return rsSay(parts.join('. '), 'RMG', 10, 1);
  };

  const exitRecToStreamOrMenu = async (prefixNotice = '') => {
    rs.recState = '';
    rs.recDraft = null;
    rs.manageMeta = null;
    if (prefixNotice) {
      const nRef = await sysClip({ d: radioDir }, prefixNotice, 12000).catch(() => '');
      if (nRef) rs.pendingPrefixChain = nRef;
    }
    if (rs.station) {
      rs.connecting = false;
      rs.announcedConnect = true;
      rs.waitCount = 0;
      const stCur = LIVE_RADIO_STATIONS.find(x => x.sub === rs.station);
      if (stCur) {
        const strCur = ensureStationStreamer(stCur);
        if (strCur.latest) rs.lastSeq = Math.max(-1, strCur.latest.seq - 1);
      }
      return null;
    }
    const menuRef = await radioMenuRef(radioDir, rs.view);
    rs.n++; rs.p = 'RM' + rs.e + rs.n;
    const chain = rs.pendingPrefixChain ? `${rs.pendingPrefixChain}.${menuRef}` : menuRef;
    rs.pendingPrefixChain = '';
    return res.send(`read=${chain}=${rs.p},no,1,1,9${TAP_EMPTY}`);
  };

  const launchRecordingAndPrompt = async (targetSt, mins, delivery, emailTo, mediaMode = 'audio', videoQuality = '480p') => {
    const started = startLiveRecordingJob({ phone: ph, station: targetSt, minutes: mins, delivery, emailTo, mediaMode, videoQuality });
    rs.recDraft = null;
    if (!started.ok) {
      rs.recState = '';
      return rsSay(started.error + '. להמשך הקש 0.', 'RME', 8, 1);
    }
    const actionDesc = delivery === 'save'
      ? 'תישמר בספרייה האישית שלך להאזנה בקו'
      : (delivery === 'email' ? `תישלח למייל ${emailTo}` : `תישמר בקו ותישלח למייל ${emailTo}`);
    const modeDesc = mediaMode === 'video' ? `וידאו באיכות ${videoQuality} ` : '';
    const tz = ph ? await getPhoneFreeTzintukList(ph).catch(() => ({ registered: null })) : { registered: false };
    if (tz.registered === true) {
      const doneRes = await exitRecToStreamOrMenu(`הקלטת ${modeDesc}של ${targetSt.name} למשך ${mins} דקות החלה ברקע, ובסיום ${actionDesc} ויישלח אליך צנתוק אישי.`);
      if (doneRes) return doneRes;
      return 'RESUME_STREAM';
    }
    rs.recState = 'tzintuk_offer';
    return rsSay(`הקלטת ${modeDesc}של ${targetSt.name} למשך ${mins} דקות החלה ברקע, ובסיום ${actionDesc}. לקבלת צנתוק חינמי כשהקלטה תסתיים הקש 1 להרשמה מהירה, להמשך הקש 2.`, 'RZT', 10, 1);
  };

  const pressed = rs.p ? digitsOf(q[rs.p]) : '';
  if (pressed === '*#' || (rs.recState && rs.recState !== 'pick_station' && isRootMenuKey(pressed))) {
    cleanupReplyFiles(rs);
    delete radioSessions[id];
    return res.send('go_to_folder=/');
  }
  if (!rs.station && !rs.recState && !pressed && ph && pendingRadioTarget.size) {
    const now = Date.now();
    for (const [k, v] of pendingRadioTarget) {
      if (now - v.at > 60000) pendingRadioTarget.delete(k);
    }
    const target = pendingRadioTarget.get(ph);
    if (target) {
      pendingRadioTarget.delete(ph);
      if (now - target.at < 35000) {
        rs.view = target.view || 'radio';
        if (target.station) {
          rs.station = target.station;
          rs.lastSeq = -1;
          rs.connecting = false;
          rs.announcedConnect = false;
          rs.waitCount = 0;
        }
      }
    }
  }

  // ---- ניהול תפריטי ומצבי ההקלטה בתוך שלוחת השידור החי ----
  if (rs.recState) {
    const draftSt = (rs.recDraft && LIVE_RADIO_STATIONS.find(x => x.sub === rs.recDraft.stationSub)) || null;
    if (rs.recState === 'menu') {
      if (pressed === '1') { rs.recState = 'pick_station'; return await stationPickPrompt(); }
      if (pressed === '2') return await openManagePrompt();
      const ex = await exitRecToStreamOrMenu();
      if (ex && ex !== 'RESUME_STREAM') return ex;
    } else if (rs.recState === 'hub') {
      const curSt = LIVE_RADIO_STATIONS.find(x => x.sub === rs.station);
      if (pressed === '1' && curSt) return await startMinutesPrompt(curSt);
      if (pressed === '2') return await openManagePrompt();
      if (pressed === '8') {
        rs.station = '';
        rs.lastSeq = -1;
        rs.announcedConnect = false;
        const ex = await exitRecToStreamOrMenu();
        if (ex && ex !== 'RESUME_STREAM') return ex;
      } else {
        const ex = await exitRecToStreamOrMenu();
        if (ex && ex !== 'RESUME_STREAM') return ex;
      }
    } else if (rs.recState === 'pick_station') {
      if (pressed === '0') {
        const ex = await exitRecToStreamOrMenu();
        if (ex && ex !== 'RESUME_STREAM') return ex;
      } else if (pressed === '*') {
        rs.view = rs.view === 'tv' ? 'radio' : 'tv';
        return await stationPickPrompt();
      } else if (rs.view === 'tv' && /^[1-4]$/.test(pressed)) {
        const tvMap = { '1': 'tv11', '2': 'tv12', '3': 'tv13', '4': 'tv14' };
        const picked = LIVE_RADIO_STATIONS.find(x => x.sub === tvMap[pressed]);
        if (picked) return await startMinutesPrompt(picked);
        return await stationPickPrompt();
      } else if (rs.view !== 'tv' && /^[1-8]$/.test(pressed)) {
        const picked = LIVE_RADIO_STATIONS.find(x => x.sub === pressed);
        if (picked) return await startMinutesPrompt(picked);
        return await stationPickPrompt();
      } else {
        return await stationPickPrompt();
      }
    } else if (rs.recState === 'minutes') {
      if (!pressed || pressed === '0' || !draftSt) {
        const ex = await exitRecToStreamOrMenu('ההקלטה בוטלה.');
        if (ex && ex !== 'RESUME_STREAM') return ex;
      } else {
        const minStr = pressed.replace(/\D/g, '');
        const mins = parseInt(minStr, 10);
        if (!minStr || !Number.isFinite(mins) || mins < 1 || mins > 1000) {
          return rsSay('מספר הדקות חייב להיות בין 1 ל-1000. הקש את מספר הדקות להקלטה, ובסיום הקש סולמית. לביטול הקש 0.', 'RMN', 15, 4);
        }
        rs.recDraft.minutes = mins;
        rs.recDraft.mediaMode = 'audio';
        rs.recDraft.videoQuality = '480p';
        if (draftSt.category === 'tv') {
          rs.recState = 'media_mode';
          return rsSay(`נבחרו ${mins} דקות להקלטת ${draftSt.name}. להקלטת שמע בלבד הקש 1, להקלטת וידאו באיכות 360 חסכונית הקש 2, לווידאו 480 איכות רגילה הקש 3, לווידאו 720 איכות גבוהה הקש 4, לווידאו באיכות מקור מלאה הקש 5, לביטול הקש 0.`, 'RMQ', 12, 1);
        }
        rs.recState = 'action';
        return rsSay(`נבחרו ${mins} דקות להקלטת ${draftSt.name}. לשמירה בספרייה האישית שלך להאזנה בקו הקש 1, לשליחה למייל בסיום הקש 2, גם לשמירה בקו וגם לשליחה למייל הקש 3, לביטול הקש 0.`, 'RMA', 12, 1);
      }
    } else if (rs.recState === 'media_mode') {
      if (pressed === '0' || !draftSt) {
        const ex = await exitRecToStreamOrMenu('ההקלטה בוטלה.');
        if (ex && ex !== 'RESUME_STREAM') return ex;
      } else {
        const qMap = { '1': ['audio', ''], '2': ['video', '360p'], '3': ['video', '480p'], '4': ['video', '720p'], '5': ['video', 'source'] };
        const chosen = qMap[pressed] || ['audio', ''];
        rs.recDraft.mediaMode = chosen[0];
        rs.recDraft.videoQuality = chosen[1] || '480p';
        rs.recState = 'action';
        const modeTxt = rs.recDraft.mediaMode === 'video' ? `וידאו באיכות ${rs.recDraft.videoQuality}` : 'שמע';
        return rsSay(`נבחרה הקלטת ${modeTxt} של ${draftSt.name} למשך ${rs.recDraft.minutes} דקות. לשליחה למייל בסיום הקש 2, גם לשמירה בקו וגם למייל הקש 3, לשמירת השמע בקו בלבד הקש 1, לביטול הקש 0.`, 'RMA', 12, 1);
      }
    } else if (rs.recState === 'action') {
      if (pressed === '0' || !draftSt) {
        const ex = await exitRecToStreamOrMenu('ההקלטה בוטלה.');
        if (ex && ex !== 'RESUME_STREAM') return ex;
      } else if (pressed === '1') {
        if (!ph) return rsSay('שמירה בספרייה האישית זמינה רק למספר מזוהה. לשליחה למייל הקש 2, לביטול הקש 0.', 'RMA', 10, 1);
        const lRes = await launchRecordingAndPrompt(draftSt, rs.recDraft.minutes, 'save', '', rs.recDraft.mediaMode || 'audio', rs.recDraft.videoQuality || '480p');
        if (lRes && lRes !== 'RESUME_STREAM') return lRes;
      } else if (pressed === '2' || pressed === '3') {
        if (pressed === '3' && !ph) {
          return rsSay('שמירה בקו זמינה רק למספר מזוהה. לשליחה למייל בלבד הקש 2, לביטול הקש 0.', 'RMA', 10, 1);
        }
        rs.recDraft.delivery = pressed === '2' ? 'email' : 'both';
        const mem = ph ? await loadCallerMemory(ph) : null;
        const toMail = defaultRecipient({ ph, callerMem: mem });
        if (!toMail) {
          rs.recState = 'email_missing';
          const saveOpt = ph ? ', לשמירת ההקלטה בקו בלבד הקש 2' : '';
          return rsSay(`עדיין לא שמורה לך כתובת מייל אישית. להקלטת כתובת המייל שלך באנגלית כעת הקש 1${saveOpt}, לביטול הקש 0.`, 'RME', 12, 1);
        }
        rs.recDraft.emailTo = toMail;
        rs.recDraft.spelled = spellEmailForHebrewSpeech(toMail);
        rs.recState = 'email_confirm';
        return rsSay(`ההקלטה של ${draftSt.name} למשך ${rs.recDraft.minutes} דקות תישלח בסיום לכתובת: ${rs.recDraft.spelled}. לאישור והתחלת ההקלטה הקש 1, להחלפת כתובת המייל הקש 2, לביטול הקש 0.`, 'RMC', 12, 1);
      } else {
        return rsSay(`לשמירה בספרייה הקש 1, לשליחה למייל 2, לשניהם 3, לביטול 0.`, 'RMA', 10, 1);
      }
    } else if (rs.recState === 'email_missing') {
      if (pressed === '1' && draftSt) {
        return await startRecordEmailPrompt();
      } else if (pressed === '2' && draftSt && ph) {
        const lRes = await launchRecordingAndPrompt(draftSt, rs.recDraft.minutes, 'save', '', 'audio', '');
        if (lRes && lRes !== 'RESUME_STREAM') return lRes;
      } else {
        const ex = await exitRecToStreamOrMenu('ההקלטה בוטלה.');
        if (ex && ex !== 'RESUME_STREAM') return ex;
      }
    } else if (rs.recState === 'email_confirm') {
      if (pressed === '1' && draftSt && rs.recDraft.emailTo) {
        const lRes = await launchRecordingAndPrompt(draftSt, rs.recDraft.minutes, rs.recDraft.delivery || 'email', rs.recDraft.emailTo, rs.recDraft.mediaMode || 'audio', rs.recDraft.videoQuality || '480p');
        if (lRes && lRes !== 'RESUME_STREAM') return lRes;
      } else if (pressed === '2' && draftSt) {
        return await startRecordEmailPrompt();
      } else {
        const ex = await exitRecToStreamOrMenu('ההקלטה בוטלה.');
        if (ex && ex !== 'RESUME_STREAM') return ex;
      }
    } else if (rs.recState === 'email_record') {
      const recVal = digitsOf(q[rs.p]);
      const recName = rs.recName;
      rs.recName = '';
      let extracted = '';
      try {
        if (recName && draftSt) {
          const dl = Date.now() + 30000;
          const audio = await download(recName, dl, radioDir, recVal, normApiExt(q) || radioDir);
          const whisperTxt = await transcribeHebrewWhisper(audio, dl);
          let rawExtract = whisperTxt;
          if (KEYS.length) {
            const r = await textGen({
              contents: [{ role: 'user', parts: [{ inlineData: { mimeType: 'audio/wav', data: audio.toString('base64') } }, { text: `חלץ אך ורק את כתובת המייל באנגלית מתוך ההקלטה (תמלול עזר: "${whisperTxt}"). החזר רק user@domain.com, ואם לא ברור החזר none.` }] }]
            }, dl, 'minimal');
            rawExtract = responseText(r);
          }
          extracted = normalizeSpokenEmailInput(rawExtract) || normalizeSpokenEmailInput(whisperTxt);
        }
      } catch (e) {
        console.error('radio email record:', e.message);
      } finally {
        if (recName) del(recName, radioDir);
      }
      if (!extracted || !draftSt) {
        rs.recState = 'email_missing';
        const saveOpt = ph ? ', לשמירה בקו בלבד הקש 2' : '';
        return rsSay(`לא הצלחתי לזהות כתובת מייל תקינה. להקלטה חוזרת הקש 1${saveOpt}, לביטול הקש 0.`, 'RME', 12, 1);
      }
      rs.recDraft.emailTo = extracted;
      rs.recDraft.spelled = spellEmailForHebrewSpeech(extracted);
      rs.recState = 'email_confirm';
      return rsSay(`קלטתי את הכתובת: ${rs.recDraft.spelled}. לאישור והתחלת ההקלטה הקש 1, להקלטה חוזרת הקש 2, לביטול הקש 0.`, 'RMC', 12, 1);
    } else if (rs.recState === 'tzintuk_offer') {
      if (pressed === '1' && ph) {
        rs.recState = '';
        const regExt = await ensurePersonalTzintukExt(ph, { endExt: LIVE_STREAM_EXT || CHAT_EXT });
        if (regExt) {
          cleanupReplyFiles(rs);
          return res.send(`go_to_folder=${regExt}`);
        }
      }
      const ex = await exitRecToStreamOrMenu();
      if (ex && ex !== 'RESUME_STREAM') return ex;
    } else if (rs.recState === 'manage') {
      const mm = rs.manageMeta || {};
      rs.manageMeta = null;
      if (pressed === '1' && mm.activeId) {
        stopLiveRecordingJob(mm.activeId);
        const ex = await exitRecToStreamOrMenu('עוצר את ההקלטה כעת. הקובץ יישמר ויישלח בסיום העיבוד.');
        if (ex && ex !== 'RESUME_STREAM') return ex;
      } else if ((pressed === '2' || (!mm.activeId && pressed === '1')) && mm.savedItem && ph) {
        rs.recState = '';
        const mem = await loadCallerMemory(ph);
        cleanupReplyFiles(rs);
        queuePlayInChat((ph + '_') + idOf(q), ph, mem, mm.savedItem, mm.savedItem.resume || null);
        return res.send(`go_to_folder=${chatDir}`);
      } else if (pressed === '3') {
        const curSt = rs.station ? LIVE_RADIO_STATIONS.find(x => x.sub === rs.station) : null;
        if (curSt) return await startMinutesPrompt(curSt);
        rs.recState = 'pick_station';
        return await stationPickPrompt();
      } else {
        const ex = await exitRecToStreamOrMenu();
        if (ex && ex !== 'RESUME_STREAM') return ex;
      }
    }
  } else {
    // ---- ניווט רגיל בשלוחת הרדיו וערוצי החדשות ----
    if (pressed === '0') {
      cleanupReplyFiles(rs);
      delete radioSessions[id];
      return res.send(`go_to_folder=${chatDir}`);
    }
    if (pressed === '*') {
      rs.view = rs.view === 'tv' ? 'radio' : 'tv';
      rs.station = '';
      rs.lastSeq = -1;
      rs.connecting = false;
      rs.announcedConnect = false;
      rs.waitCount = 0;
    } else if (pressed === '9') {
      if (rs.station) {
        const curSt = LIVE_RADIO_STATIONS.find(x => x.sub === rs.station);
        if (curSt) {
          rs.recState = 'hub';
          return rsSay(`אפשרויות עבור ${curSt.name}: להקלטת השידור ברקע הקש 1, להקלטות פעילות ושמורות הקש 2, לבחירת תחנה אחרת הקש 8, לתפריט הראשי של הקו הקש כוכבית, להמשך האזנה הקש 0.`, 'RMH', 10, 1);
        }
      }
      rs.recState = 'menu';
      return rsSay('הקלטת שידור חי ברקע. לבחירת תחנה או ערוץ להקלטה הקש 1, להקלטות פעילות ושמורות הקש 2, לתפריט הראשי של הקו הקש כוכבית, לחזרה לתפריט הקש 0.', 'RMM', 10, 1);
    } else if (rs.view === 'tv' && pressed === '5') {
      if (rs.station) {
        const curSt = LIVE_RADIO_STATIONS.find(x => x.sub === rs.station);
        if (curSt) return await startMinutesPrompt(curSt);
      }
      rs.recState = 'menu';
      return rsSay('הקלטת ערוץ חדשות ברקע. לבחירת ערוץ להקלטה הקש 1, להקלטות פעילות ושמורות הקש 2, לתפריט הראשי של הקו הקש כוכבית, לחזרה הקש 0.', 'RMM', 10, 1);
    } else if (rs.view === 'tv' && /^[1-4]$/.test(pressed)) {
      const tvMap = { '1': 'tv11', '2': 'tv12', '3': 'tv13', '4': 'tv14' };
      const nextSub = tvMap[pressed];
      if (rs.station !== nextSub) {
        rs.station = nextSub;
        rs.lastSeq = -1;
        rs.connecting = false;
        rs.announcedConnect = false;
        rs.waitCount = 0;
      }
    } else if (rs.view !== 'tv' && /^[1-8]$/.test(pressed)) {
      if (rs.station !== pressed) {
        rs.station = pressed;
        rs.lastSeq = -1;
        rs.connecting = false;
        rs.announcedConnect = false;
        rs.waitCount = 0;
      }
    }
  }

  if (!rs.station) {
    const menuRef = await radioMenuRef(radioDir, rs.view);
    const chain = rs.pendingPrefixChain ? `${rs.pendingPrefixChain}.${menuRef}` : menuRef;
    rs.pendingPrefixChain = '';
    rs.n++; rs.p = 'RM' + rs.e + rs.n;
    return res.send(`read=${chain}=${rs.p},no,1,1,9${TAP_EMPTY}`);
  }

  const st = LIVE_RADIO_STATIONS.find(x => x.sub === rs.station);
  if (!st || !FFMPEG) {
    rs.station = '';
    rs.announcedConnect = false;
    rs.waitCount = 0;
    const menuRef = await radioMenuRef(radioDir, rs.view);
    rs.n++; rs.p = 'RM' + rs.e + rs.n;
    return res.send(`read=${menuRef}=${rs.p},no,1,1,9${TAP_EMPTY}`);
  }

  if (ph && rs.lastSavedStation !== st.sub) {
    rs.lastSavedStation = st.sub;
    updateCallerMemory(ph, mem => {
      mem.lastActivity = {
        type: 'radio',
        stationSub: st.sub,
        stationName: st.name,
        view: rs.view || (st.category === 'tv' ? 'tv' : 'radio'),
        at: Date.now()
      };
    }).catch(() => {});
  }

  const streamer = ensureStationStreamer(st);
  // בוחר עד 2 מקטעים רצופים מתוך מאגר 8 המקטעים להשמעה רציפה חלקה ללא דילוגים
  const pickNextBatch = () => {
    const now = Date.now();
    const ring = (streamer.segments || []).filter(seg => seg && now - seg.uploadedAt < 95000);
    if (!ring.length) {
      return (streamer.latest && streamer.latest.seq > rs.lastSeq && now - streamer.latest.uploadedAt < 45000)
        ? [streamer.latest]
        : null;
    }
    if (rs.lastSeq < 0) {
      return ring.length >= 2 ? ring.slice(-2) : [ring[ring.length - 1]];
    }
    const s1 = ring.find(seg => seg.seq === rs.lastSeq + 1);
    if (s1) {
      const s2 = ring.find(seg => seg.seq === rs.lastSeq + 2);
      return s2 ? [s1, s2] : [s1];
    }
    const newer = ring.filter(seg => seg.seq > rs.lastSeq);
    if (!newer.length) return null;
    if (newer.length > 5) return newer.slice(-2);
    return (newer[1] && newer[1].seq === newer[0].seq + 1) ? [newer[0], newer[1]] : [newer[0]];
  };
  const withPrefix = ref => {
    if (!rs.pendingPrefixChain) return ref;
    const combined = `${rs.pendingPrefixChain}.${ref}`;
    rs.pendingPrefixChain = '';
    return combined;
  };

  if (!pickNextBatch() && !rs.announcedConnect && !streamer.failedError) {
    rs.connecting = true;
    rs.announcedConnect = true;
    rs.waitCount = 0;
    const connText = st.category === 'tv'
      ? `מתחבר כעת לשידור של ${st.name}. להקלטת הערוץ הקש 5, לתפריט או הקלטות 9`
      : `מתחבר כעת לשידור של ${st.name}. להקלטת השידור או תפריט הקש 9`;
    const connRef = await sysClip({ d: radioDir }, connText, 12000, `rad_conn_${st.sub}_v6_nahum`);
    rs.n++; rs.p = 'RC' + rs.e + rs.n;
    return res.send(`read=${withPrefix(connRef)}=${rs.p},no,1,1,5${TAP_EMPTY}`);
  }

  if (!pickNextBatch() && !streamer.failedError) {
    const waitEnd = Date.now() + 9000;
    while (Date.now() < waitEnd && !pickNextBatch() && !streamer.failedError) {
      await sleep(250);
    }
  }

  const batch = pickNextBatch();
  if ((streamer.failedError && !batch) || (!batch && rs.waitCount >= 2)) {
    const reason = streamer.failedError || `timeout after ${rs.waitCount} retries`;
    console.error('live radio stream error:', st.name, reason);
    stopStationStreamer(st.sub);
    rs.station = '';
    rs.lastSeq = -1;
    rs.connecting = false;
    rs.announcedConnect = false;
    rs.waitCount = 0;
    const errRef = await sysClip({ d: radioDir }, `מצטער, השידור של ${st.name} לא מגיב או נתקע כרגע. בחר תחנה אחרת`, 14000, `rad_err_v6_${st.sub}`).catch(() => '');
    const menuRef = await radioMenuRef(radioDir, rs.view);
    rs.n++; rs.p = 'RM' + rs.e + rs.n;
    return res.send(`read=${withPrefix(errRef ? errRef + '.' + menuRef : menuRef)}=${rs.p},no,1,1,9${TAP_EMPTY}`);
  }

  if (!batch) {
    rs.waitCount++;
    const waitRef = await sysClip({ d: radioDir }, 'עוד רגע', 8000, 'rad_wait_v6_nahum');
    rs.n++; rs.p = 'RW' + rs.e + rs.n;
    return res.send(`read=${withPrefix(waitRef)}=${rs.p},no,1,1,3${TAP_EMPTY}`);
  }

  const wavChain = batch.map(seg => `f-${radioDir}/${seg.wavName}`).join('.');
  rs.lastSeq = batch[batch.length - 1].seq;
  rs.connecting = false;
  rs.announcedConnect = true;
  rs.waitCount = 0;
  rs.n++; rs.p = 'RP' + rs.e + rs.n;
  return res.send(`read=${withPrefix(wavChain)}=${rs.p},no,1,1,1${TAP_EMPTY}`);
}

async function setupYemotExtensionsOnBoot() {
  if (!TOKEN || !PUBLIC_URL) return;
  const keyQ = API_SECRET ? `?key=${encodeURIComponent(API_SECRET)}` : '';

  // 0. שלוחת "חזרה למקום האחרון" בשלוחה הראשית לגמרי של הקו (/2 -> /resume)
  if (RESUME_EXT) {
    const resDir = '/' + RESUME_EXT;
    try {
      await writeYemotText(`ivr2:${resDir}/ext.ini`, `type=api\ntitle=חזרה למקום האחרון\napi_link=${PUBLIC_URL}/resume${keyQ}`, 10000);
      console.log(`root resume-last-place extension configured on ${resDir} -> ${PUBLIC_URL}/resume`);
    } catch (e) {
      console.error('root resume ext setup note:', e.message);
    }
  }

  // 1. שלוחת הרדיו וערוצי החדשות בשידור חי (7) + שלוחת הערת השרת להקלטות מתוזמנות (/7/99)
  if (LIVE_STREAM_EXT) {
    const radioDir = '/' + LIVE_STREAM_EXT;
    try {
      await writeYemotText(`ivr2:${radioDir}/ext.ini`, `type=api\ntitle=רדיו וערוצי חדשות חי\napi_link=${PUBLIC_URL}/radio${keyQ}`, 10000);
      await writeYemotText(`ivr2:${radioDir}/99/ext.ini`, `type=api\ntitle=הערת שרת להקלטות מתוזמנות\napi_link=${PUBLIC_URL}/wake-recordings${keyQ}`, 10000);
      if (TTS_KEYS.length || CLOUD_TTS_KEY) {
        await sysClip({ d: radioDir }, RADIO_MENU_SPEECH, 18000, 'rad_menu_v6_nahum').catch(() => {});
        await sysClip({ d: radioDir }, TV_NEWS_MENU_SPEECH, 18000, 'rad_tv_menu_v5_nahum').catch(() => {});
        await sysClip({ d: radioDir }, 'מתחבר כעת לשידור החי, רק רגע', 12000, 'rad_conn_v6_nahum').catch(() => {});
        await sysClip({ d: radioDir }, 'עוד רגע', 12000, 'rad_wait_v6_nahum').catch(() => {});
      }
      console.log(`live radio & TV news relay configured on ${radioDir} -> ${PUBLIC_URL}/radio (wake: ${radioDir}/99)`);
    } catch (e) {
      console.error('live radio setup note:', e.message);
    }
  }

  // 2. שלוחת תחזית מזג האוויר המלאה (6)
  if (WEATHER_EXT) {
    const wDir = '/' + WEATHER_EXT;
    try {
      await writeYemotText(`ivr2:${wDir}/ext.ini`, `type=api\ntitle=תחזית מזג אוויר מלאה\napi_link=${PUBLIC_URL}/weather${keyQ}`, 10000);
      console.log(`weather extension configured on ${wDir} -> ${PUBLIC_URL}/weather`);
    } catch (e) {
      console.error('weather ext setup note:', e.message);
    }
  }

  // 2b. שלוחת נגן ההשמעות השמורות (8) — ניווט, תתי-תיקיות, העברה ושליחה למייל
  if (MEDIA_PLAYER_EXT) {
    const mpDir = '/' + MEDIA_PLAYER_EXT;
    try {
      await writeYemotText(`ivr2:${mpDir}/ext.ini`, `type=api\ntitle=נגן ההשמעות השמורות\napi_link=${PUBLIC_URL}/media-player${keyQ}`, 10000);
      console.log(`saved media player extension configured on ${mpDir} -> ${PUBLIC_URL}/media-player`);
    } catch (e) {
      console.error('media player ext setup note:', e.message);
    }
  }

  // 3. שלוחת רישום לצנתוקים בחינם (/5/8) ותיקון כל שלוחות הטלפון האישיות הקיימות (tzintuk_end=/5)
  try {
    await writeYemotText(
      `ivr2:/${CHAT_EXT}/8/ext.ini`,
      `type=tzintuk\ntitle=הרשמה לצנתוקים בחינם\nlist_tzintuk=1\ntzintuk_say_system_info_on_answer=yes\ntzintuk_end=/${CHAT_EXT}`,
      10000
    );
    const sub58 = await ymGet('GetIVR2Dir', { path: `ivr2:/${CHAT_EXT}/8` }, 10000).catch(() => null);
    if (sub58 && Array.isArray(sub58.dirs)) {
      for (const d of sub58.dirs) {
        if (d && /^\d{7,15}$/.test(d.name)) {
          await ensurePersonalTzintukExt(d.name).catch(() => {});
        }
      }
    }
  } catch (e) {
    console.error('tzintuk ext setup note:', e.message);
  }

  // 4. שלוחת היסטוריה (9) + סימניות משנה (/9/8)
  if (HISTORY_EXT) {
    try {
      await writeYemotText(`ivr2:/${HISTORY_EXT}/ext.ini`, `type=api\ntitle=היסטוריית שיחות\napi_link=${PUBLIC_URL}/history${keyQ}`, 10000);
      await writeYemotText(`ivr2:/${HISTORY_EXT}/8/ext.ini`, `type=api\ntitle=סימניות שמורות\napi_link=${PUBLIC_URL}/bookmarks${keyQ}`, 10000);
    } catch (e) {}
  }
}

async function migrateLegacyPlayerInisOnBoot() {
  if (!TOKEN || !MEDIA_PLAYER_EXT || !PLAYER_API_ENABLED) return;
  const rootPath = `ivr2:/${MEDIA_PLAYER_EXT}`;
  const rootDir = await ymGet('GetIVR2Dir', { path: rootPath }, 10000).catch(() => null);
  const phoneDirs = (rootDir && Array.isArray(rootDir.dirs) ? rootDir.dirs : [])
    .map(d => d && d.name)
    .filter(n => /^\d{7,15}$/.test(String(n || '')));
  let migrated = 0, inspected = 0;
  for (const ph of phoneDirs) {
    if (inspected >= 60) break;
    const phDir = await ymGet('GetIVR2Dir', { path: `${rootPath}/${ph}` }, 10000).catch(() => null);
    const slots = (phDir && Array.isArray(phDir.dirs) ? phDir.dirs : []).map(d => d && d.name).filter(Boolean);
    for (const slot of slots) {
      if (inspected >= 60) break;
      inspected++;
      const iniPath = `${rootPath}/${ph}/${slot}/ext.ini`;
      const cur = await readYemotText(iniPath).catch(() => null);
      const txt = cur && cur.status === 'ok' ? String(cur.contents || '') : '';
      if (/control_play[4679]=send_api/.test(txt)) {
        const titleM = /^title=(.+)$/m.exec(txt);
        const cleanTitle = (titleM && titleM[1] ? titleM[1] : 'השמעה').trim();
        await writeYemotText(iniPath, playerIni(cleanTitle), 10000).catch(() => {});
        migrated++;
      }
      await sleep(120);
    }
  }
  if (migrated) console.log(`player INI migration: updated ${migrated}/${inspected} legacy folders to clean controls`);
}

// ============================================================================
// סנכרון בעליית השרת: טעינת קבצי הקול הקיימים, ניקוי זמניים והפעלת משימות מחזוריות
// ============================================================================
async function syncAudioRegistryAndCatalogOnBoot() {
  getMusicCatalog(true).catch(() => {});
  loadReminderIndex().catch(() => {});
  loadFollowIndex().catch(() => {});
  loadScheduledRecordings(true).then(() => checkScheduledRecordings(false)).catch(() => {});
  syncSavedCookiesToDownloader(false).catch(() => {});
  setInterval(() => { checkScheduledRecordings(false).catch(e => console.error('scheduled rec:', e.message)); }, 30000).unref();
  setInterval(() => { if (!isSleepHoursIsrael()) getMusicCatalog(true).catch(() => {}); }, 30 * 60000).unref();
  setInterval(() => { if (!isSleepHoursIsrael()) checkFollows().catch(e => console.error('follows:', e.message)); }, 30 * 60000).unref();
  setInterval(() => { if (!isShabbatIsrael()) checkReminders().catch(e => console.error('reminders:', e.message)); }, 60000).unref();
  setTimeout(() => {
    if (!isSleepHoursIsrael()) checkFollows().catch(() => {});
    if (!isShabbatIsrael()) checkReminders().catch(() => {});
  }, 60000).unref();
  if (PUBLIC_URL) {
    setInterval(() => {
      if (needsKeepAlive()) {
        fetch(PUBLIC_URL + '/', { signal: AbortSignal.timeout(10000) }).catch(() => {});
        syncSavedCookiesToDownloader(false).catch(() => {});
      }
    }, 5 * 60000).unref();
  }

  if (!TOKEN) return;

  let saved = {};
  if (REGISTRY_PATH) {
    const r = await readYemotText(REGISTRY_PATH);
    if (r.status === 'ok') { try { saved = JSON.parse(r.contents); } catch (e) {} }
  }
  if (saved.ttsMonth && saved.ttsMonth.month) Object.assign(ttsMonth, saved.ttsMonth);
  if (saved.ytDaily && saved.ytDaily.day === getYtDailyState().day) {
    ytDaily.count = Math.max(0, Number(saved.ytDaily.count) || 0);
    ytDaily.ids = Array.isArray(saved.ytDaily.ids) ? saved.ytDaily.ids.slice(-200) : [];
  }
  const entries = saved.entries || {};
  const activeVoiceKey = ttsVoiceKey(VOICE);

  const mainDir = '/' + CHAT_EXT;
  const greeting = (Object.values(EXTS).find(e => e.d === mainDir) || EXT_FIRST).g;
  const corePrompts = [
    { id: 'sys_open', text: joinGreeting(greeting) },
    { id: 'sys_menu', text: MENU },
    { id: 'sys_rec', text: 'דבר אחרי הצליל' },
    { id: 'sys_ack', text: 'רגע אחד' },
    ...WAIT_PHRASES.map((text, idx) => ({ id: `sys_wait_${idx}`, text })),
    { id: 'sys_kb', text: KB_START },
    { id: 'sys_more', text: `${KB_MORE}. ${MENU}` },
    { id: 'sys_back', text: BACK_FROM_PLAYER },
    { id: 'sys_bg', text: BG_OFFER },
    { id: 'sys_err', text: `${ERR}. ${MENU}` }
  ];
  const protectedByKey = {};
  for (const item of corePrompts) {
    protectedByKey[mainDir + '/' + clipHashName(activeVoiceKey, item.text, 'sp')] = { text: item.text, semanticId: item.id, dir: mainDir };
  }
  for (const ft of FIXED_PROMPTS) {
    const clean = String(ft || '').replace(/\s+/g, ' ').trim();
    if (clean) protectedByKey[mainDir + '/' + clipHashName(activeVoiceKey, clean, 'sp')] = { text: clean, semanticId: 'fixed', dir: mainDir };
  }
  if (LIVE_STREAM_EXT) {
    const radioDir = '/' + LIVE_STREAM_EXT;
    const radioFixed = [
      { id: 'rad_menu_v6_nahum', text: RADIO_MENU_SPEECH },
      { id: 'rad_tv_menu_v5_nahum', text: TV_NEWS_MENU_SPEECH },
      { id: 'rad_conn_v6_nahum', text: 'מתחבר כעת לשידור החי, רק רגע' },
      { id: 'rad_wait_v6_nahum', text: 'עוד רגע' }
    ];
    for (const rf of radioFixed) {
      const clean = String(rf.text || '').replace(/\s+/g, ' ').trim();
      protectedByKey[radioDir + '/' + clipHashName(activeVoiceKey, clean, 'sp')] = { text: clean, semanticId: rf.id, dir: radioDir };
    }
  }

  const dirs = uniqueList([mainDir, EXT_FIRST.d, LIVE_STREAM_EXT ? '/' + LIVE_STREAM_EXT : '']);
  let purgedLegacy = 0;
  for (const d of dirs) {
    const onDisk = await listYemotWavSet(d);
    for (const wavName of onDisk) {
      if (/^dy[0-9a-f]{10}$/.test(wavName)) {
        del(wavName, d);
      } else if (wavName === ELEVATOR_MUSIC_NAME) {
        sysReady[d + '/' + wavName] = true;
      } else if (wavName.startsWith('sp')) {
        const k = d + '/' + wavName;
        const meta = entries[k];
        const prot = protectedByKey[k];
        if (meta && meta.voice === activeVoiceKey) {
          sysReady[k] = true;
        } else if (prot) {
          sysReady[k] = true;
          sysRegistry[k] = {
            name: wavName, dir: d, text: prot.text,
            voice: activeVoiceKey, semanticId: prot.semanticId,
            updatedAt: (meta && meta.updatedAt) || Date.now()
          };
          registryDirty = true;
        } else {
          // מנקה אוטומטית הקלטות ישנות שאינן בקול הגברי הפעיל של נחום
          del(wavName, d);
          purgedLegacy++;
          registryDirty = true;
        }
      }
    }
  }
  for (const [k, meta] of Object.entries(entries)) {
    if (!meta || !sysReady[k]) continue;
    if (!meta.semanticId && !FIXED_PROMPTS.has(meta.text) && Date.now() - (meta.updatedAt || 0) > 7 * 86400000) {
      del(meta.name, meta.dir);
      delete sysReady[k];
      delete sysRegistry[k];
      registryDirty = true;
      continue;
    }
    if (!sysRegistry[k]) sysRegistry[k] = meta;
  }

  // העלאת מוזיקת המעליות הרגועה לשימוש קבוע בזמני ההמתנה
  ensureElevatorMusicClip(mainDir).catch(() => {});

  let reused = 0, created = 0;
  if (TTS_KEYS.length || CLOUD_TTS_KEY) {
    for (const item of corePrompts) {
      const key = mainDir + '/' + clipHashName(activeVoiceKey, item.text, 'sp');
      if (sysReady[key]) {
        reused++;
        if (item.id === 'sys_err') fallbackErrClipRef = 'f-' + key;
        continue;
      }
      await sysClip({ d: mainDir }, item.text, 20000, item.id);
      created++;
      await sleep(TTS_ENGINE === 'cloud' ? 350 : 6500);
    }
  }

  await setupYemotExtensionsOnBoot().catch(e => console.error('ext boot setup:', e.message));
  migrateLegacyPlayerInisOnBoot().catch(e => console.error('ini migrate:', e.message));
  await persistAudioRegistry();
  console.log(`audio sync (Nahum ${activeVoiceKey}): ${reused} reused, ${created} generated, ${purgedLegacy} legacy clips purged`);
}

if (require.main === module) {
  // תקלה בודדת לא מפילה את השרת ואת כל השיחות הפעילות
  process.on('unhandledRejection', e => console.error('unhandled rejection:', (e && e.message) || e));
  process.on('uncaughtException', e => console.error('uncaught exception:', (e && e.stack) || e));
  // בפריסה חדשה: משלימים כתיבות זיכרון ויוצאים
  const shutdown = () => Promise.race([
    Promise.all([...Object.values(memQueues), persistAudioRegistry()]),
    sleep(4000)
  ]).finally(() => process.exit(0));
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);

  app.listen(process.env.PORT || 3000, () => {
    console.log(`kav-ai-nahum v${VERSION} up`);
    setTimeout(() => syncAudioRegistryAndCatalogOnBoot().catch(e => console.error('Boot sync error:', e.message)), 1000);
  });
}

module.exports = {
  app,
  cleanTransitHe,
  cleanStopName,
  naturalDurationHe,
  naturalDistanceHe,
  parseIsraelTimeInput,
  buildPolishedRouteV2,
  finalizeTopRoutes,
  buildInitialTransitSpeech,
  extractUrlsFromGroqMessage,
  // לבדיקות
  _internals: {
    calls, callerCache, usage, ttsMonth, sysReady, bgPendingEmails, activeCallsByPhone,
    parseGasReply, sendViaGasEmail, fitAndBatchAttachments, loadCallerMemory, updateCallerMemory,
    buildHistoryForModel, routeGroups, declsForGroups, failedActionNotes, parseArtifactFiles,
    relevantPassages, playerIni, ensureInLibrary, newSession, createTurn, runDeepReasoningExpert,
    ttsOne, runSelftest, sweepSessions, checkFollows, TEXT_MODELS, TTS_LIST, GROQ_REASONING_MODELS,
    DEFAULT_HOME_PLACE, resolveSavedPlaceText, extractIsraeliStopCode, resolveIsraeliBusStop,
    fetchLiveStopArrivals, runBusStopInfo, runBusLineSchedule, runGoogleMapsRoute, runGetWeather,
    pipeHlsToFfmpeg, pipeUrlToFfmpeg, LIVE_RADIO_STATIONS,
    enterShortcutsHub, handleShortcutsKey, getEffectiveShortcuts, buildMorningBriefingSpeech,
    dispatchOrRequireEmailConfirmation, resolveOrConfirmEmailRecipient, formatEtaHe, pushJobProgress, runSaveCallerMemory,
    edgeCacheBase, resolveLiveStation, resolveMakoLiveUrl, pendingRadioTarget, pendingChatResume,
    ensurePersonalTzintukExt, fetchFreeTzintukLists, getPhoneFreeTzintukList,
    isCallerActiveInYemot, sendYemotTzintukDetailed, sendYemotTzintuk, completeBackgroundTask,
    activeLiveRecordings, recordingBitrateProfile, startLiveRecordingJob, stopLiveRecordingJob,
    scheduleLiveRecording, cancelScheduledRecording, checkScheduledRecordings, hasUpcomingScheduledRecording,
    runRecordLiveStream, handleLiveRadio, handleMediaPlayer, handlePlayer, handleRootResume, handleRouteMenuKey, parseCtl,
    MENU_OPEN, DEFAULT_GREET, RESUME_EXT, VOICE, VOICE_BY, cloudVoiceName, ttsVoiceKey,
    resumeLastPlace, describeLastActivity, GENERAL_NEWS_FEEDS, AI_TECH_FEEDS, FINANCE_NEWS_FEEDS,
    runFindAndEmailDocument, runSearchAndEmailImages, runSearchGlobalMedia, runEmailMedia, runDownloadWebpage,
    runSummarizeVideo, runFollowSocialTopic, checkSocialFollows, enterSocialFollowsHub, handleSocialFollowsKey,
    queuePendingEmailAction, downloadDirectMediaFast, resolveMediaItemsList, cloudTts, ttsMemCache,
    normalizeForTts, buildMediaPostContextMarkdown, resolveAndFetchInstagramVideoFast, resolveAndFetchSocialVideoFast, buildCleanReadableHtml, DEFAULT_SPEAKING_RATE,
    isSportsArticle, fetchComprehensiveNewsArticles, fetchAiTechNewsBriefing, fetchFinanceNewsBriefing, fetchEconomyTechNewsBriefing,
    needsKeepAlive, isShabbatIsrael, isSleepHoursIsrael,
    radioSessions, mediaPlayerSessions, kbKey, kbFinal, isRootMenuKey, generateElevatorMusicWav, hlsCanonicalSegKey,
    WAIT_PHRASES, KB_KEYS, canUseYoutubeDownload, markYoutubeDownloadUsed, DAILY_DOWNLOAD_LIMIT, ytDaily,
    extractReadableWebText, BASE_RULES, VOICE_CTL, GROUP_RULES, GROUP_PATTERNS,
    buildSystemEmailConfirmSpeech, deliverVideoChunkAndPurge, finalizeChunkedVideoRecording,
    runTrainSchedule, runVoiceSocialFeed, enterVoiceFeed, handleVoiceFeedKey,
    fetchHtmlDocumentSmart, queryIsraelRailSchedule, resolveRailStation, ISRAEL_RAIL_STATIONS,
    parseTurnSubtasks, beginTurnTask, recordToolExecution, toolCallSignature, buildStepAntiDriftReminder, completeTurnTask, buildAgentLedgerContext,
    askModel, buildTurnContext, buildSystemPrompt, detectDesiredThinkingLevel, runSendEmail, runCreateAndEmailFiles, doTurn,
    registerSessionFile, listSessionFiles, buildSessionFilesPromptSummary
  }
};
