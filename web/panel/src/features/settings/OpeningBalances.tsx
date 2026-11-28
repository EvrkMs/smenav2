import { useState } from 'react';
import { ledgerApi } from '../../api/ledger';
import { configurationApi } from '../../api/configuration';
import { teamApi } from '../../api/team';
import { useCall, useLoad, useRequestKey } from '../../api/hooks';
import { Button, NumberField, Panel, Select, TextField } from '../../components/ui/primitives';
import { useConfirm } from '../../components/ui/ConfirmDialog';
import { useToast } from '../../components/ui/Toast';
import { formatMoney, parseIntSafe, parseSignedInt } from '../../lib/format';

export default function OpeningBalances() {
  const { data, loading, reload } = useLoad(() => teamApi.employees(), []);
  const { data: settings } = useLoad(configurationApi.settings, []);
  const employees = data ?? [];
  const call = useCall();
  const toast = useToast();
  const confirm = useConfirm();
  const [target, setTarget] = useState<'Safe' | 'Bank' | 'Employee'>('Safe');
  const [employeeId, setEmployeeId] = useState('');
  const [amount, setAmount] = useState('');
  const [selectedDate, setSelectedDate] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const today = new Intl.DateTimeFormat('sv-SE', { timeZone: settings?.timeZoneId }).format(new Date());
  const date = selectedDate ?? today;
  const value = target === 'Employee' ? parseSignedInt(amount) : parseIntSafe(amount);
  const request = { target, employeeId: target === 'Employee' ? employeeId || null : null, amount: value, comment: null, date };
  const [key, renew] = useRequestKey(request);

  const submit = async () => {
    if (value === 0) return toast('error', 'Введите сумму.');
    if (!date || date > today) return toast('error', 'Укажите дату остатка, не позже сегодняшней.');
    if (target === 'Employee' && !employeeId) return toast('error', 'Выберите сотрудника.');

    const where = { Safe: 'сейфа', Bank: 'банка', Employee: employees.find((e) => e.id === employeeId)?.name ?? '' }[target];
    const displayDate = date.split('-').reverse().join('.');
    const ok = await confirm({ title: 'Стартовый остаток', message: `Остаток ${where} на начало ${displayDate} — ${formatMoney(value)} ₽` });
    if (!ok) return;

    setBusy(true);
    const result = await call(ledgerApi.opening(request, key));
    setBusy(false);
    if (result) {
      toast('success', 'Остаток внесён.');
      setAmount('');
      renew();
      reload();
    }
  };

  return (
    <div className="directory-layout">
      <Panel title="Счёт для ввода остатка">
        <p className="muted hint" style={{ marginTop: -8 }}>
          Вносятся один раз при переходе на систему: сколько было в сейфе, на счёте и на балансах сотрудников.
        </p>
        <div className="directory-list">
          {(['Safe', 'Bank', 'Employee'] as const).map((account) => (
            <button key={account} type="button" aria-pressed={target === account} onClick={() => { setTarget(account); setAmount(''); }}>
              {{ Safe: 'Сейф', Bank: 'Банк', Employee: 'Сотрудник' }[account]}
            </button>
          ))}
        </div>
      </Panel>
      <Panel title={{ Safe: 'Остаток в сейфе', Bank: 'Остаток в банке', Employee: 'Баланс сотрудника' }[target]}>
        <TextField label="Дата остатка" type="date" value={date} max={today} onChange={(e) => setSelectedDate(e.target.value)} />
        <p className="muted hint">Укажите сумму на начало выбранного дня. Операции за этот день учитываются после остатка.</p>
        {target === 'Employee' && (
          <Select label="Сотрудник" value={employeeId} onChange={(e) => setEmployeeId(e.target.value)}>
            <option value="">— выберите —</option>
            {employees.map((e) => (
              <option key={e.id} value={e.id}>
                {e.name}
              </option>
            ))}
          </Select>
        )}
        {target === 'Employee' && !data && (
          loading ? <p className="muted">Загружаю сотрудников…</p> : <Button onClick={reload}>Повторить загрузку сотрудников</Button>
        )}
        {target === 'Employee' ? (
          <TextField
            label="Сумма, ₽ (с минусом — сотрудник должен клубу)"
            className="tabular"
            inputMode="numeric"
            value={amount}
            onChange={(e) => setAmount(e.target.value.replace(/[^\d-]/g, '').slice(0, 9))}
          />
        ) : (
          <NumberField label="Сумма, ₽" value={amount} maxDigits={8} onValueChange={setAmount} />
        )}
        <Button disabled={busy || !date || date > today || value === 0 || (target === 'Employee' && !employeeId)} onClick={submit}>
          {busy ? 'Вношу…' : 'Внести остаток'}
        </Button>
      </Panel>
    </div>
  );
}
