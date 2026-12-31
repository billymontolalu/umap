import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";

import { MemoryConnector, normalizeSchema, parseSchema } from "../../src/index.ts";
import type {
  ConnectorRegistry,
  NormalizedSchemaGraph,
} from "../../src/index.ts";

import {
  renderSummary,
  runValidationCase,
} from "./run-bounded-validation.ts";
import type {
  BoundedValidationCase,
  ValidationRecord,
} from "./run-bounded-validation.ts";
import { loadVersionedTaskInput } from "./task-loader.ts";
import { prepareRunArtifacts } from "./run-artifacts.ts";

interface CliOptions {
  out?: string | undefined;
  json: boolean;
  label?: string | undefined;
  runId?: string | undefined;
  seeds: number[];
}

export const SEEDED_SUITE_ID = "seeded-core-v1";

async function main() {
  const options = parseCliOptions(process.argv.slice(2));
  const records: ValidationRecord[] = [];
  let outputPath = options.out;

  if (options.runId) {
    const previewCases = options.seeds.flatMap((seed) => buildSeededValidationCases(seed));
    const prepared = prepareRunArtifacts({
      runId: options.runId,
      label: options.label,
      suite: "validation",
      scriptName: "run-seeded-validation",
      argv: process.argv.slice(2),
      taskIds: previewCases.map((sample) => sample.queryId),
      datasetIds: previewCases.map((sample) => sample.datasetId),
      schemaIds: previewCases.map((sample) => sample.schemaId),
      sampleIds: previewCases.map((sample) => sample.sampleId),
      seeds: options.seeds,
    });
    outputPath = outputPath ?? prepared.validationPath;
  }

  for (const seed of options.seeds) {
    const samples = buildSeededValidationCases(seed);
    for (const sample of samples) {
      records.push(await runValidationCase(sample, seed));
    }
  }

  if (outputPath) {
    mkdirSync(dirname(outputPath), { recursive: true });
    writeFileSync(
      outputPath,
      records.map((record) => JSON.stringify(record)).join("\n") + "\n",
      "utf8",
    );
  }

  if (options.json) {
    console.log(JSON.stringify(records, null, 2));
    return;
  }

  console.log(renderSummary(records, outputPath));
}

