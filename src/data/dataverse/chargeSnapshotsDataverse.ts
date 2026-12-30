/**
 * The summary tables (Charge Per Unique Patient, Charge Per Unique Patient Details, Charge Per Patient) are being removed
 * from Dataverse, so the app no longer reads them: the live figures come from the service lines (serviceLinesDataverse.ts).
 * This repository stays because its kind tells the app it is on live data; every read is empty.
 *
 * With no details there are no doctor numbers: a subscription or an action keeps the doctor by name.
 */
import type { PatientSnapshotRow, SnapshotDetailRow, SnapshotSummaryRow } from "../../domain/types";
import type { ChargeSnapshotRepository } from "../repositories";

export class DataverseChargeSnapshotRepository implements ChargeSnapshotRepository {
  readonly kind = "dataverse" as const;

  async loadSummary(_from: string, _to: string): Promise<SnapshotSummaryRow[]> {
    return [];
  }

  async loadDetails(_dataDate: string): Promise<SnapshotDetailRow[]> {
    return [];
  }

  async loadPatients(_dataDate: string): Promise<PatientSnapshotRow[]> {
    return [];
  }
}
