import React from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';

interface MarkdownBlockProps {
  content: string;
  emptyText?: string;
  className?: string;
}

const CITATION_REGEX = /(?:\[But混合评\]\s*)?【\[([^\]]+)\]\s*[：:]\s*([^】]+)】/g;
// 仅对明确的字段标签分行；不拆 URL、英文原声、Markdown 表格列或已有编号。
const DENSE_CLAUSE_BREAK_REGEX = /(?:\s+|[；;｜]\s*)(?=(?:\*{0,2})(?:角色|职业|经验|身体|偏好|需求|关注点|关注|行为|购买对象|对象|购买经历|实证标签|性别\/年龄|CEP|触发情境|外显情绪|情绪|结论|待验证假设|最小补证|骨|肉\/4T|肉|皮|EN|中|画面|文案|镜头|场地|机位|道具)(?:\*{0,2})[：:])/g;
const TAG_BREAK_REGEX = /(?<=\S)(?:\s+|[；;｜]\s*)(?=【(?:结论|待验证假设|最小补证|保留爆点|修复不足|首帧大字|发布简介|可复用模板|拍法|停机说明|入选依据)[^】]*】)/g;
const CIRCLED_BREAK_REGEX = /(?<=\S)(?:\s*[；;｜]\s*|\s+)(?=[①②③④⑤⑥⑦⑧⑨⑩])/g;
const PAREN_NUM_BREAK_REGEX = /(?<=\S)(?:\s*[；;]\s*|\s+)(?=[1-9]\)\s?)/g;

/**
 * 将 `场地：...｜机位：...｜道具：...` 或 `【保留爆点】...；【修复不足】...` 一类结构化文本转为带 ①②③ 序号的逐行文本。
 * 内置历史损坏清洗：自动剔除 `① \n②` / `• \n•` / `④ .` 等空编号或纯符号碎片。
 */
export function formatStructuredFieldText(raw: string): string {
  const normalized = (raw || '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .trim();
  if (!normalized) return '';
  const split = normalized
    .replace(/\s*[｜|]\s*/g, '\n')
    .replace(
      /(?<!^)(?<![\n①②③④⑤⑥])\s*(?:[；;]\s*|\s+)(?=(?:(?:实拍场地(?:与光线)?|场地|机位架设(?:（按镜号分工）)?|机位|必备道具(?:清单)?(?:（件数\+用途）)?|道具)\s*[：:]|【(?:保留爆点|修复不足)))/g,
      '\n',
    )
    .split('\n')
    .map((ln) => {
      let s = ln.trim();
      for (;;) {
        const next = s.replace(/^(?:[①②③④⑤⑥⑦⑧⑨⑩]|[•·\-*]+|\d+[.)、])\s*/, '').trim();
        if (next === s) break;
        s = next;
      }
      return s.replace(/^[；;。.·•\s]+|[；;。.·•\s]+$/g, '');
    })
    .filter((ln) => ln.length > 0 && !/^[①②③④⑤⑥⑦⑧⑨⑩•·.\-\s]+$/.test(ln));
  if (split.length === 0) return '';
  if (split.length === 1) return split[0];
  const marks = ['①', '②', '③', '④', '⑤', '⑥'];
  return split.map((ln, i) => `${marks[i] ?? '•'} ${ln}`).join('\n');
}

