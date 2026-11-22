import { useState } from 'react';
import { api, newRequestKey, type ObligationsReport, type PlannedObligation } from '../api/client';
import { useCall, useLoad } from '../api/hooks';
import { Button, Checkbox, NumberField, Panel, TextField } from '../components/ui/primitives';
import { useToast } from '../components/ui/Toast';
import { formatMoney } from '../lib/format';
import { dateInMonth, paymentDate } from '../lib/obligations';

export default function Obligations() {
  const { data, loading, reload } = useLoad(api.obligations, []);
  return (
    <Panel title="Обязательства">
      {data ? <ObligationsForm report={data} /> : loading ? <p>Загружаю…</p> : (
        <Button onClick={reload}>Повторить загрузку</Button>
      )}
    </Panel>
  );
}

function ObligationsForm({ report }: { report: ObligationsReport }) {
  const [plan, setPlan] = useState(report.plan);
  const [amount, setAmount] = useState(String(report.plan.payrollAmount));
  const [days, setDays] = useState(report.plan.payrollDays.join(', '));
  const [month, setMonth] = useState(report.today.slice(0, 7));
  const [busy, setBusy] = useState(false);
  const call = useCall();
  const toast = useToast();

  const save = async () => {
    const payrollDays = days.trim() ? days.split(/[,\s]+/).map(Number) : [];
    if (payrollDays.some((day) => !Number.isInteger(day) || day < 1 || day > 31)) {
      return toast('error', 'Укажите дни выплаты числами от 1 до 31 через запятую.');
    }

    setBusy(true);
    const updated = await call(api.saveObligations({ ...plan, payrollAmount: Number(amount), payrollDays }));
    setBusy(false);
    if (updated) {
      setPlan(updated);
      setDays(updated.payrollDays.join(', '));
      toast('success', 'План сохранён.');
    }
  };

  const changeItem = (id: string, change: Partial<PlannedObligation>) => {
    setPlan((current) => ({
      ...current,
      items: current.items.map((item) => item.id === id ? { ...item, ...change } : item),
    }));
  };

  const schedule = [
    ...plan.payrollDays.map((day) => ({ name: 'Зарплата', date: dateInMonth(month, day), amount: null })),
    ...plan.items.map((item) => ({ name: item.name, date: paymentDate(item, month), amount: item.amount })),
  ].filter((item) => item.date).sort((a, b) => (a.date ?? '').localeCompare(b.date ?? ''));

  return (
    <>
      <h3>Зарплата</h3>
      <dl className="detail-grid">
        <div><dt>Текущий долг сотрудникам</dt><dd>{formatMoney(report.payrollDebt)} ₽</dd></div>
        <div><dt>Выплачено в этом месяце</dt><dd>{formatMoney(report.payrollPaid)} ₽</dd></div>
        <div><dt>Зачтено за расхождения в этом месяце</dt><dd>{formatMoney(report.payrollOffset)} ₽</dd></div>
      </dl>
      <fieldset disabled={busy}>
        <div className="toolbar">
          <NumberField label="План ЗП на месяц, ₽" value={amount} maxDigits={9} onValueChange={setAmount} />
          <TextField label="Дни выплаты через запятую" value={days} placeholder="5, 20" onChange={(event) => setDays(event.target.value)} />
        </div>
        <h3>Другие обязательства</h3>
        {plan.items.map((item) => (
          <div className="toolbar" key={item.id}>
            <TextField label="Название" value={item.name} maxLength={120} onChange={(event) => changeItem(item.id, { name: event.target.value })} />
            <NumberField label="Сумма, ₽" value={item.amount ? String(item.amount) : ''} maxDigits={9} onValueChange={(value) => changeItem(item.id, { amount: Number(value) })} />
            <TextField label="Дата оплаты" type="date" value={item.dueDate} onChange={(event) => changeItem(item.id, { dueDate: event.target.value })} />
            <Checkbox label="Ежемесячно" checked={item.monthly} onChange={(monthly) => changeItem(item.id, { monthly })} />
            <Button variant="ghost" onClick={() => setPlan((current) => ({
              ...current,
              items: current.items.filter((entry) => entry.id !== item.id),
            }))}>Убрать</Button>
          </div>
        ))}
        <div className="toolbar">
          <Button variant="ghost" onClick={() => setPlan((current) => ({
            ...current,
            items: [...current.items, { id: newRequestKey(), name: '', amount: 0, dueDate: report.today, monthly: false }],
          }))}>Добавить обязательство</Button>
          <Button onClick={() => void save()}>Сохранить план</Button>
        </div>
      </fieldset>

      <h3>График выплат</h3>
      <TextField label="Месяц" type="month" value={month} onChange={(event) => event.target.value && setMonth(event.target.value)} />
      <p>План ЗП на месяц: <strong>{formatMoney(plan.payrollAmount)} ₽</strong></p>
      {schedule.length === 0 ? <p>На этот месяц выплат в плане нет.</p> : (
        <div className="table-scroll">
          <table className="table">
            <thead><tr><th>Дата</th><th>Обязательство</th><th className="num">Сумма, ₽</th></tr></thead>
            <tbody>
              {schedule.map((payment, index) => (
                <tr key={index}>
                  <td>{payment.date?.split('-').reverse().join('.')}</td>
                  <td>{payment.name}</td>
                  <td className="num">{payment.amount === null ? '—' : formatMoney(payment.amount)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
