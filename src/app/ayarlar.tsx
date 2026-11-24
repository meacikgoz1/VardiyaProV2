import { Cloud, Download, LogOut, Plus, RefreshCw, RotateCcw, Save, Trash2, Undo2, Upload } from 'lucide-react-native';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, View } from 'react-native';
import { durationHours, fromUTC, toUTC } from '../core/dates';
import { computeFeasibleGapBounds } from '../core/gaps';
import { DayKind, DEFAULT_SETTINGS, type GapRuleMode, Holiday, Settings } from '../core/types';
import { isFirebaseConfigured, repository } from '../data';
import type { BackupFile } from '../data';
import { downloadBackup, pickBackupFile } from '../data/backupIO';
import { useI18n, type Currency, type Locale } from '../i18n';
import { useApp } from '../store/AppContext';
import { Accordion, Badge, Button, Card, Field, IconBtn, Notice, Screen, Segmented, Sheet, Stepper, T, Toggle } from '../ui/kit';
import { radius, space, useTheme, useThemeControl } from '../ui/theme';

const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

const errMsg = (e: unknown) => (e instanceof Error ? e.message : String(e));
const fmt = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1).replace('.', ','));
const validDate = (d: string) => DATE_RE.test(d) && fromUTC(toUTC(d)) === d;
const dmy = (d: string) => {
  const [y, m, dd] = d.split('-');
  return `${dd}.${m}.${y}`;
};

const DOW_FULL = ['Pazar', 'Pazartesi', 'Salı', 'Çarşamba', 'Perşembe', 'Cuma', 'Cumartesi'];
const KIND_LABEL: Record<DayKind, string> = {
  weekday: 'Hafta içi',
  halfHoliday: 'Yarım gün tatil',
  saturday: 'Cumartesi',
  sunday: 'Pazar',
  holiday: 'Resmî tatil',
};
const KIND_ORDER: DayKind[] = ['weekday', 'halfHoliday', 'saturday', 'sunday', 'holiday'];

const PRIORITIES = [
  'En uzun boşluk sınırını aşmama',
  'Fazla mesai eşitliği',
  'Nöbet sayısı eşitliği (nöbet tutabilenler arasında)',
  'Gün aşırı nöbetleri azaltma',
  'Ardışık boşlukların eşitliği (en uzun boşluklar kısa ve eşit)',
  'Normal mesai sayısı eşitliği',
  'Boş gün eşitliği (özellikle hafta sonu boşlukları)',
  'Genel adalet (hafta sonu / resmî tatil yükü, nöbetlerin aya yayılması)',
];

