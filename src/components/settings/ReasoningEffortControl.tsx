'use client';

import { cn } from '@/lib/utils';
import { REASONING_LABELS, useReasoningEffort } from '@/hooks/useReasoningEffort';

/** Reasoning effort as buttons: only the levels the active model accepts. */
export function ReasoningEffortControl({ onChosen }: { onChosen?: () => void }) {
    const { value, setValue, options, note } = useReasoningEffort();
    return (
        <div className="space-y-2">
            <p id="effort-label" className="text-sm font-medium">
                Effort de réflexion
            </p>
            <div role="group" aria-labelledby="effort-label" className="flex flex-wrap gap-2">
                {options.map((option) => (
                    <button
                        key={option}
                        type="button"
                        aria-pressed={option === value}
                        onClick={() => {
                            setValue(option);
                            onChosen?.();
                        }}
                        className={cn(
                            'min-h-11 rounded-lg border px-3 text-sm transition-colors',
                            option === value
                                ? 'border-primary bg-primary/15 font-semibold text-primary'
                                : 'border-border/60 bg-card/50 hover:bg-muted/60'
                        )}
                    >
                        {REASONING_LABELS[option]}
                    </button>
                ))}
            </div>
            {note && (
                <p
                    className={cn(
                        'text-xs',
                        note.warning ? 'text-yellow-500' : 'text-muted-foreground'
                    )}
                >
                    {note.text}
                </p>
            )}
        </div>
    );
}
