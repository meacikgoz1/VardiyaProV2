/** Ürüne özgü küçük görsel: örnek çizelge (4 kişi × 7 gün). Gerçek hücre renkleri ve harfleri. */
import React from 'react';
import { View } from 'react-native';
import type { CellType } from '../core/types';
import { useI18n } from '../i18n';
import { T } from './kit';
import { useTheme } from './theme';

// Örnek çizelge önizlemesi: 4 kişi × 7 gün (yalnızca görsel; harf ve renkler gerçek hücre tipleri)
const SAMPLE: CellType[][] = [
  ['NOBET', 'DINLENME', 'MESAI', 'MESAI', 'NOBET', 'DINLENME', 'MESAI'],
  ['MESAI', 'NOBET', 'DINLENME', 'MESAI', 'MESAI', 'NOBET', 'DINLENME'],
  ['MESAI', 'MESAI', 'NOBET', 'DINLENME', 'MESAI', 'MESAI', 'NOBET'],
  ['IZIN', 'IZIN', 'MESAI', 'NOBET', 'DINLENME', 'MESAI', 'MESAI'],
];
const SAMPLE_PEOPLE = ['AK', 'MT', 'SE', 'CY'];

export function SamplePreview() {
  const th = useTheme();
  const { t: tr } = useI18n();
  return (
    <View accessible accessibilityLabel={tr('v3.today.guideExample')} style={{ gap: 4 }}>
      {SAMPLE.map((row, r) => (
        <View key={r} style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
          <View style={{ width: 30 }}>
            <T size={11} weight="600" muted>
              {SAMPLE_PEOPLE[r]}
            </T>
          </View>
          {row.map((c, i) => (
            <View key={i} style={{ flex: 1, height: 26, borderRadius: 7, backgroundColor: th.cell[c].bg, alignItems: 'center', justifyContent: 'center' }}>
              <T size={11} weight="600" color={th.cell[c].fg}>
                {tr(`v3.letter.${c}`)}
              </T>
            </View>
          ))}
        </View>
      ))}
    </View>
  );
}

