/**
 * 纯浏览器端外部评论/评价表格解析器
 * 支持多格式：.xlsx（基于原生 ZIP 中央目录 + DecompressionStream deflate-raw）、.csv、.tsv、.txt（自动识别 UTF-8 / GB18030）
 */

export interface ReviewColumnMap {
  textCol: number;
  titleCol: number;
  ratingCol: number;
  likesCol: number;
  authorCol: number;
}

export interface ParsedSheetTable {
  sheetName: string;
  headers: string[];
  rawRows: string[][];
}

export interface ParsedReviewSheet {
  id: string;
  fileName: string;
  fileSize: number;
  sheetNames: string[];
  selectedSheetIndex: number;
  sheets: ParsedSheetTable[];
  headers: string[];
  rawRows: string[][];
  columnMap: ReviewColumnMap;
  formattedLines: string[];
  rawDataRowCount: number;
}

const SUPPORTED_EXTS = new Set(['xlsx', 'csv', 'tsv', 'txt']);

function getExt(fileName: string): string {
  const parts = fileName.toLowerCase().split('.');
  return parts.length > 1 ? parts[parts.length - 1] : '';
}

function readU16LE(bytes: Uint8Array, offset: number): number {
  return bytes[offset] | (bytes[offset + 1] << 8);
}

function readU32LE(bytes: Uint8Array, offset: number): number {
  return (
    (bytes[offset] |
      (bytes[offset + 1] << 8) |
      (bytes[offset + 2] << 16) |
      (bytes[offset + 3] << 24)) >>>
    0
  );
}

