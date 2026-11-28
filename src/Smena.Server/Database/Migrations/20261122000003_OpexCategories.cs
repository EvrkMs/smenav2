using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;

namespace Smena.Server.Database.Migrations;

[DbContext(typeof(SmenaDbContext))]
[Migration("20261122000003_OpexCategories")]
public partial class OpexCategories : Migration
{
    protected override void Up(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.Sql("""
            DO $$
            DECLARE
                item record;
                label text;
                suffix integer;
            BEGIN
                FOR item IN SELECT * FROM (VALUES
                    (38, 'rent', 'Аренда'),
                    (41, 'utilities', 'Коммунальные услуги'),
                    (44, 'internet', 'Интернет'),
                    (47, 'security', 'Охрана'),
                    (50, 'maintenance', 'Текущее обслуживание'),
                    (53, 'other', 'Прочие операционные расходы')
                ) AS opex(id, code, name)
                LOOP
                    label := item.name;
                    suffix := 1;
                    WHILE EXISTS (SELECT 1 FROM categories WHERE kind_id IN (2, 4, 6) AND name = label) LOOP
                        label := CASE WHEN suffix = 1 THEN item.name || ' (OPEX)'
                                      ELSE item.name || ' (OPEX ' || suffix || ')' END;
                        suffix := suffix + 1;
                    END LOOP;

                    INSERT INTO categories (id, kind_id, name, code, is_archived, counter_account_id, counter_category_id)
                    VALUES (item.id, 6, label, 'expense.opex.' || item.code, false, NULL, NULL),
                           (item.id + 1, 2, label, 'safe.opex.' || item.code, false, 3, item.id),
                           (item.id + 2, 4, label, 'bank.opex.' || item.code, false, 3, item.id);
                END LOOP;
            END $$;
            """);
    }

    protected override void Down(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.Sql("DELETE FROM categories WHERE id BETWEEN 38 AND 55 AND kind_id IN (2, 4)");
        migrationBuilder.Sql("DELETE FROM categories WHERE id BETWEEN 38 AND 55 AND kind_id = 6");
    }
}
