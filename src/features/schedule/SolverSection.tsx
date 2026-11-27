/** Ayarlar › Çözücü sunucusu: listeyi hangi bilgisayar/sunucu hesaplasın. Adres yalnız bu cihazda saklanır. */
import React, { useEffect, useState } from 'react';
import { View } from 'react-native';
import { normalizeSolverUrl } from '../../engines/cpsat/client';
import { useI18n } from '../../i18n';
import { BUILT_IN_URL, checkSolver, solverUrl, useSolver } from '../../store/solver';
import { Button, LinkButton, List, Muted, Row, RowText, SectionLabel, Sheet, T, TextField } from '../../ui/kit';
import { useTheme } from '../../ui/theme';

type Test = { state: 'idle' | 'busy' | 'fail' } | { state: 'ok'; ms: number };

export function SolverSection() {
  const { t: tr } = useI18n();
  const custom = useSolver((s) => s.custom);
  const [open, setOpen] = useState(false);
  const url = solverUrl(custom);

  useEffect(() => {
    void useSolver.getState().load();
  }, []);

  return (
    <>
      <SectionLabel>{tr('v3.solver.section')}</SectionLabel>
      <List>
        <Row onPress={() => setOpen(true)} label={tr('v3.solver.section')}>
          <RowText
            title={url ? url.replace(/^https?:\/\//, '') : tr('v3.solver.none')}
            sub={tr(!url ? 'v3.solver.noneSub' : custom ? 'v3.solver.customSub' : 'v3.solver.builtInSub')}
            titleSize={15}
          />
        </Row>
      </List>
      <Sheet visible={open} onClose={() => setOpen(false)} closeLabel={tr('v3.common.close')}>
        {open ? <Editor initial={url} onDone={() => setOpen(false)} /> : null}
      </Sheet>
    </>
  );
}

function Editor({ initial, onDone }: { initial: string; onDone: () => void }) {
  const th = useTheme();
  const { t: tr } = useI18n();
  const [text, setText] = useState(initial);
  const [test, setTest] = useState<Test>({ state: 'idle' });
  const [invalid, setInvalid] = useState(0);
  const valid = !text.trim() || !!normalizeSolverUrl(text);

  const run = async () => {
    if (!normalizeSolverUrl(text)) return setInvalid((n) => n + 1);
    setTest({ state: 'busy' });
    const ms = await checkSolver(text);
    setTest(ms === null ? { state: 'fail' } : { state: 'ok', ms });
  };
  const save = async (value: string) => {
    if (await useSolver.getState().save(value)) onDone();
    else setInvalid((n) => n + 1);
  };

  return (
    <View>
      <T size={20} weight="700" style={{ marginBottom: 4 }}>
        {tr('v3.solver.section')}
      </T>
      <Muted style={{ marginBottom: 12 }}>{tr('v3.solver.lead')}</Muted>
      <TextField
        label={tr('v3.solver.address')}
        value={text}
        onChangeText={(v) => {
          setText(v);
          setTest({ state: 'idle' });
        }}
        placeholder="https://"
        keyboardType="url"
        autoCapitalize="none"
        error={invalid && !valid ? tr('v3.solver.invalid') : null}
        shakeKey={invalid}
      />
      {test.state === 'ok' || test.state === 'fail' ? (
        <T size={14} weight="600" color={test.state === 'ok' ? th.success : th.danger} style={{ marginBottom: 10 }}>
          {test.state === 'ok' ? tr('v3.solver.ok', { s: (test.ms / 1000).toFixed(1) }) : tr('v3.solver.fail')}
        </T>
      ) : null}
      <Button title={tr(test.state === 'busy' ? 'v3.solver.testing' : 'v3.solver.test')} variant="secondary" disabled={test.state === 'busy' || !text.trim()} onPress={() => void run()} />
      <Button title={tr('v3.common.save')} style={{ marginTop: 8 }} onPress={() => void save(text)} />
      {BUILT_IN_URL ? <LinkButton title={tr('v3.solver.reset')} onPress={() => void save('')} /> : null}
    </View>
  );
}
