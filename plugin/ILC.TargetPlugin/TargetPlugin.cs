using System;
using System.Collections.Generic;
using System.Globalization;
using Microsoft.Xrm.Sdk;
using Microsoft.Xrm.Sdk.Messages;
using Microsoft.Xrm.Sdk.Query;

namespace ILC.TargetPlugin
{
    /// <summary>
    /// Calculates the OPD and ER targets on the server and writes the ilc_target rows. It is the only writer of that
    /// table: the app and the flows only read it. The setting TargetsCalculatedFor is written last, when every row is saved.
    /// Step: Update of ilc_generalsetting, filtering attribute ilc_value, PostOperation, asynchronous,
    /// with a pre image "PreImage" holding ilc_name. It runs when the DataLoadedOn setting changes.
    /// </summary>
    public class TargetPlugin : PluginBase
    {
        const int OpdErRuleGroup = 100000000;       // ilc_limitrule.ilc_limitgroup "OPD & ER"
        const string TargetClass = "OPDER";
        const int BatchSize = 100;
        const int OpdErExclusionGroup = 100000000;  // ilc_exclusioncode.ilc_limitgroup "OPD & ER"

        public TargetPlugin(string unsecureConfiguration, string secureConfiguration) : base(typeof(TargetPlugin)) { }

        protected override void ExecuteDataversePlugin(ILocalPluginContext local)
        {
            var context = local.PluginExecutionContext;
            var service = local.PluginUserService;

            var target = context.InputParameters.Contains("Target") ? context.InputParameters["Target"] as Entity : null;
            if (target == null || !context.PreEntityImages.Contains("PreImage")) return;
            if (context.PreEntityImages["PreImage"].GetAttributeValue<string>("ilc_name") != "DataLoadedOn") return;

            var value = (target.GetAttributeValue<string>("ilc_value") ?? "").Trim();
            DateTime day;
            if (!DateTime.TryParseExact(value, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.AssumeUniversal | DateTimeStyles.AdjustToUniversal, out day))
                throw new InvalidPluginExecutionException("DataLoadedOn is \"" + value + "\", not a date like 2026-12-27.");

            var calculatedFor = SettingId(service, "TargetsCalculatedFor");

            // The limit rule in force on that day.
            var rule = Rule(service, day);
            if (rule == null) throw new InvalidPluginExecutionException("No active OPD & ER limit rule on " + value + ".");
            var account = rule.GetAttributeValue<EntityReference>("ilc_account").Id;
            var unit = rule.GetAttributeValue<EntityReference>("ilc_businessunit");  // empty = all business units
            var limit = Number(rule, "ilc_limitamount");

            var excluded = Exclusions(service, account);
            var monthStart = new DateTime(day.Year, day.Month, 1, 0, 0, 0, DateTimeKind.Utc);
            var lines = Lines(service, monthStart, day, account, unit, excluded);
            var past = new List<List<Line>>();
            for (var back = 3; back >= 1; back--)
            {
                var start = monthStart.AddMonths(-back);
                past.Add(Lines(service, start, start.AddMonths(1).AddDays(-1), account, unit, excluded));
            }
            local.TracingService.Trace("Lines: month {0}, past {1}/{2}/{3}", lines.Count, past[0].Count, past[1].Count, past[2].Count);

            Save(service, TargetCalculator.Rows(lines, past, limit), day);

            // Last, so this day is only announced when all its rows are saved. The plugin starts again on this update and
            // stops at the name check above.
            var done = new Entity("ilc_generalsetting", calculatedFor);
            done["ilc_value"] = value;
            service.Update(done);
        }

        static Guid SettingId(IOrganizationService service, string name)
        {
            var q = new QueryExpression("ilc_generalsetting") { ColumnSet = new ColumnSet(false), TopCount = 1 };
            q.Criteria.AddCondition("ilc_name", ConditionOperator.Equal, name);
            var found = service.RetrieveMultiple(q).Entities;
            if (found.Count == 0) throw new InvalidPluginExecutionException("The System setting " + name + " is missing.");
            return found[0].Id;
        }

