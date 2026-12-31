/**
 * Domain model for Insurance Limit Control.
 *
 * These are application shapes, not Dataverse rows. Repositories translate between the two,
 * so final logical names never leak into screens or calculations.
 *
 * Day numbers are days of the monitored month (1..31 for December 2026). Day 32 = 1 January.
 */

/* ------------------------------------------------------------------ */
/* Limit groups and calculation models                                 */
/* ------------------------------------------------------------------ */

/**
 * OPD and ER share ONE limit and count unique patients across both.
 * INP and ICU each have their own limit and count patient-nights.
 */
export type LimitGroup = "OPD_ER" | "INP" | "ICU";
export type CountingUnit = "patient" | "night";
export type VisitType = "OPD examination" | "OPD follow-up" | "ER" | "INP" | "ICU";
export type LimitStatus = "nodata" | "green" | "amber" | "red";
/**
 * How the month-end forecast continues the month:
 *   trailing7    pace of the last 7 days (Insurance Limit Control prototype, default)
 *   monthToDate  month-to-date run rate x month-to-date average per patient (Synapse V7)
 */
export type ForecastMethod = "trailing7" | "monthToDate";

/* ------------------------------------------------------------------ */
/* Shared list (Business Unit is an existing table)                     */
/* ------------------------------------------------------------------ */

export interface BusinessUnit {
  id: string;
  name: string;
  active: boolean;
}

/* ------------------------------------------------------------------ */
/* Insurance settings (tables being created)                           */
/* ------------------------------------------------------------------ */

export interface Account {
  id: string;
  name: string;
  /** Exact Dotcare account code. Required and unique in Setup. */
  dotcareCode: string;
  active: boolean;
  /** Code of the owner team. */
  ownerTeam: string;
}

/** Dotcare code of a business unit (the BU table itself has no Dotcare code column). */
export interface BuMapping {
  id: string;
  businessUnitId: string;
  dotcareCode: string;
  active: boolean;
}

/**
 * A source department code and the limit group its charges belong to (17 Dec data model: there is no Department
 * table; each Dotcare / SQL department maps to one group). `name` is a display name only.
 */
export interface DepartmentMapping {
  id: string;
  name: string;
  dotcareCode: string;
  limitGroup: LimitGroup;
  active: boolean;
}

/** A care unit (clinic, ER, ward, ICU) and the limit group of the charges on it. Each charge line names its unit. */
export interface CareUnit {
  id: string;
  name: string;
  dotcareCode: string;
  limitGroup: LimitGroup;
  active: boolean;
}

export type DotcareCodeType = "Account" | "Business unit" | "Department" | "Care unit";

export interface LimitRule {
  id: string;
  accountId: string;
  /** A business unit, or "All" (all business units). A rule for one BU takes precedence over an "All" rule. */
  buId: string;
  /** The limit group also decides what is counted (GROUP_UNIT): per unique patient or per patient-night. */
  group: LimitGroup;
  /** Limit per patient (OPD & ER) or per patient-night (INP, ICU), SAR. */
  limit: number;
  /** Warning from (% of the limit). */
  amber: number;
  /** Over limit from (% of the limit). */
  red: number;
  /** Patients or nights needed for a status. */
  min: number;
  /** Busy day above (% of a normal day). */
  rush: number;
  /** Valid from / Valid to (empty = open). Rules are never deleted: set Valid to instead. */
  from: string;
  to: string;
  status: "Active" | "Inactive";
}

export interface ThresholdDefaults {
  amber: number;
  red: number;
  min: number;
  rush: number;
}

export type AlertType = "warning" | "overLimit" | "expectedWarning" | "expectedOverLimit";

export type ScopeField = "spec" | "doc" | "dx" | "svc";
export type Scope = Partial<Record<ScopeField, string>>;

/**
 * App roles. In the Power Apps host the role comes from the signed-in user's Dataverse security roles
 * (src/domain/securityRoles.ts): admin = "Insurance Limit Control - Admin", analyst = "… - User",
 * viewer = "… - View Only", none = none of them (No access). coord, mgmt and cc are later-phase roles with no
 * Dataverse role yet: Test tools only. On mock data the role is chosen in Test tools.
 */
export type RoleKey = "admin" | "analyst" | "viewer" | "none" | "coord" | "mgmt" | "cc";

/** A user who can receive messages (Dataverse system user in production). */
export interface Person {
  id: string;
  name: string;
  role: RoleKey;
  /** OPD Coordinators belong to one business unit. */
  buId?: string;
  /** A Dataverse user that is disabled. Still shown by name on the subscriptions it is a recipient of, never offered in the picker. */
  inactive?: boolean;
}

