/**
 * Application state. Screens read data and derived results from here and call the mutations below.
 * Every write goes through a repository, then the affected slice is reloaded from it, so the
 * in-memory state always matches what the data layer holds (mock now, Dataverse later).
 * All calculations come from src/domain/engine; nothing is computed ad hoc in screens.
 */
import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { getContext } from "@microsoft/power-apps/app";
import { availableScenarios, createRepositories, defaultScenario, rolesEnforced, SCENARIOS, type Repositories, type ScenarioDef } from "../data";
import type { SetupCollection, SetupSingleton } from "../data/repositories";
import { DIM, fmtISO, iso, isoToDay, MONTH, monthOfIso, setMonth, todayDay, todayIso } from "../domain/calendar";
import { GROUP_LABEL, GROUP_UNIT, LIMIT_GROUPS, registerValueNames, valName } from "../domain/constants";
import { isTeam, TEAM_CODE, teamByCode } from "../domain/teams";
import { alertMessages, alertRaisedEntries, operationalAlerts, sortAlerts, subscriptionAlerts } from "../domain/engine/alerts";
import { actionLogNote } from "../domain/engine/actionLog";
import { fieldValue, level, pathText } from "../domain/engine/drill";
import { simulateExecution, type ExecutionResult } from "../domain/engine/execution";
import { dayRows, evaluate, ruleOnDay, type Evaluation } from "../domain/engine/limits";
import { buildReadModel, ruleKey, withExtraLines, type ReadModel, type ResolvedLine, type RuleIndex, type VT } from "../domain/engine/readModel";
import { unmappedCheck, type UnmappedCode } from "../domain/engine/mapping";
import { buildSnapshotModel, detailValues, filterDetails, resolveDetails, serviceValue, snapshotDateOn, SOURCE_BU } from "../domain/engine/snapshots";
import { scheduledMessages, type SummaryContent } from "../domain/engine/summaries";
import { shortDay } from "../domain/calendar";
import { loadAllLines, loadPastInpatientMonth, loadPastMonth, newestServiceDate } from "../data/dataverse/serviceLinesDataverse";
import { historyForecast, lastMonthActual, monthSeries } from "../domain/engine/historyForecast";
import type { InpatientLine } from "../domain/engine/serviceLines";
import { loadExclusions, type ExclusionCode } from "../data/dataverse/exclusionsDataverse";
import { lineIndex, type LineSet } from "../domain/engine/lineModel";
import { exclude, inScope, splitInpatient, withMonthBefore } from "../domain/engine/serviceLines";
import { navigationItems, navigationTree, screenFromHash, screenHref } from "../navigation";
import { SCREENS, permsFor, roleKey, roleLabel, rolesFor, type AlertTab, type Perms, type Role, type ScreenId } from "../domain/permissions";
import type {
  Action, ActionFigures, ActivityEntry, Alert, BusinessUnit, DailyResult, DotcareFeed, DuplicateCodeAttempt, LimitGroup, LimitRule,
  MonthCloseSnapshot, Operations, PendingAction, Person, PlanState, PlanVersion, Prospect, RescheduleItem, RowAlertDraft, Scope, ScopeField, Setup, SnapshotDetailRow, SnapshotSummaryRow, WhatIfContract,
} from "../domain/types";

export interface Selection { accountId: string; buId: string; group: LimitGroup }
export interface DrillState { view: ScopeField; open: Record<string, 1>; from: number | null; to: number | null; vt: VT | null; q: string }
export type SetupOp =
  | { kind: "upsert"; collection: SetupCollection; record: Setup[SetupCollection][number] }
  | { kind: "remove"; collection: SetupCollection; id: string }
  | { kind: "singleton"; name: SetupSingleton; value: Setup[SetupSingleton] };
/** One Activity log row to write: who and when are added by the store. */
export type LogChange = Omit<ActivityEntry, "at" | "day" | "time" | "user" | "note"> & { note?: string };

