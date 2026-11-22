using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;

namespace Smena.Server.Database.Migrations;

[DbContext(typeof(SmenaDbContext))]
[Migration("20261121000001_ObligationsPlan")]
public partial class ObligationsPlan : Migration
{
    protected override void Up(MigrationBuilder migrationBuilder) =>
        migrationBuilder.AddColumn<string>(
            name: "obligations_plan", table: "club_settings", type: "text", nullable: true);

    protected override void Down(MigrationBuilder migrationBuilder) =>
        migrationBuilder.DropColumn(name: "obligations_plan", table: "club_settings");
}
