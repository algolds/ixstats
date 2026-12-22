type TaxComponentCategory =
  | "Collection Methods"
  | "Revenue Strategies"
  | "Compliance Systems"
  | "Incentive Structures"
  | "Administration";

/**
 * Tax components a nation can have active, by id (`TaxComponent` rows store the id). Each costs
 * upkeep and staff; the category and id decide its effect on revenue in ../atomic-utils.
 */
const TAX_COMPONENTS: Record<
  string,
  [category: TaxComponentCategory, maintenanceCost: number, staffRequired: number]
> = {
  digital_filing: ["Collection Methods", 50000, 15],
  withholding_system: ["Collection Methods", 40000, 25],
  real_time_reporting: ["Collection Methods", 80000, 35],
  mobile_payment: ["Collection Methods", 45000, 12],
  blockchain_ledger: ["Collection Methods", 100000, 45],
  automated_verification: ["Collection Methods", 70000, 30],
  biometric_auth: ["Collection Methods", 60000, 20],
  progressive_tax: ["Revenue Strategies", 35000, 18],
  flat_tax: ["Revenue Strategies", 20000, 10],
  vat: ["Revenue Strategies", 50000, 40],
  carbon_tax: ["Revenue Strategies", 60000, 35],
  wealth_tax: ["Revenue Strategies", 55000, 30],
  land_value_tax: ["Revenue Strategies", 40000, 25],
  financial_transaction_tax: ["Revenue Strategies", 50000, 28],
  digital_services_tax: ["Revenue Strategies", 45000, 22],
  luxury_tax: ["Revenue Strategies", 30000, 15],
  resource_extraction_tax: ["Revenue Strategies", 42000, 20],
  audit_system: ["Compliance Systems", 90000, 50],
  risk_based_auditing: ["Compliance Systems", 85000, 40],
  whistleblower_rewards: ["Compliance Systems", 25000, 8],
  third_party_reporting: ["Compliance Systems", 55000, 32],
  tax_education: ["Compliance Systems", 40000, 20],
  simplified_filing: ["Compliance Systems", 45000, 25],
  taxpayer_assistance: ["Compliance Systems", 70000, 60],
  rd_credits: ["Incentive Structures", 40000, 22],
  green_credits: ["Incentive Structures", 45000, 25],
  small_business_relief: ["Incentive Structures", 30000, 15],
  export_incentives: ["Incentive Structures", 38000, 18],
  investment_zones: ["Incentive Structures", 65000, 35],
  apprenticeship_credits: ["Incentive Structures", 28000, 12],
  childcare_credits: ["Incentive Structures", 32000, 14],
  education_credits: ["Incentive Structures", 35000, 18],
  innovation_incentives: ["Incentive Structures", 42000, 24],
  entrepreneurship_incentives: ["Incentive Structures", 33000, 16],
  e_filing_infrastructure: ["Administration", 100000, 50],
  tax_courts: ["Administration", 95000, 75],
  advanced_analytics: ["Administration", 90000, 45],
  integrated_systems: ["Administration", 110000, 60],
  taxpayer_portal: ["Administration", 70000, 35],
  regional_offices: ["Administration", 85000, 100],
  appeals_process: ["Administration", 55000, 40],
  international_cooperation: ["Administration", 68000, 35],
};

export const ATOMIC_TAX_COMPONENTS = Object.fromEntries(
  Object.entries(TAX_COMPONENTS).map(([id, [category, maintenanceCost, staffRequired]]) => [
    id,
    { id, category, maintenanceCost, staffRequired },
  ])
);
