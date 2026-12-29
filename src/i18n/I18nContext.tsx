import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { createDomTranslator, type DomTranslatorController } from './domTranslator.ts';

export type AppLanguage = 'ar' | 'en';

export const LANGUAGE_STORAGE_KEY = 'turtle_erp_lang';

const DOC_TITLES: Record<AppLanguage, string> = {
  ar: 'TURTLE ERP — نظام إدارة الموارد المؤسسية',
  en: 'TURTLE ERP — Enterprise Resource Planning',
};

export function readStoredLanguage(): AppLanguage {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return 'ar';
    const raw = window.localStorage.getItem(LANGUAGE_STORAGE_KEY);
    return raw === 'en' ? 'en' : 'ar';
  } catch {
    return 'ar';
  }
}

export function writeStoredLanguage(lang: AppLanguage): void {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(LANGUAGE_STORAGE_KEY, lang);
    }
  } catch {
    // Ignore storage quota/privacy mode errors
  }
}

export interface I18nContextValue {
  lang: AppLanguage;
  dir: 'rtl' | 'ltr';
  isEn: boolean;
  setLang: (lang: AppLanguage) => void;
  toggleLang: () => void;
  /** Returns `en` when English is active, otherwise `ar`. */
  t: (ar: string, en: string) => string;
  /** Picks `en` name if available and English is active, otherwise falls back to `ar`. */
  pickName: (ar: string, en?: string | null) => string;
}

const I18nContext = createContext<I18nContextValue>({
  lang: 'ar',
  dir: 'rtl',
  isEn: false,
  setLang: () => {},
  toggleLang: () => {},
  t: (ar) => ar,
  pickName: (ar) => ar,
});

export const I18nProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [lang, setLangState] = useState<AppLanguage>(() => readStoredLanguage());
  const translatorRef = useRef<DomTranslatorController | null>(null);

  const setLang = useCallback((next: AppLanguage) => {
    setLangState(next);
    writeStoredLanguage(next);
  }, []);

  const toggleLang = useCallback(() => {
    setLangState((prev) => {
      const next: AppLanguage = prev === 'ar' ? 'en' : 'ar';
      writeStoredLanguage(next);
      return next;
    });
  }, []);

  useEffect(() => {
    const dir = lang === 'en' ? 'ltr' : 'rtl';
    if (typeof document !== 'undefined') {
      document.documentElement.lang = lang;
      document.documentElement.dir = dir;
      document.title = DOC_TITLES[lang];

      const rootEl = document.body ?? document.getElementById('root');
      if (!translatorRef.current && rootEl) {
        translatorRef.current = createDomTranslator(rootEl);
      }
      translatorRef.current?.setLanguage(lang);
    }
  }, [lang]);

  useEffect(() => {
    return () => {
      translatorRef.current?.dispose();
      translatorRef.current = null;
    };
  }, []);

  const value = useMemo<I18nContextValue>(
    () => ({
      lang,
      dir: lang === 'en' ? 'ltr' : 'rtl',
      isEn: lang === 'en',
      setLang,
      toggleLang,
      t: (ar, en) => (lang === 'en' ? en : ar),
      pickName: (ar, en) => (lang === 'en' && en && en.trim() ? en.trim() : ar),
    }),
    [lang, setLang, toggleLang],
  );

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
};

export function useI18n(): I18nContextValue {
  return useContext(I18nContext);
}
