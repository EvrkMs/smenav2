import { get, post, put } from './client';
import type { Employee } from './contracts';

export const teamApi = {
  employees: () => get<Employee[]>('/employees'),
  createEmployee: (body: { telegramId: number; name: string; hourlyRate: number; salaryThreadId: number | null }) =>
    post<Employee>('/employees', body),
  updateEmployee: (id: string, body: { name: string; hourlyRate: number; isActive: boolean; salaryThreadId: number | null }) =>
    put<void>(`/employees/${id}`, body),
  payout: (
    body: { employeeId: string; amount: number; fromBank: boolean; isSalary: boolean; allowOverdraft: boolean; comment: string | null },
    key: string,
  ) => post<{ operationId: string }>('/payouts', body, key),
  fine: (body: { employeeId: string; amount: number; comment: string | null }, key: string) =>
    post<{ operationId: string }>('/fines', body, key),
  bonus: (body: { employeeId: string; amount: number; comment: string | null }, key: string) =>
    post<{ operationId: string }>('/bonuses', body, key),
  inventory: (body: { employeeIds: string[]; totalAmount: number; comment: string | null }, key: string) =>
    post<{ operationId: string }>('/inventory', body, key),
};
