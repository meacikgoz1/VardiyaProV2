/**
 * VardiyaPro optimizasyon motoru — saf TypeScript (tarayıcı + Hermes).
 *
 * Akış:
 *  1. Ön kontrol: kilit çelişkileri ve kapasite (Hall koşulu) kontrolleri → Diagnosis[].
 *  2. Kurucu arama: gün gün nöbet seçimi, ileri bakışlı geri izleme + rastgele yeniden başlatma.
 *     Ardından mesai, en düşük net saate sahip kişilere dağıtılır. (Gün aşırı 'hard' ise önce sert
 *     denenir; olmazsa otomatik 'soft'a düşülür.)
 *  3. Yerel arama (benzetimli tavlama): tüm hamleler kesin kuralları YAPISAL olarak korur
 *     (her hamleden sonra etkilenen hücreler doğrulanır, aksi hâlde geri alınır).
 *     Amaç sözlük sıralı bir demettir (T1 > T2 > ... > T7); tavlama bu demetin büyük ağırlıklı
 *     skalerleştirmesini kullanır, en iyi çözüm ise TAM sözlük sıralı karşılaştırmayla tutulur.
 *  4. Cilalama: sözlük sıralı katı iyileşme / eşit-değer gezinme ile yerel optimuma iner.
 *
 * Belirlenimcilik: aynı tohum → aynı sonuç. Bütçe, solverTimeMs'ten türetilen sabit bir İTERASYON
 * sayısıdır; duvar saati yalnızca güvenlik sınırıdır (bütçenin ~1,5 katı aşılırsa durur).
 */
import { computeBlocks } from './calendar';
import { fairGroups } from './fairness';
import { computeGapDiagnostics, findLongGaps, gapCarry, gapConfig, G_BREAK, G_SKIP, staticGapClass } from './gaps';
import { buildCells, computeStats, hourModel, overtimeCapMinutes, targetInfo, weekLimits, type Assignment } from './hours';
import type {
  Diagnosis,
  RelaxOption,
  Settings,
  UnavailableReason,
  UnavailableStaff,
  LockValue,
  MonthCalendar,
  SolveInput,
  SolveResult,
  Staff,
  StaffBlocks,
} from './types';

const NB = 1; // nöbet
const MS = 2; // mesai
export const L_N = 1;
export const L_M = 2;
export const L_B = 3;

const MONTHS = ['Ocak', 'Şubat', 'Mart', 'Nisan', 'Mayıs', 'Haziran', 'Temmuz', 'Ağustos', 'Eylül', 'Ekim', 'Kasım', 'Aralık'];
const DOWS = ['Pazar', 'Pazartesi', 'Salı', 'Çarşamba', 'Perşembe', 'Cuma', 'Cumartesi'];

/** Bilgisayar hızına göre ayarlanmış iterasyon/ms oranı (V8'de bütçeye yakın süre). */
const ITERS_PER_MS = 1500;

function fmtDay(cal: MonthCalendar, d: number): string {
  const di = cal.days[d - 1];
  return `${d} ${MONTHS[cal.month - 1]} ${cal.year} ${DOWS[di.dow]}`;
}

function fmtRange(cal: MonthCalendar, a: number, b: number): string {
  return a === b ? `${a} ${MONTHS[cal.month - 1]}` : `${a}–${b} ${MONTHS[cal.month - 1]}`;
}

function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---------------------------------------------------------------------------
// Model
// ---------------------------------------------------------------------------

export interface Model {
  cal: MonthCalendar;
  staff: Staff[];
  P: number;
  D: number;
  S: number; // satır adımı: gün -1..D+2 → indeks p*S + d + 1
  avail: Uint8Array;
  nAllowed: Uint8Array;
  /** Mesai yazılamaz (izin çevresi kuralı); nöbet yasağı `nAllowed` içindedir */
  mBan: Uint8Array;
  lock: Uint8Array;
  izin: Uint8Array;
  nDem: Int32Array;
  mDem: Int32Array;
  extraOK: Uint8Array;
  cN: Int32Array; // dakika
  cM: Int32Array;
  baseNet: Float64Array; // sabit kısım: önceki aydan taşan − hedef
  canNobet: Uint8Array;
  prevLast: Uint8Array;
  prevSecond: Uint8Array;
  weekend: Uint8Array; // gün d hafta sonu (Cmt/Paz)
  holidayKind: Uint8Array;
  blocks: Record<string, StaffBlocks>;
  nobetIdx: number[]; // nöbet tutabilenler (canNobet veya bu ay için sayı/gün isteği olan)
  /** eşitlik grubu: nöbet tutabilen ve nöbet sayısı isteği (override) OLMAYANLAR (yeni sırada fairness.ts) */
  eqIdx: number[];
  /** fixedCount[p] = istenen tam nöbet sayısı, yoksa -1 */
  fixedCount: Int32Array;
  equalizeWeekend: boolean;
  equalizeHoliday: boolean;
  /** Boşluk kuralı: 0 = kapalı */
  maxGap: number;
  gapHard: boolean;
  /** statik boşluk sınıfı (G_FREE / G_BREAK / G_SKIP), görev atanmamış günler için */
  gcls: Uint8Array;
  /** önceki aydan taşan boşluk günü */
  gCarry: Int32Array;
  /** Yeni öncelik sırası (settings.gunAsiriRule tanımlıysa); yoksa eski demet aynen korunur */
  lex: LexRules | null;
  /** ayın kaçıncı takvim haftası (Pazartesi başlar) */
  week: Uint8Array;
}

/** Sunucudaki sözlüksel sırayla aynı anlam (ortools-service/lexsolver.py) */
interface LexRules {
  countGA: boolean;
  gapFirst: boolean;
  eqNobet: boolean;
  eqOvertime: boolean;
  eqGaps: boolean;
  spreadMesai: boolean;
  /** "uzun boş blok" kaç gün */
  block: number;
  /** nöbet tutanlar arasında aşılmaması istenen fazla mesai farkı (dakika; 0 = sınır yok) */
  otCap: number;
  /** haftalık düzen (perN 0 = kapalı) */
  perM: number;
  perN: number;
  /** Sınırı aşan fark gün aşırıdan önce azaltılır (kullanıcı "önce gün aşırı az olsun" demediyse) */
  capFirst: boolean;
}

/** Seçilen öncelik sırasında gün aşırı, mesai farkı sınırının önüne alınmamışsa sınır önce gelir. */
function capComesFirst(priority: Settings['priority']): boolean {
  const ga = priority?.indexOf('gunAsiri') ?? -1;
  const cap = priority?.indexOf('overtimeCap') ?? -1;
  return ga < 0 || (cap >= 0 && cap < ga);
}

export function buildModel(input: SolveInput, staff: Staff[]): Model {
  const cal = input.calendar;
  const s = input.settings;
  const P = staff.length;
  const D = cal.daysInMonth;
  const S = D + 4;
  const avail = new Uint8Array(P * S);
  const nAllowed = new Uint8Array(P * S);
  const mBan = new Uint8Array(P * S);
  const lock = new Uint8Array(P * S);
  const izin = new Uint8Array(P * S);
  const nDem = new Int32Array(D + 3);
  const mDem = new Int32Array(D + 3);
  const extraOK = new Uint8Array(D + 3);
  const cN = new Int32Array(D + 3);
  const cM = new Int32Array(D + 3);
  const weekend = new Uint8Array(D + 3);
  const holidayKind = new Uint8Array(D + 3);
  const hm = hourModel(cal, s);
  for (let d = 1; d <= D; d++) {
    const di = cal.days[d - 1];
    nDem[d] = Math.max(0, Math.floor(di.demand.nobet));
    mDem[d] = Math.max(0, Math.floor(di.demand.mesai));
    extraOK[d] = s.mesaiDemandMode === 'min' && di.targetHours > 0 ? 1 : 0;
    cN[d] = hm.nobet[d];
    cM[d] = hm.mesai[d];
    weekend[d] = di.dow === 0 || di.dow === 6 ? 1 : 0;
    holidayKind[d] = di.kind === 'holiday' ? 1 : 0;
  }
  const baseNet = new Float64Array(P);
  const canNobet = new Uint8Array(P);
  const prevLast = new Uint8Array(P);
  const prevSecond = new Uint8Array(P);
  const blocks: Record<string, StaffBlocks> = {};
  const nobetIdx: number[] = [];
  const eqIdx: number[] = [];
  const fixedCount = new Int32Array(P).fill(-1);
  const gc = gapConfig(s);
  const gcls = new Uint8Array(P * S).fill(G_SKIP);
  const gCarry = new Int32Array(P);
  const ov = input.nobetOverrides ?? {};
  for (let p = 0; p < P; p++) {
    const st = staff[p];
    const b = computeBlocks(st, cal, input.prev);
    blocks[st.id] = b;
    const o = ov[st.id];
    const cnt = o && typeof o.count === 'number' && o.count >= 0 ? Math.floor(o.count) : -1;
    fixedCount[p] = cnt;
    const lkRow = input.locks[st.id] ?? {};
    const hasLockedN = Object.values(lkRow).some((v) => v === 'NOBET');
    const can = st.canNobet || cnt > 0 || (!!o?.days?.length && hasLockedN);
    canNobet[p] = can ? 1 : 0;
    if (can) nobetIdx.push(p);
    if (can && cnt < 0 && st.canNobet) eqIdx.push(p);
    prevLast[p] = input.prev.nobetOnLastDay.includes(st.id) ? 1 : 0;
    prevSecond[p] = input.prev.nobetOnSecondLastDay.includes(st.id) ? 1 : 0;
    baseNet[p] = (prevLast[p] ? hm.prevSpill : 0) - targetInfo(st, cal).targetMin;
    const lk = input.locks[st.id] ?? {};
    for (let d = 1; d <= D; d++) {
      const i = p * S + d + 1;
      const r = b.byDay[d];
      avail[i] = r ? 0 : 1;
      izin[i] = r === 'IZIN' ? 1 : 0;
      let ok = avail[i] === 1 && canNobet[p] === 1;
      if (ok) {
        if (d < D) {
          const rn = b.byDay[d + 1];
          if (rn === 'IZIN' || (rn === 'IZIN_HS' && !s.nobetBeforeLeaveWeekend) || rn === 'ISTEK') ok = false;
        } else if (b.nextMonthFirstDayBlocked && !(s.nobetBeforeLeaveWeekend && b.nextMonthFirstDayLeaveWeekend)) ok = false;
      }
      nAllowed[i] = ok && !b.noNobet?.[d] ? 1 : 0;
      mBan[i] = b.noMesai?.[d] ? 1 : 0;
      const lv: LockValue | undefined = lk[d];
      lock[i] = lv === 'NOBET' ? L_N : lv === 'MESAI' ? L_M : lv === 'BOS' ? L_B : 0;
      gcls[i] = staticGapClass(cal, s, b, can, d, lv === 'BOS');
    }
    gCarry[p] = gapCarry(st.id, input.prev);
  }
  // Yeni sırada eşitlik grubu o ayın uygunluğundan hesaplanır (az gün çalışabilen kişi dışarıda kalır)
  if (s.gunAsiriRule) {
    const groups = fairGroups(cal, staff, s, input.prev, ov);
    eqIdx.length = 0;
    staff.forEach((st, p) => groups.eq.has(st.id) && eqIdx.push(p));
  }
  const lex: LexRules | null = s.gunAsiriRule
    ? {
        countGA: s.gunAsiriRule !== 'free',
        gapFirst: gc.hard,
        eqNobet: s.equalizeNobet !== false,
        eqOvertime: s.equalizeOvertime !== false,
        eqGaps: !!s.equalizeGaps,
        spreadMesai: !!s.spreadMesai,
        block: gc.maxGap > 0 ? gc.maxGap : 4,
        otCap: overtimeCapMinutes(s),
        perM: weekLimits(s).weekMesai,
        perN: weekLimits(s).weekNobet,
        capFirst: capComesFirst(s.priority),
      }
    : null;
  const week = new Uint8Array(D + 3);
  const offset = (cal.days[0].dow + 6) % 7;
  for (let d = 1; d <= D; d++) week[d] = Math.floor((d - 1 + offset) / 7);
  return {
    cal, staff, P, D, S, avail, nAllowed, mBan, lock, izin, nDem, mDem, extraOK, cN, cM, baseNet,
    canNobet, prevLast, prevSecond, weekend, holidayKind, blocks, nobetIdx, eqIdx, fixedCount,
    equalizeWeekend: !!s.equalizeWeekend, equalizeHoliday: !!s.equalizeHoliday,
    maxGap: gc.maxGap, gapHard: gc.hard, gcls, gCarry, lex, week,
  };
}

function initialArray(m: Model): Int8Array {
  const a = new Int8Array(m.P * m.S);
  for (let p = 0; p < m.P; p++) {
    if (m.prevSecond[p]) a[p * m.S + 0] = NB; // gün -1
    if (m.prevLast[p]) a[p * m.S + 1] = NB; // gün 0
  }
  return a;
}

