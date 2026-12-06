import { httpRouter } from "convex/server";
import { internal } from "./_generated/api";
import { httpAction } from "./_generated/server";
import { validSignature } from "./signatures";
import { utcDate } from "../lib/board";

const http = httpRouter();
const MAX_SIZE = 8192;

function error(status: number, message: string) {
  return Response.json({ error: message }, { status });
}

async function signedPayload(req: Request): Promise<Record<string, unknown> | Response> {
  const secret = process.env.N8N_TO_CONVEX_SECRET;
  if (!secret) return error(503, "Automation unavailable.");
  const timestamp = req.headers.get("x-lendloop-timestamp") ?? "";
  const signature = req.headers.get("x-lendloop-signature") ?? "";
  if (!timestamp || !signature) return error(401, "Invalid signature.");
  const reader = req.body?.getReader();
  if (!reader) return error(400, "Missing body.");

  const decoder = new TextDecoder();
  let raw = "";
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_SIZE) {
        await reader.cancel();
        return error(413, "Payload too large.");
      }
      raw += decoder.decode(value, { stream: true });
    }
    raw += decoder.decode();
    const wrapper = JSON.parse(raw);
    if (typeof wrapper?.payload !== "string") return error(400, "Missing signed payload.");
    if (!await validSignature(new URL(req.url).pathname, timestamp, signature, wrapper.payload, secret)) {
      return error(401, "Invalid signature.");
    }
    const body = JSON.parse(wrapper.payload);
    if (!body || typeof body !== "object" || Array.isArray(body)) return error(400, "Expected a payload object.");
    return body;
  } catch {
    return error(400, "Invalid JSON payload.");
  }
}

http.route({
  path: "/automation/overdue", method: "POST",
  handler: httpAction(async (ctx, req) => {
    const body = await signedPayload(req);
    if (body instanceof Response) return body;
    const today = utcDate();
    if ((body.cursor !== null && typeof body.cursor !== "string") ||
        (body.day !== undefined && body.day !== today)) {
      return error(400, "Invalid cursor or reminder day.");
    }
    const result = await ctx.runMutation(internal.notifications.prepareOverdue, {
      pagination: { cursor: body.cursor, numItems: 25 }, day: today,
    });
    return Response.json(result);
  }),
});

http.route({
  path: "/automation/record", method: "POST",
  handler: httpAction(async (ctx, req) => {
    const body = await signedPayload(req);
    if (body instanceof Response) return body;
    const { eventIds, kind } = body;
    if ((kind !== "request" && kind !== "overdue") || !Array.isArray(eventIds) ||
        eventIds.length > 25 || !eventIds.every((value) => typeof value === "string" && value.length <= 128)) {
      return error(400, "Invalid event batch.");
    }
    return Response.json(await ctx.runMutation(internal.notifications.record, { eventIds, kind }));
  }),
});

export default http;