async function inflateRawBytes(compressed: Uint8Array): Promise<Uint8Array> {
  if (typeof DecompressionStream === 'undefined') {
    throw new Error('当前运行环境不支持 DecompressionStream，请升级浏览器或改传 .csv/.tsv 文件');
  }
  const safeCopy = new Uint8Array(compressed.byteLength);
  safeCopy.set(compressed);
  const stream = new Blob([safeCopy]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  const buffer = await new Response(stream).arrayBuffer();
  return new Uint8Array(buffer);
}

/**
 * 解析 ZIP 中央目录并解压目标文件（兼容 data descriptor 模式，避免本地头 size=0 坑）
 */
async function unzipEntries(zipBytes: Uint8Array): Promise<Map<string, Uint8Array>> {
  const minEocdSize = 22;
  if (zipBytes.length < minEocdSize) {
    throw new Error('无效的 .xlsx 文件（压缩包体积过小）');
  }

  let eocdOffset = -1;
  const searchStart = Math.max(0, zipBytes.length - 65535 - minEocdSize);
  for (let i = zipBytes.length - minEocdSize; i >= searchStart; i -= 1) {
    if (
      zipBytes[i] === 0x50 &&
      zipBytes[i + 1] === 0x4b &&
      zipBytes[i + 2] === 0x05 &&
      zipBytes[i + 3] === 0x06
    ) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset < 0) {
    throw new Error('未能识别 .xlsx 文件的 ZIP 结构，请确认文件未损坏且未加密');
  }

  const totalEntries = readU16LE(zipBytes, eocdOffset + 10);
  const centralDirOffset = readU32LE(zipBytes, eocdOffset + 16);

  const utf8Decoder = new TextDecoder('utf-8', { fatal: false });
  const entries = new Map<string, Uint8Array>();

  let ptr = centralDirOffset;
  for (let idx = 0; idx < totalEntries && ptr + 46 <= zipBytes.length; idx += 1) {
    const sig = readU32LE(zipBytes, ptr);
    if (sig !== 0x02014b50) break;

    const method = readU16LE(zipBytes, ptr + 10);
    const compressedSize = readU32LE(zipBytes, ptr + 20);
    const nameLen = readU16LE(zipBytes, ptr + 28);
    const extraLen = readU16LE(zipBytes, ptr + 30);
    const commentLen = readU16LE(zipBytes, ptr + 32);
    const localHeaderOffset = readU32LE(zipBytes, ptr + 42);

    const entryName = utf8Decoder.decode(zipBytes.subarray(ptr + 46, ptr + 46 + nameLen));
    ptr += 46 + nameLen + extraLen + commentLen;

    if (entryName.endsWith('/')) continue;
    if (localHeaderOffset + 30 > zipBytes.length) continue;

    const lfSig = readU32LE(zipBytes, localHeaderOffset);
    if (lfSig !== 0x04034b50) continue;

    const lfNameLen = readU16LE(zipBytes, localHeaderOffset + 26);
    const lfExtraLen = readU16LE(zipBytes, localHeaderOffset + 28);
    const dataStart = localHeaderOffset + 30 + lfNameLen + lfExtraLen;
    const dataEnd = Math.min(zipBytes.length, dataStart + compressedSize);
    const payload = zipBytes.subarray(dataStart, dataEnd);

    if (method === 0) {
      entries.set(entryName, payload);
    } else if (method === 8) {
      entries.set(entryName, await inflateRawBytes(payload));
    }
  }

  return entries;
}

function decodeXmlEntities(text: string): string {
  return text
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex: string) => {
      const code = Number.parseInt(hex, 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : '';
    })
    .replace(/&#(\d+);/g, (_, dec: string) => {
      const code = Number.parseInt(dec, 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : '';
    })
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

function getXmlAttr(attrText: string, attrName: string): string {
  const re = new RegExp(`(?:^|\\s)${attrName}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`);
  const match = attrText.match(re);
  return decodeXmlEntities((match?.[1] ?? match?.[2] ?? '').trim());
}

function colLettersToIndex(cellRef: string): number {
  const match = cellRef.match(/^([A-Za-z]+)\d+/);
  if (!match) return -1;
  const letters = match[1].toUpperCase();
  let col = 0;
  for (let i = 0; i < letters.length; i += 1) {
    col = col * 26 + (letters.charCodeAt(i) - 64);
  }
  return col - 1;
}

function extractTextFromXmlRuns(innerXml: string): string {
  // 去掉注音/拼音旁注标签避免汉字重复
  const cleaned = innerXml.replace(/<(?:[A-Za-z0-9_]+:)?rPh\b[\s\S]*?<\/(?:[A-Za-z0-9_]+:)?rPh>/g, '');
  const parts: string[] = [];
  const tRe = /<(?:[A-Za-z0-9_]+:)?t\b[^>]*>([\s\S]*?)<\/(?:[A-Za-z0-9_]+:)?t>/g;
  let m: RegExpExecArray | null;
  while ((m = tRe.exec(cleaned)) !== null) {
    parts.push(decodeXmlEntities(m[1]));
  }
  if (parts.length > 0) {
    return parts.join('');
  }
  return '';
}

function parseSharedStringsXml(xml: string): string[] {
  const result: string[] = [];
  const siRe = /<(?:[A-Za-z0-9_]+:)?si\b[^>]*>([\s\S]*?)<\/(?:[A-Za-z0-9_]+:)?si>/g;
  let m: RegExpExecArray | null;
  while ((m = siRe.exec(xml)) !== null) {
    result.push(extractTextFromXmlRuns(m[1]));
  }
  return result;
}

function parseWorksheetXml(xml: string, sharedStrings: string[]): string[][] {
  const grid: string[][] = [];
  const rowRe = /<(?:[A-Za-z0-9_]+:)?row\b([^>]*)>([\s\S]*?)<\/(?:[A-Za-z0-9_]+:)?row>/g;
  let rowMatch: RegExpExecArray | null;

  while ((rowMatch = rowRe.exec(xml)) !== null) {
    const rowBody = rowMatch[2];
    const rowValues: string[] = [];
    let fallbackCol = 0;

    const cellRe = /<(?:[A-Za-z0-9_]+:)?c\b([^>]*)(?:\/>|>([\s\S]*?)<\/(?:[A-Za-z0-9_]+:)?c>)/g;
    let cellMatch: RegExpExecArray | null;

    while ((cellMatch = cellRe.exec(rowBody)) !== null) {
      const attrs = cellMatch[1] || '';
      const cellBody = cellMatch[2] || '';
      const refAttr = getXmlAttr(attrs, 'r');
      const cellType = getXmlAttr(attrs, 't');

      let colIdx = colLettersToIndex(refAttr);
      if (colIdx < 0) colIdx = fallbackCol;
      fallbackCol = colIdx + 1;

      while (rowValues.length <= colIdx) rowValues.push('');

      let val = '';
      if (cellType === 'inlineStr') {
        const isMatch = cellBody.match(
          /<(?:[A-Za-z0-9_]+:)?is\b[^>]*>([\s\S]*?)<\/(?:[A-Za-z0-9_]+:)?is>/,
        );
        val = isMatch ? extractTextFromXmlRuns(isMatch[1]) : extractTextFromXmlRuns(cellBody);
      } else {
        const vMatch = cellBody.match(
          /<(?:[A-Za-z0-9_]+:)?v\b[^>]*>([\s\S]*?)<\/(?:[A-Za-z0-9_]+:)?v>/,
        );
        const rawV = vMatch ? decodeXmlEntities(vMatch[1]) : '';
        if (cellType === 's') {
          const sIdx = Number.parseInt(rawV, 10);
          val = Number.isFinite(sIdx) ? (sharedStrings[sIdx] ?? '') : '';
        } else if (cellType === 'b') {
          val = rawV === '1' ? 'TRUE' : 'FALSE';
        } else {
          val = rawV;
        }
      }

      rowValues[colIdx] = val.trim();
    }

    if (rowValues.some((cell) => cell !== '')) {
      grid.push(rowValues);
    }
  }

  return grid;
}

function resolveZipPath(baseDir: string, target: string): string {
  const normalizedTarget = target.replace(/^\/+/, '');
  if (target.startsWith('/') || normalizedTarget.startsWith('xl/')) {
    return normalizedTarget;
  }
  return `${baseDir}${normalizedTarget}`;
}

function splitGridHeaderAndRows(grid: string[][]): { headers: string[]; rawRows: string[][] } {
  if (grid.length === 0) return { headers: [], rawRows: [] };

  // 找到第一个至少包含 2 个非空单元格的行作为表头（跳过单格标题横幅）；若全都是单列，则取第 1 行
  let headerIdx = 0;
  for (let i = 0; i < Math.min(grid.length, 5); i += 1) {
    const nonEmptyCount = grid[i].filter((c) => c.trim() !== '').length;
    if (nonEmptyCount >= 2) {
      headerIdx = i;
      break;
    }
  }

  const maxWidth = grid.slice(headerIdx).reduce((acc, r) => Math.max(acc, r.length), 0);
  const rawHeaders = grid[headerIdx] || [];
  const headers = Array.from({ length: maxWidth }, (_, idx) => {
    const h = (rawHeaders[idx] || '').trim();
    return h || `列 ${idx + 1}`;
  });

  const rawRows = grid
    .slice(headerIdx + 1)
    .filter((row) => row.some((c) => c.trim() !== ''))
    .map((row) => Array.from({ length: maxWidth }, (_, idx) => (row[idx] ?? '').trim()));

  return { headers, rawRows };
}

async function parseXlsxArchive(bytes: Uint8Array): Promise<ParsedSheetTable[]> {
  const entries = await unzipEntries(bytes);
  const utf8 = new TextDecoder('utf-8', { fatal: false });

  const ssEntry = entries.get('xl/sharedStrings.xml');
  const sharedStrings = ssEntry ? parseSharedStringsXml(utf8.decode(ssEntry)) : [];

  const relsEntry = entries.get('xl/_rels/workbook.xml.rels');
  const relMap = new Map<string, string>();
  if (relsEntry) {
    const relsXml = utf8.decode(relsEntry);
    const relRe = /<(?:[A-Za-z0-9_]+:)?Relationship\b([^>]*?)\/?>/g;
    let m: RegExpExecArray | null;
    while ((m = relRe.exec(relsXml)) !== null) {
      const id = getXmlAttr(m[1], 'Id');
      const target = getXmlAttr(m[1], 'Target');
      if (id && target) {
        relMap.set(id, resolveZipPath('xl/', target));
      }
    }
  }

  const sheetTargets: Array<{ name: string; path: string }> = [];
  const wbEntry = entries.get('xl/workbook.xml');
  if (wbEntry) {
    const wbXml = utf8.decode(wbEntry);
    const sheetRe = /<(?:[A-Za-z0-9_]+:)?sheet\b([^>]*?)\/?>/g;
    let m: RegExpExecArray | null;
    while ((m = sheetRe.exec(wbXml)) !== null) {
      const name = getXmlAttr(m[1], 'name') || `Sheet${sheetTargets.length + 1}`;
      const rId = getXmlAttr(m[1], 'r:id') || getXmlAttr(m[1], 'id');
      const path = relMap.get(rId) || `xl/worksheets/sheet${sheetTargets.length + 1}.xml`;
      sheetTargets.push({ name, path });
    }
  }

  if (sheetTargets.length === 0) {
    for (const key of Array.from(entries.keys()).sort()) {
      if (/^xl\/worksheets\/sheet\d+\.xml$/i.test(key)) {
        sheetTargets.push({
          name: key.replace(/^xl\/worksheets\/|\.xml$/gi, ''),
          path: key,
        });
      }
    }
  }

  const tables: ParsedSheetTable[] = [];
  for (const target of sheetTargets) {
    const sheetBytes = entries.get(target.path);
    if (!sheetBytes) continue;
    const grid = parseWorksheetXml(utf8.decode(sheetBytes), sharedStrings);
    const { headers, rawRows } = splitGridHeaderAndRows(grid);
    if (headers.length > 0 && rawRows.length > 0) {
      tables.push({ sheetName: target.name, headers, rawRows });
    }
  }

  if (tables.length === 0) {
    throw new Error('在 .xlsx 中未找到包含有效数据行的工作表');
  }

  return tables;
}

function decodeTextWithAutoEncoding(bytes: Uint8Array): string {
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    return new TextDecoder('utf-8', { fatal: false }).decode(bytes.subarray(3));
  }
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
    return new TextDecoder('utf-16le', { fatal: false }).decode(bytes.subarray(2));
  }
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    return new TextDecoder('utf-16be', { fatal: false }).decode(bytes.subarray(2));
  }

  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    for (const encoding of ['gb18030', 'gbk', 'utf-8'] as const) {
      try {
        return new TextDecoder(encoding, { fatal: false }).decode(bytes);
      } catch {
        // try next decoder
      }
    }
    return new TextDecoder('utf-8', { fatal: false }).decode(bytes);
  }
}

