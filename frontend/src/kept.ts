/** What the pages remember while you move between them. It lives in this tab's memory and is gone when the tab reloads. */
import { createContext, useCallback, useContext, useState } from "react";

export const Kept = createContext(new Map<string, unknown>());

/** Like `useState`, but the value is still there when you come back from another page. */
export function useKept<T>(key: string, first: T): [T, (next: T) => void] {
  const kept = useContext(Kept);
  const [value, setValue] = useState<T>(() => (kept.has(key) ? (kept.get(key) as T) : first));
  const keep = useCallback((next: T) => {
    kept.set(key, next);
    setValue(() => next);
  }, [kept, key]);
  return [value, keep];
}
