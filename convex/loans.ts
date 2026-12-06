import { ConvexError, v } from "convex/values";
import { mutation, query, type MutationCtx, type QueryCtx } from "./_generated/server";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { requireViewer } from "./access";
import { requestStatus } from "./schema";
import { utcDate } from "../lib/board";

function day(value: string) {
  const timestamp = Date.parse(value);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || !Number.isFinite(timestamp) || utcDate(timestamp) !== value) {
    throw new ConvexError("Choose valid calendar dates.");
  }
  return timestamp;
}

async function notify(ctx: MutationCtx, loanId: Id<"loans">, recipient: string, status: Doc<"loans">["status"]) {
  const eventId = await ctx.db.insert("notifications", {
    eventKey: `request:${loanId}:${status}`, loanId, recipient, loanStatus: status,
    kind: "request", state: "pending", attempts: 0,
  });
  await ctx.scheduler.runAfter(0, internal.dispatch.deliver, { eventId, attempt: 1 });
}

export const request = mutation({
  args: { listingId: v.id("listings"), start: v.string(), end: v.string() },
  handler: async (ctx, { listingId, start, end }) => {
    const viewer = await requireViewer(ctx);
    const duration = day(end) - day(start);
    const today = utcDate();
    if (start < today || duration < 0 || duration >= 30 * 86_400_000) {
      throw new ConvexError("Choose up to 30 days, starting today or later (UTC).");
    }
    const listing = await ctx.db.get("listings", listingId);
    if (!listing || listing.archived || listing.owner === viewer.id) {
      throw new ConvexError("This tool cannot be requested.");
    }
    const duplicate = await ctx.db.query("loans").withIndex("by_borrower", (q) => q.eq("borrower", viewer.id))
      .filter((q) => q.and(q.eq(q.field("listingId"), listingId), q.eq(q.field("start"), start),
        q.eq(q.field("end"), end), q.eq(q.field("status"), "pending"))).first();
    if (duplicate) return duplicate._id;
    const id = await ctx.db.insert("loans", {
      listingId, borrower: viewer.id, lender: listing.owner, start, end, status: "pending",
    });
    await notify(ctx, id, listing.owner, "pending");
    return id;
  },
});

export const changeStatus = mutation({
  args: { id: v.id("loans"), status: requestStatus },
  handler: async (ctx, { id, status }) => {
    const viewer = await requireViewer(ctx);
    const loan = await ctx.db.get("loans", id);
    if (!loan) throw new ConvexError("Loan unavailable.");
    const isLender = loan.lender === viewer.id;
    const isBorrower = loan.borrower === viewer.id;
    if (status === "returned" ? !isLender && !isBorrower : !isLender) {
      throw new ConvexError("You cannot change this request.");
    }
    if (loan.status === status) return;
    if (loan.status !== (status === "returned" ? "approved" : "pending")) {
      throw new ConvexError("This request has already changed. Refresh and try again.");
    }
    if (status === "approved") {
      const listing = await ctx.db.get("listings", loan.listingId);
      if (!listing || listing.archived) throw new ConvexError("This listing has been removed.");
      const today = utcDate();
      if (loan.start < today) throw new ConvexError("This request starts in the past. Ask for new dates.");
      const booked = await ctx.db.query("loans")
        .withIndex("by_listing_status_end", (q) => q.eq("listingId", loan.listingId).eq("status", "approved"))
        .filter((q) => q.or(
          q.and(q.gte(q.field("end"), loan.start), q.lte(q.field("start"), loan.end)),
          q.lt(q.field("end"), today),
        )).first();
      if (booked) throw new ConvexError("An approved or overdue loan makes the tool unavailable for these dates.");
    }
    if (status === "returned" && loan.start > utcDate()) {
      throw new ConvexError("This loan has not started yet.");
    }
    await ctx.db.patch("loans", id, { status });
    await notify(ctx, id, isLender ? loan.borrower : loan.lender, status);
  },
});

async function loanCards(ctx: QueryCtx, loans: Doc<"loans">[], recipient: string) {
  const today = utcDate();
  return Promise.all(loans.map(async ({ _id, listingId, start, end, status }) => {
    const [tool, notifications] = await Promise.all([
      ctx.db.get("listings", listingId),
      ctx.db.query("notifications").withIndex("by_loan", (q) => q.eq("loanId", _id)).order("desc").take(12),
    ]);
    const reminder = notifications.find((entry) => entry.recipient === recipient &&
      entry.kind === "overdue" && entry.state === "delivered");
    return {
      _id, start, end, status, tool: tool?.name ?? "Removed tool", archived: tool?.archived ?? true,
      overdue: status === "approved" && end < today,
      canReturn: status === "approved" && start <= today,
      reminderDay: reminder?.day ?? null,
    };
  }));
}

export const mine = query({
  args: { direction: v.union(v.literal("outgoing"), v.literal("incoming")) },
  handler: async (ctx, { direction }) => {
    const viewer = await requireViewer(ctx);
    const loans = direction === "outgoing"
      ? await ctx.db.query("loans").withIndex("by_borrower", (q) => q.eq("borrower", viewer.id)).order("desc").collect()
      : await ctx.db.query("loans").withIndex("by_lender", (q) => q.eq("lender", viewer.id)).order("desc").collect();
    return loanCards(ctx, loans, viewer.id);
  },
});

export const all = query({
  args: {},
  handler: async (ctx) => {
    const viewer = await requireViewer(ctx);
    if (!viewer.admin) throw new ConvexError("Admin access is required.");
    const loans = await ctx.db.query("loans").order("desc").collect();
    const listings = await Promise.all(loans.map(({ listingId }) => ctx.db.get("listings", listingId)));
    return loans.map(({ _id, start, end, status }, index) => ({
      _id, start, end, status, tool: listings[index]?.name ?? "Removed tool",
    }));
  },
});
