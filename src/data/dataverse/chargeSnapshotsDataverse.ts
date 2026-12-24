/**
 * Charge Per Unique Patient snapshots from Dataverse (read only).
 *
 *   ilc_chargeperuniquepatient         summary: ilc_datadate, ilc_contractorname, ilc_department, ilc_charge, ilc_uniquepatient
 *   ilc_chargeperuniquepatientdetails  details: + ilc_medicaldepartment, ilc_specialty, ilc_doctorkey, ilc_doctorname,
 *                                      ilc_serviceid, ilc_servicename
 * Generated services: src/generated/services/Ilc_chargeperuniquepatient*Service.ts
 * (pa app add data-source --connector dataverse --table <logical name>).
 *
 * DataDate is a "user local" date column, so the stored value can be midnight shifted by a time-zone offset.
 * Queries ask for a margin of 12 hours either side and normalizeDataDate() decides the date of each row.
 * The Charge Per Unique Patient column of the summary is ilc_chargeperuniquepatient1 (not read: the app divides
 * charge by patients itself so both tables are treated the same way).
 *
 * Both tables also have two lookups, filled by the newer loads:
 *   ilc_businessunit   the Business Unit table (read as _ilc_businessunit_value: the unit's id, the same id the app uses elsewhere)
 *   ilc_accountname    "Account Name": read as _ilc_accountname_value (its row id) and, when the service returns it with the row,
 *                      ilc_accountnamename (its name). The name is not put in $select: a lookup's name column is not a real column.
 * Contractor Name (text) stays; newer loads may leave it empty, then the account comes from the Account Name lookup.
 *
 * Added on 24 Dec:
 *   summary  ilc_patientnights (INP and ICU count patient-nights; it is 0 on OPD and ER rows)
 *   details  ilc_doctoruniquepatients, ilc_specialtyuniquepatients, ilc_doctorpatientnights, ilc_specialtypatientnights:
 *            the exact count of the whole doctor or specialty, repeated on each of its rows
 *   patients ilc_chargeperpatient (Charge Per Patient): one row per patient, read by the Patients screen only (loadPatients)
 */
import { Ilc_chargeperpatientsService } from "../../generated/services/Ilc_chargeperpatientsService";
import { Ilc_chargeperuniquepatientdetailsesService } from "../../generated/services/Ilc_chargeperuniquepatientdetailsesService";
import { Ilc_chargeperuniquepatientsService } from "../../generated/services/Ilc_chargeperuniquepatientsService";
import type { IGetAllOptions } from "../../generated/models/CommonModels";
import { normalizeDataDate } from "../../domain/engine/snapshots";
import type { PatientSnapshotRow, SnapshotDetailRow, SnapshotSummaryRow } from "../../domain/types";
import type { ChargeSnapshotRepository } from "../repositories";

interface Page<T> { success: boolean; data?: T[]; skipToken?: string; error?: { message?: string } }

/**
 * Runs one request again (twice at most, after 0.7 s and 1.4 s) when it fails: a slow or busy Dataverse often answers the second time.
 * A refusal for lack of permission is not repeated, it would only fail again.
 */
async function withRetry<T>(run: () => Promise<T>): Promise<T> {
  for (let n = 0; ; n++) {
    try { return await run(); } catch (e) {
      if (n >= 2 || /privilege|permission|access is denied/i.test(e instanceof Error ? e.message : String(e))) throw e;
      await new Promise((r) => setTimeout(r, 700 * (n + 1)));
    }
  }
}

/** Read every page of a query (Dataverse returns at most 5,000 rows per page). */
async function readAll<T>(what: string, get: (o: IGetAllOptions) => Promise<Page<T>>, options: IGetAllOptions): Promise<T[]> {
  const out: T[] = [];
  let skipToken: string | undefined;
  const t0 = performance.now();
  for (let page = 0; page < 200; page++) {
    const r = await withRetry(async () => {
      const x = await get({ ...options, maxPageSize: 5000, ...(skipToken ? { skipToken } : {}) });
      if (!x.success) throw new Error(`${what} could not be loaded from Dataverse: ${x.error?.message || "unknown error"}`);
      return x;
    });
    out.push(...(r.data || []));
    skipToken = r.skipToken;
    if (!skipToken) {
      // One line per read, so a slow screen can be traced to a slow read (browser console).
      console.info(`[ILC] ${what}: ${out.length} rows, ${page + 1} page${page ? "s" : ""}, ${((performance.now() - t0) / 1000).toFixed(1)} s`);
      return out;
    }
  }
  throw new Error(`${what}: too many pages. Check the date filter.`);
}

/** yyyy-mm-dd shifted by whole days. */
const addDays = (d: string, n: number) => new Date(Date.parse(d + "T00:00:00Z") + n * 864e5).toISOString().slice(0, 10);
/** Rows whose DataDate falls on `from`..`to` once normalised (±12 h around UTC midnight). */
const dateFilter = (from: string, to: string) => `statecode eq 0 and ilc_datadate ge ${addDays(from, -1)}T12:00:00Z and ilc_datadate lt ${to}T12:00:00Z`;
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0);
const opt = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
const text = (v: unknown) => (typeof v === "string" ? v : v == null ? "" : String(v));

