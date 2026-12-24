import type { ComponentType, Dispatch } from "react";
import type { IconType } from "~/components/mycountry/dossier/CountryActionsHeader";
import type { CardAction, CardNation, CardPage, CardView } from "~/lib/maps/country-card-state";
import type { NeighborTarget } from "../IxWorldMap";

export interface CardPageProps {
  nation: CardNation & { countryId: string };
  view: CardView;
  dispatch: Dispatch<CardAction>;
  onVisit: (target: NeighborTarget) => void;
}

/** The card's pages. The front page lists only what is here. */
export const CARD_PAGES: Partial<
  Record<CardPage, { title: string; icon: IconType; Page: ComponentType<CardPageProps> }>
> = {};
