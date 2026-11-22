import { usePeriod } from './usePeriod';
import { useState } from 'react';
import type { CashFlowLine, CashFlowMovement, CashFlowReport, ObligationsReport } from '../../api/contracts';
import { dashboardApi } from '../../api/dashboard';
import { reportsApi } from '../../api/reports';
import { useLoad } from '../../api/hooks';
import { Button, Panel } from '../../components/ui/primitives';
import { formatMoney, signClass } from '../../lib/format';
import { dateInMonth, paidFor, paymentDate } from '../../lib/obligations';
import { OperationDrawer } from '../operations/Operations';

export function CashFlow() {
  const { data: obligations, loading, reload: reloadObligations } = useLoad(reportsApi.obligations, []);
  const { data: overview, reload: reloadOverview } = useLoad(dashboardApi.overview, []);

  return (
    <Panel title="Движение денежных средств">
      {loading && !obligations ? <p className="muted">Загружаю…</p> : (
        <CashFlowPeriod obligations={obligations} available={overview ? overview.safe + overview.bankConfirmed : null}
          refreshCoverage={() => {
            reloadObligations();
            reloadOverview();
          }} />
      )}
    </Panel>
  );
}

function CashFlowPeriod({ obligations, available, refreshCoverage }: {
  obligations: ObligationsReport | null;
  available: number | null;
  refreshCoverage: () => void;
}) {
  const { from, to, valid, fields } = usePeriod(obligations?.today);
  const { data, loading, reload } = useLoad(
    async () => ({ from, to, report: valid ? await reportsApi.cashFlow(from, to) : null }),
    [from, to, valid],
  );
  const report = data?.from === from && data.to === to ? data.report : null;

  return (
    <>
      {fields}
      {!valid ? <p>Укажите период.</p> : loading ? <p className="muted">Загружаю…</p> : !report ? (
        <Button onClick={reload}>Повторить загрузку</Button>
      ) : (
        <CashFlowSections key={`${from}-${to}`} report={report} obligations={obligations} available={available}
          onChanged={() => {
            reload();
            refreshCoverage();
          }} />
      )}
    </>
  );
}

type FlowRow = { label: string; amount: number; lines?: CashFlowLine[]; date?: string };

function cashFlowAmount(lines: CashFlowLine[]) {
  return lines.reduce((sum, line) => sum + line.amount, 0);
}

function movementRow(label: string, lines: CashFlowLine[]): FlowRow {
  return { label, amount: cashFlowAmount(lines), lines };
}

function accountSummary(opening: number, movements: CashFlowMovement[], extraGroup: 'fee' | 'shortage', extraLabel: string) {
  return {
    rows: [
      { label: 'Остаток на начало', amount: opening },
      movementRow('Поступления', movements.filter((line) => line.group === 'income')),
      movementRow('Расходы и выплаты', movements.filter((line) => line.group === 'expense' && !line.isObligation)),
      movementRow('Оплата обязательств', movements.filter((line) => line.isObligation)),
      movementRow(extraLabel, movements.filter((line) => line.group === extraGroup)),
      movementRow('Внутренние переводы', movements.filter((line) => line.group === 'transfer')),
    ],
    closing: opening + cashFlowAmount(movements),
  };
}

function CashFlowSections({ report, obligations, available, onChanged }: {
  report: CashFlowReport;
  obligations: ObligationsReport | null;
  available: number | null;
  onChanged: () => void;
}) {
  const [detail, setDetail] = useState<FlowRow | null>(null);
  const [operation, setOperation] = useState<string | null>(null);
  const { movements, inTransit } = report;
  const safe = accountSummary(report.openingSafe, movements.filter((line) => line.isSafe), 'shortage', 'Недостача сейфа');
  const bank = accountSummary(report.openingBank, movements.filter((line) => !line.isSafe), 'fee', 'Банковские комиссии');
  const transfers = movementRow('Изменение по переводам', movements.filter((line) => line.group === 'transfer'));
  const external = movements.filter((line) => line.group !== 'transfer');
  const consolidated = [
    { label: 'Всего на начало', amount: report.openingSafe + report.openingBank },
    movementRow('Внешние поступления', external.filter((line) => line.amount > 0)),
    movementRow('Внешние выплаты', external.filter((line) => line.amount < 0)),
    ...(transfers.amount ? [transfers] : []),
    movementRow('В пути на конец периода', inTransit),
  ];

  return (
    <div className="cash-flow-view">
      <div className="cash-flow-sections">
        <CashFlowSection title="Общая сводка" rows={consolidated}
          total={{ label: 'Доступно на конец', amount: safe.closing + bank.closing }} onInspect={setDetail} />
        <CoverageSection report={obligations} available={available} />
        <CashFlowSection title="Сейф" rows={safe.rows} total={{ label: 'Остаток на конец', amount: safe.closing }}
          onInspect={setDetail} />
        <CashFlowSection title="Банк" rows={bank.rows} total={{ label: 'Остаток на конец', amount: bank.closing }}
          onInspect={setDetail} />
      </div>
      <p className="muted cash-flow-note">Зачисления в банк учитываются по дате выписки. Для записей без неё используется дата подтверждения.</p>
      {detail?.lines && (
        <CashFlowDetails detail={detail} timeZone={report.timeZoneId} onClose={() => setDetail(null)} onOpen={setOperation} />
      )}
      {operation && (
        <OperationDrawer id={operation} onClose={() => setOperation(null)} onChanged={() => {
          setOperation(null);
          setDetail(null);
          onChanged();
        }} />
      )}
    </div>
  );
}