function detectDelimiter(text: string, ext: string): string {
  if (ext === 'tsv') return '\t';
  const sampleLines = text
    .split(/\r?\n/)
    .map((ln) => ln.trim())
    .filter(Boolean)
    .slice(0, 5);
  if (sampleLines.length === 0) return ',';

  const countOutsideQuotes = (line: string, delim: string): number => {
    let inQuotes = false;
    let count = 0;
    for (let i = 0; i < line.length; i += 1) {
      const ch = line[i];
      if (ch === '"') {
        inQuotes = !inQuotes;
      } else if (!inQuotes && ch === delim) {
        count += 1;
      }
    }
    return count;
  };

  const candidates = ['\t', ',', ';'];
  let bestDelim = ',';
  let bestScore = 0;

  for (const delim of candidates) {
    const counts = sampleLines.map((ln) => countOutsideQuotes(ln, delim));
    const minC = Math.min(...counts);
    const maxC = Math.max(...counts);
    const total = counts.reduce((a, b) => a + b, 0);
    if (total === 0) continue;
    const consistencyBonus = minC > 0 && minC === maxC ? 10 : minC > 0 ? 4 : 0;
    const score = total + consistencyBonus;
    if (score > bestScore) {
      bestScore = score;
      bestDelim = delim;
    }
  }

  return bestDelim;
}

