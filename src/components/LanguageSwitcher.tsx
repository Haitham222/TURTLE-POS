import React from 'react';
import { Globe } from 'lucide-react';
import { useI18n, type AppLanguage } from '../i18n/I18nContext.tsx';

interface LanguageSwitcherProps {
  /** 'segmented' shows both العربية | English; 'compact' is a single toggle button. */
  variant?: 'segmented' | 'compact';
  /** 'dark' suits dark backgrounds (sidebar / login screen backdrop). */
  tone?: 'light' | 'dark';
  className?: string;
}

export const LanguageSwitcher: React.FC<LanguageSwitcherProps> = ({
  variant = 'segmented',
  tone = 'light',
  className = '',
}) => {
  const { lang, setLang, toggleLang } = useI18n();

  if (variant === 'compact') {
    const cls =
      tone === 'dark'
        ? 'border-slate-700 bg-slate-800 text-slate-100 hover:bg-slate-700'
        : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50';
    return (
      <button
        type="button"
        data-no-i18n
        onClick={toggleLang}
        className={`inline-flex items-center justify-center gap-1.5 rounded-lg border px-2.5 min-h-[38px] text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 ${cls} ${className}`}
        aria-label={lang === 'ar' ? 'Switch to English' : 'التبديل إلى العربية'}
        title={lang === 'ar' ? 'Switch to English' : 'التبديل إلى العربية'}
      >
        <Globe className="w-3.5 h-3.5 shrink-0" />
        <span>{lang === 'ar' ? 'EN' : 'عربي'}</span>
      </button>
    );
  }

  const wrapperCls =
    tone === 'dark'
      ? 'bg-slate-800/90 border border-slate-700'
      : 'bg-slate-100 border border-slate-200';
  const activeCls =
    tone === 'dark'
      ? 'bg-emerald-600 text-white shadow-sm'
      : 'bg-white text-slate-900 shadow-sm';
  const inactiveCls =
    tone === 'dark'
      ? 'text-slate-300 hover:text-white'
      : 'text-slate-600 hover:text-slate-900';

  const options: { id: AppLanguage; label: string }[] = [
    { id: 'ar', label: 'العربية' },
    { id: 'en', label: 'English' },
  ];

  return (
    <div
      data-no-i18n
      role="group"
      aria-label="Language selection"
      className={`inline-flex items-center gap-0.5 rounded-lg p-0.5 ${wrapperCls} ${className}`}
    >
      {options.map((opt) => {
        const active = lang === opt.id;
        return (
          <button
            key={opt.id}
            type="button"
            onClick={() => setLang(opt.id)}
            aria-pressed={active}
            className={`px-2.5 py-1.5 min-h-[30px] rounded-md text-xs font-medium whitespace-nowrap cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 ${
              active ? activeCls : inactiveCls
            }`}
          >
            {opt.label}
          </button>
        );
      })}
    </div>
  );
};
