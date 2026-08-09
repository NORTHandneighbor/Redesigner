# North + Neighbor — Replicate Room Visualization Template

*Distilled from the North + Neighbor Brand & AI Design Manual, v1.3, for use with Replicate models. This file is a working prompt template, not a replacement for the full manual — refer back to it for judgment calls the AI can't make on its own.*

---

## 1. Which Replicate model to use

North + Neighbor's manual draws a hard line between two very different jobs. Pick the model based on which job you're doing.

**Editing a real client photo (Photo-Lock Mode / Client Mode)**
Use an image-editing model that edits the *existing* pixels rather than regenerating the room from a text description. This is required by the Sacred Architecture Rule — "the window stays where the window is."
- `black-forest-labs/flux-kontext-pro` or `black-forest-labs/flux-kontext-max` — instruction-based photo editing that preserves camera angle, walls, windows, and proportions while changing only what you ask for (paint, furniture, styling, one decor element at a time). This is the closest fit to the manual's Precision Edit Rule.
- For masked, localized swaps (e.g., "replace only this sofa"), a Flux Fill / inpainting model with a mask is an even safer choice than a full-image edit.

**Generating concept/mood renders from a room photo (content, inspiration, early concepting)**
Use a structure-preserving image-to-image model:
- `adirik/interior-design` (SDXL + ControlNet/segmentation) — takes a room photo, holds the architecture via a segmentation map, and restyles décor, materials, and mood. Good for the "three genuinely different directions" exercise and for content/mood boards.
- Any SDXL ControlNet (depth or canny) pipeline works as a fallback — set `image` as the control input, not just a style reference.

**Never** use a plain text-to-image model (text prompt only, no input image) for a real client room. That violates the Original Photo Master Rule — it invents a room rather than editing one. Text-to-image is fine only for pure concept/mood-board imagery that is clearly labeled INSPIRATION ONLY.

---

## 2. Non-negotiable architecture clause

Paste this into every prompt when editing a real photo, regardless of model:

```
Preserve the exact camera position, perspective, and crop. Do not move, add, or
remove windows or doors. Do not alter walls, ceiling height, room dimensions,
flooring, trim, fireplaces, built-ins, outlets, switches, or vents. Change only:
[the specific requested elements]. The result should look like the same room
after a designer made only that change — not a different room.
```

**Settings that support this:**
- Image-to-image `prompt_strength` / `denoising_strength`: keep it **low (roughly 0.15–0.35)** for photo-lock edits. Higher values regenerate more of the image and risk architectural drift.
- If the model exposes a ControlNet/structure weight (depth, canny, segmentation), set it **high** to lock geometry.
- If a targeted change is possible (one wall, one item), use a **mask** and inpaint rather than editing the full frame.
- Always compare the output to the master photo afterward (see Section 8, QC).

---

## 3. Brand aesthetic → prompt vocabulary

Use these as building blocks inside the prompt. Combine, don't dump the whole list — pick what fits the room and mood.

**Core aesthetic:** warm American traditional, organic texture, restrained modern simplicity, intentional mood, timeless, collected over time (not decorated in one weekend), livable, elevated but approachable.

**Color:** creamy white, ivory, linen, oatmeal, mushroom, putty, taupe, warm greige, muted olive, moss, forest green, deep earthy green, warm brown, walnut, charcoal, restrained black.

**Wood:** warm aged oak, medium oak, walnut, antique-inspired brown wood, weathered warm wood, visible natural grain.

**Materials:** linen, natural fibers, warm woods, stone, ceramic, aged metals, woven materials, tactile fabrics, finishes with character (not glossy or mass-produced).

**Textiles:** full-length generously full linen or linen-look curtains, vintage-inspired faded low-to-medium contrast rugs, comfortable classic-silhouette upholstery, layered pillows and throws.

**Lighting:** warm pooled light from table lamps, floor lamps, sconces, picture lights, pendants, chandeliers, and candles — never blasted overhead lighting. Ceramic, aged brass, dark metal, warm wood, linen shades.

**Art:** intentional variety — landscapes, botanicals/herbariums, architectural drawings, antique sketches, tasteful photography, abstracts, textiles, personal art — never generic word art or one uniform category.

**Architecture/millwork:** built-ins, millwork, vertical paneling, traditional trim, board and batten, picture rail, fireplace surrounds, thoughtful cabinetry (only where it genuinely improves the room).

**Greenery:** sparing and intentional — one substantial tree, loose branches, olive branches, trailing greenery, or a single restrained potted plant. Not a plant on every surface.

**The one-line brand summary to echo in prompts:**
`something old-looking + something natural + something soft + something living + negative space`

---

## 4. Negative prompt (always include)

```
generic AI beige interior, warped or impossible furniture, duplicated
accessories, distorted architecture, random or extra windows, moved or
invented doors, altered wall placement, changed ceiling height, overly
symmetrical staging, excessive matching "catalog set" furniture, artificial
or plastic-looking plants, overly glossy or mass-produced finishes, cool
gray or icy blue-gray tones, orange-toned wood, gray-washed wood, yellow
wood, ultra-pale Scandinavian wood, blown-out overhead lighting, cluttered
surfaces, generic word art, cheap-looking staging, warped cabinetry,
unrealistic shadows, flat lighting
```

---

## 5. The three mood directions

When a room calls for three genuinely different concepts (not the same room with different pillows), rotate through these. Each is a complete prompt fragment — append the architecture clause (Section 2) and negative prompt (Section 4) to whichever you use.

