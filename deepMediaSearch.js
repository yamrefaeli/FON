// ============================================================================
// מנוע חיפוש ושאיבה עמוק: טלגרם ציבורי (וידאו/תמונות/קבצים/סריקת עומק),
// אינסטגרם (וידאו/Reels + שמות משתמש באנגלית), ספרים ו-PDF + פיצול PDF אוטומטי
// ============================================================================
const { PDFDocument } = require('pdf-lib');

const BROWSER_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36';
const WIKI_UA = 'KavAI-Nahum/6.0 (+https://fon-lhp3.onrender.com; contact@fon-lhp3.onrender.com)';

// מאגר מהיר ומדויק של חשבונות ישראליים פופולריים (טלגרם + אינסטגרם באנגלית)
// הערה: שמות משתמש באינסטגרם ובטלגרם הם תמיד באנגלית (אותיות לטיניות, ספרות, נקודה/קו תחתון) בלבד!
const ISRAELI_SOCIAL_MAP = [
  { match: /ינון\s*מגל|yinon\s*magal/i, en: 'Yinon Magal', tg: 'yinonews', ig: 'yinonmagal' },
  { match: /עמית\s*סגל|amit\s*segal/i, en: 'Amit Segal', tg: 'amitsegal', ig: 'amitsegalnews' },
  { match: /אבו\s*עלי|abu\s*ali/i, en: 'Abu Ali Express', tg: 'abualiexpress', ig: 'abualiexpress' },
  { match: /ערוץ\s*14|עכשיו\s*14|now\s*14/i, en: 'Channel 14 Israel', tg: 'now14_israel', ig: 'now14.co.il' },
  { match: /חדשות\s*12|n12|ערוץ\s*12/i, en: 'N12 News', tg: 'N12Updates', ig: 'n12news' },
  { match: /כאן\s*חדשות|כאן\s*11|kan\s*news/i, en: 'Kan News', tg: 'kann_news', ig: 'kan_news' },
  { match: /ynet|ויינט|ווינט/i, en: 'Ynet News', tg: 'ynetalerts', ig: 'ynetgram' },
  { match: /בחדרי\s*חרדים|bhol/i, en: 'Bhol', tg: 'bhol_news', ig: 'bhol_news' },
  { match: /קול\s*חי|אמס|93fm/i, en: 'Kol Hai', tg: 'kolhai_news', ig: 'kolhai93fm' },
  { match: /ג'?י\.?\s*די\.?\s*אן|jdn/i, en: 'JDN News', tg: 'jdn_news', ig: 'jdn_news' },
  { match: /כיכר\s*השבת|kikar/i, en: 'Kikar HaShabbat', tg: 'kikarhashabat', ig: 'kikarhashabat' },
  { match: /דובר\s*צה["״׳']?ל|צה["״׳']?ל|idf/i, en: 'IDF', tg: 'idfofficial', ig: 'idf' },
  { match: /בנימין\s*נתניהו|ביבי\s*נתניהו|netanyahu/i, en: 'Benjamin Netanyahu', tg: 'bnetanyahu', ig: 'b.netanyahu' },
  { match: /נועה\s*קירל|noa\s*kirel/i, en: 'Noa Kirel', tg: '', ig: 'noakirel' },
  { match: /עומר\s*אדם|omer\s*adam/i, en: 'Omer Adam', tg: '', ig: 'omeradam' },
  { match: /ישי\s*ריבו|ishay\s*ribo/i, en: 'Ishay Ribo', tg: '', ig: 'ishayribo_official' },
  { match: /אייל\s*גולן|eyal\s*golan/i, en: 'Eyal Golan', tg: '', ig: 'eyalgolan1' },
  { match: /עדן\s*חסון|eden\s*hason/i, en: 'Eden Hason', tg: '', ig: 'edenhason' },
  { match: /חנן\s*בן\s*ארי|hanan\s*ben\s*ari/i, en: 'Hanan Ben Ari', tg: '', ig: 'hananbenariofficial' },
  { match: /אברהם\s*פריד|avraham\s*fried/i, en: 'Avraham Fried', tg: '', ig: 'avrahamfried_official' },
  { match: /מרדכי\s*שפירא|mordechai\s*shapiro/i, en: 'Mordechai Shapiro', tg: '', ig: 'mordechaishapiro' },
  { match: /אודיה|odeya/i, en: 'Odeya', tg: '', ig: 'odeyaazoulay' },
  { match: /אנה\s*זק|anna\s*zak/i, en: 'Anna Zak', tg: '', ig: 'annazak12' },
  { match: /יהודה\s*שלזינגר/i, en: 'Yehuda Shlezinger', tg: 'yehudashlezinger', ig: 'yehudashlezinger' },
  { match: /אלמוג\s*בוקר/i, en: 'Almog Boker', tg: 'almogboker', ig: 'almogboker' },
  { match: /דניאל\s*עמרם/i, en: 'Daniel Amram', tg: 'danielamram3', ig: 'danielamram' },
  { match: /ידיעות\s*אחרונות/i, en: 'Yedioth Ahronoth', tg: 'yediotnews25', ig: 'yedioth' },
  { match: /ערוץ\s*7|inn/i, en: 'Arutz 7', tg: 'arutz7news', ig: 'arutz7' }
];

const SOCIAL_CACHE = new Map();

function decodeEntities(str) {
  return String(str || '')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;|&#039;/g, "'")
    .replace(/&#33;/g, '!')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCharCode(parseInt(h, 16)));
}

async function fetchTextQuick(url, timeoutMs = 9500, headers = {}) {
  const r = await fetch(url, {
    redirect: 'follow',
    headers: {
      'User-Agent': BROWSER_UA,
      'Accept-Language': 'he-IL,he;q=0.9,en-US;q=0.8,en;q=0.7',
      ...headers
    },
    signal: AbortSignal.timeout(timeoutMs)
  });
  if (!r.ok) return '';
  return await r.text();
}

function sanitizeAsciiHandle(raw, allowDots = true) {
  let s = String(raw || '').trim()
    .replace(/^https?:\/\/(?:www\.)?(?:instagram\.com|t\.me|telegram\.me|telegram\.dog)\/(?:s\/)?/i, '')
    .replace(/^@+/, '')
    .split(/[/?#\s]/)[0]
    .trim();
  const re = allowDots ? /^[a-zA-Z0-9._]{2,32}$/ : /^[a-zA-Z0-9_]{3,40}$/;
  return re.test(s) ? s : '';
}

// זיהוי חכם של שם באנגלית + @handle באינסטגרם + @channel בטלגרם דרך מפה ישראלית + Wikidata (P2003/P3789) + חיפוש רשת אופציונלי
async function resolveSocialHandles(rawQuery, { webSearchFn = null, needTelegram = false, needInstagram = false } = {}) {
  const clean = String(rawQuery || '').trim();
  if (!clean) return { enName: '', instagramHandle: '', telegramChannel: '', wikiTitleHe: '', wikiTitleEn: '' };

  // אם כבר הוזן handle ישיר באנגלית (למשל @yinonews או t.me/yinonews)
  const directTg = /(?:t\.me|telegram\.me)\/(?:s\/)?([a-zA-Z0-9_]{3,40})/i.exec(clean);
  const directIg = /instagram\.com\/([a-zA-Z0-9_.]{2,32})/i.exec(clean);
  if (directTg || directIg) {
    return {
      enName: clean,
      instagramHandle: directIg && !['p', 'reel', 'reels', 'tv', 'explore'].includes(directIg[1].toLowerCase()) ? directIg[1] : '',
      telegramChannel: directTg ? directTg[1] : '',
      wikiTitleHe: '',
      wikiTitleEn: ''
    };
  }

  const cacheKey = clean.toLowerCase();
  const hit = SOCIAL_CACHE.get(cacheKey);
  if (hit && Date.now() - hit.at < 30 * 60 * 1000) {
    if ((!needTelegram || hit.val.telegramChannel) && (!needInstagram || hit.val.instagramHandle)) {
      return { ...hit.val };
    }
  }

  const out = { enName: '', instagramHandle: '', telegramChannel: '', wikiTitleHe: '', wikiTitleEn: '' };

  // 1. מילון ישראלי מובנה מיידי
  for (const row of ISRAELI_SOCIAL_MAP) {
    if (row.match.test(clean)) {
      out.enName = row.en;
      if (row.ig) out.instagramHandle = row.ig;
      if (row.tg) out.telegramChannel = row.tg;
      break;
    }
  }

  // 2. Wikidata API (P2003 = Instagram, P3789 = Telegram)
  if (!out.enName || (needInstagram && !out.instagramHandle) || (needTelegram && !out.telegramChannel)) {
    try {
      const lang = /[א-ת]/.test(clean) ? 'he' : 'en';
      const su = `https://www.wikidata.org/w/api.php?action=wbsearchentities&search=${encodeURIComponent(clean)}&language=${lang}&format=json&limit=3`;
      const sr = await fetch(su, { headers: { 'User-Agent': WIKI_UA, Accept: 'application/json' }, signal: AbortSignal.timeout(5500) });
      if (sr.ok) {
        const sj = await sr.json().catch(() => ({}));
        const qid = sj.search && sj.search[0] && sj.search[0].id;
        if (qid) {
          const eu = `https://www.wikidata.org/w/api.php?action=wbgetentities&ids=${qid}&props=labels|claims|sitelinks&format=json`;
          const er = await fetch(eu, { headers: { 'User-Agent': WIKI_UA, Accept: 'application/json' }, signal: AbortSignal.timeout(5500) });
          if (er.ok) {
            const ej = await er.json().catch(() => ({}));
            const ent = ej.entities && ej.entities[qid];
            if (ent) {
              if (!out.enName && ent.labels && ent.labels.en && ent.labels.en.value) out.enName = ent.labels.en.value;
              const p2003 = ent.claims && ent.claims.P2003 && ent.claims.P2003[0] && ent.claims.P2003[0].mainsnak && ent.claims.P2003[0].mainsnak.datavalue && ent.claims.P2003[0].mainsnak.datavalue.value;
              const p3789 = ent.claims && ent.claims.P3789 && ent.claims.P3789[0] && ent.claims.P3789[0].mainsnak && ent.claims.P3789[0].mainsnak.datavalue && ent.claims.P3789[0].mainsnak.datavalue.value;
              if (!out.instagramHandle && p2003) out.instagramHandle = sanitizeAsciiHandle(p2003, true);
              if (!out.telegramChannel && p3789) out.telegramChannel = sanitizeAsciiHandle(p3789, false);
              out.wikiTitleHe = (ent.sitelinks && ent.sitelinks.hewiki && ent.sitelinks.hewiki.title) || '';
              out.wikiTitleEn = (ent.sitelinks && ent.sitelinks.enwiki && ent.sitelinks.enwiki.title) || '';
            }
          }
        }
      }
    } catch (e) {}
  }

  // 3. גיבוי חיפוש רשת חי (Groq browser_search / Gemini) אם עדיין חסר handle!
  if (typeof webSearchFn === 'function') {
    if (needTelegram && !out.telegramChannel) {
      try {
        const resTxt = await webSearchFn(`site:t.me "${clean}" telegram channel username`);
        const matches = [...String(resTxt || '').matchAll(/t\.me\/(?:s\/)?([a-zA-Z0-9_]{4,35})/gi)]
          .map(m => m[1])
          .filter(h => !/^(?:joinchat|addstickers|share|iv|proxy|socks|s|c)$/i.test(h));
        if (matches.length) out.telegramChannel = matches[0];
      } catch (e) {}
    }
    if (needInstagram && !out.instagramHandle) {
      try {
        const resTxt = await webSearchFn(`site:instagram.com "${clean}" official instagram username`);
        const matches = [...String(resTxt || '').matchAll(/instagram\.com\/([a-zA-Z0-9_.]{3,30})/gi)]
          .map(m => m[1])
          .filter(h => !/^(?:p|reel|reels|tv|explore|stories|accounts|about|legal|developer|direct)$/i.test(h));
        if (matches.length) out.instagramHandle = matches[0];
      } catch (e) {}
    }
  }

  SOCIAL_CACHE.set(cacheKey, { at: Date.now(), val: { ...out } });
  return out;
}

// פענוח פוסטים מדף HTML של t.me/s/<channel>
function parseTelegramHtmlPosts(html, channel) {
  const chunks = String(html || '').split(/<div class="tgme_widget_message_wrap/i).slice(1);
  const posts = [];
  let minPostId = Infinity;

  for (const blk of chunks) {
    const postM = /data-post="([^"]+)"/i.exec(blk);
    const postSlug = postM ? postM[1] : '';
    const postNum = postSlug ? Number((postSlug.split('/')[1] || '').replace(/\D/g, '')) : 0;
    if (postNum > 0 && postNum < minPostId) minPostId = postNum;

    const vidMatches = [
      ...[...blk.matchAll(/<video[^>]+src=["'](https?:\/\/[^"']+)["']/gi)].map(m => decodeEntities(m[1])),
      ...[...blk.matchAll(/<source[^>]+src=["'](https?:\/\/[^"']+)["']/gi)].map(m => decodeEntities(m[1]))
    ].filter(Boolean);
    const hasVideoTag = vidMatches.length > 0 || /tgme_widget_message_video_player|message_video_duration/i.test(blk);
    const audM = /<audio[^>]+src=["'](https?:\/\/[^"']+)["']/i.exec(blk) || /data-audio-src=["'](https?:\/\/[^"']+)["']/i.exec(blk);
    const docTitleM = /<div class="tgme_widget_message_document_title[^"]*"[^>]*>([\s\S]*?)<\/div>/i.exec(blk);
    const docExtraM = /<div class="tgme_widget_message_document_extra[^"]*"[^>]*>([\s\S]*?)<\/div>/i.exec(blk);
    const textM = /<div class="tgme_widget_message_text[^"]*"[^>]*>([\s\S]*?)<\/div>/i.exec(blk);
    const photoMatches = [...blk.matchAll(/tgme_widget_message_photo_wrap[\s\S]{0,450}?background-image:url\(['"]?(https?:\/\/[^'")\s]+)['"]?\)/gi)]
      .map(m => decodeEntities(m[1]));
    const durM = /<time class="message_video_duration"[^>]*>([^<]+)<\/time>/i.exec(blk);
    const timeM = /<time[^>]+datetime="([^"]+)"/i.exec(blk);

    const videoUrl = vidMatches[0] || '';
    const audioUrl = audM ? decodeEntities(audM[1]) : '';
    const docTitle = docTitleM ? decodeEntities(docTitleM[1].replace(/<[^>]+>/g, '').trim()) : '';
    const docExtra = docExtraM ? decodeEntities(docExtraM[1].replace(/<[^>]+>/g, '').trim()) : '';
    const msgFullText = textM
      ? decodeEntities(textM[1].replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, ' ').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim())
      : '';
    const msgText = msgFullText.replace(/\s+/g, ' ').trim();
    const pubIso = timeM ? String(timeM[1] || '').trim() : '';
    const pubMs = pubIso ? (Date.parse(pubIso) || 0) : 0;
    const pageUrl = postSlug ? `https://t.me/${postSlug}` : `https://t.me/s/${channel}`;
    const extLinks = [...blk.matchAll(/href="(https?:\/\/[^"]+)"/gi)]
      .map(m => decodeEntities(m[1]))
      .filter(u => !/t\.me\/|telegram\.org/i.test(u));

    if (!videoUrl && !audioUrl && !docTitle && !msgText && !photoMatches.length && !hasVideoTag) continue;

    posts.push({
      postId: postNum || 0,
      postSlug,
      channel,
      type: hasVideoTag ? 'video' : (audioUrl ? 'audio' : (docTitle ? 'document' : (photoMatches.length ? 'photo' : 'text'))),
      title: (docTitle || msgText || `פוסט ${postNum || ''} מערוץ @${channel}`).slice(0, 120),
      text: msgFullText.slice(0, 2500),
      postText: msgFullText.slice(0, 2500),
      videoUrl,
      audioUrl: audioUrl || videoUrl,
      mediaUrl: videoUrl || audioUrl || '',
      photos: [...new Set(photoMatches)],
      docTitle,
      docExtra,
      durationText: durM ? durM[1].trim() : '',
      externalLinks: [...new Set(extLinks)],
      pageUrl,
      publishedAtMs: pubMs,
      publishedIso: pubIso,
      hasDirectVideo: !!videoUrl,
      hasVideoTag
    });
  }

  return { posts: posts.reverse(), minPostId: Number.isFinite(minPostId) ? minPostId : 0 };
}

