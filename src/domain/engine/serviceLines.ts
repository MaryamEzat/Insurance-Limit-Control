/**
 * Drill-down figures calculated from the service lines (ilc_serviceline), OPD & ER only.
 * Charge is the company share. Patients are counted once in each row, so rows are never added up to get patients.
 * No exclusions and no "billed" rule yet: the lines have no billed column.
 */
import { SOURCE_BU } from "./snapshots";

export interface ServiceLine {
  patient: string;
  er: boolean;
  /** Specialty of the visit (Main Visit Specialty), not the doctor's own specialty. */
  spec: string;
  doc: string;
  svc: string;
  /** The source's service id, as the Summary tables use it on actions. */
  svcId?: string;
  /** Product code, the one exclusion codes are matched on. */
  code?: string;
  /** An excluded service: not charged and not listed. Its patient and night still count. */
  excluded?: boolean;
  charge: number;
  /** Account and business unit of the line (Dataverse ids). */
  account?: string;
  bu?: string;
  /** The visit the line belongs to. */
  visit?: string;
  /** INP and ICU: patient and date, on a line of a day that has a night in this unit. */
  night?: string;
}

export type LineLevel = "spec" | "doc" | "svc";

export interface LineFigures { patients: number; nights: number; charge: number; average: number | null }

/** `perNight` (INP and ICU): the average is per patient-night, else per patient. */
export function lineTotals(lines: ServiceLine[], perNight = false): LineFigures {
  const patients = new Set<string>(), nights = new Set<string>();
  let charge = 0;
  for (const l of lines) {
    if (l.patient) patients.add(l.patient);
    if (l.night) nights.add(l.night);
    charge += l.charge;
  }
  const count = perNight ? nights.size : patients.size;
  return { patients: patients.size, nights: nights.size, charge, average: count ? charge / count : null };
}

/** One row per value of the level, largest charge first. */
export function lineCut(lines: ServiceLine[], level: LineLevel, perNight = false): (LineFigures & { value: string; lines: ServiceLine[] })[] {
  const groups = new Map<string, ServiceLine[]>();
  for (const l of lines) {
    const g = groups.get(l[level]);
    if (g) g.push(l); else groups.set(l[level], [l]);
  }
  return [...groups].map(([value, ls]) => ({ value, lines: ls, ...lineTotals(ls, perNight) })).sort((a, b) => b.charge - a.charge);
}

/** Room classes counted in the ICU limit. CCU, PICU, NICU and IMCU are ICU (PICU, NICU and IMCU confirmed 29 Dec). */
export const ICU_ROOM_CLASSES = ["ICU", "ICU ISOLATION", "CCU", "PICU", "NICU", "IMCU"];
const unitOfRoom = (room: string): Unit => (ICU_ROOM_CLASSES.includes(room.trim().toUpperCase()) ? "ICU" : "INP");

export type Unit = "INP" | "ICU";

export interface InpatientLine extends ServiceLine {
  /** Date and time of the service, ISO. */
  at: string;
  room: string;
}

/**
 * Splits inpatient lines between INP and ICU, and counts the nights.
 * A night is one patient on one date with an "Accommodation" line; two on one date: the later one decides the unit.
 * Every other line goes to the unit of its patient's night on that date, else of the last night before it
 * (the discharge day), else of its own room class.
 */
export function splitInpatient(lines: InpatientLine[]): Record<Unit, { lines: ServiceLine[]; nights: number }> {
  const nights = new Map<string, Map<string, Unit>>(); // patient → date → unit
  lines.filter((l) => l.svc === "Accommodation").sort((a, b) => a.at.localeCompare(b.at)).forEach((l) => {
    let mine = nights.get(l.patient);
    if (!mine) nights.set(l.patient, (mine = new Map()));
    mine.set(l.at.slice(0, 10), unitOfRoom(l.room));
  });
  const out: Record<Unit, { lines: ServiceLine[]; nights: number }> = { INP: { lines: [], nights: 0 }, ICU: { lines: [], nights: 0 } };
  nights.forEach((mine) => mine.forEach((unit) => out[unit].nights++));
  for (const l of lines) {
    const day = l.at.slice(0, 10), mine = nights.get(l.patient);
    let unit = mine?.get(day);
    if (!unit && mine) {
      const before = [...mine.keys()].filter((d) => d < day).sort().pop();
      if (before) unit = mine.get(before);
    }
    out[unit ?? unitOfRoom(l.room)].lines.push({ ...l, night: mine?.has(day) ? l.patient + "|" + day : undefined });
  }
  return out;
}

/** The lines of one account and business unit. "All" (or the "All hospitals" unit) keeps every unit. */
export function inScope<T extends ServiceLine>(lines: T[], accountId: string, buId: string): T[] {
  const account = accountId.toLowerCase(), bu = buId === "All" || buId === SOURCE_BU.id ? "" : buId.toLowerCase();
  return lines.filter((l) => (!l.account || l.account === account) && (!bu || !l.bu || l.bu === bu));
}

/** `codes` holds lower-case exclusion codes. */
export function exclude<T extends ServiceLine>(lines: T[], codes: Set<string>): T[] {
  return codes.size ? lines.map((l) => (l.code && codes.has(l.code.toLowerCase()) ? { ...l, charge: 0, excluded: true } : l)) : lines;
}

