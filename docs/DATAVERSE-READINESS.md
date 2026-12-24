# Dataverse readiness

Screens never touch data directly. They read `useData()` (src/state/AppStore.tsx), which calls the repository interfaces in `src/data/repositories.ts`. The mock implementations are replaced one repository at a time with the switches in `src/config/dataSources.ts`.

No Insurance Limit Control logical names have been invented. Names confirmed from the solution are in `src/config/dataverseTables.ts`; unknown names are `null`. The table-by-table review is in `docs/DATAVERSE-SOLUTION-REVIEW.md`.

**Live data (18 Dec).** The setup and operations repositories read and write Dataverse only inside the Power Apps host and only for the "SQL snapshots" data set (`liveSetup()` in `src/data/index.ts`). Setup and operations must both be set to "dataverse" or both to "mock". Generated services are in `src/generated` (made with `pac code add-data-source`, never edited); the repositories are `src/data/dataverse/setupDataverse.ts` and `operationsDataverse.ts`, with named choice constants in `choices.ts` and shared helpers in `common.ts`.

## Security roles (connected)

**Not enforced yet:** `ENFORCE_DATAVERSE_ROLES` in `src/config/security.ts` is `false` while several developers share the app, so everyone (also in the host) is Admin with Test tools. Set it to `true` at go-live. When on, the app role comes from the signed-in user's Dataverse security roles, inside the Power Apps host only (`src/data/dataverse/userDataverse.ts`, mapping in `src/domain/securityRoles.ts`). Outside the host a mock Admin is used and Test tools can switch between the same roles; Test tools never appear in the host.

| Dataverse security role (exact name) | App role | Screens | Can change |
|---|---|---|---|
| `Insurance Limit Control - Admin` | Admin | Overview, Limit status, Drill-down, Alerts & actions, all Settings | everything: limit rules, subscriptions, system settings, mappings, acknowledge, actions |
| `Insurance Limit Control - User` | User | Overview, Limit status, Drill-down, Alerts & actions | acknowledge alerts, create and update actions |
| `Insurance Limit Control - View Only` | View only | Overview, Limit status, Drill-down, Alerts & actions | nothing (no buttons shown) |
| none of them, or the roles could not be read | No access | a No access page only; no data is loaded | nothing |

- **Lookup.** `getContext().user.systemUserId` (or the Entra object id) → `systemusers?$filter=systemuserid eq …&$expand=systemuserroles_association($select=name),teammembership_association($select=teamid)` → for the user's teams `teams?$filter=teamid eq … or …&$expand=teamroles_association($select=name)`. Roles held directly and through teams both count. Read once per app session.
- **Matching** is by role name (Dataverse keeps one copy of each role per business unit, so ids differ), spaces and case ignored, otherwise exact.
- **Several roles:** Admin > User > View Only.
- **Safe default:** the store starts with No access, an unknown role is No access, and every change is refused in the store as well as hidden in the screens.
- **Privileges the three roles need** (set in the admin center): Read on User, Team and Security Role (Business Management tab) so the app can read the user's roles; Read on `ilc_chargeperuniquepatient` and `ilc_chargeperuniquepatientdetails`; Read on Business Unit. When the setup and operations tables are connected: Admin needs Create/Write on the setup tables, User needs Create/Write on Alert (acknowledge) and Action, View Only Read only.

## SQL snapshots (connected)

Since December 2026 the figures come from SQL (DWH) through two Power Platform Dataflows into two tables. Both are cumulative daily snapshots: each DataDate holds the month-to-date figures as of that date (run date − 1). DataDates are never added together.

| Table | Logical name | Used for | Code |
|---|---|---|---|
| Charge Per Unique Patient | `ilc_chargeperuniquepatient` | Month-to-date charge and distinct patients per DataDate, contractor and department. Authoritative for N, C, average, status, forecast and alerts. | `src/data/dataverse/chargeSnapshotsDataverse.ts` → `src/domain/engine/snapshots.ts` (`buildSnapshotModel`) |
| Charge Per Unique Patient Details | `ilc_chargeperuniquepatientdetails` | Drill-down by medical department (Outpatient / ER), specialty, doctor and service. Patients are distinct only within a row. | same repository → `resolveDetails`, `detailCut` |

