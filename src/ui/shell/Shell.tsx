import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { ENFORCE_DATAVERSE_ROLES } from "../../config/security";
import { APP } from "../../config/environment";
import { DIM, MONTH, fmtDay, iso, isoToDay, shortDay } from "../../domain/calendar";
import { GROUP_LABEL, LIMIT_GROUPS } from "../../domain/constants";
import { SCREENS, type ScreenId } from "../../domain/permissions";
import type { LimitGroup } from "../../domain/types";
import { GROUP_META, type NavigationItem } from "../../navigation";
import { useData } from "../../state/AppStore";
import { Icon } from "../icons";
import { Chip, AlertTypeChip, Button, Crumbs, Field, HeadContext, Modal, Segmented, Select, type HeadInfo } from "../components/primitives";
import { DateInput } from "../components/pickers";
import { useTheme } from "../theme";
import { useStackedTables } from "../stackTables";

/**
 * Application shell in the Talent Acquisition layout: glass top bar with the section-menu button
 * beside the title, a side navigation panel (group rows with indented children), and the page.
 * The old Synapse system rail is not used.
 */
export function Shell({ children }: { children: ReactNode }) {
  const c = useData();
  const [navOpen, setNavOpen] = useState(true);
  // The page's title and parent page, handed over by its PageHead; until then the screen's own name.
  const [head, setHead] = useState<HeadInfo>(null);
  const { theme, toggle } = useTheme();
  useStackedTables();
  const initials = c.userName.replace(/\(.*\)/, "").split(/[ ·]+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join("").toUpperCase();
  return (
    <HeadContext.Provider value={setHead}>
    <div className="stage">
      <header className="topbar">
        <div className="topbar-title">
          <button type="button" className="icon-btn menu-toggle" aria-controls="app-nav" aria-expanded={navOpen}
            aria-label={navOpen ? "Hide sections menu" : "Show sections menu"} title={navOpen ? "Hide sections menu" : "Show sections menu"}
            onClick={() => setNavOpen(!navOpen)}>
            <Icon name="menu" size={20} strokeWidth={1.5} />
          </button>
          <div className="topbar-heading">
            <Crumbs title={head?.title ?? SCREENS[c.screen].title} eyebrow={head?.eyebrow} lead={<li className="app"><span title={`${APP.displayName} · ${APP.version}`}>Insurance Limit Control</span></li>} />
            <h1>{head?.title ?? SCREENS[c.screen].title}</h1>
          </div>
        </div>
        <div className="top-right">
          <button type="button" role="switch" aria-checked={theme === "dark"} className="theme-switch" data-theme-toggle onClick={toggle} aria-label="Dark mode" title={theme === "dark" ? "Switch to light mode" : "Switch to dark mode"}>
            <span className="ts-knob" aria-hidden="true" />
            <span className="ts-ico ts-sun" aria-hidden="true"><Icon name="sun" size={17} strokeWidth={1.7} /></span>
            <span className="ts-ico ts-moon" aria-hidden="true"><Icon name="moon" size={17} strokeWidth={1.7} /></span>
          </button>
          {c.perms.screens.includes("alerts") && <Notifications />}
          <div className="profile-chip" title={`${c.role.label} · ${c.role.buId ? c.names.bu(c.role.buId) : "All business units"}`}><span className="avatar">{initials}</span><div><b>{c.userName}</b><span>{c.userSub ?? (c.role.buId ? c.names.bu(c.role.buId) : "All business units")}</span></div></div>
        </div>
      </header>
      <div className={"app-layout" + (navOpen ? "" : " is-nav-closed")}>
        {navOpen && <SideNav />}
        <BottomNav />
        <main className="content" id="main">
          <ContextBar />

          {children}
        </main>
      </div>
    </div>
    </HeadContext.Provider>
  );
}

/** The bell: a panel with the newest open alerts; one opens that alert, the footer opens the Alerts list. */
function Notifications() {
  const c = useData();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const out = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", out); document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("mousedown", out); document.removeEventListener("keydown", esc); };
  }, [open]);
  // Limit alerts and scenario rule alerts, newest first. A scenario alert has no page of its own: it opens the list.
  const list = [...c.alertsInScope.filter(c.isOpen).map((a) => ({ limit: a, rule: undefined, day: a.day })), ...c.openRuleAlerts.map((a) => ({ limit: undefined, rule: a, day: a.day }))].sort((a, b) => b.day - a.day);
  const shown = list.slice(0, 6), n = c.openAlerts;
  const toList = () => { setOpen(false); c.setAlertTab("alerts"); c.go("alerts"); };
  const toAlert = (id: string) => {
    setOpen(false); c.setAlertTab("alerts");
    if (c.screen === "alerts") c.deepen("Alerts", true).set("alertId", id); else c.go("alerts")?.set("alertId", id);
  };
  return (
    <div className="notif" ref={ref}>
      <button type="button" className="round-btn" aria-haspopup="dialog" aria-expanded={open} aria-label={`Notifications${n ? `, ${n} open alerts` : ""}`} title="Notifications" onClick={() => setOpen(!open)}>
        <Icon name="bell" size={20} />{n > 0 && <span className="dot" data-open-count>{n > 99 ? "99+" : n}</span>}
      </button>
      {open && (
        <div className="notif-panel" role="dialog" aria-label="Notifications">
          <div className="np-head"><b>Notifications</b><span>{n ? `${n} open alert${n === 1 ? "" : "s"}` : "All caught up"}</span></div>
          {!shown.length ? <p className="np-empty">No open alerts. New ones show here until someone acknowledges them.</p> : (
            <ul>{shown.map(({ limit: a, rule: r }) => (r ? (
              <li key={r.id}><button type="button" onClick={() => { setOpen(false); c.setAlertTab("alerts"); c.go("alerts", true); }}>
                <span className="np-top"><Chip tone={r.direction === "above" ? "warn" : "info"} sm>{r.direction === "above" ? "Above target" : "Below target"}</Chip><span className="np-id">{r.id}</span><span className="np-day">{shortDay(r.day)}</span></span>
                <span className="np-where">{GROUP_LABEL.OPD_ER} · {r.ruleName}</span>
                <span className="np-text">{r.trigger}</span>
              </button></li>
            ) : a && (
              <li key={a.id}><button type="button" onClick={() => toAlert(a.id)}>
                <span className="np-top"><AlertTypeChip t={a.type} sm /><span className="np-id">{a.id}</span><span className="np-day">{shortDay(a.day)}</span></span>
                <span className="np-where">{c.names.account(a.accountId)} · {c.names.bu(a.buId)} · {GROUP_LABEL[a.group]}</span>
                <span className="np-text">{a.trigger}</span>
              </button></li>
            )))}</ul>
          )}
          <button type="button" className="np-all" onClick={toList}>{list.length > shown.length ? `View all ${list.length} open alerts` : "Open Alerts"}<Icon name="chevronRight" size={16} /></button>
        </div>
      )}
    </div>
  );
}

