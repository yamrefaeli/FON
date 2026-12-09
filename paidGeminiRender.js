// ============================================================================
// מודלי Gemini בתשלום (לבקשה מפורשת בלבד: Neon, Carbon, Google Search, Lyria 3.5)
// + בדיקת מודלים חדשים ועדכון עצמאי מאומת של משתני סביבה ב-Render
// ============================================================================

const GBASE = String(process.env.GEMINI_BASE || 'https://generativelanguage.googleapis.com/v1beta/models/').trim();
const RENDER_API_BASE = 'https://api.render.com/v1';

const SAFE_MODEL_ENV_KEYS = new Set([
  'TEXT_MODEL',
  'TEXT_MODEL_FALLBACK',
  'TTS_MODEL',
  'IMAGE_MODEL',
  'GEMINI_NEON_MODEL',
  'GEMINI_CARBON_MODEL',
  'GEMINI_HYDROGEN_MODEL',
  'GEMINI_LYRIA_MODEL',
  'GEMINI_PAID_SEARCH_MODEL',
  'GROQ_REASONING_MODELS',
  'CF_IMAGE_MODEL'
]);

const keyList = v => String(v || '').split(',').map(s => s.trim()).filter(Boolean);

function getPaidGeminiKeys() {
  return [...new Set([
    ...keyList(process.env.GEMINI_PAID_API_KEYS),
    ...keyList(process.env.GEMINI_PRO_API_KEYS),
    ...keyList(process.env.GEMINI_PAID_KEY),
    ...keyList(process.env.GEMINI_PRO_API_KEY)
  ])];
}

function getPaidModelConfig() {
  return {
    neon: String(process.env.GEMINI_NEON_MODEL || 'gemini-4-neon').trim(),
    carbon: String(process.env.GEMINI_CARBON_MODEL || 'gemini-4-carbon').trim(),
    hydrogen: String(process.env.GEMINI_HYDROGEN_MODEL || 'gemini-4-hydrogen').trim(),
    search: String(process.env.GEMINI_PAID_SEARCH_MODEL || process.env.GEMINI_NEON_MODEL || 'gemini-4-neon').trim(),
    lyria: String(process.env.GEMINI_LYRIA_MODEL || 'lyria-3.5').trim()
  };
}

// שומר סף קשיח: מאמת שהמתקשר אכן ביקש במפורש להפעיל מודל בתשלום / ניאון / קרבון / ליריה / גוגל סרץ'
function hasExplicitPaidRequest(userText = '', explicitFlag = false) {
  const txt = String(userText || '');
  const re = /בתשלום|מפתח\s*(?:ה)?תשלום|ניאון|קרבון|ליריה|לירייה|ג'?מיני\s*(?:4|פרו|מתקדם|בתשלום|ניאון|קרבון)|גוגל\s*סרץ'?|גוגל\s*סרצ'?|חיפוש\s*גוגל\s*(?:רשמי|מובנה|בתשלום)|תיצור\s*שיר|תייצר\s*שיר|תלחין|להלחין|הפקת\s*מוזיקה|\bneon\b|\bcarbon\b|\blyria\b|\bpaid\b|\bgemini[\s-]*4\b|\bgoogle\s*search\b/i;
  return Boolean(re.test(txt) || (explicitFlag && /פרויקט|מורכב|מתקדם|מוזיקה|שיר|מחקר|עדכן|מודל/i.test(txt)));
}

function resolvePaidModelId(choice = 'neon') {
  const cfg = getPaidModelConfig();
  const c = String(choice || 'neon').trim().toLowerCase();
  if (c === 'carbon' || /קרבון/.test(c)) return cfg.carbon;
  if (c === 'neon' || /ניאון/.test(c) || c === 'auto' || c === 'default') return cfg.neon;
  if (c === 'hydrogen' || /הידרוגן|מימן/.test(c)) return cfg.hydrogen;
  if (c === 'search') return cfg.search;
  if (c === 'lyria' || /לירי/.test(c)) return cfg.lyria;
  // allow explicit verified model ID like "gemini-4-carbon" or "gemini-3.5-pro"
  if (/^(?:gemini|lyria)-[a-z0-9._-]+$/i.test(c)) return c;
  return cfg.neon;
}

