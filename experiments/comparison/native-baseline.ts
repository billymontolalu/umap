import type { User, Overview, Task } from "./workload.ts";
export interface NativeReads {
 users(page?: boolean): Promise<Record<string, unknown>[]>;
 profiles(ids: number[], engineerOnly: boolean): Promise<Record<string, unknown>[]>;
 sessions(ids: number[], mobileOnly: boolean): Promise<Record<string, unknown>[]>;
}
// Standalone task-specific validation/DTO/assembly; no UMap runtime imports.
// unchecked is an experiment-only weaker ablation, never the fair baseline.
export async function nativeBaseline(reads: NativeReads, task: Task, checked = true): Promise<User[] | Overview[]> {
 function integer(v: unknown): number {
  const text = typeof v === "object" && v !== null ? String(v) : v;
  const n = Number(text);
  if (checked && ((typeof text !== "number" && (typeof text !== "string" || !/^-?(0|[1-9][0-9]*)$/.test(text))) || !Number.isSafeInteger(n))) throw new Error("B1 invalid Int");
  return n;
 }
 function string(v: unknown): string {
  if (checked && typeof v !== "string") throw new Error("B1 invalid String");
  return v as string;
 }
 const users = (await reads.users(task === "sql-control")).map(r => ({ id: integer(r.id), email: string(r.email) }));
 if (task === "sql-control" || users.length === 0) return users;
 const filtered = task === "filtered-page";
 const ids = users.map(u => u.id);
 const profiles = new Map<number, { bio: string | null }>();
 for (const r of await reads.profiles(ids, filtered)) {
  const key = integer(r.userId);
  if (checked && profiles.has(key)) throw new Error("B1 duplicate singular relation");
  profiles.set(key, { bio: r.bio === null || r.bio === undefined ? null : string(r.bio) });
 }
 const sessions = new Map<number, Array<{ id: string; device: string }>>();
 const sessionIds = filtered ? ids.filter(id => profiles.has(id)) : ids;
 for (const r of sessionIds.length ? await reads.sessions(sessionIds, filtered) : []) {
  const key = integer(r.userId), bucket = sessions.get(key) ?? [];
  bucket.push({ id: string(r.id), device: string(r.device) });
  sessions.set(key, bucket);
 }
 if (filtered) return users.filter(u => profiles.has(u.id) && sessions.has(u.id)).slice(1,11);
 return users.map(u => ({ ...u, profile: profiles.get(u.id) ?? null, sessions: sessions.get(u.id) ?? [] }));
}
