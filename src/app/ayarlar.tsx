import { useRouter } from 'expo-router';
import { ChevronLeft } from 'lucide-react-native';
import React, { useEffect, useState } from 'react';
import { useI18n, type Locale } from '../i18n';
import { useApp } from '../store/appStore';
import { Header, ICON, IconButton, Muted, Screen, SectionLabel, Segmented, T, TextField } from '../ui/kit';
import { useTheme, useThemeControl } from '../ui/theme';

export default function SettingsScreen() {
  const { t: tr, locale, setLocale } = useI18n();
  const th = useTheme();
  const router = useRouter();
  const { mode, setMode } = useThemeControl();
  const settings = useApp((s) => s.settings);
  const [unit, setUnit] = useState(settings.unitName);

  useEffect(() => setUnit(settings.unitName), [settings.unitName]);

  const saveUnit = () => {
    const v = unit.trim();
    if (v === settings.unitName) return;
    void useApp.getState().saveSettings({ ...useApp.getState().settings, unitName: v });
  };
  const back = () => (router.canGoBack() ? router.back() : router.replace('/'));

  return (
    <Screen>
      <Header
        left={
          <>
            <IconButton label={tr('v3.common.back')} onPress={back}>
              <ChevronLeft size={24} strokeWidth={ICON} color={th.text} />
            </IconButton>
            <T size={17} weight="700">
              {tr('v3.common.settings')}
            </T>
          </>
        }
      />
      <SectionLabel first>{tr('v3.settings.appearance')}</SectionLabel>
      <Segmented<'system' | 'light' | 'dark'>
        value={mode}
        onChange={setMode}
        options={[
          { value: 'system', label: tr('v3.settings.system') },
          { value: 'light', label: tr('v3.settings.light') },
          { value: 'dark', label: tr('v3.settings.dark') },
        ]}
      />
      <SectionLabel>{tr('v3.settings.language')}</SectionLabel>
      <Segmented<Locale>
        value={locale}
        onChange={setLocale}
        options={[
          { value: 'tr', label: 'Türkçe' },
          { value: 'en', label: 'English' },
        ]}
      />
      <SectionLabel>{tr('v3.settings.unit')}</SectionLabel>
      <TextField label={tr('v3.settings.unitLabel')} placeholder={tr('v3.today.unitFallback')} value={unit} onChangeText={setUnit} onSubmitEditing={saveUnit} />
      <UnitBlur onBlurSave={saveUnit} />
      <Muted style={{ marginTop: 8 }}>{tr('v3.settings.footer')}</Muted>
    </Screen>
  );
}

/** TextField kit'te onBlur sunmadığı için: ekrandan ayrılırken de kaydet. */
function UnitBlur({ onBlurSave }: { onBlurSave: () => void }) {
  const ref = React.useRef(onBlurSave);
  ref.current = onBlurSave;
  useEffect(() => () => ref.current(), []);
  return null;
}
