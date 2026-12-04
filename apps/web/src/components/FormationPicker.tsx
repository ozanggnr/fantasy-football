import { FORMATIONS } from '@ffp/shared';

interface FormationPickerProps {
  value: string;
  disabled: boolean;
  onChange: (formationId: string) => void;
}

/** Sixteen shapes in one swipeable row. The current one is lit; the name says what it is for. */
export function FormationPicker({ value, disabled, onChange }: FormationPickerProps) {
  return (
    <div role="radiogroup" aria-label="Formation" className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1 [scrollbar-width:none]">
      {FORMATIONS.map((formation) => {
        const active = formation.id === value;
        return (
          <button
            key={formation.id}
            type="button"
            role="radio"
            aria-checked={active}
            disabled={disabled}
            onClick={() => onChange(formation.id)}
            className={`flex min-h-14 shrink-0 flex-col items-center justify-center rounded-xl border px-3 transition disabled:opacity-50 ${
              active ? 'border-flood bg-flood/10 text-flood' : 'border-line bg-panel text-text hover:border-muted'
            }`}
          >
            <span className="font-display text-xl font-bold leading-none tracking-wide">{formation.id}</span>
            <span className="mt-1 text-[10px] uppercase tracking-wider text-muted">{formation.name}</span>
          </button>
        );
      })}
    </div>
  );
}