// סריקת עומק מרובת-עמודים של ערוץ טלגרם ציבורי (עד 4 עמודים = ~80 פוסטים אחרונים!)
async function deepScrapeTelegramChannel(channelOrName, {
  keyword = '',
  mediaType = 'all', // 'video' | 'audio' | 'photo' | 'document' | 'all'
  limit = 8,
  maxPages = 4,
  webSearchFn = null
} = {}) {
  let ch = sanitizeAsciiHandle(channelOrName, false);
  let resolvedInfo = null;
  if (!ch && channelOrName) {
    resolvedInfo = await resolveSocialHandles(channelOrName, { webSearchFn, needTelegram: true });
    ch = resolvedInfo.telegramChannel || '';
  }
  if (!ch) return { channel: '', items: [], resolved: resolvedInfo };

  const collected = [];
  const seenSlugs = new Set();
  const want = String(mediaType || 'all').toLowerCase();
  const matchesFilter = (p) => {
    if (want === 'video') return p.hasDirectVideo || p.hasVideoTag;
    if (want === 'audio') return p.type === 'audio' || p.hasDirectVideo;
    if (want === 'photo') return p.photos && p.photos.length > 0;
    if (want === 'document') return !!p.docTitle || p.externalLinks.some(u => /\.(pdf|epub|docx?|zip)(\?|$)/i.test(u));
    return true;
  };

  let beforeId = 0;
  for (let page = 0; page < maxPages; page++) {
    const qs = [];
    if (keyword) qs.push(`q=${encodeURIComponent(keyword)}`);
    if (beforeId > 0) qs.push(`before=${beforeId}`);
    const url = `https://t.me/s/${encodeURIComponent(ch)}${qs.length ? '?' + qs.join('&') : ''}`;
    let html = '';
    try {
      html = await fetchTextQuick(url, 9500);
    } catch (e) {
      break;
    }
    if (!html || !html.includes('tgme_widget_message')) break;
    const { posts, minPostId } = parseTelegramHtmlPosts(html, ch);
    if (!posts.length) break;

    for (const p of posts) {
      const key = p.postSlug || `${p.postId}_${p.title.slice(0, 30)}`;
      if (seenSlugs.has(key)) continue;
      seenSlugs.add(key);
      if (matchesFilter(p)) {
        collected.push(p);
        if (collected.length >= limit) break;
      }
    }
    if (collected.length >= limit) break;
    if (!minPostId || minPostId === beforeId) break;
    beforeId = minPostId;
  }

  return { channel: ch, items: collected.slice(0, limit), resolved: resolvedInfo };
}

