export const ROLES = ["owner", "editor", "writer"] as const;
export type Role = (typeof ROLES)[number];
export type Person = { id: string; name: string; email: string; role: Role };

export const canPublish = (role: Role) => role !== "writer";
/** Writers work on drafts. What visitors can see belongs to editors and owners. */
export const canChange = (role: Role, entry: { published: boolean }) => canPublish(role) || !entry.published;
export const canManage = (role: Role) => role === "owner";
