# earth-normals.bin.gz

Observed monthly temperature and rain on a 2° grid.

- **Source:** CRU TS v4.10, monthly mean temperature (`tmp`) and precipitation (`pre`), 1991 to 2000,
  from <https://crudata.uea.ac.uk/cru/data/hrg/cru_ts_4.10/>.
- **Attribution:** Climatic Research Unit, University of East Anglia.
- **Citation:** Harris I, Osborn TJ, Jones P, Lister D (2020) Version 4 of the CRU TS Monthly High-Resolution Gridded
  Multivariate Climate Dataset. Sci Data 7, 109. <https://doi.org/10.1038/s41597-020-0453-3>
- **Licence of the source:** Open Database License 1.0 (<http://opendatacommons.org/licenses/odbl/1.0/>), its contents
  under the Database Contents License 1.0 (<http://opendatacommons.org/licenses/dbcl/1.0/>).
- **Changes:** the ten years averaged to twelve months, the 0.5° cells with data averaged to a 2° grid (a cell with data
  in under 4 of its 16 is left out), and the result rounded to 0.1 °C and 1 mm. The layout is described in
  `src/tests/lib/worldgen/v2/earth-climate.test.ts`.

This file, `earth-normals.bin.gz`, is a derived database and is itself made available under the Open Database License
1.0, its contents under the Database Contents License 1.0. The licences of the rest of this repository do not apply to it.
