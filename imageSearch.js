// ============================================================================
// מנוע חיפוש תמונות משודרג ללא חשבונות חדשים (חלופה מלאה לגוגל Custom Search)
// 1. Wikidata (P2003): שליפת שם רשמי באנגלית + שם משתמש רשמי באינסטגרם (גם לישראלים!)
// 2. DuckDuckGo Images: חיפוש אינסטגרם ישיר (site:instagram.com @handle) + קאש JPEG אמיתי
// 3. Bing News RSS + og:image: שליפת תמונות עדכניות מאתרי ישראל ותמונות אינסטגרם
// 4. Bing Images Async עם סינון רלוונטיות קשיח (אפס תמונות לא קשורות!)
// 5. גלריית ויקיפדיה (עברית + אנגלית) + ויקישיתוף + Openverse + Flickr
// ============================================================================

const BROWSER_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const WIKI_UA = 'KavAI-Agentic/5.2 (https://fon-lhp3.onrender.com; image-search)';

const LOW_QUALITY_HOST_RE = /(?:favicon|\/icons?\/|downradar|isdownnow|dreamstime|shutterstock|istockphoto|123rf|gettyimages|depositphotos|vecteezy|alamy\.com|clipart|\/logo|placeholder|emoji|sprite|1x1|blank\.gif|\.svg(?:\?|$)|tenor\.com.*\.gif|giphy\.com)/i;
const BLOCKED_DIRECT_CDN_RE = /(?:lookaside\.instagram\.com|lookaside\.fbsbx\.com|instagram\.com\/accounts\/login)/i;

