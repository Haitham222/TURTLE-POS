import React, { useMemo, useState } from 'react';
import {
  CheckSquare,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  Pencil,
  ShieldCheck,
  Trash2,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import {
  generateSaltHex,
  getUserLoginIdentifier,
  hashPassword,
  isEmailIdentifier,
  isValidUsername,
  MIN_PASSWORD_LENGTH,
  normalizeUsername,
} from '../../core/authCredentials.ts';
import { resolveBranchCurrency } from '../../core/gccCountries.ts';
import {
  ALL_PERMISSIONS,
  DEFAULT_ROLE_PERMISSIONS,
  getEffectivePermissions,
  getPermissionsByGroup,
  getUserAllowedBranchIds,
  normalizeAllowedBranchIds,
  PERMISSION_GROUPS,
  PRIMARY_ADMIN_EMAIL,
  ROLE_LABELS,
  type PermissionGroupId,
} from '../../core/permissions.ts';
import type { PermissionKey, SalesCommissionConfig, UserProfile, UserRole } from '../../core/types.ts';
import type { ERPStateSnapshot } from '../../offline/indexedDbStore.ts';
import { SalesCommissionsAdminPanel } from '../SalesCommissionsAdminPanel.tsx';

interface UsersPermissionsViewProps {
  snapshot: ERPStateSnapshot;
  currentUserId: string;
  currentUserEmail?: string;
  activePreviewUserId: string | null;
  isCentralAdmin: boolean;
  canManageUsers: boolean;
  onSaveUser: (
    user: UserProfile,
    isNew: boolean,
    plainPassword?: string,
  ) => Promise<{
    cloudAuthStatus: 'created' | 'verified' | 'skipped_no_password' | 'offline';
    authEmail?: string;
    authUid?: string;
  } | void>;
  onDeleteUser: (uid: string) => Promise<void>;
  onPreviewUserSession: (user: UserProfile | null) => void;
  onSaveSalesCommissionConfig?: (input: {
    enabled: boolean;
    defaultPercent: string;
    monthlyTargetOMR: string;
    yearlyTargetOMR: string;
    employeeOverrides?: Record<string, string>;
  }) => Promise<SalesCommissionConfig>;
}



export const UsersPermissionsView: React.FC<UsersPermissionsViewProps> = ({
  snapshot,
  currentUserId,
  currentUserEmail,
  activePreviewUserId,
  isCentralAdmin,
  canManageUsers,
  onSaveUser,
  onDeleteUser,
  onPreviewUserSession,
  onSaveSalesCommissionConfig,
}) => {
  const [editingUid, setEditingUid] = useState<string | null>(null);
  const [displayName, setDisplayName] = useState('');
  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const allBranchIds = useMemo(() => snapshot.branches.map((b) => b.id), [snapshot.branches]);
  const [role, setRole] = useState<UserRole>('cashier');
  const [branchId, setBranchId] = useState(snapshot.branches[0]?.id ?? 'branch-muscat');
  const [allowedBranchIds, setAllowedBranchIds] = useState<string[]>([
    snapshot.branches[0]?.id ?? 'branch-muscat',
  ]);
  const [permissions, setPermissions] = useState<PermissionKey[]>(DEFAULT_ROLE_PERMISSIONS.cashier);
  const [active, setActive] = useState(true);

  const [searchQuery, setSearchQuery] = useState('');
  const [roleFilter, setRoleFilter] = useState<'all' | UserRole>('all');
  const [permSearch, setPermSearch] = useState('');
  const [permGroupFilter, setPermGroupFilter] = useState<'all' | PermissionGroupId>('all');
  const [confirmDeleteUid, setConfirmDeleteUid] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const adminAuthorized = isCentralAdmin && canManageUsers;

  const filteredUsers = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return snapshot.users.filter((u) => {
      if (roleFilter !== 'all' && u.role !== roleFilter) return false;
      if (!q) return true;
      return (
        u.displayName.toLowerCase().includes(q) ||
        getUserLoginIdentifier(u).includes(q) ||
        u.email.toLowerCase().includes(q) ||
        ROLE_LABELS[u.role].includes(q)
      );
    });
  }, [snapshot.users, searchQuery, roleFilter]);

  const resetForm = () => {
    const defaultBranchId = snapshot.branches[0]?.id ?? 'branch-muscat';
    setEditingUid(null);
    setDisplayName('');
    setUsername('');
    setEmail('');
    setPassword('');
    setConfirmPassword('');
    setShowPassword(false);
    setRole('cashier');
    setBranchId(defaultBranchId);
    setAllowedBranchIds([defaultBranchId]);
    setPermissions(DEFAULT_ROLE_PERMISSIONS.cashier);
    setActive(true);
  };

  const handleSelectRole = (nextRole: UserRole) => {
    setRole(nextRole);
    if (!editingUid) {
      setPermissions([...DEFAULT_ROLE_PERMISSIONS[nextRole]]);
      if (nextRole === 'central_admin') {
        setAllowedBranchIds([...allBranchIds]);
      } else {
        setAllowedBranchIds((prev) => (prev.length > 0 && prev.includes(branchId) ? prev : [branchId]));
      }
    }
  };

  const editingUser = useMemo(
    () => (editingUid ? snapshot.users.find((u) => u.uid === editingUid) ?? null : null),
    [editingUid, snapshot.users],
  );
  const isEditingProtectedPrimaryAdmin =
    editingUser?.email.toLowerCase() === PRIMARY_ADMIN_EMAIL;

  const handleChangePrimaryBranch = (nextPrimaryId: string) => {
    setBranchId(nextPrimaryId);
    if (isEditingProtectedPrimaryAdmin) {
      setAllowedBranchIds([...allBranchIds]);
      return;
    }
    setAllowedBranchIds((prev) =>
      prev.includes(nextPrimaryId) ? prev : [nextPrimaryId, ...prev],
    );
  };

  const handleToggleAllowedBranch = (targetBranchId: string) => {
    if (isEditingProtectedPrimaryAdmin) return;
    setAllowedBranchIds((prev) => {
      if (prev.includes(targetBranchId)) {
        if (prev.length <= 1) {
          return prev;
        }
        const nextList = prev.filter((id) => id !== targetBranchId);
        if (branchId === targetBranchId && nextList.length > 0) {
          setBranchId(nextList[0]);
        }
        return nextList;
      }
      return [...prev, targetBranchId];
    });
  };

  const togglePermission = (key: PermissionKey) => {
    setPermissions((prev) => (prev.includes(key) ? prev.filter((p) => p !== key) : [...prev, key]));
  };

  const toggleGroupPermissions = (groupId: PermissionGroupId) => {
    const groupKeys = getPermissionsByGroup(groupId).map((p) => p.key);
    const allSelected = groupKeys.every((k) => permissions.includes(k));
    setPermissions((prev) => {
      if (allSelected) {
        return prev.filter((k) => !groupKeys.includes(k));
      }
      return Array.from(new Set([...prev, ...groupKeys]));
    });
  };

  const visiblePermissionGroups = useMemo(() => {
    const q = permSearch.trim().toLowerCase();
    return PERMISSION_GROUPS.filter((g) => permGroupFilter === 'all' || g.id === permGroupFilter)
      .map((g) => {
        const items = getPermissionsByGroup(g.id).filter(
          (p) =>
            !q ||
            p.label.toLowerCase().includes(q) ||
            p.description.toLowerCase().includes(q) ||
            g.label.toLowerCase().includes(q),
        );
        return { ...g, items };
      })
      .filter((g) => g.items.length > 0);
  }, [permSearch, permGroupFilter]);

  const handleStartEdit = (user: UserProfile) => {
    setEditingUid(user.uid);
    setDisplayName(user.displayName);
    setUsername(getUserLoginIdentifier(user));
    setEmail(user.email ?? '');
    setPassword('');
    setConfirmPassword('');
    setShowPassword(false);
    setRole(user.role);
    setBranchId(user.branchId);
    setAllowedBranchIds(getUserAllowedBranchIds(user, allBranchIds));
    setPermissions([...getEffectivePermissions(user)]);
    setActive(user.active);
    setFeedback(null);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);

    if (!adminAuthorized) {
      setFeedback({ type: 'err', text: 'إنشاء وتعديل حسابات المستخدمين وكلمات المرور متاح لمدير النظام فقط' });
      return;
    }

    const cleanName = displayName.trim();
    const cleanUsername = normalizeUsername(username);
    const cleanEmail = isEmailIdentifier(cleanUsername)
      ? cleanUsername
      : normalizeUsername(email);

    if (!cleanName) {
      setFeedback({ type: 'err', text: 'يرجى إدخال الاسم الكامل للمستخدم' });
      return;
    }
    if (!isValidUsername(cleanUsername)) {
      setFeedback({
        type: 'err',
        text: 'يرجى إدخال اسم مستخدم صحيح (3 أحرف على الأقل بحروف/أرقام إنجليزية أو بريد إلكتروني صالح)',
      });
      return;
    }
    if (cleanEmail && !isEmailIdentifier(cleanEmail)) {
      setFeedback({ type: 'err', text: 'صيغة البريد الإلكتروني الاختياري غير صحيحة' });
      return;
    }

    const duplicateUser = snapshot.users.find((u) => {
      if (u.uid === editingUid) return false;
      const existingId = getUserLoginIdentifier(u);
      return (
        existingId === cleanUsername ||
        (cleanEmail && u.email && normalizeUsername(u.email) === cleanEmail)
      );
    });
    if (duplicateUser) {
      setFeedback({ type: 'err', text: `اسم المستخدم "${cleanUsername}" مسجل مسبقاً لمستخدم آخر` });
      return;
    }

    const existing = editingUid ? snapshot.users.find((u) => u.uid === editingUid) : null;
    const isCreating = !existing;

    if (isCreating && password.length < MIN_PASSWORD_LENGTH) {
      setFeedback({
        type: 'err',
        text: `يرجى إدخال كلمة مرور لا تقل عن ${MIN_PASSWORD_LENGTH} أحرف عند إنشاء المستخدم`,
      });
      return;
    }
    if (password.length > 0 && password.length < MIN_PASSWORD_LENGTH) {
      setFeedback({
        type: 'err',
        text: `كلمة المرور الجديدة يجب أن تكون ${MIN_PASSWORD_LENGTH} أحرف على الأقل`,
      });
      return;
    }
    if (password.length > 0 && password !== confirmPassword) {
      setFeedback({ type: 'err', text: 'كلمتا المرور غير متطابقتين' });
      return;
    }

    const isProtectedPrimaryAdmin = existing?.email.toLowerCase() === PRIMARY_ADMIN_EMAIL;
    const nextRole: UserRole = isProtectedPrimaryAdmin ? 'central_admin' : role;
    const nextActive = isProtectedPrimaryAdmin ? true : active;
    const nextPermissions: PermissionKey[] = isProtectedPrimaryAdmin
      ? Array.from(new Set([...permissions, 'users_manage', 'users_preview', 'branches_sync']))
      : permissions;
    const nextAllowedBranchIds = isProtectedPrimaryAdmin
      ? [...allBranchIds]
      : normalizeAllowedBranchIds(branchId, allowedBranchIds, allBranchIds);
    const nextPrimaryBranchId = nextAllowedBranchIds.includes(branchId)
      ? branchId
      : nextAllowedBranchIds[0] ?? branchId;

    setSubmitting(true);
    try {
      let passwordHash = existing?.passwordHash;
      let passwordSalt = existing?.passwordSalt;
      let passwordUpdatedAt = existing?.passwordUpdatedAt;

      if (password.length >= MIN_PASSWORD_LENGTH) {
        passwordSalt = generateSaltHex(16);
        passwordHash = await hashPassword(password, passwordSalt);
        passwordUpdatedAt = new Date().toISOString();
      }

      const userPayload: UserProfile = {
        uid: existing?.uid ?? `usr-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        username: cleanUsername,
        email: cleanEmail,
        ...(passwordHash && passwordSalt ? { passwordHash, passwordSalt, passwordUpdatedAt } : {}),
        displayName: cleanName,
        role: nextRole,
        branchId: nextPrimaryBranchId,
        allowedBranchIds: nextAllowedBranchIds,
        permissions: nextPermissions,
        active: nextActive,
        createdAt: existing?.createdAt ?? new Date().toISOString(),
      };

      const saveResult = await onSaveUser(
        userPayload,
        isCreating,
        password.length >= MIN_PASSWORD_LENGTH ? password : undefined,
      );
      let authNote = '';
      if (saveResult?.cloudAuthStatus === 'created' && saveResult.authEmail) {
        authNote = ` — تم إنشاؤه في Firebase Authentication (${saveResult.authEmail}).`;
      } else if (saveResult?.cloudAuthStatus === 'verified' && saveResult.authEmail) {
        authNote = ` — تم تأكيد وجوده وتطابق كلمة المرور في Firebase Authentication (${saveResult.authEmail}).`;
      } else if (saveResult?.cloudAuthStatus === 'skipped_no_password' && saveResult.authEmail) {
        authNote = ` — تنبيه: لم يُحدَّث حساب Firebase Authentication (${saveResult.authEmail}) لأن خانة كلمة المرور تُركت فارغة.`;
      }
      setFeedback({
        type: 'ok',
        text: (existing
          ? `تم تحديث بيانات وصلاحيات "${cleanName}"${password ? ' وتعيين كلمة المرور الجديدة' : ''}.`
          : `تم إنشاء حساب "${cleanName}" (${cleanUsername}) وتعيين كلمة المرور.`) + authNote,
      });
      resetForm();
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'تعذر حفظ بيانات المستخدم' });
    } finally {
      setSubmitting(false);
    }
  };

  const handleConfirmDelete = async (uid: string) => {
    setFeedback(null);
    try {
      await onDeleteUser(uid);
      if (editingUid === uid) resetForm();
      setConfirmDeleteUid(null);
      setFeedback({ type: 'ok', text: 'تم حذف المستخدم وإزالة صلاحياته بنجاح.' });
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'تعذر حذف المستخدم' });
    }
  };

  return (
    <div className="space-y-6">
      {!adminAuthorized && (
        <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 flex items-center gap-3 text-xs text-amber-900">
          <Lock className="w-4 h-4 shrink-0" />
          <span>
            إدارة المستخدمين وإنشاء أسماء الدخول وكلمات المرور وتعديل الصلاحيات مقتصرة على <strong>مدير النظام</strong> فقط.
          </span>
        </div>
      )}

      {/* Add / Edit User Credentials & Custom Permissions Form (System Admin Only) */}
      {adminAuthorized && (
        <form onSubmit={handleSubmit} className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3">
            <div className="flex items-center gap-2">
              <UserPlus className="w-4 h-4 text-slate-700" />
              <div>
                <h2 className="text-sm font-bold text-slate-900">
                  {editingUid ? 'تعديل المستخدم وكلمة المرور والصلاحيات' : 'إنشاء مستخدم جديد (اسم مستخدم وكلمة مرور)'}
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  ينشئ مدير النظام فقط اسم المستخدم (يمكن أن يكون إيميلاً) وكلمة المرور وصلاحيات كل موظف
                </p>
              </div>
            </div>
            {editingUid && (
              <button
                type="button"
                onClick={resetForm}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
                إلغاء التعديل
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">الاسم الكامل</label>
              <input
                type="text"
                required
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                placeholder="مثال: سالم الحارثي"
                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">
                اسم المستخدم (أو الإيميل)
              </label>
              <input
                type="text"
                required
                dir="ltr"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="salem.pos أو salem@company.om"
                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">
                {editingUid
                  ? `كلمة مرور جديدة (${MIN_PASSWORD_LENGTH} أحرف+ اختياري)`
                  : `كلمة المرور (${MIN_PASSWORD_LENGTH} أحرف+)`}
              </label>
              <div className="relative">
                <input
                  type={showPassword ? 'text' : 'password'}
                  required={!editingUid}
                  minLength={MIN_PASSWORD_LENGTH}
                  autoComplete="new-password"
                  dir="ltr"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder={editingUid ? 'اتركها فارغة للإبقاء على الحالية' : '••••••••'}
                  className="w-full rounded-lg border border-slate-200 bg-white pl-8 pr-3 py-2 text-xs text-slate-900"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((v) => !v)}
                  className="absolute left-2 top-2 text-slate-400 hover:text-slate-700 cursor-pointer"
                  aria-label={showPassword ? 'إخفاء كلمة المرور' : 'إظهار كلمة المرور'}
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">تأكيد كلمة المرور</label>
              <input
                type={showPassword ? 'text' : 'password'}
                required={!editingUid || password.length > 0}
                minLength={password.length > 0 ? MIN_PASSWORD_LENGTH : undefined}
                autoComplete="new-password"
                dir="ltr"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder={editingUid ? 'عند تغيير كلمة المرور' : '••••••••'}
                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            {!isEmailIdentifier(username) && (
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">
                  البريد الإلكتروني للدخول (أي إيميل — اختياري)
                </label>
                <input
                  type="email"
                  dir="ltr"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="user@gmail.com أو employee@company.om"
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900"
                />
              </div>
            )}

            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">الدور الوظيفي</label>
              <select
                value={role}
                onChange={(e) => handleSelectRole(e.target.value as UserRole)}
                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900"
              >
                <option value="cashier">موظف مبيعات</option>
                <option value="accountant">محاسب</option>
                <option value="branch_manager">مدير فرع</option>
                <option value="central_admin">مدير نظام</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">الفرع الأساسي (الافتراضي)</label>
              <select
                value={branchId}
                onChange={(e) => handleChangePrimaryBranch(e.target.value)}
                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900"
              >
                {snapshot.branches.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name} ({b.code})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">حالة الحساب</label>
              <select
                value={active ? 'active' : 'inactive'}
                onChange={(e) => setActive(e.target.value === 'active')}
                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900"
              >
                <option value="active">نشط (مصرح بالدخول)</option>
                <option value="inactive">موقوف مؤقتاً</option>
              </select>
            </div>
          </div>

          {/* Multi-Branch Access Permissions (All Roles) */}
          <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs font-bold text-slate-800">
                الفروع المصرح للموظف بالوصول إليها (
                <span className="font-mono-num">{isEditingProtectedPrimaryAdmin ? snapshot.branches.length : allowedBranchIds.length}</span>{' '}
                من <span className="font-mono-num">{snapshot.branches.length}</span>)
                <span className="font-normal text-slate-500 mr-2">
                  · ينطبق على جميع الأدوار والمستويات الوظيفية
                </span>
              </div>
              {isEditingProtectedPrimaryAdmin ? (
                <span className="inline-flex items-center gap-1 rounded border border-amber-200 bg-amber-50 px-2 py-0.5 text-[11px] font-medium text-amber-800">
                  <Lock className="w-3 h-3" />
                  مدير النظام الرئيسي يمتلك صلاحية جميع الفروع دائماً
                </span>
              ) : (
                <div className="flex flex-wrap items-center gap-2 text-[11px]">
                  <button
                    type="button"
                    onClick={() => setAllowedBranchIds([...allBranchIds])}
                    className="rounded border border-slate-300 bg-white px-2.5 py-1 text-slate-700 hover:bg-slate-50 cursor-pointer whitespace-nowrap"
                  >
                    تحديد جميع الفروع
                  </button>
                  <button
                    type="button"
                    onClick={() => setAllowedBranchIds([branchId])}
                    className="rounded border border-slate-300 bg-white px-2.5 py-1 text-slate-700 hover:bg-slate-50 cursor-pointer whitespace-nowrap"
                  >
                    الفرع الأساسي فقط
                  </button>
                </div>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
              {snapshot.branches.map((b) => {
                const bc = resolveBranchCurrency(b, snapshot.currencies);
                const checked = isEditingProtectedPrimaryAdmin || allowedBranchIds.includes(b.id);
                const isPrimary = b.id === branchId;
                const isOnlyChecked = checked && allowedBranchIds.length <= 1 && !isEditingProtectedPrimaryAdmin;
                return (
                  <label
                    key={b.id}
                    className={`flex items-center gap-2.5 rounded-lg border px-3 py-2 text-xs transition-colors select-none ${
                      isEditingProtectedPrimaryAdmin || isOnlyChecked ? 'cursor-not-allowed opacity-85' : 'cursor-pointer'
                    } ${
                      checked
                        ? 'border-emerald-300 bg-emerald-50/60 text-slate-900'
                        : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      disabled={isEditingProtectedPrimaryAdmin || isOnlyChecked}
                      onChange={() => handleToggleAllowedBranch(b.id)}
                      className="accent-emerald-600 rounded border-slate-300 shrink-0"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5 font-semibold text-slate-900">
                        <span className="truncate">{b.name}</span>
                        {isPrimary && (
                          <span className="rounded bg-slate-900 px-1.5 py-0.5 text-[10px] font-medium text-white">
                            أساسي
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] text-slate-500 font-mono-num">
                        {b.code} · {bc.currencyCode}
                        {!b.isActive && <span className="text-amber-700 mr-1">(غير نشط)</span>}
                      </div>
                    </div>
                  </label>
                );
              })}
            </div>
          </div>

          {/* Granular Permission Matrix Grouped by System Specialty */}
          <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-xs font-bold text-slate-800">
                <CheckSquare className="w-4 h-4 text-emerald-700" />
                <span>
                  تخصيص الصلاحيات حسب الاختصاص (
                  <span className="font-mono-num">{permissions.length}</span> من{' '}
                  <span className="font-mono-num">{ALL_PERMISSIONS.length}</span>)
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-2 text-[11px]">
                <button
                  type="button"
                  onClick={() => setPermissions([...DEFAULT_ROLE_PERMISSIONS[role]])}
                  className="rounded border border-slate-300 bg-white px-2.5 py-1 text-slate-700 hover:bg-slate-50 cursor-pointer whitespace-nowrap"
                >
                  تطبيق افتراضي «{ROLE_LABELS[role]}»
                </button>
                <button
                  type="button"
                  onClick={() => setPermissions(ALL_PERMISSIONS.map((p) => p.key))}
                  className="rounded border border-slate-300 bg-white px-2.5 py-1 text-slate-700 hover:bg-slate-50 cursor-pointer whitespace-nowrap"
                >
                  تحديد الكل
                </button>
                <button
                  type="button"
                  onClick={() => setPermissions([])}
                  className="rounded border border-slate-300 bg-white px-2.5 py-1 text-slate-700 hover:bg-slate-50 cursor-pointer whitespace-nowrap"
                >
                  إلغاء الكل
                </button>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <input
                type="text"
                value={permSearch}
                onChange={(e) => setPermSearch(e.target.value)}
                placeholder="بحث داخل الصلاحيات (باركود، مرتجع، PDF، إهلاك...)..."
                className="flex-1 min-w-0 w-full sm:w-auto sm:min-w-[220px] rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-900"
              />
              <div className="flex flex-wrap items-center gap-1 p-0.5 bg-slate-200/70 rounded-lg text-[11px]">
                <button
                  type="button"
                  onClick={() => setPermGroupFilter('all')}
                  className={`px-2 py-1 rounded-md font-medium whitespace-nowrap cursor-pointer ${
                    permGroupFilter === 'all' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  الكل ({PERMISSION_GROUPS.length})
                </button>
                {PERMISSION_GROUPS.map((g) => (
                  <button
                    key={g.id}
                    type="button"
                    onClick={() => setPermGroupFilter(g.id)}
                    className={`px-2 py-1 rounded-md font-medium whitespace-nowrap cursor-pointer ${
                      permGroupFilter === g.id ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {g.label.split(' ')[0]}
                  </button>
                ))}
              </div>
            </div>

            {visiblePermissionGroups.length === 0 ? (
              <div className="rounded-lg border border-slate-200 bg-white p-5 text-center text-xs text-slate-500">
                لا توجد صلاحيات مطابقة لكلمة البحث المحددة.
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {visiblePermissionGroups.map((group) => {
                  const fullGroupKeys = getPermissionsByGroup(group.id).map((p) => p.key);
                  const selectedInGroup = fullGroupKeys.filter((k) => permissions.includes(k)).length;
                  const allGroupSelected = selectedInGroup === fullGroupKeys.length && fullGroupKeys.length > 0;

                  return (
                    <div key={group.id} className="rounded-lg border border-slate-200 bg-white p-3.5 space-y-2.5">
                      <div className="flex items-start justify-between gap-2 border-b border-slate-100 pb-2">
                        <div className="min-w-0">
                          <div className="text-xs font-bold text-slate-900">{group.label}</div>
                          <div className="text-[11px] text-slate-500 mt-0.5">{group.description}</div>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <span className="text-[11px] font-mono-num font-semibold text-slate-600" dir="ltr">
                            {selectedInGroup}/{fullGroupKeys.length}
                          </span>
                          <button
                            type="button"
                            onClick={() => toggleGroupPermissions(group.id)}
                            className="rounded border border-slate-200 bg-slate-50 px-2 py-0.5 text-[10px] font-semibold text-slate-700 hover:bg-slate-100 whitespace-nowrap cursor-pointer"
                          >
                            {allGroupSelected ? 'إلغاء المجموعة' : 'تحديد المجموعة'}
                          </button>
                        </div>
                      </div>

                      <div className="space-y-2">
                        {group.items.map((perm) => {
                          const checked = permissions.includes(perm.key);
                          return (
                            <label
                              key={perm.key}
                              className={`flex items-start gap-2.5 rounded-md border px-2.5 py-2 cursor-pointer select-none transition-colors ${
                                checked
                                  ? 'border-emerald-200 bg-emerald-50/40 text-slate-900'
                                  : 'border-slate-100 hover:bg-slate-50 text-slate-700'
                              }`}
                            >
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() => togglePermission(perm.key)}
                                className="mt-0.5 accent-emerald-600 rounded border-slate-300 shrink-0"
                              />
                              <div className="min-w-0 flex-1">
                                <div className="flex flex-wrap items-center gap-1.5 text-xs font-semibold text-slate-900 leading-snug">
                                  <span>{perm.label}</span>
                                  {perm.adminOnly && (
                                    <span className="text-[10px] font-medium text-amber-800 bg-amber-50 border border-amber-200 rounded px-1.5 py-0.5">
                                      مدير النظام فقط
                                    </span>
                                  )}
                                </div>
                                <div className="text-[11px] text-slate-500 mt-0.5 leading-snug">
                                  {perm.description}
                                </div>
                              </div>
                            </label>
                          );
                        })}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {feedback && (
            <div
              className={`rounded-lg border px-3.5 py-2.5 text-xs font-medium ${
                feedback.type === 'ok'
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                  : 'border-red-200 bg-red-50 text-red-800'
              }`}
            >
              {feedback.text}
            </div>
          )}

          <div className="flex items-center justify-end gap-2">
            <button
              type="submit"
              disabled={submitting}
              className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-5 py-2.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
            >
              <ShieldCheck className="w-4 h-4" />
              {submitting ? 'جاري التشفير والحفظ...' : editingUid ? 'حفظ تعديلات الحساب والصلاحيات' : 'إنشاء المستخدم وحفظ الصلاحيات'}
            </button>
          </div>
        </form>
      )}

      {/* Users Directory Table */}
      <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Users className="w-4 h-4 text-slate-700" />
            <h3 className="text-sm font-bold text-slate-900">دليل المستخدمين والصلاحيات</h3>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="بحث بالاسم أو اسم المستخدم..."
              className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs text-slate-900 focus:bg-white"
            />
            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg text-xs">
              {(['all', 'cashier', 'accountant', 'branch_manager', 'central_admin'] as const).map((rf) => (
                <button
                  key={rf}
                  type="button"
                  onClick={() => setRoleFilter(rf)}
                  className={`px-2.5 py-1 rounded-md font-medium whitespace-nowrap shrink-0 cursor-pointer ${
                    roleFilter === rf ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {rf === 'all' ? 'الكل' : ROLE_LABELS[rf]}
                </button>
              ))}
            </div>
          </div>
        </div>

        {filteredUsers.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-500">لا يوجد مستخدمون مطابقون للبحث المحدد.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-right text-xs">
              <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                <tr>
                  <th className="px-4 py-3 font-semibold">المستخدم / اسم الدخول</th>
                  <th className="px-4 py-3 font-semibold">كلمة المرور</th>
                  <th className="px-4 py-3 font-semibold">الدور الوظيفي</th>
                  <th className="px-4 py-3 font-semibold">الفروع المصرحة</th>
                  <th className="px-4 py-3 font-semibold">الصلاحيات الممنوحة</th>
                  <th className="px-4 py-3 font-semibold">الحالة</th>
                  <th className="px-4 py-3 font-semibold">إجراءات</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredUsers.map((u) => {
                  const effPerms = getEffectivePermissions(u);
                  const uAllowedIds = getUserAllowedBranchIds(u, allBranchIds);
                  const hasAllBranches =
                    snapshot.branches.length > 1 && uAllowedIds.length === snapshot.branches.length;
                  const loginIdentifier = getUserLoginIdentifier(u);
                  const hasPassword = Boolean(u.passwordHash && u.passwordSalt);
                  const isProtectedAdmin =
                    u.email.toLowerCase() === PRIMARY_ADMIN_EMAIL ||
                    u.uid === currentUserId ||
                    (currentUserEmail && u.email.toLowerCase() === currentUserEmail.toLowerCase());
                  const isPreviewingThis = activePreviewUserId === u.uid;

                  return (
                    <tr key={u.uid} className={`hover:bg-slate-50/70 ${isPreviewingThis ? 'bg-emerald-50/50' : ''}`}>
                      <td className="px-4 py-3">
                        <div className="font-semibold text-slate-900">{u.displayName}</div>
                        <div className="text-[11px] font-mono-num text-slate-500" dir="ltr">
                          {loginIdentifier || '—'}
                        </div>
                        {u.email && u.username && u.email.toLowerCase() !== u.username.toLowerCase() && (
                          <div className="text-[10px] font-mono-num text-slate-400" dir="ltr">
                            {u.email}
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        {hasPassword ? (
                          <span className="inline-flex items-center gap-1 text-emerald-700 font-medium">
                            <KeyRound className="w-3 h-3" />
                            مُعيّنة
                          </span>
                        ) : (
                          <span className="text-amber-700 font-medium">غير مُعيّنة</span>
                        )}
                      </td>
                      <td className="px-4 py-3 font-medium text-slate-800">{ROLE_LABELS[u.role]}</td>
                      <td className="px-4 py-3 text-slate-600 max-w-[200px]">
                        {hasAllBranches ? (
                          <span className="inline-flex items-center rounded border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-800">
                            جميع الفروع ({uAllowedIds.length})
                          </span>
                        ) : (
                          <div className="flex flex-wrap gap-1">
                            {uAllowedIds.map((bid) => {
                              const br = snapshot.branches.find((b) => b.id === bid);
                              if (!br) return null;
                              const isPrimary = bid === u.branchId;
                              return (
                                <span
                                  key={bid}
                                  className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] font-medium ${
                                    isPrimary
                                      ? 'border-slate-300 bg-slate-100 text-slate-900 font-semibold'
                                      : 'border-slate-200 bg-white text-slate-600'
                                  }`}
                                  title={isPrimary ? 'الفرع الأساسي' : 'فرع إضافي مصرح به'}
                                >
                                  {br.name}
                                </span>
                              );
                            })}
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3 text-slate-600 max-w-xs">
                        <div className="font-semibold text-slate-800 font-mono-num">
                          {effPerms.length} / {ALL_PERMISSIONS.length} صلاحية
                        </div>
                        <div className="text-[11px] text-slate-500 mt-0.5 leading-snug">
                          {effPerms.length === 0
                            ? 'بدون صلاحيات'
                            : PERMISSION_GROUPS.map((g) => {
                                const total = getPermissionsByGroup(g.id).length;
                                const count = getPermissionsByGroup(g.id).filter((p) => effPerms.includes(p.key)).length;
                                return count > 0 ? `${g.label.split(' ')[0]} (${count}/${total})` : null;
                              })
                                .filter(Boolean)
                                .slice(0, 4)
                                .join(' · ')}
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <span className={`font-semibold ${u.active ? 'text-emerald-700' : 'text-red-700'}`}>
                          {u.active ? 'نشط' : 'موقوف'}
                        </span>
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex flex-wrap items-center gap-2.5">
                          {adminAuthorized && (
                            <button
                              type="button"
                              onClick={() => handleStartEdit(u)}
                              className="inline-flex items-center gap-1 text-slate-700 hover:text-slate-950 font-medium cursor-pointer"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                              تعديل
                            </button>
                          )}

                          {adminAuthorized && (
                            <button
                              type="button"
                              onClick={() => onPreviewUserSession(isPreviewingThis ? null : u)}
                              className={`inline-flex items-center gap-1 font-medium cursor-pointer ${
                                isPreviewingThis ? 'text-amber-700 hover:text-amber-900' : 'text-emerald-700 hover:text-emerald-900'
                              }`}
                              title="تطبيق صلاحيات هذا المستخدم لمعاينة الواجهة المتاحة له"
                            >
                              <Eye className="w-3.5 h-3.5" />
                              {isPreviewingThis ? 'إنهاء المعاينة' : 'معاينة'}
                            </button>
                          )}

                          {adminAuthorized && !isProtectedAdmin && (
                            confirmDeleteUid === u.uid ? (
                              <span className="inline-flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => handleConfirmDelete(u.uid)}
                                  className="rounded bg-red-600 px-2 py-0.5 text-[11px] font-semibold text-white hover:bg-red-700 cursor-pointer"
                                >
                                  تأكيد الحذف
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteUid(null)}
                                  className="text-[11px] text-slate-600 hover:text-slate-900 cursor-pointer"
                                >
                                  إلغاء
                                </button>
                              </span>
                            ) : (
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteUid(u.uid)}
                                className="inline-flex items-center gap-1 text-red-700 hover:text-red-900 font-medium cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                                حذف
                              </button>
                            )
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <SalesCommissionsAdminPanel
        snapshot={snapshot}
        isCentralAdmin={adminAuthorized}
        onSaveSalesCommissionConfig={onSaveSalesCommissionConfig}
      />
    </div>
  );
};
