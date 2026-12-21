/**
 * Stands in for src/config/environment.ts in the UX PROTOTYPE build (npm run build:prototype), so no tenant, environment
 * or solution identifier is inside the prototype file. Placeholders only.
 */
import type * as Real from "../config/environment";

export const ENVIRONMENT = {
  organizationId: "(not in the prototype)",
  uniqueName: "prototype",
  instanceUrl: "https://example.invalid/",
  environmentId: "(not in the prototype)",
} as const;

export const SOLUTION = {
  displayName: "Insurance Limit Control",
  uniqueName: "InsuranceLimitControl",
  solutionId: "(not in the prototype)",
} as const;

export const APP = {
  displayName: "Insurance Limit Control",
  version: "UX prototype · dummy data",
} as const;

// Same shape as the real file.
export const sameShapeAsReal: { [K in keyof typeof Real]: { [P in keyof (typeof Real)[K]]: string } } = { ENVIRONMENT, SOLUTION, APP };
