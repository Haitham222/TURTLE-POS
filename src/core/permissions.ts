import type { PermissionKey, SalesChannel, UserProfile, UserRole } from './types.ts';

export interface SalesChannelMeta {
  channel: SalesChannel;
  permissionKey: PermissionKey;
  label: string;
}

export const SALES_CHANNEL_META: SalesChannelMeta[] = [
  { channel: 'pos', permissionKey: 'pos_channel_pos', label: 'نقطة البيع (POS)' },
  { channel: 'direct', permissionKey: 'pos_channel_direct', label: 'مبيعات مباشرة' },
  { channel: 'delivery', permissionKey: 'pos_channel_delivery', label: 'شحن وتوصيل' },
  { channel: 'online', permissionKey: 'pos_channel_online', label: 'المتجر الإلكتروني' },
  { channel: 'wholesale', permissionKey: 'pos_channel_wholesale', label: 'مبيعات جملة' },
  { channel: 'social', permissionKey: 'pos_channel_social', label: 'وسائل التواصل' },
];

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
    label: 'المبيعات ونقاط البيع',
    description: 'الفواتير والمرتجعات ونقاط البيع وتصميم الإيصال',
  },
  {
    id: 'customers',
    label: 'العملاء',
    description: 'بيانات العملاء وأرقام الهواتف والفواتير وسندات القبض',
  },
  {
    id: 'gift_cards',
    label: 'بطاقات الهدايا',
    description: 'إصدار البطاقات وربطها برقم الهاتف والخصم والتقارير',
  },
  {
    id: 'inventory',
    label: 'المخزون والمنتجات',
    description: 'المنتجات والباركود وإضافة البضاعة والجرد والتحويل بين الفروع',
  },
  {
    id: 'treasury',
    label: 'المصروفات والصندوق',
    description: 'الصناديق والبنوك والمصروفات والمرفقات وحسابات الموردين',
  },
  {
    id: 'accounting',
    label: 'الحسابات والأصول',
    description: 'دليل الحسابات والقيود وتصحيحها والأصول',
  },
  {
    id: 'vat',
    label: 'الضرائب',
    description: 'تقرير الضريبة ونسب الضريبة',
  },
  {
    id: 'analytics',
    label: 'التقارير',
    description: 'الأرباح وتقارير المبيعات والمصاريف والتصدير',
  },
  {
    id: 'admin',
    label: 'الفروع والمستخدمون',
    description: 'الرئيسية والفروع والمزامنة وحسابات الموظفين',
  },
];

