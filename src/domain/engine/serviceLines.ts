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
  /** The company share of the source, on an excluded line (its charge is 0). */
  share?: number;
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

/** Room classes counted in the ICU limit (PICU and NICU confirmed 29 Dec 2026, SICU and CCU ISOLATION 31 Dec). */
export const ICU_ROOM_CLASSES = ["ICU", "CCU", "PICU", "NICU", "SICU", "CCU ISOLATION"];
/** Room classes the contract does not state: in neither limit until Bupa confirms them in writing (31 Dec 2026). */
export const PENDING_ROOM_CLASSES = ["IMCU", "NURSERY", "ISOLATION", "ICU ISOLATION"];
/** A medicine with a unit price above this (SAR) is outside the INP and ICU limits. Exactly this price is inside. */
export const MEDICINE_PRICE_CAP = 500;

export type Unit = "INP" | "ICU";
type Stay = Unit | "PENDING";

const stayOfRoom = (room: string): Stay => {
  const r = room.trim().toUpperCase();
  return PENDING_ROOM_CLASSES.includes(r) ? "PENDING" : ICU_ROOM_CLASSES.includes(r) ? "ICU" : "INP";
};

export interface InpatientLine extends ServiceLine {
  /** Date and time of the service, ISO. */
  at: string;
  room: string;
  /** Product classification of the source: "Packages", "Medication"… */
  cls?: string;
  /** Unit price, null when the source has none. */
  price?: number | null;
  /** What the month before knows about the same visit, when the stay started there (withMonthBefore). */
  prior?: PriorStay;
}

export interface PriorStay {
  pkg: boolean;
  /** The visit had a paid night. */
  paid: boolean;
  /** Its newest Accommodation date was paid. Undefined without Accommodation. */
  last?: boolean;
  /** Room class of its newest paid night. */
  room?: string;
}

const isNight = (l: InpatientLine) => l.svc === "Accommodation";
/** By the company share of the source: an excluded Accommodation is still a night. */
const isPaidNight = (l: InpatientLine) => isNight(l) && (l.share ?? l.charge) > 0;
/** Some package lines have no classification; their product codes start with PK. */
const isPackage = (l: InpatientLine) => l.cls === "Packages" || /^pk/i.test(l.code || "");
const isCostlyMedicine = (l: InpatientLine) => l.cls === "Medication" && l.price != null && l.price > MEDICINE_PRICE_CAP;

interface StayLines { lines: InpatientLine[]; nights: number }
export interface InpatientSplit extends Record<Stay, StayLines> {
  /** Lines outside the limits, by reason. A costly medicine is also in its unit, with charge 0. */
  left: { package: InpatientLine[]; packageDay: InpatientLine[]; oneDay: InpatientLine[]; medicine: InpatientLine[] };
}

/**
 * Gives the lines of a month what the month before knows about their visits, so a patient who came in at the end of
 * that month and left on the 1st is not taken for a one-day case.
 */
export function withMonthBefore(lines: InpatientLine[], before: InpatientLine[]): InpatientLine[] {
  const mine = new Set(lines.map((l) => l.visit).filter(Boolean)), stays = new Map<string, PriorStay & { at: string; paidAt: string }>();
  for (const l of before) {
    if (!l.visit || !mine.has(l.visit)) continue;
    let s = stays.get(l.visit);
    if (!s) stays.set(l.visit, (s = { pkg: false, paid: false, at: "", paidAt: "" }));
    if (isPackage(l)) s.pkg = true;
    if (!isNight(l)) continue;
    const day = l.at.slice(0, 10), paid = isPaidNight(l);
    if (day > s.at) { s.at = day; s.last = paid; } else if (day === s.at) s.last = s.last || paid;
    if (paid) { s.paid = true; if (l.at >= s.paidAt) { s.paidAt = l.at; s.room = l.room; } }
  }
  return stays.size ? lines.map((l) => { const s = stays.get(l.visit || ""); return s ? { ...l, prior: { pkg: s.pkg, paid: s.paid, last: s.last, room: s.room } } : l; }) : lines;
}

