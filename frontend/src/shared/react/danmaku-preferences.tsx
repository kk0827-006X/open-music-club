import { createContext, useContext, useState, type ReactNode } from 'react';

const PREF_KEY = 'omc:player:danmaku';
export const KINDS = ['text', 'image', 'voice'] as const;
type Preferences = { visible: boolean; blocked: (typeof KINDS)[number][] };

function readPreferences(): Preferences {
  try {
    const stored = JSON.parse(window.localStorage.getItem(PREF_KEY) ?? 'null');
    return {
      visible: stored?.visible !== false,
      blocked: KINDS.filter(
        (kind) => Array.isArray(stored?.blocked) && stored.blocked.includes(kind),
      ),
    };
  } catch {
    return { visible: true, blocked: [] };
  }
}

function storePreferences(preferences: Preferences) {
  try {
    window.localStorage.setItem(PREF_KEY, JSON.stringify(preferences));
  } catch {
    // 浏览器禁用存储时仍保留当前播放器内的设置。
  }
}

function usePreferencesState(initial?: Preferences) {
  const [preferences, setPreferences] = useState(initial ?? readPreferences);
  function updatePreferences(next: Preferences) {
    setPreferences(next);
    storePreferences(next);
  }
  return { preferences, updatePreferences };
}

const PreferencesContext = createContext<ReturnType<typeof usePreferencesState> | null>(null);

export function DanmakuPreferencesProvider({ children }: { children: ReactNode }) {
  const value = usePreferencesState();
  return <PreferencesContext.Provider value={value}>{children}</PreferencesContext.Provider>;
}

export function useDanmakuPreferences() {
  const shared = useContext(PreferencesContext);
  const standalone = usePreferencesState(shared?.preferences);
  return shared ?? standalone;
}
