/**
 * End-to-end smoke test against the dev server (npm run dev, port 3000; set ILC_URL for another address).
 * Run: node e2e/smoke.mjs [screenshotDir]
 * Follows the Phase 1 sign-off checklist (Part D of the Phase 1 changes) and the Talent Acquisition shell,
 * then the later-phase screens through Test tools. Fails on console/page errors or NaN / undefined / Infinity.
 */
import { chromium } from "playwright";

const URL = process.env.ILC_URL || "http://localhost:3000/";
const SHOTS = process.argv[2] || null;
const results = [];
let failed = 0;
const ok = (name, cond, detail = "") => { results.push(`${cond ? "PASS" : "FAIL"}  ${name}${detail ? "  — " + detail : ""}`); if (!cond) failed++; };

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const errors = [];
page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
page.on("pageerror", (e) => errors.push(e.message));

const shot = async (n) => SHOTS && page.screenshot({ path: `${SHOTS}/ilc-${n}.png`, fullPage: false });
const text = () => page.evaluate(() => document.querySelector("#root").innerText);
const BANNED = /\b(Green|Amber|Red|Utilization|Headroom|Ceiling|Rush|Recipients)\b/;
const bad = async (where) => {
  const t = await text();
  const m = t.match(/\bNaN\b|\bundefined\b|\bInfinity\b/);
  ok(`No NaN/undefined/Infinity · ${where}`, !m, m ? t.slice(Math.max(0, m.index - 60), m.index + 40).replace(/\s+/g, " ") : "");
  const w = t.match(BANNED);
  ok(`Agreed words only (no Green, Amber, Red, Utilization, Headroom, Ceiling, Rush) · ${where}`, !w, w ? t.slice(Math.max(0, w.index - 50), w.index + 30).replace(/\s+/g, " ") : "");
};
const nav = async (id) => { await page.evaluate((i) => { window.location.hash = "#/" + i; }, id); await page.waitForTimeout(350); };
const heading = () => page.locator(".topbar h1").first().innerText();
const menu = page.locator("#app-nav");
const linkRaw = (name) => menu.getByRole("link", { name: typeof name === "string" ? new RegExp("^" + name) : name });
/** A menu link; opens its group first when the group is closed (Talent Acquisition opens only the current group). */
const link = (name) => {
  const l = linkRaw(name);
  return { locator: (q) => l.locator(q), click: async () => {
    if (!(await l.isVisible().catch(() => false))) for (const g of await menu.locator('.is-group[aria-expanded="false"]').all()) await g.click();
    await l.click();
  } };
};
const dialog = page.locator('[role="dialog"]');
const toast = () => page.locator(".toast").innerText().catch(() => "");
const num = (s) => +((s || "").match(/\d+/) || [0])[0];

// Open counts: bell, menu badge, Overview button, Alerts tab
const bell = async () => num(await page.locator(".topbar .round-btn .dot").innerText().catch(() => "0"));
const menuBadge = async () => num(await link("Alerts & actions").locator("b").innerText().catch(() => "0"));

/** The app's own dropdown: open it, then click the option by its text (a string) or by its value ({ value }). */
const choose = async (trigger, what) => {
  await trigger.click();
  const list = page.getByRole("listbox");
  await list.waitFor();
  await (typeof what === "string" ? list.getByRole("option", { name: what, exact: true }) : list.locator(`[role="option"][data-value="${what.value}"]`)).click();
};
const valueOf = (trigger) => trigger.getAttribute("data-value");
/* The "As of" day is a calendar (data-value is the date). asOfDay() reads its day number; pickAsOf(n) clicks that day in the calendar. */
const asOfBox = () => page.locator('button[aria-label="As of"]');
const asOfDay = async () => String(+(await valueOf(asOfBox())).slice(-2));
const pickAsOf = async (n) => { await asOfBox().click(); await page.locator('.dp-pop [data-iso="2026-12-' + String(n).padStart(2, "0") + '"]').click(); };
/** What a dropdown offers: the texts of its options (or their values), read by opening it and closing it again with Escape. */
const optionsOf = async (trigger, what = "text") => {
  await trigger.click();
  const list = page.getByRole("listbox");
  await list.waitFor();
  const out = what === "value" ? await list.locator('[role="option"]').evaluateAll((o) => o.map((x) => x.dataset.value)) : (await list.getByRole("option").allInnerTexts()).map((t) => t.trim());
  await page.keyboard.press("Escape");
  return out;
};

/** Test tools (mock data only): role, data set, later phases, reset, run to close. */
const tools = async (fn) => {
  await menu.getByRole("button", { name: /Test tools/ }).click();
  await dialog.waitFor();
  await fn();
  if (await dialog.count()) await page.keyboard.press("Escape");
  await page.waitForTimeout(300);
};
const actAs = (label) => tools(() => choose(page.getByLabel("Act as (security role)"), label));
const dataSet = (id) => tools(() => choose(page.getByLabel("Data set"), { value: id }));
const mapTo = async (code, part) => {
  await page.getByLabel(`Map ${code} to`).click();
  await page.getByRole("listbox").getByRole("option").filter({ hasText: part }).first().click();
  await page.getByRole("button", { name: `Save mapping for ${code}` }).click();
  await page.waitForTimeout(350);
};

await page.goto(URL);
await page.waitForSelector("[data-overview]", { timeout: 30000 });

/* ---------- B7 demo controls hidden, B1 menu, Talent Acquisition shell ---------- */
ok("B7: header has no Reset demo, data-set picker or role switcher", await page.locator(".topbar select").count() === 0 && !(await page.locator(".topbar").innerText()).includes("Reset demo"));
ok("B7: filter bar has no Run to close", await page.locator(".ctx").getByText("Run to close").count() === 0);
ok("B7: user chip shows name and business units", (await page.locator(".profile-chip").innerText()).includes("All business units"));
ok("B1: Monitor group has Overview, Limit status, Drill-down, Alerts & actions", (await menu.innerText()).match(/Overview[\s\S]*Limit status[\s\S]*Drill-down[\s\S]*Alerts & actions/) != null);
await menu.getByRole("button", { name: /^Settings/ }).click();
const menuText = await menu.innerText();
ok("B1: Settings group (admin) has Limit rules, Alert subscriptions, System settings, Activity log", ["Limit rules", "Alert subscriptions", "System settings", "Activity log"].every((n) => menuText.includes(n)) && /Settings[\s\S]*Limit rules[\s\S]*Alert subscriptions[\s\S]*System settings[\s\S]*Activity log/.test(menuText));
ok("B1: eight menu destinations, later-phase screens hidden", await menu.locator("a").count() === 8 && !(await menu.innerText()).includes("Patients"));
ok("No Synapse rail; the app header starts with Insurance Limit Control, then the trail and the page title", await page.locator(".sidebar-systems, aside.sidebar").count() === 0 && (await page.locator(".topbar .crumbs li").first().innerText()) === "Insurance Limit Control" && (await page.locator(".topbar h1").innerText()) === "Overview");
ok("The side menu has no scrollbar", await page.locator("#app-nav").evaluate((e) => getComputedStyle(e).scrollbarWidth === "none"));
ok("Sidebar matches Talent Acquisition sizes", await menu.evaluate((n) => { const r = n.getBoundingClientRect(), a = n.querySelector(".sidenav-child.is-current"), cs = getComputedStyle(a), g = getComputedStyle(n.querySelector(".sidenav-item"));
  return Math.round(r.width) === 232 && g.minHeight === "46px" && g.fontSize === "15px" && cs.backgroundColor === "rgb(217, 243, 234)" && cs.color === "rgb(18, 110, 92)" && getComputedStyle(n).borderRadius === "16px"; }));
