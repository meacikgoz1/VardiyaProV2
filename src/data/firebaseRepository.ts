import { Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { getApp, getApps, initializeApp, type FirebaseApp } from 'firebase/app';
import * as FirebaseAuth from 'firebase/auth';
import type { Auth, Persistence } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  getFirestore,
  initializeFirestore,
  onSnapshot,
  persistentLocalCache,
  persistentMultipleTabManager,
  runTransaction,
  setDoc,
  writeBatch,
  type DocumentReference,
  type Firestore,
} from 'firebase/firestore';
import type { HolidayEdits, MonthPlan, Settings, Staff } from '../core/types';
import { firebaseConfig } from './firebaseConfig';
import type {
  AppUser,
  BackupFile,
  MonthPlanSummary,
  Repository,
  Unsubscribe,
} from './repository';

const WS = 'workspaces/main';
const BATCH_LIMIT = 450;

/** Firestore `undefined` kabul etmez: JSON gidiş-dönüşü ile temizlenir. */
function clean<T>(v: T): T {
  return JSON.parse(JSON.stringify(v)) as T;
}

function sortStaff(list: Staff[]): Staff[] {
  return [...list].sort(
    (a, b) =>
      (a.createdAt ?? '').localeCompare(b.createdAt ?? '') ||
      a.name.localeCompare(b.name, 'tr'),
  );
}

function errorCode(e: unknown): string {
  if (typeof e === 'object' && e !== null && 'code' in e) {
    const c = (e as { code?: unknown }).code;
    if (typeof c === 'string') return c;
  }
  return '';
}

/** Firebase hatalarını Türkçe mesaja çevirir. */
function toTurkishError(e: unknown): Error {
  const code = errorCode(e);
  switch (code) {
    case 'auth/wrong-password':
    case 'auth/invalid-credential':
    case 'auth/invalid-login-credentials':
      return new Error('E-posta veya şifre hatalı.');
    case 'auth/user-not-found':
      return new Error('Bu e-posta ile kayıtlı bir kullanıcı bulunamadı.');
    case 'auth/email-already-in-use':
      return new Error('Bu e-posta adresi zaten kayıtlı.');
    case 'auth/weak-password':
      return new Error('Şifre çok zayıf. En az 6 karakter kullanın.');
    case 'auth/network-request-failed':
    case 'unavailable':
      return new Error('Ağ hatası: İnternet bağlantınızı kontrol edin.');
    case 'auth/invalid-email':
      return new Error('Geçersiz e-posta adresi.');
    case 'auth/too-many-requests':
      return new Error('Çok fazla deneme yapıldı. Lütfen biraz sonra tekrar deneyin.');
    case 'auth/user-disabled':
      return new Error('Bu hesap devre dışı bırakılmış.');
    case 'auth/operation-not-allowed':
      return new Error('E-posta/şifre girişi Firebase konsolunda etkinleştirilmemiş.');
    case 'permission-denied':
      return new Error('Bu işlem için yetkiniz yok (yalnızca yönetici düzenleyebilir).');
    default:
      return new Error(
        e instanceof Error && e.message ? `İşlem başarısız: ${e.message}` : 'Beklenmeyen bir hata oluştu.',
      );
  }
}

async function guard<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    throw toTurkishError(e);
  }
}

/** Bu sürümde React Native kalıcılığı yalnızca RN derlemesinin tiplerinde bulunur. */
type RNPersistenceFactory = (storage: typeof AsyncStorage) => Persistence;

