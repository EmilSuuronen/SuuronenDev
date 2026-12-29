import { useEffect, useState } from "react";

import { useStoredFlag } from "./useStoredFlag";

export type PhoneTilt = { on: boolean; toggle: () => void };

const matches = (query: string) => Boolean(window.matchMedia?.(query).matches);

// Safari only shows its question after a tap, and refuses without one. Browsers that don't need a permission say yes.
async function askPermission() {
  const events = DeviceOrientationEvent as unknown as { requestPermission?: () => Promise<string> };
  try {
    return !events.requestPermission || (await events.requestPermission()) === "granted";
  } catch {
    return false;
  }
}

// The "Tilt with phone" setting, or undefined where it makes no sense. On from the start where the browser allows it;
// iPhones and iPads need a tap on the setting first.
export function usePhoneTilt(): PhoneTilt | undefined {
  const [available] = useState(
    () => "DeviceOrientationEvent" in window && matches("(pointer: coarse)") && !matches("(prefers-reduced-motion: reduce)"),
  );
  const [wanted, toggleWanted] = useStoredFlag("suuronen.text.tilt", true);
  const [allowed, setAllowed] = useState(false);

  useEffect(() => {
    if (available) {
      void askPermission().then(setAllowed);
    }
  }, [available]);

  if (!available) {
    return undefined;
  }

  const turnOn = async () => {
    if (await askPermission()) {
      setAllowed(true);
      if (!wanted) {
        toggleWanted();
      }
    }
  };

  return { on: allowed && wanted, toggle: allowed ? toggleWanted : () => void turnOn() };
}