const toggleNav = page.getByRole("button", { name: /sections menu/ });
await toggleNav.click();
ok("Menu button hides the sidebar", await menu.count() === 0 && (await toggleNav.getAttribute("aria-label")) === "Show sections menu");
await toggleNav.click();
await shot("01-overview");

/* ---------- B9 one open-alert count ---------- */
const ovButton = page.locator(".page-head button", { hasText: /Alerts · \d+ open/ });
const counts0 = [await bell(), await menuBadge(), num(await ovButton.innerText())];
ok("B9: bell, menu and Overview button show the same open count", counts0.every((n) => n === counts0[0] && n > 0), counts0.join(" / "));

/* ---------- B3 Overview compact table, B6 unmapped link ---------- */
const rows = page.locator("[data-overview] tbody tr");
ok("B3: one table, one row per account and business unit", await rows.count() === 6 && await page.locator(".cell, .ov-row").count() === 0);
const used = await rows.evaluateAll((rs) => rs.map((r) => Math.max(...[...r.querySelectorAll(".ov-top b")].map((b) => parseFloat(b.textContent) || -1))));
ok("B3: worst first (sorted by highest Used % in the row)", used.every((v, i) => i === 0 || used[i - 1] >= v), used.join(", "));
ok("B3: each cell shows Used %, a status chip, a bar and the month-end forecast", (await page.locator("[data-cell]").first().innerText()).includes("Month-end forecast") && await page.locator(".ov-bar em").count() > 0);
ok("B6: Unmapped KPI card removed; slim link shown to the admin", !(await page.locator(".kpis").innerText()).includes("Unmapped") && (await page.locator("[data-unmapped-link]").innerText()).includes("4 Dotcare codes not mapped"));
await page.locator(".ctx .seg button", { hasText: "ICU" }).click();
ok("B3: Department = ICU shows only that column", await page.locator("[data-overview] thead th").count() === 2);
await page.locator(".ctx .seg button", { hasText: "All" }).click();
await choose(page.locator(".ctx [role=combobox]").first(), "Bupa");
ok("B3: Account = Bupa shows only Bupa rows", await rows.count() === 2 && (await rows.allInnerTexts()).every((t) => t.includes("Bupa")));
await choose(page.locator(".ctx [role=combobox]").first(), "All accounts");
await bad("Overview");
await page.locator('[data-cell="acc-bupa|bu-ahj|OPD_ER"]').click();
await page.waitForSelector(".say");
ok("B3: a cell opens Limit status for that rule", await heading() === "Limit status" && (await text()).includes("Bupa · AHJ · OPD & ER"));

/* ---------- B10 Limit status ---------- */
let t = await text();
ok("B10: clinical safety note on Limit status, above the status box", await page.locator(".safety + .say").count() === 1 && t.includes("Clinically necessary care is never delayed or reduced for financial reasons"));
ok("B2: Limit total, Room left or Loss, Used %", t.includes("Limit total") && /Room left|Loss to date/.test(t));
await page.locator("details.more summary").click();
t = await text();
ok("B6: no booked-appointments note", !t.includes("Booked appointments"));
ok("B2: All figures use Used %, Limit total, Room left; thresholds read from the rule", t.includes("Used %") && t.includes("Room left") && t.includes("Warning from 95% of the limit, Over limit from 100%"));
ok("Limit status: OPD & ER explained as unique patients", t.includes("Average per unique patient") && t.includes("Each patient counted once"));
await bad("Limit status OPD & ER");
await page.locator(".ctx .seg button", { hasText: "INP" }).click();
await page.waitForSelector("[data-stays]");
ok("INP labelled per patient-night", (await text()).includes("Average per patient-night"));
await page.locator(".ctx .seg button", { hasText: "ICU" }).click();
await page.waitForTimeout(200);
ok("ICU is over its own limit in the demo", (await text()).includes("This limit is exceeded"));
await page.locator(".ctx .seg button", { hasText: "OPD & ER" }).click();

