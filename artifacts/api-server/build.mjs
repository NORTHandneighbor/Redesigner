import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build as esbuild } from "esbuild";
import esbuildPluginPino from "esbuild-plugin-pino";
import { copyFile, mkdir, rm } from "node:fs/promises";

// Plugins (e.g. 'esbuild-plugin-pino') may use `require` to resolve dependencies
globalThis.require = createRequire(import.meta.url);

const artifactDir = path.dirname(fileURLToPath(import.meta.url));

async function buildAll() {
  const distDir = path.resolve(artifactDir, "dist");
  await rm(distDir, { recursive: true, force: true });

  await esbuild({
    entryPoints: {
      index: path.resolve(artifactDir, "src/index.ts"),
      "catalog-reference-preflight": path.resolve(artifactDir, "src/scripts/catalogReferencePreflight.ts"),
      "catalog-original-recovery": path.resolve(artifactDir, "src/scripts/catalogOriginalRecovery.ts"),
      "scout-planner-smoke": path.resolve(artifactDir, "src/scripts/scoutPlannerSmoke.ts"),
      "room-composition-smoke": path.resolve(artifactDir, "src/scripts/roomCompositionSmoke.ts"),
      "live-office-composition-validation": path.resolve(artifactDir, "src/scripts/liveOfficeCompositionValidation.ts"),
      "render-persisted-office-validation": path.resolve(artifactDir, "src/scripts/renderPersistedOfficeValidation.ts"),
      "validate-room-program-catalog-casting": path.resolve(artifactDir, "src/scripts/validateRoomProgramCatalogCasting.ts"),
      "run-persisted-office-design-director-v2": path.resolve(artifactDir, "src/scripts/runPersistedOfficeDesignDirectorV2.ts"),
      "run-v2-exemplar-office-experiment": path.resolve(artifactDir, "src/scripts/runV2ExemplarOfficeExperiment.ts"),
      "run-v2-cross-room-experiment": path.resolve(artifactDir, "src/scripts/runV2CrossRoomExperiment.ts"),
      "run-v2-principle-extraction-experiment": path.resolve(artifactDir, "src/scripts/runV2PrincipleExtractionExperiment.ts"),
      "run-v2-recalibration-experiment": path.resolve(artifactDir, "src/scripts/runV2RecalibrationExperiment.ts"),
      "run-v2-step-8-plan-e-render": path.resolve(artifactDir, "src/scripts/runV2Step8PlanERender.ts"),
      "run-v2-experiment-6-relational-render": path.resolve(artifactDir, "src/scripts/runV2Experiment6RelationalRender.ts"),
      "run-v2-experiment-7-tonal-balance": path.resolve(artifactDir, "src/scripts/runV2Experiment7TonalBalance.ts"),
      "run-v2-step-9-plan-f": path.resolve(artifactDir, "src/scripts/runV2Step9PlanF.ts"),
      "run-v2-experiment-8-clean-exact": path.resolve(artifactDir, "src/scripts/runV2Experiment8CleanExact.ts"),
      "run-v2-experiment-9-two-stage-restoration": path.resolve(artifactDir, "src/scripts/runV2Experiment9TwoStageRestoration.ts"),
      "run-v2-experiment-10-composite-authority": path.resolve(artifactDir, "src/scripts/runV2Experiment10CompositeAuthority.ts"),
      "finalize-v2-experiment-10-composite-authority": path.resolve(artifactDir, "src/scripts/finalizeV2Experiment10CompositeAuthority.ts"),
      "run-v2-step-8-1-plan-e-compile": path.resolve(artifactDir, "src/scripts/runV2Step81PlanECompile.ts"),
      "validate-v2-cross-room-experiment": path.resolve(artifactDir, "src/scripts/validateV2CrossRoomExperiment.ts"),
      "revalidate-corrected-v2-cross-room-plan": path.resolve(artifactDir, "src/scripts/revalidateCorrectedV2CrossRoomPlan.ts"),
      "compile-validated-v2-cross-room-plan": path.resolve(artifactDir, "src/scripts/compileValidatedV2CrossRoomPlan.ts"),
      "render-validated-v2-step-6": path.resolve(artifactDir, "src/scripts/renderValidatedV2Step6.ts"),
      "run-persisted-office-design-director-v2-validation": path.resolve(artifactDir, "src/scripts/runPersistedOfficeDesignDirectorV2Validation.ts"),
      "run-persisted-office-design-director-v2-renderer-compiler": path.resolve(artifactDir, "src/scripts/runPersistedOfficeDesignDirectorV2RendererCompiler.ts"),
      "render-persisted-office-design-director-v2-acceptance": path.resolve(artifactDir, "src/scripts/renderPersistedOfficeDesignDirectorV2Acceptance.ts"),
      "render-draft-only-saved-plan": path.resolve(artifactDir, "src/scripts/renderDraftOnlySavedPlan.ts"),
    },
    platform: "node",
    bundle: true,
    format: "esm",
    outdir: distDir,
    outExtension: { ".js": ".mjs" },
    logLevel: "info",
    // Some packages may not be bundleable, so we externalize them, we can add more here as needed.
    // Some of the packages below may not be imported or installed, but we're adding them in case they are in the future.
    // Examples of unbundleable packages:
    // - uses native modules and loads them dynamically (e.g. sharp)
    // - use path traversal to read files (e.g. @google-cloud/secret-manager loads sibling .proto files)
    external: [
      "*.node",
      "sharp",
      "better-sqlite3",
      "sqlite3",
      "canvas",
      "bcrypt",
      "argon2",
      "fsevents",
      "re2",
      "farmhash",
      "xxhash-addon",
      "bufferutil",
      "utf-8-validate",
      "ssh2",
      "cpu-features",
      "dtrace-provider",
      "isolated-vm",
      "lightningcss",
      "pg-native",
      "oracledb",
      "mongodb-client-encryption",
      "nodemailer",
      "@replit/connectors-sdk",
      "handlebars",
      "knex",
      "typeorm",
      "protobufjs",
      "onnxruntime-node",
      "@tensorflow/*",
      "@prisma/client",
      "@mikro-orm/*",
      "@grpc/*",
      "@swc/*",
      "@aws-sdk/*",
      "@azure/*",
      "@opentelemetry/*",
      "@google-cloud/*",
      "@google/*",
      "googleapis",
      "firebase-admin",
      "@parcel/watcher",
      "@sentry/profiling-node",
      "@tree-sitter/*",
      "aws-sdk",
      "classic-level",
      "dd-trace",
      "ffi-napi",
      "grpc",
      "hiredis",
      "kerberos",
      "leveldown",
      "miniflare",
      "mysql2",
      "newrelic",
      "odbc",
      "piscina",
      "realm",
      "ref-napi",
      "rocksdb",
      "sass-embedded",
      "sequelize",
      "serialport",
      "snappy",
      "tinypool",
      "usb",
      "workerd",
      "wrangler",
      "zeromq",
      "zeromq-prebuilt",
      "playwright",
      "puppeteer",
      "puppeteer-core",
      "electron",
    ],
    sourcemap: "linked",
    plugins: [
      // pino relies on workers to handle logging, instead of externalizing it we use a plugin to handle it
      esbuildPluginPino({ transports: ["pino-pretty"] })
    ],
    // Make sure packages that are cjs only (e.g. express) but are bundled continue to work in our esm output file
    banner: {
      js: `import { createRequire as __bannerCrReq } from 'node:module';
import __bannerPath from 'node:path';
import __bannerUrl from 'node:url';

globalThis.require = __bannerCrReq(import.meta.url);
globalThis.__filename = __bannerUrl.fileURLToPath(import.meta.url);
globalThis.__dirname = __bannerPath.dirname(globalThis.__filename);
    `,
    },
  });

  // The production bundle is deployed from dist, while the approved originals
  // live at the workspace root. Package only those existing authority files;
  // the runtime loader verifies their locked hashes and pixel dimensions.
  const approvedReferenceNames = [
    "nn-quality-reference-01.png",
    "nn-quality-reference-02.png",
    "nn-quality-reference-03.png",
    "nn-quality-reference-04.png",
  ];
  const packagedReferencesDir = path.join(distDir, "design-references");
  await mkdir(packagedReferencesDir, { recursive: true });
  for (const name of approvedReferenceNames) {
    await copyFile(
      path.resolve(artifactDir, "../../design-references", name),
      path.join(packagedReferencesDir, name),
    );
  }
}

buildAll().catch((err) => {
  console.error(err);
  process.exit(1);
});
