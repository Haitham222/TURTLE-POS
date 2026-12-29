import { initializeApp, getApps, getApp } from 'firebase/app';
import {
  createUserWithEmailAndPassword,
  getAuth,
  GoogleAuthProvider,
  inMemoryPersistence,
  setPersistence,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
} from 'firebase/auth';
import { doc, getDocFromServer, initializeFirestore, memoryLocalCache } from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';
import { usernameToAuthEmail } from '../core/authCredentials.ts';
import { COLLECTIONS, SYSTEM_DOCS } from './dbSchema.ts';

const app = getApps().length ? getApp() : initializeApp(firebaseConfig);
const SECONDARY_APP_NAME = 'turtle-user-provision';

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
 * Provisions a Firebase Email/Password account using an isolated in-memory secondary
 * Firebase App so the currently signed-in admin session is never interrupted.
 */
export async function provisionCloudOperatorAuth(
  identifier: string,
  password: string,
): Promise<ProvisionAuthResult> {
  const authEmail = usernameToAuthEmail(identifier);
  if (!authEmail || !password) {
    return { ok: false, authEmail, errorMessage: 'اسم المستخدم أو كلمة المرور غير صالحة' };
  }
  const secondaryApp =
    getApps().find((a) => a.name === SECONDARY_APP_NAME) ??
    initializeApp(firebaseConfig, SECONDARY_APP_NAME);
  const secondaryAuth = getAuth(secondaryApp);

  try {
    await setPersistence(secondaryAuth, inMemoryPersistence);
    await createUserWithEmailAndPassword(secondaryAuth, authEmail, password);
    return { ok: true, authEmail };
  } catch (error) {
    const code = (error as { code?: string })?.code ?? '';
    if (code === 'auth/email-already-in-use') {
      try {
        await signInWithEmailAndPassword(secondaryAuth, authEmail, password);
        return { ok: true, authEmail, alreadyExists: true };
      } catch (verifyErr) {
        const verifyCode = (verifyErr as { code?: string })?.code ?? '';
        if (verifyCode === 'auth/invalid-credential' || verifyCode === 'auth/wrong-password') {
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
          errorCode: verifyCode || code,
          errorMessage:
            'هذا المستخدم موجود بالفعل في Firebase Authentication وتعذر التحقق من تطابق كلمة المرور. يرجى حذفه من Authentication → Users وإعادة حفظه.',
        };
      }
    }
    if (code === 'auth/operation-not-allowed') {
      return {
        ok: false,
        authEmail,
        errorCode: code,
        errorMessage:
          'تم حفظ المستخدم محلياً، لكن الدخول السحابي باسم المستخدم وكلمة المرور يتطلب تفعيل Email/Password في Firebase Console → Authentication → Sign-in method.',
      };
    }
    if (code === 'auth/weak-password') {
      return {
        ok: false,
        authEmail,
        errorCode: code,
        errorMessage: 'كلمة المرور ضعيفة جداً وفق متطلبات الخادم (يجب أن لا تقل عن 6-8 أحرف).',
      };
    }
    if (code === 'auth/invalid-email') {
      return {
        ok: false,
        authEmail,
        errorCode: code,
        errorMessage: 'صيغة اسم المستخدم غير صالحة لإنشاء حساب الدخول السحابي.',
      };
    }
    return {
      ok: false,
      authEmail,
      errorCode: code,
      errorMessage: error instanceof Error ? error.message : 'تعذر إنشاء حساب الدخول السحابي للمستخدم.',
    };
  } finally {
    try {
      await signOut(secondaryAuth);
    } catch {
      // Ignore cleanup errors on secondary in-memory auth
    }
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
