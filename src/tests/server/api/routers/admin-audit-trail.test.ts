/** @jest-environment node */
/**
 * The audit trail of the admin routers, row by row: the exact `auditLog.create` / `adminAuditLog.create` arguments
 * of every hand-audited admin mutation (toStrictEqual, so a column that is left to its default stays left out), and
 * what each router does when the change or the audit write itself fails. The rows adminProcedure writes for every
 * call (`entityType: "trpc_admin"`) are filtered out.
 */
jest.mock("~/lib/cache", () => ({
  ...jest.requireActual<object>("~/lib/cache"),
  globalCache: { delete: jest.fn().mockResolvedValue(true) },
  invalidateCache: jest.fn().mockResolvedValue(undefined),
}));
jest.mock("~/server/modules/thinkpages-forum", () => ({
  ForumError: class ForumError extends Error {},
  linkOldForumAccount: jest.fn(),
  unlinkOldForumAccount: jest.fn(),
}));

import { TRPCError } from "@trpc/server";
import { globalCache } from "~/lib/cache";
import { adminUsersRouter } from "~/server/api/routers/admin/users";
import { adminWorldEventsRouter } from "~/server/api/routers/admin/worldEvents";
import { diplomaticScenariosScenariosRouter } from "~/server/api/routers/diplomaticScenarios/scenarios";
import { economicArchetypesAdminRouter } from "~/server/api/routers/economicArchetypes/admin";
import { militaryEquipmentCatalogRouter } from "~/server/api/routers/militaryEquipment/catalog";
import { militaryEquipmentManufacturersRouter } from "~/server/api/routers/militaryEquipment/manufacturers";
import { npcPersonalitiesAdminRouter } from "~/server/api/routers/npcPersonalities/admin";
import { rolesRouter } from "~/server/api/routers/roles";
import { linkOldForumAccount, unlinkOldForumAccount } from "~/server/modules/thinkpages-forum";
import { createMockPrisma, type MockPrismaProxy } from "~/tests/helpers/mock-db";
import { createMockCallerContext } from "~/tests/helpers/router-context";

const ID = "cjld2cjxh0000qzrmn831i7rn";
const NOW = expect.any(Date);
const FORWARDED = "203.0.113.7, 10.0.0.1";

let db: MockPrismaProxy;
/** What `$transaction` callbacks receive: no audit row may be written through it. */
let tx: MockPrismaProxy;
let errorLog: jest.SpyInstance;
let infoLog: jest.SpyInstance;
let warnLog: jest.SpyInstance;

const ctx = (headers: Record<string, string> = { "x-forwarded-for": FORWARDED }) =>
  createMockCallerContext({
    db,
    auth: { userId: "clerk_admin" },
    user: { id: "db_admin", clerkUserId: "clerk_admin", role: { name: "admin", level: 10 } },
    headers: new Headers(headers),
    rateLimitIdentifier: `audit_${Math.random()}`,
  });

const auditRows = () =>
  db.auditLog
    .create!.mock.calls.map(([args]) => args)
    .filter((args) => args.data.entityType !== "trpc_admin");
const adminRows = () => db.adminAuditLog.create!.mock.calls.map(([args]) => args);
const SKIPPED = "Admin audit logging skipped (model may not exist)";
const logged = (spy: jest.SpyInstance) => spy.mock.calls.map(([line]) => line);

beforeEach(() => {
  tx = createMockPrisma();
  db = createMockPrisma({
    $transaction: jest.fn((run: (t: MockPrismaProxy) => unknown) => run(tx)),
  });
  errorLog = jest.spyOn(console, "error").mockImplementation(() => undefined);
  infoLog = jest.spyOn(console, "log").mockImplementation(() => undefined);
  warnLog = jest.spyOn(console, "warn").mockImplementation(() => undefined);
  jest.mocked(globalCache.delete).mockClear();
});
afterEach(() => {
  expect(tx.adminAuditLog.create).not.toHaveBeenCalled();
  expect(tx.auditLog.create).not.toHaveBeenCalled();
  jest.restoreAllMocks();
});

