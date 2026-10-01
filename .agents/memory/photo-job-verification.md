---
name: Photo job verification
description: Evidence required before claiming a displayed redesign completed.
---

When a preview contradicts a reported completion, verify the preview's exact
uploaded source identity before following a completed job. Never treat the
newest successful job in a library as a result for a different upload.

**Why:** A completed renderer retry and a subsequent correction-failed upload
can coexist in one private library. A backend success alone does not identify
the photo currently shown by the browser.

**How to apply:** Trace jobs by the immutable source object key, inspect the
terminal stage and non-skipped receipts, verify saved image bytes, and confirm
the source/result pair in a new browser tab. If rendering never started, report
the actual failure and retain the uploaded photo instead of substituting an
older successful image.

Verify fresh-start reachability from a restored failed-job screen, not only from a new upload.

**Why:** A restored photo can have library ownership and a display capability but no fresh upload-generation token or selected room control. Backend fresh-policy tests can pass while the visible redesign button remains disabled.

**How to apply:** Give saved failures an explicit separate-new-job action authorized by their library ownership, retain their exact source identity and original failure, and never mint generation permission through asset rehydration. Test both the restored failure and the click in the running preview with mutation requests mocked; confirm a distinct request/job identity and no old-job retry or mutation.