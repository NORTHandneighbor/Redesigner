---
name: Immutable acceptance artifacts
description: How to keep generated acceptance reports paired with the exact image and run they describe
---

Acceptance runs must write uniquely named report and image files rather than reusing a shared “live validation” path. Include a run ID, timestamps, both artifact paths, and the image content hash in the report.

**Why:** Multiple acceptance harnesses previously wrote the same filenames. A later old-format report silently replaced the newest report while leaving the newer image in place, producing a convincing but incorrect report/image pair.

**How to apply:** Treat every acceptance output as immutable. Present only the unique paths, verify the report’s run metadata and prompt audit, and compare the stored image hash before calling it the newest run.

Archive browser screenshot deliverables outside disposable test-output folders
before any follow-up capture.

**Why:** Even a scoped browser run clears the output root and can remove captures
from untouched, previously passing stages.

**How to apply:** Preserve requested captures before starting another run and
verify every delivery path exists after the final capture. Self-contained
galleries should embed the actual images so later test cleanup cannot break them.