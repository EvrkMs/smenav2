import { get, put } from './client';
import type { ObligationsReport, ObligationsPlan, CashFlowReport } from './contracts';

export const reportsApi = {
  obligations: () => get<ObligationsReport>('/obligations'),
  linkPayment: (id: string, body: { obligationId: string | null; month: string | null; previousId: string | null; previousMonth: string | null }) =>
    put<void>(`/obligations/payments/${id}`, body),
  saveObligations: (plan: ObligationsPlan) => put<ObligationsPlan>('/obligations', plan),
  cashFlow: (fromDay: string, throughDay: string) =>
    get<CashFlowReport>(`/reports/cash-flow?${new URLSearchParams({ fromDay, throughDay })}`),
  ebitda: (period: URLSearchParams) => get<{
    categoryId: number | null;
    category: string | null;
    isRevenue: boolean;
    amount: number;
    canExclude: boolean;
  }[]>(`/reports/ebitda?${period}`),
};
