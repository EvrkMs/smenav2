import { useState } from 'react';
import type { Category } from '../../api/contracts';
import { bankApi } from '../../api/bank';
import { configurationApi } from '../../api/configuration';
import { dashboardApi } from '../../api/dashboard';
import { useCall, useLoad, useRequestKey } from '../../api/hooks';
import { Button, Checkbox, NumberField, Panel, Select, TextField } from '../../components/ui/primitives';
import { useConfirm } from '../../components/ui/ConfirmDialog';
import { useToast } from '../../components/ui/Toast';
import { formatMoney, parseIntSafe } from '../../lib/format';
import Receipts from './Receipts';

/** Остатки, зачисления и движения по банку. */
export default function Money() {
  const [activity, setActivity] = useState<'receipts' | 'income' | 'expense'>('receipts');
  const categories = useLoad(() => configurationApi.categories(), []);
  const { data: balances, loading, reload } = useLoad(() => dashboardApi.overview(), []);

  return (
    <div className="page-wide">
      <Panel title="Банковские остатки">
        {balances ? (
          <div className="stat-grid">
            <div className="stat">
              <div className="stat-label">Подтверждённый остаток</div>
              <div className="stat-value">{formatMoney(balances.bankConfirmed)} ₽</div>
            </div>
            <div className="stat">
              <div className="stat-label">В пути в банк</div>
              <div className="stat-value">{formatMoney(balances.bankInTransit)} ₽</div>
            </div>
          </div>
        ) : loading ? <p className="muted">Загружаю остатки…</p> : (
          <>
            <p>Не удалось загрузить остатки.</p>
            <Button onClick={reload}>Повторить</Button>
          </>
        )}
      </Panel>
      <section aria-label="Действия по банку">
        <div className="toolbar">
          <Button aria-pressed={activity === 'receipts'} variant={activity === 'receipts' ? 'primary' : 'ghost'} onClick={() => setActivity('receipts')}>
            Зачисления{balances ? ` (${balances.pendingReceipts})` : ''}
          </Button>
          <Button aria-pressed={activity === 'income'} variant={activity === 'income' ? 'primary' : 'ghost'} onClick={() => setActivity('income')}>
            Записать приход
          </Button>
          <Button aria-pressed={activity === 'expense'} variant={activity === 'expense' ? 'primary' : 'ghost'} onClick={() => setActivity('expense')}>
            Записать расход
          </Button>
        </div>
        <div hidden={activity !== 'receipts'}><Receipts onConfirmed={reload} /></div>
        <div className="bank-entry" hidden={activity !== 'income'}>
          <BankMove direction="income" categories={categories.data ?? []} onDone={reload} />
        </div>
        <div className="bank-entry" hidden={activity !== 'expense'}>
          <BankMove direction="expense" categories={categories.data ?? []} onDone={reload} />
        </div>
      </section>
    </div>
  );
}

function BankMove({ direction, categories, onDone }: {
  direction: 'income' | 'expense';
  categories: Category[];
  onDone: () => void;
}) {
  const call = useCall();
  const toast = useToast();
  const confirm = useConfirm();
  const [attributeId, setAttributeId] = useState('');
  const [transfer, setTransfer] = useState(false);
  const [amount, setAmount] = useState('');
  const [comment, setComment] = useState('');
  const [busy, setBusy] = useState(false);

  const kind = direction === 'income' ? 'Revenue' : 'Expense';
  const options = categories.filter((c) => c.kind === kind && c.canAssign);
  const opex = options.filter((category) => category.isOpex);
  const attribute = options.find((c) => String(c.id) === attributeId);
  const title = direction === 'income' ? 'Приход на банк' : 'Расход с банка';
  const transferLabel = direction === 'income' ? 'Перевод из сейфа в банк' : 'Перевод из банка в сейф';

  const request = { attributeId: transfer ? null : attribute?.id ?? null, transfer,
    amount: parseIntSafe(amount), comment: comment.trim() || null };
  const [key, renew] = useRequestKey({ direction, ...request });

  const submit = async () => {
    if (request.amount <= 0) return toast('error', 'Введите сумму больше нуля.');

    const ok = await confirm({
      title,
      message: `${formatMoney(request.amount)} ₽ — ${transfer ? transferLabel : attribute?.name ?? 'Остальное'}` +
        (request.comment ? `\n${request.comment}` : ''),
      danger: direction === 'expense',
    });
    if (!ok) return;

    setBusy(true);
    const result = await call(bankApi.bankMove(direction, request, key));
    setBusy(false);
    if (result) {
      toast('success', 'Проведено.');
      setAmount('');
      setComment('');
      setAttributeId('');
      setTransfer(false);
      renew();
      onDone();
    }
  };

  return (
    <Panel title={title}>
      <Checkbox label={transferLabel} checked={transfer} onChange={setTransfer} />
      {!transfer && (
          <Select label="Атрибут" value={attributeId} onChange={(e) => setAttributeId(e.target.value)}>
            <option value="">Остальное</option>
            {opex.length > 0 && (
              <optgroup label="Операционка (OPEX)">
                {opex.map((category) => <option key={category.id} value={category.id}>{category.name}</option>)}
              </optgroup>
            )}
            {options.filter((category) => !category.isOpex).map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </Select>
      )}
      <NumberField label="Сумма, ₽" value={amount} maxDigits={8} onValueChange={setAmount} />
      <TextField label="Комментарий (необязательно)" value={comment} onChange={(e) => setComment(e.target.value)} />
      <Button variant={direction === 'expense' ? 'danger' : 'primary'} disabled={busy} onClick={submit}>
        {busy ? 'Провожу…' : 'Провести'}
      </Button>
    </Panel>
  );
}
