const { XMLParser } = require('fast-xml-parser');

const xmlParser = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: '@_', processEntities: false });

const PRESET_CITIES = [
  { key: '1', name: 'מודיעין עילית', lat: 31.92515, lon: 35.05310 },
  { key: '2', name: 'ירושלים', lat: 31.7683, lon: 35.2137 },
  { key: '3', name: 'תל אביב', lat: 32.0853, lon: 34.7818 },
  { key: '4', name: 'חיפה', lat: 32.7940, lon: 34.9896 },
  { key: '5', name: 'באר שבע', lat: 31.2530, lon: 34.7915 },
  { key: '6', name: 'צפת', lat: 32.9646, lon: 35.4960 },
  { key: '7', name: 'אילת', lat: 29.5577, lon: 34.9519 },
  { key: '8', name: 'בני ברק', lat: 32.0833, lon: 34.8333 }
];

const DEFAULT_CITY = PRESET_CITIES[0];

const HE_MONTHS = [
  'ינואר', 'פברואר', 'מרץ', 'אפריל', 'מאי', 'יוני',
  'יולי', 'אוגוסט', 'ספטמבר', 'אוקטובר', 'נובמבר', 'דצמבר'
];
const HE_WEEKDAYS = ['יום ראשון', 'יום שני', 'יום שלישי', 'יום רביעי', 'יום חמישי', 'יום שישי', 'שבת'];

function decodeXmlEntities(str) {
  return String(str || '')
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => {
      const n = parseInt(hex, 16);
      return Number.isFinite(n) && n > 31 ? String.fromCodePoint(n) : ' ';
    })
    .replace(/&#(\d+);/g, (_, dec) => {
      const n = Number(dec);
      return Number.isFinite(n) && n > 31 ? String.fromCodePoint(n) : ' ';
    })
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&apos;|&#0*39;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&nbsp;/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function nodeText(v) {
  if (v == null) return '';
  if (typeof v === 'string' || typeof v === 'number') return String(v);
  if (typeof v === 'object' && v['#text'] != null) return String(v['#text']);
  return '';
}

function wmoToHe(code) {
  const c = Number(code);
  if (c === 0) return 'בהיר';
  if (c === 1) return 'בהיר בעיקרו';
  if (c === 2) return 'מעונן חלקית';
  if (c === 3) return 'מעונן';
  if (c === 45 || c === 48) return 'ערפל';
  if (c >= 51 && c <= 55) return 'טפטוף';
  if (c === 56 || c === 57) return 'טפטוף קפוא';
  if (c === 61) return 'גשם קל';
  if (c === 63) return 'גשם';
  if (c === 65) return 'גשם חזק';
  if (c === 66 || c === 67) return 'גשם מקפיא';
  if (c >= 71 && c <= 77) return 'שלג';
  if (c === 80) return 'ממטרים קלים';
  if (c === 81) return 'ממטרים לפרקים';
  if (c === 82) return 'ממטרים כבדים';
  if (c === 85 || c === 86) return 'ממטרי שלג';
  if (c >= 95) return 'סופת רעמים וברקים';
  return 'מעונן חלקית';
}

function windDirToHe(deg) {
  if (deg == null || Number.isNaN(Number(deg))) return '';
  const dirs = ['צפונית', 'צפון-מזרחית', 'מזרחית', 'דרום-מזרחית', 'דרומית', 'דרום-מערבית', 'מערבית', 'צפון-מערבית'];
  return dirs[Math.round(((Number(deg) % 360) / 45)) % 8];
}

function dateLabelParts(isoDate, idx) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(isoDate || ''));
  if (!m) return { weekdayHe: `יום ${idx + 1}`, dateHe: isoDate || '', isShabbat: false, isFriday: false };
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12, 0, 0));
  const wdIdx = d.getUTCDay();
  const baseWd = HE_WEEKDAYS[wdIdx];
  const dayNum = Number(m[3]);
  const monthHe = HE_MONTHS[Number(m[2]) - 1] || m[2];
  const dateHe = `${dayNum} ב${monthHe}`;
  const prefix = idx === 0 ? 'היום, ' : (idx === 1 ? 'מחר, ' : '');
  return {
    weekdayHe: prefix + baseWd,
    rawWeekdayHe: baseWd,
    dateHe,
    shortDate: `${dayNum}/${Number(m[2])}`,
    isShabbat: wdIdx === 6,
    isFriday: wdIdx === 5
  };
}

