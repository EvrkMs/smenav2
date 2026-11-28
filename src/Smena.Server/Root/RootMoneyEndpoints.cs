using System.Security.Claims;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Npgsql;
using Smena.Core.Accounting;
using Smena.Server.Accounting;
using Smena.Server.Banking;
using Smena.Server.Cashier;
using Smena.Server.Database;
using Smena.Server.Photos;
using Smena.Server.Notifications;
using Microsoft.Extensions.Options;

namespace Smena.Server.Root;

/// <summary>Денежная часть API панели: операции, отмена, зачисления в банк, категории.</summary>
internal static class RootMoneyEndpoints
{
    private const int DefaultListSize = 50;
    private const int MaxListSize = 200;

    public static void MapRootMoneyApi(this RouteGroupBuilder api)
    {
        api.MapGet("/operations", GetOperationsAsync);
        api.MapGet("/shifts", GetShiftsAsync);
        api.MapPost("/shifts/{id:guid}/telegram/retry", RetryShiftTelegramAsync);
        api.MapGet("/reports/expenses", GetExpensesAsync);
        api.MapGet("/reports/ebitda", GetEbitdaAsync);
        api.MapPut("/expenses/{id:guid}/category/{categoryId:int}", ChangeExpenseCategoryAsync);
        api.MapPut("/operations/{id:guid}/attribute", ChangeAttributeAsync);
        api.MapGet("/reports/cash-flow", GetCashFlowAsync);
        api.MapGet("/operations/{id:guid}", GetOperationAsync);
        api.MapPost("/operations/{id:guid}/cancel", CancelOperationAsync);
        api.MapGet("/photos/{id:guid}", GetPhotoAsync);

        api.MapPost("/payouts", PayoutAsync);
        api.MapPost("/fines", FineAsync);
        api.MapPost("/bonuses", BonusAsync);
        api.MapPost("/inventory", InventoryAsync);
        api.MapPost("/opening", OpeningAsync);
        api.MapPost("/bank/income", static (
                SafeMoveRequest request, [FromHeader(Name = CashierEndpoints.IdempotencyHeader)] string? key,
                ClaimsPrincipal user, CashOperationService operations, CancellationToken cancellationToken) =>
            MoveBankAsync(isIncome: true, request, key, user, operations, cancellationToken));
        api.MapPost("/bank/expense", static (
                SafeMoveRequest request, [FromHeader(Name = CashierEndpoints.IdempotencyHeader)] string? key,
                ClaimsPrincipal user, CashOperationService operations, CancellationToken cancellationToken) =>
            MoveBankAsync(isIncome: false, request, key, user, operations, cancellationToken));

        api.MapGet("/bank/receipts", GetReceiptsAsync);
        api.MapPost("/bank/receipts/{id:guid}/confirm", ConfirmReceiptAsync);
        api.MapPost("/bank/receipts/{id:guid}/unconfirm", UnconfirmReceiptAsync);

        api.MapGet("/categories", GetCategoriesAsync);
        api.MapPost("/categories", CreateCategoryAsync);
        api.MapPut("/categories/{id:int}", UpdateCategoryAsync);
    }

    private static async Task<IResult> GetEbitdaAsync(
        [FromQuery(Name = "from")] DateTimeOffset? from, DateTimeOffset? until,
        DateOnly? fromDay, DateOnly? throughDay, SmenaDbContext db, CancellationToken cancellationToken)
    {
        if (fromDay is { } first && throughDay is { } last && first <= last && last < DateOnly.MaxValue)
        {
            var settings = await db.ClubSettings.AsNoTracking().SingleAsync(cancellationToken);
            var zone = settings.GetTimeZone();
            from = TimeZoneInfo.ConvertTimeToUtc(first.ToDateTime(TimeOnly.MinValue), zone);
            until = TimeZoneInfo.ConvertTimeToUtc(last.AddDays(1).ToDateTime(TimeOnly.MinValue), zone);
        }

        if (from is not { } start || until is not { } end || start >= end)
        {
            return TypedResults.BadRequest();
        }

        start = start.ToUniversalTime();
        end = end.ToUniversalTime();
        var cashWithheldId = SystemCategories.RevenueShortageWithheld.Id;
        var safeShortageId = SystemCategories.SafeShortage.Id;
        var employeeShortageId = SystemCategories.EmployeeShortage.Id;

        // В EBITDA выручка остаётся фактической. Зачёт недостачи уменьшает расходы,
        // а деньги, выбывшие из сейфа, входят отдельной строкой.
        var totals = await db.AccountMovements
            .Where(row => !row.IsCancelled && row.OccurredAt >= start && row.OccurredAt < end
                && (row.AccountKind == AccountKind.Revenue && row.CategoryId != cashWithheldId
                    || row.AccountKind == AccountKind.Expense
                    || row.OperationType == OperationType.ShiftClose
                        && (row.AccountKind == AccountKind.Safe && row.CategoryId == safeShortageId
                            || row.AccountKind == AccountKind.Employee && row.CategoryId == employeeShortageId)))
            .GroupBy(static row => new { row.AccountKind, row.CategoryId })
            .Select(static group => new
            {
                group.Key.CategoryId,
                group.Key.AccountKind,
                Amount = group.Sum(row => (long)row.SignedAmount),
            })
            .ToListAsync(cancellationToken);
        var categoryIds = totals.Select(static row => row.CategoryId).OfType<int>().ToArray();
        var names = await db.Categories.Where(category => categoryIds.Contains(category.Id))
            .ToDictionaryAsync(static category => category.Id, static category => category.Name, cancellationToken);

        var report = totals.Select(row => row.AccountKind switch
        {
            AccountKind.Safe => new EbitdaLineResponse(row.CategoryId, "Недостача сейфа", false, -row.Amount, false),
            AccountKind.Employee => new EbitdaLineResponse(row.CategoryId, "Зачёт недостач из зарплаты", false, row.Amount, false),
            _ => new EbitdaLineResponse(
                row.CategoryId,
                row.CategoryId is { } id ? names.GetValueOrDefault(id) : null,
                row.AccountKind == AccountKind.Revenue,
                row.Amount,
                row.AccountKind == AccountKind.Expense && row.CategoryId is not null,
                row.CategoryId is null),
        }).ToArray();

        return TypedResults.Ok(report);
    }

