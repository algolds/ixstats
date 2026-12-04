/**
 * Two-way Nation Identity Sync (Batch 5: Sync and control):
 * Keeps a nation's name, flag, and map colour synchronized across `Country`, `NationalIdentity`,
 * and every active political `MapLayer` linked to that nation, regardless of whether the change
 * starts in the map editor or in MyCountry / country settings.
 */
import type { Prisma, PrismaClient } from "@prisma/client";
import { isRealmImageUrl } from "~/lib/realms/realm-region";
import { checkCountryName, renameCountryInTx } from "~/server/shared/country-rename";
import { invalidateRealmMap } from "~/server/shared/map-invalidation";
import { isDraftRealm } from "./map-draft-guard";
import { withMapChange, LONG_TX } from "./map-change-log";

const HEX_COLOR = /^#[0-9a-fA-F]{6}$/;

function asProps(raw: Prisma.JsonValue | null | undefined): Record<string, unknown> {
  return raw && typeof raw === "object" && !Array.isArray(raw)
    ? { ...(raw as Record<string, unknown>) }
    : {};
}

export interface NationIdentitySnapshot {
  featureId: string;
  countryId: string | null;
  name: string;
  slug: string | null;
  flag: string | null;
  fillColor: string | null;
  ownerUserId?: string | null;
}

export interface SyncNationIdentityOptions {
  /** Realm founders, site admins, or the nation's own player may change claimed nation name/flag. */
  isFounder?: boolean;
  actorUserId?: string | null;
}

/** Reads the unified identity (name, flag, map colour) for a political feature or country. */
export async function getNationIdentity(
  db: PrismaClient,
  realmId: string,
  ref: { featureId?: string; countryId?: string }
): Promise<NationIdentitySnapshot | null> {
  const layer = await db.mapLayer.findFirst({
    where: {
      realmId,
      layerType: "political",
      isActive: true,
      ...(ref.featureId ? { featureId: ref.featureId } : { countryId: ref.countryId }),
    },
    select: {
      featureId: true,
      displayName: true,
      countryId: true,
      properties: true,
      country: { select: { id: true, name: true, slug: true, flag: true, ownerUserId: true } },
    },
  });
  if (!layer) return null;
  const props = asProps(layer.properties);
  const fill =
    typeof props.fill === "string" && HEX_COLOR.test(props.fill)
      ? props.fill
      : typeof props._fillColor === "string" && HEX_COLOR.test(props._fillColor)
        ? props._fillColor
        : null;
  return {
    featureId: layer.featureId,
    countryId: layer.countryId,
    name: layer.country?.name ?? layer.displayName ?? layer.featureId,
    slug: layer.country?.slug ?? null,
    flag: layer.country?.flag ?? null,
    fillColor: fill,
    ownerUserId: layer.country?.ownerUserId ?? null,
  };
}

export interface SyncNationIdentityInput {
  featureId: string;
  name?: string;
  flag?: string | null;
  fillColor?: string;
}

/**
 * Updates a nation's identity (name, flag, and/or map colour) from the map editor and syncs both
 * `MapLayer` and `Country` / `NationalIdentity` in one atomic operation.
 */
