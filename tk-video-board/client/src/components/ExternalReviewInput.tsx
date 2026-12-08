import React, { useMemo, useRef, useState } from 'react';
import { FileSpreadsheet, Loader2, Trash2, Upload, X } from 'lucide-react';
import {
  mergeExternalReviewsLines,
  parseReviewSpreadsheetFile,
  reformatParsedReviewSheet,
  type ParsedReviewSheet,
} from '@client/src/utils/reviewSpreadsheetParser';

interface ExternalReviewInputProps {
  manualText: string;
  onManualTextChange: (next: string) => void;
  uploadedSheets: ParsedReviewSheet[];
  onUploadedSheetsChange: React.Dispatch<React.SetStateAction<ParsedReviewSheet[]>>;
  title?: string;
  helperText?: string;
  placeholder?: string;
  rows?: number;
  disabled?: boolean;
  compact?: boolean;
}

export const ExternalReviewInput: React.FC<ExternalReviewInputProps> = ({
  manualText,
  onManualTextChange,
  uploadedSheets,
  onUploadedSheetsChange,
  title = '补充外部评价信源（支持直接粘贴 + 多格式表格上传，选填）',
  helperText = '两个入口可单独使用，也可同时叠加使用（如亚马逊中差评、Reddit、TikTok Shop、独立站评论表），系统将自动清洗并去重合并后传入 AI 分析与飞书看板。',
  placeholder = '可一行一条粘贴亚马逊中差评、Reddit/社群讨论、店铺退货原声…\n例如：\n[Amazon 2星] Looked cute but pinched my pinky toe after 10 minutes.\n[Reddit] Anyone with wide feet try these for hospital 12h shifts?',
  rows = 4,
  disabled = false,
  compact = false,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [parsing, setParsing] = useState(false);
  const [dragActive, setDragActive] = useState(false);
  const [uploadError, setUploadError] = useState('');

  const stats = useMemo(() => {
    const manualCount = manualText
      .split(/\r?\n/)
      .map((ln) => ln.trim())
      .filter(Boolean).length;
    const sheetCount = uploadedSheets.reduce((sum, s) => sum + s.formattedLines.length, 0);
    const mergedCount = mergeExternalReviewsLines(manualText, uploadedSheets).length;
    return { manualCount, sheetCount, mergedCount };
  }, [manualText, uploadedSheets]);

  const handleFiles = async (fileList: FileList | null): Promise<void> => {
    if (!fileList || fileList.length === 0 || disabled) return;
    setParsing(true);
    setUploadError('');

    const parsedList: ParsedReviewSheet[] = [];
    const errors: string[] = [];

    for (const file of Array.from(fileList)) {
      try {
        const parsed = await parseReviewSpreadsheetFile(file);
        parsedList.push(parsed);
      } catch (err) {
        errors.push(err instanceof Error ? err.message : `解析「${file.name}」失败`);
      }
    }

    if (parsedList.length > 0) {
      onUploadedSheetsChange((prev) => [...prev, ...parsedList]);
    }
    if (errors.length > 0) {
      setUploadError(errors.join('；'));
    }
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
    setParsing(false);
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>): void => {
    e.preventDefault();
    e.stopPropagation();
    setDragActive(false);
    void handleFiles(e.dataTransfer.files);
  };

  const handleUpdateColumn = (
    sheetId: string,
    patch: { selectedSheetIndex?: number; textCol?: number; ratingCol?: number; likesCol?: number },
  ): void => {
    onUploadedSheetsChange((prev) =>
      prev.map((sheet) => {
        if (sheet.id !== sheetId) return sheet;
        const { selectedSheetIndex, ...colPatch } = patch;
        return reformatParsedReviewSheet(sheet, {
          selectedSheetIndex,
          columnMap: colPatch,
        });
      }),
    );
  };

  const handleRemoveSheet = (sheetId: string): void => {
    onUploadedSheetsChange((prev) => prev.filter((s) => s.id !== sheetId));
  };

  return (
    <div className={compact ? 'space-y-2.5' : 'space-y-3'}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-[12px] font-semibold text-[#1D2129]">{title}</span>
        {stats.mergedCount > 0 ? (
          <span className="rounded-full border border-[#DCE6DF] bg-[#EFF5F1] px-2.5 py-0.5 text-[11px] font-medium text-[#173F33]">
            合计将传入 {stats.mergedCount} 条（粘贴 {stats.manualCount} + 表格 {stats.sheetCount}）
          </span>
        ) : null}
      </div>

      {helperText ? <p className="text-[11px] leading-relaxed text-[#64748B]">{helperText}</p> : null}

      <div className="grid grid-cols-1 gap-3 lg:grid-cols-12">
        {/* 入口 1：直接写入框 */}
        <div className="lg:col-span-7">
          <div className="mb-1 flex items-center justify-between text-[11px] font-medium text-[#4E5969]">
            <span>入口 A · 直接填入评价原文（一行一条）</span>
            {stats.manualCount > 0 ? (
              <span className="tabular-nums text-[#173F33]">{stats.manualCount} 条</span>
            ) : null}
          </div>
          <textarea
            value={manualText}
            onChange={(e) => onManualTextChange(e.target.value)}
            disabled={disabled}
            rows={rows}
            placeholder={placeholder}
            className="w-full rounded-xl border border-[#DCE0DC] bg-white px-3 py-2 text-[12px] leading-relaxed text-[#1D2129] focus:border-[#173F33] focus:outline-none disabled:opacity-60"
          />
        </div>

        {/* 入口 2：表格上传 */}
        <div className="lg:col-span-5">
          <div className="mb-1 flex items-center justify-between text-[11px] font-medium text-[#4E5969]">
            <span>入口 B · 表格批量上传（多渠道评论表）</span>
            {uploadedSheets.length > 0 ? (
              <button
                type="button"
                onClick={() => onUploadedSheetsChange([])}
                disabled={disabled}
                className="inline-flex items-center gap-0.5 text-[11px] text-rose-600 hover:text-rose-700"
              >
                <Trash2 className="h-3 w-3" />
                清空表格
              </button>
            ) : null}
          </div>

          <div
            onDragOver={(e) => {
              e.preventDefault();
              if (!disabled) setDragActive(true);
            }}
            onDragLeave={() => setDragActive(false)}
            onDrop={handleDrop}
            onClick={() => !disabled && fileInputRef.current?.click()}
            className={`flex min-h-[104px] cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed px-3 py-3 text-center transition-colors ${
              dragActive
                ? 'border-[#173F33] bg-[#E8F1EB]'
                : 'border-[#CBD5E1] bg-[#F8FAF9] hover:border-[#173F33]/60 hover:bg-[#EFF5F1]/60'
            } ${disabled ? 'cursor-not-allowed opacity-60' : ''}`}
          >
            <input
              ref={fileInputRef}
              type="file"
              accept=".xlsx,.csv,.tsv,.txt"
              multiple
              disabled={disabled}
              onChange={(e) => void handleFiles(e.target.files)}
              className="sr-only"
              aria-label="上传外部评论表格文件"
            />
            {parsing ? (
              <div className="flex items-center gap-1.5 text-[12px] font-medium text-[#173F33]">
                <Loader2 className="h-4 w-4 animate-spin" />
                正在解析表格列与评价数据...
              </div>
            ) : (
              <>
                <div className="flex items-center gap-1.5 text-[12px] font-semibold text-[#173F33]">
                  <Upload className="h-4 w-4" />
                  <span>点击上传或拖拽多个评论表格</span>
                </div>
                <p className="mt-1 text-[10.5px] leading-relaxed text-[#64748B]">
                  支持 <span className="font-semibold text-[#334155]">.xlsx / .csv / .tsv / .txt</span>
                  <br />
                  自动识别评论列、星级、赞数与作者
                </p>
              </>
            )}
          </div>
        </div>
      </div>

      {uploadError ? (
        <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-[11.5px] text-rose-700">
          {uploadError}
        </div>
      ) : null}

      {/* 已解析表格卡片列表 */}
      {uploadedSheets.length > 0 ? (
        <div className="space-y-2">
          {uploadedSheets.map((sheet) => (
            <div
              key={sheet.id}
              className="rounded-xl border border-[#DCE6DF] bg-[#F5F9F6] px-3 py-2.5 text-[11.5px]"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <FileSpreadsheet className="h-4 w-4 text-[#173F33]" />
                  <span className="font-semibold text-[#1D2129]">{sheet.fileName}</span>
                  <span className="rounded bg-white px-1.5 py-0.5 text-[10.5px] font-medium text-[#173F33] border border-[#DCE6DF]">
                    读取 {sheet.rawDataRowCount} 行 · 提取有效评论 {sheet.formattedLines.length} 条
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => handleRemoveSheet(sheet.id)}
                  disabled={disabled}
                  title="移除此表格"
                  className="rounded p-1 text-slate-500 hover:bg-white hover:text-rose-600"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>

              <div className="mt-2 flex flex-wrap items-center gap-2 text-[11px] text-[#4E5969]">
                {sheet.sheetNames.length > 1 ? (
                  <label className="inline-flex items-center gap-1">
                    <span>工作表:</span>
                    <select
                      value={sheet.selectedSheetIndex}
                      onChange={(e) =>
                        handleUpdateColumn(sheet.id, { selectedSheetIndex: Number(e.target.value) })
                      }
                      className="rounded border border-[#CBD5E1] bg-white px-1.5 py-0.5 text-[11px] text-[#1D2129]"
                    >
                      {sheet.sheetNames.map((sn, idx) => (
                        <option key={`${sn}-${idx}`} value={idx}>
                          {sn}
                        </option>
                      ))}
                    </select>
                  </label>
                ) : null}

                <label className="inline-flex items-center gap-1">
                  <span>评论正文列:</span>
                  <select
                    value={sheet.columnMap.textCol}
                    onChange={(e) =>
                      handleUpdateColumn(sheet.id, { textCol: Number(e.target.value) })
                    }
                    className="rounded border border-[#CBD5E1] bg-white px-1.5 py-0.5 text-[11px] text-[#1D2129]"
                  >
                    {sheet.headers.map((h, idx) => (
                      <option key={`${h}-${idx}`} value={idx}>
                        {h}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="inline-flex items-center gap-1">
                  <span>星级/评分列:</span>
                  <select
                    value={sheet.columnMap.ratingCol}
                    onChange={(e) =>
                      handleUpdateColumn(sheet.id, { ratingCol: Number(e.target.value) })
                    }
                    className="rounded border border-[#CBD5E1] bg-white px-1.5 py-0.5 text-[11px] text-[#1D2129]"
                  >
                    <option value={-1}>（未映射）</option>
                    {sheet.headers.map((h, idx) => (
                      <option key={`${h}-${idx}`} value={idx}>
                        {h}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="inline-flex items-center gap-1">
                  <span>赞/有用数列:</span>
                  <select
                    value={sheet.columnMap.likesCol}
                    onChange={(e) =>
                      handleUpdateColumn(sheet.id, { likesCol: Number(e.target.value) })
                    }
                    className="rounded border border-[#CBD5E1] bg-white px-1.5 py-0.5 text-[11px] text-[#1D2129]"
                  >
                    <option value={-1}>（未映射）</option>
                    {sheet.headers.map((h, idx) => (
                      <option key={`${h}-${idx}`} value={idx}>
                        {h}
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              {sheet.formattedLines.length > 0 ? (
                <div className="mt-2 rounded-lg border border-dashed border-[#CFE0D5] bg-white/85 px-2.5 py-1.5 text-[11px] text-slate-600 space-y-0.5">
                  <div className="text-[10px] font-semibold text-slate-400">
                    前 3 条抽取预览（将连同手动填入项一起提交分析）：
                  </div>
                  {sheet.formattedLines.slice(0, 3).map((ln, idx) => (
                    <div key={idx} className="truncate">
                      • {ln}
                    </div>
                  ))}
                </div>
              ) : (
                <div className="mt-2 text-[11px] text-amber-700">
                  当前所选「评论正文列」为空，请切换上方下拉列映射。
                </div>
              )}
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
};
