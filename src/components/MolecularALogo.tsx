import { useId } from 'react';

export type MolecularALogoVariant =
  | 'app-icon'
  | 'mark'
  | 'horizontal'
  | 'stacked'
  | 'compact';

export type MolecularAPresentation = 'dark' | 'light' | 'monochrome' | 'auto';

interface MolecularALogoProps {
  size?: number;
  variant?: MolecularALogoVariant;
  presentation?: MolecularAPresentation;
  animated?: boolean;
  showTagline?: boolean;
  className?: string;
}

/**
 * The Molecular A — Official visual signature of APOTHECA INTELLIGENCE.
 * Preserves identical geometric proportions across flat vector, animated,
 * dark/light/monochrome, compact favicon, horizontal, and stacked lockups.
 */
export function MolecularASymbol({
  size = 36,
  variant = 'mark',
  presentation = 'auto',
  animated = false,
  className = '',
}: {
  size?: number;
  variant?: 'app-icon' | 'mark' | 'compact';
  presentation?: MolecularAPresentation;
  animated?: boolean;
  className?: string;
}) {
  const uid = useId().replace(/:/g, '');
  const bgId = `apotheca_bg_${uid}`;
  const sheenId = `apotheca_sheen_${uid}`;
  const blueId = `apotheca_blue_${uid}`;
  const lightStrutId = `apotheca_light_${uid}`;
  const navyStrutId = `apotheca_navy_${uid}`;
  const rimId = `apotheca_rim_${uid}`;

  const isCompact = variant === 'compact';
  const isMono = presentation === 'monochrome';
  const isLight = presentation === 'light';
  const isAuto = presentation === 'auto';

  // Color tokens anchored to the official Apotheca Intelligence palette
  const nodeHousingDark = '#101B2D';
  const nodeHousingLight = '#F5F7FA';

  const leftStrutStroke = isMono
    ? 'currentColor'
    : isLight
      ? `url(#${navyStrutId})`
      : `url(#${lightStrutId})`;

  const rightStrutStroke = isMono ? 'currentColor' : `url(#${blueId})`;

  const crossbarPrimaryStroke = isMono
    ? 'currentColor'
    : isLight
      ? '#101B2D'
      : '#F5F7FA';

  const nodeHousing = isMono
    ? 'transparent'
    : isLight
      ? nodeHousingLight
      : nodeHousingDark;

  const autoRingClass = isAuto
    ? 'stroke-[#247BFA]/30 dark:stroke-[#247BFA]/25'
    : '';

  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 512 512"
      width={size}
      height={size}
      role="img"
      aria-label="Apotheca Intelligence Molecular A Emblem"
      className={`shrink-0 select-none ${
        isAuto ? 'text-[#101B2D] dark:text-[#F5F7FA]' : ''
      } ${className}`}
    >
      <defs>
        <linearGradient id={bgId} x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#162640" />
          <stop offset="55%" stopColor="#101B2D" />
          <stop offset="100%" stopColor="#0A121E" />
        </linearGradient>
        <radialGradient id={sheenId} cx="30%" cy="22%" r="70%">
          <stop offset="0%" stopColor="#247BFA" stopOpacity="0.24" />
          <stop offset="65%" stopColor="#20B78A" stopOpacity="0.06" />
          <stop offset="100%" stopColor="#101B2D" stopOpacity="0" />
        </radialGradient>
        <linearGradient id={blueId} x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#5CA0FF" />
          <stop offset="52%" stopColor="#247BFA" />
          <stop offset="100%" stopColor="#1657C4" />
        </linearGradient>
        <linearGradient id={lightStrutId} x1="0%" y1="0%" x2="0%" y2="100%">
          <stop offset="0%" stopColor="#FFFFFF" />
          <stop offset="100%" stopColor="#CBD6E4" />
        </linearGradient>
        <linearGradient id={navyStrutId} x1="0%" y1="0%" x2="0%" y2="100%">
          <stop offset="0%" stopColor="#182A46" />
          <stop offset="100%" stopColor="#101B2D" />
        </linearGradient>
        <linearGradient id={rimId} x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#FFFFFF" stopOpacity="0.22" />
          <stop offset="50%" stopColor="#247BFA" stopOpacity="0.20" />
          <stop offset="100%" stopColor="#FFFFFF" stopOpacity="0.06" />
        </linearGradient>
      </defs>

      {variant === 'app-icon' && (
        <>
          <rect
            x="16"
            y="16"
            width="480"
            height="480"
            rx="112"
            fill={isMono ? 'none' : isLight ? '#F5F7FA' : `url(#${bgId})`}
            stroke={isMono ? 'currentColor' : isLight ? '#DCE3ED' : 'none'}
            strokeWidth={isMono || isLight ? 4 : 0}
          />
          {!isMono && !isLight && (
            <>
              <rect x="16" y="16" width="480" height="480" rx="112" fill={`url(#${sheenId})`} />
              <rect
                x="17"
                y="17"
                width="478"
                height="478"
                rx="111"
                fill="none"
                stroke={`url(#${rimId})`}
                strokeWidth="2.5"
              />
            </>
          )}
        </>
      )}

      {/* Orbital Reference Ring (omitted in compact small-size silhouette) */}
      {!isCompact && (
        <g
          style={{ transformOrigin: '256px 264px' }}
          className={animated ? 'animate-apotheca-orbit' : undefined}
        >
          <circle
            cx="256"
            cy="264"
            r="146"
            fill="none"
            stroke={isMono ? 'currentColor' : '#247BFA'}
            strokeOpacity={isMono ? 0.28 : isLight ? 0.25 : 0.2}
            strokeWidth="2.5"
            strokeDasharray="12 12"
            className={autoRingClass}
          />
        </g>
      )}

      {/* Primary Structural Bonds forming the Geometric Capital A */}
      <line
        x1="256"
        y1="126"
        x2="148"
        y2="372"
        stroke={isAuto && variant === 'mark' ? 'currentColor' : leftStrutStroke}
        strokeWidth={isCompact ? 34 : 26}
        strokeLinecap="round"
      />
      <line
        x1="256"
        y1="126"
        x2="364"
        y2="372"
        stroke={rightStrutStroke}
        strokeWidth={isCompact ? 34 : 26}
        strokeLinecap="round"
      />
      <line
        x1="188"
        y1="292"
        x2="324"
        y2="292"
        stroke={isAuto && variant === 'mark' ? 'currentColor' : crossbarPrimaryStroke}
        strokeWidth={isCompact ? 22 : 16}
        strokeLinecap="round"
      />
      {!isCompact && (
        <line
          x1="198"
          y1="308"
          x2="314"
          y2="308"
          stroke={isMono ? 'currentColor' : '#247BFA'}
          strokeOpacity={isMono ? 0.55 : 0.72}
          strokeWidth="6"
          strokeLinecap="round"
        />
      )}

      {/* Left Base Node */}
      <circle
        cx="148"
        cy="372"
        r={isCompact ? 26 : 24}
        fill={isAuto && variant === 'mark' ? 'var(--surface-canvas, #F5F7FA)' : isMono ? '#FFFFFF' : nodeHousing}
        fillOpacity={isMono ? 0 : 1}
        stroke={isMono ? 'currentColor' : isLight || (isAuto && variant === 'mark') ? 'currentColor' : '#F5F7FA'}
        strokeWidth={isCompact ? 7 : 5.5}
      />
      <circle
        cx="148"
        cy="372"
        r={isCompact ? 13 : 12}
        fill={isMono ? 'currentColor' : isLight || (isAuto && variant === 'mark') ? 'currentColor' : '#F5F7FA'}
      />

      {/* Right Base Node — Emerald Green (#20B78A) */}
      <circle
        cx="364"
        cy="372"
        r={isCompact ? 26 : 24}
        fill={isAuto && variant === 'mark' ? 'var(--surface-canvas, #F5F7FA)' : isMono ? 'none' : nodeHousing}
        stroke={isMono ? 'currentColor' : '#20B78A'}
        strokeWidth={isCompact ? 7 : 5.5}
      />
      <circle
        cx="364"
        cy="372"
        r={isCompact ? 13 : 12}
        fill={isMono ? 'currentColor' : '#20B78A'}
      />

      {/* Crossbar Junction Nodes (omitted in compact small-size silhouette) */}
      {!isCompact && (
        <>
          <circle
            cx="186"
            cy="294"
            r="13.5"
            fill={isAuto && variant === 'mark' ? 'var(--surface-canvas, #F5F7FA)' : isMono ? 'none' : nodeHousing}
            stroke={isMono ? 'currentColor' : '#AAB5C4'}
            strokeWidth="3.5"
          />
          <circle
            cx="186"
            cy="294"
            r="5.5"
            fill={isMono ? 'currentColor' : isLight ? '#101B2D' : '#F5F7FA'}
          />

          <circle
            cx="326"
            cy="294"
            r="13.5"
            fill={isAuto && variant === 'mark' ? 'var(--surface-canvas, #F5F7FA)' : isMono ? 'none' : nodeHousing}
            stroke={isMono ? 'currentColor' : '#247BFA'}
            strokeWidth="3.5"
          />
          <circle
            cx="326"
            cy="294"
            r="5.5"
            fill={isMono ? 'currentColor' : '#247BFA'}
          />
        </>
      )}

      {/* Central Intelligence Crossbar Node — Soft Gold (#F5C84C) */}
      <circle
        cx="256"
        cy="294"
        r={isCompact ? 19 : 18}
        fill={isAuto && variant === 'mark' ? 'var(--surface-canvas, #F5F7FA)' : isMono ? 'none' : nodeHousing}
        stroke={isMono ? 'currentColor' : '#F5C84C'}
        strokeWidth={isCompact ? 5.5 : 4.5}
      />
      <circle
        cx="256"
        cy="294"
        r={isCompact ? 9 : 8}
        fill={isMono ? 'currentColor' : '#F5C84C'}
      />

      {/* Apex Catalyst Node — Electric Blue (#247BFA) */}
      <g
        style={{ transformOrigin: '256px 126px' }}
        className={animated ? 'animate-apotheca-node' : undefined}
      >
        <circle
          cx="256"
          cy="126"
          r={isCompact ? 32 : 30}
          fill={isAuto && variant === 'mark' ? 'var(--surface-canvas, #F5F7FA)' : isMono ? 'none' : nodeHousing}
          stroke={isMono ? 'currentColor' : '#247BFA'}
          strokeWidth={isCompact ? 7 : 6}
        />
        <circle
          cx="256"
          cy="126"
          r={isCompact ? 18 : 17}
          fill={isMono ? 'currentColor' : '#247BFA'}
        />
        {!isMono && (
          <circle cx="250" cy="120" r="5" fill="#FFFFFF" fillOpacity="0.82" />
        )}
      </g>
    </svg>
  );
}

