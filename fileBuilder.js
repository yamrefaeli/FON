const zlib = require('zlib');

// ============================================================================
// 1. מחולל ארכיוני ZIP תקני בזיכרון (ללא תלויות חיצוניות) — לקבצים בודדים, מרובים ותוכנות
// ============================================================================
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
    t[i] = c >>> 0;
  }
  return t;
})();

function crc32(buf) {
  let crc = 0xFFFFFFFF;
  for (let i = 0; i < buf.length; i++) {
    crc = CRC_TABLE[(crc ^ buf[i]) & 0xFF] ^ (crc >>> 8);
  }
  return (crc ^ 0xFFFFFFFF) >>> 0;
}

function createZipBuffer(entries) {
  // entries: [{ name: 'path/file.ext', data: Buffer | string }]
  const localParts = [];
  const centralParts = [];
  let offset = 0;
  const usedNames = new Set();

  for (const entry of entries) {
    let cleanName = String(entry.name || 'file.txt')
      .replace(/^\/+/, '')
      .replace(/\\/g, '/')
      .replace(/\.\.\//g, '');
    if (!cleanName) cleanName = 'file.txt';
    if (usedNames.has(cleanName)) {
      const dot = cleanName.lastIndexOf('.');
      let idx = 2;
      let cand = cleanName;
      while (usedNames.has(cand)) {
        cand = dot > 0 ? `${cleanName.slice(0, dot)}_${idx}${cleanName.slice(dot)}` : `${cleanName}_${idx}`;
        idx++;
      }
      cleanName = cand;
    }
    usedNames.add(cleanName);

    const nameBuf = Buffer.from(cleanName, 'utf8');
    const rawBuf = Buffer.isBuffer(entry.data) ? entry.data : Buffer.from(String(entry.data || ''), 'utf8');
    const crc = crc32(rawBuf);
    const compressed = zlib.deflateRawSync(rawBuf, { level: 6 });
    const useStore = compressed.length >= rawBuf.length;
    const bodyBuf = useStore ? rawBuf : compressed;
    const method = useStore ? 0 : 8;

    const localHdr = Buffer.alloc(30);
    localHdr.writeUInt32LE(0x04034b50, 0);
    localHdr.writeUInt16LE(20, 4);
    localHdr.writeUInt16LE(0x0800, 6); // UTF-8 filename flag
    localHdr.writeUInt16LE(method, 8);
    localHdr.writeUInt16LE(0, 10);
    localHdr.writeUInt16LE(0x597B, 12);
    localHdr.writeUInt32LE(crc, 14);
    localHdr.writeUInt32LE(bodyBuf.length, 18);
    localHdr.writeUInt32LE(rawBuf.length, 22);
    localHdr.writeUInt16LE(nameBuf.length, 26);
    localHdr.writeUInt16LE(0, 28);

    localParts.push(localHdr, nameBuf, bodyBuf);

    const centHdr = Buffer.alloc(46);
    centHdr.writeUInt32LE(0x02014b50, 0);
    centHdr.writeUInt16LE(20, 4);
    centHdr.writeUInt16LE(20, 6);
    centHdr.writeUInt16LE(0x0800, 8); // UTF-8 filename flag
    centHdr.writeUInt16LE(method, 10);
    centHdr.writeUInt16LE(0, 12);
    centHdr.writeUInt16LE(0x597B, 14);
    centHdr.writeUInt32LE(crc, 16);
    centHdr.writeUInt32LE(bodyBuf.length, 20);
    centHdr.writeUInt32LE(rawBuf.length, 24);
    centHdr.writeUInt16LE(nameBuf.length, 28);
    centHdr.writeUInt16LE(0, 30);
    centHdr.writeUInt16LE(0, 32);
    centHdr.writeUInt16LE(0, 34);
    centHdr.writeUInt16LE(0, 36);
    centHdr.writeUInt32LE(0, 38);
    centHdr.writeUInt32LE(offset, 42);

    centralParts.push(centHdr, nameBuf);
    offset += localHdr.length + nameBuf.length + bodyBuf.length;
  }

  const centralBuf = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, centralBuf, eocd]);
}

