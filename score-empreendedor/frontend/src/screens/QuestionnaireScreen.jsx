import { useEffect, useState } from "react";
import { isFieldSatisfied } from "../scoring/fields.js";
import AppShell from "../components/AppShell.jsx";
import Button from "../components/Button.jsx";
import ProgressHeader from "../components/ProgressHeader.jsx";
import Question from "../components/Question.jsx";
import { IconAlert, IconBack } from "../components/Icons.jsx";

// `fromReview`: the applicant came here with "Editar" on the review screen, so
// "Salvar alterações" goes straight back there.
export default function QuestionnaireScreen({ questionnaire, fromReview, onDone, onExit }) {
  const { steps, currentStep, stepIndex, answers, isLastStep, isStepComplete, setAnswer, next, back } =
    questionnaire;

  // The button stays clickable: pressing it on an incomplete step marks what's missing in red
  // instead of doing nothing. The marks clear when the step changes.
  const [showErrors, setShowErrors] = useState(false);
  const missingCount = currentStep.fields.filter((f) => !isFieldSatisfied(f, answers)).length;

  useEffect(() => {
    window.scrollTo(0, 0);
    setShowErrors(false);
  }, [stepIndex]);

  function handleNext() {
    if (!isStepComplete) {
      setShowErrors(true);
      // After the red marks render, bring the first one into view.
      requestAnimationFrame(() => {
        const first = document.querySelector("[data-missing]");
        first?.scrollIntoView({ behavior: "smooth", block: "center" });
        first?.querySelector("input, textarea, select, button")?.focus({ preventScroll: true });
      });
      return;
    }
    if (fromReview || isLastStep) onDone();
    else next();
  }

  function handleBack() {
    if (fromReview) onDone();
    else if (stepIndex === 0) onExit();
    else back();
  }

  // The review screen is the last step of the count, as in the prototype.
  const totalSteps = steps.length + 1;

  return (
    <AppShell
      progress={<ProgressHeader stepIndex={stepIndex} totalSteps={totalSteps} label={currentStep.label} />}
      footer={
        <>
          <Button variant="secondary" className="-ml-4 mr-auto" onClick={handleBack}>
            <IconBack />
            Voltar
          </Button>
          <Button onClick={handleNext} aria-describedby={showErrors && !isStepComplete ? "missing-summary" : undefined}>
            {fromReview ? "Salvar alterações" : isLastStep ? "Revisar respostas" : "Seguinte"}
          </Button>
        </>
      }
    >
      <div className="grid grid-cols-1 gap-7 px-5 pb-8 pt-6 sm:grid-cols-2 sm:gap-x-8 sm:px-8 sm:pt-10">
        <div className="flex flex-col gap-1.5 sm:col-span-2">
          <h1 className="m-0 text-[26px] font-medium leading-8 text-accent">{currentStep.label}</h1>
          {currentStep.intro && (
            <p className="m-0 text-[15px] leading-[22px] text-ink-secondary">{currentStep.intro}</p>
          )}
        </div>
        {showErrors && !isStepComplete && (
          <p
            id="missing-summary"
            role="alert"
            className="m-0 flex items-start gap-2 rounded-card bg-error-container p-4 text-sm leading-5 text-on-error-container sm:col-span-2"
          >
            <IconAlert className="mt-px shrink-0 text-error" />
            <span>
              {missingCount === 1
                ? "Falta 1 resposta para continuar. Ela está marcada em vermelho."
                : `Faltam ${missingCount} respostas para continuar. Elas estão marcadas em vermelho.`}
            </span>
          </p>
        )}
        {currentStep.items.map((item) => (
          <Question
            key={item.id}
            item={item}
            answers={answers}
            setAnswer={setAnswer}
            showErrors={showErrors}
          />
        ))}
      </div>
    </AppShell>
  );
}
