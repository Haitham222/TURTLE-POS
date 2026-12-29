import React, { useEffect, useMemo, useRef, useState } from 'react';
import { CurrencySymbol, OmrSymbol } from './OmrSymbol.tsx';
import { Building2, Download, ExternalLink, Loader2, Pencil, Printer, X } from 'lucide-react';
import { resolveCompanyLogoUrl } from '../core/branding.ts';
import { resolveInvoiceCustomerPhone } from '../core/customerUtils.ts';
import { d } from '../core/decimal.ts';
import {
  convertOmrForBranch,
  getGccCountryByCurrency,
  resolveBranchCurrency,
} from '../core/gccCountries.ts';
import type { Branch, CompanyProfile, CurrencyRate, Invoice, Party } from '../core/types.ts';
import { isSafeImageSrc } from '../lib/imageUtils.ts';
import {
  buildInvoiceLookupUrl,
  buildInvoiceVatTlvPayload,
  generateRealQrSvgData,
  type InvoiceQrMode,
} from '../lib/invoiceQr.ts';
import {
  cleanupPrintPortal,
  downloadElementAsPdf,
  printElementViaMainWindow,
  sanitizePdfFilename,
  type PdfGenerationResult,
} from '../lib/pdfEngine.ts';

interface TaxReceiptModalProps {
  invoice: Invoice | null;
  branch: Branch;
  currencies?: CurrencyRate[];
  companyProfile?: CompanyProfile;
  parties?: Party[];
  autoPrint?: boolean;
  onEditInvoice?: (invoice: Invoice) => void;
  onOpenBrandingSettings?: () => void;
  onClose: () => void;
}

