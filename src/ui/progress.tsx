/**
 * Yavaş yavaş ilerleyen yüzde göstergesi: rakamlar kilometre sayacı gibi döner, değişen basamak
 * kısa süre bulanık görünür (çıkan ve giren rakamın üst üste solması; yalnızca transform + opacity).
 */
import React, { useEffect, useLayoutEffect, useState } from 'react';
import { Check } from 'lucide-react-native';
import { Animated, View } from 'react-native';
import { EASE_SHEET, T, useNative, useReduceMotion } from './kit';
import { useTheme } from './theme';

const DIGIT_MS = 190;

function Digit({ d, size, color }: { d: string; size: number; color?: string }) {
  const reduced = useReduceMotion();
  const [state, setState] = useState({ cur: d, prev: d });
  if (state.cur !== d) setState({ cur: d, prev: state.cur });
  const [p] = useState(() => new Animated.Value(1));

  useLayoutEffect(() => {
    if (state.prev === state.cur || reduced) {
      p.setValue(1);
      return;
    }
    p.setValue(0);
    const a = Animated.timing(p, { toValue: 1, duration: DIGIT_MS, easing: EASE_SHEET, useNativeDriver: useNative });
    a.start();
    return () => a.stop();
  }, [state.cur, state.prev, reduced, p]);

  const rise = size * 0.55;
  // Çıkan rakam yukarı kayıp solar, giren aşağıdan gelir; ikisi aynı anda görünürken bulanık hissi verir
  const outStyle = {
    opacity: p.interpolate({ inputRange: [0, 0.6, 1], outputRange: [1, 0.25, 0] }),
    transform: [{ translateY: p.interpolate({ inputRange: [0, 1], outputRange: [0, -rise] }) }, { scaleY: p.interpolate({ inputRange: [0, 1], outputRange: [1, 1.25] }) }],
  };
  const inStyle = {
    opacity: p.interpolate({ inputRange: [0, 0.4, 1], outputRange: [0, 0.75, 1] }),
    transform: [{ translateY: p.interpolate({ inputRange: [0, 1], outputRange: [rise, 0] }) }, { scaleY: p.interpolate({ inputRange: [0, 1], outputRange: [1.25, 1] }) }],
  };
  const box = { width: size * 0.62, height: size * 1.3, alignItems: 'center' as const, justifyContent: 'center' as const };
  return (
    <View style={[box, { overflow: 'hidden' }]}>
      {state.prev !== state.cur ? (
        <Animated.View style={[{ position: 'absolute' }, outStyle]}>
          <T size={size} weight="700" tabular color={color}>
            {state.prev}
          </T>
        </Animated.View>
      ) : null}
      <Animated.View style={inStyle}>
        <T size={size} weight="700" tabular color={color}>
          {state.cur}
        </T>
      </Animated.View>
    </View>
  );
}

/** Tam sayıyı basamak basamak dönen rakamlarla gösterir (ör. 37%). */
export function RollingNumber({ value, size = 40, suffix, color }: { value: number; size?: number; suffix?: string; color?: string }) {
  const digits = String(Math.max(0, Math.round(value))).split('');
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center' }} accessible accessibilityLabel={`${Math.round(value)}${suffix ?? ''}`}>
      {/* Anahtar sağdan sayılır: birler basamağı sabit kalır, yüzler basamağı gelince yeni sütun eklenir */}
      {digits.map((d, i) => (
        <Digit key={digits.length - i} d={d} size={size} color={color} />
      ))}
      {suffix ? (
        <T size={size * 0.6} weight="700" muted style={{ marginLeft: 2 }}>
          {suffix}
        </T>
      ) : null}
    </View>
  );
}

/**
 * Gerçek çözücü ilerlemesiyle zamana bağlı yumuşak bir tahmini birleştirir: çubuk ve yüzde ani
 * sıçramaz, sona kadar yavaş yavaş artar. Çözücü bitince (done) kalan yolu ~1 sn'de tamamlar,
 * sonra `onDone` çağrılır. Azaltılmış harekette doğrudan gerçek değer gösterilir.
 */
