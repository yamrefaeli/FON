const crypto = require('crypto');
const dns = require('dns');
const fs = require('fs');
const net = require('net');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');
const { XMLParser } = require('fast-xml-parser');

const CRAWLER_UA = 'Mozilla/5.0 (compatible; KavAI/5.0)';
const BROWSER_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
// processEntities כבוי: פידים גדולים עם אלפי ישויות היו עלולים להפיל את הפענוח. הפענוח נעשה ב-decodeEntities.
const xmlParser = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: '@_', processEntities: false });

// ============================================================================
// מאגר צדדי נרחב של פודקאסטים, רדיו (רשת ב', 103FM, גל"צ) ותכניות טלוויזיה
// ללא שיעורי תורה וללא מיסיון/נצרות — נטען ונשלף רק לפי בקשת המשתמש
// ============================================================================
const CURATED_PODCASTS_AND_RADIO = [
  // --- כאן רשת ב' וחדשות ---
  {
    id: 'kan_hourly',
    category: 'חדשות ואקטואליה - כאן רשת ב',
    name: 'חדשות כאן - מהדורת השעה',
    keywords: ['חדשות כאן', 'מהדורת השעה', 'חדשות השעה', 'חדשות', 'רשת ב חדשות', 'מבזק', 'מבזק חדשות', 'כאן'],
    type: 'audio_rss',
    url: 'https://www.spreaker.com/show/6095076/episodes/feed',
    maxDurationSec: 315,
    description: 'מהדורת החדשות העדכנית של כאן רשת ב המתעדכנת מדי שעה עגולה (עד 5 דקות).'
  },
  {
    id: 'kan_reshet_bet',
    category: 'חדשות ואקטואליה - כאן רשת ב',
    name: 'כאן רשת ב - בחצי היום והנבחרים',
    keywords: ['כאן רשת ב', 'רשת ב', 'בחצי היום', 'אקטואליה', 'ראיונות כאן', 'אסתי פרז'],
    type: 'audio_rss',
    url: 'https://omny.fm/shows/kan-news/playlists/podcast.rss',
    description: 'הראיונות, הפרשנויות והכתבות המרכזיות מתוכניות האקטואליה של כאן רשת ב.'
  },
  {
    id: 'kan_kalman_liberman',
    category: 'חדשות ואקטואליה - כאן רשת ב',
    name: 'קלמן ליברמן - כאן רשת ב',
    keywords: ['קלמן ליברמן', 'קלמן ליבסקינד', 'אסף ליברמן', 'רשת ב', 'כאן רשת ב'],
    type: 'audio_rss',
    url: 'https://omny.fm/shows/kan-4240/playlists/podcast.rss',
    description: 'תוכנית הבוקר המרכזית של כאן רשת ב עם קלמן ליבסקינד ואסף ליברמן.'
  },
  {
    id: 'kan_dekel_segal',
    category: 'חדשות ואקטואליה - כאן רשת ב',
    name: 'כאן רשת ב - דקל סגל ואקטואליה',
    keywords: ['דקל סגל', 'ירון דקל', 'עמית סגל', 'רשת ב', 'כאן רשת ב'],
    type: 'audio_rss',
    url: 'https://omny.fm/shows/kan-2715/playlists/podcast.rss',
    description: 'פרשנויות וראיונות אקטואליים מכאן רשת ב.'
  },
  {
    id: 'kan_od_yom',
    category: 'פודקאסטים - כאן הסכתים',
    name: 'עוד יום - הפודקאסט היומי של כאן',
    keywords: ['עוד יום', 'כאן הסכתים', 'כאן', 'אקטואליה', 'תמר אלמוג'],
    type: 'audio_rss',
    url: 'ytsearch:עוד יום כאן הסכתים פודקאסט',
    description: 'סיפור אחד מעמיק בכל יום מאחורי כותרות החדשות של כאן.'
  },
  {
    id: 'kan_english',
    category: 'חדשות באנגלית - כאן',
    name: 'Kan English News - חדשות כאן באנגלית',
    keywords: ['kan english', 'חדשות באנגלית', 'english news'],
    type: 'audio_rss',
    url: 'https://omny.fm/shows/kan-english-news/playlists/podcast.rss',
    description: 'מהדורת החדשות היומית של תאגיד השידור כאן באנגלית.'
  },

  // --- רדיו 103FM ---
  {
    id: 'fm103_ben_yinon',
    category: 'רדיו 103FM',
    name: '103FM - בן כספית וינון מגל',
    keywords: ['103', '103fm', 'מאה ושלוש', 'בן כספית', 'ינון מגל', 'בן וינון'],
    type: 'audio_rss',
    url: 'https://omny.fm/shows/103bey-yinon/playlists/podcast.rss',
    description: 'תוכנית האקטואליה והדיונים הסוערת של בן כספית וינון מגל ב-103FM.'
  },
  {
    id: 'fm103_segal_berko',
    category: 'רדיו 103FM',
    name: '103FM - אראל סג"ל, ברקוביץ׳ ותוכניות הבוקר',
    keywords: ['103', '103fm', 'מאה ושלוש', 'אראל סגל', 'ברקוביץ', 'גולן יוכפז', 'ענת דוידוב'],
    type: 'audio_rss',
    url: 'ytsearch:103fm אראל סג"ל אייל ברקוביץ תוכנית',
    description: 'קטעים מלאים וראיונות מתוכניות האקטואליה של רדיו 103FM.'
  },
  {
    id: 'fm103_sport',
    category: 'רדיו 103FM',
    name: '103FM - תוכנית הספורט',
    keywords: ['103 ספורט', 'תוכנית הספורט 103', 'רון קופמן', 'משה פרימו', 'ספורט 103fm'],
    type: 'audio_rss',
    url: 'ytsearch:103fm תוכנית הספורט',
    description: 'תוכנית הספורט המרכזית של רדיו 103FM עם פרשנויות וראיונות.'
  },
  {
    id: 'fm103_didy_entertainment',
    category: 'רדיו 103FM',
    name: '103FM - דידי הררי, שי שטרן ובידור',
    keywords: ['דידי הררי', '103 בידור', 'שי שטרן', '103fm'],
    type: 'audio_rss',
    url: 'ytsearch:103fm דידי הררי',
    description: 'תוכניות הבידור, המוזיקה והראיונות של רדיו 103FM.'
  },

  // --- גלי צה"ל וגלגלצ ---
  {
    id: 'glz_main',
    category: 'גלי צה"ל וגלגלצ',
    name: 'גלי צה"ל - כל התוכניות והראיונות',
    keywords: ['גלצ תוכניות', 'גלי צהל תוכניות', 'רזי ברקאי', 'רינו צרור', 'אפי טריגר', 'נכון להבוקר'],
    type: 'audio_rss',
    url: 'ytsearch:גלי צהל ראיונות אקטואליה',
    description: 'מיטב התוכניות, הראיונות והשיחות של גלי צה"ל.'
  },
  {
    id: 'glz_news',
    category: 'גלי צה"ל וגלגלצ',
    name: 'גלי צה"ל - מהדורת השעה',
    keywords: ['חדשות גלצ', 'גלצ', 'גלי צהל', 'גלי צהל חדשות', 'מהדורת השעה גלצ', 'חדשות גלי צהל'],
    type: 'audio_rss',
    url: 'https://omny.fm/shows/newsbulletin/playlists/podcast.rss',
    maxDurationSec: 315,
    description: 'מהדורת החדשות העדכנית של גלי צה"ל המתעדכנת מדי שעה עגולה (כ-3 עד 5 דקות).'
  },
  {
    id: 'glglz_music',
    category: 'גלי צה"ל וגלגלצ',
    name: 'גלגלצ - ספיישלים ופלייליסט',
    keywords: ['גלגלצ', 'מצעד גלגלצ', 'מוזיקה גלגלצ', 'המצעד השנתי'],
    type: 'audio_rss',
    url: 'ytsearch:גלגלצ המצעד מוזיקה ישראלית',
    description: 'הספיישלים, המצעדים ותוכניות המוזיקה של גלגלצ.'
  },

  // --- תכניות טלוויזיה ישראליות מיוטיוב (כאן 11, קשת 12, רשת 13) ---
  {
    id: 'tv_kupa_rashit',
    category: 'טלוויזיה - כאן 11',
    name: 'קופה ראשית - פרקים וקטעים (כאן 11)',
    keywords: ['קופה ראשית', 'כוכבה', 'רמזי', 'אמנון טיטינסקי', 'כאן 11', 'טלוויזיה'],
    type: 'audio_rss',
    url: 'ytsearch:קופה ראשית פרק מלא כאן 11',
    description: 'פרקים מלאים ומערכונים נבחרים של קופה ראשית מכאן 11.'
  },
  {
    id: 'tv_eretz_nehederet',
    category: 'טלוויזיה - קשת 12',
    name: 'ארץ נהדרת - מערכונים ותכניות (קשת 12)',
    keywords: ['ארץ נהדרת', 'קשת 12', 'איל קיציס', 'מערכונים', 'סאטירה', 'טלוויזיה'],
    type: 'audio_rss',
    url: 'ytsearch:ארץ נהדרת מערכונים מלא',
    description: 'המערכונים והקטעים הבולטים מתוכנית הסאטירה ארץ נהדרת.'
  },
  {
    id: 'tv_zehu_ze',
    category: 'טלוויזיה - כאן 11',
    name: 'זהו זה! - תכניות ושירים (כאן 11)',
    keywords: ['זהו זה', 'כאן 11', 'מוני מושונוב', 'גידי גוב', 'שלמה בראבא', 'טלוויזיה'],
    type: 'audio_rss',
    url: 'ytsearch:זהו זה כאן 11 תוכנית מלאה',
    description: 'תוכניות מלאות, מערכונים וביצועים מוזיקליים של זהו זה! בכאן 11.'
  },
  {
    id: 'tv_slicha_al_hasheela',
    category: 'טלוויזיה - כאן 11',
    name: 'סליחה על השאלה - פרקים מלאים (כאן 11)',
    keywords: ['סליחה על השאלה', 'כאן 11', 'תכנית טלוויזיה', 'ראיונות'],
    type: 'audio_rss',
    url: 'ytsearch:סליחה על השאלה כאן 11 פרק מלא',
    description: 'פרקים מלאים של סדרת הדוקו-ראיונות הפופולרית סליחה על השאלה.'
  },
  {
    id: 'tv_uvda',
    category: 'טלוויזיה - תחקירים ודוקו',
    name: 'עובדה עם אילנה דיין - תחקירים (קשת 12)',
    keywords: ['עובדה', 'אילנה דיין', 'תחקיר', 'קשת 12', 'טלוויזיה'],
    type: 'audio_rss',
    url: 'ytsearch:עובדה אילנה דיין כתבה מלאה',
    description: 'תחקירים, סרטים וכתבות עומק מתוכנית עובדה.'
  },
  {
    id: 'tv_hatzinor',
    category: 'טלוויזיה - רשת 13',
    name: 'הצינור עם גיא לרר (רשת 13)',
    keywords: ['הצינור', 'גיא לרר', 'רשת 13', 'טלוויזיה'],
    type: 'audio_rss',
    url: 'ytsearch:הצינור רשת 13 תכנית',
    description: 'קטעים ותחקירים חברתיים מתוכנית הצינור ברשת 13.'
  },
  {
    id: 'tv_buba_shel_layla',
    category: 'טלוויזיה - ספורט ובידור',
    name: 'בובה של לילה - מערכונים ותכניות',
    keywords: ['בובה של לילה', 'אלי יצפאן', 'שוקו', 'ספורט', 'טלוויזיה'],
    type: 'audio_rss',
    url: 'ytsearch:בובה של לילה קטעים מלאים',
    description: 'מערכונים, חיקויים וקטעים מצחיקים מתוכנית בובה של לילה.'
  },
  {
    id: 'tv_kan_docu',
    category: 'טלוויזיה - כאן 11',
    name: 'כאן דוקו - סרטי תעודה מלאים',
    keywords: ['כאן דוקו', 'דוקו', 'סרט תעודה', 'כאן 11', 'היסטוריה ישראלית'],
    type: 'audio_rss',
    url: 'ytsearch:כאן דוקו סרט תיעודי מלא',
    description: 'סרטי תעודה ותחקיר מלאים מבית כאן 11.'
  },
  {
    id: 'tv_hadashot_erev',
    category: 'טלוויזיה - מהדורות חדשות',
    name: 'חדשות הערב - כאן 11 וחדשות 12',
    keywords: ['חדשות הערב', 'חדשות 11', 'חדשות 12', 'מהדורה מרכזית', 'טלוויזיה'],
    type: 'audio_rss',
    url: 'ytsearch:חדשות הערב כאן 11 מהדורה מלאה',
    description: 'מהדורות החדשות המרכזיות והכתבות מהטלוויזיה הישראלית.'
  },

  // --- פודקאסטים מובילים בישראל ---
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
    id: 'osim_tech',
    category: 'טכנולוגיה ומדע',
    name: 'עושים טכנולוגיה - ד"ר יובל דרור',
    keywords: ['עושים טכנולוגיה', 'טכנולוגיה', 'יובל דרור', 'בינה מלאכותית פודקאסט'],
    type: 'audio_rss',
    url: 'https://www.spreaker.com/show/4231127/episodes/feed',
    description: 'מאחורי הקלעים של עולם הטכנולוגיה, הסייבר והבינה המלאכותית מרשת עושים היסטוריה.'
  },
  {
    id: 'hatshuva',
    category: 'פודקאסטים - ידע כללי ומדע',
    name: 'התשובה עם דורון פישלר',
    keywords: ['התשובה', 'דורון פישלר', 'מדע', 'שאלות ותשובות', 'פודקאסט'],
    type: 'audio_rss',
    url: 'ytsearch:התשובה דורון פישלר פודקאסט',
    description: 'תשובות מרתקות ומשעשעות לשאלות הגדולות והמוזרות בחיים.'
  },
  {
    id: 'kan_hayot_kis',
    category: 'כלכלה וכסף',
    name: 'חיות כיס - כאן הסכתים',
    keywords: ['חיות כיס', 'שאול אמסטרדמסקי', 'כלכלה', 'כסף', 'כאן הסכתים'],
    type: 'audio_rss',
    url: 'ytsearch:חיות כיס כאן הסכתים פודקאסט',
    description: 'פודקאסט הכלכלה המוביל בישראל בגובה העיניים.'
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
    id: 'kan_shir_echad',
    category: 'מוזיקה וראיונות',
    name: 'שיר אחד - כאן הסכתים',
    keywords: ['שיר אחד', 'סיפור של שיר', 'מוזיקה ישראלית', 'כאן הסכתים'],
    type: 'audio_rss',
    url: 'ytsearch:שיר אחד כאן הסכתים פודקאסט',
    description: 'הסיפורים האמיתיים והמרגשים שמאחורי הקלאסיקות של המוזיקה הישראלית.'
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
  {
    id: 'geekonomy',
    category: 'פודקאסטים - טכנולוגיה וראיונות',
    name: 'גיקונומי - ראם שרמן ודורון ניר',
    keywords: ['גיקונומי', 'geekonomy', 'הייטק', 'ראיונות עומק', 'טכנולוגיה'],
    type: 'audio_rss',
    url: 'ytsearch:גיקונומי פודקאסט פרק מלא',
    description: 'שיחות עומק ארוכות ומרתקות על הייטק, פוליטיקה, מדע ותרבות.'
  },
  {
    id: 'bizman_sheavadtem',
    category: 'פודקאסטים - טכנולוגיה ובינה מלאכותית',
    name: 'בזמן שעבדתם - דני פלד ודרור גלוברמן',
    keywords: ['בזמן שעבדתם', 'דרור גלוברמן', 'דני פלד', 'בינה מלאכותית', 'טכנולוגיה'],
    type: 'audio_rss',
    url: 'ytsearch:בזמן שעבדתם פודקאסט פרק מלא',
    description: 'סיכום שבועי של מה שקרה בעולם הטכנולוגיה, החדשנות וה-AI.'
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
    id: 'hapodium',
    category: 'פודקאסטים - ספורט',
    name: 'הפודיום - פודקאסט הספורט והכדורגל',
    keywords: ['הפודיום', 'אורן יוסיפוביץ', 'כדורגל', 'ספורט', 'פודקאסט ספורט'],
    type: 'audio_rss',
    url: 'ytsearch:הפודיום פודקאסט פרק מלא',
    description: 'פודקאסט הספורט הפופולרי בישראל על כדורגל ישראלי ואירופי.'
  },
  {
    id: 'menachem_toker',
    category: 'מוזיקה וראיונות',
    name: 'פודקאסטר - מנחם טוקר',
    keywords: ['מנחם טוקר', 'טוקר', 'מוזיקה יהודית', 'זמרים'],
    type: 'audio_rss',
    url: 'https://rss.buzzsprout.com/2569538.rss',
    description: 'שיחות פתוחות, סיפורים ומוזיקה עם מנחם טוקר ואמני המוזיקה היהודית.'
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

const BLOCKED_CONTENT_RE = /שירי הבשורה|wordsoflife|messianic|ישוע(?![א-ת])|\bישו\b|המשיח ישוע|הברית החדשה|יהודים למען ישוע|jews for jesus|אמונה משיחית|הבשורה על פי|כנסייה|מיסיון|מיסיונר|\bjesus\b|\bchrist\b|\bgospel\b|\bchristian\b/i;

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
    const fetchInit = {
      method: opt.method || 'GET',
      headers: { 'User-Agent': CRAWLER_UA, ...(opt.headers || {}) },
      redirect: 'manual',
      signal
    };
    if (opt.body !== undefined) fetchInit.body = opt.body;
    const r = await fetch(current, fetchInit);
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

async function fetchTextSafe(url, timeoutMs = 10000, maxBytes = 6 * 1024 * 1024, extraHeaders = {}) {
  const r = await safeFetch(url, {
    timeoutMs,
    headers: { 'Accept': 'application/rss+xml,application/xml,text/xml,application/json,text/html,*/*', ...extraHeaders }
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

function tokenMatches(want, have) {
  const a = skeletonToken(want);
  if (a === skeletonToken(have)) return true;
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
// מנוע חיפוש וחילוץ מיוטיוב + SoundCloud (מופנה לשירות fon-downloader הנפרד)
// פועל דרך safeFetch כדי לשמור על הגנת SSRF מלאה
// ============================================================================

// ============================================================================
// מנוע SoundCloud לחילוץ שירים ישראליים מלאים ב-MP3 ישיר (ללא חסימות ענן וללא 30 שניות!)
// ============================================================================
let scClientCache = { id: '', expiresAt: 0 };

async function getSoundCloudClientId() {
  if (scClientCache.id && scClientCache.expiresAt > Date.now()) return scClientCache.id;
  const envCid = String(process.env.SOUNDCLOUD_CLIENT_ID || '').trim();
  if (envCid) { scClientCache = { id: envCid, expiresAt: Date.now() + 12 * 3600000 }; return envCid; }
  try {
    const html = await fetchTextSafe('https://soundcloud.com', 8000, 2 * 1024 * 1024, { 'User-Agent': BROWSER_UA });
    const scripts = (html.match(/https:\/\/a-v2\.sndcdn\.com\/assets\/[^"'\s>]+\.js/g) || []).slice(-5).reverse();
    for (const jsUrl of scripts) {
      try {
        const js = await fetchTextSafe(jsUrl, 8000, 4 * 1024 * 1024, { 'User-Agent': BROWSER_UA });
        const m = /client_id\s*:\s*["']([a-zA-Z0-9]{32})["']/.exec(js) || /client_id=([a-zA-Z0-9]{32})/.exec(js);
        if (m && m[1]) {
          scClientCache = { id: m[1], expiresAt: Date.now() + 6 * 3600000 };
          return m[1];
        }
      } catch (e) {}
    }
  } catch (e) {}
  return '';
}

async function resolveSoundCloudStreamsFromTrack(track, cid) {
  if (!track || !track.media || !Array.isArray(track.media.transcodings)) return { progressiveUrl: null, hlsUrl: null };
  const prog = track.media.transcodings.find(t => t && t.url && t.format && t.format.protocol === 'progressive');
  const hls = track.media.transcodings.find(t => t && t.url && t.format && t.format.protocol === 'hls');
  const fetchOne = async tr => {
    if (!tr || !tr.url) return null;
    try {
      const sep = tr.url.includes('?') ? '&' : '?';
      const j = JSON.parse(await fetchTextSafe(`${tr.url}${sep}client_id=${encodeURIComponent(cid)}`, 6500, 256 * 1024, { 'User-Agent': BROWSER_UA }));
      return (j && j.url) || null;
    } catch (e) { return null; }
  };
  const [progressiveUrl, hlsUrl] = await Promise.all([fetchOne(prog), fetchOne(hls)]);
  return { progressiveUrl, hlsUrl };
}

async function resolveSoundCloudStreamFromTrack(track, cid) {
  const { progressiveUrl, hlsUrl } = await resolveSoundCloudStreamsFromTrack(track, cid);
  return progressiveUrl || hlsUrl || null;
}

async function resolveSoundCloudPermalink(permalinkUrl) {
  const cid = await getSoundCloudClientId();
  if (!cid) return null;
  try {
    const u = `https://api-v2.soundcloud.com/resolve?url=${encodeURIComponent(permalinkUrl)}&client_id=${encodeURIComponent(cid)}`;
    const track = JSON.parse(await fetchTextSafe(u, 7000, 1024 * 1024, { 'User-Agent': BROWSER_UA }));
    return await resolveSoundCloudStreamsFromTrack(track, cid);
  } catch (e) { return null; }
}

async function findSoundCloudFullSongs(searchQueries, names, songTitle, limit = 6) {
  const cid = await getSoundCloudClientId();
  if (!cid) return [];
  const uniqQueries = [...new Set(searchQueries.map(q => String(q || '').trim()).filter(Boolean))].slice(0, 3);
  if (!uniqQueries.length) return [];

  const allTracks = [];
  const seenIds = new Set();
  await Promise.allSettled(uniqQueries.map(async q => {
    const u = `https://api-v2.soundcloud.com/search/tracks?q=${encodeURIComponent(q)}&limit=12&client_id=${encodeURIComponent(cid)}`;
    const j = JSON.parse(await fetchTextSafe(u, 7500, 2 * 1024 * 1024, { 'User-Agent': BROWSER_UA }));
    for (const t of (j.collection || [])) {
      if (!t || !t.id || seenIds.has(t.id)) continue;
      const durMs = Number(t.duration) || 0;
      const fullMs = Number(t.full_duration) || durMs;
      // חסימת דגימות של 30 שניות (Go+ SNIP) וקטעים קצרים מ-95 שניות
      if (t.policy === 'SNIP' || durMs < 95000 || (fullMs > durMs + 5000 && durMs <= 45000)) continue;
      const title = decodeBasicEntities(t.title || '');
      const uploader = decodeBasicEntities((t.user && (t.user.username || t.user.full_name)) || '');
      if (!title || BLOCKED_CONTENT_RE.test(title) || BLOCKED_CONTENT_RE.test(uploader)) continue;
      seenIds.add(t.id);
      allTracks.push({ track: t, title, uploader, durSec: Math.round(durMs / 1000) });
    }
  }));

  if (!allTracks.length) return [];

  // ניקוד התאמה לשם הזמר ו/או השיר (בעברית או באנגלית)
  const allMatchNames = [...new Set([...names, ...uniqQueries.flatMap(q => q.split(/\s+-\s+/))])].filter(x => x && x.length >= 2);
  const scored = allTracks.map(item => {
    const hay = `${item.title} ${item.uploader}`;
    let score = 0;
    if (matchesRequest(hay, names, songTitle)) score = 4;
    else if (allMatchNames.some(n => nameMatches(hay, n)) && (!songTitle || nameMatches(hay, songTitle) || uniqQueries.some(q => nameMatches(hay, q)))) score = 3;
    else if (uniqQueries.some(q => nameMatches(hay, q))) score = 2;
    else if (names.some(n => nameMatches(hay, n)) || (songTitle && nameMatches(hay, songTitle))) score = 1;
    // העדפה חזקה לגרסה המקורית על פני רמיקס/קאבר כשלא ביקשו אותם במפורש
    if (!/רמיקס|remix/i.test(songTitle || '') && /remix|רמיקס|bootleg|edit/i.test(item.title)) score -= 1.5;
    if (!/קאבר|cover/i.test(songTitle || '') && /cover|קאבר/i.test(item.title)) score -= 1.0;
    return { ...item, score };
  }).filter(x => x.score > 0).sort((a, b) => b.score - a.score);

  const candidates = scored.slice(0, Math.min(limit + 2, 6));
  const resolved = await Promise.allSettled(candidates.map(c => resolveSoundCloudStreamsFromTrack(c.track, cid)));

  const out = [];
  candidates.forEach((c, idx) => {
    const streams = resolved[idx].status === 'fulfilled' ? resolved[idx].value : null;
    const audioUrl = streams && (streams.progressiveUrl || streams.hlsUrl);
    if (!audioUrl) return;
    const pubMs = Date.parse(c.track.created_at || c.track.display_date || '') || (Date.now() - idx * 1000);
    const durText = formatDurationSeconds(c.durSec);
    out.push({
      id: 'sc_' + c.track.id,
      type: 'song',
      title: `${c.title}${c.uploader && !nameMatches(c.title, c.uploader) ? ' - ' + c.uploader : ''}`.slice(0, 150),
      source: `SoundCloud${durText ? ' (' + durText + ')' : ''}`,
      pageUrl: c.track.permalink_url || '',
      audioUrl,
      hlsUrl: (streams && streams.hlsUrl) || '',
      publishedAt: pubMs,
      publishedHe: formatDateHe(pubMs),
      mediaKind: 'audio',
      downloadAllowed: true,
      albumArticle: false,
      possibleSample: false,
      titleMatch: c.score >= 2,
      durationText: durText,
      durationSeconds: c.durSec
    });
  });

  // שומר לכל שיר גם קישורי גיבוי מרצועות תואמות נוספות למקרה של 429 בשרת אחד
  const backupUrls = out.map(x => x.audioUrl).filter(Boolean);
  for (const item of out) {
    item.altAudioUrls = [...new Set([item.hlsUrl, ...backupUrls.filter(u => u !== item.audioUrl)].filter(Boolean))].slice(0, 4);
  }

  return out;
}

const resolvedAudioCache = new Map(); // videoId -> { url, expiresAt }

function parseDurationToSeconds(text) {
  const parts = String(text || '').trim().split(':').map(n => parseInt(n, 10));
  if (parts.some(isNaN)) return 0;
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  return 0;
}

function extractYoutubeVideoId(input) {
  const s = String(input || '').trim();
  if (/^[a-zA-Z0-9_-]{11}$/.test(s)) return s;
  const m = s.match(/(?:v=|youtu\.be\/|\/embed\/|\/shorts\/|\/live\/)([a-zA-Z0-9_-]{11})/);
  return m ? m[1] : null;
}

function extractVideosFromYtInitialData(data, limit = 12) {
  const videos = [];
  const seen = new Set();

  function walk(node) {
    if (!node || typeof node !== 'object' || videos.length >= limit) return;
    if (node.videoRenderer && node.videoRenderer.videoId) {
      const vr = node.videoRenderer;
      const vid = vr.videoId;
      if (!seen.has(vid)) {
        seen.add(vid);
        const title = decodeBasicEntities(
          (vr.title && vr.title.runs && vr.title.runs.map(r => r.text).join('')) ||
          (vr.title && vr.title.simpleText) || ''
        );
        const author = decodeBasicEntities(
          (vr.ownerText && vr.ownerText.runs && vr.ownerText.runs[0] && vr.ownerText.runs[0].text) || ''
        );
        const durationText = (vr.lengthText && vr.lengthText.simpleText) || '';
        const durationSeconds = parseDurationToSeconds(durationText);
        if (title && !BLOCKED_CONTENT_RE.test(title) && !BLOCKED_CONTENT_RE.test(author)) {
          const ytUrl = `https://www.youtube.com/watch?v=${vid}`;
          videos.push({
            id: vid,
            videoId: vid,
            title,
            author,
            channel: author,
            duration: durationText,
            durationText,
            durationSeconds,
            url: ytUrl,
            youtubeUrl: ytUrl
          });
        }
      }
      return;
    }
    if (Array.isArray(node)) {
      for (const item of node) walk(item);
    } else {
      for (const k of Object.keys(node)) walk(node[k]);
    }
  }

  walk(data);
  return videos;
}

function parseIsoDurationToSeconds(iso) {
  const m = /^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/i.exec(String(iso || '').trim());
  if (!m) return 0;
  return (Number(m[1]) || 0) * 3600 + (Number(m[2]) || 0) * 60 + (Number(m[3]) || 0);
}

function formatDurationSeconds(sec) {
  const s = Math.max(0, Math.round(Number(sec) || 0));
  if (!s) return '';
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  return h > 0
    ? `${h}:${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`
    : `${m}:${String(r).padStart(2, '0')}`;
}

async function searchYoutubeVideos(query, limitOrOpts = 10, minDurationSecondsArg = 0) {
  const opts = (limitOrOpts && typeof limitOrOpts === 'object')
    ? limitOrOpts
    : { limit: Number(limitOrOpts) || 10, minDurationSeconds: Number(minDurationSecondsArg) || 0, newestFirst: false };
  const limit = Math.min(20, Math.max(1, Number(opts.limit) || 10));
  const minDurationSeconds = Number(opts.minDurationSeconds) || 0;
  const newestFirst = !!opts.newestFirst;

  const qRaw = String(query || '').trim();
  if (!qRaw) return [];

  // פונקציית חיפוש חד-שאילתתית עם 3 שכבות אמינות: YouTube API v3 -> HTML ytInitialData -> InnerTube WEB (he/IL)
  const runOnce = async (q) => {
    // 0. YouTube Data API v3 הרשמי (אם מופעל במפתח)
    const ytApiKey = String(process.env.YOUTUBE_API_KEY || process.env.GOOGLE_MAPS_API_KEY || '').trim();
    if (ytApiKey) {
      try {
        const maxRes = Math.min(20, Math.max(limit + 5, 10));
        const orderP = newestFirst ? '&order=date' : '';
        const su = `https://www.googleapis.com/youtube/v3/search?part=snippet&type=video&regionCode=IL&relevanceLanguage=he&safeSearch=moderate${orderP}&maxResults=${maxRes}&q=${encodeURIComponent(q)}&key=${encodeURIComponent(ytApiKey)}`;
        const sj = JSON.parse(await fetchTextSafe(su, 6000));
        const items = (sj.items || []).filter(it => it && it.id && it.id.videoId && it.snippet);
        if (items.length) {
          const ids = items.map(it => it.id.videoId).join(',');
          let durMap = {};
          try {
            const vu = `https://www.googleapis.com/youtube/v3/videos?part=contentDetails&id=${encodeURIComponent(ids)}&key=${encodeURIComponent(ytApiKey)}`;
            const vj = JSON.parse(await fetchTextSafe(vu, 5000));
            for (const v of (vj.items || [])) {
              durMap[v.id] = parseIsoDurationToSeconds(v.contentDetails && v.contentDetails.duration);
            }
          } catch (e) {}

          const apiResults = [];
          for (const it of items) {
            const vid = it.id.videoId;
            const title = decodeBasicEntities(it.snippet.title || '');
            const author = decodeBasicEntities(it.snippet.channelTitle || '');
            const durationSeconds = durMap[vid] || 0;
            if (!title || BLOCKED_CONTENT_RE.test(title) || BLOCKED_CONTENT_RE.test(author)) continue;
            if (minDurationSeconds > 0 && durationSeconds > 0 && durationSeconds < minDurationSeconds) continue;
            const durTxt = formatDurationSeconds(durationSeconds);
            const ytUrl = `https://www.youtube.com/watch?v=${vid}`;
            apiResults.push({
              id: vid, videoId: vid, title, author, channel: author,
              duration: durTxt, durationText: durTxt, durationSeconds,
              publishedAtMs: Date.parse(it.snippet.publishedAt || '') || 0,
              url: ytUrl, youtubeUrl: ytUrl
            });
            if (apiResults.length >= limit) break;
          }
          if (apiResults.length) return apiResults;
        }
      } catch (e) {}
    }

    // 1. חיפוש ישיר ב-YouTube HTML (כולל מיון "הכי חדש" sp=CAI%253D והעדפת עברית/ישראל)
    try {
      const spParam = newestFirst ? '&sp=CAI%253D' : '';
      const html = await fetchTextSafe(
        `https://www.youtube.com/results?search_query=${encodeURIComponent(q)}${spParam}&hl=he&gl=IL`,
        7500,
        4 * 1024 * 1024,
        { 'User-Agent': BROWSER_UA, 'Accept-Language': 'he-IL,he;q=0.9,en;q=0.8' }
      );
      const m = html.match(/var ytInitialData = (\{[\s\S]*?\});<\/script>/);
      if (m) {
        const parsed = JSON.parse(m[1]);
        let results = extractVideosFromYtInitialData(parsed, limit + 8);
        if (minDurationSeconds > 0) {
          const filtered = results.filter(v => !v.durationSeconds || v.durationSeconds >= minDurationSeconds);
          if (filtered.length) results = filtered;
        }
        if (results.length) return results.slice(0, limit);
      }
    } catch (e) {}

    // 2. גיבוי InnerTube Search API ישיר (מהיר ועמיד מול שינויי HTML / Consent)
    try {
      const ir = await safeFetch('https://www.youtube.com/youtubei/v1/search?prettyPrint=false', {
        method: 'POST',
        timeoutMs: 7000,
        headers: {
          'Content-Type': 'application/json',
          'User-Agent': BROWSER_UA,
          'Accept-Language': 'he-IL,he;q=0.9,en;q=0.8'
        },
        body: JSON.stringify({
          context: { client: { clientName: 'WEB', clientVersion: '2.20250401.01.00', hl: 'he', gl: 'IL' } },
          query: q,
          ...(newestFirst ? { params: 'CAI%3D' } : {})
        })
      });
      if (ir.ok) {
        const ij = await ir.json().catch(() => null);
        if (ij) {
          let results = extractVideosFromYtInitialData(ij, limit + 8);
          if (minDurationSeconds > 0) {
            const filtered = results.filter(v => !v.durationSeconds || v.durationSeconds >= minDurationSeconds);
            if (filtered.length) results = filtered;
          }
          if (results.length) return results.slice(0, limit);
        }
      }
    } catch (e) {}

    return [];
  };

  let res = await runOnce(qRaw);
  // החלפת שאילתה אוטומטית אם השאילתה המקורית הייתה ארוכה/עמוסה מדי והחזירה 0 תוצאות
  if (!res.length) {
    const relaxed = qRaw
      .replace(/(?:בבקשה|תמצא|חפש|לי|את|הסרטון|סרטון|הקליפ|שיר|מיוטיוב|ביוטיוב|יוטיוב|החדש|האחרון|הכי|של)/gi, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (relaxed && relaxed.length >= 2 && relaxed !== qRaw) {
      res = await runOnce(relaxed);
    }
  }
  return res;
}

async function resolveViaInnertube(videoId) {
  const clients = [
    {
      clientName: 'ANDROID_VR',
      clientVersion: '1.60.19',
      deviceMake: 'Oculus',
      deviceModel: 'Quest 3',
      androidSdkVersion: 32,
      osName: 'Android',
      osVersion: '12L',
      ua: 'com.google.android.apps.youtube.vr.oculus/1.60.19 (Linux; U; Android 12L; eureka-user Build/SQ3A.220605.009.A1) gzip'
    },
    {
      clientName: 'IOS',
      clientVersion: '19.45.4',
      deviceMake: 'Apple',
      deviceModel: 'iPhone16,2',
      osName: 'iPhone',
      osVersion: '18.1.0.22B83',
      ua: 'com.google.ios.youtube/19.45.4 (iPhone16,2; U; CPU iOS 18_1_0 like Mac OS X;)'
    },
    {
      clientName: 'TVHTML5_SIMPLY_EMBEDDED_PLAYER',
      clientVersion: '2.0',
      ua: BROWSER_UA
    }
  ];

  for (const c of clients) {
    try {
      const r = await safeFetch('https://www.youtube.com/youtubei/v1/player?prettyPrint=false', {
        method: 'POST',
        timeoutMs: 6500,
        headers: {
          'Content-Type': 'application/json',
          'User-Agent': c.ua,
          'Accept-Language': 'he-IL,he;q=0.9'
        },
        body: JSON.stringify({
          context: {
            client: {
              clientName: c.clientName,
              clientVersion: c.clientVersion,
              deviceMake: c.deviceMake,
              deviceModel: c.deviceModel,
              androidSdkVersion: c.androidSdkVersion,
              hl: 'he',
              gl: 'IL'
            },
            thirdParty: c.clientName.startsWith('TVHTML5') ? { embedUrl: 'https://www.youtube.com/' } : undefined
          },
          videoId
        })
      });
      if (!r.ok) continue;
      const j = JSON.parse(await readTextLimited(r, 2 * 1024 * 1024));
      const formats = ((j.streamingData && j.streamingData.adaptiveFormats) || [])
        .concat((j.streamingData && j.streamingData.formats) || []);
      const audioStreams = formats
        .filter(f => f.url && String(f.mimeType || '').startsWith('audio/'))
        .sort((a, b) => {
          const aMp4 = String(a.mimeType || '').includes('mp4') ? 1 : 0;
          const bMp4 = String(b.mimeType || '').includes('mp4') ? 1 : 0;
          if (aMp4 !== bMp4) return bMp4 - aMp4;
          return (b.bitrate || 0) - (a.bitrate || 0);
        });
      if (audioStreams[0] && audioStreams[0].url) return audioStreams[0].url;
      const muxed = formats.find(f => f.url && String(f.mimeType || '').includes('mp4'));
      if (muxed && muxed.url) return muxed.url;
    } catch (e) {}
  }
  return null;
}

// ============================================================================
// שירות ההורדות הייעודי והנפרד (fon-downloader: yt-dlp + bgutil PO-Token + FFmpeg)
// ============================================================================
const getDownloaderBase = () => String(process.env.FON_DOWNLOADER_URL || '').trim().replace(/\/+$/, '');
const getDownloaderSecret = () => String(process.env.DOWNLOADER_SECRET || '').trim();

function downloaderHeaders(json = true) {
  const h = { 'User-Agent': BROWSER_UA };
  if (json) h['Content-Type'] = 'application/json';
  const sec = getDownloaderSecret();
  if (sec) h['x-downloader-secret'] = sec;
  return h;
}

async function checkFonDownloaderHealth(timeoutMs = 15000) {
  const base = getDownloaderBase();
  if (!base) return null;
  const r = await safeFetch(`${base}/health`, { timeoutMs, headers: downloaderHeaders(false) });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return JSON.parse(await readTextLimited(r, 128 * 1024));
}

async function resolveViaFonDownloader(youtubeUrl, { mode = 'audio', quality = '480', timeoutMs = 35000 } = {}) {
  const base = getDownloaderBase();
  if (!base) return null;
  try {
    const r = await safeFetch(`${base}/resolve`, {
      method: 'POST',
      timeoutMs,
      headers: downloaderHeaders(true),
      body: JSON.stringify({ url: youtubeUrl, mode, quality })
    });
    if (!r.ok) return null;
    const j = JSON.parse(await readTextLimited(r, 512 * 1024));
    return (j && j.ok && j.streamUrl) ? j : null;
  } catch (e) {
    return null;
  }
}

async function startFonDownloaderJob({ url, mode = 'audio', quality = '480', format = 'mp3', maxPartMb = 18, maxDurationSec = 0, title = '' }, timeoutMs = 55000) {
  const base = getDownloaderBase();
  if (!base) throw new Error('שירות ההורדות הנפרד (FON_DOWNLOADER_URL) לא מוגדר');
  const payload = JSON.stringify({ url, mode, quality, format, maxPartMb, maxDurationSec, title });
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const r = await safeFetch(`${base}/jobs`, {
        method: 'POST',
        timeoutMs,
        headers: downloaderHeaders(true),
        body: payload
      });
      if ((r.status === 502 || r.status === 503 || r.status === 504) && attempt === 0) {
        await new Promise(res => setTimeout(res, 2500));
        continue;
      }
      const txt = await readTextLimited(r, 256 * 1024);
      const j = JSON.parse(txt || '{}');
      if (!r.ok || !j.ok || !j.jobId) {
        const err = new Error(j.errorHe || j.error || `HTTP ${r.status}`);
        err.code = j.code || (r.status === 429 ? 'BUSY_OR_LIMIT' : '');
        throw err;
      }
      return { ok: true, jobId: j.jobId };
    } catch (e) {
      const isTimeout = e && (e.name === 'TimeoutError' || e.name === 'AbortError' || /timeout|aborted|fetch failed/i.test(String(e.message || '')));
      if (isTimeout && attempt === 0) {
        await new Promise(res => setTimeout(res, 2500));
        continue;
      }
      throw e;
    }
  }
}

async function pollFonDownloaderJob(jobId, timeoutMs = 12000) {
  const base = getDownloaderBase();
  if (!base) throw new Error('FON_DOWNLOADER_URL not set');
  const r = await safeFetch(`${base}/jobs/${encodeURIComponent(jobId)}`, {
    timeoutMs,
    headers: downloaderHeaders(false)
  });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return JSON.parse(await readTextLimited(r, 256 * 1024));
}

function getFonDownloaderPartUrl(jobId, partIndex) {
  const base = getDownloaderBase();
  return base ? `${base}/jobs/${encodeURIComponent(jobId)}/part/${partIndex}` : '';
}

function deleteFonDownloaderJob(jobId) {
  const base = getDownloaderBase();
  if (!base || !jobId) return Promise.resolve();
  return safeFetch(`${base}/jobs/${encodeURIComponent(jobId)}`, {
    method: 'DELETE',
    timeoutMs: 8000,
    headers: downloaderHeaders(false)
  }).catch(() => {});
}

async function resolveViaCobalt(youtubeUrl) {
  const ep = String(process.env.COBALT_API_URL || '').trim();
  if (!ep) return null;
  try {
    const r = await safeFetch(ep, {
      method: 'POST',
      timeoutMs: 8000,
      headers: { 'Content-Type': 'application/json', 'Accept': 'application/json', 'User-Agent': BROWSER_UA },
      body: JSON.stringify({ url: youtubeUrl, downloadMode: 'audio', audioFormat: 'mp3' })
    });
    if (!r.ok) return null;
    const j = JSON.parse(await readTextLimited(r, 512 * 1024));
    return (j && j.url) || null;
  } catch (e) { return null; }
}

let ytDlpInitPromise = null;
let resolvedYtDlpBin = null;

function execFileAsync(bin, args, timeoutMs = 15000) {
  return new Promise((resolve, reject) => {
    execFile(bin, args, { timeout: timeoutMs, maxBuffer: 2 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (err) return reject(err);
      resolve(String(stdout || '').trim());
    });
  });
}

async function ensureYtDlpBinary() {
  if (resolvedYtDlpBin) return resolvedYtDlpBin;
  if (ytDlpInitPromise) return await ytDlpInitPromise;

  ytDlpInitPromise = (async () => {
    const envBin = String(process.env.YTDLP_PATH || '').trim();
    const candidates = [envBin, 'yt-dlp'].filter(Boolean);
    for (const c of candidates) {
      try {
        await execFileAsync(c, ['--version'], 4000);
        resolvedYtDlpBin = c;
        return c;
      } catch (e) {}
    }

    // על שרתי Linux (כמו Render), מוריד פעם אחת את הבינארי הרשמי העצמאי ל-/tmp/yt-dlp
    if (process.platform === 'linux') {
      const target = path.join(os.tmpdir(), 'yt-dlp');
      try {
        if (fs.existsSync(target) && fs.statSync(target).size > 1000000) {
          resolvedYtDlpBin = target;
          return target;
        }
        const dlUrl = process.arch === 'arm64'
          ? 'https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp_linux_aarch64'
          : 'https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp_linux';
        const r = await safeFetch(dlUrl, { timeoutMs: 25000 });
        if (r.ok) {
          const buf = Buffer.from(await r.arrayBuffer());
          if (buf.length > 1000000) {
            fs.writeFileSync(target, buf, { mode: 0o755 });
            fs.chmodSync(target, 0o755);
            resolvedYtDlpBin = target;
            return target;
          }
        }
      } catch (e) {}
    }
    return null;
  })().finally(() => { ytDlpInitPromise = null; });

  return await ytDlpInitPromise;
}

function getYtDlpCookiesArgs() {
  const b64 = String(process.env.YTDLP_COOKIES_B64 || '').trim();
  if (!b64) return [];
  const cookiePath = path.join(os.tmpdir(), 'yt_cookies.txt');
  try {
    if (!fs.existsSync(cookiePath)) {
      fs.writeFileSync(cookiePath, Buffer.from(b64, 'base64').toString('utf8'));
    }
    return ['--cookies', cookiePath];
  } catch (e) { return []; }
}

let ytDlpActiveCount = 0;
async function resolveViaYtDlp(youtubeUrl) {
  if (ytDlpActiveCount >= 2) return null; // מניעת עומס CPU על שרת Render חינמי
  const bin = await ensureYtDlpBinary();
  if (!bin) return null;
  ytDlpActiveCount++;
  try {
    const args = [
      '--no-playlist',
      '--no-warnings',
      '-f', 'bestaudio[ext=m4a]/bestaudio/best',
      '--extractor-args', 'youtube:player_client=android_vr,tv,web_embedded,ios',
      '-g',
      ...getYtDlpCookiesArgs(),
      youtubeUrl
    ];
    const out = await execFileAsync(bin, args, 14000);
    const firstUrl = out.split(/\r?\n/).map(s => s.trim()).find(u => /^https?:\/\//i.test(u));
    return firstUrl || null;
  } catch (e) {
    return null;
  } finally {
    ytDlpActiveCount--;
  }
}

async function resolveYoutubeAudioUrl(youtubeUrl) {
  const raw = String(youtubeUrl || '').trim();
  if (!raw) return null;

  // תמיכה בריענון קישור SoundCloud קבוע (מחזיר URL ישיר טרי)
  if (/soundcloud\.com\//i.test(raw)) {
    const sc = await resolveSoundCloudPermalink(raw);
    return sc ? (sc.progressiveUrl || sc.hlsUrl || null) : null;
  }

  let vid = extractYoutubeVideoId(raw);
  if (!vid && !/^https?:\/\//i.test(raw)) {
    const found = await searchYoutubeVideos(raw, 1, 50);
    if (found[0]) vid = found[0].videoId;
  }
  if (!vid) return null;

  const cached = resolvedAudioCache.get(vid);
  if (cached && cached.expiresAt > Date.now()) return cached.url;

  const canonicalUrl = `https://www.youtube.com/watch?v=${vid}`;

  // שלב 1 (עיקרי): שירות fon-downloader הנפרד (yt-dlp + bgutil PO-Token)
  let audioUrl = null;
  if (getDownloaderBase()) {
    const dl = await resolveViaFonDownloader(canonicalUrl, { mode: 'audio' });
    if (dl && dl.streamUrl) audioUrl = dl.streamUrl;
  }

  // שלב 2: Cobalt פרטי אם הוגדר
  if (!audioUrl && process.env.COBALT_API_URL) {
    audioUrl = await resolveViaCobalt(canonicalUrl);
  }

  // שלב 3: Innertube + yt-dlp מקומי כגיבוי בלבד
  if (!audioUrl) audioUrl = await resolveViaInnertube(vid);
  if (!audioUrl) audioUrl = await resolveViaYtDlp(canonicalUrl);

  if (audioUrl) {
    resolvedAudioCache.set(vid, { url: audioUrl, expiresAt: Date.now() + 20 * 60000 });
  }
  return audioUrl || null;
}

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
// מקורות מוזיקה: אתרי WordPress ישראליים + שאיבת שירים מלאים מיוטיוב מכל הסגנונות
// ============================================================================
const DEFAULT_MUSIC_SITES = [
  { name: 'JDN', base: 'https://www.jdn.co.il', latest: 'https://www.jdn.co.il/category/music/feed/' },
  { name: 'המחדש', base: 'https://hm-news.co.il', latest: 'https://hm-news.co.il/feed/' },
  { name: 'אמס', base: 'https://www.emess.co.il', latest: 'https://www.emess.co.il/feed/' }
];

const DEFAULT_ISRAELI_SEED_QUERIES = [
  'אייל גולן שיר מלא',
  'עומר אדם שיר מלא',
  'שלמה ארצי שיר מלא',
  'עידן רייכל שיר מלא',
  'ישי ריבו שיר מלא',
  'חנן בן ארי שיר מלא',
  'טונה שיר מלא',
  'נועה קירל שיר מלא',
  'אריק איינשטיין שיר מלא',
  'יהודה פוליקר שיר מלא',
  'פאר טסי שיר מלא',
  'עדן חסון שיר מלא'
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
    albumArticle: /אלבום/.test(post.title),
    possibleSample: /טעימה|טעימות|דוגמית|סמפלר|sampler|preview/i.test(post.title + ' ' + String(post.html).replace(/<[^>]+>/g, ' ').slice(0, 1500))
  };
}

function matchesRequest(text, names, songTitle) {
  const artistOk = !names.length || names.some(n => nameMatches(text, n));
  const titleOk = !songTitle || nameMatches(text, songTitle);
  return artistOk && titleOk && (names.length > 0 || !!songTitle);
}

// בודק שהקובץ קיים וגדול מספיק כדי להיות שיר מלא (מעל 700KB, לעולם לא 30 שניות)
// עבור SoundCloud נמנעים מבקשת HEAD מוקדמת כדי לא לשרוף טוקן CDN חד-פעמי (האורך >= 95 שניות כבר אומת ב-API!)
async function probeAudio(song) {
  if (String(song.id || '').startsWith('sc_') && (song.durationSeconds || 0) >= 95) {
    return { ...song, sizeBytes: (song.durationSeconds || 180) * 16000 };
  }
  try {
    const isGoogleVideo = /googlevideo\.com\/videoplayback/i.test(song.audioUrl);
    const r = await safeFetch(song.audioUrl, isGoogleVideo
      ? { method: 'GET', timeoutMs: 7000, headers: { 'User-Agent': BROWSER_UA, Range: 'bytes=0-1023' } }
      : { method: 'HEAD', timeoutMs: 7000, headers: { 'User-Agent': BROWSER_UA } });
    if (r.body && r.body.cancel) r.body.cancel().catch(() => {});
    if (r.status === 405 || r.status === 403 || r.status === 501) {
      return isGoogleVideo ? song : { ...song, sizeBytes: 0 };
    }
    if (!r.ok && r.status !== 206) return null;
    const type = String(r.headers.get('content-type') || '').toLowerCase();
    if (type && !/audio|video|octet-stream|mpeg|mp4|webm/.test(type)) return null;
    const contentRange = String(r.headers.get('content-range') || '');
    const rangeTotal = /\/(\d+)$/.exec(contentRange);
    const size = rangeTotal ? Number(rangeTotal[1]) : Number(r.headers.get('content-length') || 0);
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
        .filter(m => body || matchesRequest(mediaFileName(m.url), names, songTitle));
      media = found.find(m => m.kind === 'audio') || found[0] || null;
    } catch (e) {}
    media = media || feedMedia;
    if (media) songs.push({ ...songFromPost(post, media, source), titleMatch: true });
  }));
  return songs;
}

async function findYoutubeFullSongs(names, songTitle, limit = 6) {
  const qBase = [...(names.length ? [names[0]] : []), songTitle].filter(Boolean).join(' ').trim();
  if (!qBase) return [];

  const ytQuery = /מחרוזת|אלבום|הופעה|שיר|רמיקס|קאבר|לייב|פלייליסט/i.test(qBase)
    ? qBase
    : `${qBase} שיר מלא`;

  let candidates = await searchYoutubeVideos(ytQuery, Math.max(8, limit + 4), 50);
  if (!candidates.length && ytQuery !== qBase) {
    candidates = await searchYoutubeVideos(qBase, Math.max(8, limit + 4), 45);
  }
  if (!candidates.length) return [];

  // תעדוף תוצאות שתואמות בכותרת/ערוץ לשם הזמר והשיר המבוקש
  const scored = candidates.map(v => {
    const hay = `${v.title} ${v.author}`;
    const exact = matchesRequest(hay, names, songTitle) ? 2 : (names.some(n => nameMatches(hay, n)) || (songTitle && nameMatches(hay, songTitle)) ? 1 : 0);
    return { v, exact };
  }).sort((a, b) => b.exact - a.exact);

  const topToResolve = scored.slice(0, Math.min(limit, 3));
  const resolved = await Promise.allSettled(topToResolve.map(({ v }) => resolveYoutubeAudioUrl(v.youtubeUrl)));

  const out = [];
  topToResolve.forEach(({ v, exact }, idx) => {
    const audioUrl = resolved[idx].status === 'fulfilled' ? resolved[idx].value : null;
    if (!audioUrl) return;
    const pubMs = v.publishedAtMs || (Date.now() - idx * 1000);
    out.push({
      id: 'yt_' + v.videoId,
      videoId: v.videoId,
      type: 'song',
      title: v.title.slice(0, 150),
      source: v.author ? `יוטיוב - ${v.author}${v.durationText ? ' (' + v.durationText + ')' : ''}` : 'יוטיוב (שיר מלא)',
      pageUrl: v.youtubeUrl,
      youtubeUrl: v.youtubeUrl,
      audioUrl,
      publishedAt: pubMs,
      publishedHe: v.publishedAtMs ? formatDateHe(v.publishedAtMs) : (v.durationText ? `אורך: ${v.durationText}` : ''),
      mediaKind: 'audio',
      downloadAllowed: true,
      albumArticle: false,
      possibleSample: false,
      titleMatch: exact > 0,
      durationText: v.durationText,
      durationSeconds: v.durationSeconds
    });
  });

  return out;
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
  return [...byUrl.values()].sort((a, b) =>
    (Number(b.titleMatch !== false) - Number(a.titleMatch !== false)) ||
    (a.mediaKind === b.mediaKind ? 0 : a.mediaKind === 'audio' ? -1 : 1) ||
    (b.publishedAt - a.publishedAt));
}

/**
 * חיפוש שירים מלאים לפי זמר, סגנון ו/או שם שיר מכל רחבי המוזיקה הישראלית.
 * משלב שאיבה מאתרי מוזיקה ישראליים + חיפוש וחילוץ שירים מלאים מיוטיוב + אימות גודל (מעל 700KB).
 * אם לא נמצא — מחזיר status: 'not_found' (לעולם לא שיר אחר כתחליף).
 */
async function findFullSongs({ artist = '', aliases = [], title = '', limit = 6, extraPageUrls = [] } = {}) {
  const names = buildNameList(artist, aliases);
  const songTitle = cleanSearchTerm(title);
  if (!names.length && !songTitle) {
    const latest = await getMusicCatalog();
    return {
      status: latest.length ? 'ok' : 'not_found', songs: latest.slice(0, limit),
      searched_sources: [...musicSites().map(s => s.name), 'YouTube'], failed_sources: [], blocked_pages: [], commercial_releases: []
    };
  }

  const sites = musicSites();
  const terms = names.length ? names.slice(0, 3) : [songTitle];
  const entries = [];
  const failed = new Set();
  const succeeded = new Set();

  // שלב 1 מהיר (~2 שניות): אתרי המוזיקה + Apple Music metadata + SoundCloud במקביל!
  const commercialPromise = findCommercialReleases(names.length ? names : [songTitle], names.length ? songTitle : '');

  const scPromise = (async () => {
    const baseQ = [...(names.length ? [names[0]] : []), songTitle].filter(Boolean).join(' ').trim();
    const scQueries = [baseQ];
    for (const al of names.slice(1, 3)) scQueries.push([al, songTitle].filter(Boolean).join(' ').trim());
    try {
      const comm = await commercialPromise;
      if (comm && comm[0]) scQueries.push(`${comm[0].artist} ${comm[0].track}`.trim());
    } catch (e) {}
    const list = await findSoundCloudFullSongs(scQueries, names, songTitle, limit);
    if (list.length) succeeded.add('SoundCloud');
    return list;
  })().catch(() => { failed.add('SoundCloud'); return []; });

  await Promise.all(sites.flatMap(site => terms.map(async term => {
    try {
      const posts = await searchSite(site, term);
      succeeded.add(site.name);
      for (const post of posts) entries.push({ post, source: site.name });
    } catch (e) { failed.add(site.name); }
  })));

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

  const blocked = [];
  const [siteSongs, scSongs, commercial] = await Promise.all([
    postsToSongs(uniqueEntries, names, songTitle, blocked),
    scPromise,
    commercialPromise
  ]);

  let fastSongs = [
    ...siteSongs,
    ...scSongs,
    ...musicStore.tracks.filter(t => matchesRequest(t.title + ' ' + mediaFileName(t.audioUrl), names, songTitle))
  ];
  fastSongs = sortSongs(fastSongs).slice(0, limit + 3);
  let songs = (await Promise.all(fastSongs.map(probeAudio))).filter(Boolean).slice(0, limit);

  // שלב 1.5: מקורות מוזיקה חופשיים עולמיים (Audius + Internet Archive) אם אין עדיין תוצאות מספיקות
  if (songs.length < Math.min(2, limit)) {
    const gq = [...(names.length ? [names[0]] : []), songTitle].filter(Boolean).join(' ').trim();
    if (gq) {
      const [audList, iaList] = await Promise.all([
        searchAudiusTracks(gq, 4).catch(() => []),
        searchInternetArchiveMedia(gq, { mediaType: 'audio', limit: 3 }).catch(() => [])
      ]);
      if (audList.length) succeeded.add('Audius');
      if (iaList.length) succeeded.add('Internet Archive');
      const extra = [...audList, ...iaList].filter(it => !songs.some(s => s.audioUrl === it.audioUrl));
      songs = [...songs, ...extra].slice(0, limit);
    }
  }

  // שלב 2 (גיבוי כשאין שיר מלא במקורות החופשיים): חילוץ מ-YouTube
  if (!songs.length) {
    try {
      const ytSongs = await findYoutubeFullSongs(names, songTitle, limit);
      if (ytSongs.length) {
        succeeded.add('YouTube');
        songs = (await Promise.all(ytSongs.slice(0, limit + 2).map(probeAudio))).filter(Boolean).slice(0, limit);
      }
    } catch (e) { failed.add('YouTube'); }
  }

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
// שירותי הורדת שירים ווידאו עולמיים חופשיים (Audius, Internet Archive, Dailymotion, PeerTube, Telegram ציבורי)
// ============================================================================
async function searchAudiusTracks(query, limit = 5) {
  const q = String(query || '').trim();
  if (!q) return [];
  try {
    const raw = await fetchTextSafe(`https://api.audius.co/v1/tracks/search?query=${encodeURIComponent(q)}&limit=${Math.min(12, limit + 3)}`, 7500);
    const j = JSON.parse(raw || '{}');
    const out = [];
    for (const t of (Array.isArray(j.data) ? j.data : [])) {
      if (!t || !t.id || !t.title) continue;
      const artist = (t.user && (t.user.name || t.user.handle)) || '';
      const fullTitle = artist && !String(t.title).toLowerCase().includes(artist.toLowerCase()) ? `${artist} - ${t.title}` : String(t.title);
      if (BLOCKED_CONTENT_RE.test(fullTitle)) continue;
      const dur = Math.round(Number(t.duration) || 0);
      const streamUrl = `https://api.audius.co/v1/tracks/${encodeURIComponent(t.id)}/stream`;
      const pageUrl = t.permalink ? `https://audius.co${t.permalink}` : streamUrl;
      out.push({
        id: itemIdFor('aud_' + t.id),
        type: 'song',
        title: fullTitle.slice(0, 120),
        artist,
        audioUrl: streamUrl,
        pageUrl,
        source: 'Audius',
        durationSec: dur,
        durationText: formatDurationSeconds(dur),
        publishedAtMs: Date.parse(t.release_date || t.created_at || '') || 0,
        publishedHe: formatDateHe(Date.parse(t.release_date || t.created_at || '') || 0),
        downloadAllowed: true
      });
      if (out.length >= limit) break;
    }
    return out;
  } catch (e) {
    return [];
  }
}

async function searchInternetArchiveMedia(query, { mediaType = 'audio', limit = 5 } = {}) {
  const q = String(query || '').trim();
  if (!q) return [];
  const mt = mediaType === 'video' || mediaType === 'movies' ? 'movies' : 'audio';
  try {
    const safeQ = q.replace(/["()]/g, ' ').trim();
    const searchUrl = `https://archive.org/advancedsearch.php?q=${encodeURIComponent(`mediatype:(${mt}) AND (${safeQ})`)}&fl[]=identifier&fl[]=title&fl[]=creator&fl[]=publicdate&rows=${Math.min(8, limit + 2)}&output=json`;
    const raw = await fetchTextSafe(searchUrl, 8000);
    const j = JSON.parse(raw || '{}');
    const docs = (j.response && Array.isArray(j.response.docs)) ? j.response.docs : [];
    const results = [];
    await Promise.all(docs.slice(0, Math.min(5, limit + 1)).map(async d => {
      if (!d || !d.identifier) return;
      try {
        const mRaw = await fetchTextSafe(`https://archive.org/metadata/${encodeURIComponent(d.identifier)}`, 6500);
        const mj = JSON.parse(mRaw || '{}');
        const files = Array.isArray(mj.files) ? mj.files : [];
        const extRe = mt === 'movies' ? /\.mp4$/i : /\.(mp3|m4a|ogg)$/i;
        const picked = files
          .filter(f => f && f.name && extRe.test(f.name) && Number(f.size || 0) > 25000 && Number(f.size || 0) < 180 * 1024 * 1024)
          .sort((a, b) => (Number(a.size) || 0) - (Number(b.size) || 0))[0];
        if (!picked) return;
        const title = String(d.title || d.identifier).slice(0, 120);
        if (BLOCKED_CONTENT_RE.test(title)) return;
        const dlUrl = `https://archive.org/download/${encodeURIComponent(d.identifier)}/${encodeURIComponent(picked.name)}`;
        const dur = Math.round(Number(picked.length) || 0);
        const pubMs = Date.parse(d.publicdate || '') || 0;
        results.push({
          id: itemIdFor('ia_' + d.identifier),
          type: mt === 'movies' ? 'video' : 'song',
          title,
          artist: Array.isArray(d.creator) ? d.creator.join(', ') : String(d.creator || ''),
          audioUrl: dlUrl,
          mediaUrl: dlUrl,
          pageUrl: `https://archive.org/details/${encodeURIComponent(d.identifier)}`,
          source: 'Internet Archive',
          durationSec: dur,
          durationText: formatDurationSeconds(dur),
          publishedAtMs: pubMs,
          publishedHe: formatDateHe(pubMs),
          downloadAllowed: true
        });
      } catch (e) {}
    }));
    return results.slice(0, limit);
  } catch (e) {
    return [];
  }
}

async function searchDailymotionVideos(query, limit = 5) {
  const q = String(query || '').trim();
  if (!q) return [];
  try {
    const raw = await fetchTextSafe(`https://api.dailymotion.com/videos?search=${encodeURIComponent(q)}&fields=id,title,duration,url,owner.screenname,created_time&limit=${Math.min(10, limit + 2)}`, 7500);
    const j = JSON.parse(raw || '{}');
    const out = [];
    for (const v of (Array.isArray(j.list) ? j.list : [])) {
      if (!v || !v.id || !v.url) continue;
      const title = decodeBasicEntities(v.title || '');
      if (!title || BLOCKED_CONTENT_RE.test(title)) continue;
      const dur = Math.round(Number(v.duration) || 0);
      const pubMs = v.created_time ? Number(v.created_time) * 1000 : 0;
      out.push({
        id: itemIdFor('dm_' + v.id),
        type: 'video',
        title: title.slice(0, 120),
        author: v['owner.screenname'] || 'Dailymotion',
        pageUrl: v.url,
        youtubeUrl: v.url, // compatible with fon-downloader yt-dlp pipeline
        audioUrl: '',
        source: 'Dailymotion',
        durationSec: dur,
        durationText: formatDurationSeconds(dur),
        publishedAtMs: pubMs,
        publishedHe: formatDateHe(pubMs),
        downloadAllowed: true
      });
      if (out.length >= limit) break;
    }
    return out;
  } catch (e) {
    return [];
  }
}

async function searchPeerTubeVideos(query, limit = 5) {
  const q = String(query || '').trim();
  if (!q) return [];
  try {
    const raw = await fetchTextSafe(`https://sepiasearch.org/api/v1/search/videos?search=${encodeURIComponent(q)}&count=${Math.min(10, limit + 2)}&nsfw=false`, 7500);
    const j = JSON.parse(raw || '{}');
    const out = [];
    for (const v of (Array.isArray(j.data) ? j.data : [])) {
      if (!v || !v.url || !v.name) continue;
      const title = decodeBasicEntities(v.name);
      if (!title || BLOCKED_CONTENT_RE.test(title)) continue;
      const dur = Math.round(Number(v.duration) || 0);
      const pubMs = Date.parse(v.publishedAt || '') || 0;
      out.push({
        id: itemIdFor('pt_' + (v.shortUUID || v.uuid || v.url)),
        type: 'video',
        title: title.slice(0, 120),
        author: (v.account && (v.account.displayName || v.account.name)) || 'PeerTube',
        pageUrl: v.url,
        youtubeUrl: v.url, // downloadable via fon-downloader yt-dlp
        audioUrl: '',
        source: 'PeerTube',
        durationSec: dur,
        durationText: formatDurationSeconds(dur),
        publishedAtMs: pubMs,
        publishedHe: formatDateHe(pubMs),
        downloadAllowed: true
      });
      if (out.length >= limit) break;
    }
    return out;
  } catch (e) {
    return [];
  }
}

async function extractTelegramPostMedia(url) {
  const clean = String(url || '').trim();
  const m = /(?:t\.me|telegram\.me|telegram\.dog)\/(?:s\/)?([a-zA-Z0-9_]{3,64})\/(\d+)/i.exec(clean);
  if (!m) return null;
  const channel = m[1];
  const postId = m[2];
  for (const target of [`https://t.me/${channel}/${postId}?embed=1&single=1`, `https://t.me/s/${channel}/${postId}`]) {
    try {
      const html = await fetchTextSafe(target, 9000, 2 * 1024 * 1024, { 'User-Agent': BROWSER_UA });
      const vidM = /<video[^>]+src=["'](https?:\/\/[^"']+)["']/i.exec(html) || /<source[^>]+src=["'](https?:\/\/[^"']+)["']/i.exec(html);
      const audM = /<audio[^>]+src=["'](https?:\/\/[^"']+)["']/i.exec(html) || /data-audio-src=["'](https?:\/\/[^"']+)["']/i.exec(html);
      const imgM = /background-image:url\(['"]?(https?:\/\/cdn[^'")\s]+)['"]?\)/i.exec(html);
      const textM = /<div class="tgme_widget_message_text[^"]*"[^>]*>([\s\S]*?)<\/div>/i.exec(html)
        || /<meta property="og:description" content="([^"]+)"/i.exec(html);
      const rawText = textM ? decodeBasicEntities(textM[1].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()) : '';
      const mediaUrl = decodeBasicEntities((vidM && vidM[1]) || (audM && audM[1]) || '');
      const imageUrl = decodeBasicEntities((imgM && imgM[1]) || '');
      if (!mediaUrl && !imageUrl && !rawText) continue;
      return {
        id: itemIdFor(`tg_${channel}_${postId}`),
        type: vidM ? 'video' : (audM ? 'song' : 'telegram_post'),
        channel,
        postId,
        title: (rawText || `פוסט ${postId} מערוץ ${channel}`).slice(0, 110),
        text: rawText.slice(0, 2500),
        audioUrl: mediaUrl,
        mediaUrl,
        imageUrl,
        pageUrl: `https://t.me/${channel}/${postId}`,
        youtubeUrl: `https://t.me/${channel}/${postId}`,
        source: `Telegram @${channel}`,
        downloadAllowed: !!mediaUrl
      };
    } catch (e) {}
  }
  return null;
}

async function searchPublicTelegramChannel(channelOrUrl, query = '', limit = 6) {
  let ch = String(channelOrUrl || '').trim();
  const postHit = await extractTelegramPostMedia(ch);
  if (postHit) return [postHit];

  ch = ch.replace(/^https?:\/\/(?:www\.)?(?:t\.me|telegram\.me|telegram\.dog)\/(?:s\/)?/i, '')
    .replace(/^@/, '')
    .replace(/[/?#].*$/, '')
    .trim();
  if (!/^[a-zA-Z0-9_]{3,64}$/.test(ch)) return [];

  const q = String(query || '').trim();
  const target = `https://t.me/s/${encodeURIComponent(ch)}${q ? `?q=${encodeURIComponent(q)}` : ''}`;
  try {
    const html = await fetchTextSafe(target, 9500, 3 * 1024 * 1024, { 'User-Agent': BROWSER_UA });
    const chunks = html.split(/<div class="tgme_widget_message_wrap/i).slice(1);
    const items = [];
    for (const blk of chunks.reverse()) {
      const postM = /data-post="([^"]+)"/i.exec(blk);
      const postSlug = postM ? postM[1] : '';
      const vidM = /<video[^>]+src=["'](https?:\/\/[^"']+)["']/i.exec(blk) || /<source[^>]+src=["'](https?:\/\/[^"']+)["']/i.exec(blk);
      const audM = /<audio[^>]+src=["'](https?:\/\/[^"']+)["']/i.exec(blk);
      const docTitleM = /<div class="tgme_widget_message_document_title[^"]*"[^>]*>([\s\S]*?)<\/div>/i.exec(blk);
      const textM = /<div class="tgme_widget_message_text[^"]*"[^>]*>([\s\S]*?)<\/div>/i.exec(blk);
      const imgM = /tgme_widget_message_photo_wrap[\s\S]{0,400}?background-image:url\(['"]?(https?:\/\/[^'")\s]+)['"]?\)/i.exec(blk);
      const timeM = /<time[^>]+datetime="([^"]+)"/i.exec(blk);

      const mediaUrl = decodeBasicEntities((vidM && vidM[1]) || (audM && audM[1]) || '');
      const docTitle = docTitleM ? decodeBasicEntities(docTitleM[1].replace(/<[^>]+>/g, '').trim()) : '';
      const msgText = textM ? decodeBasicEntities(textM[1].replace(/<br\s*\/?>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()) : '';
      const imgUrl = imgM ? decodeBasicEntities(imgM[1]) : '';
      if (!mediaUrl && !docTitle && !msgText && !imgUrl) continue;

      const title = (docTitle || msgText || `פוסט ${postSlug || ch}`).slice(0, 110);
      if (BLOCKED_CONTENT_RE.test(title)) continue;
      const pubMs = timeM ? (Date.parse(timeM[1]) || 0) : 0;
      const pageUrl = postSlug ? `https://t.me/${postSlug}` : `https://t.me/s/${ch}`;
      items.push({
        id: itemIdFor('tg_' + (postSlug || title)),
        type: vidM ? 'video' : (audM ? 'song' : 'telegram_post'),
        title,
        text: msgText.slice(0, 600),
        audioUrl: mediaUrl,
        mediaUrl,
        imageUrl: imgUrl,
        pageUrl,
        youtubeUrl: pageUrl,
        source: `Telegram @${ch}`,
        publishedAtMs: pubMs,
        publishedHe: formatDateHe(pubMs),
        hasMedia: !!(mediaUrl || imgUrl),
        downloadAllowed: !!mediaUrl
      });
      if (items.length >= limit) break;
    }
    return items;
  } catch (e) {
    return [];
  }
}

async function searchGlobalMedia({ query = '', mediaType = 'audio', source = 'all', telegramChannel = '', limit = 6 } = {}) {
  const q = String(query || '').trim();
  const src = String(source || 'all').toLowerCase();
  const isVideo = /video|mp4|וידאו|סרטון/i.test(String(mediaType || ''));
  const tasks = [];

  if (telegramChannel || /^https?:\/\/(?:www\.)?(?:t\.me|telegram\.me)\//i.test(q)) {
    tasks.push(searchPublicTelegramChannel(telegramChannel || q, telegramChannel ? q : '', limit));
  }
  if (q && (!telegramChannel || src === 'all')) {
    if (!isVideo) {
      if (src === 'all' || src === 'audius') tasks.push(searchAudiusTracks(q, Math.min(4, limit)));
      if (src === 'all' || src === 'soundcloud') tasks.push(findSoundCloudFullSongs([q], [], q, Math.min(4, limit)));
      if (src === 'all' || src === 'archive') tasks.push(searchInternetArchiveMedia(q, { mediaType: 'audio', limit: Math.min(3, limit) }));
    } else {
      if (src === 'all' || src === 'dailymotion') tasks.push(searchDailymotionVideos(q, Math.min(4, limit)));
      if (src === 'all' || src === 'peertube') tasks.push(searchPeerTubeVideos(q, Math.min(4, limit)));
      if (src === 'all' || src === 'archive') tasks.push(searchInternetArchiveMedia(q, { mediaType: 'video', limit: Math.min(3, limit) }));
    }
  }

  const settled = await Promise.allSettled(tasks);
  const items = [];
  const seen = new Set();
  for (const r of settled) {
    if (r.status !== 'fulfilled' || !Array.isArray(r.value)) continue;
    for (const it of r.value) {
      const k = it.audioUrl || it.pageUrl || it.id;
      if (!k || seen.has(k)) continue;
      seen.add(k);
      items.push(it);
    }
  }
  return items.slice(0, limit);
}

// ============================================================================
// מאגר הסינגלים והלהיטים האחרונים — מתרענן כל 30 דקות (שירים מלאים בלבד)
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
    ...sources.map(async src => collect(parseFeedPosts(await fetchTextSafe(src.url, 8000)), src.name)),
    ...musicSites().map(async site => collect(await searchSite(site, 'סינגל'), site.name)),
    ...DEFAULT_ISRAELI_SEED_QUERIES.slice(0, 4).map(async q => {
      const cleanQ = q.replace(/\s*שיר מלא$/i, '').trim();
      const scList = await findSoundCloudFullSongs([cleanQ], [cleanQ], '', 1).catch(() => []);
      if (scList[0]) { found.push(scList[0]); return; }
      const vids = await searchYoutubeVideos(q, 1, 60);
      if (!vids[0]) return;
      const audioUrl = await resolveYoutubeAudioUrl(vids[0].youtubeUrl).catch(() => null);
      if (audioUrl) {
        found.push({
          id: 'yt_' + vids[0].videoId,
          videoId: vids[0].videoId,
          type: 'song',
          title: vids[0].title.slice(0, 150),
          source: 'YouTube ישראל (שיר מלא)',
          pageUrl: vids[0].youtubeUrl,
          youtubeUrl: vids[0].youtubeUrl,
          audioUrl,
          publishedAt: vids[0].publishedAtMs || Date.now(),
          publishedHe: vids[0].publishedAtMs ? formatDateHe(vids[0].publishedAtMs) : (vids[0].durationText ? `אורך: ${vids[0].durationText}` : ''),
          mediaKind: 'audio',
          downloadAllowed: true,
          albumArticle: false,
          possibleSample: false
        });
      }
    })
  ]);

  if (found.length) {
    musicStore.tracks = sortSongs(found).slice(0, 70);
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
// חיפוש פודקאסטים, רדיו ותכניות טלוויזיה + שליפת פרקים (RSS + YouTube)
// ============================================================================
function isPlayableAudioUrl(url, mime) {
  const u = String(url || '').toLowerCase();
  const m = String(mime || '').toLowerCase();
  if (/\.(jpg|jpeg|png|gif|webp|svg|pdf)(\?|$)/i.test(u) || m.startsWith('image/')) return false;
  if (m.startsWith('audio/') || /\.(mp3|m4a|aac|wav|ogg|opus|webm)(\?|$)/i.test(u)) return true;
  if (m.startsWith('video/mp4') || /\.mp4(\?|$)/i.test(u)) return true;
  if (/googlevideo\.com\/videoplayback/i.test(u)) return true;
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
      const itunesUrl = `https://itunes.apple.com/search?term=${encodeURIComponent(query)}&media=podcast&country=IL&limit=8`;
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

  // אם לא נמצא RSS מתאים, מאפשר שליפה ישירה מתוכניות/פודקאסטים ביוטיוב
  if (!matches.length && q.length >= 2) {
    const ytShowId = 'yt_show_' + itemIdFor(q).slice(3);
    const ytShow = {
      id: ytShowId,
      category: 'תכניות ופודקאסטים מיוטיוב',
      name: `${query} (מיוטיוב)`,
      keywords: [q],
      type: 'audio_rss',
      url: `ytsearch:${query}`,
      description: `פרקים וקטעים עבור "${query}" מתוך יוטיוב.`
    };
    dynamicPodcastsCache[ytShowId] = ytShow;
    matches.push(ytShow);
  }

  return matches;
}

async function fetchShowEpisodes(feedUrl, limit = 15) {
  const rawUrl = String(feedUrl || '').trim();

  // תמיכה בתוכניות טלוויזיה, רדיו ופודקאסטים המבוססים על YouTube (ytsearch: או קישור YouTube)
  if (rawUrl.startsWith('ytsearch:') || /youtube\.com|youtu\.be/i.test(rawUrl)) {
    const searchQuery = rawUrl.startsWith('ytsearch:') ? rawUrl.slice(9).trim() : rawUrl;
    const singleVid = extractYoutubeVideoId(rawUrl);

    if (singleVid) {
      const resolved = await resolveYoutubeAudioUrl(rawUrl);
      const ep = {
        index: 1,
        guid: singleVid,
        title: 'פרק / סרטון מיוטיוב',
        summary: '',
        pubDate: '',
        publishedAt: Date.now(),
        audioUrl: resolved || rawUrl
      };
      return { showTitle: 'יוטיוב', episodes: resolved ? [ep] : [], headlines: [{ index: 1, title: ep.title, summary: '', pubDate: '' }] };
    }

    // 1. ניסיון ראשון למציאת RSS רשמי פעיל ב-Apple Podcasts ישראל (עובד ב-100% ללא חסימות יוטיוב!)
    const cleanPodcastQ = searchQuery.replace(/\b(פודקאסט|פרק מלא|תוכנית מלאה|תכנית מלאה|קטעים מלאים|מערכונים מלא)\b/g, '').replace(/\s+/g, ' ').trim();
    if (cleanPodcastQ.length >= 2) {
      try {
        const itunesUrl = `https://itunes.apple.com/search?term=${encodeURIComponent(cleanPodcastQ)}&media=podcast&country=IL&limit=4`;
        const ij = JSON.parse(await fetchTextSafe(itunesUrl, 6500));
        const matchPod = (ij.results || []).find(it => it.feedUrl && !BLOCKED_CONTENT_RE.test(it.collectionName || '') && nameMatches(it.collectionName + ' ' + (it.artistName || ''), cleanPodcastQ.split(' ').slice(0, 2).join(' ')));
        if (matchPod && matchPod.feedUrl) {
          const rssRes = await fetchShowEpisodes(matchPod.feedUrl, limit);
          if (rssRes.episodes && rssRes.episodes.length > 0) return rssRes;
        }
      } catch (e) {}
    }

    // 2. חיפוש ביוטיוב + גיבוי פרקים/קטעים מלאים מ-SoundCloud
    const videos = await searchYoutubeVideos(searchQuery, Math.min(limit, 8), 60);
    const resolvedList = await Promise.allSettled(
      videos.slice(0, Math.min(3, videos.length)).map(v => resolveYoutubeAudioUrl(v.youtubeUrl))
    );

    const episodes = [];
    videos.forEach((v, idx) => {
      const resolvedUrl = idx < resolvedList.length && resolvedList[idx].status === 'fulfilled' ? resolvedList[idx].value : null;
      if (!resolvedUrl) return;
      episodes.push({
        index: episodes.length + 1,
        guid: v.videoId,
        title: v.title,
        summary: `${v.author ? v.author + ' • ' : ''}${v.durationText || ''}`.trim(),
        pubDate: v.durationText ? `אורך: ${v.durationText}` : '',
        publishedAt: v.publishedAtMs || (Date.now() - idx * 1000),
        audioUrl: resolvedUrl
      });
    });

    if (!episodes.length && cleanPodcastQ.length >= 2) {
      const scEps = await findSoundCloudFullSongs([cleanPodcastQ, searchQuery], [cleanPodcastQ.split(' ')[0]], '', Math.min(limit, 6)).catch(() => []);
      for (const s of scEps) {
        episodes.push({
          index: episodes.length + 1,
          guid: s.id,
          title: s.title,
          summary: s.source,
          pubDate: s.publishedHe || s.durationText || '',
          publishedAt: s.publishedAt || Date.now(),
          audioUrl: s.audioUrl,
          pageUrl: s.pageUrl || '',
          hlsUrl: s.hlsUrl || '',
          altAudioUrls: s.altAudioUrls || []
        });
      }
    }

    const headlines = (episodes.length ? episodes : videos).slice(0, 10).map((e, i) => ({
      index: i + 1,
      title: e.title,
      summary: e.summary || e.author || '',
      pubDate: e.pubDate || e.durationText || ''
    }));

    return { showTitle: cleanPodcastQ || searchQuery, episodes, headlines };
  }

  const xml = await fetchTextSafe(rawUrl, 11000, 15 * 1024 * 1024);
  const parsed = xmlParser.parse(xml);
  const ch = (parsed.rss && parsed.rss.channel) || parsed.feed || {};
  const showTitle = decodeBasicEntities(nodeText(ch.title) || '');
  const rawItems = ch.item || ch.entry || [];
  const list = (Array.isArray(rawItems) ? rawItems : [rawItems]).filter(Boolean)
    .map((it, pos) => ({ it, pos, ms: Date.parse(nodeText(it.pubDate || it.published) || '') || 0 }));
  if (list.every(x => x.ms)) list.sort((a, b) => b.ms - a.ms || a.pos - b.pos);

  const isHourlyNewsFeed = /spreaker\.com\/show\/6095076|omny\.fm\/shows\/newsbulletin/i.test(rawUrl);
  const parseItunesSec = v => {
    const s = String(v || '').trim();
    if (!s) return 0;
    if (/^\d+$/.test(s)) return Number(s);
    return parseDurationToSeconds(s);
  };

  let episodes = [];
  const headlines = [];

  for (let i = 0; i < list.length; i++) {
    const { it, ms } = list[i];
    const title = decodeBasicEntities(nodeText(it.title) || `פרק ${i + 1}`);
    if (BLOCKED_CONTENT_RE.test(title)) continue;
    const summary = decodeBasicEntities(nodeText(it.description || it['itunes:summary'] || it.summary) || '').slice(0, 220);
    const guid = decodeBasicEntities(nodeText(it.guid) || it.id || title);
    const pubDate = formatDateHe(ms);
    const durationSec = parseItunesSec(nodeText(it['itunes:duration']));

    if (headlines.length < 10) headlines.push({ index: headlines.length + 1, title, summary, pubDate, durationSec });

    const encs = [].concat(it.enclosure || [], it['media:content'] || []);
    for (const enc of encs) {
      const u = decodeEntities((enc && (enc['@_url'] || enc.url)) || '');
      const tp = (enc && (enc['@_type'] || enc.type)) || '';
      if (u && isPlayableAudioUrl(u, tp)) {
        episodes.push({ index: episodes.length + 1, guid: String(guid).slice(0, 120), title, summary, pubDate, publishedAt: ms, durationSec, audioUrl: u });
        break;
      }
    }
    if (episodes.length >= (isHourlyNewsFeed ? Math.max(limit, 10) : limit)) break;
  }

  if (isHourlyNewsFeed && episodes.length) {
    const shortBulletins = episodes.filter(e => !e.durationSec || (e.durationSec >= 30 && e.durationSec <= 600));
    if (shortBulletins.length) episodes = shortBulletins.slice(0, limit);
    else episodes = episodes.slice(0, limit);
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
