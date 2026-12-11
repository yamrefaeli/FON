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

  const targetDate = resolveTargetIsraelDate(dateStr);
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

  // ניתוח זמני השידור לאורך כל היום עבור העוזר החכם והמשך השאלות
  const primaryAll = (primary && primary.all_departures) || [];
  const fullDayPeriods = analyzeFullDayDepartures(primaryAll.map(t => ({ departure: t }))).day_periods;

  return {
    status: 'ok',
    line,
    matched_lines: [...new Set(schedules.map(s => s.line))],
    date: targetDate,
    window: { from_time: parsedFrom ? parsedFrom.str : '', to_time: parsedTo ? parsedTo.str : '' },
    schedules,
    day_periods: fullDayPeriods,
    full_day_departures: primaryAll.slice(0, 120),
    recommended_spoken_response: spokenParts.join(' ')
  };
}

// ============================================================================
// רכבת ישראל: מאגר 64 תחנות מאומתות + שליפת לוח זמנים יומי מלא וניתוח שעות מתקדם
// ============================================================================
const ISRAEL_RAIL_API_URL = 'https://rail-api.rail.co.il/rjpa/api/v1/timetable/searchTrain';
const DEFAULT_RAIL_SUB_KEY = '5e64d66cf03f4547bcac5de2de06b566';

