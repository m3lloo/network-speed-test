import { useEffect, useState } from "react";

/** useState that survives a refresh. Storage can be blocked or full, so every access is guarded. */
export function useStored<T>(key: string, initial: T, valid?: (v: unknown) => boolean) {
  const [value, setValue] = useState<T>(() => {
    try {
      const raw = localStorage.getItem(key);
      if (raw != null) {
        const parsed = JSON.parse(raw);
        if (!valid || valid(parsed)) return parsed as T;
      }
    } catch {
      /* fall through to the default */
    }
    return initial;
  });
  useEffect(() => {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch {
      /* storage unavailable: the value just will not persist */
    }
  }, [key, value]);
  return [value, setValue] as const;
}
