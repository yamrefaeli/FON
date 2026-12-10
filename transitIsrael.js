// ============================================================================
// מנוע תחבורה ציבורית ישראלית: SIRI (CurlBus) בעדיפות ראשונה + משרד התחבורה (OpenBus Stride / BusNearby)
// ============================================================================

const UA = 'KavAI-Transit/5.2 (+https://fon-lhp3.onrender.com)';

// מילון מפעילי תחבורה ציבורית רשמיים של משרד התחבורה לפי operator_id ב-SIRI/GTFS
const IL_OPERATORS = {
  '2': 'רכבת ישראל',
  '3': 'אגד',
  '4': 'אגד תעבורה',
  '5': 'דן',
  '6': 'ש.א.מ',
  '7': 'נסיעות ותיירות',
  '8': 'ג.ב. טורס',
  '14': 'נתיב אקספרס',
  '15': 'מטרופולין',
  '16': 'סופרבוס',
  '18': 'קווים',
  '20': 'כרמלית',
  '21': 'כפיר רכבת קלה',
  '22': 'תבל רכבת קלה',
  '23': 'גלים',
  '24': 'גולן',
  '25': 'אלקטרה אפיקים',
  '31': 'דן בדרום',
  '32': 'דן באר שבע',
  '33': 'כבל אקספרס',
  '34': 'תנופה',
  '35': 'בית שמש אקספרס',
  '37': 'אקסטרה',
  '38': 'אקסטרה ירושלים',
  '42': 'ירושלים-רמאללה',
  '44': 'ירושלים-אבו תור',
  '45': 'ירושלים-אל ווסט',
  '47': 'ירושלים-הר הזיתים',
  '49': 'ירושלים-עיסאוויה',
  '50': 'ירושלים-דרום',
  '51': 'ירושלים-צור באהר',
  '91': 'מוניות שירות'
};

function operatorNameHe(operatorId, rawName = '') {
  const clean = String(rawName || '').trim();
  if (clean && !/^\d+$/.test(clean)) return clean;
  const id = String(operatorId || '').trim();
  return IL_OPERATORS[id] || clean || '';
}

function getIsraelTodayStr(date = new Date()) {
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jerusalem' }).format(date);
  } catch (e) {
    return date.toISOString().slice(0, 10);
  }
}

function fmtTimeIsrael(msOrIso) {
  const d = typeof msOrIso === 'number' ? new Date(msOrIso) : new Date(msOrIso);
  if (!Number.isFinite(d.getTime())) return '';
  try {
    return new Intl.DateTimeFormat('he-IL', {
      timeZone: 'Asia/Jerusalem',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false
    }).format(d);
  } catch (e) {
    return d.toISOString().slice(11, 16);
  }
}

const siriRawCache = new Map();

// שליפת JSON מלא של CurlBus SIRI (כולל גם stop_info וגם visits!) עם מטמון קצר של 20 שניות
async function fetchCurlBusFull(stopCode, { edgeCacheBase = '', downloaderSecret = '', timeoutMs = 5500 } = {}) {
  const code = String(stopCode || '').replace(/\D/g, '');
  if (code.length < 4 || code.length > 5) return null;

  const hit = siriRawCache.get(code);
  if (hit && Date.now() - hit.at < 20000) return hit.data;

  const endpoints = [];
  if (edgeCacheBase) {
    const h = { Accept: 'application/json', 'User-Agent': UA };
    if (downloaderSecret) h['x-downloader-secret'] = downloaderSecret;
    endpoints.push({ url: `${edgeCacheBase}/cache/siri/${encodeURIComponent(code)}`, headers: h, ms: Math.min(timeoutMs, 4000) });
  }
  endpoints.push({
    url: `https://curlbus.app/${encodeURIComponent(code)}`,
    headers: { Accept: 'application/json', 'User-Agent': UA },
    ms: timeoutMs
  });

  for (const ep of endpoints) {
    try {
      const r = await fetch(ep.url, { headers: ep.headers, signal: AbortSignal.timeout(ep.ms) });
      if (!r.ok) continue;
      const parsed = await r.json().catch(() => null);
      if (parsed && (parsed.stop_info || parsed.visits)) {
        siriRawCache.set(code, { at: Date.now(), data: parsed });
        while (siriRawCache.size > 150) siriRawCache.delete(siriRawCache.keys().next().value);
        return parsed;
      }
    } catch (e) {}
  }
  return null;
}

