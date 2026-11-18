using System.Security.Claims;
using System.Security.Cryptography;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Authentication.Cookies;
using Microsoft.AspNetCore.Identity;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;
using Smena.Server.Database;

namespace Smena.Server.Root;

public sealed class RootOptions
{
    public const string SectionName = "Root";

    /// <summary>
    /// Пароль первого пользователя панели. Используется один раз: если в базе нет
    /// ни одного пользователя, при старте создаётся «root» с этим паролем.
    /// </summary>
    public string? BootstrapPassword { get; set; }
}

public enum RootLoginOutcome
{
    Success,
    WrongCredentials,
    Locked,
}

/// <summary>Вход в панель: проверка пароля, блокировка после серии ошибок, смена пароля.</summary>
public sealed class RootAuthService(SmenaDbContext db, IPasswordHasher<RootUser> hasher, TimeProvider time)
{
    public async Task<(RootLoginOutcome Outcome, RootUser? User)> LoginAsync(
        string? username,
        string? password,
        CancellationToken cancellationToken)
    {
        if (string.IsNullOrWhiteSpace(username) || string.IsNullOrEmpty(password))
        {
            return (RootLoginOutcome.WrongCredentials, null);
        }

        var normalized = RootUser.Normalize(username);
        var user = await db.RootUsers.AsNoTracking().FirstOrDefaultAsync(u => u.Username == normalized, cancellationToken);
        if (user is null)
        {
            return (RootLoginOutcome.WrongCredentials, null);
        }

        var now = time.GetUtcNow();
        if (user.IsLocked(now))
        {
            return (RootLoginOutcome.Locked, null);
        }

        var verification = hasher.VerifyHashedPassword(user, user.PasswordHash, password);
        if (verification == PasswordVerificationResult.Failed)
        {
            return (await RegisterFailedLoginAsync(user.Id, now, cancellationToken), null);
        }

        // Успешный вход тоже сбрасывает счётчик atomically: гонка с параллельной
        // неудачной попыткой не должна оставить пользователя заблокированным.
        var newHash = verification == PasswordVerificationResult.SuccessRehashNeeded
            ? hasher.HashPassword(user, password)
            : user.PasswordHash;

        await db.RootUsers
            .Where(u => u.Id == user.Id)
            .ExecuteUpdateAsync(setters => setters
                .SetProperty(u => u.FailedLogins, 0)
                .SetProperty(u => u.LockedUntil, (DateTimeOffset?)null)
                .SetProperty(u => u.PasswordHash, newHash),
                cancellationToken);

        return (RootLoginOutcome.Success, user);
    }

    /// <summary>
    /// Инкремент счётчика неудачных попыток в базе. Все изменения идут одним
    /// UPDATE под блокировкой строки, поэтому параллельные неверные пароли не
    /// перезаписывают друг друга, как это было с tracked-сущностью.
    /// </summary>
    private async Task<RootLoginOutcome> RegisterFailedLoginAsync(
        Guid userId,
        DateTimeOffset now,
        CancellationToken cancellationToken)
    {
        var lockedUntil = now.ToUniversalTime() + RootUser.LockoutDuration;

        await using var transaction = await db.Database.BeginTransactionAsync(cancellationToken);

        var condition = db.RootUsers.Where(u => u.Id == userId && (u.LockedUntil == null || u.LockedUntil <= now));
        await condition.ExecuteUpdateAsync(
            setters => setters.SetProperty(u => u.FailedLogins, u => u.FailedLogins + 1),
            cancellationToken);

        var current = await db.RootUsers.AsNoTracking()
            .Where(u => u.Id == userId)
            .Select(u => new { u.FailedLogins, u.LockedUntil })
            .FirstAsync(cancellationToken);

        var locked = current.FailedLogins >= RootUser.MaxFailedLogins;
        if (locked)
        {
            await db.RootUsers
                .Where(u => u.Id == userId)
                .ExecuteUpdateAsync(setters => setters
                    .SetProperty(u => u.FailedLogins, 0)
                    .SetProperty(u => u.LockedUntil, lockedUntil),
                    cancellationToken);
        }

        await transaction.CommitAsync(cancellationToken);

        return locked || current.LockedUntil is { } until && until > now
            ? RootLoginOutcome.Locked
            : RootLoginOutcome.WrongCredentials;
    }

    /// <returns>Текст отказа либо null.</returns>
    public async Task<string?> ChangePasswordAsync(
        Guid userId,
        string? currentPassword,
        string? newPassword,
        CancellationToken cancellationToken)
    {
        var user = await db.RootUsers.FirstOrDefaultAsync(u => u.Id == userId, cancellationToken);
        if (user is null
            || string.IsNullOrEmpty(currentPassword)
            || hasher.VerifyHashedPassword(user, user.PasswordHash, currentPassword) == PasswordVerificationResult.Failed)
        {
            return "Текущий пароль неверен.";
        }

        if (CheckNewPassword(newPassword) is { } error)
        {
            return error;
        }

        user.SetPasswordHash(hasher.HashPassword(user, newPassword!), time.GetUtcNow());
        await db.SaveChangesAsync(cancellationToken);
        return null;
    }