/* ---------- Drill-down: path, Back, B11 fit, subscribe from a row ---------- */
await link("Overview").click();
const bars = page.locator('[aria-label="Share by category"] button.link');
await bars.first().waitFor();
const specName = await bars.first().innerText();
await bars.first().click();
await page.waitForSelector("tr.d1");
ok("Overview › Specialty opens Drill-down at that specialty", await heading() === "Drill-down" && await page.locator("tr.d0 .tog[aria-expanded=true]").count() === 1);
const tw = page.locator(".tw.sticky-first");
ok("B11: at 1440 × 900 every column and button fits without sideways scrolling", await tw.evaluate((e) => e.scrollWidth <= e.clientWidth + 1) && await page.locator("[data-drill] thead th").count() === 7);
ok("B10: clinical safety note on Drill-down", (await text()).includes("Clinical safety"));
const docRow = page.locator('tr.d1[data-level="doc"]').first();
await docRow.locator("button.tog").click();
ok("Drill-down: Specialty › Doctor › Diagnosis", (await page.locator("tr.d2").count()) > 0);
await page.getByRole("button", { name: "Back to " + specName, exact: true }).click();
await page.waitForTimeout(150);
ok("Back steps up to the specialty", await page.locator("tr.d2").count() === 0 && await page.locator("tr.d0 .tog[aria-expanded=true]").count() === 1);
await page.getByRole("button", { name: "Back to Overview", exact: true }).click();
await page.waitForTimeout(150);
ok("Back returns to Overview", await heading() === "Overview");
await page.goForward(); await page.goForward();
await page.waitForSelector("tr.d2");
ok("Browser Forward re-opens specialty and doctor", await page.locator("tr.d1 .tog[aria-expanded=true]").count() === 1);
await page.getByLabel("Show split by visit type").check();
ok("B11: visit-type split adds six columns under grouped headers", await page.locator("[data-drill] thead th").count() > 7 && await page.locator("[data-drill] tr.grp").count() === 1);
await page.getByLabel("Show split by visit type").uncheck();
await page.getByLabel("Dates", { exact: true }).click();
await page.locator('.dp-pop [data-iso="2026-12-10"]').click();
ok("Range calendar: after the first day, the days before it are greyed out (the last day cannot come first)", (await page.locator('.dp-pop [data-iso="2026-12-09"]').getAttribute("aria-disabled")) === "true" && (await page.locator('.dp-pop [data-iso="2026-12-11"]').getAttribute("aria-disabled")) === null);
await page.keyboard.press("Escape");
const doc2 = page.locator('tr.d1[data-level="doc"]').first();
await doc2.getByRole("button", { name: /^Subscribe to alerts/ }).click();
await dialog.waitFor();
const popup = await dialog.innerText();
ok("Drill row Alert opens 'Put an alert on <row>' with the safety note, the scope with the row's path, and the row's status today", popup.includes("Put an alert on") && popup.includes("Clinical safety") && popup.includes("Bupa · AHJ · OPD & ER") && popup.includes(specName) && /Now:[\s\S]*this month to date|Now:[\s\S]*(too few|No status)/.test(popup));
ok("The popup is short: Alert when the average is, Send to, Teams chat or channel, Cancel and Save alert (no people list)", await dialog.getByLabel("Alert when the average is").count() === 1 && await dialog.getByLabel("Send to").count() === 1 && await dialog.getByLabel("Teams chat or channel (optional)").count() === 1 && await dialog.getByRole("checkbox").count() === 0 && await dialog.getByRole("button", { name: "Save alert" }).count() === 1 && await dialog.getByRole("button", { name: "Cancel" }).count() === 1);
ok("Alert when offers the two level alert types: Warning and Over limit", JSON.stringify(await optionsOf(dialog.getByLabel("Alert when the average is"), "value")) === '["warning","overLimit"]');
const nowChip = await dialog.locator("[data-row-alert-now] .chip").innerText(), when0 = await valueOf(dialog.getByLabel("Alert when the average is")), note0 = await dialog.locator("[data-row-alert-note]").innerText();
ok("The default choice follows today's status, and the note says when it is already the case", nowChip.includes("Above limit") ? when0 === "overLimit" && note0.startsWith("This is already the case") : nowChip.includes("Warning") ? when0 === "warning" && note0.startsWith("This is already the case") : when0 === "warning" && !note0.startsWith("This is already the case"), nowChip + " / " + when0);
const sendTo = await optionsOf(dialog.getByLabel("Send to"));
ok("B4b: doctor-level alert offers only the Insurance team and OPD Coordinators of the BU", sendTo.includes("Insurance team") && !sendTo.includes("Management") && !sendTo.includes("Contact Center lead"), sendTo.join());
await dialog.getByLabel("Teams chat or channel (optional)").fill("http://example.com/x");
await dialog.getByRole("button", { name: "Save alert" }).click();
ok("A Teams link must start with the Teams address: the box turns red and says so under it", (await dialog.locator(".hint.err").innerText()).includes("https://teams.microsoft.com/") && await dialog.getByLabel("Teams chat or channel (optional)").evaluate((e) => e.classList.contains("err")));
await dialog.getByLabel("Teams chat or channel (optional)").fill("");
await choose(dialog.getByLabel("Send to"), "Insurance team");
await dialog.getByRole("button", { name: "Save alert" }).click();
await page.waitForTimeout(400);
ok("Doctor-level alert saved and marked on the row", (await toast()).includes("Alert added") && (await page.locator('tr.d1[data-level="doc"]').first().innerText()).includes("Subscription on"));
await page.locator('tr.d0 button[aria-label^="Subscribe to alerts for"]').first().click();
await dialog.waitFor();
const sendTo0 = await optionsOf(dialog.getByLabel("Send to"));
ok("A specialty alert can also go to Management and the Contact Center lead", sendTo0.includes("Insurance team") && sendTo0.includes("Management") && sendTo0.includes("Contact Center lead"), sendTo0.join());
await page.keyboard.press("Escape");
await dialog.waitFor({ state: "detached" });
await page.locator("tr.d0 button", { hasText: "Action" }).first().click();
ok("B10: clinical safety note on the Create action form", (await dialog.innerText()).includes("Clinical safety"));
await dialog.getByRole("button", { name: "Create action" }).click();
await page.waitForTimeout(300);
ok("Action created from a drill row", (await page.locator("tr.d0 .marks").count()) > 0);
await bad("Drill-down");

/* ---------- B5, B8, B9 Alerts and actions ---------- */
await link("Alerts & actions").click();
await page.waitForSelector("[data-alerts]");
ok("B5: only the Alerts and Actions tabs", (await page.locator(".tabs [role=tab]").allInnerTexts()).map((s) => s.replace(/\s*\d+\s*$/, "").replace(/ \d+ open/, "")).join("|") === "Alerts|Actions");
ok("B8: Open is selected by default; no Needs acknowledgement filter", (await page.locator('.qchip[aria-pressed="true"]').innerText()).startsWith("Open") && await page.locator(".qchip", { hasText: "Needs acknowledgement" }).count() === 0);
t = await text();
for (const a of ["Warning", "Over limit", "Expected warning", "Expected over limit"]) ok(`Alert type filter present: ${a}`, (await page.locator(".qchip", { hasText: new RegExp("^" + a + "\\s*\\d") }).count()) === 1);
ok("B8: Acknowledge column with a button on every open alert", (await page.locator("[data-alerts] thead").innerText()).includes("Acknowledge") && await page.locator("[data-alerts] tbody tr").count() === await page.locator("[data-alerts] tbody button", { hasText: "Acknowledge" }).count());
const tabCount = async () => num(await page.locator(".tabs [role=tab]").first().innerText());
const before = [await bell(), await menuBadge(), await tabCount()];
const firstId = await page.locator("[data-alerts] tbody tr").first().getAttribute("data-alert");
await page.locator("[data-alerts] tbody button", { hasText: "Acknowledge" }).first().click();
await page.waitForTimeout(350);
const after = [await bell(), await menuBadge(), await tabCount()];
ok("B9: acknowledging one alert lowers bell, menu and tab by 1 together", after.every((n, i) => n === before[i] - 1), `${before.join("/")} → ${after.join("/")}`);
ok("B8: toast says Alert acknowledged", (await toast()).includes("Alert acknowledged"));
ok("B8: acknowledged alert leaves Open", await page.locator(`[data-alert="${firstId}"]`).count() === 0);
await page.locator(".qchip", { hasText: /^All/ }).first().click();
ok("B8: acknowledged alert stays in All with ✓ name · date", (await page.locator(`[data-alert="${firstId}"]`).innerText()).includes("✓"));
await page.locator(".qchip", { hasText: "Expected over limit" }).click();
await page.locator("[data-alerts] button[aria-label^='Open alert']").first().click();
t = await text();
ok("Alert detail: expected alert is a forecast, sent through subscriptions", t.includes("Expected · forecast of month-end") && (await page.locator("[data-alert-recipients] tbody tr").count()) > 0);
await page.getByRole("button", { name: "Back to Alerts", exact: true }).click();
ok("Back to Alerts keeps the type filter", (await page.locator('.qchip[aria-pressed="true"]').innerText()).includes("Expected over limit"));
await page.locator(".tabs [role=tab]", { hasText: "Actions" }).click();
ok("Actions tab lists the new action", (await page.locator("[data-actions] tbody tr").count()) >= 1);
await page.locator("[data-actions] button", { hasText: "Update" }).first().click();
await dialog.locator(".qchip", { hasText: "In progress" }).click();
await dialog.getByRole("button", { name: "Save" }).click();
await page.waitForTimeout(250);
ok("Action status updated", (await text()).includes("In progress"));
await nav("overview");
ok("B9: Overview button matches after acknowledging", num(await ovButton.innerText()) === after[0]);
await page.locator(".page-head button", { hasText: /Alerts · \d+ open/ }).click();
await bad("Alerts and actions");

