"use client";

import { SignInButton, UserButton, useAuth } from "@clerk/nextjs";
import { useConvexAuth, useQuery } from "convex/react";
import { ArrowUpRight, Drill, Hammer, PackageOpen, Repeat2, Shovel } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { api } from "../convex/_generated/api";
import { Dashboard } from "./dashboard";
import { clerkKey, hasBoard } from "./providers";
import { ToolIcon } from "./tool-icon";

function Shell({ account, children }: { account?: ReactNode; children: ReactNode }) {
  return (
    <div className="shell">
      <header className="site-header">
        <Link className="brand" href="/" aria-label="LendLoop home">
          <span className="brand-mark"><Repeat2 size={24} aria-hidden="true" /></span>
          LendLoop
        </Link>
        {account}
      </header>
      <main>{children}</main>
      <footer><span>LendLoop</span><span>Tools are better shared.</span></footer>
    </div>
  );
}

function SignIn({ hero = false }: { hero?: boolean }) {
  return (
    <SignInButton mode="modal">
      <button className={hero ? "button primary" : "button secondary"}>
        {hero ? "Sign in to lend or borrow" : "Sign in"}
        {hero && <ArrowUpRight size={17} aria-hidden="true" />}
      </button>
    </SignInButton>
  );
}

function PublicList() {
  const tools = useQuery(api.listings.publicBoard);
  if (!tools) return <p className="empty" role="status">Loading tools…</p>;
  if (!tools.length) return <p className="empty"><PackageOpen size={22} aria-hidden="true" /> No tools are available right now.</p>;
  return (
    <ul className="tool-grid public-tools">
      {tools.map(({ name, category }, index) => (
        <li key={`${category}:${name}:${index}`} className="tool-card">
          <ToolIcon category={category} />
          <div><h3>{name}</h3><p>{category}</p></div>
        </li>
      ))}
    </ul>
  );
}

function Landing({ signIn }: { signIn?: ReactNode }) {
  return (
    <>
      <section className="hero">
        <div className="hero-copy">
          <p className="eyebrow">The neighborhood tool board</p>
          <h1>Borrow what you need.<br />Lend what you don’t.</h1>
          {signIn ?? <p className="setup-message">Sign-in is unavailable until Clerk is configured.</p>}
        </div>
        <div className="hero-art" aria-hidden="true">
          <div className="art-tile art-one"><Hammer /></div>
          <div className="art-tile art-two"><Drill /></div>
          <div className="art-tile art-three"><Shovel /></div>
        </div>
      </section>
      <section className="board-section" aria-labelledby="available-heading">
        <div className="section-heading"><h2 id="available-heading">Available to borrow</h2></div>
        {hasBoard ? <PublicList /> : <p className="empty">The board is unavailable until Convex is configured.</p>}
      </section>
    </>
  );
}

function WithClerk() {
  const clerk = useAuth();
  const convex = useConvexAuth();
  if (convex.isAuthenticated) return <Shell account={<UserButton />}><Dashboard /></Shell>;
  if (!clerk.isLoaded || clerk.isSignedIn) {
    return (
      <Shell account={clerk.isSignedIn && <UserButton />}>
        <p className="empty" role="status">
          {clerk.isSignedIn && !convex.isLoading ? "The board could not verify your session." : "Connecting…"}
        </p>
      </Shell>
    );
  }
  return <Shell account={<SignIn />}><Landing signIn={<SignIn hero />} /></Shell>;
}

export default function Home() {
  return hasBoard && clerkKey ? <WithClerk /> : <Shell><Landing /></Shell>;
}
