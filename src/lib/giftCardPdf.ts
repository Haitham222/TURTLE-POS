import { resolveAbsoluteAssetUrl, resolveCompanyLogoUrl } from '../core/branding.ts';
import {
  buildGiftCardQrPayload,
  getEffectiveGiftCardStatus,
  getGiftCardStatusLabelAr,
} from '../core/giftCardEngine.ts';
import { toOMR } from '../core/decimal.ts';
import type { Branch, CompanyProfile, GiftCard } from '../core/types.ts';
import { localizeHtmlForActiveLang } from '../i18n/domTranslator.ts';
import { isSafeImageSrc } from './imageUtils.ts';
import { renderBarcodeSvgMarkup } from './barcodeSvg.ts';
import { generateRealQrSvgData } from './invoiceQr.ts';
import { currencySymbolHtml, OMR_SYMBOL_CSS } from './omrSymbol.ts';
import { requestPrintPreview, sanitizePdfFilename } from './pdfEngine.ts';

export interface GiftCardPdfOptions {
  companyProfile?: CompanyProfile;
  branch?: Branch;
  serialNumber?: string;
  showBalance?: boolean;
  showPhone?: boolean;
  showMessage?: boolean;
  nowIso?: string;
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatDateShort(iso: string): string {
  if (!iso) return '—';
  const clean = iso.slice(0, 10);
  if (/^\d{4}-\d{2}-\d{2}$/.test(clean)) return clean;
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return clean;
  return dt.toISOString().slice(0, 10);
}

/**
 * Generates a standalone, print-ready luxury boutique Gift Card HTML document (A4 portrait)
 * with embedded real ISO/IEC 18004 QR code, brand logo, unique code, and toggles for
 * showing/hiding the balance and customer phone number on export.
 */
export function buildGiftCardPdfHtml(
  card: GiftCard,
  options: GiftCardPdfOptions = {},
): string {
  const {
    companyProfile,
    branch,
    showBalance = true,
    showPhone = true,
    showMessage = true,
    nowIso,
  } = options;

  const companyName = companyProfile?.companyName?.trim() || 'TURTLE ERP للأحذية';
  const logoRaw = resolveCompanyLogoUrl(companyProfile?.logoDataUrl);
  const logoAbs = resolveAbsoluteAssetUrl(logoRaw);
  const logoSrc = isSafeImageSrc(logoAbs) ? logoAbs : '';
  const showLogo = companyProfile?.showLogoOnReceipt !== false && Boolean(logoSrc);

  const effectiveStatus = getEffectiveGiftCardStatus(card, nowIso);
  const statusLabel = getGiftCardStatusLabelAr(effectiveStatus);
  const qrPayload = buildGiftCardQrPayload(card.code);
  const qrData = generateRealQrSvgData(qrPayload, 2);
  const serialDisplay = options.serialNumber?.trim() || card.serialNumber?.trim() || card.code;
  const barcodeSvg = renderBarcodeSvgMarkup(serialDisplay, {
    barHeight: 24,
    quietZone: 12,
    showText: false,
  });

  const issuedDate = formatDateShort(card.issuedAt);
  const expiresDate = formatDateShort(card.expiresAt);
  const currencyCode = card.currencyCode || branch?.currencyCode || 'OMR';
  const currHtml = currencySymbolHtml(currencyCode);
  const balanceStr = toOMR(card.balanceOMR);
  const phoneDisplay = card.customerPhone?.trim() || '—';
  const customerDisplay = card.customerName?.trim() || 'عميل مميز';
  const messageText = card.message?.trim() || '';
  const companyPhone = companyProfile?.phone?.trim() || '';

  const statusRibbonHtml =
    effectiveStatus === 'active'
      ? ''
      : `<div class="gc-status-ribbon gc-status-${effectiveStatus}">${escapeHtml(statusLabel)}</div>`;

  const logoHtml = showLogo
    ? `<div class="gc-logo-wrap"><img src="${escapeHtml(logoSrc)}" alt="${escapeHtml(companyName)}" class="gc-logo" /></div>`
    : `<div class="gc-logo-monogram">${escapeHtml(companyName.slice(0, 1).toUpperCase())}</div>`;

  const balanceBlockHtml = showBalance
    ? `
      <div class="gc-balance-block">
        <div class="gc-meta-label">رصيد البطاقة</div>
        <div class="gc-balance-value" dir="ltr">
          <span class="gc-balance-num">${escapeHtml(balanceStr)}</span>
          <span class="gc-balance-cur">${currHtml}</span>
        </div>
      </div>`
    : `
      <div class="gc-balance-block gc-balance-hidden">
        <div class="gc-meta-label">هدية خاصة</div>
        <div class="gc-gift-note">رصيد إهداء قابل للاستبدال</div>
      </div>`;

  const phoneMetaHtml = showPhone
    ? `
      <div class="gc-detail-item">
        <span class="gc-meta-label">رقم الهاتف</span>
        <span class="gc-detail-value" dir="ltr">${escapeHtml(phoneDisplay)}</span>
      </div>`
    : '';

  const messageHtml =
    showMessage && messageText
      ? `<div class="gc-message">« ${escapeHtml(messageText)} »</div>`
      : '';

  const summaryPhoneRow = showPhone
    ? `<div class="gc-strip-item"><span class="gc-strip-k">رقم هاتف المستلم</span><span class="gc-strip-v" dir="ltr">${escapeHtml(phoneDisplay)}</span></div>`
    : '';

  const summaryBalanceRow = showBalance
    ? `<div class="gc-strip-item"><span class="gc-strip-k">الرصيد المتبقي</span><span class="gc-strip-v gc-strip-em" dir="ltr">${escapeHtml(balanceStr)} ${currHtml}</span></div>`
    : '';

  const rawHtml = `<!DOCTYPE html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="utf-8" />
  <title>بطاقة إهداء - ${escapeHtml(card.code)}</title>
  <style>
    @page {
      size: A4 portrait;
      margin: 12mm;
    }
    * {
      box-sizing: border-box;
      -webkit-print-color-adjust: exact !important;
      print-color-adjust: exact !important;
    }
    body {
      margin: 0;
      padding: 8px 4px;
      background: #FAF9F6;
      color: #1A202C;
      font-family: 'Segoe UI', Tahoma, Arial, 'IBM Plex Sans Arabic', sans-serif;
      font-variant-ligatures: normal;
      letter-spacing: 0;
      text-rendering: auto;
      -webkit-font-smoothing: antialiased;
    }
    ${OMR_SYMBOL_CSS}
    .gc-sheet {
      width: 100%;
      max-width: 100%;
      margin: 0 auto;
    }
    .gc-header-bar {
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 12px;
      margin-bottom: 20px;
      padding-bottom: 12px;
      border-bottom: 1px solid #E2D9C4;
    }
    .gc-header-brand {
      font-size: 16px;
      font-weight: 700;
      color: #0B3B2E;
      letter-spacing: 0;
      unicode-bidi: plaintext;
    }
    .gc-header-sub {
      font-size: 11px;
      color: #8A7443;
      font-weight: 600;
      letter-spacing: 0;
    }

    /* Luxury Gift Card Surface */
    .gc-card {
      position: relative;
      width: 100%;
      border-radius: 22px;
      padding: 34px 36px 30px;
      background:
        radial-gradient(circle at 12% 18%, rgba(212, 175, 55, 0.22) 0%, rgba(212, 175, 55, 0) 42%),
        radial-gradient(circle at 88% 85%, rgba(212, 175, 55, 0.16) 0%, rgba(212, 175, 55, 0) 46%),
        linear-gradient(135deg, #0E4A39 0%, #093327 52%, #06211A 100%);
      color: #F7F1E1;
      border: 1.5px solid rgba(212, 175, 55, 0.65);
      box-shadow: 0 22px 48px rgba(6, 33, 26, 0.24);
      overflow: hidden;
    }
    .gc-frame {
      position: absolute;
      inset: 11px;
      border-radius: 14px;
      border: 1px solid rgba(212, 175, 55, 0.36);
      pointer-events: none;
    }
    .gc-corner {
      position: absolute;
      width: 28px;
      height: 28px;
      border-color: rgba(212, 175, 55, 0.8);
      border-style: solid;
      pointer-events: none;
    }
    .gc-corner-tl { top: 18px; left: 18px; border-width: 2px 0 0 2px; border-top-left-radius: 6px; }
    .gc-corner-tr { top: 18px; right: 18px; border-width: 2px 2px 0 0; border-top-right-radius: 6px; }
    .gc-corner-bl { bottom: 18px; left: 18px; border-width: 0 0 2px 2px; border-bottom-left-radius: 6px; }
    .gc-corner-br { bottom: 18px; right: 18px; border-width: 0 2px 2px 0; border-bottom-right-radius: 6px; }

    .gc-status-ribbon {
      position: absolute;
      top: 22px;
      inset-inline-start: 28px;
      padding: 4px 12px;
      border-radius: 6px;
      font-size: 11px;
      font-weight: 700;
      letter-spacing: 0;
      z-index: 4;
    }
    .gc-status-expired { background: #B45309; color: #FFFBEB; }
    .gc-status-depleted { background: #475569; color: #F8FAFC; }
    .gc-status-disabled { background: #991B1B; color: #FEF2F2; }

    .gc-top {
      position: relative;
      z-index: 2;
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 18px;
      padding-bottom: 22px;
      border-bottom: 1px solid rgba(212, 175, 55, 0.28);
    }
    .gc-brand-group {
      display: flex;
      align-items: center;
      gap: 14px;
    }
    .gc-logo-wrap {
      width: 62px;
      height: 62px;
      border-radius: 14px;
      background: rgba(255, 252, 244, 0.96);
      padding: 6px;
      border: 1.5px solid rgba(212, 175, 55, 0.85);
      display: flex;
      align-items: center;
      justify-content: center;
      flex-shrink: 0;
    }
    .gc-logo {
      max-width: 100%;
      max-height: 100%;
      object-fit: contain;
    }
    .gc-logo-monogram {
      width: 58px;
      height: 58px;
      border-radius: 14px;
      background: linear-gradient(135deg, #D4AF37, #A88424);
      color: #06211A;
      font-size: 26px;
      font-weight: 900;
      display: flex;
      align-items: center;
      justify-content: center;
      flex-shrink: 0;
    }
    .gc-company-name {
      font-size: 18px;
      font-weight: 700;
      color: #FDF8EA;
      line-height: 1.3;
      letter-spacing: 0;
      unicode-bidi: plaintext;
    }
    .gc-card-kind {
      font-size: 12px;
      font-weight: 600;
      color: #E3C76A;
      letter-spacing: 0;
      margin-top: 3px;
    }
    .gc-top-left-slot {
      display: flex;
      flex-direction: column;
      align-items: flex-end;
      gap: 4px;
      flex-shrink: 0;
    }
    .gc-barcode-box {
      background: #FFFFFF;
      border: 1.5px solid rgba(212, 175, 55, 0.85);
      border-radius: 8px;
      padding: 4px 6px 3px;
      width: 146px;
      box-shadow: 0 4px 12px rgba(0, 0, 0, 0.18);
    }
    .gc-barcode-svg {
      width: 100%;
      height: 26px;
      display: block;
    }
    .gc-barcode-svg svg {
      width: 100%;
      height: 100%;
      display: block;
    }
    .gc-serial-text {
      font-family: ui-monospace, 'SFMono-Regular', Menlo, Consolas, monospace;
      font-size: 9px;
      font-weight: 800;
      color: #06211A;
      text-align: center;
      letter-spacing: 0.08em;
      line-height: 1.2;
      margin-top: 1px;
    }

    .gc-body {
      position: relative;
      z-index: 2;
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 24px;
      padding: 26px 0 22px;
    }
    .gc-info-col {
      flex: 1;
      min-width: 0;
    }
    .gc-recipient-label {
      font-size: 11px;
      color: #D9BF6A;
      font-weight: 600;
      letter-spacing: 0;
      margin-bottom: 4px;
    }
    .gc-recipient-name {
      font-size: 24px;
      font-weight: 700;
      color: #FFFFFF;
      line-height: 1.3;
      letter-spacing: 0;
      margin-bottom: 10px;
      word-break: break-word;
    }
    .gc-message {
      font-size: 13px;
      line-height: 1.7;
      color: rgba(247, 241, 225, 0.9);
      border-inline-start: 2.5px solid #D4AF37;
      padding-inline-start: 12px;
      margin-bottom: 18px;
      max-width: 400px;
      letter-spacing: 0;
    }
    .gc-balance-block {
      display: inline-block;
      padding: 12px 20px;
      border-radius: 12px;
      background: rgba(212, 175, 55, 0.14);
      border: 1px solid rgba(212, 175, 55, 0.52);
      margin-bottom: 16px;
    }
    .gc-meta-label {
      font-size: 10px;
      font-weight: 600;
      color: #E3C76A;
      letter-spacing: 0;
      margin-bottom: 2px;
      white-space: nowrap;
    }
    .gc-balance-value {
      display: inline-flex;
      align-items: baseline;
      gap: 6px;
      font-variant-numeric: tabular-nums;
    }
    .gc-balance-num {
      font-size: 30px;
      font-weight: 700;
      color: #FFF8E1;
      line-height: 1.1;
    }
    .gc-balance-cur {
      font-size: 20px;
      color: #E3C76A;
      display: inline-flex;
      align-items: center;
    }
    .gc-gift-note {
      font-size: 15px;
      font-weight: 700;
      color: #FFF8E1;
    }
    .gc-details-row {
      display: flex;
      flex-wrap: wrap;
      gap: 20px;
      margin-top: 4px;
    }
    .gc-detail-item {
      display: flex;
      flex-direction: column;
      gap: 2px;
    }
    .gc-detail-value {
      font-size: 13px;
      font-weight: 700;
      color: #F7F1E1;
      font-variant-numeric: tabular-nums;
    }

    .gc-qr-col {
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 8px;
      flex-shrink: 0;
    }
    .gc-qr-box {
      width: 138px;
      height: 138px;
      border-radius: 14px;
      background: #FFFFFF;
      padding: 8px;
      border: 2px solid #D4AF37;
      box-shadow: 0 10px 24px rgba(0, 0, 0, 0.25);
      display: flex;
      align-items: center;
      justify-content: center;
    }
    .gc-qr-box svg {
      width: 100%;
      height: 100%;
      display: block;
    }
    .gc-code-pill {
      font-family: ui-monospace, 'SFMono-Regular', Menlo, Consolas, monospace;
      font-size: 13px;
      font-weight: 800;
      letter-spacing: 0.1em;
      color: #06211A;
      background: linear-gradient(135deg, #F0D98B, #CFA334);
      padding: 5px 12px;
      border-radius: 7px;
      white-space: nowrap;
    }

    .gc-bottom {
      position: relative;
      z-index: 2;
      display: flex;
      justify-content: space-between;
      align-items: center;
      padding-top: 14px;
      border-top: 1px dashed rgba(212, 175, 55, 0.35);
      font-size: 11px;
      color: rgba(247, 241, 225, 0.78);
    }

    /* Companion Voucher Terms Strip */
    .gc-strip {
      margin-top: 26px;
      background: #FFFFFF;
      border: 1px solid #E2D9C4;
      border-radius: 14px;
      padding: 20px 24px;
    }
    .gc-strip-title {
      font-size: 13px;
      font-weight: 700;
      color: #0B3B2E;
      letter-spacing: 0;
      margin-bottom: 14px;
      padding-bottom: 8px;
      border-bottom: 1px solid #F0EAE0;
    }
    .gc-strip-grid {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 12px 24px;
      margin-bottom: 16px;
    }
    .gc-strip-item {
      display: flex;
      justify-content: space-between;
      align-items: center;
      font-size: 12px;
      padding: 6px 0;
      border-bottom: 1px dashed #EAE4D7;
    }
    .gc-strip-k {
      color: #6B7280;
      font-weight: 600;
    }
    .gc-strip-v {
      color: #111827;
      font-weight: 700;
      font-variant-numeric: tabular-nums;
    }
    .gc-strip-em {
      color: #0B3B2E;
      font-weight: 800;
    }
    .gc-terms {
      margin: 0;
      padding-inline-start: 18px;
      font-size: 11px;
      line-height: 1.85;
      color: #4B5563;
    }
    .gc-footer {
      margin-top: 20px;
      text-align: center;
      font-size: 11px;
      color: #8A7443;
      font-weight: 600;
    }

    @media print {
      body {
        background: #FFFFFF;
        padding: 0;
      }
      .gc-card {
        box-shadow: none;
      }
    }
  </style>
</head>
<body>
  <div class="gc-sheet">
    <div class="gc-header-bar">
      <div class="gc-header-brand" dir="auto">${escapeHtml(companyName)}</div>
      <div class="gc-header-sub">بطاقة إهداء إلكترونية معتمدة</div>
    </div>

    <section class="gc-card">
      <div class="gc-frame"></div>
      <div class="gc-corner gc-corner-tl"></div>
      <div class="gc-corner gc-corner-tr"></div>
      <div class="gc-corner gc-corner-bl"></div>
      <div class="gc-corner gc-corner-br"></div>
      ${statusRibbonHtml}

      <div class="gc-top">
        <div class="gc-brand-group">
          ${logoHtml}
          <div>
            <div class="gc-company-name" dir="auto">${escapeHtml(companyName)}</div>
            <div class="gc-card-kind">بطاقة إهداء خاصة</div>
          </div>
        </div>
        <div class="gc-top-left-slot" dir="ltr">
          <div class="gc-barcode-box" aria-label="Barcode">
            <div class="gc-barcode-svg">${barcodeSvg}</div>
            <div class="gc-serial-text">${escapeHtml(serialDisplay)}</div>
          </div>
        </div>
      </div>

      <div class="gc-body">
        <div class="gc-info-col">
          <div class="gc-recipient-label">مُهداة إلى</div>
          <div class="gc-recipient-name">${escapeHtml(customerDisplay)}</div>
          ${messageHtml}
          ${balanceBlockHtml}
          <div class="gc-details-row">
            ${phoneMetaHtml}
            <div class="gc-detail-item">
              <span class="gc-meta-label">تاريخ التسجيل</span>
              <span class="gc-detail-value" dir="ltr">${escapeHtml(issuedDate)}</span>
            </div>
            <div class="gc-detail-item">
              <span class="gc-meta-label">صالحة حتى</span>
              <span class="gc-detail-value" dir="ltr">${escapeHtml(expiresDate)}</span>
            </div>
          </div>
        </div>

        <div class="gc-qr-col">
          <div class="gc-qr-box" aria-label="QR Code">
            <svg viewBox="0 0 ${qrData.viewBoxSize} ${qrData.viewBoxSize}" xmlns="http://www.w3.org/2000/svg" shape-rendering="crispEdges">
              <rect width="${qrData.viewBoxSize}" height="${qrData.viewBoxSize}" fill="#FFFFFF"/>
              <path d="${qrData.pathD}" fill="#0B3B2E"/>
            </svg>
          </div>
          <div class="gc-code-pill" dir="ltr">${escapeHtml(card.code)}</div>
        </div>
      </div>

      <div class="gc-bottom">
        <span>قدّم هذه البطاقة أو رمز الاستجابة السريعة عند الدفع</span>
        <span>${companyPhone ? `للاستفسار: <span dir="ltr">${escapeHtml(companyPhone)}</span>` : escapeHtml(companyName)}</span>
      </div>
    </section>

    <section class="gc-strip">
      <div class="gc-strip-title">بيانات البطاقة وشروط الاستخدام</div>
      <div class="gc-strip-grid">
        <div class="gc-strip-item">
          <span class="gc-strip-k">كود البطاقة</span>
          <span class="gc-strip-v" dir="ltr">${escapeHtml(card.code)}</span>
        </div>
        <div class="gc-strip-item">
          <span class="gc-strip-k">الرقم التسلسلي</span>
          <span class="gc-strip-v" dir="ltr">${escapeHtml(serialDisplay)}</span>
        </div>
        <div class="gc-strip-item">
          <span class="gc-strip-k">الحالة</span>
          <span class="gc-strip-v">${escapeHtml(statusLabel)}</span>
        </div>
        <div class="gc-strip-item">
          <span class="gc-strip-k">تاريخ التسجيل</span>
          <span class="gc-strip-v" dir="ltr">${escapeHtml(issuedDate)}</span>
        </div>
        <div class="gc-strip-item">
          <span class="gc-strip-k">تاريخ الانتهاء</span>
          <span class="gc-strip-v" dir="ltr">${escapeHtml(expiresDate)}</span>
        </div>
        ${summaryPhoneRow}
        ${summaryBalanceRow}
      </div>
      <ul class="gc-terms">
        <li>البطاقة صالحة لمدة 3 أشهر من تاريخ التسجيل، ويمكن تمديدها عبر إدارة النظام فقط.</li>
        <li>الرصيد مرتبط برقم هاتف العميل ويمكن خصمه بالكامل أو على دفعات عند الشراء.</li>
        <li>يتم التحقق من الرصيد مباشرة عبر مسح رمز QR أو إدخال كود البطاقة أو رقم الهاتف.</li>
      </ul>
    </section>

    <div class="gc-footer">
      ${escapeHtml(companyProfile?.footerNote?.trim() || `${companyName} — نتمنى لكم تجربة تسوق سعيدة`)}
    </div>
  </div>
</body>
</html>`;

  return localizeHtmlForActiveLang(rawHtml);
}

export function openGiftCardPdfPreview(card: GiftCard, options: GiftCardPdfOptions = {}): void {
  const html = buildGiftCardPdfHtml(card, options);
  requestPrintPreview({
    title: `بطاقة إهداء - ${card.code}`,
    subtitle: card.customerName,
    html,
    filename: sanitizePdfFilename(`gift-card-${card.code}`),
    orientation: 'portrait',
    marginMm: 12,
  });
}
