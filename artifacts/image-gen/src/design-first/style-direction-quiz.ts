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

function roomIllustration(
  palette: readonly [string, string, string],
  detail: string,
  index: number,
): string {
  const [wall, textile, accent] = palette;
  const floor = index % 2 === 0 ? '#c7aa84' : '#b99670';
  const architecture = [
    `<path d="M0 15H180M12 15V105M168 15V105" stroke="#9a8b72" stroke-opacity=".24" stroke-width="2"/><path d="M0 19H180" stroke="#fff" stroke-opacity=".45" stroke-width="3"/>`,
    `<path d="M0 12L90 27L180 12M0 18L90 32L180 18" fill="none" stroke="#9a8062" stroke-opacity=".26" stroke-width="2"/>`,
    `<path d="M10 12V98M170 12V98M10 12H170M10 96H170" fill="none" stroke="#fff" stroke-opacity=".28" stroke-width="3"/><path d="M17 20H86V78H17Z" fill="none" stroke="#9b8b70" stroke-opacity=".24"/>`,
    `<path d="M0 13H180M0 18H180" stroke="#fff" stroke-opacity=".3" stroke-width="2"/>`,
    `<path d="M0 12H180M8 12V100M172 12V100M8 99H172" fill="none" stroke="#7e6957" stroke-opacity=".27" stroke-width="2"/><path d="M14 18H166V94H14Z" fill="none" stroke="#fff" stroke-opacity=".24"/>`,
  ][index % 5];
  const window = index % 3 === 0
    ? `<rect x="22" y="17" width="63" height="58" rx="2" fill="#f5edda"/><rect x="27" y="22" width="53" height="48" fill="#a9c0b7"/><path d="M27 54 Q50 32 80 52V70H27Z" fill="#d9e4d5"/><path d="M53 22V70M27 46H80" stroke="#f5edda" stroke-width="3"/>`
    : `<rect x="23" y="18" width="59" height="58" rx="29" fill="#eee4cf"/><rect x="29" y="24" width="47" height="46" rx="23" fill="#b2c3bb"/><path d="M29 53 Q48 39 76 52V70H29Z" fill="#e2d6b7"/><path d="M52 24V70" stroke="#eee4cf" stroke-width="3"/>`;
  const art = index % 2 === 0
    ? `<rect x="120" y="26" width="29" height="38" rx="1" fill="#f1e5ce"/><path d="M125 57 Q132 34 144 39 Q142 52 125 57Z" fill="${accent}"/><path d="M126 58L143 35" stroke="#657157" stroke-width="1.4"/>`
    : `<rect x="119" y="27" width="31" height="36" fill="#c9b08d"/><rect x="123" y="31" width="23" height="28" fill="#ede3cd"/><circle cx="135" cy="40" r="6" fill="${accent}"/><path d="M125 55L134 45L145 55" fill="none" stroke="#788067" stroke-width="2"/>`;
  const sofaShape = [
    `<rect x="33" y="82" width="103" height="24" rx="3" fill="${textile}"/><rect x="39" y="69" width="44" height="25" rx="3" fill="${textile}"/><rect x="87" y="69" width="42" height="25" rx="3" fill="${textile}"/><rect x="45" y="73" width="28" height="16" rx="2" fill="${accent}"/><path d="M43 106V115M127 106V115" stroke="#624d3a" stroke-width="3"/>`,
    `<path d="M34 84Q34 74 46 73H124Q136 75 136 86V107H31V89Q31 85 34 84Z" fill="${textile}"/><rect x="29" y="86" width="109" height="21" rx="6" fill="${textile}"/><rect x="38" y="76" width="35" height="20" rx="8" fill="${accent}"/><rect x="77" y="76" width="48" height="20" rx="8" fill="${textile}"/><path d="M39 107V115M128 107V115" stroke="#624d3a" stroke-width="3"/>`,
    `<rect x="33" y="84" width="103" height="22" rx="11" fill="${textile}"/><rect x="38" y="72" width="42" height="23" rx="12" fill="${textile}"/><rect x="88" y="72" width="42" height="23" rx="12" fill="${textile}"/><path d="M43 106V114M127 106V114" stroke="#624d3a" stroke-width="2"/>`,
    `<path d="M33 81H136V107H33Z" fill="${textile}"/><path d="M38 69H81V94H38ZM87 69H131V94H87Z" fill="${textile}"/><path d="M51 71V92M61 71V92M99 71V92M110 71V92" stroke="${accent}" stroke-opacity=".66" stroke-width="2"/><path d="M43 107V115M127 107V115" stroke="#624d3a" stroke-width="3"/>`,
    `<rect x="30" y="81" width="108" height="26" rx="8" fill="${textile}"/><rect x="36" y="68" width="96" height="28" rx="10" fill="${textile}"/><rect x="42" y="73" width="26" height="17" rx="8" fill="${accent}"/><rect x="72" y="73" width="25" height="17" rx="8" fill="${textile}"/><rect x="101" y="73" width="24" height="17" rx="8" fill="${textile}"/><path d="M40 107V115M128 107V115" stroke="#624d3a" stroke-width="3"/>`,
  ][index % 5];
  const plant = index % 2 === 0
    ? `<path d="M157 91Q147 63 161 47M158 83Q174 64 171 55M156 72Q143 64 144 55M157 65Q165 50 163 43" fill="none" stroke="#69775b" stroke-width="3" stroke-linecap="round"/><path d="M153 90H169L166 105H156Z" fill="#b98262"/>`
    : `<path d="M158 92Q149 75 157 57M159 81Q171 73 172 62M157 70Q148 62 150 52M158 62Q165 49 164 43" fill="none" stroke="#667355" stroke-width="3" stroke-linecap="round"/><path d="M153 91H169L166 105H156Z" fill="#d1b28a"/>`;
  const decor = [
    `<circle cx="99" cy="55" r="5" fill="#c89456"/><path d="M99 60V76" stroke="#6c5d48" stroke-width="1.5"/>`,
    `<path d="M99 47L105 59H93Z" fill="#d7b66e"/><path d="M99 59V77" stroke="#73604a" stroke-width="1.5"/>`,
    `<path d="M92 60Q99 44 106 60Z" fill="#e5d6b4"/><path d="M99 60V77" stroke="#73604a" stroke-width="1.5"/>`,
    `<circle cx="99" cy="54" r="7" fill="#e2c98d"/><path d="M99 61V77" stroke="#73604a" stroke-width="1.5"/>`,
  ][index % 4];
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 180 128">
    <defs><linearGradient id="light" x1="0" y1="0" x2="1" y2="1"><stop stop-color="${wall}"/><stop offset="1" stop-color="#e7d9c0"/></linearGradient><linearGradient id="shade" x1="0" y1="0" x2="0" y2="1"><stop stop-color="#fff" stop-opacity=".28"/><stop offset="1" stop-color="#6a5140" stop-opacity=".05"/></linearGradient></defs>
    <title>${detail}</title>
    <rect width="180" height="128" fill="url(#light)"/><path d="M0 0H180V12H0Z" fill="#ffffff" opacity=".2"/>${architecture}<rect y="105" width="180" height="23" fill="${floor}"/><path d="M0 108H180M20 105L12 128M71 105L67 128M129 105L135 128" stroke="#9a7959" stroke-opacity=".3"/>
    ${window}<path d="M15 105L82 73L161 105Z" fill="#ffffff" opacity=".13"/>
    ${art}<rect x="18" y="98" width="145" height="5" rx="2" fill="#d0b998"/>
    <ellipse cx="88" cy="107" rx="55" ry="9" fill="${accent}" opacity=".48"/><ellipse cx="88" cy="106" rx="48" ry="6" fill="#e8d8bc" opacity=".5"/>
    ${sofaShape}${decor}${plant}
    <rect width="180" height="128" fill="url(#shade)"/>
    <path d="M0 0H180V128H0Z" fill="none" stroke="#fff" stroke-opacity=".22" stroke-width="3"/>
  </svg>`;
  return `data:image/svg+xml;charset=UTF-8,${encodeURIComponent(svg)}`;
}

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

export const MOCK_STYLE_DIRECTIONS: readonly StyleDirectionCard[] = rawDirections.map((card, index) => ({
  ...card,
  image: roomIllustration(card.palette, card.roomDetail, index),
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