// חילוץ אובייקט תחנה נקי מתוך תשובת SIRI (CurlBus stop_info)
function parseStopFromCurlBus(code, curlBusJson, cleanText = s => String(s || '').trim()) {
  const si = curlBusJson && curlBusJson.stop_info;
  if (!si) return null;
  const nameObj = si.name || {};
  const addr = si.address || {};
  const cityObj = addr.city_multilingual || {};
  const name = cleanText(nameObj.HE || nameObj.EN || (typeof si.name === 'string' ? si.name : '') || `תחנה ${code}`);
  const city = cleanText(cityObj.HE || addr.city || '');
  const street = cleanText(addr.street || '');
  const lat = Number(si.location && si.location.lat);
  const lon = Number(si.location && si.location.lon);
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  return {
    code,
    name,
    street,
    city,
    lat,
    lon,
    source: 'SIRI',
    label: `תחנה ${code} - ${name}${city ? ', ' + city : ''}`,
    spec: { location: { latLng: { latitude: lat, longitude: lon } } }
  };
}

// חיפוש תחנות לפי מספר או שם דרך BusNearby (מבוסס GTFS משרד התחבורה)
async function searchStopsBusNearby(query, limit = 5, timeoutMs = 5500) {
  const q = String(query || '').trim();
  if (!q) return [];
  try {
    const r = await fetch(`https://app.busnearby.co.il/stopSearch?query=${encodeURIComponent(q)}&locale=he`, {
      headers: { Accept: 'application/json', 'User-Agent': UA },
      signal: AbortSignal.timeout(timeoutMs)
    });
    if (!r.ok) return [];
    const rows = await r.json().catch(() => []);
    if (!Array.isArray(rows)) return [];
    return rows.filter(x => x && x.stop_code && Number.isFinite(Number(x.latitude))).slice(0, limit).map(x => {
      const code = String(x.stop_code).trim();
      const name = String(x.stop_name || `תחנה ${code}`).trim();
      const address = String(x.address || '').trim();
      const city = address.includes(',') ? address.split(',').pop().trim() : '';
      const lat = Number(x.latitude);
      const lon = Number(x.longitude);
      return {
        code,
        name,
        city,
        address,
        lat,
        lon,
        source: 'BusNearby',
        label: `תחנה ${code} - ${name}${city ? ', ' + city : (address ? ', ' + address : '')}`,
        spec: { location: { latLng: { latitude: lat, longitude: lon } } }
      };
    });
  } catch (e) {
    return [];
  }
}

// שליפת פרטי תחנה מעודכנים מ-OpenBus Stride (משרד התחבורה GTFS) עם סינון תאריך עדכני
async function fetchStopFromStride(code, timeoutMs = 6500) {
  const today = getIsraelTodayStr();
  const yesterday = getIsraelTodayStr(new Date(Date.now() - 86400000));
  const urls = [
    `https://open-bus-stride-api.hasadna.org.il/gtfs_stops/list?code=${encodeURIComponent(code)}&date_from=${yesterday}&date_to=${today}&limit=5`,
    `https://open-bus-stride-api.hasadna.org.il/gtfs_stops/list?code=${encodeURIComponent(code)}&limit=5`
  ];
  for (const u of urls) {
    try {
      const r = await fetch(u, { headers: { Accept: 'application/json', 'User-Agent': UA }, signal: AbortSignal.timeout(timeoutMs) });
      if (!r.ok) continue;
      const rows = await r.json().catch(() => []);
      const hit = Array.isArray(rows)
        ? rows.find(x => String(x.code) === String(code) && Number.isFinite(Number(x.lat)) && Number.isFinite(Number(x.lon)))
        : null;
      if (hit) {
        const name = String(hit.name || `תחנה ${code}`).trim();
        const city = String(hit.city || '').trim();
        const lat = Number(hit.lat);
        const lon = Number(hit.lon);
        return {
          code: String(code),
          gtfsStopId: hit.id,
          name,
          city,
          lat,
          lon,
          source: 'MOT-Stride',
          label: `תחנה ${code} - ${name}${city ? ', ' + city : ''}`,
          spec: { location: { latLng: { latitude: lat, longitude: lon } } }
        };
      }
    } catch (e) {}
  }
  return null;
}

