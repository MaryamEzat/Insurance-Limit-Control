/**
 * Saved targets (ilc_target), read only. The server plugin ILC.TargetPlugin calculates and writes them once per data
 * day; the app never calculates or writes a target.
 *
 *   ilc_generalsetting TargetsCalculatedFor  the day of the saved targets (yyyy-mm-dd), written by the plugin last
 *   ilc_target                               one row per Level|Class|Specialty|Name (alternate key ilc_key)
 *
 * Only OPD & ER has targets (class OPDER), both departments together.
 */
import { Ilc_generalsettingsService } from "../../generated/services/Ilc_generalsettingsService";
import { Ilc_targetsService } from "../../generated/services/Ilc_targetsService";
import { dateOnly, must, numOrNull, readAll, text } from "./common";

const CLASS = "OPDER";

/** The key of a target row, the same one the plugin makes. Dataverse compares keys without case. */
const targetKey = (level: string, spec: string, name: string) => [level, CLASS, spec, name].join("|").slice(0, 400).toLowerCase();

export interface PluginTargets {
  /** The day the targets were calculated for, or "". */
  day: string;
  /** The target in SAR (ilc_plugintarget) of a department, specialty or doctor; null when it has none. */
  amount: (level: "Department" | "Specialty" | "Doctor", spec: string, name: string) => number | null;
  /** How many rows of that day have a target. */
  count: number;
}

/** The day the targets were last calculated for (System setting TargetsCalculatedFor), or "". */
export async function targetsDay(): Promise<string> {
  const r = await Ilc_generalsettingsService.getAll({ select: ["ilc_value"], filter: "ilc_name eq 'TargetsCalculatedFor'" });
  return text(must("System settings", r)?.[0]?.ilc_value).trim();
}

export async function loadPluginTargets(): Promise<PluginTargets> {
  const [day, rows] = await Promise.all([
    targetsDay(),
    readAll("Targets", (o) => Ilc_targetsService.getAll(o), { select: ["ilc_targetid", "ilc_key", "ilc_plugintarget", "ilc_calculatedfor"], filter: `ilc_class eq '${CLASS}' and ilc_isactive eq true and ilc_plugintarget ne null` }),
  ]);
  const byKey = new Map<string, number>();
  for (const r of rows) {
    const v = numOrNull(r.ilc_plugintarget);
    // A row of another day is left out: its target does not belong to this day's charge.
    if (v != null && dateOnly(r.ilc_calculatedfor) === day) byKey.set(r.ilc_key.toLowerCase(), v);
  }
  return { day, count: byKey.size, amount: (level, spec, name) => byKey.get(targetKey(level, spec, name)) ?? null };
}
