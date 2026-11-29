/**
 * Lore groundwork Task 9: the canon tier queue in the utilities deck. tRPC is mocked at `~/trpc/react`. Owners get
 * Accept and Reject on a base change they are awaited on; stewards get Approve and Decline on the stewards' rows.
 */
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";

type Tier = "common_core" | "canon" | "draft" | "future" | "non_canon";
interface QueueRow {
  articleId: string;
  title: string;
  currentTier: Tier;
  requested: Tier;
  pendingFrom: Tier | null;
  pendingTo: Tier | null;
  awaitingNations: string[];
  awaitingNationNames: string[];
  byName: string | null;
  revisionId: string | null;
  viewerIsSteward: boolean;
  viewerOwnsAwaiting: boolean;
}

let mockQueue: QueueRow[] = [];
let mockLoading = false;
let mockSignedIn = true;
let mockPending = false;
const mockAccept = jest.fn();
const mockReject = jest.fn();
const mockRule = jest.fn();
const invalidateQueue = jest.fn();
const invalidateLore = jest.fn();
const notifyError = jest.fn();
let options: Record<
  string,
  {
    onSuccess: (result: null, variables: { articleId: string }) => void;
    onError: (e: Error) => void;
  }
> = {};

jest.mock("~/trpc/react", () => {
  const mutation = (key: string, mutate: () => jest.Mock) => ({
    useMutation: (opts: (typeof options)[string]) => {
      options[key] = opts;
      return { mutate: mutate(), isPending: mockPending };
    },
  });
  return {
    api: {
      useUtils: () => ({
        wikios: {
          tierQueue: { invalidate: invalidateQueue },
          loreContext: { invalidate: invalidateLore },
        },
      }),
      wikios: {
        tierQueue: {
          useQuery: () => ({ data: mockLoading ? undefined : mockQueue, isLoading: mockLoading }),
        },
        acceptTier: mutation("accept", () => mockAccept),
        rejectTier: mutation("reject", () => mockReject),
        stewardRuleTier: mutation("rule", () => mockRule),
        restoreArticle: { useMutation: () => ({ mutate: jest.fn() }) },
        getArchivedArticles: { useQuery: () => ({ data: [], isLoading: false }) },
        getAuditLogs: { useQuery: () => ({ data: { logs: [], total: 0 }, isLoading: false }) },
      },
    },
  };
});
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

import { CanonTierQueue } from "~/components/wiki-os/utilities/domain/CanonTierQueue";
import { GovernanceSection } from "~/components/wiki-os/utilities/domain/GovernanceSection";

const row = (over: Partial<QueueRow> = {}): QueueRow => ({
  articleId: "a1",
  title: "Saffron Festival",
  currentTier: "draft",
  requested: "canon",
  pendingFrom: "draft",
  pendingTo: "canon",
  awaitingNations: ["n1"],
  awaitingNationNames: ["Urcea"],
  byName: "Ada",
  revisionId: "r1",
  viewerIsSteward: false,
  viewerOwnsAwaiting: true,
  ...over,
});

beforeEach(() => {
  jest.clearAllMocks();
  mockQueue = [];
  mockLoading = false;
  mockSignedIn = true;
  mockPending = false;
  options = {};
});

