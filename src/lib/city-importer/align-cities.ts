import type { AffineMatrix } from "~/lib/maps/province-importer/types";
import { applyAffineToPoint } from "~/lib/maps/province-importer/alignment";

export interface SvgCityPoint {
  svgX: number;
  svgY: number;
  name: string;
  isCapital: boolean;
}

export function applyCityAffine(
  points: SvgCityPoint[],
  matrix: AffineMatrix
): Array<{ name: string; lat: number; lng: number; isCapital: boolean }> {
  return points.map((pt) => {
    const [lng, lat] = applyAffineToPoint([pt.svgX, pt.svgY], matrix);
    return {
      name: pt.name,
      lat: lat ?? 0,
      lng: lng ?? 0,
      isCapital: pt.isCapital,
    };
  });
}
