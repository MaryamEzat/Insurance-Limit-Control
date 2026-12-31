import type { AlertType, CountingUnit, LimitGroup, LimitStatus, RoleKey, ScopeField, SubscriptionType } from "./types";

export const LIMIT_GROUPS: LimitGroup[] = ["OPD_ER", "INP", "ICU"];

export const GROUP_LABEL: Record<LimitGroup, string> = { OPD_ER: "OPD & ER", INP: "INP", ICU: "ICU" };

/** The calculation model is fixed per group. It is not a setting. */
export const GROUP_UNIT: Record<LimitGroup, CountingUnit> = { OPD_ER: "patient", INP: "night", ICU: "night" };
/** The highest limit a rule accepts (SAR per patient or night). Today's limits are 1,000 to 6,500; this only stops a typing slip such as an extra run of zeros. */
export const MAX_RULE_LIMIT = 1_000_000;

export const GROUP_FORMULA: Record<LimitGroup, string> = {
  OPD_ER: "Total OPD and ER charges ÷ unique patients across OPD and ER (one shared limit; a patient seen in both counts once)",
  INP: "Total charges attributed to INP units ÷ INP patient-nights (own limit)",
  ICU: "Total charges attributed to ICU units ÷ ICU patient-nights (own limit)",
};

export const unitWord = (g: LimitGroup) => (GROUP_UNIT[g] === "night" ? "Patient-nights" : "Unique patients");
export const unitLow = (g: LimitGroup) => (GROUP_UNIT[g] === "night" ? "patient-nights" : "unique patients");
export const avgWord = (g: LimitGroup) => (GROUP_UNIT[g] === "night" ? "Average per patient-night" : "Average per unique patient");
export const denominatorNote = (g: LimitGroup) =>
  GROUP_UNIT[g] === "night" ? "Denominator: patient-nights" : "Denominator: unique patients (OPD and ER together)";

/**
 * The ONE status mapping (agreed names, change 2). Every chip, table, alert text and message reads from here:
 * never show Green, Amber or Red. Thresholds come from the limit rule (Warning from, Over limit from).
 */
export const STATUS_LABEL: Record<LimitStatus, string> = { nodata: "Not enough data", green: "Within limit", amber: "Warning", red: "Over limit" };
/** Agreed words for figures (change 2). */
export const WORD = { used: "Used %", roomLeft: "Room left", limitTotal: "Limit total", busyDay: "Busy day", people: "People", loss: "Loss" } as const;
export const RANK: Record<LimitStatus, number> = { nodata: 0, green: 0, amber: 1, red: 2 };

/** The four operational alert types. They share ONE recipient list. */
export const ALERT_TYPES: AlertType[] = ["warning", "overLimit", "expectedWarning", "expectedOverLimit"];
/** What a subscription can be sent for: only what has happened. The Expected types are kept for alerts stored before (shown, never raised). */
export const SEND_WHEN_TYPES: AlertType[] = ["warning", "overLimit"];
export const ALERT_LABEL: Record<AlertType, string> = {
  warning: "Warning",
  overLimit: "Over limit",
  expectedWarning: "Expected warning",
  expectedOverLimit: "Expected over limit",
};
export const ALERT_EXPLAIN: Record<AlertType, string> = {
  warning: "Month to date has reached the rule's Warning from level.",
  overLimit: "Month to date has reached the rule's Over limit from level. The limit is exceeded now.",
  expectedWarning: "Forecast: the month is expected to end at Warning. Nothing has happened yet.",
  expectedOverLimit: "Forecast: the month is expected to end above the limit. Nothing has happened yet.",
};
export const ALERT_SEVERITY: Record<AlertType, LimitStatus> = {
  warning: "amber",
  overLimit: "red",
  expectedWarning: "amber",
  expectedOverLimit: "red",
};
export const isExpected = (t: AlertType) => t === "expectedWarning" || t === "expectedOverLimit";

export const FIELD: Record<ScopeField, string> = { spec: "Specialty", doc: "Doctor", dx: "Diagnosis", svc: "Service" };

