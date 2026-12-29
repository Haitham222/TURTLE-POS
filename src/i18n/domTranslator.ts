import { AR_TO_EN_EXACT, AR_TO_EN_PHRASES, normalizeLookupKey } from './arEnDictionary.ts';

const ARABIC_CHAR_RX = /[\u0600-\u06FF]/;
const TRANSLATABLE_ATTRS = ['placeholder', 'title', 'aria-label', 'label'] as const;
const SKIP_TAGS = new Set(['SCRIPT', 'STYLE', 'SVG', 'PATH', 'RECT', 'CIRCLE', 'LINE', 'POLYGON', 'TEXTAREA', 'CODE', 'PRE']);

const ARABIC_LETTER_RX = /[\u0621-\u064A\u0671-\u06D3]/;

// Deduplicate while preserving first entry, then sort longest-first
const DEDUPED_PHRASES: [string, string][] = (() => {
  const seen = new Set<string>();
  const out: [string, string][] = [];
  for (const [ar, en] of AR_TO_EN_PHRASES) {
    if (!seen.has(ar)) {
      seen.add(ar);
      out.push([ar, en]);
    }
  }
  return out.sort((a, b) => b[0].length - a[0].length);
})();

const COMPILED_PHRASES: { ar: string; en: string; rx: RegExp | null }[] = DEDUPED_PHRASES.map(([ar, en]) => {
  const startsAr = ARABIC_LETTER_RX.test(ar[0] ?? '');
  const endsAr = ARABIC_LETTER_RX.test(ar[ar.length - 1] ?? '');
  const isSingleBareWord = startsAr && endsAr && !/[\s()—·:.,،"«»/-]/.test(ar);
  if (!startsAr && !isSingleBareWord) {
    return { ar, en, rx: null };
  }
  const pre = startsAr ? '(^|[^\\u0621-\\u064A\\u0671-\\u06D3])' : '()';
  const post = isSingleBareWord ? '(?=$|[^\\u0621-\\u064A\\u0671-\\u06D3])' : '';
  return {
    ar,
    en,
    rx: new RegExp(`${pre}${escapeRx(ar)}${post}`, 'g'),
  };
});

// Exact standalone word fallbacks applied only on full word boundaries (never inside words!)
const SAFE_BOUNDARY_WORDS: [string, string][] = [
  ['صنف/مقاس', 'item/size'],
  ['ملصق', 'label'],
  ['ملصقات', 'labels'],
  ['أصناف', 'items'],
  ['صنف', 'item'],
  ['فروع', 'branches'],
  ['فرع', 'branch'],
  ['الفرع', 'the branch'],
  ['الفروع', 'the branches'],
  ['أزواج', 'pairs'],
  ['زوج', 'pair'],
  ['قطعة', 'pcs'],
  ['صورة', 'image'],
  ['صور', 'images'],
  ['مؤكدة', 'confirmed'],
  ['مسلّم', 'delivered'],
  ['مسودة', 'draft'],
  ['مسودات', 'drafts'],
  ['حركة', 'txn'],
  ['مصروف', 'expense'],
  ['تعارض', 'conflict'],
  ['تعارضات', 'conflicts'],
  ['مكرر', 'duplicate'],
  ['سجل', 'records'],
  ['بند', 'item'],
  ['بنود', 'items'],
  ['باركود', 'barcode'],
  ['الباركود', 'barcode'],
  ['الباركودات', 'barcodes'],
  ['فواتير', 'invoices'],
  ['الفواتير', 'invoices'],
  ['قيد', 'entry'],
  ['سطر', 'row'],
  ['عميل', 'customer'],
  ['مورد', 'supplier'],
  ['حساب', 'account'],
  ['بيع', 'sale'],
  ['مرتجع', 'return'],
  ['أصل', 'asset'],
  ['إجمالي', 'total'],
  ['جرد', 'stocktake'],
  ['تحويل', 'transfer'],
  ['كمية', 'qty'],
  ['الكمية', 'qty'],
  ['العجز', 'shortage'],
  ['المتاح', 'available'],
  ['السند', 'voucher'],
  ['المبيعات', 'sales'],
  ['المرتجعات', 'returns'],
  ['المصروفات', 'expenses'],
  ['الضريبة', 'VAT'],
  ['التفاصيل', 'details'],
  ['تفاصيل', 'details'],
  ['العنوان', 'address'],
  ['هاتف', 'phone'],
  ['إلى', 'to'],
  ['من', 'from'],
  ['حتى', 'until'],
  ['في', 'in'],
  ['مع', 'with'],
  ['أو', 'or'],
  ['مقاس', 'Size'],
  ['اللون', 'Color'],
  ['المقاس', 'Size'],
  ['الكل', 'All'],
  ['متصل', 'Online'],
  ['العميل', 'customer'],
  ['المورد', 'supplier'],
  ['الفاتورة', 'invoice'],
  ['فاتورة', 'invoice'],
  ['المخزون', 'stock'],
  ['القيد', 'entry'],
  ['القيود', 'entries'],
  ['الحساب', 'account'],
  ['اليوم', 'today'],
  ['يوم', 'day'],
  ['أيام', 'days'],
  ['شهري', 'monthly'],
  ['سنوي', 'yearly'],
  ['يومي', 'daily'],
  ['اختياري', 'optional'],
  ['نشط', 'active'],
  ['متاحة', 'available'],
  ['مغلقة', 'closed'],
  ['مفتوحة', 'open'],
  ['محاولات', 'attempts'],
  ['بنجاح', 'successfully'],
  ['فقط', 'only'],
];

const SAFE_TAIL_PATTERNS: [RegExp, (...args: string[]) => string][] = [
  [/^اليوم\s*\(([^)]+)\)$/, (_, d) => `Today (${d})`],
  [/^هذا الأسبوع\s*\((.+?)\s+(?:إلى|to)\s+(.+?)\)$/, (_, a, b) => `This Week (${a} to ${b})`],
  [/^هذا الشهر\s*\((.+?)\s+(?:إلى|to)\s+(.+?)\)$/, (_, a, b) => `This Month (${a} to ${b})`],
  [/^من\s+(\d{4}-\d{2}-\d{2})\s+إلى\s+(\d{4}-\d{2}-\d{2})$/, (_, a, b) => `${a} to ${b}`],
  [/^من\s+(\d{4}-\d{2}-\d{2})\s+حتى\s+اليوم$/, (_, a) => `From ${a} to today`],
  [/^حتى\s+تاريخ\s+(.+)$/, (_, a) => `Up to ${a}`],
  [/^حتى\s+(\d{4}-\d{2}-\d{2})$/, (_, a) => `Until ${a}`],
  [/^من\s+(\d{4}-\d{2}-\d{2})$/, (_, a) => `From ${a}`],
  [/^عام\s+(.+)$/, (_, y) => `Year ${y}`],
  [/^فاتورة-(.+)$/, (_, n) => `invoice-${n}`],
  [/^سند\s+([A-Z0-9-]+)$/, (_, n) => `Voucher ${n}`],
  [/^تحويل\s+([A-Z0-9-]+)$/, (_, n) => `Transfer ${n}`],
  [/^تعديل\s+([A-Z0-9-]+)$/, (_, n) => `Edit ${n}`],
  [/^حذف\s+(.+)$/, (_, n) => `Delete ${ARABIC_CHAR_RX.test(n) ? translateArToEn(n) : n}`],
  [/^مقاس:?\s*([0-9A-Za-z.+-]+)$/, (_, s) => `Size ${s}`],
  [/^موظف\s*\(([^)]+)\)$/, (_, id) => `Employee (${id})`],
  [/^هاتف:\s*(.+)$/, (_, p) => `Phone: ${p}`],
  [/^·\s*هاتف العميل:\s*(.+)$/, (_, p) => `· Customer Phone: ${p}`],
  [/^\(افتراضي:\s*(.+)\)$/, (_, d) => `(Default: ${d})`],
  [/^(\d+)\s+فروع$/, (_, n) => `${n} branches`],
  [/^(\d+)\s+أصناف$/, (_, n) => `${n} items`],
  [/^(\d+)\s+سجل$/, (_, n) => `${n} records`],
  [/^(\d+)\s+حركة$/, (_, n) => `${n} txns`],
  [/^(\d+)\s+حركة\s+جرد$/, (_, n) => `${n} stocktake txns`],
  [/^(\d+)\s+حركة\s+تحويل$/, (_, n) => `${n} transfer txns`],
  [/^(\d+)\s+مصروف$/, (_, n) => `${n} expenses`],
  [/^(\d+)\s+ملصق$/, (_, n) => `${n} labels`],
  [/^(\d+)\s+صفحة\s*A4$/, (_, n) => `${n} A4 pages`],
  [/^(\d+)\s+مسودة$/, (_, n) => `${n} drafts`],
  [/^(\d+)\s+تعارض$/, (_, n) => `${n} conflict(s)`],
  [/^(\d+)\s+قيد$/, (_, n) => `${n} entries`],
  [/^(\d+)\s+سطر$/, (_, n) => `${n} rows`],
  [/^(\d+)\s+حساب$/, (_, n) => `${n} accounts`],
  [/^(\d+)\s+أصل\s*\((\d+)\s+نشط\)$/, (_, t, a) => `${t} assets (${a} active)`],
  [/^(\d+)\s+مسلّم\s*\/\s*(\d+)\s+مسودة$/, (_, d, dr) => `${d} delivered / ${dr} draft`],
  [/^(\d+)\s+بيع\s*([·/])\s*(\d+)\s+مرتجع$/, (_, s, sep, r) => `${s} sales ${sep} ${r} returns`],
  [/^(\d+)\s+عميل\s*([·/])\s*(\d+)\s+مورد$/, (_, c, sep, s) => `${c} customers ${sep} ${s} suppliers`],
];