export class DataverseChargeSnapshotRepository implements ChargeSnapshotRepository {
  readonly kind = "dataverse" as const;

  async loadSummary(from: string, to: string): Promise<SnapshotSummaryRow[]> {
    const rows = await readAll("Charge Per Unique Patient", (o) => Ilc_chargeperuniquepatientsService.getAll(o), {
      select: ["ilc_chargeperuniquepatientid", "ilc_datadate", "ilc_contractorname", "ilc_department", "ilc_charge", "ilc_uniquepatient", "ilc_patientnights", "createdon", "_ilc_businessunit_value", "_ilc_accountname_value"],
      filter: dateFilter(from, to),
    });
    const out: SnapshotSummaryRow[] = [];
    rows.forEach((r) => {
      const dataDate = normalizeDataDate(r.ilc_datadate);
      if (!dataDate || dataDate < from || dataDate > to) return;
      out.push({ id: r.ilc_chargeperuniquepatientid, dataDate, contractor: text(r.ilc_contractorname), department: text(r.ilc_department), charge: num(r.ilc_charge), uniquePatients: num(r.ilc_uniquepatient), patientNights: num(r.ilc_patientnights), createdOn: text(r.createdon), buId: text(r._ilc_businessunit_value), accountName: text(r.ilc_accountnamename), accountRef: text(r._ilc_accountname_value) });
    });
    return out;
  }

  async loadDetails(dataDate: string): Promise<SnapshotDetailRow[]> {
    const rows = await readAll("Charge Per Unique Patient Details", (o) => Ilc_chargeperuniquepatientdetailsesService.getAll(o), {
      select: ["ilc_chargeperuniquepatientdetailsid", "ilc_datadate", "ilc_contractorname", "ilc_medicaldepartment", "ilc_specialty", "ilc_doctorkey", "ilc_doctorname", "ilc_serviceid", "ilc_servicename", "ilc_charge", "ilc_uniquepatient", "ilc_doctoruniquepatients", "ilc_specialtyuniquepatients", "ilc_doctorpatientnights", "ilc_specialtypatientnights", "createdon", "_ilc_businessunit_value", "_ilc_accountname_value"],
      filter: dateFilter(dataDate, dataDate),
    });
    const out: SnapshotDetailRow[] = [];
    rows.forEach((r) => {
      const d = normalizeDataDate(r.ilc_datadate);
      if (d !== dataDate) return;
      out.push({
        id: r.ilc_chargeperuniquepatientdetailsid, dataDate: d, contractor: text(r.ilc_contractorname), medicalDepartment: text(r.ilc_medicaldepartment),
        specialty: text(r.ilc_specialty), doctorKey: r.ilc_doctorkey == null ? "" : String(r.ilc_doctorkey), doctorName: text(r.ilc_doctorname),
        serviceId: r.ilc_serviceid == null ? "" : String(r.ilc_serviceid), serviceName: text(r.ilc_servicename),
        charge: num(r.ilc_charge), uniquePatients: num(r.ilc_uniquepatient),
        // A missing count stays undefined (not 0): the drill-down then keeps "—" instead of showing a wrong 0.
        doctorPatients: opt(r.ilc_doctoruniquepatients), specialtyPatients: opt(r.ilc_specialtyuniquepatients),
        doctorNights: opt(r.ilc_doctorpatientnights), specialtyNights: opt(r.ilc_specialtypatientnights),
        createdOn: text(r.createdon),
        buId: text(r._ilc_businessunit_value), accountName: text(r.ilc_accountnamename), accountRef: text(r._ilc_accountname_value),
      });
    });
    return out;
  }

  /** Charge Per Patient of one DataDate (one row per patient and department). Read only; patient IDs, so Insurance Limit Control roles only. */
  async loadPatients(dataDate: string): Promise<PatientSnapshotRow[]> {
    const rows = await readAll("Charge Per Patient", (o) => Ilc_chargeperpatientsService.getAll(o), {
      select: ["ilc_chargeperpatientid", "ilc_datadate", "ilc_patientcode", "ilc_patientid", "ilc_department", "ilc_noofvisit", "ilc_patientnights", "ilc_totalcharge", "createdon", "_ilc_businessunit_value", "_ilc_account_value"],
      filter: dateFilter(dataDate, dataDate),
    });
    const out: PatientSnapshotRow[] = [];
    rows.forEach((r) => {
      const d = normalizeDataDate(r.ilc_datadate);
      if (d !== dataDate) return;
      out.push({
        id: r.ilc_chargeperpatientid, dataDate: d, patientCode: text(r.ilc_patientcode), patientId: r.ilc_patientid == null ? "" : String(r.ilc_patientid),
        department: text(r.ilc_department), visits: num(r.ilc_noofvisit), nights: num(r.ilc_patientnights), charge: num(r.ilc_totalcharge), createdOn: text(r.createdon),
        buId: text(r._ilc_businessunit_value), accountName: text(r.ilc_accountname), accountRef: text(r._ilc_account_value),
      });
    });
    return out;
  }
}
