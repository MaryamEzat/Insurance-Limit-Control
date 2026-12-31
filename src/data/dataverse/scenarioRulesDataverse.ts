/**
 * Scenario rules (ilc_scenariorule): "specialties or doctors that are far above or below their target".
 * The flow "ILC - Run scenario rules" reads them and writes the alerts. The specialties or doctors a rule looks at are
 * the rows of ilc_scenarioruletarget (one per rule and ilc_target row; none = any).
 *
 * All reads and writes of the Scenario rules tab are in this file.
 */
import { getClient } from "@microsoft/power-apps/data";
import { dataSourcesInfo } from "../../../.power/schemas/appschemas/dataSourcesInfo";
import { Ilc_scenariorulesService } from "../../generated/services/Ilc_scenariorulesService";
import { Ilc_scenarioruletargetsService } from "../../generated/services/Ilc_scenarioruletargetsService";
import type { Ilc_scenarioruletargetsBase } from "../../generated/models/Ilc_scenarioruletargetsModel";
import { Ilc_targetsService } from "../../generated/services/Ilc_targetsService";
import type { Ilc_scenariorulesBase } from "../../generated/models/Ilc_scenariorulesModel";
import { asBase, bind, dateOnly, must, num, numOrNull, readAll, text, trunc, type Input } from "./common";

export type LookAt = "Specialty" | "Doctor";
export type Direction = "above" | "below";

export interface ScenarioRule {
  id: string;
  name: string;
  code: string;
  on: boolean;
  lookAt: LookAt;
  direction: Direction;
  /** Exactly one of pct / average is filled. */
  pct: number | null;
  average: number | null;
  minPatients: number;
  /** Id of the team that gets the alerts of the rule; empty when none is chosen. */
  sendTo: string;
  /** Id of the action type suggested for an action on the rule's alerts; empty when none is chosen. */
  actionTypeId: string;
  /** The chosen ilc_target rows (none = any), with the id of the link row of each. null: the links could not be read. */
  targets: { id: string; linkId: string; label: string }[] | null;
}

export interface TargetRow {
  id: string;
  key: string;
  name: string;
  specialty: string;
  patients: number;
  average: number;
  target: number;
  active: boolean;
  day: string;
}

const LIMIT_GROUP_OPD = 100000000;
const LOOK_AT: Record<LookAt, number> = { Specialty: 100000000, Doctor: 100000001 };
const DIRECTION: Record<Direction, number> = { above: 100000000, below: 100000001 };

export const targetLabel = (t: { name: string; specialty: string }, lookAt: LookAt) => (lookAt === "Doctor" ? `${t.name || "No doctor name"} — ${t.specialty}` : t.name);

async function readTargets(filter: string): Promise<TargetRow[]> {
  const rows = await readAll("Targets", (o) => Ilc_targetsService.getAll(o), {
    select: ["ilc_targetid", "ilc_key", "ilc_targetname", "ilc_specialty", "ilc_patients", "ilc_average", "ilc_plugintargetperpatient", "ilc_isactive", "ilc_calculatedfor"],
    filter,
  });
  return rows.map((r) => ({
    id: r.ilc_targetid, key: text(r.ilc_key), name: text(r.ilc_targetname), specialty: text(r.ilc_specialty), patients: num(r.ilc_patients),
    average: num(r.ilc_average), target: num(r.ilc_plugintargetperpatient), active: !!r.ilc_isactive, day: dateOnly(r.ilc_calculatedfor) || "",
  }));
}

/** Every OPD & ER target of one level (Active and Inactive), one per key, sorted by name. */
export async function loadTargets(lookAt: LookAt): Promise<TargetRow[]> {
  const rows = await readTargets(`ilc_level eq '${lookAt}' and ilc_class eq 'OPDER'`);
  return [...new Map(rows.map((r) => [r.key, r] as const)).values()].sort((a, b) => targetLabel(a, lookAt).localeCompare(targetLabel(b, lookAt)));
}

