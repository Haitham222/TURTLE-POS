import type { PermissionKey, UserProfile, UserRole } from './types.ts';

export const ROLE_LABELS: Record<UserRole, string> = {
  central_admin: 'مدير نظام',
  branch_manager: 'مدير فرع',
  accountant: 'محاسب',
  cashier: 'موظف مبيعات',
};

export const ROLE_LABELS_EN: Record<UserRole, string> = {
  central_admin: 'System Admin',
  branch_manager: 'Branch Manager',
  accountant: 'Accountant',
  cashier: 'Sales Rep',
};

export type PermissionGroupId =
  | 'pos'
  | 'customers'
  | 'gift_cards'
  | 'inventory'
  | 'treasury'
  | 'accounting'
  | 'vat'
  | 'analytics'
  | 'admin';

export interface PermissionGroupMeta {
  id: PermissionGroupId;
  label: string;
  description: string;
}

export interface PermissionMeta {
  key: PermissionKey;
  label: string;
  description: string;
  group: PermissionGroupId;
  adminOnly?: boolean;
}

export const PERMISSION_GROUPS: PermissionGroupMeta[] = [
  {
    id: 'pos',
    label: 'المبيعات ونقطة البيع (POS)',
    description: 'إصدار الفواتير والمرتجعات والورديات وتخصيص الطباعة',
  },
  {
    id: 'customers',
    label: 'العملاء وذمم المبيعات',
    description: 'إدارة ملفات العملاء وأرقام الهواتف وسجل الفواتير وسندات القبض',
  },
  {
    id: 'gift_cards',
    label: 'بطاقات الإهداء',
    description: 'إصدار بطاقات الإهداء برمز QR وربطها بهاتف العميل والخصم وإدارة الصلاحية والتقارير',
  },
  {
    id: 'inventory',
    label: 'المخزون ودليل المنتجات والباركود',
    description: 'الكتالوج، طباعة ملصقات A4، سندات الإضافة، الجرد، التحويل، وحصص الأوفلاين',
  },
  {
    id: 'treasury',
    label: 'الخزائن والمصاريف والموردون',
    description: 'الخزائن والبنوك، المصروفات التشغيلية، مرفقات المستندات، وسداد الموردين',
  },
  {
    id: 'accounting',
    label: 'المحاسبة والأصول الثابتة',
    description: 'شجرة الحسابات، القيود اليومية، القيود العكسية، والأصول والإهلاك',
  },
  {
    id: 'vat',
    label: 'الضرائب العُمانية (VAT)',
    description: 'إقرار ضريبة القيمة المضافة وقواعد ونسب الضرائب',
  },
  {
    id: 'analytics',
    label: 'التقارير والتحليلات',
    description: 'ربحية الأصناف، تقارير المبيعات والمصاريف، والتصدير إلى Excel و PDF',
  },
  {
    id: 'admin',
    label: 'الفروع وإدارة النظام والمستخدمين',
    description: 'الإحصائيات، الفروع، الاتصال بقاعدة البيانات، وحسابات الموظفين',
  },
];

