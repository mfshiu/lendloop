import { v } from "convex/values";
import { internalAction } from "./_generated/server";
import { internal } from "./_generated/api";
import { signedRequest } from "./signatures";

export const deliver = internalAction({
  args: { eventId: v.id("notifications"), attempt: v.number() },
  handler: async (ctx, { eventId, attempt }) => {
    const event = await ctx.runQuery(internal.notifications.get, { eventId });
    if (event?.state !== "pending" || event.attempts >= attempt) return;
    try {
      const location = process.env.N8N_REQUEST_WEBHOOK_URL;
      const secret = process.env.CONVEX_TO_N8N_SECRET;
      if (!location || !secret) throw new Error("Missing n8n configuration");
      const url = new URL(location);
      const signed = await signedRequest(url.pathname, JSON.stringify({ eventId }), secret);
      const response = await fetch(url, {
        ...signed, redirect: "error", signal: AbortSignal.timeout(15_000),
      });
      if (!response.ok) throw new Error(`Webhook HTTP ${response.status}`);
      const result = await ctx.runQuery(internal.notifications.get, { eventId });
      if (result?.state !== "delivered" && result?.state !== "skipped") {
        throw new Error("Webhook completed without recording delivery");
      }
    } catch (error) {
      console.warn("n8n request delivery attempt failed", { eventId, attempt, reason: error instanceof Error ? error.message : "Unknown error" });
      await ctx.runMutation(internal.notifications.retry, { eventId, attempt });
    }
  },
});
