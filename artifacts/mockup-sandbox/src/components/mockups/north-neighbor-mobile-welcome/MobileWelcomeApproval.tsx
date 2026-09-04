import { useState } from "react";

/**
 * Approval-only presentation of the supplied North + Neighbor mobile welcome
 * artwork. The image is intentionally the sole visible layer so its editorial
 * composition can be reviewed without a re-created approximation competing
 * with it.
 */
export function MobileWelcomeApproval() {
  const [announcement, setAnnouncement] = useState("");

  return (
    <main className="nn-welcome-approval">
      <style>{`
        .nn-welcome-approval {
          position: relative;
          width: 100%;
          height: 100dvh;
          min-height: 100dvh;
          overflow: hidden;
          background: #17110d;
          display: grid;
          place-items: center;
        }

        .nn-welcome-approval__art {
          display: block;
          width: 100%;
          height: 100%;
          object-fit: contain;
          object-position: center;
        }

        .nn-welcome-approval__hotspot {
          position: absolute;
          z-index: 2;
          appearance: none;
          border: 0;
          padding: 0;
          margin: 0;
          background: transparent;
          cursor: pointer;
          color: transparent;
          font: inherit;
          outline: none;
        }

        .nn-welcome-approval__hotspot--start {
          left: 10.5%;
          right: 10.5%;
          top: 82.6%;
          height: 6.7%;
        }

        .nn-welcome-approval__hotspot--browse {
          left: 27%;
          right: 27%;
          top: 89.8%;
          height: 4.4%;
        }

        .nn-welcome-approval__hotspot:focus-visible {
          outline: 2px solid rgba(235, 218, 193, 0.9);
          outline-offset: 4px;
          border-radius: 5px;
        }

        .nn-welcome-approval__status {
          position: absolute;
          width: 1px;
          height: 1px;
          padding: 0;
          margin: -1px;
          overflow: hidden;
          clip: rect(0, 0, 0, 0);
          white-space: nowrap;
          border: 0;
        }

        @media (min-aspect-ratio: 9/16) {
          .nn-welcome-approval__art {
            width: auto;
            max-width: 100%;
          }
        }

        @media (prefers-reduced-motion: reduce) {
          .nn-welcome-approval__art {
            scroll-behavior: auto;
          }
        }
      `}</style>

      <img
        className="nn-welcome-approval__art"
        src="/__mockup/images/north-neighbor-mobile-welcome-reference.png"
        alt="North and Neighbor welcome screen: a warm living room at dusk with built-in shelves, a fireplace, and the invitation to design a home that feels like you."
      />

      <button
        className="nn-welcome-approval__hotspot nn-welcome-approval__hotspot--start"
        type="button"
        aria-label="Get started designing your home"
        onClick={() => setAnnouncement("Get started selected")}
      />
      <button
        className="nn-welcome-approval__hotspot nn-welcome-approval__hotspot--browse"
        type="button"
        aria-label="Browse spaces"
        onClick={() => setAnnouncement("Browse spaces selected")}
      />
      <span className="nn-welcome-approval__status" role="status" aria-live="polite">
        {announcement}
      </span>
    </main>
  );
}