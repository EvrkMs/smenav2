import { useState } from 'react';
import { api, type CashFlowLine, type CashFlowMovement, type CashFlowReport, type ObligationsReport } from '../api/client';
import { useLoad } from '../api/hooks';
import { Button, Checkbox, Panel, TextField } from '../components/ui/primitives';
import { formatMoney, signClass } from '../lib/format';
import { dateInMonth, paymentDate } from '../lib/obligations';
import { OperationDrawer } from './Operations';

function localDate(date: Date) {
  return new Intl.DateTimeFormat('sv-SE').format(date);
}

function usePeriod(today = localDate(new Date())) {
  const [from, setFrom] = useState(() => `${today.slice(0, 7)}-01`);
  const [to, setTo] = useState(today);
  const valid = Boolean(from && to && from <= to);
  const fields = (
    <div className="toolbar">
      <TextField label="С" type="date" value={from} max={to} onChange={(event) => setFrom(event.target.value)} />
      <TextField label="По" type="date" value={to} min={from} onChange={(event) => setTo(event.target.value)} />
    </div>
  );
  return { from, to, valid, fields };
}

export function CashFlow() {
  const { data: obligations, loading, reload: reloadObligations } = useLoad(api.obligations, []);
  const { data: overview, reload: reloadOverview } = useLoad(api.overview, []);

  return (
    <Panel title="ОДДС">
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
    async () => ({ from, to, report: valid ? await api.cashFlow(from, to) : null }),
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
      movementRow('Расходы и выплаты', movements.filter((line) => line.group === 'expense')),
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
        <CashFlowSection title="Сейф" rows={safe.rows} total={{ label: 'Остаток на конец', amount: safe.closing }}
          onInspect={setDetail} />
        <CashFlowSection title="Банк" rows={bank.rows} total={{ label: 'Остаток на конец', amount: bank.closing }}
          onInspect={setDetail} />
        <CashFlowSection title="Общая сводка" rows={consolidated}
          total={{ label: 'Доступно на конец', amount: safe.closing + bank.closing }} onInspect={setDetail} />
        <CoverageSection report={obligations} available={available} />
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
    return date ? [{ label: item.name, amount: item.amount, date }] : [];
  }).sort((a, b) => a.date.localeCompare(b.date));
  const remaining = available - payroll - upcoming.reduce((sum, item) => sum + item.amount, 0);
  const rows = [
    { label: 'Доступно сейчас', amount: available },
    { label: 'Долг по зарплате', amount: payrollDebt, date: nextPayroll && shortDate(nextPayroll) },
    ...(payroll > payrollDebt ? [{ label: 'Остаток плана сверх долга', amount: payroll - payrollDebt }] : []),
    ...upcoming.map((item) => ({ ...item, date: shortDate(item.date) })),
  ];

  return <CashFlowSection title="Обязательства" note="До конца месяца, по плану" rows={rows}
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

function periodQuery(from: string, to: string) {
  const until = new Date(`${to}T00:00:00`);
  until.setDate(until.getDate() + 1);
  return new URLSearchParams({ from: new Date(`${from}T00:00:00`).toISOString(), until: until.toISOString() });
}

function useReport<T>(load: (query: URLSearchParams) => Promise<T>, from: string, to: string, valid: boolean) {
  const { data, loading } = useLoad(async () => ({
    from,
    to,
    rows: valid ? await load(periodQuery(from, to)) : null,
  }), [from, to, valid, load]);
  return { rows: data?.from === from && data.to === to ? data.rows : null, loading };
}

