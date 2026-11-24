/** @type {import('tailwindcss').Config} */
// Colours are CSS variables (see index.css) so the admin portal can switch to dark mode.
// In light mode every value equals the original PesaFlex palette, so the student app is unchanged.
const v = (name) => `rgb(var(--${name}) / <alpha-value>)`;
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  darkMode: 'class',
  theme: {
    extend: {
      colors: {
        forest: { DEFAULT: '#0F3D2E', 900: '#0A2B20', 700: '#164D3A' },
        leaf: { DEFAULT: v('leaf'), 600: '#196746', 100: v('leaf-100') },
        mint: v('mint'),
        paper: v('paper'),
        surface: v('surface'),
        sunken: v('sunken'),
        heading: v('heading'),
        primary: { DEFAULT: v('primary'), hover: v('primary-hover'), fg: v('primary-fg') },
        sidebar: v('sidebar'),
        appbar: v('appbar'),
        ink: { DEFAULT: v('ink'), soft: v('ink-soft'), faint: v('ink-faint') },
        coin: { DEFAULT: '#E3A82B', soft: v('coin-soft'), ink: v('coin-ink') },
        overspend: { DEFAULT: v('overspend'), soft: v('overspend-soft') },
        slate: { DEFAULT: v('slate'), soft: v('slate-soft') },
        line: v('line'),
      },
      fontFamily: {
        display: ['"Bricolage Grotesque Variable"', '"Bricolage Grotesque"', 'system-ui', 'sans-serif'],
        sans: ['Figtree', 'system-ui', 'sans-serif'],
        mono: ['"DM Mono"', 'ui-monospace', 'monospace'],
      },
      borderRadius: { card: '18px' },
      boxShadow: {
        card: '0 1px 0 rgba(15,61,46,.06), 0 8px 24px -16px rgba(15,61,46,.25)',
        pop: '0 12px 40px -12px rgba(6,24,18,.35)',
      },
      keyframes: {
        rise: { from: { opacity: '0', transform: 'translateY(6px)' }, to: { opacity: '1', transform: 'none' } },
        slidein: { from: { transform: 'translateX(100%)' }, to: { transform: 'none' } },
      },
      animation: { rise: 'rise .35s ease-out both', slidein: 'slidein .25s ease-out both' },
    },
  },
  plugins: [],
};
