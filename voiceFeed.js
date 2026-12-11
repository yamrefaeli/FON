'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

const {
  ISRAELI_SOCIAL_MAP,
  sanitizeAsciiHandle,
  resolveSocialHandles,
  parseTelegramHtmlPosts,
  searchInstagramVideos,
  extractInstagramPostMeta
} = require('./deepMediaSearch');

const {
  extractSocialVideoMeta,
  searchSocialPlatformVideos,
  buildMediaAlbumIndexHtml
} = require('./socialAdvanced');

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36';

function cleanSpeechPostText(raw) {
  let txt = String(raw || '')
    .replace(/\[([^\]]+)\]\((https?:\/\/[^)]+)\)/g, '$1')
    .replace(/https?:\/\/\S+/gi, ' ')
    .replace(/(?:t\.me|telegram\.me|x\.com|twitter\.com|instagram\.com)\/\S+/gi, ' ')
    .replace(/[#*_`~|>▪•►»]+/g, ' ')
    .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/gu, ' ')
    .replace(/(?:צפו|להרשמה|הצטרפו|עקבו\s+אחרינו|שתפו|קישור\s+בתגובות)[:\s]*$/gim, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (txt.length > 900) txt = txt.slice(0, 900).replace(/\s+\S*$/, '') + '.';
  return txt;
}

function formatTimeAgoHe(tsMs) {
  if (!tsMs || !Number.isFinite(tsMs)) return '';
  const diffMin = Math.max(0, Math.round((Date.now() - tsMs) / 60000));
  if (diffMin < 2) return 'ממש עכשיו';
  if (diffMin < 60) return `לפני ${diffMin} דקות`;
  const hrs = Math.round(diffMin / 60);
  if (hrs < 24) return hrs === 1 ? 'לפני שעה' : `לפני ${hrs} שעות`;
  const days = Math.round(hrs / 24);
  if (days === 1) return 'אתמול';
  if (days <= 7) return `לפני ${days} ימים`;
  try {
    return new Intl.DateTimeFormat('he-IL', {
      timeZone: 'Asia/Jerusalem', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit', hour12: false
    }).format(new Date(tsMs));
  } catch (e) { return ''; }
}

function formatHeStamp(tsMs) {
  if (!tsMs || !Number.isFinite(tsMs)) return '';
  try {
    return new Intl.DateTimeFormat('he-IL', {
      timeZone: 'Asia/Jerusalem', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false
    }).format(new Date(tsMs));
  } catch (e) { return ''; }
}

function parseChannelSpecs(rawInput, defaultPlatform = 'telegram') {
  const out = [];
  const seen = new Set();
  const addSpec = (platform, handle, label) => {
    const cleanH = String(handle || '').replace(/^@+/, '').trim();
    if (!cleanH) return;
    const key = `${platform}:${cleanH.toLowerCase()}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push({ platform, handle: cleanH, label: label || `@${cleanH}` });
  };

  const items = Array.isArray(rawInput)
    ? rawInput
    : String(rawInput || '').split(/[,;|/\n]+|\s+ו(?:גם\s+)?/).map(s => s.trim()).filter(Boolean);

  for (const part of items) {
    if (part && typeof part === 'object' && part.handle) {
      addSpec(part.platform || defaultPlatform, part.handle, part.label);
      continue;
    }
    const str = String(part || '').trim();
    if (!str) continue;

    // קישור ישיר
    const tgM = /(?:t\.me|telegram\.me)\/(?:s\/)?([a-zA-Z0-9_]{3,64})/i.exec(str);
    if (tgM) { addSpec('telegram', tgM[1], `@${tgM[1]}`); continue; }
    const twM = /(?:x\.com|twitter\.com)\/([a-zA-Z0-9_]{1,32})/i.exec(str);
    if (twM && !/^(?:search|explore|home|i)$/i.test(twM[1])) { addSpec('twitter', twM[1], `@${twM[1]} (X)`); continue; }
    const igM = /instagram\.com\/([a-zA-Z0-9_.]{3,32})/i.exec(str);
    if (igM && !/^(?:p|reel|reels|explore)$/i.test(igM[1])) { addSpec('instagram', igM[1], `@${igM[1]} (אינסטגרם)`); continue; }

    // זיהוי רשת מוזכרת בחלק הזה
    let plat = defaultPlatform;
    if (/טוויטר|אקס|twitter|\bx\b/i.test(str)) plat = 'twitter';
    else if (/אינסטגרם|instagram|רילס/i.test(str)) plat = 'instagram';
    else if (/טלגרם|telegram/i.test(str)) plat = 'telegram';

    const cleanedQuery = str
      .replace(/(?:ערוץ|חשבון|בטלגרם|טלגרם|מטלגרם|בטוויטר|טוויטר|מטוויטר|באקס|באינסטגרם|אינסטגרם|מאינסטגרם|פוסטים\s*של|חדשות\s*של)/gi, ' ')
      .replace(/\s+/g, ' ')
      .trim() || str;

    const mapHit = (ISRAELI_SOCIAL_MAP || []).find(row =>
      row.keys && row.keys.some(k => cleanedQuery.toLowerCase().includes(k.toLowerCase()) || str.toLowerCase().includes(k.toLowerCase()))
    );
    if (mapHit) {
      if (plat === 'instagram' && mapHit.ig) { addSpec('instagram', mapHit.ig, `${cleanedQuery} (אינסטגרם)`); continue; }
      if (plat === 'twitter' && mapHit.tw) { addSpec('twitter', mapHit.tw, `${cleanedQuery} (X)`); continue; }
      if (mapHit.tg && plat === 'telegram') { addSpec('telegram', mapHit.tg, `${cleanedQuery} (@${mapHit.tg})`); continue; }
      if (mapHit.ig && plat !== 'telegram') { addSpec('instagram', mapHit.ig, `${cleanedQuery}`); continue; }
      if (mapHit.tg) { addSpec('telegram', mapHit.tg, `${cleanedQuery} (@${mapHit.tg})`); continue; }
    }

    const asciiH = sanitizeAsciiHandle(cleanedQuery, plat === 'instagram');
    if (asciiH) {
      addSpec(plat, asciiH, `${cleanedQuery} (@${asciiH})`);
    } else {
      out.push({ platform: plat, handle: '', rawQuery: cleanedQuery, label: cleanedQuery });
    }
  }
  return out;
}

async function resolveSpecHandle(spec, webSearchFn) {
  if (spec.handle) return spec;
  const res = await resolveSocialHandles(spec.rawQuery || spec.label, {
    webSearchFn,
    needTelegram: spec.platform === 'telegram',
    needInstagram: spec.platform === 'instagram'
  }).catch(() => ({}));
  if (spec.platform === 'telegram' && res.telegramChannel) {
    spec.handle = res.telegramChannel;
  } else if (spec.platform === 'instagram' && res.instagramHandle) {
    spec.handle = res.instagramHandle;
  } else if (spec.platform === 'twitter' && typeof webSearchFn === 'function') {
    const txt = await webSearchFn(`site:x.com "${spec.rawQuery || spec.label}"`).catch(() => '');
    const m = /x\.com\/([a-zA-Z0-9_]{2,25})(?:\/status|\b)/i.exec(String(txt || ''));
    if (m && !/^(?:search|i|home|explore|hashtag)$/i.test(m[1])) spec.handle = m[1];
  }
  return spec;
}

async function fetchTelegramChannelBatch(spec, { limit = 10, cursor = null, seenIds = null } = {}) {
  const ch = sanitizeAsciiHandle(spec.handle, false);
  if (!ch) return { channel: spec, posts: [], nextCursor: null, error: 'שם ערוץ טלגרם חסר' };

  const posts = [];
  const localSeen = new Set();
  let beforeId = Number(cursor) || 0;
  let minIdSeen = beforeId || Infinity;

  for (let page = 0; page < 3; page++) {
    const u = `https://t.me/s/${encodeURIComponent(ch)}${beforeId > 0 ? `?before=${beforeId}` : ''}`;
    let html = '';
    try {
      const r = await fetch(u, { headers: { 'User-Agent': UA, Accept: 'text/html' }, signal: AbortSignal.timeout(9000) });
      if (!r.ok) break;
      html = await r.text();
    } catch (e) { break; }
    if (!html || !html.includes('tgme_widget_message')) break;

    const titleM = /<div class="tgme_channel_info_header_title"[^>]*>([\s\S]*?)<\/div>/i.exec(html);
    const chLabel = titleM ? titleM[1].replace(/<[^>]+>/g, '').trim() : (spec.label || `@${ch}`);
    if (chLabel && !spec.channelTitle) spec.channelTitle = chLabel;

    const parsed = parseTelegramHtmlPosts(html, ch);
    if (!parsed.posts.length) break;
    if (parsed.minPostId && parsed.minPostId < minIdSeen) minIdSeen = parsed.minPostId;

    for (const p of parsed.posts) {
      const pid = p.postSlug || `tg_${ch}_${p.postId}`;
      if (localSeen.has(pid) || (seenIds && seenIds.has(pid))) continue;
      localSeen.add(pid);
      const speech = cleanSpeechPostText(p.postText || p.text || p.docTitle || p.title);
      if (!speech && !p.videoUrl && !p.audioUrl && !(p.photos && p.photos.length)) continue;

      posts.push({
        id: pid,
        postId: p.postId || 0,
        platform: 'telegram',
        channel: ch,
        channelLabel: chLabel || spec.label || `@${ch}`,
        text: p.postText || p.text || '',
        cleanSpeechText: speech || (p.docTitle ? `קובץ מצורף: ${p.docTitle}` : 'פוסט מדיה ללא טקסט'),
        publishedAtMs: p.publishedAtMs || 0,
        publishedHe: formatHeStamp(p.publishedAtMs || 0),
        pageUrl: p.pageUrl,
        videos: p.videoUrl ? [p.videoUrl] : [],
        audios: (p.audioUrl && p.audioUrl !== p.videoUrl) ? [p.audioUrl] : [],
        photos: Array.isArray(p.photos) ? p.photos : [],
        docTitle: p.docTitle || '',
        hasVideoTag: !!p.hasVideoTag
      });
      if (posts.length >= limit) break;
    }

    if (posts.length >= limit) break;
    if (!parsed.minPostId || parsed.minPostId <= 1 || parsed.minPostId === beforeId) break;
    beforeId = parsed.minPostId;
  }

  return {
    channel: spec,
    channelLabel: spec.channelTitle || spec.label || `@${ch}`,
    posts: posts.slice(0, limit),
    nextCursor: Number.isFinite(minIdSeen) && minIdSeen < Infinity ? minIdSeen : null
  };
}

async function fetchTwitterChannelBatch(spec, { limit = 10, cursor = null, seenIds = null, webSearchFn = null } = {}) {
  const handle = sanitizeAsciiHandle(spec.handle, false);
  const queryTerm = handle ? `from:${handle}` : (spec.rawQuery || spec.label || '');
  if (!queryTerm) return { channel: spec, posts: [], nextCursor: null };

  const collectedUrls = [];
  const seenUrl = new Set();

  // 1. ניסיון מהיר מ-RSS של מראה פומבית אם זמינה
  if (handle && !cursor) {
    for (const base of ['https://nitter.privacyredirect.com', 'https://xcancel.com']) {
      try {
        const r = await fetch(`${base}/${encodeURIComponent(handle)}/rss`, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(3000) });
        if (!r.ok) continue;
        const xml = await r.text();
        for (const m of xml.matchAll(/<link>https?:\/\/[^<]+\/([a-zA-Z0-9_]+)\/status\/(\d+)/gi)) {
          const u = `https://x.com/${m[1]}/status/${m[2]}`;
          if (!seenUrl.has(u) && (!seenIds || !seenIds.has(u))) { seenUrl.add(u); collectedUrls.push(u); }
        }
        if (collectedUrls.length >= limit) break;
      } catch (e) {}
    }
  }

  // 2. חיפוש X דרך webSearchFn + העשרה מלאה מ-vxtwitter/fxtwitter
  if (collectedUrls.length < limit && typeof webSearchFn === 'function') {
    const offsetHint = Number(cursor) || 0;
    const sq = handle
      ? `site:x.com/${handle}/status ${offsetHint > 0 ? '-filter:retweets ' : ''}`.trim()
      : `site:x.com "${queryTerm}" status`;
    const sp = await searchSocialPlatformVideos({
      platform: 'twitter',
      query: collectedUrls.length ? collectedUrls.join(' ') : sq,
      limit: limit + 4,
      webSearchFn
    }).catch(() => ({ items: [] }));

    const outPosts = [];
    for (const it of (sp.items || [])) {
      if (seenIds && seenIds.has(it.url)) continue;
      const pubMs = it.dateStr ? (Date.parse(it.dateStr) || 0) : 0;
      const speech = cleanSpeechPostText(it.postText || it.title);
      outPosts.push({
        id: it.url,
        postId: Number((/\/status\/(\d+)/.exec(it.url) || [])[1]) || 0,
        platform: 'twitter',
        channel: handle || queryTerm,
        channelLabel: it.author ? `X ${it.author}` : (spec.label || `@${handle}`),
        text: it.postText || it.title || '',
        cleanSpeechText: speech || it.title || 'ציוץ מ-X',
        publishedAtMs: pubMs,
        publishedHe: formatHeStamp(pubMs) || it.dateStr || '',
        pageUrl: it.url,
        videos: Array.isArray(it.allVideoUrls) && it.allVideoUrls.length ? it.allVideoUrls : (it.directVideoUrl ? [it.directVideoUrl] : []),
        audios: [],
        photos: Array.isArray(it.allPhotoUrls) ? it.allPhotoUrls : [],
        docTitle: ''
      });
      if (outPosts.length >= limit) break;
    }
    return {
      channel: spec,
      channelLabel: spec.label || `@${handle}`,
      posts: outPosts,
      nextCursor: offsetHint + Math.max(1, outPosts.length)
    };
  }

  // אם אספנו URLs ישירות מהמראה, נעשיר אותם במקביל דרך vxtwitter
  const enriched = await Promise.all(collectedUrls.slice(0, limit).map(async u => {
    const meta = await extractSocialVideoMeta(u, 6000).catch(() => null);
    if (!meta) return null;
    const pubMs = meta.dateStr ? (Date.parse(meta.dateStr) || 0) : 0;
    return {
      id: meta.pageUrl || u,
      postId: Number((/\/status\/(\d+)/.exec(u) || [])[1]) || 0,
      platform: 'twitter',
      channel: handle || 'x',
      channelLabel: meta.author ? `X ${meta.author}` : (spec.label || `@${handle}`),
      text: meta.postText || '',
      cleanSpeechText: cleanSpeechPostText(meta.postText) || 'ציוץ מ-X',
      publishedAtMs: pubMs,
      publishedHe: formatHeStamp(pubMs) || meta.dateStr || '',
      pageUrl: meta.pageUrl || u,
      videos: meta.allVideoUrls || (meta.videoUrl ? [meta.videoUrl] : []),
      audios: [],
      photos: meta.allPhotoUrls || [],
      docTitle: ''
    };
  }));
  const cleanPosts = enriched.filter(Boolean);
  return { channel: spec, channelLabel: spec.label || `@${handle}`, posts: cleanPosts, nextCursor: cleanPosts.length };
}

