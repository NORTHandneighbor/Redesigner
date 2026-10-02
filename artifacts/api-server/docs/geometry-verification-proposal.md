# Independent architecture verification — proposed, not implemented

## Current approval policy

Automatic architecture approval is blocked. The observation stage supplies
descriptive facts and image identities only. The comparison stage may evaluate
accepted requirements, but a model preservation boolean, coordinate list, or
confidence value cannot substitute for independent geometry evidence.

An unresolved architecture check is **unverified**, not proof of change.
Identical coordinates alone are neither a pass nor a failure.

## Offline investigation of the retained evidence

Inspected the exact retained `received-image-1.jpg` and `received-image-2.jpg`
from the controlled observation request. Both images are 1024 × 768, so the
full-frame normalized coordinate convention is directly comparable. The saved
raw response, request, originals, draft and archive have not been rewritten.

All six landmark categories reuse identical source/output anchor lists:
arch, window, exterior door, vents, fan, and wall/ceiling boundaries. This
repetition does not establish why the model produced them.

More importantly, the coordinates do not convincingly trace the visible
features:

- **Arch:** the output crown appears higher in the frame than the source crown.
  The curved crown needs its own trace, not just a category-presence claim.
- **Window:** the visible top and side frame appear at different full-frame
  positions. Source curtains obscure parts of its outer extent, which must
  remain unresolved rather than inferred.
- **Exterior door:** its top frame also appears higher in the output. The
  right-side obstruction/crop limits parts of the available extent.
- **Vents:** both distinct vents are visible; their image-relative heights
  change. Matching the count of two does not verify position or size.
- **Fan:** the ceiling mount and body appear higher in the output. The mount is
  roughly at source pixel y=133 versus output y=58 by visual inspection. These
  are approximate visual readings, not an independently calibrated measurement.
  The reported shared mount y=.052 corresponds to about pixel 40 and does not
  convincingly locate the source mount.
- **Wall/ceiling boundaries:** all three source instances and all three output
  instances contain the exact same points: (0,.083), (0,.083), (.999,.083).
  The junction repeats the left endpoint. That is one repeated horizontal line
  near pixel y=64, not three individually traced segments. The visible ceiling
  perimeter instead has sloping segments and distinct wall junctions.

These findings demonstrate unreliable observation evidence and motivate a
separate check. They are not a completed architecture grade or exact physical
room measurements. Coordinate equality is not the reason for blocking approval;
the missing independently verified geometry is.

## Proposed separately verifiable method

### 1. Freeze and identify the image pair

Use the original full-resolution source and draft for the final check. Bind the
result to both byte hashes, image roles, dimensions and EXIF-orientation handling.
Also retain the hashes and preprocessing transform for the JPEGs actually
received by the observer. Do not mix original and resized coordinate systems.

Permit only recorded deterministic orientation and scale conversion preserving
the complete frame and aspect ratio. Do not fit a homography, recrop, or apply a
free alignment that removes the very camera/crop drift being checked. If any
registration is used diagnostically, retain its transform as a measured change
and evaluate the unaligned full-frame residuals separately.

### 2. Independently ground each landmark in image pixels

Start with independently reviewed source and output annotations, made without
using the grader's proposed coordinates as detections or expected answers.
Record every vent separately; record arch outline/crown, opening frame
corners/edges, fan mount/downrod/body, and each wall/ceiling segment with its own
endpoints and junctions. Exclude blurred moving fan blades from rigid geometry.

Use deterministic edge/gradient evidence and line/curve fitting within reviewed
regions to verify that each annotation is supported by actual pixels. A second
reviewer or independently reproducible detector must be able to inspect the
same evidence. Curtains, furniture occlusion, glare and crop produce explicit
missing/ambiguous measurements, not invented corners.

### 3. Measure without assuming preservation

Compute full-frame point displacement, edge-normal distance, segment angle,
opening width/height, silhouette/outline agreement and per-instance counts.
Use distributed features across different room surfaces for framing coverage;
one matching feature or one repeated boundary line is insufficient.

Retain per-feature residuals and uncertainty, rather than only an aggregate
score. Require distinct boundary segments and unique instance correspondence.
Two identical coordinate sets can pass only if each was independently grounded
in its own image; differing coordinates can reflect detection error and require
review. Confidence from the language model does not enter the acceptance rule.

This checks **image-space architecture and framing**. Two photographs alone do
not establish exact 3D dimensions, physical fit, or true camera pose.

### 4. Calibrate before enabling automatic approval

Define and version tolerances before testing the saved draft. Calibrate pixel
and normalized tolerances against detector/annotation repeatability, resolution
and known-good resizes or lighting changes. Include known-negative camera/crop
shifts, opening scale changes, missing vents and boundary deformations.
Do not simply adopt the existing model-anchor tolerance as a validated limit.

Test an unchanged-image pair: equality is a legitimate positive control.
Test partial occlusion and repeated/unsupported lines: these must be unverified,
not automatic passes or architecture-failure verdicts. Require sufficient
distributed, independently supported measurements for a pass.

### 5. Produce a reproducible receipt and an explicit acceptance decision

Save a new, separate, immutable receipt containing image hashes, annotation
provenance, algorithm/configuration versions, masks, measured geometry,
uncertainty, calibrated thresholds and per-landmark outcomes. Export full-frame
overlays and close-ups so another reviewer can inspect actual pixel support.

The final acceptance gate must read this application-owned evidence, validate
its image identities and coverage, and distinguish verified-preserved,
verified-changed and unverified. Model-generated copies of a receipt or new
confidence fields must never be accepted as verifier evidence.

## Scope and next authorization

This is a proposal, not a deployed geometry verifier. Offline contract tests
prove stage separation and conservative blocking; they do not establish the
observer's perceptual accuracy. No live observation, comparison, image
generation, retry, approval, or background job resumption is authorized by this
document. Report these changes and this method before any newly authorized live
test.