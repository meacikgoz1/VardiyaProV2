import type { Repository } from './repository';
import { isFirebaseConfigured } from './firebaseConfig';
import { createFirebaseRepository } from './firebaseRepository';
import { createLocalRepository } from './localRepository';

// firebaseRepository modülü üst düzeyde hiçbir şey çalıştırmaz; initializeApp yalnızca
// createFirebaseRepository() çağrıldığında (ve ilk kullanımda) yapılır.
export const repository: Repository = isFirebaseConfigured
  ? createFirebaseRepository()
  : createLocalRepository();

export type {
  Repository,
  AppUser,
  BackupFile,
  MonthPlanSummary,
  Unsubscribe,
} from './repository';
export { isFirebaseConfigured } from './firebaseConfig';
