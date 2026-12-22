'use client';

import { useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { formatElapsed } from '@/lib/ai/batch-client';

/** Shown in the bubble until the first word arrives: what is happening, and for how long. */
export function ThinkingIndicator({ hasThought }: { hasThought: boolean }) {
    const [startedAt] = useState(() => Date.now());
    const [now, setNow] = useState(startedAt);
    useEffect(() => {
        const timer = setInterval(() => setNow(Date.now()), 1000);
        return () => clearInterval(timer);
    }, []);

    return (
        <div className="flex items-center gap-2 py-1 text-sm font-normal not-italic text-muted-foreground">
            <Loader2 className="h-4 w-4 shrink-0 animate-spin" aria-hidden="true" />
            <span>
                {/* Only the label is announced: a timer read out every second is unusable. */}
                <span role="status">
                    {hasThought ? 'Réflexion…' : 'En attente du modèle…'}
                </span>{' '}
                <span className="font-mono tabular-nums" aria-hidden="true">
                    {formatElapsed(now - startedAt)}
                </span>
            </span>
        </div>
    );
}
