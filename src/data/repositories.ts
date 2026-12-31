/**
 * Repository contracts. Screens and the store only talk to these interfaces.
 * Phase 1: mock implementations (src/data/mock). Phase 2: Dataverse implementations (src/data/dataverse),
 * one table at a time, without changing screens.
 *
 * Every method is async so the mock behaves like the real data layer.
 */
import type {
  Account, Acknowledgement, Action, ActionFigures, ActivityEntry, AlertType, BusinessUnit, DailyResult, NextMonthRequest, DotcareFeed, DuplicateCodeAttempt, MonthCloseSnapshot,
  Notification, Operations, PatientSnapshotRow, Person, PlanState, Prospect, RescheduleItem, RoleKey, Setup, SnapshotDetailRow, SnapshotSummaryRow,
} from "../domain/types";

/** Existing Dataverse tables: Business Unit (`businessunit`) and Departments. Read only for this app. */
export interface ReferenceDataRepository {
  listBusinessUnits(): Promise<BusinessUnit[]>;
  /** People who can receive alerts and summaries (Dataverse system users, with their security role). */
  listPeople(): Promise<Person[]>;
}

/**
 * The signed-in user and their app role.
 * In the Power Apps host: read from Dataverse (systemuser, its security roles and its teams' roles), see
 * src/data/dataverse/userDataverse.ts. Outside the host: a mock Admin, and Test tools may switch role.
 * `testTools` is true only outside the host. It must never be true for a user read from Dataverse.
 */
export interface CurrentUser {
  id: string;
  name: string;
  role: RoleKey;
  buId?: string;
  testTools: boolean;
  /** True when `name` is the person signed in to Power Apps (not the test user). */
  signedIn?: boolean;
  /** The signed-in person's Job title in Dataverse (empty when none is set). */
  jobTitle?: string;
  /** Insurance Limit Control roles found on the Dataverse user (highest first). Empty on mock data. */
  dataverseRoles?: string[];
  /** Whether the roles could be read. ok=false: role is "none" and `reason` says why. */
  roleCheck?: { ok: boolean; reason: string };
}
export interface UserRepository {
  currentUser(): Promise<CurrentUser>;
}

/** Collections in Setup that hold records with an `id`. */
export type SetupCollection = "accounts" | "buMappings" | "departmentMappings" | "careUnits" | "rules" | "subscriptions" | "actionTypes" | "teams" | "teamMembers";
/** Single-value settings. */
export type SetupSingleton = "defaults" | "general";

/**
 * Insurance settings (tables being created). Feature map:
 *   accounts 01 · rules 02 · defaults/thresholds 03 · subscriptions 04 (ONE list: instant alerts and Start/End-of-day summaries) · actionTypes 05
 *   general (drill-down minimum, default view, summary times, C1). Every change is written to the Activity log (operations).
 *   buMappings / departmentMappings / careUnits: Dotcare code mapping (unique, exact)
 */
export interface SetupRepository {
  load(): Promise<Setup>;
  /** Saves a record. For a new rule or subscription in Dataverse, returns the number Dataverse gave it (LR-02, AS-1002), so the app can log that number. */
  upsert<K extends SetupCollection>(collection: K, record: Setup[K][number]): Promise<string | void>;
  remove(collection: SetupCollection, id: string): Promise<void>;
  saveSingleton<K extends SetupSingleton>(name: K, value: Setup[K]): Promise<void>;
  appendDuplicateAttempt(entry: DuplicateCodeAttempt): Promise<void>;
  /**
   * Finds active accounts by part of their name in the whole Account table (about 11,900 rows, up to 25 back). Only the live setup has it:
   * the app loads just the accounts that have a rule or a subscription, and Add rule uses this to pick any other account.
   */
  searchAccounts?(text: string): Promise<Account[]>;
}

/** Dotcare feed: patients, visits, charges (with unit code), night stays and appointments. Read only. */
export interface DotcareFeedRepository {
  loadMonth(): Promise<DotcareFeed>;
}

