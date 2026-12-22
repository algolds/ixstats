/**
 * Atomic Economic Components
 *
 * One row per EconomicComponentType (every type has one, asserted in
 * src/tests/server/shared/founding-snapshot.test.ts). Names live in ./display.
 *
 * @module atomic-economic-data/components
 */

import {
  EconomicCategory,
  EconomicComponentType,
  formatComponentName,
  type AtomicEconomicComponent,
} from "./types";

interface EconomicComponentRow {
  description: string;
  stats: [
    category: keyof typeof EconomicCategory,
    effectiveness: number,
    complexity: AtomicEconomicComponent["metadata"]["complexity"],
    maintenanceCost: number,
    staffRequired: number,
    /** Percentage points: -0.5 lowers unemployment by half a point. */
    unemploymentModifier: number,
  ];
  /**
   * Component types, separated by spaces. Each link is written on both components: the test
   * above fails on a misspelled name or a one-sided link.
   */
  synergies: string;
  conflicts: string;
}

const ROWS: Record<EconomicComponentType, EconomicComponentRow> = {
  FREE_MARKET_SYSTEM: {
    description: "Minimal government intervention, market-driven resource allocation",
    stats: ["ECONOMIC_MODEL", 85, "Medium", 25000, 150, -0.5],
    synergies:
      "FLEXIBLE_LABOR FREE_TRADE STARTUP_ECOSYSTEM FINANCE_CENTERED COMPETITIVE_MARKETS RULE_OF_LAW",
    conflicts:
      "PLANNED_ECONOMY PROTECTED_WORKERS PROTECTIONIST MIXED_ECONOMY STATE_CAPITALISM SOCIAL_MARKET_ECONOMY",
  },
  MIXED_ECONOMY: {
    description: "Balance of market forces and government intervention",
    stats: ["ECONOMIC_MODEL", 78, "High", 40000, 200, 0],
    synergies: "BALANCED_TRADE SOCIAL_MARKET_ECONOMY PROTECTED_WORKERS HEALTHCARE_FOCUSED",
    conflicts: "PLANNED_ECONOMY FREE_MARKET_SYSTEM",
  },
  STATE_CAPITALISM: {
    description: "Government controls strategic sectors while allowing market forces in others",
    stats: ["ECONOMIC_MODEL", 72, "High", 60000, 300, 1.2],
    synergies: "EXPORT_ORIENTED MANUFACTURING_LED PLANNED_ECONOMY EXPORT_SUBSIDY",
    conflicts:
      "FREE_MARKET_SYSTEM FLEXIBLE_LABOR FREE_TRADE COMPETITIVE_MARKETS STARTUP_ECOSYSTEM VENTURE_CAPITAL",
  },
  PLANNED_ECONOMY: {
    description: "Government controls all major economic decisions and resource allocation",
    stats: ["ECONOMIC_MODEL", 65, "Medium", 80000, 180, 1.5],
    synergies: "STATE_CAPITALISM PROTECTED_WORKERS IMPORT_SUBSTITUTION",
    conflicts:
      "FREE_MARKET_SYSTEM FLEXIBLE_LABOR FREE_TRADE MIXED_ECONOMY FINANCE_CENTERED PROFESSIONAL_SERVICES SKILL_BASED MERIT_BASED COMPETITIVE_MARKETS STARTUP_ECOSYSTEM PATENT_PROTECTION VENTURE_CAPITAL REAL_ESTATE_FOCUSED",
  },
  SOCIAL_MARKET_ECONOMY: {
    description: "Market economy with strong social safety nets and worker protections",
    stats: ["ECONOMIC_MODEL", 82, "Medium", 70000, 160, -1],
    synergies:
      "PROTECTED_WORKERS UNION_BASED EDUCATION_FIRST MIXED_ECONOMY HEALTHCARE_FOCUSED BALANCED_TRADE GREEN_ECONOMY",
    conflicts: "FLEXIBLE_LABOR GIG_ECONOMY FREE_MARKET_SYSTEM",
  },
  KNOWLEDGE_ECONOMY: {
    description: "Economy driven by knowledge, innovation, and intellectual capital",
    stats: ["ECONOMIC_MODEL", 88, "Medium", 100000, 170, -1.5],
    synergies:
      "TECHNOLOGY_FOCUSED RD_INVESTMENT UNIVERSITY_PARTNERSHIPS SERVICE_BASED EDUCATION_FIRST HIGH_SKILLED_WORKERS RESEARCH_AND_DEVELOPMENT",
    conflicts: "AGRICULTURE_LED EXTRACTION_FOCUSED MANUFACTURING_LED RESOURCE_BASED_ECONOMY",
  },
  INNOVATION_ECONOMY: {
    description: "Economy focused on continuous innovation and technological advancement",
    stats: ["ECONOMIC_MODEL", 90, "Medium", 125000, 160, -2],
    synergies:
      "STARTUP_ECOSYSTEM VENTURE_CAPITAL PATENT_PROTECTION TECHNOLOGY_FOCUSED HIGH_SKILLED_WORKERS RD_INVESTMENT INTELLECTUAL_PROPERTY",
    conflicts: "EXTRACTION_FOCUSED AGRICULTURE_LED PROTECTIONIST",
  },
  RESOURCE_BASED_ECONOMY: {
    description: "Economy dependent on natural resource extraction and export",
    stats: ["ECONOMIC_MODEL", 70, "Medium", 45000, 160, 1],
    synergies:
      "EXPORT_ORIENTED EXTRACTION_FOCUSED MANUFACTURING_LED AGRICULTURE_LED BILATERAL_FOCUS CARBON_INTENSIVE",
    conflicts:
      "KNOWLEDGE_ECONOMY SERVICE_BASED SUSTAINABLE_DEVELOPMENT TECHNOLOGY_FOCUSED EDUCATION_FIRST RD_INVESTMENT UNIVERSITY_PARTNERSHIPS RESEARCH_AND_DEVELOPMENT RENEWABLE_ENERGY CIRCULAR_ECONOMY",
  },
  AGRICULTURE_LED: {
    description: "Economy focused on agricultural production and food security",
    stats: ["SECTOR_FOCUS", 68, "Low", 35000, 120, 1.2],
    synergies: "RESOURCE_BASED_ECONOMY EXPORT_ORIENTED DOMESTIC_FOCUSED",
    conflicts:
      "KNOWLEDGE_ECONOMY TECHNOLOGY_FOCUSED FINANCE_CENTERED INNOVATION_ECONOMY MANUFACTURING_LED SERVICE_BASED EDUCATION_FIRST HIGH_SKILLED_WORKERS RD_INVESTMENT UNIVERSITY_PARTNERSHIPS",
  },
  MANUFACTURING_LED: {
    description: "Economy driven by industrial production and manufacturing",
    stats: ["SECTOR_FOCUS", 75, "High", 55000, 300, -0.5],
    synergies:
      "EXPORT_ORIENTED TECHNOLOGY_FOCUSED SKILL_BASED STATE_CAPITALISM RESOURCE_BASED_ECONOMY UNION_BASED VOCATIONAL_TRAINING PROTECTIONIST EXPORT_SUBSIDY TECH_TRANSFER EXTRACTION_FOCUSED CARBON_INTENSIVE",
    conflicts: "SERVICE_BASED AGRICULTURE_LED TOURISM_BASED KNOWLEDGE_ECONOMY",
  },
  SERVICE_BASED: {
    description: "Economy dominated by service sector activities",
    stats: ["SECTOR_FOCUS", 80, "Medium", 65000, 180, -0.8],
    synergies:
      "FINANCE_CENTERED PROFESSIONAL_SERVICES KNOWLEDGE_ECONOMY TOURISM_BASED REAL_ESTATE_FOCUSED",
    conflicts: "AGRICULTURE_LED EXTRACTION_FOCUSED MANUFACTURING_LED RESOURCE_BASED_ECONOMY",
  },
  TECHNOLOGY_FOCUSED: {
    description: "Economy centered on technology development and digital services",
    stats: ["SECTOR_FOCUS", 92, "Medium", 150000, 170, -2.5],
    synergies:
      "KNOWLEDGE_ECONOMY INNOVATION_ECONOMY STARTUP_ECOSYSTEM MANUFACTURING_LED EXPORT_ORIENTED GIG_ECONOMY HIGH_SKILLED_WORKERS INTELLECTUAL_PROPERTY",
    conflicts: "AGRICULTURE_LED EXTRACTION_FOCUSED RESOURCE_BASED_ECONOMY",
  },
  FINANCE_CENTERED: {
    description: "Economy focused on financial services and banking",
    stats: ["SECTOR_FOCUS", 85, "Low", 90000, 120, -1.2],
    synergies:
      "FREE_MARKET_SYSTEM FREE_TRADE PROFESSIONAL_SERVICES SERVICE_BASED VENTURE_CAPITAL REAL_ESTATE_FOCUSED RULE_OF_LAW",
    conflicts: "PLANNED_ECONOMY PROTECTIONIST AGRICULTURE_LED",
  },
  FLEXIBLE_LABOR: {
    description: "Labor market with minimal restrictions on hiring and firing",
    stats: ["LABOR_SYSTEM", 82, "Low", 20000, 120, -1],
    synergies: "FREE_MARKET_SYSTEM GIG_ECONOMY STARTUP_ECOSYSTEM",
    conflicts:
      "UNION_BASED PROTECTED_WORKERS SOCIAL_MARKET_ECONOMY STATE_CAPITALISM PLANNED_ECONOMY",
  },
  PROTECTED_WORKERS: {
    description: "Strong labor protections and worker rights",
    stats: ["LABOR_SYSTEM", 75, "High", 45000, 300, 0.5],
    synergies:
      "UNION_BASED SOCIAL_MARKET_ECONOMY EDUCATION_FIRST MIXED_ECONOMY PLANNED_ECONOMY HEALTHCARE_FOCUSED",
    conflicts: "FLEXIBLE_LABOR GIG_ECONOMY FREE_MARKET_SYSTEM STARTUP_ECOSYSTEM",
  },
  GIG_ECONOMY: {
    description: "Economy based on short-term contracts and freelance work",
    stats: ["LABOR_SYSTEM", 78, "Medium", 30000, 160, -0.8],
    synergies: "FLEXIBLE_LABOR TECHNOLOGY_FOCUSED STARTUP_ECOSYSTEM",
    conflicts: "UNION_BASED PROTECTED_WORKERS SOCIAL_MARKET_ECONOMY VOCATIONAL_TRAINING",
  },
  EDUCATION_FIRST: {
    description: "Priority on education and human capital development",
    stats: ["LABOR_SYSTEM", 88, "Medium", 100000, 180, -1.8],
    synergies:
      "KNOWLEDGE_ECONOMY SKILL_BASED UNIVERSITY_PARTNERSHIPS SOCIAL_MARKET_ECONOMY PROTECTED_WORKERS EDUCATION_FOCUSED",
    conflicts: "EXTRACTION_FOCUSED AGRICULTURE_LED RESOURCE_BASED_ECONOMY",
  },
  FREE_TRADE: {
    description: "Minimal trade barriers and open international markets",
    stats: ["TRADE_POLICY", 85, "High", 35000, 300, -1.2],
    synergies:
      "FREE_MARKET_SYSTEM EXPORT_ORIENTED FINANCE_CENTERED MULTILATERAL_FOCUS TRADE_FACILITATION",
    conflicts:
      "PROTECTIONIST IMPORT_SUBSTITUTION TRADE_BLOC STATE_CAPITALISM PLANNED_ECONOMY DOMESTIC_FOCUSED EXPORT_SUBSIDY",
  },
  PROTECTIONIST: {
    description: "Trade barriers to protect domestic industries",
    stats: ["TRADE_POLICY", 65, "Medium", 50000, 160, 1.5],
    synergies: "DOMESTIC_FOCUSED IMPORT_SUBSTITUTION MANUFACTURING_LED",
    conflicts:
      "FREE_TRADE EXPORT_ORIENTED FINANCE_CENTERED FREE_MARKET_SYSTEM INNOVATION_ECONOMY MULTILATERAL_FOCUS TRADE_FACILITATION TECH_TRANSFER",
  },
  RD_INVESTMENT: {
    description: "High investment in research and development activities",
    stats: ["INNOVATION", 90, "Medium", 125000, 160, -2],
    synergies:
      "KNOWLEDGE_ECONOMY INNOVATION_ECONOMY UNIVERSITY_PARTNERSHIPS PATENT_PROTECTION RESEARCH_AND_DEVELOPMENT",
    conflicts: "EXTRACTION_FOCUSED AGRICULTURE_LED RESOURCE_BASED_ECONOMY",
  },
  STARTUP_ECOSYSTEM: {
    description: "Supportive environment for new business creation and growth",
    stats: ["INNOVATION", 87, "Medium", 90000, 170, -1.8],
    synergies:
      "INNOVATION_ECONOMY VENTURE_CAPITAL FLEXIBLE_LABOR FREE_MARKET_SYSTEM TECHNOLOGY_FOCUSED GIG_ECONOMY MERIT_BASED COMPETITIVE_MARKETS OPEN_INNOVATION",
    conflicts: "PLANNED_ECONOMY PROTECTED_WORKERS STATE_CAPITALISM",
  },
  UNIVERSITY_PARTNERSHIPS: {
    description: "Strong collaboration between universities and industry",
    stats: ["INNOVATION", 86, "Medium", 80000, 180, -1.6],
    synergies:
      "EDUCATION_FIRST RD_INVESTMENT TECH_TRANSFER KNOWLEDGE_ECONOMY EDUCATION_FOCUSED OPEN_INNOVATION RESEARCH_AND_DEVELOPMENT",
    conflicts: "EXTRACTION_FOCUSED AGRICULTURE_LED RESOURCE_BASED_ECONOMY",
  },
  SUSTAINABLE_DEVELOPMENT: {
    description: "Development that meets present needs without compromising future generations",
    stats: ["RESOURCE_MANAGEMENT", 83, "Low", 70000, 120, -0.8],
    synergies:
      "RENEWABLE_ENERGY CIRCULAR_ECONOMY GREEN_TECHNOLOGY CONSERVATION_FIRST ECO_FRIENDLY GREEN_ECONOMY",
    conflicts: "EXTRACTION_FOCUSED RESOURCE_BASED_ECONOMY CARBON_INTENSIVE LINEAR_ECONOMY",
  },
  EXTRACTION_FOCUSED: {
    description: "Economy centered on natural resource extraction and processing",
    stats: ["RESOURCE_MANAGEMENT", 72, "Medium", 55000, 160, 1.2],
    synergies:
      "RESOURCE_BASED_ECONOMY EXPORT_ORIENTED MANUFACTURING_LED LINEAR_ECONOMY CARBON_INTENSIVE",
    conflicts:
      "SUSTAINABLE_DEVELOPMENT KNOWLEDGE_ECONOMY GREEN_TECHNOLOGY INNOVATION_ECONOMY SERVICE_BASED TECHNOLOGY_FOCUSED TOURISM_BASED EDUCATION_FIRST RD_INVESTMENT UNIVERSITY_PARTNERSHIPS RENEWABLE_ENERGY CIRCULAR_ECONOMY CONSERVATION_FIRST CARBON_NEUTRAL GREEN_ECONOMY",
  },
  RENEWABLE_ENERGY: {
    description: "Focus on renewable energy sources and clean technology",
    stats: ["RESOURCE_MANAGEMENT", 85, "Low", 90000, 120, -1.2],
    synergies:
      "SUSTAINABLE_DEVELOPMENT GREEN_TECHNOLOGY CIRCULAR_ECONOMY CARBON_NEUTRAL GREEN_ECONOMY",
    conflicts: "EXTRACTION_FOCUSED RESOURCE_BASED_ECONOMY CARBON_INTENSIVE",
  },
  CIRCULAR_ECONOMY: {
    description: "Economy focused on reducing waste and reusing resources",
    stats: ["RESOURCE_MANAGEMENT", 84, "Low", 75000, 120, -1],
    synergies: "SUSTAINABLE_DEVELOPMENT GREEN_TECHNOLOGY RENEWABLE_ENERGY ECO_FRIENDLY",
    conflicts: "EXTRACTION_FOCUSED RESOURCE_BASED_ECONOMY LINEAR_ECONOMY",
  },
  DOMESTIC_FOCUSED: {
    description: "Economy oriented toward the home market and domestic consumption",
    stats: ["SECTOR_FOCUS", 70, "Low", 30000, 120, 0.3],
    synergies: "PROTECTIONIST AGRICULTURE_LED IMPORT_SUBSTITUTION",
    conflicts: "EXPORT_ORIENTED FREE_TRADE EXPORT_SUBSIDY",
  },
  TOURISM_BASED: {
    description: "Economy built on international and domestic visitors, hospitality and travel",
    stats: ["SECTOR_FOCUS", 74, "Low", 40000, 120, -0.8],
    synergies: "SERVICE_BASED CONSERVATION_FIRST TRADE_FACILITATION",
    conflicts: "MANUFACTURING_LED EXPORT_ORIENTED EXTRACTION_FOCUSED CARBON_INTENSIVE",
  },
  REAL_ESTATE_FOCUSED: {
    description: "Growth driven by property development, construction and housing markets",
    stats: ["SECTOR_FOCUS", 72, "Medium", 45000, 160, -0.5],
    synergies: "FINANCE_CENTERED SERVICE_BASED RULE_OF_LAW",
    conflicts: "CONSERVATION_FIRST PLANNED_ECONOMY",
  },
  RULE_OF_LAW: {
    description: "Enforceable contracts, secure property rights and impartial commercial courts",
    stats: ["ECONOMIC_MODEL", 88, "High", 60000, 200, -0.6],
    synergies:
      "FREE_MARKET_SYSTEM FINANCE_CENTERED PATENT_PROTECTION INTELLECTUAL_PROPERTY COMPETITIVE_MARKETS PROFESSIONAL_SERVICES MULTILATERAL_FOCUS REAL_ESTATE_FOCUSED",
    conflicts: "",
  },
  UNION_BASED: {
    description: "Collective bargaining through strong trade unions sets wages and conditions",
    stats: ["LABOR_SYSTEM", 74, "Medium", 30000, 160, 0.6],
    synergies: "PROTECTED_WORKERS SOCIAL_MARKET_ECONOMY MANUFACTURING_LED VOCATIONAL_TRAINING",
    conflicts: "FLEXIBLE_LABOR GIG_ECONOMY MERIT_BASED",
  },
  PROFESSIONAL_SERVICES: {
    description:
      "Workforce concentrated in legal, accounting, consulting and other expert services",
    stats: ["LABOR_SYSTEM", 84, "Medium", 55000, 170, -1],
    synergies: "SERVICE_BASED FINANCE_CENTERED HIGH_SKILLED_WORKERS RULE_OF_LAW",
    conflicts: "PLANNED_ECONOMY",
  },
  SKILL_BASED: {
    description: "Hiring and pay built around demonstrated skills and certified competence",
    stats: ["LABOR_SYSTEM", 82, "Medium", 45000, 160, -1],
    synergies: "MANUFACTURING_LED EDUCATION_FIRST VOCATIONAL_TRAINING MERIT_BASED",
    conflicts: "PLANNED_ECONOMY",
  },
  MERIT_BASED: {
    description: "Pay and promotion tied to individual performance rather than seniority",
    stats: ["LABOR_SYSTEM", 83, "Low", 30000, 120, -0.8],
    synergies: "SKILL_BASED HIGH_SKILLED_WORKERS COMPETITIVE_MARKETS STARTUP_ECOSYSTEM",
    conflicts: "UNION_BASED PLANNED_ECONOMY",
  },
  HIGH_SKILLED_WORKERS: {
    description: "A highly educated, highly trained workforce that attracts advanced industries",
    stats: ["LABOR_SYSTEM", 90, "High", 110000, 300, -1.6],
    synergies:
      "KNOWLEDGE_ECONOMY TECHNOLOGY_FOCUSED INNOVATION_ECONOMY EDUCATION_FOCUSED PROFESSIONAL_SERVICES MERIT_BASED",
    conflicts: "AGRICULTURE_LED",
  },
  EDUCATION_FOCUSED: {
    description: "Free, universal schooling that raises literacy and basic skills nationwide",
    stats: ["LABOR_SYSTEM", 86, "Medium", 95000, 180, -1.2],
    synergies: "EDUCATION_FIRST HIGH_SKILLED_WORKERS UNIVERSITY_PARTNERSHIPS HEALTHCARE_FOCUSED",
    conflicts: "",
  },
  HEALTHCARE_FOCUSED: {
    description: "Universal public healthcare that keeps the workforce healthy and productive",
    stats: ["LABOR_SYSTEM", 84, "High", 110000, 250, -0.6],
    synergies: "SOCIAL_MARKET_ECONOMY PROTECTED_WORKERS EDUCATION_FOCUSED MIXED_ECONOMY",
    conflicts: "CARBON_INTENSIVE",
  },
  VOCATIONAL_TRAINING: {
    description: "Apprenticeships and technical schools that train workers for skilled trades",
    stats: ["LABOR_SYSTEM", 83, "Medium", 55000, 170, -1.4],
    synergies: "MANUFACTURING_LED SKILL_BASED UNION_BASED TECH_TRANSFER",
    conflicts: "GIG_ECONOMY",
  },
  BALANCED_TRADE: {
    description: "Trade policy that keeps imports and exports roughly in balance",
    stats: ["TRADE_POLICY", 76, "Low", 30000, 120, -0.3],
    synergies: "MIXED_ECONOMY SOCIAL_MARKET_ECONOMY BILATERAL_FOCUS",
    conflicts: "EXPORT_SUBSIDY",
  },
  EXPORT_SUBSIDY: {
    description: "Grants, tax breaks and cheap credit for exporting firms",
    stats: ["TRADE_POLICY", 70, "Medium", 80000, 160, -0.6],
    synergies: "EXPORT_ORIENTED MANUFACTURING_LED STATE_CAPITALISM",
    conflicts: "FREE_TRADE BALANCED_TRADE DOMESTIC_FOCUSED MULTILATERAL_FOCUS",
  },
  IMPORT_SUBSTITUTION: {
    description: "Building domestic industry to replace goods that were previously imported",
    stats: ["TRADE_POLICY", 64, "High", 65000, 300, 0.8],
    synergies: "PROTECTIONIST PLANNED_ECONOMY DOMESTIC_FOCUSED",
    conflicts: "FREE_TRADE EXPORT_ORIENTED MULTILATERAL_FOCUS TRADE_FACILITATION",
  },
  TRADE_BLOC: {
    description:
      "Membership of a regional bloc with free internal trade and a common external tariff",
    stats: ["TRADE_POLICY", 79, "High", 45000, 220, -0.8],
    synergies: "TRADE_FACILITATION EXPORT_ORIENTED",
    conflicts: "FREE_TRADE BILATERAL_FOCUS",
  },
  BILATERAL_FOCUS: {
    description: "Trade negotiated through one-to-one agreements with chosen partners",
    stats: ["TRADE_POLICY", 73, "Low", 30000, 120, -0.4],
    synergies: "BALANCED_TRADE RESOURCE_BASED_ECONOMY",
    conflicts: "TRADE_BLOC MULTILATERAL_FOCUS",
  },
  MULTILATERAL_FOCUS: {
    description: "Trade governed by broad international agreements and shared rules",
    stats: ["TRADE_POLICY", 81, "High", 45000, 220, -0.9],
    synergies: "FREE_TRADE TRADE_FACILITATION RULE_OF_LAW",
    conflicts: "BILATERAL_FOCUS EXPORT_SUBSIDY IMPORT_SUBSTITUTION PROTECTIONIST",
  },
  TRADE_FACILITATION: {
    description: "Fast customs, simple paperwork and efficient ports and border crossings",
    stats: ["TRADE_POLICY", 86, "Medium", 45000, 160, -0.9],
    synergies: "FREE_TRADE EXPORT_ORIENTED TOURISM_BASED MULTILATERAL_FOCUS TRADE_BLOC",
    conflicts: "IMPORT_SUBSTITUTION PROTECTIONIST",
  },
  COMPETITIVE_MARKETS: {
    description: "Competition law that prevents monopolies and keeps markets open to new firms",
    stats: ["TRADE_POLICY", 85, "Medium", 40000, 160, -1],
    synergies: "FREE_MARKET_SYSTEM STARTUP_ECOSYSTEM MERIT_BASED RULE_OF_LAW",
    conflicts: "STATE_CAPITALISM PLANNED_ECONOMY",
  },
  TECH_TRANSFER: {
    description: "Acquiring foreign technology through licensing, joint ventures and investment",
    stats: ["INNOVATION", 80, "Medium", 60000, 170, -1.2],
    synergies: "UNIVERSITY_PARTNERSHIPS MANUFACTURING_LED VOCATIONAL_TRAINING OPEN_INNOVATION",
    conflicts: "PROTECTIONIST",
  },
  PATENT_PROTECTION: {
    description: "Strong patent law that gives inventors exclusive rights to their inventions",
    stats: ["INNOVATION", 84, "Medium", 50000, 160, -1],
    synergies: "INNOVATION_ECONOMY RD_INVESTMENT VENTURE_CAPITAL INTELLECTUAL_PROPERTY RULE_OF_LAW",
    conflicts: "OPEN_INNOVATION PLANNED_ECONOMY",
  },
  OPEN_INNOVATION: {
    description: "Research results, data and designs shared openly between firms and institutions",
    stats: ["INNOVATION", 82, "Low", 40000, 120, -1.2],
    synergies: "UNIVERSITY_PARTNERSHIPS TECH_TRANSFER STARTUP_ECOSYSTEM RESEARCH_AND_DEVELOPMENT",
    conflicts: "PATENT_PROTECTION INTELLECTUAL_PROPERTY",
  },
  LINEAR_ECONOMY: {
    description: "Make, use and dispose production with little recycling or reuse",
    stats: ["RESOURCE_MANAGEMENT", 66, "Low", 20000, 120, -0.3],
    synergies: "EXTRACTION_FOCUSED CARBON_INTENSIVE",
    conflicts: "CIRCULAR_ECONOMY SUSTAINABLE_DEVELOPMENT ECO_FRIENDLY GREEN_ECONOMY",
  },
  CONSERVATION_FIRST: {
    description: "Protected land and sea areas take priority over resource use and development",
    stats: ["RESOURCE_MANAGEMENT", 78, "Low", 50000, 120, 0.2],
    synergies: "SUSTAINABLE_DEVELOPMENT TOURISM_BASED ECO_FRIENDLY CARBON_NEUTRAL",
    conflicts: "EXTRACTION_FOCUSED REAL_ESTATE_FOCUSED CARBON_INTENSIVE",
  },
  GREEN_TECHNOLOGY: {
    description:
      "Domestic industry building clean energy, efficient machines and low-pollution products",
    stats: ["RESOURCE_MANAGEMENT", 86, "Medium", 100000, 170, -1.3],
    synergies:
      "SUSTAINABLE_DEVELOPMENT RENEWABLE_ENERGY CIRCULAR_ECONOMY RESEARCH_AND_DEVELOPMENT CARBON_NEUTRAL GREEN_ECONOMY",
    conflicts: "EXTRACTION_FOCUSED CARBON_INTENSIVE",
  },
  CARBON_NEUTRAL: {
    description: "A binding target to bring net greenhouse gas emissions to zero",
    stats: ["RESOURCE_MANAGEMENT", 80, "High", 120000, 300, -0.4],
    synergies: "RENEWABLE_ENERGY GREEN_TECHNOLOGY CONSERVATION_FIRST GREEN_ECONOMY",
    conflicts: "CARBON_INTENSIVE EXTRACTION_FOCUSED",
  },
  CARBON_INTENSIVE: {
    description: "Energy and industry powered mainly by coal, oil and gas",
    stats: ["RESOURCE_MANAGEMENT", 68, "Low", 35000, 120, -0.5],
    synergies: "EXTRACTION_FOCUSED MANUFACTURING_LED LINEAR_ECONOMY RESOURCE_BASED_ECONOMY",
    conflicts:
      "SUSTAINABLE_DEVELOPMENT RENEWABLE_ENERGY CARBON_NEUTRAL GREEN_TECHNOLOGY CONSERVATION_FIRST HEALTHCARE_FOCUSED TOURISM_BASED GREEN_ECONOMY ECO_FRIENDLY",
  },
  ECO_FRIENDLY: {
    description: "Everyday environmental standards for waste, packaging and pollution",
    stats: ["RESOURCE_MANAGEMENT", 79, "Low", 35000, 120, -0.2],
    synergies: "CIRCULAR_ECONOMY CONSERVATION_FIRST GREEN_ECONOMY SUSTAINABLE_DEVELOPMENT",
    conflicts: "LINEAR_ECONOMY CARBON_INTENSIVE",
  },
  GREEN_ECONOMY: {
    description:
      "A national strategy that shifts the whole economy toward clean industry and green jobs",
    stats: ["RESOURCE_MANAGEMENT", 84, "Medium", 90000, 170, -1],
    synergies:
      "RENEWABLE_ENERGY GREEN_TECHNOLOGY SUSTAINABLE_DEVELOPMENT CARBON_NEUTRAL ECO_FRIENDLY SOCIAL_MARKET_ECONOMY",
    conflicts: "CARBON_INTENSIVE LINEAR_ECONOMY EXTRACTION_FOCUSED",
  },
  EXPORT_ORIENTED: {
    description: "Focus on producing goods and services for international markets",
    stats: ["TRADE_POLICY", 80, "Low", 60000, 120, -1],
    synergies:
      "FREE_TRADE MANUFACTURING_LED TECHNOLOGY_FOCUSED STATE_CAPITALISM RESOURCE_BASED_ECONOMY AGRICULTURE_LED EXPORT_SUBSIDY TRADE_BLOC TRADE_FACILITATION EXTRACTION_FOCUSED",
    conflicts: "DOMESTIC_FOCUSED PROTECTIONIST TOURISM_BASED IMPORT_SUBSTITUTION",
  },
  VENTURE_CAPITAL: {
    description: "Deep pools of private investment for high-risk, high-growth companies",
    stats: ["INNOVATION", 86, "Medium", 70000, 170, -1.5],
    synergies: "STARTUP_ECOSYSTEM INNOVATION_ECONOMY FINANCE_CENTERED PATENT_PROTECTION",
    conflicts: "PLANNED_ECONOMY STATE_CAPITALISM",
  },
  INTELLECTUAL_PROPERTY: {
    description: "Copyright, trademark and design protection for creative and branded work",
    stats: ["INNOVATION", 83, "Medium", 45000, 160, -0.9],
    synergies: "PATENT_PROTECTION INNOVATION_ECONOMY TECHNOLOGY_FOCUSED RULE_OF_LAW",
    conflicts: "OPEN_INNOVATION",
  },
  RESEARCH_AND_DEVELOPMENT: {
    description: "Publicly funded research institutes doing long-term basic and applied research",
    stats: ["INNOVATION", 88, "High", 130000, 300, -1.6],
    synergies:
      "RD_INVESTMENT UNIVERSITY_PARTNERSHIPS KNOWLEDGE_ECONOMY OPEN_INNOVATION GREEN_TECHNOLOGY",
    conflicts: "RESOURCE_BASED_ECONOMY",
  },
};

function componentTypes(names: string): EconomicComponentType[] {
  return names
    .split(" ")
    .filter(Boolean)
    .map((name) => EconomicComponentType[name as keyof typeof EconomicComponentType]);
}

function toComponent(type: EconomicComponentType, row: EconomicComponentRow) {
  const [category, effectiveness, complexity, maintenanceCost, staffRequired, unemployment] =
    row.stats;
  return {
    id: type.toLowerCase(),
    type,
    name: formatComponentName(type),
    description: row.description,
    effectiveness,
    synergies: componentTypes(row.synergies),
    conflicts: componentTypes(row.conflicts),
    employmentImpact: { unemploymentModifier: unemployment },
    maintenanceCost,
    category: EconomicCategory[category],
    metadata: { complexity, staffRequired },
  } satisfies AtomicEconomicComponent;
}

export const ATOMIC_ECONOMIC_COMPONENTS: Partial<
  Record<EconomicComponentType, AtomicEconomicComponent>
> = Object.fromEntries(
  Object.entries(ROWS).map(([type, row]) => [type, toComponent(type as EconomicComponentType, row)])
);
