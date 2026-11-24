/** PesaFlex mark: dark green tile, white piggy bank, gold coin dropping into the slot. */
export function LogoMark({ size = 40, className = '' }: { size?: number; className?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 128 128" className={className} aria-hidden="true" focusable="false">
      <rect width="128" height="128" rx="30" fill="#0F3D2E" />
      <g transform="translate(64 30)">
        <circle r="15" fill="#E3A82B" />
        <circle r="10.5" fill="none" stroke="#0F3D2E" strokeOpacity=".35" strokeWidth="2" />
        <path d="M-3.5 -6 v12 M-3.5 0 l6 -6 M-1.5 -1.5 l5.5 7.5" stroke="#0F3D2E" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" fill="none" />
      </g>
      <path d="M55 51 h3 M64 52 v3 M70 51 h3" stroke="#E3A82B" strokeWidth="2.4" strokeLinecap="round" opacity=".7" />
      <g fill="#fff">
        <path d="M28 82c0-15 13.5-25 33-25 13 0 22 4 27.5 10.5l6.5-1.2c1.6-.3 3 .9 3 2.5v8.7c0 1.2-.8 2.2-2 2.5l-4.4 1.1c-2 5.7-6 10.4-11.4 13.5V104c0 1.7-1.3 3-3 3h-6c-1.7 0-3-1.3-3-3v-4.6c-2.2.3-4.4.5-6.7.5-2.3 0-4.6-.2-6.7-.5V104c0 1.7-1.3 3-3 3h-6c-1.7 0-3-1.3-3-3v-8.4C32.4 92 28 87.4 28 82z" />
        <path d="M70.5 58.5l5.5-9.5c.7-1.2 2.4-1.2 3 0l3.6 11.6z" />
      </g>
      <path d="M27.8 78.5c-4.6.2-7.8-2.4-7.8-6 0-2.4 1.6-4.2 3.6-4.2" fill="none" stroke="#fff" strokeWidth="3.2" strokeLinecap="round" />
      <rect x="53" y="61.5" width="17" height="3.4" rx="1.7" fill="#0F3D2E" />
      <circle cx="81" cy="72" r="2.6" fill="#0F3D2E" />
      <circle cx="95.2" cy="72.2" r="1.1" fill="#0F3D2E" />
    </svg>
  );
}

export function Logo({ tone = 'light' }: { tone?: 'light' | 'dark' }) {
  return (
    <span className="inline-flex items-center gap-2.5">
      <LogoMark size={36} className={tone === 'light' ? 'ring-1 ring-white/15 rounded-[10px]' : ''} />
      <span className={`font-display text-[22px] font-extrabold tracking-tight ${tone === 'light' ? 'text-white' : 'text-forest'}`}>
        Pesa<span className="text-coin">Flex</span>
      </span>
    </span>
  );
}