    private static async Task<IResult> GetExpensesAsync(
        [FromQuery(Name = "from")] DateTimeOffset start, DateTimeOffset until, SmenaDbContext db, CancellationToken cancellationToken)
    {
        start = start.ToUniversalTime();
        until = until.ToUniversalTime();
        var rows = await (
            from movement in db.AccountMovements
            where !movement.IsCancelled
                && movement.OccurredAt >= start && movement.OccurredAt < until
                && ((movement.AccountKind == AccountKind.Safe || movement.AccountKind == AccountKind.Bank)
                    && movement.OperationType == OperationType.Payout && movement.SignedAmount < 0
                    || movement.AccountKind == AccountKind.Expense && db.AccountMovements.Any(cash =>
                        cash.TransactionId == movement.TransactionId && cash.SignedAmount < 0
                        && (cash.AccountKind == AccountKind.Safe || cash.AccountKind == AccountKind.Bank)))
            orderby movement.OccurredAt descending, movement.EntryId descending
            select new
            {
                movement.OperationId,
                movement.EntryId,
                movement.OccurredAt,
                movement.Note,
                movement.Comment,
                Amount = movement.OperationType == OperationType.Payout ? -movement.SignedAmount : movement.SignedAmount,
                Source = movement.OperationType == OperationType.SafeExpense ? "SafeExpense"
                    : movement.OperationType == OperationType.BankExpense ? "BankExpense" : null,
                Category = db.Categories.Where(category => category.Id == movement.CategoryId)
                    .Select(static category => category.Name).FirstOrDefault(),
            }).ToListAsync(cancellationToken);

        return TypedResults.Ok(rows);
    }

    private static async Task<IResult> ChangeExpenseCategoryAsync(
        Guid id, int categoryId, SmenaDbContext db, Ledger ledger, CancellationToken cancellationToken)
    {
        await using var transaction = await ledger.BeginAsync(cancellationToken);
        var operation = await db.Operations.Include(static item => item.Transactions)
            .ThenInclude(static item => item.Entries)
            .SingleOrDefaultAsync(item => item.Id == id, cancellationToken);

        if (operation is null)
        {
            return TypedResults.NotFound();
        }

        if (FindEditableExpense(operation) is not { } edit)
        {
            return RootEndpoints.Rejected("Изменить категорию можно только у действующего расхода из сейфа или банка.");
        }

        var category = await EditableExpenseCategories(db, edit.Kind)
            .SingleOrDefaultAsync(item => item.Id == categoryId, cancellationToken);
        if (category?.CounterCategoryId is not { } expenseCategoryId)
        {
            return RootEndpoints.Rejected("Выберите действующую категорию расхода для этого счёта.");
        }

        edit.Source.ChangeCategory(category.Id);
        edit.Expense.ChangeCategory(expenseCategoryId);
        edit.Movement.RenameNote(category.Name);
        await db.SaveChangesAsync(cancellationToken);
        await transaction.CommitAsync(cancellationToken);
        return TypedResults.NoContent();
    }

    private static (LedgerTransaction Movement, LedgerEntry Source, LedgerEntry Expense, CategoryKind Kind)?
        FindEditableExpense(Operation operation)
    {
        if (operation.IsCancelled || operation.Type is not (OperationType.SafeExpense or OperationType.BankExpense)
            || operation.Transactions is not [var movement])
        {
            return null;
        }

        var fromSafe = operation.Type == OperationType.SafeExpense;
        var sourceAccountId = fromSafe ? SystemAccounts.Safe.Id : SystemAccounts.Bank.Id;
        var source = movement.Entries.SingleOrDefault(entry => entry.AccountId == sourceAccountId);
        var expense = movement.Entries.SingleOrDefault(entry => entry.AccountId == SystemAccounts.Expense.Id);
        return source is null || expense is null ? null
            : (movement, source, expense, fromSafe ? CategoryKind.SafeExpense : CategoryKind.BankExpense);
    }

    private static IQueryable<Category> EditableExpenseCategories(SmenaDbContext db, CategoryKind kind) =>
        db.Categories.AsNoTracking().Where(category => category.Kind == kind && !category.IsArchived
            && category.CounterAccountId == SystemAccounts.Expense.Id
            && db.Categories.Any(counter => counter.Id == category.CounterCategoryId
                && counter.Kind == CategoryKind.Expense && !counter.IsArchived));

    private static (LedgerEntry Entry, CategoryKind Kind)? FindManualAttribute(Operation operation)
    {
        if (operation.IsCancelled || operation.Transactions is not [var movement])
        {
            return null;
        }

        var account = operation.Type switch
        {
            OperationType.SafeIncome or OperationType.BankIncome => SystemAccounts.Revenue,
            OperationType.SafeExpense or OperationType.BankExpense => SystemAccounts.Expense,
            _ => default,
        };
        return account.Id != 0 && movement.Entries.SingleOrDefault(entry => entry.AccountId == account.Id) is { } entry
            ? (entry, account.Kind == AccountKind.Revenue ? CategoryKind.Revenue : CategoryKind.Expense)
            : null;
    }

