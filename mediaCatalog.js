const crypto = require('crypto');
const dns = require('dns');
const net = require('net');
const { XMLParser } = require('fast-xml-parser');

const CRAWLER_UA = 'Mozilla/5.0 (compatible; KavAI/5.0)';
// processEntities כבוי: פידים גדולים עם אלפי ישויות היו עלולים להפיל את הפענוח. הפענוח נעשה ב-decodeEntities.
const xmlParser = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: '@_', processEntities: false });

// ============================================================================
// מאגר צדדי של פודקאסטים, רדיו ושיעורי תורה — נטען ונשלף רק לפי בקשת המשתמש
// ============================================================================
const CURATED_PODCASTS_AND_RADIO = [
  // --- חדשות ואקטואליה ---
  {
    id: 'kan_hourly',
    category: 'חדשות ואקטואליה',
    name: 'חדשות כאן - מהדורת השעה',
    keywords: ['חדשות כאן', 'מהדורת השעה', 'חדשות', 'רשת ב חדשות', 'מבזק'],
    type: 'audio_rss',
    url: 'https://www.spreaker.com/show/6095076/episodes/feed',
    description: 'מהדורת החדשות העדכנית של כאן רשת ב המתעדכנת מדי שעה עגולה (כ-5 דקות).'
  },
  {
    id: 'kan_reshet_bet',
    category: 'חדשות ואקטואליה',
    name: 'כאן רשת ב - בחצי היום והנבחרים',
    keywords: ['כאן רשת ב', 'בחצי היום', 'אקטואליה', 'ראיונות כאן'],
    type: 'audio_rss',
    url: 'https://omny.fm/shows/kan-news/playlists/podcast.rss',
    description: 'הראיונות, הפרשנויות והכתבות המרכזיות מתוכניות האקטואליה של כאן רשת ב.'
  },
  {
    id: 'kol_chai_news',
    category: 'חדשות ואקטואליה חרדית',
    name: 'רדיו קול חי - מבזקי חדשות',
    keywords: ['קול חי', 'חדשות קול חי', '93'],
    type: 'headlines_rss',
    url: 'https://www.93fm.co.il/feed/',
    description: 'מבזקי חדשות וכותרות שוטפות מאתר רדיו קול חי.'
  },
  {
    id: 'jdn_news',
    category: 'חדשות ואקטואליה חרדית',
    name: 'חדשות JDN - מבזקים שוטפים',
    keywords: ['jdn', 'חדשות חרדים', 'מבזקי jdn'],
    type: 'headlines_rss',
    url: 'https://www.jdn.co.il/feed/',
    description: 'כותרות ודיווחים שוטפים מהעולם החרדי והכללי מאתר JDN.'
  },

  // --- תורה, הלכה וחסידות ---
  {
    id: 'rav_chota',
    category: 'תורה והלכה',
    name: 'הרב בנימין חותה - הלכה יומית ושיעורים',
    keywords: ['הרב חותה', 'בנימין חותה', 'הלכה', 'הלכה יומית', 'שיעור הלכה'],
    type: 'audio_rss',
    url: 'https://feeds.transistor.fm/a1c278d1-5049-41f1-aeae-c200557f75e2',
    description: 'שיעורי הלכה ברורים, אקטואליים ומרתקים מפי הרב בנימין חותה.'
  },
  {
    id: 'zrikat_chasidut',
    category: 'תורה וחסידות',
    name: 'זריקת חסידות - הפודקאסט',
    keywords: ['זריקת חסידות', 'חסידות', 'פרשת שבוע', 'חיזוק'],
    type: 'audio_rss',
    url: 'https://rss.buzzsprout.com/749555.rss',
    description: 'רעיונות עמוקים וקצרים מתורת החסידות לחיי היומיום.'
  },
  {
    id: 'nekuda_pnimit',
    category: 'חסידות והתבודדות',
    name: 'הנקודה הפנימית - רן ובר (רבי נחמן מברסלב)',
    keywords: ['רן ובר', 'הנקודה הפנימית', 'ברסלב', 'רבי נחמן', 'התבודדות'],
    type: 'audio_rss',
    url: 'https://anchor.fm/s/7b47fefc/podcast/rss',
    description: 'שיעורים ושיחות חיזוק בתורת רבי נחמן מברסלב עם רן ובר.'
  },
  {
    id: 'kakedem_tora',
    category: 'תורה ואמונה',
    name: 'כקדם - לחדש חיי תורה',
    keywords: ['כקדם', 'תורה ואמונה', 'מוסר'],
    type: 'audio_rss',
    url: 'https://anchor.fm/s/fefe92d8/podcast/rss',
    description: 'פודקאסט בנושאי תורה, אמונה ומוסר בעיון מתחדש.'
  },
  {
    id: 'yesivat_hakotel',
    category: 'תורה וישיבות',
    name: 'שיעורי ישיבת הכותל - הרב ברוך וידר',
    keywords: ['ישיבת הכותל', 'הרב ברוך וידר', 'שיחת מוסר'],
    type: 'audio_rss',
    url: 'https://anchor.fm/s/b76d9f2c/podcast/rss',
    description: 'שיחות ושיעורי תורה מישיבת הכותל בירושלים.'
  },

  // --- מוזיקה, ראיונות ותרבות יהודית ---
  {
    id: 'menachem_toker',
    category: 'מוזיקה וראיונות',
    name: 'פודקאסטר - מנחם טוקר',
    keywords: ['מנחם טוקר', 'טוקר', 'מוזיקה חסידית', 'זמרים'],
    type: 'audio_rss',
    url: 'https://rss.buzzsprout.com/2569538.rss',
    description: 'שיחות פתוחות, סיפורים ומוזיקה עם מנחם טוקר ואמני המוזיקה היהודית.'
  },
  {
    id: 'choshvim_tov',
    category: 'פסיכולוגיה וצמיחה אישית',
    name: 'חושבים טוב - יהודית כץ',
    keywords: ['חושבים טוב', 'יהודית כץ', 'פסיכולוגיה חיובית', 'מודעות'],
    type: 'audio_rss',
    url: 'https://feeds.simplecast.com/w2pVTj5d',
    description: 'פודקאסט מוביל בעברית על פסיכולוגיה חיובית, הרגלים ואיכות חיים.'
  },

  // --- היסטוריה, מדע, טכנולוגיה וכלכלה ---
  {
    id: 'osim_tech',
    category: 'טכנולוגיה ומדע',
    name: 'עושים טכנולוגיה - ד"ר יובל דרור',
    keywords: ['עושים טכנולוגיה', 'טכנולוגיה', 'יובל דרור', 'בינה מלאכותית פודקאסט'],
    type: 'audio_rss',
    url: 'https://www.spreaker.com/show/4231127/episodes/feed',
    description: 'מאחורי הקלעים של עולם הטכנולוגיה, הסייבר והבינה המלאכותית מרשת עושים היסטוריה.'
  },
  {
    id: 'osim_all',
    category: 'היסטוריה, מדע וידע כללי',
    name: 'רשת עושים היסטוריה - הערוץ הראשי',
    keywords: ['עושים היסטוריה', 'רן לוי', 'מדע', 'היסטוריה', 'עושים רפואה'],
    type: 'audio_rss',
    url: 'https://www.spreaker.com/show/4552198/episodes/feed',
    description: 'מיטב הפרקים מרשת הפודקאסטים עושים היסטוריה במדע, היסטוריה, רפואה ומשפט.'
  },
  {
    id: 'keshbagrosh',
    category: 'כלכלה וכסף',
    name: 'כשבגרוש היה חור - היסטוריה כלכלית',
    keywords: ['כשבגרוש היה חור', 'כלכלה', 'כסף', 'השקעות'],
    type: 'audio_rss',
    url: 'https://www.spreaker.com/show/4482630/episodes/feed',
    description: 'סיפורים מרתקים על כלכלה, כסף ומשברים פיננסיים בארץ ובעולם.'
  },
  {
    id: 'osim_tanach',
    category: 'תנ"ך והיסטוריה',
    name: 'עושים תנ"ך - יותם שטיינמן',
    keywords: ['עושים תנך', 'תנ"ך', 'ארכיאולוגיה', 'תקופת המקרא'],
    type: 'audio_rss',
    url: 'https://www.spreaker.com/show/4231125/episodes/feed',
    description: 'מסע היסטורי אל תקופת המקרא והמזרח הקדום.'
  },
  {
    id: 'schar_sofrim',
    category: 'שפה וספרות',
    name: 'שכר סופרים - מדברים עברית וספרות',
    keywords: ['שכר סופרים', 'ספרות', 'עברית'],
    type: 'audio_rss',
    url: 'https://feeds.captivate.fm/sofrim/',
    description: 'שיחות מרתקות על כתיבה, שפה ותרבות עברית.'
  },
  {
    id: 'live_kcm',
    category: 'מוזיקה ושידור חי',
    name: 'קול חי מיוזיק - שידור חי רציף',
    keywords: ['קול חי מיוזיק', 'שידור חי', 'מוזיקה חיה', 'רדיו מוזיקה'],
    type: 'live_stream',
    url: 'live_ext',
    description: 'מעבר ישיר לשלוחת השידור החי של קול חי מיוזיק.'
  }
];