// ============================================================================
// 2. מחולל מסמכי Microsoft Word (.docx) תקני עם עברית מלאה מימין לשמאל (RTL)
// ============================================================================
function escXml(s) {
  return String(s ?? '')
    // תווי בקרה אסורים ב-XML והיו משחיתים את קובץ הוורד
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\uFFFE\uFFFF]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function buildDocxRuns(line, baseSizeHalfPt = 24, defaultColor = '1E293B') {
  const parts = String(line || '').split(/(\*\*[^*]+\*\*)/g).filter(Boolean);
  if (!parts.length) return '';
  return parts.map(part => {
    const isBold = part.startsWith('**') && part.endsWith('**') && part.length > 4;
    const text = isBold ? part.slice(2, -2) : part;
    return `<w:r>
      <w:rPr>
        <w:rFonts w:ascii="Arial" w:hAnsi="Arial" w:cs="Arial"/>
        ${isBold ? '<w:b/><w:bCs/>' : ''}
        <w:color w:val="${defaultColor}"/>
        <w:sz w:val="${baseSizeHalfPt}"/>
        <w:szCs w:val="${baseSizeHalfPt}"/>
        <w:rtl/>
      </w:rPr>
      <w:t xml:space="preserve">${escXml(text)}</w:t>
    </w:r>`;
  }).join('');
}

function createRtlDocxBuffer({ title, content }) {
  const lines = String(content || '').replace(/\r\n/g, '\n').split('\n');
  const paragraphs = [];

  if (title) {
    paragraphs.push(`<w:p>
      <w:pPr>
        <w:bidi/>
        <w:jc w:val="right"/>
        <w:spacing w:before="120" w:after="240"/>
        <w:pBdr><w:bottom w:val="single" w:sz="12" w:space="6" w:color="2563EB"/></w:pBdr>
      </w:pPr>
      <w:r>
        <w:rPr>
          <w:rFonts w:ascii="Arial" w:hAnsi="Arial" w:cs="Arial"/>
          <w:b/><w:bCs/>
          <w:color w:val="1E3A8A"/>
          <w:sz w:val="36"/><w:szCs w:val="36"/>
          <w:rtl/>
        </w:rPr>
        <w:t>${escXml(title)}</w:t>
      </w:r>
    </w:p>`);
  }

  let inCode = false;
  let tableRows = [];
  const flushTable = () => {
    if (!tableRows.length) return;
    const xmlRows = tableRows.map((cells, rIdx) => {
      const isHeader = rIdx === 0;
      const xmlCells = cells.map(cell => `<w:tc>
        <w:tcPr>
          <w:tcBorders>
            <w:top w:val="single" w:sz="4" w:space="0" w:color="CBD5E1"/>
            <w:bottom w:val="single" w:sz="4" w:space="0" w:color="CBD5E1"/>
            <w:left w:val="single" w:sz="4" w:space="0" w:color="CBD5E1"/>
            <w:right w:val="single" w:sz="4" w:space="0" w:color="CBD5E1"/>
          </w:tcBorders>
          ${isHeader ? '<w:shd w:val="clear" w:color="auto" w:fill="EFF6FF"/>' : ''}
          <w:tcMar><w:top w:w="80" w:type="dxa"/><w:bottom w:w="80" w:type="dxa"/><w:left w:w="120" w:type="dxa"/><w:right w:w="120" w:type="dxa"/></w:tcMar>
        </w:tcPr>
        <w:p>
          <w:pPr><w:bidi/><w:jc w:val="right"/><w:spacing w:before="40" w:after="40"/></w:pPr>
          ${buildDocxRuns(isHeader ? `**${cell.replace(/\*\*/g, '')}**` : cell, 21, isHeader ? '1E3A8A' : '1E293B')}
        </w:p>
      </w:tc>`).join('');
      return `<w:tr>${xmlCells}</w:tr>`;
    }).join('');
    paragraphs.push(`<w:tbl>
      <w:tblPr><w:bidiVisual/><w:tblW w:w="5000" w:type="pct"/></w:tblPr>
      ${xmlRows}
    </w:tbl>`);
    tableRows = [];
  };

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (trimmed.startsWith('```')) {
      flushTable();
      inCode = !inCode;
      continue;
    }
    if (inCode) {
      paragraphs.push(`<w:p>
        <w:pPr>
          <w:jc w:val="left"/>
          <w:shd w:val="clear" w:color="auto" w:fill="F1F5F9"/>
          <w:spacing w:before="20" w:after="20"/>
        </w:pPr>
        <w:r>
          <w:rPr>
            <w:rFonts w:ascii="Consolas" w:hAnsi="Consolas" w:cs="Consolas"/>
            <w:sz w:val="20"/><w:szCs w:val="20"/>
          </w:rPr>
          <w:t xml:space="preserve">${escXml(rawLine)}</w:t>
        </w:r>
      </w:p>`);
      continue;
    }

    if (/^\|.+\|$/.test(trimmed)) {
      const cells = trimmed.slice(1, -1).split('|').map(c => c.trim());
      if (!cells.every(c => /^[-:\s]+$/.test(c))) tableRows.push(cells);
      continue;
    }
    flushTable();

    if (!trimmed) {
      paragraphs.push('<w:p><w:pPr><w:bidi/><w:spacing w:before="60" w:after="60"/></w:pPr></w:p>');
      continue;
    }

    const h1 = /^#\s+(.+)/.exec(trimmed);
    const h2 = /^##\s+(.+)/.exec(trimmed);
    const h3 = /^###\s+(.+)/.exec(trimmed);
    const bullet = /^[-*•]\s+(.+)/.exec(trimmed);
    const numbered = /^(\d+)[.)]\s+(.+)/.exec(trimmed);

    if (h1 || h2 || h3) {
      const text = (h1 || h2 || h3)[1];
      const sz = h1 ? 32 : (h2 ? 28 : 25);
      const col = h1 ? '1E3A8A' : (h2 ? '1D4ED8' : '0F172A');
      paragraphs.push(`<w:p>
        <w:pPr><w:bidi/><w:jc w:val="right"/><w:spacing w:before="200" w:after="100"/></w:pPr>
        <w:r>
          <w:rPr>
            <w:rFonts w:ascii="Arial" w:hAnsi="Arial" w:cs="Arial"/>
            <w:b/><w:bCs/>
            <w:color w:val="${col}"/>
            <w:sz w:val="${sz}"/><w:szCs w:val="${sz}"/>
            <w:rtl/>
          </w:rPr>
          <w:t>${escXml(text.replace(/\*\*/g, ''))}</w:t>
        </w:r>
      </w:p>`);
    } else if (bullet || numbered) {
      const prefix = numbered ? `${numbered[1]}. ` : '• ';
      const bodyTxt = numbered ? numbered[2] : bullet[1];
      paragraphs.push(`<w:p>
        <w:pPr>
          <w:bidi/><w:jc w:val="right"/>
          <w:ind w:right="360"/>
          <w:spacing w:before="40" w:after="60"/>
        </w:pPr>
        ${buildDocxRuns(prefix + bodyTxt, 23)}
      </w:p>`);
    } else {
      paragraphs.push(`<w:p>
        <w:pPr><w:bidi/><w:jc w:val="right"/><w:spacing w:before="60" w:after="100"/></w:pPr>
        ${buildDocxRuns(rawLine, 23)}
      </w:p>`);
    }
  }
  flushTable();

  const documentXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>
    ${paragraphs.join('\n')}
    <w:sectPr>
      <w:bidi/>
      <w:pgSz w:w="11906" w:h="16838"/>
      <w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440"/>
    </w:sectPr>
  </w:body>