/**
 * Alert subscription (Settings › Alert subscriptions): ONE list for who gets which alert or summary.
 *  - instant      operational alerts as they are raised. `sendWhen` is ONE alert type (Dataverse: a single choice of
 *                 Warning, Over limit, Expected warning, Expected over limit); several types need several subscriptions.
 *                 A level scope (specialty, doctor, diagnosis) also raises alerts for that level (Warning or Over limit
 *                 only: the forecast is not calculated per level); a doctor makes the subscription doctor level.
 *  - startOfDay / endOfDay   scheduled summaries at `time`. They are messages, never alerts: not counted or acknowledged.
 *                 Dataverse has one type, "Daily summary": a send time before 12:00 is start-of-day, otherwise end-of-day.
 * Empty (All) account, BU or group means all. Messages never carry patient details.
 */
export type SubscriptionType = "instant" | "startOfDay" | "endOfDay";
export interface AlertSubscription {
  id: string;
  type: SubscriptionType;
  accountId: string | "All";
  buId: string | "All";
  group: LimitGroup | "All";
  scope: Scope;
  /** The alert type this subscription receives. Empty for summaries. */
  sendWhen: AlertType | "";
  /** Person ids. */
  people: string[];
  /**
   * Set by the edit form only: the people the form showed when it was opened. A Dataverse save compares it with the chosen
   * people and the stored rows, so it changes only what the admin changed. Never stored, never returned by a load; when it
   * is missing (turning a subscription on or off) the recipients are left alone.
   */
  peopleAtOpen?: string[];
  /** Teams chat or channel link (https://teams.microsoft.com/...). */
  teamsLink: string;
  /** Send time for summaries (HH:MM). Not used for instant alerts. */
  time: string;
  active: boolean;
  /** Day of the month the subscription was added: level alerts are raised from this day on. */
  fromDay: number;
}

/**
 * The drill-down row an alert popup was opened for: the scope of the subscription it adds, what the row is called, and how
 * the row stands today (month to date, as of the as-of day, the same figures the alert engine uses).
 */
export interface RowAlertDraft extends Pick<AlertSubscription, "accountId" | "buId" | "scope"> {
  group: LimitGroup;
  /** The row's own value ("Neurology"). */
  name: string;
  /** The path from the first level ("Neurology › Dr X"). */
  path: string;
  now: {
    status: LimitStatus;
    avg: number | null;
    limit: number;
    /** Patients (or patient-nights) a row needs before it gets a status. */
    min: number;
    /** False when the row has no exact figure (SQL snapshot rows above one source row). */
    exact: boolean;
  };
}

/** A team (Dataverse ilc_team): it owns actions and receives alerts. */
export interface Team {
  id: string;
  name: string;
  /** Unique and fixed once saved: roles and flows find the team by it. */
  code: string;
  active: boolean;
  teamsChatId: string;
  /** Its value in the old Owner team choice. Null for a team added after the choice was replaced. */
  legacy: number | null;
}
/** A person in a team (Dataverse ilc_teammember). */
export interface TeamMember {
  id: string;
  teamId: string;
  userId: string;
  userName: string;
  active: boolean;
}

export interface ActionType {
  id: string;
  name: string;
  /** Id of the owner team. */
  owner: string;
  scope: ScopeField[];
  direction: "Increase" | "Decrease" | "Both";
  dueDays: number;
  segment: boolean;
  active: boolean;
}

export interface GeneralSettings {
  /** Minimum patients or nights for a drill-down row to get a status. */
  levelMin: number;
  /** Limit group the app opens on. A UI preference, not stored in Dataverse (System settings has no such row). */
  defaultGroup: LimitGroup;
  /** Charge basis confirmed (C1). Banner shows until confirmed. */
  chargeBasisConfirmed: boolean;
  /** Recovery planning assumptions (configurable, not confirmed business rules). */
  planning: PlanningAssumptions;
  /** How the month-end forecast continues the month (Dotcare codes are always unique across Setup). */
  forecastMethod: ForecastMethod;
  /** Monthly charge per patient above which a patient is flagged for rebooking review (Synapse V5-V7). Separate from the contract limit. */
  patientReference: number;
}

/** Portfolio what-if contract (session only, never saved to Setup): forecast count, charge and limit. */
export interface WhatIfContract { id: string; name: string; N: number; C: number; L: number }

export interface PlanningAssumptions {
  conversionPct: number;
  unitCost: number;
  capacitySharePct: number;
  trials: number;
  /** Fixed specialty weights for capacity (Synapse V7). When absent, the observed month-to-date share is used. */
  capacityWeights?: Record<string, number> | null;
}