async function fetchInstagramChannelBatch(spec, { limit = 10, cursor = null, seenIds = null, webSearchFn = null } = {}) {
  const handle = sanitizeAsciiHandle(spec.handle, true);
  const igRes = await searchInstagramVideos({
    query: spec.rawQuery || spec.label || handle,
    instagramHandle: handle,
    limit: limit + 4,
    webSearchFn
  }).catch(() => ({ items: [] }));

  const candidates = (igRes.items || []).filter(it => !seenIds || !seenIds.has(it.url)).slice(0, limit);
  const enriched = await Promise.all(candidates.map(async v => {
    const meta = await extractInstagramPostMeta(v.url, 6000).catch(() => null);
    const text = (meta && (meta.caption || meta.postText)) || v.postText || v.title || '';
    const photos = [...new Set([...((meta && meta.photos) || []), v.thumbUrl].filter(Boolean))];
    return {
      id: v.url,
      postId: 0,
      platform: 'instagram',
      channel: igRes.handle || handle || 'instagram',
      channelLabel: igRes.handle ? `אינסטגרם @${igRes.handle}` : (spec.label || 'אינסטגרם'),
      text,
      cleanSpeechText: cleanSpeechPostText(text) || v.title || 'פוסט אינסטגרם',
      publishedAtMs: 0,
      publishedHe: '',
      pageUrl: v.url,
      videos: (meta && meta.videoUrl) ? [meta.videoUrl] : [v.url],
      audios: [],
      photos,
      docTitle: ''
    };
  }));
  return {
    channel: spec,
    channelLabel: igRes.handle ? `@${igRes.handle}` : (spec.label || 'אינסטגרם'),
    posts: enriched,
    nextCursor: (Number(cursor) || 0) + enriched.length
  };
}

