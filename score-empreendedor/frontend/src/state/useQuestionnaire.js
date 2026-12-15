import { useMemo, useReducer } from "react";
import { FIELDS, isFieldSatisfied } from "../scoring/fields.js";
import { INTAKE_SECTIONS, applyComputed } from "../scoring/intake.js";
import { newDraftId } from "./draft.js";

// One step per section of the CredSalvador request (A–C), as in the canvas.
// `items` is what the screen renders (fields and groups of fields); `fields` is
// the flat list used for completeness and the review screen.
export function buildSteps() {
  return INTAKE_SECTIONS.map((section) => ({
    key: section.key,
    label: section.label,
    intro: section.intro,
    items: section.items,
    fields: FIELDS.filter((f) => f.section === section.key),
  }));
}

function reducer(state, action) {
  switch (action.type) {
    case "SET_ANSWER": {
      // Computed answers (the loan total, B3) follow the ones they're made of.
      // A function value is an update of the current answer (uploads finish
      // out of order, so they must not overwrite each other).
      const value =
        typeof action.value === "function" ? action.value(state.answers[action.fieldId]) : action.value;
      const answers = { ...state.answers, [action.fieldId]: value };
      if (value === undefined) delete answers[action.fieldId];
      return { ...state, answers: applyComputed(answers) };
    }
    case "NEXT":
      return { ...state, stepIndex: Math.min(state.stepIndex + 1, action.maxIndex) };
    case "BACK":
      return { ...state, stepIndex: Math.max(state.stepIndex - 1, 0) };
    case "GO_TO":
      return { ...state, stepIndex: action.stepIndex };
    case "RESET":
      return { stepIndex: 0, answers: {}, draftId: newDraftId() };
    default:
      return state;
  }
}

export function useQuestionnaire() {
  const steps = useMemo(buildSteps, []);
  const [state, dispatch] = useReducer(reducer, null, () => ({ stepIndex: 0, answers: {}, draftId: newDraftId() }));

  const currentStep = steps[state.stepIndex];
  const isLastStep = state.stepIndex === steps.length - 1;
  // Hidden fields never block; optional ones only block with an invalid value.
  const isStepComplete = currentStep.fields.every((f) => isFieldSatisfied(f, state.answers));

  return {
    steps,
    currentStep,
    stepIndex: state.stepIndex,
    answers: state.answers,
    draftId: state.draftId,
    isLastStep,
    isStepComplete,
    setAnswer: (fieldId, value) => dispatch({ type: "SET_ANSWER", fieldId, value }),
    next: () => dispatch({ type: "NEXT", maxIndex: steps.length - 1 }),
    back: () => dispatch({ type: "BACK" }),
    goTo: (stepIndex) => dispatch({ type: "GO_TO", stepIndex }),
    reset: () => dispatch({ type: "RESET" }),
  };
}
