import { initializeApp, getApps, getApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
} from 'firebase/auth';
import { doc, getDocFromServer, initializeFirestore, memoryLocalCache } from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';
import { usernameToAuthEmail } from '../core/authCredentials.ts';
import { COLLECTIONS, SYSTEM_DOCS } from './dbSchema.ts';

const app = getApps().length ? getApp() : initializeApp(firebaseConfig);
const IDENTITY_TOOLKIT_BASE = 'https://identitytoolkit.googleapis.com/v1/accounts';

export const db = initializeFirestore(
  app,
  {
    localCache: memoryLocalCache(),
    experimentalAutoDetectLongPolling: true,
    experimentalLongPollingOptions: {
      timeoutSeconds: 20,
    },
  },
  firebaseConfig.firestoreDatabaseId,
);

export const auth = getAuth(app);
export const googleAuthProvider = new GoogleAuthProvider();

export interface SignInResult {
  success: boolean;
  cancelled?: boolean;
  errorCode?: string;
  errorMessage?: string;
}

export interface ProvisionAuthResult {
  ok: boolean;
  authEmail: string;
  authUid?: string;
  alreadyExists?: boolean;
  errorCode?: string;
  errorMessage?: string;
}

export async function signInWithGoogle(): Promise<SignInResult> {
  try {
    await signInWithPopup(auth, googleAuthProvider);
    return { success: true };
  } catch (error) {
    const code = (error as { code?: string })?.code ?? '';
    if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
      return { success: false, cancelled: true, errorCode: code };
    }
    if (code === 'auth/popup-blocked') {
      return {
        success: false,
        errorCode: code,
        errorMessage: 'تم حظر نافذة تسجيل الدخول المنبثقة من المتصفح. يرجى السماح بالنوافذ المنبثقة والمحاولة مرة أخرى.',
      };
    }
    return {
      success: false,
      errorCode: code,
      errorMessage: error instanceof Error ? error.message : 'تعذر تسجيل الدخول عبر Google',
    };
  }
}

export async function signInWithUsernamePassword(
  identifier: string,
  password: string,
): Promise<SignInResult> {
  const authEmail = usernameToAuthEmail(identifier);
  if (!authEmail || !password) {
    return { success: false, errorMessage: 'يرجى إدخال اسم المستخدم وكلمة المرور' };
  }
  try {
    await signInWithEmailAndPassword(auth, authEmail, password);
    return { success: true };
  } catch (error) {
    const code = (error as { code?: string })?.code ?? '';
    if (code === 'auth/operation-not-allowed') {
      return {
        success: false,
        errorCode: code,
        errorMessage:
          'الدخول باسم المستخدم وكلمة المرور غير مفعّل بعد في Firebase. يرجى تفعيل مزود Email/Password من لوحة Firebase Console → Authentication → Sign-in method.',
      };
    }
    if (code === 'auth/too-many-requests') {
      return {
        success: false,
        errorCode: code,
        errorMessage: 'محاولات دخول متكررة. يرجى الانتظار قليلاً والمحاولة مرة أخرى.',
      };
    }
    if (code === 'auth/network-request-failed') {
      return {
        success: false,
        errorCode: code,
        errorMessage: 'تعذر الاتصال بخادم المصادقة. تحقق من اتصال الإنترنت.',
      };
    }
    if (
      code === 'auth/invalid-credential' ||
      code === 'auth/wrong-password' ||
      code === 'auth/user-not-found' ||
      code === 'auth/invalid-email'
    ) {
      return {
        success: false,
        errorCode: code,
        errorMessage: 'اسم المستخدم أو كلمة المرور غير صحيحة',
      };
    }
    return {
      success: false,
      errorCode: code,
      errorMessage: 'اسم المستخدم أو كلمة المرور غير صحيحة',
    };
  }
}

/**
 * Provisions a Firebase Email/Password account directly via Identity Toolkit REST API
 * so the currently signed-in admin session and browser auth storage are never modified.
 */
