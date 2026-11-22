import { formatDateTime, formatMoney } from '../../lib/format';
import { useOverview } from './useOverview';
import './overview.css';

export default function Overview() {
  const { balance, shifts, tasks, balances, pendingMessages, recentShifts } = useOverview();

  return (
    <div className="overview-workbench">
      {balance.data && (
        <section className="overview-accounts" aria-labelledby="overview-balances">
          <h2 id="overview-balances">Деньги клуба</h2>
          <dl className="overview-balance-grid">
            {balances.map(({ label, amount }) => (
              <div key={label}><dt>{label}</dt><dd>{formatMoney(amount)} ₽</dd></div>
            ))}
          </dl>
        </section>
      )}
      <section aria-labelledby="overview-inbox" className="overview-inbox">
        <h2 id="overview-inbox">Входящие задачи</h2>
        {balance.data ? (
          tasks.length ? (
            <ul>
              {tasks.map(({ href, label, count }) => (
                <li key={href}><a href={href}><span>{label}</span><strong>{count}</strong></a></li>
              ))}
            </ul>
          ) : <p>Нет зачислений к подтверждению и ошибок доставки.</p>
        ) : balance.loading ? <p role="status">Проверяю задачи…</p> : (
          <button type="button" onClick={balance.reload}>Повторить загрузку задач и остатков</button>
        )}
        {!!pendingMessages && <p>Сообщений в очереди Telegram: {pendingMessages}</p>}
      </section>
      <section className="overview-recent" aria-labelledby="overview-shifts">
        <h2 id="overview-shifts">Недавние смены</h2>
        {shifts.data ? (
          recentShifts.length ? (
            <ul>
              {recentShifts.map((shift) => (
                <li key={shift.operationId}>
                  <a href={`#shifts/${shift.operationId}`}>
                    <span>{formatDateTime(shift.closedAt)}{shift.isCancelled && <small>Отменена</small>}</span>
                    <strong>{formatMoney(shift.revenue)} ₽</strong>
                  </a>
                </li>
              ))}
            </ul>
          ) : <p>Закрытых смен пока нет.</p>
        ) : shifts.loading ? <p role="status">Загружаю смены…</p> : (
          <button type="button" onClick={shifts.reload}>Повторить загрузку смен</button>
        )}
        <a className="overview-all-shifts" href="#shifts">Журнал смен</a>
      </section>

    </div>
  );
}
