/**
 * SQL / Dataflow snapshots → the engine's read model.
 *
 * Source (Dataverse, loaded once a day by a Dataflow):
 *   Charge Per Unique Patient          one row per DataDate × contractor × department: month-to-date charge and
 *                                      distinct patients, deduplicated in SQL. This is the authoritative KPI.
 *   Charge Per Unique Patient Details  one row per DataDate × contractor × medical department × specialty × doctor ×
 *                                      service. UniquePatient is distinct only within that row.
 *
 * Rules applied here:
 *   - DataDate is an as-of date. The position on day d is the latest snapshot on or before d. Snapshots are never added together.
 *   - The daily arrays the limit maths uses (new patients and charge per day) are the differences between consecutive
 *     snapshots. Days without a snapshot (before the first one, or a day the Dataflow did not run) share the
 *     difference evenly, so the month-to-date total on every snapshot day is exactly the SQL figure.
 *   - If a DataDate was loaded more than once, the copy loaded last wins.
 *   - Contractor and department values are matched exactly through the mapping in Setup (account code, department code).
 *     The department texts "OPD & ER", "Inpatient" (INP), "ICU" and "CCU" (both ICU) are also known without a mapping row (SOURCE_DEPARTMENTS).
 *     Values that match nothing are listed in the unmapped check and left out. When a load leaves Contractor Name empty,
 *     the account is the Account Name lookup, matched by its name (any letter case) to the account's Dotcare code or name.
 *   - Rows that carry a Business Unit are counted for that unit (and judged by that unit's rule, or an "All" rule).
 *     "All hospitals" (SOURCE_BU) is the units added together: on each day the latest snapshot of every unit, so a unit
 *     that was not loaded on a day keeps its last figures. A patient seen in two units counts once in each, so the
 *     total can count that patient twice. Rows without a unit (older loads) count only in "All hospitals", and only
 *     until the first load that has a unit.
 *   - INP and ICU are counted per patient-night: the count of such a row is its Patient Nights column (month to date, like the
 *     charge). A night row whose Patient Nights is empty or 0 is reported, never counted as patients.
 *   - Detail rows are summed for charge only. Patients (or nights), average and status are exact for a single detail row,
 *     and for a whole doctor or specialty when its rows carry the exact count (Doctor / Specialty Unique Patients and
 *     Patient Nights), which every row of that doctor or specialty repeats: it is taken once per business unit.
 */
import { DIM, iso, isoToDay } from "../calendar";
import { GROUP_UNIT } from "../constants";
import type { Account, BusinessUnit, LimitGroup, PatientSnapshotRow, Scope, ScopeField, Setup, SnapshotDetailRow, SnapshotSummaryRow } from "../types";
import { buildResolver, type Resolver, type UnmappedCode } from "./mapping";
import { ruleKey, type ReadModel, type RuleIndex, type VT } from "./readModel";

/**
 * The Department values the SQL source writes, known without a mapping row: "OPD & ER", "Inpatient" (the INP limit group), "ICU"
 * and "CCU" (counted in the ICU limit, and shown apart by the Department switch of the drill-down).
 * Ignoring letter case and outer spaces. A mapping row in Department groups for the same text wins over this list; any other value
 * is not here, so it stays unmapped and its rows are left out until someone maps it.
 */
const SOURCE_DEPARTMENTS: Record<string, LimitGroup> = { "opd & er": "OPD_ER", inpatient: "INP", inp: "INP", icu: "ICU", ccu: "ICU" };
const isCcu = (department: string) => (department || "").trim().toUpperCase() === "CCU";

/** The limit group of a Department value on a snapshot row: its mapping row, else the source's own names above. */
function departmentOf(r: Resolver, text: string): { limitGroup: LimitGroup } | undefined {
  const m = r.dept.get(text);
  if (m) return m;
  const g = SOURCE_DEPARTMENTS[(text || "").trim().toLowerCase()];
  return g ? { limitGroup: g } : undefined;
}

/** The source has no business-unit column, so its figures belong to this pseudo business unit. */
export const SOURCE_BU: BusinessUnit = { id: "bu-source", name: "All hospitals", active: true };

/** Scope values for doctors and services carry the source key, with a prefix so the two never collide. */
export const doctorValue = (key: string) => `DR-${key}`;
export const serviceValue = (id: string) => `SV-${id}`;

