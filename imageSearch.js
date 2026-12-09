// ============================================================================
// מנוע חיפוש תמונות משודרג ללא חשבונות חדשים (חלופה מלאה לגוגל Custom Search)
// מקורות: Bing Images Async, שאיבה מדפים ציבוריים/אינסטגרם/טלגרם, Flickr ציבורי,
// Openverse, ויקישיתוף/ויקיפדיה עברית (עם User-Agent תקני), וגיבוי גוגל אם פעיל
// ============================================================================

const BROWSER_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const WIKI_UA = 'KavAI-Agentic/5.2 (https://fon-lhp3.onrender.com; image-search)';

const LOW_QUALITY_HOST_RE = /(?:favicon|icon|dreamstime|shutterstock|istockphoto|123rf|gettyimages|depositphotos|vecteezy|clipart|logo)/i;

function decodeHtmlAttr(s) {
  return String(s || '')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&#039;/g, "'")
    .replace(/\\u0026/g, '&')
    .replace(/\\\//g, '/');
}

// 1. Bing Images Async (עובד בחינם ללא מפתח, כולל שאילתות site:instagram.com ואינדקס רשת רחב)
async function bingImageUrls(query, { timeoutMs = 9500, limit = 16 } = {}) {
  const q = String(query || '').trim();
  if (!q) return [];
  const u = `https://www.bing.com/images/async?q=${encodeURIComponent(q)}&first=1&count=${Math.min(25, limit + 8)}&mmasync=1&adlt=moderate`;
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
    const patterns = [
      /murl&quot;:&quot;(https?:\/\/[^&]+?)&quot;/g,
      /"murl":"(https?:\/\/[^"]+)"/g
    ];
    for (const re of patterns) {
      let m;
      while ((m = re.exec(html)) !== null) {
        const imgUrl = decodeHtmlAttr(m[1]).trim();
        if (!/^https?:\/\//i.test(imgUrl) || seen.has(imgUrl)) continue;
        seen.add(imgUrl);
        out.push(imgUrl);
        if (out.length >= limit * 2) break;
      }
    }
    // תעדוף תמונות נקיות על פני אייקונים/תמונות סטוק עם סימני מים
    const clean = out.filter(u => !LOW_QUALITY_HOST_RE.test(u));
    const rest = out.filter(u => LOW_QUALITY_HOST_RE.test(u));
    return [...clean, ...rest].slice(0, limit);
  } catch (e) {
    return [];
  }
}

