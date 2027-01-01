import React, { useEffect, useMemo, useState } from 'react';
import {
  Ban,
  CalendarPlus,
  CheckCircle2,
  CreditCard,
  Download,
  Eye,
  FileSpreadsheet,
  FileText,
  History,
  MinusCircle,
  Plus,
  PlusCircle,
  Printer,
  QrCode,
  RefreshCw,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { resolveCompanyLogoUrl } from '../../core/branding.ts';
import {
  findSimilarCustomersByPhone,
  formatPhoneClean,
  matchesCustomerQuery,
  normalizePhoneForSearch,
} from '../../core/customerUtils.ts';
import { addOMR, d, toOMR } from '../../core/decimal.ts';
import {
  addMonthsToIso,
  buildGiftCardQrPayload,
  buildGiftCardReportDataset,
  computeGiftCardSummary,
  GIFT_CARD_DEFAULT_VALIDITY_MONTHS,
  generateGiftCardCode,
  getEffectiveGiftCardStatus,
  getGiftCardDaysRemaining,
  getGiftCardStatusLabelAr,
  getGiftCardTxTypeLabelAr,
  getLatestGiftCardRedemption,
  GLOBAL_GIFT_CARD_BRANCH_ID,
  isGiftCardRedeemable,
  matchesGiftCardQuery,
  resolveGiftCardCreatorName,
  resolveGiftCardSerialMap,
} from '../../core/giftCardEngine.ts';
import type {
  Branch,
  GiftCard,
  GiftCardEffectiveStatus,
  Party,
} from '../../core/types.ts';
import { buildBarcodeSvgSpec } from '../../lib/barcodeSvg.ts';
import { openGiftCardPdfPreview } from '../../lib/giftCardPdf.ts';
import { generateRealQrSvgData } from '../../lib/invoiceQr.ts';
import { printOrganizedPdfReport, exportReportToExcel } from '../../lib/reportExporter.ts';
import type { ERPStateSnapshot } from '../../offline/indexedDbStore.ts';
import { CurrencySymbol } from '../OmrSymbol.tsx';

export interface IssueGiftCardInput {
  code?: string;
  branchId?: string;
  customerId?: string;
  customerName: string;
  customerPhone: string;
  initialBalanceOMR: string;
  message?: string;
  note?: string;
  validityMonths?: number;
}

interface GiftCardsViewProps {
  snapshot: ERPStateSnapshot;
  activeBranchId: string;
  allowedBranches: Branch[];
  isCentralAdmin: boolean;
  canManageGiftCards: boolean;
  canRedeemGiftCards: boolean;
  canViewReports: boolean;
  initialSearchQuery?: string;
  onClearInitialSearch?: () => void;
  onIssueGiftCard: (input: IssueGiftCardInput) => Promise<GiftCard>;
  onTopUpGiftCard: (cardId: string, amountOMR: string, note?: string) => Promise<GiftCard>;
  onRedeemGiftCard: (cardId: string, amountOMR: string, note?: string) => Promise<GiftCard>;
  onExtendGiftCard: (cardId: string, newExpiresAt: string, note?: string) => Promise<GiftCard>;
  onToggleGiftCardStatus: (cardId: string, disable: boolean, note?: string) => Promise<GiftCard>;
  onDeleteGiftCard: (cardId: string) => Promise<void>;
}

type StatusFilter = 'all' | GiftCardEffectiveStatus;
type ReportScope = 'all' | 'active' | 'used' | 'depleted' | 'expired' | 'disabled';

const QrPreviewBox: React.FC<{ value: string; size?: number; className?: string }> = ({
  value,
  size = 132,
  className = '',
}) => {
  const qr = useMemo(() => generateRealQrSvgData(value, 2), [value]);
  return (
    <div
      className={`bg-white border-2 border-amber-500/80 rounded-xl p-2 inline-flex items-center justify-center shrink-0 ${className}`.trim()}
      style={{ width: size, height: size }}
    >
      <svg
        viewBox={`0 0 ${qr.viewBoxSize} ${qr.viewBoxSize}`}
        xmlns="http://www.w3.org/2000/svg"
        shapeRendering="crispEdges"
        className="w-full h-full block"
      >
        <rect width={qr.viewBoxSize} height={qr.viewBoxSize} fill="#FFFFFF" />
        <path d={qr.pathD} fill="#0B3B2E" />
      </svg>
    </div>
  );
};

const BarcodePreviewBox: React.FC<{ value: string; className?: string }> = ({
  value,
  className = '',
}) => {
  const spec = useMemo(
    () => buildBarcodeSvgSpec(value, { barHeight: 24, quietZone: 12, showText: false }),
    [value],
  );
  return (
    <div
      dir="ltr"
      className={`bg-white border border-amber-400/85 rounded-lg px-1.5 pt-1 pb-0.5 w-[142px] shadow-sm ${className}`.trim()}
    >
      <svg
        viewBox={`0 0 ${spec.viewBoxWidth} ${spec.viewBoxHeight}`}
        width="100%"
        height="24"
        preserveAspectRatio="xMidYMid meet"
        shapeRendering="geometricPrecision"
        className="w-full h-6 block"
      >
        <rect x="0" y="0" width={spec.viewBoxWidth} height={spec.viewBoxHeight} fill="#FFFFFF" />
        {spec.rects.map((r, i) => (
          <rect key={i} x={r.x} y={r.y} width={r.width} height={r.height} fill="#000000" />
        ))}
      </svg>
      <div className="font-mono text-[9px] font-extrabold text-[#06211A] text-center tracking-wider leading-tight">
        {value}
      </div>
    </div>
  );
};

function statusStyleClasses(status: GiftCardEffectiveStatus): string {
  switch (status) {
    case 'active':
      return 'text-emerald-700 bg-emerald-50 border-emerald-200';
    case 'depleted':
      return 'text-slate-600 bg-slate-100 border-slate-200';
    case 'expired':
      return 'text-amber-700 bg-amber-50 border-amber-200';
    case 'disabled':
      return 'text-rose-700 bg-rose-50 border-rose-200';
  }
}

export const GiftCardsView: React.FC<GiftCardsViewProps> = ({
  snapshot,
  activeBranchId,
  allowedBranches,
  isCentralAdmin,
  canManageGiftCards,
  canRedeemGiftCards,
  canViewReports,
  initialSearchQuery = '',
  onClearInitialSearch,
  onIssueGiftCard,
  onTopUpGiftCard,
  onRedeemGiftCard,
  onExtendGiftCard,
  onToggleGiftCardStatus,
  onDeleteGiftCard,
}) => {
  const [searchQuery, setSearchQuery] = useState(initialSearchQuery);
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  // Modals state
  const [showIssueModal, setShowIssueModal] = useState(false);
  const [detailsCardId, setDetailsCardId] = useState<string | null>(null);
  const [printCardId, setPrintCardId] = useState<string | null>(null);
  const [printShowBalance, setPrintShowBalance] = useState(true);
  const [printShowPhone, setPrintShowPhone] = useState(true);
  const [printShowMessage, setPrintShowMessage] = useState(true);

  const [topUpCardId, setTopUpCardId] = useState<string | null>(null);
  const [topUpAmount, setTopUpAmount] = useState('');
  const [topUpNote, setTopUpNote] = useState('');

  const [redeemCardId, setRedeemCardId] = useState<string | null>(null);
  const [redeemAmount, setRedeemAmount] = useState('');
  const [redeemNote, setRedeemNote] = useState('');

  const [extendCardId, setExtendCardId] = useState<string | null>(null);
  const [extendMonths, setExtendMonths] = useState<number>(3);
  const [extendCustomDate, setExtendCustomDate] = useState('');
  const [extendNote, setExtendNote] = useState('');

  const [toggleCard, setToggleCard] = useState<GiftCard | null>(null);
  const [toggleNote, setToggleNote] = useState('');
  const [deleteCard, setDeleteCard] = useState<GiftCard | null>(null);

  // Issue form state
  const [issueCustomerId, setIssueCustomerId] = useState('');
  const [issueCustomerName, setIssueCustomerName] = useState('');
  const [issueCustomerPhone, setIssueCustomerPhone] = useState('');
  const [issueCustomerSearch, setIssueCustomerSearch] = useState('');
  const [issueAmount, setIssueAmount] = useState('');
  const [issueCode, setIssueCode] = useState('');
  const [issueMessage, setIssueMessage] = useState('');
  const [issueNote, setIssueNote] = useState('');

  // Report panel state
  const [showReports, setShowReports] = useState(false);
  const [reportScope, setReportScope] = useState<ReportScope>('all');
  const [reportFromDate, setReportFromDate] = useState('');
  const [reportToDate, setReportToDate] = useState('');

  useEffect(() => {
    if (initialSearchQuery) {
      setSearchQuery(initialSearchQuery);
      onClearInitialSearch?.();
    }
  }, [initialSearchQuery, onClearInitialSearch]);

  const allCards = useMemo(() => snapshot.giftCards ?? [], [snapshot.giftCards]);
  const serialByCardId = useMemo(() => resolveGiftCardSerialMap(allCards), [allCards]);
  const branchById = useMemo(() => {
    const map = new Map<string, Branch>();
    for (const b of snapshot.branches) map.set(b.id, b);
    return map;
  }, [snapshot.branches]);
  const branchNameById = useMemo(() => {
    const map = new Map<string, string>();
    for (const b of snapshot.branches) map.set(b.id, b.name);
    return map;
  }, [snapshot.branches]);
  const userNameById = useMemo(() => {
    const map = new Map<string, string>();
    for (const u of snapshot.users ?? []) {
      if (u.uid && u.displayName) map.set(u.uid, u.displayName);
    }
    return map;
  }, [snapshot.users]);

  const scopedCards = allCards;

  const filteredCards = useMemo(() => {
    return scopedCards
      .filter((card) => {
        if (statusFilter !== 'all' && getEffectiveGiftCardStatus(card) !== statusFilter) {
          return false;
        }
        return matchesGiftCardQuery(card, searchQuery);
      })
      .sort((a, b) => b.issuedAt.localeCompare(a.issuedAt));
  }, [scopedCards, statusFilter, searchQuery]);

  const summary = useMemo(() => computeGiftCardSummary(scopedCards), [scopedCards]);

  // All registered customers across the company so global gift cards can link to any customer
  const allCustomers = useMemo<Party[]>(() => {
    const seen = new Set<string>();
    const list: Party[] = [];
    for (const p of snapshot.parties) {
      if (p.partyType !== 'customer' || seen.has(p.id)) continue;
      seen.add(p.id);
      list.push(p);
    }
    return list.sort((a, b) => a.name.localeCompare(b.name, 'ar'));
  }, [snapshot.parties]);

  // Automatic customer lookup triggered when typing a phone number in the issue form
  const phoneSuggestedCustomers = useMemo<Party[]>(() => {
    const norm = normalizePhoneForSearch(issueCustomerPhone);
    if (norm.length < 3) return [];
    const similar = findSimilarCustomersByPhone(allCustomers, issueCustomerPhone);
    if (similar.length > 0) return similar.slice(0, 5).map((m) => m.customer);
    return allCustomers
      .filter((c) => c.phone && normalizePhoneForSearch(c.phone).includes(norm))
      .slice(0, 5);
  }, [allCustomers, issueCustomerPhone]);

  // Searchable customer list picker (Option 2)
  const searchedCustomers = useMemo<Party[]>(() => {
    const q = issueCustomerSearch.trim();
    if (!q) return allCustomers.slice(0, 50);
    return allCustomers.filter((c) => matchesCustomerQuery(c, q)).slice(0, 50);
  }, [allCustomers, issueCustomerSearch]);

  const selectedCustomer = useMemo<Party | null>(
    () => (issueCustomerId ? allCustomers.find((c) => c.id === issueCustomerId) ?? null : null),
    [allCustomers, issueCustomerId],
  );

  const detailsCard = useMemo(
    () => allCards.find((c) => c.id === detailsCardId) ?? null,
    [allCards, detailsCardId],
  );
  const printCard = useMemo(
    () => allCards.find((c) => c.id === printCardId) ?? null,
    [allCards, printCardId],
  );
  const topUpCard = useMemo(
    () => allCards.find((c) => c.id === topUpCardId) ?? null,
    [allCards, topUpCardId],
  );
  const redeemCard = useMemo(
    () => allCards.find((c) => c.id === redeemCardId) ?? null,
    [allCards, redeemCardId],
  );
  const extendCard = useMemo(
    () => allCards.find((c) => c.id === extendCardId) ?? null,
    [allCards, extendCardId],
  );

  // Report filtered cards
  const reportCards = useMemo(() => {
    return scopedCards.filter((card) => {
      const issuedDay = card.issuedAt.slice(0, 10);
      if (reportFromDate && issuedDay < reportFromDate) return false;
      if (reportToDate && issuedDay > reportToDate) return false;
      const eff = getEffectiveGiftCardStatus(card);
      switch (reportScope) {
        case 'active':
          return eff === 'active';
        case 'used':
          return d(card.totalRedeemedOMR).gt(0);
        case 'depleted':
          return eff === 'depleted';
        case 'expired':
          return eff === 'expired';
        case 'disabled':
          return eff === 'disabled';
        default:
          return true;
      }
    });
  }, [scopedCards, reportScope, reportFromDate, reportToDate]);

  const reportSummary = useMemo(() => computeGiftCardSummary(reportCards), [reportCards]);

  const openIssueModal = () => {
    setIssueCustomerId('');
    setIssueCustomerName('');
    setIssueCustomerPhone('');
    setIssueCustomerSearch('');
    setIssueAmount('');
    setIssueMessage('');
    setIssueNote('');
    setIssueCode(generateGiftCardCode(allCards.map((c) => c.code)));
    setShowIssueModal(true);
    setFeedback(null);
  };

  const handleSelectCustomerForIssue = (partyId: string) => {
    setIssueCustomerId(partyId);
    const party = allCustomers.find((p) => p.id === partyId);
    if (party) {
      setIssueCustomerName(party.name);
      setIssueCustomerPhone(party.phone ?? '');
    }
  };

  const handleIssuePhoneChange = (rawPhone: string) => {
    setIssueCustomerPhone(rawPhone);
    const norm = normalizePhoneForSearch(rawPhone);
    // Clear link if user edits phone to no longer match the currently linked customer
    if (issueCustomerId) {
      const current = allCustomers.find((c) => c.id === issueCustomerId);
      if (current && current.phone && normalizePhoneForSearch(current.phone) !== norm) {
        setIssueCustomerId('');
      }
    }
    // Automatically link when an exact normalized phone match is typed and name is empty
    if (norm.length >= 7) {
      const exact = allCustomers.find((c) => {
        if (!c.phone) return false;
        const cn = normalizePhoneForSearch(c.phone);
        return cn === norm || cn === `968${norm}` || `968${cn}` === norm;
      });
      if (exact && !issueCustomerName.trim()) {
        setIssueCustomerId(exact.id);
        setIssueCustomerName(exact.name);
      }
    }
  };

  const handleIssueSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    const cleanPhone = formatPhoneClean(issueCustomerPhone);
    if (!issueCustomerName.trim()) {
      setFeedback({ type: 'err', text: 'يرجى إدخال اسم العميل المستفيد من البطاقة.' });
      return;
    }
    if (normalizePhoneForSearch(cleanPhone).length < 6) {
      setFeedback({ type: 'err', text: 'يرجى إدخال رقم هاتف عميل صحيح (6 أرقام على الأقل).' });
      return;
    }
    const amt = Number(issueAmount);
    if (!Number.isFinite(amt) || amt <= 0) {
      setFeedback({ type: 'err', text: 'يرجى إدخال رصيد صحيح أكبر من صفر.' });
      return;
    }

    setBusy(true);
    try {
      const created = await onIssueGiftCard({
        code: issueCode.trim() || undefined,
        branchId: GLOBAL_GIFT_CARD_BRANCH_ID,
        customerId: issueCustomerId || undefined,
        customerName: issueCustomerName.trim(),
        customerPhone: cleanPhone,
        initialBalanceOMR: toOMR(amt),
        message: issueMessage.trim() || undefined,
        note: issueNote.trim() || undefined,
        validityMonths: GIFT_CARD_DEFAULT_VALIDITY_MONTHS,
      });
      setShowIssueModal(false);
      setFeedback({
        type: 'ok',
        text: `تم إصدار بطاقة الإهداء ${created.code} بنجاح وهي صالحة لمدة 3 أشهر.`,
      });
      setPrintCardId(created.id);
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'تعذر إصدار بطاقة الإهداء.',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleTopUpSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!topUpCard) return;
    const amt = Number(topUpAmount);
    if (!Number.isFinite(amt) || amt <= 0) {
      setFeedback({ type: 'err', text: 'يرجى إدخال مبلغ شحن صحيح أكبر من صفر.' });
      return;
    }
    setBusy(true);
    try {
      await onTopUpGiftCard(topUpCard.id, toOMR(amt), topUpNote.trim() || undefined);
      setFeedback({ type: 'ok', text: `تم إضافة ${toOMR(amt)} إلى البطاقة ${topUpCard.code}.` });
      setTopUpCardId(null);
      setTopUpAmount('');
      setTopUpNote('');
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'تعذر إضافة الرصيد.' });
    } finally {
      setBusy(false);
    }
  };

  const handleRedeemSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!redeemCard) return;
    const amt = Number(redeemAmount);
    if (!Number.isFinite(amt) || amt <= 0) {
      setFeedback({ type: 'err', text: 'يرجى إدخال مبلغ خصم صحيح أكبر من صفر.' });
      return;
    }
    if (d(toOMR(amt)).gt(d(redeemCard.balanceOMR))) {
      setFeedback({ type: 'err', text: 'مبلغ الخصم يتجاوز الرصيد المتاح في البطاقة.' });
      return;
    }
    setBusy(true);
    try {
      await onRedeemGiftCard(redeemCard.id, toOMR(amt), redeemNote.trim() || undefined);
      setFeedback({ type: 'ok', text: `تم خصم ${toOMR(amt)} من البطاقة ${redeemCard.code}.` });
      setRedeemCardId(null);
      setRedeemAmount('');
      setRedeemNote('');
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'تعذر خصم الرصيد.' });
    } finally {
      setBusy(false);
    }
  };

  const handleExtendSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!extendCard) return;
    const nowIso = new Date().toISOString();
    const baseIso =
      Date.parse(extendCard.expiresAt) > Date.now() ? extendCard.expiresAt : nowIso;
    const newExpiresAt = extendCustomDate
      ? new Date(`${extendCustomDate}T23:59:59.000Z`).toISOString()
      : addMonthsToIso(baseIso, extendMonths);

    setBusy(true);
    try {
      await onExtendGiftCard(extendCard.id, newExpiresAt, extendNote.trim() || undefined);
      setFeedback({
        type: 'ok',
        text: `تم تمديد صلاحية البطاقة ${extendCard.code} حتى ${newExpiresAt.slice(0, 10)}.`,
      });
      setExtendCardId(null);
      setExtendCustomDate('');
      setExtendNote('');
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'تعذر تمديد الصلاحية.' });
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmToggle = async () => {
    if (!toggleCard) return;
    const disable = toggleCard.status !== 'disabled';
    setBusy(true);
    try {
      await onToggleGiftCardStatus(toggleCard.id, disable, toggleNote.trim() || undefined);
      setFeedback({
        type: 'ok',
        text: disable
          ? `تم إيقاف البطاقة ${toggleCard.code}.`
          : `تم إعادة تفعيل البطاقة ${toggleCard.code}.`,
      });
      setToggleCard(null);
      setToggleNote('');
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'تعذر تحديث حالة البطاقة.',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteCard) return;
    setBusy(true);
    try {
      await onDeleteGiftCard(deleteCard.id);
      setFeedback({ type: 'ok', text: `تم حذف البطاقة ${deleteCard.code} نهائياً.` });
      setDeleteCard(null);
      if (detailsCardId === deleteCard.id) setDetailsCardId(null);
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'تعذر حذف البطاقة.' });
    } finally {
      setBusy(false);
    }
  };

  const handleExportReport = (mode: 'pdf' | 'excel') => {
    const scopeLabel: Record<ReportScope, string> = {
      all: 'تقرير بطاقات الإهداء الشامل',
      active: 'تقرير بطاقات الإهداء النشطة والرصيد المتاح',
      used: 'تقرير بطاقات الإهداء المستخدمة',
      depleted: 'تقرير بطاقات الإهداء النافذة (المستخدمة بالكامل)',
      expired: 'تقرير بطاقات الإهداء منتهية الصلاحية',
      disabled: 'تقرير بطاقات الإهداء الموقوفة',
    };
    const dataset = buildGiftCardReportDataset(reportCards, {
      reportTitle: scopeLabel[reportScope],
      branchNameById,
      userNameById,
    });
    const branchScopeLabel = 'جميع الفروع';
    const dateRangeLabel =
      reportFromDate || reportToDate
        ? `${reportFromDate || 'البداية'} — ${reportToDate || 'اليوم'}`
        : 'كل الفترات';
    const meta = {
      companyProfile: snapshot.companyProfile,
      branchScopeLabel,
      dateRangeLabel,
    };
    if (mode === 'pdf') {
      printOrganizedPdfReport(dataset, meta);
    } else {
      exportReportToExcel(dataset, meta);
    }
  };

  const companyName = snapshot.companyProfile?.companyName || 'TURTLE ERP للأحذية';
  const companyLogoUrl = resolveCompanyLogoUrl(snapshot.companyProfile?.logoDataUrl);

  return (
    <div className="space-y-5">
      {/* Header & Top Actions */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-extrabold text-slate-900 flex items-center gap-2">
            <CreditCard className="w-5 h-5 text-emerald-700" />
            بطاقات الإهداء
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            بطاقات رصيد مرتبطة برقم هاتف العميل برمز QR وكود خاص — صلاحية افتراضية 3 أشهر من تاريخ التسجيل.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {canViewReports && (
            <button
              type="button"
              onClick={() => setShowReports((prev) => !prev)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50 transition-colors cursor-pointer"
            >
              <FileText className="w-4 h-4 text-slate-600" />
              التقارير وتصدير PDF
            </button>
          )}
          {canManageGiftCards && (
            <button
              type="button"
              onClick={openIssueModal}
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-800 px-4 py-2 text-xs font-bold text-white hover:bg-emerald-900 transition-colors cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              إصدار بطاقة إهداء
            </button>
          )}
        </div>
      </div>

      {/* Feedback Banner */}
      {feedback && (
        <div
          className={`flex items-center justify-between gap-3 rounded-lg border px-4 py-2.5 text-xs font-semibold ${
            feedback.type === 'ok'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
              : 'border-rose-200 bg-rose-50 text-rose-800'
          }`}
        >
          <span>{feedback.text}</span>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            className="text-current opacity-70 hover:opacity-100 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* KPI Summary Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-6 gap-3">
        <div className="rounded-xl border border-slate-200 bg-white p-3.5">
          <div className="text-[11px] font-semibold text-slate-500">إجمالي البطاقات</div>
          <div className="text-xl font-extrabold text-slate-900 font-mono-num mt-1">
            {summary.totalCount}
          </div>
        </div>
        <div className="rounded-xl border border-emerald-200 bg-emerald-50/40 p-3.5">
          <div className="text-[11px] font-semibold text-emerald-700">بطاقات نشطة</div>
          <div className="text-xl font-extrabold text-emerald-800 font-mono-num mt-1">
            {summary.activeCount}
          </div>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-3.5">
          <div className="text-[11px] font-semibold text-slate-500">إجمالي المشحون</div>
          <div className="text-lg font-extrabold text-slate-900 font-mono-num mt-1 flex items-center gap-1">
            {summary.totalLoadedOMR} <CurrencySymbol code="OMR" />
          </div>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-3.5">
          <div className="text-[11px] font-semibold text-slate-500">إجمالي المستخدم</div>
          <div className="text-lg font-extrabold text-slate-800 font-mono-num mt-1 flex items-center gap-1">
            {summary.totalRedeemedOMR} <CurrencySymbol code="OMR" />
          </div>
        </div>
        <div className="rounded-xl border border-amber-200 bg-amber-50/40 p-3.5">
          <div className="text-[11px] font-semibold text-amber-800">الرصيد المتاح النشط</div>
          <div className="text-lg font-extrabold text-amber-900 font-mono-num mt-1 flex items-center gap-1">
            {summary.activeRemainingOMR} <CurrencySymbol code="OMR" />
          </div>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-3.5">
          <div className="text-[11px] font-semibold text-slate-500">نافذة / منتهية / موقوفة</div>
          <div className="text-lg font-extrabold text-slate-700 font-mono-num mt-1">
            {summary.depletedCount} / {summary.expiredCount} / {summary.disabledCount}
          </div>
        </div>
      </div>

      {/* Collapsible Reports & PDF Export Panel */}
      {canViewReports && showReports && (
        <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-3">
            <div>
              <h3 className="text-sm font-bold text-slate-900">تقارير بطاقات الإهداء</h3>
              <p className="text-xs text-slate-500">
                استخراج تقارير عن البطاقات، الرصيد المتاح، المستخدم، والنافذ أو المنتهي بصيغة PDF أو Excel.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => handleExportReport('pdf')}
                className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-800 px-3.5 py-2 text-xs font-bold text-white hover:bg-emerald-900 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                تصدير PDF
              </button>
              <button
                type="button"
                onClick={() => handleExportReport('excel')}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-700" />
                تصدير Excel
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                نوع التقرير
              </label>
              <select
                value={reportScope}
                onChange={(e) => setReportScope(e.target.value as ReportScope)}
                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-800"
              >
                <option value="all">كل البطاقات (شامل)</option>
                <option value="active">البطاقات النشطة والرصيد المتاح</option>
                <option value="used">البطاقات المستخدمة (كلياً أو جزئياً)</option>
                <option value="depleted">البطاقات النافذة</option>
                <option value="expired">البطاقات منتهية الصلاحية</option>
                <option value="disabled">البطاقات الموقوفة</option>
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                من تاريخ التسجيل
              </label>
              <input
                type="date"
                value={reportFromDate}
                onChange={(e) => setReportFromDate(e.target.value)}
                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-800"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                إلى تاريخ التسجيل
              </label>
              <input
                type="date"
                value={reportToDate}
                onChange={(e) => setReportToDate(e.target.value)}
                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-800"
              />
            </div>
            <div className="rounded-lg border border-slate-200 bg-white px-3 py-2 flex flex-col justify-center">
              <div className="text-[10px] font-semibold text-slate-500">نتائج التقرير المحدد</div>
              <div className="text-xs font-bold text-slate-900 font-mono-num mt-0.5">
                {reportSummary.totalCount} بطاقة · متبقي {reportSummary.totalRemainingOMR}{' '}
                <CurrencySymbol code="OMR" />
              </div>
              <div className="text-[10px] text-slate-500 font-mono-num">
                الرصيد المستخدم: {reportSummary.totalRedeemedOMR} <CurrencySymbol code="OMR" />
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Search & Filters Bar */}
      <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
        <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-center">
          <div className="md:col-span-9 relative">
            <Search className="w-4 h-4 text-slate-400 absolute top-1/2 -translate-y-1/2 start-3 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="ابحث برقم هاتف العميل، كود البطاقة، الرقم التسلسلي، الاسم، أو امسح QR / الباركود..."
              className="w-full rounded-lg border border-slate-200 bg-slate-50 ps-9 pe-8 py-2.5 text-xs text-slate-900 focus:bg-white focus:border-emerald-500 outline-none"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                className="absolute top-1/2 -translate-y-1/2 end-2.5 text-slate-400 hover:text-slate-600 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <div className="md:col-span-3 flex items-center justify-end text-xs text-slate-500">
            عرض <span className="font-mono-num font-bold text-slate-800 mx-1">{filteredCards.length}</span> من{' '}
            <span className="font-mono-num font-bold text-slate-800 mx-1">{scopedCards.length}</span>
          </div>
        </div>

        {/* Status Filter Tabs */}
        <div className="flex flex-wrap gap-1.5 border-t border-slate-100 pt-3">
          {(
            [
              { id: 'all', label: 'الكل', count: summary.totalCount },
              { id: 'active', label: 'نشطة', count: summary.activeCount },
              { id: 'depleted', label: 'نافذة', count: summary.depletedCount },
              { id: 'expired', label: 'منتهية الصلاحية', count: summary.expiredCount },
              { id: 'disabled', label: 'موقوفة', count: summary.disabledCount },
            ] as Array<{ id: StatusFilter; label: string; count: number }>
          ).map((tab) => {
            const active = statusFilter === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setStatusFilter(tab.id)}
                className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-bold transition-colors cursor-pointer ${
                  active
                    ? 'border-emerald-700 bg-emerald-800 text-white'
                    : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                }`}
              >
                <span>{tab.label}</span>
                <span className={`font-mono-num text-[10px] ${active ? 'text-emerald-200' : 'text-slate-400'}`}>
                  {tab.count}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Gift Cards Table */}
      <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
        {filteredCards.length === 0 ? (
          <div className="p-10 text-center space-y-2">
            <CreditCard className="w-8 h-8 text-slate-300 mx-auto" />
            <div className="text-sm font-bold text-slate-700">لا توجد بطاقات إهداء مطابقة</div>
            <p className="text-xs text-slate-500">
              {canManageGiftCards
                ? 'اضغط على زر "إصدار بطاقة إهداء" لإنشاء بطاقة جديدة مرتبطة برقم هاتف العميل.'
                : 'جرّب البحث برقم هاتف آخر أو كود البطاقة.'}
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-start">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="py-3 px-4 font-bold text-start">كود البطاقة</th>
                  <th className="py-3 px-4 font-bold text-start">العميل / رقم الهاتف</th>
                  <th className="py-3 px-4 font-bold text-start">منشئ البطاقة</th>
                  <th className="py-3 px-4 font-bold text-start">آخر خصم (الفرع / المستخدم)</th>
                  <th className="py-3 px-4 font-bold text-start">التسجيل / الانتهاء</th>
                  <th className="py-3 px-4 font-bold text-start">المشحون</th>
                  <th className="py-3 px-4 font-bold text-start">الرصيد المستخدم</th>
                  <th className="py-3 px-4 font-bold text-start">الرصيد المتبقي</th>
                  <th className="py-3 px-4 font-bold text-start">الحالة</th>
                  <th className="py-3 px-4 font-bold text-center">إجراءات</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredCards.map((card) => {
                  const eff = getEffectiveGiftCardStatus(card);
                  const redeemable = isGiftCardRedeemable(card);
                  const daysLeft = getGiftCardDaysRemaining(card.expiresAt);
                  const totalLoaded = addOMR(card.initialBalanceOMR, card.totalToppedUpOMR);
                  const creatorName = resolveGiftCardCreatorName(card, userNameById);
                  const lastRedeem = getLatestGiftCardRedemption(card, branchNameById, userNameById);

                  return (
                    <tr key={card.id} className="hover:bg-slate-50/70 transition-colors">
                      <td className="py-3 px-4">
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => setDetailsCardId(card.id)}
                            title="عرض QR وتفاصيل البطاقة"
                            className="p-1.5 rounded-lg border border-slate-200 bg-white text-emerald-700 hover:bg-emerald-50 cursor-pointer"
                          >
                            <QrCode className="w-4 h-4" />
                          </button>
                          <div className="min-w-0">
                            <div className="font-mono font-extrabold text-slate-900 tracking-wide" dir="ltr">
                              {card.code}
                            </div>
                            <div className="font-mono text-[10px] font-semibold text-slate-500" dir="ltr">
                              {serialByCardId.get(card.id) || card.serialNumber || '—'}
                            </div>
                          </div>
                        </div>
                      </td>
                      <td className="py-3 px-4">
                        <div className="font-bold text-slate-900">{card.customerName}</div>
                        <div className="text-[11px] text-slate-500 font-mono-num" dir="ltr">
                          {card.customerPhone}
                        </div>
                      </td>
                      <td className="py-3 px-4 text-slate-700">
                        <div className="font-semibold text-slate-800 whitespace-nowrap">
                          {creatorName}
                        </div>
                      </td>
                      <td className="py-3 px-4 text-slate-600">
                        {lastRedeem ? (
                          <div className="space-y-0.5">
                            <div className="font-semibold text-slate-800 whitespace-nowrap">
                              {lastRedeem.branchLabel}
                            </div>
                            <div className="text-[11px] text-slate-500 whitespace-nowrap">
                              {lastRedeem.performedByName}
                            </div>
                          </div>
                        ) : (
                          <span className="text-[11px] text-slate-400">لم يُخصم بعد</span>
                        )}
                      </td>
                      <td className="py-3 px-4">
                        <div className="font-mono-num text-slate-600" dir="ltr">
                          {card.issuedAt.slice(0, 10)}
                        </div>
                        <div className="flex items-center gap-1.5 text-[11px]">
                          <span className="font-mono-num font-semibold text-slate-800" dir="ltr">
                            {card.expiresAt.slice(0, 10)}
                          </span>
                          {eff === 'active' && (
                            <span
                              className={`text-[10px] font-semibold ${
                                daysLeft <= 14 ? 'text-amber-700' : 'text-emerald-700'
                              }`}
                            >
                              ({daysLeft} يوم)
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="py-3 px-4 font-mono-num text-slate-700">
                        {toOMR(totalLoaded)} <CurrencySymbol code={card.currencyCode} />
                      </td>
                      <td className="py-3 px-4 font-mono-num text-slate-600">
                        {toOMR(card.totalRedeemedOMR)} <CurrencySymbol code={card.currencyCode} />
                      </td>
                      <td className="py-3 px-4 font-mono-num font-extrabold text-emerald-800">
                        {toOMR(card.balanceOMR)} <CurrencySymbol code={card.currencyCode} />
                      </td>
                      <td className="py-3 px-4">
                        <span
                          className={`inline-block rounded-md border px-2 py-0.5 text-[11px] font-bold whitespace-nowrap ${statusStyleClasses(eff)}`}
                        >
                          {getGiftCardStatusLabelAr(eff)}
                        </span>
                      </td>
                      <td className="py-3 px-4">
                        <div className="flex items-center justify-center gap-1 flex-wrap">
                          <button
                            type="button"
                            onClick={() => setDetailsCardId(card.id)}
                            title="عرض التفاصيل وسجل العمليات"
                            className="p-1.5 rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-100 cursor-pointer"
                          >
                            <Eye className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setPrintCardId(card.id);
                              setPrintShowBalance(true);
                              setPrintShowPhone(true);
                              setPrintShowMessage(true);
                            }}
                            title="تصدير البطاقة PDF / طباعة"
                            className="p-1.5 rounded-lg border border-slate-200 bg-white text-emerald-700 hover:bg-emerald-50 cursor-pointer"
                          >
                            <Printer className="w-3.5 h-3.5" />
                          </button>
                          {canRedeemGiftCards && (
                            <button
                              type="button"
                              disabled={!redeemable}
                              onClick={() => {
                                setRedeemCardId(card.id);
                                setRedeemAmount('');
                                setRedeemNote('');
                              }}
                              title="خصم رصيد من البطاقة"
                              className="p-1.5 rounded-lg border border-amber-200 bg-amber-50 text-amber-800 hover:bg-amber-100 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                            >
                              <MinusCircle className="w-3.5 h-3.5" />
                            </button>
                          )}
                          {canManageGiftCards && (
                            <>
                              <button
                                type="button"
                                onClick={() => {
                                  setTopUpCardId(card.id);
                                  setTopUpAmount('');
                                  setTopUpNote('');
                                }}
                                title="إضافة رصيد للبطاقة"
                                className="p-1.5 rounded-lg border border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100 cursor-pointer"
                              >
                                <PlusCircle className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setExtendCardId(card.id);
                                  setExtendMonths(3);
                                  setExtendCustomDate('');
                                  setExtendNote('');
                                }}
                                title="تمديد صلاحية البطاقة"
                                className="p-1.5 rounded-lg border border-sky-200 bg-sky-50 text-sky-800 hover:bg-sky-100 cursor-pointer"
                              >
                                <CalendarPlus className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setToggleCard(card);
                                  setToggleNote('');
                                }}
                                title={card.status === 'disabled' ? 'إعادة تفعيل البطاقة' : 'إيقاف البطاقة'}
                                className={`p-1.5 rounded-lg border cursor-pointer ${
                                  card.status === 'disabled'
                                    ? 'border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
                                    : 'border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100'
                                }`}
                              >
                                {card.status === 'disabled' ? (
                                  <CheckCircle2 className="w-3.5 h-3.5" />
                                ) : (
                                  <Ban className="w-3.5 h-3.5" />
                                )}
                              </button>
                              <button
                                type="button"
                                onClick={() => setDeleteCard(card)}
                                title="حذف البطاقة"
                                className="p-1.5 rounded-lg border border-rose-200 bg-white text-rose-600 hover:bg-rose-50 cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Modal 1: Issue New Gift Card */}
      {showIssueModal && canManageGiftCards && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-2 sm:p-4">
          <div className="bg-white rounded-2xl border border-slate-200 w-full max-w-lg max-h-[92dvh] overflow-y-auto shadow-xl">
            <div className="flex items-center justify-between px-5 py-4 border-b border-slate-100">
              <div>
                <h3 className="text-sm font-extrabold text-slate-900">إصدار بطاقة إهداء جديدة</h3>
                <p className="text-[11px] text-slate-500">
                  تُصدر البطاقة بصلاحية افتراضية 3 أشهر من اليوم وتُربط برقم هاتف العميل.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowIssueModal(false)}
                className="p-1.5 text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleIssueSubmit} className="p-5 space-y-4">
              <div className="rounded-lg border border-emerald-200 bg-emerald-50/70 px-3 py-2 text-[11px] font-semibold text-emerald-800 flex items-center justify-between gap-2">
                <span>مفعّلة تلقائياً في جميع الفروع</span>
                <span className="font-mono text-[10px] text-emerald-700">OMR</span>
              </div>

              {/* Option 1: Customer Phone (auto-searches customer directory) + Name */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    رقم هاتف العميل *
                  </label>
                  <input
                    type="tel"
                    required
                    dir="ltr"
                    value={issueCustomerPhone}
                    onChange={(e) => handleIssuePhoneChange(e.target.value)}
                    placeholder="9689XXXXXXX"
                    className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-mono-num text-slate-900 focus:border-emerald-500 outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    اسم العميل المستفيد *
                  </label>
                  <input
                    type="text"
                    required
                    value={issueCustomerName}
                    onChange={(e) => setIssueCustomerName(e.target.value)}
                    placeholder="مثال: أحمد الهنائي"
                    className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 focus:border-emerald-500 outline-none"
                  />
                </div>
              </div>

              {/* Linked customer status badge */}
              {selectedCustomer && (
                <div className="rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-2 flex items-center justify-between gap-2 text-xs">
                  <div className="flex items-center gap-2 text-emerald-900 font-semibold min-w-0">
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                    <span className="truncate">
                      مرتبط بالعميل: <strong>{selectedCustomer.name}</strong>
                      {selectedCustomer.phone ? (
                        <span className="ms-1.5 font-mono-num text-[11px] text-emerald-700" dir="ltr">
                          {selectedCustomer.phone}
                        </span>
                      ) : null}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setIssueCustomerId('')}
                    className="text-[11px] font-bold text-slate-600 hover:text-red-600 shrink-0 cursor-pointer"
                  >
                    إلغاء الربط
                  </button>
                </div>
              )}

              {/* Automatic phone search suggestions */}
              {phoneSuggestedCustomers.length > 0 && !selectedCustomer && (
                <div className="rounded-lg border border-amber-200 bg-amber-50/70 p-2.5 space-y-1.5">
                  <div className="text-[11px] font-bold text-amber-900">
                    تم العثور على عملاء مطابقين لرقم الهاتف — اضغط للاختيار والربط:
                  </div>
                  <div className="space-y-1">
                    {phoneSuggestedCustomers.map((c) => (
                      <button
                        key={c.id}
                        type="button"
                        onClick={() => handleSelectCustomerForIssue(c.id)}
                        className="w-full flex items-center justify-between gap-2 rounded-md border border-amber-200 bg-white px-2.5 py-1.5 text-start text-xs hover:border-emerald-500 hover:bg-emerald-50 transition-colors cursor-pointer"
                      >
                        <div className="min-w-0">
                          <div className="font-bold text-slate-900 truncate">{c.name}</div>
                          {c.phone && (
                            <div className="text-[11px] font-mono-num text-slate-500" dir="ltr">
                              {c.phone}
                            </div>
                          )}
                        </div>
                        <span className="text-[11px] font-bold text-emerald-700 shrink-0">
                          اختيار العميل
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* Option 2: Searchable Registered Customer Picker */}
              <div className="rounded-lg border border-slate-200 bg-slate-50/80 p-3 space-y-2">
                <label className="block text-[11px] font-bold text-slate-700">
                  أو ابحث واختر من قائمة العملاء المسجلين (اختياري)
                </label>
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute top-1/2 -translate-y-1/2 start-2.5 pointer-events-none" />
                  <input
                    type="text"
                    value={issueCustomerSearch}
                    onChange={(e) => setIssueCustomerSearch(e.target.value)}
                    placeholder="ابحث بالاسم أو رقم الهاتف في قائمة العملاء..."
                    className="w-full rounded-lg border border-slate-200 bg-white ps-8 pe-7 py-1.5 text-xs text-slate-900 focus:border-emerald-500 outline-none"
                  />
                  {issueCustomerSearch && (
                    <button
                      type="button"
                      onClick={() => setIssueCustomerSearch('')}
                      className="absolute top-1/2 -translate-y-1/2 end-2 text-slate-400 hover:text-slate-600 cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
                <select
                  value={issueCustomerId}
                  onChange={(e) => handleSelectCustomerForIssue(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900"
                >
                  <option value="">-- إدخال عميل جديد يدوياً ({searchedCustomers.length}) --</option>
                  {searchedCustomers.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name} {c.phone ? `(${c.phone})` : ''}
                    </option>
                  ))}
                </select>
                {issueCustomerSearch.trim() && searchedCustomers.length > 0 && (
                  <div className="max-h-32 overflow-y-auto space-y-1 pt-1">
                    {searchedCustomers.slice(0, 6).map((c) => {
                      const isPicked = issueCustomerId === c.id;
                      return (
                        <button
                          key={c.id}
                          type="button"
                          onClick={() => handleSelectCustomerForIssue(c.id)}
                          className={`w-full flex items-center justify-between gap-2 rounded-md border px-2.5 py-1.5 text-start text-xs transition-colors cursor-pointer ${
                            isPicked
                              ? 'border-emerald-500 bg-emerald-50 text-emerald-900'
                              : 'border-slate-200 bg-white hover:border-emerald-400 hover:bg-emerald-50/50'
                          }`}
                        >
                          <span className="font-bold truncate">{c.name}</span>
                          <span className="font-mono-num text-[11px] text-slate-500 shrink-0" dir="ltr">
                            {c.phone || '—'}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    رصيد البطاقة (OMR) *
                  </label>
                  <input
                    type="text"
                    inputMode="decimal"
                    required
                    dir="ltr"
                    value={issueAmount}
                    onChange={(e) => setIssueAmount(e.target.value)}
                    placeholder="25.000"
                    className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-mono-num font-bold text-slate-900"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    كود البطاقة المميز
                  </label>
                  <div className="flex gap-1.5">
                    <input
                      type="text"
                      dir="ltr"
                      value={issueCode}
                      onChange={(e) => setIssueCode(e.target.value.toUpperCase())}
                      className="flex-1 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-mono font-bold text-slate-900"
                    />
                    <button
                      type="button"
                      onClick={() => setIssueCode(generateGiftCardCode(allCards.map((c) => c.code)))}
                      title="توليد كود جديد"
                      className="px-2.5 rounded-lg border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 cursor-pointer"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  رسالة الإهداء (تظهر على البطاقة المطبوعة — اختياري)
                </label>
                <input
                  type="text"
                  value={issueMessage}
                  onChange={(e) => setIssueMessage(e.target.value)}
                  placeholder="مثال: كل عام وأنتم بخير، نتمنى لكم أطيب الأوقات"
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  ملاحظة داخلية (اختياري)
                </label>
                <input
                  type="text"
                  value={issueNote}
                  onChange={(e) => setIssueNote(e.target.value)}
                  placeholder="سبب الإصدار أو مرجع الدفع"
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900"
                />
              </div>

              <div className="rounded-lg border border-emerald-200 bg-emerald-50/50 px-3 py-2 text-[11px] text-emerald-800 font-semibold">
                تاريخ الانتهاء التلقائي (3 أشهر):{' '}
                <span className="font-mono-num" dir="ltr">
                  {addMonthsToIso(new Date().toISOString(), GIFT_CARD_DEFAULT_VALIDITY_MONTHS).slice(0, 10)}
                </span>
              </div>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setShowIssueModal(false)}
                  className="rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs font-bold text-slate-600 hover:bg-slate-50 cursor-pointer"
                >
                  إلغاء
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  className="rounded-lg bg-emerald-800 px-5 py-2 text-xs font-bold text-white hover:bg-emerald-900 disabled:opacity-60 cursor-pointer"
                >
                  {busy ? 'جارٍ الإصدار...' : 'إصدار وحفظ البطاقة'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal 2: Card Details, QR & Transactions History */}
      {detailsCard && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-2 sm:p-4">
          <div className="bg-white rounded-2xl border border-slate-200 w-full max-w-2xl max-h-[92dvh] overflow-y-auto shadow-xl">
            <div className="flex items-center justify-between px-5 py-4 border-b border-slate-100">
              <div>
                <h3 className="text-sm font-extrabold text-slate-900">
                  تفاصيل البطاقة <span className="font-mono" dir="ltr">{detailsCard.code}</span>
                </h3>
                <p className="text-[11px] text-slate-500">
                  {detailsCard.customerName} · <span dir="ltr">{detailsCard.customerPhone}</span>
                </p>
              </div>
              <button
                type="button"
                onClick={() => setDetailsCardId(null)}
                className="p-1.5 text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-5">
              <div className="flex flex-wrap items-center gap-5 rounded-xl border border-emerald-900/15 bg-gradient-to-br from-[#0E4A39] to-[#06211A] p-5 text-[#F7F1E1]">
                <QrPreviewBox value={buildGiftCardQrPayload(detailsCard.code)} size={126} />
                <div className="flex-1 min-w-0 w-full sm:w-auto sm:min-w-[200px] space-y-2">
                  <div className="text-[11px] text-[#E3C76A] font-bold">الرصيد المتبقي</div>
                  <div className="text-3xl font-extrabold font-mono-num text-white flex items-center gap-1.5" dir="ltr">
                    {toOMR(detailsCard.balanceOMR)}{' '}
                    <span className="text-[#E3C76A] text-xl">
                      <CurrencySymbol code={detailsCard.currencyCode} />
                    </span>
                  </div>
                  <div className="text-xs text-[#F7F1E1]/85 flex flex-wrap items-center gap-x-4 gap-y-1">
                    <span>
                      كود البطاقة:{' '}
                      <span className="font-mono font-bold text-[#F0D98B]" dir="ltr">
                        {detailsCard.code}
                      </span>
                    </span>
                    <span>
                      الرقم التسلسلي:{' '}
                      <span className="font-mono font-bold text-[#F0D98B]" dir="ltr">
                        {serialByCardId.get(detailsCard.id) || detailsCard.serialNumber || '—'}
                      </span>
                    </span>
                  </div>
                  <div className="grid grid-cols-1 min-[380px]:grid-cols-3 gap-2 pt-1 text-[11px]">
                    <div>
                      <span className="text-[#E3C76A]/90 block">التسجيل</span>
                      <span className="font-mono-num" dir="ltr">{detailsCard.issuedAt.slice(0, 10)}</span>
                    </div>
                    <div>
                      <span className="text-[#E3C76A]/90 block">الانتهاء</span>
                      <span className="font-mono-num" dir="ltr">{detailsCard.expiresAt.slice(0, 10)}</span>
                    </div>
                    <div>
                      <span className="text-[#E3C76A]/90 block">منشئ البطاقة</span>
                      <span className="font-semibold text-white">
                        {resolveGiftCardCreatorName(detailsCard, userNameById)}
                      </span>
                    </div>
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setPrintCardId(detailsCard.id);
                    setPrintShowBalance(true);
                    setPrintShowPhone(true);
                    setPrintShowMessage(true);
                  }}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-800 px-3.5 py-2 text-xs font-bold text-white hover:bg-emerald-900 cursor-pointer"
                >
                  <Printer className="w-3.5 h-3.5" />
                  تصدير البطاقة PDF / طباعة
                </button>
                {canRedeemGiftCards && isGiftCardRedeemable(detailsCard) && (
                  <button
                    type="button"
                    onClick={() => {
                      setRedeemCardId(detailsCard.id);
                      setRedeemAmount('');
                      setRedeemNote('');
                    }}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-amber-300 bg-amber-50 px-3.5 py-2 text-xs font-bold text-amber-800 hover:bg-amber-100 cursor-pointer"
                  >
                    <MinusCircle className="w-3.5 h-3.5" />
                    خصم رصيد
                  </button>
                )}
              </div>

              <div>
                <h4 className="text-xs font-bold text-slate-900 flex items-center gap-1.5 mb-2">
                  <History className="w-4 h-4 text-slate-500" />
                  سجل حركات البطاقة ({detailsCard.transactions.length})
                </h4>
                {detailsCard.transactions.length === 0 ? (
                  <div className="text-xs text-slate-500 py-4 text-center border border-slate-100 rounded-lg">
                    لا توجد حركات مسجلة بعد.
                  </div>
                ) : (
                  <div className="border border-slate-200 rounded-xl overflow-x-auto">
                    <table className="w-full text-xs">
                      <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                        <tr>
                          <th className="py-2 px-3 text-start font-bold">التاريخ</th>
                          <th className="py-2 px-3 text-start font-bold">العملية</th>
                          <th className="py-2 px-3 text-start font-bold">المبلغ</th>
                          <th className="py-2 px-3 text-start font-bold">الرصيد بعد</th>
                          <th className="py-2 px-3 text-start font-bold">الفرع</th>
                          <th className="py-2 px-3 text-start font-bold">المستخدم</th>
                          <th className="py-2 px-3 text-start font-bold">الملاحظة / المرجع</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {detailsCard.transactions.map((tx) => {
                          const txBranchLabel =
                            !tx.branchId || tx.branchId === GLOBAL_GIFT_CARD_BRANCH_ID
                              ? '—'
                              : branchNameById.get(tx.branchId) ?? tx.branchId;
                          const txUserLabel =
                            tx.performedByName?.trim() ||
                            (tx.performedBy ? userNameById.get(tx.performedBy) : undefined) ||
                            tx.performedBy?.trim() ||
                            '—';
                          return (
                            <tr key={tx.id}>
                              <td className="py-2 px-3 font-mono-num text-slate-600 whitespace-nowrap" dir="ltr">
                                {tx.createdAt.slice(0, 16).replace('T', ' ')}
                              </td>
                              <td className="py-2 px-3 font-semibold text-slate-800 whitespace-nowrap">
                                {getGiftCardTxTypeLabelAr(tx.type)}
                              </td>
                              <td className="py-2 px-3 font-mono-num font-bold text-slate-900 whitespace-nowrap">
                                {d(tx.amountOMR).gt(0) ? (
                                  <>
                                    {toOMR(tx.amountOMR)} <CurrencySymbol code={detailsCard.currencyCode} />
                                  </>
                                ) : (
                                  '—'
                                )}
                              </td>
                              <td className="py-2 px-3 font-mono-num text-emerald-800 font-bold whitespace-nowrap">
                                {toOMR(tx.balanceAfterOMR)} <CurrencySymbol code={detailsCard.currencyCode} />
                              </td>
                              <td className="py-2 px-3 text-slate-700 font-medium whitespace-nowrap">
                                {txBranchLabel}
                              </td>
                              <td className="py-2 px-3 text-slate-700 font-medium whitespace-nowrap">
                                {txUserLabel}
                              </td>
                              <td className="py-2 px-3 text-slate-500">
                                {tx.invoiceNumber ? `فاتورة: ${tx.invoiceNumber}` : ''}
                                {tx.invoiceNumber && tx.note ? ' · ' : ''}
                                {tx.note || '—'}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Modal 3: Luxury Gift Card Print / PDF Export with Hide Balance & Phone Toggles */}
      {printCard && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-2 sm:p-4">
          <div className="bg-white rounded-2xl border border-slate-200 w-full max-w-2xl max-h-[92dvh] overflow-y-auto shadow-xl">
            <div className="flex items-center justify-between px-5 py-4 border-b border-slate-100">
              <div>
                <h3 className="text-sm font-extrabold text-slate-900">تصدير بطاقة الإهداء PDF / طباعة</h3>
                <p className="text-[11px] text-slate-500">
                  يمكنك إظهار أو إخفاء الرصيد ورقم الهاتف قبل الطباعة أو التصدير كملف PDF.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPrintCardId(null)}
                className="p-1.5 text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4">
              {/* Toggle Controls */}
              <div className="flex flex-wrap items-center gap-4 rounded-xl border border-slate-200 bg-slate-50 px-4 py-3">
                <label className="inline-flex items-center gap-2 text-xs font-bold text-slate-800 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={printShowBalance}
                    onChange={(e) => setPrintShowBalance(e.target.checked)}
                    className="rounded border-slate-300"
                  />
                  إظهار الرصيد
                </label>
                <label className="inline-flex items-center gap-2 text-xs font-bold text-slate-800 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={printShowPhone}
                    onChange={(e) => setPrintShowPhone(e.target.checked)}
                    className="rounded border-slate-300"
                  />
                  إظهار رقم الهاتف
                </label>
                {printCard.message && (
                  <label className="inline-flex items-center gap-2 text-xs font-bold text-slate-800 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={printShowMessage}
                      onChange={(e) => setPrintShowMessage(e.target.checked)}
                      className="rounded border-slate-300"
                    />
                    إظهار رسالة الإهداء
                  </label>
                )}
              </div>

              {/* Live Boutique Card Preview */}
              <div className="relative rounded-2xl border border-amber-400/70 bg-gradient-to-br from-[#0E4A39] via-[#093327] to-[#06211A] p-4 sm:p-6 text-[#F7F1E1] shadow-lg overflow-hidden">
                <div className="absolute inset-2.5 rounded-xl border border-amber-400/30 pointer-events-none" />
                <div className="relative z-10 flex flex-wrap items-center justify-between gap-3 sm:gap-4 pb-4 border-b border-amber-400/25">
                  <div className="flex items-center gap-3">
                    {snapshot.companyProfile?.showLogoOnReceipt !== false && (
                      <div className="w-12 h-12 rounded-xl bg-white p-1.5 border border-amber-400/80 flex items-center justify-center shrink-0">
                        <img
                          src={companyLogoUrl}
                          alt={companyName}
                          className="max-w-full max-h-full object-contain"
                        />
                      </div>
                    )}
                    <div>
                      <div className="text-base font-extrabold text-[#FDF8EA]">{companyName}</div>
                      <div className="text-[11px] font-bold text-[#E3C76A]">
                        بطاقة إهداء خاصة
                      </div>
                    </div>
                  </div>
                  <div className="flex flex-col items-end gap-1 shrink-0" dir="ltr">
                    <BarcodePreviewBox
                      value={serialByCardId.get(printCard.id) || printCard.serialNumber || printCard.code}
                    />
                  </div>
                </div>

                <div className="relative z-10 flex flex-wrap items-center justify-between gap-5 pt-5">
                  <div className="flex-1 min-w-0 w-full sm:w-auto sm:min-w-[210px] space-y-2.5">
                    <div>
                      <div className="text-[10px] font-bold text-[#E3C76A]">مُهداة إلى</div>
                      <div className="text-2xl font-extrabold text-white">{printCard.customerName}</div>
                    </div>
                    {printShowMessage && printCard.message && (
                      <div className="text-xs text-[#F7F1E1]/90 border-s-2 border-amber-400 ps-2.5">
                        « {printCard.message} »
                      </div>
                    )}
                    {printShowBalance ? (
                      <div className="inline-block rounded-xl border border-amber-400/50 bg-amber-400/15 px-4 py-2">
                        <div className="text-[10px] font-bold text-[#E3C76A]">رصيد البطاقة</div>
                        <div className="text-2xl font-black font-mono-num text-[#FFF8E1] flex items-center gap-1" dir="ltr">
                          {toOMR(printCard.balanceOMR)}{' '}
                          <span className="text-[#E3C76A] text-lg">
                            <CurrencySymbol code={printCard.currencyCode} />
                          </span>
                        </div>
                      </div>
                    ) : (
                      <div className="inline-block rounded-xl border border-amber-400/40 bg-amber-400/10 px-4 py-2">
                        <div className="text-[10px] font-bold text-[#E3C76A]">هدية خاصة</div>
                        <div className="text-xs font-bold text-[#FFF8E1]">رصيد إهداء قابل للاستبدال</div>
                      </div>
                    )}
                    <div className="flex flex-wrap gap-4 text-[11px] pt-1">
                      {printShowPhone && (
                        <div>
                          <span className="block text-[#E3C76A] text-[10px]">رقم الهاتف</span>
                          <span className="font-mono-num font-bold" dir="ltr">{printCard.customerPhone}</span>
                        </div>
                      )}
                      <div>
                        <span className="block text-[#E3C76A] text-[10px]">تاريخ التسجيل</span>
                        <span className="font-mono-num font-bold" dir="ltr">{printCard.issuedAt.slice(0, 10)}</span>
                      </div>
                      <div>
                        <span className="block text-[#E3C76A] text-[10px]">صالحة حتى</span>
                        <span className="font-mono-num font-bold" dir="ltr">{printCard.expiresAt.slice(0, 10)}</span>
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-col items-center gap-2 shrink-0">
                    <QrPreviewBox value={buildGiftCardQrPayload(printCard.code)} size={116} />
                    <div
                      className="rounded-md bg-gradient-to-r from-[#F0D98B] to-[#CFA334] px-3 py-1 font-mono text-xs font-extrabold text-[#06211A] tracking-wider"
                      dir="ltr"
                    >
                      {printCard.code}
                    </div>
                  </div>
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setPrintCardId(null)}
                  className="rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs font-bold text-slate-600 hover:bg-slate-50 cursor-pointer"
                >
                  إغلاق
                </button>
                <button
                  type="button"
                  onClick={() =>
                    openGiftCardPdfPreview(printCard, {
                      companyProfile: snapshot.companyProfile,
                      branch: branchById.get(printCard.branchId),
                      serialNumber: serialByCardId.get(printCard.id) || printCard.serialNumber || printCard.code,
                      showBalance: printShowBalance,
                      showPhone: printShowPhone,
                      showMessage: printShowMessage,
                    })
                  }
                  className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-800 px-5 py-2 text-xs font-bold text-white hover:bg-emerald-900 cursor-pointer"
                >
                  <Printer className="w-4 h-4" />
                  فتح معاينة الطباعة / تصدير PDF
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Modal 4: Top-Up Balance (Manage Only) */}
      {topUpCard && canManageGiftCards && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-2 sm:p-4">
          <div className="bg-white rounded-2xl border border-slate-200 w-full max-w-md max-h-[92dvh] overflow-y-auto shadow-xl">
            <div className="flex items-center justify-between px-5 py-4 border-b border-slate-100">
              <h3 className="text-sm font-extrabold text-slate-900">
                إضافة رصيد — <span className="font-mono" dir="ltr">{topUpCard.code}</span>
              </h3>
              <button
                type="button"
                onClick={() => setTopUpCardId(null)}
                className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleTopUpSubmit} className="p-5 space-y-4">
              <div className="text-xs text-slate-600">
                الرصيد الحالي:{' '}
                <strong className="font-mono-num text-emerald-800">
                  {toOMR(topUpCard.balanceOMR)} <CurrencySymbol code={topUpCard.currencyCode} />
                </strong>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  المبلغ المراد إضافته ({topUpCard.currencyCode}) *
                </label>
                <input
                  type="text"
                  inputMode="decimal"
                  required
                  dir="ltr"
                  value={topUpAmount}
                  onChange={(e) => setTopUpAmount(e.target.value)}
                  placeholder="10.000"
                  className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs font-mono-num font-bold text-slate-900"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">ملاحظة (اختياري)</label>
                <input
                  type="text"
                  value={topUpNote}
                  onChange={(e) => setTopUpNote(e.target.value)}
                  placeholder="مثال: إعادة شحن إضافي للبطاقة"
                  className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs text-slate-900"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setTopUpCardId(null)}
                  className="rounded-lg border border-slate-200 px-4 py-2 text-xs font-bold text-slate-600 cursor-pointer"
                >
                  إلغاء
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  className="rounded-lg bg-emerald-800 px-4 py-2 text-xs font-bold text-white hover:bg-emerald-900 disabled:opacity-60 cursor-pointer"
                >
                  تأكيد الإضافة
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal 5: Redeem / Deduct Balance */}
      {redeemCard && canRedeemGiftCards && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-2 sm:p-4">
          <div className="bg-white rounded-2xl border border-slate-200 w-full max-w-md max-h-[92dvh] overflow-y-auto shadow-xl">
            <div className="flex items-center justify-between px-5 py-4 border-b border-slate-100">
              <h3 className="text-sm font-extrabold text-slate-900">
                خصم رصيد — <span className="font-mono" dir="ltr">{redeemCard.code}</span>
              </h3>
              <button
                type="button"
                onClick={() => setRedeemCardId(null)}
                className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleRedeemSubmit} className="p-5 space-y-4">
              <div className="text-xs text-slate-600">
                العميل: <strong>{redeemCard.customerName}</strong> · الرصيد المتبقي:{' '}
                <strong className="font-mono-num text-emerald-800">
                  {toOMR(redeemCard.balanceOMR)} <CurrencySymbol code={redeemCard.currencyCode} />
                </strong>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  المبلغ المراد خصمه ({redeemCard.currencyCode}) *
                </label>
                <div className="flex gap-2">
                  <input
                    type="text"
                    inputMode="decimal"
                    required
                    dir="ltr"
                    value={redeemAmount}
                    onChange={(e) => setRedeemAmount(e.target.value)}
                    placeholder="5.000"
                    className="flex-1 rounded-lg border border-slate-200 px-3 py-2 text-xs font-mono-num font-bold text-slate-900"
                  />
                  <button
                    type="button"
                    onClick={() => setRedeemAmount(toOMR(redeemCard.balanceOMR))}
                    className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs font-bold text-amber-800 hover:bg-amber-100 cursor-pointer"
                  >
                    كامل الرصيد
                  </button>
                </div>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">ملاحظة / سبب الخصم</label>
                <input
                  type="text"
                  value={redeemNote}
                  onChange={(e) => setRedeemNote(e.target.value)}
                  placeholder="مثال: خصم مباشر عند الدفع"
                  className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs text-slate-900"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setRedeemCardId(null)}
                  className="rounded-lg border border-slate-200 px-4 py-2 text-xs font-bold text-slate-600 cursor-pointer"
                >
                  إلغاء
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  className="rounded-lg bg-amber-700 px-4 py-2 text-xs font-bold text-white hover:bg-amber-800 disabled:opacity-60 cursor-pointer"
                >
                  تأكيد الخصم
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal 6: Extend Validity (Manage Only) */}
      {extendCard && canManageGiftCards && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-2 sm:p-4">
          <div className="bg-white rounded-2xl border border-slate-200 w-full max-w-md max-h-[92dvh] overflow-y-auto shadow-xl">
            <div className="flex items-center justify-between px-5 py-4 border-b border-slate-100">
              <h3 className="text-sm font-extrabold text-slate-900">
                تمديد صلاحية — <span className="font-mono" dir="ltr">{extendCard.code}</span>
              </h3>
              <button
                type="button"
                onClick={() => setExtendCardId(null)}
                className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleExtendSubmit} className="p-5 space-y-4">
              <div className="text-xs text-slate-600">
                تاريخ الانتهاء الحالي:{' '}
                <strong className="font-mono-num" dir="ltr">
                  {extendCard.expiresAt.slice(0, 10)}
                </strong>
              </div>
              <div className="flex gap-2">
                {[1, 3, 6].map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => {
                      setExtendMonths(m);
                      setExtendCustomDate('');
                    }}
                    className={`flex-1 rounded-lg border py-2 text-xs font-bold cursor-pointer ${
                      !extendCustomDate && extendMonths === m
                        ? 'border-sky-700 bg-sky-700 text-white'
                        : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    +{m} {m === 1 ? 'شهر' : 'أشهر'}
                  </button>
                ))}
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  أو اختيار تاريخ انتهاء مخصص
                </label>
                <input
                  type="date"
                  value={extendCustomDate}
                  onChange={(e) => setExtendCustomDate(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs text-slate-900"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">ملاحظة (اختياري)</label>
                <input
                  type="text"
                  value={extendNote}
                  onChange={(e) => setExtendNote(e.target.value)}
                  placeholder="سبب التمديد"
                  className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs text-slate-900"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setExtendCardId(null)}
                  className="rounded-lg border border-slate-200 px-4 py-2 text-xs font-bold text-slate-600 cursor-pointer"
                >
                  إلغاء
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  className="rounded-lg bg-sky-700 px-4 py-2 text-xs font-bold text-white hover:bg-sky-800 disabled:opacity-60 cursor-pointer"
                >
                  تأكيد التمديد
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal 7: Disable / Re-enable Confirmation */}
      {toggleCard && canManageGiftCards && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-2 sm:p-4">
          <div className="bg-white rounded-2xl border border-slate-200 w-full max-w-md max-h-[92dvh] overflow-y-auto shadow-xl p-4 sm:p-5 space-y-4">
            <h3 className="text-sm font-extrabold text-slate-900">
              {toggleCard.status === 'disabled' ? 'إعادة تفعيل البطاقة' : 'إيقاف بطاقة الإهداء'}
            </h3>
            <p className="text-xs text-slate-600">
              {toggleCard.status === 'disabled'
                ? `هل تريد إعادة تفعيل البطاقة ${toggleCard.code} للعميل ${toggleCard.customerName}؟`
                : `هل تريد إيقاف البطاقة ${toggleCard.code} مؤقتاً ومنع استخدام رصيدها في المبيعات؟`}
            </p>
            <input
              type="text"
              value={toggleNote}
              onChange={(e) => setToggleNote(e.target.value)}
              placeholder="ملاحظة (اختياري)"
              className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs text-slate-900"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setToggleCard(null)}
                className="rounded-lg border border-slate-200 px-4 py-2 text-xs font-bold text-slate-600 cursor-pointer"
              >
                إلغاء
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={handleConfirmToggle}
                className={`rounded-lg px-4 py-2 text-xs font-bold text-white cursor-pointer disabled:opacity-60 ${
                  toggleCard.status === 'disabled'
                    ? 'bg-emerald-800 hover:bg-emerald-900'
                    : 'bg-rose-700 hover:bg-rose-800'
                }`}
              >
                {toggleCard.status === 'disabled' ? 'تأكيد التفعيل' : 'تأكيد الإيقاف'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal 8: Delete Confirmation */}
      {deleteCard && canManageGiftCards && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-2 sm:p-4">
          <div className="bg-white rounded-2xl border border-rose-200 w-full max-w-md max-h-[92dvh] overflow-y-auto shadow-xl p-4 sm:p-5 space-y-4">
            <h3 className="text-sm font-extrabold text-rose-800">حذف بطاقة الإهداء نهائياً</h3>
            <p className="text-xs text-slate-700">
              سيتم حذف البطاقة <strong className="font-mono" dir="ltr">{deleteCard.code}</strong>{' '}
              المرتبطة بالعميل <strong>{deleteCard.customerName}</strong> وسجل عملياتها نهائياً. لا يمكن التراجع عن هذا الإجراء.
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setDeleteCard(null)}
                className="rounded-lg border border-slate-200 px-4 py-2 text-xs font-bold text-slate-600 cursor-pointer"
              >
                إلغاء
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={handleConfirmDelete}
                className="rounded-lg bg-rose-700 px-4 py-2 text-xs font-bold text-white hover:bg-rose-800 disabled:opacity-60 cursor-pointer"
              >
                تأكيد الحذف
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
