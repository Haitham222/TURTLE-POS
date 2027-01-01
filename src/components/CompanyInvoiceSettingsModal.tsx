import React, { useEffect, useRef, useState } from 'react';
import { Building2, ImagePlus, Trash2, X } from 'lucide-react';
import { DEFAULT_COMPANY_LOGO_URL } from '../core/branding.ts';
import type { CompanyProfile } from '../core/types.ts';
import { compressLogoFileToDataUrl, isSafeImageSrc } from '../lib/imageUtils.ts';

interface CompanyInvoiceSettingsModalProps {
  open: boolean;
  profile: CompanyProfile;
  onSave: (profile: CompanyProfile) => Promise<void>;
  onClose: () => void;
}

export const CompanyInvoiceSettingsModal: React.FC<CompanyInvoiceSettingsModalProps> = ({
  open,
  profile,
  onSave,
  onClose,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [companyName, setCompanyName] = useState(profile.companyName);
  const [headerNote, setHeaderNote] = useState(profile.headerNote ?? '');
  const [logoDataUrl, setLogoDataUrl] = useState(profile.logoDataUrl ?? '');
  const [logoUrlInput, setLogoUrlInput] = useState(
    profile.logoDataUrl && !profile.logoDataUrl.startsWith('data:') ? profile.logoDataUrl : '',
  );
  const [vatNumber, setVatNumber] = useState(profile.vatNumber ?? '');
  const [phone, setPhone] = useState(profile.phone ?? '');
  const [footerNote, setFooterNote] = useState(profile.footerNote ?? '');
  const [showLogoOnReceipt, setShowLogoOnReceipt] = useState(profile.showLogoOnReceipt);
  const [uploading, setUploading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setCompanyName(profile.companyName);
    setHeaderNote(profile.headerNote ?? '');
    setLogoDataUrl(profile.logoDataUrl ?? '');
    setLogoUrlInput(profile.logoDataUrl && !profile.logoDataUrl.startsWith('data:') ? profile.logoDataUrl : '');
    setVatNumber(profile.vatNumber ?? '');
    setPhone(profile.phone ?? '');
    setFooterNote(profile.footerNote ?? '');
    setShowLogoOnReceipt(profile.showLogoOnReceipt);
    setError(null);
  }, [open, profile]);

  if (!open) return null;

  const handleUploadLogo = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setError(null);
    setUploading(true);
    try {
      const compressed = await compressLogoFileToDataUrl(file);
      setLogoDataUrl(compressed);
      setLogoUrlInput('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر تحميل الشعار');
    } finally {
      setUploading(false);
    }
  };

  const handleApplyLogoUrl = () => {
    const trimmed = logoUrlInput.trim();
    if (!trimmed) return;
    if (!isSafeImageSrc(trimmed)) {
      setError('يرجى إدخال رابط صورة صالح يبدأ بـ https:// أو /');
      return;
    }
    setError(null);
    setLogoDataUrl(trimmed);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!companyName.trim()) {
      setError('يرجى إدخال اسم الشركة');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await onSave({
        companyName: companyName.trim(),
        headerNote: headerNote.trim() || undefined,
        logoDataUrl: logoDataUrl.trim() || undefined,
        vatNumber: vatNumber.trim() || undefined,
        phone: phone.trim() || undefined,
        footerNote: footerNote.trim() || undefined,
        showLogoOnReceipt,
      });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر حفظ الإعدادات');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-2 sm:p-4">
      <div className="w-full max-w-lg max-h-[92dvh] flex flex-col rounded-xl border border-slate-200 bg-white overflow-hidden">
        <div className="flex items-center justify-between gap-2 px-4 sm:px-5 py-3.5 border-b border-slate-200 bg-slate-50 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <Building2 className="w-4 h-4 text-slate-700 shrink-0" />
            <h3 className="text-sm font-bold text-slate-900 truncate">تخصيص شعار الشركة وبيانات الفاتورة</h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 text-slate-500 hover:text-slate-900 shrink-0 cursor-pointer"
            aria-label="إغلاق"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-4 sm:p-5 space-y-4 min-h-0 flex-1 overflow-y-auto text-xs">
          {/* Logo Upload Section */}
          <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3.5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-semibold text-slate-800">شعار الشركة على النظام والفواتير والتقارير</span>
              <label className="inline-flex items-center gap-1.5 text-slate-700 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={showLogoOnReceipt}
                  onChange={(e) => setShowLogoOnReceipt(e.target.checked)}
                  className="rounded border-slate-300"
                />
                إظهار الشعار في المخرجات
              </label>
            </div>

            <div className="flex flex-wrap items-center gap-4">
              <div className="w-24 h-20 rounded-lg border border-dashed border-slate-300 bg-white flex items-center justify-center overflow-hidden p-1.5 shrink-0">
                {logoDataUrl && isSafeImageSrc(logoDataUrl) ? (
                  <img src={logoDataUrl} alt="شعار الشركة" className="max-w-full max-h-full object-contain" />
                ) : (
                  <span className="text-[11px] text-slate-400 text-center">لا يوجد شعار</span>
                )}
              </div>

              <div className="flex-1 min-w-0 w-full sm:w-auto sm:min-w-[200px] space-y-2">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/*"
                  onChange={handleUploadLogo}
                  className="hidden"
                />
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={uploading}
                    onClick={() => fileInputRef.current?.click()}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
                  >
                    <ImagePlus className="w-3.5 h-3.5" />
                    {uploading ? 'جاري التحميل...' : 'رفع شعار من الجهاز'}
                  </button>
                  {logoDataUrl !== DEFAULT_COMPANY_LOGO_URL && (
                    <button
                      type="button"
                      onClick={() => {
                        setLogoDataUrl(DEFAULT_COMPANY_LOGO_URL);
                        setLogoUrlInput(DEFAULT_COMPANY_LOGO_URL);
                      }}
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-700 hover:bg-slate-50 cursor-pointer"
                    >
                      استعادة الشعار الافتراضي
                    </button>
                  )}
                  {logoDataUrl && (
                    <button
                      type="button"
                      onClick={() => {
                        setLogoDataUrl('');
                        setLogoUrlInput('');
                      }}
                      className="inline-flex items-center gap-1 rounded-lg border border-red-200 bg-white px-2.5 py-1.5 text-xs text-red-700 hover:bg-red-50 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      حذف الشعار
                    </button>
                  )}
                </div>

                <div className="flex flex-wrap sm:flex-nowrap items-center gap-1.5">
                  <input
                    type="url"
                    value={logoUrlInput}
                    onChange={(e) => setLogoUrlInput(e.target.value)}
                    placeholder="أو الصق رابط الشعار (https://...)"
                    className="flex-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-900"
                    dir="ltr"
                  />
                  <button
                    type="button"
                    onClick={handleApplyLogoUrl}
                    className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
                  >
                    اعتماد الرابط
                  </button>
                </div>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block font-medium text-slate-700 mb-1">اسم الشركة / المتجر</label>
              <input
                type="text"
                required
                value={companyName}
                onChange={(e) => setCompanyName(e.target.value)}
                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900"
                placeholder="TURTLE ERP للأحذية"
              />
            </div>

            <div>
              <label className="block font-medium text-slate-700 mb-1">وصف مختصر تحت الاسم</label>
              <input
                type="text"
                value={headerNote}
                onChange={(e) => setHeaderNote(e.target.value)}
                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900"
                placeholder="تشكيلة أحذية عصرية وجلدية"
              />
            </div>

            <div>
              <label className="block font-medium text-slate-700 mb-1">الرقم الضريبي (VAT)</label>
              <input
                type="text"
                value={vatNumber}
                onChange={(e) => setVatNumber(e.target.value)}
                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-mono-num text-slate-900"
                placeholder="OM1100294810"
              />
            </div>

            <div>
              <label className="block font-medium text-slate-700 mb-1">هاتف الشركة / المتجر</label>
              <input
                type="text"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-mono-num text-slate-900"
                placeholder="+968 2450 8800"
              />
            </div>
          </div>

          <div>
            <label className="block font-medium text-slate-700 mb-1">رسالة تذييل الفاتورة</label>
            <textarea
              rows={2}
              value={footerNote}
              onChange={(e) => setFooterNote(e.target.value)}
              className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900"
              placeholder="شكراً لتسوقكم معنا · الاستبدال خلال 14 يوماً..."
            />
          </div>

          {error && (
            <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">{error}</div>
          )}

          <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
            >
              إلغاء
            </button>
            <button
              type="submit"
              disabled={saving}
              className="rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
            >
              {saving ? 'جاري الحفظ...' : 'حفظ الشعار والإعدادات'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
