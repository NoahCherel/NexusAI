import { create } from 'zustand';
import type { CharacterCard } from '@/types';
import {
    saveCharacter,
    getAllCharacters,
    deleteCharacter as dbDeleteCharacter,
    deleteConversation,
    getConversationsByCharacter,
    type CharacterWithMemory,
} from '@/lib/db';

interface CharacterState {
    characters: CharacterWithMemory[];
    activeCharacterId: string | null;
    isLoading: boolean;
    /** The library could not be read: an empty list then says nothing about the data. */
    loadFailed: boolean;

    // Actions
    loadCharacters: () => Promise<void>;
    addCharacter: (character: CharacterCard) => Promise<void>;
    updateCharacter: (id: string, updates: Partial<CharacterWithMemory>) => Promise<void>;
    removeCharacter: (id: string) => Promise<void>;
    setActiveCharacter: (id: string | null) => void;
    setActiveCharacterId: (id: string | null) => void; // Alias for compatibility
    getActiveCharacter: () => CharacterWithMemory | null;
}

export const useCharacterStore = create<CharacterState>()((set, get) => ({
    characters: [],
    activeCharacterId: null,
    isLoading: true,
    loadFailed: false,

    // Load all characters from IndexedDB on init
    loadCharacters: async () => {
        try {
            const characters = await getAllCharacters();

            // Restore active character from localStorage
            let activeId = get().activeCharacterId;
            if (typeof window !== 'undefined') {
                const persistedId = localStorage.getItem('nexusai_active_char');
                if (persistedId && characters.some((c) => c.id === persistedId)) {
                    activeId = persistedId;
                }
            }

            set({ characters, activeCharacterId: activeId, isLoading: false, loadFailed: false });
        } catch (error) {
            console.error('[CharacterStore] Failed to load characters:', error);
            set({ isLoading: false, loadFailed: true });
        }
    },

    addCharacter: async (character) => {
        const charWithMemory: CharacterWithMemory = {
            ...character,
            longTermMemory: [],
        };

        await saveCharacter(charWithMemory);
        set((state) => ({
            characters: [...state.characters, charWithMemory],
        }));
    },

    updateCharacter: async (id, updates) => {
        const existingChar = get().characters.find((c) => c.id === id);
        if (!existingChar) return;

        const updatedChar = { ...existingChar, ...updates };
        await saveCharacter(updatedChar);

        set((state) => ({
            characters: state.characters.map((c) => (c.id === id ? updatedChar : c)),
        }));
    },

    removeCharacter: async (id) => {
        // Every delete button goes through here: conversations (with their messages,
        // Chronicle, story states and scene beats) leave with their character.
        for (const conversation of await getConversationsByCharacter(id)) {
            await deleteConversation(conversation.id);
        }
        await dbDeleteCharacter(id);
        const wasActive = get().activeCharacterId === id;
        set((state) => ({
            characters: state.characters.filter((c) => c.id !== id),
            activeCharacterId: wasActive ? null : state.activeCharacterId,
        }));
        if (typeof window !== 'undefined' && wasActive) {
            localStorage.removeItem('nexusai_active_char');
        }
    },

    setActiveCharacter: (id) => {
        set({ activeCharacterId: id });
        if (typeof window !== 'undefined') {
            if (id) localStorage.setItem('nexusai_active_char', id);
            else localStorage.removeItem('nexusai_active_char');
        }
    },
    setActiveCharacterId: (id) => {
        // Alias
        set({ activeCharacterId: id });
        if (typeof window !== 'undefined') {
            if (id) localStorage.setItem('nexusai_active_char', id);
            else localStorage.removeItem('nexusai_active_char');
        }
    },

    getActiveCharacter: () => {
        const state = get();
        return state.characters.find((c) => c.id === state.activeCharacterId) ?? null;
    },
}));