/** Display time of a row written now: As-of day of the month and the clock time. */
const PENDING_KEY = "ilc.pendingActions";
const clock = () => { const d = new Date(); return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`; };
const byNewest = (a: ActivityEntry, b: ActivityEntry) => b.day - a.day || (b.time < a.time ? -1 : b.time > a.time ? 1 : 0);

interface Data {
  repos: Repositories;
  /** Which parts read and write the real Dataverse tables (Setup, and Operations: alerts, actions, Activity log). */
  live: { setup: boolean; operations: boolean };
  bus: BusinessUnit[];
  /** Every business unit of the reference table: what a rule or subscription can be set for. The feed's pseudo unit is not one of them. */
  units: BusinessUnit[];
  people: Person[];
  setup: Setup;
  /** Setup as loaded, so the mapping screen can show codes that were unmapped and later mapped. */
  initialSetup: Setup;
  feed: DotcareFeed;
  /** SQL snapshot data set: the month's summary snapshots and where they come from. Null for patient-level data sets. */
  snap: { summary: SnapshotSummaryRow[]; kind: "dataverse" | "test" } | null;
  ops: Operations;
  plans: Record<string, PlanState>;
  /** Live app: the service lines of the month and the exclusion codes, read once. The figures come from them. Null: the SQL summary is used. */
  lines: { set: LineSet; codes: ExclusionCode[] } | null;
  /** Why the service lines could not be read (the app then uses the SQL summary). */
  linesError: string;
  /** The app is open and the service lines are still being read: screens that need them wait. */
  linesLoading: boolean;
  /** The OPD & ER lines are in and the Inpatient lines are still being read: `lines.set.inp` is empty until then. */
  inpLoading: boolean;
  /** Why the Inpatient lines could not be read. */
  inpError: string;
}

const blankDrill: DrillState = { view: "spec", open: {}, from: null, to: null, vt: null, q: "" };

function useAppState() {
  const [scenario, setScenario] = useState<ScenarioDef>(defaultScenario);
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [prospects, setProspects] = useState<Record<string, Prospect[]>>({});
  /** Safe default: no access until the signed-in user's role is known. */
  const [roleId, setRoleId] = useState("none");
  /** Signed-in user. In the Power Apps host from Dataverse (no Test tools); outside the host a mock user with Test tools. */
  const [user, setUser] = useState<{ name: string; testTools: boolean; signedIn: boolean; jobTitle: string; ownRoleId: string; dataverseRoles: string[]; roleCheck: { ok: boolean; reason: string } } | null>(null);
  /** Test tools switch: show the screens hidden in Phase 1. */
  const [laterPhases, setLaterPhases] = useState(false);
  const needsDefault = useRef(true);
  /** Set while another month is opened: the account, unit and department stay as chosen. */
  const keepSel = useRef<Selection | null>(null);
  const freshCodes = useRef<ExclusionCode[] | null>(null);
  const [sel, setSel] = useState<Selection>(scenario.sel);
  const [ov, setOv] = useState<{ accountId: string; buId: string; group: LimitGroup | "All" }>({ accountId: "All", buId: "All", group: "All" });
  const [asof, setAsof] = useState(scenario.startDay);
  const [screen, setScreen] = useState<ScreenId>(() => screenFromHash(window.location.hash) || scenario.screen);
  const [drill, setDrillState] = useState<DrillState>(blankDrill);
  const [alertTab, setAlertTab] = useState<AlertTab>("alerts");
  /** "hub" is the Setup landing page (grouped section cards); any other value is an open Setup section. */
  const [setupTab, setSetupTab] = useState("hub");
  const [mappingTab, setMappingTab] = useState("unmapped");
  const [toast, setToast] = useState("");
  const [actionDraft, setActionDraft] = useState<Partial<Action> & { level?: boolean; figures?: ActionFigures; typeId?: string } | null>(null);
  /** Actions chosen but not sent yet. Kept in this browser, so a refresh does not lose them; nothing is in Dataverse until "Send all actions". */
  const [savedPending, setPendingState] = useState<PendingAction[]>(() => {
    try { const v = JSON.parse(localStorage.getItem(PENDING_KEY) || "[]"); return Array.isArray(v) ? v : []; } catch { return []; }
  });
  const setPending = (next: PendingAction[]) => { setPendingState(next); try { localStorage.setItem(PENDING_KEY, JSON.stringify(next)); } catch { /* storage full or blocked: the list still works for this session */ } };
  const [sending, setSending] = useState(false);
  /** The "Put an alert on …" popup opened from a drill-down row: the row's scope and how it stands today. */
  const [subscriptionDraft, setSubscriptionDraft] = useState<RowAlertDraft | null>(null);
  /** Portfolio what-if (session only): overrides per rule id and extra contracts. Never saved to Setup. */
  const [whatIf, setWhatIf] = useState<{ rows: Record<string, { N: number; C: number; L: number }>; extra: WhatIfContract[] }>({ rows: {}, extra: scenario.portfolioExtras });
  const loadNo = useRef(0);
  /** SQL snapshots: a date picked in another month (As of). The next load opens that month on that day. */
  const wantDate = useRef<string | null>(null);
  /** SQL snapshots: the newest DataDate up to today (yyyy-mm-dd). As of never goes past it. */
  const [newest, setNewest] = useState<string | null>(null);
  /** Snapshot details already read, by DataDate (about 3,000 rows a day, read one date at a time). */
  const detailCache = useRef(new Map<string, SnapshotDetailRow[]>());
  const [detailRows, setDetailRows] = useState<{ date: string; rows: SnapshotDetailRow[] } | null>(null);
  const [detailState, setDetailState] = useState<{ loading: boolean; error: string | null }>({ loading: false, error: null });
  /** Bumped by "Try again" on a failed read of the details. */
  const [detailTry, setDetailTry] = useState(0);
  /** The newest day's details, started while the rest of the app is still loading (see load) so they are not read one stage after it. */
  const detailAhead = useRef<{ repos: Repositories; date: string; rows: Promise<SnapshotDetailRow[]> } | null>(null);

  /* ---------- Loading ---------- */
  const load = useCallback(async (sc: ScenarioDef) => {
    const no = ++loadNo.current;
    setData(null);
    setError(null);
    // React starts this twice in development: only the last start reads anything.
    await Promise.resolve();
    if (no !== loadNo.current) return;
    try {
      const repos = createRepositories(sc);
      const snapSet = sc.id === "snap";
      const live = snapSet && repos.snapshots.kind === "dataverse";
      /** A promise that is waited for later: a failure before that is not an unhandled one. */
      const ahead = <T,>(p: Promise<T>): Promise<T> => { p.catch(() => undefined); return p; };
      // The role comes from the signed-in user (Dataverse security roles in the host). Only Test tools, which exist
      // only outside the host, may switch it afterwards; without Test tools it is set again from the user every load.
      const meP = ahead(repos.user.currentUser());
      /** False: the user has no role, or a newer load started. */
      const signIn = async () => {
        const me = await meP;
        if (no !== loadNo.current) return false;
        const ownRoleId = me.role === "coord" && me.buId ? "coord:" + me.buId : me.role;
        setUser((u) => {
          if (!u || !me.testTools) setRoleId(ownRoleId);
          return { name: me.name, testTools: me.testTools, signedIn: !!me.signedIn, jobTitle: me.jobTitle || "", ownRoleId, dataverseRoles: me.dataverseRoles || [], roleCheck: me.roleCheck || { ok: true, reason: "" } };
        });
        return me.role !== "none" || me.testTools;
      };
      // Roles enforced: the user first, because a user without an Insurance Limit Control role gets no data at all.
      // Not enforced yet: everyone gets in, so the data is read without waiting for the user's name.
      const userFirst = !live || rolesEnforced();
      if (userFirst && !(await signIn())) return;
      // The month: on the SQL snapshots the month of the date picked in As of, else the month of the newest snapshot up to
      // today (so a new month opens once its first snapshot is loaded). The demo data sets are December 2026.
      let latest: string | null = null, lineUnit = "";
      // The service lines of the whole month, read once: moving between days, groups and screens then needs no new read.
      const readLines = () => { const l = loadAllLines(iso(1), iso(DIM)); return { opd: ahead(l.opd), inp: ahead(l.inp) }; };
      let lineReads: ReturnType<typeof readLines> | null = null;
      freshCodes.current = null;
      const today = todayIso(), [ty, tm] = monthOfIso(today);
      // Live app: nothing below waits for an answer it does not need. The month is nearly always this month, so its lines
      // are read at once; when the newest line turns out to be in an earlier month, that month is read instead.
      if (live) {
        const [y, mi] = monthOfIso(wantDate.current || today);
        setMonth(y, mi);
        lineReads = readLines();
      }
      const codesP = live ? ahead(loadExclusions()) : Promise.resolve([] as ExclusionCode[]);
      const newestP = live ? newestServiceDate(today).catch(() => null) : Promise.resolve(null);
      const busP = ahead(repos.reference.listBusinessUnits()), setupP = ahead(repos.setup.load());
      // The list of all people is only for the pickers and messages: the app opens without waiting for it.
      const peopleP = ahead(repos.reference.listPeople());
      const monthKnown = (async () => {
        if (!snapSet) { setMonth(2026, 11); return; }
        // The live app does not read the summary table (Charge Per Unique Patient): the service lines give the days and figures.
        const recent = live ? [] : await repos.snapshots.loadSummary(new Date(Date.UTC(ty, tm - 1, 1)).toISOString().slice(0, 10), today);
        const newestLine = await newestP;
        if (no !== loadNo.current) return;
        latest = newestLine?.date || recent.map((r) => r.dataDate).filter((d) => d <= today).sort().pop() || null;
        lineUnit = newestLine?.buId || "";
        setNewest(latest);
        const [y, mi] = monthOfIso(wantDate.current || latest || today);
        if (y !== MONTH.year || mi !== MONTH.monthIndex) {
          setMonth(y, mi);
          if (live) lineReads = readLines();
        }
        // The app opens on the newest snapshot day, so read that day's details now, alongside the setup and operations reads below.
        // (A date picked in another month is not known yet: its details are read when the screen asks.)
        if (latest && !wantDate.current) {
          const rows = repos.snapshots.loadDetails(latest);
          rows.catch(() => undefined);
          detailAhead.current = { repos, date: latest, rows };
        } else detailAhead.current = null;
      })();
      const opsP = ahead(repos.operations.load(ahead(monthKnown)));
      await monthKnown;
      if (no !== loadNo.current) return;
      const useLines = live;
      const [refBus, setup, feed, ops, plans, summary, allowed] = await Promise.all([
        busP, setupP, repos.feed.loadMonth(), opsP, repos.planning.loadPlans(),
        snapSet && !live ? repos.snapshots.loadSummary(iso(1), iso(DIM)) : Promise.resolve([] as SnapshotSummaryRow[]),
        userFirst ? true : signIn(),
      ]);
      if (!allowed) return;
      // Outside the live app the people are test people, there at once.
      const people = live ? [] : await peopleP;
      if (no !== loadNo.current) return;
      // SQL snapshots: the business units are the ones the rows carry (their Business Unit lookup). Rows with no unit (older loads) have only
      // the pseudo unit "All hospitals", which is also the units added together; it is picked in the filter bar, not evaluated twice.
      const known = new Map(refBus.map((b) => [b.id, b] as const));
      const unitIds = [...new Set(summary.map((s) => s.buId || "").concat(lineUnit).filter(Boolean))];
      const bus = snapSet ? (unitIds.length ? unitIds.map((id) => known.get(id) || { id, name: "Business unit " + id.slice(0, 8), active: true }) : [SOURCE_BU]) : refBus;
      detailCache.current = new Map();
      setDetailRows(null);
      if (snapSet) {
        // Service lines: the newest line day in this month, else the whole month (an earlier month). Else the summary days.
        const lineDay = latest ? isoToDay(latest) : 0;
        const days = useLines ? [lineDay >= 1 && lineDay <= DIM ? lineDay : DIM] : summary.map((r) => isoToDay(r.dataDate)).filter((d) => d >= 1 && d <= DIM);
        const last = days.length ? Math.max(...days) : 1, want = wantDate.current ? isoToDay(wantDate.current) : null;
        setAsof(want ? Math.max(1, Math.min(days.length ? last : DIM, want)) : last);
        wantDate.current = null;
      }
      needsDefault.current = true;
      setProspects({});
      setWhatIf({ rows: {}, extra: sc.portfolioExtras.map((x) => ({ ...x })) });
      setData({ repos, live: repos.live || { setup: false, operations: false }, bus, units: refBus, people, setup, initialSetup: setup, feed, snap: snapSet ? { summary, kind: repos.snapshots.kind } : null, ops, plans, lines: null, linesError: "", linesLoading: useLines, inpLoading: useLines, inpError: "" });
      if (!live || !lineReads) return;
      const put = (change: (cur: Data) => Partial<Data>) => { if (no === loadNo.current) setData((cur) => (cur ? { ...cur, ...change(cur) } : cur)); };
      const why = (e: unknown) => (e instanceof Error ? e.message : String(e));
      void peopleP.then((list) => put(() => ({ people: list })), (e) => { if (no === loadNo.current) say("The list of people could not be read, so nobody can be picked: " + why(e)); });
      /** The hospitals the lines carry, added to the business units of the filter. */
      const withUnits = (have: BusinessUnit[], lines: InpatientLine[]) => {
        const ids = new Set(have.map((b) => b.id));
        const more = [...new Set(lines.map((l) => l.bu || "").filter(Boolean))].filter((id) => !ids.has(id)).map((id) => known.get(id) || { id, name: "Business unit " + id.slice(0, 8), active: true });
        return more.length ? have.filter((b) => b.id !== SOURCE_BU.id).concat(more) : have;
      };
      const { opd: opdP, inp: inpP } = lineReads as ReturnType<typeof readLines>;
      // OPD & ER first: its screens open while the Inpatient lines are still being read.
      const opdIn = Promise.all([opdP, codesP]).then(
        // Codes changed while the lines were still loading win over the ones read with them.
        ([opd, codes]) => { put((cur) => ({ bus: withUnits(cur.bus, opd), lines: { set: { opd, inp: [] }, codes: freshCodes.current || codes }, linesLoading: false })); return true; },
        (e) => { put(() => ({ linesError: why(e), linesLoading: false, inpLoading: false })); return false; },
      );
      void opdIn.then((ok) => (ok ? inpP.then(
        (inp) => put((cur) => ({ bus: withUnits(cur.bus, inp), lines: cur.lines && { ...cur.lines, set: { ...cur.lines.set, inp } }, inpLoading: false })),
        (e) => put(() => ({ inpError: why(e), inpLoading: false })),
      ) : undefined));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, []);
  useEffect(() => { load(scenario); }, [scenario, load]);
  // Long messages (a failed save names its reason) stay longer.
  useEffect(() => { if (!toast) return; const t = setTimeout(() => setToast(""), Math.min(12000, Math.max(3800, toast.length * 70))); return () => clearTimeout(t); }, [toast]);

  const say = (t: string) => setToast(t);
  const roles: Role[] = useMemo(() => rolesFor(data?.bus || [], laterPhases), [data?.bus, laterPhases]);
  // An unknown role id is No access, never a default role.
  const role: Role = roles.find((r) => r.id === roleId) || { id: "none", label: roleLabel("none") };
  const snapMode = !!data?.snap;
  // The SQL details have services but no diagnosis, so on snapshot data the drill-down offers Service instead of Diagnosis.
  // Overview compares limits. With one limit in force (today: Bupa · AHJ · OPD & ER) it would repeat Limit status, so it is hidden
  // until the data has more than one limit to compare.
  const oneLimit = useMemo(() => {
    if (!data) return false;
    let n = 0;
    data.setup.accounts.filter((a) => a.active).forEach((a) => data.bus.filter((b) => b.active).forEach((b) => LIMIT_GROUPS.forEach((g) => {
      if (!(snapMode && !data.lines && GROUP_UNIT[g] === "night") && ruleOnDay(data.setup, a.id, b.id, g, asof)) n++;
    })));
    return n <= 1;
  }, [data, asof, snapMode]);
  const perms: Perms = useMemo(() => {
    const p0 = permsFor(role.id, laterPhases), p = oneLimit ? { ...p0, screens: p0.screens.filter((s) => s !== "overview") } : p0;
    return snapMode ? { ...p, cuts: p.cuts.map((k) => (k === "dx" ? "svc" : k)) } : p;
  }, [role.id, laterPhases, snapMode, oneLimit]);
  /** Name shown on the user chip and written to the Activity log. On mock data: the test person for the chosen role. */
  const userName = useMemo(() => {
    if (user && !user.testTools) return user.name;
    if (!data || !user) return role.label;
    // The person signed in, while acting as their own role. Another role chosen in Test tools shows that role's test person.
    if (user.signedIn && role.id === user.ownRoleId) return user.name;
    const k = roleKey(role.id);
    const p = data.people.find((q) => q.role === k && (!role.buId || q.buId === role.buId));
    return user.testTools ? p?.name || role.label : user.name;
  }, [data, user, role.id, role.buId, role.label]);

  /** The waiting list. An item saved before the teams became a table holds a team name: it takes the team of its action type. */
  const pending = useMemo(() => {
    const setup = data?.setup;
    if (!setup?.teams.length) return savedPending;
    return savedPending.map((p) => (setup.teams.some((t) => t.id === p.action.owner) ? p : { ...p, action: { ...p.action, owner: setup.actionTypes.find((t) => t.name === p.action.type)?.owner ?? "" } }));
  }, [savedPending, data?.setup]);

  /* ---------- Names ---------- */
  const names = useMemo(() => {
    const a = new Map((data?.setup.accounts || []).map((x) => [x.id, x.name] as const));
    const b = new Map([...(data?.units || []), ...(data?.bus || []), ...(data?.snap ? [SOURCE_BU] : [])].map((x) => [x.id, x.name] as const));
    const teams = data?.setup.teams || [], t = new Map(teams.map((x) => [x.id, x.name] as const));
    return {
      account: (id: string) => a.get(id) || id, bu: (id: string) => b.get(id) || id,
      team: (id: string) => t.get(id) || (id ? "Unknown team" : "No team"), teamOfCode: (code: string) => teamByCode(teams, code)?.name || code,
    };
  }, [data?.setup.accounts, data?.setup.teams, data?.bus, data?.units]);
  /** Second line of the user chip for the person signed in (their Job title, else their app role; plus the business unit of a unit-bound role). Null: the chip shows the scope only. */
  const userSub = user?.signedIn && role.id === user.ownRoleId ? [user.jobTitle || role.label, role.buId ? names.bu(role.buId) : ""].filter(Boolean).join(" · ") : null;

  /* ---------- Read model (rebuilt only when mappings change) ---------- */
  const mappingSig = data ? JSON.stringify([data.setup.accounts.map((a) => [a.id, a.dotcareCode, a.active]), data.setup.buMappings, data.setup.departmentMappings, data.setup.careUnits]) : "";
  /** SQL snapshot data set: read model and facts about the snapshots (dates, duplicates, unmapped values). */
  const snapModel = useMemo(() => (data?.snap ? buildSnapshotModel(data.snap.summary, data.setup) : null), [data?.snap, mappingSig]);
  const base: ReadModel | null = useMemo(() => (data ? (snapModel ? snapModel.model : buildReadModel(data.feed, data.setup)) : null), [data?.feed, snapModel, mappingSig]);

  /* ---------- Recovery plan execution (replayed to the as-of day) and closed-loop merge ---------- */
  const execs = useMemo(() => {
    const out: Record<string, ExecutionResult> = {};
    if (!data) return out;
    Object.values(data.plans).forEach((ps) => {
      if (ps.versions.length && prospects[ps.ruleKey]) out[ps.ruleKey] = simulateExecution(ps.versions, prospects[ps.ruleKey], asof);
    });
    return out;
  }, [data?.plans, prospects, asof]);

  const merged = useMemo(() => {
    const m = new Map<string, RuleIndex>();
    if (!base || !data) return m;
    Object.entries(execs).forEach(([key, ex]) => {
      if (!ex.attendees.length) return;
      const x = base.idx.get(key);
      if (!x) return;
      const [accountId, buId] = key.split("|");
      const acctCode = data.setup.accounts.find((a) => a.id === accountId && a.active)?.dotcareCode || "";
      const buCode = data.setup.buMappings.find((b) => b.businessUnitId === buId && b.active)?.dotcareCode || "";
      const meta = specMeta(x);
      const lines: ResolvedLine[] = [];
      ex.attendees.forEach((a) => {
        const sm = meta[a.specialty] || { unit: "", doctor: "", dx: "" }, pid = `PC-${a.prospectId}`, consult = Math.min(a.amount, 300);
        const common = { visitId: `PV-${a.prospectId}`, patientId: pid, day: a.day, accountCode: acctCode, buCode, unitCode: sm.unit, specialty: a.specialty, doctor: sm.doctor, diagnosis: sm.dx, status: "active" as const, source: "plan" as const, planVersion: a.version, prospectId: a.prospectId, vt: "E" as const, u: pid, group: "OPD_ER" as const, plan: true };
        lines.push({ ...common, id: `PL-${a.prospectId}-1`, service: "Consultation", amount: consult });
        if (a.amount > consult) lines.push({ ...common, id: `PL-${a.prospectId}-2`, service: "Investigations", amount: a.amount - consult });
      });
      const y = withExtraLines(x, lines);
      if (y) m.set(key, y);
    });
    return m;
  }, [base, execs, data?.setup.accounts, data?.setup.buMappings]);

  // Live app: every limit is worked out from the service lines (the account's exclusions applied), built once per limit.
  const lineIndexOf = useMemo(() => {
    const L = data?.lines;
    if (!L) return null;
    const built = new Map<string, RuleIndex>();
    return (k: string) => {
      let x = built.get(k);
      if (!x) {
        const [accountId, buId, group] = k.split("|") as [string, string, LimitGroup];
        const codesOf = (g: "OPD_ER" | "INP_ICU") => new Set(L.codes.filter((q) => !q.deactivated && q.accountId === accountId && q.group === g).map((q) => q.code.toLowerCase()));
        x = lineIndex({ opd: exclude(inScope(L.set.opd, accountId, buId), codesOf("OPD_ER")), inp: exclude(inScope(L.set.inp, accountId, buId), codesOf("INP_ICU")) }, accountId, buId, group);
        built.set(k, x);
      }
      return x;
    };
  }, [data?.lines]);
  const indexOf = useCallback((k: string): RuleIndex | undefined => (lineIndexOf ? lineIndexOf(k) : merged.get(k) || base?.idx.get(k)), [lineIndexOf, merged, base]);
  /** A scope as the lines know it: the doctor and the service by name. */
  const byName = (scope: Scope): Scope => Object.fromEntries(Object.entries(scope).map(([k, v]) => [k, v && (k === "doc" || k === "svc") ? valName(v) : v]));

  /* ---------- Default selection: Default view group, first Over limit rule (within the user's BU) ---------- */
  useEffect(() => {
    if (!data || !base || !needsDefault.current) return;
    needsDefault.current = false;
    if (keepSel.current) { setSel(keepSel.current); keepSel.current = null; return; }
    const g = data.setup.general.defaultGroup, fm0 = data.setup.general.forecastMethod;
    const combos = data.setup.accounts.filter((a) => a.active).flatMap((a) => data.bus.filter((b) => b.active && (!role.buId || b.id === role.buId)).map((b) => [a.id, b.id] as const));
    const withRule = combos.filter(([a, b]) => ruleOnDay(data.setup, a, b, g, asof));
    const over = withRule.find(([a, b]) => evaluate(base.idx.get(ruleKey(a, b, g)), ruleOnDay(data.setup, a, b, g, asof)!, asof, fm0).status === "red");
    const pick = over || withRule[0];
    if (pick) setSel({ accountId: pick[0], buId: pick[1], group: g });
    else {
      // No rule yet: at least start on an account that exists.
      const first = data.setup.accounts.find((a) => a.active);
      if (first && !data.setup.accounts.some((a) => a.active && a.id === sel.accountId)) setSel((s) => ({ ...s, accountId: first.id }));
    }
  }, [data, base]);

  /** Last day that can be shown: the newest snapshot on snapshot data, the last feed day otherwise. */
  // SQL snapshots: up to the newest snapshot (today's month), or the whole month for an earlier month. Never a future day.
  const maxDay = snapModel ? (newest ? Math.max(1, Math.min(DIM, isoToDay(newest))) : Math.max(1, snapModel.info.maxDay)) : data?.feed.maxDay || DIM;

  /* ---------- Selection, rule, evaluation ---------- */
  const key = ruleKey(sel.accountId, sel.buId, sel.group);
  const rule: LimitRule | null = data ? ruleOnDay(data.setup, sel.accountId, sel.buId, sel.group, asof) : null;
  // Live app: the selected limit is worked out from the service lines (exclusions of the account applied), not the summary.
  const lineSet: LineSet | null = useMemo(() => {
    const L = data?.lines;
    if (!L) return null;
    const codesOf = (g: "OPD_ER" | "INP_ICU") => new Set(L.codes.filter((q) => !q.deactivated && q.accountId === sel.accountId && q.group === g).map((q) => q.code.toLowerCase()));
    return { opd: exclude(inScope(L.set.opd, sel.accountId, sel.buId), codesOf("OPD_ER")), inp: exclude(inScope(L.set.inp, sel.accountId, sel.buId), codesOf("INP_ICU")) };
  }, [data?.lines, sel.accountId, sel.buId]);
  const lineX = useMemo(() => (lineSet ? lineIndex(lineSet, sel.accountId, sel.buId, sel.group) : null), [lineSet, sel.accountId, sel.buId, sel.group]);
  const x = lineX || indexOf(key);

  /* ---------- The last 3 full months of service lines, for the month-end forecast. Read when Limit status, the only screen that shows it, first opens ---------- */
  const [wantPast, setWantPast] = useState(false);
  useEffect(() => { if (screen === "status") setWantPast(true); }, [screen]);
  const [pastMonths, setPastMonths] = useState<{ months: { name: string; from: string; opd: InpatientLine[]; inp: InpatientLine[] }[]; loading: boolean; error: string } | null>(null);
  // After the month on the screens is complete: the past months are large and would slow it down.
  const hasLines = !!data?.lines && !data.inpLoading;
  useEffect(() => {
    if (!hasLines || !wantPast) { setPastMonths(null); return; }
    let live = true;
    setPastMonths({ months: [], loading: true, error: "" });
    const y = MONTH.year, mi = MONTH.monthIndex;
    const ranges = [3, 2, 1].map((back) => {
      const a = new Date(Date.UTC(y, mi - back, 1)), b = new Date(Date.UTC(y, mi - back + 1, 0));
      return { name: a.toLocaleString("en-GB", { month: "long", timeZone: "UTC" }), from: a.toISOString().slice(0, 10), to: b.toISOString().slice(0, 10) };
    });
    Promise.all(ranges.map((r) => Promise.all([loadPastMonth(r.from, r.to), loadPastInpatientMonth(r.from, r.to)]).then(([opd, inp]) => ({ name: r.name, from: r.from, opd, inp })))).then(
      (all) => live && setPastMonths({ months: all.map((m, i) => (i ? { ...m, inp: withMonthBefore(m.inp, all[i - 1].inp) } : m)).filter((m) => m.opd.length || m.inp.length), loading: false, error: "" }),
      (e) => live && setPastMonths({ months: [], loading: false, error: e instanceof Error ? e.message : String(e) }),
    );
    return () => { live = false; };
  }, [data?.repos, hasLines, wantPast]);
  const pastSeries = useMemo(() => {
    const L = data?.lines;
    if (!L || !pastMonths?.months.length) return [];
    const g = sel.group, cg = g === "OPD_ER" ? "OPD_ER" : "INP_ICU";
    const codes = new Set(L.codes.filter((q) => !q.deactivated && q.accountId === sel.accountId && q.group === cg).map((q) => q.code.toLowerCase()));
    return pastMonths.months.map((h) => monthSeries(h.name, h.from, inScope(g === "OPD_ER" ? h.opd : h.inp, sel.accountId, sel.buId), g, codes));
  }, [data?.lines, pastMonths, sel.group, sel.accountId, sel.buId]);
  const fm = data?.setup.general.forecastMethod || "trailing7";
  const m: Evaluation | null = useMemo(() => (rule ? evaluate(x, rule, asof, fm) : null), [x, rule, asof, fm]);
  /** Month-end forecast from the last 3 months (service lines only). */
  const histProj = useMemo(() => (rule && lineX && pastSeries.length ? historyForecast(lineX, sel.group, rule, asof, pastSeries) : null), [rule, lineX, pastSeries, sel.group, asof]);
  /** How the last full month ended, for comparison (service lines only). */
  const lastMonth = useMemo(() => (rule && lineX && pastSeries.length ? lastMonthActual(rule, pastSeries) : null), [rule, lineX, pastSeries]);

  /* ---------- Alerts, notifications, summaries, mapping check ---------- */
  const alerts: Alert[] = useMemo(() => {
    if (!data) return [];
    // Live: the alerts are the rows stored in Dataverse (written by the flow or by Refresh now), up to the As-of day.
    if (data.ops.alerts) return sortAlerts(data.ops.alerts.filter((a) => a.day <= asof));
    return sortAlerts(operationalAlerts(data.setup, data.bus, indexOf, asof).concat(subscriptionAlerts(data.setup, data.bus, indexOf, asof, valName)));
  }, [data?.setup, data?.bus, data?.ops.alerts, indexOf, asof]);
  /** Every alert is open until someone acknowledges it (no "needs acknowledgement" setting). */
  const isOpen = (a: Alert) => !data?.ops.acks[a.id];
  /** Alerts within the user's scope (an OPD Coordinator sees their own BU). */
  const alertsInScope = useMemo(() => alerts.filter((a) => !role.buId || role.buId === a.buId), [alerts, role.buId]);
  /** THE open-alert count: bell, menu badge, Overview button and Alerts tab all show this one number. */
  // Scenario rule alerts have no business unit, so every user who sees alerts sees them.
  const openRuleAlerts = (data?.ops.ruleAlerts || []).filter((a) => a.day <= asof && !data?.ops.acks[a.id]);
  const openAlerts = alertsInScope.filter((a) => !data?.ops.acks[a.id]).length + openRuleAlerts.length;

  /* ---------- Snapshot details for the as-of day (latest DataDate on or before it), read on demand ---------- */
  // Live app: the details of the As-of day (they give the doctor numbers of the alerts).
  const detailDate = !snapModel ? null : data?.snap?.kind === "dataverse" ? iso(asof) : snapshotDateOn(snapModel.info, asof);
  useEffect(() => {
    if (!data?.snap || !detailDate) { setDetailRows(null); setDetailState({ loading: false, error: null }); return; }
    const hit = detailCache.current.get(detailDate);
    if (hit) { setDetailRows({ date: detailDate, rows: hit }); setDetailState({ loading: false, error: null }); return; }
    let live = true;
    setDetailState({ loading: true, error: null });
    const ahead = detailAhead.current, read = ahead && ahead.repos === data.repos && ahead.date === detailDate ? ahead.rows : data.repos.snapshots.loadDetails(detailDate);
    read.then(
      (rows) => { detailCache.current.set(detailDate, rows); if (live) { setDetailRows({ date: detailDate, rows }); setDetailState({ loading: false, error: null }); } },
      (e) => {
        // A failed read is never kept: the next try reads again.
        if (detailAhead.current?.rows === read) detailAhead.current = null;
        if (live) setDetailState({ loading: false, error: e instanceof Error ? e.message : String(e) });
      },
    );
    return () => { live = false; };
  }, [data?.repos, data?.snap, detailDate, detailTry]);
  const details = useMemo(() => {
    if (!data || !detailRows) return null;
    const d = resolveDetails(detailRows.rows, data.setup);
    registerValueNames(d.names);
    return d;
  }, [detailRows, mappingSig]);
  // One unit chosen: its rows only (none when the data has no rows for it). "All hospitals" / All: every unit's rows.
  const detailLines = useMemo(() => {
    if (!details) return [];
    const one = snapMode && sel.buId !== "All" && sel.buId !== SOURCE_BU.id;
    if (one && !snapModel?.info.buIds.includes(sel.buId)) return [];
    return details.lines.filter((l) => l.accountId === sel.accountId && l.group === sel.group && (!one || l.bu === sel.buId));
  }, [details, sel.accountId, sel.group, sel.buId, snapMode, snapModel]);

  /** Daily unmapped check for a given Setup: visit codes on patient-level data, contractor and department values on snapshots. */
  const checkUnmapped = useCallback((setup: Setup): { hits: ReturnType<typeof unmappedCheck>["hits"]; codes: UnmappedCode[] } => {
    if (!data) return { hits: [], codes: [] };
    if (!data.snap) return unmappedCheck(data.feed, setup, asof);
    // Live app: the figures come from the service lines, so no source value is left out and there is nothing to map.
    if (data.snap.kind === "dataverse") return { hits: [], codes: [] };
    const by = new Map<string, UnmappedCode>();
    buildSnapshotModel(data.snap.summary, setup).info.unmapped.concat(detailRows ? resolveDetails(detailRows.rows, setup).unmapped : []).forEach((u) => {
      if (u.firstDay > asof) return;
      const k = u.codeType + "|" + u.code, o = by.get(k);
      by.set(k, o ? { ...o, visits: o.visits + u.visits, firstDay: Math.min(o.firstDay, u.firstDay), lastDay: Math.max(o.lastDay, u.lastDay), charge: Math.max(o.charge, u.charge) } : u);
    });
    return { hits: [], codes: [...by.values()].sort((a, b) => b.charge - a.charge) };
  }, [data?.feed, data?.snap, detailRows, asof]);
  const unmapped = useMemo(() => (data ? checkUnmapped(data.setup) : { hits: [], codes: [] }), [checkUnmapped, mappingSig]);

  // Service lines: a service is kept by its id; this gives the id its name on the screen.
  useMemo(() => {
    if (data?.lines) registerValueNames(data.lines.set.opd.concat(data.lines.set.inp).filter((l) => l.svcId).map((l) => [serviceValue(l.svcId!), l.svc] as [string, string]));
  }, [data?.lines]);
  /** The alert flow finds a doctor by the doctor number, which the service lines do not have: it is matched by name from the details. "" when unknown. */
  const doctorKeys = useMemo(() => new Map([...(details?.names || [])].filter(([v]) => v.startsWith("DR-")).map(([v, n]) => [n.trim().toLowerCase(), v] as const)), [details]);
  const doctorKeyOf = (name: string) => doctorKeys.get(name.trim().toLowerCase()) || "";

  /** Scope values from the service lines of the month up to the as-of day (excluded services not listed). */
  const lineValues = (L: NonNullable<Data["lines"]>, k: ScopeField, filter: Scope, where?: { accountId: string; group: LimitGroup }): string[] => {
    const accountId = where && where.accountId !== "All" ? where.accountId : sel.accountId, group = where?.group || sel.group;
    const codeGroup = group === "OPD_ER" ? "OPD_ER" : "INP_ICU", to = iso(asof);
    const codes = new Set(L.codes.filter((q) => !q.deactivated && q.accountId === accountId && q.group === codeGroup).map((q) => q.code.toLowerCase()));
    const all = exclude(inScope(group === "OPD_ER" ? L.set.opd : L.set.inp, accountId, sel.buId), codes);
    const lines = (group === "OPD_ER" ? all : splitInpatient(all)[group].lines).filter((l) => l.at.slice(0, 10) <= to);
    const of = (l: (typeof lines)[number], f: ScopeField) => (f === "spec" ? l.spec : f === "doc" ? l.doc : f === "svc" && l.svcId ? serviceValue(l.svcId) : "");
    // A doctor picked as a doctor number is matched by name.
    const wanted = Object.entries(filter).filter(([, v]) => !!v).map(([f, v]) => [f as ScopeField, f === "doc" ? valName(v!) : v!] as const);
    return [...new Set(lines.filter((l) => !l.excluded && wanted.every(([f, v]) => of(l, f) === v)).map((l) => of(l, k)))].filter(Boolean).sort((a, b) => valName(a).localeCompare(valName(b)));
  };

  /**
   * Values offered for a scope field (specialty, doctor, diagnosis, service): from the service lines in the live app,
   * from the details of the as-of date on test snapshot data, else from the patient-level lines. `where` limits them to one account and limit group.
   */
  const scopeOptions = (k: ScopeField, filter: Scope = {}, where?: { accountId: string; group: LimitGroup }): string[] => {
    if (data?.lines) return lineValues(data.lines, k, filter, where);
    if (snapMode) return detailValues(filterDetails((details?.lines || []).filter((l) => !where || (l.accountId === where.accountId && l.group === where.group)), filter), k);
    const xs = where ? [base?.idx.get(ruleKey(where.accountId, sel.buId, where.group))] : [...(base?.idx.values() || [])];
    return [...new Set(xs.flatMap((x) => (x ? x.lines : [])).filter((l) => Object.entries(filter).every(([fk, fv]) => !fv || fieldValue(l, fk as ScopeField) === fv)).map((l) => fieldValue(l, k)))].filter(Boolean).sort();
  };

  /** The people of the picker, plus the recipients whose Dataverse user is disabled (marked inactive, so their subscriptions still show their names). */
  const allPeople = useMemo(() => {
    const list = data?.people || [], have = new Set(list.map((p) => p.id.toLowerCase()));
    return list.concat((data?.setup.recipientPeople || []).filter((p) => !have.has(p.id.toLowerCase())).map((p) => ({ ...p, inactive: true })));
  }, [data?.people, data?.setup.recipientPeople]);

  /** The business units of the filter bar: on SQL snapshots "All hospitals" first, then the units the data has, then every other unit of the Business Unit table. */
  const buChoices = useMemo(() => {
    if (!data) return [];
    const have = new Set(data.bus.map((b) => b.id));
    return (data.snap ? [SOURCE_BU] : []).concat(data.bus.filter((b) => b.id !== SOURCE_BU.id), data.units.filter((u) => !have.has(u.id))).filter((b) => b.active);
  }, [data?.bus, data?.units, data?.snap]);
  /** SQL snapshots: a unit chosen in the filter bar that has no snapshot rows has no figures (yet). */
  const noUnitData = (buId: string) => snapMode && buId !== "All" && buId !== SOURCE_BU.id && !data?.inpLoading && !(data?.lines ? data.lines.set.opd.some((l) => l.bu === buId) || data.lines.set.inp.some((l) => l.bu === buId) : data?.linesLoading || snapModel?.info.buIds.includes(buId));

  const scheduled = useMemo(() => {
    // Live: the summaries are sent by a flow that does not exist yet, so nothing is simulated here.
    if (!data || data.live.operations) return { activity: [] as ActivityEntry[], contents: [] as SummaryContent[] };
    return scheduledMessages({
      setup: data.setup, bus: data.bus, people: data.people, indexOf, alerts, actions: data.ops.actions, acks: data.ops.acks,
      unmappedFirstSeen: unmapped.codes.map((u) => ({ code: u.code, codeType: u.codeType, firstDay: u.firstDay, visits: u.visits })), accountName: names.account, buName: names.bu,
    }, asof);
  }, [data?.setup, data?.bus, data?.people, data?.ops, indexOf, alerts, unmapped, asof, names]);

  /**
   * Activity log: rows written by people (Setup changes, acknowledgements, actions) plus rows the system writes
   * (Alert raised, Message sent for alerts, summaries and task messages). Newest first.
   */
  const activity: ActivityEntry[] = useMemo(() => {
    if (!data) return [];
    // Live: exactly the rows stored in the Activity log table. Nothing is simulated.
    if (data.live.operations) return data.ops.activity.slice().sort(byNewest);
    const tasks: ActivityEntry[] = data.ops.notes.filter((n) => n.day <= asof).map((n) => ({ at: `${shortDay(n.day)} ${n.time || "—"}`, day: n.day, time: n.time || "00:00", user: "System", event: "Message sent", recordType: n.kind === "plan" ? "Recovery plan" : "Action", record: n.id, field: "", old: "", new: `${n.title}. ${n.body}`, note: `To ${n.audience} (${n.channel})` }));
    return data.ops.activity.concat(alertRaisedEntries(alerts, names), alertMessages(alerts, data.setup, data.people, names, (a) => pathText(a.scope, valName)), scheduled.activity, tasks).sort(byNewest);
  }, [alerts, data?.setup, data?.people, data?.ops.activity, data?.ops.notes, scheduled, names, asof]);

  const navigation = useMemo(() => navigationItems(perms, { openAlerts, unmappedCodes: unmapped.codes.length }), [perms, openAlerts, unmapped.codes.length]);

  const tasks = useMemo(() => Object.values(data?.ops.resched || {}).filter((r) => r.task).map((r) => r.task!).sort((a, b) => (a.id < b.id ? -1 : 1)), [data?.ops.resched]);

  /* ---------- Navigation ---------- */
  // Keep selections in memory. History only receives an opaque entry number.
  const snapshot = { sel, ov, asof, drill, alertTab, setupTab, mappingTab, roleId, scenario: scenario.id };
  const entries = useRef(new Map<number, { state: typeof snapshot; label: string; y: number; fields: Map<string, unknown> }>());
  const sequence = useRef(0);
  const [entry, setEntry] = useState(0);
  const [fields, setFields] = useState(() => new Map<string, unknown>());
  const [backLabel, setBackLabel] = useState("");
  React.useLayoutEffect(() => {
    if (history.state?.ilc !== entry) history.replaceState({ ...history.state, ilc: entry }, "");
    entries.current.set(entry, { state: snapshot, label: backLabel, y: window.scrollY, fields });
    if (entries.current.size > 150) entries.current.delete(entries.current.keys().next().value!);
  });
  const rememberScroll = () => {
    const current = entries.current.get(entry);
    if (current) current.y = window.scrollY;
  };
  /**
   * Push one history entry. Options:
   *   reset  forget every remembered entry (role or scenario changed: old context no longer applies)
   *   fresh  same screen, but start from its home (screen-local filters are not carried over)
   *   top    scroll to the top even when staying on the same screen (a new page inside the screen)
   */
  const navigate = (target: ScreenId, label: string, opt: { reset?: boolean; fresh?: boolean; top?: boolean } = {}) => {
    rememberScroll();
    if (opt.reset) entries.current.clear();
    const id = ++sequence.current;
    history.pushState({ ilc: id }, "", screenHref(target));
    setEntry(id);
    const nextFields = target === screen && !opt.reset && !opt.fresh ? new Map(fields) : new Map<string, unknown>();
    // A deeper view of the same screen (opening a drill-down row) starts a new history entry, which remounts the screen: keep the reader where they were.
    const sameView = target === screen && !opt.reset && !opt.fresh && !opt.top, keepY = window.scrollY;
    // A table with its own scroll box (the drill-down) is rebuilt too: remember how far each one was scrolled, in page order.
    const inner = sameView ? [...document.querySelectorAll<HTMLElement>(".stage .tw, .stage .fill-scroll")].map((e) => e.scrollTop) : [];
    setFields(nextFields);
    setBackLabel(label);
    setScreen(target);
    if (sameView) {
      const keep = () => {
        window.scrollTo(0, keepY);
        const now = document.querySelectorAll<HTMLElement>(".stage .tw, .stage .fill-scroll");
        if (now.length === inner.length) inner.forEach((y, i) => { if (y > 0) now[i].scrollTop = y; });
      };
      requestAnimationFrame(() => { keep(); requestAnimationFrame(keep); });
    } else window.scrollTo(0, 0);
    return nextFields;
  };
  /**
   * Open a screen. `root` (sidebar) starts a fresh trail with no Back; choosing the screen that is
   * already open from the sidebar returns to that screen's home (for example the Setup landing page).
   * Returns the new entry's field map so callers can pre-set screen-local state (see useViewState).
   */
  const go = (target: ScreenId, root = false) => {
    if (!perms.screens.includes(target)) return;
    if (target === screen && !root) return;
    if (root) setSetupTab("hub");
    if (root && target === "alerts") setAlertTab("alerts");
    if (target === screen) return navigate(target, "", { fresh: true });
    return navigate(target, root ? "" : SCREENS[screen].title);
  };
  useEffect(() => {
    const old = history.scrollRestoration;
    history.scrollRestoration = "manual";
    return () => { history.scrollRestoration = old; };
  }, []);
  // A link that names a screen (the Teams alert message: ?screen=alerts) opens it.
  // Web resource: Dynamics passes the link's data as ?data=screen%3Dalerts. Code App: the player passes the query through getContext.
  // It waits until the signed-in user's role is known (roleId starts as "none"), because the effect below checks the role's
  // screens when the hash changes: a hash set earlier would be turned back to the first screen.
  const linkRead = useRef(false);
  useEffect(() => {
    if (roleId === "none" || linkRead.current) return;
    linkRead.current = true;
    const open = (v?: string | null) => {
      const id = v ? screenFromHash(v) : null;
      if (id && !screenFromHash(location.hash)) location.hash = screenHref(id);
      return !!id;
    };
    const q = new URLSearchParams(location.search);
    if (open(q.get("screen") || new URLSearchParams(q.get("data") || "").get("screen"))) return;
    try {
      getContext().then((ctx) => {
        const p = ctx.app?.queryParams || {};
        const key = Object.keys(p).find((k) => k.toLowerCase() === "screen");
        open(key ? String(p[key]) : null);
      }).catch(() => {});
    } catch { /* not inside the Power Apps player */ }
  }, [roleId]);
  useEffect(() => {
    const restore = () => {
      const id = history.state?.ilc;
      if (id === entry) return;
      rememberScroll();
      const requested = screenFromHash(location.hash) || scenario.screen;
      const target = perms.screens.includes(requested) ? requested : perms.screens[0];
      const saved = entries.current.get(id);
      const v = saved?.state;
      if (saved && v && v.roleId === roleId && v.scenario === scenario.id) {
        setSel(v.sel); setOv(v.ov); setAsof(v.asof); setDrillState(v.drill);
        setAlertTab(v.alertTab); setSetupTab(v.setupTab); setMappingTab(v.mappingTab);
        setEntry(id); setFields(saved.fields); setBackLabel(saved.label);
      } else {
        setEntry(++sequence.current); setFields(new Map()); setBackLabel("");
      }
      setActionDraft(null); setSubscriptionDraft(null); setScreen(target);
      requestAnimationFrame(() => window.scrollTo(0, saved?.y ?? 0));
    };
    window.addEventListener("hashchange", restore);
    window.addEventListener("popstate", restore);
    return () => { window.removeEventListener("hashchange", restore); window.removeEventListener("popstate", restore); };
  }, [entry, roleId, scenario, perms]);
  const select = (accountId: string, buId: string, group: LimitGroup) => {
    // A rule for all business units has no unit of its own: the chosen one stays.
    setSel((s) => ({ accountId, buId: role.buId || (buId === "All" ? s.buId : buId), group }));
    setDrillState((d) => ({ ...blankDrill, from: d.from, to: d.to, view: d.view }));
  };
  /** SQL snapshots: open another month on a date (As of). Future months are not offered: the newest snapshot is the limit. */
  const openMonth = (isoDate: string) => {
    const d = newest && isoDate > newest ? newest : isoDate;
    wantDate.current = d;
    keepSel.current = sel;
    load(scenario);
  };
  const moveTo = (d: number) => {
    const max = maxDay;
    const day = Math.max(1, Math.min(max, d));
    setAsof(day);
    setDrillState((s) => ((s.to && s.to > day) || (s.from && s.from > day) ? { ...s, from: null, to: null } : s));
  };
  const changeScenario = (id: string) => {
    const sc = SCENARIOS.find((s) => s.id === id) || SCENARIOS[0];
    setScenario(sc);
    setSel({ ...sc.sel, buId: role.buId && sc.id === "demo" ? role.buId : sc.sel.buId });
    setOv({ accountId: "All", buId: "All", group: "All" });
    setAsof(sc.startDay);
    setSetupTab("hub");
    navigate(perms.screens.includes(sc.screen) ? sc.screen : perms.screens[0], "", { reset: true });
    setDrillState(blankDrill);
  };
  const reset = () => { changeScenario(scenario.id); load(scenario); say("Demo reset to its starting data."); };
  /** Live data: read every table again. */
  const reload = () => { load(scenario); say("Data reloaded from Dataverse."); };
  /** Test tools only (outside the Power Apps host): act as another role. */
  const pickRole = (id: string) => {
    if (!user?.testTools) return;
    const r = roles.find((q) => q.id === id);
    setRoleId(id);
    if (r?.buId) { setSel((s) => ({ ...s, buId: r.buId! })); setOv((o) => ({ ...o, buId: r.buId! })); }
    const p = permsFor(id, laterPhases);
    setSetupTab("hub");
    navigate(p.screens.includes(screen) ? screen : p.screens[0] || "overview", "", { reset: true });
    if (p.tabs.length && !p.tabs.includes(alertTab)) setAlertTab(p.tabs[0]);
    setActionDraft(null); setSubscriptionDraft(null);
  };
  // A screen that is no longer offered (Overview with one limit) opens the first screen that is.
  useEffect(() => { if (data && perms.screens.length && !perms.screens.includes(screen)) navigate(perms.screens[0], "", { reset: true }); }, [perms.screens.join(), !!data]);
  /** Test tools: show or hide the screens kept for later phases. */
  const showLaterPhases = (on: boolean) => {
    if (!user?.testTools) return;
    setLaterPhases(on);
    // Later-phase roles exist only with the later-phase screens: turning them off returns to Admin.
    const id = !on && ["coord", "mgmt", "cc"].includes(roleKey(role.id)) ? "admin" : role.id;
    if (id !== role.id) setRoleId(id);
    const p = permsFor(id, on);
    if (!p.screens.includes(screen)) navigate(p.screens[0] || "overview", "", { reset: true });
    if (p.tabs.length && !p.tabs.includes(alertTab)) setAlertTab(p.tabs[0]);
  };

  /* ---------- Mutations ---------- */
  /** Write Activity log rows for something a person did now. */
  const logActivity = async (d: Data, rows: LogChange[]) => {
    if (!rows.length) return;
    const time = clock();
    await d.repos.operations.appendActivity(rows.map((r) => ({ note: "", ...r, at: `${shortDay(asof)} ${time}`, day: asof, time, user: userName })));
  };
  const stamp = () => `${shortDay(asof)} ${clock()}`;
  /** The exclusion codes as they are now stored (the Exclusions screen read them again): every figure from the service lines follows. */
  const applyExclusions = useCallback((codes: ExclusionCode[]) => {
    freshCodes.current = codes;
    setData((cur) => (cur?.lines && JSON.stringify(cur.lines.codes) !== JSON.stringify(codes) ? { ...cur, lines: { ...cur.lines, codes } } : cur));
  }, []);
  const reloadOps = async (d: Data) => { const ops = await d.repos.operations.load(); setData((cur) => (cur ? { ...cur, ops } : cur)); };
  const reloadSetup = async (d: Data) => { const setup = await d.repos.setup.load(); setData((cur) => (cur ? { ...cur, setup } : cur)); };

  /** Run a write. A failure (permission, duplicate key, missing record) is shown with its reason instead of being lost. */
  const attempt = async <T,>(doing: string, fn: () => Promise<T>): Promise<T | undefined> => {
    try { return await fn(); } catch (e) { say(`${doing} failed: ${e instanceof Error ? e.message : String(e)}`); return undefined; }
  };

  /** A write made by a screen's own service, with its Activity log rows. Admin only. */
  const writeAndLog = async (doing: string, write: () => Promise<{ changes: LogChange[]; message: string }>) => {
    if (!data || !perms.editSetup) return false;
    return !!(await attempt(doing, async () => {
      const done = await write();
      await logActivity(data, done.changes);
      await reloadOps(data);
      say(done.message);
      return true;
    }));
  };

  const ack = async (a: Pick<Alert, "id">) => {
    if (!data || !perms.ack) return;
    if (data.ops.acks[a.id]) return;
    await attempt("Acknowledge", async () => {
      await data.repos.operations.acknowledge(a.id, { by: userName, at: stamp(), day: asof });
      await logActivity(data, [{ event: "Alert acknowledged", recordType: "Alert", record: a.id, field: "Acknowledged", old: "Open", new: "Acknowledged" }]);
      await reloadOps(data);
      say("Alert acknowledged");
    });
  };
  /** Live app: the Inpatient lines are not there (yet), so INP and ICU have no figures. */
  const noInpatient = !!data && (data.inpLoading || !!data.inpError);
  const avgAt = (a: Pick<Action, "accountId" | "buId" | "group" | "scope">, d: number) => {
    if (!data) return null;
    const r = ruleOnDay(data.setup, a.accountId, a.buId, a.group, d);
    if (!r) return null;
    if (a.group !== "OPD_ER" && noInpatient) return null;
    const xx = indexOf(ruleKey(a.accountId, a.buId, a.group));
    if (Object.values(a.scope).some(Boolean)) return level(xx, data.lines ? byName(a.scope) : a.scope, d, r, 1).avg;
    return evaluate(xx, r, d, data.setup.general.forecastMethod).avg;
  };
  const addAction = async (a: Omit<Action, "id" | "status" | "note" | "createdDay" | "before" | "history">) => {
    if (!data || !perms.createAction) return;
    await attempt("Create action", async () => {
      const pending = "AC-" + String(data.ops.actions.length + 1).padStart(3, "0");
      // The action belongs to the limit rule in force on its date (Dataverse: Limit rule link).
      const ruleId = ruleOnDay(data.setup, a.accountId, a.buId, a.group, asof)?.id;
      const action: Action = { ...a, id: pending, ruleId, status: "Open", note: "", createdDay: asof, before: avgAt(a, asof), history: [{ status: "Open", by: userName, at: stamp() }] };
      // Dataverse numbers the action itself (AC-001, AC-002…): the number it gives is the one shown and logged.
      const id = (await data.repos.operations.upsertAction(action)) || pending;
      const where = `${names.account(a.accountId)} · ${names.bu(a.buId)} · ${GROUP_LABEL[a.group]}`;
      await data.repos.operations.addNotification({
        id: "N-" + id, day: asof, time: "", kind: "task", channel: "Task", audience: names.team(a.owner), buId: a.buId,
        title: `Action ${id} assigned: ${a.type}`,
        body: `${where}${pathText(a.scope, valName) && !isTeam(data.setup.teams, a.owner, [TEAM_CODE.contactCenter]) ? ", " + pathText(a.scope, valName) : ""}. ${a.direction || "No direction"}. Due ${a.due}. Clinically necessary care is never delayed or reduced for financial reasons.`,
      });
      await logActivity(data, [{ event: "Action created", recordType: "Action", record: id, field: "Owner", old: "", new: names.team(a.owner), note: actionLogNote(a, undefined, names, [["Action type", a.type]]) }]);
      await reloadOps(data);
      say(`Action created: ${id} sent to ${names.team(a.owner)}.`);
    });
  };
  /* ---------- Actions to send: chosen one by one, sent together ---------- */
  /** Put an action on the list. Nothing is saved yet: the list is sent as one batch by "Send all actions". */
  const queueAction = (a: PendingAction["action"], figures: ActionFigures) => {
    if (!data || !perms.createAction) return;
    const where = `${names.account(a.accountId)} · ${names.bu(a.buId)} · ${GROUP_LABEL[a.group]}`;
    const item: PendingAction = { key: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`, action: a, figures, where, path: pathText(a.scope, valName), addedAt: stamp() };
    const next = pending.concat([item]);
    setPending(next);
    say(`Added to your list: ${a.type}. ${next.length} ${next.length === 1 ? "action" : "actions"} ready to send.`);
  };
  const removePending = (key: string) => setPending(pending.filter((p) => p.key !== key));
  const clearPending = () => setPending([]);
  /**
   * "Send all actions": saves the batch and its actions in Dataverse in one request. The flow posts them to Teams.
   * The list is emptied only when the save worked; after a failure it stays, so the person can try again.
   */
  const sendAllActions = async (): Promise<boolean> => {
    if (!data || !perms.createAction || !pending.length || sending) return false;
    setSending(true);
    try {
      const sent = await attempt("Send all actions", async () => {
        const items = pending.map((p) => {
          // The action belongs to the limit rule in force on the as-of day (Dataverse: Limit rule link).
          const ruleId = ruleOnDay(data.setup, p.action.accountId, p.action.buId, p.action.group, asof)?.id;
          if (p.figures.average == null && p.action.group !== "OPD_ER" && noInpatient) throw new Error(data.inpLoading ? "the inpatient lines are still loading. Try again in a moment." : "the inpatient lines could not be read.");
          const before = p.figures.average ?? avgAt(p.action, asof);
          const action: Action = { ...p.action, id: "", ruleId, status: "Open", note: "", createdDay: asof, before, history: [{ status: "Open", by: userName, at: stamp() }] };
          return { action, figures: p.figures };
        });
        // Named with the real date and time it was sent (the as-of day can be an earlier snapshot).
        const now = new Date(), sentAt = `${now.getDate()} ${now.toLocaleString("en-GB", { month: "short" })} ${now.getFullYear()} ${clock()}`;
        // Who sent it is the batch's Created by in Dataverse (the flow shows it); the name only says when and how many.
        const name = `Actions · ${sentAt} · ${items.length} ${items.length === 1 ? "action" : "actions"}`;
        const { count } = await data.repos.operations.sendActionBatch(name, items);
        await logActivity(data, items.map(({ action: a }, i) => ({ event: "Action created" as const, recordType: "Action", record: a.type, field: "Owner", old: "", new: names.team(a.owner), note: actionLogNote(pending[i].action, pending[i].figures, names) })));
        await reloadOps(data);
        return count;
      });
      if (sent == null) return false;
      setPending([]);
      say(`${sent} ${sent === 1 ? "action" : "actions"} sent. The teams get them in Teams in a few seconds.`);
      return true;
    } finally { setSending(false); }
  };

  const updateAction = async (id: string, p: Partial<Action>) => {
    if (!data || !(perms.createAction || perms.teams.length)) return;
    const a = data.ops.actions.find((q) => q.id === id);
    if (!a) return;
    await attempt("Update action", async () => {
      const next: Action = { ...a, ...p, history: p.status && p.status !== a.status ? a.history.concat([{ status: p.status, by: userName, at: stamp() }]) : a.history };
      await data.repos.operations.upsertAction(next);
      const rows: LogChange[] = [];
      if (next.status !== a.status) rows.push({ event: "Action status changed", recordType: "Action", record: id, field: "Status", old: a.status, new: next.status });
      if (next.owner !== a.owner || next.assigned !== a.assigned) rows.push({ event: "Action reassigned", recordType: "Action", record: id, field: "Assigned to", old: [names.team(a.owner), a.assigned].filter(Boolean).join(" · "), new: [names.team(next.owner), next.assigned].filter(Boolean).join(" · ") });
      await logActivity(data, rows);
      await reloadOps(data);
      say(`${id} updated.`);
    });
  };
  const saveFlex = async (appt: { id: string; patientId: string; specialty: string; day: number }, flexible: "Yes" | "No", reason: string, rk: string) => {
    if (!data || !perms.flex) return;
    const old = data.ops.resched[appt.id];
    const n = Object.values(data.ops.resched).filter((r) => r.taskNo).length + 1;
    const taskNo = old?.taskNo || (flexible === "Yes" ? n : null);
    const was = old?.task;
    const task = flexible === "Yes" ? { id: "CC-" + String(taskNo).padStart(3, "0"), appointmentId: appt.id, patientId: appt.patientId, specialty: appt.specialty, day: appt.day, reason, status: was ? was.status : ("Open" as const), ruleKey: rk } : null;
    const item: RescheduleItem = { appointmentId: appt.id, flexible, reason, by: userName, taskNo, task, rev: (old?.rev || 0) + 1 };
    await data.repos.operations.saveReschedule(item);
    if (task && !was)
      await data.repos.operations.addNotification({ id: "NT-" + appt.id + "-" + item.rev, day: asof, time: "", kind: "task", channel: "Task", audience: names.teamOfCode(TEAM_CODE.contactCenter), title: `Reschedule task ${task.id}`, body: `Appointment ${appt.id} is marked clinically flexible by the OPD Coordinator. Offer the patient a date next month only if they agree. Urgent and time-sensitive cases are never deferred.` });
    await reloadOps(data);
    say(flexible === "Yes" ? `Contact Center task created for ${appt.id}.` : `${appt.id} keeps its date. No task sent.`);
  };
  /** Patient-level next-month request (Synapse V5-V7 rebooking). Never blocks care: the clinician and patient decide. */
  const requestNextMonth = async (patientId: string, rk: string, charge: number, reference: number) => {
    if (!data || !perms.requestNextMonth || data.ops.nextMonthRequests[patientId]) return;
    const no = Object.keys(data.ops.nextMonthRequests).length + 1, id = "JR-" + String(no).padStart(3, "0");
    await data.repos.operations.saveNextMonthRequest({ id, patientId, ruleKey: rk, day: asof, by: role.label, at: stamp(), charge, reference, status: "Requested" });
    await data.repos.operations.addNotification({ id: "NJ-" + id, day: asof, time: "", kind: "task", channel: "Task", audience: names.teamOfCode(TEAM_CODE.contactCenter), title: `Next-month request ${id}`, body: `A clinically flexible visit was confirmed and the patient agreed to a January date. Offer the booking; keep any medically indicated date.` });
    await reloadOps(data);
    say(`January request ${id} recorded for ${patientId}.`);
  };
  const setNextMonthStatus = async (patientId: string, status: "Booked" | "Declined") => {
    if (!data || !perms.doneTasks) return;
    const r = data.ops.nextMonthRequests[patientId];
    if (!r) return;
    await data.repos.operations.saveNextMonthRequest({ ...r, status });
    await reloadOps(data);
    say(`${r.id} marked ${status.toLowerCase()}.`);
  };
  const taskDone = async (appointmentId: string) => {
    if (!data || !perms.doneTasks) return;
    const r = data.ops.resched[appointmentId];
    if (!r || !r.task) return;
    await data.repos.operations.saveReschedule({ ...r, task: { ...r.task, status: "Done" }, rev: r.rev + 1 });
    await reloadOps(data);
    say(`${r.task.id} marked done.`);
  };
  /** Save Setup records through the repository and write one Activity log row per changed field. */
  const saveSetup = async (ops: SetupOp[], changes: LogChange[], msg = "Saved") => {
    if (!data || !perms.editSetup) return false;
    const done = await attempt("Save", async () => {
      // A new rule or subscription gets its number from Dataverse (LR-02, AS-1002): the Activity log uses that number, not the one the form guessed.
      const renamed = new Map<string, string>();
      try {
        for (const o of ops) {
          if (o.kind === "upsert") {
            const shown = await data.repos.setup.upsert(o.collection, o.record as never), was = (o.record as { id?: string }).id;
            if (shown && was && shown !== was) renamed.set(was, shown);
          }
          else if (o.kind === "remove") await data.repos.setup.remove(o.collection, o.id);
          else await data.repos.setup.saveSingleton(o.name, o.value as never);
        }
      } catch (e) {
        // A write can be saved in part (a subscription saved but one recipient not): show what is stored now, then report the failure.
        await reloadSetup(data).catch(() => undefined);
        throw e;
      }
      const renumber = (record: string) => { for (const [was, now] of renamed) if (record === was || record.startsWith(was + " ")) return now + record.slice(was.length); return record; };
      await logActivity(data, renamed.size ? changes.map((x) => ({ ...x, record: renumber(x.record) })) : changes);
      await reloadSetup(data);
      await reloadOps(data);
      say(msg);
      return true;
    });
    return !!done;
  };
  /**
   * Admin-only "Refresh now" (Dataverse only): calculate the Daily result of every limit rule for the As-of day and store
   * it, with the alerts of that day that are not stored yet. The normal writer is a Power Automate flow; the app never
   * does this by itself.
   */
  const [refreshing, setRefreshing] = useState(false);
  const refreshNow = async () => {
    if (!data || !perms.editSetup || !data.live.operations || !data.repos.operations.refreshNow || refreshing) return;
    // Live app: today's figures and alerts come from the service lines.
    const L = data.lines;
    if (data.snap?.kind === "dataverse" && (!L || noInpatient)) { say(data.linesLoading || data.inpLoading ? "The service lines are still loading. Press Refresh now again in a moment." : "The service lines could not be read, so nothing was refreshed."); return; }
    setRefreshing(true);
    await attempt("Refresh now", async () => {
      const now = new Date().toISOString(), daily: DailyResult[] = [];
      // The lines carry names: a doctor kept by number and a service kept by id are matched by their names.
      const setup = !L ? data.setup : { ...data.setup, subscriptions: data.setup.subscriptions.map((s) => ({ ...s, scope: byName(s.scope || {}) })) };
      data.setup.accounts.filter((a) => a.active).forEach((a) => data.bus.filter((b) => b.active).forEach((b) => LIMIT_GROUPS.forEach((g) => {
        const r = ruleOnDay(data.setup, a.id, b.id, g, asof);
        // A group the data has no source for (INP and ICU while no snapshot of the month has patient-nights) has nothing to store.
        if (!r || (!L && snapMode && GROUP_UNIT[g] === "night" && !snapModel?.info.nightRowsBy[g])) return;
        const x = indexOf(ruleKey(a.id, b.id, g)), e = evaluate(x, r, asof, data.setup.general.forecastMethod);
        daily.push({
          ruleId: r.id, date: iso(asof), lastRefresh: now, count: e.N, charge: e.C, limit: r.limit, average: e.avg, headroom: e.headroom, used: e.util, loss: e.loss,
          statusToday: e.status, statusExpected: e.projStatus, expectedCount: e.proj ? e.proj.N : null, expectedCharge: e.proj ? e.proj.C : null,
          busyDay: !!dayRows(x, r, asof).find((d) => d.day === asof)?.rush,
        });
      })));
      const stored = new Set(daily.map((d) => d.ruleId));
      const raised = operationalAlerts(setup, data.bus, indexOf, asof).concat(subscriptionAlerts(setup, data.bus, indexOf, asof, valName)).filter((a) => a.day === asof && stored.has(a.ruleId));
      const out = await data.repos.operations.refreshNow!(daily, raised.map((a) => ({ ruleId: a.ruleId, day: a.day, type: a.type, trigger: a.trigger, subscriptionId: a.subscriptionId })));
      await reloadOps(data);
      say(`Refreshed ${fmtISO(iso(asof))}: ${out.daily} daily results, ${out.alertsCreated} new alerts${out.alertsExisting ? ` (${out.alertsExisting} already stored)` : ""}.`);
    });
    setRefreshing(false);
  };
  const recordDuplicate = async (e: Omit<DuplicateCodeAttempt, "at" | "user">) => {
    if (!data || !perms.editSetup) return;
    await attempt("Record duplicate code", async () => {
      await data.repos.setup.appendDuplicateAttempt({ ...e, at: stamp(), user: userName });
      await reloadSetup(data);
    });
  };

  /* ---------- Planning ---------- */
  const defaultPlan = (k: string): PlanState => ({ ruleKey: k, overrides: {}, locks: {}, scenarios: [], versions: [], segment: -1, conversionPct: data?.setup.general.planning.conversionPct || 25, unitCost: data?.setup.general.planning.unitCost ?? 5 });
  const planOf = (k: string) => data?.plans[k] || defaultPlan(k);
  const ensureProspects = useCallback(async (k: string, specialties: string[]) => {
    if (!data || prospects[k]) return;
    const list = await data.repos.planning.loadProspects(k, specialties);
    setProspects((p) => (p[k] ? p : { ...p, [k]: list }));
  }, [data, prospects]);
  const savePlan = async (ps: PlanState) => {
    if (!data || !perms.editPlan) return;
    await data.repos.planning.savePlan(ps);
    const plans = await data.repos.planning.loadPlans();
    setData((cur) => (cur ? { ...cur, plans } : cur));
  };
  const approvePlan = async (ps: PlanState, v: Omit<PlanVersion, "no" | "by" | "day">, where: string) => {
    if (!data || !perms.approvePlan) return;
    const no = ps.versions.length + 1;
    const version: PlanVersion = { ...v, no, by: userName, day: asof };
    await savePlan({ ...ps, versions: ps.versions.concat([version]), overrides: {}, locks: {} });
    await data.repos.operations.addNotification({ id: `NP-${ps.ruleKey}-${no}`, day: asof, time: "", kind: "plan", channel: "Task", audience: names.teamOfCode(TEAM_CODE.crm), title: `Recovery plan v${no} approved: ${where}`, body: `${v.count} additional eligible patients across ${Object.values(v.targets).filter((n) => n > 0).length} specialties from ${asof + 1 > DIM ? "—" : "tomorrow"}. Outreach only to eligible patients with consent and a genuine care need. No care is delayed or reduced.` });
    await reloadOps(data);
    say(`Plan v${no} approved. Simulated outreach starts tomorrow.`);
    go("execution");
  };

  /* ---------- Month close (Phase 2, feature 50) ---------- */
  const closeMonth = async () => {
    if (!data || !perms.closeMonth) return;
    if (data.snap?.kind === "dataverse" && (!data.lines || noInpatient)) { say("The service lines are not loaded yet, so the month was not closed."); return; }
    const rows: MonthCloseSnapshot["rows"] = [];
    data.setup.accounts.forEach((a) => data.bus.forEach((b) => LIMIT_GROUPS.forEach((g) => {
      const r = ruleOnDay(data.setup, a.id, b.id, g, asof);
      if (!r) return;
      const e = evaluate(indexOf(ruleKey(a.id, b.id, g)), r, asof, data.setup.general.forecastMethod);
      rows.push({ ruleId: r.id, name: `${a.name} · ${b.name} · ${GROUP_LABEL[g]}`, unit: GROUP_UNIT[r.group], count: e.N, charge: e.C, average: e.avg, limit: r.limit, ceiling: e.ceiling, loss: e.loss, status: e.status });
    })));
    await data.repos.operations.saveMonthClose({ at: stamp(), by: userName, day: asof, rows });
    await reloadOps(data);
    say("Month figures frozen. Export them to compare with the insurer's statement.");
  };
  const reopenMonth = async () => {
    if (!data || !perms.closeMonth) return;
    await data.repos.operations.saveMonthClose(null);
    await reloadOps(data);
    say("Month close removed.");
  };

  return {
    scenario, scenarios: availableScenarios(), changeScenario, reset, reload, loading: !data && !error, error, data, base, names,
    roles, role, roleId: role.id, pickRole, perms, userName, userSub, testTools: !!user?.testTools, laterPhases, showLaterPhases, people: allPeople,
    /** True when the signed-in user has no Insurance Limit Control role: the app shows No access and loads no data. */
    noAccess: !!user && roleKey(role.id) === "none",
    /** How the role was decided: Insurance Limit Control roles found on the Dataverse user, and whether they could be read. */
    auth: { dataverseRoles: user?.dataverseRoles || [], roleCheck: user?.roleCheck || { ok: true, reason: "" } },
    /** Live app: the month's service lines (raw, before exclusions) and the exclusion codes, read once. */
    serviceLines: data?.lines ?? null, linesError: data?.linesError || "", linesLoading: !!data?.linesLoading,
    /** The Inpatient lines come after the OPD & ER lines: INP and ICU wait for them. */
    inpLoading: !!data?.inpLoading, inpError: data?.inpError || "",
    histProj, lastMonth, historyState: { loading: !!pastMonths?.loading || !!data?.inpLoading, error: pastMonths?.error || "", months: pastMonths?.months.map((h) => h.name) || [] },
    sel, select, ov, setOv, asof, moveTo, openMonth, newest, maxDay, screen, go, entry, fields, backLabel,
    /** Push a deeper view of the current screen (drill level, detail page, Setup section). Back returns to the view before it. */
    deepen: (label: string, top = false) => navigate(screen, label, { top }),
    back: () => history.back(),
    /** Screens for the shared navigation component (role-filtered, with badges). */
    navigation,
    /** The same screens grouped for the sidebar (Talent Acquisition group rows with indented children). */
    navTree: navigationTree(navigation),
    drill, setDrill: (p: Partial<DrillState>) => setDrillState((d) => ({ ...d, ...p })), resetDrill: (p: Partial<DrillState> = {}) => setDrillState({ ...blankDrill, ...p }),
    alertTab, setAlertTab, setupTab, setSetupTab, mappingTab, setMappingTab,
    /** "snapshot" when figures come from the SQL snapshots (no patient-level lines), "patients" otherwise. */
    source: (snapMode ? "snapshot" : "patients") as "snapshot" | "patients",
    /**
     * True for a limit group the current data has no source for: on the SQL snapshots, INP and ICU (they count
     * patient-nights) while no snapshot of the month has a Patient Nights figure for that group yet. Shown as "No data
     * source yet", never as Not enough data. Judged per group: once an INP row has nights, INP shows its figures like OPD & ER.
     */
    noSource: (g: LimitGroup | "All") => snapMode && !data?.lines && g !== "All" && GROUP_UNIT[g] === "night" && !snapModel?.info.nightRowsBy[g],
    snap: snapModel?.info || null, snapKind: data?.snap?.kind || null,
    /** Snapshot details of the selected rule for the as-of day (`all`: every account and group). */
    detail: { date: detailRows?.date || null, wanted: detailDate, loading: detailState.loading, error: detailState.error, retry: () => { detailAhead.current = null; setDetailTry((n) => n + 1); }, lines: detailLines, all: details?.lines || [], duplicates: details?.duplicates || 0 },
    checkUnmapped, scopeOptions, doctorKeyOf, buChoices, noUnitData,
    key, rule, x, m, indexOf, alerts, alertsInScope, isOpen, openAlerts, openRuleAlerts, activity, summaries: scheduled.contents, tasks, unmapped, execs, prospects,
    toast, say, actionDraft, setActionDraft, subscriptionDraft, setSubscriptionDraft,
    pending, sending, queueAction, removePending, clearPending, sendAllActions,
    ack, addAction, updateAction, saveFlex, taskDone, requestNextMonth, setNextMonthStatus, whatIf, setWhatIf, saveSetup, writeAndLog, applyExclusions, recordDuplicate, avgAt,
    /** True when Setup and Operations are the real Dataverse tables (SQL snapshots data set inside the Power Apps host). */
    live: !!data?.live.setup,
    /** Today as a day of the monitored month. Live: the real date (the as-of day is the last snapshot, so it can be earlier). Mock: the as-of day. */
    today: data?.live.operations ? Math.max(asof, todayDay()) : asof,
    refreshNow, refreshing,
    planOf, ensureProspects, savePlan, approvePlan, closeMonth, reopenMonth,
    title: data ? `${names.account(sel.accountId)} · ${names.bu(sel.buId)} · ${GROUP_LABEL[sel.group]} · ${MONTH.name} to ${shortDay(asof)}` : "",
  };
}

