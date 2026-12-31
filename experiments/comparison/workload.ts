export interface User { id: number; email: string }
export interface Profile { id: string; userId: number; bio: string | null }
export interface Session { id: string; userId: number; device: string }
export interface Dataset { users: User[]; profiles: Profile[]; sessions: Session[] }
export interface Overview extends User { profile: { bio: string | null } | null; sessions: Array<{ id: string; device: string }> }
export type Task = "overview" | "filtered-page" | "sql-control";
export const tasks: Task[] = ["overview", "filtered-page", "sql-control"];
export const schemaText = `
datasource sql { provider = "mysql" url = env("UNUSED_SQL") }
datasource graph { provider = "neo4j" url = env("UNUSED_GRAPH") }
datasource mongo { provider = "mongodb" url = env("UNUSED_MONGO") }
model User {
 id Int @id
 email String
 profile Profile? @relation("UserProfile")
 sessions Session[] @relation("UserSessions")
 @@source(sql, kind: "table", name: "users")
}
model Profile {
 id String @id
 userId Int @unique
 bio String?
 user User @relation("UserProfile", fields: [userId], references: [id])
 @@source(graph, kind: "node", name: "Profile")
}
model Session {
 id String @id @map("_id")
 userId Int
 device String
 user User @relation("UserSessions", fields: [userId], references: [id])
 @@index([userId])
 @@source(mongo, kind: "collection", name: "sessions")
}`;

export function dataset(size: number, fanout: number, seed: number): Dataset {
 const users: User[] = [], profiles: Profile[] = [], sessions: Session[] = [];
 for (let id = 1; id <= size; id++) {
  const bucket = (Math.imul(id, 2654435761) + seed) >>> 0;
  users.push({ id, email: `user${id}@fixture.invalid` });
  if (bucket % 5 !== 0) profiles.push({ id: `p${id}`, userId: id, bio: bucket % 3 === 0 ? "engineer" : bucket % 3 === 1 ? "writer" : null });
  const count = bucket % 7 === 0 ? 0 : bucket % 10 === 0 ? fanout * 5 : fanout;
  for (let j = 0; j < count; j++) sessions.push({ id: `s${id}_${j}`, userId: id, device: (bucket + j) % 3 === 0 ? "mobile" : "desktop" });
 }
 return { users, profiles, sessions };
}

// Logical oracle deliberately scans fixture arrays; it is not a performance baseline.
export function oracle(data: Dataset, task: Task): User[] | Overview[] {
 if (task === "sql-control") return data.users.slice(5, 15).map(u => ({ ...u }));
 if (task === "filtered-page") return data.users.filter(u =>
  data.profiles.some(p => p.userId === u.id && p.bio === "engineer") &&
  data.sessions.some(s => s.userId === u.id && s.device === "mobile"))
  .slice(1, 11).map(u => ({ ...u }));
 return data.users.map(u => ({ ...u,
  profile: (() => { const p = data.profiles.find(p => p.userId === u.id); return p ? { bio: p.bio } : null; })(),
  sessions: data.sessions.filter(s => s.userId === u.id).sort((a,b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0).map(s => ({ id: s.id, device: s.device })),
 }));
}