    private static async Task<IResult> ChangeAttributeAsync(
        Guid id, int? attributeId, SmenaDbContext db, Ledger ledger, CancellationToken cancellationToken)
    {
        await using var transaction = await ledger.BeginAsync(cancellationToken);
        var operation = await db.Operations.Include(item => item.Transactions).ThenInclude(item => item.Entries)
            .SingleOrDefaultAsync(item => item.Id == id, cancellationToken);
        if (operation is null)
        {
            return TypedResults.NotFound();
        }
        if (FindManualAttribute(operation) is not { } edit)
        {
            return RootEndpoints.Rejected("Атрибут можно изменить у действующего прихода или расхода.");
        }
        if (edit.Entry.CategoryId == attributeId)
        {
            return TypedResults.NoContent();
        }

        var attribute = attributeId is { } selected
            ? await Category.ManualAttributes(db.Categories, edit.Kind).SingleOrDefaultAsync(item => item.Id == selected, cancellationToken)
            : null;
        if (attributeId is not null && attribute is null)
        {
            return RootEndpoints.Rejected("Выберите действующий атрибут для этой операции.");
        }

        if (edit.Kind == CategoryKind.Expense && !OpexEndpoints.IsOpexAttribute(attribute))
        {
            var plan = await db.ClubSettings.Select(settings => settings.OpexPlan).SingleAsync(cancellationToken);
            if (OpexPlan.Read(plan).Items.Any(item => item.OperationIds?.Contains(id) == true))
            {
                return RootEndpoints.Rejected("Сначала отвяжите расход от строки плана OPEX.");
            }
        }

        edit.Entry.ChangeCategory(attributeId);
        await db.SaveChangesAsync(cancellationToken);
        await transaction.CommitAsync(cancellationToken);
        return TypedResults.NoContent();
    }

