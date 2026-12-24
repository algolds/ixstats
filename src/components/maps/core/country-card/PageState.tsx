import type { ReactNode } from "react";
import { Button } from "~/components/ui/button";
import { Skeleton } from "~/components/ui/skeleton";

/** A card page's data: placeholders while it loads, what failed with a way to retry, else the page itself. */
export function PageState({
  loading,
  error,
  subject,
  message,
  onRetry,
  children,
}: {
  loading: boolean;
  error: boolean;
  /** What the page shows, in a sentence's middle: "relations". */
  subject: string;
  /** What to say of a failure that has a better explanation. */
  message?: string;
  onRetry: () => void;
  children: ReactNode;
}) {
  if (loading) {
    return (
      <div role="status" aria-label={`Loading ${subject}`} className="space-y-3">
        <Skeleton className="h-11" />
        <Skeleton className="h-11" />
        <Skeleton className="h-11" />
      </div>
    );
  }
  if (error) {
    return (
      <div role="alert" className="flex flex-col items-start gap-3">
        <p className="text-body text-label-secondary">{message ?? `Couldn't load ${subject}.`}</p>
        <Button type="button" variant="outline" onClick={onRetry}>
          Try again
        </Button>
      </div>
    );
  }
  return children;
}