const EQUIPMENT = {
  name: "Falcon",
  manufacturer: "acme",
  category: "aircraft",
  era: "MODERN",
  acquisitionCost: 1,
  maintenanceCost: 1,
  technologyLevel: 1,
  crewRequirement: 1,
} as const;
const EQUIPMENT_ROW = { ...EQUIPMENT, id: "eq1", specifications: null, capabilities: null };
const MAKER_ROW = { id: "m1", name: "Acme", country: "Freedonia" };
const SCENARIO = {
  type: "trade",
  title: "Tariff talks",
  narrative: "n",
  country1Id: ID,
  country2Id: ID,
  responseOptions: [{ id: "a" }],
  culturalImpact: 1,
  diplomaticRisk: 2,
  economicCost: 3,
  expiresAt: new Date("2027-01-01T00:00:00Z"),
};
/** SCENARIO as the failure row records it: with the defaults the input schema fills in. */
const SCENARIO_PARSED = {
  type: "trade",
  title: "Tariff talks",
  narrative: "n",
  country1Id: ID,
  country2Id: ID,
  relationshipState: "neutral",
  relationshipStrength: 50,
  responseOptions: [{ id: "a" }],
  tags: [],
  culturalImpact: 1,
  diplomaticRisk: 2,
  economicCost: 3,
  expiresAt: "2027-01-01T00:00:00.000Z",
  status: "active",
};
const SCENARIO_ROW = { id: "s1", type: "trade", title: "Tariff talks" };

const equipment = () => militaryEquipmentCatalogRouter.createCaller(ctx());
const makers = () => militaryEquipmentManufacturersRouter.createCaller(ctx());
const scenarios = () => diplomaticScenariosScenariosRouter.createCaller(ctx());

interface AuditedCase {
  action: string;
  /** Mocks everything the mutation needs to succeed. */
  arrange: () => void;
  /** The write that is made to fail in the failure tests. */
  write: () => jest.Mock;
  call: () => Promise<unknown>;
  details: object;
  /** The input as the failure row records it. */
  input: object;
  tag: string;
  backgroundTag: string;
  log: string;
  failure: string;
  failureLog: string;
  /** Whether a TRPCError thrown by the mutation reaches the admin as it is. */
  rethrowsTrpc: boolean;
}

const EQUIPMENT_TAGS = { tag: "[MILITARY_EQUIPMENT]", backgroundTag: "[MilitaryEquipment]" };
const SCENARIO_TAGS = { tag: "[DIPLOMATIC_SCENARIOS]", backgroundTag: "[DiplomaticScenarios]" };