/** Kişi p, gün d (1..D) için tüm kesin kurallar (günlük sayılar hariç). */
function validCell(m: Model, a: Int8Array, hardGA: boolean, p: number, d: number): boolean {
  const i = p * m.S + d + 1;
  const s = a[i];
  const lk = m.lock[i];
  if (s === NB) {
    if (!m.nAllowed[i]) return false;
    if (lk && lk !== L_N) return false;
    if (a[i - 1] === NB) return false;
    if (d < m.D && a[i + 1] !== 0) return false;
    if (hardGA && (a[i - 2] === NB || a[i + 2] === NB)) return false;
    return true;
  }
  if (s === MS) {
    if (!m.avail[i] || m.mBan[i]) return false;
    if (lk && lk !== L_M) return false;
    if (a[i - 1] === NB) return false;
    return true;
  }
  return lk !== L_N && lk !== L_M;
}

function dayCountOK(m: Model, nC: number, mC: number, d: number): boolean {
  if (nC !== m.nDem[d]) return false;
  return m.extraOK[d] ? mC >= m.mDem[d] : mC === m.mDem[d];
}

/** Bağımsız tam doğrulama (son güvenlik ağı). */
function verifyAll(m: Model, a: Int8Array, hardGA: boolean): boolean {
  for (let d = 1; d <= m.D; d++) {
    let nC = 0;
    let mC = 0;
    for (let p = 0; p < m.P; p++) {
      if (!validCell(m, a, hardGA, p, d)) return false;
      const s = a[p * m.S + d + 1];
      if (s === NB) nC++;
      else if (s === MS) mC++;
    }
    if (!dayCountOK(m, nC, mC, d)) return false;
  }
  for (let p = 0; p < m.P; p++) if (m.fixedCount[p] >= 0 && countN(m, a, p) !== m.fixedCount[p]) return false;
  return true;
}

function countN(m: Model, a: Int8Array, p: number): number {
  let c = 0;
  const base = p * m.S + 1;
  for (let d = 1; d <= m.D; d++) if (a[base + d] === NB) c++;
  return c;
}

// ---------------------------------------------------------------------------
// Ön kontrol
// ---------------------------------------------------------------------------

const GA_SUGGESTION =
  'Nöbet tutabilen personel ekleyin, nöbet ihtiyacını azaltın veya izin/istekleri kaydırın; son çare olarak Ayarlar\'da gün aşırı kuralını "yalnızca azalt" olarak değiştirin.';

const BLOCK_TR: Record<string, string> = {
  IZIN: 'yıllık izinde',
  IZIN_HS: 'izne bitişik hafta sonunda',
  ISTEK: 'boş gün isteğinde',
  HAFTALIK: 'haftalık boş gününde',
  DINLENME_PREV: 'önceki ayın son günündeki nöbetin dinlenmesinde',
};

interface PreResult {
  fatal: Diagnosis[];
}

const LEGAL_REASONS: ReadonlySet<UnavailableReason> = new Set(['IZIN', 'DINLENME_PREV']);

/** Yalnızca yasal olmayan bir engel (istek / izin hafta sonu) varsa "isteği düzenle" önerilir. */
function withRequestEdit(relax: RelaxOption[], unavailable: UnavailableStaff[]): RelaxOption[] {
  return unavailable.some((u) => !u.legal && (u.reason === 'ISTEK' || u.reason === 'IZIN_HS' || u.reason === 'HAFTALIK')) ? [...relax, 'editRequest'] : relax;
}

/**
 * d gününde (nöbet için ya da genel çalışma için) uygun olmayan personeli ve nedenini döndürür.
 * Yalnızca girdi kaynaklı (izin/istek/kilit/ayar) nedenler; atamaya bağlı dinlenme burada bilinmez.
 */
function unavailableOn(m: Model, d: number, forNobet: boolean): UnavailableStaff[] {
  const out: UnavailableStaff[] = [];
  for (let p = 0; p < m.P; p++) {
    const st = m.staff[p];
    const i = p * m.S + d + 1;
    let reason: UnavailableReason | null = null;
    if (!m.avail[i]) reason = (m.blocks[st.id]?.byDay[d] as UnavailableReason | undefined) ?? 'IZIN';
    else if (m.lock[i] === L_B) reason = 'LOCKED_OFF';
    else if (forNobet && !m.canNobet[p]) reason = 'CANNOT_NOBET';
    else if (forNobet && !m.nAllowed[i]) reason = 'NEXT_DAY_BLOCKED';
    if (!reason) continue;
    let legal = LEGAL_REASONS.has(reason);
    if (reason === 'NEXT_DAY_BLOCKED') {
      const nx = d < m.D ? m.blocks[st.id]?.byDay[d + 1] : undefined;
      legal = nx === 'IZIN' || nx === 'DINLENME_PREV';
    }
    out.push({ staffId: st.id, reason, legal });
  }
  return out;
}

export function precheck(m: Model, mode: 'min' | 'exact', hardGA: boolean): PreResult {
  const { P, D, S, cal, staff } = m;
  const fatal: Diagnosis[] = [];
  const lockAt = (p: number, d: number) => (d >= 1 && d <= D ? m.lock[p * S + d + 1] : 0);

  // Kişiye özel nöbet sayısı (override)
  for (let p = 0; p < P; p++) {
    const fc = m.fixedCount[p];
    if (fc < 0) continue;
    const st = staff[p];
    let locked = 0;
    let allowed = 0;
    for (let d = 1; d <= D; d++) {
      const i = p * S + d + 1;
      if (m.lock[i] === L_N) locked++;
      if (m.nAllowed[i] && (m.lock[i] === 0 || m.lock[i] === L_N)) allowed++;
    }
    const gap = hardGA ? 3 : 2;
    const ub = Math.min(allowed, Math.ceil(D / gap));
    if (locked > fc) {
      fatal.push({
        staffId: st.id,
        message: ` için bu ay ${fc} nöbet istenmiş, ancak ${locked} güne NÖBET kilidi konmuş.`,
        suggestion: 'İstenen nöbet sayısını artırın veya bazı kilitleri kaldırın.',
        code: 'OVERRIDE_LOCKS_EXCEED', relax: ['editOverride', 'removeLock'],
      });
    } else if (fc > ub) {
      fatal.push({
        staffId: st.id,
        message: ` için bu ay ${fc} nöbet istenmiş, ancak izin/istek ve dinlenme kuralları nedeniyle en fazla ${ub} nöbet yazılabilir.`,
        suggestion: 'İstenen nöbet sayısını azaltın veya izin/istek günlerini gözden geçirin.',
        code: 'OVERRIDE_TOO_MANY', relax: ['editOverride'],
      });
    }
  }

  // Kilit çelişkileri
  for (let p = 0; p < P; p++) {
    const st = staff[p];
    const b = m.blocks[st.id];
    for (let d = 1; d <= D; d++) {
      const i = p * S + d + 1;
      const lk = m.lock[i];
      if (!lk || lk === L_B) continue;
      const what = lk === L_N ? 'NÖBET' : 'MESAİ';
      if (lk === L_N && !m.canNobet[p]) {
        fatal.push({
          day: d, staffId: st.id,
          message: `${st.name} için ${fmtDay(cal, d)} gününe NÖBET kilidi konmuş, ancak bu personel nöbet tutamaz.`,
          suggestion: 'Kilidi kaldırın ya da personelin "Nöbet tutabilir" ayarını açın.',
          code: 'LOCK_CANNOT_NOBET', relax: ['removeLock', 'enableNobet'],
        });
        continue;
      }
      if (!m.avail[i] || (lk === L_M && m.mBan[i])) {
        fatal.push({
          day: d, staffId: st.id,
          message: `${st.name} ${fmtDay(cal, d)} günü ${BLOCK_TR[b.byDay[d]] ?? 'engelli'}; bu güne ${what} kilidi konamaz.`,
          suggestion: 'Kilidi kaldırın veya izin/istek tarihlerini düzenleyin.',
          code: 'LOCK_ON_BLOCKED', relax: b.byDay[d] === 'ISTEK' || b.byDay[d] === 'IZIN_HS' ? ['removeLock', 'editRequest'] : ['removeLock'],
        });
        continue;
      }
      if (lk === L_N) {
        if (!m.nAllowed[i]) {
          const nextTxt = d < D ? `ertesi gün (${fmtDay(cal, d + 1)}) ${BLOCK_TR[b.byDay[d + 1]] ?? 'engelli'}` : 'sonraki ayın 1\'i izin/istek günü';
          fatal.push({
            day: d, staffId: st.id,
            message: `${st.name} için ${fmtDay(cal, d)} NÖBET kilidi çelişkili: nöbet 24 saat sürer ve ${nextTxt}.`,
            suggestion: 'Kilidi başka bir güne taşıyın veya izin/istek tarihini değiştirin.',
            code: 'LOCK_NOBET_BEFORE_BLOCKED', relax: b.byDay[d + 1] === 'ISTEK' || b.byDay[d + 1] === 'IZIN_HS' ? ['removeLock', 'editRequest'] : ['removeLock'],
          });
          continue;
        }
        const ln = lockAt(p, d + 1);
        if (ln === L_N || ln === L_M) {
          fatal.push({
            day: d + 1, staffId: st.id,
            message: `${st.name}: ${fmtDay(cal, d)} NÖBET kilidinin ertesi günü zorunlu dinlenmedir, ancak ${fmtDay(cal, d + 1)} gününe ${ln === L_N ? 'NÖBET' : 'MESAİ'} kilidi konmuş.`,
            suggestion: 'Kilitlerden birini kaldırın.',
            code: 'LOCK_AFTER_NOBET', relax: ['removeLock'],
          });
        }
        if (hardGA) {
          let other: string | null = null;
          if (lockAt(p, d + 2) === L_N) other = `${fmtDay(cal, d + 2)} NÖBET kilidi`;
          else if (d === 1 && m.prevSecond[p]) other = 'önceki ayın sondan bir önceki günündeki nöbet';
          else if (d === 2 && m.prevLast[p]) other = 'önceki ayın son günündeki nöbet';
          if (other) {
            fatal.push({
              day: d, staffId: st.id,
              message: `${st.name}: ${fmtDay(cal, d)} NÖBET kilidi ile ${other} arasında yalnızca bir boş gün var (nöbet – boş – nöbet). Gün aşırı nöbet yasağı nedeniyle bu kilit çelişkilidir.`,
              suggestion: 'Kilitlerden birini kaldırın veya başka bir güne taşıyın.',
              code: 'LOCK_GUN_ASIRI', relax: ['removeLock', 'gunAsiriSoft'],
            });
          }
        }
      }
    }
  }
  for (let d = 1; d <= D; d++) {
    let ln = 0;
    let lm = 0;
    for (let p = 0; p < P; p++) {
      const lk = m.lock[p * S + d + 1];
      if (lk === L_N) ln++;
      else if (lk === L_M) lm++;
    }
    if (ln > m.nDem[d]) {
      fatal.push({
        day: d,
        message: `${fmtDay(cal, d)}: ${ln} kişiye NÖBET kilidi konmuş, ancak o gün nöbet ihtiyacı ${m.nDem[d]}.`,
        suggestion: 'Fazla kilitleri kaldırın veya o günün nöbet ihtiyacını artırın.',
        code: 'LOCK_NOBET_EXCESS', relax: ['removeLock', 'increaseDemand'],
      });
    }
    if (lm > m.mDem[d] && !m.extraOK[d]) {
      fatal.push({
        day: d,
        message: `${fmtDay(cal, d)}: ${lm} kişiye MESAİ kilidi konmuş, ancak o gün mesai ihtiyacı ${m.mDem[d]}${mode === 'exact' ? ' (kesin)' : ' (hafta sonu/tatilde fazladan mesai yazılmaz)'}.`,
        suggestion: 'Fazla kilitleri kaldırın veya o günün mesai ihtiyacını artırın.',
        code: 'LOCK_MESAI_EXCESS', relax: ['removeLock', 'increaseDemand'],
      });
    }
  }
  if (fatal.length) return { fatal };

  // Kapasite: E_d = o gün nöbete yazılabilecekler, A_d = o gün çalışabilecekler
  const E: number[][] = [[]];
  const A: number[][] = [[]];
  for (let d = 1; d <= D; d++) {
    const e: number[] = [];
    const w: number[] = [];
    for (let p = 0; p < P; p++) {
      const i = p * S + d + 1;
      const lk = m.lock[i];
      const nx = lockAt(p, d + 1);
      if (m.nAllowed[i] && (lk === 0 || lk === L_N) && nx !== L_N && nx !== L_M) e.push(p);
      if (m.avail[i] && lk !== L_B && (m.nAllowed[i] || !m.mBan[i])) w.push(p);
    }
    E.push(e);
    A.push(w);
  }
  const unionSize = (...sets: number[][]) => new Set(sets.flat()).size;
  const nobetCapable = m.nobetIdx.length;
  for (let d = 1; d <= D; d++) {
    const n = m.nDem[d];
    const mm = m.mDem[d];
    if (E[d].length < n) {
      fatal.push({
        day: d,
        message: `${fmtDay(cal, d)}: ${n} nöbetçi gerekiyor, ancak o gün nöbete yazılabilecek yalnızca ${E[d].length} kişi var (nöbet tutabilen toplam ${nobetCapable} kişi; diğerleri izin/istek/dinlenme nedeniyle uygun değil).`,
        suggestion: 'Bu günün nöbet ihtiyacını azaltın, izin/istek tarihlerini kaydırın veya bir personelin "Nöbet tutabilir" ayarını açın.',
        code: 'CAP_NOBET',
        ...((u) => ({ unavailable: u, relax: withRequestEdit(['reduceDemand', 'enableNobet', 'addStaff'], u) }))(unavailableOn(m, d, true)),
        need: n, available: E[d].length,
      });
      continue;
    }
    if (A[d].length < n + mm) {
      fatal.push({
        day: d,
        message: `${fmtDay(cal, d)}: ${n} nöbet + ${mm} mesai = ${n + mm} kişi gerekiyor, ancak o gün çalışabilecek yalnızca ${A[d].length} kişi var.`,
        suggestion: 'Bu günün mesai/nöbet ihtiyacını azaltın veya izin/istek tarihlerini kaydırın.',
        code: 'CAP_WORK',
        ...((u) => ({ unavailable: u, relax: withRequestEdit(['reduceDemand', 'addStaff'], u) }))(unavailableOn(m, d, false)),
        need: n + mm, available: A[d].length,
      });
      continue;
    }
    if (d < D && unionSize(E[d], E[d + 1]) < n + m.nDem[d + 1]) {
      fatal.push({
        day: d,
        message: `${fmtDay(cal, d)} ve ertesi gün toplam ${n + m.nDem[d + 1]} nöbet gerekiyor; nöbet sonrası zorunlu dinlenme nedeniyle aynı kişi iki gün üst üste nöbet tutamaz ve iki güne yazılabilecek farklı kişi sayısı yalnızca ${unionSize(E[d], E[d + 1])}.`,
        suggestion: 'Bu iki günden birinin nöbet ihtiyacını azaltın veya nöbet tutabilen personel sayısını artırın.',
        code: 'CAP_TWO_DAYS', relax: ['reduceDemand', 'enableNobet', 'addStaff'],
        need: n + m.nDem[d + 1], available: unionSize(E[d], E[d + 1]),
      });
      continue;
    }
    if (d > 1 && unionSize(E[d - 1], A[d]) < m.nDem[d - 1] + n + mm) {
      fatal.push({
        day: d,
        message: `${fmtDay(cal, d)}: önceki günün ${m.nDem[d - 1]} nöbetçisi dinlenmede olacağından, bu günkü ${n} nöbet + ${mm} mesai ihtiyacı karşılanamıyor (uygun kişi sayısı yetersiz).`,
        suggestion: 'Bu günün mesai ihtiyacını veya önceki günün nöbet ihtiyacını azaltın.',
        code: 'CAP_AFTER_REST', relax: ['reduceDemand', 'addStaff'],
        need: m.nDem[d - 1] + n + mm, available: unionSize(E[d - 1], A[d]), unavailable: unavailableOn(m, d, false),
      });
      continue;
    }
    if (hardGA && d + 2 <= D && unionSize(E[d], E[d + 1], E[d + 2]) < n + m.nDem[d + 1] + m.nDem[d + 2]) {
      const need3 = n + m.nDem[d + 1] + m.nDem[d + 2];
      fatal.push({
        day: d,
        message: `Gün aşırı nöbet yasağı (nöbet – boş – nöbet) bu personel ve ihtiyaçla sağlanamıyor: ${fmtDay(cal, d)} ile başlayan 3 günde toplam ${need3} nöbet gerekiyor; bir kişi bu 3 günde en fazla bir nöbet tutabildiğinden ${need3} farklı kişi gerekir, ancak uygun kişi sayısı ${unionSize(E[d], E[d + 1], E[d + 2])}.`,
        suggestion: GA_SUGGESTION,
        code: 'CAP_GUN_ASIRI', relax: ['gunAsiriSoft', 'reduceDemand', 'enableNobet', 'addStaff'],
        need: need3, available: unionSize(E[d], E[d + 1], E[d + 2]),
      });
      continue;
    }
  }
  if (P > 0 && nobetCapable === 0) {
    let tot = 0;
    for (let d = 1; d <= D; d++) tot += m.nDem[d];
    if (tot > 0 && !fatal.length) {
      fatal.push({
        message: 'Nöbet tutabilen hiçbir personel yok, ancak nöbet ihtiyacı tanımlı.',
        suggestion: 'En az bir personelin "Nöbet tutabilir" ayarını açın veya nöbet ihtiyacını sıfırlayın.',
        code: 'NO_NOBET_STAFF', relax: ['enableNobet', 'reduceDemand', 'addStaff'],
      });
    }
  }
  return { fatal };
}

