"use client";

export default function BoardError({ reset }: { reset: () => void }) {
  return (
    <main className="shell">
      <div className="dashboard" role="alert">
        <h1>The board is unavailable</h1>
        <p>Try again in a moment.</p>
        <button className="button primary" onClick={reset}>Try again</button>
      </div>
    </main>
  );
}
