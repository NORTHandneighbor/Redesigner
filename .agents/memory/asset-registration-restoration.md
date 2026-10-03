---
name: Asset registration after restoration
description: Keep downloadable assets consistent across workspace runtime restoration.
---

After runtime restoration, verify the current file before claiming an asset is
delivered. Successful earlier file-generation output is not proof that the
restored filesystem contains it.

**Why:** A newly generated gallery and copied screenshot archive disappeared
across a runtime restoration, while the earlier source screenshots survived.
Registration correctly rejected the missing file.

**How to apply:** When generating a file specifically for delivery, chain
generation and registration in one execution block. If registration reports
that the file is missing, regenerate from the surviving inputs and confirm
registration succeeds; do not treat the earlier command's success as delivery.