/**
 * DataDate as yyyy-mm-dd. The column is a date shown in the user's time zone, so Dataverse may return midnight
 * shifted by the time-zone offset (for example 2026-12-15T21:00:00Z for 16 Dec in KSA). Rounding to the nearest
 * UTC midnight gives the intended date for any offset up to ±12 hours.
 */
export function normalizeDataDate(v: string | null | undefined): string | null {
  if (!v) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(v)) return v;
  const t = Date.parse(v);
  if (Number.isNaN(t)) return null;
  return new Date(t + 12 * 3600e3).toISOString().slice(0, 10);
}

/** What names the account on a row: the Contractor text, else the Account Name lookup (its name, or its record id). */
type AccountValue = { contractor: string; accountName?: string; accountRef?: string };
export const accountKey = (row: AccountValue) => row.contractor || row.accountName || row.accountRef || "";
/** How an account value is shown in the unmapped list ("(empty)" when the row names no account). */
export const accountLabel = (row: AccountValue) => row.contractor || row.accountName || (row.accountRef ? `Account ${row.accountRef.slice(0, 8)}` : "(empty)");

/**
 * The account of a snapshot row, first match wins:
 *   1. the Account Name lookup (the id of the account record);
 *   2. the Contractor text, matched exactly to the Dotcare code, then to the code or the name ignoring letter case;
 *   3. the name the Account Name lookup shows, ignoring letter case.
 */
export function accountResolver(setup: Setup, r: Resolver = buildResolver(setup)) {
  const active = setup.accounts.filter((a) => a.active);
  const byId = new Map(active.map((a) => [a.id, a] as const));
  const byName = new Map<string, Account>();
  active.forEach((a) => { if (a.name.trim()) byName.set(a.name.trim().toLowerCase(), a); });
  active.forEach((a) => { if (a.dotcareCode.trim()) byName.set(a.dotcareCode.trim().toLowerCase(), a); });
  return (row: AccountValue): Account | undefined =>
    (row.accountRef ? byId.get(row.accountRef) : undefined)
    ?? (row.contractor ? r.account.get(row.contractor) ?? byName.get(row.contractor.trim().toLowerCase()) : undefined)
    ?? (row.accountName?.trim() ? byName.get(row.accountName.trim().toLowerCase()) : undefined);
}

const inMonth = (d: string) => d >= iso(1) && d <= iso(DIM);
const latestFirst = (a: { createdOn: string }, b: { createdOn: string }) => (a.createdOn < b.createdOn ? 1 : a.createdOn > b.createdOn ? -1 : 0);

/** Keep one row per grain (the latest load). Returns the rows kept and how many older copies were dropped. */
function dedupe<T extends { createdOn: string }>(rows: T[], grain: (r: T) => string): { kept: T[]; duplicates: number } {
  const by = new Map<string, T>();
  let duplicates = 0;
  rows.slice().sort(latestFirst).forEach((r) => {
    const k = grain(r);
    if (by.has(k)) duplicates++;
    else by.set(k, r);
  });
  return { kept: [...by.values()], duplicates };
}

export interface SnapshotInfo {
  /** DataDates in the month with at least one summary row, ascending. */
  dates: string[];
  /** Days of the month that have a snapshot. */
  snapshotDays: number[];
  /** Latest day with a snapshot (the newest month-to-date position). 0 when there is none. */
  maxDay: number;
  summaryRows: number;
  /** Business units (ids) that have summary rows in the month. Empty while no row carries a unit. */
  buIds: string[];
  /** Older copies of a DataDate that were loaded more than once and ignored. */
  duplicates: number;
  /** INP and ICU rows (counted per patient-night) whose Patient Nights is empty or 0: they cannot be counted, so they are not used. */
  unsupported: { department: string; group: LimitGroup; rows: number }[];
  /** INP and ICU rows that were counted (they have patient-nights). 0 means the month has no night figures at all yet. */
  nightRows: number;
  /** The same count for each night group (INP, ICU): a group with none has no figures even when the other one has. */
  nightRowsBy: Partial<Record<LimitGroup, number>>;
  /** Every Department text found on the month's summary rows, with the limit group it maps to (null = not mapped) and how many rows carry it. */
  deptSeen: { department: string; group: LimitGroup | null; rows: number }[];
  /** Two or more source departments counted in the same limit group on the same day (patients may then count twice). */
  merged: string[];
  unmapped: UnmappedCode[];
}