</w:document>`;

  const contentTypesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
</Types>`;

  const relsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`;

  return createZipBuffer([
    { name: '[Content_Types].xml', data: contentTypesXml },
    { name: '_rels/.rels', data: relsXml },
    { name: 'word/document.xml', data: documentXml }
  ]);
}

// ============================================================================
// 3. עיצוב מייל HTML משודרג, עשיר ומודרני מימין לשמאל (RTL מלא ל-Gmail/Outlook/מובייל)
// ============================================================================
function fileIconForName(filename) {
  const ext = String(filename || '').split('.').pop().toLowerCase();
  if (/^(mp3|wav|m4a|ogg|aac|flac)$/.test(ext)) return '🎵';
  if (/^(mp4|mkv|webm|mov)$/.test(ext)) return '🎬';
  if (/^(jpg|jpeg|png|webp|gif|svg)$/.test(ext)) return '🖼️';
  if (/^(zip|rar|7z|tar|gz)$/.test(ext)) return '📦';
  if (/^(docx|doc|pdf|rtf)$/.test(ext)) return '📄';
  if (/^(html|htm)$/.test(ext)) return '🌐';
  if (/^(js|ts|py|java|go|rs|cpp|c|css|json|sql|sh)$/.test(ext)) return '💻';
  return '📎';
}

function formatInlineHtml(text) {
  const raw = String(text || '');
  // הגנה על בלוקי קוד פנימיים וקישורי Markdown לפני עיצוב טקסט
  const placeholders = [];
  const hold = html => {
    const idx = placeholders.length;
    placeholders.push(html);
    return `\uE000PH${idx}\uE001`;
  };

  let s = raw
    .replace(/`([^`]+)`/g, (_, code) => hold(
      `<code dir="ltr" style="background:#f1f5f9;border:1px solid #e2e8f0;padding:2px 6px;border-radius:5px;font-family:Consolas,'Courier New',monospace;font-size:13px;direction:ltr;unicode-bidi:isolate;display:inline-block;color:#0369a1;">${escXml(code)}</code>`
    ))
    .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, (_, label, url) => hold(
      `<a href="${escXml(url)}" style="color:#1d4ed8;text-decoration:underline;font-weight:600;">${escXml(label)}</a>`
    ));

  s = escXml(s)
    .replace(/\*\*([^*]+)\*\*/g, '<strong style="color:#0f172a;font-weight:700;">$1</strong>')
    .replace(/__([^_]+)__/g, '<u style="text-decoration-color:#3b82f6;">$1</u>')
    .replace(/~~([^~]+)~~/g, '<del style="color:#64748b;">$1</del>')
    .replace(/(^|[\s(])\*([^*\n]+)\*(?=[\s).,!?:;]|$)/g, '$1<em style="color:#334155;">$2</em>')
    .replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1" dir="ltr" style="color:#2563eb;text-decoration:underline;direction:ltr;unicode-bidi:isolate;display:inline-block;word-break:break-all;">$1</a>');

  return s.replace(/\uE000PH(\d+)\uE001/g, (_, i) => placeholders[Number(i)] || '');
}

