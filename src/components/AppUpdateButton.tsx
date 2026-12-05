import { RefreshCw } from 'lucide-react';
import {
  applyAppUpdateNow,
  checkForAppUpdatesNow,
  type AppAutoUpdateState,
  useAppAutoUpdate,
} from '../utils/pwa.ts';

interface AppUpdateButtonProps {
  compact?: boolean;
  headerStyle?: boolean;
  onCheckComplete?: (state: AppAutoUpdateState) => void;
}

export function AppUpdateButton({
  compact = false,
  headerStyle = false,
  onCheckComplete,
}: AppUpdateButtonProps) {
  const autoUpdate = useAppAutoUpdate();

  const handleClick = async () => {
    if (autoUpdate.updateReadyToReload) {
      await applyAppUpdateNow();
      return;
    }
    const nextState = await checkForAppUpdatesNow(true);
    onCheckComplete?.(nextState);
  };

  const label = autoUpdate.updateReadyToReload
    ? 'Update Now'
    : autoUpdate.checking
      ? 'Checking...'
      : 'Update';

  const baseClass = autoUpdate.updateReadyToReload
    ? 'border-[#20B78A] bg-[#20B78A] text-white shadow-[0_2px_10px_rgba(32,183,138,0.28)] hover:bg-[#199973]'
    : headerStyle
      ? 'border-[#DCE3ED] bg-[#F5F7FA] text-[#101B2D] hover:border-[#247BFA] hover:text-[#247BFA] dark:border-[#233552] dark:bg-[#101B2D] dark:text-[#F5F7FA] dark:hover:border-[#39C6E8]'
      : 'border-[#DCE3ED] bg-white text-[#101B2D] hover:border-[#247BFA] dark:border-[#233552] dark:bg-[#15233A] dark:text-[#F5F7FA]';

  const sizeClass = headerStyle
    ? 'min-h-[36px] rounded-full px-2.5 py-1.5 text-[11px] sm:min-h-[38px] sm:px-3.5 sm:text-xs'
    : compact
      ? 'min-h-[34px] rounded-lg px-2.5 py-1 text-xs'
      : 'min-h-[40px] rounded-xl px-3 py-1.5 text-xs';

  return (
    <button
      type="button"
      onClick={() => void handleClick()}
      disabled={autoUpdate.checking}
      aria-label={
        autoUpdate.updateReadyToReload
          ? 'Apply available Apotheca Intelligence update'
          : 'Check for Apotheca Intelligence updates'
      }
      title={
        autoUpdate.updateReadyToReload
          ? 'New build ready — click to apply update now'
          : 'Check for latest Apotheca Intelligence update'
      }
      className={`relative inline-flex shrink-0 items-center justify-center gap-1.5 whitespace-nowrap border font-semibold transition-colors disabled:opacity-60 ${sizeClass} ${baseClass}`}
    >
      <RefreshCw
        className={`h-3.5 w-3.5 shrink-0 ${autoUpdate.checking ? 'animate-spin' : ''} ${
          autoUpdate.updateReadyToReload ? 'text-white' : 'text-[#20B78A]'
        }`}
      />
      <span>{label}</span>
      {autoUpdate.updateReadyToReload && (
        <span
          aria-hidden="true"
          className="h-1.5 w-1.5 rounded-full bg-white animate-pulse"
        />
      )}
    </button>
  );
}