function parseNum(x: string): number | null {
  const s = x.trim().replace(',', '.');
  if (!/^\d+(\.\d+)?$/.test(s)) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

/** Sayı girişi: geçersiz metin hiçbir zaman ayara yazılmaz (NaN yok). */
function NumField({
  label,
  value,
  onValue,
  min,
  max,
  hint,
}: {
  label: string;
  value: number;
  onValue: (n: number) => void;
  min: number;
  max: number;
  hint?: string;
}) {
  const [text, setText] = useState(String(value));
  useEffect(() => {
    if (parseNum(text) !== value) setText(String(value));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);
  const n = parseNum(text);
  const bad = n === null || n < min || n > max;
  return (
    <Field
      label={label}
      value={text}
      keyboardType="decimal-pad"
      onChangeText={(x) => {
        setText(x);
        const v = parseNum(x);
        if (v !== null && v >= min && v <= max) onValue(v);
      }}
      onBlur={() => setText(String(value))}
      hint={bad ? `${min} ile ${max} arasında bir sayı girin.` : hint}
      style={bad ? { borderColor: '#DC2626' } : undefined}
    />
  );
}

function Section({ title, defaultOpen = false, children }: { title: string; defaultOpen?: boolean; children: React.ReactNode }) {
  return (
    <Accordion title={title} defaultOpen={defaultOpen}>
      {children}
    </Accordion>
  );
}

export default function AyarlarScreen() {
  const t = useTheme();
  const app = useApp();
  const { locale, setLocale, currency, setCurrency, t: tr } = useI18n();
  const { mode, setMode } = useThemeControl();
  const [cloudMsg, setCloudMsg] = useState<{ tone: 'success' | 'danger' | 'info'; text: string } | null>(null);
  const [cloudAuthBusy, setCloudAuthBusy] = useState(false);
  const locked = !app.canEdit;

  const [draft, setDraft] = useState<Settings>(app.settings);
  const prevRef = useRef(app.settings);
  useEffect(() => {
    // Kullanıcı henüz değişiklik yapmadıysa kayıtlı ayarlarla senkron kal
    setDraft((d) => (JSON.stringify(d) === JSON.stringify(prevRef.current) ? app.settings : d));
    prevRef.current = app.settings;
  }, [app.settings]);

  const dirty = JSON.stringify(draft) !== JSON.stringify(app.settings);
  const [saved, setSaved] = useState(false);
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);

  const timesOk = TIME_RE.test(draft.nobetStart) && TIME_RE.test(draft.mesaiStart) && TIME_RE.test(draft.mesaiEnd);
  const unitOk = draft.unitName.trim().length > 0;
  const canSave = !locked && dirty && timesOk && unitOk && !saving;

  const patch = (p: Partial<Settings>) => {
    setSaved(false);
    setDraft((d) => ({ ...d, ...p }));
  };
  const setDemand = (k: DayKind, field: 'nobet' | 'mesai', v: number) => {
    setSaved(false);
    setDraft((d) => ({ ...d, demandDefaults: { ...d.demandDefaults, [k]: { ...d.demandDefaults[k], [field]: v } } }));
  };

  const doSave = async () => {
    setErr(null);
    setSaving(true);
    try {
      await app.saveSettings({ ...draft, unitName: draft.unitName.trim() });
      setSaved(true);
    } catch (e) {
      setErr(errMsg(e));
    } finally {
      setSaving(false);
    }
  };

  // ---- Resmî tatiller ----
  const [hy, setHy] = useState(app.year);
  const edits = app.holidayEdits;
  const [hDate, setHDate] = useState('');
  const [hName, setHName] = useState('');
  const [hHalf, setHHalf] = useState(false);
  const [hErr, setHErr] = useState<string | null>(null);
  const [hBusy, setHBusy] = useState(false);
  const [rmTarget, setRmTarget] = useState<Holiday | null>(null);

  const holidayList = useMemo(() => app.holidays.slice().sort((a, b) => (a.date < b.date ? -1 : 1)), [app.holidays]);

  const saveEdits = async (e: typeof edits): Promise<boolean> => {
    setHErr(null);
    setHBusy(true);
    try {
      await app.saveHolidayEdits(e);
      return true;
    } catch (x) {
      setHErr(errMsg(x));
      return false;
    } finally {
      setHBusy(false);
    }
  };

  const addHoliday = async () => {
    if (!validDate(hDate.trim())) {
      setHErr('Tarihi YYYY-AA-GG biçiminde ve geçerli bir gün olarak girin (örn. 2026-05-19).');
      return;
    }
    if (!hName.trim()) {
      setHErr('Tatil / özel gün adını girin.');
      return;
    }
    const date = hDate.trim();
    const h: Holiday = { date, name: hName.trim(), half: hHalf, kind: 'official', tentative: false };
    const ok = await saveEdits({ added: [...edits.added, h], removed: edits.removed.filter((d) => d !== date) });
    if (ok) {
      setHDate('');
      setHName('');
      setHHalf(false);
    }
  };

  const confirmRemove = async () => {
    if (!rmTarget) return;
    const isAdded = edits.added.some((h) => h.date === rmTarget.date && h.name === rmTarget.name);
    const next = isAdded
      ? { ...edits, added: edits.added.filter((h) => !(h.date === rmTarget.date && h.name === rmTarget.name)) }
      : { ...edits, removed: [...edits.removed, rmTarget.date] };
    const ok = await saveEdits(next);
    if (ok) setRmTarget(null);
  };

  // ---- Veri ve güvenlik ----
  const [dataBusy, setDataBusy] = useState(false);
  const [pending, setPending] = useState<BackupFile | null>(null);
  const [dataMsg, setDataMsg] = useState<{ tone: 'success' | 'danger'; text: string } | null>(null);

  const doBackup = async () => {
    setDataMsg(null);
    setDataBusy(true);
    try {
      const b = await repository.exportBackup();
      await downloadBackup(b);
      setDataMsg({ tone: 'success', text: `Yedek hazırlandı (${b.staff.length} personel, ${b.monthPlans.length} aylık çizelge).` });
    } catch (e) {
      setDataMsg({ tone: 'danger', text: errMsg(e) });
    } finally {
      setDataBusy(false);
    }
  };
  const doPick = async () => {
    setDataMsg(null);
    setDataBusy(true);
    try {
      const b = await pickBackupFile();
      if (b) setPending(b);
    } catch (e) {
      setDataMsg({ tone: 'danger', text: errMsg(e) });
    } finally {
      setDataBusy(false);
    }
  };
  const doRestore = async () => {
    if (!pending) return;
    setDataBusy(true);
    try {
      await repository.importBackup(pending);
      setPending(null);
      setDataMsg({ tone: 'success', text: 'Yedek yüklendi. Veriler yenilenmediyse uygulamayı yeniden başlatın.' });
    } catch (e) {
      setPending(null);
      setDataMsg({ tone: 'danger', text: errMsg(e) });
    } finally {
      setDataBusy(false);
    }
  };

  const nobetDur = 24;
  const mesaiDur = timesOk ? durationHours(draft.mesaiStart, draft.mesaiEnd) : null;

  const lockWrap = (children: React.ReactNode) => (
    <View pointerEvents={locked ? 'none' : 'auto'} style={{ opacity: locked ? 0.55 : 1, gap: 14 }}>
      {children}
    </View>
  );

  return (
    <View style={{ flex: 1 }}>
      <Screen title="Ayarlar" subtitle="Çalışma saatleri, hesaplama kuralları, ihtiyaçlar ve veri yönetimi">
        {locked ? <Badge text="Yalnızca görüntüleme" color={t.textMuted} bg={t.surfaceAlt} /> : null}

        <Section title={tr('wizard.mySystemTitle')} defaultOpen>
          <View style={{ gap: 10 }}>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
              {app.workProfile.shiftDefinitions.map((d) => (
                <Badge key={d.id} text={`${d.code} · ${d.startTime}–${d.endTime} (${d.durationHours}${tr('shift.hoursShort')})`} />
              ))}
            </View>
            <View style={{ flexDirection: 'row' }}>
              <Button
                title={tr('wizard.mySystemChange')}
                variant="secondary"
                size="sm"
                onPress={() => app.setOnboardingOpen(true)}
              />
            </View>
          </View>
        </Section>

        <Section title="1. Birim">
          {lockWrap(
            <Field
              label="Birim adı"
              value={draft.unitName}
              onChangeText={(x) => patch({ unitName: x })}
              hint="Excel çıktısının başlığında kullanılır."
            />,
          )}
          {!unitOk ? <T size={12} color={t.danger}>Birim adı boş olamaz.</T> : null}
          {lockWrap(
            <View style={{ gap: 10 }}>
              <Field
                label="Uygulama adı (marka)"
                value={draft.brandName ?? ''}
                onChangeText={(x) => patch({ brandName: x })}
                hint="Menüde ve giriş ekranında görünür. Boşsa VardiyaPro."
              />
              <T size={12.5} weight="600" muted>
                Vurgu rengi
              </T>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
                {[undefined, '#2F6BFF', '#12A150', '#8B5CF6', '#E11D48', '#0EA5A5'].map((c) => {
                  const on = (draft.accentColor ?? undefined) === c;
                  return (
                    <Pressable
                      key={c ?? 'default'}
                      accessibilityRole="button"
                      accessibilityLabel={c ? `Vurgu rengi ${c}` : 'Varsayılan turuncu'}
                      onPress={() => patch({ accentColor: c })}
                      style={{ width: 34, height: 34, borderRadius: 17, backgroundColor: c ?? '#FF7A1A', borderWidth: on ? 3 : 1, borderColor: on ? t.text : t.border }}
                    />
                  );
                })}
              </View>
            </View>,
          )}
          <T size={12.5} weight="600" muted>
            Excel imza blokları (listenin altında, soldan sağa)
          </T>
          {lockWrap(
            <View style={{ gap: 10 }}>
              {[0, 1, 2].map((i) => {
                const sg = draft.signatures?.[i] ?? { title: '', name: '' };
                const setSg = (next: { title: string; name: string }) => {
                  const list = [0, 1, 2].map((k) => draft.signatures?.[k] ?? { title: '', name: '' });
                  list[i] = next;
                  patch({ signatures: list });
                };
                return (
                  <View key={i} style={{ flexDirection: 'row', gap: 10, flexWrap: 'wrap' }}>
                    <Field label={`${i + 1}. imza — unvan`} value={sg.title} onChangeText={(x) => setSg({ ...sg, title: x })} />
                    <Field label={`${i + 1}. imza — ad soyad`} value={sg.name} onChangeText={(x) => setSg({ ...sg, name: x })} />
                  </View>
                );
              })}
            </View>,
          )}
        </Section>

        <Section title="2. Çalışma saatleri">
          {lockWrap(
            <>
              <View style={{ gap: 6 }}>
                <Field
                  label="Nöbet başlangıcı (SS:DD)"
                  value={draft.nobetStart}
                  onChangeText={(x) => patch({ nobetStart: x })}
                  placeholder="08:30"
                  autoCapitalize="none"
                  style={TIME_RE.test(draft.nobetStart) ? undefined : { borderColor: t.danger }}
                />
                {TIME_RE.test(draft.nobetStart) ? (
                  <T size={12.5} muted>
                    Bitiş: ertesi gün {draft.nobetStart} — nöbet her zaman {nobetDur} saattir (değiştirilemez).
                  </T>
                ) : (
                  <T size={12} color={t.danger}>
                    Saat SS:DD biçiminde olmalı (örn. 08:30).
                  </T>
                )}
              </View>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12 }}>
                <View style={{ flexBasis: 180, flexGrow: 1 }}>
                  <Field
                    label="Mesai başlangıç (SS:DD)"
                    value={draft.mesaiStart}
                    onChangeText={(x) => patch({ mesaiStart: x })}
                    placeholder="08:30"
                    autoCapitalize="none"
                    style={TIME_RE.test(draft.mesaiStart) ? undefined : { borderColor: t.danger }}
                  />
                </View>
                <View style={{ flexBasis: 180, flexGrow: 1 }}>
                  <Field
                    label="Mesai bitiş (SS:DD)"
                    value={draft.mesaiEnd}
                    onChangeText={(x) => patch({ mesaiEnd: x })}
                    placeholder="16:30"
                    autoCapitalize="none"
                    style={TIME_RE.test(draft.mesaiEnd) ? undefined : { borderColor: t.danger }}
                  />
                </View>
              </View>
              {mesaiDur !== null ? (
                <T size={12.5} muted>
                  Mesai süresi: {fmt(mesaiDur)} saat
                </T>
              ) : (
                <T size={12} color={t.danger}>
                  Mesai saatleri SS:DD biçiminde olmalı.
                </T>
              )}
            </>,
          )}
        </Section>

        <Section title="3. Fazla mesai hesaplama">
          {lockWrap(
            <>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12 }}>
                <View style={{ flexBasis: 160, flexGrow: 1 }}>
                  <NumField label="Günlük normal saat" value={draft.dailyNormalHours} min={1} max={24} onValue={(n) => patch({ dailyNormalHours: n })} />
                </View>
                <View style={{ flexBasis: 160, flexGrow: 1 }}>
                  <NumField label="Yarım gün tatil saati" value={draft.halfDayHours} min={0} max={24} onValue={(n) => patch({ halfDayHours: n })} />
                </View>
              </View>
              <NumField
                label="Bir nöbet için fiilî çalışmaya yazılan saat (kurum yöntemi)"
                value={draft.nobetCreditHours}
                min={1}
                max={48}
                hint="Varsayılan 24."
                onValue={(n) => patch({ nobetCreditHours: n })}
              />
              <View style={{ gap: 6 }}>
                <T size={12.5} weight="600" muted>
                  Nöbet saatinin aya yazılması
                </T>
                <Segmented<Settings['nobetAttribution']>
                  value={draft.nobetAttribution}
                  onChange={(v) => patch({ nobetAttribution: v })}
                  options={[
                    { value: 'startMonth', label: 'Başladığı aya yaz' },
                    { value: 'split', label: 'Takvim gününe göre böl' },
                  ]}
                />
              </View>
            </>,
          )}
          <View style={{ backgroundColor: t.surfaceAlt, borderRadius: radius.md, padding: space.md, gap: 6 }}>
            <T size={12} weight="800" muted>
              FORMÜL
            </T>
            <T size={13}>Normal hedef = resmî tatil olmayan hafta içi gün × günlük saat − yıllık izin günleri × günlük saat</T>
            <T size={13}>Net fark = fiilî çalışma − düzeltilmiş hedef</T>
          </View>
        </Section>

        <Section title="4. Günlük personel ihtiyacı (varsayılanlar)">
          {lockWrap(
            <>
              {KIND_ORDER.map((k) => (
                <View key={k} style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 12, justifyContent: 'space-between' }}>
                  <T weight="700" style={{ minWidth: 130 }}>
                    {KIND_LABEL[k]}
                  </T>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 16, flexWrap: 'wrap' }}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                      <T size={12.5} muted>
                        Nöbet
                      </T>
                      <Stepper label={`${KIND_LABEL[k]} nöbet`} value={draft.demandDefaults[k].nobet} min={0} max={30} onChange={(v) => setDemand(k, 'nobet', v)} />
                    </View>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                      <T size={12.5} muted>
                        Mesai
                      </T>
                      <Stepper label={`${KIND_LABEL[k]} mesai`} value={draft.demandDefaults[k].mesai} min={0} max={30} onChange={(v) => setDemand(k, 'mesai', v)} />
                    </View>
                  </View>
                </View>
              ))}
              <View style={{ gap: 10, borderTopWidth: 1, borderTopColor: '#8884', paddingTop: 12 }}>
                <T weight="800">Haftanın gününe göre ihtiyaç</T>
                <T size={11.5} muted>
                  Her Pazartesi / Salı / … için ayrı kişi sayısı girin (ör. Pazartesi 3 mesai, Salı 4 mesai, her gün 1 nöbet).
                  Burada girilen değer yukarıdaki hafta içi / Cumartesi / Pazar varsayılanının yerine geçer. Resmî tatiller
                  yukarıdaki satırlardan, tek tek günler Takvim ekranından ayarlanır.
                </T>
                {[1, 2, 3, 4, 5, 6, 0].map((w) => {
                  const base = w === 6 ? draft.demandDefaults.saturday : w === 0 ? draft.demandDefaults.sunday : draft.demandDefaults.weekday;
                  const cur = draft.dowDemand?.[w] ?? base;
                  const set = (field: 'nobet' | 'mesai', v: number) => patch({ dowDemand: { ...(draft.dowDemand ?? {}), [w]: { ...cur, [field]: v } } });
                  return (
                    <View key={w} style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 12, justifyContent: 'space-between' }}>
                      <T weight="700" style={{ minWidth: 110 }}>
                        {DOW_FULL[w]}
                      </T>
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 16, flexWrap: 'wrap' }}>
                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                          <T size={12.5} muted>Nöbet</T>
                          <Stepper label={`${DOW_FULL[w]} nöbet`} value={cur.nobet} min={0} max={30} onChange={(v) => set('nobet', v)} />
                        </View>
                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                          <T size={12.5} muted>Mesai</T>
                          <Stepper label={`${DOW_FULL[w]} mesai`} value={cur.mesai} min={0} max={30} onChange={(v) => set('mesai', v)} />
                        </View>
                      </View>
                    </View>
                  );
                })}
                {draft.dowDemand && Object.keys(draft.dowDemand).length ? (
                  <Button title="Gün ayarlarını sıfırla" variant="ghost" size="sm" onPress={() => patch({ dowDemand: undefined })} />
                ) : null}
              </View>
              <View style={{ gap: 6 }}>
                <T size={12.5} weight="600" muted>
                  Mesai ihtiyacı modu
                </T>
                <Segmented<Settings['mesaiDemandMode']>
                  value={draft.mesaiDemandMode}
                  onChange={(v) => patch({ mesaiDemandMode: v })}
                  options={[
                    { value: 'min', label: 'En az (motor eşitlik için fazladan mesai yazabilir)' },
                    { value: 'exact', label: 'Tam sayı' },
                  ]}
                />
              </View>
            </>,
          )}
        </Section>

        <Section title="5. Optimizasyon">
          {lockWrap(
            <>
              <View style={{ gap: 8 }}>
                <T size={12.5} weight="600" muted>
                  Ek eşitleme
                </T>
                <Toggle value={!!draft.equalizeWeekend} onChange={(v) => patch({ equalizeWeekend: v })} label="Hafta sonu nöbetlerini de eşitle" />
                <Toggle value={!!draft.equalizeHoliday} onChange={(v) => patch({ equalizeHoliday: v })} label="Resmî / özel gün nöbetlerini de eşitle" />
                <T size={11.5} muted>
                  Açık olduğunda, genel nöbet ve fazla mesai eşitliği bozulmadan Cumartesi-Pazar (ve resmî tatil) nöbet sayıları kişiler arasında dengelenir.
                </T>
              </View>
              <View style={{ gap: 6 }}>
                <T size={12.5} weight="600" muted>
                  Gün aşırı nöbet
                </T>
                <Segmented<Settings['gunAsiriMode']>
                  value={draft.gunAsiriMode}
                  onChange={(v) => patch({ gunAsiriMode: v })}
                  options={[
                    { value: 'hard', label: 'Kesinlikle yasak (nöbet – boş – nöbet yazılmaz)' },
                    { value: 'soft', label: 'Yalnızca azalt' },
                  ]}
                />
                <T size={11.5} muted>
                  Nöbet – boş – nöbet gün aşırı nöbettir. "Kesinlikle yasak" seçiliyken bu dizilim kendiliğinden hiç
                  yazılmaz; kadro yetmezse size sorulur, onaylarsanız zorunlu olanlar yazılır, onaylamazsanız çizelge
                  oluşturulmaz. Nöbet – boş – mesai serbesttir ama tercih edilmez;
                  motor bunu olabildiğince azaltır.
                </T>
              </View>
              <View style={{ gap: 10 }}>
                <T size={12.5} weight="700" muted>
                  {tr('gapRule.title')}
                </T>
                {(() => {
                  const bounds = computeFeasibleGapBounds(app.calendar, app.activeStaff);
                  const curMode: GapRuleMode =
                    draft.gapRule?.mode ?? ((draft.maxGap ?? DEFAULT_SETTINGS.maxGap) <= 0 ? 'none' : 'max_days');
                  const curMaxDays = Math.max(
                    bounds.minDays,
                    Math.min(bounds.maxFeasibleDays, draft.gapRule?.maxDays ?? draft.maxGap ?? bounds.recommendedDays),
                  );
                  const quickPresets = [2, 3, 4, 6, 8, 10].filter((n) => n <= bounds.maxFeasibleDays);
                  const setCustomDays = (n: number) => {
                    const clamped = Math.max(bounds.minDays, Math.min(bounds.maxFeasibleDays, Math.floor(n)));
                    patch({ gapRule: { mode: 'max_days', maxDays: clamped }, maxGap: clamped });
                  };
                  return (
                    <>
                      <Segmented<GapRuleMode>
                        value={curMode}
                        onChange={(m) => {
                          if (m === 'none') {
                            patch({ gapRule: { mode: 'none' }, maxGap: 0 });
                          } else if (m === 'no_extra_gap') {
                            patch({ gapRule: { mode: 'no_extra_gap' }, maxGap: 0 });
                          } else {
                            patch({ gapRule: { mode: 'max_days', maxDays: curMaxDays }, maxGap: curMaxDays });
                          }
                        }}
                        options={[
                          { value: 'none', label: tr('gapRule.modeNone') },
                          { value: 'max_days', label: tr('gapRule.modeMaxDays') },
                          { value: 'no_extra_gap', label: tr('gapRule.modeNoExtra') },
                        ]}
                      />

                      {curMode === 'none' ? (
                        <T size={12} muted>
                          {tr('gapRule.noneHint')}
                        </T>
                      ) : null}

                      {curMode === 'max_days' ? (
                        <View style={{ gap: 10 }}>
                          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                            {quickPresets.map((n) => {
                              const active = curMaxDays === n;
                              return (
                                <Pressable
                                  key={n}
                                  onPress={() => setCustomDays(n)}
                                  style={{
                                    minWidth: 44,
                                    minHeight: 38,
                                    paddingHorizontal: 10,
                                    borderRadius: radius.sm,
                                    alignItems: 'center',
                                    justifyContent: 'center',
                                    borderWidth: 1,
                                    borderColor: active ? t.primary : t.border,
                                    backgroundColor: active ? t.primarySoft : t.surfaceAlt,
                                  }}
                                >
                                  <T size={12.5} weight="700" tabular color={active ? t.primary : t.text}>
                                    {n} {tr('payroll.daysShort')}
                                  </T>
                                </Pressable>
                              );
                            })}
                          </View>
                          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
                            <View style={{ width: 200 }}>
                              <NumField
                                label={tr('gapRule.maxDaysLabel')}
                                value={curMaxDays}
                                min={bounds.minDays}
                                max={bounds.maxFeasibleDays}
                                onValue={setCustomDays}
                              />
                            </View>
                            <Stepper
                              label={tr('gapRule.maxDaysLabel')}
                              value={curMaxDays}
                              min={bounds.minDays}
                              max={bounds.maxFeasibleDays}
                              onChange={setCustomDays}
                            />
                          </View>
                          <Toggle
                            label={tr('gapRule.softToggle')}
                            value={(draft.gapMode ?? 'hard') === 'soft'}
                            onChange={(soft) => patch({ gapMode: soft ? 'soft' : 'hard' })}
                          />
                          <T size={12} muted tabular>
                            {tr('gapRule.maxDaysHint', { max: bounds.maxFeasibleDays, rec: bounds.recommendedDays })}
                          </T>
                        </View>
                      ) : null}

                      {curMode === 'no_extra_gap' ? (
                        <Notice tone="info">
                          <T size={12.5}>{tr('gapRule.noExtraNotice')}</T>
                        </Notice>
                      ) : null}
                    </>
                  );
                })()}
              </View>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
                <T weight="600">Çözüm süresi (saniye)</T>
                <Stepper
                  label="Çözüm süresi"
                  value={Math.max(1, Math.min(30, Math.round(draft.solverTimeMs / 1000)))}
                  min={1}
                  max={30}
                  onChange={(v) => patch({ solverTimeMs: v * 1000 })}
                />
              </View>
            </>,
          )}
          <View style={{ backgroundColor: t.surfaceAlt, borderRadius: radius.md, padding: space.md, gap: 4 }}>
            <T size={12} weight="800" muted>
              ÖNCELİK SIRASI
            </T>
            {PRIORITIES.map((p, i) => (
              <T key={p} size={13}>
                {i + 1}. {p}
              </T>
            ))}
          </View>
        </Section>

        <Section title="6. Resmî tatiller">
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <IconBtn label="Önceki yıl" onPress={() => setHy((y) => y - 1)}>
              <T weight="800">−</T>
            </IconBtn>
            <T size={16} weight="800">
              {hy}
            </T>
            <IconBtn label="Sonraki yıl" onPress={() => setHy((y) => y + 1)}>
              <T weight="800">+</T>
            </IconBtn>
          </View>
          {hy !== app.year ? (
            <Notice tone="info">
              <T size={12.5}>Başka bir yılın tatillerini görmek için üstteki ay seçiciyi o yıla getirin.</T>
              <View style={{ alignSelf: 'flex-start', marginTop: 6 }}>
                <Button size="sm" variant="secondary" title={`${hy} yılına geç`} onPress={() => app.setMonth(hy, app.month)} />
              </View>
            </Notice>
          ) : (
            <View style={{ gap: 6 }}>
              {holidayList.map((h) => (
                <View
                  key={h.date + h.name}
                  style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap', paddingVertical: 4, borderBottomWidth: 1, borderBottomColor: t.border }}
                >
                  <T size={13} weight="700" style={{ minWidth: 86 }}>
                    {dmy(h.date)}
                  </T>
                  <T size={13} style={{ flex: 1, minWidth: 120 }}>
                    {h.name}
                  </T>
                  {h.half ? <Badge text="yarım gün" color={t.warning} bg={t.surfaceAlt} /> : null}
                  {h.tentative ? <Badge text="tahmini" color={t.textMuted} bg={t.surfaceAlt} /> : null}
                  {locked ? null : (
                    <IconBtn label={`${h.name} tatilini kaldır`} onPress={() => setRmTarget(h)}>
                      <Trash2 size={16} color={t.danger} />
                    </IconBtn>
                  )}
                </View>
              ))}
              {holidayList.length === 0 ? <T muted size={13}>Bu yıl için tatil bulunamadı.</T> : null}
            </View>
          )}
          <T size={12} muted>
            Dinî bayram tarihleri gelecek yıllar için tahminidir ve düzenlenebilir.
          </T>

          {locked ? null : (
            <View style={{ gap: 10, backgroundColor: t.surfaceAlt, borderRadius: radius.md, padding: space.md }}>
              <T weight="800">Tatil / özel gün ekle</T>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12 }}>
                <View style={{ flexBasis: 150, flexGrow: 1 }}>
                  <Field label="Tarih (YYYY-AA-GG)" value={hDate} onChangeText={setHDate} placeholder="2026-05-19" autoCapitalize="none" />
                </View>
                <View style={{ flexBasis: 200, flexGrow: 2 }}>
                  <Field label="Ad" value={hName} onChangeText={setHName} placeholder="Tatil adı" />
                </View>
              </View>
              <Toggle value={hHalf} onChange={setHHalf} label={hHalf ? 'YARIM GÜN: EVET' : 'YARIM GÜN: HAYIR'} />
              {hErr ? (
                <Notice tone="danger">
                  <T size={12.5}>{hErr}</T>
                </Notice>
              ) : null}
              <View style={{ alignSelf: 'flex-start' }}>
                <Button title="Tatil ekle" icon={<Plus size={16} color={t.onPrimary} />} loading={hBusy} onPress={addHoliday} />
              </View>
            </View>
          )}

          {edits.added.length > 0 || edits.removed.length > 0 ? (
            <View style={{ gap: 6 }}>
              <T weight="800">Yaptığınız düzenlemeler</T>
              {edits.added.map((h) => (
                <View key={'a' + h.date + h.name} style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                  <Badge text="eklendi" color={t.success} bg={t.surfaceAlt} />
                  <T size={13} style={{ flex: 1, minWidth: 140 }}>
                    {dmy(h.date)} — {h.name}
                    {h.half ? ' (yarım gün)' : ''}
                  </T>
                  {locked ? null : (
                    <Button
                      size="sm"
                      variant="ghost"
                      title="Geri al"
                      icon={<Undo2 size={13} color={t.text} />}
                      disabled={hBusy}
                      onPress={() => saveEdits({ ...edits, added: edits.added.filter((x) => x !== h) })}
                    />
                  )}
                </View>
              ))}
              {edits.removed.map((d) => (
                <View key={'r' + d} style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                  <Badge text="kaldırıldı" color={t.danger} bg={t.surfaceAlt} />
                  <T size={13} style={{ flex: 1, minWidth: 140 }}>
                    {dmy(d)}
                  </T>
                  {locked ? null : (
                    <Button
                      size="sm"
                      variant="ghost"
                      title="Geri al"
                      icon={<Undo2 size={13} color={t.text} />}
                      disabled={hBusy}
                      onPress={() => saveEdits({ ...edits, removed: edits.removed.filter((x) => x !== d) })}
                    />
                  )}
                </View>
              ))}
            </View>
          ) : null}
          {hErr && locked ? (
            <Notice tone="danger">
              <T size={12.5}>{hErr}</T>
            </Notice>
          ) : null}
        </Section>

        <Section title="7. Görünüm">
          <Segmented<'system' | 'light' | 'dark'>
            value={mode}
            onChange={setMode}
            options={[
              { value: 'system', label: 'Sistem' },
              { value: 'light', label: 'Açık' },
              { value: 'dark', label: 'Koyu' },
            ]}
          />
        </Section>

        <Section title="8. Veri ve güvenlik">
          <View style={{ gap: 4 }}>
            <T weight="700">{isFirebaseConfigured ? 'Firebase bağlı' : 'Yerel kayıt'}</T>
            {!isFirebaseConfigured ? (
              <T size={12.5} muted>
                Veriler yalnızca bu cihazda saklanıyor. Birden çok kullanıcı ve bulut kaydı için proje kökündeki .env.example dosyasındaki Firebase değişkenlerini .env olarak doldurup uygulamayı yeniden başlatın.
              </T>
            ) : null}
            <T size={12.5} muted>
              Kullanıcı: {app.user ? (isFirebaseConfigured ? app.user.email : 'Yerel kullanıcı') : '—'} · Rol: {app.canEdit ? 'Yönetici' : 'Yalnızca görüntüleme'}
            </T>
            <T size={12.5} muted>
              Otomatik kayıt açıktır; geçmiş aylar silinmez.
            </T>
          </View>
          {dataMsg ? (
            <Notice tone={dataMsg.tone}>
              <T size={12.5}>{dataMsg.text}</T>
            </Notice>
          ) : null}
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
            <Button title="Yedek al" variant="secondary" icon={<Download size={16} color={t.text} />} disabled={dataBusy} onPress={doBackup} />
            {locked ? null : (
              <Button title="Yedekten geri yükle" variant="secondary" icon={<Upload size={16} color={t.text} />} disabled={dataBusy} onPress={doPick} />
            )}
            {isFirebaseConfigured ? (
              <Button
                title="Çıkış yap"
                variant="ghost"
                icon={<LogOut size={16} color={t.text} />}
                onPress={async () => {
                  try {
                    await app.signOut();
                  } catch (e) {
                    setDataMsg({ tone: 'danger', text: errMsg(e) });
                  }
                }}
              />
            ) : null}
          </View>
        </Section>

        <Section title={tr('cloud.sectionTitle')}>
          <View style={{ gap: 6 }}>
            <T weight="700">{tr('cloud.offlineModeTitle')}</T>
            <T size={12.5} muted>
              {tr('cloud.offlineModeDesc')}
            </T>
            {!app.cloudConfigured ? (
              <T size={12.5} muted>
                {tr('cloud.notConfigured')}
              </T>
            ) : null}
            {app.cloudUser ? (
              <T size={12.5} muted>
                {tr('cloud.signedInAs')}: {app.cloudUser.email}
              </T>
            ) : null}
            <T size={12.5} muted>
              {tr('cloud.lastSynced')}: {app.lastSyncedAt ? new Date(app.lastSyncedAt).toLocaleString(locale) : tr('cloud.neverSynced')}
              {app.pendingSyncCount > 0 ? ` · ${tr('cloud.pendingItems')}: ${app.pendingSyncCount}` : ''}
            </T>
          </View>
          <View style={{ gap: 6 }}>
            <T size={12.5} muted>
              {tr('cloud.language')}
            </T>
            <Segmented<Locale>
              value={locale}
              onChange={setLocale}
              options={[
                { value: 'tr', label: 'TR' },
                { value: 'en', label: 'EN' },
              ]}
            />
          </View>
          <View style={{ gap: 6 }}>
            <T size={12.5} muted>
              {tr('cloud.currency')}
            </T>
            <Segmented<Currency>
              value={currency}
              onChange={setCurrency}
              options={[
                { value: 'TRY', label: 'TRY (₺)' },
                { value: 'USD', label: 'USD ($)' },
                { value: 'EUR', label: 'EUR (€)' },
              ]}
            />
          </View>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
            <Button
              title={tr('onboarding.reopen')}
              variant="secondary"
              onPress={() => app.setOnboardingOpen(true)}
            />
          </View>
          {cloudMsg ? (
            <Notice tone={cloudMsg.tone}>
              <T size={12.5}>{cloudMsg.text}</T>
            </Notice>
          ) : null}
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
            {!app.cloudUser ? (
              <Button
                title={tr('cloud.googleSignIn')}
                icon={<Cloud size={16} color={t.onPrimary} />}
                disabled={!app.cloudConfigured || cloudAuthBusy}
                loading={cloudAuthBusy}
                onPress={async () => {
                  setCloudMsg(null);
                  setCloudAuthBusy(true);
                  try {
                    await app.signInWithGoogle();
                  } catch (e) {
                    setCloudMsg({ tone: 'danger', text: `${tr('cloud.authError')}: ${errMsg(e)}` });
                  } finally {
                    setCloudAuthBusy(false);
                  }
                }}
              />
            ) : (
              <>
                <Button
                  title={app.cloudSyncing ? tr('cloud.syncing') : tr('cloud.syncNow')}
                  icon={<RefreshCw size={16} color={t.onPrimary} />}
                  disabled={app.cloudSyncing}
                  loading={app.cloudSyncing}
                  onPress={async () => {
                    setCloudMsg(null);
                    const res = await app.syncNow();
                    if (res.ok) {
                      setCloudMsg({ tone: 'success', text: tr('cloud.syncSuccess') });
                    } else if (res.reason === 'not_signed_in') {
                      setCloudMsg({ tone: 'info', text: tr('cloud.syncNotSignedIn') });
                    } else {
                      setCloudMsg({ tone: 'danger', text: `${tr('cloud.syncError')}: ${res.error ?? res.reason}` });
                    }
                  }}
                />
                <Button
                  title={tr('cloud.signOut')}
                  variant="ghost"
                  icon={<LogOut size={16} color={t.text} />}
                  onPress={async () => {
                    setCloudMsg(null);
                    try {
                      await app.signOutCloud();
                    } catch (e) {
                      setCloudMsg({ tone: 'danger', text: errMsg(e) });
                    }
                  }}
                />
              </>
            )}
          </View>
        </Section>
      </Screen>

      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: 10,
          padding: space.md,
          backgroundColor: t.surface,
          borderTopWidth: 1,
          borderTopColor: t.border,
        }}
      >
        <View style={{ flex: 1, minWidth: 150 }}>
          {err ? (
            <T size={12.5} color={t.danger}>
              {err}
            </T>
          ) : !timesOk || !unitOk ? (
            <T size={12.5} color={t.danger}>
              Geçersiz alanları düzeltin.
            </T>
          ) : dirty ? (
            <T size={12.5} color={t.warning} weight="700">
              Kaydedilmemiş değişiklikler var.
            </T>
          ) : saved ? (
            <T size={12.5} color={t.success} weight="700">
              Ayarlar kaydedildi.
            </T>
          ) : (
            <T size={12.5} muted>
              Değişiklik yok.
            </T>
          )}
        </View>
        <Button
          title="Varsayılanlara dön"
          variant="ghost"
          icon={<RotateCcw size={15} color={t.text} />}
          disabled={locked}
          onPress={() => {
            setSaved(false);
            setErr(null);
            setDraft(DEFAULT_SETTINGS);
          }}
        />
        <Button title="Kaydet" icon={<Save size={16} color={t.onPrimary} />} disabled={!canSave} loading={saving} onPress={doSave} />
      </View>

      <Sheet
        visible={!!rmTarget}
        onClose={() => setRmTarget(null)}
        title="Tatili kaldır"
        footer={
          <>
            <Button variant="ghost" title="Vazgeç" onPress={() => setRmTarget(null)} />
            <Button variant="danger" title="Evet, kaldır" loading={hBusy} onPress={confirmRemove} />
          </>
        }
      >
        <T>
          {rmTarget ? `${dmy(rmTarget.date)} — ${rmTarget.name}` : ''} listeden kaldırılacak; hedef ve ihtiyaç hesapları buna göre değişir. "Yaptığınız düzenlemeler" bölümünden geri alabilirsiniz.
        </T>
        {hErr ? (
          <Notice tone="danger">
            <T size={12.5}>{hErr}</T>
          </Notice>
        ) : null}
      </Sheet>

      <Sheet
        visible={!!pending}
        onClose={() => setPending(null)}
        title="Yedekten geri yükle"
        footer={
          <>
            <Button variant="ghost" title="Vazgeç" onPress={() => setPending(null)} />
            <Button variant="danger" title="Evet, geri yükle" loading={dataBusy} onPress={doRestore} />
          </>
        }
      >
        {pending ? (
          <>
            <Notice tone="warning" title="Mevcut veriler değiştirilecek">
              <T size={12.5}>Mevcut personel, ayarlar ve aylık çizelgeler yedekteki verilerle değiştirilir. Bu işlem geri alınamaz.</T>
            </Notice>
            <T>Yedek tarihi: {pending.exportedAt}</T>
            <T>Personel: {pending.staff.length}</T>
            <T>Aylık çizelge: {pending.monthPlans.length}</T>
          </>
        ) : null}
      </Sheet>
    </View>
  );
}