const AUDITED: AuditedCase[] = [
  {
    ...EQUIPMENT_TAGS,
    action: "military_equipment.create",
    arrange: () => {
      db.militaryEquipmentCatalog.count!.mockResolvedValue(1);
      db.defenseManufacturer.count!.mockResolvedValue(1);
      db.defenseManufacturer.findFirst!.mockResolvedValue({ key: "acme" });
      db.militaryEquipmentCatalog.create!.mockResolvedValue(EQUIPMENT_ROW);
    },
    write: () => db.militaryEquipmentCatalog.create!,
    call: () => equipment().createCatalogEquipment(EQUIPMENT),
    details: { equipmentId: "eq1", name: "Falcon", category: "aircraft", era: "MODERN" },
    input: EQUIPMENT,
    log: "created equipment: Falcon (eq1)",
    failure: "Failed to create equipment",
    failureLog: "Admin failed to create equipment:",
    rethrowsTrpc: true,
  },
  {
    ...EQUIPMENT_TAGS,
    action: "military_equipment.update",
    arrange: () => {
      db.militaryEquipmentCatalog.findUnique!.mockResolvedValue(EQUIPMENT_ROW);
      db.militaryEquipmentCatalog.update!.mockResolvedValue(EQUIPMENT_ROW);
    },
    write: () => db.militaryEquipmentCatalog.update!,
    call: () => equipment().updateCatalogEquipment({ id: ID, name: "Falcon" }),
    details: { equipmentId: "eq1", name: "Falcon", changes: ["updatedAt", "name"] },
    input: { id: ID, name: "Falcon" },
    log: "updated equipment: Falcon (eq1)",
    failure: "Failed to update equipment",
    failureLog: "Admin failed to update equipment:",
    rethrowsTrpc: true,
  },
  {
    ...EQUIPMENT_TAGS,
    action: "military_equipment.delete",
    arrange: () => void db.militaryEquipmentCatalog.update!.mockResolvedValue(EQUIPMENT_ROW),
    write: () => db.militaryEquipmentCatalog.update!,
    call: () => equipment().deleteCatalogEquipment({ id: ID }),
    details: { equipmentId: "eq1", name: "Falcon" },
    input: { id: ID },
    log: "deleted equipment: Falcon (eq1)",
    failure: "Failed to delete equipment",
    failureLog: "Admin failed to delete equipment:",
    rethrowsTrpc: false,
  },
  {
    ...EQUIPMENT_TAGS,
    action: "military_equipment.bulk_toggle",
    arrange: () => void db.militaryEquipmentCatalog.updateMany!.mockResolvedValue({ count: 1 }),
    write: () => db.militaryEquipmentCatalog.updateMany!,
    call: () => equipment().bulkToggleEquipment({ equipmentIds: [ID], isActive: false }),
    details: { count: 1, equipmentIds: [ID], isActive: false },
    input: { equipmentIds: [ID], isActive: false },
    log: "bulk toggled 1 equipment items to inactive",
    failure: "Failed to bulk toggle equipment",
    failureLog: "Admin failed to bulk toggle equipment:",
    rethrowsTrpc: false,
  },
  {
    ...EQUIPMENT_TAGS,
    action: "military_manufacturer.create",
    arrange: () => void db.defenseManufacturer.create!.mockResolvedValue(MAKER_ROW),
    write: () => db.defenseManufacturer.create!,
    call: () => makers().createManufacturer({ name: "Acme", country: "Freedonia" }),
    details: { manufacturerId: "m1", name: "Acme", country: "Freedonia" },
    input: { name: "Acme", country: "Freedonia", isActive: true },
    log: "created manufacturer: Acme (m1)",
    failure: "Failed to create manufacturer",
    failureLog: "Admin failed to create manufacturer:",
    rethrowsTrpc: false,
  },
  {
    ...EQUIPMENT_TAGS,
    action: "military_manufacturer.update",
    arrange: () => {
      db.defenseManufacturer.findUnique!.mockResolvedValue(MAKER_ROW);
      db.defenseManufacturer.update!.mockResolvedValue(MAKER_ROW);
    },
    write: () => db.defenseManufacturer.update!,
    call: () => makers().updateManufacturer({ id: ID, isActive: false, name: "Acme" }),
    details: { manufacturerId: "m1", name: "Acme", changes: ["updatedAt", "name", "isActive"] },
    input: { id: ID, name: "Acme", isActive: false },
    log: "updated manufacturer: Acme (m1)",
    failure: "Failed to update manufacturer",
    failureLog: "Admin failed to update manufacturer:",
    rethrowsTrpc: true,
  },
  {
    ...SCENARIO_TAGS,
    action: "diplomatic_scenario.create",
    arrange: () => {
      db.country.findUnique!.mockResolvedValue({ name: "Freedonia", realmId: "r1" });
      db.culturalScenario.create!.mockResolvedValue(SCENARIO_ROW);
    },
    write: () => db.culturalScenario.create!,
    call: () => scenarios().createScenario(SCENARIO),
    details: {
      scenarioId: "s1",
      type: "trade",
      title: "Tariff talks",
      countries: ["Freedonia", "Freedonia"],
    },
    input: SCENARIO_PARSED,
    log: "created scenario: Tariff talks (s1)",
    failure: "Failed to create scenario",
    failureLog: "Admin failed to create scenario:",
    rethrowsTrpc: true,
  },
  {
    ...SCENARIO_TAGS,
    action: "diplomatic_scenario.update",
    arrange: () => {
      db.culturalScenario.findUnique!.mockResolvedValue(SCENARIO_ROW);
      db.culturalScenario.update!.mockResolvedValue(SCENARIO_ROW);
    },
    write: () => db.culturalScenario.update!,
    call: () => scenarios().updateScenario({ id: ID, tags: ["x"], title: "Tariff talks" }),
    details: { scenarioId: "s1", title: "Tariff talks", changes: ["title", "tags"] },
    input: { id: ID, title: "Tariff talks", tags: ["x"] },
    log: "updated scenario: Tariff talks (s1)",
    failure: "Failed to update scenario",
    failureLog: "Admin failed to update scenario:",
    rethrowsTrpc: true,
  },
  {
    ...SCENARIO_TAGS,
    action: "diplomatic_scenario.delete",
    arrange: () => void db.culturalScenario.update!.mockResolvedValue(SCENARIO_ROW),
    write: () => db.culturalScenario.update!,
    call: () => scenarios().deleteScenario({ id: ID }),
    details: { scenarioId: "s1", title: "Tariff talks" },
    input: { id: ID },
    log: "deleted scenario: Tariff talks (s1)",
    failure: "Failed to delete scenario",
    failureLog: "Admin failed to delete scenario:",
    rethrowsTrpc: false,
  },
];

