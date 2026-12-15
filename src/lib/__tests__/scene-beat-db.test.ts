import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { initDB } from '@/lib/db';

describe('IndexedDB v8 → latest scene store upgrade', () => {
    it('upgrades an existing v8 database with both scene stores intact', async () => {
        await new Promise<void>((resolve, reject) => {
            const request = indexedDB.open('nexusai-db', 8);
            request.onerror = () => reject(request.error);
            request.onsuccess = () => {
                request.result.close();
                resolve();
            };
        });
        const db = await initDB();
        expect(db.objectStoreNames.contains('storyStates')).toBe(true);
        expect(db.objectStoreNames.contains('sceneBeats')).toBe(true);
    });
});
