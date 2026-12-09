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

// לוחות זמנים של קו אוטובוס מול משרד התחבורה (OpenBus Stride GTFS)
async function queryMotLineSchedule({ lineNumber, city = '', agency = '', dateStr = '', hoursAhead = 4, timeoutMs = 9500 } = {}) {
  const line = String(lineNumber || '').replace(/^קו\s*/i, '').trim();
  if (!line) return { error: 'יש לציין מספר קו לבדיקת לוח זמנים' };

  const targetDate = /^\d{4}-\d{2}-\d{2}$/.test(String(dateStr || '').trim())
    ? String(dateStr).trim()
    : getIsraelTodayStr();
  const prevDate = getIsraelTodayStr(new Date(Date.parse(targetDate + 'T12:00:00Z') - 86400000));

  // שלב 1: איתור מסלולי הקו (כיוונים ומפעילים) ב-GTFS
  let routes = [];
  for (const d of [targetDate, prevDate]) {
    const u = new URL('https://open-bus-stride-api.hasadna.org.il/gtfs_routes/list');
    u.searchParams.set('route_short_name', line);
    u.searchParams.set('date_from', d);
    u.searchParams.set('date_to', d);
    u.searchParams.set('limit', '40');
    if (agency) u.searchParams.set('agency_name', agency);
    if (city) u.searchParams.set('route_long_name_contains', city);
    try {
      const r = await fetch(u.toString(), { headers: { Accept: 'application/json', 'User-Agent': UA }, signal: AbortSignal.timeout(timeoutMs) });
      if (!r.ok) continue;
      const rows = await r.json().catch(() => []);
      if (Array.isArray(rows) && rows.length) {
        routes = rows;
        break;
      }
    } catch (e) {}
  }

  // אם הסינון לפי עיר לא תפס (בגלל איות שונה), ננסה בלי סינון עיר ונסנן בצד השרת
  if (!routes.length && city) {
    const u = new URL('https://open-bus-stride-api.hasadna.org.il/gtfs_routes/list');
    u.searchParams.set('route_short_name', line);
    u.searchParams.set('date_from', prevDate);
    u.searchParams.set('date_to', targetDate);
    u.searchParams.set('limit', '60');
    try {
      const r = await fetch(u.toString(), { headers: { Accept: 'application/json', 'User-Agent': UA }, signal: AbortSignal.timeout(timeoutMs) });
      if (r.ok) {
        const rows = await r.json().catch(() => []);
        if (Array.isArray(rows)) {
          const cityNorm = city.replace(/["'״׳-]/g, ' ').trim();
          const matched = rows.filter(rt => String(rt.route_long_name || '').includes(cityNorm));
          routes = matched.length ? matched : rows;
        }
      }
    } catch (e) {}
  }

  if (!routes.length) {
    return { status: 'not_found', error: `לא נמצא קו ${line}${city ? ` באזור ${city}` : ''} בנתוני משרד התחבורה.` };
  }

  // מיזוג לפי כיוון (עד 4 מסלולים ייחודיים)
  const uniqueRoutes = [];
  const seenKey = new Set();
  for (const rt of routes) {
    const k = `${rt.agency_name}|${rt.route_direction}|${rt.route_long_name}`;
    if (seenKey.has(k)) continue;
    seenKey.add(k);
    uniqueRoutes.push(rt);
    if (uniqueRoutes.length >= 4) break;
  }

  const nowMs = Date.now();
  const isToday = targetDate === getIsraelTodayStr();
  const fromIso = isToday
    ? new Date(nowMs - 5 * 60000).toISOString()
    : `${targetDate}T02:00:00Z`;
  const toIso = isToday
    ? new Date(nowMs + Math.max(2, Math.min(18, hoursAhead)) * 3600000).toISOString()
    : `${targetDate}T22:59:59Z`;

  const schedules = await Promise.all(uniqueRoutes.map(async rt => {
    const fetchRidesForWindow = async (params) => {
      const u = new URL('https://open-bus-stride-api.hasadna.org.il/gtfs_rides/list');
      for (const [k, v] of Object.entries(params)) u.searchParams.set(k, String(v));
      u.searchParams.set('order_by', 'start_time asc');
      u.searchParams.set('limit', '24');
      try {
        const r = await fetch(u.toString(), { headers: { Accept: 'application/json', 'User-Agent': UA }, signal: AbortSignal.timeout(timeoutMs) });
        if (!r.ok) return [];
        const rides = await r.json().catch(() => []);
        return Array.isArray(rides) ? rides.map(rd => fmtTimeIsrael(rd.start_time)).filter(Boolean) : [];
      } catch (e) { return []; }
    };

    let times = await fetchRidesForWindow({
      gtfs_route_id: rt.id,
      start_time_from: fromIso,
      start_time_to: toIso
    });
    let scheduleSourceNote = '';
    // גיבוי אוטומטי ליום מקביל (אתמול בחול או שבוע שעבר בשישי/מוצ"ש) אם GTFS היומי עדיין באינדוקס
    if (!times.length && rt.line_ref) {
      const dayOfWeek = new Date(Date.parse(targetDate + 'T12:00:00Z')).getUTCDay();
      const shiftDays = (dayOfWeek === 5 || dayOfWeek === 6 || dayOfWeek === 0) ? 7 : 1;
      const shiftMs = shiftDays * 86400000;
      const fbFrom = new Date(Date.parse(fromIso) - shiftMs).toISOString();
      const fbTo = new Date(Date.parse(toIso) - shiftMs).toISOString();
      times = await fetchRidesForWindow({
        gtfs_route__line_ref: rt.line_ref,
        gtfs_route__route_short_name: rt.route_short_name,
        start_time_from: fbFrom,
        start_time_to: fbTo
      });
      if (times.length) scheduleSourceNote = shiftDays === 7 ? 'לפי לוח זמנים של אותו יום בשבוע שעבר' : 'לפי לוח זמנים עדכני של אתמול';
    }
    return {
      route_id: rt.id,
      line: rt.route_short_name,
      agency: rt.agency_name || operatorNameHe(rt.operator_ref),
      direction: rt.route_direction,
      route_name: String(rt.route_long_name || '').replace(/<->/g, ' אל '),
      date: rt.date,
      upcoming_departures: [...new Set(times)].slice(0, 12),
      ...(scheduleSourceNote ? { note: scheduleSourceNote } : {})
    };
  }));

  return {
    status: 'ok',
    line,
    date: targetDate,
    schedules
  };
}

module.exports = {
  IL_OPERATORS,
  operatorNameHe,
  getIsraelTodayStr,
  fmtTimeIsrael,
  fetchCurlBusFull,
  parseStopFromCurlBus,
  searchStopsBusNearby,
  fetchStopFromStride,
  parseLiveArrivalsFromCurlBus,
  queryMotLineSchedule
};
