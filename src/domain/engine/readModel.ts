/**
 * Read model: Dotcare feed resolved through Setup mappings into one index per limit rule key
 * (account × BU × limit group). All counting rules live here.
 *
 *   OPD & ER  counting unit = patient. A patient seen in OPD and in ER counts ONCE.
 *   INP, ICU  counting unit = patient-night, taken from night stays. Charges are attributed by the
 *             unit code on each charge line, never inferred from the amount.
 */
import { DIM } from "../calendar";
import { GROUP_UNIT } from "../constants";
import type { ChargeLine, DotcareFeed, LimitGroup, NightStay, Setup, Visit } from "../types";
import { buildResolver, unitResolver } from "./mapping";

/** Visit type. "U" (CCU) exists only on SQL snapshot details: it is the CCU part of the ICU limit. */
export type VT = "E" | "F" | "R" | "I" | "C" | "U";
export const VT_LABEL: Record<VT, string> = { E: "OPD examination", F: "OPD follow-up", R: "ER", I: "INP", C: "ICU", U: "CCU" };

export interface ResolvedLine extends ChargeLine {
  vt: VT;
  /** Counting unit key: patient id (OPD & ER) or patient@day (INP, ICU). */
  u: string;
  group: LimitGroup;
  plan: boolean;
}

export interface StaySummary {
  patientId: string;
  unitCodes: string[];
  firstNight: number;
  lastNight: number;
  nights: number;
  charge: number;
}

export interface RuleIndex {
  key: string;
  accountId: string;
  buId: string;
  group: LimitGroup;
  closed: boolean;
  lines: ResolvedLine[];
  /** First counted day of each counting unit. */
  first: Record<string, number>;
  /** Per day (index 0 unused): new counting units, distinct units that day, charge, new and returning charge. */
  newN: number[];
  dayN: number[];
  charge: number[];
  newC: number[];
  retC: number[];
  /** Same, excluding recovery-plan attendees (used for run rates so the plan does not inflate the forecast). */
  newNB: number[];
  newCB: number[];
  retCB: number[];
  /** INP / ICU only: night stays and per-stay summary. */
  nights: NightStay[];
  /**
   * SQL snapshots only: the days that have a snapshot, ascending. A day has a real daily figure only when it and the day
   * before both have one (the difference of the two). Other days in the arrays above are spread evenly and are not shown
   * as daily figures, nor used for the 7-day pace.
   */
  snaps?: number[];
  /** SQL snapshots only: unique patients on each snapshot day (for INP and ICU, where the count above is patient-nights). */
  snapPatients?: Record<number, number>;
}

export interface DataQuality {
  total: number;
  noAccount: number;
  noDoctor: number;
  noDiagnosis: number;
  negative: number;
  duplicate: number;
  cancelled: number;
  credit: number;
  unmappedLines: number;
  unmappedCharge: number;
}

export interface ReadModel {
  idx: Map<string, RuleIndex>;
  quality: DataQuality;
  visits: Map<string, Visit>;
}

export const ruleKey = (accountId: string, buId: string, group: LimitGroup) => `${accountId}|${buId}|${group}`;

function emptyIndex(key: string, accountId: string, buId: string, group: LimitGroup): RuleIndex {
  const z = () => new Array(DIM + 1).fill(0);
  return {
    key, accountId, buId, group, closed: GROUP_UNIT[group] === "night", lines: [], first: {},
    newN: z(), dayN: z(), charge: z(), newC: z(), retC: z(), newNB: z(), newCB: z(), retCB: z(), nights: [],
  };
}

const vtOf = (v: Visit | undefined, group: LimitGroup): VT =>
  group === "INP" ? "I" : group === "ICU" ? "C" : !v ? "E" : v.type === "ER" ? "R" : v.type === "OPD follow-up" ? "F" : "E";

/** Build the arrays of one index from its lines (and night stays for INP / ICU). */
export function finishIndex(x: RuleIndex): RuleIndex {
  const z = () => new Array(DIM + 1).fill(0);
  x.newN = z(); x.dayN = z(); x.charge = z(); x.newC = z(); x.retC = z(); x.newNB = z(); x.newCB = z(); x.retCB = z(); x.first = {};
  const planUnits = new Set<string>();
  if (x.closed) {
    // A patient-night is one patient spending one night in the group's units. Duplicates collapse.
    const seen = new Set<string>();
    x.nights.forEach((n) => {
      const u = n.patientId + "@" + n.day;
      if (seen.has(u) || n.day < 1 || n.day > DIM) return;
      seen.add(u);
      x.first[u] = n.day;
    });
  } else {
    x.lines.forEach((l) => {
      if (l.status !== "active") return;
      if (x.first[l.u] === undefined || l.day < x.first[l.u]) x.first[l.u] = l.day;
    });
    x.lines.forEach((l) => l.plan && planUnits.add(l.u));
  }
  Object.keys(x.first).forEach((u) => {
    const d = x.first[u];
    x.newN[d]++;
    if (!planUnits.has(u)) x.newNB[d]++;
  });
  const daySets: Set<string>[] = Array.from({ length: DIM + 1 }, () => new Set());
  if (x.closed) Object.keys(x.first).forEach((u) => daySets[x.first[u]].add(u));
  x.lines.forEach((l) => {
    if (l.day < 1 || l.day > DIM) return;
    if (!x.closed && l.status === "active") daySets[l.day].add(l.u);
    x.charge[l.day] += l.amount;
    const ret = !x.closed && x.first[l.u] !== undefined && l.day > x.first[l.u];
    if (ret) x.retC[l.day] += l.amount;
    else x.newC[l.day] += l.amount;
    if (!l.plan) {
      if (ret) x.retCB[l.day] += l.amount;
      else x.newCB[l.day] += l.amount;
    }
  });
  for (let d = 1; d <= DIM; d++) x.dayN[d] = daySets[d].size;
  return x;
}