const BLOCKED_CONTENT_RE = /שירי הבשורה|wordsoflife|messianic|ישוע(?![א-ת])/i;

// ============================================================================
// שליפה בטוחה מהרשת: חסימת כתובות פנימיות (SSRF) ומגבלת גודל
// ============================================================================
const netGuard = {
  lookup: host => dns.promises.lookup(host, { all: true })
};

function isPrivateIp(ip) {
  const v = String(ip || '').toLowerCase();
  if (net.isIPv4(v)) {
    const [a, b] = v.split('.').map(Number);
    return a === 0 || a === 10 || a === 127 || a >= 224 ||
      (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
  }
  if (v.startsWith('::ffff:')) return isPrivateIp(v.slice(7)) || !net.isIPv4(v.slice(7));
  return v === '::' || v === '::1' || /^f[cd]/.test(v) || /^fe[89ab]/.test(v);
}

async function assertPublicUrl(rawUrl) {
  let u;
  try { u = new URL(String(rawUrl || '').trim()); } catch (e) { throw new Error('כתובת לא תקינה'); }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new Error('כתובת לא תקינה');
  const host = u.hostname.replace(/^\[|\]$/g, '');
  if (host === 'localhost' || /\.(local|internal|localhost)$/i.test(host)) throw new Error('כתובת פנימית חסומה');
  const addrs = net.isIP(host) ? [{ address: host }] : await netGuard.lookup(host);
  if (!addrs.length || addrs.some(a => isPrivateIp(a.address))) throw new Error('כתובת פנימית חסומה');
  return u.href;
}

async function safeFetch(url, opt = {}) {
  const signal = opt.signal || AbortSignal.timeout(opt.timeoutMs || 10000);
  let current = String(url);
  for (let hop = 0; hop < 6; hop++) {
    current = await assertPublicUrl(current);
    const r = await fetch(current, {
      method: opt.method || 'GET',
      headers: { 'User-Agent': CRAWLER_UA, ...(opt.headers || {}) },
      redirect: 'manual',
      signal
    });
    const loc = r.status >= 300 && r.status < 400 && r.headers && r.headers.get('location');
    if (!loc) return r;
    current = new URL(loc, current).href;
  }
  throw new Error('יותר מדי הפניות');
}

async function readTextLimited(r, maxBytes) {
  if (!r.body || !r.body.getReader) return (await r.text()).slice(0, maxBytes);
  const reader = r.body.getReader();
  const chunks = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    total += value.length;
    if (total >= maxBytes) { reader.cancel().catch(() => {}); break; }
  }
  return Buffer.concat(chunks).toString('utf8');
}