// פענוח מפורט של זמני הגעה בזמן אמת מתוך CurlBus SIRI (כולל מפעיל, יעד וסינון לפי קו)
function parseLiveArrivalsFromCurlBus(code, curlBusJson, { lineFilter = '', limit = 10 } = {}) {
  if (!curlBusJson || !curlBusJson.visits) return null;
  const rawList = Array.isArray(curlBusJson.visits[code])
    ? curlBusJson.visits[code]
    : Object.values(curlBusJson.visits).flat().filter(Boolean);
  const now = Date.now();
  const cleanFilter = String(lineFilter || '').replace(/^קו\s*/i, '').trim().toLowerCase();

  let arrivals = rawList
    .map(v => {
      const routeInfo = (v.static_info && v.static_info.route) || {};
      const line = String(v.line_name || routeInfo.short_name || v.route_short_name || '').trim();
      const etaMs = Date.parse(v.eta || v.expected_arrival || '');
      if (!line || !Number.isFinite(etaMs) || etaMs < now - 60000) return null;
      const minutes = Math.max(0, Math.round((etaMs - now) / 60000));
      const destObj = routeInfo.destination || {};
      const destName = String((destObj.name && (destObj.name.HE || destObj.name.EN)) || '').trim();
      const op = operatorNameHe(v.operator_id, v.operator_name);
      return {
        line,
        eta: fmtTimeIsrael(etaMs),
        etaMs,
        minutes,
        operator: op,
        destination: destName,
        vehicleRef: v.vehicle_ref || ''
      };
    })
    .filter(Boolean)
    .sort((a, b) => a.etaMs - b.etaMs);

  const allLinesAtStop = [...new Set(arrivals.map(a => a.line))];
  if (cleanFilter) {
    arrivals = arrivals.filter(a => a.line.toLowerCase() === cleanFilter);
  }
  arrivals = arrivals.slice(0, limit);

  if (!arrivals.length) {
    return {
      stopCode: code,
      arrivals: [],
      allLinesAtStop,
      summaryHe: cleanFilter
        ? `קו ${cleanFilter} אינו מדווח כרגע בזמן אמת ב-SIRI לתחנה ${code}.`
        : ''
    };
  }

  const topStr = arrivals.slice(0, 5).map(a => {
    const destPart = a.destination ? ` לכיוון ${a.destination}` : '';
    const when = a.minutes <= 1 ? 'עכשיו או בעוד דקה' : `בעוד ${a.minutes} דקות`;
    return `קו ${a.line}${destPart} ${when} (${a.eta})`;
  }).join(', ');

  return {
    stopCode: code,
    arrivals: arrivals.map(({ etaMs, ...rest }) => rest),
    allLinesAtStop,
    summaryHe: `זמן אמת SIRI בתחנה ${code}: ${topStr}.`
  };
}

