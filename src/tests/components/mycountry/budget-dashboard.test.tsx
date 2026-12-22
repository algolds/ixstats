/**
 * The National budget tab (owner decision 1). The fiscal
 * balance weighs allocations against revenue (nothing records spending, so no utilization); the year's policy
 * maintenance shows as spending; the revenue chart says when nothing is recorded; a nation with no departments is
 * told so, and no hint sends anyone to a Country Editor step that does not exist.
 * WP-B2: revenue is the nation's one figure (`nationalRevenue`: saved rates on today's GDP, else the founding total),
 * never the sum of the founding RevenueSource rows.
 */
import "react";
import { fireEvent, render, screen } from "@testing-library/react";

const mockMutate: Record<string, jest.Mock> = {};
function mockMutation(name: string) {
  return () => {
    mockMutate[name] ??= jest.fn();
    return { mutate: mockMutate[name], isPending: false };
  };
}
const mockData: { gov: unknown } = { gov: null };

jest.mock("~/trpc/react", () => {
  const invalidate = { invalidate: jest.fn() };
  return {
    api: {
      useUtils: () => ({
        government: { getFullByCountryId: invalidate, getByCountryId: invalidate },
        mycountry: { getFirstSteps: invalidate },
      }),
      government: {
        getFullByCountryId: { useQuery: () => ({ data: mockData.gov, isSuccess: true }) },
        getPolicyMaintenance: {
          useQuery: (_input: object, opts: { enabled: boolean }) => ({
            data: opts.enabled ? { 2043: 1_500_000_000 } : undefined,
          }),
        },
        createStructure: { useMutation: mockMutation("createStructure") },
      },
    },
  };
});
jest.mock("~/hooks/useNotify", () => ({
  useNotify: () => ({ success: jest.fn(), error: jest.fn() }),
}));
// Charts measure their container, which jsdom cannot do; the tab's text is what is under test.
jest.mock("recharts", () => {
  const Stub = ({ children }: { children?: React.ReactNode }) => <div>{children}</div>;
  return new Proxy({}, { get: () => Stub });
});

import { NationClockProvider } from "~/hooks/useNationClock";
import { ixnayReader, sixTimesReader } from "~/tests/fixtures/realm-readers";
import { currentBudgetYear } from "~/lib/government/budget-year";
import { BudgetManagementDashboard } from "~/components/mycountry/domains/government/BudgetManagementDashboard";
import { CreateGovernmentStructureButton } from "~/components/mycountry/domains/government/CreateGovernmentStructureButton";
import { nationalRevenue } from "~/lib/economy/national-revenue";

/** A nation with no tax rate saved: its founding revenue stands in. */
const foundingRevenue = (total: number) => nationalRevenue({ governmentRevenueTotal: total });

const department = (id: string, name: string) => ({
  id,
  name,
  category: "Health",
  ministerTitle: "Minister",
  minister: null,
  color: "#6366f1",
});
const allocation = (departmentId: string, allocatedPercent: number) => ({
  id: `a-${departmentId}`,
  departmentId,
  budgetYear: 2043,
  allocatedPercent,
  allocatedAmount: (10e9 * allocatedPercent) / 100,
  spentAmount: 0,
});
const government = (revenue: number) => ({
  id: "gs",
  governmentName: "Government of Testland",
  totalBudget: 10e9,
  budgetCurrency: "USD",
  departments: [
    department("health", "Ministry of Health"),
    department("roads", "Ministry of Roads"),
  ],
  budgetAllocations: [allocation("health", 70), allocation("roads", 50)],
  revenueSources:
    revenue > 0
      ? [{ id: "r", name: "Income tax", category: "Direct Tax", revenueAmount: revenue }]
      : [],
});

/** The nation's realm clock stands in April 2043: budget year 2043. */
const nationClock = ixnayReader(() => Date.UTC(2043, 3, 1));
const renderInNation = (ui: React.ReactElement) =>
  render(ui, {
    wrapper: ({ children }) => (
      <NationClockProvider value={nationClock}>{children}</NationClockProvider>
    ),
  });
beforeEach(() => {
  for (const key of Object.keys(mockMutate)) delete mockMutate[key];
});

// Radix tabs switch on mouse down
const openView = (name: string) =>
  fireEvent.mouseDown(screen.getByRole("tab", { name }), { button: 0, ctrlKey: false });