async function callPaidGeminiContent({
  modelId,
  systemText = '',
  promptText,
  useGoogleSearch = false,
  thinkingLevel = 'high',
  maxOutputTokens = 16384,
  timeoutMs = 110000
}) {
  const keys = getPaidGeminiKeys();
  if (!keys.length) {
    return {
      ok: false,
      error: 'מפתח המודלים בתשלום (GEMINI_PAID_API_KEYS) אינו מוגדר ב-Render. הגדירו את GEMINI_PAID_API_KEYS במשתני הסביבה ב-Render כדי להפעיל את Neon, Carbon, Google Search ו-Lyria.'
    };
  }

  const body = {
    contents: [{ role: 'user', parts: [{ text: String(promptText || '') }] }],
    generationConfig: {
      maxOutputTokens,
      temperature: useGoogleSearch ? 1.0 : 0.7
    }
  };
  if (systemText) body.systemInstruction = { parts: [{ text: systemText }] };
  if (useGoogleSearch) body.tools = [{ google_search: {} }];

  const tryThinking = thinkingLevel && !/lyria/i.test(modelId) ? [thinkingLevel, null] : [null];
  let lastErr = 'שגיאה לא ידועה';

  for (const key of keys) {
    for (const lvl of tryThinking) {
      const reqBody = JSON.parse(JSON.stringify(body));
      if (lvl) reqBody.generationConfig.thinkingConfig = { thinkingLevel: lvl };
      try {
        const r = await fetch(`${GBASE}${encodeURIComponent(modelId)}:generateContent`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
          body: JSON.stringify(reqBody),
          signal: AbortSignal.timeout(timeoutMs)
        });
        if (!r.ok) {
          const txt = (await r.text().catch(() => '')).slice(0, 300);
          lastErr = `${modelId} HTTP ${r.status}: ${txt}`;
          if (r.status === 400 && /think/i.test(txt) && lvl) continue;
          if (r.status === 429 || r.status === 401 || r.status === 403 || r.status >= 500) break;
          return { ok: false, error: lastErr };
        }
        const j = await r.json();
        const cand = (j.candidates && j.candidates[0]) || {};
        const parts = (cand.content && cand.content.parts) || [];
        const text = parts.filter(p => !p.thought && p.text).map(p => p.text).join('').trim();
        const gMeta = cand.groundingMetadata || {};
        const sources = (gMeta.groundingChunks || [])
          .map(ch => ch && ch.web && { title: ch.web.title || '', url: ch.web.uri || '' })
          .filter(x => x && x.url)
          .slice(0, 8);
        return {
          ok: true,
          model: modelId,
          text,
          sources,
          searchQueries: gMeta.webSearchQueries || [],
          usage: j.usageMetadata || null,
          finishReason: cand.finishReason || ''
        };
      } catch (e) {
        lastErr = `${modelId}: ${e.message}`;
      }
    }
  }
  return { ok: false, error: lastErr };
}

function wrapPcmAsWav(pcmBuf, sampleRate = 44100, channels = 2, bitsPerSample = 16) {
  const hdr = Buffer.alloc(44);
  const byteRate = sampleRate * channels * (bitsPerSample / 8);
  const blockAlign = channels * (bitsPerSample / 8);
  hdr.write('RIFF', 0);
  hdr.writeUInt32LE(36 + pcmBuf.length, 4);
  hdr.write('WAVE', 8);
  hdr.write('fmt ', 12);
  hdr.writeUInt32LE(16, 16);
  hdr.writeUInt16LE(1, 20);
  hdr.writeUInt16LE(channels, 22);
  hdr.writeUInt32LE(sampleRate, 24);
  hdr.writeUInt32LE(byteRate, 28);
  hdr.writeUInt16LE(blockAlign, 32);
  hdr.writeUInt16LE(bitsPerSample, 34);
  hdr.write('data', 36);
  hdr.writeUInt32LE(pcmBuf.length, 40);
  return Buffer.concat([hdr, pcmBuf]);
}

