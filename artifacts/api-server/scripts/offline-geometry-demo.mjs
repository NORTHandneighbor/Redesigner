/**
 * Offline demonstration only. No provider, DB, app, renderer or workflow imports.
 * Run from workspace root:
 * node artifacts/api-server/scripts/offline-geometry-demo.mjs attached_assets/<NEW-output-directory>
 * Original source/draft and grader evidence are read-only.
 */
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import assert from "node:assert/strict";
import sharp from "sharp";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const OUT = path.resolve(ROOT, process.argv[2] ?? "attached_assets/geometry-demonstration-20261002-offline");
assert(OUT.startsWith(path.join(ROOT, "attached_assets") + path.sep), "Output must be a new attached_assets subdirectory");
try { await fs.access(OUT); throw new Error("Output already exists; use a new directory to preserve demonstration receipts"); }
catch (error) { if (error.code !== "ENOENT") throw error; }
const W = 1024, H = 768;
const hash = bytes => createHash("sha256").update(bytes).digest("hex");
const annotationBytes = await fs.readFile(new URL("./geometry-demo-annotations.json", import.meta.url));
const annotations = JSON.parse(annotationBytes);
const scriptBytes = await fs.readFile(fileURLToPath(import.meta.url));
const images = {};
for (const [side, filename] of [["source", annotations.provenance.sourceImage], ["draft", annotations.provenance.draftImage]]) {
  const bytes = await fs.readFile(path.join(ROOT, filename));
  const meta = await sharp(bytes).metadata();
  assert.equal(meta.width / meta.height, W / H, "No aspect-ratio adjustment allowed");
  const png = await sharp(bytes).rotate().resize(W, H, { fit: "fill", kernel: "lanczos3" }).removeAlpha().png().toBuffer();
  const raw = await sharp(png).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  assert.equal(raw.info.channels, 3);
  images[side] = { filename, originalSha256: hash(bytes), originalWidth: meta.width, originalHeight: meta.height,
    orientation: meta.orientation ?? 1, png, pngSha256: hash(png), pixels: raw.data };
}
assert.equal(images.draft.originalSha256, "085227d04148129a496c7d064a3bb1b9760e87dd0c8ebbbb6931132f94c3ace1");
assert.equal(images.source.originalSha256, "27d5916183f2ed3400d4d205f43dced85704d4bb9a3e7d372733dfc41a849201");
await fs.mkdir(OUT);
await fs.writeFile(path.join(OUT, "manual-annotation-inputs.json"), annotationBytes);
await fs.writeFile(path.join(OUT, "reference-offline-script.mjs"), scriptBytes);
for (const side of ["source", "draft"]) await fs.writeFile(path.join(OUT, `${side}-analysis.png`), images[side].png);

const gray = pixels => Float64Array.from({ length: W * H }, (_, i) =>
  .2126 * pixels[i * 3] + .7152 * pixels[i * 3 + 1] + .0722 * pixels[i * 3 + 2]);
