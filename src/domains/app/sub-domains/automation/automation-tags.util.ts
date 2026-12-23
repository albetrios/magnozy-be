import { contactTagText } from '@/domains/app/sub-domains/contact/contact-tag-spelling.util.js';
import { contactTagKey } from '@/domains/app/sub-domains/contact/contact.validator.js';
import { AUTOMATION_TAGS_WHEN_DEFAULT } from './automation.constants.js';
import type { AutomationSteps } from './automation-steps.dto.js';

/**
 * The tag list as it is stored (AL8, L-D13): each tag written by the one tag-name rule a contact's
 * tag follows ({@link contactTagText} — composed Unicode form: fix-audience-tags-notes-and-filters
 * TG1; a comma read as a space, every run of white space one space, the ends trimmed:
 * fix-lane-nine-edge-cases C4), a blank one and a tag that differs only in case dropped — the first
 * spelling kept.
 */
export function cleanAutomationTags(tags: readonly string[]): string[] {
  const seen = new Set<string>();
  const cleaned: string[] = [];
  for (const tag of tags) {
    const text = contactTagText(tag);
    if (text === '') continue;
    const key = contactTagKey(text);
    if (seen.has(key)) continue;
    seen.add(key);
    cleaned.push(text);
  }
  return cleaned;
}

/**
 * The steps with the tag step's `when` filled — `sent` when absent (AL8, L-D19): what a save writes
 * and what an automation saved before AL8 is answered with. Steps without a tag step as they are.
 */
export function withAutomationTagsWhen(steps: AutomationSteps): AutomationSteps {
  if (steps.tags === undefined || steps.tags.when !== undefined) return steps;
  return { ...steps, tags: { ...steps.tags, when: AUTOMATION_TAGS_WHEN_DEFAULT } };
}
