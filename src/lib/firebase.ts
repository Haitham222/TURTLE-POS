import { initializeApp, getApps, getApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider, signInWithPopup, signOut } from 'firebase/auth';
import { doc, getDocFromServer, initializeFirestore, memoryLocalCache } from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';
import { COLLECTIONS, SYSTEM_DOCS } from './dbSchema.ts';

const app = getApps().length ? getApp() : initializeApp(firebaseConfig);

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
  errorMessage?: string;
}

export async function signInWithGoogle(): Promise<SignInResult> {
  try {
    await signInWithPopup(auth, googleAuthProvider);
    return { success: true };
  } catch (error) {
    const code = (error as { code?: string })?.code ?? '';
    if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
      return { success: false, cancelled: true };
    }
    if (code === 'auth/popup-blocked') {
      return {
        success: false,
        errorMessage: 'تم حظر نافذة تسجيل الدخول المنبثقة من المتصفح. يرجى السماح بالنوافذ المنبثقة والمحاولة مرة أخرى.',
      };
    }
    return {
      success: false,
      errorMessage: error instanceof Error ? error.message : 'تعذر تسجيل الدخول عبر Google',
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
