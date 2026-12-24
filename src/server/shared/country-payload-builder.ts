import * as z from "zod";
import { imageUrlSchema } from "./image-url-schema";

// Object values may be undefined: superjson preserves `undefined` keys from the client
// (e.g. `parentDepartmentId: undefined`); JSON serialization drops them on write.
type JsonValue =
  string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue | undefined };

const jsonLiteralSchema = z.union([z.string(), z.number(), z.boolean(), z.null()]);

const jsonValueSchema: z.ZodType<JsonValue> = z.lazy(() =>
  z.union([
    jsonLiteralSchema,
    z.array(jsonValueSchema),
    z.record(z.string(), jsonValueSchema.optional()),
  ])
);

const jsonRecordSchema = z.record(z.string(), jsonValueSchema.optional());

/** An image address, or "" for none. */
const optionalImageUrl = imageUrlSchema.or(z.literal("")).optional();

/** National identity fields shared by the builder payload and country creation. */
const nationalIdentityFieldsSchema = z.object({
  countryName: z.string().max(2_000).optional(),
  officialName: z.string().max(2_000).optional(),
  governmentType: z.string().max(2_000).optional(),
  motto: z.string().max(2_000).optional(),
  mottoNative: z.string().max(2_000).optional(),
  capitalCity: z.string().max(2_000).optional(),
  largestCity: z.string().max(2_000).optional(),
  demonym: z.string().max(2_000).optional(),
  nationalReligion: z.string().max(2_000).optional(),
  currency: z.string().max(2_000).optional(),
  currencySymbol: z.string().max(2_000).optional(),
  officialLanguages: z.string().max(2_000).optional(),
  nationalLanguage: z.string().max(2_000).optional(),
  nationalAnthem: z.string().max(2_000).optional(),
  nationalDay: z.string().max(2_000).optional(),
  nationalSport: z.string().max(2_000).optional(),
  nationalAnimal: z.string().max(2_000).optional(),
  nationalBird: z.string().max(2_000).optional(),
  nationalFish: z.string().max(2_000).optional(),
  founders: z.string().max(2_000).optional(),
  nationalFlower: z.string().max(2_000).optional(),
  nationalDish: z.string().max(2_000).optional(),
  nationalFruit: z.string().max(2_000).optional(),
  nationalDrink: z.string().max(2_000).optional(),
  nationalInstrument: z.string().max(2_000).optional(),
  nationalSymbol: z.string().max(2_000).optional(),
  nationalAnimalImage: optionalImageUrl,
  nationalBirdImage: optionalImageUrl,
  nationalFishImage: optionalImageUrl,
  foundersImage: optionalImageUrl,
  nationalFlowerImage: optionalImageUrl,
  nationalDishImage: optionalImageUrl,
  nationalFruitImage: optionalImageUrl,
  nationalDrinkImage: optionalImageUrl,
  nationalInstrumentImage: optionalImageUrl,
  nationalSymbolImage: optionalImageUrl,
  callingCode: z.string().max(2_000).optional(),
  internetTLD: z.string().max(2_000).optional(),
  drivingSide: z.string().max(2_000).optional(),
  timeZone: z.string().max(2_000).optional(),
  isoCode: z.string().max(2_000).optional(),
  coordinatesLatitude: z.string().max(2_000).optional(),
  coordinatesLongitude: z.string().max(2_000).optional(),
  emergencyNumber: z.string().max(2_000).optional(),
  postalCodeFormat: z.string().max(2_000).optional(),
  weekStartDay: z.string().max(2_000).optional(),
  leader: z.string().max(2_000).optional(),
});

/**
 * Shared Zod schema for economic inputs submitted through Country Builder / Editor.
 */