    private static async Task<IResult> GetCashFlowAsync(
        [FromQuery(Name = "from")] DateTimeOffset? from, DateTimeOffset? until,
        DateOnly? fromDay, DateOnly? throughDay, SmenaDbContext db, CancellationToken cancellationToken)
    {
        await using var snapshot = await db.Database.BeginTransactionAsync(
            System.Data.IsolationLevel.RepeatableRead, cancellationToken);
        var settings = await db.ClubSettings.AsNoTracking().SingleAsync(cancellationToken);
        var zone = settings.GetTimeZone();
        if (fromDay is { } first && throughDay is { } last && first <= last && last < DateOnly.MaxValue)
        {
            from = TimeZoneInfo.ConvertTimeToUtc(first.ToDateTime(TimeOnly.MinValue), zone);
            until = TimeZoneInfo.ConvertTimeToUtc(last.AddDays(1).ToDateTime(TimeOnly.MinValue), zone);
        }

        if (from is not { } start || until is not { } end || start >= end)
        {
            return TypedResults.BadRequest();
        }

        start = start.ToUniversalTime();
        end = end.ToUniversalTime();
        var movements =
            from movement in db.AccountMovements
            where (movement.AccountKind == AccountKind.Safe || movement.AccountKind == AccountKind.Bank)
                && !movement.IsCancelled
            join receipt in db.BankReceipts
                on (movement.AccountKind == AccountKind.Bank ? (Guid?)movement.TransactionId : null)
                equals (Guid?)receipt.TransactionId into receipts
            from receipt in receipts.DefaultIfEmpty()
            where receipt == null || receipt.ConfirmedAt != null
            let occurredAt = receipt.CreditedAt ?? receipt.ConfirmedAt ?? movement.OccurredAt
            select new
            {
                OccurredAt = occurredAt,
                movement.OperationId,
                movement.OperationType,
                movement.AccountKind,
                movement.CategoryId,
                movement.SignedAmount,
                movement.Note,
                movement.Comment,
                IsTransfer = db.AccountMovements.Any(other => other.TransactionId == movement.TransactionId
                    && other.AccountKind != movement.AccountKind
                    && (other.AccountKind == AccountKind.Safe || other.AccountKind == AccountKind.Bank)),
                IsRevenue = db.AccountMovements.Any(other => other.TransactionId == movement.TransactionId
                    && other.AccountKind == AccountKind.Revenue),
                IsExpense = movement.OperationType == OperationType.Payout
                    || db.AccountMovements.Any(other => other.TransactionId == movement.TransactionId
                        && other.AccountKind == AccountKind.Expense),
                Attribute = (
                    from other in db.AccountMovements
                    join category in db.Categories on other.CategoryId equals category.Id
                    where other.TransactionId == movement.TransactionId
                        && (other.AccountKind == AccountKind.Expense || other.AccountKind == AccountKind.Revenue)
                    select category.Name).FirstOrDefault(),
            };

        var opening = await movements.Where(row => row.OccurredAt < start
                || row.OperationType == OperationType.Opening && row.OccurredAt == start)
            .GroupBy(static row => row.AccountKind)
            .Select(static group => new { Account = group.Key, Balance = group.Sum(row => (long)row.SignedAmount) })
            .ToDictionaryAsync(static row => row.Account, static row => row.Balance, cancellationToken);
        var lines = await movements.Where(row => row.OccurredAt >= start && row.OccurredAt < end
                && (row.OperationType != OperationType.Opening || row.OccurredAt > start))
            .ToListAsync(cancellationToken);
        var inTransit = await (
            from receipt in db.BankReceipts
            join movement in db.AccountMovements on receipt.TransactionId equals movement.TransactionId
            where movement.AccountKind == AccountKind.Bank && !movement.IsCancelled && movement.OccurredAt < end
                && (receipt.ConfirmedAt == null || (receipt.CreditedAt ?? receipt.ConfirmedAt) >= end)
            orderby movement.OccurredAt descending, movement.EntryId descending
            select new
            {
                movement.OperationId,
                movement.OccurredAt,
                Amount = movement.SignedAmount,
                movement.Note,
                movement.Comment,
            }).ToListAsync(cancellationToken);
        var typeNames = await TypeNamesAsync(db, cancellationToken);
        await snapshot.CommitAsync(cancellationToken);

        var safe = opening.GetValueOrDefault(AccountKind.Safe);
        var bank = opening.GetValueOrDefault(AccountKind.Bank);
        var entries = (
            from line in lines
            group line by new { line.OccurredAt, line.OperationId, line.OperationType, line.Comment } into operation
            orderby operation.Key.OccurredAt, operation.Key.OperationId
            select new
            {
                operation.Key.OperationId,
                operation.Key.OccurredAt,
                Name = typeNames[operation.Key.OperationType],
                Revenue = operation.Where(static line => line.IsRevenue && line.Attribute != null).Sum(static line => (long)line.SignedAmount),
                Expenses = operation.Where(static line => line.IsExpense && (line.Attribute != null || line.OperationType == OperationType.Payout))
                    .Sum(static line => -(long)line.SignedAmount),
                OtherChange = operation.Where(static line => !line.IsTransfer && line.Attribute == null && line.OperationType != OperationType.Payout)
                    .Sum(static line => (long)line.SignedAmount),
                operation.Key.Comment,
                Notes = operation.Select(static line => line.Note).Where(static note => !string.IsNullOrWhiteSpace(note))
                    .Distinct().Order().ToArray(),
                SafeChange = operation.Where(static line => line.AccountKind == AccountKind.Safe).Sum(static line => (long)line.SignedAmount),
                BankChange = operation.Where(static line => line.AccountKind == AccountKind.Bank).Sum(static line => (long)line.SignedAmount),
            }).ToArray();

        var detail = lines.OrderByDescending(static row => row.OccurredAt)
            .ThenByDescending(static row => row.OperationId)
            .Select(row => new
            {
                row.OperationId,
                row.OccurredAt,
                IsSafe = row.AccountKind == AccountKind.Safe,
                Amount = row.SignedAmount,
                IsObligation = row.CategoryId == SystemCategories.SafeObligation.Id || row.CategoryId == SystemCategories.BankObligation.Id,
                Group = row.OperationType == OperationType.Opening ? "opening"
                    : row.IsTransfer ? "transfer"
                    : row.CategoryId == SystemCategories.BankFee.Id ? "fee"
                    : row.CategoryId == SystemCategories.SafeShortage.Id ? "shortage"
                    : row.OperationType == OperationType.Payout ? "payroll"
                    : (row.IsRevenue || row.IsExpense) && row.Attribute == null ? "other"
                    : row.SignedAmount > 0 ? "income" : "expense",
                Attribute = row.OperationType == OperationType.Payout ? "ФОТ"
                    : (row.IsRevenue || row.IsExpense) ? row.Attribute ?? Category.UnassignedAttribute : null,
                Note = row.Note ?? typeNames[row.OperationType],
                row.Comment,
            }).ToArray();

        var bankRevenue = lines.Where(static row => row.AccountKind == AccountKind.Bank && row.SignedAmount > 0
            && row.IsRevenue && !row.IsTransfer).ToArray();
        // В учёте зачисление эквайринга хранится до комиссии. Комиссия проводится отдельным расходом.
        var reserveBase = bankRevenue.Where(static row => row.Attribute != null).Sum(static row => (long)row.SignedAmount);
        var unassignedBankIncome = bankRevenue.Where(static row => row.Attribute == null).Sum(static row => (long)row.SignedAmount);

        return TypedResults.Ok(new
        {
            OpeningSafe = safe,
            OpeningBank = bank,
            Entries = entries,
            Movements = detail,
            InTransit = inTransit,
            settings.TimeZoneId,
            UsnBankReserve = settings.UsnBankReservePercent is { } rate ? new
            {
                Rate = rate,
                BankRevenue = reserveBase,
                Amount = decimal.Ceiling(reserveBase * rate / 100m),
                UnassignedBankIncome = unassignedBankIncome,
            } : null,
        });
    }

    // ---- Операции ----

    private sealed record ShiftListItem(
        Guid OperationId, DateTimeOffset ClosedAt, int Revenue, int CashFloat,
        int SkladRevenue, int LangameRevenue, int CashDiscrepancy, int SafeDiscrepancy, bool IsCancelled);

