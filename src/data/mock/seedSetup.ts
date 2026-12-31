/**
 * Stand-in Setup. Every code and limit below is an ILLUSTRATIVE mock value, not a production code
 * or a confirmed contract term. Limits must come from configuration once the tables exist.
 */
import { pad } from "../../domain/calendar";
import { TEAM_CODE } from "../../domain/teams";
import type { AlertSubscription, BusinessUnit, LimitGroup, LimitRule, Person, Setup, Team } from "../../domain/types";

/** Mock rows standing in for the Dataverse `ilc_team` table. */
export const MOCK_TEAMS: Team[] = ([
  [TEAM_CODE.insurance, "Insurance team"], [TEAM_CODE.coordinatorsOfBu, "OPD Coordinators of the BU"], [TEAM_CODE.coordinators, "OPD Coordinators"], [TEAM_CODE.contactCenter, "Contact Center lead"],
  [TEAM_CODE.crm, "CRM Campaign Manager"], [TEAM_CODE.management, "Management"],
] as const).map(([code, name], i) => ({ id: "TM-" + pad(i + 1), name, code, active: true, teamsChatId: "", legacy: 100000000 + i }));
const teamId = (code: string) => MOCK_TEAMS.find((t) => t.code === code)!.id;

/** Mock rows standing in for the existing Dataverse `businessunit` table. */
export const MOCK_BUSINESS_UNITS: BusinessUnit[] = [
  { id: "bu-ahj", name: "AHJ", active: true },
  { id: "bu-2", name: "BU 2 (mock)", active: true },
];


/** Mock people directory standing in for Dataverse system users and their security roles. Names are illustrative. */
export const MOCK_PEOPLE: Person[] = [
  { id: "u-admin", name: "Insurance Admin (test)", role: "admin" },
  { id: "u-ins1", name: "Insurance Analyst A", role: "analyst" },
  { id: "u-ins2", name: "Insurance Analyst B", role: "analyst" },
  { id: "u-coord-ahj", name: "OPD Coordinator AHJ", role: "coord", buId: "bu-ahj" },
  { id: "u-coord-bu2", name: "OPD Coordinator BU 2", role: "coord", buId: "bu-2" },
  { id: "u-mgmt", name: "Management Viewer", role: "mgmt" },
  { id: "u-cc", name: "Contact Center Lead", role: "cc" },
];

export const SPECIALTIES = ["Cardiology", "Dermatology", "ENT", "Orthopedics", "Internal Medicine", "Pediatrics", "Neurology", "Urology"];
export const OPD_UNIT: Record<string, string> = {
  Cardiology: "OPD-CARD", Dermatology: "OPD-DERM", ENT: "OPD-ENT", Orthopedics: "OPD-ORTH",
  "Internal Medicine": "OPD-IM", Pediatrics: "OPD-PED", Neurology: "OPD-NEU", Urology: "OPD-URO", Ophthalmology: "OPD-OPH",
};

export function mkRule(n: number, accountId: string, buId: string, group: LimitGroup, limit: number, o: Partial<LimitRule> = {}): LimitRule {
  return { id: "LR-" + pad(n), accountId, buId, group, limit, amber: 95, red: 100, min: 50, rush: 130, from: "2026-12-01", to: "", status: "Active", ...o };
}

