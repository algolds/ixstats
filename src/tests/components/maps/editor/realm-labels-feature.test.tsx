import { fireEvent, render, screen } from "@testing-library/react";
import { RealmLabelInspector } from "~/components/maps/editor/inspector/RealmLabelInspector";
import { stubResizeObserver } from "~/tests/helpers/resize-observer";

const create = jest.fn();
const update = jest.fn(async () => ({}));
const mutation = (fn: jest.Mock) => ({ mutate: fn, mutateAsync: fn, isPending: false });

jest.mock("~/hooks/useNotify", () => ({ useNotify: () => ({ error: jest.fn(), success: jest.fn() }) }));
jest.mock("~/trpc/react", () => ({
  api: {
    useUtils: () => ({
      geoFeatures: { listRealmLabels: { invalidate: jest.fn() }, getAllMapLabels: { invalidate: jest.fn() } },
    }),
    geoFeatures: {
      listRealmLabels: {
        useQuery: () => ({
          data: [{ id: "l1", text: "Mare Nostrum", labelType: "sea", rank: "major", coordinates: [1, 2] }],
        }),
      },
      createRealmLabel: { useMutation: () => mutation(create) },
      updateRealmLabel: { useMutation: () => mutation(update) },
      deleteRealmLabel: { useMutation: () => mutation(jest.fn()) },
    },
  },
}));

beforeAll(stubResizeObserver);

describe("realm labels in the inspector", () => {
  it("adds a new label at the map's centre", () => {
    render(<RealmLabelInspector realm="ostrava" focus={{ kind: "new" }} centre={() => [10, 20]} onDone={jest.fn()} />);
    fireEvent.change(screen.getByLabelText("Text"), { target: { value: "Gulf of Ost" } });
    fireEvent.click(screen.getByRole("button", { name: "Add at map centre" }));
    expect(create).toHaveBeenCalledWith({
      realm: "ostrava",
      text: "Gulf of Ost",
      labelType: "ocean",
      coordinates: [10, 20],
      rank: "major",
    });
  });

  it("moves an existing label to the map's centre", () => {
    render(<RealmLabelInspector realm="ostrava" focus={{ kind: "label", id: "l1" }} centre={() => [3, 4]} onDone={jest.fn()} />);
    expect(screen.getByDisplayValue("Mare Nostrum")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Move to map centre" }));
    expect(update).toHaveBeenCalledWith({ realm: "ostrava", labelId: "l1", coordinates: [3, 4] });
  });
});
