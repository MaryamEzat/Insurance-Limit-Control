/**
 * Service lines from Dataverse (ilc_serviceline, read only) of a range of days.
 * Only the columns the Drill-down needs are read: no insurance card, diagnosis or contract details.
 */
import { Ilc_servicelinesService } from "../../generated/services/Ilc_servicelinesService";
import type { InpatientLine } from "../../domain/engine/serviceLines";

const nextDay = (d: string) => new Date(Date.parse(d + "T00:00:00Z") + 864e5).toISOString().slice(0, 10);

/** A range is read in parts of this many days, several at a time: one long chain of pages is much slower. */
const PART_DAYS = 4, AT_ONCE = 6;
let running = 0;
const waiting: (() => void)[] = [];
async function limited<T>(job: () => Promise<T>): Promise<T> {
  if (running >= AT_ONCE) await new Promise<void>((go) => waiting.push(go));
  else running++;
  try { return await job(); } finally { const next = waiting.shift(); if (next) next(); else running--; }
}

/** `from` and `to` are yyyy-mm-dd, both included. `inpatient`: the Inpatient lines, else Outpatient and ER. */
export async function loadServiceLines(from: string, to: string, inpatient: boolean, forTargets = false): Promise<InpatientLine[]> {
  const parts: [string, string][] = [];
  for (let a = from; a <= to; ) {
    let b = a;
    for (let i = 1; i < PART_DAYS && b < to; i++) b = nextDay(b);
    parts.push([a, b]);
    a = nextDay(b);
  }
  const rows = await Promise.all(parts.map(([a, b]) => limited(() => loadPart(a, b, inpatient, forTargets))));
  return rows.flat();
}

async function loadPart(from: string, to: string, inpatient: boolean, forTargets = false): Promise<InpatientLine[]> {
  const out: InpatientLine[] = [];
  const type = inpatient ? "ilc_visitclassification eq 'Inpatient'" : "(ilc_visitclassification eq 'Outpatient' or ilc_visitclassification eq 'ER')";
  let skipToken: string | undefined;
  do {
    const r = await Ilc_servicelinesService.getAll({
      // The past OPD and ER months feed the targets and the forecast, which need no service or room (the date they need).
      select: ["ilc_servicelineid", "ilc_patientcode", "ilc_visitclassification", "ilc_mainvisit", "ilc_visitdoctor", "ilc_companyshare", "ilc_productcode", "ilc_servicedate", "_ilc_account_value", "_ilc_businessunit_value", ...(forTargets && !inpatient ? [] : ["ilc_servicename", "ilc_serviceid", "ilc_roomclass", "ilc_visitid"]), ...(inpatient ? ["ilc_admitteddoctor"] : [])],
      filter: `statecode eq 0 and ${type} and ilc_servicedate ge ${from}T00:00:00Z and ilc_servicedate lt ${nextDay(to)}T00:00:00Z`,
      maxPageSize: 5000,
      ...(skipToken ? { skipToken } : {}),
    });
    if (!r.success) throw new Error(r.error?.message || "unknown error");
    (r.data || []).forEach((x) => out.push({
      patient: x.ilc_patientcode || "",
      er: x.ilc_visitclassification === "ER",
      spec: (x.ilc_mainvisit || "").trim(),
      // Many Inpatient lines have no visit doctor: the admitting doctor stands in.
      doc: (x.ilc_visitdoctor || "").trim() || (inpatient ? (x.ilc_admitteddoctor || "").trim() : ""),
      svc: (x.ilc_servicename || "").trim(),
      svcId: (x.ilc_serviceid || "").trim(),
      code: (x.ilc_productcode || "").trim(),
      charge: Number(x.ilc_companyshare) || 0,
      at: x.ilc_servicedate || "",
      account: (x._ilc_account_value || "").toLowerCase(),
      bu: (x._ilc_businessunit_value || "").toLowerCase(),
      room: x.ilc_roomclass || "",
      visit: x.ilc_visitid == null ? "" : String(x.ilc_visitid),
    }));
    skipToken = r.skipToken;
  } while (skipToken);
  return out;
}

/** The newest service date up to `upTo` (yyyy-mm-dd) and the business unit of that line, or null when there are no lines. */
export async function newestServiceDate(upTo: string): Promise<{ date: string; buId: string } | null> {
  const r = await Ilc_servicelinesService.getAll({ select: ["ilc_servicedate", "_ilc_businessunit_value"], filter: `statecode eq 0 and ilc_servicedate lt ${nextDay(upTo)}T00:00:00Z`, orderBy: ["ilc_servicedate desc"], top: 1 });
  if (!r.success) throw new Error(r.error?.message || "unknown error");
  const d = r.data?.[0]?.ilc_servicedate;
  return d ? { date: d.slice(0, 10), buId: (r.data![0]._ilc_businessunit_value || "").toLowerCase() } : null;
}

/** All lines of a range of days: Outpatient and ER, and Inpatient. Read once when the app loads. */
export async function loadAllLines(from: string, to: string): Promise<{ opd: InpatientLine[]; inp: InpatientLine[] }> {
  const [opd, inp] = await Promise.all([loadServiceLines(from, to, false), loadServiceLines(from, to, true)]);
  return { opd, inp };
}

const pastMonths = new Map<string, Promise<InpatientLine[]>>();

/** The OPD and ER lines of a finished month, read once while the app is open (reload the app to read them again). */
export function loadPastMonth(from: string, to: string): Promise<InpatientLine[]> {
  let p = pastMonths.get(from);
  if (!p) {
    p = loadServiceLines(from, to, false, true);
    pastMonths.set(from, p);
    p.catch(() => pastMonths.delete(from));
  }
  return p;
}

const pastInpatient = new Map<string, Promise<InpatientLine[]>>();

/** The Inpatient lines of a finished month (for the forecast), read once while the app is open. */
export function loadPastInpatientMonth(from: string, to: string): Promise<InpatientLine[]> {
  let p = pastInpatient.get(from);
  if (!p) {
    p = loadServiceLines(from, to, true, true);
    pastInpatient.set(from, p);
    p.catch(() => pastInpatient.delete(from));
  }
  return p;
}
