import { Clock, SidebarCollapse, SidebarExpand } from "iconoir-react";
import { Button } from "~/components/ui/button";
import type { OutlineView } from "../outline/OutlinePanel";

/** The top bar's outline and History buttons. */
export function OutlineToggles({
  collapsed,
  view,
  onToggle,
  onOpenView,
}: {
  collapsed: boolean;
  view: OutlineView;
  onToggle: (collapsed: boolean) => void;
  onOpenView: (view: OutlineView) => void;
}) {
  const label = collapsed ? "Show outline" : "Hide outline";
  const historyOpen = !collapsed && view === "history";
  return (
    <>
      <Button
        variant={!collapsed && view === "map" ? "secondary" : "ghost"}
        size="icon-sm"
        aria-label={label}
        aria-pressed={!collapsed}
        title={label}
        onClick={() => onToggle(!collapsed)}
      >
        {collapsed ? <SidebarExpand aria-hidden /> : <SidebarCollapse aria-hidden />}
      </Button>
      <Button
        variant={historyOpen ? "secondary" : "ghost"}
        size="icon-sm"
        aria-label="Open History"
        aria-pressed={historyOpen}
        title="History"
        onClick={() => (historyOpen ? onToggle(true) : onOpenView("history"))}
      >
        <Clock aria-hidden />
      </Button>
    </>
  );
}
