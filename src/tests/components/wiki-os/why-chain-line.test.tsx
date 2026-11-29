/**
 * Lore groundwork Task 8: the reader's path line and tier badge, and the editor's lore panel. tRPC is mocked at
 * `~/trpc/react`; the line is nothing for a hub, a sister wiki and a loading query.
 */
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";

interface LoreContextData {
  articleId: string | null;
  isHub: boolean;
  nations: { id: string; name: string }[];
  chain: { title: string }[] | null;
  tier: "common_core" | "canon" | "draft" | "future" | "non_canon";
  pending: boolean;
  pendingFrom: LoreContextData["tier"] | null;
  pendingTo: LoreContextData["tier"] | null;
}
interface QueueRow {
  articleId: string;
  viewerOwnsAwaiting: boolean;
  viewerIsSteward: boolean;
}

let mockLore: LoreContextData | undefined;
let mockQueue: QueueRow[] = [];
let mockSignedIn = true;
const mockLoreQuery = jest.fn();
const mockAccept = jest.fn();
const mockReject = jest.fn();
const mockRule = jest.fn();
const invalidate = jest.fn();
const notifyError = jest.fn();
let mutationOptions: Record<string, { onSuccess: () => void; onError: (e: Error) => void }> = {};
let mutationPending = false;

