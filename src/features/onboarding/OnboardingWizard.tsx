import { ArrowLeft, ArrowRight, Building2, Check, Clock, Layers, Plus, Repeat, Trash2, User } from 'lucide-react-native';
import React, { useMemo, useState } from 'react';
import { Pressable, View } from 'react-native';
import type { RoleMode, ShiftType } from '../../db/localDb';
import { useI18n } from '../../i18n';
import { useApp } from '../../store/AppContext';
import {
  COLOR_TOKEN_MAP,
  computeDurationHours,
  SHIFT_SYSTEM_PRESETS,
  type ShiftColorToken,
  type ShiftDefinition,
  type WorkProfile,
  type WorkStyle,
} from '../../types/shiftConfig';
import { Button, Field, Hairline, Sheet, T, Toggle } from '../../ui/kit';
import { radius, useTheme } from '../../ui/theme';

const COLOR_KEYS: ShiftColorToken[] = ['amber', 'indigo', 'blue', 'crimson', 'sage', 'violet'];

type StarterCycleId = 'none' | '24_72' | '12_36' | '3_shift';

const STARTER_CYCLES: { id: StarterCycleId; labelKey: string; pattern: (ShiftType | null)[] | null }[] = [
  { id: 'none', labelKey: 'wizard.cycleNone', pattern: null },
  { id: '24_72', labelKey: 'wizard.cycle24_72', pattern: ['24h', null, null, null] },
  { id: '12_36', labelKey: 'wizard.cycle12_36', pattern: ['day', 'night', null, null] },
  { id: '3_shift', labelKey: 'wizard.cycle3Shift', pattern: ['day', 'day', 'evening', 'evening', 'night', 'night', null, null] },
];

export function OnboardingWizard() {
  const app = useApp();
  if (!app.onboardingOpen) return null;
  return <OnboardingWizardInner />;
}

