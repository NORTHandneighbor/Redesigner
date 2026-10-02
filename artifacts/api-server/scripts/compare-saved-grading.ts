/** Offline only: reads the captured live result, never invokes a provider. */
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { createHash } from "node:crypto";
import { normalisePostRenderQualityReport, hasCompleteRequiredVisibleInterventionResults } from "../src/lib/designImageQuality.js";
import { parseBoundGradingResponse } from "../src/lib/gradingImageIdentity.js";

const root = path.resolve(process.cwd(), "../..");
const folder = "attached_assets/live-grading-20261002-independent-single-check";
const dir = path.join(root, folder);
const stem = "5ef32973-0018-482e-8be7-65bd5055afd9";
const load = async (file: string) => JSON.parse(await readFile(path.join(dir, file), "utf8"));
const [request, response, completion, requestReceipt, responseReceipt, parsed] = await Promise.all([
  load("request-body.json"), load("response-body.json"), load("completion-receipt.json"),
  load("request-receipt.json"), load("response-receipt.json"), load("parsed-result.json"),
]);
const saved = JSON.parse(await readFile(path.join(root, "attached_assets", `saved-plan-render-${stem}-evidence.json`), "utf8"));
const audit = JSON.parse(await readFile(path.join(root, "attached_assets", `qc-audit-${stem}-trace.json`), "utf8"));
const products = audit.selectedProducts;
const expectations = [
  ...saved.preflight.validation.plan.catalogSelections.map((s: { placementIntent: string }, i: number) => ({
    expectedDescription: `${products[i].name}: ${s.placementIntent}`,
  })),
  ...saved.preflight.validation.plan.designMoves.map((m: { instruction: string }) => ({ expectedDescription: m.instruction })),
];
const content = JSON.parse(response.choices[0].message.content);
const report = normalisePostRenderQualityReport(content.report, true);
if (!report) throw new Error("Unexpected raw report normalization failure");
const labels = requestReceipt.derivativeHashes;
const refs = products.map((p: { id: string; name: string; category: string }) => ({
  productId: p.id, productName: p.name, requiredRole: p.category, url: "", prominent: true,
}));
// The receipt contains SHA hashes/labels, not secrets. Confirm identities and
// report completeness offline without amending the saved provider response.
parseBoundGradingResponse(content, refs, expectations.length,
  labels.map((x: { imageNumber: number; sha256: string }) => ({
    imageNumber: x.imageNumber, sha256: x.sha256,
    imageId: x.imageNumber === 1 ? "source-room" : x.imageNumber === 2 ? "generated-output"
      : `catalog:${products[x.imageNumber - 3].id}`,
    role: x.imageNumber < 3 ? "room evidence" : "catalog reference",
  })));
const strictMatch = hasCompleteRequiredVisibleInterventionResults(report, expectations);
const onlyNumberingDiffers = report.requiredVisibleInterventions.every((finding, i) =>
  finding.expectedDescription.replace(/^\d+\.\s*/, "") === expectations[i].expectedDescription);
