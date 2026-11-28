import { usePeriod } from './usePeriod';
import { useState } from 'react';
import type { CashFlowLine, CashFlowMovement, CashFlowReport } from '../../api/contracts';
import { configurationApi } from '../../api/configuration';
import { reportsApi } from '../../api/reports';
import { useLoad } from '../../api/hooks';
import { Button, Panel } from '../../components/ui/primitives';
import { formatMoney, signClass } from '../../lib/format';
import { OperationDrawer } from '../operations/Operations';

export function CashFlow() {
  const { data: settings, loading } = useLoad(configurationApi.settings, []);
  const clubToday = settings ? new Intl.DateTimeFormat('sv-SE', { timeZone: settings.timeZoneId }).format(new Date()) : undefined;

  return (
    <Panel title="Движение денежных средств">
      {loading ? <p className="muted">Загружаю…</p> : <CashFlowPeriod clubToday={clubToday} />}
    </Panel>
  );
}

function CashFlowPeriod({ clubToday }: { clubToday?: string }) {
  const { from, to, valid, fields } = usePeriod(clubToday);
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
        <CashFlowSections key={`${from}-${to}`} report={report} onChanged={reload} />
      )}
    </>
  );
}

type FlowRow = { label: string; amount: number; lines?: CashFlowLine[] };

function cashFlowAmount(lines: CashFlowLine[]) {
  return lines.reduce((sum, line) => sum + line.amount, 0);
}

function movementRow(label: string, lines: CashFlowLine[]): FlowRow {
  return { label, amount: cashFlowAmount(lines), lines };
}

function accountSummary(opening: number, movements: CashFlowMovement[], extraGroup: 'fee' | 'shortage', extraLabel: string) {
  const introduced = movements.filter((line) => line.group === 'opening');
  return {
    rows: [
      { label: 'Остаток на начало', amount: opening },
      ...(introduced.length ? [movementRow('Стартовый остаток внутри периода', introduced)] : []),
      movementRow('Поступления', movements.filter((line) => line.group === 'income')),
      movementRow('Расходы', movements.filter((line) => line.group === 'expense')),
      movementRow('ФОТ', movements.filter((line) => line.group === 'payroll')),
      movementRow('Остальное · к разбору', movements.filter((line) => line.group === 'other')),
      movementRow(extraLabel, movements.filter((line) => line.group === extraGroup)),
      movementRow('Внутренние переводы', movements.filter((line) => line.group === 'transfer')),
    ],
    closing: opening + cashFlowAmount(movements),
  };
}

function CashFlowSections({ report, onChanged }: {
  report: CashFlowReport;
  onChanged: () => void;
}) {
  const [detail, setDetail] = useState<FlowRow | null>(null);
  const [operation, setOperation] = useState<string | null>(null);
  const { movements, inTransit, usnBankReserve } = report;
  const safe = accountSummary(report.openingSafe, movements.filter((line) => line.isSafe), 'shortage', 'Недостача сейфа');
  const bank = accountSummary(report.openingBank, movements.filter((line) => !line.isSafe), 'fee', 'Банковские комиссии');
  const transfers = movementRow('Изменение по переводам', movements.filter((line) => line.group === 'transfer'));
  const introduced = movements.filter((line) => line.group === 'opening');
  const external = movements.filter((line) => line.group !== 'transfer' && line.group !== 'opening');
  const byAttribute = new Map<string, CashFlowMovement[]>();
  for (const line of external) {
    if (!line.attribute) continue;
    const matching = byAttribute.get(line.attribute);
    if (matching) matching.push(line);
    else byAttribute.set(line.attribute, [line]);
  }
  const consolidated = [
    { label: 'Всего на начало', amount: report.openingSafe + report.openingBank },
    ...(introduced.length ? [movementRow('Стартовые остатки внутри периода', introduced)] : []),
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
        <CashFlowSection title="Сейф" rows={safe.rows} total={{ label: 'Остаток на конец', amount: safe.closing }}
          onInspect={setDetail} />
        <CashFlowSection title="Банк" rows={bank.rows} total={{ label: 'Остаток на конец', amount: bank.closing }}
          onInspect={setDetail} />
        {usnBankReserve && (
          <CashFlowSection title={`Резерв УСН · ${new Intl.NumberFormat('ru-RU').format(usnBankReserve.rate)} %`}
            rows={[
              { label: 'Безналичная выручка до комиссии', amount: usnBankReserve.bankRevenue },
              ...(usnBankReserve.unassignedBankIncome > 0
                ? [movementRow('Поступления к разбору', movements.filter((line) => !line.isSafe && line.group === 'other' && line.amount > 0))]
                : []),
            ]}
            total={{ label: 'Отложить за период', amount: usnBankReserve.amount }} onInspect={setDetail} />
        )}
        {byAttribute.size > 0 && (
          <CashFlowSection title="По атрибутам"
            rows={Array.from(byAttribute, ([label, lines]) => movementRow(label, lines))
              .sort((a, b) => a.label.localeCompare(b.label, 'ru'))} onInspect={setDetail} />
        )}
      </div>
      <p className="muted cash-flow-note">Зачисления в банк учитываются по дате выписки. Для записей без неё используется дата подтверждения.</p>
      {usnBankReserve && <p className="muted cash-flow-note">Резерв рассчитан с учтённой безналичной выручки, до уменьшения налога на взносы и авансовые платежи.</p>}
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

function CashFlowSection({ title, rows, total, onInspect }: {
  title: string;
  rows: FlowRow[];
  total?: FlowRow;
  onInspect?: (row: FlowRow) => void;
}) {
  return (
    <section className="cash-flow-section">
      <h4>{title}</h4>
      <table className="cash-flow-figures" aria-label={title}>
        <tbody>
          {rows.map((row, index) => (
            <tr key={`${row.label}-${index}`}>
              <th scope="row">{row.label}</th>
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
                  {line.attribute && <div className="muted">{line.attribute}</div>}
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
