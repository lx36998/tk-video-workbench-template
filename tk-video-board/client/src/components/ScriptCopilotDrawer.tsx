import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Check,
  Copy,
  Loader2,
  Save,
  Send,
  Sparkles,
  Wand2,
  X,
} from 'lucide-react';
import {
  DEVICE_PRESETS,
  PHOTOGRAPHER_OPTIONS,
  PRODUCT_CATEGORIES,
  type ScriptRecord,
  type VideoRecord,
} from '@shared/api.interface';
import {
  createSingleScriptRecord,
  createTaskRecord,
  dispatchFeishuCard,
  runScriptCopilotAI,
} from '@client/src/api/bitableBoard';
import {
  generateFolderName,
  parseScriptCopyBlocks,
  scanBannedWords,
} from '@client/src/utils/bitableParser';

export interface ScriptCopilotDrawerProps {
  open: boolean;
  initialTab: 'copilot' | 'dispatch';
  video: VideoRecord | null;
  script: ScriptRecord | null;
  onClose: () => void;
  onSaved: (preferVideoId?: string) => Promise<void>;
}

const PRESET_COPILOT_INSTRUCTIONS: ReadonlyArray<{ label: string; prompt: string }> = [
  {
    label: '15秒极速版',
    prompt: '将整条脚本压缩为15秒极速转化版：保留前3秒强视觉钩子+实证画面+明确CTA，删去冗余铺垫，句式更短更有节奏感。',
  },
  {
    label: '宽脚/胖脚男性视角',
    prompt: '改写为宽脚/高足背男性自述采购与日常通勤视角，口播语气更直接务实，避免过度修饰，保留对应英文原声证明。',
  },
  {
    label: '不露脸POV手机极简',
    prompt: '改写为全程第一人称低机位POV俯拍或手部/脚部特写示范，完全不露脸、单人用一台手机10分钟内即可完成拍摄。',
  },
  {
    label: '补足半码选码防退货',
    prompt: '在痛点/信任证明与CTA前明确补充半码取舍建议及选码提示，主动化解尺码纠结与退货顾虑，严禁出现任何平台违规词。',
  },
  {
    label: '雨天/职场久站强场景',
    prompt: '强化雨天湿滑防滑或医院/餐饮12小时久站场景(CEP)开场代入感，将卖点紧扣防累与透气实测画面。',
  },
];

const CHAT_ID_STORAGE_KEY = 'tk_board_dispatch_chat_id';

