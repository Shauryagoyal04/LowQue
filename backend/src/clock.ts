// Injectable clock. Everything in the backend reads time through now().
// Priority: setNow() override (tests) > FAKE_NOW env (ISO string) > real time.

let override: Date | null = null;

export function now(): Date {
  if (override) return new Date(override.getTime());
  const fake = process.env.FAKE_NOW;
  if (fake && fake.trim() !== '') {
    const d = new Date(fake.trim());
    if (!Number.isNaN(d.getTime())) return d;
  }
  return new Date();
}

/** Test-only: freeze the clock at a given instant. */
export function setNow(d: Date | string | number): void {
  const date = d instanceof Date ? new Date(d.getTime()) : new Date(d);
  if (Number.isNaN(date.getTime())) throw new Error(`setNow: invalid date ${String(d)}`);
  override = date;
}

/** Test-only: remove the setNow() override. */
export function resetNow(): void {
  override = null;
}