const AR_BOUNDARY_PRE = '(^|[\\s()\\[\\]{}"«»·—:,/\\\\])';
const AR_BOUNDARY_POST = '(?=$|[\\s()\\[\\]{}"«»·—:,/.\\\\])';

function escapeRx(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const COMPILED_BOUNDARY_WORDS: [RegExp, string][] = [...SAFE_BOUNDARY_WORDS]
  .sort((a, b) => b[0].length - a[0].length)
  .map(([ar, en]) => [new RegExp(`${AR_BOUNDARY_PRE}${escapeRx(ar)}${AR_BOUNDARY_POST}`, 'g'), `$1${en}`]);

/** Pure function translating an Arabic UI string to English when possible. */
export function translateArToEn(raw: string): string {
  if (!raw || !ARABIC_CHAR_RX.test(raw)) return raw;

  const leadingWs = raw.match(/^\s*/)?.[0] ?? '';
  const trailingWs = raw.match(/\s*$/)?.[0] ?? '';
  const core = normalizeLookupKey(raw);
  if (!core) return raw;

  // 1. Direct exact lookup
  const exact = AR_TO_EN_EXACT[core];
  if (exact) {
    return `${leadingWs}${exact}${trailingWs}`;
  }

  // 2. Try stripping trailing colon / asterisk / question mark / period / comma / closing paren
  const punctMatch = core.match(/^(.+?)(\s*[:：*؟.,،)]+)$/);
  if (punctMatch) {
    const innerExact = AR_TO_EN_EXACT[punctMatch[1].trim()];
    if (innerExact) {
      const tail = punctMatch[2].replace('：', ':').replace('؟', '?').replace('،', ',');
      return `${leadingWs}${innerExact}${tail}${trailingWs}`;
    }
  }

  // 3. Common date/count/code patterns
  for (const [rx, repl] of SAFE_TAIL_PATTERNS) {
    if (rx.test(core)) {
      return `${leadingWs}${core.replace(rx, repl)}${trailingWs}`;
    }
  }

  // 4. Exact-head match with trailing parenthetical e.g. "تعديل (3)" or "المبلغ (SAR)"
  //    (Do NOT recurse on unknown heads before running COMPILED_PHRASES!)
  const parenCount = core.match(/^(.+?)\s*\(([^()]+)\)$/);
  if (parenCount) {
    const headRaw = parenCount[1].trim();
    const headExact = AR_TO_EN_EXACT[headRaw];
    if (headExact) {
      const inside = parenCount[2].trim();
      const translatedInside = ARABIC_CHAR_RX.test(inside) ? translateArToEn(inside) : inside;
      return `${leadingWs}${headExact} (${translatedInside})${trailingWs}`;
    }
  }

  // 5. Boundary-safe longest-first phrase substitution for dynamic/composite text
  let out = core;
  for (const p of COMPILED_PHRASES) {
    if (!out.includes(p.ar)) continue;
    if (p.rx) {
      p.rx.lastIndex = 0;
      out = out.replace(p.rx, `$1${p.en}`);
    } else {
      out = out.split(p.ar).join(p.en);
    }
  }

  // 6. If Arabic still remains, split composite labels joined with " · " or " — "
  if (ARABIC_CHAR_RX.test(out)) {
    if (out.includes(' · ')) {
      out = out.split(' · ').map((p) => (ARABIC_CHAR_RX.test(p) ? translateArToEn(p) : p)).join(' · ');
    } else if (out.includes(' — ')) {
      out = out.split(' — ').map((p) => (ARABIC_CHAR_RX.test(p) ? translateArToEn(p) : p)).join(' — ');
    }
  }

  // 7. Boundary-safe standalone word fallback (never mutates inside longer Arabic words)
  if (ARABIC_CHAR_RX.test(out)) {
    for (const [rx, repl] of COMPILED_BOUNDARY_WORDS) {
      if (rx.test(out)) {
        rx.lastIndex = 0;
        out = out.replace(rx, repl);
      }
    }
  }

  // Normalize Arabic punctuation left over in translated sentences
  if (!ARABIC_LETTER_RX.test(out)) {
    out = out.replace(/،/g, ',').replace(/؛/g, ';').replace(/؟/g, '?').replace(/«/g, '"').replace(/»/g, '"');
  }
  return `${leadingWs}${out}${trailingWs}`;
}

