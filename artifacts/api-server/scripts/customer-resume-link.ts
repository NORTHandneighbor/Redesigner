/**
 * Workspace-only helper: never exposed as an HTTP capability-minting endpoint.
 * Usage: pnpm --filter @workspace/api-server exec tsx scripts/customer-resume-link.ts <saved-selection-id>
 * Writes a private link to a mode-0600 temporary file, NOT to logs or the repository.
 */
import { writeFile } from "node:fs/promises";
import { ObjectStorageService } from "../src/lib/objectStorage.js";
import { statusTokenFor } from "../src/lib/shopToken.js";

const id = process.argv[2];
if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id ?? "")) throw new Error("Supply a saved-selection ID");
const file = await new ObjectStorageService().getObjectEntityFile(`/objects/drafts/${id}/state.json`);
const state = JSON.parse((await file.download())[0].toString());
if (state.id !== id) throw new Error("Saved selection identity mismatch");
if (!process.env.REPLIT_DEV_DOMAIN) throw new Error("Development preview domain is unavailable");
const url = new URL(`https://${process.env.REPLIT_DEV_DOMAIN}/image-gen/customer`);
url.hash = `project=${encodeURIComponent(JSON.stringify({ id, resumeToken: statusTokenFor(`saved-selection:${id}`, 10 * 365 * 24 * 60 * 60) }))}`;
const out = `/tmp/customer-resume-${id}.txt`;
await writeFile(out, url.href + "\n", { mode: 0o600 });
console.log(`Private link saved to ${out}. Keep it private; open it or paste it into Open saved project. No saved room was changed.`);