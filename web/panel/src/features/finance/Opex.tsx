import { useState } from 'react';
import { newRequestKey } from '../../api/client';
import { configurationApi } from '../../api/configuration';
import type { Category, OpexItem, OpexPayment, OpexReport } from '../../api/contracts';
import { useCall, useLoad } from '../../api/hooks';
import { reportsApi } from '../../api/reports';
import { Button, NumberField, Panel, Select, TextField } from '../../components/ui/primitives';
import { useToast } from '../../components/ui/Toast';
import { formatDate, formatMoney, signClass } from '../../lib/format';
import { dateInMonth } from '../../lib/obligations';

const monthNames = [
  'Январь', 'Февраль', 'Март', 'Апрель', 'Май', 'Июнь',
  'Июль', 'Август', 'Сентябрь', 'Октябрь', 'Ноябрь', 'Декабрь',
];

export default function Opex() {
  const { data: report, loading, reload } = useLoad(reportsApi.opex, []);
  const { data: categories, loading: loadingCategories, reload: reloadCategories } = useLoad(configurationApi.categories, []);
  return (
    <Panel title="План операционных расходов (OPEX)">
      {report && categories ? (
        <OpexPlan report={report} categories={categories.filter((category) =>
          category.kind === 'Expense' && category.isOpex)} reload={reload} reloadCategories={reloadCategories} />
      ) : loading || loadingCategories ? <p>Загружаю…</p> : (
        <Button onClick={() => { reload(); reloadCategories(); }}>Повторить загрузку</Button>
      )}
    </Panel>
  );
}