export const ALL_PERMISSIONS: PermissionMeta[] = [
  // 1. المبيعات ونقطة البيع (POS)
  {
    key: 'pos_sell',
    label: 'إصدار فواتير المبيعات',
    description: 'البيع النقدي وبالبطاقة والآجل والدفع المتعدد ومسح الباركود',
    group: 'pos',
  },
  {
    key: 'pos_returns',
    label: 'إصدار مرتجعات المبيعات',
    description: 'تسجيل المرتجعات وإعادة الكميات إلى طبقات FIFO تلقائياً',
    group: 'pos',
  },
  {
    key: 'pos_edit_invoice',
    label: 'تعديل الفواتير السابقة',
    description: 'تعديل بنود الفاتورة أو الملاحظات وإعادة الترحيل المحاسبي',
    group: 'pos',
  },
  {
    key: 'pos_sell_out_of_stock',
    label: 'البيع بدون توفر مخزون',
    description: 'السماح لموظف محدد ببيع منتجات رصيدها صفر أو أقل من الكمية المطلوبة في الفرع',
    group: 'pos',
  },
  {
    key: 'pos_shifts_manage',
    label: 'إدارة ورديات الكاشير',
    description: 'فتح وإغلاق الوردية وجرد النقدية ومطابقة فروقات الصندوق',
    group: 'pos',
  },
  {
    key: 'pos_receipt_branding',
    label: 'تخصيص شعار وإعدادات الفاتورة',
    description: 'تعديل اسم المنشأة والشعار والرقم الضريبي وتذييل الإيصال',
    group: 'pos',
  },

  // 2. العملاء وذمم المبيعات
  {
    key: 'customers_view',
    label: 'عرض قائمة العملاء وسجل الفواتير',
    description: 'تصفح العملاء والبحث بالاسم أو الهاتف ومراجعة الفواتير السابقة',
    group: 'customers',
  },
  {
    key: 'customers_manage',
    label: 'إضافة وتعديل بيانات العملاء',
    description: 'إضافة عميل جديد من نقطة البيع أو دليل العملاء وتحديث هاتفه',
    group: 'customers',
  },
  {
    key: 'customers_settle',
    label: 'سندات قبض العملاء (AR)',
    description: 'تحصيل المبالغ المستحقة من العملاء وتحديث أرصدة الذمم المدينة',
    group: 'customers',
  },

  // 2b. بطاقات الإهداء
  {
    key: 'gift_cards_view',
    label: 'عرض بطاقات الإهداء وطباعتها PDF',
    description: 'الدخول لتبويب بطاقات الإهداء والبحث بالهاتف أو الكود أو QR ومعاينة وتصدير البطاقة PDF',
    group: 'gift_cards',
  },
  {
    key: 'gift_cards_redeem',
    label: 'البحث وخصم رصيد بطاقات الإهداء',
    description: 'البحث عن بطاقة إهداء نشطة وخصم الرصيد منها مباشرة في المبيعات أو من تبويب البطاقات',
    group: 'gift_cards',
  },
  {
    key: 'gift_cards_manage',
    label: 'إدارة بطاقات الإهداء (إضافة، تمديد، رصيد، إيقاف، حذف)',
    description: 'صلاحية حساسة: إصدار البطاقات وإضافة رصيد وتمديد الصلاحية والإيقاف والتفعيل والحذف (لمدير النظام ومن يخوله فقط)',
    group: 'gift_cards',
    adminOnly: true,
  },
  {
    key: 'gift_cards_reports',
    label: 'تقارير بطاقات الإهداء وتصدير PDF',
    description: 'استخراج تقارير البطاقات النشطة والمستخدمة والمنتهية وتصديرها كملف PDF',
    group: 'gift_cards',
  },

  // 3. المخزون ودليل المنتجات والباركود
  {
    key: 'inventory_view',
    label: 'عرض المنتجات ومصفوفة المخزون',
    description: 'استعراض الكتالوج والصور والمخزون حسب المقاس واللون وطبقات FIFO',
    group: 'inventory',
  },
  {
    key: 'inventory_manage',
    label: 'إضافة وتعديل المنتجات',
    description: 'إنشاء موديلات جديدة وتعديل الأسعار والألوان والمقاسات والصور',
    group: 'inventory',
  },
  {
    key: 'inventory_delete',
    label: 'حذف المنتجات بشكل كامل',
    description: 'إزالة المنتج وطبقات مخزونه وحصصه مع إبقاء القيود التاريخية سليمة',
    group: 'inventory',
  },
  {
    key: 'inventory_barcode_print',
    label: 'إدارة وطباعة ملصقات الباركود (A4)',
    description: 'عرض باركودات المقاسات والألوان وتعديلها وطباعة دفعات على ورق A4',
    group: 'inventory',
  },
  {
    key: 'inventory_stock_receipt',
    label: 'سندات إضافة المخزون بالباركود',
    description: 'إنشاء وحفظ مسودات وتسليم سندات إدخال البضاعة بالعدد والباركود',
    group: 'inventory',
  },
  {
    key: 'inventory_stocktake',
    label: 'الجرد الفعلي بالباركود وتسوية الفروقات',
    description: 'مطابقة الكميات الفعلية مع الدفترية وترحيل فروقات FIFO آلياً',
    group: 'inventory',
  },
  {
    key: 'inventory_transfer',
    label: 'تحويل المخزون بين الفروع',
    description: 'ترحيل كميات بالباركود بين الفروع مع الحفاظ على التكلفة الأصلية',
    group: 'inventory',
  },
  {
    key: 'inventory_quotas_manage',
    label: 'إدارة حصص البيع دون إنترنت',
    description: 'تعديل الحصص المخصصة للفروع للعمل في وضع عدم الاتصال',
    group: 'inventory',
  },

  // 4. الخزائن والمصاريف والموردون
  {
    key: 'treasury_view',
    label: 'عرض الخزائن وسجل المصروفات',
    description: 'متابعة أرصدة الصناديق والحسابات البنكية واستعراض المصاريف المسجلة',
    group: 'treasury',
  },
  {
    key: 'treasury_manage',
    label: 'تسجيل المصروفات وإرفاق المستندات',
    description: 'إضافة مصروف تشغيلي بضريبة المدخلات مع إرفاق صورة أو ملف PDF',
    group: 'treasury',
  },
  {
    key: 'treasury_attachments_view',
    label: 'معاينة وتحميل مرفقات المصاريف',
    description: 'فتح صور الفواتير وملفات PDF المرفقة بالمصروفات وتنزيلها',
    group: 'treasury',
  },
  {
    key: 'suppliers_settle',
    label: 'سندات سداد الموردين (AP)',
    description: 'عرض ذمم الموردين واعتماد سندات الصرف لتسوية المستحقات',
    group: 'treasury',
  },

  // 5. المحاسبة والأصول الثابتة
  {
    key: 'accounting_view',
    label: 'عرض القيود وميزان المراجعة والقوائم',
    description: 'الاطلاع على شجرة الحسابات والقيود اليومية والميزانية والأرباح والخسائر',
    group: 'accounting',
  },
  {
    key: 'accounting_manage',
    label: 'إنشاء قيود عكسية موثقة',
    description: 'عكس القيود المحاسبية لتصحيح الأخطاء دون حذف السجلات التاريخية',
    group: 'accounting',
  },
  {
    key: 'fixed_assets_manage',
    label: 'إدارة الأصول الثابتة والإهلاك',
    description: 'تسجيل الأصول الجديدة واحتساب وترحيل قيد الإهلاك الشهري',
    group: 'accounting',
  },

  // 6. الضرائب العُمانية (VAT)
  {
    key: 'vat_view',
    label: 'عرض إقرار ضريبة القيمة المضافة',
    description: 'مراجعة ضريبة المخرجات والمدخلات وصافي الضريبة المستحقة',
    group: 'vat',
  },
  {
    key: 'vat_manage',
    label: 'إدارة قواعد ونسب الضرائب',
    description: 'إضافة وتعديل وتفعيل أو تعطيل قواعد الضرائب في النظام',
    group: 'vat',
  },

  // 7. التقارير والتحليلات
  {
    key: 'analytics_view',
    label: 'تحليل ربحية الأصناف والورديات',
    description: 'الاطلاع على هوامش الربح وفق FIFO وسجل فروقات ورديات الكاشير',
    group: 'analytics',
  },
  {
    key: 'reports_sales_expenses',
    label: 'تقارير المبيعات والمصاريف التفصيلية',
    description: 'استخراج التقارير الخمسة مع فلاتر الفترة والفرع ونوع المستند والبند',
    group: 'analytics',
  },
  {
    key: 'reports_export',
    label: 'تصدير التقارير (Excel / PDF)',
    description: 'تنزيل التقارير بصيغة مصنف Excel أو طباعة وحفظ PDF منظم',
    group: 'analytics',
  },

  // 8. الفروع وإدارة النظام والمستخدمين
  {
    key: 'home_stats_view',
    label: 'عرض إحصائيات الصفحة الرئيسية',
    description: 'إظهار بطاقات المؤشرات السريعة وملخص الأداء في لوحة البداية',
    group: 'admin',
  },
  {
    key: 'branches_manage',
    label: 'إضافة وإدارة بيانات الفروع',
    description: 'إنشاء فروع جديدة وتحديث بياناتها ومواقعها وأرقامها الضريبية',
    group: 'admin',
  },
  {
    key: 'branches_sync',
    label: 'الاتصال بقاعدة البيانات والمزامنة',
    description: 'إدارة الاتصال والفصل والمزامنة السحابية (متاح لمدير النظام فقط)',
    group: 'admin',
    adminOnly: true,
  },
  {
    key: 'users_manage',
    label: 'إدارة المستخدمين وكلمات المرور والصلاحيات',
    description: 'إنشاء وتعديل وحذف الموظفين وتعيين كلمات المرور وتخصيص الصلاحيات',
    group: 'admin',
    adminOnly: true,
  },
  {
    key: 'users_preview',
    label: 'معاينة جلسة وصلاحيات الموظفين',
    description: 'الدخول المؤقت بواجهة أي موظف للتحقق من الشاشات المتاحة له',
    group: 'admin',
    adminOnly: true,
  },
];

