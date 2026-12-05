import { useEffect, useEffectEvent, useRef } from "react";

/**
 * The drawing bar's Apply: runs `run` each time the host's Apply counter goes up while this panel is mounted. The
 * counter the panel mounts with was handled before (by this tool or another one), so a remount never applies.
 * `run` validates its own fields, so an incomplete form stays visible.
 */
export function useAutoApply(applySeq: number | undefined, run: () => void) {
  const handled = useRef(applySeq ?? 0);
  const fire = useEffectEvent(run);
  useEffect(() => {
    if (!applySeq || applySeq === handled.current) return;
    handled.current = applySeq;
    fire();
  }, [applySeq]);
}
