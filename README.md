# Insurance Limit Control — Power Apps Code App

Insurance analytics, limit control and decision support. Target solution: **Insurance Limit Control** (`InsuranceLimitControl`, `656752be-04fa-f111-a2ce-00224882d001`) in environment `9ce6fb09-5b63-e9f4-9185-b707b4b3425e`. All environment values live in `src/config/environment.ts`.

**Phase 1 (this build):** complete front end on stand-in data, built so the data layer can be swapped for Dataverse table by table. **Phase 2:** connect the Dataverse tables (see `docs/DATAVERSE-READINESS.md`). **Phase 3:** convert to the web-resource build.

## Run

```bash
npm install
npm run dev          # http://localhost:3000, mock data, no sign-in needed
npm run test:calc    # calculation checks: confirmed rules and Phase 1 subscription rules (35) + Synapse V7 reproduction (20)
npm run e2e          # browser smoke test of the main journeys (needs npm run dev running; ILC_URL=http://localhost:PORT/ for another port)
npm run build        # type-check + production build into dist/
npm run build:prototype  # ONE html file with dummy data only, for the UI/UX team: dist-prototype/Insurance-Limit-Control-UX-prototype.html
npm start            # vite + `pa app run` (Code App host, needed for real Dataverse calls)
```

Publishing (`pa app push --solution-id 656752be-04fa-f111-a2ce-00224882d001`) has **not** been run.

## Structure

```
src/
  config/          environment + solution, data-source switches, Dataverse table registry (unknown names = null)
  domain/          types, constants, calendar, formatting, permissions
    engine/        ALL calculations (pure, testable):
                   readModel  - mapping-resolved index; OPD+ER counts unique patients once, INP/ICU count patient-nights
                   limits     - calculateOpdErAverage / calculateInpAverage / calculateIcuAverage, figures, status, forecast, day rows
                   drill      - cuts by specialty / doctor / diagnosis / service / visit type
                   alerts     - Warning, Over Limit, Expected Warning, Expected Over Limit + ONE shared recipient list
                   summaries  - Start-of-Day / End-of-Day scheduled messages (NOT alerts)
                   mapping    - Dotcare code resolution, validation (required, exact, unique), daily unmapped check
                   recovery   - scenario planning (Synapse V7): headroom, capacity, auto-balance, 400-trial closure chance
                   execution  - simulated outreach replayed to the as-of day; attendees feed back into monitoring
                   learning   - avoided exposure, net benefit, conversion, claims error at close
  data/            repository interfaces, factory, mock implementations, Dataverse implementations
  generated/       SDK-generated Business Unit service (pa app add data-source)
  state/           AppStore: loading, derived results (memoised engine calls), mutations via repositories
  ui/              shell (top bar, side navigation, context bar), primitives, charts, screens
scripts/           verify-calculations.ts
e2e/               smoke.mjs (Playwright)
```

## Screens (Phase 1)

Built to *Insurance Limit Control – Phase 1 changes: detailed UI & UX build guide* (Digital Transformation, 17 Dec 2026), in the Talent Acquisition look.

| Menu group | Screen | Notes |
|---|---|---|
| Monitor | Overview | One compact table, worst first (account · BU rows; OPD & ER / INP / ICU cells with Used %, status, bar marker at 100% and month-end forecast). Admin-only slim link when Dotcare codes are unmapped. |
| | Limit status | Clinical safety note above the status box. Agreed words: Used %, Limit total, Room left, Loss, Busy day. |
| | Drill-down | Seven columns by default; switch "Show split by visit type" adds six columns (remembered). Row **Alert** opens Add subscription pre-filled (admin). |
| | Alerts & actions | Two tabs: Alerts (n open) and Actions. Open is the default filter; every alert has Acknowledge until acknowledged. Alert detail page with Back. |
| Settings · admin only | Limit rules | One rule per account, BU (or all) and limit group; Warning from / Over limit from / patients or nights needed / Busy day above; Valid from / to (never deleted); overlap check (an ALL business-unit rule may not overlap a rule for one business unit); Show expired; limits-in-force matrix. |
| | Alert subscriptions | One list: Instant alert, Start-of-day summary, End-of-day summary. Scope incl. specialty, doctor (doctor level), diagnosis; Send when; People; Teams link; Send time; Active; Last sent; Last summaries sent. |
| | System settings | Settings list, Unmapped Dotcare codes (Map to + Save), reference data (insurance accounts, BU codes, departments and care units, action types, data feed) and Dotcare mapping details. |
| | Activity log | Read only. Rule, setting and subscription changes (old and new value), alerts raised and acknowledged, actions, messages sent. |

