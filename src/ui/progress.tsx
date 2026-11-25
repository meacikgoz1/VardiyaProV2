/**
 * Yavaş yavaş ilerleyen yüzde göstergesi: rakamlar kilometre sayacı gibi döner, değişen basamak
 * kısa süre bulanık görünür (çıkan ve giren rakamın üst üste solması; yalnızca transform + opacity).
 */
import React, { useEffect, useLayoutEffect, useState } from 'react';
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
        // Çözücü bitti: kalan yol hızlanarak ama en az ~1.4 sn'lik hızla tamamlanır
        cur = Math.min(100, cur + Math.max(((100 - cur) * dt) / 320, (dt * 100) / 1400));
      } else {
        const el = now - start;
        const creep = 90 * (1 - Math.exp(-el / 2200));
        const target = Math.min(96, Math.max(creep, realRef.current * 100 * 0.98));
        cur = Math.max(cur, cur + (target - cur) * Math.min(1, dt / 450));
      }
      publish();
      if (cur >= 99.9 && doneRef.current && !finished) {
        finished = true;
        clearInterval(tick);
        timer = setTimeout(() => onDoneRef.current(), reduced ? 0 : 420);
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
