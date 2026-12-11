import { resolveTabStorageKey } from './supabase.service';

describe('SupabaseService tab session isolation', () => {
  it('should reuse the same storageKey within the same tab sessionStorage', () => {
    const store = new Map<string, string>();
    const mockTabStorage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => {
        store.set(k, v);
      },
    } as unknown as Storage;

    const firstKey = resolveTabStorageKey(mockTabStorage);
    const secondKey = resolveTabStorageKey(mockTabStorage);

    expect(firstKey).toMatch(/^sb-conference-room-tab-/);
    expect(secondKey).toBe(firstKey);
  });

  it('should generate distinct storageKeys for separate tabs so sessions never leak across tabs', () => {
    const tab1Store = new Map<string, string>();
    const tab2Store = new Map<string, string>();

    const tab1Storage = {
      getItem: (k: string) => tab1Store.get(k) ?? null,
      setItem: (k: string, v: string) => tab1Store.set(k, v),
    } as unknown as Storage;

    const tab2Storage = {
      getItem: (k: string) => tab2Store.get(k) ?? null,
      setItem: (k: string, v: string) => tab2Store.set(k, v),
    } as unknown as Storage;

    const tab1Key = resolveTabStorageKey(tab1Storage);
    const tab2Key = resolveTabStorageKey(tab2Storage);

    expect(tab1Key).not.toBe(tab2Key);
  });
});