function formatRtlPlainText(bodyText) {
  const RLM = '\u200F';
  return String(bodyText || '')
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map(line => (/[א-ת]/.test(line) ? RLM + line : line))
    .join('\n');
}

function buildRichRtlEmailHtml({ subject, bodyText, badgeText, attachedFilesList, footerNote }) {
  const lines = String(bodyText || '').replace(/\r\n/g, '\n').split('\n');
  const htmlBlocks = [];
  let inCode = false;
  let codeLang = '';
  let codeLines = [];
  let ulItems = [];
  let olItems = [];
  let quoteLines = [];
  let tableRows = [];

  const flushLists = () => {
    if (ulItems.length) {
      htmlBlocks.push(
        `<ul dir="rtl" style="margin:10px 0 16px 0;padding:0 24px 0 0;color:#1e293b;font-size:15px;line-height:1.8;direction:rtl;text-align:right;unicode-bidi:embed;">${ulItems.join('')}</ul>`
      );
      ulItems = [];
    }
    if (olItems.length) {
      htmlBlocks.push(
        `<ol dir="rtl" style="margin:10px 0 16px 0;padding:0 24px 0 0;color:#1e293b;font-size:15px;line-height:1.8;direction:rtl;text-align:right;unicode-bidi:embed;">${olItems.join('')}</ol>`
      );
      olItems = [];
    }
  };

  const flushQuote = () => {
    if (!quoteLines.length) return;
    htmlBlocks.push(
      `<table role="presentation" dir="rtl" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:14px 0;border-collapse:collapse;">
        <tr>
          <td dir="rtl" align="right" style="background:#f8fafc;border-right:4px solid #2563eb;border-radius:8px 0 0 8px;padding:12px 16px;color:#334155;font-size:14.5px;line-height:1.75;direction:rtl;text-align:right;unicode-bidi:embed;">
            ${quoteLines.map(q => formatInlineHtml(q)).join('<br/>')}
          </td>
        </tr>
      </table>`
    );
    quoteLines = [];
  };

  const flushTable = () => {
    if (!tableRows.length) return;
    const rowsHtml = tableRows.map((cells, rIdx) => {
      const isHead = rIdx === 0;
      const bg = isHead ? '#eff6ff' : (rIdx % 2 === 0 ? '#f8fafc' : '#ffffff');
      const tag = isHead ? 'th' : 'td';
      const cellStyle = isHead
        ? 'padding:10px 12px;border:1px solid #cbd5e1;background:#eff6ff;color:#1e3a8a;font-weight:700;font-size:14px;text-align:right;direction:rtl;'
        : `padding:9px 12px;border:1px solid #e2e8f0;background:${bg};color:#1e293b;font-size:14px;text-align:right;direction:rtl;`;
      return `<tr>${cells.map(c => `<${tag} dir="rtl" align="right" style="${cellStyle}">${formatInlineHtml(c)}</${tag}>`).join('')}</tr>`;
    }).join('');
    htmlBlocks.push(
      `<table dir="rtl" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;margin:16px 0;border-collapse:collapse;border-radius:10px;overflow:hidden;border:1px solid #cbd5e1;direction:rtl;">
        ${rowsHtml}
      </table>`
    );
    tableRows = [];
  };

  const flushAll = () => { flushLists(); flushQuote(); flushTable(); };

  for (const raw of lines) {
    const t = raw.trim();
    if (t.startsWith('```')) {
      flushAll();
      if (!inCode) {
        inCode = true;
        codeLang = t.slice(3).trim();
        codeLines = [];
      } else {
        inCode = false;
        htmlBlocks.push(`
          <table role="presentation" dir="ltr" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:14px 0;border-radius:10px;overflow:hidden;border:1px solid #334155;background:#0f172a;direction:ltr;text-align:left;">
            ${codeLang ? `<tr><td dir="ltr" align="left" style="background:#1e293b;color:#94a3b8;padding:6px 14px;font-size:12px;font-family:Consolas,'Courier New',monospace;border-bottom:1px solid #334155;">${escXml(codeLang)}</td></tr>` : ''}
            <tr><td dir="ltr" align="left" style="padding:14px;"><pre dir="ltr" style="margin:0;color:#f8fafc;font-size:13px;line-height:1.55;font-family:Consolas,'Courier New',monospace;white-space:pre-wrap;word-break:break-word;direction:ltr;text-align:left;">${escXml(codeLines.join('\n'))}</pre></td></tr>
          </table>`);
        codeLines = [];
      }
      continue;
    }
    if (inCode) {
      codeLines.push(raw);
      continue;
    }

    if (/^\|.+\|$/.test(t)) {
      flushLists();
      flushQuote();
      const cells = t.slice(1, -1).split('|').map(c => c.trim());
      if (!cells.every(c => /^[-:\s]+$/.test(c))) tableRows.push(cells);
      continue;
    }
    flushTable();

    if (/^>\s?(.*)/.test(t)) {
      flushLists();
      quoteLines.push(t.replace(/^>\s?/, ''));
      continue;
    }
    flushQuote();

    if (!t) {
      flushLists();
      continue;
    }

    if (/^===+\s*(.+?)\s*===+$/.test(t) || /^#\s+(.+)/.test(t)) {
      flushLists();
      const heading = t.replace(/^===+\s*|\s*===+$/g, '').replace(/^#\s+/, '');
      htmlBlocks.push(
        `<h2 dir="rtl" align="right" style="margin:24px 0 12px 0;font-size:19px;font-weight:700;color:#1e3a8a;border-right:4px solid #2563eb;padding-right:12px;line-height:1.45;direction:rtl;text-align:right;unicode-bidi:embed;">${formatInlineHtml(heading)}</h2>`
      );
    } else if (/^##\s+(.+)/.test(t)) {
      flushLists();
      htmlBlocks.push(
        `<h3 dir="rtl" align="right" style="margin:20px 0 10px 0;font-size:17px;font-weight:700;color:#1d4ed8;border-bottom:1px solid #e2e8f0;padding-bottom:6px;direction:rtl;text-align:right;unicode-bidi:embed;">${formatInlineHtml(t.slice(3))}</h3>`
      );
    } else if (/^###\s+(.+)/.test(t)) {
      flushLists();
      htmlBlocks.push(
        `<h4 dir="rtl" align="right" style="margin:16px 0 8px 0;font-size:15.5px;font-weight:700;color:#0f172a;direction:rtl;text-align:right;unicode-bidi:embed;">${formatInlineHtml(t.slice(4))}</h4>`
      );
    } else if (/^[-*•]\s+(.+)/.test(t)) {
      if (olItems.length) flushLists();
      const itemTxt = t.replace(/^[-*•]\s+/, '');
      ulItems.push(`<li dir="rtl" style="margin-bottom:7px;direction:rtl;text-align:right;unicode-bidi:embed;">${formatInlineHtml(itemTxt)}</li>`);
    } else if (/^\d+[.)]\s+(.+)/.test(t)) {
      if (ulItems.length) flushLists();
      const itemTxt = t.replace(/^\d+[.)]\s+/, '');
      olItems.push(`<li dir="rtl" style="margin-bottom:7px;direction:rtl;text-align:right;unicode-bidi:embed;">${formatInlineHtml(itemTxt)}</li>`);
    } else if (/^---+$/.test(t)) {
      flushLists();
      htmlBlocks.push('<hr style="border:none;border-top:1px solid #e2e8f0;margin:20px 0;"/>');
    } else {
      flushLists();
      htmlBlocks.push(
        `<p dir="rtl" align="right" style="margin:0 0 12px 0;color:#1e293b;font-size:15px;line-height:1.85;direction:rtl;text-align:right;unicode-bidi:embed;">${formatInlineHtml(raw)}</p>`
      );
    }
  }
  flushAll();
  if (inCode && codeLines.length) {
    htmlBlocks.push(`<pre dir="ltr" style="direction:ltr;text-align:left;background:#0f172a;color:#f8fafc;padding:14px;border-radius:10px;white-space:pre-wrap;word-break:break-word;">${escXml(codeLines.join('\n'))}</pre>`);
  }

  const filesList = (attachedFilesList || []).filter(Boolean);
  const filesBadgeHtml = filesList.length
    ? `<table role="presentation" dir="rtl" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin-top:22px;background:#eff6ff;border:1px solid #bfdbfe;border-radius:12px;border-collapse:separate;">
        <tr>
          <td dir="rtl" align="right" style="padding:14px 18px;direction:rtl;text-align:right;">
            <div dir="rtl" style="font-weight:700;color:#1e40af;margin-bottom:10px;font-size:14.5px;">📎 קבצים מצורפים להודעה זו (${filesList.length}):</div>
            ${filesList.map(fn => `<div dir="rtl" style="margin-bottom:6px;padding:6px 10px;background:#ffffff;border:1px solid #dbeafe;border-radius:8px;font-size:13.5px;color:#0f172a;">${fileIconForName(fn)} <span dir="ltr" style="direction:ltr;unicode-bidi:isolate;display:inline-block;font-family:Consolas,'Courier New',monospace;color:#1e3a8a;">${escXml(fn)}</span></div>`).join('')}
          </td>
        </tr>
      </table>`
    : '';

  return `<!DOCTYPE html>
<html lang="he" dir="rtl">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width,initial-scale=1.0">
  <meta http-equiv="Content-Type" content="text/html; charset=UTF-8">
</head>
<body dir="rtl" style="margin:0;padding:0;background-color:#f1f5f9;font-family:'Segoe UI',Tahoma,Arial,Helvetica,sans-serif;direction:rtl;text-align:right;-webkit-font-smoothing:antialiased;">
  <table role="presentation" dir="rtl" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;background-color:#f1f5f9;padding:24px 12px;direction:rtl;">
    <tr>
      <td align="center" dir="rtl">
        <table role="presentation" dir="rtl" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:720px;width:100%;background:#ffffff;border-radius:16px;overflow:hidden;border:1px solid #e2e8f0;box-shadow:0 6px 24px rgba(15,23,42,0.08);direction:rtl;">
          <tr>
            <td dir="rtl" align="right" style="background-color:#1e3a8a;background:linear-gradient(135deg,#1e3a8a 0%,#2563eb 60%,#0ea5e9 100%);padding:24px 28px;color:#ffffff;direction:rtl;text-align:right;">
              <div dir="rtl" style="display:inline-block;background:rgba(255,255,255,0.16);border:1px solid rgba(255,255,255,0.28);border-radius:999px;padding:3px 12px;font-size:12px;font-weight:600;color:#ffffff;margin-bottom:10px;">✨ ${escXml(badgeText || 'קו AI הסוכנותי • תהילה')}</div>
              <h1 dir="rtl" align="right" style="margin:0;font-size:22px;font-weight:700;line-height:1.4;color:#ffffff;direction:rtl;text-align:right;unicode-bidi:embed;">${escXml(subject || 'סיכום ומסמכים מקו AI')}</h1>
            </td>
          </tr>
          <tr>
            <td dir="rtl" align="right" style="padding:26px 28px;direction:rtl;text-align:right;color:#1e293b;">
              ${htmlBlocks.join('\n')}
              ${filesBadgeHtml}
            </td>
          </tr>
          <tr>
            <td dir="rtl" align="center" style="background:#f8fafc;border-top:1px solid #e2e8f0;padding:14px 24px;font-size:12.5px;color:#64748b;text-align:center;direction:rtl;">
              ${escXml(footerNote || 'נשלח אוטומטית על ידי תהילה — מערכת קו AI הסוכנותית • ימות המשיח')}
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}

// ============================================================================
// 4. הקראה ואיות ברור של כתובת מייל לאישור קולי בטלפון
// ============================================================================
function normalizeSpokenEmailInput(raw) {
  if (!raw) return '';
  let s = String(raw).trim().toLowerCase();
  const whole = /(?:^|[\s<(:"'])([a-z0-9._%+-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,})(?=$|[\s>),;"'!?]|\.(?:\s|$))/.exec(s);
  if (whole) return whole[1];
  s = s
    .replace(/\s*שטרודל\s*|\s*כרוכית\s*|\s+at\s+/gi, '@')
    .replace(/\s*נקודה\s*|\s+dot\s+/gi, '.')
    .replace(/\s*מקף\s*תחתון\s*|\s*קו\s*תחתון\s*/gi, '_')
    .replace(/\s*מקף\s*/gi, '-')
    .replace(/ג['׳]?ימייל/g, 'gmail')
    .replace(/(^|[^א-ת])קום(?=[^א-ת]|$)/g, '$1com')
    .replace(/סי\s*או\s*אי\s*אל/g, 'co.il')
    .replace(/\s+/g, '');
  const match = /[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/i.exec(s);
  return match ? match[0].toLowerCase() : '';
}

function spellEmailForHebrewSpeech(email) {
  const clean = String(email || '').trim().toLowerCase();
  const [userPart, domainPart] = clean.split('@');
  if (!userPart || !domainPart) return clean;

  const charSpoken = ch => {
    if (/[a-z]/.test(ch)) return ch.toUpperCase();
    if (/[0-9]/.test(ch)) return ch;
    if (ch === '.') return 'נקודה';
    if (ch === '_') return 'קו תחתון';
    if (ch === '-') return 'מקף';
    if (ch === '+') return 'פלוס';
    return ch;
  };
  const tokens = userPart.match(/[a-z]+|[0-9]+|[^a-z0-9]/g) || [userPart];
  const spokenUser = tokens.map(tok => {
    if (/^[a-z]+$/.test(tok)) return tok.split('').map(c => c.toUpperCase()).join(' ');
    if (/^[0-9]+$/.test(tok)) return tok.split('').join(' ');
    return charSpoken(tok);
  }).join(', ');

  let spokenDomain = domainPart
    .replace(/^gmail\.com$/, "ג'ימייל נקודה קום")
    .replace(/^outlook\.com$/, 'אאוטלוק נקודה קום')
    .replace(/^walla\.co\.il$/, 'וואלה נקודה co נקודה il')
    .replace(/\./g, ' נקודה ');

  return `${spokenUser}, שטרודל, ${spokenDomain}`;
}

function guessMimeByExt(filename) {
  const ext = String(filename || '').split('.').pop().toLowerCase();
  const map = {
    docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    pdf: 'application/pdf',
    zip: 'application/zip',
    html: 'text/html',
    htm: 'text/html',
    md: 'text/markdown',
    txt: 'text/plain',
    json: 'application/json',
    csv: 'text/csv',
    js: 'text/javascript',
    mjs: 'text/javascript',
    cjs: 'text/javascript',
    jsx: 'text/plain',
    ts: 'text/plain',
    tsx: 'text/plain',
    py: 'text/x-python',
    sql: 'text/plain',
    css: 'text/css',
    xml: 'application/xml',
    svg: 'image/svg+xml',
    png: 'image/png',
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    webp: 'image/webp',
    gif: 'image/gif',
    mp3: 'audio/mpeg',
    wav: 'audio/wav',
    m4a: 'audio/mp4',
    ogg: 'audio/ogg',
    mp4: 'video/mp4',
    webm: 'video/webm',
    yaml: 'text/yaml',
    yml: 'text/yaml',
    ini: 'text/plain',
    sh: 'text/plain',
    bat: 'text/plain',
    java: 'text/plain',
    go: 'text/plain',
    rs: 'text/plain',
    c: 'text/plain',
    cpp: 'text/plain',
    php: 'text/plain'
  };
  return map[ext] || 'application/octet-stream';
}

// מכין עמוד אינטרנט שהורד לצפייה נוחה בקובץ HTML עצמאי (מוסיף תגית base לקישורים ותמונות יחסיים)
function buildStandaloneHtmlPage(rawHtml, sourceUrl, titleHint = '') {
  let html = String(rawHtml || '');
  const safeBase = escXml(sourceUrl || '');
  if (!html.trim()) return '';
  if (!/<html[\s>]/i.test(html)) {
    return `<!DOCTYPE html><html lang="he" dir="rtl"><head><meta charset="UTF-8">${safeBase ? `<base href="${safeBase}">` : ''}<title>${escXml(titleHint || sourceUrl || 'עמוד שמור')}</title></head><body><pre style="white-space:pre-wrap;font-family:sans-serif;">${escXml(html)}</pre></body></html>`;
  }
  if (safeBase && !/<base\s/i.test(html)) {
    if (/<head[^>]*>/i.test(html)) {
      html = html.replace(/<head[^>]*>/i, m => `${m}\n<base href="${safeBase}">`);
    } else {
      html = html.replace(/<html[^>]*>/i, m => `${m}\n<head><meta charset="UTF-8"><base href="${safeBase}"></head>`);
    }
  }
  return html;
}

// עוטף קובץ ZIP (שמכיל קובצי .js שג'ימייל חוסם כצרופה ישירה) בדף HTML אינטראקטיבי להורדה בלחיצה אחת בדפדפן!
function buildSelfExtractingZipHtml({ zipFilename, zipBuffer, title, fileNamesList }) {
  const b64 = zipBuffer.toString('base64');
  const safeZipName = escXml(zipFilename || 'project_bundle.zip');
  const listHtml = (fileNamesList || []).map(fn => `<li style="margin-bottom:5px;font-family:Consolas,monospace;direction:ltr;text-align:left;">${escXml(fn)}</li>`).join('');
  return `<!DOCTYPE html>
