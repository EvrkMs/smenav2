import { useState } from 'react';
import type { Receipt } from '../../api/contracts';
import { bankApi } from '../../api/bank';
import { useCall, useLoad } from '../../api/hooks';
import { Button, Checkbox, NumberField, Panel, TextField } from '../../components/ui/primitives';
import { useConfirm } from '../../components/ui/ConfirmDialog';
import { useToast } from '../../components/ui/Toast';
import { formatDate, formatDateTime, formatMoney, parseIntSafe } from '../../lib/format';

/**
 * Зачисления в банк: безнал смен и инкассации. Деньги считаются «в пути», пока
 * root не сверит их с выпиской и не введёт, сколько реально пришло.
 */
export default function Receipts({ onConfirmed }: { onConfirmed: () => void }) {
  const [showAll, setShowAll] = useState(false);
  const { data, loading, reload } = useLoad(() => bankApi.receipts(!showAll), [showAll]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const selected = data?.find((item) => item.id === selectedId);
  const refresh = () => {
    reload();
    onConfirmed();
  };

  return (
    <Panel title="Зачисления в банк">
      <div className="toolbar">
        <Checkbox label="Показывать подтверждённые" checked={showAll} onChange={setShowAll} />
      </div>

      {!data ? (
        loading ? <p>Загружаю…</p> : <Button onClick={reload}>Повторить загрузку</Button>
      ) : data.length === 0 ? (
        <p className="muted">{showAll ? 'Зачислений нет.' : 'Ничего не ждёт подтверждения.'}</p>
      ) : (
        <div className="directory-layout">
          <div className="directory-list">
            {data.map((item) => (
              <button key={item.id} type="button" aria-pressed={item.id === selectedId} onClick={() => setSelectedId(item.id)}>
                <span>{item.channel}<small>{formatDateTime(item.sentAt)}</small></span>
                <span>{formatMoney(item.amount)} ₽<small>{item.confirmedAt ? 'Подтверждено' : item.isDue ? 'Пора сверить' : 'В пути'}</small></span>
              </button>
            ))}
          </div>
          {selected ? <ReceiptDetails key={selected.id} receipt={selected} onChanged={refresh} /> :
            <p className="muted">Выберите зачисление для сверки с выпиской.</p>}
        </div>
      )}
    </Panel>
  );
}

function ReceiptDetails({ receipt, onChanged }: { receipt: Receipt; onChanged: () => void }) {
  const call = useCall();
  const toast = useToast();
  const confirm = useConfirm();
  const [amount, setAmount] = useState(String(receipt.expectedAmount ?? receipt.amount));
  const [today] = useState(() => new Intl.DateTimeFormat('sv-SE').format(new Date()));
  const [creditedDate, setCreditedDate] = useState('');
  const [busy, setBusy] = useState(false);

  const confirmReceipt = async () => {
    const value = parseIntSafe(amount, -1);
    if (value < 0 || amount === '') return toast('error', 'Введите зачисленную сумму.');
    if (!creditedDate) return toast('error', 'Укажите дату зачисления по выписке.');
    const creditedAt = new Date(`${creditedDate}T00:00:00`).toISOString();

    const fee = receipt.amount - value;
    const ok = await confirm({
      title: 'Подтверждение зачисления',
      message:
        `Зачислено ${formatMoney(value)} ₽ · ${formatDate(creditedAt)}. Отправлено ${formatMoney(receipt.amount)} ₽.` +
        (fee > 0 ? `\nКомиссия ${formatMoney(fee)} ₽ уйдёт в расходы.` : '\nБез комиссии.'),
    });
    if (!ok) return;

    setBusy(true);
    const result = await call(bankApi.confirmReceipt(receipt.id, value, creditedAt));
    setBusy(false);
    if (result) {
      toast('success', result.fee > 0 ? `Зачислено. Комиссия ${formatMoney(result.fee)} ₽.` : 'Зачислено без комиссии.');
      onChanged();
    }
  };

  const unconfirm = async () => {
    const ok = await confirm({
      title: 'Отмена подтверждения',
      message: 'Деньги снова будут считаться «в пути», комиссия (если была) отменится.',
      danger: true,
      confirmLabel: 'Отменить подтверждение',
    });
    if (!ok) return;

    setBusy(true);
    const result = await call(bankApi.unconfirmReceipt(receipt.id).then(() => true));
    setBusy(false);
    if (result) onChanged();
  };

  return (
    <div className="entry-sheet">
      <h3>{receipt.channel}</h3>
      <p className="muted">{formatDateTime(receipt.sentAt)}{receipt.note && ` · ${receipt.note}`}</p>
      <dl className="detail-grid">
        <div><dt>Отправлено</dt><dd>{formatMoney(receipt.amount)} ₽</dd></div>
        <div><dt>Ожидается</dt><dd>{formatDate(receipt.expectedAt)}</dd></div>
        <div><dt>По расчёту</dt><dd>{receipt.expectedAmount === null ? '—' : `${formatMoney(receipt.expectedAmount)} ₽`}</dd></div>
      </dl>
        {receipt.confirmedAt ? (
          <div className="flex flex-wrap items-end gap-3">
            <div className="tabular">
              {formatMoney(receipt.confirmedAmount ?? 0)} ₽
              <div>Зачислено: {formatDate(receipt.creditedAt)}</div>
              <div className="muted">Подтверждено: {formatDate(receipt.confirmedAt)}</div>
            </div>
            <Button variant="ghost" className="btn-small" disabled={busy} onClick={unconfirm}>
              Отменить
            </Button>
          </div>
        ) : (
          <div className="flex flex-wrap items-end gap-3">
            <div style={{ width: 120 }}>
              <NumberField value={amount} maxDigits={8} onValueChange={setAmount} label="Зачислено, ₽" />
            </div>
            <TextField
              label="Дата по выписке"
              type="date"
              value={creditedDate}
              max={today}
              onChange={(event) => setCreditedDate(event.target.value)}
            />
            <Button className="btn-small" disabled={busy} onClick={confirmReceipt}>
              Зачислено
            </Button>
          </div>
        )}

    </div>
  );
}