describe.each(AUDITED)("$action", (c) => {
  const failureRow = (error: string) => ({
    data: {
      userId: "clerk_admin",
      action: c.action,
      details: JSON.stringify({ input: c.input }),
      success: false,
      error,
      timestamp: NOW,
    },
  });

  beforeEach(() => c.arrange());

  it("records the change it made", async () => {
    await expect(c.call()).resolves.toMatchObject({ success: true });
    expect(auditRows()).toStrictEqual([
      {
        data: {
          userId: "clerk_admin",
          action: c.action,
          details: JSON.stringify(c.details),
          success: true,
          timestamp: NOW,
        },
      },
    ]);
    expect(logged(infoLog)).toContain(`${c.tag} Admin clerk_admin ${c.log}`);
  });

  it("records a failed change and answers with its own message", async () => {
    const cause = new Error("db down");
    c.write().mockRejectedValue(cause);
    await expect(c.call()).rejects.toMatchObject({
      code: "INTERNAL_SERVER_ERROR",
      message: c.failure,
      cause,
    });
    expect(auditRows()).toStrictEqual([failureRow("db down")]);
    expect(errorLog).toHaveBeenCalledWith(`${c.tag} ${c.failureLog}`, cause);
  });

  it(`${c.rethrowsTrpc ? "passes on" : "wraps"} a refusal, recorded either way`, async () => {
    c.write().mockRejectedValue(new TRPCError({ code: "NOT_FOUND", message: "gone" }));
    await expect(c.call()).rejects.toMatchObject(
      c.rethrowsTrpc
        ? { code: "NOT_FOUND", message: "gone" }
        : { code: "INTERNAL_SERVER_ERROR", message: c.failure }
    );
    expect(auditRows()).toStrictEqual([failureRow("gone")]);
  });

  it("fails when its audit row can't be written, and swallows the failure row's own error", async () => {
    db.auditLog.create!.mockRejectedValue(new Error("no audit"));
    await expect(c.call()).rejects.toMatchObject({
      code: "INTERNAL_SERVER_ERROR",
      message: c.failure,
    });
    expect(auditRows()).toHaveLength(2);
    expect(auditRows()[1]).toStrictEqual(failureRow("no audit"));
    expect(errorLog).toHaveBeenCalledWith(`${c.backgroundTag} Background op failed:`, "no audit");
  });
});

