import React, { useEffect, useMemo, useRef, useState } from 'react';
import { CurrencySymbol, MoneyValue, OmrSymbol } from '../OmrSymbol.tsx';
import {
  ArrowDownLeft,
  Download,
  Eye,
  FileSpreadsheet,
  FileText,
  Landmark,
  Paperclip,
  Pencil,
  Plus,
  Printer,
  Receipt,
  Search,
  Trash2,
  Truck,
  Users,
  X,
} from 'lucide-react';
import { d, sumOMR } from '../../core/decimal.ts';
import { resolveBranchCurrency } from '../../core/gccCountries.ts';
import {
  buildAccountsReport,
  buildExpensesDetailedReport,
  buildPartiesReport,
  buildTreasuriesReport,
} from '../../core/reportsEngine.ts';
import type { Account, Expense, Party, Treasury } from '../../core/types.ts';
import {
  formatFileSizeLabel,
  isSafeAttachmentSrc,
  readExpenseAttachmentFile,
  type ExpenseAttachmentPayload,
} from '../../lib/imageUtils.ts';
import {
  exportAllReportsToExcel,
  exportReportToExcel,
  printOrganizedPdfReport,
} from '../../lib/reportExporter.ts';
import type { ERPStateSnapshot } from '../../offline/indexedDbStore.ts';
import type { ExpenseInput, PartySettlementInput } from '../../offline/syncEngine.ts';
import { MultiPagePdfViewer } from '../MultiPagePdfViewer.tsx';
import { SalesExpensesReportsPanel } from './SalesExpensesReportsPanel.tsx';
import {
  AccountsManagerPanel,
  TreasuriesManagerPanel,
  type SaveAccountInput,
  type SaveTreasuryInput,
} from './TreasuryAccountsManager.tsx';

interface SavePartyInput {
  id?: string;
  branchId: string;
  partyType: 'customer' | 'supplier';
  name: string;
  phone?: string;
  taxNumber?: string;
  balanceOMR?: string;
}

interface TreasuryExpensesViewProps {
  snapshot: ERPStateSnapshot;
  activeBranchId: string;
  userId: string;
  isConsolidatedAdminView?: boolean;
  isCentralAdmin?: boolean;
  onAddExpense: (payload: ExpenseInput) => Promise<void>;
  onSettleParty: (payload: PartySettlementInput) => Promise<void>;
  onSaveAccount: (input: SaveAccountInput) => Promise<Account>;
  onDeleteAccount: (accountId: string) => Promise<void>;
  onSaveTreasury: (input: SaveTreasuryInput) => Promise<Treasury>;
  onDeleteTreasury: (treasuryId: string) => Promise<void>;
  onSaveParty: (input: SavePartyInput) => Promise<Party>;
  onDeleteParty: (partyId: string) => Promise<void>;
}

