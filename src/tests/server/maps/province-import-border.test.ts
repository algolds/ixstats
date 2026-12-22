/** @jest-environment node */
/**
 * A nation's shape is also copied into every hidden draft realm, and an old one can stay behind inactive: the province
 * importer and the claim hand-over read only the active shape in the nation's own realm.
 */
jest.mock("~/env", () => ({ env: { DATABASE_URL: "file:./test.db", NODE_ENV: "test" } }));
jest.mock("~/server/db", () => ({ db: {} }));

import type { Prisma } from "@prisma/client";
import { geoAdminProvincesRouter } from "~/server/api/routers/geo/admin/provinces";
import { createCallerFactory } from "~/server/api/trpc";
import { hasMapRegion } from "~/server/modules/realms/realms.handover";
import { createMockRouterContext } from "~/tests/helpers/router-context";

const COUNTRY = "c_caphiria";
interface Shape {
  id: string;
  realmId: string;
  isActive: boolean;
  countryId: string;
  layerType: string;
  featureId: string;
  geometry: { type: string; coordinates: number[][][] };
}
const shape = (id: string, realmId: string, isActive: boolean): Shape => ({
  id,
  realmId,
  isActive,
  countryId: COUNTRY,
  layerType: "political",
  featureId: id,
  geometry: { type: "Polygon", coordinates: [] },
});
const DRAFT_COPY = shape("draft_copy", "r_draft", true);
const INACTIVE = shape("inactive", "r_eurth", false);
const LIVE = shape("live", "r_eurth", true);

function fakeDb(shapes: Shape[]) {
  return {
    country: {
      findUnique: jest.fn(async () => ({ id: COUNTRY, realmId: "r_eurth", name: "Caphiria" })),
    },
    subdivision: { findMany: jest.fn(async () => []) },
    mapLayer: {
      findFirst: jest.fn(
        async ({ where }: { where: Partial<Shape> }) =>
          shapes.find((s) =>
            (Object.keys(where) as (keyof Shape)[]).every((k) => s[k] === where[k])
          ) ?? null
      ),
    },
  };
}

const caller = (db: object) =>
  createCallerFactory(geoAdminProvincesRouter)(
    createMockRouterContext({
      db,
      auth: { userId: "admin_1" },
      user: {
        id: "db_admin",
        clerkUserId: "admin_1",
        role: { name: "admin", level: 10 },
        country: null,
      },
    }) as never
  );

it("previews the import against the live border", async () => {
  const preview = await caller(fakeDb([DRAFT_COPY, INACTIVE, LIVE])).getProvinceImportPreview({
    countryId: COUNTRY,
  });
  expect(preview.featureId).toBe("live");
});

it("parses an upload against the live border", async () => {
  const db = fakeDb([
    DRAFT_COPY,
    INACTIVE,
    { ...LIVE, geometry: { type: "MultiPolygon", coordinates: [] } },
  ]);
  const parsed = await caller(db).parseProvinceUpload({
    countryId: COUNTRY,
    svgContent: '<svg viewBox="0 0 10 10"><path id="West" d="M0 0H5V5H0Z"/></svg>',
  });
  expect(parsed.countryBorder).toMatchObject({ type: "MultiPolygon" });
});

it("counts a nation as placed only by an active shape in its own realm", async () => {
  const placed = (shapes: Shape[]) =>
    hasMapRegion(fakeDb(shapes) as unknown as Prisma.TransactionClient, COUNTRY);
  expect(await placed([DRAFT_COPY, INACTIVE])).toBe(false);
  expect(await placed([LIVE])).toBe(true);
});
