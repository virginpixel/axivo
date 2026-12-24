import type { Config } from "tailwindcss";
import plugin from "tailwindcss/plugin";

/**
 * Design system tokens per SDS Document 03.
 * Brand colors are configurable at runtime through Settings; the CSS variables
 * below are overridden by the branding service so brand changes propagate
 * across the whole application without rebuilds.
 */
const config: Config = {
  darkMode: ["class"],
  content: ["./src/**/*.{ts,tsx}"],
  theme: {
    container: {
      center: true,
      padding: "1rem",
      screens: { "2xl": "1400px" },
    },
    extend: {
      colors: {
        border: "hsl(var(--border))",
        input: "hsl(var(--input))",
        ring: "hsl(var(--ring))",
        background: "hsl(var(--background))",
        foreground: "hsl(var(--foreground))",
        primary: {
          DEFAULT: "hsl(var(--primary))",
          foreground: "hsl(var(--primary-foreground))",
        },
        // Text in the accent: links and accent icons. A shade of its own, so a
        // link on a dark card and a filled button can both stay readable.
        link: "hsl(var(--link))",
        // Red as text (errors, required marks, loops, removals). Its own shade
        // for the same reason as link: filled red buttons need the darker one.
        danger: "hsl(var(--danger))",
        secondary: {
          DEFAULT: "hsl(var(--secondary))",
          foreground: "hsl(var(--secondary-foreground))",
        },
        destructive: {
          DEFAULT: "hsl(var(--destructive))",
          foreground: "hsl(var(--destructive-foreground))",
        },
        success: {
          DEFAULT: "hsl(var(--success))",
          foreground: "hsl(var(--success-foreground))",
        },
        warning: {
          DEFAULT: "hsl(var(--warning))",
          foreground: "hsl(var(--warning-foreground))",
        },
        info: {
          DEFAULT: "hsl(var(--info))",
          foreground: "hsl(var(--info-foreground))",
        },
        muted: {
          DEFAULT: "hsl(var(--muted))",
          foreground: "hsl(var(--muted-foreground))",
        },
        accent: {
          DEFAULT: "hsl(var(--accent))",
          foreground: "hsl(var(--accent-foreground))",
        },
        card: {
          DEFAULT: "hsl(var(--card))",
          foreground: "hsl(var(--card-foreground))",
        },
        // The navigation rail: its own tokens, so a customer's brand color
        // override never has to carry the shell.
        rail: {
          DEFAULT: "hsl(var(--rail))",
          foreground: "hsl(var(--rail-foreground))",
          muted: "hsl(var(--rail-muted))",
          border: "hsl(var(--rail-border))",
          active: "hsl(var(--rail-active))",
        },
        popover: {
          DEFAULT: "hsl(var(--popover))",
          foreground: "hsl(var(--popover-foreground))",
        },
      },
      // As text these take a darker shade than as a fill (see globals.css).
      textColor: {
        success: { DEFAULT: "hsl(var(--success-ink))", foreground: "hsl(var(--success-foreground))" },
        warning: { DEFAULT: "hsl(var(--warning-ink))", foreground: "hsl(var(--warning-foreground))" },
        info: { DEFAULT: "hsl(var(--info-ink))", foreground: "hsl(var(--info-foreground))" },
      },
      borderRadius: {
        lg: "var(--radius)",
        md: "calc(var(--radius) - 2px)",
        sm: "calc(var(--radius) - 3px)",
      },
      fontFamily: {
        // Figtree for the interface and, bold, for titles ("display" is the
        // title role, same family); mono for the register. Self-hosted in
        // app/layout.tsx.
        sans: ["var(--font-sans)", "ui-sans-serif", "system-ui", "sans-serif"],
        display: ["var(--font-sans)", "ui-sans-serif", "system-ui", "sans-serif"],
        mono: ["var(--font-mono)", "ui-monospace", "SFMono-Regular", "monospace"],
      },
      fontSize: {
        // Deliberate scale; the interface stays between "micro" and "title".
        micro: ["0.6875rem", { lineHeight: "1rem", letterSpacing: "0.04em" }],
        xs: ["0.75rem", { lineHeight: "1.125rem" }],
        sm: ["0.8125rem", { lineHeight: "1.25rem" }],
        base: ["0.875rem", { lineHeight: "1.375rem" }],
        lg: ["1rem", { lineHeight: "1.5rem" }],
        xl: ["1.125rem", { lineHeight: "1.5rem" }],
        "2xl": ["1.375rem", { lineHeight: "1.75rem" }],
        "3xl": ["1.75rem", { lineHeight: "2.125rem" }],
      },
      boxShadow: {
        // Structure comes from hairlines, not drop shadows. These are for
        // things that genuinely float above the page.
        sm: "0 1px 2px 0 hsl(230 30% 12% / 0.04)",
        DEFAULT: "0 1px 2px 0 hsl(230 30% 12% / 0.05)",
        pop: "0 10px 30px -12px hsl(230 30% 12% / 0.22), 0 2px 6px -2px hsl(230 30% 12% / 0.08)",
        rail: "1px 0 0 0 hsl(230 30% 20%)",
      },
      keyframes: {
        "accordion-down": {
          from: { height: "0" },
          to: { height: "var(--radix-accordion-content-height)" },
        },
        "accordion-up": {
          from: { height: "var(--radix-accordion-content-height)" },
          to: { height: "0" },
        },
      },
      animation: {
        "accordion-down": "accordion-down 0.2s ease-out",
        "accordion-up": "accordion-up 0.2s ease-out",
      },
    },
  },
  plugins: [
    // Touch screens: "coarse:min-h-11". A variant, not a screen, because a
    // screen of this kind switches off every max-* variant.
    plugin(({ addVariant }) => addVariant("coarse", "@media (pointer: coarse)")),
  ],
};

export default config;