// ערוצי מפתח ישראליים גדולים בטלגרם לחיפוש כללי מקביל (?q=) כשאין שם ערוץ מדויק
const TELEGRAM_GLOBAL_SEARCH_CHANNELS = [
  'yinonews',
  'amitsegal',
  'abualiexpress',
  'now14_israel',
  'N12Updates',
  'kann_news',
  'ynetalerts',
  'bhol_news'
];

// שאיבת פוסט בודד מכל ערוץ טלגרם ציבורי בעולם (וידאו ישיר + טקסט פוסט מלא + תאריך)
async function fetchSingleTelegramPost(postUrl, timeoutMs = 8500) {
  const m = /(?:t\.me|telegram\.me|telegram\.dog)\/(?:s\/)?([a-zA-Z0-9_]{3,64})\/(\d+)/i.exec(String(postUrl || ''));
  if (!m) return null;
  const channel = m[1];
  const postId = Number(m[2]) || 0;
  const candidates = [
    `https://t.me/${channel}/${postId}?embed=1&single=1`,
    `https://t.me/s/${channel}/${postId}`
  ];
  for (const target of candidates) {
    try {
      const html = await fetchTextQuick(target, timeoutMs);
      if (!html || !html.includes('tgme_widget_message')) continue;
      const { posts } = parseTelegramHtmlPosts(html, channel);
      const exact = posts.find(p => p.postId === postId) || posts[0];
      if (exact) return exact;
    } catch (e) {}
  }
  return null;
}

