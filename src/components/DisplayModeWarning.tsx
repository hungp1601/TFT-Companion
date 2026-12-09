import { useState } from "react";
import { IconClose } from "./icons";

export function DisplayModeWarning() {
  const [dismissed, setDismissed] = useState(false);

  if (dismissed) return null;

  return (
    <div
      style={{
        background: "var(--status-warn)",
        color: "var(--ink-on-badge)",
        padding: "6px 16px",
        fontSize: 12,
        display: "flex",
        justifyContent: "space-between",
        alignItems: "center",
        marginBottom: 8,
        borderRadius: 4,
      }}
      className="hex-hud-interactive"
    >
      <span>
        ⚠ HexForge overlay requires TFT to run in{" "}
        <strong>Borderless Windowed</strong> or{" "}
        <strong>Windowed</strong> mode.
        Exclusive Fullscreen is NOT supported.
      </span>
      <button
        onClick={() => setDismissed(true)}
        aria-label="Dismiss warning"
        title="Dismiss"
        style={{
          background: "var(--bg-scrim)",
          border: "none",
          color: "var(--text-primary)",
          borderRadius: 4,
          padding: "2px 6px",
          cursor: "pointer",
          display: "inline-flex",
          alignItems: "center",
        }}
      >
        <IconClose size={12} />
      </button>
    </div>
  );
}