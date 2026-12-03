import { useId } from 'react';
import { MolecularASymbol } from './MolecularALogo.tsx';

export type ConnectLogoVariant = 'icon' | 'horizontal' | 'stacked' | 'notification-icon';
export type ConnectPresentation = 'dark' | 'light' | 'monochrome' | 'auto';

interface ConnectSymbolProps {
  size?: number;
  variant?: 'icon' | 'notification-icon';
  presentation?: ConnectPresentation;
  className?: string;
}

/**
 * Apotheca Connect Emblem — Precision geometric speech bubble housing
 * a three-node molecular relay with Cyan (#39C6E8), Electric Blue (#247BFA),
 * and Emerald Green (#20B78A) scientific connection geometry.
 */
export function ConnectSymbol({
  size = 32,
  variant = 'icon',
  presentation = 'auto',
  className = '',
}: ConnectSymbolProps) {
  const uid = useId().replace(/:/g, '');
  const bgId = `connect_bg_${uid}`;
  const cyanGradId = `connect_cyan_${uid}`;
  const blueGradId = `connect_blue_${uid}`;

  const isMono = presentation === 'monochrome' || variant === 'notification-icon';
  const isLight = presentation === 'light';
  const isAuto = presentation === 'auto';

  if (variant === 'notification-icon') {
    // High-contrast clean silhouette optimized for 24x24 Android status bar & small notification badges
    return (
      <svg
        xmlns="http://www.w3.org/2000/svg"
        viewBox="0 0 24 24"
        width={size}
        height={size}
        role="img"
        aria-label="Apotheca Connect Notification Icon"
        className={`shrink-0 select-none ${
          isMono ? '' : 'text-[#101B2D] dark:text-[#F5F7FA]'
        } ${className}`}
      >
        <path
          d="M12 3C6.9 3 3 6.55 3 11.1c0 2.02.8 3.86 2.13 5.25l-.9 3.65a.65.65 0 0 0 .87.77l3.7-1.45c1.02.35 2.09.53 3.2.53 5.1 0 9-3.55 9-8.1S17.1 3 12 3Zm-4.2 9.45a1.55 1.55 0 1 1 0-3.1 1.55 1.55 0 0 1 0 3.1Zm4.2-2.7a1.75 1.75 0 1 1 0-3.5 1.75 1.75 0 0 1 0 3.5Zm4.2 2.7a1.55 1.55 0 1 1 0-3.1 1.55 1.55 0 0 1 0 3.1Z"
          fill="currentColor"
        />
      </svg>
    );
  }

  const bubbleStroke = isMono
    ? 'currentColor'
    : isLight
      ? '#101B2D'
      : `url(#${cyanGradId})`;

  const bubbleFill = isMono
    ? 'none'
    : isLight
      ? '#FFFFFF'
      : isAuto
        ? 'currentColor'
        : `url(#${bgId})`;

  const nodeHousing = isMono ? 'none' : isLight ? '#F5F7FA' : '#101B2D';

  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 128 128"
      width={size}
      height={size}
      role="img"
      aria-label="Apotheca Connect Emblem"
      className={`shrink-0 select-none ${
        isAuto ? 'text-[#101B2D] dark:text-[#15233A]' : ''
      } ${className}`}
    >
      <defs>
        <linearGradient id={bgId} x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#162742" />
          <stop offset="100%" stopColor="#101B2D" />
        </linearGradient>
        <linearGradient id={cyanGradId} x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#39C6E8" />
          <stop offset="100%" stopColor="#247BFA" />
        </linearGradient>
        <linearGradient id={blueGradId} x1="0%" y1="100%" x2="100%" y2="0%">
          <stop offset="0%" stopColor="#247BFA" />
          <stop offset="100%" stopColor="#39C6E8" />
        </linearGradient>
      </defs>

      {/* Deep Navy / Adaptive App Tile Container */}
      {!isMono && (
        <rect
          x="6"
          y="6"
          width="116"
          height="116"
          rx="28"
          fill={isLight ? '#F5F7FA' : `url(#${bgId})`}
          stroke={isLight ? '#DCE3ED' : '#233552'}
          strokeWidth="2.5"
        />
      )}

      {/* Geometric Molecular Speech Bubble */}
      <path
        d="M64 23C40.8 23 23 39.2 23 59.8c0 9.4 3.8 18 10.1 24.4l-4.4 16.5a2.6 2.6 0 0 0 3.4 3.1l16.3-6.5c4.9 1.6 10.2 2.4 15.6 2.4 23.2 0 41-16.2 41-36.8S87.2 23 64 23Z"
        fill={isAuto ? '#101B2D' : bubbleFill}
        stroke={bubbleStroke}
        strokeWidth={isMono ? '7.5' : '4.5'}
        strokeLinejoin="round"
      />

      {/* Molecular Bonds Inside Speech Bubble (echoing Molecular A crossbar + apex) */}
      <line
        x1="44"
        y1="68"
        x2="64"
        y2="45"
        stroke={isMono ? 'currentColor' : `url(#${blueGradId})`}
        strokeWidth="5.5"
        strokeLinecap="round"
      />
      <line
        x1="64"
        y1="45"
        x2="84"
        y2="68"
        stroke={isMono ? 'currentColor' : '#39C6E8'}
        strokeWidth="5.5"
        strokeLinecap="round"
      />
      <line
        x1="44"
        y1="68"
        x2="84"
        y2="68"
        stroke={isMono ? 'currentColor' : isLight ? '#247BFA' : '#AAB5C4'}
        strokeOpacity={isMono ? 1 : 0.7}
        strokeWidth="3.5"
        strokeDasharray="4 4"
        strokeLinecap="round"
      />

      {/* Left Molecule Node */}
      <circle
        cx="44"
        cy="68"
        r="7.5"
        fill={nodeHousing}
        stroke={isMono ? 'currentColor' : '#247BFA'}
        strokeWidth="4.5"
      />
      {/* Right Molecule Node */}
      <circle
        cx="84"
        cy="68"
        r="7.5"
        fill={nodeHousing}
        stroke={isMono ? 'currentColor' : '#39C6E8'}
        strokeWidth="4.5"
      />
      {/* Apex Active Discovery Signal Node */}
      <circle
        cx="64"
        cy="45"
        r="9"
        fill={isMono ? 'currentColor' : '#20B78A'}
        stroke={isMono ? 'none' : '#F5F7FA'}
        strokeWidth="2.5"
      />
    </svg>
  );
}

