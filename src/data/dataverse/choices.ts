/**
 * Choice (option set) values of the Insurance Limit Control tables, as named constants.
 *
 * Every number comes from the generated models in src/generated/models (never typed here): `bi()` looks a generated
 * label up by name. The label argument is type-checked against the generated model, so when a choice is renamed in
 * Dataverse and the data source is refreshed (pa app refresh data-source), the build fails here instead of silently
 * writing a wrong number.
 *
 * Generated labels are the Dataverse labels as they are ("Over limit", "In progress"); the words people see come from
 * src/domain/constants.ts. (Before the 24 Dec refresh the labels had no spaces: "Overlimit", "Inprogress".)
 */
import { Cr301_accountsstatecode } from "../../generated/models/Cr301_accountsModel";
import { Ilc_actionsilc_direction, Ilc_actionsilc_ownerteam, Ilc_actionsilc_status } from "../../generated/models/Ilc_actionsModel";
import { Ilc_actiontypesilc_direction, Ilc_actiontypesilc_levels, Ilc_actiontypesilc_ownerteam, Ilc_actiontypesstatecode, Ilc_actiontypesstatuscode } from "../../generated/models/Ilc_actiontypesModel";
import { Ilc_alertsilc_severity, Ilc_alertsstatecode } from "../../generated/models/Ilc_alertsModel";
import { Ilc_alertsubscriptionsilc_limitgroup, Ilc_alertsubscriptionsilc_sendwhen, Ilc_alertsubscriptionsilc_type, Ilc_alertsubscriptionsstatecode, Ilc_alertsubscriptionsstatuscode } from "../../generated/models/Ilc_alertsubscriptionsModel";
import { Ilc_dailystatusesilc_isrushday, Ilc_dailystatusesilc_statusexpected, Ilc_dailystatusesilc_statustodayst } from "../../generated/models/Ilc_dailystatusesModel";
import { Ilc_departmentgroupsilc_limitgroup, Ilc_departmentgroupsstatecode, Ilc_departmentgroupsstatuscode } from "../../generated/models/Ilc_departmentgroupsModel";
import { Ilc_generalsettingsilc_valuetype } from "../../generated/models/Ilc_generalsettingsModel";
import { Ilc_limitrulesilc_limitgroup, Ilc_limitrulesstatecode, Ilc_limitrulesstatuscode } from "../../generated/models/Ilc_limitrulesModel";
import type { ActionStatus, AlertType, LimitGroup, LimitStatus, ScopeField } from "../../domain/types";

type NumMap = { readonly [code: number]: string };

/** The number of a generated label. */
export function codeOf<M extends NumMap>(map: M, label: M[keyof M]): number {
  const hit = Object.entries(map).find(([, v]) => v === label);
  if (!hit) throw new Error(`The choice "${String(label)}" is not in the generated model. Refresh the data source (pac code add-data-source).`);
  return Number(hit[0]);
}

/** A two-way mapping between an app value and a generated choice. */
export interface Choice<D extends string> {
  /** The Dataverse number to write. */
  code(value: D): number;
  /** The app value of a number read from Dataverse (also accepts the numeric text a multi-select returns). */
  value(code: unknown): D | undefined;
}

/**
 * `pairs` maps each app value to the generated label it is stored as. `readAlso` maps further generated labels to app
 * values when reading only (for example "OPD Coordinators" is read as the same team as "OPD Coordinators of the BU").
 */
export function bi<M extends NumMap, D extends string>(map: M, pairs: Record<D, M[keyof M]>, readAlso: Partial<Record<Extract<M[keyof M], string>, D>> = {}): Choice<D> {
  const toCode = new Map<D, number>((Object.keys(pairs) as D[]).map((d) => [d, codeOf(map, pairs[d])]));
  const toValue = new Map<number, D>();
  toCode.forEach((n, d) => toValue.set(n, d));
  Object.entries(readAlso as Record<string, D>).forEach(([label, d]) => toValue.set(codeOf(map, label as M[keyof M]), d));
  return {
    code: (v) => toCode.get(v)!,
    value: (c) => {
      const n = typeof c === "string" ? Number(c) : typeof c === "number" ? c : NaN;
      return Number.isFinite(n) ? toValue.get(n) : undefined;
    },
  };
}

/** The numbers of a multi-select column as read: a number, "1,2" or [1, 2]. */
export function codesOf(v: unknown): number[] {
  if (Array.isArray(v)) return v.map(Number).filter(Number.isFinite);
  if (typeof v === "number") return [v];
  if (typeof v === "string" && v.trim()) return v.split(",").map((x) => Number(x.trim())).filter(Number.isFinite);
  return [];
}

/* ---------------- Limit group (Limit rule, Alert subscription, Department group) ---------------- */
const GROUPS = { OPD_ER: "OPD & ER", INP: "INP", ICU: "ICU" } as const;
export const RULE_GROUP = bi<typeof Ilc_limitrulesilc_limitgroup, LimitGroup>(Ilc_limitrulesilc_limitgroup, GROUPS);
export const SUBSCRIPTION_GROUP = bi<typeof Ilc_alertsubscriptionsilc_limitgroup, LimitGroup>(Ilc_alertsubscriptionsilc_limitgroup, GROUPS);
export const DEPARTMENT_GROUP = bi<typeof Ilc_departmentgroupsilc_limitgroup, LimitGroup>(Ilc_departmentgroupsilc_limitgroup, GROUPS);

