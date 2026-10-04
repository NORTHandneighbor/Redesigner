import type { Intake } from './fixtures';

type RoomPlanDirectionSectionProps = {
  intake: Intake;
  asset: (path: string) => string;
};

const EXAMPLE_INFLUENCES = ['Warm + organic', 'Transitional', 'Modern farmhouse'];

export function RoomPlanDirectionSection({ intake, asset }: RoomPlanDirectionSectionProps) {
  const isDemoPhoto = intake.photoName === 'Demo photo (sample room)';
  const photoSrc = intake.photoUrl && !isDemoPhoto
    ? intake.photoUrl
    : asset('customer/design-preview/uploaded-space-reference.webp');

  const selectedStyle = intake.style || 'Warm + organic';
  const influences = [
    selectedStyle,
    ...EXAMPLE_INFLUENCES.filter((style) => style !== selectedStyle).slice(0, 2),
  ];
  const keptItems = [
    ...(intake.keepNote.trim() ? [intake.keepNote.trim()] : intake.keep !== 'Start fresh' ? ['Existing walnut cabinet'] : []),
    'Architecture, windows and flooring',
  ];

  return (
    <section className="df-plan-direction" data-testid="section-room-plan-direction" aria-labelledby="df-plan-title">
      <h1 className="df-plan-title" id="df-plan-title">Your North + Neighbor plan</h1>
      <p className="df-plan-support">Here’s the direction we’d take for your space.</p>

      <div className="df-plan-content" data-testid="text-plan-choices">
        <div className="df-plan-style">
          <h2 className="df-h2">Your style direction</h2>
          <p className="df-plan-influences">{influences.join(' · ')}</p>
          <p className="df-plan-description">
            Warm, relaxed and layered — with natural materials, cleaner lines and just enough character.
          </p>
        </div>

        <img
          className="df-photo df-plan-photo"
          src={photoSrc}
          alt="Your original room photo"
          data-testid="img-plan-room"
        />

        <div className="df-plan-lists">
          <section className="df-plan-list" aria-labelledby="df-change-heading">
            <h2 className="df-h2" id="df-change-heading">What we’d change</h2>
            <ul>
              <li>Rework the seating layout</li>
              <li>Anchor the room with a larger rug</li>
              <li>Add warmer lighting</li>
              <li>Balance the TV wall with storage</li>
            </ul>
          </section>
          <section className="df-plan-list" aria-labelledby="df-keep-heading">
            <h2 className="df-h2" id="df-keep-heading">What we’re keeping</h2>
            <ul>
              {keptItems.map((item, index) => <li key={`${item}-${index}`}>{item}</li>)}
            </ul>
          </section>
        </div>
      </div>

      <section className="df-card df-plan-layout" aria-labelledby="df-layout">
        <h2 className="df-h2" id="df-layout">The layout</h2>
        <p data-testid="text-layout">
          Create one clear conversation area while keeping the main walkway open.
          Use the rug to anchor the seating and balance the opposite wall with storage.
        </p>
      </section>
    </section>
  );
}