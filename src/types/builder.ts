import type {
  TaxSystemInput,
  TaxCategoryInput,
  TaxBracketInput,
  TaxExemptionInput,
  TaxDeductionInput,
} from "~/types/tax-system";

interface TaxRates {
  personalIncomeTaxRates: { bracket: number; rate: number }[];
  corporateTaxRates: { size: string; rate: number }[];
  salesTaxRate: number;
  propertyTaxRate: number;
  payrollTaxRate: number;
  exciseTaxRates: { type: string; rate: number }[];
  wealthTaxRate: number;
  income: { bracket: number; rate: number }[];
  corporate: { size: string; rate: number }[];
  sales: number;
}

export interface FiscalSystemData {
  taxRevenueGDPPercent: number;
  governmentRevenueTotal: number;
  taxRevenuePerCapita: number;
  taxRates: TaxRates;
  governmentBudgetGDPPercent: number;
  budgetDeficitSurplus: number;
  governmentSpendingByCategory: { category: string; amount: number; percent: number }[];
  internalDebtGDPPercent: number;
  externalDebtGDPPercent: number;
  totalDebtGDPRatio: number;
  debtPerCapita: number;
  interestRates: number;
  debtServiceCosts: number;
  incomeTaxRate: number;
  corporateTaxRate: number;
  salesTaxRate: number;
  progressiveTaxation: boolean;
  balancedBudgetRule: boolean;
  debtCeiling: number;
  antiAvoidance: boolean;
}

export interface TaxBuilderState {
  taxSystem: TaxSystemInput;
  categories: TaxCategoryInput[];
  brackets: Record<string, TaxBracketInput[]>;
  exemptions: TaxExemptionInput[];
  deductions: Record<string, TaxDeductionInput[]>;
  selectedAtomicTaxComponents?: string[];
  isValid: boolean;
  errors: Record<string, any>;
}
