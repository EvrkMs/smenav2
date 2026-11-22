import { dashboardApi } from '../../api/dashboard';
import { useLoad } from '../../api/hooks';
import { shiftsApi } from '../../api/shifts';

export function useOverview() {
  const balance = useLoad(dashboardApi.overview, []);
  const shifts = useLoad(() => shiftsApi.shifts(0), []);
  const data = balance.data;

  const tasks = data ? [
    { count: data.pendingReceipts, label: 'Зачисления к подтверждению', href: '#money' },
    { count: data.outboxFailed, label: 'Ошибки доставки в Telegram', href: '#shifts' },
  ].filter(({ count }) => count > 0) : [];

  const balances = data ? [
    { label: 'Подтверждено в банке', amount: data.bankConfirmed },
    { label: 'В сейфе', amount: data.safe },
    { label: 'В пути в банк', amount: data.bankInTransit },
    { label: 'К выплате сотрудникам', amount: data.owedToEmployees },
    { label: 'Долг сотрудников', amount: data.employeeDebts },
  ] : [];

  return {
    balance,
    shifts,
    tasks,
    balances,
    pendingMessages: data?.outboxPending,
    recentShifts: shifts.data?.items.slice(0, 5) ?? [],
  };
}
