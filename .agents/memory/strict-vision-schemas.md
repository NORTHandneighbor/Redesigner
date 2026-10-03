---
name: Strict vision schemas
description: Contract rules for strict structured vision responses and their local parsers.
---

Every property on a strict structured-output object must be required. Represent semantically optional provider values with nullable types, while retaining omission compatibility only when reading older persisted data.

Local parsing must enforce the same contract submitted to the provider. Do not add parser-only constraints that the schema cannot express unless rejection is an intentional, documented post-provider validation stage.

**Why:** A schema repair was accepted by the provider with HTTP 200, but the valid structured response was discarded by an unstated local cross-field opening-coordinate constraint.

**How to apply:** Recursively test strict schemas, test nullable values, and compare every parser rejection rule with the submitted schema before using a real provider call for acceptance.

Schema-conformant placeholders are not necessarily valid scene observations.
An inventory absence summary must not become a visible object; never silently
remove an invalid observation to turn a rejected report into an approval.

**Why:** A live provider response used a visible, zero-area placeholder to say
there were no additional movables. HTTP success and numeric-range compliance
did not satisfy the local observation contract, and the controlled run stopped.

**How to apply:** Make empty-inventory semantics explicit in prompts and
contracts, and include provider-shaped negative regressions. Preserve and
diagnose rejected data; do not retry or coerce it under a no-retry authorization.

Wall-reference failures must stay fail-closed: never invent a missing wall,
delete a rejected reference, or silently convert it to null after a response.
Unknown associations must be expressed as null by the provider itself.
An implied opposite wall is not a declared visible wall: require its ID to
exist in the visible-wall inventory or have the provider use null. Apply this
to every cross-object wall reference, not only opposite-wall links.

**Why:** The customer explicitly requires preservation of rejected evidence
and forbids silent wall/reference repairs, even when repairing would let planning continue.
They reiterated that physically implied walls must not acquire IDs solely in reference fields.

**How to apply:** State cross-object membership rules before requesting observations.
Keep semantic rejection distinct from provider HTTP failure, and retain the
offending field/ID and original status through error wrapping.

## Actionable rejection diagnostics

Semantic validation failures must identify the exact observation path and
rejected evidence values, not just name the violated rule. Preserve invalid
provider evidence rather than silently repairing or coercing it.

**Why:** The user explicitly repeated this requirement after rule-only messages
required additional debugging passes to discover which observation was invalid.
Successful HTTP transport is not proof that the evidence meets the contract.

**How to apply:** State cross-field dependencies before the provider responds,
keep validation fail-closed, and carry path/value diagnostics intact through
error wrappers. Confirm rejection and unchanged evidence with mocked responses,
not additional paid calls merely to locate the offending observation.