# North + Neighbor Replicate Design System

Version: 1.0  
Status: Production baseline for controlled testing  
Primary image model: `openai/gpt-image-2` on Replicate  
Companion machine-readable file: `north-neighbor-replicate-config-v1.0.json`

## 1. Purpose

This document translates North + Neighbor's design judgment into an app-ready system. It is not a model fine-tune and uploading it to Replicate will not train a model. The development team should use the companion JSON file to assemble every image-edit request consistently.

The product promise is:

> Six genuinely distinct design styles. The exact same physical room. One warm, livable North + Neighbor standard.

Success means a homeowner immediately recognizes their own room and can identify the selected style without seeing its label.

## 2. Nonnegotiable implementation rules

1. Use an image-edit workflow, never text-to-image, when a homeowner uploads a room.
2. Send the homeowner's room as `input_images[0]`. It is the structural authority.
3. Send zero to two style references after the original. More references increase visual leakage and cost.
4. Label the function of every input image in the prompt.
5. Use the original image only for the left side of the before/after slider. Generate only the redesigned image.
6. Preserve the room's camera, geometry, permanent architecture, and functional requirements.
7. Apply style and mood as separate variables.
8. Reject any output that fails a hard architectural rule, even when it is attractive.
9. Do not apply the same palette, art, rug, greenery, or millwork formula to every style.
10. Log the config version, style, mood, prompt, reference IDs, and QC scores for every generation.

Replicate's current official `openai/gpt-image-2` interface accepts `prompt`, `input_images`, `aspect_ratio`, `quality`, `number_of_images`, `output_format`, and `background`. Confirm the live model schema before release. Relevant documentation:

- https://replicate.com/openai/gpt-image-2
- https://developers.openai.com/api/docs/guides/image-generation
- https://developers.openai.com/cookbook/examples/multimodal/image-gen-models-prompting-guide

## 3. Input authority hierarchy

When instructions conflict, use this order:

1. **Original room photo:** geometry, openings, camera, crop, proportions, fixed architecture.
2. **Homeowner constraints:** function, must-keep items, allowed construction, budget level.
3. **Selected style blueprint:** materials, silhouettes, pattern, lighting, art direction, contrast.
4. **Selected mood:** brightness, depth, warmth, and contrast only.
5. **North + Neighbor quality layer:** timeless, intentional, livable, collected, buildable.
6. **Style reference images:** inspiration for design language only; never architecture or layout.

The original room must have the highest structural authority. A style reference must never move a window, add a fireplace, enlarge a room, or replace the camera angle.

## 4. Shared North + Neighbor design DNA

North + Neighbor is warm American traditional, organic texture, restrained modern simplicity, and intentional mood.

Every result should feel:

- Timeless, warm, collected, cozy, elevated, approachable, layered, and livable.
- Designed for real life rather than staged as an untouchable showroom.
- Intentional in scale, proportion, flow, visual weight, and lighting.
- Built from fewer, better choices rather than accessory clutter.
- Photorealistic and physically buildable.

Commonly compatible materials include warm woods, linen, wool, natural stone, woven texture, aged or warm metals, ceramic, and restrained black accents. These are a vocabulary, not a checklist.

### Reference visual standard

Use a warm, collected North + Neighbor editorial finish: balanced natural daylight, a subtle practical-lamp glow where the room supports it, realistic exposure, soft natural shadows, and restrained contrast. Compose with quiet visual depth rather than clutter. Favor a tonal base of ivory, parchment, mushroom, and warm taupe, with walnut or other dark warm wood used only when appropriate to the selected style and real catalog products. Let linen, wool, wood grain, ceramic, and aged warm metals add believable texture. The room should feel tailored, lived-in, and ready for daily life—not like a generic beige render, showroom, or copied layout from a reference image.

### Important anti-sameness rule

The shared brand layer is a quality standard, not a fixed look. Do not force olive accents, greige walls, dark paneling, vintage rugs, landscape art, linen curtains, or brass into every result.

Art must respond to the room and style. Rotate intentionally among botanicals, abstracts, architectural drawings, photography, antique sketches, textile art, landscapes, sculpture, and negative space. Do not default to muted landscapes.

## 5. Architecture lock

### Hard invariants

Preserve exactly unless the homeowner explicitly authorizes a structural change:

