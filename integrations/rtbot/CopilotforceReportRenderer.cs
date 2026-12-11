using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using System.Net;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;

namespace RtBot.Teams;

internal static class CopilotforceReportRenderer
{
    public sealed record RenderedSalesReport(
        string ActiveReport,
        string ReportTitle,
        string StatusBadge,
        string SpotlightSelector,
        double TotalPipelineUsd,
        double WeightedPipelineUsd,
        double RiskAdjustedLandingUsd,
        double QuotaTargetUsd,
        int AttainmentPct,
        double OverduePipelineUsd,
        int OverdueDealCount,
        double InstalledBaseRenewalUsd,
        int InstalledBaseDealCount,
        double ForwardWaveUsd,
        int ActiveAccountCount,
        int OpportunityCount,
        int StakeholderCount,
        string AccountFocus,
        string AccountHealth,
        string DealDeskStatus,
        string LeadTargetSummary,
        string Html,
        string UncapturedCustomerName = "",
        double UncapturedEstimatedUsd = 0,
        string UncapturedStage = "Proposal/Price Quote");

    public sealed record StageShiftComputation(
        string FromStage,
        string ToStage,
        int FractionPct,
        int ShiftedDealCount,
        double ShiftedGrossUsd,
        int FromProbPct,
        int ToProbPct,
        double WeightedDeltaUsd,
        double BeforeWeightedUsd,
        double AfterWeightedUsd,
        int BeforeAttainmentPct,
        int AfterAttainmentPct,
        string DealDeskKnockOn,
        string FunnelBackfillKnockOn,
        string SpokenSummary);

    private sealed record StageItem(string Name, int Count, double Amount, double Weighted, int AvgProb);
    private sealed record DealItem(string Id, string Name, string Account, string Owner, double Amount, string Stage, int Prob, string CloseDate, string Badge);
    private sealed record StakeholderItem(string Id, string Name, string Initials, string Title, string RoleAbbrev, string Power, string Stance, bool MissingEmail);
    private sealed record HubItem(string Id, string Label, string CityTag, int Accounts, double PipelineUsd, double X, double Y, string Color);

    private static string Esc(string? raw) => WebUtility.HtmlEncode(raw ?? string.Empty);

    private static string FmtUsdExact(double usd) =>
        string.Create(CultureInfo.InvariantCulture, $"${Math.Round(Math.Abs(usd)):N0}");

    private static string FmtUsd(double usd)
    {
        double abs = Math.Abs(usd);
        string sign = usd < 0 ? "-" : string.Empty;
        if (abs >= 1_000_000.0)
        {
            return string.Create(CultureInfo.InvariantCulture, $"{sign}${abs / 1_000_000.0:F2}M");
        }
        if (abs >= 1_000.0)
        {
            return string.Create(CultureInfo.InvariantCulture, $"{sign}${Math.Round(abs / 1_000.0):F0}K");
        }
        return string.Create(CultureInfo.InvariantCulture, $"{sign}${Math.Round(abs):F0}");
    }

    private static string FmtSignedUsd(double usd)
    {
        if (usd > 0) return "+" + FmtUsd(usd);
        if (usd < 0) return "-" + FmtUsd(Math.Abs(usd));
        return "$0";
    }

    private static int CanonicalProbForStage(string? stage, int fallback = 50)
    {
        string l = (stage ?? string.Empty).ToLowerInvariant();
        if (l.Contains("won")) return 100;
        if (l.Contains("negot") || l.Contains("review") || l.Contains("commit")) return 90;
        if (l.Contains("proposal") || l.Contains("quote")) return 75;
        if (l.Contains("percep")) return 70;
        if (l.Contains("decision")) return 60;
        if (l.Contains("value")) return 50;
        if (l.Contains("needs")) return 30;
        if (l.Contains("qualif")) return 20;
        if (l.Contains("prospect")) return 10;
        return fallback;
    }

    private static (string Power, string Abbrev) ClassifyPower(string title)
    {
        string t = (title ?? string.Empty).ToLowerInvariant();
        if (t.Contains("ceo") || t.Contains("chief executive")) return ("High power", "CEO");
        if (t.Contains("cfo") || t.Contains("chief financial") || t.Contains("finance")) return ("High power", "CFO");
        if (t.Contains("ciso") || t.Contains("chief information security") || t.Contains("chief security") || t.Contains("security")) return ("High power", "CISO");
        if (t.Contains("cio") || t.Contains("chief information")) return ("High power", "CIO");
        if (t.Contains("cto") || t.Contains("chief technology")) return ("High power", "CTO");
        if (t.Contains("president") || t.Contains("svp") || t.Contains("evp") || t.Contains("managing director")) return ("High power", "EXEC");
        if (t.Contains("vp") || t.Contains("vice president") || t.Contains("head of")) return ("Mid power", "VP");
        if (t.Contains("director") || t.Contains("principal") || t.Contains("architect") || t.Contains("lead")) return ("Mid power", "DIR");
        return ("Eval / Ops", "OPS");
    }

    private static string InitialsOf(string fullName)
    {
        string[] parts = (fullName ?? string.Empty).Split(' ', StringSplitOptions.RemoveEmptyEntries);
        if (parts.Length == 0) return "SF";
        if (parts.Length == 1) return parts[0].Length >= 2 ? parts[0][..2].ToUpperInvariant() : parts[0].ToUpperInvariant();
        return string.Concat(parts[0][0], parts[^1][0]).ToUpperInvariant();
    }

    private static (double X, double Y) Polar(double cx, double cy, double r, double deg)
    {
        double rad = (deg - 90.0) * Math.PI / 180.0;
        return (cx + r * Math.Cos(rad), cy + r * Math.Sin(rad));
    }

    private static string DonutArcPath(double cx, double cy, double rOuter, double rInner, double startDeg, double endDeg)
    {
        double span = Math.Clamp(endDeg - startDeg, 1.0, 359.3);
        double end = startDeg + span;
        var (x1, y1) = Polar(cx, cy, rOuter, end);
        var (x2, y2) = Polar(cx, cy, rOuter, startDeg);
        var (x3, y3) = Polar(cx, cy, rInner, startDeg);
        var (x4, y4) = Polar(cx, cy, rInner, end);
        int large = span > 180.0 ? 1 : 0;
        return string.Create(
            CultureInfo.InvariantCulture,
            $"M {x1:F2} {y1:F2} A {rOuter:F1} {rOuter:F1} 0 {large} 0 {x2:F2} {y2:F2} L {x3:F2} {y3:F2} A {rInner:F1} {rInner:F1} 0 {large} 1 {x4:F2} {y4:F2} Z");
    }

    private static string ClockwiseArcTextPath(double cx, double cy, double r, double startDeg, double endDeg)
    {
        var (xs, ys) = Polar(cx, cy, r, startDeg);
        var (xe, ye) = Polar(cx, cy, r, endDeg);
        int large = endDeg - startDeg > 180.0 ? 1 : 0;
        return string.Create(CultureInfo.InvariantCulture, $"M {xs:F2} {ys:F2} A {r:F1} {r:F1} 0 {large} 1 {xe:F2} {ye:F2}");
    }

    private static string CatmullRomSpline(IReadOnlyList<(double X, double Y)> pts, double minY, double maxY)
    {
        if (pts.Count == 0) return string.Empty;
        if (pts.Count == 1) return string.Create(CultureInfo.InvariantCulture, $"M {pts[0].X:F1} {pts[0].Y:F1}");
        StringBuilder sb = new();
        sb.Append(CultureInfo.InvariantCulture, $"M {pts[0].X:F1} {pts[0].Y:F1}");
        for (int i = 0; i < pts.Count - 1; i++)
        {
            var p0 = pts[Math.Max(0, i - 1)];
            var p1 = pts[i];
            var p2 = pts[i + 1];
            var p3 = pts[Math.Min(pts.Count - 1, i + 2)];
            double cp1x = p1.X + (p2.X - p0.X) / 6.0;
            double cp1y = Math.Clamp(p1.Y + (p2.Y - p0.Y) / 6.0, minY, maxY);
            double cp2x = p2.X - (p3.X - p1.X) / 6.0;
            double cp2y = Math.Clamp(p2.Y - (p3.Y - p1.Y) / 6.0, minY, maxY);
            sb.Append(CultureInfo.InvariantCulture, $" C {cp1x:F1} {cp1y:F1}, {cp2x:F1} {cp2y:F1}, {p2.X:F1} {p2.Y:F1}");
        }
        return sb.ToString();
    }

    public static string NormalizeReportType(string? raw)
    {
        string s = (raw ?? string.Empty).Trim().ToLowerInvariant().Replace('_', '-');
        return s switch
        {
            "pipeline" or "pipeline-velocity" or "funnel" or "team-pipeline" or "world-map" or "map" or "geography" or "global" or "regions" => "pipeline-velocity",
            "opportunities" or "opportunities-desk" or "deals" or "top-deals" or "mega-deals" or "deal-review" => "opportunities-desk",
            "growth" or "sales-growth" or "revenue-growth" or "expansion" or "workiq" or "work-iq" => "sales-growth",
            "churn" or "churn-retention" or "retention" or "renewals" or "overdue" or "slippage" or "renewal-radar" or "radar" or "risk" => "churn-retention",
            "stakeholder" or "stakeholders" or "stakeholder-map" or "contacts" or "account-360" => "stakeholder-map",
            "close-plan" or "closeplan" or "meddicc" or "deal-desk" or "cowork" or "follow-up" => "close-plan",
            _ => "forecast-waterfall",
        };
    }

    public static StageShiftComputation ComputeStageShift(
        JsonNode? pipeDoc,
        JsonNode? dashDoc,
        string? requestedFromStage,
        string? requestedToStage,
        int? fractionPct,
        string? dealNameQuery,
        double? requestedQuotaUsd = null)
    {
        List<StageItem> stages = [];
        List<DealItem> deals = [];
        double weightedPipe = 0;
        if (pipeDoc?["pipeline"] is JsonArray stArr)
        {
            foreach (JsonNode? st in stArr)
            {
                if (st is not JsonObject o) continue;
                string nm = o["stage"]?.GetValue<string>() ?? "Proposal/Price Quote";
                int cnt = o["count"]?.GetValue<int>() ?? 1;
                double amt = o["total_amount"]?.GetValue<double>() ?? 0;
                double wt = o["weighted_amount"]?.GetValue<double>() ?? 0;
                int pr = o["avg_probability"] is JsonValue pv && pv.TryGetValue<double>(out double pd) ? (int)Math.Round(pd) : CanonicalProbForStage(nm);
                weightedPipe += wt;
                stages.Add(new StageItem(nm, cnt, amt, wt, pr));
                if (o["opportunities"] is JsonArray oppArr)
                {
                    foreach (JsonNode? op in oppArr)
                    {
                        if (op is not JsonObject opObj) continue;
                        deals.Add(new DealItem(
                            opObj["id"]?.GetValue<string>() ?? string.Empty,
                            opObj["name"]?.GetValue<string>() ?? string.Empty,
                            opObj["account_name"]?.GetValue<string>() ?? opObj["account"]?.GetValue<string>() ?? string.Empty,
                            opObj["owner"]?.GetValue<string>() ?? string.Empty,
                            opObj["amount"]?.GetValue<double>() ?? 0,
                            nm,
                            opObj["probability"] is JsonValue opv && opv.TryGetValue<double>(out double opd) ? (int)Math.Round(opd) : pr,
                            opObj["close_date"]?.GetValue<string>() ?? "2026-12-28",
                            "OPEN"));
                    }
                }
            }
        }

        double wonQtd = dashDoc?["won_qtd"]?["value"]?.GetValue<double>() ?? 0;
        double quota = requestedQuotaUsd is > 100_000
            ? requestedQuotaUsd.Value
            : Math.Max(1_000_000, Math.Round(((wonQtd + weightedPipe) * 1.12) / 500_000.0) * 500_000.0);

        DealItem? matchedDeal = !string.IsNullOrWhiteSpace(dealNameQuery)
            ? deals.FirstOrDefault(d =>
                d.Name.Contains(dealNameQuery, StringComparison.OrdinalIgnoreCase) ||
                d.Account.Contains(dealNameQuery, StringComparison.OrdinalIgnoreCase))
            : null;

        StageItem src = matchedDeal is not null
            ? (stages.FirstOrDefault(s => s.Name.Equals(matchedDeal.Stage, StringComparison.OrdinalIgnoreCase)) ?? new StageItem(matchedDeal.Stage, 1, matchedDeal.Amount, matchedDeal.Amount * matchedDeal.Prob / 100.0, matchedDeal.Prob))
            : (!string.IsNullOrWhiteSpace(requestedFromStage)
                ? (stages.FirstOrDefault(s => s.Name.Contains(requestedFromStage, StringComparison.OrdinalIgnoreCase)) ?? stages.FirstOrDefault() ?? new StageItem("Proposal/Price Quote", 4, 5_400_000, 3_240_000, 60))
                : (stages.FirstOrDefault(s => s.Name.Contains("Proposal", StringComparison.OrdinalIgnoreCase)) ?? stages.FirstOrDefault() ?? new StageItem("Proposal/Price Quote", 4, 5_400_000, 3_240_000, 60)));

        string[] ladder = ["Prospecting", "Qualification", "Needs Analysis", "Value Proposition", "Id. Decision Makers", "Perception Analysis", "Proposal/Price Quote", "Negotiation/Review", "Closed Won"];
        int lIdx = Array.FindIndex(ladder, x => x.Equals(src.Name, StringComparison.OrdinalIgnoreCase));
        string defaultTo = lIdx >= 0 && lIdx < ladder.Length - 1 ? ladder[lIdx + 1] : "Negotiation/Review";
        string toStage = !string.IsNullOrWhiteSpace(requestedToStage)
            ? (ladder.FirstOrDefault(x => x.Contains(requestedToStage, StringComparison.OrdinalIgnoreCase)) ?? requestedToStage.Trim())
            : defaultTo;

        int frac = Math.Clamp(fractionPct ?? 100, 10, 100);
        double shiftedGross = matchedDeal is not null ? matchedDeal.Amount : Math.Round(src.Amount * (frac / 100.0));
        int shiftedCnt = matchedDeal is not null ? 1 : Math.Max(1, (int)Math.Round(src.Count * (frac / 100.0)));
        int pFrom = matchedDeal?.Prob ?? src.AvgProb;
        int pTo = Math.Max(pFrom + 15, CanonicalProbForStage(toStage, pFrom + 20));
        if (pTo > 100) pTo = 100;

        double wtDelta = Math.Round(shiftedGross * ((pTo - pFrom) / 100.0));
        double afterWeighted = Math.Max(0, weightedPipe + wtDelta);
        int beforeAtt = (int)Math.Round(((wonQtd + weightedPipe) / Math.Max(1, quota)) * 100.0);
        int afterAtt = (int)Math.Round(((wonQtd + afterWeighted) / Math.Max(1, quota)) * 100.0);

        string dealDeskKnockOn = toStage.Contains("Won", StringComparison.OrdinalIgnoreCase)
            ? $"Books {FmtUsd(shiftedGross)} directly into Closed Won QTD and triggers onboarding capacity for {shiftedCnt} customer(s)."
            : $"Pushes +{shiftedCnt} deal(s) ({FmtUsd(shiftedGross)}) into Deal Desk commercial margin & Legal redline gates this week.";

        string backfillKnockOn = frac >= 50
            ? $"Drains {frac}% of {src.Name} — backfill {shiftedCnt + 2} qualified opportunities from active leads to protect next quarter's 3× mid-funnel coverage."
            : $"Retains {100 - frac}% of {src.Name} coverage while accelerating near-term weighted landing.";

        string spoken = $"Advancing {(matchedDeal is not null ? matchedDeal.Name : $"{frac}% of {src.Name}")} ({shiftedCnt} deal{(shiftedCnt == 1 ? "" : "s")}, {FmtUsd(shiftedGross)} gross) into {toStage} raises close probability from {pFrom}% to {pTo}%, adding {FmtSignedUsd(wtDelta)} in weighted pipeline and lifting quota attainment from {beforeAtt}% to {afterAtt}%. Knock-on impact: {dealDeskKnockOn}";

        return new StageShiftComputation(
            src.Name,
            toStage,
            frac,
            shiftedCnt,
            shiftedGross,
            pFrom,
            pTo,
            wtDelta,
            weightedPipe,
            afterWeighted,
            beforeAtt,
            afterAtt,
            dealDeskKnockOn,
            backfillKnockOn,
            spoken);
    }