    private static async Task<IResult> GetShiftsAsync(int? offset, SmenaDbContext db, CancellationToken cancellationToken)
    {
        var shifts = await (
            from shift in db.Shifts
            join operation in db.Operations on shift.OperationId equals operation.Id
            orderby shift.ClosedAt descending, shift.Id descending
            select new ShiftListItem(
                operation.Id,
                shift.ClosedAt,
                shift.FactCash - shift.CashFloat + shift.FactNonCash,
                shift.CashFloat,
                shift.SkladCash + shift.SkladNonCash,
                shift.LangameCash + shift.LangameNonCash,
                shift.CashDiscrepancy,
                shift.SafeDiscrepancy,
                operation.CancelledAt != null))
            .Skip(Math.Max(0, offset ?? 0))
            .Take(DefaultListSize + 1)
            .ToListAsync(cancellationToken);

        var page = shifts.Take(DefaultListSize).ToArray();
        var ids = page.Select(static shift => shift.OperationId).ToArray();
        var messages = await ShiftReportMessages(db)
            .Where(message => message.OperationId.HasValue && ids.Contains(message.OperationId.Value))
            .OrderBy(static message => message.Sequence)
            .Select(static message => new { message.OperationId, message.Status, message.LastError })
            .ToListAsync(cancellationToken);
        var byShift = messages.ToLookup(static message => message.OperationId);
        return TypedResults.Ok(new
        {
            items = page.Select(shift => new
            {
                shift.OperationId, shift.ClosedAt, shift.Revenue, shift.CashFloat, shift.SkladRevenue,
                shift.LangameRevenue, shift.CashDiscrepancy, shift.SafeDiscrepancy, shift.IsCancelled,
                telegram = byShift[shift.OperationId].Select(static message => new
                {
                    status = message.Status.ToString(),
                    error = message.LastError,
                }),
            }),
            hasMore = shifts.Count > DefaultListSize,
        });
    }

    private static IQueryable<OutboxMessage> ShiftReportMessages(SmenaDbContext db) =>
        db.OutboxMessages.Where(static message => message.ReplyToSequence == null
            && (message.PhotosShiftId != null || message.Text.Contains("== программные данные ==")));

    private static async Task<IResult> RetryShiftTelegramAsync(
        Guid id, SmenaDbContext db, IOptions<TelegramOptions> options, TimeProvider time,
        CancellationToken cancellationToken)
    {
        if (!options.Value.IsConfigured)
        {
            return RootEndpoints.Rejected("На сервере не настроен токен Telegram.");
        }

        var now = time.GetUtcNow();
        var updated = await ShiftReportMessages(db)
            .Where(message => message.OperationId == id
                && db.Shifts.Any(shift => shift.OperationId == id)
                && db.Operations.Any(operation => operation.Id == id && operation.CancelledAt == null)
                && (message.Status == OutboxStatus.Failed
                    || (message.Status == OutboxStatus.Pending && message.NextAttemptAt > now
                        && message.LastError != null && !message.LastError.StartsWith("Telegram 429:"))))
            .ExecuteUpdateAsync(setters => setters
                .SetProperty(message => message.Status, OutboxStatus.Pending)
                .SetProperty(message => message.NextAttemptAt, now)
                .SetProperty(message => message.LastError, (string?)null), cancellationToken);

        return TypedResults.Ok(new { queued = updated });
    }

    private static async Task<IResult> GetOperationsAsync(
        OperationType? type,
        bool? cancelled,
        int? take,
        SmenaDbContext db,
        CancellationToken cancellationToken)
    {
        var query = db.Operations.AsNoTracking();

        if (type is { } wantedType)
        {
            query = query.Where(operation => operation.Type == wantedType);
        }

        if (cancelled is { } wantCancelled)
        {
            query = query.Where(operation => (operation.CancelledAt != null) == wantCancelled);
        }

        var operations = await query
            .OrderByDescending(static operation => operation.OccurredAt)
            .ThenByDescending(static operation => operation.Id)
            .Take(Math.Clamp(take ?? DefaultListSize, 1, MaxListSize))
            .Include(static operation => operation.Transactions.OrderBy(transaction => transaction.Position))
            .ToListAsync(cancellationToken);

        var typeNames = await TypeNamesAsync(db, cancellationToken);

        return TypedResults.Ok(operations.ConvertAll(operation => new OperationListItem(
            operation.Id,
            operation.Type,
            typeNames[operation.Type],
            operation.OccurredAt,
            operation.Comment,
            operation.ActorName,
            operation.IsCancelled,
            operation.Transactions.Select(static transaction => new OperationLineResponse(transaction.Amount, transaction.Note)).ToArray())));
    }

    private static async Task<IResult> GetOperationAsync(Guid id, SmenaDbContext db, CancellationToken cancellationToken)
    {
        var operation = await db.Operations
            .AsNoTracking()
            .Include(static o => o.Transactions.OrderBy(transaction => transaction.Position))
            .ThenInclude(static transaction => transaction.Entries.OrderBy(entry => entry.Id))
            .AsSplitQuery()
            .FirstOrDefaultAsync(o => o.Id == id, cancellationToken);

        if (operation is null)
        {
            return TypedResults.NotFound();
        }

        var entries = operation.Transactions.SelectMany(static transaction => transaction.Entries).ToArray();
        var accountIds = entries.Select(static entry => entry.AccountId).Distinct().ToArray();
        var categoryIds = entries.Select(static entry => entry.CategoryId).OfType<int>().Distinct().ToArray();

        var accountNames = await db.Accounts
            .AsNoTracking()
            .Where(account => accountIds.Contains(account.Id))
            .ToDictionaryAsync(static account => account.Id, static account => account.Name, cancellationToken);
        var categoryNames = await db.Categories
            .AsNoTracking()
            .Where(category => categoryIds.Contains(category.Id))
            .ToDictionaryAsync(static category => category.Id, static category => category.Name, cancellationToken);

        var transactions = operation.Transactions
            .Select(transaction => new TransactionResponse(
                transaction.Amount,
                transaction.Note,
                transaction.Entries
                    .Select(entry => new EntryResponse(
                        accountNames[entry.AccountId],
                        (int)entry.Direction,
                        entry.CategoryId is { } categoryId ? categoryNames[categoryId] : null))
                    .ToArray()))
            .ToArray();

        var typeNames = await TypeNamesAsync(db, cancellationToken);
        ExpenseCategoryEdit? expenseCategory = null;
        if (FindEditableExpense(operation) is { } edit)
        {
            var choices = await EditableExpenseCategories(db, edit.Kind)
                .OrderBy(static category => category.Name)
                .Select(static category => new ExpenseCategoryChoice(category.Id, category.Name))
                .ToListAsync(cancellationToken);
            expenseCategory = new ExpenseCategoryEdit(edit.Source.CategoryId, choices);
        }

        OperationAttributeResponse? attribute = null;
        if (FindManualAttribute(operation) is { } manual)
        {
            var choices = await Category.ManualAttributes(db.Categories.AsNoTracking(), manual.Kind)
                .OrderBy(category => category.Name)
                .Select(category => new ExpenseCategoryChoice(category.Id, category.Name))
                .ToListAsync(cancellationToken);
            attribute = new OperationAttributeResponse(manual.Entry.CategoryId,
                manual.Entry.CategoryId is { } idValue ? categoryNames[idValue] : null, choices);
        }

        return TypedResults.Ok(new OperationDetail(
            operation.Id,
            operation.Type,
            typeNames[operation.Type],
            operation.OccurredAt,
            operation.Comment,
            operation.ActorName,
            operation.CancelledAt,
            operation.CancelledBy,
            operation.CancelReason,
            transactions,
            await LoadShiftAsync(db, operation.Id, cancellationToken),
            expenseCategory,
            attribute));
    }

