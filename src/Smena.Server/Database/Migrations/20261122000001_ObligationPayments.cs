using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;

namespace Smena.Server.Database.Migrations;

[DbContext(typeof(SmenaDbContext))]
[Migration("20261122000001_ObligationPayments")]
public partial class ObligationPayments : Migration
{
    protected override void Up(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.AddColumn<Guid>(name: "obligation_id", table: "operations", type: "uuid", nullable: true);
        migrationBuilder.AddColumn<DateOnly>(name: "obligation_month", table: "operations", type: "date", nullable: true);
        // Один общий ярлык во всех трёх справочниках. Существующие пользовательские категории сохраняют имена и историю.
        migrationBuilder.Sql("""
            DO $$
            DECLARE
                label text := 'Обязательство';
                n integer := 1;
            BEGIN
                WHILE EXISTS (SELECT 1 FROM categories WHERE kind_id IN (2, 4, 6) AND name = label) LOOP
                    label := CASE WHEN n = 1 THEN 'Обязательство (системная)' ELSE 'Обязательство (системная ' || n || ')' END;
                    n := n + 1;
                END LOOP;
                INSERT INTO categories (id, kind_id, name, code, is_archived, counter_account_id, counter_category_id)
                VALUES (35, 6, label, 'expense.obligation', false, NULL, NULL),
                       (36, 2, label, 'safe.obligation', false, 3, 35),
                       (37, 4, label, 'bank.obligation', false, 3, 35);
            END $$;
            """);
    }

    protected override void Down(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.Sql("DELETE FROM categories WHERE id IN (35, 36, 37)");
        migrationBuilder.DropColumn(name: "obligation_month", table: "operations");
        migrationBuilder.DropColumn(name: "obligation_id", table: "operations");
    }
}
