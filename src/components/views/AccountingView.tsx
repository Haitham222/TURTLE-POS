import React, { useMemo, useState } from 'react';
import { CurrencySymbol, OmrSymbol } from '../OmrSymbol.tsx';
import { BookOpen, Building, FileSpreadsheet, Plus, Printer, RotateCcw } from 'lucide-react';
import { computeFinancialStatements } from '../../core/accountingEngine.ts';
import { d, subOMR, sumOMR, toOMR } from '../../core/decimal.ts';
import { resolveBranchCurrency } from '../../core/gccCountries.ts';
import {
  buildAccountsReport,
  buildBalanceSheetReport,
  buildFixedAssetsReport,
  buildGeneralLedgerReport,
  buildIncomeStatementReport,
  buildJournalEntriesReport,
  buildTrialBalanceReport,
} from '../../core/reportsEngine.ts';
import type { FixedAsset } from '../../core/types.ts';
import {
  exportAllReportsToExcel,
  exportReportToExcel,
  printOrganizedMultiSectionPdfReport,
  printOrganizedPdfReport,
  type ReportExportMeta,
} from '../../lib/reportExporter.ts';
import type { ERPStateSnapshot } from '../../offline/indexedDbStore.ts';
import type { DepreciationInput, ReversalInput } from '../../offline/syncEngine.ts';

interface AccountingViewProps {
  snapshot: ERPStateSnapshot;
  activeBranchId: string;
  userId: string;
  isConsolidatedAdminView: boolean;
  onReverseJournal: (payload: ReversalInput) => Promise<void>;
  onPostDepreciation: (payload: DepreciationInput) => Promise<void>;
  onAddFixedAsset: (asset: FixedAsset) => Promise<void>;
}

