import QRCode from 'qrcode';
import React, { useMemo } from 'react';
import Svg, { Path, Rect } from 'react-native-svg';

/**
 * QR kodu: `qrcode` modül matrisini üretir, çizim react-native-svg ile (web + native).
 * Okunabilirlik için tema ne olursa olsun beyaz zemin üzerine siyah modül ve 4 modül sessiz alan.
 */
export function QrCode({ value, size = 184, label }: { value: string; size?: number; label: string }) {
  const { path, n } = useMemo(() => {
    const qr = QRCode.create(value, { errorCorrectionLevel: 'M' });
    const count = qr.modules.size;
    let d = '';
    for (let y = 0; y < count; y++)
      for (let x = 0; x < count; x++) if (qr.modules.get(x, y)) d += `M${x + 4} ${y + 4}h1v1h-1z`;
    return { path: d, n: count + 8 };
  }, [value]);
  return (
    <Svg width={size} height={size} viewBox={`0 0 ${n} ${n}`} accessibilityLabel={label} accessibilityRole="image">
      <Rect width={n} height={n} fill="#FFFFFF" />
      <Path d={path} fill="#111113" />
    </Svg>
  );
}