jest.mock("~/trpc/react", () => ({
  api: {
    useUtils: () => ({
      wikios: {
        loreContext: { invalidate },
        tierQueue: { invalidate },
      },
    }),
    wikios: {
      loreContext: {
        useQuery: (input: object, options: object) => {
          mockLoreQuery(input, options);
          const enabled = (options as { enabled?: boolean }).enabled !== false;
          return { data: enabled ? mockLore : undefined };
        },
      },
      tierQueue: { useQuery: () => ({ data: mockQueue }) },
      acceptTier: {
        useMutation: (options: (typeof mutationOptions)[string]) => {
          mutationOptions.accept = options;
          return { mutate: mockAccept, isPending: mutationPending };
        },
      },
      rejectTier: {
        useMutation: (options: (typeof mutationOptions)[string]) => {
          mutationOptions.reject = options;
          return { mutate: mockReject, isPending: false };
        },
      },
      stewardRuleTier: {
        useMutation: (options: (typeof mutationOptions)[string]) => {
          mutationOptions.rule = options;
          return { mutate: mockRule, isPending: false };
        },
      },
    },
  },
}));
jest.mock("~/lib/wiki-os/use-wiki-auth", () => ({
  useWikiAuth: () => ({ isSignedIn: mockSignedIn, isLoaded: true, user: null }),
}));
jest.mock("~/hooks/useNotify", () => ({
  useNotify: () => ({ success: jest.fn(), error: notifyError, info: jest.fn() }),
}));
jest.mock("next/link", () => ({
  __esModule: true,
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

import { WhyChainLine } from "~/components/wiki-os/reader/WhyChainLine";
import { CanonTierBadge } from "~/components/wiki-os/reader/CanonTierBadge";
import { EditorLorePanel } from "~/components/wiki-os/editor/components/EditorLorePanel";

const lore = (over: Partial<LoreContextData> = {}): LoreContextData => ({
  articleId: "a1",
  isHub: false,
  nations: [{ id: "n1", name: "Urcea" }],
  chain: [{ title: "Urcea" }, { title: "Culture of Urcea" }, { title: "Saffron Festival" }],
  tier: "canon",
  pending: false,
  pendingFrom: null,
  pendingTo: null,
  ...over,
});

beforeEach(() => {
  jest.clearAllMocks();
  mockLore = lore();
  mockQueue = [];
  mockSignedIn = true;
  mutationOptions = {};
  mutationPending = false;
});

describe("WhyChainLine", () => {
  it("renders a chain of three steps as three links joined by two separators", () => {
    render(<WhyChainLine title="Saffron Festival" source="ixwiki" />);

    expect(screen.getAllByRole("link")).toHaveLength(3);
    expect(screen.getAllByText("›")).toHaveLength(2);
    expect(screen.getByRole("link", { name: "Culture of Urcea" })).toHaveAttribute(
      "href",
      "/wiki/Culture_of_Urcea"
    );
  });

  it("renders nothing for a hub", () => {
    mockLore = lore({ isHub: true, chain: [{ title: "Urcea" }] });
    const { container } = render(<WhyChainLine title="Urcea" source="ixwiki" />);

    expect(container).toBeEmptyDOMElement();
  });

  it("says plainly that a page with no chain is not connected", () => {
    mockLore = lore({ chain: null });
    render(<WhyChainLine title="Orphan" source="ixwiki" />);

    expect(screen.getByText("Not yet connected to a nation's main page")).toBeInTheDocument();
  });

  it("renders nothing while loading", () => {
    mockLore = undefined;
    const { container } = render(<WhyChainLine title="Saffron Festival" source="ixwiki" />);

    expect(container).toBeEmptyDOMElement();
  });

  it("renders nothing, and does not ask, for a sister wiki", () => {
    const { container } = render(<WhyChainLine title="Saffron Festival" source="iiwiki" />);

    expect(container).toBeEmptyDOMElement();
    expect(mockLoreQuery).toHaveBeenCalledWith(expect.anything(), {
      enabled: false,
      staleTime: 300_000,
    });
  });
});

describe("CanonTierBadge", () => {
  it("renders nothing for canon", () => {
    const { container } = render(<CanonTierBadge tier="canon" />);

    expect(container).toBeEmptyDOMElement();
  });

  it.each([
    ["draft", "Draft"],
    ["future", "Future"],
    ["non_canon", "Non-canon"],
    ["common_core", "Common Core"],
  ] as const)("labels %s as %s", (tier, label) => {
    render(<CanonTierBadge tier={tier} />);

    expect(screen.getByText(label)).toBeInTheDocument();
  });
});

describe("EditorLorePanel", () => {
  it("names the nations when the page has no chain", () => {
    mockLore = lore({
      chain: null,
      nations: [
        { id: "n1", name: "Urcea" },
        { id: "n2", name: "Kir" },
      ],
    });
    render(<EditorLorePanel title="Orphan" />);

    expect(
      screen.getByText(
        "This page isn't linked from Urcea or Kir's main page yet. Link to it from a page on the chain."
      )
    ).toBeInTheDocument();
  });

  it("says so when the page has no chain and no nations", () => {
    mockLore = lore({ chain: null, nations: [] });
    render(<EditorLorePanel title="Orphan" />);

    expect(
      screen.getByText("This page isn't linked from any nation's main page yet.")
    ).toBeInTheDocument();
  });

  it("shows the full pending line alone to a viewer who owns no awaiting nation", () => {
    mockLore = lore({ pending: true, tier: "draft", pendingFrom: "draft", pendingTo: "canon" });
    render(<EditorLorePanel title="Saffron Festival" />);

    expect(screen.getByText("Tier change waiting: Draft to Canon")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Accept" })).toBeNull();
  });

  it("gives an owner of an awaiting nation Accept and Reject with a reason", async () => {
    mockLore = lore({ pending: true, tier: "draft", pendingFrom: "draft", pendingTo: "canon" });
    mockQueue = [{ articleId: "a1", viewerOwnsAwaiting: true, viewerIsSteward: false }];
    render(<EditorLorePanel title="Saffron Festival" />);

    expect(screen.getByText("Tier change waiting: Draft to Canon")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Accept" }));
    expect(mockAccept).toHaveBeenCalledWith({ articleId: "a1" });

    fireEvent.click(screen.getByRole("button", { name: "Reject" }));
    const send = await screen.findByRole("button", { name: "Send rejection" });
    expect(send).toBeDisabled();
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "Not our canon" } });
    await waitFor(() => expect(send).toBeEnabled());
    fireEvent.click(send);
    expect(mockReject).toHaveBeenCalledWith({ articleId: "a1", note: "Not our canon" });
  });

  it("gives a steward who owns no awaiting nation Approve and Decline, not Accept and Reject", async () => {
    mockLore = lore({ pending: true, tier: "draft", pendingFrom: "draft", pendingTo: "canon" });
    mockQueue = [{ articleId: "a1", viewerOwnsAwaiting: false, viewerIsSteward: true }];
    render(<EditorLorePanel title="Saffron Festival" />);

    expect(screen.getByText("Tier change waiting: Draft to Canon")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Accept" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Approve" }));
    fireEvent.click(await screen.findByRole("button", { name: "Approve change" }));
    expect(mockRule).toHaveBeenCalledWith({ articleId: "a1", accept: true, note: undefined });
  });

  it("sends a steward's decline with its note", async () => {
    mockLore = lore({ pending: true, tier: "draft", pendingFrom: "draft", pendingTo: "canon" });
    mockQueue = [{ articleId: "a1", viewerOwnsAwaiting: false, viewerIsSteward: true }];
    render(<EditorLorePanel title="Saffron Festival" />);

    fireEvent.click(screen.getByRole("button", { name: "Decline" }));
    fireEvent.change(await screen.findByRole("textbox"), { target: { value: " Too early " } });
    fireEvent.click(screen.getByRole("button", { name: "Decline change" }));
    expect(mockRule).toHaveBeenCalledWith({ articleId: "a1", accept: false, note: "Too early" });
  });

  it("gives a viewer who is neither owner nor steward the line without buttons", () => {
    mockLore = lore({ pending: true, tier: "draft", pendingFrom: "draft", pendingTo: "canon" });
    mockQueue = [{ articleId: "a1", viewerOwnsAwaiting: false, viewerIsSteward: false }];
    render(<EditorLorePanel title="Saffron Festival" />);

    expect(screen.getByText("Tier change waiting: Draft to Canon")).toBeInTheDocument();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("lets a steward rule on a Common Core change", () => {
    mockLore = lore({
      pending: true,
      tier: "canon",
      pendingFrom: "canon",
      pendingTo: "common_core",
    });
    mockQueue = [{ articleId: "a1", viewerOwnsAwaiting: false, viewerIsSteward: true }];
    render(<EditorLorePanel title="Saffron Festival" />);

    expect(screen.getByRole("button", { name: "Approve" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Decline" })).toBeInTheDocument();
  });

  it("gives no buttons when a Common Core change is pending, which the stewards rule on", () => {
    mockLore = lore({
      pending: true,
      tier: "canon",
      pendingFrom: "canon",
      pendingTo: "common_core",
    });
    mockQueue = [{ articleId: "a1", viewerOwnsAwaiting: true, viewerIsSteward: false }];
    render(<EditorLorePanel title="Saffron Festival" />);

    expect(screen.getByText("Tier change waiting: Canon to Common Core")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Accept" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Reject" })).toBeNull();
  });

  it("disables both buttons while a decision is being saved", () => {
    mockLore = lore({ pending: true, tier: "draft", pendingFrom: "draft", pendingTo: "canon" });
    mockQueue = [{ articleId: "a1", viewerOwnsAwaiting: true, viewerIsSteward: false }];
    mutationPending = true;
    render(<EditorLorePanel title="Saffron Festival" />);

    expect(screen.getByRole("button", { name: "Accept" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Reject" })).toBeDisabled();
  });

  async function openRejectDialog() {
    mockLore = lore({ pending: true, tier: "draft", pendingFrom: "draft", pendingTo: "canon" });
    mockQueue = [{ articleId: "a1", viewerOwnsAwaiting: true, viewerIsSteward: false }];
    render(<EditorLorePanel title="Saffron_Festival" />);
    fireEvent.click(screen.getByRole("button", { name: "Reject" }));
    await screen.findByRole("button", { name: "Send rejection" });
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "Not our canon" } });
  }

  it("closes the reject dialog and refreshes the page's cached lore context on success", async () => {
    await openRejectDialog();

    act(() => mutationOptions.reject!.onSuccess());

    await waitFor(() =>
      expect(screen.queryByRole("button", { name: "Send rejection" })).toBeNull()
    );
    // the query is keyed by the title with spaces, so an underscored title must be invalidated that way
    expect(invalidate).toHaveBeenCalledWith({ title: "Saffron Festival" });
  });

  it("keeps the reject dialog open and shows a toast when the decision is not saved", async () => {
    await openRejectDialog();

    act(() => mutationOptions.reject!.onError(new Error("You do not own a nation")));

    expect(notifyError).toHaveBeenCalledWith("Tier change not saved", "You do not own a nation");
    expect(screen.getByRole("button", { name: "Send rejection" })).toBeInTheDocument();
  });

  it("shows the chain of a connected page with nothing pending", () => {
    render(<EditorLorePanel title="Saffron Festival" />);

    expect(screen.getAllByRole("link")).toHaveLength(3);
    expect(screen.queryByText(/Tier change waiting/)).toBeNull();
  });

  it("renders nothing for a hub with nothing pending", () => {
    mockLore = lore({ isHub: true, chain: [{ title: "Urcea" }] });
    const { container } = render(<EditorLorePanel title="Urcea" />);

    expect(container).toBeEmptyDOMElement();
  });
});