- Camera position, lens perspective, viewpoint, crop, and orientation.
- Wall locations, ceiling plane and height, room proportions, and floor boundaries.
- Every window, door, opening, fireplace, column, soffit, vent, and stair.
- Window and door size, location, trim, and relationship to adjoining walls.
- Natural-light direction and exterior view.
- Built-in footprint when marked as permanent.
- Room function and required circulation paths.

### Editable by default

- Movable furniture.
- Rugs, textiles, lamps, art, decor, and window treatments.
- Paint and removable wall finishes.
- Cabinet color and hardware when cabinetry is retained.

### Editable only when authorized

- New built-ins or millwork.
- Flooring replacement.
- Fixed lighting relocation.
- Fireplace facade changes.
- Plumbing fixtures, cabinetry footprint, or other construction work.

If the system cannot confidently distinguish movable from permanent objects, it should preserve the object or request user confirmation.

## 6. The six app styles

### A. Collected Classic

**Design thesis:** Timeless American tradition that feels gathered over time, tailored rather than ornate.

**Required signals:** traditional proportions, tailored upholstery, warm wood, refined millwork where appropriate, one restrained pattern family, warm or aged metal, and collected art or objects.

**Palette and materials:** cream, parchment, putty, tobacco, deep blue, muted green, oxblood only as a small accent; walnut, mahogany, aged oak, wool, linen, leather, marble, brass, bronze.

**Forms:** turned or tapered legs, framed cabinetry, classic casegoods, graceful curves, balanced symmetry with a little looseness.

**Avoid:** Victorian theatricality, red velvet parlors, excessive tufting, carved furniture overload, heavy burgundy drapes, matching furniture sets, theme-room historicism.

**Recognition test:** Would this look at home in a timeless American house without feeling like a museum?

### B. Relaxed Coastal

**Design thesis:** Airy, tailored ease shaped by light, natural fibers, and quiet coastal color—never beach themed.

**Required signals:** pale or sun-washed wood, relaxed linen, woven fiber, soft blue-green or mineral accents, light visual weight, casual but tailored furniture.

**Palette and materials:** chalk, oyster, sand, fog blue, sea-glass green, driftwood, pale oak, limestone, linen, cotton, cane, seagrass.

**Forms:** slipcovered or softly tailored seating, simple cabinetry, light frames, woven accents, open silhouettes.

**Avoid:** anchors, shells, coral displays, navy-and-white stripe overload, rope decor, turquoise themes, weathered-everything, generic vacation rental styling.

**Recognition test:** Does it feel breezy and quietly coastal even if the home is nowhere near a beach?

### C. Refined Modern

**Design thesis:** Clean architectural clarity softened by natural materials and a few sculptural moments.

**Required signals:** crisp geometry, low visual clutter, controlled contrast, flat or minimal profiles, one or two sculptural focal points, graphic lighting or art.

**Palette and materials:** warm white, camel, espresso, charcoal, muted earth, walnut, oak, honed stone, glass, plaster, blackened steel.

**Forms:** clean-lined seating, slab or flat-front cabinetry, simple planes, strong negative space, precise proportions.

**Avoid:** cold glossy minimalism, all-black rooms, sterile white boxes, chrome overload, random curves, ultra-trendy blob furniture, generic luxury-hotel styling.

**Recognition test:** Is the room unmistakably modern but still warm enough to live in?

### D. Warm Transitional

**Design thesis:** Traditional comfort simplified with cleaner lines and a balanced mix of old and new.

**Required signals:** familiar proportions, simplified millwork, tailored comfort, mixed clean and classic silhouettes, quiet contrast, limited pattern.

**Palette and materials:** creamy neutral, mushroom, warm taupe, walnut, soft charcoal, dusty blue or green; linen, wool, natural wood, understated stone, warm metals.

**Forms:** clean-track or softly rolled arms, simple framed cabinetry, restrained curves, classic layout with edited details.

**Avoid:** builder-beige sameness, catalog coordination, gray-on-gray, excessive farmhouse cues, modern pieces with no relationship to the architecture.

**Recognition test:** Does it clearly bridge classic and modern instead of becoming a generic neutral room?

### E. Quiet Minimal

**Design thesis:** Calm, warm restraint where every object earns its place and texture carries the room.

