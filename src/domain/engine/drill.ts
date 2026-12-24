/** Drill-down cuts (LIM-R-08, 09): specialty, doctor, diagnosis, service, visit type. */
import type { LimitRule, LimitStatus, Scope, ScopeField } from "../types";
import { determineLimitStatus, figures, type Figures } from "./limits";
import type { ResolvedLine, RuleIndex, VT } from "./readModel";

export interface DrillFilter {
  from?: number | null;
  to?: number | null;
  scope?: Scope;
  vt?: VT | null;
}

const FIELD_KEY: Record<ScopeField, keyof ResolvedLine> = { spec: "specialty", doc: "doctor", dx: "diagnosis", svc: "service" };
export const fieldValue = (l: ResolvedLine, f: ScopeField) => String(l[FIELD_KEY[f]] || "");

export function filterLines(x: RuleIndex | undefined, f: DrillFilter, d: number): ResolvedLine[] {
  if (!x) return [];
  const a = f.from || 1, b = Math.min(f.to || d, d), sc = f.scope || {};
  const keys = (Object.keys(sc) as ScopeField[]).filter((k) => sc[k] !== undefined);
  return x.lines.filter((l) => l.day >= a && l.day <= b && keys.every((k) => fieldValue(l, k) === sc[k]) && (!f.vt || l.vt === f.vt));
}

export interface Totals extends Figures {
  contribution: number;
  byVt: Record<VT, { n: number; c: number }>;
  /** OPD & ER: patients with both an OPD and an ER visit (each still counted once in N). */
  bothOpdEr: number;
  visits: number;
}

export function totals(lines: ResolvedLine[], L: number): Totals {
  const s = new Set<string>(), enc = new Set<string>();
  const vtSet: Record<VT, Set<string>> = { E: new Set(), F: new Set(), R: new Set(), I: new Set(), C: new Set(), U: new Set() };
  const byVt: Record<VT, { n: number; c: number }> = { E: { n: 0, c: 0 }, F: { n: 0, c: 0 }, R: { n: 0, c: 0 }, I: { n: 0, c: 0 }, C: { n: 0, c: 0 }, U: { n: 0, c: 0 } };
  let c = 0;
  lines.forEach((l) => {
    if (l.status === "active") {
      s.add(l.u);
      enc.add(l.visitId);
      vtSet[l.vt].add(l.u);
    }
    c += l.amount;
    byVt[l.vt].c += l.amount;
  });
  (Object.keys(vtSet) as VT[]).forEach((k) => (byVt[k].n = vtSet[k].size));
  let both = 0;
  vtSet.R.forEach((u) => { if (vtSet.E.has(u) || vtSet.F.has(u)) both++; });
  const f = figures(s.size, c, L);
  return { ...f, contribution: c - L * s.size, byVt, bothOpdEr: both, visits: enc.size };
}

export interface CutRow {
  v: string;
  n: number;
  visits: number;
  charge: number;
  avg: number | null;
  contribution: number;
  share: number | null;
  byVt: Record<VT, { n: number; c: number }>;
}

/** Group lines by one field. Contribution = charge − limit × count. Share uses positive contributions only. */
export function cut(lines: ResolvedLine[], field: ScopeField, L: number): CutRow[] {
  const g = new Map<string, { s: Set<string>; e: Set<string>; vt: Record<VT, Set<string>>; byVt: Record<VT, { n: number; c: number }>; charge: number }>();
  lines.forEach((l) => {
    const v = fieldValue(l, field);
    let r = g.get(v);
    if (!r) g.set(v, (r = { s: new Set(), e: new Set(), vt: { E: new Set(), F: new Set(), R: new Set(), I: new Set(), C: new Set(), U: new Set() }, byVt: { E: { n: 0, c: 0 }, F: { n: 0, c: 0 }, R: { n: 0, c: 0 }, I: { n: 0, c: 0 }, C: { n: 0, c: 0 }, U: { n: 0, c: 0 } }, charge: 0 }));
    if (l.status === "active") { r.s.add(l.u); r.e.add(l.visitId); r.vt[l.vt].add(l.u); }
    r.charge += l.amount;
    r.byVt[l.vt].c += l.amount;
  });
  const rows: CutRow[] = [...g.entries()].map(([v, r]) => {
    (Object.keys(r.vt) as VT[]).forEach((k) => (r.byVt[k].n = r.vt[k].size));
    return { v, n: r.s.size, visits: r.e.size, charge: r.charge, avg: r.s.size ? r.charge / r.s.size : null, contribution: r.charge - L * r.s.size, share: null, byVt: r.byVt };
  });
  const pos = rows.reduce((t, r) => t + Math.max(0, r.contribution), 0);
  rows.forEach((r) => (r.share = r.contribution > 0 && pos > 0 ? r.contribution / pos : null));
  rows.sort((a, b) => b.contribution - a.contribution || (a.v < b.v ? -1 : 1));
  return rows;
}

/** Status of one row: same thresholds as the rule, with the drill-down minimum. */
export function rowStatus(C: number, n: number, rule: LimitRule, min: number): LimitStatus {
  return determineLimitStatus(n, C, rule.limit, { ...rule, min }, n);
}

/** Month-to-date figures and status of one specialty, doctor or diagnosis. */
export function level(x: RuleIndex | undefined, scope: Scope, d: number, rule: LimitRule, min: number) {
  const t = totals(filterLines(x, { scope }, d), rule.limit);
  return { ...t, status: rowStatus(t.C, t.N, rule, min) };
}

export const pathText = (sc: Scope | undefined, name: (v: string) => string) =>
  (["spec", "doc", "dx", "svc"] as ScopeField[]).filter((k) => sc && sc[k] !== undefined && sc[k] !== "").map((k) => name(sc![k]!)).join(" › ");
export const sameScope = (a: Scope, b: Scope) => (["spec", "doc", "dx", "svc"] as ScopeField[]).every((k) => (a[k] || "") === (b[k] || ""));
