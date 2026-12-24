/**
 * Dataverse table registry.
 *
 * ONLY names that have been confirmed are filled in. Everything else is `null` on purpose.
 * The ilc_ names were read from the Insurance Limit Control solution in "DT New" and the services were generated with
 * `pac code add-data-source -a dataverse -t <logicalName>` (src/generated, never edited by hand).
 * "connected" means a repository in src/data/dataverse reads (and where allowed writes) the table in the Power Apps host.
 * Live Dataverse data is used only for the "SQL snapshots" data set inside the host; everywhere else the mock is used.
 *
 * When a table is ready: fill in its entry, add it with
 *   pac code add-data-source -a dataverse -t <logicalName>
 * then implement the matching repository in src/data/dataverse and flip src/config/dataSources.ts.
 * Never invent a logical name for a table that is still being created.
 */
export interface TableRef {
  /** What the app uses the table for. */
  purpose: string;
  /** Logical name, or null while unknown. */
  logicalName: string | null;
  /** Feature numbers from the tables-and-features document that read or write it. */
  features: string[];
  status: "connected" | "existing" | "being-created" | "dotcare-feed" | "superseded";
}

export const DATAVERSE_TABLES: Record<string, TableRef> = {
  chargeSummary: {
    purpose: "Charge Per Unique Patient: daily cumulative SQL snapshot per DataDate, contractor and department (charge, distinct patients). Authoritative month-to-date figures. Loaded by Dataflow.",
    logicalName: "ilc_chargeperuniquepatient",
    features: ["10 Overview", "11 Limit status", "Alerts"],
    status: "connected",
  },
  chargeDetails: {
    purpose: "Charge Per Unique Patient Details: same snapshot by medical department, specialty, doctor and service. Patients are distinct within a row only. Drill-down.",
    logicalName: "ilc_chargeperuniquepatientdetails",
    features: ["12 Drill-down", "Limit status by specialty"],
    status: "connected",
  },
  chargePerPatient: {
    purpose: "Charge Per Patient: one row per patient per DataDate, account, business unit and department (total charge, number of visits, patient nights, patient code and ID). Holds patient IDs, so read access is limited to the Insurance Limit Control roles. Read, one DataDate at a time, by the Patients screen on the SQL snapshots data set (src/data/dataverse/chargeSnapshotsDataverse.ts loadPatients). Added 24 Dec.",
    logicalName: "ilc_chargeperpatient",
    features: ["Patients"],
    status: "connected",
  },
  systemUser: {
    purpose: "Signed-in user: its security roles (systemuserroles_association) and teams (teammembership_association). Decides the app role. Also the people picker of Alert subscriptions (enabled users only, read only) and the target of a recipient's lookup. Never written.",
    logicalName: "systemuser",
    features: ["Security roles", "B7"],
    status: "connected",
  },
  team: {
    purpose: "Teams of the signed-in user: roles held through a team (teamroles_association).",
    logicalName: "team",
    features: ["Security roles"],
    status: "connected",
  },
  businessUnit: {
    purpose: "Business units (AHJ and the other hospitals). Shared list.",
    logicalName: "businessunit",
    features: ["01-07 Setup", "10 Overview", "all filters"],
    status: "connected",
  },
  department: {
    purpose:
      "Shared Departments table. NOT used: the 17 Dec data model removed the Department table; department codes map straight to a limit group in the ILC setup.",
    logicalName: "cr603_chklst_departments",
    features: [],
    status: "superseded",
  },
  account: { purpose: "Insurance account, read only. The custom Account table (cr301_account, shared with other apps) is used; only the accounts named in src/config/accounts.ts are loaded (Bupa for now) and its other columns are ignored. Owner team has no column.", logicalName: "cr301_account", features: ["01"], status: "connected" },
  limitRule: { purpose: "Limit per account, business unit code (ALL = any business unit) and limit group, with Warning from, Over limit from, patients or nights needed, Busy day above and validity dates. Rules without a limit group or business unit code are skipped and listed.", logicalName: "ilc_limitrule", features: ["02", "03"], status: "connected" },
  alertSubscription: { purpose: "Alert subscriptions: instant alerts (Send when is ONE alert type) and Daily summaries (send time before 12:00 = start of day), with scope (account, BU, group, specialty, doctor, diagnosis, level), Teams link and send time. People are the rows of alertSubscriptionRecipient.", logicalName: "ilc_alertsubscription", features: ["B4b"], status: "connected" },
  alertSubscriptionRecipient: { purpose: "Recipients of a subscription: one row per person per subscription (alternate key), with a lookup to Alert subscription and a lookup to User. The primary column is an autonumber (SR-0001). Restrict Delete: a subscription's rows are deleted before the subscription. The many-to-many with users is not used.", logicalName: "ilc_subscriptionrecipient", features: ["B4b"], status: "connected" },
  actionType: { purpose: "List of actions people can choose from (owner team, direction, default due days). Scope Service and Segment have no column.", logicalName: "ilc_actiontype", features: ["05"], status: "connected" },
  generalSetting: { purpose: "System settings as key and value rows: DrillDownMinimum, DefaultWarningFrom, DefaultOverLimitFrom, DefaultMinimumSample, DefaultBusyDay, ChargeBasisConfirmed. The default view, forecast method and patient reference are kept in the session only.", logicalName: "ilc_generalsetting", features: ["B4c"], status: "connected" },
  activityLog: { purpose: "Activity log: rule, setting and subscription changes (old and new value), alerts raised and acknowledged, actions, messages sent. The app appends rows; it never edits or deletes them.", logicalName: "ilc_changelog", features: ["B4d"], status: "connected" },
  dotcareCodeMapping: { purpose: "Dotcare code for BUs and care units, with the record each maps to. Department codes are in departmentGroup. No table yet, so BU and care-unit mappings stay in the session.", logicalName: null, features: ["Mapping", "Daily unmapped check"], status: "being-created" },
  departmentGroup: { purpose: "Department code from the source and the limit group its charges count toward (OPD & ER, INP, ICU).", logicalName: "ilc_departmentgroup", features: ["Mapping"], status: "connected" },
  careUnit: { purpose: "Care unit (clinic, ER, ward, ICU) with its Dotcare unit code and department", logicalName: null, features: ["INP/ICU attribution"], status: "being-created" },
  dailyStatus: { purpose: "Result per limit rule per day. Read by the app. Written by a Power Automate flow, or by the Admin-only Refresh now.", logicalName: "ilc_dailystatus", features: ["10", "11", "12"], status: "connected" },
  alert: { purpose: "Alert raised for a Daily result (Event: Warning, Over limit, Expected warning, Expected over limit). Acknowledged by / on: open until acknowledged. Read by the app; the app writes only the acknowledgement (and Refresh now).", logicalName: "ilc_alert", features: ["30", "B8"], status: "connected" },
  action: { purpose: "Task for a team with due date, status, assigned user and outcome", logicalName: "ilc_action", features: ["31", "32"], status: "connected" },
  rescheduleItem: { purpose: "Coordinator decision on one appointment. The table was deleted from the solution (17 Dec data model): reschedule items stay in the session.", logicalName: null, features: ["33"], status: "superseded" },
  unmappedCode: { purpose: "Daily list of incoming Dotcare codes not found in Setup", logicalName: null, features: ["Daily unmapped check"], status: "being-created" },
  monthClose: { purpose: "Frozen month figures (Phase 2)", logicalName: null, features: ["50"], status: "being-created" },
  recoveryPlan: { purpose: "Approved recovery plan versions and saved scenarios", logicalName: null, features: ["Recovery planning"], status: "being-created" },
  // Patient-level Dotcare tables: replaced by the SQL snapshots above (no such tables exist in the solution).
  patient: { purpose: "Dotcare patient (ID only). Replaced by the SQL snapshots.", logicalName: null, features: ["read only"], status: "superseded" },
  visit: { purpose: "Dotcare visit with type, account, BU, department and unit codes. Replaced by the SQL snapshots.", logicalName: null, features: ["read only"], status: "superseded" },
  charge: { purpose: "Dotcare billed line with unit code, specialty and doctor. Replaced by the SQL snapshots.", logicalName: null, features: ["read only"], status: "superseded" },
  nightStay: { purpose: "Dotcare night in INP or ICU, one per patient per night", logicalName: null, features: ["26"], status: "dotcare-feed" },
  appointment: { purpose: "Dotcare booking", logicalName: null, features: ["33", "52"], status: "dotcare-feed" },
};
