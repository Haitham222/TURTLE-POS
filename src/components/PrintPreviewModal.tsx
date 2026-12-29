import React, { useEffect, useRef, useState } from 'react';
import { Download, ExternalLink, FileText, Loader2, Printer, X } from 'lucide-react';
import {
  cleanupPrintPortal,
  closePrintPreview,
  downloadHtmlDocumentAsPdf,
  printHtmlViaMainWindow,
  subscribePrintPreview,
  type PdfGenerationResult,
  type PrintPreviewRequest,
} from '../lib/pdfEngine.ts';

export const PrintPreviewHost: React.FC = () => {
  const [request, setRequest] = useState<PrintPreviewRequest | null>(null);
  const [downloading, setDownloading] = useState(false);
  const [printing, setPrinting] = useState(false);
  const [generatedPdf, setGeneratedPdf] = useState<PdfGenerationResult | null>(null);
  const [notice, setNotice] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const previewIframeRef = useRef<HTMLIFrameElement | null>(null);
  const activeBlobUrlRef = useRef<string | null>(null);
  const activeReqRef = useRef<PrintPreviewRequest | null>(null);

  const revokeActiveBlob = () => {
    if (activeBlobUrlRef.current) {
      URL.revokeObjectURL(activeBlobUrlRef.current);
      activeBlobUrlRef.current = null;
    }
  };

  useEffect(() => {
    const unsub = subscribePrintPreview((next) => {
      cleanupPrintPortal();
      revokeActiveBlob();
      activeReqRef.current = next;
      setGeneratedPdf(null);
      setRequest(next);
      setNotice(null);
      setDownloading(false);
      setPrinting(false);
    });
    return () => {
      unsub();
      activeReqRef.current = null;
      cleanupPrintPortal();
      revokeActiveBlob();
    };
  }, []);

  if (!request) return null;

  const handleClose = () => {
    activeReqRef.current = null;
    cleanupPrintPortal();
    revokeActiveBlob();
    setGeneratedPdf(null);
    closePrintPreview();
  };

  const handleDownloadPdf = async (customReasonNotice?: string) => {
    const targetReq = request;
    setNotice(null);
    setDownloading(true);
    try {
      const result = await downloadHtmlDocumentAsPdf({
        html: targetReq.html,
        filename: targetReq.filename,
        orientation: targetReq.orientation,
        pageSelector: targetReq.pageSelector,
        marginMm: targetReq.marginMm,
        sourceIframe: previewIframeRef.current,
      });
      if (activeReqRef.current !== targetReq) {
        URL.revokeObjectURL(result.blobUrl);
        return;
      }
      revokeActiveBlob();
      activeBlobUrlRef.current = result.blobUrl;
      setGeneratedPdf(result);
      setNotice({
        type: 'ok',
        text:
          customReasonNotice ??
          `تم إنشاء ملف PDF بنجاح (${result.filename} · ${Math.max(1, Math.round(result.sizeBytes / 1024))} KB). إذا لم يبدأ التحميل تلقائياً داخل المتصفح، اضغط زر «حفظ الملف يدوياً» بالأسفل.`,
      });
    } catch (err) {
      if (activeReqRef.current !== targetReq) return;
      setNotice({
        type: 'err',
        text: err instanceof Error ? err.message : 'تعذر إنشاء ملف PDF. يرجى المحاولة مرة أخرى.',
      });
    } finally {
      if (activeReqRef.current === targetReq) setDownloading(false);
    }
  };

  const handlePrint = () => {
    const targetReq = request;
    setNotice(null);
    setPrinting(true);

    // Mount standalone HTML into #turtle-print-portal under document.body and call
    // window.print() synchronously inside the click gesture so browsers open the
    // real print dialog without blank pages, overflow clipping, or iframe blocks.
    printHtmlViaMainWindow(targetReq.html, {
      orientation: targetReq.orientation,
      marginMm: targetReq.marginMm ?? 12,
      title: targetReq.title,
      onBeforePrint: () => {
        if (activeReqRef.current !== targetReq) return;
        setPrinting(false);
        setNotice({
          type: 'ok',
          text: 'تم فتح نافذة الطباعة.',
        });
      },
      onBlocked: () => {
        if (activeReqRef.current !== targetReq) return;
        setPrinting(false);
        // If running inside a sandboxed preview frame that suppresses window.print(),
        // automatically prepare a real PDF so the user can open and print it in one click.
        void handleDownloadPdf(
          'المتصفح المدمج يمنع فتح نافذة الطباعة مباشرة — تم تجهيز نسخة PDF جاهزة للطباعة. اضغط «فتح PDF» للطباعة أو «حفظ الملف يدوياً».',
        );
      },
    });
  };

  return (
    <div
      className="fixed inset-0 z-[70] bg-slate-900/65 flex items-center justify-center p-2 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label={`معاينة PDF والطباعة — ${request.title}`}
      onClick={handleClose}
    >
      <div
        className="w-full max-w-6xl h-[92vh] flex flex-col rounded-xl border border-slate-200 bg-white overflow-hidden shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Top Toolbar */}
        <div className="px-4 py-3 border-b border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="p-2 rounded-lg bg-slate-900 text-white shrink-0">
              <FileText className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm font-bold text-slate-900 truncate">{request.title}</h3>
              {request.subtitle && (
                <p className="text-[11px] text-slate-500 truncate">{request.subtitle}</p>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={downloading}
              onClick={() => void handleDownloadPdf()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 px-3.5 py-2 text-xs font-semibold text-white hover:bg-emerald-800 disabled:opacity-60 cursor-pointer"
            >
              {downloading ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Download className="w-3.5 h-3.5" />
              )}
              {downloading ? 'جاري إنشاء PDF...' : 'تحميل ملف PDF'}
            </button>

            <button
              type="button"
              disabled={printing}
              onClick={handlePrint}
              className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-60 cursor-pointer"
            >
              {printing ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Printer className="w-3.5 h-3.5" />
              )}
              طباعة مباشرة
            </button>

            <button
              type="button"
              onClick={handleClose}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100 cursor-pointer"
              aria-label="إغلاق المعاينة"
            >
              <X className="w-4 h-4" />
              إغلاق
            </button>
          </div>
        </div>

        {notice && (
          <div
            className={`px-4 py-2.5 text-xs border-b flex flex-wrap items-center justify-between gap-2 ${
              notice.type === 'ok'
                ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                : 'bg-red-50 border-red-200 text-red-900'
            }`}
          >
            <span>{notice.text}</span>
            {generatedPdf && notice.type === 'ok' && (
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <a
                  href={generatedPdf.blobUrl}
                  download={generatedPdf.filename}
                  className="inline-flex items-center gap-1 rounded-md bg-emerald-700 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-emerald-800"
                >
                  <Download className="w-3 h-3" />
                  حفظ الملف يدوياً
                </a>
                <a
                  href={generatedPdf.blobUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 rounded-md border border-emerald-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-emerald-800 hover:bg-emerald-100"
                >
                  <ExternalLink className="w-3 h-3" />
                  فتح PDF
                </a>
              </div>
            )}
          </div>
        )}

        {/* Live Document Preview Frame */}
        <div className="flex-1 bg-slate-200/80 p-3 sm:p-5 overflow-auto flex justify-center">
          <div
            className={`bg-white shadow-lg rounded-md overflow-hidden w-full ${
              request.orientation === 'landscape' ? 'max-w-[1122px]' : 'max-w-[820px]'
            } min-h-[500px]`}
          >
            <iframe
              ref={previewIframeRef}
              title={request.title}
              srcDoc={request.html}
              className="w-full h-full min-h-[72vh] border-0 bg-white"
            />
          </div>
        </div>
      </div>
    </div>
  );
};