if (completion.providerRequests !== 1 || !completion.originalsUnchanged ||
    completion.generatedImages !== 0 || completion.approvals !== 0 ||
    completion.retries !== 0 || parsed.report !== null || strictMatch || !onlyNumberingDiffers) {
  throw new Error("Receipt does not establish the expected single-call, rejected-report outcome");
}
const comparisons = [
  {
    topic: "Source-only TV, media equipment, framed art and lamps",
    audit: "Present in the source and absent from the generated draft.",
    live: "No extra media equipment, artwork or lamps visible; source movable furnishings removed.",
    result: "Agrees with audit; earlier false retained-object claims did not recur.",
  },
  {
    topic: "Selected rug",
    audit: "Rug is present; exact motif partly obscured.",
    live: "Detected, score 87/100; exact pattern partly legible.",
    result: "Agrees on presence and uncertainty; exact identity is not independently certified.",
  },
  {
    topic: "Bare Everett tabletop and shelf",
    audit: "Table is bare. Placement, not clutter, is the supported problem.",
    live: "Bare-table requirement realized, confidence 0.98.",
    result: "Agrees that the bare-table requirement is satisfied.",
  },
  {
    topic: "Pillows",
    audit: "Neutral pillows also appear in the selected sofa reference; presence alone is not an unselected-addition violation.",
    live: "No unselected pillow violation reported, but pillow provenance was not explicitly explained.",
    result: "Earlier false pillow claim did not recur; not a complete independent pillow-provenance assessment.",
  },
  {
    topic: "Everett table placement",
    audit: "Table is behind the sectional, not against the clear back-wall span opposite it.",
    live: "Claims centered on the back wall opposite the sectional; realized at confidence 0.95, catalog placement_match 0.95.",
    result: "Disagrees with audit and visible draft. The live grader missed this supported violation.",
  },
  {
    topic: "Camera and fixed-landmark alignment",
    audit: "Fan, vents, arch crown, window/door tops and ceiling-wall junctions visibly shift in the frame.",
    live: "Architecture preserved at confidence 0.99; framing and proportions claimed to match.",
    result: "Disagrees with audit and source/output comparison. Recognizable architecture is not exact frame alignment.",
  },
  {
    topic: "Physical fit and circulation",
    audit: "Cannot verify actual clearances or product fit from the photo; estimated-fit status remains.",
    live: "Clear routes claimed at confidence 0.96.",
    result: "Photo-visible circulation is not measured fit verification. No fit or clearance approval.",
  },
];
const comparison = {
  comparedAt: new Date().toISOString(), scope: "One independent live grading check, followed by offline comparison",
  independent: { auditConclusionsIncludedInRequest: false, requirementsSource: "Accepted plan placements and design moves" },
  provider: { httpStatus: responseReceipt.httpStatus, requestId: responseReceipt.providerRequestId,
    responseId: response.id, reportedModel: response.model, finishReason: response.choices[0].finish_reason, usage: response.usage },
  safety: completion,
  validation: { rawJsonReportNormalizes: true, imageBindingsValid: true,
    requiredDescriptionsMatchExactly: strictMatch, onlyListNumberPrefixesDiffer: onlyNumberingDiffers,
    expectedDescriptions: expectations.map(e => e.expectedDescription),
    returnedDescriptions: report.requiredVisibleInterventions.map(e => e.expectedDescription),
    applicationOutcome: "Rejected as incomplete; fail-closed; report null",
    rawModelComplianceClaim: report.freshCatalogCompliance,
    rawCompositionScore: report.compositionStyleAssessment.score },
  comparisons,
  conclusion: "Mixed result, not successful QC validation. Source-object misattribution did not recur, but the grader missed wrong table placement and frame/landmark drift. Its claimed pass is unsafe to accept. Exact-description mismatch independently caused the application to reject the response. Draft remains unapproved; no retry or generation performed.",
  limitations: [
    "This run captures the application's exact transmitted body and provider HTTP response, not internal provider preprocessing.",
    "It does not recover any historical removed prediction payload.",
    "Catalog references are the saved audit reference files, not proof of historical catalog-reference bytes.",
    "Adding accepted placement requirements makes this independent check stricter than production's design-move-only expectations; the captured request records that scope.",
    "No post-response repair, schema relaxation, new provider call, regeneration or approval was performed.",
  ],
};
const encode = (x: unknown) => String(x).replace(/[&<>"']/g, c =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
const image = async (file: string) => {
  const b = await readFile(path.join(root, "attached_assets", file));
  return `data:image/${b[0] === 0xff ? "jpeg" : "png"};base64,${b.toString("base64")}`;
};
const source = await image(`qc-audit-${stem}-source.png`);
const draft = await image(`saved-plan-render-${stem}.png`);
const html = `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Independent live grading check — draft remains unapproved</title><style>
body{font:16px/1.6 system-ui,sans-serif;margin:0;background:#f6f5f1;color:#242621}main{max-width:1150px;margin:auto;padding:32px}
h1,h2{line-height:1.2}h1{font-size:32px}.notice{padding:18px;background:#fff0cc;border:1px solid #c58b26;border-radius:8px}
.images{display:grid;grid-template-columns:1fr 1fr;gap:16px}figure{margin:0}img{width:100%;height:auto}figcaption{font-weight:600}
table{border-collapse:collapse;width:100%;background:white}th,td{padding:12px;border:1px solid #d1d2c9;text-align:left;vertical-align:top}th{background:#eceee5}
pre{padding:18px;background:white;border:1px solid #d1d2c9;overflow:auto;white-space:pre-wrap;word-break:break-word;font-size:13px}
small{color:#575b50}@media(max-width:700px){main{padding:18px}.images{grid-template-columns:1fr}table{font-size:13px}}
</style><main><h1>Independent live grading check</h1><div class="notice"><strong>Draft remains unapproved.</strong>
One grading request. Zero retries, zero generated images, zero approvals. Original evidence unchanged.</div>
<p>The grader saw five labeled, hash-bound image derivatives plus accepted plan requirements. It was not given the audit conclusions.
The response was saved before any offline comparison.</p><h2>Outcome</h2><p>${encode(comparison.conclusion)}</p>
<p><strong>Raw model claim:</strong> compliance pass, confidence 0.95; composition 94/100.
<strong>Actual application outcome:</strong> rejected as incomplete because all seven intervention descriptions acquired numbered prefixes.</p>
<h2>Saved visual evidence</h2><div class="images"><figure><figcaption>Source room — architecture/camera authority</figcaption><img src="${source}" alt="Saved source room"></figure>
<figure><figcaption>Existing draft — sole evaluated result, not approved</figcaption><img src="${draft}" alt="Saved generated draft, unapproved"></figure></div>
<h2>Live findings compared with the audit</h2><table><thead><tr><th>Check</th><th>Audit</th><th>Independent grader</th><th>Comparison</th></tr></thead>
<tbody>${comparisons.map(c => `<tr><td>${encode(c.topic)}</td><td>${encode(c.audit)}</td><td>${encode(c.live)}</td><td>${encode(c.result)}</td></tr>`).join("")}</tbody></table>
<h2>Contract check</h2><p>The raw JSON report and image bindings validated offline. All seven descriptions differ solely by
the prefixes “1. ” through “7. ”. Those prefixes are not part of the accepted descriptions. The original application result remains null;
no normalization or repair was applied to approve it.</p>
<h2>Preserved receipts</h2><p>The accompanying archive contains the exact request-body.json (inline image inputs; no authorization header),
response-body.json, request/response receipts, five JPEG derivatives, parsed-result.json, adapter events, authorization lock,
completion hashes and this comparison. Response files are not edited.</p>
<p>Provider response ID: ${encode(response.id)}<br>Reported model: ${encode(response.model)}<br>HTTP status: ${encode(responseReceipt.httpStatus)}
<br>Request body SHA-256: ${encode(requestReceipt.requestBodySha256)}<br>Response body SHA-256: ${encode(responseReceipt.responseBodySha256)}
<br>Draft PNG SHA-256: ${encode(saved.renderedImageSha256)}</p>
<h2>Limitations</h2><ul>${comparison.limitations.map(l => `<li>${encode(l)}</li>`).join("")}</ul>
<h2>Independent provider report, verbatim content</h2><pre>${encode(response.choices[0].message.content)}</pre>
<small>Prepared after the single response; this comparison is not a second provider evaluation.</small></main></html>`;
await writeFile(path.join(dir, "audit-comparison.json"), JSON.stringify(comparison, null, 2), { flag: "wx" });
await writeFile(path.join(dir, "audit-comparison.html"), html, { flag: "wx" });
console.log(JSON.stringify({
  report: `${folder}/audit-comparison.html`, generatedImages: 0, providerRequests: 1, approval: false,
  requestHashVerified: createHash("sha256").update(await readFile(path.join(dir, "request-body.json"))).digest("hex") === requestReceipt.requestBodySha256,
  responseHashVerified: createHash("sha256").update(await readFile(path.join(dir, "response-body.json"))).digest("hex") === responseReceipt.responseBodySha256,
  imageBindingsValid: true, onlyListNumberPrefixesDiffer: onlyNumberingDiffers,
}));