/** A cumulative snapshot figure: N is the count the limit uses (patients, or patient-nights for INP and ICU), P the unique patients. */
interface Point { N: number; C: number; P: number }

/** The snapshots of one account, limit group and business unit ("" = rows that have no unit), by day. */
interface Entry { accountId: string; group: LimitGroup; bu: string; byDay: Map<number, Point>; depts: Map<number, Set<string>> }

/**
 * "All hospitals" for one account and limit group: on each snapshot day, the latest snapshot of every business unit on
 * or before that day, added together. Rows without a unit count only before the first day that has a unit row.
 */
function allUnits(entries: Entry[]): Map<number, Point> {
  const days = [...new Set(entries.flatMap((e) => [...e.byDay.keys()]))].sort((a, b) => a - b);
  const firstUnitDay = Math.min(...entries.filter((e) => e.bu).flatMap((e) => [...e.byDay.keys()]), Infinity);
  const out = new Map<number, Point>();
  days.forEach((d) => {
    const sum: Point = { N: 0, C: 0, P: 0 };
    entries.forEach((e) => {
      if (!e.bu && d >= firstUnitDay) return;
      let last = 0;
      e.byDay.forEach((_, k) => { if (k <= d && k > last) last = k; });
      const p = last ? e.byDay.get(last) : undefined;
      if (p) { sum.N += p.N; sum.C += p.C; sum.P += p.P; }
    });
    out.set(d, sum);
  });
  return out;
}

/** Add an unmapped value to a list of codes (one entry per code type and value). */
function noteUnmapped(by: Map<string, UnmappedCode>, codeType: UnmappedCode["codeType"], code: string, day: number, charge: number, context: string) {
  const k = codeType + "|" + code;
  const c = by.get(k) || ({ codeType, code, firstDay: day, lastDay: day, visits: 0, lines: 0, charge: 0, sampleVisits: [], context, hits: [] } as UnmappedCode);
  c.firstDay = Math.min(c.firstDay, day);
  if (day >= c.lastDay) { c.lastDay = day; c.charge = charge; }
  c.visits++;
  by.set(k, c);
}

/**
 * Turn cumulative points (by day) into the per-day arrays of a rule index.
 * Patients are spread as whole numbers so the running total on every snapshot day equals the SQL figure.
 */
function seriesFromPoints(points: Map<number, Point>): { newN: number[]; charge: number[] } {
  const newN = new Array(DIM + 1).fill(0), charge = new Array(DIM + 1).fill(0);
  let prevDay = 0, prev: Point = { N: 0, C: 0, P: 0 };
  [...points.keys()].sort((a, b) => a - b).forEach((s) => {
    const p = points.get(s)!, span = s - prevDay;
    for (let d = prevDay + 1; d <= s; d++) {
      const f0 = (d - 1 - prevDay) / span, f1 = (d - prevDay) / span;
      newN[d] = Math.round(prev.N + (p.N - prev.N) * f1) - Math.round(prev.N + (p.N - prev.N) * f0);
      charge[d] = (p.C - prev.C) / span;
    }
    prevDay = s;
    prev = p;
  });
  return { newN, charge };
}

