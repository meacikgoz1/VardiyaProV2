import { CalendarOff, CalendarPlus, Flame, Pencil, Plus, Power, Search, Trash2 } from 'lucide-react-native';
import React, { useMemo, useState } from 'react';
import { TextInput, View } from 'react-native';
import { addDays, dow, inRange } from '../core/dates';
import { leaveAdjacentWeekendDates } from '../core/calendar';
import { DateRange, DOW_TR_SHORT, PersonStats, Staff } from '../core/types';
import { newStaff, useApp } from '../store/AppContext';
import { Badge, Button, Card, Empty, FadeIn, Field, Notice, Screen, Segmented, Sheet, T, Toggle } from '../ui/kit';
import { MonthSwitcher } from '../ui/MonthSwitcher';
import { formatRange, RangeCalendar } from '../ui/RangeCalendar';
import { NobetRequestSheet } from '../ui/NobetRequestSheet';
import { radius, space, useLayout, useTheme } from '../ui/theme';

type Filter = 'all' | 'active' | 'passive';

const errMsg = (e: unknown) => (e instanceof Error ? e.message : String(e));
const norm = (s: string) => s.trim().toLocaleLowerCase('tr');
const overlaps = (a: DateRange, b: DateRange) => a.start <= b.end && b.start <= a.end;
const fmtShort = (d: string) => {
  const [, m, dd] = d.split('-');
  return `${DOW_TR_SHORT[dow(d)]} ${dd}.${m}`;
};
const fmtNum = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1).replace('.', ','));

/** Aralıktaki hafta içi (Pzt–Cum) gün sayısı */
function weekdayCount(r: DateRange): number {
  let n = 0;
  let d = r.start;
  for (let i = 0; i < 800 && d <= r.end; i++) {
    const w = dow(d);
    if (w !== 0 && w !== 6) n++;
    d = addDays(d, 1);
  }
  return n;
}

function conflictMessages(s: Staff): string[] {
  const out: string[] = [];
  const reqs = s.requestsEnabled ? s.requests : [];
  s.leaves.forEach((l, i) => {
    reqs.forEach((r) => {
      if (overlaps(l, r)) out.push(`İzin (${formatRange(l)}) ile boş gün talebi (${formatRange(r)}) çakışıyor.`);
    });
    s.leaves.forEach((l2, j) => {
      if (j > i && overlaps(l, l2)) out.push(`İki izin dönemi çakışıyor: ${formatRange(l)} ve ${formatRange(l2)}.`);
    });
  });
  return out;
}

function StatRow({ label, value, tone }: { label: string; value: string; tone?: string }) {
  return (
    <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 8 }}>
      <T size={12.5} muted style={{ flex: 1 }}>
        {label}
      </T>
      <T size={12.5} weight="800" color={tone}>
        {value}
      </T>
    </View>
  );
}

function MiniStats({ p }: { p: PersonStats | undefined }) {
  const t = useTheme();
  const cell = (label: string, value: string, tone?: string) => (
    <View style={{ width: '33.33%', paddingVertical: 4 }}>
      <T size={10.5} muted numberOfLines={1}>
        {label}
      </T>
      <T size={13.5} weight="800" color={tone} numberOfLines={1}>
        {value}
      </T>
    </View>
  );
  return (
    <View style={{ borderWidth: 1, borderColor: t.border, borderRadius: radius.md, paddingHorizontal: space.md, paddingVertical: 6, minHeight: 74 }}>
      {p ? (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>
          {cell('Nöbet', String(p.nobetCount))}
          {cell('Mesai', String(p.mesaiCount))}
          {cell('Boş gün', String(p.freeDays))}
          {cell('Çalışılan', `${fmtNum(p.totalHours)} sa`)}
          {cell('Hedef', `${fmtNum(p.target)} sa`)}
          {p.overtime > 0 || p.deficit === 0
            ? cell('Fazla', `${fmtNum(p.overtime)} sa`, p.overtime > 0 ? t.warning : undefined)
            : cell('Eksik', `${fmtNum(p.deficit)} sa`, t.danger)}
        </View>
      ) : (
        <T size={12} muted style={{ paddingVertical: 8 }}>
          Çizelge oluşturulunca hesaplanır
        </T>
      )}
    </View>
  );
}