export const AccountingView: React.FC<AccountingViewProps> = ({
  snapshot,
  activeBranchId,
  userId,
  isConsolidatedAdminView,
  onReverseJournal,
  onPostDepreciation,
  onAddFixedAsset,
}) => {
  const [subTab, setSubTab] = useState<'journals' | 'ledger' | 'trial' | 'statements' | 'assets'>('journals');
  const [selectedAccountId, setSelectedAccountId] = useState<string>(snapshot.accounts[0]?.id ?? 'acc-cash');
  const [reversingEntryId, setReversingEntryId] = useState<string | null>(null);
  const [reversalReason, setReversalReason] = useState<string>('');
  const [feedback, setFeedback] = useState<string | null>(null);

  // Add Fixed Asset form
  const [assetCode, setAssetCode] = useState<string>('');
  const [assetName, setAssetName] = useState<string>('');
  const [assetCategory, setAssetCategory] = useState<string>('أجهزة ومعدات');
  const [assetCost, setAssetCost] = useState<string>('500.000');
  const [assetSalvage, setAssetSalvage] = useState<string>('50.000');
  const [assetMonths, setAssetMonths] = useState<string>('36');

  const scopedEntries = useMemo(
    () =>
      isConsolidatedAdminView
        ? snapshot.journalEntries
        : snapshot.journalEntries.filter((j) => j.branchId === activeBranchId),
    [snapshot.journalEntries, activeBranchId, isConsolidatedAdminView],
  );

  const scopedAssets = useMemo(
    () =>
      isConsolidatedAdminView
        ? snapshot.fixedAssets ?? []
        : (snapshot.fixedAssets ?? []).filter((a) => a.branchId === activeBranchId),
    [snapshot.fixedAssets, activeBranchId, isConsolidatedAdminView],
  );

  const statements = useMemo(
    () => computeFinancialStatements(scopedEntries, snapshot.accounts),
    [scopedEntries, snapshot.accounts],
  );

  const ledgerLines = useMemo(() => {
    const rows: {
      entryNumber: string;
      entryDate: string;
      description: string;
      debitOMR: string;
      creditOMR: string;
      status: string;
    }[] = [];
    for (const je of scopedEntries) {
      for (const l of je.lines) {
        if (l.accountId === selectedAccountId) {
          rows.push({
            entryNumber: je.entryNumber,
            entryDate: je.entryDate,
            description: l.memo || je.description,
            debitOMR: l.debitOMR,
            creditOMR: l.creditOMR,
            status: je.status,
          });
        }
      }
    }
    return rows;
  }, [scopedEntries, selectedAccountId]);

  const handleConfirmReverse = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reversingEntryId) return;
    try {
      await onReverseJournal({
        idempotencyKey: `rev-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        entryId: reversingEntryId,
        reason: reversalReason,
        userId,
        timestamp: new Date().toISOString(),
      });
      setReversingEntryId(null);
      setReversalReason('');
      setFeedback('تم إنشاء قيد عكسي متوازن وتوثيق السبب دون حذف القيد الأصلي.');
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'فشل عكس القيد');
    }
  };

  const handleDepreciate = async (asset: FixedAsset) => {
    setFeedback(null);
    try {
      await onPostDepreciation({
        idempotencyKey: `dep-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        branchId: asset.branchId,
        assetId: asset.id,
        userId,
        timestamp: new Date().toISOString(),
      });
      setFeedback(`تم خصم القسط الشهري للأصل "${asset.name}" وتحديث قيمته.`);
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'تعذر خصم القسط الشهري');
    }
  };

  const handleCreateAsset = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!assetCode.trim() || !assetName.trim()) return;
    const now = new Date().toISOString();
    const asset: FixedAsset = {
      id: `fa-${Date.now()}`,
      branchId: activeBranchId,
      assetCode: assetCode.trim().toUpperCase(),
      name: assetName.trim(),
      category: assetCategory.trim() || 'معدات',
      acquisitionDate: now.slice(0, 10),
      costOMR: toOMR(assetCost || '0'),
      salvageValueOMR: toOMR(assetSalvage || '0'),
      usefulLifeMonths: Math.max(1, Number.parseInt(assetMonths || '36', 10) || 36),
      accumulatedDepOMR: '0.000',
      status: 'active',
      createdAt: now,
    };
    await onAddFixedAsset(asset);
    setAssetCode('');
    setAssetName('');
    setFeedback(`تم تسجيل الأصل الثابت "${asset.name}" في سجل الأصول.`);
  };

  const activeBranchObj = snapshot.branches.find((b) => b.id === activeBranchId);
  const scopeCurrency = isConsolidatedAdminView
    ? resolveBranchCurrency({ countryCode: 'OM', currencyCode: 'OMR' }, snapshot.currencies)
    : resolveBranchCurrency(activeBranchObj, snapshot.currencies);

  const buildExportMeta = (): ReportExportMeta => {
    const activeBranchName = activeBranchObj?.name ?? activeBranchId;
    return {
      companyProfile: snapshot.companyProfile,
      branchScopeLabel: isConsolidatedAdminView
        ? 'تقرير موحد لجميع الفروع'
        : `فرع: ${activeBranchName}`,
      dateRangeLabel: 'كافة الفترات المسجلة',
      generatedAt: new Date().toISOString(),
      branchCurrency: scopeCurrency,
    };
  };

  const buildAllAccountingDatasets = () => [
    buildJournalEntriesReport({ entries: scopedEntries, branches: snapshot.branches }),
    buildGeneralLedgerReport({
      entries: scopedEntries,
      accounts: snapshot.accounts,
      branches: snapshot.branches,
      selectedAccountId: 'all',
    }),
    buildTrialBalanceReport({ entries: scopedEntries, accounts: snapshot.accounts }),
    buildIncomeStatementReport({ entries: scopedEntries, accounts: snapshot.accounts }),
    buildBalanceSheetReport({ entries: scopedEntries, accounts: snapshot.accounts }),
    buildFixedAssetsReport({ assets: scopedAssets, branches: snapshot.branches }),
    buildAccountsReport({ accounts: snapshot.accounts, treasuries: snapshot.treasuries }),
  ];

  const handleExportAllExcel = () => {
    exportAllReportsToExcel(
      buildAllAccountingDatasets(),
      buildExportMeta(),
      'accounting-assets-full-report',
    );
    setFeedback('تم تصدير جميع تفاصيل المحاسبة والأصول الثابتة في ملف Excel منظم (7 أوراق عمل).');
  };

  const handleExportAllPdf = () => {
    printOrganizedMultiSectionPdfReport({
      title: 'التقرير الشامل للمحاسبة والأصول الثابتة',
      subtitle: 'يشمل القيود اليومية، دفتر الأستاذ العام، ميزان المراجعة، قائمة الدخل، المركز المالي، الأصول الثابتة، ودليل الحسابات',
      datasets: buildAllAccountingDatasets(),
      meta: buildExportMeta(),
      filePrefix: 'accounting-assets-full-report',
    });
  };

  const handleExportCurrentTabExcel = () => {
    const meta = buildExportMeta();
    if (subTab === 'journals') {
      exportReportToExcel(
        buildJournalEntriesReport({ entries: scopedEntries, branches: snapshot.branches }),
        meta,
      );
    } else if (subTab === 'ledger') {
      exportReportToExcel(
        buildGeneralLedgerReport({
          entries: scopedEntries,
          accounts: snapshot.accounts,
          branches: snapshot.branches,
          selectedAccountId,
        }),
        meta,
      );
    } else if (subTab === 'trial') {
      exportReportToExcel(
        buildTrialBalanceReport({ entries: scopedEntries, accounts: snapshot.accounts }),
        meta,
      );
    } else if (subTab === 'statements') {
      exportAllReportsToExcel(
        [
          buildIncomeStatementReport({ entries: scopedEntries, accounts: snapshot.accounts }),
          buildBalanceSheetReport({ entries: scopedEntries, accounts: snapshot.accounts }),
        ],
        meta,
        'financial-statements',
      );
    } else if (subTab === 'assets') {
      exportReportToExcel(
        buildFixedAssetsReport({ assets: scopedAssets, branches: snapshot.branches }),
        meta,
      );
    }
  };

  const handleExportCurrentTabPdf = () => {
    const meta = buildExportMeta();
    if (subTab === 'journals') {
      printOrganizedPdfReport(
        buildJournalEntriesReport({ entries: scopedEntries, branches: snapshot.branches }),
        meta,
      );
    } else if (subTab === 'ledger') {
      printOrganizedPdfReport(
        buildGeneralLedgerReport({
          entries: scopedEntries,
          accounts: snapshot.accounts,
          branches: snapshot.branches,
          selectedAccountId,
        }),
        meta,
      );
    } else if (subTab === 'trial') {
      printOrganizedPdfReport(
        buildTrialBalanceReport({ entries: scopedEntries, accounts: snapshot.accounts }),
        meta,
      );
    } else if (subTab === 'statements') {
      printOrganizedMultiSectionPdfReport({
        title: 'القوائم المالية (الدخل والمركز المالي)',
        subtitle: 'قائمة الدخل (الأرباح والخسائر — FIFO) وقائمة المركز المالي (الميزانية العمومية)',
        datasets: [
          buildIncomeStatementReport({ entries: scopedEntries, accounts: snapshot.accounts }),
          buildBalanceSheetReport({ entries: scopedEntries, accounts: snapshot.accounts }),
        ],
        meta,
        filePrefix: 'financial-statements',
      });
    } else if (subTab === 'assets') {
      printOrganizedPdfReport(
        buildFixedAssetsReport({ assets: scopedAssets, branches: snapshot.branches }),
        meta,
      );
    }
  };

  return (
    <div className="space-y-6">
      {!isConsolidatedAdminView && !scopeCurrency.isBaseOMR && (
        <div className="rounded-lg border border-sky-200 bg-sky-50 px-4 py-2.5 text-xs text-sky-900 flex flex-wrap items-center justify-between gap-2">
          <span>
            <strong>{scopeCurrency.countryNameAr}</strong> — عملة الفرع المحلية:{' '}
            <strong>{scopeCurrency.currencyNameAr} ({scopeCurrency.currencyCode} <CurrencySymbol code={scopeCurrency.currencyCode} />)</strong>
          </span>
          <span className="font-mono-num text-[11px]">
            1 {scopeCurrency.currencyCode} = {scopeCurrency.rateToOMR} <OmrSymbol /> · القيود المحاسبية محفوظة بعملة الأساس (<OmrSymbol />) لضمان توازن الميزان الموحّد
          </span>
        </div>
      )}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg">
          {[
            { id: 'journals', label: 'القيود اليومية' },
            { id: 'ledger', label: 'حركة الحسابات' },
            { id: 'trial', label: 'ملخص الأرصدة' },
            { id: 'statements', label: 'الأرباح والميزانية' },
            { id: 'assets', label: 'الأصول' },
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setSubTab(tab.id as typeof subTab)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                subTab === tab.id ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="text-xs text-slate-600 ms-1">
            النطاق المحاسبي:{' '}
            <strong className="text-slate-900">
              {isConsolidatedAdminView ? 'تقرير موحد لجميع الفروع' : 'معزول حسب الفرع النشط'}
            </strong>
          </div>
          <button
            type="button"
            onClick={handleExportAllExcel}
            className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 cursor-pointer whitespace-nowrap"
            title="تصدير القيود اليومية + الأستاذ العام + ميزان المراجعة + قائمة الدخل + المركز المالي + الأصول الثابتة + دليل الحسابات في ملف Excel واحد"
          >
            <FileSpreadsheet className="w-3.5 h-3.5" />
            تصدير الكل Excel
          </button>
          <button
            type="button"
            onClick={handleExportAllPdf}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 cursor-pointer whitespace-nowrap"
            title="معاينة وتنزيل جميع تفاصيل المحاسبة والأصول الثابتة كملف PDF منظم"
          >
            <Printer className="w-3.5 h-3.5" />
            تصدير الكل PDF
          </button>
        </div>
      </div>

      {feedback && (
        <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs text-emerald-800">
          {feedback}
        </div>
      )}

      {reversingEntryId && (
        <form onSubmit={handleConfirmReverse} className="rounded-xl border border-amber-200 bg-amber-50/70 p-4 space-y-3">
          <div className="text-xs font-bold text-amber-900">إنشاء قيد عكسي موثق (القيود المرحلة لا تُحذف)</div>
          <div className="flex flex-wrap gap-2">
            <input
              type="text"
              required
              placeholder="اكتب سبب القيد العكسي للتوثيق الرقابي..."
              value={reversalReason}
              onChange={(e) => setReversalReason(e.target.value)}
              className="flex-1 min-w-0 w-full sm:w-auto sm:min-w-[240px] rounded-lg border border-amber-200 bg-white px-3 py-2 text-xs text-slate-900"
            />
            <button
              type="submit"
              className="rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 cursor-pointer"
            >
              تأكيد العكس
            </button>
            <button
              type="button"
              onClick={() => setReversingEntryId(null)}
              className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-700 cursor-pointer"
            >
              إلغاء
            </button>
          </div>
        </form>
      )}

      {subTab === 'journals' && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2.5">
            <span className="text-xs text-slate-600">
              إجمالي القيود المعروضة: <strong className="font-mono-num text-slate-900">{scopedEntries.length}</strong>
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleExportCurrentTabExcel}
                className="inline-flex items-center gap-1 rounded-md border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-[11px] font-semibold text-emerald-800 hover:bg-emerald-100 cursor-pointer whitespace-nowrap"
              >
                <FileSpreadsheet className="w-3 h-3" />
                Excel
              </button>
              <button
                type="button"
                onClick={handleExportCurrentTabPdf}
                className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-800 hover:bg-slate-50 cursor-pointer whitespace-nowrap"
              >
                <Printer className="w-3 h-3" />
                PDF
              </button>
            </div>
          </div>
          {scopedEntries.length === 0 ? (
            <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
              لا توجد قيود محاسبية مسجلة بعد. يتم إنشاء القيود تلقائياً عند إصدار الفواتير أو المصروفات.
            </div>
          ) : (
            scopedEntries.map((entry) => (
              <div key={entry.id} className="rounded-xl border border-slate-200 bg-white overflow-hidden">
                <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 bg-slate-50 border-b border-slate-200 text-xs">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono-num font-bold text-slate-900">{entry.entryNumber}</span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono-num text-slate-500">{entry.entryDate}</span>
                    <span aria-hidden="true">·</span>
                    <span className="text-slate-700">{entry.description}</span>
                  </div>
                  <div className="flex items-center gap-3">
                    <span className="font-mono-num text-slate-700">
                      مدين = دائن: <strong>{entry.totalDebitOMR} <OmrSymbol /></strong>
                    </span>
                    <span
                      className={`font-medium ${
                        entry.status === 'posted'
                          ? 'text-emerald-700'
                          : entry.status === 'reversed'
                          ? 'text-slate-500'
                          : 'text-amber-700'
                      }`}
                    >
                      {entry.status === 'posted' ? 'مرحّل' : entry.status === 'reversed' ? 'معكوس' : 'بانتظار المزامنة'}
                    </span>
                    {entry.status !== 'reversed' && entry.sourceType !== 'reversal' && (
                      <button
                        type="button"
                        onClick={() => setReversingEntryId(entry.id)}
                        className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100 cursor-pointer"
                      >
                        <RotateCcw className="w-3 h-3" />
                        قيد عكسي
                      </button>
                    )}
                  </div>
                </div>
                <div className="overflow-x-auto">
                <table className="w-full text-right text-xs">
                  <thead className="text-slate-500 border-b border-slate-100">
                    <tr>
                      <th className="px-4 py-2 font-medium">رمز الحساب</th>
                      <th className="px-4 py-2 font-medium">اسم الحساب</th>
                      <th className="px-4 py-2 font-medium">البيان</th>
                      <th className="px-4 py-2 font-medium">مدين (<OmrSymbol />)</th>
                      <th className="px-4 py-2 font-medium">دائن (<OmrSymbol />)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {entry.lines.map((line, lineIdx) => (
                      <tr key={`${entry.id}-${line.id}-${lineIdx}`}>
                        <td className="px-4 py-2 font-mono-num text-slate-600">{line.accountCode}</td>
                        <td className="px-4 py-2 font-medium text-slate-900">{line.accountName}</td>
                        <td className="px-4 py-2 text-slate-600">{line.memo}</td>
                        <td className="px-4 py-2 font-mono-num text-slate-900">{line.debitOMR}</td>
                        <td className="px-4 py-2 font-mono-num text-slate-900">{line.creditOMR}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                </div>
              </div>
            ))
          )}
        </div>
      )}

      {subTab === 'ledger' && (
        <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <BookOpen className="w-4 h-4 text-slate-700" />
              <h3 className="text-sm font-bold text-slate-900">حركة الحسابات</h3>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={selectedAccountId}
                onChange={(e) => setSelectedAccountId(e.target.value)}
                className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-900"
              >
                {snapshot.accounts.map((acc) => (
                  <option key={acc.id} value={acc.id}>
                    {acc.code} — {acc.name}
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={handleExportCurrentTabExcel}
                className="inline-flex items-center gap-1 rounded-md border border-emerald-200 bg-emerald-50 px-2.5 py-1.5 text-[11px] font-semibold text-emerald-800 hover:bg-emerald-100 cursor-pointer whitespace-nowrap"
              >
                <FileSpreadsheet className="w-3 h-3" />
                Excel
              </button>
              <button
                type="button"
                onClick={handleExportCurrentTabPdf}
                className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-[11px] font-semibold text-slate-800 hover:bg-slate-50 cursor-pointer whitespace-nowrap"
              >
                <Printer className="w-3 h-3" />
                PDF
              </button>
            </div>
          </div>
          {ledgerLines.length === 0 ? (
            <div className="p-8 text-center text-sm text-slate-500">لا توجد حركات مسجلة على هذا الحساب بعد.</div>
          ) : (
            <div className="overflow-x-auto">
            <table className="w-full text-right text-xs">
              <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                <tr>
                  <th className="px-4 py-3 font-semibold">رقم القيد</th>
                  <th className="px-4 py-3 font-semibold">التاريخ</th>
                  <th className="px-4 py-3 font-semibold">البيان</th>
                  <th className="px-4 py-3 font-semibold">مدين (<OmrSymbol />)</th>
                  <th className="px-4 py-3 font-semibold">دائن (<OmrSymbol />)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {ledgerLines.map((row, idx) => (
                  <tr key={idx}>
                    <td className="px-4 py-2.5 font-mono-num font-semibold text-slate-900">{row.entryNumber}</td>
                    <td className="px-4 py-2.5 font-mono-num text-slate-500">{row.entryDate}</td>
                    <td className="px-4 py-2.5 text-slate-700">{row.description}</td>
                    <td className="px-4 py-2.5 font-mono-num text-slate-900">{row.debitOMR}</td>
                    <td className="px-4 py-2.5 font-mono-num text-slate-900">{row.creditOMR}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            </div>
          )}
        </div>
      )}

      {subTab === 'trial' && (
        <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-bold text-slate-900">ملخص الأرصدة (<OmrSymbol />)</h3>
            <div className="flex flex-wrap items-center gap-3">
              <span className={`text-xs font-semibold ${statements.trialBalance.isBalanced ? 'text-emerald-700' : 'text-red-700'}`}>
                {statements.trialBalance.isBalanced ? <>الميزان متوازن بدقة 0.001 <OmrSymbol /></> : 'عدم توازن'}
              </span>
              <button
                type="button"
                onClick={handleExportCurrentTabExcel}
                className="inline-flex items-center gap-1 rounded-md border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-[11px] font-semibold text-emerald-800 hover:bg-emerald-100 cursor-pointer whitespace-nowrap"
              >
                <FileSpreadsheet className="w-3 h-3" />
                Excel
              </button>
              <button
                type="button"
                onClick={handleExportCurrentTabPdf}
                className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-800 hover:bg-slate-50 cursor-pointer whitespace-nowrap"
              >
                <Printer className="w-3 h-3" />
                PDF
              </button>
            </div>
          </div>
          <div className="overflow-x-auto">
          <table className="w-full text-right text-xs">
            <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
              <tr>
                <th className="px-4 py-3 font-semibold">الرمز</th>
                <th className="px-4 py-3 font-semibold">الحساب</th>
                <th className="px-4 py-3 font-semibold">إجمالي المدين</th>
                <th className="px-4 py-3 font-semibold">إجمالي الدائن</th>
                <th className="px-4 py-3 font-semibold">رصيد مدين (<OmrSymbol />)</th>
                <th className="px-4 py-3 font-semibold">رصيد دائن (<OmrSymbol />)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {statements.trialBalance.rows.map((r) => (
                <tr key={r.accountId}>
                  <td className="px-4 py-2.5 font-mono-num text-slate-600">{r.accountCode}</td>
                  <td className="px-4 py-2.5 font-medium text-slate-900">{r.accountName}</td>
                  <td className="px-4 py-2.5 font-mono-num text-slate-600">{r.totalDebitOMR}</td>
                  <td className="px-4 py-2.5 font-mono-num text-slate-600">{r.totalCreditOMR}</td>
                  <td className="px-4 py-2.5 font-mono-num font-semibold text-slate-900">{r.netDebitOMR}</td>
                  <td className="px-4 py-2.5 font-mono-num font-semibold text-slate-900">{r.netCreditOMR}</td>
                </tr>
              ))}
            </tbody>
            <tfoot className="bg-slate-50 border-t border-slate-200 font-bold text-slate-900">
              <tr>
                <td colSpan={4} className="px-4 py-3">
                  الإجمالي المتوازن
                </td>
                <td className="px-4 py-3 font-mono-num">{statements.trialBalance.totalDebitOMR} <OmrSymbol /></td>
                <td className="px-4 py-3 font-mono-num">{statements.trialBalance.totalCreditOMR} <OmrSymbol /></td>
              </tr>
            </tfoot>
          </table>
          </div>
        </div>
      )}

      {subTab === 'statements' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2.5">
            <span className="text-xs font-semibold text-slate-700">تصدير قائمة الدخل وقائمة المركز المالي</span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleExportCurrentTabExcel}
                className="inline-flex items-center gap-1 rounded-md border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-[11px] font-semibold text-emerald-800 hover:bg-emerald-100 cursor-pointer whitespace-nowrap"
              >
                <FileSpreadsheet className="w-3 h-3" />
                Excel
              </button>
              <button
                type="button"
                onClick={handleExportCurrentTabPdf}
                className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-800 hover:bg-slate-50 cursor-pointer whitespace-nowrap"
              >
                <Printer className="w-3 h-3" />
                PDF
              </button>
            </div>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-3">
            <h3 className="text-sm font-bold text-slate-900 border-b border-slate-100 pb-3">الأرباح والخسائر</h3>
            <div className="space-y-2 text-xs">
              <div className="flex justify-between">
                <span className="text-slate-600">إجمالي إيرادات المبيعات</span>
                <span className="font-mono-num font-medium text-slate-900">{statements.incomeStatement.grossSalesOMR} <OmrSymbol /></span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-600">يُخصم: مردودات المبيعات</span>
                <span className="font-mono-num text-red-700">({statements.incomeStatement.salesReturnsOMR}) <OmrSymbol /></span>
              </div>
              <div className="flex justify-between font-semibold border-t border-slate-100 pt-2">
                <span>صافي الإيرادات</span>
                <span className="font-mono-num">{statements.incomeStatement.netRevenueOMR} <OmrSymbol /></span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-600">تكلفة البضاعة المباعة</span>
                <span className="font-mono-num text-red-700">({statements.incomeStatement.cogsOMR}) <OmrSymbol /></span>
              </div>
              <div className="flex justify-between font-semibold border-t border-slate-100 pt-2">
                <span>مجمل الربح</span>
                <span className="font-mono-num text-emerald-700">{statements.incomeStatement.grossProfitOMR} <OmrSymbol /></span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-600">المصروفات</span>
                <span className="font-mono-num text-red-700">({statements.incomeStatement.operatingExpensesOMR}) <OmrSymbol /></span>
              </div>
              <div className="flex justify-between text-sm font-bold border-t border-slate-200 pt-3">
                <span>صافي الربح / الخسارة</span>
                <span className="font-mono-num text-emerald-700">{statements.incomeStatement.netProfitOMR} <OmrSymbol /></span>
              </div>
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-3">
            <h3 className="text-sm font-bold text-slate-900 border-b border-slate-100 pb-3">المركز المالي (ملخص الميزانية العمومية)</h3>
            <div className="space-y-2 text-xs">
              <div className="flex justify-between">
                <span className="text-slate-600">إجمالي الأصول (الصندوق، البنك، العملاء، المخزون، ضريبة المدخلات)</span>
                <span className="font-mono-num font-bold text-slate-900">{statements.balanceSheet.totalAssetsOMR} <OmrSymbol /></span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-600">إجمالي الالتزامات (الموردون، ضريبة المخرجات)</span>
                <span className="font-mono-num font-medium text-slate-900">{statements.balanceSheet.totalLiabilitiesOMR} <OmrSymbol /></span>
              </div>
              <div className="flex justify-between border-t border-slate-200 pt-3 font-bold text-sm">
                <span>صافي حقوق الملكية والأرباح المرحلة</span>
                <span className="font-mono-num text-slate-900">{statements.balanceSheet.equityAndRetainedOMR} <OmrSymbol /></span>
              </div>
            </div>
          </div>
        </div>
        </div>
      )}

      {subTab === 'assets' && (
        <div className="space-y-5">
          {/* Quick Summary Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <div className="text-xs text-slate-500">عدد الأصول</div>
              <div className="text-xl font-bold font-mono-num text-slate-900 mt-1">{scopedAssets.length}</div>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <div className="text-xs text-slate-500">إجمالي سعر الشراء</div>
              <div className="text-lg font-bold font-mono-num text-slate-900 mt-1">
                {sumOMR(scopedAssets.map((a) => a.costOMR))} <OmrSymbol />
              </div>
            </div>
            <div className="rounded-xl border border-emerald-200 bg-emerald-50/50 p-4">
              <div className="text-xs text-emerald-800">القيمة الحالية</div>
              <div className="text-lg font-bold font-mono-num text-emerald-900 mt-1">
                {sumOMR(scopedAssets.map((a) => subOMR(a.costOMR, a.accumulatedDepOMR)))} <OmrSymbol />
              </div>
            </div>
          </div>

          {/* Add Asset Form */}
          <form onSubmit={handleCreateAsset} className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
            <div className="flex items-center gap-2 border-b border-slate-100 pb-3">
              <Building className="w-4 h-4 text-slate-700" />
              <h3 className="text-sm font-bold text-slate-900">إضافة أصل جديد</h3>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-6 gap-3 items-end">
              <div>
                <label className="block text-xs text-slate-600 mb-1">رمز الأصل</label>
                <input
                  type="text"
                  required
                  placeholder="FA-002"
                  value={assetCode}
                  onChange={(e) => setAssetCode(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 px-2.5 py-2 text-xs font-mono-num"
                />
              </div>
              <div className="col-span-2">
                <label className="block text-xs text-slate-600 mb-1">اسم الأصل</label>
                <input
                  type="text"
                  required
                  placeholder="مثال: طابعة باركود / جهاز كاشير"
                  value={assetName}
                  onChange={(e) => setAssetName(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 px-2.5 py-2 text-xs"
                />
              </div>
              <div>
                <label className="block text-xs text-slate-600 mb-1">سعر الشراء (<OmrSymbol />)</label>
                <input
                  type="text"
                  inputMode="decimal"
                  value={assetCost}
                  onChange={(e) => setAssetCost(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 px-2.5 py-2 text-xs font-mono-num"
                />
              </div>
              <div>
                <label className="block text-xs text-slate-600 mb-1">القيمة المتبقية</label>
                <input
                  type="text"
                  inputMode="decimal"
                  value={assetSalvage}
                  onChange={(e) => setAssetSalvage(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 px-2.5 py-2 text-xs font-mono-num"
                />
              </div>
              <div>
                <label className="block text-xs text-slate-600 mb-1">المدة (أشهر)</label>
                <input
                  type="number"
                  min={1}
                  value={assetMonths}
                  onChange={(e) => setAssetMonths(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 px-2.5 py-2 text-xs font-mono-num"
                />
              </div>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <input
                type="text"
                placeholder="الفئة (أجهزة / أثاث / سيارات)..."
                value={assetCategory}
                onChange={(e) => setAssetCategory(e.target.value)}
                className="w-64 rounded-lg border border-slate-200 px-3 py-1.5 text-xs"
              />
              <button
                type="submit"
                className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                إضافة الأصل
              </button>
            </div>
          </form>

          {/* Simple Assets Table */}
          <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-bold text-slate-900">سجل الأصول (<OmrSymbol />)</h3>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleExportCurrentTabExcel}
                  className="inline-flex items-center gap-1 rounded-md border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-[11px] font-semibold text-emerald-800 hover:bg-emerald-100 cursor-pointer whitespace-nowrap"
                >
                  <FileSpreadsheet className="w-3 h-3" />
                  Excel
                </button>
                <button
                  type="button"
                  onClick={handleExportCurrentTabPdf}
                  className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-800 hover:bg-slate-50 cursor-pointer whitespace-nowrap"
                >
                  <Printer className="w-3 h-3" />
                  PDF
                </button>
              </div>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-right text-xs">
                <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                  <tr>
                    <th className="px-4 py-3 font-semibold">الرمز</th>
                    <th className="px-4 py-3 font-semibold">الأصل</th>
                    <th className="px-4 py-3 font-semibold">سعر الشراء</th>
                    <th className="px-4 py-3 font-semibold">القيمة المتبقية</th>
                    <th className="px-4 py-3 font-semibold">القسط الشهري</th>
                    <th className="px-4 py-3 font-semibold">المخصوم حتى الآن</th>
                    <th className="px-4 py-3 font-semibold">القيمة الحالية</th>
                    <th className="px-4 py-3 font-semibold">إجراء</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {scopedAssets.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="px-4 py-8 text-center text-slate-500">
                        لا توجد أصول مضافة حالياً.
                      </td>
                    </tr>
                  ) : (
                    scopedAssets.map((asset) => {
                      const monthly = toOMR(
                        d(asset.costOMR).minus(d(asset.salvageValueOMR)).dividedBy(asset.usefulLifeMonths),
                      );
                      const bookVal = subOMR(asset.costOMR, asset.accumulatedDepOMR);
                      return (
                        <tr key={asset.id} className="hover:bg-slate-50/70">
                          <td className="px-4 py-3 font-mono-num text-slate-600">{asset.assetCode}</td>
                          <td className="px-4 py-3 font-medium text-slate-900">{asset.name}</td>
                          <td className="px-4 py-3 font-mono-num">{asset.costOMR}</td>
                          <td className="px-4 py-3 font-mono-num text-slate-500">{asset.salvageValueOMR}</td>
                          <td className="px-4 py-3 font-mono-num text-slate-700">{monthly}</td>
                          <td className="px-4 py-3 font-mono-num text-amber-700">{asset.accumulatedDepOMR}</td>
                          <td className="px-4 py-3 font-mono-num font-bold text-slate-900">{bookVal} <OmrSymbol /></td>
                          <td className="px-4 py-3">
                            <button
                              type="button"
                              disabled={asset.status === 'fully_depreciated'}
                              onClick={() => handleDepreciate(asset)}
                              className="rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-800 hover:bg-slate-50 disabled:opacity-40 cursor-pointer"
                            >
                              {asset.status === 'fully_depreciated' ? 'مكتمل الخصم' : 'خصم القسط الشهري'}
                            </button>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