describe("CanonTierQueue", () => {
  it("says nothing is waiting when the queue is empty", () => {
    render(<CanonTierQueue />);

    expect(screen.getByText("Nothing is waiting for you.")).toBeInTheDocument();
  });

  it("lists a row with its title link, the change, who asked and how many nations wait", () => {
    mockQueue = [
      row({ awaitingNations: ["n1", "n2"], awaitingNationNames: ["Urcea", "Zaclaria"] }),
    ];
    render(<CanonTierQueue />);

    expect(screen.getByRole("link", { name: "Saffron Festival" })).toHaveAttribute(
      "href",
      "/wiki/Saffron_Festival"
    );
    expect(screen.getByText(/Draft to Canon/)).toBeInTheDocument();
    expect(screen.getByText(/Ada/)).toBeInTheDocument();
    expect(screen.getByText(/Waiting on Urcea, Zaclaria/)).toBeInTheDocument();
  });

  it("gives an owner Accept and Reject, and Reject needs a reason", async () => {
    mockQueue = [row()];
    render(<CanonTierQueue />);

    expect(screen.queryByRole("button", { name: "Approve" })).toBeNull();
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

  it("gives a steward row Approve and Decline with an optional note", async () => {
    mockQueue = [
      row({
        viewerIsSteward: true,
        viewerOwnsAwaiting: false,
        awaitingNations: [],
        awaitingNationNames: [],
      }),
    ];
    render(<CanonTierQueue />);

    expect(screen.queryByRole("button", { name: "Accept" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Approve" }));
    const confirm = await screen.findByRole("button", { name: "Approve change" });
    expect(confirm).toBeEnabled();
    fireEvent.click(confirm);
    expect(mockRule).toHaveBeenCalledWith({ articleId: "a1", accept: true, note: undefined });
  });

  it("gives a steward Approve and Decline on a row still waiting on owners, and no owner pair", async () => {
    mockQueue = [row({ viewerIsSteward: true, viewerOwnsAwaiting: false })];
    render(<CanonTierQueue />);

    expect(screen.getByText(/Waiting on Urcea/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Accept" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Approve" }));
    fireEvent.click(await screen.findByRole("button", { name: "Approve change" }));
    expect(mockRule).toHaveBeenCalledWith({ articleId: "a1", accept: true, note: undefined });
  });

  it("makes the row an owner cannot act on (a base change with Common Core added) actionable for a steward", () => {
    mockQueue = [
      row({
        viewerIsSteward: true,
        viewerOwnsAwaiting: false,
        pendingFrom: "canon",
        pendingTo: "common_core",
      }),
    ];
    render(<CanonTierQueue />);

    expect(screen.getByRole("button", { name: "Approve" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Decline" })).toBeInTheDocument();
  });

  it("gives an owner who is no steward no Approve or Decline", () => {
    mockQueue = [row()];
    render(<CanonTierQueue />);

    expect(screen.queryByRole("button", { name: "Decline" })).toBeNull();
  });

  it("sends a steward's decline with its note", async () => {
    mockQueue = [
      row({
        viewerIsSteward: true,
        viewerOwnsAwaiting: false,
        awaitingNations: [],
        awaitingNationNames: [],
      }),
    ];
    render(<CanonTierQueue />);

    fireEvent.click(screen.getByRole("button", { name: "Decline" }));
    fireEvent.change(await screen.findByRole("textbox"), { target: { value: " Too early " } });
    fireEvent.click(screen.getByRole("button", { name: "Decline change" }));
    expect(mockRule).toHaveBeenCalledWith({ articleId: "a1", accept: false, note: "Too early" });
  });

  it("shows no owner pair for a Common Core change, only the steward pair", () => {
    mockQueue = [
      row({
        viewerIsSteward: true,
        viewerOwnsAwaiting: true,
        pendingFrom: "canon",
        pendingTo: "common_core",
      }),
    ];
    render(<CanonTierQueue />);

    expect(screen.queryByRole("button", { name: "Accept" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Reject" })).toBeNull();
    expect(screen.getByRole("button", { name: "Approve" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Decline" })).toBeInTheDocument();
  });

  it("shows both pairs for a steward who also owns an awaiting nation on a base change", () => {
    mockQueue = [row({ viewerIsSteward: true, viewerOwnsAwaiting: true })];
    render(<CanonTierQueue />);

    expect(screen.getAllByRole("button")).toHaveLength(4);
  });

  it("disables every button while a decision is being saved", () => {
    mockQueue = [row({ viewerIsSteward: true })];
    mockPending = true;
    render(<CanonTierQueue />);

    for (const button of screen.getAllByRole("button")) expect(button).toBeDisabled();
  });

  it("invalidates the queue and the page's lore context on success", () => {
    mockQueue = [row()];
    render(<CanonTierQueue />);

    options.accept!.onSuccess(null, { articleId: "a1" });
    expect(invalidateQueue).toHaveBeenCalled();
    expect(invalidateLore).toHaveBeenCalledWith({ title: "Saffron Festival" });
  });

  it("does not carry a cancelled note into the next decision", async () => {
    mockQueue = [row({ viewerIsSteward: true })];
    render(<CanonTierQueue />);

    fireEvent.click(screen.getByRole("button", { name: "Decline" }));
    fireEvent.change(await screen.findByRole("textbox"), { target: { value: "Too early" } });
    fireEvent.keyDown(screen.getByRole("textbox"), { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("textbox")).toBeNull());

    fireEvent.click(screen.getByRole("button", { name: "Approve" }));
    expect(await screen.findByRole("textbox")).toHaveValue("");
    fireEvent.click(screen.getByRole("button", { name: "Approve change" }));
    expect(mockRule).toHaveBeenCalledWith({ articleId: "a1", accept: true, note: undefined });
  });

  it("keeps the dialog open and notifies when the rejection fails", async () => {
    mockQueue = [row()];
    render(<CanonTierQueue />);
    fireEvent.click(screen.getByRole("button", { name: "Reject" }));
    fireEvent.change(await screen.findByRole("textbox"), { target: { value: "No" } });

    options.reject!.onError(new Error("Forbidden"));
    expect(notifyError).toHaveBeenCalledWith("Tier change not saved", "Forbidden");
    expect(screen.getByRole("button", { name: "Send rejection" })).toBeInTheDocument();
  });

  it("asks a signed-out reader to sign in", () => {
    mockSignedIn = false;
    render(<CanonTierQueue />);

    expect(screen.getByText("Sign in to see tier changes.")).toBeInTheDocument();
  });
});

describe("GovernanceSection canon tier card", () => {
  it("shows a neutral badge instead of a count when signed out", () => {
    mockSignedIn = false;
    render(<GovernanceSection searchFilter="" />);

    const card = screen.getByRole("radio", { name: /Canon tier changes/ });
    expect(within(card).queryByText(/waiting/)).toBeNull();
    expect(within(card).getByText("Sign in")).toBeInTheDocument();
  });

  it("shows a Canon tier changes card with the waiting count that opens the queue", () => {
    mockQueue = [row(), row({ articleId: "a2", title: "Other" })];
    render(<GovernanceSection searchFilter="" />);

    const card = screen.getByRole("radio", { name: /Canon tier changes/ });
    expect(within(card).getByText("2 waiting")).toBeInTheDocument();
    fireEvent.click(card);
    expect(screen.getByRole("link", { name: "Saffron Festival" })).toBeInTheDocument();
  });
});
