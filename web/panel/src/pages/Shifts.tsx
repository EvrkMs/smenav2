import { useState } from 'react';
import { api } from '../api/client';
import { useCall, useLoad } from '../api/hooks';
import { Button, Panel } from '../components/ui/primitives';
import { formatDateTime, formatMoney, formatSigned, signClass } from '../lib/format';
import { OperationDrawer } from './Operations';

const PAGE_SIZE = 50;
const percent = new Intl.NumberFormat('ru-RU', { style: 'percent', maximumFractionDigits: 1 });

function ProgramRevenue({ amount, total }: { amount: number; total: number }) {
  return (
    <>
      {formatMoney(amount)}
      <div className="muted">{total > 0 ? percent.format(amount / total) : '—'}</div>
    </>
  );
}

export default function Shifts() {
  const call = useCall();
  const [retrying, setRetrying] = useState<string | null>(null);
  const [offset, setOffset] = useState(0);
  const [openId, setOpenId] = useState<string | null>(null);
  const { data: page, loading, reload } = useLoad(
    async () => ({ offset, result: await api.shifts(offset) }),
    [offset],
  );
  const data = page?.offset === offset ? page.result : null;

  async function retryTelegram(id: string) {
    setRetrying(id);
    try {
      if (await call(api.retryShiftTelegram(id))) reload();
    } finally {
      setRetrying(null);
    }
  }

  return (
    <Panel title="Смены">
      {loading ? <p className="muted">Загружаю…</p> : !data ? (
        <Button onClick={reload}>Повторить загрузку</Button>
      ) : data.items.length === 0 ? (
        <p className="muted">Закрытых смен нет.</p>
      ) : (
        <div className="table-scroll">
          <table className="table">
            <thead>
              <tr>
                <th>Закрыта</th>
                <th className="num">Выручка по факту</th>
                <th className="num">МойСклад</th>
                <th className="num">LanGame</th>
                <th className="num">Расхождение кассы</th>
                <th className="num">Расхождение сейфа</th>
                <th>Статус</th>
                <th>Telegram</th>
              </tr>
            </thead>
            <tbody>
              {data.items.map((shift) => (
                <tr key={shift.operationId} className={shift.isCancelled ? 'dimmed' : undefined}>
                  <td>
                    <Button variant="ghost" onClick={() => setOpenId(shift.operationId)}>
                      {formatDateTime(shift.closedAt)}
                    </Button>
                  </td>
                  <td className="num">
                    {formatMoney(shift.revenue)}
                    <div className="muted">Размен {formatMoney(shift.cashFloat)}</div>
                  </td>
                  <td className="num">
                    <ProgramRevenue amount={shift.skladRevenue} total={shift.skladRevenue + shift.langameRevenue} />
                  </td>
                  <td className="num">
                    <ProgramRevenue amount={shift.langameRevenue} total={shift.skladRevenue + shift.langameRevenue} />
                  </td>
                  <td className={`num ${signClass(shift.cashDiscrepancy)}`}>{formatSigned(shift.cashDiscrepancy)}</td>
                  <td className={`num ${signClass(shift.safeDiscrepancy)}`}>{formatSigned(shift.safeDiscrepancy)}</td>
                  <td>{shift.isCancelled ? 'Отменена' : 'Закрыта'}</td>
                  <td>
                    {shift.telegram.length === 0 ? 'Нет в очереди' : shift.telegram.map((message, index) => (
                      <div key={index}>
                        {message.status === 'Sent' ? 'Отправлено' :
                          message.status === 'Failed' ? 'Ошибка отправки' : 'В очереди'}
                        {message.error && <div className="muted">{message.error}</div>}
                      </div>
                    ))}
                    {!shift.isCancelled && shift.telegram.some((message) => message.status === 'Failed' ||
                      (message.status === 'Pending' && message.error && !message.error.startsWith('Telegram 429:'))) && (
                      <Button disabled={retrying !== null} onClick={() => void retryTelegram(shift.operationId)}>
                        {retrying === shift.operationId ? 'Ставлю в очередь…' : 'Переотправить'}
                      </Button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {(offset > 0 || data?.hasMore) && (
        <div className="toolbar">
          <Button disabled={loading || offset === 0} onClick={() => setOffset(offset - PAGE_SIZE)}>Новее</Button>
          <Button disabled={loading || !data?.hasMore} onClick={() => setOffset(offset + PAGE_SIZE)}>Старее</Button>
        </div>
      )}
      {openId && (
        <OperationDrawer
          id={openId}
          onClose={() => setOpenId(null)}
          onChanged={() => {
            setOpenId(null);
            reload();
          }}
        />
      )}
    </Panel>
  );
}
