import { useState } from 'react';
import { shiftsApi } from '../../api/shifts';
import { useCall, useLoad } from '../../api/hooks';
import { Button, Panel } from '../../components/ui/primitives';
import { formatDateTime, formatMoney, formatSigned, signClass } from '../../lib/format';
import { OperationDetails } from '../operations/Operations';

const PAGE_SIZE = 50;
const percent = new Intl.NumberFormat('ru-RU', { style: 'percent', maximumFractionDigits: 1 });

type Shift = Awaited<ReturnType<typeof shiftsApi.shifts>>['items'][number];

function sourceRevenue(amount: number, total: number) {
  return `${formatMoney(amount)} ₽${total > 0 ? ` · ${percent.format(amount / total)}` : ''}`;
}

export default function Shifts({ selectedId, selectedOffset }: { selectedId?: string; selectedOffset: number }) {
  const [listOffset, setOffset] = useState(selectedOffset);
  const offset = selectedId ? selectedOffset : listOffset;
  const { data: page, loading, reload } = useLoad(
    async () => ({ offset, result: await shiftsApi.shifts(offset) }),
    [offset],
  );
  const data = page?.offset === offset ? page.result : null;
  const selected = data?.items.find((shift) => shift.operationId === selectedId);

  return (
    <div className={selectedId ? 'shift-workspace shift-workspace-selected' : 'shift-workspace'}>
      <section className="shift-index" aria-label="Закрытые смены">
        {loading ? <p className="muted">Загружаю смены…</p> : !data ? (
          <Button onClick={reload}>Повторить загрузку</Button>
        ) : data.items.length === 0 ? (
          <p className="muted">Закрытых смен нет.</p>
        ) : (
          <ul className="shift-list">
            {data.items.map((shift) => (
              <li key={shift.operationId}>
                <a href={`#shifts/${shift.operationId}/${offset}`} aria-current={selectedId === shift.operationId ? 'true' : undefined}>
                  <strong>{formatDateTime(shift.closedAt)}</strong>
                  <span>{formatMoney(shift.revenue)} ₽</span>
                  <small>{shift.isCancelled ? 'Отменена' : shift.telegram.some((message) => message.status === 'Failed') ? 'Ошибка Telegram' : 'Закрыта'}</small>
                  <dl className="shift-source-revenue">
                    <div>
                      <dt>МойСклад</dt>
                      <dd>{sourceRevenue(shift.skladRevenue, shift.skladRevenue + shift.langameRevenue)}</dd>
                    </div>
                    <div>
                      <dt>LanGame</dt>
                      <dd>{sourceRevenue(shift.langameRevenue, shift.skladRevenue + shift.langameRevenue)}</dd>
                    </div>
                  </dl>
                </a>
              </li>
            ))}
          </ul>
        )}
        {!selectedId && (offset > 0 || data?.hasMore) && (
          <div className="toolbar shift-pagination">
            <Button disabled={loading || offset === 0} onClick={() => setOffset(offset - PAGE_SIZE)}>Новее</Button>
            <Button disabled={loading || !data?.hasMore} onClick={() => setOffset(offset + PAGE_SIZE)}>Старее</Button>
          </div>
        )}
      </section>
      {selectedId && (
        <div className="shift-record" key={selectedId}>
          <a className="console-back" href="#shifts">Все смены</a>
          {selected && <ShiftSummary shift={selected} onChanged={reload} />}
          <Panel>
            <OperationDetails id={selectedId} onChanged={() => {
              reload();
              window.location.hash = 'shifts';
            }} />
          </Panel>
        </div>
      )}
    </div>
  );
}

function ShiftSummary({ shift, onChanged }: { shift: Shift; onChanged: () => void }) {
  const call = useCall();
  const [retrying, setRetrying] = useState(false);
  const programTotal = shift.skladRevenue + shift.langameRevenue;
  const canRetry = !shift.isCancelled && shift.telegram.some((message) =>
    message.status === 'Failed' ||
    (message.status === 'Pending' && message.error && !message.error.startsWith('Telegram 429:')),
  );

  async function retryTelegram() {
    setRetrying(true);
    try {
      if (await call(shiftsApi.retryShiftTelegram(shift.operationId))) onChanged();
    } finally {
      setRetrying(false);
    }
  }

  return (
    <Panel title={formatDateTime(shift.closedAt)}>
      <dl className="shift-totals">
        <div><dt>Выручка по факту</dt><dd>{formatMoney(shift.revenue)} ₽</dd></div>
        <div><dt>Размен</dt><dd>{formatMoney(shift.cashFloat)} ₽</dd></div>
        <div><dt>МойСклад</dt><dd>{sourceRevenue(shift.skladRevenue, programTotal)}</dd></div>
        <div><dt>LanGame</dt><dd>{sourceRevenue(shift.langameRevenue, programTotal)}</dd></div>
        <div><dt>Расхождение кассы</dt><dd className={signClass(shift.cashDiscrepancy)}>{formatSigned(shift.cashDiscrepancy)}</dd></div>
        <div><dt>Расхождение сейфа</dt><dd className={signClass(shift.safeDiscrepancy)}>{formatSigned(shift.safeDiscrepancy)}</dd></div>
      </dl>
      <h4>Отправка отчёта в Telegram</h4>
      {shift.telegram.length === 0 ? <p className="muted">Нет в очереди.</p> : (
        <ul className="shift-messages">
          {shift.telegram.map((message, index) => (
            <li key={index}>
              {message.status === 'Sent' ? 'Отправлено' : message.status === 'Failed' ? 'Ошибка отправки' : 'В очереди'}
              {message.error && <div className="muted">{message.error}</div>}
            </li>
          ))}
        </ul>
      )}
      {canRetry && (
        <Button disabled={retrying} onClick={() => void retryTelegram()}>
          {retrying ? 'Ставлю в очередь…' : 'Переотправить отчёт'}
        </Button>
      )}
    </Panel>
  );
}