/** Security roles. Doctor-level data and doctor-level subscriptions are for the Insurance team and OPD Coordinators only. */
export const ROLE_LABEL: Record<RoleKey, string> = { admin: "Admin", analyst: "User", viewer: "View only", none: "No access", coord: "OPD Coordinator", mgmt: "Management", cc: "Contact Center" };
export const DOCTOR_LEVEL_ROLES: RoleKey[] = ["admin", "analyst", "coord"];
export const SUBSCRIPTION_TYPE_LABEL: Record<SubscriptionType, string> = { instant: "Instant alert", startOfDay: "Start-of-day summary", endOfDay: "End-of-day summary" };
/** Default send time offered when a summary subscription is added. A time before 12:00 is a start-of-day summary. */
export const DEFAULT_SEND_TIME: Record<"startOfDay" | "endOfDay", string> = { startOfDay: "07:30", endOfDay: "20:00" };
/** Start-of-day or end-of-day, from the send time of a daily summary (Dataverse has one "Daily summary" type). */
export const summaryTypeAt = (time: string): "startOfDay" | "endOfDay" => (/^\d{2}:\d{2}$/.test(time) && time < "12:00" ? "startOfDay" : "endOfDay");

export const ACTION_STATUSES = ["Open", "Acknowledged", "In progress", "Done", "Not feasible"] as const;
export const CAMPAIGN_SEGMENTS = ["did not come this month", "never came", "any"];

export const SAFETY =
  "Clinically necessary care is never delayed or reduced for financial reasons. Doctor-level figures are review triggers, not caps.";

export const DX_NAME: Record<string, string> = {
  I10: "High blood pressure", I25: "Coronary heart disease", E78: "High cholesterol", L20: "Atopic dermatitis", L40: "Psoriasis",
  H90: "Hearing loss", J32: "Chronic sinusitis", M17: "Knee osteoarthritis", M23: "Knee derangement", E11: "Type 2 diabetes",
  K29: "Gastritis", J06: "Upper respiratory infection", G43: "Migraine", H52: "Refraction disorder", G54: "Nerve root disorder", "N39.0": "Urinary tract infection",
  J18: "Pneumonia", I21: "Acute myocardial infarction", A41: "Sepsis", K35: "Appendicitis", S72: "Hip fracture",
};
/**
 * Display names of scope values that are keys in the source (doctor key, service ID from the SQL snapshots).
 * Filled when snapshot details are loaded; values without a name are shown as they are.
 */
const VALUE_NAMES = new Map<string, string>();
export const registerValueNames = (entries: Iterable<[string, string]>) => { for (const [k, v] of entries) VALUE_NAMES.set(k, v); };
export const valName = (v: string) => (v === "" ? "Not recorded" : VALUE_NAMES.get(v) ?? (DX_NAME[v] ? `${v} ${DX_NAME[v]}` : v));

/** Recovery planning: prospect segments and their suggested task (Synapse V7). */
export const PROSPECT_SEGMENTS = ["Missed appointment", "Follow-up due", "Inactive · care due", "Pending referral", "Cancelled visit"];
export const SEGMENT_TASK = ["Reschedule", "Send reminder", "Confirm care need", "Coordinate referral", "Offer new slot"];
/** Fixed specialty order (Synapse V7 order, then others A-Z). Planning trials index specialties by this order. */
export const SPECIALTY_ORDER = ["Cardiology", "Dermatology", "ENT", "Orthopedics", "Internal Medicine", "Ophthalmology", "Pediatrics", "Neurology"];
export const orderSpecialties = (list: string[]) =>
  [...new Set(list)].sort((a, b) => { const i = SPECIALTY_ORDER.indexOf(a), j = SPECIALTY_ORDER.indexOf(b); return (i < 0 ? 99 : i) - (j < 0 ? 99 : j) || (a < b ? -1 : 1); });
export const FUNNEL_STEPS = ["Assigned", "Contacted", "Interested", "Booked", "Attended", "Eligible unique"];
