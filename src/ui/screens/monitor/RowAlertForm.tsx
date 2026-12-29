import { useState } from "react";
import { ALERT_LABEL, ALERTS_GO_TO, RANK, SUBSCRIPTION_TYPE_LABEL } from "../../../domain/constants";
import { audiencePeople, sameSubscription } from "../../../domain/engine/alerts";
import { SOURCE_BU } from "../../../domain/engine/snapshots";
import { avg } from "../../../domain/format";
import type { AlertSubscription, AlertType, LimitStatus, RowAlertDraft } from "../../../domain/types";
import { useData, type LogChange } from "../../../state/AppStore";
import { Button, Chip, LevelChip, Modal, Select } from "../../components/primitives";
import { levelText, nextSubscriptionId, useScopeText } from "../manage/Subscriptions";

/** Level alerts follow the month-to-date status of the row, so only these two alert types apply (the forecast is not calculated per level). */
const WHEN: [AlertType, string][] = [["warning", "Near the limit (Warning)"], ["overLimit", "Above the limit (Over limit)"]];
const WANT: Record<"warning" | "overLimit", LimitStatus> = { warning: "amber", overLimit: "red" };

/**
 * Drill-down › Alert on a row: "Put an alert on Neurology". A short popup that adds one instant subscription scoped to the
 * row: only when to alert (Warning or Over limit). Alerts go to the Insurance team, and the Teams chat is set once, in the flow.
 */
export function RowAlertForm({ draft, onClose }: { draft: RowAlertDraft; onClose: () => void }) {
  const c = useData(), s = c.data.setup, scopeText = useScopeText();
  const { now } = draft, nights = draft.group !== "OPD_ER";
  // The SQL source has no business unit: its rows belong to one pseudo unit ("All hospitals"). That is not a Dataverse business unit, so the subscription is saved for all business units.
  const buId = draft.buId === SOURCE_BU.id ? "All" : draft.buId;
  // Alerts go to the Insurance team: nobody is chosen here.
  const [when, setWhen] = useState<"warning" | "overLimit">(now.exact && now.status === "red" ? "overLimit" : "warning");
  const who = audiencePeople(ALERTS_GO_TO, c.people, buId);
  const names = who.map((p) => p.name);

  // What saving does today, in the words of the alert engine: a rise into the chosen level raises one alert.
  const want = WANT[when];
  // Said only when it changes what happens on Save.
  const helper = !now.exact || now.status === "nodata" ? null
    : now.status === want ? "Already at this level: the alert is raised when you save."
    : RANK[now.status] > RANK[want] ? "Already above this level: no alert is raised now."
    : null;

  // The same alert is already subscribed (same row and Send when): saving again would only send it twice.
  const same = sameSubscription(s.subscriptions, { id: "", accountId: draft.accountId, buId, group: draft.group, scope: Object.fromEntries(Object.entries(draft.scope).filter(([, v]) => !!v)), sendWhen: when });

  const save = async () => {
    if (same) return;
    const record: AlertSubscription = {
      id: nextSubscriptionId(s.subscriptions), type: "instant", accountId: draft.accountId, buId, group: draft.group,
      scope: Object.fromEntries(Object.entries(draft.scope).filter(([, v]) => !!v)), sendWhen: when, people: who.map((p) => p.id),
      teamsLink: "", time: "", active: true, fromDay: c.asof,
    };
    const row: LogChange = {
      event: "Subscription added", recordType: "Alert subscription", record: record.id, field: "Subscription", old: "",
      new: [SUBSCRIPTION_TYPE_LABEL.instant, scopeText(record) + " · " + levelText(record.scope), ALERT_LABEL[when], names.join(", ") || "—"].join(" · "), note: "",
    };
    if (await c.saveSetup([{ kind: "upsert", collection: "subscriptions", record }], [row], "Alert added")) onClose();
  };

  return (
    <Modal title={`Put an alert on ${draft.name}`} onClose={onClose} foot={<Button kind="primary" disabled={!!same} onClick={save}>Save alert</Button>}>
      <div data-row-alert>
        <p><b>{scopeText(draft)}</b>{draft.path && draft.path !== draft.name && <b> · {draft.path}</b>}</p>
        <p data-row-alert-now style={{ marginTop: 8 }}>Now: {!now.exact ? <Chip tone="muted" sm>No status</Chip>
          : now.status === "nodata" ? <LevelChip s="nodata" nights={nights} />
          : <><LevelChip s={now.status} nights={nights} /> average {avg(now.avg)} · limit {avg(now.limit)}</>}</p>
      </div>
      {!(draft.group === "OPD_ER" && draft.scope.doc && draft.scope.svc) && <p className="note" data-row-alert-level>This level is raised by <b>Refresh now</b> on the Alerts page. The daily flow does not check it yet: it only checks one service of one doctor, on the OPD & ER limit.</p>}
      <div className="fg">
        <Select wide label="Alert when the average is" value={when} onChange={(x) => setWhen(x as "warning" | "overLimit")} options={WHEN} />
      </div>
      {same ? <p className="note" data-row-alert-same><b>{same.id}</b> already sends this alert. Choose the other level, or edit {same.id} in Alerts › Subscriptions.</p>
        : helper && <p className="note" data-row-alert-note>{helper}</p>}
    </Modal>
  );
}
