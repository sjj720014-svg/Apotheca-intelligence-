import { useState } from 'react';
import { Download, Smartphone, X } from 'lucide-react';
import { usePWAInstall } from '../utils/pwa.ts';

export function PWAInstallButton({ compact = false }: { compact?: boolean }) {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  if (isInstalled) return null;

  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={install}
        className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg bg-[#20B78A] font-semibold text-white transition-colors hover:bg-[#199973] ${
          compact ? 'min-h-[34px] px-2.5 py-1 text-xs' : 'min-h-[40px] px-4 py-2 text-xs'
        }`}
      >
        <Download className="h-3.5 w-3.5" />
        <span>Install App</span>
      </button>
    );
  }

  if (isIOS) {
    return (
      <>
        <button
          type="button"
          onClick={() => setShowIOSGuide(true)}
          className="inline-flex min-h-[34px] items-center gap-1.5 whitespace-nowrap rounded-lg border border-[#DCE3ED] bg-white px-2.5 py-1 text-xs font-medium text-[#101B2D] hover:border-[#247BFA] dark:border-[#233552] dark:bg-[#15233A] dark:text-[#F5F7FA]"
        >
          <Smartphone className="h-3.5 w-3.5 text-[#247BFA]" />
          <span>Install</span>
        </button>

        {showIOSGuide && (
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Install Apotheca Intelligence on iOS"
            onClick={() => setShowIOSGuide(false)}
            className="fixed inset-0 z-50 flex items-center justify-center bg-[#101B2D]/70 p-4 backdrop-blur-sm"
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-sm rounded-2xl border border-[#DCE3ED] bg-white p-6 shadow-2xl dark:border-[#233552] dark:bg-[#15233A]"
            >
              <div className="flex items-center justify-between">
                <h3 className="font-display text-base font-bold text-[#101B2D] dark:text-[#F5F7FA]">
                  Install on iPhone or iPad
                </h3>
                <button
                  type="button"
                  onClick={() => setShowIOSGuide(false)}
                  aria-label="Close"
                  className="rounded-lg p-1 text-[#4B5B73] dark:text-[#AAB5C4]"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <ol className="mt-3 space-y-2 text-xs leading-relaxed text-[#4B5B73] dark:text-[#AAB5C4]">
                <li>1. Tap the Share button in the Safari toolbar.</li>
                <li>2. Scroll down and select Add to Home Screen.</li>
                <li>3. Launch Apotheca Intelligence as a full-screen standalone app.</li>
              </ol>
            </div>
          </div>
        )}
      </>
    );
  }

  return null;
}
