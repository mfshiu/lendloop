"use client";

import { useMutation, useQuery } from "convex/react";
import { ConvexError } from "convex/values";
import { Bell, ClipboardList, Plus, ShieldCheck, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { ComponentProps, FormEvent, ReactNode } from "react";
import type { FunctionReturnType } from "convex/server";
import { api } from "../convex/_generated/api";
import type { Id } from "../convex/_generated/dataModel";
import { categories, conditions, utcDate } from "../lib/board";
import type { Category, Condition, LoanStatus } from "../lib/board";
import { ToolIcon } from "./tool-icon";

type Tool = FunctionReturnType<typeof api.listings.board>["tools"][number];
type Loan = FunctionReturnType<typeof api.loans.mine>[number];
type View = "Browse" | "My listings" | "My requests" | "Incoming requests" | "All loans" | "Notifications";
type DialogState = { type: "listing"; tool?: Tool } | { type: "borrow" | "remove"; tool: Tool };
const views: View[] = ["Browse", "My listings", "My requests", "Incoming requests", "Notifications"];
const messages: Record<LoanStatus, string> = {
  pending: "New borrowing request", approved: "Request approved", declined: "Request declined", returned: "Loan returned",
};

function errorMessage(error: unknown) {
  return error instanceof ConvexError && typeof error.data === "string" ? error.data : "Something went wrong. Try again.";
}

function Dialog({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => { dialog.current?.showModal(); }, []);
  return (
    <dialog ref={dialog} onClose={onClose} aria-labelledby="dialog-title">
      <div className="dialog-heading">
        <h2 id="dialog-title">{title}</h2>
        <button className="icon-button" aria-label="Close dialog" onClick={onClose}><X size={21} /></button>
      </div>
      {children}
    </dialog>
  );
}

function DialogForm({ selection, close, completed }: {
  selection: DialogState; close: () => void; completed: (message: string) => void;
}) {
  const create = useMutation(api.listings.create);
  const update = useMutation(api.listings.update);
  const remove = useMutation(api.listings.remove);
  const request = useMutation(api.loans.request);
  const [error, setError] = useState("");
  const [sending, setSending] = useState(false);
  const tool = selection.tool;
  const removal = selection.type === "remove";
  const borrowing = selection.type === "borrow";
  const title = removal ? "Remove listing?" : borrowing ? `Borrow ${tool?.name}` : tool ? "Edit listing" : "List a tool";

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    setSending(true);
    setError("");
    try {
      if (selection.type === "borrow") {
        await request({ listingId: selection.tool._id, start: String(data.get("start")), end: String(data.get("end")) });
        completed("Request sent.");
      } else if (selection.type === "remove") {
        await remove({ id: selection.tool._id });
        completed("Listing removed.");
      } else {
        const fields = {
          name: String(data.get("name")), description: String(data.get("description")),
          condition: data.get("condition") as Condition, category: data.get("category") as Category,
        };
        if (selection.tool) await update({ id: selection.tool._id, ...fields });
        else await create(fields);
        completed(selection.tool ? "Listing updated." : "Tool listed.");
      }
    } catch (problem) {
      setError(errorMessage(problem));
    } finally {
      setSending(false);
    }
  }

  return (
    <Dialog title={title} onClose={close}>
      <form onSubmit={submit}>
        {removal && <p>{tool?.name} will disappear from the board. Existing loans can still be returned.</p>}
        {borrowing && <>
          <p>Choose an inclusive range of up to 30 days in UTC.</p>
          <div className="field-pair">
            <label>First day<input type="date" min={utcDate()} name="start" required /></label>
            <label>Last day<input type="date" min={utcDate()} name="end" required /></label>
          </div>
        </>}
        {selection.type === "listing" && <>
          <label>Tool name<input name="name" minLength={2} maxLength={70} defaultValue={tool?.name} required /></label>
          <div className="field-pair">
            <label>Category<select name="category" defaultValue={tool?.category}>{categories.map((value) => <option key={value}>{value}</option>)}</select></label>
            <label>Condition<select name="condition" defaultValue={tool?.condition}>{conditions.map((value) => <option key={value}>{value}</option>)}</select></label>
          </div>
          <label>Description<textarea name="description" rows={3} minLength={3} maxLength={240} defaultValue={tool?.description} required /></label>
        </>}
        {error && <p className="error" role="alert">{error}</p>}
        <div className="actions">
          <button className="button secondary" type="button" onClick={close}>Cancel</button>
          <button className={removal ? "button danger" : "button primary"} disabled={sending}>
            {sending ? "Saving…" : removal ? "Remove listing" : borrowing ? "Send request" : "Save listing"}
          </button>
        </div>
      </form>
    </Dialog>
  );
}