        static Entity Rule(IOrganizationService service, DateTime day)
        {
            var q = new QueryExpression("ilc_limitrule") { ColumnSet = new ColumnSet("ilc_account", "ilc_businessunit", "ilc_limitamount", "ilc_effectiveto") };
            q.Criteria.AddCondition("statecode", ConditionOperator.Equal, 0);
            q.Criteria.AddCondition("ilc_limitgroup", ConditionOperator.Equal, OpdErRuleGroup);
            q.Criteria.AddCondition("ilc_account", ConditionOperator.NotNull);
            q.Criteria.AddCondition("ilc_effectivefrom", ConditionOperator.OnOrBefore, day);
            q.AddOrder("ilc_effectivefrom", OrderType.Descending);
            foreach (var r in service.RetrieveMultiple(q).Entities)
            {
                var to = r.GetAttributeValue<DateTime?>("ilc_effectiveto");
                if (to == null || day.Date <= to.Value.Date) return r;
            }
            return null;
        }

        static HashSet<string> Exclusions(IOrganizationService service, Guid account)
        {
            var q = new QueryExpression("ilc_exclusioncode") { ColumnSet = new ColumnSet("ilc_code", "ilc_deactivate") };
            q.Criteria.AddCondition("statecode", ConditionOperator.Equal, 0);
            q.Criteria.AddCondition("ilc_accountid", ConditionOperator.Equal, account);
            q.Criteria.AddCondition("ilc_limitgroup", ConditionOperator.Equal, OpdErExclusionGroup);
            var codes = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            foreach (var e in ReadAll(service, q))
            {
                var code = Text(e, "ilc_code");
                if (code.Length > 0 && !e.GetAttributeValue<bool>("ilc_deactivate")) codes.Add(code);
            }
            return codes;
        }

        static List<Line> Lines(IOrganizationService service, DateTime from, DateTime to, Guid account, EntityReference unit, HashSet<string> excluded)
        {
            var q = new QueryExpression("ilc_serviceline")
            {
                ColumnSet = new ColumnSet("ilc_patientcode", "ilc_visitclassification", "ilc_mainvisit", "ilc_visitdoctor", "ilc_companyshare", "ilc_productcode")
            };
            q.Criteria.AddCondition("statecode", ConditionOperator.Equal, 0);
            q.Criteria.AddCondition("ilc_visitclassification", ConditionOperator.In, "Outpatient", "ER");
            q.Criteria.AddCondition("ilc_servicedate", ConditionOperator.GreaterEqual, from);
            q.Criteria.AddCondition("ilc_servicedate", ConditionOperator.LessThan, to.AddDays(1));
            SameOrEmpty(q, "ilc_account", account);
            if (unit != null) SameOrEmpty(q, "ilc_businessunit", unit.Id);

            var lines = new List<Line>();
            foreach (var e in ReadAll(service, q))
            {
                var code = Text(e, "ilc_productcode");
                lines.Add(new Line
                {
                    Patient = e.GetAttributeValue<string>("ilc_patientcode") ?? "",
                    Er = e.GetAttributeValue<string>("ilc_visitclassification") == "ER",
                    Spec = Text(e, "ilc_mainvisit"),
                    Doc = Text(e, "ilc_visitdoctor"),
                    Charge = code.Length > 0 && excluded.Contains(code) ? 0 : Number(e, "ilc_companyshare")
                });
            }
            return lines;
        }

