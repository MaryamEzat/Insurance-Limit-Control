/**
 * Exclusion codes (ilc_exclusioncode): service or medication codes that are not in the limit.
 * A code counts while it is not deactivated; it has no dates, so it applies to every month.
 */
import { Ilc_exclusioncodesService } from "../../generated/services/Ilc_exclusioncodesService";
import { retryRead } from "./common";

export type ExclusionGroup = "OPD_ER" | "INP_ICU";
export interface ExclusionCode { id: string; name: string; code: string; category: string; accountId: string; group: ExclusionGroup; deactivated: boolean; addedBy?: string; addedOn?: string }

const CHOICE = { OPD_ER: 100000000, INP_ICU: 100000001 } as const;

export async function loadExclusions(): Promise<ExclusionCode[]> {
  const out: ExclusionCode[] = [];
  let skipToken: string | undefined;
  do {
    const at = skipToken, r = await retryRead(() => Ilc_exclusioncodesService.getAll({
      select: ["ilc_exclusioncodeid", "ilc_name", "ilc_code", "ilc_category", "_ilc_accountid_value", "ilc_limitgroup", "ilc_deactivate", "_createdby_value", "createdon"],
      filter: "statecode eq 0", orderBy: ["ilc_name"], maxPageSize: 5000,
      ...(at ? { skipToken: at } : {}),
    }));
    if (!r.success) throw new Error(r.error?.message || "unknown error");
    (r.data || []).forEach((x) => out.push({
      id: x.ilc_exclusioncodeid, name: x.ilc_name || "", code: (x.ilc_code || "").trim(), category: x.ilc_category || "",
      accountId: x._ilc_accountid_value || "", group: Number(x.ilc_limitgroup) === CHOICE.INP_ICU ? "INP_ICU" : "OPD_ER", deactivated: !!x.ilc_deactivate, addedBy: x._createdby_value || "", addedOn: (x.createdon || "").slice(0, 10),
    }));
    skipToken = r.skipToken;
  } while (skipToken);
  return out;
}

export async function saveExclusion(e: Omit<ExclusionCode, "id"> & { id?: string }): Promise<void> {
  const row = {
    ilc_name: e.name, ilc_code: e.code, ilc_category: e.category, "ilc_accountid@odata.bind": `/cr301_accounts(${e.accountId})`,
    ilc_limitgroup: CHOICE[e.group], ilc_deactivate: e.deactivated,
  };
  const r = e.id ? await Ilc_exclusioncodesService.update(e.id, row) : await Ilc_exclusioncodesService.create(row as Parameters<typeof Ilc_exclusioncodesService.create>[0]);
  if (!r.success) throw new Error(r.error?.message || "unknown error");
}
