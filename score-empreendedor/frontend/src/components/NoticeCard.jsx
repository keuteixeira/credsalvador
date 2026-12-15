import Button from "./Button.jsx";
import { IconAlert } from "./Icons.jsx";

// Blocking message inside a step (C1 = Não): the request can't go on, and the
// action closes it.
export default function NoticeCard({ notice, onAction }) {
  return (
    <div role="alert" className="flex flex-col gap-3 rounded-card bg-error-container p-4 text-on-error-container sm:col-span-2 sm:p-6">
      <div className="flex items-start gap-2.5">
        <IconAlert width="22" height="22" className="mt-px shrink-0 text-error" />
        <strong className="text-base font-medium leading-[22px]">{notice.title}</strong>
      </div>
      <p className="m-0 text-sm leading-5">{notice.text}</p>
      {notice.action === "close" && onAction && (
        <Button variant="danger" className="self-start" onClick={() => onAction("close")}>
          Encerrar solicitação
        </Button>
      )}
    </div>
  );
}
