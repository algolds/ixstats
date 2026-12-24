import { GraphUp, Map, OpenBook } from "iconoir-react";
import type { ComponentType, Dispatch } from "react";
import type { IconType } from "~/components/mycountry/dossier/CountryActionsHeader";
import type { CardAction, CardNation, CardPage, CardView } from "~/lib/maps/country-card-state";
import type { NeighborTarget } from "../IxWorldMap";
import { ArticlePage } from "./ArticlePage";
import { EconomyPage } from "./EconomyPage";
import { LandPage } from "./LandPage";

/** Limits the map to one continent or region. */
export interface GeographyFilter {
  type: "continent" | "region";
  value: string;
}

export interface CardPageProps {
  nation: CardNation & { countryId: string };
  view: CardView;
  dispatch: Dispatch<CardAction>;
  onVisit: (target: NeighborTarget) => void;
  onGeographyFilter: (filter: GeographyFilter) => void;
}

/** The card's pages. The front page lists only what is here. */
export const CARD_PAGES: Partial<
  Record<CardPage, { title: string; icon: IconType; Page: ComponentType<CardPageProps> }>
> = {
  article: { title: "Article", icon: OpenBook, Page: ArticlePage },
  economy: { title: "Economy", icon: GraphUp, Page: EconomyPage },
  land: { title: "Land", icon: Map, Page: LandPage },
};