export default function PersonelScreen() {
  const t = useTheme();
  const app = useApp();
  const { width } = useLayout();
  const locked = !app.canEdit;

  const [filter, setFilter] = useState<Filter>('all');
  const [q, setQ] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const [addOpen, setAddOpen] = useState(false);
  const [newName, setNewName] = useState('');
  const [addTouched, setAddTouched] = useState(false);

  const [editId, setEditId] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const [editNote, setEditNote] = useState('');

  const [reqId, setReqId] = useState<string | null>(null);
  const [leaveId, setLeaveId] = useState<string | null>(null);
  const [delId, setDelId] = useState<string | null>(null);
  const [nobetId, setNobetId] = useState<string | null>(null);

  const byId = (id: string | null) => (id ? app.staff.find((s) => s.id === id) ?? null : null);
  const reqStaff = byId(reqId);
  const leaveStaff = byId(leaveId);
  const delStaff = byId(delId);
  const nobetStaff = byId(nobetId);

  const run = async (fn: () => Promise<void>): Promise<boolean> => {
    setErr(null);
    setBusy(true);
    try {
      await fn();
      return true;
    } catch (e) {
      setErr(errMsg(e));
      return false;
    } finally {
      setBusy(false);
    }
  };

  const list = useMemo(() => {
    const needle = norm(q);
    return app.staff
      .filter((s) => (filter === 'all' ? true : filter === 'active' ? s.active : !s.active))
      .filter((s) => !needle || norm(s.name).includes(needle))
      .slice()
      .sort((a, b) => a.name.localeCompare(b.name, 'tr'));
  }, [app.staff, filter, q]);

  const nameTrim = newName.trim();
  const dup = nameTrim.length > 0 && app.staff.some((s) => norm(s.name) === norm(nameTrim));
  const nameError = addTouched && nameTrim.length === 0 ? 'Ad Soyad boş olamaz.' : null;

  const doAdd = async () => {
    setAddTouched(true);
    if (!nameTrim) return;
    const ok = await run(() => app.saveStaff(newStaff(nameTrim)));
    if (ok) {
      setAddOpen(false);
      setNewName('');
      setAddTouched(false);
    }
  };

  const openEdit = (s: Staff) => {
    setEditId(s.id);
    setEditName(s.name);
    setEditNote(s.note ?? '');
  };
  const editing = byId(editId);
  const doEdit = async () => {
    if (!editing || !editName.trim()) return;
    const ok = await run(() => app.saveStaff({ ...editing, name: editName.trim(), note: editNote.trim() || undefined }));
    if (ok) setEditId(null);
  };

  const inner = Math.min(width, 1180) - (width >= 900 ? 64 : 28);
  const cols = inner >= 680 ? 3 : inner >= 440 ? 2 : 1;

  return (
    <>
      <Screen
        title="Personel Yönetimi"
        subtitle="Nöbet / mesai personeli, izinler ve istekler"
        right={
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <MonthSwitcher />
            {locked ? null : (
              <Button
                title="Personel Ekle"
                icon={<Plus size={16} color={t.onPrimary} />}
                onPress={() => {
                  setErr(null);
                  setAddOpen(true);
                }}
              />
            )}
          </View>
        }
      >
        {locked ? <Badge text="Yalnızca görüntüleme" color={t.textMuted} bg={t.surfaceAlt} /> : null}
        {err ? (
          <Notice tone="danger" title="İşlem başarısız">
            <T size={13}>{err}</T>
          </Notice>
        ) : null}

        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10, alignItems: 'center' }}>
          <Segmented<Filter>
            value={filter}
            onChange={setFilter}
            options={[
              { value: 'all', label: `Tümü (${app.staff.length})` },
              { value: 'active', label: `Aktif (${app.staff.filter((s) => s.active).length})` },
              { value: 'passive', label: `Pasif (${app.staff.filter((s) => !s.active).length})` },
            ]}
          />
          <View
            style={{
              flexGrow: 1,
              flexBasis: 200,
              maxWidth: 360,
              flexDirection: 'row',
              alignItems: 'center',
              gap: 8,
              backgroundColor: t.surface,
              borderWidth: 1,
              borderColor: t.border,
              borderRadius: radius.md,
              paddingHorizontal: 12,
            }}
          >
            <Search size={16} color={t.textMuted} />
            <TextInput
              value={q}
              onChangeText={setQ}
              placeholder="Personel ara…"
              placeholderTextColor={t.textMuted}
              accessibilityLabel="Personel ara"
              style={{ flex: 1, color: t.text, paddingVertical: 10, fontSize: 14 }}
            />
          </View>
        </View>

        {app.staff.length === 0 ? (
          <Empty
            title="Henüz personel yok"
            text="Çizelge oluşturmak için önce personel ekleyin."
            action={
              locked ? undefined : <Button title="Personel Ekle" icon={<Plus size={16} color={t.onPrimary} />} onPress={() => setAddOpen(true)} />
            }
          />
        ) : list.length === 0 ? (
          <Empty title="Sonuç bulunamadı" text="Filtreyi veya arama metnini değiştirin." />
        ) : (
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', marginHorizontal: -7 }}>
            {list.map((s, i) => {
              const p = app.stats?.persons.find((x) => x.staffId === s.id);
              const conflicts = conflictMessages(s);
              const ov = (app.plan as { nobetOverrides?: Record<string, { count?: number; days?: number[] }> }).nobetOverrides?.[s.id];
              const ovText = ov ? [ov.count !== undefined ? `${ov.count} nöbet` : '', ov.days?.length ? `${ov.days.length} gün` : ''].filter(Boolean).join(' · ') || 'Var' : 'Yok';
              const reqs = s.requestsEnabled ? s.requests : [];
              return (
                <FadeIn key={s.id} delay={Math.min(i, 8) * 50} style={{ width: `${100 / cols}%`, padding: 7 }}>
                  <Card style={{ flex: 1, gap: 10, minHeight: 400, opacity: s.active ? 1 : 0.8 }}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                      <View style={{ width: 42, height: 42, borderRadius: 21, backgroundColor: t.primarySoft, alignItems: 'center', justifyContent: 'center' }}>
                        <T size={17} weight="800" color={t.primary}>
                          {(s.name.trim()[0] ?? '?').toLocaleUpperCase('tr')}
                        </T>
                      </View>
                      <View style={{ flex: 1, minWidth: 0 }}>
                        <T size={16} weight="800" numberOfLines={1}>
                          {s.name}
                        </T>
                        <T size={12} muted numberOfLines={1}>
                          {s.note || 'Unvan / not yok'}
                        </T>
                      </View>
                    </View>

                    <View style={{ flexDirection: 'row', gap: 6, flexWrap: 'wrap', height: 24, overflow: 'hidden' }}>
                      {s.canNobet ? <Badge text="Nöbet tutar" /> : <Badge text="Yalnızca mesai" color={t.textMuted} bg={t.surfaceAlt} />}
                      {!s.active ? <Badge text="Pasif" color={t.textMuted} bg={t.surfaceAlt} /> : null}
                      {conflicts.length > 0 ? <Badge text="Çakışma" color={t.warning} bg={t.surfaceAlt} /> : null}
                    </View>

                    <View style={{ gap: 4 }}>
                      <Toggle
                        value={s.canNobet}
                        disabled={locked || busy}
                        label={s.canNobet ? 'Nöbet tutabilir' : 'Nöbet tutamaz'}
                        onChange={(v) => run(() => app.saveStaff({ ...s, canNobet: v }))}
                      />
                      <Toggle
                        value={s.requestsEnabled}
                        disabled={locked || busy}
                        label={s.requestsEnabled ? 'İstek var' : 'İstek yok'}
                        onChange={(v) => run(() => app.saveStaff({ ...s, requestsEnabled: v }))}
                      />
                    </View>

                    <View style={{ backgroundColor: t.surfaceAlt, borderRadius: radius.md, padding: space.md, gap: 4 }}>
                      <StatRow label="İzin" value={s.leaves.length === 0 ? 'Yok' : `${s.leaves.length} dönem`} />
                      <T size={11.5} muted numberOfLines={1}>
                        {s.leaves.length === 0 ? '—' : formatRange(s.leaves[0]) + (s.leaves.length > 1 ? ` +${s.leaves.length - 1}` : '')}
                      </T>
                      <StatRow label="Boş gün isteği" value={!s.requestsEnabled ? 'Kapalı' : reqs.length === 0 ? 'Yok' : `${reqs.length} dönem`} />
                      <T size={11.5} muted numberOfLines={1}>
                        {reqs.length === 0 ? '—' : formatRange(reqs[0]) + (reqs.length > 1 ? ` +${reqs.length - 1}` : '')}
                      </T>
                      <StatRow label="Nöbet isteği (bu ay)" value={ovText} />
                    </View>

                    <MiniStats p={p} />

                    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 'auto' }}>
                      <Button size="sm" variant="secondary" title="İzin" icon={<CalendarPlus size={14} color={t.text} />} onPress={() => setLeaveId(s.id)} />
                      <Button size="sm" variant="secondary" title="İstek" icon={<CalendarOff size={14} color={t.text} />} onPress={() => setReqId(s.id)} />
                      <Button size="sm" variant="secondary" title="Nöbet isteği" icon={<Flame size={14} color={t.text} />} onPress={() => setNobetId(s.id)} />
                      {locked ? null : (
                        <>
                          <Button size="sm" variant="secondary" title="Düzenle" icon={<Pencil size={14} color={t.text} />} onPress={() => openEdit(s)} />
                          <Button
                            size="sm"
                            variant="secondary"
                            disabled={busy}
                            title={s.active ? 'Pasifleştir' : 'Aktifleştir'}
                            icon={<Power size={14} color={t.text} />}
                            onPress={() => run(() => app.saveStaff({ ...s, active: !s.active }))}
                          />
                          <Button size="sm" variant="ghost" title="Sil" icon={<Trash2 size={14} color={t.danger} />} onPress={() => setDelId(s.id)} />
                        </>
                      )}
                    </View>
                  </Card>
                </FadeIn>
              );
            })}
          </View>
        )}
      </Screen>

      <Sheet
        visible={addOpen}
        onClose={() => setAddOpen(false)}
        title="Personel Ekle"
        footer={
          <>
            <Button variant="ghost" title="Vazgeç" onPress={() => setAddOpen(false)} />
            <Button title="Ekle" loading={busy} onPress={doAdd} />
          </>
        }
      >
        <Field label="Ad Soyad" value={newName} onChangeText={setNewName} autoFocus placeholder="Örn. Ayşe Yılmaz" onSubmitEditing={doAdd} />
        {nameError ? <T size={12} color={t.danger}>{nameError}</T> : null}
        {dup ? (
          <Notice tone="warning">
            <T size={12.5}>Bu isimde bir personel zaten var. Yine de ekleyebilirsiniz.</T>
          </Notice>
        ) : null}
        {err ? (
          <Notice tone="danger">
            <T size={12.5}>{err}</T>
          </Notice>
        ) : null}
      </Sheet>

      <Sheet
        visible={!!editing}
        onClose={() => setEditId(null)}
        title="Personeli Düzenle"
        footer={
          <>
            <Button variant="ghost" title="Vazgeç" onPress={() => setEditId(null)} />
            <Button title="Kaydet" loading={busy} disabled={!editName.trim()} onPress={doEdit} />
          </>
        }
      >
        <Field label="Ad Soyad" value={editName} onChangeText={setEditName} />
        <Field label="Unvan / not" value={editNote} onChangeText={setEditNote} placeholder="Örn. BİRİM SORUMLUSU" hint="Excel listesinde adın altında parantez içinde görünür." />
        {!editName.trim() ? <T size={12} color={t.danger}>Ad Soyad boş olamaz.</T> : null}
        {err ? (
          <Notice tone="danger">
            <T size={12.5}>{err}</T>
          </Notice>
        ) : null}
      </Sheet>

      <Sheet
        visible={!!reqStaff}
        onClose={() => setReqId(null)}
        title={reqStaff ? `Boş gün talepleri — ${reqStaff.name}` : 'Boş gün talepleri'}
        footer={<Button title="Tamam" onPress={() => setReqId(null)} />}
      >
        {reqStaff ? (
          <>
            <Notice tone="info">
              <T size={12.5}>Seçilen günlere görev yazılamaz (kesin kısıt). Değişiklikler otomatik kaydedilir.</T>
            </Notice>
            {locked ? <Badge text="Yalnızca görüntüleme" color={t.textMuted} bg={t.surfaceAlt} /> : null}
            <RangeCalendar
              ranges={reqStaff.requests}
              disabled={locked}
              color={t.cell.ISTEK.fg}
              initialYear={app.year}
              initialMonth={app.month}
              onChange={(r) => run(() => app.saveStaff({ ...reqStaff, requests: r }))}
            />
            {err ? (
              <Notice tone="danger">
                <T size={12.5}>{err}</T>
              </Notice>
            ) : null}
            {conflictMessages(reqStaff).map((m) => (
              <Notice key={m} tone="warning" title="Çakışma uyarısı">
                <T size={12}>{m}</T>
              </Notice>
            ))}
          </>
        ) : null}
      </Sheet>

      <Sheet
        visible={!!leaveStaff}
        onClose={() => setLeaveId(null)}
        title={leaveStaff ? `Yıllık izin — ${leaveStaff.name}` : 'Yıllık izin'}
        footer={<Button title="Tamam" onPress={() => setLeaveId(null)} />}
      >
        {leaveStaff ? (
          <>
            <Notice tone="info" title="İzin kuralları">
              <T size={12.5}>• Hafta içi günler izin süresine sayılır, hafta sonları sayılmaz.</T>
              <T size={12.5}>• İzin öncesi ve sonrası hafta sonu boş bırakılır.</T>
              <T size={12.5}>• İzinli günlere görev yazılamaz.</T>
              <T size={12.5}>• İzin günleri aylık hedeften düşülür.</T>
            </Notice>
            {locked ? <Badge text="Yalnızca görüntüleme" color={t.textMuted} bg={t.surfaceAlt} /> : null}
            <RangeCalendar
              ranges={leaveStaff.leaves}
              disabled={locked}
              color={t.success}
              initialYear={app.year}
              initialMonth={app.month}
              onChange={(r) => run(() => app.saveStaff({ ...leaveStaff, leaves: r }))}
            />
            {err ? (
              <Notice tone="danger">
                <T size={12.5}>{err}</T>
              </Notice>
            ) : null}
            {leaveStaff.leaves.map((l, i) => (
              <View key={l.start + l.end + i} style={{ backgroundColor: t.surfaceAlt, borderRadius: radius.md, padding: space.md, gap: 3 }}>
                <T size={12.5} weight="800">
                  {formatRange(l)}
                </T>
                <T size={12} muted>
                  Hafta içi gün sayısı: {weekdayCount(l)}
                </T>
                <T size={12} muted>
                  Boş bırakılan hafta sonları: {leaveAdjacentWeekendDates(l).map(fmtShort).join(', ')}
                </T>
              </View>
            ))}
            {conflictMessages(leaveStaff).map((m) => (
              <Notice key={m} tone="warning" title="Çakışma uyarısı">
                <T size={12}>{m}</T>
              </Notice>
            ))}
          </>
        ) : null}
      </Sheet>

      <NobetRequestSheet staff={nobetStaff} visible={!!nobetStaff} onClose={() => setNobetId(null)} />

      <Sheet
        visible={!!delStaff}
        onClose={() => setDelId(null)}
        title="Personeli sil"
        footer={
          <>
            <Button variant="ghost" title="Vazgeç" onPress={() => setDelId(null)} />
            <Button
              variant="danger"
              title="Evet, sil"
              loading={busy}
              onPress={async () => {
                if (!delStaff) return;
                const ok = await run(() => app.deleteStaff(delStaff.id));
                if (ok) setDelId(null);
              }}
            />
          </>
        }
      >
        <T>
          {delStaff ? `${delStaff.name} kalıcı olarak silinecek.` : ''} Bu işlem geri alınamaz. Geçmiş çizelgelerdeki kayıtlar korunur; silmek yerine personeli pasifleştirmeyi de düşünebilirsiniz.
        </T>
        {err ? (
          <Notice tone="danger">
            <T size={12.5}>{err}</T>
          </Notice>
        ) : null}
      </Sheet>
    </>
  );
}
