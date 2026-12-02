import { fireEvent, render, screen } from "@testing-library/react";
import { ImportSheet } from "~/components/maps/editor/import/ImportSheet";
import { stubResizeObserver } from "~/tests/helpers/resize-observer";

const replace = jest.fn();
let search = "realm=ostrava&edit&import";
jest.mock("next/navigation", () => ({
  useRouter: () => ({ replace }),
  usePathname: () => "/maps",
  useSearchParams: () => new URLSearchParams(search),
}));
jest.mock("next/dynamic", () => () => function Wizard({ realmId }: { realmId: string }) {
  return <p>Border import for {realmId}</p>;
});

beforeAll(stubResizeObserver);

describe("the editor's Import flow", () => {
  it("starts on the realm's borders when no nation is selected, and keeps nation imports closed", () => {
    render(<ImportSheet realmId="r1" nationName={null} onImportRegions={jest.fn()} onImportGeoJSON={jest.fn()} />);
    expect(screen.getByText("Border import for r1")).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: /A nation's regions/ })).toBeDisabled();
  });

  it("hands a nation's region import to the region importer and closes", () => {
    const onImportRegions = jest.fn();
    render(<ImportSheet realmId="r1" nationName="Caphiria" onImportRegions={onImportRegions} onImportGeoJSON={jest.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "Choose a file for Caphiria" }));
    expect(onImportRegions).toHaveBeenCalled();
    expect(replace).toHaveBeenCalledWith("/maps?realm=ostrava&edit");
  });

  it("stays closed without the import flag in the address", () => {
    search = "realm=ostrava&edit";
    render(<ImportSheet realmId="r1" nationName={null} onImportRegions={jest.fn()} onImportGeoJSON={jest.fn()} />);
    expect(screen.queryByText("Import")).not.toBeInTheDocument();
  });
});