const grays = Object.fromEntries(Object.entries(images).map(([side, image]) => [side, gray(image.pixels)]));
const at = (g, x, y) => g[Math.max(0, Math.min(H - 1, y)) * W + Math.max(0, Math.min(W - 1, x))];
const mean = a => a.reduce((s, x) => s + x, 0) / a.length;
const median = a => [...a].sort((a, b) => a - b)[Math.floor(a.length / 2)];
const round = n => Math.round(n * 1000) / 1000;
const maximum = values => values.reduce((best, candidate) => candidate.value > best.value ? candidate : best);
function localize(feature, side) {
  const input = feature[side], g = grays[side];
  if (feature.method === "unverified-zone") return { status: "unverified", point: null, region: input.region, reason: feature.definition };
  if (feature.method === "manual-point-with-pixel-crop") return {
    status: "manual-estimate", point: input.point, region: input.region,
    method: "Manual point from this image; pixel crop exported for review. No automatic refinement claimed.",
    assumedRadiusPx: feature.manualRadiusPx,
  };
  if (["dark-entry-horizontal-edge", "first-canopy-dark-entry"].includes(feature.method)) {
    const [x0, y0, x1, y1] = input.region;
    const positions = [], strengths = [];
    for (let x = x0; x <= x1; x++) {
      const candidates = Array.from({ length: y1 - y0 - 3 }, (_, i) => {
        const y = y0 + 2 + i;
        // Local average above minus below; dark entry, not any arbitrary edge.
        return { y, value: mean([at(g, x, y - 2), at(g, x, y - 1)]) - mean([at(g, x, y + 1), at(g, x, y + 2)]) };
      });
      // The fan's glossy metal has stronger internal transitions below its top
      // edge. Locate the FIRST supported light-to-dark local peak, not the
      // strongest reflection. Do not relax the row-consistency check.
      const best = feature.method === "first-canopy-dark-entry"
        ? candidates.find((c, i) => c.value >= 25 &&
          (i === 0 || c.value >= candidates[i-1].value) &&
          (i === candidates.length-1 || c.value >= candidates[i+1].value))
        : maximum(candidates);
      if (!best) return { status: "unverified", point: null, region: input.region,
        reason: "No supported canopy top transition in one or more selected columns." };
      positions.push(best.y); strengths.push(best.value);
    }
    const spread = Math.max(...positions) - Math.min(...positions);
    const strength = mean(strengths);
    const point = [(x0 + x1) / 2, median(positions)];
    const supported = strength >= 8 && spread <= 9;
    return { status: supported ? "pixel-assisted-estimate" : "unverified", point: supported ? point : null, candidatePoint: point,
      region: input.region, method: feature.method === "first-canopy-dark-entry"
        ? "Manual x-band/ROI; first light-to-dark local peak with contrast >=25 gray levels per column; median y, manual band midpoint x. Row spread must remain <=9px."
        : "Manual x-band/ROI; strongest light-to-dark row transition independently per column; median y, manual band midpoint x.",
      meanEdgeStrengthGrayLevels: round(strength), edgeRowSpreadPx: spread,
      assumedRadiusPx: feature.manualRadiusPx,
      scanEvidence: positions.map((y, i) => ({ x: x0 + i, y, contrast: round(strengths[i]) })),
      reason: supported ? "Local edge support met illustrative criteria; no independent human review." : "Weak or inconsistent edge support; no displacement accepted." };
  }
  const [left, top, right, bottom] = input.box;
  // Frame edges are localized in independent manually selected narrow windows.
  // No cross-image coordinate, template or desired displacement enters this step.
  const r = feature.manualRadiusPx;
  const vertical = (expected, y0, y1) => maximum(Array.from({ length: 2 * r + 1 }, (_, i) => {
    const x = expected - r + i;
    return { position: x, value: mean(Array.from({ length: y1 - y0 + 1 }, (_, j) =>
      Math.abs(at(g, x + 1, y0 + j) - at(g, x - 1, y0 + j)))) };
  }));
  const horizontal = (expected, x0, x1) => maximum(Array.from({ length: 2 * r + 1 }, (_, i) => {
    const y = expected - r + i;
    return { position: y, value: mean(Array.from({ length: x1 - x0 + 1 }, (_, j) =>
      Math.abs(at(g, x0 + j, y + 1) - at(g, x0 + j, y - 1)))) };
  }));
  const l = vertical(left, top + 4, bottom - 4), rr = vertical(right, top + 4, bottom - 4);
  const t = horizontal(top, left + 5, right - 5), b = horizontal(bottom, left + 5, right - 5);
  const edges = [l, t, rr, b], supported = edges.every(e => e.value >= 6);
  const box = edges.map(e => e.position);
  return { status: supported ? "pixel-assisted-estimate" : "unverified",
    point: supported ? [(box[0] + box[2]) / 2, (box[1] + box[3]) / 2] : null,
    region: input.region, localizedBox: box, edgeStrengthsGrayLevels: edges.map(e => round(e.value)),
    method: "Manual approximate frame and ±3px search windows; maximum mean image gradient across each frame/grille-edge window, then midpoint of dominant edges. Not exact outer extents.",
    assumedRadiusPx: r, reason: supported ? "All four local frame edges supported; estimate, not calibrated automatic verification." : "Insufficient edge support; no displacement accepted." };
}
const results = annotations.features.map(feature => {
  const source = localize(feature, "source"), draft = localize(feature, "draft");
  let displacement = null;
  if (source.point && draft.point) {
    const dx = draft.point[0] - source.point[0], dy = draft.point[1] - source.point[1];
    displacement = { dxPx: round(dx), dyPx: round(dy), distancePx: round(Math.hypot(dx, dy)),
      dxNormalized: round(dx / W), dyNormalized: round(dy / H),
      assumedCombinedAxisBoundPx: source.assumedRadiusPx + draft.assumedRadiusPx,
      interpretation: "Image-space displacement estimate; annotation/search uncertainty is assumed, not calibrated. Not an architecture approval." };
  }
  return { id: feature.id, label: feature.label, definition: feature.definition, source, draft, displacement };
});