<html lang="he" dir="rtl">
<head><meta charset="UTF-8"><title>${escXml(title || safeZipName)}</title></head>
<body dir="rtl" style="margin:0;padding:40px 16px;background:#f1f5f9;font-family:'Segoe UI',Arial,sans-serif;text-align:center;">
  <div style="max-width:600px;margin:0 auto;background:#fff;border-radius:16px;padding:32px;box-shadow:0 8px 28px rgba(15,23,42,0.1);border:1px solid #e2e8f0;">
    <h1 style="margin:0 0 12px 0;color:#1e3a8a;font-size:22px;">📦 ${escXml(title || 'חבילת קבצים מוכנה להורדה')}</h1>
    <p style="color:#475569;font-size:15px;line-height:1.7;margin-bottom:24px;">
      כיוון שג'ימייל חוסם צירוף ישיר של קובצי סקריפט (<code>.js</code>) בתוך ZIP, המערכת ארזה עבורך את קובץ ה-ZIP המקורי והמלא בתוך דף הורדה מאובטח זה. לחץ על הכפתור למטה לשמירת קובץ ה-ZIP המלא במחשב:
    </p>
    <a id="dlBtn" download="${safeZipName}" href="data:application/zip;base64,${b64}"
       style="display:inline-block;background:linear-gradient(135deg,#2563eb,#1d4ed8);color:#fff;text-decoration:none;font-weight:bold;font-size:17px;padding:15px 32px;border-radius:12px;box-shadow:0 4px 14px rgba(37,99,235,0.35);">
      ⬇️ הורד כעת: ${safeZipName}
    </a>
    ${listHtml ? `<div style="margin-top:26px;text-align:right;background:#f8fafc;padding:14px 18px;border-radius:10px;border:1px solid #e2e8f0;">
      <div style="font-weight:bold;color:#334155;margin-bottom:8px;font-size:14px;">קבצים כלולים בארכיון:</div>
      <ul style="margin:0;padding-left:20px;color:#0f172a;font-size:13px;">${listHtml}</ul>
    </div>` : ''}
  </div>
</body>
</html>`;
}

module.exports = {
  buildSelfExtractingZipHtml,
  buildStandaloneHtmlPage,
  createZipBuffer,
  createRtlDocxBuffer,
  buildRichRtlEmailHtml,
  formatRtlPlainText,
  normalizeSpokenEmailInput,
  spellEmailForHebrewSpeech,
  guessMimeByExt
};
