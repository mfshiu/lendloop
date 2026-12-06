import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";
import { categories, conditions, loanStatuses } from "../lib/board";

export const category = v.union(...categories.map((value) => v.literal(value)));
export const condition = v.union(...conditions.map((value) => v.literal(value)));
export const loanStatus = v.union(...loanStatuses.map((value) => v.literal(value)));
export const requestStatus = v.union(v.literal("approved"), v.literal("declined"), v.literal("returned"));
export const notificationKind = v.union(v.literal("request"), v.literal("overdue"));

export default defineSchema({
  listings: defineTable({
    owner: v.string(),
    name: v.string(),
    category,
    condition,
    description: v.string(),
    archived: v.boolean(),
  }).index("by_archived", ["archived"]),
  trustedLenders: defineTable({ owner: v.string() }).index("by_owner", ["owner"]),
  loans: defineTable({
    listingId: v.id("listings"),
    lender: v.string(),
    borrower: v.string(),
    start: v.string(),
    end: v.string(),
    status: loanStatus,
  })
    .index("by_listing_status_end", ["listingId", "status", "end"])
    .index("by_status_end", ["status", "end"])
    .index("by_lender", ["lender"])
    .index("by_borrower", ["borrower"]),
  notifications: defineTable({
    eventKey: v.string(),
    loanId: v.id("loans"),
    recipient: v.string(),
    kind: notificationKind,
    loanStatus: v.optional(loanStatus),
    day: v.optional(v.string()),
    attempts: v.number(),
    state: v.union(v.literal("pending"), v.literal("delivered"), v.literal("skipped"), v.literal("failed")),
    processedAt: v.optional(v.number()),
  })
    .index("by_event", ["eventKey"])
    .index("by_loan", ["loanId"])
    .index("by_recipient_state_processed", ["recipient", "state", "processedAt"]),
});
