import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';

type Theme = 'light' | 'dark';
const KEY = 'pesaflex.admin.theme';
const Ctx = createContext<{ theme: Theme; toggle: () => void }>({ theme: 'light', toggle: () => {} });

function initial(): Theme {
  try {
    const saved = localStorage.getItem(KEY);
    if (saved === 'light' || saved === 'dark') return saved;
  } catch { /* storage blocked: fall back to the system preference */ }
  return window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

/** Light/dark theme for the admin portal only. The class is removed when leaving /admin. */
export function AdminThemeProvider({ children }: { children: ReactNode }) {
  const [theme, setTheme] = useState<Theme>(initial);
  useEffect(() => {
    const root = document.documentElement;
    root.classList.toggle('dark', theme === 'dark');
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', theme === 'dark' ? '#050E0B' : '#0F3D2E');
    try { localStorage.setItem(KEY, theme); } catch { /* not saved; still applied for this visit */ }
    return () => { root.classList.remove('dark'); document.querySelector('meta[name="theme-color"]')?.setAttribute('content', '#0F3D2E'); };
  }, [theme]);
  return <Ctx.Provider value={{ theme, toggle: () => setTheme((t) => (t === 'dark' ? 'light' : 'dark')) }}>{children}</Ctx.Provider>;
}
export const useTheme = () => useContext(Ctx);

/** Chart colours that read well on either background. */
export function useChartColors() {
  const { theme } = useTheme();
  const dark = theme === 'dark';
  return {
    grid: dark ? '#23362D' : '#DCE4DE',
    axis: dark ? '#7A8C83' : '#73827A',
    text: dark ? '#E2ECE6' : '#14201B',
    primary: dark ? '#3FBF86' : '#1F7A55',
    deep: dark ? '#A8E6C8' : '#0F3D2E',
    coin: '#E3A82B',
    red: dark ? '#F0745F' : '#C2412D',
    slate: dark ? '#96A8C0' : '#54657C',
    soft: dark ? '#173B2C' : '#D6EBDF',
    tooltipBg: dark ? '#0F1D17' : '#FFFFFF',
    series: dark
      ? ['#3FBF86', '#E3A82B', '#96A8C0', '#F0745F', '#A8E6C8', '#C9A0DC', '#6FC3D9']
      : ['#1F7A55', '#E3A82B', '#54657C', '#C2412D', '#0F3D2E', '#8E5BA8', '#2E86A0'],
  };
}