/* ---------- B4a Limit rules ---------- */
await link("Limit rules").click();
await page.waitForSelector("[data-rules]");
const hdr = await page.locator("[data-rules] thead th").allInnerTexts();
ok("B4a: table headers as specified", ["Account", "Business unit", "Limit group", "Limit per patient or night (SAR)", "Warning from (% of limit)", "Over limit from (% of limit)", "Patients or nights needed for a status", "Busy day above (% of a normal day)", "Valid from", "Valid to"].every((h, i) => hdr[i] === h), hdr.join(" | "));
ok("B4a: page frame Limit rules, Admin only, no filter bar", await heading() === "Limit rules" && (await page.locator(".page-head p").innerText()) === "Admin only" && await page.locator(".ctx").count() === 0);
ok("The app header has the breadcrumb above the bold title: Insurance Limit Control › Settings › Limit rules, the last crumb is the page", JSON.stringify(await page.locator(".topbar .crumbs li").allInnerTexts()) === JSON.stringify(["Insurance Limit Control", "Settings", "Limit rules"]) && (await page.locator(".topbar .crumbs [aria-current=page]").innerText()) === "Limit rules" && await page.locator(".topbar h1").evaluate((e) => +getComputedStyle(e).fontWeight >= 600));
ok("The page body has no breadcrumb and no second title", await page.locator("main .crumbs, main h1").count() === 0);
ok("Limits: OPD & ER shared, INP and ICU separate (three columns, no separate OPD or ER limit)", await page.locator("[data-limit-matrix] thead th.gl").count() === 3 && (await page.locator("[data-limit-matrix]").innerText()).includes("OPD & ER · shared limit"));
const shown = await page.locator("[data-rules] tbody tr").count();
await page.getByLabel("Show expired").check();
ok("B4a: Show expired reveals ended rules", await page.locator("[data-rules] tbody tr").count() === shown + 1);
await page.getByLabel("Show expired").uncheck();
await page.locator('[data-rule="LR-01"] button', { hasText: "Edit" }).click();
await page.getByLabel("Warning from (% of limit)").fill("90");
await dialog.getByRole("button", { name: "Save rule" }).click();
await page.waitForTimeout(300);
ok("B4a: rule saved", (await page.locator('[data-rule="LR-01"]').innerText()).includes("90%"));
await page.getByRole("button", { name: "Add rule" }).click();
await dialog.waitFor();
ok("A form that has just opened shows nothing in red", await dialog.locator(".hint.err, .input.err, .field.bad").count() === 0);
ok("B4a: a new rule has no Business unit field (it is always for all business units)", await dialog.getByLabel("Business unit").count() === 0);
await choose(page.getByLabel("Account"), "Bupa");
/* Dropdowns and the date picker are the app's own, not the browser's. */
ok("Dropdowns are the app's own list: no native select on the page", await page.locator("select").count() === 0);
await page.getByLabel("Account").click();
ok("The dropdown opens a themed list of options", (await page.getByRole("listbox").getByRole("option").count()) > 1 && await page.locator(".dd-list").count() === 1);
await page.keyboard.press("Escape");
ok("Escape closes the list and keeps the dialog open", await page.getByRole("listbox").count() === 0 && await dialog.count() === 1);
/* Floating labels: inside an empty box, on its border once the box has focus or a value. */
const limField = dialog.locator(".field.float").filter({ hasText: "Limit per patient or night (SAR)" }).first(), limLabel = limField.locator("label").first(), limBox = page.getByLabel("Limit per patient or night (SAR)");
const labelGap = async () => (await limLabel.boundingBox()).y - (await limBox.boundingBox()).y;
const gapEmpty = await labelGap();
await limBox.focus(); await page.waitForTimeout(350);
ok("Inputs have floating labels: inside the empty box, on the border once it has focus", await dialog.locator(".field.float").count() >= 8 && gapEmpty > 6 && (await labelGap()) < 0, gapEmpty + " → " + await labelGap());
await limBox.fill("1234");
ok("A box with a value keeps its label on the border", await limField.evaluate((e) => e.classList.contains("filled")));
await limBox.fill("");
ok("Valid from is the app's own date field, not a native date input", await page.locator('input[type="date"]').count() === 0 && (await page.getByLabel("Valid from").getAttribute("data-value")) === "2026-12-01");
await page.getByLabel("Valid from").click();
ok("Valid from opens the app's own calendar", await page.locator(".dp-pop").count() === 1 && (await page.locator(".dp-pop .dp-day").count()) === 42 && (await page.locator(".dp-pop").innerText()).includes("December 2026"));
await page.locator('.dp-pop [data-iso="2026-12-15"]').click();
ok("A day chosen in the calendar sets the date and closes it", (await page.getByLabel("Valid from").getAttribute("data-value")) === "2026-12-15" && await page.locator(".dp-pop").count() === 0);
await page.getByLabel("Valid from").click();
await page.getByRole("button", { name: "Next month" }).click();
ok("The calendar moves to the next month", (await page.locator(".dp-pop").innerText()).includes("January 2027"));
await page.keyboard.press("Escape");
ok("Escape closes the calendar and keeps the dialog open", await page.locator(".dp-pop").count() === 0 && await dialog.count() === 1);
await page.getByLabel("Valid from").click();
await page.getByRole("button", { name: "Previous month" }).click().catch(() => undefined);
await page.locator('.dp-pop [data-iso="2026-12-01"]').click();
ok("Valid from is back to 1 Dec 2026", (await page.getByLabel("Valid from").getAttribute("data-value")) === "2026-12-01");
await page.getByLabel("Limit per patient or night (SAR)").fill("1000");
await dialog.getByRole("button", { name: "Save rule" }).click();
ok("B4a: overlapping dates refused with the agreed message (a new ALL rule meets the demo rules for one business unit)", (await dialog.locator(".hint.err").allInnerTexts()).join(" ").includes("A rule for all business units cannot run alongside a rule for one business unit. Set its Valid to first."));
/* Validation: every wrong field turns red and says why under it; Valid to cannot be before Valid from. */
{
  const msgs = async () => (await dialog.locator(".hint.err").allInnerTexts()).join(" | ");
  const red = (label) => page.getByLabel(label).evaluate((e) => e.classList.contains("err"));
  ok("The overlap message sits under Valid to, which is red", await red("Valid to (optional)"));
  await page.getByLabel("Limit per patient or night (SAR)").fill("");
  await page.getByLabel("Warning from (% of limit)").fill("250");
  await dialog.getByRole("button", { name: "Save rule" }).click();
  await page.waitForTimeout(200);
  const m = await msgs();
  ok("Save marks every wrong field red with a friendly message under it", await red("Limit per patient or night (SAR)") && await red("Warning from (% of limit)") && m.includes("Please enter the limit in SAR.") && m.includes("Please enter a number between 1% and 199%."), m);
  ok("The top of the form says how many fields need attention", (await dialog.locator(".errors").innerText()).includes("fields need your attention"));
  ok("Focus goes to the first red field", await page.evaluate(() => document.activeElement?.getAttribute("aria-label")) === "Limit per patient or night (SAR)");
  await page.getByLabel("Limit per patient or night (SAR)").fill("1000");
  ok("Fixing a field takes its red and its message away", !(await red("Limit per patient or night (SAR)")) && !(await msgs()).includes("Please enter the limit"));
  await page.getByLabel("Warning from (% of limit)").fill("80");
  await page.getByLabel("Valid to (optional)").click();
  await page.locator('.dp-pop [data-iso="2026-12-20"]').click();
  await page.getByLabel("Valid from").click();
  await page.locator('.dp-pop [data-iso="2026-12-25"]').click();
  const d = await msgs();
  ok("Valid to before Valid from: both dates red, friendly message under Valid to", await red("Valid to (optional)") && await red("Valid from") && d.includes("Valid to can't be before Valid from (25 Dec 2026). Pick 25 Dec 2026 or a later day, or clear the date to keep the rule running."), d);
  await page.getByLabel("Valid to (optional)").click();
  ok("In the Valid to calendar the days before Valid from are greyed out", (await page.locator('.dp-pop [data-iso="2026-12-24"]').getAttribute("aria-disabled")) === "true" && (await page.locator('.dp-pop [data-iso="2026-12-26"]').getAttribute("aria-disabled")) === null);
  await page.locator('.dp-pop [data-iso="2026-12-28"]').click();
  ok("A Valid to on or after Valid from takes the date message away", !(await msgs()).includes("can't be before"));
}
await dialog.getByRole("button", { name: "Cancel" }).click();
await shot("02-rules");
await bad("Limit rules");

