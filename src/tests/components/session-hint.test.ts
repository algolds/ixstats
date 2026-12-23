import { applySessionHint } from "~/lib/design/appearance";

const hint = (cookie: string) => {
  const root = document.createElement("html");
  applySessionHint(root, cookie);
  return root.getAttribute("data-session");
};

it("marks a browser with a Clerk session, suffixed cookie or not", () => {
  expect(hint("a=1; __client_uat=1766500000")).toBe("member");
  expect(hint("__client_uat_Ab12-_x=1766500000; b=2")).toBe("member");
});

it("leaves a signed-out browser unmarked", () => {
  expect(hint("__client_uat=0; a=1766500000")).toBeNull();
  expect(hint("")).toBeNull();
});
