/** The shape of a nation's diplomatic choices and of their summed effects. */

export interface DiplomaticChoice {
  id: string;
  countryId: string;
  type:
    | "establish_embassy"
    | "upgrade_embassy"
    | "close_embassy"
    | "sign_treaty"
    | "break_treaty"
    | "cultural_exchange"
    | "diplomatic_message"
    | "share_intelligence"
    | "trade_agreement"
    | "alliance_formation"
    | "sanctions"
    | "mediation"
    | "cultural_exchange_initiated"
    | "cultural_exchange_joined"
    | "cultural_scenario_response"
    | "cultural_exchange_success"
    | "cultural_exchange_failure"
    | "create_cultural_exchange"
    | "join_cultural_exchange"
    | "complete_cultural_exchange"
    | "cancel_cultural_exchange"
    | "generate_cultural_scenario"
    | "respond_to_cultural_scenario"
    | "vote_on_cultural_exchange"
    | "upload_cultural_artifact";
  targetCountry: string;
  targetCountryId: string;
  details: Record<string, any>;
  timestamp: string;
  ixTimeTimestamp: number;
  actorType?: "player" | "npc" | "system";
  contextSummary?: string;
  metadata?: Record<string, unknown>;
}

export interface CumulativeEffects {
  reputationModifier: number; // -50 to +50
  trustLevel: number; // 0-100
  predictability: number; // 0-100 (consistent policy?)
  aggressiveness: number; // 0-100 (expansionist?)
  cooperativeness: number; // 0-100 (diplomatic?)
  culturalDiplomacyScore: number; // 0-100 (cultural engagement level)
  exchangeSuccessRate: number; // 0-100 (% of successful exchanges)
  historicalPatterns: {
    favorsAlliances: boolean;
    prefersTrade: boolean;
    culturallyActive: boolean;
    interventionist: boolean;
    isolationist: boolean;
    multilateral: boolean;
  };
}
