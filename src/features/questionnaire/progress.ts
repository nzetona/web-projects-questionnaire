/**
 * Progress formula (documented for handoff):
 * - While answering steps: round(stepIndex / (stepCount + 1) * 100)
 * - On the review screen: round(stepCount / (stepCount + 1) * 100)
 * - After successful submission: 100
 * Review is treated as one pre-submit stage after the visible steps so 100%
 * never appears before a saved receipt exists.
 */
export function questionnaireProgressPercent(options: {
  submitted: boolean;
  reviewing: boolean;
  stepIndex: number;
  stepCount: number;
}): number {
  if (options.submitted) return 100;
  const stages = Math.max(1, options.stepCount + 1);
  if (options.reviewing) return Math.round((options.stepCount / stages) * 100);
  return Math.round((Math.max(0, options.stepIndex) / stages) * 100);
}
