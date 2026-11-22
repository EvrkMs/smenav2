import { useState } from 'react';
import type { ObligationPayment, ObligationsReport, PlannedObligation } from '../../api/contracts';
import { useCall } from '../../api/hooks';
import { reportsApi } from '../../api/reports';
import { Button, Select, TextField } from '../../components/ui/primitives';
import { formatDateTime, formatMoney } from '../../lib/format';
import { paymentDate } from '../../lib/obligations';

export function PaymentAssignments({ report, reload }: { report: ObligationsReport; reload: () => void }) {
  const [month, setMonth] = useState(report.today.slice(0, 7));
  const items = report.plan.items.filter((item) => paymentDate(item, month));
  const payments = report.payments.filter((payment) => !payment.obligationId || payment.month === month + '-01');

  return (
    <section>
      <h3>Расходы категории «Обязательство»</h3>
      <TextField label="Месяц обязательства" type="month" className="compact-date" value={month}
        onChange={(event) => event.target.value && setMonth(event.target.value)} />
      <p className="muted">Здесь видны все непривязанные расходы и оплаты выбранного месяца. Один расход целиком закрывает часть или всю сумму одного обязательства.</p>
      {payments.length === 0 ? <p>Расходов для привязки и оплат этого месяца пока нет.</p> : (
        <div className="table-scroll">
          <table className="table">
            <thead><tr><th>Расход</th><th className="num">Сумма, ₽</th><th>Обязательство</th><th>Действие</th></tr></thead>
            <tbody>{payments.map((payment) => (
              <PaymentRow key={payment.operationId + month + (payment.obligationId ?? '')}
                payment={payment} month={month} items={items} reload={reload} />
            ))}</tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function PaymentRow({ payment, month, items, reload }: {
  payment: ObligationPayment; month: string; items: PlannedObligation[]; reload: () => void;
}) {
  const call = useCall();
  const [target, setTarget] = useState('');
  const [busy, setBusy] = useState(false);
  const linked = payment.obligationId !== null;

  async function submit() {
    setBusy(true);
    try {
      await call(reportsApi.linkPayment(payment.operationId, {
        obligationId: linked ? null : target, month: linked ? null : month + '-01',
        previousId: payment.obligationId, previousMonth: payment.month,
      }));
      reload();
    } finally {
      setBusy(false);
    }
  }

  return (
    <tr>
      <td><a className="console-back" href={`#operations/${payment.operationId}`}>
        {payment.isSafe ? 'Сейф' : 'Банк'} · {formatDateTime(payment.occurredAt)}
      </a>{payment.comment && <div>{payment.comment}</div>}</td>
      <td className="num">{formatMoney(payment.amount)}</td>
      <td>{linked ? items.find((item) => item.id === payment.obligationId)?.name : (
        <Select aria-label="Обязательство для расхода" value={target} onChange={(event) => setTarget(event.target.value)}>
          <option value="">{items.length ? 'Выберите обязательство' : 'Нет платежей в плане'}</option>
          {items.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
        </Select>
      )}</td>
      <td><Button variant={linked ? 'ghost' : 'primary'} disabled={busy || (!linked && !target)}
        onClick={() => void submit()}>{linked ? 'Снять привязку' : 'Привязать'}</Button></td>
    </tr>
  );
}
