import {
  DAY2_RED_THRESHOLDS,
  type AssetRecord,
  type AttachmentItem,
  type CleanedCommentRow,
  type CommentCleaningResult,
  type ScriptRecord,
  type StrategyRecord,
  type TaskRecord,
  type VideoRecord,
} from '@shared/api.interface';

export interface RawBitableRecord {
  id: string;
  record: Record<string, unknown>;
}

function isObjectRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function extractText(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'string') return value.trim();
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);

  if (Array.isArray(value)) {
    const parts: string[] = [];
    for (const item of value) {
      const text = extractText(item);
      if (text) parts.push(text);
    }
    return parts.join(', ');
  }

  if (isObjectRecord(value)) {
    if (typeof value.text === 'string') return value.text.trim();
    if (typeof value.link === 'string') return value.link.trim();
    if (typeof value.value === 'string' || typeof value.value === 'number') {
      return String(value.value).trim();
    }
    if (Array.isArray(value.value)) {
      return extractText(value.value);
    }
  }
  return '';
}

export function extractUrl(value: unknown): string {
  if (typeof value === 'string') {
    const mdMatch = value.match(/https?:\/\/[^\s"'<>)\]]+/);
    return mdMatch ? mdMatch[0] : value.trim();
  }
  if (Array.isArray(value)) {
    for (const item of value) {
      const found = extractUrl(item);
      if (found) return found;
    }
    return '';
  }
  if (isObjectRecord(value)) {
    for (const key of ['link', 'url', 'href'] as const) {
      const candidate = value[key];
      if (typeof candidate === 'string' && /^https?:\/\//i.test(candidate.trim())) {
        return candidate.trim();
      }
    }
    if (typeof value.text === 'string') {
      const mdMatch = value.text.match(/https?:\/\/[^\s"'<>)\]]+/);
      if (mdMatch) return mdMatch[0];
    }
    for (const nestedKey of ['value', 'originalValue', 'data'] as const) {
      if (value[nestedKey] !== undefined) {
        const nested = extractUrl(value[nestedKey]);
        if (nested) return nested;
      }
    }
  }
  const fallbackText = extractText(value);
  const match = fallbackText.match(/https?:\/\/[^\s"'<>)\]]+/);
  if (match) return match[0];
  try {
    const rawJson = JSON.stringify(value);
    const jsonMatch = rawJson.match(/https?:\/\/[^\s"'<>)\]\\]+/);
    if (jsonMatch) return jsonMatch[0];
  } catch {
    // ignore circular structure
  }
  return '';
}

export function extractNumber(value: unknown): number {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string') {
    const cleaned = value.replace(/,/g, '').trim();
    const num = Number(cleaned);
    return Number.isFinite(num) ? num : 0;
  }
  if (isObjectRecord(value) && value.value !== undefined) {
    return extractNumber(value.value);
  }
  return 0;
}

export function extractSelectList(value: unknown): string[] {
  if (Array.isArray(value)) {
    return value
      .map((item: unknown) => extractText(item))
      .filter((item: string) => item.length > 0);
  }
  const single = extractText(value);
  return single ? [single] : [];
}

export function extractDateInfo(value: unknown): { label: string; timestamp: number } {
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
    const ts = value < 1e12 ? value * 1000 : value;
    const d = new Date(ts);
    const yyyy = d.getFullYear();
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const dd = String(d.getDate()).padStart(2, '0');
    return { label: `${yyyy}-${mm}-${dd}`, timestamp: ts };
  }
  if (typeof value === 'string' && value.trim()) {
    const parsed = Date.parse(value);
    if (!Number.isNaN(parsed)) {
      const d = new Date(parsed);
      const yyyy = d.getFullYear();
      const mm = String(d.getMonth() + 1).padStart(2, '0');
      const dd = String(d.getDate()).padStart(2, '0');
      return { label: `${yyyy}-${mm}-${dd}`, timestamp: parsed };
    }
    return { label: value.trim().slice(0, 10), timestamp: 0 };
  }
  return { label: '-', timestamp: 0 };
}

export function extractLinkIds(value: unknown): { ids: string[]; displayText: string } {
  const ids: string[] = [];
  const texts: string[] = [];

  const collect = (item: unknown): void => {
    if (!item) return;
    if (typeof item === 'string') {
      if (item.startsWith('rec')) {
        ids.push(item);
      } else if (item.trim()) {
        texts.push(item.trim());
      }
      return;
    }
    if (Array.isArray(item)) {
      for (const child of item) collect(child);
      return;
    }
    if (isObjectRecord(item)) {
      if (typeof item.id === 'string' && item.id.startsWith('rec')) {
        ids.push(item.id);
      }
      if (typeof item.record_id === 'string' && item.record_id.startsWith('rec')) {
        ids.push(item.record_id);
      }
      if (Array.isArray(item.record_ids)) {
        for (const rid of item.record_ids) {
          if (typeof rid === 'string') ids.push(rid);
        }
      }
      if (Array.isArray(item.link_record_ids)) {
        for (const rid of item.link_record_ids) {
          if (typeof rid === 'string') ids.push(rid);
        }
      }
      if (typeof item.text === 'string' && item.text.trim()) {
        texts.push(item.text.trim());
      }
      if (Array.isArray(item.text_arr)) {
        for (const t of item.text_arr) {
          if (typeof t === 'string' && t.trim()) texts.push(t.trim());
        }
      }
    }
  };

  collect(value);
  return {
    ids: Array.from(new Set(ids)),
    displayText: Array.from(new Set(texts)).join(' / '),
  };
}

export function extractAttachments(value: unknown): AttachmentItem[] {
  let rawItems: unknown[] = [];
  if (Array.isArray(value)) {
    rawItems = value;
  } else if (isObjectRecord(value)) {
    if (Array.isArray(value.value)) {
      rawItems = value.value;
    } else if (Array.isArray(value.items)) {
      rawItems = value.items;
    } else if (Array.isArray(value.attachments)) {
      rawItems = value.attachments;
    }
  }
  if (rawItems.length === 0) return [];
  const list: AttachmentItem[] = [];
  for (const item of rawItems) {
    if (typeof item === 'string' && /^https?:\/\//.test(item)) {
      list.push({ name: '图片', url: item });
      continue;
    }
    if (isObjectRecord(item)) {
      const urlCandidate =
        (typeof item.tmpUrl === 'string' && item.tmpUrl) ||
        (typeof item.tmp_url === 'string' && item.tmp_url) ||
        (typeof item.url === 'string' && item.url) ||
        (typeof item.fileUrl === 'string' && item.fileUrl) ||
        (typeof item.previewUrl === 'string' && item.previewUrl) ||
        (typeof item.downloadUrl === 'string' && item.downloadUrl) ||
        (typeof item.thumbnailUrl === 'string' && item.thumbnailUrl) ||
        '';
      const nameCandidate =
        (typeof item.name === 'string' && item.name) ||
        (typeof item.file_name === 'string' && item.file_name) ||
        '关键帧截图';
      const tokenCandidate =
        (typeof item.file_token === 'string' && item.file_token) ||
        (typeof item.fileToken === 'string' && item.fileToken) ||
        (typeof item.token === 'string' && item.token) ||
        undefined;
      if (urlCandidate || tokenCandidate) {
        list.push({
          name: nameCandidate,
          url: urlCandidate,
          token: tokenCandidate,
        });
      }
    }
  }
  return list;
}

export function extractFormulaPercent(value: unknown): string {
  if (value === null || value === undefined) return '-';
  if (typeof value === 'number' && Number.isFinite(value)) {
    return `${(value * 100).toFixed(2)}%`;
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return '-';
    if (trimmed.endsWith('%')) return trimmed;
    const n = Number(trimmed);
    if (Number.isFinite(n)) {
      return n <= 1 ? `${(n * 100).toFixed(2)}%` : `${n.toFixed(2)}%`;
    }
    return trimmed;
  }
  if (isObjectRecord(value)) {
    if (value.value !== undefined) {
      return extractFormulaPercent(value.value);
    }
  }
  return '-';
}

export function extractVideoCode(title: string): string {
  const match = title.match(/^(\d{2,4})/);
  return match ? match[1] : '';
}

export function extractAuthorHandle(title: string): string {
  const match = title.match(/@[a-zA-Z0-9_.]+/);
  return match ? match[0] : '@未知账号';
}

export function extractPlatformVideoId(url: string): string {
  const tikMatch = url.match(/\/video\/(\d+)/);
  if (tikMatch) return tikMatch[1];
  const anyNum = url.match(/(\d{10,22})/);
  return anyNum ? anyNum[1] : '';
}

function parsePlayCountFromMetricsCol(raw: unknown): number {
  if (typeof raw === 'number' && Number.isFinite(raw)) return raw;
  const text = extractText(raw);
  const match = text.match(/播放\s*([\d,]+)/);
  if (match) {
    return extractNumber(match[1]);
  }
  return extractNumber(text);
}

export function parseVideoRecord(raw: RawBitableRecord): VideoRecord {
  const r = raw.record;
  const title = extractText(r['视频编号与标题']) || '未命名视频';
  const sourceUrl = extractUrl(r['原片链接']);
  const dateInfo = extractDateInfo(r['发布日期']);
  const linkedAssets = extractLinkIds(r['沉淀的爆点元素']);
  const linkedScripts = extractLinkIds(r['裂变的仿写脚本']);
  const linkedTasks = extractLinkIds(r['已拍成片数据']);

  const metricsColRaw = r['播放量+互动量+互动率'] ?? r['播放量'];
  const playCount = parsePlayCountFromMetricsCol(metricsColRaw);
  const playMetricsLabel = extractText(metricsColRaw);
  const summaryText = extractText(r['为什么能爆（骨肉皮×4T总评）']);
  const skeletonText = extractText(r['骨架6段拆解（优势与不足诊断）']);
  const vocAudienceText = extractText(r['受众画像洞察（评论与账号）']);
  const vocPainPointsText = extractText(r['痛点/痒点/爽点转化洞察（VOC）']);
  const painPointFissionText = extractText(r['核心痛点多维裂变（5维10写法）']);
  const issuesText = extractText(r['核心不足与必改清单（评论洞察）']);
  const archiveStatus = extractText(r['拆解归档状态']);
  const isPlaceholder = (val: string): boolean => {
    const t = val.trim();
    return (
      !t ||
      t.startsWith('⏳') ||
      t.includes('【自动建档占位】') ||
      t.includes('【待本机') ||
      t.includes('【本机 Orca') ||
      t.includes('【口播已实采')
    );
  };
  const isDraftOnly =
    archiveStatus === '归档完成'
      ? false
      : isPlaceholder(summaryText) ||
        !skeletonText.trim() ||
        !issuesText.trim() ||
        isPlaceholder(vocAudienceText) ||
        isPlaceholder(vocPainPointsText) ||
        !vocPainPointsText.includes('底层消费洞察') ||
        isPlaceholder(painPointFissionText);

  return {
    id: raw.id,
    title,
    videoCode: extractVideoCode(title),
    authorHandle: extractAuthorHandle(title),
    videoId: extractPlatformVideoId(sourceUrl),
    productCategory: extractText(r['产品品类']) || '未归类',
    productSpu: extractText(r['产品款(SPU)']) || '',
    isDraftOnly,
    archiveStatus,
    sourceUrl,
    coverUrl: extractUrl(r['原片封面链接']),
    publishDate: dateInfo.label,
    publishTimestamp: dateInfo.timestamp,
    playCount,
    playMetricsLabel,
    formatTags: extractSelectList(r['拍摄形式与开头类型']),
    metricsAndStrategy: extractText(r['互动数据与借鉴策略']),
    summaryText,
    vocAudienceText,
    vocPainPointsText,
    painPointFissionText,
    skeletonText,
    issuesText,
    commentsText: extractText(r['评论区高价值原声摘录']),
    keyframes: extractAttachments(r['原片关键帧截图']),
    linkedAssetIds: linkedAssets.ids,
    linkedScriptIds: linkedScripts.ids,
    linkedTaskIds: linkedTasks.ids,
  };
}

export function parseAssetRecord(raw: RawBitableRecord): AssetRecord {
  const r = raw.record;
  const sourceVideo = extractLinkIds(r['来源竞品视频']);
  return {
    id: raw.id,
    name: extractText(r['爆点名称']) || '未命名爆点',
    category: extractText(r['元素分类']) || '未分类',
    methodologyTags: extractSelectList(r['方法论套路标签']),
    targetPainTags: extractSelectList(r['适用人群与痛点']),
    originalSnippet: extractText(r['原片双语原句或镜头拆解']),
    whyViral: extractText(r['为什么爆（骨肉皮/4T依据）']),
    reusableTemplate: extractText(r['长期复用模板与拍法']),
    referenceImages: extractAttachments(r['参考画面截图']),
    sourceVideoIds: sourceVideo.ids,
    sourceVideoText: sourceVideo.displayText,
  };
}

export function parseScriptRecord(raw: RawBitableRecord): ScriptRecord {
  const r = raw.record;
  const sourceVideo = extractLinkIds(r['来源竞品视频']);
  return {
    id: raw.id,
    title: extractText(r['脚本编号与标题']) || '未命名脚本',
    angleType: extractText(r['版本切口类型']) || '未分类切口',
    difficulty: extractText(r['拍摄难度与出镜']) || '常规',
    strategy: extractText(r['本版策略（保爆点+修不足）']),
    hookAndCaption: extractText(r['首帧花字与发布简介话题']),
    fullStoryboard: extractText(r['骨架6段完整分镜脚本']),
    locationAndProps: extractText(r['场地机位与道具清单']),
    sourceVideoIds: sourceVideo.ids,
    sourceVideoText: sourceVideo.displayText,
  };
}

export function parseTaskRecord(raw: RawBitableRecord): TaskRecord {
  const r = raw.record;
  const scriptLink = extractLinkIds(r['对应仿写脚本']);
  const sourceVideo = extractLinkIds(r['对标原爆款']);
  const publishInfo = extractDateInfo(r['实际发布日期']);

  const taskTitle = extractText(r['任务编号与成片名称']) || '未命名任务';
  const explicitRemakeTitle = extractText(r['仿拍视频标题']);
  const pipeSplit = taskTitle.includes('｜') ? taskTitle.split('｜').slice(1).join('｜').trim() : '';
  const authorName = extractText(r['作者']) || '待分配';
  const day2EngagementRate = extractNumber(r['第2天互动率(%)']);
  const newVideoUrl = extractUrl(r['新视频链接']);

  return {
    id: raw.id,
    taskTitle,
    remakeTitle: explicitRemakeTitle || pipeSplit,
    productCategory: extractText(r['产品品类']) || '未归类',
    productSpu: extractText(r['产品款(SPU)']) || '',
    photographer: authorName,
    status: extractText(r['制作状态']) || '⚪待领单',
    deadline: publishInfo.label,
    publishDate: publishInfo.label,
    newVideoUrl,
    playCount: extractNumber(r['新视频播放量']),
    likes: 0,
    comments: 0,
    saves: 0,
    shares: 0,
    engagementRate: day2EngagementRate > 0 ? `${day2EngagementRate.toFixed(2)}%` : '-',
    rating: '⏳待回填数据',
    reviewNote: extractText(r['拍摄与数据复盘结论']),
    driverAxis: '待归类',
    contentFormat: '待归类',
    visualHook: '待归类',
    retention3s: 0,
    ctr: extractNumber(r['CTR(%)']),
    orders: 0,
    gmv: 0,
    adSpend: 0,
    roas: 0,
    returnRate: 0,
    lifecycle: '⚪未投流',
    precheckItems: [],
    publishAccount: extractText(r['发布账号']),
    nextExperimentCard: '',
    contentDirection: '翻拍',
    folderName: extractText(r['文件夹命名']),
    videoId: extractText(r['视频ID']) || extractTikTokVideoId(newVideoUrl),
    author: authorName,
    coverAttachments: extractAttachments(r['封面截图']),
    coverImageUrl: extractUrl(r['封面图链接']) || extractText(r['封面图链接']),
    day2EngagementRate,
    ctor: extractNumber(r['转化率(CtoR)(%)']),
    scriptIds: scriptLink.ids,
    scriptText: scriptLink.displayText,
    sourceVideoIds: sourceVideo.ids,
    sourceVideoText: sourceVideo.displayText,
  };
}

export function parseStrategyRecord(raw: RawBitableRecord): StrategyRecord {
  const r = raw.record;
  const dateInfo = extractDateInfo(r['更新日期']);
  return {
    id: raw.id,
    strategyName: extractText(r['策略名称']) || '未命名联合策略',
    productCategory: extractText(r['产品品类']) || '未归类',
    productSpu: extractText(r['产品款(SPU)']) || '',
    linkedVideoCodes: extractText(r['关联竞品视频编号']),
    externalSourcesSummary: extractText(r['外部信源摘要(S2/S3/S4)']),
    crossSourceInsights: extractText(r['跨源洞察与冲突对账']),
    p0FixesSummary: extractText(r['P0必改卡单汇总']),
    productFissionBank: extractText(r['单品裂变总库(25-35条)']),
    creatorBrief: extractText(r['对外达人Brief与禁词卡']),
    updatedDate: dateInfo.label,
  };
}

export interface BilingualTitleParts {
  videoCode: string;
  authorHandle: string;
  zhTitle: string;
  enTitle: string;
  hasSlashBilingual: boolean;
}

export function parseBilingualTitleParts(rawTitle: string): BilingualTitleParts {
  const trimmed = rawTitle.trim();
  const videoCode = extractVideoCode(trimmed);
  const authorHandle = extractAuthorHandle(trimmed);

  // Strip leading "100｜@jamesha911 " or "100 | @jamesha911 " prefix if present
  let topic = trimmed
    .replace(/^\d{2,4}\s*[｜|]\s*@[A-Za-z0-9_.]+\s*/, '')
    .trim();
  if (!topic) topic = trimmed;

  const slashIdx = topic.indexOf(' / ');
  if (slashIdx > 0) {
    return {
      videoCode,
      authorHandle,
      zhTitle: topic.slice(0, slashIdx).trim(),
      enTitle: topic.slice(slashIdx + 3).trim(),
      hasSlashBilingual: true,
    };
  }
  return {
    videoCode,
    authorHandle,
    zhTitle: topic,
    enTitle: '',
    hasSlashBilingual: false,
  };
}

const BANNED_SCAN_REGEX =
  /\b(cure|cures|cured|treat|treats|heal|heals|miracle|best|painfree|pain-free|deforming|deform)\b|100%|#fyp\b|#viral\b/gi;

export function scanBannedWords(text: string): string[] {
  if (!text) return [];
  const matches = text.match(BANNED_SCAN_REGEX);
  if (!matches) return [];
  return Array.from(new Set(matches.map((m) => m.toLowerCase())));
}

const VOC_SIGNAL_WORD_RE =
  /\b(?:size|sizing|fit|fits|fitted|wide|narrow|toe|toes|foot|feet|shoe|shoes|nurse|nurses|shift|shifts|work|working|walk|walking|stand|standing|arch|hurt|hurts|pain|achy|ache|sore|comfy|comfortable|comfort|slip|waterproof|wash|washable|ugly|cute|bought|buy|order|ordered|pair|pairs|brand|brands|socks?|rock|rocks|hours?|but|however|recommend|returned|return|break|quality|sole|cushion|squish|toddler|delivery|shipping|color|width|heavy)\b|尺码|码数|宽脚|偏大|偏小|脚趾|护士|久站|上班|走路|舒服|酸痛|脚痛|防水|水洗|显丑|颜值|回头|复购|退货|但是|不过/i;

const GENERIC_SHORT_RE =
  /^(?:nice|cute|love|love it|love these|loved it|wow|amazing|fire|same|facts|real|yes|no|omg|lol|lmao|haha+|period|need|want|so cute|obsessed|slay|yup|me too|following|first|hi|hey)[\s!?.]*$/i;

function classifyLowSignalReason(likesNum: number, enText: string): string {
  const txt = enText.trim();
  if (!txt) return '空内容';
  if (likesNum >= 2 || VOC_SIGNAL_WORD_RE.test(txt)) return '';
  if (/↳|回复/.test(txt)) return '';
  const core = txt.replace(/[^a-zA-Z0-9\u4e00-\u9fff]/g, '');
  if (!core) return '纯表情符号';
  if (/^(?:@[A-Za-z0-9._-]+\s*)+$/.test(txt)) return '纯@艾特互动';
  if (
    txt.length <= 28 &&
    /\b(?:link|price|how much|where|url)\b|链接|多少钱/i.test(txt)
  ) {
    return '仅问链接价格';
  }
  if (GENERIC_SHORT_RE.test(txt) || (txt.length <= 12 && !/\d/.test(txt))) {
    return '单字泛赞/水评';
  }
  return '';
}

export function parseCommentCleaning(commentsMarkdown: string): CommentCleaningResult {
  const trimmed = (commentsMarkdown || '').trim();
  if (!trimmed) {
    return {
      rawCount: 0,
      keptCount: 0,
      filteredCount: 0,
      noiseRatio: 0,
      keptRows: [],
      filteredRows: [],
      footerNote: '',
    };
  }

  const statMatch = trimmed.match(
    /【评论预清洗统计】实采原始\s*(\d+)\s*条｜高信号留存\s*(\d+)\s*条｜过滤低信息水评\s*(\d+)\s*条（噪音比\s*([\d.]+)%/,
  );
  const intentMatch = trimmed.match(/【购买意图热词统计】([^\n]+)/);
  const footerMatch = trimmed.match(/说明：([^\n]+)/);

  const lines = trimmed.split(/\r?\n/);
  const keptRows: CleanedCommentRow[] = [];
  const filteredRows: CleanedCommentRow[] = [];
  let inFilteredSection = false;

  for (let i = 0; i < lines.length; i += 1) {
    const ln = lines[i].trim();
    if (ln.includes('【已过滤低信息评论')) {
      inFilteredSection = true;
      continue;
    }
    if (inFilteredSection) {
      const mFilt = ln.match(/^-\s*\[点赞(\d+)｜([^\]]+)\]\s*(@[^\s:：]+)\s*[:：]\s*(.+)$/);
      if (mFilt) {
        filteredRows.push({
          id: `filt-${i}`,
          likes: mFilt[1],
          likesNum: Number(mFilt[1]) || 0,
          speaker: mFilt[3],
          enText: mFilt[4],
          zhText: '',
          signalType: '已过滤低信息',
          filterReason: mFilt[2],
        });
      }
      continue;
    }

    if (!ln.startsWith('|') || ln.includes('点赞') || /^\|\s*-{2,}/.test(ln)) {
      continue;
    }
    const cells = ln
      .replace(/^\|/, '')
      .replace(/\|$/, '')
      .split('|')
      .map((c: string) => c.trim());
    if (cells.length < 3) continue;

    const likes = cells[0] || '0';
    const likesNum = extractNumber(likes);
    const speaker = cells[1] || '@匿名';
    const enText = cells[2] || '';
    const zhText = cells.length >= 5 ? cells[3] : '';
    const signalType = cells.length >= 5 ? cells[4] : cells[3] || '实采原声';

    if (statMatch) {
      keptRows.push({
        id: `kept-${i}`,
        likes,
        likesNum,
        speaker,
        enText,
        zhText,
        signalType,
      });
    } else {
      const reason = classifyLowSignalReason(likesNum, enText);
      const row: CleanedCommentRow = {
        id: `row-${i}`,
        likes,
        likesNum,
        speaker,
        enText,
        zhText,
        signalType,
        filterReason: reason || undefined,
      };
      if (reason) {
        filteredRows.push(row);
      } else {
        keptRows.push(row);
      }
    }
  }

  const rawCount = statMatch
    ? Number(statMatch[1])
    : keptRows.length + filteredRows.length;
  const keptCount = statMatch ? Number(statMatch[2]) : keptRows.length;
  const filteredCount = statMatch ? Number(statMatch[3]) : filteredRows.length;
  const noiseRatio = statMatch
    ? Number(statMatch[4])
    : rawCount > 0
      ? Number(((filteredCount / rawCount) * 100).toFixed(1))
      : 0;

  return {
    rawCount,
    keptCount,
    filteredCount,
    noiseRatio,
    intentStatsLine: intentMatch ? intentMatch[1].trim() : undefined,
    keptRows,
    filteredRows,
    footerNote: footerMatch ? footerMatch[1].trim() : '',
  };
}

export function formatPlayCount(num: number): string {
  if (!num || num <= 0) return '0';
  if (num >= 10000) {
    return `${(num / 10000).toFixed(1)}万`;
  }
  return num.toLocaleString('zh-CN');
}

export interface ParsedMetricsSnapshot {
  likes: string;
  comments: string;
  saves: string;
  shares: string;
  engagementRate: string;
  strategyLabel: string;
  strategyDetail: string;
}

export function parseMetricsSnapshot(raw: string): ParsedMetricsSnapshot {
  const likesMatch = raw.match(/([\d,]+)\s*赞/);
  const commentsMatch = raw.match(/([\d,]+)\s*评/);
  const savesMatch = raw.match(/([\d,]+)\s*藏/);
  const sharesMatch = raw.match(/([\d,]+)\s*转/);
  const rateMatch = raw.match(/互动率\s*([\d.]+%)/);
  const strategyMatch = raw.match(/借鉴策略[：:]\s*【([^】]+)】(.*)$/);

  return {
    likes: likesMatch ? likesMatch[1] : '-',
    comments: commentsMatch ? commentsMatch[1] : '-',
    saves: savesMatch ? savesMatch[1] : '-',
    shares: sharesMatch ? sharesMatch[1] : '-',
    engagementRate: rateMatch ? rateMatch[1] : '-',
    strategyLabel: strategyMatch ? strategyMatch[1].trim() : '待评估策略',
    strategyDetail: strategyMatch ? strategyMatch[2].replace(/^[（(]|[）)]$/g, '').trim() : raw,
  };
}

export interface FourTBadgeItem {
  name: string;
  status: 'good' | 'warn' | 'bad';
  statusText: string;
  summary: string;
}

export function parseFourTBadges(summaryText: string): FourTBadgeItem[] {
  const items: FourTBadgeItem[] = [];
  const names = ['吸引力', '信任力', '诱惑力', '行动力'];
  for (const name of names) {
    const regex = new RegExp(`${name}\\s*([✅⚠️❌][^：:]*)[：:]\\s*([^\\n]+)`);
    const match = summaryText.match(regex);
    if (match) {
      const rawStatus = match[1].trim();
      const status: 'good' | 'warn' | 'bad' = rawStatus.includes('✅')
        ? 'good'
        : rawStatus.includes('❌')
          ? 'bad'
          : 'warn';
      items.push({
        name,
        status,
        statusText: rawStatus,
        summary: match[2].trim(),
      });
    }
  }
  return items;
}

export function parseSummaryFormula(summaryText: string): string {
  const formulaMatch = summaryText.match(
    /【一句话爆量公式(?:与视觉锤)?[^\n】]*】\s*\n?([\s\S]*?)(?=\n*【(?:4T|②)|$)/,
  );
  if (formulaMatch) {
    return formulaMatch[1]
      .split(/\r?\n/)
      .map((line) => line.replace(/^[-*•]\s*/, '').trim())
      .filter(Boolean)
      .join(' ');
  }
  const legacyMatch = summaryText.match(
    /【①\s*爆量公式拆解[^\n】]*】\s*\n?([\s\S]*?)(?=\n*【②|$)/,
  );
  if (legacyMatch) {
    const firstBullet = legacyMatch[1]
      .split(/\r?\n/)
      .map((line) => line.replace(/^[-*•]\s*/, '').trim())
      .find(Boolean);
    return firstBullet ?? '';
  }
  return '';
}

export interface ParsedSkeletonSections {
  hookLine: string;
  captionLine: string;
  tableMarkdown: string;
}

export interface BilingualSplitResult {
  original: string;
  translation: string;
}

/**
 * 将「原片原文 + 中文翻译」双语内容拆分为原文与中文译文两段。
 * 兼容独立 `中文翻译：` 行以及行尾 `（中文翻译：...）` / `（中文：...）` 格式。
 */
export function splitBilingualOriginalAndZh(raw: string): BilingualSplitResult {
  const trimmed = (raw || '').trim();
  if (!trimmed) {
    return { original: '', translation: '' };
  }

  const lines = trimmed.split(/\r?\n/);
  const zhLineStartRe =
    /^(?:[（(]\s*)?(?:【\s*)?(?:中文翻译|参考中文翻译|中文译文|中文|译文)(?:\s*】)?\s*[：:]\s*/;

  const zhStartIdx = lines.findIndex((ln) => zhLineStartRe.test(ln.trim()));
  if (zhStartIdx >= 0) {
    const origPart = lines
      .slice(0, zhStartIdx)
      .join('\n')
      .replace(/^(?:原片原文|原文)\s*[：:]\s*/, '')
      .trim();
    const firstZhRaw = lines[zhStartIdx].trim();
    const openedWithParen = /^[（(]/.test(firstZhRaw);
    const strippedFirst = firstZhRaw.replace(zhLineStartRe, '');
    const zhLines = [strippedFirst, ...lines.slice(zhStartIdx + 1)];
    let zhPart = zhLines.join('\n').trim();
    if (openedWithParen && /[）)]$/.test(zhPart)) {
      zhPart = zhPart.slice(0, -1).trim();
    }
    return {
      original: origPart || trimmed,
      translation: zhPart,
    };
  }

  const inlineMatch = trimmed.match(
    /^([\s\S]+?)\s*[（(]\s*(?:中文翻译|参考中文翻译|中文译文|中文|参考翻译|译文)\s*[：:]\s*([\s\S]+?)\s*[）)]\s*$/,
  );
  if (inlineMatch) {
    return {
      original: inlineMatch[1].replace(/^(?:原片原文|原文)\s*[：:]\s*/, '').trim(),
      translation: inlineMatch[2].trim(),
    };
  }

  return {
    original: trimmed.replace(/^(?:原片原文|原文)\s*[：:]\s*/, '').trim(),
    translation: '',
  };
}

export function parseSkeletonSections(skeletonText: string): ParsedSkeletonSections {
  const lines = skeletonText.split(/\r?\n/);
  const hookLines: string[] = [];
  const captionLines: string[] = [];
  const remaining: string[] = [];
  let activeBlock: 'hook' | 'caption' | null = null;

  const hookHeaderRe = /^(?:【?首帧花字[^：:\]】]*[：:\]】]?)\s*(.*)$/;
  const captionHeaderRe = /^(?:【?原片简介[^：:\]】]*[：:\]】]?)\s*(.*)$/;
  const explicitHookRe = /^(?:【\s*首帧花字[^】]*】|首帧花字[^：:\]]*[：:\]])\s*(.*)$/;
  const explicitCapRe = /^(?:【\s*原片简介[^】]*】|原片简介[^：:\]]*[：:\]])\s*(.*)$/;
  const zhContRe = /^(?:[（(]\s*)?(?:中文翻译|参考中文翻译|中文译文|中文|译文|原文|原片原文)\s*[：:]/;

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const trimmed = line.trim();

    if (hookLines.length === 0 && activeBlock !== 'hook') {
      const mHook = trimmed.match(explicitHookRe) || (trimmed.startsWith('【首帧花字') ? trimmed.match(hookHeaderRe) : null);
      if (mHook) {
        activeBlock = 'hook';
        const firstContent = (mHook[1] || '').trim();
        if (firstContent) hookLines.push(firstContent);
        continue;
      }
    }

    if (captionLines.length === 0 && activeBlock !== 'caption') {
      const mCap = trimmed.match(explicitCapRe) || (trimmed.startsWith('【原片简介') ? trimmed.match(captionHeaderRe) : null);
      if (mCap) {
        activeBlock = 'caption';
        const firstContent = (mCap[1] || '').trim();
        if (firstContent) captionLines.push(firstContent);
        continue;
      }
    }

    if (activeBlock !== null) {
      const isStructuralStop =
        trimmed.startsWith('|') ||
        /^【[^】]+】/.test(trimmed) ||
        /^#{1,4}\s+/.test(trimmed) ||
        /^[-=]{3,}$/.test(trimmed);

      if (isStructuralStop) {
        activeBlock = null;
        remaining.push(line);
        continue;
      }

      if (trimmed === '') {
        let nextNonEmpty = '';
        for (let j = i + 1; j < lines.length; j += 1) {
          if (lines[j].trim()) {
            nextNonEmpty = lines[j].trim();
            break;
          }
        }
        if (nextNonEmpty && zhContRe.test(nextNonEmpty)) {
          continue;
        }
        activeBlock = null;
        remaining.push(line);
        continue;
      }

      if (activeBlock === 'hook') {
        hookLines.push(trimmed);
      } else {
        captionLines.push(trimmed);
      }
      continue;
    }

    remaining.push(line);
  }

  return {
    hookLine: hookLines.join('\n').trim(),
    captionLine: captionLines.join('\n').trim(),
    tableMarkdown: remaining.join('\n').trim(),
  };
}