How the app reads them:

- **Where.** In the Power Apps host the "SQL snapshots" data set reads Dataverse, is the default and is the only data set offered (the dummy data sets exist only outside the host). Outside the host (npm run dev, e2e) the same data set uses a test copy built from the demo data (`src/data/mock/testSnapshots.ts`), with a missing day and a reloaded day to exercise the edge cases.
- **Summary.** Read once for the month (`statecode eq 0`, DataDate in the month). One row per DataDate, contractor and department; if a DataDate was loaded twice the latest `createdon` wins. The daily steps between snapshots are spread evenly, so month-to-date figures are exact on every snapshot day; days before the first snapshot and days without one are estimates.
- **Details.** Read for one DataDate at a time (the snapshot on or before the as-of day) and cached. The details are **not** unique on contractor, medical department, specialty, doctor and service (the real data has such rows), so rows are never de-duplicated by value: only an older load of the same DataDate and contractor (created more than 60 minutes before the newest load) is dropped.
- **Mapping.** Contractor is matched to the account's code (`dotcareCode` = the contractor name as SQL writes it until SQL provides a code). Department ("OPD & ER" in the summary, "Outpatient" / "ER" in the details) is matched through the department mapping to a limit group. Four texts are also known without a mapping row: "OPD & ER", "Inpatient" (INP), "ICU" and "CCU" (both ICU; letter case and outer spaces ignored; a mapping row for the same text wins). The ICU limit therefore covers ICU and CCU together, and the Drill-down has a Department switch All / ICU / CCU like OPD & ER has All / Outpatient / ER. Other unmatched values are listed under Unmapped source values and left out.
- **Bupa only.** Bupa is the only real account. In the app the SQL snapshots data set has Bupa as its only account; in Dataverse the Limit Rule and Alert Recipient account lookups point to Bupa (set 18 Dec).
- **No business unit.** The source has none, so figures are for one pseudo business unit "All hospitals" (`bu-source`) and limit rules must be set for All business units. Do not invent a BU mapping.
- **Patient-night groups.** INP and ICU are counted per patient-night. Since 24 Dec the summary has a Patient Nights column (`ilc_patientnights`, month to date like the charge) and the app counts INP and ICU from it. A night row whose Patient Nights is empty or 0 is left out and reported under "How the snapshots are read". While no snapshot of the month has any night figure, the group shows "No data source yet".
- **Currency.** Amounts are SAR (confirmed 18 Dec).
- **Exactness.** Charge adds up across detail rows. Patients (patient-nights for INP and ICU), average, status and over/under are exact for a single source row, and for a whole doctor or specialty because its rows carry the exact count (`ilc_doctoruniquepatients`, `ilc_specialtyuniquepatients`, `ilc_doctorpatientnights`, `ilc_specialtypatientnights`; taken once per business unit, only when the group holds every row of that doctor or specialty). Other grouped rows show charge and share only. Totals use the summary. Details and summary may differ by rounding (whole-number columns; up to half a unit per row is accepted).
- **Charge Per Patient** (`ilc_chargeperpatient`, 24 Dec). One row per patient, DataDate, account, business unit and department: total charge, visits, patient nights, patient code and ID. The Patients screen reads one DataDate at a time (`loadPatients`). It holds patient IDs, so read access is limited to the Insurance Limit Control security roles in Dataverse, and the screen is shown to Admin and User only.
- **Read only.** The app never writes to these tables.

Checked on the real rows (18 Dec 2026, read only): 2 summary rows (Bupa · OPD & ER, 16 and 17 Dec), 2 × 2,971 detail rows; every value mapped; details total 1,091,978 against summary 1,091,943 (35 of rounding). The 16 and 17 Dec summaries are identical, so 17 Dec shows no new patients or charge: worth confirming with the DB team.

## Connected or existing