**Mood 1 — Light + Timeless**
```
Light and timeless mood: creamy whites, warm linen, oatmeal tones, aged oak,
faded low-contrast vintage-inspired rugs, restrained olive accents, soft
natural contrast, abundant natural light, airy but not coastal, not cold,
not sterile.
```

**Mood 2 — Warm + Collected** *(the North + Neighbor home base — default when no mood is specified)*
```
Warm and collected mood: cream, mushroom, walnut, aged oak, olive and moss
accents, vintage-inspired layered rugs, linen textiles, warm metals,
restrained black accents, intentionally selected art, layered warm lighting,
a room that feels gathered over time rather than purchased as a set.
```

**Mood 3 — Moody + Cozy**
```
Moody and cozy mood: deep olive, forest green, charcoal, dark warm woods,
aged brass, low warm lighting, heavier texture, antique-inspired accents,
cream textiles for contrast. Grounded and rich without going flat black or
losing warmth.
```

**Balance principle:** if the room is already light, add one grounding element (dark wood, black accent, deep textile). If the room is already dark, add one softening element (linen, cream, warm light).

---

## 6. Master prompt template

Fill in the brackets, keep unused brand vocabulary out rather than piling everything in.

```
Edit this photograph of a [ROOM TYPE]. [ARCHITECTURE CLAUSE FROM SECTION 2].

Apply a [MOOD 1 / 2 / 3 — see Section 5] direction.

Specific changes requested: [KEEP — list what stays] / [MOVE — list what
relocates] / [REMOVE — list what goes] / [REPLACE — old item → new item] /
[ADD — new item].

Materials and palette: [pull 3–6 relevant terms from Section 3 — color,
wood, textiles, lighting].

Style notes: warm American traditional, organic texture, restrained modern
simplicity, collected-over-time character, photorealistic, correct scale,
believable natural shadows, real-world lived-in warmth — not a catalog
showroom.

Negative prompt: [Section 4 list]
```

**Example, filled in (living room, Mood 2, real photo edit):**
```
Edit this photograph of a living room. Preserve the exact camera position,
perspective, and crop. Do not move, add, or remove windows or doors. Do not
alter walls, ceiling height, room dimensions, flooring, trim, fireplaces,
built-ins, outlets, switches, or vents. Change only: swap the sofa fabric to
cream boucle, add a vintage-inspired low-contrast rug, add a table lamp with
a linen shade on the left console. The result should look like the same room
after a designer made only that change.

Apply a Warm + Collected direction: cream, mushroom, walnut, aged oak, olive
accents, layered warm lighting, intentionally selected art, a room that
feels gathered over time.

Materials and palette: linen, warm walnut, aged brass, oatmeal textiles,
muted olive accent.

Style notes: warm American traditional, organic texture, restrained modern
simplicity, photorealistic, correct scale, natural shadows, lived-in warmth.

Negative prompt: generic AI beige interior, warped or impossible furniture,
duplicated accessories, distorted architecture, random or extra windows,
altered wall placement, cool gray tones, blown-out overhead lighting,
cluttered surfaces, cheap-looking staging.
```

---

## 7. Client Mode add-on (real, purchasable products)

If this render will be shown to a client as a real design (not concept/inspiration), the manual's Client Mode rules apply on top of everything above:

- Source and verify every visible product (name, SKU if available, dimensions, finish, price, availability) **before** generating the final image — don't render first and shop later.
- Every purchasable item in the final image must match an approved, verified selection. Never let the model invent a "close enough" product.
- Label anything not yet sourced as **INSPIRATION ONLY**.
- Custom work (millwork, built-ins, paint, drapery) gets written specifications, not a fabricated shopping link.
- If a model can't reproduce a specific product faithfully, disclose that limitation and use the real product photo in the presentation instead of forcing the AI render.

---

## 8. Post-generation QC (run every time)

Before accepting or presenting a render, check it against the master photo and the brand:

1. **Architecture:** Does it match the master photo — same camera angle, walls, windows, doors, ceiling line, flooring, trim, fixtures?
2. **Realism:** Photorealistic materials, correct scale, believable shadows and lighting — no warped or duplicated objects?
3. **Restraint:** Did it add anything unnecessary? Is there still negative space?
4. **Brand fit:** Does it read as North + Neighbor (warm, collected, timeless) rather than generic AI beige or an overly staged catalog look?
5. **Product fidelity** *(Client Mode only)*: Does every visible purchasable item match the verified, approved selection?
6. **Would-we-recommend-it test:** Would you confidently recommend a real person spend their own money on this?

If any check fails, don't patch the output — regenerate from the original master photo with a more localized edit.

---

## 9. Quick-reference shorthand

| Say this | Get this |
|---|---|
| "Mood 1 / 2 / 3" | Light + Timeless / Warm + Collected / Moody + Cozy |
| "Give me 3 directions" | Three genuinely distinct renders, not the same room with different pillows |
| "Client mode" | Full sourcing + verification workflow before final render |
| "Localized edit" | Mask + inpaint one element only, lowest possible strength |
| "N+N check" | Run the Section 8 QC list before showing anyone the result |

---

*Source: North + Neighbor Brand & AI Design Manual, Version 1.3 (internal). This template covers Sections 3–13 and 19 of that manual as applied to Replicate image models; refer to the full manual for brand strategy, content, and business-systems guidance outside of image generation.*