// ---------------------------------------------------------------------------
// Kurucu arama (geri izlemeli)
// ---------------------------------------------------------------------------

interface ConstructResult {
  a: Int8Array | null;
  failCount: Int32Array;
  aborted: boolean;
}

function constructNobet(m: Model, hardGA: boolean, rng: () => number, nodeLimit: number): ConstructResult {
  const { P, D, S } = m;
  const a = initialArray(m);
  const failCount = new Int32Array(D + 2);
  let nodes = 0;
  let aborted = false;
  // Beklenen nöbet payı (uygun gün sayısına orantılı)
  const avDays = new Float64Array(P);
  let totAv = 0;
  let totDem = 0;
  for (let d = 1; d <= D; d++) totDem += m.nDem[d];
  for (const p of m.nobetIdx) {
    if (m.fixedCount[p] >= 0) {
      totDem -= m.fixedCount[p];
      continue;
    }
    for (let d = 1; d <= D; d++) if (m.nAllowed[p * S + d + 1]) avDays[p]++;
    totAv += avDays[p];
  }
  const share = new Float64Array(P);
  for (const p of m.nobetIdx) share[p] = m.fixedCount[p] >= 0 ? m.fixedCount[p] : totAv > 0 ? (Math.max(0, totDem) * avDays[p]) / totAv : 0;
  // locksFrom[p*S+d]: d..D arasındaki NÖBET kilidi sayısı; allowFrom: d..D arasında nöbete uygun gün sayısı
  const locksFrom = new Int32Array(P * S + 2);
  const allowFrom = new Int32Array(P * S + 2);
  for (let p = 0; p < P; p++) {
    for (let d = D; d >= 1; d--) {
      const i = p * S + d + 1;
      locksFrom[i] = locksFrom[i + 1] + (m.lock[i] === L_N ? 1 : 0);
      allowFrom[i] = allowFrom[i + 1] + (m.nAllowed[i] && (m.lock[i] === 0 || m.lock[i] === L_N) ? 1 : 0);
    }
  }
  const fixedOK = (d: number): boolean => {
    // d gününe kadar (d dahil) seçimler yapıldı: kalan günlerde istenen sayıya ulaşılabilir mi?
    for (const p of m.nobetIdx) {
      const fc = m.fixedCount[p];
      if (fc < 0) continue;
      const need = fc - cnt[p];
      if (need < 0) return false;
      if (d >= D) {
        if (need !== 0) return false;
      } else if (need > allowFrom[p * S + d + 2]) return false;
    }
    return true;
  };
  const cnt = new Float64Array(P);
  const noise = new Float64Array(P);

  const lockAt = (p: number, d: number) => (d >= 1 && d <= D ? m.lock[p * S + d + 1] : 0);
  const isN = (p: number, d: number) => a[p * S + d + 1] === NB;

  const candN = (p: number, d: number): boolean => {
    const i = p * S + d + 1;
    if (!m.nAllowed[i]) return false;
    const lk = m.lock[i];
    if (lk && lk !== L_N) return false;
    if (a[i - 1] === NB) return false;
    if (hardGA && a[i - 2] === NB) return false;
    const nx = lockAt(p, d + 1);
    if (nx === L_N || nx === L_M) return false;
    if (hardGA && lockAt(p, d + 2) === L_N) return false;
    const fc = m.fixedCount[p];
    if (fc >= 0 && lk !== L_N && cnt[p] + locksFrom[i] >= fc) return false;
    return true;
  };
  const canWork = (p: number, d: number) => {
    const i = p * S + d + 1;
    return m.avail[i] === 1 && !m.mBan[i] && m.lock[i] !== L_B;
  };

  /** d gününün seçimi yapılmışken d ve sonrası için ileri bakış */
  const lookahead = (d: number): boolean => {
    // d günü mesai kapasitesi
    let mAv = 0;
    for (let p = 0; p < P; p++) {
      if (canWork(p, d) && !isN(p, d) && !isN(p, d - 1)) mAv++;
    }
    if (mAv < m.mDem[d]) return false;
    if (d + 1 > D) return true;
    const d1 = d + 1;
    let e1 = 0;
    let w1 = 0;
    const inE1 = new Uint8Array(P);
    for (let p = 0; p < P; p++) {
      if (lockAt(p, d1) === L_N && !candN(p, d1)) return false;
      if (candN(p, d1)) {
        e1++;
        inE1[p] = 1;
      }
      if (canWork(p, d1) && !isN(p, d)) w1++;
    }
    if (e1 < m.nDem[d1] || w1 < m.nDem[d1] + m.mDem[d1]) return false;
    if (d + 2 > D) return true;
    const d2 = d + 2;
    let u = e1;
    for (let p = 0; p < P; p++) {
      if (inE1[p]) continue;
      const i = p * S + d2 + 1;
      if (m.nAllowed[i] && (m.lock[i] === 0 || m.lock[i] === L_N) && !(hardGA && isN(p, d))) u++;
    }
    return u >= m.nDem[d1] + m.nDem[d2];
  };

  const dfs = (d: number): boolean => {
    if (d > D) return true;
    if (++nodes > nodeLimit) {
      aborted = true;
      return false;
    }
    const need = m.nDem[d];
    const req: number[] = [];
    const opt: number[] = [];
    for (let p = 0; p < P; p++) {
      const c = candN(p, d);
      if (lockAt(p, d) === L_N) {
        if (!c) {
          failCount[d]++;
          return false;
        }
        req.push(p);
      } else if (c) opt.push(p);
    }
    const k = need - req.length;
    if (k < 0 || opt.length < k) {
      failCount[d]++;
      return false;
    }
    const frac = d / D;
    for (const p of opt) noise[p] = rng() * 0.9;
    opt.sort((x, y) => cnt[x] - share[x] * frac + noise[x] - (cnt[y] - share[y] * frac + noise[y]));
    for (const p of req) {
      a[p * S + d + 1] = NB;
      cnt[p]++;
    }
    let tried = 0;
    const chosen: number[] = [];
    const MAX_TRY = 24;
    const rec = (start: number): boolean => {
      if (aborted) return false;
      if (chosen.length === k) {
        tried++;
        if (lookahead(d) && fixedOK(d) && dfs(d + 1)) return true;
        return false;
      }
      for (let j = start; j <= opt.length - (k - chosen.length); j++) {
        if (tried >= MAX_TRY || aborted) return false;
        const p = opt[j];
        chosen.push(p);
        a[p * S + d + 1] = NB;
        cnt[p]++;
        if (rec(j + 1)) return true;
        chosen.pop();
        a[p * S + d + 1] = 0;
        cnt[p]--;
      }
      return false;
    };
    if (rec(0)) return true;
    for (const p of req) {
      a[p * S + d + 1] = 0;
      cnt[p]--;
    }
    failCount[d]++;
    return false;
  };

  const ok = dfs(1);
  return { a: ok ? a : null, failCount, aborted };
}

/**
 * İkinci kurucu strateji: nöbet katmanı için "min-conflicts" onarımı (tabu + gürültü).
 * Her gün tam ihtiyaç kadar uygun kişi yazılır; ihlaller (nöbet ertesi nöbet, gün aşırı,
 * ertesi gün kilidi, istenen nöbet sayısı sapması, dinlenme yüzünden mesai kapasitesi açığı)
 * sıfırlanana kadar bir gündeki nöbetçi başka bir uygun kişiyle değiştirilir.
 */
