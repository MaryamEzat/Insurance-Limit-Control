/**
 * Stands in for src/config/dataverseTables.ts in the UX PROTOTYPE build (npm run build:prototype). The Integrations
 * screen (a later-phase screen) lists these rows; the prototype shows illustrative ones, with no real table names.
 */
import type * as Real from "../config/dataverseTables";

type TableRef = Real.TableRef;

export const DATAVERSE_TABLES: Record<string, TableRef> = {
  chargeSummary: { purpose: "Daily cumulative charge per account, business unit and department (dummy rows in the prototype).", logicalName: "example_daily_charge", features: ["10 Overview", "11 Limit status", "Alerts"], status: "connected" },
  chargeDetails: { purpose: "The same figures by specialty, doctor and diagnosis, for the Drill-down.", logicalName: "example_daily_charge_details", features: ["12 Drill-down"], status: "connected" },
  account: { purpose: "Insurance account, read only.", logicalName: "example_account", features: ["01"], status: "connected" },
  limitRule: { purpose: "Limit per account, business unit and limit group, with the warning and over-limit levels and validity dates.", logicalName: "example_limit_rule", features: ["02", "03"], status: "connected" },
  alertSubscription: { purpose: "Who receives which alerts and daily summaries, and where (e-mail, Teams).", logicalName: "example_alert_subscription", features: ["B4b"], status: "connected" },
  actionType: { purpose: "List of actions people can choose from (owner team, direction, default due days).", logicalName: "example_action_type", features: ["05"], status: "connected" },
  generalSetting: { purpose: "System settings as key and value rows.", logicalName: "example_setting", features: ["B4c"], status: "connected" },
  activityLog: { purpose: "Activity log: changes, alerts raised and acknowledged, actions, messages sent. Append only.", logicalName: "example_activity_log", features: ["B4d"], status: "connected" },
  dailyStatus: { purpose: "Result per limit rule per day.", logicalName: "example_daily_status", features: ["10", "11", "12"], status: "connected" },
  alert: { purpose: "Alert raised for a daily result. Open until acknowledged.", logicalName: "example_alert", features: ["30", "B8"], status: "connected" },
  action: { purpose: "Task for a team with due date, status, assigned person and outcome.", logicalName: "example_action", features: ["31", "32"], status: "connected" },
  careUnit: { purpose: "Care unit (clinic, ER, ward, ICU) with its source code and department.", logicalName: null, features: ["INP/ICU attribution"], status: "being-created" },
  monthClose: { purpose: "Frozen month figures (Phase 2).", logicalName: null, features: ["50"], status: "being-created" },
  recoveryPlan: { purpose: "Approved recovery plan versions and saved scenarios.", logicalName: null, features: ["Recovery planning"], status: "being-created" },
  appointment: { purpose: "Booking from the source system.", logicalName: null, features: ["33", "52"], status: "dotcare-feed" },
};
