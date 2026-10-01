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