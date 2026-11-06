import {
  formatVerificationSectionTemplate,
  formatVerifyBrief,
  requiresPrePrMattReview,
  type VerifyBand,
} from "../verifyContract.ts";

/** Enrich the coding brief with verify band, lessons, and optional stack scope note. */
export function appendVerifyBriefToCodingTask(input: {
  codingBrief: string;
  verifyBand: VerifyBand;
  lessons?: string;
  stackedPrId?: string;
  stackedPrLayer?: number;
}): { codingBrief: string; prePrMattRequired: boolean } {
  const layerNote =
    input.stackedPrId && input.stackedPrLayer != null
      ? `Stack layer ${input.stackedPrLayer} only — prove this layer's acceptance, not the whole ticket.`
      : undefined;
  const codingBrief = [
    input.codingBrief,
    "",
    formatVerifyBrief(input.verifyBand),
    "",
    formatVerificationSectionTemplate(input.verifyBand),
    layerNote ? `\n## Stack scope\n${layerNote}` : "",
    input.lessons
      ? `\n## Factory review lessons (follow these)\n${input.lessons}`
      : "",
  ]
    .filter(Boolean)
    .join("\n");
  return {
    codingBrief,
    prePrMattRequired: requiresPrePrMattReview(input.verifyBand),
  };
}