function clothingTip(minC, maxC, rainProb, rainMm, windMax) {
  const tips = [];
  if (rainProb >= 60 || rainMm >= 3) tips.push('מומלץ לקחת מטרייה ומעיל גשם');
  else if (rainProb >= 30 || rainMm >= 0.5) tips.push('כדאי להצטייד במטרייה');
  if (maxC <= 13 || minC <= 7) tips.push('לבוש חורפי חם ומעיל, במיוחד בשעות הערב והלילה');
  else if (maxC <= 19 || minC <= 12) tips.push('לבוש ארוך וסוודר או ז׳קט קל לבוקר ולערב');
  else if (maxC >= 30) tips.push('מזג אוויר חם, להקפיד על שתייה מרובה');
  else if (maxC >= 24) tips.push('לבוש קל ונוח במשך היום');
  if (windMax >= 38) tips.push('צפויות רוחות ערות');
  return tips.join(', ');
}

// ============================================================================
// IMS (שירות מטאורולוגי ישראלי) XML Parser (30 min cache)
// ============================================================================
let imsCache = { at: 0, data: null };

function decodeImsBuffer(buf) {
  const latinHead = buf.subarray(0, 120).toString('latin1');
  if (/iso-8859-8|windows-1255/i.test(latinHead)) {
    try { return new TextDecoder('windows-1255').decode(buf); } catch (e) {}
  }
  return buf.toString('utf8');
}

async function fetchImsCountryAndCities() {
  if (imsCache.data && Date.now() - imsCache.at < 30 * 60000) return imsCache.data;
  const out = { issueTime: '', countryDays: {}, cities: [] };

  await Promise.allSettled([
    (async () => {
      const r = await fetch('https://ims.gov.il/sites/default/files/ims_data/xml_files/isr_country.xml', {
        headers: { 'User-Agent': 'Mozilla/5.0 (compatible; FON/5.0)' },
        signal: AbortSignal.timeout(8000)
      });
      if (!r.ok) return;
      const xml = decodeImsBuffer(Buffer.from(await r.arrayBuffer()));
      const parsed = xmlParser.parse(xml);
      const root = Object.values(parsed).find(v => v && typeof v === 'object' && v.Location);
      if (!root) return;
      out.issueTime = decodeXmlEntities(nodeText(root.Identification && root.Identification.IssueDateTime));
      const loc = Array.isArray(root.Location) ? root.Location[0] : root.Location;
      const units = (loc && loc.LocationData && loc.LocationData.TimeUnitData) || [];
      for (const tu of (Array.isArray(units) ? units : [units])) {
        const dt = decodeXmlEntities(nodeText(tu.Date));
        const elems = [].concat(tu.Element || []);
        for (const el of elems) {
          const name = decodeXmlEntities(nodeText(el.ElementName));
          if (/Weather in Hebrew/i.test(name)) {
            const val = decodeXmlEntities(nodeText(el.ElementValue));
            if (dt && val) out.countryDays[dt] = val;
          }
        }
      }
    })(),
    (async () => {
      const r = await fetch('https://ims.gov.il/sites/default/files/ims_data/xml_files/isr_cities.xml', {
        headers: { 'User-Agent': 'Mozilla/5.0 (compatible; FON/5.0)' },
        signal: AbortSignal.timeout(8000)
      });
      if (!r.ok) return;
      const xml = decodeImsBuffer(Buffer.from(await r.arrayBuffer()));
      const parsed = xmlParser.parse(xml);
      const root = Object.values(parsed).find(v => v && typeof v === 'object' && v.Location);
      if (!root) return;
      const locs = [].concat(root.Location || []);
      for (const l of locs) {
        const meta = l.LocationMetaData || {};
        const nameHeb = decodeXmlEntities(nodeText(meta.LocationNameHeb));
        const lat = Number(nodeText(meta.DisplayLat));
        const lon = Number(nodeText(meta.DisplayLon));
        const remarks = decodeXmlEntities(nodeText(meta.RemarksHeb));
        const days = {};
        const units = [].concat((l.LocationData && l.LocationData.TimeUnitData) || []);
        for (const tu of units) {
          const dt = decodeXmlEntities(nodeText(tu.Date));
          if (!dt) continue;
          const dObj = {};
          for (const el of [].concat(tu.Element || [])) {
            dObj[decodeXmlEntities(nodeText(el.ElementName))] = decodeXmlEntities(nodeText(el.ElementValue));
          }
          days[dt] = dObj;
        }
        if (nameHeb && Number.isFinite(lat) && Number.isFinite(lon)) {
          out.cities.push({ nameHeb, lat, lon, remarks, days });
        }
      }
    })()
  ]);

  if (Object.keys(out.countryDays).length || out.cities.length) {
    imsCache = { at: Date.now(), data: out };
  }
  return out;
}

