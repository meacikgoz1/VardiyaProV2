import { Camera, Check, FileSpreadsheet, Sparkles, User, X } from 'lucide-react-native';
import React, { useMemo, useState } from 'react';
import { ActivityIndicator, Pressable, View } from 'react-native';
import { findShiftPreset } from '../../config/sectorTemplates';
import type { ShiftType } from '../../db/localDb';
import { useI18n } from '../../i18n';
import { useApp } from '../../store/AppContext';
import { Badge, Button, Notice, Sheet, T } from '../../ui/kit';
import { radius, useTheme } from '../../ui/theme';
import { invokeParseShiftSchedule } from './api';
import { pickAndPrepareScheduleFile } from './filePrep';
import { AiImportError, type ParsedScheduleResponse, type ParsedShiftItem } from './types';
import { openPaywallModal } from '../../hooks/useEntitlements';

const VALID_TYPES: ShiftType[] = ['24h', 'day', 'evening', 'night', 'on_call', 'leave'];

function normalizeShiftType(raw: string): ShiftType {
  const s = raw.trim().toLowerCase();
  if (s === '24h' || s === 'nobet' || s === 'nöbet') return '24h';
  if (s === 'day' || s === 'mesai' || s === 'gündüz') return 'day';
  if (s === 'evening' || s === 'akşam') return 'evening';
  if (s === 'night' || s === 'gece') return 'night';
  if (s === 'on_call' || s === 'icap') return 'on_call';
  if (s === 'leave' || s === 'izin') return 'leave';
  return '24h';
}