export const TreasuryExpensesView: React.FC<TreasuryExpensesViewProps> = ({
  snapshot,
  activeBranchId,
  userId,
  isConsolidatedAdminView = false,
  onAddExpense,
  onSettleParty,
  onSaveAccount,
  onDeleteAccount,
  onSaveTreasury,
  onDeleteTreasury,
  onSaveParty,
  onDeleteParty,
}) => {
  const branchTreasuries = useMemo(
    () => snapshot.treasuries.filter((t) => t.branchId === activeBranchId),
    [snapshot.treasuries, activeBranchId],
  );
  const expenseAccounts = useMemo(
    () => snapshot.accounts.filter((a) => a.accountType === 'expense' && a.subType === 'operating_expense'),
    [snapshot.accounts],
  );
  const branchExpenses = useMemo(
    () =>
      snapshot.expenses
        .filter((e) => e.branchId === activeBranchId)
        .slice()
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
    [snapshot.expenses, activeBranchId],
  );
  const branchShippingInvoices = useMemo(
    () =>
      snapshot.invoices
        .filter(
          (i) =>
            i.branchId === activeBranchId &&
            i.docType === 'sale' &&
            i.shippingFeeOMR &&
            d(i.shippingFeeOMR).gt(0),
        )
        .slice()
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
    [snapshot.invoices, activeBranchId],
  );
  const branchShippingTotalOMR = useMemo(
    () => sumOMR(branchShippingInvoices.map((i) => i.shippingFeeOMR ?? '0.000')),
    [branchShippingInvoices],
  );
  const branchParties = useMemo(
    () => snapshot.parties.filter((p) => p.branchId === activeBranchId),
    [snapshot.parties, activeBranchId],
  );

  const [treasuryId, setTreasuryId] = useState(branchTreasuries[0]?.id ?? '');
  const [expenseAccountId, setExpenseAccountId] = useState(expenseAccounts[0]?.id ?? 'acc-opex');
  const [taxRuleId, setTaxRuleId] = useState(snapshot.taxRules[0]?.id ?? '');
  const [amountNetOMR, setAmountNetOMR] = useState('25.000');
  const [description, setDescription] = useState('');
  const [feedback, setFeedback] = useState<string | null>(null);
  const [pendingAttachment, setPendingAttachment] = useState<ExpenseAttachmentPayload | null>(null);
  const [attachmentError, setAttachmentError] = useState<string | null>(null);
  const [isReadingAttachment, setIsReadingAttachment] = useState(false);
  const [previewExpense, setPreviewExpense] = useState<Expense | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [subTab, setSubTab] = useState<'expenses' | 'treasuries' | 'accounts' | 'parties' | 'reports'>('expenses');

  // Party Settlement state
  const [settlePartyId, setSettlePartyId] = useState(branchParties[0]?.id ?? '');
  const [settleTreasuryId, setSettleTreasuryId] = useState(branchTreasuries[0]?.id ?? '');
  const [settleAmountOMR, setSettleAmountOMR] = useState('10.000');
  const [settleFeedback, setSettleFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Party CRUD state
  const [partyFilterType, setPartyFilterType] = useState<'all' | 'customer' | 'supplier'>('all');
  const [partySearch, setPartySearch] = useState('');
  const [partyModalOpen, setPartyModalOpen] = useState(false);
  const [editingParty, setEditingParty] = useState<Party | null>(null);
  const [partyFormType, setPartyFormType] = useState<'customer' | 'supplier'>('customer');
  const [partyFormBranch, setPartyFormBranch] = useState(activeBranchId);
  const [partyFormName, setPartyFormName] = useState('');
  const [partyFormPhone, setPartyFormPhone] = useState('');
  const [partyFormTax, setPartyFormTax] = useState('');
  const [partyFormBalance, setPartyFormBalance] = useState('0.000');
  const [partyBusy, setPartyBusy] = useState(false);
  const [partyToDelete, setPartyToDelete] = useState<Party | null>(null);
  const [partyFeedback, setPartyFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  useEffect(() => {
    if (!previewExpense) return;
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') setPreviewExpense(null);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [previewExpense]);

  const scopedPartiesList = useMemo(() => {
    const q = partySearch.trim().toLowerCase();
    return snapshot.parties
      .filter((p) => {
        if (!isConsolidatedAdminView && p.branchId !== activeBranchId) return false;
        if (partyFilterType !== 'all' && p.partyType !== partyFilterType) return false;
        if (q) {
          const hay = `${p.name} ${p.phone ?? ''} ${p.taxNumber ?? ''}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      })
      .slice()
      .sort((a, b) => a.partyType.localeCompare(b.partyType) || a.name.localeCompare(b.name));
  }, [snapshot.parties, activeBranchId, isConsolidatedAdminView, partyFilterType, partySearch]);

  const handleAttachmentChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    setAttachmentError(null);
    if (!file) return;
    setIsReadingAttachment(true);
    try {
      const payload = await readExpenseAttachmentFile(file);
      setPendingAttachment(payload);
    } catch (err) {
      setPendingAttachment(null);
      setAttachmentError(err instanceof Error ? err.message : 'تعذر قراءة المستند المرفق.');
      if (fileInputRef.current) fileInputRef.current.value = '';
    } finally {
      setIsReadingAttachment(false);
    }
  };

  const clearPendingAttachment = () => {
    setPendingAttachment(null);
    setAttachmentError(null);
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    const chosenTreasury = treasuryId || branchTreasuries[0]?.id;
    if (!chosenTreasury || !description.trim()) return;
    await onAddExpense({
      idempotencyKey: `exp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      branchId: activeBranchId,
      treasuryId: chosenTreasury,
      expenseAccountId,
      taxRuleId: taxRuleId || undefined,
      amountNetOMR,
      description: description.trim(),
      ...(pendingAttachment ?? {}),
      userId,
      timestamp: new Date().toISOString(),
    });
    setDescription('');
    clearPendingAttachment();
    setFeedback(
      pendingAttachment
        ? 'تم تسجيل المصروف وحفظ المستند المرفق وترحيل القيد المحاسبي.'
        : 'تم تسجيل المصروف وخصم الخزينة وترحيل قيد المصروف وضريبة المدخلات.',
    );
  };

  const handleSettleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSettleFeedback(null);
    const chosenParty = settlePartyId || branchParties[0]?.id;
    const chosenTreasury = settleTreasuryId || branchTreasuries[0]?.id;
    if (!chosenParty || !chosenTreasury) return;
    try {
      await onSettleParty({
        idempotencyKey: `set-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        branchId: activeBranchId,
        partyId: chosenParty,
        treasuryId: chosenTreasury,
        amountOMR: settleAmountOMR,
        userId,
        timestamp: new Date().toISOString(),
      });
      setSettleFeedback({
        type: 'ok',
        text: 'تم اعتماد السند وتحديث رصيد العميل/المورد والخزينة بقيد مزدوج متوازن.',
      });
    } catch (err) {
      setSettleFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'تعذر تسجيل السند',
      });
    }
  };

  const openPartyCreate = (type: 'customer' | 'supplier') => {
    setEditingParty(null);
    setPartyFormType(type);
    setPartyFormBranch(activeBranchId);
    setPartyFormName('');
    setPartyFormPhone('');
    setPartyFormTax('');
    setPartyFormBalance('0.000');
    setPartyFeedback(null);
    setPartyModalOpen(true);
  };

  const openPartyEdit = (p: Party) => {
    setEditingParty(p);
    setPartyFormType(p.partyType);
    setPartyFormBranch(p.branchId);
    setPartyFormName(p.name);
    setPartyFormPhone(p.phone ?? '');
    setPartyFormTax(p.taxNumber ?? '');
    setPartyFormBalance(p.balanceOMR);
    setPartyFeedback(null);
    setPartyModalOpen(true);
  };

  const handlePartySubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setPartyBusy(true);
    setPartyFeedback(null);
    try {
      await onSaveParty({
        id: editingParty?.id,
        branchId: partyFormBranch,
        partyType: partyFormType,
        name: partyFormName,
        phone: partyFormPhone,
        taxNumber: partyFormTax,
        balanceOMR: partyFormBalance,
      });
      setPartyModalOpen(false);
      setPartyFeedback({
        type: 'ok',
        text: editingParty
          ? `تم تحديث بيانات "${partyFormName.trim()}" بنجاح.`
          : `تمت إضافة "${partyFormName.trim()}" إلى قائمة الذمم بنجاح.`,
      });
    } catch (err) {
      setPartyFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'تعذر حفظ بيانات الطرف',
      });
    } finally {
      setPartyBusy(false);
    }
  };

  const handleConfirmPartyDelete = async () => {
    if (!partyToDelete) return;
    setPartyBusy(true);
    try {
      await onDeleteParty(partyToDelete.id);
      setPartyFeedback({ type: 'ok', text: `تم حذف "${partyToDelete.name}" بنجاح.` });
      setPartyToDelete(null);
    } catch (err) {
      setPartyFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'تعذر حذف الطرف',
      });
      setPartyToDelete(null);
    } finally {
      setPartyBusy(false);
    }
  };

  const getAccountLabel = (accountId: string) => {
    const acc = snapshot.accounts.find((a) => a.id === accountId);
    return acc ? `${acc.code} — ${acc.name}` : accountId;
  };

  const getBranchName = (id: string) => snapshot.branches.find((b) => b.id === id)?.name ?? id;

  const activeBranchObj = snapshot.branches.find((b) => b.id === activeBranchId);
  const scopeCurrency = isConsolidatedAdminView
    ? resolveBranchCurrency({ countryCode: 'OM', currencyCode: 'OMR' }, snapshot.currencies)
    : resolveBranchCurrency(activeBranchObj, snapshot.currencies);

  const branchScope = isConsolidatedAdminView ? 'all' : activeBranchId;
  const exportMeta = () => ({
    companyProfile: snapshot.companyProfile,
    branchScopeLabel: isConsolidatedAdminView ? 'جميع الفروع (موحد)' : getBranchName(activeBranchId),
    dateRangeLabel: `حتى تاريخ ${new Date().toISOString().slice(0, 10)}`,
    branchCurrency: scopeCurrency,
  });

  const handleExportFullWorkbook = () => {
    const trDs = buildTreasuriesReport({
      treasuries: snapshot.treasuries,
      branches: snapshot.branches,
      accounts: snapshot.accounts,
      branchId: branchScope,
    });
    const accDs = buildAccountsReport({
      accounts: snapshot.accounts,
      treasuries: snapshot.treasuries,
    });
    const ptyDs = buildPartiesReport({
      parties: snapshot.parties,
      branches: snapshot.branches,
      branchId: branchScope,
    });
    const expDs = buildExpensesDetailedReport({
      expenses: snapshot.expenses,
      branches: snapshot.branches,
      accounts: snapshot.accounts,
      treasuries: snapshot.treasuries,
      filters: { branchId: branchScope },
    });
    exportAllReportsToExcel([trDs, accDs, ptyDs, expDs], exportMeta(), 'treasury-accounts-full-report');
  };

  const handleExportPartiesExcel = () => {
    const ds = buildPartiesReport({
      parties: snapshot.parties,
      branches: snapshot.branches,
      branchId: branchScope,
      partyType: partyFilterType,
      searchQuery: partySearch,
    });
    exportReportToExcel(ds, exportMeta());
  };

  const handleExportPartiesPdf = () => {
    const ds = buildPartiesReport({
      parties: snapshot.parties,
      branches: snapshot.branches,
      branchId: branchScope,
      partyType: partyFilterType,
      searchQuery: partySearch,
    });
    printOrganizedPdfReport(ds, exportMeta());
  };

  return (
    <div className="space-y-5">
      {!isConsolidatedAdminView && !scopeCurrency.isBaseOMR && (
        <div className="rounded-lg border border-sky-200 bg-sky-50 px-4 py-2.5 text-xs text-sky-900 flex flex-wrap items-center justify-between gap-2">
          <span>
            <strong>{scopeCurrency.countryNameAr}</strong> — عملة الفرع:{' '}
            <strong>{scopeCurrency.currencyCode} (<CurrencySymbol code={scopeCurrency.currencyCode} />)</strong>
          </span>
          <span className="font-mono-num text-[11px]">
            1 {scopeCurrency.currencyCode} = {scopeCurrency.rateToOMR} <OmrSymbol />
          </span>
        </div>
      )}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg w-fit">
          {[
            { id: 'expenses' as const, label: 'المصروفات' },
            { id: 'treasuries' as const, label: `الصناديق والبنوك (${isConsolidatedAdminView ? snapshot.treasuries.length : branchTreasuries.length})` },
            { id: 'accounts' as const, label: `دليل الحسابات (${snapshot.accounts.length})` },
            { id: 'parties' as const, label: `حسابات العملاء والموردين (${isConsolidatedAdminView ? snapshot.parties.length : branchParties.length})` },
            { id: 'reports' as const, label: 'المبيعات والمصاريف' },
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setSubTab(tab.id)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                subTab === tab.id ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <button
          type="button"
          onClick={handleExportFullWorkbook}
          className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 cursor-pointer whitespace-nowrap"
          title="تصدير الخزائن والبنوك + دليل الحسابات + الذمم + المصاريف في مصنف Excel واحد"
        >
          <FileSpreadsheet className="w-3.5 h-3.5" />
          تصدير شامل Excel
        </button>
      </div>

      {subTab === 'expenses' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {branchTreasuries.map((t) => (
              <div key={t.id} className="rounded-xl border border-slate-200 bg-white p-4">
                <div className="flex items-center justify-between text-xs text-slate-500">
                  <span>{t.treasuryType === 'cash' ? 'خزينة نقدية' : t.bankName || 'حساب بنكي'}</span>
                  <button
                    type="button"
                    onClick={() => setSubTab('treasuries')}
                    className="inline-flex items-center gap-1 text-[11px] text-slate-500 hover:text-slate-900 cursor-pointer"
                    title="تعديل وإدارة الخزائن والحسابات البنكية"
                  >
                    <Pencil className="w-3 h-3" />
                    <Landmark className="w-4 h-4 text-slate-400" />
                  </button>
                </div>
                <div className="mt-1 text-sm font-bold text-slate-900">{t.name}</div>
                {(t.accountNumber || t.iban) && (
                  <div className="mt-1 text-[11px] font-mono-num text-slate-500 truncate" dir="ltr">
                    {t.accountNumber || t.iban}
                  </div>
                )}
                <div className="mt-2 text-lg font-bold text-emerald-700">
                  <MoneyValue amountOMR={t.balanceOMR} branchCurrency={scopeCurrency} showOmrEquivalent />
                </div>
              </div>
            ))}
          </div>

          <form onSubmit={handleSubmit} className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
            <div className="flex items-center gap-2 border-b border-slate-100 pb-3">
              <Receipt className="w-4 h-4 text-slate-700" />
              <h3 className="text-sm font-bold text-slate-900">تسجيل مصروف تشغيلي للفرع (بقيد مزدوج آلي)</h3>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-end">
              <div className="sm:col-span-4">
                <label className="block text-xs text-slate-600 mb-1">الخزينة / البنك</label>
                <select
                  value={treasuryId || branchTreasuries[0]?.id || ''}
                  onChange={(e) => setTreasuryId(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900"
                >
                  {branchTreasuries.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="sm:col-span-4">
                <label className="block text-xs text-slate-600 mb-1">حساب المصروف</label>
                <select
                  value={expenseAccountId}
                  onChange={(e) => setExpenseAccountId(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900"
                >
                  {expenseAccounts.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.code} — {a.name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="sm:col-span-2">
                <label className="block text-xs text-slate-600 mb-1">الضريبة</label>
                <select
                  value={taxRuleId}
                  onChange={(e) => setTaxRuleId(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs text-slate-900"
                >
                  <option value="">بدون ضريبة</option>
                  {snapshot.taxRules
                    .filter((r) => r.isActive)
                    .map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.code} ({r.ratePercent}%)
                      </option>
                    ))}
                </select>
              </div>
              <div className="sm:col-span-2">
                <label className="block text-xs text-slate-600 mb-1">الصافي (<OmrSymbol />)</label>
                <input
                  type="text"
                  inputMode="decimal"
                  value={amountNetOMR}
                  onChange={(e) => setAmountNetOMR(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs font-mono-num text-slate-900"
                />
              </div>
            </div>

            <div className="flex flex-wrap gap-3 items-end">
              <div className="flex-1 min-w-0 w-full sm:w-auto sm:min-w-[220px]">
                <label className="block text-xs text-slate-600 mb-1">البيان</label>
                <input
                  type="text"
                  required
                  placeholder="مثال: فاتورة كهرباء الفرع / مستلزمات مكتبية..."
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900"
                />
              </div>

              <div className="shrink-0">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/jpeg,image/png,image/webp,application/pdf"
                  onChange={handleAttachmentChange}
                  className="hidden"
                  id="expense-attachment-input"
                />
                <label
                  htmlFor="expense-attachment-input"
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-slate-50 px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100 whitespace-nowrap cursor-pointer transition-colors"
                >
                  <Paperclip className="w-3.5 h-3.5" />
                  {isReadingAttachment
                    ? 'جاري تجهيز المستند...'
                    : pendingAttachment
                    ? 'تغيير المستند المرفق'
                    : 'إرفاق مستند (صورة / PDF)'}
                </label>
              </div>

              <button
                type="submit"
                disabled={isReadingAttachment}
                className="rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap cursor-pointer"
              >
                ترحيل المصروف
              </button>
            </div>

            {pendingAttachment && (
              <div className="flex items-center justify-between gap-3 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
                <div className="flex items-center gap-2.5 min-w-0">
                  {pendingAttachment.attachmentMimeType.startsWith('image/') &&
                  isSafeAttachmentSrc(pendingAttachment.attachmentDataUrl) ? (
                    <img
                      src={pendingAttachment.attachmentDataUrl}
                      alt={pendingAttachment.attachmentName}
                      className="w-10 h-10 rounded-md object-cover border border-slate-200 shrink-0"
                    />
                  ) : (
                    <div className="w-10 h-10 rounded-md bg-white border border-slate-200 flex items-center justify-center shrink-0">
                      <FileText className="w-5 h-5 text-red-600" />
                    </div>
                  )}
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-slate-800 truncate">
                      {pendingAttachment.attachmentName}
                    </div>
                    <div className="text-[11px] text-slate-500 font-mono-num" dir="ltr">
                      {pendingAttachment.attachmentMimeType === 'application/pdf' ? 'PDF' : 'صورة'} ·{' '}
                      {formatFileSizeLabel(pendingAttachment.attachmentSizeBytes)}
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  {isSafeAttachmentSrc(pendingAttachment.attachmentDataUrl) && (
                    <button
                      type="button"
                      onClick={() =>
                        setPreviewExpense({
                          id: 'pending-preview',
                          idempotencyKey: 'pending-preview',
                          branchId: activeBranchId,
                          treasuryId: treasuryId || branchTreasuries[0]?.id || '',
                          expenseAccountId,
                          amountNetOMR,
                          vatAmountOMR: '0.000',
                          totalOMR: amountNetOMR,
                          description: description.trim() || pendingAttachment.attachmentName,
                          ...pendingAttachment,
                          createdBy: userId,
                          createdAt: new Date().toISOString(),
                        })
                      }
                      className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium text-emerald-700 hover:bg-emerald-50 cursor-pointer shrink-0"
                    >
                      <Eye className="w-3.5 h-3.5" />
                      معاينة
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={clearPendingAttachment}
                    className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium text-red-700 hover:bg-red-50 cursor-pointer shrink-0"
                  >
                    <X className="w-3.5 h-3.5" />
                    إزالة
                  </button>
                </div>
              </div>
            )}

            {attachmentError && (
              <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800">
                {attachmentError}
              </div>
            )}

            {feedback && (
              <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800">
                {feedback}
              </div>
            )}
          </form>

          <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-bold text-slate-900">سجل مصروفات الفرع</h3>
              <span className="text-xs text-slate-500 font-mono-num">{branchExpenses.length} مصروف</span>
            </div>
            {branchExpenses.length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-500">لا توجد مصروفات مسجلة في هذا الفرع بعد.</div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-right text-xs">
                  <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                    <tr>
                      <th className="px-4 py-2.5 font-semibold whitespace-nowrap">التاريخ</th>
                      <th className="px-4 py-2.5 font-semibold whitespace-nowrap">بند المصروف</th>
                      <th className="px-4 py-2.5 font-semibold">البيان</th>
                      <th className="px-4 py-2.5 font-semibold whitespace-nowrap">المرفق</th>
                      <th className="px-4 py-2.5 font-semibold whitespace-nowrap">الصافي</th>
                      <th className="px-4 py-2.5 font-semibold whitespace-nowrap">الضريبة</th>
                      <th className="px-4 py-2.5 font-semibold whitespace-nowrap">الإجمالي (<OmrSymbol />)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {branchExpenses.map((ex) => {
                      const hasAttachment = Boolean(ex.attachmentDataUrl && isSafeAttachmentSrc(ex.attachmentDataUrl));
                      return (
                        <tr key={ex.id} className="hover:bg-slate-50/70">
                          <td className="px-4 py-2.5 font-mono-num text-slate-500 whitespace-nowrap" dir="ltr">
                            {ex.createdAt.slice(0, 16).replace('T', ' ')}
                          </td>
                          <td className="px-4 py-2.5 text-slate-700 whitespace-nowrap">
                            {getAccountLabel(ex.expenseAccountId)}
                          </td>
                          <td className="px-4 py-2.5 text-slate-800">{ex.description}</td>
                          <td className="px-4 py-2.5 whitespace-nowrap">
                            {hasAttachment ? (
                              <button
                                type="button"
                                onClick={() => setPreviewExpense(ex)}
                                className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-emerald-700 hover:bg-emerald-50 cursor-pointer transition-colors"
                              >
                                <Paperclip className="w-3 h-3" />
                                عرض المرفق
                              </button>
                            ) : (
                              <span className="text-slate-400">—</span>
                            )}
                          </td>
                          <td className="px-4 py-2.5 font-mono-num" dir="ltr">{ex.amountNetOMR}</td>
                          <td className="px-4 py-2.5 font-mono-num" dir="ltr">{ex.vatAmountOMR}</td>
                          <td className="px-4 py-2.5 font-mono-num font-semibold text-slate-900" dir="ltr">
                            {ex.totalOMR}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          <div className="rounded-xl border border-sky-200 bg-white overflow-hidden">
            <div className="px-5 py-4 border-b border-sky-100 bg-sky-50/40 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Truck className="w-4 h-4 text-sky-700 shrink-0" />
                <h3 className="text-sm font-bold text-slate-900">رسوم شحن فواتير المبيعات (مدفوعة من الشركة)</h3>
              </div>
              <div className="flex items-center gap-3 text-xs">
                <span className="text-slate-500 font-mono-num">{branchShippingInvoices.length} شحنة</span>
                <span className="font-mono-num font-bold text-sky-800" dir="ltr">
                  {branchShippingTotalOMR} <OmrSymbol />
                </span>
              </div>
            </div>
            {branchShippingInvoices.length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-500">
                لا توجد رسوم شحن مسجلة على فواتير المبيعات في هذا الفرع بعد.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-right text-xs">
                  <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                    <tr>
                      <th className="px-4 py-2.5 font-semibold whitespace-nowrap">التاريخ</th>
                      <th className="px-4 py-2.5 font-semibold whitespace-nowrap">رقم الفاتورة</th>
                      <th className="px-4 py-2.5 font-semibold">العميل</th>
                      <th className="px-4 py-2.5 font-semibold whitespace-nowrap">جهة الدفع</th>
                      <th className="px-4 py-2.5 font-semibold whitespace-nowrap">مبلغ الشحن (<OmrSymbol />)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {branchShippingInvoices.map((inv) => {
                      const shipTr = snapshot.treasuries.find((t) => t.id === inv.shippingTreasuryId);
                      const payLabel =
                        inv.shippingPaymentMethod === 'bank' ? 'حساب بنكي / بطاقة' : 'صندوق نقدي';
                      return (
                        <tr key={inv.id} className="hover:bg-slate-50/70">
                          <td className="px-4 py-2.5 font-mono-num text-slate-500 whitespace-nowrap" dir="ltr">
                            {inv.createdAt.slice(0, 16).replace('T', ' ')}
                          </td>
                          <td className="px-4 py-2.5 font-mono-num font-semibold text-slate-900 whitespace-nowrap">
                            {inv.invoiceNumber}
                          </td>
                          <td className="px-4 py-2.5 text-slate-700">
                            {inv.partyName || 'نقدي / عام'}
                          </td>
                          <td className="px-4 py-2.5 text-slate-700 whitespace-nowrap">
                            {shipTr ? `${payLabel} — ${shipTr.name}` : payLabel}
                          </td>
                          <td className="px-4 py-2.5 font-mono-num font-semibold text-sky-800 whitespace-nowrap" dir="ltr">
                            {inv.shippingFeeOMR}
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
      )}

      {subTab === 'treasuries' && (
        <TreasuriesManagerPanel
          snapshot={snapshot}
          activeBranchId={activeBranchId}
          isConsolidatedAdminView={isConsolidatedAdminView}
          onSaveTreasury={onSaveTreasury}
          onDeleteTreasury={onDeleteTreasury}
        />
      )}

      {subTab === 'accounts' && (
        <AccountsManagerPanel
          snapshot={snapshot}
          onSaveAccount={onSaveAccount}
          onDeleteAccount={onDeleteAccount}
        />
      )}

      {subTab === 'reports' && (
        <SalesExpensesReportsPanel
          snapshot={snapshot}
          activeBranchId={activeBranchId}
          isConsolidatedAdminView={isConsolidatedAdminView}
          defaultReport="expenses_detailed"
        />
      )}

      {subTab === 'parties' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <form onSubmit={handleSettleSubmit} className="lg:col-span-4 rounded-xl border border-slate-200 bg-white p-5 space-y-4">
            <div className="flex items-center gap-2 border-b border-slate-100 pb-3">
              <ArrowDownLeft className="w-4 h-4 text-slate-700" />
              <h3 className="text-sm font-bold text-slate-900">سند قبض عميل / سداد مورد (AR / AP)</h3>
            </div>

            <div className="space-y-3">
              <div>
                <label className="block text-xs text-slate-600 mb-1">العميل أو المورد</label>
                <select
                  value={settlePartyId || branchParties[0]?.id || ''}
                  onChange={(e) => setSettlePartyId(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900"
                >
                  {branchParties.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} ({p.partyType === 'customer' ? 'عميل' : 'مورد'} · رصيد: {p.balanceOMR} ⃄)
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs text-slate-600 mb-1">الخزينة / البنك</label>
                  <select
                    value={settleTreasuryId || branchTreasuries[0]?.id || ''}
                    onChange={(e) => setSettleTreasuryId(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900"
                  >
                    {branchTreasuries.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs text-slate-600 mb-1">المبلغ (<OmrSymbol />)</label>
                  <input
                    type="text"
                    inputMode="decimal"
                    required
                    value={settleAmountOMR}
                    onChange={(e) => setSettleAmountOMR(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-mono-num text-slate-900"
                  />
                </div>
              </div>
            </div>

            {settleFeedback && (
              <div
                className={`rounded-lg border px-3 py-2 text-xs ${
                  settleFeedback.type === 'ok'
                    ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                    : 'border-red-200 bg-red-50 text-red-800'
                }`}
              >
                {settleFeedback.text}
              </div>
            )}

            <button
              type="submit"
              disabled={branchParties.length === 0}
              className="w-full rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50 cursor-pointer"
            >
              اعتماد السند وتحديث الذمم
            </button>
          </form>

          <div className="lg:col-span-8 space-y-3">
            <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Users className="w-4 h-4 text-slate-700" />
                  <h3 className="text-sm font-bold text-slate-900">الذمم المدينة والدائنة (العملاء والموردون)</h3>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={handleExportPartiesExcel}
                    className="inline-flex items-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1.5 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 cursor-pointer"
                  >
                    <FileSpreadsheet className="w-3.5 h-3.5" />
                    Excel
                  </button>
                  <button
                    type="button"
                    onClick={handleExportPartiesPdf}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                  >
                    <Printer className="w-3.5 h-3.5" />
                    PDF
                  </button>
                  <button
                    type="button"
                    onClick={() => openPartyCreate('customer')}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-50 cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    عميل
                  </button>
                  <button
                    type="button"
                    onClick={() => openPartyCreate('supplier')}
                    className="inline-flex items-center gap-1 rounded-lg bg-slate-900 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    مورد
                  </button>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-100">
                <div className="relative flex-1 min-w-[180px]">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={partySearch}
                    onChange={(e) => setPartySearch(e.target.value)}
                    placeholder="بحث بالاسم أو الهاتف أو الرقم الضريبي..."
                    className="w-full rounded-lg border border-slate-200 bg-white pr-8 pl-3 py-1.5 text-xs text-slate-900"
                  />
                </div>
                <select
                  value={partyFilterType}
                  onChange={(e) => setPartyFilterType(e.target.value as 'all' | 'customer' | 'supplier')}
                  className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-900"
                >
                  <option value="all">العملاء والموردون</option>
                  <option value="customer">العملاء</option>
                  <option value="supplier">الموردون</option>
                </select>
              </div>
            </div>

            {partyFeedback && (
              <div
                className={`rounded-lg border px-3.5 py-2 text-xs flex items-center justify-between gap-2 ${
                  partyFeedback.type === 'ok'
                    ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                    : 'border-red-200 bg-red-50 text-red-800'
                }`}
              >
                <span>{partyFeedback.text}</span>
                <button type="button" onClick={() => setPartyFeedback(null)} className="cursor-pointer opacity-70 hover:opacity-100">
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-right text-xs">
                  <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                    <tr>
                      <th className="px-4 py-2.5 font-semibold">الطرف</th>
                      <th className="px-4 py-2.5 font-semibold whitespace-nowrap">النوع</th>
                      {isConsolidatedAdminView && (
                        <th className="px-4 py-2.5 font-semibold whitespace-nowrap">الفرع</th>
                      )}
                      <th className="px-4 py-2.5 font-semibold whitespace-nowrap">الهاتف</th>
                      <th className="px-4 py-2.5 font-semibold whitespace-nowrap">الرقم الضريبي</th>
                      <th className="px-4 py-2.5 font-semibold whitespace-nowrap">الرصيد (<OmrSymbol />)</th>
                      <th className="px-4 py-2.5 font-semibold whitespace-nowrap">إجراءات</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {scopedPartiesList.length === 0 ? (
                      <tr>
                        <td colSpan={isConsolidatedAdminView ? 7 : 6} className="px-4 py-8 text-center text-slate-500">
                          لا توجد ذمم مطابقة للبحث.
                        </td>
                      </tr>
                    ) : (
                      scopedPartiesList.map((p) => (
                        <tr key={p.id} className="hover:bg-slate-50/70">
                          <td className="px-4 py-2.5 font-medium text-slate-900">{p.name}</td>
                          <td className="px-4 py-2.5 text-slate-600 whitespace-nowrap">
                            {p.partyType === 'customer' ? 'عميل (ذمم مدينة)' : 'مورد (ذمم دائنة)'}
                          </td>
                          {isConsolidatedAdminView && (
                            <td className="px-4 py-2.5 text-slate-600 whitespace-nowrap">{getBranchName(p.branchId)}</td>
                          )}
                          <td className="px-4 py-2.5 font-mono-num text-slate-500 whitespace-nowrap" dir="ltr">
                            {p.phone || '—'}
                          </td>
                          <td className="px-4 py-2.5 font-mono-num text-slate-500 whitespace-nowrap" dir="ltr">
                            {p.taxNumber || '—'}
                          </td>
                          <td className="px-4 py-2.5 font-mono-num font-semibold text-slate-900 whitespace-nowrap" dir="ltr">
                            {p.balanceOMR}
                          </td>
                          <td className="px-4 py-2.5 whitespace-nowrap">
                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => openPartyEdit(p)}
                                className="inline-flex items-center gap-1 rounded border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
                              >
                                <Pencil className="w-3 h-3" />
                              </button>
                              <button
                                type="button"
                                onClick={() => setPartyToDelete(p)}
                                className="inline-flex items-center gap-1 rounded border border-red-200 bg-white px-2 py-1 text-[11px] font-medium text-red-700 hover:bg-red-50 cursor-pointer"
                              >
                                <Trash2 className="w-3 h-3" />
                              </button>
                            </div>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Party Add / Edit Modal */}
      {partyModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-2 sm:p-4"
          onClick={() => setPartyModalOpen(false)}
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={handlePartySubmit}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md max-h-[92dvh] flex flex-col rounded-xl border border-slate-200 bg-white shadow-2xl overflow-hidden"
          >
            <div className="px-4 sm:px-5 py-3.5 border-b border-slate-200 flex items-center justify-between shrink-0">
              <h4 className="text-sm font-bold text-slate-900">
                {editingParty
                  ? 'تعديل بيانات الطرف'
                  : partyFormType === 'customer'
                  ? 'إضافة عميل جديد'
                  : 'إضافة مورد جديد'}
              </h4>
              <button
                type="button"
                onClick={() => setPartyModalOpen(false)}
                className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-4 sm:p-5 space-y-3 text-xs overflow-y-auto min-h-0 flex-1">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-slate-600 mb-1">النوع</label>
                  <select
                    value={partyFormType}
                    disabled={Boolean(editingParty)}
                    onChange={(e) => setPartyFormType(e.target.value as 'customer' | 'supplier')}
                    className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-slate-900 disabled:bg-slate-50"
                  >
                    <option value="customer">عميل</option>
                    <option value="supplier">مورد</option>
                  </select>
                </div>
                <div>
                  <label className="block text-slate-600 mb-1">الفرع</label>
                  <select
                    value={partyFormBranch}
                    disabled={Boolean(editingParty)}
                    onChange={(e) => setPartyFormBranch(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-slate-900 disabled:bg-slate-50"
                  >
                    {snapshot.branches.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              <div>
                <label className="block text-slate-600 mb-1">الاسم *</label>
                <input
                  type="text"
                  required
                  value={partyFormName}
                  onChange={(e) => setPartyFormName(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-slate-900"
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-slate-600 mb-1">رقم الهاتف</label>
                  <input
                    type="text"
                    dir="ltr"
                    value={partyFormPhone}
                    onChange={(e) => setPartyFormPhone(e.target.value)}
                    placeholder="+968 9000 0000"
                    className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono-num text-slate-900 text-left"
                  />
                </div>
                <div>
                  <label className="block text-slate-600 mb-1">الرقم الضريبي</label>
                  <input
                    type="text"
                    dir="ltr"
                    value={partyFormTax}
                    onChange={(e) => setPartyFormTax(e.target.value)}
                    placeholder="OM1100000000"
                    className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono-num text-slate-900 text-left"
                  />
                </div>
              </div>
              <div>
                <label className="block text-slate-600 mb-1">الرصيد (<OmrSymbol />)</label>
                <input
                  type="text"
                  inputMode="decimal"
                  dir="ltr"
                  value={partyFormBalance}
                  onChange={(e) => setPartyFormBalance(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono-num text-slate-900 text-left"
                />
              </div>
            </div>
            <div className="px-5 py-3 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setPartyModalOpen(false)}
                className="rounded-lg border border-slate-200 bg-white px-3.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                إلغاء
              </button>
              <button
                type="submit"
                disabled={partyBusy}
                className="rounded-lg bg-slate-900 px-4 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
              >
                {partyBusy ? 'جاري الحفظ...' : editingParty ? 'حفظ التعديلات' : 'إضافة وحفظ'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Party Delete Confirm Modal */}
      {partyToDelete && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-2 sm:p-4"
          onClick={() => setPartyToDelete(null)}
          role="dialog"
          aria-modal="true"
        >
          <div
            className="w-full max-w-md max-h-[92dvh] overflow-y-auto rounded-xl border border-slate-200 bg-white p-4 sm:p-5 shadow-2xl space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <h4 className="text-sm font-bold text-slate-900">تأكيد حذف الطرف</h4>
            <p className="text-xs text-slate-600 leading-relaxed">
              هل أنت متأكد من حذف "{partyToDelete.name}"؟ لن يتم السماح بالحذف إذا كانت هناك فواتير مرتبطة به.
            </p>
            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setPartyToDelete(null)}
                className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                إلغاء
              </button>
              <button
                type="button"
                disabled={partyBusy}
                onClick={() => void handleConfirmPartyDelete()}
                className="rounded-lg bg-red-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-red-700 disabled:opacity-50 cursor-pointer"
              >
                {partyBusy ? 'جاري الحذف...' : 'تأكيد الحذف'}
              </button>
            </div>
          </div>
        </div>
      )}

      {previewExpense && previewExpense.attachmentDataUrl && isSafeAttachmentSrc(previewExpense.attachmentDataUrl) && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-2 sm:p-4"
          onClick={() => setPreviewExpense(null)}
          role="dialog"
          aria-modal="true"
          aria-label="معاينة مستند المصروف"
        >
          <div
            className="w-full max-w-4xl max-h-[92dvh] flex flex-col rounded-xl bg-white border border-slate-200 shadow-2xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-start justify-between gap-3">
              <div className="min-w-0">
                <h4 className="text-sm font-bold text-slate-900 truncate">
                  {previewExpense.description}
                </h4>
                <div className="mt-0.5 text-[11px] text-slate-500 font-mono-num flex flex-wrap items-center gap-x-2" dir="ltr">
                  <span>{previewExpense.attachmentName || 'مستند مرفق'}</span>
                  {previewExpense.attachmentSizeBytes ? (
                    <span>· {formatFileSizeLabel(previewExpense.attachmentSizeBytes)}</span>
                  ) : null}
                  <span>· {previewExpense.totalOMR} <OmrSymbol /></span>
                  <span>· {previewExpense.createdAt.slice(0, 16).replace('T', ' ')}</span>
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <a
                  href={previewExpense.attachmentDataUrl}
                  download={previewExpense.attachmentName || 'expense-document'}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                >
                  <Download className="w-3.5 h-3.5" />
                  تحميل
                </a>
                <button
                  type="button"
                  onClick={() => setPreviewExpense(null)}
                  className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900 cursor-pointer"
                  aria-label="إغلاق"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {previewExpense.attachmentMimeType === 'application/pdf' ||
            previewExpense.attachmentDataUrl.startsWith('data:application/pdf') ? (
              <MultiPagePdfViewer
                src={previewExpense.attachmentDataUrl}
                title={previewExpense.attachmentName || 'PDF Preview'}
              />
            ) : (
              <div className="flex-1 overflow-auto bg-slate-100 p-4 flex items-center justify-center min-h-[320px]">
                <img
                  src={previewExpense.attachmentDataUrl}
                  alt={previewExpense.attachmentName || previewExpense.description}
                  className="max-h-[70vh] max-w-full rounded-lg border border-slate-200 bg-white object-contain shadow-xs"
                />
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
