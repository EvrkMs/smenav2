import { useEffect, useState } from 'react';
import { getAttributes, safeExpense, safeIncome, type Category } from '../api/client';
import { useCall, useRequestKey } from '../api/hooks';
import { Button, Checkbox, NumberField, Panel, Select, TextField } from '../components/ui/primitives';
import { useConfirm } from '../components/ui/ConfirmDialog';
import { useToast } from '../components/ui/Toast';
import { setSafe, useSafe } from '../lib/appData';
import { formatMoney, parseIntSafe } from '../lib/format';

interface Props {
  direction: 'income' | 'expense';
}

const texts = {
  income: {
    title: 'Приход в сейф',
    amount: 'Сумма прихода, ₽',
    submit: 'Провести приход',
    done: 'Приход проведён.',
    confirm: (amount: string, category: string) => `Добавить ${amount} ₽ в сейф?\n${category}`,
  },
  expense: {
    title: 'Расход из сейфа',
    amount: 'Сумма расхода, ₽',
    submit: 'Провести расход',
    done: 'Расход проведён.',
    confirm: (amount: string, category: string) => `Взять ${amount} ₽ из сейфа?\n${category}`,
  },
} as const;

export default function SafeMove({ direction }: Props) {
  const toast = useToast();
  const confirm = useConfirm();
  const call = useCall();
  const safe = useSafe();
  const text = texts[direction];

  const [categories, setCategories] = useState<Category[]>([]);
  const [attributeId, setAttributeId] = useState('');
  const [transfer, setTransfer] = useState(false);
  const [amount, setAmount] = useState('');
  const [comment, setComment] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    let timer: number | undefined;

    const load = () => {
      getAttributes(direction === 'income' ? 'incomeAttribute' : 'expenseAttribute')
        .then((list) => {
          if (!cancelled) setCategories(list);
        })
        .catch(() => {
          if (!cancelled) timer = window.setTimeout(load, 5000);
        });
    };

    load();
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [direction]);

  const attribute = categories.find((c) => String(c.id) === attributeId);
  const value = parseIntSafe(amount);
  const transferLabel = direction === 'income' ? 'Перевод из банка в сейф' : 'Перевод из сейфа в банк';

  const request = { attributeId: transfer ? null : attribute?.id ?? null, transfer, amount: value, comment: comment.trim() || null };
  const [requestKey, renewRequestKey] = useRequestKey({ direction, ...request });

  const handleSubmit = async () => {
    if (value <= 0) return toast('error', 'Введите сумму больше нуля.');

    const ok = await confirm({
      title: text.title,
      message: text.confirm(formatMoney(value), transfer ? transferLabel : attribute?.name ?? 'Остальное') +
        (request.comment ? `\n${request.comment}` : ''),
      danger: direction === 'expense',
      confirmLabel: text.submit,
    });
    if (!ok) return;

    setBusy(true);
    const send = direction === 'income' ? safeIncome : safeExpense;
    const result = await call(send(request, requestKey));
    setBusy(false);
    if (!result) return;

    toast('success', text.done);
    setSafe(result.safeBalance);
    setAmount('');
    setComment('');
    setAttributeId('');
    setTransfer(false);
    renewRequestKey();
  };

  const opex = categories.filter((category) => category.isOpex);

  return (
    <div className="screen-grid screen-grid-single">
      <Panel title={text.title}>
        <p className="muted tabular hint" style={{ marginTop: -8 }}>
          Сейчас в сейфе: {safe === null ? '—' : formatMoney(safe)} ₽
        </p>

        <Checkbox label={transferLabel} checked={transfer} onChange={setTransfer} />
        {!transfer && <Select label="Атрибут" value={attributeId} onChange={(e) => setAttributeId(e.target.value)}>
          <option value="">Остальное</option>
          {opex.length > 0 && (
            <optgroup label="Операционка (OPEX)">
              {opex.map((category) => <option key={category.id} value={category.id}>{category.name}</option>)}
            </optgroup>
          )}
          {categories.filter((category) => !category.isOpex).map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </Select>}

        <NumberField label={text.amount} value={amount} maxDigits={6} onValueChange={setAmount} />
        <TextField
          label="Комментарий (необязательно)"
          value={comment}
          onChange={(e) => setComment(e.target.value)}
        />

        <Button variant={direction === 'expense' ? 'danger' : 'primary'} disabled={busy} onClick={handleSubmit}>
          {busy ? 'Провожу…' : text.submit}
        </Button>
      </Panel>
    </div>
  );
}