/**
 * Localizes standalone printable/PDF HTML strings when English mode is active
 * (sets lang="en" dir="ltr" and translates Arabic text nodes outside style/script/svg tags).
 */
export function localizeHtmlForActiveLang(html: string, forceLang?: 'ar' | 'en'): string {
  const lang: 'ar' | 'en' =
    forceLang ??
    (typeof window !== 'undefined' && window.localStorage?.getItem('turtle_erp_lang') === 'en'
      ? 'en'
      : 'ar');
  if (lang !== 'en') return html;

  let out = html
    .replace(/<html\s+lang="ar"\s+dir="rtl">/i, '<html lang="en" dir="ltr">')
    .replace(/<html\s+dir="rtl"\s+lang="ar">/i, '<html lang="en" dir="ltr">');

  // Protect <style>, <script>, and <svg> blocks from text replacement
  const protectedBlocks: string[] = [];
  out = out.replace(/<(style|script|svg)\b[\s\S]*?<\/\1>/gi, (m) => {
    const idx = protectedBlocks.length;
    protectedBlocks.push(m);
    return `__I18N_BLOCK_${idx}__`;
  });

  // Translate visible text nodes between tags
  out = out.replace(/>([^<>]+)</g, (match, txt: string) => {
    if (!ARABIC_CHAR_RX.test(txt)) return match;
    return `>${translateArToEn(txt)}<`;
  });

  // Restore protected blocks
  out = out.replace(/__I18N_BLOCK_(\d+)__/g, (_, idxStr: string) => protectedBlocks[Number(idxStr)] ?? '');
  return out;
}