/* ---------------- Active / Inactive (statecode and statuscode of every table) ---------------- */
export interface ActiveState { active: { statecode: number; statuscode: number }; inactive: { statecode: number; statuscode: number } }
function activeState(state: { readonly 0: "Active"; readonly 1: "Inactive" }, status: { readonly 1: "Active"; readonly 2: "Inactive" }): ActiveState {
  return {
    active: { statecode: codeOf(state, "Active"), statuscode: codeOf(status, "Active") },
    inactive: { statecode: codeOf(state, "Inactive"), statuscode: codeOf(status, "Inactive") },
  };
}
export const RULE_STATE = activeState(Ilc_limitrulesstatecode, Ilc_limitrulesstatuscode);
export const SUBSCRIPTION_STATE = activeState(Ilc_alertsubscriptionsstatecode, Ilc_alertsubscriptionsstatuscode);
export const DEPARTMENT_STATE = activeState(Ilc_departmentgroupsstatecode, Ilc_departmentgroupsstatuscode);
export const ACTION_TYPE_STATE = activeState(Ilc_actiontypesstatecode, Ilc_actiontypesstatuscode);
/** statecode of the other tables: 0 is the active row (rows are never deactivated by the app). */
export const ACCOUNT_ACTIVE = codeOf(Cr301_accountsstatecode, "Active");
export const ALERT_ACTIVE = codeOf(Ilc_alertsstatecode, "Active");

/* ---------------- Alert type (Alert "Event" and Alert subscription "Send when") ---------------- */
const EVENTS = { warning: "Warning", overLimit: "Over limit", expectedWarning: "Expected warning", expectedOverLimit: "Expected over limit" } as const;
export const ALERT_EVENT = bi<typeof Ilc_alertsilc_severity, AlertType>(Ilc_alertsilc_severity, EVENTS);
export const SEND_WHEN = bi<typeof Ilc_alertsubscriptionsilc_sendwhen, AlertType>(Ilc_alertsubscriptionsilc_sendwhen, EVENTS);

/* ---------------- Alert subscription type ---------------- */
export const SUBSCRIPTION_TYPE = bi<typeof Ilc_alertsubscriptionsilc_type, "alert" | "summary">(Ilc_alertsubscriptionsilc_type, { alert: "Alert", summary: "Daily summary" });

/* ---------------- Daily result statuses and busy day ---------------- */
const STATUSES = { nodata: "Not enough data", green: "Within limit", amber: "Warning", red: "Over limit" } as const;
export const STATUS_TODAY = bi<typeof Ilc_dailystatusesilc_statustodayst, LimitStatus>(Ilc_dailystatusesilc_statustodayst, STATUSES);
export const STATUS_EXPECTED = bi<typeof Ilc_dailystatusesilc_statusexpected, LimitStatus>(Ilc_dailystatusesilc_statusexpected, STATUSES);
export const BUSY_DAY = bi<typeof Ilc_dailystatusesilc_isrushday, "yes" | "no">(Ilc_dailystatusesilc_isrushday, { yes: "Yes", no: "No" });

/* ---------------- Action ---------------- */
export const ACTION_STATUS = bi<typeof Ilc_actionsilc_status, ActionStatus>(Ilc_actionsilc_status, { Open: "Open", Acknowledged: "Acknowledged", "In progress": "In progress", Done: "Done", "Not feasible": "Not feasible" });
/** "Either" is the app's empty direction (no direction chosen); Action type "Both" is Dataverse "Either". */
export type Direction = "Increase" | "Decrease" | "Either";
export const ACTION_DIRECTION = bi<typeof Ilc_actionsilc_direction, Direction>(Ilc_actionsilc_direction, { Increase: "Increase", Decrease: "Decrease", Either: "Either" });
export const ACTION_TYPE_DIRECTION = bi<typeof Ilc_actiontypesilc_direction, Direction>(Ilc_actiontypesilc_direction, { Increase: "Increase", Decrease: "Decrease", Either: "Either" });

/**
 * Owner team: the app's team names (src/domain/constants.ts TEAMS) and the Dataverse choice. The app has one
 * "OPD Coordinators" team: it is written as "OPD Coordinators of the BU" (the audience of the BU's coordinators) and a
 * Dataverse "OPD Coordinators" row is read as the same team.
 */
const TEAMS = { Insurance: "Insurance team", "OPD Coordinators": "OPD Coordinators of the BU", "Contact Center": "Contact Center lead", "CRM Campaigns": "CRM Campaign Manager", Management: "Management" } as const;
export const ACTION_OWNER = bi<typeof Ilc_actionsilc_ownerteam, string>(Ilc_actionsilc_ownerteam, TEAMS, { "OPD Coordinators": "OPD Coordinators" });
export const ACTION_TYPE_OWNER = bi<typeof Ilc_actiontypesilc_ownerteam, string>(Ilc_actiontypesilc_ownerteam, TEAMS, { "OPD Coordinators": "OPD Coordinators" });

/** Action type levels: the app's scope fields. Dataverse also has "Account" (always applies, so not stored). */
export const ACTION_LEVEL = bi<typeof Ilc_actiontypesilc_levels, ScopeField>(Ilc_actiontypesilc_levels, { spec: "Specialty", doc: "Doctor", dx: "Diagnosis", svc: "Service" });

/* ---------------- System settings ---------------- */
export type SettingType = "number" | "percent" | "text";
export const SETTING_TYPE = bi<typeof Ilc_generalsettingsilc_valuetype, SettingType>(Ilc_generalsettingsilc_valuetype, { number: "Whole number", percent: "Percent", text: "Text" });