async function fetchSocialFeedBatch(channelSpec, { limit = 10, cursor = null, seenIds = null, webSearchFn = null } = {}) {
  const spec = await resolveSpecHandle({ ...channelSpec }, webSearchFn);
  if (spec.platform === 'twitter') {
    return await fetchTwitterChannelBatch(spec, { limit, cursor, seenIds, webSearchFn });
  }
  if (spec.platform === 'instagram') {
    return await fetchInstagramChannelBatch(spec, { limit, cursor, seenIds, webSearchFn });
  }
  return await fetchTelegramChannelBatch(spec, { limit, cursor, seenIds });
}

function createVoiceFeedState({ name = 'ערוץ קולי', channels = [], mode = 'merged' } = {}) {
  const dir = path.join(os.tmpdir(), `vfeed_${crypto.randomBytes(4).toString('hex')}`);
  fs.mkdirSync(dir, { recursive: true });
  return {
    id: `vf_${crypto.randomBytes(3).toString('hex')}`,
    name: String(name || 'ערוץ חברתי קולי').slice(0, 80),
    channels: (Array.isArray(channels) ? channels : []).filter(Boolean),
    mode: mode === 'cycle' ? 'cycle' : 'merged',
    posts: [],
    idx: 0,
    activeChannelIdx: 0,
    seenIds: new Set(),
    cursors: new Map(),
    audioCache: new Map(),
    mediaCache: new Map(),
    prefetchInFlight: false,
    batchFetchInFlight: false,
    mediaCacheDir: dir,
    createdAt: Date.now()
  };
}