const OPTION_ROW = { id: "o1", value: "Trade pact", type: "partnership_goal", category: "trade" };
const ARCHETYPE = {
  key: "k",
  name: "Nordic",
  description: "d",
  region: "North",
  era: "modern" as const,
  characteristics: [],
  economicComponents: [],
  governmentComponents: [],
  taxProfile: { corporateRate: 1, incomeRate: 1, consumptionRate: 1, revenueEfficiency: 1 },
  sectorFocus: {},
  employmentProfile: { unemploymentRate: 1, laborParticipation: 1, wageGrowth: 1 },
  growthMetrics: { gdpGrowth: 1, innovationIndex: 1, competitiveness: 1, stability: 1 },
  strengths: [],
  challenges: [],
  culturalFactors: [],
  modernExamples: [],
  recommendations: [],
  implementationComplexity: "low" as const,
  historicalContext: "",
};
/** ARCHETYPE as stored: every list and object column is JSON text. */
const ARCHETYPE_ROW = {
  ...Object.fromEntries(
    Object.entries(ARCHETYPE).map(([key, value]) => [
      key,
      typeof value === "string" ? value : JSON.stringify(value),
    ])
  ),
  id: "a1",
};
const TRAITS = {
  assertiveness: 1,
  cooperativeness: 1,
  economicFocus: 1,
  culturalOpenness: 1,
  riskTolerance: 1,
  ideologicalRigidity: 1,
  militarism: 1,
  isolationism: 1,
};
const NPC_ROW = { id: "n1", name: "Hawk", archetype: "peaceful_merchant" };
const ROLE_ROW = {
  id: "role1",
  name: "scribe",
  displayName: "Scribe",
  level: 50,
  isSystem: false,
};

const events = (headers?: Record<string, string>) =>
  adminWorldEventsRouter.createCaller(ctx(headers));
const archetypes = (headers?: Record<string, string>) =>
  economicArchetypesAdminRouter.createCaller(ctx(headers));
const npcs = () => npcPersonalitiesAdminRouter.createCaller(ctx());
const roles = () => rolesRouter.createCaller(ctx());
const users = () => adminUsersRouter.createCaller(ctx());

const DB_ADMIN = { adminId: "db_admin", adminName: "clerk_admin" };
const OPTION_AUDIT = {
  targetType: "diplomatic_option",
  targetId: "o1",
  targetName: "Trade pact",
  ...DB_ADMIN,
  timestamp: NOW,
  ipAddress: FORWARDED,
};
const ARCHETYPE_AUDIT = {
  targetType: "economic_archetype",
  targetId: "a1",
  targetName: "Nordic",
  ipAddress: "203.0.113.7",
};
const NPC_AUDIT = {
  targetType: "npc_personality",
  targetId: "n1",
  targetName: "Hawk",
  ...DB_ADMIN,
  ipAddress: "",
};
const ASSIGNMENT_AUDIT = {
  ...NPC_AUDIT,
  targetType: "npc_personality_assignment",
  targetId: "as1",
  targetName: "c1",
  changes: '{"personalityId":"n1"}',
};
const ROLE_AUDIT = {
  targetType: "role",
  targetId: "role1",
  targetName: "scribe",
  ...DB_ADMIN,
  timestamp: NOW,
};
const FORUM_AUDIT = { ...ROLE_AUDIT, targetType: "user", targetId: "u1", targetName: "u1" };

interface AdminAuditCase {
  arrange: () => void;
  /** The change itself, made to fail in the failure test. */
  write: () => jest.Mock;
  call: () => Promise<unknown>;
  row: object;
  /** What the admin sees when the audit row can't be written; null when that error is swallowed. */
  auditFailure: string | null;
}

