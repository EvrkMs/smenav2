// ---- Типы (см. Smena.Server/Root/RootContracts.cs) ----

export interface Overview {
  safe: number;
  bankConfirmed: number;
  bankInTransit: number;
  owedToEmployees: number;
  employeeDebts: number;
  pendingReceipts: number;
  outboxPending: number;
  outboxFailed: number;
}

export interface Employee {
  id: string;
  name: string;
  telegramId: number;
  telegramUsername: string | null;
  hourlyRate: number;
  isActive: boolean;
  salaryThreadId: number | null;
  balance: number;
}

export interface OperationListItem {
  id: string;
  type: string;
  typeName: string;
  occurredAt: string;
  comment: string;
  actorName: string;
  isCancelled: boolean;
  lines: { amount: number; note: string | null }[];
}

export interface OperationDetail {
  id: string;
  type: string;
  typeName: string;
  occurredAt: string;
  comment: string;
  actorName: string;
  cancelledAt: string | null;
  cancelledBy: string | null;
  cancelReason: string | null;
  attribute: {
    id: number | null;
    name: string | null;
    choices: { id: number; name: string }[];
  } | null;
  transactions: {
    amount: number;
    note: string | null;
    entries: { account: string; direction: number; category: string | null }[];
  }[];
  shift: {
    factCash: number;
    factNonCash: number;
    skladCash: number;
    skladNonCash: number;
    langameCash: number;
    langameNonCash: number;
    factSafe: number;
    expectedSafe: number;
    cashFloat: number;
    cashDiscrepancy: number;
    safeDiscrepancy: number;
    shortageReason: string | null;
    employees: { name: string; hours: number; hourlyRate: number; minus: number }[];
    /** isStale — старый снимок или без времени съёмки. Файл: /api/root/photos/{id}. */
    photos: { id: string; takenAt: string | null; isStale: boolean; uploadedAt: string; pastedAtCashier: boolean }[];
  } | null;
}

export interface Receipt {
  id: string;
  operationId: string;
  channel: string;
  note: string | null;
  amount: number;
  sentAt: string;
  expectedAt: string | null;
  expectedAmount: number | null;
  confirmedAt: string | null;
  creditedAt: string | null;
  confirmedAmount: number | null;
  isDue: boolean;
}

export type CategoryKind = 'SafeIncome' | 'SafeExpense' | 'BankIncome' | 'BankExpense' | 'Revenue' | 'Expense' | 'Employee';

export interface PlannedObligation {
  id: string;
  name: string;
  amount: number;
  dueDate: string;
  monthly: boolean;
}

export interface OpexItem {
  id: string;
  categoryId: number;
  date: string;
  amount: number;
  paid: number;
  operationIds?: string[] | null;
}

export interface OpexPayment {
  operationId: string;
  occurredAt: string;
  amount: number;
  note: string | null;
  comment: string;
  attribute: string;
}

export interface OpexReport {
  plan: OpexPlan;
  today: string;
  payments: OpexPayment[];
}

export interface OpexPlan {
  revision: string;
  items: OpexItem[];
}

export interface ObligationsPlan {
  revision: string;
  payrollAmount: number;
  payrollDays: number[];
  items: PlannedObligation[];
}

export interface ObligationsReport {
  payments: ObligationPayment[];
  plan: ObligationsPlan;
  today: string;
  payrollDebt: number;
  payrollPaid: number;
  payrollOffset: number;
}

export interface ObligationPayment {
  operationId: string;
  occurredAt: string;
  comment: string;
  category: string | null;
  amount: number;
  isSafe: boolean;
  obligationId: string | null;
  month: string | null;
}

export interface CashFlowLine {
  operationId: string;
  occurredAt: string;
  amount: number;
  note: string | null;
  comment: string;
  attribute?: string | null;
}

export interface CashFlowMovement extends CashFlowLine {
  isObligation: boolean;
  isSafe: boolean;
  group: 'income' | 'expense' | 'transfer' | 'fee' | 'shortage' | 'payroll' | 'other' | 'opening';
}

export interface CashFlowReport {
  openingSafe: number;
  openingBank: number;
  movements: CashFlowMovement[];
  inTransit: CashFlowLine[];
  timeZoneId: string;
  usnBankReserve: {
    rate: number;
    bankRevenue: number;
    amount: number;
    unassignedBankIncome: number;
  } | null;
}

export interface Category {
  id: number;
  kind: CategoryKind;
  name: string;
  isSystem: boolean;
  isArchived: boolean;
  counterAccount: string | null;
  counterCategory: string | null;
  isOpex: boolean;
  canAssign: boolean;
}

export interface Device {
  id: string;
  name: string;
  createdAt: string;
  revokedAt: string | null;
}

export interface Channel {
  id: number;
  name: string;
  delayDays: number | null;
  feePercent: number | null;
}

export interface Settings {
  cashFloat: number;
  maxEmployeesPerShift: number;
  maxHoursPerShift: number;
  minShiftPhotos: number;
  photoMaxAgeHours: number;
  timeZoneId: string;
  telegramChatId: number | null;
  telegramReportsThreadId: number | null;
  telegramSafeThreadId: number | null;
  telegramExpensesThreadId: number | null;
  telegramSalaryChatId: number | null;
  channels: Channel[];
  usnBankReservePercent: number | null;
}
