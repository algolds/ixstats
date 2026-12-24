"use client";

import { NavArrowLeft, Xmark } from "iconoir-react";
import { UnifiedCountryFlag } from "~/components/shared/flags/UnifiedCountryFlag";
import { Button } from "~/components/ui/button";
import { useCardFlag } from "./useCardFlag";

function HeaderFlag({ id, name }: { id: string; name: string }) {
  const { url } = useCardFlag(id, name);
  if (!url) return null;
  return (
    <UnifiedCountryFlag
      countryName={name}
      flagUrl={url}
      size="sm"
      showPlaceholder={false}
      showTooltip={false}
    />
  );
}

/**
 * The card's plain header: Back, the nation's flag, a title and Close. On the phone sheet it sticks 1px high, so no line
 * of the page shows above it.
 */
export function CardPageHeader({
  title,
  country,
  onBack,
  onClose,
}: {
  title: string;
  /** Whose flag to show. */
  country?: { id: string; name: string };
  onBack?: () => void;
  onClose: () => void;
}) {
  return (
    <header className="border-separator max-sm:bg-surface max-sm:z-raised flex min-h-14 shrink-0 items-center gap-2 border-b px-4 py-2 max-sm:sticky max-sm:-top-px">
      {onBack && (
        <Button
          type="button"
          variant="ghost"
          size="icon"
          onClick={onBack}
          aria-label="Back"
          className="-ml-2 shrink-0"
        >
          <NavArrowLeft aria-hidden />
        </Button>
      )}
      {country && <HeaderFlag {...country} />}
      <h2 tabIndex={-1} className="text-title-3 text-label min-w-0 flex-1 truncate outline-none">
        {title}
      </h2>
      {/* The phone sheet has its own Close */}
      <Button
        type="button"
        variant="ghost"
        size="icon"
        onClick={onClose}
        aria-label="Close details"
        className="-mr-2 shrink-0 max-sm:hidden"
      >
        <Xmark aria-hidden />
      </Button>
    </header>
  );
}
