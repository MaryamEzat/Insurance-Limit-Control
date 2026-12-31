import { useState, type ComponentType } from "react";
import type { ScreenId } from "./domain/permissions";
import { AppProvider, useApp } from "./state/AppStore";
import { Icon } from "./ui/icons";
import { ErrorBoundary } from "./ui/ErrorBoundary";
import { Shell, TestTools } from "./ui/shell/Shell";
import { ILC_ROLE_NAMES } from "./domain/securityRoles";
import { Button, Card, Empty } from "./ui/components/primitives";
import { Overview } from "./ui/screens/monitor/Overview";
import { LimitStatus } from "./ui/screens/monitor/LimitStatus";
import { DrillDown } from "./ui/screens/monitor/DrillDown";
import { Dashboard } from "./ui/screens/monitor/Dashboard";
import { Patients } from "./ui/screens/monitor/Patients";
import { Drivers } from "./ui/screens/monitor/Drivers";
import { Portfolio } from "./ui/screens/monitor/Portfolio";
import { MonthClose } from "./ui/screens/monitor/MonthClose";
import { Actions, Alerts } from "./ui/screens/act/Alerts";
import { ActionForm } from "./ui/screens/act/ActionForms";
import { ActionTray } from "./ui/screens/act/ActionTray";
import { ActionCenter, Execution, Opportunities, Scenarios } from "./ui/screens/plan/Planning";
import { Advisor, DecisionFlow, Learning } from "./ui/screens/plan/Insight";
import { LimitRules } from "./ui/screens/manage/LimitRules";
import { RowAlertForm } from "./ui/screens/monitor/RowAlertForm";
import { SystemSettings } from "./ui/screens/manage/SystemSettings";
import { ActivityLog } from "./ui/screens/manage/ActivityLog";
import { Mapping } from "./ui/screens/manage/Mapping";
import { Exclusions } from "./ui/screens/manage/Exclusions";
import { Integrations } from "./ui/screens/manage/Integrations";

const SCREEN: Record<ScreenId, ComponentType> = {
  overview: Overview, status: LimitStatus, drill: DrillDown, alerts: Alerts, actions: Actions, dashboard: Dashboard,
  rules: LimitRules, subscriptions: Alerts, settings: SystemSettings, activity: ActivityLog, mapping: Mapping, exclusions: Exclusions,
  patients: Patients, drivers: Drivers, portfolio: Portfolio, close: MonthClose,
  flow: DecisionFlow, scenarios: Scenarios, plan: ActionCenter, opportunities: Opportunities, execution: Execution, learning: Learning, advisor: Advisor,
  integrations: Integrations,
};

/** A role with no screens (Contact Center in Phase 1) receives alerts in Teams only. */
function NoScreens() {
  const c = useApp();
  return <Card><Empty title="Nothing to open here yet" icon="bell">As {c.role.label}, you receive alerts in Teams through Alert subscriptions. There are no screens for your role in Phase 1.</Empty></Card>;
}

/**
 * The signed-in user has none of the three Insurance Limit Control security roles (or they could not be read).
 * Shown without the app shell, so no figures, filters or alert counts are visible.
 */
function NoAccess() {
  const c = useApp();
  const [tools, setTools] = useState(false);
  const check = c.auth.roleCheck;
  return (
    <div className="loading" data-no-access>
      <div className="card" style={{ maxWidth: 620, textAlign: "left" }}>
        <div style={{ display: "flex", gap: 10, alignItems: "center" }}><Icon name="lock" size={22} /><h2 style={{ margin: 0 }}>You do not have access to Insurance Limit Control</h2></div>
        <p className="note" style={{ marginTop: 10 }}>
          {check.ok
            ? <>Signed in as <b>{c.userName}</b>, without an Insurance Limit Control security role.</>
            : <>Signed in as <b>{c.userName}</b>. {check.reason}</>}
        </p>
        <p style={{ marginTop: 10 }}>Ask your Power Platform administrator to assign you one of these Dataverse security roles:</p>
        <ul style={{ margin: "6px 0 0 18px" }}>
          <li><b>{ILC_ROLE_NAMES.admin}</b>: everything, including Settings</li>
          <li><b>{ILC_ROLE_NAMES.analyst}</b>: monitoring, alerts and actions</li>
          <li><b>{ILC_ROLE_NAMES.viewer}</b>: monitoring, read only</li>
        </ul>
        <p className="note" style={{ marginTop: 10 }}>A new role takes effect the next time you open the app.</p>
        {c.testTools && c.data && <div style={{ marginTop: 14 }}><Button icon="flow" onClick={() => setTools(true)}>Test tools</Button></div>}
      </div>
      {tools && <TestTools onClose={() => setTools(false)} />}
    </div>
  );
}

function Root() {
  const c = useApp();
  if (c.noAccess) return <NoAccess />;
  if (c.error) return <div className="loading"><div className="card" style={{ maxWidth: 560 }}><h2>Insurance Limit Control could not load</h2><p className="note" style={{ marginTop: 8 }}>{c.error}</p><div style={{ marginTop: 12 }}><Button kind="primary" icon="refresh" onClick={c.reload}>Try again</Button></div></div></div>;
  if (c.loading || !c.data || !c.base) return <div className="loading"><div><div className="spinner" /><p>Loading Insurance Limit Control…</p></div></div>;
  const screen = c.perms.screens.includes(c.screen) ? c.screen : c.perms.screens[0];
  const V = screen ? SCREEN[screen] : NoScreens;
  // These screens show figures from the service lines; showing the summary figures meanwhile would be misleading.
  const needsLines = ["status", "drivers", "drill", "patients", "overview", "actions"].includes(screen || "");
  // The Inpatient lines come after the OPD & ER lines. Overview and Actions show every group, so they wait for both.
  const needsInpatient = needsLines && (c.sel.group !== "OPD_ER" || screen === "overview" || screen === "actions");
  const waits = needsLines && (c.linesLoading || (needsInpatient && c.inpLoading));
  // With no lines there is nothing to show: say so instead of showing zeros.
  const problem = (needsLines && c.linesError) || (needsInpatient && c.inpError) || "";
  return (
    <>
      <Shell><ErrorBoundary key={c.entry}>{problem ? <div className="card" role="alert"><h2>The service lines could not be loaded</h2><p className="note" style={{ marginTop: 8 }}>{problem}</p><div style={{ marginTop: 12 }}><Button kind="primary" icon="refresh" onClick={c.reload}>Try again</Button></div></div> : waits ? <div className="loading"><div><div className="spinner" /><p>{c.linesLoading ? "Loading the service lines…" : "Loading the inpatient lines…"}</p></div></div> : <V key={`${c.scenario.id}-${screen}`} />}</ErrorBoundary></Shell>
      {c.actionDraft && <ActionForm pre={c.actionDraft} onClose={() => c.setActionDraft(null)} />}
      <ActionTray />
      {c.subscriptionDraft && <RowAlertForm draft={c.subscriptionDraft} onClose={() => c.setSubscriptionDraft(null)} />}
      <div aria-live="polite">{c.toast && <div className={"toast" + (/failed|could not|switched off|permission/i.test(c.toast) ? " bad" : "")} role="status"><Icon name={/failed|could not|switched off|permission/i.test(c.toast) ? "alert" : "checkCircle"} size={18} /><span>{c.toast}</span></div>}</div>
    </>
  );
}

export default function App() {
  return <ErrorBoundary><AppProvider><Root /></AppProvider></ErrorBoundary>;
}