export function createFirebaseRepository(): Repository {
  let app: FirebaseApp | null = null;
  let auth: Auth | null = null;
  let db: Firestore | null = null;
  /** signUp sürerken onAuth, kullanıcı belgesi yazılana kadar bekler. */
  let pendingSignUp: Promise<unknown> | null = null;

  /** Tembel başlatma: hiçbir şey modül yüklenirken çalışmaz. */
  function init(): { auth: Auth; db: Firestore } {
    if (auth && db) return { auth, db };
    app = getApps().length ? getApp() : initializeApp(firebaseConfig);

    if (Platform.OS === 'web') {
      auth = FirebaseAuth.getAuth(app); // web: indexedDB / localStorage kalıcılığı varsayılandır
      try {
        db = initializeFirestore(app, {
          localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }),
          experimentalAutoDetectLongPolling: true,
        });
      } catch {
        db = getFirestore(app); // zaten başlatılmış veya kalıcı önbellek desteklenmiyor
      }
    } else {
      const rn = (FirebaseAuth as unknown as { getReactNativePersistence?: RNPersistenceFactory })
        .getReactNativePersistence;
      try {
        auth = rn
          ? FirebaseAuth.initializeAuth(app, { persistence: rn(AsyncStorage) })
          : FirebaseAuth.getAuth(app);
      } catch {
        auth = FirebaseAuth.getAuth(app); // zaten başlatılmış (hızlı yenileme)
      }
      try {
        db = initializeFirestore(app, { experimentalAutoDetectLongPolling: true });
      } catch {
        db = getFirestore(app);
      }
    }
    return { auth, db };
  }

  const fdb = (): Firestore => init().db;
  const ref = (path: string): DocumentReference => doc(fdb(), path);

  async function resolveRole(uid: string, email: string): Promise<AppUser['role']> {
    try {
      const snap = await getDoc(ref(`users/${uid}`));
      if (snap.exists()) {
        return snap.data().role === 'admin' ? 'admin' : 'viewer';
      }
      // Profil yoksa (ör. konsoldan eklenen kullanıcı) viewer profili oluşturmayı dene.
      try {
        await setDoc(ref(`users/${uid}`), { email, role: 'viewer' });
      } catch {
        /* yoksay: yine de viewer kabul edilir */
      }
      return 'viewer';
    } catch {
      return 'viewer';
    }
  }

  function subscribeDoc<T>(path: string, cb: (v: T | null) => void): Unsubscribe {
    return onSnapshot(
      ref(path),
      (snap) => cb(snap.exists() ? (snap.data() as T) : null),
      (err) => console.warn(`Firestore dinleme hatası (${path}):`, err.message),
    );
  }

  return {
    kind: 'firebase',

    onAuth(cb) {
      let active = true;
      const unsub = FirebaseAuth.onAuthStateChanged(init().auth, (u) => {
        if (!u) {
          cb(null);
          return;
        }
        void (async () => {
          if (pendingSignUp) await pendingSignUp.catch(() => undefined);
          const email = u.email ?? '';
          const role = await resolveRole(u.uid, email);
          if (active) cb({ uid: u.uid, email, role });
        })();
      });
      return () => {
        active = false;
        unsub();
      };
    },

    async signIn(email, password) {
      await guard(async () => {
        await FirebaseAuth.signInWithEmailAndPassword(init().auth, email.trim(), password);
      });
    },

    async signUp(email, password) {
      const run = guard(async () => {
        const { auth: a, db: d } = init();
        const cred = await FirebaseAuth.createUserWithEmailAndPassword(a, email.trim(), password);
        const userRef = doc(d, `users/${cred.user.uid}`);
        const bootstrapRef = doc(d, `${WS}/meta/bootstrap`);
        await runTransaction(d, async (tx) => {
          const boot = await tx.get(bootstrapRef);
          const email2 = cred.user.email ?? email.trim();
          if (!boot.exists()) {
            tx.set(bootstrapRef, { uid: cred.user.uid, createdAt: new Date().toISOString() });
            tx.set(userRef, { email: email2, role: 'admin' });
          } else {
            tx.set(userRef, { email: email2, role: 'viewer' });
          }
        });
      });
      pendingSignUp = run;
      try {
        await run;
      } finally {
        pendingSignUp = null;
      }
    },

    async signOut() {
      await guard(() => FirebaseAuth.signOut(init().auth));
    },

    subscribeStaff(cb) {
      return onSnapshot(
        collection(fdb(), `${WS}/staff`),
        (snap) => cb(sortStaff(snap.docs.map((d) => d.data() as Staff))),
        (err) => console.warn('Firestore dinleme hatası (staff):', err.message),
      );
    },
    saveStaff(s) {
      return guard(() => setDoc(ref(`${WS}/staff/${s.id}`), clean(s)));
    },
    deleteStaff(id) {
      return guard(() => deleteDoc(ref(`${WS}/staff/${id}`)));
    },

    subscribeSettings(cb) {
      return subscribeDoc<Settings>(`${WS}/meta/settings`, cb);
    },
    saveSettings(s) {
      return guard(() => setDoc(ref(`${WS}/meta/settings`), clean(s)));
    },

    subscribeHolidayEdits(cb) {
      return subscribeDoc<HolidayEdits>(`${WS}/meta/holidayEdits`, cb);
    },
    saveHolidayEdits(e) {
      return guard(() => setDoc(ref(`${WS}/meta/holidayEdits`), clean(e)));
    },

    async getMonthPlan(id) {
      return guard(async () => {
        const snap = await getDoc(ref(`${WS}/monthPlans/${id}`));
        return snap.exists() ? (snap.data() as MonthPlan) : null;
      });
    },
    subscribeMonthPlan(id, cb) {
      return subscribeDoc<MonthPlan>(`${WS}/monthPlans/${id}`, cb);
    },
    saveMonthPlan(p) {
      return guard(() => setDoc(ref(`${WS}/monthPlans/${p.id}`), clean(p)));
    },
    async listMonthPlans() {
      return guard(async () => {
        const snap = await getDocs(collection(fdb(), `${WS}/monthPlans`));
        const out: MonthPlanSummary[] = snap.docs.map((d) => {
          const p = d.data() as MonthPlan;
          return {
            id: d.id,
            status: p.status,
            ...(p.generatedAt !== undefined ? { generatedAt: p.generatedAt } : {}),
          };
        });
        return out.sort((a, b) => b.id.localeCompare(a.id));
      });
    },

    async exportBackup() {
      return guard(async () => {
        const [staffSnap, plansSnap, settingsSnap, holidaySnap] = await Promise.all([
          getDocs(collection(fdb(), `${WS}/staff`)),
          getDocs(collection(fdb(), `${WS}/monthPlans`)),
          getDoc(ref(`${WS}/meta/settings`)),
          getDoc(ref(`${WS}/meta/holidayEdits`)),
        ]);
        const backup: BackupFile = {
          app: 'VardiyaPro',
          version: 1,
          exportedAt: new Date().toISOString(),
          staff: sortStaff(staffSnap.docs.map((d) => d.data() as Staff)),
          settings: settingsSnap.exists() ? (settingsSnap.data() as Settings) : null,
          holidayEdits: holidaySnap.exists() ? (holidaySnap.data() as HolidayEdits) : null,
          monthPlans: plansSnap.docs
            .map((d) => d.data() as MonthPlan)
            .sort((a, b) => a.id.localeCompare(b.id)),
        };
        return backup;
      });
    },

    async importBackup(b) {
      await guard(async () => {
        const d = fdb();
        type Op = { kind: 'set'; ref: DocumentReference; data: object } | { kind: 'delete'; ref: DocumentReference };
        const ops: Op[] = [];

        const [staffSnap, plansSnap] = await Promise.all([
          getDocs(collection(d, `${WS}/staff`)),
          getDocs(collection(d, `${WS}/monthPlans`)),
        ]);
        const keepStaff = new Set(b.staff.map((s) => s.id));
        const keepPlans = new Set(b.monthPlans.map((p) => p.id));

        for (const s of staffSnap.docs) if (!keepStaff.has(s.id)) ops.push({ kind: 'delete', ref: s.ref });
        for (const p of plansSnap.docs) if (!keepPlans.has(p.id)) ops.push({ kind: 'delete', ref: p.ref });
        for (const s of b.staff) ops.push({ kind: 'set', ref: doc(d, `${WS}/staff/${s.id}`), data: clean(s) });
        for (const p of b.monthPlans) {
          ops.push({ kind: 'set', ref: doc(d, `${WS}/monthPlans/${p.id}`), data: clean(p) });
        }
        const settingsRef = doc(d, `${WS}/meta/settings`);
        const holidayRef = doc(d, `${WS}/meta/holidayEdits`);
        ops.push(
          b.settings
            ? { kind: 'set', ref: settingsRef, data: clean(b.settings) }
            : { kind: 'delete', ref: settingsRef },
        );
        ops.push(
          b.holidayEdits
            ? { kind: 'set', ref: holidayRef, data: clean(b.holidayEdits) }
            : { kind: 'delete', ref: holidayRef },
        );

        for (let i = 0; i < ops.length; i += BATCH_LIMIT) {
          const batch = writeBatch(d);
          for (const op of ops.slice(i, i + BATCH_LIMIT)) {
            if (op.kind === 'set') batch.set(op.ref, op.data);
            else batch.delete(op.ref);
          }
          await batch.commit();
        }
      });
    },
  };
}