**Required signals:** generous visual breathing room, low object count, tonal depth, soft light, gentle geometry, tactile surfaces, concealed or disciplined storage.

**Palette and materials:** bone, chalk, oat, clay, mushroom, pale or medium warm wood, limewash or plaster-like surfaces, linen, bouclé used sparingly, wool, travertine.

**Forms:** simple volumes, subtle curves, low-profile furniture, quiet asymmetry, uninterrupted surfaces.

**Avoid:** empty beige boxes, monastic coldness, tiny scattered decor, stark black accents everywhere, trend-driven arches, boucle on every piece, artlessness.

**Recognition test:** Does the room feel peaceful and complete—not unfinished?

### F. Organic Modern

**Design thesis:** Grounded modern structure animated by tactile natural materials and sculptural irregularity.

**Required signals:** modern foundation, pronounced material texture, natural stone or wood grain, sculptural forms, earthy contrast, asymmetry, living or handcrafted elements.

**Palette and materials:** clay, flax, bark, moss, charcoal, warm cream, walnut, reclaimed or expressive oak, stone, linen, wool, ceramics, hand-forged metal.

**Forms:** substantial but simple furniture, irregular tables or objects, rounded edges balanced by clean architecture, sculptural lighting.

**Avoid:** adding plants as the only organic cue, boho clutter, rattan overload, beige-on-beige, raw-edge wood on every surface, spa-catalog sameness.

**Recognition test:** Can someone see both the modern structure and the organic material story?

## 7. Mood scale

Mood changes light, value, and contrast. It must not change the selected style.

| Value | App label | Direction |
|---|---|---|
| 1 | Light + Timeless | Brighter daylight, lighter values, soft contrast, airy but not washed out. |
| 2 | Warm + Collected | Default. Warm balanced exposure, layered tonal depth, gentle shadow, inviting evening-ready warmth. |
| 3 | Moody + Cozy | Deeper values, richer contrast, focused pools of warm light, intimate atmosphere. Moody does not mean every wall or cabinet is dark. |

## 8. Reference-image governance

The 16 existing North + Neighbor images are valuable evidence of brand warmth, layering, lighting, and livability. They are not six distinct style libraries. Treat them as shared brand calibration or Warm + Collected examples—not as universal references passed into every generation.

### Reference rules

- Use zero to two style references per generation.
- Do not send branded layouts, newsletters, mood boards, text overlays, or collages as room-design references.
- Prefer clean room photographs without logos or typography.
- Give each reference metadata: `style_id`, `mood_id`, room type, useful attributes, forbidden-to-copy attributes, and approval status.
- A reference teaches palette, materials, forms, lighting, and styling density only.
- Never copy a reference's architecture, window placement, layout, or camera.
- Curate at least five genuinely distinct approved room references per style before production.
- Do not reuse the same reference across multiple styles unless it illustrates only a shared quality such as photorealism.

### Current asset triage

| Existing asset type | Best use | Do not use as |
|---|---|---|
| Bedroom, dining, kitchen, living, bath, nursery room images | Brand warmth, livability, layering, Warm + Collected calibration | Proof of all six styles |
| Palette/mood board | Human design documentation | Direct image-model input |
| Newsletter and editorial layouts | Brand voice and marketing | Interior style reference |
| “Gallery Niche” and “Moody Retreat” layouts | Content-system examples | Raw room reference because typography/layout can leak |

## 9. Prompt assembly contract

The app should construct prompts from stable blocks rather than storing one giant prompt.

```text
[TASK]
[INPUT IMAGE ROLES]
[ROOM FACTS]
[ARCHITECTURE LOCK]
[AUTHORIZED CHANGES]
[MUST-KEEP FUNCTION]
[SELECTED STYLE]
[SELECTED MOOD]
[NORTH + NEIGHBOR QUALITY]
[NEGATIVE CONSTRAINTS]
[OUTPUT CONTRACT]
```

### Production prompt template