// נירמול שמות ערים ואבחנה חדה בין ערים דומות (כגון "מודיעין" מול "מודיעין עילית")
function normTransitText(s) {
  return String(s || '')
    .replace(/["'״׳`\-_/\\.,()]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function cleanSpokenRouteName(raw) {
  return String(raw || '')
    .replace(/<->/g, ' אל ')
    .replace(/-\d{1,2}#?$/g, '')
    .replace(/#/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function cityMatchesText(haystackRaw, cityRaw) {
  const hay = normTransitText(haystackRaw);
  const q = normTransitText(cityRaw);
  if (!hay || !q) return false;

  // מודיעין עילית / קריית ספר
  if (/מודיעין\s*עילית|קריי?ת\s*ספר/.test(q)) {
    return /מודיעין\s*עילית|קריי?ת\s*ספר/.test(hay);
  }
  // מודיעין (מכבים-רעות / מרכז) — לעולם לא להתבלבל עם "מודיעין עילית"!
  if (/^מודיעין(?:\s*(?:מכבים|רעות|מרכז|עירוני|מערב|דרום))*$/.test(q)) {
    const stripped = hay.replace(/מודיעין\s*עילית/g, ' ');
    return /מודיעין/.test(stripped);
  }
  // תל אביב
  if (/^תל\s*אביב|ת\s*א|תא$/.test(q)) {
    return /תל\s*אביב|יפו/.test(hay);
  }
  // באר שבע
  if (/^באר\s*שבע|ב\s*ש|בש$/.test(q)) {
    return /באר\s*שבע/.test(hay);
  }
  // פתח תקווה
  if (/^פתח\s*תקוו?ה|פ\s*ת|פת$/.test(q)) {
    return /פתח\s*תקוו?ה/.test(hay);
  }
  // בני ברק
  if (/^בני\s*ברק|ב\s*ב|בב$/.test(q)) {
    return /בני\s*ברק/.test(hay);
  }
  // בית שמש
  if (/^בית\s*שמש/.test(q)) {
    return /בית\s*שמש/.test(hay);
  }
  // ירושלים
  if (/^ירושלים/.test(q)) {
    return /ירושלים/.test(hay);
  }
  // כל עיר אחרת (כולל קרית/קריית)
  const qAlt = q.replace(/קריית/g, 'קרית');
  const hAlt = hay.replace(/קריית/g, 'קרית');
  return hAlt.includes(qAlt) || (q.length >= 4 && hAlt.includes(q));
}

function parseClockInput(raw) {
  const s = String(raw || '').trim();
  if (!s) return null;
  let m = /^(\d{1,2}):(\d{2})$/.exec(s);
  if (m) {
    const h = Math.min(23, Math.max(0, Number(m[1])));
    const mn = Math.min(59, Math.max(0, Number(m[2])));
    return { str: `${String(h).padStart(2, '0')}:${String(mn).padStart(2, '0')}`, min: h * 60 + mn };
  }
  m = /^(\d{1,2})$/.exec(s);
  if (m) {
    const h = Math.min(23, Math.max(0, Number(m[1])));
    return { str: `${String(h).padStart(2, '0')}:00`, min: h * 60 };
  }
  return null;
}

// לוחות זמנים מלאים של קו אוטובוס מול משרד התחבורה (OpenBus Stride GTFS) — כולל מסלולי א/ב, כיוון מוצא->יעד, השלמת לוח יומי מלא וטווח שעות
async function queryMotLineSchedule({
  lineNumber,
  originCity = '',
  destinationCity = '',
  city = '',
  agency = '',
  dateStr = '',
  fromTime = '',
  toTime = '',
  hoursAhead = 6,
  timeoutMs = 9500
} = {}) {
  const line = String(lineNumber || '').replace(/^קו\s*/i, '').trim();
  if (!line) return { error: 'יש לציין מספר קו לבדיקת לוח זמנים' };

  const targetDate = /^\d{4}-\d{2}-\d{2}$/.test(String(dateStr || '').trim())
    ? String(dateStr).trim()
    : getIsraelTodayStr();
  const targetMs = Date.parse(targetDate + 'T12:00:00Z');
  const d14Ago = getIsraelTodayStr(new Date(targetMs - 14 * 86400000));
  const prevDate = getIsraelTodayStr(new Date(targetMs - 86400000));
  const dow7Ago = getIsraelTodayStr(new Date(targetMs - 7 * 86400000));

  const orig = String(originCity || '').trim();
  const dest = String(destinationCity || '').trim();
  const singleCity = String(city || '').trim();
  const anyCityFilter = Boolean(orig || dest || singleCity);

  // מועמדי קו: למשל "15" -> ["15", "15א", "15ב"], או "15א" -> ["15א", "15"]
  const variantCandidates = [];
  if (/^\d+$/.test(line)) {
    variantCandidates.push(`${line}א`, `${line}ב`);
  } else if (/^\d+[א-ת]+$/.test(line)) {
    variantCandidates.push(line.replace(/[א-ת]+$/, ''));
  }

  // רמז לחיפוש ב-Stride: שים לב שאם הביקוש הוא "מודיעין עילית" או "מודיעין", שניהם מכילים "מודיעין" או "מודיעין עילית"
  const cityHints = [];
  const pushHint = h => {
    const clean = String(h || '').replace(/["'״׳]/g, '').trim();
    if (clean && !cityHints.includes(clean)) cityHints.push(clean);
  };
  if (orig) pushHint(orig);
  if (singleCity) pushHint(singleCity);
  if (dest) pushHint(dest);
  // אם עיר דו-מילתית כמו "מודיעין עילית" לא החזירה תוצאות, השורה יכולה לכלול שם קצר יותר ("קריית ספר" / "מודיעין")
  if (!cityHints.length) cityHints.push('');

  const fetchRoutesCandidate = async (candLine, hintText) => {
    const u = new URL('https://open-bus-stride-api.hasadna.org.il/gtfs_routes/list');
    u.searchParams.set('route_short_name', candLine);
    u.searchParams.set('date_from', d14Ago);
    u.searchParams.set('date_to', targetDate);
    u.searchParams.set('order_by', 'date desc');
    u.searchParams.set('limit', '120');
    if (agency) u.searchParams.set('agency_name', agency);
    if (hintText) u.searchParams.set('route_long_name_contains', hintText);
    try {
      const r = await fetch(u.toString(), { headers: { Accept: 'application/json', 'User-Agent': UA }, signal: AbortSignal.timeout(timeoutMs) });
      if (!r.ok) return [];
      const rows = await r.json().catch(() => []);
      return Array.isArray(rows) ? rows : [];
    } catch (e) {
      return [];
    }
  };

  let allFetchedRoutes = [];
  const gatherRoutes = async (candLine) => {
    let found = [];
    for (const h of cityHints) {
      const rows = await fetchRoutesCandidate(candLine, h);
      if (rows.length) found.push(...rows);
      if (found.length >= 25) break;
    }
    if (!found.length && anyCityFilter) {
      // חיפוש לפי קו ב-14 הימים האחרונים בלי route_long_name_contains (למשל כי ב-GTFS כתוב "קריית ספר" במקום "מודיעין עילית") וסינון מקומי!
      const rawAll = await fetchRoutesCandidate(candLine, '');
      if (rawAll.length) found.push(...rawAll);
    }
    return found;
  };

  const exactRows = await gatherRoutes(line);
  allFetchedRoutes.push(...exactRows);

  const filterByCities = (rows) => {
    if (!anyCityFilter) return rows;
    return rows.filter(rt => {
      const rn = String(rt.route_long_name || '');
      if (orig && dest) return cityMatchesText(rn, orig) || cityMatchesText(rn, dest);
      const targetCity = orig || dest || singleCity;
      return cityMatchesText(rn, targetCity);
    });
  };

  let cityMatchedRoutes = filterByCities(allFetchedRoutes);

  // האם לקו המדויק אין כלל התאמה עירונית, או שהמסלול של הקו המדויק מיושן (>3 ימים אחורה) בעוד לווריאנט (למשל 15א) יש מסלול פעיל היום/אתמול?
  const exactLatestDate = cityMatchedRoutes.reduce((mx, r) => (r.date > mx ? r.date : mx), '');
  const exactIsStaleOrMissing = !cityMatchedRoutes.length || (exactLatestDate < prevDate && variantCandidates.length > 0);
  if (exactIsStaleOrMissing && variantCandidates.length) {
    const varResults = await Promise.all(variantCandidates.map(v => gatherRoutes(v)));
    for (const vr of varResults) allFetchedRoutes.push(...vr);
    cityMatchedRoutes = filterByCities(allFetchedRoutes);
  }

  // שמירה קשיחה: אם המשתמש ביקש עיר מסוימת, לעולם לא חוזרים לקו מעיר אחרת (למשל נצרת/אילת)!
  if (!cityMatchedRoutes.length) {
    const descParts = [`קו ${line}`];
    if (orig && dest) descParts.push(`מ-${orig} אל ${dest}`);
    else if (orig || dest || singleCity) descParts.push(`באזור ${orig || dest || singleCity}`);
    return {
      status: 'not_found',
      line,
      error: `לא נמצא ${descParts.join(' ')} בלוח הזמנים של משרד התחבורה.`,
      suggestion: 'אפשר לבדוק מסלול חלופי ב-google_maps_route או לברר מספר קו אחר.'
    };
  }

  // ניקוד כיוון והעדפת קו/וריאנט עדכני
  const scoreRoute = (rt) => {
    const rawName = String(rt.route_long_name || '');
    const halves = rawName.split('<->');
    const left = halves[0] || rawName;
    const right = halves.slice(1).join(' ') || rawName;

    let directionMatch = 'city';
    let dirScore = 10;
    if (orig && dest) {
      const leftOrig = cityMatchesText(left, orig);
      const rightDest = cityMatchesText(right, dest);
      const leftDest = cityMatchesText(left, dest);
      const rightOrig = cityMatchesText(right, orig);
      if (leftOrig && rightDest) {
        directionMatch = 'requested';
        dirScore = 100;
      } else if (leftDest && rightOrig) {
        directionMatch = 'reverse';
        dirScore = 50;
      } else if (cityMatchesText(rawName, orig) && cityMatchesText(rawName, dest)) {
        directionMatch = 'both_cities';
        dirScore = 70;
      } else {
        dirScore = 15;
      }
    } else if (orig) {
      if (cityMatchesText(left, orig)) { directionMatch = 'requested'; dirScore = 80; }
      else if (cityMatchesText(right, orig)) { directionMatch = 'reverse'; dirScore = 40; }
    } else if (dest) {
      if (cityMatchesText(right, dest)) { directionMatch = 'requested'; dirScore = 80; }
      else if (cityMatchesText(left, dest)) { directionMatch = 'reverse'; dirScore = 40; }
    }

    const isExactLine = String(rt.route_short_name || '').trim() === line;
    const dirStr = String(rt.route_direction || '').trim();
    const isPrimaryAlt = /-\d#$/.test(rawName.trim());
    const primaryAltBonus = isPrimaryAlt ? 22 : 0;
    const mainDirBonus = (dirStr === '1' || dirStr === '2') ? 10 : 0;
    const recencyScore = rt.date >= prevDate ? 30 : (rt.date >= dow7Ago ? 15 : 5);
    const exactScore = isExactLine ? 12 : 0;
    return { directionMatch, isPrimaryAlt, score: dirScore + primaryAltBonus + mainDirBonus + recencyScore + exactScore };
  };

  // קיבוץ לפי (line_ref + agency + short_name + direction) לשמירת ההיסטוריה לימי גיבוי + שמירת הרשומה העדכנית ביותר
  const byGroupKey = new Map();
  for (const rt of cityMatchedRoutes) {
    const gk = `${rt.route_short_name}|${rt.agency_name}|${rt.route_direction}|${rt.line_ref || rt.id}`;
    if (!byGroupKey.has(gk)) byGroupKey.set(gk, []);
    byGroupKey.get(gk).push(rt);
  }

  const ranked = [];
  for (const groupRows of byGroupKey.values()) {
    groupRows.sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));
    const latest = groupRows[0];
    const sc = scoreRoute(latest);
    ranked.push({ latest, history: groupRows, ...sc });
  }
  ranked.sort((a, b) => (b.score - a.score) || String(b.latest.date || '').localeCompare(String(a.latest.date || '')) || (Number(a.latest.line_ref || a.latest.id || 0) - Number(b.latest.line_ref || b.latest.id || 0)));

  // אם המשתמש ציין מוצא + יעד ויש התאמה מדויקת לכיוון המבוקש — נעריך עד 8 מסלולים בכיוון המבוקש + 1 הפוך (כדי לכלול את כל המסלולים הראשיים והחלופות)
  let pickedRanked = [];
  const hasReqDir = ranked.some(x => x.directionMatch === 'requested');
  if (orig && dest && hasReqDir) {
    const reqList = ranked.filter(x => x.directionMatch === 'requested' || x.directionMatch === 'both_cities').slice(0, 8);
    const revList = ranked.filter(x => x.directionMatch === 'reverse').slice(0, 1);
    pickedRanked = [...reqList, ...revList];
  } else {
    pickedRanked = ranked.slice(0, 8);
  }

  // חישוב חלון השעות המבוקש (from_time .. to_time)
  const parsedFrom = parseClockInput(fromTime);
  const parsedTo = parseClockInput(toTime);
  const isToday = targetDate === getIsraelTodayStr();
  let filterMinStart = 0;
  let filterMinEnd = 24 * 60 + 180;
  if (parsedFrom && parsedTo) {
    filterMinStart = parsedFrom.min;
    filterMinEnd = parsedTo.min >= parsedFrom.min ? parsedTo.min : parsedFrom.min + Math.max(2, Number(hoursAhead) || 6) * 60;
  } else if (parsedFrom) {
    filterMinStart = parsedFrom.min;
    filterMinEnd = filterMinStart + Math.max(2, Math.min(20, Number(hoursAhead) || 6)) * 60;
  } else if (parsedTo) {
    filterMinStart = 0;
    filterMinEnd = parsedTo.min;
  } else if (isToday) {
    const nowHHMM = fmtTimeIsrael(Date.now());
    const pNow = parseClockInput(nowHHMM);
    if (pNow) filterMinStart = Math.max(0, pNow.min - 5);
    filterMinEnd = filterMinStart + Math.max(2, Math.min(20, Number(hoursAhead) || 6)) * 60;
  }

  const toMinOfDay = hhmm => {
    const m = /^(\d{1,2}):(\d{2})$/.exec(String(hhmm || ''));
    return m ? Number(m[1]) * 60 + Number(m[2]) : -1;
  };

  const fetchRouteRides = async (routeId) => {
    const u = new URL('https://open-bus-stride-api.hasadna.org.il/gtfs_rides/list');
    u.searchParams.set('gtfs_route_id', String(routeId));
    u.searchParams.set('order_by', 'start_time asc');
    u.searchParams.set('limit', '200');
    try {
      const r = await fetch(u.toString(), { headers: { Accept: 'application/json', 'User-Agent': UA }, signal: AbortSignal.timeout(timeoutMs) });
      if (!r.ok) return [];
      const rides = await r.json().catch(() => []);
      if (!Array.isArray(rides)) return [];
      const uniqueTimes = [...new Set(rides.map(rd => fmtTimeIsrael(rd.start_time)).filter(Boolean))];
      uniqueTimes.sort((a, b) => toMinOfDay(a) - toMinOfDay(b));
      return uniqueTimes;
    } catch (e) {
      return [];
    }
  };

  const fetchedSchedules = await Promise.all(pickedRanked.map(async ({ latest: rt, history, directionMatch, isPrimaryAlt }) => {
    let allTimes = await fetchRouteRides(rt.id);
    let effectiveDate = rt.date;
    let scheduleSourceNote = '';

    // הגנה קריטית מפני יום חלקי/בוקר מוקדם (כשלמשל ב-Stride יש רק נסיעה אחת להיום!): משלימים מהמופע השלם העדכני ביותר של אותו line_ref
    if (allTimes.length < 3) {
      const backups = [
        ...history.filter(h => h.id !== rt.id && h.date === dow7Ago),
        ...history.filter(h => h.id !== rt.id && h.date === prevDate),
        ...history.filter(h => h.id !== rt.id)
      ];
      const triedIds = new Set([rt.id]);
      for (const bk of backups) {
        if (!bk || triedIds.has(bk.id)) continue;
        triedIds.add(bk.id);
        const fbTimes = await fetchRouteRides(bk.id);
        if (fbTimes.length > allTimes.length) {
          allTimes = fbTimes;
          effectiveDate = bk.date;
          if (bk.date === dow7Ago) scheduleSourceNote = 'לפי לוח זמנים של אותו יום בשבוע שעבר';
          else if (bk.date === prevDate) scheduleSourceNote = 'לפי לוח זמנים של אתמול';
          else scheduleSourceNote = `לפי לוח זמנים עדכני מ-${bk.date}`;
          if (allTimes.length >= 3) break;
        }
      }
    }

    const minsList = allTimes.map(toMinOfDay).filter(m => m >= 0);
    const windowCap = (parsedFrom && parsedTo) ? 30 : 12;
    const windowTimes = allTimes.filter(t => {
      const m = toMinOfDay(t);
      return m >= filterMinStart && m <= filterMinEnd;
    });

    let avgFreqMin = null;
    if (minsList.length >= 2) {
      const gaps = [];
      for (let i = 1; i < minsList.length; i++) {
        const g = minsList[i] - minsList[i - 1];
        if (g >= 2 && g <= 120) gaps.push(g);
      }
      if (gaps.length) avgFreqMin = Math.round(gaps.reduce((a, b) => a + b, 0) / gaps.length);
    }

    const lineActual = String(rt.route_short_name || line).trim();
    const variantNote = lineActual !== line ? `גרסת הקו הפעילה (${lineActual})` : '';
    const noteCombined = [variantNote, scheduleSourceNote].filter(Boolean).join(', ');

    return {
      route_id: rt.id,
      line: lineActual,
      agency: rt.agency_name || operatorNameHe(rt.operator_ref),
      direction: rt.route_direction,
      direction_match: directionMatch,
      route_name: cleanSpokenRouteName(rt.route_long_name),
      date: effectiveDate,
      total_daily_rides: allTimes.length,
      first_departure: allTimes[0] || null,
      last_departure: allTimes.length ? allTimes[allTimes.length - 1] : null,
      avg_frequency_min: avgFreqMin,
      upcoming_departures: windowTimes.slice(0, windowCap),
      all_departures: allTimes,
      _isPrimaryAlt: !!isPrimaryAlt,
      ...(noteCombined ? { note: noteCombined } : {})
    };
  }));

  // מיון סופי לפני בחירת הראשי: 1) התאמת כיוון 2) יציאות בחלון 3) סך נסיעות יומי 4) חלופה ראשית (#) 5) כיוון 1/2 6) כמות יציאות בחלון
  const dirRank = m => (m === 'requested' ? 3 : (m === 'both_cities' ? 2 : (m === 'city' ? 1 : 0)));
  const isMainDir = d => (String(d || '').trim() === '1' || String(d || '').trim() === '2') ? 1 : 0;
  fetchedSchedules.sort((a, b) => {
    const dDiff = dirRank(b.direction_match) - dirRank(a.direction_match);
    if (dDiff !== 0) return dDiff;
    const aHasWin = (a.upcoming_departures && a.upcoming_departures.length > 0) ? 1 : 0;
    const bHasWin = (b.upcoming_departures && b.upcoming_departures.length > 0) ? 1 : 0;
    if (bHasWin !== aHasWin) return bHasWin - aHasWin;
    const totalDiff = (b.total_daily_rides || 0) - (a.total_daily_rides || 0);
    if (totalDiff !== 0) return totalDiff;
    const altDiff = (b._isPrimaryAlt ? 1 : 0) - (a._isPrimaryAlt ? 1 : 0);
    if (altDiff !== 0) return altDiff;
    const mainDiff = isMainDir(b.direction) - isMainDir(a.direction);
    if (mainDiff !== 0) return mainDiff;
    return (b.upcoming_departures ? b.upcoming_departures.length : 0) - (a.upcoming_departures ? a.upcoming_departures.length : 0);
  });

  const stripMeta = ({ _isPrimaryAlt, ...rest }) => rest;
  // השארת עד 2 חלופות ראשיות בכיוון המבוקש + 1 בכיוון הנגדי (רזה וממוקד)
  const nonRev = fetchedSchedules.filter(s => s.direction_match !== 'reverse').slice(0, 2);
  const revTop = fetchedSchedules.filter(s => s.direction_match === 'reverse').slice(0, 1);
  const schedules = [...nonRev, ...revTop].map(stripMeta);
  if (!schedules.length && fetchedSchedules.length) schedules.push(stripMeta(fetchedSchedules[0]));

  // עדיפות ראשונה בתשובה המדוברת לכיוון המבוקש (ולכאלה שיש בהם נסיעות בפועל!)
  const withRides = schedules.filter(s => s.total_daily_rides > 0);
  const pool = withRides.length ? withRides : schedules;
  const primary = pool[0];
  const windowLabel = (parsedFrom && parsedTo)
    ? `בין ${parsedFrom.str} ל-${parsedTo.str}`
    : (parsedFrom ? `החל מהשעה ${parsedFrom.str}` : (parsedTo ? `עד השעה ${parsedTo.str}` : 'בשעות הקרובות'));

  const spokenParts = [];
  if (primary) {
    const variantLead = primary.line !== line ? `קו ${primary.line} (הגרסה הפעילה של קו ${line})` : `קו ${primary.line}`;
    const depText = primary.upcoming_departures.length
      ? `${windowLabel} יש ${primary.upcoming_departures.length} יציאות בשעות ${primary.upcoming_departures.join(', ')}.`
      : (primary.total_daily_rides
        ? `${windowLabel} לא נמצאו יציאות. סך הכול ביום זה יש ${primary.total_daily_rides} נסיעות, אוטובוס ראשון ב-${primary.first_departure} ואחרון ב-${primary.last_departure}.`
        : `לא נמצאו נסיעות מתוכננות בתאריך זה.`);
    const metaTail = (primary.first_departure && primary.last_departure)
      ? `אוטובוס ראשון ב-${primary.first_departure}, אחרון ב-${primary.last_departure}${primary.avg_frequency_min ? `, תדירות ממוצעת כל כ-${primary.avg_frequency_min} דקות` : ''}.`
      : '';
    spokenParts.push(`לוח הזמנים של ${variantLead} בחברת ${primary.agency || 'קווים'}, במסלול ${primary.route_name}: ${depText} ${metaTail}`.replace(/\s+/g, ' ').trim());

    const rev = pool.find(s => s !== primary && (s.direction_match === 'reverse' || s.direction !== primary.direction));
    if (rev && rev.total_daily_rides) {
      const revWindow = rev.upcoming_departures.length
        ? `${windowLabel}: ${rev.upcoming_departures.slice(0, 6).join(', ')}`
        : `ראשון ב-${rev.first_departure}, אחרון ב-${rev.last_departure}`;
      spokenParts.push(`בכיוון הנגדי (${rev.route_name}): ${revWindow}.`);
    }
  }

  return {
    status: 'ok',
    line,
    matched_lines: [...new Set(schedules.map(s => s.line))],
    date: targetDate,
    window: { from_time: parsedFrom ? parsedFrom.str : '', to_time: parsedTo ? parsedTo.str : '' },
    schedules,
    recommended_spoken_response: spokenParts.join(' ')
  };
}

module.exports = {
  IL_OPERATORS,
  operatorNameHe,
  getIsraelTodayStr,
  fmtTimeIsrael,
  cityMatchesText,
  parseClockInput,
  fetchCurlBusFull,
  parseStopFromCurlBus,
  searchStopsBusNearby,
  fetchStopFromStride,
  parseLiveArrivalsFromCurlBus,
  queryMotLineSchedule
};
