import Module, { createRequire } from "node:module";
import path from "node:path";

const apiRoot = path.resolve(import.meta.dirname, "../../api-server");
const { build } = createRequire(path.join(apiRoot, "package.json"))("esbuild");
export async function offlineGuidedFixture() {
  const output = await build({
    stdin: { contents: "export {offlineGuidedRevision} from './src/lib/guidedRevision.fixture.ts';", resolveDir: apiRoot },
    bundle: true, platform: "node", format: "cjs", packages: "external", write: false, logLevel: "silent",
    alias: { "@workspace/catalog-browser": path.resolve(apiRoot, "../../lib/catalog-browser/src/index.ts") },
  });
  const filename = path.join(apiRoot, "offline-polish-browser.cjs"), mod = new Module(filename);
  mod.filename = filename; mod.paths = Module._nodeModulePaths(apiRoot);
  mod._compile(output.outputFiles[0].text, filename);
  const f = await mod.exports.offlineGuidedRevision();
  Object.assign(f.status.roomAnalysis.observations, {
    visibleWalls: [], doorsAndOpenings: [], windows: [], existingFurniture: [],
    circulationPaths: [], ceilingFixtures: [], unknowns: [], focalArea: { description: "Living room" },
    ceilingGeometry: { shape: "flat" },
  });
  f.files.set("state.json", Buffer.from(JSON.stringify(f.status)));
  return f;
}