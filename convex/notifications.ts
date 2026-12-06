import { paginationOptsValidator } from "convex/server";
import { v } from "convex/values";
import { internalMutation, internalQuery, query } from "./_generated/server";
import { internal } from "./_generated/api";
import { requireViewer } from "./access";
import { notificationKind } from "./schema";
import { utcDate } from "../lib/board";

export const get = internalQuery({
  args: { eventId: v.id("notifications") },
  handler: (ctx, { eventId }) => ctx.db.get("notifications", eventId),
});

export const retry = internalMutation({
  args: { eventId: v.id("notifications"), attempt: v.number() },
  handler: async (ctx, { eventId, attempt }) => {
    const event = await ctx.db.get("notifications", eventId);
    if (event?.state !== "pending" || event.attempts >= attempt) return;
    const delay = [30_000, 120_000, 600_000][attempt - 1];
    if (delay === undefined) {
      await ctx.db.patch("notifications", eventId, { state: "failed", attempts: attempt });
      console.error("n8n delivery failed after retries", { eventId, attempt });
      return;
    }
    await ctx.db.patch("notifications", eventId, { attempts: attempt });
    await ctx.scheduler.runAfter(delay, internal.dispatch.deliver, { eventId, attempt: attempt + 1 });
  },
});

export const replay = internalMutation({
  args: { eventId: v.id("notifications") },
  handler: async (ctx, { eventId }) => {
    const event = await ctx.db.get("notifications", eventId);
    if (event?.state !== "failed" || event.kind !== "request") return;
    await ctx.db.patch("notifications", eventId, { state: "pending", attempts: 0 });
    await ctx.scheduler.runAfter(0, internal.dispatch.deliver, { eventId, attempt: 1 });
  },
});

export const prepareOverdue = internalMutation({
  args: { pagination: paginationOptsValidator, day: v.string() },
  handler: async (ctx, { pagination, day }) => {
    const loans = await ctx.db.query("loans").withIndex("by_status_end", (q) => q.eq("status", "approved").lt("end", day))
      .paginate(pagination);
    const eventIds = [];
    for (const loan of loans.page) {
      const eventKey = `overdue:${loan._id}:${day}`;
      const existing = await ctx.db.query("notifications").withIndex("by_event", (q) => q.eq("eventKey", eventKey)).unique();
      if (existing) {
        if (existing.state === "pending") eventIds.push(existing._id);
        continue;
      }
      const id = await ctx.db.insert("notifications", {
        eventKey, loanId: loan._id, recipient: loan.borrower, kind: "overdue", day, state: "pending", attempts: 0,
      });
      eventIds.push(id);
    }
    return { eventIds, cursor: loans.isDone ? null : loans.continueCursor, day };
  },
});

export const record = internalMutation({
  args: { eventIds: v.array(v.string()), kind: notificationKind },
  handler: async (ctx, { eventIds, kind }) => {
    let delivered = 0;
    for (const rawId of new Set(eventIds)) {
      const id = ctx.db.normalizeId("notifications", rawId);
      if (!id) continue;
      const event = await ctx.db.get("notifications", id);
      if (!event || event.kind !== kind || ["delivered", "skipped"].includes(event.state)) continue;
      const loan = await ctx.db.get("loans", event.loanId);
      const today = utcDate();
      const obsolete = !loan || (kind === "overdue" &&
        (loan.status !== "approved" || loan.end >= today || event.day !== today));
      await ctx.db.patch("notifications", id, { state: obsolete ? "skipped" : "delivered", processedAt: Date.now() });
      if (!obsolete) delivered += 1;
    }
    return { delivered };
  },
});

export const inbox = query({
  args: {},
  handler: async (ctx) => {
    const viewer = await requireViewer(ctx);
    const rows = await ctx.db.query("notifications")
      .withIndex("by_recipient_state_processed", (q) => q.eq("recipient", viewer.id).eq("state", "delivered"))
      .order("desc").take(20);
    return Promise.all(rows.map(async ({ _id, kind, loanStatus, loanId, processedAt }) => {
      const loan = await ctx.db.get("loans", loanId);
      const tool = loan ? await ctx.db.get("listings", loan.listingId) : null;
      return { _id, kind, loanStatus, tool: tool?.name ?? "Removed tool", processedAt: processedAt ?? 0 };
    }));
  },
});
