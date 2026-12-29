/**
 * Saved targets (ilc_target): the Drill-down targets of the service lines, written once per data day so the flow
 * "ILC - Target alerts" can read them without the app being open.
 *
 *   ilc_generalsetting DataLoadedOn          written by the daily load flow (yyyy-mm-dd)
 *   ilc_generalsetting TargetsCalculatedFor  written here, last, after every target row is saved
 *   ilc_target                               one row per Level|Class|Specialty|Name (alternate key ilc_key)
 *
 * Only OPD & ER has targets today (the engine has none for INP and ICU), so only class OPDER is written.
 * All reads and writes of this feature are in this file.
 */
import { Ilc_generalsettingsService } from "../../generated/services/Ilc_generalsettingsService";
import { Ilc_targetsService } from "../../generated/services/Ilc_targetsService";
import type { Ilc_targetsBase } from "../../generated/models/Ilc_targetsModel";
import { exclude, inScope, targetRows } from "../../domain/engine/serviceLines";
import { ruleOn } from "../../domain/engine/limits";
import type { Setup } from "../../domain/types";
import { loadExclusions } from "./exclusionsDataverse";
import { loadPastMonth, loadServiceLines } from "./serviceLinesDataverse";
import { friendly, must, readAll } from "./common";

const LOADED = "DataLoadedOn", CALCULATED = "TargetsCalculatedFor";
const CLASS = "OPDER";
const DATE = /^\d{4}-\d{2}-\d{2}$/;

type Fields = Omit<Ilc_targetsBase, "ilc_targetid" | "ownerid" | "owneridtype" | "statecode">;

async function readSettings(): Promise<Map<string, { id: string; value: string }>> {
  const rows = await readAll("System settings", (o) => Ilc_generalsettingsService.getAll(o), {
    select: ["ilc_generalsettingid", "ilc_name", "ilc_value"],
    filter: `ilc_name eq '${LOADED}' or ilc_name eq '${CALCULATED}'`,
  });
  return new Map(rows.map((r) => [(r.ilc_name || "").trim(), { id: r.ilc_generalsettingid, value: (r.ilc_value || "").trim() }] as const));
}

/** The first and last day of the month `back` months before the month of `day` (yyyy-mm-dd). */
function monthRange(day: string, back: number) {
  const a = new Date(Date.UTC(+day.slice(0, 4), +day.slice(5, 7) - 1 - back, 1)), b = new Date(Date.UTC(a.getUTCFullYear(), a.getUTCMonth() + 1, 0));
  return { from: a.toISOString().slice(0, 10), to: b.toISOString().slice(0, 10) };
}

/** The OPD & ER limit rule in force on `day`: the selected account and unit first, else any account that has one. */
function limitOn(setup: Setup, day: string, accountId: string, buId: string) {
  const mine = ruleOn(setup, accountId, buId, "OPD_ER", day);
  if (mine) return mine;
  for (const a of setup.accounts) {
    const r = ruleOn(setup, a.id, buId, "OPD_ER", day);
    if (r) return r;
  }
  return null;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/**
 * Saves the targets of the month to date that ends on DataLoadedOn, when they are not saved for that day yet.
 * Never throws: a problem is written to the console and TargetsCalculatedFor stays as it was, so the next open tries again.
 */
export async function saveTargetsIfNeeded(setup: Setup, accountId: string, buId: string): Promise<void> {
  try {
    const settings = await readSettings();
    const day = settings.get(LOADED)?.value || "", done = settings.get(CALCULATED);
    if (!day || day === done?.value) return;
    if (!DATE.test(day)) throw new Error(`${LOADED} is "${day}", not a date like 2026-12-27.`);
    if (!done) throw new Error(`The System setting ${CALCULATED} is missing.`);
    const rule = limitOn(setup, day, accountId, buId);
    if (!rule) throw new Error(`No active OPD & ER limit rule on ${day}.`);

    // The same inputs as the Drill-down: this month to the day, the three months before, the exclusion codes of the account.
    const month = monthRange(day, 0);
    const [lines, past, codes] = await Promise.all([
      loadServiceLines(month.from, day, false),
      Promise.all([3, 2, 1].map((b) => { const r = monthRange(day, b); return loadPastMonth(r.from, r.to); })),
      loadExclusions(),
    ]);
    const excluded = new Set(codes.filter((x) => !x.deactivated && x.accountId === rule.accountId && x.group === "OPD_ER").map((x) => x.code.toLowerCase()));
    const rows = targetRows(exclude(inScope(lines, rule.accountId, buId), excluded), past.map((m) => inScope(m, rule.accountId, buId)).filter((m) => m.length).map((m) => exclude(m, excluded)), rule.limit);

    const saved = await readAll("Targets", (o) => Ilc_targetsService.getAll(o), { select: ["ilc_targetid", "ilc_key", "ilc_isactive"] });
    const byKey = new Map(saved.map((r) => [r.ilc_key, r] as const));
    const fresh = new Set<string>();
    const errors: string[] = [];

    for (const r of rows) {
      const key = [r.level, CLASS, r.spec, r.name].join("|").slice(0, 400);
      if (fresh.has(key)) continue;
      fresh.add(key);
      const fields: Fields = {
        ilc_key: key, ilc_level: r.level, ilc_class: CLASS, ilc_specialty: r.spec, ilc_targetname: r.name,
        ilc_patients: r.patients, ilc_charge: round2(r.charge),
        ilc_average: r.patients ? round2(r.charge / r.patients) : undefined,
        ilc_targetamount: r.share == null ? undefined : round2(r.share),
        ilc_targetperpatient: r.share == null || !r.patients ? undefined : round2(r.share / r.patients),
        ilc_abovetarget: r.share == null ? undefined : round2(r.charge - r.share),
        ilc_calculatedfor: day, ilc_isactive: true,
      };
      // A row without a target clears the old target figures.
      const clear = { ilc_average: null, ilc_targetamount: null, ilc_targetperpatient: null, ilc_abovetarget: null } as unknown as Partial<Fields>;
      const old = byKey.get(key);
      const res = old
        ? await Ilc_targetsService.update(old.ilc_targetid, { ...clear, ...Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== undefined)) })
        : await Ilc_targetsService.create(fields as Parameters<typeof Ilc_targetsService.create>[0]);
      // Two users at the same moment: the alternate key stops the second create. That row is saved by the other user.
      if (!res.success && !(!old && /duplicate|alternate key|0x80060892|already exists/i.test(res.error?.message || ""))) errors.push(`${key}: ${friendly(res.error?.message)}`);
    }
    for (const old of saved) {
      if (fresh.has(old.ilc_key) || old.ilc_isactive === false) continue;
      const res = await Ilc_targetsService.update(old.ilc_targetid, { ilc_isactive: false });
      if (!res.success) errors.push(`${old.ilc_key}: ${friendly(res.error?.message)}`);
    }
    if (errors.length) throw new Error(`${errors.length} target rows could not be saved. First: ${errors[0]}`);

    must(CALCULATED, await Ilc_generalsettingsService.update(done.id, { ilc_value: day }));
    console.info(`Targets saved for ${day}: ${fresh.size} rows.`);
  } catch (e) {
    console.error("Saving the targets failed:", e instanceof Error ? e.message : e);
  }
}