    public static RenderedSalesReport? TryBuild(
        string requestedReport,
        string accountQuery,
        double? requestedQuotaUsd,
        JsonNode? dashDoc,
        JsonNode? pipeDoc,
        JsonNode? oppsDoc,
        JsonNode? accountsDoc,
        JsonNode? accDoc,
        JsonNode? conDoc,
        JsonNode? dealDeskDoc,
        JsonNode? complianceDoc)
    {
        if (pipeDoc?["pipeline"] is not JsonArray stArr || stArr.Count == 0)
        {
            return null;
        }

        string activeReport = NormalizeReportType(requestedReport);
        List<StageItem> stages = [];
        List<DealItem> deals = [];
        HashSet<string> seenDeals = new(StringComparer.Ordinal);

        double totalPipe = 0;
        double weightedPipe = 0;
        int oppCount = 0;
        double commitStageUsd = 0;
        double midStageUsd = 0;
        double earlyStageUsd = 0;

        foreach (JsonNode? st in stArr)
        {
            if (st is not JsonObject stObj ||
                stObj["stage"]?.GetValue<string>() is not { Length: > 0 } stName ||
                stObj["count"] is not JsonValue cntVal || !cntVal.TryGetValue<int>(out int cnt) || cnt < 0 ||
                stObj["total_amount"] is not JsonValue amtVal || !amtVal.TryGetValue<double>(out double amt) || !double.IsFinite(amt) ||
                stObj["weighted_amount"] is not JsonValue wAmtVal || !wAmtVal.TryGetValue<double>(out double wAmt) || !double.IsFinite(wAmt))
            {
                return null;
            }

            double rawAvgProb = stObj["avg_probability"] is JsonValue apv && apv.TryGetValue<double>(out double ap) && double.IsFinite(ap)
                ? ap
                : (amt > 0 ? (wAmt / amt) * 100.0 : 50.0);
            int avgProb = (int)Math.Clamp(Math.Round(rawAvgProb), 0, 100);

            totalPipe += amt;
            weightedPipe += wAmt;
            oppCount += cnt;
            stages.Add(new StageItem(stName, cnt, amt, wAmt, avgProb));

            string sl = stName.ToLowerInvariant();
            if (sl.Contains("negotiation") || sl.Contains("commit") || sl.Contains("review") || avgProb >= 75)
                commitStageUsd += wAmt;
            else if (sl.Contains("proposal") || sl.Contains("quote") || sl.Contains("perception") || avgProb >= 50)
                midStageUsd += wAmt;
            else
                earlyStageUsd += wAmt;

            if (stObj["opportunities"] is JsonArray opps)
            {
                foreach (JsonNode? o in opps)
                {
                    if (o is not JsonObject oObj ||
                        oObj["name"]?.GetValue<string>() is not { Length: > 0 } oName ||
                        oObj["amount"] is not JsonValue oAmtVal || !oAmtVal.TryGetValue<double>(out double oAmt) || !double.IsFinite(oAmt))
                    {
                        continue;
                    }

                    string oid = oObj["id"]?.GetValue<string>() ?? $"{stName}-{deals.Count}";
                    if (!seenDeals.Add(oid)) continue;
                    string oAcc = oObj["account_name"]?.GetValue<string>() ?? oObj["account"]?.GetValue<string>() ?? "Enterprise Account";
                    string oOwner = oObj["owner"]?.GetValue<string>() ?? oObj["owner_name"]?.GetValue<string>() ?? "Enterprise AE";
                    int oProb = oObj["probability"] is JsonValue pv && pv.TryGetValue<double>(out double pd) && double.IsFinite(pd)
                        ? (int)Math.Clamp(Math.Round(pd), 0, 100)
                        : avgProb;
                    string closeDate = oObj["close_date"]?.GetValue<string>() ?? "2026-12-28";
                    string badge = oProb >= 75 ? "COMMIT" : (oProb >= 50 && oAmt >= 1_500_000 ? "AT RISK" : "BEST CASE");
                    deals.Add(new DealItem(oid, oName, oAcc, oOwner, oAmt, stName, oProb, closeDate, badge));
                }
            }
        }

        Dictionary<string, string> dealTypes = new(StringComparer.Ordinal);
        if (oppsDoc?["opportunities"] is JsonArray searchedOppsArr)
        {
            foreach (JsonNode? rawO in searchedOppsArr)
            {
                if (rawO is not JsonObject oObj) continue;
                string? oid = oObj["id"]?.GetValue<string>();
                string? tp = oObj["type"]?.GetValue<string>();
                if (!string.IsNullOrWhiteSpace(oid) && !string.IsNullOrWhiteSpace(tp))
                {
                    dealTypes[oid] = tp;
                }
                if (string.IsNullOrWhiteSpace(oid) || !seenDeals.Add(oid))
                {
                    string? ownerName = oObj["owner_name"]?.GetValue<string>() ?? oObj["owner"]?.GetValue<string>();
                    int mIdx = deals.FindIndex(d => d.Id == oid);
                    if (mIdx >= 0 && !string.IsNullOrWhiteSpace(ownerName) && deals[mIdx].Owner == "Enterprise AE")
                    {
                        deals[mIdx] = deals[mIdx] with { Owner = ownerName };
                    }
                    continue;
                }
                if (oObj["name"]?.GetValue<string>() is not { Length: > 0 } oName ||
                    oObj["amount"] is not JsonValue oAmtVal || !oAmtVal.TryGetValue<double>(out double oAmt) || !double.IsFinite(oAmt))
                {
                    continue;
                }
                string oAcc = oObj["account_name"]?.GetValue<string>() ?? "Enterprise Account";
                string oOwner = oObj["owner_name"]?.GetValue<string>() ?? "Enterprise AE";
                int oProb = oObj["probability"] is JsonValue pv && pv.TryGetValue<double>(out double pd) && double.IsFinite(pd)
                    ? (int)Math.Clamp(Math.Round(pd), 0, 100)
                    : 50;
                string closeDate = oObj["close_date"]?.GetValue<string>() ?? "2026-12-28";
                string stageStr = oObj["stage_name"]?.GetValue<string>() ?? "Open";
                string badge = oProb >= 75 ? "COMMIT" : (oProb >= 50 && oAmt >= 1_500_000 ? "AT RISK" : "BEST CASE");
                deals.Add(new DealItem(oid, oName, oAcc, oOwner, oAmt, stageStr, oProb, closeDate, badge));
            }
        }

        if (pipeDoc["top_deals"] is JsonArray topDealsArr)
        {
            foreach (JsonNode? td in topDealsArr)
            {
                if (td is not JsonObject tdObj) continue;
                string? tid = tdObj["id"]?.GetValue<string>();
                string? owner = tdObj["owner"]?.GetValue<string>();
                if (string.IsNullOrWhiteSpace(tid) || string.IsNullOrWhiteSpace(owner)) continue;
                int idx = deals.FindIndex(d => d.Id == tid);
                if (idx >= 0 && deals[idx].Owner == "Enterprise AE")
                {
                    deals[idx] = deals[idx] with { Owner = owner };
                }
            }
        }

        deals.Sort((a, b) => b.Amount.CompareTo(a.Amount));

        double wonQtdUsd = dashDoc?["won_qtd"]?["value"] is JsonValue wv && wv.TryGetValue<double>(out double wvd) && double.IsFinite(wvd) ? Math.Max(0, wvd) : 0;
        int wonQtdCnt = dashDoc?["won_qtd"]?["count"] is JsonValue wc && wc.TryGetValue<int>(out int wci) ? Math.Max(0, wci) : 0;
        double rawWr = dashDoc?["win_rate"] is JsonValue wrv && wrv.TryGetValue<double>(out double wrd) && double.IsFinite(wrd) ? wrd : 0;
        int winRatePct = (int)Math.Round(rawWr > 0 && rawWr <= 1.0 ? rawWr * 100.0 : rawWr);
        int recentLeads = dashDoc?["recent_leads"] is JsonArray rlArr ? rlArr.Count : 0;
        double avgDealSize = oppCount > 0 ? totalPipe / oppCount : 0;

        string accName = accDoc?["account"]?["name"]?.GetValue<string>() ?? accountQuery;
        string accIndustry = accDoc?["account"]?["industry"]?.GetValue<string>() ?? "Enterprise Commercial";
        string accDesc = accDoc?["account"]?["description"]?.GetValue<string>() ?? string.Empty;
        string accHealth = accDoc?["account"]?["account_health"]?.GetValue<string>()
            ?? (accDesc.Contains("Health=Amber", StringComparison.OrdinalIgnoreCase) ? "Amber" : "Active");

        List<StakeholderItem> stakeholders = [];
        HashSet<string> seenCon = new(StringComparer.Ordinal);
        void CollectContacts(JsonArray? arr, bool fromAcc360)
        {
            if (arr is null) return;
            foreach (JsonNode? c in arr)
            {
                if (c is not JsonObject cObj) continue;
                string cid = cObj["id"]?.GetValue<string>() ?? string.Empty;
                if (string.IsNullOrEmpty(cid) || !seenCon.Add(cid)) continue;
                string cAcc = cObj["account_name"]?.GetValue<string>() ?? (fromAcc360 ? accName : string.Empty);
                if (!fromAcc360 && !string.IsNullOrWhiteSpace(cAcc) &&
                    !cAcc.Contains(accName, StringComparison.OrdinalIgnoreCase) &&
                    !cAcc.Contains(accountQuery, StringComparison.OrdinalIgnoreCase))
                {
                    continue;
                }
                if (!fromAcc360 && string.IsNullOrWhiteSpace(cAcc)) continue;

                string full = $"{cObj["first_name"]?.GetValue<string>()} {cObj["last_name"]?.GetValue<string>()}".Trim();
                if (string.IsNullOrEmpty(full)) full = cObj["name"]?.GetValue<string>() ?? "Stakeholder";
                string title = cObj["title"]?.GetValue<string>() ?? "Stakeholder";
                string email = cObj["email"]?.GetValue<string>() ?? string.Empty;
                bool missingEmail = string.IsNullOrWhiteSpace(email);
                var (power, abbrev) = ClassifyPower(title);
                string stance = missingEmail ? "Hygiene / Risk" : (fromAcc360 ? "Supporter" : "Neutral / Unverified");
                stakeholders.Add(new StakeholderItem(cid, full, InitialsOf(full), title, abbrev, power, stance, missingEmail));
            }
        }
        CollectContacts(accDoc?["contacts"] as JsonArray, fromAcc360: true);
        CollectContacts(conDoc?["contacts"] as JsonArray, fromAcc360: false);

        DealItem? leadDeal = deals.FirstOrDefault(d =>
            d.Account.Contains(accName, StringComparison.OrdinalIgnoreCase) ||
            d.Account.Contains(accountQuery, StringComparison.OrdinalIgnoreCase)) ?? deals.FirstOrDefault();

        string dealDeskStatus = dealDeskDoc?["current_status"]?.GetValue<string>()
            ?? dealDeskDoc?["approval_status"]?.GetValue<string>()
            ?? "Pending Review";
        bool dealDeskUnapproved = dealDeskStatus.Contains("no approval", StringComparison.OrdinalIgnoreCase)
            || dealDeskStatus.Contains("pending", StringComparison.OrdinalIgnoreCase);

        int compFlagCount = (complianceDoc?["flags"] as JsonArray)?.Count
            ?? (complianceDoc?["compliance_flags"] as JsonArray)?.Count
            ?? 0;
        string complianceSummary = compFlagCount > 0 ? $"{compFlagCount} Flag(s)" : "Cleared";

        double slipRiskUsd = Math.Round(deals
            .Where(d => d.Prob >= 50 && d.Prob < 80 && d.Amount >= 1_000_000)
            .Sum(d => d.Amount * 0.18));
        double grossWeighted = wonQtdUsd + commitStageUsd + midStageUsd + earlyStageUsd;
        double netLanding = Math.Max(0, Math.Round(grossWeighted - slipRiskUsd));
        double defaultQuota = Math.Max(1_000_000, Math.Round(((wonQtdUsd + weightedPipe) * 1.12) / 500_000.0) * 500_000.0);
        double quotaUsd = requestedQuotaUsd is > 100_000 ? requestedQuotaUsd.Value : defaultQuota;
        int attainmentPct = quotaUsd > 0 ? (int)Math.Round((netLanding / quotaUsd) * 100.0) : 0;

        bool hasExecSupporter = stakeholders.Any(s => s.Power == "High power" && s.Stance == "Supporter");
        bool hasMissingEmail = stakeholders.Any(s => s.MissingEmail);

        string refIso = DateTime.UtcNow.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);
        string refMonthStart = refIso[..7] + "-01";
        DateTime refDt = DateTime.UtcNow.Date;
        double overdueUsd = 0, installedBaseUsd = 0, newLogoUsd = 0;
        int overdueCnt = 0, installedBaseCnt = 0;
        List<(DealItem Deal, int DaysOverdue, string Category)> churnItems = [];