// 2. שאיבת תמונות מדף ציבורי ישיר (כולל פוסט אינסטגרם ציבורי, פוסט טלגרם ציבורי או כל אתר)
async function extractImagesFromPublicUrl(rawUrl, timeoutMs = 9000) {
  const target = String(rawUrl || '').trim();
  if (!/^https?:\/\//i.test(target)) return [];
  try {
    // תמיכה בפוסט טלגרם ציבורי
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
    const html = (await r.text()).slice(0, 1500000);
    const urls = [];
    const seen = new Set();
    const add = u => {
      const clean = decodeHtmlAttr(u).trim();
      if (!/^https?:\/\//i.test(clean) || seen.has(clean) || /\.svg(\?|$)/i.test(clean)) return;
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
        if (urls.length >= 16) break;
      }
    }
    return urls.filter(u => !/sprite|favicon|emoji|pixel|1x1/i.test(u)).slice(0, 12);
  } catch (e) {
    return [];
  }
}

// 3. Flickr Public Feed (ללא מפתח, משודרג אוטומטית לרזולוציה גבוהה _b.jpg)
async function flickrPublicImageUrls(query, { timeoutMs = 8000, limit = 12 } = {}) {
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

// 4. Openverse API (קטלוג CC עצום, חינמי ללא מפתח)
async function openverseImageUrls(query, { timeoutMs = 9000, limit = 12 } = {}) {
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

// 5. ויקיפדיה עברית + ויקישיתוף (עם User-Agent תקני לפי מדיניות ויקימדיה למניעת 429)
async function wikimediaAndWikiImageUrls(query, { timeoutMs = 9000, limit = 12, hebrew = false } = {}) {
  const q = String(query || '').trim();
  if (!q) return [];
  const results = [];
  const seen = new Set();
  const add = u => { if (u && /^https?:\/\//i.test(u) && !seen.has(u)) { seen.add(u); results.push(u); } };

  const tasks = [];
  if (hebrew && /[א-ת]/.test(q)) {
    const hu = `https://he.wikipedia.org/w/api.php?action=query&format=json&generator=search&gsrsearch=${encodeURIComponent(q)}&gsrlimit=8&prop=pageimages&piprop=original|thumbnail&pithumbsize=1600`;
    tasks.push(fetch(hu, { headers: { 'User-Agent': WIKI_UA, Accept: 'application/json' }, signal: AbortSignal.timeout(timeoutMs) })
      .then(r => r.ok ? r.json() : null)
      .then(j => {
        for (const p of Object.values((j && j.query && j.query.pages) || {})) {
          add((p.original && p.original.source) || (p.thumbnail && p.thumbnail.source));
        }
      }).catch(() => {}));
  }
  const cu = new URL('https://commons.wikimedia.org/w/api.php');
  cu.search = new URLSearchParams({
    action: 'query', format: 'json', generator: 'search', gsrsearch: `filetype:bitmap ${q}`,
    gsrnamespace: '6', gsrlimit: String(limit), prop: 'imageinfo', iiprop: 'url|mime', iiurlwidth: '2000'
  }).toString();
  tasks.push(fetch(cu.toString(), { headers: { 'User-Agent': WIKI_UA, Accept: 'application/json' }, signal: AbortSignal.timeout(timeoutMs) })
    .then(r => r.ok ? r.json() : null)
    .then(j => {
      const pages = Object.values((j && j.query && j.query.pages) || {}).sort((a, b) => (a.index || 0) - (b.index || 0));
      for (const p of pages) {
        const info = (p.imageinfo || [])[0];
        add(info && (info.thumburl || info.url));
      }
    }).catch(() => {}));

  await Promise.allSettled(tasks);
  return results.slice(0, limit);
}

// מנוע חיפוש תמונות מאוחד רב-מקורות (ללא חשבונות חדשים!)
async function searchWebImagesMultiEngine({
  query,
  queryEnglish = '',
  sourceUrl = '',
  preferInstagram = false,
  limit = 14
}) {
  const q = String(query || '').trim();
  const en = String(queryEnglish || '').trim() || (!/[א-ת]/.test(q) ? q : '');
  const urls = [];
  const sourcesUsed = [];
  const seen = new Set();

  const pushUrls = (list, srcName) => {
    let added = 0;
    for (const u of (list || [])) {
      if (!u || seen.has(u) || !/^https?:\/\//i.test(u)) continue;
      seen.add(u);
      urls.push(u);
      added++;
    }
    if (added > 0 && srcName && !sourcesUsed.includes(srcName)) sourcesUsed.push(srcName);
  };

  // 1. אם סופק קישור ישיר (אינסטגרם/טלגרם/אתר) — שואבים ממנו קודם כל
  const urlInQuery = sourceUrl || (/(https?:\/\/[^\s]+)/i.exec(q) || [])[1] || '';
  if (urlInQuery) {
    const direct = await extractImagesFromPublicUrl(urlInQuery);
    pushUrls(direct, 'חילוץ ישיר מהקישור');
  }

  // 2. אם ביקשו תמונות מאינסטגרם / פרופיל חברתי — חיפוש ממוקד ב-Bing + עמוד ציבורי אם רלוונטי
  const isIg = preferInstagram || /אינסטגרם|instagram|אינסטה|insta/i.test(q);
  const cleanSubject = q.replace(/תמונות\s*(?:מ|של)?|אינסטגרם|instagram|אינסטה/gi, '').trim() || q;
  const cleanEn = en.replace(/instagram|photos?|images?|pictures?/gi, '').trim() || en || cleanSubject;

  const jobs = [];
  if (isIg) {
    const igTerm = cleanEn || cleanSubject;
    jobs.push(bingImageUrls(`site:instagram.com ${igTerm}`, { limit: 12 }).then(r => ({ src: 'Bing (Instagram)', list: r })));
    jobs.push(bingImageUrls(`${igTerm} instagram photo`, { limit: 12 }).then(r => ({ src: 'Bing Images', list: r })));
  } else {
    if (cleanEn) jobs.push(bingImageUrls(cleanEn, { limit: 14 }).then(r => ({ src: 'Bing Images', list: r })));
    if (q && q !== cleanEn) jobs.push(bingImageUrls(q, { limit: 10 }).then(r => ({ src: 'Bing Images', list: r })));
  }

  jobs.push(wikimediaAndWikiImageUrls(q, { hebrew: true, limit: 10 }).then(r => ({ src: 'ויקיפדיה וויקישיתוף', list: r })));
  if (cleanEn) {
    jobs.push(openverseImageUrls(cleanEn, { limit: 10 }).then(r => ({ src: 'Openverse', list: r })));
    jobs.push(flickrPublicImageUrls(cleanEn, { limit: 10 }).then(r => ({ src: 'Flickr', list: r })));
    if (cleanEn !== q) {
      jobs.push(wikimediaAndWikiImageUrls(cleanEn, { hebrew: false, limit: 8 }).then(r => ({ src: 'ויקישיתוף', list: r })));
    }
  }

  const settled = await Promise.allSettled(jobs);
  for (const s of settled) {
    if (s.status === 'fulfilled' && s.value) pushUrls(s.value.list, s.value.src);
  }

  // סידור חכם: תמונות נקיות תחילה
  const cleanList = urls.filter(u => !LOW_QUALITY_HOST_RE.test(u));
  const restList = urls.filter(u => LOW_QUALITY_HOST_RE.test(u));
  return {
    urls: [...cleanList, ...restList].slice(0, Math.max(limit, 18)),
    sources: sourcesUsed
  };
}

module.exports = {
  bingImageUrls,
  extractImagesFromPublicUrl,
  flickrPublicImageUrls,
  openverseImageUrls,
  wikimediaAndWikiImageUrls,
  searchWebImagesMultiEngine
};
