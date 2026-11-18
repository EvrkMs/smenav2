using System.Threading.RateLimiting;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.AspNetCore.Diagnostics.HealthChecks;
using Microsoft.AspNetCore.HttpOverrides;
using Microsoft.AspNetCore.RateLimiting;
using Smena.Server.Accounting;
using Smena.Server.Banking;
using Smena.Server.Cashier;
using Smena.Server.Database;
using Smena.Server.MiniApp;
using Smena.Server.Notifications;
using Smena.Server.Photos;
using Smena.Server.Root;
using Smena.Server.Shifts;
using Smena.Server.Stock;

var builder = WebApplication.CreateBuilder(args);

builder.Services.AddProblemDetails();
builder.Services.ConfigureHttpJsonOptions(static options =>
{
    options.SerializerOptions.TypeInfoResolverChain.Insert(0, ApiJsonContext.Default);
    options.SerializerOptions.TypeInfoResolverChain.Insert(1, RootJsonContext.Default);
    options.SerializerOptions.TypeInfoResolverChain.Insert(2, MiniAppJsonContext.Default);
});

// За Caddy запрос приходит по http: без X-Forwarded-Proto cookie панели и
// ограничение частоты входов видели бы адрес прокси вместо адреса клиента.
// По умолчанию ASP.NET доверяет заголовкам только от loopback; в контейнере
// доступ к приложению есть только из сети caddy, поэтому доверие включается
// явно настройкой ForwardedHeaders__TrustAll=true.
builder.Services.Configure<ForwardedHeadersOptions>(options =>
{
    options.ForwardedHeaders = ForwardedHeaders.XForwardedFor | ForwardedHeaders.XForwardedProto;
    if (string.Equals(builder.Configuration["ForwardedHeaders:TrustAll"], "true", StringComparison.OrdinalIgnoreCase))
    {
        options.KnownIPNetworks.Clear();
        options.KnownProxies.Clear();
    }
});

// Неразборчивое тело запроса — всегда ответ 400, в том числе в Development:
// по умолчанию там бросается исключение, и клиент получает 500.
builder.Services.Configure<RouteHandlerOptions>(static options => options.ThrowOnBadRequest = false);

// Ключи, которыми подписана cookie панели. По умолчанию они живут в профиле
// пользователя, а в контейнере он пропадает при каждом пересоздании — root пришлось
// бы входить заново после каждого обновления. В контейнере задаётся каталог на томе.
if (builder.Configuration["DataProtection:KeysPath"] is { Length: > 0 } keysPath)
{
    builder.Services.AddDataProtection()
        .SetApplicationName("Smena")
        .PersistKeysToFileSystem(new DirectoryInfo(keysPath));
}

builder.Services.AddSingleton(TimeProvider.System);
builder.Services.AddSmenaDatabase();

// Вход в панель — единственный публичный адрес с паролем, поэтому помимо
// блокировки после 5 ошибок ограничиваем частоту запросов с одного адреса.
builder.Services.AddRateLimiter(options =>
{
    options.RejectionStatusCode = StatusCodes.Status429TooManyRequests;
    options.AddPolicy(RootSetup.LoginRateLimitPolicy, static context =>
        RateLimitPartition.GetFixedWindowLimiter(
            context.Connection.RemoteIpAddress?.ToString() ?? "unknown",
            static _ => new FixedWindowRateLimiterOptions
            {
                PermitLimit = 10,
                Window = TimeSpan.FromMinutes(1),
                QueueProcessingOrder = QueueProcessingOrder.OldestFirst,
                QueueLimit = 0,
            }));
});

builder.Services.AddCashierAuthentication();
builder.Services.AddRootAuthentication(builder.Environment.IsDevelopment());
builder.Services.AddMiniAppAuthentication();
builder.Services.AddScoped<Ledger>();
builder.Services.AddNotifications();
builder.Services.AddPhotos();
builder.Services.AddStock();
builder.Services.AddScoped<BankReceiptService>();
builder.Services.AddScoped<ShiftService>();
builder.Services.AddScoped<CashOperationService>();
builder.Services.AddScoped<RootOperationService>();
builder.Services.AddScoped<OperationCancelService>();
builder.Services.AddHealthChecks()
    .AddDbContextCheck<SmenaDbContext>(name: "database", tags: [HealthTags.Ready]);

var app = builder.Build();

app.UseForwardedHeaders();
app.UseExceptionHandler();
app.UseStatusCodePages();
app.UseRateLimiter();
app.UseStaticFiles();
app.UseAuthentication();
app.UseAuthorization();

// live — процесс жив; ready — можно принимать запросы (база доступна).
app.MapHealthChecks("/health/live", new HealthCheckOptions { Predicate = static _ => false });
app.MapHealthChecks("/health/ready", new HealthCheckOptions
{
    Predicate = static check => check.Tags.Contains(HealthTags.Ready),
});
app.MapCashierApi();
app.MapPhotoApi();
app.MapStockApi();
app.MapRootApi();
app.MapMiniAppApi();
app.MapCashierUi();

await app.MigrateDatabaseAsync();
await app.EnsureBootstrapDeviceAsync();
await app.EnsureBootstrapRootAsync();
await app.RunAsync();

internal static class HealthTags
{
    public const string Ready = "ready";
}
