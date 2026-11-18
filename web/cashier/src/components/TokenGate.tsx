import { useState } from 'react';
import { establishDeviceSession } from '../api/client';
import { Button, TextField } from './ui/primitives';

/**
 * Ввод токена устройства при работе в обычном браузере. В программе на кассе
 * этот экран не появляется: оболочка передаёт токен сама. Токен обменивается
 * на HttpOnly-cookie и больше в JavaScript не хранится.
 */
export function TokenGate({ onSaved }: { onSaved: () => void }) {
  const [token, setToken] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const save = async () => {
    const value = token.trim();
    if (value.length < 32 || busy) return;

    setBusy(true);
    setError(null);
    try {
      await establishDeviceSession(value);
      setToken('');
      onSaved();
    } catch {
      setError('Сервер не принял токен. Проверьте, что он выдан в панели и не отозван.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="token-gate">
      <div className="token-gate-card">
        <h3>Подключение кассы</h3>
        <p className="muted">Введите токен устройства. Его выдаёт root; он сохранится в защищённой cookie браузера.</p>
        <TextField
          label="Токен устройства"
          type="password"
          autoFocus
          value={token}
          onChange={(e) => setToken(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && void save()}
        />
        {error && <p className="muted value-negative">{error}</p>}
        <Button disabled={valueTooShort(token) || busy} onClick={() => void save()}>
          {busy ? 'Подключаю…' : 'Подключить'}
        </Button>
      </div>
    </div>
  );
}

function valueTooShort(value: string): boolean {
  return value.trim().length < 32;
}
