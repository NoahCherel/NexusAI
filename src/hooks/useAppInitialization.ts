'use client';

import { useEffect, useRef } from 'react';
import { useCharacterStore } from '@/stores/character-store';
import { useChatStore } from '@/stores/chat-store';
import { initDB } from '@/lib/db';

/**
 * Hook to initialize IndexedDB and load data on app start.
 * Should be called once in the root layout or main page.
 */
export function useAppInitialization() {
    const initialized = useRef(false);
    const { loadCharacters, isLoading: isLoadingCharacters } = useCharacterStore();
    const { loadConversations } = useChatStore();
    const { activeCharacterId } = useCharacterStore();

    useEffect(() => {
        if (initialized.current) return;
        initialized.current = true;

        const init = async () => {
            try {
                await initDB();
                // Free the ~118 MB multilingual-e5 model cache downloaded by older builds.
                try {
                    if (typeof caches !== 'undefined') {
                        void caches.delete('transformers-cache').catch(() => {});
                    }
                } catch {
                    // CacheStorage may be unavailable in private browsing or restricted contexts.
                }
                // Ask the browser not to evict our data under storage pressure.
                void navigator.storage?.persist?.().catch(() => {});
                await loadCharacters();
            } catch (error) {
                console.error('App initialization failed:', error);
            }
        };

        init();
    }, [loadCharacters]);

    // Load conversations when active character changes
    useEffect(() => {
        if (activeCharacterId) {
            loadConversations(activeCharacterId);
        }
    }, [activeCharacterId, loadConversations]);

    return { isLoadingCharacters };
}
