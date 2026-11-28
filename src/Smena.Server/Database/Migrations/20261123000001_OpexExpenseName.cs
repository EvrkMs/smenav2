using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;

namespace Smena.Server.Database.Migrations;

[DbContext(typeof(SmenaDbContext))]
[Migration("20261123000001_OpexExpenseName")]
public partial class OpexExpenseName : Migration
{
    protected override void Up(MigrationBuilder migrationBuilder) => Rename(migrationBuilder, "Операционка");

    protected override void Down(MigrationBuilder migrationBuilder) => Rename(migrationBuilder, "Прочие операционные расходы");

    private static void Rename(MigrationBuilder migrationBuilder, string name)
    {
        migrationBuilder.Sql($"""
            DO $$
            DECLARE
                label text := '{name}';
                suffix integer := 1;
            BEGIN
                WHILE EXISTS (SELECT 1 FROM categories WHERE kind_id IN (2, 4, 6) AND id NOT BETWEEN 53 AND 55 AND name = label) LOOP
                    label := '{name} (OPEX' || CASE WHEN suffix = 1 THEN '' ELSE ' ' || suffix END || ')';
                    suffix := suffix + 1;
                END LOOP;
                UPDATE categories SET name = label WHERE id BETWEEN 53 AND 55;
            END $$;
            """);
    }
}
