// ============================================================================
// מודול מורחב v7.0.0:
// 1. חיפוש ושאיבת וידאו + פוסט מקורי מ-TikTok, X (Twitter), Facebook + קרוסלות
// 2. חילוץ אודיו קל ב-ffmpeg ל-/tmp + תמלול חינמי (Groq Whisper) לסיכום סרטונים לפי בקשה
// 3. אריזת HTML אופליין ב-Base64 (SingleFile) + סורק אתר רב-עמודי ל-ZIP
// 4. בניית אינדקס אלבום HTML מעוצב מימין לשמאל להורדות מרובות
// ============================================================================
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const { execFile } = require('child_process');
const { promisify } = require('util');

const execFileP = promisify(execFile);
const BROWSER_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36';

function escHtml(s) {
  return String(s || '').replace(/[<>&"]/g, c => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' }[c]));
}

function decodeEntities(str) {
  return String(str || '')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;|&#039;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ');
}

function cleanSocialTopicQuery(raw) {
  let s = String(raw || '')
    .replace(/(?<![א-תa-zA-Z])(?:תוריד|תמשוך|משוך|תמצא|תחפש|חפש|שלח|לי|סרטונים|סרטון|וידאו|קליפים|קליפ|רילס|ריל|אחרונים|האחרונים|מטיקטוק|בטיקטוק|טיקטוק|מטוויטר|בטוויטר|טוויטר|מפייסבוק|בפייסבוק|פייסבוק|tiktok|twitter|facebook|עם\s+הפוסט(?:ים)?|למייל|\d+)(?![א-תa-zA-Z])/gi, ' ')
    .replace(/[?"'״׳,!.:;]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  for (let i = 0; i < 3; i++) {
    s = s.replace(/^(?:על|של|את|עם|לגבי|בנושא|אודות)\s+/i, '').trim();
  }
  return s;
}

// ============================================================================
// 1. חילוץ מטא-דאטה, פוסט מקורי וקישורי מדיה (כולל קרוסלה!) מ-X/Twitter, TikTok, Facebook
// ============================================================================
async function extractSocialVideoMeta(url, timeoutMs = 8500) {
  const cleanUrl = String(url || '').trim();
  if (!/^https?:\/\//i.test(cleanUrl)) return null;

  // A. X / Twitter -> api.vxtwitter.com / api.fxtwitter.com (מחזיר טקסט ציוץ מלא + כל הווידאו והתמונות בקרוסלה!)
  const twM = /(?:twitter\.com|x\.com)\/([a-zA-Z0-9_]{1,32})\/status\/(\d+)/i.exec(cleanUrl);
  if (twM) {
    const user = twM[1];
    const id = twM[2];
    for (const apiUrl of [`https://api.vxtwitter.com/${user}/status/${id}`, `https://api.fxtwitter.com/${user}/status/${id}`]) {
      try {
        const r = await fetch(apiUrl, { headers: { 'User-Agent': BROWSER_UA, Accept: 'application/json' }, signal: AbortSignal.timeout(timeoutMs) });
        if (!r.ok) continue;
        const j = await r.json().catch(() => null);
        if (!j) continue;
        // vxtwitter format
        if (j.text !== undefined || Array.isArray(j.media_extended)) {
          const media = Array.isArray(j.media_extended) ? j.media_extended : [];
          const videos = media.filter(m => m && (m.type === 'video' || m.type === 'gif') && m.url).map(m => m.url);
          const photos = media.filter(m => m && m.type === 'image' && m.url).map(m => m.url);
          return {
            platform: 'twitter',
            author: j.user_screen_name ? `@${j.user_screen_name}` : `@${user}`,
            authorName: j.user_name || user,
            postText: String(j.text || '').trim().slice(0, 2500),
            dateStr: String(j.date || ''),
            videoUrl: videos[0] || '',
            allVideoUrls: videos,
            allPhotoUrls: photos,
            pageUrl: `https://x.com/${j.user_screen_name || user}/status/${id}`
          };
        }
        // fxtwitter format
        if (j.tweet) {
          const tw = j.tweet;
          const vids = ((tw.media && tw.media.videos) || []).map(v => v.url).filter(Boolean);
          const imgs = ((tw.media && tw.media.photos) || []).map(p => p.url).filter(Boolean);
          return {
            platform: 'twitter',
            author: tw.author && tw.author.screen_name ? `@${tw.author.screen_name}` : `@${user}`,
            authorName: (tw.author && tw.author.name) || user,
            postText: String(tw.text || '').trim().slice(0, 2500),
            dateStr: String(tw.created_at || ''),
            videoUrl: vids[0] || '',
            allVideoUrls: vids,
            allPhotoUrls: imgs,
            pageUrl: tw.url || `https://x.com/${user}/status/${id}`
          };
        }
      } catch (e) {}
    }
  }

  // B. TikTok -> oEmbed ציבורי (מחזיר את הכיתוב המלא של הסרטון + שם היוצר!)
  if (/tiktok\.com\//i.test(cleanUrl)) {
    try {
      const r = await fetch(`https://www.tiktok.com/oembed?url=${encodeURIComponent(cleanUrl)}`, {
        headers: { 'User-Agent': BROWSER_UA, Accept: 'application/json' },
        signal: AbortSignal.timeout(timeoutMs)
      });
      if (r.ok) {
        const j = await r.json().catch(() => null);
        if (j && (j.title || j.author_name)) {
          return {
            platform: 'tiktok',
            author: j.author_unique_id ? `@${j.author_unique_id}` : (j.author_name || ''),
            authorName: j.author_name || '',
            postText: String(j.title || '').trim().slice(0, 2500),
            dateStr: '',
            videoUrl: '',
            allVideoUrls: [],
            allPhotoUrls: j.thumbnail_url ? [j.thumbnail_url] : [],
            pageUrl: cleanUrl
          };
        }
      }
    } catch (e) {}
  }

  // C. Facebook (Reels / Watch / Videos) -> og:description + og:title
  if (/(?:facebook\.com|fb\.watch)\//i.test(cleanUrl)) {
    try {
      const r = await fetch(cleanUrl, {
        redirect: 'follow',
        headers: { 'User-Agent': BROWSER_UA, 'Accept-Language': 'he-IL,he;q=0.9,en;q=0.8' },
        signal: AbortSignal.timeout(timeoutMs)
      });
      if (r.ok) {
        const html = await r.text();
        const ogDesc = /<meta[^>]+property=["']og:description["'][^>]+content=["']([^"']+)["']/i.exec(html)
          || /<meta[^>]+name=["']description["'][^>]+content=["']([^"']+)["']/i.exec(html);
        const ogTitle = /<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']/i.exec(html);
        return {
          platform: 'facebook',
          author: ogTitle ? decodeEntities(ogTitle[1]).split('|')[0].trim().slice(0, 80) : 'Facebook',
          authorName: ogTitle ? decodeEntities(ogTitle[1]).trim().slice(0, 100) : '',
          postText: ogDesc ? decodeEntities(ogDesc[1]).trim().slice(0, 2500) : '',
          dateStr: '',
          videoUrl: '',
          allVideoUrls: [],
          allPhotoUrls: [],
          pageUrl: r.url || cleanUrl
        };
      }
    } catch (e) {}
  }

  return null;
}

// חיפוש כללי של סרטונים ב-TikTok, X (Twitter) או Facebook לפי נושא/שם
async function searchSocialPlatformVideos({ platform = 'tiktok', query = '', limit = 5, webSearchFn = null } = {}) {
  const plat = String(platform || '').toLowerCase();
  const rawQ = String(query || '').trim();
  const cleanTopic = cleanSocialTopicQuery(rawQ) || rawQ;
  const items = [];
  const seen = new Set();

  const urlPatterns = {
    tiktok: /https?:\/\/(?:www\.|m\.|vm\.)?tiktok\.com\/(?:@[a-zA-Z0-9_.]+\/video\/\d+|t\/[a-zA-Z0-9]+|[a-zA-Z0-9]{7,14})\/?/gi,
    twitter: /https?:\/\/(?:www\.|mobile\.)?(?:twitter\.com|x\.com)\/([a-zA-Z0-9_]{1,32})\/status\/(\d+)/gi,
    facebook: /https?:\/\/(?:www\.|m\.|web\.)?(?:facebook\.com\/(?:reel\/\d+|watch\/?\?v=\d+|[a-zA-Z0-9_.]+\/videos\/\d+)|fb\.watch\/[a-zA-Z0-9_-]+)\/?/gi
  };
  const pat = urlPatterns[plat];
  if (!pat) return { platform: plat, items: [] };

  const addUrlsFromText = (txt) => {
    const norm = String(txt || '').replace(/\\\//g, '/').replace(/&amp;/g, '&');
    for (const m of norm.matchAll(pat)) {
      const u = m[0].replace(/[.,;:!?"')\]>]+$/, '');
      if (seen.has(u)) continue;
      seen.add(u);
      const label = plat === 'twitter' ? `ציוץ וידאו מ-X (@${m[1] || 'x'})`
        : (plat === 'tiktok' ? `סרטון TikTok (${cleanTopic})` : `סרטון Facebook (${cleanTopic})`);
      items.push({
        url: u,
        platform: plat,
        title: label.slice(0, 100),
        postText: '',
        author: plat === 'twitter' && m[1] ? `@${m[1]}` : ''
      });
    }
  };

  // אם כבר נמסר קישור ישיר
  addUrlsFromText(rawQ);

  // חיפוש דרך webSearchFn (Groq browser_search)
  if (!items.length && typeof webSearchFn === 'function' && cleanTopic) {
    const queries = plat === 'tiktok'
      ? [`site:tiktok.com "${cleanTopic}" video`, `"tiktok.com/@" "${cleanTopic}"`]
      : (plat === 'twitter'
        ? [`site:x.com "${cleanTopic}" status video`, `site:twitter.com "${cleanTopic}" status`]
        : [`site:facebook.com/reel "${cleanTopic}"`, `site:facebook.com/watch "${cleanTopic}"`]);
    for (const sq of queries.slice(0, 2)) {
      try {
        const resTxt = await webSearchFn(sq);
        addUrlsFromText(resTxt);
        if (items.length >= limit) break;
      } catch (e) {}
    }
  }

  // העשרה מקבילה של הטקסט המקורי (במיוחד ל-Twitter/X ששם vxtwitter מחזיר את ה-MP4 הישיר + הציוץ תוך 300ms!)
  const top = items.slice(0, Math.min(limit + 2, 8));
  await Promise.allSettled(top.map(async it => {
    const meta = await extractSocialVideoMeta(it.url, 6500).catch(() => null);
    if (!meta) return;
    if (meta.postText) {
      it.postText = meta.postText;
      const firstLine = meta.postText.split(/\r?\n/)[0].trim();
      if (firstLine.length >= 5) it.title = firstLine.slice(0, 100);
    }
    if (meta.author) it.author = meta.author;
    if (meta.dateStr) it.dateStr = meta.dateStr;
    if (meta.videoUrl) it.directVideoUrl = meta.videoUrl;
    if (meta.allVideoUrls && meta.allVideoUrls.length) it.allVideoUrls = meta.allVideoUrls;
    if (meta.allPhotoUrls && meta.allPhotoUrls.length) it.allPhotoUrls = meta.allPhotoUrls;
  }));

  // ב-Twitter מעדיפים ציוצים שבאמת כוללים וידאו!
  const sorted = plat === 'twitter'
    ? [...top.filter(x => x.directVideoUrl), ...top.filter(x => !x.directVideoUrl)]
    : top;

  return { platform: plat, items: sorted.slice(0, limit) };
}

// ============================================================================
// 2. חילוץ אודיו קל ב-ffmpeg ל-/tmp לצורך תמלול וסיכום סרטונים (ללא לחץ RAM!)
// ============================================================================
async function extractAudioFromMediaFile(ffmpegPath, inputPath, { maxSeconds = 360 } = {}) {
  if (!ffmpegPath || !inputPath) throw new Error('ffmpeg או קובץ קלט חסרים');
  const outPath = path.join(os.tmpdir(), `fon_aud_${crypto.randomBytes(5).toString('hex')}.mp3`);
  await execFileP(ffmpegPath, [
    '-y', '-i', inputPath,
    '-vn', '-t', String(Math.min(600, Math.max(30, maxSeconds))),
    '-ac', '1', '-ar', '16000', '-b:a', '32k',
    '-f', 'mp3', outPath
  ], { timeout: 65000, maxBuffer: 2 * 1024 * 1024 });
  const stat = fs.statSync(outPath);
  if (!stat || stat.size < 1024) {
    fs.rm(outPath, { force: true }, () => {});
    throw new Error('לא נמצא ערוץ שמע תקין בסרטון');
  }
  return outPath;
}

// ============================================================================
// 3. הורדת HTML חכמה (Charset) + אריזת HTML אופליין מלאה ב-Base64 (SingleFile)
// ============================================================================
function sniffHtmlCharset(contentType, rawBuf) {
  const ctM = /charset\s*=\s*["']?([a-zA-Z0-9._-]+)/i.exec(String(contentType || ''));
  const headStr = rawBuf.subarray(0, Math.min(rawBuf.length, 4096)).toString('latin1');
  const metaM = /<meta\b[^>]*charset=["']?\s*([a-zA-Z0-9._-]+)/i.exec(headStr)
    || /<meta\b[^>]*content=["'][^"']*charset=([a-zA-Z0-9._-]+)/i.exec(headStr);
  const raw = String((ctM && ctM[1]) || (metaM && metaM[1]) || 'utf-8').toLowerCase().trim();
  if (/1255|cp1255|hebrew/.test(raw)) return 'windows-1255';
  if (/8859-8/.test(raw)) return 'iso-8859-8-i';
  if (/1252|latin1|8859-1/.test(raw)) return 'windows-1252';
  return 'utf-8';
}

async function fetchHtmlDocumentSmart(url, { timeoutMs = 16000, maxBytes = 5 * 1024 * 1024 } = {}) {
  const r = await fetch(url, {
    redirect: 'follow',
    headers: {
      'User-Agent': BROWSER_UA,
      Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      'Accept-Language': 'he-IL,he;q=0.9,en-US;q=0.8,en;q=0.7',
      'Upgrade-Insecure-Requests': '1'
    },
    signal: AbortSignal.timeout(timeoutMs)
  });
  const ab = await r.arrayBuffer();
  const buf = Buffer.from(ab).subarray(0, maxBytes);
  const ct = r.headers.get('content-type') || '';
  const charset = sniffHtmlCharset(ct, buf);
  let html = '';
  try {
    html = new TextDecoder(charset).decode(buf);
  } catch (e) {
    html = buf.toString('utf8');
  }
  return { ok: r.ok, status: r.status, finalUrl: r.url || url, html, charset, contentType: ct };
}

function sniffImageMime(buf, contentType = '') {
  const ct = String(contentType || '').split(';')[0].trim().toLowerCase();
  if (ct.startsWith('image/')) return ct;
  if (!buf || buf.length < 12) return '';
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4E && buf[3] === 0x47) return 'image/png';
  if (buf[0] === 0xFF && buf[1] === 0xD8 && buf[2] === 0xFF) return 'image/jpeg';
  if (buf.subarray(0, 4).toString('ascii') === 'GIF8') return 'image/gif';
  if (buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP') return 'image/webp';
  const head = buf.subarray(0, 200).toString('utf8').trimStart();
  if (/^<(?:svg|\?xml)/i.test(head)) return 'image/svg+xml';
  if (buf[0] === 0x00 && buf[1] === 0x00 && buf[2] === 0x01 && buf[3] === 0x00) return 'image/x-icon';
  return '';
}

function parseTagAttributes(tagStr) {
  const attrs = {};
  for (const m of String(tagStr || '').matchAll(/([a-zA-Z0-9_:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g)) {
    attrs[m[1].toLowerCase()] = m[2] ?? m[3] ?? m[4] ?? '';
  }
  return attrs;
}

function pickBestSrcFromSrcset(srcsetRaw) {
  const items = String(srcsetRaw || '').split(',').map(part => {
    const tokens = part.trim().split(/\s+/);
    const url = tokens[0] || '';
    const desc = tokens[1] || '';
    const weight = /^\d+w$/i.test(desc) ? parseInt(desc, 10) : (/^\d+(?:\.\d+)?x$/i.test(desc) ? parseFloat(desc) * 1000 : 500);
    return { url, weight };
  }).filter(x => x.url && !/^data:/i.test(x.url));
  if (!items.length) return '';
  items.sort((a, b) => b.weight - a.weight);
  return items[0].url;
}

async function inlineHtmlAssetsBase64(html, baseUrl, {
  maxTotalBytes = 10 * 1024 * 1024,
  maxImages = 30,
  maxCss = 10,
  timeoutMs = 16000,
  localPageMap = null
} = {}) {
  let out = String(html || '');
  if (!out || !baseUrl) return { html: out, inlinedImages: 0, inlinedCss: 0, inlinedFonts: 0, inlinedFavicon: 0, inlinedBytes: 0 };

  const baseTagM = /<base\b[^>]*\bhref=["']([^"']+)["'][^>]*>/i.exec(out);
  let effectiveBase = baseUrl;
  if (baseTagM && baseTagM[1]) {
    try { effectiveBase = new URL(decodeEntities(baseTagM[1]), baseUrl).href; } catch (e) {}
  }
  // הסרת <base> ו-CSP כדי שקישורי אופליין data: וקישורים פנימיים יעבדו בחופשיות
  out = out
    .replace(/<base\b[^>]*>/gi, '')
    .replace(/<meta\b[^>]*http-equiv=["']Content-Security-Policy["'][^>]*>/gi, '');

  if (/<head[^>]*>/i.test(out) && !/<meta\b[^>]*charset=/i.test(out.slice(0, 4000))) {
    out = out.replace(/<head[^>]*>/i, m => `${m}\n<meta charset="utf-8">`);
  }

  const deadline = Date.now() + timeoutMs;
  let usedBytes = 0;
  let inlinedImages = 0;
  let inlinedCss = 0;
  let inlinedFonts = 0;
  let inlinedFavicon = 0;

  const resolveUrl = (rel, relBase = effectiveBase) => {
    try {
      const cleaned = decodeEntities(String(rel || '')).trim();
      if (!cleaned || /^(?:javascript:|mailto:|tel:|#|blob:)/i.test(cleaned)) return '';
      return new URL(cleaned, relBase).href;
    } catch (e) { return ''; }
  };

  const inlineAssetDataUri = async (absUrl, maxAssetBytes = 350 * 1024, accept = '*/*') => {
    if (!absUrl || !/^https?:\/\//i.test(absUrl)) return null;
    if (Date.now() > deadline || usedBytes >= maxTotalBytes) return null;
    try {
      const r = await fetch(absUrl, {
        headers: { 'User-Agent': BROWSER_UA, Referer: effectiveBase, Accept: accept },
        signal: AbortSignal.timeout(4500)
      });
      if (!r.ok) return null;
      const cl = Number(r.headers.get('content-length') || 0);
      if (cl > maxAssetBytes) return null;
      const buf = Buffer.from(await r.arrayBuffer());
      if (!buf.length || buf.length > maxAssetBytes || usedBytes + buf.length > maxTotalBytes) return null;
      let ct = String(r.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
      if (!ct || ct === 'application/octet-stream') {
        const imgCt = sniffImageMime(buf, '');
        if (imgCt) ct = imgCt;
        else if (/\.woff2(\?|$)/i.test(absUrl)) ct = 'font/woff2';
        else if (/\.woff(\?|$)/i.test(absUrl)) ct = 'font/woff';
        else if (/\.ttf(\?|$)/i.test(absUrl)) ct = 'font/ttf';
        else ct = 'application/octet-stream';
      }
      return { dataUri: `data:${ct};base64,${buf.toString('base64')}`, bytes: buf.length, mime: ct };
    } catch (e) { return null; }
  };

  const inlineCssUrls = async (cssText, cssBaseUrl, allowFontInline = true) => {
    let txt = String(cssText || '');
    const refs = [...txt.matchAll(/url\(\s*(['"]?)([^)'"\s]+)\1\s*\)/gi)];
    const done = new Set();
    let count = 0;
    for (const m of refs) {
      if (count >= 16 || Date.now() > deadline || usedBytes >= maxTotalBytes) break;
      const origRef = m[2];
      if (!origRef || /^data:|#/i.test(origRef) || done.has(origRef)) continue;
      done.add(origRef);
      const abs = resolveUrl(origRef, cssBaseUrl);
      if (!abs) continue;
      const isFont = /\.(?:woff2?|ttf|eot|otf)(\?|$)/i.test(abs);
      if (isFont && !allowFontInline) {
        txt = txt.split(origRef).join(abs);
        continue;
      }
      const res = await inlineAssetDataUri(abs, isFont ? 260 * 1024 : 380 * 1024);
      if (res) {
        usedBytes += res.bytes;
        if (isFont) inlinedFonts++;
        else inlinedImages++;
        count++;
        txt = txt.split(origRef).join(res.dataUri);
      } else {
        txt = txt.split(origRef).join(abs);
      }
    }
    return txt;
  };

  // 1. הטמעת גיליונות CSS ו-Favicon מכל תגי <link> בכל סדר תכונות
  const linkTags = [...out.matchAll(/<link\b[^>]*>/gi)];
  const fetchedCssUrls = new Set();
  for (const m of linkTags) {
    if (Date.now() > deadline || usedBytes >= maxTotalBytes) break;
    const tag = m[0];
    const attrs = parseTagAttributes(tag);
    const rel = String(attrs.rel || '').toLowerCase();
    const href = attrs.href || '';
    if (!href || /^data:/i.test(href)) continue;

    if (rel.includes('stylesheet') && inlinedCss < maxCss) {
      const cssUrl = resolveUrl(href);
      if (!cssUrl || !/^https?:\/\//i.test(cssUrl) || fetchedCssUrls.has(cssUrl)) continue;
      fetchedCssUrls.add(cssUrl);
      try {
        const r = await fetch(cssUrl, { headers: { 'User-Agent': BROWSER_UA, Referer: effectiveBase }, signal: AbortSignal.timeout(4500) });
        if (!r.ok) continue;
        let cssTxt = (await r.text()).slice(0, 500 * 1024);
        // תמיכה ברמת @import אחת
        const impMatches = [...cssTxt.matchAll(/@import\s+(?:url\(\s*)?['"]([^'"]+)['"]\s*\)?\s*;/gi)].slice(0, 3);
        for (const im of impMatches) {
          const impUrl = resolveUrl(im[1], cssUrl);
          if (!impUrl || fetchedCssUrls.has(impUrl)) continue;
          fetchedCssUrls.add(impUrl);
          try {
            const ir = await fetch(impUrl, { headers: { 'User-Agent': BROWSER_UA, Referer: cssUrl }, signal: AbortSignal.timeout(3500) });
            if (ir.ok) {
              const itxt = await inlineCssUrls((await ir.text()).slice(0, 250 * 1024), impUrl, false);
              cssTxt = cssTxt.replace(im[0], itxt);
            }
          } catch (e) {}
        }
        cssTxt = await inlineCssUrls(cssTxt, cssUrl, true);
        if (cssTxt.length && usedBytes + cssTxt.length <= maxTotalBytes) {
          usedBytes += cssTxt.length;
          inlinedCss++;
          const mediaAttr = attrs.media ? ` media="${escHtml(attrs.media)}"` : '';
          out = out.replace(tag, `<style data-inlined-from="${escHtml(cssUrl)}"${mediaAttr}>\n${cssTxt}\n</style>`);
        }
      } catch (e) {}
    } else if (/\bicon\b/i.test(rel) && !inlinedFavicon) {
      const iconUrl = resolveUrl(href);
      const res = await inlineAssetDataUri(iconUrl, 120 * 1024, 'image/*,*/*');
      if (res) {
        usedBytes += res.bytes;
        inlinedFavicon++;
        out = out.replace(tag, `<link rel="icon" type="${res.mime}" href="${res.dataUri}">`);
      }
    }
  }

  // הטמעת url(...) בתוך תגי <style> קיימים בדף
  const styleBlocks = [...out.matchAll(/<style\b(?![^>]*data-inlined-from)[^>]*>([\s\S]*?)<\/style>/gi)].slice(0, 8);
  for (const sb of styleBlocks) {
    if (Date.now() > deadline || usedBytes >= maxTotalBytes) break;
    const updated = await inlineCssUrls(sb[1], effectiveBase, false);
    if (updated !== sb[1]) {
      out = out.replace(sb[0], sb[0].replace(sb[1], updated));
    }
  }

  // 2. הטמעת תמונות (כולל data-src / data-original / lazy-load / srcset / <picture>) כ-Base64
  const imgMatches = [...out.matchAll(/<img\b[^>]*>/gi)];
  const candidates = [];
  const urlMap = new Map();
  for (const m of imgMatches) {
    const tag = m[0];
    const attrs = parseTagAttributes(tag);
    let chosen = '';
    for (const key of ['data-src', 'data-original', 'data-lazy-src', 'data-url', 'src']) {
      const v = attrs[key];
      if (!v) continue;
      if (/^data:image\/svg|blank\.gif|spacer|1x1|placeholder/i.test(v)) continue;
      if (/^data:/i.test(v)) { chosen = ''; break; }
      chosen = v;
      break;
    }
    if (!chosen && (attrs['data-srcset'] || attrs.srcset)) {
      chosen = pickBestSrcFromSrcset(attrs['data-srcset'] || attrs.srcset);
    }
    const absUrl = chosen ? resolveUrl(chosen) : '';
    if (!absUrl || !/^https?:\/\//i.test(absUrl)) continue;
    if (!urlMap.has(absUrl)) {
      if (urlMap.size >= maxImages) continue;
      urlMap.set(absUrl, null);
    }
    candidates.push({ tag, absUrl });
  }

  const uniqueUrls = [...urlMap.keys()];
  for (let i = 0; i < uniqueUrls.length; i += 5) {
    if (Date.now() > deadline || usedBytes >= maxTotalBytes) break;
    const slice = uniqueUrls.slice(i, i + 5);
    const fetched = await Promise.allSettled(slice.map(async absUrl => {
      const r = await fetch(absUrl, {
        headers: { 'User-Agent': BROWSER_UA, Referer: effectiveBase, Accept: 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8' },
        signal: AbortSignal.timeout(5000)
      });
      if (!r.ok) return null;
      const cl = Number(r.headers.get('content-length') || 0);
      if (cl > 1200 * 1024) return null;
      const buf = Buffer.from(await r.arrayBuffer());
      if (buf.length < 40 || buf.length > 1200 * 1024) return null;
      const mime = sniffImageMime(buf, r.headers.get('content-type') || '');
      if (!mime) return null;
      return { absUrl, dataUri: `data:${mime};base64,${buf.toString('base64')}`, bytes: buf.length };
    }));
    for (const res of fetched) {
      if (res.status === 'fulfilled' && res.value && usedBytes + res.value.bytes <= maxTotalBytes) {
        usedBytes += res.value.bytes;
        inlinedImages++;
        urlMap.set(res.value.absUrl, res.value.dataUri);
      }
    }
  }

  for (const { tag, absUrl } of candidates) {
    const dataUri = urlMap.get(absUrl);
    if (!dataUri) continue;
    let newTag = tag
      .replace(/\s+(?:data-src|data-original|data-lazy-src|data-url|srcset|data-srcset|loading)\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '');
    if (/\bsrc\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/i.test(newTag)) {
      newTag = newTag.replace(/\bsrc\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/i, `src="${dataUri}"`);
    } else {
      newTag = newTag.replace(/^<img\b/i, `<img src="${dataUri}"`);
    }
    out = out.replace(tag, newTag);
  }
  // ניקוי תגי <source> בתוך <picture> שכבר הוטמעה בהם תמונה
  out = out.replace(/<picture\b[^>]*>([\s\S]*?)<\/picture>/gi, (blk, inner) => {
    if (!inner.includes('src="data:image/')) return blk;
    return `<picture>${inner.replace(/<source\b[^>]*>/gi, '')}</picture>`;
  });

  // 3. הטמעת background-image ב-inline styles
  const bgMatches = [...out.matchAll(/background(?:-image)?\s*:\s*url\(\s*(['"]?)([^)'"\s]+)\1\s*\)/gi)].slice(0, 12);
  for (const m of bgMatches) {
    if (Date.now() > deadline || usedBytes >= maxTotalBytes) break;
    const raw = m[2];
    if (!raw || /^data:/i.test(raw)) continue;
    const abs = resolveUrl(raw);
    const res = await inlineAssetDataUri(abs, 450 * 1024, 'image/*,*/*');
    if (res) {
      usedBytes += res.bytes;
      inlinedImages++;
      out = out.replace(m[0], `background-image:url("${res.dataUri}")`);
    }
  }

  // 4. המרת קישורי <a href> לכתובות לוקליות בתוך ZIP (אם מופו) או לכתובות מוחלטות
  out = out.replace(/<a\b([^>]*)\bhref=(["'])([^"'#]+)\2/gi, (full, pre, q, href) => {
    const rawHref = decodeEntities(href).trim();
    if (!rawHref || /^(?:javascript:|mailto:|tel:|#)/i.test(rawHref)) return full;
    const abs = resolveUrl(rawHref);
    if (!abs) return full;
    if (localPageMap && typeof localPageMap.get === 'function') {
      const localTarget = localPageMap.get(abs) || localPageMap.get(abs.replace(/\/$/, ''));
      if (localTarget) return `<a${pre}href="${escHtml(localTarget)}"`;
    }
    return `<a${pre}href="${escHtml(abs)}"`;
  });

  return { html: out, inlinedImages, inlinedCss, inlinedFonts, inlinedFavicon, inlinedBytes: usedBytes };
}

// חילוץ קישורים פנימיים מאותו דומיין מתוך עמוד HTML (לסורק האתר הרב-עמודי ל-ZIP)
function extractInternalPageLinks(html, baseUrl, maxLinks = 5) {
  let baseObj;
  try { baseObj = new URL(baseUrl); } catch (e) { return []; }
  const host = baseObj.hostname.replace(/^www\./, '').toLowerCase();
  const links = [];
  const seen = new Set([baseObj.href.replace(/#.*$/, '')]);

  for (const m of String(html || '').matchAll(/<a\b[^>]*href=["']([^"'#]+)["'][^>]*>/gi)) {
    const raw = decodeEntities(m[1]).trim();
    if (!raw || /^(?:javascript:|mailto:|tel:)/i.test(raw)) continue;
    let uObj;
    try { uObj = new URL(raw, baseUrl); } catch (e) { continue; }
    if (!/^https?:$/i.test(uObj.protocol)) continue;
    const h = uObj.hostname.replace(/^www\./, '').toLowerCase();
    if (h !== host) continue;
    if (/\.(?:jpg|jpeg|png|gif|webp|svg|ico|css|js|pdf|zip|mp3|mp4|xml|json|woff2?)(\?|$)/i.test(uObj.pathname)) continue;
    if (/\/(?:login|signin|signup|register|cart|checkout|privacy|terms|cookie|wp-admin|feed)\b/i.test(uObj.pathname)) continue;
    const cleanHref = `${uObj.origin}${uObj.pathname}${uObj.search}`;
    if (seen.has(cleanHref)) continue;
    seen.add(cleanHref);
    links.push(cleanHref);
    if (links.length >= maxLinks) break;
  }
  return links;
}

// ============================================================================
// 4. בניית אינדקס אלבום HTML מעוצב מימין לשמאל להורדות מרובות (תמונות / סרטונים + פוסטים)
// ============================================================================
function buildMediaAlbumIndexHtml({
  title = 'אלבום קבצים ופוסטים',
  subtitle = '',
  kind = 'media', // 'images' | 'videos' | 'site'
  items = [],
  stampHe = ''
} = {}) {
  const cards = items.map((it, idx) => {
    const num = idx + 1;
    const fname = escHtml(it.filename || '');
    const itemTitle = escHtml(it.title || it.filename || `פריט ${num}`);
    const src = escHtml(it.source || it.postAuthor || '');
    const dateStr = escHtml(it.postDateHe || it.dateStr || '');
    const pageUrl = it.pageUrl && /^https?:\/\//i.test(it.pageUrl) ? escHtml(it.pageUrl) : '';
    const localHref = it.localHref ? escHtml(it.localHref) : '';
    const postHtml = it.postText
      ? `<div class="post">${escHtml(it.postText).replace(/\r?\n/g, '<br>')}</div>`
      : '';
    const summaryHtml = it.summary
      ? `<div class="summary"><strong>סיכום הווידאו:</strong><br>${escHtml(it.summary).replace(/\r?\n/g, '<br>')}</div>`
      : '';
    const thumbHtml = it.thumbDataUri
      ? `<img class="thumb" src="${it.thumbDataUri}" alt="${itemTitle}">`
      : '';

    return `<article class="card">
      <div class="card-top">
        <span class="badge">#${num}</span>
        <h3>${localHref ? `<a href="${localHref}">${itemTitle}</a>` : itemTitle}</h3>
      </div>
      <div class="meta">
        ${fname ? `<span>קובץ: <code>${fname}</code></span>` : ''}
        ${src ? `<span>מקור: <strong>${src}</strong></span>` : ''}
        ${dateStr ? `<span>תאריך: ${dateStr}</span>` : ''}
      </div>
      ${thumbHtml}
      ${postHtml}
      ${summaryHtml}
      ${pageUrl ? `<div class="link"><a href="${pageUrl}" target="_blank" rel="noopener">פתיחת הפוסט / המקור המקורי ↗</a></div>` : ''}
    </article>`;
  }).join('\n');

  return `<!DOCTYPE html>
<html lang="he" dir="rtl">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${escHtml(title)} — נחום AI</title>
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Arial, sans-serif; background: #f1f5f9; color: #0f172a; margin: 0; padding: 24px 16px; line-height: 1.65; }
    .wrap { max-width: 960px; margin: 0 auto; }
    .hero { background: linear-gradient(135deg, #0f2942, #1e40af); color: #fff; padding: 24px 28px; border-radius: 16px; margin-bottom: 20px; box-shadow: 0 8px 24px rgba(15,23,42,0.12); }
    .hero h1 { margin: 0 0 6px; font-size: 24px; }
    .hero p { margin: 0; opacity: 0.92; font-size: 14px; }
    .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(380px, 1fr)); gap: 16px; }
    .card { background: #fff; border-radius: 14px; padding: 18px 20px; box-shadow: 0 3px 12px rgba(15,23,42,0.06); border: 1px solid #e2e8f0; display: flex; flex-direction: column; gap: 10px; }
    .card-top { display: flex; align-items: flex-start; gap: 10px; }
    .badge { background: #1e40af; color: #fff; font-weight: 700; font-size: 12px; padding: 3px 9px; border-radius: 999px; flex-shrink: 0; }
    .card h3 { margin: 0; font-size: 16px; color: #0f172a; line-height: 1.35; }
    .card h3 a { color: #1d4ed8; text-decoration: none; }
    .meta { display: flex; flex-wrap: wrap; gap: 10px; font-size: 12.5px; color: #475569; }
    .meta code { background: #f1f5f9; padding: 1px 6px; border-radius: 5px; direction: ltr; display: inline-block; }
    .thumb { width: 100%; max-height: 240px; object-fit: cover; border-radius: 10px; }
    .post { background: #f8fafc; border-right: 4px solid #1e40af; padding: 10px 14px; border-radius: 8px; font-size: 14px; color: #1e293b; overflow-wrap: anywhere; }
    .summary { background: #ecfdf5; border-right: 4px solid #059669; padding: 10px 14px; border-radius: 8px; font-size: 14px; color: #064e3b; }
    .link a { font-size: 13px; color: #2563eb; text-decoration: none; font-weight: 600; }
    .ftr { text-align: center; margin-top: 24px; font-size: 12px; color: #64748b; }
    @media (max-width: 480px) { .grid { grid-template-columns: 1fr; } }
  </style>
</head>
<body>
  <div class="wrap">
    <header class="hero">
      <h1>${escHtml(title)}</h1>
      <p>${escHtml(subtitle || `${items.length} פריטים`)} ${stampHe ? `• ${escHtml(stampHe)}` : ''} • נוצר ע"י נחום AI</p>
    </header>
    <section class="grid">${cards}</section>
    <footer class="ftr">אינדקס אלבום מסודר • נחום AI v8.0.0</footer>
  </div>
</body>
</html>`;
}

module.exports = {
  extractSocialVideoMeta,
  searchSocialPlatformVideos,
  extractAudioFromMediaFile,
  fetchHtmlDocumentSmart,
  inlineHtmlAssetsBase64,
  extractInternalPageLinks,
  buildMediaAlbumIndexHtml
};
