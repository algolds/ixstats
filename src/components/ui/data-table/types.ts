import type React from "react";

type MobileRole = "hero" | "subtitle" | "badge" | "field" | "action" | "footer";

export type SortDirection = "asc" | "desc";

export interface SortState {
  columnKey: string;
  direction: SortDirection;
}

export interface FacetColumn<T> {
  /** Unique key identifying the column */
  key: string;
  /** Header label or custom ReactNode */
  header: string | React.ReactNode;
  /** Custom data extractor function */
  accessor?: (row: T) => any;
  /** Whether the column can be sorted */
  sortable?: boolean;
  /** Content alignment */
  align?: "left" | "center" | "right";
  /** Additional CSS class for table headers and cells */
  className?: string;
  /** Specific CSS class for table header */
  headerClassName?: string;
  /** Specific CSS class for table cells */
  cellClassName?: string;
  /** Desktop table cell render function */
  render?: (value: any, row: T, index: number) => React.ReactNode;

  // AdaptTable Mobile Card Properties
  /** Categorizes role in the responsive mobile card layout (default: "field") */
  mobileRole?: MobileRole;
  /** Label override when displayed in the mobile card key-value matrix */
  mobileLabel?: string;
  /** Hide this column when rendered in mobile card mode */
  hideOnMobile?: boolean;
  /** Custom render function specifically for the mobile card presentation */
  mobileRender?: (value: any, row: T, index: number) => React.ReactNode;
}

export interface FacetDataTableProps<T extends Record<string, any>> {
  /** Array of row data records */
  data: T[];
  /** Column definitions */
  columns: FacetColumn<T>[];
  /** Optional table title */
  title?: string | React.ReactNode;
  /** Optional table description */
  description?: string | React.ReactNode;
  /** Enable search input toolbar */
  searchable?: boolean;
  /** Search input placeholder */
  searchPlaceholder?: string;
  /** Keys to match against during in-memory filtering */
  searchKeys?: (keyof T | string)[];
  /** Controlled search term (for server-side querying) */
  searchValue?: string;
  /** Search term change callback */
  onSearchChange?: (term: string) => void;

  /** Enable pagination */
  paginated?: boolean;
  /** Number of items per page (default: 10) */
  pageSize?: number;
  /** Controlled active page number (1-indexed) */
  page?: number;
  /** Total count of items (for server-side pagination) */
  totalCount?: number;
  /** Page change callback */
  onPageChange?: (page: number) => void;
  /** Layout mode: 'auto' (table on sm+, cards on <sm), 'table' (force table), 'cards' (force cards) */
  layoutMode?: "auto" | "table" | "cards";

  /** Loading state indicator */
  loading?: boolean;
  /** Message displayed when no records exist */
  emptyMessage?: string | React.ReactNode;
  /** Row / Card click handler */
  onRowClick?: (row: T) => void;
  /** Enable client-side CSV export */
  exportable?: boolean;
  /** Filename for CSV export (default: 'table-export.csv') */
  exportFilename?: string;

  /** Top-level wrapper className */
  className?: string;
}