export interface DomTranslatorController {
  setLanguage(lang: 'ar' | 'en'): void;
  dispose(): void;
}

function shouldSkipElement(el: Element | null): boolean {
  if (!el) return true;
  let cur: Element | null = el;
  while (cur) {
    if (SKIP_TAGS.has(cur.tagName)) return true;
    if (cur.hasAttribute('data-no-i18n')) return true;
    cur = cur.parentElement;
  }
  return false;
}

/**
 * Installs a reversible MutationObserver-backed DOM translator on `root`.
 * - In English mode: translates Arabic UI text nodes and placeholder/title/aria-label attributes
 *   while preserving every original Arabic value in WeakMaps.
 * - In Arabic mode: restores original Arabic values verbatim with zero data loss.
 */
export function createDomTranslator(root: HTMLElement): DomTranslatorController {
  let activeLang: 'ar' | 'en' = 'ar';
  let observer: MutationObserver | null = null;
  let applying = false;

  const originalTextNodes = new WeakMap<Text, string>();
  const lastAppliedText = new WeakMap<Text, string>();
  const originalAttrs = new WeakMap<Element, Map<string, string>>();
  const lastAppliedAttrs = new WeakMap<Element, Map<string, string>>();

  const trackedTextNodes = new Set<Text>();
  const trackedElements = new Set<Element>();

  function processTextNode(node: Text): void {
    const parent = node.parentElement;
    if (!parent || shouldSkipElement(parent)) return;

    const current = node.nodeValue ?? '';
    if (!current.trim()) return;

    if (activeLang === 'en') {
      const prevApplied = lastAppliedText.get(node);
      if (prevApplied === current) return; // Already translated by us

      if (ARABIC_CHAR_RX.test(current)) {
        originalTextNodes.set(node, current);
        const translated = translateArToEn(current);
        if (translated !== current) {
          lastAppliedText.set(node, translated);
          node.nodeValue = translated;
          trackedTextNodes.add(node);
        }
      }
    } else {
      const orig = originalTextNodes.get(node);
      if (orig !== undefined && node.nodeValue === lastAppliedText.get(node)) {
        node.nodeValue = orig;
      }
      lastAppliedText.delete(node);
      originalTextNodes.delete(node);
    }
  }

  function processElementAttrs(el: Element): void {
    if (SKIP_TAGS.has(el.tagName) || el.hasAttribute('data-no-i18n')) return;

    for (const attr of TRANSLATABLE_ATTRS) {
      if (!el.hasAttribute(attr)) continue;
      const val = el.getAttribute(attr) ?? '';
      if (!val) continue;

      if (activeLang === 'en') {
        const appliedMap = lastAppliedAttrs.get(el);
        if (appliedMap?.get(attr) === val) continue;

        if (ARABIC_CHAR_RX.test(val)) {
          let origMap = originalAttrs.get(el);
          if (!origMap) {
            origMap = new Map();
            originalAttrs.set(el, origMap);
          }
          origMap.set(attr, val);

          const translated = translateArToEn(val);
          if (translated !== val) {
            let nextApplied = lastAppliedAttrs.get(el);
            if (!nextApplied) {
              nextApplied = new Map();
              lastAppliedAttrs.set(el, nextApplied);
            }
            nextApplied.set(attr, translated);
            el.setAttribute(attr, translated);
            trackedElements.add(el);
          }
        }
      } else {
        const origMap = originalAttrs.get(el);
        const appliedMap = lastAppliedAttrs.get(el);
        const orig = origMap?.get(attr);
        if (orig !== undefined && el.getAttribute(attr) === appliedMap?.get(attr)) {
          el.setAttribute(attr, orig);
        }
        origMap?.delete(attr);
        appliedMap?.delete(attr);
      }
    }
  }

  function walkSubtree(node: Node): void {
    if (node.nodeType === Node.TEXT_NODE) {
      processTextNode(node as Text);
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return;
    const el = node as Element;
    if (shouldSkipElement(el)) return;

    processElementAttrs(el);
    const children = el.childNodes;
    for (let i = 0; i < children.length; i++) {
      walkSubtree(children[i]);
    }
  }

  function restoreAll(): void {
    for (const node of trackedTextNodes) {
      const orig = originalTextNodes.get(node);
      if (orig !== undefined && node.nodeValue === lastAppliedText.get(node)) {
        node.nodeValue = orig;
      }
      lastAppliedText.delete(node);
      originalTextNodes.delete(node);
    }
    trackedTextNodes.clear();

    for (const el of trackedElements) {
      const origMap = originalAttrs.get(el);
      const appliedMap = lastAppliedAttrs.get(el);
      if (origMap) {
        for (const [attr, orig] of origMap.entries()) {
          if (el.getAttribute(attr) === appliedMap?.get(attr)) {
            el.setAttribute(attr, orig);
          }
        }
        origMap.clear();
      }
      appliedMap?.clear();
    }
    trackedElements.clear();
  }

  function runSafely(fn: () => void): void {
    if (applying) return;
    applying = true;
    try {
      fn();
    } finally {
      applying = false;
    }
  }

  function setLanguage(lang: 'ar' | 'en'): void {
    activeLang = lang;
    runSafely(() => {
      if (lang === 'ar') {
        observer?.disconnect();
        observer = null;
        restoreAll();
      } else {
        walkSubtree(root);
        if (!observer) {
          observer = new MutationObserver((mutations) => {
            if (activeLang !== 'en' || applying) return;
            runSafely(() => {
              for (const m of mutations) {
                if (m.type === 'characterData' && m.target.nodeType === Node.TEXT_NODE) {
                  processTextNode(m.target as Text);
                } else if (m.type === 'attributes' && m.target.nodeType === Node.ELEMENT_NODE) {
                  processElementAttrs(m.target as Element);
                } else if (m.type === 'childList') {
                  m.addedNodes.forEach((added) => walkSubtree(added));
                }
              }
            });
          });
          observer.observe(root, {
            childList: true,
            subtree: true,
            characterData: true,
            attributes: true,
            attributeFilter: [...TRANSLATABLE_ATTRS],
          });
        }
      }
    });
  }

  function dispose(): void {
    observer?.disconnect();
    observer = null;
    if (activeLang === 'en') {
      runSafely(() => restoreAll());
    }
  }

  return { setLanguage, dispose };
}