/**
 * Unified Molecular A Logo Lockup supporting:
 * - app-icon (rounded-square icon)
 * - mark (standalone Molecular A)
 * - compact (simplified small-size silhouette)
 * - horizontal (Primary horizontal lockup: Molecular A + APOTHECA / INTELLIGENCE)
 * - stacked (Secondary stacked lockup: Molecular A over APOTHECA / INTELLIGENCE)
 */
export function MolecularALogo({
  size = 36,
  variant = 'app-icon',
  presentation = 'auto',
  animated = false,
  showTagline = false,
  className = '',
}: MolecularALogoProps) {
  if (variant === 'app-icon' || variant === 'mark' || variant === 'compact') {
    return (
      <MolecularASymbol
        size={size}
        variant={variant}
        presentation={presentation}
        animated={animated}
        className={className}
      />
    );
  }

  const primaryTextClass =
    presentation === 'dark'
      ? 'text-[#F5F7FA]'
      : presentation === 'light'
        ? 'text-[#101B2D]'
        : presentation === 'monochrome'
          ? 'text-current'
          : 'text-[#101B2D] dark:text-[#F5F7FA]';

  const descriptorClass =
    presentation === 'monochrome'
      ? 'text-current opacity-75'
      : 'text-[#247BFA]';

  const taglineClass =
    presentation === 'dark'
      ? 'text-[#AAB5C4]'
      : presentation === 'light'
        ? 'text-[#4B5B73]'
        : presentation === 'monochrome'
          ? 'text-current opacity-70'
          : 'text-[#4B5B73] dark:text-[#AAB5C4]';

  const symbolVariant = presentation === 'dark' ? 'app-icon' : 'app-icon';

  if (variant === 'horizontal') {
    return (
      <div className={`inline-flex items-center gap-3 select-none ${className}`}>
        <MolecularASymbol
          size={size}
          variant={symbolVariant}
          presentation={presentation}
          animated={animated}
        />
        <div className="flex flex-col leading-none">
          <span
            className={`font-display text-base font-extrabold tracking-[0.08em] ${primaryTextClass}`}
          >
            APOTHECA
          </span>
          <span
            className={`mt-1 font-display text-[10px] font-bold tracking-[0.26em] ${descriptorClass}`}
          >
            INTELLIGENCE
          </span>
          {showTagline && (
            <span className={`mt-1 text-[11px] font-medium ${taglineClass}`}>
              Intelligence Across Every Science.
            </span>
          )}
        </div>
      </div>
    );
  }

  // Stacked vertical presentation
  return (
    <div className={`inline-flex flex-col items-center text-center select-none ${className}`}>
      <MolecularASymbol
        size={size}
        variant={symbolVariant}
        presentation={presentation}
        animated={animated}
      />
      <span
        className={`mt-3 font-display text-xl font-extrabold tracking-[0.12em] ${primaryTextClass}`}
      >
        APOTHECA
      </span>
      <span
        className={`mt-1 font-display text-[11px] font-bold tracking-[0.3em] ${descriptorClass}`}
      >
        INTELLIGENCE
      </span>
      {showTagline && (
        <span className={`mt-1.5 text-xs font-medium ${taglineClass}`}>
          Intelligence Across Every Science.
        </span>
      )}
    </div>
  );
}