// Controls: image pixels are translated, not annotations. The matcher is not
// supplied the expected translation; it searches every integer offset ±40.
const SHIFT = { dx: 24, dy: 18 };
const shifted = Buffer.alloc(W * H * 3, 128);
for (let y = 0; y < H - SHIFT.dy; y++) {
  const from = y * W * 3, to = ((y + SHIFT.dy) * W + SHIFT.dx) * 3;
  images.source.pixels.copy(shifted, to, from, from + (W - SHIFT.dx) * 3);
}
const shiftedPng = await sharp(shifted, { raw: { width: W, height: H, channels: 3 } }).png().toBuffer();
await fs.writeFile(path.join(OUT, "shifted-source-control.png"), shiftedPng);
function matchPatch(point, target) {
  const cx = Math.round(point[0]), cy = Math.round(point[1]), samples = [];
  for (let yy = -10; yy <= 10; yy += 2) for (let xx = -10; xx <= 10; xx += 2) {
    const index = ((cy + yy) * W + cx + xx) * 3;
    samples.push({ xx, yy, rgb: [...images.source.pixels.subarray(index, index + 3)] });
  }
  const values = samples.flatMap(s => s.rgb), average = mean(values);
  const variance = mean(values.map(v => (v - average) ** 2));
  if (variance < 4) return { status: "unverified", reason: "Source patch lacks discriminating pixel structure." };
  let best = Infinity, bestOffset, exactMatches = 0;
  for (let dy = -40; dy <= 40; dy++) for (let dx = -40; dx <= 40; dx++) {
    if (cx + dx - 10 < 0 || cx + dx + 10 >= W || cy + dy - 10 < 0 || cy + dy + 10 >= H) continue;
    let error = 0;
    for (const { xx, yy, rgb } of samples) {
      const i = ((cy + dy + yy) * W + cx + dx + xx) * 3;
      for (let c = 0; c < 3; c++) error += (target[i + c] - rgb[c]) ** 2;
      if (error > best) break;
    }
    if (error === 0) exactMatches++;
    if (error < best) { best = error; bestOffset = [dx, dy]; }
  }
  return { status: exactMatches === 1 ? "unique-exact-pixel-match" : "unverified",
    recoveredDxPx: bestOffset[0], recoveredDyPx: bestOffset[1], squaredError: best,
    exactMatchCount: exactMatches, patchSizePx: 21, sampleStridePx: 2,
    sourcePatchVariance: round(variance), searchRadiusPx: 40 };
}
const controls = results.filter(r => r.source.point).map(r => ({
  id: r.id, sourcePoint: r.source.point,
  unchanged: matchPatch(r.source.point, images.source.pixels),
  shifted: matchPatch(r.source.point, shifted),
}));
for (const c of controls) {
  assert.equal(c.unchanged.status, "unique-exact-pixel-match");
  assert.equal(c.unchanged.recoveredDxPx, 0); assert.equal(c.unchanged.recoveredDyPx, 0);
  assert.equal(c.shifted.status, "unique-exact-pixel-match");
  assert.equal(c.shifted.recoveredDxPx, SHIFT.dx); assert.equal(c.shifted.recoveredDyPx, SHIFT.dy);
}
assert(results.find(r => r.id === "U1").displacement === null);
assert(results.filter(r => r.displacement).every(r => r.displacement.distancePx > r.displacement.assumedCombinedAxisBoundPx));

const esc = s => String(s).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll('"', "&quot;");
const font = 'font-family="DejaVu Sans, sans-serif"';
const text = (x, y, value, size = 16, color = "#e8edf4") =>
  `<text x="${x}" y="${y}" font-size="${size}" fill="${color}" ${font}>${esc(value)}</text>`;
