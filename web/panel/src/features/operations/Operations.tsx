import { useState } from 'react';
import type { OperationDetail } from '../../api/contracts';
import { ledgerApi } from '../../api/ledger';
import { useCall, useLoad } from '../../api/hooks';
import { Button, Panel, Select, TextField } from '../../components/ui/primitives';
import { useToast } from '../../components/ui/Toast';
import { formatDateTime, formatMoney, formatSigned, signClass } from '../../lib/format';

/** Сервер отдаёт не больше 200 операций за раз; грузим порциями. */
const PAGE_STEP = 50;
const MAX_TAKE = 200;

const typeOptions = [
  ['', 'Все'],
  ['ShiftClose', 'Закрытие смены'],
  ['Payout', 'Выплата сотруднику'],
  ['SafeIncome', 'Приход в сейф'],
  ['SafeExpense', 'Расход из сейфа'],
  ['BankIncome', 'Приход в банк'],
  ['BankExpense', 'Расход с банка'],
  ['BankReceipt', 'Подтверждение зачисления'],
  ['Inventory', 'Инвентаризация'],
  ['Fine', 'Штраф'],
  ['Bonus', 'Премия'],
  ['Opening', 'Стартовые остатки'],
] as const;

/** Журнал операций: что происходило с деньгами, с возможностью отмены. */
export default function Operations({ selectedId }: { selectedId?: string }) {
  const [type, setType] = useState('');
  const [status, setStatus] = useState<'all' | 'active' | 'cancelled'>('all');
  const [take, setTake] = useState(PAGE_STEP);

  const { data, loading, reload } = useLoad(
    () =>
      ledgerApi.operations({
        type: type || undefined,
        cancelled: status === 'all' ? undefined : status === 'cancelled',
        take,
      }),
    [type, status, take],
  );

  const changeType = (value: string) => {
    setType(value);
    setTake(PAGE_STEP);
  };

  const changeStatus = (value: typeof status) => {
    setStatus(value);
    setTake(PAGE_STEP);
  };

  return (
    <div className={selectedId ? 'shift-workspace shift-workspace-selected' : 'shift-workspace'}>
      <div className="operation-index">
        <Panel title="Журнал">
          <div className="toolbar">
            <Select label="Тип" value={type} onChange={(e) => changeType(e.target.value)}>
              {typeOptions.map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </Select>
            <Select label="Состояние" value={status} onChange={(e) => changeStatus(e.target.value as typeof status)}>
              <option value="all">Все</option>
              <option value="active">Действующие</option>
              <option value="cancelled">Отменённые</option>
            </Select>
          </div>

          {!data ? (
            loading ? <p className="muted">Загружаю…</p> : <Button onClick={reload}>Повторить загрузку</Button>
          ) : data.length === 0 ? (
            <p className="muted">Операций нет.</p>
          ) : (
            <>
              <ul className="operation-ledger">
                {data.map((operation) => {
                  const line = operation.lines.length === 1 ? operation.lines[0] : null;
                  return (
                    <li key={operation.id}>
                      <a href={`#operations/${operation.id}`} aria-current={selectedId === operation.id ? 'true' : undefined}>
                        <div>
                          <strong>{operation.typeName}</strong>
                          <div>{[line?.note ?? `${operation.lines.length} движений`, operation.comment].filter(Boolean).join(' · ')}</div>
                          <small>{formatDateTime(operation.occurredAt)} · {operation.actorName}</small>
                        </div>
                        <div className="operation-ledger-value">
                          {line && <strong>{formatMoney(line.amount)} ₽</strong>}
                          {operation.isCancelled && <small>Отменена</small>}
                        </div>
                      </a>
                    </li>
                  );
                })}
              </ul>
              {data.length === take && take < MAX_TAKE && (
                <Button
                  className="btn-small"
                  disabled={loading}
                  onClick={() => setTake((value) => Math.min(value + PAGE_STEP, MAX_TAKE))}
                >
                  {loading ? 'Загружаю…' : 'Показать ещё'}
                </Button>
              )}
            </>
          )}

        </Panel>
      </div>
      {selectedId && (
        <div className="shift-record">
          <a className="console-back" href="#operations">К списку операций</a>
          <Panel>
            <OperationDetails key={selectedId} id={selectedId} onChanged={() => {
              reload();
              window.location.hash = 'operations';
            }} />
          </Panel>
        </div>
      )}
    </div>
  );
}

export function OperationDrawer({ id, onClose, onChanged }: { id: string; onClose: () => void; onChanged: () => void }) {
  return (
    <div className="detail-backdrop" onClick={onClose}>
      <div className="detail-drawer" onClick={(event) => event.stopPropagation()}>
        <OperationDetails id={id} onClose={onClose} onChanged={onChanged} />
      </div>
    </div>
  );
}

export function OperationDetails({ id, onClose, onChanged }: { id: string; onClose?: () => void; onChanged: () => void }) {
  const call = useCall();
  const toast = useToast();
  const { data, loading, reload } = useLoad(() => ledgerApi.operation(id), [id]);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);

  const cancel = async () => {
    if (!reason.trim()) return toast('error', 'Укажите причину отмены.');
    setBusy(true);
    const result = await call(ledgerApi.cancelOperation(id, reason).then(() => true));
    setBusy(false);
    if (result) {
      toast('success', 'Операция отменена.');
      onChanged();
    }
  };

  return (
    <>
        <div className="detail-drawer-header">
          <h3>{data?.typeName ?? 'Подробности'}</h3>
          {onClose && <Button type="button" variant="ghost" className="detail-drawer-close" aria-label="Закрыть" onClick={onClose}>
            <span aria-hidden="true">×</span>
          </Button>}
        </div>
        {!data ? (
          loading ? <p className="muted">Загружаю…</p> : <Button onClick={reload}>Повторить загрузку</Button>
        ) : (
          <>
            <p className="muted">
              {formatDateTime(data.occurredAt)} · {data.actorName}
              {data.comment && ` · ${data.comment}`}
            </p>

            {data.cancelledAt && (
              <p className="value-negative">
                Отменена {formatDateTime(data.cancelledAt)} ({data.cancelledBy}): {data.cancelReason}
              </p>
            )}

            {data.shift && <ShiftBlock shift={data.shift} />}

            <p className="section-title">Движения по счетам</p>
            <div className="table-scroll">
              <table className="table">
                <tbody>
                  {data.transactions.map((t, i) => (
                    <tr key={i}>
                      <td>
                        {t.note}
                        {t.entries.map((e, j) => (
                          <div key={j} className="muted">
                            {e.account} {e.direction > 0 ? '+' : '−'}
                            {e.category && ` · ${e.category}`}
                          </div>
                        ))}
                      </td>
                      <td className="num">{formatMoney(t.amount)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {!data.cancelledAt && (
              <>
                {data.expenseCategory && (
                  <ExpenseCategoryEditor id={id} category={data.expenseCategory} onChanged={onChanged} />
                )}
                <p className="section-title">Отмена</p>
                <TextField label="Причина отмены" value={reason} onChange={(e) => setReason(e.target.value)} />
                <Button variant="danger" disabled={busy} onClick={cancel}>
                  {busy ? 'Отменяю…' : 'Отменить операцию'}
                </Button>
              </>
            )}
          </>
        )}
    </>
  );
}

function ExpenseCategoryEditor({ id, category, onChanged }: {
  id: string;
  category: NonNullable<OperationDetail['expenseCategory']>;
  onChanged: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const [categoryId, setCategoryId] = useState('');
  const [busy, setBusy] = useState(false);
  const call = useCall();
  const toast = useToast();
  const choices = category.choices.filter((choice) => choice.id !== category.currentCategoryId);

  const save = async () => {
    setBusy(true);
    const saved = await call(ledgerApi.changeExpenseCategory(id, Number(categoryId)).then(() => true));
    setBusy(false);
    if (saved) {
      toast('success', 'Категория изменена.');
      onChanged();
    }
  };

  if (choices.length === 0) return null;
  return (
    <>
      <p className="section-title">Редактирование</p>
      {editing ? (
        <div className="row-actions">
          <Select label="Новая категория" value={categoryId} disabled={busy} onChange={(event) => setCategoryId(event.target.value)}>
            <option value="">Выберите категорию</option>
            {choices.map((choice) => <option key={choice.id} value={choice.id}>{choice.name}</option>)}
          </Select>
          <Button disabled={busy || !categoryId} onClick={save}>Сохранить</Button>
          <Button variant="ghost" disabled={busy} onClick={() => {
            setCategoryId('');
            setEditing(false);
          }}>Закрыть</Button>
        </div>
      ) : (
        <Button variant="ghost" onClick={() => setEditing(true)}>Изменить категорию</Button>
      )}
    </>
  );
}

function ShiftBlock({ shift }: { shift: NonNullable<OperationDetail['shift']> }) {
  const programTotal = shift.skladCash + shift.skladNonCash + shift.langameCash + shift.langameNonCash;
  const revenue = shift.factCash - shift.cashFloat + shift.factNonCash;

  return (
    <>
      <p className="section-title">Смена</p>
      <dl className="preview-list">
        <div>
          <dt>Факт: наличные / безнал</dt>
          <dd className="tabular">
            {formatMoney(shift.factCash)} / {formatMoney(shift.factNonCash)}
          </dd>
        </div>
        <div>
          <dt>LanGame: наличные / безнал</dt>
          <dd className="tabular">
            {formatMoney(shift.langameCash)} / {formatMoney(shift.langameNonCash)}
          </dd>
        </div>
        <div>
          <dt>МойСклад: наличные / безнал</dt>
          <dd className="tabular">
            {formatMoney(shift.skladCash)} / {formatMoney(shift.skladNonCash)}
          </dd>
        </div>
        <div>
          <dt>По программам</dt>
          <dd className="tabular">{formatMoney(programTotal)}</dd>
        </div>
        <div className="preview-total">
          <dt>Выручка</dt>
          <dd className="tabular">{formatMoney(revenue)}</dd>
        </div>
        <div>
          <dt>Расхождение по кассе</dt>
          <dd className={`tabular ${signClass(shift.cashDiscrepancy)}`}>{formatSigned(shift.cashDiscrepancy)}</dd>
        </div>
        <div>
          <dt>Сейф: факт / по учёту</dt>
          <dd className="tabular">
            {formatMoney(shift.factSafe)} / {formatMoney(shift.expectedSafe)}
          </dd>
        </div>
        <div>
          <dt>Расхождение по сейфу</dt>
          <dd className={`tabular ${signClass(shift.safeDiscrepancy)}`}>{formatSigned(shift.safeDiscrepancy)}</dd>
        </div>
      </dl>
      {shift.shortageReason && <p className="muted">Причина недостачи: {shift.shortageReason}</p>}
      <div className="table-scroll">
        <table className="table">
          <thead>
            <tr>
              <th>Сотрудник</th>
              <th className="num">Часы</th>
              <th className="num">Ставка</th>
              <th className="num">Минус</th>
              <th className="num">К выплате</th>
            </tr>
          </thead>
          <tbody>
            {shift.employees.map((e, i) => (
              <tr key={i}>
                <td>{e.name}</td>
                <td className="num">{e.hours}</td>
                <td className="num">{e.hourlyRate}</td>
                <td className="num">{formatMoney(e.minus)}</td>
                <td className="num">{formatMoney(e.hours * e.hourlyRate - e.minus)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <p className="section-title">Фото ({shift.photos.length})</p>
      {shift.photos.length === 0 ? (
        <p className="muted">К смене фото не приложены.</p>
      ) : (
        <div className="photo-grid">
          {shift.photos.map((photo, i) => (
            // Снимок открывается в новой вкладке в полном размере; cookie панели уходит с запросом сама.
            <a key={photo.id} className="photo-card" href={ledgerApi.photoUrl(photo.id)} target="_blank" rel="noreferrer">
              <img src={ledgerApi.photoUrl(photo.id)} alt={`Фото ${i + 1}`} loading="lazy" />
              <span className={photo.isStale ? 'value-negative' : 'muted'}>
                {photo.pastedAtCashier
                  ? `Вставлено с кассы ${formatPhotoTime(photo.uploadedAt)}`
                  : photo.takenAt
                    ? `${photo.isStale ? 'Старый снимок: ' : 'Снято '}${formatPhotoTime(photo.takenAt)}`
                    : 'Нет времени съёмки'}
              </span>
            </a>
          ))}
        </div>
      )}
    </>
  );
}

const formatPhotoTime = (iso: string) =>
  new Date(iso).toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
