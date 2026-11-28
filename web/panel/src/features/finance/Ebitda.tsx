import { useState } from 'react';
import { usePeriod } from './usePeriod';
import { reportsApi } from '../../api/reports';
import { useLoad } from '../../api/hooks';
import { Button, Checkbox, Panel } from '../../components/ui/primitives';
import { formatMoney, signClass } from '../../lib/format';

function periodQuery(from: string, to: string) {
  return new URLSearchParams({ fromDay: from, throughDay: to });
}

function useReport<T>(load: (query: URLSearchParams) => Promise<T>, from: string, to: string, valid: boolean) {
  const { data, loading, reload } = useLoad(async () => ({
    from,
    to,
    rows: valid ? await load(periodQuery(from, to)) : null,
  }), [from, to, valid, load]);
  return { rows: data?.from === from && data.to === to ? data.rows : null, loading, reload };
}

export function Ebitda() {
  const { from, to, valid, fields } = usePeriod();
  const { rows, loading, reload } = useReport(reportsApi.ebitda, from, to, valid);
  const [excluded, setExcluded] = useState<number[]>([]);
  const revenue = rows?.filter((row) => row.isRevenue && !row.isUnassigned) ?? [];
  const expenses = rows?.filter((row) => !row.isRevenue && !row.isUnassigned) ?? [];
  const unassigned = rows?.filter((row) => row.isUnassigned) ?? [];
  const operating = expenses.filter((row) => row.categoryId === null || !excluded.includes(row.categoryId));
  const adjustments = expenses.filter((row) => row.categoryId !== null && excluded.includes(row.categoryId));
  const totalRevenue = revenue.reduce((total, row) => total + row.amount, 0);
  const totalExpenses = operating.reduce((total, row) => total + row.amount, 0);
  const result = totalRevenue - totalExpenses;
  const margin = totalRevenue > 0
    ? new Intl.NumberFormat('ru-RU', { style: 'percent', maximumFractionDigits: 1 }).format(result / totalRevenue)
    : '—';

  return (
    <Panel title="Операционный результат">
      {fields}
      {!valid ? <p>Укажите период.</p> : loading ? <p>Загружаю…</p> : !rows ? <Button onClick={reload}>Повторить загрузку</Button> : (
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
              <div className="stat-label">Операционные расходы (OPEX)</div>
              <div className="stat-value">{formatMoney(totalExpenses)} ₽</div>
            </div>
          </div>
          {rows.length === 0 ? <p>За период нет выручки и расходов.</p> : (
            <div className="ebitda-breakdown">
              <EbitdaBreakdown title="Выручка по атрибутам" rows={revenue} total={totalRevenue} />
              <EbitdaBreakdown title="Операционные расходы по атрибутам" rows={operating} total={totalExpenses} />
            </div>
          )}
          {unassigned.length > 0 && (
            <EbitdaBreakdown title="Остальное · к разбору"
              rows={unassigned.map((row) => ({
                ...row,
                category: row.isRevenue ? 'Поступления' : 'Расходы',
                amount: row.isRevenue ? row.amount : -row.amount,
              }))}
              total={unassigned.reduce((total, row) => total + (row.isRevenue ? row.amount : -row.amount), 0)} />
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
            <thead><tr><th scope="col">Атрибут</th><th scope="col" className="num">Сумма, ₽</th></tr></thead>
            <tbody>
              {rows.toSorted((a, b) => Math.abs(b.amount) - Math.abs(a.amount)).map((row) => (
                <tr key={row.categoryId ?? row.category ?? 'other'}>
                  <td>{row.category ?? 'Остальное'}</td>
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
