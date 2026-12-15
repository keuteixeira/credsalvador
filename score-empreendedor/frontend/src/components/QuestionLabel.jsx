// Shared question heading: label + optional help line. Rendered as a <legend>
// inside fieldsets and a <label> for single inputs.
export function labelClass(small) {
  return `block ${small ? "text-[15px]" : "text-base"} font-medium leading-6 text-ink`;
}

export function Help({ id, children }) {
  if (!children) return null;
  return (
    <span id={id} className="block whitespace-pre-line text-[13px] leading-[18px] text-ink-secondary">
      {children}
    </span>
  );
}