export const TaxReceiptModal: React.FC<TaxReceiptModalProps> = ({
  invoice,
  branch,
  currencies = [],
  companyProfile,
  parties = [],
  autoPrint = false,
  onEditInvoice,
  onOpenBrandingSettings,
  onClose,
}) => {
  const printedInvoiceIdRef = useRef<string | null>(null);
  const receiptRef = useRef<HTMLDivElement | null>(null);
  const [downloadingPdf, setDownloadingPdf] = useState(false);
  const [generatedPdf, setGeneratedPdf] = useState<PdfGenerationResult | null>(null);
  const [actionNotice, setActionNotice] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [qrMode, setQrMode] = useState<InvoiceQrMode>('lookup');
  const activeBlobUrlRef = useRef<string | null>(null);

  const revokeActiveBlob = () => {
    if (activeBlobUrlRef.current) {
      URL.revokeObjectURL(activeBlobUrlRef.current);
      activeBlobUrlRef.current = null;
    }
  };
  const companyDisplayName = companyProfile?.companyName?.trim() || 'TURTLE ERP';
  const effectiveVat = companyProfile?.vatNumber?.trim() || branch.vatNumber || 'OM1100294810';

  const qrData = useMemo(() => {
    if (!invoice) return null;
    const lookupUrl = buildInvoiceLookupUrl(invoice.invoiceNumber);
    const tlv = buildInvoiceVatTlvPayload({
      invoice,
      branch,
      companyName: companyDisplayName,
      vatNumber: effectiveVat,
    });
    const activePayload = qrMode === 'vat_tlv' ? tlv : lookupUrl;
    return {
      lookupUrl,
      tlv,
      activePayload,
      svg: generateRealQrSvgData(activePayload, 3),
    };
  }, [invoice, branch, companyDisplayName, effectiveVat, qrMode]);

  const handlePrintReceipt = () => {
    if (!invoice || !receiptRef.current) return;
    setActionNotice(null);
    const currentInvoiceId = invoice.id;
    printElementViaMainWindow(receiptRef.current, {
      title: `فاتورة-${invoice.invoiceNumber}`,
      isReceipt: true,
      onBeforePrint: () => {
        if (receiptRef.current && invoice?.id === currentInvoiceId) {
          setActionNotice(null);
        }
      },
      onBlocked: () => {
        if (!receiptRef.current) return;
        void handleDownloadReceiptPdf(
          'المتصفح المدمج يمنع فتح نافذة الطباعة مباشرة — تم تجهيز الفاتورة بصيغة PDF جاهزة للطباعة. اضغط «فتح» للطباعة أو «حفظ يدوياً».',
        );
      },
    });
  };

  const handleDownloadReceiptPdf = async (customReasonNotice?: string) => {
    if (!invoice || !receiptRef.current) return;
    setActionNotice(null);
    setDownloadingPdf(true);
    try {
      const result = await downloadElementAsPdf({
        element: receiptRef.current,
        filename: sanitizePdfFilename(`invoice-${invoice.invoiceNumber}.pdf`),
        pageWidthMm: 80,
        marginMm: 3,
      });
      revokeActiveBlob();
      activeBlobUrlRef.current = result.blobUrl;
      setGeneratedPdf(result);
      setActionNotice({
        type: 'ok',
        text:
          customReasonNotice ??
          `تم إنشاء الفاتورة بصيغة PDF بنجاح (${result.filename}). إذا لم يبدأ التحميل تلقائياً، اضغط زر «حفظ يدوياً».`,
      });
    } catch (err) {
      setActionNotice({
        type: 'err',
        text: err instanceof Error ? err.message : 'تعذر إنشاء ملف PDF للفاتورة.',
      });
    } finally {
      setDownloadingPdf(false);
    }
  };

  useEffect(() => {
    if (!invoice || !autoPrint) return;
    const printKey = `${invoice.id}-${invoice.editCount ?? 0}`;
    if (printedInvoiceIdRef.current === printKey) return;
    printedInvoiceIdRef.current = printKey;

    const timer = window.setTimeout(() => {
      handlePrintReceipt();
    }, 250);

    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [invoice, autoPrint]);

  useEffect(() => {
    cleanupPrintPortal();
    revokeActiveBlob();
    setGeneratedPdf(null);
    setActionNotice(null);
  }, [invoice?.id]);

  useEffect(() => {
    return () => {
      cleanupPrintPortal();
      revokeActiveBlob();
    };
  }, []);

  if (!invoice || !qrData) return null;

  const baseBranchCur = resolveBranchCurrency(branch, currencies);
  const invCurrencyCode = (invoice.currencyCode || baseBranchCur.currencyCode || 'OMR').toUpperCase();
  const invGccCountry = getGccCountryByCurrency(invCurrencyCode);
  const invRate =
    invCurrencyCode === 'OMR'
      ? '1.000000'
      : invoice.exchangeRateToOMR && d(invoice.exchangeRateToOMR).gt(0)
      ? invoice.exchangeRateToOMR
      : baseBranchCur.currencyCode === invCurrencyCode
      ? baseBranchCur.rateToOMR
      : invGccCountry?.defaultRateToOMR ?? '1.000000';
  const invDecimals =
    invCurrencyCode === 'OMR'
      ? 3
      : currencies.find((c) => c.code.toUpperCase() === invCurrencyCode)?.decimals ??
        invGccCountry?.decimals ??
        baseBranchCur.decimals;
  const displayCur = {
    isBaseOMR: invCurrencyCode === 'OMR',
    currencyCode: invCurrencyCode,
    rateToOMR: invRate,
    decimals: invDecimals,
  };
  const fmtAmt = (omrVal: string | number) => convertOmrForBranch(omrVal, displayCur);

  const effectiveLogoUrl = resolveCompanyLogoUrl(companyProfile?.logoDataUrl);
  const hasValidLogo =
    companyProfile?.showLogoOnReceipt !== false &&
    Boolean(effectiveLogoUrl && isSafeImageSrc(effectiveLogoUrl));

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
      <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white overflow-hidden">
        <div className="flex items-center justify-between px-4 py-3 border-b border-slate-200 bg-slate-50">
          <h3 className="text-sm font-bold text-slate-900">
            الفاتورة الضريبية الحرارية ({baseBranchCur.countryNameAr})
          </h3>
          <button
            type="button"
            onClick={onClose}
            className="p-1 text-slate-500 hover:text-slate-900 cursor-pointer"
            aria-label="إغلاق"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div
          id="thermal-receipt-printable"
          ref={receiptRef}
          className="p-5 max-h-[70vh] overflow-y-auto space-y-4 text-xs bg-white"
        >
          <div className="text-center border-b border-dashed border-slate-300 pb-3 space-y-1">
            {hasValidLogo && (
              <img
                src={effectiveLogoUrl}
                alt={companyDisplayName}
                className="mx-auto max-h-20 max-w-[160px] object-contain mb-1.5"
              />
            )}
            <div className="text-base font-bold text-slate-900">
              {companyDisplayName} — {branch.name}
            </div>
            {companyProfile?.headerNote && <div className="text-[11px] text-slate-600">{companyProfile.headerNote}</div>}
            <div className="text-slate-500">
              {branch.location}
            </div>
            <div className="text-[10px] text-slate-500">{baseBranchCur.taxAuthorityAr}</div>
            {companyProfile?.phone && (
              <div className="font-mono-num text-slate-600">هاتف: {companyProfile.phone}</div>
            )}
            <div className="font-mono-num text-slate-700">الرقم الضريبي (VAT): {effectiveVat}</div>
            {!displayCur.isBaseOMR && (
              <div className="text-[10px] text-sky-700 font-mono-num">
                العملة: {displayCur.currencyCode} · 1 {displayCur.currencyCode} = {displayCur.rateToOMR} <OmrSymbol />
              </div>
            )}
            {invoice.customTitle && (
              <div className="text-xs font-bold text-slate-800 pt-1">{invoice.customTitle}</div>
            )}
            <div className="font-mono-num font-semibold text-slate-900 pt-1">
              {invoice.invoiceNumber} · {invoice.createdAt.slice(0, 16).replace('T', ' ')}
              {(invoice.editCount ?? 0) > 0 && ' · (معدّلة)'}
            </div>
            {invoice.partyName && (
              <div className="text-slate-800 font-medium">
                {invoice.docType === 'purchase' || invoice.docType === 'purchase_return' ? 'المورد: ' : 'العميل: '}
                {invoice.partyName}
              </div>
            )}
            {(() => {
              const customerPhone = resolveInvoiceCustomerPhone(invoice, parties);
              return customerPhone ? (
                <div className="text-slate-700 font-mono-num">
                  هاتف العميل: <span dir="ltr">{customerPhone}</span>
                </div>
              ) : null;
            })()}
          </div>

          <table className="w-full text-right">
            <thead className="border-b border-slate-200 text-slate-500">
              <tr>
                <th className="py-1.5 font-medium">الصنف</th>
                <th className="py-1.5 font-medium">الكمية</th>
                <th className="py-1.5 font-medium">الضريبة</th>
                <th className="py-1.5 font-medium">الإجمالي</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {invoice.lines.map((line) => (
                <tr key={line.id}>
                  <td className="py-1.5 text-slate-900">
                    <div>{line.productName}</div>
                    {(line.color || line.size) && (
                      <div className="text-[10px] text-slate-500">
                        {[line.color ? `اللون: ${line.color}` : '', line.size ? `المقاس: ${line.size}` : '']
                          .filter(Boolean)
                          .join(' · ')}
                      </div>
                    )}
                  </td>
                  <td className="py-1.5 font-mono-num text-slate-700">{line.quantity}</td>
                  <td className="py-1.5 font-mono-num text-slate-600">{fmtAmt(line.vatOMR)}</td>
                  <td className="py-1.5 font-mono-num font-semibold text-slate-900">{fmtAmt(line.totalOMR)}</td>
                </tr>
              ))}
            </tbody>
          </table>

          <div className="border-t border-dashed border-slate-300 pt-3 space-y-1.5">
            <div className="flex justify-between text-slate-600">
              <span>الصافي قبل الضريبة</span>
              <span className="font-mono-num">{fmtAmt(invoice.subtotalOMR)} <CurrencySymbol code={displayCur.currencyCode} /></span>
            </div>
            <div className="flex justify-between text-slate-600">
              <span>{baseBranchCur.vatLabelAr}</span>
              <span className="font-mono-num">{fmtAmt(invoice.vatAmountOMR)} <CurrencySymbol code={displayCur.currencyCode} /></span>
            </div>
            {invoice.rewardDiscountOMR && d(invoice.rewardDiscountOMR).gt(0) && (
              <div className="flex justify-between text-emerald-700 font-semibold">
                <span>خصم مكافأة ولاء (لمرة واحدة)</span>
                <span className="font-mono-num">-{fmtAmt(invoice.rewardDiscountOMR)} <CurrencySymbol code={displayCur.currencyCode} /></span>
              </div>
            )}
            {invoice.giftCardDiscountOMR && d(invoice.giftCardDiscountOMR).gt(0) && (
              <div className="flex justify-between text-amber-800 font-semibold">
                <span>
                  خصم بطاقة إهداء {invoice.appliedGiftCardCode ? `(${invoice.appliedGiftCardCode})` : ''}
                </span>
                <span className="font-mono-num">-{fmtAmt(invoice.giftCardDiscountOMR)} <CurrencySymbol code={displayCur.currencyCode} /></span>
              </div>
            )}
            <div className="flex justify-between text-sm font-bold text-slate-900 pt-1 border-t border-slate-200">
              <span>الإجمالي المستحق</span>
              <span className="font-mono-num">{fmtAmt(invoice.totalOMR)} <CurrencySymbol code={displayCur.currencyCode} /></span>
            </div>
            {!displayCur.isBaseOMR && (
              <div className="flex justify-between text-[10px] text-slate-500">
                <span>المعادل بالعملة الأساسية (ريال عُماني)</span>
                <span className="font-mono-num">≈ {invoice.totalOMR} <OmrSymbol /></span>
              </div>
            )}
            {invoice.earnedRewardOMR && d(invoice.earnedRewardOMR).gt(0) && (
              <div className="mt-1.5 rounded border border-emerald-200 bg-emerald-50 px-2.5 py-1.5 text-[11px] font-semibold text-emerald-800 text-center">
                مبروك! حصل العميل على مكافأة بقيمة <span className="font-mono-num">{fmtAmt(invoice.earnedRewardOMR)} <CurrencySymbol code={displayCur.currencyCode} /></span> تُخصم لمرة واحدة في فاتورة قادمة.
              </div>
            )}
            {invoice.paymentMethod === 'split' && invoice.paymentBreakdown && (
              <div className="text-[11px] text-slate-600 pt-1">
                دفع متعدد: نقدي {fmtAmt(invoice.paymentBreakdown.cashOMR)} · بطاقة {fmtAmt(invoice.paymentBreakdown.bankOMR)} · آجل{' '}
                {fmtAmt(invoice.paymentBreakdown.creditOMR)} <CurrencySymbol code={displayCur.currencyCode} />
              </div>
            )}
          </div>

          {invoice.notes && (
            <div className="border-t border-dashed border-slate-300 pt-2.5 text-[11px] text-slate-700">
              <span className="font-semibold">ملاحظات: </span>
              {invoice.notes}
            </div>
          )}

          <div className="border-t border-dashed border-slate-300 pt-3 flex flex-col items-center gap-2">
            <div className="bg-white p-1 border border-slate-200 rounded-md">
              <svg
                viewBox={`0 0 ${qrData.svg.viewBoxSize} ${qrData.svg.viewBoxSize}`}
                className="w-36 h-36 bg-white block"
                role="img"
                shapeRendering="crispEdges"
                aria-label={
                  qrMode === 'vat_tlv'
                    ? 'رمز الاستجابة السريعة الضريبي للفاتورة'
                    : `رمز الاستجابة السريعة لاستدعاء الفاتورة ${invoice.invoiceNumber}`
                }
              >
                <rect width={qrData.svg.viewBoxSize} height={qrData.svg.viewBoxSize} fill="#ffffff" />
                <path d={qrData.svg.pathD} fill="#0f172a" />
              </svg>
            </div>
            <div className="text-[11px] font-semibold text-slate-800 text-center">
              {qrMode === 'vat_tlv'
                ? 'QR ضريبي (TLV) متضمن رقم الفاتورة'
                : 'امسح الرمز لاستدعاء الفاتورة'}
            </div>
            <div className="text-[10px] text-slate-500 font-mono-num text-center">
              {invoice.invoiceNumber}
            </div>
            {companyProfile?.footerNote && (
              <div className="text-[11px] text-slate-600 text-center pt-1 leading-relaxed">
                {companyProfile.footerNote}
              </div>
            )}
          </div>
        </div>

        {/* Screen-only QR mode switcher (not printed on receipt) */}
        <div className="px-4 py-2 border-t border-slate-100 bg-slate-50/70 flex items-center justify-between gap-2 text-[11px]">
          <span className="text-slate-600 font-medium">وضع رمز QR:</span>
          <div className="flex items-center gap-1 p-0.5 bg-slate-200/80 rounded-md">
            <button
              type="button"
              onClick={() => setQrMode('lookup')}
              className={`px-2 py-0.5 rounded font-semibold transition-colors cursor-pointer ${
                qrMode === 'lookup' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              استدعاء الفاتورة
            </button>
            <button
              type="button"
              onClick={() => setQrMode('vat_tlv')}
              className={`px-2 py-0.5 rounded font-semibold transition-colors cursor-pointer ${
                qrMode === 'vat_tlv' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              ضريبي (TLV)
            </button>
          </div>
        </div>

        {actionNotice && (
          <div
            className={`px-4 py-2 text-[11px] border-t flex flex-wrap items-center justify-between gap-2 ${
              actionNotice.type === 'ok'
                ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                : 'bg-red-50 border-red-200 text-red-900'
            }`}
          >
            <span>{actionNotice.text}</span>
            {generatedPdf && actionNotice.type === 'ok' && (
              <div className="flex items-center gap-1.5 shrink-0">
                <a
                  href={generatedPdf.blobUrl}
                  download={generatedPdf.filename}
                  className="inline-flex items-center gap-1 rounded bg-emerald-700 px-2 py-0.5 text-[10px] font-semibold text-white hover:bg-emerald-800"
                >
                  <Download className="w-3 h-3" />
                  حفظ يدوياً
                </a>
                <a
                  href={generatedPdf.blobUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 rounded border border-emerald-300 bg-white px-2 py-0.5 text-[10px] font-semibold text-emerald-800 hover:bg-emerald-100"
                >
                  <ExternalLink className="w-3 h-3" />
                  فتح
                </a>
              </div>
            )}
          </div>
        )}

        <div className="px-4 py-3 border-t border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            {onEditInvoice && (
              <button
                type="button"
                onClick={() => onEditInvoice(invoice)}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100 cursor-pointer"
              >
                <Pencil className="w-3.5 h-3.5" />
                تعديل
              </button>
            )}
            {onOpenBrandingSettings && (
              <button
                type="button"
                onClick={onOpenBrandingSettings}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100 cursor-pointer"
              >
                <Building2 className="w-3.5 h-3.5" />
                الشعار
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={downloadingPdf}
              onClick={() => void handleDownloadReceiptPdf()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 px-3 py-2 text-xs font-semibold text-white hover:bg-emerald-800 disabled:opacity-60 cursor-pointer"
            >
              {downloadingPdf ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Download className="w-3.5 h-3.5" />
              )}
              {downloadingPdf ? 'جاري التحميل...' : 'تحميل PDF'}
            </button>
            <button
              type="button"
              onClick={handlePrintReceipt}
              className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-slate-800 cursor-pointer"
            >
              <Printer className="w-3.5 h-3.5" />
              طباعة الفاتورة
            </button>
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100 cursor-pointer"
            >
              إغلاق
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