export function AiImportSheet({
  visible,
  onClose,
  onImported,
}: {
  visible: boolean;
  onClose: () => void;
  onImported: (count: number) => void;
}) {
  const t = useTheme();
  const app = useApp();
  const { t: tr } = useI18n();

  const [step, setStep] = useState<'pick' | 'names' | 'preview'>('pick');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [parsed, setParsed] = useState<ParsedScheduleResponse | null>(null);
  const [selectedName, setSelectedName] = useState<string | null>(null);
  const [draftItems, setDraftItems] = useState<ParsedShiftItem[]>([]);
  const [importing, setImporting] = useState(false);

  const reset = () => {
    setStep('pick');
    setBusy(false);
    setErr(null);
    setParsed(null);
    setSelectedName(null);
    setDraftItems([]);
  };

  const handleClose = () => {
    reset();
    onClose();
  };

  const handlePick = async (useCamera: boolean) => {
    setErr(null);
    setBusy(true);
    try {
      const payload = await pickAndPrepareScheduleFile({
        useCamera,
        hintMonth: app.month,
        hintYear: app.year,
      });
      if (!payload) {
        setBusy(false);
        return;
      }
      const res = await invokeParseShiftSchedule(payload);
      setParsed(res);
      setStep('names');
    } catch (e) {
      if (e instanceof AiImportError && e.code === 'AI_QUOTA_EXCEEDED') {
        openPaywallModal('ai_scan');
      }
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const handleSelectName = (name: string) => {
    setSelectedName(name);
    const items = (parsed?.schedulesByPerson[name] ?? [])
      .map((item) => ({ ...item, shiftType: normalizeShiftType(item.shiftType) }))
      .sort((a, b) => (a.date < b.date ? -1 : 1));
    setDraftItems(items);
    setStep('preview');
  };

  const cycleShiftType = (idx: number) => {
    setDraftItems((prev) =>
      prev.map((item, i) => {
        if (i !== idx) return item;
        const curType = normalizeShiftType(item.shiftType);
        const nextType = VALID_TYPES[(VALID_TYPES.indexOf(curType) + 1) % VALID_TYPES.length];
        const preset = findShiftPreset(app.sectorTemplate, nextType);
        return { ...item, shiftType: nextType, hours: preset.hours };
      }),
    );
  };

  const removeItem = (idx: number) => {
    setDraftItems((prev) => prev.filter((_, i) => i !== idx));
  };

  const handleImport = async () => {
    setImporting(true);
    try {
      const entries = draftItems.map((item) => ({
        date: item.date,
        shiftType: normalizeShiftType(item.shiftType),
        hours: item.hours,
        note: item.rawLabel ? `AI: ${item.rawLabel}` : '',
      }));
      const count = await app.importIndividualShifts(entries);
      if (parsed?.year && parsed?.month) {
        app.setMonth(parsed.year, parsed.month);
      }
      onImported(count);
      handleClose();
    } catch (e) {
      if (e instanceof AiImportError && e.code === 'AI_QUOTA_EXCEEDED') {
        openPaywallModal('ai_scan');
      }
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setImporting(false);
    }
  };

  const footer = useMemo(() => {
    if (step === 'preview') {
      return (
        <>
          <Button title={tr('aiImport.backToNames')} variant="ghost" onPress={() => setStep('names')} />
          <Button
            title={importing ? tr('aiImport.importing') : tr('aiImport.importBtn')}
            icon={<Check size={16} color={t.onPrimary} />}
            loading={importing}
            disabled={draftItems.length === 0 || importing}
            onPress={() => void handleImport()}
          />
        </>
      );
    }
    if (step === 'names') {
      return <Button title={tr('aiImport.startOver')} variant="ghost" onPress={reset} />;
    }
    return <Button title={tr('individual.cancel')} variant="ghost" onPress={handleClose} />;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step, importing, draftItems.length, t.onPrimary]);

  return (
    <Sheet visible={visible} onClose={handleClose} title={tr('aiImport.title')} footer={footer}>
      {step === 'pick' ? (
        <View style={{ gap: 12 }}>
          <T size={13} muted>
            {tr('aiImport.subtitle')}
          </T>
          {!app.cloudUser ? (
            <Notice tone="info">
              <T size={12.5}>{tr('aiImport.needSignIn')}</T>
            </Notice>
          ) : null}
          {busy ? (
            <View style={{ alignItems: 'center', paddingVertical: 22, gap: 10 }}>
              <ActivityIndicator color={t.primary} size="large" />
              <T size={13} weight="700" color={t.primary}>
                {tr('aiImport.analyzing')}
              </T>
            </View>
          ) : (
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
              <Button
                title={tr('aiImport.pickCamera')}
                icon={<Camera size={16} color={t.onPrimary} />}
                onPress={() => void handlePick(true)}
              />
              <Button
                title={tr('aiImport.pickFile')}
                variant="secondary"
                icon={<FileSpreadsheet size={16} color={t.text} />}
                onPress={() => void handlePick(false)}
              />
            </View>
          )}
          <T size={11.5} muted>
            {tr('aiImport.limitNote')}
          </T>
        </View>
      ) : null}

      {step === 'names' && parsed ? (
        <View style={{ gap: 10 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <Sparkles size={16} color={t.primary} />
            <T size={15} weight="800">
              {tr('aiImport.selectNameTitle')}
            </T>
          </View>
          <T size={12.5} muted>
            {tr('aiImport.selectNameSub', { count: parsed.detectedNames.length })}
          </T>
          {parsed.detectedNames.length === 0 ? (
            <Notice tone="warning">
              <T size={12.5}>{tr('aiImport.noNames')}</T>
            </Notice>
          ) : (
            <View style={{ gap: 8 }}>
              {parsed.detectedNames.map((name) => {
                const count = parsed.schedulesByPerson[name]?.length ?? 0;
                return (
                  <Pressable
                    key={name}
                    onPress={() => handleSelectName(name)}
                    style={({ pressed }) => ({
                      flexDirection: 'row',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      padding: 12,
                      borderRadius: radius.md,
                      borderWidth: 1,
                      borderColor: pressed ? t.primary : t.border,
                      backgroundColor: pressed ? t.primarySoft : t.surfaceAlt,
                    })}
                  >
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                      <User size={16} color={t.primary} />
                      <T size={14} weight="800">
                        {name}
                      </T>
                    </View>
                    <Badge text={`${count}`} color={t.primary} bg={t.primarySoft} />
                  </Pressable>
                );
              })}
            </View>
          )}
        </View>
      ) : null}

      {step === 'preview' ? (
        <View style={{ gap: 10 }}>
          <T size={14} weight="800">
            {tr('aiImport.previewTitle', { name: selectedName ?? '', count: draftItems.length })}
          </T>
          <T size={12} muted>
            {tr('aiImport.previewHint')}
          </T>
          <View style={{ gap: 6 }}>
            {draftItems.map((item, idx) => {
              const sType = normalizeShiftType(item.shiftType);
              const preset = findShiftPreset(app.sectorTemplate, sType);
              return (
                <View
                  key={`${item.date}-${idx}`}
                  style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 8,
                    paddingVertical: 7,
                    paddingHorizontal: 10,
                    borderRadius: radius.sm,
                    backgroundColor: t.surfaceAlt,
                    borderWidth: 1,
                    borderColor: t.border,
                  }}
                >
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, flex: 1 }}>
                    <T size={12.5} weight="800">
                      {item.date}
                    </T>
                    <Pressable onPress={() => cycleShiftType(idx)}>
                      <Badge
                        text={`${tr(preset.shortLabelKey)} (${item.hours}${tr('shift.hoursShort')})`}
                        color={preset.textColor}
                        bg={preset.color}
                      />
                    </Pressable>
                    {item.rawLabel ? (
                      <T size={11} muted numberOfLines={1}>
                        {item.rawLabel}
                      </T>
                    ) : null}
                  </View>
                  <Pressable onPress={() => removeItem(idx)} hitSlop={8}>
                    <X size={15} color={t.textMuted} />
                  </Pressable>
                </View>
              );
            })}
          </View>
        </View>
      ) : null}

      {err ? (
        <Notice tone="danger">
          <T size={12.5}>{err}</T>
        </Notice>
      ) : null}
    </Sheet>
  );
}