function nearestImsCity(imsData, lat, lon) {
  if (!imsData || !imsData.cities || !imsData.cities.length) return null;
  let best = null, bestDist = Infinity;
  for (const c of imsData.cities) {
    const d = Math.hypot(c.lat - lat, c.lon - lon);
    if (d < bestDist) { bestDist = d; best = c; }
  }
  return bestDist < 0.7 ? best : null; // within ~70km inside Israel
}

// ============================================================================
// Detailed 14-day + Hourly Forecast Cache
// ============================================================================
const forecastCache = new Map();

function summarizePeriodHours(rows) {
  if (!rows.length) return null;
  const temps = rows.map(r => r.temp).filter(Number.isFinite);
  const hums = rows.map(r => r.humidity).filter(Number.isFinite);
  const probs = rows.map(r => r.rainProb).filter(Number.isFinite);
  const rains = rows.map(r => r.rainMm).filter(Number.isFinite);
  const winds = rows.map(r => r.wind).filter(Number.isFinite);
  // Pick most severe weather code in the period
  const worstCode = rows.reduce((best, r) => (r.code > best ? r.code : best), 0);
  return {
    avgTemp: temps.length ? Math.round(temps.reduce((a, b) => a + b, 0) / temps.length) : null,
    minTemp: temps.length ? Math.round(Math.min(...temps)) : null,
    maxTemp: temps.length ? Math.round(Math.max(...temps)) : null,
    humidityAvg: hums.length ? Math.round(hums.reduce((a, b) => a + b, 0) / hums.length) : null,
    rainProbMax: probs.length ? Math.round(Math.max(...probs)) : 0,
    rainMmSum: Number(rains.reduce((a, b) => a + b, 0).toFixed(1)),
    windMax: winds.length ? Math.round(Math.max(...winds)) : 0,
    conditionHe: wmoToHe(worstCode)
  };
}

