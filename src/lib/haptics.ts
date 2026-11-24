import { Platform } from 'react-native';

/**
 * Hafif dokunsal geri bildirim (Haptic Feedback).
 * Web'de destekleyen mobil tarayıcılarda kısa titreşim; desteklemeyen ortamlarda sessiz no-op.
 */
export function triggerHaptic(kind: 'selection' | 'light' | 'success' = 'selection'): void {
  try {
    if (Platform.OS === 'web') {
      if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
        const ms = kind === 'success' ? 14 : kind === 'light' ? 8 : 5;
        navigator.vibrate(ms);
      }
      return;
    }
  } catch {
    // Sessizce geç
  }
}
