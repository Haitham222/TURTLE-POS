import { d, minDecimal, mulOMR, subOMR, sumOMR, toOMR, toQty } from './decimal.ts';
import type { FIFOConsumptionAllocation, InventoryLayer } from './types.ts';

export interface FIFOConsumptionResult {
  updatedLayers: InventoryLayer[];
  allocations: FIFOConsumptionAllocation[];
  totalCostOMR: string;
  shortfallQty: string;
}

function matchesVariant(layer: InventoryLayer, color?: string, size?: string): boolean {
  if (color && layer.color && layer.color !== color) return false;
  if (size && layer.size && layer.size !== size) return false;
  // If searching for a specific color/size, prefer layers explicitly matching that variant when any exist
  return true;
}

function filterVariantLayers(
  layers: InventoryLayer[],
  branchId: string,
  productId: string,
  color?: string,
  size?: string,
  requirePositiveRemaining = true,
): InventoryLayer[] {
  const base = layers.filter(
    (l) =>
      l.branchId === branchId &&
      l.productId === productId &&
      (!requirePositiveRemaining || d(l.remainingQty).gt(0)),
  );
  if (!color && !size) return base;

  const exactMatches = base.filter(
    (l) => (!color || l.color === color) && (!size || l.size === size),
  );
  if (exactMatches.length > 0) return exactMatches;

  // Allow generic layers without color/size only if no variant-tagged layers exist for this branch+product
  const hasAnyTagged = layers.some(
    (l) => l.branchId === branchId && l.productId === productId && Boolean(l.color || l.size),
  );
  if (!hasAnyTagged) {
    return base.filter((l) => matchesVariant(l, color, size));
  }
  return [];
}

/**
 * Pure FIFO (First In, First Out) inventory consumption for a single branch (and optional shoe color/size).
 * Strictly prohibits weighted average; never consumes stock from other branches.
 */
export function consumeFIFO(
  allLayers: InventoryLayer[],
  branchId: string,
  productId: string,
  quantityNeeded: string,
  options: { allowShortfallOnSyncConflict?: boolean; color?: string; size?: string } = {},
): FIFOConsumptionResult {
  const needed = d(quantityNeeded);
  if (needed.lte(0)) {
    throw new Error('Consumption quantity must be positive');
  }

  // Filter strictly to this branch & product (& variant if tagged) with remainingQty > 0
  const branchProductLayers = filterVariantLayers(
    allLayers,
    branchId,
    productId,
    options.color,
    options.size,
    true,
  ).sort((a, b) => {
    const timeCmp = a.receivedAt.localeCompare(b.receivedAt);
    if (timeCmp !== 0) return timeCmp;
    const createdCmp = a.createdAt.localeCompare(b.createdAt);
    if (createdCmp !== 0) return createdCmp;
    return a.id.localeCompare(b.id);
  });

  let remainingToConsume = needed;
  const allocations: FIFOConsumptionAllocation[] = [];
  const modifiedById = new Map<string, InventoryLayer>();

  for (const layer of branchProductLayers) {
    if (remainingToConsume.lte(0)) break;

    const avail = d(layer.remainingQty);
    const take = minDecimal(avail, remainingToConsume);
    const takeDec = d(take);

    if (takeDec.gt(0)) {
      const newRemaining = subOMR(avail, takeDec);
      const lineCostOMR = mulOMR(takeDec, layer.unitCostOMR);
      allocations.push({
        layerId: layer.id,
        batchNumber: layer.batchNumber,
        qtyConsumed: toQty(takeDec),
        unitCostOMR: toOMR(layer.unitCostOMR),
        lineCostOMR,
      });

      modifiedById.set(layer.id, {
        ...layer,
        remainingQty: newRemaining,
      });

      remainingToConsume = remainingToConsume.minus(takeDec);
    }
  }

  const shortfallQty = toQty(remainingToConsume);
  if (d(shortfallQty).gt(0) && !options.allowShortfallOnSyncConflict) {
    const variantLabel =
      options.color || options.size
        ? ` (${[options.color, options.size].filter(Boolean).join(' / ')})`
        : '';
    throw new Error(
      `الرصيد المتاح في الفرع غير كافٍ للصنف${variantLabel} (العجز: ${shortfallQty}) — لا يُسمح بالاعتماد على أرصدة الفروع الأخرى`,
    );
  }

  const updatedLayers = allLayers.map((l) => modifiedById.get(l.id) ?? l);
  const totalCostOMR = sumOMR(allocations.map((a) => a.lineCostOMR));

  return {
    updatedLayers,
    allocations,
    totalCostOMR,
    shortfallQty,
  };
}