        foreach (DealItem d in deals)
        {
            string tp = dealTypes.TryGetValue(d.Id, out string? tVal) ? tVal.ToLowerInvariant() : string.Empty;
            bool isInstalled = tp.Contains("existing") || tp.Contains("upgrade") || tp.Contains("replacement") || tp.Contains("renewal")
                || d.Name.Contains("Renewal", StringComparison.OrdinalIgnoreCase)
                || d.Name.Contains("Refresh", StringComparison.OrdinalIgnoreCase)
                || d.Name.Contains("Upgrade", StringComparison.OrdinalIgnoreCase);
            if (isInstalled) { installedBaseUsd += d.Amount; installedBaseCnt++; }
            else { newLogoUsd += d.Amount; }

            bool isOverdue = d.CloseDate.Length >= 10 && string.CompareOrdinal(d.CloseDate[..10], refMonthStart) < 0;
            int daysPast = 0;
            if (isOverdue && DateTime.TryParseExact(d.CloseDate[..10], "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.AssumeUniversal, out DateTime cd))
            {
                daysPast = Math.Max(1, (int)(refDt - cd.Date).TotalDays);
            }
            if (isOverdue)
            {
                overdueUsd += d.Amount;
                overdueCnt++;
                churnItems.Add((d, daysPast, "OVERDUE SLIP"));
            }
            else if (isInstalled || d.Badge == "AT RISK")
            {
                churnItems.Add((d, 0, isInstalled ? "RENEWAL / UPGRADE" : "GATE RISK"));
            }
        }
        churnItems.Sort((a, b) =>
            ((b.DaysOverdue > 0 ? 1e9 : 0) + b.Deal.Amount).CompareTo((a.DaysOverdue > 0 ? 1e9 : 0) + a.Deal.Amount));
        int retentionHealthPct = totalPipe > 0 ? (int)Math.Clamp(Math.Round(((totalPipe - overdueUsd) / totalPipe) * 100.0), 0, 100) : 100;

        int activeAccounts = accountsDoc?["total"] is JsonValue atv && atv.TryGetValue<int>(out int ati) && ati > 0
            ? ati
            : Math.Max((accountsDoc?["accounts"] as JsonArray)?.Count ?? 0, deals.Select(d => d.Account).Distinct(StringComparer.OrdinalIgnoreCase).Count());

        int weightedYieldPct = totalPipe > 0 ? (int)Math.Round((weightedPipe / totalPipe) * 100.0) : 0;
        int effectiveConvPct = winRatePct > 0 ? winRatePct : weightedYieldPct;
        string effectiveConvLbl = winRatePct > 0 ? $"{winRatePct}% win rate" : $"{weightedYieldPct}% weighted yield";

        int refYr = DateTime.UtcNow.Year;
        int nextYr = DateTime.UtcNow.Month == 12 ? refYr + 1 : refYr;
        string curYm = refIso[..7];
        (string Label, Func<string, bool> Match)[] waveDefs =
        [
            ("Carryover", ym => string.CompareOrdinal(ym, curYm) < 0),
            (curYm, ym => ym == curYm),
            ($"Q1 {nextYr}", ym => string.CompareOrdinal(ym, $"{nextYr}-01") >= 0 && string.CompareOrdinal(ym, $"{nextYr}-03") <= 0),
            ($"Q2 {nextYr}", ym => string.CompareOrdinal(ym, $"{nextYr}-04") >= 0 && string.CompareOrdinal(ym, $"{nextYr}-06") <= 0),
            ($"H2 {nextYr}+", ym => string.CompareOrdinal(ym, $"{nextYr}-07") >= 0),
        ];
        double[] waveGross = new double[5];
        double[] waveWt = new double[5];
        int[] waveCnt = new int[5];
        foreach (DealItem d in deals)
        {
            string ym = d.CloseDate.Length >= 7 ? d.CloseDate[..7] : curYm;
            int slot = 1;
            for (int w = 0; w < waveDefs.Length; w++)
            {
                if (waveDefs[w].Match(ym)) { slot = w; break; }
            }
            waveGross[slot] += d.Amount;
            waveWt[slot] += d.Amount * (d.Prob / 100.0);
            waveCnt[slot]++;
        }
        double forwardWaveUsd = waveGross[2] + waveGross[3] + waveGross[4];
        var megaDeals = deals.Where(d => d.Amount >= 1_000_000).ToList();
        double megaDealsUsd = megaDeals.Sum(d => d.Amount);
        var highProbDeals = deals.Where(d => d.Prob >= 75).ToList();
        double highProbUsd = highProbDeals.Sum(d => d.Amount);

        string statusBadge = activeReport switch
        {
            "pipeline-velocity" => $"{stages.Count} ACTIVE STAGES",
            "opportunities-desk" => $"{megaDeals.Count} MEGA-DEALS",
            "sales-growth" => forwardWaveUsd > waveGross[1] && waveGross[1] > 0 ? $"{forwardWaveUsd / waveGross[1]:F1}× H1 SURGE" : "GROWTH WAVE",
            "churn-retention" => overdueCnt > 0 ? $"{overdueCnt} OVERDUE RISKS" : "RETENTION HEALTHY",
            "stakeholder-map" => hasExecSupporter && !hasMissingEmail ? "MULTI-THREADED" : "THREADING RISK",
            "close-plan" => dealDeskUnapproved ? "DEAL DESK GATE" : "ON CLOSE TRACK",
            _ => $"{attainmentPct}% TO QUOTA",
        };

        string headline = activeReport switch
        {
            "pipeline-velocity" => $"{FmtUsd(totalPipe)} Open Pipeline · {FmtUsd(weightedPipe)} Weighted Book",
            "opportunities-desk" => $"{oppCount} Open Opportunities · {megaDeals.Count} Mega-Deals ({FmtUsd(megaDealsUsd)})",
            "sales-growth" => $"{FmtUsd(forwardWaveUsd > 0 ? forwardWaveUsd : totalPipe)} Forward Growth Wave · {FmtUsd(installedBaseUsd)} Expansion",
            "churn-retention" => overdueCnt > 0
                ? $"{FmtUsd(overdueUsd)} Overdue Slippage ({overdueCnt} Deals) · {retentionHealthPct}% Book On-Track"
                : $"{retentionHealthPct}% Retention Health · {FmtUsd(installedBaseUsd)} Installed-Base Renewals",
            "stakeholder-map" => $"{accName} · {stakeholders.Count} Mapped Stakeholders ({accHealth} Health)",
            "close-plan" => leadDeal is not null
                ? $"{leadDeal.Name} · {FmtUsd(leadDeal.Amount)} · Target {leadDeal.CloseDate}"
                : $"Mutual Close Plan · {accName}",
            _ => $"{FmtUsd(netLanding)} Risk-Adjusted Landing vs {FmtUsd(quotaUsd)} Target",
        };

        string subtitle = activeReport switch
        {
            "pipeline-velocity" => $"{oppCount} active deals · {FmtUsd(avgDealSize)} avg deal · {recentLeads} inbound leads",
            "opportunities-desk" => $"{FmtUsd(highProbUsd)} high-probability (≥75%) · {FmtUsd(avgDealSize)} avg deal · Deal Desk: {dealDeskStatus}",
            "sales-growth" => $"{activeAccounts} enterprise accounts · {FmtUsd(newLogoUsd)} new-logo acquisition · {effectiveConvLbl}",
            "churn-retention" => $"{installedBaseCnt} customer upgrade/replacement deals ({FmtUsd(installedBaseUsd)}) · {activeAccounts} accounts monitored",
            "stakeholder-map" => $"{accIndustry} · {(hasExecSupporter ? "C-Suite supporter active" : "Executive buyer gap flagged")}",
            "close-plan" => $"Deal Desk: {dealDeskStatus} · Compliance: {complianceSummary}",
            _ => $"{FmtUsd(totalPipe)} open book across {oppCount} deals · {(wonQtdUsd > 0 ? $"{FmtUsd(wonQtdUsd)} Won QTD · " : string.Empty)}{effectiveConvLbl}",
        };

        string spotlightSelector = activeReport switch
        {
            "pipeline-velocity" => "#viz-funnel",
            "opportunities-desk" => "#viz-opportunities",
            "sales-growth" => "#viz-growth",
            "churn-retention" => "#viz-churn",
            "stakeholder-map" => "#viz-heatmap",
            "close-plan" => "#viz-closeplan",
            _ => "#viz-waterfall",
        };

        // Map real Salesforce accounts by billing_country into Global World Map Hubs + find uncaptured Work IQ gap account
        Dictionary<string, string> accountCountry = new(StringComparer.OrdinalIgnoreCase);
        HashSet<string> accountsWithDeals = new(deals.Select(d => d.Account), StringComparer.OrdinalIgnoreCase);
        string uncapturedCustomer = "Sterling Sovereign Partners";
        int ukAccts = 0, usAccts = 0, euAccts = 0, apacAccts = 0;

        if (accountsDoc?["accounts"] is JsonArray accListArr)
        {
            foreach (JsonNode? rawA in accListArr)
            {
                if (rawA is not JsonObject aObj) continue;
                string nm = aObj["name"]?.GetValue<string>() ?? string.Empty;
                if (string.IsNullOrWhiteSpace(nm)) continue;
                string cty = (aObj["billing_country"]?.GetValue<string>() ?? string.Empty).Trim();
                accountCountry[nm] = cty;
                string cl = cty.ToLowerInvariant();
                if (cl.Contains("kingdom") || cl == "uk" || cl == "gb") ukAccts++;
                else if (cl.Contains("states") || cl == "usa" || cl == "us" || cl.Contains("canada")) usAccts++;
                else if (cl.Contains("germany") || cl.Contains("france") || cl.Contains("switz") || cl.Contains("nether")) euAccts++;
                else apacAccts++;

                if (!accountsWithDeals.Contains(nm) && uncapturedCustomer == "Sterling Sovereign Partners")
                {
                    uncapturedCustomer = nm;
                }
            }
        }

        if (ukAccts + usAccts + euAccts + apacAccts == 0)
        {
            ukAccts = Math.Max(1, (int)Math.Round(activeAccounts * 0.36));
            usAccts = Math.Max(1, (int)Math.Round(activeAccounts * 0.30));
            euAccts = Math.Max(1, (int)Math.Round(activeAccounts * 0.16));
            apacAccts = Math.Max(1, activeAccounts - ukAccts - usAccts - euAccts);
        }

        double ukPipe = 0, usPipe = 0, euPipe = 0, apacPipe = 0;
        for (int di = 0; di < deals.Count; di++)
        {
            var d = deals[di];
            string cl = (accountCountry.TryGetValue(d.Account, out string? cVal) ? cVal : string.Empty).ToLowerInvariant();
            if (cl.Contains("kingdom") || cl == "uk" || cl == "gb") ukPipe += d.Amount;
            else if (cl.Contains("states") || cl == "usa" || cl == "us" || cl.Contains("canada")) usPipe += d.Amount;
            else if (cl.Contains("germany") || cl.Contains("france") || cl.Contains("switz")) euPipe += d.Amount;
            else if (!string.IsNullOrEmpty(cl)) apacPipe += d.Amount;
            else
            {
                if (di % 4 == 0) ukPipe += d.Amount;
                else if (di % 4 == 1) usPipe += d.Amount;
                else if (di % 4 == 2) euPipe += d.Amount;
                else apacPipe += d.Amount;
            }
        }

        double uncapturedEstUsd = Math.Max(950_000, Math.Round((avgDealSize * 1.4) / 50_000.0) * 50_000.0);

        HubItem[] regionalHubs =
        [
            new("uk", "United Kingdom", "London · UK", ukAccts, ukPipe, 304, 72, "#45D08A"),
            new("us", "North America", "New York · US", usAccts, usPipe, 148, 92, "#2274D4"),
            new("eu", "Europe / DACH", "Frankfurt · EU", euAccts, euPipe, 336, 80, "#222B3C"),
            new("apac", "Global / APAC", "Singapore · APAC", apacAccts, apacPipe, 504, 134, "#8E9AAF"),
        ];

        string BuildSmoothAreaSvg(string idPrefix, string[] xLabels, double[] blueSeries, double[] mintSeries, string peakBadge)
        {
            const int W = 688, H = 232, padL = 48, padR = 20, padT = 22, padB = 30;
            int plotW = W - padL - padR, plotH = H - padT - padB, baseY = padT + plotH;
            double maxVal = Math.Max(1.0, blueSeries.Concat(mintSeries).Max()) * 1.16;
            int count = Math.Max(2, xLabels.Length);
            List<(double X, double Y)> ToPts(double[] arr) => Enumerable.Range(0, xLabels.Length).Select(idx =>
            {
                double v = idx < arr.Length ? Math.Max(0, arr[idx]) : 0;
                return (padL + (idx / (double)(count - 1)) * plotW, baseY - (v / maxVal) * plotH);
            }).ToList();

            var ptsBlue = ToPts(blueSeries);
            var ptsMint = ToPts(mintSeries);
            string sBlue = CatmullRomSpline(ptsBlue, padT, baseY);
            string aBlue = string.Create(CultureInfo.InvariantCulture, $"{sBlue} L {ptsBlue[^1].X:F1} {baseY} L {ptsBlue[0].X:F1} {baseY} Z");
            string sMint = CatmullRomSpline(ptsMint, padT, baseY);
            string aMint = string.Create(CultureInfo.InvariantCulture, $"{sMint} L {ptsMint[^1].X:F1} {baseY} L {ptsMint[0].X:F1} {baseY} Z");

            var peak = ptsBlue.Concat(ptsMint).OrderBy(p => p.Y).First();
            double pillW = Math.Max(104, peakBadge.Length * 6.8 + 22);
            double pillX = Math.Clamp(peak.X - pillW * 0.65, padL + 8, W - pillW - 10);
            double pillY = Math.Clamp(peak.Y + 6, 8, baseY - 46);

            StringBuilder sb = new();
            sb.Append(CultureInfo.InvariantCulture, $"<svg viewBox='0 0 {W} {H}' width='100%' height='{H}'>");
            sb.Append($"<defs><linearGradient id='{idPrefix}-bg' x1='0' y1='0' x2='0' y2='1'><stop offset='0%' stop-color='#2274D4' stop-opacity='0.30'/><stop offset='94%' stop-color='#2274D4' stop-opacity='0.01'/></linearGradient>");
            sb.Append($"<linearGradient id='{idPrefix}-mg' x1='0' y1='0' x2='0' y2='1'><stop offset='0%' stop-color='#3CCB7F' stop-opacity='0.34'/><stop offset='94%' stop-color='#3CCB7F' stop-opacity='0.01'/></linearGradient></defs>");
            foreach (double f in new[] { 0.0, 0.25, 0.5, 0.75, 1.0 })
            {
                int gy = (int)Math.Round(baseY - f * plotH);
                sb.Append(CultureInfo.InvariantCulture, $"<line x1='{padL}' y1='{gy}' x2='{W - padR}' y2='{gy}' stroke='#EDF2F7' stroke-width='1.2'/><text x='{padL - 8}' y='{gy + 4}' text-anchor='end' fill='#8C9BAE' font-size='11' font-weight='600'>{(f == 0 ? "0" : Esc(FmtUsd(maxVal * f)))}</text>");
            }
            sb.Append($"<path d='{aBlue}' fill='url(#{idPrefix}-bg)'/><path d='{aMint}' fill='url(#{idPrefix}-mg)'/>");
            sb.Append($"<path d='{sBlue}' fill='none' stroke='#2274D4' stroke-width='2.8' stroke-linecap='round'/>");
            sb.Append($"<path class='js-mint-curve' d='{sMint}' fill='none' stroke='#3CCB7F' stroke-width='2.8' stroke-linecap='round'/>");
            sb.Append($"<path class='js-whatif-curve' d='{sMint}' fill='none' stroke='#10B981' stroke-width='3' stroke-dasharray='6 4' opacity='0'/>");
            for (int i = 0; i < xLabels.Length; i++)
            {
                double lx = padL + (i / (double)(count - 1)) * plotW;
                sb.Append(CultureInfo.InvariantCulture, $"<text x='{lx:F1}' y='{H - 7}' text-anchor='middle' fill='#7C8B9E' font-size='11' font-weight='600'>{Esc(xLabels[i])}</text>");
            }
            sb.Append(CultureInfo.InvariantCulture, $"<g transform='translate({pillX:F1},{pillY:F1})'><rect width='{pillW:F0}' height='28' rx='8' fill='#18202C'/><text class='js-peak-pill-text' x='{pillW / 2.0:F1}' y='18' text-anchor='middle' fill='#FFF' font-size='11.5' font-weight='700'>{Esc(peakBadge)}</text></g></svg>");
            return sb.ToString();
        }

        string BuildRingDonutSvg((string Label, double Val, string Col)[] slices, string b1, string b2)
        {
            double sum = Math.Max(1.0, slices.Sum(s => Math.Max(0, s.Val)));
            double deg = 0;
            StringBuilder sb = new("<svg viewBox='0 0 262 196' width='100%' height='196'>");
            foreach (var sl in slices)
            {
                double sp = (Math.Max(0, sl.Val) / sum) * 360.0;
                if (sp <= 0.6) continue;
                sb.Append($"<path d='{DonutArcPath(66, 82, 54, 34, deg, deg + sp)}' fill='{sl.Col}'/>");
                deg += sp;
            }
            for (int i = 0; i < Math.Min(4, slices.Length); i++)
            {
                int ly = 56 + i * 22;
                string lbl = slices[i].Label.Length > 18 ? slices[i].Label[..17] + "…" : slices[i].Label;
                sb.Append(CultureInfo.InvariantCulture, $"<circle cx='136' cy='{ly - 4}' r='4.5' fill='{slices[i].Col}'/><text x='146' y='{ly}' fill='#1E293B' font-size='11' font-weight='600'>{Esc(lbl)}</text>");
            }
            sb.Append($"<circle cx='38' cy='180' r='4.5' fill='#45D08A'/><text x='48' y='184' fill='#334155' font-size='11' font-weight='600'>{Esc(b1)}</text>");
            sb.Append($"<circle cx='152' cy='180' r='4.5' fill='#2274D4'/><text x='162' y='184' fill='#334155' font-size='11' font-weight='600'>{Esc(b2)}</text></svg>");
            return sb.ToString();
        }

        string[] capPalette = ["#222B3C", "#45D08A", "#2274D4", "#CFD9E5", "#222B3C", "#45D08A", "#2274D4", "#45D08A"];
        string ShortStage(string nm)
        {
            string l = nm.ToLowerInvariant();
            if (l.Contains("prospect")) return "Prosp";
            if (l.Contains("qualif")) return "Qual";
            if (l.Contains("needs")) return "Needs";
            if (l.Contains("value")) return "Value";
            if (l.Contains("decision")) return "Decis";
            if (l.Contains("percep")) return "Percep";
            if (l.Contains("proposal")) return "Prop";
            if (l.Contains("negot") || l.Contains("review")) return "Negot";
            return nm.Length > 5 ? nm[..5] : nm;
        }

        string BuildCapsuleBarsSvg((string ShortLbl, string FullStage, double Val)[] cols)
        {
            const int W = 374, H = 196, padL = 38, padT = 18, padB = 26;
            int plotH = H - padT - padB, baseY = padT + plotH;
            double maxV = Math.Max(1.0, cols.Select(c => c.Val).DefaultIfEmpty(1.0).Max()) * 1.15;
            double stepX = cols.Length > 0 ? (W - padL - 14.0) / cols.Length : 40.0;
            StringBuilder sb = new($"<svg class='js-capsule-svg' viewBox='0 0 {W} {H}' width='100%' height='{H}'>");
            foreach (double f in new[] { 0.0, 0.25, 0.5, 0.75, 1.0 })
            {
                int gy = (int)Math.Round(baseY - f * plotH);
                sb.Append(CultureInfo.InvariantCulture, $"<line x1='{padL}' y1='{gy}' x2='{W - 8}' y2='{gy}' stroke='#EEF2F7'/><text x='{padL - 6}' y='{gy + 3.5:F1}' text-anchor='end' fill='#8C9BAE' font-size='10' font-weight='600'>{(f == 0 ? "0" : Esc(FmtUsd(maxV * f)))}</text>");
            }
            for (int i = 0; i < Math.Min(8, cols.Length); i++)
            {
                int cx = (int)Math.Round(padL + i * stepX + stepX / 2.0);
                int bh = Math.Max(8, (int)Math.Round((cols[i].Val / maxV) * plotH));
                int by = baseY - bh;
                string fill = capPalette[i % capPalette.Length];
                sb.Append(CultureInfo.InvariantCulture,
                    $"<g class='js-stage-col' id='stage-bar-{i}' data-stage='{Esc(cols[i].FullStage)}' data-x='{cx}' data-base-h='{bh}' style='cursor:pointer;'>" +
                    $"<rect class='js-ghost-bar' x='{cx - 8}' y='{by}' width='16' height='{bh}' rx='8' fill='none' stroke='#94A3B8' stroke-width='1.5' stroke-dasharray='3 2' opacity='0'/>" +
                    $"<rect class='js-live-bar' x='{cx - 8}' y='{by}' width='16' height='{bh}' rx='8' fill='{fill}' style='transition:all 0.4s ease;'/>" +
                    $"<text class='js-bar-delta' x='{cx}' y='{Math.Max(12, by - 6)}' text-anchor='middle' fill='#10B981' font-size='9.5' font-weight='800' opacity='0'></text>" +
                    $"<text x='{cx}' y='{H - 7}' text-anchor='middle' fill='#64748B' font-size='10' font-weight='600'>{Esc(cols[i].ShortLbl)}</text></g>");
            }
            sb.Append("<path class='js-shift-arc' d='' fill='none' stroke='#10B981' stroke-width='2.2' stroke-dasharray='4 3' opacity='0'/></svg>");
            return sb.ToString();
        }

        // World Customer Map SVG
        double maxHubPipe = Math.Max(1.0, regionalHubs.Max(h => h.PipelineUsd));
        StringBuilder mapSb = new("<svg id='bento-world-map-svg' viewBox='0 0 652 236' width='100%' height='236'>");
        mapSb.Append("<defs><radialGradient id='map-glow' cx='50%' cy='50%' r='50%'><stop offset='0%' stop-color='#3CCB7F' stop-opacity='0.48'/><stop offset='100%' stop-color='#3CCB7F' stop-opacity='0'/></radialGradient>");
        mapSb.Append("<linearGradient id='corridor-grad' x1='0' y1='0' x2='1' y2='0'><stop offset='0%' stop-color='#2274D4'/><stop offset='100%' stop-color='#3CCB7F'/></linearGradient></defs>");
        mapSb.Append("<rect x='4' y='4' width='644' height='228' rx='14' fill='#F6FAFE'/>");
        foreach (int gy in new[] { 48, 96, 144, 192 }) mapSb.Append($"<line x1='12' y1='{gy}' x2='640' y2='{gy}' stroke='#E9F0F8' stroke-dasharray='3 3'/>");
        mapSb.Append("<path d='M 56 42 L 128 34 L 184 54 L 194 84 L 166 112 L 142 126 L 116 122 L 94 98 L 62 76 Z' fill='#DAE5F2' stroke='#C2D3E6' stroke-width='1.2'/>");
        mapSb.Append("<path d='M 158 136 L 198 142 L 216 172 L 198 216 L 176 220 L 162 182 Z' fill='#DAE5F2' stroke='#C2D3E6' stroke-width='1.2'/>");
        mapSb.Append("<path d='M 284 62 L 298 58 L 302 74 L 286 76 Z' fill='#C9D9EC' stroke='#9FB9D8' stroke-width='1.2'/>");
        mapSb.Append("<path d='M 306 40 L 354 32 L 386 52 L 378 88 L 344 98 L 310 92 L 304 68 Z' fill='#DAE5F2' stroke='#C2D3E6' stroke-width='1.2'/>");
        mapSb.Append("<path d='M 298 106 L 368 102 L 408 122 L 392 168 L 364 206 L 334 202 L 316 156 L 294 132 Z' fill='#E1EAF5' stroke='#CBD9EA' stroke-width='1.2'/>");
        mapSb.Append("<path d='M 392 44 L 516 38 L 574 66 L 562 118 L 516 138 L 456 132 L 414 106 L 388 74 Z' fill='#DAE5F2' stroke='#C2D3E6' stroke-width='1.2'/>");
        mapSb.Append("<path d='M 522 164 L 584 160 L 598 192 L 566 212 L 524 202 Z' fill='#DAE5F2' stroke='#C2D3E6' stroke-width='1.2'/>");
        mapSb.Append("<path d='M 148 92 Q 226 44 304 72' fill='none' stroke='url(#corridor-grad)' stroke-width='2.2' stroke-dasharray='5 4'/>");
        mapSb.Append("<path d='M 304 72 Q 320 56 336 80' fill='none' stroke='#3CCB7F' stroke-width='2'/>");
        mapSb.Append("<path d='M 336 80 Q 420 54 504 134' fill='none' stroke='url(#corridor-grad)' stroke-width='1.8' stroke-dasharray='4 4'/>");
        foreach (var h in regionalHubs)
        {
            int r = Math.Clamp(7 + (int)Math.Round((h.PipelineUsd / maxHubPipe) * 8.0), 7, 15);
            double tagW = Math.Max(96, $"{h.CityTag} · {FmtUsd(h.PipelineUsd)}".Length * 6.1 + 18);
            double tagX = Math.Clamp(h.X - tagW / 2.0, 10, 642 - tagW);
            double tagY = Math.Clamp(h.Id == "eu" ? h.Y + r + 18 : h.Y - r - 24, 8, 204);
            mapSb.Append(CultureInfo.InvariantCulture,
                $"<g id='map-hub-{h.Id}'><circle cx='{h.X:F0}' cy='{h.Y:F0}' r='{r + 12}' fill='url(#map-glow)'/>" +
                $"<circle cx='{h.X:F0}' cy='{h.Y:F0}' r='{r}' fill='{h.Color}' stroke='#FFF' stroke-width='2.5'/>" +
                $"<rect x='{tagX:F0}' y='{tagY:F0}' width='{tagW:F0}' height='21' rx='6' fill='#18202C' opacity='0.94'/>" +
                $"<text x='{tagX + tagW / 2.0:F0}' y='{tagY + 14:F0}' text-anchor='middle' fill='#FFF' font-size='10' font-weight='700'>{Esc(h.CityTag)} · {Esc(FmtUsd(h.PipelineUsd))} ({h.Accounts})</text></g>");
        }
        mapSb.Append("<g id='map-workiq-pin' style='opacity:0;transition:opacity 0.4s ease;'><circle cx='316' cy='64' r='20' fill='url(#map-glow)'/><circle cx='316' cy='64' r='9' fill='#10B981' stroke='#FFF' stroke-width='2.5'/><rect x='242' y='28' width='152' height='22' rx='6' fill='#065F46'/><text id='map-workiq-label' x='318' y='43' text-anchor='middle' fill='#ECFDF5' font-size='10' font-weight='800'>+Work IQ Deal Synced</text></g>");
        mapSb.Append($"<text x='18' y='222' fill='#64748B' font-size='10.5' font-weight='700'>Global Footprint: {activeAccounts} Active Accounts Mapped via Salesforce Billing Country</text></svg>");
        string worldMapSvg = mapSb.ToString();

        // 180-Degree Semicircular Multi-Quarter Renewal & Close-Proximity Radar SVG
        const double rCx = 342, rCy = 346;
        (int Idx, string Label, double A0, double A1, string HdrCol, string B1, string B2)[] radSectors =
        [
            (0, "Overdue & M365 Risk", -88.5, -46.2, "#0E1638", "#DCE8FA", "#E6EFFD"),
            (1, "Closing This Quarter", -43.8, -1.3, "#1363DF", "#D6E6FF", "#E3EEFF"),
            (2, $"Q1 {nextYr} Wave", 1.3, 38.5, "#4DA1FF", "#DCEBFF", "#E7F2FF"),
            (3, $"Q2–H2 {nextYr} Horizon", 51.5, 88.5, "#5B6082", "#E1E5F4", "#EBEEF9"),
        ];
        (int Idx, double RIn, double ROut, string Name)[] radRings =
        [
            (0, 70, 118, "Commit"),
            (1, 122, 172, "Proposal"),
            (2, 176, 226, "Validate"),
            (3, 230, 278, "Watch"),
        ];
        Dictionary<string, List<DealItem>> radCells = new(StringComparer.Ordinal);
        foreach (var d in deals.Take(14))
        {
            string ym = d.CloseDate.Length >= 7 ? d.CloseDate[..7] : curYm;
            int sIdx = string.CompareOrdinal(ym, curYm) < 0 ? 0 : (ym == curYm ? 1 : (string.CompareOrdinal(ym, $"{nextYr}-03") <= 0 ? 2 : 3));
            int baseR = d.Prob >= 75 ? 0 : (d.Prob >= 55 ? 1 : (d.Prob >= 35 ? 2 : 3));
            int chosenR = baseR;
            foreach (int cand in new[] { baseR, Math.Min(3, baseR + 1), Math.Max(0, baseR - 1), 3 })
            {
                if (!radCells.TryGetValue($"{sIdx}:{cand}", out var b) || b.Count < 2) { chosenR = cand; break; }
            }
            string ck = $"{sIdx}:{chosenR}";
            if (!radCells.TryGetValue(ck, out var list)) { list = []; radCells[ck] = list; }
            if (list.Count < 2) list.Add(d);
        }

        double maxDealAmtAll = Math.Max(1.0, deals.Select(d => d.Amount).DefaultIfEmpty(1.0).Max());
        StringBuilder radSb = new("<svg id='bento-renewal-radar-svg' viewBox='0 0 684 362' width='100%' height='362'><defs>");
        foreach (var s in radSectors) radSb.Append($"<path id='radar-hdr-arc-{s.Idx}' d='{ClockwiseArcTextPath(rCx, rCy, 297, s.A0 + 2, s.A1 - 2)}'/>");
        radSb.Append("</defs>");
        foreach (var s in radSectors)
        {
            for (int ri = 0; ri < radRings.Length; ri++)
                radSb.Append($"<path d='{DonutArcPath(rCx, rCy, radRings[ri].ROut, radRings[ri].RIn, s.A0, s.A1)}' fill='{(ri % 2 == 0 ? s.B1 : s.B2)}'/>");
            radSb.Append($"<path d='{DonutArcPath(rCx, rCy, 316, 283, s.A0, s.A1)}' fill='{s.HdrCol}'/><text fill='#FFF' font-size='12' font-weight='800' letter-spacing='0.03em'><textPath href='#radar-hdr-arc-{s.Idx}' startOffset='50%' text-anchor='middle'>{Esc(s.Label)}</textPath></text>");
        }
        foreach (var r in radRings)
        {
            var (lx, ly) = Polar(rCx, rCy, (r.RIn + r.ROut) / 2.0, 45.0);
            radSb.Append(CultureInfo.InvariantCulture, $"<g transform='translate({lx:F1},{ly:F1}) rotate(-45)'><rect x='-30' y='-8' width='60' height='16' rx='6' fill='#FFF' fill-opacity='0.9'/><text x='0' y='3' text-anchor='middle' fill='#1E293B' font-size='8.8' font-weight='800'>{Esc(r.Name)}</text></g>");
        }
        radSb.Append(CultureInfo.InvariantCulture, $"<path d='{DonutArcPath(rCx, rCy, 56, 0.6, -89, 89)}' fill='#F8FAFC' stroke='#DCE6F5' stroke-width='1.5'/><text x='{rCx}' y='{rCy - 20}' text-anchor='middle' fill='#0F172A' font-size='11' font-weight='800'>CLOSE CORE</text><text x='{rCx}' y='{rCy - 6}' text-anchor='middle' fill='#3CCB7F' font-size='9.5' font-weight='800'>⊕ Size = $ Value</text>");
        int bIdx = 0;
        foreach (var kvp in radCells)
        {
            string[] parts = kvp.Key.Split(':');
            var sec = radSectors[int.Parse(parts[0], CultureInfo.InvariantCulture)];
            var ring = radRings[int.Parse(parts[1], CultureInfo.InvariantCulture)];
            for (int k = 0; k < kvp.Value.Count; k++)
            {
                var item = kvp.Value[k];
                double span = sec.A1 - sec.A0;
                double ang = kvp.Value.Count == 1 ? sec.A0 + span * 0.5 : sec.A0 + span * (k == 0 ? 0.30 : 0.72);
                double rPos = kvp.Value.Count == 1 ? (ring.RIn + ring.ROut) * 0.5 : (k == 0 ? ring.RIn + 15 : ring.ROut - 14);
                var (px, py) = Polar(rCx, rCy, rPos, ang);
                double dotR = Math.Clamp(5.2 + Math.Sqrt(item.Amount / maxDealAmtAll) * 5.5, 5.5, 10.5);
                bool risk = sec.Idx == 0 || item.Badge == "AT RISK";
                string fill = risk ? "#E11D48" : sec.HdrCol;
                string sAcc = item.Account.Length > 10 ? item.Account[..9] + "…" : item.Account;
                string pLbl = $"{sAcc} {FmtUsd(item.Amount)}";
                int pW = (int)Math.Round(pLbl.Length * 5.0 + 10);
                double pX = Math.Clamp(px - pW / 2.0, 68, 616 - pW);
                double pY = Math.Max(46, py - dotR - 18);
                radSb.Append(CultureInfo.InvariantCulture, $"<g id='radar-blip-{bIdx++}'>");
                if (risk) radSb.Append(CultureInfo.InvariantCulture, $"<circle cx='{px:F1}' cy='{py:F1}' r='{dotR + 4.5:F1}' fill='none' stroke='#F43F5E' stroke-width='1.6' stroke-dasharray='2.5 2'/>");
                radSb.Append(CultureInfo.InvariantCulture,
                    $"<circle cx='{px:F1}' cy='{py:F1}' r='{dotR:F1}' fill='{fill}' stroke='#FFF' stroke-width='1.6'/>" +
                    $"<path d='M {px - 3:F1} {py:F1} H {px + 3:F1} M {px:F1} {py - 3:F1} V {py + 3:F1}' stroke='#FFF' stroke-width='1.5' stroke-linecap='round'/>" +
                    $"<rect x='{pX:F1}' y='{pY:F1}' width='{pW}' height='16.5' rx='8' fill='#FFF' fill-opacity='0.94' stroke='#DCE6F4' stroke-width='0.9'/>" +
                    $"<text x='{pX + pW / 2.0:F1}' y='{pY + 11.2:F1}' text-anchor='middle' fill='#0F172A' font-size='8.6' font-weight='700'>{Esc(pLbl)}</text></g>");
            }
        }
        radSb.Append(CultureInfo.InvariantCulture, $"<g id='radar-workiq-blip' style='opacity:0;transition:opacity 0.4s ease;'><circle cx='{rCx + 42}' cy='{rCy - 142}' r='15' fill='rgba(16,185,129,0.25)'/><circle cx='{rCx + 42}' cy='{rCy - 142}' r='9.5' fill='#10B981' stroke='#FFF' stroke-width='2'/><rect x='{rCx + 55}' y='{rCy - 151}' width='126' height='19' rx='9.5' fill='#065F46'/><text id='radar-workiq-text' x='{rCx + 118}' y='{rCy - 138}' text-anchor='middle' fill='#FFF' font-size='9' font-weight='800'>+Work IQ Synced</text></g></svg>");
        string semicircularRadarSvg = radSb.ToString();

        // Stakeholder Heatmap + Close Swimlane + MEDDICC Hexagonal Radar + Deal Lollipop SVGs
        string[] pRows = ["High power", "Mid power", "Eval / Ops"];
        string[] sCols = ["Hygiene / Risk", "Neutral / Unverified", "Supporter"];
        StringBuilder hmSb = new();
        for (int c = 0; c < sCols.Length; c++)
            hmSb.Append(CultureInfo.InvariantCulture, $"<text x='{148 + c * 170 + 80}' y='26' text-anchor='middle' fill='#0F172A' font-size='12' font-weight='800'>{Esc(sCols[c].ToUpperInvariant())}</text>");
        for (int r = 0; r < pRows.Length; r++)
        {
            int ry = 44 + r * 116;
            hmSb.Append(CultureInfo.InvariantCulture, $"<text x='136' y='{ry + 54}' text-anchor='end' fill='#0F172A' font-size='12.5' font-weight='700'>{Esc(pRows[r])}</text>");
            for (int c = 0; c < sCols.Length; c++)
            {
                int cx = 148 + c * 170;
                var occ = stakeholders.Where(st => st.Power == pRows[r] && st.Stance == sCols[c]).ToList();
                bool buyerGap = occ.Count == 0 && r == 0 && c == 2;
                string bg = c == 2 && occ.Count > 0 ? "#ECFDF5" : (c == 0 && occ.Count > 0 ? "#FFF1F2" : (buyerGap ? "#FFF8F8" : "#F8FAFC"));
                string brd = c == 2 && occ.Count > 0 ? "#10B981" : ((c == 0 && occ.Count > 0) || buyerGap ? "#E11D48" : "#E2E8F0");
                string vLbl = occ.Count == 0 ? (buyerGap ? "BUYER GAP" : "—") : (occ.Count == 1 ? occ[0].RoleAbbrev : $"{occ.Count} roles");
                hmSb.Append(CultureInfo.InvariantCulture, $"<rect x='{cx}' y='{ry}' width='160' height='104' rx='14' fill='{bg}' stroke='{brd}' stroke-width='1.8'/>");
                for (int k = 0; k < Math.Min(3, occ.Count); k++)
                {
                    int ax = cx + 34 + k * 38;
                    hmSb.Append(CultureInfo.InvariantCulture, $"<circle cx='{ax}' cy='{ry + 42}' r='17' fill='{brd}'/><text x='{ax}' y='{ry + 47}' text-anchor='middle' fill='#FFF' font-size='11.5' font-weight='800'>{Esc(occ[k].Initials)}</text>");
                }
                hmSb.Append(CultureInfo.InvariantCulture, $"<text x='{cx + 80}' y='{ry + 86}' text-anchor='middle' fill='{brd}' font-size='12' font-weight='800'>{Esc(vLbl)}</text>");
            }
        }
        string heatmapSvg = $"<svg viewBox='0 0 658 394' width='100%' height='394'>{hmSb}</svg>";

        string closeTarget = leadDeal?.CloseDate ?? "2026-12-28";
        (int Num, string Step, string Side, string Status, string Fill)[] gates =
        [
            (1, "Technical & Copilot+ Fleet Architecture", "Joint", "COMPLETE", "#45D08A"),
            (2, "Buying Committee & Sponsor Alignment", "Customer", hasExecSupporter && !hasMissingEmail ? "COMPLETE" : "CRITICAL GATE", hasExecSupporter && !hasMissingEmail ? "#45D08A" : "#E11D48"),
            (3, "Deal Desk Commercial Margin Sign-Off", "Us", dealDeskUnapproved ? "CRITICAL GATE" : "COMPLETE", dealDeskUnapproved ? "#E11D48" : "#45D08A"),
            (4, "Security, Zero-Trust & Legal Redlines", "Joint", compFlagCount > 0 ? "CRITICAL GATE" : "IN REVIEW", compFlagCount > 0 ? "#E11D48" : "#2274D4"),
            (5, "Order Counter-Signature & Provisioning", "Customer", "SCHEDULED", "#222B3C"),
        ];
        StringBuilder swimSb = new($"<text x='12' y='16' fill='#64748B' font-size='10.5' font-weight='700'>SIGNATURE GATE</text><text x='648' y='16' text-anchor='end' fill='#0F172A' font-size='10.5' font-weight='800'>CLOSE {Esc(closeTarget)}</text>");
        for (int i = 0; i < gates.Length; i++)
        {
            var g = gates[i];
            int gy = 26 + i * 43;
            int bs = Math.Min(500, 274 + i * 52);
            swimSb.Append(CultureInfo.InvariantCulture,
                $"<rect x='4' y='{gy}' width='648' height='36' rx='10' fill='{(i % 2 == 0 ? "#F8FAFC" : "#FFFFFF")}'/>" +
                $"<circle cx='22' cy='{gy + 18}' r='10' fill='{g.Fill}'/><text x='22' y='{gy + 22}' text-anchor='middle' fill='#FFF' font-size='10.5' font-weight='800'>{g.Num}</text>" +
                $"<text x='40' y='{gy + 16}' fill='#0F172A' font-size='11.5' font-weight='700'>{Esc(g.Step.Length > 30 ? g.Step[..29] + "…" : g.Step)}</text>" +
                $"<text x='40' y='{gy + 29}' fill='#64748B' font-size='9.5' font-weight='600'>{Esc(g.Side)}</text>" +
                $"<rect x='274' y='{gy + 9}' width='370' height='18' rx='9' fill='#EDF2F8'/><rect x='{bs}' y='{gy + 9}' width='144' height='18' rx='9' fill='{g.Fill}'/>" +
                $"<text x='{bs + 72}' y='{gy + 21.5:F1}' text-anchor='middle' fill='#FFF' font-size='9' font-weight='800'>{Esc(g.Status)}</text>");
        }
        string closeSwimSvg = $"<svg viewBox='0 0 658 242' width='100%' height='242'>{swimSb}</svg>";

        (string Code, int Score)[] meddicc =
        [
            ("M", 86),
            ("E", hasExecSupporter ? 88 : 48),
            ("D", 84),
            ("D", 76),
            ("P", dealDeskUnapproved ? 38 : 90),
            ("C", stakeholders.Count >= 2 && !hasMissingEmail ? 85 : 55),
        ];
        int meddiccAvg = (int)Math.Round(meddicc.Average(m => m.Score));
        StringBuilder medRadarSb = new("<svg viewBox='0 0 246 196' width='100%' height='196'>");
        foreach (double lvl in new[] { 0.33, 0.66, 1.0 })
        {
            string pts = string.Join(" ", Enumerable.Range(0, 6).Select(i => { var p = Polar(118, 98, 66 * lvl, i * 60); return string.Create(CultureInfo.InvariantCulture, $"{p.X:F1},{p.Y:F1}"); }));
            medRadarSb.Append($"<polygon points='{pts}' fill='none' stroke='#E2EBF5' stroke-width='1.2'/>");
        }
        var medPts = Enumerable.Range(0, 6).Select(i => Polar(118, 98, 66 * Math.Clamp(meddicc[i].Score / 100.0, 0.15, 1.0), i * 60)).ToList();
        medRadarSb.Append($"<polygon points='{string.Join(" ", medPts.Select(p => string.Create(CultureInfo.InvariantCulture, $"{p.X:F1},{p.Y:F1}")))}' fill='rgba(34,116,212,0.20)' stroke='#2274D4' stroke-width='2.4'/>");
        for (int i = 0; i < 6; i++)
        {
            var lp = Polar(118, 98, 83, i * 60);
            string dc = meddicc[i].Score >= 75 ? "#3CCB7F" : (meddicc[i].Score >= 50 ? "#2274D4" : "#EF4444");
            medRadarSb.Append(CultureInfo.InvariantCulture, $"<circle cx='{medPts[i].X:F1}' cy='{medPts[i].Y:F1}' r='4.5' fill='{dc}' stroke='#FFF' stroke-width='1.5'/><text x='{lp.X:F1}' y='{lp.Y + 3:F1}' text-anchor='middle' fill='#1E293B' font-size='10' font-weight='700'>{meddicc[i].Code} {meddicc[i].Score}%</text>");
        }
        medRadarSb.Append("</svg>");
        string meddiccRadarSvg = medRadarSb.ToString();

        StringBuilder oppLolSb = new("<svg viewBox='0 0 652 224' width='100%' height='224'>");
        var topFive = deals.Take(5).ToList();
        double maxTop5 = Math.Max(1.0, topFive.Select(d => d.Amount).DefaultIfEmpty(1.0).Max());
        for (int i = 0; i < topFive.Count; i++)
        {
            var d = topFive[i];
            int y = 10 + i * 42;
            int bw = Math.Max(20, (int)Math.Round((d.Amount / maxTop5) * 285.0));
            string col = d.Prob >= 75 ? "#45D08A" : (d.Prob >= 55 ? "#2274D4" : "#F59E0B");
            oppLolSb.Append(CultureInfo.InvariantCulture,
                $"<rect x='4' y='{y}' width='644' height='35' rx='10' fill='{(i % 2 == 0 ? "#F7FAFE" : "#FFF")}'/>" +
                $"<text x='14' y='{y + 15}' fill='#0F172A' font-size='12' font-weight='700'>{Esc(d.Name.Length > 30 ? d.Name[..29] + "…" : d.Name)}</text>" +
                $"<text x='14' y='{y + 28}' fill='#64748B' font-size='10' font-weight='600'>{Esc(d.Account.Length > 22 ? d.Account[..21] + "…" : d.Account)} · {Esc(d.CloseDate)}</text>" +
                $"<rect x='242' y='{y + 13}' width='285' height='9' rx='4.5' fill='#E9F0F8'/><rect x='242' y='{y + 13}' width='{bw}' height='9' rx='4.5' fill='{col}'/>" +
                $"<circle cx='{242 + bw}' cy='{y + 17.5:F1}' r='11.5' fill='{col}' stroke='#FFF' stroke-width='2'/><text x='{242 + bw}' y='{y + 21}' text-anchor='middle' fill='#FFF' font-size='8.5' font-weight='800'>{d.Prob}%</text>" +
                $"<text x='636' y='{y + 22}' text-anchor='end' fill='#0F172A' font-size='13' font-weight='800'>{Esc(FmtUsd(d.Amount))}</text>");
        }
        oppLolSb.Append("</svg>");
        string dealLollipopSvg = oppLolSb.ToString();

        double[] cumWt = new double[5];
        double runWt = 0;
        for (int i = 0; i < 5; i++) { runWt += waveWt[i]; cumWt[i] = runWt; }
        string[] waveLabels = [.. waveDefs.Select(w => w.Label)];
        string overviewAreaSvg = BuildSmoothAreaSvg("ov", waveLabels, waveGross, cumWt, $"H1 Wave · {FmtUsd(Math.Max(forwardWaveUsd, weightedPipe))}");
        string growthAreaSvg = BuildSmoothAreaSvg("gr", waveLabels, waveGross, [.. cumWt.Select(v => v + uncapturedEstUsd * 0.6)], $"+Work IQ · {FmtUsd(uncapturedEstUsd)}");

        string regionDonutSvg = BuildRingDonutSvg([.. regionalHubs.Select(h => (h.Label, Math.Max(1, h.PipelineUsd), h.Color))], "EMEA & UK", "Americas");
        string maturityDonutSvg = BuildRingDonutSvg([("Commit / Late", commitStageUsd, "#45D08A"), ("Proposal / Quote", midStageUsd, "#2274D4"), ("Early Stage", earlyStageUsd, "#222B3C")], "Commit", "Proposal");
        string motionDonutSvg = BuildRingDonutSvg([("New Logo", Math.Max(1, newLogoUsd), "#2274D4"), ("Upsell", Math.Max(1, installedBaseUsd), "#45D08A"), ("Work IQ Gap", uncapturedEstUsd, "#222B3C")], "New Business", "Expansion");
        string stageCapsuleSvg = BuildCapsuleBarsSvg([.. stages.Take(8).Select(s => (ShortStage(s.Name), s.Name, s.Amount))]);

        const string chevSvg = "<svg width='18' height='18' viewBox='0 0 20 20' fill='none'><path d='M5 11.5L10 6.5L15 11.5' stroke='#E2E8F0' stroke-width='1.8' stroke-linecap='round'/><path d='M5 16L10 11L15 16' stroke='#94A3B8' stroke-width='1.8' stroke-linecap='round'/></svg>";
        string sparkBarsSvg = string.Concat(new[] { 6, 11, 8, 15, 9, 13, 18, 12, 20, 14 }.Select((h, i) => $"<rect x='{8 + i * 21}' y='{24 - h}' width='9' height='{h}' rx='2.5' fill='{(i == 8 ? "#45D08A" : "#E3EAF2")}'/>"));
        sparkBarsSvg = $"<svg viewBox='0 0 220 24' width='100%' height='24'>{sparkBarsSvg}</svg>";

        string DarkTower(string id, string l1, string v1, int barPct, string l2, string v2, string l3, string v3, string sub3, bool live = false) =>
            $"<aside id='{id}' class='bento-hero' style='background:linear-gradient(180deg,#1A2230 0%,#232D3F 100%);border-radius:20px;padding:24px 22px;color:#F8FAFC;display:flex;flex-direction:column;justify-content:space-between;box-shadow:0 18px 36px rgba(15,23,42,0.16);'>" +
            $"<div><div style='font-size:13.5px;color:#CBD5E1;font-weight:500;margin-bottom:6px;'>{Esc(l1)}</div><div style='display:flex;align-items:center;justify-content:space-between;'><div class='{(live ? "js-hero-total" : "")}' style='font-size:31px;font-weight:800;letter-spacing:-0.025em;color:#FFF;'>{Esc(v1)}</div>{chevSvg}</div><div style='margin-top:16px;height:9px;border-radius:999px;background:rgba(255,255,255,0.10);overflow:hidden;'><div style='width:{Math.Clamp(barPct, 12, 100)}%;height:100%;border-radius:999px;background:linear-gradient(90deg,#3CCB7F,#2274D4);'></div></div></div>" +
            $"<div style='border-top:1px solid rgba(255,255,255,0.08);padding-top:22px;'><div style='font-size:13.5px;color:#CBD5E1;font-weight:500;margin-bottom:6px;'>{Esc(l2)}</div><div style='display:flex;align-items:center;justify-content:space-between;'><div class='{(live ? "js-hero-weighted" : "")}' style='font-size:29px;font-weight:800;letter-spacing:-0.025em;color:#FFF;'>{Esc(v2)}</div>{chevSvg}</div><div class='{(live ? "js-hero-delta-pill" : "")}' style='display:none;margin-top:8px;padding:4px 10px;border-radius:999px;background:rgba(60,203,127,0.18);border:1px solid rgba(60,203,127,0.45);color:#6EE7B7;font-size:11px;font-weight:700;width:fit-content;'></div></div>" +
            $"<div style='border-top:1px solid rgba(255,255,255,0.08);padding-top:22px;'><div style='font-size:13.5px;color:#CBD5E1;font-weight:500;margin-bottom:6px;'>{Esc(l3)}</div><div style='font-size:32px;font-weight:800;color:#FFF;'>{Esc(v3)}</div><div style='font-size:11.5px;color:#94A3B8;margin-top:6px;font-weight:500;'>{Esc(sub3)}</div></div></aside>";

        string InsightRow(string tone, string txt, string pill, string? id = null)
        {
            string icon = tone == "mint"
                ? "<span style='width:22px;height:22px;border-radius:50%;border:2.5px solid #45D08A;display:inline-flex;align-items:center;justify-content:center;flex-shrink:0;'><span style='width:8px;height:8px;border-radius:50%;background:#45D08A;'></span></span>"
                : (tone == "coral"
                    ? "<span style='width:22px;height:22px;border-radius:50%;border:2.5px solid #F43F5E;display:inline-flex;align-items:center;justify-content:center;flex-shrink:0;'><span style='width:8px;height:8px;border-radius:50%;background:#F43F5E;'></span></span>"
                    : "<span style='width:22px;height:22px;border-radius:50%;background:#2274D4;display:inline-block;flex-shrink:0;'></span>");
            return $"<div {(id is not null ? $"id='{id}'" : "")} style='display:flex;align-items:center;justify-content:space-between;gap:10px;padding:6px 0;'><div style='display:flex;align-items:center;gap:10px;min-width:0;'>{icon}<span class='js-insight-text' style='font-size:12px;font-weight:600;color:#1E293B;line-height:1.25;overflow:hidden;text-overflow:ellipsis;'>{Esc(txt)}</span></div><span class='js-insight-pill' style='padding:4px 9px;border-radius:999px;background:#F1F5F9;color:#0F172A;font-size:10.5px;font-weight:700;white-space:nowrap;'>{Esc(pill)}</span></div>";
        }

        string RightStack(string topStat, string topLbl, string rateCap, string rateBig, int ratePct, string subL, string subR, string insTitle, string rowsHtml, bool live = false) =>
            "<div class='bento-right-col' style='display:flex;flex-direction:column;gap:16px;min-height:0;'>" +
            $"<div class='bento-card' style='padding:18px 20px;'><div style='display:flex;justify-content:space-between;align-items:flex-start;'><div><div class='{(live ? "js-right-top-val" : "")}' style='font-size:31px;font-weight:800;color:#0F172A;line-height:1.05;'>{Esc(topStat)}</div><div class='{(live ? "js-right-top-lbl" : "")}' style='font-size:12px;color:#64748B;font-weight:600;margin-top:4px;'>{Esc(topLbl)}</div></div><span style='color:#64748B;font-size:14px;'>︿</span></div><div style='margin-top:12px;'>{sparkBarsSvg}</div></div>" +
            $"<div class='bento-card bento-rate-card' style='padding:18px 20px;'><div style='display:flex;justify-content:space-between;align-items:center;'><span style='font-size:12.5px;font-weight:600;color:#475569;'>{Esc(rateCap)}</span><span style='color:#64748B;font-size:14px;'>︿</span></div><div class='{(live ? "js-right-rate-val" : "")}' style='font-size:34px;font-weight:800;color:#0F172A;margin-top:6px;line-height:1.05;'>{Esc(rateBig)}</div><div style='display:flex;justify-content:space-between;font-size:11.5px;color:#64748B;font-weight:600;margin-top:10px;'><span>{Esc(subL)}</span><span>{Esc(subR)}</span></div><div style='margin-top:7px;height:8px;border-radius:999px;background:#E8EEF6;overflow:hidden;'><div class='{(live ? "js-right-rate-bar" : "")}' style='width:{Math.Clamp(ratePct, 8, 100)}%;height:100%;border-radius:999px;background:#45D08A;transition:width 0.4s ease;'></div></div></div>" +
            $"<div class='bento-card bento-insights' style='padding:18px 20px;flex:1;display:flex;flex-direction:column;justify-content:space-between;'><div class='js-insights-heading' style='font-size:15.5px;font-weight:700;color:#0F172A;margin-bottom:4px;'>{Esc(insTitle)}</div><div style='display:flex;flex-direction:column;justify-content:space-around;flex:1;'>{rowsHtml}</div></div></div>";

        string ActiveAttr(string id) => activeReport == id ? "true" : "false";
        string pageTitle = activeReport switch
        {
            "pipeline-velocity" => "Global Customer Footprint",
            "churn-retention" => "Renewal & Risk Radar",
            "opportunities-desk" => "Deal Review & Risk Gates",
            "sales-growth" => "Sales Growth & Work IQ",
            "stakeholder-map" => "Buying Committee Map",
            "close-plan" => "Close Plan & Call Follow-Up",
            _ => "Sales Overview",
        };

        string runtimeJson = JsonSerializer.Serialize(new
        {
            totalPipelineUsd = totalPipe,
            weightedPipelineUsd = weightedPipe,
            closedWonQtdUsd = wonQtdUsd,
            quotaTargetUsd = quotaUsd,
            stages = stages.Select(s => new { stage = s.Name, count = s.Count, amountUsd = s.Amount, avgProbability = s.AvgProb }).ToArray(),
            workIqGap = new { customerName = uncapturedCustomer, estimatedAmountUsd = uncapturedEstUsd, probabilityPct = 60 },
            titles = new Dictionary<string, string>
            {
                ["forecast-waterfall"] = "Sales Overview",
                ["pipeline-velocity"] = "Global Customer Footprint",
                ["churn-retention"] = "Renewal & Risk Radar",
                ["opportunities-desk"] = "Deal Review & Risk Gates",
                ["sales-growth"] = "Sales Growth & Work IQ",
                ["stakeholder-map"] = "Buying Committee Map",
                ["close-plan"] = "Close Plan & Call Follow-Up",
            },
        }).Replace("</", "<\\/");

        double ukEmeaUsd = ukPipe + euPipe;
        string html = "<!doctype html><html lang='en'><head><meta charset='utf-8'><style>" +
            "* { box-sizing:border-box; } html,body { margin:0;padding:0;width:1280px;height:720px;overflow:hidden;font-family:'Segoe UI',system-ui,sans-serif;background:radial-gradient(circle at 15% 10%,#F7FAFF 0%,#EAF1FA 58%,#E3ECF8 100%);color:#0F172A;font-variant-numeric:tabular-nums; }" +
            ".bento-stage { width:1280px;height:720px;padding:22px 26px 22px;display:flex;flex-direction:column;gap:16px; }" +
            ".bento-header { display:flex;align-items:center;justify-content:space-between;gap:14px;height:46px;flex-shrink:0; }" +
            ".cf-tabs { display:flex;align-items:center;gap:3px;background:rgba(255,255,255,0.88);padding:4px;border-radius:999px;box-shadow:0 6px 18px rgba(15,23,42,0.05); }" +
            ".cf-tab { border:0;background:transparent;color:#475569;font:700 11px/1 'Segoe UI',sans-serif;padding:8px 11px;border-radius:999px;cursor:pointer;white-space:nowrap; }" +
            ".cf-tab[data-active='true'] { background:#1A2230;color:#FFF;box-shadow:0 4px 10px rgba(26,34,48,0.22); }" +
            ".cf-view { display:none;flex:1;min-height:0;grid-template-columns:244px 1fr 266px;gap:18px; } .cf-view[data-active='true'] { display:grid; }" +
            ".bento-card { background:#FFF;border-radius:20px;box-shadow:0 12px 32px rgba(15,23,42,0.055); }" +
            ".bento-center-col { display:flex;flex-direction:column;gap:16px;min-width:0;min-height:0; }" +
            ".bento-bottom-split { display:grid;grid-template-columns:268px 1fr;gap:16px;flex:1;min-height:0; }" +
            "</style></head><body><div id='aria-stage-wrap' class='bento-stage'>" +
            $"<header class='bento-header'><div style='display:flex;align-items:center;gap:12px;min-width:0;'><h1 id='cf-headline' style='margin:0;font-size:32px;font-weight:800;letter-spacing:-0.03em;color:#0F172A;white-space:nowrap;'>{Esc(pageTitle)}</h1><span id='live-sim-pill' style='display:none;padding:4px 11px;border-radius:999px;background:#DCFCE7;color:#065F46;font-size:11.5px;font-weight:800;white-space:nowrap;'></span></div>" +
            "<nav class='cf-tabs'>" +
            $"<button id='report-tab-forecast-waterfall' class='cf-tab' data-target='forecast-waterfall' data-active='{ActiveAttr("forecast-waterfall")}'>01 Overview</button>" +
            $"<button id='report-tab-pipeline-velocity' class='cf-tab' data-target='pipeline-velocity' data-active='{ActiveAttr("pipeline-velocity")}'>02 World Map</button>" +
            $"<button id='report-tab-churn-retention' class='cf-tab' data-target='churn-retention' data-active='{ActiveAttr("churn-retention")}'>03 Renewal Radar</button>" +
            $"<button id='report-tab-opportunities-desk' class='cf-tab' data-target='opportunities-desk' data-active='{ActiveAttr("opportunities-desk")}'>04 Deal Review</button>" +
            $"<button id='report-tab-sales-growth' class='cf-tab' data-target='sales-growth' data-active='{ActiveAttr("sales-growth")}'>05 Growth &amp; Work IQ</button>" +
            $"<button id='report-tab-stakeholder-map' class='cf-tab' data-target='stakeholder-map' data-active='{ActiveAttr("stakeholder-map")}'>06 Buyers</button>" +
            $"<button id='report-tab-close-plan' class='cf-tab' data-target='close-plan' data-active='{ActiveAttr("close-plan")}'>07 Close &amp; Cowork</button>" +
            "</nav></header>" +

            // 01 Sales Overview
            $"<section id='view-forecast-waterfall' class='cf-view' data-active='{ActiveAttr("forecast-waterfall")}'>" +
            DarkTower("bento-hero-overview", "Total Pipeline:", FmtUsdExact(totalPipe), attainmentPct, "Weighted Revenue:", FmtUsdExact(weightedPipe), "Active Customers:", activeAccounts.ToString(CultureInfo.InvariantCulture), $"{oppCount} Open Deals · {recentLeads} Leads", live: true) +
            $"<div class='bento-center-col'><div id='viz-waterfall' class='bento-card bento-trend' style='padding:18px 22px 12px;'><div style='display:flex;justify-content:space-between;align-items:center;margin-bottom:4px;'><span style='font-size:16.5px;font-weight:700;'>Monthly Sales &amp; Pipeline Trends</span><div style='display:flex;gap:14px;font-size:11.5px;font-weight:600;color:#64748B;'><span><i style='display:inline-block;width:8px;height:8px;border-radius:50%;background:#2274D4;margin-right:5px;'></i>Gross Wave</span><span><i style='display:inline-block;width:8px;height:8px;border-radius:50%;background:#3CCB7F;margin-right:5px;'></i>Weighted Trajectory</span></div></div>{overviewAreaSvg}</div>" +
            $"<div class='bento-bottom-split'><div class='bento-card bento-donut' style='padding:16px 18px 12px;'><div style='font-size:16px;font-weight:700;margin-bottom:2px;'>Sales by Region</div>{regionDonutSvg}</div>" +
            $"<div class='bento-card bento-bars' style='padding:16px 18px 12px;'><div style='display:flex;justify-content:space-between;align-items:center;margin-bottom:2px;'><span style='font-size:16px;font-weight:700;'>Pipeline by Stage</span><span style='font-size:10.5px;font-weight:700;color:#2274D4;'>What-If Interactive</span></div>{stageCapsuleSvg}</div></div></div>" +
            RightStack(FmtUsd(avgDealSize), "Average Deal Value", "Current Quota Attainment:", $"{attainmentPct}%", attainmentPct, "Target Coverage", FmtUsd(quotaUsd), "Recent Signals & Insights",
                InsightRow("mint", $"Work IQ: {uncapturedCustomer} meeting unlogged", $"+{FmtUsd(uncapturedEstUsd)}", "insight-workiq-gap") +
                InsightRow("blue", "Proposal → Negotiation stage lever", $"{stages.Count} stages", "insight-stage-lever") +
                InsightRow(overdueCnt > 0 ? "coral" : "mint", $"{overdueCnt} overdue renewal dates need action", FmtUsd(overdueUsd), "insight-overdue"), live: true) +
            "</section>" +

            // 02 Global World Map
            $"<section id='view-pipeline-velocity' class='cf-view' data-active='{ActiveAttr("pipeline-velocity")}'>" +
            DarkTower("bento-hero-map", "Global Pipeline:", FmtUsdExact(totalPipe), 84, "UK & EMEA Hubs:", FmtUsd(ukEmeaUsd), "North America:", FmtUsd(usPipe), $"{activeAccounts} Mapped Enterprise Accounts", live: true) +
            $"<div class='bento-center-col'><div id='viz-funnel' class='bento-card bento-map' style='padding:16px 20px 10px;'><div style='display:flex;justify-content:space-between;align-items:center;margin-bottom:4px;'><span style='font-size:16.5px;font-weight:700;'>Global Customer Footprint &amp; Deal Corridors</span><span style='font-size:11.5px;font-weight:700;color:#2274D4;'>Live Salesforce Billing Country</span></div>{worldMapSvg}</div>" +
            $"<div class='bento-bottom-split'><div id='viz-donut' class='bento-card bento-donut' style='padding:16px 18px 12px;'><div style='font-size:16px;font-weight:700;'>Portfolio Maturity</div>{maturityDonutSvg}</div>" +
            $"<div class='bento-card bento-bars' style='padding:16px 18px 12px;'><div style='font-size:16px;font-weight:700;'>Stage Velocity</div>{stageCapsuleSvg}</div></div></div>" +
            RightStack($"{effectiveConvPct}%", "Weighted Conversion Yield", "EMEA + Americas Share:", $"{(totalPipe > 0 ? Math.Min(99, (int)Math.Round(((ukEmeaUsd + usPipe) / totalPipe) * 100.0)) : 82)}%", 82, "Core Territories", "4 Hubs", "Regional Highlights",
                InsightRow("mint", "UK Hub leads account density", $"{ukAccts} accts") +
                InsightRow("blue", "US Enterprise mega-deal corridor", FmtUsd(usPipe)) +
                InsightRow("mint", "DACH & France banking expansion", FmtUsd(euPipe))) +
            "</section>" +

            // 03 180-Degree Semicircular Renewal & Risk Radar
            $"<section id='view-churn-retention' class='cf-view' data-active='{ActiveAttr("churn-retention")}'>" +
            DarkTower("bento-hero-radar", "Protected On-Time:", FmtUsdExact(Math.Max(0, totalPipe - overdueUsd)), retentionHealthPct, "Overdue / Slipped:", FmtUsdExact(overdueUsd), "Customer Renewals:", FmtUsd(installedBaseUsd), $"{installedBaseCnt} Upgrades · {overdueCnt} Overdue") +
            $"<div id='viz-churn' class='bento-card bento-radar' style='padding:18px 22px 14px;display:flex;flex-direction:column;justify-content:space-between;'><div style='display:flex;justify-content:space-between;align-items:center;'><div><div style='font-size:17px;font-weight:800;'>Multi-Quarter Renewal &amp; Close-Proximity Radar</div><div style='font-size:11.5px;font-weight:600;color:#64748B;'>Inner Core = Imminent Signature (Commit ≥75%) · Bubble Size = $ Deal Value · Dashed Halo = Outlook/Teams Risk</div></div><span style='padding:5px 11px;border-radius:999px;background:#FFF1F2;color:#BE123C;font-size:11px;font-weight:800;'>{overdueCnt} Slipped Deals</span></div>{semicircularRadarSvg}<div style='display:grid;grid-template-columns:repeat(3,1fr);gap:10px;padding:10px 14px;background:#F8FAFC;border-radius:14px;font-size:11px;font-weight:600;color:#334155;'><div><strong style='color:#0E1638;'>■ Overdue / M365 Risk:</strong> Intervene first</div><div><strong style='color:#1363DF;'>■ Current Quarter:</strong> Lock Deal Desk</div><div><strong style='color:#4DA1FF;'>■ Q1–H2 Waves:</strong> Multi-thread C-Suite</div></div></div>" +
            RightStack($"{retentionHealthPct}%", "On-Schedule Book Health", "Installed-Base Share:", $"{(totalPipe > 0 ? (int)Math.Round((installedBaseUsd / totalPipe) * 100.0) : 25)}%", 65, "Retention Radar", $"{installedBaseCnt} Renewals", "Work IQ × CRM Risk Signals",
                InsightRow("coral", "Outlook concern: pricing & close-date drift", $"{overdueCnt} deals") +
                InsightRow("blue", $"Teams thread: {dealDeskStatus}", "Gate 03") +
                InsightRow("mint", $"Unlogged meeting: {uncapturedCustomer}", $"+{FmtUsd(uncapturedEstUsd)}")) +
            "</section>" +

            // 04 Deal Review
            $"<section id='view-opportunities-desk' class='cf-view' data-active='{ActiveAttr("opportunities-desk")}'>" +
            DarkTower("bento-hero-deals", "Mega-Deal Volume:", FmtUsdExact(megaDealsUsd), 78, "High-Prob (≥75%):", FmtUsdExact(highProbUsd), "Open Deals:", oppCount.ToString(CultureInfo.InvariantCulture), $"{megaDeals.Count} Deals ≥ $1M") +
            $"<div class='bento-center-col'><div id='viz-opportunities' class='bento-card' style='padding:16px 20px 12px;'><div style='display:flex;justify-content:space-between;align-items:center;'><span style='font-size:16.5px;font-weight:700;'>Deal Review · Size × Probability</span><span style='font-size:11.5px;font-weight:700;color:#2274D4;'>Deal Desk: {Esc(dealDeskStatus)}</span></div>{dealLollipopSvg}</div>" +
            $"<div class='bento-bottom-split'><div class='bento-card bento-donut' style='padding:16px 18px 12px;'><div style='font-size:16px;font-weight:700;'>Maturity Mix</div>{maturityDonutSvg}</div>" +
            $"<div class='bento-card bento-bars' style='padding:16px 18px 12px;'><div style='font-size:16px;font-weight:700;'>Stage Distribution</div>{stageCapsuleSvg}</div></div></div>" +
            RightStack(FmtUsd(avgDealSize), "Average Opportunity Size", "High-Confidence Share:", $"{(totalPipe > 0 ? (int)Math.Round((highProbUsd / totalPipe) * 100.0) : 45)}%", 62, "Commit Book", FmtUsd(highProbUsd), "Deal Review Signals",
                InsightRow(dealDeskUnapproved ? "coral" : "mint", $"Deal Desk: {dealDeskStatus}", "Margin Gate") +
                InsightRow("blue", $"Compliance: {complianceSummary}", "Cleared") +
                InsightRow("mint", $"{highProbDeals.Count} Commit deals closing soon", FmtUsd(highProbUsd))) +
            "</section>" +

            // 05 Sales Growth & Work IQ Gap
            $"<section id='view-sales-growth' class='cf-view' data-active='{ActiveAttr("sales-growth")}'>" +
            DarkTower("bento-hero-growth", "Forward H1 Wave:", FmtUsdExact(forwardWaveUsd > 0 ? forwardWaveUsd : totalPipe), 88, "New Logo Motion:", FmtUsdExact(newLogoUsd), "Work IQ Upside:", $"+{FmtUsd(uncapturedEstUsd)}", $"Unlogged: {uncapturedCustomer}", live: true) +
            $"<div class='bento-center-col'><div id='viz-growth' class='bento-card' style='padding:18px 22px 12px;'><div style='display:flex;justify-content:space-between;align-items:center;margin-bottom:4px;'><span style='font-size:16.5px;font-weight:700;'>Forward Revenue Surge &amp; Work IQ Delta</span><span style='font-size:11.5px;font-weight:700;color:#10B981;'>Includes Unlogged Meeting Forecast</span></div>{growthAreaSvg}</div>" +
            $"<div class='bento-bottom-split'><div class='bento-card bento-donut' style='padding:16px 18px 12px;'><div style='font-size:16px;font-weight:700;'>Growth Motion Mix</div>{motionDonutSvg}</div>" +
            $"<div id='workiq-gap-card' class='bento-card' style='padding:18px 20px;display:flex;flex-direction:column;justify-content:space-between;background:linear-gradient(145deg,#FFF 0%,#F2FBF7 100%);'><div><div style='display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;'><span style='padding:3px 9px;border-radius:999px;background:#DCFCE7;color:#065F46;font-size:10.5px;font-weight:800;'>WORK IQ × SALESFORCE GAP</span><span style='font-size:13px;font-weight:800;color:#059669;'>+{Esc(FmtUsd(uncapturedEstUsd))}</span></div><div style='font-size:15px;font-weight:800;'>{Esc(uncapturedCustomer)}</div><div style='font-size:12px;color:#334155;margin-top:4px;line-height:1.35;'>Upcoming M365 executive briefing detected with $0 open Salesforce Opportunity logged.</div></div><div id='workiq-sync-status' style='font-size:11px;font-weight:700;color:#2274D4;'>Say &ldquo;Add that deal to Salesforce&rdquo; to sync live &amp; notify Cowork →</div></div></div></div>" +
            RightStack($"+{FmtUsd(Math.Round(uncapturedEstUsd * 0.6))}", "Retrospective Weighted Lift", "Post-Sync Quota Coverage:", $"{Math.Min(145, attainmentPct + 7)}%", Math.Min(100, attainmentPct + 7), "With Work IQ Sync", FmtUsd(netLanding + uncapturedEstUsd * 0.6), "Work IQ Meeting Signals",
                InsightRow("mint", $"Calendar: {uncapturedCustomer} briefing", "Unlogged") +
                InsightRow("blue", "Auto-post delta card into Teams Chat", "Live Chat") +
                InsightRow("mint", "Trigger Mod Admin Copilot Cowork", "Cowork MCP")) +
            "</section>" +

            // 06 Stakeholder Map
            $"<section id='view-stakeholder-map' class='cf-view' data-active='{ActiveAttr("stakeholder-map")}'>" +
            DarkTower("bento-hero-buyers", "Spotlight Account:", accName.Length > 18 ? accName[..18] : accName, 72, "Mapped Committee:", $"{stakeholders.Count} Contacts", "Account Health:", accHealth, accIndustry) +
            $"<div id='viz-heatmap' class='bento-card' style='padding:18px 22px;display:flex;flex-direction:column;justify-content:space-between;'><div style='display:flex;justify-content:space-between;align-items:center;'><span style='font-size:17px;font-weight:800;'>Buying Committee Power × Support Constellation</span><span style='font-size:11.5px;font-weight:700;color:#10B981;'>Top-Right = Mobilized Executive Sponsor</span></div>{heatmapSvg}</div>" +
            RightStack(stakeholders.Count(s => s.Power == "High power").ToString(CultureInfo.InvariantCulture), "C-Suite Decision Makers", "Verified Email Coverage:", $"{(stakeholders.Count > 0 ? (int)Math.Round((stakeholders.Count(s => !s.MissingEmail) / (double)stakeholders.Count) * 100.0) : 100)}%", 88, "Reachability", $"{stakeholders.Count} Contacts", "Stakeholder Roster",
                string.Concat(stakeholders.Take(3).Select(s => InsightRow(s.MissingEmail ? "coral" : (s.Stance == "Supporter" ? "mint" : "blue"), $"{s.Name} · {s.Title}", s.MissingEmail ? "MISSING EMAIL" : s.Stance)))) +
            "</section>" +

            // 07 Close Plan & Copilot Cowork
            $"<section id='view-close-plan' class='cf-view' data-active='{ActiveAttr("close-plan")}'>" +
            DarkTower("bento-hero-close", "Flagship Scope:", FmtUsd(leadDeal?.Amount ?? totalPipe), meddiccAvg, "Target Signature:", closeTarget, "MEDDICC Score:", $"{meddiccAvg}%", $"Deal Desk: {dealDeskStatus}") +
            $"<div class='bento-center-col'><div id='viz-closeplan' class='bento-card' style='padding:16px 20px;flex:1.15;display:flex;flex-direction:column;justify-content:space-between;overflow:hidden;'><div style='display:flex;justify-content:space-between;align-items:center;'><span style='font-size:16.5px;font-weight:700;'>Dated Path-to-Signature Swimlane</span><span style='font-size:11.5px;font-weight:700;color:#2274D4;'>Owners, Milestones &amp; Next Steps</span></div>{closeSwimSvg}</div>" +
            $"<div class='bento-bottom-split' style='flex:0.95;'><div id='viz-meddicc' class='bento-card' style='padding:14px 16px;'><div style='font-size:15px;font-weight:700;'>MEDDICC Radar</div>{meddiccRadarSvg}</div>" +
            "<div id='cowork-status-card' class='bento-card' style='padding:16px 18px;display:flex;flex-direction:column;justify-content:space-between;background:linear-gradient(145deg,#FFF 0%,#F4F7FF 100%);'><div><div style='display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;'><span style='padding:3px 9px;border-radius:999px;background:#DBEAFE;color:#1D4ED8;font-size:10px;font-weight:800;'>MOVE FASTER · COPILOT COWORK</span><span id='cowork-live-badge' style='font-size:10.5px;font-weight:700;color:#475569;'>Ready to Dispatch</span></div><div style='font-size:14.5px;font-weight:800;'>Automated Call Follow-Up &amp; Cowork Telemetry</div><div id='cowork-live-summary' style='font-size:11.5px;color:#334155;margin-top:6px;line-height:1.38;'>Dispatches pipeline changes, customer risks, and next steps directly into Mod Administrator&apos;s Microsoft 365 Copilot / Cowork session and Teams Chat.</div></div><div style='font-size:10.5px;font-weight:700;color:#2274D4;'>Word (.docx) + Teams Chat Card + Work IQ Conversation ID</div></div></div></div>" +
            RightStack($"{meddiccAvg}%", "Composite Deal Readiness", "Signature Gate Progress:", "60%", 60, "3 of 5 Gates", dealDeskStatus.Length > 16 ? dealDeskStatus[..16] : dealDeskStatus, "Call Follow-Up Actions",
                InsightRow("mint", "Draft customer business case & Word close plan", ".docx + .md") +
                InsightRow("blue", "Confirm proposed Salesforce NextStep & new deal", "HITL Ready") +
                InsightRow("mint", "Trigger Mod Admin Copilot Cowork sales telemetry", "Work IQ MCP")) +
            "</section></div>" +

            // Embedded Interactive What-If & Work IQ Runtime
            $"<script>(function(){{var MODEL={runtimeJson};function fmtExact(n){{return '$'+Math.round(Math.abs(n)).toLocaleString('en-US');}}function fmtCompact(n){{var a=Math.abs(n),s=n<0?'-':'';if(a>=1e6)return s+'$'+(a/1e6).toFixed(2)+'M';if(a>=1e3)return s+'$'+Math.round(a/1e3)+'K';return s+'$'+Math.round(a);}}function probFor(st){{var l=String(st||'').toLowerCase();if(l.indexOf('won')>=0)return 100;if(l.indexOf('negot')>=0||l.indexOf('review')>=0||l.indexOf('commit')>=0)return 90;if(l.indexOf('proposal')>=0||l.indexOf('quote')>=0)return 75;if(l.indexOf('percep')>=0)return 70;if(l.indexOf('decision')>=0)return 60;if(l.indexOf('value')>=0)return 50;if(l.indexOf('needs')>=0)return 30;if(l.indexOf('qualif')>=0)return 20;return 15;}}" +
            "window.__ariaSwitchTab=function(target){var tabs=document.querySelectorAll('.cf-tab');for(var j=0;j<tabs.length;j++)tabs[j].setAttribute('data-active',tabs[j].getAttribute('data-target')===target?'true':'false');var vs=document.querySelectorAll('.cf-view');for(var k=0;k<vs.length;k++)vs[k].setAttribute('data-active',vs[k].id==='view-'+target?'true':'false');var h=document.getElementById('cf-headline');if(h&&MODEL.titles&&MODEL.titles[target])h.textContent=MODEL.titles[target];return target;};" +
            "var tabs=document.querySelectorAll('.cf-tab');for(var i=0;i<tabs.length;i++){tabs[i].addEventListener('click',function(){var t=this.getAttribute('data-target');if(t)window.__ariaSwitchTab(t);});}" +
            "var colsAll=document.querySelectorAll('.js-stage-col');for(var sc=0;sc<colsAll.length;sc++){colsAll[sc].addEventListener('click',function(){var st=this.getAttribute('data-stage');if(st)window.__ariaSimulateStageShift({fromStage:st,fractionPct:100});});}" +
            "window.__ariaSimulateStageShift=function(spec){spec=spec||{};if(spec.reset){var sp0=document.getElementById('live-sim-pill');if(sp0)sp0.style.display='none';document.querySelectorAll('.js-hero-weighted').forEach(function(e){e.textContent=fmtExact(MODEL.weightedPipelineUsd);});document.querySelectorAll('.js-hero-delta-pill').forEach(function(e){e.style.display='none';});return JSON.stringify({reset:true});}" +
            "var stages=MODEL.stages||[];var qFrom=String(spec.fromStage||'Proposal').toLowerCase();var srcIdx=0;for(var x=0;x<stages.length;x++){if(String(stages[x].stage).toLowerCase().indexOf(qFrom)>=0){srcIdx=x;break;}}var src=stages[srcIdx]||{stage:'Proposal/Price Quote',count:4,amountUsd:5400000,avgProbability:60};var ladder=['Prospecting','Qualification','Needs Analysis','Value Proposition','Id. Decision Makers','Perception Analysis','Proposal/Price Quote','Negotiation/Review','Closed Won'];var li=ladder.findIndex(function(v){return v.toLowerCase()===String(src.stage).toLowerCase();});var defNext=li>=0&&li<ladder.length-1?ladder[li+1]:'Negotiation/Review';var toSt=spec.toStage||defNext;var frac=Math.max(10,Math.min(100,Number(spec.fractionPct||100)));var gross=Math.round((src.amountUsd||0)*(frac/100));var cnt=Math.max(1,Math.round((src.count||1)*(frac/100)));var pF=src.avgProbability||probFor(src.stage);var pT=Math.min(100,Math.max(pF+15,probFor(toSt)));var wtD=Math.round(gross*((pT-pF)/100));var newWt=MODEL.weightedPipelineUsd+wtD;var newAtt=Math.round(((MODEL.closedWonQtdUsd+newWt)/Math.max(1,MODEL.quotaTargetUsd))*100);" +
            "window.__ariaSwitchTab('forecast-waterfall');var sp=document.getElementById('live-sim-pill');if(sp){sp.textContent='● What-If +'+fmtCompact(wtD);sp.style.display='inline-block';}" +
            "document.querySelectorAll('.js-hero-weighted').forEach(function(e){e.textContent=fmtExact(newWt);});document.querySelectorAll('.js-hero-delta-pill').forEach(function(e){e.textContent='+'+fmtCompact(wtD)+' ▲ ('+pF+'% → '+pT+'%)';e.style.display='block';});document.querySelectorAll('.js-right-top-val').forEach(function(e){e.textContent='+'+fmtCompact(wtD);});document.querySelectorAll('.js-right-top-lbl').forEach(function(e){e.textContent='Simulated Weighted Lift';});document.querySelectorAll('.js-right-rate-val').forEach(function(e){e.textContent=newAtt+'%';});document.querySelectorAll('.js-right-rate-bar').forEach(function(e){e.style.width=Math.min(100,newAtt)+'%';});document.querySelectorAll('.js-peak-pill-text').forEach(function(e){e.textContent='Shift +'+fmtCompact(wtD);});document.querySelectorAll('.js-whatif-curve').forEach(function(e){e.setAttribute('transform','translate(0,-16)');e.style.opacity='1';});" +
            "var av=document.getElementById('view-forecast-waterfall');if(av){var cs=av.querySelectorAll('.js-stage-col');var fX=null,tX=null;cs.forEach(function(g){var st=String(g.getAttribute('data-stage')||'');var bH=Number(g.getAttribute('data-base-h')||30);var cx=Number(g.getAttribute('data-x')||80);var gh=g.querySelector('.js-ghost-bar');var lv=g.querySelector('.js-live-bar');var dt=g.querySelector('.js-bar-delta');if(st.toLowerCase()===String(src.stage).toLowerCase()){fX=cx;var sH=Math.max(6,Math.round(bH*(1-frac/100)));if(gh)gh.style.opacity='1';if(lv){lv.setAttribute('y',String(170-sH));lv.setAttribute('height',String(sH));lv.setAttribute('fill','#94A3B8');}if(dt){dt.textContent='-'+fmtCompact(gross);dt.setAttribute('fill','#64748B');dt.style.opacity='1';}}else if(st.toLowerCase().indexOf(String(toSt).toLowerCase().split('/')[0])>=0){tX=cx;var gH=Math.min(148,bH+34);if(gh)gh.style.opacity='1';if(lv){lv.setAttribute('y',String(170-gH));lv.setAttribute('height',String(gH));lv.setAttribute('fill','#10B981');}if(dt){dt.textContent='+'+fmtCompact(gross);dt.setAttribute('y',String(Math.max(12,164-gH)));dt.setAttribute('fill','#059669');dt.style.opacity='1';}}});var arc=av.querySelector('.js-shift-arc');if(arc&&fX!==null&&tX!==null){arc.setAttribute('d','M '+fX+' 92 Q '+((fX+tX)/2)+' 34 '+tX+' 78');arc.style.opacity='1';}var hd=av.querySelector('.js-insights-heading');if(hd)hd.textContent='Knock-On Pipeline Impact';var tx=av.querySelectorAll('.js-insight-text');var pl=av.querySelectorAll('.js-insight-pill');if(tx[0])tx[0].textContent=cnt+' deals → '+toSt.split('/')[0]+' ('+pF+'%→'+pT+'%)';if(pl[0])pl[0].textContent='+'+fmtCompact(wtD);if(tx[1])tx[1].textContent='Deal Desk & Legal gate load increases this week';if(pl[1])pl[1].textContent='+'+cnt+' gates';if(tx[2])tx[2].textContent='Backfill '+(cnt+2)+' mid-funnel leads for next quarter';if(pl[2])pl[2].textContent=newAtt+'% quota';}" +
            "return JSON.stringify({ok:true,fromStage:src.stage,toStage:toSt,shiftedDealCount:cnt,shiftedGrossUsd:gross,weightedDeltaUsd:wtD,afterWeightedUsd:newWt,afterAttainmentPct:newAtt});};" +
            "window.__ariaApplyWorkIqDeal=function(deal){deal=deal||{};var amt=Number(deal.amountUsd||MODEL.workIqGap.estimatedAmountUsd||1850000);var prob=Number(deal.probability||60);var wtL=Math.round(amt*(prob/100));var cust=String(deal.customerName||MODEL.workIqGap.customerName||'Strategic Account');var newT=MODEL.totalPipelineUsd+amt;var newW=MODEL.weightedPipelineUsd+wtL;var newA=Math.round(((MODEL.closedWonQtdUsd+newW)/Math.max(1,MODEL.quotaTargetUsd))*100);var sp=document.getElementById('live-sim-pill');if(sp){sp.textContent='● Work IQ +'+fmtCompact(amt);sp.style.display='inline-block';}document.querySelectorAll('.js-hero-total').forEach(function(e){e.textContent=fmtExact(newT);});document.querySelectorAll('.js-hero-weighted').forEach(function(e){e.textContent=fmtExact(newW);});document.querySelectorAll('.js-hero-delta-pill').forEach(function(e){e.textContent='+Work IQ Synced: +'+fmtCompact(wtL)+' ▲';e.style.display='block';});document.querySelectorAll('.js-right-rate-val').forEach(function(e){e.textContent=newA+'%';});document.querySelectorAll('.js-right-rate-bar').forEach(function(e){e.style.width=Math.min(100,newA)+'%';});document.querySelectorAll('.js-whatif-curve').forEach(function(e){e.setAttribute('transform','translate(0,-14)');e.style.opacity='1';});var mp=document.getElementById('map-workiq-pin');var ml=document.getElementById('map-workiq-label');if(mp)mp.style.opacity='1';if(ml)ml.textContent=cust.slice(0,14)+' · +'+fmtCompact(amt);var rp=document.getElementById('radar-workiq-blip');var rl=document.getElementById('radar-workiq-text');if(rp)rp.style.opacity='1';if(rl)rl.textContent=cust.slice(0,12)+' · '+fmtCompact(amt);var ss=document.getElementById('workiq-sync-status');if(ss)ss.textContent='✓ Synced to Salesforce & Teams Chat · Pipeline now '+fmtCompact(newT);if(deal.coworkConversationId){var cb=document.getElementById('cowork-live-badge');var cs2=document.getElementById('cowork-live-summary');if(cb){cb.textContent='✓ Dispatched to Mod Admin Cowork';cb.style.color='#059669';}if(cs2)cs2.textContent='Active M365 Copilot / Cowork Conversation ID: '+deal.coworkConversationId+' — Sales telemetry & follow-up brief live.';}return JSON.stringify({ok:true,newTotalPipelineUsd:newT,newWeightedPipelineUsd:newW,newAttainmentPct:newA});};})();</script></body></html>";

        string leadSummary = leadDeal is not null ? $"'{leadDeal.Name}' ({leadDeal.Account}, {FmtUsd(leadDeal.Amount)})" : accName;
        return new RenderedSalesReport(
            activeReport,
            $"Copilotforce · {pageTitle} · {accName}",
            statusBadge,
            spotlightSelector,
            totalPipe,
            weightedPipe,
            netLanding,
            quotaUsd,
            attainmentPct,
            overdueUsd,
            overdueCnt,
            installedBaseUsd,
            installedBaseCnt,
            forwardWaveUsd,
            activeAccounts,
            oppCount,
            stakeholders.Count,
            accName,
            accHealth,
            dealDeskStatus,
            leadSummary,
            html,
            uncapturedCustomer,
            uncapturedEstUsd,
            "Proposal/Price Quote");
    }
}
