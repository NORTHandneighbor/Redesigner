---
name: Node multipart schema codegen
description: Browser File schemas are unsuitable for the server's multipart Buffer validation.
---

Keep binary multipart upload contracts in OpenAPI and browser-client generation, but exclude browser-File request validators from Node Zod generation when the route validates multer Buffers directly.

**Why:** The current Orval generator emits browser File/Blob names and colliding inferred body exports for inline binary multipart schemas. Adding browser DOM globals to the server would hide the mismatch rather than validate its actual uploaded bytes.

**How to apply:** Explicitly document the excluded multipart route in the server input transformer. Preserve typed browser contracts, and validate the server's real Buffer, ownership fields, and decoded pixels before writing/linking files.