export interface PainPointFissionItem {
  code: string;
  dimension: string;
  stage: string;
  format: string;
  visualHook: string;
  perspective: string;
  hookAngle: string;
  friction: string;
  shootTip: string;
  rawCopyText: string;
}

export interface ParsedPainPointFission {
  motherPainPoint: string;
  boundaryNote: string;
  stopNote: string;
  items: PainPointFissionItem[];
}

export function parsePainPointFission(raw: string): ParsedPainPointFission {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { motherPainPoint: '', boundaryNote: '', stopNote: '', items: [] };
  }

  const motherMatch = trimmed.match(/【锁定核心母痛点(?:\/核心爆点)?】([^\n]+)/);
  const boundaryMatch = trimmed.match(/【同题边界与配比】([^\n]+)/);
  const stopMatch = trimmed.match(/【停机说明】([^\n]+)/);

  const items: PainPointFissionItem[] = [];
  const lines = trimmed.split('\n');
  for (const line of lines) {
    const ln = line.trim();
    if (!ln.startsWith('|') || ln.includes('编号与维度') || /^\|\s*:?-{2,}:?(?:\s*\|\s*:?-{2,}:?)*\s*\|?$/.test(ln)) {
      continue;
    }
    const cells = ln
      .replace(/^\|/, '')
      .replace(/\|$/, '')
      .split('|')
      .map((c: string) => c.trim());
    if (cells.length < 5) continue;

    const col1 = cells[0];
    const parts = col1.split(/[｜|]/);
    const code = (parts[0] || String(items.length + 1).padStart(2, '0')).trim();
    const dimension = (parts[1] || col1).trim();
    const stage = cells[1];
    const hookAngle = cells[2].replace(/<br\s*\/?>/gi, '\n');
    const friction = cells[3].replace(/<br\s*\/?>/gi, '\n');
    const rawShootTip = cells[4].replace(/<br\s*\/?>/gi, '\n');
    const carrierHookMatch = rawShootTip.match(
      /【载体[：:]\s*([^｜|】]+?)\s*[｜|]\s*视觉锤[：:]\s*([^】]+?)】/,
    );
    const perspMatch = rawShootTip.match(/【拍摄视角[：:]\s*([^】]+)】/);
    const format = carrierHookMatch
      ? carrierHookMatch[1].trim()
      : perspMatch
        ? perspMatch[1].trim()
        : '';
    const visualHook = carrierHookMatch ? carrierHookMatch[2].trim() : '';
    const perspective = perspMatch
      ? perspMatch[1].trim()
      : format
        ? visualHook
          ? `${format}｜${visualHook}`
          : format
        : '';
    const shootTip = rawShootTip
      .replace(/【载体[：:]\s*[^｜|】]+?\s*[｜|]\s*视觉锤[：:]\s*[^】]+?】\s*/g, '')
      .replace(/【拍摄视角[：:]\s*[^】]+】\s*/g, '')
      .trim();

    const tagSuffix = format
      ? visualHook
        ? `·${format}·${visualHook}`
        : `·${format}`
      : perspective
        ? `·${perspective}`
        : '';

    items.push({
      code,
      dimension,
      stage,
      format,
      visualHook,
      perspective,
      hookAngle,
      friction,
      shootTip,
      rawCopyText: `【${code}｜${dimension}·${stage}${tagSuffix}】\n${hookAngle}\n\n[对应心理卡点] ${friction}\n[实拍切角] ${rawShootTip}`,
    });
  }

  return {
    motherPainPoint: motherMatch ? motherMatch[1].trim() : '',
    boundaryNote: boundaryMatch ? boundaryMatch[1].trim() : '',
    stopNote: stopMatch ? stopMatch[1].trim() : '',
    items,
  };
}

