/**
 * Calculation checks for the confirmed business rules. Run: npm run test:calc
 * Exits with code 1 if any check fails.
 */
import { generateDemoFeed } from "../src/data/mock/generator";
import { createMockRepositories } from "../src/data/mock/mockRepositories";
import { SCENARIOS } from "../src/data/mock/scenarios";
import { MOCK_BUSINESS_UNITS } from "../src/data/mock/seedSetup";
import { STATUS_LABEL, summaryTypeAt } from "../src/domain/constants";
import { teachingInpIcu, teachingOpdEr } from "../src/data/mock/teaching";
import { isTeam, teamOptions } from "../src/domain/teams";
import { insurancePeople, operationalAlerts, peopleFor, subscriptionsFor } from "../src/domain/engine/alerts";
import { scheduledMessages } from "../src/domain/engine/summaries";
import { MOCK_PEOPLE, MOCK_TEAMS } from "../src/data/mock/seedSetup";
import { mkRule } from "../src/data/mock/seedSetup";
import { filterLines, totals } from "../src/domain/engine/drill";
import { recipientChanges, recipientEdits } from "../src/data/dataverse/recipientDiff";
import { evaluate, overlap, ruleOnDay, calculateInpAverage, calculateIcuAverage, calculateOpdErAverage } from "../src/domain/engine/limits";
import { buildCodeRegistryForTest, validateDotcareCode, unmappedCheck } from "./testHelpers";
import { unitResolver } from "../src/domain/engine/mapping";
import { buildReadModel, ruleKey, staySummaries } from "../src/domain/engine/readModel";
import { assess, mix, planningModel, stockBySpecialty } from "../src/domain/engine/recovery";
import { simulateExecution } from "../src/domain/engine/execution";
import { ALERT_LABEL, DOCTOR_LEVEL_ROLES, GROUP_LABEL } from "../src/domain/constants";
import { ILC_ROLE_NAMES, roleFromDataverseRoles } from "../src/domain/securityRoles";
import { permsFor } from "../src/domain/permissions";
import { ACTION_LEVEL } from "../src/data/dataverse/choices";
import { buildSnapshotModel, detailCut, detailTotals, detailValues, filterDetails, latestLoad, normalizeDataDate, resolveDetails, roundingTolerance, snapshotDateOn, SOURCE_BU } from "../src/domain/engine/snapshots";
import { createTestSnapshots, TEST_SNAPSHOT_GAP_DAY, TEST_SNAPSHOT_STALE_DAY } from "../src/data/mock/testSnapshots";
import { snapshotSetup } from "../src/data/mock/mockRepositories";
import { DIM, iso } from "../src/domain/calendar";