function parseDelimitedText(text: string, delimiter: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];

    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }

    if (ch === '"' && field === '') {
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(field.trim());
      field = '';
    } else if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && text[i + 1] === '\n') {
        i += 1;
      }
      row.push(field.trim());
      if (row.some((c) => c !== '')) {
        rows.push(row);
      }
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }

  if (field !== '' || row.length > 0) {
    row.push(field.trim());
    if (row.some((c) => c !== '')) {
      rows.push(row);
    }
  }

  return rows;
}

export function detectReviewColumns(headers: string[], rawRows: string[][]): ReviewColumnMap {
  const norm = headers.map((h) => h.trim().toLowerCase());

  const findByPriority = (patterns: RegExp[], excludeIndices: Set<number> = new Set()): number => {
    for (const pat of patterns) {
      const idx = norm.findIndex((h, i) => !excludeIndices.has(i) && pat.test(h));
      if (idx >= 0) return idx;
    }
    return -1;
  };

  const nonBodyHeaderRe =
    /(?:reviewer|commenter|author|user_?name|nickname|handle|rating|stars?|score|likes?|votes?|helpful|date|time|url|link|_?id$)/;
  const titleOnlyHeaderRe = /^(?:review[\s_-]?title|title|headline|subject|标题|评价标题|评论标题)$/;

  let textCol = findByPriority([
    /(?:^|[\s_-])(review[\s_-]?(?:body|text|content)|comment[\s_-]?(?:body|text|content)|feedback[\s_-]?(?:body|text|content))(?:$|[\s_-])/,
    /(?:评论正文|评论内容|评价内容|评价正文|用户反馈|买家评价|买家原声|反馈内容|差评内容)/,
    /\b(?:reviews?|comments?|feedback|content|body|text|opinion|snippet|message)\b|评论|评价|原声|正文|差评|内容|描述/,
  ].map((pat, idx) =>
    idx < 2
      ? pat
      : new RegExp(
          // 排除 reviewer / review title / id / rating 等非正文列
          `^(?!.*${nonBodyHeaderRe.source})(?!.*${titleOnlyHeaderRe.source})(?:.*(?:${pat.source}))`,
        ),
  ));

  if (textCol < 0 && headers.length > 0) {
    let bestCol = 0;
    let bestAvg = -1;
    const sampleRows = rawRows.slice(0, 30);
    for (let col = 0; col < headers.length; col += 1) {
      if (titleOnlyHeaderRe.test(norm[col])) continue;
      const lens = sampleRows.map((r) => (r[col] || '').trim().length).filter((l) => l > 0);
      if (lens.length === 0) continue;
      const avg = lens.reduce((a, b) => a + b, 0) / lens.length;
      if (avg > bestAvg) {
        bestAvg = avg;
        bestCol = col;
      }
    }
    textCol = bestCol;
  }

  const used = new Set<number>(textCol >= 0 ? [textCol] : []);

  const titleCol = findByPriority(
    [/(?:review[\s_-]?title|headline|subject|评价标题|评论标题|标题)/],
    used,
  );
  if (titleCol >= 0) used.add(titleCol);

  const ratingCol = findByPriority(
    [/(?:rating|stars?|score|评分|星级|打分|星数)/],
    used,
  );
  if (ratingCol >= 0) used.add(ratingCol);

  const likesCol = findByPriority(
    [/(?:helpful|likes?|votes?|digg|thumbs|upvote|点赞|获赞|赞同|赞数|有用数|有用|赞)/],
    used,
  );
  if (likesCol >= 0) used.add(likesCol);

  const authorCol = findByPriority(
    [/(?:reviewer|commenter|author|user[\s_-]?name|nickname|handle|buyer|作者|评论人|用户名|用户|昵称|买家)/],
    used,
  );

  return {
    textCol,
    titleCol,
    ratingCol,
    likesCol,
    authorCol,
  };
}

