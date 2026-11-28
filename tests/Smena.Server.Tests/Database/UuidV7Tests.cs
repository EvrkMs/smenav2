using System.Reflection;
using System.Reflection.Emit;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata;
using Npgsql;
using Smena.Server.Database;

namespace Smena.Server.Tests.Database;

public sealed class UuidV7Tests(SmenaApp app)
{
    private static readonly Dictionary<short, OpCode> OpCodesByValue = typeof(OpCodes)
        .GetFields(BindingFlags.Public | BindingFlags.Static)
        .Where(static field => field.FieldType == typeof(OpCode))
        .Select(static field => (OpCode)field.GetValue(null)!)
        .ToDictionary(static opcode => opcode.Value);

    [Fact]
    public async Task Factories_for_entities_with_uuid_keys_call_create_version_seven()
    {
        var types = await app.QueryDatabaseAsync(db => Task.FromResult(
            EntitiesWithUuidKeys(db.Model).Select(static entity => entity.ClrType).ToArray()));
        Assert.NotEmpty(types);

        foreach (var type in types)
        {
            // Возвращаемый тип, а не имя: сюда попадают и Create, и FromDraft.
            var factories = type.GetMethods(BindingFlags.Static | BindingFlags.Public | BindingFlags.NonPublic | BindingFlags.DeclaredOnly)
                .Where(method => method.ReturnType == type).ToArray();
            Assert.True(factories.Length > 0, $"{type.Name} должна создавать новые экземпляры через фабрику.");

            foreach (var factory in factories)
            {
                var guidCalls = MethodsCalledBy(factory).Where(static method => method.DeclaringType == typeof(Guid))
                    .Select(static method => method.Name).ToArray();
                Assert.True(guidCalls.Contains(nameof(Guid.CreateVersion7), StringComparer.Ordinal),
                    $"{type.Name}.{factory.Name} должна явно вызывать Guid.CreateVersion7().");
                Assert.False(guidCalls.Contains(nameof(Guid.NewGuid), StringComparer.Ordinal),
                    $"{type.Name}.{factory.Name} вызывает Guid.NewGuid().");
            }
        }
    }

    [Fact]
    public async Task All_uuid_primary_keys_have_validated_database_constraints()
    {
        var (expected, actual) = await app.QueryDatabaseAsync(async db =>
        {
            var names = EntitiesWithUuidKeys(db.Model).Select(entity =>
            {
                var table = entity.GetTableName()!;
                var key = entity.FindPrimaryKey()!.Properties[0];
                var column = key.GetColumnName(StoreObjectIdentifier.Table(table, entity.GetSchema()));
                return $"{table}:ck_{table}_{column}_uuid_v7";
            }).ToArray();

            var constraints = await db.Database.SqlQueryRaw<string>("""
                SELECT t.relname || ':' || c.conname AS "Value"
                FROM pg_constraint c
                JOIN pg_class t ON t.oid = c.conrelid
                JOIN pg_namespace n ON n.oid = t.relnamespace
                WHERE n.nspname = current_schema() AND c.contype = 'c' AND c.convalidated
                """).ToListAsync(TestContext.Current.CancellationToken);

            return (names, constraints.ToHashSet(StringComparer.Ordinal));
        });

        Assert.NotEmpty(expected);
        Assert.All(expected, name => Assert.Contains(name, actual));
    }

    [Theory]
    [InlineData("12f3c267-53c1-4d68-aca9-b6355661c989")] // v4
    [InlineData("00000000-0000-0000-0000-000000000000")]
    [InlineData("019aa35a-0000-7000-0000-000000000001")] // биты версии 7 с неверным вариантом
    public async Task Direct_insert_rejects_keys_that_are_not_uuid_v7(string value)
    {
        var id = Guid.Parse(value);
        var error = await Assert.ThrowsAsync<PostgresException>(() => app.QueryDatabaseAsync(db =>
            db.Database.ExecuteSqlAsync($"""
                INSERT INTO employees (id, telegram_id, name, hourly_rate, is_active)
                VALUES ({id}, 45678, 'Проверка UUID', 100, true)
                """, TestContext.Current.CancellationToken)));

        Assert.Equal(PostgresErrorCodes.CheckViolation, error.SqlState);
        Assert.Equal("ck_employees_id_uuid_v7", error.ConstraintName);
    }

    private static IEnumerable<IEntityType> EntitiesWithUuidKeys(IModel model) => model.GetEntityTypes()
        .Where(static entity => entity.GetTableName() is not null
            && entity.FindPrimaryKey()?.Properties is [{ ClrType: var type }] && type == typeof(Guid));

    private static IEnumerable<MethodBase> MethodsCalledBy(MethodInfo method)
    {
        var il = method.GetMethodBody()?.GetILAsByteArray() ?? [];
        for (var offset = 0; offset < il.Length;)
        {
            short key = il[offset++];
            if (key == 0xfe)
            {
                key = unchecked((short)(0xfe00 | il[offset++]));
            }

            var opcode = OpCodesByValue[key];
            if ((opcode == OpCodes.Call || opcode == OpCodes.Callvirt)
                && method.Module.ResolveMethod(BitConverter.ToInt32(il, offset)) is { } target)
            {
                yield return target;
            }

            offset += opcode.OperandType switch
            {
                OperandType.InlineNone => 0,
                OperandType.ShortInlineBrTarget or OperandType.ShortInlineI or OperandType.ShortInlineVar => 1,
                OperandType.InlineVar => 2,
                OperandType.InlineI8 or OperandType.InlineR => 8,
                OperandType.InlineSwitch => sizeof(int) * (1 + BitConverter.ToInt32(il, offset)),
                _ => sizeof(int),
            };
        }
    }
}
