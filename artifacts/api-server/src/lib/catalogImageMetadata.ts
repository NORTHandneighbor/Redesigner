/** Catalog-owned reference identities, not cached signed download URLs. */
export function parseCatalogImageStrings(raw: string | null | undefined): string[] {
  try {
    const value: unknown = JSON.parse(raw ?? "[]");
    return Array.isArray(value)
      ? [...new Set(value.filter((entry): entry is string => typeof entry === "string")
        .map(entry => entry.trim()).filter(Boolean))]
      : [];
  } catch {
    return [];
  }
}

export function catalogReferenceStorageKeys(row: {
  imageStorageKey?: string | null;
  extraImageKeys?: string | null;
}): string[] {
  return [...new Set([
    ...(row.imageStorageKey?.trim() ? [row.imageStorageKey.trim()] : []),
    ...parseCatalogImageStrings(row.extraImageKeys),
  ])];
}