// src/types/marketplace.ts
// Type definitions for IxCards marketplace and auction system
import type { CardInstance } from "./cards-display";

export type { CardInstance } from "./cards-display";

/**
 * Auction listing with current state
 */
export interface AuctionListing {
  id: string;
  cardInstanceId: string;
  /** Server-side only: the market socket does not broadcast it. */
  sellerId?: string;
  sellerName: string;
  startingPrice: number;
  currentBid: number;
  buyoutPrice: number | null;
  endTime: number; // realtime epoch ms (Date.now) — auctions run on wall-clock, NOT IxTime
  bidCount: number;
  isExpired: boolean;
  isFeatured: boolean;
  cardInstance: CardInstance;
  createdAt: Date;
  updatedAt: Date;
}

/**
 * Bid on an auction
 */
export interface Bid {
  id: string;
  auctionId: string;
  /** Server-side only: the market socket does not broadcast it. */
  bidderId?: string;
  bidderName: string;
  amount: number;
  timestamp: number; // realtime epoch ms (Date.now), NOT IxTime
  isAutoBid: boolean;
}

/**
 * WebSocket message types
 */
export type MarketWebSocketMessage =
  | {
      type: "bid";
      data: Bid;
    }
  | {
      type: "auction_complete";
      data: {
        auctionId: string;
        finalPrice: number;
      };
    }
  | {
      type: "price_update";
      data: {
        cardId: string;
        newPrice: number;
      };
    }
  | {
      type: "auction_created";
      data: AuctionListing;
    };
