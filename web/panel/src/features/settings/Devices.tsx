import { useState } from 'react';
import { configurationApi } from '../../api/configuration';
import { useCall, useLoad } from '../../api/hooks';
import { Button, Panel, TextField } from '../../components/ui/primitives';
import { useConfirm } from '../../components/ui/ConfirmDialog';
import { formatDateTime } from '../../lib/format';

export function Devices() {
  const call = useCall();
  const confirm = useConfirm();
  const { data, loading, reload } = useLoad(configurationApi.devices, []);
  const [name, setName] = useState('');
  const [issued, setIssued] = useState<{ name: string; token: string } | null>(null);
  const [issuing, setIssuing] = useState(false);

  const create = async () => {
    const value = name.trim();
    // Выдача токена не идемпотентна: два быстрых клика создавали два устройства.
    if (!value || issuing) return;
    setIssuing(true);
    try {
      const result = await call(configurationApi.createDevice(value));
      if (result) {
        setIssued({ name: result.name, token: result.token });
        setName('');
        reload();
      }
    } finally {
      setIssuing(false);
    }
  };

  const revoke = async (id: string, deviceName: string) => {
    const ok = await confirm({
      title: 'Отозвать устройство',
      message: `«${deviceName}» больше не сможет работать с сервером. Вернуть токен нельзя — только выдать новый.`,
      danger: true,
      confirmLabel: 'Отозвать',
    });
    if (ok && (await call(configurationApi.revokeDevice(id).then(() => true)))) reload();
  };

  return (
    <div className="directory-layout">
      <Panel title="Подключённые устройства">
        {!data && (loading ? <p>Загружаю устройства…</p> : <Button onClick={reload}>Повторить загрузку</Button>)}
        {data?.length === 0 && <p className="muted">Устройств пока нет.</p>}
        <div className="table-scroll">
          <table className="table">
            <tbody>
              {(data ?? []).map((d) => (
                <tr key={d.id} className={d.revokedAt ? 'dimmed' : ''}>
                  <td>
                    {d.name}
                    {d.revokedAt && <span className="badge">Отозвано</span>}
                    <div className="muted">выдано {formatDateTime(d.createdAt)}</div>
                  </td>
                  <td>
                    {!d.revokedAt && (
                      <Button variant="ghost" className="btn-small" onClick={() => revoke(d.id, d.name)}>
                        Отозвать
                      </Button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Panel>
      <Panel title="Подключить кассу">
        {issued && (
          <>
            <p className="muted" style={{ marginTop: 14 }}>
              Токен для «{issued.name}». Скопируйте его сейчас — больше он не будет показан:
            </p>
            <div className="token-box">{issued.token}</div>
          </>
        )}

        <TextField label="Название" value={name} onChange={(e) => setName(e.target.value)} />
        <Button disabled={!name.trim() || issuing} onClick={() => void create()}>
          {issuing ? 'Выдаю…' : 'Выдать токен'}
        </Button>
      </Panel>
    </div>
  );
}
