import {
  AUTOMATION_HELLO_TRIGGER_TYPES,
  type AutomationTriggerType,
} from './automation.constants.js';
import type { AutomationSteps } from './automation-steps.dto.js';

/**
 * Whether a way to start has the "Say hello first" step
 * ({@link AUTOMATION_HELLO_TRIGGER_TYPES}) — the automation's own `trigger_type`, never a run's.
 */
export function hasAutomationHelloStep(triggerType: string): boolean {
  return AUTOMATION_HELLO_TRIGGER_TYPES.includes(triggerType as AutomationTriggerType);
}

/**
 * The steps with a hidden hello switched off (bug 35): on a way to start without the hello step a
 * stored or sent `hello.on: true` reads as `false`, its versions kept. Every write stores the result
 * (create, save, go-live, duplicate) and every read of an older row goes through it. Steps with
 * nothing to hide are answered as they are (the same object).
 */
export function withoutHiddenAutomationHello({
  triggerType,
  steps,
}: {
  triggerType: string;
  steps: AutomationSteps;
}): AutomationSteps {
  if (steps.hello?.on !== true || hasAutomationHelloStep(triggerType)) return steps;
  return { ...steps, hello: { ...steps.hello, on: false } };
}