async function generateMusicWithLyria({ prompt, lyrics = '', style = '', instrumental = false, modelOverride = '' }) {
  const keys = getPaidGeminiKeys();
  if (!keys.length) {
    return {
      ok: false,
      error: 'מפתח המודלים בתשלום (GEMINI_PAID_API_KEYS) אינו מוגדר ב-Render. יש להגדיר GEMINI_PAID_API_KEYS כדי להפעיל את Lyria ליצירת מוזיקה.'
    };
  }

  const cfg = getPaidModelConfig();
  const candidates = [...new Set([
    modelOverride || cfg.lyria,
    'lyria-3.5',
    'lyria-3-clip-preview'
  ].filter(Boolean))];

  const fullPrompt = [
    String(prompt || '').trim(),
    style ? `Musical style: ${style}.` : '',
    instrumental ? 'Instrumental track only, no vocals.' : '',
    lyrics ? `Lyrics:\n${lyrics}` : ''
  ].filter(Boolean).join('\n\n').slice(0, 3500);

  let lastErr = 'Lyria generation failed';
  for (const modelId of candidates) {
    for (const key of keys) {
      try {
        const r = await fetch(`${GBASE}${encodeURIComponent(modelId)}:generateContent`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
          body: JSON.stringify({
            contents: [{ role: 'user', parts: [{ text: fullPrompt }] }],
            generationConfig: { responseModalities: ['AUDIO', 'TEXT'] }
          }),
          signal: AbortSignal.timeout(120000)
        });
        if (!r.ok) {
          const errTxt = (await r.text().catch(() => '')).slice(0, 260);
          lastErr = `${modelId} HTTP ${r.status}: ${errTxt}`;
          if (r.status === 404) break; // try next model candidate
          continue;
        }
        const j = await r.json();
        const parts = (((j.candidates || [])[0] || {}).content || {}).parts || [];
        const audioPart = parts.find(p => p.inlineData && p.inlineData.data && /^audio\//i.test(p.inlineData.mimeType || ''));
        const textNotes = parts.filter(p => p.text).map(p => p.text).join('\n').trim();
        if (!audioPart) {
          lastErr = `${modelId} לא החזיר קובץ שמע`;
          continue;
        }
        let mime = String(audioPart.inlineData.mimeType || 'audio/mp3').toLowerCase();
        let buf = Buffer.from(audioPart.inlineData.data, 'base64');
        let ext = 'mp3';
        if (mime.includes('pcm') || mime.includes('l16')) {
          const rateM = /rate=(\d+)/i.exec(mime);
          const rate = rateM ? Number(rateM[1]) : 44100;
          buf = wrapPcmAsWav(buf, rate, 2, 16);
          mime = 'audio/wav';
          ext = 'wav';
        } else if (mime.includes('wav')) {
          ext = 'wav';
        } else if (mime.includes('ogg')) {
          ext = 'ogg';
        } else if (mime.includes('mp4') || mime.includes('m4a')) {
          ext = 'm4a';
        }
        return { ok: true, model: modelId, buffer: buf, mimeType: mime.split(';')[0], ext, notes: textNotes };
      } catch (e) {
        lastErr = `${modelId}: ${e.message}`;
      }
    }
  }
  return { ok: false, error: lastErr };
}

