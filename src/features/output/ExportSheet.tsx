/**
 * Resmî çıktı: imza bloklu A4 PDF ve Excel (src/export). Ödeme anıdır: ücretsiz ay dışında abonelik ister.
 */
import { useRouter } from 'expo-router';
import { FileSpreadsheet, FileText } from 'lucide-react-native';
import React, { useState } from 'react';
import { View } from 'react-native';
import { exportExcel, exportPdf } from '../../export/actions';
import { useI18n } from '../../i18n';
import { useApp } from '../../store/appStore';
import { usePlanContext, useStats } from '../../store/hooks';
import { Alert, DUR_CLOSE, ICON, IconTile, LinkButton, List, Muted, Row, RowText, Sheet, T } from '../../ui/kit';
import { useTheme } from '../../ui/theme';
import { useBilling } from '../billing/billingStore';

export function ExportSheet({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const { t: tr } = useI18n();
  const th = useTheme();
  const router = useRouter();
  const plan = useApp((s) => s.plan);
  const settings = useApp((s) => s.settings);
  const ctx = usePlanContext();
  const stats = useStats(ctx);
  const [busy, setBusy] = useState<'pdf' | 'xlsx' | null>(null);
  const signs = (settings.signatures ?? []).filter((x) => x && (x.title || x.name));

  const run = async (kind: 'pdf' | 'xlsx') => {
    if (!plan.cells || !stats || busy) return;
    const args = { cal: ctx.calendar, staff: ctx.staff, cells: plan.cells, stats, settings: ctx.settings };
    const monthId = plan.id;
    setBusy(kind);
    onClose();
    // Kapanış animasyonu bitmeden ikinci bir Modal (paywall) açılmaz
    await new Promise((r) => setTimeout(r, DUR_CLOSE + 60));
    if (!(await useBilling.getState().requestAccess('export', monthId))) {
      setBusy(null);
      return;
    }
    try {
      if (kind === 'pdf') await exportPdf(args);
      else await exportExcel(args);
      useApp.getState().showToast(tr('v3.export.done'));
    } catch (e) {
      useApp.getState().showToast(tr('v3.export.failed', { message: (e as Error).message }));
    } finally {
      setBusy(null);
    }
  };

  return (
    <Sheet visible={visible} onClose={onClose} closeLabel={tr('v3.common.close')}>
      <T size={20} weight="700" style={{ marginBottom: 4 }}>
        {tr('v3.export.title')}
      </T>
      <Muted style={{ marginBottom: 12 }}>{tr('v3.export.lead')}</Muted>
      <List>
        <Row onPress={() => void run('pdf')} label={tr('v3.export.pdf')}>
          <IconTile tone="danger">
            <FileText size={16} strokeWidth={ICON} color={th.danger} />
          </IconTile>
          <RowText title={tr('v3.export.pdf')} sub={tr('v3.export.pdfSub')} titleSize={15} />
        </Row>
        <Row onPress={() => void run('xlsx')} label={tr('v3.export.xlsx')}>
          <IconTile tone="rest">
            <FileSpreadsheet size={16} strokeWidth={ICON} color={th.cell.DINLENME.fg} />
          </IconTile>
          <RowText title={tr('v3.export.xlsx')} sub={tr('v3.export.xlsxSub')} titleSize={15} />
        </Row>
      </List>
      <View style={{ marginTop: 10 }}>
        {signs.length ? (
          <Muted>{tr('v3.export.signsN', { count: signs.length })}</Muted>
        ) : (
          <Alert tone="info">{tr('v3.export.noSigns')}</Alert>
        )}
        <LinkButton
          title={tr('v3.export.editSigns')}
          onPress={() => {
            onClose();
            router.push('/ayarlar');
          }}
        />
      </View>
    </Sheet>
  );
}