| Table | Status | Where |
|---|---|---|
| Business Unit (`businessunit`) | Data source added; typed service generated (`src/generated/services/BusinessunitsService.ts`). Repository implemented: `DataverseReferenceRepository.listBusinessUnits()` (businessunitid, name, isdisabled). Switch `businessUnits: "dataverse"` when running in the Code App host. | `src/data/dataverse/referenceDataverse.ts` |
| Departments (`cr603_chklst_departments`) | **Not used.** The 17 Dec data model removed the Department table: each source department code maps straight to a limit group (`departmentMappings`: name, code, limit group, active). The shared table stays in the environment (other apps use it); only its place in the ILC solution is in question. | — |

Limit rule and Alert subscription have a lookup `ilc_BusinessUnit` to the Business Unit table (optional; empty means all business units; relationships `ilc_businessunit_ilc_limitrule` and `ilc_businessunit_ilc_alertsubscription`, delete restricted). The app reads the business unit list from the table whenever the setup is live and writes the lookup with `ilc_BusinessUnit@odata.bind`. The Business Unit table has no Dotcare code column, and the SQL source has no business unit, so a rule for one unit matches no row until the source carries a business unit and a Dotcare BU code is mapped to the unit (where that mapping lives is still open). Department and care-unit Dotcare codes are held in `departmentMappings` and `careUnits`.

## Methods per table (setup and operations connected 18 Dec)

Connected: Account, Limit rule, Department group, Action type, System settings, Alert subscription, Daily result, Alert, Action, Activity log. Not connected (kept in the session): BU code mappings, care units, reschedule items, next-month requests, notifications, month close, and planning. The people of a subscription are connected (see below).

**Subscription recipients (`ilc_subscriptionrecipient`, connected 18 Dec).** One row per person per subscription (alternate key: Alert subscription + Recipient), with a lookup to Alert subscription (`ilc_Alertsubscription@odata.bind`) and a lookup to User (`ilc_Recipient@odata.bind`). The primary column (Recipient ID, autonumber SR-0001) is filled in by Dataverse. The many-to-many `ilc_alertsubscription_systemuser` is not used and not expanded.

- **Read:** every recipient row (any state) with its two lookups. A failed read stops the Setup load on purpose: subscriptions shown without people could be saved with nobody and delete every row. The names of the recipients are read from `systemuser` by id, so a disabled user still shows by name, marked "(disabled)".
- **Save a subscription:** the subscription is saved first. Then three lists are compared (`src/data/dataverse/recipientDiff.ts`): the people the form was opened with (the form keeps them), the people chosen when the admin saves, and the rows stored right now (read again just before). A stored row is deleted only for a person who was there at open and whom the admin removed. A row is created only for a person the admin added who is not stored yet. Everyone else is left alone: a person someone else added meanwhile keeps their row, and a row someone else deleted is not put back. If nothing was added or removed, nothing is read or written, so turning a subscription on or off leaves the recipients alone. If some rows fail, the others are kept and the message says the subscription itself was saved.
- **Remove a subscription:** its recipient rows are deleted first (the relationship is Restrict Delete), then the subscription. If a row cannot be deleted the subscription is kept.
- **Picker:** the enabled users (`isdisabled eq false and accessmode ne 4`, so no application or system accounts), read only, with the role they hold (directly or through a team) for the doctor-level rule. A person without an Insurance Limit Control role is still listed ("No app role"). Outside the host and for the other data sets the mock directory is used.
- **Privileges:** Admin needs Create, Read and Delete on Subscription recipient (the row sets two lookups, so it also needs Append on it and Append To on Alert subscription and User); User and View Only need Read.

- **Daily result and Alert are written by a Power Automate flow.** The app reads them, and writes only the acknowledgement. The Admin-only "Refresh now" writes today's results for use until the flow exists (it updates the row for the same rule and date, and creates an Alert only when none exists for that Daily result, event and subscription).
- **Choices** are written through named maps built from the generated models; no choice number is written in the code. Lookups use `@odata.bind` (`ilc_LimitRuleID@odata.bind` and so on). The multi-select Levels column is written as a comma-separated string.
- **Unusable rows** (a rule without a limit group or valid-from date, for example) are skipped and listed on the Limit rules screen.

The table below is the original list for the mock; the status above is current.