/** Build the read model from the summary snapshots of the month. */
export function buildSnapshotModel(summary: SnapshotSummaryRow[], setup: Setup, sourceBuId = SOURCE_BU.id): { model: ReadModel; info: SnapshotInfo } {
  const r = buildResolver(setup), accountOf = accountResolver(setup, r);
  const month = summary.filter((s) => inMonth(s.dataDate));
  const { kept, duplicates } = dedupe(month, (s) => `${s.dataDate}|${s.buId || ""}|${accountKey(s)}|${s.department}`);
  const unmapped = new Map<string, UnmappedCode>();
  const unsupported = new Map<string, { department: string; group: LimitGroup; rows: number }>();
  let nightRows = 0;
  const nightRowsBy: Partial<Record<LimitGroup, number>> = {};
  const deptSeen = new Map<string, { department: string; group: LimitGroup | null; rows: number }>();
  const points = new Map<string, Entry>();
  const dates = new Set<string>();
  kept.forEach((s) => {
    const day = isoToDay(s.dataDate);
    dates.add(s.dataDate);
    const acct = accountOf(s), dm = departmentOf(r, s.department);
    const ds0 = deptSeen.get(s.department) || { department: s.department, group: dm ? dm.limitGroup : null, rows: 0 };
    ds0.rows++;
    deptSeen.set(s.department, ds0);
    if (!acct) noteUnmapped(unmapped, "Account", accountLabel(s), day, s.charge, `Contractor or Account Name in Charge Per Unique Patient · department ${s.department}`);
    if (!dm) noteUnmapped(unmapped, "Department", s.department, day, s.charge, `Department in Charge Per Unique Patient · contractor ${s.contractor}`);
    if (!acct || !dm) return;
    const group = dm.limitGroup;
    // INP and ICU are counted per patient-night. A night row without nights cannot be counted: it is reported and left out.
    const night = GROUP_UNIT[group] === "night", count = night ? s.patientNights || 0 : s.uniquePatients;
    if (night && count <= 0) {
      if (s.charge > 0) {
        const u = unsupported.get(s.department) || { department: s.department, group, rows: 0 };
        u.rows++;
        unsupported.set(s.department, u);
      }
      return;
    }
    if (night) { nightRows++; nightRowsBy[group] = (nightRowsBy[group] || 0) + 1; }
    const bu = s.buId || "";
    const k = `${acct.id}|${group}|${bu}`;
    const e = points.get(k) || { accountId: acct.id, group, bu, byDay: new Map(), depts: new Map() };
    const p = e.byDay.get(day) || { N: 0, C: 0, P: 0 };
    p.N += count;
    p.P += s.uniquePatients;
    p.C += s.charge;
    e.byDay.set(day, p);
    const ds = e.depts.get(day) || new Set<string>();
    ds.add(s.department);
    e.depts.set(day, ds);
    points.set(k, e);
  });
  const idx = new Map<string, RuleIndex>();
  const merged: string[] = [];
  const zero = () => new Array(DIM + 1).fill(0);
  const put = (k: string, accountId: string, group: LimitGroup, buId: string, byDay: Map<number, Point>) => {
    const { newN, charge } = seriesFromPoints(byDay);
    idx.set(k, {
      key: k, accountId, buId, group, closed: false, lines: [], first: {},
      newN, dayN: newN.map((n) => Math.max(0, n)), charge, newC: charge.slice(), retC: zero(),
      newNB: newN.slice(), newCB: charge.slice(), retCB: zero(), nights: [],
      snaps: [...byDay.keys()].sort((a, b) => a - b),
      snapPatients: Object.fromEntries([...byDay.entries()].map(([d, p]) => [d, p.P])),
    });
  };
  // One series for each business unit that has rows, and one for "All hospitals" (the units added together).
  const byAccountGroup = new Map<string, Entry[]>();
  points.forEach((e) => {
    e.depts.forEach((ds) => { if (ds.size > 1) merged.push(`${[...ds].join(" + ")} (${e.group})`); });
    const k = e.accountId + "|" + e.group;
    byAccountGroup.set(k, (byAccountGroup.get(k) || []).concat(e));
  });
  byAccountGroup.forEach((es) => {
    const { accountId, group } = es[0];
    es.forEach((e) => { if (e.bu) put(ruleKey(accountId, e.bu, group), accountId, group, e.bu, e.byDay); });
    put(ruleKey(accountId, sourceBuId, group), accountId, group, sourceBuId, allUnits(es));
  });
  const sortedDates = [...dates].sort();
  const snapshotDays = sortedDates.map(isoToDay);
  return {
    model: {
      idx,
      quality: { total: 0, noAccount: 0, noDoctor: 0, noDiagnosis: 0, negative: 0, duplicate: duplicates, cancelled: 0, credit: 0, unmappedLines: 0, unmappedCharge: 0 },
      visits: new Map(),
    },
    info: {
      dates: sortedDates, snapshotDays, maxDay: snapshotDays.length ? snapshotDays[snapshotDays.length - 1] : 0,
      summaryRows: kept.length, buIds: [...new Set(kept.map((s) => s.buId || "").filter(Boolean))], duplicates, unsupported: [...unsupported.values()], nightRows, nightRowsBy, deptSeen: [...deptSeen.values()].sort((a, b) => b.rows - a.rows), merged: [...new Set(merged)],
      unmapped: [...unmapped.values()],
    },
  };
}

