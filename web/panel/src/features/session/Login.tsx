import { useState } from 'react';
import { ApiError } from '../../api/client';
import { sessionApi } from '../../api/session';
import { Button, TextField } from '../../components/ui/primitives';

export default function Login({ onLoggedIn }: { onLoggedIn: (username: string) => void }) {
  const [username, setUsername] = useState('root');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    if (!username.trim() || !password || busy) return;
    setBusy(true);
    setError('');
    try {
      const me = await sessionApi.login(username.trim(), password);
      onLoggedIn(me.username);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Не удалось войти.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="grid min-h-dvh place-items-center p-4">
      <form
        className="panel w-full max-w-sm"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <h1 className="mb-5 text-2xl font-semibold">Вход в панель</h1>
        <TextField required label="Имя пользователя" value={username} autoComplete="username" onChange={(e) => setUsername(e.target.value)} />
        <TextField
          label="Пароль"
          type="password"
          value={password}
          required
          autoFocus
          autoComplete="current-password"
          onChange={(e) => setPassword(e.target.value)}
        />
        {error && <p role="alert" className="value-negative hint" style={{ marginTop: 0 }}>{error}</p>}
        <Button type="submit" disabled={busy || !username.trim() || !password}>
          {busy ? 'Вхожу…' : 'Войти'}
        </Button>
      </form>
    </main>
  );
}
