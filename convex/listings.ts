import { ConvexError, v } from "convex/values";
import { mutation, query, type QueryCtx } from "./_generated/server";
import type { Doc } from "./_generated/dataModel";
import { requireViewer } from "./access";
import { category, condition } from "./schema";
import { utcDate } from "../lib/board";

const fields = { name: v.string(), category, condition, description: v.string() };

function clean(values: Pick<Doc<"listings">, keyof typeof fields>) {
  const name = values.name.trim();
  const description = values.description.trim();
  if (name.length < 2 || name.length > 70) throw new ConvexError("Use 2–70 characters for the tool name.");
  if (description.length < 3 || description.length > 240) {
    throw new ConvexError("Use 3–240 characters for the description.");
  }
  return { name, category: values.category, condition: values.condition, description };
}

async function availableToday(ctx: QueryCtx, listing: Doc<"listings">, today: string) {
  const overdueOrActive = await ctx.db.query("loans")
    .withIndex("by_listing_status_end", (q) => q.eq("listingId", listing._id).eq("status", "approved"))
    .filter((q) => q.lte(q.field("start"), today))
    .first();
  return !overdueOrActive;
}

export const publicBoard = query({
  args: {},
  handler: async (ctx) => {
    const listings = await ctx.db.query("listings").withIndex("by_archived", (q) => q.eq("archived", false))
      .order("desc").collect();
    const today = utcDate();
    const usable = await Promise.all(listings.map((listing) => availableToday(ctx, listing, today)));
    return listings.flatMap(({ name, category }, index) => usable[index] ? [{ name, category }] : []);
  },
});

export const board = query({
  args: {},
  handler: async (ctx) => {
    const viewer = await requireViewer(ctx);
    const today = utcDate();
    const listings = await ctx.db.query("listings").withIndex("by_archived", (q) => q.eq("archived", false))
      .order("desc").collect();
    const tools = await Promise.all(listings.map(async (listing) => {
      const [available, trusted] = await Promise.all([
        availableToday(ctx, listing, today),
        ctx.db.query("trustedLenders").withIndex("by_owner", (q) => q.eq("owner", listing.owner)).unique(),
      ]);
      const { _id, name, category, condition, description } = listing;
      return { _id, name, category, condition, description, available, trusted: !!trusted, owned: listing.owner === viewer.id };
    }));
    return { admin: viewer.admin, tools };
  },
});

export const create = mutation({
  args: fields,
  handler: async (ctx, args) => {
    const viewer = await requireViewer(ctx);
    return ctx.db.insert("listings", { ...clean(args), owner: viewer.id, archived: false });
  },
});

export const update = mutation({
  args: { id: v.id("listings"), ...fields },
  handler: async (ctx, { id, ...values }) => {
    const viewer = await requireViewer(ctx);
    const listing = await ctx.db.get("listings", id);
    if (!listing || listing.archived || listing.owner !== viewer.id) {
      throw new ConvexError("You can only edit your own active listings.");
    }
    await ctx.db.patch("listings", id, clean(values));
  },
});

export const remove = mutation({
  args: { id: v.id("listings") },
  handler: async (ctx, { id }) => {
    const viewer = await requireViewer(ctx);
    const listing = await ctx.db.get("listings", id);
    if (!listing || (!viewer.admin && listing.owner !== viewer.id)) {
      throw new ConvexError("You cannot remove this listing.");
    }
    if (!listing.archived) await ctx.db.patch("listings", id, { archived: true });
  },
});

export const setTrusted = mutation({
  args: { id: v.id("listings"), trusted: v.boolean() },
  handler: async (ctx, { id, trusted }) => {
    if (!(await requireViewer(ctx)).admin) throw new ConvexError("Admin access is required.");
    const listing = await ctx.db.get("listings", id);
    if (!listing || listing.archived) throw new ConvexError("Listing unavailable.");
    const existing = await ctx.db.query("trustedLenders").withIndex("by_owner", (q) => q.eq("owner", listing.owner)).unique();
    if (trusted && !existing) await ctx.db.insert("trustedLenders", { owner: listing.owner });
    if (!trusted && existing) await ctx.db.delete("trustedLenders", existing._id);
  },
});