export function useSmoothProgress(active: boolean, real: number, done: boolean, onDone: () => void) {
  const reduced = useReduceMotion();
  const [bar] = useState(() => new Animated.Value(0));
  const [pct, setPct] = useState(0);
  const realRef = React.useRef(real);
  const doneRef = React.useRef(done);
  const onDoneRef = React.useRef(onDone);
  useEffect(() => {
    realRef.current = real;
    doneRef.current = done;
    onDoneRef.current = onDone;
  });

  useEffect(() => {
    if (!active) return;
    let tick = 0 as unknown as ReturnType<typeof setInterval>;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let cur = 0;
    let finished = false;
    let finishAt = 0;
    let finishFrom = 0;
    const start = Date.now();
    let last = start;
    const publish = () => {
      bar.setValue(cur / 100);
      const r = Math.round(cur);
      setPct((v) => (v === r ? v : r));
    };
    const step = () => {
      const now = Date.now();
      const dt = Math.min(64, now - last);
      last = now;
      if (reduced) {
        cur = doneRef.current ? 100 : realRef.current * 100;
      } else if (doneRef.current) {
        // Çözücü bitti: kalan yol 1,1 sn'de yumuşakça tamamlanır, %100 görünür kalır
        if (finishAt === 0) {
          finishAt = now;
          finishFrom = cur;
        }
        const k = Math.min(1, (now - finishAt) / 1100);
        cur = finishFrom + (100 - finishFrom) * (1 - Math.pow(1 - k, 3));
        if (k >= 1) cur = 100;
      } else {
        const el = now - start;
        const creep = 90 * (1 - Math.exp(-el / 2200));
        const target = Math.min(96, Math.max(creep, realRef.current * 100 * 0.98));
        cur = Math.max(cur, cur + (target - cur) * Math.min(1, dt / 450));
      }
      publish();
      if (cur >= 99.95 && doneRef.current && !finished) {
        finished = true;
        clearInterval(tick);
        timer = setTimeout(() => onDoneRef.current(), reduced ? 0 : 900);
      }
    };
    // ~30 kare/sn; arka plandaki sekmelerde de çalışsın diye zamanlayıcı kullanılır
    tick = setInterval(step, 33);
    step();
    return () => {
      clearInterval(tick);
      if (timer) clearTimeout(timer);
    };
  }, [active, reduced, bar]);

  return { bar, pct };
}

/** Çubuk: scaleX ile soldan dolar (genişlik animasyonu değil); değeri kare kare `bar` belirler. */
export function SmoothBar({ bar }: { bar: Animated.Value }) {
  const t = useTheme();
  const [w, setW] = useState(0);
  return (
    <View onLayout={(e) => setW(e.nativeEvent.layout.width)} style={{ height: 6, borderRadius: 3, backgroundColor: t.surfaceAlt, overflow: 'hidden' }} accessibilityRole="progressbar">
      <Animated.View
        style={{
          height: 6,
          width: w,
          backgroundColor: t.primary,
          transform: [{ translateX: Animated.multiply(Animated.subtract(1, bar), -w / 2) }, { scaleX: bar }],
        }}
      />
    </View>
  );
}

/* ---------- Parçaların birleşip çizelge olması ---------- */

const ROWS = 5;
const COLS = 11;
const GAP = 5;
const frac = (n: number) => n - Math.floor(n);
const hash = (i: number, k: number) => frac(Math.sin(i * 12.9898 + k * 78.233) * 43758.5453);

type Kind = 'NOBET' | 'MESAI' | 'DINLENME';
type Piece = { r: number; c: number; kind: Kind; start: number; dx: number; dy: number; rot: number };

/** Gerçek bir çizelge gibi görünen sabit desen: nöbet (kırmızı), ertesi gün dinlenme (yeşil), kalanı mesai (sarı). */
const PIECES: Piece[] = (() => {
  const out: Piece[] = [];
  const redRow = (c: number) => (c * 2 + (c > 5 ? 1 : 0)) % ROWS;
  for (let c = 0; c < COLS; c++) {
    for (let r = 0; r < ROWS; r++) {
      const i = r * COLS + c;
      let kind: Kind | null = null;
      if (redRow(c) === r) kind = 'NOBET';
      else if (c > 0 && redRow(c - 1) === r) kind = 'DINLENME';
      else if (hash(i, 3) > 0.28) kind = 'MESAI';
      if (!kind) continue;
      out.push({
        r,
        c,
        kind,
        start: (c / COLS) * 0.66 + hash(i, 1) * 0.14,
        dx: (hash(i, 5) - 0.5) * 200,
        dy: (hash(i, 7) - 0.5) * 90,
        rot: (hash(i, 9) - 0.5) * 200,
      });
    }
  }
  return out;
})();

const WINDOW = 0.2;

function Chip({ p, bar, size, reduced }: { p: Piece; bar: Animated.Value; size: number; reduced: boolean }) {
  const t = useTheme();
  const a = p.start;
  const b = Math.min(1, p.start + WINDOW);
  const ip = (out: number[]) => bar.interpolate({ inputRange: [a, b], outputRange: out, extrapolate: 'clamp' });
  const color = p.kind === 'NOBET' ? t.cell.NOBET.fg : p.kind === 'MESAI' ? t.cell.MESAI.fg : t.cell.DINLENME.fg;
  const opacity = bar.interpolate({ inputRange: [a, a + (b - a) * 0.5], outputRange: [0, p.kind === 'MESAI' ? 0.8 : 0.95], extrapolate: 'clamp' });
  const transform = reduced
    ? []
    : [
        { translateX: ip([p.dx, 0]) },
        { translateY: ip([p.dy, 0]) },
        { rotate: ip([p.rot, 0]).interpolate({ inputRange: [-200, 200], outputRange: ['-200deg', '200deg'] }) },
        { scale: ip([0.45, 1]) },
      ];
  return (
    <Animated.View
      pointerEvents="none"
      style={{
        position: 'absolute',
        left: p.c * (size + GAP),
        top: p.r * (size + GAP),
        width: size,
        height: size,
        borderRadius: 6,
        backgroundColor: color,
        opacity,
        transform,
      }}
    />
  );
}

