// Group PSTORY of the flow list (SINGLE-TEST-CASES.md "### PSTORY"): the 8 person paths for a story reply, a story
// mention and a story repost. Every case is one row of the table; the path engine is lib/cases/_paths.js.
import { statSync } from 'node:fs';

// The engine is imported with its file time, so an edit of _paths.js is used without a fake restart.
const H = await import(`./_paths.js?v=${statSync(new URL('./_paths.js', import.meta.url)).mtimeMs}`);

const ROWS = [
  ['S-PSTORY-01', 'story_reply', '01'],
  ['S-PSTORY-02', 'story_reply', '02'],
  ['S-PSTORY-03', 'story_reply', '03'],
  ['S-PSTORY-04', 'story_reply', '04'],
  ['S-PSTORY-05', 'story_reply', '05'],
  ['S-PSTORY-06', 'story_reply', '06'],
  ['S-PSTORY-07', 'story_reply', '07'],
  ['S-PSTORY-08', 'story_reply', '08'],
  ['S-PSTORY-09', 'story_mention', '01'],
  ['S-PSTORY-10', 'story_mention', '02'],
  ['S-PSTORY-11', 'story_mention', '03'],
  ['S-PSTORY-12', 'story_mention', '04'],
  ['S-PSTORY-13', 'story_mention', '05'],
  ['S-PSTORY-14', 'story_mention', '06'],
  ['S-PSTORY-15', 'story_mention', '07'],
  ['S-PSTORY-16', 'story_mention', '08'],
  ['S-PSTORY-17', 'story_repost', '01'],
  ['S-PSTORY-18', 'story_repost', '02'],
  ['S-PSTORY-19', 'story_repost', '03'],
  ['S-PSTORY-20', 'story_repost', '04'],
  ['S-PSTORY-21', 'story_repost', '05'],
  ['S-PSTORY-22', 'story_repost', '06'],
  ['S-PSTORY-23', 'story_repost', '07'],
  ['S-PSTORY-24', 'story_repost', '08'],
];

export default H.pathCases('PSTORY', ROWS, H.RELATED_TRIG);
