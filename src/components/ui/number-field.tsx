'use client';

import * as React from 'react';
import { useState } from 'react';
import { Input } from '@/components/ui/input';
import { parseNumberInput } from '@/lib/number-input';

export interface NumberFieldProps
    extends Omit<
        React.ComponentProps<typeof Input>,
        'type' | 'value' | 'defaultValue' | 'onChange' | 'min' | 'max' | 'step'
    > {
    value: number;
    onCommit: (value: number) => void;
    min?: number;
    max?: number;
    step?: number;
    integer?: boolean;
}

function formatNumber(value: number): string {
    return Number.isFinite(value) ? String(value) : '';
}

export function NumberField({
    value,
    onCommit,
    min,
    max,
    step,
    integer,
    inputMode,
    onFocus,
    onBlur,
    ...rest
}: NumberFieldProps) {
    const [focused, setFocused] = useState(false);
    const [draft, setDraft] = useState(() => formatNumber(value));

    const displayValue = focused ? draft : formatNumber(value);
    // On iOS, the 'decimal' and 'numeric' keypads lack a minus sign, so keep 'text'
    // whenever negative values are allowed (min < 0 or min omitted).
    const allowNegative = min === undefined || min < 0;
    const resolvedInputMode =
        inputMode ?? (allowNegative ? 'text' : integer ? 'numeric' : 'decimal');

    return (
        <Input
            {...rest}
            type="text"
            inputMode={resolvedInputMode}
            value={displayValue}
            data-step={step}
            onFocus={(e) => {
                setDraft(formatNumber(value));
                setFocused(true);
                onFocus?.(e);
            }}
            onChange={(e) => {
                const raw = e.target.value;
                setDraft(raw);
                const parsed = parseNumberInput(raw, { min, max, integer });
                if (parsed !== null) {
                    onCommit(parsed);
                }
            }}
            onBlur={(e) => {
                setFocused(false);
                onBlur?.(e);
            }}
        />
    );
}
