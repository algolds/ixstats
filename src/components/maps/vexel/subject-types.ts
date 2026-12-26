export type SubjectType = "COUNTRY" | "CHARACTER" | "INSTITUTION" | "DYNASTY";

export const SUBJECT_TYPES: { value: SubjectType; label: string }[] = [
  { value: "CHARACTER", label: "Character" },
  { value: "COUNTRY", label: "Nation" },
  { value: "INSTITUTION", label: "Institution" },
  { value: "DYNASTY", label: "Dynasty" },
];

/** The label of a stored subject type. */
export const subjectTypeLabel = (value: string) =>
  SUBJECT_TYPES.find((t) => t.value === value)?.label ?? value;