interface ConnectLogoProps {
  variant?: ConnectLogoVariant;
  presentation?: ConnectPresentation;
  size?: number;
  showTagline?: boolean;
  showParentLink?: boolean;
  className?: string;
}

export function ConnectLogo({
  variant = 'horizontal',
  presentation = 'auto',
  size = 36,
  showTagline = false,
  showParentLink = false,
  className = '',
}: ConnectLogoProps) {
  if (variant === 'icon' || variant === 'notification-icon') {
    return (
      <ConnectSymbol
        size={size}
        variant={variant}
        presentation={presentation}
        className={className}
      />
    );
  }

  const primaryTextClass =
    presentation === 'light'
      ? 'text-[#101B2D]'
      : presentation === 'dark'
        ? 'text-[#F5F7FA]'
        : presentation === 'monochrome'
          ? 'text-current'
          : 'text-[#101B2D] dark:text-[#F5F7FA]';

  const accentTextClass =
    presentation === 'monochrome' ? 'text-current opacity-80' : 'text-[#39C6E8]';

  const mutedTextClass =
    presentation === 'light'
      ? 'text-[#4B5B73]'
      : presentation === 'dark'
        ? 'text-[#AAB5C4]'
        : presentation === 'monochrome'
          ? 'text-current opacity-70'
          : 'text-[#4B5B73] dark:text-[#AAB5C4]';

  if (variant === 'stacked') {
    return (
      <div className={`inline-flex flex-col items-center text-center ${className}`}>
        <ConnectSymbol size={size} presentation={presentation} />
        <div className="mt-2.5 flex items-baseline gap-1.5 font-display tracking-tight">
          <span className={`text-base font-bold ${primaryTextClass}`}>APOTHECA</span>
          <span className={`text-base font-bold ${accentTextClass}`}>CONNECT</span>
        </div>
        {showTagline && (
          <div className={`mt-0.5 text-[11px] font-medium ${mutedTextClass}`}>
            Stay Connected to Discovery.
          </div>
        )}
      </div>
    );
  }

  return (
    <div className={`inline-flex items-center gap-3 ${className}`}>
      <ConnectSymbol size={size} presentation={presentation} />
      <div className="min-w-0">
        <div className="flex flex-wrap items-baseline gap-1.5 font-display tracking-tight leading-none">
          <span className={`text-sm font-bold sm:text-base ${primaryTextClass}`}>APOTHECA</span>
          <span className={`text-sm font-bold sm:text-base ${accentTextClass}`}>CONNECT</span>
        </div>
        {showTagline && (
          <div className={`mt-1 text-[11px] font-medium ${mutedTextClass}`}>
            Stay Connected to Discovery.
          </div>
        )}
        {showParentLink && (
          <div className={`mt-1 inline-flex items-center gap-1 text-[10px] ${mutedTextClass}`}>
            <MolecularASymbol size={12} variant="compact" presentation={presentation} />
            <span>Part of Apotheca Intelligence</span>
          </div>
        )}
      </div>
    </div>
  );
}
