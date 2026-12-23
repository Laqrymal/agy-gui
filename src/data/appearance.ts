import type { AppearancePreferences, ConversationWidth, FontMode, Locale, ThemeId } from '../types/acp.js';

export const THEMES: ThemeId[] = ['obsidian-amber', 'chalkboard-light', 'arasaka'];
export const LOCALES: Locale[] = ['en', 'zh'];
const FONT_MODES: FontMode[] = ['tui-mono', 'hybrid-prose'];
const WIDTHS: ConversationWidth[] = ['compact', 'standard', 'wide', 'full'];
const EFFECTS: AppearancePreferences['fxLevel'][] = ['full', 'calm', 'off'];
export const MIN_TEXT_OPACITY = 25;
export const MIN_INTERFACE_OPACITY = 25;

export const DEFAULT_APPEARANCE: AppearancePreferences = {
  language: 'en',
  theme: 'obsidian-amber', fontMode: 'tui-mono', textFont: 'Maple Mono Normal',
  codeFont: 'JetBrains Mono', fontSize: 13, textColor: null, textOpacity: 100,
  interfaceOpacity: 100, backdropBlur: 0,
  conversationWidth: 'full', crtEnabled: true, fxLevel: 'full',
};

const THEME_CANVAS_HEX: Record<ThemeId, string> = {
  'obsidian-amber': '#08090c',
  'chalkboard-light': '#f2efe7',
  arasaka: '#050505',
};

const MIN_TEXT_CONTRAST = 3.0;

function relativeLuminance(hex: string): number {
  const value = hex.replace('#', '');
  const toLinear = (offset: number) => {
    const s = parseInt(value.slice(offset, offset + 2), 16) / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * toLinear(0) + 0.7152 * toLinear(2) + 0.0722 * toLinear(4);
}

export function contrastRatio(fgHex: string, bgHex: string): number {
  const l1 = relativeLuminance(fgHex);
  const l2 = relativeLuminance(bgHex);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

/**
 * Keeps a saved custom text color active only on themes where it has readable
 * contrast; otherwise falls back to the active theme's built-in ink without
 * erasing the user's saved color preference.
 */
export function resolveTextColorForTheme(textColor: string | null, theme: ThemeId): string | null {
  if (!textColor) return null;
  const bg = THEME_CANVAS_HEX[theme];
  if (!bg) return textColor;
  return contrastRatio(textColor, bg) >= MIN_TEXT_CONTRAST ? textColor : null;
}

export function windowLayers(interfaceOpacity: number, backdropBlur: number) {
  const surface = interfaceOpacity / 100;
  // The native window contains the UI plus the frosted share of the backdrop.
  // The remainder shows the desktop directly. Keep the UI's final opacity fixed.
  const nativeOpacity = surface + (1 - surface) * backdropBlur / 100;
  return { nativeOpacity, surfaceOpacity: surface / nativeOpacity };
}

function isPercent(value: unknown, minimum: number): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= minimum && value <= 100;
}

export function parseAppearance(raw: unknown): Partial<AppearancePreferences> {
  const result: Partial<AppearancePreferences> = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return result;
  const values = raw as Record<string, unknown>;
  if (LOCALES.includes(values.language as Locale)) result.language = values.language as Locale;
  if (THEMES.includes(values.theme as ThemeId)) result.theme = values.theme as ThemeId;
  if (FONT_MODES.includes(values.fontMode as FontMode)) result.fontMode = values.fontMode as FontMode;
  if (WIDTHS.includes(values.conversationWidth as ConversationWidth)) {
    result.conversationWidth = values.conversationWidth as ConversationWidth;
  }
  if (EFFECTS.includes(values.fxLevel as AppearancePreferences['fxLevel'])) {
    result.fxLevel = values.fxLevel as AppearancePreferences['fxLevel'];
  }
  for (const field of ['textFont', 'codeFont'] as const) {
    const value = values[field];
    if (typeof value === 'string' && value.trim() && value.length <= 128) result[field] = value.trim();
  }
  if (typeof values.fontSize === 'number' && [12, 13, 14, 15].includes(values.fontSize)) {
    result.fontSize = values.fontSize;
  }
  if (values.textColor === null) result.textColor = null;
  else if (typeof values.textColor === 'string' && /^#[0-9a-f]{6}$/i.test(values.textColor)) {
    result.textColor = values.textColor.toLowerCase();
  }
  if (isPercent(values.textOpacity, MIN_TEXT_OPACITY)) result.textOpacity = values.textOpacity;
  if (isPercent(values.interfaceOpacity, MIN_INTERFACE_OPACITY)) result.interfaceOpacity = values.interfaceOpacity;
  if (isPercent(values.backdropBlur, 0)) result.backdropBlur = values.backdropBlur;
  if (typeof values.crtEnabled === 'boolean') result.crtEnabled = values.crtEnabled;
  return result;
}
