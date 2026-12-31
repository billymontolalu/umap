import { buildStaticSocialRows } from "../../../../scripts/experiments/static-fixtures.ts";

export function runManualBaselineT2() {
  const rows = buildStaticSocialRows();
  const matchingProfileUsers = new Set(
    rows.profiles
      .filter((profile) => profile.bio === "Graph engineer")
      .map((profile) => profile.userId as number),
  );
  const matchingSessionUsers = new Set(
    rows.sessions
      .filter((session) => session.device === "iPhone")
      .map((session) => session.userId as number),
  );

  return rows.users
    .filter(
      (user) =>
        matchingProfileUsers.has(user.id as number) &&
        matchingSessionUsers.has(user.id as number),
    )
    .map((user) => ({
      id: user.id as number,
      email: user.email as string,
    }));
}
