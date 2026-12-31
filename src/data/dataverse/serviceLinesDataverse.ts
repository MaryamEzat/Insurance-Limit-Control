/**
 * Service lines from Dataverse (ilc_serviceline, read only) of a range of days.
 * Only the columns the Drill-down needs are read: no insurance card, diagnosis or contract details.
 */
import { Ilc_servicelinesService } from "../../generated/services/Ilc_servicelinesService";
import { retryRead } from "./common";
import { withMonthBefore, type InpatientLine } from "../../domain/engine/serviceLines";

const nextDay = (d: string) => new Date(Date.parse(d + "T00:00:00Z") + 864e5).toISOString().slice(0, 10);

/** A range is read in parts of this many days, several at a time: one long chain of pages is much slower. */
const PART_DAYS = 4, AT_ONCE = 10;
let running = 0;
const waiting: (() => void)[] = [];
async function limited<T>(job: () => Promise<T>): Promise<T> {
  if (running >= AT_ONCE) await new Promise<void>((go) => waiting.push(go));
  else running++;
  try { return await job(); } finally { const next = waiting.shift(); if (next) next(); else running--; }
}

/**
 * How much is read. Finished months are large (about 50,000 lines each), so they are read with less:
 *   full     every line, with specialty, doctor and service (the month on the screens)
 *   figures  what the forecast counts: no names, and no Inpatient line that changes neither the charge nor a night
 *   stays    Inpatient only: the Accommodation and package lines
 */
type Read = "full" | "figures" | "stays";
const STAYS = "ilc_servicename eq 'Accommodation' or ilc_productclassification eq 'Packages' or startswith(ilc_productcode,'PK')";

/** `from` and `to` are yyyy-mm-dd, both included. `inpatient`: the Inpatient lines, else Outpatient and ER. */
export async function loadServiceLines(from: string, to: string, inpatient: boolean, read: Read = "full"): Promise<InpatientLine[]> {
  const parts: [string, string][] = [];
  for (let a = from; a <= to; ) {
    let b = a;
    for (let i = 1; i < PART_DAYS && b < to; i++) b = nextDay(b);
    parts.push([a, b]);
    a = nextDay(b);
  }
  const rows = await Promise.all(parts.map(([a, b]) => limited(() => loadPart(a, b, inpatient, read))));
  return rows.flat();
}

async function loadPart(from: string, to: string, inpatient: boolean, read: Read): Promise<InpatientLine[]> {
  const out: InpatientLine[] = [];
  const type = inpatient ? "ilc_visitclassification eq 'Inpatient'" : "(ilc_visitclassification eq 'Outpatient' or ilc_visitclassification eq 'ER')";
  const only = !inpatient || read === "full" ? "" : read === "stays" ? ` and (${STAYS})` : ` and (ilc_companyshare ne 0 or ${STAYS})`;
  let skipToken: string | undefined;
  do {
    const at = skipToken, r = await retryRead(() => Ilc_servicelinesService.getAll({
      select: ["ilc_servicelineid", "ilc_patientcode", "ilc_visitclassification", "ilc_companyshare", "ilc_productcode", "ilc_servicedate", "_ilc_account_value", "_ilc_businessunit_value",
        ...(read === "full" ? ["ilc_mainvisit", "ilc_visitdoctor", "ilc_serviceid"] : []), ...(read === "full" || inpatient ? ["ilc_servicename", "ilc_roomclass", "ilc_visitid"] : []),
        ...(inpatient ? ["ilc_productclassification", "ilc_unitprice"] : []), ...(inpatient && read === "full" ? ["ilc_admitteddoctor"] : [])],
      filter: `statecode eq 0 and ${type}${only} and ilc_servicedate ge ${from}T00:00:00Z and ilc_servicedate lt ${nextDay(to)}T00:00:00Z`,
      maxPageSize: 5000,
      ...(at ? { skipToken: at } : {}),
    }));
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
      cls: (x.ilc_productclassification || "").trim(),
      price: x.ilc_unitprice == null ? null : Number(x.ilc_unitprice),
      visit: x.ilc_visitid == null ? "" : String(x.ilc_visitid),
    }));
    skipToken = r.skipToken;
  } while (skipToken);
  return out;
}

/** The newest service date up to `upTo` (yyyy-mm-dd) and the business unit of that line, or null when there are no lines. */
export async function newestServiceDate(upTo: string): Promise<{ date: string; buId: string } | null> {
  const r = await retryRead(() => Ilc_servicelinesService.getAll({ select: ["ilc_servicedate", "_ilc_businessunit_value"], filter: `statecode eq 0 and ilc_servicedate lt ${nextDay(upTo)}T00:00:00Z`, orderBy: ["ilc_servicedate desc"], top: 1 }));
  if (!r.success) throw new Error(r.error?.message || "unknown error");
  const d = r.data?.[0]?.ilc_servicedate;
  return d ? { date: d.slice(0, 10), buId: (r.data![0]._ilc_businessunit_value || "").toLowerCase() } : null;
}

/**
 * All lines of a month, read once when the app loads: Outpatient and ER first (the app opens on them), and Inpatient
 * behind them (with the month before, for the stays that started there).
 */
export function loadAllLines(from: string, to: string): { opd: Promise<InpatientLine[]>; inp: Promise<InpatientLine[]> } {
  const lastBefore = new Date(Date.parse(from + "T00:00:00Z") - 864e5).toISOString().slice(0, 10);
  // The parts wait in one queue, so the order here is the order they are read in.
  const opd = loadServiceLines(from, to, false), month = loadServiceLines(from, to, true), before = loadServiceLines(lastBefore.slice(0, 8) + "01", lastBefore, true, "stays");
  return { opd, inp: Promise.all([month, before]).then(([lines, old]) => withMonthBefore(lines, old)) };
}

const pastMonths = new Map<string, Promise<InpatientLine[]>>();

/** The OPD and ER lines of a finished month (for the forecast), read once while the app is open (reload the app to read them again). */
export function loadPastMonth(from: string, to: string): Promise<InpatientLine[]> {
  let p = pastMonths.get(from);
  if (!p) {
    p = loadServiceLines(from, to, false, "figures");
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
    p = loadServiceLines(from, to, true, "figures");
    pastInpatient.set(from, p);
    p.catch(() => pastInpatient.delete(from));
  }
  return p;
}
