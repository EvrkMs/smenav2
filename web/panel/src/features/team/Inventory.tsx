import { useState } from 'react';
import { teamApi } from '../../api/team';
import { useCall, useLoad, useRequestKey } from '../../api/hooks';
import { Button, Checkbox, NumberField, Panel, TextField } from '../../components/ui/primitives';
import { useConfirm } from '../../components/ui/ConfirmDialog';
import { useToast } from '../../components/ui/Toast';
import { formatMoney, parseIntSafe } from '../../lib/format';

export default function Inventory() {
  const { data, loading, reload } = useLoad(() => teamApi.employees(), []);
  const employees = data?.filter((employee) => employee.isActive) ?? [];
  const call = useCall();
  const toast = useToast();
  const confirm = useConfirm();
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [amount, setAmount] = useState('');
  const [comment, setComment] = useState('');
  const [busy, setBusy] = useState(false);

  const total = parseIntSafe(amount);
  // То же правило, что на сервере: сумма увеличивается до делящейся поровну.
  const share = selected.size > 0 && total > 0 ? Math.ceil(total / selected.size) : 0;

  const request = { employeeIds: [...selected], totalAmount: total, comment: comment.trim() || null };
  const [key, renew] = useRequestKey(request);

  const toggle = (id: string, checked: boolean) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (checked) next.add(id);
      else next.delete(id);
      return next;
    });

  const submit = async () => {
    if (selected.size === 0) return toast('error', 'Выберите сотрудников.');
    if (total <= 0) return toast('error', 'Введите сумму недостачи.');

    const ok = await confirm({
      title: 'Инвентаризация',
      message: `Недостача ${formatMoney(total)} ₽ на ${selected.size} чел.: по ${formatMoney(share)} ₽ с каждого.`,
      danger: true,
    });
    if (!ok) return;

    setBusy(true);
    const result = await call(teamApi.inventory(request, key));
    setBusy(false);
    if (result) {
      toast('success', 'Инвентаризация проведена.');
      setAmount('');
      setComment('');
      setSelected(new Set());
      renew();
      reload();
    }
  };

  return (
    <div className="directory-layout">
      <Panel title="Недостача">
        <NumberField label="Недостача товара, ₽" value={amount} maxDigits={8} onValueChange={setAmount} />
        <TextField label="Комментарий (необязательно)" value={comment} onChange={(e) => setComment(e.target.value)} />
        <h3>Участники списания</h3>
        {loading && !data && <p className="muted">Загружаю сотрудников…</p>}
        {!loading && !data && <Button onClick={reload}>Повторить загрузку сотрудников</Button>}
        {data && employees.length === 0 && <p className="muted">Нет активных сотрудников.</p>}
        {employees.map((e) => (
          <Checkbox key={e.id} label={e.name} checked={selected.has(e.id)} onChange={(checked) => toggle(e.id, checked)} />
        ))}
      </Panel>
      <Panel title="Распределение недостачи">
        {selected.size === 0 ? <p className="muted">Выберите сотрудников для распределения суммы.</p> : (
          <dl className="review-totals">
            {employees.filter((item) => selected.has(item.id)).map((item) => (
              <div key={item.id}><dt>{item.name}</dt><dd>{formatMoney(share)} ₽</dd></div>
            ))}
            <div><dt>Всего к списанию</dt><dd>{formatMoney(share * selected.size)} ₽</dd></div>
          </dl>
        )}
        <Button variant="danger" disabled={busy || !selected.size || total <= 0} onClick={submit}>
          {busy ? 'Провожу…' : 'Списать с сотрудников'}
        </Button>
      </Panel>
    </div>
  );
}
