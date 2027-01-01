import React, { useState } from 'react';
import { Eye, EyeOff, KeyRound, Lock, LogIn, LogOut, ShieldCheck, X } from 'lucide-react';
import {
  authenticateOperator,
  generateSaltHex,
  getUserLoginIdentifier,
  hashPassword,
  needsPasswordRehash,
} from '../core/authCredentials.ts';
import { ROLE_LABELS, ROLE_LABELS_EN } from '../core/permissions.ts';
import { DEFAULT_COMPANY_LOGO_URL } from '../core/branding.ts';
import { useI18n } from '../i18n/I18nContext.tsx';
import { isSafeImageSrc } from '../lib/imageUtils.ts';
import { signInWithUsernamePassword } from '../lib/firebase.ts';
import { LanguageSwitcher } from './LanguageSwitcher.tsx';
import type { UserProfile } from '../core/types.ts';

export interface UpgradedPasswordCredential {
  passwordHash: string;
  passwordSalt: string;
  passwordUpdatedAt: string;
}

interface OperatorLoginModalProps {
  open: boolean;
  lockMode?: boolean;
  fullScreen?: boolean;
  users: UserProfile[];
  activeOperator: UserProfile | null;
  companyName?: string;
  companyLogoUrl?: string;
  authError?: string | null;
  blockedAccountEmail?: string | null;
  onSignOutBlocked?: () => Promise<void>;
  onLoginSuccess: (user: UserProfile, upgradedCredential?: UpgradedPasswordCredential) => void;
  onGoogleAdminUnlock?: () => Promise<void>;
  onClose: () => void;
}