function cleanGeneralMediaQuery(raw) {
  let s = String(raw || '')
    .replace(/(?<![א-תa-zA-Z])(?:תוריד|תמשוך|משוך|תמצא|תחפש|חפש|שלח|לי|סרטונים|סרטון|וידאו|קליפים|קליפ|רילס|ריל|אחרונים|האחרונים|ספציפיים|מטלגרם|בטלגרם|טלגרם|מאינסטגרם|באינסטגרם|אינסטגרם|עם\s+הפוסט(?:ים)?|למייל|\d+)(?![א-תa-zA-Z])/gi, ' ')
    .replace(/[?"'״׳,!.:;]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  // הסרת מילות יחס פותחות/סוגרות (כמו "על ירושלים" -> "ירושלים", "של נאום נתניהו" -> "נאום נתניהו")
  for (let i = 0; i < 3; i++) {
    s = s.replace(/^(?:על|של|את|עם|לגבי|בנושא|אודות|ל|מ|ב|ה)\s+/i, '').replace(/\s+(?:על|של|את|עם|לגבי|בנושא|אודות)$/i, '').trim();
  }
  return s;
}

// חיפוש כללי וחופשי בטלגרם לפי שם/נושא/אירוע (גם בלי שם ערוץ מדויק!) — מחזיר סרטונים + הפוסטים המלאים
async function searchTelegramGlobalVideos({
  query = '',
  mediaType = 'video',
  limit = 6,
  webSearchFn = null
} = {}) {
  const raw = String(query || '').trim();
  const cleanKw = cleanGeneralMediaQuery(raw) || raw;
  if (!cleanKw) return { query: '', items: [], channelsSearched: [] };

  const want = String(mediaType || 'video').toLowerCase();
  const matchesWant = (p) => {
    if (!p) return false;
    if (want === 'video') return !!(p.hasDirectVideo || p.hasVideoTag);
    if (want === 'audio') return !!(p.type === 'audio' || p.hasDirectVideo);
    if (want === 'photo') return !!(p.photos && p.photos.length);
    return true;
  };

  const collected = [];
  const seen = new Set();
  const channelsUsed = new Set();
  const addPost = (p) => {
    if (!p || !matchesWant(p)) return;
    const key = p.postSlug || `${p.channel}_${p.postId}_${(p.title || '').slice(0, 24)}`;
    if (seen.has(key)) return;
    seen.add(key);
    if (p.channel) channelsUsed.add(p.channel);
    collected.push(p);
  };

  // פונקציית עזר: סריקה מקבילה של ערוצי המפתח בטלגרם עם ?q=<keyword>
  const searchChannelsParallel = async (kw, chList) => {
    const res = await Promise.allSettled(chList.map(async ch => {
      const url = `https://t.me/s/${encodeURIComponent(ch)}?q=${encodeURIComponent(kw)}`;
      const html = await fetchTextQuick(url, 8000);
      if (!html || !html.includes('tgme_widget_message')) return [];
      const { posts } = parseTelegramHtmlPosts(html, ch);
      return posts.filter(matchesWant).slice(0, 4);
    }));
    for (const r of res) {
      if (r.status === 'fulfilled' && Array.isArray(r.value)) {
        for (const p of r.value) addPost(p);
      }
    }
  };

  // אם המשתמש הזין רק שם של ערוץ מוכר (למשל "ינון מגל" בלבד) -> נסרוק את הערוץ עצמו ישירות + גם נבדוק אם יש עוד מילות נושא
  const matchedMapRow = ISRAELI_SOCIAL_MAP.find(row => row.tg && row.match.test(cleanKw));
  const extraAfterChannel = matchedMapRow ? cleanGeneralMediaQuery(cleanKw.replace(matchedMapRow.match, ' ')) : '';

  if (matchedMapRow && !extraAfterChannel) {
    const directRes = await deepScrapeTelegramChannel(matchedMapRow.tg, {
      mediaType: want,
      limit,
      maxPages: 4,
      webSearchFn
    }).catch(() => ({ items: [] }));
    for (const p of (directRes.items || [])) addPost(p);
    if (collected.length >= limit) {
      return { query: cleanKw, channel: matchedMapRow.tg, items: collected.slice(0, limit), channelsSearched: [...channelsUsed] };
    }
  }

  // שכבה 1: סריקה מקבילה על 8 ערוצי החדשות והסרטונים המובילים בטלגרם (חיפוש מובנה ?q= של טלגרם!)
  const kwToUse = extraAfterChannel || cleanKw;
  const primaryChannels = matchedMapRow && matchedMapRow.tg
    ? [matchedMapRow.tg, ...TELEGRAM_GLOBAL_SEARCH_CHANNELS.filter(c => c !== matchedMapRow.tg)]
    : TELEGRAM_GLOBAL_SEARCH_CHANNELS;
  await searchChannelsParallel(kwToUse, primaryChannels);

  // שכבה 2: חיפוש פתוח בכל טלגרם הציבורי דרך webSearchFn (מוצא ערוצים ופוסטים ספציפיים מכל העולם!)
  if (typeof webSearchFn === 'function' && collected.length < limit) {
    const webQueries = [
      `"t.me/" "${kwToUse}"`,
      `site:t.me "${kwToUse}"`
    ];
    const directPostUrls = new Set();
    const extraChannels = new Set();
    for (const wq of webQueries) {
      try {
        const txt = await webSearchFn(wq);
        for (const m of String(txt || '').matchAll(/https?:\/\/(?:t\.me|telegram\.me)\/(?:s\/)?([a-zA-Z0-9_]{4,40})\/(\d+)/gi)) {
          directPostUrls.add(`https://t.me/${m[1]}/${m[2]}`);
          extraChannels.add(m[1]);
        }
        for (const m of String(txt || '').matchAll(/https?:\/\/(?:t\.me|telegram\.me)\/(?:s\/)?([a-zA-Z0-9_]{4,40})(?:[/?#\s]|$)/gi)) {
          if (!/^(?:joinchat|addstickers|share|iv|proxy|socks|s|c)$/i.test(m[1])) extraChannels.add(m[1]);
        }
      } catch (e) {}
      if (directPostUrls.size >= limit) break;
    }

    if (directPostUrls.size) {
      const fetched = await Promise.allSettled([...directPostUrls].slice(0, 8).map(u => fetchSingleTelegramPost(u, 8000)));
      for (const r of fetched) {
        if (r.status === 'fulfilled' && r.value) addPost(r.value);
      }
    }
    const newChans = [...extraChannels].filter(c => !primaryChannels.includes(c)).slice(0, 4);
    if (newChans.length && collected.length < limit) {
      await searchChannelsParallel(kwToUse, newChans);
    }
  }

  // שכבה 3: Query Relaxation — אם השאילתה מורכבת מכמה מילים וחזרו מעט מדי תוצאות, מפשטים למילות המפתח המהותיות!
  const words = kwToUse.split(/\s+/).filter(w => w.length >= 2 && !/^(?:של|על|את|עם|אל|מן|לגבי|בנושא|אודות|הכי|חדש|אחרון|היום|אתמול)$/i.test(w));
  if (collected.length < Math.min(limit, 3) && words.length >= 2) {
    const shortKw = words.length >= 3 ? words.slice(0, 2).join(' ') : words[words.length - 1];
    if (shortKw && shortKw !== kwToUse) await searchChannelsParallel(shortKw, primaryChannels.slice(0, 6));
    if (collected.length < Math.min(limit, 2) && words.length >= 2) {
      const longestWord = [...words].sort((a, b) => b.length - a.length)[0];
      if (longestWord && longestWord !== shortKw && longestWord !== kwToUse) {
        await searchChannelsParallel(longestWord, primaryChannels.slice(0, 6));
      }
    }
  }

  // מיון חכם: סרטוני MP4 ישירים קודם, ובתוכם לפי תאריך פרסום (החדשים ביותר קודם!)
  collected.sort((a, b) => {
    if (Boolean(b.hasDirectVideo) !== Boolean(a.hasDirectVideo)) return b.hasDirectVideo ? 1 : -1;
    return (b.publishedAtMs || 0) - (a.publishedAtMs || 0);
  });

  return {
    query: kwToUse,
    channel: channelsUsed.size === 1 ? [...channelsUsed][0] : '',
    items: collected.slice(0, limit),
    channelsSearched: [...channelsUsed]
  };
}

// חילוץ מטא-דאטה וכיתוב פוסט מלא מעמוד אינסטגרם ציבורי (embed/captioned או og:description)
async function extractInstagramPostMeta(url, timeoutMs = 8000) {
  const m = /instagram\.com\/(?:[a-zA-Z0-9_.]+\/)?(reel|reels|p|tv)\/([a-zA-Z0-9_-]{6,22})/i.exec(String(url || ''));
  if (!m) return null;
  const kind = m[1].toLowerCase() === 'reels' ? 'reel' : m[1].toLowerCase();
  const code = m[2];
  const targets = [
    `https://www.instagram.com/${kind}/${code}/embed/captioned/`,
    `https://www.instagram.com/${kind}/${code}/`
  ];
  for (const target of targets) {
    try {
      const html = await fetchTextQuick(target, timeoutMs);
      if (!html || html.length < 300) continue;
      let caption = '';
      const capM = /class="Caption"[^>]*>([\s\S]*?)<(?:div class="CaptionComments"|\/div>)/i.exec(html);
      if (capM) {
        caption = decodeEntities(
          capM[1]
            .replace(/<a[^>]*class="CaptionUsername"[^>]*>[\s\S]*?<\/a>/gi, '')
            .replace(/<br\s*\/?>/gi, '\n')
            .replace(/<[^>]+>/g, ' ')
            .replace(/[ \t]+/g, ' ')
            .replace(/\n{3,}/g, '\n\n')
            .trim()
        );
      }
      if (!caption) {
        const ogM = /<meta[^>]+property=["']og:description["'][^>]+content=["']([^"']+)["']/i.exec(html)
          || /<meta[^>]+name=["']description["'][^>]+content=["']([^"']+)["']/i.exec(html);
        if (ogM) {
          caption = decodeEntities(ogM[1]).replace(/^\s*[\d.,KMB]+\s+likes?,\s*[\d.,KMB]+\s+comments?\s*-\s*[^:]+:\s*["“]?/i, '').replace(/["”]?\s*$/, '').trim();
        }
      }
      const userM = /class="UsernameText"[^>]*>([^<]+)</i.exec(html) || /"username"\s*:\s*"([a-zA-Z0-9_.]{2,32})"/i.exec(html);
      const vidM = /"video_url"\s*:\s*"([^"]+)"/.exec(html) || /\\"video_url\\"\s*:\s*\\"([^\\]+)\\"/.exec(html);
      const videoUrl = vidM ? vidM[1].replace(/\\u0026/g, '&').replace(/\\\\\//g, '/').replace(/\\\//g, '/') : '';
      if (caption || videoUrl || userM) {
        return {
          code,
          author: userM ? `@${userM[1].replace(/^@+/, '')}` : '',
          postText: caption.slice(0, 2500),
          videoUrl: /^https?:\/\//i.test(videoUrl) ? videoUrl : ''
        };
      }
    } catch (e) {}
  }
  return null;
}

// חיפוש וידאו/Reels באינסטגרם — גם לפי חשבון (@handle) וגם חיפוש כללי חופשי לפי שם/נושא!
async function searchInstagramVideos({ query = '', instagramHandle = '', limit = 6, webSearchFn = null } = {}) {
  const rawQ = String(query || '').trim();
  const cleanTopic = cleanGeneralMediaQuery(rawQ) || rawQ;
  const reels = [];
  const postsFallback = [];
  const seen = new Set();

  let handle = sanitizeAsciiHandle(instagramHandle, true);
  let enName = '';
  const directPostM = /https?:\/\/(?:www\.)?instagram\.com\/(?:([a-zA-Z0-9_.]+)\/)?(reel|reels|p|tv)\/([a-zA-Z0-9_-]{6,22})\/?/i.exec(rawQ);
  if (directPostM) {
    const kind = directPostM[2].toLowerCase() === 'reels' ? 'reel' : directPostM[2].toLowerCase();
    const code = directPostM[3];
    const hFromUrl = directPostM[1] && !['reel', 'reels', 'p', 'tv'].includes(directPostM[1].toLowerCase()) ? directPostM[1] : handle;
    return {
      handle: hFromUrl || '',
      enName: hFromUrl || '',
      items: [{
        code,
        kind,
        url: `https://www.instagram.com/${kind}/${code}/`,
        handle: hFromUrl || '',
        title: hFromUrl ? `סרטון אינסטגרם של @${hFromUrl}` : `סרטון אינסטגרם (${code})`,
        postText: ''
      }]
    };
  }

  // מנסים לזהות חשבון מוכר רק אם החיפוש מזכיר ישות/אדם מוכר (לא נכשלים אם זה חיפוש כללי לפי נושא!)
  const isLikelyGeneralTopic = cleanTopic.split(/\s+/).length >= 3 && !instagramHandle;
  if (!handle && cleanTopic) {
    const info = await resolveSocialHandles(cleanTopic, { webSearchFn: isLikelyGeneralTopic ? null : webSearchFn, needInstagram: !isLikelyGeneralTopic }).catch(() => null);
    if (info) {
      if (!isLikelyGeneralTopic && info.instagramHandle) handle = info.instagramHandle;
      if (info.enName) enName = info.enName;
    }
  }

  const pushCandidate = (kindRaw, code, titleHint = '', postTextHint = '') => {
    if (!code || seen.has(code)) return;
    seen.add(code);
    const kind = kindRaw === 'reels' ? 'reel' : (kindRaw || 'reel');
    const canonical = `https://www.instagram.com/${kind}/${code}/`;
    const cleanTitle = String(titleHint || '').replace(/\s+/g, ' ').trim();
    const entry = {
      code,
      kind,
      url: canonical,
      handle: handle || '',
      title: cleanTitle ? cleanTitle.slice(0, 110) : (handle ? `סרטון אינסטגרם של @${handle} (${code})` : `סרטון אינסטגרם (${enName || cleanTopic} - ${code})`),
      postText: String(postTextHint || cleanTitle || '').trim().slice(0, 1500)
    };
    if (kind === 'reel' || kind === 'tv') reels.push(entry);
    else postsFallback.push(entry);
  };

  const addFromText = (txt) => {
    const norm = String(txt || '').replace(/\\\//g, '/').replace(/&amp;/g, '&');
    for (const m of norm.matchAll(/https?:\/\/(?:www\.)?instagram\.com\/(?:(?:[a-zA-Z0-9_.]+)\/)?(reel|reels|p|tv)\/([a-zA-Z0-9_-]{6,22})\/?/gi)) {
      pushCandidate(m[1].toLowerCase(), m[2]);
    }
  };

  // שכבה 1: חיפוש רשת חי (Groq browser_search) — תומך גם בחשבון וגם בחיפוש חופשי לפי שם/נושא!
  if (typeof webSearchFn === 'function') {
    const queries = [];
    if (handle) {
      queries.push(`"instagram.com/reel" "${handle}" OR "instagram.com/${handle}/reel"`);
      if (cleanTopic && cleanTopic.toLowerCase() !== handle.toLowerCase()) {
        queries.push(`"instagram.com/reel" "${cleanTopic}"`);
      }
    } else {
      queries.push(`"instagram.com/reel" "${cleanTopic}"`);
      if (enName && enName.toLowerCase() !== cleanTopic.toLowerCase()) {
        queries.push(`"instagram.com/reel" "${enName}"`);
      }
      queries.push(`site:instagram.com "${cleanTopic}" reel`);
    }
    for (const q of queries.slice(0, 3)) {
      try {
        const resTxt = await webSearchFn(q);
        addFromText(resTxt);
        if (reels.length >= limit) break;
      } catch (e) {}
    }
  }

  // שכבה 2: מנוע החיפוש הפנימי של imageSearch (DDG Images) — גם לפי handle וגם לפי נושא כללי חופשי!
  if (reels.length < limit) {
    try {
      const imgSearch = require('./imageSearch.js');
      if (imgSearch && typeof imgSearch.ddgImageSearch === 'function') {
        const ddgQueries = handle
          ? [`site:instagram.com ${handle} reel`, `site:instagram.com ${cleanTopic} reel`, `site:instagram.com ${handle}`]
          : [`site:instagram.com ${cleanTopic} reel`, ...(enName ? [`site:instagram.com ${enName} reel`] : []), `site:instagram.com ${cleanTopic}`];
        for (const dq of [...new Set(ddgQueries)].slice(0, 3)) {
          const hits = await imgSearch.ddgImageSearch(dq, { limit: Math.max(25, limit * 4), locale: 'il-he', instagramOnly: true }).catch(() => []);
          for (const h of hits) {
            const m = /instagram\.com\/(?:[a-zA-Z0-9_.]+\/)?(reel|reels|p|tv)\/([a-zA-Z0-9_-]{6,22})/i.exec(h.pageUrl || '');
            if (m) pushCandidate(m[1].toLowerCase(), m[2], h.title || '', h.title || '');
          }
          if (reels.length >= limit) break;
        }
      }
    } catch (e) {}
  }

  // מעדיפים תמיד /reel/ ו-/tv/, ואם חסר משלימים ב-/p/ (חלק מהסרטונים באינסטגרם יושבים תחת /p/)
  const combined = [...reels, ...postsFallback].slice(0, Math.max(limit * 2, limit + 4));
  return { handle, enName, items: combined };
}

// ============================================================================
// פיצול PDF חכם לקבצי PDF תקינים תחת מגבלת הגודל למייל (pdf-lib)
// ============================================================================
async function splitPdfBuffer(pdfBuf, baseFilename = 'document.pdf', { maxPartBytes = 16 * 1024 * 1024, maxPagesPerPart = 0 } = {}) {
  const cleanBase = String(baseFilename || 'document.pdf').replace(/\.pdf$/i, '').trim() || 'document';
  if (!Buffer.isBuffer(pdfBuf) || pdfBuf.length < 100) throw new Error('קובץ PDF ריק או לא תקין');

  const srcDoc = await PDFDocument.load(pdfBuf, { ignoreEncryption: true });
  const totalPages = srcDoc.getPageCount();
  if (totalPages <= 0) throw new Error('קובץ ה-PDF לא מכיל עמודים');

  const needSplit = pdfBuf.length > maxPartBytes || (maxPagesPerPart > 0 && totalPages > maxPagesPerPart);
  if (!needSplit) {
    return {
      totalPages,
      wasSplit: false,
      parts: [{
        filename: `${cleanBase}.pdf`,
        buffer: pdfBuf,
        fromPage: 1,
        toPage: totalPages,
        pages: totalPages
      }]
    };
  }

  const estParts = Math.max(2, Math.ceil(pdfBuf.length / (maxPartBytes * 0.82)));
  let chunkPages = maxPagesPerPart > 0
    ? Math.max(1, maxPagesPerPart)
    : Math.max(1, Math.floor(totalPages / estParts));

  const parts = [];
  let cursor = 0;
  let partNum = 1;

  while (cursor < totalPages) {
    let take = Math.min(chunkPages, totalPages - cursor);
    let outBytes = null;
    // מקטין אוטומטית אם חלק מסוים (למשל עם תמונות כבדות) עדיין גדול מדי למייל
    for (;;) {
      const subDoc = await PDFDocument.create();
      const indices = [];
      for (let i = cursor; i < cursor + take; i++) indices.push(i);
      const copied = await subDoc.copyPages(srcDoc, indices);
      for (const pg of copied) subDoc.addPage(pg);
      outBytes = Buffer.from(await subDoc.save());
      if (outBytes.length <= maxPartBytes || take <= 1) break;
      take = Math.max(1, Math.floor(take * 0.6));
    }
    const fromP = cursor + 1;
    const toP = cursor + take;
    parts.push({
      filename: `${cleanBase}_חלק_${partNum}_עמודים_${fromP}-${toP}.pdf`,
      buffer: outBytes,
      fromPage: fromP,
      toPage: toP,
      pages: take
    });
    cursor += take;
    partNum++;
    if (partNum > 40) break;
  }

  return { totalPages, wasSplit: parts.length > 1, parts };
}

// ============================================================================
// חיפוש עומק והורדת ספרים ומסמכים (PDF / EPUB) עם החלפת שאילתות אוטומטית!
// ============================================================================
async function searchArchiveOrgDocuments(query, limit = 6) {
  const q = String(query || '').trim();
  if (!q) return [];
  try {
    const apiUrl = `https://archive.org/advancedsearch.php?q=${encodeURIComponent(`(${q}) AND mediatype:texts`)}&fl[]=identifier,title,creator,downloads,format&sort[]=downloads+desc&rows=${Math.min(12, limit + 4)}&output=json`;
    const r = await fetch(apiUrl, { headers: { 'User-Agent': WIKI_UA }, signal: AbortSignal.timeout(7500) });
    if (!r.ok) return [];
    const j = await r.json().catch(() => ({}));
    const docs = (j.response && j.response.docs) || [];
    const found = [];

    const checked = await Promise.allSettled(docs.slice(0, 6).map(async d => {
      if (!d || !d.identifier) return null;
      const mr = await fetch(`https://archive.org/metadata/${encodeURIComponent(d.identifier)}/files`, {
        headers: { 'User-Agent': WIKI_UA },
        signal: AbortSignal.timeout(6500)
      });
      if (!mr.ok) return null;
      const mj = await mr.json().catch(() => ({}));
      const files = Array.isArray(mj.result) ? mj.result : [];
      // מסנן קבצים מוצפנים/להשאלה בלבד (_encrypted / .lcpdf) ובוחר PDF פתוח אמיתי
      const pdfFile = files.find(f =>
        f && f.name && /\.pdf$/i.test(f.name) &&
        !/encrypted|lcp|_text\.pdf/i.test(f.name) &&
        String(f.private || '').toLowerCase() !== 'true' &&
        Number(f.size || 0) > 15000 && Number(f.size || 0) < 95 * 1024 * 1024
      );
      const epubFile = !pdfFile && files.find(f =>
        f && f.name && /\.epub$/i.test(f.name) &&
        String(f.private || '').toLowerCase() !== 'true' &&
        Number(f.size || 0) > 10000
      );
      const picked = pdfFile || epubFile;
      if (!picked) return null;
      return {
        title: String(d.title || picked.name).slice(0, 120),
        filename: String(picked.name).split('/').pop(),
        url: `https://archive.org/download/${encodeURIComponent(d.identifier)}/${encodeURIComponent(picked.name)}`,
        source: 'Internet Archive',
        ext: pdfFile ? 'pdf' : 'epub',
        sizeBytes: Number(picked.size || 0)
      };
    }));

    for (const c of checked) {
      if (c.status === 'fulfilled' && c.value) found.push(c.value);
    }
    return found.slice(0, limit);
  } catch (e) {
    return [];
  }
}

async function searchGutendexBooks(query, limit = 4) {
  const q = String(query || '').trim();
  if (!q) return [];
  try {
    const r = await fetch(`https://gutendex.com/books/?search=${encodeURIComponent(q)}`, {
      headers: { 'User-Agent': WIKI_UA },
      signal: AbortSignal.timeout(6500)
    });
    if (!r.ok) return [];
    const j = await r.json().catch(() => ({}));
    const out = [];
    for (const b of (j.results || []).slice(0, limit)) {
      const fmts = b.formats || {};
      const url = fmts['application/pdf'] || fmts['application/epub+zip'] || fmts['text/plain; charset=utf-8'] || '';
      if (!url) continue;
      const ext = fmts['application/pdf'] ? 'pdf' : (fmts['application/epub+zip'] ? 'epub' : 'txt');
      out.push({
        title: String(b.title || q).slice(0, 120),
        filename: `${String(b.title || q).replace(/[^\u0590-\u05FFa-zA-Z0-9._\-\s]/g, '').trim().slice(0, 70)}.${ext}`,
        url,
        source: 'Project Gutenberg',
        ext
      });
    }
    return out;
  } catch (e) {
    return [];
  }
}

// חילוץ לינקים ישירים ל-PDF מתוך דף נחיתה או תוצאות חיפוש
function extractDocumentUrlsFromText(text) {
  const urls = [];
  const seen = new Set();
  for (const m of String(text || '').matchAll(/https?:\/\/[^\s"'<>()[\]]+\.(?:pdf|epub|docx?)(?:\?[^\s"'<>()[\]]*)?/gi)) {
    const u = decodeEntities(m[0]).replace(/[.,;:!?]+$/, '');
    if (seen.has(u)) continue;
    seen.add(u);
    urls.push(u);
  }
  return urls;
}

// הורדת קובץ מסמך ואימות Magic Bytes (לעולם לא לשלוח דף HTML 404 במסווה של PDF!)
async function downloadVerifiedDocument(url, preferredFilename = '', maxBytes = 80 * 1024 * 1024, timeoutMs = 30000) {
  const r = await fetch(url, {
    redirect: 'follow',
    headers: { 'User-Agent': BROWSER_UA, Accept: 'application/pdf,application/epub+zip,*/*' },
    signal: AbortSignal.timeout(timeoutMs)
  });
  if (!r.ok) return null;
  const ctype = String(r.headers.get('content-type') || '').toLowerCase();
  const clen = Number(r.headers.get('content-length') || 0);
  if (clen > maxBytes) return null;

  const reader = r.body.getReader();
  const chunks = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > maxBytes) { reader.cancel().catch(() => {}); return null; }
    chunks.push(value);
  }
  if (total < 1024) return null;
  const buf = Buffer.concat(chunks, total);
  const headStr = buf.subarray(0, 16).toString('latin1');
  const isPdf = headStr.includes('%PDF-');
  const isZipBased = buf[0] === 0x50 && buf[1] === 0x4B; // EPUB / DOCX / ZIP
  const isHtml = /^\s*(?:<!doctype\s+html|<html|<head|<script)/i.test(buf.subarray(0, 256).toString('utf8'));
  if (isHtml) return null;
  if (!isPdf && !isZipBased && !ctype.includes('text/plain')) return null;

  // חילוץ שם קובץ מקורי מ-Content-Disposition או מה-URL
  let origName = preferredFilename || '';
  const cd = String(r.headers.get('content-disposition') || '');
  const fnStar = /filename\*=(?:UTF-8''|utf-8'')([^;\r\n]+)/i.exec(cd);
  const fnBasic = /filename=["']?([^"';\r\n]+)["']?/i.exec(cd);
  if (fnStar) {
    try { origName = decodeURIComponent(fnStar[1].trim()); } catch (e) {}
  } else if (fnBasic) {
    origName = fnBasic[1].trim();
  }
  if (!origName) {
    try {
      const p = decodeURIComponent(new URL(r.url || url).pathname.split('/').pop() || '');
      if (p && p.length >= 3) origName = p;
    } catch (e) {}
  }
  const ext = isPdf ? 'pdf' : (/\.epub/i.test(origName + url) ? 'epub' : (/\.docx/i.test(origName + url) ? 'docx' : (ctype.includes('text/plain') ? 'txt' : 'pdf')));
  origName = String(origName || `document.${ext}`).replace(/[\\/:*?"<>|\r\n]+/g, '_').trim();
  if (!new RegExp(`\\.${ext}$`, 'i').test(origName)) origName += `.${ext}`;

  return {
    buffer: buf,
    filename: origName,
    ext,
    isPdf,
    mimeType: isPdf ? 'application/pdf' : (ext === 'epub' ? 'application/epub+zip' : (ext === 'docx' ? 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' : 'text/plain')),
    bytes: total,
    sourceUrl: r.url || url
  };
}

// חיפוש עומק אוטומטי לספר/PDF עם החלפת שאילתות (עברית + אנגלית + טלגרם + Archive.org + רשת)
async function deepFindDocuments({ queryHe = '', queryEn = '', preferTelegram = false, telegramChannel = '', webSearchFn = null, limit = 6 } = {}) {
  const candidates = [];
  const seen = new Set();
  const addCand = (c) => {
    if (!c || !c.url || seen.has(c.url)) return;
    seen.add(c.url);
    candidates.push(c);
  };

  const qHe = String(queryHe || '').trim();
  const qEn = String(queryEn || '').trim();
  const cleanHe = qHe.replace(/(?:תוריד|תמצא|חפש|לי|את|הספר|ספר|קובץ|מהטלגרם|בטלגרם|טלגרם|פידיאף|pdf|ושלח|למייל)/gi, ' ').replace(/\s+/g, ' ').trim() || qHe;

  // 1. אם צוין ערוץ טלגרם או חיפוש בטלגרם — סורקים עומק ומחפשים גם קישורים חיצוניים ל-PDF
  const tgNotes = [];
  if (telegramChannel) {
    const tg = await deepScrapeTelegramChannel(telegramChannel, { keyword: cleanHe, mediaType: 'document', limit: 6, maxPages: 2, webSearchFn }).catch(() => ({ items: [] }));
    for (const p of (tg.items || [])) {
      for (const u of (p.externalLinks || [])) {
        if (/\.(pdf|epub|docx?)(\?|$)/i.test(u)) addCand({ title: p.docTitle || p.title, filename: p.docTitle || '', url: u, source: `Telegram @${tg.channel}`, ext: 'pdf' });
      }
      if (p.docTitle) tgNotes.push({ title: p.docTitle, extra: p.docExtra, pageUrl: p.pageUrl, channel: tg.channel });
    }
  }

  // 2. Archive.org + Gutendex במקביל (גם בעברית וגם באנגלית!)
  const queriesToTry = [...new Set([cleanHe, qEn].filter(Boolean))];
  const archRes = await Promise.allSettled([
    ...queriesToTry.map(q => searchArchiveOrgDocuments(q, 4)),
    ...queriesToTry.map(q => searchGutendexBooks(q, 3))
  ]);
  for (const r of archRes) {
    if (r.status === 'fulfilled' && Array.isArray(r.value)) {
      for (const c of r.value) addCand(c);
    }
  }

  // 3. אם עדיין אין מספיק מועמדים (או ביקשו במפורש טלגרם/עברית): מפעילים חיפוש רשת חי עם וריאציות שאילתות!
  if (typeof webSearchFn === 'function' && (candidates.length < 3 || preferTelegram || /[א-ת]/.test(cleanHe))) {
    const searchQueries = [];
    if (/[א-ת]/.test(cleanHe)) {
      searchQueries.push(`"${cleanHe}" filetype:pdf`);
      searchQueries.push(`${cleanHe} ספר מלא pdf`);
      if (preferTelegram) searchQueries.push(`site:t.me "${cleanHe}" pdf`);
    }
    if (qEn) {
      searchQueries.push(`"${qEn}" filetype:pdf`);
      if (preferTelegram) searchQueries.push(`site:t.me "${qEn}" pdf`);
    }
    for (const sq of searchQueries.slice(0, 3)) {
      try {
        const resTxt = await webSearchFn(sq);
        for (const u of extractDocumentUrlsFromText(resTxt)) {
          addCand({ title: cleanHe || qEn, filename: '', url: u, source: 'חיפוש רשת ישיר (PDF)', ext: /\.epub/i.test(u) ? 'epub' : 'pdf' });
        }
        // חילוץ ערוצי טלגרם שהופיעו בתוצאה לסריקת עומק
        if (preferTelegram) {
          const tHandles = [...new Set([...String(resTxt || '').matchAll(/t\.me\/(?:s\/)?([a-zA-Z0-9_]{4,35})/gi)].map(m => m[1]))]
            .filter(h => !/^(?:joinchat|addstickers|share|s|c)$/i.test(h)).slice(0, 2);
          for (const th of tHandles) {
            const tg = await deepScrapeTelegramChannel(th, { keyword: cleanHe, mediaType: 'document', limit: 4, maxPages: 1 }).catch(() => ({ items: [] }));
            for (const p of (tg.items || [])) {
              for (const u of (p.externalLinks || [])) {
                if (/\.(pdf|epub|docx?)(\?|$)/i.test(u)) addCand({ title: p.docTitle || p.title, filename: p.docTitle || '', url: u, source: `Telegram @${th}`, ext: 'pdf' });
              }
              if (p.docTitle) tgNotes.push({ title: p.docTitle, extra: p.docExtra, pageUrl: p.pageUrl, channel: th });
            }
          }
        }
        if (candidates.length >= limit) break;
      } catch (e) {}
    }
  }

  return { candidates: candidates.slice(0, limit * 2), telegramPosts: tgNotes.slice(0, 6) };
}

module.exports = {
  ISRAELI_SOCIAL_MAP,
  sanitizeAsciiHandle,
  resolveSocialHandles,
  parseTelegramHtmlPosts,
  deepScrapeTelegramChannel,
  fetchSingleTelegramPost,
  searchTelegramGlobalVideos,
  extractInstagramPostMeta,
  searchInstagramVideos,
  splitPdfBuffer,
  searchArchiveOrgDocuments,
  searchGutendexBooks,
  downloadVerifiedDocument,
  deepFindDocuments
};