    private static async Task<ShiftDetail?> LoadShiftAsync(SmenaDbContext db, Guid operationId, CancellationToken cancellationToken)
    {
        var shift = await db.Shifts
            .AsNoTracking()
            .Include(static s => s.Employees.OrderBy(employee => employee.Position))
            .FirstOrDefaultAsync(s => s.OperationId == operationId, cancellationToken);

        if (shift is null)
        {
            return null;
        }

        var employeeIds = shift.Employees.Select(static employee => employee.EmployeeId).ToArray();
        var names = await db.Employees
            .AsNoTracking()
            .Where(employee => employeeIds.Contains(employee.Id))
            .ToDictionaryAsync(static employee => employee.Id, static employee => employee.Name, cancellationToken);

        var photos = await db.Photos
            .AsNoTracking()
            .Where(photo => photo.ShiftId == shift.Id)
            .OrderBy(static photo => photo.Id)
            .Select(static photo => new PhotoResponse(photo.Id, photo.TakenAt, photo.IsStale, photo.UploadedAt, photo.PastedAtCashier))
            .ToListAsync(cancellationToken);

        return new ShiftDetail(
            shift.Id,
            shift.FactCash,
            shift.FactNonCash,
            shift.SkladCash,
            shift.SkladNonCash,
            shift.LangameCash,
            shift.LangameNonCash,
            shift.FactSafe,
            shift.ExpectedSafe,
            shift.CashFloat,
            shift.CashDiscrepancy,
            shift.SafeDiscrepancy,
            shift.ShortageReason,
            shift.Employees
                .Select(employee => new ShiftEmployeeDetail(names[employee.EmployeeId], employee.Hours, employee.HourlyRate, employee.Minus))
                .ToArray(),
            photos);
    }

    /// <summary>Снимок, приложенный к смене. Непривязанные фото панель не показывает.</summary>
    private static async Task<IResult> GetPhotoAsync(
        Guid id,
        HttpContext context,
        PhotoStorage storage,
        SmenaDbContext db,
        CancellationToken cancellationToken)
    {
        var path = await db.Photos
            .Where(photo => photo.Id == id && photo.ShiftId != null)
            .Select(static photo => photo.Path)
            .FirstOrDefaultAsync(cancellationToken);

        return path is null ? TypedResults.NotFound() : PhotoEndpoints.PhotoFile(storage, path, context);
    }

    private static async Task<IResult> CancelOperationAsync(
        Guid id,
        CancelRequest request,
        ClaimsPrincipal user,
        OperationCancelService cancellation,
        CancellationToken cancellationToken)
    {
        var error = await cancellation.CancelAsync(id, request.Reason, RootEndpoints.RootActor(user), cancellationToken);
        return error is null ? TypedResults.NoContent() : RootEndpoints.Rejected(error);
    }

    private static Task<Dictionary<OperationType, string>> TypeNamesAsync(SmenaDbContext db, CancellationToken cancellationToken) =>
        db.Set<OperationTypeRow>().AsNoTracking().ToDictionaryAsync(static row => row.Id, static row => row.Name, cancellationToken);

    // ---- Денежные операции root ----

    private static Task<IResult> PayoutAsync(
        RootPayoutRequest request,
        [FromHeader(Name = CashierEndpoints.IdempotencyHeader)] string? key,
        ClaimsPrincipal user,
        RootOperationService operations,
        CancellationToken cancellationToken) =>
        RunAsync(key, requestKey => operations.PayoutAsync(
            request.EmployeeId, request.Amount, request.FromBank, request.IsSalary, request.AllowOverdraft,
            request.Comment, requestKey, RootEndpoints.RootActor(user), cancellationToken));

    private static Task<IResult> FineAsync(
        EmployeeAmountRequest request,
        [FromHeader(Name = CashierEndpoints.IdempotencyHeader)] string? key,
        ClaimsPrincipal user,
        RootOperationService operations,
        CancellationToken cancellationToken) =>
        RunAsync(key, requestKey => operations.FineAsync(
            request.EmployeeId, request.Amount, request.Comment, requestKey, RootEndpoints.RootActor(user), cancellationToken));