export async function provisionCloudOperatorAuth(
  identifier: string,
  password: string,
): Promise<ProvisionAuthResult> {
  const authEmail = usernameToAuthEmail(identifier);
  if (!authEmail || !password) {
    return { ok: false, authEmail, errorMessage: 'اسم المستخدم أو كلمة المرور غير صالحة' };
  }

  const apiKey = encodeURIComponent(firebaseConfig.apiKey);

  try {
    const signUpResp = await fetch(`${IDENTITY_TOOLKIT_BASE}:signUp?key=${apiKey}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: authEmail,
        password,
        returnSecureToken: true,
      }),
    });

    const signUpJson = (await signUpResp.json().catch(() => ({}))) as {
      localId?: string;
      email?: string;
      error?: { message?: string };
    };

    if (signUpResp.ok) {
      if (!signUpJson.localId) {
        return {
          ok: false,
          authEmail,
          errorCode: 'missing-uid',
          errorMessage: `استجاب Firebase دون إنشاء معرّف للمستخدم (${authEmail}). يرجى إضافته يدوياً من Firebase Console → Authentication → Users.`,
        };
      }
      return { ok: true, authEmail: signUpJson.email || authEmail, authUid: signUpJson.localId };
    }

    const rawMsg = signUpJson.error?.message ?? '';
    const errCode = rawMsg.split(':')[0].trim();

    if (errCode === 'EMAIL_EXISTS') {
      const verifyResp = await fetch(`${IDENTITY_TOOLKIT_BASE}:signInWithPassword?key=${apiKey}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: authEmail,
          password,
          returnSecureToken: true,
        }),
      });
      const verifyJson = (await verifyResp.json().catch(() => ({}))) as {
        localId?: string;
        email?: string;
        error?: { message?: string };
      };
      if (verifyResp.ok && verifyJson.localId) {
        return {
          ok: true,
          authEmail: verifyJson.email || authEmail,
          authUid: verifyJson.localId,
          alreadyExists: true,
        };
      }
      const verifyCode = (verifyJson.error?.message ?? '').split(':')[0].trim();
      if (verifyCode === 'INVALID_LOGIN_CREDENTIALS' || verifyCode === 'INVALID_PASSWORD') {
        return {
          ok: false,
          authEmail,
          errorCode: 'auth/password-mismatch',
          errorMessage: `هذا المستخدم (${authEmail}) مسجّل بالفعل في Firebase Authentication بكلمة مرور مختلفة. لتحديث كلمة المرور احذف الحساب من Firebase Console → Authentication → Users ثم أعد حفظه هنا بكلمة المرور الجديدة.`,
        };
      }
      return {
        ok: false,
        authEmail,
        errorCode: verifyCode || errCode,
        errorMessage: `هذا المستخدم (${authEmail}) موجود بالفعل في Firebase Authentication وتعذر التحقق من تطابق كلمة المرور (${verifyCode || errCode}).`,
      };
    }

    if (errCode === 'ADMIN_ONLY_OPERATION') {
      return {
        ok: false,
        authEmail,
        errorCode: 'auth/admin-restricted-operation',
        errorMessage: `إعدادات Firebase تمنع إنشاء المستخدمين من المتصفح (ADMIN_ONLY_OPERATION). أضف المستخدم يدوياً من Firebase Console → Authentication → Users → Add user بالبريد (${authEmail}) ونفس كلمة المرور، أو فعّل "Enable create (sign-up)" من Authentication → Settings → User actions.`,
      };
    }

    if (errCode === 'OPERATION_NOT_ALLOWED') {
      return {
        ok: false,
        authEmail,
        errorCode: 'auth/operation-not-allowed',
        errorMessage:
          'الدخول السحابي باسم المستخدم وكلمة المرور يتطلب تفعيل Email/Password في Firebase Console → Authentication → Sign-in method.',
      };
    }

    if (errCode === 'WEAK_PASSWORD') {
      return {
        ok: false,
        authEmail,
        errorCode: 'auth/weak-password',
        errorMessage: 'كلمة المرور ضعيفة جداً وفق متطلبات الخادم (يجب أن لا تقل عن 6-8 أحرف).',
      };
    }

    if (errCode === 'INVALID_EMAIL') {
      return {
        ok: false,
        authEmail,
        errorCode: 'auth/invalid-email',
        errorMessage: 'صيغة اسم المستخدم غير صالحة لإنشاء حساب الدخول السحابي.',
      };
    }

    return {
      ok: false,
      authEmail,
      errorCode: errCode || 'unknown',
      errorMessage: `تعذر إنشاء حساب الدخول السحابي في Firebase (${rawMsg || signUpResp.status}).`,
    };
  } catch (error) {
    return {
      ok: false,
      authEmail,
      errorCode: 'network',
      errorMessage:
        error instanceof Error
          ? `تعذر الاتصال بخادم المصادقة لإنشاء الحساب: ${error.message}`
          : 'تعذر الاتصال بخادم المصادقة لإنشاء الحساب.',
    };
  }
}

