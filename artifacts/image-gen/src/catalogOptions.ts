export const CATEGORIES = [
  { id: 'sofa', label: 'Sofa' },
  { id: 'chair', label: 'Chair' },
  { id: 'table', label: 'Table' },
  { id: 'rug', label: 'Rug' },
  { id: 'lamp', label: 'Lamp' },
  { id: 'chandelier', label: 'Chandelier' },
  { id: 'mirror', label: 'Mirror' },
  { id: 'art', label: 'Art' },
  { id: 'wall-art', label: 'Wall Art' },
  { id: 'table-art', label: 'Table Art' },
  { id: 'plant', label: 'Plant' },
  { id: 'decor', label: 'Decor' },
  { id: 'storage', label: 'Storage' },
  { id: 'dresser', label: 'Dresser' },
  { id: 'bed', label: 'Bed' },
  { id: 'bedside-tables', label: 'Bedside Tables' },
] as const;

export const ROOM_TYPE_OPTIONS = [
  { id: 'living-room', label: 'Living Room' },
  { id: 'kitchen', label: 'Kitchen' },
  { id: 'dining-room', label: 'Dining Room' },
  { id: 'bedroom', label: 'Bedroom' },
  { id: 'bathroom', label: 'Bathroom' },
  { id: 'play-room', label: 'Play Room' },
  { id: 'home-office', label: 'Home Office' },
] as const;

/**
 * A catalog item with no room tags is usable in every room and should remain
 * visible under each room filter.
 */
export function matchesRoomFilter(
  itemRoomTypes: readonly string[] | null | undefined,
  selectedRoomType: string | null,
): boolean {
  return (
    selectedRoomType === null ||
    !itemRoomTypes ||
    itemRoomTypes.length === 0 ||
    itemRoomTypes.includes(selectedRoomType)
  );
}