function repairNobet(m: Model, hardGA: boolean, rng: () => number, maxSteps: number): Int8Array | null {
  const { P, D, S } = m;
  const a = initialArray(m);
  const lockAt = (p: number, d: number) => (d >= 1 && d <= D ? m.lock[p * S + d + 1] : 0);
  const req: number[][] = [[]];
  const cand: number[][] = [[]];
  const cnt = new Int32Array(P);
  for (let d = 1; d <= D; d++) {
    const r: number[] = [];
    const c: number[] = [];
    for (let p = 0; p < P; p++) {
      const i = p * S + d + 1;
      if (m.lock[i] === L_N) r.push(p);
      else if (m.nAllowed[i] && m.lock[i] === 0) c.push(p);
    }
    req.push(r);
    cand.push(c);
    if (r.length > m.nDem[d] || r.length + c.length < m.nDem[d]) return null;
  }
  // başlangıç: dengeli doldurma (en az nöbetli / istenen sayıya en uzak olan önce)
  const want = (p: number) => (m.fixedCount[p] >= 0 ? m.fixedCount[p] : 99);
  for (let d = 1; d <= D; d++) {
    for (const p of req[d]) {
      a[p * S + d + 1] = NB;
      cnt[p]++;
    }
    const pool = cand[d].slice();
    for (let k = req[d].length; k < m.nDem[d]; k++) {
      let best = -1;
      let bv = Infinity;
      for (let j = 0; j < pool.length; j++) {
        const p = pool[j];
        if (a[p * S + d + 1] === NB) continue;
        const i = p * S + d + 1;
        let v = cnt[p] - (want(p) - cnt[p] > 0 && want(p) < 99 ? 5 : 0) + rng() * 0.5;
        if (a[i - 1] === NB) v += 10;
        if (a[i - 2] === NB) v += hardGA ? 10 : 1;
        if (cnt[p] >= want(p)) v += 20;
        if (v < bv) {
          bv = v;
          best = p;
        }
      }
      a[best * S + d + 1] = NB;
      cnt[best]++;
    }
  }
  const personConf = (p: number): number => {
    const base = p * S + 1;
    let c = 0;
    let n = 0;
    for (let d = 1; d <= D; d++) {
      if (a[base + d] !== NB) continue;
      n++;
      if (a[base + d - 1] === NB) c++; // önceki gün nöbet (önceki ay dahil)
      if (hardGA && a[base + d - 2] === NB) c++;
      const nx = lockAt(p, d + 1);
      if (nx === L_N || nx === L_M) c++;
    }
    if (m.fixedCount[p] >= 0) c += Math.abs(n - m.fixedCount[p]);
    return c;
  };
  const dayConf = (d: number): number => {
    if (d < 1 || d > D) return 0;
    let av = 0;
    for (let p = 0; p < P; p++) {
      const i = p * S + d + 1;
      if (m.avail[i] && !m.mBan[i] && m.lock[i] !== L_B && a[i] !== NB && a[i - 1] !== NB) av++;
    }
    return Math.max(0, m.mDem[d] - av);
  };
  const pc = new Int32Array(P);
  let total = 0;
  for (let p = 0; p < P; p++) total += pc[p] = personConf(p);
  const dc = new Int32Array(D + 2);
  for (let d = 1; d <= D; d++) total += dc[d] = dayConf(d);
  const tabu = new Int32Array(P * S);
  const isN = (p: number, d: number) => a[p * S + d + 1] === NB;
  const tenure = 6 + Math.floor(P / 2);

  /** gün e'de x yerine y: delta'yı hesapla, uygula (kalıcı) */
  const swapDelta = (e: number, x: number, y: number): number => {
    a[x * S + e + 1] = 0;
    a[y * S + e + 1] = NB;
    cnt[x]--;
    cnt[y]++;
    const nx = personConf(x);
    const ny = personConf(y);
    const n0 = dayConf(e);
    const n1 = dayConf(e + 1);
    return nx - pc[x] + ny - pc[y] + n0 - dc[e] + n1 - dc[e + 1];
  };
  const undoSwap = (e: number, x: number, y: number) => {
    a[x * S + e + 1] = NB;
    a[y * S + e + 1] = 0;
    cnt[x]++;
    cnt[y]--;
  };
  const commit = (e: number, x: number, y: number) => {
    total -= pc[x] + pc[y] + dc[e] + (e + 1 <= D ? dc[e + 1] : 0);
    pc[x] = personConf(x);
    pc[y] = personConf(y);
    dc[e] = dayConf(e);
    if (e + 1 <= D) dc[e + 1] = dayConf(e + 1);
    total += pc[x] + pc[y] + dc[e] + (e + 1 <= D ? dc[e + 1] : 0);
  };
  /** gün e'de x'i (nöbetçi, kilitsiz) en iyi y ile değiştir */
  const bestReplace = (e: number, x: number, step: number): boolean => {
    let best = -1;
    let bd = Infinity;
    for (const y of cand[e]) {
      if (isN(y, e) || y === x) continue;
      const dlt = swapDelta(e, x, y) + rng() * 0.3;
      undoSwap(e, x, y);
      const isTabu = tabu[y * S + e] > step;
      if (isTabu && dlt >= 0) continue;
      if (dlt < bd) {
        bd = dlt;
        best = y;
      }
    }
    if (best < 0) return false;
    if (rng() < 0.08) {
      const opts = cand[e].filter((y) => !isN(y, e));
      if (opts.length) best = opts[Math.floor(rng() * opts.length)];
    }
    swapDelta(e, x, best);
    commit(e, x, best);
    tabu[x * S + e] = step + tenure;
    return true;
  };
  /** gün e'de y'yi içeri al, en iyi x'i çıkar */
  const bestEject = (e: number, y: number, step: number): boolean => {
    let best = -1;
    let bd = Infinity;
    for (let x = 0; x < P; x++) {
      if (!isN(x, e) || m.lock[x * S + e + 1] === L_N) continue;
      const dlt = swapDelta(e, x, y) + rng() * 0.3;
      undoSwap(e, x, y);
      if (dlt < bd) {
        bd = dlt;
        best = x;
      }
    }
    if (best < 0) return false;
    swapDelta(e, best, y);
    commit(e, best, y);
    tabu[best * S + e] = step + tenure;
    return true;
  };

  const confl: number[] = [];
  for (let step = 0; step < maxSteps; step++) {
    if (total === 0) return a;
    // ihlalli bir öğe seç
    confl.length = 0;
    for (let p = 0; p < P; p++) if (pc[p] > 0) confl.push(p);
    const dayList: number[] = [];
    for (let d = 1; d <= D; d++) if (dc[d] > 0) dayList.push(d);
    const pickDay = dayList.length && (!confl.length || rng() < 0.5);
    if (pickDay) {
      const d = dayList[Math.floor(rng() * dayList.length)];
      // d günü veya d-1 nöbetçilerinden birini değiştir
      const opts: [number, number][] = [];
      for (const e of [d, d - 1]) {
        if (e < 1) continue;
        for (let x = 0; x < P; x++) if (isN(x, e) && m.lock[x * S + e + 1] !== L_N) opts.push([e, x]);
      }
      if (!opts.length) continue;
      const [e, x] = opts[Math.floor(rng() * opts.length)];
      bestReplace(e, x, step);
      continue;
    }
    const p = confl[Math.floor(rng() * confl.length)];
    const fc = m.fixedCount[p];
    if (fc >= 0 && cnt[p] < fc && rng() < 0.5) {
      const days = cand.map((c, e) => (e > 0 && c.includes(p) && !isN(p, e) ? e : 0)).filter((e) => e > 0);
      if (days.length) bestEject(days[Math.floor(rng() * days.length)], p, step);
      continue;
    }
    // p'nin ihlalli nöbetlerinden birini başkasına ver
    const bad: number[] = [];
    const base = p * S + 1;
    for (let d = 1; d <= D; d++) {
      if (a[base + d] !== NB || m.lock[base + d] === L_N) continue;
      const nx = lockAt(p, d + 1);
      if (
        a[base + d - 1] === NB || a[base + d + 1] === NB || (hardGA && (a[base + d - 2] === NB || a[base + d + 2] === NB)) ||
        nx === L_N || nx === L_M || (fc >= 0 && cnt[p] > fc)
      ) bad.push(d);
    }
    if (!bad.length) {
      // ihlal yalnızca komşu kilitli nöbetten kaynaklanıyor olabilir: rastgele bir nöbetini taşı
      const mine: number[] = [];
      for (let d = 1; d <= D; d++) if (a[base + d] === NB && m.lock[base + d] !== L_N) mine.push(d);
      if (mine.length) bestReplace(mine[Math.floor(rng() * mine.length)], p, step);
      continue;
    }
    bestReplace(bad[Math.floor(rng() * bad.length)], p, step);
  }
  return total === 0 ? a : null;
}

/** Nöbetler yerleştikten sonra mesai: kilitliler + en düşük net saatliler; 'min' modda dengeleyici ek mesai. */
function fillMesai(m: Model, a: Int8Array, rng: () => number): boolean {
  const { P, D, S } = m;
  const net = new Float64Array(P);
  for (let p = 0; p < P; p++) {
    net[p] = m.baseNet[p];
    for (let d = 1; d <= D; d++) if (a[p * S + d + 1] === NB) net[p] += m.cN[d];
  }
  const order: number[] = [];
  for (let d = 1; d <= D; d++) order.push(d);
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [order[i], order[j]] = [order[j], order[i]];
  }
  const canM = (p: number, d: number) => {
    const i = p * S + d + 1;
    return m.avail[i] === 1 && !m.mBan[i] && a[i] === 0 && a[i - 1] !== NB && m.lock[i] !== L_B && m.lock[i] !== L_N;
  };
  for (const d of order) {
    let c = 0;
    for (let p = 0; p < P; p++) {
      const i = p * S + d + 1;
      if (m.lock[i] === L_M) {
        if (!canM(p, d)) return false;
        a[i] = MS;
        net[p] += m.cM[d];
        c++;
      }
    }
    const cands: number[] = [];
    for (let p = 0; p < P; p++) if (canM(p, d)) cands.push(p);
    cands.sort((x, y) => net[x] - net[y] || x - y);
    for (const p of cands) {
      if (c >= m.mDem[d]) break;
      a[p * S + d + 1] = MS;
      net[p] += m.cM[d];
      c++;
    }
    if (c < m.mDem[d]) return false;
  }
  // 'min' modu: en düşük net saatliye ek mesai (aralığı daraltıyorsa)
  for (let guard = 0; guard < P * D; guard++) {
    let lo = 0;
    let hi = 0;
    for (let p = 1; p < P; p++) {
      if (net[p] < net[lo]) lo = p;
      if (net[p] > net[hi]) hi = p;
    }
    let best = -1;
    for (let d = 1; d <= D; d++) {
      if (!m.extraOK[d] || !canM(lo, d)) continue;
      if (net[lo] + m.cM[d] > net[hi]) continue;
      best = d;
      if (rng() < 0.3) break;
    }
    if (best < 0) break;
    a[lo * S + best + 1] = MS;
    net[lo] += m.cM[best];
  }
  return true;
}

// ---------------------------------------------------------------------------
// Amaç ve yerel arama
// ---------------------------------------------------------------------------

const TL = 30;
/**
 * `settings.gunAsiriRule` tanımlıysa demet computeTuple'daki `lex` dalında kurulur (uygulamanın
 * kullandığı sıra; sunucuyla aynı: [sert boşluk] → gün aşırı → [esnek boşluk] → nöbet sayısı →
 * fazla mesai → hafta sonu/tatil → boş blok → mesai dağılımı). Aşağıdaki sıra eski davranıştır.
 *
 * Amaç demeti (küçük daha iyi), sözlük sıralı. GÜNCEL indeksler (computeTuple):
 *  0 uzun boşluk aşımı Σ max(0, uzunluk − maxGap)² (her iki modda en üst; 'hard'da sonuç 0 olmalı;
 *    kare: uzun boşluklar da kendi aralarında eşitlenir)
 *  1-4 net fazla mesai eşitliği, 5-6 nöbet sayısı eşitliği, 7-10 hafta sonu / tatil nöbet eşitliği
 * 11 gün aşırı sayısı (yalnız 'soft'/onaylı modda > 0)
 * 12 en uzun boşlukların en büyüğü  13 en uzun boşluk aralığı (kişiler arası)  14 Σ boşluk²
 * 15-19 mesai sayısı / boş gün eşitliği, 20 nöbet–boş–mesai, 21-22 hafta sonu/tatil kare sapma,
 * 23 yayılım, 24 ek mesai (aşağıdaki eski açıklamadaki T3..T7; indeksler kaydırılmıştır).
 *
 * Eski açıklama (indeksler kaydırılmadan önceki sıra):
 *  T1 (net fazla mesai eşitliği):
 *  0 tüm personel net aralığı (dk)
 *  1 nöbet tutabilenler arasında net aralığı   2 nöbet tutabilenler net kare sapma
 *  3 tüm personel net kare sapma (P·Σx²−(Σx)²)
 *    (Herkes nöbet tutabiliyorsa 1 = 0 ve 2 = 3 olur → davranış tek anahtarlı T1 ile aynıdır.
 *     Yalnız-mesai personel genel aralığı yapısal olarak sabitlediğinde, 1-2 nöbetçi grubunu kendi
 *     içinde eşitler; ör. 'min' modda düşük kalanlara ek mesai yazılır.)
 *  4 T2 nöbet sayısı aralığı    5 T2 kare sapma           (yalnız nöbet tutabilenler)
 *  6 T3 mesai sayısı aralığı    7 T3 kare sapma
 *  8 T4 boş gün aralığı         9 T4 kare sapma          10 boş hafta sonu kare sapma
 * 11 T5 gün aşırı (nöbet–boş–nöbet) sayısı ('hard' modda daima 0)
 * 12 T5 nöbet–boş–mesai sayısı (serbest ama istenmez)
 * 13 T6 hafta sonu nöbet kare sapma  14 tatil görevi kare sapma  15 nöbet yayılım cezası
 * 16 T7 toplam ek mesai
 */
function lexLess(x: Float64Array, y: Float64Array): boolean {
  for (let k = 0; k < TL; k++) {
    const dx = x[k] - y[k];
    if (dx < -1e-7) return true;
    if (dx > 1e-7) return false;
  }
  return false;
}
function lexCmp(x: Float64Array, y: Float64Array): number {
  for (let k = 0; k < TL; k++) {
    const dx = x[k] - y[k];
    if (dx < -1e-7) return -1;
    if (dx > 1e-7) return 1;
  }
  return 0;
}

