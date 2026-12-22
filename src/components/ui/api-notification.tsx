'use client';

import { useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { create } from 'zustand';
import { motion, AnimatePresence } from 'framer-motion';
import { Loader2, Check, X, Brain, Book, Sparkles } from 'lucide-react';

const subscribeNoop = () => () => {};
const getIsClient = () => true;
const getIsServer = () => false;

export type NotificationType = 'loading' | 'success' | 'error';

export interface APINotification {
    id: string;
    type: NotificationType;
    message: string;
    detail?: string;
    icon?: 'memory' | 'lorebook' | 'world';
}

interface NotificationStore {
    notifications: APINotification[];
    addNotification: (message: string, icon?: APINotification['icon']) => string;
    updateNotification: (
        id: string,
        type: NotificationType,
        message?: string,
        detail?: string
    ) => void;
    removeNotification: (id: string) => void;
}

export const useNotificationStore = create<NotificationStore>((set) => ({
    notifications: [],

    addNotification: (message, icon) => {
        const id = crypto.randomUUID();
        set((state) => ({
            notifications: [...state.notifications, { id, type: 'loading', message, icon }],
        }));
        return id;
    },

    updateNotification: (id, type, message, detail) => {
        set((state) => ({
            notifications: state.notifications.map((n) =>
                n.id === id ? { ...n, type, message: message || n.message, detail } : n
            ),
        }));
        // Auto-remove after success/error. An error takes longer to read.
        if (type !== 'loading') {
            setTimeout(
                () => {
                    set((state) => ({
                        notifications: state.notifications.filter((n) => n.id !== id),
                    }));
                },
                type === 'error' ? 6000 : 3000
            );
        }
    },

    removeNotification: (id) => {
        set((state) => ({
            notifications: state.notifications.filter((n) => n.id !== id),
        }));
    },
}));

// Component to render notifications
export function APINotificationToast() {
    const { notifications } = useNotificationStore();
    const isClient = useSyncExternalStore(subscribeNoop, getIsClient, getIsServer);

    if (!isClient) return null;

    const getIcon = (notification: APINotification) => {
        if (notification.type === 'loading') {
            return <Loader2 className="w-4 h-4 animate-spin" />;
        }
        if (notification.type === 'success') {
            return <Check className="w-4 h-4 text-green-500" />;
        }
        if (notification.type === 'error') {
            return <X className="w-4 h-4 text-red-500" />;
        }

        switch (notification.icon) {
            case 'memory':
                return <Brain className="w-4 h-4" />;
            case 'lorebook':
                return <Book className="w-4 h-4" />;
            case 'world':
                return <Sparkles className="w-4 h-4" />;
            default:
                return <Loader2 className="w-4 h-4 animate-spin" />;
        }
    };

    return createPortal(
        <div className="fixed bottom-4 right-4 z-[100] pointer-events-none flex max-w-md flex-col gap-2 max-sm:inset-x-3 max-sm:bottom-auto max-sm:top-[calc(env(safe-area-inset-top,0px)+8px)]">
            <AnimatePresence mode="popLayout">
                {notifications.map((notification) => (
                    <motion.div
                        key={notification.id}
                        initial={{ opacity: 0, y: 20, scale: 0.9 }}
                        animate={{ opacity: 1, y: 0, scale: 1 }}
                        exit={{ opacity: 0, y: -10, scale: 0.9 }}
                        className={`flex items-center gap-2 px-4 py-2.5 rounded-lg shadow-lg backdrop-blur-md border ${
                            notification.type === 'loading'
                                ? 'bg-card/90 border-border/50'
                                : notification.type === 'success'
                                  ? 'bg-card border-green-500/50'
                                  : 'bg-card border-red-500/50'
                        }`}
                    >
                        {getIcon(notification)}
                        <div className="min-w-0 text-sm" role="status">
                            <p className="font-medium break-words">{notification.message}</p>
                            {notification.detail && (
                                <p className="line-clamp-3 break-words text-muted-foreground">
                                    {notification.detail}
                                </p>
                            )}
                        </div>
                    </motion.div>
                ))}
            </AnimatePresence>
        </div>,
        document.body
    );
}

/** Error toast: title line, then the detail. */
export function notifyError(title: string, detail: string): void {
    const { addNotification, updateNotification } = useNotificationStore.getState();
    updateNotification(addNotification(title, 'world'), 'error', title, detail);
}

// Error notices hide themselves after 6 s: while saves keep failing, show it again every minute.
const WRITE_ERROR_REPEAT_MS = 60_000;
let writeErrorShownAt = -Infinity;

/**
 * For background IndexedDB writes that used to fail silently (quota full, connection lost):
 * every failure is logged, the user is told at most once a minute.
 */
export function notifyWriteError(error: unknown): void {
    console.error(error);
    const now = Date.now();
    if (now - writeErrorShownAt < WRITE_ERROR_REPEAT_MS) return;
    writeErrorShownAt = now;
    notifyError(
        'Enregistrement impossible',
        'Vos derniers changements ne sont peut-être pas sauvegardés. Téléchargez une sauvegarde globale.'
    );
}