/** Aşama metni: değişince yukarıdan aşağı yumuşakça yer değiştirir */
export function StageText({ label }: { label: string }) {
  const reduced = useReduceMotion();
  const [p] = useState(() => new Animated.Value(1));
  const [shown, setShown] = useState(label);
  const [prev, setPrev] = useState<string | null>(null);
  if (shown !== label) {
    setPrev(shown);
    setShown(label);
  }
  useLayoutEffect(() => {
    if (prev === null || reduced) {
      p.setValue(1);
      return;
    }
    p.setValue(0);
    const an = Animated.timing(p, { toValue: 1, duration: 260, easing: EASE_SHEET, useNativeDriver: useNative });
    an.start();
    return () => an.stop();
  }, [shown, prev, reduced, p]);
  return (
    <Animated.View style={{ opacity: p, transform: [{ translateY: p.interpolate({ inputRange: [0, 1], outputRange: [8, 0] }) }] }}>
      <T size={15} muted>
        {shown}
      </T>
    </Animated.View>
  );
}

/**
 * Oluşturma animasyonu: dağınık renkli parçalar (nöbet kırmızı, dinlenme yeşil, mesai sarı) ilerleme
 * arttıkça yerlerine uçup küçük bir çizelge olarak birleşir. Yalnızca transform ve opacity.
 */
export function ScheduleAssembly({ bar, done = false }: { bar: Animated.Value; done?: boolean }) {
  const t = useTheme();
  const reduced = useReduceMotion();
  const [w, setW] = useState(0);
  const size = Math.max(8, Math.min(18, (w - GAP * (COLS - 1)) / COLS));
  const height = ROWS * size + (ROWS - 1) * GAP;
  return (
    <View
      onLayout={(e) => setW(e.nativeEvent.layout.width)}
      style={{ height: height + 4, justifyContent: 'center', alignItems: 'center' }}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      {w > 0 ? (
        <View style={{ width: COLS * size + (COLS - 1) * GAP, height }}>
          {/* Boş yuvalar: parçaların oturacağı yerler */}
          {Array.from({ length: ROWS * COLS }, (_, i) => (
            <View
              key={i}
              style={{
                position: 'absolute',
                left: (i % COLS) * (size + GAP),
                top: Math.floor(i / COLS) * (size + GAP),
                width: size,
                height: size,
                borderRadius: 6,
                backgroundColor: t.surfaceAlt,
              }}
            />
          ))}
          {PIECES.map((p) => (
            <Chip key={`${p.r}-${p.c}`} p={p} bar={bar} size={size} reduced={reduced} />
          ))}
          <DoneMark show={done} reduced={reduced} width={COLS * size + (COLS - 1) * GAP} height={height} />
        </View>
      ) : null}
    </View>
  );
}

/** Bitiş anı (peak-end): çizelge tamamlanınca ortada küçük bir onay işareti yaylanarak belirir. */
function DoneMark({ show, reduced, width, height }: { show: boolean; reduced: boolean; width: number; height: number }) {
  const t = useTheme();
  const [v] = useState(() => new Animated.Value(0));
  useEffect(() => {
    if (!show) {
      v.setValue(0);
      return;
    }
    if (reduced) {
      v.setValue(1);
      return;
    }
    const a = Animated.spring(v, { toValue: 1, friction: 6, tension: 140, useNativeDriver: useNative });
    a.start();
    return () => a.stop();
  }, [show, reduced, v]);
  const d = 44;
  return (
    <Animated.View
      pointerEvents="none"
      style={{
        position: 'absolute',
        left: (width - d) / 2,
        top: (height - d) / 2,
        width: d,
        height: d,
        borderRadius: d / 2,
        backgroundColor: t.success,
        alignItems: 'center',
        justifyContent: 'center',
        opacity: v.interpolate({ inputRange: [0, 0.3, 1], outputRange: [0, 1, 1] }),
        transform: [{ scale: v.interpolate({ inputRange: [0, 1], outputRange: [0.4, 1] }) }],
      }}
    >
      <Check size={24} strokeWidth={2} color="#FFFFFF" />
    </Animated.View>
  );
}
