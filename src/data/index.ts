import type { Repository } from './repository';
import { createLocalRepository } from './localRepository';

export const repository: Repository = createLocalRepository();

export type {
  Repository,
  AppUser,
  BackupFile,
  MonthPlanSummary,
  Unsubscribe,
} from './repository';
