using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Smena.Core.Accounting;
using Smena.Server.Accounting;
using Smena.Server.Database;

namespace Smena.Server.Root;

internal sealed record PlannedObligation(Guid Id, string Name, int Amount, DateOnly DueDate, bool Monthly);

internal sealed record ObligationsPlan(
    Guid Revision, int PayrollAmount, int[] PayrollDays, PlannedObligation[] Items)
{
    public static ObligationsPlan Read(string? json) =>
        json is null ? new(Guid.Empty, 0, [], []) : JsonSerializer.Deserialize<ObligationsPlan>(json)!;
}

internal static class ObligationsEndpoints
{
    internal sealed record PaymentLink(Guid? ObligationId, DateOnly? Month, Guid? PreviousId, DateOnly? PreviousMonth);

    public static void MapObligationsApi(this RouteGroupBuilder api)
    {
        api.MapGet("/obligations", GetAsync);
        api.MapPut("/obligations", SaveAsync);
        api.MapPut("/obligations/payments/{id:guid}", LinkPaymentAsync);
    }

    private static IQueryable<AccountMovement> Expenses(SmenaDbContext db) =>
        db.AccountMovements.Where(entry => !entry.IsCancelled && entry.SignedAmount < 0
            && (entry.AccountKind == AccountKind.Safe && entry.OperationType == OperationType.SafeExpense
                || entry.AccountKind == AccountKind.Bank && entry.OperationType == OperationType.BankExpense)
            && db.AccountMovements.Any(counter => counter.TransactionId == entry.TransactionId
                && counter.AccountKind == AccountKind.Expense));

    private static bool IsScheduled(PlannedObligation item, DateOnly month)
    {
        var firstMonth = new DateOnly(item.DueDate.Year, item.DueDate.Month, 1);
        return month.Day == 1 && (month == firstMonth || item.Monthly && month > firstMonth);
    }

    private static async Task<IResult> LinkPaymentAsync(Guid id, PaymentLink link, SmenaDbContext db,
        Ledger ledger, CancellationToken cancellationToken)
    {
        await using var transaction = await ledger.BeginAsync(cancellationToken);
        if (!await Expenses(db).AnyAsync(entry => entry.OperationId == id, cancellationToken))
            return RootEndpoints.Rejected("Выберите действующий расход из сейфа или с банковского счёта.");

        var operation = await db.Operations.SingleAsync(op => op.Id == id, cancellationToken);
        if (operation.ObligationId == link.ObligationId && operation.ObligationMonth == link.Month)
            return TypedResults.NoContent();
        if (operation.ObligationId != link.PreviousId || operation.ObligationMonth != link.PreviousMonth)
            return RootEndpoints.Rejected("Привязка уже изменилась. Обновите список оплат.");
        if (link.ObligationId is null != (link.Month is null))
            return RootEndpoints.Rejected("Укажите обязательство и месяц платежа.");
        if (link.Month is { } month)
        {
            var settings = await db.ClubSettings.AsNoTracking().SingleAsync(cancellationToken);
            if (!ObligationsPlan.Read(settings.ObligationsPlan).Items.Any(item =>
                    item.Id == link.ObligationId && IsScheduled(item, month)))
                return RootEndpoints.Rejected("На этот месяц выбранное обязательство не запланировано.");
        }

        operation.SetObligation(link.ObligationId, link.Month);
        await db.SaveChangesAsync(cancellationToken);
        await transaction.CommitAsync(cancellationToken);
        return TypedResults.NoContent();
    }

