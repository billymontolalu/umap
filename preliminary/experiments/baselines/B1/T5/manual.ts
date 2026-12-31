import { buildStaticHospitalRows } from "../../../../scripts/experiments/static-fixtures.ts";

export function runManualBaselineT5() {
  const rows = buildStaticHospitalRows();
  const firstActive = [...rows.heroSlides]
    .filter((row) => row.isActive === true)
    .sort((left, right) => Number(left.id) - Number(right.id))[0];

  if (!firstActive) {
    return null;
  }

  return {
    id: firstActive.id as number,
    title: firstActive.title as string,
    subtitle: firstActive.subtitle as string | null,
    createdAt: firstActive.createdAt as Date,
  };
}
