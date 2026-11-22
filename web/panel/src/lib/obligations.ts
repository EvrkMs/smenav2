import type { PlannedObligation, ObligationPayment } from '../api/contracts';

export function paidFor(payments: ObligationPayment[], id: string, month: string) {
  return payments.reduce((paid, payment) =>
    payment.obligationId === id && payment.month === month + '-01' ? paid + payment.amount : paid, 0);
}

export function dateInMonth(month: string, day: number) {
  const [year, monthNumber] = month.split('-').map(Number);
  const lastDay = new Date(year, monthNumber, 0).getDate();
  return `${month}-${String(Math.min(day, lastDay)).padStart(2, '0')}`;
}

export function paymentDate(item: PlannedObligation, month: string) {
  if (item.dueDate.startsWith(month)) return item.dueDate;
  if (!item.monthly || item.dueDate.slice(0, 7) > month) return null;
  return dateInMonth(month, Number(item.dueDate.slice(8)));
}
