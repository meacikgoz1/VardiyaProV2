/**
 * "Güne göre" ihtiyaç: Her Pazartesi … Her Pazar için nöbet/mesai sayısı.
 * Birim ayarı `settings.dowDemand` (0 = Pazar … 6 = Cumartesi) — her ay geçerlidir.
 * Çekirdek (calendar.ts) bunu hafta içi / Cumartesi / Pazar günlerine uygular; resmî tatil ve
 * tarihe göre girilen sayı önceliklidir.
 */
import React, { useState } from 'react';
import { View } from 'react-native';
import type { DayDemand, DayKind, Settings } from '../../core/types';
import { useI18n } from '../../i18n';
import { useApp } from '../../store/appStore';
import { Button, Gap, List, Muted, Pill, Row, RowText, Sheet, Stepper, T } from '../../ui/kit';

/** Pazartesiden başlayan sıra (0 = Pazar) */
export const DOW_ORDER = [1, 2, 3, 4, 5, 6, 0] as const;

function defaultFor(settings: Settings, dow: number): DayDemand {
  const kind: DayKind = dow === 0 ? 'sunday' : dow === 6 ? 'saturday' : 'weekday';
  return settings.demandDefaults[kind];
}

/** Ayarlı gün sayısı (özet satırı için) */
export function dowCount(settings: Settings): number {
  return Object.values(settings.dowDemand ?? {}).filter(Boolean).length;
}

export function DowDemandList() {
  const { t: tr } = useI18n();
  const settings = useApp((s) => s.settings);
  const [edit, setEdit] = useState<{ dow: number; nobet: number; mesai: number } | null>(null);
  const dd = settings.dowDemand ?? {};

  const save = (dow: number, v: DayDemand | null) => {
    const next = { ...(useApp.getState().settings.dowDemand ?? {}) };
    if (v) next[dow] = v;
    else delete next[dow];
    const cur = useApp.getState().settings;
    void useApp.getState().saveSettings({ ...cur, dowDemand: next });
  };

  const num = (label: string, node: React.ReactNode) => (
    <Row>
      <View style={{ flex: 1 }}>
        <T size={16} weight="500">
          {label}
        </T>
      </View>
      {node}
    </Row>
  );

  return (
    <>
      <Muted style={{ marginBottom: 10 }}>{tr('v3.build.dowHint')}</Muted>
      <List>
        {DOW_ORDER.map((dow) => {
          const v = dd[dow];
          const title = tr(`v3.build.every.${dow}`);
          return (
            <Row
              key={dow}
              label={title}
              onPress={() => {
                const base = v ?? defaultFor(settings, dow);
                setEdit({ dow, nobet: base.nobet, mesai: base.mesai });
              }}
            >
              <RowText title={title} titleSize={15} />
              {v ? (
                <>
                  <Pill tone="nobet">{tr('v3.build.nobetN', { count: v.nobet })}</Pill>
                  <Pill tone="mesai">{tr('v3.build.mesaiN', { count: v.mesai })}</Pill>
                </>
              ) : (
                <T size={13} muted>
                  {tr('v3.build.dowDefault')}
                </T>
              )}
            </Row>
          );
        })}
      </List>

      <Sheet visible={!!edit} onClose={() => setEdit(null)} closeLabel={tr('v3.common.close')}>
        {edit ? (
          <View>
            <T size={20} weight="700" style={{ marginBottom: 4 }}>
              {tr(`v3.build.every.${edit.dow}`)}
            </T>
            <T size={15} muted style={{ marginBottom: 12 }}>
              {tr('v3.build.dowSheetSub')}
            </T>
            <List>
              {num(tr('v3.build.nobet'), <Stepper label={tr('v3.build.nobet')} value={edit.nobet} onChange={(v) => setEdit({ ...edit, nobet: v })} />)}
              {num(tr('v3.build.mesai'), <Stepper label={tr('v3.build.mesai')} value={edit.mesai} onChange={(v) => setEdit({ ...edit, mesai: v })} />)}
            </List>
            <Gap h={16} />
            <Button
              title={tr('v3.common.save')}
              onPress={() => {
                save(edit.dow, { nobet: edit.nobet, mesai: edit.mesai });
                setEdit(null);
              }}
            />
            {dd[edit.dow] ? (
              <View style={{ marginTop: 4 }}>
                <Button
                  title={tr('v3.build.dowReset')}
                  variant="dangerGhost"
                  onPress={() => {
                    save(edit.dow, null);
                    setEdit(null);
                  }}
                />
              </View>
            ) : null}
          </View>
        ) : null}
      </Sheet>
    </>
  );
}
