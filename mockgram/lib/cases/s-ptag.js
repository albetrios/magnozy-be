// Group PTAG of the flow list (SINGLE-TEST-CASES.md "### PTAG"): the 8 person paths for a tag added and a tag removed
// (a team member changes her tags through the API). Every case is one row of the table; the engine is _paths.js.
import { statSync } from 'node:fs';

// The engine is imported with its file time, so an edit of _paths.js is used without a fake restart.
const H = await import(`./_paths.js?v=${statSync(new URL('./_paths.js', import.meta.url)).mtimeMs}`);

const ROWS = [
  ['S-PTAG-01', 'tag_added', '01'],
  ['S-PTAG-02', 'tag_added', '02'],
  ['S-PTAG-03', 'tag_added', '03'],
  ['S-PTAG-04', 'tag_added', '04'],
  ['S-PTAG-05', 'tag_added', '05'],
  ['S-PTAG-06', 'tag_added', '06'],
  ['S-PTAG-07', 'tag_added', '07'],
  ['S-PTAG-08', 'tag_added', '08'],
  ['S-PTAG-09', 'tag_removed', '01'],
  ['S-PTAG-10', 'tag_removed', '02'],
  ['S-PTAG-11', 'tag_removed', '03'],
  ['S-PTAG-12', 'tag_removed', '04'],
  ['S-PTAG-13', 'tag_removed', '05'],
  ['S-PTAG-14', 'tag_removed', '06'],
  ['S-PTAG-15', 'tag_removed', '07'],
  ['S-PTAG-16', 'tag_removed', '08'],
];

export default H.pathCases('PTAG', ROWS, H.RELATED_TRIG);
