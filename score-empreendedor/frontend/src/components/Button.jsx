// Material-style pill buttons from the CredSalvador prototype: "primary"
// (filled navy), "secondary" (text), "tonal" (rose container), "outlined"
// (add-another rows) and "danger" (closing a request).
export default function Button({ children, variant = "primary", className = "", ...props }) {
  const base =
    "inline-flex min-h-[48px] items-center justify-center gap-2 rounded-full text-[15px] font-medium tracking-[.1px] transition-colors disabled:cursor-not-allowed";
  const variants = {
    primary:
      "bg-accent px-6 text-on-accent hover:bg-accent-dark hover:shadow disabled:bg-surface-hover disabled:text-ink-muted disabled:shadow-none",
    secondary: "bg-transparent px-4 text-accent hover:bg-accent-container/60 disabled:text-ink-muted",
    tonal: "bg-rose-container px-5 text-on-rose-container hover:bg-rose-container-hover",
    outlined: "border border-outline bg-transparent px-5 text-accent hover:bg-accent-container/60",
    danger: "bg-error px-6 text-white hover:bg-[#93000a]",
  };
  return (
    <button type="button" className={`${base} ${variants[variant]} ${className}`} {...props}>
      {children}
    </button>
  );
}
