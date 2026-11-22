import { useState } from 'react';
import { Button, TextField } from '../../components/ui/primitives';

function localDate(date: Date) {
  return new Intl.DateTimeFormat('sv-SE').format(date);
}

export function usePeriod(clubToday?: string) {
  const [localToday] = useState(() => localDate(new Date()));
  const today = clubToday ?? localToday;
  const [from, setFrom] = useState(() => `${today.slice(0, 7)}-01`);
  const [to, setTo] = useState(today);
  const valid = Boolean(from && to && from <= to);
  function selectMonth(previous: boolean) {
    const start = new Date(`${today.slice(0, 7)}-01T12:00:00`);
    const end = new Date(start);
    if (previous) {
      start.setMonth(start.getMonth() - 1);
      end.setDate(0);
    }
    setFrom(localDate(start));
    setTo(previous ? localDate(end) : today);
  }
  const fields = (
    <div className="toolbar">
      <TextField label="С" type="date" value={from} max={to} onChange={(event) => setFrom(event.target.value)} />
      <TextField label="По" type="date" value={to} min={from} onChange={(event) => setTo(event.target.value)} />
      <Button variant="ghost" onClick={() => selectMonth(false)}>Этот месяц</Button>
      <Button variant="ghost" onClick={() => selectMonth(true)}>Прошлый месяц</Button>
    </div>
  );
  return { from, to, valid, fields };
}