**One open-alert count** (alerts not yet acknowledged, within the user's BU) feeds the bell, the menu badge, the Overview button and the Alerts tab.

**Roles** come from the signed-in user (`UserRepository.currentUser()`; Dataverse security role in Phase 2): Insurance Admin (everything), Insurance team (no Settings), OPD Coordinator (own BU), Management (no doctor rows, alerts view only), Contact Center (no screens; Teams alerts only). Items a role may not use are hidden.

**Test tools** (bottom of the menu, mock data only): data set, act as a role, show later-phase screens, Reset demo, Run to close. These were removed from the header and filter bar.

**Later phases** (hidden in Phase 1, kept in the code, shown with Test tools): Patients, Drivers, Portfolio, Month close, Decision flow, Recovery scenarios, Action center, Opportunities, Execution, Learning, Advisor, Integrations and roadmap, and the Reschedule list / Contact Center tasks tabs (Phase 3). The Contact Center patient-account lookup is not in Phase 1.

**Design:** the Talent Acquisition tokens are kept (the build guide's Part A4 says "keep the current look"); its wording, layout and behaviour changes are applied.

## Navigation

The shell follows the Talent Acquisition application (same design family): a glass top bar with the section-menu button beside the title **Insurance Limit Control**, the bell and the user chip, and a 232 px side navigation panel. The old Synapse system rail is not used.

- Sidebar: `navigationItems(perms, counts)` in `src/navigation.ts` lists the screens the current role may open, with badges (red: open alerts; grey: unmapped Dotcare codes on System settings). `navigationTree` groups them: **Monitor**, **Settings** (admin only), and **Later phases (test)** when Test tools shows them. The current group opens automatically; a closed group shows its badges. The menu button hides and shows the panel. At 1100 px and below the panel becomes one scrolling row of sections above the page.
- Back: the page heading shows a Back button (with the destination in its label) whenever the page was opened from another view: another screen, a drill level, an alert detail, a Settings section or the Activity log opened from Last sent. Back is browser history, so the previous view returns with its account, BU, department, As-of day, drill levels, tabs, search, filters, page and scroll position. Choosing a screen in the sidebar starts a new trail; choosing the screen that is already open returns to its home.
- Browser Back and Forward follow the same entries. Up to 150 recent views keep their context in memory for the current role and data set; reloading keeps the screen (from the hash) but not the in-memory context.
- Hash routes: `#/overview`, `#/status`, `#/drill`, `#/alerts`, `#/rules`, `#/subscriptions`, `#/settings`, `#/activity`, `#/mapping`, and the later-phase routes. A screen the role may not open (for example Settings for a non-admin, even by URL) falls back to its first allowed screen.
- In code: the store's `go(screenId)` opens a screen, `deepen(label)` pushes a deeper view of the current screen, and `useViewState(key, initial)` keeps screen-local state per history entry.

## Stand-in data

Five data sets (Test tools). **SQL snapshots · Charge per unique patient** is the real data path: in the Power Apps host it reads the Dataverse tables `ilc_chargeperuniquepatient` and `ilc_chargeperuniquepatientdetails` (loaded from SQL by Dataflows) and is the default there; outside the host it uses a test copy built from the demo data. On that data set the setup (accounts, limit rules, subscriptions, action types, settings, department groups) and the operations (daily results, alerts, actions, Activity log) are also live in the host: see `docs/DATAVERSE-READINESS.md`. The others: **V7 · Bupa OPD replay** rebuilds the Synapse V7 month with its own generator, month-to-date forecast and fixed capacity weights, so the 14 December opening snapshot and scenario comparison match the record exactly (4,890 patients, 9,850 visits, SAR 5,047,430, gap SAR 348,599.60; System 694 / Balanced 706 / Stretch 883). The day-by-day replay after an approval differs from the record because outreach attendees are simulated per prospect, not by V7's patient-id sequence. **Full month demo** (3 accounts × 2 BUs × OPD & ER / INP / ICU, seeded, December 2026, starts on day 17), **T1 · OPD & ER teaching** and **T2 · INP & ICU teaching** (hand-checkable). Named test cases in the demo: `P-20001` (OPD twice + ER once, counted once), `P-20002` (INP, SAR 10,000 over 4 nights), `P-20004` (INP → ICU transfer, charges attributed by unit). Unmapped incoming codes: `CARD-OPD-17`, `ICU-03`, `ACC-ALRJ`, `BU-07`. All names, codes, limits and prices are illustrative.
