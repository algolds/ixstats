/**
 * Generic Recharts data item payload entry inside tooltips and legends
 */
export interface ChartPayloadEntry<T = number, P = Record<string, unknown>> {
  name: string;
  value: T;
  dataKey: string;
  color?: string;
  fill?: string;
  stroke?: string;
  unit?: string;
  payload: P;
  hide?: boolean;
}
