import * as Progress from "@radix-ui/react-progress";

// A meter (ratio against a limit) per the dataviz skill: fill in the rose
// hue, track a lighter step of the same ramp ("same-ramp track").
export default function ProgressHeader({ stepIndex, totalSteps, label }) {
  const percent = Math.round(((stepIndex + 1) / totalSteps) * 100);
  return (
    <div className="flex flex-col gap-2 px-5 py-3 sm:px-8">
      <div className="flex justify-between gap-4 text-[13px] leading-[18px]">
        <span className="text-ink-secondary">
          Etapa {stepIndex + 1} de {totalSteps}
        </span>
        <span className="text-right font-medium text-rose">{label}</span>
      </div>
      <Progress.Root
        value={percent}
        aria-label="Progresso da solicitação"
        className="h-1 overflow-hidden rounded-full"
        style={{ backgroundColor: "var(--rose-container)" }}
      >
        <Progress.Indicator
          className="rounded-full"
          style={{
            backgroundColor: "var(--rose)",
            width: `${percent}%`,
            height: "100%",
            transition: "width 300ms ease",
          }}
        />
      </Progress.Root>
    </div>
  );
}