    private static Task<IResult> BonusAsync(
        EmployeeAmountRequest request,
        [FromHeader(Name = CashierEndpoints.IdempotencyHeader)] string? key,
        ClaimsPrincipal user,
        RootOperationService operations,
        CancellationToken cancellationToken) =>
        RunAsync(key, requestKey => operations.BonusAsync(
            request.EmployeeId, request.Amount, request.Comment, requestKey, RootEndpoints.RootActor(user), cancellationToken));

    private static Task<IResult> InventoryAsync(
        InventoryRequest request,
        [FromHeader(Name = CashierEndpoints.IdempotencyHeader)] string? key,
        ClaimsPrincipal user,
        RootOperationService operations,
        CancellationToken cancellationToken) =>
        RunAsync(key, requestKey => operations.InventoryAsync(
            request.EmployeeIds ?? [], request.TotalAmount, request.Comment, requestKey, RootEndpoints.RootActor(user), cancellationToken));

    private static Task<IResult> OpeningAsync(
        OpeningRequest request,
        [FromHeader(Name = CashierEndpoints.IdempotencyHeader)] string? key,
        ClaimsPrincipal user,
        RootOperationService operations,
        CancellationToken cancellationToken) =>
        RunAsync(key, requestKey => operations.OpeningAsync(
            request, requestKey, RootEndpoints.RootActor(user), cancellationToken));

    private static Task<IResult> MoveBankAsync(
        bool isIncome,
        SafeMoveRequest request,
        string? key,
        ClaimsPrincipal user,
        CashOperationService operations,
        CancellationToken cancellationToken) =>
        RunAsync(key, requestKey => operations.MoveBankAsync(
            isIncome, request, requestKey, RootEndpoints.RootActor(user), cancellationToken));

    private static async Task<IResult> RunAsync(string? key, Func<Guid, Task<CashOperationResult>> run)
    {
        if (!Guid.TryParse(key, out var requestKey) || requestKey == Guid.Empty)
        {
            return TypedResults.BadRequest(new ErrorResponse(
                $"Нужен заголовок {CashierEndpoints.IdempotencyHeader} с уникальным UUID запроса."));
        }

        var result = await run(requestKey);
        return result.OperationId is { } operationId
            ? TypedResults.Ok(new OperationDoneResponse(operationId, result.Replayed))
            : RootEndpoints.Rejected(result.Error ?? "Операция отклонена.");
    }

    // ---- Зачисления в банк ----

    private static async Task<IResult> GetReceiptsAsync(
        bool? pending,
        SmenaDbContext db,
        TimeProvider time,
        CancellationToken cancellationToken)
    {
        var now = time.GetUtcNow();

        var query =
            from receipt in db.BankReceipts.AsNoTracking()
            join transaction in db.Transactions on receipt.TransactionId equals transaction.Id
            join operation in db.Operations on transaction.OperationId equals operation.Id
            join channel in db.ReceiptChannels on receipt.Channel equals channel.Id
            where operation.CancelledAt == null
            select new { receipt, transaction.Amount, transaction.Note, OperationId = operation.Id, operation.OccurredAt, Channel = channel.Name };

        if (pending == true)
        {
            query = query.Where(row => row.receipt.ConfirmedAt == null);
        }

        var rows = await query
            .OrderByDescending(row => row.OccurredAt)
            .Take(MaxListSize)
            .ToListAsync(cancellationToken);

        return TypedResults.Ok(rows.ConvertAll(row => new ReceiptResponse(
            row.receipt.Id,
            row.OperationId,
            row.Channel,
            row.Note,
            row.Amount,
            row.OccurredAt,
            row.receipt.ExpectedAt,
            row.receipt.ExpectedAmount,
            row.receipt.ConfirmedAt,
            row.receipt.CreditedAt,
            row.receipt.ConfirmedAmount,
            IsDue: !row.receipt.IsConfirmed && (row.receipt.ExpectedAt is not { } expectedAt || expectedAt <= now))));
    }

    private static async Task<IResult> ConfirmReceiptAsync(
        Guid id,
        ReceiptConfirmRequest request,
        ClaimsPrincipal user,
        BankReceiptService receipts,
        CancellationToken cancellationToken)
    {
        var confirmation = await receipts.ConfirmAsync(
            id, request.Amount, RootEndpoints.RootActor(user), request.CreditedAt, cancellationToken);
        return confirmation.IsConfirmed
            ? TypedResults.Ok(new ReceiptConfirmResponse(confirmation.Fee))
            : RootEndpoints.Rejected(confirmation.Error!);
    }

    private static async Task<IResult> UnconfirmReceiptAsync(
        Guid id,
        ClaimsPrincipal user,
        OperationCancelService cancellation,
        CancellationToken cancellationToken)
    {
        var error = await cancellation.UnconfirmReceiptAsync(id, RootEndpoints.RootActor(user), cancellationToken);
        return error is null ? TypedResults.NoContent() : RootEndpoints.Rejected(error);
    }

    // ---- Категории ----

