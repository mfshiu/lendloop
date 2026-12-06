# LendLoop

LendLoop is a small tool-lending board built with Next.js App Router, TypeScript, Clerk, Convex, and n8n. Visitors can see the names and categories of tools available today. Members can list tools, request dates, manage incoming requests, confirm returns, and view automated notifications.

## Run locally

Requirements are Node.js 22.13 or newer, a Clerk development application, and Docker Compose for n8n. You can use a local or cloud Convex development deployment.

1. Install packages with `npm ci`. Run `npx convex dev --once` to initialize a development deployment. The initial run can pause at the missing issuer check after it has written `.env.local`.
2. In the Clerk dashboard, activate the Convex integration and copy the Frontend API URL. Add `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` and `CLERK_SECRET_KEY` to the generated `.env.local`. Leave the Convex URL that the CLI wrote in place.
3. Copy `.env.example` to `.env` for Compose. Generate three distinct random values using `node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"` and set the two signing keys and `N8N_ENCRYPTION_KEY`. Set `CONVEX_SITE_URL` to the Convex **HTTP actions** endpoint as seen from inside the container. For Docker Desktop with a local Convex backend, the default is `http://host.docker.internal:3211`. A cloud deployment uses its `https://….convex.site` URL.
4. Configure your Convex deployment using the CLI or dashboard. Paste the same signing keys used by Compose into Convex. Set `CLERK_JWT_ISSUER_DOMAIN` to the Clerk Frontend API URL. Use `http://127.0.0.1:5678/webhook/lendloop-request` for `N8N_REQUEST_WEBHOOK_URL` if Convex is local. For Convex Cloud, use a reachable HTTPS n8n webhook; still restrict the n8n editor to private access.
5. Start n8n with `docker compose up -d` and open `http://localhost:5678`. Create a local n8n owner account, import both JSON files from `n8n/`, and **publish** both workflows. The request workflow uses its production webhook URL. The reminders workflow runs every day at 09:00 UTC. To exercise it immediately, run it manually from the editor.
6. Keep `npx convex dev` and `npm run dev` running in separate terminals. Visit `http://localhost:3000`. To assign an admin, add that development user's Clerk user ID (a `user_…` value) to `ADMIN_CLERK_SUBJECTS` on Convex. Separate multiple IDs with commas.

| Variable | Where | Purpose |
| --- | --- | --- |
| `NEXT_PUBLIC_CONVEX_URL` | Next.js | Realtime client endpoint |
| `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY`, `CLERK_SECRET_KEY` | Next.js | Clerk client and proxy configuration |
| `CLERK_JWT_ISSUER_DOMAIN`, `ADMIN_CLERK_SUBJECTS` | Convex | Token issuer and server-managed admin allowlist |
| `N8N_REQUEST_WEBHOOK_URL` | Convex | Published request-notification URL |
| `CONVEX_TO_N8N_SECRET`, `N8N_TO_CONVEX_SECRET` | Convex and n8n | Separate HMAC keys for each direction |
| `CONVEX_SITE_URL` | n8n | Base URL of the Convex HTTP actions |
| `N8N_ENCRYPTION_KEY` | n8n | Keeps the instance’s credential encryption stable across restarts |

To walk through the app, create two Clerk users and use two browser profiles. List a tool as the lender, request dates as the borrower, and approve the request from **Incoming requests**. The recipient sees status changes in **Notifications**. Mark a started loan returned from either account. For an overdue smoke test, use a synthetic approved loan with an end date in the past in the development database, then run the reminder workflow twice. The borrower should see one reminder for the UTC day.

Run `npm run lint`, `npm run typecheck`, `npm test`, and `npm run build` from the repository root. The tests exercise the Convex function boundary with test identities and cover serving public fields, authorization, concurrent approval, the signed automation endpoints, and reminder idempotency.

## Architecture and decisions

- **Access.** Clerk issues the session token and Convex verifies it. Convex resolves the actor and enforces ownership and permissions in queries and mutations. Admins can remove listings, set Trusted Lender badges, and view every loan. Their role does not grant approval or return rights on someone else’s transaction. Removing a listing archives it so existing loans can still be closed.
- **Scheduling.** Date ranges include both endpoints and use UTC. Pending requests can overlap. Approvals check the existing booking and overdue loans in the same Convex transaction as the status change. Convex retries conflicting transactions, so two overlapping approvals cannot both succeed. Returning a tool releases the booking.
- **Request notifications.** Each request or status change writes a durable notification record and schedules a Convex action in the same transaction. The action sends an opaque event ID to n8n. n8n validates the signature and asks Convex to deliver the record to the authenticated recipient’s inbox. Convex verifies the callback and updates the same record atomically. Response loss or replay cannot duplicate that inbox entry.
- **Overdue reminders.** n8n reads paged batches of overdue event IDs from a signed Convex endpoint. Each event is keyed by loan ID and UTC day. A callback rechecks loan state immediately before recording delivery, so a return made after the fetch suppresses the reminder. A second run that day reuses the same event keys.
- **Data minimization.** The public query returns only names and categories. Authentication identifiers remain in Convex. n8n sees opaque event IDs and paging metadata, and performs mock delivery to the recipient’s in-app inbox. No workflow export contains credential values. Signatures bind the HTTP method, path, timestamp, and exact JSON payload string. The receiver checks a five-minute timestamp window and verifies the MAC with a constant-time primitive. The local n8n editor is bound to loopback and intended for a single trusted operator because Code nodes may read selected runtime secrets.
- **Failure handling.** The HTTP nodes retry failed requests. Convex checks that the notification actually reached a terminal state and retries delivery after 30 seconds, two minutes, and ten minutes. Failed deliveries are visible in Convex logs and n8n retains failed executions. After fixing a configuration error, replay an event with the internal `notifications:replay` function from the Convex dashboard or CLI. A reminder run can be repeated on the same UTC day.

## Changes before production

Use separate Clerk and Convex environments, non-public n8n administration, HTTPS for callbacks, runner secrets isolated from workflow authors, and signing-key rotation. Add rate limits, request quotas, paginated member views, an audit log for administrative changes, and defined retention for completed loans and workflow executions. Route delivery and overdue-job failures to operations alerts. For email or SMS delivery, use a provider that accepts an idempotency key, keep contact details inside the delivery boundary, and retain the in-app delivery record as the audit trail. Add provider-backed browser smoke tests on a staging deployment.