function OpexPlan({ report, categories, reload, reloadCategories }: {
  report: OpexReport;
  categories: Category[];
  reload: () => void;
  reloadCategories: () => void;
}) {
  const [month, setMonth] = useState(report.today.slice(0, 7));
  const [year, monthNumber] = month.split('-');
  const currentYear = Number(report.today.slice(0, 4));
  const years = Array.from(new Set([
    ...Array.from({ length: 11 }, (_, index) => currentYear - 5 + index),
    ...report.plan.items.map((item) => Number(item.date.slice(0, 4))),
    Number(year),
  ])).sort((a, b) => b - a);
  const [dueDate, setDueDate] = useState(report.today);
  const [categoryId, setCategoryId] = useState('');
  const [amount, setAmount] = useState('');
  const [article, setArticle] = useState('');
  const [futureRevenue, setFutureRevenue] = useState('');
  const [busy, setBusy] = useState(false);
  const call = useCall();
  const toast = useToast();
  const { data: actual, loading, reload: reloadActual } = useLoad(async () => ({
    month,
    rows: await reportsApi.ebitda(new URLSearchParams({ fromDay: month + '-01', throughDay: dateInMonth(month, 31) })),
  }), [month]);
  const used = new Set(report.plan.items.flatMap((item) => item.operationIds ?? []));
  const available = report.payments.filter((payment) => !used.has(payment.operationId));
  const payments = new Map(report.payments.map((payment) => [payment.operationId, payment]));
  const rows = report.plan.items.filter((item) => item.date.slice(0, 7) === month)
    .toSorted((a, b) => a.date.localeCompare(b.date))
    .map((item) => {
      const linked = (item.operationIds ?? []).map((id) => ({ id, payment: payments.get(id) }));
      const paid = linked.length ? linked.reduce((sum, entry) => sum + (entry.payment?.amount ?? 0), 0) : item.paid;
      return { item, linked, paid, remaining: Math.max(0, item.amount - paid) };
    });
  const remaining = rows.reduce((sum, row) => sum + row.remaining, 0);
  const actualEbitda = actual?.month === month
    ? actual.rows.reduce((sum, row) => sum + (row.isUnassigned ? 0 : row.isRevenue ? row.amount : -row.amount), 0)
    : null;
  const forecast = actualEbitda === null ? null : actualEbitda + Number(futureRevenue) - remaining;

  const selectMonth = (nextMonth: string) => {
    setMonth(nextMonth);
    setFutureRevenue('');
  };

  const save = async (items: OpexItem[]) => {
    setBusy(true);
    const updated = await call(reportsApi.saveOpex({ ...report.plan, items }));
    setBusy(false);
    reload();
    return updated !== null;
  };

  const addArticle = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!article.trim()) return;
    setBusy(true);
    const created = await call(reportsApi.createOpexCategory(article.trim()));
    setBusy(false);
    if (created) {
      setArticle('');
      reloadCategories();
      toast('success', 'Статья доступна для расходов из сейфа и с банка.');
    }
  };

  const add = async (event: React.FormEvent) => {
    event.preventDefault();
    const category = categories.find((item) => String(item.id) === categoryId);
    if (!category || !dueDate || Number(amount) <= 0) return;
    const saved = await save([...report.plan.items, {
      id: newRequestKey(), categoryId: category.id, amount: Number(amount), date: dueDate, paid: 0,
    }]);
    if (saved) {
      const expenseMonth = dueDate.slice(0, 7);
      if (expenseMonth !== month) {
        selectMonth(expenseMonth);
      }
      setAmount('');
      toast('success', 'Расход добавлен в план.');
    }
  };

  return (
    <>
      <form className="toolbar" onSubmit={(event) => void addArticle(event)}>
        <TextField label="Название новой статьи OPEX" value={article} maxLength={100}
          onChange={(event) => setArticle(event.target.value)} />
        <Button type="submit" disabled={busy || !article.trim()}>Создать статью</Button>
      </form>

      <form className="toolbar" onSubmit={(event) => void add(event)}>
        <Select label="Статья OPEX" value={categoryId} onChange={(event) => setCategoryId(event.target.value)}>
          <option value="">Выберите статью</option>
          {categories.filter((category) => !category.isArchived).map((category) =>
            <option key={category.id} value={category.id}>{category.name}</option>)}
        </Select>
        <TextField label="Дата расхода" type="date" value={dueDate} onChange={(event) => setDueDate(event.target.value)} />
        <NumberField label="Сумма, ₽" value={amount} maxDigits={9} onValueChange={setAmount} />
        <Button type="submit" disabled={busy || !categoryId || !dueDate || Number(amount) <= 0}>Добавить расход</Button>
      </form>

      <div className="toolbar">
        <Select label="Год прогноза" value={year}
          onChange={(event) => selectMonth(`${event.target.value}-${monthNumber}`)}>
          {years.map((option) => {
            const value = String(option).padStart(4, '0');
            return <option key={value} value={value}>{option}</option>;
          })}
        </Select>
        <Select label="Месяц прогноза" value={monthNumber}
          onChange={(event) => selectMonth(`${year}-${event.target.value}`)}>
          {monthNames.map((name, index) => (
            <option key={name} value={String(index + 1).padStart(2, '0')}>{name}</option>
          ))}
        </Select>
        <NumberField label="Ожидаемая выручка сверх факта, ₽" value={futureRevenue} maxDigits={9} onValueChange={setFutureRevenue} />
      </div>

      {forecast === null ? loading ? <p>Загружаю факт EBITDA…</p> : (
        <Button onClick={reloadActual}>Повторить загрузку EBITDA</Button>
      ) : (
        <div className="stat-grid ebitda-metrics">
          <div className="stat ebitda-result">
            <div className="stat-label">Прогноз EBITDA</div>
            <div className={`stat-value ${signClass(forecast)}`}>{formatMoney(forecast)} ₽</div>
          </div>
          <div className="stat"><div className="stat-label">Факт EBITDA</div><div className="stat-value">{formatMoney(actualEbitda!)} ₽</div></div>
          <div className="stat"><div className="stat-label">Осталось расходов по плану</div><div className="stat-value">{formatMoney(remaining)} ₽</div></div>
        </div>
      )}
      <p className="muted">Привяжите проведённый расход OPEX, чтобы его сумма учитывалась в прогнозе автоматически.</p>
      {rows.length === 0 ? <p>На этот месяц расходов OPEX в плане нет.</p> : (
        <div className="table-scroll">
          <table className="table" aria-label="План OPEX">
            <thead><tr><th>Дата</th><th>Статья</th><th className="num">План, ₽</th><th className="num">Учтено, ₽</th><th className="num">Осталось, ₽</th><th>Действие</th></tr></thead>
            <tbody>{rows.map(({ item, linked, paid, remaining }) => (
              <OpexRow key={item.id + ':' + item.paid} item={item} name={categories.find((category) => category.id === item.categoryId)?.name ?? 'Статья OPEX'}
                linked={linked} available={available} paidAmount={paid} remaining={remaining}
                busy={busy} onPaid={(paid) => void save(report.plan.items.map((other) => other.id === item.id ? { ...item, paid } : other))}
                onLinks={(operationIds) => void save(report.plan.items.map((other) =>
                  other.id === item.id ? { ...item, operationIds, paid: 0 } : other))}
                onRemove={() => void save(report.plan.items.filter((other) => other.id !== item.id))} />
            ))}</tbody>
          </table>
        </div>
      )}
    </>
  );
}