/**
 * Creates a brand-new independent FIFO cost layer upon purchase or opening balance.
 */
export function createInventoryLayer(params: {
  id: string;
  branchId: string;
  productId: string;
  color?: string;
  size?: string;
  batchNumber: string;
  receivedAt: string;
  unitCostOMR: string;
  originalUnitCostOMR?: string;
  quantity: string;
  sourceType: InventoryLayer['sourceType'];
  sourceDocId: string;
  createdAt?: string;
}): InventoryLayer {
  if (d(params.quantity).lte(0)) {
    throw new Error('Layer quantity must be positive');
  }
  if (d(params.unitCostOMR).lt(0)) {
    throw new Error('Layer unit cost cannot be negative');
  }

  const qtyStr = toQty(params.quantity);
  const costStr = toOMR(params.unitCostOMR);
  const origCostStr = toOMR(params.originalUnitCostOMR ?? params.unitCostOMR);

  return {
    id: params.id,
    branchId: params.branchId,
    productId: params.productId,
    ...(params.color ? { color: params.color } : {}),
    ...(params.size ? { size: params.size } : {}),
    batchNumber: params.batchNumber,
    receivedAt: params.receivedAt,
    unitCostOMR: costStr,
    originalUnitCostOMR: origCostStr,
    initialQty: qtyStr,
    remainingQty: qtyStr,
    sourceType: params.sourceType,
    sourceDocId: params.sourceDocId,
    createdAt: params.createdAt ?? params.receivedAt,
  };
}

/**
 * Inter-branch FIFO transfer: consumes oldest layers in source branch and
 * creates destination layers preserving exact originalUnitCostOMR per batch and color/size.
 */
export function transferBetweenBranchesFIFO(params: {
  allLayers: InventoryLayer[];
  fromBranchId: string;
  toBranchId: string;
  productId: string;
  color?: string;
  size?: string;
  quantity: string;
  transferId: string;
  timestamp: string;
}): {
  updatedLayers: InventoryLayer[];
  newDestLayers: InventoryLayer[];
  allocations: FIFOConsumptionAllocation[];
  totalCostOMR: string;
} {
  if (params.fromBranchId === params.toBranchId) {
    throw new Error('Source and destination branches must be different');
  }

  const consumed = consumeFIFO(
    params.allLayers,
    params.fromBranchId,
    params.productId,
    params.quantity,
    { color: params.color, size: params.size },
  );

  const newDestLayers: InventoryLayer[] = consumed.allocations.map((alloc, idx) => {
    const srcLayer = params.allLayers.find((l) => l.id === alloc.layerId);
    return createInventoryLayer({
      id: `${params.transferId}-tr-${idx + 1}`,
      branchId: params.toBranchId,
      productId: params.productId,
      color: params.color ?? srcLayer?.color,
      size: params.size ?? srcLayer?.size,
      batchNumber: `TR-${alloc.batchNumber}`,
      receivedAt: params.timestamp,
      unitCostOMR: alloc.unitCostOMR,
      originalUnitCostOMR: alloc.unitCostOMR, // Strictly preserves original cost
      quantity: alloc.qtyConsumed,
      sourceType: 'transfer_in',
      sourceDocId: params.transferId,
      createdAt: params.timestamp,
    });
  });

  return {
    updatedLayers: [...consumed.updatedLayers, ...newDestLayers],
    newDestLayers,
    allocations: consumed.allocations,
    totalCostOMR: consumed.totalCostOMR,
  };
}

