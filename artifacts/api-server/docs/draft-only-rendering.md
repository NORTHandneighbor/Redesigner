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