const cross = (x, y, color, name, [dx,dy] = [12,-19]) =>
  `<circle cx="${x}" cy="${y}" r="7" fill="none" stroke="${color}" stroke-width="2"/><path d="M${x-11} ${y}h22 M${x} ${y-11}v22" stroke="${color}" stroke-width="2"/>` +
  `<path d="M${x} ${y}L${x+dx+17} ${y+dy+12}" stroke="${color}" stroke-width="1"/>` +
  `<rect x="${x+dx}" y="${y+dy}" width="34" height="23" fill="#101827" opacity=".94"/>${text(x+dx+5,y+dy+16,name,15,color)}`;
const labelOffset = id => id === "J1" ? [-62,-36] : id === "J2" ? [19,10] : [12,-19];
const imageData = png => `data:image/png;base64,${png.toString("base64")}`;
async function fullOverlay(side) {
  const rowHeight = 82, width = 1464, height = 896;
  let svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect width="100%" height="100%" fill="#101827"/>`;
  svg += text(24, 30, `${side.toUpperCase()} · saved image, full-frame 1024 × 768 analysis`, 22);
  svg += text(24, 56, "Manual regions + local pixel edges · estimates only · draft remains UNAPPROVED", 15, "#b9c6d8");
  svg += `<image x="0" y="76" width="${W}" height="${H}" href="${imageData(images[side].png)}"/>`;
  results.forEach((r, index) => {
    const result = r[side], [x0, y0, x1, y1] = result.region;
    const color = result.point ? result.status === "manual-estimate" ? "#ffd166" : "#27e4d3" : "#ff9acb";
    svg += `<rect x="${x0}" y="${y0+76}" width="${x1-x0}" height="${y1-y0}" stroke="${color}" stroke-width="1.5" fill="none"/>`;
    if (result.point) svg += cross(result.point[0], result.point[1] + 76, color, r.id, labelOffset(r.id));
    else svg += text(x0+3, y0+70, `${r.id} UNVERIFIED`, 14, color);
    const y = 104 + index * rowHeight;
    svg += text(1048,y,`${r.id} ${r.label.split(" — ")[0]}`,17,color);
    svg += text(1048,y+23,result.point ? `(${result.point[0]}, ${result.point[1]}) analysis px` : "No accepted point or displacement",14);
    svg += text(1048,y+44,result.status.toUpperCase(),12,color);
  });
  svg += text(24,876,"Origin: image top-left below header. Cyan: pixel-assisted manual regions. Yellow: manual points. Pink: unverified zone.",14);
  svg += "</svg>";
  await sharp(Buffer.from(svg)).png().toFile(path.join(OUT, `${side}-overlay.png`));
}
await fullOverlay("source"); await fullOverlay("draft");

// Detail sheet: unmarked crop and annotated crop for each independently chosen
// source/draft region; crops are display-only, not measurement preprocessing.
let sheet = `<svg xmlns="http://www.w3.org/2000/svg" width="1220" height="${140+results.length*225}"><rect width="100%" height="100%" fill="#101827"/>` +
  text(24,35,"Pixel evidence · independently selected SOURCE and DRAFT regions",23) +
  text(24,64,"Each pair: unmarked crop / same crop with point or unverified zone. Display zoom only; measurements stay full-frame.",14,"#b9c6d8");
for (let i = 0; i < results.length; i++) {
  const r = results[i], rowY = 104 + i * 225;
  sheet += text(20,rowY,`${r.id} ${r.label}`,17);
  for (const [j, side] of ["source", "draft"].entries()) {
    const p = r[side], [x0,y0,x1,y1] = p.region;
    const cx = p.point?.[0] ?? (x0+x1)/2, cy = p.point?.[1] ?? (y0+y1)/2;
    const left = Math.max(0,Math.min(W-76,Math.round(cx)-38)), top = Math.max(0,Math.min(H-60,Math.round(cy)-30));
    const crop = await sharp(images[side].png).extract({left,top,width:76,height:60}).png().toBuffer();
    const x = 20+j*600, y=rowY+20, scale=2.7;
    sheet += `<image x="${x}" y="${y}" width="205.2" height="162" href="${imageData(crop)}"/>` +
      `<image x="${x+220}" y="${y}" width="205.2" height="162" href="${imageData(crop)}"/>`;
    if (p.point) {
      sheet += cross(x+220+(p.point[0]-left)*scale,y+(p.point[1]-top)*scale,p.status==="manual-estimate"?"#ffd166":"#27e4d3",r.id);
      if(p.localizedBox) {
        const [l,t,rr,b]=p.localizedBox;
        sheet+=`<rect x="${x+220+(l-left)*scale}" y="${y+(t-top)*scale}" width="${(rr-l)*scale}" height="${(b-t)*scale}" fill="none" stroke="#27e4d3" stroke-width="2"/>`;
      }
    } else sheet += text(x+229,y+29,"UNVERIFIED",16,"#ff9acb");
    sheet += text(x,rowY+202,`${side.toUpperCase()} crop origin (${left},${top}); ${p.status}`,13,"#b9c6d8");
  }
}
sheet += "</svg>";
await sharp(Buffer.from(sheet)).png().toFile(path.join(OUT,"pixel-evidence-details.png"));

let controlSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="1448" height="810"><rect width="100%" height="100%" fill="#101827"/>` +
  text(20,32,"Controls · pixel matching searches ±40 px, without being given the expected shift",21) +
  text(20,59,"LEFT: source compared with itself. RIGHT: source translated +24 x, +18 y; gray fill, no wrapping.",15,"#b9c6d8");
for(const [side,png] of [["unchanged",images.source.png],["shifted",shiftedPng]]) {
  const x=side==="unchanged"?20:744,y=86,scale=.66;
  controlSvg+=`<image x="${x}" y="${y}" width="${W*scale}" height="${H*scale}" href="${imageData(png)}"/>`;
  for(const c of controls) {
    const m=c[side], px=c.sourcePoint[0]+m.recoveredDxPx,py=c.sourcePoint[1]+m.recoveredDyPx;
    controlSvg+=cross(x+px*scale,y+py*scale,side==="unchanged"?"#27e4d3":"#ffd166",c.id,labelOffset(c.id));
  }
}
controlSvg+=text(24,628,`${controls.length} / ${controls.length} unique exact matches: dx=0, dy=0`,20,"#27e4d3")+
  text(746,628,`${controls.length} / ${controls.length} unique exact matches: dx=24, dy=18`,20,"#ffd166")+
  text(24,668,"Patch: 21 × 21 px, sampled every 2 px, RGB squared error. Both controls have zero best-match error.",16)+
  text(24,704,"This demonstrates correspondence/measurement on exact translated pixels, NOT robust matching of an AI-redesigned room.",16)+
  text(24,742,"Ambiguous geometry is excluded from accepted-point controls; no hidden junction is manufactured.",16,"#ff9acb")+
  text(24,780,"Draft remains UNAPPROVED. No provider call, grading request, image generation or background job is used.",16,"#b9c6d8")+"</svg>";
await sharp(Buffer.from(controlSvg)).png().toFile(path.join(OUT,"controls-overlay.png"));

const summary = {
  kind: "offline-manual-assisted-geometry-demonstration", productionVerifier: false, draftApproved: false,
  liveProviderCalls: 0, generatedRoomImages: 0, approvals: 0, backgroundJobsResumed: false,
  annotationProvenance: annotations.provenance, annotationsSha256: hash(annotationBytes), scriptSha256: hash(scriptBytes),
  coordinateFrame: {width:W,height:H,origin:"upper-left",dxPositive:"right",dyPositive:"down",
    resize:"full-frame Lanczos3; no crop, warp, registration or output-to-source alignment"},
  images: Object.fromEntries(Object.entries(images).map(([s,{pixels,png,...meta}])=>[s,meta])),
  features: results, controlCreation: {translation:SHIFT,border:"neutral gray 128",wrapping:false,hash:hash(shiftedPng)},
  controls, otherUnverified: annotations.otherUnverified,
  limitations: [
    "Manual selections and points are authored by Replit Agent, not an independent human annotator or certified geometry detector.",
    "Pixel-assisted refinement is constrained by manually chosen ROIs; edge criteria and annotation radii are illustrative, not calibrated. Vent gradients can follow inner grille/frame transitions, so exact outer dimensions are not verified.",
    "Controls use exact source pixels; they test translation recovery, not lighting/exposure/style/scale robustness.",
    "Sparse 2D image landmarks cannot establish complete architecture preservation, physical room dimensions or true camera pose.",
    "No production acceptance or application policy is changed; a reproduction script copied into the bundle is reference code, not an installed verifier."
  ],
  earlierFanScan: {
    directory: "attached_assets/geometry-demonstration-20261002-offline",
    finding: "Strongest-edge draft canopy scan had 12px spread and was unverified. Preserved rather than relaxed.",
    correction: "Use first supported light-to-dark local peak for the canopy top boundary; same 9px consistency limit. New evidence is not an edit of the earlier receipt."
  },
  smallestNextImplementation: "A reviewer-confirmed manual landmark receipt plus a deterministic measurement/overlay module, bound to exact image hashes and full-frame preprocessing; explicit unverified results and controls. Keep automatic approval disabled until review and calibration."
};
await fs.writeFile(path.join(OUT,"measurements.json"),JSON.stringify(summary,null,2)+"\n");
await fs.writeFile(path.join(OUT,"measurements.csv"),
  "id,source_x,source_y,draft_x,draft_y,dx_px,dy_px,distance_px,source_method,draft_method\n"+
  results.map(r=>[r.id,...(r.source.point??["",""]),...(r.draft.point??["",""]),r.displacement?.dxPx??"",r.displacement?.dyPx??"",r.displacement?.distancePx??"",r.source.status,r.draft.status].join(",")).join("\n")+"\n");
const rows=results.map(r=>`<tr><td><b>${r.id}</b> ${esc(r.label)}</td><td>${r.source.point?.join(", ")??"—"}</td><td>${r.draft.point?.join(", ")??"—"}</td><td>${r.displacement?.dxPx??"—"}</td><td>${r.displacement?.dyPx??"—"}</td><td>${r.displacement?.distancePx??"—"}</td><td>${r.displacement?"Estimate only":"UNVERIFIED"}</td></tr>`).join("");
const detail=results.map(r=>`<li><b>${r.id}: ${esc(r.label)}</b><br>${esc(r.definition)}<br><span>${esc(r.source.method??r.source.reason)} ${r.source.assumedRadiusPx?`Assumed point/search radius: ±${r.source.assumedRadiusPx}px per image; not a confidence interval.`:""}</span></li>`).join("");
const assetImage=async name=>`<img alt="${esc(name)}" src="${imageData(await fs.readFile(path.join(OUT,name)))}">`;
const html=`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Offline geometry demonstration — unapproved draft</title>
<style>body{margin:0;background:#f5f6f8;color:#15202e;font:16px/1.55 system-ui,sans-serif}main{max-width:1464px;margin:auto;padding:28px}h1{font-size:32px}h2{margin-top:38px}p,li{max-width:1050px}img{display:block;width:100%;height:auto;margin:18px 0;border-radius:8px}table{border-collapse:collapse;width:100%;font-size:14px;background:white}td,th{padding:10px;border:1px solid #d4dae4;text-align:left}th{background:#e5ebf3}.notice{padding:18px;background:#fff0cf;border:1px solid #d8af58;border-radius:8px}code{overflow-wrap:anywhere}li{margin:12px 0}span{color:#536070}.scroll{overflow:auto}</style>
<main><h1>Offline geometry demonstration</h1><p class="notice"><b>Draft UNAPPROVED. Demonstration only — not a production verifier or completed architecture grade.</b><br>No live grading, room rendering, provider calls, retries, approvals or background job resumption.</p>
<h2>Inputs and independent positions</h2><p>The exact saved source (${images.source.originalWidth} × ${images.source.originalHeight}) and draft (${images.draft.originalWidth} × ${images.draft.originalHeight}) are independently resized to complete 1024 × 768 frames. No crop, warp or fitted alignment. Original files are read-only.</p>
<p><b>Manual annotations:</b> Replit Agent selected each source and draft region independently by visually inspecting their pixels. These are analyst-authored image annotations, not an external human review. No unsupported grader coordinates are read or reused for localization. Cyan points use local pixel-edge refinement inside manually chosen regions; yellow points are manual estimates; pink zones are unverified.</p>
<p>Source hash: <code>${images.source.originalSha256}</code><br>Draft hash: <code>${images.draft.originalSha256}</code></p>
${await assetImage("source-overlay.png")}${await assetImage("draft-overlay.png")}
<h2>Displacement estimates</h2><p>All coordinates are in the full analysis frame, not crop-local coordinates. Δ = draft − source; negative dy means higher in the draft. These estimates describe 2D image displacement, not exact room dimensions. Manual/search radii are assumed uncertainty bounds, not calibrated confidence.</p>
<div class="scroll"><table><tr><th>Landmark</th><th>Source (x,y)</th><th>Draft (x,y)</th><th>Δx px</th><th>Δy px</th><th>Distance px</th><th>Interpretation</th></tr>${rows}</table></div>
<h2>How positions were obtained</h2><ul>${detail}</ul>
<p>Fan: locate the first supported light-to-dark local peak at the canopy top, separately per column, then median y. Arch: strongest light-to-dark row transition within the crown band, then median y. Their x midpoints remain manual. Vents: independently scan four frame/grille-edge windows for strongest projected gradients and calculate approximate centers, not exact outer extents. Junctions: manual pixel positions with unmarked and marked evidence crops; no automatic intersection fitting is claimed.</p>
<p>The earlier strongest-edge fan scan followed multiple metallic transitions, had a 12px draft spread and was left unverified. That receipt is preserved separately. This run uses the boundary-specific first-peak rule with the same 9px consistency limit; no acceptance threshold was loosened. These remain manually assisted estimates, not production calibration.</p>
${await assetImage("pixel-evidence-details.png")}
<h2>Unchanged and shifted controls</h2><p>The unchanged control compares the source with itself. The negative control translates actual source pixels +24px right and +18px down into a same-sized gray-filled frame, without wrapping. The search is not supplied those expected offsets: 21 × 21px source patches, sampled every 2px, search every integer offset ±40px using RGB squared error. Flat/non-unique matches would be unverified.</p>
${await assetImage("controls-overlay.png")}
<p><b>${controls.length}/${controls.length} point patches:</b> unchanged recovered (0,0); shifted recovered (24,18), with unique zero-error sampled-pixel matches. The 30px control displacement is distinguished from exact equality. This checks correspondence and displacement arithmetic on a known translation; it does not validate robust cross-redesign feature detection.</p>
<h2>Unverified features and limitations</h2><ul>${annotations.otherUnverified.map(x=>`<li>${esc(x)}</li>`).join("")}${summary.limitations.map(x=>`<li>${esc(x)}</li>`).join("")}</ul>
<h2>Smallest implementation needed next</h2><p>${esc(summary.smallestNextImplementation)}</p><p>First add independently reviewed annotations and conservative uncertainty to the saved pair. Then test same-image, known-shift, lighting-only and obscured-feature cases. A full automatic detector, image registration, or new live model test is not needed for that first step.</p>
<p>Bundle contains original-input hashes, manual annotation inputs, refined points, scan evidence, CSV/JSON measurements, control images, overlays and reference code. To reproduce in this workspace, run <code>node artifacts/api-server/scripts/offline-geometry-demo.mjs attached_assets/NEW-unique-output-directory</code>. The captured reference script is not a standalone installed package; it requires the workspace image inputs, adjacent annotation configuration and Sharp dependency. Original draft and grader evidence remain unchanged.</p></main></html>`;
await fs.writeFile(path.join(OUT,"report.html"),html);
const manifest=[];
for(const file of (await fs.readdir(OUT)).sort()) {
  const bytes=await fs.readFile(path.join(OUT,file)); manifest.push({file,sha256:hash(bytes),bytes:bytes.length});
}
await fs.writeFile(path.join(OUT,"bundle-manifest.json"),JSON.stringify(manifest,null,2)+"\n");
console.log(JSON.stringify({directory:path.relative(ROOT,OUT),points:results.map(r=>({id:r.id,source:r.source.point,draft:r.draft.point,displacement:r.displacement,status:[r.source.status,r.draft.status]})),controls,productionVerifier:false},null,2));