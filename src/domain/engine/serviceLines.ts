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