/**
 * Sale Return FIFO restoration: restores returned units at the exact original
 * transaction cost layers when originalAllocations are available.
 */
export function restoreReturnLayersFIFO(params: {
  allLayers: InventoryLayer[];
  branchId: string;
  productId: string;
  color?: string;
  size?: string;
  quantityToReturn: string;
  returnId: string;
  timestamp: string;
  originalAllocations?: FIFOConsumptionAllocation[];
  fallbackUnitCostOMR?: string;
}): {
  updatedLayers: InventoryLayer[];
  restoredLayers: InventoryLayer[];
  restoredCostOMR: string;
} {
  let remaining = d(params.quantityToReturn);
  if (remaining.lte(0)) {
    throw new Error('Return quantity must be positive');
  }

  const restoredLayers: InventoryLayer[] = [];
  const costs: string[] = [];

  if (params.originalAllocations && params.originalAllocations.length > 0) {
    for (let i = 0; i < params.originalAllocations.length; i++) {
      if (remaining.lte(0)) break;
      const alloc = params.originalAllocations[i];
      const restoreQty = minDecimal(alloc.qtyConsumed, remaining);
      if (d(restoreQty).gt(0)) {
        const layer = createInventoryLayer({
          id: `${params.returnId}-ret-${i + 1}`,
          branchId: params.branchId,
          productId: params.productId,
          color: params.color,
          size: params.size,
          batchNumber: `RET-${alloc.batchNumber}`,
          receivedAt: params.timestamp,
          unitCostOMR: alloc.unitCostOMR,
          originalUnitCostOMR: alloc.unitCostOMR,
          quantity: restoreQty,
          sourceType: 'return',
          sourceDocId: params.returnId,
          createdAt: params.timestamp,
        });
        restoredLayers.push(layer);
        costs.push(mulOMR(restoreQty, alloc.unitCostOMR));
        remaining = remaining.minus(d(restoreQty));
      }
    }
  }

  if (remaining.gt(0)) {
    const unitCost = toOMR(params.fallbackUnitCostOMR ?? '0.000');
    const qtyStr = toQty(remaining);
    const layer = createInventoryLayer({
      id: `${params.returnId}-ret-fb`,
      branchId: params.branchId,
      productId: params.productId,
      color: params.color,
      size: params.size,
      batchNumber: `RET-FB`,
      receivedAt: params.timestamp,
      unitCostOMR: unitCost,
      originalUnitCostOMR: unitCost,
      quantity: qtyStr,
      sourceType: 'return',
      sourceDocId: params.returnId,
      createdAt: params.timestamp,
    });
    restoredLayers.push(layer);
    costs.push(mulOMR(qtyStr, unitCost));
  }

  return {
    updatedLayers: [...params.allLayers, ...restoredLayers],
    restoredLayers,
    restoredCostOMR: sumOMR(costs),
  };
}

/** Calculates branch-isolated stock quantity and FIFO valuation for a product (optionally filtered by shoe color & size) */
export function getBranchProductStock(
  layers: InventoryLayer[],
  branchId: string,
  productId: string,
  color?: string,
  size?: string,
): { totalQty: string; totalValueOMR: string } {
  const matching = filterVariantLayers(layers, branchId, productId, color, size, true);
  const totalQty = toQty(matching.reduce((acc, l) => acc.plus(d(l.remainingQty)), d(0)));
  const totalValueOMR = sumOMR(matching.map((l) => mulOMR(l.remainingQty, l.unitCostOMR)));
  return { totalQty, totalValueOMR };
}

export interface ProductStockVariantRow {
  color: string;
  size: string;
  isUntagged: boolean;
  byBranchQty: Record<string, string>;
  totalQty: string;
}

export interface ProductStockMatrix {
  rows: ProductStockVariantRow[];
  branchTotals: Record<string, { totalQty: string; totalValueOMR: string }>;
  grandTotalQty: string;
  grandTotalValueOMR: string;
}

/**
 * Computes exact per-(color, size) stock across all branches for a single product.
 * Sums each positive inventory layer once so totals always reconcile across branches.
 */
