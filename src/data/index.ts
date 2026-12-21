/**
 * Repository factory: picks mock or Dataverse per repository from src/config/dataSources.ts.
 * Connected: Business Unit (optional switch), the SQL snapshot tables (Charge Per Unique Patient and its details),
 * the Insurance Limit Control setup tables (account, limit rule, department group, action type, alert subscription,
 * system settings) and the operational tables (daily result, alert, action, activity log). All of them are live only for
 * the "SQL snapshots" data set inside the Power Apps host: the demo, teaching and V7 data sets, and everything outside
 * the host (npm run dev, e2e), stay on mock data. Inside the host the dummy data sets are not offered at all
 * (availableScenarios), and the people of a subscription are the Dataverse users. The Dotcare feed and planning are still
 * mock; switching them early throws a clear error.
 *
 * The signed-in user and their role: with ENFORCE_DATAVERSE_ROLES (src/config/security.ts) on, inside the Power Apps
 * host ALWAYS from Dataverse (security roles), whatever the data set, so authorization never comes from mock data or
 * Test tools. While it is off (development), and always outside the host, a mock Admin with Test tools.
 */
import { DATA_SOURCES } from "../config/dataSources";
import { inPowerAppsHost } from "../config/host";
import { ENFORCE_DATAVERSE_ROLES } from "../config/security";
import type { CurrentUser, Repositories, UserRepository } from "./repositories";
import { DataverseChargeSnapshotRepository } from "./dataverse/chargeSnapshotsDataverse";
import { DataverseOperationsRepository } from "./dataverse/operationsDataverse";
import { DataverseReferenceRepository } from "./dataverse/referenceDataverse";
import { DataverseSetupRepository } from "./dataverse/setupDataverse";
import { DataverseUserRepository, signedInProfile } from "./dataverse/userDataverse";
import { NotConnectedError } from "./dataverse/notConnected";
import { createMockRepositories } from "./mock/mockRepositories";
import { SCENARIOS, type ScenarioDef } from "./mock/scenarios";

/** True when the "SQL snapshots" data set reads the real Dataverse tables. */
export const liveSnapshots = () => DATA_SOURCES.chargeSnapshots === "dataverse" && inPowerAppsHost();
/**
 * True when Setup and Operations (rules, subscriptions, settings, alerts, actions, Activity log) are the real Dataverse
 * tables. Both go together: operations resolve rules and subscriptions through the setup that was read. Only the SQL
 * snapshots data set uses them, because the other data sets are built around their own mock accounts and rules.
 */
export const liveSetup = (scenario: ScenarioDef) => DATA_SOURCES.setup === "dataverse" && DATA_SOURCES.operations === "dataverse" && inPowerAppsHost() && scenario.id === "snap";

/** The data set the app opens on: the SQL snapshots when they are live, otherwise the demo month. */
export const defaultScenario = (): ScenarioDef => SCENARIOS.find((s) => s.id === (liveSnapshots() ? "snap" : "demo")) || SCENARIOS[0];

/**
 * The data sets Test tools may switch to. Inside the Power Apps host with live snapshots only the live data set exists:
 * the demo, teaching and V7 data sets are dummy data and are for development outside the host (npm run dev, e2e).
 */
export const availableScenarios = (): ScenarioDef[] => (liveSnapshots() ? SCENARIOS.filter((s) => s.id === "snap") : SCENARIOS);

/** True when the app role comes from the signed-in user's Dataverse security roles. */
export const rolesEnforced = () => ENFORCE_DATAVERSE_ROLES && inPowerAppsHost();

/** The Dataverse user is read once per app session (changing the data set does not read it again). */
let hostUser: Promise<CurrentUser> | null = null;
const dataverseUser: UserRepository = {
  currentUser: () => {
    if (!hostUser) hostUser = new DataverseUserRepository().currentUser().then(async (u) => { const p = await signedInProfile(); return p ? { ...u, jobTitle: p.title, signedIn: true } : u; });
    return hostUser;
  },
};
/**
 * Roles are not enforced yet (src/config/security.ts): inside the Power Apps host everyone is Admin with Test tools. The person is still the one
 * signed in, so their own name and Job title are shown on the user chip and written to the Activity log.
 */
let hostProfile: Promise<CurrentUser> | null = null;
const hostProfileUser = (base: UserRepository): UserRepository => ({
  currentUser: () => {
    if (!hostProfile) hostProfile = base.currentUser().then(async (u) => { const p = await signedInProfile(); return p ? { ...u, name: p.name, jobTitle: p.title, signedIn: true } : u; });
    return hostProfile;
  },
});

export function createRepositories(scenario: ScenarioDef): Repositories {
  // The live data set builds no dummy data at all (no demo feed, no test copy of the snapshots).
  const mock = createMockRepositories(scenario, scenario.id === "snap" && liveSnapshots());
  const pending = (name: string) => {
    throw new NotConnectedError(name, "Its table is still being created. Keep it on \"mock\" in src/config/dataSources.ts.");
  };
  if (DATA_SOURCES.dotcareFeed === "dataverse") pending("Dotcare feed");
  if (DATA_SOURCES.planning === "dataverse") pending("Planning");
  if ((DATA_SOURCES.setup === "dataverse") !== (DATA_SOURCES.operations === "dataverse")) throw new NotConnectedError("Setup and Operations", "Switch both to \"dataverse\" together in src/config/dataSources.ts.");
  const live = liveSetup(scenario);
  const setup = live ? new DataverseSetupRepository() : null;
  return {
    ...mock,
    live: { setup: live, operations: live },
    setup: setup ?? mock.setup,
    operations: setup ? new DataverseOperationsRepository(setup) : mock.operations,
    // People are the Dataverse users, and business units are the business unit table, whenever the setup is live (rules and subscriptions
    // point at business units), whatever the Business Unit switch says.
    reference:
      DATA_SOURCES.businessUnits === "dataverse" || live
        ? new DataverseReferenceRepository(mock.reference, { units: DATA_SOURCES.businessUnits === "dataverse" || live, people: live })
        : mock.reference,
    snapshots: scenario.id === "snap" && liveSnapshots() ? new DataverseChargeSnapshotRepository() : mock.snapshots,
    user: rolesEnforced() ? dataverseUser : inPowerAppsHost() ? hostProfileUser(mock.user) : mock.user,
  };
}

export type { Repositories } from "./repositories";
export { SCENARIOS } from "./mock/scenarios";
export type { ScenarioDef } from "./mock/scenarios";