export function baseSetup(): Setup {
  const units: [string, string, LimitGroup][] = [
    ...Object.entries(OPD_UNIT).map(([s, c]) => [c, `${s} clinic`, "OPD_ER"] as [string, string, LimitGroup]),
    ["ER-01", "Emergency", "OPD_ER"],
    ["INP-W1", "Ward 1", "INP"], ["INP-W2", "Ward 2", "INP"], ["INP-W3", "Ward 3", "INP"],
    ["ICU-01", "ICU 1", "ICU"], ["ICU-02", "ICU 2", "ICU"],
  ];
  const sub = (n: number, o: Partial<AlertSubscription>): AlertSubscription =>
    ({ id: "SB-" + pad(n), type: "instant", accountId: "All", buId: "All", group: "All", scope: {}, sendWhen: "warning", people: [], teamsLink: "", time: "", active: true, fromDay: 1, ...o });
  // Send when is ONE alert type, so a person who wants several types has several subscriptions.
  const subscriptions: AlertSubscription[] = [
    sub(1, { people: ["u-ins1", "u-ins2", "u-admin"], teamsLink: "https://teams.microsoft.com/l/channel/insurance-limit-alerts" }),
    sub(2, { buId: "bu-ahj", people: ["u-coord-ahj"] }),
    sub(3, { buId: "bu-2", people: ["u-coord-bu2"] }),
    sub(4, { sendWhen: "overLimit", people: ["u-cc"] }),
    sub(5, { type: "startOfDay", sendWhen: "", time: "07:30", people: ["u-ins1", "u-ins2", "u-coord-ahj", "u-coord-bu2"] }),
    sub(6, { type: "endOfDay", sendWhen: "", time: "20:00", people: ["u-ins1", "u-mgmt"] }),
    sub(7, { sendWhen: "overLimit", people: ["u-ins1", "u-ins2", "u-admin"], teamsLink: "https://teams.microsoft.com/l/channel/insurance-limit-alerts" }),
    sub(8, { sendWhen: "expectedWarning", people: ["u-ins1", "u-admin"] }),
    sub(9, { sendWhen: "expectedOverLimit", people: ["u-ins1", "u-ins2", "u-admin", "u-mgmt"] }),
  ];
  return {
    accounts: [
      { id: "acc-bupa", name: "Bupa", dotcareCode: "ACC-BUPA", active: true, ownerTeam: TEAM_CODE.insurance },
      { id: "acc-tawn", name: "Tawuniya", dotcareCode: "ACC-TAWN", active: true, ownerTeam: TEAM_CODE.insurance },
      { id: "acc-medg", name: "MedGulf", dotcareCode: "ACC-MEDG", active: true, ownerTeam: TEAM_CODE.insurance },
      { id: "acc-gig", name: "GIG", dotcareCode: "ACC-GIG", active: false, ownerTeam: TEAM_CODE.insurance },
    ],
    buMappings: [
      { id: "BM-01", businessUnitId: "bu-ahj", dotcareCode: "BU-01", active: true },
      { id: "BM-02", businessUnitId: "bu-2", dotcareCode: "BU-02", active: true },
    ],
    departmentMappings: [
      { id: "DM-01", name: "Outpatient (OPD)", dotcareCode: "OPD", limitGroup: "OPD_ER", active: true },
      { id: "DM-02", name: "Emergency (ER)", dotcareCode: "ER", limitGroup: "OPD_ER", active: true },
      { id: "DM-03", name: "Inpatient (INP)", dotcareCode: "INP", limitGroup: "INP", active: true },
      { id: "DM-04", name: "Intensive care (ICU)", dotcareCode: "ICU", limitGroup: "ICU", active: true },
    ],
    careUnits: units.map(([code, name, limitGroup], i) => ({ id: "CU-" + pad(i + 1), name, dotcareCode: code, limitGroup, active: true })),
    rules: [],
    defaults: { amber: 95, red: 100, min: 50, rush: 130 },
    subscriptions,
    actionTypes: (
      [
        ["Decrease campaign volume", TEAM_CODE.crm, ["spec", "dx"], "Decrease", 2],
        ["Increase campaign volume", TEAM_CODE.crm, ["spec", "dx"], "Increase", 2],
        ["Defer clinically flexible repeat bookings to next month", TEAM_CODE.contactCenter, ["spec"], "Decrease", 1],
        ["Reschedule listed appointments", TEAM_CODE.contactCenter, ["spec"], "Decrease", 1],
        ["Doctor ordering review", TEAM_CODE.coordinatorsOfBu, ["spec", "doc", "dx", "svc"], "Decrease", 3],
        ["Service mix review", TEAM_CODE.insurance, ["spec", "doc", "dx", "svc"], "Both", 5],
        ["Other", TEAM_CODE.insurance, ["spec", "doc", "dx", "svc"], "Both", 3],
      ] as const
    ).map((a, i) => ({ id: "AT-" + pad(i + 1), name: a[0], owner: teamId(a[1]), scope: [...a[2]], direction: a[3], dueDays: a[4], segment: a[0] === "Increase campaign volume", active: true })),
    general: {
      levelMin: 10,
      defaultGroup: "OPD_ER",
      chargeBasisConfirmed: false,
      planning: { conversionPct: 25, unitCost: 5, capacitySharePct: 35, trials: 400 },
      forecastMethod: "trailing7",
      patientReference: 1000,
    },
    teams: MOCK_TEAMS.map((t) => ({ ...t })),
    teamMembers: [],
    duplicateAttempts: [],
  };
}

