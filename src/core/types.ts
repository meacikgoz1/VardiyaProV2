/**
 * VardiyaPro çekirdek tip sözleşmesi.
 * src/core tamamen saf TypeScript'tir: React / React Native / Firebase import ETMEZ.
 */

/** 'YYYY-MM-DD' */
export type ISODate = string;

export interface DateRange {
  start: ISODate;
  end: ISODate; // dahil
}

export interface Staff {
  id: string;
  name: string;
  active: boolean;
  /** NÖBET TUTABİLİR: KAPALI ise kesinlikle nöbet alamaz, nöbet eşitliğine dahil edilmez. */
  canNobet: boolean;
  /** Yıllık izin dönemleri (takvim tarih aralığı, hafta sonları dahil girilebilir). */
  leaves: DateRange[];
  /** "İSTEK VAR MI?" anahtarı */
  requestsEnabled: boolean;
  /** Boş gün talepleri — kesin kısıt: bu günlere görev yazılamaz. */
  requests: DateRange[];
  /**
   * Her hafta tekrarlayan kişisel kurallar (haftanın günü: 0 = Pazar … 6 = Cumartesi). `weeklyOff`: o gün
   * hiç görev yazılmaz; `weeklyNoNobet`: yalnız nöbet yazılmaz. İstekten farkı: bir önceki gün nöbet
   * yazılabilir (nöbet o gün dinlenmeyle biter) ve elle verilen gün kuralın önüne geçer.
   */
  weeklyOff?: number[];
  weeklyNoNobet?: number[];
  createdAt: string;
  note?: string;
  /**
   * TÜRETİLMİŞ (kaydedilmez): yöneticinin bu kişiye elle verdiği, izne bitişik hafta sonuna denk gelen
   * günler. Bu günlerde "izne bitişik hafta sonu" engeli uygulanmaz; açık izin ve istek günleri etkilenmez.
   */
  pinnedWeekend?: ISODate[];
  /** TÜRETİLMİŞ (kaydedilmez): elle kilitlenmiş görev yüzünden haftalık kuralın uygulanmadığı günler. */
  liftedWeekly?: ISODate[];
}

export type DayKind = 'weekday' | 'saturday' | 'sunday' | 'holiday' | 'halfHoliday';

export interface Holiday {
  date: ISODate;
  name: string;
  /** Yarım gün (arife, 28 Ekim öğleden sonra) */
  half: boolean;
  kind: 'official' | 'religious' | 'arife';
  /** Kesinleşmemiş (tahmini) tarih */
  tentative: boolean;
}

/** Kullanıcının tatil listesinde yaptığı düzenlemeler (yıl bağımsız, tarih bazlı). */
export interface HolidayEdits {
  added: Holiday[];
  removed: ISODate[];
}

/** 'full': yasal dinlenme ve izin dışında iş günü boş kalmaz (çizelge kurulduktan sonra mesaiyle doldurulur) */
export type GapRuleMode = 'none' | 'max_days' | 'no_extra_gap' | 'full';

export interface GapRule {
  mode: GapRuleMode;
  /** Yalnızca mode === 'max_days' için geçerli (1..15, varsayılan 4). */
  maxDays?: number;
}

export interface GapDiagnostics {
  totalExtraGapDays: number;
  maxExtraGapExceeded: number;
  reasonIfNonZero?: string;
}

export interface LeaveWeekendRule {
  sides: 'both' | 'before' | 'after' | 'none';
  touch: 'nearest' | 'adjacent';
  /** İzne değen ama boş bırakılmayan hafta sonuna ne yazılabilir */
  duty?: 'both' | 'nobet' | 'mesai';
  /** İzinden önceki cumaya yazılabilir mi */
  fridayNobet?: boolean;
  fridayMesai?: boolean;
}

/** Bir gün için gereken personel: nöbet sayısı KESİN, mesai sayısı ayara göre en az/kesin. */
export interface DayDemand {
  nobet: number;
  mesai: number;
}