function OpexRow({ item, name, busy, linked, available, paidAmount, remaining, onPaid, onLinks, onRemove }: {
  item: OpexItem;
  name: string;
  busy: boolean;
  linked: { id: string; payment?: OpexPayment }[];
  available: OpexPayment[];
  paidAmount: number;
  remaining: number;
  onPaid: (amount: number) => void;
  onLinks: (ids: string[]) => void;
  onRemove: () => void;
}) {
  const [paid, setPaid] = useState(String(item.paid));
  const [operationId, setOperationId] = useState('');
  return (
    <tr>
      <td>{item.date.split('-').reverse().join('.')}</td>
      <td>
        {name}
        <details>
          <summary>Привязать операцию{linked.length ? ` (${linked.length})` : ''}</summary>
          {linked.map(({ id, payment }) => (
            <div className="row-actions" key={id}>
              <a href={`#operations/${id}`}>{payment ? `${formatDate(payment.occurredAt)} · ${formatMoney(payment.amount)} ₽` : 'Операция недоступна'}</a>
              <Button variant="ghost" disabled={busy} onClick={() => onLinks((item.operationIds ?? []).filter((other) => other !== id))}>
                Снять привязку
              </Button>
            </div>
          ))}
          <Select label="Расход OPEX" value={operationId} disabled={busy}
            onChange={(event) => setOperationId(event.target.value)}>
            <option value="">{available.length ? 'Выберите операцию' : 'Нет свободных операций'}</option>
            {available.map((payment) => (
              <option key={payment.operationId} value={payment.operationId}>
                {formatDate(payment.occurredAt)} · {payment.attribute} · {formatMoney(payment.amount)} ₽{payment.comment && ` · ${payment.comment}`}
              </option>
            ))}
          </Select>
          <Button disabled={busy || !available.some((payment) => payment.operationId === operationId)} onClick={() => {
            onLinks([...(item.operationIds ?? []), operationId]);
            setOperationId('');
          }}>Привязать</Button>
          {item.paid > 0 && <small>Сумма операции заменит ручное значение «Учтено».</small>}
        </details>
      </td>
      <td className="num">{formatMoney(item.amount)}</td>
      <td className="num">
        {linked.length ? formatMoney(paidAmount) :
          <NumberField aria-label={`Учтено по статье ${name}`} value={paid} maxDigits={9} onValueChange={setPaid} />}
      </td>
      <td className="num">{formatMoney(remaining)}</td>
      <td><div className="row-actions">
        {linked.length === 0 && (
          <Button disabled={busy || Number(paid) === item.paid || Number(paid) > item.amount}
            onClick={() => onPaid(Number(paid))}>Сохранить</Button>
        )}
        <Button variant="ghost" disabled={busy} onClick={onRemove}>Убрать</Button>
      </div></td>
    </tr>
  );
}
