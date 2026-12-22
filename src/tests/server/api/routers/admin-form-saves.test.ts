/** @jest-environment node */
/** Admin forms that used to lose or misread values: vault settings, scenarios, NPC personalities, manufacturers. */
import { diplomaticScenariosScenariosRouter } from "~/server/api/routers/diplomaticScenarios/scenarios";
import { militaryEquipmentManufacturersRouter } from "~/server/api/routers/militaryEquipment/manufacturers";
import { npcPersonalitiesAdminRouter } from "~/server/api/routers/npcPersonalities/admin";
import { getVaultConfig, readVaultConfig } from "~/lib/vault/vault-perks";
import { createMockPrisma, type MockPrismaProxy } from "~/tests/helpers/mock-db";
import { createMockCallerContext } from "~/tests/helpers/router-context";

const ID = "cjld2cjxh0000qzrmn831i7rn";
const C1 = "cjld2cjxh0001qzrmn831i7rn";
const C2 = "cjld2cjxh0002qzrmn831i7rn";
const C3 = "cjld2cjxh0003qzrmn831i7rn";

let db: MockPrismaProxy;
const ctx = () =>
  createMockCallerContext({
    db,
    auth: { userId: "clerk_admin" },
    user: { id: "db_admin", clerkUserId: "clerk_admin", role: { name: "admin", level: 10 } },
    rateLimitIdentifier: `forms_${Math.random()}`,
  });

beforeEach(() => {
  db = createMockPrisma();
  for (const method of ["warn", "error", "log"] as const) {
    jest.spyOn(console, method).mockImplementation(() => undefined);
  }
});

it("refuses to show vault settings it could not read; gameplay runs on the defaults", async () => {
  db.systemConfig.findMany.mockRejectedValue(new Error("connection lost"));
  await expect(readVaultConfig(db as never)).rejects.toThrow("connection lost");
  await expect(getVaultConfig(db as never)).resolves.toMatchObject({ isMaintenanceMode: false });
});

describe("a scenario's nations", () => {
  const realms: Record<string, string> = { [C1]: "r1", [C2]: "r1", [C3]: "r2" };
  const move = (country2Id: string) =>
    diplomaticScenariosScenariosRouter.createCaller(ctx()).updateScenario({ id: ID, country2Id });

  beforeEach(() => {
    db.culturalScenario.findUnique.mockResolvedValue({ id: ID, country1Id: C1, country2Id: C1 });
    db.culturalScenario.update.mockResolvedValue({ id: ID, title: "Talks" });
    db.country.findUnique.mockImplementation(async ({ where }: { where: { id: string } }) =>
      realms[where.id] ? { name: `Nation ${where.id}`, realmId: realms[where.id] } : null
    );
  });

  it("move with an edit, names included", async () => {
    await move(C2);
    expect(db.culturalScenario.update).toHaveBeenCalledWith({
      where: { id: ID },
      data: {
        country1Id: C1,
        country2Id: C2,
        country1Name: `Nation ${C1}`,
        country2Name: `Nation ${C2}`,
      },
    });
  });

  it.each([
    ["another realm", C3],
    ["a nation that does not exist", ID],
  ])("cannot move to %s", async (_name, country2Id) => {
    await expect(move(country2Id)).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(db.culturalScenario.update).not.toHaveBeenCalled();
  });
});

it("saves an NPC personality's archetype and active state", async () => {
  db.nPCPersonality.findUnique.mockResolvedValue({ id: ID });
  db.nPCPersonality.update.mockResolvedValue({ id: ID, name: "Hawk" });
  await npcPersonalitiesAdminRouter
    .createCaller(ctx())
    .updatePersonality({ id: ID, archetype: "aggressive_expansionist", isActive: false });
  expect(db.nPCPersonality.update.mock.calls[0]![0].data).toMatchObject({
    archetype: "aggressive_expansionist",
    isActive: false,
  });
});

describe("manufacturers", () => {
  const makers = () => militaryEquipmentManufacturersRouter.createCaller(ctx());
  const BOEING = { id: "m1", key: "BOEING", name: "Boeing", isActive: true };
  const item = (manufacturer: string) => ({
    manufacturer,
    category: "aircraft",
    usageCount: 2,
    technologyLevel: 80,
  });

  beforeEach(() => {
    db.defenseManufacturer.findMany.mockResolvedValue([BOEING]);
    db.militaryEquipmentCatalog.findMany.mockResolvedValue(
      ["BOEING", "Boeing", "AIRBUS"].map(item)
    );
  });

  it("counts equipment stored under the maker's key or name", async () => {
    expect((await makers().getManufacturers({}))[0]!.equipmentCount).toBe(2);
    expect((await makers().getManufacturerStats()).manufacturers[0]).toMatchObject({
      equipmentCount: 2,
      totalUsage: 4,
    });
  });

  it("lists inactive ones too when no state is asked for", async () => {
    await makers().getManufacturers({});
    expect(db.defenseManufacturer.findMany.mock.calls[0]![0].where.isActive).toBeUndefined();
  });

  it("saves the founding year and description, and clears them", async () => {
    db.defenseManufacturer.create.mockResolvedValue(BOEING);
    db.defenseManufacturer.findUnique.mockResolvedValue(BOEING);
    db.defenseManufacturer.update.mockResolvedValue(BOEING);
    const profile = { founded: 1916, description: "Aircraft" };
    await makers().createManufacturer({ name: "Boeing", country: "US", ...profile });
    await makers().updateManufacturer({ id: ID, founded: null, description: null });
    expect(db.defenseManufacturer.create.mock.calls[0]![0].data).toMatchObject(profile);
    expect(db.defenseManufacturer.update.mock.calls[0]![0].data).toMatchObject({
      founded: null,
      description: null,
    });
  });
});