export interface Settings {
  unitName: string; // 'ANESTEZİ BİRİMİ'
  /** 'HH:MM' — nöbet her zaman 24 saat sürer (değiştirilemez kural). */
  nobetStart: string;
  mesaiStart: string;
  mesaiEnd: string;
  /** Normal çalışma hedefi için günlük saat (varsayılan 8). */
  dailyNormalHours: number;
  /** Yarım gün tatilde çalışılan/hedefe yazılan saat (varsayılan 4). */
  halfDayHours: number;
  demandDefaults: Record<DayKind, DayDemand>;
  /**
   * Haftanın gününe göre ihtiyaç (0 = Pazar … 6 = Cumartesi): "her Pazartesi 3 mesai, 1 nöbet".
   * Tanımlı gün için demandDefaults'un hafta içi/Cumartesi/Pazar değerinin yerine geçer.
   * Resmî tatil ve yarım gün tatil bundan etkilenmez; güne özel ayar her şeyden önceliklidir.
   */
  dowDemand?: Partial<Record<number, DayDemand>>;
  /** 'min': mesai ihtiyacı en az; motor eşitlik için fazladan mesai yazabilir. 'exact': tam sayı. */
  mesaiDemandMode: 'min' | 'exact';
  /**
   * 'hard' (varsayılan): gün aşırı nöbet (nöbet – boş – nöbet, d ve d+2) KESİN yasak; imkânsızsa çizelge
   * oluşturulmaz, neden bildirilir. 'soft': yalnızca azaltılır.
   * Nöbet – boş – mesai her zaman serbesttir ama tercih edilmez; motor olabildiğince azaltır.
   */
  gunAsiriMode: 'hard' | 'soft';
  /**
   * En uzun ardışık boşluk (gün): iki görev (nöbet/mesai) arasındaki görevsiz gün dizisi bundan uzun
   * olmamalı. 0 = kural kapalı. Nöbet sonrası dinlenme boşluğa sayılır; izin/istek/kilitli boş gün diziyi keser.
   */
  maxGap: number;
  /** 'hard' (varsayılan): uzun boşluk yazılmaz, gerekirse kullanıcıya sorulur. 'soft': yalnızca azaltılır. */
  gapMode: 'hard' | 'soft';
  /** 3 modlu esnek peşpeşe boşluk kuralı (none | max_days | no_extra_gap). */
  gapRule?: GapRule;
  /** Kurum yöntemi: bir nöbet için fiilî çalışmaya yazılacak saat (varsayılan 24 = gerçek süre). */
  nobetCreditHours: number;
  /** 'startMonth': nöbet saatleri başladığı aya yazılır. 'split': takvim gününe göre bölünür. */
  nobetAttribution: 'startMonth' | 'split';
  /**
   * Açıksa izne bitişik hafta sonundan önceki gün (cuma) nöbet yazılabilir: nöbet cumartesi sabahı biter,
   * cumartesi dinlenmedir, hafta sonunun kendisi yine boş kalır. Yıllık izin ve boş gün isteğinden
   * hemen önceki gün nöbet her durumda yasaktır. Varsayılan kapalı (gerekince akış açar).
   */
  nobetBeforeLeaveWeekend?: boolean;
  /** Yıllık izne bitişik hafta sonu boş bırakılsın mı? Varsayılan 'both'. */
  leaveWeekend?: LeaveWeekendRule['sides'];
  /** 'adjacent' (uygulamada hep bu): yalnızca izin hafta sonuna değiyorsa; 'nearest': en yakın hafta sonu (çekirdek varsayılanı) */
  leaveWeekendTouch?: LeaveWeekendRule['touch'];
  /** İzne değen ama boş bırakılmayan hafta sonuna ne yazılabilir (varsayılan ikisi de) */
  leaveWeekendDuty?: LeaveWeekendRule['duty'];
  /** İzinden önceki cumaya nöbet / mesai yazılabilir mi (varsayılan evet) */
  fridayNobet?: boolean;
  fridayMesai?: boolean;
  /** Açıksa eşitlik için girilen mesai sayısından fazlası yazılabilir. Varsayılan kapalı: tam girilen sayı. */
  extraMesai?: boolean;
  /**
   * Kişi yetmeyen günde: 1 kişi eksikse yaz ve bildir, fazlaysa izin iste (varsayılan 'small') /
   * sormadan mümkün olan sayıya indir / her seferinde dur ve sor.
   */
  shortStaff?: 'small' | 'reduce' | 'ask';
  /** Sadece mesai kişiye elle nöbet verilince kalan günler: hepsi mesai (varsayılan true) / normal dağıtım. */
  autoMesai?: boolean;
  solverTimeMs: number;
  /**
   * Gün aşırı kuralı: 'forbid' olmasın (gerekirse sorulur) · 'minimize' en aza indir · 'free' serbest
   * (tamamen gün aşırı düzen). Tanımsızsa motor eski `gunAsiriMode` davranışını kullanır.
   */
  gunAsiriRule?: 'forbid' | 'minimize' | 'free';
  /** Nöbet sayıları eşitlensin (varsayılan evet) */
  equalizeNobet?: boolean;
  /** Fazla mesai eşitlensin (varsayılan evet) */
  equalizeOvertime?: boolean;
  /** Peş peşe boş gün blokları kişiler arasında eşit dağıtılsın */
  equalizeGaps?: boolean;
  /** Ardışık 4+ gün mesai olmasın, mesai haftalara yayılsın */
  spreadMesai?: boolean;
  /**
   * Haftalık düzen: nöbet tutan kişi bir takvim haftasında (Pazartesi–Pazar) en çok `weekMesai` mesai ve
   * `weekNobet` nöbet tutsun. Mümkün olmayan yerde aşım az ve herkese dağıtılmış olur; özellikle "çok mesai
   * + o hafta sonu nöbet" haftasından kaçınılır. Uygulama varsayılanı açık, 2 mesai + 1 nöbet.
   */
  weekPattern?: boolean;
  weekMesai?: number;
  weekNobet?: number;
  /** Bu ay için seçilen öncelik sırası (çatışan kurallarda kullanıcı seçimi) */
  priority?: StageKey[];
  /** Açıkken hafta sonu (Cmt/Paz) nöbet sayıları da kişiler arasında eşitlenir (genel eşitlikten sonraki öncelik). */
  equalizeWeekend: boolean;
  /** Özel günlerde (resmî tatil) nöbet sayıları da eşitlenir. */
  equalizeHoliday: boolean;
  /** Beyaz etiket: uygulama adı ve vurgu rengi (#RRGGBB). Boşsa VardiyaPro / turuncu. */
  brandName?: string;
  accentColor?: string;
  /** Excel listesinin altındaki imza blokları (en çok 3): unvan + ad soyad */
  signatures: { title: string; name: string }[];
}