/**
 * 从 TikTok 链接或纯文本中提取 12–22 位视频 ID
 */
export function extractTikTokVideoId(input: string): string {
  if (!input) return '';
  const urlMatch = input.match(/\/video\/(\d{12,22})/);
  if (urlMatch) return urlMatch[1];
  const rawMatch = input.trim().match(/^(\d{12,22})$/);
  return rawMatch ? rawMatch[1] : '';
}

/**
 * 优先取飞书 04 表附件缩略图，其次取妙搭上传的封面图链接
 */
export function getTaskCoverUrl(task: TaskRecord): string {
  return task.coverAttachments[0]?.url || task.coverImageUrl || '';
}

/**
 * 获取用于展示和标红判定的有效第2天互动率数值（百分数，如 1.39 表示 1.39%）
 */
export function getEffectiveEngagementRate(task: TaskRecord): number | null {
  if (task.day2EngagementRate > 0) {
    return Number(task.day2EngagementRate.toFixed(2));
  }
  const parsed = Number.parseFloat(task.engagementRate.replace('%', '').trim());
  if (Number.isFinite(parsed) && parsed > 0) {
    return Number(parsed.toFixed(2));
  }
  return null;
}

/**
 * 判定任务第2天数据是否触发表格标红规则（互动率>1% / CTR>3% / CtoR>2%）
 */