| Repository method | Table(s) | Read / write | Used by |
|---|---|---|---|
| `ReferenceDataRepository.listPeople()` | **Connected** when the setup is live: enabled `systemuser` + their roles (`peopleDataverse.ts`) | read | Alert subscriptions › People |
| `UserRepository.currentUser()` | **Connected** in the host: `systemuser` + `team` (see Security roles) | read | role, menu, every action |
| `SetupRepository.load()` | Account, Limit rule, Alert subscription, Action type, General setting, Dotcare code mapping, Care unit | read | every screen |
| `upsert("accounts" \| "rules" \| "subscriptions" \| "actionTypes" \| "buMappings" \| "departmentMappings" \| "careUnits", record)` | the matching table | create / update | Settings forms, Unmapped Dotcare codes › Save |
| `remove("subscriptions", id)` | Alert subscription | delete | Settings › Alert subscriptions › Remove |
| `saveSingleton("defaults" \| "general", value)` | General setting | update | Settings › System settings |
| `appendDuplicateAttempt(entry)` | Change log or a duplicate-attempt table (to decide) | create | Dotcare mapping › Duplicate attempts |
| `DotcareFeedRepository.loadMonth()` | Replaced by the SQL snapshots (`ChargeSnapshotRepository`). Patient-level tables do not exist; kept only for the demo and teaching data sets. | read | engine read model |
| `OperationsRepository.load()` | Alert (acknowledgements), Action, Activity log, Reschedule item, notifications, Month close | read | Alerts and actions, Activity log |
| `appendActivity(entries)` | Activity log | create | every Settings save, Acknowledge, Create / update action |
| `acknowledge(alertId, ack)` | Alert | update | Acknowledge button |
| `upsertAction(action)` | Action | create / update | Create action, Update action |
| `saveReschedule(item)` | Reschedule item | create / update | Reschedule list |
| `saveNextMonthRequest(request)` | next-month request table (to decide) | create / update | Patients › Request January alternative, Contact Center › Booked / declined |
| `addNotification(note)` | notification log or Teams flow (to decide) | create | action tasks, reschedule tasks, plan approvals |
| `saveMonthClose(snapshot)` | Month close (Phase 2) | create / delete | Month close |
| `PlanningRepository.loadProspects / loadPlans / savePlan` | CRM audience source + recovery plan tables (to decide) | read / write | Plan screens |

## Notes for the real data

- **Alerts** are calculated by the engine from daily status (replayed per day). In production the "Daily status" and "Alert" tables can be written by a scheduled job; the UI only needs alert ids and acknowledgement records.
- **Alert subscriptions** drive delivery. Instant alerts: when an Alert row is created, a flow finds active subscriptions whose scope matches and whose Send when (one alert type) equals the alert's Event, posts to the Teams link and/or chats the people, and writes an Activity log row "Message sent". A subscription with a specialty, doctor or diagnosis also raises alerts for that level; doctor-level subscriptions only reach the Insurance team and OPD Coordinators.
- **Summaries** (Start-of-day, End-of-day) are content builders in `domain/engine/summaries.ts`, one per summary subscription at its send time. They are not alerts.
- **Activity log** rows written by the system (Alert raised, Message sent) are derived in the mock; in production the flows write them.
- **Daily unmapped check** (`domain/engine/mapping.ts › unmappedCheck`) needs, per visit: visit id, day, account code, BU code, department code, unit code, visit type; and per charge line: unit code.
- **Dotcare codes** are compared exactly (case-sensitive, never trimmed). Codes are unique across all of Setup.
- **Patient-nights** come from night stays (one patient, one night, one unit group). INP and ICU charges are attributed by the unit code on each charge line.
- **Coverage review** (`DotcareFeed.coverageReview`) and next-month appointments (appointments after the month end) are used by the Patients rebooking check; the real source of coverage/eligibility is still to be decided.
- **Forecast method** is a General setting: last-7-days pace (default) or month-to-date run rate (Synapse V7).
- **Planning assumptions** (conversion 25%, SAR 5 per assignment, capacity share 35%, 400 trials) are General settings, not confirmed rules.

## Web resource (Phase 3)

The UI has no router library and no direct SDK calls outside `src/generated` and `src/data/dataverse`. The web-resource build can alias `@microsoft/power-apps/data` to a Web API shim, as in the Networking Module project.
