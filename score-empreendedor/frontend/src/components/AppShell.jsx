// Frame from the CredSalvador request prototype: brand header, optional
// progress block, content, and the action bar. On phones the action bar stays
// pinned to the bottom of the screen; from the sm breakpoint up the layout
// widens and the action bar sits at the end of the content.
export default function AppShell({ progress, footer, children, wide = false }) {
  const width = wide ? "max-w-5xl" : "max-w-3xl";
  return (
    <div className="flex min-h-screen flex-col bg-page">
      <header className="shrink-0 border-b border-border bg-surface">
        <div className={`mx-auto flex h-16 ${width} items-center justify-between pl-5 pr-4 sm:px-8`}>
          <img src="/credsalvador.webp" alt="CredSalvador" className="brand-logo block h-[26px] w-auto" />
          <span className="text-right text-xs text-ink-secondary sm:text-sm">Prefeitura de Salvador</span>
        </div>
      </header>
      {progress && (
        <div className="shrink-0 border-b border-border bg-surface">
          <div className={`mx-auto ${width}`}>{progress}</div>
        </div>
      )}
      <main className={`mx-auto w-full ${width} flex-1`}>{children}</main>
      {footer && (
        <div className="sticky bottom-0 border-t border-border bg-surface sm:static sm:border-t-0 sm:bg-transparent">
          <div className={`mx-auto flex ${width} items-center justify-end gap-2 px-5 pb-4 pt-3 sm:px-8 sm:pb-12 sm:pt-0`}>
            {footer}
          </div>
        </div>
      )}
    </div>
  );
}