const UPDATED_ROLE = { roleId: "role1", displayName: "Clerk", permissionIds: [] };

const ADMIN_AUDITED: Record<string, AdminAuditCase> = {
  DIPLOMATIC_OPTION_CREATED: {
    arrange: () => void db.diplomaticOption.create!.mockResolvedValue(OPTION_ROW),
    write: () => db.diplomaticOption.create!,
    call: () =>
      events().createDiplomaticOption({
        type: "partnership_goal",
        category: "trade",
        value: "Trade pact",
      }),
    row: { ...OPTION_AUDIT, changes: '{"type":"partnership_goal","category":"trade"}' },
    auditFailure: "Failed to create diplomatic option",
  },
  DIPLOMATIC_OPTION_UPDATED: {
    arrange: () => void db.diplomaticOption.update!.mockResolvedValue(OPTION_ROW),
    write: () => db.diplomaticOption.update!,
    call: () => events().updateDiplomaticOption({ id: "o1", data: { isActive: true } }),
    row: { ...OPTION_AUDIT, changes: '{"isActive":true}' },
    auditFailure: "Failed to update diplomatic option",
  },
  DIPLOMATIC_OPTION_DELETED: {
    arrange: () => void db.diplomaticOption.update!.mockResolvedValue(OPTION_ROW),
    write: () => db.diplomaticOption.update!,
    call: () => events().deleteDiplomaticOption({ id: "o1" }),
    row: { ...OPTION_AUDIT, changes: '{"isActive":false}' },
    auditFailure: "Failed to delete diplomatic option",
  },
  CREATE_WORLD_EVENT: {
    arrange: () =>
      void db.worldEvent.create!.mockResolvedValue({
        id: "e1",
        name: "Flood (saved)",
        affectedCountries: [],
      }),
    write: () => db.worldEvent.create!,
    call: () =>
      events().createWorldEvent({
        name: "Flood",
        type: "disaster",
        severity: 0.5,
        startsAt: new Date(),
        affectedCountryIds: ["c1", "c2"],
        generateEffects: false,
      }),
    row: {
      targetType: "world_event",
      targetId: "e1",
      targetName: "Flood (saved)",
      changes:
        '{"eventId":"e1","name":"Flood","type":"disaster","severity":0.5,"affectedCountries":2}',
      adminId: "db_admin",
      adminName: "Admin",
      timestamp: NOW,
    },
    auditFailure: "no audit",
  },
  ARCHETYPE_CREATED: {
    arrange: () => void db.economicArchetype.create!.mockResolvedValue(ARCHETYPE_ROW),
    write: () => db.economicArchetype.create!,
    call: () => archetypes().createArchetype(ARCHETYPE),
    row: {
      ...ARCHETYPE_AUDIT,
      adminId: "db_admin",
      adminName: "db_admin",
      changes: '{"era":"modern","region":"North","key":"k"}',
    },
    auditFailure: "Failed to create archetype",
  },
  ARCHETYPE_UPDATED: {
    arrange: () => void db.economicArchetype.update!.mockResolvedValue(ARCHETYPE_ROW),
    write: () => db.economicArchetype.update!,
    call: () => archetypes().updateArchetype({ id: "a1", ...ARCHETYPE }),
    row: {
      ...ARCHETYPE_AUDIT,
      adminId: "clerk_admin",
      adminName: "clerk_admin",
      changes: '{"era":"modern","region":"North","key":"k"}',
    },
    auditFailure: "Failed to update archetype",
  },
  ARCHETYPE_DELETED: {
    arrange: () => void db.economicArchetype.update!.mockResolvedValue(ARCHETYPE_ROW),
    write: () => db.economicArchetype.update!,
    call: () => archetypes().deleteArchetype({ id: "a1" }),
    row: {
      ...ARCHETYPE_AUDIT,
      adminId: "clerk_admin",
      adminName: "clerk_admin",
      changes: '{"deactivated":true}',
    },
    auditFailure: "Failed to delete archetype",
  },
  NPC_PERSONALITY_CREATED: {
    arrange: () => void db.nPCPersonality.create!.mockResolvedValue(NPC_ROW),
    write: () => db.nPCPersonality.create!,
    call: () =>
      npcs().createPersonality({
        name: "Hawk",
        archetype: "peaceful_merchant",
        traits: TRAITS,
        traitDescriptions: {},
        culturalProfile: {
          formality: 1,
          directness: 1,
          emotionality: 1,
          flexibility: 1,
          negotiationStyle: "x",
        },
        toneMatrix: {},
        responsePatterns: [],
        scenarioResponses: {},
        eventModifiers: {},
      }),
    row: { ...NPC_AUDIT, changes: '{"archetype":"peaceful_merchant"}' },
    auditFailure: null,
  },
  NPC_PERSONALITY_UPDATED: {
    arrange: () => void db.nPCPersonality.update!.mockResolvedValue(NPC_ROW),
    write: () => db.nPCPersonality.update!,
    call: () => npcs().updatePersonality({ id: "n1", name: "Hawk" }),
    row: { ...NPC_AUDIT, changes: "" },
    auditFailure: null,
  },
  NPC_PERSONALITY_DELETED: {
    arrange: () => void db.nPCPersonality.update!.mockResolvedValue(NPC_ROW),
    write: () => db.nPCPersonality.update!,
    call: () => npcs().deletePersonality({ id: "n1" }),
    row: { ...NPC_AUDIT, changes: "" },
    auditFailure: null,
  },
  NPC_PERSONALITY_ASSIGNED: {
    arrange: () => void db.nPCPersonalityAssignment.create!.mockResolvedValue({ id: "as1" }),
    write: () => db.nPCPersonalityAssignment.create!,
    call: () => npcs().assignPersonalityToCountry({ personalityId: "n1", countryId: "c1" }),
    row: ASSIGNMENT_AUDIT,
    auditFailure: null,
  },
  NPC_PERSONALITY_REASSIGNED: {
    arrange: () => {
      db.nPCPersonalityAssignment.findUnique!.mockResolvedValue({ id: "as1" });
      db.nPCPersonalityAssignment.update!.mockResolvedValue({ id: "as1" });
    },
    write: () => db.nPCPersonalityAssignment.update!,
    call: () => npcs().assignPersonalityToCountry({ personalityId: "n1", countryId: "c1" }),
    row: ASSIGNMENT_AUDIT,
    auditFailure: null,
  },
  ROLE_CREATED: {
    arrange: () => void tx.role.create!.mockResolvedValue(ROLE_ROW),
    write: () => tx.role.create!,
    call: () =>
      roles().createRole({ name: "scribe", displayName: "Scribe", level: 50, permissionIds: [] }),
    row: {
      ...ROLE_AUDIT,
      changes: '{"name":"scribe","displayName":"Scribe","level":50,"permissionsCount":0}',
    },
    auditFailure: "no audit",
  },
  ROLE_UPDATED: {
    arrange: () => void db.role.findUnique!.mockResolvedValue(ROLE_ROW),
    write: () => tx.role.update!,
    call: () => roles().updateRole(UPDATED_ROLE),
    row: { ...ROLE_AUDIT, changes: JSON.stringify(UPDATED_ROLE) },
    auditFailure: "no audit",
  },
  ROLE_DELETED: {
    arrange: () => {
      db.role.findUnique!.mockResolvedValue(ROLE_ROW);
      db.user.count!.mockResolvedValue(0);
    },
    write: () => db.role.delete!,
    call: () => roles().deleteRole({ roleId: "role1" }),
    row: { ...ROLE_AUDIT, changes: '{"roleName":"scribe","level":50}' },
    auditFailure: "no audit",
  },
  USER_ROLE_ASSIGNED: {
    arrange: () => {
      db.user.findUnique!.mockResolvedValue({ id: "u1", clerkUserId: "clerk_u1", roleId: "old" });
      db.role.findUnique!.mockResolvedValue(ROLE_ROW);
    },
    write: () => db.user.update!,
    call: () => roles().assignUserRole({ clerkUserId: "clerk_u1", roleId: "role1" }),
    row: {
      ...ROLE_AUDIT,
      targetType: "user",
      targetId: "u1",
      targetName: "clerk_u1",
      changes: '{"previousRoleId":"old","newRoleId":"role1","newRoleName":"scribe"}',
    },
    auditFailure: "no audit",
  },
  FORUM_ACCOUNT_LINKED: {
    arrange: () =>
      void jest.mocked(linkOldForumAccount).mockResolvedValue({ username: "Old" } as never),
    write: () => jest.mocked(linkOldForumAccount) as jest.Mock,
    call: () => users().linkUserForum({ userId: "u1", xenforoUserId: 77 }),
    row: { ...FORUM_AUDIT, changes: '{"xenforoUserId":77,"username":"Old"}' },
    auditFailure: "no audit",
  },
  FORUM_ACCOUNT_UNLINKED: {
    arrange: () =>
      void jest.mocked(unlinkOldForumAccount).mockResolvedValue({ released: 3 } as never),
    write: () => jest.mocked(unlinkOldForumAccount) as jest.Mock,
    call: () => users().unlinkUserForum({ userId: "u1" }),
    row: { ...FORUM_AUDIT, changes: '{"released":3}' },
    auditFailure: "no audit",
  },
};

