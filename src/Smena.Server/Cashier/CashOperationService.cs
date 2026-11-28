using Microsoft.EntityFrameworkCore;
using Smena.Core.Accounting;
using Smena.Core.Operations;
using Smena.Server.Accounting;
using Smena.Server.Banking;
using Smena.Server.Database;
using Smena.Server.Notifications;

namespace Smena.Server.Cashier;

/// <summary>Итог операции кассы: проведена, повторена либо отклонена с причиной.</summary>
public readonly record struct CashOperationResult(Guid? OperationId, bool Replayed, string? Error)
{
    public static CashOperationResult Rejected(string error) => new(null, Replayed: false, error);
}

/// <summary>Операции, которые администратор проводит с кассы помимо закрытия смены.</summary>
public sealed class CashOperationService(
    SmenaDbContext db,
    Ledger ledger,
    BankReceiptService receipts,
    NotificationService notifications,
    TimeProvider time)
{
    /// <summary>Аванс или выплата ЗП сотруднику из сейфа.</summary>
    public async Task<CashOperationResult> PayoutAsync(
        Guid employeeId,
        int amount,
        bool isSalary,
        string? comment,
        Guid idempotencyKey,
        Actor actor,
        CancellationToken cancellationToken)
    {
        await using var transaction = await ledger.BeginAsync(cancellationToken);

        if (await ledger.FindByIdempotencyKeyAsync(idempotencyKey, cancellationToken) is { } existing)
        {
            return new CashOperationResult(existing.Id, Replayed: true, Error: null);
        }

        if (CashRules.CheckComment(comment, required: false) is { } commentError)
        {
            return CashOperationResult.Rejected(commentError);
        }

        var employee = await db.Employees
            .AsNoTracking()
            .Where(e => e.Id == employeeId)
            .Select(e => new { e.Name, AccountId = e.Account.Id })
            .FirstOrDefaultAsync(cancellationToken);

        if (employee is null)
        {
            return CashOperationResult.Rejected("Сотрудник не найден. Обновите список сотрудников.");
        }

        // Балансы читаются под блокировкой: два запроса подряд не выдадут ЗП дважды.
        var account = new AccountRef(employee.AccountId, AccountKind.Employee);
        var employeeBalance = await ledger.GetBalanceAsync(account, cancellationToken);
        var safeBalance = await ledger.GetBalanceAsync(SystemAccounts.Safe, cancellationToken);

        if (CashRules.CheckPayout(amount, employeeBalance, safeBalance) is { } error)
        {
            return CashOperationResult.Rejected(error);
        }

        var label = isSalary ? "ЗП" : "Аванс";
        var operation = ledger.Post(new OperationDraft(
            OperationType.Payout,
            time.GetUtcNow(),
            actor,
            [
                TransactionDraft.Create(
                    amount,
                    Leg.Decrease(SystemAccounts.Safe, SystemCategories.SafePayout),
                    Leg.Decrease(account, isSalary ? SystemCategories.EmployeeSalary : SystemCategories.EmployeeAdvance),
                    $"{label}: {employee.Name}"),
            ],
            comment?.Trim() ?? string.Empty,
            idempotencyKey));

        await db.SaveChangesAsync(cancellationToken);

        // Сообщения — в той же транзакции базы, что и операция.
        await notifications.EnqueueOperationAsync(operation, cancellationToken);
        await db.SaveChangesAsync(cancellationToken);

        await transaction.CommitAsync(cancellationToken);

        return new CashOperationResult(operation.Id, Replayed: false, Error: null);
    }

    /// <summary>
    /// Приход в сейф, расход из сейфа или перевод между сейфом и банком.
    /// </summary>
    public Task<CashOperationResult> MoveSafeAsync(
        bool isIncome,
        SafeMoveRequest request,
        Guid idempotencyKey,
        Actor actor,
        CancellationToken cancellationToken) =>
        MoveAsync(SystemAccounts.Safe, isIncome, request, idempotencyKey, actor, cancellationToken);

    /// <summary>
    /// Приход на банк или расход с банка, которые root вносит по выписке: аренда,
    /// налоги, прочие поступления. Устроено так же, как приход и расход сейфа.
    /// </summary>
    public Task<CashOperationResult> MoveBankAsync(
        bool isIncome,
        SafeMoveRequest request,
        Guid idempotencyKey,
        Actor actor,
        CancellationToken cancellationToken) =>
        MoveAsync(SystemAccounts.Bank, isIncome, request, idempotencyKey, actor, cancellationToken);

    private async Task<CashOperationResult> MoveAsync(
        AccountRef account,
        bool isIncome,
        SafeMoveRequest request,
        Guid idempotencyKey,
        Actor actor,
        CancellationToken cancellationToken)
    {
        await using var transaction = await ledger.BeginAsync(cancellationToken);

        if (await ledger.FindByIdempotencyKeyAsync(idempotencyKey, cancellationToken) is { } existing)
        {
            return new CashOperationResult(existing.Id, Replayed: true, Error: null);
        }

        var (categoryId, amount, comment, attributeId, transfer) = request;
        var isSafe = account.Kind == AccountKind.Safe;
        if ((categoryId != 0 || transfer) && attributeId is not null || categoryId != 0 && transfer)
        {
            return CashOperationResult.Rejected("Выберите перевод или атрибут операции.");
        }

        var counterAccount = isIncome ? SystemAccounts.Revenue : SystemAccounts.Expense;
        CategoryRef? counterCategory = null;
        Category? category = null;
        var note = isIncome ? "Приход" : "Расход";
        if (categoryId != 0)
        {
            var expectedKind = (isSafe, isIncome) switch
            {
                (true, true) => CategoryKind.SafeIncome,
                (true, false) => CategoryKind.SafeExpense,
                (false, true) => CategoryKind.BankIncome,
                (false, false) => CategoryKind.BankExpense,
            };
            category = await db.Categories.AsNoTracking().SingleOrDefaultAsync(c => c.Id == categoryId
                && c.Kind == expectedKind && !c.IsArchived, cancellationToken);
            if (category?.CounterAccountId is not { } counterAccountId)
            {
                return CashOperationResult.Rejected("Категория недоступна. Обновите список.");
            }

            counterAccount = await db.Accounts.Where(a => a.Id == counterAccountId)
                .Select(a => new AccountRef(a.Id, a.Kind)).SingleAsync(cancellationToken);
            if (category.CounterCategoryId is { } counterCategoryId)
            {
                counterCategory = await db.Categories.Where(c => c.Id == counterCategoryId)
                    .Select(c => new CategoryRef(c.Id, c.Kind)).SingleAsync(cancellationToken);
            }

            note = category.Name;
        }
        else if (transfer)
        {
            counterAccount = isSafe ? SystemAccounts.Bank : SystemAccounts.Safe;
            note = isSafe == isIncome ? "Перевод из банка в сейф" : "Перевод из сейфа в банк";
        }
        else if (attributeId is { } id)
        {
            var kind = isIncome ? CategoryKind.Revenue : CategoryKind.Expense;
            var attribute = await Category.ManualAttributes(db.Categories.AsNoTracking(), kind)
                .SingleOrDefaultAsync(item => item.Id == id, cancellationToken);
            if (attribute is null)
            {
                return CashOperationResult.Rejected("Атрибут недоступен. Обновите список.");
            }

            counterCategory = attribute.Ref;
        }

        // Сохраняем требование комментария для старых клиентов, передающих категорию сейфа или банка.
        var commentRequired = category is not null && counterAccount.Kind == AccountKind.Expense;
        if (CashRules.CheckComment(comment, commentRequired) is { } commentError)
        {
            return CashOperationResult.Rejected(commentError);
        }

        // Сейф в минус не уходит. Банк не проверяется: root вносит туда то, что уже
        // случилось по выписке, и отказ ничего бы не изменил.
        var debitsSafe = isSafe && !isIncome || transfer && !isSafe && isIncome;
        var amountError = debitsSafe
            ? CashRules.CheckSafeExpense(amount, await ledger.GetBalanceAsync(SystemAccounts.Safe, cancellationToken))
            : CashRules.CheckAmount(amount);
        if (amountError is not null)
        {
            return CashOperationResult.Rejected(amountError);
        }

        var ownLeg = isIncome
            ? Leg.Increase(account, category?.Ref)
            : Leg.Decrease(account, category?.Ref);

        TransactionDraft draft;
        try
        {
            draft = TransactionDraft.Create(amount, ownLeg, Leg.Balancing(ownLeg, counterAccount, counterCategory), note);
        }
        catch (LedgerRuleException)
        {
            // Категорию завели в панели с несовместимым вторым счётом или его категорией.
            return CashOperationResult.Rejected($"Не удалось провести операцию «{note}». Проверьте настройки.");
        }

        var operationType = (isSafe, isIncome) switch
        {
            (true, true) => OperationType.SafeIncome,
            (true, false) => OperationType.SafeExpense,
            (false, true) => OperationType.BankIncome,
            (false, false) => OperationType.BankExpense,
        };

        var operation = ledger.Post(new OperationDraft(
            operationType,
            time.GetUtcNow(),
            actor,
            [draft],
            comment?.Trim() ?? string.Empty,
            idempotencyKey));

        if (isSafe)
        {
            // Инкассация: деньги ушли в банк, но зачислены будут позже. Приход,
            // который root вносит прямо на банк, ожидания не создаёт: он уже в выписке.
            await receipts.TrackIncomingAsync(operation, ReceiptChannelKind.CashDeposit, cancellationToken);
        }

        await db.SaveChangesAsync(cancellationToken);

        // Сообщения — в той же транзакции базы, что и операция.
        await notifications.EnqueueOperationAsync(operation, cancellationToken);
        await db.SaveChangesAsync(cancellationToken);

        await transaction.CommitAsync(cancellationToken);

        return new CashOperationResult(operation.Id, Replayed: false, Error: null);
    }
}