export function buildSeededValidationCases(seed: number): BoundedValidationCase[] {
  return [
    {
      suiteId: SEEDED_SUITE_ID,
      sampleId: `social_nested_select_seed_${seed}`,
      schemaId: "social-app",
      datasetId: "D1",
      queryId: "T1",
      expectedOutcome: "conforms",
      generatedModulePath: "examples/schema/generated/index.ts",
      loadSchema: loadSocialSchema,
      createConnectors: () => createSeededSocialConnectors(seed),
      input: loadVersionedTaskInput("T1"),
    },
    {
      suiteId: SEEDED_SUITE_ID,
      sampleId: `social_relation_filter_seed_${seed}`,
      schemaId: "social-app",
      datasetId: "D1",
      queryId: "T2",
      expectedOutcome: "conforms",
      generatedModulePath: "examples/schema/generated/index.ts",
      loadSchema: loadSocialSchema,
      createConnectors: () => createSeededSocialConnectors(seed),
      input: loadVersionedTaskInput("T2"),
    },
    {
      suiteId: SEEDED_SUITE_ID,
      sampleId: `social_embedded_select_seed_${seed}`,
      schemaId: "social-app",
      datasetId: "D1",
      queryId: "V1",
      expectedOutcome: "conforms",
      generatedModulePath: "examples/schema/generated/index.ts",
      loadSchema: loadSocialSchema,
      createConnectors: () => createSeededSocialConnectors(seed),
      input: loadVersionedTaskInput("V1"),
    },
    {
      suiteId: SEEDED_SUITE_ID,
      sampleId: `d5_nested_select_seed_${seed}`,
      schemaId: "d5-social",
      datasetId: "D5",
      queryId: "T8",
      expectedOutcome: "conforms",
      generatedModulePath: "examples/schema/generated-d5-social/index.ts",
      loadSchema: loadD5SocialSchema,
      createConnectors: () => createSeededD5SocialConnectors(seed),
      input: loadVersionedTaskInput("T8"),
    },
    {
      suiteId: SEEDED_SUITE_ID,
      sampleId: `d5_relation_filter_seed_${seed}`,
      schemaId: "d5-social",
      datasetId: "D5",
      queryId: "T9",
      expectedOutcome: "conforms",
      generatedModulePath: "examples/schema/generated-d5-social/index.ts",
      loadSchema: loadD5SocialSchema,
      createConnectors: () => createSeededD5SocialConnectors(seed),
      input: loadVersionedTaskInput("T9"),
    },
    {
      suiteId: SEEDED_SUITE_ID,
      sampleId: `d5_recommendation_traversal_seed_${seed}`,
      schemaId: "d5-social",
      datasetId: "D5",
      queryId: "T10",
      expectedOutcome: "conforms",
      generatedModulePath: "examples/schema/generated-d5-social/index.ts",
      loadSchema: loadD5SocialSchema,
      createConnectors: () => createSeededD5SocialConnectors(seed),
      input: loadVersionedTaskInput("T10"),
    },
    {
      suiteId: SEEDED_SUITE_ID,
      sampleId: `hospital_find_first_seed_${seed}`,
      schemaId: "hospital",
      datasetId: "D3",
      queryId: "T5",
      expectedOutcome: "conforms",
      generatedModulePath: "examples/schema/generated-hospital/index.ts",
      loadSchema: loadHospitalSchema,
      createConnectors: () => createSeededHospitalConnectors(seed),
      input: loadVersionedTaskInput("T5"),
    },
    {
      suiteId: SEEDED_SUITE_ID,
      sampleId: `invalid_select_include_conflict_seed_${seed}`,
      schemaId: "social-app",
      datasetId: "D1",
      queryId: "N1",
      expectedOutcome: "rejects",
      generatedModulePath: "examples/schema/generated/index.ts",
      loadSchema: loadSocialSchema,
      createConnectors: () => createSeededSocialConnectors(seed),
      input: loadVersionedTaskInput("N1"),
    },
    {
      suiteId: SEEDED_SUITE_ID,
      sampleId: `invalid_cross_source_select_field_seed_${seed}`,
      schemaId: "social-app",
      datasetId: "D1",
      queryId: "N2",
      expectedOutcome: "rejects",
      generatedModulePath: "examples/schema/generated/index.ts",
      loadSchema: loadSocialSchema,
      createConnectors: () => createSeededSocialConnectors(seed),
      input: loadVersionedTaskInput("N2"),
    },
    {
      suiteId: SEEDED_SUITE_ID,
      sampleId: `invalid_cross_source_where_shape_seed_${seed}`,
      schemaId: "social-app",
      datasetId: "D1",
      queryId: "N3",
      expectedOutcome: "rejects",
      generatedModulePath: "examples/schema/generated/index.ts",
      loadSchema: loadSocialSchema,
      createConnectors: () => createSeededSocialConnectors(seed),
      input: loadVersionedTaskInput("N3"),
    },
    {
      suiteId: SEEDED_SUITE_ID,
      sampleId: `invalid_find_unique_multi_field_seed_${seed}`,
      schemaId: "social-app",
      datasetId: "D1",
      queryId: "N4",
      expectedOutcome: "rejects",
      generatedModulePath: "examples/schema/generated/index.ts",
      loadSchema: loadSocialSchema,
      createConnectors: () => createSeededSocialConnectors(seed),
      input: loadVersionedTaskInput("N4"),
    },
    {
      suiteId: SEEDED_SUITE_ID,
      sampleId: `invalid_d5_select_include_conflict_seed_${seed}`,
      schemaId: "d5-social",
      datasetId: "D5",
      queryId: "N5",
      expectedOutcome: "rejects",
      generatedModulePath: "examples/schema/generated-d5-social/index.ts",
      loadSchema: loadD5SocialSchema,
      createConnectors: () => createSeededD5SocialConnectors(seed),
      input: loadVersionedTaskInput("N5"),
    },
    {
      suiteId: SEEDED_SUITE_ID,
      sampleId: `invalid_d5_embedded_select_field_seed_${seed}`,
      schemaId: "d5-social",
      datasetId: "D5",
      queryId: "N6",
      expectedOutcome: "rejects",
      generatedModulePath: "examples/schema/generated-d5-social/index.ts",
      loadSchema: loadD5SocialSchema,
      createConnectors: () => createSeededD5SocialConnectors(seed),
      input: loadVersionedTaskInput("N6"),
    },
    {
      suiteId: SEEDED_SUITE_ID,
      sampleId: `invalid_d5_where_shape_seed_${seed}`,
      schemaId: "d5-social",
      datasetId: "D5",
      queryId: "N7",
      expectedOutcome: "rejects",
      generatedModulePath: "examples/schema/generated-d5-social/index.ts",
      loadSchema: loadD5SocialSchema,
      createConnectors: () => createSeededD5SocialConnectors(seed),
      input: loadVersionedTaskInput("N7"),
    },
    {
      suiteId: SEEDED_SUITE_ID,
      sampleId: `invalid_d5_find_unique_multi_field_seed_${seed}`,
      schemaId: "d5-social",
      datasetId: "D5",
      queryId: "N8",
      expectedOutcome: "rejects",
      generatedModulePath: "examples/schema/generated-d5-social/index.ts",
      loadSchema: loadD5SocialSchema,
      createConnectors: () => createSeededD5SocialConnectors(seed),
      input: loadVersionedTaskInput("N8"),
    },
  ];
}

