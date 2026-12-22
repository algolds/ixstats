/**
 * Utility for extracting structured builder data from raw wiki text.
 * Uses regex heuristics to find common patterns in nation-states wiki pages.
 */

export interface ExtractedBuilderData {
  government?: {
    headOfState?: string;
    headOfGovernment?: string;
    governmentType?: string;
    legislature?: string;
    departments?: Array<{ name: string; minister?: string }>;
    judicialSystem?: string;
    electoralSystem?: string;
    hasConstitution?: boolean;
    politicalParties?: string[];
    hasSeparationOfPowers?: boolean;
    hasFederalStructure?: boolean;
    hasLocalGovernment?: boolean;
    confidence: number;
  };
  economy?: {
    gdpNominal?: number;
    gdpPPP?: number;
    gdpPerCapita?: number;
    inflationRate?: number;
    unemploymentRate?: number;
    majorIndustries?: string[];
    economicSystem?: string;
    centralBank?: string;
    hasStateOwnedEnterprises?: boolean;
    hasFreeTradeZones?: boolean;
    majorExports?: string[];
    majorImports?: string[];
    tradePartners?: string[];
    hasWelfarePrograms?: boolean;
    hasUniversalHealthcare?: boolean;
    hasPublicEducation?: boolean;
    confidence: number;
  };
  demographics?: {
    population?: number;
    lifeExpectancy?: number;
    literacyRate?: number;
    urbanization?: number;
    ethnicGroups?: string[];
    confidence: number;
  };
  geography?: {
    area?: number;
    continent?: string;
    climate?: string;
    confidence: number;
  };
}
