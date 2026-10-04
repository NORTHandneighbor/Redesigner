export type StyleDirectionCard = {
  id: string;
  label: string;
  image: string;
  palette: readonly [string, string, string];
  roomDetail: string;
};

export type StyleDirectionInterpretation = {
  name: string;
  influences: string[];
};

export type StyleDirectionResolver = (
  cards: readonly StyleDirectionCard[],
  variation: number,
) => StyleDirectionInterpretation;

// Existing local sample interiors, cropped for this review-only quiz.
// These are reference placeholders, not fetched imagery or customer render results.
const quizImageBase = `${import.meta.env.BASE_URL.replace(/\/?$/, '/')}images/north-neighbor-studio/style-quiz/`;

const rawDirections: Omit<StyleDirectionCard, 'image'>[] = [
  { id: 'modern-farmhouse', label: 'Modern farmhouse', palette: ['#d7cab0', '#a99a7e', '#6f795f'], roomDetail: 'easy-going shapes, timeworn wood, and clean-lined comfort' },
  { id: 'warm-organic', label: 'Warm + organic', palette: ['#dfd1b5', '#c5a884', '#aa785c'], roomDetail: 'natural textures, soft curves, and sun-warmed neutrals' },
  { id: 'transitional', label: 'Transitional', palette: ['#ddd4c4', '#aca391', '#78816d'], roomDetail: 'classic forms, quiet pattern, and a fresh, balanced finish' },
  { id: 'modern', label: 'Modern', palette: ['#d9d7cf', '#918e82', '#ba9871'], roomDetail: 'crisp silhouettes, edited details, and thoughtful contrast' },
  { id: 'traditional', label: 'Traditional', palette: ['#d8c9ad', '#8c7762', '#9a5f4d'], roomDetail: 'graceful proportions, collected details, and lasting materials' },
  { id: 'coastal', label: 'Coastal', palette: ['#dce1d6', '#a8b7b4', '#809b9c'], roomDetail: 'soft sea-glass notes, airy linen, and an easy sense of light' },
  { id: 'california-casual', label: 'California casual', palette: ['#e4d5ba', '#c5a17c', '#89917d'], roomDetail: 'laid-back layering, pale woods, and relaxed indoor-outdoor ease' },
  { id: 'rustic-natural', label: 'Rustic / natural', palette: ['#c9b69b', '#98795d', '#71806b'], roomDetail: 'honest materials, grounded color, and the beauty of a little patina' },
  { id: 'minimal', label: 'Minimal', palette: ['#e5dfd0', '#bdb6a9', '#899084'], roomDetail: 'open breathing room, quiet shapes, and only what earns its place' },
  { id: 'moody-layered', label: 'Moody / layered', palette: ['#918d7d', '#635f52', '#b28a66'], roomDetail: 'deeper tones, tactile layers, and intimate pools of warm light' },
];

export const MOCK_STYLE_DIRECTIONS: readonly StyleDirectionCard[] = rawDirections.map((card) => ({
  ...card,
  image: `${quizImageBase}${card.id}.webp`,
}));

const directionNames = [
  ['Warmly gathered', 'A softer kind of statement', 'Easy, with a little soul'],
  ['A natural welcome', 'Quietly collected', 'Room to exhale'],
  ['Classic, with a lighter touch', 'Thoughtfully balanced', 'Familiar in a fresh way'],
  ['A little more considered', 'Modern ease', 'Clean lines, softer edges'],
  ['A home with history', 'Grace in the details', 'Tradition, made personal'],
  ['Light at the edges', 'A slower, sunlit pace', 'Airy and at ease'],
  ['Laid-back and lived in', 'Sun-washed simplicity', 'Casual, never unfinished'],
  ['Grounded and elemental', 'Natural character', 'Made to feel lived in'],
  ['A little more breathing room', 'Less, but warmer', 'Calm by design'],
  ['A softer evening mood', 'Depth with a warm edge', 'Layered, not formal'],
];

export function resolveMockedStyleInterpretation(
  cards: readonly StyleDirectionCard[],
  variation = 0,
): StyleDirectionInterpretation {
  const influences = cards.map((card) => card.label);
  const score = cards.reduce((total, card, index) => {
    const originalIndex = MOCK_STYLE_DIRECTIONS.findIndex((item) => item.id === card.id);
    return total + Math.max(originalIndex, 0) + index;
  }, 0);
  const primary = cards[score % cards.length];
  const names = directionNames[Math.max(MOCK_STYLE_DIRECTIONS.findIndex((card) => card.id === primary.id), 0)];
  return { name: names[Math.abs(variation) % names.length], influences };
}