const ISRAEL_RAIL_STATIONS = [
  { id: 1600, name: 'נהריה', aliases: ['נהריה'] },
  { id: 1500, name: 'עכו', aliases: ['עכו'] },
  { id: 1840, name: 'כרמיאל', aliases: ['כרמיאל'] },
  { id: 1820, name: 'אחיהוד', aliases: ['אחיהוד'] },
  { id: 1400, name: 'קריית מוצקין', aliases: ['קריית מוצקין', 'קרית מוצקין', 'מוצקין'] },
  { id: 700, name: 'קריית חיים', aliases: ['קריית חיים', 'קרית חיים'] },
  { id: 1300, name: 'חוצות המפרץ', aliases: ['חוצות המפרץ'] },
  { id: 1220, name: 'מרכזית המפרץ חיפה', aliases: ['מרכזית המפרץ', 'לב המפרץ', 'מפרץ חיפה'] },
  { id: 2100, name: 'חיפה מרכז השמונה', aliases: ['חיפה מרכז', 'חיפה מרכז השמונה', 'השמונה'] },
  { id: 2200, name: 'חיפה בת גלים', aliases: ['בת גלים', 'חיפה בת גלים'] },
  { id: 2300, name: 'חיפה חוף הכרמל', aliases: ['חוף הכרמל', 'חיפה חוף הכרמל', 'חיפה'] },
  { id: 2500, name: 'עתלית', aliases: ['עתלית'] },
  { id: 1280, name: 'בית שאן', aliases: ['בית שאן'] },
  { id: 1260, name: 'עפולה', aliases: ['עפולה'] },
  { id: 1250, name: 'מגדל העמק כפר ברוך', aliases: ['מגדל העמק', 'כפר ברוך'] },
  { id: 1240, name: 'יקנעם כפר יהושע', aliases: ['יקנעם', 'כפר יהושע'] },
  { id: 2800, name: 'בנימינה', aliases: ['בנימינה'] },
  { id: 2820, name: 'קיסריה פרדס חנה', aliases: ['קיסריה', 'פרדס חנה'] },
  { id: 3100, name: 'חדרה מערב', aliases: ['חדרה', 'חדרה מערב'] },
  { id: 3300, name: 'נתניה', aliases: ['נתניה'] },
  { id: 3310, name: 'נתניה ספיר', aliases: ['נתניה ספיר', 'ספיר'] },
  { id: 3400, name: 'בית יהושע', aliases: ['בית יהושע'] },
  { id: 3500, name: 'הרצליה', aliases: ['הרצליה'] },
  { id: 2940, name: 'רעננה מערב', aliases: ['רעננה מערב', 'רעננה'] },
  { id: 2960, name: 'רעננה דרום', aliases: ['רעננה דרום'] },
  { id: 9200, name: 'הוד השרון סוקולוב', aliases: ['הוד השרון', 'סוקולוב'] },
  { id: 8700, name: 'כפר סבא נורדאו', aliases: ['כפר סבא', 'נורדאו'] },
  { id: 8800, name: 'ראש העין צפון', aliases: ['ראש העין', 'ראש העין צפון'] },
  { id: 4250, name: 'פתח תקווה סגולה', aliases: ['פתח תקווה סגולה', 'סגולה'] },
  { id: 4170, name: 'פתח תקווה קריית אריה', aliases: ['פתח תקווה', 'קריית אריה', 'קרית אריה', 'פתח תקווה קריית אריה'] },
  { id: 4100, name: 'בני ברק', aliases: ['בני ברק'] },
  { id: 3600, name: 'תל אביב אוניברסיטה', aliases: ['תל אביב אוניברסיטה', 'אוניברסיטה', 'האוניברסיטה', 'אקספו'] },
  { id: 3700, name: 'תל אביב סבידור מרכז', aliases: ['תל אביב סבידור', 'סבידור', 'סבידור מרכז', 'תל אביב מרכז', 'ארלוזורוב', 'תל אביב', 'תא'] },
  { id: 4600, name: 'תל אביב השלום', aliases: ['תל אביב השלום', 'השלום', 'עזריאלי'] },
  { id: 4900, name: 'תל אביב ההגנה', aliases: ['תל אביב ההגנה', 'ההגנה'] },
  { id: 8600, name: 'נתב"ג', aliases: ['נתבג', 'נתב"ג', 'בן גוריון', 'נמל תעופה בן גוריון', 'שדה התעופה', 'שדה תעופה'] },
  { id: 300, name: 'פאתי מודיעין', aliases: ['פאתי מודיעין'] },
  { id: 400, name: 'מודיעין מרכז', aliases: ['מודיעין מרכז', 'מודיעין'] },
  { id: 680, name: 'ירושלים יצחק נבון', aliases: ['ירושלים יצחק נבון', 'יצחק נבון', 'ירושלים', 'האומה', 'בנייני האומה'] },
  { id: 4800, name: 'כפר חב"ד', aliases: ['כפר חבד', 'כפר חב"ד'] },
  { id: 5150, name: 'לוד גני אביב', aliases: ['גני אביב', 'לוד גני אביב'] },
  { id: 5000, name: 'לוד', aliases: ['לוד'] },
  { id: 5010, name: 'רמלה', aliases: ['רמלה'] },
  { id: 6300, name: 'בית שמש', aliases: ['בית שמש'] },
  { id: 6150, name: 'מזכרת בתיה', aliases: ['מזכרת בתיה'] },
  { id: 6900, name: 'קריית מלאכי יואב', aliases: ['קריית מלאכי', 'קרית מלאכי', 'יואב'] },
  { id: 5300, name: 'באר יעקב', aliases: ['באר יעקב'] },
  { id: 5200, name: 'רחובות', aliases: ['רחובות'] },
  { id: 9100, name: 'ראשון לציון הראשונים', aliases: ['הראשונים', 'ראשון לציון הראשונים'] },
  { id: 4640, name: 'צומת חולון', aliases: ['צומת חולון'] },
  { id: 4660, name: 'חולון וולפסון', aliases: ['וולפסון', 'חולון וולפסון', 'חולון'] },
  { id: 4680, name: 'בת ים יוספטל', aliases: ['יוספטל', 'בת ים יוספטל', 'בת ים'] },
  { id: 4690, name: 'בת ים קוממיות', aliases: ['קוממיות', 'בת ים קוממיות'] },
  { id: 9800, name: 'ראשון לציון משה דיין', aliases: ['משה דיין', 'ראשון לציון משה דיין', 'ראשון לציון', 'ראשלצ'] },
  { id: 9000, name: 'יבנה מערב', aliases: ['יבנה מערב', 'יבנה'] },
  { id: 5410, name: 'יבנה מזרח', aliases: ['יבנה מזרח'] },
  { id: 5800, name: 'אשדוד עד הלום', aliases: ['אשדוד', 'אשדוד עד הלום', 'עד הלום'] },
  { id: 5900, name: 'אשקלון', aliases: ['אשקלון'] },
  { id: 9600, name: 'שדרות', aliases: ['שדרות'] },
  { id: 9650, name: 'נתיבות', aliases: ['נתיבות'] },
  { id: 9700, name: 'אופקים', aliases: ['אופקים'] },
  { id: 7000, name: 'קריית גת', aliases: ['קריית גת', 'קרית גת'] },
  { id: 8550, name: 'להבים רהט', aliases: ['להבים', 'להבים רהט', 'רהט'] },
  { id: 7300, name: 'באר שבע צפון האוניברסיטה', aliases: ['באר שבע צפון', 'באר שבע אוניברסיטה'] },
  { id: 7320, name: 'באר שבע מרכז', aliases: ['באר שבע מרכז', 'באר שבע'] },
  { id: 7500, name: 'דימונה', aliases: ['דימונה'] }
];

