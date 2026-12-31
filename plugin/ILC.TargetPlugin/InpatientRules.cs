using System;
using System.Collections.Generic;
using System.Linq;

namespace ILC.TargetPlugin
{
    /// <summary>One Inpatient service line, as it is in the source.</summary>
    public class StayLine
    {
        public string Patient = "";
        public string Visit = "";
        public DateTime At;
        public string Room = "";
        public string Svc = "";
        public string Code = "";
        public string Class = "";
        public double? Price;
        public double Share;
        public bool Excluded;  // its code is on the exclusion list: not charged, its night still counts
        public string Spec = "";
        public string Doc = "";
    }

    /// <summary>
    /// The INP and ICU rules, the same ones the app uses (splitInpatient and withMonthBefore in
    /// src/domain/engine/serviceLines.ts). Change both together, or a target no longer belongs to the charge beside it.
    /// </summary>
    public static class InpatientRules
    {
        static readonly HashSet<string> IcuRooms = new HashSet<string> { "ICU", "CCU", "PICU", "NICU", "SICU", "CCU ISOLATION" };
        /// <summary>Not stated in the contract: in neither limit until Bupa confirms them in writing.</summary>
        static readonly HashSet<string> PendingRooms = new HashSet<string> { "IMCU", "NURSERY", "ISOLATION", "ICU ISOLATION" };
        const double MedicinePriceCap = 500;

        class Visit
        {
            public bool Package, Paid;
            public readonly Dictionary<DateTime, bool> Days = new Dictionary<DateTime, bool>();  // Accommodation date, paid or not
            public bool? LastBefore;   // the month before: was its newest Accommodation date paid
            public string RoomBefore;  // and the room of its newest paid night
        }

        static string UnitOf(string room)
        {
            var r = room.Trim().ToUpperInvariant();
            return PendingRooms.Contains(r) ? "PENDING" : IcuRooms.Contains(r) ? "ICU" : "INP";
        }

        static bool IsNight(StayLine l) { return l.Svc == "Accommodation"; }
        static bool IsPaidNight(StayLine l) { return IsNight(l) && l.Share > 0; }
        static bool IsPackage(StayLine l) { return l.Class == "Packages" || l.Code.StartsWith("PK", StringComparison.OrdinalIgnoreCase); }
        static string VisitOf(StayLine l) { return l.Visit.Length > 0 ? l.Visit : l.Patient; }

        /// <summary>
        /// The lines of one unit, "INP" or "ICU", for the calculator. The counting unit is the night (patient and date),
        /// empty on a day without a paid night. `before` holds the lines of the month before.
        /// </summary>
        public static List<Line> Lines(List<StayLine> lines, List<StayLine> before, string unit)
        {
            var visits = new Dictionary<string, Visit>(StringComparer.Ordinal);
            foreach (var l in lines)
            {
                Visit v;
                if (!visits.TryGetValue(VisitOf(l), out v)) visits[VisitOf(l)] = v = new Visit();
                if (IsPackage(l)) v.Package = true;
                if (!IsNight(l)) continue;
                bool was;
                v.Days.TryGetValue(l.At.Date, out was);
                v.Days[l.At.Date] = was || IsPaidNight(l);
                if (IsPaidNight(l)) v.Paid = true;
            }
            foreach (var stay in before.Where(l => l.Visit.Length > 0 && visits.ContainsKey(l.Visit)).GroupBy(l => l.Visit, StringComparer.Ordinal))
            {
                var v = visits[stay.Key];
                if (stay.Any(IsPackage)) v.Package = true;
                var nights = stay.Where(IsNight).ToList();
                if (nights.Count == 0) continue;
                var last = nights.Max(l => l.At.Date);
                v.LastBefore = nights.Any(l => l.At.Date == last && IsPaidNight(l));
                var paid = nights.Where(IsPaidNight).OrderBy(l => l.At).LastOrDefault();
                if (paid != null) { v.Paid = true; v.RoomBefore = paid.Room; }
            }

            // Patient, date, unit: the later paid Accommodation of a date decides.
            var stays = new Dictionary<string, SortedDictionary<DateTime, string>>(StringComparer.Ordinal);
            foreach (var l in lines.Where(IsPaidNight).OrderBy(l => l.At))
            {
                SortedDictionary<DateTime, string> mine;
                if (!stays.TryGetValue(l.Patient, out mine)) stays[l.Patient] = mine = new SortedDictionary<DateTime, string>();
                mine[l.At.Date] = UnitOf(l.Room);
            }

            var result = new List<Line>();
            foreach (var l in lines)
            {
                var v = visits[VisitOf(l)];
                var day = l.At.Date;
                if (IsPackage(l)) continue;
                if (v.Package)
                {
                    // A day without an Accommodation line follows the day before.
                    var known = v.Days.Where(d => d.Key <= day).OrderBy(d => d.Key).Select(d => (bool?)d.Value).LastOrDefault();
                    if (!(known ?? v.LastBefore ?? false)) continue;
                }
                else if (!v.Paid) continue;  // one-day case

                SortedDictionary<DateTime, string> mine;
                stays.TryGetValue(l.Patient, out mine);
                var at = mine == null ? null : mine.Where(d => d.Key <= day).Select(d => d.Value).LastOrDefault();
                if ((at ?? UnitOf(v.RoomBefore ?? l.Room)) != unit) continue;

                var free = l.Excluded || (l.Class == "Medication" && l.Price > MedicinePriceCap);
                result.Add(new Line
                {
                    Patient = mine != null && mine.ContainsKey(day) ? l.Patient + "|" + day.ToString("yyyy-MM-dd") : "",
                    Dept = unit,
                    Spec = l.Spec,
                    Doc = l.Doc,
                    Charge = free ? 0 : l.Share
                });
            }
            return result;
        }
    }
}
