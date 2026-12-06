import { ConvexError } from "convex/values";
import type { MutationCtx, QueryCtx } from "./_generated/server";

export function isAdmin(subject: string) {
  return (process.env.ADMIN_CLERK_SUBJECTS ?? "").split(",").some((entry) => entry.trim() === subject);
}

export async function requireViewer(ctx: QueryCtx | MutationCtx) {
  const identity = await ctx.auth.getUserIdentity();
  if (!identity) throw new ConvexError("Sign in to continue.");
  return { id: identity.tokenIdentifier, admin: isAdmin(identity.subject) };
}
