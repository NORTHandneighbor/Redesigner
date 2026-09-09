---
name: Strict vision schemas
description: Contract rules for strict structured vision responses and their local parsers.
---

Every property on a strict structured-output object must be required. Represent semantically optional provider values with nullable types, while retaining omission compatibility only when reading older persisted data.

Local parsing must enforce the same contract submitted to the provider. Do not add parser-only constraints that the schema cannot express unless rejection is an intentional, documented post-provider validation stage.

**Why:** A schema repair was accepted by the provider with HTTP 200, but the valid structured response was discarded by an unstated local cross-field opening-coordinate constraint.

**How to apply:** Recursively test strict schemas, test nullable values, and compare every parser rejection rule with the submitted schema before using a real provider call for acceptance.