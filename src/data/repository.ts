import type { HolidayEdits, MonthPlan, Settings, Staff } from '../core/types';

export interface AppUser {
  uid: string;
  email: string;
  /** admin: her şeyi düzenler. viewer: yalnızca görüntüler. */
  role: 'admin' | 'viewer';
}

export interface MonthPlanSummary {
  id: string; // 'YYYY-MM'
  status: MonthPlan['status'];
  generatedAt?: string;
}

export interface BackupFile {
  app: 'VardiyaPro';
  version: 1;
  exportedAt: string;
  staff: Staff[];
  settings: Settings | null;
  holidayEdits: HolidayEdits | null;
  monthPlans: MonthPlan[];
}

export type Unsubscribe = () => void;

/**
 * Kalıcı veri katmanı. İki uygulama vardır:
 *  - FirebaseRepository (Firestore + Auth) — EXPO_PUBLIC_FIREBASE_* ortam değişkenleri varsa
 *  - LocalRepository (AsyncStorage) — Firebase yapılandırılmamışsa
 * Tüm save* çağrıları otomatik kayıt içindir; abonelikler anında ilk değeri de iletir.
 */
export interface Repository {
  kind: 'firebase' | 'local';

  /** Local modda hemen sabit bir admin kullanıcı ile çağrılır. */
  onAuth(cb: (user: AppUser | null) => void): Unsubscribe;
  signIn(email: string, password: string): Promise<void>;
  signUp(email: string, password: string): Promise<void>;
  signOut(): Promise<void>;

  subscribeStaff(cb: (staff: Staff[]) => void): Unsubscribe;
  saveStaff(staff: Staff): Promise<void>;
  deleteStaff(id: string): Promise<void>;

  subscribeSettings(cb: (s: Settings | null) => void): Unsubscribe;
  saveSettings(s: Settings): Promise<void>;

  subscribeHolidayEdits(cb: (e: HolidayEdits | null) => void): Unsubscribe;
  saveHolidayEdits(e: HolidayEdits): Promise<void>;

  getMonthPlan(id: string): Promise<MonthPlan | null>;
  subscribeMonthPlan(id: string, cb: (p: MonthPlan | null) => void): Unsubscribe;
  saveMonthPlan(p: MonthPlan): Promise<void>;
  listMonthPlans(): Promise<MonthPlanSummary[]>;

  exportBackup(): Promise<BackupFile>;
  /** Mevcut veriyi yedekteki ile değiştirir. */
  importBackup(b: BackupFile): Promise<void>;
}
