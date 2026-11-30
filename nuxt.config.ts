// https://nuxt.com/docs/api/configuration/nuxt-config
// Protected routes that should not be indexed by search engines or crawlers.
const PROTECTED_ROUTES = [
  "/admin",
  "/api",
  // Collections are kept out of search engines, like profiles and organizations.
  "/collection",
  "/collections",
  "/dashboard",
  "/forgot-password",
  "/liked",
  "/login",
  // Organization pages are kept out of search engines, like user profiles.
  "/org",
  "/organizations",
  "/profile",
  "/reset-password",
  "/share",
  "/share/new",
  "/share/new-bulk",
  "/signup",
  "/signup/orcid",
  "/verify-email",
  "/zenodo-auth-error",
  "/404",
];

export default defineNuxtConfig({
  compatibilityDate: "2025-01-16",
  css: ["~/assets/css/main.css"],
  dayjs: {
    defaultLocale: "en",
    defaultTimezone: "America/Los_Angeles",
    plugins: ["relativeTime", "utc", "timezone"],
  },
  devtools: { enabled: true },
  echarts: {
    charts: ["BarChart", "PieChart", "LineChart"],
    components: [
      "DatasetComponent",
      "GridComponent",
      "TooltipComponent",
      "ToolboxComponent",
      "TitleComponent",
      "LegendComponent",
    ],
  },
  eslint: {},
  icon: {
    collections: [
      "heroicons",
      "lucide",
      "material-symbols",
      "simple-icons",
      "vscode-icons",
    ],
  },
  image: {
    // Options
  },
  modules: [
    "@nuxt/ui",
    "nuxt-auth-utils",
    "dayjs-nuxt",
    "@nuxt/eslint",
    "@nuxt/image",
    "nuxt-echarts",
    "@nuxt/content",
    "@nuxtjs/robots",
    "@nuxtjs/sitemap",
    "nuxt-schema-org",
  ],
  nitro: {
    moduleSideEffects: ["@prisma/client", ".prisma/client"],
    rollupConfig: {
      external: ["@prisma/client", ".prisma/client"],
    },
    experimental: {
      openAPI: true,
    },
    openAPI: {
      meta: {
        title: "Posters.science API Documentation",
        description: "API Documentation for Posters.science",
      },
      route: "/_docs/openapi.json",
    },
  },
  robots: {
    groups: [
      {
        userAgent: "*",
        allow: "/",
        disallow: PROTECTED_ROUTES,
        contentUsage: {
          bots: "y",
          "train-ai": "n",
          "ai-output": "n",
          search: "y",
        },
        contentSignal: {
          search: "yes",
          "ai-input": "no",
          "ai-train": "no",
        },
      },
    ],
  },
  site: {
    url: process.env.NUXT_SITE_URL || "http://localhost:3000",
    name: "Posters.science",
  },
  sitemap: {
    sitemaps: {
      pages: {
        includeAppSources: true,
        exclude: PROTECTED_ROUTES,
      },
      posters: {
        sources: ["/api/__sitemap__/posters"],
        chunks: 10000, // Chunk size should be increased to 25000 once total poster count exceeds 100k
      },
    },
    experimental: {
      openAPI: true,
    },
    openAPI: {
      meta: {
        title: "Posters.science API Documentation",
        description: "API Documentation for Posters.science",
      },
      route: "/_docs/openapi.json",
    },
  },
  // Runtime config values can be overridden at container startup using NUXT_ prefixed env vars.
  // This works because Nuxt scans for NUXT_* env vars when the app starts (not at build time)
  // and automatically maps them to runtimeConfig keys:
  //   - NUXT_POSTER_EXTRACTION_API -> runtimeConfig.posterExtractionApi
  //   - NUXT_ZENODO_CLIENT_ID -> runtimeConfig.zenodoClientId
  // Using process.env.XXX here would bake values at build time, making them unchangeable at runtime.
  runtimeConfig: {
    session: {
      password: process.env.NUXT_SESSION_PASSWORD || "",
      maxAge: 60 * 60 * 24 * 7, // 1 week in seconds
    },
    resendApiKey: "",
    logwatchUrl: "",
    slackWebhookUrl: "",
    siteUrl: "http://localhost:3000",
    zenodoClientId: "",
    zenodoClientSecret: "",
    zenodoRedirectUri: "",
    zenodoApiEndpoint: "",
    zenodoEndpoint: "",
    // 32 random bytes as base64, used to encrypt stored Zenodo tokens.
    // NUXT_ZENODO_TOKEN_ENCRYPTION_KEY. Changing it disconnects every user.
    zenodoTokenEncryptionKey: "",
    // Publish to Figshare. A personal token works with just the endpoints. The
    // Sign in with Figshare button stays hidden until the client id, secret and
    // redirect address are set (NUXT_FIGSHARE_CLIENT_ID and so on). The
    // redirect address must match the Figshare application's exactly.
    figshareEndpoint: "https://figshare.com",
    figshareApiEndpoint: "https://api.figshare.com/v2",
    figshareClientId: "",
    figshareClientSecret: "",
    figshareRedirectUri: "",
    // Optional. Falls back to zenodoTokenEncryptionKey when empty.
    figshareTokenEncryptionKey: "",
    // Figshare has no sandbox and published items can't be deleted, so outside
    // production a publish run stops at a private draft. Set
    // NUXT_FIGSHARE_ALLOW_PUBLISH=true to really publish from another site.
    figshareAllowPublish: false,
    // Sign in with ORCID. The button stays hidden until all four are set.
    // NUXT_ORCID_ENDPOINT is https://orcid.org or https://sandbox.orcid.org, and
    // NUXT_ORCID_REDIRECT_URI must match the client's registered address exactly.
    orcidClientId: "",
    orcidClientSecret: "",
    orcidRedirectUri: "",
    orcidEndpoint: "",
    posterExtractionApi: "",
    // Overridden by NUXT_FEATURES.
    features: "",
    bunnyPrivateStorage: "",
    bunnyPrivateStorageKey: "",
    bunnyPublicStorage: "",
    bunnyPublicStorageKey: "",
    warningDmpApi: "",
    umamiUsername: "",
    umamiPassword: "",
    umamiWebsiteId: "",
    siteEnv: "",
    public: {
      baseUrl: "",
      siteEnv: "",
      // FEATURE FLAG (versioning): remove once user versioning is live in production.
      // Override at container start with NUXT_PUBLIC_VERSIONING_ENABLED=true.
      versioningEnabled: false,
      // Bulk wizard release: a number that goes up on every deploy (the
      // deploy workflow's run number, NUXT_PUBLIC_WIZARD_RELEASE). A batch
      // last opened on a lower release starts again at the first step.
      // 0 in development.
      wizardRelease: 0,
    },
  },
  vite: {
    // The libarchive.js worker (bulk 7z/RAR/TAR uploads) is an ES module.
    worker: { format: "es" },
    optimizeDeps: {
      include: [
        "@inspira-ui/plugins", // CJS
        "@internationalized/date",
        "@vue/devtools-core",
        "@vue/devtools-kit",
        "@vueuse/core",
        "clsx",
        "dayjs", // CJS
        "dayjs/plugin/relativeTime", // CJS
        "dayjs/plugin/timezone", // CJS
        "dayjs/plugin/updateLocale", // CJS
        "dayjs/plugin/utc", // CJS
        "jszip", // CJS
        "libarchive.js",
        "motion-v",
        "tailwind-merge",
        "vue3-lottie",
        "zod",
      ],
    },
  },
});