    private static async Task<IResult> GetAsync(SmenaDbContext db, TimeProvider clock, CancellationToken cancellationToken)
    {
        var settings = await db.ClubSettings.AsNoTracking().SingleAsync(cancellationToken);
        var zone = settings.GetTimeZone();
        var now = TimeZoneInfo.ConvertTime(clock.GetUtcNow(), zone);
        var month = new DateTime(now.Year, now.Month, 1);
        var start = TimeZoneInfo.ConvertTimeToUtc(month, zone);
        var until = TimeZoneInfo.ConvertTimeToUtc(month.AddMonths(1), zone);
        var entries = db.AccountMovements.Where(static entry => entry.AccountKind == AccountKind.Employee && !entry.IsCancelled);
        var balances = await entries.GroupBy(static entry => entry.AccountId)
            .Select(static group => group.Sum(entry => (long)entry.SignedAmount))
            .ToListAsync(cancellationToken);
        var settlement = await entries.Where(entry => entry.OccurredAt >= start && entry.OccurredAt < until
                && (entry.OperationType == OperationType.Payout || entry.CategoryId == SystemCategories.EmployeeShortage.Id))
            .GroupBy(static entry => entry.OperationType == OperationType.Payout)
            .Select(static group => new { IsPayout = group.Key, Amount = group.Sum(entry => -(long)entry.SignedAmount) })
            .ToListAsync(cancellationToken);

        var payments = await (from entry in Expenses(db)
            join op in db.Operations on entry.OperationId equals op.Id
            orderby entry.OccurredAt descending, op.Id
            select new { entry.OperationId, entry.OccurredAt, entry.Comment, entry.Amount, Category = entry.Note,
                IsSafe = entry.AccountKind == AccountKind.Safe, op.ObligationId, Month = op.ObligationMonth })
            .ToListAsync(cancellationToken);
        return TypedResults.Ok(new
        {
            Payments = payments,
            Plan = ObligationsPlan.Read(settings.ObligationsPlan),
            Today = DateOnly.FromDateTime(now.DateTime),
            PayrollDebt = balances.Where(static balance => balance > 0).Sum(),
            PayrollPaid = settlement.SingleOrDefault(static row => row.IsPayout)?.Amount ?? 0,
            PayrollOffset = settlement.SingleOrDefault(static row => !row.IsPayout)?.Amount ?? 0,
        });
    }

    private static async Task<IResult> SaveAsync(
        ObligationsPlan request, SmenaDbContext db, Ledger ledger, CancellationToken cancellationToken)
    {
        if (request.PayrollAmount < 0 || request.PayrollDays is null
            || request.PayrollDays.Any(static day => day is < 1 or > 31)
            || request.Items is null
            || request.Items.Any(static item => item is null || item.Id == Guid.Empty
                || string.IsNullOrWhiteSpace(item.Name) || item.Name.Trim().Length > 120
                || item.Amount <= 0 || item.DueDate == default)
            || request.Items.DistinctBy(static item => item.Id).Count() != request.Items.Length)
        {
            return RootEndpoints.Rejected("Проверьте суммы, названия и даты выплат.");
        }

        await using var transaction = await ledger.BeginAsync(cancellationToken);
        var settings = await db.ClubSettings.SingleAsync(cancellationToken);
        if (ObligationsPlan.Read(settings.ObligationsPlan).Revision != request.Revision)
        {
            return RootEndpoints.Rejected("План уже изменился. Откройте вкладку заново и повторите правку.");
        }

        var allocated = await db.Operations.Where(op => op.CancelledAt == null && op.ObligationId != null)
            .Select(op => new { op.ObligationId, op.ObligationMonth }).Distinct().ToListAsync(cancellationToken);
        if (allocated.Any(link => !request.Items.Any(item => item.Id == link.ObligationId
                && link.ObligationMonth is { } month && IsScheduled(item, month))))
            return RootEndpoints.Rejected("У обязательства есть привязанные оплаты. Сначала снимите привязку для исключаемых месяцев.");

        var updated = request with
        {
            Revision = Guid.CreateVersion7(),
            PayrollDays = request.PayrollDays.Distinct().Order().ToArray(),
            Items = request.Items.Select(static item => item with { Name = item.Name.Trim() }).ToArray(),
        };
        settings.ObligationsPlan = JsonSerializer.Serialize(updated);
        await db.SaveChangesAsync(cancellationToken);
        await transaction.CommitAsync(cancellationToken);
        return TypedResults.Ok(updated);
    }
}
