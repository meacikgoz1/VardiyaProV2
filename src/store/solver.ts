/**
 * Uygulamanın CP-SAT servisi. Adres `EXPO_PUBLIC_SOLVER_URL` ile verilir (herkese açık değer; gizli anahtar
 * değildir). Boşsa her oluşturma telefon motoruyla yapılır ve "çevrimdışı" etiketi taşır.
 */
import { createSolverService, normalizeSolverUrl, type SolverService } from '../engines/cpsat/client';
import { getCurrentSupabaseSession } from '../lib/supabase';

const URL = normalizeSolverUrl(process.env.EXPO_PUBLIC_SOLVER_URL);

export const solverService: SolverService | undefined = URL
  ? createSolverService(URL, { getToken: async () => (await getCurrentSupabaseSession())?.access_token ?? null })
  : undefined;
