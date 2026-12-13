import { db,eq, memberships, workspaces } from "@agentdesk/db";

// Create a user's first workspace and make them a member: all or nothing.
export async function createPersonalWorkspace(userId: string, userName: string) {
  return db.transaction(async (tx) => {
    // 1. Insert the workspace and get the new row back (with its generated id).
    const [workspace] = await tx
      .insert(workspaces)
      .values({ name: `${userName}'s workspace`, createdBy: userId })
      .returning();

    // Our strict TypeScript setting says an array item might be missing.
    if (!workspace) throw new Error("Failed to create workspace");

    // 2. Link the user to it.
    await tx.insert(memberships).values({ userId, workspaceId: workspace.id });

    return workspace;
  });
}

// Find the workspace a user belongs to (their first one, for now).
export async function getUserWorkspace(userId: string) {
  const [row] = await db
    .select({ id: workspaces.id, name: workspaces.name })
    .from(memberships)
    .innerJoin(workspaces, eq(memberships.workspaceId, workspaces.id))
    .where(eq(memberships.userId, userId))
    .limit(1);

  return row ?? null;
}