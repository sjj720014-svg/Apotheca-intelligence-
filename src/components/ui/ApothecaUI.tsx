import type { ReactNode } from 'react';
import { AlertCircle, Check, Copy, ExternalLink, Search, X } from 'lucide-react';
import { safeExternalHref } from '../../utils/safeUrl.ts';

/* -------------------------------------------------------------------------- */
/*  1. Primary & Secondary Buttons                                             */
/* -------------------------------------------------------------------------- */
interface ApothecaButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'primary' | 'secondary' | 'subtle' | 'danger';
  size?: 'sm' | 'md';
}

export function ApothecaButton({
  variant = 'primary',
  size = 'md',
  className = '',
  children,
  ...rest
}: ApothecaButtonProps) {
  const sizeClass =
    size === 'sm' ? 'min-h-[36px] px-3 py-1.5 text-xs' : 'min-h-[40px] px-4 py-2 text-xs';
  const variantClass =
    variant === 'primary'
      ? 'bg-[#247BFA] text-white hover:bg-[#1A68DE]'
      : variant === 'secondary'
        ? 'border border-[#DCE3ED] bg-[#F5F7FA] text-[#101B2D] hover:border-[#247BFA] dark:border-[#233552] dark:bg-[#101B2D] dark:text-[#F5F7FA]'
        : variant === 'danger'
          ? 'border border-rose-300 bg-rose-50 text-rose-700 hover:bg-rose-100 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-200'
          : 'text-[#4B5B73] hover:bg-[#F5F7FA] hover:text-[#101B2D] dark:text-[#AAB5C4] dark:hover:bg-[#101B2D] dark:hover:text-[#F5F7FA]';

  return (
    <button
      {...rest}
      className={`inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-xl font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#247BFA] disabled:cursor-not-allowed disabled:opacity-50 ${sizeClass} ${variantClass} ${className}`}
    >
      {children}
    </button>
  );
}

/* -------------------------------------------------------------------------- */
/*  2. Research Card & Scientific Information Card                            */
/* -------------------------------------------------------------------------- */
interface ResearchCardProps {
  title?: string;
  subtitle?: string;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
}