/** The DataDate whose details describe day `day`: the latest snapshot on or before it. */
export function snapshotDateOn(info: Pick<SnapshotInfo, "dates">, day: number): string | null {
  const d = iso(day);
  let best: string | null = null;
  info.dates.forEach((x) => { if (x <= d) best = x; });
  return best;
}

/** Unique patients of a rule on day `day` (the latest snapshot on or before it). Null when the rule has no snapshot yet. */
export function snapshotPatientsOn(x: { snapPatients?: Record<number, number> } | undefined, day: number): number | null {
  const by = x?.snapPatients;
  if (!by) return null;
  let best = 0;
  Object.keys(by).forEach((k) => { const n = Number(k); if (n <= day && n > best) best = n; });
  return best ? by[best] : null;
}

/* ------------------------------------------------------------------ */
/* Details (drill-down)                                                 */
/* ------------------------------------------------------------------ */

export interface DetailLine {
  id: string;
  accountId: string;
  group: LimitGroup;
  /** "R" for the ER medical department, "E" for outpatient. */
  vt: VT;
  medicalDepartment: string;
  spec: string;
  /** Scope values: doctorValue(key) and serviceValue(id). */
  doc: string;
  svc: string;
  charge: number;
  /** Distinct patients within this row only. 0 for INP and ICU, whose rows have no patient-nights of their own (see nOk). */
  n: number;
  /** True when `n` is the count the limit uses for this row: OPD & ER patients. False for INP and ICU rows (counted per patient-night). */
  nOk: boolean;
  /**
   * The exact count of the whole doctor / specialty this row belongs to (patients, or patient-nights for INP and ICU), repeated on
   * each of its rows. Null when the load did not fill it.
   */
  docN: number | null;
  specN: number | null;
  /** Business unit id of the row ("" when the load had none). */
  bu: string;
}

/** "ER" in the source's medical department is the ER part of OPD & ER; every other mapped value is outpatient. */
export const vtOfMedicalDepartment = (v: string): VT => (v.trim().toUpperCase() === "ER" ? "R" : "E");

/** Rows written by one Dataflow run arrive within minutes; separate runs are hours apart. */
export const LOAD_GAP_MINUTES = 60;

/**
 * Keep only the latest load of each DataDate and contractor.
 * The details are NOT unique on contractor, medical department, specialty, doctor and service: the real data has
 * separate rows with the same values (for example two "Examination" rows of one doctor with different charges), so
 * rows cannot be de-duplicated by their values. A reload of a DataDate, though, is a later Dataflow run: its rows
 * are created hours after the earlier copy. Rows are grouped into loads by created-on time (a new load starts after a
 * gap of more than LOAD_GAP_MINUTES) and only the newest load is kept.
 */
export function latestLoad<T extends { dataDate: string; contractor: string; createdOn: string; buId?: string; accountName?: string; accountRef?: string }>(rows: T[]): { kept: T[]; duplicates: number } {
  const by = new Map<string, T[]>();
  // A load is one DataDate of one business unit and account (a unit's load must not replace another unit's).
  rows.forEach((d) => { const k = d.dataDate + "|" + (d.buId || "") + "|" + accountKey(d); by.set(k, (by.get(k) || []).concat(d)); });
  const kept: T[] = [];
  by.forEach((rs) => {
    const t = (d: T) => Date.parse(d.createdOn) || 0;
    const sorted = rs.slice().sort((a, b) => t(a) - t(b));
    let start = 0;
    for (let i = 1; i < sorted.length; i++) if (t(sorted[i]) - t(sorted[i - 1]) > LOAD_GAP_MINUTES * 60e3) start = i;
    kept.push(...sorted.slice(start));
  });
  return { kept, duplicates: rows.length - kept.length };
}

/**
 * Largest difference between the details and the summary charge that is only rounding: the charge columns hold
 * whole numbers, so each detail row can be off by up to half a unit.
 */
export const roundingTolerance = (detailRows: number) => Math.max(1, detailRows * 0.5);

