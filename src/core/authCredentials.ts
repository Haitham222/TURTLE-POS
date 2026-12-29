import type { UserProfile } from './types.ts';

export const PBKDF2_ITERATIONS = 600_000;
const LEGACY_PBKDF2_ITERATIONS = 100_000;
const MIN_ALLOWED_ITERATIONS = 100_000;
const MAX_ALLOWED_ITERATIONS = 2_000_000;
export const MIN_PASSWORD_LENGTH = 8;
const PASSWORD_HASH_PREFIX = 'pbkdf2$';
const HEX_SHA256_PATTERN = /^[0-9a-f]{64}$/i;
const USERNAME_PATTERN = /^[a-zA-Z0-9._@-]{3,120}$/;
export const INTERNAL_AUTH_DOMAIN = 'turtle-erp.app';

export function normalizeUsername(value: string): string {
  return value.trim().toLowerCase();
}

export function isEmailIdentifier(value: string): boolean {
  const norm = normalizeUsername(value);
  return norm.includes('@') && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(norm);
}

export function isValidUsername(value: string): boolean {
  const norm = normalizeUsername(value);
  if (norm.length < 3 || norm.length > 120) return false;
  if (norm.includes('@')) {
    return isEmailIdentifier(norm);
  }
  return USERNAME_PATTERN.test(norm);
}

export function usernameToAuthEmail(identifier: string): string {
  const norm = normalizeUsername(identifier);
  if (!norm) return '';
  if (norm.includes('@')) return norm;
  return `${norm}@${INTERNAL_AUTH_DOMAIN}`;
}

export function isInternalAuthEmail(email: string): boolean {
  return normalizeUsername(email).endsWith(`@${INTERNAL_AUTH_DOMAIN}`);
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

function hexToBytes(hex: string): Uint8Array<ArrayBuffer> {
  const clean = hex.trim();
  const len = Math.floor(clean.length / 2);
  const buffer = new ArrayBuffer(len);
  const out = new Uint8Array(buffer);
  for (let i = 0; i < len; i++) {
    out[i] = Number.parseInt(clean.slice(i * 2, i * 2 + 2), 16) || 0;
  }
  return out;
}

export function generateSaltHex(byteLength = 16): string {
  const buffer = new ArrayBuffer(byteLength);
  const bytes = new Uint8Array(buffer);
  globalThis.crypto.getRandomValues(bytes);
  return bytesToHex(bytes);
}

function parseStoredPasswordHash(
  stored: string,
): { iterations: number; digestHex: string } | null {
  const trimmed = stored.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith(PASSWORD_HASH_PREFIX)) {
    const parts = trimmed.split('$');
    if (parts.length !== 3) return null;
    const iterations = Number.parseInt(parts[1], 10);
    const digestHex = parts[2].toLowerCase();
    if (
      !Number.isInteger(iterations) ||
      iterations < MIN_ALLOWED_ITERATIONS ||
      iterations > MAX_ALLOWED_ITERATIONS ||
      !HEX_SHA256_PATTERN.test(digestHex)
    ) {
      return null;
    }
    return { iterations, digestHex };
  }
  if (HEX_SHA256_PATTERN.test(trimmed)) {
    return { iterations: LEGACY_PBKDF2_ITERATIONS, digestHex: trimmed.toLowerCase() };
  }
  return null;
}

async function derivePbkdf2Hex(
  password: string,
  saltHex: string,
  iterations: number,
): Promise<string> {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) {
    throw new Error('واجهة التشفير الآمنة غير متوفرة في هذا المتصفح');
  }
  const encoder = new TextEncoder();
  const keyMaterial = await subtle.importKey(
    'raw',
    encoder.encode(password),
    { name: 'PBKDF2' },
    false,
    ['deriveBits'],
  );
  const derivedBits = await subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt: hexToBytes(saltHex),
      iterations,
      hash: 'SHA-256',
    },
    keyMaterial,
    256,
  );
  return bytesToHex(new Uint8Array(derivedBits));
}

export async function hashPassword(
  password: string,
  saltHex: string,
  iterations = PBKDF2_ITERATIONS,
): Promise<string> {
  const digestHex = await derivePbkdf2Hex(password, saltHex, iterations);
  return `${PASSWORD_HASH_PREFIX}${iterations}$${digestHex}`;
}

export function needsPasswordRehash(storedHash: string): boolean {
  const parsed = parseStoredPasswordHash(storedHash);
  return parsed !== null && parsed.iterations < PBKDF2_ITERATIONS;
}

function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

export async function verifyPassword(
  password: string,
  saltHex: string,
  expectedHashHex: string,
): Promise<boolean> {
  if (!password || !saltHex || !expectedHashHex) return false;
  const parsed = parseStoredPasswordHash(expectedHashHex);
  if (!parsed) return false;
  const computed = await derivePbkdf2Hex(password, saltHex, parsed.iterations);
  return constantTimeEqual(computed, parsed.digestHex);
}

export function getUserLoginIdentifier(user: Pick<UserProfile, 'username' | 'email'>): string {
  return (user.username?.trim() || user.email?.trim() || '').toLowerCase();
}

export function getAssignmentKey(user: Pick<UserProfile, 'username' | 'email'>): string {
  return (user.email?.trim() || user.username?.trim() || '').toLowerCase();
}

export function findUserByIdentifier(users: UserProfile[], identifier: string): UserProfile | undefined {
  const norm = normalizeUsername(identifier);
  if (!norm) return undefined;
  return users.find(
    (u) =>
      normalizeUsername(u.username ?? '') === norm ||
      (u.email ? normalizeUsername(u.email) === norm : false),
  );
}

export async function authenticateOperator(
  users: UserProfile[],
  identifier: string,
  password: string,
): Promise<{ ok: true; user: UserProfile } | { ok: false; error: string }> {
  const normId = normalizeUsername(identifier);
  if (!normId || !password) {
    return { ok: false, error: 'يرجى إدخال اسم المستخدم وكلمة المرور' };
  }
  const user = findUserByIdentifier(users, normId);
  if (!user) {
    return { ok: false, error: 'اسم المستخدم أو كلمة المرور غير صحيحة' };
  }
  if (!user.active) {
    return { ok: false, error: 'هذا الحساب موقوف حالياً من قبل مدير النظام' };
  }
  if (!user.passwordHash || !user.passwordSalt) {
    return {
      ok: false,
      error: 'لم يتم تعيين كلمة مرور لهذا المستخدم بعد — يرجى مراجعة مدير النظام',
    };
  }
  const valid = await verifyPassword(password, user.passwordSalt, user.passwordHash);
  if (!valid) {
    return { ok: false, error: 'اسم المستخدم أو كلمة المرور غير صحيحة' };
  }
  return { ok: true, user };
}

export function isSessionAuthorized(params: {
  hasGoogleUser: boolean;
  hasActiveOperator: boolean;
  sessionLocked: boolean;
  accountDisabled: boolean;
}): boolean {
  if (params.sessionLocked || params.accountDisabled) return false;
  return params.hasGoogleUser || params.hasActiveOperator;
}