/** Sözlüksel öncelik adımları (ortools-service/lexsolver.py ile aynı adlar) */
export type StageKey =
  | 'short' | 'shortAsk' | 'gap' | 'nobetCap' | 'overtimeCap' | 'dayOnly' | 'gunAsiri' | 'gunAsiriPeak' | 'nobetRange' | 'overtime' | 'overtimeGroup'
  | 'heavyWeek' | 'weekLoad' | 'weekend' | 'holiday' | 'gapBalance' | 'mesaiRuns' | 'tidy';

export type CellType =
  | 'NOBET' // 24 saat nöbet başlangıcı
  | 'MESAI'
  | 'IZIN' // yıllık izin
  | 'BOS'
  | 'DINLENME' // nöbet sonrası zorunlu dinlenme
  | 'ISTEK' // istek nedeniyle boş
  | 'TATIL'; // resmî tatilde görevsiz

export interface Cell {
  t: CellType;
  /** Manuel kilit: yeniden optimizasyonda korunur. */
  locked?: boolean;
  /** İzin öncesi/sonrası hafta sonu boşluğu */
  leaveWeekend?: boolean;
}

/** cells[staffId][gün (1..N)] */
export type Cells = Record<string, Record<number, Cell>>;

export interface DayInfo {
  day: number; // 1..N
  date: ISODate;
  /** 0 = Pazar ... 6 = Cumartesi */
  dow: number;
  kind: DayKind;
  holiday?: Holiday;
  demand: DayDemand;
  /** Bu günün normal çalışma hedefine katkısı (saat). */
  targetHours: number;
}

