// @vitest-environment edge-runtime
import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, internal } from "../convex/_generated/api";
import schema from "../convex/schema";
import { signedRequest } from "../convex/signatures";

const modules = import.meta.glob("../convex/**/*.ts");
const example = { name: "Hand drill", category: "Power tools", condition: "Good", description: "Includes two drill bits." } as const;
const start = "2026-12-07";
const end = "2026-12-08";
const issuer = "https://clerk.example.invalid";
const automationSecret = "test-automation-key";

function setup() {
  const backend = convexTest(schema, modules);
  return {
    backend,
    lender: backend.withIdentity({ issuer, subject: "lender" }),
    borrower: backend.withIdentity({ issuer, subject: "borrower" }),
    neighbor: backend.withIdentity({ issuer, subject: "neighbor" }),
    admin: backend.withIdentity({ issuer, subject: "admin" }),
  };
}

async function automation(path: string, value: object) {
  return signedRequest(path, JSON.stringify(value), automationSecret);
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(`${start}T10:00:00Z`));
  vi.stubEnv("ADMIN_CLERK_SUBJECTS", "admin");
  vi.stubEnv("N8N_TO_CONVEX_SECRET", automationSecret);
});

afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

describe("tool lending and authorization", () => {
  it("exposes only public fields and enforces ownership and administrator restrictions", async () => {
    const { backend, lender, borrower, admin } = setup();
    await expect(backend.mutation(api.listings.create, example)).rejects.toThrow("Sign in");
    const id = await lender.mutation(api.listings.create, example);
    expect(await backend.query(api.listings.publicBoard)).toEqual([{ name: example.name, category: example.category }]);
    await expect(borrower.mutation(api.listings.update, { id, ...example })).rejects.toThrow("own active");
    await expect(borrower.mutation(api.listings.remove, { id })).rejects.toThrow("cannot remove");
    await expect(lender.mutation(api.listings.setTrusted, { id, trusted: true })).rejects.toThrow("Admin");
    await expect(lender.query(api.loans.all)).rejects.toThrow("Admin");
    await admin.mutation(api.listings.setTrusted, { id, trusted: true });
    expect((await borrower.query(api.listings.board)).tools[0]).toMatchObject({ trusted: true, owned: false });
    await lender.mutation(api.listings.update, { id, ...example, name: "Power drill" });
    await admin.mutation(api.listings.remove, { id });
    expect(await backend.query(api.listings.publicBoard)).toEqual([]);
  });

  it("checks date validity, deduplicates requests and prevents overlapping approvals", async () => {
    const { backend, lender, borrower, neighbor, admin } = setup();
    const listingId = await lender.mutation(api.listings.create, example);
    const range = { listingId, start, end };
    await expect(lender.mutation(api.loans.request, range)).rejects.toThrow("cannot be requested");
    await expect(borrower.mutation(api.loans.request, { ...range, start: "2026-02-30" })).rejects.toThrow("valid calendar");
    const id = await borrower.mutation(api.loans.request, range);
    expect(await borrower.mutation(api.loans.request, range)).toBe(id);
    const second = await neighbor.mutation(api.loans.request, range);
    expect(await neighbor.query(api.loans.mine, { direction: "outgoing" })).toMatchObject([{ _id: second }]);
    await expect(borrower.mutation(api.loans.changeStatus, { id, status: "approved" })).rejects.toThrow("cannot change");
    const decisions = await Promise.allSettled([id, second].map((loan) =>
      lender.mutation(api.loans.changeStatus, { id: loan, status: "approved" })));
    expect(decisions.filter((entry) => entry.status === "fulfilled")).toHaveLength(1);
    const loans = await admin.query(api.loans.all);
    const approved = loans.find(({ status }) => status === "approved")!;
    expect(await backend.query(api.listings.publicBoard)).toEqual([]);
    await lender.mutation(api.loans.changeStatus, { id: approved._id, status: "returned" });
    const pending = loans.find(({ status }) => status === "pending")!;
    await lender.mutation(api.loans.changeStatus, { id: pending._id, status: "declined" });
    expect(await backend.query(api.listings.publicBoard)).toHaveLength(1);
  });
});

describe("automation", () => {
  it("records signed request deliveries once and keeps the inbox private", async () => {
    const { backend, lender, borrower, neighbor } = setup();
    const listingId = await lender.mutation(api.listings.create, example);
    const loan = await borrower.mutation(api.loans.request, { listingId, start, end });
    const event = await backend.run((ctx) => ctx.db.query("notifications").withIndex("by_loan", (q) => q.eq("loanId", loan)).first());
    expect(event).toBeTruthy();
    const path = "/automation/record";
    expect((await backend.fetch(path, { method: "POST", body: "{}" })).status).toBe(401);
    const init = await automation(path, { kind: "request", eventIds: [event!._id, event!._id] });
    const tampered = { ...init, body: init.body.replace("request", "overdue") };
    expect((await backend.fetch(path, tampered)).status).toBe(401);
    expect(await (await backend.fetch(path, init)).json()).toEqual({ delivered: 1 });
    expect(await (await backend.fetch(path, init)).json()).toEqual({ delivered: 0 });
    expect(await lender.query(api.notifications.inbox)).toMatchObject([{ tool: example.name, loanStatus: "pending" }]);
    expect(await neighbor.query(api.notifications.inbox)).toEqual([]);
  });

  it("creates a single overdue reminder and drops a later batch if the tool was returned", async () => {
    const { backend, lender, borrower } = setup();
    const listingId = await lender.mutation(api.listings.create, example);
    const id = await borrower.mutation(api.loans.request, { listingId, start, end });
    await lender.mutation(api.loans.changeStatus, { id, status: "approved" });
    vi.setSystemTime(new Date("2026-12-09T09:00:00Z"));
    const pagePath = "/automation/overdue";
    const fetchPage = async () => (await backend.fetch(pagePath, await automation(pagePath, { cursor: null }))).json();
    const page = await fetchPage();
    expect(page).toMatchObject({ cursor: null, day: "2026-12-09" });
    expect(page.eventIds).toHaveLength(1);
    expect(await fetchPage()).toEqual(page);
    const recordPath = "/automation/record";
    const init = await automation(recordPath, { kind: "overdue", eventIds: page.eventIds });
    expect(await (await backend.fetch(recordPath, init)).json()).toEqual({ delivered: 1 });
    expect((await borrower.query(api.loans.mine, { direction: "outgoing" }))[0].reminderDay).toBe("2026-12-09");
    vi.setSystemTime(new Date("2026-12-10T09:00:00Z"));
    const laterPage = await fetchPage();
    await lender.mutation(api.loans.changeStatus, { id, status: "returned" });
    const afterReturn = await automation(recordPath, { kind: "overdue", eventIds: laterPage.eventIds });
    expect(await (await backend.fetch(recordPath, afterReturn)).json()).toEqual({ delivered: 0 });
    expect(await backend.query(internal.notifications.get, { eventId: laterPage.eventIds[0] })).toMatchObject({ state: "skipped" });
  });
});