export const ScriptCopilotDrawer: React.FC<ScriptCopilotDrawerProps> = ({
  open,
  initialTab,
  video,
  script,
  onClose,
  onSaved,
}) => {
  const [activeTab, setActiveTab] = useState<'copilot' | 'dispatch'>(initialTab);

  // Tab 1: AI 定向微调状态
  const [instruction, setInstruction] = useState<string>(
    PRESET_COPILOT_INSTRUCTIONS[0].prompt,
  );
  const [copilotLoading, setCopilotLoading] = useState<boolean>(false);
  const [streamHint, setStreamHint] = useState<string>('');
  const [copilotError, setCopilotError] = useState<string>('');
  const [copilotResult, setCopilotResult] = useState<{
    summaryNote: string;
    strategyAndProps: string;
    hookAndCaption: string;
    fullStoryboard: string;
  } | null>(null);
  const [savingScript, setSavingScript] = useState<boolean>(false);
  const [savedScriptMsg, setSavedScriptMsg] = useState<string>('');
  const [copiedDraft, setCopiedDraft] = useState<boolean>(false);

  // Tab 2: 一键飞书派单状态
  const [taskCode, setTaskCode] = useState<string>('');
  const [photographer, setPhotographer] = useState<string>(PHOTOGRAPHER_OPTIONS[1]);
  const [customPhotographer, setCustomPhotographer] = useState<string>('');
  const [device, setDevice] = useState<string>(DEVICE_PRESETS[0]);
  const [publishAccount, setPublishAccount] = useState<string>('@主测号');
  const [folderName, setFolderName] = useState<string>('');
  const [chatId, setChatId] = useState<string>(() => {
    try {
      return window.localStorage.getItem(CHAT_ID_STORAGE_KEY) || '';
    } catch {
      return '';
    }
  });
  const [dispatchLoading, setDispatchLoading] = useState<boolean>(false);
  const [dispatchError, setDispatchError] = useState<string>('');
  const [dispatchSuccess, setDispatchSuccess] = useState<string>('');

  const resolvedSpu = useMemo(
    () => video?.productSpu || video?.productCategory || PRODUCT_CATEGORIES[0],
    [video],
  );

  const effectivePhotographer =
    customPhotographer.trim() || photographer || '待分配';

  useEffect(() => {
    if (!open) return;
    setActiveTab(initialTab);
    setCopilotError('');
    setSavedScriptMsg('');
    setDispatchError('');
    setDispatchSuccess('');

    const suffix = String(Date.now()).slice(-4);
    const vCode = video?.videoCode || 'TK';
    setTaskCode(`派单-${vCode}-${suffix}`);
    setFolderName(
      generateFolderName(resolvedSpu, publishAccount || '1', device),
    );
  }, [open, initialTab, script?.id, video?.id, video?.videoCode, resolvedSpu]);

  const draftBannedWords = useMemo(() => {
    if (!copilotResult) return [];
    return scanBannedWords(
      `${copilotResult.summaryNote}\n${copilotResult.hookAndCaption}\n${copilotResult.fullStoryboard}`,
    );
  }, [copilotResult]);

  if (!open || !script) return null;

  const handleRunCopilot = async (): Promise<void> => {
    if (!instruction.trim() || copilotLoading) return;
    setCopilotLoading(true);
    setCopilotError('');
    setSavedScriptMsg('');
    setStreamHint('正在连线 AI 定向微调脚本...');

    try {
      const videoInfo = video
        ? `#${video.videoCode}｜${video.title}｜品类：${video.productCategory}｜SPU：${video.productSpu}`
        : `脚本：${script.title}`;
      const res = await runScriptCopilotAI(
        {
          videoInfo,
          originalScript: script,
          instruction: instruction.trim(),
        },
        (acc) => {
          setStreamHint(`AI 生成中（已输出 ${acc.length} 字符）...`);
        },
      );
      setCopilotResult(res);
      setStreamHint('');
    } catch (err) {
      setCopilotError(err instanceof Error ? err.message : 'AI 微调失败，请重试');
      setStreamHint('');
    } finally {
      setCopilotLoading(false);
    }
  };

  const handleCopyCopilot = async (): Promise<void> => {
    if (!copilotResult) return;
    const text = [
      `【微调说明】\n${copilotResult.summaryNote}`,
      `【花字与发布简介】\n${copilotResult.hookAndCaption}`,
      `【骨架6段完整分镜】\n${copilotResult.fullStoryboard}`,
      `【场地机位与道具】\n${copilotResult.strategyAndProps}`,
    ].join('\n\n');
    try {
      await navigator.clipboard.writeText(text);
      setCopiedDraft(true);
      window.setTimeout(() => setCopiedDraft(false), 1800);
    } catch {
      // ignore clipboard errors
    }
  };

  const handleSaveAsNewScript = async (): Promise<void> => {
    if (!copilotResult || savingScript) return;
    setSavingScript(true);
    setCopilotError('');
    try {
      const newTitle = `${script.title.slice(0, 62)}（AI微调）`;
      await createSingleScriptRecord(
        {
          title: newTitle,
          angleType: script.angleType || '①结构平移版',
          difficulty: script.difficulty || '🟢入门（不露脸·单人手机可拍）',
          strategy:
            copilotResult.summaryNote ||
            `${script.strategy}\n[AI微调指令] ${instruction.slice(0, 120)}`,
          hookAndCaption: copilotResult.hookAndCaption || script.hookAndCaption,
          fullStoryboard: copilotResult.fullStoryboard || script.fullStoryboard,
          locationAndProps:
            copilotResult.strategyAndProps || script.locationAndProps,
        },
        video?.id,
      );
      setSavedScriptMsg('已另存为 03 表新脚本并刷新看板！');
      await onSaved(video?.id);
    } catch (err) {
      setCopilotError(err instanceof Error ? err.message : '保存 03 表脚本失败');
    } finally {
      setSavingScript(false);
    }
  };

  const handleDispatch = async (): Promise<void> => {
    if (dispatchLoading) return;
    setDispatchLoading(true);
    setDispatchError('');
    setDispatchSuccess('');

    try {
      const cleanChatId = chatId.trim();
      try {
        if (cleanChatId) {
          window.localStorage.setItem(CHAT_ID_STORAGE_KEY, cleanChatId);
        } else {
          window.localStorage.removeItem(CHAT_ID_STORAGE_KEY);
        }
      } catch {
        // ignore storage errors
      }

      const copyBlocks = parseScriptCopyBlocks(script);
      const hookText =
        copyBlocks.headline || script.hookAndCaption.split('\n')[0] || script.title;
      const cleanTitle = taskCode.trim() || `派单-${video?.videoCode || 'TK'}`;
      const remakeTitle = (copyBlocks.headline || script.title).slice(0, 80);

      const noteParts: string[] = [`[SCRIPT:${script.id}|${script.title}]`];
      if (video) {
        noteParts.push(`[VIDEO:${video.id}|${video.videoCode}]`);
      }
      if (script.strategy) {
        noteParts.push(`策略：${script.strategy.slice(0, 180)}`);
      }

      await createTaskRecord({
        任务编号与成片名称: cleanTitle,
        仿拍视频标题: remakeTitle,
        产品品类: video?.productCategory || PRODUCT_CATEGORIES[0],
        '产品款(SPU)': resolvedSpu,
        发布账号: publishAccount.trim(),
        文件夹命名: folderName.trim() || generateFolderName(resolvedSpu, publishAccount, device),
        作者: effectivePhotographer,
        制作状态: '⚪待领单',
        实际发布日期: Date.now(),
        拍摄与数据复盘结论: noteParts.join('｜'),
      });

      const dispatchRes = await dispatchFeishuCard({
        taskTitle: cleanTitle,
        photographer: effectivePhotographer,
        spu: resolvedSpu,
        folderName: folderName.trim(),
        scriptTitle: script.title,
        hookText: hookText.slice(0, 160),
        boardUrl: `${window.location.origin}/production/stats`,
        chatId: cleanChatId || undefined,
      });

      const briefSummary = [
        `[TK 仿拍派单] ${cleanTitle}`,
        `执行人：${effectivePhotographer}｜SPU：${resolvedSpu}｜文件夹：${folderName}`,
        `选用脚本：${script.title}`,
        `首帧钩子：${hookText.slice(0, 120)}`,
        `工作台领单：${window.location.origin}/production/stats`,
      ].join('\n');

      try {
        await navigator.clipboard.writeText(briefSummary);
      } catch {
        // ignore clipboard error
      }

      const modeHint =
        dispatchRes.mode === 'feishu_im'
          ? '已写入 04 统计表并直推飞书群交互派单卡！'
          : '已写入 04 统计表（将由飞书底座 WK-3 工作流自动推送派单通知），派单摘要已复制到剪贴板。';
      setDispatchSuccess(`${modeHint}${dispatchRes.message ? `（${dispatchRes.message}）` : ''}`);
      await onSaved(video?.id);
    } catch (err) {
      setDispatchError(err instanceof Error ? err.message : '派单失败，请检查网络或权限');
    } finally {
      setDispatchLoading(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-black/45"
      onClick={onClose}
    >
      <div
        className="flex h-full w-full max-w-2xl flex-col bg-white shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-[#ECEEF2] px-5 py-4">
          <div className="min-w-0">
            <h2 className="truncate text-base font-bold text-[#1F2329]">
              脚本副驾驶与飞书派单 · {script.title}
            </h2>
            <p className="mt-0.5 truncate text-xs text-[#646A73]">
              当前版本：{script.angleType} · 难度：{script.difficulty}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Tabs */}
        <div className="flex gap-2 border-b border-[#F0F1F5] bg-[#FAFBFD] px-5 py-2.5">
          <button
            type="button"
            onClick={() => setActiveTab('copilot')}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-semibold transition-colors ${
              activeTab === 'copilot'
                ? 'bg-[#FF5E3A] text-white shadow-xs'
                : 'border border-[#E5E7EB] bg-white text-[#4E5969] hover:text-[#1F2329]'
            }`}
          >
            <Wand2 className="h-3.5 w-3.5" />
            AI 定向微调脚本
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('dispatch')}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-semibold transition-colors ${
              activeTab === 'dispatch'
                ? 'bg-[#173F33] text-white shadow-xs'
                : 'border border-[#E5E7EB] bg-white text-[#4E5969] hover:text-[#1F2329]'
            }`}
          >
            <Send className="h-3.5 w-3.5" />
            一键建单 &amp; 飞书派单
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5">
          {activeTab === 'copilot' ? (
            <div className="space-y-4">
              <div>
                <div className="mb-2 text-xs font-bold text-[#1F2329]">
                  1. 快捷改写场景（点击一键填入）
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {PRESET_COPILOT_INSTRUCTIONS.map((item) => (
                    <button
                      key={item.label}
                      type="button"
                      onClick={() => setInstruction(item.prompt)}
                      className={`rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors ${
                        instruction === item.prompt
                          ? 'border-[#FF5E3A] bg-[#FFF2EE] text-[#FF5E3A]'
                          : 'border-[#E5E7EB] bg-white text-[#4E5969] hover:border-[#FF5E3A]/60 hover:text-[#FF5E3A]'
                      }`}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label className="mb-1.5 block text-xs font-bold text-[#1F2329]">
                  2. 自定义微调指令
                </label>
                <textarea
                  value={instruction}
                  onChange={(e) => setInstruction(e.target.value)}
                  rows={3}
                  placeholder="输入改写要求，例如：把开场改成玄关穿脱拖鞋对比，英文口播语速加快并强调不勒脚趾..."
                  className="w-full rounded-xl border border-[#E5E7EB] p-3 text-xs leading-relaxed text-[#1F2329] outline-none focus:border-[#FF5E3A]"
                />
                <div className="mt-2.5 flex items-center justify-between gap-2">
                  <span className="text-[11px] text-[#86909C]">
                    自动沿用原脚本的评论原声与合规词保护
                  </span>
                  <button
                    type="button"
                    disabled={copilotLoading || !instruction.trim()}
                    onClick={() => void handleRunCopilot()}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#FF5E3A] px-4 py-2 text-xs font-semibold text-white hover:bg-[#E84D2B] disabled:opacity-50"
                  >
                    {copilotLoading ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Sparkles className="h-3.5 w-3.5" />
                    )}
                    {copilotLoading ? 'AI 改写中...' : '生成定向微调版本'}
                  </button>
                </div>
              </div>

              {streamHint ? (
                <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
                  {streamHint}
                </div>
              ) : null}

              {copilotError ? (
                <div className="flex items-center gap-1.5 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
                  <AlertCircle className="h-4 w-4 shrink-0" />
                  <span>{copilotError}</span>
                </div>
              ) : null}

              {savedScriptMsg ? (
                <div className="flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-700">
                  <Check className="h-4 w-4 shrink-0" />
                  <span>{savedScriptMsg}</span>
                </div>
              ) : null}

              {copilotResult ? (
                <div className="space-y-3 rounded-xl border border-[#ECEEF2] bg-[#FAFBFD] p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-bold text-[#173F33]">AI 微调输出预览</span>
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => void handleCopyCopilot()}
                        className="inline-flex items-center gap-1 rounded-lg border border-[#E5E7EB] bg-white px-2.5 py-1 text-xs font-medium text-[#1F2329] hover:border-[#FF5E3A]"
                      >
                        {copiedDraft ? (
                          <Check className="h-3.5 w-3.5 text-emerald-600" />
                        ) : (
                          <Copy className="h-3.5 w-3.5" />
                        )}
                        {copiedDraft ? '已复制全文' : '复制微调稿'}
                      </button>
                      <button
                        type="button"
                        disabled={savingScript}
                        onClick={() => void handleSaveAsNewScript()}
                        className="inline-flex items-center gap-1 rounded-lg bg-[#173F33] px-3 py-1 text-xs font-semibold text-white hover:bg-[#1E4F40] disabled:opacity-50"
                      >
                        {savingScript ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Save className="h-3.5 w-3.5" />
                        )}
                        另存为 03 表新脚本
                      </button>
                    </div>
                  </div>

                  {draftBannedWords.length > 0 ? (
                    <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-1.5 text-[11px] font-medium text-rose-700">
                      提示：检测到待修改高风险词汇（{draftBannedWords.join('、')}），保存时系统将自动脱敏处理。
                    </div>
                  ) : null}

                  <div className="space-y-2.5 text-xs leading-relaxed text-[#4E5969]">
                    <div className="rounded-lg bg-white p-3">
                      <div className="mb-1 font-bold text-[#1F2329]">微调改动说明</div>
                      <pre className="whitespace-pre-wrap font-sans">{copilotResult.summaryNote}</pre>
                    </div>
                    <div className="rounded-lg bg-white p-3">
                      <div className="mb-1 font-bold text-[#1F2329]">花字与发布简介话题</div>
                      <pre className="whitespace-pre-wrap font-sans">{copilotResult.hookAndCaption}</pre>
                    </div>
                    <div className="rounded-lg bg-white p-3">
                      <div className="mb-1 font-bold text-[#1F2329]">骨架 6 段分镜脚本</div>
                      <pre className="whitespace-pre-wrap font-sans">{copilotResult.fullStoryboard}</pre>
                    </div>
                    {copilotResult.strategyAndProps ? (
                      <div className="rounded-lg bg-white p-3">
                        <div className="mb-1 font-bold text-[#1F2329]">场地机位与道具清单</div>
                        <pre className="whitespace-pre-wrap font-sans">{copilotResult.strategyAndProps}</pre>
                      </div>
                    ) : null}
                  </div>
                </div>
              ) : null}
            </div>
          ) : (
            <div className="space-y-4">
              <div className="rounded-xl border border-[#DCE6DF] bg-[#F5F9F6] p-3 text-xs text-[#173F33]">
                将在飞书 <strong>04 仿写内容统计表</strong> 创建状态为「⚪待领单」的执行记录（自动绑定当前脚本与对标原片），并触发飞书工作流/群消息派单。
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-bold text-[#1F2329]">
                    任务编号与成片名称
                  </label>
                  <input
                    type="text"
                    value={taskCode}
                    onChange={(e) => setTaskCode(e.target.value)}
                    className="w-full rounded-lg border border-[#E5E7EB] px-3 py-1.5 text-xs outline-none focus:border-[#FF5E3A]"
                  />
                </div>

                <div>
                  <label className="mb-1 block text-xs font-bold text-[#1F2329]">
                    摄影 / 剪辑执行人
                  </label>
                  <select
                    value={photographer}
                    onChange={(e) => setPhotographer(e.target.value)}
                    className="w-full rounded-lg border border-[#E5E7EB] px-3 py-1.5 text-xs outline-none focus:border-[#FF5E3A]"
                  >
                    {PHOTOGRAPHER_OPTIONS.map((p) => (
                      <option key={p} value={p}>
                        {p}
                      </option>
                    ))}
                  </select>
                  <input
                    type="text"
                    value={customPhotographer}
                    onChange={(e) => setCustomPhotographer(e.target.value)}
                    placeholder="或直接输入具体人名（优先使用此项）"
                    className="mt-1.5 w-full rounded-lg border border-[#E5E7EB] px-3 py-1 text-[11px] outline-none focus:border-[#FF5E3A]"
                  />
                </div>

                <div>
                  <label className="mb-1 block text-xs font-bold text-[#1F2329]">拍摄设备</label>
                  <select
                    value={device}
                    onChange={(e) => {
                      const nextDev = e.target.value;
                      setDevice(nextDev);
                      setFolderName(generateFolderName(resolvedSpu, publishAccount || '1', nextDev));
                    }}
                    className="w-full rounded-lg border border-[#E5E7EB] px-3 py-1.5 text-xs outline-none focus:border-[#FF5E3A]"
                  >
                    {DEVICE_PRESETS.map((d) => (
                      <option key={d} value={d}>
                        {d}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="mb-1 block text-xs font-bold text-[#1F2329]">拟发布账号</label>
                  <input
                    type="text"
                    value={publishAccount}
                    onChange={(e) => {
                      const nextAcct = e.target.value;
                      setPublishAccount(nextAcct);
                      setFolderName(generateFolderName(resolvedSpu, nextAcct || '1', device));
                    }}
                    className="w-full rounded-lg border border-[#E5E7EB] px-3 py-1.5 text-xs outline-none focus:border-[#FF5E3A]"
                  />
                </div>

                <div className="sm:col-span-2">
                  <label className="mb-1 block text-xs font-bold text-[#1F2329]">
                    素材文件夹命名（自动按规范生成，可微调）
                  </label>
                  <input
                    type="text"
                    value={folderName}
                    onChange={(e) => setFolderName(e.target.value)}
                    className="w-full rounded-lg border border-[#E5E7EB] px-3 py-1.5 font-mono text-xs outline-none focus:border-[#FF5E3A]"
                  />
                </div>

                <div className="sm:col-span-2">
                  <label className="mb-1 block text-xs font-bold text-[#1F2329]">
                    目标飞书群 Chat ID（可选，自动记忆上次输入）
                  </label>
                  <input
                    type="text"
                    value={chatId}
                    onChange={(e) => setChatId(e.target.value)}
                    placeholder="例如 oc_xxxxxxxxxxxxxxxx（留空则仅建单并由飞书 WK-3 工作流自动推派单通知）"
                    className="w-full rounded-lg border border-[#E5E7EB] px-3 py-1.5 font-mono text-xs outline-none focus:border-[#FF5E3A]"
                  />
                </div>
              </div>

              {dispatchError ? (
                <div className="flex items-center gap-1.5 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
                  <AlertCircle className="h-4 w-4 shrink-0" />
                  <span>{dispatchError}</span>
                </div>
              ) : null}

              {dispatchSuccess ? (
                <div className="flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-700">
                  <Check className="h-4 w-4 shrink-0" />
                  <span>{dispatchSuccess}</span>
                </div>
              ) : null}

              <div className="flex justify-end pt-2">
                <button
                  type="button"
                  disabled={dispatchLoading}
                  onClick={() => void handleDispatch()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#173F33] px-5 py-2 text-xs font-semibold text-white hover:bg-[#1E4F40] disabled:opacity-50"
                >
                  {dispatchLoading ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Send className="h-3.5 w-3.5" />
                  )}
                  {dispatchLoading ? '正在建单并派发...' : '确认建单并推送飞书派单'}
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
