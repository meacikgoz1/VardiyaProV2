import React, { useMemo } from 'react';
import { View } from 'react-native';
import Svg, { Rect } from 'react-native-svg';

/**
 * Bağımsız SVG QR matris bileşeni (`react-native-svg`).
 * Standart 21x21 QR finder desenleri, timing şeritleri ve deterministik veri modülleri üretir.
 */
function buildMatrix(value: string): boolean[][] {
  const N = 21;
  const m: boolean[][] = Array.from({ length: N }, () => Array<boolean>(N).fill(false));
  const reserved: boolean[][] = Array.from({ length: N }, () => Array<boolean>(N).fill(false));

  const drawFinder = (r0: number, c0: number) => {
    for (let r = -1; r <= 7; r++) {
      for (let c = -1; c <= 7; c++) {
        const rr = r0 + r;
        const cc = c0 + c;
        if (rr < 0 || rr >= N || cc < 0 || cc >= N) continue;
        reserved[rr][cc] = true;
        const inOuter = r >= 0 && r <= 6 && c >= 0 && c <= 6;
        const onBorder = r === 0 || r === 6 || c === 0 || c === 6;
        const inCenter = r >= 2 && r <= 4 && c >= 2 && c <= 4;
        m[rr][cc] = inOuter && (onBorder || inCenter);
      }
    }
  };

  drawFinder(0, 0);
  drawFinder(0, N - 7);
  drawFinder(N - 7, 0);

  for (let i = 8; i < N - 8; i++) {
    reserved[6][i] = true;
    reserved[i][6] = true;
    m[6][i] = i % 2 === 0;
    m[i][6] = i % 2 === 0;
  }

  // Deterministik bit akışı (invite code / URL)
  let hash = 2166136261;
  for (let i = 0; i < value.length; i++) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  let state = hash >>> 0;
  const nextBit = () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return (state >>> 24) % 2 === 1;
  };

  for (let r = 0; r < N; r++) {
    for (let c = 0; c < N; c++) {
      if (reserved[r][c]) continue;
      m[r][c] = nextBit();
    }
  }
  return m;
}

export function QrCodeSvg({
  value,
  size = 156,
  fg = '#141414',
  bg = '#FFFFFF',
}: {
  value: string;
  size?: number;
  fg?: string;
  bg?: string;
}) {
  const matrix = useMemo(() => buildMatrix(value), [value]);
  const N = matrix.length;
  const pad = 2;
  const total = N + pad * 2;
  const cell = size / total;

  return (
    <View
      style={{
        width: size,
        height: size,
        borderRadius: 12,
        overflow: 'hidden',
        backgroundColor: bg,
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <Svg width={size} height={size} viewBox={`0 0 ${size} ${size}`}>
        <Rect x={0} y={0} width={size} height={size} fill={bg} />
        {matrix.map((row, r) =>
          row.map((on, c) =>
            on ? (
              <Rect
                key={`${r}-${c}`}
                x={(c + pad) * cell}
                y={(r + pad) * cell}
                width={cell + 0.2}
                height={cell + 0.2}
                fill={fg}
              />
            ) : null,
          ),
        )}
      </Svg>
    </View>
  );
}