export const DEFAULT_ROLE_PERMISSIONS: Record<UserRole, PermissionKey[]> = {
  central_admin: ALL_PERMISSIONS.map((p) => p.key),
  branch_manager: [
    'pos_sell',
    'pos_returns',
    'pos_edit_invoice',
    'pos_shifts_manage',
    'pos_receipt_branding',
    'customers_view',
    'customers_manage',
    'customers_settle',
    'gift_cards_view',
    'gift_cards_redeem',
    'gift_cards_reports',
    'inventory_view',
    'inventory_manage',
    'inventory_barcode_print',
    'inventory_stock_receipt',
    'inventory_stocktake',
    'inventory_transfer',
    'inventory_quotas_manage',
    'treasury_view',
    'treasury_manage',
    'treasury_attachments_view',
    'suppliers_settle',
    'accounting_view',
    'vat_view',
    'analytics_view',
    'reports_sales_expenses',
    'reports_export',
    'home_stats_view',
  ],
  accountant: [
    'customers_view',
    'customers_settle',
    'gift_cards_view',
    'gift_cards_reports',
    'inventory_view',
    'inventory_stocktake',
    'treasury_view',
    'treasury_manage',
    'treasury_attachments_view',
    'suppliers_settle',
    'accounting_view',
    'accounting_manage',
    'fixed_assets_manage',
    'vat_view',
    'vat_manage',
    'analytics_view',
    'reports_sales_expenses',
    'reports_export',
    'home_stats_view',
  ],
  cashier: [
    'pos_sell',
    'pos_returns',
    'pos_shifts_manage',
    'customers_view',
    'customers_manage',
    'gift_cards_view',
    'gift_cards_redeem',
    'inventory_view',
    'inventory_barcode_print',
    'home_stats_view',
  ],
};