async function fetchDetailedForecast(loc, { days = 14, mapsKey = '', deadline = 0 } = {}) {
  const target = loc && Number.isFinite(loc.lat) && Number.isFinite(loc.lon) ? loc : DEFAULT_CITY;
  const reqDays = Math.min(14, Math.max(1, Number(days) || 14));
  const cacheKey = `${target.lat.toFixed(2)},${target.lon.toFixed(2)},${reqDays}`;
  const cached = forecastCache.get(cacheKey);
  if (cached && Date.now() - cached.at < 20 * 60000) {
    return { ...cached.data, place: target.name || cached.data.place };
  }

  const omUrl = `https://api.open-meteo.com/v1/forecast?latitude=${target.lat}&longitude=${target.lon}` +
    `&timezone=Asia%2FJerusalem&forecast_days=${reqDays}` +
    `&current=temperature_2m,apparent_temperature,relative_humidity_2m,precipitation,rain,weather_code,cloud_cover,wind_speed_10m,wind_direction_10m,wind_gusts_10m` +
    `&daily=weather_code,temperature_2m_max,temperature_2m_min,apparent_temperature_max,apparent_temperature_min,sunrise,sunset,uv_index_max,precipitation_sum,rain_sum,precipitation_hours,precipitation_probability_max,wind_speed_10m_max,wind_gusts_10m_max,wind_direction_10m_dominant` +
    `&hourly=temperature_2m,apparent_temperature,relative_humidity_2m,precipitation_probability,precipitation,weather_code,wind_speed_10m,cloud_cover`;

  const timeoutMs = deadline ? Math.min(12000, Math.max(2000, deadline - Date.now())) : 12000;
  const [omRes, imsRes, googleNow] = await Promise.allSettled([
    fetch(omUrl, { signal: AbortSignal.timeout(timeoutMs) }).then(async r => {
      if (!r.ok) throw new Error(`Open-Meteo HTTP ${r.status}`);
      return await r.json();
    }),
    fetchImsCountryAndCities().catch(() => null),
    mapsKey ? fetch(`https://weather.googleapis.com/v1/currentConditions:lookup?key=${encodeURIComponent(mapsKey)}&location.latitude=${target.lat}&location.longitude=${target.lon}&languageCode=he`, {
      signal: AbortSignal.timeout(6000)
    }).then(r => r.ok ? r.json() : null).catch(() => null) : Promise.resolve(null)
  ]);

  if (omRes.status !== 'fulfilled' || !omRes.value || !omRes.value.daily) {
    throw new Error('לא הצלחתי לשלוף את נתוני התחזית כרגע');
  }
  const om = omRes.value;
  const ims = imsRes.status === 'fulfilled' ? imsRes.value : null;
  const gNow = googleNow.status === 'fulfilled' ? googleNow.value : null;
  const imsCity = nearestImsCity(ims, target.lat, target.lon);

  const c = om.current || {};
  const current = {
    tempC: (gNow && gNow.temperature && typeof gNow.temperature.degrees === 'number')
      ? Math.round(gNow.temperature.degrees) : Math.round(c.temperature_2m ?? 0),
    feelsLikeC: (gNow && gNow.feelsLikeTemperature && typeof gNow.feelsLikeTemperature.degrees === 'number')
      ? Math.round(gNow.feelsLikeTemperature.degrees) : Math.round(c.apparent_temperature ?? c.temperature_2m ?? 0),
    conditionHe: (gNow && gNow.weatherCondition && gNow.weatherCondition.description && gNow.weatherCondition.description.text)
      || wmoToHe(c.weather_code),
    humidity: (gNow && gNow.relativeHumidity != null) ? Math.round(gNow.relativeHumidity) : Math.round(c.relative_humidity_2m ?? 0),
    windKmh: (gNow && gNow.wind && gNow.wind.speed && gNow.wind.speed.value != null)
      ? Math.round(gNow.wind.speed.value) : Math.round(c.wind_speed_10m ?? 0),
    windGustsKmh: Math.round(c.wind_gusts_10m ?? 0),
    windDirHe: windDirToHe(c.wind_direction_10m),
    cloudCover: Math.round(c.cloud_cover ?? 0),
    precipNowMm: Number((c.precipitation || 0).toFixed(1))
  };

  // Group hourly rows by YYYY-MM-DD
  const hourlyByDate = {};
  const h = om.hourly || {};
  const hTimes = h.time || [];
  for (let i = 0; i < hTimes.length; i++) {
    const ts = String(hTimes[i] || '');
    const dateKey = ts.slice(0, 10);
    const hourNum = Number(ts.slice(11, 13));
    if (!hourlyByDate[dateKey]) hourlyByDate[dateKey] = [];
    hourlyByDate[dateKey].push({
      hour: hourNum,
      temp: h.temperature_2m ? h.temperature_2m[i] : null,
      feels: h.apparent_temperature ? h.apparent_temperature[i] : null,
      humidity: h.relative_humidity_2m ? h.relative_humidity_2m[i] : null,
      rainProb: h.precipitation_probability ? h.precipitation_probability[i] : 0,
      rainMm: h.precipitation ? h.precipitation[i] : 0,
      code: h.weather_code ? h.weather_code[i] : 0,
      wind: h.wind_speed_10m ? h.wind_speed_10m[i] : 0,
      cloud: h.cloud_cover ? h.cloud_cover[i] : 0
    });
  }

  const d = om.daily || {};
  const dTimes = d.time || [];
  const forecast = dTimes.map((dateStr, idx) => {
    const lbl = dateLabelParts(dateStr, idx);
    const hours = hourlyByDate[dateStr] || [];
    const hums = hours.map(x => x.humidity).filter(Number.isFinite);
    const humidityAvg = hums.length ? Math.round(hums.reduce((a, b) => a + b, 0) / hums.length) : null;

    const maxC = Math.round(d.temperature_2m_max[idx] ?? 0);
    const minC = Math.round(d.temperature_2m_min[idx] ?? 0);
    const feelsMaxC = Math.round(d.apparent_temperature_max ? (d.apparent_temperature_max[idx] ?? maxC) : maxC);
    const feelsMinC = Math.round(d.apparent_temperature_min ? (d.apparent_temperature_min[idx] ?? minC) : minC);
    const rainProb = Math.round(d.precipitation_probability_max ? (d.precipitation_probability_max[idx] ?? 0) : 0);
    const rainMm = Number(((d.precipitation_sum && d.precipitation_sum[idx]) || 0).toFixed(1));
    const rainHours = Math.round((d.precipitation_hours && d.precipitation_hours[idx]) || 0);
    const windMaxKmh = Math.round((d.wind_speed_10m_max && d.wind_speed_10m_max[idx]) || 0);
    const windGustsKmh = Math.round((d.wind_gusts_10m_max && d.wind_gusts_10m_max[idx]) || 0);
    const windDirHe = windDirToHe(d.wind_direction_10m_dominant && d.wind_direction_10m_dominant[idx]);
    const uvMax = Math.round((d.uv_index_max && d.uv_index_max[idx]) || 0);
    const sunrise = d.sunrise && d.sunrise[idx] ? String(d.sunrise[idx]).slice(11, 16) : '';
    const sunset = d.sunset && d.sunset[idx] ? String(d.sunset[idx]).slice(11, 16) : '';
    const conditionHe = wmoToHe(d.weather_code ? d.weather_code[idx] : 0);

    const periods = hours.length ? {
      morning: summarizePeriodHours(hours.filter(x => x.hour >= 6 && x.hour <= 11)),
      noon: summarizePeriodHours(hours.filter(x => x.hour >= 12 && x.hour <= 16)),
      evening: summarizePeriodHours(hours.filter(x => x.hour >= 17 && x.hour <= 21)),
      night: summarizePeriodHours(hours.filter(x => x.hour >= 22 || x.hour <= 5))
    } : null;

    const imsText = (ims && ims.countryDays && ims.countryDays[dateStr]) || '';
    const imsCityDay = (imsCity && imsCity.days && imsCity.days[dateStr]) || null;

    return {
      index: idx,
      date: dateStr,
      ...lbl,
      conditionHe,
      maxC,
      minC,
      feelsMaxC,
      feelsMinC,
      rainProb,
      rainMm,
      rainHours,
      windMaxKmh,
      windGustsKmh,
      windDirHe,
      humidityAvg,
      uvMax,
      sunrise,
      sunset,
      periods,
      imsText,
      imsCityDay,
      tipHe: clothingTip(minC, maxC, rainProb, rainMm, windMaxKmh)
    };
  });

  const data = {
    source: ims && Object.keys(ims.countryDays || {}).length
      ? 'השירות המטאורולוגי הישראלי ו-Open-Meteo'
      : 'Open-Meteo',
    place: target.name || 'ישראל',
    lat: target.lat,
    lon: target.lon,
    imsIssueTime: (ims && ims.issueTime) || '',
    imsCityName: imsCity ? imsCity.nameHeb : '',
    imsCountryDays: (ims && ims.countryDays) || {},
    current,
    forecast
  };

  forecastCache.set(cacheKey, { at: Date.now(), data });
  while (forecastCache.size > 40) forecastCache.delete(forecastCache.keys().next().value);
  return data;
}