export type ActivityEvent =
  | "Rule changed" | "Setting changed" | "Subscription added" | "Subscription changed" | "Subscription removed" | "Scenario rule added" | "Scenario rule changed" | "Exclusion added" | "Exclusion changed"
  | "Alert raised" | "Alert acknowledged" | "Action created" | "Action status changed" | "Action reassigned" | "Message sent";

/** One Activity log row (read only for everyone). Setup changes keep the old and the new value. */
export interface ActivityEntry {
  /** Display time, e.g. "17 Dec 14:05". */
  at: string;
  /** Day of the month, for sorting and filtering. */
  day: number;
  /** HH:MM, for sorting within a day. */
  time: string;
  /** Person, or "System". */
  user: string;
  event: ActivityEvent;
  recordType: string;
  record: string;
  field: string;
  old: string;
  new: string;
  note: string;
  /** Subscription the row belongs to (Message sent), for "Last sent" links. */
  subscriptionId?: string;
}

export interface DuplicateCodeAttempt {
  at: string;
  user: string;
  code: string;
  attemptedFor: string;
  existingOwner: string;
}

export interface Setup {
  accounts: Account[];
  buMappings: BuMapping[];
  departmentMappings: DepartmentMapping[];
  careUnits: CareUnit[];
  rules: LimitRule[];
  defaults: ThresholdDefaults;
  subscriptions: AlertSubscription[];
  actionTypes: ActionType[];
  /** Every team, inactive ones too (their old actions still show the name). */
  teams: Team[];
  teamMembers: TeamMember[];
  general: GeneralSettings;
  duplicateAttempts: DuplicateCodeAttempt[];
  /** Rows that exist in Dataverse but could not be used (for example a rule without a limit group), one sentence each. */
  notes?: string[];
  /** The Dataverse users that are recipients of a subscription (names, and whether they are disabled). People are read separately; this keeps a disabled recipient visible. */
  recipientPeople?: Person[];
}

/* ------------------------------------------------------------------ */
/* Dotcare feed (read only)                                            */
/* ------------------------------------------------------------------ */

export interface Visit {
  id: string;
  patientId: string;
  day: number;
  accountCode: string;
  buCode: string;
  deptCode: string;
  unitCode: string;
  type: VisitType;
  specialty: string;
  doctor: string;
  diagnosis: string;
}

export interface ChargeLine {
  id: string;
  visitId: string;
  patientId: string;
  day: number;
  accountCode: string;
  buCode: string;
  /** The unit the charge belongs to. INP and ICU charges are attributed by this code. */
  unitCode: string;
  specialty: string;
  doctor: string;
  diagnosis: string;
  service: string;
  amount: number;
  status: "active" | "cancelled" | "credit";
  /** Lines created by the recovery-plan simulation. */
  source?: "feed" | "plan";
  planVersion?: number;
  prospectId?: number;
}

export interface NightStay {
  id: string;
  visitId: string;
  patientId: string;
  accountCode: string;
  buCode: string;
  unitCode: string;
  day: number;
}

export interface Appointment {
  id: string;
  patientId: string;
  accountCode: string;
  buCode: string;
  unitCode: string;
  specialty: string;
  doctor: string;
  day: number;
  bookedDay: number;
}

/* ------------------------------------------------------------------ */
/* SQL / Dataflow snapshots (Dataverse: ilc_chargeperuniquepatient and  */
/* ilc_chargeperuniquepatientdetails). Cumulative month to date per     */
/* DataDate: read one DataDate, never add DataDates together.           */
/* ------------------------------------------------------------------ */

/** One row of Charge Per Unique Patient: the authoritative month-to-date figures of one contractor and department. */
export interface SnapshotSummaryRow {
  id: string;
  /** As-of date of the cumulative SQL data (yyyy-mm-dd). */
  dataDate: string;
  contractor: string;
  department: string;
  charge: number;
  /** Distinct patients, already deduplicated in SQL. Never rebuilt from the details. */
  uniquePatients: number;
  /**
   * Patient-nights of an INP or ICU row (month to date, like the charge). 0 on OPD and ER rows and on rows loaded before
   * the column was filled. INP and ICU are counted per patient-night, so a night row with 0 here cannot be used.
   */
  patientNights?: number;
  /** When the row was loaded; the latest copy wins if a DataDate was loaded twice. */
  createdOn: string;
  /** Business Unit lookup (the id of the Dataverse business unit). Empty on rows loaded before the column was filled. */
  buId?: string;
  /** Account Name lookup: the name of the account it points to, and its row id. Used when Contractor Name is empty. */
  accountName?: string;
  accountRef?: string;
}

