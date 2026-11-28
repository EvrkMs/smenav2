import { get, post } from './client';
import type { Receipt } from './contracts';

export const bankApi = {
  bankMove: (direction: 'income' | 'expense', body: { attributeId: number | null; transfer: boolean; amount: number; comment: string | null }, key: string) =>
    post<{ operationId: string }>(`/bank/${direction}`, body, key),
  receipts: (pending: boolean) => get<Receipt[]>(`/bank/receipts${pending ? '?pending=true' : ''}`),
  confirmReceipt: (id: string, amount: number, creditedAt: string) =>
    post<{ fee: number }>(`/bank/receipts/${id}/confirm`, { amount, creditedAt }),
  unconfirmReceipt: (id: string) => post<void>(`/bank/receipts/${id}/unconfirm`),
};
