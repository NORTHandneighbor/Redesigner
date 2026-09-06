# North + Neighbor Earthy Modern Design System

Version: 2.0
Status: Production house-style baseline
Primary image model: `openai/gpt-image-2`

## 1. Purpose

This document translates North + Neighbor's design judgment into an app-ready image-edit system. It is not a model fine-tune. The original homeowner photo is the structural authority, and every new redesign uses the single North + Neighbor **Earthy Modern** house style.

The product promise is:

> The exact same physical room, redesigned in a warm, grounded, livable Earthy Modern North + Neighbor point of view.

Earthy Modern is a house style, not a customer-selectable menu. Saved legacy style metadata may remain visible as historical metadata, but it must never direct a new upload, catalog cast, room program, or regeneration.

## 2. Nonnegotiable implementation rules

1. Use an image-edit workflow, never text-to-image, when a homeowner uploads a room.
2. Send the homeowner's room as `input_images[0]`; it controls geometry, architecture, camera, crop, and proportions.
3. Send zero to two approved reference images after the original, and label every input image's function.
4. Preserve permanent architecture, openings, camera, room function, circulation, and authorized must-keep items.
5. Apply Earthy Modern and mood as separate variables. Mood changes only brightness, value, warmth, and contrast.
6. Reject any output that fails a hard architectural or functional rule, even when attractive.
7. Keep a prompt, rules/style version, approved reference IDs, catalog snapshot, layout provenance, and QC scores for every generation.
8. Use only verified catalog products for shoppable roles. When no visually coherent product qualifies, leave that role as non-shoppable filler rather than inserting an incompatible item.

## 3. Input authority hierarchy

When instructions conflict, use this order:

1. **Original room photo:** geometry, openings, camera, crop, proportions, and fixed architecture.
2. **Homeowner constraints:** function, must-keep items, authorized construction, and budget.
3. **Earthy Modern house style:** materials, silhouettes, contrast, and styling density.
4. **Selected mood:** brightness, depth, warmth, and contrast only.
5. **North + Neighbor quality layer:** timeless, intentional, livable, collected, and buildable.
6. **Approved reference images:** design language only; never architecture, layout, openings, or camera.

## 4. Shared North + Neighbor design DNA

North + Neighbor is warm, grounded, restrained, tactile, and intentionally modern. Results should feel timeless, elevated, approachable, layered, livable, photorealistic, and physically buildable. Design for real life rather than an untouchable showroom. Favor fewer, better choices, believable scale, quiet negative space, and a coherent material story.

Warm woods, linen, wool, natural stone, ceramics, woven texture, plaster-like finishes, aged warm metals, and restrained dark accents are compatible vocabulary. They are not a fixed formula. Use balanced natural daylight, realistic exposure, soft natural shadows, practical glow only where supported, and restrained contrast.

### Important anti-sameness rule

House-style consistency is not repetition. Across customer rooms, vary compatible wood tones, stone, accent colors, art, rugs, lighting, silhouettes, and styling density according to architecture, function, scale, existing finishes, mood, and the available catalog. Do not mechanically default every room to olive, greige walls, brass, vintage rugs, linen curtains, landscape art, plants, dark paneling, or one millwork formula. Art may be botanical, abstract, architectural, photographic, antique, textile-based, sculptural, or intentional negative space.

## 5. Architecture lock

### Hard invariants

Preserve exactly unless the homeowner explicitly authorizes structural change:

- Camera position, lens perspective, viewpoint, crop, and orientation.
- Wall locations, ceiling plane and height, room proportions, floor boundaries, and natural-light direction.
- Every window, door, opening, fireplace, column, soffit, vent, stair, and permanent built-in.
- Opening size, placement, trim, exterior view, and relationship to adjoining walls.
- Room function, required circulation, and must-keep functional items.

### Editable by default

- Movable furniture, rugs, textiles, lamps, art, decor, and window treatments.
- Paint and removable wall finishes.
- Cabinet color and hardware when cabinetry is retained.

### Editable only when authorized

- New built-ins or millwork, flooring replacement, fixed-light relocation, fireplace changes, plumbing fixtures, cabinetry footprint, or other construction work.

When permanence is uncertain, preserve the object or request confirmation.

## 6. Earthy Modern house style

### Earthy Modern

**Design thesis:** Grounded architectural clarity softened by tactile natural materials, tailored comfort, and a few sculptural, collected moments. The room feels warm and complete rather than sparse, rustic, or generic.

