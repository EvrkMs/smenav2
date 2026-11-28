using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;

namespace Smena.Server.Database.Migrations;

[DbContext(typeof(SmenaDbContext))]
[Migration("20261122000002_UuidV7PrimaryKeys")]
public partial class UuidV7PrimaryKeys : Migration
{
    private static readonly string[] Tables =
    [
        "bank_receipts", "devices", "employees", "operations", "photo_sessions",
        "photos", "root_users", "shifts", "transactions",
    ];

    protected override void Up(MigrationBuilder migrationBuilder)
    {
        foreach (var table in Tables)
        {
            migrationBuilder.AddCheckConstraint(
                name: $"ck_{table}_id_uuid_v7", table: table,
                sql: "(get_byte(uuid_send(\"id\"), 6) >> 4) = 7 AND (get_byte(uuid_send(\"id\"), 8) & 192) = 128");
        }
    }

    protected override void Down(MigrationBuilder migrationBuilder)
    {
        foreach (var table in Tables)
        {
            migrationBuilder.DropCheckConstraint(name: $"ck_{table}_id_uuid_v7", table: table);
        }
    }
}