export interface MonthCalendar {
  year: number;
  month: number; // 1..12
  daysInMonth: number;
  days: DayInfo[]; // index = day-1
  /** İzne bitişik hafta sonu kuralı (yoksa: iki taraf, en yakın) */
  leaveWeekend?: LeaveWeekendRule;
}

/** Önceki ayın sonundan taşan bilgiler. */
export interface PrevMonthInfo {
  /** Önceki ayın SON gününde nöbet başlatan personeller → bu ayın 1'i DİNLENME. */
  nobetOnLastDay: string[];
  /** Önceki ayın sondan bir önceki gününde nöbet tutanlar → 1'inde nöbet gün aşırı olur. */
  nobetOnSecondLastDay: string[];
}

export type BlockReason = 'IZIN' | 'IZIN_HS' | 'ISTEK' | 'HAFTALIK' | 'DINLENME_PREV';

export interface StaffBlocks {
  /** byDay[gün] = engel nedeni (yoksa tanımsız) */
  byDay: Record<number, BlockReason>;
  /** Sonraki ayın 1'i izin/istek/izin hafta sonu ise ayın son gününde nöbet başlatılamaz. */
  nextMonthFirstDayBlocked: boolean;
  /** Sonraki ayın 1'i yalnızca izne bitişik hafta sonu olduğu için engelli */
  nextMonthFirstDayLeaveWeekend?: boolean;
  /** Gün tümüyle kapalı değil ama nöbet / mesai yazılamaz (izin çevresi kuralları) */
  noNobet?: Record<number, true>;
  noMesai?: Record<number, true>;
}

export interface PersonStats {
  staffId: string;
  name: string;
  canNobet: boolean;
  nobetCount: number;
  nobetHours: number;
  mesaiCount: number;
  mesaiHours: number;
  /** Cumartesi/Pazar takvim günlerine düşen fiilî çalışma saati */
  weekendHours: number;
  /** Resmî tatil (tam+yarım tatil kısmı) günlerine düşen fiilî çalışma saati */
  holidayHours: number;
  totalHours: number;
  baseTarget: number;
  /** Hedeften düşen yıllık izin günü (hafta içi, tatil olmayan) */
  leaveDays: number;
  leaveHours: number;
  /** Düzeltilmiş hedef = baseTarget - leaveHours */
  target: number;
  /** totalHours - target */
  net: number;
  overtime: number; // max(net,0)
  deficit: number; // max(-net,0)
  freeDays: number;
  freeWeekendDays: number;
  gunAsiriCount: number;
  /** Nöbet – boş – mesai sayısı (nöbet d, mesai d+2): serbest ama tercih edilmez */
  restThenMesaiCount: number;
  weekendNobetCount: number;
  holidayDutyCount: number;
  /** En uzun ardışık boşluk (gün; bkz. gaps.ts) */
  maxGap: number;
  /** settings.maxGap'ten uzun boşluk sayısı (kural kapalıysa 0) */
  longGapCount: number;
}

export interface ScheduleStats {
  persons: PersonStats[];
  overtimeMin: number;
  overtimeMax: number;
  overtimeRange: number;
  overtimeMean: number;
  overtimeStd: number;
  nobetRange: number; // yalnızca nöbet tutabilenler arasında
  mesaiRange: number;
  freeRange: number;
  gunAsiriTotal: number;
  restThenMesaiTotal: number;
  /** maxGap'ten uzun boşluk sayısı (tüm personel) */
  longGapTotal: number;
  totalNobet: number;
  totalMesai: number;
  totalOvertime: number;
}

