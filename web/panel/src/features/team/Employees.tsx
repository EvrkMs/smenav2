import { PayoutForm, AdjustForm, EditForm, AddForm } from './EmployeeForms';
import { useState } from 'react';
import { teamApi } from '../../api/team';
import { useLoad } from '../../api/hooks';
import { Button, Panel, TextField } from '../../components/ui/primitives';
import { formatMoney } from '../../lib/format';

const actions = { payout: 'Выплата', bonus: 'Премия', fine: 'Штраф', edit: 'Профиль' } as const;
type Action = keyof typeof actions;

export default function Employees() {
  const { data, loading, reload } = useLoad(teamApi.employees, []);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [action, setAction] = useState<Action>('payout');
  const [query, setQuery] = useState('');
  const [adding, setAdding] = useState(false);
  const employee = data?.find((item) => item.id === selectedId);
  const employees = data?.filter((item) => item.name.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()));

  return (
    <div className="directory-layout">
      <Panel title="Состав команды">
        <TextField label="Поиск по имени" type="search" value={query} onChange={(event) => setQuery(event.target.value)} />
        <Button onClick={() => { setAdding(true); setSelectedId(null); }}>Добавить сотрудника</Button>
        {!data && (loading ? <p>Загружаю…</p> : <Button onClick={reload}>Повторить загрузку</Button>)}
        {employees?.length === 0 && <p className="muted">Сотрудников не найдено.</p>}
        <div className="directory-list">
          {employees?.map((item) => (
            <button type="button" key={item.id} aria-pressed={item.id === selectedId} onClick={() => {
              setSelectedId(item.id);
              setAction('payout');
              setAdding(false);
            }}>
              <span>{item.name}{!item.isActive && <small>Отключён</small>}</span>
              <strong>{formatMoney(item.balance)} ₽</strong>
            </button>
          ))}
        </div>
      </Panel>
      {adding ? <AddForm onDone={() => { reload(); setAdding(false); }} /> : employee ? (
        <div className="grid min-w-0 gap-3" key={employee.id}>
          <Panel title={employee.name}>
            <dl className="detail-grid">
              <div><dt>Баланс</dt><dd>{formatMoney(employee.balance)} ₽</dd></div>
              <div><dt>Ставка</dt><dd>{formatMoney(employee.hourlyRate)} ₽/ч</dd></div>
              <div><dt>Telegram</dt><dd>{employee.telegramId}{employee.telegramUsername && ` · @${employee.telegramUsername}`}</dd></div>
              {employee.salaryThreadId !== null && <div><dt>Тема выплат</dt><dd>{employee.salaryThreadId}</dd></div>}
            </dl>
            <div className="flex flex-wrap gap-2">
              {(Object.keys(actions) as Action[]).map((key) => (
                <Button key={key} variant={key === action ? 'primary' : 'ghost'} aria-pressed={key === action} onClick={() => setAction(key)}>{actions[key]}</Button>
              ))}
            </div>
          </Panel>
          {action === 'payout' && <PayoutForm employee={employee} onDone={reload} />}
          {(action === 'bonus' || action === 'fine') && <AdjustForm key={action} employee={employee} kind={action} onDone={reload} />}
          {action === 'edit' && <EditForm employee={employee} onDone={reload} />}
        </div>
      ) : <p className="muted">Выберите сотрудника для просмотра выплат и профиля.</p>}
    </div>
  );
}