/* ---------- B4b Alert subscriptions ---------- */
await link("Alert subscriptions").click();
await page.waitForSelector("[data-subscriptions]");
const subs0 = await page.locator("[data-subscriptions] tbody tr").count();
ok("B4b: columns Type · Scope · Send when · People · Teams chat or channel · Send time · Active · Last sent", (await page.locator("[data-subscriptions] thead").innerText()).replace(/\s+/g, " ").includes("Type Scope Send when People Teams chat or channel Send time Active Last sent"));
ok("B4b/B5: Last summaries sent card replaces the Scheduled summaries tab", (await page.locator("[data-last-summaries]").innerText()).includes("Start-of-day summary") && (await page.locator("[data-last-summaries]").innerText()).includes("End-of-day summary"));
await page.getByRole("button", { name: "Add subscription" }).click();
{
  const sendWhen = dialog.getByLabel("Send when");
  const opts = await optionsOf(sendWhen);
  ok("B4b: Send when is a single choice of the four alert types", (await sendWhen.getAttribute("role")) === "combobox" && opts.join("|") === "Warning|Over limit|Expected warning|Expected over limit" && (await dialog.getByRole("checkbox", { name: /^(Warning|Over limit)$/ }).count()) === 0, opts.join("|"));
}
await dialog.getByRole("button", { name: "Save subscription" }).click();
ok("A subscription with nobody to send to is refused under People, and the Teams box is red too", (await dialog.locator(".hint.err").allInnerTexts()).join(" ").includes("Please choose at least one person, or add a Teams link below.") && await page.getByLabel("Teams chat or channel link (optional)").evaluate((e) => e.classList.contains("err")));
await choose(page.getByLabel("Account"), "Bupa");
await choose(page.getByLabel("Business unit"), "AHJ");
await choose(page.getByLabel("Limit group"), "OPD & ER");
/* People: a dropdown that opens a list of tick boxes (not a long list in the form). */
ok("People is a dropdown, not a list of tick boxes in the form", await dialog.getByRole("combobox", { name: "People" }).count() === 1 && await dialog.getByRole("checkbox").count() === 0);
await dialog.getByRole("combobox", { name: "People" }).click();
ok("The People list opens with tick options and a count", await page.getByRole("listbox", { name: "People" }).getByRole("option").count() > 3 && (await page.locator(".ms-foot").innerText()).includes("None selected"));
await page.getByRole("option", { name: /Insurance Analyst B/ }).click();
await page.getByRole("option", { name: /Insurance Analyst A/ }).click();
ok("Ticking keeps the list open and counts the choices", await page.locator(".ms-pop").count() === 1 && (await page.locator(".ms-foot").innerText()).includes("2 selected"));
await page.getByRole("option", { name: /Insurance Analyst A/ }).click();
ok("Ticking again removes the person", (await page.locator(".ms-foot").innerText()).includes("1 selected"));
await page.keyboard.press("Escape");
ok("Escape closes the list and keeps the dialog open; the box names the person", await page.locator(".ms-pop").count() === 0 && await dialog.count() === 1 && (await dialog.getByRole("combobox", { name: "People" }).innerText()).includes("Insurance Analyst B"));
await page.getByLabel("Teams chat or channel link (optional)").fill("https://example.com/x");
await dialog.getByRole("button", { name: "Save subscription" }).click();
ok("B4b: Teams link must start with https://teams.microsoft.com/", (await dialog.locator(".hint.err").allInnerTexts()).join(" ").includes("https://teams.microsoft.com/"));
await page.getByLabel("Teams chat or channel link (optional)").fill("");
await dialog.getByRole("button", { name: "Save subscription" }).click();
await page.waitForTimeout(300);
ok("B4b: instant-alert subscription added for Bupa · AHJ · OPD & ER", await page.locator("[data-subscriptions] tbody tr").count() === subs0 + 1 && (await page.locator("[data-subscriptions]").innerText()).includes("Bupa · AHJ · OPD & ER"));
await page.getByRole("button", { name: "Turn off SB-04" }).click();
await dialog.getByRole("button", { name: "Turn off" }).click();
await page.waitForTimeout(300);
ok("B4b: a subscription can be turned off (with confirm)", (await page.locator('[data-subscription="SB-04"]').innerText()).includes("Off"));
await page.locator('[data-subscription="SB-01"] td').nth(7).locator("button").click();
await page.waitForSelector("[data-activity]");
ok("B4b: Last sent opens the Activity log filtered to that subscription", await heading() === "Activity log" && (await page.locator("[data-activity] tbody tr").allInnerTexts()).every((r) => r.includes("SB-01")));
await page.getByRole("button", { name: "Back to Alert subscriptions", exact: true }).click();
await bad("Alert subscriptions");

