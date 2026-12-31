using System;
using System.Collections.Generic;
using System.Linq;

namespace ILC.TargetPlugin
{
    /// <summary>One service line of a limit. Charge is the company share, already 0 for an excluded code.</summary>
    public class Line
    {
        /// <summary>What the limit counts: the patient for OPD and ER, the night (patient and date) for INP and ICU.</summary>
        public string Patient = "";
        /// <summary>OPD, ER, INP or ICU.</summary>
        public string Dept = "";
        public string Spec = "";
        public string Doc = "";
        public double Charge;
    }

    public class TargetRow
    {
        public string Level;   // Department, Specialty or Doctor
        public string Spec;    // the specialty; for a department row the department
        public string Name;
        public int Patients;
        public double Charge;
        public double? Share;  // the share of the limit total, null when the row has no target
    }

    /// <summary>
    /// The only calculation of the targets: the app reads the saved result. No Dataverse code here.
    /// The limit total (patients so far x limit; nights for INP and ICU) is split one level at a time, department, specialty, doctor, by
    /// weight = patients x normal average. The normal average is charge / patients of the past months (patients are
    /// counted per month); with fewer than MinHistoryPatients the average of the level above is used.
    /// </summary>
    public static class TargetCalculator
    {
        const int MinHistoryPatients = 10;

        class Node
        {
            public string Key, Parent, Dept, Spec, Doc;
            public readonly HashSet<string> Patients = new HashSet<string>(StringComparer.Ordinal);
            public double Charge;
        }

        class Share { public string Dept, Spec, Doc; public double Amount; }

        /// <summary>Department, specialty and doctor of one month, with the patients and charge of each.</summary>
        static Dictionary<string, Node> Tree(IEnumerable<Line> lines)
        {
            var map = new Dictionary<string, Node>(StringComparer.Ordinal);
            foreach (var l in lines)
            {
                var dept = l.Dept;
                var specKey = dept + "|" + l.Spec;
                Add(map, l, dept, "", dept, null, null);
                Add(map, l, specKey, dept, dept, l.Spec, null);
                Add(map, l, specKey + "|" + l.Doc, specKey, dept, l.Spec, l.Doc);
            }
            return map;
        }

        static void Add(Dictionary<string, Node> map, Line l, string key, string parent, string dept, string spec, string doc)
        {
            Node n;
            if (!map.TryGetValue(key, out n)) map[key] = n = new Node { Key = key, Parent = parent, Dept = dept, Spec = spec, Doc = doc };
            if (l.Patient.Length > 0) n.Patients.Add(l.Patient);
            n.Charge += l.Charge;
        }

        static List<Share> Shares(List<Line> lines, List<List<Line>> past, double limit)
        {
            var history = new Dictionary<string, Tuple<int, double>>(StringComparer.Ordinal);
            var trees = past.Select(m => Tree(m)).ToList();
            foreach (var n in trees.SelectMany(t => t.Values))
            {
                Tuple<int, double> h;
                if (!history.TryGetValue(n.Key, out h)) h = Tuple.Create(0, 0d);
                history[n.Key] = Tuple.Create(h.Item1 + n.Patients.Count, h.Item2 + n.Charge);
            }

            var children = Tree(lines).Values.ToLookup(n => n.Parent, StringComparer.Ordinal);
            var result = new List<Share>();

            Action<double, string, double?> split = null;
            split = (amount, parent, above) =>
            {
                var items = children[parent].Select(n =>
                {
                    Tuple<int, double> h;
                    double? normal = history.TryGetValue(n.Key, out h) && h.Item1 >= MinHistoryPatients ? h.Item2 / h.Item1 : above;
                    return new { Node = n, Normal = normal };
                }).ToList();
                var sum = items.Sum(x => x.Node.Patients.Count * (x.Normal ?? 0));
                foreach (var x in items)
                {
                    if (sum == 0 || x.Normal == null) continue;
                    var share = amount * x.Node.Patients.Count * x.Normal.Value / sum;
                    if (x.Node.Spec != null) result.Add(new Share { Dept = x.Node.Dept, Spec = x.Node.Spec, Doc = x.Node.Doc, Amount = share });
                    split(share, x.Node.Key, x.Normal);
                }
            };

            var all = lines.Select(l => l.Patient).Where(p => p.Length > 0).Distinct(StringComparer.Ordinal).Count();
            var roots = trees.SelectMany(t => t.Values).Where(n => n.Parent.Length == 0).ToList();
            var count = roots.Sum(n => n.Patients.Count);
            split(all * limit, "", count > 0 ? roots.Sum(n => n.Charge) / count : (double?)null);
            return result;
        }

        public static List<TargetRow> Rows(List<Line> lines, List<List<Line>> past, double limit, params string[] departments)
        {
            past = past.Where(m => m.Count > 0).ToList();
            var shares = past.Count > 0 ? Shares(lines, past, limit) : new List<Share>();

            Func<Func<Share, bool>, double?> sum = pick =>
            {
                var mine = shares.Where(pick).ToList();
                return mine.Count > 0 ? mine.Sum(s => s.Amount) : (double?)null;
            };
            Func<IEnumerable<Line>, int> patients = ls => ls.Select(l => l.Patient).Where(p => p.Length > 0).Distinct(StringComparer.Ordinal).Count();

            var rows = new List<TargetRow>();
            foreach (var dept in departments)
            {
                var mine = lines.Where(l => l.Dept == dept).ToList();
                if (patients(mine) > 0 || mine.Sum(l => l.Charge) != 0)
                    rows.Add(new TargetRow { Level = "Department", Spec = dept, Name = dept, Patients = patients(mine), Charge = mine.Sum(l => l.Charge), Share = sum(s => s.Dept == dept && s.Doc == null) });
            }
            foreach (var spec in lines.GroupBy(l => l.Spec, StringComparer.Ordinal))
            {
                rows.Add(new TargetRow { Level = "Specialty", Spec = spec.Key, Name = spec.Key, Patients = patients(spec), Charge = spec.Sum(l => l.Charge), Share = sum(s => s.Spec == spec.Key && s.Doc == null) });
                foreach (var doc in spec.GroupBy(l => l.Doc, StringComparer.Ordinal))
                    rows.Add(new TargetRow { Level = "Doctor", Spec = spec.Key, Name = doc.Key, Patients = patients(doc), Charge = doc.Sum(l => l.Charge), Share = sum(s => s.Spec == spec.Key && s.Doc == doc.Key) });
            }
            return rows;
        }
    }
}