// ============================================================================
// Hebrew Speech Generators (Rich, Accurate, Natural Radio Forecaster Style)
// ============================================================================
function describeDayCompactFull(day) {
  const parts = [];
  parts.push(`${day.weekdayHe}, ${day.dateHe}: ${day.conditionHe}.`);
  let tempLine = `מ-${day.minC} עד ${day.maxC} מעלות`;
  if (Math.abs(day.feelsMaxC - day.maxC) >= 2 || Math.abs(day.feelsMinC - day.minC) >= 2) {
    tempLine += ` (מורגש בין ${day.feelsMinC} ל-${day.feelsMaxC})`;
  }
  parts.push(tempLine + '.');

  if (day.rainProb >= 20 || day.rainMm >= 0.4) {
    let rainLine = `סיכוי לגשם ${day.rainProb} אחוז`;
    if (day.rainMm >= 0.5) rainLine += `, כמות צפויה כ-${day.rainMm} מילימטר`;
    if (day.rainHours >= 2) rainLine += ` למשך כ-${day.rainHours} שעות`;
    parts.push(rainLine + '.');
  }

  if (day.windMaxKmh >= 18) {
    let windLine = `רוח ${day.windDirHe ? day.windDirHe + ' ' : ''}עד ${day.windMaxKmh} קמ"ש`;
    if (day.windGustsKmh >= day.windMaxKmh + 12) windLine += ` עם משבים עד ${day.windGustsKmh} קמ"ש`;
    parts.push(windLine + '.');
  }

  if (day.humidityAvg != null && (day.index <= 2 || day.humidityAvg >= 75 || day.humidityAvg <= 30)) {
    parts.push(`לחות ממוצעת ${day.humidityAvg} אחוז.`);
  }
  return parts.join(' ');
}

