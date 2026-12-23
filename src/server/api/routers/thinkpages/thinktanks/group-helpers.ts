/** Helpers for ThinkTank group rows (split out of groups.ts). */

import type { PrismaClient } from "@prisma/client";
import { pickDisplayName, UNKNOWN_DISPLAY_NAME } from "~/server/shared/display-names";
import { PERSONAL_ACCOUNT_TYPE } from "~/server/shared/thinkpages-personal-account";

export type GroupMemberRow = { userId: string; role: string };

export type GroupSettings = {
  allowPersonaPosting?: boolean;
  rules?: string;
  bannerUrl?: string;
  themeAccent?: string;
  pinnedDocIds?: string[];
};

export function parseGroupSettings(raw: string | null, groupId: string): GroupSettings {
  const settings: GroupSettings = { allowPersonaPosting: false };
  if (!raw) return settings;
  try {
    return { ...settings, ...JSON.parse(raw) };
  } catch (err) {
    console.warn("[ThinkTanks] Malformed settings on group", groupId, err);
    return settings;
  }
}

export function parseGroupTags(raw: string | null): string[] {
  if (!raw) return [];
  try {
    return JSON.parse(raw);
  } catch {
    return [raw];
  }
}

export function viewerMembership(
  group: { createdBy: string; members: GroupMemberRow[] },
  viewerId: string
) {
  if (!viewerId) return { isMember: false, userRole: null };
  const isOwner = group.createdBy === viewerId;
  const isMember = isOwner || group.members.some((m) => m.userId === viewerId);
  const userRole = isOwner
    ? "owner"
    : group.members.find((m) => m.userId === viewerId)?.role || (isMember ? "member" : null);
  return { isMember, userRole };
}

/** Auto-heal a missing ThinkShare conversation for the group (mutates `group` to match). */
export async function healGroupConversation(
  db: Pick<PrismaClient, "thinkshareConversation" | "thinktankGroup">,
  group: {
    id: string;
    name: string;
    avatar: string | null;
    conversationId: string | null;
    conversation: { id: string; lastActivity: Date } | null;
    members: GroupMemberRow[];
  }
) {
  if (group.conversationId && group.conversation) return;
  try {
    const newConv = await db.thinkshareConversation.create({
      data: {
        type: "group",
        name: group.name,
        avatar: group.avatar,
        source: "thinktank",
        sourceId: group.id,
        participants: {
          create: group.members.map((m) => ({
            userId: m.userId,
            role: m.role === "owner" || m.role === "admin" ? "admin" : "participant",
          })),
        },
      },
    });

    await db.thinktankGroup.update({
      where: { id: group.id },
      data: { conversationId: newConv.id },
    });

    group.conversationId = newConv.id;
    group.conversation = { id: newConv.id, lastActivity: newConv.createdAt };
  } catch (e) {
    console.warn("[ThinkTanks] Failed to auto-heal group conversation:", e);
  }
}

type GroupDb = Pick<
  PrismaClient,
  "thinkshareConversation" | "thinktankGroup" | "user" | "thinkpagesAccount"
>;

/** Players' user rows for display (an old wiki name is never one: it is a name claim, shown on the passport). */
export function displayUsers(db: GroupDb, clerkUserIds: string[]) {
  return db.user.findMany({
    where: { clerkUserId: { in: clerkUserIds } },
    select: {
      id: true,
      clerkUserId: true,
      forumUsername: true,
      handle: true,
      country: { select: { id: true, name: true, flag: true } },
    },
  });
}

/** Members joined to their user record and personal account for display; never to another persona they run. */
export async function enrichGroupMembers<M extends GroupMemberRow>(
  db: GroupDb,
  members: M[]
): Promise<Array<M & { user: any }>> {
  const memberUserIds = members.map((m) => m.userId);
  const [users, userAccounts] = await Promise.all([
    displayUsers(db, memberUserIds),
    db.thinkpagesAccount.findMany({
      where: {
        clerkUserId: { in: memberUserIds },
        isActive: true,
        accountType: PERSONAL_ACCOUNT_TYPE,
      },
      select: { clerkUserId: true, profileImageUrl: true, displayName: true, username: true },
      orderBy: { createdAt: "asc" },
    }),
  ]);

  const userMap = new Map(users.map((u) => [u.clerkUserId, u]));
  const accountMap = new Map<string, (typeof userAccounts)[number]>();
  for (const acc of userAccounts) {
    if (!accountMap.has(acc.clerkUserId)) accountMap.set(acc.clerkUserId, acc);
  }

  return members.map((m) => {
    const u = userMap.get(m.userId);
    const acc = accountMap.get(m.userId);
    if (u) {
      return {
        ...m,
        user: {
          ...u,
          avatarUrl: acc?.profileImageUrl || null,
          displayName:
            pickDisplayName({ ...u, thinkpagesDisplayName: acc?.displayName }) ??
            UNKNOWN_DISPLAY_NAME,
        },
      };
    }
    return {
      ...m,
      user: acc
        ? {
            clerkUserId: m.userId,
            avatarUrl: acc.profileImageUrl || null,
            displayName: acc.displayName || acc.username,
            country: null,
          }
        : null,
    };
  });
}