export function getPermissionsByGroup(groupId: PermissionGroupId): PermissionMeta[] {
  return ALL_PERMISSIONS.filter((p) => p.group === groupId);
}

export function getEffectivePermissions(user?: Pick<UserProfile, 'role' | 'permissions'> | null): PermissionKey[] {
  if (!user) return DEFAULT_ROLE_PERMISSIONS.central_admin;
  if (Array.isArray(user.permissions)) {
    return user.permissions;
  }
  return DEFAULT_ROLE_PERMISSIONS[user.role] ?? DEFAULT_ROLE_PERMISSIONS.cashier;
}

export function hasPermission(permissions: PermissionKey[], key: PermissionKey): boolean {
  return permissions.includes(key);
}

export function hasAnyPermission(permissions: PermissionKey[], keys: PermissionKey[]): boolean {
  return keys.some((k) => permissions.includes(k));
}

/**
 * Only the system administrator (central_admin outside preview mode) may view or toggle
 * database connection, disconnection, and cloud sync controls.
 */
export function canManageDatabaseConnection(role: UserRole, isPreviewing = false): boolean {
  return role === 'central_admin' && !isPreviewing;
}

export const PRIMARY_ADMIN_EMAIL = 'almqbali-2006@hotmail.com';

/**
 * Deduplicates and normalizes a user's allowed branch IDs, ensuring the primary
 * branch is always included and removing any unknown branch IDs when provided.
 */
