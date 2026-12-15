/**
 * Shared track+fill markup for a "ratio against a limit" meter, used by the
 * analyst view's score and DimensionBars. Plain divs (not Radix's Progress)
 * because the callers put their own ARIA role (meter / img) on the wrapper;
 * ProgressHeader stays on Radix, as a real progressbar.
 */
export default function MeterTrack({ percent, fillColor, trackColor, height = "10px" }) {
  return (
    <div
      className="w-full overflow-hidden rounded-full"
      style={{ backgroundColor: trackColor, height }}
    >
      <div
        style={{
          backgroundColor: fillColor,
          width: `${percent}%`,
          height: "100%",
          transition: "width 300ms ease",
        }}
      />
    </div>
  );
}