        static void Save(IOrganizationService service, List<TargetRow> rows, DateTime day)
        {
            var q = new QueryExpression("ilc_target") { ColumnSet = new ColumnSet("ilc_key", "ilc_isactive", "ilc_plugintarget") };
            q.Criteria.AddCondition("ilc_class", ConditionOperator.Equal, TargetClass);
            var saved = new Dictionary<string, Entity>(StringComparer.OrdinalIgnoreCase);
            foreach (var e in ReadAll(service, q)) saved[e.GetAttributeValue<string>("ilc_key") ?? ""] = e;

            var updates = new List<Entity>();
            var creates = new List<Entity>();

            var fresh = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            foreach (var r in rows)
            {
                var key = r.Level + "|" + TargetClass + "|" + r.Spec + "|" + r.Name;
                if (key.Length > 400) key = key.Substring(0, 400);
                if (!fresh.Add(key)) continue;

                var row = new Entity("ilc_target");
                row["ilc_plugintarget"] = r.Share.HasValue ? (object)Money2(r.Share.Value) : null;
                row["ilc_plugintargetperpatient"] = r.Share.HasValue && r.Patients > 0 ? (object)Money2(r.Share.Value / r.Patients) : null;
                row["ilc_patients"] = r.Patients;
                row["ilc_charge"] = Money2(r.Charge);
                row["ilc_average"] = r.Patients > 0 ? (object)Money2(r.Charge / r.Patients) : null;
                row["ilc_abovetarget"] = r.Share.HasValue ? (object)Money2(r.Charge - r.Share.Value) : null;
                row["ilc_calculatedfor"] = day;
                row["ilc_isactive"] = true;

                Entity old;
                if (saved.TryGetValue(key, out old))
                {
                    row.Id = old.Id;
                    updates.Add(row);
                }
                else
                {
                    row["ilc_key"] = key;
                    row["ilc_level"] = r.Level;
                    row["ilc_class"] = TargetClass;
                    row["ilc_specialty"] = r.Spec;
                    row["ilc_targetname"] = r.Name;
                    creates.Add(row);
                }
            }

            // Rows of an earlier day that are no longer there become inactive and keep no old target.
            foreach (var old in saved)
            {
                if (fresh.Contains(old.Key)) continue;
                if (old.Value.GetAttributeValue<bool?>("ilc_isactive") == false && !old.Value.Contains("ilc_plugintarget")) continue;
                var row = new Entity("ilc_target", old.Value.Id);
                row["ilc_plugintarget"] = null;
                row["ilc_plugintargetperpatient"] = null;
                row["ilc_abovetarget"] = null;
                row["ilc_isactive"] = false;
                updates.Add(row);
            }

            SaveMany(service, "UpdateMultiple", updates);
            SaveMany(service, "CreateMultiple", creates);
        }

        /// <summary>Saves rows in batches: one call for each row could pass the two minutes a plugin may run.</summary>
        static void SaveMany(IOrganizationService service, string message, List<Entity> rows)
        {
            for (var i = 0; i < rows.Count; i += BatchSize)
            {
                var part = rows.GetRange(i, Math.Min(BatchSize, rows.Count - i));
                var request = new OrganizationRequest(message);
                request["Targets"] = new EntityCollection(part) { EntityName = "ilc_target" };
                service.Execute(request);
            }
        }

        static void SameOrEmpty(QueryExpression q, string column, Guid id)
        {
            var f = q.Criteria.AddFilter(LogicalOperator.Or);
            f.AddCondition(column, ConditionOperator.Equal, id);
            f.AddCondition(column, ConditionOperator.Null);
        }

        static IEnumerable<Entity> ReadAll(IOrganizationService service, QueryExpression q)
        {
            q.PageInfo = new PagingInfo { Count = 5000, PageNumber = 1 };
            while (true)
            {
                var page = service.RetrieveMultiple(q);
                foreach (var e in page.Entities) yield return e;
                if (!page.MoreRecords) yield break;
                q.PageInfo.PageNumber++;
                q.PageInfo.PagingCookie = page.PagingCookie;
            }
        }

        static string Text(Entity e, string name)
        {
            return (e.GetAttributeValue<string>(name) ?? "").Trim();
        }

        static double Number(Entity e, string name)
        {
            object v;
            if (!e.Attributes.TryGetValue(name, out v) || v == null) return 0;
            var money = v as Money;
            return money != null ? (double)money.Value : Convert.ToDouble(v, CultureInfo.InvariantCulture);
        }

        static decimal Money2(double n)
        {
            return Math.Round((decimal)n, 2, MidpointRounding.AwayFromZero);
        }
    }
}
