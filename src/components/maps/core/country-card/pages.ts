import { Bank, Community, GraphUp, Map, OpenBook } from "iconoir-react";
import type { ComponentType, Dispatch } from "react";
import type { IconType } from "~/components/mycountry/dossier/CountryActionsHeader";
import type { CardAction, CardNation, CardPage, CardView } from "~/lib/maps/country-card-state";
import type { OverlayLoad } from "~/hooks/useMapDataBatched";
import type { MapOverlayFeatures, NeighborTarget } from "../IxWorldMap";
import { ArticlePage } from "./ArticlePage";
import { EconomyPage } from "./EconomyPage";
import { LandPage } from "./LandPage";
import { RelationsPage } from "./RelationsPage";
import { StatePage } from "./StatePage";

/** Limits the map to one continent or region. */
export interface GeographyFilter {
  type: "continent" | "region";
  value: string;
}

export interface CardPageProps {
  nation: CardNation & { countryId: string };
  view: CardView;
  dispatch: Dispatch<CardAction>;
  /** The provinces and cities the map has loaded, every nation's. */
  overlayFeatures?: MapOverlayFeatures;
  overlayLoad: OverlayLoad;
  /** The nations and territories the map draws, by id. */
  mappedIds?: ReadonlySet<string>;
  /** Shows a province or city on the map; the card stays as it is. */
  onFlyTo: (lng: number, lat: number) => void;
  onVisit: (target: NeighborTarget) => void;
  onGeographyFilter: (filter: GeographyFilter) => void;
}

/** The card's pages. The front page lists only what is here. */
export const CARD_PAGES: Partial<
  Record<CardPage, { title: string; icon: IconType; Page: ComponentType<CardPageProps> }>
> = {
  article: { title: "Article", icon: OpenBook, Page: ArticlePage },
  economy: { title: "Economy", icon: GraphUp, Page: EconomyPage },
  state: { title: "State", icon: Bank, Page: StatePage },
  relations: { title: "Relations", icon: Community, Page: RelationsPage },
  land: { title: "Land", icon: Map, Page: LandPage },
};