const RAIL_STATION_BY_ID = new Map(ISRAEL_RAIL_STATIONS.map(st => [st.id, st.name]));
function railStationNameById(id) {
  return RAIL_STATION_BY_ID.get(Number(id)) || `תחנה ${id}`;
}

function addIsraelDaysToYmd(baseYmd, daysToAdd) {
  const [y, m, d] = baseYmd.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + daysToAdd, 12, 0, 0)).toISOString().slice(0, 10);
}

function resolveTargetIsraelDate(dateStr) {
  const raw = String(dateStr || '').trim();
  const todayYmd = getIsraelTodayStr();
  if (!raw || /היום/.test(raw)) return todayYmd;
  const ymdM = /(\d{4}-\d{2}-\d{2})/.exec(raw);
  if (ymdM) return ymdM[1];
  const dmyM = /(\d{1,2})[./-](\d{1,2})(?:[./-](\d{2,4}))?/.exec(raw);
  if (dmyM) {
    const dd = dmyM[1].padStart(2, '0');
    const mm = dmyM[2].padStart(2, '0');
    const yy = dmyM[3] ? (dmyM[3].length === 2 ? '20' + dmyM[3] : dmyM[3]) : todayYmd.slice(0, 4);
    return `${yy}-${mm}-${dd}`;
  }
  if (/מחרתיים/.test(raw)) return addIsraelDaysToYmd(todayYmd, 2);
  if (/מחר/.test(raw)) return addIsraelDaysToYmd(todayYmd, 1);
  if (/מוצ["״]?ש|מוצאי\s*שבת/.test(raw)) {
    const [yy, mm, dd] = todayYmd.split('-').map(Number);
    const curDow = new Date(Date.UTC(yy, mm - 1, dd, 12, 0, 0)).getUTCDay();
    return addIsraelDaysToYmd(todayYmd, (6 - curDow + 7) % 7);
  }
  const dowMap = { 'ראשון': 0, 'א': 0, 'שני': 1, 'ב': 1, 'שלישי': 2, 'ג': 2, 'רביעי': 3, 'ד': 3, 'חמישי': 4, 'ה': 4, 'שישי': 5, 'ו': 5, 'שבת': 6 };
  const wdM = /(?:ביום|יום)?\s*(ראשון|שני|שלישי|רביעי|חמישי|שישי|שבת)/.exec(raw)
    || /(?:ביום|יום)\s*([א-ו])(?=['׳\s]|$)/.exec(raw);
  if (wdM && dowMap[wdM[1]] !== undefined) {
    const [yy, mm, dd] = todayYmd.split('-').map(Number);
    const curDow = new Date(Date.UTC(yy, mm - 1, dd, 12, 0, 0)).getUTCDay();
    return addIsraelDaysToYmd(todayYmd, (dowMap[wdM[1]] - curDow + 7) % 7);
  }
  return todayYmd;
}

function formatIsraelDateLabelHe(ymd) {
  try {
    const d = new Date(`${ymd}T12:00:00Z`);
    return new Intl.DateTimeFormat('he-IL', { timeZone: 'Asia/Jerusalem', weekday: 'long', day: 'numeric', month: 'long' }).format(d);
  } catch (e) { return ymd; }
}

function resolveRailStation(raw) {
  const clean = normTransitText(String(raw || '').replace(/^(?:תחנת\s*רכבת|רכבת|תחנת|מ-?|אל\s+|ל-?)/i, '')).replace(/קרית/g, 'קריית');
  if (!clean) return null;
  if (/^\d{3,4}$/.test(clean)) {
    const byId = ISRAEL_RAIL_STATIONS.find(s => String(s.id) === clean);
    if (byId) return byId;
  }
  // 1. התאמה מדויקת לשם או לכינוי
  for (const st of ISRAEL_RAIL_STATIONS) {
    const allNames = [st.name, ...st.aliases].map(x => normTransitText(x).replace(/קרית/g, 'קריית'));
    if (allNames.includes(clean)) return st;
  }
  // 2. התאמה חלקית (תחילית / הכלה) — הארוך ביותר קודם למניעת בלבול
  let best = null;
  let bestLen = 0;
  for (const st of ISRAEL_RAIL_STATIONS) {
    for (const candidate of [st.name, ...st.aliases]) {
      const cNorm = normTransitText(candidate).replace(/קרית/g, 'קריית');
      if (cNorm.length >= 2 && (clean.includes(cNorm) || cNorm.includes(clean))) {
        const sc = Math.min(clean.length, cNorm.length) * 10 + (clean === cNorm ? 5 : 0);
        if (sc > bestLen) { bestLen = sc; best = st; }
      }
    }
  }
  return best;
}

function toMinOfDay(hhmm) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(hhmm || ''));
  return m ? Number(m[1]) * 60 + Number(m[2]) : -1;
}

function analyzeFullDayDepartures(items, { fromTime = '', toTime = '', arriveBy = '', hoursAhead = 6, isToday = false } = {}) {
  const list = Array.isArray(items) ? items : [];
  const periods = { morning: [], afternoon: [], evening: [], night: [] };
  for (const it of list) {
    const dep = typeof it === 'string' ? it : it.departure;
    const min = toMinOfDay(dep);
    if (min < 0) continue;
    if (min >= 300 && min < 720) periods.morning.push(it);
    else if (min >= 720 && min < 1020) periods.afternoon.push(it);
    else if (min >= 1020 && min < 1320) periods.evening.push(it);
    else periods.night.push(it);
  }
  const summarizeBucket = (arr) => {
    const deps = arr.map(x => typeof x === 'string' ? x : x.departure).filter(Boolean);
    const mins = deps.map(toMinOfDay).filter(m => m >= 0);
    let avgFreq = null;
    if (mins.length >= 2) {
      const gaps = [];
      for (let i = 1; i < mins.length; i++) {
        const g = mins[i] - mins[i - 1];
        if (g >= 2 && g <= 180) gaps.push(g);
      }
      if (gaps.length) avgFreq = Math.round(gaps.reduce((a, b) => a + b, 0) / gaps.length);
    }
    return {
      count: deps.length,
      first: deps[0] || null,
      last: deps.length ? deps[deps.length - 1] : null,
      avg_frequency_min: avgFreq,
      sample_times: deps.slice(0, 8)
    };
  };

  const pFrom = parseClockInput(fromTime);
  const pTo = parseClockInput(toTime);
  const pArr = parseClockInput(arriveBy);
  let filtered = list;
  let latestMatching = null;

  if (pArr) {
    filtered = list.filter(it => {
      const arrM = toMinOfDay(it.arrival);
      const depM = toMinOfDay(it.departure);
      return arrM >= 0 && arrM <= pArr.min && (!pFrom || depM >= pFrom.min);
    });
    if (filtered.length) latestMatching = filtered[filtered.length - 1];
  } else if (pFrom && pTo) {
    const endM = pTo.min >= pFrom.min ? pTo.min : pFrom.min + Math.max(2, Number(hoursAhead) || 6) * 60;
    filtered = list.filter(it => {
      const dm = toMinOfDay(typeof it === 'string' ? it : it.departure);
      return dm >= pFrom.min && dm <= endM;
    });
  } else if (pFrom) {
    const endM = pFrom.min + Math.max(2, Math.min(20, Number(hoursAhead) || 6)) * 60;
    filtered = list.filter(it => {
      const dm = toMinOfDay(typeof it === 'string' ? it : it.departure);
      return dm >= pFrom.min && dm <= endM;
    });
  } else if (pTo) {
    filtered = list.filter(it => {
      const dm = toMinOfDay(typeof it === 'string' ? it : it.departure);
      return dm >= 0 && dm <= pTo.min;
    });
  } else if (isToday) {
    const pNow = parseClockInput(fmtTimeIsrael(Date.now()));
    const startM = pNow ? Math.max(0, pNow.min - 5) : 0;
    const endM = startM + Math.max(2, Math.min(20, Number(hoursAhead) || 6)) * 60;
    filtered = list.filter(it => {
      const dm = toMinOfDay(typeof it === 'string' ? it : it.departure);
      return dm >= startM && dm <= endM;
    });
  }

  return {
    day_periods: {
      morning: summarizeBucket(periods.morning),
      afternoon: summarizeBucket(periods.afternoon),
      evening: summarizeBucket(periods.evening),
      night: summarizeBucket(periods.night)
    },
    window_items: filtered,
    latest_matching: latestMatching
  };
}

async function queryIsraelRailSchedule({
  originStation,
  destinationStation,
  dateStr = '',
  fromTime = '',
  toTime = '',
  arriveBy = '',
  directOnly = false,
  hoursAhead = 6,
  timeoutMs = 9500
} = {}) {
  const fromSt = resolveRailStation(originStation);
  const toSt = resolveRailStation(destinationStation);
  if (!fromSt || !toSt) {
    const missing = !fromSt ? (originStation || 'תחנת מוצא') : (destinationStation || 'תחנת יעד');
    return {
      status: 'not_found',
      error: `לא זיהיתי את תחנת הרכבת "${missing}". דוגמאות: תל אביב סבידור מרכז, תל אביב השלום, ירושלים יצחק נבון, מודיעין מרכז, נתב"ג, חיפה חוף הכרמל, באר שבע מרכז, בני ברק, הרצליה, רחובות, אשדוד.`
    };
  }
  if (fromSt.id === toSt.id) {
    return { status: 'error', error: 'תחנת המוצא ותחנת היעד זהות.' };
  }

  const targetDate = resolveTargetIsraelDate(dateStr);
  const subKey = process.env.ISRAEL_RAIL_API_KEY || DEFAULT_RAIL_SUB_KEY;
  let allTrains = [];
  let sourceName = 'רכבת ישראל (API רשמי)';

  try {
    const r = await fetch(ISRAEL_RAIL_API_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'ocp-apim-subscription-key': subKey,
        'User-Agent': UA
      },
      body: JSON.stringify({
        fromStation: fromSt.id,
        toStation: toSt.id,
        date: targetDate,
        hour: fromTime && /^\d{1,2}:\d{2}$/.test(fromTime) ? fromTime : '08:00',
        scheduleType: arriveBy ? 2 : 1,
        systemType: 2,
        languageId: 'Hebrew'
      }),
      signal: AbortSignal.timeout(timeoutMs)
    });
    if (r.ok) {
      const j = await r.json().catch(() => null);
      const travels = (j && j.result && Array.isArray(j.result.travels)) ? j.result.travels : [];
      allTrains = travels.map(tr => {
        const legs = Array.isArray(tr.trains) ? tr.trains : [];
        if (!legs.length) return null;
        const dep = String(tr.departureTime || legs[0].departureTime || '').slice(11, 16);
        const arr = String(tr.arrivalTime || legs[legs.length - 1].arrivalTime || '').slice(11, 16);
        if (!dep || !arr) return null;
        let durMin = Math.round((Date.parse(tr.arrivalTime) - Date.parse(tr.departureTime)) / 60000);
        if (!Number.isFinite(durMin) || durMin < 0) durMin = null;
        const firstLeg = legs[0];
        const lastLeg = legs[legs.length - 1];
        let transferStation = '';
        let transferWaitMin = null;
        if (legs.length > 1) {
          transferStation = railStationNameById(firstLeg.destinationStation);
          const wMin = Math.round((Date.parse(legs[1].departureTime) - Date.parse(firstLeg.arrivalTime)) / 60000);
          if (Number.isFinite(wMin) && wMin >= 0) transferWaitMin = wMin;
        }
        return {
          departure: dep,
          arrival: arr,
          duration_min: durMin,
          direct: legs.length === 1,
          transfers: Math.max(0, legs.length - 1),
          train_numbers: legs.map(l => l.trainNumber).filter(Boolean),
          origin_platform: firstLeg.originPlatform || null,
          dest_platform: lastLeg.destPlatform || null,
          ...(transferStation ? { transfer_station: transferStation, transfer_wait_min: transferWaitMin } : {}),
          ...(Number.isFinite(firstLeg.predictedPctLoad) ? { crowding_pct: firstLeg.predictedPctLoad } : {})
        };
      }).filter(Boolean);
    }
  } catch (e) {}

  // גיבוי דרך OpenBus Stride GTFS במקרה של תקלה רגעית ב-rail-api
  if (!allTrains.length) {
    try {
      const strideRes = await fetch(`${'https://open-bus-stride-api.hasadna.org.il'}/gtfs_routes/list?operator_refs=2&date_from=${targetDate}&date_to=${targetDate}&route_long_name_contains=${encodeURIComponent(fromSt.name.split(' ')[0])}&limit=30`, {
        headers: { Accept: 'application/json', 'User-Agent': UA },
        signal: AbortSignal.timeout(7000)
      });
      if (strideRes.ok) {
        const routes = await strideRes.json().catch(() => []);
        const hitRt = (Array.isArray(routes) ? routes : []).find(rt =>
          String(rt.route_long_name || '').includes(fromSt.name.split(' ')[0]) &&
          String(rt.route_long_name || '').includes(toSt.name.split(' ')[0])
        );
        if (hitRt) {
          const rides = await fetch(`https://open-bus-stride-api.hasadna.org.il/gtfs_rides/list?gtfs_route_id=${hitRt.id}&order_by=start_time%20asc&limit=100`, {
            headers: { Accept: 'application/json', 'User-Agent': UA },
            signal: AbortSignal.timeout(7000)
          }).then(x => x.json()).catch(() => []);
          allTrains = (Array.isArray(rides) ? rides : []).map(rd => ({
            departure: fmtTimeIsrael(rd.start_time),
            arrival: fmtTimeIsrael(rd.end_time),
            duration_min: Math.round((Date.parse(rd.end_time) - Date.parse(rd.start_time)) / 60000) || null,
            direct: true,
            transfers: 0,
            train_numbers: [],
            origin_platform: null,
            dest_platform: null
          })).filter(x => x.departure && x.arrival);
          if (allTrains.length) sourceName = 'רכבת ישראל (GTFS משרד התחבורה)';
        }
      }
    } catch (e) {}
  }

  if (directOnly) {
    const directs = allTrains.filter(t => t.direct);
    if (directs.length) allTrains = directs;
  }

  // מיון כרונולוגי (05:00..23:59 לפני רכבות חצות מאוחרות אם קיימות)
  allTrains.sort((a, b) => toMinOfDay(a.departure) - toMinOfDay(b.departure));

  const isToday = targetDate === getIsraelTodayStr();
  const analysis = analyzeFullDayDepartures(allTrains, { fromTime, toTime, arriveBy, hoursAhead, isToday });
  const winTrains = analysis.window_items.slice(0, (fromTime && toTime) ? 24 : 14);
  const dateLabelHe = formatIsraelDateLabelHe(targetDate);

  let spoken = '';
  if (!allTrains.length) {
    spoken = `בתאריך ${dateLabelHe} לא נמצאו נסיעות רכבת מ${fromSt.name} אל ${toSt.name} (ייתכן שאין שירות בשבת/חג או בקו זה).`;
  } else if (arriveBy) {
    const latest = analysis.latest_matching;
    if (latest) {
      const trNote = latest.direct
        ? 'ישירה'
        : `עם החלפה ב${latest.transfer_station || 'תחנת ביניים'}${latest.transfer_wait_min != null ? ` (המתנה ${latest.transfer_wait_min} דק')` : ''}`;
      const platNote = latest.origin_platform ? `, מרציף ${latest.origin_platform}` : '';
      spoken = `כדי להגיע ברכבת מ${fromSt.name} אל ${toSt.name} בתאריך ${dateLabelHe} עד השעה ${arriveBy}: הרכבת המאוחרת ביותר יוצאת ב-${latest.departure}${platNote}, ${trNote}, משך נסיעה ${latest.duration_min || '?'} דקות, ומגיעה ב-${latest.arrival}.`;
      const prevOpts = analysis.window_items.slice(-3, -1).reverse();
      if (prevOpts.length) {
        spoken += ` רכבות מוקדמות יותר: ${prevOpts.map(t => `${t.departure} (הגעה ${t.arrival})`).join(', ')}.`;
      }
    } else {
      spoken = `בתאריך ${dateLabelHe} לא נמצאה רכבת מ${fromSt.name} אל ${toSt.name} שמגיעה עד ${arriveBy}. הרכבת הראשונה באותו יום יוצאת ב-${allTrains[0].departure} ומגיעה ב-${allTrains[0].arrival}.`;
    }
  } else {
    const firstT = allTrains[0];
    const lastT = allTrains[allTrains.length - 1];
    const winLabel = (fromTime && toTime)
      ? `בין ${fromTime} ל-${toTime}`
      : (fromTime ? `החל מ-${fromTime}` : (toTime ? `עד ${toTime}` : 'בשעות הקרובות'));
    if (winTrains.length) {
      const listStr = winTrains.slice(0, 8).map(t => {
        const tag = t.direct ? `${t.duration_min || ''} דק'` : `החלפה ב${t.transfer_station || 'ביניים'}`;
        return `${t.departure} (הגעה ${t.arrival}, ${tag})`;
      }).join(', ');
      spoken = `לו"ז רכבת ישראל מ${fromSt.name} אל ${toSt.name} (${dateLabelHe}): ${winLabel} יש ${analysis.window_items.length} רכבות, בשעות ${listStr}. סך הכול ביום זה ${allTrains.length} רכבות (ראשונה ב-${firstT.departure}, אחרונה ב-${lastT.departure}).`;
    } else {
      spoken = `בתאריך ${dateLabelHe} ${winLabel} לא נמצאו רכבות מ${fromSt.name} אל ${toSt.name}. סך הכול ביום זה יש ${allTrains.length} רכבות, הראשונה ב-${firstT.departure} והאחרונה ב-${lastT.departure}.`;
    }
  }

  return {
    status: allTrains.length ? 'ok' : 'not_found',
    source: sourceName,
    date: targetDate,
    date_label_he: dateLabelHe,
    from_station: fromSt.name,
    from_station_id: fromSt.id,
    to_station: toSt.name,
    to_station_id: toSt.id,
    total_daily_trains: allTrains.length,
    direct_trains_count: allTrains.filter(t => t.direct).length,
    first_train: allTrains[0] || null,
    last_train: allTrains.length ? allTrains[allTrains.length - 1] : null,
    window: { from_time: fromTime || '', to_time: toTime || '', arrive_by: arriveBy || '' },
    window_trains: winTrains,
    latest_for_arrival: analysis.latest_matching,
    day_periods: analysis.day_periods,
    all_day_trains: allTrains,
    recommended_spoken_response: spoken
  };
}

module.exports = {
  IL_OPERATORS,
  ISRAEL_RAIL_STATIONS,
  operatorNameHe,
  getIsraelTodayStr,
  fmtTimeIsrael,
  cityMatchesText,
  parseClockInput,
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
};
