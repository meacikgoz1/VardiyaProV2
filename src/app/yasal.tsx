/** Gizlilik ve kullanım koşulları özeti (giriş ekranının altındaki bağlantılar). */
import { useLocalSearchParams, useRouter } from 'expo-router';
import { ChevronLeft } from 'lucide-react-native';
import React, { useState } from 'react';
import { View } from 'react-native';
import { useI18n } from '../i18n';
import { EnterTransition, Header, ICON, IconButton, Muted, Screen, Segmented, T } from '../ui/kit';
import { useTheme } from '../ui/theme';

type Section = 'privacy' | 'terms';
const ITEMS: Record<Section, string[]> = {
  privacy: ['p1', 'p2', 'p3', 'p4', 'p5', 'p6'],
  terms: ['t1', 't2', 't3', 't4', 't5'],
};

export default function LegalScreen() {
  const { t: tr } = useI18n();
  const th = useTheme();
  const router = useRouter();
  const params = useLocalSearchParams<{ s?: string }>();
  const [section, setSection] = useState<Section>(params.s === 'terms' ? 'terms' : 'privacy');
  return (
    <Screen>
      <Header
        left={
          <>
            <IconButton label={tr('v3.common.back')} onPress={() => (router.canGoBack() ? router.back() : router.replace('/ayarlar'))}>
              <ChevronLeft size={24} strokeWidth={ICON} color={th.text} />
            </IconButton>
            <T size={17} weight="700">
              {tr(`v3.auth.${section}`)}
            </T>
          </>
        }
      />
      <Segmented
        options={[
          { value: 'privacy', label: tr('v3.auth.privacy') },
          { value: 'terms', label: tr('v3.auth.terms') },
        ]}
        value={section}
        onChange={setSection}
      />
      <EnterTransition key={section} from={section === 'terms' ? 'right' : 'left'}>
        <View style={{ gap: 12 }}>
          {ITEMS[section].map((k) => (
            <T key={k} size={15}>
              {tr(`v3.legal.${k}`)}
            </T>
          ))}
          <Muted>{tr('v3.legal.updated')}</Muted>
        </View>
      </EnterTransition>
    </Screen>
  );
}