// ============================================================================
// אימות מודלים מול Gemini API + עדכון עצמאי מאומת של משתני סביבה ב-Render
// ============================================================================
async function listAvailableGeminiModels(extraFreeKeys = []) {
  const allKeys = [...new Set([...getPaidGeminiKeys(), ...extraFreeKeys])];
  if (!allKeys.length) return { ok: false, error: 'אין מפתח Gemini API זמין לבדיקת רשימת המודלים' };

  let lastErr = '';
  for (const key of allKeys) {
    try {
      const base = GBASE.replace(/\/models\/?$/, '');
      const r = await fetch(`${base}/models?pageSize=200`, {
        headers: { 'x-goog-api-key': key, Accept: 'application/json' },
        signal: AbortSignal.timeout(12000)
      });
      if (!r.ok) {
        lastErr = `HTTP ${r.status}`;
        continue;
      }
      const j = await r.json();
      const models = (j.models || []).map(m => ({
        id: String(m.name || '').replace(/^models\//, ''),
        displayName: m.displayName || '',
        methods: m.supportedGenerationMethods || []
      })).filter(m => m.id);
      return { ok: true, models };
    } catch (e) {
      lastErr = e.message;
    }
  }
  return { ok: false, error: lastErr || 'לא הצלחתי לשלוף את רשימת המודלים מגוגל' };
}

async function verifyGeminiModelExists(modelId, extraFreeKeys = []) {
  const cleanId = String(modelId || '').trim().replace(/^models\//, '');
  if (!cleanId) return { ok: false, error: 'שם מודל ריק' };
  const allKeys = [...new Set([...getPaidGeminiKeys(), ...extraFreeKeys])];
  if (!allKeys.length) return { ok: false, error: 'אין מפתח Gemini API זמין לאימות המודל' };

  let lastErr = '';
  for (const key of allKeys) {
    try {
      const r = await fetch(`${GBASE}${encodeURIComponent(cleanId)}`, {
        headers: { 'x-goog-api-key': key, Accept: 'application/json' },
        signal: AbortSignal.timeout(10000)
      });
      if (r.ok) {
        const j = await r.json().catch(() => ({}));
        return {
          ok: true,
          verified: true,
          id: String(j.name || cleanId).replace(/^models\//, ''),
          displayName: j.displayName || cleanId,
          methods: j.supportedGenerationMethods || []
        };
      }
      lastErr = `HTTP ${r.status}`;
    } catch (e) {
      lastErr = e.message;
    }
  }
  return { ok: false, verified: false, error: `המודל ${cleanId} לא נמצא או לא אומת ב-Gemini API (${lastErr})` };
}

function getRenderConfig() {
  return {
    apiKey: String(process.env.RENDER_API_KEY || '').trim(),
    serviceId: String(process.env.RENDER_SERVICE_ID || 'srv-dc2qb2mc6qcc73fp7qt0').trim()
  };
}

async function getRenderModelEnvVars() {
  const { apiKey, serviceId } = getRenderConfig();
  if (!apiKey || !serviceId) {
    return { ok: false, error: 'RENDER_API_KEY אינו מוגדר בשרת' };
  }
  try {
    const r = await fetch(`${RENDER_API_BASE}/services/${encodeURIComponent(serviceId)}/env-vars?limit=100`, {
      headers: { Authorization: `Bearer ${apiKey}`, Accept: 'application/json' },
      signal: AbortSignal.timeout(10000)
    });
    if (!r.ok) return { ok: false, error: `Render API HTTP ${r.status}` };
    const arr = await r.json();
    const current = {};
    for (const item of (Array.isArray(arr) ? arr : [])) {
      const ev = item && item.envVar;
      if (ev && SAFE_MODEL_ENV_KEYS.has(ev.key)) current[ev.key] = ev.value;
    }
    return { ok: true, serviceId, envVars: current };
  } catch (e) {
    return { ok: false, error: e.message };
  }
}

async function updateRenderModelEnvVar({ envKey, envValue, triggerDeploy = true }) {
  const key = String(envKey || '').trim().toUpperCase();
  const val = String(envValue || '').trim();
  if (!SAFE_MODEL_ENV_KEYS.has(key)) {
    return { ok: false, error: `המשתנה ${key} אינו ברשימת משתני המודלים המותרים לעדכון עצמאי.` };
  }
  if (!val || val.length > 160) return { ok: false, error: 'ערך משתנה לא תקין' };

  const { apiKey, serviceId } = getRenderConfig();
  if (!apiKey || !serviceId) {
    return { ok: false, error: 'RENDER_API_KEY או RENDER_SERVICE_ID אינם מוגדרים בשרת' };
  }

  const r = await fetch(`${RENDER_API_BASE}/services/${encodeURIComponent(serviceId)}/env-vars/${encodeURIComponent(key)}`, {
    method: 'PUT',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
      Accept: 'application/json'
    },
    body: JSON.stringify({ value: val }),
    signal: AbortSignal.timeout(12000)
  });
  if (!r.ok) {
    const t = (await r.text().catch(() => '')).slice(0, 200);
    return { ok: false, error: `עדכון Render נכשל (HTTP ${r.status}): ${t}` };
  }

  let deployId = '';
  if (triggerDeploy) {
    try {
      const dr = await fetch(`${RENDER_API_BASE}/services/${encodeURIComponent(serviceId)}/deploys`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
          Accept: 'application/json'
        },
        body: JSON.stringify({ clearCache: 'do_not_clear' }),
        signal: AbortSignal.timeout(12000)
      });
      if (dr.ok) {
        const dj = await dr.json().catch(() => ({}));
        deployId = dj.id || (dj.deploy && dj.deploy.id) || '';
      }
    } catch (e) {}
  }

  // עדכון גם בזיכרון החי של השרת עד שהפריסה החדשה תעלה
  process.env[key] = val;
  return { ok: true, key, value: val, deployId };
}

module.exports = {
  SAFE_MODEL_ENV_KEYS,
  getPaidGeminiKeys,
  getPaidModelConfig,
  hasExplicitPaidRequest,
  resolvePaidModelId,
  callPaidGeminiContent,
  generateMusicWithLyria,
  listAvailableGeminiModels,
  verifyGeminiModelExists,
  getRenderConfig,
  getRenderModelEnvVars,
  updateRenderModelEnvVar
};
