/** Stand-in for a screen that arrives in a later phase. Copy is fixed by the FE-001 scope. */
export function PlaceholderPage({ area }: { area: string }) {
  return (
    <section className="max-w-2xl">
      <h1 className="text-2xl font-semibold text-foreground">{area}</h1>
      <p className="mt-2 text-sm text-muted-foreground">{area} — coming in a later phase.</p>
    </section>
  );
}