export interface Violation {
  code:
    | 'REST_AFTER_NOBET'
    | 'NOBET_NOT_ALLOWED'
    | 'WORK_ON_LEAVE'
    | 'WORK_ON_LEAVE_WEEKEND'
    | 'WORK_ON_REQUEST'
    | 'WORK_ON_WEEKLY'
    | 'NOBET_INTO_BLOCKED'
    | 'DEMAND_NOBET'
    | 'DEMAND_MESAI'
    | 'GUN_ASIRI'
    | 'LONG_GAP'
    | 'INACTIVE_STAFF';
  severity: 'hard' | 'soft';
  staffId?: string;
  day?: number;
  message: string; // Türkçe
}

/** Çizelge kurulamadığında sorunun türü (UI bunu i18n anahtarına çevirir). */
export type DiagnosisCode =
  | 'NO_STAFF'
  | 'NO_NOBET_STAFF'
  | 'OVERRIDE_LOCKS_EXCEED'
  | 'OVERRIDE_TOO_MANY'
  | 'LOCK_CANNOT_NOBET'
  | 'LOCK_ON_BLOCKED'
  | 'LOCK_NOBET_BEFORE_BLOCKED'
  | 'LOCK_AFTER_NOBET'
  | 'LOCK_GUN_ASIRI'
  | 'LOCK_NOBET_EXCESS'
  | 'LOCK_MESAI_EXCESS'
  | 'CAP_NOBET'
  | 'CAP_WORK'
  | 'CAP_TWO_DAYS'
  | 'CAP_AFTER_REST'
  | 'CAP_GUN_ASIRI'
  | 'GUN_ASIRI_INFEASIBLE'
  | 'SEARCH_FAILED'
  | 'LONG_GAP'
  | 'CANCELLED'
  | 'INTERNAL';

/**
 * Kullanıcının sorunu çözmek için değiştirebileceği şeyler. Yasal kurallar (nöbet sonrası dinlenme,
 * izin) burada ASLA yer almaz: bunlar gevşetilemez.
 */
export type RelaxOption =
  | 'gunAsiriSoft' // gün aşırı nöbet yasağını "yalnızca azalt" yap
  | 'overtimeLoose' // bu ay gün aşırı yerine daha büyük mesai farkını kabul et
  | 'gapSoft' // en uzun boşluk kuralını "yalnızca azalt" yap
  | 'gapIncrease' // en uzun boşluk sınırını artır
  | 'reduceDemand' // o günün ihtiyacını azalt
  | 'increaseDemand' // kilit sayısı ihtiyacı aşıyorsa ihtiyacı artır
  | 'removeLock' // elle konmuş kilidi kaldır
  | 'editRequest' // personelin boş gün isteğini düzenle (yalnızca yasal olmayan istekler; yıllık izin değil)
  | 'enableNobet' // bir personelin "nöbet tutabilir" ayarını aç
  | 'addStaff'
  | 'editOverride'; // kişiye özel nöbet sayısını değiştir

/** Bir personelin o gün neden kullanılamadığı. */
export type UnavailableReason =
  | 'IZIN' // yıllık izin (yasal)
  | 'IZIN_HS' // izne bitişik hafta sonu
  | 'ISTEK' // personelin boş gün isteği
  | 'HAFTALIK' // kişinin her hafta tekrarlayan kuralı
  | 'DINLENME_PREV' // önceki ay son gün nöbeti sonrası dinlenme (yasal)
  | 'NEXT_DAY_BLOCKED' // nöbet 24 saat sürer, ertesi gün izinli/istekli
  | 'CANNOT_NOBET' // personel nöbet tutmuyor
  | 'LOCKED_OFF'; // elle BOŞ kilidi

export interface UnavailableStaff {
  staffId: string;
  reason: UnavailableReason;
  /** true: yasal/kesin neden, kullanıcı normal müdahaleyle aşamaz. */
  legal: boolean;
}

