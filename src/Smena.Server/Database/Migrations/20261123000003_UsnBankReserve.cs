using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;

namespace Smena.Server.Database.Migrations;

[DbContext(typeof(SmenaDbContext))]
[Migration("20261123000003_UsnBankReserve")]
public partial class UsnBankReserve : Migration
{
    protected override void Up(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.AddColumn<decimal>("usn_bank_reserve_percent", "club_settings",
            type: "numeric(5,2)", precision: 5, scale: 2, nullable: true);
        migrationBuilder.AddCheckConstraint("ck_club_settings_usn_bank_reserve_percent", "club_settings",
            "usn_bank_reserve_percent BETWEEN 0.01 AND 100");
    }

    protected override void Down(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.DropCheckConstraint("ck_club_settings_usn_bank_reserve_percent", "club_settings");
        migrationBuilder.DropColumn("usn_bank_reserve_percent", "club_settings");
    }
}
