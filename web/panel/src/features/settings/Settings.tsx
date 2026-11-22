import { useState } from 'react';
import type { Settings as SettingsData } from '../../api/contracts';
import { configurationApi } from '../../api/configuration';
import { useCall, useLoad } from '../../api/hooks';
import { Button, NumberField, Panel, TextField } from '../../components/ui/primitives';
import { useToast } from '../../components/ui/Toast';
import { parseIntSafe, parseOptionalNumber } from '../../lib/format';

/** Все поля формы — строки: так пустое поле отличается от нуля. */
type Form = Record<
  | 'cashFloat'
  | 'maxEmployeesPerShift'
  | 'maxHoursPerShift'
  | 'minShiftPhotos'
  | 'photoMaxAgeHours'
  | 'timeZoneId'
  | 'telegramChatId'
  | 'telegramReportsThreadId'
  | 'telegramSafeThreadId'
  | 'telegramExpensesThreadId'
  | 'telegramSalaryChatId',
  string
>;

const text = (value: number | string | null) => (value === null ? '' : String(value));

export function ClubSettings() {
  const { data, loading, reload } = useLoad(configurationApi.settings, []);
  if (!data) return loading ? <p>Загружаю настройки…</p> : <Button onClick={reload}>Повторить загрузку</Button>;
  return <ClubSettingsForm data={data} />;
}

function ClubSettingsForm({ data }: { data: SettingsData }) {
  const call = useCall();
  const toast = useToast();
  const [section, setSection] = useState('Правила смены');
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState<Form>(() => ({
      cashFloat: text(data.cashFloat),
      maxEmployeesPerShift: text(data.maxEmployeesPerShift),
      maxHoursPerShift: text(data.maxHoursPerShift),
      minShiftPhotos: text(data.minShiftPhotos),
      photoMaxAgeHours: text(data.photoMaxAgeHours),
      timeZoneId: data.timeZoneId,
      telegramChatId: text(data.telegramChatId),
      telegramReportsThreadId: text(data.telegramReportsThreadId),
      telegramSafeThreadId: text(data.telegramSafeThreadId),
      telegramExpensesThreadId: text(data.telegramExpensesThreadId),
      telegramSalaryChatId: text(data.telegramSalaryChatId),
  }));
  const [channels, setChannels] = useState(() => data.channels.map((channel) => ({
    id: channel.id, name: channel.name, delayDays: text(channel.delayDays), feePercent: text(channel.feePercent),
  })));

  const set = (key: keyof Form) => (value: string) => setForm({ ...form, [key]: value });

  const save = async () => {
    const body: SettingsData = {
      cashFloat: parseIntSafe(form.cashFloat),
      maxEmployeesPerShift: parseIntSafe(form.maxEmployeesPerShift),
      maxHoursPerShift: parseIntSafe(form.maxHoursPerShift),
      minShiftPhotos: parseIntSafe(form.minShiftPhotos),
      photoMaxAgeHours: parseIntSafe(form.photoMaxAgeHours),
      timeZoneId: form.timeZoneId.trim(),
      telegramChatId: parseOptionalNumber(form.telegramChatId),
      telegramReportsThreadId: parseOptionalNumber(form.telegramReportsThreadId),
      telegramSafeThreadId: parseOptionalNumber(form.telegramSafeThreadId),
      telegramExpensesThreadId: parseOptionalNumber(form.telegramExpensesThreadId),
      telegramSalaryChatId: parseOptionalNumber(form.telegramSalaryChatId),
      channels: channels.map((c) => ({
        id: c.id,
        name: c.name,
        delayDays: parseOptionalNumber(c.delayDays),
        feePercent: parseOptionalNumber(c.feePercent),
      })),
    };

    setBusy(true);
    const result = await call(configurationApi.saveSettings(body).then(() => true));
    setBusy(false);
    if (result) {
      toast('success', 'Настройки сохранены.');
    }
  };

  // Чаты Telegram отрицательные (−100…), поэтому это текстовые поля, а не «только цифры».
  const signed = (key: keyof Form, label: string) => (
    <TextField label={label} className="tabular club-field-id" value={form[key]} onChange={(e) => set(key)(e.target.value.replace(/[^\d-]/g, ''))} />
  );

  return (
    <div className="club-settings">
      <div className="flex flex-wrap gap-2">
        {['Правила смены', 'Банковские зачисления', 'Telegram'].map((name) => (
          <Button key={name} variant={section === name ? 'primary' : 'ghost'} aria-pressed={section === name}
            onClick={() => setSection(name)}>{name}</Button>
        ))}
      </div>
      {section === 'Правила смены' && (
      <Panel title="Правила смены">
        <div className="club-fields">
          <NumberField label="Размен в кассе, ₽" className="club-field-amount" value={form.cashFloat} maxDigits={6} onValueChange={set('cashFloat')} />
          <NumberField label="Сотрудников в смене" value={form.maxEmployeesPerShift} maxDigits={2} onValueChange={set('maxEmployeesPerShift')} />
          <NumberField label="Часов в смене" value={form.maxHoursPerShift} maxDigits={2} onValueChange={set('maxHoursPerShift')} />
          <NumberField label="Минимум фото" value={form.minShiftPhotos} maxDigits={2} onValueChange={set('minShiftPhotos')} />
          <NumberField label="Давность фото, ч" value={form.photoMaxAgeHours} maxDigits={3} onValueChange={set('photoMaxAgeHours')} />
          <TextField label="Часовой пояс" className="club-field-timezone" value={form.timeZoneId} onChange={(e) => set('timeZoneId')(e.target.value)} />
        </div>
      </Panel>)}

      {section === 'Банковские зачисления' && (
      <Panel title="Банковские зачисления">
        {channels.map((c, i) => (
          <fieldset className="club-fields club-channel-fields" key={c.id}>
            <legend>{c.name}</legend>
            <NumberField
              label="Задержка, дней"
              value={c.delayDays}
              maxDigits={2}
              onValueChange={(v) => setChannels(channels.map((x, j) => (j === i ? { ...x, delayDays: v } : x)))}
            />
            <TextField
              label="Комиссия, %"
              className="tabular"
              inputMode="decimal"
              value={c.feePercent}
              onChange={(e) =>
                setChannels(channels.map((x, j) => (j === i ? { ...x, feePercent: e.target.value.replace(/[^\d.,]/g, '') } : x)))
              }
            />
          </fieldset>
        ))}
        <p className="muted hint">Пусто — условие неизвестно. На учёт влияет только фактическая сумма, которую вы вводите при подтверждении.</p>
      </Panel>)}

      {section === 'Telegram' && (
      <Panel title="Telegram">
        <div className="club-fields">
          {signed('telegramChatId', 'Чат администраторов')}
          {signed('telegramReportsThreadId', 'Тема отчётов')}
          {signed('telegramSafeThreadId', 'Тема сейфа')}
          {signed('telegramExpensesThreadId', 'Тема расходов')}
          {signed('telegramSalaryChatId', 'Зарплатный чат')}
        </div>
      </Panel>)}

      <div>
        <Button type="button" disabled={busy} onClick={save}>
          {busy ? 'Сохраняю…' : 'Сохранить настройки'}
        </Button>
      </div>
    </div>
  );
}
