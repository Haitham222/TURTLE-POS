import React, { useCallback, useEffect, useRef, useState } from 'react';
import type { PDFDocumentProxy, RenderTask } from 'pdfjs-dist';
import {
  ChevronLeft,
  ChevronRight,
  Loader2,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { isSafeAttachmentSrc } from '../lib/imageUtils.ts';
import {
  clampPdfPageNumber,
  formatArabicPagesCount,
  parsePdfDataUrlToBytes,
} from '../lib/pdfViewerUtils.ts';

interface MultiPagePdfViewerProps {
  src: string;
  title?: string;
}

const ZOOM_STEPS = [0.75, 1, 1.25, 1.5, 2] as const;

let pdfjsPromise: Promise<typeof import('pdfjs-dist')> | null = null;

async function loadPdfjs() {
  if (!pdfjsPromise) {
    pdfjsPromise = Promise.all([
      import('pdfjs-dist'),
      import('pdfjs-dist/build/pdf.worker.min.mjs?url'),
    ]).then(([pdfjsLib, workerModule]) => {
      pdfjsLib.GlobalWorkerOptions.workerSrc = workerModule.default;
      return pdfjsLib;
    });
  }
  return pdfjsPromise;
}

export const MultiPagePdfViewer: React.FC<MultiPagePdfViewerProps> = ({
  src,
  title = 'PDF Preview',
}) => {
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const pageWrapperRefs = useRef<Array<HTMLDivElement | null>>([]);
  const canvasRefs = useRef<Array<HTMLCanvasElement | null>>([]);

  const [pdfDoc, setPdfDoc] = useState<PDFDocumentProxy | null>(null);
  const [numPages, setNumPages] = useState<number>(0);
  const [currentPage, setCurrentPage] = useState<number>(1);
  const [renderedPages, setRenderedPages] = useState<Record<number, boolean>>({});
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [isRendering, setIsRendering] = useState<boolean>(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [zoomIndex, setZoomIndex] = useState<number>(1); // 100%
  const [containerWidth, setContainerWidth] = useState<number>(720);

  const zoom = ZOOM_STEPS[zoomIndex] ?? 1;
  const isSafe = isSafeAttachmentSrc(src);

  // Track viewport width so pages fit cleanly on both mobile and desktop screens.
  useEffect(() => {
    const el = scrollContainerRef.current;
    if (!el) return;

    const updateWidth = () => {
      const available = Math.max(260, el.clientWidth - 32);
      setContainerWidth((prev) => (Math.abs(prev - available) >= 8 ? available : prev));
    };

    updateWidth();

    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', updateWidth);
      return () => window.removeEventListener('resize', updateWidth);
    }

    const observer = new ResizeObserver(updateWidth);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // Load PDF document from data URL bytes or remote URL.
  useEffect(() => {
    let cancelled = false;
    let activeDoc: PDFDocumentProxy | null = null;
    let loadingTask: ReturnType<typeof import('pdfjs-dist').getDocument> | null = null;

    setPdfDoc(null);
    setNumPages(0);
    setCurrentPage(1);
    setRenderedPages({});
    setErrorMessage(null);
    pageWrapperRefs.current = [];
    canvasRefs.current = [];

    if (!isSafe) {
      setIsLoading(false);
      setErrorMessage('رابط المستند غير آمن أو غير مدعوم للمعاينة.');
      return;
    }

    setIsLoading(true);

    (async () => {
      try {
        const pdfjsLib = await loadPdfjs();
        if (cancelled) return;

        if (src.trim().toLowerCase().startsWith('data:')) {
          const bytes = parsePdfDataUrlToBytes(src);
          if (!bytes || bytes.byteLength === 0) {
            throw new Error('تعذر فك ترميز ملف PDF المرفق.');
          }
          loadingTask = pdfjsLib.getDocument({ data: bytes.slice() });
        } else {
          loadingTask = pdfjsLib.getDocument({ url: src });
        }

        const doc = await loadingTask.promise;
        if (cancelled) {
          void loadingTask.destroy().catch(() => {});
          return;
        }

        activeDoc = doc;
        setPdfDoc(doc);
        setNumPages(doc.numPages);
        setCurrentPage(1);
      } catch (err) {
        if (cancelled) return;
        setErrorMessage(
          err instanceof Error && err.message
            ? err.message
            : 'تعذر عرض صفحات ملف PDF داخل المعاينة.',
        );
      } finally {
        if (!cancelled) {
          setIsLoading(false);
        }
      }
    })();

    return () => {
      cancelled = true;
      if (activeDoc) {
        void activeDoc.cleanup().catch(() => {});
      }
      if (loadingTask) {
        void loadingTask.destroy().catch(() => {});
      }
    };
  }, [src, isSafe]);

  // Render every page sequentially so page 1 appears immediately and all pages scroll smoothly.
  useEffect(() => {
    if (!pdfDoc || numPages <= 0) return;

    let cancelled = false;
    let activeRenderTask: RenderTask | null = null;
    setIsRendering(true);

    (async () => {
      try {
        const dpr = Math.min(typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1, 2);
        const targetCssWidth = Math.max(260, Math.min(containerWidth, 920));

        for (let pageNumber = 1; pageNumber <= numPages; pageNumber += 1) {
          if (cancelled) break;
          const canvas = canvasRefs.current[pageNumber - 1];
          if (!canvas) continue;

          const page = await pdfDoc.getPage(pageNumber);
          if (cancelled) break;

          const baseViewport = page.getViewport({ scale: 1 });
          const fitScale = targetCssWidth / Math.max(1, baseViewport.width);
          const cssScale = fitScale * zoom;
          const cssViewport = page.getViewport({ scale: cssScale });
          const renderViewport = page.getViewport({ scale: cssScale * dpr });

          canvas.width = Math.ceil(renderViewport.width);
          canvas.height = Math.ceil(renderViewport.height);
          canvas.style.width = `${Math.ceil(cssViewport.width)}px`;
          canvas.style.height = `${Math.ceil(cssViewport.height)}px`;

          const ctx = canvas.getContext('2d');
          if (ctx) {
            ctx.fillStyle = '#FFFFFF';
            ctx.fillRect(0, 0, canvas.width, canvas.height);
          }

          activeRenderTask = page.render({
            canvas,
            viewport: renderViewport,
          });
          await activeRenderTask.promise;
          activeRenderTask = null;

          if (!cancelled) {
            setRenderedPages((prev) => (prev[pageNumber] ? prev : { ...prev, [pageNumber]: true }));
          }
        }
      } catch (err) {
        if (cancelled) return;
        const errName = err instanceof Error ? err.name : '';
        if (errName === 'RenderingCancelledException') return;
        setErrorMessage('تعذر رسم بعض صفحات ملف PDF. يمكنك تحميل الملف لفتحه مباشرة.');
      } finally {
        if (!cancelled) {
          setIsRendering(false);
        }
      }
    })();

    return () => {
      cancelled = true;
      if (activeRenderTask) {
        try {
          activeRenderTask.cancel();
        } catch {
          // Ignore cancellation errors on unmount/zoom change.
        }
      }
    };
  }, [pdfDoc, numPages, containerWidth, zoom]);

  const handleScroll = useCallback(() => {
    const container = scrollContainerRef.current;
    if (!container || numPages <= 1) return;

    const containerRect = container.getBoundingClientRect();
    const anchorY = containerRect.top + containerRect.height * 0.35;

    let closestPage = currentPage;
    let closestDistance = Number.POSITIVE_INFINITY;

    for (let i = 0; i < numPages; i += 1) {
      const wrapper = pageWrapperRefs.current[i];
      if (!wrapper) continue;
      const rect = wrapper.getBoundingClientRect();
      if (rect.top <= anchorY && rect.bottom >= anchorY) {
        closestPage = i + 1;
        break;
      }
      const dist = Math.min(Math.abs(rect.top - anchorY), Math.abs(rect.bottom - anchorY));
      if (dist < closestDistance) {
        closestDistance = dist;
        closestPage = i + 1;
      }
    }

    if (closestPage !== currentPage) {
      setCurrentPage(closestPage);
    }
  }, [numPages, currentPage]);

  const jumpToPage = useCallback(
    (target: number) => {
      const clamped = clampPdfPageNumber(target, numPages);
      setCurrentPage(clamped);
      const el = pageWrapperRefs.current[clamped - 1];
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    },
    [numPages],
  );

  const canUsePdfIframeFallback =
    isSafe &&
    (/^data:application\/pdf(?:;[a-z0-9=_-]+)*;base64,/i.test(src.trim()) ||
      /^https?:\/\//i.test(src.trim()));

  if (errorMessage) {
    return (
      <div className="w-full h-[68vh] flex flex-col gap-2 p-4 bg-slate-100">
        <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
          {errorMessage}
        </div>
        {canUsePdfIframeFallback && (
          <iframe
            src={src}
            title={title}
            className="w-full flex-1 rounded-lg border border-slate-200 bg-white"
          />
        )}
        <div className="text-center text-[11px] text-slate-500">
          إذا لم تظهر كل صفحات ملف PDF، يمكنك استخدام زر «تحميل» بالأعلى لفتحه مباشرة.
        </div>
      </div>
    );
  }

  return (
    <div className="w-full h-[72vh] flex flex-col bg-slate-100">
      <div className="px-4 py-2 border-b border-slate-200 bg-white flex flex-wrap items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => jumpToPage(currentPage - 1)}
            disabled={isLoading || currentPage <= 1}
            className="inline-flex items-center justify-center rounded-md border border-slate-200 bg-white p-1.5 text-slate-700 hover:bg-slate-50 disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed"
            aria-label="الصفحة السابقة"
            title="الصفحة السابقة"
          >
            <ChevronRight className="w-3.5 h-3.5" />
          </button>

          <div className="text-xs font-medium text-slate-700 font-mono-num whitespace-nowrap">
            {numPages > 0 ? (
              <span>
                صفحة <strong className="text-slate-900">{currentPage}</strong> من{' '}
                <strong className="text-slate-900">{numPages}</strong>
              </span>
            ) : (
              <span>جاري التحميل...</span>
            )}
          </div>

          <button
            type="button"
            onClick={() => jumpToPage(currentPage + 1)}
            disabled={isLoading || numPages <= 0 || currentPage >= numPages}
            className="inline-flex items-center justify-center rounded-md border border-slate-200 bg-white p-1.5 text-slate-700 hover:bg-slate-50 disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed"
            aria-label="الصفحة التالية"
            title="الصفحة التالية"
          >
            <ChevronLeft className="w-3.5 h-3.5" />
          </button>

          {numPages > 0 && (
            <span className="text-[11px] text-slate-500 border-s border-slate-200 ps-2">
              {formatArabicPagesCount(numPages)}
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5">
          {isRendering && (
            <span className="inline-flex items-center gap-1 text-[11px] text-slate-500 me-1">
              <Loader2 className="w-3 h-3 animate-spin" />
              جاري عرض الصفحات...
            </span>
          )}
          <button
            type="button"
            onClick={() => setZoomIndex((idx) => Math.max(0, idx - 1))}
            disabled={zoomIndex <= 0}
            className="inline-flex items-center justify-center rounded-md border border-slate-200 bg-white p-1.5 text-slate-700 hover:bg-slate-50 disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed"
            aria-label="تصغير"
            title="تصغير"
          >
            <ZoomOut className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setZoomIndex(1)}
            className="rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] font-semibold font-mono-num text-slate-700 hover:bg-slate-50 cursor-pointer min-w-[46px]"
            title="إعادة ضبط التكبير"
            dir="ltr"
          >
            {Math.round(zoom * 100)}%
          </button>
          <button
            type="button"
            onClick={() => setZoomIndex((idx) => Math.min(ZOOM_STEPS.length - 1, idx + 1))}
            disabled={zoomIndex >= ZOOM_STEPS.length - 1}
            className="inline-flex items-center justify-center rounded-md border border-slate-200 bg-white p-1.5 text-slate-700 hover:bg-slate-50 disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed"
            aria-label="تكبير"
            title="تكبير"
          >
            <ZoomIn className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      <div
        ref={scrollContainerRef}
        onScroll={handleScroll}
        className="flex-1 overflow-auto p-4"
        aria-label={title}
      >
        {isLoading ? (
          <div className="h-full flex flex-col items-center justify-center gap-2 text-slate-500">
            <Loader2 className="w-6 h-6 animate-spin" />
            <span className="text-xs">جاري تحميل جميع صفحات المستند...</span>
          </div>
        ) : (
          <div className="flex flex-col items-center gap-4 min-w-fit mx-auto">
            {Array.from({ length: numPages }, (_, idx) => {
              const pageNumber = idx + 1;
              return (
                <div
                  key={pageNumber}
                  ref={(el) => {
                    pageWrapperRefs.current[idx] = el;
                  }}
                  className="flex flex-col items-center gap-1.5 scroll-mt-4"
                >
                  {numPages > 1 && (
                    <div className="text-[11px] font-medium text-slate-500 font-mono-num">
                      صفحة {pageNumber} من {numPages}
                    </div>
                  )}
                  <div className="relative rounded-md border border-slate-300 bg-white shadow-sm overflow-hidden">
                    <canvas
                      ref={(el) => {
                        canvasRefs.current[idx] = el;
                      }}
                      className="block bg-white"
                      aria-label={`${title} - صفحة ${pageNumber}`}
                    />
                    {!renderedPages[pageNumber] && (
                      <div className="absolute inset-0 flex items-center justify-center bg-white/85 min-h-[180px] min-w-0 w-full">
                        <Loader2 className="w-5 h-5 animate-spin text-slate-400" />
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
