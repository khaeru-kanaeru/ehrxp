import { initializeApp } from 'firebase/app';
import { GoogleAuthProvider, getAuth } from 'firebase/auth';
import {
  type Firestore,
  doc,
  getDocFromServer,
  getFirestore,
  initializeFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';

const app = initializeApp(firebaseConfig);

// Initialize Firestore with multi-tab IndexedDB persistent cache so repeated reads & refreshes
// stay resilient and quota-friendly, with safe fallback when IndexedDB is restricted.
function createResilientFirestore(): Firestore {
  try {
    return initializeFirestore(
      app,
      {
        localCache: persistentLocalCache({
          tabManager: persistentMultipleTabManager(),
        }),
      },
      firebaseConfig.firestoreDatabaseId
    );
  } catch {
    return getFirestore(app, firebaseConfig.firestoreDatabaseId);
  }
}

export const db = createResilientFirestore();
export const auth = getAuth(app);
export const googleProvider = new GoogleAuthProvider();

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

export function isQuotaExceededError(error: unknown): boolean {
  const msg = (error instanceof Error ? error.message : String(error || '')).toLowerCase();
  const code =
    typeof error === 'object' && error !== null && 'code' in error
      ? String((error as { code?: unknown }).code || '').toLowerCase()
      : '';
  return (
    code === 'resource-exhausted' ||
    msg.includes('resource-exhausted') ||
    msg.includes('quota exceeded')
  );
}

export function isTransientNetworkError(error: unknown): boolean {
  if (isQuotaExceededError(error)) return false;
  const msg = (error instanceof Error ? error.message : String(error || '')).toLowerCase();
  const code =
    typeof error === 'object' && error !== null && 'code' in error
      ? String((error as { code?: unknown }).code || '').toLowerCase()
      : '';
  if (code === 'permission-denied' || msg.includes('permission') || msg.includes('insufficient')) {
    return false;
  }
  return (
    code === 'unavailable' ||
    code === 'deadline-exceeded' ||
    code === 'aborted' ||
    msg.includes('unavailable') ||
    msg.includes('network') ||
    msg.includes('failed to fetch') ||
    msg.includes('deadline-exceeded')
  );
}

export async function withResilientRetry<T>(
  operation: () => Promise<T>,
  maxRetries = 2
): Promise<T> {
  let attempt = 0;
  let lastError: unknown;
  while (attempt <= maxRetries) {
    try {
      return await operation();
    } catch (error) {
      lastError = error;
      if (!isTransientNetworkError(error) || attempt >= maxRetries) {
        throw error;
      }
      const delayMs = 350 * Math.pow(2, attempt) + Math.floor(Math.random() * 120);
      await new Promise((resolve) => window.setTimeout(resolve, delayMs));
      attempt += 1;
    }
  }
  throw lastError;
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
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

const SESSION_CONN_KEY = 'bei_firestore_conn_checked_v1';

async function testConnection(): Promise<void> {
  // Run startup server connectivity check once per browser session so repeated F5 refreshes
  // do not spend redundant read units while cold boot still validates Firestore reachability.
  try {
    if (typeof window !== 'undefined' && window.sessionStorage.getItem(SESSION_CONN_KEY) === '1') {
      return;
    }
  } catch {
    // ignore storage access restrictions
  }
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
    try {
      window.sessionStorage.setItem(SESSION_CONN_KEY, '1');
    } catch {
      // ignore
    }
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    } else if (!isQuotaExceededError(error)) {
      // Even a permission-denied on test/connection proves the client reached Firestore online.
      try {
        window.sessionStorage.setItem(SESSION_CONN_KEY, '1');
      } catch {
        // ignore
      }
    }
  }
}

void testConnection();
