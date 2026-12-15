// Inline stroke icons (the prototype uses no emoji). Decorative by default.
const base = {
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 2,
  strokeLinecap: "round",
  strokeLinejoin: "round",
  "aria-hidden": true,
};

export const IconBack = (p) => (
  <svg width="18" height="18" viewBox="0 0 24 24" {...base} {...p}><path d="M15 6l-6 6 6 6" /></svg>
);
export const IconEdit = (p) => (
  <svg width="18" height="18" viewBox="0 0 24 24" {...base} {...p}><path d="M4 20h4L19 9l-4-4L4 16z" /></svg>
);
export const IconUpload = (p) => (
  <svg width="18" height="18" viewBox="0 0 24 24" {...base} {...p}><path d="M12 16V4M7 9l5-5 5 5" /><path d="M4 16v3a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-3" /></svg>
);
export const IconFile = (p) => (
  <svg width="18" height="18" viewBox="0 0 24 24" {...base} {...p}><path d="M14 3H6a1 1 0 0 0-1 1v16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8z" /><path d="M14 3v5h5" /></svg>
);
export const IconCalendar = (p) => (
  <svg width="22" height="22" viewBox="0 0 24 24" {...base} {...p}><rect x="3" y="5" width="18" height="16" rx="2" /><path d="M3 10h18M8 3v4M16 3v4" /></svg>
);
export const IconClose = (p) => (
  <svg width="18" height="18" viewBox="0 0 24 24" {...base} {...p}><path d="M6 6l12 12M18 6L6 18" /></svg>
);
export const IconAlert = (p) => (
  <svg width="16" height="16" viewBox="0 0 24 24" {...base} strokeWidth={2.2} {...p}><circle cx="12" cy="12" r="10" /><path d="M12 7v6M12 17h.01" /></svg>
);
export const IconCheck = (p) => (
  <svg width="44" height="44" viewBox="0 0 24 24" {...base} strokeWidth={2.2} {...p}><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>
);
export const IconMoney = (p) => (
  <svg width="22" height="22" viewBox="0 0 24 24" {...base} {...p}><rect x="2" y="6" width="20" height="12" rx="2" /><circle cx="12" cy="12" r="2.5" /><path d="M6 12h.01M18 12h.01" /></svg>
);
export const IconTool = (p) => (
  <svg width="22" height="22" viewBox="0 0 24 24" {...base} {...p}><path d="M14.7 6.3a4 4 0 0 0-5.4 5.4L3 18l3 3 6.3-6.3a4 4 0 0 0 5.4-5.4l-2.5 2.5-2.4-.6-.6-2.4z" /></svg>
);
export const IconStore = (p) => (
  <svg width="22" height="22" viewBox="0 0 24 24" {...base} {...p}><path d="M3 9l1.5-5h15L21 9" /><path d="M4 9v11h16V9" /><path d="M3 9h18" /><path d="M9 20v-6h6v6" /></svg>
);
export const IconLock = (p) => (
  <svg width="20" height="20" viewBox="0 0 24 24" {...base} {...p}><rect x="4" y="10" width="16" height="11" rx="2" /><path d="M8 10V7a4 4 0 0 1 8 0v3" /></svg>
);
export const IconPlus = (p) => (
  <svg width="18" height="18" viewBox="0 0 24 24" {...base} {...p}><path d="M12 5v14M5 12h14" /></svg>
);
export const IconTrash = (p) => (
  <svg width="20" height="20" viewBox="0 0 24 24" {...base} {...p}><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3" /></svg>
);
export const IconPaperclip = (p) => (
  <svg width="18" height="18" viewBox="0 0 24 24" {...base} {...p}><path d="M21 11.5l-8.5 8.5a5 5 0 0 1-7-7L14 4.5a3.5 3.5 0 0 1 5 5L10.5 18a2 2 0 0 1-3-3L15 7.5" /></svg>
);
export const IconInfo = (p) => (
  <svg width="44" height="44" viewBox="0 0 24 24" {...base} {...p}><circle cx="12" cy="12" r="9" /><path d="M12 11v5M12 8h.01" /></svg>
);
