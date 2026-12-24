/**
 * Realm-admin Map Notes schema (Batch 6: Working together).
 * Notes are pinned to a spot ([lng, lat]) and/or a nation, visible only to realm map admins,
 * and listed under "Needs attention" until resolved. Stored in `Realm.settings.map.notes`.
 */
import * as z from "zod";

export const MAX_MAP_NOTES_PER_REALM = 200;

export const MapNoteSchema = z.object({
  id: z.string().min(1).max(64),
  text: z.string().trim().min(1).max(600),
  /** Optional map pin anchor `[lng, lat]`. */
  coordinates: z
    .tuple([z.number().finite().min(-180).max(180), z.number().finite().min(-90).max(90)])
    .nullable()
    .optional(),
  featureId: z.string().min(1).max(120).nullable().optional(),
  countryId: z.string().min(1).max(120).nullable().optional(),
  nationName: z.string().trim().max(120).nullable().optional(),
  authorId: z.string().min(1).max(128),
  authorName: z.string().trim().min(1).max(100),
  createdAt: z.string().datetime(),
  resolvedAt: z.string().datetime().nullable().optional(),
  resolvedBy: z.string().max(128).nullable().optional(),
});

export type MapNote = z.infer<typeof MapNoteSchema>;

export const MapNotesListSchema = z.array(MapNoteSchema).max(MAX_MAP_NOTES_PER_REALM);