function cleanCellText(raw: string): string {
  return raw
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<\/?[^>]+>/g, ' ')
    .replace(/[\r\n]+/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

function normalizeRatingTag(raw: string): string {
  const cleaned = cleanCellText(raw);
  if (!cleaned) return '';
  const numMatch = cleaned.match(/(\d+(?:\.\d+)?)/);
  if (numMatch) {
    return `${numMatch[1].replace(/\.0+$/, '')}星`;
  }
  return cleaned.slice(0, 10);
}

function normalizeLikesTag(raw: string): string {
  const cleaned = cleanCellText(raw);
  if (!cleaned) return '';
  const numMatch = cleaned.match(/(\d+(?:[.,]\d+)?[kKwWmM万千]?)/);
  if (numMatch) {
    return `${numMatch[1]}赞`;
  }
  return '';
}

function normalizeAuthorPrefix(raw: string): string {
  const cleaned = cleanCellText(raw);
  if (!cleaned || /^[-—/nullundefined]+$/i.test(cleaned)) return '';
  return cleaned.startsWith('@') ? cleaned : `@${cleaned}`;
}

export function normalizeReviewDedupKey(line: string): string {
  const stripped = line
    .replace(/^\[表:[^\]]+\]\s*/i, '')
    .replace(/^【?\[?\d+[^\]]*\]?】?\s*/i, '')
    .replace(/^@[A-Za-z0-9._-]+:\s*/i, '')
    .toLowerCase()
    .replace(/[\s\p{P}\p{S}]+/gu, '');
  return stripped.slice(0, 120);
}

