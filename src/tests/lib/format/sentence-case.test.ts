import { sentenceCaseFor } from "~/lib/format/sentence-case";

it.each([
  ["Imperium of Caphiria", "Caphiria", "Imperium of Caphiria"],
  ["FEDERAL_REPUBLIC", "Urcea", "Federal republic"],
  ["Federal Crowned Republic", "Kiravia", "Federal crowned republic"],
  [
    "Union of Saint-Élie and the Isles",
    "Saint-Élie and the Isles",
    "Union of Saint-Élie and the Isles",
  ],
  ["of caphiria", "Order of Caphiria", "Of Caphiria"],
  ["Caphirian Empire", "Caphiria", "Caphirian empire"],
])("writes %s of %s as %s", (raw, name, written) => {
  expect(sentenceCaseFor(raw, name)).toBe(written);
});