/**
 * Charge Per Unique Patient snapshots, loaded daily from SQL by a Dataflow. Read only.
 *   loadSummary  every summary row with a DataDate between `from` and `to` (yyyy-mm-dd, inclusive)
 *   loadDetails  the detail rows of one DataDate (about 3,000 rows a day, so they are read one date at a time)
 *   loadPatients the Charge Per Patient rows of one DataDate (one row per patient; patient IDs, so only the Patients screen reads them)
 */
export interface ChargeSnapshotRepository {
  /** "dataverse" for the real tables, "test" for the stand-in built from the demo data. */
  readonly kind: "dataverse" | "test";
  loadSummary(from: string, to: string): Promise<SnapshotSummaryRow[]>;
  loadDetails(dataDate: string): Promise<SnapshotDetailRow[]>;
  loadPatients(dataDate: string): Promise<PatientSnapshotRow[]>;
}

/** One alert the calculation says exists on a day, to be stored by "Refresh now" if it is not there yet. */
export interface RefreshAlert {
  ruleId: string;
  day: number;
  type: AlertType;
  trigger: string;
  /** Set for a level alert raised by a subscription. */
  subscriptionId?: string;
}
export interface RefreshOutcome { daily: number; alertsCreated: number; alertsExisting: number }

/** System-created and user-created operational records (feature 30-35, 50). */
export interface OperationsRepository {
  /** `monthKnown`: the rows may be read before it, but days are worked out after it (the month on the screens is set by then). */
  load(monthKnown?: Promise<unknown>): Promise<Operations>;
  /**
   * Admin-only "Refresh now" (Dataverse only): store the calculated Daily results (one per limit rule and date, written as
   * an update when it exists) and the alerts of that day that are not stored yet. The normal writer is a Power Automate flow.
   */
  refreshNow?(daily: DailyResult[], alerts: RefreshAlert[]): Promise<RefreshOutcome>;
  acknowledge(alertId: string, ack: Acknowledgement): Promise<void>;
  /** Saves an action. For a new one in Dataverse, returns the number Dataverse gave it (AC-001), so the app shows and logs that number. */
  upsertAction(action: Action): Promise<string | void>;
  /**
   * "Send all actions": saves the batch and all its actions in ONE request, so either all are saved or none. A Power
   * Automate flow starts when the batch is added and posts the actions to the teams. Returns how many were saved.
   */
  sendActionBatch(name: string, items: { action: Action; figures: ActionFigures }[]): Promise<{ count: number }>;
  /** Activity log rows written by people (Setup changes, acknowledgements, actions). Read only once written. */
  appendActivity(entries: ActivityEntry[]): Promise<void>;
  saveReschedule(item: RescheduleItem): Promise<void>;
  /** Patient-level next-month (January) request after clinical-flexibility and patient-agreement confirmation. */
  saveNextMonthRequest(request: NextMonthRequest): Promise<void>;
  addNotification(note: Notification): Promise<void>;
  saveMonthClose(snapshot: MonthCloseSnapshot | null): Promise<void>;
}

/** Recovery planning: prospects per rule (synthetic CRM in Phase 1) and plan state. */
export interface PlanningRepository {
  loadProspects(ruleKey: string, specialties: string[]): Promise<Prospect[]>;
  loadPlans(): Promise<Record<string, PlanState>>;
  savePlan(plan: PlanState): Promise<void>;
}

export interface Repositories {
  /** Which parts read and write the real Dataverse tables (the rest is mock). Absent on a pure mock data set. */
  live?: { setup: boolean; operations: boolean };
  reference: ReferenceDataRepository;
  user: UserRepository;
  setup: SetupRepository;
  feed: DotcareFeedRepository;
  snapshots: ChargeSnapshotRepository;
  operations: OperationsRepository;
  planning: PlanningRepository;
}