/* ---------- B4c System settings: unmapped codes ---------- */
await link(/^System settings/).click();
await page.waitForSelector("[data-settings]");
ok("B4c: settings list (label, value, Edit) with charge basis Not yet confirmed", (await page.locator("[data-settings]").innerText()).includes("Minimum patients for a drill-down row status") && (await page.locator("[data-settings]").innerText()).includes("Not yet confirmed"));
const settingsBadge = async () => num(await link(/^System settings/).locator("b").innerText().catch(() => "0"));
ok("B1: grey badge on System settings = unmapped codes", await settingsBadge() === 4);
await mapTo("BU-07", "AHJ");
ok("B4c: mapping a code removes the row and lowers the badge", await page.locator('[data-unmapped-settings] tr[data-code="BU-07"]').count() === 0 && await settingsBadge() === 3);
await mapTo("CARD-OPD-17", "OPD");
await mapTo("ICU-03", "ICU");
await page.locator('[data-unmapped-settings] tr[data-code="ACC-ALRJ"] button', { hasText: "Add account" }).click();
await page.getByLabel("Account name").fill("Test insurer");
await dialog.getByRole("button", { name: "Save" }).click();
await page.waitForTimeout(400);
ok("B4c: all codes mapped shows the empty state", (await text()).includes("All Dotcare codes are mapped.") && await settingsBadge() === 0);
await link("Overview").click();
ok("B6: the Overview unmapped link disappears at 0", await page.locator("[data-unmapped-link]").count() === 0);
await link(/^System settings/).click();
await page.locator('.hub-card[data-section="accounts"]').click();
await page.getByPlaceholder("Search this section").fill("bupa");
ok("Settings section search", await page.locator("main tbody tr").count() === 1);
await page.getByRole("button", { name: "Back to System settings", exact: true }).click();
await page.goForward();
await page.waitForSelector('input[placeholder="Search this section"]');
ok("Browser Forward restores the section and its search", await page.getByPlaceholder("Search this section").inputValue() === "bupa");
await page.locator(".page-head button", { hasText: "Add account" }).click();
await page.getByLabel("Account name").fill("Another insurer");
await page.getByLabel("Dotcare account code").fill("ACC-BUPA");
await dialog.getByRole("button", { name: "Save" }).click();
ok("Dotcare codes must be unique: duplicate refused, under the code box, which is red", (await dialog.locator(".hint.err").allInnerTexts()).join(" ").includes("already used") && await page.getByLabel("Dotcare account code").evaluate((e) => e.classList.contains("err")));
await dialog.getByRole("button", { name: "Cancel" }).click();
await bad("System settings");
/* Data model 17 Dec: no Department table. Department codes map straight to a limit group. */
await page.getByRole("button", { name: "Back to System settings", exact: true }).click();
await page.locator('.hub-card[data-section="depts"]').click();
await page.waitForSelector("[data-departments]");
t = await text();
ok("Departments: codes map straight to a limit group (no Departments table)", (await page.locator("[data-departments] tbody tr").count()) >= 4 && !t.includes("cr603") && !t.includes("Not mapped"));
await page.locator(".page-head button", { hasText: "Add care unit" }).click();
ok("Care unit form picks a limit group, not a department", await dialog.getByLabel("Limit group").count() === 1 && await dialog.getByLabel("Department").count() === 0);
await dialog.getByRole("button", { name: "Cancel" }).click();
await bad("Departments and care units");

/* ---------- B4d Activity log ---------- */
await link("Activity log").click();
await page.waitForSelector("[data-activity]");
ok("B4d: read only (no edit or delete)", await page.locator("[data-activity] button").count() === 0);
ok("Activity log: Event type is a dropdown (no chips) listing All events and every event", await page.locator("[data-activity]").count() === 1 && await page.getByLabel("Event type", { exact: true }).count() === 1 && await page.locator(".qchip").count() === 0 && (await optionsOf(page.getByLabel("Event type", { exact: true }))).length === 12);
await choose(page.getByLabel("Event type", { exact: true }), "Rule changed");
ok("B4: rule change logged with old and new value (95 → 90)", (await page.locator("[data-activity] tbody tr").first().innerText()).replace(/\s+/g, " ").includes("95 90"));
await choose(page.getByLabel("Event type", { exact: true }), "Alert acknowledged");
ok("B8: Alert acknowledged row", await page.locator("[data-activity] tbody tr").count() === 1);
await choose(page.getByLabel("Event type", { exact: true }), "Subscription added");
ok("B4: Subscription added rows", await page.locator("[data-activity] tbody tr").count() === 2);
await choose(page.getByLabel("Event type", { exact: true }), "Setting changed");
ok("B4: mapping a Dotcare code is logged", (await page.locator("[data-activity]").innerText()).includes("Dotcare code mapping"));
await choose(page.getByLabel("Event type", { exact: true }), "Message sent");
ok("B5: message history is in the Activity log (Message sent)", await page.locator("[data-activity] tbody tr").count() >= 50 && (await page.getByRole("button", { name: "Load more" }).count()) === 1);
ok("No patient details in messages", !/P-\d{5}/.test(await page.locator("[data-activity]").innerText()));
// Day: one calendar day (or all days) - no From / To dropdowns and no range
const day = page.getByLabel("Day", { exact: true });
ok("Activity log: one Day calendar (All days by default), no From / To and no range", await day.count() === 1 && await page.getByLabel("From", { exact: true }).count() === 0 && await page.getByLabel("To", { exact: true }).count() === 0 && await page.getByLabel("Dates", { exact: true }).count() === 0 && (await day.getAttribute("data-value")) === "" && (await day.innerText()).includes("All days"));
await day.click();
ok("The calendar opens; days after the last day of data cannot be picked", await page.locator(".dp-pop").count() === 1 && await page.locator(".dp-pop [data-iso=\"2026-12-18\"]").isDisabled());
await page.locator(".dp-pop [data-iso=\"2026-12-16\"]").click();
ok("One click picks the day and closes the calendar", await page.locator(".dp-pop").count() === 0 && (await day.getAttribute("data-value")) === "2026-12-16");
const dayCells = await page.locator("[data-activity] tbody tr td:first-child").allInnerTexts();
ok("The log shows only that day", dayCells.length > 0 && dayCells.every((t) => t.startsWith("16 Dec")), dayCells.length + " rows");
await day.click(); await page.locator(".dp-pop").getByRole("button", { name: "Clear" }).click();
ok("Clear goes back to All days", (await day.getAttribute("data-value")) === "" && (await day.innerText()).includes("All days") && await page.locator(".dp-pop").count() === 0);
await page.getByPlaceholder("Record or person").fill("zzz-nothing");
ok("A5: empty list shows an empty state", (await text()).includes("Nothing in the Activity log for this filter"));
await shot("03-activity");
await bad("Activity log");

