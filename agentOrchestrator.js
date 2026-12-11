'use strict';

function clipStr(s, max = 120) {
  const txt = String(s || '').replace(/\s+/g, ' ').trim();
  return txt.length > max ? txt.slice(0, max - 1) + '…' : txt;
}

function getAgentHolder(sOrTurn) {
  if (!sOrTurn || typeof sOrTurn !== 'object') return null;
  return sOrTurn;
}

function ensureAgentState(sOrTurn) {
  const target = getAgentHolder(sOrTurn);
  if (!target) return { turnSeq: 0, turnLedger: [], activeTask: null };
  if (!target.agentState || typeof target.agentState !== 'object') {
    target.agentState = { turnSeq: 0, turnLedger: [], activeTask: null };
  }
  const st = target.agentState;
  if (!Number.isFinite(st.turnSeq)) st.turnSeq = 0;
  if (!Array.isArray(st.turnLedger)) st.turnLedger = [];
  return st;
}

function parseTurnSubtasks(userText) {
  const raw = String(userText || '').replace(/\s+/g, ' ').trim();
  if (!raw || raw.startsWith('[')) return [];
  const norm = raw
    .replace(/(?:^|\s)שלב\s*\d+\s*[:.-]?\s*/g, ' ||| ')
    .replace(/(?:^|\s)\d+[.)]\s+/g, ' ||| ')
    .replace(/\s*(?:;|,|(?:\s+(?:וגם|ואז|אחרי\s*זה|אחר\s*כך|בנוסף|ולאחר\s*מכן)\s+))\s*/g, ' ||| ');
  const parts = norm
    .split('|||')
    .map(p => p.trim())
    .filter(p => p.length >= 4);
  if (parts.length <= 1) return [clipStr(raw, 110)];
  return parts.slice(0, 6).map(p => clipStr(p, 95));
}

function beginTurnTask(sOrTurn, userText) {
  const st = ensureAgentState(sOrTurn);
  st.turnSeq += 1;
  const turnNo = st.turnSeq;
  const goal = clipStr(userText || '[בקשה קולית]', 160);
  const subtasks = parseTurnSubtasks(userText).map((label, idx) => ({
    idx: idx + 1,
    label,
    done: false
  }));
  st.activeTask = {
    turnNo,
    goal,
    subtasks,
    startedAt: Date.now(),
    toolCalls: [],
    filesCreated: [],
    status: 'running'
  };
  return turnNo;
}

function compactToolOutcome(fname, args, out) {
  if (!out || typeof out !== 'object') return 'בוצע';
  if (out.error) return `שגיאה: ${clipStr(out.error, 70)}`;
  if (out.status === 'already_executed_in_this_turn') return 'כבר בוצע בתור זה';
  if (out.status === 'awaiting_user_email_confirmation') {
    return `ממתין לאישור מייל במקש 1 (${out.detected_email || ''})`;
  }
  const bits = [];
  if (out.status) bits.push(String(out.status));
  if (Number.isFinite(out.count)) bits.push(`${out.count} תוצאות`);
  if (out.session_file_id) bits.push(`קובץ ${out.session_file_id}`);
  if (Array.isArray(out.session_file_ids) && out.session_file_ids.length) {
    bits.push(`קבצים ${out.session_file_ids.slice(0, 4).join(',')}`);
  }
  if (out.line) bits.push(`קו ${out.line}`);
  if (out.from_station && out.to_station) bits.push(`${out.from_station}->${out.to_station}`);
  if (out.recording_id) bits.push(`הקלטה ${out.recording_id}`);
  return bits.length ? clipStr(bits.join(', '), 90) : 'בוצע בהצלחה';
}

function recordToolExecution(sOrTurn, fname, args, out) {
  const st = ensureAgentState(sOrTurn);
  if (!st.activeTask) return;
  const ok = !(out && out.error);
  const summary = compactToolOutcome(fname, args, out);
  st.activeTask.toolCalls.push({
    name: String(fname || ''),
    ok,
    summary
  });
  if (ok && Array.isArray(st.activeTask.subtasks) && st.activeTask.subtasks.length) {
    const nextPending = st.activeTask.subtasks.find(x => !x.done);
    if (nextPending) nextPending.done = true;
  }
}