/* ---------- Targets (OPD & ER): the limit total split by weight. ---------- */

/** Fewer history patients than this: the normal average of the level above is used. */
const MIN_HISTORY_PATIENTS = 10;

export interface TargetNode { dept: "OPD" | "ER"; spec: string; doc?: string; amount: number }

interface Node { key: string; parent: string; dept: "OPD" | "ER"; spec?: string; doc?: string; patients: Set<string>; charge: number }

/** Department, specialty and doctor of one month's lines, with the patients and charge of each. */
function tree(lines: ServiceLine[]): Map<string, Node> {
  const out = new Map<string, Node>();
  for (const l of lines) {
    const dept = l.er ? "ER" : "OPD";
    const path: [string, string, Partial<Node>][] = [[dept, "", {}], [dept + "|" + l.spec, dept, { spec: l.spec }], [dept + "|" + l.spec + "|" + l.doc, dept + "|" + l.spec, { spec: l.spec, doc: l.doc }]];
    for (const [key, parent, names] of path) {
      let n = out.get(key);
      if (!n) out.set(key, (n = { key, parent, dept, ...names, patients: new Set(), charge: 0 }));
      if (l.patient) n.patients.add(l.patient);
      n.charge += l.charge;
    }
  }
  return out;
}

/**
 * Each node's share of the limit total (patients so far × limit), one level at a time:
 * weight = patients × normal average ÷ the same for all nodes under one parent.
 * The normal average is charge ÷ patients of the past months; this month's charge is never used in a weight.
 * `past`: one list of lines for each past month (patients are counted per month).
 */
export function targets(lines: ServiceLine[], past: ServiceLine[][], limit: number): TargetNode[] {
  const history = new Map<string, { patients: number; charge: number }>();
  for (const month of past) for (const n of tree(month).values()) {
    const h = history.get(n.key) ?? { patients: 0, charge: 0 };
    history.set(n.key, { patients: h.patients + n.patients.size, charge: h.charge + n.charge });
  }
  const now = tree(lines), children = new Map<string, Node[]>();
  for (const n of now.values()) children.set(n.parent, [...(children.get(n.parent) ?? []), n]);
  const out: TargetNode[] = [];
  const split = (amount: number, parent: string, above: number | null) => {
    const items = (children.get(parent) ?? []).map((n) => {
      const h = history.get(n.key);
      return { n, normal: h && h.patients >= MIN_HISTORY_PATIENTS ? h.charge / h.patients : above };
    });
    const sum = items.reduce((t, x) => t + x.n.patients.size * (x.normal ?? 0), 0);
    for (const { n, normal } of items) {
      if (!sum || normal == null) continue;
      const share = (amount * n.patients.size * normal) / sum;
      if (n.spec !== undefined) out.push({ dept: n.dept, spec: n.spec, doc: n.doc, amount: share });
      split(share, n.key, normal);
    }
  };
  const all = new Set(lines.map((l) => l.patient).filter(Boolean)).size;
  const all3 = past.flatMap((m) => [...tree(m).values()]).filter((n) => !n.parent);
  const count = all3.reduce((t, n) => t + n.patients.size, 0);
  split(all * limit, "", count ? all3.reduce((t, n) => t + n.charge, 0) / count : null);
  return out;
}

/** One saved target row: what the Drill-down shows for a department, specialty or doctor (OPD & ER, both departments). */
export interface TargetRow {
  level: "Department" | "Specialty" | "Doctor";
  /** The specialty; for a department row the department. */
  spec: string;
  name: string;
  patients: number;
  charge: number;
  /** The share of the limit total, or null when the row has no target. */
  share: number | null;
}

/**
 * The rows of the Drill-down "Department: All" view with their targets: the two departments, every specialty and every
 * doctor under it. Figures as the screen shows them: patients counted once in each row, share added up over OPD and ER.
 * `lines` and `past` already have the exclusions applied.
 */
export function targetRows(lines: ServiceLine[], past: ServiceLine[][], limit: number): TargetRow[] {
  const shares = past.length ? targets(lines, past, limit) : [];
  const sum = (pick: (s: TargetNode) => boolean) => {
    const mine = shares.filter(pick);
    return mine.length ? mine.reduce((t, s) => t + s.amount, 0) : null;
  };
  const out: TargetRow[] = [];
  for (const dept of ["OPD", "ER"] as const) {
    const t = lineTotals(lines.filter((l) => l.er === (dept === "ER")));
    if (t.patients || t.charge) out.push({ level: "Department", spec: dept, name: dept, patients: t.patients, charge: t.charge, share: sum((s) => s.dept === dept && s.doc === undefined) });
  }
  for (const s of lineCut(lines, "spec")) {
    out.push({ level: "Specialty", spec: s.value, name: s.value, patients: s.patients, charge: s.charge, share: sum((x) => x.spec === s.value && x.doc === undefined) });
    for (const d of lineCut(s.lines, "doc")) out.push({ level: "Doctor", spec: s.value, name: d.value, patients: d.patients, charge: d.charge, share: sum((x) => x.spec === s.value && x.doc === d.value) });
  }
  return out;
}