export function formatSheetRowsToReviewLines(
  fileName: string,
  rawRows: string[][],
  columnMap: ReviewColumnMap,
): string[] {
  const shortName = fileName.replace(/\.(xlsx|csv|tsv|txt)$/i, '').slice(0, 20) || fileName;
  const lines: string[] = [];
  const seenKeys = new Set<string>();

  for (const row of rawRows) {
    const body = columnMap.textCol >= 0 ? cleanCellText(row[columnMap.textCol] || '') : '';
    const title = columnMap.titleCol >= 0 ? cleanCellText(row[columnMap.titleCol] || '') : '';

    let text = '';
    if (title && body && !body.toLowerCase().includes(title.toLowerCase())) {
      text = `${title}：${body}`;
    } else {
      text = body || title;
    }

    if (!text) continue;

    const dedupCore = normalizeReviewDedupKey(text);
    if (dedupCore && seenKeys.has(dedupCore)) continue;
    if (dedupCore) seenKeys.add(dedupCore);

    const metaTags: string[] = [`表:${shortName}`];
    if (columnMap.ratingCol >= 0) {
      const rt = normalizeRatingTag(row[columnMap.ratingCol] || '');
      if (rt) metaTags.push(rt);
    }
    if (columnMap.likesCol >= 0) {
      const lk = normalizeLikesTag(row[columnMap.likesCol] || '');
      if (lk) metaTags.push(lk);
    }

    const author =
      columnMap.authorCol >= 0 ? normalizeAuthorPrefix(row[columnMap.authorCol] || '') : '';
    const bodyWithSpeaker = author ? `${author}: ${text}` : text;
    lines.push(`[${metaTags.join('｜')}] ${bodyWithSpeaker}`);
  }

  return lines;
}

export function reformatParsedReviewSheet(
  sheet: ParsedReviewSheet,
  overrides: {
    selectedSheetIndex?: number;
    columnMap?: Partial<ReviewColumnMap>;
  },
): ParsedReviewSheet {
  const nextSheetIndex =
    overrides.selectedSheetIndex !== undefined &&
    overrides.selectedSheetIndex >= 0 &&
    overrides.selectedSheetIndex < sheet.sheets.length
      ? overrides.selectedSheetIndex
      : sheet.selectedSheetIndex;

  const targetTable = sheet.sheets[nextSheetIndex] || {
    sheetName: 'Sheet1',
    headers: sheet.headers,
    rawRows: sheet.rawRows,
  };

  const nextColumnMap =
    overrides.selectedSheetIndex !== undefined && overrides.selectedSheetIndex !== sheet.selectedSheetIndex
      ? detectReviewColumns(targetTable.headers, targetTable.rawRows)
      : { ...sheet.columnMap, ...(overrides.columnMap || {}) };

  const formattedLines = formatSheetRowsToReviewLines(
    sheet.fileName,
    targetTable.rawRows,
    nextColumnMap,
  );

  return {
    ...sheet,
    selectedSheetIndex: nextSheetIndex,
    headers: targetTable.headers,
    rawRows: targetTable.rawRows,
    columnMap: nextColumnMap,
    formattedLines,
    rawDataRowCount: targetTable.rawRows.length,
  };
}