export const ALL_PERMISSIONS: PermissionMeta[] = [
  // 1. المبيعات ونقطة البيع (POS)
  {
    key: 'pos_sell',
    label: 'إصدار فواتير المبيعات',
    description: 'البيع النقدي وبالبطاقة والدفع المتعدد ومسح الباركود',
    group: 'pos',
  },
  {
    key: 'pos_returns',
    label: 'عمل مرتجعات',
    description: 'إرجاع المنتجات وإعادتها للمخزون تلقائياً',
    group: 'pos',
  },
  {
    key: 'pos_edit_invoice',
    label: 'تعديل الفواتير',
    description: 'تعديل بنود الفاتورة أو الملاحظات',
    group: 'pos',
  },
  {
    key: 'pos_sell_out_of_stock',
    label: 'البيع عند نفاد الكمية',
    description: 'السماح بالبيع حتى لو كان رصيد المنتج صفر',
    group: 'pos',
  },
  {
    key: 'pos_shifts_manage',
    label: 'فتح وإغلاق نقاط البيع',
    description: 'بدء التشغيل وإغلاق الصندوق ومراجعة النقدية',
    group: 'pos',
  },
  {
    key: 'pos_receipt_branding',
    label: 'إعدادات الفاتورة والشعار',
    description: 'تعديل اسم المتجر والشعار والرقم الضريبي وتذييل الإيصال',
    group: 'pos',
  },
  {
    key: 'pos_channel_pos',
    label: 'قناة البيع: نقطة البيع (POS)',
    description: 'إظهار واختيار قناة نقطة البيع (POS) عند إصدار أو تعديل الفواتير',
    group: 'pos',
  },
  {
    key: 'pos_channel_direct',
    label: 'قناة البيع: مبيعات مباشرة',
    description: 'إظهار واختيار قناة المبيعات المباشرة عند إصدار أو تعديل الفواتير',
    group: 'pos',
  },
  {
    key: 'pos_channel_delivery',
    label: 'قناة البيع: شحن وتوصيل',
    description: 'إظهار واختيار قناة الشحن والتوصيل عند إصدار أو تعديل الفواتير',
    group: 'pos',
  },
  {
    key: 'pos_channel_online',
    label: 'قناة البيع: المتجر الإلكتروني',
    description: 'إظهار واختيار قناة المتجر الإلكتروني عند إصدار أو تعديل الفواتير',
    group: 'pos',
  },
  {
    key: 'pos_channel_wholesale',
    label: 'قناة البيع: مبيعات جملة',
    description: 'إظهار واختيار قناة مبيعات الجملة عند إصدار أو تعديل الفواتير',
    group: 'pos',
  },
  {
    key: 'pos_channel_social',
    label: 'قناة البيع: وسائل التواصل',
    description: 'إظهار واختيار قناة وسائل التواصل عند إصدار أو تعديل الفواتير',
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
    label: 'تحصيل مبالغ العملاء',
    description: 'استلام المبالغ المستحقة من العملاء وتحديث أرصدتهم',
    group: 'customers',
  },
  {
    key: 'customers_export',
    label: 'تصدير قائمة العملاء (Excel)',
    description: 'تصدير قائمة العملاء وبياناتهم إلى ملف Excel',
    group: 'customers',
  },
  {
    key: 'customers_import',
    label: 'استيراد قائمة العملاء (Excel)',
    description: 'رفع ملف Excel لإضافة أو تحديث قائمة العملاء دفعة واحدة',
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
    label: 'عرض المنتجات والمخزون',
    description: 'تصفح المنتجات والصور والكميات حسب المقاس واللون',
    group: 'inventory',
  },
  {
    key: 'inventory_manage',
    label: 'إضافة وتعديل المنتجات',
    description: 'إضافة منتجات جديدة وتعديل الأسعار والألوان والمقاسات والصور',
    group: 'inventory',
  },
  {
    key: 'inventory_delete',
    label: 'حذف المنتجات',
    description: 'حذف المنتج وكمياته مع بقاء الفواتير السابقة سليمة',
    group: 'inventory',
  },
  {
    key: 'inventory_barcode_print',
    label: 'طباعة الباركود (A4)',
    description: 'عرض باركود المقاسات والألوان وطباعتها على ورق A4',
    group: 'inventory',
  },
  {
    key: 'inventory_stock_receipt',
    label: 'إضافة بضاعة للمخزون',
    description: 'تسجيل إدخال البضاعة الجديدة باستخدام الباركود',
    group: 'inventory',
  },
  {
    key: 'inventory_stocktake',
    label: 'جرد المخزون',
    description: 'مطابقة الكميات الفعلية وتعديل الفروقات تلقائياً',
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
    label: 'دفع مستحقات الموردين',
    description: 'عرض حسابات الموردين وتسجيل الدفعات المسددة لهم',
    group: 'treasury',
  },

  // 5. الحسابات والأصول
  {
    key: 'accounting_view',
    label: 'عرض القيود والأرصدة والتقارير المالية',
    description: 'الاطلاع على الحسابات والقيود والأرباح والميزانية',
    group: 'accounting',
  },
  {
    key: 'accounting_manage',
    label: 'تصحيح القيود',
    description: 'عكس القيود لتصحيح الأخطاء دون حذف السجلات السابقة',
    group: 'accounting',
  },
  {
    key: 'fixed_assets_manage',
    label: 'إدارة الأصول',
    description: 'تسجيل الأصول وحساب استهلاكها الشهري',
    group: 'accounting',
  },

  // 6. الضرائب
  {
    key: 'vat_view',
    label: 'عرض تقرير الضريبة',
    description: 'مراجعة الضريبة المحصلة والمدفوعة والصافي المستحق',
    group: 'vat',
  },
  {
    key: 'vat_manage',
    label: 'تعديل نسب الضريبة',
    description: 'إضافة وتعديل وتفعيل نسب الضريبة في النظام',
    group: 'vat',
  },

  // 7. التقارير
  {
    key: 'analytics_view',
    label: 'تقارير الأرباح ونقاط البيع',
    description: 'الاطلاع على أرباح المنتجات وسجل نقاط البيع وفروقات الصندوق',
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
    'pos_channel_pos',
    'pos_channel_direct',
    'pos_channel_delivery',
    'pos_channel_online',
    'pos_channel_wholesale',
    'pos_channel_social',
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
    'pos_channel_pos',
    'pos_channel_direct',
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

export function getAllowedSalesChannels(permissions: PermissionKey[]): SalesChannel[] {
  return SALES_CHANNEL_META.filter((m) => permissions.includes(m.permissionKey)).map((m) => m.channel);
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