export function getProductStockMatrix(params: {
  layers: InventoryLayer[];
  branchIds: string[];
  productId: string;
  configuredColors?: string[];
  configuredSizes?: string[];
}): ProductStockMatrix {
  const { layers, branchIds, productId, configuredColors = [], configuredSizes = [] } = params;
  const positiveLayers = layers.filter(
    (l) => l.productId === productId && d(l.remainingQty).gt(0),
  );

  const branchTotals: Record<string, { totalQty: string; totalValueOMR: string }> = {};
  for (const bId of branchIds) {
    const bLayers = positiveLayers.filter((l) => l.branchId === bId);
    branchTotals[bId] = {
      totalQty: toQty(bLayers.reduce((acc, l) => acc.plus(d(l.remainingQty)), d(0))),
      totalValueOMR: sumOMR(bLayers.map((l) => mulOMR(l.remainingQty, l.unitCostOMR))),
    };
  }

  const grandTotalQty = toQty(positiveLayers.reduce((acc, l) => acc.plus(d(l.remainingQty)), d(0)));
  const grandTotalValueOMR = sumOMR(positiveLayers.map((l) => mulOMR(l.remainingQty, l.unitCostOMR)));

  // Collect ordered colors & sizes from configuration + any extra values on positive layers
  const allColors = Array.from(
    new Set([
      ...configuredColors.map((c) => c.trim()).filter(Boolean),
      ...positiveLayers.map((l) => l.color?.trim() ?? '').filter(Boolean),
    ]),
  );
  const allSizes = Array.from(
    new Set([
      ...configuredSizes.map((s) => s.trim()).filter(Boolean),
      ...positiveLayers.map((l) => l.size?.trim() ?? '').filter(Boolean),
    ]),
  );

  // Aggregate exact layer quantities per (color, size, branchId)
  const bucket = new Map<string, Map<string, ReturnType<typeof d>>>();
  const extraPartialPairs = new Set<string>();

  for (const l of positiveLayers) {
    const c = l.color?.trim() ?? '';
    const s = l.size?.trim() ?? '';
    const pairKey = `${c}::${s}`;
    if (!c || !s) {
      extraPartialPairs.add(pairKey);
    }
    let branchMap = bucket.get(pairKey);
    if (!branchMap) {
      branchMap = new Map();
      bucket.set(pairKey, branchMap);
    }
    const prev = branchMap.get(l.branchId) ?? d(0);
    branchMap.set(l.branchId, prev.plus(d(l.remainingQty)));
  }

  const buildRow = (color: string, size: string, isUntagged: boolean): ProductStockVariantRow => {
    const branchMap = bucket.get(`${color}::${size}`);
    const byBranchQty: Record<string, string> = {};
    let rowTotal = d(0);
    for (const bId of branchIds) {
      const qDec = branchMap?.get(bId) ?? d(0);
      byBranchQty[bId] = toQty(qDec);
      rowTotal = rowTotal.plus(qDec);
    }
    return {
      color,
      size,
      isUntagged,
      byBranchQty,
      totalQty: toQty(rowTotal),
    };
  };

  const rows: ProductStockVariantRow[] = [];

  if (allColors.length > 0 && allSizes.length > 0) {
    for (const color of allColors) {
      for (const size of allSizes) {
        rows.push(buildRow(color, size, false));
      }
    }
  } else if (allColors.length > 0) {
    for (const color of allColors) {
      rows.push(buildRow(color, '', false));
    }
  } else if (allSizes.length > 0) {
    for (const size of allSizes) {
      rows.push(buildRow('', size, false));
    }
  }

  // Append any untagged/partially-tagged positive stock rows so nothing is hidden
  for (const pairKey of extraPartialPairs) {
    const [c, s] = pairKey.split('::');
    const alreadyListed = rows.some((r) => r.color === c && r.size === s);
    if (!alreadyListed) {
      rows.push(buildRow(c, s, !c && !s));
    }
  }

  return {
    rows,
    branchTotals,
    grandTotalQty,
    grandTotalValueOMR,
  };
}

