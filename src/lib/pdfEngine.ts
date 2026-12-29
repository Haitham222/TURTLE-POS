import html2canvas from 'html2canvas-pro';
import { jsPDF } from 'jspdf';

export interface PrintPreviewRequest {
  title: string;
  subtitle?: string;
  html: string;
  filename: string;
  orientation: 'portrait' | 'landscape';
  /** Optional selector when HTML already contains explicit A4 page sections (e.g. '.sheet'). */
  pageSelector?: string;
  marginMm?: number;
}

export interface PdfGenerationResult {
  filename: string;
  blobUrl: string;
  blob: Blob;
  sizeBytes: number;
}

type PrintPreviewListener = (req: PrintPreviewRequest | null) => void;

const previewListeners = new Set<PrintPreviewListener>();

export function requestPrintPreview(req: PrintPreviewRequest): void {
  previewListeners.forEach((listener) => listener(req));
}

export function closePrintPreview(): void {
  previewListeners.forEach((listener) => listener(null));
}

export function subscribePrintPreview(listener: PrintPreviewListener): () => void {
  previewListeners.add(listener);
  return () => {
    previewListeners.delete(listener);
  };
}

export function sanitizePdfFilename(raw: string): string {
  const cleaned = raw
    .trim()
    .replace(/[\\/:*?"<>|]+/g, '-')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
  const base = cleaned || `document-${new Date().toISOString().slice(0, 10)}`;
  return base.toLowerCase().endsWith('.pdf') ? base : `${base}.pdf`;
}

export function hasPendingImages(root: Document | HTMLElement): boolean {
  const imgs = Array.from(
    root instanceof Document ? root.images : root.querySelectorAll('img'),
  );
  return imgs.some((img) => !img.complete);
}

export async function waitForImages(
  root: Document | HTMLElement,
  timeoutMs = 2500,
): Promise<void> {
  const imgs = Array.from(
    root instanceof Document ? root.images : root.querySelectorAll('img'),
  );
  const pending = imgs.filter((img) => !img.complete);
  if (pending.length === 0) return;

  await new Promise<void>((resolve) => {
    let remaining = pending.length;
    let finished = false;
    const finish = () => {
      if (finished) return;
      finished = true;
      resolve();
    };
    const timer = window.setTimeout(finish, timeoutMs);
    pending.forEach((img) => {
      const done = () => {
        remaining -= 1;
        if (remaining <= 0) {
          window.clearTimeout(timer);
          finish();
        }
      };
      img.addEventListener('load', done, { once: true });
      img.addEventListener('error', done, { once: true });
    });
  });
}

async function waitForFonts(doc: Document): Promise<void> {
  try {
    if ('fonts' in doc && doc.fonts?.ready) {
      await Promise.race([
        doc.fonts.ready,
        new Promise((resolve) => window.setTimeout(resolve, 1000)),
      ]);
    }
  } catch {
    // Ignore font readiness errors in restricted browsers
  }
}

function waitMs(ms: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

/**
 * Hides broken images and checks cross-origin images for canvas tainting so a single
 * external logo without CORS headers never crashes the entire PDF export.
 */
function sanitizeImagesForCanvas(root: Document | HTMLElement): Array<() => void> {
  const imgs = Array.from(
    root instanceof Document ? root.images : root.querySelectorAll('img'),
  );
  const restoreCallbacks: Array<() => void> = [];
  const currentOrigin = typeof window !== 'undefined' ? window.location.origin : '';

  for (const img of imgs) {
    const src = img.getAttribute('src') ?? '';
    if (!src) continue;

    // Broken / unloaded image
    if (!img.complete || img.naturalWidth === 0) {
      const prevDisplay = img.style.display;
      img.style.display = 'none';
      restoreCallbacks.push(() => {
        img.style.display = prevDisplay;
      });
      continue;
    }

    // Inline data URLs and blob URLs are always safe
    if (src.startsWith('data:') || src.startsWith('blob:')) continue;

    // Test whether drawing this image would taint a canvas
    let isCrossOrigin = false;
    try {
      const resolved = new URL(src, window.location.href);
      isCrossOrigin = Boolean(currentOrigin && resolved.origin !== currentOrigin);
    } catch {
      isCrossOrigin = false;
    }

    if (isCrossOrigin) {
      try {
        const probe = document.createElement('canvas');
        probe.width = 2;
        probe.height = 2;
        const pCtx = probe.getContext('2d');
        if (pCtx) {
          pCtx.drawImage(img, 0, 0, 2, 2);
          probe.toDataURL('image/png');
        }
      } catch {
        const prevDisplay = img.style.display;
        img.style.display = 'none';
        restoreCallbacks.push(() => {
          img.style.display = prevDisplay;
        });
      }
    }
  }

  return restoreCallbacks;
}

/**
 * Caps html2canvas raster scale so reports export at crisp 300+ DPI print resolution
 * while staying within browser maximum canvas limits (avoiding silent blank canvases).
 */
export function computeSafeScale(widthPx: number, heightPx: number, preferredScale = 3): number {
  const safeW = Math.max(1, widthPx);
  const safeH = Math.max(1, heightPx);
  const MAX_CANVAS_SIDE = 16_384;
  const MAX_CANVAS_AREA = 48_000_000;

  const scaleByW = MAX_CANVAS_SIDE / safeW;
  const scaleByH = MAX_CANVAS_SIDE / safeH;
  const scaleByArea = Math.sqrt(MAX_CANVAS_AREA / (safeW * safeH));
  return Math.max(1, Math.min(preferredScale, scaleByW, scaleByH, scaleByArea));
}

async function captureCanvasWithFallback(
  target: HTMLElement,
  widthPx: number,
  heightPx: number,
  preferredScale: number,
  options: Omit<Parameters<typeof html2canvas>[1], 'scale'>,
): Promise<HTMLCanvasElement> {
  const primaryScale = computeSafeScale(widthPx, heightPx, preferredScale);
  const attempts = primaryScale > 2 ? [primaryScale, 2] : [primaryScale];
  let lastErr: unknown = null;

  for (const scale of attempts) {
    try {
      const canvas = await html2canvas(target, {
        ...options,
        scale,
      });
      if (canvas.width > 0 && canvas.height > 0) {
        return canvas;
      }
    } catch (err) {
      lastErr = err;
    }
  }

  if (lastErr instanceof Error) throw lastErr;
  throw new Error('تعذر توليد صورة عالية الدقة لملف PDF.');
}

export function triggerBlobDownload(blob: Blob, filename: string): string {
  const safeName = sanitizePdfFilename(filename);
  const blobUrl = URL.createObjectURL(blob);
  try {
    const link = document.createElement('a');
    link.href = blobUrl;
    link.download = safeName;
    link.rel = 'noopener';
    link.style.display = 'none';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  } catch {
    // Caller also exposes blobUrl as a manual download link fallback
  }
  return blobUrl;
}

function createSizedOffscreenIframe(widthPx: number, heightPx = 1200): HTMLIFrameElement {
  const iframe = document.createElement('iframe');
  iframe.style.position = 'fixed';
  iframe.style.left = '-10000px';
  iframe.style.top = '0';
  iframe.style.width = `${widthPx}px`;
  iframe.style.height = `${heightPx}px`;
  iframe.style.border = '0';
  iframe.style.background = '#ffffff';
  iframe.style.pointerEvents = 'none';
  iframe.style.opacity = '0.01';
  iframe.setAttribute('aria-hidden', 'true');
  document.body.appendChild(iframe);
  return iframe;
}

async function loadHtmlIntoIframe(iframe: HTMLIFrameElement, html: string): Promise<Document> {
  const doc = iframe.contentWindow?.document;
  if (!doc) {
    throw new Error('تعذر تهيئة محرك إنشاء ملف PDF في المتصفح.');
  }

  await new Promise<void>((resolve) => {
    let settled = false;
    const done = () => {
      if (settled) return;
      settled = true;
      resolve();
    };
    iframe.addEventListener('load', done, { once: true });
    try {
      doc.open();
      doc.write(html);
      doc.close();
    } catch {
      iframe.srcdoc = html;
    }
    window.setTimeout(done, 450);
  });

  return iframe.contentWindow?.document ?? doc;
}

/**
 * Brace-aware CSS scoper that safely isolates standalone report/barcode styles under
 * a container ID without breaking @media print blocks or leaking rules onto the app.
 */
export function scopeCssForPrint(
  rawCss: string,
  scopeId: string,
  options: { preserveAtPage?: boolean } = {},
): string {
  const { preserveAtPage = false } = options;
  const cleaned = rawCss.replace(/\/\*[\s\S]*?\*\//g, '');
  const out: string[] = [];

  const scopeSelectorList = (rawSelector: string): string => {
    const trimmedGroup = rawSelector.trim();
    if (!trimmedGroup) return '';
    return trimmedGroup
      .split(',')
      .map((part) => {
        const s = part.trim();
        if (!s) return '';
        const replaced = s
          .replace(/(^|[\s>+~])html(?=$|[\s>+~.:#[])/g, `$1#${scopeId}`)
          .replace(/(^|[\s>+~])body(?=$|[\s>+~.:#[])/g, `$1#${scopeId}`)
          .replace(/(^|[\s>+~]):root(?=$|[\s>+~.:#[])/g, `$1#${scopeId}`);
        if (replaced.startsWith(`#${scopeId}`)) return replaced;
        if (replaced === '*') return `#${scopeId}, #${scopeId} *`;
        return `#${scopeId} ${replaced}`;
      })
      .filter(Boolean)
      .join(', ');
  };

  const processBlock = (css: string): string => {
    const result: string[] = [];
    let i = 0;
    const len = css.length;

    while (i < len) {
      while (i < len && /\s/.test(css[i])) i += 1;
      if (i >= len) break;

      const openIdx = css.indexOf('{', i);
      const semiIdx = css.indexOf(';', i);

      // Handle top-level @-statements without blocks (e.g. @charset, @import)
      if (semiIdx !== -1 && (openIdx === -1 || semiIdx < openIdx)) {
        i = semiIdx + 1;
        continue;
      }

      if (openIdx === -1) break;

      const prelude = css.slice(i, openIdx).trim();
      let depth = 1;
      let j = openIdx + 1;
      while (j < len && depth > 0) {
        if (css[j] === '{') depth += 1;
        else if (css[j] === '}') depth -= 1;
        j += 1;
      }
      const inner = css.slice(openIdx + 1, Math.max(openIdx + 1, j - 1)).trim();
      i = j;

      if (prelude.startsWith('@page')) {
        if (preserveAtPage) {
          result.push(`${prelude} { ${inner} }`);
        }
        continue;
      }

      if (prelude.startsWith('@media')) {
        const innerScoped = processBlock(inner);
        if (innerScoped.trim()) {
          result.push(`${prelude} { ${innerScoped} }`);
        }
        continue;
      }

      if (prelude.startsWith('@')) {
        result.push(`${prelude} { ${inner} }`);
        continue;
      }

      const scopedSel = scopeSelectorList(prelude);
      if (scopedSel && inner.trim()) {
        result.push(`${scopedSel} { ${inner} }`);
      }
    }

    return result.join('\n');
  };

  out.push(processBlock(cleaned));
  return out.join('\n');
}

function sanitizeParsedBodyForPrint(body: HTMLElement): void {
  const blockedTags = 'script,iframe,object,embed,applet,link,meta,base,form';
  body.querySelectorAll(blockedTags).forEach((el) => el.remove());

  body.querySelectorAll('*').forEach((el) => {
    for (const attr of Array.from(el.attributes)) {
      const name = attr.name.toLowerCase();
      const val = attr.value.trim().toLowerCase();
      if (name.startsWith('on')) {
        el.removeAttribute(attr.name);
        continue;
      }
      if (
        (name === 'href' || name === 'src' || name === 'xlink:href' || name === 'formaction') &&
        (val.startsWith('javascript:') || val.startsWith('vbscript:') || val.startsWith('data:text/html'))
      ) {
        el.removeAttribute(attr.name);
      }
    }
  });
}

/**
 * Same-document scoped fallback container for browsers/iframes where cross-document
 * html2canvas cloning throws or returns an empty canvas.
 */
function createScopedFallbackContainer(
  html: string,
  widthPx: number,
  scopeId: string,
  pageSelector?: string,
): { container: HTMLDivElement; cleanup: () => void } {
  const parser = new DOMParser();
  const parsed = parser.parseFromString(html, 'text/html');
  sanitizeParsedBodyForPrint(parsed.body);

  const container = document.createElement('div');
  container.id = scopeId;
  container.setAttribute('dir', parsed.documentElement.getAttribute('dir') || 'rtl');
  container.style.position = 'fixed';
  container.style.left = '-10000px';
  container.style.top = '0';
  container.style.width = pageSelector ? 'auto' : `${widthPx}px`;
  container.style.background = '#ffffff';
  container.style.color = '#0f172a';
  container.style.setProperty('padding', pageSelector ? '0' : '4px', 'important');
  container.style.pointerEvents = 'none';
  container.style.zIndex = '-1';

  const styleParts: string[] = [];
  parsed.querySelectorAll('style').forEach((styleEl) => {
    const scoped = scopeCssForPrint(styleEl.textContent ?? '', scopeId, { preserveAtPage: false });
    if (scoped.trim()) styleParts.push(scoped);
  });

  if (styleParts.length > 0) {
    const styleNode = document.createElement('style');
    styleNode.textContent = styleParts.join('\n');
    container.appendChild(styleNode);
  }

  const bodyClone = document.createElement('div');
  bodyClone.innerHTML = parsed.body.innerHTML;
  container.appendChild(bodyClone);
  document.body.appendChild(container);

  return {
    container,
    cleanup: () => {
      if (container.parentNode) container.parentNode.removeChild(container);
    },
  };
}

async function renderContainerToPdfBlob(options: {
  rootEl: HTMLElement;
  targetDoc: Document;
  orientation: 'portrait' | 'landscape';
  pageSelector?: string;
  marginMm: number;
  contentWidthPx: number;
  pageWidthMm: number;
  pageHeightMm: number;
}): Promise<Blob> {
  const {
    rootEl,
    targetDoc,
    orientation,
    pageSelector,
    marginMm,
    contentWidthPx,
    pageWidthMm,
    pageHeightMm,
  } = options;

  await waitForFonts(targetDoc);
  await waitForImages(rootEl, 2500);
  await waitMs(80);

  const restoreImages = sanitizeImagesForCanvas(rootEl);

  try {
    const pdf = new jsPDF({
      orientation,
      unit: 'mm',
      format: 'a4',
      compress: true,
    });

    const explicitPages = pageSelector
      ? Array.from(rootEl.querySelectorAll<HTMLElement>(pageSelector))
      : [];

    if (explicitPages.length > 0) {
      for (let i = 0; i < explicitPages.length; i++) {
        const sheetEl = explicitPages[i];
        const w = Math.max(sheetEl.scrollWidth, sheetEl.offsetWidth, contentWidthPx);
        const h = Math.max(sheetEl.scrollHeight, sheetEl.offsetHeight, 1122);

        const canvas = await captureCanvasWithFallback(sheetEl, w, h, 4, {
          useCORS: true,
          allowTaint: false,
          backgroundColor: '#ffffff',
          logging: false,
          imageTimeout: 4000,
          windowWidth: w,
          windowHeight: h,
        });

        const imgData = canvas.toDataURL('image/png');
        if (i > 0) pdf.addPage('a4', orientation);

        const maxW = pageWidthMm - marginMm * 2;
        const maxH = pageHeightMm - marginMm * 2;
        const ratio = Math.min(maxW / canvas.width, maxH / canvas.height);
        const renderW = canvas.width * ratio;
        const renderH = canvas.height * ratio;
        pdf.addImage(imgData, 'PNG', marginMm, marginMm, renderW, renderH, undefined, 'FAST');
      }
    } else {
      const fullWidth = Math.max(rootEl.scrollWidth, rootEl.offsetWidth, contentWidthPx);
      const fullHeight = Math.max(rootEl.scrollHeight, rootEl.offsetHeight, 600);
      const preferredScale = fullHeight <= 1600 ? 4 : fullHeight <= 4500 ? 3.5 : 3;

      const canvas = await captureCanvasWithFallback(rootEl, fullWidth, fullHeight, preferredScale, {
        useCORS: true,
        allowTaint: false,
        backgroundColor: '#ffffff',
        logging: false,
        imageTimeout: 4000,
        width: fullWidth,
        height: fullHeight,
        windowWidth: fullWidth,
        windowHeight: fullHeight,
      });

      const printableW = pageWidthMm - marginMm * 2;
      const printableH = pageHeightMm - marginMm * 2;
      const pxPerMm = canvas.width / printableW;
      const sliceHeightPx = Math.max(1, Math.floor(printableH * pxPerMm));
      const totalPages = Math.max(1, Math.ceil(canvas.height / sliceHeightPx));

      for (let pageIndex = 0; pageIndex < totalPages; pageIndex++) {
        const sy = pageIndex * sliceHeightPx;
        const sh = Math.min(sliceHeightPx, canvas.height - sy);
        if (sh <= 0) continue;

        const pageCanvas = document.createElement('canvas');
        pageCanvas.width = canvas.width;
        pageCanvas.height = sh;
        const ctx = pageCanvas.getContext('2d');
        if (!ctx) throw new Error('تعذر معالجة صفحة ملف PDF.');

        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, pageCanvas.width, pageCanvas.height);
        ctx.imageSmoothingEnabled = false;
        ctx.drawImage(canvas, 0, sy, canvas.width, sh, 0, 0, canvas.width, sh);

        // Lossless PNG eliminates JPEG compression artifacts around crisp Arabic text, tables, QR, and barcodes
        const imgData = pageCanvas.toDataURL('image/png');
        const renderH = sh / pxPerMm;

        if (pageIndex > 0) pdf.addPage('a4', orientation);
        pdf.addImage(imgData, 'PNG', marginMm, marginMm, printableW, renderH, undefined, 'FAST');
      }
    }

    return pdf.output('blob');
  } finally {
    restoreImages.forEach((fn) => fn());
  }
}

/**
 * Generates and downloads a real, multi-page A4 PDF file from a standalone
 * RTL Arabic HTML document with automatic same-document fallback and Blob URL return.
 */
export async function downloadHtmlDocumentAsPdf(options: {
  html: string;
  filename: string;
  orientation?: 'portrait' | 'landscape';
  pageSelector?: string;
  marginMm?: number;
  /** Optional already-rendered preview iframe (faster, avoids duplicate loads). */
  sourceIframe?: HTMLIFrameElement | null;
}): Promise<PdfGenerationResult> {
  const orientation = options.orientation ?? 'landscape';
  const marginMm = options.marginMm ?? 12;
  const pageWidthMm = orientation === 'landscape' ? 297 : 210;
  const pageHeightMm = orientation === 'landscape' ? 210 : 297;
  const contentWidthMm = pageWidthMm - marginMm * 2;
  const contentWidthPx = Math.round((contentWidthMm / 25.4) * 96);
  const safeName = sanitizePdfFilename(options.filename);

  let blob: Blob | null = null;
  let lastError: unknown = null;

  // Primary strategy: same-document scoped container (most reliable in html2canvas-pro & sandboxed iframes)
  const scopeId = `turtle-pdf-root-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
  const fallback = createScopedFallbackContainer(options.html, contentWidthPx, scopeId, options.pageSelector);
  try {
    blob = await renderContainerToPdfBlob({
      rootEl: fallback.container,
      targetDoc: document,
      orientation,
      pageSelector: options.pageSelector,
      marginMm,
      contentWidthPx,
      pageWidthMm,
      pageHeightMm,
    });
  } catch (err) {
    lastError = err;
    console.warn('Primary PDF render failed, retrying via iframe:', err);
  } finally {
    fallback.cleanup();
  }

  // Secondary strategy: offscreen iframe document capture
  if (!blob) {
    const useProvidedIframe =
      options.sourceIframe?.contentDocument?.body &&
      options.sourceIframe.contentDocument.body.children.length > 0;
    const tempIframe = useProvidedIframe
      ? null
      : createSizedOffscreenIframe(contentWidthPx + 40, 1400);

    try {
      const targetIframe = options.sourceIframe && useProvidedIframe ? options.sourceIframe : tempIframe!;
      const targetDoc =
        useProvidedIframe && targetIframe.contentDocument
          ? targetIframe.contentDocument
          : await loadHtmlIntoIframe(targetIframe, options.html);

      if (tempIframe) {
        targetDoc.documentElement.style.background = '#ffffff';
        targetDoc.body.style.background = '#ffffff';
        targetDoc.body.style.margin = '0';
        targetDoc.body.style.setProperty('padding', options.pageSelector ? '0' : '4px', 'important');
        targetDoc.body.style.width = options.pageSelector ? 'auto' : `${contentWidthPx}px`;
        await waitMs(80);
        const fullH = Math.max(targetDoc.body.scrollHeight, targetDoc.documentElement.scrollHeight, 600);
        tempIframe.style.height = `${fullH + 40}px`;
      }

      blob = await renderContainerToPdfBlob({
        rootEl: targetDoc.body,
        targetDoc,
        orientation,
        pageSelector: options.pageSelector,
        marginMm,
        contentWidthPx,
        pageWidthMm,
        pageHeightMm,
      });
    } catch (err) {
      lastError = err;
    } finally {
      if (tempIframe?.parentNode) {
        tempIframe.parentNode.removeChild(tempIframe);
      }
    }
  }

  if (!blob || blob.size === 0) {
    const detail = lastError instanceof Error ? lastError.message : '';
    throw new Error(detail || 'تعذر إنشاء ملف PDF. يرجى المحاولة مرة أخرى.');
  }

  const blobUrl = triggerBlobDownload(blob, safeName);
  return {
    filename: safeName,
    blobUrl,
    blob,
    sizeBytes: blob.size,
  };
}

/**
 * Exports a live DOM element (such as a thermal tax receipt modal body) directly to a real PDF file
 * without clipping scrolled overflow content.
 */
export async function downloadElementAsPdf(options: {
  element: HTMLElement;
  filename: string;
  pageWidthMm?: number;
  marginMm?: number;
}): Promise<PdfGenerationResult> {
  const { element, filename } = options;
  const pageWidthMm = options.pageWidthMm ?? 80;
  const marginMm = options.marginMm ?? 3;
  const safeName = sanitizePdfFilename(filename);

  const prevMaxHeight = element.style.maxHeight;
  const prevOverflow = element.style.overflow;
  const prevBackground = element.style.backgroundColor;

  element.style.maxHeight = 'none';
  element.style.overflow = 'visible';
  element.style.backgroundColor = '#ffffff';

  await waitForImages(element, 2500);
  await waitMs(60);
  const restoreImages = sanitizeImagesForCanvas(element);

  try {
    const w = Math.max(element.scrollWidth, element.offsetWidth, 280);
    const h = Math.max(element.scrollHeight, element.offsetHeight, 300);

    const canvas = await captureCanvasWithFallback(element, w, h, 4, {
      useCORS: true,
      allowTaint: false,
      backgroundColor: '#ffffff',
      logging: false,
      imageTimeout: 4000,
    });

    const printableW = pageWidthMm - marginMm * 2;
    const renderH = (canvas.height * printableW) / canvas.width;
    const pageHeightMm = Math.max(120, renderH + marginMm * 2);

    const pdf = new jsPDF({
      orientation: 'portrait',
      unit: 'mm',
      format: [pageWidthMm, pageHeightMm],
      compress: true,
    });

    const imgData = canvas.toDataURL('image/png');
    pdf.addImage(imgData, 'PNG', marginMm, marginMm, printableW, renderH, undefined, 'FAST');

    const blob = pdf.output('blob');
    const blobUrl = triggerBlobDownload(blob, safeName);
    return {
      filename: safeName,
      blobUrl,
      blob,
      sizeBytes: blob.size,
    };
  } finally {
    restoreImages.forEach((fn) => fn());
    element.style.maxHeight = prevMaxHeight;
    element.style.overflow = prevOverflow;
    element.style.backgroundColor = prevBackground;
  }
}

/**
 * Synchronously triggers print on an already-rendered visible iframe so browsers
 * preserve the user-gesture token and do not silently block the print dialog.
 */
export function printIframeWindow(iframe: HTMLIFrameElement | null): boolean {
  const win = iframe?.contentWindow;
  if (!win) return false;
  try {
    const doc = win.document;
    if (!doc?.body || doc.body.children.length === 0) return false;
    win.focus();
    win.print();
    return true;
  } catch {
    return false;
  }
}

let activePrintIframe: HTMLIFrameElement | null = null;
let activePrintCleanupTimer: number | null = null;

function disposeActivePrintIframe() {
  if (activePrintCleanupTimer !== null) {
    window.clearTimeout(activePrintCleanupTimer);
    activePrintCleanupTimer = null;
  }
  if (activePrintIframe?.parentNode) {
    activePrintIframe.parentNode.removeChild(activePrintIframe);
  }
  activePrintIframe = null;
}

/**
 * Safely prints an HTML document inside a properly sized offscreen iframe
 * (never 0x0, never destroyed prematurely).
 */
export async function printHtmlViaIframe(
  html: string,
  orientation: 'portrait' | 'landscape' = 'landscape',
): Promise<boolean> {
  disposeActivePrintIframe();

  const widthPx = orientation === 'landscape' ? 1122 : 794;
  const iframe = createSizedOffscreenIframe(widthPx, 1200);
  activePrintIframe = iframe;

  const win = iframe.contentWindow;
  if (!win) {
    disposeActivePrintIframe();
    return false;
  }

  try {
    const doc = await loadHtmlIntoIframe(iframe, html);
    await waitForFonts(doc);
    await waitForImages(doc, 2500);

    win.addEventListener(
      'afterprint',
      () => {
        window.setTimeout(() => {
          if (activePrintIframe === iframe) disposeActivePrintIframe();
        }, 500);
      },
      { once: true },
    );

    activePrintCleanupTimer = window.setTimeout(() => {
      if (activePrintIframe === iframe) disposeActivePrintIframe();
    }, 60000);

    win.focus();
    win.print();
    return true;
  } catch {
    disposeActivePrintIframe();
    return false;
  }
}

const PRINT_PORTAL_ID = 'turtle-print-portal';
const PRINT_PORTAL_STYLE_ID = 'turtle-print-portal-style';

let activePortalCleanupTimer: number | null = null;
let activeBeforePrintTimer: number | null = null;
let activeSavedTitle: string | null = null;
let activeBeforePrintHandler: (() => void) | null = null;
let activeAfterPrintHandler: (() => void) | null = null;

export function cleanupPrintPortal(): void {
  if (activePortalCleanupTimer !== null) {
    window.clearTimeout(activePortalCleanupTimer);
    activePortalCleanupTimer = null;
  }
  if (activeBeforePrintTimer !== null) {
    window.clearTimeout(activeBeforePrintTimer);
    activeBeforePrintTimer = null;
  }
  if (activeBeforePrintHandler) {
    window.removeEventListener('beforeprint', activeBeforePrintHandler);
    activeBeforePrintHandler = null;
  }
  if (activeAfterPrintHandler) {
    window.removeEventListener('afterprint', activeAfterPrintHandler);
    activeAfterPrintHandler = null;
  }

  document.body.classList.remove('printing-portal', 'printing-receipt-mode', 'printing-receipt');

  const existingPortal = document.getElementById(PRINT_PORTAL_ID);
  if (existingPortal?.parentNode) existingPortal.parentNode.removeChild(existingPortal);

  const existingStyle = document.getElementById(PRINT_PORTAL_STYLE_ID);
  if (existingStyle?.parentNode) existingStyle.parentNode.removeChild(existingStyle);

  if (activeSavedTitle !== null) {
    document.title = activeSavedTitle;
    activeSavedTitle = null;
  }
}

function invokeMainWindowPrintWithDetection(options: {
  title?: string;
  onBeforePrint?: () => void;
  onBlocked?: () => void;
}): boolean {
  if (typeof window === 'undefined' || typeof window.print !== 'function') {
    options.onBlocked?.();
    return false;
  }

  if (options.title) {
    activeSavedTitle = document.title;
    document.title = options.title;
  }

  let beforePrintFired = false;

  const onBefore = () => {
    beforePrintFired = true;
    if (activeBeforePrintTimer !== null) {
      window.clearTimeout(activeBeforePrintTimer);
      activeBeforePrintTimer = null;
    }
    options.onBeforePrint?.();
  };

  const onAfter = () => {
    window.setTimeout(() => {
      cleanupPrintPortal();
    }, 250);
  };

  activeBeforePrintHandler = onBefore;
  activeAfterPrintHandler = onAfter;
  window.addEventListener('beforeprint', onBefore, { once: true });
  window.addEventListener('afterprint', onAfter, { once: true });

  // If the browser blocks or ignores window.print() (e.g., sandboxed iframe without allow-modals),
  // beforeprint never fires. Trigger fallback shortly afterward.
  activeBeforePrintTimer = window.setTimeout(() => {
    activeBeforePrintTimer = null;
    if (!beforePrintFired) {
      cleanupPrintPortal();
      options.onBlocked?.();
    }
  }, 650);

  // Safety cleanup in case afterprint does not fire on older browsers.
  activePortalCleanupTimer = window.setTimeout(() => {
    cleanupPrintPortal();
  }, 60_000);

  try {
    window.focus();
    window.print();
    return true;
  } catch {
    cleanupPrintPortal();
    options.onBlocked?.();
    return false;
  }
}

/**
 * Mounts a standalone HTML report or barcode sheet directly under document.body
 * inside #turtle-print-portal and synchronously invokes window.print() on the main window.
 * This fixes blank pages, clipped overflow, and silent nested-iframe print blocks.
 */
export function printHtmlViaMainWindow(
  html: string,
  options: {
    orientation?: 'portrait' | 'landscape';
    marginMm?: number;
    title?: string;
    onBeforePrint?: () => void;
    onBlocked?: () => void;
  } = {},
): boolean {
  cleanupPrintPortal();

  const parser = new DOMParser();
  const parsed = parser.parseFromString(html, 'text/html');
  sanitizeParsedBodyForPrint(parsed.body);
  const orientation = options.orientation ?? 'landscape';
  const marginMm = options.marginMm ?? 12;
  const docTitle = options.title || parsed.title || undefined;

  const portal = document.createElement('div');
  portal.id = PRINT_PORTAL_ID;
  portal.setAttribute('dir', parsed.documentElement.getAttribute('dir') || 'rtl');
  portal.innerHTML = parsed.body.innerHTML;

  const scopedStyles: string[] = [];
  let hasAtPage = false;
  parsed.querySelectorAll('style').forEach((styleEl) => {
    const raw = styleEl.textContent ?? '';
    if (/@page\b/.test(raw)) hasAtPage = true;
    const scoped = scopeCssForPrint(raw, PRINT_PORTAL_ID, { preserveAtPage: true });
    if (scoped.trim()) scopedStyles.push(scoped);
  });

  if (!hasAtPage) {
    scopedStyles.unshift(`@page { size: A4 ${orientation}; margin: ${marginMm}mm; }`);
  }

  const styleNode = document.createElement('style');
  styleNode.id = PRINT_PORTAL_STYLE_ID;
  styleNode.textContent = scopedStyles.join('\n');

  document.head.appendChild(styleNode);
  document.body.appendChild(portal);
  document.body.classList.add('printing-portal');

  return invokeMainWindowPrintWithDetection({
    title: docTitle,
    onBeforePrint: options.onBeforePrint,
    onBlocked: options.onBlocked,
  });
}

/**
 * Clones a live thermal receipt DOM element into #turtle-print-portal directly under
 * document.body and synchronously calls window.print() so receipts never get clipped
 * by modal scroll containers or produce blank pages.
 */
export function printElementViaMainWindow(
  element: HTMLElement,
  options: {
    title?: string;
    isReceipt?: boolean;
    onBeforePrint?: () => void;
    onBlocked?: () => void;
  } = {},
): boolean {
  cleanupPrintPortal();

  const portal = document.createElement('div');
  portal.id = PRINT_PORTAL_ID;
  portal.setAttribute('dir', element.closest('[dir]')?.getAttribute('dir') || 'rtl');

  const clone = element.cloneNode(true) as HTMLElement;
  clone.style.maxHeight = 'none';
  clone.style.height = 'auto';
  clone.style.overflow = 'visible';
  clone.style.border = 'none';
  clone.style.boxShadow = 'none';
  clone.style.background = '#ffffff';
  clone.style.width = '100%';
  clone.style.margin = '0 auto';
  portal.appendChild(clone);

  const styleNode = document.createElement('style');
  styleNode.id = PRINT_PORTAL_STYLE_ID;
  styleNode.textContent = options.isReceipt
    ? `@page { margin: 3mm; }`
    : `@page { size: A4 portrait; margin: 12mm; }`;

  document.head.appendChild(styleNode);
  document.body.appendChild(portal);
  document.body.classList.add('printing-portal');
  if (options.isReceipt) {
    document.body.classList.add('printing-receipt-mode');
  }

  return invokeMainWindowPrintWithDetection({
    title: options.title,
    onBeforePrint: options.onBeforePrint,
    onBlocked: options.onBlocked,
  });
}