export function Ebitda() {
  const { from, to, valid, fields } = usePeriod();
  const { rows, loading } = useReport(api.ebitda, from, to, valid);
  const [excluded, setExcluded] = useState<number[]>([]);
  const revenue = rows?.filter((row) => row.isRevenue) ?? [];
  const expenses = rows?.filter((row) => !row.isRevenue) ?? [];
  const operating = expenses.filter((row) => row.categoryId === null || !excluded.includes(row.categoryId));
  const adjustments = expenses.filter((row) => row.categoryId !== null && excluded.includes(row.categoryId));
  const totalRevenue = revenue.reduce((total, row) => total + row.amount, 0);
  const totalExpenses = operating.reduce((total, row) => total + row.amount, 0);
  const result = totalRevenue - totalExpenses;
  const margin = totalRevenue > 0
    ? new Intl.NumberFormat('ru-RU', { style: 'percent', maximumFractionDigits: 1 }).format(result / totalRevenue)
    : '—';

  return (
    <Panel title="EBITDA">
      {fields}
      {!valid ? <p>Укажите период.</p> : loading ? <p>Загружаю…</p> : !rows ? <p>Не удалось загрузить отчёт.</p> : (
        <>
          <div className="stat-grid ebitda-metrics">
            <div className="stat ebitda-result">
              <div className="stat-label">EBITDA</div>
              <div className={`stat-value ${signClass(result)}`}>{formatMoney(result)} ₽</div>
            </div>
            <div className="stat">
              <div className="stat-label">Маржа EBITDA</div>
              <div className="stat-value">{margin}</div>
            </div>
            <div className="stat">
              <div className="stat-label">Выручка</div>
              <div className="stat-value">{formatMoney(totalRevenue)} ₽</div>
            </div>
            <div className="stat">
              <div className="stat-label">Операционные расходы</div>
              <div className="stat-value">{formatMoney(totalExpenses)} ₽</div>
            </div>
          </div>
          {rows.length === 0 ? <p>За период нет выручки и расходов.</p> : (
            <div className="ebitda-breakdown">
              <EbitdaBreakdown title="Выручка по категориям" rows={revenue} total={totalRevenue} />
              <EbitdaBreakdown title="Операционные расходы по категориям" rows={operating} total={totalExpenses} />
            </div>
          )}
          {adjustments.length > 0 && (
            <EbitdaBreakdown title="Исключено из EBITDA" rows={adjustments}
              total={adjustments.reduce((total, row) => total + row.amount, 0)} />
          )}
          {expenses.some((row) => row.canExclude) && (
            <details className="ebitda-settings">
              <summary>Какие расходы входят в EBITDA</summary>
              <p className="muted">Снимите отметку у процентов по займам, налога на прибыль и амортизации. Выбор действует до выхода из вкладки.</p>
              {expenses.map(({ categoryId, category, canExclude }) => canExclude && categoryId !== null && (
                <Checkbox key={categoryId}
                  label={category ?? 'Без названия'}
                  checked={!excluded.includes(categoryId)}
                  onChange={(checked) => setExcluded((current) =>
                    checked ? current.filter((value) => value !== categoryId) : [...current, categoryId])}
                />
              ))}
            </details>
          )}
          <p className="muted">Выручка смены берётся по факту. Зарплата и зачёты недостач учитываются на дату смены.</p>
        </>
      )}
    </Panel>
  );
}

function EbitdaBreakdown({ title, rows, total }: {
  title: string;
  rows: { categoryId: number | null; category: string | null; amount: number }[];
  total: number;
}) {
  return (
    <section className="ebitda-section">
      <h4>{title}</h4>
      {rows.length === 0 ? <p className="muted">Нет начислений за период.</p> : (
        <div className="table-scroll">
          <table className="table" aria-label={title}>
            <thead><tr><th scope="col">Категория</th><th scope="col" className="num">Сумма, ₽</th></tr></thead>
            <tbody>
              {rows.toSorted((a, b) => Math.abs(b.amount) - Math.abs(a.amount)).map((row) => (
                <tr key={row.categoryId ?? 'uncategorized'}>
                  <td>{row.category ?? 'Без категории'}</td>
                  <td className="num">{formatMoney(row.amount)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot><tr><th scope="row">Итого</th><td className="num"><strong>{formatMoney(total)}</strong></td></tr></tfoot>
          </table>
        </div>
      )}
    </section>
  );
}
