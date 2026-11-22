import { get, post } from './client';

export const shiftsApi = {
  shifts: (offset: number) => get<{
    items: {
      operationId: string;
      closedAt: string;
      telegram: { status: 'Pending' | 'Sent' | 'Failed'; error: string | null }[];
      revenue: number;
      cashFloat: number;
      skladRevenue: number;
      langameRevenue: number;
      cashDiscrepancy: number;
      safeDiscrepancy: number;
      isCancelled: boolean;
    }[];
    hasMore: boolean;
  }>(`/shifts?offset=${offset}`),
  retryShiftTelegram: (id: string) => post<{ queued: number }>(`/shifts/${id}/telegram/retry`),
};