/** Resolve one DataDate's detail rows through the mapping. Also returns display names for doctor and service values. */
export function resolveDetails(rows: SnapshotDetailRow[], setup: Setup): { lines: DetailLine[]; unmapped: UnmappedCode[]; names: [string, string][]; duplicates: number } {
  const r = buildResolver(setup), accountOf = accountResolver(setup, r);
  const { kept, duplicates } = latestLoad(rows);
  const unmapped = new Map<string, UnmappedCode>();
  const names = new Map<string, string>();
  const lines: DetailLine[] = [];
  kept.forEach((d) => {
    const day = isoToDay(d.dataDate);
    const acct = accountOf(d), dm = departmentOf(r, d.medicalDepartment);
    if (!acct) noteUnmapped(unmapped, "Account", accountLabel(d), day, d.charge, "Contractor or Account Name in Charge Per Unique Patient Details");
    if (!dm) noteUnmapped(unmapped, "Department", d.medicalDepartment, day, d.charge, `Medical department in Charge Per Unique Patient Details · contractor ${d.contractor}`);
    if (!acct || !dm) return;
    // INP and ICU rows are kept: their charge adds up, and the exact doctor / specialty nights give the counts. A single INP / ICU
    // row has no nights of its own, so its own count (n) is not used (nOk false).
    const night = GROUP_UNIT[dm.limitGroup] === "night";
    const doc = d.doctorKey ? doctorValue(d.doctorKey) : "", svc = d.serviceId ? serviceValue(d.serviceId) : "";
    if (doc) names.set(doc, d.doctorName || doc);
    if (svc) names.set(svc, d.serviceName || svc);
    lines.push({
      id: d.id, accountId: acct.id, group: dm.limitGroup, vt: night ? (dm.limitGroup === "ICU" ? (isCcu(d.medicalDepartment) ? "U" : "C") : "I") : vtOfMedicalDepartment(d.medicalDepartment), medicalDepartment: d.medicalDepartment, spec: d.specialty || "", doc, svc, charge: d.charge,
      n: night ? 0 : d.uniquePatients, nOk: !night,
      docN: (night ? d.doctorNights : d.doctorPatients) ?? null, specN: (night ? d.specialtyNights : d.specialtyPatients) ?? null,
      bu: d.buId || "",
    });
  });
  // Charge of each unmapped value is the sum over its rows (the details hold many rows per value).
  unmapped.forEach((u) => {
    u.charge = kept.filter((d) => (u.codeType === "Account" ? accountLabel(d) : d.medicalDepartment) === u.code).reduce((a, d) => a + d.charge, 0);
  });
  return { lines, unmapped: [...unmapped.values()], names: [...names.entries()], duplicates };
}

/** One patient row of Charge Per Patient resolved to an account and a limit group. */
export interface PatientLine {
  id: string;
  accountId: string;
  group: LimitGroup;
  /** Business unit id of the row ("" when the load had none). */
  bu: string;
  /** What people see: the patient code, else the patient ID. */
  code: string;
  department: string;
  visits: number;
  nights: number;
  charge: number;
}

/**
 * Resolve the Charge Per Patient rows of one DataDate through the mapping (account, department). Rows whose account or department
 * is not mapped are left out (the same values are listed by the daily unmapped check of the summary). A row loaded twice keeps its latest copy.
 */
export function resolvePatients(rows: PatientSnapshotRow[], setup: Setup): { lines: PatientLine[]; unmapped: number; duplicates: number } {
  const r = buildResolver(setup), accountOf = accountResolver(setup, r);
  const { kept, duplicates } = dedupe(rows, (p) => [p.buId || "", accountKey({ contractor: "", accountName: p.accountName, accountRef: p.accountRef }), p.patientId || p.patientCode, p.department].join("|"));
  const lines: PatientLine[] = [];
  let unmapped = 0;
  kept.forEach((p) => {
    const acct = accountOf({ contractor: "", accountName: p.accountName, accountRef: p.accountRef }), dm = departmentOf(r, p.department);
    if (!acct || !dm) { unmapped++; return; }
    lines.push({ id: p.id, accountId: acct.id, group: dm.limitGroup, bu: p.buId || "", code: p.patientCode || p.patientId, department: p.department, visits: p.visits, nights: p.nights, charge: p.charge });
  });
  return { lines, unmapped, duplicates };
}