function cleanupVoiceFeedState(vf) {
  if (!vf) return;
  if (vf.audioCache && typeof vf.audioCache.clear === 'function') vf.audioCache.clear();
  if (vf.mediaCache && typeof vf.mediaCache.clear === 'function') vf.mediaCache.clear();
  if (vf.mediaCacheDir) {
    fs.rm(vf.mediaCacheDir, { recursive: true, force: true }, () => {});
  }
}

async function fetchRotationBatch(vf, { batchSize = 10, webSearchFn = null } = {}) {
  if (!vf || !Array.isArray(vf.channels) || !vf.channels.length) {
    return { added: [], total: vf ? vf.posts.length : 0 };
  }
  const channelKey = ch => `${ch.platform}:${(ch.handle || ch.label || '').toLowerCase()}`;
  const isCycle = vf.mode === 'cycle' && vf.channels.length > 1;
  const targets = isCycle
    ? [vf.channels[vf.activeChannelIdx % vf.channels.length]]
    : vf.channels;

  const perChan = isCycle ? batchSize : Math.max(3, Math.ceil(batchSize / targets.length) + 2);
  const results = await Promise.all(targets.map(async ch => {
    const ck = channelKey(ch);
    const cur = vf.cursors.get(ck) ?? null;
    const res = await fetchSocialFeedBatch(ch, {
      limit: perChan,
      cursor: cur,
      seenIds: vf.seenIds,
      webSearchFn
    }).catch(() => ({ posts: [], nextCursor: cur }));
    if (res && res.nextCursor != null) vf.cursors.set(ck, res.nextCursor);
    return res;
  }));

  let mergedNew = [];
  for (const r of results) {
    for (const p of (r.posts || [])) {
      if (!p || !p.id || vf.seenIds.has(p.id)) continue;
      vf.seenIds.add(p.id);
      mergedNew.push(p);
    }
  }
  mergedNew.sort((a, b) => (b.publishedAtMs || 0) - (a.publishedAtMs || 0) || (b.postId || 0) - (a.postId || 0));
  mergedNew = mergedNew.slice(0, Math.max(batchSize, 10));
  vf.posts.push(...mergedNew);
  if (isCycle) vf.activeChannelIdx = (vf.activeChannelIdx + 1) % vf.channels.length;
  return { added: mergedNew, total: vf.posts.length };
}

