using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Npgsql;
using Smena.Core.Accounting;
using Smena.Server.Accounting;
using Smena.Server.Database;

namespace Smena.Server.Root;

internal sealed record OpexItem(Guid Id, int CategoryId, DateOnly Date, int Amount, int Paid, Guid[]? OperationIds = null);

internal sealed record OpexPlan(Guid Revision, OpexItem[] Items)
{
    public static OpexPlan Read(string? json) =>
        json is null ? new(Guid.Empty, []) : JsonSerializer.Deserialize<OpexPlan>(json)!;
}

internal static class OpexEndpoints
{
    internal sealed record CreateArticleRequest(string? Name);
    private sealed class OpexPayment
    {
        public required AccountMovement Movement { get; init; }
        public required string Attribute { get; init; }
    }

    public static void MapOpexApi(this RouteGroupBuilder api)
    {
        api.MapGet("/opex", GetAsync);
        api.MapPut("/opex", SaveAsync);
        api.MapPost("/opex/categories", CreateArticleAsync);
    }

    internal static bool IsOpexAttribute(Category? category) => category is not null
        && (category.IsCustomOpex || category.Name == "Операционка"
            || category.Code?.StartsWith("expense.opex.", StringComparison.Ordinal) == true);

    private static IQueryable<OpexPayment> EligiblePayments(SmenaDbContext db) =>
        from movement in db.AccountMovements
        join counter in db.AccountMovements on movement.TransactionId equals counter.TransactionId
        join category in db.Categories on counter.CategoryId equals category.Id
        where !movement.IsCancelled && movement.SignedAmount < 0
            && (movement.AccountKind == AccountKind.Safe && movement.OperationType == OperationType.SafeExpense
                || movement.AccountKind == AccountKind.Bank && movement.OperationType == OperationType.BankExpense)
            && counter.AccountKind == AccountKind.Expense
            && (category.IsCustomOpex || category.Name == "Операционка"
                || EF.Functions.Like(category.Code, "expense.opex.%"))
        select new OpexPayment { Movement = movement, Attribute = category.Name };

    private static async Task<IResult> GetAsync(SmenaDbContext db, TimeProvider clock, CancellationToken cancellationToken)
    {
        var settings = await db.ClubSettings.AsNoTracking().SingleAsync(cancellationToken);
        var localNow = TimeZoneInfo.ConvertTime(clock.GetUtcNow(), settings.GetTimeZone());
        var payments = await EligiblePayments(db)
            .OrderByDescending(static row => row.Movement.OccurredAt).ThenByDescending(static row => row.Movement.EntryId)
            .Select(static row => new
            {
                row.Movement.OperationId,
                row.Movement.OccurredAt,
                row.Movement.Amount,
                row.Movement.Note,
                row.Movement.Comment,
                row.Attribute,
            })
            .ToListAsync(cancellationToken);
        return TypedResults.Ok(new
        {
            Plan = OpexPlan.Read(settings.OpexPlan),
            Today = DateOnly.FromDateTime(localNow.DateTime),
            Payments = payments,
        });
    }

    private static async Task<IResult> SaveAsync(OpexPlan request, SmenaDbContext db, Ledger ledger, CancellationToken cancellationToken)
    {
        if (request.Items is null || request.Items.Any(static item => item is null || item.Id == Guid.Empty
                || item.Date == default || item.Amount <= 0 || item.Paid < 0 || item.Paid > item.Amount
                || item.Paid != 0 && item.OperationIds is { Length: > 0 })
            || request.Items.DistinctBy(static item => item.Id).Count() != request.Items.Length)
        {
            return RootEndpoints.Rejected("Проверьте дату, сумму и оплаченную часть расходов OPEX.");
        }

        await using var transaction = await ledger.BeginAsync(cancellationToken);
        var settings = await db.ClubSettings.SingleAsync(cancellationToken);
        var previous = OpexPlan.Read(settings.OpexPlan);
        if (previous.Revision != request.Revision)
        {
            return RootEndpoints.Rejected("План OPEX уже изменился. Повторите правку после обновления.");
        }

        var operationIds = request.Items.SelectMany(static item => item.OperationIds ?? []).ToArray();
        if (operationIds.Distinct().Count() != operationIds.Length)
        {
            return RootEndpoints.Rejected("Один расход можно привязать только к одной строке плана OPEX.");
        }

        var oldLinks = previous.Items.ToDictionary(static item => item.Id);
        var newLinks = request.Items.SelectMany(item => (item.OperationIds ?? [])
            .Except(oldLinks.GetValueOrDefault(item.Id)?.OperationIds ?? [])).ToArray();
        if (newLinks.Length > 0 && await EligiblePayments(db).Where(row => newLinks.Contains(row.Movement.OperationId))
                .Select(static row => row.Movement.OperationId).Distinct().CountAsync(cancellationToken) != newLinks.Length)
        {
            return RootEndpoints.Rejected("Выберите действующую операцию расхода OPEX.");
        }

        var ids = request.Items.Select(static item => item.CategoryId).Distinct().ToArray();
        var validCount = await db.Categories.CountAsync(category => ids.Contains(category.Id)
            && category.Kind == CategoryKind.Expense
            && (category.IsCustomOpex || category.Code != null && EF.Functions.Like(category.Code, "expense.opex.%")), cancellationToken);
        if (validCount != ids.Length)
        {
            return RootEndpoints.Rejected("Выберите статью OPEX.");
        }

        var updated = request with { Revision = Guid.CreateVersion7() };
        settings.OpexPlan = JsonSerializer.Serialize(updated);
        await db.SaveChangesAsync(cancellationToken);
        await transaction.CommitAsync(cancellationToken);
        return TypedResults.Ok(updated);
    }

    private static async Task<IResult> CreateArticleAsync(CreateArticleRequest request, SmenaDbContext db, Ledger ledger,
        CancellationToken cancellationToken)
    {
        var name = request.Name?.Trim();
        if (string.IsNullOrEmpty(name) || name.Length > Category.NameLength)
        {
            return RootEndpoints.Rejected($"Введите название статьи до {Category.NameLength} символов.");
        }
        if (string.Equals(name, Category.UnassignedAttribute, StringComparison.OrdinalIgnoreCase))
        {
            return RootEndpoints.Rejected("Название «Остальное» используется для операций без атрибута.");
        }

        await using var transaction = await ledger.BeginAsync(cancellationToken);
        var expense = Category.Create(CategoryKind.Expense, name);
        expense.IsCustomOpex = true;
        db.Categories.Add(expense);

        try
        {
            await db.SaveChangesAsync(cancellationToken);
            await transaction.CommitAsync(cancellationToken);
        }
        catch (DbUpdateException e) when (e.InnerException is PostgresException { SqlState: PostgresErrorCodes.UniqueViolation })
        {
            return RootEndpoints.Rejected("Атрибут с таким названием уже есть в расходах.");
        }

        return TypedResults.Ok(new { expense.Id, expense.Name });
    }
}
