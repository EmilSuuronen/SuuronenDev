import { useState } from "react";

// A checkbox setting remembered in localStorage.
export function useStoredFlag(key: string, fallback: boolean) {
  const [value, setValue] = useState(() => {
    try {
      const stored = window.localStorage.getItem(key);
      return stored ? stored === "on" : fallback;
    } catch {
      return fallback;
    }
  });

  const toggle = () => {
    setValue(!value);
    try {
      window.localStorage.setItem(key, value ? "off" : "on");
    } catch {
      // storage blocked: the choice lasts until reload
    }
  };

  return [value, toggle] as const;
}
