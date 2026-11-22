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
    public static void MapObligationsApi(this RouteGroupBuilder api)
    {
        api.MapGet("/obligations", GetAsync);
        api.MapPut("/obligations", SaveAsync);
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

        return TypedResults.Ok(new
        {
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