    private static async Task<IResult> GetCategoriesAsync(CategoryKind? kind, SmenaDbContext db, CancellationToken cancellationToken)
    {
        var categories = await db.Categories
            .AsNoTracking()
            .Where(category => kind == null || category.Kind == kind)
            .OrderBy(static category => category.Kind)
            .ThenBy(static category => category.IsArchived)
            .ThenBy(static category => category.Name)
            .ToListAsync(cancellationToken);

        var accountNames = await db.Accounts
            .AsNoTracking()
            .Where(static account => account.EmployeeId == null)
            .ToDictionaryAsync(static account => account.Id, static account => account.Name, cancellationToken);
        var categoryNames = categories.ToDictionary(static category => category.Id, static category => category.Name);

        if (kind is not null)
        {
            // При фильтре по справочнику категории второго счёта в выборку не попали.
            var counterIds = categories.Select(static category => category.CounterCategoryId).OfType<int>().Distinct().ToArray();
            foreach (var (id, name) in await db.Categories
                         .AsNoTracking()
                         .Where(category => counterIds.Contains(category.Id))
                         .ToDictionaryAsync(static category => category.Id, static category => category.Name, cancellationToken))
            {
                categoryNames[id] = name;
            }
        }

        return TypedResults.Ok(categories.ConvertAll(category => new RootCategoryResponse(
            category.Id,
            category.Kind,
            category.Name,
            category.IsSystem,
            category.IsArchived,
            category.CounterAccountId is { } accountId ? accountNames.GetValueOrDefault(accountId) : null,
            category.CounterCategoryId is { } categoryId ? categoryNames.GetValueOrDefault(categoryId) : null,
            category.IsCustomOpex || category.Code?.Contains(".opex.", StringComparison.Ordinal) == true,
            Category.CanAssignAttribute(category))));
    }

    private static async Task<IResult> CreateCategoryAsync(CategoryCreateRequest request, SmenaDbContext db, CancellationToken cancellationToken)
    {
        if (!Enum.IsDefined(request.Kind))
        {
            return RootEndpoints.Rejected("Неизвестный справочник категорий.");
        }

        var name = request.Name?.Trim();
        if (string.IsNullOrEmpty(name) || name.Length > Category.NameLength)
        {
            return RootEndpoints.Rejected($"Укажите название категории (до {Category.NameLength} символов).");
        }

        if ((request.Kind == CategoryKind.Expense || request.Kind == CategoryKind.Revenue)
            && string.Equals(name, Category.UnassignedAttribute, StringComparison.OrdinalIgnoreCase))
        {
            return RootEndpoints.Rejected("Название «Остальное» используется для операций без атрибута.");
        }

        var category = Category.Create(request.Kind, name);

        // Второй счёт имеет смысл только у категорий сейфа и банка: по нему
        // операция с такой категорией сама получается сбалансированной.
        var ownAccount = request.Kind.Account();
        if (ownAccount is AccountKind.Safe or AccountKind.Bank)
        {
            AccountRef? counter = request.Counter switch
            {
                "expense" => SystemAccounts.Expense,
                "revenue" => SystemAccounts.Revenue,
                "bank" => SystemAccounts.Bank,
                "safe" => SystemAccounts.Safe,
                _ => null,
            };

            if (counter is not { } counterAccount || counterAccount.Kind == ownAccount)
            {
                return RootEndpoints.Rejected("Для категории сейфа или банка укажите второй счёт: расходы, выручка, банк или сейф.");
            }

            category.CounterAccountId = counterAccount.Id;

            // Для расходов и выручки нужна категория и на втором счёте — по ней строится P&L.
            // Берём одноимённую, а если её нет — создаём.
            var counterKind = counterAccount.Kind switch
            {
                AccountKind.Expense => CategoryKind.Expense,
                AccountKind.Revenue => CategoryKind.Revenue,
                _ => (CategoryKind?)null,
            };

            if (counterKind is { } kind)
            {
                var counterCategory = await db.Categories.FirstOrDefaultAsync(c => c.Kind == kind && c.Name == name, cancellationToken);
                if (counterCategory is null)
                {
                    counterCategory = Category.Create(kind, name);
                    db.Categories.Add(counterCategory);
                    await db.SaveChangesAsync(cancellationToken);
                }

                category.CounterCategoryId = counterCategory.Id;
            }
        }

        db.Categories.Add(category);

        try
        {
            await db.SaveChangesAsync(cancellationToken);
        }
        catch (DbUpdateException e) when (e.InnerException is PostgresException { SqlState: PostgresErrorCodes.UniqueViolation })
        {
            return RootEndpoints.Rejected("Категория с таким названием в этом справочнике уже есть.");
        }

        return TypedResults.Ok(new RootCategoryResponse(
            category.Id, category.Kind, category.Name, IsSystem: false, IsArchived: false, CounterAccount: null, CounterCategory: null,
            CanAssign: Category.CanAssignAttribute(category)));
    }

    private static async Task<IResult> UpdateCategoryAsync(
        int id,
        CategoryUpdateRequest request,
        SmenaDbContext db,
        CancellationToken cancellationToken)
    {
        var category = await db.Categories.FirstOrDefaultAsync(c => c.Id == id, cancellationToken);
        if (category is null)
        {
            return TypedResults.NotFound();
        }

        if (category.IsSystem)
        {
            return RootEndpoints.Rejected("Системную категорию нельзя менять: на неё опирается код.");
        }

        var name = request.Name?.Trim();
        if (string.IsNullOrEmpty(name) || name.Length > Category.NameLength)
        {
            return RootEndpoints.Rejected($"Укажите название категории (до {Category.NameLength} символов).");
        }

        if ((category.Kind == CategoryKind.Expense || category.Kind == CategoryKind.Revenue)
            && string.Equals(name, Category.UnassignedAttribute, StringComparison.OrdinalIgnoreCase) && name != category.Name)
        {
            return RootEndpoints.Rejected("Название «Остальное» используется для операций без атрибута.");
        }

        category.Name = name;
        category.IsArchived = request.IsArchived;

        try
        {
            await db.SaveChangesAsync(cancellationToken);
        }
        catch (DbUpdateException e) when (e.InnerException is PostgresException { SqlState: PostgresErrorCodes.UniqueViolation })
        {
            return RootEndpoints.Rejected("Категория с таким названием в этом справочнике уже есть.");
        }

        return TypedResults.NoContent();
    }
}