export function isTaskRedHit(task: TaskRecord): {
  engagement: boolean;
  ctr: boolean;
  ctor: boolean;
  any: boolean;
} {
  const effEng = getEffectiveEngagementRate(task);
  const engagement = effEng !== null && effEng > DAY2_RED_THRESHOLDS.engagement;
  const ctr = task.ctr > DAY2_RED_THRESHOLDS.ctr;
  const ctor = task.ctor > DAY2_RED_THRESHOLDS.ctor;
  return {
    engagement,
    ctr,
    ctor,
    any: engagement || ctr || ctor,
  };
}

/**
 * 从 SPU 名称提取简短款号（如“赤足鞋-1388日常宽头款” -> “1388”）
 */
export function extractSpuShortCode(spu: string): string {
  const numMatch = spu.match(/(\d{3,6})/);
  if (numMatch) return numMatch[1];
  return spu.trim().slice(0, 8) || 'SPU';
}

/**
 * 按团队实表规范拼出素材文件夹命名：MMDD-款号-序号/账号-设备
 */
export function generateFolderName(
  spu: string,
  accountOrSeq: string,
  device: string,
  dateStr?: string,
): string {
  const now = dateStr ? new Date(dateStr) : new Date();
  const safeDate = Number.isNaN(now.getTime()) ? new Date() : now;
  const mmdd = `${String(safeDate.getMonth() + 1).padStart(2, '0')}${String(safeDate.getDate()).padStart(2, '0')}`;
  const spuCode = extractSpuShortCode(spu);
  const acct = accountOrSeq.trim().replace(/^@/, '') || '1';
  const dev = device.trim() || '手机一';
  return `${mmdd}-${spuCode}-${acct}-${dev}`;
}

