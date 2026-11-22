import { get, post, put } from './client';
import type { OperationListItem, OperationDetail } from './contracts';

export const ledgerApi = {
  photoUrl: (id: string) => `/api/root/photos/${encodeURIComponent(id)}`,
  operations: (filter: { type?: string; cancelled?: boolean; take?: number }) => {
    const query = new URLSearchParams();
    if (filter.type) query.set('type', filter.type);
    if (filter.cancelled !== undefined) query.set('cancelled', String(filter.cancelled));
    if (filter.take !== undefined) query.set('take', String(filter.take));
    return get<OperationListItem[]>(`/operations?${query}`);
  },
  operation: (id: string) => get<OperationDetail>(`/operations/${id}`),
  cancelOperation: (id: string, reason: string) => post<void>(`/operations/${id}/cancel`, { reason }),
  changeExpenseCategory: (id: string, categoryId: number) =>
    put<void>(`/expenses/${id}/category/${categoryId}`, {}),
  opening: (
    body: { target: 'Safe' | 'Bank' | 'Employee'; employeeId: string | null; amount: number; comment: string | null },
    key: string,
  ) => post<{ operationId: string }>('/opening', body, key),
};
