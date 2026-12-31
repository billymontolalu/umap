import { buildStaticSocialRows } from "../../../../scripts/experiments/static-fixtures.ts";

export function runManualBaselineT1() {
  const rows = buildStaticSocialRows();
  const profileByUserId = new Map(
    rows.profiles.map((profile) => [
      profile.userId as number,
      {
        bio: profile.bio as string | null,
      },
    ]),
  );
  const sessionsByUserId = new Map<number, Array<{ id: string; device: string }>>();

  for (const session of rows.sessions) {
    const userId = session.userId as number;
    const items = sessionsByUserId.get(userId) ?? [];
    items.push({
      id: session.id as string,
      device: session.device as string,
    });
    sessionsByUserId.set(userId, items);
  }

  return [...rows.users]
    .sort((left, right) => Number(left.id) - Number(right.id))
    .map((user) => ({
      id: user.id as number,
      email: user.email as string,
      profile: profileByUserId.get(user.id as number) ?? null,
      sessions: sessionsByUserId.get(user.id as number) ?? [],
    }));
}