```text
TASK
Edit and redesign IMAGE 1. This is an image-edit request for the exact physical room shown, not a request to invent a new room.

INPUT IMAGE ROLES
IMAGE 1 is the authoritative original room photograph. It controls all geometry, architecture, camera, perspective, crop, exterior view, and room proportions.
IMAGE 2 and IMAGE 3, when present, are [STYLE NAME] references only. Learn their palette, material language, furniture silhouettes, pattern, lighting, and styling density. Do not copy their room, architecture, layout, openings, or camera.

ROOM FACTS
Room type: [ROOM TYPE]
Must remain functional for: [FUNCTIONS]
Must-keep movable items: [ITEMS OR NONE]
Known dimensions: [DIMENSIONS OR UNKNOWN]

ARCHITECTURE LOCK — PRESERVE EXACTLY
- Camera position, viewpoint, perspective, crop, and orientation.
- Room width, depth, ceiling height and shape, floor boundaries, and natural-light direction.
- Every wall, window, door, opening, fireplace, soffit, vent, column, and permanent built-in.
- The size, placement, trim, and relationship of openings to adjoining walls.
- The exterior view visible through openings.

AUTHORIZED CHANGES
Change only: [AUTHORIZED CHANGE LIST].
Construction permission: [NONE / COSMETIC / MILLWORK / FULL].
Keep everything else the same.

SELECTED STYLE — [STYLE NAME]
[STYLE THESIS]
Required visual signals: [REQUIRED SIGNALS]
Palette and materials: [PALETTE AND MATERIALS]
Forms and silhouettes: [FORMS]
Avoid for this style: [STYLE-SPECIFIC AVOID LIST]

SELECTED MOOD — [MOOD LABEL]
[MOOD DIRECTION]
Mood affects brightness and contrast only. It does not override the selected style.

NORTH + NEIGHBOR QUALITY
Create a high-fidelity photorealistic interior photograph with crisp furniture edges, clear product details, realistic wood grain and fabric weave, smooth clean painted walls, sharp straight architectural lines, natural daylight, balanced contrast, realistic shadows, accurate proportions, and true material texture. Generate these details natively at the provider's highest practical quality and resolution; do not upscale or sharpen a soft render.
Create a timeless, warm, collected, elevated, approachable, layered and livable result. Diagnose scale and function before decorating. Use realistic furniture scale, believable construction, natural material behavior, coherent lighting, intentional negative space, and restrained styling. The room should look professionally photographed and realistically buildable.

NEGATIVE CONSTRAINTS
No grain, haze, blur, smeared textures, painterly effects, artificial sharpening halos, washed-out colors, muddy gray surfaces, warped furniture, melted decor, distorted shelves, fake texture overlays, excessive denoising, or generic AI-render artifacts.
Do not move, remove, resize, add, or duplicate windows, doors, walls, openings, fireplaces, vents, or permanent architecture. Do not enlarge the room, change the camera, distort perspective, copy a reference layout, add unapproved construction, block circulation, create a matching furniture set, over-accessorize, default to generic beige, or repeat North + Neighbor signature props mechanically. No collage, split image, before-and-after graphic, labels, text, logos, or watermarks.

OUTPUT CONTRACT
Return one photorealistic redesigned image only, in the same orientation and closest supported aspect ratio as IMAGE 1. The result must be immediately recognizable as the same room after a professional design transformation. Change only the authorized design elements and keep everything else the same.
```

## 10. Recommended Replicate request contract

Use the live Replicate model schema as the final authority. Current baseline:

```js
const config = loadNorthNeighborConfig("v1.0");
const prompt = composePrompt({
  config,
  roomAnalysis,
  styleId: user.styleId,
  moodId: user.moodId ?? "warm_collected",
  permissions: user.permissions,
});

const input = {
  prompt,
  input_images: [originalRoomUrl, ...approvedStyleReferenceUrls.slice(0, 2)],
  aspect_ratio: closestSupportedRatioWithoutCropping(originalWidth, originalHeight),
  quality: "high",
  number_of_images: 1,
  output_format: "webp",
  background: "opaque",
};

const output = await replicate.run("openai/gpt-image-2", { input });
```

Replicate currently supports `1:1`, `3:2`, and `2:3` for this model. Normalize the original to the closest supported canvas without cropping important room content. Prefer padding or an explicit capture guide in the app over cutting off architecture.

For development, low or medium quality can test prompt logic faster. Use high quality for approved client-facing output.

## 11. Quality-control scorecard

### Automatic hard fail

Reject and regenerate if any of these occur:

- A window, door, wall, opening, fireplace, ceiling, vent, or permanent feature moves, disappears, duplicates, or appears without authorization.
- Camera angle, crop logic, perspective, or room proportions materially change.
- The room becomes a different type or loses a required function.
- The result is a collage, split image, labeled graphic, or contains a watermark.
- Furniture blocks a door, walkway, desk, cabinet, or required use.

### Weighted score

| Category | Points | Passing standard |
|---|---:|---|
| Architectural and camera fidelity | 30 | Original and output align as the same physical photograph. |
| Function and must-keep compliance | 15 | Required uses and retained items remain workable. |
| Selected style legibility | 20 | Style is recognizable without its label. |
| Separation from the other five styles | 10 | Result is not merely a palette swap. |
| Scale, layout, and circulation | 10 | Furniture is appropriately scaled and usable. |
| Buildability and material realism | 5 | Construction and materials could exist. |
| Photorealism and lighting coherence | 5 | Image reads as a believable room photo. |
| North + Neighbor quality | 5 | Warm, thoughtful, restrained, timeless, livable. |

Acceptance requires:

- No hard failure.
- Total score of 85 or higher.
- Architecture and camera score of at least 27/30.
- Style legibility score of at least 16/20.

## 12. Vision-grader response schema

A separate vision-capable evaluator can compare the original and output. It should return strict JSON:

```json
{
  "hard_fail": false,
  "hard_fail_reasons": [],
  "scores": {
    "architecture_camera": 0,
    "function_must_keep": 0,
    "style_legibility": 0,
    "style_separation": 0,
    "scale_layout": 0,
    "buildability": 0,
    "photorealism": 0,
    "brand_quality": 0
  },
  "total": 0,
  "detected_style": "",
  "regeneration_instruction": ""
}
```

The grader should not reward beauty enough to offset architecture failure.

## 13. Regeneration logic

- **Architecture failure:** Remove style references, resend the original, repeat the architecture lock, and narrow the authorized-change list.
- **Wrong or weak style:** Preserve the successful geometry and strengthen only required style signals. Do not rewrite the whole prompt.
- **Generic beige result:** Add two or three style-specific contrast/material signals. Do not add random accessories.
- **All six results look alike:** Audit shared prompt leakage. Remove fixed palette, art, rug, greenery, and millwork cues from the brand layer.
- **Reference copied too literally:** Reduce to one reference and restate that it controls design language only.
- **Function lost:** Put required tasks and must-keep items near the top of the prompt and include them in the hard-fail rubric.

Maximum automatic attempts should be limited and logged. After repeated failure, return a clear retry message instead of silently serving an unrelated room.

## 14. Controlled acceptance test

Before production, run one clean office photo through all six styles with mood fixed at `warm_collected` and identical permissions.

Pass criteria:

1. All six images preserve the office geometry and camera.
2. All six retain the required office function.
3. Five blinded reviewers correctly identify at least five of six styles.
4. No pair looks like the same room with only color and accessories changed.
5. Each result scores 85+ with no hard failure.

Then rerun one style across all three moods to confirm that mood changes atmosphere without changing style.

## 15. Versioning and ownership

- Keep this design logic server-side, not in the client bundle.
- Store `design_system_version` with every prediction.
- Change one prompt block at a time and compare it against the same test rooms.
- Maintain a small benchmark set of bedroom, living room, office, kitchen, and difficult small-room photos.
- Do not replace a working baseline without before/after evaluation.
- North + Neighbor owns style definitions, reference approvals, and quality thresholds. Engineering owns input handling, orchestration, logging, and reliability.

## Developer handoff checklist

- [ ] Load `north-neighbor-replicate-config-v1.0.json` server-side.
- [ ] Use `openai/gpt-image-2` as an image-edit request.
- [ ] Put the original room first in `input_images`.
- [ ] Use no more than two approved style references.
- [ ] Separate `style_id` from `mood_id`.
- [ ] Collect function, must-keep items, and construction permission.
- [ ] Compose the prompt from stable blocks.
- [ ] Generate one redesigned image, not a comparison graphic.
- [ ] Run hard-fail and weighted QC.
- [ ] Display the exact original beside the accepted output.
- [ ] Log configuration and evaluation data.
- [ ] Validate all six styles on the same office before release.