/**
 * One row of Charge Per Patient: the month-to-date charge of ONE patient in one account, business unit and department on
 * one DataDate. Holds patient IDs, so only the Insurance Limit Control roles may read the table.
 */
export interface PatientSnapshotRow {
  id: string;
  dataDate: string;
  /** Patient code shown to people (for example the MRN), and the numeric patient ID. */
  patientCode: string;
  patientId: string;
  department: string;
  visits: number;
  /** Patient-nights of an INP or ICU row. 0 on OPD and ER rows. */
  nights: number;
  charge: number;
  createdOn: string;
  buId?: string;
  accountName?: string;
  accountRef?: string;
}

/** One row of Charge Per Unique Patient Details. UniquePatient is distinct only within this row's grain. */
export interface SnapshotDetailRow {
  id: string;
  dataDate: string;
  contractor: string;
  medicalDepartment: string;
  specialty: string;
  doctorKey: string;
  doctorName: string;
  serviceId: string;
  serviceName: string;
  charge: number;
  uniquePatients: number;
  /**
   * Exact counts of the whole doctor and the whole specialty (every row of the same doctor or specialty carries the
   * same number), so a doctor or specialty row of the drill-down shows exact patients. Nights are for INP and ICU.
   * Missing on rows loaded before the columns were filled.
   */
  doctorPatients?: number;
  specialtyPatients?: number;
  doctorNights?: number;
  specialtyNights?: number;
  /**
   * Service Days Charged (ilc_servicedayscharged, added 27 Dec): the patient-nights on which this row's service was charged (one doctor,
   * one service, one medical department). It differs from row to row, unlike the doctor and specialty counts. It is the row's own night
   * count, so INP and ICU use it (OPD & ER count patients, from UniquePatient).
   */
  serviceDays?: number;
  createdOn: string;
  /** Same as on the summary rows. */
  buId?: string;
  accountName?: string;
  accountRef?: string;
}

export interface DotcareFeed {
  visits: Visit[];
  lines: ChargeLine[];
  nights: NightStay[];
  appointments: Appointment[];
  /** Patients whose insurance coverage needs review before a new booking (stand-in for an eligibility check). */
  coverageReview: string[];
  /** Days available in the feed and the backfill window. */
  maxDay: number;
  backfill: [number, number] | null;
}

/* ------------------------------------------------------------------ */
/* Created by the system and by users                                   */
/* ------------------------------------------------------------------ */

export interface Alert {
  id: string;
  type: AlertType;
  ruleId: string;
  accountId: string;
  buId: string;
  group: LimitGroup;
  day: number;
  trigger: string;
  util: number | null;
  projUtil: number | null;
  /** Set for alerts raised by a subscription with a level scope (specialty, doctor or diagnosis). */
  subscriptionId?: string;
  scope?: Scope;
}

export interface Acknowledgement {
  by: string;
  at: string;
  day: number;
}

export type ActionStatus = "Open" | "Acknowledged" | "In progress" | "Done" | "Not feasible";

/**
 * The figures of the row an action was chosen on, kept with the action so a later report shows why it was taken
 * (Dataverse: the snapshot columns on Action). Empty when the action was not chosen on a row (Limit status, an alert).
 */
export interface ActionFigures {
  /** The business unit open in the drill-down when the action was added (the snapshot rows' unit), e.g. "AHJ" or "All hospitals". */
  businessUnit: string;
  specialty: string;
  doctor: string;
  diagnosis: string;
  serviceCode: string;
  service: string;
  patients: number | null;
  charge: number | null;
  average: number | null;
  overUnder: number | null;
}

/** An action that was chosen but not sent yet. "Send all actions" sends the whole list as one batch. */
export interface PendingAction {
  key: string;
  action: Omit<Action, "id" | "status" | "note" | "createdDay" | "before" | "history">;
  figures: ActionFigures;
  /** "Bupa · AHJ · OPD & ER" and "Emergency › Dr. Zeyad", for the list. */
  where: string;
  path: string;
  addedAt: string;
}

export interface Action {
  id: string;
  /** The limit rule in force when the action was created (Dataverse: Limit rule link). Set by the store. */
  ruleId?: string;
  alertId: string | null;
  accountId: string;
  buId: string;
  group: LimitGroup;
  type: string;
  /** Id of the owner team. */
  owner: string;
  scope: Scope;
  direction: "Increase" | "Decrease" | "";
  segment: string;
  assigned: string;
  due: string;
  status: ActionStatus;
  note: string;
  createdDay: number;
  before: number | null;
  history: { status: ActionStatus; by: string; at: string }[];
}