function formatPostForVoiceSpeech(post, index, total, { compactHint = false } = {}) {
  if (!post) return 'אין עוד פוסטים בערוץ כרגע.';
  const timePart = formatTimeAgoHe(post.publishedAtMs) || (post.publishedHe ? `מתאריך ${post.publishedHe}` : '');
  const mediaBits = [];
  if (post.videos && post.videos.length) {
    mediaBits.push(post.videos.length > 1 ? `מצורפים ${post.videos.length} סרטונים` : 'מצורף סרטון');
  } else if (post.hasVideoTag) {
    mediaBits.push('כולל וידאו');
  }
  if (post.audios && post.audios.length) mediaBits.push('מצורפת הקלטת שמע');
  if (post.photos && post.photos.length) {
    mediaBits.push(post.photos.length > 1 ? `מצורפות ${post.photos.length} תמונות` : 'מצורפת תמונה');
  }
  if (post.docTitle) mediaBits.push(`מצורף קובץ ${cleanSpeechPostText(post.docTitle)}`);

  const header = `פוסט ${index + 1} מתוך ${total}, מ${post.channelLabel}${timePart ? `, ${timePart}` : ''}`;
  const mediaDesc = mediaBits.length ? ` ${mediaBits.join(', ')}.` : '';
  const navHint = compactHint
    ? 'הקש 1 לפוסט הבא, 4 לשמיעת המדיה, 5 לשליחה למייל, 7 לטעינת קודמים, 8 לתפריט, 0 ליציאה.'
    : 'לפוסט הבא הקש 1, לפוסט הקודם הקש 2, להאזנה חוזרת הקש 3, להשמעת המדיה הקש 4, לשליחת הפוסט והמדיה למייל הקש 5, לשליחת מקבץ 10 הפוסטים למייל הקש 6, לטעינת 10 פוסטים קודמים או החלפת ערוץ הקש 7, לערוצים השמורים ועזרה הקש 8, לשאלה לנחום על הפוסט הקש 9, ליציאה הקש 0.';

  return `${header}: ${post.cleanSpeechText}.${mediaDesc} ${navHint}`.replace(/\.\./g, '.').replace(/\s+/g, ' ').trim();
}

