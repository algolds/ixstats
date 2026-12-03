/** Whether the viewer is on a Mac, iPhone or iPad (shortcut hints show ⌘ there, Ctrl elsewhere). Client-only. */
export function isApplePlatform(): boolean {
  if (typeof navigator === "undefined") return false;
  return /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
}
