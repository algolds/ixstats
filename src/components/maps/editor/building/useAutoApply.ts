import { useEffect, useEffectEvent, useRef } from "react";

/**
 * The drawing bar's Apply trigger: runs `run` once when `autoApply` is `true`, or whenever a
 * positive numeric sequence counter increments (used when the panel stays mounted in the docked
 * right sidebar). `run` validates its own fields so incomplete forms stay visible.
 */
export function useAutoApply(autoApply: boolean | number | undefined, run: () => void) {
  const lastFiredRef = useRef<number>(0);
  const doneBoolRef = useRef(false);
  const fire = useEffectEvent(run);
  useEffect(() => {
    if (typeof autoApply === "number") {
      if (autoApply <= 0 || autoApply === lastFiredRef.current) return;
      lastFiredRef.current = autoApply;
      fire();
      return;
    }
    if (!autoApply || doneBoolRef.current) return;
    doneBoolRef.current = true;
    fire();
  }, [autoApply]);
}