/* ---------- Roles: the three Dataverse security roles (Test tools stands in for the signed-in user's roles) ---------- */
const ADMIN = "Admin · Insurance Limit Control - Admin", USER = "User · Insurance Limit Control - User", VIEWER = "View only · Insurance Limit Control - View Only", NONE = "No access · none of the three roles";
await tools(async () => {
  const o = await optionsOf(page.getByLabel("Act as (security role)"));
  ok("Test tools offers exactly the three Dataverse roles and No access (Phase 1)", o.join("|") === [ADMIN, USER, VIEWER, NONE].join("|"), o.join(" | "));
});
const actionButtons = async () => page.locator("main button", { hasText: /^(Acknowledge|Create action|Update|Action|Alert)$/ }).count();
const alertsTab = async (name) => { await nav("alerts"); await page.locator(".tabs [role=tab]", { hasText: name }).click(); await page.waitForTimeout(250); };

await actAs(USER);
ok("User: no Settings group", await menu.getByRole("button", { name: /^Settings/ }).count() === 0);
for (const s of ["settings", "rules", "subscriptions", "activity", "mapping"]) {
  await nav(s);
  ok(`User cannot open ${s} by URL`, !["System settings", "Limit rules", "Alert subscriptions", "Activity log", "Dotcare mapping"].includes(await heading()), await heading());
}
await alertsTab("Alerts");
ok("User: can acknowledge alerts and create actions", await page.locator("[data-alerts] button", { hasText: "Acknowledge" }).count() > 0 && await page.locator("main button", { hasText: "Create action" }).count() > 0);
await nav("drill");
ok("User: drill-down rows have Action but not Alert (subscriptions are Settings)", await page.locator('main button[aria-label^="Create action for"]').count() > 0 && await page.locator('main button[aria-label^="Subscribe to alerts for"]').count() === 0);
ok("User: drill-down offers doctor rows", await page.locator(".seg button", { hasText: "Doctor" }).count() > 0);
await nav("overview");
ok("User: no unmapped-codes link (Settings)", await page.locator("[data-unmapped-link]").count() === 0);

await actAs(VIEWER);
ok("View only: Monitor screens in the menu, no Settings group", await menu.getByRole("button", { name: /^Settings/ }).count() === 0 && (await menu.innerText()).includes("Drill-down"));
await nav("settings");
ok("View only cannot open Settings by URL", (await heading()) !== "System settings", await heading());
await nav("status");
await page.waitForSelector(".say");
ok("View only: Limit status without Create action", await actionButtons() === 0);
await alertsTab("Alerts");
ok("View only: alerts listed without Acknowledge or Create action", await page.locator("[data-alerts] tbody tr").count() > 0 && await actionButtons() === 0);
await alertsTab("Actions");
ok("View only: actions listed without Update", await page.locator("main button", { hasText: /^Update$/ }).count() === 0);
await nav("drill");
ok("View only: drill-down with doctor rows but no row buttons", await page.locator(".seg button", { hasText: "Doctor" }).count() > 0 && await actionButtons() === 0);
await bad("View only");

await actAs(NONE);
await page.waitForSelector("[data-no-access]");
t = await text();
ok("No access: own page, no menu, filters or figures", await page.locator("#app-nav").count() === 0 && await page.locator(".ctx").count() === 0 && !/SAR \d/.test(t));
ok("No access: names the three roles to ask for", t.includes("Insurance Limit Control - Admin") && t.includes("Insurance Limit Control - User") && t.includes("Insurance Limit Control - View Only"));
await nav("overview");
ok("No access: a screen URL still shows No access", await page.locator("[data-no-access]").count() === 1 && await page.locator("[data-overview]").count() === 0);
await page.locator("[data-no-access] button", { hasText: "Test tools" }).click();
await dialog.waitFor();
await choose(page.getByLabel("Act as (security role)"), ADMIN);
await page.keyboard.press("Escape");
await page.waitForSelector("#app-nav");
ok("Admin again: Settings group back", await menu.getByRole("button", { name: /^Settings/ }).count() === 1);

/* Later-phase roles (no Dataverse role yet): only with the later-phase screens on. */
await tools(() => page.getByLabel("Show later-phase screens").check());
await actAs("OPD Coordinator · AHJ · later phase, no Dataverse role yet");
await nav("overview");
ok("OPD Coordinator sees only their BU", (await page.locator("[data-overview] tbody").innerText()).includes("AHJ") && !(await page.locator("[data-overview] tbody").innerText()).includes("BU 2"));
await actAs("Management · later phase, no Dataverse role yet");
await nav("drill");
ok("Management: no doctor rows", await page.locator(".seg button", { hasText: "Doctor" }).count() === 0);
await nav("alerts");
ok("Management: alerts view only", await page.locator("[data-alerts] button", { hasText: /Acknowledge|Create action/ }).count() === 0);
await tools(() => page.getByLabel("Show later-phase screens").uncheck());
ok("Turning later phases off returns a later-phase role to Admin", (await page.locator('[aria-label="Act as (security role)"]').count()) === 0 && await menu.getByRole("button", { name: /^Settings/ }).count() === 1);

/* ---------- Teaching data sets (confirmed calculation rules) ---------- */
await dataSet("t2");
await page.waitForTimeout(500);
await nav("status");
await page.waitForSelector(".say");
t = await text();
ok("T2 ICU = 6,800.00 per patient-night", t.includes("6,800.00") && t.includes("Patient-nights"));
await page.locator(".ctx .seg button", { hasText: "INP" }).click();
await page.waitForTimeout(200);
ok("T2 INP P-A 2,500.00 per night", (await page.locator('[data-stays] tr[data-patient="P-A"]').innerText()).includes("2,500.00"));
await dataSet("t1");
await nav("status");
await page.waitForSelector(".say");
t = await text();
ok("T1 OPD & ER: 15 unique patients, 1 seen in both", t.includes("1 seen in both OPD and ER") && /Unique patients\s*15/.test(t));
await bad("Teaching");
await dataSet("v7");
await nav("status");
await page.waitForSelector(".say");
t = await text();
ok("V7 day 14: 4,890 patients, SAR 5,047,430 (visits are checked in verify-v7)", t.includes("4,890") && t.includes("SAR 5,047,430"));

