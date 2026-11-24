/**
 * Saatlik ücretler — YALNIZCA bu cihazda. Ayrı bir anahtarda tutulur; `Settings`'in parçası değildir,
 * bu yüzden yedeğe (exportBackup), buluta (units.rules_json) ve paylaşılan çizelgeye hiç girmez.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { create } from 'zustand';
import { EMPTY_RATES, type PayRates } from './earnings';

export const PAY_STORAGE_KEY = 'vardiyapro:v3:device:payRates';

const clean = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.round(v * 100) / 100 : null);

export function parseRates(raw: string | null): PayRates {
  if (!raw) return EMPTY_RATES;
  try {
    const o = JSON.parse(raw) as Partial<PayRates>;
    return { nobetHourly: clean(o.nobetHourly), overtimeHourly: clean(o.overtimeHourly) };
  } catch {
    return EMPTY_RATES;
  }
}

interface PayStore {
  loaded: boolean;
  rates: PayRates;
  load: () => Promise<void>;
  save: (r: PayRates) => Promise<void>;
}

export const usePay = create<PayStore>((set, get) => ({
  loaded: false,
  rates: EMPTY_RATES,
  load: async () => {
    if (get().loaded) return;
    let raw: string | null = null;
    try {
      raw = await AsyncStorage.getItem(PAY_STORAGE_KEY);
    } catch {
      raw = null;
    }
    set({ loaded: true, rates: parseRates(raw) });
  },
  save: async (r) => {
    const rates = { nobetHourly: clean(r.nobetHourly), overtimeHourly: clean(r.overtimeHourly) };
    set({ rates, loaded: true });
    try {
      await AsyncStorage.setItem(PAY_STORAGE_KEY, JSON.stringify(rates));
    } catch {
      // Kaydedilemezse oturum boyunca bellekte kalır
    }
  },
}));

/** "1.234,50" / "1234.5" → 1234.5; boş/geçersiz → null */
export function parseMoney(text: string): number | null {
  const t = text.trim().replace(/\s/g, '');
  if (!t) return null;
  // "1.250" ve "1.000.000" Türkçe binlik ayırıcıdır; "85.5" ondalık
  const thousands = /^\d{1,3}(\.\d{3})+$/.test(t);
  const normalized = t.includes(',') || thousands ? t.replace(/\./g, '').replace(',', '.') : t;
  const n = Number(normalized);
  return clean(n);
}
