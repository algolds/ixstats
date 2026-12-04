import { useEffect, useEffectEvent, useRef } from "react";

/**
 * The drawing bar's Apply: the tab opened for it runs its action once, on mount. `run` does nothing when the form is
 * incomplete, so the tab stays open to show what is missing.
 */
export function useAutoApply(autoApply: boolean | undefined, run: () => void) {
  const done = useRef(false);
  const fire = useEffectEvent(run);
  useEffect(() => {
    // The ref keeps Strict Mode's second effect pass from applying twice
    if (!autoApply || done.current) return;
    done.current = true;
    fire();
  }, [autoApply]);
}
