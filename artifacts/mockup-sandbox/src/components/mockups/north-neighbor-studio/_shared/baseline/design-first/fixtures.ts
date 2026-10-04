export const MOCK_LABEL = 'Mocked products and sample prices for layout review. Not catalog availability, live pricing or exact sizing.';
export const DEMO_PHOTO = 'customer/design-preview/uploaded-space-reference.webp';
export const CONCEPT_PHOTO = 'customer/design-preview/design-concept.jpg';

export const ROOM_TYPES = [
  ['living-room', 'Living room'], ['bedroom', 'Bedroom'], ['dining-room', 'Dining room'],
  ['home-office', 'Home office'], ['entryway', 'Entryway'],
] as const;
export const HELP = [
  'Better layout', 'New furniture', 'Rug', 'Lighting', 'Storage',
  'Window treatments', 'Decor', 'Color / paint direction',
  'Use what I already have better', 'Built-ins / millwork', 'Pull the whole space together',
] as const;
export const KEEP = ['Keep most of the room', 'Keep a few pieces', 'Start fresh'] as const;
export const STYLES = ['Warm + organic', 'Modern', 'Transitional', 'Traditional', 'Not sure — help me decide'] as const;
export const FEELS = ['Cozy + inviting', 'Light + airy', 'Warm + relaxed', 'Moody + layered', 'Clean + calm'] as const;

export type Intake = {
  photoUrl: string | null; photoName: string; roomType: string;
  width: string; length: string; height: string;
  help: string[]; keep: string; keepNote: string; style: string;
};
export const EMPTY_INTAKE: Intake = {
  photoUrl: null, photoName: '', roomType: 'living-room', width: '', length: '', height: '',
  help: ['Better layout', 'Rug', 'Lighting'], keep: 'Keep a few pieces', keepNote: '', style: 'Warm + organic',
};

export { MOCK_CATALOG, SOFA_OPTIONS, OTHER_PRODUCTS, type MockProduct } from '../../catalog';

export const REASONS = [
  ['Scale', 'Check each selected size against the room before confirming fit.'],
  ['Circulation', 'Keep the main walkway open; actual clearances still need checking.'],
  ['Balance', 'Heavy seating on one wall, storage opposite.'],
  ['Anchoring', 'The rug and sofa define one conversation zone.'],
] as const;