function decodeHtmlAttr(s) {
  return String(s || '')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&#039;/g, "'")
    .replace(/\\u0026/g, '&')
    .replace(/\\\//g, '/');
}

const HE_STOP_WORDS = new Set([
  'תמצא', 'תמצאי', 'חפש', 'חפשי', 'שלח', 'שלחי', 'תביא', 'תביאי', 'תוריד', 'תורידי', 'תשיג', 'תשיגי',
  'אפשר', 'בבקשה', 'לי', 'למייל', 'במייל', 'מהאינסטגרם', 'באינסטגרם', 'מאינסטגרם', 'אינסטגרם',
  'אינסטה', 'תמונות', 'תמונה', 'צילומים', 'צילום', 'פוסט', 'פוסטים', 'עדכניות', 'עדכנית', 'חדשות',
  'יפות', 'טובות', 'איכותיות', 'גבוהה', 'באיכות', 'של', 'את', 'על', 'מ', 'ב', 'ל', 'הכי'
]);

function distillImageSubject(rawQuery, rawEnglish = '', rawHandle = '') {
  const q = String(rawQuery || '').trim();
  const isInstagram = /אינסטגרם|אינסטה|instagram|\binsta\b|@[a-z0-9._]{2,30}/i.test(q);

  let handle = String(rawHandle || '').replace(/^@+/, '').trim().toLowerCase();
  if (!handle) {
    const atM = /@([a-z0-9._]{2,30})/i.exec(q);
    if (atM) handle = atM[1].toLowerCase();
  }
  if (!handle) {
    const urlM = /instagram\.com\/([a-z0-9._]{2,30})/i.exec(q);
    if (urlM && !/^(p|reel|reels|stories|explore|popular|accounts)$/i.test(urlM[1])) {
      handle = urlM[1].toLowerCase();
    }
  }

  const rawWords = q
    .replace(/https?:\/\/\S+/gi, ' ')
    .replace(/@[a-z0-9._]+/gi, ' ')
    .replace(/["""׳'״,.;:!?()\[\]]+/g, ' ')
    .split(/\s+/)
    .filter(Boolean);

  const cleanHe = rawWords
    .filter(w => {
      const lw = w.toLowerCase();
      if (HE_STOP_WORDS.has(lw)) return false;
      if (/^(?:instagram|insta|photos?|pictures?|images?|pics?|of|from|the|latest|recent|new)$/i.test(lw)) return false;
      return true;
    })
    .join(' ')
    .trim();

  const cleanEn = String(rawEnglish || '')
    .replace(/https?:\/\/\S+/gi, ' ')
    .replace(/@[a-z0-9._]+/gi, ' ')
    .replace(/\b(?:instagram|insta|photos?|pictures?|images?|pics?|latest|recent|new|high\s+resolution|hd|4k|from|of|the)\b/gi, ' ')
    .replace(/["',.;:!?()\[\]]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  let guessedHandle = handle;
  if (!guessedHandle && cleanEn) {
    const tokens = cleanEn.toLowerCase().replace(/[^a-z0-9\s]/g, '').split(/\s+/).filter(Boolean);
    if (tokens.length >= 1 && tokens.length <= 3) {
      const joined = tokens.join('');
      if (joined.length >= 4 && joined.length <= 28) guessedHandle = joined;
    }
  }

  return {
    original: q,
    isInstagram,
    subjectHe: cleanHe || q,
    subjectEn: cleanEn || (!/[א-ת]/.test(cleanHe) ? cleanHe : ''),
    handle: guessedHandle,
    explicitHandle: Boolean(handle)
  };
}

// 0. Wikidata: מאתר שם רשמי באנגלית ובעברית + שם משתמש רשמי באינסטגרם (P2003)
async function lookupWikidataEntity(subject, timeoutMs = 4500) {
  const q = String(subject || '').trim();
  if (!q || q.length < 2) return null;
  const lang = /[א-ת]/.test(q) ? 'he' : 'en';
  try {
    const r = await fetch(
      `https://www.wikidata.org/w/api.php?action=wbsearchentities&search=${encodeURIComponent(q)}&language=${lang}&format=json&limit=2`,
      { headers: { 'User-Agent': WIKI_UA, Accept: 'application/json' }, signal: AbortSignal.timeout(timeoutMs) }
    );
    if (!r.ok) return null;
    const j = await r.json().catch(() => null);
    const id = j && j.search && j.search[0] && j.search[0].id;
    if (!id) return null;

    const r2 = await fetch(
      `https://www.wikidata.org/w/api.php?action=wbgetentities&ids=${id}&props=labels|claims|sitelinks&languages=he|en&format=json`,
      { headers: { 'User-Agent': WIKI_UA, Accept: 'application/json' }, signal: AbortSignal.timeout(timeoutMs) }
    );
    if (!r2.ok) return null;
    const j2 = await r2.json().catch(() => null);
    const ent = j2 && j2.entities && j2.entities[id];
    if (!ent) return null;

    const igClaim = ent.claims && ent.claims.P2003 && ent.claims.P2003[0];
    const igHandle = (igClaim && igClaim.mainsnak && igClaim.mainsnak.datavalue && igClaim.mainsnak.datavalue.value) || '';
    const heLabel = (ent.labels && ent.labels.he && ent.labels.he.value) || '';
    const enLabel = (ent.labels && ent.labels.en && ent.labels.en.value) || '';
    const heWikiTitle = (ent.sitelinks && ent.sitelinks.hewiki && ent.sitelinks.hewiki.title) || heLabel;
    const enWikiTitle = (ent.sitelinks && ent.sitelinks.enwiki && ent.sitelinks.enwiki.title) || enLabel;
    return {
      id,
      heLabel,
      enLabel,
      heWikiTitle,
      enWikiTitle,
      igHandle: String(igHandle || '').replace(/^@+/, '').trim().toLowerCase()
    };
  } catch (e) {
    return null;
  }
}

// 1. DuckDuckGo Images (עברית, אנגלית ואינסטגרם — עם פענוח אוטומטי של lookaside לתמונת JPEG חדה)
async function ddgImageSearch(query, { timeoutMs = 9000, limit = 18, locale = 'il-he', instagramOnly = false, subjectTokens = [] } = {}) {
  const q = String(query || '').trim();
  if (!q) return [];
  try {
    const r0 = await fetch(`https://duckduckgo.com/?q=${encodeURIComponent(q)}&iax=images&ia=images`, {
      headers: {
        'User-Agent': BROWSER_UA,
        'Accept': 'text/html,application/xhtml+xml,*/*;q=0.8',
        'Accept-Language': 'he-IL,he;q=0.9,en-US;q=0.8,en;q=0.7'
      },
      signal: AbortSignal.timeout(Math.min(5500, timeoutMs))
    });
    if (!r0.ok) return [];
    const html = await r0.text();
    const vqd = (/vqd=['"]([^'"]+)['"]/i.exec(html) || /vqd=([0-9-]+)/i.exec(html) || [])[1];
    if (!vqd) return [];

    const apiUrl = `https://duckduckgo.com/i.js?l=${encodeURIComponent(locale)}&o=json&q=${encodeURIComponent(q)}&vqd=${encodeURIComponent(vqd)}&f=,,,&p=1`;
    const r1 = await fetch(apiUrl, {
      headers: {
        'User-Agent': BROWSER_UA,
        'Accept': 'application/json, text/javascript, */*; q=0.01',
        'Referer': 'https://duckduckgo.com/',
        'Accept-Language': 'he-IL,he;q=0.9,en-US;q=0.8,en;q=0.7'
      },
      signal: AbortSignal.timeout(timeoutMs)
    });
    if (!r1.ok || r1.status === 202) return [];
    const j = await r1.json().catch(() => null);
    const items = (j && Array.isArray(j.results)) ? j.results : [];
    if (!items.length) return [];

    const scored = [];
    const seen = new Set();
    const normTokens = (subjectTokens || []).map(t => String(t || '').toLowerCase()).filter(t => t.length >= 2);

    for (const it of items) {
      if (!it) continue;
      const rawImg = String(it.image || '').trim();
      const rawThumb = String(it.thumbnail || '').trim();
      const pageUrl = String(it.url || '').trim();
      const title = String(it.title || '').trim();
      const isIgPost = /instagram\.com/i.test(pageUrl) || /instagram/i.test(rawImg);
      if (instagramOnly && !isIgPost) continue;

      const directBlocked = !rawImg || BLOCKED_DIRECT_CDN_RE.test(rawImg);
      const chosenUrl = directBlocked ? rawThumb : rawImg;
      if (!chosenUrl || !/^https?:\/\//i.test(chosenUrl) || seen.has(chosenUrl)) continue;
      if (LOW_QUALITY_HOST_RE.test(chosenUrl)) continue;
      seen.add(chosenUrl);

      let score = 0;
      const hay = `${title} ${pageUrl}`.toLowerCase();
      if (isIgPost) score += 25;
      if (/instagram\.com\/(?:p|reel)\//i.test(pageUrl)) score += 15;
      if (!directBlocked) score += 10;
      if (it.width && it.height && it.width >= 500 && it.height >= 400) score += 10;
      if (normTokens.length) {
        let hits = 0;
        for (const tk of normTokens) if (hay.includes(tk)) hits++;
        if (hits === 0 && !isIgPost) continue;
        score += hits * 18;
      }
      if (/\.fans|fanpage|parody/i.test(pageUrl)) score -= 8;

      scored.push({
        url: chosenUrl,
        fallbackUrl: (!directBlocked && rawThumb && rawThumb !== chosenUrl) ? rawThumb : '',
        title,
        pageUrl,
        isInstagram: isIgPost,
        score
      });
    }

    scored.sort((a, b) => b.score - a.score);
    return scored.slice(0, limit);
  } catch (e) {
    return [];
  }
}

// 2. Bing News RSS (עברית/אינסטגרם) + חילוץ תמונות og:image ברזולוציה מלאה מאתרי הכתבות (מאקו, ynet, וואלה וכו')
async function bingNewsAndMediaImages(query, { timeoutMs = 8500, limit = 10, mkt = 'he-IL' } = {}) {
  const q = String(query || '').trim();
  if (!q) return [];
  try {
    const u = `https://www.bing.com/news/search?q=${encodeURIComponent(q)}&format=rss&mkt=${encodeURIComponent(mkt)}`;
    const r = await fetch(u, {
      headers: { 'User-Agent': BROWSER_UA, 'Accept-Language': 'he-IL,he;q=0.9,en;q=0.8' },
      signal: AbortSignal.timeout(Math.min(6000, timeoutMs))
    });
    if (!r.ok) return [];
    const xml = await r.text();
    const itemBlocks = [...xml.matchAll(/<item>([\s\S]*?)<\/item>/gi)].slice(0, 10);
    const out = [];
    const seen = new Set();
    const articleUrls = [];

    for (const m of itemBlocks) {
      const block = m[1];
      const title = decodeHtmlAttr((/<title>([\s\S]*?)<\/title>/i.exec(block) || [])[1] || '').replace(/<[^>]+>/g, '').trim();
      const rawLink = decodeHtmlAttr((/<link>([\s\S]*?)<\/link>/i.exec(block) || [])[1] || '').trim();
      const imgM = /<News:Image[^>]*>(https?:\/\/[^<]+)<\/News:Image>/i.exec(block);
      const newsThumb = imgM ? decodeHtmlAttr(imgM[1]).replace(/^http:\/\//i, 'https://') : '';

      // חילוץ כתובת הכתבה האמיתית מתוך הקישור של Bing News
      let realUrl = '';
      try {
        const parsed = new URL(rawLink);
        realUrl = parsed.searchParams.get('url') || '';
      } catch (e) {}
      if (realUrl && /^https?:\/\//i.test(realUrl)) {
        articleUrls.push({ url: realUrl, title, thumb: newsThumb });
      } else if (newsThumb && !seen.has(newsThumb)) {
        seen.add(newsThumb);
        out.push({ url: newsThumb, fallbackUrl: '', title, pageUrl: rawLink, isInstagram: /אינסטגרם|instagram/i.test(title) });
      }
    }

    // משיכת og:image באיכות מלאה מעד 5 כתבות מובילות במקביל (עם fallback לתמונת Bing News)
    const ogResults = await Promise.allSettled(articleUrls.slice(0, 5).map(async art => {
      const og = await extractImagesFromPublicUrl(art.url, 4500);
      if (og.length) {
        return { url: og[0], fallbackUrl: art.thumb, title: art.title, pageUrl: art.url, isInstagram: /אינסטגרם|instagram/i.test(art.title) };
      }
      if (art.thumb) {
        return { url: art.thumb, fallbackUrl: '', title: art.title, pageUrl: art.url, isInstagram: /אינסטגרם|instagram/i.test(art.title) };
      }
      return null;
    }));

    for (const res of ogResults) {
      if (res.status === 'fulfilled' && res.value && res.value.url && !seen.has(res.value.url)) {
        seen.add(res.value.url);
        out.push(res.value);
      }
    }
    // הוספת יתר תמונות ה-News RSS כגיבוי
    for (const art of articleUrls.slice(5)) {
      if (art.thumb && !seen.has(art.thumb)) {
        seen.add(art.thumb);
        out.push({ url: art.thumb, fallbackUrl: '', title: art.title, pageUrl: art.url, isInstagram: /אינסטגרם|instagram/i.test(art.title) });
      }
    }
    return out.slice(0, limit);
  } catch (e) {
    return [];
  }
}

// 3. Bing Images Async עם סינון רלוונטיות קשיח על Metadata (כותרת + כתובת עמוד) — אפס תמונות אקראיות!
async function bingImageUrls(query, { timeoutMs = 8500, limit = 12, subjectTokens = [] } = {}) {
  const q = String(query || '').trim();
  if (!q) return [];
  const u = `https://www.bing.com/images/async?q=${encodeURIComponent(q)}&first=1&count=${Math.min(35, limit + 16)}&mmasync=1&adlt=moderate`;
  try {
    const r = await fetch(u, {
      headers: {
        'User-Agent': BROWSER_UA,
        'Accept': 'text/html,application/xhtml+xml,*/*;q=0.8',
        'Accept-Language': 'en-US,en;q=0.9,he-IL;q=0.8,he;q=0.7',
        'Referer': 'https://www.bing.com/images/search'
      },
      signal: AbortSignal.timeout(timeoutMs)
    });
    if (!r.ok) return [];
    const html = await r.text();
    const out = [];
    const seen = new Set();
    const normTokens = (subjectTokens && subjectTokens.length ? subjectTokens : q.split(/\s+/))
      .map(t => String(t || '').toLowerCase())
      .filter(t => t.length >= 2 && !/^(?:instagram|photo|image|picture)$/i.test(t));

    const metaMatches = [...html.matchAll(/m="(\{[^"]*murl[^"]*\})"/gi)];
    for (const m of metaMatches) {
      try {
        const obj = JSON.parse(decodeHtmlAttr(m[1]));
        const imgUrl = String(obj.murl || '').trim();
        const thumbUrl = String(obj.turl || '').trim();
        const title = String(obj.t || '').trim();
        const purl = String(obj.purl || '').trim();
        if (!/^https?:\/\//i.test(imgUrl) || seen.has(imgUrl)) continue;
        if (LOW_QUALITY_HOST_RE.test(imgUrl) || BLOCKED_DIRECT_CDN_RE.test(imgUrl)) continue;

        // סינון רלוונטיות קשיח: התמונה חייבת להתאים לנושא בכותרת או בכתובת!
        if (normTokens.length) {
          const hay = `${title} ${purl} ${imgUrl}`.toLowerCase();
          if (!normTokens.some(tk => hay.includes(tk))) continue;
        }
        seen.add(imgUrl);
        out.push({ url: imgUrl, fallbackUrl: thumbUrl, title, pageUrl: purl, isInstagram: /instagram\.com/i.test(purl) });
        if (out.length >= limit) break;
      } catch (e) {}
    }
    return out;
  } catch (e) {
    return [];
  }
}

// 4. שאיבת תמונות מדף ציבורי ישיר (פוסט אינסטגרם, טלגרם או כל כתבה/אתר)
async function extractImagesFromPublicUrl(rawUrl, timeoutMs = 8000) {
  const target = String(rawUrl || '').trim();
  if (!/^https?:\/\//i.test(target)) return [];
  try {
    let fetchTarget = target;
    if (/^https?:\/\/(?:www\.)?t\.me\/[a-zA-Z0-9_]+\/\d+/i.test(target) && !target.includes('embed=')) {
      fetchTarget = `${target.replace(/\?.*$/, '')}?embed=1&single=1`;
    }
    const r = await fetch(fetchTarget, {
      headers: {
        'User-Agent': BROWSER_UA,
        'Accept': 'text/html,application/xhtml+xml,*/*;q=0.8',
        'Accept-Language': 'he-IL,he;q=0.9,en;q=0.8'
      },
      redirect: 'follow',
      signal: AbortSignal.timeout(timeoutMs)
    });
    if (!r.ok) return [];
    const ct = String(r.headers.get('content-type') || '').toLowerCase();
    if (ct.startsWith('image/')) return [target];
    const html = (await r.text()).slice(0, 1200000);
    const urls = [];
    const seen = new Set();
    const add = u => {
      const clean = decodeHtmlAttr(u).trim();
      if (!/^https?:\/\//i.test(clean) || seen.has(clean) || LOW_QUALITY_HOST_RE.test(clean) || BLOCKED_DIRECT_CDN_RE.test(clean)) return;
      seen.add(clean);
      urls.push(clean);
    };

    const metaPatterns = [
      /<meta[^>]+(?:property|name)=["'](?:og:image|og:image:secure_url|twitter:image|twitter:image:src)["'][^>]+content=["'](https?:\/\/[^"']+)["']/gi,
      /<meta[^>]+content=["'](https?:\/\/[^"']+)["'][^>]+(?:property|name)=["'](?:og:image|og:image:secure_url|twitter:image)["']/gi,
      /tgme_widget_message_photo_wrap[\s\S]{0,400}?background-image:url\(['"]?(https?:\/\/[^'")\s]+)['"]?\)/gi,
      /"display_url"\s*:\s*"(https?:[^"]+)"/gi,
      /<img[^>]+(?:src|data-src)=["'](https?:\/\/[^"']+\.(?:jpg|jpeg|png|webp)(?:\?[^"']*)?)["']/gi
    ];
    for (const re of metaPatterns) {
      let m;
      while ((m = re.exec(html)) !== null) {
        add(m[1]);
        if (urls.length >= 12) break;
      }
    }
    return urls.slice(0, 10);
  } catch (e) {
    return [];
  }
}

// 5. גלריית ויקיפדיה מלאה (עברית + אנגלית) + ויקישיתוף
async function wikimediaAndWikiImageUrls(query, { timeoutMs = 8500, limit = 10, hebrew = false, wikiTitleHe = '', wikiTitleEn = '' } = {}) {
  const q = String(query || '').trim();
  if (!q && !wikiTitleHe && !wikiTitleEn) return [];
  const results = [];
  const seen = new Set();
  const add = u => {
    if (u && /^https?:\/\//i.test(u) && !LOW_QUALITY_HOST_RE.test(u) && !/commons-logo|wikiquote|signature|flag_of|ambox|padlock|edit-clear|question_book/i.test(u) && !seen.has(u)) {
      seen.add(u);
      results.push(u);
    }
  };

  const tasks = [];
  const fetchGallery = (lang, title) => {
    if (!title) return;
    const u = `https://${lang}.wikipedia.org/w/api.php?action=query&format=json&titles=${encodeURIComponent(title)}&generator=images&gimlimit=15&prop=imageinfo&iiprop=url|mime|size&iiurlwidth=1400`;
    tasks.push(fetch(u, { headers: { 'User-Agent': WIKI_UA, Accept: 'application/json' }, signal: AbortSignal.timeout(timeoutMs) })
      .then(r => r.ok ? r.json() : null)
      .then(j => {
        for (const p of Object.values((j && j.query && j.query.pages) || {})) {
          const info = (p.imageinfo || [])[0];
          if (info && /^image\/(jpeg|png|webp)$/i.test(info.mime || '') && (info.width || 0) >= 350) {
            add(info.thumburl || info.url);
          }
        }
      }).catch(() => {}));
  };

  if (wikiTitleHe) fetchGallery('he', wikiTitleHe);
  if (wikiTitleEn) fetchGallery('en', wikiTitleEn);

  if (hebrew && q && /[א-ת]/.test(q)) {
    const hu = `https://he.wikipedia.org/w/api.php?action=query&format=json&generator=search&gsrsearch=${encodeURIComponent(q)}&gsrlimit=5&prop=pageimages&piprop=original|thumbnail&pithumbsize=1400`;
    tasks.push(fetch(hu, { headers: { 'User-Agent': WIKI_UA, Accept: 'application/json' }, signal: AbortSignal.timeout(timeoutMs) })
      .then(r => r.ok ? r.json() : null)
      .then(j => {
        for (const p of Object.values((j && j.query && j.query.pages) || {})) {
          add((p.original && p.original.source) || (p.thumbnail && p.thumbnail.source));
        }
      }).catch(() => {}));
  }
  if (q) {
    const cu = new URL('https://commons.wikimedia.org/w/api.php');
    cu.search = new URLSearchParams({
      action: 'query', format: 'json', generator: 'search', gsrsearch: `filetype:bitmap ${q}`,
      gsrnamespace: '6', gsrlimit: String(limit), prop: 'imageinfo', iiprop: 'url|mime', iiurlwidth: '1600'
    }).toString();
    tasks.push(fetch(cu.toString(), { headers: { 'User-Agent': WIKI_UA, Accept: 'application/json' }, signal: AbortSignal.timeout(timeoutMs) })
      .then(r => r.ok ? r.json() : null)
      .then(j => {
        const pages = Object.values((j && j.query && j.query.pages) || {}).sort((a, b) => (a.index || 0) - (b.index || 0));
        for (const p of pages) {
          const info = (p.imageinfo || [])[0];
          if (info && /^image\/(jpeg|png|webp)$/i.test(info.mime || '')) add(info.thumburl || info.url);
        }
      }).catch(() => {}));
  }

  await Promise.allSettled(tasks);
  return results.slice(0, limit);
}

// 6. Flickr Public Feed
async function flickrPublicImageUrls(query, { timeoutMs = 7000, limit = 8 } = {}) {
  const tags = String(query || '').trim().split(/\s+/).filter(w => w.length >= 2).slice(0, 4).join(',');
  if (!tags) return [];
  try {
    const r = await fetch(`https://www.flickr.com/services/feeds/photos_public.gne?tags=${encodeURIComponent(tags)}&tagmode=all&format=json&nojsoncallback=1`, {
      headers: { 'User-Agent': BROWSER_UA, Accept: 'application/json' },
      signal: AbortSignal.timeout(timeoutMs)
    });
    if (!r.ok) return [];
    const j = await r.json().catch(() => null);
    return ((j && j.items) || [])
      .map(it => it && it.media && it.media.m ? String(it.media.m).replace(/_m\.(jpg|jpeg|png)$/i, '_b.$1') : '')
      .filter(u => /^https?:\/\//i.test(u))
      .slice(0, limit);
  } catch (e) {
    return [];
  }
}

// 7. Openverse API
async function openverseImageUrls(query, { timeoutMs = 7500, limit = 8 } = {}) {
  const q = String(query || '').trim();
  if (!q) return [];
  try {
    const r = await fetch(`https://api.openverse.org/v1/images/?q=${encodeURIComponent(q)}&page_size=${limit}&mature=false`, {
      headers: { 'User-Agent': WIKI_UA, Accept: 'application/json' },
      signal: AbortSignal.timeout(timeoutMs)
    });
    if (!r.ok) return [];
    const j = await r.json().catch(() => null);
    return ((j && j.results) || []).map(it => it && it.url).filter(u => typeof u === 'string' && /^https?:\/\//i.test(u)).slice(0, limit);
  } catch (e) {
    return [];
  }
}

// חילוץ שם קובץ מקורי מתוך URL התמונה או כותרת הפוסט/כתבה (במקום found_image_1.jpg גנרי)
function extractOriginalImageFilename(url, title = '', fallbackSubject = 'image', idx = 0, ext = 'jpg', usedNames = null) {
  const cleanExt = String(ext || 'jpg').replace(/^\.+/, '').toLowerCase() || 'jpg';
  const sanitize = (raw) => String(raw || '')
    .replace(/\.[^.\/]{2,5}$/, '')
    .replace(/[\\/:*?"<>|\r\n\t]+/g, ' ')
    .replace(/\s+/g, '_')
    .replace(/^[_.\-]+|[_.\-]+$/g, '')
    .slice(0, 72);

  let chosenBase = '';

  // 1. מנסה לחלץ את שם הקובץ המקורי האמיתי מתוך ה-URL (למשל Noa_Kirel_Eurovision_2023.jpg)
  try {
    const u = new URL(String(url || ''));
    const seg = decodeURIComponent((u.pathname || '').split('/').filter(Boolean).pop() || '');
    const stripped = seg.replace(/\.(?:jpe?g|png|webp|gif|avif)$/i, '').trim();
    // מתעלם משמות CDN אקראיים/גנריים כמו OIP.abc, th, image, photo, 123456789_n, hash-32-chars
    const isOpaqueHash = !stripped ||
      stripped.length < 4 ||
      /^(?:th|img|image|photo|pic|media|file|thumb|thumbnail|default|unnamed|download|oip\.[a-z0-9_-]+)$/i.test(stripped) ||
      /^[0-9_\-x]+$/.test(stripped) ||
      /^[0-9a-f]{16,}$/i.test(stripped) ||
      /^\d{6,}_[0-9a-f_]+_n$/i.test(stripped) ||
      /^[A-Za-z0-9_-]{24,}$/.test(stripped) && !/[-_ ]/.test(stripped);
    if (!isOpaqueHash) {
      chosenBase = sanitize(stripped);
    }
  } catch (e) {}

  // 2. אם ה-URL הוא CDN hash (כמו אינסטגרם/Bing), מפיק שם קובץ מקורי קריא מכותרת הפוסט/כתבה!
  if (!chosenBase && title) {
    const cleanTitle = String(title)
      .replace(/\s*[-|•·–—]\s*(?:Instagram|אינסטגרם|Walla|Ynet|Mako|N12|Wikipedia|ויקיפדיה).*$/i, '')
      .replace(/https?:\/\/\S+/g, '')
      .trim();
    if (cleanTitle.length >= 3) chosenBase = sanitize(cleanTitle);
  }

  // 3. חלופה נקייה מבוססת נושא החיפוש
  if (!chosenBase) {
    chosenBase = sanitize(fallbackSubject) || 'image';
  }

  let finalName = `${chosenBase}.${cleanExt}`;
  if (usedNames instanceof Set) {
    let n = 2;
    while (usedNames.has(finalName.toLowerCase())) {
      finalName = `${chosenBase}_${n}.${cleanExt}`;
      n++;
    }
    usedNames.add(finalName.toLowerCase());
  }
  return finalName;
}

// מנוע חיפוש תמונות מאוחד רב-מקורות עם Wikidata + מפה ישראלית + אינסטגרם באנגלית + תמיכה בכמות גדולה (עד 40+ תמונות)
async function searchWebImagesMultiEngine({
  query,
  queryEnglish = '',
  instagramHandle = '',
  sourceUrl = '',
  preferInstagram = false,
  webSearchFn = null,
  limit = 16
}) {
  const targetPool = Math.min(80, Math.max(20, limit * 2));
  const distilled = distillImageSubject(query, queryEnglish, instagramHandle);
  const isIg = Boolean(preferInstagram || distilled.isInstagram);

  // שלב 0: זיהוי ישות (מילון ישראלי + Wikidata P2003 + גיבוי חיפוש) לקבלת שם באנגלית ו-@handle באנגלית באינסטגרם!
  // (שמות משתמש באינסטגרם הם תמיד באנגלית ASCII בלבד!)
  try {
    const { resolveSocialHandles } = require('./deepMediaSearch');
    const resolved = await resolveSocialHandles(distilled.subjectHe || distilled.subjectEn, {
      webSearchFn: isIg ? webSearchFn : null,
      needInstagram: isIg
    }).catch(() => null);
    if (resolved) {
      if (resolved.enName && (!distilled.subjectEn || /[א-ת]/.test(distilled.subjectEn))) distilled.subjectEn = resolved.enName;
      if (resolved.instagramHandle && !distilled.explicitHandle) distilled.handle = resolved.instagramHandle;
      if (resolved.wikiTitleHe) distilled.wikiTitleHe = resolved.wikiTitleHe;
      if (resolved.wikiTitleEn) distilled.wikiTitleEn = resolved.wikiTitleEn;
    }
  } catch (e) {}

  if (!distilled.wikiTitleHe && !distilled.handle) {
    const wd = await lookupWikidataEntity(distilled.subjectHe || distilled.subjectEn).catch(() => null);
    if (wd) {
      if (wd.enLabel && (!distilled.subjectEn || /[א-ת]/.test(distilled.subjectEn))) distilled.subjectEn = wd.enLabel;
      if (wd.igHandle && !distilled.explicitHandle) distilled.handle = wd.igHandle;
      distilled.wikiTitleHe = wd.heWikiTitle || '';
      distilled.wikiTitleEn = wd.enWikiTitle || '';
    }
  }

  // אימות נוסף: handle באינסטגרם חייב להיות ASCII בלבד (אחרת מתעלמים ומחפשים לפי שם)
  if (distilled.handle && !/^[a-zA-Z0-9._]{2,32}$/.test(distilled.handle)) {
    distilled.handle = '';
  }

  const subjectTokens = [
    ...distilled.subjectHe.split(/\s+/),
    ...distilled.subjectEn.split(/\s+/),
    distilled.handle
  ].filter(w => w && w.length >= 2);

  const items = [];
  const sourcesUsed = [];
  const seen = new Set();

  const pushItems = (list, srcName) => {
    let added = 0;
    for (const entry of (list || [])) {
      const url = typeof entry === 'string' ? entry : (entry && entry.url);
      if (!url || seen.has(url) || !/^https?:\/\//i.test(url)) continue;
      if (LOW_QUALITY_HOST_RE.test(url) || BLOCKED_DIRECT_CDN_RE.test(url)) continue;
      seen.add(url);
      items.push(typeof entry === 'string' ? { url, fallbackUrl: '', title: '', pageUrl: '', isInstagram: false } : entry);
      added++;
    }
    if (added > 0 && srcName && !sourcesUsed.includes(srcName)) sourcesUsed.push(srcName);
  };

  // 1. קישור ישיר אם סופק
  const urlInQuery = sourceUrl || (/(https?:\/\/[^\s]+)/i.exec(distilled.original) || [])[1] || '';
  if (urlInQuery) {
    const direct = await extractImagesFromPublicUrl(urlInQuery);
    pushItems(direct, 'חילוץ ישיר מהקישור');
  }

  // 2. DuckDuckGo מדורג — משיכת עד 50+ מועמדים בעזרת שאילתות מדויקות (עם @handle באנגלית לאינסטגרם!)
  const runDdgChain = async () => {
    const collected = [];
    const ddgQueries = [];
    const perQueryLim = Math.min(45, Math.max(18, Math.ceil(targetPool * 0.75)));
    if (isIg) {
      if (distilled.handle) ddgQueries.push({ q: `site:instagram.com ${distilled.handle}`, igOnly: true, locale: 'il-he', src: `Instagram (@${distilled.handle})` });
      if (distilled.subjectHe) ddgQueries.push({ q: `${distilled.subjectHe} אינסטגרם`, igOnly: false, locale: 'il-he', src: 'תמונות אינסטגרם (עברית)' });
      if (distilled.subjectEn) ddgQueries.push({ q: `site:instagram.com "${distilled.subjectEn}"`, igOnly: true, locale: 'wt-wt', src: 'Instagram (English)' });
    } else {
      if (distilled.subjectHe) ddgQueries.push({ q: distilled.subjectHe, igOnly: false, locale: 'il-he', src: 'DuckDuckGo Images (עברית)' });
      if (distilled.subjectEn && distilled.subjectEn.toLowerCase() !== distilled.subjectHe.toLowerCase()) {
        ddgQueries.push({ q: distilled.subjectEn, igOnly: false, locale: 'wt-wt', src: 'DuckDuckGo Images (English)' });
      }
    }
    for (let i = 0; i < ddgQueries.length; i++) {
      if (i > 0) await new Promise(r => setTimeout(r, 380));
      const spec = ddgQueries[i];
      const res = await ddgImageSearch(spec.q, { limit: perQueryLim, locale: spec.locale, instagramOnly: spec.igOnly, subjectTokens });
      if (res.length) collected.push({ prio: i + 1, src: spec.src, list: res });
      if (collected.reduce((sum, c) => sum + c.list.length, 0) >= targetPool) break;
    }
    return collected;
  };

  // 3. מקורות מקבילים אמינים ללא חסימות (מותאמים לכמות המבוקשת):
  const newsQuery = isIg
    ? `${distilled.subjectHe || distilled.subjectEn} אינסטגרם`
    : (distilled.subjectHe || distilled.subjectEn);

  const parallelJobs = [
    runDdgChain(),
    bingNewsAndMediaImages(newsQuery, { limit: Math.min(18, Math.max(10, Math.ceil(limit * 0.6))), mkt: /[א-ת]/.test(newsQuery) ? 'he-IL' : 'en-US' })
      .then(r => [{ prio: 3, src: isIg ? 'תמונות אינסטגרם ותקשורת' : 'תמונות מהרשת והתקשורת', list: r }]),
    wikimediaAndWikiImageUrls(distilled.subjectEn || distilled.subjectHe, {
      hebrew: true,
      wikiTitleHe: distilled.wikiTitleHe || '',
      wikiTitleEn: distilled.wikiTitleEn || '',
      limit: Math.min(20, Math.max(10, Math.ceil(limit * 0.5)))
    }).then(r => [{ prio: 5, src: 'ויקיפדיה וויקישיתוף', list: r }])
  ];

  if (distilled.subjectEn) {
    parallelJobs.push(
      bingImageUrls(isIg ? `${distilled.subjectEn} instagram` : distilled.subjectEn, { limit: Math.min(28, Math.max(12, limit)), subjectTokens })
        .then(r => [{ prio: 4, src: 'Bing Images', list: r }])
    );
    if (!isIg) {
      parallelJobs.push(
        openverseImageUrls(distilled.subjectEn, { limit: Math.min(18, Math.max(8, Math.ceil(limit * 0.5))) })
          .then(r => [{ prio: 6, src: 'Openverse', list: r }])
      );
      parallelJobs.push(
        flickrPublicImageUrls(distilled.subjectEn, { limit: Math.min(16, Math.max(8, Math.ceil(limit * 0.5))) })
          .then(r => [{ prio: 7, src: 'Flickr', list: r }])
      );
    }
  }

  const settled = await Promise.allSettled(parallelJobs);
  const buckets = [];
  for (const s of settled) {
    if (s.status === 'fulfilled' && Array.isArray(s.value)) {
      for (const b of s.value) if (b && Array.isArray(b.list) && b.list.length) buckets.push(b);
    }
  }
  buckets.sort((a, b) => a.prio - b.prio);
  for (const b of buckets) pushItems(b.list, b.src);

  const finalItems = items.slice(0, Math.max(limit, 30));
  return {
    urls: finalItems.map(x => x.url),
    items: finalItems,
    sources: sourcesUsed,
    distilled
  };
}

module.exports = {
  WIKI_UA,
  distillImageSubject,
  extractOriginalImageFilename,
  lookupWikidataEntity,
  ddgImageSearch,
  bingNewsAndMediaImages,
  bingImageUrls,
  extractImagesFromPublicUrl,
  flickrPublicImageUrls,
  openverseImageUrls,
  wikimediaAndWikiImageUrls,
  searchWebImagesMultiEngine
};