function parseCliOptions(argv: string[]): CliOptions {
  const options: CliOptions = {
    json: false,
    seeds: [1, 7, 13],
  };

  for (const argument of argv) {
    if (argument === "--json") {
      options.json = true;
      continue;
    }

    const [flag, rawValue] = argument.split("=", 2);
    if (rawValue === undefined) {
      throw new Error(`Argument "${argument}" harus memakai format --name=value.`);
    }

    switch (flag) {
      case "--out":
        options.out = resolve(process.cwd(), rawValue);
        break;
      case "--label":
        options.label = rawValue;
        break;
      case "--run-id":
        options.runId = rawValue;
        break;
      case "--seed":
        options.seeds = [parseInteger(flag, rawValue)];
        break;
      case "--seeds":
        options.seeds = rawValue
          .split(",")
          .map((value) => parseInteger(flag, value.trim()));
        break;
      default:
        throw new Error(`Argument "${flag}" tidak dikenal.`);
    }
  }

  return options;
}

function parseInteger(flag: string, rawValue: string): number {
  const value = Number.parseInt(rawValue, 10);
  if (!Number.isInteger(value)) {
    throw new Error(`Argument "${flag}" harus berupa integer.`);
  }

  return value;
}

function loadNormalizedSchema(relativePath: string): NormalizedSchemaGraph {
  const source = readFileSync(resolve(process.cwd(), relativePath), "utf8");
  const result = normalizeSchema(parseSchema(source));

  if (!result.ok) {
    throw new Error(`Schema "${relativePath}" gagal dinormalisasi.`);
  }

  return result.schema;
}

function loadSocialSchema(): NormalizedSchemaGraph {
  return loadNormalizedSchema("examples/schema/social-app.umap");
}

function loadHospitalSchema(): NormalizedSchemaGraph {
  return loadNormalizedSchema("examples/schema/hospital.umap");
}

function loadD5SocialSchema(): NormalizedSchemaGraph {
  return loadNormalizedSchema("examples/schema/d5-social.umap");
}

function createSeededSocialConnectors(seed: number): ConnectorRegistry {
  const rng = createMulberry32(seed);
  const users: Record<string, unknown>[] = [];
  const profiles: Record<string, unknown>[] = [];
  const sessions: Record<string, unknown>[] = [];
  const userCount = 2 + nextInt(rng, 4);

  for (let userId = 1; userId <= userCount; userId += 1) {
    users.push({
      id: userId,
      email: `user${seed}_${userId}@umap.dev`,
      fullName: nextBoolean(rng) ? `User ${seed}-${userId}` : null,
    });

    const hasProfile = userId === 1 || nextBoolean(rng);
    if (hasProfile) {
      profiles.push({
        id: `profile_${seed}_${userId}`,
        userId,
        bio: userId === 1 ? "Graph engineer" : pick(rng, [
          "Backend engineer",
          "Data integrator",
          "Mobile tester",
          null,
        ]),
        skills: buildSkills(rng),
      });
    }

    const sessionCount = userId === 1 ? 2 + nextInt(rng, 2) : nextInt(rng, 4);
    if (sessionCount === 0) {
      continue;
    }

    for (let index = 0; index < sessionCount; index += 1) {
      const sessionId = `session_${seed}_${userId}_${index + 1}`;
      const device =
        userId === 1 && index === 0
          ? "iPhone"
          : pick(rng, ["MacBook Pro", "Android", "Linux Workstation", "iPad"]);
      sessions.push({
        id: sessionId,
        userId,
        device,
        meta: buildSessionMeta(rng),
        history: buildSessionHistory(rng),
        expiresAt: new Date(
          Date.UTC(2026, 2, 20 + userId + index, 0, 0, 0, 0),
        ),
      });
    }
  }

  return {
    appSql: new MemoryConnector({
      providerKind: "sql",
      rowsByModel: {
        User: users,
      },
    }),
    socialGraph: new MemoryConnector({
      providerKind: "neo4j",
      rowsByModel: {
        Profile: profiles,
      },
    }),
    sessionStore: new MemoryConnector({
      providerKind: "mongodb",
      rowsByModel: {
        Session: sessions,
      },
    }),
  };
}