export const DETAIL_FIELDS: ScopeField[] = ["spec", "doc", "svc"];
const fieldOf = (l: DetailLine, f: ScopeField) => (f === "spec" ? l.spec : f === "doc" ? l.doc : f === "svc" ? l.svc : "");

export function filterDetails(lines: DetailLine[], scope: Scope = {}, vt: VT | null = null): DetailLine[] {
  const keys = (Object.keys(scope) as ScopeField[]).filter((k) => scope[k] !== undefined);
  return lines.filter((l) => keys.every((k) => fieldOf(l, k) === scope[k]) && (!vt || l.vt === vt));
}

export interface DetailCutRow {
  v: string;
  /** Patients (nights for INP and ICU). Exact only when `exact` (one source row, or a whole doctor / specialty with its exact count); otherwise the sum of the rows, where a patient may count more than once. */
  n: number;
  rows: number;
  charge: number;
  exact: boolean;
  avg: number | null;
  contribution: number | null;
  share: number | null;
  byVt: { E: number; R: number };
}

/**
 * Group detail lines by one field. Charge adds up exactly. Patients (or nights), average and over/under are exact when:
 *   - the row is ONE source row of an OPD & ER limit (its own distinct patients), or
 *   - the field is a doctor or a specialty and the rows carry the exact count of the whole doctor / specialty, and the group holds
 *     EVERY row of that doctor / specialty (`universe`: all the rows of the limit before any filter). The count repeats on each
 *     row of the doctor, so it is taken once per business unit (a patient seen in two units counts once in each, as in the summary).
 * Otherwise adding the rows would count a patient once per row, so the count stays empty.
 */
export function detailCut(lines: DetailLine[], field: ScopeField, L: number, universe: DetailLine[] = lines): DetailCutRow[] {
  type Acc = { n: number; rows: number; charge: number; byVt: { E: number; R: number }; one: boolean; counted: boolean; byBu: Map<string, number> };
  const whole = field === "doc" || field === "spec";
  const countOf = (l: DetailLine) => (field === "doc" ? l.docN : l.specN);
  const inUniverse = new Map<string, number>();
  if (whole) universe.forEach((l) => { const v = fieldOf(l, field); inUniverse.set(v, (inUniverse.get(v) || 0) + 1); });
  const g = new Map<string, Acc>();
  lines.forEach((l) => {
    const v = fieldOf(l, field);
    const r = g.get(v) || { n: 0, rows: 0, charge: 0, byVt: { E: 0, R: 0 }, one: true, counted: true, byBu: new Map<string, number>() };
    r.n += l.n;
    r.rows++;
    r.charge += l.charge;
    r.byVt[l.vt === "R" ? "R" : "E"] += l.charge;
    if (!l.nOk) r.one = false;
    const c = whole && v ? countOf(l) : null;
    if (c == null) r.counted = false;
    else r.byBu.set(l.bu, Math.max(r.byBu.get(l.bu) || 0, c));
    g.set(v, r);
  });
  const total = lines.reduce((a, l) => a + l.charge, 0);
  return [...g.entries()].map(([v, r]) => {
    const single = r.rows === 1 && r.one;
    const counted = !single && whole && r.counted && r.rows === (inUniverse.get(v) || 0);
    const exact = single || counted;
    const n = counted ? [...r.byBu.values()].reduce((a, b) => a + b, 0) : r.n;
    return { v, n, rows: r.rows, charge: r.charge, exact, avg: exact && n > 0 ? r.charge / n : null, contribution: exact ? r.charge - L * n : null, share: total ? r.charge / total : null, byVt: r.byVt };
  }).sort((a, b) => b.charge - a.charge || (a.v < b.v ? -1 : 1));
}

export function detailTotals(lines: DetailLine[]) {
  const t = { charge: 0, rows: lines.length, byVt: { E: 0, R: 0 } };
  lines.forEach((l) => { t.charge += l.charge; t.byVt[l.vt === "R" ? "R" : "E"] += l.charge; });
  return t;
}

/** Distinct values of one field (for scope pickers). */
export const detailValues = (lines: DetailLine[], f: ScopeField) => [...new Set(lines.map((l) => fieldOf(l, f)))].filter(Boolean).sort();
