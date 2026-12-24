"use client";

import { NavArrowLeft, Xmark } from "iconoir-react";
import { api } from "~/trpc/react";
import { UnifiedCountryFlag } from "~/components/shared/flags/UnifiedCountryFlag";
import { Button } from "~/components/ui/button";

function HeaderFlag({ id, name }: { id: string; name: string }) {
  const { data } = api.countries.getByIdBasic.useQuery({ id });
  if (!data?.flagUrl) return null;
  return (
    <UnifiedCountryFlag
      countryName={name}
      flagUrl={data.flagUrl}
      size="sm"
      showPlaceholder={false}
      showTooltip={false}
    />
  );
}

/** The card's plain header: Back, the nation's flag, a title and Close. */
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
    <header className="border-separator flex min-h-14 shrink-0 items-center gap-2 border-b px-4 py-2">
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