describe("the National budget tab", () => {
  it("weighs allocations against revenue and shows the year's maintenance, with no utilization", () => {
    mockData.gov = government(10e9);
    renderInNation(
      <BudgetManagementDashboard countryId="testland" revenue={foundingRevenue(10e9)} />
    );
    // 12B allocated against 10B of revenue: a deficit, never "Surplus" from an unrecorded spend
    expect(screen.getAllByText("High deficit").length).toBeGreaterThan(0);
    expect(screen.queryByText("Surplus")).toBeNull();
    expect(screen.getByText("Policy maintenance")).toBeInTheDocument();
    expect(screen.getByText("15.0% of the year's budget")).toBeInTheDocument();
    openView("Analysis");
    expect(screen.queryByText(/utilization rate|efficiency score/i)).toBeNull();
    expect(document.body.textContent).not.toMatch(/Country Editor/);
  });

  it("shows no maintenance figure, rather than 0, to a viewer who may not read it", () => {
    const { totalBudget: _hidden, ...visitorView } = government(10e9);
    mockData.gov = visitorView;
    renderInNation(
      <BudgetManagementDashboard countryId="testland" revenue={foundingRevenue(10e9)} />
    );
    expect(screen.getByText("Policy maintenance").parentElement).toHaveTextContent(
      "Policy maintenance–"
    );
  });

  it("shows the saved tax rates on today's GDP as revenue, not the founding revenue rows", () => {
    // Founding rows say 999B; a 20% income tax on 100B of GDP yields 3.6B (fallback income weight 0.18).
    mockData.gov = government(999e9);
    const revenue = nationalRevenue({
      currentTotalGdp: 100e9,
      governmentRevenueTotal: 999e9,
      fiscalSystem: { personalIncomeTaxRates: JSON.stringify({ incomeRate: 20 }) },
    });
    renderInNation(<BudgetManagementDashboard countryId="testland" revenue={revenue} />);
    expect(screen.getByText("3.6B")).toBeInTheDocument();
    expect(screen.getByText("Your tax rates on today's GDP")).toBeInTheDocument();
    expect(screen.queryByText("999.0B")).toBeNull();
    // 12B allocated against 3.6B of revenue
    expect(screen.getAllByText("High deficit").length).toBeGreaterThan(0);
    openView("Revenue");
    expect(screen.getByText("Income tax")).toBeInTheDocument();
  });

  it("says when no revenue is recorded instead of drawing an empty chart", () => {
    mockData.gov = government(0);
    renderInNation(<BudgetManagementDashboard countryId="testland" revenue={foundingRevenue(0)} />);
    expect(
      screen.getByText("No revenue sources are recorded for this government yet.")
    ).toBeInTheDocument();
    expect(screen.getAllByText("No revenue recorded").length).toBeGreaterThan(0);
  });

  it("tells the owner of a nation with no government so, without a dead hint", () => {
    mockData.gov = null;
    renderInNation(<BudgetManagementDashboard countryId="testland" revenue={foundingRevenue(0)} />);
    expect(screen.getByText(/This government has no departments yet/)).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/Country Editor/);
  });
});

describe("the create government action", () => {
  it("sends only the nation; the server reads its revenue", () => {
    render(<CreateGovernmentStructureButton countryId="testland" />);
    fireEvent.click(screen.getByRole("button", { name: "Create government structure" }));
    expect(mockMutate.createStructure).toHaveBeenCalledWith({ countryId: "testland" });
  });
});

describe("budget years on the nation's calendar", () => {
  it("labels the budget year with the realm calendar's year, not the shared timeline's", () => {
    const frost = sixTimesReader();
    const year = currentBudgetYear(frost.now());
    const gov = government(10e9);
    mockData.gov = {
      ...gov,
      budgetAllocations: gov.budgetAllocations.map((a) => ({ ...a, budgetYear: year })),
    };
    render(<BudgetManagementDashboard countryId="testland" revenue={foundingRevenue(10e9)} />, {
      wrapper: ({ children }) => (
        <NationClockProvider value={frost}>{children}</NationClockProvider>
      ),
    });
    expect(screen.getByRole("combobox", { name: "Budget year" })).toHaveTextContent("812 AE");
    expect(screen.getByText(/812 AE FY/)).toBeInTheDocument();
    expect(document.body.textContent).not.toContain(String(year));
  });
});

describe("a budget carried forward more than four years", () => {
  it("shows its year in the year picker (it was blank, its year not among the offered ones)", () => {
    const reader = ixnayReader();
    const year = currentBudgetYear(reader.now());
    const gov = government(10e9);
    mockData.gov = {
      ...gov,
      budgetAllocations: gov.budgetAllocations.map((a) => ({ ...a, budgetYear: year - 8 })),
    };
    render(<BudgetManagementDashboard countryId="testland" revenue={foundingRevenue(10e9)} />, {
      wrapper: ({ children }) => (
        <NationClockProvider value={reader}>{children}</NationClockProvider>
      ),
    });
    expect(screen.getByRole("combobox", { name: "Budget year" })).toHaveTextContent(
      String(year - 8)
    );
  });
});
