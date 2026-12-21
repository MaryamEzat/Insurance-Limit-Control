/**
 * Data layer of the UX PROTOTYPE build (npm run build:prototype). Stands in for src/data/index.ts, so the prototype
 * has no Dataverse code, no Power Apps SDK and no table names in it: only the dummy data sets, everywhere it is opened
 * (also inside a frame such as a Teams tab or a SharePoint page, where the real factory would think it is the host).
 *
 * The real src/data/index.ts is untouched. The checks at the bottom make the compiler fail if the two ever drift apart.
 */
import type * as Real from "../data";
import type { Repositories } from "../data/repositories";
import { createMockRepositories } from "../data/mock/mockRepositories";
import { SCENARIOS, type ScenarioDef } from "../data/mock/scenarios";

export const liveSnapshots = () => false;
export const liveSetup = (_scenario: ScenarioDef) => false;
export const rolesEnforced = () => false;

/** The prototype opens on the demo month. */
export const defaultScenario = (): ScenarioDef => SCENARIOS.find((s) => s.id === "demo") || SCENARIOS[0];
export const availableScenarios = (): ScenarioDef[] => SCENARIOS;
export const createRepositories = (scenario: ScenarioDef): Repositories => createMockRepositories(scenario, false);

export type { Repositories } from "../data/repositories";
export { SCENARIOS } from "../data/mock/scenarios";
export type { ScenarioDef } from "../data/mock/scenarios";

// Same exports, same types as the real data layer.
export const sameAsRealData: Pick<typeof Real, "liveSnapshots" | "liveSetup" | "rolesEnforced" | "defaultScenario" | "availableScenarios" | "createRepositories" | "SCENARIOS"> = {
  liveSnapshots, liveSetup, rolesEnforced, defaultScenario, availableScenarios, createRepositories, SCENARIOS,
};
