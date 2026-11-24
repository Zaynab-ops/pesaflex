import { LogoMark } from './Logo';

export function MaintenanceScreen({ message, supportEmail }: { message: string; supportEmail: string }) {
  return (
    <div className="grid min-h-screen place-items-center bg-forest p-6 text-center text-white">
      <div className="max-w-md">
        <LogoMark size={72} className="mx-auto mb-6 rounded-[20px] ring-1 ring-white/15" />
        <h1 className="font-display text-3xl font-extrabold">Back shortly</h1>
        <p className="mt-3 text-white/75">{message}</p>
        <p className="mt-6 text-sm text-white/50">Your plan and records are safe. Questions: <a className="underline" href={`mailto:${supportEmail}`}>{supportEmail}</a></p>
        <button className="btn mt-8 bg-white text-forest hover:bg-mint" onClick={() => window.location.reload()}>Try again</button>
      </div>
    </div>
  );
}