function buildWeeklyForecastSpeech(data) {
  const c = data.current;
  const week = data.forecast.slice(0, 7);
  const lines = [];
  lines.push(`תחזית מזג האוויר המלאה לשבוע הקרוב עבור ${data.place}.`);

  let curLine = `כעת: ${c.conditionHe}, ${c.tempC} מעלות`;
  if (Math.abs(c.feelsLikeC - c.tempC) >= 2) curLine += ` (מורגש כמו ${c.feelsLikeC})`;
  curLine += `, לחות ${c.humidity} אחוז, רוח ${c.windDirHe ? c.windDirHe + ' ' : ''}${c.windKmh} קמ"ש.`;
  lines.push(curLine);

  const todayIms = week[0] && week[0].imsText;
  if (todayIms) {
    lines.push(`עדכון השירות המטאורולוגי: ${todayIms.slice(0, 260)}.`);
  }

  lines.push('פירוט התחזית ל-7 הימים הקרובים:');
  for (const day of week) {
    lines.push(describeDayCompactFull(day));
  }

  const rainyDays = week.filter(d => d.rainProb >= 45 || d.rainMm >= 2).map(d => d.rawWeekdayHe);
  const shabbat = week.find(d => d.isShabbat);
  if (rainyDays.length) lines.push(`ימי גשם עיקריים השבוע: ${rainyDays.join(', ')}.`);
  if (shabbat && shabbat.tipHe) lines.push(`לגבי שבת הקרובה: ${shabbat.conditionHe}, ${shabbat.minC} עד ${shabbat.maxC} מעלות, ${shabbat.tipHe}.`);

  return lines.join(' ');
}