let failed = 0;
const check = (name: string, ok: boolean, detail = "") => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? "  — " + detail : ""}`);
  if (!ok) failed++;
};
const near = (a: number | null | undefined, b: number, eps = 0.005) => a != null && Math.abs(a - b) < eps;

/* ---------- Pure formulas ---------- */
check("OPD+ER average = charges ÷ unique patients", near(calculateOpdErAverage(12000, 10), 1200));
check("Data model 17 Dec example: OPD & ER 1,586,245 ÷ 1,635 = 970.18", near(calculateOpdErAverage(1586245, 1635), 970.18, 0.005));
{
  // Data model 17 Dec, answer 1: a charge without a unit counts in the unit where the patient slept that night.
  const night = (id: string, unitCode: string, day: number) => ({ id, visitId: "V1", patientId: "P1", accountCode: "A", buCode: "B", unitCode, day });
  const unitOf = unitResolver([night("N1", "INP-W1", 3), night("N2", "ICU-01", 4), night("N3", "ICU-01", 5)]);
  check("Unit fallback: the unit on the charge line wins", unitOf({ unitCode: "INP-W2", visitId: "V1", day: 4 }) === "INP-W2");
  check("Unit fallback: no unit → night stay of the same visit and day", unitOf({ unitCode: "", visitId: "V1", day: 3 }) === "INP-W1" && unitOf({ unitCode: "", visitId: "V1", day: 4 }) === "ICU-01");
  check("Unit fallback: discharge day → unit of the last night", unitOf({ unitCode: "", visitId: "V1", day: 6 }) === "ICU-01");
  check("Unit fallback: no night that day, not the discharge day → no unit (left out)", unitOf({ unitCode: "", visitId: "V1", day: 8 }) === "" && unitOf({ unitCode: "", visitId: "V9", day: 3 }) === "");
}
check("INP average example: 10,000 ÷ 4 nights = 2,500", near(calculateInpAverage(10000, 4), 2500));
check("ICU average example: 1,020,000 ÷ 150 nights = 6,800", near(calculateIcuAverage(1020000, 150), 6800));

/* ---------- Dataverse security roles → app role and permissions ---------- */
{
  const A = ILC_ROLE_NAMES.admin, U = ILC_ROLE_NAMES.analyst, V = ILC_ROLE_NAMES.viewer;
  check("Roles: exact names", A === "Insurance Limit Control - Admin" && U === "Insurance Limit Control - User" && V === "Insurance Limit Control - View Only");
  check("Roles: Admin + User → Admin", roleFromDataverseRoles([U, A]) === "admin");
  check("Roles: User + View Only → User", roleFromDataverseRoles([V, U]) === "analyst");
  check("Roles: View Only alone → View only", roleFromDataverseRoles([V, "Basic User"]) === "viewer");
  check("Roles: no Insurance Limit Control role → none", roleFromDataverseRoles(["System Administrator", "Basic User"]) === "none" && roleFromDataverseRoles([]) === "none");
  check("Roles: similar names do not match", roleFromDataverseRoles(["Insurance Limit Control - Admins", "Insurance Limit Control Admin", "ILC - Admin"]) === "none");
  check("Roles: spaces and case tolerated", roleFromDataverseRoles(["  insurance limit control -  view only "]) === "viewer");
  check("Action type levels: Specialty, Doctor, Diagnosis and Service map to their Dataverse choice and back", (["spec", "doc", "dx", "svc"] as const).every((f) => { const c = ACTION_LEVEL.code(f); return c != null && ACTION_LEVEL.value(c) === f; }) && ACTION_LEVEL.code("svc") === 100000004);
  const pa = permsFor("admin"), pu = permsFor("analyst"), pv = permsFor("viewer"), pn = permsFor("none");
  const settings = ["rules", "subscriptions", "settings", "activity", "mapping"];
  check("Perms Admin: Monitor + Settings, every change", ["overview", "status", "drill", "alerts", ...settings].every((x) => pa.screens.includes(x as never)) && pa.editSetup && pa.ack && pa.createAction);
  check("Perms User: Monitor, acknowledge and actions, no Settings", ["overview", "status", "drill", "alerts"].every((x) => pu.screens.includes(x as never)) && !settings.some((x) => pu.screens.includes(x as never)) && !pu.editSetup && pu.ack && pu.createAction);
  check("Perms View only: Monitor read only, doctor rows", ["overview", "status", "drill", "alerts"].every((x) => pv.screens.includes(x as never)) && !settings.some((x) => pv.screens.includes(x as never)) && !pv.editSetup && !pv.ack && !pv.createAction && !pv.teams.length && !pv.editPlan && !pv.approvePlan && !pv.closeMonth && !pv.doneTasks && !pv.requestNextMonth && !pv.flex && pv.cuts.includes("doc"));
  check("Perms View only: later-phase screens never", permsFor("viewer", true).screens.length === 4);
  check("Perms none: nothing", pn.screens.length === 0 && permsFor("none", true).screens.length === 0 && !pn.editSetup && !pn.ack && !pn.createAction && pn.tabs.length === 0);
  check("Perms: unknown role id is nothing", permsFor("someone").screens.length === 0 && !permsFor("someone").ack);
}

/* ---------- T1: OPD & ER shared limit ---------- */
{
  const { feed, setup } = teachingOpdEr();
  const rm = buildReadModel(feed, setup);
  const x = rm.idx.get(ruleKey("acc-bupa", "bu-ahj", "OPD_ER"))!;
  const r = ruleOnDay(setup, "acc-bupa", "bu-ahj", "OPD_ER", 5)!;
  const m = evaluate(x, r, 5);
  const t = totals(filterLines(x, {}, 5), r.limit);
  const p001 = x.lines.filter((l) => l.patientId === "P-001");
  check("T1: P-001 has OPD exam, follow-up and ER lines", new Set(p001.map((l) => l.vt)).size === 3);
  check("T1: P-001 counted once (15 unique patients, 17 visits)", m.N === 15 && t.visits === 17, `N=${m.N}, visits=${t.visits}`);
  check("T1: patients seen in both OPD and ER = 1", t.bothOpdEr === 1, `both=${t.bothOpdEr}`);
  const charge = feed.lines.filter((l) => l.accountCode === "ACC-BUPA").reduce((a, l) => a + l.amount, 0);
  check("T1: Bupa average = all OPD+ER charges ÷ unique patients", near(m.avg, charge / 15), `avg=${m.avg?.toFixed(2)}`);
  check("T1: Bupa above its 1,000 limit (Over limit)", m.status === "red", m.status);
  const tw = evaluate(rm.idx.get(ruleKey("acc-tawn", "bu-ahj", "OPD_ER")), ruleOnDay(setup, "acc-tawn", "bu-ahj", "OPD_ER", 5)!, 5);
  check("T1: Tawuniya below its 1,100 limit (Green)", tw.status === "green", `avg=${tw.avg?.toFixed(2)} status=${tw.status}`);
}

/* ---------- T2: INP and ICU, patient-nights ---------- */
{
  const { feed, setup } = teachingInpIcu();
  const rm = buildReadModel(feed, setup);
  const inp = rm.idx.get(ruleKey("acc-bupa", "bu-ahj", "INP"))!, icu = rm.idx.get(ruleKey("acc-bupa", "bu-ahj", "ICU"))!;
  const mi = evaluate(inp, ruleOnDay(setup, "acc-bupa", "bu-ahj", "INP", 10)!, 10);
  const mc = evaluate(icu, ruleOnDay(setup, "acc-bupa", "bu-ahj", "ICU", 10)!, 10);
  const pa = staySummaries(inp, 10).find((s) => s.patientId === "P-A")!;
  check("T2: P-A 10,000 over 4 nights = 2,500 per night", pa.nights === 4 && pa.charge === 10000 && near(pa.charge / pa.nights, 2500));
  check("T2: INP = 34,000 ÷ 9 patient-nights, below 5,000 (Green)", mi.N === 9 && mi.C === 34000 && mi.status === "green", `N=${mi.N} C=${mi.C} avg=${mi.avg?.toFixed(2)}`);
  check("T2: ICU = 1,020,000 ÷ 150 patient-nights = 6,800, above 6,500 (Over limit)", mc.N === 150 && mc.C === 1020000 && near(mc.avg, 6800) && mc.status === "red", `N=${mc.N} C=${mc.C}`);
  const mi12 = evaluate(inp, ruleOnDay(setup, "acc-bupa", "bu-ahj", "INP", 12)!, 12), mc12 = evaluate(icu, ruleOnDay(setup, "acc-bupa", "bu-ahj", "ICU", 12)!, 12);
  check("T2: P-D's INP nights count in INP only (unit on the line)", mi12.N === 11 && mi12.C === 38000 && mc12.N === 150 && mc12.C === 1020000);
}

/* ---------- Demo: Dotcare mapping ---------- */
{
  const feed = generateDemoFeed();
  const setup = createMockRepositories(SCENARIOS[0]);
  setup.setup.load().then(async (s) => {
    const reg = buildCodeRegistryForTest(s);
    const dup = validateDotcareCode("ACC-BUPA", "Account", reg, null);
    check("Mapping: duplicate Dotcare code is rejected", dup.errors.length > 0 && !!dup.duplicateOf, dup.errors[0]);
    const dupCross = validateDotcareCode("OPD", "Care unit", reg, null);
    check("Mapping: code used by another type is rejected (global uniqueness)", dupCross.errors.length > 0);
    const space = validateDotcareCode("ICU-03 ", "Care unit", reg, null);
    check("Mapping: code is never trimmed (trailing space rejected)", space.errors.length > 0);
    const fresh = validateDotcareCode("ICU-03", "Care unit", reg, null);
    check("Mapping: new code accepted", fresh.errors.length === 0);
    const um = unmappedCheck(feed, s, 17);
    const disabled = unmappedCheck(feed, { ...s, accounts: s.accounts.map(a => a.dotcareCode === "ACC-BUPA" ? { ...a, active: false } : a) }, 17);
    check("Disabled account codes surface in daily validation", disabled.codes.some(u => u.code === "ACC-BUPA"));
    const codes = um.codes.map((c) => c.codeType + ":" + c.code);
    check("Unmapped check day 17 includes CARD-OPD-17 and ICU-03", codes.includes("Care unit:CARD-OPD-17") && codes.includes("Care unit:ICU-03"), codes.join(", "));

    /* ---------- Demo: calibration table ---------- */
    const rm = buildReadModel(feed, s);
    const name = (id: string) => s.accounts.find((a) => a.id === id)?.name;
    for (const day of [17, 31]) {
      console.log(`\nDay ${day}`);
      s.rules.filter((r) => r.to === "").forEach((r) => {
        const m = evaluate(rm.idx.get(ruleKey(r.accountId, r.buId, r.group)), r, day);
        console.log(`  ${(name(r.accountId) + " " + r.buId + " " + GROUP_LABEL[r.group]).padEnd(28)} N=${String(m.N).padStart(6)} avg=${(m.avg ?? 0).toFixed(1).padStart(8)} util=${((m.util ?? 0) * 100).toFixed(1).padStart(6)}% ${m.status.padEnd(6)} proj=${m.projStatus.padEnd(6)} projUtil=${((m.proj?.util ?? 0) * 100).toFixed(1)}%`);
      });
    }
    const x = rm.idx.get(ruleKey("acc-bupa", "bu-ahj", "OPD_ER"))!;
    const both = totals(filterLines(x, {}, 17), 1000).bothOpdEr;
    check("Demo: some patients visit both OPD and ER (counted once)", both > 0, `${both} patients`);
    check("Demo: P-20001 counted once in Bupa AHJ OPD & ER", Object.keys(x.first).filter((u) => u === "P-20001").length === 1 && x.lines.filter((l) => l.patientId === "P-20001").length === 5);
    const inp = rm.idx.get(ruleKey("acc-bupa", "bu-ahj", "INP"))!;
    const p2 = staySummaries(inp, 31).find((q) => q.patientId === "P-20002")!;
    check("Demo: P-20002 INP 10,000 over 4 nights", p2.nights === 4 && p2.charge === 10000, `${p2.nights} nights, ${p2.charge}`);
    const al = operationalAlerts(s, MOCK_BUSINESS_UNITS, (k) => rm.idx.get(k), 17);
    const types = new Set(al.map((a) => a.type));
    check("Demo: all four alert types occur by day 17", types.size === 4, [...types].map((t) => ALERT_LABEL[t]).join(", "));

    /* ---------- Alert subscriptions (Phase 1 changes B4b) ---------- */
    const eo = al.find((a) => a.type === "expectedOverLimit")!, ew = al.find((a) => a.type === "expectedWarning")!, ro = al.find((a) => a.type === "overLimit")!;
    const to = (a: typeof eo) => subscriptionsFor(s.subscriptions, a).map((q) => q.id).sort().join(",");
    // Send when is ONE alert type per subscription: a subscription gets exactly the alerts of its own type.
    check("Subscriptions: Send when is a single type, and a summary has none", s.subscriptions.every((q) => (q.type === "instant" ? q.sendWhen !== "" : q.sendWhen === "")));
    check("Subscriptions: Over limit (SB-04) gets Over limit", to(ro).includes("SB-04"), to(ro));
    check("Subscriptions: Over limit (SB-04) does not get Expected over limit or Expected warning", !to(eo).includes("SB-04") && !to(ew).includes("SB-04"), to(eo) + " / " + to(ew));
    check("Subscriptions: Expected over limit goes to SB-09 only among the type-specific ones", to(eo).includes("SB-09") && !to(eo).includes("SB-08"), to(eo));
    check("Subscriptions: Expected warning goes to SB-08", to(ew).includes("SB-08"), to(ew));
    check("Subscriptions: BU-scoped subscription only gets its BU", subscriptionsFor(s.subscriptions, { ...eo, buId: "bu-2" }).every((q) => q.id !== "SB-02"));
    check("Subscriptions: summaries never receive alerts", al.every((a) => subscriptionsFor(s.subscriptions, a).every((q) => q.type === "instant")));
    const doc = { ...s.subscriptions[0], people: MOCK_PEOPLE.map((q) => q.id) };
    check("Doctor level: only Insurance team and OPD Coordinators receive it", peopleFor(doc, MOCK_PEOPLE, true).every((q) => q.role === "admin" || q.role === "analyst" || q.role === "coord") && peopleFor(doc, MOCK_PEOPLE, false).length === MOCK_PEOPLE.length);
    const sm = scheduledMessages({ setup: s, bus: MOCK_BUSINESS_UNITS, people: MOCK_PEOPLE, indexOf: (k) => rm.idx.get(k), alerts: al, actions: [], acks: {}, unmappedFirstSeen: [], accountName: (q) => q, buName: (q) => q }, 17);
    check("Summaries: one Start-of-day and one End-of-day message per day (messages, not alerts)", sm.activity.length === 34 && sm.activity.every((q) => q.event === "Message sent"), String(sm.activity.length));
    check("Summaries and alerts use the agreed words", sm.contents.every((q) => !/\b(Green|Amber|Red|Utilization|Headroom|Ceiling)\b/.test(q.lines.join(" "))) && al.every((a) => !/\b(Green|Amber|Red|Utilization)\b/.test(a.trigger)));
    check("Status words: Within limit / Warning / Over limit", STATUS_LABEL.green === "Within limit" && STATUS_LABEL.amber === "Warning" && STATUS_LABEL.red === "Over limit");

    /* ---------- Subscription recipients: three-way compare (opened / chosen / stored) ---------- */
    {
      const U1 = "11111111-1111-1111-1111-111111111111", U2 = "22222222-2222-2222-2222-222222222222", U3 = "33333333-3333-3333-3333-333333333333", U4 = "44444444-4444-4444-4444-444444444444";
      const row = (id: string, user: string) => ({ id, user });
      const ids = (r: { id: string }[]) => r.map((x) => x.id).join();
      const stored = [row("R1", U1), row("R2", U2)];

      const none = recipientChanges([U1, U2], [U1, U2], stored);
      check("Recipients: the same people change nothing", none.add.length === 0 && none.remove.length === 0);
      const mix = recipientChanges([U1, U2], [U2, U3], stored);
      check("Recipients: one row for the person added, the removed person's row deleted, the other left alone", mix.add.join() === U3 && ids(mix.remove) === "R1", JSON.stringify(mix));
      check("Recipients: a new subscription gets one row per person, a person chosen twice once", recipientChanges([], [U1, U1.toUpperCase(), U2], []).add.length === 2);
      check("Recipients: ids match without regard to case", recipientChanges([U1], [U1.toUpperCase()], [row("R1", U1.toUpperCase())]).add.length === 0 && recipientChanges([U1.toUpperCase()], [U1], [row("R1", U1)]).remove.length === 0);
      const wipe = recipientChanges([U1, U2], [], stored);
      check("Recipients: removing everyone deletes the rows of the people who were there at open", ids(wipe.remove) === "R1,R2" && wipe.add.length === 0);

      // Someone else changed the stored rows while the form was open.
      const added = recipientChanges([U1, U2], [U1], [...stored, row("R3", U4)]);
      check("Recipients: a person someone else added meanwhile keeps their row", ids(added.remove) === "R2" && added.add.length === 0, JSON.stringify(added));
      const addedWipe = recipientChanges([U1, U2], [], [...stored, row("R3", U4)]);
      check("Recipients: removing everyone still leaves the row someone else added", ids(addedWipe.remove) === "R1,R2");
      const already = recipientChanges([U1], [U1, U3], [row("R1", U1), row("R9", U3)]);
      check("Recipients: a person the admin added who is already stored is not created again", already.add.length === 0 && already.remove.length === 0);
      const dropped = recipientChanges([U1, U2], [U1, U2], [row("R1", U1)]);
      check("Recipients: a row someone else deleted is not put back", dropped.add.length === 0 && dropped.remove.length === 0);
      const alreadyGone = recipientChanges([U1, U2], [U1], [row("R1", U1)]);
      check("Recipients: a row the admin removed that is already gone needs no delete", alreadyGone.add.length === 0 && alreadyGone.remove.length === 0);
      const edits = recipientEdits([U1, U2], [U2, U3]);
      check("Recipients: the admin's own changes are the people added and the people removed", edits.added.join() === U3 && edits.removed.join() === U1);
      check("Recipients: without changes there is nothing to read", recipientEdits([U1, U2], [U2, U1]).added.length === 0 && recipientEdits([U1, U2], [U2, U1]).removed.length === 0);
    }

    /* ---------- Teams: rows of the Team table, matched by code ---------- */
    {
      const ids = (people = MOCK_PEOPLE) => insurancePeople(people).map((q) => q.id).join();
      check("Alerts go to the Insurance team: the Admin and User roles", ids() === "u-admin,u-ins1,u-ins2");
      check("Alerts go to the Insurance team: a disabled person is never included", ids([{ id: "a", name: "A", role: "admin", inactive: true }, { id: "b", name: "B", role: "analyst" }]) === "b");
      check("Alerts go to doctor-level roles only", insurancePeople(MOCK_PEOPLE).every((q) => DOCTOR_LEVEL_ROLES.includes(q.role)));
      const renamed = MOCK_TEAMS.map((t) => ({ ...t, name: "Renamed " + t.name }));
      const mine = (role: string) => renamed.filter((t) => isTeam(renamed, t.id, permsFor(role).teams)).map((t) => t.code).join();
      check("Roles find their teams by code after a rename", mine("analyst") === "INSURANCE" && mine("coord:bu-ahj") === "OPD-COORD-BU,OPD-COORD" && mine("cc") === "CONTACT-CENTER" && mine("viewer") === "");
      const off = MOCK_TEAMS.map((t) => (t.code === "MANAGEMENT" ? { ...t, active: false } : t)), id = off.find((t) => !t.active)!.id;
      check("A team picker lists active teams by name, and the current one when inactive", !teamOptions(off).some(([x]) => x === id) && teamOptions(off, id).some(([x, n]) => x === id && n === "Management (inactive)") && teamOptions(off)[0][1] === "Contact Center lead");
    }

    /* ---------- Rule for all business units ---------- */
    const s2 = { ...s, rules: [mkRule(90, "acc-bupa", "All", "INP", 4000), mkRule(91, "acc-bupa", "bu-ahj", "INP", 5000)] };
    check("All-BU rule applies where no BU rule exists", ruleOnDay(s2, "acc-bupa", "bu-2", "INP", 17)?.id === "LR-90");
    check("A BU rule wins over an All-BU rule", ruleOnDay(s2, "acc-bupa", "bu-ahj", "INP", 17)?.id === "LR-91");
    // An ALL rule means any business unit, so it may not run alongside a rule for one business unit (same account, group, dates).
    const ovl = (x: ReturnType<typeof mkRule>, ...others: ReturnType<typeof mkRule>[]) => overlap({ ...s, rules: others }, x);
    check("Overlap: ALL and a specific BU overlap", !!ovl(mkRule(92, "acc-bupa", "All", "INP", 1), mkRule(93, "acc-bupa", "bu-ahj", "INP", 1)) && !!ovl(mkRule(92, "acc-bupa", "bu-ahj", "INP", 1), mkRule(93, "acc-bupa", "All", "INP", 1)));
    check("Overlap: two different specific BUs do not", !ovl(mkRule(92, "acc-bupa", "bu-ahj", "INP", 1), mkRule(93, "acc-bupa", "bu-2", "INP", 1)));
    check("Overlap: another group, another account or other dates do not", !ovl(mkRule(92, "acc-bupa", "All", "INP", 1), mkRule(93, "acc-bupa", "All", "ICU", 1)) && !ovl(mkRule(92, "acc-bupa", "All", "INP", 1), mkRule(93, "acc-x", "All", "INP", 1)) && !ovl(mkRule(92, "acc-bupa", "All", "INP", 1, { to: "2026-12-10" }), mkRule(93, "acc-bupa", "All", "INP", 1, { from: "2026-12-11" })));
    check("Daily summary: a send time before 12:00 is start-of-day, from 12:00 end-of-day", summaryTypeAt("07:30") === "startOfDay" && summaryTypeAt("11:59") === "startOfDay" && summaryTypeAt("12:00") === "endOfDay" && summaryTypeAt("20:00") === "endOfDay");

    /* ---------- Recovery planning on Bupa AHJ ---------- */
    const r = ruleOnDay(s, "acc-bupa", "bu-ahj", "OPD_ER", 17)!;
    const ev = evaluate(x, r, 17);
    const specs = [...new Set(x.lines.map((l) => l.specialty))].sort();
    const pm = planningModel(x, r, 17, ev, 35, specs);
    const pros = await setup.planning.loadProspects(x.key, specs);
    const stock = stockBySpecialty(pros, new Uint8Array(pros.length), -1);
    const t = mix(pm, stock, 25, 1);
    const z = assess(pm, t, stock, 25, 5, 400);
    console.log(`\nPlanning Bupa AHJ day 17: gap=${pm.gap.toFixed(0)} plan=${pm.plan.map((p) => p.name + ":" + p.n).join(", ")} balanced n=${z.n} remaining=${z.remaining.toFixed(0)} prob=${(z.prob * 100).toFixed(1)}% cost=${z.cost}`);
    check("Planning: forecast gap is positive for the Over limit rule", pm.gap > 0);
    const ex = simulateExecution([{ no: 1, day: 17, by: "test", targets: t, gap: pm.gap, forecastCharge: pm.forecastC, suggested: 0, count: z.n, price: 5, rate: 25, gross: z.gross, segment: -1,
      specs: Object.fromEntries(pm.options.map((o) => [o.name, { net: o.net, slotRate: o.capacity / pm.left, avg: o.avg }])) }], pros, 31);
    console.log(`Execution to day 31: attendees=${ex.attendees.length} committed left=${JSON.stringify(ex.committed)}`);
    check("Execution: attendees never exceed approved targets", ex.attendees.length <= z.n);

    /* ---------- SQL snapshots (Charge Per Unique Patient) ---------- */
    {
      check("DataDate: plain date kept", normalizeDataDate("2026-12-16") === "2026-12-16");
      check("DataDate: KSA midnight (21:00Z the day before) → intended date", normalizeDataDate("2026-12-15T21:00:00Z") === "2026-12-16");
      check("DataDate: UTC midnight kept", normalizeDataDate("2026-12-16T00:00:00Z") === "2026-12-16");
      check("DataDate: empty or invalid → null", normalizeDataDate("") === null && normalizeDataDate("not a date") === null);

      const snapRepo = createTestSnapshots(feed, s, ["Bupa"]);
      const summary = await snapRepo.loadSummary(iso(1), iso(DIM));
      const sset = snapshotSetup();
      const { model, info } = buildSnapshotModel(summary, sset);
      check("Snapshots: the older copy of the reloaded day is ignored", info.duplicates === 1, `${info.duplicates}`);
      check("Snapshot setup: Bupa is the only account, with rules for Bupa only", sset.accounts.map((a) => a.name).join() === "Bupa" && sset.rules.every((r) => r.accountId === "acc-bupa"));
      check("Snapshots test copy: only Bupa rows", summary.every((r) => r.contractor === "Bupa") && summary.length > 0);
      check("Snapshots: no snapshot on the gap day", !info.snapshotDays.includes(TEST_SNAPSHOT_GAP_DAY) && info.maxDay === feed.maxDay, `max ${info.maxDay}`);
      check("Snapshots: every contractor and department mapped", info.unmapped.length === 0 && info.unsupported.length === 0, JSON.stringify(info.unmapped.map((u) => u.code)));
      check("Snapshots: data date for the gap day = the day before", snapshotDateOn(info, TEST_SNAPSHOT_GAP_DAY) === iso(TEST_SNAPSHOT_GAP_DAY - 1));

      // Independent count from the patient-level lines: Bupa OPD & ER, all business units together.
      const bupaLines = [...rm.idx.values()].filter((x) => x.accountId === "acc-bupa" && x.group === "OPD_ER").flatMap((x) => x.lines.filter((l) => !l.plan));
      const truth = (d: number) => {
        const ls = bupaLines.filter((l) => l.day <= d);
        return { N: new Set(ls.filter((l) => l.status === "active").map((l) => l.patientId)).size, C: ls.reduce((a, l) => a + l.amount, 0) };
      };
      const bx = model.idx.get(ruleKey("acc-bupa", SOURCE_BU.id, "OPD_ER"));
      const brule = ruleOnDay(sset, "acc-bupa", SOURCE_BU.id, "OPD_ER", 17)!;
      check("Snapshots: Bupa OPD & ER rule found for All business units", !!bx && !!brule);
      let bad: string[] = [];
      info.snapshotDays.forEach((d) => {
        const e = evaluate(bx, brule, d), t = truth(d);
        if (e.N !== t.N || Math.abs(e.C - t.C) > 0.01) bad.push(`day ${d}: ${e.N}/${e.C.toFixed(0)} vs ${t.N}/${t.C.toFixed(0)}`);
      });
      check("Snapshots: N and C equal the patient-level distinct count on every snapshot day", bad.length === 0, bad.slice(0, 3).join("; "));
      const st = evaluate(bx, brule, TEST_SNAPSHOT_STALE_DAY), stT = truth(TEST_SNAPSHOT_STALE_DAY);
      check("Snapshots: the reloaded day uses the latest load, not the older half copy", st.N === stT.N && near(st.C, stT.C, 0.01));
      const g0 = evaluate(bx, brule, TEST_SNAPSHOT_GAP_DAY - 1), g1 = evaluate(bx, brule, TEST_SNAPSHOT_GAP_DAY), g2 = evaluate(bx, brule, TEST_SNAPSHOT_GAP_DAY + 1);
      check("Snapshots: gap day lies between its neighbours (whole patients)", g1.N >= g0.N && g1.N <= g2.N && Number.isInteger(g1.N) && g1.C >= g0.C - 0.01 && g1.C <= g2.C + 0.01,
        `${g0.N}→${g1.N}→${g2.N}`);
      check("Snapshots: daily patient steps are whole numbers", bx!.newN.every((n) => Number.isInteger(n)));

      // Details: charges add up to the summary; averages only for a single source row.
      const det = await snapRepo.loadDetails(iso(17));
      const resolved = resolveDetails(det, sset);
      const bl = resolved.lines.filter((l) => l.accountId === "acc-bupa" && l.group === "OPD_ER");
      const dt = detailTotals(bl), e17 = evaluate(bx, brule, 17);
      check("Details: Bupa charges add up to the summary charge", Math.abs(dt.charge - e17.C) < 0.01, `${dt.charge.toFixed(0)} vs ${e17.C.toFixed(0)}`);
      check("Details: OPD + ER split adds up", Math.abs(dt.byVt.E + dt.byVt.R - dt.charge) < 0.01 && dt.byVt.R > 0 && dt.byVt.E > 0);
      check("Details: nothing unmapped", resolved.unmapped.length === 0, resolved.unmapped.map((u) => u.code).join(", "));
      check("Details: no snapshot on the gap day → no detail rows", (await snapRepo.loadDetails(iso(TEST_SNAPSHOT_GAP_DAY))).length === 0);
      const bySpec = detailCut(bl, "spec", brule.limit);
      check("Details: specialty cut charges sum to the total", Math.abs(bySpec.reduce((a, r) => a + r.charge, 0) - dt.charge) < 0.01);
      check("Details: multi-row groups give no average or status", bySpec.filter((r) => r.rows > 1).every((r) => !r.exact && r.avg === null && r.contribution === null));
      const bySvc = detailCut(filterDetails(bl, { spec: bySpec[0].v, doc: detailValues(filterDetails(bl, { spec: bySpec[0].v }), "doc")[0] }), "svc", brule.limit);
      const one = bySvc.find((r) => r.exact && r.n > 0);
      check("Details: single-row group average = charge ÷ unique patients", !!one && near(one.avg, one.charge / one.n) && near(one.contribution, one.charge - brule.limit * one.n, 0.01));

      // Details are not unique on their values (seen in the real data): keep such rows; drop only an older load.
      const twin = (id: string, charge: number, createdOn: string) => ({ ...det[0], id, charge, createdOn });
      const loads = latestLoad([twin("a", 136, "2026-12-18T01:46:00Z"), twin("b", 340, "2026-12-18T01:47:00Z"), twin("old", 999, "2026-12-17T22:00:00Z")]);
      check("Details: rows with the same values in one load are all kept", loads.kept.map((r) => r.id).sort().join(",") === "a,b" && loads.duplicates === 1, loads.kept.map((r) => r.id).join(","));
      check("Details: rounding tolerance is half a unit per row", roundingTolerance(2971) === 1485.5 && roundingTolerance(0) === 1);

      /* ---- Business unit and Account Name lookups ---- */
      const row = (o: { d: number; bu?: string; contractor?: string; accountName?: string; n: number; c: number; at: string }) =>
        ({ id: `${o.bu || "x"}-${o.d}-${o.at}`, dataDate: iso(o.d), contractor: o.contractor ?? "Bupa", accountName: o.accountName, buId: o.bu, department: "OPD & ER", charge: o.c, uniquePatients: o.n, createdOn: o.at });
      const T = (h: number) => `2026-12-19T${String(h).padStart(2, "0")}:00:00Z`;
      const rows = [
        row({ d: 15, n: 80, c: 900, at: T(1) }),                                              // an older load with no unit
        row({ d: 16, bu: "bu-A", n: 100, c: 1000, at: T(2) }),
        row({ d: 17, bu: "bu-A", n: 999, c: 9999, at: T(3) }),                                // an older copy of A on 17: replaced
        row({ d: 17, bu: "bu-A", n: 150, c: 1800, at: T(9) }),
        row({ d: 17, bu: "bu-B", contractor: "", accountName: "bupa", n: 50, c: 600, at: T(4) }),  // account only from the lookup, other letter case
        row({ d: 18, bu: "bu-B", contractor: "", accountName: "BUPA", n: 70, c: 900, at: T(5) }),
      ];
      const bm = buildSnapshotModel(rows, sset);
      const at = (k: string, d: number) => { const x = bm.model.idx.get(k); return x ? evaluate(x, brule, d) : null; };
      const kA = ruleKey("acc-bupa", "bu-A", "OPD_ER"), kB = ruleKey("acc-bupa", "bu-B", "OPD_ER"), kAll = ruleKey("acc-bupa", SOURCE_BU.id, "OPD_ER");
      check("Business unit: the units of the rows are listed", bm.info.buIds.join() === "bu-A,bu-B", bm.info.buIds.join());
      check("Business unit: a later load of the same unit and day replaces the older copy", bm.info.duplicates === 1 && at(kA, 17)!.N === 150 && near(at(kA, 17)!.C, 1800, 0.01));
      check("Business unit: each unit has its own series", !!at(kA, 16) && at(kA, 16)!.N === 100 && !!at(kB, 17) && at(kB, 17)!.N === 50 && near(at(kB, 18)!.C, 900, 0.01));
      check("Account Name: a row with no Contractor Name is matched by the lookup name, any letter case", bm.info.unmapped.length === 0 && at(kB, 18)!.N === 70, JSON.stringify(bm.info.unmapped.map((u) => u.code)));
      check("All hospitals: the units added together, a unit not loaded on a day keeps its last figures",
        at(kAll, 16)!.N === 100 && at(kAll, 17)!.N === 200 && near(at(kAll, 17)!.C, 2400, 0.01) && at(kAll, 18)!.N === 220 && near(at(kAll, 18)!.C, 2700, 0.01),
        [16, 17, 18].map((d) => `${at(kAll, d)!.N}/${at(kAll, d)!.C.toFixed(0)}`).join(" "));
      check("All hospitals: rows without a unit count only before the first unit row", at(kAll, 15)!.N === 80 && near(at(kAll, 15)!.C, 900, 0.01) && at(kAll, 16)!.N === 100);
      const legacy = buildSnapshotModel([row({ d: 16, n: 100, c: 1000, at: T(1) }), row({ d: 17, n: 150, c: 1500, at: T(2) })], sset);
      check("All hospitals: rows with no unit at all behave as before (one series, no unit series)", legacy.info.buIds.length === 0 && !!legacy.model.idx.get(kAll) && !legacy.model.idx.get(kA) && evaluate(legacy.model.idx.get(kAll)!, brule, 17).N === 150);
      const empty = buildSnapshotModel([row({ d: 17, contractor: "", n: 1, c: 1, at: T(1) })], sset);
      check("Account Name: a row with neither a Contractor Name nor an account is unmapped, not counted", empty.info.unmapped.length === 1 && empty.info.unmapped[0].code === "(empty)" && empty.model.idx.size === 0);

      // The Account Name lookup carries the id of the account record (Account table): that id is matched first.
      const refRow = (ref: string) => ({ ...row({ d: 17, bu: "bu-A", contractor: "", n: 5, c: 50, at: T(1) }), accountRef: ref });
      const byRef = buildSnapshotModel([refRow("acc-bupa")], sset);
      check("Account Name: the record id of the lookup resolves the account", byRef.info.unmapped.length === 0 && byRef.model.idx.size > 0);
      const otherRef = buildSnapshotModel([refRow("11111111-2222-3333-4444-555555555555")], sset);
      check("Account Name: a record that is not a loaded account is unmapped and shown by a short id",
        otherRef.info.unmapped.length === 1 && otherRef.info.unmapped[0].code === "Account 11111111" && otherRef.model.idx.size === 0, JSON.stringify(otherRef.info.unmapped.map((u) => u.code)));
      const noCode = { ...sset, accounts: sset.accounts.map((a) => (a.id === "acc-bupa" ? { ...a, name: "bupa", dotcareCode: "" } : a)) };
      const byText = buildSnapshotModel([row({ d: 17, bu: "bu-A", contractor: "Bupa", n: 5, c: 50, at: T(1) })], noCode);
      check("Contractor text: an account with no code is matched by its name, any letter case", byText.info.unmapped.length === 0 && byText.model.idx.size > 0, JSON.stringify(byText.info.unmapped.map((u) => u.code)));

      const base = det[0];
      const drow = (id: string, bu: string | undefined, createdOn: string, extra: Record<string, unknown> = {}) => ({ ...base, id, buId: bu, createdOn, ...extra });
      const dl = latestLoad([drow("a1", "bu-A", T(1)), drow("a2", "bu-A", T(9)), drow("b1", "bu-B", T(1)), drow("n1", undefined, T(1))]);
      check("Details: a load is one DataDate and business unit, so another unit's load is not replaced", dl.kept.map((r) => r.id).sort().join() === "a2,b1,n1" && dl.duplicates === 1, dl.kept.map((r) => r.id).join());
      const dr = resolveDetails([drow("p", "bu-A", T(1)), drow("q", "bu-B", T(1), { contractor: "", accountName: "bupa" }), drow("r", "bu-B", T(1), { contractor: "", accountName: "" })], sset);
      check("Details: lines carry their business unit; the Account Name lookup resolves the account; an empty one is unmapped",
        dr.lines.map((l) => l.bu + ":" + l.accountId).sort().join() === "bu-A:acc-bupa,bu-B:acc-bupa" && dr.unmapped.length === 1 && dr.unmapped[0].code === "(empty)", JSON.stringify(dr.unmapped.map((u) => u.code)));

      // Unmapped contractor and a night-unit department are reported, not counted.
      const extra = [
        { ...summary[0], id: "X1", contractor: "Unknown Insurer", createdOn: "2026-12-30T10:00:00Z" },
        { ...summary[0], id: "X2", department: "ICU", createdOn: "2026-12-30T10:00:00Z" },
      ];
      const sset2 = snapshotSetup();
      sset2.departmentMappings = sset2.departmentMappings.concat([{ id: "DM-ICU", name: "ICU", dotcareCode: "ICU", limitGroup: "ICU", active: true }]);
      const m2 = buildSnapshotModel(summary.concat(extra), sset2).info;
      check("Snapshots: unmapped contractor is listed", m2.unmapped.some((u) => u.codeType === "Account" && u.code === "Unknown Insurer"));
      check("Snapshots: patient-night groups are left out and reported", m2.unsupported.some((u) => u.group === "ICU" && u.rows === 1));
    }

    console.log(failed ? `\n${failed} check(s) failed` : "\nAll checks passed");
    process.exit(failed ? 1 : 0);
  });
}
