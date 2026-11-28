import { useState, type FormEvent } from 'react';
import type { ObligationsReport } from '../../api/contracts';
import { useCall, useLoad } from '../../api/hooks';
import { reportsApi } from '../../api/reports';
import { Button, NumberField, Panel, TextField } from '../../components/ui/primitives';
import { useToast } from '../../components/ui/Toast';
import { formatMoney } from '../../lib/format';
import { dateInMonth } from '../../lib/obligations';

export default function Payroll() {
  const { data, loading, reload } = useLoad(reportsApi.obligations, []);
  return (
    <Panel title="Зарплата">
      {data ? <PayrollForm key={data.plan.revision} report={data} reload={reload} /> :
        loading ? <p>Загружаю…</p> : <Button onClick={reload}>Повторить загрузку</Button>}
    </Panel>
  );
}

function PayrollForm({ report, reload }: { report: ObligationsReport; reload: () => void }) {
  const [amount, setAmount] = useState(String(report.plan.payrollAmount));
  const [days, setDays] = useState(report.plan.payrollDays.join(', '));
  const [busy, setBusy] = useState(false);
  const call = useCall();
  const toast = useToast();
  const month = report.today.slice(0, 7);
  const dates = [...new Set(report.plan.payrollDays.map((day) => dateInMonth(month, day)))];

  const save = async (event: FormEvent) => {
    event.preventDefault();
    const payrollDays = days.trim() ? days.trim().split(/[,\s]+/).map(Number) : [];
    if (payrollDays.some((day) => !Number.isInteger(day) || day < 1 || day > 31)) {
      toast('error', 'Укажите дни выплаты числами от 1 до 31 через запятую.');
      return;
    }

    setBusy(true);
    const updated = await call(reportsApi.saveObligations({ ...report.plan, payrollAmount: Number(amount), payrollDays }));
    setBusy(false);
    if (updated) toast('success', 'План зарплаты сохранён.');
    reload();
  };

  return (
    <>
      <dl className="detail-grid">
        <div><dt>Текущий долг сотрудникам</dt><dd>{formatMoney(report.payrollDebt)} ₽</dd></div>
        <div><dt>Выплачено в этом месяце</dt><dd>{formatMoney(report.payrollPaid)} ₽</dd></div>
        <div><dt>Зачтено за расхождения в этом месяце</dt><dd>{formatMoney(report.payrollOffset)} ₽</dd></div>
      </dl>
      {dates.length > 0 && <p>Даты выплат в этом месяце · {dates.map((date) => date.slice(5).split('-').reverse().join('.')).join(', ')}</p>}
      <form className="toolbar" onSubmit={(event) => void save(event)}>
        <NumberField label="План зарплаты на месяц, ₽" value={amount} maxDigits={9} onValueChange={setAmount} />
        <TextField label="Дни выплат через запятую" value={days} placeholder="5, 20" onChange={(event) => setDays(event.target.value)} />
        <Button type="submit" disabled={busy}>Сохранить план</Button>
      </form>
    </>
  );
}