export const PropsChecklistCard: React.FC<{ content: string; emptyText?: string }> = ({
  content,
  emptyText = '日常室内/客厅自然光竖屏',
}) => {
  const formatted = formatStructuredFieldText(content) || emptyText;
  const rows: { tag: string; body: string }[] = [];
  for (const raw of formatted.split('\n').map((s) => s.trim()).filter(Boolean)) {
    const noMark = raw.replace(/^[①②③④⑤⑥•]\s*/, '').trim();
    const colonIdx = noMark.search(/[：:]/);
    if (colonIdx > 0 && colonIdx <= 34) {
      const rawLabel = noMark.slice(0, colonIdx).trim();
      const body = noMark.slice(colonIdx + 1).trim();
      let shortTag: string | null = null;
      if (rawLabel.includes('搭景') || rawLabel.includes('去中化')) shortTag = '中国大搭景';
      else if (rawLabel.includes('场地')) shortTag = '实拍场地';
      else if (rawLabel.includes('机位')) shortTag = '手机机位';
      else if (rawLabel.includes('道具')) shortTag = '必备道具';
      else if (/BGM|声音|配音|音效|CapCut/i.test(rawLabel)) shortTag = 'BGM与声音';

      if (shortTag) {
        const existing = rows.find((r) => r.tag === shortTag);
        if (existing) {
          existing.body = existing.body ? `${existing.body}\n${noMark}` : noMark;
        } else {
          rows.push({ tag: shortTag, body });
        }
        continue;
      }
    }
    if (rows.length > 0) {
      rows[rows.length - 1].body = `${rows[rows.length - 1].body}\n${noMark}`;
    } else {
      rows.push({ tag: '拍摄要求', body: noMark });
    }
  }

  return (
    <div className="space-y-2">
      {rows.map((row, idx) => {
        const items = row.body
          .split(/\s*；\s*|\n+/)
          .map((s) => s.trim())
          .filter(Boolean);
        return (
          <div
            key={`${row.tag}-${idx}`}
            className="flex flex-col gap-1 rounded-lg border border-amber-200/80 bg-white/85 px-3 py-2 sm:flex-row sm:items-start sm:gap-2.5"
          >
            <span className="inline-flex w-fit shrink-0 items-center rounded bg-amber-100 px-2 py-0.5 text-[11.5px] font-bold text-amber-900">
              {['①', '②', '③', '④'][idx] ?? '•'} {row.tag}
            </span>
            {items.length <= 1 ? (
              <span className="whitespace-pre-line text-[13.5px] leading-relaxed text-amber-950">
                {row.body}
              </span>
            ) : (
              <ul className="space-y-0.5 text-[13.5px] leading-relaxed text-amber-950">
                {items.map((item, i) => (
                  <li key={i} className="flex items-start gap-1.5">
                    <span className="mt-[7px] h-1.5 w-1.5 shrink-0 rounded-full bg-amber-500/80" />
                    <span>{item}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        );
      })}
    </div>
  );
};

function parseBilingualCitation(body: string): { en: string; zh: string } | null {
  const asciiSemi = body.indexOf(';');
  const fullSemi = body.indexOf('；');
  const sepIdx =
    asciiSemi !== -1 && fullSemi !== -1
      ? Math.min(asciiSemi, fullSemi)
      : asciiSemi !== -1
        ? asciiSemi
        : fullSemi;
  if (sepIdx === -1) return null;
  const en = body.slice(0, sepIdx).trim();
  const zh = body.slice(sepIdx + 1).trim();
  if (!en && !zh) return null;
  return { en, zh };
}

function renderTextSegments(raw: string, keyPrefix: string, breakDenseClauses: boolean): React.ReactNode {
  const normalized = raw.replace(/<br\s*\/?>/gi, '\n').replace(/\u2028/g, '\n');
  const parts: React.ReactNode[] = [];
  let lastIndex = 0;
  let matchIdx = 0;
  CITATION_REGEX.lastIndex = 0;

  let m: RegExpExecArray | null;
  while ((m = CITATION_REGEX.exec(normalized)) !== null) {
    let before = normalized.slice(lastIndex, m.index);
    if (lastIndex > 0) {
      before = before.replace(/^[；;、•·\s]+/, '');
    }
    if (m.index > 0) {
      before = before.replace(/[；;、•·\s]+$/, (tail) => (tail.includes('\n') ? '' : tail.replace(/[；;•·]/g, '').trimEnd()));
    }
    if (before && !/^[；;、•·\s]+$/.test(before)) {
      parts.push(
        <React.Fragment key={`${keyPrefix}-pre-${matchIdx}`}>
          {renderPlainTextLines(before, `${keyPrefix}-pre-${matchIdx}`, breakDenseClauses)}
        </React.Fragment>,
      );
    }

    const fullMatch = m[0];
    const hasBut = fullMatch.startsWith('[But混合评]');
    const tag = m[1].trim();
    const payload = m[2].trim();
    const bilingual = parseBilingualCitation(payload);
    const isVoiceover = tag.includes('口播');

    parts.push(
      <span
        key={`${keyPrefix}-cit-${matchIdx}`}
        className="my-1.5 block rounded-md border border-[#DCE4DF] bg-[#F8FAF9] px-3 py-2 text-[13.5px] leading-relaxed"
      >
        <span className="mb-1 flex flex-wrap items-center gap-1.5">
          <span
            className={`inline-block rounded px-1.5 py-0.5 text-[11px] font-semibold ${
              isVoiceover ? 'bg-slate-200/80 text-slate-800' : 'bg-[#EBF3EE] text-[#173F33]'
            }`}
          >
            [{tag}]
          </span>
          {hasBut ? (
            <span className="inline-block rounded bg-amber-100 px-1.5 py-0.5 text-[11px] font-semibold text-amber-900">
              [But混合评]
            </span>
          ) : null}
        </span>
        {bilingual ? (
          <>
            <span className="block break-words text-[13px] leading-snug text-slate-500">
              EN: {bilingual.en}
            </span>
            <span className="mt-1 block break-words text-[14px] font-medium leading-snug text-slate-800">
              中: {bilingual.zh}
            </span>
          </>
        ) : (
          <span className="block break-words text-[14px] text-slate-700">{payload}</span>
        )}
      </span>,
    );

    lastIndex = CITATION_REGEX.lastIndex;
    matchIdx += 1;
  }

  let after = normalized.slice(lastIndex);
  if (lastIndex > 0) {
    after = after.replace(/^[；;、•·\s]+/, '');
  }
  if (after && !(lastIndex > 0 && /^[；;、•·\s]+$/.test(after))) {
    parts.push(
      <React.Fragment key={`${keyPrefix}-post`}>
        {renderPlainTextLines(after, `${keyPrefix}-post`, breakDenseClauses)}
      </React.Fragment>,
    );
  }

  return parts.length > 0 ? parts : null;
}

function renderPlainTextLines(text: string, keyPrefix: string, breakDenseClauses: boolean): React.ReactNode {
  const clauseFormatted = breakDenseClauses
    ? text
        .replace(DENSE_CLAUSE_BREAK_REGEX, '\n')
        .replace(TAG_BREAK_REGEX, '\n')
        .replace(CIRCLED_BREAK_REGEX, '\n')
        .replace(PAREN_NUM_BREAK_REGEX, '\n')
        .replace(/\n{2,}/g, '\n')
    : text;
  if (!clauseFormatted.includes('\n')) return clauseFormatted;
  const lines = clauseFormatted.split('\n');
  return lines.map((line, idx) => (
    <React.Fragment key={`${keyPrefix}-ln-${idx}`}>
      {idx > 0 ? <br /> : null}
      {line}
    </React.Fragment>
  ));
}

export const CitationAwareText: React.FC<{
  text: string;
  className?: string;
  breakDenseClauses?: boolean;
}> = ({ text, className = '', breakDenseClauses = true }) => (
  <span className={`block break-words leading-relaxed ${className}`}>
    {renderTextSegments(text, 'cat', breakDenseClauses)}
  </span>
);

function transformNodeChildren(
  node: React.ReactNode,
  keyPrefix = 'n',
  breakDenseClauses = false,
): React.ReactNode {
  return React.Children.map(node, (child, idx) => {
    if (typeof child === 'string') {
      return renderTextSegments(child, `${keyPrefix}-${idx}`, breakDenseClauses);
    }
    if (React.isValidElement<{ children?: React.ReactNode }>(child) && child.props?.children) {
      return React.cloneElement(
        child,
        undefined,
        transformNodeChildren(child.props.children, `${keyPrefix}-${idx}`, breakDenseClauses),
      );
    }
    return child;
  });
}

export const MarkdownBlock: React.FC<MarkdownBlockProps> = ({
  content,
  emptyText = '暂无填写内容',
  className = '',
}) => {
  const trimmed = content.trim();
  if (!trimmed) {
    return (
      <div className="rounded-lg border border-dashed border-slate-200 bg-slate-50/70 px-4 py-3 text-sm text-slate-400">
        {emptyText}
      </div>
    );
  }

  const normalized = trimmed.replace(/<br\s*\/?>/gi, '\u2028');

  return (
    <div className={`text-[15px] leading-7 text-slate-700 ${className}`}>
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          h1: ({ children }) => (
            <h3 className="mb-2 mt-3 text-[17px] font-semibold text-slate-900">
              {transformNodeChildren(children, 'h1')}
            </h3>
          ),
          h2: ({ children }) => (
            <h4 className="mb-2 mt-3 text-[15px] font-semibold text-slate-900">
              {transformNodeChildren(children, 'h2')}
            </h4>
          ),
          h3: ({ children }) => (
            <h5 className="mb-1.5 mt-2.5 text-sm font-semibold text-slate-800">
              {transformNodeChildren(children, 'h3')}
            </h5>
          ),
          p: ({ children }) => (
            <p className="mb-2 whitespace-pre-wrap break-words last:mb-0">
              {transformNodeChildren(children, 'p')}
            </p>
          ),
          ul: ({ children }) => (
            <ul className="mb-2 list-disc space-y-1 pl-5 last:mb-0">{children}</ul>
          ),
          ol: ({ children }) => (
            <ol className="mb-2 list-decimal space-y-1 pl-5 last:mb-0">{children}</ol>
          ),
          li: ({ children }) => (
            <li className="break-words">{transformNodeChildren(children, 'li')}</li>
          ),
          strong: ({ children }) => (
            <strong className="font-semibold text-slate-900">
              {transformNodeChildren(children, 'strong')}
            </strong>
          ),
          blockquote: ({ children }) => (
            <blockquote className="my-2 border-l-2 border-blue-400 bg-blue-50/50 py-1.5 pl-3 pr-2 text-slate-700">
              {children}
            </blockquote>
          ),
          code: ({ children }) => (
            <code className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[13px] text-slate-800">
              {children}
            </code>
          ),
          table: ({ children }) => (
            <div className="my-2.5 overflow-x-auto rounded-lg border border-slate-200">
              <table className="min-w-full border-collapse text-left text-[14px]">{children}</table>
            </div>
          ),
          thead: ({ children }) => <thead className="bg-slate-100/90 text-slate-700">{children}</thead>,
          tbody: ({ children }) => (
            <tbody className="divide-y divide-slate-200 bg-white">{children}</tbody>
          ),
          tr: ({ children }) => <tr className="hover:bg-slate-50/80">{children}</tr>,
          th: ({ children }) => (
            <th className="whitespace-nowrap px-3 py-2 font-semibold text-slate-800">
              {transformNodeChildren(children, 'th')}
            </th>
          ),
          td: ({ children }) => (
            <td className="align-top whitespace-pre-wrap break-words px-3 py-2.5 leading-relaxed text-slate-700">
              {transformNodeChildren(children, 'td', true)}
            </td>
          ),
          a: ({ href, children }) => {
            const safeHref = typeof href === 'string' && /^https?:\/\//.test(href) ? href : undefined;
            if (!safeHref) return <span>{children}</span>;
            return (
              <a
                href={safeHref}
                target="_blank"
                rel="noopener noreferrer"
                className="font-medium text-blue-600 underline decoration-blue-300 underline-offset-2 hover:text-blue-700"
              >
                {children}
              </a>
            );
          },
        }}
      >
        {normalized}
      </ReactMarkdown>
    </div>
  );
};
