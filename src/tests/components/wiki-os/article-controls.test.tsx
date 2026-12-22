/**
 * The reader's own article controls (useArticleControls): a collapsed part opens from its Show button, whatever it is
 * made of, a sortable table sorts from its headers (dates, numbers, text, spanning cells, pinned rows) and a link into
 * a collapsed part opens it. The article's own text never changes.
 */
import { useRef } from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { useArticleControls } from "~/components/wiki-os/reader/useArticleControls";

function Article({ html }: { html: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useArticleControls(ref, html, null);
  return <div ref={ref} data-testid="article" dangerouslySetInnerHTML={{ __html: html }} />;
}

const show = (html: string) => {
  render(<Article html={html} />);
  return screen.getByTestId("article");
};

describe("collapsible parts", () => {
  it.each([
    [
      "a list under a heading",
      `<div class="mw-collapsible mw-collapsed"><div>List</div><ul class="mw-collapsible-content"><li>a</li></ul></div>`,
    ],
    [
      "a block of plain text",
      `<div class="mw-collapsible mw-collapsed">Only text <b>here</b></div>`,
    ],
    [
      "a table with a caption",
      `<table class="mw-collapsible mw-collapsed"><caption>Scores</caption><tbody><tr><td>1</td></tr></tbody></table>`,
    ],
    [
      "a table without one",
      `<table class="mw-collapsible mw-collapsed"><tbody><tr><th>Head</th></tr><tr><td>1</td></tr></tbody></table>`,
    ],
    ["a list", `<ul class="mw-collapsible mw-collapsed"><li>a</li><li>b</li></ul>`],
  ])("opens and closes %s, leaving its text alone", (_name, html) => {
    const plain = document.createElement("div");
    plain.innerHTML = html;
    const article = show(html);
    const part = article.querySelector(".mw-collapsible")!;
    const button = screen.getByRole("button", { name: "Show" });
    expect(button).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(button);
    expect(part).not.toHaveClass("mw-collapsed");
    expect(button).toHaveAccessibleName("Hide");
    expect(button).toHaveAttribute("aria-expanded", "true");
    fireEvent.click(button);
    expect(part).toHaveClass("mw-collapsed");
    expect(article.textContent).toBe(plain.textContent);
  });

  it("leaves a navbox to its own title, and opens the part a link points into", () => {
    window.location.hash = "#note";
    Element.prototype.scrollIntoView = jest.fn();
    const article = show(
      `<div class="navbox"><table class="mw-collapsible mw-collapsed"><tbody><tr><th class="navbox-title">Nav</th></tr></tbody></table></div>
       <div class="mw-collapsible mw-collapsed" id="notes"><p>Notes</p><div class="mw-collapsible-content"><p id="note">n</p></div></div>`
    );
    expect(screen.getAllByRole("button")).toHaveLength(1);
    expect(article.querySelector("#notes")).not.toHaveClass("mw-collapsed");
    fireEvent.click(screen.getByText("Nav"));
    expect(article.querySelector(".navbox")).toHaveClass("wikios-navbox-expanded");
    window.location.hash = "";
  });
});

describe("sortable tables", () => {
  const table = (head: string, rows: string) =>
    show(`<table class="sortable"><tbody>${head}${rows}</tbody></table>`);
  const firstCells = (article: HTMLElement) =>
    Array.from(article.querySelectorAll("tr"))
      .slice(1)
      .map((row) => row.cells[0]!.textContent);
  const row = (...cells: string[]) =>
    `<tr>${cells.map((cell) => `<td>${cell}</td>`).join("")}</tr>`;

  it("sorts up, down, then back to the page's order, by click or key", () => {
    const article = table(
      "<tr><th>Name</th></tr>",
      row("b") + row("Élan") + row("a10") + row("a9")
    );
    const header = screen.getByRole("columnheader", { name: "Name" });
    fireEvent.click(header);
    expect(firstCells(article)).toEqual(["a9", "a10", "b", "Élan"]);
    expect(header).toHaveAttribute("aria-sort", "ascending");
    fireEvent.keyDown(header, { key: "Enter" });
    expect(firstCells(article)).toEqual(["Élan", "b", "a10", "a9"]);
    fireEvent.click(header);
    expect(firstCells(article)).toEqual(["b", "Élan", "a10", "a9"]);
    expect(header).toHaveAttribute("aria-sort", "none");
  });

  it.each([
    ["numbers", ["1,200", "$90", "−5", "7%", "—"], ["−5", "7%", "$90", "1,200", "—"]],
    [
      "dates",
      ["12 March 2020", "January 4, 1999", "May 2020", "2020-03-02"],
      ["January 4, 1999", "2020-03-02", "12 March 2020", "May 2020"],
    ],
    [
      "given sort values",
      [`<span data-sort-value="2">x</span>`, `<span data-sort-value="1">y</span>`],
      ["y", "x"],
    ],
  ])("sorts %s by value", (_name, cells, sorted) => {
    const article = table("<tr><th>Value</th></tr>", cells.map((cell) => row(cell)).join(""));
    fireEvent.click(screen.getByRole("columnheader", { name: "Value" }));
    expect(firstCells(article)).toEqual(sorted);
  });

  it("keeps spanning cells with their rows and pinned rows in place, and leaves unsortable headers alone", () => {
    const article = table(
      `<tr><th>Team</th><th>Won</th><th class="unsortable">Note</th></tr>`,
      `<tr><td rowspan="2">North</td><td>3</td><td>x</td></tr><tr><td>1</td><td>y</td></tr>` +
        row("South", "2", "z") +
        `<tr class="sortbottom"><td>Total</td><td>6</td><td></td></tr>`
    );
    fireEvent.click(screen.getByRole("columnheader", { name: "Note" }));
    fireEvent.click(screen.getByRole("columnheader", { name: "Won" }));
    const text = Array.from(article.querySelectorAll("tr"), (tr) => tr.textContent);
    expect(text).toEqual(["TeamWonNote", "North1y", "South2z", "North3x", "Total6"]);
  });

  it("sorts from the lowest header over a column, a header over two columns by both", () => {
    const article = table(
      `<tr><th rowspan="2" colspan="2">Nation</th><th colspan="2">Score</th></tr><tr><th>1960</th><th>1970</th></tr>`,
      row("B", "2", "9", "1") + row("A", "2", "8", "2") + row("A", "1", "7", "3")
    );
    const names = () =>
      Array.from(article.querySelectorAll("tr"))
        .slice(2)
        .map((tr) => tr.textContent);
    expect(screen.getByRole("columnheader", { name: "Score" })).not.toHaveAttribute("aria-sort");
    fireEvent.click(screen.getByRole("columnheader", { name: "Nation" }));
    expect(names()).toEqual(["A173", "A282", "B291"]);
    fireEvent.click(screen.getByRole("columnheader", { name: "1970" }));
    expect(names()).toEqual(["B291", "A282", "A173"]);
  });
});
