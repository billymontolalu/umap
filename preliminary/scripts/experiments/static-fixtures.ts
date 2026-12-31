export interface StaticSocialRows {
  users: Record<string, unknown>[];
  profiles: Record<string, unknown>[];
  sessions: Record<string, unknown>[];
}

export interface StaticHospitalRows {
  heroSlides: Record<string, unknown>[];
}

export interface StaticD5SocialRows {
  persons: Record<string, unknown>[];
  graphProfiles: Record<string, unknown>[];
  activityBundles: Record<string, unknown>[];
  recommendations: Record<string, unknown>[];
}

export function buildStaticSocialRows(): StaticSocialRows {
  return {
    users: [
      {
        id: 1,
        email: "ada@umap.dev",
        fullName: "Ada Lovelace",
      },
      {
        id: 2,
        email: "linus@umap.dev",
        fullName: "Linus Torvalds",
      },
    ],
    profiles: [
      {
        id: "profile_1",
        userId: 1,
        bio: "Graph engineer",
        skills: ["neo4j", "typescript"],
      },
    ],
    sessions: [
      {
        id: "session_1",
        userId: 1,
        device: "MacBook Pro",
        meta: {
          ipAddress: "203.0.113.10",
          platform: "macOS",
          location: {
            city: "Jakarta",
            countryCode: "ID",
          },
        },
        history: [
          {
            ipAddress: "203.0.113.1",
            platform: "Safari",
            location: {
              city: "Bandung",
              countryCode: "ID",
            },
          },
          {
            ipAddress: "203.0.113.2",
            platform: "Chrome",
            location: {
              city: "Tokyo",
              countryCode: "JP",
            },
          },
        ],
        expiresAt: new Date("2026-03-27T00:00:00.000Z"),
      },
      {
        id: "session_2",
        userId: 1,
        device: "iPhone",
        meta: {
          ipAddress: "203.0.113.11",
          platform: "iOS",
          location: {
            city: "Singapore",
            countryCode: "SG",
          },
        },
        history: [
          {
            ipAddress: "203.0.113.3",
            platform: "Mobile Safari",
            location: {
              city: "Singapore",
              countryCode: "SG",
            },
          },
        ],
        expiresAt: new Date("2026-03-28T00:00:00.000Z"),
      },
      {
        id: "session_3",
        userId: 2,
        device: "Linux Workstation",
        meta: null,
        history: [],
        expiresAt: new Date("2026-03-29T00:00:00.000Z"),
      },
    ],
  };
}

export function buildStaticHospitalRows(): StaticHospitalRows {
  return {
    heroSlides: [
      {
        id: 1,
        title: "One schema, many stores",
        subtitle: "Type-safe integration",
        description: "Landing hero",
        ctaText: "Get started",
        ctaLink: "/start",
        imageUrl: "/hero.png",
        order: 1,
        isActive: true,
        createdAt: new Date("2026-03-01T00:00:00.000Z"),
        updatedAt: new Date("2026-03-02T00:00:00.000Z"),
      },
      {
        id: 2,
        title: "Inactive slide",
        subtitle: null,
        description: null,
        ctaText: null,
        ctaLink: null,
        imageUrl: "/hero-2.png",
        order: 2,
        isActive: false,
        createdAt: new Date("2026-03-03T00:00:00.000Z"),
        updatedAt: new Date("2026-03-04T00:00:00.000Z"),
      },
    ],
  };
}

export function buildStaticD5SocialRows(): StaticD5SocialRows {
  return {
    persons: [
      {
        id: 1,
        firstName: "Ada",
        lastName: "Lovelace",
        gender: "female",
        birthday: new Date("1990-12-10T00:00:00.000Z"),
        creationDate: new Date("2026-03-01T00:00:00.000Z"),
        locationCityId: 101,
      },
      {
        id: 2,
        firstName: "Linus",
        lastName: "Torvalds",
        gender: "male",
        birthday: new Date("1989-08-20T00:00:00.000Z"),
        creationDate: new Date("2026-03-02T00:00:00.000Z"),
        locationCityId: 102,
      },
    ],
    graphProfiles: [
      {
        id: "profile_1",
        personId: 1,
        speaks: ["en", "id"],
        emailCount: 3,
        knowsCount: 20,
        interestTagCount: 5,
        lastActivityAt: new Date("2026-03-28T00:00:00.000Z"),
      },
      {
        id: "profile_2",
        personId: 2,
        speaks: ["en"],
        emailCount: 1,
        knowsCount: 12,
        interestTagCount: 2,
        lastActivityAt: new Date("2026-03-27T00:00:00.000Z"),
      },
    ],
    activityBundles: [
      {
        id: "bundle_1",
        personId: 1,
        topTags: ["Databases", "Graph"],
        recentPosts: [
          {
            postId: "post_1",
            forumName: "db-forum",
            contentSnippet: "Typed graph query planning",
            createdAt: new Date("2026-03-25T00:00:00.000Z"),
            dominantTag: "Databases",
          },
          {
            postId: "post_2",
            forumName: "polyglot-dev",
            contentSnippet: "Cross-store stitching notes",
            createdAt: new Date("2026-03-26T00:00:00.000Z"),
            dominantTag: "Graph",
          },
        ],
        recentComments: [
          {
            postId: "comment_1",
            forumName: "db-forum",
            contentSnippet: "Interesting benchmark design",
            createdAt: new Date("2026-03-27T00:00:00.000Z"),
            dominantTag: "Databases",
          },
        ],
        activitySummary: {
          postCount: 2,
          commentCount: 1,
          primaryTag: "Databases",
          lastActivityAt: new Date("2026-03-28T00:00:00.000Z"),
        },
      },
      {
        id: "bundle_2",
        personId: 2,
        topTags: ["Systems"],
        recentPosts: [
          {
            postId: "post_3",
            forumName: "kernel-lab",
            contentSnippet: "Low-level scheduling tricks",
            createdAt: new Date("2026-03-24T00:00:00.000Z"),
            dominantTag: "Systems",
          },
        ],
        recentComments: [],
        activitySummary: {
          postCount: 1,
          commentCount: 0,
          primaryTag: "Systems",
          lastActivityAt: new Date("2026-03-24T00:00:00.000Z"),
        },
      },
    ],
    recommendations: [
      {
        id: "rec_1",
        profileId: "profile_1",
        candidatePersonId: 2,
        score: 0.92,
        reasonTag: "Databases",
        createdAt: new Date("2026-03-29T00:00:00.000Z"),
      },
      {
        id: "rec_2",
        profileId: "profile_1",
        candidatePersonId: 3,
        score: 0.81,
        reasonTag: "Graph",
        createdAt: new Date("2026-03-30T00:00:00.000Z"),
      },
    ],
  };
}
