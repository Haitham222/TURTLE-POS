import React, { useMemo, useState } from 'react';
import { OmrSymbol } from '../OmrSymbol.tsx';
import {
  Building2,
  CreditCard,
  FileSpreadsheet,
  Pencil,
  Plus,
  Printer,
  Search,
  Trash2,
  Wallet,
  X,
} from 'lucide-react';
import { d, toOMR } from '../../core/decimal.ts';
import { buildAccountsReport, buildTreasuriesReport } from '../../core/reportsEngine.ts';
import type { Account, Treasury } from '../../core/types.ts';
import { exportReportToExcel, printOrganizedPdfReport } from '../../lib/reportExporter.ts';
import type { ERPStateSnapshot } from '../../offline/indexedDbStore.ts';

export interface SaveAccountInput {
  id?: string;
  code: string;
  name: string;
  nameEn?: string;
  accountType: Account['accountType'];
  subType: string;
  normalBalance: Account['normalBalance'];
}

export interface SaveTreasuryInput {
  id?: string;
  branchId: string;
  treasuryType: 'cash' | 'bank';
  name: string;
  bankName?: string;
  accountNumber?: string;
  iban?: string;
  notes?: string;
  accountId: string;
  balanceOMR: string;
}

const ACCOUNT_TYPE_LABELS: Record<Account['accountType'], string> = {
  asset: 'أصول',
  liability: 'التزامات',
  equity: 'حقوق ملكية',
  revenue: 'إيرادات',
  expense: 'مصروفات',
};

const SUBTYPE_SUGGESTIONS: Array<{ value: string; label: string }> = [
  { value: 'cash', label: 'نقدية وصناديق' },
  { value: 'bank', label: 'بنوك' },
  { value: 'ar', label: 'ذمم مدينة (عملاء)' },
  { value: 'ap', label: 'ذمم دائنة (موردون)' },
  { value: 'inventory', label: 'مخزون' },
  { value: 'fixed_asset', label: 'أصول ثابتة' },
  { value: 'operating_expense', label: 'مصروف تشغيلي' },
  { value: 'sales', label: 'إيراد مبيعات' },
  { value: 'capital', label: 'رأس مال' },
  { value: 'other', label: 'أخرى' },
];

interface ConfirmDeleteState {
  title: string;
  message: string;
  onConfirm: () => Promise<void>;
}

const DeleteConfirmDialog: React.FC<{
  state: ConfirmDeleteState | null;
  busy: boolean;
  onCancel: () => void;
}> = ({ state, busy, onCancel }) => {
  if (!state) return null;
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-2 sm:p-4"
      onClick={onCancel}
      role="dialog"
      aria-modal="true"
    >
      <div
        className="w-full max-w-md max-h-[92dvh] overflow-y-auto rounded-xl border border-slate-200 bg-white p-4 sm:p-5 shadow-2xl space-y-4"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <h4 className="text-sm font-bold text-slate-900">{state.title}</h4>
          <button
            type="button"
            onClick={onCancel}
            className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <p className="text-xs text-slate-600 leading-relaxed">{state.message}</p>
        <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
          <button
            type="button"
            onClick={onCancel}
            disabled={busy}
            className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
          >
            إلغاء
          </button>
          <button
            type="button"
            onClick={() => void state.onConfirm()}
            disabled={busy}
            className="rounded-lg bg-red-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-red-700 disabled:opacity-50 cursor-pointer"
          >
            {busy ? 'جاري الحذف...' : 'تأكيد الحذف'}
          </button>
        </div>
      </div>
    </div>
  );
};

/* -------------------------------------------------------------------------- */
/*                     Treasuries & Bank Accounts Manager                     */
/* -------------------------------------------------------------------------- */

interface TreasuriesManagerProps {
  snapshot: ERPStateSnapshot;
  activeBranchId: string;
  isConsolidatedAdminView: boolean;
  onSaveTreasury: (input: SaveTreasuryInput) => Promise<Treasury>;
  onDeleteTreasury: (treasuryId: string) => Promise<void>;
}