function buildVoiceFeedBatchEmailPayload(posts, feedTitle, { stampHe = '' } = {}) {
  const list = Array.isArray(posts) ? posts.slice(0, 15) : [];
  const md = [
    `## מקבץ פוסטים מתוך ${feedTitle || 'הערוץ החברתי'}`,
    ...list.map((p, i) => [
      `### ${i + 1}. ${p.channelLabel}${p.publishedHe ? ` (${p.publishedHe})` : ''}`,
      p.text || p.cleanSpeechText,
      p.pageUrl ? `- קישור למקור: ${p.pageUrl}` : ''
    ].filter(Boolean).join('\n'))
  ].join('\n\n');

  const albumHtml = buildMediaAlbumIndexHtml({
    title: `סיכום פוסטים: ${feedTitle || 'ערוץ חברתי'}`,
    subtitle: `${list.length} פוסטים מעודכנים`,
    kind: 'videos',
    stampHe,
    items: list.map(p => ({
      title: (p.cleanSpeechText || '').slice(0, 90) || p.channelLabel,
      source: p.channelLabel,
      postDateHe: p.publishedHe,
      postText: p.text || p.cleanSpeechText,
      pageUrl: p.pageUrl
    }))
  });

  return {
    subject: `מקבץ ${list.length} פוסטים מ${feedTitle || 'ערוץ חברתי'}`,
    body: md,
    files: [{
      filename: 'feed_digest.html',
      base64: Buffer.from(albumHtml, 'utf8').toString('base64'),
      mimeType: 'text/html'
    }]
  };
}

module.exports = {
  cleanSpeechPostText,
  formatTimeAgoHe,
  parseChannelSpecs,
  fetchSocialFeedBatch,
  createVoiceFeedState,
  cleanupVoiceFeedState,
  fetchRotationBatch,
  formatPostForVoiceSpeech,
  buildVoiceFeedBatchEmailPayload
};