function describePeriod(label, p) {
  if (!p) return '';
  let s = `${label}: ${p.conditionHe}, `;
  s += p.minTemp !== p.maxTemp ? `${p.minTemp} עד ${p.maxTemp} מעלות` : `כ-${p.avgTemp} מעלות`;
  if (p.rainProbMax >= 25 || p.rainMmSum >= 0.3) {
    s += `, סיכוי לגשם ${p.rainProbMax} אחוז`;
    if (p.rainMmSum >= 0.3) s += ` (${p.rainMmSum} מ"מ)`;
  }
  if (p.humidityAvg != null) s += `, לחות ${p.humidityAvg} אחוז`;
  if (p.windMax >= 20) s += `, רוח עד ${p.windMax} קמ"ש`;
  return s + '.';
}

function buildTodayTomorrowHourlySpeech(data) {
  const lines = [`פירוט שעתי עבור ${data.place} להיום ולמחר:`];
  for (const day of data.forecast.slice(0, 2)) {
    lines.push(`${day.weekdayHe}, ${day.dateHe}: טמפרטורות מ-${day.minC} עד ${day.maxC} מעלות.`);
    if (day.periods) {
      lines.push(describePeriod('בבוקר', day.periods.morning));
      lines.push(describePeriod('בצהריים', day.periods.noon));
      lines.push(describePeriod('בערב', day.periods.evening));
      lines.push(describePeriod('בלילה', day.periods.night));
    }
    if (day.sunrise && day.sunset) lines.push(`זריחה ב-${day.sunrise}, שקיעה ב-${day.sunset}.`);
    if (day.uvMax >= 6) lines.push(`מדד קרינה מרבי ${day.uvMax}.`);
    if (day.tipHe) lines.push(`המלצה ליום זה: ${day.tipHe}.`);
  }
  return lines.filter(Boolean).join(' ');
}

function buildSecondWeekSpeech(data) {
  const week2 = data.forecast.slice(7, 14);
  if (!week2.length) return 'נתוני השבוע השני אינם זמינים כרגע.';
  const lines = [`הארכת התחזית לשבוע השני (ימים 8 עד 14) עבור ${data.place}:`];
  for (const day of week2) {
    lines.push(describeDayCompactFull(day));
  }
  const w1AvgMax = Math.round(data.forecast.slice(0, 7).reduce((s, x) => s + x.maxC, 0) / Math.min(7, data.forecast.length));
  const w2AvgMax = Math.round(week2.reduce((s, x) => s + x.maxC, 0) / week2.length);
  const diff = w2AvgMax - w1AvgMax;
  const trend = diff >= 2 ? 'מגמת התחממות בהשוואה לשבוע הראשון'
    : (diff <= -2 ? 'מגמת התקררות בהשוואה לשבוע הראשון' : 'טמפרטורות דומות יחסית לשבוע הראשון');
  const w2Rainy = week2.filter(d => d.rainProb >= 40 || d.rainMm >= 1.5).map(d => d.shortDate);
  lines.push(`סיכום מגמה לשבועיים: ${trend}.` + (w2Rainy.length ? ` גשם אפשרי בשבוע השני בתאריכים ${w2Rainy.join(', ')}.` : ' ללא אירועי גשם משמעותיים בולטים בשבוע השני.'));
  return lines.join(' ');
}