class Engine {
  m: Model;
  hardGA: boolean;
  a: Int8Array;
  nCnt: Int32Array;
  mCnt: Int32Array;
  extras = 0;
  net: Float64Array;
  nb: Int32Array;
  ms: Int32Array;
  free: Int32Array;
  freeWE: Int32Array;
  ga: Int32Array;
  rtm: Int32Array;
  weN: Int32Array;
  hol: Int32Array;
  holN: Int32Array;
  spread: Float64Array;
  /** boşluk: aşım, en uzun, kareler toplamı */
  gEx: Int32Array;
  gMax: Int32Array;
  gSq: Int32Array;
  /** uzun boş blok, 4'lü ardışık mesai, haftalık mesai kareleri, yoğun hafta, haftalık aşım kareleri */
  heavy: Int32Array;
  load: Int32Array;
  blk: Int32Array;
  run4: Int32Array;
  wkMax: Int32Array;
  tuple = new Float64Array(TL);
  energy = 0;
  // değişiklik günlüğü
  chP: number[] = [];
  chD: number[] = [];
  chOld: number[] = [];
  // kişi geri alma
  savedP: number[] = [];
  savedVals: number[][] = [];
  touched: Uint8Array;
  P: number;
  D: number;
  S: number;
  P2: number;
  NP2: number;

  useRtm: boolean;

  constructor(m: Model, a: Int8Array, hardGA: boolean, useRtm = true) {
    this.m = m;
    this.useRtm = useRtm;
    this.hardGA = hardGA;
    this.a = a;
    this.P = m.P;
    this.D = m.D;
    this.S = m.S;
    this.P2 = Math.max(1, m.P * m.P);
    this.NP2 = Math.max(1, m.eqIdx.length * m.eqIdx.length);
    const P = m.P;
    this.nCnt = new Int32Array(m.D + 3);
    this.mCnt = new Int32Array(m.D + 3);
    this.net = new Float64Array(P);
    this.nb = new Int32Array(P);
    this.ms = new Int32Array(P);
    this.free = new Int32Array(P);
    this.freeWE = new Int32Array(P);
    this.ga = new Int32Array(P);
    this.rtm = new Int32Array(P);
    this.weN = new Int32Array(P);
    this.hol = new Int32Array(P);
    this.holN = new Int32Array(P);
    this.spread = new Float64Array(P);
    this.gEx = new Int32Array(P);
    this.gMax = new Int32Array(P);
    this.gSq = new Int32Array(P);
    this.blk = new Int32Array(P);
    this.run4 = new Int32Array(P);
    this.wkMax = new Int32Array(P);
    this.heavy = new Int32Array(P);
    this.load = new Int32Array(P);
    this.touched = new Uint8Array(P);
    this.recomputeAll();
  }

  recomputeAll() {
    const { P, D, S, m, a } = this;
    this.nCnt.fill(0);
    this.mCnt.fill(0);
    for (let d = 1; d <= D; d++) {
      for (let p = 0; p < P; p++) {
        const s = a[p * S + d + 1];
        if (s === NB) this.nCnt[d]++;
        else if (s === MS) this.mCnt[d]++;
      }
    }
    this.extras = 0;
    for (let d = 1; d <= D; d++) this.extras += Math.max(0, this.mCnt[d] - m.mDem[d]);
    for (let p = 0; p < P; p++) this.recomputePerson(p);
    this.computeTuple();
  }

  recomputePerson(p: number) {
    const { D, S, m, a } = this;
    const base = p * S + 1;
    let net = m.baseNet[p];
    let nb = 0;
    let ms = 0;
    let free = 0;
    let fwe = 0;
    let ga = 0;
    let rtm = 0;
    let weN = 0;
    let hol = 0;
    let holN = 0;
    let last = -1;
    let first = -1;
    let sumG = 0;
    let sumG2 = 0;
    for (let d = 1; d <= D; d++) {
      const i = base + d;
      const s = a[i];
      if (s === NB) {
        nb++;
        net += m.cN[d];
        if (m.weekend[d]) weN++;
        if (m.holidayKind[d]) {
          hol++;
          holN++;
        }
        if (a[i - 2] === NB) ga++;
        if (last >= 0) {
          const g = d - last;
          sumG += g;
          sumG2 += g * g;
        } else first = d;
        last = d;
      } else if (s === MS) {
        ms++;
        net += m.cM[d];
        if (m.holidayKind[d]) hol++;
        if (a[i - 2] === NB) rtm++;
      } else if (!m.izin[i]) {
        free++;
        if (m.weekend[d]) fwe++;
      }
    }
    this.net[p] = net;
    this.nb[p] = nb;
    this.ms[p] = ms;
    this.free[p] = free;
    this.freeWE[p] = fwe;
    this.ga[p] = ga;
    this.rtm[p] = rtm;
    this.weN[p] = weN;
    this.hol[p] = hol;
    this.holN[p] = holN;
    // yayılım: ardışık nöbet aralıklarının ideal aralıktan (D/nb) kare sapması
    if (nb >= 2) {
      const ideal = D / nb;
      const k = nb - 1;
      // Σ(g-ideal)² = Σg² − 2·ideal·Σg + k·ideal²
      this.spread[p] = sumG2 - 2 * ideal * sumG + k * ideal * ideal;
      void first;
    } else this.spread[p] = 0;
    // boşluklar (gaps.ts ile aynı tanım)
    let gEx = 0;
    let gMax = 0;
    let gSq = 0;
    const mg = m.maxGap;
    const lex = m.lex;
    const block = lex?.eqGaps ? lex.block : 0;
    let blk = 0;
    // boş dizi ay içinde bir görevden sonra mı başladı (iki görev arasındaki boşluk sayılır)
    let afterWork = false;
    if (mg > 0 || block > 0) {
      let len = m.gCarry[p];
      let inM = 0;
      for (let d = 1; d <= D; d++) {
        const i = base + d;
        const s = a[i];
        let close = false;
        const worked = s === NB || s === MS;
        if (worked) close = true;
        else {
          const c = m.gcls[i];
          if (c === G_SKIP) continue;
          if (c === G_BREAK) close = true;
          else {
            len++;
            inM++;
          }
        }
        if (close) {
          if (inM > 0) {
            if (len > gMax) gMax = len;
            gSq += len * len;
            if (mg > 0 && len > mg) gEx += (len - mg) * (len - mg);
            if (block > 0 && worked && afterWork && inM === block) blk++;
          }
          afterWork = worked;
          len = 0;
          inM = 0;
        }
      }
      if (inM > 0) {
        if (len > gMax) gMax = len;
        gSq += len * len;
        if (mg > 0 && len > mg) gEx += (len - mg) * (len - mg);
      }
    }
    let run4 = 0;
    let wkMax = 0;
    if (lex?.spreadMesai) {
      // elle verilen (kilitli) mesai günleri sayılmaz
      let run = 0;
      let locked = 0;
      let inWeek = 0;
      // wkMax artık haftalık mesai sayılarının kareleri toplamıdır: 9 mesai bir haftaya yığılmasın
      for (let d = 1; d <= D; d++) {
        const i = base + d;
        const isM = a[i] === MS;
        const isLocked = m.lock[i] === L_M;
        if (d === 1 || m.week[d] !== m.week[d - 1]) inWeek = 0;
        if (isM && !isLocked) wkMax += 2 * inWeek++ + 1;
        if (isM) {
          run++;
          if (isLocked) locked++;
          if (run >= 4) {
            if (locked < 4) run4++;
            // pencerenin dışına çıkan günün kilidini düş
            if (m.lock[i - 3] === L_M) locked--;
          }
        } else {
          run = 0;
          locked = 0;
        }
      }
    }
    // haftalık düzen: aşımın karesi ve "çok mesai + o hafta sonu nöbet" haftaları
    let heavy = 0;
    let load = 0;
    if (lex && lex.perN > 0) {
      let shifts = 0;
      let duties = 0;
      let weekendDuty = false;
      for (let d = 1; d <= D; d++) {
        const s = a[base + d];
        if (s === MS) shifts++;
        else if (s === NB) {
          duties++;
          if (m.weekend[d]) weekendDuty = true;
        }
        if (d === D || m.week[d + 1] !== m.week[d]) {
          const over = Math.max(0, shifts - lex.perM) + Math.max(0, duties - lex.perN);
          load += over * over;
          if (weekendDuty && shifts > lex.perM) heavy++;
          shifts = 0;
          duties = 0;
          weekendDuty = false;
        }
      }
    }
    this.heavy[p] = heavy;
    this.load[p] = load;
    this.blk[p] = blk;
    this.run4[p] = run4;
    this.wkMax[p] = wkMax;
    this.gEx[p] = gEx;
    this.gMax[p] = gMax;
    this.gSq[p] = gSq;
  }

