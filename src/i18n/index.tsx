import React, { createContext, useContext, useMemo } from 'react';
import type { Locale } from '../types/acp';

export interface I18nValue {
  locale: Locale;
  isZh: boolean;
  /** Returns `zh` when Chinese UI is active, otherwise `en` (preserves exact English copy). */
  tr: (en: string, zh: string) => string;
}

const LocaleContext = createContext<I18nValue>({
  locale: 'en',
  isZh: false,
  tr: (en) => en,
});

export const LocaleProvider: React.FC<{ locale: Locale; children: React.ReactNode }> = ({
  locale,
  children,
}) => {
  const value = useMemo<I18nValue>(
    () => ({
      locale,
      isZh: locale === 'zh',
      tr: (en, zh) => (locale === 'zh' ? zh : en),
    }),
    [locale],
  );
  return <LocaleContext.Provider value={value}>{children}</LocaleContext.Provider>;
};

export function useI18n(): I18nValue {
  return useContext(LocaleContext);
}

/**
 * Localizes built-in TUI & ACP command descriptions for Chinese mode while
 * keeping user-installed skill descriptions intact.
 */
const COMMAND_DESC_ZH: Record<string, string> = {
  model: '切换当前模型（/model 或 /model <名称>）',
  effort: '设置思考深度（/effort low|medium|high|extra）',
  mode: '切换执行模式（/mode default|accept-edits|auto|plan）',
  new: '在当前工作区新建一段对话',
  clear: '清空当前对话记录并重新开始',
  resume: '打开历史会话选择器以恢复过往对话',
  fork: '将当前会话分叉为独立分支',
  git: '打开 Git 工作台（差异、暂存、提交、日志、分支、贮藏）',
  diff: '打开交互式 Git 差异与改动文件面板',
  context: '查看上下文窗口占用与缓存命中率',
  usage: '查看 Antigravity 账户配额与重置倒计时',
  workspace: '通过访达添加工作区，或执行 /workspace <路径>',
  settings: '打开 Antigravity 设置面板（⌘,）',
  config: '/settings 的别名 — 打开设置面板',
  permissions: '管理命令白名单、黑名单与受信任工作区',
  security: '查看沙箱、自动执行与跨工作区访问策略',
  fonts: '打开字体与外观设置（正文/代码字体、字号）',
  status: '查看后端版本、套餐等级、插件与配置路径',
  theme: '切换主题配色（/theme amber|paper|arasaka）',
  lang: '切换界面语言（/lang en|zh）',
  width: '设置对话栏宽度（/width 84ch|108ch|140ch|full）',
  crt: '开关 CRT 扫描线与终端点阵质感',
  fx: '切换动效等级（/fx full|calm|off）',
  boot: '重播终端开机自检动画',
  font: '在纯等宽终端与混排阅读字体间切换',
  scope: '打开右侧观测台与遥测栏',
  art: '切换右侧观测台的下一个动画',
  help: '查看键盘快捷键与 TUI 绑定说明',
  shortcuts: '打开键盘快捷键参考面板',
  plan: '修改文件前先制定严谨的实施计划',
  compact: '将当前对话历史压缩为精简检查点',
  goal: '持续自主执行直至完整验证目标达成',
  'grill-me': '通过简短结构化追问对齐设计取舍',
  boost: '多视角深度思考与严格验证',
  teamwork: '协调多个并行子智能体拆分处理任务',
  swarm: '协同蜂群团队（/swarm <目标> 或 /swarm board）',
  schedule: '设置定时巡检任务或一次性计时器',
};

export function localizeCommandDescription(name: string, fallback: string, locale: Locale): string {
  if (locale !== 'zh') return fallback;
  return COMMAND_DESC_ZH[name.toLowerCase()] ?? fallback;
}

export function formatRelativeTimeLocalized(iso: string | undefined, locale: Locale): string {
  if (!iso) return '';
  const ts = Date.parse(iso);
  if (Number.isNaN(ts)) return '';
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (locale === 'zh') {
    if (diffSec < 60) return '刚刚';
    const mins = Math.floor(diffSec / 60);
    if (mins < 60) return `${mins}分`;
    const hrs = Math.floor(mins / 60);
    if (hrs < 24) return `${hrs}时`;
    const days = Math.floor(hrs / 24);
    if (days < 30) return `${days}天`;
    const months = Math.floor(days / 30);
    return `${months}月`;
  }
  if (diffSec < 60) return 'now';
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins}m`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h`;
  const days = Math.floor(hrs / 24);
  if (days < 30) return `${days}d`;
  const months = Math.floor(days / 30);
  return `${months}mo`;
}

export function formatQuotaAgeLocalized(fetchedAt: string | undefined, nowMs: number, locale: Locale): string | null {
  if (!fetchedAt) return null;
  const ts = Date.parse(fetchedAt);
  if (Number.isNaN(ts)) return null;
  const diffSec = Math.max(0, Math.floor((nowMs - ts) / 1000));
  if (locale === 'zh') {
    if (diffSec < 5) return '刚刚';
    if (diffSec < 60) return `${diffSec}秒前`;
    const mins = Math.floor(diffSec / 60);
    if (mins < 60) return `${mins}分钟前`;
    const hrs = Math.floor(mins / 60);
    return `${hrs}小时前`;
  }
  if (diffSec < 5) return 'just now';
  if (diffSec < 60) return `${diffSec}s ago`;
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  return `${hrs}h ago`;
}
