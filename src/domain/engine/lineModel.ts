/**
 * The service lines (ilc_serviceline) as rule indexes, so Limit status, the cards and the forecast use the same
 * formulas as the patient-level data: the figures come from the lines, not from the SQL summary.
 *
 *   OPD & ER  one line = one charge line, counting unit = patient (a patient in OPD and ER counts once).
 *   INP, ICU  split by splitInpatient: a night is one patient on one date with a paid Accommodation line, in the unit
 *             of that line. Every charge counts in its unit; only a line on a night counts that night.
 *
 * The lines have no account or business unit: they are given to the account and unit that is looked at.
 * Exclusions are applied before (the line keeps its patient, with charge 0).
 */
import type { LimitGroup, NightStay } from "../types";
import { isoToDay } from "../calendar";
import { finishIndex, ruleKey, type ResolvedLine, type RuleIndex } from "./readModel";
import { splitInpatient, type InpatientLine, type ServiceLine } from "./serviceLines";

export interface LineSet {
  /** Outpatient and ER lines of the month, exclusions applied. */
  opd: InpatientLine[];
  /** Inpatient lines of the month, exclusions applied. */
  inp: InpatientLine[];
}

const dayOf = (l: InpatientLine) => isoToDay(l.at.slice(0, 10));

/** The rule index of one limit group, built from the lines. */
export function lineIndex(set: LineSet, accountId: string, buId: string, group: LimitGroup): RuleIndex {
  const key = ruleKey(accountId, buId, group);
  const base = { key, accountId, buId, group, lines: [] as ResolvedLine[], first: {}, newN: [], dayN: [], charge: [], newC: [], retC: [], newNB: [], newCB: [], retCB: [], nights: [] as NightStay[], fromLines: true };
  const line = (l: ServiceLine & { at?: string }, i: number, extra: Partial<ResolvedLine>): ResolvedLine => ({
    id: String(i), visitId: "", patientId: l.patient, day: l.at ? isoToDay(l.at.slice(0, 10)) : 0, accountCode: "", buCode: "", unitCode: "",
    specialty: l.spec, doctor: l.doc, diagnosis: "", service: l.svc, amount: l.charge, status: "active",
    vt: "E", u: l.patient, group, plan: false, ...extra,
  });
  if (group === "OPD_ER") {
    const lines = set.opd.filter((l) => l.patient).map((l, i) => line(l, i, { vt: l.er ? "R" : "E", unitCode: l.er ? "ER" : "OPD" }));
    return finishIndex({ ...base, closed: false, lines });
  }
  const unit = splitInpatient(set.inp)[group === "ICU" ? "ICU" : "INP"];
  const nights = new Map<string, NightStay>();
  const lines = unit.lines.map((l, i) => {
    const day = dayOf(l as InpatientLine);
    if (l.night && !nights.has(l.night)) nights.set(l.night, { id: l.night, visitId: "", patientId: l.patient, accountCode: "", buCode: "", unitCode: group, day });
    // A charge on a day without a night in this unit still counts as charge, but is no counting unit ("credit" is
    // the status the engine adds as charge only).
    return line(l, i, { vt: group === "ICU" ? "C" : "I", unitCode: group, u: l.night ? l.patient + "@" + day : "", status: l.night ? "active" : "credit" });
  });
  return finishIndex({ ...base, closed: true, lines, nights: [...nights.values()] });
}

/** The newest day of the lines, yyyy-mm-dd, or null. */
export function newestLineDay(set: LineSet): string | null {
  let max = "";
  for (const l of set.opd) if (l.at > max) max = l.at;
  for (const l of set.inp) if (l.at > max) max = l.at;
  return max ? max.slice(0, 10) : null;
}
