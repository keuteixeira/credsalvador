import { fieldError, isFieldSatisfied, isFieldVisible, resolveField } from "../scoring/fields.js";
import { IconAlert } from "./Icons.jsx";
import { Help } from "./QuestionLabel.jsx";
import RadioQuestion from "./RadioQuestion.jsx";
import CheckboxQuestion from "./CheckboxQuestion.jsx";
import TextQuestion from "./TextQuestion.jsx";
import FileQuestion from "./FileQuestion.jsx";
import DateQuestion from "./DateQuestion.jsx";
import ListQuestion from "./ListQuestion.jsx";
import TotalQuestion from "./TotalQuestion.jsx";
import NoticeCard from "./NoticeCard.jsx";
import CnpjQuestion from "./CnpjQuestion.jsx";
import StatementUpload from "./StatementUpload.jsx";
import InstagramQuestion from "./InstagramQuestion.jsx";

const BY_TYPE = {
  "single-select": RadioQuestion,
  "multi-select": CheckboxQuestion,
  text: TextQuestion,
  file: FileQuestion,
  date: DateQuestion,
  list: ListQuestion,
  total: TotalQuestion,
  cnpj: CnpjQuestion,
  statement: StatementUpload,
  instagram: InstagramQuestion,
  // "data" fields (the CNPJ lookup result) are filled by another component
  // and have no input of their own.
};

// On wider screens a step is a two-column grid: "half" fields sit side by
// side, everything else spans the row.
const span = (item) => (item.width === "half" ? "sm:col-span-1" : "sm:col-span-2");

// After the applicant tries to advance with this step incomplete (`showErrors`), every field that
// still blocks gets a red outline and a message, whatever kind of input it is. `data-missing`
// lets the screen scroll to the first one.
function MissingMessage({ field, answers }) {
  const message = fieldError(field, answers[field.id], answers) ?? "Responda esta pergunta para continuar.";
  return (
    <p role="alert" className="m-0 mt-2 flex items-start gap-1.5 text-[13px] font-medium leading-[18px] text-error">
      <IconAlert className="mt-px shrink-0" />
      <span>{message}</span>
    </p>
  );
}

function FieldView({ field: baseField, answers, setAnswer, small, showErrors }) {
  if (!isFieldVisible(baseField, answers)) return null;
  const field = resolveField(baseField, answers);
  const Component = BY_TYPE[field.type];
  if (!Component) return null;
  // Follow-ups under a ticked checkbox (C3) are ordinary fields of their own.
  const renderFollowUps = (option) =>
    option.followUps.map((followUp) => (
      <FieldView
        key={followUp.id}
        field={followUp}
        answers={answers}
        setAnswer={setAnswer}
        small
        showErrors={showErrors}
      />
    ));
  const missing = showErrors && !isFieldSatisfied(field, answers);
  return (
    <div
      className={`${span(field)} ${missing ? "rounded-option outline outline-2 outline-offset-4 outline-error" : ""}`}
      data-missing={missing || undefined}
    >
      <Component
        field={field}
        value={answers[field.id]}
        onChange={(v) => setAnswer(field.id, v)}
        answers={answers}
        setAnswer={setAnswer}
        small={small}
        renderFollowUps={renderFollowUps}
      />
      {missing && <MissingMessage field={field} answers={answers} />}
    </div>
  );
}

// Renders one step item: a field, a blocking notice, or a group of follow-up
// fields in a tinted panel (shown only when the item's condition holds).
export default function Question({ item, answers, setAnswer, onAction, showErrors = false }) {
  if (item.type === "notice") {
    if (item.showIf && !item.showIf(answers)) return null;
    return <NoticeCard notice={item} onAction={onAction} />;
  }
  if (item.type !== "group")
    return <FieldView field={item} answers={answers} setAnswer={setAnswer} showErrors={showErrors} />;
  if (item.showIf && !item.showIf(answers)) return null;
  return (
    <div className="grid grid-cols-1 gap-4 rounded-card bg-surface-container p-4 sm:col-span-2 sm:grid-cols-2 sm:gap-x-6 sm:p-6">
      {item.help && (
        <div className="sm:col-span-2">
          <Help>{item.help}</Help>
        </div>
      )}
      {item.fields.map((field) => (
        <FieldView
          key={field.id}
          field={field}
          answers={answers}
          setAnswer={setAnswer}
          small
          showErrors={showErrors}
        />
      ))}
    </div>
  );
}