/** Most frequent unit, doctor and diagnosis per specialty, used to place simulated plan attendees. */
function specMeta(x: RuleIndex) {
  const c: Record<string, { unit: Record<string, number>; doctor: Record<string, number>; dx: Record<string, number> }> = {};
  x.lines.forEach((l) => {
    if (l.plan || l.vt !== "E") return;
    const s = (c[l.specialty] = c[l.specialty] || { unit: {}, doctor: {}, dx: {} });
    s.unit[l.unitCode] = (s.unit[l.unitCode] || 0) + 1;
    if (l.doctor) s.doctor[l.doctor] = (s.doctor[l.doctor] || 0) + 1;
    if (l.diagnosis) s.dx[l.diagnosis] = (s.dx[l.diagnosis] || 0) + 1;
  });
  const top = (o: Record<string, number>) => Object.entries(o).sort((a, b) => b[1] - a[1])[0]?.[0] || "";
  return Object.fromEntries(Object.entries(c).map(([k, v]) => [k, { unit: top(v.unit), doctor: top(v.doctor), dx: top(v.dx) }]));
}


export type AppCtx = ReturnType<typeof useAppState>;
const Ctx = createContext<AppCtx | null>(null);
export function AppProvider({ children }: { children: React.ReactNode }) {
  const v = useAppState();
  return <Ctx.Provider value={v}>{children}</Ctx.Provider>;
}
export function useApp(): AppCtx {
  const v = useContext(Ctx);
  if (!v) throw new Error("useApp must be used inside AppProvider");
  return v;
}
/** For screens that only render once data is loaded. */
export function useData() {
  const c = useApp();
  if (!c.data || !c.base) throw new Error("Data not loaded");
  return { ...c, data: c.data, base: c.base };
}

/** Persist local list filters for this history entry only. */
export function useViewState<T>(key: string, initial: T) {
  const { fields } = useApp();
  const [value, setValue] = useState<T>(() => fields.has(key) ? fields.get(key) as T : initial);
  React.useLayoutEffect(() => { fields.set(key, value); }, [fields, key, value]);
  return [value, setValue] as const;
}
