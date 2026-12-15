import MeterTrack from "./MeterTrack.jsx";

/**
 * Magnitude comparison across the score's dimensions (0–100): one hue,
 * horizontal because the PT-BR labels are long. Every bar is labelled with
 * its value, so it doubles as its own table view. A dimension with no data
 * shows "sem dados" instead of an empty bar.
 */
export default function DimensionBars({ dimensions, emptyLabel = "sem dados" }) {
  return (
    <div className="flex flex-col gap-3">
      {dimensions.map((d) => (
        <div key={d.key}>
          <div className="mb-1 flex justify-between text-sm text-ink-secondary">
            <span>{d.label}</span>
            <span className="font-medium text-ink">{d.score ?? emptyLabel}</span>
          </div>
          <div role="img" aria-label={d.score === null ? `${d.label}: ${emptyLabel}` : `${d.label}: ${d.score} de 100`}>
            <MeterTrack percent={d.score ?? 0} fillColor="var(--accent)" trackColor="var(--accent-container)" />
          </div>
        </div>
      ))}
    </div>
  );
}
