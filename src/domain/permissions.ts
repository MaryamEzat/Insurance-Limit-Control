/**
 * Roles and what each can see and do.
 * In the Power Apps host the role comes from the signed-in user's Dataverse security roles (securityRoles.ts):
 *   Admin      "Insurance Limit Control - Admin"      everything, including Settings and every change
 *   User       "Insurance Limit Control - User"       monitoring screens, acknowledge alerts, create and update actions; no Settings
 *   View only  "Insurance Limit Control - View Only"  monitoring screens read only: no Settings, no acknowledge, no actions
 *   No access  none of the three                      no screens, no actions
 * OPD Coordinator, Management and Contact Center are later-phase roles with no Dataverse role yet (Test tools only).
 * On mock data the role is chosen in Test tools so every journey can be tested.
 * Items a role may not use are hidden, never shown disabled; the store refuses the change as well.
 */
import type { BusinessUnit, RoleKey, ScopeField } from "./types";
import { ROLE_LABEL } from "./constants";
import { ILC_ROLE_NAMES } from "./securityRoles";
import { COORDINATOR_CODES, TEAM_CODE } from "./teams";

export type ScreenId =
  | "overview" | "status" | "drill" | "alerts" | "actions" | "dashboard"
  | "rules" | "subscriptions" | "settings" | "activity" | "mapping" | "exclusions"
  // Later phases: kept in the code, hidden in Phase 1 (shown only when Test tools turns them on).
  | "patients" | "drivers" | "portfolio" | "close"
  | "flow" | "scenarios" | "plan" | "opportunities" | "execution" | "learning" | "advisor"
  | "integrations";

export type ScreenGroup = "Monitor" | "Settings" | "Later phases";

/** `menu: false` screens open from another screen only (Dotcare mapping opens from System settings). */
export const SCREENS: Record<ScreenId, { title: string; group: ScreenGroup; menu?: false }> = {
  overview: { title: "Overview", group: "Monitor" },
  status: { title: "Limit status", group: "Monitor" },
  drill: { title: "Drill-down", group: "Monitor" },
  alerts: { title: "Alerts", group: "Monitor" },
  actions: { title: "Actions", group: "Monitor" },
  dashboard: { title: "Dashboard", group: "Monitor" },
  rules: { title: "Limit rules", group: "Settings" },
  // A tab of the Alerts screen (Alerts › Subscriptions), not a menu item of its own.
  subscriptions: { title: "Alert subscriptions", group: "Monitor", menu: false },
  settings: { title: "System settings", group: "Settings" },
  exclusions: { title: "Exclusions", group: "Settings" },
  activity: { title: "Activity log", group: "Settings" },
  mapping: { title: "Dotcare mapping", group: "Settings", menu: false },
  // Charge Per Patient holds patient IDs: Admin and User only (see INSURANCE_PHASE1). A coordinator gets it with the later-phase screens.
  patients: { title: "Patients", group: "Monitor" },
  drivers: { title: "Drivers", group: "Later phases" },
  portfolio: { title: "Portfolio", group: "Later phases" },
  close: { title: "Month close", group: "Later phases" },
  flow: { title: "Decision flow", group: "Later phases" },
  scenarios: { title: "Recovery scenarios", group: "Later phases" },
  plan: { title: "Action center", group: "Later phases" },
  opportunities: { title: "Opportunities", group: "Later phases" },
  execution: { title: "Execution", group: "Later phases" },
  learning: { title: "Learning", group: "Later phases" },
  advisor: { title: "Advisor", group: "Later phases" },
  integrations: { title: "Integrations and roadmap", group: "Later phases" },
};
/** Sidebar order: daily work first, settings after, later-phase screens (Test tools only) last. */
export const GROUP_ORDER = ["Monitor", "Settings", "Later phases"] as const;

// The Power BI Dashboard is no longer shown (29 Dec 2026).
const PHASE1: ScreenId[] = ["overview", "status", "drill", "alerts", "actions"];
/** Alerts › Subscriptions is hidden for now (31 Dec 2026). The saved subscriptions stay and still send. Set to true to show it again. */
export const SHOW_SUBSCRIPTIONS: boolean = false;
const SETTINGS: ScreenId[] = (["rules", "subscriptions", "exclusions", "settings", "activity", "mapping"] as ScreenId[]).filter((s) => SHOW_SUBSCRIPTIONS || s !== "subscriptions");
/** The Insurance team (Admin, User) also sees Patients in Phase 1: it reads Charge Per Patient, which only these roles may read. */
const INSURANCE_PHASE1: ScreenId[] = PHASE1.concat(["patients"]);
const LATER_INSURANCE: ScreenId[] = ["drivers", "portfolio", "close", "flow", "scenarios", "plan", "opportunities", "execution", "learning", "advisor", "integrations"];
const LATER_MGMT: ScreenId[] = ["drivers", "portfolio", "close", "flow", "scenarios", "plan", "execution", "learning", "advisor"];