export function normalizeAllowedBranchIds(
  primaryBranchId: string,
  selectedBranchIds?: string[] | null,
  validBranchIds?: string[],
): string[] {
  const validSet = validBranchIds && validBranchIds.length > 0 ? new Set(validBranchIds) : null;
  const result: string[] = [];
  const pushIfValid = (id: string | undefined | null) => {
    const clean = (id ?? '').trim();
    if (!clean) return;
    if (validSet && !validSet.has(clean)) return;
    if (!result.includes(clean)) result.push(clean);
  };

  if (Array.isArray(selectedBranchIds)) {
    for (const id of selectedBranchIds) pushIfValid(id);
  }
  pushIfValid(primaryBranchId);

  if (result.length === 0 && validBranchIds && validBranchIds.length > 0) {
    result.push(validBranchIds[0]);
  }
  return result;
}

/**
 * Returns the branch IDs that a user is allowed to access at any role level.
 * - Primary protected admin always retains access to all branches.
 * - Explicit non-empty `allowedBranchIds` restricts access even for `central_admin` sub-accounts.
 * - Legacy accounts without `allowedBranchIds`: `central_admin` gets all branches; other roles get `[branchId]`.
 */
export function getUserAllowedBranchIds(
  user: Pick<UserProfile, 'role' | 'branchId' | 'allowedBranchIds' | 'email'> | null | undefined,
  allBranchIds: string[],
): string[] {
  if (allBranchIds.length === 0) {
    return user?.branchId ? [user.branchId] : [];
  }
  if (!user) return [...allBranchIds];
  if (user.email && user.email.trim().toLowerCase() === PRIMARY_ADMIN_EMAIL) {
    return [...allBranchIds];
  }

  const validSet = new Set(allBranchIds);
  if (Array.isArray(user.allowedBranchIds) && user.allowedBranchIds.length > 0) {
    const filtered: string[] = [];
    for (const id of user.allowedBranchIds) {
      if (validSet.has(id) && !filtered.includes(id)) {
        filtered.push(id);
      }
    }
    if (filtered.length > 0) {
      return filtered;
    }
  }

  if (user.role === 'central_admin') {
    return [...allBranchIds];
  }

  return validSet.has(user.branchId) ? [user.branchId] : [allBranchIds[0]];
}

export function canUserAccessBranch(
  user: Pick<UserProfile, 'role' | 'branchId' | 'allowedBranchIds' | 'email'> | null | undefined,
  branchId: string,
  allBranchIds: string[],
): boolean {
  return getUserAllowedBranchIds(user, allBranchIds).includes(branchId);
}

/**
 * Generates a deterministic, valid Firestore document ID (^[a-zA-Z0-9_-]+$) from a normalized email
 * so pre-configured user assignments can be looked up directly by the signed-in user without listing /users.
 */
export function emailToAssignmentId(email: string): string {
  const normalized = email.trim().toLowerCase();
  let h1 = 2166136261;
  let h2 = 5381;
  for (let i = 0; i < normalized.length; i++) {
    const code = normalized.charCodeAt(i);
    h1 ^= code;
    h1 = Math.imul(h1, 16777619);
    h2 = (Math.imul(h2, 33) ^ code) >>> 0;
  }
  const slug = normalized.replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 28) || 'user';
  return `assign_${slug}_${(h1 >>> 0).toString(16)}_${h2.toString(16)}`;
}