function LoanList({ rows, mode, run, busy }: {
  rows: (Pick<Loan, "_id" | "tool" | "start" | "end" | "status"> & Partial<Loan>)[] | undefined;
  mode: "incoming" | "outgoing" | "admin";
  run: (loan: Id<"loans">, status: "approved" | "declined" | "returned") => void;
  busy: boolean;
}) {
  if (!rows) return <p className="empty" role="status">Loading loans…</p>;
  if (!rows.length) return <p className="empty"><ClipboardList size={22} aria-hidden="true" /> No loans or requests here yet.</p>;
  return (
    <ul className="rows">
      {rows.map((loan) => (
        <li key={loan._id}>
          <div className="row-detail">
            <h3>{loan.tool}</h3>
            <p><time dateTime={loan.start}>{loan.start}</time> to <time dateTime={loan.end}>{loan.end}</time> (UTC)</p>
            {loan.reminderDay && <p>Reminder sent <time dateTime={loan.reminderDay}>{loan.reminderDay}</time></p>}
          </div>
          <span className={`status ${loan.overdue ? "overdue" : loan.status}`}>{loan.overdue ? "Overdue" : loan.status}</span>
          {mode === "incoming" && loan.status === "pending" && (
            <div className="actions">
              <button className="button secondary" disabled={busy} onClick={() => run(loan._id, "declined")}>Decline</button>
              {!loan.archived && <button className="button primary" disabled={busy} onClick={() => run(loan._id, "approved")}>Approve</button>}
            </div>
          )}
          {mode !== "admin" && loan.canReturn && (
            <button className="button secondary" disabled={busy} onClick={() => run(loan._id, "returned")}>Mark returned</button>
          )}
        </li>
      ))}
    </ul>
  );
}

function Inbox() {
  const items = useQuery(api.notifications.inbox);
  if (!items) return <p className="empty" role="status">Loading notifications…</p>;
  if (!items.length) return <p className="empty"><Bell size={22} aria-hidden="true" /> You have no notifications yet.</p>;
  return (
    <ul className="rows">
      {items.map((item) => (
        <li key={item._id}>
          <span className="tool-icon"><Bell size={19} aria-hidden="true" /></span>
          <div className="row-detail">
            <h3>{item.kind === "overdue" ? "Overdue reminder" : messages[item.loanStatus ?? "pending"]}</h3>
            <p>{item.tool}</p>
          </div>
          <time dateTime={new Date(item.processedAt).toISOString()}>{utcDate(item.processedAt)} (UTC)</time>
        </li>
      ))}
    </ul>
  );
}