  computeTuple() {
    const { P, m } = this;
    const t = this.tuple;
    let nMin = Infinity, nMax = -Infinity, nS = 0, nS2 = 0;
    let mMin = Infinity, mMax = -Infinity, mS = 0, mS2 = 0;
    let fMin = Infinity, fMax = -Infinity, fS = 0, fS2 = 0;
    let wS = 0, wS2 = 0, hS = 0, hS2 = 0, gaT = 0, rtmT = 0, spr = 0;
    for (let p = 0; p < P; p++) {
      const x = this.net[p];
      if (x < nMin) nMin = x;
      if (x > nMax) nMax = x;
      nS += x;
      nS2 += x * x;
      const y = this.ms[p];
      if (y < mMin) mMin = y;
      if (y > mMax) mMax = y;
      mS += y;
      mS2 += y * y;
      const f = this.free[p];
      if (f < fMin) fMin = f;
      if (f > fMax) fMax = f;
      fS += f;
      fS2 += f * f;
      const w = this.freeWE[p];
      wS += w;
      wS2 += w * w;
      const h = this.hol[p];
      hS += h;
      hS2 += h * h;
      gaT += this.ga[p];
      rtmT += this.rtm[p];
    }
    let bMin = Infinity, bMax = -Infinity, bS = 0, bS2 = 0, eS = 0, eS2 = 0;
    let gMin = Infinity, gMax = -Infinity, gS = 0, gS2 = 0;
    let wkMin = Infinity, wkMax = -Infinity, hnMin = Infinity, hnMax = -Infinity, hnS = 0, hnS2 = 0;
    // eşitlik grubu: nöbet tutabilen ve kişiye özel nöbet sayısı istenmemiş olanlar
    const NI = m.eqIdx;
    for (let j = 0; j < NI.length; j++) {
      const p = NI[j];
      const x = this.net[p];
      if (x < gMin) gMin = x;
      if (x > gMax) gMax = x;
      gS += x;
      gS2 += x * x;
      const b = this.nb[p];
      if (b < bMin) bMin = b;
      if (b > bMax) bMax = b;
      bS += b;
      bS2 += b * b;
      const e = this.weN[p];
      if (e < wkMin) wkMin = e;
      if (e > wkMax) wkMax = e;
      eS += e;
      eS2 += e * e;
      const h = this.holN[p];
      if (h < hnMin) hnMin = h;
      if (h > hnMax) hnMax = h;
      hnS += h;
      hnS2 += h * h;
    }
    for (const p of m.nobetIdx) spr += this.spread[p];
    const NP = NI.length;
    // Yeni sırada hafta sonu eşitliği eşitlik grubuna değil, nöbet tutabilen herkese bakar
    const eqW = m.equalizeWeekend && (m.lex ? m.nobetIdx.length > 1 : NP > 0);
    const eqH = m.equalizeHoliday && NP > 0;
    if (m.lex) {
      let gaPeak = 0, gEx = 0, gMaxAll = 0, gSqAll = 0, runT = 0, wkT = 0, owed = 0, without = 0, heavyT = 0, heavySq = 0, loadT = 0;
      for (let p = 0; p < P; p++) {
        if (this.ga[p] > gaPeak) gaPeak = this.ga[p];
        gEx += this.gEx[p];
        if (this.gMax[p] > gMaxAll) gMaxAll = this.gMax[p];
        gSqAll += this.gSq[p];
        // yalnız mesai tutan kişinin hedefin altında kaldığı dakikalar
        if (!m.canNobet[p] && this.net[p] < 0) owed -= this.net[p];
      }
      for (let j = 0; j < NP; j++) {
        const p = NI[j];
        runT += this.run4[p];
        wkT += this.wkMax[p];
        heavyT += this.heavy[p];
        heavySq += this.heavy[p] * this.heavy[p];
        loadT += this.load[p];
        if (this.blk[p] === 0) without++;
      }
      // Hafta sonu: nöbet tutabilen herkesin sayılarının kareleri toplamı (sunucuyla aynı ölçüt)
      let weSq = 0;
      for (const p of m.nobetIdx) weSq += this.weN[p] * this.weN[p];
      const { countGA, gapFirst, eqNobet, eqOvertime, eqGaps, otCap, capFirst } = m.lex;
      const ga = countGA ? gaT : 0;
      const peak = countGA ? gaPeak : 0;
      const on = (v: boolean, x: number) => (v ? x : 0);
      const rN = NP ? bMax - bMin : 0;
      const vN = NP * bS2 - bS * bS;
      const rAll = P ? nMax - nMin : 0;
      const rGrp = NP ? gMax - gMin : 0;
      const vGrp = NP * gS2 - gS * gS;
      const vAll = P * nS2 - nS * nS;
      const hn = on(eqH, hnMax - hnMin);
      const hnV = on(eqH, NP * hnS2 - hnS * hnS);
      const none = on(eqGaps, without);
      const rM = P ? mMax - mMin : 0;
      const vM = P * mS2 - mS * mS;
      const rtm = this.useRtm ? rtmT : 0;
      // Önce sınırlar (nöbet farkı en çok 1, mesai farkı en çok bir birim), sonra gün aşırı
      const nbOver = eqNobet ? Math.max(0, rN - 1) : 0;
      const otOver = otCap > 0 && NP > 1 ? Math.max(0, rGrp - otCap) : 0;
      // Anahtar açıkken hafta sonu eşitliği de gün aşırıdan önce gelir (sunucuyla aynı sıra)
      const we = eqW ? weSq : 0;
      const duty = capFirst ? [nbOver, otOver, we, ga, peak] : [ga, peak, nbOver, otOver, we];
      const order = [
        ...(gapFirst ? [gEx, ...duty] : [...duty, gEx]),
        // önce yoğun hafta sayısı, eşitlikte kişiler arasında dağılım
        1000 * heavyT + heavySq, loadT, owed,
        on(eqNobet, rN), on(eqNobet, vN),
        on(eqOvertime, rGrp), on(eqOvertime, vGrp), on(eqOvertime, rAll), on(eqOvertime, vAll),
        hn, hnV, none, runT, wkT, on(!eqW, weSq),
        rtm, this.extras, rM, vM, gMaxAll, gSqAll,
        P ? fMax - fMin : 0, P * wS2 - wS * wS, Math.round(spr * 1000) / 1000,
      ];
      for (let k = 0; k < TL; k++) t[k] = order[k];
      const P2 = this.P2;
      const NP2 = this.NP2;
      // Üst kademe tek birim değişimi alt kademelerin tipik toplamından büyük olmalı
      this.energy =
        (gapFirst ? 800000 : 4000) * gEx +
        (capFirst ? 70000 : 3000) * nbOver +
        (capFirst ? 25000 : 2000) * (otOver / 60) +
        40000 * ga +
        8000 * peak +
        (capFirst ? 15000 : 1500) * heavyT +
        (capFirst ? 2000 : 200) * loadT +
        200 * heavySq +
        500 * (owed / 60) +
        on(eqNobet, 6000 * rN + 60 * (vN / NP2)) +
        on(eqOvertime, 1000 * (rGrp / 60) + 40 * (vGrp / (NP2 * 3600)) + 200 * (rAll / 60) + 4 * (vAll / (P2 * 3600))) +
        (eqW ? (capFirst ? 30000 : 2500) : 1) * weSq + 200 * hn + 30 * (hnV / NP2) +
        150 * none + 80 * runT + 30 * wkT +
        2 * rtm + 0.3 * this.extras + 20 * (rM + vM / P2) +
        (1.5 * gSqAll) / Math.max(1, P) + 0.05 * order[TL - 1];
      return;
    }
    // boşluklar
    let xT = 0, xgMax = 0, xgMin = Infinity, xgSq = 0;
    if (m.maxGap > 0) {
      for (let p = 0; p < P; p++) {
        xT += this.gEx[p];
        const g = this.gMax[p];
        if (g > xgMax) xgMax = g;
        if (g < xgMin) xgMin = g;
        xgSq += this.gSq[p];
      }
    }
    if (xgMin === Infinity) xgMin = 0;
    t[0] = xT;
    t[1] = P ? nMax - nMin : 0;
    t[2] = NP ? gMax - gMin : 0;
    t[3] = NP * gS2 - gS * gS;
    t[4] = P * nS2 - nS * nS;
    t[5] = NP ? bMax - bMin : 0;
    t[6] = NP * bS2 - bS * bS;
    // T2b (isteğe bağlı): hafta sonu / resmî tatil nöbet sayısı eşitliği
    t[7] = eqW ? wkMax - wkMin : 0;
    t[8] = eqW ? NP * eS2 - eS * eS : 0;
    t[9] = eqH ? hnMax - hnMin : 0;
    t[10] = eqH ? NP * hnS2 - hnS * hnS : 0;
    // gün aşırı ('soft'/onaylı modda; 'hard'da daima 0) — boşluk eşitliği onu artırmasın diye önce
    t[11] = gaT;
    // Boşluk eşitliği: en uzun boşluk, kişiler arası en uzun boşluk aralığı, Σ boşluk²
    t[12] = xgMax;
    t[13] = xgMax - xgMin;
    t[14] = xgSq;
    t[15] = P ? mMax - mMin : 0;
    t[16] = P * mS2 - mS * mS;
    t[17] = P ? fMax - fMin : 0;
    t[18] = P * fS2 - fS * fS;
    t[19] = P * wS2 - wS * wS;
    t[20] = this.useRtm ? rtmT : 0;
    t[21] = NP * eS2 - eS * eS;
    t[22] = P * hS2 - hS * hS;
    t[23] = Math.round(spr * 1000) / 1000;
    t[24] = this.extras;
    // Skaler enerji (tavlama için): kademeler büyük ağırlıklarla; saat cinsinden
    const P2 = this.P2;
    const NP2 = this.NP2;
    // T1: eşitlik grubu herkesi kapsıyorsa eski tek anahtarlı biçim (aralık + genel varyans) aynen korunur
    const t1 =
      NP === P
        ? 1000 * (t[1] / 60) + 40 * (t[4] / (P2 * 3600))
        : 1000 * (t[1] / 60) + 600 * (t[2] / 60) + 40 * (t[3] / (NP2 * 3600)) + 4 * (t[4] / (P2 * 3600));
    this.energy =
      20000 * t[0] +
      t1 +
      400 * t[5] +
      60 * (t[6] / NP2) +
      200 * t[7] +
      30 * (t[8] / NP2) +
      200 * t[9] +
      30 * (t[10] / NP2) +
      80 * t[11] +
      60 * t[12] +
      30 * t[13] +
      (1.5 * t[14]) / Math.max(1, P) +
      40 * t[15] +
      8 * (t[16] / P2) +
      6 * t[17] +
      1.5 * (t[18] / P2) +
      1 * (t[19] / P2) +
      2 * t[20] +
      0.8 * (t[21] / NP2) +
      0.5 * (t[22] / P2) +
      0.05 * t[23] +
      0.3 * t[24];
  }
  // --- değişiklik uygulama ---
  setCell(p: number, d: number, v: number) {
    const i = p * this.S + d + 1;
    const old = this.a[i];
    if (old === v) return;
    this.chP.push(p);
    this.chD.push(d);
    this.chOld.push(old);
    this.applyRaw(i, d, old, v);
  }

  private applyRaw(i: number, d: number, old: number, v: number) {
    const m = this.m;
    const before = Math.max(0, this.mCnt[d] - m.mDem[d]);
    if (old === NB) this.nCnt[d]--;
    else if (old === MS) this.mCnt[d]--;
    if (v === NB) this.nCnt[d]++;
    else if (v === MS) this.mCnt[d]++;
    this.a[i] = v;
    this.extras += Math.max(0, this.mCnt[d] - m.mDem[d]) - before;
  }

  /** değişiklikleri sondan başa geri al */
  rollback() {
    for (let k = this.chP.length - 1; k >= 0; k--) {
      const p = this.chP[k];
      const d = this.chD[k];
      const i = p * this.S + d + 1;
      this.applyRaw(i, d, this.a[i], this.chOld[k]);
    }
    this.clearLog();
  }

  clearLog() {
    this.chP.length = 0;
    this.chD.length = 0;
    this.chOld.length = 0;
  }

  /** Bekleyen değişiklikler kesin kuralları sağlıyor mu? */
  feasible(): boolean {
    const { m, D } = this;
    for (let k = 0; k < this.chP.length; k++) {
      const p = this.chP[k];
      const d = this.chD[k];
      const lo = Math.max(1, d - 2);
      const hi = Math.min(D, d + 2);
      for (let e = lo; e <= hi; e++) if (!validCell(m, this.a, this.hardGA, p, e)) return false;
      if (!dayCountOK(m, this.nCnt[d], this.mCnt[d], d)) return false;
      if (m.fixedCount[p] >= 0 && countN(m, this.a, p) !== m.fixedCount[p]) return false;
    }
    return true;
  }

  /** Değişen kişileri yeniden hesapla (eski değerleri sakla), demeti güncelle. */
  evaluate() {
    for (let k = 0; k < this.chP.length; k++) {
      const p = this.chP[k];
      if (this.touched[p]) continue;
      this.touched[p] = 1;
      this.savedP.push(p);
      this.savedVals.push([
        this.net[p], this.nb[p], this.ms[p], this.free[p], this.freeWE[p], this.ga[p], this.weN[p], this.hol[p], this.spread[p], this.rtm[p], this.holN[p],
        this.gEx[p], this.gMax[p], this.gSq[p], this.blk[p], this.run4[p], this.wkMax[p], this.heavy[p], this.load[p],
      ]);
      this.recomputePerson(p);
    }
    this.computeTuple();
  }

  commitEval() {
    for (const p of this.savedP) this.touched[p] = 0;
    this.savedP.length = 0;
    this.savedVals.length = 0;
    this.clearLog();
  }

  revertEval(oldTuple: Float64Array, oldEnergy: number) {
    for (let j = 0; j < this.savedP.length; j++) {
      const p = this.savedP[j];
      const v = this.savedVals[j];
      this.net[p] = v[0];
      this.nb[p] = v[1];
      this.ms[p] = v[2];
      this.free[p] = v[3];
      this.freeWE[p] = v[4];
      this.ga[p] = v[5];
      this.weN[p] = v[6];
      this.hol[p] = v[7];
      this.spread[p] = v[8];
      this.rtm[p] = v[9];
      this.holN[p] = v[10];
      this.gEx[p] = v[11];
      this.gMax[p] = v[12];
      this.gSq[p] = v[13];
      this.blk[p] = v[14];
      this.run4[p] = v[15];
      this.wkMax[p] = v[16];
      this.heavy[p] = v[17];
      this.load[p] = v[18];
      this.touched[p] = 0;
    }
    this.savedP.length = 0;
    this.savedVals.length = 0;
    this.tuple.set(oldTuple);
    this.energy = oldEnergy;
    this.rollback();
  }

  get(p: number, d: number) {
    return this.a[p * this.S + d + 1];
  }
}

// --- hamle üreticileri (değişiklikleri günlüğe yazar; uygulanabilirlik ayrıca denetlenir) ---

type Rng = () => number;
const ri = (rng: Rng, n: number) => Math.floor(rng() * n);

/** A ile B'nin d günündeki durumlarını değiştir */
function mvDaySwap(E: Engine, rng: Rng): boolean {
  const d = 1 + ri(rng, E.D);
  const A = ri(rng, E.P);
  let B = ri(rng, E.P - 1);
  if (B >= A) B++;
  const sa = E.get(A, d);
  const sb = E.get(B, d);
  if (sa === sb) return false;
  E.setCell(A, d, sb);
  E.setCell(B, d, sa);
  return true;
}

/** ek mesai ekle/çıkar ('min' modunda hafta içi) */
function mvToggle(E: Engine, rng: Rng): boolean {
  const d = 1 + ri(rng, E.D);
  if (!E.m.extraOK[d]) return false;
  const p = ri(rng, E.P);
  const s = E.get(p, d);
  if (s === NB) return false;
  E.setCell(p, d, s === MS ? 0 : MS);
  return true;
}

function nobetDays(E: Engine, p: number, out: number[]) {
  out.length = 0;
  for (let d = 1; d <= E.D; d++) if (E.get(p, d) === NB) out.push(d);
}
const tmpA: number[] = [];
const tmpB: number[] = [];
const tmpC: number[] = [];

/** A'nın d1 nöbeti ↔ B'nin d2 nöbeti (sayılar korunur) */
function mvDoubleSwap(E: Engine, rng: Rng): boolean {
  const NI = E.m.nobetIdx;
  if (NI.length < 2) return false;
  const A = NI[ri(rng, NI.length)];
  let B = NI[ri(rng, NI.length - 1)];
  if (B === A) B = NI[NI.length - 1];
  nobetDays(E, A, tmpA);
  nobetDays(E, B, tmpB);
  if (!tmpA.length || !tmpB.length) return false;
  const d1 = tmpA[ri(rng, tmpA.length)];
  const d2 = tmpB[ri(rng, tmpB.length)];
  if (d1 === d2) return false;
  const b1 = E.get(B, d1);
  const a2 = E.get(A, d2);
  if (b1 === NB || a2 === NB) return false;
  E.setCell(A, d1, b1);
  E.setCell(B, d1, NB);
  E.setCell(B, d2, a2);
  E.setCell(A, d2, NB);
  return true;
}

/** A ve B'nin [d, d+k) bloğunu takas et */
function mvBlockSwap(E: Engine, rng: Rng): boolean {
  const k = 2 + ri(rng, 3);
  if (E.D < k) return false;
  const d = 1 + ri(rng, E.D - k + 1);
  const A = ri(rng, E.P);
  let B = ri(rng, E.P - 1);
  if (B >= A) B++;
  let diff = false;
  for (let e = d; e < d + k; e++) if (E.get(A, e) !== E.get(B, e)) diff = true;
  if (!diff) return false;
  for (let e = d; e < d + k; e++) {
    const sa = E.get(A, e);
    const sb = E.get(B, e);
    E.setCell(A, e, sb);
    E.setCell(B, e, sa);
  }
  return true;
}