export async function parseReviewSpreadsheetBuffer(
  fileName: string,
  bytes: Uint8Array,
): Promise<ParsedReviewSheet> {
  const ext = getExt(fileName);
  if (ext === 'xls') {
    throw new Error(`「${fileName}」为旧版 .xls 二进制格式，请先另存为 .xlsx 或 .csv 后上传`);
  }
  if (!SUPPORTED_EXTS.has(ext)) {
    throw new Error(`「${fileName}」格式暂不支持，请上传 .xlsx / .csv / .tsv / .txt 文件`);
  }
  if (bytes.byteLength === 0) {
    throw new Error(`「${fileName}」为空文件`);
  }

  let sheets: ParsedSheetTable[] = [];

  if (ext === 'xlsx') {
    sheets = await parseXlsxArchive(bytes);
  } else {
    const text = decodeTextWithAutoEncoding(bytes);
    const delim = detectDelimiter(text, ext);
    const grid = parseDelimitedText(text, delim);
    const { headers, rawRows } = splitGridHeaderAndRows(grid);
    if (headers.length === 0 || rawRows.length === 0) {
      throw new Error(`「${fileName}」未检测到有效表头和数据行`);
    }
    sheets = [{ sheetName: fileName, headers, rawRows }];
  }

  // 默认选中行数最多的非空工作表（防止 Sheet1 是说明页时漏掉 Sheet2 评论表）
  let bestSheetIdx = 0;
  let maxRows = -1;
  sheets.forEach((s, idx) => {
    if (s.rawRows.length > maxRows) {
      maxRows = s.rawRows.length;
      bestSheetIdx = idx;
    }
  });

  const activeSheet = sheets[bestSheetIdx];
  const columnMap = detectReviewColumns(activeSheet.headers, activeSheet.rawRows);
  const formattedLines = formatSheetRowsToReviewLines(fileName, activeSheet.rawRows, columnMap);

  return {
    id: `${fileName}-${bytes.byteLength}-${Math.random().toString(36).slice(2, 8)}`,
    fileName,
    fileSize: bytes.byteLength,
    sheetNames: sheets.map((s) => s.sheetName),
    selectedSheetIndex: bestSheetIdx,
    sheets,
    headers: activeSheet.headers,
    rawRows: activeSheet.rawRows,
    columnMap,
    formattedLines,
    rawDataRowCount: activeSheet.rawRows.length,
  };
}

export async function parseReviewSpreadsheetFile(file: File): Promise<ParsedReviewSheet> {
  const buffer = await file.arrayBuffer();
  return parseReviewSpreadsheetBuffer(file.name, new Uint8Array(buffer));
}

export function mergeExternalReviewsLines(
  manualText: string,
  uploadedSheets: ParsedReviewSheet[],
): string[] {
  const manualLines = manualText
    .split(/\r?\n/)
    .map((ln) => ln.trim())
    .filter(Boolean);

  const fileLines = uploadedSheets.flatMap((sheet) => sheet.formattedLines);
  const combined: string[] = [];
  const seen = new Set<string>();

  for (const line of [...manualLines, ...fileLines]) {
    const key = normalizeReviewDedupKey(line);
    if (key && seen.has(key)) continue;
    if (key) seen.add(key);
    combined.push(line);
  }

  return combined;
}

export function mergeExternalReviewsText(
  manualText: string,
  uploadedSheets: ParsedReviewSheet[],
): string {
  return mergeExternalReviewsLines(manualText, uploadedSheets).join('\n');
}
