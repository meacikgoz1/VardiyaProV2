import AsyncStorage from '@react-native-async-storage/async-storage';
import { createInstance, type i18n as I18nInstance } from 'i18next';
import { useCallback, useEffect, useState } from 'react';
import { initReactI18next, useTranslation } from 'react-i18next';
import en from './locales/en.json';
import tr from './locales/tr.json';

export type Locale = 'tr' | 'en';
export type Currency = 'TRY' | 'USD' | 'EUR';

const LOCALE_KEY = 'vardiyapro:locale';
const CURRENCY_KEY = 'vardiyapro:currency';

export const CURRENCY_SYMBOL: Record<Currency, string> = {
  TRY: '₺',
  USD: '$',
  EUR: '€',
};

const i18n: I18nInstance = createInstance();

void i18n.use(initReactI18next).init({
  resources: {
    tr: { translation: tr },
    en: { translation: en },
  },
  lng: 'tr',
  fallbackLng: 'tr',
  interpolation: {
    escapeValue: false,
  },
});

let currentCurrency: Currency = 'TRY';
const currencyListeners = new Set<(c: Currency) => void>();
let hydrated = false;

async function hydratePrefs(): Promise<void> {
  if (hydrated) return;
  hydrated = true;
  try {
    const [savedLoc, savedCur] = await Promise.all([
      AsyncStorage.getItem(LOCALE_KEY),
      AsyncStorage.getItem(CURRENCY_KEY),
    ]);
    if (savedLoc === 'tr' || savedLoc === 'en') {
      await i18n.changeLanguage(savedLoc);
    }
    if (savedCur === 'TRY' || savedCur === 'USD' || savedCur === 'EUR') {
      currentCurrency = savedCur;
      for (const l of currencyListeners) l(savedCur);
    }
  } catch {
    // Varsayılan TR / TRY ile devam
  }
}

export function getLocale(): Locale {
  return i18n.language === 'en' ? 'en' : 'tr';
}

export function setLocale(locale: Locale): void {
  void i18n.changeLanguage(locale);
  AsyncStorage.setItem(LOCALE_KEY, locale).catch(() => {});
}

export function getCurrency(): Currency {
  return currentCurrency;
}

export function setCurrency(currency: Currency): void {
  currentCurrency = currency;
  AsyncStorage.setItem(CURRENCY_KEY, currency).catch(() => {});
  for (const l of currencyListeners) l(currency);
}

export function t(key: string, params?: Record<string, unknown>): string {
  return params ? String(i18n.t(key, params)) : String(i18n.t(key));
}

export function useI18n() {
  const { t: translate, i18n: instance } = useTranslation(undefined, { i18n });
  const [currency, setCurState] = useState<Currency>(currentCurrency);

  useEffect(() => {
    void hydratePrefs();
    const onCur = (c: Currency) => setCurState(c);
    currencyListeners.add(onCur);
    return () => {
      currencyListeners.delete(onCur);
    };
  }, []);

  const locale: Locale = instance.language === 'en' ? 'en' : 'tr';

  const changeLocale = useCallback((l: Locale) => {
    setLocale(l);
  }, []);

  const changeCurrency = useCallback((c: Currency) => {
    setCurrency(c);
  }, []);

  return {
    locale,
    setLocale: changeLocale,
    currency,
    setCurrency: changeCurrency,
    t: translate,
  };
}

export default i18n;