/** Nöbet devri + mesai dengeleme zinciri: A'nın nöbeti B'ye, B'nin k mesaisi A'ya */
function mvTransfer(E: Engine, rng: Rng): boolean {
  const d = 1 + ri(rng, E.D);
  tmpC.length = 0;
  for (let p = 0; p < E.P; p++) if (E.get(p, d) === NB) tmpC.push(p);
  if (!tmpC.length) return false;
  const A = tmpC[ri(rng, tmpC.length)];
  const NI = E.m.nobetIdx;
  const B = NI[ri(rng, NI.length)];
  if (B === A || E.get(B, d) === NB) return false;
  const sb = E.get(B, d);
  E.setCell(A, d, sb);
  E.setCell(B, d, NB);
  // B'nin mesailerinden A'nın boş olduğu günler
  tmpA.length = 0;
  for (let e = 1; e <= E.D; e++) if (e !== d && E.get(B, e) === MS && E.get(A, e) === 0) tmpA.push(e);
  const want = Math.max(0, Math.round(E.m.cN[d] / 480) - (sb === MS ? 1 : 0) + ri(rng, 3) - 1);
  for (let j = 0; j < want && tmpA.length; j++) {
    const idx = ri(rng, tmpA.length);
    const e = tmpA[idx];
    tmpA[idx] = tmpA[tmpA.length - 1];
    tmpA.pop();
    E.setCell(B, e, 0);
    E.setCell(A, e, MS);
  }
  return true;
}

/** Hedefli: en yüksek netli kişiden en düşüğe mesai kaydır / ek mesai ekle-çıkar */
function mvTargeted(E: Engine, rng: Rng): boolean {
  const { P } = E;
  let hi = -1;
  let lo = -1;
  let hv = -Infinity;
  let lv = Infinity;
  for (let p = 0; p < P; p++) {
    const x = E.net[p] + rng() * 1e-3;
    if (x > hv) {
      hv = x;
      hi = p;
    }
    if (x < lv) {
      lv = x;
      lo = p;
    }
  }
  // rastgele olarak uç kişi yerine rastgele kişi
  if (rng() < 0.35) hi = ri(rng, P);
  else if (rng() < 0.35) lo = ri(rng, P);
  if (hi === lo) return false;
  const r = rng();
  const D = E.D;
  tmpA.length = 0;
  if (r < 0.6) {
    for (let e = 1; e <= D; e++) if (E.get(hi, e) === MS && E.get(lo, e) === 0) tmpA.push(e);
    if (!tmpA.length) return false;
    const e = tmpA[ri(rng, tmpA.length)];
    E.setCell(hi, e, 0);
    E.setCell(lo, e, MS);
    return true;
  }
  if (r < 0.8) {
    for (let e = 1; e <= D; e++) if (E.m.extraOK[e] && E.get(lo, e) === 0) tmpA.push(e);
    if (!tmpA.length) return false;
    E.setCell(lo, tmpA[ri(rng, tmpA.length)], MS);
    return true;
  }
  for (let e = 1; e <= D; e++) if (E.get(hi, e) === MS && E.mCnt[e] > E.m.mDem[e]) tmpA.push(e);
  if (!tmpA.length) return false;
  E.setCell(hi, tmpA[ri(rng, tmpA.length)], 0);
  return true;
}

/** Nöbeti aynı kişinin başka gününe taşı + o günün nöbetçisiyle değiştir (B'nin d2 nöbeti A'ya) — mvDoubleSwap ile aynı ailede; ayrıca
 *  nöbet + mesai üçlü döngü: A(d1:N) B(d1:M) C(d1:0) → A:M, B:0... */
function mvTriCycle(E: Engine, rng: Rng): boolean {
  const d = 1 + ri(rng, E.D);
  const P = E.P;
  if (P < 3) return false;
  const A = ri(rng, P);
  let B = ri(rng, P);
  let C = ri(rng, P);
  if (A === B || B === C || A === C) return false;
  const sa = E.get(A, d);
  const sb = E.get(B, d);
  const sc = E.get(C, d);
  if (sa === sb && sb === sc) return false;
  E.setCell(A, d, sb);
  E.setCell(B, d, sc);
  E.setCell(C, d, sa);
  return true;
}

/**
 * Nöbet–boş–mesai onarımı: p'nin nöbetten iki gün sonraki mesaisini (e) başka birine (B) devret,
 * karşılığında p'ye başka bir gün (f) mesai ver (gerekirse o günün bir mesaisini C'den al).
 * Rastgele dallar: B/C eklenmeyebilir ('min' modda ek mesai ile sayılar korunabildiğinde).
 */
function mvFixRTM(E: Engine, rng: Rng): boolean {
  const { P, D, S } = E;
  const start = ri(rng, P);
  for (let k = 0; k < P; k++) {
    const p = (start + k) % P;
    if (!E.rtm[p]) continue;
    tmpA.length = 0;
    const base = p * S + 1;
    for (let e = 1; e <= D; e++) if (E.a[base + e] === MS && E.a[base + e - 2] === NB) tmpA.push(e);
    if (!tmpA.length) continue;
    const e = tmpA[ri(rng, tmpA.length)];
    E.setCell(p, e, 0);
    if (rng() < 0.8) {
      tmpB.length = 0;
      for (let q = 0; q < P; q++) if (q !== p && E.get(q, e) === 0) tmpB.push(q);
      if (tmpB.length) E.setCell(tmpB[ri(rng, tmpB.length)], e, MS);
    }
    if (rng() < 0.9) {
      tmpB.length = 0;
      for (let f = 1; f <= D; f++) if (f !== e && E.get(p, f) === 0) tmpB.push(f);
      if (tmpB.length) {
        const f = tmpB[ri(rng, tmpB.length)];
        E.setCell(p, f, MS);
        if (rng() < 0.8) {
          tmpC.length = 0;
          for (let q = 0; q < P; q++) if (q !== p && E.get(q, f) === MS) tmpC.push(q);
          if (tmpC.length) E.setCell(tmpC[ri(rng, tmpC.length)], f, 0);
        }
      }
    }
    return true;
  }
  return false;
}

/**
 * Boşluk onarımı: uzun boşluğu olan (yoksa en uzun boşluklu / rastgele) kişinin en uzun boşluğunun
 * ortasına görev koy. Seçenekler: (a) ek mesai ('min' modunda), (b) o günün mesaisini başka kişiden
 * al ve karşılığında kişinin başka bir mesaisini ona ver (net saat korunur), (c) o günün nöbetini
 * al, karşılığında kişinin başka bir nöbetini ver (nöbet sayısı korunur).
 */
function mvFixGap(E: Engine, rng: Rng): boolean {
  const { m, P, D, S } = E;
  if (m.maxGap <= 0) return false;
  let p = -1;
  const start = ri(rng, P);
  if (rng() < 0.75) {
    for (let k = 0; k < P; k++) {
      const q = (start + k) % P;
      if (E.gEx[q] > 0) {
        p = q;
        break;
      }
    }
  }
  if (p < 0) {
    if (rng() < 0.5) {
      let bv = -1;
      for (let k = 0; k < P; k++) {
        const q = (start + k) % P;
        if (E.gMax[q] > bv) {
          bv = E.gMax[q];
          p = q;
        }
      }
    } else p = start;
  }
  // p'nin en uzun boşluğunun (ay içi) günleri
  const base = p * S + 1;
  let bestLen = 0;
  let bestFrom = 0;
  let bestTo = 0;
  let len = m.gCarry[p];
  let inM = 0;
  let from = 0;
  let to = 0;
  for (let d = 1; d <= D + 1; d++) {
    let close = d > D;
    if (!close) {
      const s = E.a[base + d];
      if (s === NB || s === MS) close = true;
      else {
        const c = m.gcls[base + d];
        if (c === G_SKIP) continue;
        if (c === G_BREAK) close = true;
        else {
          if (inM === 0) from = d;
          to = d;
          len++;
          inM++;
        }
      }
    }
    if (close) {
      if (inM > 0 && (len > bestLen || (len === bestLen && rng() < 0.5))) {
        bestLen = len;
        bestFrom = from;
        bestTo = to;
      }
      len = 0;
      inM = 0;
    }
  }
  if (bestLen < 2) return false;
  tmpA.length = 0;
  for (let d = bestFrom; d <= bestTo; d++) {
    if (E.a[base + d] === 0 && m.gcls[base + d] !== G_SKIP && E.a[base + d - 1] !== NB) tmpA.push(d);
  }
  if (!tmpA.length) return false;
  // ortaya yakın gün
  const mid = (tmpA.length - 1) / 2;
  let j = Math.round(mid + (rng() - 0.5) * tmpA.length * 0.7);
  j = Math.max(0, Math.min(tmpA.length - 1, j));
  const d = tmpA[j];
  const r = rng();
  if (m.extraOK[d] && r < 0.3) {
    E.setCell(p, d, MS);
    if (rng() < 0.6) {
      // p'nin başka bir fazladan mesaisini kaldır (net korunur)
      tmpB.length = 0;
      for (let e = 1; e <= D; e++) if (e !== d && E.a[base + e] === MS && E.mCnt[e] > m.mDem[e]) tmpB.push(e);
      if (tmpB.length) E.setCell(p, tmpB[ri(rng, tmpB.length)], 0);
    }
    return true;
  }
  const wantN = m.canNobet[p] === 1 && r > 0.75;
  tmpC.length = 0;
  for (let q = 0; q < P; q++) {
    if (q === p) continue;
    const sq = E.get(q, d);
    if (wantN ? sq === NB : sq === MS) tmpC.push(q);
  }
  if (!tmpC.length) return false;
  const q = tmpC[ri(rng, tmpC.length)];
  const sq = E.get(q, d);
  E.setCell(p, d, sq);
  E.setCell(q, d, 0);
  if (sq === MS) {
    if (rng() < 0.8) {
      tmpB.length = 0;
      for (let e = 1; e <= D; e++) if (e !== d && E.a[base + e] === MS && E.get(q, e) === 0) tmpB.push(e);
      if (tmpB.length) {
        const e = tmpB[ri(rng, tmpB.length)];
        E.setCell(p, e, 0);
        E.setCell(q, e, MS);
      }
    }
  } else {
    tmpB.length = 0;
    for (let e = 1; e <= D; e++) if (e !== d && E.a[base + e] === NB && E.get(q, e) !== NB) tmpB.push(e);
    if (tmpB.length) {
      const e = tmpB[ri(rng, tmpB.length)];
      E.setCell(p, e, E.get(q, e));
      E.setCell(q, e, NB);
    }
  }
  return true;
}

type Move = (E: Engine, rng: Rng) => boolean;

function pickMove(rng: Rng, minMode: boolean, useRtm: boolean, gapOn = false): Move {
  if (gapOn && rng() < 0.1) return mvFixGap;
  const r = rng();
  if (r < 0.26) return mvDaySwap;
  if (r < 0.42) return mvDoubleSwap;
  if (r < 0.54) return mvTransfer;
  if (r < 0.7) return mvTargeted;
  if (r < 0.8) return mvBlockSwap;
  if (r < 0.88) return mvTriCycle;
  if (r < 0.94) return useRtm ? mvFixRTM : mvTriCycle;
  return minMode ? mvToggle : mvDaySwap;
}

// ---------------------------------------------------------------------------
// Ana fonksiyon
// ---------------------------------------------------------------------------

const yieldNow = () => new Promise<void>((r) => setTimeout(r, 0));

/** Yalnızca testler için: nöbet katmanını tek bir stratejiyle kurmayı dener (sert gün aşırı ayara göre). */
export function __testNobetLayer(input: SolveInput, strategy: 'dfs' | 'repair', seed = 1): boolean {
  const staff = input.staff.filter((s) => s.active);
  const m = buildModel(input, staff);
  const hardGA = input.settings.gunAsiriMode === 'hard';
  const a =
    strategy === 'dfs' ? constructNobet(m, hardGA, mulberry32(seed), 50000).a : repairNobet(m, hardGA, mulberry32(seed), 30000);
  return !!a && fillMesai(m, a, mulberry32(seed)) && verifyAll(m, a, hardGA);
}

/** İç seçenekler (testler/karşılaştırma için). */
export interface SolverOptions {
  /** false: nöbet–boş–mesai amacını devre dışı bırak (yalnız karşılaştırma için) */
  restThenMesaiObjective?: boolean;
}

export function solve(input: SolveInput): Promise<SolveResult> {
  return solveWithOptions(input, {});
}