export const OperatorLoginModal: React.FC<OperatorLoginModalProps> = ({
  open,
  lockMode = false,
  fullScreen = false,
  users,
  activeOperator,
  companyName,
  companyLogoUrl,
  authError = null,
  blockedAccountEmail = null,
  onSignOutBlocked,
  onLoginSuccess,
  onGoogleAdminUnlock,
  onClose,
}) => {
  const { dir, isEn, t } = useI18n();
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  if (!open) return null;

  const isLockedView = lockMode || fullScreen;
  const visibleError = errorMsg ?? authError;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setSubmitting(true);
    try {
      const isBrowserOnline = typeof navigator === 'undefined' ? true : navigator.onLine;
      if (isLockedView && isBrowserOnline) {
        const cloudRes = await signInWithUsernamePassword(identifier, password);
        if (cloudRes.success) {
          setIdentifier('');
          setPassword('');
          return;
        }
        // Fallback to local PBKDF2 verification for offline-created or legacy accounts on this device
        const localResult = await authenticateOperator(users, identifier, password);
        if (localResult.ok) {
          let upgradedCredential: UpgradedPasswordCredential | undefined;
          if (localResult.user.passwordHash && needsPasswordRehash(localResult.user.passwordHash)) {
            const nextSalt = generateSaltHex(16);
            const nextHash = await hashPassword(password, nextSalt);
            upgradedCredential = {
              passwordHash: nextHash,
              passwordSalt: nextSalt,
              passwordUpdatedAt: new Date().toISOString(),
            };
          }
          setIdentifier('');
          setPassword('');
          onLoginSuccess(localResult.user, upgradedCredential);
          return;
        }
        setErrorMsg(cloudRes.errorMessage || localResult.error);
        return;
      }

      const result = await authenticateOperator(users, identifier, password);
      if (!result.ok) {
        setErrorMsg(result.error);
        return;
      }
      let upgradedCredential: UpgradedPasswordCredential | undefined;
      if (result.user.passwordHash && needsPasswordRehash(result.user.passwordHash)) {
        const nextSalt = generateSaltHex(16);
        const nextHash = await hashPassword(password, nextSalt);
        upgradedCredential = {
          passwordHash: nextHash,
          passwordSalt: nextSalt,
          passwordUpdatedAt: new Date().toISOString(),
        };
      }
      setIdentifier('');
      setPassword('');
      onLoginSuccess(result.user, upgradedCredential);
    } finally {
      setSubmitting(false);
    }
  };

  const containerClass = fullScreen
    ? 'min-h-[100dvh] w-full bg-slate-900 flex flex-col items-center justify-center p-3 sm:p-6'
    : 'fixed inset-0 z-50 bg-slate-900/80 backdrop-blur-sm flex items-center justify-center p-2 sm:p-4';

  const safeLogo =
    companyLogoUrl && isSafeImageSrc(companyLogoUrl) ? companyLogoUrl : DEFAULT_COMPANY_LOGO_URL;

  return (
    <div className={containerClass} dir={dir}>
      {fullScreen && (
        <div className="w-full max-w-md flex justify-end mb-3">
          <LanguageSwitcher variant="segmented" tone="dark" />
        </div>
      )}
      <div className="w-full max-w-md max-h-[94dvh] flex flex-col rounded-2xl border border-slate-200 bg-white overflow-hidden shadow-2xl">
        <div className="px-5 py-4 border-b border-slate-200 bg-slate-50 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <Lock className="w-4 h-4 text-slate-700 shrink-0" />
            <h3 className="text-sm font-bold text-slate-900 truncate">
              {isLockedView
                ? t('تسجيل الدخول إلى النظام (TURTLE ERP)', 'Sign In to TURTLE ERP')
                : t('تبديل المستخدم (اسم المستخدم وكلمة المرور)', 'Switch User (Username & Password)')}
            </h3>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {!fullScreen && <LanguageSwitcher variant="compact" tone="light" />}
            {!isLockedView && (
              <button
                type="button"
                onClick={onClose}
                className="p-1 text-slate-500 hover:text-slate-900 cursor-pointer"
                aria-label={t('إغلاق', 'Close')}
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>
        </div>

        <form onSubmit={handleSubmit} className="p-4 sm:p-6 space-y-4 overflow-y-auto min-h-0 flex-1">
          <div className="flex flex-col items-center text-center gap-2 pb-1">
            <div className="w-24 h-24 rounded-xl border border-slate-100 bg-white p-2 shadow-sm flex items-center justify-center overflow-hidden">
              <img
                src={safeLogo}
                alt={companyName || 'TURTLE ERP'}
                className="w-full h-full object-contain"
              />
            </div>
            <div>
              <div className="text-base font-bold text-slate-900">
                {companyName?.trim() || 'TURTLE ERP'}
              </div>
              {isLockedView && (
                <div className="text-[11px] text-slate-500 mt-0.5">
                  {t('يلزم تسجيل الدخول للوصول إلى شاشات وبيانات النظام', 'Sign in is required to access system screens and data')}
                </div>
              )}
            </div>
          </div>

          {activeOperator && !isLockedView && (
            <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-700 flex flex-wrap items-center justify-between gap-1">
              <span>
                {t('الجلسة الحالية:', 'Current session:')}{' '}
                <strong>{activeOperator.displayName}</strong> (
                {isEn ? ROLE_LABELS_EN[activeOperator.role] : ROLE_LABELS[activeOperator.role]})
              </span>
              <span className="font-mono-num text-[11px] text-slate-500" dir="ltr">
                {getUserLoginIdentifier(activeOperator)}
              </span>
            </div>
          )}

          {blockedAccountEmail && onSignOutBlocked && (
            <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2.5 text-xs text-amber-900 space-y-2">
              <div>
                {t('الحساب المسجل حالياً', 'The currently signed-in account')} (
                <span className="font-mono-num" dir="ltr">{blockedAccountEmail}</span>){' '}
                {t('غير مفعل للدخول إلى النظام.', 'is not authorized to access this system.')}
              </div>
              <button
                type="button"
                onClick={() => void onSignOutBlocked()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-amber-300 bg-white px-3 py-1.5 text-xs font-medium text-amber-900 hover:bg-amber-100 cursor-pointer"
              >
                <LogOut className="w-3.5 h-3.5" />
                {t('تسجيل الخروج من هذا الحساب', 'Sign out of this account')}
              </button>
            </div>
          )}

          <div>
            <label htmlFor="erp-login-username" className="block text-xs font-medium text-slate-700 mb-1">
              {t('اسم المستخدم أو البريد الإلكتروني', 'Username or Email')}
            </label>
            <input
              id="erp-login-username"
              type="text"
              required
              autoFocus
              autoComplete="username"
              dir="ltr"
              value={identifier}
              onChange={(e) => setIdentifier(e.target.value)}
              placeholder={t('username أو employee@company.om', 'username or employee@company.om')}
              className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2.5 text-xs text-slate-900 focus:outline-none focus:border-slate-400"
            />
          </div>

          <div>
            <label htmlFor="erp-login-password" className="block text-xs font-medium text-slate-700 mb-1">
              {t('كلمة المرور', 'Password')}
            </label>
            <div className="relative">
              <KeyRound className="w-4 h-4 text-slate-400 absolute start-3 top-2.5" />
              <input
                id="erp-login-password"
                type={showPassword ? 'text' : 'password'}
                required
                autoComplete="current-password"
                dir="ltr"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
                className="w-full rounded-lg border border-slate-200 bg-white ps-9 pe-9 py-2.5 text-xs text-slate-900 focus:outline-none focus:border-slate-400"
              />
              <button
                type="button"
                onClick={() => setShowPassword((v) => !v)}
                className="absolute end-2.5 top-2 text-slate-400 hover:text-slate-700 cursor-pointer"
                aria-label={showPassword ? t('إخفاء كلمة المرور', 'Hide password') : t('إظهار كلمة المرور', 'Show password')}
              >
                {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>

          {visibleError && (
            <div
              role="alert"
              className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800 font-medium"
            >
              {visibleError}
            </div>
          )}

          <div className="text-[11px] text-slate-500 leading-relaxed">
            {t(
              'للمستخدمين والموظفين المصرح لهم: سجّل الدخول بحساب Google المسجل لدى الإدارة أو باسم المستخدم وكلمة المرور على الجهاز المفعّل.',
              'Authorized users and staff: sign in with your registered Google account or with your username and password on an activated device.',
            )}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            {onGoogleAdminUnlock ? (
              <button
                type="button"
                onClick={() => void onGoogleAdminUnlock()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                <ShieldCheck className="w-3.5 h-3.5 text-emerald-700" />
                {t('تسجيل الدخول بحساب Google', 'Sign In with Google')}
              </button>
            ) : (
              <span />
            )}

            <div className="flex items-center gap-2">
              {!isLockedView && (
                <button
                  type="button"
                  onClick={onClose}
                  className="rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  {t('إلغاء', 'Cancel')}
                </button>
              )}
              <button
                type="submit"
                disabled={submitting}
                className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
              >
                <LogIn className="w-3.5 h-3.5" />
                {submitting ? t('جاري التحقق...', 'Verifying...') : t('تسجيل الدخول', 'Sign In')}
              </button>
            </div>
          </div>
        </form>
      </div>

      {fullScreen && (
        <div className="mt-4 text-[11px] text-slate-400 tracking-wider uppercase">
          {t('TURTLE ERP · محمي بتسجيل الدخول الإلزامي', 'TURTLE ERP · Protected by Mandatory Sign-In')}
        </div>
      )}
    </div>
  );
};