**Required signals:** Clean modern structure; warm wood or natural stone with visible believable texture; layered linen, wool, or other tactile textiles; controlled earthy contrast with a dark grounding note and one restrained saturated earth accent; edited negative space; tailored or low-profile furniture with at least one subtle sculptural or handcrafted focal point; disciplined, non-glossy storage.

**Palette and materials:** Parchment, bone, mushroom, clay, flax, bark, warm taupe, camel, espresso, charcoal, and restrained rust, ochre, moss, or deep blue accents; walnut, warm oak, honed stone, travertine, ceramic, linen, wool, plaster-like finishes, glass used sparingly, aged brass, bronze, or blackened steel.

**Forms:** Clean-lined or softly tailored seating; simple substantial volumes; precise proportions; flat or minimally detailed cabinetry; rounded edges balanced by clean planes; restrained asymmetry; sculptural lighting or art; generous but purposeful negative space.

**Avoid:** White lacquer storage; cream-on-cream seating; green wall paneling; generic designer-office styling; cold glossy minimalism; sterile white boxes; all-black rooms; chrome overload; boho clutter; rattan overload; raw-edge wood on every surface; trend-driven arches; blob furniture; matching furniture sets; generic beige or spa-catalog sameness.

## 7. Mood scale

Mood changes light, value, and contrast. It must not change the Earthy Modern house style.

| Value | App label | Direction |
|---|---|---|
| 1 | Light + Timeless | Brighter daylight, lighter values, soft contrast, airy but not washed out. |
| 2 | Warm + Collected | Default. Warm balanced exposure, layered tonal depth, gentle shadow, inviting evening-ready warmth. |
| 3 | Moody + Cozy | Deeper values, richer contrast, focused pools of warm light, intimate atmosphere. Moody does not mean every wall or cabinet is dark. |

## 8. Reference-image governance

Existing North + Neighbor images are evidence of warmth, layering, lighting, livability, and Earthy Modern material judgment. They are not selectable style libraries and must not be used to recreate a source room, layout, architecture, or camera.

### Reference rules

- Use zero to two approved Earthy Modern references per generation.
- Do not send branded layouts, newsletters, mood boards, text overlays, or collages as room-design references.
- Prefer clean room photographs without logos or typography.
- Record `style_id: "earthy-modern"`, mood ID, room type, useful attributes, forbidden-to-copy attributes, approval status, and rules version for each reference.
- A reference teaches palette, materials, forms, lighting, and styling density only.
- Curate distinct room, scale, material, and lighting examples; do not reuse one reference mechanically across customer rooms.

## 9. Prompt assembly contract

Construct prompts from stable blocks:

```text
[TASK]
[INPUT IMAGE ROLES]
[ROOM FACTS]
[ARCHITECTURE LOCK]
[AUTHORIZED CHANGES]
[MUST-KEEP FUNCTION]
[EARTHY MODERN HOUSE STYLE]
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
IMAGE 2 and IMAGE 3, when present, are Earthy Modern references only. Learn their palette, material language, furniture silhouettes, lighting, and styling density. Do not copy their room, architecture, layout, openings, or camera.

ROOM FACTS
Room type: [ROOM TYPE]
Must remain functional for: [FUNCTIONS]
Must-keep movable items: [ITEMS OR NONE]
Known dimensions: [DIMENSIONS OR UNKNOWN]

ARCHITECTURE LOCK — PRESERVE EXACTLY
- Camera position, viewpoint, perspective, crop, and orientation.
- Room width, depth, ceiling height and shape, floor boundaries, natural-light direction, and exterior view.
- Every wall, window, door, opening, fireplace, soffit, vent, column, permanent built-in, and the size, placement, and trim of openings.

AUTHORIZED CHANGES
Change only: [AUTHORIZED CHANGE LIST]. Construction permission: [NONE / COSMETIC / MILLWORK / FULL]. Keep everything else the same.

MUST-KEEP FUNCTION
Preserve required uses, circulation, and must-keep items. An item may be removed only when an authorized replacement serves the same functional role.

EARTHY MODERN HOUSE STYLE
Design thesis: [DESIGN THESIS]
Required signals: [REQUIRED SIGNALS]
Palette and materials: [PALETTE AND MATERIALS]
Forms: [FORMS]
Avoid: [AVOID]

SELECTED MOOD — [MOOD LABEL]
[MOOD DIRECTION]
Mood affects brightness and contrast only. It does not override Earthy Modern.

NORTH + NEIGHBOR QUALITY
Create a high-fidelity photorealistic interior photograph with realistic material texture, coherent lighting, believable construction, intentional negative space, and daily-life usability. Use fewer, better choices; do not use a fixed house-style prop formula across rooms.

NEGATIVE CONSTRAINTS
No grain, haze, blur, painterly effects, warped furniture, melted decor, distorted shelves, fake texture overlays, generic AI artifacts, white lacquer storage, cream-on-cream seating, green wall paneling, generic designer-office styling, incompatible catalog products, copied reference layouts, unapproved construction, blocked circulation, labels, logos, or watermarks.

OUTPUT CONTRACT
Return one photorealistic redesigned image only, in the same orientation and closest supported aspect ratio as IMAGE 1. It must be immediately recognizable as the same room after a professional transformation and show a visible editable finish or furnishing change.
```

