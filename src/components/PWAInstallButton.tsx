import React, { useState } from 'react';
import { Download, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall.ts';
import { useI18n } from '../i18n/I18nContext.tsx';

export const PWAInstallButton: React.FC = () => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const { t } = useI18n();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  if (isInstalled) {
    return null;
  }

  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={install}
        className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-emerald-600 px-2.5 sm:px-3 min-h-[38px] text-xs font-medium text-white hover:bg-emerald-700 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        aria-label={t('تثبيت التطبيق', 'Install App')}
      >
        <Download className="w-3.5 h-3.5 shrink-0" />
        <span className="hidden sm:inline">{t('تثبيت التطبيق', 'Install App')}</span>
        <span className="sm:hidden">{t('تثبيت', 'Install')}</span>
      </button>
    );
  }

  if (isIOS) {
    return (
      <>
        <button
          type="button"
          onClick={() => setShowIOSGuide(true)}
          className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-2.5 sm:px-3 min-h-[38px] text-xs font-medium text-slate-700 hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          aria-label={t('تثبيت على iOS', 'Install on iOS')}
        >
          <Download className="w-3.5 h-3.5 shrink-0" />
          <span className="hidden sm:inline">{t('تثبيت على iOS', 'Install on iOS')}</span>
          <span className="sm:hidden">{t('تثبيت', 'Install')}</span>
        </button>

        {showIOSGuide && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-2 sm:p-4">
            <div className="w-full max-w-sm max-h-[92dvh] overflow-y-auto rounded-xl border border-slate-200 bg-white p-4 sm:p-6">
              <div className="flex items-center justify-between">
                <h3 className="text-base font-bold text-slate-900">
                  {t('تثبيت TURTLE ERP على iPhone / iPad', 'Install TURTLE ERP on iPhone / iPad')}
                </h3>
                <button
                  type="button"
                  onClick={() => setShowIOSGuide(false)}
                  className="p-1 text-slate-500 hover:text-slate-900 cursor-pointer"
                  aria-label={t('إغلاق', 'Close')}
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <p className="mt-3 text-sm text-slate-600 leading-relaxed">
                {t(
                  '1. اضغط على زر مشاركة (Share) في شريط متصفح Safari.',
                  '1. Tap the Share button in Safari.',
                )}
                <br />
                {t(
                  '2. مرر للأسفل واختر إضافة إلى الشاشة الرئيسية (Add to Home Screen).',
                  '2. Scroll down and select Add to Home Screen.',
                )}
              </p>
              <button
                type="button"
                onClick={() => setShowIOSGuide(false)}
                className="mt-4 w-full rounded-lg bg-slate-900 py-2 text-sm font-medium text-white hover:bg-slate-800 cursor-pointer"
              >
                {t('إغلاق', 'Close')}
              </button>
            </div>
          </div>
        )}
      </>
    );
  }

  return null;
};
