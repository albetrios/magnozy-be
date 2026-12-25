// Group PCMT of the flow list (SINGLE-TEST-CASES.md "### PCMT"): the 8 person paths for a comment, a Live comment and
// an ad comment. Every case is one row of the table; the path engine is lib/cases/_paths.js.
import { statSync } from 'node:fs';

// The engine is imported with its file time, so an edit of _paths.js is used without a fake restart.
const H = await import(`./_paths.js?v=${statSync(new URL('./_paths.js', import.meta.url)).mtimeMs}`);

const ROWS = [
  ['S-PCMT-01', 'comment', '01'],
  ['S-PCMT-02', 'comment', '02'],
  ['S-PCMT-03', 'comment', '03'],
  ['S-PCMT-04', 'comment', '04'],
  ['S-PCMT-05', 'comment', '05'],
  ['S-PCMT-06', 'comment', '06'],
  ['S-PCMT-07', 'comment', '07'],
  ['S-PCMT-08', 'comment', '08'],
  ['S-PCMT-09', 'live_comment', '01'],
  ['S-PCMT-10', 'live_comment', '02'],
  ['S-PCMT-11', 'live_comment', '03'],
  ['S-PCMT-12', 'live_comment', '04'],
  ['S-PCMT-13', 'live_comment', '05'],
  ['S-PCMT-14', 'live_comment', '06'],
  ['S-PCMT-15', 'live_comment', '07'],
  ['S-PCMT-16', 'live_comment', '08'],
  ['S-PCMT-17', 'ad_comment', '01'],
  ['S-PCMT-18', 'ad_comment', '02'],
  ['S-PCMT-19', 'ad_comment', '03'],
  ['S-PCMT-20', 'ad_comment', '04'],
  ['S-PCMT-21', 'ad_comment', '05'],
  ['S-PCMT-22', 'ad_comment', '06'],
  ['S-PCMT-23', 'ad_comment', '07'],
  ['S-PCMT-24', 'ad_comment', '08'],
];

export default H.pathCases('PCMT', ROWS, H.RELATED_TRIG);