/* ---------- Later phases (Test tools) ---------- */
await tools(() => page.getByLabel("Show later-phase screens").check());
ok("Later-phase screens appear only through Test tools", (await menu.innerText()).includes("Later phases (test)"));
await nav("scenarios");
await page.waitForSelector("[data-scenarios]", { timeout: 30000 });
t = await page.locator("[data-scenarios]").innerText();
ok("V7 presets reproduce (Balanced 706, Stretch 91.8%)", t.includes("706") && t.includes("91.8%"));
await nav("portfolio");
ok("V7 combined what-if exposure SAR 470,600", (await page.locator("[data-combined]").innerText()).includes("470,600"));
await dataSet("demo");
await page.waitForSelector("[data-overview]");
await nav("patients");
await page.waitForSelector("[data-patients]");
ok("Patients: 20 per page", (await page.locator("[data-patients] tbody tr").count()) === 20);
await page.getByLabel("Patient ID, e.g. P-00001").fill("P-20001");
await page.waitForTimeout(200);
await page.locator("[data-patients] button", { hasText: "Open" }).click();
t = await page.locator(".grid-32 > .card").nth(1).innerText();
ok("Patient detail shows OPD and ER visits with services", t.includes("OPD follow-up") && t.includes("ER consultation"));
await nav("plan");
await page.waitForSelector("[data-planner]");
await page.locator("button", { hasText: "Approve and assign outreach" }).click();
await page.waitForSelector("text=Outreach funnel");
ok("Recovery plan approves and opens Execution", await heading() === "Execution");
await nav("integrations");
ok("Decisions before production listed (13)", (await page.locator("[data-decisions] tbody tr").count()) === 13);
await nav("alerts");
ok("Reschedule list returns only with later phases (Phase 3)", await page.locator(".tabs [role=tab]", { hasText: "Reschedule list" }).count() === 1);
await tools(() => page.getByLabel("Show later-phase screens").uncheck());
ok("Later-phase screens hidden again", !(await menu.innerText()).includes("Later phases"));

/* ---------- Test tools: Run to close and Reset ---------- */
await tools(async () => { await dialog.getByRole("button", { name: "Run to close" }).click(); await dialog.getByRole("button", { name: "Run to 31 Dec" }).click(); });
ok("Test tools: Run to close moves to 31 Dec", (await asOfDay()) === "31");
await tools(() => dialog.getByRole("button", { name: "Reset demo" }).click());
await page.waitForSelector("[data-overview]");
await menu.getByRole("button", { name: /^Settings/ }).click().catch(() => {});
await link("Activity log").click();
await choose(page.getByLabel("Event type", { exact: true }), "Rule changed");
ok("Reset clears session changes", (await text()).includes("Nothing in the Activity log for this filter"));

/* ---------- SQL snapshots (Charge Per Unique Patient, test copy outside the Power Apps host) ---------- */
ok("Outside the Power Apps host the app opens on the demo data, not the snapshots", await page.locator("[data-source-note]").count() === 0);
await dataSet("snap");
await nav("overview");
await page.waitForSelector("[data-source-note]", { timeout: 30000 });
t = await page.locator("[data-source-note]").innerText();
ok("Snapshots: filter bar names the source and DataDate", t.includes("SQL snapshot (test copy)") && t.includes("DataDate"), t.replace(/\s+/g, " "));
ok("Snapshots: business unit is All hospitals", (await optionsOf(page.getByLabel("Business unit"))).includes("All hospitals"));
await bad("SQL snapshots · Overview");
ok("Snapshots: INP and ICU cells say No data source yet (not Not enough data)", await page.locator("[data-overview] [data-no-source]").count() > 0 && (await page.locator("[data-overview] [data-no-source]").first().innerText()).includes("No data source yet"));
await page.locator(".ctx .seg button", { hasText: "ICU" }).click();
await nav("status");
await page.waitForTimeout(300);
ok("Snapshots: ICU Limit status explains there is no data source yet", (await text()).includes("No data source yet") && (await text()).includes("patient-night"));
await nav("drill");
await page.waitForTimeout(300);
ok("Snapshots: ICU drill-down explains there is no data source yet", (await text()).includes("No data source yet"));
await page.locator(".ctx .seg button", { hasText: "OPD & ER" }).click();
await nav("overview");
await nav("status");
await page.waitForSelector(".say");
ok("Snapshots: patients counted once in SQL", (await text()).includes("counted once in SQL"));
ok("Snapshots: Limit status shows charges by specialty", (await text()).includes("Charges by specialty"));
await bad("SQL snapshots · Limit status");
await nav("drill");
await page.waitForSelector('[data-source="snapshot"] tbody tr', { timeout: 30000 });
const asofNow = await asOfDay();
ok("Snapshots: drill-down reads the details of the as-of DataDate", (await page.locator("[data-snapshot-date]").getAttribute("data-snapshot-date")).endsWith("-" + asofNow.padStart(2, "0")));
ok("Snapshots: drill-down has Outpatient and ER cards", await page.locator('[data-vt="E"]').count() === 1 && await page.locator('[data-vt="R"]').count() === 1);
ok("Snapshots: drill-down has rows", (await page.locator('[data-source="snapshot"] tbody tr').count()) > 0);
await bad("SQL snapshots · Drill-down");
ok("As of is a calendar, not a list of days", await asOfBox().getAttribute("aria-haspopup") === "dialog" && await page.locator("select").count() === 0);
await pickAsOf(7);
await page.waitForTimeout(500);
ok("Snapshots: a day without a snapshot is named", (await page.locator("[data-source-note]").innerText()).includes("No snapshot on"));
await asOfBox().click();
ok("Snapshots: the As of calendar marks the day without a snapshot", (await page.locator('.dp-pop [data-iso="2026-12-07"]').getAttribute("title")).includes("No snapshot") && (await page.locator(".dp-pop .dp-legend").innerText()).includes("no snapshot"));
await page.keyboard.press("Escape");
await page.waitForSelector('[data-snapshot-date$="-06"]', { timeout: 30000 });
ok("Snapshots: drill-down falls back to the snapshot before", (await page.locator("[data-snapshot-date]").innerText()).includes("latest snapshot on or before"));
await pickAsOf(asofNow);
await link(/^System settings/).click();
await page.locator('.hub-card[data-section="feed"]').click();
await page.waitForSelector("[data-snapshot-feed]", { timeout: 30000 });
await bad("SQL snapshots · Data feed");
await dataSet("demo");
await page.waitForSelector("[data-overview]");
ok("Back on the demo data, the snapshot note is gone", await page.locator("[data-source-note]").count() === 0);

/* ---------- Responsive ---------- */
await page.setViewportSize({ width: 900, height: 900 });
await nav("overview");
await shot("04-responsive");
const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
ok("No horizontal page overflow at 900px", overflow <= 2, `${overflow}px`);
ok("Narrow screens show the sections as one row (Talent Acquisition)", await menu.evaluate((n) => getComputedStyle(n.querySelector("ul")).display === "flex" && getComputedStyle(n).position === "static"));
await page.setViewportSize({ width: 390, height: 844 });
await link("Alerts & actions").click();
ok("Mobile navigation opens Alerts and actions", await heading() === "Alerts and actions");
const overflow2 = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
ok("No horizontal page overflow at 390px", overflow2 <= 2, `${overflow2}px`);

ok("No console or page errors", errors.length === 0, errors.slice(0, 3).join(" | "));
await browser.close();
console.log(results.join("\n"));
console.log(failed ? `\n${failed} check(s) failed` : "\nAll UI checks passed");
process.exit(failed ? 1 : 0);