export const TreasuriesManagerPanel: React.FC<TreasuriesManagerProps> = ({
  snapshot,
  activeBranchId,
  isConsolidatedAdminView,
  onSaveTreasury,
  onDeleteTreasury,
}) => {
  const [branchFilter, setBranchFilter] = useState<string>(isConsolidatedAdminView ? 'all' : activeBranchId);
  const [typeFilter, setTypeFilter] = useState<'all' | 'cash' | 'bank'>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<Treasury | null>(null);
  const [busy, setBusy] = useState(false);
  const [deleteState, setDeleteState] = useState<ConfirmDeleteState | null>(null);

  // Form fields
  const [branchId, setBranchId] = useState(activeBranchId);
  const [treasuryType, setTreasuryType] = useState<'cash' | 'bank'>('bank');
  const [name, setName] = useState('');
  const [bankName, setBankName] = useState('');
  const [accountNumber, setAccountNumber] = useState('');
  const [iban, setIban] = useState('');
  const [accountId, setAccountId] = useState('acc-bank');
  const [balanceOMR, setBalanceOMR] = useState('0.000');
  const [notes, setNotes] = useState('');

  const effectiveBranchScope = isConsolidatedAdminView ? branchFilter : activeBranchId;

  const glCandidates = useMemo(() => {
    const assetAccs = snapshot.accounts.filter((a) => a.accountType === 'asset');
    return assetAccs.length > 0 ? assetAccs : snapshot.accounts;
  }, [snapshot.accounts]);

  const filteredTreasuries = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return snapshot.treasuries
      .filter((t) => {
        if (effectiveBranchScope !== 'all' && t.branchId !== effectiveBranchScope) return false;
        if (typeFilter !== 'all' && t.treasuryType !== typeFilter) return false;
        if (q) {
          const acc = snapshot.accounts.find((a) => a.id === t.accountId);
          const hay = `${t.name} ${t.bankName ?? ''} ${t.accountNumber ?? ''} ${t.iban ?? ''} ${acc?.code ?? ''} ${acc?.name ?? ''} ${t.notes ?? ''}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      })
      .slice()
      .sort((a, b) => a.branchId.localeCompare(b.branchId) || a.treasuryType.localeCompare(b.treasuryType) || a.name.localeCompare(b.name));
  }, [snapshot.treasuries, snapshot.accounts, effectiveBranchScope, typeFilter, searchQuery]);

  const totals = useMemo(() => {
    let cash = d(0);
    let bank = d(0);
    for (const t of filteredTreasuries) {
      if (t.treasuryType === 'cash') cash = cash.plus(d(t.balanceOMR));
      else bank = bank.plus(d(t.balanceOMR));
    }
    return {
      cash: toOMR(cash),
      bank: toOMR(bank),
      total: toOMR(cash.plus(bank)),
    };
  }, [filteredTreasuries]);

  const getBranchName = (id: string) => snapshot.branches.find((b) => b.id === id)?.name ?? id;
  const getAccountLabel = (id: string) => {
    const acc = snapshot.accounts.find((a) => a.id === id);
    return acc ? `${acc.code} — ${acc.name}` : id;
  };

  const openCreateModal = (presetType: 'cash' | 'bank') => {
    setEditing(null);
    setBranchId(effectiveBranchScope === 'all' ? activeBranchId : effectiveBranchScope);
    setTreasuryType(presetType);
    setName('');
    setBankName('');
    setAccountNumber('');
    setIban('');
    const defaultGl = presetType === 'cash' ? 'acc-cash' : 'acc-bank';
    setAccountId(
      snapshot.accounts.some((a) => a.id === defaultGl) ? defaultGl : glCandidates[0]?.id ?? '',
    );
    setBalanceOMR('0.000');
    setNotes('');
    setFeedback(null);
    setModalOpen(true);
  };

  const openEditModal = (t: Treasury) => {
    setEditing(t);
    setBranchId(t.branchId);
    setTreasuryType(t.treasuryType);
    setName(t.name);
    setBankName(t.bankName ?? '');
    setAccountNumber(t.accountNumber ?? '');
    setIban(t.iban ?? '');
    setAccountId(t.accountId);
    setBalanceOMR(t.balanceOMR);
    setNotes(t.notes ?? '');
    setFeedback(null);
    setModalOpen(true);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setFeedback(null);
    try {
      await onSaveTreasury({
        id: editing?.id,
        branchId,
        treasuryType,
        name,
        bankName: treasuryType === 'bank' ? bankName : bankName || undefined,
        accountNumber,
        iban: treasuryType === 'bank' ? iban : iban || undefined,
        notes,
        accountId,
        balanceOMR,
      });
      setModalOpen(false);
      setFeedback({
        type: 'ok',
        text: editing
          ? `تم تحديث بيانات "${name.trim()}" بنجاح.`
          : `تمت إضافة ${treasuryType === 'cash' ? 'الخزينة النقدية' : 'الحساب البنكي'} "${name.trim()}" بنجاح.`,
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'تعذر حفظ بيانات الخزينة أو الحساب البنكي',
      });
    } finally {
      setBusy(false);
    }
  };

  const requestDelete = (t: Treasury) => {
    setDeleteState({
      title: `حذف ${t.treasuryType === 'cash' ? 'الخزينة النقدية' : 'الحساب البنكي'}`,
      message: `هل أنت متأكد من حذف "${t.name}"؟ لن يتم السماح بالحذف إذا كانت هناك فواتير أو مصروفات مرتبطة به.`,
      onConfirm: async () => {
        setBusy(true);
        try {
          await onDeleteTreasury(t.id);
          setDeleteState(null);
          setFeedback({ type: 'ok', text: `تم حذف "${t.name}" بنجاح.` });
        } catch (err) {
          setDeleteState(null);
          setFeedback({
            type: 'err',
            text: err instanceof Error ? err.message : 'تعذر حذف الخزينة/الحساب البنكي',
          });
        } finally {
          setBusy(false);
        }
      },
    });
  };

  const getExportMeta = () => ({
    companyProfile: snapshot.companyProfile,
    branchScopeLabel:
      effectiveBranchScope === 'all' ? 'جميع الفروع (موحد)' : getBranchName(effectiveBranchScope),
    dateRangeLabel: `حتى تاريخ ${new Date().toISOString().slice(0, 10)}`,
  });

  const handleExportExcel = () => {
    const ds = buildTreasuriesReport({
      treasuries: snapshot.treasuries,
      branches: snapshot.branches,
      accounts: snapshot.accounts,
      branchId: effectiveBranchScope,
      treasuryType: typeFilter,
      searchQuery,
    });
    exportReportToExcel(ds, getExportMeta());
  };

  const handleExportPdf = () => {
    const ds = buildTreasuriesReport({
      treasuries: snapshot.treasuries,
      branches: snapshot.branches,
      accounts: snapshot.accounts,
      branchId: effectiveBranchScope,
      treasuryType: typeFilter,
      searchQuery,
    });
    printOrganizedPdfReport(ds, getExportMeta());
  };

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Building2 className="w-4 h-4 text-slate-700" />
            <h3 className="text-sm font-bold text-slate-900">إدارة الخزائن النقدية والحسابات البنكية</h3>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleExportExcel}
              className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 cursor-pointer whitespace-nowrap"
            >
              <FileSpreadsheet className="w-3.5 h-3.5" />
              Excel
            </button>
            <button
              type="button"
              onClick={handleExportPdf}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer whitespace-nowrap"
            >
              <Printer className="w-3.5 h-3.5" />
              PDF
            </button>
            <button
              type="button"
              onClick={() => openCreateModal('cash')}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-50 cursor-pointer whitespace-nowrap"
            >
              <Wallet className="w-3.5 h-3.5" />
              إضافة خزينة
            </button>
            <button
              type="button"
              onClick={() => openCreateModal('bank')}
              className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 cursor-pointer whitespace-nowrap"
            >
              <CreditCard className="w-3.5 h-3.5" />
              إضافة حساب بنكي
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 pt-2 border-t border-slate-100">
          <div className="relative flex-1 min-w-0 w-full sm:w-auto sm:min-w-[200px]">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="بحث باسم الخزينة، البنك، رقم الحساب، IBAN أو رمز الحساب..."
              className="w-full rounded-lg border border-slate-200 bg-white pr-8 pl-3 py-1.5 text-xs text-slate-900"
            />
          </div>
          {isConsolidatedAdminView && (
            <select
              value={branchFilter}
              onChange={(e) => setBranchFilter(e.target.value)}
              className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-900"
            >
              <option value="all">جميع الفروع (موحد)</option>
              {snapshot.branches.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
          )}
          <select
            value={typeFilter}
            onChange={(e) => setTypeFilter(e.target.value as 'all' | 'cash' | 'bank')}
            className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-900"
          >
            <option value="all">كل الأنواع</option>
            <option value="cash">خزائن نقدية فقط</option>
            <option value="bank">حسابات بنكية فقط</option>
          </select>
        </div>

        <div className="flex flex-wrap items-center gap-x-5 gap-y-1 text-[11px] text-slate-600 pt-1">
          <span>
            العدد: <strong className="font-mono-num text-slate-900">{filteredTreasuries.length}</strong>
          </span>
          <span>
            النقدية: <strong className="font-mono-num text-slate-900">{totals.cash} <OmrSymbol /></strong>
          </span>
          <span>
            البنوك: <strong className="font-mono-num text-slate-900">{totals.bank} <OmrSymbol /></strong>
          </span>
          <span>
            إجمالي السيولة: <strong className="font-mono-num text-emerald-700">{totals.total} <OmrSymbol /></strong>
          </span>
        </div>
      </div>

      {feedback && (
        <div
          className={`rounded-lg border px-3.5 py-2 text-xs flex items-center justify-between gap-2 ${
            feedback.type === 'ok'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
              : 'border-red-200 bg-red-50 text-red-800'
          }`}
        >
          <span>{feedback.text}</span>
          <button type="button" onClick={() => setFeedback(null)} className="cursor-pointer opacity-70 hover:opacity-100">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-right text-xs">
            <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
              <tr>
                <th className="px-4 py-2.5 font-semibold whitespace-nowrap">الفرع</th>
                <th className="px-4 py-2.5 font-semibold whitespace-nowrap">النوع</th>
                <th className="px-4 py-2.5 font-semibold">اسم الخزينة / الحساب</th>
                <th className="px-4 py-2.5 font-semibold whitespace-nowrap">اسم البنك</th>
                <th className="px-4 py-2.5 font-semibold whitespace-nowrap">رقم الحساب / IBAN</th>
                <th className="px-4 py-2.5 font-semibold whitespace-nowrap">الحساب المحاسبي</th>
                <th className="px-4 py-2.5 font-semibold whitespace-nowrap">الرصيد (<OmrSymbol />)</th>
                <th className="px-4 py-2.5 font-semibold whitespace-nowrap">إجراءات</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredTreasuries.length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-4 py-8 text-center text-slate-500">
                    لا توجد خزائن أو حسابات بنكية مطابقة للبحث.
                  </td>
                </tr>
              ) : (
                filteredTreasuries.map((t) => (
                  <tr key={t.id} className="hover:bg-slate-50/70">
                    <td className="px-4 py-2.5 text-slate-600 whitespace-nowrap">{getBranchName(t.branchId)}</td>
                    <td className="px-4 py-2.5 whitespace-nowrap text-slate-700 font-medium">
                      {t.treasuryType === 'cash' ? 'خزينة نقدية' : 'حساب بنكي'}
                    </td>
                    <td className="px-4 py-2.5">
                      <div className="font-semibold text-slate-900">{t.name}</div>
                      {t.notes && <div className="text-[11px] text-slate-500 truncate max-w-[220px]">{t.notes}</div>}
                    </td>
                    <td className="px-4 py-2.5 text-slate-700 whitespace-nowrap">{t.bankName || '—'}</td>
                    <td className="px-4 py-2.5 font-mono-num text-slate-700 whitespace-nowrap" dir="ltr">
                      <div>{t.accountNumber || '—'}</div>
                      {t.iban && <div className="text-[10px] text-slate-500">{t.iban}</div>}
                    </td>
                    <td className="px-4 py-2.5 text-slate-600 whitespace-nowrap">{getAccountLabel(t.accountId)}</td>
                    <td
                      className={`px-4 py-2.5 font-mono-num font-bold whitespace-nowrap ${
                        d(t.balanceOMR).lt(0) ? 'text-red-700' : 'text-emerald-700'
                      }`}
                      dir="ltr"
                    >
                      {t.balanceOMR}
                    </td>
                    <td className="px-4 py-2.5 whitespace-nowrap">
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => openEditModal(t)}
                          className="inline-flex items-center gap-1 rounded border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
                          title="تعديل"
                        >
                          <Pencil className="w-3 h-3" />
                          تعديل
                        </button>
                        <button
                          type="button"
                          onClick={() => requestDelete(t)}
                          className="inline-flex items-center gap-1 rounded border border-red-200 bg-white px-2 py-1 text-[11px] font-medium text-red-700 hover:bg-red-50 cursor-pointer"
                          title="حذف"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
            {filteredTreasuries.length > 0 && (
              <tfoot className="bg-slate-50 border-t border-slate-200 font-bold text-slate-900">
                <tr>
                  <td colSpan={6} className="px-4 py-2.5">
                    الإجمالي ({filteredTreasuries.length} حساب)
                  </td>
                  <td className="px-4 py-2.5 font-mono-num text-emerald-700" dir="ltr">
                    {totals.total} <OmrSymbol />
                  </td>
                  <td />
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      </div>

      {modalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-2 sm:p-4"
          onClick={() => setModalOpen(false)}
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={handleSubmit}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-lg max-h-[92dvh] flex flex-col rounded-xl border border-slate-200 bg-white shadow-2xl overflow-hidden"
          >
            <div className="px-4 sm:px-5 py-3.5 border-b border-slate-200 flex items-center justify-between shrink-0">
              <h4 className="text-sm font-bold text-slate-900">
                {editing
                  ? 'تعديل بيانات الخزينة / الحساب البنكي'
                  : treasuryType === 'cash'
                  ? 'إضافة خزينة نقدية جديدة'
                  : 'إضافة حساب بنكي جديد'}
              </h4>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-4 sm:p-5 space-y-3.5 text-xs overflow-y-auto min-h-0 flex-1">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-slate-600 mb-1">الفرع</label>
                  <select
                    value={branchId}
                    onChange={(e) => setBranchId(e.target.value)}
                    disabled={!isConsolidatedAdminView && Boolean(editing)}
                    className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-slate-900 disabled:bg-slate-50"
                  >
                    {snapshot.branches.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-slate-600 mb-1">النوع</label>
                  <select
                    value={treasuryType}
                    onChange={(e) => {
                      const nextType = e.target.value as 'cash' | 'bank';
                      setTreasuryType(nextType);
                      if (!editing) {
                        const targetGl = nextType === 'cash' ? 'acc-cash' : 'acc-bank';
                        if (snapshot.accounts.some((a) => a.id === targetGl)) setAccountId(targetGl);
                      }
                    }}
                    className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-slate-900"
                  >
                    <option value="cash">خزينة نقدية</option>
                    <option value="bank">حساب بنكي</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-slate-600 mb-1">اسم الخزينة / الحساب *</label>
                <input
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder={treasuryType === 'bank' ? 'مثال: بنك مسقط — حساب المبيعات' : 'مثال: صندوق الكاشير الرئيسي'}
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-slate-900"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-slate-600 mb-1">
                    {treasuryType === 'bank' ? 'اسم البنك' : 'اسم البنك / الجهة (اختياري)'}
                  </label>
                  <input
                    type="text"
                    value={bankName}
                    onChange={(e) => setBankName(e.target.value)}
                    placeholder="مثال: بنك مسقط / بنك ظفار"
                    className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-slate-900"
                  />
                </div>
                <div>
                  <label className="block text-slate-600 mb-1">رقم الحساب / رمز الخزينة</label>
                  <input
                    type="text"
                    dir="ltr"
                    value={accountNumber}
                    onChange={(e) => setAccountNumber(e.target.value)}
                    placeholder="0123-45678901-001"
                    className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono-num text-slate-900 text-left"
                  />
                </div>
              </div>

              {treasuryType === 'bank' && (
                <div>
                  <label className="block text-slate-600 mb-1">رقم الآيبان (IBAN)</label>
                  <input
                    type="text"
                    dir="ltr"
                    value={iban}
                    onChange={(e) => setIban(e.target.value.toUpperCase())}
                    placeholder="OM430270000000000000000"
                    className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono-num text-slate-900 text-left"
                  />
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-slate-600 mb-1">الحساب المحاسبي المرتبط</label>
                  <select
                    value={accountId}
                    onChange={(e) => setAccountId(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-slate-900"
                  >
                    {glCandidates.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.code} — {a.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-slate-600 mb-1">الرصيد الحالي / الافتتاحي (<OmrSymbol />)</label>
                  <input
                    type="text"
                    inputMode="decimal"
                    dir="ltr"
                    value={balanceOMR}
                    onChange={(e) => setBalanceOMR(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono-num text-slate-900 text-left"
                  />
                </div>
              </div>

              <div>
                <label className="block text-slate-600 mb-1">ملاحظات (اختياري)</label>
                <input
                  type="text"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="تفاصيل إضافية عن الخزينة أو الحساب البنكي..."
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-slate-900"
                />
              </div>
            </div>

            <div className="px-5 py-3 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="rounded-lg border border-slate-200 bg-white px-3.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                إلغاء
              </button>
              <button
                type="submit"
                disabled={busy}
                className="rounded-lg bg-slate-900 px-4 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
              >
                {busy ? 'جاري الحفظ...' : editing ? 'حفظ التعديلات' : 'إضافة وحفظ'}
              </button>
            </div>
          </form>
        </div>
      )}

      <DeleteConfirmDialog state={deleteState} busy={busy} onCancel={() => setDeleteState(null)} />
    </div>
  );
};

/* -------------------------------------------------------------------------- */
/*                       Chart of Accounts Manager Panel                      */
/* -------------------------------------------------------------------------- */

interface AccountsManagerProps {
  snapshot: ERPStateSnapshot;
  onSaveAccount: (input: SaveAccountInput) => Promise<Account>;
  onDeleteAccount: (accountId: string) => Promise<void>;
}

export const AccountsManagerPanel: React.FC<AccountsManagerProps> = ({
  snapshot,
  onSaveAccount,
  onDeleteAccount,
}) => {
  const [typeFilter, setTypeFilter] = useState<'all' | Account['accountType']>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<Account | null>(null);
  const [busy, setBusy] = useState(false);
  const [deleteState, setDeleteState] = useState<ConfirmDeleteState | null>(null);

  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [nameEn, setNameEn] = useState('');
  const [accountType, setAccountType] = useState<Account['accountType']>('expense');
  const [subType, setSubType] = useState('operating_expense');
  const [normalBalance, setNormalBalance] = useState<Account['normalBalance']>('debit');

  const filteredAccounts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return snapshot.accounts
      .filter((a) => {
        if (typeFilter !== 'all' && a.accountType !== typeFilter) return false;
        if (q) {
          const hay = `${a.code} ${a.name} ${a.nameEn ?? ''} ${a.subType} ${ACCOUNT_TYPE_LABELS[a.accountType]}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      })
      .slice()
      .sort((a, b) => a.code.localeCompare(b.code, 'en', { numeric: true }));
  }, [snapshot.accounts, typeFilter, searchQuery]);

  const openCreateModal = () => {
    setEditing(null);
    setCode('');
    setName('');
    setNameEn('');
    setAccountType('expense');
    setSubType('operating_expense');
    setNormalBalance('debit');
    setFeedback(null);
    setModalOpen(true);
  };

  const openEditModal = (a: Account) => {
    setEditing(a);
    setCode(a.code);
    setName(a.name);
    setNameEn(a.nameEn ?? '');
    setAccountType(a.accountType);
    setSubType(a.subType);
    setNormalBalance(a.normalBalance);
    setFeedback(null);
    setModalOpen(true);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setFeedback(null);
    try {
      await onSaveAccount({
        id: editing?.id,
        code,
        name,
        nameEn,
        accountType,
        subType,
        normalBalance,
      });
      setModalOpen(false);
      setFeedback({
        type: 'ok',
        text: editing
          ? `تم تحديث الحساب (${code.trim()}) — "${name.trim()}" بنجاح.`
          : `تمت إضافة الحساب الجديد (${code.trim()}) — "${name.trim()}" إلى دليل الحسابات.`,
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'تعذر حفظ الحساب',
      });
    } finally {
      setBusy(false);
    }
  };

  const requestDelete = (a: Account) => {
    setDeleteState({
      title: 'حذف حساب من دليل الحسابات',
      message: `هل أنت متأكد من حذف الحساب (${a.code}) — "${a.name}"؟ لن يتم السماح بالحذف إذا كان مرتبطاً بخزينة أو مصروف أو قيد يومي.`,
      onConfirm: async () => {
        setBusy(true);
        try {
          await onDeleteAccount(a.id);
          setDeleteState(null);
          setFeedback({ type: 'ok', text: `تم حذف الحساب (${a.code}) بنجاح.` });
        } catch (err) {
          setDeleteState(null);
          setFeedback({
            type: 'err',
            text: err instanceof Error ? err.message : 'تعذر حذف الحساب',
          });
        } finally {
          setBusy(false);
        }
      },
    });
  };

  const exportMeta = () => ({
    companyProfile: snapshot.companyProfile,
    branchScopeLabel: 'دليل الحسابات المركزي (جميع الفروع)',
    dateRangeLabel: `حتى تاريخ ${new Date().toISOString().slice(0, 10)}`,
  });

  const handleExportExcel = () => {
    const ds = buildAccountsReport({
      accounts: snapshot.accounts,
      treasuries: snapshot.treasuries,
      accountType: typeFilter,
      searchQuery,
    });
    exportReportToExcel(ds, exportMeta());
  };

  const handleExportPdf = () => {
    const ds = buildAccountsReport({
      accounts: snapshot.accounts,
      treasuries: snapshot.treasuries,
      accountType: typeFilter,
      searchQuery,
    });
    printOrganizedPdfReport(ds, exportMeta());
  };

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-bold text-slate-900">دليل وأرقام الحسابات المحاسبية</h3>
            <p className="text-[11px] text-slate-500 mt-0.5">
              يمكنك تعديل أرقام وأسماء الحسابات وإضافة حسابات جديدة (مثل حسابات بنكية أو بنود مصاريف)، مع حماية الحسابات الأساسية من الحذف.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleExportExcel}
              className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 cursor-pointer whitespace-nowrap"
            >
              <FileSpreadsheet className="w-3.5 h-3.5" />
              Excel
            </button>
            <button
              type="button"
              onClick={handleExportPdf}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer whitespace-nowrap"
            >
              <Printer className="w-3.5 h-3.5" />
              PDF
            </button>
            <button
              type="button"
              onClick={openCreateModal}
              className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 cursor-pointer whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              إضافة حساب
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 pt-2 border-t border-slate-100">
          <div className="relative flex-1 min-w-0 w-full sm:w-auto sm:min-w-[200px]">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="بحث برقم الحساب أو الاسم..."
              className="w-full rounded-lg border border-slate-200 bg-white pr-8 pl-3 py-1.5 text-xs text-slate-900"
            />
          </div>
          <select
            value={typeFilter}
            onChange={(e) => setTypeFilter(e.target.value as 'all' | Account['accountType'])}
            className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-900"
          >
            <option value="all">جميع التصنيفات</option>
            <option value="asset">أصول</option>
            <option value="liability">التزامات</option>
            <option value="equity">حقوق ملكية</option>
            <option value="revenue">إيرادات</option>
            <option value="expense">مصروفات</option>
          </select>
        </div>
      </div>

      {feedback && (
        <div
          className={`rounded-lg border px-3.5 py-2 text-xs flex items-center justify-between gap-2 ${
            feedback.type === 'ok'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
              : 'border-red-200 bg-red-50 text-red-800'
          }`}
        >
          <span>{feedback.text}</span>
          <button type="button" onClick={() => setFeedback(null)} className="cursor-pointer opacity-70 hover:opacity-100">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-right text-xs">
            <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
              <tr>
                <th className="px-4 py-2.5 font-semibold whitespace-nowrap">رقم الحساب</th>
                <th className="px-4 py-2.5 font-semibold">اسم الحساب</th>
                <th className="px-4 py-2.5 font-semibold whitespace-nowrap">التصنيف</th>
                <th className="px-4 py-2.5 font-semibold whitespace-nowrap">الفرعي</th>
                <th className="px-4 py-2.5 font-semibold whitespace-nowrap">الطبيعة</th>
                <th className="px-4 py-2.5 font-semibold whitespace-nowrap">خزائن مرتبطة</th>
                <th className="px-4 py-2.5 font-semibold whitespace-nowrap">النوع</th>
                <th className="px-4 py-2.5 font-semibold whitespace-nowrap">إجراءات</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredAccounts.length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-4 py-8 text-center text-slate-500">
                    لا توجد حسابات مطابقة للبحث.
                  </td>
                </tr>
              ) : (
                filteredAccounts.map((a) => {
                  const linkedCount = snapshot.treasuries.filter((t) => t.accountId === a.id).length;
                  return (
                    <tr key={a.id} className="hover:bg-slate-50/70">
                      <td className="px-4 py-2.5 font-mono-num font-bold text-slate-900 whitespace-nowrap" dir="ltr">
                        {a.code}
                      </td>
                      <td className="px-4 py-2.5">
                        <div className="font-semibold text-slate-900">{a.name}</div>
                        {a.nameEn && <div className="text-[11px] text-slate-500" dir="ltr">{a.nameEn}</div>}
                      </td>
                      <td className="px-4 py-2.5 text-slate-700 whitespace-nowrap">
                        {ACCOUNT_TYPE_LABELS[a.accountType]}
                      </td>
                      <td className="px-4 py-2.5 font-mono-num text-[11px] text-slate-500 whitespace-nowrap" dir="ltr">
                        {a.subType}
                      </td>
                      <td className="px-4 py-2.5 text-slate-700 whitespace-nowrap">
                        {a.normalBalance === 'debit' ? 'مدين' : 'دائن'}
                      </td>
                      <td className="px-4 py-2.5 font-mono-num text-slate-600 whitespace-nowrap">
                        {linkedCount > 0 ? linkedCount : '—'}
                      </td>
                      <td className="px-4 py-2.5 whitespace-nowrap text-[11px] text-slate-600">
                        {a.isSystem ? 'أساسي' : 'مخصص'}
                      </td>
                      <td className="px-4 py-2.5 whitespace-nowrap">
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => openEditModal(a)}
                            className="inline-flex items-center gap-1 rounded border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
                            title="تعديل"
                          >
                            <Pencil className="w-3 h-3" />
                            تعديل
                          </button>
                          <button
                            type="button"
                            disabled={a.isSystem}
                            onClick={() => requestDelete(a)}
                            className="inline-flex items-center gap-1 rounded border border-red-200 bg-white px-2 py-1 text-[11px] font-medium text-red-700 hover:bg-red-50 disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer"
                            title={a.isSystem ? 'حساب أساسي محمي من الحذف' : 'حذف'}
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {modalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-2 sm:p-4"
          onClick={() => setModalOpen(false)}
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={handleSubmit}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-lg max-h-[92dvh] flex flex-col rounded-xl border border-slate-200 bg-white shadow-2xl overflow-hidden"
          >
            <div className="px-4 sm:px-5 py-3.5 border-b border-slate-200 flex items-center justify-between shrink-0">
              <h4 className="text-sm font-bold text-slate-900">
                {editing ? `تعديل الحساب (${editing.code})` : 'إضافة حساب جديد'}
              </h4>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-4 sm:p-5 space-y-3.5 text-xs overflow-y-auto min-h-0 flex-1">
              {editing?.isSystem && (
                <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] text-amber-900">
                  هذا حساب أساسي للنظام؛ يمكنك تعديل رقم الحساب واسمه فقط، بينما يظل تصنيفه وطبيعته ثابتة لضمان توازن القيود.
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-slate-600 mb-1">رقم الحساب *</label>
                  <input
                    type="text"
                    required
                    dir="ltr"
                    value={code}
                    onChange={(e) => setCode(e.target.value)}
                    placeholder="1025"
                    className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono-num text-slate-900 text-left"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-slate-600 mb-1">اسم الحساب (عربي) *</label>
                  <input
                    type="text"
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="مثال: حساب البنك الأهلي العُماني"
                    className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-slate-900"
                  />
                </div>
              </div>

              <div>
                <label className="block text-slate-600 mb-1">الاسم بالإنجليزية (اختياري)</label>
                <input
                  type="text"
                  dir="ltr"
                  value={nameEn}
                  onChange={(e) => setNameEn(e.target.value)}
                  placeholder="Ahli Bank Current Account"
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-slate-900 text-left"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-slate-600 mb-1">التصنيف الرئيسي</label>
                  <select
                    value={accountType}
                    disabled={Boolean(editing?.isSystem)}
                    onChange={(e) => {
                      const t = e.target.value as Account['accountType'];
                      setAccountType(t);
                      if (!editing) {
                        setNormalBalance(t === 'asset' || t === 'expense' ? 'debit' : 'credit');
                        if (t === 'expense') setSubType('operating_expense');
                        else if (t === 'asset') setSubType('bank');
                        else if (t === 'liability') setSubType('ap');
                        else if (t === 'revenue') setSubType('sales');
                        else setSubType('capital');
                      }
                    }}
                    className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-slate-900 disabled:bg-slate-50"
                  >
                    <option value="asset">أصول</option>
                    <option value="liability">التزامات</option>
                    <option value="equity">حقوق ملكية</option>
                    <option value="revenue">إيرادات</option>
                    <option value="expense">مصروفات</option>
                  </select>
                </div>
                <div>
                  <label className="block text-slate-600 mb-1">التصنيف الفرعي</label>
                  <select
                    value={subType}
                    disabled={Boolean(editing?.isSystem)}
                    onChange={(e) => setSubType(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-slate-900 disabled:bg-slate-50"
                  >
                    {SUBTYPE_SUGGESTIONS.map((s) => (
                      <option key={s.value} value={s.value}>
                        {s.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-slate-600 mb-1">طبيعة الرصيد</label>
                  <select
                    value={normalBalance}
                    disabled={Boolean(editing?.isSystem)}
                    onChange={(e) => setNormalBalance(e.target.value as Account['normalBalance'])}
                    className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-slate-900 disabled:bg-slate-50"
                  >
                    <option value="debit">مدين</option>
                    <option value="credit">دائن</option>
                  </select>
                </div>
              </div>
            </div>

            <div className="px-5 py-3 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="rounded-lg border border-slate-200 bg-white px-3.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                إلغاء
              </button>
              <button
                type="submit"
                disabled={busy}
                className="rounded-lg bg-slate-900 px-4 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
              >
                {busy ? 'جاري الحفظ...' : editing ? 'حفظ التعديلات' : 'إضافة الحساب'}
              </button>
            </div>
          </form>
        </div>
      )}

      <DeleteConfirmDialog state={deleteState} busy={busy} onCancel={() => setDeleteState(null)} />
    </div>
  );
};