function CashFlowSection({ title, rows, total, note, onInspect }: {
  title: string;
  rows: FlowRow[];
  total?: FlowRow;
  note?: string;
  onInspect?: (row: FlowRow) => void;
}) {
  return (
    <section className="cash-flow-section">
      <h4>{title}</h4>
      {note && <p className="cash-flow-section-note muted">{note}</p>}
      <table className="cash-flow-figures" aria-label={title}>
        <tbody>
          {rows.map((row, index) => (
            <tr key={`${row.label}-${index}`}>
              <th scope="row">{row.label}{row.date && <span className="cash-flow-due muted">{row.date}</span>}</th>
              <td className={row.amount < 0 ? 'value-negative' : undefined}>
                {row.lines?.length && onInspect ? (
                  <button type="button" className="cash-flow-inspect" onClick={() => onInspect(row)}
                    aria-label={`${title}, ${row.label}, ${formatMoney(row.amount)} ₽`}>
                    {formatMoney(row.amount)} ₽
                  </button>
                ) : `${formatMoney(row.amount)} ₽`}
              </td>
            </tr>
          ))}
        </tbody>
        {total && (
          <tfoot><tr><th scope="row">{total.label}</th>
            <td className={total.amount < 0 ? 'value-negative' : undefined}>{formatMoney(total.amount)} ₽</td>
          </tr></tfoot>
        )}
      </table>
    </section>
  );
}

function shortDate(isoDay: string) {
  return isoDay.slice(5).split('-').reverse().join('.');
}

function CoverageSection({ report, available }: { report: ObligationsReport | null; available: number | null }) {
  if (!report || available === null) {
    return <section className="cash-flow-section"><h4>Обязательства</h4><p className="muted">Нет данных о покрытии.</p></section>;
  }
  const { today, plan, payrollDebt, payrollPaid, payrollOffset } = report;
  const month = today.slice(0, 7);
  const payroll = Math.max(payrollDebt, plan.payrollAmount - payrollPaid - payrollOffset);
  const nextPayroll = plan.payrollDays.map((day) => dateInMonth(month, day)).find((date) => date >= today);
  const upcoming = plan.items.flatMap((item) => {
    const date = paymentDate(item, month);
    if (!date) return [];
    const paid = paidFor(report.payments, item.id, month);
    return [{ label: item.name, amount: Math.max(0, item.amount - paid), paid, date }];
  }).sort((a, b) => a.date.localeCompare(b.date));
  const remaining = available - payroll - upcoming.reduce((sum, item) => sum + item.amount, 0);
  const rows = [
    { label: 'Доступно сейчас', amount: available },
    { label: 'Долг по зарплате', amount: payrollDebt, date: nextPayroll && shortDate(nextPayroll) },
    ...(payroll > payrollDebt ? [{ label: 'Остаток плана сверх долга', amount: payroll - payrollDebt }] : []),
    { label: 'Оплачено по плану без ФОТ', amount: upcoming.reduce((sum, item) => sum + item.paid, 0) },
    { label: 'Осталось оплатить без ФОТ', amount: upcoming.reduce((sum, item) => sum + item.amount, 0) },
    ...upcoming.map((item) => ({ ...item, label: `Остаток · ${item.label}`, date: shortDate(item.date) })),
  ];

  return <CashFlowSection title="Обязательства" note={`План на ${month.slice(5)}.${month.slice(0, 4)} · на сегодня`} rows={rows}
    total={{ label: remaining < 0 ? 'Дефицит' : 'После выплат', amount: remaining }} />;
}

function CashFlowDetails({ detail, timeZone, onClose, onOpen }: {
  detail: FlowRow;
  timeZone: string;
  onClose: () => void;
  onOpen: (id: string) => void;
}) {
  const dateTime = new Intl.DateTimeFormat('ru-RU', { dateStyle: 'short', timeStyle: 'short', timeZone });
  return (
    <section className="cash-flow-details">
      <div className="cash-flow-details-heading">
        <h4>{detail.label}</h4>
        <Button variant="ghost" onClick={onClose}>Закрыть</Button>
      </div>
      <div className="table-scroll">
        <table className="table" aria-label={detail.label}>
          <thead><tr><th>Дата</th><th>Операция</th><th className="num">Сумма, ₽</th></tr></thead>
          <tbody>
            {detail.lines?.map((line, index) => (
              <tr key={`${line.operationId}-${index}`}>
                <td className="tabular">{dateTime.format(new Date(line.occurredAt))}</td>
                <td>
                  <Button variant="ghost" className="btn-small" onClick={() => onOpen(line.operationId)}>
                    {line.note || 'Открыть операцию'}
                  </Button>
                  {line.comment && <div className="muted">{line.comment}</div>}
                </td>
                <td className={`num ${signClass(line.amount)}`}>{formatMoney(line.amount)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