function stableSortValue(val) {
  if (Array.isArray(val)) return val.map(stableSortValue);
  if (val && typeof val === 'object') {
    const out = {};
    for (const k of Object.keys(val).sort()) {
      out[k] = stableSortValue(val[k]);
    }
    return out;
  }
  return val;
}

function toolCallSignature(fname, args) {
  const clean = {};
  if (args && typeof args === 'object') {
    for (const k of Object.keys(args).sort()) {
      if (k === 'action_announcement') continue;
      clean[k] = stableSortValue(args[k]);
    }
  }
  return `${String(fname || '')}:${JSON.stringify(clean)}`;
}

function buildStepAntiDriftReminder(t, step, maxSteps) {
  if (!t || step < 1) return '';
  const st = ensureAgentState(t);
  const task = st.activeTask;
  const goal = (task && task.goal) || clipStr(t.userText || '', 140);
  const calls = (task && task.toolCalls) || [];
  const doneList = calls.filter(c => c.ok).map(c => `${c.name}(${c.summary})`);
  const failedList = calls.filter(c => !c.ok).map(c => `${c.name}(${c.summary})`);
  const pendingSubs = (task && task.subtasks || []).filter(x => !x.done).map(x => x.label);

  const lines = [
    `[מעקב משימה פנימי — שלב ${step + 1}/${maxSteps}]`,
    `מטרת התור המקורית: "${goal}"`
  ];
  if (doneList.length) lines.push(`בוצעו כבר בהצלחה: ${clipStr(doneList.join(' | '), 260)}`);
  if (failedList.length) lines.push(`נכשלו: ${clipStr(failedList.join(' | '), 160)}`);
  if (pendingSubs.length) lines.push(`תתי-משימות שטרם סומנו: ${clipStr(pendingSubs.join(' ; '), 220)}`);
  lines.push('חובה: אל תפעיל שוב כלי שכבר הצליח עם אותם פרטים. אם כל חלקי הבקשה בוצעו — סכם מיד בעברית ברורה. אם נותר שלב אמיתי — בצע רק את מה שנותר.');
  return lines.join('\n');
}

function completeTurnTask(sOrTurn, { status = 'completed', replySummary = '', openOffer = '', filesCreated = null } = {}) {
  const st = ensureAgentState(sOrTurn);
  const task = st.activeTask;
  if (!task) return;
  const uniqTools = [...new Set((task.toolCalls || []).map(c => c.name).filter(Boolean))];
  const uniqFiles = [...new Set([...(task.filesCreated || []), ...(Array.isArray(filesCreated) ? filesCreated : [])].filter(Boolean))];
  const entry = {
    turnNo: task.turnNo,
    goal: clipStr(task.goal, 90),
    status: String(status || 'completed'),
    tools: uniqTools.slice(0, 8),
    filesCreated: uniqFiles.slice(0, 8),
    openOffer: clipStr(openOffer, 80),
    replySummary: clipStr(replySummary, 100)
  };
  st.turnLedger.push(entry);
  if (st.turnLedger.length > 6) st.turnLedger = st.turnLedger.slice(-6);
  st.activeTask = null;
}

function buildAgentLedgerContext(sOrTurn) {
  const st = ensureAgentState(sOrTurn);
  const recent = (st.turnLedger || []).slice(-4);
  if (!recent.length) return '';
  const rows = recent.map(e => {
    const bits = [`תור ${e.turnNo}: "${e.goal}"`];
    if (e.tools && e.tools.length) bits.push(`[${e.tools.join(',')}]`);
    bits.push(`מצב:${e.status}`);
    if (e.filesCreated && e.filesCreated.length) bits.push(`קבצים:${e.filesCreated.join(',')}`);
    if (e.openOffer) bits.push(`הצעה:${e.openOffer}`);
    return bits.join(' ');
  });
  return clipStr(`יומן משימות אחרון (${st.turnSeq ? `תור נוכחי #${st.turnSeq}` : 'שיחה'}): ${rows.join(' || ')}`, 520);
}

module.exports = {
  ensureAgentState,
  parseTurnSubtasks,
  beginTurnTask,
  compactToolOutcome,
  recordToolExecution,
  toolCallSignature,
  buildStepAntiDriftReminder,
  completeTurnTask,
  buildAgentLedgerContext
};