## 10. Quality-control scorecard

### Automatic hard fail

Reject and regenerate if permanent architecture, opening inventory, camera, crop, room proportions, required function, circulation, or must-keep item changes without authorization; if the output is a collage or labeled graphic; or if an unverified product is represented as shoppable.

### Weighted score

| Category | Points | Passing standard |
|---|---:|---|
| Architectural and camera fidelity | 30 | Original and output align as the same physical photograph. |
| Function and must-keep compliance | 15 | Required uses and retained items remain workable. |
| Earthy Modern legibility | 20 | House style is recognizable without its label. |
| Earthy Modern coherence and controlled variation | 10 | Material story is coherent and not a generic repeated formula. |
| Scale, layout, and circulation | 10 | Furniture is appropriately scaled and usable. |
| Buildability and material realism | 5 | Construction and materials could exist. |
| Photorealism and lighting coherence | 5 | Image reads as a believable room photo. |
| North + Neighbor quality | 5 | Warm, thoughtful, restrained, timeless, livable. |

Acceptance requires no hard failure, total score of at least 85, and architectural/camera fidelity of at least 27/30. Use a blinded Earthy Modern rubric; graders must not be told a former style label.

## 11. Regeneration logic

- **Architecture/opening/camera failure:** restart from the original, remove references, restate the opening inventory and architecture lock, and narrow authorized changes.
- **Function failure:** put required tasks and must-keep items near the prompt start and retain them in the hard-fail rubric.
- **Weak Earthy Modern:** preserve successful geometry and strengthen only missing required signals, material contrast, or forms.
- **Generic or repetitive result:** vary compatible materials, art, lighting, silhouettes, and accents for this room; do not add random accessories or revert to legacy styles.
- **No visible editable change:** explicitly request an authorized finish or furnishing transformation while retaining all locked architecture.
- **Catalog incompatibility:** do not force a product into the cast. Use non-shoppable filler for the unsupported role and keep Shop the Look limited to verified products.
- **Reference copied too literally:** reduce to one reference and reiterate design-language-only use.

Log bounded attempts. After repeated failure, return a clear retry message rather than an unrelated room.

## 12. Controlled acceptance test

Before release, run the same clean office photo three times with mood fixed at `warm-collected`, identical permissions, and the current Earthy Modern rules. Run the same protocol for one genuinely small room and one genuinely large room.

Pass criteria:

1. Every output preserves architecture, exact opening inventory, camera, crop, and office/small-room/large-room function.
2. Each output receives architectural/camera fidelity of at least 27/30 and total score of at least 85.
3. Blinded reviewers pass the Earthy Modern rubric without being given a style label.
4. Every output shows a visible authorized editable finish or furnishing change.
5. Shop the Look contains only verified catalog products actually used in the accepted output.
6. The smaller room uses fewer pieces than the larger room, with room-specific scale and circulation preserved.
7. The three office runs demonstrate controlled variation within Earthy Modern rather than duplicated palette, art, rug, greenery, or millwork formulas.
8. Any layout based on incomplete measurements is visibly labeled **ESTIMATED LAYOUT**; measured verified fits are labeled **VERIFIED LAYOUT**.
9. Repeat one room across all three moods to confirm mood changes atmosphere without changing Earthy Modern.

## 13. Versioning and ownership

- Keep this design logic server-side and load the current rules for each request.
- Store `design_system_version` and `style_id: "earthy-modern"` (or an explicit legacy metadata marker) with accepted prompts, programs, catalog snapshots, and jobs.
- Legacy saved records may display their historical style labels. A new request and any new upload always use Earthy Modern.
- Change one prompt block at a time and compare against the benchmark set of bedroom, living room, office, kitchen, and difficult small-room photos.
- North + Neighbor owns Earthy Modern definitions, reference approvals, and quality thresholds. Engineering owns input handling, orchestration, logging, and reliability.