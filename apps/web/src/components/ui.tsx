import type { ButtonHTMLAttributes, InputHTMLAttributes, ReactNode } from 'react';
import type { Position } from '@ffp/shared';

export const POSITION_STYLE: Readonly<Record<Position, { bg: string; ring: string; text: string }>> = {
  GK: { bg: 'bg-gk', ring: 'ring-gk', text: 'text-gk' },
  DEF: { bg: 'bg-def', ring: 'ring-def', text: 'text-def' },
  MID: { bg: 'bg-mid', ring: 'ring-mid', text: 'text-mid' },
  FWD: { bg: 'bg-fwd', ring: 'ring-fwd', text: 'text-fwd' },
};

type Variant = 'primary' | 'secondary' | 'ghost' | 'danger';

const VARIANT: Readonly<Record<Variant, string>> = {
  primary: 'bg-flood text-flood-ink font-bold hover:brightness-110 disabled:bg-panel-2 disabled:text-muted',
  secondary: 'bg-panel-2 text-text border border-line hover:border-muted disabled:text-muted',
  ghost: 'text-muted hover:text-text disabled:opacity-50',
  danger: 'bg-danger/15 text-danger border border-danger/40 hover:bg-danger/25 disabled:opacity-50',
};

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant;
  busy?: boolean;
}

/** 44px minimum height: a thumb-sized target on a phone. */
export function Button({ variant = 'secondary', busy = false, className = '', disabled, children, ...rest }: ButtonProps) {
  return (
    <button
      type="button"
      disabled={disabled || busy}
      aria-busy={busy}
      className={`inline-flex min-h-11 items-center justify-center gap-2 rounded-xl px-4 text-sm transition active:scale-[0.98] disabled:cursor-not-allowed ${VARIANT[variant]} ${className}`}
      {...rest}
    >
      {busy ? <Spinner small /> : null}
      {children}
    </button>
  );
}

export function Spinner({ small = false }: { small?: boolean }) {
  const size = small ? 'size-4 border-2' : 'size-6 border-[3px]';
  return <span role="status" aria-label="Loading" className={`inline-block animate-spin rounded-full border-current border-t-transparent ${size}`} />;
}

interface FieldProps extends InputHTMLAttributes<HTMLInputElement> {
  label: string;
  error?: string | undefined;
  hint?: string;
}

export function Field({ label, error, hint, id, className = '', ...rest }: FieldProps) {
  const fieldId = id ?? `field-${label.toLowerCase().replace(/\W+/g, '-')}`;
  return (
    <div className="space-y-1.5">
      <label htmlFor={fieldId} className="block text-xs font-medium uppercase tracking-wide text-muted">
        {label}
      </label>
      <input
        id={fieldId}
        aria-invalid={error ? true : undefined}
        aria-describedby={error || hint ? `${fieldId}-note` : undefined}
        className={`min-h-11 w-full rounded-xl border bg-ink px-3 text-base text-text placeholder:text-muted/60 ${error ? 'border-danger' : 'border-line focus:border-flood'} ${className}`}
        {...rest}
      />
      {error || hint ? (
        <p id={`${fieldId}-note`} className={`text-xs ${error ? 'text-danger' : 'text-muted'}`}>
          {error ?? hint}
        </p>
      ) : null}
    </div>
  );
}

export function Card({ children, className = '' }: { children: ReactNode; className?: string }) {
  return <section className={`rounded-2xl border border-line bg-panel p-4 ${className}`}>{children}</section>;
}

export function PositionBadge({ position }: { position: Position }) {
  return (
    <span className={`inline-flex min-w-9 justify-center rounded-md px-1.5 py-0.5 text-[11px] font-bold text-ink ${POSITION_STYLE[position].bg}`}>
      {position}
    </span>
  );
}

export function ErrorNote({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div role="alert" className="flex items-center justify-between gap-3 rounded-xl border border-danger/40 bg-danger/10 px-4 py-3 text-sm text-danger">
      <span>{message}</span>
      {onRetry ? (
        <Button variant="danger" onClick={onRetry} className="min-h-9 shrink-0">
          Retry
        </Button>
      ) : null}
    </div>
  );
}

export function Empty({ title, hint, action }: { title: string; hint?: string; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-2 rounded-2xl border border-dashed border-line px-6 py-10 text-center">
      <p className="font-display text-xl font-semibold tracking-wide">{title}</p>
      {hint ? <p className="max-w-xs text-sm text-muted">{hint}</p> : null}
      {action}
    </div>
  );
}

export function PageLoading() {
  return (
    <div className="grid min-h-40 place-items-center text-muted">
      <Spinner />
    </div>
  );
}

/** Team colour marker: the manager's chosen colour next to their name. */
export function ManagerDot({ color }: { color: string }) {
  return <span aria-hidden className="inline-block size-3 shrink-0 rounded-full ring-2 ring-white/10" style={{ background: color }} />;
}