function createSeededD5SocialConnectors(seed: number): ConnectorRegistry {
  const rng = createMulberry32(seed * 29 + 11);
  const persons: Record<string, unknown>[] = [];
  const graphProfiles: Record<string, unknown>[] = [];
  const activityBundles: Record<string, unknown>[] = [];
  const recommendations: Record<string, unknown>[] = [];
  const personCount = 3 + nextInt(rng, 4);

  for (let personId = 1; personId <= personCount; personId += 1) {
    persons.push({
      id: personId,
      firstName: personId === 1 ? "Ada" : `Person${seed}_${personId}`,
      lastName: personId === 1 ? "Lovelace" : `Last${personId}`,
      gender: pick(rng, ["female", "male", null]),
      birthday: new Date(Date.UTC(1985 + nextInt(rng, 20), nextInt(rng, 12), 1 + nextInt(rng, 27))),
      creationDate: new Date(Date.UTC(2026, 2, 1 + personId, 0, 0, 0, 0)),
      locationCityId: 100 + personId,
    });

    graphProfiles.push({
      id: `profile_${seed}_${personId}`,
      personId,
      speaks: buildLanguageSet(rng),
      emailCount: 1 + nextInt(rng, 4),
      knowsCount: personId === 1 ? 20 : 5 + nextInt(rng, 14),
      interestTagCount: 1 + nextInt(rng, 6),
      lastActivityAt: new Date(Date.UTC(2026, 2, 10 + personId, 0, 0, 0, 0)),
    });

    activityBundles.push({
      id: `bundle_${seed}_${personId}`,
      personId,
      topTags: personId === 1 ? ["Databases", pick(rng, ["Graph", "Systems"])] : buildTopTags(rng),
      recentPosts: buildRecentActivityPosts(rng, seed, personId, "post"),
      recentComments: buildRecentActivityPosts(rng, seed, personId, "comment"),
      activitySummary: {
        postCount: 1 + nextInt(rng, 4),
        commentCount: nextInt(rng, 3),
        primaryTag: personId === 1 ? "Databases" : pick(rng, ["Systems", "Security", "Frontend"]),
        lastActivityAt: new Date(Date.UTC(2026, 2, 12 + personId, 0, 0, 0, 0)),
      },
    });
  }

  const primaryRecommendationCount = 1 + nextInt(rng, 3);
  for (let index = 0; index < primaryRecommendationCount; index += 1) {
    recommendations.push({
      id: `rec_${seed}_1_${index + 1}`,
      profileId: `profile_${seed}_1`,
      candidatePersonId: 2 + index,
      score: Number((0.7 + rng() * 0.25).toFixed(3)),
      reasonTag: pick(rng, ["Databases", "Graph", "QueryPlanning"]),
      createdAt: new Date(Date.UTC(2026, 2, 20 + index, 0, 0, 0, 0)),
    });
  }

  return {
    d5SocialSql: new MemoryConnector({
      providerKind: "sql",
      rowsByModel: {
        Person: persons,
      },
    }),
    d5SocialGraph: new MemoryConnector({
      providerKind: "neo4j",
      rowsByModel: {
        PersonGraphProfile: graphProfiles,
        FriendRecommendation: recommendations,
      },
    }),
    d5SocialDocs: new MemoryConnector({
      providerKind: "mongodb",
      rowsByModel: {
        PersonActivityBundle: activityBundles,
      },
    }),
  };
}

