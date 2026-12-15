import { useState } from "react";
import { submitRequest } from "./api.js";
import { DraftContext } from "./state/draft.js";
import { useQuestionnaire } from "./state/useQuestionnaire.js";
import WelcomeScreen from "./screens/WelcomeScreen.jsx";
import QuestionnaireScreen from "./screens/QuestionnaireScreen.jsx";
import ReviewScreen, { incompleteSteps } from "./screens/ReviewScreen.jsx";
import ConfirmationScreen from "./screens/ConfirmationScreen.jsx";
import FailureScreen from "./screens/FailureScreen.jsx";

const PHASES = {
  WELCOME: "welcome",
  QUESTIONNAIRE: "questionnaire",
  REVIEW: "review",
  CONFIRMATION: "confirmation",
  FAILURE: "failure",
};

export default function App() {
  const questionnaire = useQuestionnaire();
  return (
    <DraftContext.Provider value={questionnaire.draftId}>
      <Flow questionnaire={questionnaire} />
    </DraftContext.Provider>
  );
}

function Flow({ questionnaire }) {
  const [phase, setPhase] = useState(PHASES.WELCOME);
  const [fromReview, setFromReview] = useState(false);
  const [sending, setSending] = useState(false);
  const [preliminary, setPreliminary] = useState(null);

  // The request is sent from the review screen. Only a stored request shows
  // "Obrigado"; a failure keeps every answer and offers to try again (review
  // C5: the old screen said "Recebemos" even when nothing was saved).
  async function send() {
    setSending(true);
    try {
      const saved = await submitRequest({ answers: questionnaire.answers, draftId: questionnaire.draftId });
      setPreliminary(saved.score ?? null);
      setPhase(PHASES.CONFIRMATION);
    } catch {
      setPhase(PHASES.FAILURE);
    } finally {
      setSending(false);
      window.scrollTo(0, 0);
    }
  }

  function goToReview() {
    setFromReview(false);
    setPhase(PHASES.REVIEW);
    window.scrollTo(0, 0);
  }

  function restart() {
    questionnaire.reset();
    setFromReview(false);
    setPhase(PHASES.WELCOME);
    window.scrollTo(0, 0);
  }

  if (phase === PHASES.WELCOME) {
    return <WelcomeScreen onStart={() => setPhase(PHASES.QUESTIONNAIRE)} />;
  }

  if (phase === PHASES.QUESTIONNAIRE) {
    return (
      <QuestionnaireScreen
        questionnaire={questionnaire}
        fromReview={fromReview}
        onDone={goToReview}
        onExit={() => setPhase(PHASES.WELCOME)}
      />
    );
  }

  if (phase === PHASES.REVIEW) {
    return (
      <ReviewScreen
        steps={questionnaire.steps}
        answers={questionnaire.answers}
        sending={sending}
        onEdit={(stepIndex) => {
          questionnaire.goTo(stepIndex);
          setFromReview(true);
          setPhase(PHASES.QUESTIONNAIRE);
        }}
        onBack={() => {
          questionnaire.goTo(questionnaire.steps.length - 1);
          setPhase(PHASES.QUESTIONNAIRE);
        }}
        onConfirm={() => {
          // Belt and braces: the button is already disabled in this case.
          if (sending || incompleteSteps(questionnaire.steps, questionnaire.answers).length > 0) return;
          send();
        }}
      />
    );
  }

  if (phase === PHASES.FAILURE) {
    return (
      <FailureScreen
        sending={sending}
        onRetry={send}
        onBack={() => {
          setPhase(PHASES.REVIEW);
          window.scrollTo(0, 0);
        }}
      />
    );
  }

  return (
    <ConfirmationScreen answers={questionnaire.answers} score={preliminary} onRestart={restart} />
  );
}