function buildSingleDayDetailedSpeech(data, dayIndex) {
  const day = data.forecast[dayIndex];
  if (!day) return 'היום המבוקש אינו נמצא בטווח התחזית.';
  const lines = [
    `פירוט מלא עבור ${day.weekdayHe}, ${day.dateHe} ב${data.place}:`,
    `מצב השמיים: ${day.conditionHe}. טמפרטורות בין ${day.minC} ל-${day.maxC} מעלות (מורגש ${day.feelsMinC} עד ${day.feelsMaxC}).`
  ];
  if (day.periods) {
    lines.push(describePeriod('בוקר', day.periods.morning));
    lines.push(describePeriod('צהריים', day.periods.noon));
    lines.push(describePeriod('ערב', day.periods.evening));
    lines.push(describePeriod('לילה', day.periods.night));
  }
  if (day.rainProb > 0 || day.rainMm > 0) {
    lines.push(`הסתברות לגשם: ${day.rainProb} אחוז, משקעים מצטברים צפויים כ-${day.rainMm} מילימטר${day.rainHours ? ` במשך כ-${day.rainHours} שעות` : ''}.`);
  } else {
    lines.push('לא צפוי גשם.');
  }
  lines.push(`רוח ${day.windDirHe || ''} במהירות עד ${day.windMaxKmh} קמ"ש${day.windGustsKmh > day.windMaxKmh ? ` ומשבים עד ${day.windGustsKmh} קמ"ש` : ''}.`);
  if (day.humidityAvg != null) lines.push(`לחות יחסית ממוצעת: ${day.humidityAvg} אחוז.`);
  if (day.sunrise && day.sunset) lines.push(`זריחה ב-${day.sunrise}, שקיעה ב-${day.sunset}, מדד קרינה ${day.uvMax}.`);
  if (day.imsText) lines.push(`סקירת השירות המטאורולוגי: ${day.imsText}.`);
  if (day.tipHe) lines.push(`המלצה: ${day.tipHe}.`);
  return lines.filter(Boolean).join(' ');
}

function buildImsOfficialSpeech(data) {
  const entries = Object.entries(data.imsCountryDays || {}).sort((a, b) => a[0].localeCompare(b[0]));
  if (!entries.length) {
    return 'סקירת הטקסט של השירות המטאורולוגי הישראלי אינה זמינה כרגע, אך התחזית המפורטת ל-14 יום מעודכנת ומלאה.';
  }
  const lines = ['תחזית השירות המטאורולוגי הישראלי הרשמית לארץ:'];
  for (const [dt, txt] of entries.slice(0, 5)) {
    const lbl = dateLabelParts(dt, -1);
    lines.push(`${lbl.rawWeekdayHe || dt}, ${lbl.dateHe}: ${txt}`);
  }
  return lines.join(' ');
}

function buildWeatherEmailMarkdown(data) {
  const c = data.current;
  const lines = [
    `# תחזית מזג אוויר מפורטת ל-14 יום — ${data.place}`,
    `מקור: ${data.source}`,
    '',
    '## תנאים כעת',
    `- **מצב:** ${c.conditionHe}`,
    `- **טמפרטורה:** ${c.tempC}°C (מורגש ${c.feelsLikeC}°C)`,
    `- **לחות:** ${c.humidity}%`,
    `- **רוח:** ${c.windDirHe} ${c.windKmh} קמ"ש (משבים ${c.windGustsKmh} קמ"ש)`,
    '',
    '## תחזית מלאה לשבועיים (יום אחר יום)',
    '| יום ותאריך | מצב | מינימום | מקסימום | סיכוי גשם | כמות (מ"מ) | רוח מרבית | לחות | זריחה / שקיעה |',
    '|---|---|---|---|---|---|---|---|---|'
  ];

  for (const d of data.forecast) {
    lines.push(
      `| ${d.weekdayHe} (${d.shortDate}) | ${d.conditionHe} | ${d.minC}° | ${d.maxC}° | ${d.rainProb}% | ${d.rainMm} | ${d.windMaxKmh} קמ"ש | ${d.humidityAvg ?? '-'}% | ${d.sunrise || '-'} / ${d.sunset || '-'} |`
    );
  }

  const imsEntries = Object.entries(data.imsCountryDays || {}).sort((a, b) => a[0].localeCompare(b[0]));
  if (imsEntries.length) {
    lines.push('', '## סקירת השירות המטאורולוגי הישראלי (IMS)');
    for (const [dt, txt] of imsEntries) {
      lines.push(`- **${dt}:** ${txt}`);
    }
  }
  return lines.join('\n');
}

module.exports = {
  PRESET_CITIES,
  DEFAULT_CITY,
  fetchDetailedForecast,
  buildWeeklyForecastSpeech,
  buildTodayTomorrowHourlySpeech,
  buildSecondWeekSpeech,
  buildSingleDayDetailedSpeech,
  buildImsOfficialSpeech,
  buildWeatherEmailMarkdown
};
