# Isolated draft-only render

This is an explicit operator-only evidence path, not a production restyle job.
It does not change normal approval requirements or customer completion gates.

## Boundaries

- Reuse only the pinned, accepted saved plan; never plan or correct.
- Use the existing corrected V2 compiler with the fresh catalog policy, and the
  existing GPT Image 2 provider adapter/serializer.
- Freeze the original room and the three retained catalog-audit reference PNGs.
  The audit did not establish the historical renderer's outbound byte identity;
  this path does not retroactively claim that provenance.
- Check exact room/reference bytes, order, placements, preservation instructions,
  aspect ratio, and one output in the serialized payload before submission.
- Recheck and exclusively claim the dispatch in the adapter's final
  before-submit hook. The actual fetch uses exactly the checked body string.
- Store the exact JSON body, safe HTTP metadata (never Authorization), accepted
  plan, reference manifest, prediction IDs, and unmodified returned image.
- Stop as `draft-review-required`, never approved. No semantic or technical
  quality grading is invoked. No correction, fallback, or render retry.
- No database row, queue registration, status token, completion promotion,
  automatic grading, or background-recovery eligibility is created.
- Polling the one provider prediction is allowed; it is not another render.
  An error, transport timeout, or process loss never authorizes resubmission.
- Preview is read-only evidence: full original/draft comparison, catalog
  references, estimated-fit notice, and optional evidence download links.

The output directory, dispatch record, and operator authorization-scope lock
are exclusive. Do not delete a lock to retry a failed or uncertain attempt.
A new paid attempt requires explicit authorization and a distinct scope.

## Offline checks

`draftOnlyRender.test.ts` mocks all transport. It covers unchanged submitted
request bytes, raw image retention, no grading/correction/retry, re-execution
rejection, 429/402/500, ambiguous transport failure, tampered persisted requests,
changed plan/source/reference bytes, missing architecture/finish/camera/placement
instructions, missing references, aspect ratio, and multiple-output rejection.

The CLI's `--verify-only` compiles and writes evidence locally with no network
calls. The existing provider adapter's before-submit hook independently
rechecks the actual outgoing payload for the authorized `--execute` mode.

## App draft flow

The historical CLI remains pinned to its consumed authorization and archived
inputs. The app extension does not unlock or reuse that authorization.

Open the existing web app and choose **Generate draft** (`?draft=1`).
The normal studio also links to this separate draft surface.

1. Upload a PNG, JPEG or WebP room photo, maximum 12 MB.
2. Select one to three eligible catalog products and enter concise, explicit
   placement notes for each. Choose the room type and furnishing direction.
3. Choose **Prepare draft (no render yet)**. This resolves and freezes the
   actual catalog references, retains the raw uploaded photo, creates
   uncropped/oriented lossless PNG inputs, and assembles a deterministic
   user-authored V2 plan. No AI room analysis or planning is requested.
4. Review the frozen source, references and exact placement/direction notes.
   Fit and circulation are estimated, not verified.
5. Only the explicit **Generate draft (one paid render)** action submits a
   provider request. Leave the page open; status polling only reads metadata.
6. When complete, view **Draft—review required** beside the original and
   references. **Download draft PNG** saves the PNG through an authenticated
   blob download. The exact request and unapproved receipt can also be saved.

Preparation and execution require the existing paused-development flags.
Neither flag is changed by this flow. Production grading/approval routes and
completion gates are unchanged.

Private evidence is retained in App Storage's dedicated `drafts/` namespace,
outside anonymous-upload cleanup. No production restyle row, queue task, or
recovery registration is created. Draft ownership uses an upload-issued
generation capability, then a scoped read capability. Generation cannot extend
the original upload capability's expiry.

Persistent, atomic execution/continuation/provider-dispatch claims prevent
double clicks, concurrent requests and accidental resubmission. After server
restart an in-flight draft is reported interrupted; status reads never poll the
provider or resume it. An ambiguous request or failure has no automatic retry.
Failed persistence retains local diagnostic evidence rather than deleting the
only returned bytes; this is operator evidence, never a recovery task.

Browser storage holds only the current draft id/read capability, not image
URLs or generation tokens. Starting another room leaves server evidence intact;
it does not retry the prior attempt.

### Sectional configuration lock

New app preparations freeze a draft-only rigid-assembly policy. Selected
sectionals preserve their catalog module count, order, connections, relative
proportions, arms and chaise orientation. Placement may rotate the whole
assembly, never mirror it, rearrange modules or convert a backed return into a
second chaise.

The selected Radley SKU has the user-confirmed catalog front-view sequence:
left chaise, two middle seats, corner, backed right return. In the saved room's
rear view the catalog-left chaise belongs on image-right near the window.
New-room instructions condition window placement on Image 1's actual viewpoint;
they do not transplant the prior room's layout into arbitrary uploads.

Locks are added only to newly prepared draft prompts and rechecked at the final
outbound boundary. The underlying normal compiler keeps its 325-word maximum;
drafts have a separate bounded 450-word allowance for these mandatory locks.
Explicit app drafts use a compact draft-only brief under that budget, retaining
the complete user Direction and each placement verbatim rather than routing
through the normal fresh-room compiler's fixed Direction and 325-word guard.
That brief policy is frozen in each new manifest; absent-policy preparations
retain their original compiler behavior rather than silently changing requests.
Placement notes accept up to 500 characters. The browser never clips pasted
Direction or placements; over-limit values stay visible with explicit errors.
Changing inputs clears obsolete preparation errors and ignores late responses
for a previous form snapshot. Prepared review reports the compiled word count.
Nothing is silently truncated. Legacy requests remain byte-identical. Old
unexecuted app preparations without the policy must be prepared again under a
new explicit authorization; their files are not rewritten.

The archive's visual-review panel distinguishes observed cushion/profile
differences from occluded module connections. It does not assign an automated
grade or approve the image. The original PNG and corrected Everett focal-wall
placement remain unchanged.

`appDraftService.test.ts` exercises new-room preparation, exact outbound and
PNG bytes, protected HTTP preparation/execution/status/download, concurrent
claims, expiry, process restart, HTTP 402/429/500, transport loss, missing
references and request tampering. All storage and provider transport are mocked.