export async function syncNationIdentityFromMap(
  db: PrismaClient,
  realmId: string,
  userId: string,
  input: SyncNationIdentityInput,
  options: SyncNationIdentityOptions = {}
): Promise<NationIdentitySnapshot | null> {
  if (input.fillColor !== undefined && !HEX_COLOR.test(input.fillColor)) {
    throw new Error("Map colour must be a 6-digit hex code such as #3b82f6");
  }
  const normalizedFlag = input.flag === undefined ? undefined : input.flag?.trim() || null;
  if (normalizedFlag !== undefined && normalizedFlag !== null && !isRealmImageUrl(normalizedFlag)) {
    throw new Error("Flag URL must be an https:// image address or uploaded image path");
  }

  const layer = await db.mapLayer.findFirst({
    where: { realmId, layerType: "political", featureId: input.featureId, isActive: true },
    select: {
      id: true,
      featureId: true,
      displayName: true,
      countryId: true,
      properties: true,
      country: {
        select: { id: true, realmId: true, name: true, slug: true, flag: true, ownerUserId: true },
      },
    },
  });
  if (!layer) return null;

  const inDraft = await isDraftRealm(db, realmId);
  const trimmedName = input.name?.trim();
  const changingName = Boolean(trimmedName && layer.country && trimmedName !== layer.country.name);
  const changingFlag =
    normalizedFlag !== undefined && layer.country != null && normalizedFlag !== (layer.country.flag ?? null);

  if (!inDraft && layer.country?.ownerUserId && (changingName || changingFlag)) {
    const canEditClaimed =
      options.isFounder === true ||
      (options.actorUserId != null && options.actorUserId === layer.country.ownerUserId);
    if (!canEditClaimed) {
      throw new Error(
        "Only the nation's owner, realm founder, or a site admin can change a claimed nation's name or flag"
      );
    }
  }

  if (!inDraft && changingName && layer.country && trimmedName) {
    const check = await checkCountryName(db, layer.country, trimmedName);
    if (!check.available) {
      throw new Error(check.reason ?? "That nation name is not available");
    }
  }

  const siblingLayers =
    layer.countryId && (input.fillColor || trimmedName)
      ? await db.mapLayer.findMany({
          where: {
            realmId,
            layerType: "political",
            countryId: layer.countryId,
            isActive: true,
            id: { not: layer.id },
          },
          select: { id: true, properties: true },
        })
      : [];

  const nextProps = asProps(layer.properties);
  if (input.fillColor) {
    nextProps.fill = input.fillColor;
    nextProps._fillColor = input.fillColor;
  }

  const summaryParts: string[] = [];
  if (trimmedName) summaryParts.push(`renamed to "${trimmedName}"`);
  if (normalizedFlag !== undefined) summaryParts.push("updated flag");
  if (input.fillColor) summaryParts.push(`recoloured to ${input.fillColor}`);
  const summary =
    summaryParts.length > 0
      ? `Updated ${layer.displayName ?? layer.featureId}: ${summaryParts.join(", ")}`
      : `Updated ${layer.displayName ?? layer.featureId}`;

  const touchedRefs = [
    { table: "MapLayer" as const, id: layer.id },
    ...siblingLayers.map((sib) => ({ table: "MapLayer" as const, id: sib.id })),
  ];

  const { result } = await withMapChange(
    db,
    {
      realmId,
      userId,
      countryId: layer.countryId,
      // a live rename or flag change also writes the Country row (not revertable from History)
      kind: !inDraft && layer.country && (trimmedName || normalizedFlag !== undefined) ? "identity" : "shape",
      summary,
    },
    touchedRefs,
    async () => {
      let finalName = trimmedName ?? layer.country?.name ?? layer.displayName ?? layer.featureId;
      let finalSlug = layer.country?.slug ?? null;
      let finalFlag = layer.country?.flag ?? null;

      await db.$transaction(async (tx) => {
        // Defer live Country / NationalIdentity writes while editing inside a private map_draft realm.
        if (inDraft && normalizedFlag !== undefined) {
          throw new Error("Flag changes must be made on the live map, not inside a draft");
        }
        if (!inDraft && layer.country) {
          if (trimmedName && trimmedName !== layer.country.name) {
            const renamed = await renameCountryInTx(
              tx,
              { id: layer.country.id, slug: layer.country.slug },
              trimmedName,
              normalizedFlag !== undefined ? { flag: normalizedFlag } : {}
            );
            finalName = renamed.name;
            finalSlug = renamed.slug;
            if (normalizedFlag !== undefined) finalFlag = normalizedFlag;
          } else if (normalizedFlag !== undefined) {
            await tx.country.update({
              where: { id: layer.country.id },
              data: { flag: normalizedFlag },
            });
            finalFlag = normalizedFlag;
          }
        }

        await tx.mapLayer.update({
          where: { id: layer.id },
          data: {
            ...(trimmedName ? { displayName: finalName } : {}),
            ...(input.fillColor ? { properties: nextProps as Prisma.InputJsonValue } : {}),
          },
        });

        // If the country owns additional political shapes in the same realm, keep their colour/name synced too
        if ((input.fillColor || trimmedName) && siblingLayers.length > 0) {
          for (const sib of siblingLayers) {
            const sibData: Prisma.MapLayerUpdateInput = {};
            if (trimmedName) sibData.displayName = finalName;
            if (input.fillColor) {
              const sibProps = asProps(sib.properties);
              sibProps.fill = input.fillColor;
              sibProps._fillColor = input.fillColor;
              sibData.properties = sibProps as Prisma.InputJsonValue;
            }
            await tx.mapLayer.update({
              where: { id: sib.id },
              data: sibData,
            });
          }
        }
      }, LONG_TX);

      const fill =
        input.fillColor ??
        (typeof nextProps.fill === "string" && HEX_COLOR.test(nextProps.fill) ? nextProps.fill : null);
      return {
        result: {
          featureId: layer.featureId,
          countryId: layer.countryId,
          name: finalName,
          slug: finalSlug,
          flag: finalFlag,
          fillColor: fill,
        },
      };
    }
  );

  await invalidateRealmMap(db, realmId, { physical: false });
  return result;
}

/**
 * Syncs a country's map colour from MyCountry / country settings directly onto its political MapLayer(s).
 */
export async function syncCountryMapColorFromCountry(
  db: PrismaClient,
  countryId: string,
  fillColor: string
): Promise<{ updated: number; fillColor: string }> {
  if (!HEX_COLOR.test(fillColor)) {
    throw new Error("Map colour must be a 6-digit hex code");
  }
  const country = await db.country.findUnique({
    where: { id: countryId },
    select: { realmId: true },
  });
  if (!country) return { updated: 0, fillColor };

  const layers = await db.mapLayer.findMany({
    where: { realmId: country.realmId, countryId, layerType: "political", isActive: true },
    select: { id: true, properties: true },
  });
  for (const l of layers) {
    const props = asProps(l.properties);
    props.fill = fillColor;
    props._fillColor = fillColor;
    await db.mapLayer.update({
      where: { id: l.id },
      data: { properties: props as Prisma.InputJsonValue },
    });
  }
  if (layers.length > 0) await invalidateRealmMap(db, country.realmId, { physical: false });
  return { updated: layers.length, fillColor };
}