export function ResearchCard({
  title,
  subtitle,
  action,
  children,
  className = '',
}: ResearchCardProps) {
  return (
    <section
      className={`rounded-2xl border border-[#E2E9F4] bg-white p-5 shadow-[0_4px_18px_rgba(16,27,45,0.04)] sm:p-6 dark:border-[#233552] dark:bg-[#15233A] dark:shadow-none ${className}`}
    >
      {(title || action) && (
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2 border-b border-[#DCE3ED] pb-3 dark:border-[#233552]">
          <div className="min-w-0">
            {title && (
              <h2 className="font-display text-base font-semibold text-[#101B2D] dark:text-[#F5F7FA]">
                {title}
              </h2>
            )}
            {subtitle && (
              <p className="mt-0.5 text-xs text-[#4B5B73] dark:text-[#AAB5C4]">{subtitle}</p>
            )}
          </div>
          {action && <div className="shrink-0">{action}</div>}
        </div>
      )}
      {children}
    </section>
  );
}

interface ScientificInfoCardProps {
  label: string;
  value: string | number;
  unit?: string;
  delta?: string;
  tone?: 'default' | 'verified' | 'highlight' | 'accent';
}

export function ScientificInfoCard({
  label,
  value,
  unit,
  delta,
  tone = 'default',
}: ScientificInfoCardProps) {
  const deltaClass =
    tone === 'verified'
      ? 'text-[#158463] dark:text-[#20B78A]'
      : tone === 'highlight'
        ? 'text-[#946800] dark:text-[#F5C84C]'
        : tone === 'accent'
          ? 'text-[#247BFA]'
          : 'text-[#4B5B73] dark:text-[#AAB5C4]';

  return (
    <div className="rounded-2xl border border-[#E2E9F4] bg-white p-4 shadow-[0_4px_16px_rgba(16,27,45,0.04)] dark:border-[#233552] dark:bg-[#15233A] dark:shadow-none">
      <div className="text-xs font-semibold text-[#101B2D] dark:text-[#F5F7FA]">{label}</div>
      <div className="mt-1.5 flex items-baseline">
        <span className="font-mono text-2xl font-bold tabular-nums text-[#101B2D] dark:text-[#F5F7FA]">
          {value}
        </span>
        {unit && (
          <span className="ml-2 text-xs font-medium text-[#4B5B73] dark:text-[#AAB5C4]">
            {unit}
          </span>
        )}
      </div>
      {delta && <div className={`mt-1 font-mono text-[11px] font-medium ${deltaClass}`}>{delta}</div>}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*  3. Search Field & Dropdown                                                */
/* -------------------------------------------------------------------------- */
interface SearchFieldProps {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  onSubmit?: () => void;
  submitLabel?: string;
  disabled?: boolean;
  className?: string;
}

export function SearchField({
  value,
  onChange,
  placeholder = 'Search compounds, diseases, trials, or PMIDs...',
  onSubmit,
  submitLabel = 'Search',
  disabled = false,
  className = '',
}: SearchFieldProps) {
  return (
    <div className={`flex flex-col gap-2 sm:flex-row ${className}`}>
      <div className="relative flex-1">
        <Search className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-[#6C7D96]" />
        <input
          type="text"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={placeholder}
          className="h-11 w-full rounded-xl border border-[#DCE3ED] bg-[#F5F7FA] pr-3.5 pl-10 text-xs text-[#101B2D] focus:border-[#247BFA] focus:bg-white focus:outline-none dark:border-[#233552] dark:bg-[#0D1625] dark:text-[#F5F7FA] dark:focus:bg-[#15233A]"
        />
      </div>
      {onSubmit && (
        <ApothecaButton type="button" onClick={onSubmit} disabled={disabled} className="h-11">
          {submitLabel}
        </ApothecaButton>
      )}
    </div>
  );
}

interface SelectDropdownProps {
  label?: string;
  value: string;
  onChange: (value: string) => void;
  options: Array<{ value: string; label: string }>;
  className?: string;
}

export function SelectDropdown({
  label,
  value,
  onChange,
  options,
  className = '',
}: SelectDropdownProps) {
  return (
    <label className={`inline-flex items-center gap-2 text-xs text-[#4B5B73] dark:text-[#AAB5C4] ${className}`}>
      {label && <span className="whitespace-nowrap font-medium">{label}</span>}
      <select
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="min-h-[38px] rounded-xl border border-[#DCE3ED] bg-[#F5F7FA] px-3 py-1.5 text-xs font-medium text-[#101B2D] focus:border-[#247BFA] focus:outline-none dark:border-[#233552] dark:bg-[#0D1625] dark:text-[#F5F7FA]"
      >
        {options.map((opt) => (
          <option key={opt.value} value={opt.value}>
            {opt.label}
          </option>
        ))}
      </select>
    </label>
  );
}

/* -------------------------------------------------------------------------- */
/*  4. Segmented Tabs & Navigation Item                                       */
/* -------------------------------------------------------------------------- */
interface SegmentedTabsProps<T extends string> {
  items: Array<{ id: T; label: string; icon?: ReactNode }>;
  activeId: T;
  onChange: (id: T) => void;
  className?: string;
}

export function SegmentedTabs<T extends string>({
  items,
  activeId,
  onChange,
  className = '',
}: SegmentedTabsProps<T>) {
  return (
    <div
      role="tablist"
      className={`inline-flex flex-wrap items-center gap-1 rounded-xl border border-[#DCE3ED] bg-[#F5F7FA] p-1 dark:border-[#233552] dark:bg-[#0D1625] ${className}`}
    >
      {items.map((item) => {
        const active = item.id === activeId;
        return (
          <button
            key={item.id}
            role="tab"
            type="button"
            aria-selected={active}
            onClick={() => onChange(item.id)}
            className={`inline-flex min-h-[36px] items-center gap-1.5 whitespace-nowrap rounded-lg px-3.5 py-1.5 text-xs font-semibold transition-colors ${
              active
                ? 'bg-[#247BFA] text-white'
                : 'text-[#4B5B73] hover:text-[#101B2D] dark:text-[#AAB5C4] dark:hover:text-[#F5F7FA]'
            }`}
          >
            {item.icon}
            <span>{item.label}</span>
          </button>
        );
      })}
    </div>
  );
}

export function NavListItem({
  label,
  icon,
  active,
  collapsed = false,
  onClick,
}: {
  label: string;
  icon: ReactNode;
  active: boolean;
  collapsed?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      title={label}
      onClick={onClick}
      className={`flex min-h-[40px] w-full items-center gap-3 rounded-xl px-3 py-2 text-left text-xs font-semibold transition-colors ${
        collapsed ? 'justify-center px-0' : ''
      } ${
        active
          ? 'bg-[#247BFA] text-white'
          : 'text-[#4B5B73] hover:bg-[#F5F7FA] hover:text-[#101B2D] dark:text-[#AAB5C4] dark:hover:bg-[#101B2D] dark:hover:text-[#F5F7FA]'
      }`}
    >
      {icon}
      {!collapsed && <span className="truncate">{label}</span>}
    </button>
  );
}

/* -------------------------------------------------------------------------- */
/*  5. AI Conversation Message & Citation Component                           */
/* -------------------------------------------------------------------------- */
export function AIConversationMessage({
  role,
  text,
  meta,
  copied,
  onCopy,
  children,
}: {
  role: 'user' | 'model';
  text: string;
  meta: string;
  copied?: boolean;
  onCopy?: () => void;
  children?: ReactNode;
}) {
  return (
    <div className={`flex flex-col ${role === 'user' ? 'items-end' : 'items-start'}`}>
      <div
        className={`max-w-[90%] rounded-2xl px-4 py-3 text-xs leading-relaxed ${
          role === 'user'
            ? 'bg-[#247BFA] text-white'
            : 'border border-[#DCE3ED] bg-[#F5F7FA] text-[#101B2D] dark:border-[#233552] dark:bg-[#101B2D] dark:text-[#F5F7FA]'
        }`}
      >
        <div className="whitespace-pre-line">{text}</div>
        {children}
      </div>
      <div className="mt-1 flex items-center gap-2 px-1 font-mono text-[10px] text-[#6C7D96]">
        <span>{meta}</span>
        {role === 'model' && onCopy && (
          <button
            type="button"
            onClick={onCopy}
            className="inline-flex items-center gap-1 text-[#4B5B73] hover:text-[#247BFA] dark:text-[#AAB5C4]"
          >
            {copied ? <Check className="h-3 w-3 text-[#20B78A]" /> : <Copy className="h-3 w-3" />}
            <span>{copied ? 'Copied' : 'Copy'}</span>
          </button>
        )}
      </div>
    </div>
  );
}

export function CitationBlock({
  title,
  meta,
  href,
}: {
  title: string;
  meta?: string;
  href?: string;
}) {
  const safeUrl = safeExternalHref(href);
  return (
    <div className="flex items-start justify-between gap-3 rounded-xl border border-[#DCE3ED] bg-[#F5F7FA] p-3 text-xs dark:border-[#233552] dark:bg-[#101B2D]">
      <div className="min-w-0">
        <div className="font-medium text-[#101B2D] dark:text-[#F5F7FA]">{title}</div>
        {meta && <div className="mt-0.5 font-mono text-[11px] text-[#6C7D96]">{meta}</div>}
      </div>
      {safeUrl && (
        <a
          href={safeUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex shrink-0 items-center gap-1 font-mono text-[11px] text-[#247BFA] hover:underline"
        >
          <span>Source</span>
          <ExternalLink className="h-3 w-3" />
        </a>
      )}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*  6. Data Table & Precision SVG Bar Chart                                   */
/* -------------------------------------------------------------------------- */
export function DataTable<T>({
  columns,
  rows,
  rowKey,
}: {
  columns: Array<{ key: string; header: string; align?: 'left' | 'right'; render: (row: T) => ReactNode }>;
  rows: T[];
  rowKey: (row: T, index: number) => string;
}) {
  return (
    <div className="overflow-x-auto rounded-xl border border-[#DCE3ED] dark:border-[#233552]">
      <table className="w-full border-collapse text-left text-xs">
        <thead className="border-b border-[#DCE3ED] bg-[#F5F7FA] text-[#4B5B73] dark:border-[#233552] dark:bg-[#0D1625] dark:text-[#AAB5C4]">
          <tr>
            {columns.map((col) => (
              <th
                key={col.key}
                className={`px-3.5 py-2.5 font-semibold whitespace-nowrap ${
                  col.align === 'right' ? 'text-right' : 'text-left'
                }`}
              >
                {col.header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-[#DCE3ED] bg-white dark:divide-[#233552] dark:bg-[#15233A]">
          {rows.map((row, idx) => (
            <tr key={rowKey(row, idx)} className="hover:bg-[#F5F7FA]/70 dark:hover:bg-[#101B2D]/60">
              {columns.map((col) => (
                <td
                  key={col.key}
                  className={`px-3.5 py-2.5 text-[#101B2D] dark:text-[#F5F7FA] ${
                    col.align === 'right' ? 'text-right font-mono tabular-nums' : ''
                  }`}
                >
                  {col.render(row)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function MetricBarChart({
  items,
}: {
  items: Array<{ label: string; value: number; max?: number; color?: string; unit?: string }>;
}) {
  const maxVal = Math.max(1, ...items.map((i) => i.max ?? i.value));
  return (
    <div className="space-y-2.5">
      {items.map((item) => {
        const pct = Math.min(100, Math.max(4, Math.round((item.value / maxVal) * 100)));
        return (
          <div key={item.label} className="space-y-1 text-xs">
            <div className="flex items-center justify-between gap-2">
              <span className="truncate font-medium text-[#101B2D] dark:text-[#F5F7FA]">
                {item.label}
              </span>
              <span className="font-mono tabular-nums text-[#4B5B73] dark:text-[#AAB5C4]">
                {item.value}
                {item.unit ? ` ${item.unit}` : ''}
              </span>
            </div>
            <div className="h-2 overflow-hidden rounded-full bg-[#EEF2F7] dark:bg-[#0D1625]">
              <div
                className="h-full rounded-full transition-[width] duration-300"
                style={{ width: `${pct}%`, backgroundColor: item.color ?? '#247BFA' }}
              />
            </div>
          </div>
        );
      })}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*  7. Modal Dialog, Loading Skeleton, Empty State & Error State              */
/* -------------------------------------------------------------------------- */
export function ModalDialog({
  open,
  title,
  subtitle,
  onClose,
  children,
}: {
  open: boolean;
  title: string;
  subtitle?: string;
  onClose: () => void;
  children: ReactNode;
}) {
  if (!open) return null;
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onClick={onClose}
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#101B2D]/70 p-4 backdrop-blur-sm"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-2xl border border-[#DCE3ED] bg-white p-6 shadow-2xl dark:border-[#233552] dark:bg-[#15233A]"
      >
        <div className="mb-4 flex items-start justify-between gap-3 border-b border-[#DCE3ED] pb-3 dark:border-[#233552]">
          <div>
            <h2 className="font-display text-lg font-bold text-[#101B2D] dark:text-[#F5F7FA]">
              {title}
            </h2>
            {subtitle && (
              <p className="mt-0.5 text-xs text-[#4B5B73] dark:text-[#AAB5C4]">{subtitle}</p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="inline-flex h-9 w-9 items-center justify-center rounded-xl text-[#4B5B73] hover:bg-[#F5F7FA] dark:text-[#AAB5C4] dark:hover:bg-[#101B2D]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

export function LoadingSkeleton({ rows = 3 }: { rows?: number }) {
  return (
    <div className="space-y-3 rounded-2xl border border-[#DCE3ED] bg-white p-5 dark:border-[#233552] dark:bg-[#15233A]">
      {Array.from({ length: rows }).map((_, i) => (
        <div
          key={i}
          className="h-4 animate-pulse rounded-lg bg-[#EEF2F7] dark:bg-[#0D1625]"
          style={{ width: `${95 - i * 12}%` }}
        />
      ))}
    </div>
  );
}

export function EmptyState({
  title,
  description,
  action,
}: {
  title: string;
  description: string;
  action?: ReactNode;
}) {
  return (
    <div className="rounded-2xl border border-[#DCE3ED] bg-[#F5F7FA] p-8 text-center dark:border-[#233552] dark:bg-[#101B2D]">
      <h3 className="font-display text-sm font-semibold text-[#101B2D] dark:text-[#F5F7FA]">
        {title}
      </h3>
      <p className="mx-auto mt-1.5 max-w-md text-xs leading-relaxed text-[#4B5B73] dark:text-[#AAB5C4]">
        {description}
      </p>
      {action && <div className="mt-4 flex justify-center">{action}</div>}
    </div>
  );
}

export function ErrorState({
  message,
  onRetry,
}: {
  message: string;
  onRetry?: () => void;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-rose-300 bg-rose-50 px-4 py-3 text-xs text-rose-800 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-200">
      <div className="flex items-center gap-2">
        <AlertCircle className="h-4 w-4 shrink-0" />
        <span>{message}</span>
      </div>
      {onRetry && (
        <ApothecaButton type="button" variant="danger" size="sm" onClick={onRetry}>
          Retry
        </ApothecaButton>
      )}
    </div>
  );
}