export interface RescheduleItem {
  appointmentId: string;
  flexible: "Yes" | "No";
  reason: string;
  by: string;
  taskNo: number | null;
  task: RescheduleTask | null;
  rev: number;
}

export interface RescheduleTask {
  id: string;
  appointmentId: string;
  patientId: string;
  specialty: string;
  day: number;
  reason: string;
  status: "Open" | "Done";
  ruleKey: string;
}

export interface NextMonthRequest {
  id: string;
  patientId: string;
  ruleKey: string;
  day: number;
  by: string;
  at: string;
  charge: number;
  reference: number;
  status: "Requested" | "Booked" | "Declined";
}

export interface Notification {
  id: string;
  day: number;
  time: string;
  kind: "alert" | "task" | "scheduled" | "plan";
  channel: string;
  audience: string;
  buId?: string;
  title: string;
  body: string;
}

/**
 * One stored Daily result (Dataverse ilc_dailystatus): the figures and statuses of one limit rule on one day.
 * Written by a Power Automate flow, or by the Admin-only "Refresh now". The app reads them.
 */
export interface DailyResult {
  ruleId: string;
  /** Status date (yyyy-mm-dd). */
  date: string;
  /** When the figures were calculated (ISO date-time). */
  lastRefresh: string;
  count: number;
  charge: number;
  limit: number;
  average: number | null;
  headroom: number | null;
  /** Used %, as a fraction (0.97 = 97%). */
  used: number | null;
  loss: number | null;
  statusToday: LimitStatus;
  statusExpected: LimitStatus;
  expectedCount: number | null;
  expectedCharge: number | null;
  busyDay: boolean;
}

export interface RuleAlert {
  id: string;
  direction: "above" | "below";
  ruleName: string;
  /** The action type the rule suggests, and the team its alerts go to (ids; empty: none chosen). */
  actionTypeId: string;
  sendTo: string;
  /** Day of the month. */
  day: number;
  trigger: string;
}

export interface Operations {
  acks: Record<string, Acknowledgement>;
  /**
   * Alerts stored in Dataverse (Alert table). Present only when the data set reads them from there: the alert list is
   * then exactly these rows. Absent on mock data, where the alerts are derived from the figures.
   */
  alerts?: Alert[];
  /** Alerts raised by scenario rules (flow "ILC - Run scenario rules"). Kept apart from the limit alerts: they have no limit rule. */
  ruleAlerts?: RuleAlert[];
  /** Daily results read from Dataverse (absent on mock data). */
  daily?: DailyResult[];
  actions: Action[];
  /** Activity log rows written by users (Setup changes, acknowledgements, actions). System rows are derived. */
  activity: ActivityEntry[];
  resched: Record<string, RescheduleItem>;
  /** Patient-level requests for a next-month appointment (clinically flexible, patient agreed). */
  nextMonthRequests: Record<string, NextMonthRequest>;
  notes: Notification[];
  monthClose: MonthCloseSnapshot | null;
}

export interface MonthCloseSnapshot {
  at: string;
  by: string;
  day: number;
  rows: {
    ruleId: string;
    name: string;
    unit: CountingUnit;
    count: number;
    charge: number;
    average: number | null;
    limit: number;
    ceiling: number | null;
    loss: number | null;
    status: LimitStatus;
  }[];
}

/* ------------------------------------------------------------------ */
/* Recovery planning (OPD & ER rules)                                   */
/* ------------------------------------------------------------------ */

export interface Prospect {
  id: number;
  specialty: string;
  segment: number;
  coverage: boolean;
  consent: boolean;
  careDue: boolean;
}

export interface PlanVersion {
  no: number;
  day: number;
  by: string;
  targets: Record<string, number>;
  gap: number;
  forecastCharge: number;
  suggested: number;
  count: number;
  price: number;
  rate: number;
  gross: number;
  segment: number;
  /** Per specialty at approval: headroom, daily slot rate and average used for simulated attendees. */
  specs: Record<string, { net: number; slotRate: number; avg: number }>;
}

export interface SavedScenario {
  name: string;
  targets: Record<string, number>;
}

export interface PlanState {
  ruleKey: string;
  overrides: Record<string, number>;
  locks: Record<string, boolean>;
  scenarios: SavedScenario[];
  versions: PlanVersion[];
  segment: number;
  conversionPct: number;
  unitCost: number;
}