export const countryEconomicInputsSchema = z
  .object({
    coreIndicators: z
      .object({
        totalPopulation: z.number().min(0),
        gdpPerCapita: z.number().min(0),
        nominalGDP: z.number().min(0),
        realGDPGrowthRate: z.number().optional(),
        inflationRate: z.number().optional(),
        currencyExchangeRate: z.number().optional(),
      })
      .passthrough()
      .optional(),
    laborEmployment: z
      .object({
        laborForceParticipationRate: z.number().min(0).max(100),
        unemploymentRate: z.number().min(0).max(100),
        totalWorkforce: z.number().optional(),
        employmentRate: z.number().optional(),
        averageWorkweekHours: z.number().optional(),
        minimumWage: z.number().optional(),
        averageAnnualIncome: z.number().optional(),
      })
      .passthrough()
      .optional(),
    fiscalSystem: z
      .object({
        taxRevenueGDPPercent: z.number().optional(),
        governmentSpendingGDPPercent: z.number().optional(),
        governmentRevenueTotal: z.number().optional(),
        taxRevenuePerCapita: z.number().optional(),
        governmentBudgetGDPPercent: z.number().optional(),
        budgetDeficitSurplus: z.number().optional(),
        internalDebtGDPPercent: z.number().optional(),
        externalDebtGDPPercent: z.number().optional(),
        totalDebtGDPRatio: z.number().optional(),
        debtPerCapita: z.number().optional(),
        interestRates: z.number().optional(),
        debtServiceCosts: z.number().optional(),
        salesTaxRate: z.number().optional(),
      })
      .passthrough()
      .optional(),
    demographics: z
      .object({
        urbanPopulationPercent: z.number().min(0).max(100).optional(),
        lifeExpectancy: z.number().optional(),
        literacyRate: z.number().min(0).max(100).optional(),
        populationGrowthRate: z.number().optional(),
        urbanRuralSplit: z
          .object({
            urban: z.number(),
            rural: z.number(),
          })
          .passthrough()
          .optional(),
        ageDistribution: z
          .array(
            z
              .object({
                group: z.string().optional(),
                percent: z.number().optional(),
                percentage: z.number().optional(),
                color: z.string().optional(),
              })
              .passthrough()
          )
          .optional(),
        educationLevels: z
          .array(
            z
              .object({
                level: z.string().optional(),
                percent: z.number().optional(),
                percentage: z.number().optional(),
                color: z.string().optional(),
              })
              .passthrough()
          )
          .optional(),
        regions: z.array(jsonRecordSchema).optional(),
      })
      .passthrough()
      .optional(),
    incomeWealth: z
      .object({
        giniIndex: z.number().min(0).max(100).optional(),
        povertyRate: z.number().optional(),
        incomeInequalityGini: z.number().optional(),
        socialMobilityIndex: z.number().optional(),
        economicClasses: z
          .array(
            z
              .object({
                class: z.string().optional(),
                name: z.string().optional(),
                percent: z.number().optional(),
                percentage: z.number().optional(),
                income: z.number().optional(),
              })
              .passthrough()
          )
          .optional(),
      })
      .passthrough()
      .optional(),
    governmentSpending: z
      .object({
        totalSpending: z.number().optional(),
        spendingGDPPercent: z.number().optional(),
        spendingPerCapita: z.number().optional(),
        spendingCategories: z
          .array(
            z
              .object({
                name: z.string().optional(),
                amount: z.number().optional(),
                percent: z.number().optional(),
              })
              .passthrough()
          )
          .optional(),
      })
      .passthrough()
      .optional(),
    nationalIdentity: nationalIdentityFieldsSchema.passthrough().optional(),
    geography: z
      .object({
        continent: z.string().optional(),
        region: z.string().optional(),
      })
      .passthrough()
      .optional(),
    flagUrl: optionalImageUrl,
    coatOfArmsUrl: optionalImageUrl,
  })
  .passthrough()
  .optional();

export const countryGovernmentComponentSchema = z
  .object({
    componentType: z.string(),
    effectivenessScore: z.number().min(0).max(100).optional(),
    implementationCost: z.number().optional(),
    maintenanceCost: z.number().optional(),
    requiredCapacity: z.number().min(0).max(100).optional(),
    isActive: z.boolean().optional(),
    notes: z.string().optional(),
  })
  .passthrough();
export const countryTaxSystemInputSchema = z
  .object({
    taxSystemName: z.string().optional(),
    taxAuthority: z.string().optional(),
    fiscalYear: z.string().optional(),
    taxCode: z.string().optional(),
    baseRate: z.number().optional(),
    progressiveTax: z.boolean().optional(),
    totalTaxRate: z.number().optional(),
    flatTaxRate: z.number().optional(),
    alternativeMinTax: z.boolean().optional(),
    alternativeMinRate: z.number().optional(),
    taxHolidays: z.string().optional(),
    complianceRate: z.number().optional(),
    collectionEfficiency: z.number().optional(),
    lastReform: z.string().optional(),
    taxSystem: jsonValueSchema.optional(),
    categories: jsonValueSchema.optional(),
    brackets: jsonValueSchema.optional(),
    exemptions: jsonValueSchema.optional(),
    deductions: jsonValueSchema.optional(),
    selectedAtomicTaxComponents: z.array(z.string()).optional(),
    isValid: z.boolean().optional(),
    errors: jsonValueSchema.optional(),
  })
  .passthrough();

export const countryGovernmentStructureInputSchema = z
  .object({
    governmentName: z.string().optional(),
    governmentType: z.string().optional(),
    headOfState: z.string().optional(),
    headOfGovernment: z.string().optional(),
    legislatureName: z.string().optional(),
    executiveName: z.string().optional(),
    judicialName: z.string().optional(),
    totalBudget: z.number().optional(),
    fiscalYear: z.string().optional(),
    budgetCurrency: z.string().optional(),
    structure: jsonValueSchema.optional(),
    departments: jsonValueSchema.optional(),
    budgetAllocations: jsonValueSchema.optional(),
    revenueSources: jsonValueSchema.optional(),
    selectedComponents: z.array(z.string()).optional(),
    isValid: z.boolean().optional(),
    errors: jsonValueSchema.optional(),
  })
  .passthrough();

export const countryEconomyBuilderStateSchema = z
  .object({
    selectedAtomicComponents: z.array(z.string()).optional(),
    sectors: jsonValueSchema.optional(),
    structure: jsonValueSchema.optional(),
    laborMarket: jsonValueSchema.optional(),
    demographics: jsonValueSchema.optional(),
    tradeSystem: jsonValueSchema.optional(),
    errors: jsonValueSchema.optional(),
    validation: jsonValueSchema.optional(),
    isValid: z.boolean().optional(),
    version: z.string().optional(),
  })
  .passthrough();
