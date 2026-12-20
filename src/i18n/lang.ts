import { createSignal } from 'solid-js';
import type { Lang } from '../engine/types.ts';
import { translate, type UiKey } from './dict.ts';

function initialLang(): Lang {
  try {
    const saved = localStorage.getItem('hopwise.lang');
    if (saved === 'zh' || saved === 'en') return saved;
  } catch { /* ignore */ }
  return 'zh';
}

function applyLangAttr(l: Lang) {
  if (typeof document !== 'undefined') document.documentElement.lang = l;
}
const [lang, setLangSignal] = createSignal<Lang>(initialLang());
applyLangAttr(lang());

export { lang };

export function setLang(l: Lang): void {
  setLangSignal(l);
  applyLangAttr(l);
  try { localStorage.setItem('hopwise.lang', l); } catch { /* ignore */ }
}

export function toggleLang(): Lang {
  const next: Lang = lang() === 'zh' ? 'en' : 'zh';
  setLang(next);
  return next;
}

export function t(key: UiKey): string {
  return translate(key, lang());
}

export function pick<T>(loc: { zh: T; en: T } | undefined): T | undefined {
  if (!loc) return undefined;
  return lang() === 'zh' ? loc.zh : loc.en;
}
