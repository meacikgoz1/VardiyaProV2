import { Building2, Check, Sparkles, User } from 'lucide-react-native';
import React, { useMemo, useState } from 'react';
import { Pressable, View } from 'react-native';
import {
  getSectorTemplate,
  SECTOR_CATEGORIES,
  SECTOR_TEMPLATES,
  type SectorCategory,
} from '../config/sectorTemplates';
import type { RoleMode } from '../db/localDb';
import { useI18n } from '../i18n';
import { useApp } from '../store/AppContext';
import { Button, Sheet, T } from './kit';
import { radius, useTheme } from './theme';

export function OnboardingSheet() {
  const app = useApp();
  if (!app.onboardingOpen) return null;
  return <OnboardingSheetInner />;
}

function OnboardingSheetInner() {
  const t = useTheme();
  const app = useApp();
  const { t: tr } = useI18n();

  const [mode, setMode] = useState<RoleMode>(app.roleMode);
  const [templateId, setTemplateId] = useState<string>(app.sectorTemplateId);
  const [sector, setSector] = useState<SectorCategory>(() => getSectorTemplate(app.sectorTemplateId).sector);
  const [saving, setSaving] = useState(false);

  const templatesInSector = useMemo(
    () => SECTOR_TEMPLATES.filter((x) => x.sector === sector),
    [sector],
  );
  const selectedTemplate = useMemo(() => getSectorTemplate(templateId), [templateId]);

  const handleSectorChange = (nextSector: SectorCategory) => {
    setSector(nextSector);
    const first = SECTOR_TEMPLATES.find((x) => x.sector === nextSector);
    if (first) setTemplateId(first.id);
  };

  const handleConfirm = async () => {
    setSaving(true);
    try {
      await app.completeOnboarding(mode, templateId);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Sheet
      visible={app.onboardingOpen}
      onClose={() => {
        if (app.onboardingDone) app.setOnboardingOpen(false);
        else void handleConfirm();
      }}
      title={tr('onboarding.title')}
      footer={
        <Button
          title={tr('onboarding.start')}
          icon={<Sparkles size={16} color={t.onPrimary} />}
          loading={saving}
          onPress={() => void handleConfirm()}
        />
      }
    >
      <T size={13} muted>
        {tr('onboarding.subtitle')}
      </T>

      {/* 1. Çalışma Modu */}
      <View style={{ gap: 8 }}>
        <T size={13} weight="800">
          {tr('onboarding.stepMode')}
        </T>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
          {(
            [
              {
                id: 'individual' as const,
                title: tr('mode.individual'),
                sub: tr('mode.individualSub'),
                Icon: User,
              },
              {
                id: 'manager' as const,
                title: tr('mode.manager'),
                sub: tr('mode.managerSub'),
                Icon: Building2,
              },
            ]
          ).map(({ id, title, sub, Icon }) => {
            const active = mode === id;
            return (
              <Pressable
                key={id}
                onPress={() => setMode(id)}
                style={{
                  flex: 1,
                  minWidth: 160,
                  padding: 12,
                  borderRadius: radius.md,
                  borderWidth: active ? 2 : 1,
                  borderColor: active ? t.primary : t.border,
                  backgroundColor: active ? t.primarySoft : t.surfaceAlt,
                  gap: 6,
                }}
              >
                <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                  <Icon size={18} color={active ? t.primary : t.textMuted} />
                  {active ? <Check size={16} color={t.primary} /> : null}
                </View>
                <T size={14} weight="800" color={active ? t.primary : t.text}>
                  {title}
                </T>
                <T size={11.5} muted>
                  {sub}
                </T>
              </Pressable>
            );
          })}
        </View>
      </View>

      {/* 2. Sektör Şablonu */}
      <View style={{ gap: 8 }}>
        <T size={13} weight="800">
          {tr('onboarding.stepSector')}
        </T>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          {SECTOR_CATEGORIES.map((cat) => {
            const active = sector === cat.id;
            return (
              <Pressable
                key={cat.id}
                onPress={() => handleSectorChange(cat.id)}
                style={{
                  paddingHorizontal: 12,
                  paddingVertical: 8,
                  borderRadius: 999,
                  borderWidth: 1,
                  borderColor: active ? t.primary : t.border,
                  backgroundColor: active ? t.primary : t.surfaceAlt,
                }}
              >
                <T size={12.5} weight="700" color={active ? t.onPrimary : t.text}>
                  {tr(cat.labelKey)}
                </T>
              </Pressable>
            );
          })}
        </View>

        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 2 }}>
          {templatesInSector.map((tpl) => {
            const active = tpl.id === templateId;
            return (
              <Pressable
                key={tpl.id}
                onPress={() => setTemplateId(tpl.id)}
                style={{
                  paddingHorizontal: 11,
                  paddingVertical: 7,
                  borderRadius: radius.sm,
                  borderWidth: 1,
                  borderColor: active ? t.primary : t.border,
                  backgroundColor: active ? t.primarySoft : t.surface,
                }}
              >
                <T size={12.5} weight={active ? '800' : '600'} color={active ? t.primary : t.text}>
                  {tr(tpl.labelKey)}
                </T>
              </Pressable>
            );
          })}
        </View>
      </View>

      {/* Varsayılan Vardiya Önizlemesi */}
      <View
        style={{
          padding: 10,
          borderRadius: radius.md,
          backgroundColor: t.surfaceAlt,
          borderWidth: 1,
          borderColor: t.border,
          gap: 8,
        }}
      >
        <T size={11.5} weight="700" muted>
          {tr('onboarding.defaultsPreview')}
        </T>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
          {selectedTemplate.shifts.map((s) => (
            <View
              key={s.type}
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: 6,
                paddingHorizontal: 9,
                paddingVertical: 5,
                borderRadius: 999,
                backgroundColor: s.color,
              }}
            >
              <T size={11.5} weight="800" color={s.textColor}>
                {tr(s.shortLabelKey)}
              </T>
              {s.hours > 0 ? (
                <T size={11} weight="700" color={s.textColor}>
                  {s.hours}
                  {tr('shift.hoursShort')}
                </T>
              ) : null}
            </View>
          ))}
        </View>
      </View>

      <T size={11.5} muted>
        {tr('mode.switchHint')}
      </T>
    </Sheet>
  );
}