/**
 * Phones: the sections sit in a bar at the bottom of the screen, where a thumb reaches. The first four screens get a button each
 * (five when that is all there is); the rest, and Test tools, are under "More". The side navigation is hidden on phones (app.css).
 */
function BottomNav() {
  const c = useData();
  const [more, setMore] = useState(false);
  const [tools, setTools] = useState(false);
  const items = c.navigation;
  const slots = items.length > 5 ? 4 : items.length;
  const main = items.slice(0, slots), rest = items.slice(slots);
  const hasMore = rest.length > 0 || c.testTools;
  const inMore = rest.some((i) => i.id === c.screen);
  useEffect(() => { setMore(false); }, [c.screen]);
  useEffect(() => {
    if (!more) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setMore(false); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [more]);
  const open = (item: NavigationItem) => (e: React.MouseEvent) => {
    if (e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    setMore(false);
    c.go(item.id as ScreenId, true);
  };
  const badge = (i: NavigationItem) => i.badge && <b className={"bnav-badge " + i.badge.tone}>{i.badge.count}</b>;
  let lastGroup = "";
  return (
    <>
      {tools && <TestTools onClose={() => setTools(false)} />}
      {more && <div className="bnav-scrim" onClick={() => setMore(false)} />}
      {more && (
        <div className="bnav-sheet" role="menu" aria-label="More sections">
          {rest.map((i) => {
            const head = i.group !== lastGroup ? GROUP_META[i.group].label : "";
            lastGroup = i.group;
            return (
              <div key={i.id}>
                {head && <p className="bnav-group">{head}</p>}
                <a href={i.href} role="menuitem" className={"bnav-row" + (c.screen === i.id ? " on" : "")} aria-current={c.screen === i.id ? "page" : undefined} onClick={open(i)}>
                  <Icon name={i.icon} size={20} strokeWidth={1.5} /><span>{i.title}</span>{badge(i)}
                </a>
              </div>
            );
          })}
          {c.testTools && (
            <div>
              <p className="bnav-group">Development</p>
              <button type="button" role="menuitem" className="bnav-row" onClick={() => { setMore(false); setTools(true); }}>
                <Icon name="flow" size={20} strokeWidth={1.5} /><span>Test tools</span><b className="bnav-badge count">{c.live ? "Live" : "Mock"}</b>
              </button>
            </div>
          )}
        </div>
      )}
      <nav className="bnav" aria-label="Sections">
        {main.map((i) => {
          const on = c.screen === i.id;
          return (
            <a key={i.id} href={i.href} className={"bnav-item" + (on ? " on" : "")} aria-current={on ? "page" : undefined} onClick={open(i)}
              aria-label={i.badge ? `${i.title}, ${i.badge.count} ${i.badge.tone === "danger" ? "to acknowledge" : "unmapped codes"}` : undefined}>
              <span className="bnav-ico"><Icon name={i.icon} size={22} strokeWidth={1.5} />{badge(i)}</span>
              <span className="bnav-label">{i.title}</span>
            </a>
          );
        })}
        {hasMore && (
          <button type="button" className={"bnav-item" + (more || inMore ? " on" : "")} aria-expanded={more} aria-haspopup="menu" onClick={() => setMore(!more)}>
            <span className="bnav-ico"><Icon name="more" size={22} strokeWidth={3} />{!more && rest.some((i) => i.badge) && <b className="bnav-badge count">{rest.reduce((n, i) => n + (i.badge?.count || 0), 0)}</b>}</span>
            <span className="bnav-label">More</span>
          </button>
        )}
      </nav>
    </>
  );
}

/** Side navigation (Talent Acquisition `exp020-sidenav`): plain rows, and group rows that expand to indented children. */
function SideNav() {
  const c = useData();
  const current = c.navigation.find((i) => i.id === c.screen)?.group;
  const [open, setOpen] = useState<Set<string>>(() => new Set(current ? [current] : []));
  const [tools, setTools] = useState(false);
  useEffect(() => { if (current) setOpen((s) => (s.has(current) ? s : new Set([...s, current]))); }, [current]);
  const ref = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    // Keep the current row in view when the panel scrolls (vertical) or becomes a strip (narrow screens).
    const nav = ref.current, active = nav?.querySelector<HTMLElement>('[aria-current="page"]');
    if (!nav || !active) return;
    const a = active.getBoundingClientRect(), n = nav.getBoundingClientRect();
    if (a.top < n.top || a.bottom > n.bottom) nav.scrollTop += a.top - n.top - n.height / 2;
    const strip = nav.querySelector("ul");
    if (strip && strip.scrollWidth > strip.clientWidth && (a.left < n.left || a.right > n.right)) strip.scrollLeft += a.left - n.left - 24;
  }, [c.screen, open]);
  const link = (item: NavigationItem, cls: string) => {
    const on = c.screen === item.id;
    return (
      <a href={item.href} className={cls + (on ? (cls === "sidenav-item" ? " is-active" : " is-current") : "")} aria-current={on ? "page" : undefined} title={item.title}
        aria-label={item.badge ? `${item.title}, ${item.badge.count} ${item.badge.tone === "danger" ? "to acknowledge" : "unmapped codes"}` : undefined}
        onClick={(e) => {
          if (e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
          e.preventDefault();
          c.go(item.id as ScreenId, true);
        }}>
        {cls === "sidenav-item" && <Icon name={item.icon} size={20} strokeWidth={1.5} />}
        <span>{item.title}</span>
        {item.badge && <b className={"sidenav-badge " + item.badge.tone}>{item.badge.count}</b>}
      </a>
    );
  };
  return (
    <>{tools && <TestTools onClose={() => setTools(false)} />}
    <nav ref={ref} className="sidenav" id="app-nav" aria-label="Insurance Limit Control sections">
      <ul>
        {c.navTree.map((e) => {
          if (e.kind === "item") return <li key={e.item.id}>{link(e.item, "sidenav-item")}</li>;
          const expanded = open.has(e.id), active = e.id === current;
          const hidden = expanded ? [] : e.children.filter((i) => i.badge);
          return (
            <li key={e.id} className="has-children">
              <button type="button" className={"sidenav-item is-group" + (active ? " is-active" : "")} aria-expanded={expanded}
                onClick={() => setOpen((s) => { const n = new Set(s); if (n.has(e.id)) n.delete(e.id); else n.add(e.id); return n; })}>
                <Icon name={e.icon} size={20} strokeWidth={1.5} /><span>{e.label}</span>
                {hidden.map((i) => <b key={i.id} className={"sidenav-badge " + i.badge!.tone} title={`${i.title}: ${i.badge!.count}`}>{i.badge!.count}</b>)}
                <Icon name={expanded ? "chevronDown" : "chevronRight"} size={14} />
              </button>
              <ul className={"sidenav-children" + (expanded ? "" : " is-closed")}>
                {e.children.map((i) => <li key={i.id}>{link(i, "sidenav-child")}</li>)}
              </ul>
            </li>
          );
        })}
        {c.testTools && <li className="sidenav-foot"><button type="button" className="sidenav-item" onClick={() => setTools(true)}><Icon name="flow" size={20} strokeWidth={1.5} /><span>Test tools</span><b className="sidenav-badge count">{c.live ? "Live" : "Mock"}</b></button></li>}
      </ul>
    </nav></>
  );
}

/** Account, BU, department group and as-of day. The Overview can show "All"; other screens need one rule. */
function ContextBar() {
  const c = useData();
  // Phones: the account, business unit and department fold into one summary row (app.css); this opens them.
  const [open, setOpen] = useState(false);
  useEffect(() => { setOpen(false); }, [c.screen]);
  const s = c.screen, wide = s === "overview" || s === "portfolio";
  // Settings screens have no filter bar, and neither has the Dashboard (the Power BI report has its own filters).
  if (s === "dashboard" || s === "rules" || s === "subscriptions" || s === "settings" || s === "activity" || s === "mapping" || s === "exclusions") return null;
  if (s === "integrations") return <AsOfOnly />;
  const accts = c.data.setup.accounts.filter((a) => a.active);
  const pick = (k: "accountId" | "buId" | "group", v: string) => {
    if (wide) c.setOv({ ...c.ov, [k]: v });
    if (v !== "All") { const n = { ...c.sel, [k]: v }; c.select(n.accountId, n.buId, n.group as LimitGroup); }
  };
  const shownBu = c.role.buId || (wide ? c.ov.buId : c.sel.buId);
  const accountId = wide ? c.ov.accountId : c.sel.accountId, groupId = wide ? c.ov.group : c.sel.group;
  return (
    <>
    <div className={"ctx" + (open ? " ctx-open" : "")}>
      <button type="button" className="ctx-summary" aria-expanded={open} aria-controls="ctx-fields" onClick={() => setOpen(!open)}>
        <Icon name="filter" size={18} strokeWidth={1.6} />
        <span className="ctx-text">{[
          s !== "alerts" || c.perms.insurance ? (accountId === "All" ? "All accounts" : c.names.account(accountId)) : "",
          shownBu === "All" ? "All BUs" : c.names.bu(shownBu),
          groupId === "All" ? "All departments" : GROUP_LABEL[groupId as LimitGroup],
        ].filter(Boolean).join(" · ")}</span>
        <Icon name={open ? "chevronUp" : "chevronDown"} size={16} />
      </button>
      <div className="ctx-fields" id="ctx-fields">
      {s !== "alerts" || c.perms.insurance ? (
        <Select label="Account" search value={wide ? c.ov.accountId : c.sel.accountId} onChange={(v) => pick("accountId", v)} options={(wide ? [["All", "All accounts"] as [string, string]] : []).concat(accts.map((a) => [a.id, a.name] as [string, string]))} />
      ) : null}
      <Select label="Business unit" value={c.role.buId || (wide ? c.ov.buId : c.sel.buId)} disabled={!!c.role.buId} onChange={(v) => pick("buId", v)} options={(wide ? [["All", "All business units"] as [string, string]] : []).concat(c.buChoices.map((b) => [b.id, b.name] as [string, string]))} />
      <Field label="Department" float="fixed">
        <Segmented label="Department" value={wide ? c.ov.group : c.sel.group} onChange={(v) => pick("group", v)} options={((wide ? [["All", "All"]] : []) as [LimitGroup | "All", string][]).concat(LIMIT_GROUPS.map((g) => [g, GROUP_LABEL[g]] as [LimitGroup | "All", string]))} />
      </Field>
      </div>
      <AsOf />
      {c.source === "snapshot"
        ? null
        : <div className="refresh">Last data refresh<b>{fmtDay(c.asof)}, 23:00</b></div>}
    </div>
    {/* After a failed read nothing is known about the unit: only the error is shown. */}
    {!c.linesError && c.noUnitData(shownBu) && <div className="banner" data-no-unit-data style={{ marginBottom: 12 }}><Icon name="info" size={17} /><span><b>No figures for {c.names.bu(shownBu)} yet.</b> The SQL snapshots have no rows for this business unit. Choose All hospitals for the total, or a unit that has figures.</span></div>}
    </>
  );
}
function AsOf() {
  const c = useData();
  const bf = c.data.feed.backfill;
  // Days the data needs a word about get a dot in the calendar (the tooltip says why).
  const note = (d: string) => {
    const n = isoToDay(d), why = [bf && n <= bf[1] ? "Backfill" : "", c.snap && !c.serviceLines && !c.linesLoading && !c.snap.snapshotDays.includes(n) ? "No snapshot" : ""].filter(Boolean);
    return why.length ? why.join(" · ") : undefined;
  };
  const legend = [bf ? "backfilled" : "", c.snap && !c.serviceLines && !c.linesLoading ? "no snapshot" : ""].filter(Boolean).join(" or ");
  // SQL snapshots: As of can move to another month (earlier months, or a newer one that has a snapshot). Never past the newest snapshot.
  const months = !!c.snap && !!c.newest;
  const pick = (d: string) => (months && (isoToDay(d) < 1 || isoToDay(d) > DIM) ? c.openMonth(d) : c.moveTo(isoToDay(d)));
  return (
    <div className="stepper">
        <Button aria-label="Previous day" icon="chevronLeft" disabled={c.asof <= 1 && !months} onClick={() => (c.asof <= 1 ? c.openMonth(iso(0)) : c.moveTo(c.asof - 1))} />
        <DateInput label="As of" value={iso(c.asof)} onChange={pick} min={months ? undefined : iso(1)} max={months ? c.newest! : iso(c.maxDay)} today={iso(c.today)} dayNote={note}
          noteLegend={legend ? `Dotted days: ${legend}.` : undefined} />
        <Button aria-label="Next day" icon="chevronRight" disabled={c.asof >= c.maxDay && !(months && iso(c.asof) < c.newest!)} onClick={() => (c.asof >= c.maxDay ? c.openMonth(iso(c.asof + 1)) : c.moveTo(c.asof + 1))} />
    </div>
  );
}

/**
 * Test tools (mock data only, change 5): the demo controls that used to sit in the header and filter bar.
 * In production the role comes from the user's Dataverse security role and this item is not shown.
 */
export function TestTools({ onClose }: { onClose: () => void }) {
  const c = useData();
  const [confirm, setConfirm] = useState(false);
  return (
    <Modal title="Test tools" sub={c.live ? "Live data: the app reads the Dataverse tables, and the dummy data sets are not available here. Dataverse security roles are not enforced yet: everyone starts as Admin." : ENFORCE_DATAVERSE_ROLES ? "Outside the Power Apps host only. In the host the role comes from the signed-in user's Dataverse security roles and this menu is not shown." : "For development. Dataverse security roles are not enforced yet: everyone starts as Admin. Once they are (src/config/security.ts), the role comes from the signed-in user and this menu is not shown in Power Apps."} icon="flow" onClose={onClose}>
      <div className="fg">
        {c.scenarios.length > 1 && <Select label="Data set" value={c.scenario.id} onChange={(v) => c.changeScenario(v)} options={c.scenarios.map((s) => [s.id, s.label] as [string, string])} />}
        <Select label="Act as (security role)" value={c.roleId} onChange={(v) => c.pickRole(v)} options={c.roles.map((r) => [r.id, r.hint ? `${r.label} · ${r.hint}` : r.label] as [string, string])} />
        {!c.live && <label className="check wide"><input type="checkbox" aria-label="Show later-phase screens" checked={c.laterPhases} onChange={(e) => c.showLaterPhases(e.target.checked)} />Show later-phase screens (Patients, Drivers, Portfolio, Month close, Recovery planning, Integrations, Reschedule list)</label>}
      </div>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        {c.live
          ? <Button icon="refresh" onClick={() => { c.reload(); onClose(); }}>Reload from Dataverse</Button>
          : <>
            <Button icon="refresh" onClick={() => { c.reset(); onClose(); }}>Reset demo</Button>
            <Button icon="next" disabled={c.asof >= c.maxDay} onClick={() => setConfirm(true)}>Run to close</Button>
          </>}
      </div>
      {confirm && <div className="warnbox" role="alert" style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
        <span style={{ flex: 1 }}>Process every remaining day up to {fmtDay(c.maxDay)}{c.maxDay === DIM ? ` and close ${MONTH.name}` : " (last day in this data set)"}. You can move the As-of day back afterwards.</span>
        <Button kind="primary" onClick={() => { setConfirm(false); c.moveTo(c.maxDay); onClose(); }}>Run to {shortDay(c.maxDay)}</Button>
      </div>}
    </Modal>
  );
}
function AsOfOnly() {
  const c = useData();
  return <div className="ctx"><AsOf /><div className="refresh">Last data refresh<b>{fmtDay(c.asof)}, 23:00</b></div></div>;
}
