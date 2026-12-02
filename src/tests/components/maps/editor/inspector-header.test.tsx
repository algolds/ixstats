import { fireEvent, render, screen } from "@testing-library/react";
import { InspectorHeader } from "~/components/maps/editor/inspector/InspectorHeader";

describe("inspector header", () => {
  it("renders the title as a level-2 heading with the kind under it", () => {
    render(<InspectorHeader title="Caphiria" kind="Your nation" />);
    expect(screen.getByRole("heading", { level: 2, name: "Caphiria" })).toBeInTheDocument();
    expect(screen.getByText("Your nation")).toBeInTheDocument();
  });

  it("calls onClose from the Close button", () => {
    const onClose = jest.fn();
    render(<InspectorHeader title="Caphiria" kind="Your nation" onClose={onClose} />);
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("has no Close button without onClose", () => {
    render(<InspectorHeader title="Caphiria" kind="Your nation" />);
    expect(screen.queryByRole("button", { name: "Close" })).not.toBeInTheDocument();
  });

  it("shows the badge beside the kind", () => {
    render(<InspectorHeader title="Caphiria" kind="Your nation" badge={<span>Claimed</span>} />);
    expect(screen.getByText("Claimed")).toBeInTheDocument();
  });
});
