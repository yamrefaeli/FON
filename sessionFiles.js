const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { execFile } = require('child_process');
const execFileP = require('util').promisify(execFile);
const { createZipBuffer, guessMimeByExt } = require('./fileBuilder');

const SESSION_FILES_ROOT = path.join(os.tmpdir(), 'fon_session_files');
fs.mkdirSync(SESSION_FILES_ROOT, { recursive: true });

function safeSfName(name, fallback = 'file.txt') {
  const clean = String(name || fallback)
    .replace(/[\\:*?"<>|\x00-\x1f]+/g, '_')
    .replace(/\.\.\//g, '')
    .replace(/^\/+/, '')
    .trim()
    .slice(0, 120);
  return clean || fallback;
}

function humanBytesHe(bytes) {
  const n = Number(bytes) || 0;
  if (n < 1024) return `${n}B`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)}KB`;
  return `${(n / (1024 * 1024)).toFixed(1)}MB`;
}

function getTargetSession(sOrTurn) {
  const s = (sOrTurn && typeof sOrTurn === 'object' && sOrTurn.session) || sOrTurn || null;
  return (s && typeof s === 'object') ? s : null;
}

function ensureSessionWorkspace(sOrTurn) {
  const s = getTargetSession(sOrTurn);
  if (!s) return null;
  if (!s.sessionFiles || typeof s.sessionFiles !== 'object' || Array.isArray(s.sessionFiles)) s.sessionFiles = {};
  if (!s.sessionFileSeq) s.sessionFileSeq = 0;
  if (!s.sessionFileDir) {
    const dirId = String(s.id || s.e || crypto.randomBytes(4).toString('hex')).replace(/[^a-zA-Z0-9_-]/g, '');
    s.sessionFileDir = path.join(SESSION_FILES_ROOT, `sf_${dirId}_${crypto.randomBytes(2).toString('hex')}`);
  }
  fs.mkdirSync(s.sessionFileDir, { recursive: true });
  return s;
}

function registerSessionFile(sOrTurn, {
  filename,
  kind = 'file',
  mimeType = '',
  buffer = null,
  filePath = '',
  textContent = null,
  sourceUrl = '',
  itemId = '',
  title = '',
  description = ''
}) {
  const s = ensureSessionWorkspace(sOrTurn);
  if (!s) return null;

  const cleanName = safeSfName(filename || (title ? `${title}.txt` : 'file.txt'));
  const mime = mimeType || guessMimeByExt(cleanName);
  const id = `f${++s.sessionFileSeq}`;
  const diskName = `${id}_${path.basename(cleanName).replace(/[^a-zA-Z0-9._-]/g, '_')}`;
  const diskPath = path.join(s.sessionFileDir, diskName);

  let size = 0;
  if (Buffer.isBuffer(buffer)) {
    fs.writeFileSync(diskPath, buffer);
    size = buffer.length;
  } else if (typeof textContent === 'string') {
    const buf = Buffer.from(textContent, 'utf8');
    fs.writeFileSync(diskPath, buf);
    size = buf.length;
  } else if (filePath && fs.existsSync(filePath)) {
    fs.copyFileSync(filePath, diskPath);
    size = fs.statSync(diskPath).size;
  } else {
    return null;
  }

  const isText = /^(text\/|application\/(json|xml|javascript))/.test(mime)
    || /\.(txt|md|html|htm|css|js|ts|py|json|csv|xml|sql|svg|yaml|yml|ini|sh|bat)$/i.test(cleanName);

  const agentHolder = (sOrTurn && sOrTurn.agentState) || (s && s.agentState) || null;
  const turnNo = Number((agentHolder && agentHolder.turnSeq) || 0);

  const rec = {
    id,
    turnNo,
    filename: cleanName,
    kind, // 'audio' | 'video' | 'image' | 'html' | 'code' | 'document' | 'zip' | 'file'
    mimeType: mime,
    diskPath,
    size,
    isText,
    sourceUrl: String(sourceUrl || '').trim(),
    itemId: String(itemId || '').trim(),
    title: String(title || cleanName).slice(0, 100),
    description: String(description || '').slice(0, 180),
    createdAt: Date.now()
  };

  s.sessionFiles[id] = rec;
  if (agentHolder && agentHolder.activeTask && Array.isArray(agentHolder.activeTask.filesCreated)) {
    if (!agentHolder.activeTask.filesCreated.includes(id)) agentHolder.activeTask.filesCreated.push(id);
  }

  // שמירה על תקרת קבצים לשיחה (עד 35 קבצים כדי להגן על דיסק Render)
  const all = Object.values(s.sessionFiles).sort((a, b) => a.createdAt - b.createdAt);
  while (all.length > 35) {
    const old = all.shift();
    if (old) {
      delete s.sessionFiles[old.id];
      fs.rm(old.diskPath, { force: true }, () => {});
    }
  }
  return rec;
}

function listSessionFiles(sOrTurn) {
  const s = getTargetSession(sOrTurn);
  if (!s || !s.sessionFiles) return [];
  return Object.values(s.sessionFiles)
    .filter(f => f && f.diskPath && fs.existsSync(f.diskPath))
    .sort((a, b) => a.createdAt - b.createdAt);
}

function getSessionFile(sOrTurn, idOrName) {
  const list = listSessionFiles(sOrTurn);
  const q = String(idOrName || '').trim();
  if (!q) return null;
  const low = q.toLowerCase();
  return list.find(f => f.id.toLowerCase() === low)
    || list.find(f => f.filename.toLowerCase() === low)
    || list.find(f => f.filename.toLowerCase().includes(low) || f.title.toLowerCase().includes(low))
    || null;
}

function findExistingMediaSessionFile(sOrTurn, { itemId = '', sourceUrl = '', kind = '' } = {}) {
  const list = listSessionFiles(sOrTurn);
  if (!list.length) return null;
  const cleanId = String(itemId || '').trim();
  const cleanUrl = String(sourceUrl || '').trim();
  return list.find(f => {
    if (kind && f.kind !== kind) return false;
    if (cleanId && f.itemId && f.itemId === cleanId) return true;
    if (cleanUrl && f.sourceUrl && f.sourceUrl === cleanUrl) return true;
    return false;
  }) || null;
}

function readSessionFileBuffer(rec) {
  if (!rec || !rec.diskPath || !fs.existsSync(rec.diskPath)) return null;
  return fs.readFileSync(rec.diskPath);
}

function readSessionFileText(rec, maxChars = 16000) {
  const buf = readSessionFileBuffer(rec);
  if (!buf) return '';
  return buf.toString('utf8').slice(0, maxChars);
}

function editSessionFileText(sOrTurn, idOrName, { newContent = null, appendText = null, findText = null, replaceText = null }) {
  const rec = getSessionFile(sOrTurn, idOrName);
  if (!rec) return { error: 'הקובץ המבוקש לא נמצא בקבצי השיחה' };
  if (!rec.isText) return { error: `הקובץ ${rec.filename} הוא קובץ בינארי (${rec.mimeType}) ולא קובץ טקסט/קוד לעריכה` };
  let cur = fs.readFileSync(rec.diskPath, 'utf8');
  if (typeof newContent === 'string') {
    cur = newContent;
  } else if (typeof findText === 'string' && findText.length > 0) {
    if (!cur.includes(findText)) return { error: `הטקסט המבוקש להחלפה לא נמצא בתוך ${rec.filename}` };
    cur = cur.split(findText).join(String(replaceText ?? ''));
  } else if (typeof appendText === 'string') {
    cur = cur + (cur.endsWith('\n') ? '' : '\n') + appendText;
  } else {
    return { error: 'יש לציין new_content, append_text או find_text+replace_text לעריכת הקובץ' };
  }
  const buf = Buffer.from(cur, 'utf8');
  fs.writeFileSync(rec.diskPath, buf);
  rec.size = buf.length;
  return { status: 'updated', file_id: rec.id, filename: rec.filename, size: rec.size };
}

function renameSessionFile(sOrTurn, idOrName, newFilename) {
  const rec = getSessionFile(sOrTurn, idOrName);
  if (!rec) return { error: 'הקובץ המבוקש לא נמצא בקבצי השיחה' };
  const clean = safeSfName(newFilename, rec.filename);
  rec.filename = clean;
  rec.mimeType = guessMimeByExt(clean);
  return { status: 'renamed', file_id: rec.id, filename: rec.filename };
}

function deleteSessionFile(sOrTurn, idOrName) {
  const s = getTargetSession(sOrTurn);
  const rec = getSessionFile(sOrTurn, idOrName);
  if (!s || !rec) return { error: 'הקובץ המבוקש לא נמצא בקבצי השיחה' };
  delete s.sessionFiles[rec.id];
  fs.rm(rec.diskPath, { force: true }, () => {});
  return { status: 'deleted', file_id: rec.id, filename: rec.filename };
}

function zipSessionFiles(sOrTurn, fileIds, zipFilename = 'files_bundle.zip') {
  const list = Array.isArray(fileIds) && fileIds.length
    ? fileIds.map(id => getSessionFile(sOrTurn, id)).filter(Boolean)
    : listSessionFiles(sOrTurn);
  if (!list.length) return { error: 'לא נמצאו קבצים מתאימים לאריזה ב-ZIP' };

  const entries = [];
  for (const rec of list) {
    const buf = readSessionFileBuffer(rec);
    if (buf) entries.push({ name: rec.filename, data: buf });
  }
  if (!entries.length) return { error: 'הקבצים שנבחרו אינם זמינים בדיסק' };

  let zName = safeSfName(zipFilename || 'files_bundle.zip', 'files_bundle.zip');
  if (!/\.zip$/i.test(zName)) zName += '.zip';
  const zipBuf = createZipBuffer(entries);
  const created = registerSessionFile(sOrTurn, {
    filename: zName,
    kind: 'zip',
    mimeType: 'application/zip',
    buffer: zipBuf,
    title: zName,
    description: `ארכיון ZIP הכולל ${entries.length} קבצים: ${entries.map(e => e.name).join(', ').slice(0, 120)}`
  });
  return {
    status: 'zipped',
    file_id: created.id,
    filename: created.filename,
    size: created.size,
    included_files: entries.map(e => e.name),
    record: created
  };
}

async function trimOrConvertSessionMedia(sOrTurn, idOrName, { ffmpegBin, targetFormat = 'mp3', startSec = 0, durationSec = 0, outputFilename = '' }) {
  if (!ffmpegBin) return { error: 'כלי העיבוד FFmpeg אינו זמין כרגע' };
  const rec = getSessionFile(sOrTurn, idOrName);
  if (!rec) return { error: 'הקובץ המבוקש לא נמצא בקבצי השיחה' };
  const s = ensureSessionWorkspace(sOrTurn);
  const fmt = ['mp3', 'wav', 'mp4', 'm4a'].includes(String(targetFormat || '').toLowerCase())
    ? String(targetFormat).toLowerCase()
    : 'mp3';
  const base = rec.filename.replace(/\.[a-z0-9]+$/i, '');
  const outName = safeSfName(outputFilename || `${base}_edited.${fmt}`);
  const outTmp = path.join(s.sessionFileDir, `conv_${crypto.randomBytes(3).toString('hex')}.${fmt}`);

  const args = ['-y', '-v', 'error', '-threads', '1'];
  if (Number(startSec) > 0) args.push('-ss', String(Math.max(0, Number(startSec))));
  args.push('-i', rec.diskPath);
  if (Number(durationSec) > 0) args.push('-t', String(Math.max(1, Number(durationSec))));

  if (fmt === 'mp3') args.push('-vn', '-c:a', 'libmp3lame', '-b:a', '128k', outTmp);
  else if (fmt === 'wav') args.push('-vn', '-ar', '8000', '-ac', '1', '-c:a', 'pcm_s16le', outTmp);
  else if (fmt === 'm4a') args.push('-vn', '-c:a', 'aac', '-b:a', '128k', outTmp);
  else args.push('-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '26', '-c:a', 'aac', '-b:a', '96k', '-movflags', '+faststart', outTmp);

  try {
    await execFileP(ffmpegBin, args, { timeout: 240000 });
    const created = registerSessionFile(sOrTurn, {
      filename: outName,
      kind: fmt === 'mp4' ? 'video' : 'audio',
      mimeType: guessMimeByExt(outName),
      filePath: outTmp,
      title: outName,
      description: `נוצר מ-${rec.filename} (${fmt}${startSec ? `, מ-${startSec}ש׳` : ''}${durationSec ? `, אורך ${durationSec}ש׳` : ''})`
    });
    return { status: 'converted', file_id: created.id, filename: created.filename, size: created.size, record: created };
  } catch (e) {
    return { error: `עיבוד הקובץ נכשל: ${e.message}` };
  } finally {
    fs.rm(outTmp, { force: true }, () => {});
  }
}

function buildSessionFilesPromptSummary(sOrTurn) {
  const list = listSessionFiles(sOrTurn);
  if (!list.length) return '';
  const s = getTargetSession(sOrTurn);
  const agentHolder = (sOrTurn && sOrTurn.agentState) || (s && s.agentState) || null;
  const curTurn = Number((agentHolder && agentHolder.turnSeq) || 0);
  const recent = list.slice(-15);
  const fmt = (f, includeTurn) =>
    `[${f.id}]${includeTurn && f.turnNo ? ` (תור ${f.turnNo})` : ''} ${f.filename} (${f.kind}, ${humanBytesHe(f.size)}${f.description ? ', ' + f.description.slice(0, 65) : ''})`;

  if (curTurn > 0) {
    const curFiles = recent.filter(f => Number(f.turnNo || 0) === curTurn);
    const oldFiles = recent.filter(f => Number(f.turnNo || 0) !== curTurn);
    const parts = [];
    if (curFiles.length) {
      parts.push(`קבצים שנוצרו בתור הנוכחי (תור #${curTurn} — זמינים לעבודה/עריכה ב-manage_session_files או session_file_ids): ${curFiles.map(f => fmt(f, false)).join(' | ')}.`);
    }
    if (oldFiles.length) {
      parts.push(`קבצים מתורים קודמים בשיחה (השתמש ב-manage_session_files/session_file_ids אך ורק אם המתקשר התייחס אליהם במפורש — לעולם אל תשלח או תצרף קבצים ישנים למשימה חדשה!): ${oldFiles.map(f => fmt(f, true)).join(' | ')}.`);
    }
    return parts.join('\n');
  }

  const lines = recent.map(f => fmt(f, false));
  return `קבצים שכבר נוצרו/הורדו וזמינים בשיחה זו (אין צורך להוריד או לייצר מחדש — השתמש ב-manage_session_files או ב-session_file_ids): ${lines.join(' | ')}.`;
}

function cleanupSessionFilesWorkspace(s) {
  if (!s) return;
  if (s.sessionFileDir) {
    fs.rm(s.sessionFileDir, { recursive: true, force: true }, () => {});
  }
  s.sessionFiles = {};
}

module.exports = {
  registerSessionFile,
  listSessionFiles,
  getSessionFile,
  findExistingMediaSessionFile,
  readSessionFileBuffer,
  readSessionFileText,
  editSessionFileText,
  renameSessionFile,
  deleteSessionFile,
  zipSessionFiles,
  trimOrConvertSessionMedia,
  buildSessionFilesPromptSummary,
  cleanupSessionFilesWorkspace,
  humanBytesHe
};
