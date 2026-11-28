using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;

namespace Smena.Server.Database.Migrations;

[DbContext(typeof(SmenaDbContext))]
[Migration("20261123000002_IndependentOpexPlan")]
public partial class IndependentOpexPlan : Migration
{
    protected override void Up(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.AddColumn<bool>("is_custom_opex", "categories", type: "boolean", nullable: false, defaultValue: false);
        migrationBuilder.AddColumn<string>("opex_plan", "club_settings", type: "text", nullable: true);
        migrationBuilder.Sql("""
            DO $$
            DECLARE
                previous jsonb;
                opex jsonb;
                remaining jsonb;
            BEGIN
                SELECT obligations_plan::jsonb INTO previous FROM club_settings;
                SELECT jsonb_agg(jsonb_build_object(
                    'Id', item->>'Id', 'CategoryId', (item->>'OpexCategoryId')::integer,
                    'Date', item->>'DueDate', 'Amount', (item->>'Amount')::integer,
                    'Paid', LEAST((item->>'Amount')::integer, COALESCE((
                        SELECT SUM(t.amount)
                        FROM operations o JOIN transactions t ON t.operation_id = o.id
                        WHERE o.obligation_id = (item->>'Id')::uuid AND o.cancelled_at IS NULL
                            AND o.obligation_month = date_trunc('month', (item->>'DueDate')::date)::date
                    ), 0))
                )) INTO opex
                FROM jsonb_array_elements(previous->'Items') AS item
                WHERE item->>'OpexCategoryId' IS NOT NULL;

                IF opex IS NOT NULL THEN
                    SELECT jsonb_agg(item) INTO remaining
                    FROM jsonb_array_elements(previous->'Items') AS item
                    WHERE item->>'OpexCategoryId' IS NULL;

                    UPDATE operations SET obligation_id = NULL, obligation_month = NULL
                    WHERE obligation_id IN (SELECT (item->>'Id')::uuid FROM jsonb_array_elements(opex) AS item);

                    UPDATE club_settings SET
                        opex_plan = jsonb_build_object('Revision', previous->>'Revision', 'Items', opex)::text,
                        obligations_plan = jsonb_set(previous, '{Items}', COALESCE(remaining, '[]'::jsonb))::text;
                END IF;
            END $$;
            """);
    }

    protected override void Down(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.DropColumn("opex_plan", "club_settings");
        migrationBuilder.DropColumn("is_custom_opex", "categories");
    }
}
