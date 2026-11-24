import React, { useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import { Staff } from '../core/types';
import { useApp } from '../store/AppContext';
import { Badge, Button, Notice, Sheet, Stepper, T } from './kit';
import { PressScale } from './MonthSwitcher';
import { MONTHS_TR } from '../core/types';
import { radius, space, useTheme } from './theme';

type Override = { count?: number; days?: number[] };
type SetFn = (staffId: string, o: Override | null) => Promise<void>;

/** "Bu aya özel nöbet isteği": kişi için nöbet sayısı ve istenen günler. */
export function NobetRequestSheet({ staff, visible, onClose }: { staff: Staff | null; visible: boolean; onClose: () => void }) {
  const t = useTheme();
  const app = useApp();
  const locked = !app.canEdit;
  const setFn = app.setNobetOverride as SetFn | undefined;
  const saved: Override | undefined = staff ? (app.plan as { nobetOverrides?: Record<string, Override> }).nobetOverrides?.[staff.id] : undefined;

  const [count, setCount] = useState<number | null>(null);
  const [days, setDays] = useState<number[]>([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    if (visible) {
      setCount(saved?.count ?? null);
      setDays(saved?.days ?? []);
      setErr(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, staff?.id]);

  const save = async (o: Override | null) => {
    if (!staff || !setFn) return false;
    setBusy(true);
    setErr(null);
    try {
      await setFn(staff.id, o);
      return true;
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
      return false;
    } finally {
      setBusy(false);
    }
  };

  const toggleDay = (d: number) => setDays((p) => (p.includes(d) ? p.filter((x) => x !== d) : [...p, d].sort((a, b) => a - b)));

  const empty = count === null && days.length === 0;

  return (
    <Sheet
      visible={visible && !!staff}
      onClose={onClose}
      title={staff ? `Nöbet isteği — ${staff.name}` : 'Nöbet isteği'}
      footer={
        locked ? (
          <Button title="Kapat" onPress={onClose} />
        ) : (
          <>
            <Button
              variant="ghost"
              title="Temizle"
              disabled={busy || (!saved && empty)}
              onPress={async () => {
                if (await save(null)) {
                  setCount(null);
                  setDays([]);
                }
              }}
            />
            <Button
              title="Kaydet"
              loading={busy}
              onPress={async () => {
                const o: Override | null = empty ? null : { ...(count !== null ? { count } : {}), ...(days.length ? { days } : {}) };
                if (await save(o)) onClose();
              }}
            />
          </>
        )
      }
    >
      <Notice tone="info">
        <T size={12.5}>
          Yalnızca {MONTHS_TR[app.month - 1]} {app.year} için geçerlidir. Değişiklikten sonra çizelgeyi yeniden oluşturun.
        </T>
      </Notice>
      {!setFn ? (
        <Notice tone="warning">
          <T size={12.5}>Bu özellik henüz etkin değil.</T>
        </Notice>
      ) : null}
      {err ? (
        <Notice tone="danger">
          <T size={12.5}>{err}</T>
        </Notice>
      ) : null}
      {locked ? <Badge text="Yalnızca görüntüleme" color={t.textMuted} bg={t.surfaceAlt} /> : null}

      <View style={{ backgroundColor: t.surfaceAlt, borderRadius: radius.md, padding: space.md, gap: 10 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
          <View style={{ flex: 1 }}>
            <T weight="700">İstenen nöbet sayısı</T>
            <T size={12} muted>
              {count === null ? 'Belirtilmedi (otomatik)' : `${count} nöbet`}
            </T>
          </View>
          {locked ? null : (
            <Stepper label="Nöbet sayısı" value={count ?? 0} min={0} max={31} onChange={(v) => setCount(v)} />
          )}
        </View>
        {count !== null && !locked ? (
          <View style={{ alignSelf: 'flex-start' }}>
            <Button size="sm" variant="ghost" title="Sayıyı kaldır" onPress={() => setCount(null)} />
          </View>
        ) : null}
      </View>

      <T weight="800">İstenen günler</T>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
        {app.calendar.days.map((di) => {
          const on = days.includes(di.day);
          return (
            <PressScale
              key={di.day}
              label={`${di.day}. gün`}
              disabled={locked}
              onPress={() => toggleDay(di.day)}
              innerStyle={{
                width: 40,
                height: 36,
                borderRadius: radius.sm,
                alignItems: 'center',
                justifyContent: 'center',
                backgroundColor: on ? t.primary : t.surface,
                borderWidth: 1,
                borderColor: on ? t.primary : di.kind === 'sunday' || di.kind === 'saturday' || di.kind === 'holiday' ? t.warning : t.border,
              }}
            >
              <Text style={{ color: on ? t.onPrimary : t.text, fontWeight: '700', fontSize: 13 }}>{di.day}</Text>
            </PressScale>
          );
        })}
      </View>
      <T size={12} muted>
        {days.length === 0 ? 'Gün seçilmedi.' : `Seçili: ${days.join(', ')}`}
      </T>
    </Sheet>
  );
}