export interface Diagnosis {
  day?: number;
  staffId?: string;
  message: string; // Sorunun nedeni (Türkçe)
  suggestion: string; // Çözüm önerisi (Türkçe)
  code?: DiagnosisCode;
  /** Gevşetilebilecek ayarlar; boşsa yalnızca elle düzenleme/ihtiyaç değişikliği çözer. */
  relax?: RelaxOption[];
  /** Gün bazlı kapasite sorunlarında: gereken ve uygun kişi sayısı. */
  need?: number;
  available?: number;
  /** Gün aşırı izni sorulurken: en az kaç tane gerektiği ve bunun kanıtlanıp kanıtlanmadığı */
  min?: number;
  proven?: boolean;
  /** Mesai farkı sınırı olmasaydı gereken gün aşırı (kanıtlıysa) */
  base?: number;
  /** Gün aşırısız listede nöbet tutanlar arasındaki mesai farkı (saat) */
  looseHours?: number;
  /** O gün kullanılamayan personel ve nedenleri (Sorunlar ekranı için). */
  unavailable?: UnavailableStaff[];
}

/** Kullanıcı kilitleri: yalnızca atanabilir durumlar. */
export type LockValue = 'NOBET' | 'MESAI' | 'BOS';
export type Locks = Record<string, Record<number, LockValue>>;
export type NobetOverrides = Record<string, { count?: number; days?: number[]; /** Kişiye sabit verilen mesai günleri (MESAI kilidi) */ mesaiDays?: number[] }>;

export interface SolveInput {
  calendar: MonthCalendar;
  /** Yalnızca aktif personel */
  staff: Staff[];
  settings: Settings;
  prev: PrevMonthInfo;
  locks: Locks;
  /**
   * O aya özel kişi nöbet isteği: count verilirse kişi tam o kadar nöbet alır (nöbet eşitliği hesabından
   * muaf tutulur); canNobet=false olan (yalnızca mesai) personel de bu sayede o ay nöbet tutabilir.
   * Belirli günler istenirse bunlar NOBET kilidi (locks) olarak gelir.
   */
  nobetOverrides?: NobetOverrides;
  seed?: number;
  /** İptal: kullanıcı "Durdur" dediğinde çözücü en geç ~30 ms içinde ok:false/reason 'cancelled' döner. */
  signal?: AbortSignal;
  /** 0..1 ilerleme ve aşama adı */
  onProgress?: (fraction: number, stage: string) => void;
}

export type SolveResult =
  | {
      ok: true;
      cells: Cells;
      stats: ScheduleStats;
      warnings: string[];
      /** gün aşırı kısıtı kesin kural olarak uygulandı mı (gunAsiriMode === 'hard' ise her zaman true) */
      gunAsiriHardApplied: boolean;
      /** Boşluk kuralı tanı bilgisi (özellikle no_extra_gap ve max_days için) */
      diagnostics?: GapDiagnostics;
    }
  | {
      ok: false;
      diagnoses: Diagnosis[];
      /** 'gap': yalnızca en uzun boşluk kuralı (gapMode 'hard') sağlanamadı; 'soft' ile çözüm denenebilir. */
      reason?: 'gap' | 'cancelled';
    };

/** Oluştururken kullanıcının girdisinden farklı yapılan işler ("bu yüzden böyle yaptım") */
export type BuildNote =
  | { kind: 'clamp'; day: number; want: number; got: number }
  | { kind: 'gunAsiri'; day: number; staffId: string }
  | { kind: 'pinDropped'; staffId: string; days: number[] }
  | { kind: 'raised'; day: number; from: number; to: number }
  | { kind: 'longGap' }
  | { kind: 'tried'; steps: ('rules' | 'gap' | 'gunAsiri')[] };