/** Resolve the feed through Setup and build every rule index. */
export function buildReadModel(feed: DotcareFeed, setup: Setup, planLines: ChargeLine[] = []): ReadModel {
  const r = buildResolver(setup), unitOf = unitResolver(feed.nights);
  const visits = new Map(feed.visits.map((v) => [v.id, v] as const));
  const q: DataQuality = { total: feed.lines.length, noAccount: 0, noDoctor: 0, noDiagnosis: 0, negative: 0, duplicate: 0, cancelled: 0, credit: 0, unmappedLines: 0, unmappedCharge: 0 };
  const idx = new Map<string, RuleIndex>();
  const get = (accountId: string, buId: string, group: LimitGroup) => {
    const k = ruleKey(accountId, buId, group);
    let x = idx.get(k);
    if (!x) idx.set(k, (x = emptyIndex(k, accountId, buId, group)));
    return x;
  };
  const seen = new Set<string>();
  const all = planLines.length ? feed.lines.concat(planLines) : feed.lines;
  all.forEach((l) => {
    const plan = l.source === "plan";
    if (!plan) {
      if (seen.has(l.id)) { q.duplicate++; return; }
      seen.add(l.id);
      if (!l.accountCode) q.noAccount++;
      if (!l.doctor) q.noDoctor++;
      if (!l.diagnosis) q.noDiagnosis++;
      if (l.amount < 0 && l.status !== "credit") q.negative++;
      if (l.status === "cancelled") { q.cancelled++; return; }
      if (l.status === "credit") q.credit++;
    }
    if (!l.accountCode) return;
    const unitCode = unitOf(l);
    const acct = r.account.get(l.accountCode), bu = r.bu.get(l.buCode), unit = r.unit.get(unitCode);
    if (!acct || !bu || !unit) {
      if (!plan) { q.unmappedLines++; q.unmappedCharge += l.amount; }
      return;
    }
    const group = unit.group, x = get(acct.id, bu, group);
    const u = GROUP_UNIT[group] === "night" ? l.patientId + "@" + l.day : l.patientId;
    x.lines.push({ ...l, unitCode, vt: vtOf(visits.get(l.visitId), group), u, group, plan });
  });
  feed.nights.forEach((n) => {
    const acct = r.account.get(n.accountCode), bu = r.bu.get(n.buCode), unit = r.unit.get(n.unitCode);
    if (!acct || !bu || !unit || GROUP_UNIT[unit.group] !== "night") return;
    get(acct.id, bu, unit.group).nights.push(n);
  });
  idx.forEach(finishIndex);
  return { idx, quality: q, visits };
}

/** Re-index one rule key with extra (plan) lines, without rebuilding the whole model. */
export function withExtraLines(x: RuleIndex | undefined, extra: ResolvedLine[]): RuleIndex | undefined {
  if (!x || !extra.length) return x;
  return finishIndex({ ...x, lines: x.lines.concat(extra) });
}

/** Per-stay summary for INP / ICU (one row per patient: nights and charges in the group). */
export function staySummaries(x: RuleIndex | undefined, day: number): StaySummary[] {
  if (!x || !x.closed) return [];
  const by = new Map<string, StaySummary>();
  const nightSeen = new Set<string>();
  x.nights.forEach((n) => {
    if (n.day > day) return;
    const s = by.get(n.patientId) || { patientId: n.patientId, unitCodes: [], firstNight: n.day, lastNight: n.day, nights: 0, charge: 0 };
    if (!s.unitCodes.includes(n.unitCode)) s.unitCodes.push(n.unitCode);
    const u = n.patientId + "@" + n.day;
    if (!nightSeen.has(u)) { nightSeen.add(u); s.nights++; }
    s.firstNight = Math.min(s.firstNight, n.day);
    s.lastNight = Math.max(s.lastNight, n.day);
    by.set(n.patientId, s);
  });
  x.lines.forEach((l) => {
    if (l.day > day) return;
    const s = by.get(l.patientId);
    if (s) s.charge += l.amount;
  });
  return [...by.values()].sort((a, b) => b.charge / Math.max(1, b.nights) - a.charge / Math.max(1, a.nights));
}
