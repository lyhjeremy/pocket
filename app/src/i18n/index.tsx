import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import type { Lang } from '@pocket/shared';
import { en, type MessageKey } from './en';
import { zhHant } from './zh-Hant';
import { zhHans } from './zh-Hans';
import { savedLang, saveLang } from '../lib/store';

export const MESSAGES = { en, 'zh-Hant': zhHant, 'zh-Hans': zhHans } as const;
export const LANGS: { code: Lang; label: string }[] = [
  { code: 'en', label: 'English' },
  { code: 'zh-Hant', label: '繁體中文' },
  { code: 'zh-Hans', label: '简体中文' },
];

export type T = (key: MessageKey, vars?: Record<string, string | number>) => string;

export function fill(s: string, vars?: Record<string, string | number>): string {
  return vars ? s.replace(/\{(\w+)\}/g, (_, k) => (k in vars ? String(vars[k]) : `{${k}}`)) : s;
}

function guess(): Lang {
  const s = savedLang();
  if (s === 'en' || s === 'zh-Hant' || s === 'zh-Hans') return s;
  for (const l of navigator.languages ?? [navigator.language]) {
    const x = l.toLowerCase();
    if (/^zh-(hant|tw|hk|mo)/.test(x)) return 'zh-Hant';
    if (x.startsWith('zh')) return 'zh-Hans';
    if (x.startsWith('en')) return 'en';
  }
  return 'en';
}

const Ctx = createContext<{ lang: Lang; setLang: (l: Lang) => void; t: T }>(null!);

export function I18nProvider({ children }: { children: ReactNode }) {
  const [lang, setLangState] = useState<Lang>(guess);
  useEffect(() => {
    document.documentElement.lang = lang;
  }, [lang]);
  const value = useMemo(() => {
    const m = MESSAGES[lang] as Record<string, string>;
    // English has a separate "_one" message where the count is 1 ("1 file", not "1 files"); Chinese does not need one.
    const t: T = (key, vars) => {
      const one = vars?.n === 1 || vars?.days === 1 ? m[`${key}_one`] : undefined;
      return fill(one ?? m[key] ?? (en as Record<string, string>)[key] ?? key, vars);
    };
    return { lang, t, setLang: (l: Lang) => { saveLang(l); setLangState(l); } };
  }, [lang]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export const useI18n = () => useContext(Ctx);