export async function logOut(): Promise<void> {
  try {
    await signOut(auth);
  } catch {
    // Ignore sign-out errors if already signed out
  }
}

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null,
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

let inFlightConnectionTest: Promise<boolean> | null = null;
let lastConnectionCheckAt = 0;
let lastConnectionCheckOk = false;
const CONNECTION_OK_COOLDOWN_MS = 15_000;
const CONNECTION_FAIL_COOLDOWN_MS = 3_000;

export function isFirestoreUnavailableError(error: unknown): boolean {
  const code = (error as { code?: string })?.code ?? '';
  if (code === 'unavailable' || code === 'deadline-exceeded') {
    return true;
  }
  const msg = error instanceof Error ? error.message : String(error ?? '');
  return (
    msg.includes('the client is offline') ||
    msg.includes('Could not reach Cloud Firestore backend') ||
    msg.includes('[code=unavailable]') ||
    msg.includes('code=unavailable')
  );
}

const CONNECTION_TIMEOUT_MS = 5_000;

function raceWithTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error('code=unavailable timeout'));
    }, timeoutMs);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

export async function testFirestoreConnection(force = false): Promise<boolean> {
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return false;
  }
  const now = Date.now();
  const cooldown = lastConnectionCheckOk ? CONNECTION_OK_COOLDOWN_MS : CONNECTION_FAIL_COOLDOWN_MS;
  if (!force && now - lastConnectionCheckAt < cooldown) {
    return lastConnectionCheckOk;
  }
  if (inFlightConnectionTest) {
    return inFlightConnectionTest;
  }

  inFlightConnectionTest = (async () => {
    const maxAttempts = force ? 2 : 1;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      try {
        await raceWithTimeout(
          getDocFromServer(doc(db, COLLECTIONS.test, SYSTEM_DOCS.connectionProbe)),
          CONNECTION_TIMEOUT_MS,
        );
        lastConnectionCheckAt = Date.now();
        lastConnectionCheckOk = true;
        return true;
      } catch (error) {
        const code = (error as { code?: string })?.code ?? '';
        // If Firestore responded with permission-denied or not-found, the backend IS reachable.
        if (code === 'permission-denied' || code === 'not-found') {
          lastConnectionCheckAt = Date.now();
          lastConnectionCheckOk = true;
          return true;
        }
        if (attempt < maxAttempts && isFirestoreUnavailableError(error)) {
          await new Promise((resolve) => setTimeout(resolve, 600));
          continue;
        }
        lastConnectionCheckAt = Date.now();
        lastConnectionCheckOk = false;
        if (isFirestoreUnavailableError(error)) {
          console.warn('Firestore operating in offline cache mode.');
        }
        return false;
      }
    }
    return false;
  })().finally(() => {
    inFlightConnectionTest = null;
  });

  return inFlightConnectionTest;
}