export function Dashboard() {
  const board = useQuery(api.listings.board);
  const [view, setView] = useState<View>("Browse");
  const [category, setCategory] = useState<Category | "">("");
  const [dialog, setDialog] = useState<DialogState | null>(null);
  const [result, setResult] = useState({ message: "", error: false });
  const [busy, setBusy] = useState(false);
  const direction = view === "Incoming requests" ? "incoming" : "outgoing";
  const loans = useQuery(api.loans.mine, view === "Incoming requests" || view === "My requests" ? { direction } : "skip");
  const all = useQuery(api.loans.all, view === "All loans" && board?.admin ? {} : "skip");
  const changeStatus = useMutation(api.loans.changeStatus);
  const setTrusted = useMutation(api.listings.setTrusted);

  async function run(action: () => Promise<unknown>, message: string) {
    setBusy(true);
    setResult({ message: "", error: false });
    try {
      await action();
      setResult({ message, error: false });
    } catch (error) {
      setResult({ message: errorMessage(error), error: true });
    } finally {
      setBusy(false);
    }
  }

  if (!board) return <p className="empty" role="status">Loading the neighborhood board…</p>;
  const tools = board.tools.filter((tool) => (view !== "My listings" || tool.owned) &&
    (view !== "Browse" || !category || tool.category === category));
  const showTools = view === "Browse" || view === "My listings";
  const loanProps: Pick<ComponentProps<typeof LoanList>, "run" | "busy"> = {
    run: (id, status) => void run(() => changeStatus({ id, status }), `Loan ${status}.`), busy,
  };
  return (
    <section className="dashboard">
      <div className="section-heading">
        <h1>Tool board</h1>
        <button className="button primary" onClick={() => setDialog({ type: "listing" })}>
          <Plus size={19} aria-hidden="true" /> List a tool
        </button>
      </div>
      <nav className="views" aria-label="Tool board views">
        {(board.admin ? [...views, "All loans" as const] : views).map((name) => (
          <button key={name} aria-current={name === view ? "page" : undefined} onClick={() => {
            setView(name); setResult({ message: "", error: false });
          }}>{name}</button>
        ))}
      </nav>
      <section className="work-area" aria-labelledby="view-heading">
        <div className="section-heading">
          <h2 id="view-heading">{view}</h2>
          {view === "Browse" && <label className="filter">Category
            <select value={category} onChange={(event) => setCategory(event.target.value as Category | "")}>
              <option value="">All categories</option>{categories.map((value) => <option key={value}>{value}</option>)}
            </select>
          </label>}
        </div>
        {result.message && <p className={result.error ? "error" : "feedback"} role={result.error ? "alert" : "status"}>{result.message}</p>}
        {showTools && (tools.length ? (
          <ul className="tool-grid">
            {tools.map((tool) => (
              <li key={tool._id} className="tool-card">
                <div className="card-top">
                  <ToolIcon category={tool.category} />
                  <span className={`status ${tool.available ? "approved" : "pending"}`}>{tool.available ? "Available today" : "Checked out"}</span>
                </div>
                <div><h3>{tool.name}</h3><p>{tool.category} · {tool.condition}</p></div>
                {tool.trusted && <p className="trusted"><ShieldCheck size={17} aria-hidden="true" /> Trusted Lender</p>}
                <p className="description">{tool.description}</p>
                <div className="card-actions">
                  {tool.owned ? (
                    <button className="button secondary" onClick={() => setDialog({ type: "listing", tool })}>Edit listing</button>
                  ) : (
                    <button className="button primary" onClick={() => setDialog({ type: "borrow", tool })}>Request dates</button>
                  )}
                  {(tool.owned || board.admin) && <button className="button quiet" onClick={() => setDialog({ type: "remove", tool })}>Remove</button>}
                  {board.admin && <button className="button quiet" disabled={busy} onClick={() => void run(
                    () => setTrusted({ id: tool._id, trusted: !tool.trusted }), "Lender status updated.",
                  )}>{tool.trusted ? "Remove trust badge" : "Mark Trusted Lender"}</button>}
                </div>
              </li>
            ))}
          </ul>
        ) : <p className="empty">{view === "My listings" ? "You haven’t listed any tools yet." : "No tools match this category."}</p>)}
        {(view === "My requests" || view === "Incoming requests") && <LoanList rows={loans} mode={direction} {...loanProps} />}
        {view === "All loans" && board.admin && <LoanList rows={all} mode="admin" {...loanProps} />}
        {view === "Notifications" && <Inbox />}
      </section>
      {dialog && <DialogForm selection={dialog} close={() => setDialog(null)} completed={(message) => {
        setDialog(null); setResult({ message, error: false });
      }} />}
    </section>
  );
}
