import { render, screen } from "@testing-library/react";
import { AttentionList } from "~/components/maps/editor/outline/AttentionList";

it("renders its footer actions outside any paragraph (a div in a p breaks hydration)", () => {
  render(
    <AttentionList
      items={[]}
      canSelect={() => true}
      onSelect={jest.fn()}
      footer={
        <div>
          <button type="button">Match shapes to nations by name</button>
        </div>
      }
    />
  );
  expect(screen.getByRole("button", { name: "Match shapes to nations by name" }).closest("p")).toBeNull();
});