function OnboardingWizardInner() {
  const t = useTheme();
  const app = useApp();
  const { t: tr } = useI18n();

  const [step, setStep] = useState<1 | 2 | 3 | 4>(1);
  const [roleMode, setRoleMode] = useState<RoleMode>(app.workProfile.roleMode);
  const [workStyle, setWorkStyle] = useState<WorkStyle>(app.workProfile.workStyle);
  const [presetId, setPresetId] = useState<string>(app.workProfile.presetId);
  const [shifts, setShifts] = useState<ShiftDefinition[]>(() => [...app.workProfile.shiftDefinitions]);
  const [starterCycle, setStarterCycle] = useState<StarterCycleId>('none');
  const [saving, setSaving] = useState(false);

  // Özel vardiya ekleme formu
  const [addingCustom, setAddingCustom] = useState(false);
  const [cName, setCName] = useState('');
  const [cCode, setCCode] = useState('');
  const [cStart, setCStart] = useState('12:00');
  const [cEnd, setCEnd] = useState('20:00');
  const [cRest, setCRest] = useState(false);
  const [cColor, setCColor] = useState<ShiftColorToken>('indigo');

  const needsStep3 = workStyle === 'rotating_shifts' || workStyle === 'hybrid';
  const totalSteps = needsStep3 ? 4 : 3;
  const displayStep = !needsStep3 && step === 4 ? 3 : step;

  const visiblePresets = useMemo(
    () => SHIFT_SYSTEM_PRESETS.filter((p) => p.workStyles.includes(workStyle)),
    [workStyle],
  );

  const selectWorkStyle = (ws: WorkStyle) => {
    setWorkStyle(ws);
    const matching = SHIFT_SYSTEM_PRESETS.find((p) => p.workStyles.includes(ws)) ?? SHIFT_SYSTEM_PRESETS[0];
    setPresetId(matching.id);
    setShifts([...matching.shifts]);
  };

  const selectPreset = (id: string) => {
    const found = SHIFT_SYSTEM_PRESETS.find((p) => p.id === id);
    if (!found) return;
    setPresetId(found.id);
    setShifts([...found.shifts]);
  };

  const addCustomShift = () => {
    const name = cName.trim();
    if (!name) return;
    const code = (cCode.trim() || name.slice(0, 3)).toUpperCase().slice(0, 4);
    const durationHours = computeDurationHours(cStart, cEnd);
    const startH = Number(cStart.split(':')[0] ?? 8);
    const nextShift: ShiftDefinition = {
      id: `custom_${Date.now().toString(36)}`,
      code,
      name,
      category: 'custom',
      startTime: cStart.trim() || '08:00',
      endTime: cEnd.trim() || '16:00',
      durationHours,
      requiresNextDayRest: cRest,
      colorToken: cColor,
      isNightShift: startH >= 19 || startH < 6 || durationHours >= 16,
    };
    setShifts((prev) => [...prev, nextShift]);
    setCName('');
    setCCode('');
    setAddingCustom(false);
  };

  const finishWizard = async (skip = false) => {
    setSaving(true);
    try {
      const finalProfile: WorkProfile = skip
        ? app.workProfile
        : {
            roleMode,
            workStyle,
            presetId,
            shiftDefinitions: shifts.length > 0 ? shifts : app.workProfile.shiftDefinitions,
            updatedAt: new Date().toISOString(),
          };
      const cycleDef = skip ? null : STARTER_CYCLES.find((c) => c.id === starterCycle)?.pattern ?? null;
      await app.saveWorkProfile(finalProfile, cycleDef);
    } finally {
      setSaving(false);
    }
  };

  const goNext = () => {
    if (step === 1) setStep(2);
    else if (step === 2) setStep(needsStep3 ? 3 : 4);
    else if (step === 3) setStep(4);
  };

  const goBack = () => {
    if (step === 2) setStep(1);
    else if (step === 3) setStep(2);
    else if (step === 4) setStep(needsStep3 ? 3 : 2);
  };

  const footer = (
    <>
      {step > 1 ? (
        <Button
          title={tr('wizard.back')}
          variant="ghost"
          icon={<ArrowLeft size={15} strokeWidth={1.5} color={t.text} />}
          onPress={goBack}
        />
      ) : (
        <Button title={tr('wizard.skip')} variant="ghost" onPress={() => void finishWizard(true)} />
      )}
      {step < 4 ? (
        <Button
          title={tr('wizard.next')}
          icon={<ArrowRight size={15} strokeWidth={1.5} color={t.onPrimary} />}
          onPress={goNext}
        />
      ) : (
        <Button
          title={tr('wizard.finish')}
          icon={<Check size={15} strokeWidth={1.5} color={t.onPrimary} />}
          loading={saving}
          onPress={() => void finishWizard(false)}
        />
      )}
    </>
  );

  return (
    <Sheet
      visible={app.onboardingOpen}
      onClose={() => void finishWizard(true)}
      title={tr('wizard.stepCount', { current: displayStep, total: totalSteps })}
      footer={footer}
    >
      {/* Üst İlerleme Çubuğu + Tek Tıkla Atla */}
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
        <View style={{ flex: 1, flexDirection: 'row', gap: 6 }}>
          {Array.from({ length: totalSteps }).map((_, i) => (
            <View
              key={i}
              style={{
                flex: 1,
                height: 4,
                borderRadius: 99,
                backgroundColor: i < displayStep ? t.primary : t.surfaceAlt,
              }}
            />
          ))}
        </View>
        {step > 1 ? (
          <Pressable onPress={() => void finishWizard(true)} style={{ paddingVertical: 4, paddingHorizontal: 6 }}>
            <T size={12} weight="600" muted>
              {tr('wizard.skip')}
            </T>
          </Pressable>
        ) : null}
      </View>

      {/* ADIM 1 — Kullanım Amacı */}
      {step === 1 ? (
        <View style={{ gap: 12 }}>
          <View style={{ gap: 4 }}>
            <T size={18} weight="800">
              {tr('wizard.step1Title')}
            </T>
            <T size={13} muted>
              {tr('wizard.step1Sub')}
            </T>
          </View>
          {(
            [
              {
                id: 'individual' as const,
                title: tr('wizard.roleIndividualTitle'),
                sub: tr('wizard.roleIndividualSub'),
                Icon: User,
              },
              {
                id: 'manager' as const,
                title: tr('wizard.roleManagerTitle'),
                sub: tr('wizard.roleManagerSub'),
                Icon: Building2,
              },
            ]
          ).map(({ id, title, sub, Icon }) => {
            const active = roleMode === id;
            return (
              <Pressable
                key={id}
                onPress={() => setRoleMode(id)}
                style={{
                  minHeight: 68,
                  padding: 14,
                  borderRadius: radius.md,
                  borderWidth: 1,
                  borderColor: active ? t.primary : t.border,
                  backgroundColor: active ? t.primarySoft : t.surfaceAlt,
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 12,
                }}
              >
                <Icon size={20} strokeWidth={1.5} color={active ? t.primary : t.textMuted} />
                <View style={{ flex: 1, gap: 2 }}>
                  <T size={14.5} weight="700" color={active ? t.primary : t.text}>
                    {title}
                  </T>
                  <T size={12} muted>
                    {sub}
                  </T>
                </View>
                {active ? <Check size={17} strokeWidth={1.5} color={t.primary} /> : null}
              </Pressable>
            );
          })}
        </View>
      ) : null}

      {/* ADIM 2 — Çalışma Düzeni */}
      {step === 2 ? (
        <View style={{ gap: 12 }}>
          <View style={{ gap: 4 }}>
            <T size={18} weight="800">
              {tr('wizard.step2Title')}
            </T>
            <T size={13} muted>
              {tr('wizard.step2Sub')}
            </T>
          </View>
          {(
            [
              {
                id: 'on_call_24h' as const,
                title: tr('wizard.style24Title'),
                sub: tr('wizard.style24Sub'),
                Icon: Clock,
              },
              {
                id: 'rotating_shifts' as const,
                title: tr('wizard.styleRotatingTitle'),
                sub: tr('wizard.styleRotatingSub'),
                Icon: Repeat,
              },
              {
                id: 'hybrid' as const,
                title: tr('wizard.styleHybridTitle'),
                sub: tr('wizard.styleHybridSub'),
                Icon: Layers,
              },
            ]
          ).map(({ id, title, sub, Icon }) => {
            const active = workStyle === id;
            return (
              <Pressable
                key={id}
                onPress={() => selectWorkStyle(id)}
                style={{
                  minHeight: 64,
                  padding: 14,
                  borderRadius: radius.md,
                  borderWidth: 1,
                  borderColor: active ? t.primary : t.border,
                  backgroundColor: active ? t.primarySoft : t.surfaceAlt,
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 12,
                }}
              >
                <Icon size={19} strokeWidth={1.5} color={active ? t.primary : t.textMuted} />
                <View style={{ flex: 1, gap: 2 }}>
                  <T size={14} weight="700" color={active ? t.primary : t.text}>
                    {title}
                  </T>
                  <T size={12} muted>
                    {sub}
                  </T>
                </View>
                {active ? <Check size={17} strokeWidth={1.5} color={t.primary} /> : null}
              </Pressable>
            );
          })}
        </View>
      ) : null}

      {/* ADIM 3 — Vardiya Şekli ve Saatleri */}
      {step === 3 ? (
        <View style={{ gap: 12 }}>
          <View style={{ gap: 4 }}>
            <T size={18} weight="800">
              {tr('wizard.step3Title')}
            </T>
            <T size={13} muted>
              {tr('wizard.step3Sub')}
            </T>
          </View>

          <View style={{ gap: 8 }}>
            {visiblePresets.map((p) => {
              const active = presetId === p.id;
              return (
                <Pressable
                  key={p.id}
                  onPress={() => selectPreset(p.id)}
                  style={{
                    minHeight: 54,
                    padding: 12,
                    borderRadius: radius.md,
                    borderWidth: 1,
                    borderColor: active ? t.primary : t.border,
                    backgroundColor: active ? t.primarySoft : t.surfaceAlt,
                    flexDirection: 'row',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 10,
                  }}
                >
                  <View style={{ flex: 1, gap: 2 }}>
                    <T size={13.5} weight="700" color={active ? t.primary : t.text}>
                      {tr(p.labelKey)}
                    </T>
                    <T size={11.5} muted tabular>
                      {tr(p.descKey)}
                    </T>
                  </View>
                  {active ? <Check size={16} strokeWidth={1.5} color={t.primary} /> : null}
                </Pressable>
              );
            })}
          </View>

          <Hairline />

          {/* Aktif Vardiya Listesi */}
          <View style={{ gap: 8 }}>
            <T size={12.5} weight="700" muted>
              {tr('wizard.activeShiftsTitle')}
            </T>
            {shifts.map((s) => {
              const tok = COLOR_TOKEN_MAP[s.colorToken] ?? COLOR_TOKEN_MAP.amber;
              const fg = t.dark ? tok.fgDark : tok.fgLight;
              const bg = t.dark ? tok.bgDark : tok.bgLight;
              return (
                <View
                  key={s.id}
                  style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    paddingVertical: 8,
                    paddingHorizontal: 10,
                    borderRadius: radius.sm,
                    backgroundColor: t.surfaceAlt,
                    gap: 8,
                  }}
                >
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flex: 1 }}>
                    <View style={{ paddingHorizontal: 8, paddingVertical: 3, borderRadius: 6, backgroundColor: bg }}>
                      <T size={11.5} weight="700" color={fg} tabular>
                        {s.code}
                      </T>
                    </View>
                    <View style={{ flex: 1 }}>
                      <T size={13} weight="600">
                        {s.name}
                      </T>
                      <T size={11.5} muted tabular>
                        {s.startTime}–{s.endTime} · {s.durationHours}
                        {tr('shift.hoursShort')}
                      </T>
                    </View>
                  </View>
                  {shifts.length > 1 ? (
                    <Pressable
                      onPress={() => setShifts((prev) => prev.filter((x) => x.id !== s.id))}
                      style={{ width: 36, height: 36, alignItems: 'center', justifyContent: 'center' }}
                    >
                      <Trash2 size={15} strokeWidth={1.5} color={t.textMuted} />
                    </Pressable>
                  ) : null}
                </View>
              );
            })}

            {!addingCustom ? (
              <Button
                title={tr('wizard.addCustomBtn')}
                variant="secondary"
                size="sm"
                icon={<Plus size={14} strokeWidth={1.5} color={t.text} />}
                onPress={() => setAddingCustom(true)}
              />
            ) : (
              <View style={{ gap: 10, paddingTop: 6 }}>
                <View style={{ flexDirection: 'row', gap: 8 }}>
                  <View style={{ flex: 1.5 }}>
                    <Field label={tr('wizard.customName')} value={cName} onChangeText={setCName} />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Field label={tr('wizard.customCode')} value={cCode} onChangeText={setCCode} maxLength={4} />
                  </View>
                </View>
                <View style={{ flexDirection: 'row', gap: 8 }}>
                  <View style={{ flex: 1 }}>
                    <Field label={tr('wizard.customStart')} value={cStart} onChangeText={setCStart} />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Field label={tr('wizard.customEnd')} value={cEnd} onChangeText={setCEnd} />
                  </View>
                </View>
                <View style={{ gap: 6 }}>
                  <T size={12} muted>
                    {tr('wizard.customColor')}
                  </T>
                  <View style={{ flexDirection: 'row', gap: 8 }}>
                    {COLOR_KEYS.map((ck) => {
                      const tok = COLOR_TOKEN_MAP[ck];
                      const active = cColor === ck;
                      return (
                        <Pressable
                          key={ck}
                          onPress={() => setCColor(ck)}
                          style={{
                            width: 34,
                            height: 34,
                            borderRadius: 99,
                            alignItems: 'center',
                            justifyContent: 'center',
                            backgroundColor: t.dark ? tok.bgDark : tok.bgLight,
                            borderWidth: active ? 2 : 1,
                            borderColor: active ? tok.dot : t.border,
                          }}
                        >
                          <View style={{ width: 12, height: 12, borderRadius: 99, backgroundColor: tok.dot }} />
                        </Pressable>
                      );
                    })}
                  </View>
                </View>
                <Toggle label={tr('wizard.customRest')} value={cRest} onChange={setCRest} />
                <View style={{ flexDirection: 'row', gap: 8 }}>
                  <Button title={tr('wizard.customAddConfirm')} size="sm" variant="secondary" onPress={addCustomShift} />
                  <Button title={tr('individual.cancel')} size="sm" variant="ghost" onPress={() => setAddingCustom(false)} />
                </View>
              </View>
            )}
          </View>
        </View>
      ) : null}

      {/* ADIM 4 — İlk Değere Hızlı Ulaşım (Peak-End) */}
      {step === 4 ? (
        <View style={{ gap: 12 }}>
          <View style={{ gap: 4 }}>
            <T size={18} weight="800">
              {tr('wizard.step4Title')}
            </T>
            <T size={13} muted>
              {tr('wizard.step4Sub')}
            </T>
          </View>

          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            {shifts.map((s) => {
              const tok = COLOR_TOKEN_MAP[s.colorToken] ?? COLOR_TOKEN_MAP.amber;
              const fg = t.dark ? tok.fgDark : tok.fgLight;
              const bg = t.dark ? tok.bgDark : tok.bgLight;
              return (
                <View
                  key={s.id}
                  style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 6,
                    paddingHorizontal: 10,
                    paddingVertical: 6,
                    borderRadius: 8,
                    backgroundColor: bg,
                  }}
                >
                  <View style={{ width: 6, height: 6, borderRadius: 99, backgroundColor: tok.dot }} />
                  <T size={12} weight="700" color={fg} tabular>
                    {s.code} · {s.durationHours}
                    {tr('shift.hoursShort')}
                  </T>
                </View>
              );
            })}
          </View>

          {roleMode === 'individual' ? (
            <>
              <Hairline />
              <View style={{ gap: 8 }}>
                <T size={12.5} weight="700" muted>
                  {tr('wizard.starterCycleTitle')}
                </T>
                {STARTER_CYCLES.map((c) => {
                  const active = starterCycle === c.id;
                  return (
                    <Pressable
                      key={c.id}
                      onPress={() => setStarterCycle(c.id)}
                      style={{
                        minHeight: 44,
                        paddingHorizontal: 12,
                        paddingVertical: 10,
                        borderRadius: radius.md,
                        borderWidth: 1,
                        borderColor: active ? t.primary : t.border,
                        backgroundColor: active ? t.primarySoft : t.surfaceAlt,
                        flexDirection: 'row',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                      }}
                    >
                      <T size={13} weight={active ? '700' : '500'} color={active ? t.primary : t.text}>
                        {tr(c.labelKey)}
                      </T>
                      {active ? <Check size={16} strokeWidth={1.5} color={t.primary} /> : null}
                    </Pressable>
                  );
                })}
              </View>
            </>
          ) : null}
        </View>
      ) : null}
    </Sheet>
  );
}
