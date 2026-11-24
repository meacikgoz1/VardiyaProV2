/**
 * VardiyaPro Nöbet Biyoritim, Uyku ve Kafein Koçu — saf TypeScript, kural tabanlı (0 AI maliyeti).
 * Kullanıcının önümüzdeki 7 günlük vardiya takvimini okuyarak her gün için 3 uygulanabilir kart üretir:
 *  1) Kafein Kesme Saati
 *  2) Toparlanma Uykusu Penceresi
 *  3) Su / Öğün / Dinlenme Uyarısı
 */
import { addDays } from '../core/dates';
import type { ShiftRecord, ShiftType } from '../db/localDb';

export type CoachLocale = 'tr' | 'en';

export interface BiorhythmCard {
  kind: 'caffeine' | 'sleep' | 'hydration';
  badge: string;
  headline: string;
  advice: string;
}

export interface BiorhythmDayPlan {
  date: string;
  shiftType: ShiftType | 'off';
  prevShiftType: ShiftType | 'off';
  nextShiftType: ShiftType | 'off';
  statusTag: string;
  cards: [BiorhythmCard, BiorhythmCard, BiorhythmCard];
}

function isHeavyShift(t: ShiftType | 'off'): boolean {
  return t === '24h' || t === 'night';
}

export function buildSevenDayBiorhythmPlan(
  startDateIso: string,
  shiftsByDate: Record<string, ShiftRecord>,
  locale: CoachLocale = 'tr',
): BiorhythmDayPlan[] {
  const isEn = locale === 'en';
  const days: BiorhythmDayPlan[] = [];

  for (let offset = 0; offset < 7; offset++) {
    const date = addDays(startDateIso, offset);
    const prevDate = addDays(date, -1);
    const nextDate = addDays(date, 1);

    const cur: ShiftType | 'off' = shiftsByDate[date]?.shift_type ?? 'off';
    const prev: ShiftType | 'off' = shiftsByDate[prevDate]?.shift_type ?? 'off';
    const next: ShiftType | 'off' = shiftsByDate[nextDate]?.shift_type ?? 'off';

    let statusTag: string;
    let caffeine: BiorhythmCard;
    let sleep: BiorhythmCard;
    let hydration: BiorhythmCard;

    if (cur === '24h') {
      statusTag = isEn ? '24h Duty Day' : '24 Saat Nöbet Günü';
      caffeine = {
        kind: 'caffeine',
        badge: '02:00',
        headline: isEn ? 'Stop caffeine by 02:00 AM' : 'Kafeini 02:00’de kes',
        advice: isEn
          ? 'Use small doses between 19:00–02:00 only. Stopping 6h before handoff protects your morning recovery nap.'
          : '19:00–02:00 arası küçük dozlarda kahve iç; devirden 6 saat önce kes ki sabah toparlanma uykun bölünmesin.',
      };
      sleep = {
        kind: 'sleep',
        badge: '20 dk',
        headline: isEn ? 'Strategic micro-nap if safe' : 'Fırsat bulursan 20 dk güç uykusu',
        advice: isEn
          ? 'If unit workload allows between 01:00–04:00, a 20-min nap cuts sleep inertia; avoid 45–60 min naps.'
          : '01:00–04:00 arası uygunsa 20 dk kısa uyku zihni tazeler; 45–60 dk uyku sersemlik yaratır.',
      };
      hydration = {
        kind: 'hydration',
        badge: '3.0 L',
        headline: isEn ? 'Light protein before midnight' : 'Gece yarısı öncesi hafif protein + 3 L su',
        advice: isEn
          ? 'Target 3L water across 24h. Avoid heavy carbs between 02:00–05:00 to prevent glucose crashes.'
          : '24 saatte 3 L su hedefle. 02:00–05:00 arası ağır karbonhidrat yerine kuruyemiş/yoğurt tercih et.',
      };
    } else if (cur === 'night') {
      statusTag = isEn ? 'Night Shift' : 'Gece Vardiyası';
      caffeine = {
        kind: 'caffeine',
        badge: '02:30',
        headline: isEn ? 'Caffeine cutoff at 02:30 AM' : 'Kafein kesme saati: 02:30',
        advice: isEn
          ? 'Take your main caffeine at shift start; avoid coffee in the final 5 hours so you fall asleep quickly after work.'
          : 'Kahveyi vardiya başında iç; son 5 saatte kafein alma ki sabah eve dönünce hızla uyuyabilesin.',
      };
      sleep = {
        kind: 'sleep',
        badge: '14:00–15:30',
        headline: isEn ? 'Pre-shift 90-min anchor nap' : 'Vardiya öncesi 90 dk hazırlık uykusu',
        advice: isEn
          ? 'Bank a full 90-min sleep cycle in the afternoon before heading in to reduce night fatigue by ~30%.'
          : 'Öğleden sonra 14:00–15:30 arası 1 tam uyku döngüsü (90 dk) gece yorgunluğunu belirgin azaltır.',
      };
      hydration = {
        kind: 'hydration',
        badge: '2.5 L',
        headline: isEn ? 'Warm light meal + hourly water' : 'Ilık hafif öğün + saat başı 1 bardak su',
        advice: isEn
          ? 'Keep meals light after 01:00 and wear sunglasses on the commute home to shield melatonin.'
          : '01:00 sonrası ağır yemekten kaçın; sabah eve dönerken güneş gözlüğü takarak melatonini koru.',
      };
    } else if (isHeavyShift(prev)) {
      statusTag = isEn ? 'Post-Duty Recovery' : 'Nöbet Çıkışı Toparlanma';
      caffeine = {
        kind: 'caffeine',
        badge: '11:00',
        headline: isEn ? 'No caffeine after 11:00 AM' : '11:00 sonrası kafein alma',
        advice: isEn
          ? 'Keep your afternoon caffeine-free so you can transition smoothly into a normal night sleep tonight.'
          : 'Öğleden sonra kafeini tamamen kes ki akşam normal uyku saatine sorunsuz dönebilesin.',
      };
      sleep = {
        kind: 'sleep',
        badge: '09:30 (90 dk)',
        headline: isEn ? '90-min morning nap + 22:30 bed' : 'Sabah 90 dk güç uykusu + 22:30 normal uyku',
        advice: isEn
          ? 'Avoid sleeping until 16:00. Take one 90-min recovery nap in the morning, then go to bed early at 22:30.'
          : 'Öğleden sonraya kadar uyumak yerine sabah 90 dk toparlanma uykusu al, akşam 22:30’da normal uykuya geç.',
      };
      hydration = {
        kind: 'hydration',
        badge: '2.5 L + Güneş',
        headline: isEn ? 'Electrolytes + 15-min daylight walk' : 'Su/elektrolit + 15 dk gün ışığı yürüyüşü',
        advice: isEn
          ? 'Rehydrate with 2.5L water and get afternoon sunlight to reset your circadian clock.'
          : 'Nöbet sonrası 2.5 L su + maden suyu ile sıvı dengele; öğleden sonra 15 dk gün ışığı biyolojik saati sıfırlar.',
      };
    } else if (isHeavyShift(next)) {
      statusTag = isEn ? 'Pre-Duty Prep' : 'Nöbet Öncesi Hazırlık';
      caffeine = {
        kind: 'caffeine',
        badge: '14:00',
        headline: isEn ? 'Cut caffeine by 14:00 today' : 'Bugün kafeini 14:00’te kes',
        advice: isEn
          ? 'Deep sleep tonight is your best fuel for tomorrow’s heavy shift. Avoid late-afternoon tea/coffee.'
          : 'Yarınki yoğun nöbetin en iyi yakıtı bu geceki derin uykudur; 14:00 sonrası çay/kahveyi azalt.',
      };
      sleep = {
        kind: 'sleep',
        badge: '22:30–06:30',
        headline: isEn ? 'Bank 8h full sleep tonight' : 'Bu gece 8 saat tam uyku depola',
        advice: isEn
          ? 'Dim screens 45 min before 22:30 to maximize REM and slow-wave sleep before duty.'
          : '22:30’dan 45 dk önce ekran ışığını azaltıp derin uyku depola.',
      };
      hydration = {
        kind: 'hydration',
        badge: '2.2 L',
        headline: isEn ? 'Prep snacks & hydrate early' : 'Nöbet çantasını hazırla + 2.2 L su',
        advice: isEn
          ? 'Pack nuts, fruit, and a water bottle tonight so you rely less on vending machines tomorrow.'
          : 'Yarın için kuruyemiş, meyve ve su mataranı akşamdan hazırla; ağır akşam yemeğinden kaçın.',
      };
    } else if (cur === 'day' || cur === 'evening') {
      statusTag = isEn ? 'Regular Shift' : 'Normal Vardiya';
      caffeine = {
        kind: 'caffeine',
        badge: '15:00',
        headline: isEn ? 'Caffeine cutoff at 15:00' : 'Kafein kesme saati: 15:00',
        advice: isEn
          ? 'Enjoy coffee in the morning peak (09:30–11:30) and stop by 15:00 for deep night sleep.'
          : 'Kahveyi kortizol düşüşünde (09:30–11:30) iç, 15:00 sonrası keserek uyku kaliteni koru.',
      };
      sleep = {
        kind: 'sleep',
        badge: '23:00–07:00',
        headline: isEn ? 'Consistent 7.5–8h sleep window' : '23:00–07:00 düzenli uyku penceresi',
        advice: isEn
          ? 'Keep a steady bedtime on non-night days to protect long-term cardiovascular & hormonal balance.'
          : 'Normal günlerde uyku saatini sabit tutmak uzun vadeli sirkadiyen dengeyi korur.',
      };
      hydration = {
        kind: 'hydration',
        badge: '2.0 L',
        headline: isEn ? '2L water + 5-min stretch breaks' : '2 L su + her 3 saatte kısa esneme',
        advice: isEn
          ? 'Drink a glass of water before each meal and stand/stretch briefly mid-shift.'
          : 'Her öğün öncesi 1 bardak su iç, vardiya ortasında 5 dk omuz/bel esnemesi yap.',
      };
    } else {
      statusTag = cur === 'leave' ? (isEn ? 'Annual Leave' : 'Yıllık İzin') : isEn ? 'Off / Rest Day' : 'Boş / Dinlenme Günü';
      caffeine = {
        kind: 'caffeine',
        badge: '15:00',
        headline: isEn ? 'Low-caffeine reset day (cutoff 15:00)' : 'Düşük kafeinli yenilenme (son: 15:00)',
        advice: isEn
          ? 'Reducing caffeine on off days lowers tolerance so it actually works when you need it on shift.'
          : 'Boş günlerde kafeini azaltmak toleransı düşürür; nöbette içtiğin kahve çok daha etkili olur.',
      };
      sleep = {
        kind: 'sleep',
        badge: '23:00–07:30',
        headline: isEn ? 'Natural wake-up & circadian anchor' : 'Doğal uyanma + akşam 23:00 uyku',
        advice: isEn
          ? 'Wake up without an alarm if possible, get morning light, and keep bedtime near 23:00.'
          : 'Mümkünse alarmsız uyan, sabah gün ışığı al ve gece 23:00 civarı yatarak ritmini koru.',
      };
      hydration = {
        kind: 'hydration',
        badge: '2.0 L + Hareket',
        headline: isEn ? 'Balanced meal + light cardio' : 'Dengeli öğün + 30 dk hafif yürüyüş',
        advice: isEn
          ? 'Light outdoor movement and 2L water accelerate recovery from previous shift blocks.'
          : 'Açık havada 30 dk hafif yürüyüş ve 2 L su, biriken nöbet yorgunluğunu hızla atar.',
      };
    }

    days.push({
      date,
      shiftType: cur,
      prevShiftType: prev,
      nextShiftType: next,
      statusTag,
      cards: [caffeine, sleep, hydration],
    });
  }

  return days;
}
