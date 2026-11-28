import { useState } from 'react';
import type { Category, CategoryKind } from '../../api/contracts';
import { configurationApi } from '../../api/configuration';
import { useCall, useLoad } from '../../api/hooks';
import { reportsApi } from '../../api/reports';
import { Button, Checkbox, Panel, TextField } from '../../components/ui/primitives';
import { useToast } from '../../components/ui/Toast';

const kinds: { kind: CategoryKind; title: string }[] = [
  { kind: 'Expense', title: 'Расходы' },
  { kind: 'Revenue', title: 'Поступления' },
];

export default function Categories() {
  const { data, loading, reload } = useLoad(configurationApi.categories, []);
  const [kind, setKind] = useState<CategoryKind>('Expense');
  const [adding, setAdding] = useState(false);
  const group = kinds.find((entry) => entry.kind === kind)!;
  const categories = data?.filter((item) => item.kind === kind);

  return (
    <div className="directory-layout">
      <Panel title="Атрибуты">
        <div className="directory-list">
          {kinds.map((entry) => (
            <button type="button" key={entry.kind} aria-pressed={entry.kind === kind}
              onClick={() => { setKind(entry.kind); setAdding(false); }}>
              {entry.title}<span>{data?.filter((item) => item.kind === entry.kind).length}</span>
            </button>
          ))}
        </div>
      </Panel>
      <div className="grid min-w-0 gap-3">
        <Panel title={group.title}>
          <p className="muted">Для операций сейфа и банка. Атрибут можно назначить при записи или позже в журнале.</p>
          {!data ? loading ? <p>Загружаю…</p> : <Button onClick={reload}>Повторить загрузку</Button> :
            categories?.length ? (
              <div className="table-scroll"><table className="table"><tbody>
                {categories.map((item) => <CategoryRow key={item.id} category={item} onChanged={reload} />)}
              </tbody></table></div>
            ) : <p>Атрибутов пока нет.</p>}
          <Button onClick={() => setAdding(!adding)}>{adding ? 'Закрыть форму' : 'Добавить атрибут'}</Button>
        </Panel>
        {adding && <AddCategory key={kind} kind={kind} onDone={() => { reload(); setAdding(false); }} />}
      </div>
    </div>
  );
}

function CategoryRow({ category, onChanged }: { category: Category; onChanged: () => void }) {
  const call = useCall();
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(category.name);

  const save = async (patch: { name: string; isArchived: boolean }) => {
    const result = await call(configurationApi.updateCategory(category.id, patch).then(() => true));
    if (result) {
      setEditing(false);
      onChanged();
    }
  };

  return (
    <tr className={category.isArchived ? 'dimmed' : ''}>
      <td>
        {editing ? (
          <TextField value={name} autoFocus onChange={(e) => setName(e.target.value)} aria-label="Название" />
        ) : (
          <>
            {category.name}
            {category.isSystem && !category.canAssign && <span className="badge">автоматически</span>}
            {category.isOpex && <span className="badge">OPEX</span>}
          </>
        )}
      </td>
      <td>
        {!category.isSystem && (
          <div className="row-actions" style={{ justifyContent: 'flex-end' }}>
            {editing ? (
              <Button className="btn-small" onClick={() => save({ name: name.trim(), isArchived: category.isArchived })}>
                Сохранить
              </Button>
            ) : (
              <Button variant="ghost" className="btn-small" onClick={() => setEditing(true)}>
                Переименовать
              </Button>
            )}
            <Button
              variant="ghost"
              className="btn-small"
              onClick={() => save({ name: category.name, isArchived: !category.isArchived })}
            >
              {category.isArchived ? 'Вернуть' : 'В архив'}
            </Button>
          </div>
        )}
      </td>
    </tr>
  );
}

function AddCategory({ kind, onDone }: { kind: CategoryKind; onDone: () => void }) {
  const call = useCall();
  const toast = useToast();
  const [name, setName] = useState('');
  const [isOpex, setIsOpex] = useState(false);
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    if (!name.trim()) return toast('error', 'Введите название.');
    setBusy(true);
    const result = await call((isOpex
      ? reportsApi.createOpexCategory(name.trim())
      : configurationApi.createCategory({ kind, name: name.trim(), counter: null })).then(() => true));
    setBusy(false);
    if (result) {
      toast('success', 'Атрибут добавлен.');
      setName('');
      onDone();
    }
  };

  return (
    <Panel title="Новый атрибут">
      <div className="inline-fields">
        <TextField label="Название" value={name} onChange={(e) => setName(e.target.value)} />
        {kind === 'Expense' && <Checkbox label="Добавлять в план OPEX" checked={isOpex} onChange={setIsOpex} />}
      </div>
      <Button disabled={busy} onClick={submit}>
        {busy ? 'Добавляю…' : 'Добавить атрибут'}
      </Button>
    </Panel>
  );
}