export interface ParsedScriptCopyBlocks {
  headline: string;
  caption: string;
  hashtags: string;
  voiceoverSummary: string;
}

/**
 * 从 03 仿写脚本的 hookAndCaption 与 6 段分镜抽取结构化文案，供发布台账免重填预览/复制
 */
export function parseScriptCopyBlocks(script: ScriptRecord): ParsedScriptCopyBlocks {
  const rawHook = script.hookAndCaption || '';
  const headlineMatch = rawHook.match(/【首帧大字】([\s\S]*?)(?=【发布简介|$)/);
  const captionMatch = rawHook.match(/【发布简介[^】]*】([\s\S]*)$/);
  const captionBlock = (captionMatch ? captionMatch[1] : rawHook).trim();
  const hashtagsFound = Array.from(new Set(captionBlock.match(/#[A-Za-z0-9_\u4e00-\u9fa5]+/g) ?? []));

  // 从 5 列中英合并表或历史 6 列表第 4 列抽取纯英文口播串联（直接适配国际版 CapCut AI 配音粘贴）
  const voiceLines: string[] = [];
  for (const line of (script.fullStoryboard || '').split('\n')) {
    const trimmed = line.trim();
    if (!trimmed.startsWith('|') || trimmed.includes('镜号') || /^\|\s*-{2,}/.test(trimmed)) {
      continue;
    }
    const cols = trimmed
      .replace(/^\|/, '')
      .replace(/\|$/, '')
      .split('|')
      .map((c) => c.trim());
    if (cols.length >= 4 && cols[3]) {
      const rawVo = cols[3].replace(/<br\s*\/?>/gi, '\n');
      const enMatch = rawVo.match(/EN[：:]\s*([^\n]+)/i);
      const cleanEn = enMatch ? enMatch[1].trim() : rawVo.split(/中[：:]/)[0].trim();
      if (cleanEn) {
        voiceLines.push(`${cols[0]}: ${cleanEn}`);
      }
    }
  }

  return {
    headline: headlineMatch ? headlineMatch[1].trim() : '',
    caption: captionBlock,
    hashtags: hashtagsFound.join(' '),
    voiceoverSummary: voiceLines.join('\n') || script.fullStoryboard,
  };
}

/**
 * 从任务编号与成片名称中提取短任务编号（如 "103-V1-01"）
 */
export function extractTaskCode(task: TaskRecord): string {
  const codeMatch = task.taskTitle.match(/^(\d{2,4}-V\d+(?:-\d+)?)/i);
  if (codeMatch) return codeMatch[1];
  if (task.taskTitle.includes('｜')) {
    return task.taskTitle.split('｜')[0].trim();
  }
  return task.taskTitle;
}

/**
 * 按 scriptIds、[SCRIPT:rec...] 标记或任务编号前缀反查关联 03 仿写脚本
 */
export function matchTaskToScript(task: TaskRecord, scripts: ScriptRecord[]): ScriptRecord | null {
  if (task.scriptIds.length > 0) {
    const direct = scripts.find((s) => task.scriptIds.includes(s.id));
    if (direct) return direct;
  }
  const tagMatch = task.reviewNote.match(/\[SCRIPT:(rec[A-Za-z0-9]+)/);
  if (tagMatch) {
    const byTag = scripts.find((s) => s.id === tagMatch[1]);
    if (byTag) return byTag;
  }
  const prefixMatch = task.taskTitle.match(/^(\d{2,4}-V\d+)/i);
  if (prefixMatch) {
    const code = prefixMatch[1].toUpperCase();
    const byCode = scripts.find((s) => s.title.toUpperCase().startsWith(code));
    if (byCode) return byCode;
  }
  if (task.scriptText) {
    const byText = scripts.find(
      (s) => s.title.includes(task.scriptText) || task.scriptText.includes(s.title),
    );
    if (byText) return byText;
  }
  return null;
}

/**
 * 反查某条仿拍记录对应的 01 原爆款视频
 */
export function matchTaskToSourceVideo(
  task: TaskRecord,
  videos: VideoRecord[],
  matchedScript: ScriptRecord | null,
): VideoRecord | null {
  if (task.sourceVideoIds.length > 0) {
    const direct = videos.find((v) => task.sourceVideoIds.includes(v.id));
    if (direct) return direct;
  }
  if (matchedScript && matchedScript.sourceVideoIds.length > 0) {
    const viaScript = videos.find((v) => matchedScript.sourceVideoIds.includes(v.id));
    if (viaScript) return viaScript;
  }
  const vTagMatch = task.reviewNote.match(/\[VIDEO:(rec[A-Za-z0-9]+)/);
  if (vTagMatch) {
    const byTag = videos.find((v) => v.id === vTagMatch[1]);
    if (byTag) return byTag;
  }
  const codeMatch = task.taskTitle.match(/^(\d{2,4})(?:-|｜|\s)/);
  if (codeMatch) {
    const byCode = videos.find((v) => v.videoCode === codeMatch[1]);
    if (byCode) return byCode;
  }
  if (matchedScript) {
    const sCode = matchedScript.title.match(/^(\d{2,4})(?:-|｜|\s)/);
    if (sCode) {
      const byScriptCode = videos.find((v) => v.videoCode === sCode[1]);
      if (byScriptCode) return byScriptCode;
    }
  }
  return null;
}

/**
 * 匹配某条 01 对标视频对应的 03 仿写脚本
 */
export function matchVideoScripts(video: VideoRecord, scripts: ScriptRecord[]): ScriptRecord[] {
  const idSet = new Set<string>(video.linkedScriptIds);
  const code = (video.videoCode || '').trim();
  const escapedCode = code.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const codeBoundaryRe = escapedCode
    ? new RegExp(`(?:^|[^\\d])${escapedCode}(?:$|[^\\d])`)
    : null;
  return scripts.filter((s: ScriptRecord) => {
    if (idSet.has(s.id)) return true;
    if (s.sourceVideoIds.includes(video.id)) return true;
    if (codeBoundaryRe && codeBoundaryRe.test(s.sourceVideoText)) return true;
    if (
      code &&
      (s.title.startsWith(`${code}｜`) || s.title.startsWith(`${code}-`))
    ) {
      return true;
    }
    return false;
  });
}

/**
 * 将 01 表《痛点/痒点/爽点转化洞察（VOC）》单元格拆为：
 * - jtbdMarkdown: 表 1（5 列 JTBD 四力 P0-P2）
 * - deepInsightMarkdown: 表 2（4 列 💡 底层消费洞察 L1-L4）
 */
export function splitVocPainAndDeepInsight(raw: string): {
  jtbdMarkdown: string;
  deepInsightMarkdown: string;
} {
  const trimmed = (raw || '').trim();
  if (!trimmed) {
    return { jtbdMarkdown: '', deepInsightMarkdown: '' };
  }
  const markerRegex = /\n*(?=(?:#{1,4}\s*)?(?:💡\s*)?\*{0,2}底层消费洞察)/;
  const match = trimmed.match(markerRegex);
  if (!match || match.index === undefined) {
    return { jtbdMarkdown: trimmed, deepInsightMarkdown: '' };
  }
  const splitAt = match.index;
  const jtbdMarkdown = trimmed.slice(0, splitAt).trim();
  const deepInsightMarkdown = trimmed.slice(splitAt).trim();
  return { jtbdMarkdown, deepInsightMarkdown };
}

export interface AggregatedPainTopic {
  forceType: string;
  priority: string;
  topicSummary: string;
  videoCodes: string[];
  videoIds: string[];
  sampleQuote: string;
}

export interface CrossVideoAggregation {
  totalPlays: number;
  avgEngagementPct: number;
  p0AndPainTopics: AggregatedPainTopic[];
  roleCounts: Array<{ name: string; count: number }>;
  stage5ACounts: Array<{ name: string; count: number }>;
  deepInsightItems: Array<{ videoCode: string; videoId: string; title: string; summary: string }>;
}

const STANDARD_VOC_ROLES = ['自用买单者', '代买决策者', '仅使用者', '外部影响者', '围观吐槽者'] as const;
const STANDARD_5A_STAGES = ['A1', 'A2', 'A3', 'A4', 'A5', '围观未买'] as const;

export function aggregateCrossVideoInsights(videos: VideoRecord[]): CrossVideoAggregation {
  let totalPlays = 0;
  let engRateSum = 0;
  let engRateCnt = 0;

  const painBucket = new Map<string, AggregatedPainTopic>();
  const roleMap = new Map<string, number>();
  const stageMap = new Map<string, number>();
  const deepInsightItems: CrossVideoAggregation['deepInsightItems'] = [];

  for (const r of STANDARD_VOC_ROLES) roleMap.set(r, 0);
  for (const s of STANDARD_5A_STAGES) stageMap.set(s, 0);

  for (const v of videos) {
    totalPlays += v.playCount || 0;
    const mRate = v.playMetricsLabel.match(/互动率\s*([\d.]+)%/);
    if (mRate) {
      engRateSum += Number(mRate[1]) || 0;
      engRateCnt += 1;
    }

    // 1. 解析受众 6 列表统计交易角色 & 5A 认知阶段
    for (const rawLine of (v.vocAudienceText || '').split(/\r?\n/)) {
      const ln = rawLine.trim();
      if (!ln.startsWith('|') || ln.includes('人群与交易角色') || /^\|\s*[-:|\s]+$/.test(ln)) continue;
      const cells = ln.replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim());
      if (cells.length < 6) continue;
      for (const r of STANDARD_VOC_ROLES) {
        if (cells[0].includes(r)) {
          roleMap.set(r, (roleMap.get(r) ?? 0) + 1);
          break;
        }
      }
      for (const s of STANDARD_5A_STAGES) {
        if (cells[3].includes(s)) {
          stageMap.set(s, (stageMap.get(s) ?? 0) + 1);
          break;
        }
      }
    }

    // 2. 解析 JTBD 表 P0/痛点/阻碍
    const { jtbdMarkdown, deepInsightMarkdown } = splitVocPainAndDeepInsight(v.vocPainPointsText);
    for (const rawLine of (jtbdMarkdown || '').split(/\r?\n/)) {
      const ln = rawLine.trim();
      if (!ln.startsWith('|') || ln.includes('信号与JTBD力') || /^\|\s*[-:|\s]+$/.test(ln)) continue;
      const cells = ln.replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim());
      if (cells.length < 5) continue;
      const force = cells[0].replace(/<br>/g, ' ').trim();
      const prio = cells[1].includes('P0') ? 'P0' : cells[1].includes('P1') ? 'P1' : 'P2';
      const detailClean = cells[2].replace(/<br>/g, ' ').replace(/\*{1,2}/g, '').trim();
      const shortKey = detailClean.slice(0, 26);
      // 主题归一化聚类（同核心关键词并组，如半码/尺码、水鞋/幼儿鞋、足弓、护士/久站、分趾、肿脚）
      let clusterName = detailClean.slice(0, 38);
      if (/半码|尺码|8\.5|6\.5|断码|size\s*10|偏大|偏小/i.test(detailClean)) {
        clusterName = '半码(6.5/8.5)与大码断码 / 偏码选码摩擦';
      } else if (/水鞋|幼儿|小丑|丑|鸭子|外观|toddler|swim|clown/i.test(detailClean)) {
        clusterName = '宽鞋头外观羞耻顾虑（水鞋/幼儿鞋/小丑鞋）';
      } else if (/足弓|arch|支撑|Zero.?drop|袜子/i.test(detailClean)) {
        clusterName = '零落差无硬足弓支撑认知误区与适应引导';
      } else if (/护士|12小时|久站|医院|罚站|后跟|20分钟|磨踝/i.test(detailClean)) {
        clusterName = '长班久站(12h/20min) vs 轻跑腿场景错配';
      } else if (/分趾|五趾|送礼|女友/.test(detailClean)) {
        clusterName = '是否五指分趾外观误解（代买送礼卡单）';
      } else if (/挤|窄鞋|宽脚|水肿|胖脚/.test(detailClean)) {
        clusterName = '常规窄鞋挤趾与宽肿脚型容积痛点';
      }
      const mapKey = `${prio}::${clusterName || shortKey}`;
      const quote = cells[3].split('<br>')[0]?.trim() || '';
      const existing = painBucket.get(mapKey);
      if (existing) {
        if (!existing.videoIds.includes(v.id)) {
          existing.videoIds.push(v.id);
          existing.videoCodes.push(v.videoCode || v.id.slice(-4));
        }
      } else {
        painBucket.set(mapKey, {
          forceType: force,
          priority: prio,
          topicSummary: clusterName,
          videoCodes: [v.videoCode || v.id.slice(-4)],
          videoIds: [v.id],
          sampleQuote: quote.slice(0, 140),
        });
      }
    }

    // 3. 解析底层洞察 L1-L4 主题
    for (const rawLine of (deepInsightMarkdown || '').split(/\r?\n/)) {
      const ln = rawLine.trim();
      if (!ln.startsWith('|') || ln.includes('洞察主题与证据等级') || /^\|\s*[-:|\s]+$/.test(ln)) continue;
      const cells = ln.replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim());
      if (cells.length < 4) continue;
      deepInsightItems.push({
        videoCode: v.videoCode || '',
        videoId: v.id,
        title: cells[0].replace(/<br>/g, ' · ').replace(/\*{1,2}/g, '').slice(0, 70),
        summary: cells[3].replace(/<br>/g, ' ').replace(/\*{1,2}/g, '').slice(0, 180),
      });
    }
  }

  const p0AndPainTopics = Array.from(painBucket.values()).sort((a, b) => {
    if (b.videoIds.length !== a.videoIds.length) return b.videoIds.length - a.videoIds.length;
    if (a.priority !== b.priority) return a.priority.localeCompare(b.priority);
    return a.topicSummary.localeCompare(b.topicSummary);
  });

  return {
    totalPlays,
    avgEngagementPct: engRateCnt > 0 ? Number((engRateSum / engRateCnt).toFixed(2)) : 0,
    p0AndPainTopics,
    roleCounts: Array.from(roleMap.entries()).map(([name, count]) => ({ name, count })),
    stage5ACounts: Array.from(stageMap.entries()).map(([name, count]) => ({ name, count })),
    deepInsightItems,
  };
}