/** Çizelgeyi hangi motorun kurduğu ve neyin kanıtlandığı (yalnız bu cihazda) */
export interface EngineReport {
  /** 'cpsat': sunucudaki OR-Tools; 'offline': telefondaki yedek motor (en iyilik garanti değil) */
  source: 'cpsat' | 'offline';
  offlineReason?: 'notConfigured' | 'unreachable' | 'timeout' | 'error';
  ms: number;
  stages?: { key: StageKey; value: number | null; proven: boolean }[];
  /** Eşitlik kuralları (mesai farkı sınırı, hafta sonu) olmasaydı yetecek en az gün aşırı */
  gunAsiriBase?: { value: number; proven: boolean };
  /** Yalnız hafta sonu eşitliği olmasaydı yetecek en az gün aşırı */
  gunAsiriBeforeWeekend?: { value: number; proven: boolean };
  /** Çizelge kurulduğu andaki girdilerin özeti; girdiler değiştiyse kanıtlar geçersizdir */
  signature?: string;
}

export interface MonthPlan {
  id: string; // 'YYYY-MM'
  year: number;
  month: number;
  /** Güne özel personel ihtiyacı (kullanıcı girdisi) */
  demandOverrides: Record<number, DayDemand>;
  demandConfirmed: boolean;
  /** Kullanıcı bu ay için zorunlu gün aşırı nöbeti onayladı (nöbet–boş–nöbet serbest, azaltılır). */
  allowGunAsiri?: boolean;
  /** Kullanıcı bu ay için zorunlu uzun boşluğu (maxGap'ten uzun) onayladı (kural yalnızca azaltılır). */
  allowLongGap?: boolean;
  /** Bu ay için kişiye özel nöbet sayısı / günleri isteği (solver.nobetOverrides ve kilitlere çevrilir). */
  nobetOverrides?: NobetOverrides;
  cells: Cells | null;
  status: 'empty' | 'generated' | 'edited' | 'infeasible';
  generatedAt?: string;
  /** Çizelge oluşturulduğu andaki personel listesi (personel geçmişi için) */
  staffSnapshot: Staff[];
  warnings: string[];
  diagnoses: Diagnosis[];
  /** Son oluşturmanın notları (yalnız bu cihazda) */
  buildNotes?: BuildNote[];
  engine?: EngineReport;
  /** Çatışan kurallarda kullanıcının bu ay için seçtiği öncelik sırası (yalnız bu cihazda) */
  priority?: StageKey[];
}

export const DEFAULT_SETTINGS: Settings = {
  unitName: 'ANESTEZİ BİRİMİ',
  nobetStart: '08:30',
  mesaiStart: '08:30',
  mesaiEnd: '16:30',
  dailyNormalHours: 8,
  halfDayHours: 4,
  demandDefaults: {
    weekday: { nobet: 1, mesai: 3 },
    halfHoliday: { nobet: 1, mesai: 3 },
    saturday: { nobet: 1, mesai: 0 },
    sunday: { nobet: 1, mesai: 0 },
    holiday: { nobet: 1, mesai: 0 },
  },
  mesaiDemandMode: 'min',
  gunAsiriMode: 'hard',
  maxGap: 4,
  gapMode: 'hard',
  nobetCreditHours: 24,
  nobetAttribution: 'startMonth',
  solverTimeMs: 4000,
  equalizeWeekend: false,
  equalizeHoliday: false,
  signatures: [
    { title: 'BİRİM SORUMLUSU', name: 'SABRİ ÇAYIR' },
    { title: 'SAĞLIK BAKIM HİZMETLERİ MÜDÜRÜ', name: 'SERAP GÖK' },
    { title: 'BAŞHEKİM', name: 'Uzm.Dr.Tulu Emre EKEM' },
  ],
};

export const MONTHS_TR = [
  'OCAK', 'ŞUBAT', 'MART', 'NİSAN', 'MAYIS', 'HAZİRAN',
  'TEMMUZ', 'AĞUSTOS', 'EYLÜL', 'EKİM', 'KASIM', 'ARALIK',
];
export const DOW_TR_SHORT = ['Paz', 'Pzt', 'Sal', 'Çar', 'Per', 'Cum', 'Cmt'];
