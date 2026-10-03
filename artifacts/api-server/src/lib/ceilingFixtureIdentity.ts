import type { ReplacementCandidate } from "./customerReplacementPlanning.js";

export type FixtureCollection = "ceilingFixtures" | "permanentFeatures";
export interface FixtureSourceObservation {
  collection: FixtureCollection;
  observationId: string;
  description: string | null;
  position: string | null;
  wallId: string | null;
  confidence: ReplacementCandidate["confidence"];
  provenance: ReplacementCandidate["provenance"];
}
const normalize = (s: string) => s.toLowerCase().replace(/[ -]+/g, " ").trim();
function location(s: string) {
  const text = normalize(s).replace(/\bcentre\b/g, "center");
  return /^(?:ceiling center|center of (?:the )?ceiling|central ceiling)$/.test(text) ? "ceiling center" : text;
}
function kind(s: string) {
  if (/\btrack\b/i.test(s)) return "track";
  if (/\bchandelier\b/i.test(s)) return "chandelier";
  if (/\bpendant\b/i.test(s)) return "pendant";
  if (/\bflush\b/i.test(s)) return "flush";
  return "generic";
}
function sameFixture(a: ReplacementCandidate, b: ReplacementCandidate): boolean {
  if (a.role !== "ceiling" || b.role !== "ceiling" || a.requiresReview || b.requiresReview ||
    a.provenance !== "visually-observed" || b.provenance !== "visually-observed" ||
    a.confidence !== "high" || b.confidence !== "high" ||
    !a.position || !b.position || a.wallId !== b.wallId || location(a.position) !== location(b.position)) return false;
  // "Ceiling" alone isn't a sufficiently identified connection.
  if (/^(?:ceiling|overhead|unknown)$/.test(location(a.position))) return false;
  const kindA = kind(a.description), kindB = kind(b.description);
  if (kindA !== kindB || kindA === "generic" && normalize(a.description) !== normalize(b.description)) return false;
  const directions = (s: string) => [...new Set(s.toLowerCase().match(/\b(?:left|right|front|back)\b/g) ?? [])].sort().join(",");
  if (directions(a.description) !== directions(b.description)) return false;
  return ![a.description, b.description].some(s =>
    /\b(?:two|three|several|multiple)\s+(?:ceiling\s+)?(?:lights|fixtures|tracks|pendants|chandeliers)\b/i.test(s));
}

/** Merge only uniquely matched, cross-collection observations. Separate or
 * uncertain fixtures stay separate; original observations are never edited.
 */
export function deduplicateCeilingFixtures(candidates: ReplacementCandidate[]): ReplacementCandidate[] {
  const collection = (c: ReplacementCandidate) => c.sourceObservations?.[0]?.collection;
  const match = (a: ReplacementCandidate, b: ReplacementCandidate) =>
    collection(a) && collection(b) && collection(a) !== collection(b) && sameFixture(a, b);
  const consumed = new Set<string>();
  return candidates.flatMap(a => {
    if (consumed.has(a.id)) return [];
    const matches = candidates.filter(b => b.id !== a.id && match(a, b));
    if (matches.length !== 1) return [a];
    const b = matches[0];
    if (candidates.filter(c => c.id !== b.id && match(b, c)).length !== 1) return [a];
    // Preserve the ceiling inventory's ID/zone as the stable canonical target.
    const canonical = collection(a) === "ceilingFixtures" ? a : b;
    consumed.add(a.id); consumed.add(b.id);
    return [{ ...canonical, existingObjectIds: [...new Set([...a.existingObjectIds, ...b.existingObjectIds])],
      sourceObservations: [...a.sourceObservations!, ...b.sourceObservations!] }];
  });
}