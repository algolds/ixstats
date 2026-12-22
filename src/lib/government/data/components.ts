import type { ComponentType } from "@prisma/client";
import { getSynergyPartners } from "../synergy-table";
import type { AtomicGovernmentComponent } from "./types";

interface GovernmentComponentRow {
  name: string;
  description: string;
  stats: [
    category: string,
    effectiveness: number,
    complexity: AtomicGovernmentComponent["metadata"]["complexity"],
    maintenanceCost: number,
    staffRequired: number,
  ];
}

const ROWS: Partial<Record<ComponentType, GovernmentComponentRow>> = {
  // Power Distribution
  CENTRALIZED_POWER: {
    name: "Centralized Power Structure",
    description: "Central government controls most policy decisions and administration",
    stats: ["general", 85, "Medium", 50000, 25],
  },
  FEDERAL_SYSTEM: {
    name: "Federal Power Distribution",
    description: "Power shared between national and regional governments with defined spheres",
    stats: ["governance", 78, "High", 75000, 40],
  },
  CONFEDERATE_SYSTEM: {
    name: "Confederate System",
    description: "Loose alliance of autonomous regions with minimal central authority",
    stats: ["governance", 65, "Low", 40000, 15],
  },
  UNITARY_SYSTEM: {
    name: "Unitary Government",
    description: "Single level of government with local administration as extensions",
    stats: ["governance", 82, "Medium", 45000, 10],
  },
  // Decision Process
  DEMOCRATIC_PROCESS: {
    name: "Democratic Decision Making",
    description: "Decisions made through elected representatives and majority rule",
    stats: ["process", 75, "Medium", 60000, 12],
  },
  AUTOCRATIC_PROCESS: {
    name: "Autocratic Decision Making",
    description: "Centralized decision making by a single leader or small group",
    stats: ["process", 88, "High", 40000, 20],
  },
  TECHNOCRATIC_PROCESS: {
    name: "Technocratic Decision Making",
    description: "Decisions based on expert knowledge and technical competence",
    stats: ["process", 85, "High", 70000, 20],
  },
  CONSENSUS_PROCESS: {
    name: "Consensus Decision Making",
    description: "Decisions require broad agreement among stakeholders",
    stats: ["process", 70, "Low", 80000, 5],
  },
  OLIGARCHIC_PROCESS: {
    name: "Oligarchic Decision Making",
    description: "Small group of elites controls decision making processes",
    stats: ["process", 80, "Medium", 45000, 10],
  },
  // Legitimacy Sources
  ELECTORAL_LEGITIMACY: {
    name: "Electoral Legitimacy",
    description: "Authority derived from free and fair elections",
    stats: ["legitimacy", 80, "Medium", 70000, 11],
  },
  TRADITIONAL_LEGITIMACY: {
    name: "Traditional Legitimacy",
    description: "Authority based on historical customs and established traditions",
    stats: ["legitimacy", 75, "Medium", 30000, 10],
  },
  PERFORMANCE_LEGITIMACY: {
    name: "Performance Legitimacy",
    description: "Authority based on effective governance and policy outcomes",
    stats: ["legitimacy", 85, "High", 80000, 20],
  },
  CHARISMATIC_LEGITIMACY: {
    name: "Charismatic Legitimacy",
    description: "Authority based on personal qualities and leadership appeal",
    stats: ["legitimacy", 82, "Medium", 90000, 10],
  },
  RELIGIOUS_LEGITIMACY: {
    name: "Religious Legitimacy",
    description: "Authority derived from religious or spiritual mandate",
    stats: ["legitimacy", 78, "Medium", 40000, 10],
  },
  INSTITUTIONAL_LEGITIMACY: {
    name: "Institutional Legitimacy",
    description: "Authority based on trust in lasting institutions and the offices they create",
    stats: ["legitimacy", 82, "High", 60000, 14],
  },
  // Institution Components
  PROFESSIONAL_BUREAUCRACY: {
    name: "Professional Bureaucracy",
    description: "Merit-based civil service with standardized procedures",
    stats: ["administration", 88, "High", 100000, 20],
  },
  MILITARY_ADMINISTRATION: {
    name: "Military Administration",
    description: "Government administration controlled by military hierarchy",
    stats: ["administration", 85, "High", 60000, 20],
  },
  INDEPENDENT_JUDICIARY: {
    name: "Independent Judiciary",
    description: "Autonomous court system free from political interference",
    stats: ["administration", 90, "High", 80000, 20],
  },
  PARTISAN_INSTITUTIONS: {
    name: "Partisan Institutions",
    description: "Government institutions staffed based on political loyalty",
    stats: ["administration", 70, "Low", 50000, 5],
  },
  TECHNOCRATIC_AGENCIES: {
    name: "Technocratic Agencies",
    description: "Specialized agencies run by technical experts",
    stats: ["administration", 92, "High", 120000, 20],
  },
  // Control Mechanisms
  RULE_OF_LAW: {
    name: "Rule of Law",
    description: "Legal framework with consistent application and enforcement",
    stats: ["legal", 92, "High", 90000, 20],
  },
  SURVEILLANCE_SYSTEM: {
    name: "Surveillance System",
    description: "Monitoring and information gathering apparatus",
    stats: ["security", 85, "High", 80000, 20],
  },
  ECONOMIC_INCENTIVES: {
    name: "Economic Incentives",
    description: "Material rewards and punishments to ensure compliance",
    stats: ["economic", 80, "Medium", 70000, 11],
  },
  PLANNED_ECONOMY: {
    name: "Central Economic Planning",
    description: "State planners set production targets, prices and investment for the economy",
    stats: ["economic", 68, "High", 110000, 35],
  },
  SOCIAL_PRESSURE: {
    name: "Social Pressure",
    description: "Community norms and peer influence for behavioral control",
    stats: ["social", 75, "Medium", 30000, 10],
  },
  MILITARY_ENFORCEMENT: {
    name: "Military Enforcement",
    description: "Use of military force to maintain order and compliance",
    stats: ["security", 90, "High", 80000, 20],
  },
  // Administrative Efficiency Components
  DIGITAL_GOVERNMENT: {
    name: "Digital Government",
    description: "Government services delivered through digital platforms",
    stats: ["technology", 88, "High", 100000, 20],
  },
  E_GOVERNANCE: {
    name: "E-Governance",
    description: "Electronic governance and citizen participation systems",
    stats: ["technology", 85, "High", 90000, 20],
  },
  ADMINISTRATIVE_DECENTRALIZATION: {
    name: "Administrative Decentralization",
    description: "Delegation of administrative functions to local levels",
    stats: ["administration", 82, "Medium", 70000, 10],
  },
  MERIT_BASED_SYSTEM: {
    name: "Merit-Based System",
    description: "Government positions filled based on merit and qualifications",
    stats: ["administration", 90, "High", 85000, 20],
  },
  PERFORMANCE_MANAGEMENT: {
    name: "Performance Management",
    description: "Systematic monitoring and improvement of government performance",
    stats: ["administration", 87, "High", 80000, 20],
  },
  QUALITY_ASSURANCE: {
    name: "Quality Assurance",
    description: "Systematic quality control and improvement processes",
    stats: ["administration", 85, "High", 75000, 20],
  },
  STRATEGIC_PLANNING: {
    name: "Strategic Planning",
    description: "Long-term strategic planning and policy coordination",
    stats: ["planning", 88, "High", 85000, 20],
  },
  RISK_MANAGEMENT: {
    name: "Risk Management",
    description: "Systematic identification and mitigation of government risks",
    stats: ["planning", 83, "Medium", 70000, 10],
  },
  // Social Policy Components
  WELFARE_STATE: {
    name: "Welfare State",
    description: "Comprehensive social welfare and safety net programs",
    stats: ["social", 85, "High", 100000, 20],
  },
  UNIVERSAL_HEALTHCARE: {
    name: "Universal Healthcare",
    description: "Healthcare system providing coverage for all citizens",
    stats: ["social", 88, "High", 110000, 20],
  },
  PUBLIC_EDUCATION: {
    name: "Public Education",
    description: "Comprehensive public education system",
    stats: ["social", 86, "High", 95000, 20],
  },
  SOCIAL_SAFETY_NET: {
    name: "Social Safety Net",
    description: "Programs providing basic security and support",
    stats: ["social", 84, "Medium", 80000, 10],
  },
  WORKER_PROTECTION: {
    name: "Worker Protection",
    description: "Labor laws and regulations protecting workers rights",
    stats: ["social", 82, "Medium", 70000, 10],
  },
  ENVIRONMENTAL_PROTECTION: {
    name: "Environmental Protection",
    description: "Policies and regulations protecting the environment",
    stats: ["environment", 80, "Medium", 75000, 10],
  },
  CULTURAL_PRESERVATION: {
    name: "Cultural Preservation",
    description: "Programs preserving and promoting cultural heritage",
    stats: ["cultural", 75, "Medium", 55000, 10],
  },
  MINORITY_RIGHTS: {
    name: "Minority Rights",
    description: "Protection and promotion of minority group rights",
    stats: ["social", 83, "Medium", 65000, 10],
  },
  // International Relations Components
  MULTILATERAL_DIPLOMACY: {
    name: "Multilateral Diplomacy",
    description: "Diplomatic engagement through international organizations and forums",
    stats: ["diplomacy", 85, "High", 90000, 20],
  },
  BILATERAL_RELATIONS: {
    name: "Bilateral Relations",
    description: "Direct diplomatic relations between two nations",
    stats: ["diplomacy", 82, "Medium", 75000, 10],
  },
  REGIONAL_INTEGRATION: {
    name: "Regional Integration",
    description: "Economic and political integration within a region",
    stats: ["diplomacy", 88, "High", 100000, 20],
  },
  INTERNATIONAL_LAW: {
    name: "International Law",
    description: "Adherence to international legal frameworks and treaties",
    stats: ["legal", 87, "High", 80000, 20],
  },
  DEVELOPMENT_AID: {
    name: "Development Aid",
    description: "Foreign assistance programs for economic and social development",
    stats: ["diplomacy", 80, "Medium", 80000, 10],
  },
  HUMANITARIAN_INTERVENTION: {
    name: "Humanitarian Intervention",
    description: "Military or diplomatic intervention to prevent humanitarian crises",
    stats: ["diplomacy", 75, "Medium", 110000, 13],
  },
  TRADE_AGREEMENTS: {
    name: "Trade Agreements",
    description: "International trade agreements and economic partnerships",
    stats: ["economic", 85, "High", 65000, 20],
  },
  SECURITY_ALLIANCES: {
    name: "Security Alliances",
    description: "Military and security cooperation agreements",
    stats: ["security", 88, "High", 120000, 20],
  },
  // Innovation and Development Components
  RESEARCH_AND_DEVELOPMENT: {
    name: "Research and Development",
    description: "Government investment in scientific research and technological development",
    stats: ["innovation", 90, "High", 130000, 20],
  },
  INNOVATION_ECOSYSTEM: {
    name: "Innovation Ecosystem",
    description: "Supportive environment for innovation and entrepreneurship",
    stats: ["innovation", 92, "High", 120000, 20],
  },
  TECHNOLOGY_TRANSFER: {
    name: "Technology Transfer",
    description: "Programs facilitating technology sharing and adoption",
    stats: ["innovation", 85, "High", 90000, 20],
  },
  ENTREPRENEURSHIP_SUPPORT: {
    name: "Entrepreneurship Support",
    description: "Programs supporting business creation and development",
    stats: ["economic", 88, "High", 100000, 20],
  },
  INTELLECTUAL_PROPERTY: {
    name: "Intellectual Property",
    description: "Legal framework protecting intellectual property rights",
    stats: ["legal", 83, "Medium", 75000, 10],
  },
  STARTUP_INCUBATION: {
    name: "Startup Incubation",
    description: "Programs providing support and resources for new businesses",
    stats: ["innovation", 86, "High", 95000, 20],
  },
  DIGITAL_INFRASTRUCTURE: {
    name: "Digital Infrastructure",
    description: "National digital infrastructure and connectivity systems",
    stats: ["technology", 89, "High", 140000, 20],
  },
  SMART_CITIES: {
    name: "Smart Cities",
    description: "Technology-integrated urban development and management",
    stats: ["technology", 87, "High", 160000, 20],
  },
  // Crisis Management Components
  EMERGENCY_RESPONSE: {
    name: "Emergency Response",
    description: "Rapid response systems for emergencies and disasters",
    stats: ["crisis", 90, "High", 100000, 20],
  },
  DISASTER_PREPAREDNESS: {
    name: "Disaster Preparedness",
    description: "Systems and plans for disaster prevention and mitigation",
    stats: ["crisis", 85, "High", 90000, 20],
  },
  PANDEMIC_MANAGEMENT: {
    name: "Pandemic Management",
    description: "Public health systems for managing disease outbreaks",
    stats: ["crisis", 88, "High", 110000, 20],
  },
  CYBERSECURITY: {
    name: "Cybersecurity",
    description: "Protection of digital infrastructure and information systems",
    stats: ["security", 92, "High", 120000, 20],
  },
  COUNTER_TERRORISM: {
    name: "Counter-Terrorism",
    description: "Systems and policies for preventing and combating terrorism",
    stats: ["security", 86, "High", 105000, 20],
  },
  CRISIS_COMMUNICATION: {
    name: "Crisis Communication",
    description: "Systems for effective communication during crises",
    stats: ["crisis", 84, "Medium", 75000, 10],
  },
  RECOVERY_PLANNING: {
    name: "Recovery Planning",
    description: "Systems for post-crisis recovery and reconstruction",
    stats: ["planning", 82, "Medium", 80000, 10],
  },
  RESILIENCE_BUILDING: {
    name: "Resilience Building",
    description: "Building societal and institutional resilience to shocks",
    stats: ["planning", 87, "High", 95000, 20],
  },
};

function toComponent(type: ComponentType, row: GovernmentComponentRow): AtomicGovernmentComponent {
  const [category, effectiveness, complexity, maintenanceCost, staffRequired] = row.stats;
  return {
    id: type.toLowerCase(),
    type,
    name: row.name,
    description: row.description,
    effectiveness,
    maintenanceCost,
    category,
    metadata: { complexity, staffRequired },
    ...getSynergyPartners(type),
  };
}

/**
 * Every defined government component. `synergies` and `conflicts` come from the shared
 * synergy table (`~/lib/government/synergy-table`), never from the rows.
 */
export const ATOMIC_COMPONENTS: Partial<Record<ComponentType, AtomicGovernmentComponent>> =
  Object.fromEntries(
    Object.entries(ROWS).map(([type, row]) => [type, toComponent(type as ComponentType, row)])
  );
