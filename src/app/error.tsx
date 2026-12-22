'use client';

import { useEffect } from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/button';

export default function AppError({
    error,
}: {
    error: Error & { digest?: string };
    reset: () => void;
}) {
    useEffect(() => {
        console.error('Unhandled application error:', error);
    }, [error]);

    return (
        <div className="min-h-dvh flex flex-col items-center justify-center bg-background text-foreground p-6">
            <div className="max-w-sm w-full text-center space-y-4">
                <div className="mx-auto w-12 h-12 rounded-full bg-destructive/10 flex items-center justify-center">
                    <AlertTriangle className="w-6 h-6 text-destructive" aria-hidden="true" />
                </div>
                <p className="text-sm text-foreground leading-relaxed">
                    L&apos;affichage a rencontré un problème. Vos données enregistrées sont
                    conservées.
                </p>
                <Button
                    type="button"
                    className="min-h-11 px-6 gap-2"
                    onClick={() => window.location.reload()}
                >
                    <RefreshCw className="w-4 h-4" aria-hidden="true" />
                    Recharger
                </Button>
            </div>
        </div>
    );
}