describe.each(Object.entries(ADMIN_AUDITED))("%s", (action, c) => {
  beforeEach(() => c.arrange());

  it("records the change it made", async () => {
    await c.call();
    expect(adminRows()).toStrictEqual([{ data: { action, ...c.row } }]);
  });

  it("records nothing when the change fails", async () => {
    c.write().mockRejectedValue(new Error("db down"));
    await expect(c.call()).rejects.toThrow();
    expect(adminRows()).toStrictEqual([]);
  });

  it(`${c.auditFailure ? "fails" : "carries on"} when the audit row can't be written`, async () => {
    db.adminAuditLog.create!.mockRejectedValue(new Error("no audit"));
    if (c.auditFailure) {
      await expect(c.call()).rejects.toMatchObject({
        code: "INTERNAL_SERVER_ERROR",
        message: c.auditFailure,
      });
      expect(logged(warnLog)).not.toContain(SKIPPED);
    } else {
      await expect(c.call()).resolves.toMatchObject({ success: true });
      expect(logged(warnLog)).toContain(SKIPPED);
    }
  });
});

describe("the address an audit row records", () => {
  beforeEach(() => {
    db.diplomaticOption.update!.mockResolvedValue(OPTION_ROW);
    db.economicArchetype.update!.mockResolvedValue(ARCHETYPE_ROW);
  });
  it.each([
    ["the real IP without a forwarded header", { "x-real-ip": "198.51.100.2" }, "198.51.100.2"],
    ["unknown without either", {}, "unknown"],
  ])("is %s", async (_what, headers, ipAddress) => {
    await events(headers).deleteDiplomaticOption({ id: "o1" });
    await archetypes(headers).deleteArchetype({ id: "a1" });
    expect(adminRows().map((row) => row.data.ipAddress)).toEqual([ipAddress, ipAddress]);
  });
});

it("clears a cached profile only once the forum change is on record", async () => {
  jest.mocked(unlinkOldForumAccount).mockResolvedValue({ released: 3 } as never);
  db.adminAuditLog.create!.mockRejectedValue(new Error("no audit"));
  await expect(users().unlinkUserForum({ userId: "u1" })).rejects.toThrow("no audit");
  expect(globalCache.delete).not.toHaveBeenCalled();
});