    public static string? CheckNewPassword(string? password) =>
        password is { Length: >= RootUser.MinPasswordLength }
            ? null
            : $"Пароль должен быть не короче {RootUser.MinPasswordLength} символов.";
}

internal static partial class RootSetup
{
    public const string SchemeName = "Root";
    public const string RootPolicy = "Root";
    public const string LoginRateLimitPolicy = "root-login";

    private const string BootstrapUsername = "root";

    public static IServiceCollection AddRootAuthentication(this IServiceCollection services, bool isDevelopment)
    {
        services.AddOptions<RootOptions>().BindConfiguration(RootOptions.SectionName);
        services.AddSingleton<IPasswordHasher<RootUser>, PasswordHasher<RootUser>>();
        services.AddScoped<RootAuthService>();

        services.AddAuthentication()
            .AddCookie(SchemeName, options =>
            {
                options.Cookie.Name = "smena_root";
                options.Cookie.HttpOnly = true;

                // Strict: браузер не приложит cookie к запросу с чужого сайта —
                // это и есть защита панели от подделки запросов.
                options.Cookie.SameSite = SameSiteMode.Strict;
                // За reverse proxy запрос приходит по http, поэтому SameAsRequest
                // оставил бы cookie без Secure. В разработке http — исключение.
                options.Cookie.SecurePolicy = isDevelopment
                    ? CookieSecurePolicy.SameAsRequest
                    : CookieSecurePolicy.Always;
                options.ExpireTimeSpan = TimeSpan.FromHours(12);
                options.SlidingExpiration = true;

                // Это API, а не сайт со страницей входа: вместо перенаправлений — коды ответа.
                options.Events.OnRedirectToLogin = static context =>
                {
                    context.Response.StatusCode = StatusCodes.Status401Unauthorized;
                    return Task.CompletedTask;
                };
                options.Events.OnRedirectToAccessDenied = static context =>
                {
                    context.Response.StatusCode = StatusCodes.Status403Forbidden;
                    return Task.CompletedTask;
                };
            });

        services.AddAuthorizationBuilder()
            .AddPolicy(RootPolicy, static policy => policy
                .AddAuthenticationSchemes(SchemeName)
                .RequireAuthenticatedUser());

        return services;
    }

    public static ClaimsPrincipal CreatePrincipal(RootUser user) => new(new ClaimsIdentity(
        [
            new Claim(ClaimTypes.NameIdentifier, user.Id.ToString()),
            new Claim(ClaimTypes.Name, user.Username),
        ],
        SchemeName));

    public static async Task EnsureBootstrapRootAsync(this WebApplication app)
    {
        var password = app.Services.GetRequiredService<IOptions<RootOptions>>().Value.BootstrapPassword;
        var generated = false;
        if (string.IsNullOrEmpty(password))
        {
            // Секретов для разработки в репозитории нет: на локальной машине
            // пароль создаётся один раз и печатается в консоль при первом старте.
            // На сервере без настройки root просто не создаётся.
            if (!app.Environment.IsDevelopment())
            {
                return;
            }

            password = Convert.ToHexString(RandomNumberGenerator.GetBytes(12));
            generated = true;
        }

        await using var scope = app.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<SmenaDbContext>();

        if (await db.RootUsers.AnyAsync())
        {
            return;
        }

        if (RootAuthService.CheckNewPassword(password) is { } error)
        {
            throw new InvalidOperationException($"Root:BootstrapPassword: {error}");
        }

        var now = app.Services.GetRequiredService<TimeProvider>().GetUtcNow();
        var user = RootUser.Create(BootstrapUsername, now);
        user.SetPasswordHash(scope.ServiceProvider.GetRequiredService<IPasswordHasher<RootUser>>().HashPassword(user, password), now);
        db.RootUsers.Add(user);
        await db.SaveChangesAsync();

        var logger = app.Services.GetRequiredService<ILoggerFactory>().CreateLogger("Smena.Root");
        if (generated)
        {
            LogGeneratedDevPassword(logger, password);
        }
        else
        {
            LogBootstrapRoot(logger);
        }
    }

    [LoggerMessage(Level = LogLevel.Information, Message = "Создан пользователь панели «root» из Root:BootstrapPassword")]
    private static partial void LogBootstrapRoot(ILogger logger);

    [LoggerMessage(Level = LogLevel.Warning, Message = "Создан пользователь «root» с автогенерированным паролем разработки: {Password}. Задайте Root:BootstrapPassword через переменные среды или user-secrets, чтобы переопределить.")]
    private static partial void LogGeneratedDevPassword(ILogger logger, string password);
}
