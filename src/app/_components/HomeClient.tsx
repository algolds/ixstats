"use client";

import { useUser } from "~/context/auth-context";
import { usePageTitle } from "~/hooks/usePageTitle";
import { DashboardRouter } from "~/components/dashboard/DashboardRouter";
import { FrontPage } from "./front-page/FrontPage";

export function HomeClient() {
  const { isSignedIn, isLoaded } = useUser();

  usePageTitle({
    title: isSignedIn ? "Dashboard" : "Home",
  });

  if (isSignedIn) return <DashboardRouter />;

  // Until Clerk answers, the server's HTML and first paint are the front page, which is what a new
  // visitor or a crawler came for. A browser that has a session sees the spinner instead.
  return (
    <>
      {!isLoaded && (
        <div className="session-member:flex hidden min-h-screen flex-col items-center justify-center gap-4">
          <div className="border-tint h-8 w-8 animate-spin rounded-full border-4 border-t-transparent" />
          <p className="text-label-secondary text-body">Loading</p>
        </div>
      )}
      <div className={isLoaded ? undefined : "session-member:hidden"}>
        <FrontPage ready={isLoaded} />
      </div>
    </>
  );
}