function createSeededHospitalConnectors(seed: number): ConnectorRegistry {
  const rng = createMulberry32(seed * 17 + 3);
  const slideCount = 2 + nextInt(rng, 4);
  const rows: Record<string, unknown>[] = [];

  for (let id = 1; id <= slideCount; id += 1) {
    rows.push({
      id,
      title: id === 1 ? "One schema, many stores" : `Seeded slide ${seed}-${id}`,
      subtitle: nextBoolean(rng) ? `Subtitle ${seed}-${id}` : null,
      description: nextBoolean(rng) ? `Description ${seed}-${id}` : null,
      ctaText: nextBoolean(rng) ? "Explore" : null,
      ctaLink: nextBoolean(rng) ? `/seed/${seed}/${id}` : null,
      imageUrl: `/hero-${seed}-${id}.png`,
      order: id,
      isActive: id === 1 ? true : nextBoolean(rng),
      createdAt: new Date(Date.UTC(2026, 2, id, 0, 0, 0, 0)),
      updatedAt: new Date(Date.UTC(2026, 2, id + 1, 0, 0, 0, 0)),
    });
  }

  return {
    hospitalSql: new MemoryConnector({
      providerKind: "sql",
      rowsByModel: {
        HeroSlide: rows,
      },
    }),
  };
}

function buildSkills(rng: () => number): string[] {
  const skillPool = ["typescript", "neo4j", "mongodb", "sql", "graphql"];
  const count = 1 + nextInt(rng, 3);
  const selected = new Set<string>();

  while (selected.size < count) {
    selected.add(pick(rng, skillPool));
  }

  return Array.from(selected);
}

function buildSessionMeta(rng: () => number): Record<string, unknown> | null {
  if (!nextBoolean(rng)) {
    return null;
  }

  return {
    ipAddress: `203.0.113.${10 + nextInt(rng, 40)}`,
    platform: pick(rng, ["macOS", "iOS", "Android", "Linux"]),
    location: nextBoolean(rng)
      ? {
          city: pick(rng, ["Jakarta", "Bandung", "Singapore", "Tokyo"]),
          countryCode: pick(rng, ["ID", "SG", "JP"]),
        }
      : null,
  };
}

function buildSessionHistory(rng: () => number): Record<string, unknown>[] {
  const count = nextInt(rng, 3);
  const history: Record<string, unknown>[] = [];

  for (let index = 0; index < count; index += 1) {
    history.push({
      ipAddress: `203.0.113.${1 + nextInt(rng, 20)}`,
      platform: pick(rng, ["Safari", "Chrome", "Firefox", "Mobile Safari"]),
      location: nextBoolean(rng)
        ? {
            city: pick(rng, ["Bandung", "Singapore", "Tokyo"]),
            countryCode: pick(rng, ["ID", "SG", "JP"]),
          }
        : null,
    });
  }

  return history;
}

function buildLanguageSet(rng: () => number): string[] {
  const values = ["en", "id", "de", "fr"];
  const count = 1 + nextInt(rng, 3);
  const selected = new Set<string>();

  while (selected.size < count) {
    selected.add(pick(rng, values));
  }

  return Array.from(selected);
}

function buildTopTags(rng: () => number): string[] {
  const values = ["Systems", "Security", "Frontend", "Graph", "Databases"];
  const count = 1 + nextInt(rng, 3);
  const selected = new Set<string>();

  while (selected.size < count) {
    selected.add(pick(rng, values));
  }

  return Array.from(selected);
}

function buildRecentActivityPosts(
  rng: () => number,
  seed: number,
  personId: number,
  prefix: "post" | "comment",
): Record<string, unknown>[] {
  const count = 1 + nextInt(rng, 3);
  const rows: Record<string, unknown>[] = [];

  for (let index = 0; index < count; index += 1) {
    rows.push({
      postId: `${prefix}_${seed}_${personId}_${index + 1}`,
      forumName: pick(rng, ["db-forum", "polyglot-dev", "kernel-lab"]),
      contentSnippet: `${prefix} snippet ${seed}-${personId}-${index + 1}`,
      createdAt: new Date(Date.UTC(2026, 2, 5 + personId + index, 0, 0, 0, 0)),
      dominantTag: pick(rng, ["Databases", "Graph", "Systems", "Security"]),
    });
  }

  return rows;
}

function createMulberry32(seed: number): () => number {
  let state = seed >>> 0;

  return () => {
    state = (state + 0x6D2B79F5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t ^= t + Math.imul(t ^ (t >>> 7), 61 | t);

    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function nextInt(rng: () => number, maxExclusive: number): number {
  return Math.floor(rng() * maxExclusive);
}

function nextBoolean(rng: () => number): boolean {
  return rng() >= 0.5;
}

function pick<T>(rng: () => number, values: T[]): T {
  return values[nextInt(rng, values.length)]!;
}

if (import.meta.main) {
  await main();
}