/** The value of the date, else of the newest date before it. */
function onOrBefore<T>(days: Map<string, T> | undefined, day: string): T | undefined {
  if (!days || days.has(day)) return days?.get(day);
  const before = [...days.keys()].filter((d) => d < day).sort().pop();
  return before ? days.get(before) : undefined;
}

/**
 * Splits inpatient lines between INP, ICU and the rooms the contract does not state, and counts the nights
 * (rules of "INP-ICU Calculation", 30 Dec 2026).
 *
 * A night is one patient on one date with a paid "Accommodation" line (company share above 0); two on one date: the
 * later paid one decides the unit. Outside the limits, with no night:
 *   - package lines;
 *   - in a visit with a package, the days without paid Accommodation (a day with no Accommodation line follows the day before);
 *   - one-day cases: every line of a visit with no package and no paid Accommodation.
 * A medicine above the price cap keeps its night but is not charged.
 * Every other line goes to the unit of its patient's night on that date, else of the last night before it
 * (the discharge day), else of its own room class.
 *
 * Give it all the lines of the month and pick the days afterwards: a visit is judged as a whole, with what the month
 * before knows about it (withMonthBefore).
 */
export function splitInpatient(lines: InpatientLine[]): InpatientSplit {
  const out: InpatientSplit = {
    INP: { lines: [], nights: 0 }, ICU: { lines: [], nights: 0 }, PENDING: { lines: [], nights: 0 },
    left: { package: [], packageDay: [], oneDay: [], medicine: [] },
  };
  const visitOf = (l: InpatientLine) => l.visit || l.patient, dayOf = (l: InpatientLine) => l.at.slice(0, 10);

  const visits = new Map<string, { pkg: boolean; paid: boolean; days: Map<string, boolean> }>(); // days: Accommodation date → paid
  for (const l of lines) {
    let v = visits.get(visitOf(l));
    if (!v) visits.set(visitOf(l), (v = { pkg: !!l.prior?.pkg, paid: !!l.prior?.paid, days: new Map() }));
    if (isPackage(l)) v.pkg = true;
    if (!isNight(l)) continue;
    const paid = isPaidNight(l), day = dayOf(l);
    if (paid) v.paid = true;
    v.days.set(day, paid || !!v.days.get(day));
  }

  const nights = new Map<string, Map<string, Stay>>(); // patient → date → unit
  lines.filter(isPaidNight).sort((a, b) => a.at.localeCompare(b.at)).forEach((l) => {
    let mine = nights.get(l.patient);
    if (!mine) nights.set(l.patient, (mine = new Map()));
    mine.set(dayOf(l), stayOfRoom(l.room));
  });
  nights.forEach((mine) => mine.forEach((stay) => out[stay].nights++));

  for (const l of lines) {
    const v = visits.get(visitOf(l))!, day = dayOf(l), mine = nights.get(l.patient);
    if (isPackage(l)) { out.left.package.push(l); continue; }
    if (v.pkg && !(onOrBefore(v.days, day) ?? l.prior?.last)) { out.left.packageDay.push(l); continue; }
    if (!v.pkg && !v.paid) { out.left.oneDay.push(l); continue; }
    const costly = !l.excluded && isCostlyMedicine(l);
    if (costly) out.left.medicine.push(l);
    out[onOrBefore(mine, day) ?? stayOfRoom(l.prior?.room ?? l.room)].lines.push({ ...l, ...(costly ? { charge: 0, excluded: true } : {}), night: mine?.has(day) ? l.patient + "|" + day : undefined });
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
  return codes.size ? lines.map((l) => (l.code && codes.has(l.code.toLowerCase()) ? { ...l, share: l.charge, charge: 0, excluded: true } : l)) : lines;
}
