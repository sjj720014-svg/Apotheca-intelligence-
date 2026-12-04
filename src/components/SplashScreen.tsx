import { useEffect, useState } from 'react';
import { APP_VERSION } from '../utils/appVersion.ts';
import { MolecularALogo } from './MolecularALogo.tsx';

interface SplashScreenProps {
  ready: boolean;
  initError?: string | null;
  developerAttribution?: string;
  onDismiss: () => void;
}

/**
 * Official APOTHECA INTELLIGENCE Launch Sequence.
 * Deep Navy (#101B2D) backdrop, animated Molecular A, staggered APOTHECA /
 * INTELLIGENCE / Tagline reveal, configurable developer attribution, and
 * strict maximum timeout so startup never stalls.
 */
export function SplashScreen({
  ready,
  initError,
  developerAttribution,
  onDismiss,
}: SplashScreenProps) {
  const [minElapsed, setMinElapsed] = useState(false);
  const [leaving, setLeaving] = useState(false);

  const envAttribution =
    (import.meta.env.VITE_DEVELOPER_ATTRIBUTION as string | undefined)?.trim() || '';
  const attributionText = developerAttribution?.trim() || envAttribution;

  useEffect(() => {
    const minTimer = window.setTimeout(() => setMinElapsed(true), 850);
    // Hard upper bound guarantees the workspace is never blocked indefinitely
    const maxTimer = window.setTimeout(() => {
      setLeaving(true);
      window.setTimeout(onDismiss, 220);
    }, 1850);

    return () => {
      window.clearTimeout(minTimer);
      window.clearTimeout(maxTimer);
    };
  }, [onDismiss]);

  useEffect(() => {
    if (ready && minElapsed && !leaving) {
      setLeaving(true);
      const exitTimer = window.setTimeout(onDismiss, 220);
      return () => window.clearTimeout(exitTimer);
    }
  }, [ready, minElapsed, leaving, onDismiss]);

  const skipNow = () => {
    if (leaving) return;
    setLeaving(true);
    window.setTimeout(onDismiss, 160);
  };

  return (
    <div
      role="status"
      aria-label="Launching Apotheca Intelligence"
      onClick={skipNow}
      className={`fixed inset-0 z-[100] flex cursor-pointer flex-col items-center justify-between bg-[#101B2D] px-6 py-10 text-[#F5F7FA] transition-opacity duration-200 pt-safe pb-safe ${
        leaving ? 'pointer-events-none opacity-0' : 'opacity-100'
      }`}
    >
      <div className="h-6" aria-hidden="true" />

      <div className="flex flex-col items-center text-center">
        <div className="animate-apotheca-enter">
          <MolecularALogo size={104} variant="app-icon" presentation="dark" animated />
        </div>

        <h1 className="animate-apotheca-splash-wordmark mt-6 font-display text-3xl font-extrabold tracking-[0.14em] text-[#F5F7FA] sm:text-4xl">
          APOTHECA
        </h1>

        <div className="animate-apotheca-splash-descriptor mt-1.5 font-display text-xs font-bold tracking-[0.34em] text-[#247BFA] sm:text-sm">
          INTELLIGENCE
        </div>

        <p className="animate-apotheca-splash-tagline mt-4 max-w-sm text-sm font-medium text-[#AAB5C4]">
          Intelligence Across Every Science.
        </p>

        {initError ? (
          <p className="mt-5 max-w-xs text-xs text-[#F5C84C]">
            Continuing offline-ready startup ({initError})
          </p>
        ) : (
          <div className="mt-7 h-1 w-32 overflow-hidden rounded-full bg-[#1B2C47]">
            <div className="h-full w-2/3 animate-pulse rounded-full bg-[#247BFA]" />
          </div>
        )}
      </div>

      <div className="flex flex-col items-center gap-1 text-center">
        {attributionText ? (
          <span className="text-xs font-medium text-[#AAB5C4]">{attributionText}</span>
        ) : (
          <span className="text-xs font-medium text-[#AAB5C4]">Apotheca Intelligence Platform</span>
        )}
        <span className="font-mono text-[11px] tabular-nums text-[#6C7D96]">
          Version {APP_VERSION} · Tap anywhere to continue
        </span>
      </div>
    </div>
  );
}
