import { useState } from 'react';
import { sessionApi } from '../../api/session';
import { useCall } from '../../api/hooks';
import { Button, Panel, TextField } from '../../components/ui/primitives';
import { useToast } from '../../components/ui/Toast';

export function Password() {
  const call = useCall();
  const toast = useToast();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    setBusy(true);
    const result = await call(sessionApi.changePassword(current, next).then(() => true));
    setBusy(false);
    if (result) {
      toast('success', 'Пароль изменён.');
      setCurrent('');
      setNext('');
    }
  };

  return (
    <form className="credential-form" onSubmit={(event) => { event.preventDefault(); if (!busy && current && next.length >= 10) void submit(); }}>
      <Panel title="Смена пароля доступа">
        <TextField label="Текущий пароль" type="password" autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} />
        <TextField label="Новый пароль (от 10 символов)" type="password" autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} />
        <Button type="submit" disabled={busy || !current || next.length < 10}>
          {busy ? 'Меняю…' : 'Сменить пароль'}
        </Button>
      </Panel>
    </form>
  );
}
