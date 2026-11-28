import { get, post, put } from './client';
import type { ObligationsReport, ObligationsPlan, CashFlowReport, OpexPlan, OpexReport } from './contracts';

export const reportsApi = {
  opex: () => get<OpexReport>('/opex'),
  saveOpex: (plan: OpexPlan) => put<OpexPlan>('/opex', plan),
  createOpexCategory: (name: string) => post<{ id: number; name: string }>('/opex/categories', { name }),
  obligations: () => get<ObligationsReport>('/obligations'),
  saveObligations: (plan: ObligationsPlan) => put<ObligationsPlan>('/obligations', plan),
  cashFlow: (fromDay: string, throughDay: string) =>
    get<CashFlowReport>(`/reports/cash-flow?${new URLSearchParams({ fromDay, throughDay })}`),
  ebitda: (period: URLSearchParams) => get<{
    categoryId: number | null;
    category: string | null;
    isRevenue: boolean;
    amount: number;
    canExclude: boolean;
    isUnassigned: boolean;
  }[]>(`/reports/ebitda?${period}`),
};
