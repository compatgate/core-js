/** A non-null object. Arrays count: BCD and `data.json` are walked by key, so the difference does not matter there. */
export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

/** The value of an own key. Plain `record[key]` would also answer `constructor` and `__proto__`. */
export function own<T>(record: Readonly<Record<string, T>>, key: string): T | undefined {
  return Object.hasOwn(record, key) ? record[key] : undefined;
}