export async function solveWithOptions(input: SolveInput, opts: SolverOptions): Promise<SolveResult> {
  const t0 = Date.now();
  const aborted = () => !!input.signal?.aborted;
  const cancelled: SolveResult = {
    ok: false,
    reason: 'cancelled',
    diagnoses: [{ message: 'Oluşturma iptal edildi.', suggestion: 'İstediğiniz zaman yeniden başlatabilirsiniz.', code: 'CANCELLED' }],
  };
  const settings = input.settings;
  const timeMs = Math.max(200, settings.solverTimeMs || 4000);
  const progress = input.onProgress ?? (() => {});
  const seed = (input.seed ?? 20240601) >>> 0;
  const staff = input.staff.filter((s) => s.active);
  const cal = input.calendar;
  progress(0, 'Ön kontrol yapılıyor');
  if (aborted()) return cancelled;

  if (!staff.length) {
    return {
      ok: false,
      diagnoses: [{ message: 'Aktif personel yok.', suggestion: 'Personel ekleyin veya mevcut personeli aktif hâle getirin.', code: 'NO_STAFF', relax: ['addStaff'] }],
    };
  }

  const m = buildModel(input, staff);
  const hardGA = settings.gunAsiriMode === 'hard';
  const pre = precheck(m, settings.mesaiDemandMode, hardGA);
  if (pre.fatal.length) return { ok: false, diagnoses: pre.fatal };
  if (aborted()) return cancelled;

  const warnings: string[] = [];

  // --- Kurucu aşama ---
  progress(0.03, 'Başlangıç çizelgesi oluşturuluyor');
  await yieldNow();
  const rng = mulberry32(seed);
  const tryConstruct = async (ga: boolean, attempts: number) => {
    const total = new Int32Array(m.D + 2);
    for (let k = 0; k < attempts; k++) {
      const r = constructNobet(m, ga, mulberry32(seed + 7919 * (k + 1) + (ga ? 1 : 0)), 4000 + 4000 * k);
      for (let d = 0; d < total.length; d++) total[d] += r.failCount[d];
      if (r.a) {
        const a = r.a;
        if (fillMesai(m, a, rng)) return { a, total };
      }
      // Not: geri izleme gün başına sınırlı sayıda seçenek denediği için başarısızlık bir kanıt DEĞİLDİR.
      if (Date.now() - t0 > timeMs * 0.2 || aborted()) break;
      if (k % 2 === 1) await yieldNow();
    }
    // İkinci strateji: min-conflicts onarımı, çoklu yeniden başlatma
    for (let k = 0; k < 40 && !aborted(); k++) {
      const a = repairNobet(m, ga, mulberry32(seed * 31 + 104729 * (k + 1) + (ga ? 7 : 0)), 3000 + 1500 * Math.min(k, 20));
      if (a && fillMesai(m, a, rng)) return { a, total };
      await yieldNow();
      if (aborted() || (k >= 3 && Date.now() - t0 > timeMs * 0.6)) break;
    }
    return { a: null as Int8Array | null, total };
  };

  const built = await tryConstruct(hardGA, 6);
  if (aborted()) return cancelled;
  if (!built.a) {
    const diags = diagnoseFailure(m, built.total, hardGA);
    if (hardGA && !aborted()) {
      // Yasak olmadan çözüm var mı? Varsa sorunun kaynağı gün aşırı yasağıdır.
      const soft =
        constructNobet(m, false, mulberry32(seed ^ 0x5bd1e995), 20000).a ?? repairNobet(m, false, mulberry32(seed ^ 0x2545f491), 20000);
      if (soft) {
        let worst = 1;
        for (let d = 1; d <= m.D; d++) if (built.total[d] > built.total[worst]) worst = d;
        diags.unshift({
          day: worst,
          message: `Gün aşırı nöbet yasağı (nöbet – boş – nöbet) bu personel ve nöbet ihtiyacıyla sağlanamıyor. Yasak olmadan çizelge kurulabiliyor; en çok zorlanan gün: ${fmtDay(cal, worst)}.`,
          suggestion: GA_SUGGESTION,
          code: 'GUN_ASIRI_INFEASIBLE', relax: ['gunAsiriSoft'],
        });
      }
    }
    if (aborted()) return cancelled;
    return { ok: false, diagnoses: diags };
  }

  // --- Yerel arama ---
  const E = new Engine(m, built.a, hardGA, opts.restThenMesaiObjective !== false);
  if (!verifyAll(m, E.a, hardGA)) {
    return { ok: false, diagnoses: [{ message: 'İç hata: başlangıç çizelgesi kuralları sağlamıyor.', suggestion: 'Lütfen hatayı bildirin.', code: 'INTERNAL' }] };
  }
  const minMode = settings.mesaiDemandMode === 'min';
  const gapOn = m.maxGap > 0;
  const best ={ a: E.a.slice(), tuple: E.tuple.slice() };
  const totalIters = Math.max(20000, Math.round(timeMs * ITERS_PER_MS));
  const wallLimit = t0 + timeMs * 1.5 + 300;
  const saIters = Math.round(totalIters * 0.8);
  const restarts = 2;
  const perRun = Math.floor(saIters / restarts);
  let lastYield = Date.now();
  let iterDone = 0;
  let stopped = false;
  const oldTuple = new Float64Array(TL);

  const maybeYield = async (stage: string) => {
    const now = Date.now();
    if (now - lastYield >= 30) {
      progress(Math.min(0.97, 0.05 + 0.92 * (iterDone / totalIters)), stage);
      await yieldNow();
      lastYield = Date.now();
      if (lastYield > wallLimit || aborted()) stopped = true;
    }
  };

  for (let run = 0; run < restarts && !stopped; run++) {
    if (run > 0) {
      // en iyiden yeniden başla (daha yüksek sıcaklıkla çeşitlendir)
      E.a.set(best.a);
      E.recomputeAll();
    }
    const T0 = run === 0 ? 3000 : 800;
    const T1 = 0.2;
    const stage = 'Fazla mesai eşitleniyor';
    for (let it = 0; it < perRun; it++) {
      iterDone++;
      if ((it & 1023) === 0) {
        await maybeYield(it < perRun / 2 ? stage : 'Nöbet ve boş gün dağılımı dengeleniyor');
        if (stopped) break;
      }
      const T = T0 * Math.pow(T1 / T0, it / perRun);
      const mv = pickMove(rng, minMode, E.useRtm, gapOn);
      if (!mv(E, rng)) {
        E.rollback();
        continue;
      }
      if (!E.feasible()) {
        E.rollback();
        continue;
      }
      oldTuple.set(E.tuple);
      const oldE = E.energy;
      E.evaluate();
      const dE = E.energy - oldE;
      if (dE <= 0 || rng() < Math.exp(-dE / T)) {
        E.commitEval();
        if (lexLess(E.tuple, best.tuple)) {
          best.a.set(E.a);
          best.tuple.set(E.tuple);
        }
      } else E.revertEval(oldTuple, oldE);
    }
  }

  if (aborted()) return cancelled;
  // --- Cilalama: sözlük sıralı katı iyileşme + eşit değerde gezinme ---
  E.a.set(best.a);
  E.recomputeAll();
  const polishIters = totalIters - iterDone;
  for (let it = 0; it < polishIters && !stopped; it++) {
    iterDone++;
    if ((it & 1023) === 0) {
      await maybeYield('Son iyileştirmeler');
      if (stopped) break;
    }
    const mv = pickMove(rng, minMode, E.useRtm, gapOn);
    if (!mv(E, rng) || !E.feasible()) {
      E.rollback();
      continue;
    }
    oldTuple.set(E.tuple);
    const oldE = E.energy;
    E.evaluate();
    const c = lexCmp(E.tuple, oldTuple);
    if (c < 0 || (c === 0 && rng() < 0.5)) {
      E.commitEval();
      if (lexLess(E.tuple, best.tuple)) {
        best.a.set(E.a);
        best.tuple.set(E.tuple);
      }
    } else E.revertEval(oldTuple, oldE);
  }
  E.a.set(best.a);
  E.recomputeAll();
  await systematicDescent(E, () => Date.now() > wallLimit || aborted());
  if (aborted()) return cancelled;

  if (!verifyAll(m, E.a, hardGA)) {
    return { ok: false, diagnoses: [{ message: 'İç hata: çözüm kuralları sağlamıyor.', suggestion: 'Lütfen hatayı bildirin.', code: 'INTERNAL' }] };
  }

  // --- Çıktı ---
  const assign: Assignment = {};
  for (let p = 0; p < m.P; p++) {
    const row: Record<number, 'NOBET' | 'MESAI'> = {};
    for (let d = 1; d <= m.D; d++) {
      const s = E.get(p, d);
      if (s === NB) row[d] = 'NOBET';
      else if (s === MS) row[d] = 'MESAI';
    }
    assign[staff[p].id] = row;
  }
  const cells = buildCells(cal, staff, assign, m.blocks, input.locks);
  if (gapOn) {
    const longGaps = findLongGaps(cal, staff, cells, settings, input.prev, input.nobetOverrides ?? {});
    if (longGaps.length && m.gapHard) {
      return {
        ok: false,
        reason: 'gap',
        diagnoses: longGaps.slice(0, 12).map((g) => ({
          day: g.from,
          staffId: g.staffId,
          message: `${g.name}: ${fmtRange(cal, g.from, g.to)} arasında ${g.length} gün üst üste boşluk kalıyor (en fazla ${m.maxGap} gün olmalı).`,
          suggestion:
            'Mesai ihtiyacını "en az" moduna alın, izin/istekleri gözden geçirin veya Ayarlar\'da en uzun boşluğu artırın / "yalnızca azalt" yapın.',
          code: 'LONG_GAP' as const,
          relax: ['gapIncrease', 'gapSoft'] as RelaxOption[],
        })),
      };
    }
    for (const g of longGaps) warnings.push(`${g.name}: ${fmtRange(cal, g.from, g.to)} — ${g.length} gün üst üste boşluk.`);
  }
  const stats = computeStats(cal, staff, cells, settings, input.prev, input.nobetOverrides ?? {});
  const diagnostics = computeGapDiagnostics(cal, staff, cells, settings, input.prev, input.nobetOverrides ?? {});
  if (settings.gapRule?.mode === 'no_extra_gap' && diagnostics.reasonIfNonZero) {
    warnings.push(diagnostics.reasonIfNonZero);
  }
  progress(1, 'Tamamlandı');
  return { ok: true, cells, stats, warnings, gunAsiriHardApplied: hardGA, diagnostics };
}

/** Tüm tekli takas / ek mesai / çift nöbet takası komşuluklarında sözlük sıralı katı iyileşme. */
async function systematicDescent(E: Engine, timeUp: () => boolean) {
  const { P, D } = E;
  const oldTuple = new Float64Array(TL);
  const tryCommit = (): boolean => {
    if (!E.feasible()) {
      E.rollback();
      return false;
    }
    oldTuple.set(E.tuple);
    const oldE = E.energy;
    E.evaluate();
    if (lexLess(E.tuple, oldTuple)) {
      E.commitEval();
      return true;
    }
    E.revertEval(oldTuple, oldE);
    return false;
  };
  for (let pass = 0; pass < 20; pass++) {
    let improved = false;
    for (let d = 1; d <= D; d++) {
      for (let A = 0; A < P; A++) {
        for (let B = A + 1; B < P; B++) {
          const sa = E.get(A, d);
          const sb = E.get(B, d);
          if (sa === sb) continue;
          E.setCell(A, d, sb);
          E.setCell(B, d, sa);
          if (tryCommit()) improved = true;
        }
        if (E.m.extraOK[d]) {
          const s = E.get(A, d);
          if (s !== NB) {
            E.setCell(A, d, s === MS ? 0 : MS);
            if (tryCommit()) improved = true;
          }
        }
      }
    }
    const NI = E.m.nobetIdx;
    for (let x = 0; x < NI.length; x++) {
      for (let y = 0; y < NI.length; y++) {
        if (x === y) continue;
        const A = NI[x];
        const B = NI[y];
        for (let d1 = 1; d1 <= D; d1++) {
          if (E.get(A, d1) !== NB || E.get(B, d1) === NB) continue;
          for (let d2 = 1; d2 <= D; d2++) {
            if (d2 === d1 || E.get(B, d2) !== NB || E.get(A, d2) === NB) continue;
            const b1 = E.get(B, d1);
            const a2 = E.get(A, d2);
            E.setCell(A, d1, b1);
            E.setCell(B, d1, NB);
            E.setCell(B, d2, a2);
            E.setCell(A, d2, NB);
            if (tryCommit()) improved = true;
            if (E.get(A, d1) !== NB) break;
          }
        }
      }
    }
    if (!improved || timeUp()) break;
    await yieldNow();
  }
}

function diagnoseFailure(m: Model, failCount: Int32Array, hardGA: boolean): Diagnosis[] {
  const { cal, D, P, S } = m;
  let worst = 1;
  for (let d = 1; d <= D; d++) if (failCount[d] > failCount[worst]) worst = d;
  const days = [worst];
  for (let d = 1; d <= D; d++) if (d !== worst && failCount[d] > 0 && failCount[d] * 2 >= failCount[worst]) days.push(d);
  const out: Diagnosis[] = [];
  for (const d of days.slice(0, 3)) {
    let e = 0;
    let w = 0;
    for (let p = 0; p < P; p++) {
      const i = p * S + d + 1;
      if (m.nAllowed[i]) e++;
      if (m.avail[i]) w++;
    }
    out.push({
      day: d,
      message: `${fmtDay(cal, d)}: nöbet sonrası dinlenme ve diğer kesin kurallarla birlikte ihtiyaç karşılanamadı. O gün nöbete yazılabilecek ${e} kişi, çalışabilecek ${w} kişi var; ihtiyaç ${m.nDem[d]} nöbet + ${m.mDem[d]} mesai (önceki günün nöbetçileri dinlenmede).`,
      suggestion: 'Bu gün ve komşu günlerin nöbet/mesai ihtiyacını azaltın, izin/istek tarihlerini kaydırın, kilitleri gözden geçirin veya nöbet tutabilen personel ekleyin.',
      code: 'SEARCH_FAILED',
      ...((u) => ({
        unavailable: u,
        relax: withRequestEdit(hardGA ? ['gunAsiriSoft', 'reduceDemand', 'removeLock', 'addStaff'] : ['reduceDemand', 'removeLock', 'addStaff'], u),
      }))(unavailableOn(m, d, false)),
      need: m.nDem[d] + m.mDem[d], available: w,
    });
  }
  return out;
}