export interface Role {
  id: string;
  label: string;
  buId?: string;
  /** Test tools: the Dataverse security role this stands for (or why there is none). */
  hint?: string;
}

export const roleKey = (roleId: string) => roleId.split(":")[0] as RoleKey;

/**
 * Roles offered by Test tools: the three Dataverse roles and "No access" (shown with their Dataverse names), plus the
 * later-phase roles when the later-phase screens are on.
 */
export function rolesFor(bus: BusinessUnit[], laterPhases = false): Role[] {
  const base: Role[] = [
    { id: "admin", label: ROLE_LABEL.admin, hint: ILC_ROLE_NAMES.admin },
    { id: "analyst", label: ROLE_LABEL.analyst, hint: ILC_ROLE_NAMES.analyst },
    { id: "viewer", label: ROLE_LABEL.viewer, hint: ILC_ROLE_NAMES.viewer },
    { id: "none", label: ROLE_LABEL.none, hint: "none of the three roles" },
  ];
  if (!laterPhases) return base;
  return base
    .concat(bus.filter((b) => b.active).map((b) => ({ id: "coord:" + b.id, label: `${ROLE_LABEL.coord} · ${b.name}`, buId: b.id, hint: "later phase, no Dataverse role yet" })))
    .concat([{ id: "mgmt", label: ROLE_LABEL.mgmt, hint: "later phase, no Dataverse role yet" }, { id: "cc", label: ROLE_LABEL.cc, hint: "later phase, no Dataverse role yet" }]);
}

/** Display label of a role id (also for the role of a signed-in user). */
export const roleLabel = (roleId: string) => ROLE_LABEL[roleKey(roleId)] ?? ROLE_LABEL.none;

/** Tabs of the Alerts screen besides Subscriptions. Actions has its own screen. Reschedule list and Contact Center tasks return in Phase 3. */
export type AlertTab = "alerts" | "actions" | "resched" | "tasks" | "rules";

export interface Perms {
  screens: ScreenId[];
  createAction: boolean;
  ack: boolean;
  editSetup: boolean;
  flex: boolean;
  cuts: ScopeField[];
  tabs: AlertTab[];
  /** Codes of the teams the role belongs to (ilc_team.ilc_code). */
  teams: string[];
  insurance: boolean;
  editPlan: boolean;
  approvePlan: boolean;
  closeMonth: boolean;
  doneTasks: boolean;
  /** May record a patient-level next-month request (later phase). */
  requestNextMonth: boolean;
}

/** `laterPhases`: Test tools switch that shows the screens hidden in Phase 1. */
export function permsFor(roleId: string, laterPhases = false): Perms {
  const k = roleKey(roleId), admin = k === "admin", ins = admin || k === "analyst", co = k === "coord", mgmt = k === "mgmt", viewer = k === "viewer";
  const screens: ScreenId[] =
    admin ? INSURANCE_PHASE1.concat(SETTINGS, laterPhases ? LATER_INSURANCE : [])
    : ins ? INSURANCE_PHASE1.concat(laterPhases ? LATER_INSURANCE : [])
    : viewer ? PHASE1.slice()
    : co ? PHASE1.concat(laterPhases ? ["patients"] : [])
    : mgmt ? PHASE1.concat(laterPhases ? LATER_MGMT : [])
    : k === "cc" && laterPhases ? ["alerts"] : []; // Contact Center: receives Teams alerts only in Phase 1. No access: nothing.
  return {
    screens,
    createAction: ins,
    ack: ins || co,
    editSetup: admin,
    flex: co && laterPhases,
    cuts: ins || co || viewer ? ["spec", "doc", "dx"] : ["spec", "dx"],
    tabs: k === "cc" ? ["tasks"] : k === "none" ? [] : (["alerts"] as AlertTab[]).concat(laterPhases && (ins || co) ? ["resched"] : []),
    // The owner teams the role belongs to, by code: it may update their actions. Admin and User are the Insurance team.
    teams: ins ? [TEAM_CODE.insurance] : co ? COORDINATOR_CODES : k === "cc" ? [TEAM_CODE.contactCenter] : [],
    insurance: ins,
    editPlan: ins,
    approvePlan: admin,
    closeMonth: admin,
    doneTasks: k === "cc" && laterPhases,
    requestNextMonth: (ins || co) && laterPhases,
  };
}
