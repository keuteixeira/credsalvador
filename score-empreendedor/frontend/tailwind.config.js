/** @type {import('tailwindcss').Config} */
export default {
  content: ["./index.html", "./src/**/*.{js,jsx}"],
  theme: {
    extend: {
      colors: {
        ink: "var(--text-primary)",
        "ink-secondary": "var(--text-secondary)",
        "ink-muted": "var(--text-muted)",
        page: "var(--page-plane)",
        surface: "var(--surface-1)",
        "surface-container": "var(--surface-container)",
        "surface-hover": "var(--surface-hover)",
        border: "var(--border-hairline)",
        outline: "var(--outline)",
        "outline-variant": "var(--outline-variant)",
        error: "var(--error)",
        "error-container": "var(--error-container)",
        "on-error-container": "var(--on-error-container)",
        accent: "var(--accent)",
        "accent-dark": "var(--accent-dark)",
        "on-accent": "var(--on-accent)",
        "accent-container": "var(--accent-container)",
        "on-accent-container": "var(--on-accent-container)",
        rose: "var(--rose)",
        "rose-container": "var(--rose-container)",
        "rose-container-hover": "var(--rose-container-hover)",
        "on-rose-container": "var(--on-rose-container)",
      },
      borderRadius: {
        card: "16px",
        option: "12px",
        field: "4px",
      },
      fontFamily: {
        sans: ["Roboto", "system-ui", "-apple-system", "Segoe UI", "sans-serif"],
      },
    },
  },
  plugins: [],
};
