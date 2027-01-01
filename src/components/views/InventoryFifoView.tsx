import React, { useEffect, useMemo, useState } from 'react';
import { OmrSymbol } from '../OmrSymbol.tsx';
import {
  ArrowUpDown,
  Barcode,
  ChevronLeft,
  ChevronRight,
  Download,
  Edit3,
  Image as ImageIcon,
  Layers,
  PackagePlus,
  Plus,
  RefreshCw,
  Search,
  ShieldAlert,
  Star,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { d, mulOMR, toOMR, toQty } from '../../core/decimal.ts';
import { getBranchProductStock, getProductStockMatrix } from '../../core/fifoEngine.ts';
import { calculateLineVAT } from '../../core/vatEngine.ts';
import {
  buildPaginationRange,
  DEFAULT_PRODUCTS_PAGE_SIZE,
  paginateItems,
  PRODUCTS_PAGE_SIZE_OPTIONS,
  sortByCreatedAt,
  type SortOrder,
} from '../../core/listPagination.ts';
import {
  collectOccupiedBarcodes,
  generateNextProductSku,
  generateUniqueBarcode,
  syncVariantBarcodes,
} from '../../core/productCodes.ts';
import { compressProductImageFileToDataUrl, isSafeImageSrc } from '../../lib/imageUtils.ts';
import type { Product, StockReceiptVoucher, VariantBarcodeEntry } from '../../core/types.ts';
import type { ERPStateSnapshot } from '../../offline/indexedDbStore.ts';
import type { SaleOrPurchaseInput, StockReceiptInput, StocktakeInput, TransferInput } from '../../offline/syncEngine.ts';
import { PurchaseInvoicesPanel } from './PurchaseInvoicesPanel.tsx';
import { StockReceiptPanel } from './StockReceiptPanel.tsx';
import { BranchTransferBarcodePanel, StocktakeBarcodePanel } from './StockOperationsBarcodePanels.tsx';
import { ProductBarcodePrintModal } from './ProductBarcodePrintModal.tsx';

interface InventoryFifoViewProps {
  snapshot: ERPStateSnapshot;
  activeBranchId: string;
  userId: string;
  currentEmployeeName?: string;
  isOnline: boolean;
  isCentralAdmin: boolean;
  onTransfer: (payload: TransferInput) => Promise<void>;
  onTransferBatch?: (payloads: TransferInput[]) => Promise<void>;
  onUpdateQuota: (branchId: string, productId: string, allocatedQty: string) => Promise<void>;
  onAddProduct: (product: Product) => Promise<void>;
  onUpdateProduct: (product: Product) => Promise<void>;
  onDeleteProduct: (productId: string) => Promise<void>;
  onStocktake: (payload: StocktakeInput) => Promise<void>;
  onStocktakeBatch?: (payloads: StocktakeInput[]) => Promise<void>;
  onSaveStockReceiptDraft: (voucher: StockReceiptVoucher) => Promise<void>;
  onDeleteStockReceiptDraft: (voucherId: string) => Promise<void>;
  onDeliverStockReceipt: (payload: StockReceiptInput) => Promise<void>;
  onSubmitPurchaseInvoice?: (payload: SaleOrPurchaseInput) => Promise<void>;
}

const PRESET_COLORS = ['أسود', 'بني', 'بني داكن', 'أبيض', 'كحلي', 'رمادي', 'بيج', 'عنابي', 'عسلي', 'زيتوني'];
const PRESET_SIZES = ['36', '37', '38', '39', '40', '41', '42', '43', '44', '45', '46'];
const SHOE_CATEGORIES = ['أحذية رسمية', 'أحذية رياضية', 'صنادل ونعال', 'أحذية نسائية', 'أحذية أطفال', 'أحذية طبية'];

export const InventoryFifoView: React.FC<InventoryFifoViewProps> = ({
  snapshot,
  activeBranchId,
  userId,
  currentEmployeeName,
  isOnline,
  isCentralAdmin,
  onTransfer,
  onTransferBatch,
  onUpdateQuota,
  onAddProduct,
  onUpdateProduct,
  onDeleteProduct,
  onStocktake,
  onStocktakeBatch,
  onSaveStockReceiptDraft,
  onDeleteStockReceiptDraft,
  onDeliverStockReceipt,
  onSubmitPurchaseInvoice,
}) => {
  const [subTab, setSubTab] = useState<'catalog' | 'purchases' | 'stock_in' | 'add' | 'operations' | 'layers'>('catalog');
  const [catalogQuery, setCatalogQuery] = useState<string>('');
  const [catalogSortOrder, setCatalogSortOrder] = useState<SortOrder>('newest');
  const [catalogPageSize, setCatalogPageSize] = useState<number>(DEFAULT_PRODUCTS_PAGE_SIZE);
  const [catalogPage, setCatalogPage] = useState<number>(1);
  const [confirmDeleteProdId, setConfirmDeleteProdId] = useState<string | null>(null);
  const [deletingProdId, setDeletingProdId] = useState<string | null>(null);
  const [catalogNotice, setCatalogNotice] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [quotaProductId, setQuotaProductId] = useState<string>(snapshot.products[0]?.id ?? '');
  const [quotaQty, setQuotaQty] = useState<string>('15.000');

  // Add Shoe Product state with auto-generated SKU, model barcode, and per-(color, size) barcodes
  const [newCategory, setNewCategory] = useState<string>('أحذية رسمية');
  const [newSku, setNewSku] = useState<string>(() => generateNextProductSku('أحذية رسمية', snapshot.products));
  const [skuManual, setSkuManual] = useState<boolean>(false);
  const [newBarcode, setNewBarcode] = useState<string>(() =>
    generateUniqueBarcode(collectOccupiedBarcodes(snapshot.products), 540000),
  );
  const [newName, setNewName] = useState<string>('');
  const [newBrand, setNewBrand] = useState<string>('TURTLE');
  const [newUnit, setNewUnit] = useState<string>('زوج');
  const [newPurchasePrice, setNewPurchasePrice] = useState<string>('');
  const [newPrice, setNewPrice] = useState<string>('18.000');
  const [newPriceIncludesTax, setNewPriceIncludesTax] = useState<boolean>(false);
  const [newMinStock, setNewMinStock] = useState<string>('8.000');
  const [newTaxRuleId, setNewTaxRuleId] = useState<string>(snapshot.taxRules[0]?.id ?? 'tax-std-5');
  const [newColors, setNewColors] = useState<string[]>(['أسود', 'بني']);
  const [customColorInput, setCustomColorInput] = useState<string>('');
  const [newSizes, setNewSizes] = useState<string[]>(['40', '41', '42', '43', '44']);
  const [customSizeInput, setCustomSizeInput] = useState<string>('');
  const [customVariantBarcodes, setCustomVariantBarcodes] = useState<Record<string, string>>({});
  const [showNewVariantBarcodes, setShowNewVariantBarcodes] = useState<boolean>(false);
  const [newImages, setNewImages] = useState<string[]>([]);
  const [newImageUrlInput, setNewImageUrlInput] = useState<string>('');
  const [prodMsg, setProdMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Inline editor for existing product images, colors, sizes & variant barcodes
  const [editingProdId, setEditingProdId] = useState<string | null>(null);
  const [editPurchasePrice, setEditPurchasePrice] = useState<string>('');
  const [editPrice, setEditPrice] = useState<string>('0.000');
  const [editTaxRuleId, setEditTaxRuleId] = useState<string>(snapshot.taxRules[0]?.id ?? 'tax-std-5');
  const [editPriceIncludesTax, setEditPriceIncludesTax] = useState<boolean>(false);
  const [editColors, setEditColors] = useState<string[]>([]);
  const [editSizes, setEditSizes] = useState<string[]>([]);
  const [editVariantBarcodes, setEditVariantBarcodes] = useState<VariantBarcodeEntry[]>([]);
  const [editImages, setEditImages] = useState<string[]>([]);
  const [editCustomColor, setEditCustomColor] = useState<string>('');
  const [editCustomSize, setEditCustomSize] = useState<string>('');
  const [editImageUrlInput, setEditImageUrlInput] = useState<string>('');
  const [galleryProduct, setGalleryProduct] = useState<Product | null>(null);
  const [barcodeModalProduct, setBarcodeModalProduct] = useState<Product | null>(null);
  const [modalVariantDrafts, setModalVariantDrafts] = useState<VariantBarcodeEntry[]>([]);
  const [stockMatrixProduct, setStockMatrixProduct] = useState<Product | null>(null);
  const [stockMatrixOnlyAvailable, setStockMatrixOnlyAvailable] = useState<boolean>(false);
  const [stockMatrixColorFilter, setStockMatrixColorFilter] = useState<string>('all');

  useEffect(() => {
    if (!stockMatrixProduct) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setStockMatrixProduct(null);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [stockMatrixProduct]);

  const branchLayers = useMemo(
    () =>
      snapshot.inventoryLayers
        .filter((l) => l.branchId === activeBranchId)
        .sort((a, b) => a.receivedAt.localeCompare(b.receivedAt)),
    [snapshot.inventoryLayers, activeBranchId],
  );

  const branchStocktakes = useMemo(
    () => (snapshot.stocktakes ?? []).filter((s) => s.branchId === activeBranchId),
    [snapshot.stocktakes, activeBranchId],
  );

  const filteredCatalogProducts = useMemo(() => {
    const q = catalogQuery.trim().toLowerCase();
    const matched = !q
      ? snapshot.products
      : snapshot.products.filter(
          (p) =>
            p.name.toLowerCase().includes(q) ||
            p.sku.toLowerCase().includes(q) ||
            (p.barcode ?? '').toLowerCase().includes(q) ||
            (p.category ?? '').toLowerCase().includes(q) ||
            (p.variantBarcodes ?? []).some((vb) => vb.barcode.toLowerCase().includes(q)),
        );
    return sortByCreatedAt(matched, catalogSortOrder);
  }, [snapshot.products, catalogQuery, catalogSortOrder]);

  const catalogPagination = useMemo(
    () => paginateItems(filteredCatalogProducts, catalogPage, catalogPageSize),
    [filteredCatalogProducts, catalogPage, catalogPageSize],
  );

  const catalogPageNumbers = useMemo(
    () => buildPaginationRange(catalogPagination.safePage, catalogPagination.totalPages),
    [catalogPagination.safePage, catalogPagination.totalPages],
  );

  // Live preview of unique per-(color, size) barcodes for the product being created
  const previewNewVariantBarcodes = useMemo(() => {
    const occupied = collectOccupiedBarcodes(snapshot.products);
    if (newBarcode.trim()) occupied.add(newBarcode.trim().toLowerCase());
    const overrides: VariantBarcodeEntry[] = Object.entries(customVariantBarcodes).map(([pairKey, barcode]) => {
      const [color, size] = pairKey.split('::');
      return { color, size, barcode };
    });
    return syncVariantBarcodes({
      baseSku: newSku || generateNextProductSku(newCategory, snapshot.products),
      colors: newColors,
      sizes: newSizes,
      existingVariants: overrides,
      occupiedBarcodes: occupied,
      seedOffset: 560000 + snapshot.products.length * 200,
    });
  }, [snapshot.products, newSku, newCategory, newBarcode, newColors, newSizes, customVariantBarcodes]);

  // Live synced variant barcodes while editing an existing product
  const previewEditVariantBarcodes = useMemo(() => {
    if (!editingProdId) return [];
    const target = snapshot.products.find((p) => p.id === editingProdId);
    if (!target) return [];
    const occupied = collectOccupiedBarcodes(snapshot.products, target.id);
    if (target.barcode?.trim()) occupied.add(target.barcode.trim().toLowerCase());
    return syncVariantBarcodes({
      baseSku: target.sku,
      colors: editColors,
      sizes: editSizes,
      existingVariants: editVariantBarcodes,
      occupiedBarcodes: occupied,
      seedOffset: 580000,
    });
  }, [editingProdId, snapshot.products, editColors, editSizes, editVariantBarcodes]);

  const toggleItem = (list: string[], value: string): string[] =>
    list.includes(value) ? list.filter((x) => x !== value) : [...list, value];

  const appendCustomItem = (list: string[], raw: string, setter: (v: string[]) => void, clear: () => void) => {
    const val = raw.trim();
    if (!val) return;
    if (!list.includes(val)) {
      setter([...list, val]);
    }
    clear();
  };

  const handleImageFilesSelected = async (
    files: FileList | null,
    currentImages: string[],
    setter: (imgs: string[]) => void,
    onError: (msg: string) => void,
  ) => {
    if (!files || files.length === 0) return;
    const availableSlots = Math.max(0, 8 - currentImages.length);
    if (availableSlots === 0) {
      onError('الحد الأقصى هو 8 صور لكل موديل حذاء.');
      return;
    }
    const picked = Array.from(files).slice(0, availableSlots);
    const added: string[] = [];
    for (const file of picked) {
      try {
        const compressed = await compressProductImageFileToDataUrl(file);
        added.push(compressed);
      } catch (err) {
        onError(err instanceof Error ? err.message : 'تعذر قراءة الصورة');
      }
    }
    if (added.length > 0) {
      setter([...currentImages, ...added]);
    }
  };

  const handleAddImageUrl = (
    rawUrl: string,
    currentImages: string[],
    setter: (imgs: string[]) => void,
    clear: () => void,
    onError: (msg: string) => void,
  ) => {
    const url = rawUrl.trim();
    if (!url) return;
    if (!isSafeImageSrc(url)) {
      onError('يرجى إدخال رابط صورة يبدأ بـ https:// أو http://');
      return;
    }
    if (currentImages.length >= 8) {
      onError('الحد الأقصى هو 8 صور لكل موديل حذاء.');
      return;
    }
    if (!currentImages.includes(url)) {
      setter([...currentImages, url]);
    }
    clear();
  };

  const setPrimaryImage = (images: string[], idx: number, setter: (imgs: string[]) => void) => {
    if (idx <= 0 || idx >= images.length) return;
    const next = [images[idx], ...images.filter((_, i) => i !== idx)];
    setter(next);
  };

  const handleStocktakeBatchSafe = async (payloads: StocktakeInput[]) => {
    if (onStocktakeBatch) {
      await onStocktakeBatch(payloads);
      return;
    }
    for (const payload of payloads) {
      await onStocktake(payload);
    }
  };

  const handleTransferBatchSafe = async (payloads: TransferInput[]) => {
    if (onTransferBatch) {
      await onTransferBatch(payloads);
      return;
    }
    for (const payload of payloads) {
      await onTransfer(payload);
    }
  };

  const handleAddProductSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setProdMsg(null);
    if (!newName.trim()) {
      setProdMsg({ type: 'err', text: 'يرجى إدخال اسم موديل الحذاء.' });
      return;
    }
    if (newColors.length === 0 || newSizes.length === 0) {
      setProdMsg({ type: 'err', text: 'يرجى تحديد لون واحد ومقاس واحد على الأقل لموديل الحذاء.' });
      return;
    }
    try {
      const occupied = collectOccupiedBarcodes(snapshot.products);
      const finalSku = (newSku.trim() || generateNextProductSku(newCategory, snapshot.products)).toUpperCase();
      const rawModelBarcode = newBarcode.trim();
      const finalBarcode =
        rawModelBarcode && !occupied.has(rawModelBarcode.toLowerCase())
          ? (() => {
              occupied.add(rawModelBarcode.toLowerCase());
              return rawModelBarcode;
            })()
          : generateUniqueBarcode(occupied, 540000);

      const overrides: VariantBarcodeEntry[] = Object.entries(customVariantBarcodes).map(([pairKey, barcode]) => {
        const [color, size] = pairKey.split('::');
        return { color, size, barcode };
      });
      const finalVariantBarcodes = syncVariantBarcodes({
        baseSku: finalSku,
        colors: newColors,
        sizes: newSizes,
        existingVariants: overrides,
        occupiedBarcodes: occupied,
        seedOffset: 560000 + snapshot.products.length * 200,
      });

      let normalizedPurchasePrice: string | undefined;
      if (newPurchasePrice.trim() !== '') {
        try {
          const parsedBuy = d(newPurchasePrice.trim());
          if (!parsedBuy.isFinite() || parsedBuy.lt(0)) {
            throw new Error('invalid');
          }
          normalizedPurchasePrice = toOMR(parsedBuy);
        } catch {
          setProdMsg({ type: 'err', text: 'يرجى إدخال سعر شراء صحيح (صفر أو أكبر).' });
          return;
        }
      }

      const prod: Product = {
        id: `prod-${Date.now()}`,
        sku: finalSku,
        barcode: finalBarcode,
        name: newName.trim(),
        brand: newBrand.trim() || 'TURTLE',
        category: newCategory.trim() || 'أحذية',
        unit: newUnit.trim() || 'زوج',
        colors: newColors,
        sizes: newSizes,
        variantBarcodes: finalVariantBarcodes,
        images: newImages,
        taxRuleId: newTaxRuleId,
        ...(normalizedPurchasePrice !== undefined ? { purchasePriceOMR: normalizedPurchasePrice } : {}),
        sellPriceOMR: toOMR(newPrice || '0'),
        sellPriceIncludesTax: newPriceIncludesTax,
        minStockAlert: toQty(newMinStock || '0'),
        isActive: true,
        createdAt: new Date().toISOString(),
      };
      await onAddProduct(prod);

      const nextProductsList = [...snapshot.products, prod];
      setNewSku(generateNextProductSku(newCategory, nextProductsList));
      setSkuManual(false);
      setNewBarcode(generateUniqueBarcode(collectOccupiedBarcodes(nextProductsList), 540000));
      setNewName('');
      setNewPurchasePrice('');
      setCustomVariantBarcodes({});
      setShowNewVariantBarcodes(false);
      setNewImages([]);
      setNewImageUrlInput('');
      setProdMsg({
        type: 'ok',
        text: `تمت إضافة "${prod.name}" برمز ${prod.sku} وتوليد ${finalVariantBarcodes.length} باركود مستقل لكل (لون + مقاس).`,
      });
    } catch (err) {
      setProdMsg({ type: 'err', text: err instanceof Error ? err.message : 'تعذر إضافة الصنف' });
    }
  };

  const startEditingVariants = (prod: Product) => {
    setEditingProdId(prod.id);
    setEditPurchasePrice(prod.purchasePriceOMR ?? '');
    setEditPrice(prod.sellPriceOMR);
    setEditTaxRuleId(prod.taxRuleId);
    setEditPriceIncludesTax(Boolean(prod.sellPriceIncludesTax));
    setEditColors(prod.colors ? [...prod.colors] : []);
    setEditSizes(prod.sizes ? [...prod.sizes] : []);
    setEditVariantBarcodes(prod.variantBarcodes ? prod.variantBarcodes.map((v) => ({ ...v })) : []);
    setEditImages(prod.images ? [...prod.images] : []);
    setEditCustomColor('');
    setEditCustomSize('');
    setEditImageUrlInput('');
  };

  const handleSaveVariants = async () => {
    if (!editingProdId) return;
    const target = snapshot.products.find((p) => p.id === editingProdId);
    if (!target) return;
    setCatalogNotice(null);
    let normalizedEditPurchasePrice: string | undefined;
    if (editPurchasePrice.trim() !== '') {
      try {
        const parsedBuy = d(editPurchasePrice.trim());
        if (!parsedBuy.isFinite() || parsedBuy.lt(0)) {
          throw new Error('invalid');
        }
        normalizedEditPurchasePrice = toOMR(parsedBuy);
      } catch {
        setCatalogNotice({ type: 'err', text: 'يرجى إدخال سعر شراء صحيح (صفر أو أكبر).' });
        return;
      }
    }
    try {
      const { purchasePriceOMR: _omitPrevBuy, ...restTarget } = target;
      void _omitPrevBuy;
      await onUpdateProduct({
        ...restTarget,
        ...(normalizedEditPurchasePrice !== undefined
          ? { purchasePriceOMR: normalizedEditPurchasePrice }
          : {}),
        sellPriceOMR: toOMR(editPrice || '0'),
        taxRuleId: editTaxRuleId,
        sellPriceIncludesTax: editPriceIncludesTax,
        colors: editColors,
        sizes: editSizes,
        variantBarcodes: previewEditVariantBarcodes,
        images: editImages,
      });
      setEditingProdId(null);
      setCatalogNotice({
        type: 'ok',
        text: `تم حفظ تعديلات وصور المنتج "${target.name}" (${editImages.length} صورة).`,
      });
    } catch (err) {
      setCatalogNotice({
        type: 'err',
        text: err instanceof Error ? err.message : 'تعذر حفظ تعديلات وصور المنتج في قاعدة البيانات.',
      });
    }
  };

  const openVariantBarcodesModal = (prod: Product) => {
    const occupied = collectOccupiedBarcodes(snapshot.products, prod.id);
    if (prod.barcode?.trim()) occupied.add(prod.barcode.trim().toLowerCase());
    const synced = syncVariantBarcodes({
      baseSku: prod.sku,
      colors: prod.colors ?? [],
      sizes: prod.sizes ?? [],
      existingVariants: prod.variantBarcodes,
      occupiedBarcodes: occupied,
      seedOffset: 590000,
    });
    setBarcodeModalProduct(prod);
    setModalVariantDrafts(synced);
  };

  const handleSaveModalBarcodes = async () => {
    if (!barcodeModalProduct) return;
    const seen = collectOccupiedBarcodes(snapshot.products, barcodeModalProduct.id);
    if (barcodeModalProduct.barcode?.trim()) {
      seen.add(barcodeModalProduct.barcode.trim().toLowerCase());
    }
    const sanitized = modalVariantDrafts.map((entry, idx) => {
      const candidate = entry.barcode.trim();
      let uniqueCode: string;
      if (candidate && !seen.has(candidate.toLowerCase())) {
        uniqueCode = candidate;
        seen.add(candidate.toLowerCase());
      } else {
        uniqueCode = generateUniqueBarcode(seen, 595000 + idx);
      }
      return { ...entry, barcode: uniqueCode };
    });
    try {
      await onUpdateProduct({
        ...barcodeModalProduct,
        variantBarcodes: sanitized,
      });
      setBarcodeModalProduct(null);
      setCatalogNotice({
        type: 'ok',
        text: `تم حفظ باركودات المنتج "${barcodeModalProduct.name}".`,
      });
    } catch (err) {
      setCatalogNotice({
        type: 'err',
        text: err instanceof Error ? err.message : 'تعذر حفظ باركودات المنتج.',
      });
    }
  };

  const handleConfirmDeleteProduct = async (prod: Product) => {
    setCatalogNotice(null);
    setDeletingProdId(prod.id);
    try {
      await onDeleteProduct(prod.id);
      setConfirmDeleteProdId(null);
      if (editingProdId === prod.id) setEditingProdId(null);
      if (galleryProduct?.id === prod.id) setGalleryProduct(null);
      if (barcodeModalProduct?.id === prod.id) setBarcodeModalProduct(null);

      const fallbackId = snapshot.products.find((p) => p.id !== prod.id)?.id ?? '';
      if (quotaProductId === prod.id) setQuotaProductId(fallbackId);

      setCatalogNotice({
        type: 'ok',
        text: `تم حذف المنتج "${prod.name}" (${prod.sku}) وجميع أرصدة مخزونه بشكل كامل.`,
      });
    } catch (err) {
      setCatalogNotice({
        type: 'err',
        text: err instanceof Error ? err.message : 'تعذر حذف المنتج بالكامل',
      });
    } finally {
      setDeletingProdId(null);
    }
  };

  const handleExportCsv = () => {
    const header = ['SKU', 'Barcode', 'ShoeModel', 'Category', 'Colors', 'Sizes', 'AvailableQty', 'SellPriceOMR', 'FIFOValueOMR'];
    const rows = snapshot.products.map((p) => {
      const st = getBranchProductStock(snapshot.inventoryLayers, activeBranchId, p.id);
      return [
        p.sku,
        p.barcode ?? '',
        `"${p.name.replace(/"/g, '""')}"`,
        `"${(p.category ?? '').replace(/"/g, '""')}"`,
        `"${(p.colors ?? []).join(' / ')}"`,
        `"${(p.sizes ?? []).join(' / ')}"`,
        st.totalQty,
        p.sellPriceOMR,
        st.totalValueOMR,
      ].join(',');
    });
    const csv = '\uFEFF' + [header.join(','), ...rows].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `shoes-inventory-fifo-${activeBranchId}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-5">
      {/* Focused Sub-Navigation for Inventory Specialty */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg">
          {[
            { id: 'catalog' as const, label: `دليل المنتجات (${snapshot.products.length})` },
            {
              id: 'purchases' as const,
              label: `فواتير المشتريات (${
                snapshot.invoices.filter(
                  (i) =>
                    i.branchId === activeBranchId &&
                    (i.docType === 'purchase' || i.docType === 'purchase_return'),
                ).length
              })`,
            },
            {
              id: 'stock_in' as const,
              label: `سند إضافة بالباركود (${
                (snapshot.stockReceipts ?? []).filter(
                  (r) => r.branchId === activeBranchId && r.status === 'draft',
                ).length
              } مسودة)`,
            },
            { id: 'add' as const, label: 'إضافة منتج' },
            { id: 'operations' as const, label: 'الجرد والتحويل' },
            { id: 'layers' as const, label: 'سجل التكلفة والجرد' },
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
      </div>

      {/* Sub-Tab: Supplier Purchase Invoices & Returns with Attachments */}
      {subTab === 'purchases' && onSubmitPurchaseInvoice && (
        <PurchaseInvoicesPanel
          snapshot={snapshot}
          activeBranchId={activeBranchId}
          userId={userId}
          currentEmployeeName={currentEmployeeName}
          canManage={isCentralAdmin}
          onSubmitPurchaseInvoice={onSubmitPurchaseInvoice}
        />
      )}

      {/* Sub-Tab: Barcode Counting Stock-In Voucher & Drafts */}
      {subTab === 'stock_in' && (
        <StockReceiptPanel
          snapshot={snapshot}
          activeBranchId={activeBranchId}
          userId={userId}
          canManage={isCentralAdmin}
          onSaveDraft={onSaveStockReceiptDraft}
          onDeleteDraft={onDeleteStockReceiptDraft}
          onDeliverVoucher={onDeliverStockReceipt}
        />
      )}

      {/* Sub-Tab: Add New Shoe Model */}
      {subTab === 'add' && (
        <form onSubmit={handleAddProductSubmit} className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
          <div className="flex items-center gap-2 border-b border-slate-100 pb-3">
            <PackagePlus className="w-4 h-4 text-slate-700" />
            <h3 className="text-sm font-bold text-slate-900">إضافة موديل حذاء جديد (SKU وباركود تلقائي)</h3>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="text-xs text-slate-600">رمز SKU (تلقائي)</label>
                <button
                  type="button"
                  onClick={() => {
                    setNewSku(generateNextProductSku(newCategory, snapshot.products));
                    setSkuManual(false);
                  }}
                  title="إعادة توليد رمز SKU تلقائياً"
                  className="text-slate-500 hover:text-slate-900 cursor-pointer"
                >
                  <RefreshCw className="w-3 h-3" />
                </button>
              </div>
              <input
                type="text"
                required
                placeholder="SH-CLS-102"
                value={newSku}
                onChange={(e) => {
                  setNewSku(e.target.value);
                  setSkuManual(true);
                }}
                className="w-full rounded-lg border border-slate-200 bg-slate-50 focus:bg-white px-2.5 py-2 text-xs font-mono-num"
              />
            </div>
            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="text-xs text-slate-600">الباركود العام (تلقائي)</label>
                <button
                  type="button"
                  onClick={() =>
                    setNewBarcode(generateUniqueBarcode(collectOccupiedBarcodes(snapshot.products), 540000 + Math.floor(Math.random() * 900)))
                  }
                  title="توليد باركود EAN-13 جديد"
                  className="text-slate-500 hover:text-slate-900 cursor-pointer"
                >
                  <RefreshCw className="w-3 h-3" />
                </button>
              </div>
              <input
                type="text"
                required
                placeholder="62910415..."
                value={newBarcode}
                onChange={(e) => setNewBarcode(e.target.value)}
                className="w-full rounded-lg border border-slate-200 bg-slate-50 focus:bg-white px-2.5 py-2 text-xs font-mono-num"
              />
            </div>
            <div className="col-span-2">
              <label className="block text-xs text-slate-600 mb-1">اسم موديل الحذاء</label>
              <input
                type="text"
                required
                placeholder="مثال: حذاء لوفر جلد إيطالي"
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-600 mb-1">تصنيف الحذاء</label>
              <select
                value={newCategory}
                onChange={(e) => {
                  const nextCat = e.target.value;
                  setNewCategory(nextCat);
                  if (!skuManual) {
                    setNewSku(generateNextProductSku(nextCat, snapshot.products));
                  }
                }}
                className="w-full rounded-lg border border-slate-200 bg-white px-2 py-2 text-xs"
              >
                {SHOE_CATEGORIES.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs text-slate-600 mb-1">العلامة / الماركة</label>
              <input
                type="text"
                value={newBrand}
                onChange={(e) => setNewBrand(e.target.value)}
                className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-600 mb-1">سعر الشراء (<OmrSymbol />)</label>
              <input
                type="text"
                inputMode="decimal"
                placeholder="0.000"
                value={newPurchasePrice}
                onChange={(e) => setNewPurchasePrice(e.target.value)}
                title="اختياري — يُستخدم لتسهيل احتساب الأرباح وتوريد المخزون"
                className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs font-mono-num"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-600 mb-1">سعر البيع (<OmrSymbol />)</label>
              <input
                type="text"
                inputMode="decimal"
                value={newPrice}
                onChange={(e) => setNewPrice(e.target.value)}
                className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs font-mono-num"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-600 mb-1">القاعدة الضريبية</label>
              <select
                value={newTaxRuleId}
                onChange={(e) => setNewTaxRuleId(e.target.value)}
                className="w-full rounded-lg border border-slate-200 bg-white px-2 py-2 text-xs"
              >
                {snapshot.taxRules
                  .filter((r) => r.isActive)
                  .map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.code} ({r.ratePercent}%)
                    </option>
                  ))}
              </select>
            </div>
            <div>
              <label className="block text-xs text-slate-600 mb-1">الوحدة</label>
              <input
                type="text"
                value={newUnit}
                onChange={(e) => setNewUnit(e.target.value)}
                className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-600 mb-1">حد التنبيه (أزواج)</label>
              <input
                type="text"
                inputMode="decimal"
                value={newMinStock}
                onChange={(e) => setNewMinStock(e.target.value)}
                className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs font-mono-num"
              />
            </div>
          </div>

          {/* Selling price tax basis selector + live preview */}
          <div className="rounded-lg border border-slate-200 bg-slate-50/70 px-3 py-2.5 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-3 text-xs">
              <span className="font-semibold text-slate-800">احتساب الضريبة في سعر البيع:</span>
              <label className="inline-flex items-center gap-1.5 cursor-pointer select-none text-slate-700">
                <input
                  type="radio"
                  name="newPriceTaxMode"
                  checked={!newPriceIncludesTax}
                  onChange={() => setNewPriceIncludesTax(false)}
                />
                <span>الضريبة منفصلة (تُضاف فوق السعر)</span>
              </label>
              <label className="inline-flex items-center gap-1.5 cursor-pointer select-none text-slate-700">
                <input
                  type="radio"
                  name="newPriceTaxMode"
                  checked={newPriceIncludesTax}
                  onChange={() => setNewPriceIncludesTax(true)}
                />
                <span>السعر يشمل الضريبة</span>
              </label>
            </div>
            {(() => {
              const rule = snapshot.taxRules.find((r) => r.id === newTaxRuleId);
              if (!rule || !rule.isActive) return null;
              try {
                const calc = calculateLineVAT(
                  '1',
                  toOMR(newPrice || '0'),
                  rule,
                  newPriceIncludesTax ? 'inclusive' : 'exclusive',
                );
                const buyParsed = newPurchasePrice.trim() ? d(newPurchasePrice.trim()) : null;
                const showProfit = buyParsed !== null && buyParsed.isFinite() && buyParsed.gt(0);
                const estProfit = showProfit ? d(calc.netOMR).minus(buyParsed) : null;
                const estMargin =
                  showProfit && d(calc.netOMR).gt(0)
                    ? estProfit!.dividedBy(d(calc.netOMR)).times(100)
                    : null;
                return (
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] font-mono-num text-slate-700">
                    <span>
                      قبل الضريبة: <strong>{calc.netOMR}</strong>
                    </span>
                    <span>
                      الضريبة ({rule.ratePercent}%): <strong>{calc.vatOMR}</strong>
                    </span>
                    <span className="text-emerald-800">
                      السعر النهائي للعميل: <strong>{calc.totalOMR}</strong> <OmrSymbol />
                    </span>
                    {estProfit !== null && (
                      <span className={estProfit.gte(0) ? 'text-emerald-700 font-semibold' : 'text-rose-700 font-semibold'}>
                        الربح المتوقع: <strong>{toOMR(estProfit)}</strong> <OmrSymbol />
                        {estMargin !== null ? ` (${estMargin.toFixed(1)}%)` : ''}
                      </span>
                    )}
                  </div>
                );
              } catch {
                return null;
              }
            })()}
          </div>

          {/* Customizable Colors Picker */}
          <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-800">الألوان المتاحة للموديل ({newColors.length})</span>
              <div className="flex items-center gap-1.5">
                <input
                  type="text"
                  value={customColorInput}
                  onChange={(e) => setCustomColorInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      appendCustomItem(newColors, customColorInput, setNewColors, () => setCustomColorInput(''));
                    }
                  }}
                  placeholder="أضف لوناً مخصصاً..."
                  className="w-36 rounded border border-slate-200 bg-white px-2 py-1 text-xs"
                />
                <button
                  type="button"
                  onClick={() =>
                    appendCustomItem(newColors, customColorInput, setNewColors, () => setCustomColorInput(''))
                  }
                  className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100 cursor-pointer"
                >
                  <Plus className="w-3 h-3" />
                  إضافة
                </button>
              </div>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {Array.from(new Set([...PRESET_COLORS, ...newColors])).map((color) => {
                const active = newColors.includes(color);
                return (
                  <button
                    key={color}
                    type="button"
                    onClick={() => setNewColors(toggleItem(newColors, color))}
                    className={`rounded-md border px-2 py-1 text-[11px] font-medium cursor-pointer transition-colors ${
                      active
                        ? 'border-slate-900 bg-slate-900 text-white'
                        : 'border-slate-200 bg-white text-slate-600 hover:border-slate-300'
                    }`}
                  >
                    {color}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Customizable Sizes Picker */}
          <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-800">المقاسات المتاحة للموديل ({newSizes.length})</span>
              <div className="flex items-center gap-1.5">
                <input
                  type="text"
                  value={customSizeInput}
                  onChange={(e) => setCustomSizeInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      appendCustomItem(newSizes, customSizeInput, setNewSizes, () => setCustomSizeInput(''));
                    }
                  }}
                  placeholder="مقاس مخصص (مثال: 28 أو 47)..."
                  className="w-44 rounded border border-slate-200 bg-white px-2 py-1 text-xs font-mono-num"
                />
                <button
                  type="button"
                  onClick={() =>
                    appendCustomItem(newSizes, customSizeInput, setNewSizes, () => setCustomSizeInput(''))
                  }
                  className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100 cursor-pointer"
                >
                  <Plus className="w-3 h-3" />
                  إضافة
                </button>
              </div>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {Array.from(new Set([...PRESET_SIZES, ...newSizes])).map((sz) => {
                const active = newSizes.includes(sz);
                return (
                  <button
                    key={sz}
                    type="button"
                    onClick={() => setNewSizes(toggleItem(newSizes, sz))}
                    className={`rounded-md border px-2.5 py-1 text-[11px] font-mono-num font-medium cursor-pointer transition-colors ${
                      active
                        ? 'border-emerald-700 bg-emerald-700 text-white'
                        : 'border-slate-200 bg-white text-slate-600 hover:border-slate-300'
                    }`}
                  >
                    {sz}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Per-(Color, Size) Auto-Generated Variant Barcodes Preview */}
          <div className="rounded-lg border border-emerald-200 bg-emerald-50/50 p-3 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-emerald-900">
                <Barcode className="w-4 h-4 text-emerald-700" />
                <span>
                  باركود مستقل لكل (لون × مقاس): سيتم توليد {previewNewVariantBarcodes.length} باركود فريد تلقائياً
                </span>
              </div>
              <button
                type="button"
                onClick={() => setShowNewVariantBarcodes((v) => !v)}
                className="rounded border border-emerald-300 bg-white px-2.5 py-1 text-[11px] font-medium text-emerald-800 hover:bg-emerald-50 cursor-pointer"
              >
                {showNewVariantBarcodes ? 'إخفاء جدول الباركودات' : 'عرض / تعديل باركودات المقاسات والألوان'}
              </button>
            </div>

            {showNewVariantBarcodes && previewNewVariantBarcodes.length > 0 && (
              <div className="max-h-52 overflow-x-auto overflow-y-auto rounded-lg border border-emerald-200 bg-white">
                <table className="w-full text-right text-[11px]">
                  <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                    <tr>
                      <th className="px-2.5 py-1.5 font-semibold">اللون</th>
                      <th className="px-2.5 py-1.5 font-semibold">المقاس</th>
                      <th className="px-2.5 py-1.5 font-semibold">SKU الفرعي</th>
                      <th className="px-2.5 py-1.5 font-semibold">الباركود الفريد (EAN-13)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {previewNewVariantBarcodes.map((vb) => {
                      const pairKey = `${vb.color}::${vb.size}`;
                      return (
                        <tr key={pairKey}>
                          <td className="px-2.5 py-1.5 text-slate-800 font-medium">{vb.color}</td>
                          <td className="px-2.5 py-1.5 font-mono-num text-slate-700">{vb.size}</td>
                          <td className="px-2.5 py-1.5 font-mono-num text-slate-500">{vb.sku}</td>
                          <td className="px-2.5 py-1.5">
                            <input
                              type="text"
                              value={customVariantBarcodes[pairKey] ?? vb.barcode}
                              onChange={(e) =>
                                setCustomVariantBarcodes((prev) => ({
                                  ...prev,
                                  [pairKey]: e.target.value,
                                }))
                              }
                              className="w-36 rounded border border-slate-200 bg-slate-50 focus:bg-white px-2 py-0.5 text-[11px] font-mono-num text-slate-900"
                            />
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* Product Photos Picker (Local Upload + URL) */}
          <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-800">صور موديل الحذاء ({newImages.length}/8)</span>
              <div className="flex flex-wrap items-center gap-1.5">
                <label className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-800 hover:bg-slate-100 cursor-pointer">
                  <Upload className="w-3 h-3" />
                  رفع صور من الجهاز
                  <input
                    type="file"
                    accept="image/*"
                    multiple
                    className="hidden"
                    onChange={(e) => {
                      void handleImageFilesSelected(e.target.files, newImages, setNewImages, (text) =>
                        setProdMsg({ type: 'err', text }),
                      );
                      e.target.value = '';
                    }}
                  />
                </label>
                <input
                  type="url"
                  value={newImageUrlInput}
                  onChange={(e) => setNewImageUrlInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleAddImageUrl(
                        newImageUrlInput,
                        newImages,
                        setNewImages,
                        () => setNewImageUrlInput(''),
                        (text) => setProdMsg({ type: 'err', text }),
                      );
                    }
                  }}
                  placeholder="أو رابط صورة https://..."
                  className="w-44 rounded border border-slate-200 bg-white px-2 py-1 text-xs font-mono-num"
                />
                <button
                  type="button"
                  onClick={() =>
                    handleAddImageUrl(
                      newImageUrlInput,
                      newImages,
                      setNewImages,
                      () => setNewImageUrlInput(''),
                      (text) => setProdMsg({ type: 'err', text }),
                    )
                  }
                  className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100 cursor-pointer"
                >
                  <Plus className="w-3 h-3" />
                  إضافة رابط
                </button>
              </div>
            </div>

            {newImages.length > 0 && (
              <div className="flex flex-wrap gap-2">
                {newImages.map((src, idx) => (
                  <div key={idx} className="relative group w-16 h-16 rounded-lg border border-slate-200 bg-white overflow-hidden">
                    <img src={src} alt={`صورة ${idx + 1}`} className="w-full h-full object-cover" />
                    {idx === 0 ? (
                      <span className="absolute bottom-0 inset-x-0 bg-slate-900/75 text-white text-[9px] text-center py-0.5">
                        رئيسية
                      </span>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setPrimaryImage(newImages, idx, setNewImages)}
                        title="تعيين كصورة رئيسية"
                        className="absolute bottom-0.5 right-0.5 rounded bg-white/90 p-0.5 text-amber-600 hover:text-amber-700 cursor-pointer"
                      >
                        <Star className="w-3 h-3" />
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setNewImages(newImages.filter((_, i) => i !== idx))}
                      title="حذف الصورة"
                      className="absolute top-0.5 left-0.5 rounded-full bg-slate-900/75 p-0.5 text-white hover:bg-red-600 cursor-pointer"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          {prodMsg && (
            <div
              className={`rounded-lg border px-3 py-2 text-xs ${
                prodMsg.type === 'ok'
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                  : 'border-red-200 bg-red-50 text-red-800'
              }`}
            >
              {prodMsg.text}
            </div>
          )}

          <button
            type="submit"
            disabled={!isCentralAdmin}
            className="rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
          >
            حفظ موديل الحذاء في الكتالوج
          </button>
        </form>
      )}

      {/* Sub-Tab: Product Catalog & Delete/Edit */}
      {subTab === 'catalog' && (
      <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-bold text-slate-900">دليل موديلات الأحذية والألوان والمقاسات</h3>
            <p className="text-xs text-slate-500 mt-0.5">إدارة الصور والألوان والمقاسات والباركودات أو حذف المنتج نهائياً</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute right-2.5 top-2" />
              <input
                type="text"
                value={catalogQuery}
                onChange={(e) => {
                  setCatalogQuery(e.target.value);
                  setCatalogPage(1);
                }}
                placeholder="بحث بالاسم، SKU، أو الباركود..."
                className="w-52 rounded-lg border border-slate-200 bg-slate-50 pr-8 pl-2.5 py-1.5 text-xs text-slate-900 focus:bg-white focus:outline-none"
              />
            </div>
            <div className="relative flex items-center">
              <ArrowUpDown className="w-3.5 h-3.5 text-slate-400 absolute right-2.5 pointer-events-none" />
              <select
                aria-label="ترتيب المنتجات حسب تاريخ الإضافة"
                value={catalogSortOrder}
                onChange={(e) => {
                  setCatalogSortOrder(e.target.value as SortOrder);
                  setCatalogPage(1);
                }}
                className="rounded-lg border border-slate-200 bg-slate-50 pr-8 pl-2.5 py-1.5 text-xs text-slate-800 focus:bg-white focus:outline-none cursor-pointer"
              >
                <option value="newest">الأحدث إضافةً</option>
                <option value="oldest">الأقدم إضافةً</option>
              </select>
            </div>
            <select
              aria-label="عدد المنتجات في الصفحة"
              value={catalogPageSize}
              onChange={(e) => {
                setCatalogPageSize(Number(e.target.value));
                setCatalogPage(1);
              }}
              className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs text-slate-800 focus:bg-white focus:outline-none cursor-pointer"
            >
              {PRODUCTS_PAGE_SIZE_OPTIONS.map((size) => (
                <option key={size} value={size}>
                  {size} منتج / صفحة
                </option>
              ))}
            </select>
            {isCentralAdmin && (
              <button
                type="button"
                onClick={() => setSubTab('add')}
                className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                إضافة منتج
              </button>
            )}
            <button
              type="button"
              onClick={handleExportCsv}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              تصدير CSV
            </button>
          </div>
        </div>

        {catalogNotice && (
          <div
            className={`mx-5 mt-3 rounded-lg border px-3.5 py-2 text-xs ${
              catalogNotice.type === 'ok'
                ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                : 'border-red-200 bg-red-50 text-red-800'
            }`}
          >
            {catalogNotice.text}
          </div>
        )}

        {editingProdId && (
          <div className="border-b border-slate-200 bg-slate-50 p-4 space-y-3">
            <div className="flex items-center justify-between">
              <div className="text-xs font-bold text-slate-900">
                تعديل الصور والألوان والمقاسات: {snapshot.products.find((p) => p.id === editingProdId)?.name}
              </div>
              <button
                type="button"
                onClick={() => setEditingProdId(null)}
                className="p-1 text-slate-500 hover:text-slate-900 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 rounded-lg border border-slate-200 bg-white p-3">
              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">
                  سعر الشراء (<OmrSymbol />)
                </label>
                <input
                  type="text"
                  inputMode="decimal"
                  placeholder="0.000"
                  value={editPurchasePrice}
                  onChange={(e) => setEditPurchasePrice(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-mono-num"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">
                  سعر البيع (<OmrSymbol />)
                </label>
                <input
                  type="text"
                  inputMode="decimal"
                  value={editPrice}
                  onChange={(e) => setEditPrice(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-mono-num"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">القاعدة الضريبية</label>
                <select
                  value={editTaxRuleId}
                  onChange={(e) => setEditTaxRuleId(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs"
                >
                  {snapshot.taxRules
                    .filter((r) => r.isActive)
                    .map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.code} ({r.ratePercent}%)
                      </option>
                    ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">احتساب الضريبة</label>
                <select
                  value={editPriceIncludesTax ? 'inclusive' : 'exclusive'}
                  onChange={(e) => setEditPriceIncludesTax(e.target.value === 'inclusive')}
                  className="w-full rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs"
                >
                  <option value="exclusive">الضريبة منفصلة (تُضاف فوق السعر)</option>
                  <option value="inclusive">السعر يشمل الضريبة</option>
                </select>
              </div>
            </div>

            <div className="rounded-lg border border-slate-200 bg-white p-3 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="font-semibold text-slate-700">صور المنتج ({editImages.length}/8)</span>
                <div className="flex flex-wrap items-center gap-1.5">
                  <label className="inline-flex items-center gap-1 rounded border border-slate-300 bg-slate-50 px-2.5 py-1 text-[11px] font-medium text-slate-800 hover:bg-slate-100 cursor-pointer">
                    <Upload className="w-3 h-3" />
                    رفع صور
                    <input
                      type="file"
                      accept="image/*"
                      multiple
                      className="hidden"
                      onChange={(e) => {
                        void handleImageFilesSelected(e.target.files, editImages, setEditImages, (text) =>
                          setProdMsg({ type: 'err', text }),
                        );
                        e.target.value = '';
                      }}
                    />
                  </label>
                  <input
                    type="url"
                    value={editImageUrlInput}
                    onChange={(e) => setEditImageUrlInput(e.target.value)}
                    placeholder="رابط صورة https://..."
                    className="w-44 rounded border border-slate-200 px-2 py-1 text-xs font-mono-num"
                  />
                  <button
                    type="button"
                    onClick={() =>
                      handleAddImageUrl(
                        editImageUrlInput,
                        editImages,
                        setEditImages,
                        () => setEditImageUrlInput(''),
                        (text) => setProdMsg({ type: 'err', text }),
                      )
                    }
                    className="rounded border border-slate-300 px-2 py-1 text-[11px] font-medium cursor-pointer"
                  >
                    + رابط
                  </button>
                </div>
              </div>
              {editImages.length > 0 ? (
                <div className="flex flex-wrap gap-2">
                  {editImages.map((src, idx) => (
                    <div key={idx} className="relative w-16 h-16 rounded-lg border border-slate-200 bg-slate-50 overflow-hidden">
                      <img src={src} alt={`صورة ${idx + 1}`} className="w-full h-full object-cover" />
                      {idx === 0 ? (
                        <span className="absolute bottom-0 inset-x-0 bg-slate-900/75 text-white text-[9px] text-center py-0.5">
                          رئيسية
                        </span>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setPrimaryImage(editImages, idx, setEditImages)}
                          title="تعيين كصورة رئيسية"
                          className="absolute bottom-0.5 right-0.5 rounded bg-white/90 p-0.5 text-amber-600 cursor-pointer"
                        >
                          <Star className="w-3 h-3" />
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => setEditImages(editImages.filter((_, i) => i !== idx))}
                        className="absolute top-0.5 left-0.5 rounded-full bg-slate-900/75 p-0.5 text-white hover:bg-red-600 cursor-pointer"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="text-[11px] text-slate-500">لا توجد صور مضافة لهذا الموديل بعد.</div>
              )}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
              <div className="rounded-lg border border-slate-200 bg-white p-3 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-slate-700">الألوان ({editColors.length})</span>
                  <div className="flex items-center gap-1">
                    <input
                      type="text"
                      value={editCustomColor}
                      onChange={(e) => setEditCustomColor(e.target.value)}
                      placeholder="لون جديد..."
                      className="w-28 rounded border border-slate-200 px-2 py-1 text-xs"
                    />
                    <button
                      type="button"
                      onClick={() =>
                        appendCustomItem(editColors, editCustomColor, setEditColors, () => setEditCustomColor(''))
                      }
                      className="rounded border border-slate-300 px-2 py-1 text-[11px] font-medium cursor-pointer"
                    >
                      + إضافة
                    </button>
                  </div>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {Array.from(new Set([...PRESET_COLORS, ...editColors])).map((c) => (
                    <button
                      key={c}
                      type="button"
                      onClick={() => setEditColors(toggleItem(editColors, c))}
                      className={`rounded border px-2 py-0.5 text-[11px] cursor-pointer ${
                        editColors.includes(c)
                          ? 'border-slate-900 bg-slate-900 text-white'
                          : 'border-slate-200 bg-slate-50 text-slate-600'
                      }`}
                    >
                      {c}
                    </button>
                  ))}
                </div>
              </div>

              <div className="rounded-lg border border-slate-200 bg-white p-3 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-slate-700">المقاسات ({editSizes.length})</span>
                  <div className="flex items-center gap-1">
                    <input
                      type="text"
                      value={editCustomSize}
                      onChange={(e) => setEditCustomSize(e.target.value)}
                      placeholder="مقاس جديد..."
                      className="w-28 rounded border border-slate-200 px-2 py-1 text-xs font-mono-num"
                    />
                    <button
                      type="button"
                      onClick={() =>
                        appendCustomItem(editSizes, editCustomSize, setEditSizes, () => setEditCustomSize(''))
                      }
                      className="rounded border border-slate-300 px-2 py-1 text-[11px] font-medium cursor-pointer"
                    >
                      + إضافة
                    </button>
                  </div>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {Array.from(new Set([...PRESET_SIZES, ...editSizes])).map((sz) => (
                    <button
                      key={sz}
                      type="button"
                      onClick={() => setEditSizes(toggleItem(editSizes, sz))}
                      className={`rounded border px-2 py-0.5 text-[11px] font-mono-num cursor-pointer ${
                        editSizes.includes(sz)
                          ? 'border-emerald-700 bg-emerald-700 text-white'
                          : 'border-slate-200 bg-slate-50 text-slate-600'
                      }`}
                    >
                      {sz}
                    </button>
                  ))}
                </div>
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={handleSaveVariants}
                className="rounded-lg bg-emerald-600 px-4 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 cursor-pointer"
              >
                حفظ التعديلات
              </button>
            </div>
          </div>
        )}

        <div className="overflow-x-auto">
          <table className="w-full text-right text-xs">
            <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
              <tr>
                <th className="px-4 py-3 font-semibold">الصور</th>
                <th className="px-4 py-3 font-semibold">SKU / الباركود</th>
                <th className="px-4 py-3 font-semibold">موديل الحذاء والفئة</th>
                <th className="px-4 py-3 font-semibold">الألوان المخصصة</th>
                <th className="px-4 py-3 font-semibold">المقاسات المخصصة</th>
                <th className="px-4 py-3 font-semibold">الرصيد المتاح</th>
                <th className="px-4 py-3 font-semibold">سعر البيع (<OmrSymbol />)</th>
                <th className="px-4 py-3 font-semibold">القيمة (<OmrSymbol />)</th>
                <th className="px-4 py-3 font-semibold">إجراء</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {catalogPagination.pageItems.map((prod) => {
                const st = getBranchProductStock(snapshot.inventoryLayers, activeBranchId, prod.id);
                const isLow = prod.minStockAlert ? d(st.totalQty).lte(d(prod.minStockAlert)) : false;
                const imgs = prod.images ?? [];
                return (
                  <tr key={prod.id}>
                    <td className="px-4 py-3">
                      {imgs.length > 0 ? (
                        <button
                          type="button"
                          onClick={() => setGalleryProduct(prod)}
                          className="relative w-12 h-12 rounded-lg border border-slate-200 overflow-hidden bg-slate-50 hover:border-slate-400 cursor-pointer block"
                          title="عرض معرض صور الحذاء"
                        >
                          <img src={imgs[0]} alt={prod.name} className="w-full h-full object-cover" />
                          {imgs.length > 1 && (
                            <span className="absolute bottom-0 left-0 bg-slate-900/80 text-white text-[9px] px-1 font-mono-num">
                              +{imgs.length - 1}
                            </span>
                          )}
                        </button>
                      ) : (
                        <button
                          type="button"
                          disabled={!isCentralAdmin}
                          onClick={() => startEditingVariants(prod)}
                          className="w-12 h-12 rounded-lg border border-dashed border-slate-300 bg-slate-50 flex items-center justify-center text-slate-400 hover:text-slate-600 hover:border-slate-400 disabled:opacity-50 cursor-pointer"
                          title="إضافة صور للمنتج"
                        >
                          <ImageIcon className="w-4 h-4" />
                        </button>
                      )}
                    </td>
                    <td className="px-4 py-3 font-mono-num text-slate-600">
                      <div>{prod.sku}</div>
                      {prod.barcode && <div className="text-[10px] text-slate-400">{prod.barcode}</div>}
                      <button
                        type="button"
                        onClick={() => openVariantBarcodesModal(prod)}
                        className="mt-1 inline-flex items-center gap-1 rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-[10px] text-slate-700 hover:bg-slate-100 cursor-pointer"
                        title="عرض وتعديل باركود كل لون ومقاس"
                      >
                        <Barcode className="w-3 h-3 text-slate-500" />
                        <span>{prod.variantBarcodes?.length ?? 0} باركود مقاس/لون</span>
                      </button>
                    </td>
                    <td className="px-4 py-3">
                      <div className="font-medium text-slate-900">{prod.name}</div>
                      <div className="text-[11px] text-slate-500">
                        {prod.category ?? 'أحذية'} {prod.brand ? `· ${prod.brand}` : ''}
                      </div>
                      {prod.createdAt && (
                        <div className="text-[10px] text-slate-400 mt-0.5 font-mono-num" dir="ltr">
                          {prod.createdAt.slice(0, 10)}
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-3 text-slate-700 max-w-[180px]">
                      {prod.colors?.length ? prod.colors.join('، ') : '—'}
                    </td>
                    <td className="px-4 py-3 font-mono-num text-slate-700 max-w-[180px]">
                      {prod.sizes?.length ? prod.sizes.join(', ') : '—'}
                    </td>
                    <td className="px-4 py-3">
                      <span className={`font-mono-num font-semibold ${isLow ? 'text-red-700' : 'text-slate-900'}`}>
                        {st.totalQty} {prod.unit}
                      </span>
                      <div>
                        <button
                          type="button"
                          onClick={() => {
                            setStockMatrixColorFilter('all');
                            setStockMatrixOnlyAvailable(false);
                            setStockMatrixProduct(prod);
                          }}
                          className="mt-1 inline-flex items-center gap-1 rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-[10px] font-medium text-slate-700 hover:bg-slate-100 whitespace-nowrap shrink-0 cursor-pointer"
                          title="عرض المخزون المتوفر حسب المقاس واللون في كل الفروع"
                        >
                          <Layers className="w-3 h-3 text-emerald-700" />
                          <span>المقاسات والفروع</span>
                        </button>
                      </div>
                    </td>
                    <td className="px-4 py-3 font-mono-num text-slate-700">
                      <div>{prod.sellPriceOMR}</div>
                      {prod.purchasePriceOMR && d(prod.purchasePriceOMR).gt(0) && (
                        <div className="text-[10px] font-sans text-slate-500">
                          الشراء: <span className="font-mono-num">{prod.purchasePriceOMR}</span>
                        </div>
                      )}
                      <div className="text-[10px] font-sans text-slate-500">
                        {prod.sellPriceIncludesTax ? 'شامل الضريبة' : 'الضريبة منفصلة'}
                      </div>
                    </td>
                    <td className="px-4 py-3 font-mono-num font-semibold text-emerald-700">{st.totalValueOMR}</td>
                    <td className="px-4 py-3">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <button
                          type="button"
                          disabled={!isCentralAdmin}
                          onClick={() => startEditingVariants(prod)}
                          className="inline-flex items-center gap-1 rounded border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40 cursor-pointer"
                        >
                          <Edit3 className="w-3 h-3" />
                          تعديل
                        </button>
                        <button
                          type="button"
                          onClick={() => openVariantBarcodesModal(prod)}
                          className="inline-flex items-center gap-1 rounded border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
                        >
                          <Barcode className="w-3 h-3" />
                          الباركودات
                        </button>
                        {isCentralAdmin && (
                          confirmDeleteProdId === prod.id ? (
                            <div className="inline-flex items-center gap-1 rounded border border-red-200 bg-red-50 px-1.5 py-0.5">
                              <button
                                type="button"
                                disabled={deletingProdId === prod.id}
                                onClick={() => void handleConfirmDeleteProduct(prod)}
                                className="rounded bg-red-600 px-2 py-0.5 text-[10px] font-semibold text-white hover:bg-red-700 disabled:opacity-50 cursor-pointer"
                              >
                                {deletingProdId === prod.id ? 'جاري الحذف...' : 'تأكيد الحذف النهائي'}
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteProdId(null)}
                                className="px-1.5 py-0.5 text-[10px] text-slate-700 hover:text-slate-950 cursor-pointer"
                              >
                                إلغاء
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteProdId(prod.id)}
                              className="inline-flex items-center gap-1 rounded border border-red-200 bg-white px-2 py-1 text-[11px] font-medium text-red-700 hover:bg-red-50 cursor-pointer"
                              title="حذف المنتج وجميع طبقات مخزونه بشكل كامل"
                            >
                              <Trash2 className="w-3 h-3" />
                              حذف
                            </button>
                          )
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
              {filteredCatalogProducts.length === 0 && (
                <tr>
                  <td colSpan={9} className="px-4 py-8 text-center text-xs text-slate-500">
                    لا توجد منتجات مطابقة لبحثك.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        {catalogPagination.totalItems > 0 && (
          <div className="px-5 py-3 border-t border-slate-200 bg-slate-50/60 flex flex-wrap items-center justify-between gap-3 text-xs text-slate-600">
            <div>
              عرض{' '}
              <span className="font-mono-num font-semibold text-slate-900">
                {catalogPagination.startIndex}–{catalogPagination.endIndex}
              </span>{' '}
              من{' '}
              <span className="font-mono-num font-semibold text-slate-900">
                {catalogPagination.totalItems}
              </span>{' '}
              منتج
            </div>

            {catalogPagination.totalPages > 1 && (
              <nav
                aria-label="التنقل بين صفحات المنتجات"
                className="flex flex-wrap items-center gap-1"
              >
                <button
                  type="button"
                  disabled={catalogPagination.safePage <= 1}
                  onClick={() => setCatalogPage((p) => Math.max(1, p - 1))}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                >
                  <ChevronRight className="w-3.5 h-3.5" />
                  السابق
                </button>

                {catalogPageNumbers.map((entry, idx) =>
                  entry === 'ellipsis' ? (
                    <span
                      key={`ellipsis-${idx}`}
                      className="px-1.5 text-slate-400 select-none"
                    >
                      …
                    </span>
                  ) : (
                    <button
                      key={entry}
                      type="button"
                      onClick={() => setCatalogPage(entry)}
                      aria-current={catalogPagination.safePage === entry ? 'page' : undefined}
                      className={`min-w-[30px] h-7 rounded-lg border px-2 text-xs font-mono-num font-medium cursor-pointer ${
                        catalogPagination.safePage === entry
                          ? 'border-slate-900 bg-slate-900 text-white'
                          : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-100'
                      }`}
                    >
                      {entry}
                    </button>
                  ),
                )}

                <button
                  type="button"
                  disabled={catalogPagination.safePage >= catalogPagination.totalPages}
                  onClick={() =>
                    setCatalogPage((p) => Math.min(catalogPagination.totalPages, p + 1))
                  }
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                >
                  التالي
                  <ChevronLeft className="w-3.5 h-3.5" />
                </button>
              </nav>
            )}
          </div>
        )}
      </div>
      )}

      {/* Sub-Tab: Barcode Stocktake + Barcode Branch Transfer + Offline Quotas */}
      {subTab === 'operations' && (
      <div className="space-y-6">
        <StocktakeBarcodePanel
          snapshot={snapshot}
          activeBranchId={activeBranchId}
          userId={userId}
          onStocktakeBatch={handleStocktakeBatchSafe}
        />

        <BranchTransferBarcodePanel
          snapshot={snapshot}
          activeBranchId={activeBranchId}
          userId={userId}
          isOnline={isOnline}
          onTransferBatch={handleTransferBatchSafe}
        />

        <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
          <div className="flex items-center gap-2 border-b border-slate-100 pb-3">
            <ShieldAlert className="w-4 h-4 text-amber-600" />
            <h3 className="text-sm font-bold text-slate-900">حصص البيع دون إنترنت للفرع (Offline Quotas)</h3>
          </div>

          <div className="flex flex-wrap gap-2 items-end">
            <div className="flex-1 min-w-[160px]">
              <label className="block text-xs text-slate-600 mb-1">موديل الحذاء</label>
              <select
                value={quotaProductId}
                onChange={(e) => setQuotaProductId(e.target.value)}
                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900"
              >
                {snapshot.products.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="w-32">
              <label className="block text-xs text-slate-600 mb-1">الحصة المخصصة</label>
              <input
                type="text"
                inputMode="decimal"
                value={quotaQty}
                onChange={(e) => setQuotaQty(e.target.value)}
                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-mono-num text-slate-900"
              />
            </div>
            <button
              type="button"
              disabled={!isCentralAdmin}
              onClick={() => onUpdateQuota(activeBranchId, quotaProductId, quotaQty)}
              className="rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-800 hover:bg-slate-50 disabled:opacity-50 cursor-pointer"
            >
              تحديث الحصة
            </button>
          </div>

          <div className="space-y-1.5 text-xs">
            {snapshot.branchOfflineQuotas
              .filter((q) => q.branchId === activeBranchId)
              .map((q) => {
                const prod = snapshot.products.find((p) => p.id === q.productId);
                const rem = toQty(d(q.allocatedOfflineQty).minus(d(q.consumedOfflineQty)));
                return (
                  <div key={q.id} className="flex items-center justify-between py-1.5 border-b border-slate-100 last:border-none">
                    <span className="text-slate-700">{prod?.name ?? q.productId}</span>
                    <span className="font-mono-num text-slate-600">
                      مخصص: {q.allocatedOfflineQty} · مستهلك: {q.consumedOfflineQty} · متبقي:{' '}
                      <strong className="text-slate-900">{rem}</strong>
                    </span>
                  </div>
                );
              })}
          </div>
        </div>
      </div>
      )}

      {/* Sub-Tab: FIFO Cost Layers & Stocktake History */}
      {subTab === 'layers' && (
      <div className="space-y-6">
      <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Layers className="w-4 h-4 text-slate-700" />
            <h3 className="text-sm font-bold text-slate-900">سجل دفعات وتكلفة المخزون</h3>
          </div>
          <span className="text-xs text-slate-500">ترتيب الاستهلاك: الأقدم استلاماً أولاً (معزولة باللون والمقاس)</span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-right text-xs">
            <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
              <tr>
                <th className="px-4 py-3 font-semibold">رقم الدفعة</th>
                <th className="px-4 py-3 font-semibold">موديل الحذاء</th>
                <th className="px-4 py-3 font-semibold">اللون / المقاس</th>
                <th className="px-4 py-3 font-semibold">تاريخ الاستلام</th>
                <th className="px-4 py-3 font-semibold">المصدر</th>
                <th className="px-4 py-3 font-semibold">الأولية</th>
                <th className="px-4 py-3 font-semibold">المتبقية</th>
                <th className="px-4 py-3 font-semibold">تكلفة الزوج (<OmrSymbol />)</th>
                <th className="px-4 py-3 font-semibold">قيمة الطبقة المتبقية</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {branchLayers.map((layer) => {
                const prod = snapshot.products.find((p) => p.id === layer.productId);
                const layerVal = mulOMR(layer.remainingQty, layer.unitCostOMR);
                const depleted = d(layer.remainingQty).isZero();
                return (
                  <tr key={layer.id} className={depleted ? 'opacity-50 bg-slate-50/40' : 'hover:bg-slate-50/70'}>
                    <td className="px-4 py-3 font-mono-num font-semibold text-slate-900">{layer.batchNumber}</td>
                    <td className="px-4 py-3 text-slate-800">{prod?.name ?? layer.productId}</td>
                    <td className="px-4 py-3 text-slate-700">
                      {[layer.color ?? '—', layer.size ? `مقاس ${layer.size}` : '—'].join(' / ')}
                    </td>
                    <td className="px-4 py-3 font-mono-num text-slate-500">{layer.receivedAt.slice(0, 10)}</td>
                    <td className="px-4 py-3 text-slate-600">
                      {layer.sourceType === 'purchase'
                        ? 'شراء'
                        : layer.sourceType === 'stock_receipt'
                        ? 'سند إضافة مخزون'
                        : layer.sourceType === 'transfer_in'
                        ? 'تحويل وارد'
                        : layer.sourceType === 'return'
                        ? 'مرتجع'
                        : layer.sourceType === 'stocktake_gain'
                        ? 'زيادة جرد'
                        : 'رصيد افتتاحي'}
                    </td>
                    <td className="px-4 py-3 font-mono-num text-slate-700">{layer.initialQty}</td>
                    <td className="px-4 py-3 font-mono-num font-semibold text-slate-900">{layer.remainingQty}</td>
                    <td className="px-4 py-3 font-mono-num text-slate-900">{layer.unitCostOMR}</td>
                    <td className="px-4 py-3 font-mono-num font-semibold text-emerald-700">{layerVal} <OmrSymbol /></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {branchStocktakes.length > 0 && (
        <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200">
            <h3 className="text-sm font-bold text-slate-900">سجل الجرد وتسويات المخزون</h3>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-right text-xs">
              <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                <tr>
                  <th className="px-4 py-3 font-semibold">التاريخ</th>
                  <th className="px-4 py-3 font-semibold">موديل الحذاء (اللون / المقاس)</th>
                  <th className="px-4 py-3 font-semibold">الرصيد الدفتري</th>
                  <th className="px-4 py-3 font-semibold">الجرد الفعلي</th>
                  <th className="px-4 py-3 font-semibold">الفرق</th>
                  <th className="px-4 py-3 font-semibold">تكلفة التسوية (<OmrSymbol />)</th>
                  <th className="px-4 py-3 font-semibold">ملاحظات</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {branchStocktakes.map((st) => (
                  <tr key={st.id}>
                    <td className="px-4 py-2.5 font-mono-num text-slate-500">{st.createdAt.slice(0, 16).replace('T', ' ')}</td>
                    <td className="px-4 py-2.5 font-medium text-slate-900">
                      {st.productName}
                      {(st.color || st.size) && (
                        <span className="text-slate-500 font-normal">
                          {' '}
                          ({[st.color, st.size ? `مقاس ${st.size}` : ''].filter(Boolean).join(' / ')})
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-2.5 font-mono-num">{st.bookQty}</td>
                    <td className="px-4 py-2.5 font-mono-num font-semibold">{st.countedQty}</td>
                    <td className={`px-4 py-2.5 font-mono-num font-semibold ${d(st.varianceQty).lt(0) ? 'text-red-700' : 'text-emerald-700'}`}>
                      {st.varianceQty}
                    </td>
                    <td className="px-4 py-2.5 font-mono-num">{st.varianceCostOMR}</td>
                    <td className="px-4 py-2.5 text-slate-600">{st.notes ?? '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
      </div>
      )}

      {galleryProduct && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-2 sm:p-4">
          <div className="w-full max-w-lg max-h-[92dvh] flex flex-col rounded-xl border border-slate-200 bg-white overflow-hidden">
            <div className="flex items-center justify-between gap-2 px-4 py-3 border-b border-slate-200 bg-slate-50 shrink-0">
              <div className="min-w-0">
                <h4 className="text-sm font-bold text-slate-900 truncate">{galleryProduct.name}</h4>
                <div className="text-[11px] font-mono-num text-slate-500">{galleryProduct.sku}</div>
              </div>
              <button
                type="button"
                onClick={() => setGalleryProduct(null)}
                className="p-1 text-slate-500 hover:text-slate-900 shrink-0 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-3.5 sm:p-4 grid grid-cols-2 sm:grid-cols-3 gap-3 flex-1 min-h-0 overflow-y-auto">
              {(galleryProduct.images ?? []).map((src, i) => (
                <div key={i} className="relative rounded-lg border border-slate-200 overflow-hidden aspect-square bg-slate-50">
                  <img src={src} alt={`${galleryProduct.name} ${i + 1}`} className="w-full h-full object-cover" />
                  {i === 0 && (
                    <span className="absolute bottom-1 right-1 rounded bg-slate-900/80 px-1.5 py-0.5 text-[10px] text-white">
                      رئيسية
                    </span>
                  )}
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {barcodeModalProduct && (
        <ProductBarcodePrintModal
          product={barcodeModalProduct}
          variantDrafts={modalVariantDrafts}
          onChangeVariantDrafts={setModalVariantDrafts}
          isCentralAdmin={isCentralAdmin}
          companyName={snapshot.companyProfile?.companyName}
          companyLogoUrl={snapshot.companyProfile?.logoDataUrl}
          onClose={() => setBarcodeModalProduct(null)}
          onSaveBarcodes={handleSaveModalBarcodes}
        />
      )}

      {stockMatrixProduct && (() => {
        const formatCompactQty = (qtyStr: string) => {
          const val = d(qtyStr);
          if (val.isZero()) return '0';
          return val.isInteger() ? val.toFixed(0) : qtyStr;
        };
        const matrix = getProductStockMatrix({
          layers: snapshot.inventoryLayers,
          branchIds: snapshot.branches.map((b) => b.id),
          productId: stockMatrixProduct.id,
          configuredColors: stockMatrixProduct.colors,
          configuredSizes: stockMatrixProduct.sizes,
        });
        const distinctColors = Array.from(
          new Set(matrix.rows.map((r) => r.color).filter(Boolean)),
        );
        const visibleRows = matrix.rows.filter((r) => {
          if (stockMatrixColorFilter !== 'all' && r.color !== stockMatrixColorFilter) return false;
          if (stockMatrixOnlyAvailable && d(r.totalQty).lte(0)) return false;
          return true;
        });

        return (
          <div
            className="fixed inset-0 z-50 bg-slate-900/55 flex items-center justify-center p-2 sm:p-4"
            onClick={() => setStockMatrixProduct(null)}
          >
            <div
              className="w-full max-w-3xl max-h-[92dvh] flex flex-col rounded-xl border border-slate-200 bg-white overflow-hidden shadow-xl"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-start justify-between gap-3 px-4 sm:px-5 py-3.5 border-b border-slate-200 bg-slate-50 shrink-0">
                <div className="min-w-0">
                  <h4 className="text-sm font-bold text-slate-900 truncate">
                    المخزون المتوفر حسب المقاس واللون والفروع — {stockMatrixProduct.name}
                  </h4>
                  <div className="mt-0.5 flex flex-wrap items-center gap-2 text-[11px] text-slate-600">
                    <span className="font-mono-num">SKU: {stockMatrixProduct.sku}</span>
                    <span aria-hidden="true">·</span>
                    <span>
                      إجمالي كل الفروع:{' '}
                      <strong className="font-mono-num text-emerald-700">
                        {formatCompactQty(matrix.grandTotalQty)} {stockMatrixProduct.unit}
                      </strong>
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>
                      القيمة الإجمالية:{' '}
                      <strong className="font-mono-num text-slate-900">{matrix.grandTotalValueOMR} <OmrSymbol /></strong>
                    </span>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setStockMatrixProduct(null)}
                  className="p-1 text-slate-500 hover:text-slate-900 cursor-pointer shrink-0"
                  title="إغلاق"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {/* Filter Toolbar */}
              <div className="px-5 py-2.5 border-b border-slate-200 bg-white flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1">
                  {distinctColors.length > 0 && (
                    <div className="flex flex-wrap items-center gap-1 p-0.5 bg-slate-100 rounded-lg text-[11px]">
                      <button
                        type="button"
                        onClick={() => setStockMatrixColorFilter('all')}
                        className={`px-2.5 py-1 rounded-md font-medium whitespace-nowrap shrink-0 cursor-pointer ${
                          stockMatrixColorFilter === 'all'
                            ? 'bg-white text-slate-900 shadow-xs'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        كل الألوان
                      </button>
                      {distinctColors.map((color) => (
                        <button
                          key={color}
                          type="button"
                          onClick={() => setStockMatrixColorFilter(color)}
                          className={`px-2.5 py-1 rounded-md font-medium whitespace-nowrap shrink-0 cursor-pointer ${
                            stockMatrixColorFilter === color
                              ? 'bg-white text-slate-900 shadow-xs'
                              : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          {color}
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                <div className="flex items-center gap-1 p-0.5 bg-slate-100 rounded-lg text-[11px]">
                  <button
                    type="button"
                    onClick={() => setStockMatrixOnlyAvailable(false)}
                    className={`px-2.5 py-1 rounded-md font-medium whitespace-nowrap shrink-0 cursor-pointer ${
                      !stockMatrixOnlyAvailable
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    عرض الكل ({matrix.rows.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setStockMatrixOnlyAvailable(true)}
                    className={`px-2.5 py-1 rounded-md font-medium whitespace-nowrap shrink-0 cursor-pointer ${
                      stockMatrixOnlyAvailable
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    المتوفر فقط ({matrix.rows.filter((r) => d(r.totalQty).gt(0)).length})
                  </button>
                </div>
              </div>

              {/* Cross-Branch Variant Matrix Table */}
              <div className="flex-1 min-h-0 overflow-y-auto overflow-x-auto">
                <table className="w-full text-right text-xs">
                  <thead className="bg-slate-50 text-slate-600 border-b border-slate-200 sticky top-0 z-10">
                    <tr>
                      <th className="px-4 py-2.5 font-semibold">اللون</th>
                      <th className="px-4 py-2.5 font-semibold">المقاس</th>
                      {snapshot.branches.map((branch) => (
                        <th
                          key={branch.id}
                          className={`px-3 py-2.5 font-semibold whitespace-nowrap ${
                            branch.id === activeBranchId ? 'bg-emerald-50/70 text-emerald-900' : ''
                          }`}
                        >
                          <div>{branch.name}</div>
                          {branch.id === activeBranchId && (
                            <div className="text-[10px] font-normal text-emerald-700">الفرع النشط</div>
                          )}
                        </th>
                      ))}
                      <th className="px-4 py-2.5 font-semibold bg-slate-100/70">إجمالي الفروع</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {visibleRows.map((row) => {
                      const rowAvailable = d(row.totalQty).gt(0);
                      return (
                        <tr
                          key={`${row.color || 'none'}::${row.size || 'none'}`}
                          className={rowAvailable ? 'hover:bg-slate-50/70' : 'opacity-65 hover:bg-slate-50/50'}
                        >
                          <td className="px-4 py-2 font-medium text-slate-900">
                            {row.isUntagged ? 'غير مصنّف باللون/المقاس' : row.color || '—'}
                          </td>
                          <td className="px-4 py-2 font-mono-num text-slate-800">
                            {row.size || '—'}
                          </td>
                          {snapshot.branches.map((branch) => {
                            const qty = row.byBranchQty[branch.id] ?? '0.000';
                            const hasQty = d(qty).gt(0);
                            return (
                              <td
                                key={branch.id}
                                className={`px-3 py-2 font-mono-num ${
                                  branch.id === activeBranchId ? 'bg-emerald-50/30' : ''
                                } ${hasQty ? 'font-semibold text-slate-900' : 'text-slate-300'}`}
                              >
                                {formatCompactQty(qty)}
                              </td>
                            );
                          })}
                          <td
                            className={`px-4 py-2 font-mono-num font-bold bg-slate-50/70 ${
                              rowAvailable ? 'text-emerald-700' : 'text-slate-400'
                            }`}
                          >
                            {formatCompactQty(row.totalQty)}
                          </td>
                        </tr>
                      );
                    })}

                    {visibleRows.length === 0 && (
                      <tr>
                        <td
                          colSpan={3 + snapshot.branches.length}
                          className="px-4 py-8 text-center text-xs text-slate-500"
                        >
                          لا توجد كميات متوفرة مطابقة للتصفية المحددة.
                        </td>
                      </tr>
                    )}
                  </tbody>

                  <tfoot className="bg-slate-50 border-t border-slate-200 text-xs font-semibold text-slate-900">
                    <tr>
                      <td colSpan={2} className="px-4 py-2.5">
                        إجمالي الرصيد بالفرع
                      </td>
                      {snapshot.branches.map((branch) => {
                        const bt = matrix.branchTotals[branch.id];
                        return (
                          <td
                            key={branch.id}
                            className={`px-3 py-2.5 font-mono-num ${
                              branch.id === activeBranchId ? 'bg-emerald-50/50 text-emerald-900' : 'text-slate-900'
                            }`}
                          >
                            <div>{formatCompactQty(bt?.totalQty ?? '0.000')}</div>
                            <div className="text-[10px] font-normal text-slate-500">
                              {bt?.totalValueOMR ?? '0.000'} <OmrSymbol />
                            </div>
                          </td>
                        );
                      })}
                      <td className="px-4 py-2.5 font-mono-num bg-slate-100/80 text-emerald-800">
                        <div>{formatCompactQty(matrix.grandTotalQty)}</div>
                        <div className="text-[10px] font-normal text-slate-600">{matrix.grandTotalValueOMR} <OmrSymbol /></div>
                      </td>
                    </tr>
                  </tfoot>
                </table>
              </div>

              <div className="flex items-center justify-between gap-2 px-5 py-3 border-t border-slate-200 bg-slate-50 text-xs">
                <span className="text-[11px] text-slate-500">
                  يُحسب الرصيد مباشرة من طبقات المخزون المتبقية (FIFO) في كل فرع.
                </span>
                <button
                  type="button"
                  onClick={() => setStockMatrixProduct(null)}
                  className="rounded-lg border border-slate-300 bg-white px-4 py-1.5 font-medium text-slate-700 hover:bg-slate-100 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  إغلاق
                </button>
              </div>
            </div>
          </div>
        );
      })()}
    </div>
  );
};