export async function loadScenarioRules(): Promise<ScenarioRule[]> {
  const rows = await readAll("Scenario rules", (o) => Ilc_scenariorulesService.getAll(o), {
    select: ["ilc_scenarioruleid", "ilc_name", "ilc_rulecode", "ilc_ison", "ilc_lookat", "ilc_direction", "ilc_targetpct", "ilc_averagefrom", "ilc_minpatients", "_ilc_sendtoteamid_value", "_ilc_actiontypeid_value"],
    filter: "statecode eq 0",
  });
  // The link rows of every rule, and the names of the targets they point to.
  let links: { rule: string; target: string; linkId: string }[] | null = null;
  let byId = new Map<string, TargetRow>();
  try {
    const found = await readAll("Rule targets", (o) => Ilc_scenarioruletargetsService.getAll(o), {
      select: ["ilc_scenarioruletargetid", "_ilc_scenarioruleid_value", "_ilc_targetid_value"],
      filter: "statecode eq 0",
    });
    links = found.map((l) => ({ rule: text(l._ilc_scenarioruleid_value), target: text(l._ilc_targetid_value), linkId: l.ilc_scenarioruletargetid }));
    if (links.length) byId = new Map((await readTargets("ilc_class eq 'OPDER'")).map((t) => [t.id, t] as const));
  } catch (e) {
    links = null;
    console.warn("Scenario rule targets could not be read", e);
  }
  const rules = rows.map((r): ScenarioRule => {
    const lookAt: LookAt = Number(r.ilc_lookat) === LOOK_AT.Doctor ? "Doctor" : "Specialty";
    const targets = links && links.filter((l) => l.rule === r.ilc_scenarioruleid)
      .map((l) => { const t = byId.get(l.target); return { id: l.target, linkId: l.linkId, label: t ? targetLabel(t, lookAt) : "Unknown target" }; })
      .sort((a, b) => a.label.localeCompare(b.label));
    return {
      id: r.ilc_scenarioruleid, name: text(r.ilc_name), code: text(r.ilc_rulecode), on: !!r.ilc_ison, lookAt,
      direction: Number(r.ilc_direction) === DIRECTION.below ? "below" : "above",
      pct: numOrNull(r.ilc_targetpct), average: numOrNull(r.ilc_averagefrom), minPatients: num(r.ilc_minpatients), sendTo: r._ilc_sendtoteamid_value || "", actionTypeId: r._ilc_actiontypeid_value || "", targets,
    };
  });
  return rules.sort((a, b) => (a.code || "~").localeCompare(b.code || "~") || a.name.localeCompare(b.name));
}

/** The same test the flow "ILC - Run scenario rules" makes, on the targets of `day`. `linked`: empty = any. */
export function matches(rows: TargetRow[], day: string, rule: Pick<ScenarioRule, "direction" | "pct" | "average" | "minPatients">, linked: Set<string>) {
  return rows
    .filter((r) => r.active && r.day === day && (!linked.size || linked.has(r.id)) && r.patients >= rule.minPatients && r.target > 0)
    .map((r) => ({ ...r, pct: (r.average / r.target - 1) * 100 }))
    .filter((r) => {
      if (rule.pct != null) return rule.direction === "above" ? r.pct >= rule.pct : r.pct <= -rule.pct;
      if (rule.average != null) return rule.direction === "above" ? r.average >= rule.average : r.average <= rule.average;
      return false;
    })
    .sort((a, b) => (rule.direction === "above" ? b.pct - a.pct : a.pct - b.pct));
}

/** Creates (no id) or updates a scenario rule row and returns its id. Its targets are written by saveRuleTargets. */
export async function saveScenarioRule(rule: Omit<ScenarioRule, "id" | "targets">, id?: string): Promise<string> {
  const fields: Input<Ilc_scenariorulesBase> = {
    ilc_name: rule.name, ilc_rulecode: rule.code || null, ilc_ison: rule.on, ilc_limitgroup: LIMIT_GROUP_OPD, ilc_lookat: LOOK_AT[rule.lookAt],
    ilc_direction: DIRECTION[rule.direction], ilc_targetpct: rule.pct, ilc_averagefrom: rule.average, ilc_minpatients: rule.minPatients,
    "ilc_SendToTeamId@odata.bind": rule.sendTo ? bind("ilc_teams", rule.sendTo) : null,
    "ilc_ActionTypeId@odata.bind": rule.actionTypeId ? bind("ilc_actiontypes", rule.actionTypeId) : null,
  };
  if (id) {
    must("Scenario rule", await Ilc_scenariorulesService.update(id, asBase<Ilc_scenariorulesBase>(fields)));
    return id;
  }
  // A new row: an empty lookup is not sent.
  if (!rule.sendTo) delete fields["ilc_SendToTeamId@odata.bind"];
  if (!rule.actionTypeId) delete fields["ilc_ActionTypeId@odata.bind"];
  return must("Scenario rule", await Ilc_scenariorulesService.create(asBase<Ilc_scenariorulesBase>(fields))).ilc_scenarioruleid;
}

export async function setScenarioRuleOn(id: string, on: boolean): Promise<void> {
  must("Scenario rule", await Ilc_scenariorulesService.update(id, asBase<Ilc_scenariorulesBase>({ ilc_ison: on })));
}

/**
 * Writes the link rows of a rule: one new row for each target in `add`, then deletes the rows in `remove`.
 * Throws at the first row that fails; the caller keeps the rule Off then, so it never runs as "any" by mistake.
 */
export async function saveRuleTargets(ruleId: string, ruleLabel: string, add: { id: string; key: string }[], remove: string[]): Promise<void> {
  for (const t of add) {
    must("Rule target", await Ilc_scenarioruletargetsService.create(asBase<Ilc_scenarioruletargetsBase>({
      ilc_name: trunc(`${ruleLabel} | ${t.key}`, 100),
      "ilc_ScenarioRuleId@odata.bind": bind("ilc_scenariorules", ruleId),
      "ilc_TargetId@odata.bind": bind("ilc_targets", t.id),
    })));
  }
  // The generated delete drops the result, so a failure would pass unnoticed: the client is called directly.
  for (const linkId of remove) must("Rule target", await getClient(dataSourcesInfo).deleteRecordAsync("ilc_scenarioruletargets", linkId));
}
