import { type Metadata } from "next";
import { PortalTintSync } from "~/components/providers/PortalTintSync";

export const metadata: Metadata = {
  title: "World map - IxStates",
  description:
    "The interactive world map of IxWorld on IxStates: nations, borders, climate, relief and cities.",
};

export default function MapsLayout({ children }: { children: React.ReactNode }) {
  return (
    <div data-app="maps" className="contents">
      <PortalTintSync />
      {children}
    </div>
  );
}