async function fetchTextSafe(url, timeoutMs = 10000, maxBytes = 6 * 1024 * 1024) {
  const r = await safeFetch(url, {
    timeoutMs,
    headers: { 'Accept': 'application/rss+xml,application/xml,text/xml,application/json,text/html,*/*' }
  });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  return await readTextLimited(r, maxBytes);
}

// ============================================================================
// עזרי טקסט
// ============================================================================
function decodeEntities(str) {
  return String(str == null ? '' : str)
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => { const n = parseInt(h, 16); return n > 31 && n < 0x10ffff ? String.fromCodePoint(n) : ' '; })
    .replace(/&#(\d+);/g, (_, d) => { const n = Number(d); return n > 31 && n < 0x10ffff ? String.fromCodePoint(n) : ' '; })
    .replace(/&quot;/gi, '"')
    .replace(/&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&');
}

function decodeBasicEntities(str) {
  return decodeEntities(decodeEntities(str)).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
}

const nodeText = v => (v && typeof v === 'object') ? (v['#text'] !== undefined ? v['#text'] : '') : v;

function formatDateHe(ms) {
  if (!ms) return '';
  try {
    return new Intl.DateTimeFormat('he-IL', { timeZone: 'Asia/Jerusalem', day: 'numeric', month: 'long', year: 'numeric' }).format(new Date(ms));
  } catch (e) { return ''; }
}

// ============================================================================
// התאמת שמות זמרים ושירים בעברית ובאנגלית (בערי וובר = בערי וועבר)
// ============================================================================
function normalizeName(s) {
  return String(s || '')
    .toLowerCase()
    .replace(/[֑-ׇ]/g, '')
    .replace(/[׳״'"`’‘“”]/g, '')
    .replace(/ך/g, 'כ').replace(/ם/g, 'מ').replace(/ן/g, 'נ').replace(/ף/g, 'פ').replace(/ץ/g, 'צ')
    .replace(/[^a-z0-9א-ת]+/g, ' ')
    .trim();
}

function skeletonToken(t) {
  let x = t;
  if (/[א-ת]/.test(x) && x.length > 2) x = x[0] + x.slice(1).replace(/ע/g, '');
  return x.replace(/(.)\1+/g, '$1');
}

// בלי התאמה "בערך": שרוליק ושמוליק הם אנשים שונים. כתיבים נוספים מגיעים ברשימת הכתיבים החלופיים.
function tokenMatches(want, have) {
  const a = skeletonToken(want);
  if (a === skeletonToken(have)) return true;
  // אות שימוש בתחילת מילה: "ובערי", "לריבו"
  return have.length > 3 && /^[ובלהמשכ]/.test(have) && skeletonToken(have.slice(1)) === a;
}

function nameMatches(haystack, name) {
  const want = normalizeName(name).split(' ').filter(w => w.length >= 2);
  if (!want.length) return false;
  const have = normalizeName(haystack).split(' ').filter(Boolean);
  return want.every(w => have.some(h => tokenMatches(w, h)));
}

const SEARCH_STOPWORDS = /^(שיר|שירים|שירו|סינגל|סינגלים|נגן|תנגן|השמע|תשמיע|של|את|חדש|חדשה|חדשים|האחרון|אחרון|להורדה|תוריד|הורד|לי|בבקשה|new|song|single|by|the)$/i;
const cleanSearchTerm = s => String(s || '').split(/\s+/).filter(w => w && !SEARCH_STOPWORDS.test(w)).join(' ').trim();

// ============================================================================
// חילוץ קבצי שמע מכתבה
// ============================================================================
const AD_URL_RE = /(doubleclick|googlesyndication|adservice|adserver|(^|[\/._-])(ads?|pixel|banners?)([\/._-]|$))/i;
const DOWNLOAD_BLOCKED_RE = /אין הורדה|לא ניתן להוריד|ההורדה (?:חסומה|אינה זמינה|לא זמינה)|להאזנה בלבד/;
const MEDIA_URL_RE = /https?:\/\/[^\s"'<>\\]+?\.(?:mp3|m4a|mp4)(?:\?[^\s"'<>\\]*)?(?=["'<>\s\\]|$)/gi;

function cleanMediaUrl(raw) {
  const u = decodeEntities(raw).replace(/\?_=\d+$/, '');
  try {
    const parsed = new URL(u);
    if (AD_URL_RE.test(parsed.hostname) || AD_URL_RE.test(parsed.pathname)) return '';
    return parsed.href;
  } catch (e) { return ''; }
}

// מחזיר [{ url, kind: 'audio'|'video', downloadAllowed }] — קבצי שמע לפני וידאו
function extractMediaFromHtml(html) {
  const text = String(html || '').replace(/\\\//g, '/');
  const noDownload = new Set();
  for (const block of text.match(/<(audio|video)\b[\s\S]*?(<\/\1>|\/>|$)/gi) || []) {
    const openTag = block.slice(0, block.indexOf('>') + 1);
    if (/nodownload/i.test(openTag)) {
      for (const m of block.match(MEDIA_URL_RE) || []) noDownload.add(cleanMediaUrl(m));
    }
  }
  const out = [];
  const seen = new Set();
  for (const m of text.match(MEDIA_URL_RE) || []) {
    const url = cleanMediaUrl(m);
    if (!url || seen.has(url)) continue;
    seen.add(url);
    const kind = /\.mp4(\?|$)/i.test(url) ? 'video' : 'audio';
    out.push({ url, kind, downloadAllowed: kind === 'audio' && !noDownload.has(url) });
  }
  return out.sort((a, b) => (a.kind === b.kind ? 0 : a.kind === 'audio' ? -1 : 1));
}

function articleBody(html) {
  const m = /<article\b[\s\S]*?<\/article>/i.exec(String(html || ''));
  return m ? m[0] : '';
}

function mediaFileName(url) {
  try { return decodeURIComponent(new URL(url).pathname.split('/').pop() || '').replace(/\.[a-z0-9]+$/i, ''); }
  catch (e) { return ''; }
}

const itemIdFor = url => 'sg_' + crypto.createHash('sha1').update(String(url)).digest('hex').slice(0, 10);

// ============================================================================
// מקורות מוזיקה: אתרי WordPress שמפרסמים קבצי שמע בגלוי בכתבות
// ============================================================================
const DEFAULT_MUSIC_SITES = [
  { name: 'JDN', base: 'https://www.jdn.co.il', latest: 'https://www.jdn.co.il/category/music/feed/' },
  { name: 'המחדש', base: 'https://hm-news.co.il', latest: 'https://hm-news.co.il/feed/' },
  { name: 'אמס', base: 'https://www.emess.co.il', latest: 'https://www.emess.co.il/feed/' }
];

function envJsonArray(name) {
  try {
    const v = JSON.parse(String(process.env[name] || '').trim().replace(/^'+|'+$/g, '') || '[]');
    return Array.isArray(v) ? v : [];
  } catch (e) { return []; }
}

function musicSites() {
  const extra = envJsonArray('MUSIC_SITES').filter(s => s && /^https?:\/\//i.test(s.base || ''))
    .map(s => ({ name: s.name || s.base, base: String(s.base).replace(/\/+$/, ''), latest: s.latest || String(s.base).replace(/\/+$/, '') + '/feed/' }));
  return [...DEFAULT_MUSIC_SITES, ...extra];
}

function parseFeedPosts(xml) {
  const parsed = xmlParser.parse(xml);
  const ch = (parsed.rss && parsed.rss.channel) || parsed.feed;
  if (!ch) throw new Error('not a feed');
  const raw = ch.item || ch.entry || [];
  return (Array.isArray(raw) ? raw : [raw]).filter(Boolean).map(it => {
    const link = decodeBasicEntities(nodeText((it.link && it.link['@_href']) || it.link) || '');
    const enc = [].concat(it.enclosure || []).map(e => (e && e['@_url']) || '').join(' ');
    const body = [it['content:encoded'], it.description, it.content, it.summary].map(v => decodeEntities(String(nodeText(v) || ''))).join(' ');
    return {
      title: decodeBasicEntities(nodeText(it.title) || ''),
      link,
      dateMs: Date.parse(nodeText(it.pubDate || it.published || it.updated) || '') || 0,
      html: body + ' ' + enc
    };
  }).filter(p => p.title);
}

async function searchSite(site, term) {
  try {
    const url = `${site.base}/wp-json/wp/v2/posts?search=${encodeURIComponent(term)}&per_page=10&orderby=date&_fields=date_gmt,link,title,content`;
    const json = JSON.parse(await fetchTextSafe(url, 9000));
    if (!Array.isArray(json)) throw new Error('unexpected json');
    return json.map(p => ({
      title: decodeBasicEntities((p.title && p.title.rendered) || ''),
      link: p.link || '',
      dateMs: Date.parse((p.date_gmt || '') + 'Z') || 0,
      html: (p.content && p.content.rendered) || ''
    }));
  } catch (e) {
    return parseFeedPosts(await fetchTextSafe(`${site.base}/?s=${encodeURIComponent(term)}&feed=rss2`, 9000));
  }
}

function songFromPost(post, media, sourceName) {
  return {
    id: itemIdFor(media.url),
    type: 'song',
    title: post.title.slice(0, 150),
    source: sourceName,
    pageUrl: post.link,
    audioUrl: media.url,
    publishedAt: post.dateMs || 0,
    publishedHe: formatDateHe(post.dateMs),
    mediaKind: media.kind,
    downloadAllowed: media.downloadAllowed,
    // כתבה על אלבום: הקובץ המצורף עשוי להיות רצועה אחת או טעימה
    albumArticle: /אלבום/.test(post.title),
    possibleSample: /טעימה|טעימות|דוגמית|סמפלר|sampler|preview/i.test(post.title + ' ' + String(post.html).replace(/<[^>]+>/g, ' ').slice(0, 1500))
  };
}

function matchesRequest(text, names, songTitle) {
  const artistOk = !names.length || names.some(n => nameMatches(text, n));
  const titleOk = !songTitle || nameMatches(text, songTitle);
  return artistOk && titleOk && (names.length > 0 || !!songTitle);
}

// בודק שהקובץ קיים וגדול מספיק כדי להיות שיר מלא (ולא קטע טעימה)
async function probeAudio(song) {
  try {
    const r = await safeFetch(song.audioUrl, { method: 'HEAD', timeoutMs: 7000 });
    if (r.status === 405 || r.status === 403 || r.status === 501) return { ...song, sizeBytes: 0 };
    if (!r.ok) return null;
    const type = String(r.headers.get('content-type') || '').toLowerCase();
    if (type && !/audio|video|octet-stream|mpeg|mp4/.test(type)) return null;
    const size = Number(r.headers.get('content-length') || 0);
    if (size && size < 700 * 1024) return null;
    return { ...song, sizeBytes: size };
  } catch (e) { return null; }
}

async function postsToSongs(entries, names, songTitle, blocked) {
  const songs = [];
  const needPage = [];
  for (const { post, source } of entries) {
    if (!post.title || BLOCKED_CONTENT_RE.test(post.title)) continue;
    const media = extractMediaFromHtml(post.html);
    const inTitle = matchesRequest(post.title, names, songTitle);
    const matched = inTitle || media.some(m => matchesRequest(mediaFileName(m.url), names, songTitle));
    if (!matched) continue;
    if (DOWNLOAD_BLOCKED_RE.test(post.html)) { blocked.push({ title: post.title, pageUrl: post.link, source }); continue; }
    const audio = media.find(m => m.kind === 'audio');
    if (audio) songs.push({ ...songFromPost(post, audio, source), titleMatch: inTitle });
    else if (post.link && inTitle) needPage.push({ post, source, feedMedia: media[0] });
  }

  await Promise.allSettled(needPage.slice(0, 5).map(async ({ post, source, feedMedia }) => {
    let media = null;
    try {
      const page = await fetchTextSafe(post.link, 8000, 3 * 1024 * 1024);
      const body = articleBody(page);
      if (DOWNLOAD_BLOCKED_RE.test(body || page)) { blocked.push({ title: post.title, pageUrl: post.link, source }); return; }
      const found = extractMediaFromHtml(body || page)
        // מחוץ לגוף הכתבה עלול להיות שמע של כתבה אחרת, ולכן נדרשת התאמה בשם הקובץ
        .filter(m => body || matchesRequest(mediaFileName(m.url), names, songTitle));
      media = found.find(m => m.kind === 'audio') || found[0] || null;
    } catch (e) {}
    media = media || feedMedia;
    if (media) songs.push({ ...songFromPost(post, media, source), titleMatch: true });
  }));
  return songs;
}

// מידע בלבד על יציאות מסחריות (Apple Music). קטעי הטעימה לא מושמעים ולא מוצגים כשירים.
async function findCommercialReleases(names, songTitle = '') {
  const out = [];
  const seen = new Set();
  for (const name of names.slice(0, 3)) {
    try {
      const term = [name, songTitle].filter(Boolean).join(' ');
      const u = `https://itunes.apple.com/search?term=${encodeURIComponent(term)}&media=music&entity=song&country=IL&limit=25`;
      const j = JSON.parse(await fetchTextSafe(u, 7000));
      for (const t of (j.results || [])) {
        if (!t.trackName || seen.has(t.trackId)) continue;
        if (!names.some(n => nameMatches(t.artistName || '', n))) continue;
        seen.add(t.trackId);
        out.push({
          track: t.trackName,
          album: t.collectionName || '',
          artist: t.artistName || '',
          releasedAt: Date.parse(t.releaseDate || '') || 0,
          releasedHe: formatDateHe(Date.parse(t.releaseDate || '')),
          storeUrl: t.trackViewUrl || ''
        });
      }
    } catch (e) {}
    if (out.length) break;
  }
  return out.sort((a, b) => b.releasedAt - a.releasedAt).slice(0, 5);
}

function buildNameList(artist, aliases) {
  const list = [artist, ...(Array.isArray(aliases) ? aliases : [])]
    .map(x => cleanSearchTerm(x)).filter(x => x && x.length >= 2);
  return [...new Set(list)].slice(0, 5);
}

function sortSongs(songs) {
  const byUrl = new Map();
  for (const s of songs) if (!byUrl.has(s.audioUrl)) byUrl.set(s.audioUrl, s);
  // סדר: שם הזמר בכותרת, קובץ שמע לפני וידאו, ואז החדש ביותר
  return [...byUrl.values()].sort((a, b) =>
    (Number(b.titleMatch !== false) - Number(a.titleMatch !== false)) ||
    (a.mediaKind === b.mediaKind ? 0 : a.mediaKind === 'audio' ? -1 : 1) ||
    (b.publishedAt - a.publishedAt));
}

/**
 * חיפוש שירים מלאים לפי זמר ו/או שם שיר.
 * מחזיר רק התאמות אמיתיות; אם לא נמצא — status: 'not_found' (לעולם לא שיר אחר כתחליף).
 */
async function findFullSongs({ artist = '', aliases = [], title = '', limit = 6, extraPageUrls = [] } = {}) {
  const names = buildNameList(artist, aliases);
  const songTitle = cleanSearchTerm(title);
  if (!names.length && !songTitle) {
    const latest = await getMusicCatalog();
    return {
      status: latest.length ? 'ok' : 'not_found', songs: latest.slice(0, limit),
      searched_sources: musicSites().map(s => s.name), failed_sources: [], blocked_pages: [], commercial_releases: []
    };
  }

  const sites = musicSites();
  const terms = names.length ? names.slice(0, 3) : [songTitle];
  const entries = [];
  const failed = new Set();
  const succeeded = new Set();

  await Promise.all(sites.flatMap(site => terms.map(async term => {
    try {
      const posts = await searchSite(site, term);
      succeeded.add(site.name);
      for (const post of posts) entries.push({ post, source: site.name });
    } catch (e) { failed.add(site.name); }
  })));

  // כתובות כתבות שנמצאו בחיפוש רשת כללי — רק מהאתרים המוכרים
  const allowedHosts = sites.map(s => new URL(s.base).hostname.replace(/^www\./, ''));
  await Promise.allSettled([...new Set(extraPageUrls)].filter(u => {
    try { return allowedHosts.includes(new URL(u).hostname.replace(/^www\./, '')); } catch (e) { return false; }
  }).slice(0, 5).map(async u => {
    const page = await fetchTextSafe(u, 8000, 3 * 1024 * 1024);
    const t = /<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']/i.exec(page) || /<title[^>]*>([\s\S]*?)<\/title>/i.exec(page);
    const d = /<meta[^>]+property=["']article:published_time["'][^>]+content=["']([^"']+)["']/i.exec(page);
    entries.push({
      post: { title: decodeBasicEntities(t ? t[1] : ''), link: u, dateMs: d ? (Date.parse(d[1]) || 0) : 0, html: articleBody(page) },
      source: new URL(u).hostname.replace(/^www\./, '')
    });
  }));

  const uniqueEntries = [];
  const seenLinks = new Set();
  for (const e of entries.sort((a, b) => b.post.dateMs - a.post.dateMs)) {
    const k = e.post.link || e.post.title;
    if (seenLinks.has(k)) continue;
    seenLinks.add(k);
    uniqueEntries.push(e);
  }

  const commercialPromise = findCommercialReleases(names.length ? names : [songTitle], names.length ? songTitle : '');
  const blocked = [];
  let songs = await postsToSongs(uniqueEntries, names, songTitle, blocked);
  // גם במאגר הסינגלים האחרונים שכבר נשאב ברקע
  songs.push(...musicStore.tracks.filter(t => matchesRequest(t.title + ' ' + mediaFileName(t.audioUrl), names, songTitle)));
  songs = sortSongs(songs).slice(0, limit + 4);
  songs = (await Promise.all(songs.map(probeAudio))).filter(Boolean).slice(0, limit);

  const commercial = await commercialPromise;

  return {
    status: songs.length ? 'ok' : 'not_found',
    songs,
    searched_sources: [...succeeded],
    failed_sources: [...failed].filter(f => !succeeded.has(f)),
    blocked_pages: blocked.slice(0, 4),
    commercial_releases: commercial
  };
}

// ============================================================================
// מאגר הסינגלים האחרונים — מתרענן כל 30 דקות (מטא-דאטה בלבד, ללא הורדה)
// ============================================================================
const musicStore = {
  lastRefreshedAt: 0,
  tracks: [],
  refreshing: null
};

async function scrapeFreshMusicTracks() {
  const sources = [
    ...musicSites().map(s => ({ name: s.name, url: s.latest })),
    ...envJsonArray('MUSIC_FEEDS').filter(f => f && f.url)
  ];
  const found = [];
  const collect = (posts, source) => {
    for (const post of posts.slice(0, 25)) {
      if (!post.title || BLOCKED_CONTENT_RE.test(post.title) || DOWNLOAD_BLOCKED_RE.test(post.html)) continue;
      const audio = extractMediaFromHtml(post.html).find(m => m.kind === 'audio');
      if (audio) found.push(songFromPost(post, audio, source));
    }
  };
  await Promise.allSettled([
    ...sources.map(async src => collect(parseFeedPosts(await fetchTextSafe(src.url, 9000)), src.name)),
    // פיד החדשות הכללי מכיל מעט שירים, ולכן מחפשים גם "סינגל" בכל אתר
    ...musicSites().map(async site => collect(await searchSite(site, 'סינגל'), site.name))
  ]);

  if (found.length) {
    musicStore.tracks = sortSongs(found).slice(0, 60);
    musicStore.lastRefreshedAt = Date.now();
  }
  return musicStore.tracks;
}

async function getMusicCatalog(forceRefresh = false) {
  const age = Date.now() - musicStore.lastRefreshedAt;
  if (!forceRefresh && musicStore.tracks.length && age < 30 * 60000) return musicStore.tracks;
  if (!musicStore.refreshing) {
    musicStore.refreshing = scrapeFreshMusicTracks().finally(() => { musicStore.refreshing = null; });
  }
  return await musicStore.refreshing;
}

// ============================================================================
// חיפוש פודקאסטים בקטלוג המובנה + חיפוש חי ב-Apple Podcasts ישראל ושליפת פרקים
// ============================================================================
function isPlayableAudioUrl(url, mime) {
  const u = String(url || '').toLowerCase();
  const m = String(mime || '').toLowerCase();
  if (/\.(jpg|jpeg|png|gif|webp|svg|pdf)(\?|$)/i.test(u) || m.startsWith('image/')) return false;
  if (m.startsWith('audio/') || /\.(mp3|m4a|aac|wav|ogg|opus)(\?|$)/i.test(u)) return true;
  if (m.startsWith('video/mp4') || /\.mp4(\?|$)/i.test(u)) return true;
  return false;
}

const dynamicPodcastsCache = {};

// ללא התאמה מוחזרת רשימה ריקה — לעולם לא תוכנית אחרת כתחליף
async function searchPodcastsDirectory(query, extraRadioFeeds = []) {
  const q = String(query || '').trim().toLowerCase();
  const mergedShows = [
    ...CURATED_PODCASTS_AND_RADIO,
    ...extraRadioFeeds.map((f, idx) => ({
      id: 'env_rf_' + idx,
      category: 'תחנות מוגדרות',
      name: f.n,
      keywords: [f.n.toLowerCase()],
      type: 'audio_rss',
      url: f.u,
      description: f.n
    })),
    ...Object.values(dynamicPodcastsCache)
  ];

  const uniqueShows = [];
  const seenU = new Set();
  for (const sh of mergedShows) {
    if (seenU.has(sh.url) || BLOCKED_CONTENT_RE.test(sh.name)) continue;
    seenU.add(sh.url);
    uniqueShows.push(sh);
  }

  if (!q) return uniqueShows;

  const exact = uniqueShows.filter(sh => sh.id === q || sh.name.toLowerCase() === q);
  if (exact.length) return exact;

  const score = sh => {
    if (sh.name.toLowerCase().includes(q) || nameMatches(sh.name, q)) return 3;
    if ((sh.keywords || []).some(k => k.toLowerCase() === q)) return 2;
    if (sh.category.toLowerCase().includes(q) || (sh.keywords || []).some(k => k.toLowerCase().includes(q) || q.includes(k.toLowerCase()))) return 1;
    return 0;
  };
  const matches = uniqueShows.map(sh => [score(sh), sh]).filter(x => x[0] > 0).sort((a, b) => b[0] - a[0]).map(x => x[1]);

  if (matches.length < 2 && q.length >= 2) {
    try {
      const itunesUrl = `https://itunes.apple.com/search?term=${encodeURIComponent(query)}&media=podcast&country=IL&limit=6`;
      const ij = JSON.parse(await fetchTextSafe(itunesUrl, 8000));
      for (const item of (ij.results || [])) {
        const cName = decodeBasicEntities(item.collectionName || '');
        if (cName && item.feedUrl && !seenU.has(item.feedUrl) && !BLOCKED_CONTENT_RE.test(cName)) {
          seenU.add(item.feedUrl);
          const dynShow = {
            id: 'it_' + item.collectionId,
            category: item.primaryGenreName || 'פודקאסט',
            name: cName,
            keywords: [q],
            type: 'audio_rss',
            url: item.feedUrl,
            description: `פודקאסט מאת ${decodeBasicEntities(item.artistName || '')} (${item.trackCount || '?'} פרקים)`
          };
          dynamicPodcastsCache[dynShow.id] = dynShow;
          matches.push(dynShow);
        }
      }
    } catch (e) {}
  }

  return matches;
}

async function fetchShowEpisodes(feedUrl, limit = 15) {
  const xml = await fetchTextSafe(feedUrl, 11000, 15 * 1024 * 1024);
  const parsed = xmlParser.parse(xml);
  const ch = (parsed.rss && parsed.rss.channel) || parsed.feed || {};
  const showTitle = decodeBasicEntities(nodeText(ch.title) || '');
  const rawItems = ch.item || ch.entry || [];
  const list = (Array.isArray(rawItems) ? rawItems : [rawItems]).filter(Boolean)
    .map((it, pos) => ({ it, pos, ms: Date.parse(nodeText(it.pubDate || it.published) || '') || 0 }));
  // החדש ביותר ראשון, גם בפידים שמסודרים מהישן לחדש
  if (list.every(x => x.ms)) list.sort((a, b) => b.ms - a.ms || a.pos - b.pos);

  const episodes = [];
  const headlines = [];

  for (let i = 0; i < list.length; i++) {
    const { it, ms } = list[i];
    const title = decodeBasicEntities(nodeText(it.title) || `פרק ${i + 1}`);
    const summary = decodeBasicEntities(nodeText(it.description || it['itunes:summary'] || it.summary) || '').slice(0, 220);
    const guid = decodeBasicEntities(nodeText(it.guid) || it.id || title);
    const pubDate = formatDateHe(ms);

    if (headlines.length < 10) headlines.push({ index: i + 1, title, summary, pubDate });

    const encs = [].concat(it.enclosure || [], it['media:content'] || []);
    for (const enc of encs) {
      const u = decodeEntities((enc && (enc['@_url'] || enc.url)) || '');
      const tp = (enc && (enc['@_type'] || enc.type)) || '';
      if (u && isPlayableAudioUrl(u, tp)) {
        episodes.push({ index: episodes.length + 1, guid: String(guid).slice(0, 120), title, summary, pubDate, publishedAt: ms, audioUrl: u });
        break;
      }
    }
    if (episodes.length >= limit) break;
  }

  return { showTitle, episodes, headlines };
}

// בחירת פרק לפי מזהה קבוע (ולא לפי מספר, שמשתנה כשיוצא פרק חדש)
function pickEpisode(episodes, { guid = '', relative = '', number = 0, lastGuid = '' } = {}) {
  if (!episodes.length) return null;
  if (guid) return episodes.find(e => e.guid === guid) || null;
  if (relative) {
    if (relative === 'latest') return episodes[0];
    const at = episodes.findIndex(e => e.guid === lastGuid);
    if (at < 0) return null;
    if (relative === 'resume') return episodes[at];
    // "הבא" = הפרק שיצא אחרי זה ששמעת; "הקודם" = זה שלפניו
    return episodes[relative === 'next' ? at - 1 : at + 1] || null;
  }
  return episodes[(number || 1) - 1] || null;
}

module.exports = {
  CURATED_PODCASTS_AND_RADIO,
  musicStore,
  getMusicCatalog,
  findFullSongs,
  findCommercialReleases,
  searchPodcastsDirectory,
  fetchShowEpisodes,
  pickEpisode,
  isPlayableAudioUrl,
  safeFetch,
  readTextLimited,
  assertPublicUrl,
  isPrivateIp,
  netGuard,
  decodeEntities,
  formatDateHe,
  nameMatches,
  extractMediaFromHtml,
  itemIdFor,
  BLOCKED_CONTENT_RE
};
