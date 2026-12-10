using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using System.Net;
using System.Text;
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
        string Html);

    private sealed record StageItem(string Name, int Count, double Amount, double Weighted, int AvgProb);
    private sealed record DealItem(string Id, string Name, string Account, string Owner, double Amount, string Stage, int Prob, string CloseDate, string Badge);
    private sealed record StakeholderItem(string Id, string Name, string Initials, string Title, string RoleAbbrev, string Power, string Stance, bool MissingEmail);

    private static string Esc(string? raw) => WebUtility.HtmlEncode(raw ?? string.Empty);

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
        double span = Math.Clamp(endDeg - startDeg, 0.8, 359.4);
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

    public static string NormalizeReportType(string? raw)
    {
        string s = (raw ?? string.Empty).Trim().ToLowerInvariant().Replace('_', '-');
        return s switch
        {
            "pipeline" or "pipeline-velocity" or "funnel" or "team-pipeline" => "pipeline-velocity",
            "opportunities" or "opportunities-desk" or "deals" or "top-deals" or "mega-deals" => "opportunities-desk",
            "growth" or "sales-growth" or "revenue-growth" or "expansion" => "sales-growth",
            "churn" or "churn-retention" or "retention" or "renewals" or "overdue" or "slippage" => "churn-retention",
            "stakeholder" or "stakeholders" or "stakeholder-map" or "contacts" or "account-360" => "stakeholder-map",
            "close-plan" or "closeplan" or "meddicc" or "deal-review" or "deal-desk" => "close-plan",
            _ => "forecast-waterfall",
        };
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

        // 1. Bullet Meter + Waterfall SVG
        double meterMax = Math.Max(Math.Max(quotaUsd * 1.2, netLanding * 1.15), Math.Max(totalPipe * 0.65, 1.0));
        int meterW = 1140;
        int landingW = (int)Math.Clamp(Math.Round((netLanding / meterMax) * meterW), 8, meterW);
        int grossW = (int)Math.Clamp(Math.Round((grossWeighted / meterMax) * meterW), landingW, meterW);
        int quotaPinX = (int)Math.Clamp(Math.Round((quotaUsd / meterMax) * meterW), 12, meterW - 6);
        int pinBoxX = Math.Clamp(20 + quotaPinX - 68, 20, 1020);
        int pinTextX = Math.Clamp(20 + quotaPinX, 88, 1088);

        string bulletSvg = string.Create(CultureInfo.InvariantCulture,
            $"<svg viewBox='0 0 1180 60' width='100%' height='60'>" +
            $"<rect x='20' y='20' width='{meterW / 2}' height='20' rx='6' fill='#FDECEE'/>" +
            $"<rect x='{20 + meterW / 2}' y='20' width='{meterW / 4}' height='20' fill='#FFF4E5'/>" +
            $"<rect x='{20 + (meterW * 3) / 4}' y='20' width='{meterW / 4}' height='20' rx='6' fill='#E6F4FE'/>" +
            $"<rect x='20' y='24' width='{grossW}' height='12' rx='5' fill='#90C2F9' opacity='0.65'/>" +
            $"<rect x='20' y='23' width='{landingW}' height='14' rx='5' fill='#0176D3'/>" +
            $"<line x1='{20 + quotaPinX}' y1='10' x2='{20 + quotaPinX}' y2='47' stroke='#032D60' stroke-width='3.5'/>" +
            $"<rect x='{pinBoxX}' y='0' width='136' height='17' rx='8.5' fill='#032D60'/>" +
            $"<text x='{pinTextX}' y='12' text-anchor='middle' fill='#FFFFFF' font-size='10.5' font-weight='800'>QUOTA {Esc(FmtUsd(quotaUsd))}</text>" +
            $"<text x='20' y='55' fill='#526071' font-size='11.5' font-weight='700'>$0</text>" +
            $"<text x='590' y='55' text-anchor='middle' fill='#032D60' font-size='12' font-weight='800'>Risk-Adjusted Net Landing: {Esc(FmtUsd(netLanding))} ({attainmentPct}% of Target)</text>" +
            $"<text x='1160' y='55' text-anchor='end' fill='#526071' font-size='11.5' font-weight='700'>Gross Weighted: {Esc(FmtUsd(grossWeighted))}</text>" +
            $"</svg>");

        double wfPeak = Math.Max(Math.Max(quotaUsd, grossWeighted), Math.Max(netLanding, 1.0)) * 1.16;
        const int wfTop = 34, wfBottom = 296, wfH = 262;
        int YFor(double v) => (int)Math.Round(wfBottom - (Math.Max(0, v) / wfPeak) * wfH);
        (string Label, double Delta, double Run, string Role, string Fill)[] wfSteps =
        [
            ("Won QTD", wonQtdUsd, wonQtdUsd, "base", "#2E844A"),
            ("+ Commit", commitStageUsd, wonQtdUsd + commitStageUsd, "inc", "#0176D3"),
            ("+ Proposal", midStageUsd, wonQtdUsd + commitStageUsd + midStageUsd, "inc", "#1B96FF"),
            ("+ Early Wt.", earlyStageUsd, grossWeighted, "inc", "#0B5CAB"),
            ("− Gate Risk", -slipRiskUsd, netLanding, "dec", "#BA0517"),
            ("Net Landing", netLanding, netLanding, "total", "#032D60"),
        ];

        StringBuilder wfBars = new();
        double prevRun = 0;
        for (int i = 0; i < wfSteps.Length; i++)
        {
            var s = wfSteps[i];
            int x = 56 + i * 107;
            double topV = s.Role is "base" or "total" ? s.Run : (s.Delta >= 0 ? s.Run : prevRun);
            double botV = s.Role is "base" or "total" ? 0 : (s.Delta >= 0 ? prevRun : s.Run);
            int yT = YFor(topV);
            int yB = YFor(botV);
            int bh = Math.Max(6, yB - yT);
            string lbl = s.Role is "base" or "total" ? FmtUsd(s.Run) : FmtSignedUsd(s.Delta);
            string lblCol = s.Role == "dec" ? "#BA0517" : "#032D60";
            if (i > 0)
            {
                int prevX = 56 + (i - 1) * 107 + 74;
                int cy = YFor(prevRun);
                wfBars.Append(CultureInfo.InvariantCulture, $"<line x1='{prevX}' y1='{cy}' x2='{x}' y2='{cy}' stroke='#94A3B8' stroke-width='1.5' stroke-dasharray='4 3'/>");
            }
            wfBars.Append(CultureInfo.InvariantCulture,
                $"<rect x='{x}' y='{yT}' width='74' height='{bh}' rx='7' fill='{s.Fill}'/>" +
                $"<text x='{x + 37}' y='{Math.Max(18, yT - 8)}' text-anchor='middle' fill='{lblCol}' font-size='14.5' font-weight='800'>{Esc(lbl)}</text>" +
                $"<text x='{x + 37}' y='{wfBottom + 22}' text-anchor='middle' fill='#1E293B' font-size='12.5' font-weight='700'>{Esc(s.Label)}</text>");
            prevRun = s.Run;
        }
        int qY = YFor(quotaUsd);
        string waterfallSvg = string.Create(CultureInfo.InvariantCulture,
            $"<svg viewBox='0 0 688 334' width='100%' height='334'>" +
            $"<line x1='46' y1='{qY}' x2='674' y2='{qY}' stroke='#032D60' stroke-width='2' stroke-dasharray='6 4'/>" +
            $"<rect x='52' y='{Math.Max(4, qY - 20)}' width='122' height='18' rx='4' fill='#E6F0FA'/>" +
            $"<text x='113' y='{Math.Max(16, qY - 7)}' text-anchor='middle' fill='#032D60' font-size='10.5' font-weight='800'>TARGET {Esc(FmtUsd(quotaUsd))}</text>" +
            $"<line x1='46' y1='{wfBottom}' x2='674' y2='{wfBottom}' stroke='#CBD5E1' stroke-width='1.5'/>" +
            $"{wfBars}</svg>");

        // 2. Stage Funnel + Donut SVG
        StringBuilder funnelRows = new();
        double maxStageAmt = Math.Max(1.0, stages.Take(6).Select(s => s.Amount).DefaultIfEmpty(1.0).Max());
        int fIdx = 0;
        foreach (StageItem s in stages.Take(6))
        {
            int ry = 14 + fIdx * 54;
            int bw = Math.Max(10, (int)Math.Round((s.Amount / maxStageAmt) * 335.0));
            int wbw = Math.Max(6, (int)Math.Round((s.Weighted / maxStageAmt) * 335.0));
            string shortSt = s.Name.Length > 22 ? s.Name[..21] + "…" : s.Name;
            funnelRows.Append(CultureInfo.InvariantCulture,
                $"<text x='8' y='{ry + 18}' fill='#032D60' font-size='13.5' font-weight='800'>{Esc(shortSt)}</text>" +
                $"<text x='8' y='{ry + 34}' fill='#64748B' font-size='11' font-weight='600'>{s.Count} deals · {s.AvgProb}% prob</text>" +
                $"<rect x='192' y='{ry + 6}' width='335' height='30' rx='8' fill='#EDF3FA'/>" +
                $"<rect x='192' y='{ry + 6}' width='{bw}' height='30' rx='8' fill='#0176D3'/>" +
                $"<rect x='192' y='{ry + 14}' width='{wbw}' height='14' rx='5' fill='#032D60'/>" +
                $"<text x='538' y='{ry + 21}' fill='#032D60' font-size='15' font-weight='800'>{Esc(FmtUsd(s.Amount))}</text>" +
                $"<text x='538' y='{ry + 35}' fill='#0176D3' font-size='11' font-weight='700'>Wt {Esc(FmtUsd(s.Weighted))}</text>");
            fIdx++;
        }
        string funnelSvg = $"<svg viewBox='0 0 668 344' width='100%' height='344'>{funnelRows}</svg>";

        double donutSum = Math.Max(1.0, commitStageUsd + midStageUsd + earlyStageUsd);
        (string Lbl, double Val, string Col)[] donutSlices =
        [
            ("Commit / Late", commitStageUsd, "#032D60"),
            ("Proposal / Quote", midStageUsd, "#0176D3"),
            ("Discovery / Early", earlyStageUsd, "#5AB0FF"),
        ];
        StringBuilder donutArcs = new();
        StringBuilder donutLeg = new();
        double curA = 0;
        for (int i = 0; i < donutSlices.Length; i++)
        {
            var sl = donutSlices[i];
            double sp = (sl.Val / donutSum) * 360.0;
            if (sp > 0.5)
            {
                donutArcs.Append($"<path d='{DonutArcPath(102, 102, 86, 54, curA, curA + sp)}' fill='{sl.Col}' stroke='#FFFFFF' stroke-width='2'/>");
                curA += sp;
            }
            int ly = 44 + i * 50;
            int pct = (int)Math.Round((sl.Val / donutSum) * 100.0);
            donutLeg.Append(CultureInfo.InvariantCulture,
                $"<rect x='214' y='{ly - 12}' width='12' height='28' rx='4' fill='{sl.Col}'/>" +
                $"<text x='234' y='{ly}' fill='#032D60' font-size='13' font-weight='800'>{Esc(sl.Lbl)}</text>" +
                $"<text x='234' y='{ly + 16}' fill='#526071' font-size='12' font-weight='700'>{Esc(FmtUsd(sl.Val))} ({pct}%)</text>");
        }
        string donutSvg = $"<svg viewBox='0 0 430 204' width='100%' height='204'>{donutArcs}<text x='102' y='98' text-anchor='middle' fill='#032D60' font-size='21' font-weight='800'>{Esc(FmtUsd(weightedPipe))}</text><text x='102' y='116' text-anchor='middle' fill='#64748B' font-size='10' font-weight='800'>WEIGHTED</text>{donutLeg}</svg>";

        // 3. 3x3 Stakeholder Power x Stance Heatmap SVG
        string[] pRows = ["High power", "Mid power", "Eval / Ops"];
        string[] sCols = ["Hygiene / Risk", "Neutral / Unverified", "Supporter"];
        StringBuilder hmSb = new();
        for (int c = 0; c < sCols.Length; c++)
        {
            int cx = 148 + c * 170 + 80;
            hmSb.Append(CultureInfo.InvariantCulture, $"<text x='{cx}' y='26' text-anchor='middle' fill='#032D60' font-size='12.5' font-weight='800'>{Esc(sCols[c].ToUpperInvariant())}</text>");
        }
        for (int r = 0; r < pRows.Length; r++)
        {
            int ry = 44 + r * 118;
            hmSb.Append(CultureInfo.InvariantCulture, $"<text x='136' y='{ry + 54}' text-anchor='end' fill='#032D60' font-size='13' font-weight='800'>{Esc(pRows[r])}</text>");
            for (int c = 0; c < sCols.Length; c++)
            {
                int cx = 148 + c * 170;
                var occ = stakeholders.Where(st => st.Power == pRows[r] && st.Stance == sCols[c]).ToList();
                bool buyerGap = occ.Count == 0 && r == 0 && c == 2;
                string bg = c == 2 && occ.Count > 0 ? "#E6F7ED" : (c == 0 && occ.Count > 0 ? "#FDECEE" : (buyerGap ? "#FFF8F8" : "#F5F8FC"));
                string brd = c == 2 && occ.Count > 0 ? "#2E844A" : ((c == 0 && occ.Count > 0) || buyerGap ? "#BA0517" : "#DCE5F2");
                string dash = buyerGap ? "stroke-dasharray='6 4'" : string.Empty;
                string vLbl = occ.Count == 0
                    ? (buyerGap ? "BUYER GAP" : "—")
                    : (occ.Count == 1
                        ? occ[0].RoleAbbrev
                        : (occ.Count == 2 ? $"{occ[0].RoleAbbrev}+{occ[1].RoleAbbrev}" : $"{occ.Count} roles"));
                hmSb.Append(CultureInfo.InvariantCulture, $"<rect x='{cx}' y='{ry}' width='160' height='108' rx='12' fill='{bg}' stroke='{brd}' stroke-width='2' {dash}/>");
                if (occ.Count > 0)
                {
                    for (int k = 0; k < Math.Min(3, occ.Count); k++)
                    {
                        int ax = cx + 34 + k * 38;
                        hmSb.Append(CultureInfo.InvariantCulture, $"<circle cx='{ax}' cy='{ry + 44}' r='18' fill='{brd}'/><text x='{ax}' y='{ry + 49}' text-anchor='middle' fill='#FFFFFF' font-size='12' font-weight='800'>{Esc(occ[k].Initials)}</text>");
                    }
                }
                else if (buyerGap)
                {
                    hmSb.Append(CultureInfo.InvariantCulture, $"<text x='{cx + 80}' y='{ry + 48}' text-anchor='middle' fill='#BA0517' font-size='13' font-weight='800'>UNTHREADED</text>");
                }
                hmSb.Append(CultureInfo.InvariantCulture, $"<text x='{cx + 80}' y='{ry + 88}' text-anchor='middle' fill='{brd}' font-size='13' font-weight='800'>{Esc(vLbl)}</text>");
            }
        }
        string heatmapSvg = $"<svg viewBox='0 0 658 398' width='100%' height='398'>{hmSb}</svg>";

        // 4. Close Plan Swimlane + MEDDICC SVG
        string closeTarget = leadDeal?.CloseDate ?? "2026-12-28";
        (int Num, string Step, string Side, string Status, string Fill)[] gates =
        [
            (1, "Technical & Copilot+ Architecture Fit", "JOINT", "COMPLETE", "#2E844A"),
            (2, "Buying Committee & Sponsor Alignment", "CUSTOMER", hasExecSupporter && !hasMissingEmail ? "COMPLETE" : "CRITICAL GATE", hasExecSupporter && !hasMissingEmail ? "#2E844A" : "#BA0517"),
            (3, "Deal Desk Commercial Margin Sign-Off", "US", dealDeskUnapproved ? "CRITICAL GATE" : "COMPLETE", dealDeskUnapproved ? "#BA0517" : "#2E844A"),
            (4, "Security, Zero-Trust & Legal Redlines", "JOINT", compFlagCount > 0 ? "CRITICAL GATE" : "IN REVIEW", compFlagCount > 0 ? "#BA0517" : "#0F6CBD"),
            (5, "Executive Order Counter-Signature", "CUSTOMER", "SCHEDULED", "#032D60"),
        ];
        StringBuilder swimSb = new();
        swimSb.Append($"<text x='12' y='18' fill='#64748B' font-size='11' font-weight='800'>SIGNATURE GATE</text><text x='650' y='18' text-anchor='end' fill='#032D60' font-size='11' font-weight='800'>CLOSE {Esc(closeTarget)}</text>");
        for (int i = 0; i < gates.Length; i++)
        {
            var g = gates[i];
            int gy = 30 + i * 57;
            int bw = 152;
            int bs = Math.Min(646 - bw, 276 + i * 54);
            string shortStep = g.Step.Length > 30 ? g.Step[..29] + "…" : g.Step;
            swimSb.Append(CultureInfo.InvariantCulture,
                $"<rect x='6' y='{gy}' width='654' height='48' rx='10' fill='{(i % 2 == 0 ? "#F8FAFD" : "#FFFFFF")}' stroke='#E6ECF5'/>" +
                $"<circle cx='25' cy='{gy + 24}' r='11.5' fill='{g.Fill}'/><text x='25' y='{gy + 28}' text-anchor='middle' fill='#FFFFFF' font-size='11.5' font-weight='800'>{g.Num}</text>" +
                $"<text x='44' y='{gy + 21}' fill='#032D60' font-size='12' font-weight='800'>{Esc(shortStep)}</text>" +
                $"<text x='44' y='{gy + 37}' fill='#526071' font-size='10.5' font-weight='700'>{Esc(g.Side)}</text>" +
                $"<rect x='276' y='{gy + 13}' width='370' height='22' rx='11' fill='#EDF2F8'/>" +
                $"<rect x='{bs}' y='{gy + 13}' width='{bw}' height='22' rx='11' fill='{g.Fill}'/>" +
                $"<text x='{bs + bw / 2}' y='{gy + 28}' text-anchor='middle' fill='#FFFFFF' font-size='10' font-weight='800'>{Esc(g.Status)}</text>");
        }
        string closeSwimSvg = $"<svg viewBox='0 0 668 320' width='100%' height='320'>{swimSb}</svg>";

        (string Code, string Lbl, int Score, string Col)[] meddicc =
        [
            ("M", "Metrics & ROI", 86, "#2E844A"),
            ("E", "Economic Buyer", hasExecSupporter ? 88 : 44, hasExecSupporter ? "#2E844A" : "#BA0517"),
            ("D", "Decision Criteria", 84, "#2E844A"),
            ("D", "Decision Process", 76, "#2E844A"),
            ("P", "Paper & Deal Desk", dealDeskUnapproved ? 38 : 90, dealDeskUnapproved ? "#BA0517" : "#2E844A"),
            ("C", "Champion", stakeholders.Count >= 2 && !hasMissingEmail ? 85 : 55, stakeholders.Count >= 2 && !hasMissingEmail ? "#2E844A" : "#C86400"),
        ];
        StringBuilder medSb = new();
        for (int i = 0; i < meddicc.Length; i++)
        {
            var m = meddicc[i];
            int my = 8 + i * 41;
            int bw = Math.Max(14, (int)Math.Round((m.Score / 100.0) * 210.0));
            medSb.Append(CultureInfo.InvariantCulture,
                $"<rect x='4' y='{my}' width='26' height='26' rx='7' fill='{m.Col}'/><text x='17' y='{my + 18}' text-anchor='middle' fill='#FFFFFF' font-size='13' font-weight='800'>{m.Code}</text>" +
                $"<text x='38' y='{my + 18}' fill='#032D60' font-size='13' font-weight='800'>{Esc(m.Lbl)}</text>" +
                $"<rect x='196' y='{my + 7}' width='210' height='13' rx='6.5' fill='#EDF2F8'/>" +
                $"<rect x='196' y='{my + 7}' width='{bw}' height='13' rx='6.5' fill='{m.Col}'/>" +
                $"<text x='442' y='{my + 18}' text-anchor='end' fill='{m.Col}' font-size='13' font-weight='800'>{m.Score}%</text>");
        }
        string meddiccSvg = $"<svg viewBox='0 0 448 258' width='100%' height='258'>{medSb}</svg>";

        // 5. Ranked Top Opportunities Lollipop SVG
        StringBuilder oppLolSb = new();
        var topSixOpps = deals.Take(6).ToList();
        double maxOpp = Math.Max(1.0, topSixOpps.Select(d => d.Amount).DefaultIfEmpty(1.0).Max());
        for (int i = 0; i < topSixOpps.Count; i++)
        {
            var d = topSixOpps[i];
            int oy = 12 + i * 53;
            int barLen = Math.Max(16, (int)Math.Round((d.Amount / maxOpp) * 298.0));
            int tipX = 236 + barLen;
            string col = d.Prob >= 75 ? "#2E844A" : (d.Prob >= 60 ? "#0176D3" : "#C86400");
            string sName = d.Name.Length > 29 ? d.Name[..28] + "…" : d.Name;
            string sAcc = d.Account.Length > 22 ? d.Account[..21] + "…" : d.Account;
            string sStg = d.Stage.Length > 18 ? d.Stage[..18] : d.Stage;
            oppLolSb.Append(CultureInfo.InvariantCulture,
                $"<rect x='4' y='{oy}' width='658' height='45' rx='9' fill='{(i % 2 == 0 ? "#F8FAFD" : "#FFFFFF")}' stroke='#E8EFF8'/>" +
                $"<text x='14' y='{oy + 18}' fill='#032D60' font-size='12.5' font-weight='800'>{Esc(sName)}</text>" +
                $"<text x='14' y='{oy + 34}' fill='#64748B' font-size='10.5' font-weight='600'>{Esc(sAcc)} · {Esc(d.CloseDate)}</text>" +
                $"<rect x='236' y='{oy + 17}' width='298' height='11' rx='5.5' fill='#E9F1FA'/>" +
                $"<rect x='236' y='{oy + 17}' width='{barLen}' height='11' rx='5.5' fill='{col}'/>" +
                $"<circle cx='{tipX}' cy='{oy + 22.5:F1}' r='14' fill='{col}' stroke='#FFFFFF' stroke-width='2'/>" +
                $"<text x='{tipX}' y='{oy + 26.5:F1}' text-anchor='middle' fill='#FFFFFF' font-size='9.5' font-weight='800'>{d.Prob}%</text>" +
                $"<text x='650' y='{oy + 20}' text-anchor='end' fill='#032D60' font-size='14' font-weight='800'>{Esc(FmtUsd(d.Amount))}</text>" +
                $"<text x='650' y='{oy + 35}' text-anchor='end' fill='{col}' font-size='10' font-weight='800'>{Esc(sStg)}</text>");
        }
        string oppLollipopSvg = $"<svg viewBox='0 0 668 334' width='100%' height='334'>{oppLolSb}</svg>";

        // 6. Sales Growth Trajectory SVG
        double[] cumWt = new double[5];
        double runWt = 0;
        for (int i = 0; i < 5; i++) { runWt += waveWt[i]; cumWt[i] = runWt; }
        double maxGr = Math.Max(1.0, Enumerable.Range(0, 5).Select(i => Math.Max(waveGross[i], cumWt[i])).Max()) * 1.15;
        const int grTop = 30, grBottom = 286, grH = 256;
        int GyFor(double v) => (int)Math.Round(grBottom - (Math.Max(0, v) / maxGr) * grH);
        StringBuilder grColsSb = new();
        StringBuilder grCurveSb = new();
        StringBuilder grNodesSb = new();
        for (int i = 0; i < 5; i++)
        {
            int cx = 96 + i * 124;
            int gT = GyFor(waveGross[i]);
            int wT = GyFor(waveWt[i]);
            int cy = GyFor(cumWt[i]);
            grColsSb.Append(CultureInfo.InvariantCulture,
                $"<rect x='{cx - 30}' y='{gT}' width='28' height='{Math.Max(4, grBottom - gT)}' rx='6' fill='#90C2F9'/>" +
                $"<rect x='{cx + 2}' y='{wT}' width='28' height='{Math.Max(4, grBottom - wT)}' rx='6' fill='#0176D3'/>" +
                $"<text x='{cx}' y='{grBottom + 20}' text-anchor='middle' fill='#032D60' font-size='12' font-weight='800'>{Esc(waveDefs[i].Label)}</text>" +
                $"<text x='{cx}' y='{grBottom + 35}' text-anchor='middle' fill='#64748B' font-size='10.5' font-weight='600'>{waveCnt[i]} deals · {Esc(FmtUsd(waveGross[i]))}</text>");
            if (i == 0) grCurveSb.Append(CultureInfo.InvariantCulture, $"M {cx} {cy}");
            else
            {
                int prevCx = 96 + (i - 1) * 124;
                int prevCy = GyFor(cumWt[i - 1]);
                int midX = (prevCx + cx) / 2;
                grCurveSb.Append(CultureInfo.InvariantCulture, $" C {midX} {prevCy}, {midX} {cy}, {cx} {cy}");
            }
            grNodesSb.Append(CultureInfo.InvariantCulture,
                $"<circle cx='{cx}' cy='{cy}' r='6' fill='#2E844A' stroke='#FFFFFF' stroke-width='2'/>" +
                $"<rect x='{cx - 34}' y='{Math.Max(4, cy - 25)}' width='68' height='17' rx='5' fill='#E6F7ED'/>" +
                $"<text x='{cx}' y='{Math.Max(16, cy - 13)}' text-anchor='middle' fill='#1E6B38' font-size='10.5' font-weight='800'>{Esc(FmtUsd(cumWt[i]))}</text>");
        }
        string growthSvg = $"<svg viewBox='0 0 668 334' width='100%' height='334'>{grColsSb}<path d='{grCurveSb}' fill='none' stroke='#2E844A' stroke-width='3.5'/>{grNodesSb}<line x1='48' y1='{grBottom}' x2='652' y2='{grBottom}' stroke='#CBD5E1' stroke-width='1.5'/></svg>";

        // 7. Customer Churn & Overdue Slippage Radar SVG
        double protectedBook = Math.Max(0, totalPipe - overdueUsd - slipRiskUsd);
        (string Lbl, string Sub, double Val, string Col)[] churnBands =
        [
            ("On-Schedule Protected Book", "Healthy future close dates", protectedBook, "#2E844A"),
            ("Installed-Base Upgrades & Renewals", $"{installedBaseCnt} existing customer expansions", installedBaseUsd, "#0176D3"),
            ("Unapproved Gate / Slip Exposure", "High-value deals needing Deal Desk sign-off", slipRiskUsd, "#C86400"),
            ("Overdue Close-Date Slippage", $"{overdueCnt} deals past CloseDate · Immediate churn risk", overdueUsd, "#BA0517"),
        ];
        double maxChBand = Math.Max(1.0, Math.Max(totalPipe, churnBands.Max(b => b.Val)));
        StringBuilder chSb = new();
        for (int i = 0; i < churnBands.Length; i++)
        {
            var b = churnBands[i];
            int by = 8 + i * 45;
            int bw = Math.Max(10, (int)Math.Round((b.Val / maxChBand) * 300.0));
            chSb.Append(CultureInfo.InvariantCulture,
                $"<text x='10' y='{by + 16}' fill='#032D60' font-size='12' font-weight='800'>{Esc(b.Lbl)}</text>" +
                $"<text x='10' y='{by + 30}' fill='#64748B' font-size='10.5' font-weight='600'>{Esc(b.Sub)}</text>" +
                $"<rect x='276' y='{by + 8}' width='300' height='18' rx='6' fill='#EDF3FA'/>" +
                $"<rect x='276' y='{by + 8}' width='{bw}' height='18' rx='6' fill='{b.Col}'/>" +
                $"<text x='656' y='{by + 22}' text-anchor='end' fill='{b.Col}' font-size='13.5' font-weight='800'>{Esc(FmtUsd(b.Val))}</text>");
        }
        var topScatter = churnItems.Take(5).OrderBy(x => x.DaysOverdue).ToList();
        int maxDays = Math.Max(60, topScatter.Select(x => x.DaysOverdue).DefaultIfEmpty(60).Max());
        chSb.Append(CultureInfo.InvariantCulture,
            $"<line x1='10' y1='196' x2='658' y2='196' stroke='#DCE5F2'/>" +
            $"<text x='10' y='214' fill='#032D60' font-size='11.5' font-weight='800'>SLIPPAGE &amp; RENEWAL SEVERITY TIMELINE (ORDERED BY OVERDUE AGE)</text>" +
            $"<rect x='10' y='222' width='648' height='106' rx='12' fill='#F8FAFD' stroke='#E2E8F0'/>" +
            $"<line x1='48' y1='266' x2='620' y2='266' stroke='#CBD5E1' stroke-width='1.5'/>" +
            $"<text x='48' y='319' fill='#0176D3' font-size='10' font-weight='700'>Upcoming Renewal →</text>" +
            $"<text x='334' y='319' text-anchor='middle' fill='#C86400' font-size='10' font-weight='700'>Moderate Slippage →</text>" +
            $"<text x='620' y='319' text-anchor='end' fill='#BA0517' font-size='10' font-weight='800'>Severe Overdue ({maxDays}d+)</text>");
        for (int i = 0; i < topScatter.Count; i++)
        {
            var it = topScatter[i];
            double span = topScatter.Count > 1 ? 512.0 / (topScatter.Count - 1) : 0;
            int sx = topScatter.Count == 1 ? 334 : (int)Math.Round(78 + i * span);
            const int sy = 266;
            const int rad = 19;
            string col = it.Category == "OVERDUE SLIP" ? "#BA0517" : (it.Category == "RENEWAL / UPGRADE" ? "#0176D3" : "#C86400");
            string sAcc = it.Deal.Account.Length > 13 ? it.Deal.Account[..12] + "…" : it.Deal.Account;
            string agePill = it.DaysOverdue > 0 ? $"+{it.DaysOverdue}d past" : "On-Track";
            chSb.Append(CultureInfo.InvariantCulture,
                $"<circle cx='{sx}' cy='{sy}' r='{rad}' fill='{col}' stroke='#FFF' stroke-width='2.5'/>" +
                $"<text x='{sx}' y='{sy - rad - 6}' text-anchor='middle' fill='#032D60' font-size='10.5' font-weight='800'>{Esc(sAcc)}</text>" +
                $"<text x='{sx}' y='269.5' text-anchor='middle' fill='#FFF' font-size='8.5' font-weight='800'>{Esc(FmtUsd(it.Deal.Amount))}</text>" +
                $"<text x='{sx}' y='{sy + rad + 13}' text-anchor='middle' fill='{col}' font-size='9.5' font-weight='800'>{Esc(agePill)}</text>");
        }
        string churnSvg = $"<svg viewBox='0 0 668 334' width='100%' height='334'>{chSb}</svg>";

        StringBuilder churnCards = new();
        foreach (var (it, i) in churnItems.Take(4).Select((v, idx) => (v, idx)))
        {
            string pCss = it.Category == "OVERDUE SLIP" ? "background:#FDECEE;color:#BA0517;" : "background:#E6F2FF;color:#0176D3;";
            string ageTxt = it.DaysOverdue > 0 ? $" ({it.DaysOverdue}d past)" : string.Empty;
            churnCards.Append($"<div id='report-churn-{i}' style='display:flex;justify-content:space-between;align-items:center;padding:8px 12px;border-radius:10px;background:#F8FAFD;border:1px solid #E5ECF6;margin-bottom:6px;'><div style='min-width:0;'><div style='font-size:13px;font-weight:800;color:#032D60;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;'>{Esc(it.Deal.Name)}</div><div style='font-size:11px;color:#526071;'>{Esc(it.Deal.Account)} · {Esc(it.Deal.CloseDate)}{Esc(ageTxt)}</div></div><div style='text-align:right;'><div style='font-size:14.5px;font-weight:800;color:#032D60;'>{Esc(FmtUsd(it.Deal.Amount))}</div><span style='padding:2px 7px;border-radius:999px;font-size:9px;font-weight:800;{pCss}'>{Esc(it.Category)}</span></div></div>");
        }

        string growthRows =
            $"<div style='display:flex;justify-content:space-between;padding:8px 0;border-bottom:1px solid #EDF2F8;font-size:13px;font-weight:800;color:#032D60;'><span>New Logo &amp; Strategic Acquisition</span><span>{Esc(FmtUsd(newLogoUsd))}</span></div>" +
            $"<div style='display:flex;justify-content:space-between;padding:8px 0;border-bottom:1px solid #EDF2F8;font-size:13px;font-weight:800;color:#0176D3;'><span>Installed-Base Upgrades ({installedBaseCnt})</span><span>{Esc(FmtUsd(installedBaseUsd))}</span></div>" +
            $"<div style='display:flex;justify-content:space-between;padding:8px 0;border-bottom:1px solid #EDF2F8;font-size:13px;font-weight:800;color:#2E844A;'><span>Forward H1 Expansion Surge</span><span>{Esc(FmtUsd(forwardWaveUsd))}</span></div>";

        StringBuilder dealCards = new();
        foreach (var (d, i) in deals.Take(4).Select((v, idx) => (v, idx)))
        {
            string pCss = d.Badge == "COMMIT" ? "background:#E6F7ED;color:#1E6B38;" : (d.Badge == "AT RISK" ? "background:#FDECEE;color:#BA0517;" : "background:#E6F2FF;color:#0176D3;");
            dealCards.Append($"<div id='report-deal-{i}' style='display:flex;justify-content:space-between;align-items:center;padding:9px 12px;border-radius:10px;background:#F8FAFD;border:1px solid #E5ECF6;margin-bottom:6px;'><div style='min-width:0;'><div style='font-size:13.5px;font-weight:800;color:#032D60;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;'>{Esc(d.Name)}</div><div style='font-size:11.5px;color:#526071;'>{Esc(d.Account)} · {Esc(d.CloseDate)}</div></div><div style='text-align:right;'><div style='font-size:15px;font-weight:800;color:#032D60;'>{Esc(FmtUsd(d.Amount))}</div><span style='padding:2px 7px;border-radius:999px;font-size:9.5px;font-weight:800;{pCss}'>{Esc(d.Badge)} · {d.Prob}%</span></div></div>");
        }

        StringBuilder stakeCards = new();
        foreach (var (s, i) in stakeholders.Take(4).Select((v, idx) => (v, idx)))
        {
            string bCss = s.MissingEmail ? "background:#FDECEE;color:#BA0517;" : "background:#E6F7ED;color:#1E6B38;";
            string bTxt = s.MissingEmail ? "MISSING EMAIL" : s.Stance.ToUpperInvariant();
            stakeCards.Append($"<div id='report-stakeholder-{i}' style='display:flex;justify-content:space-between;align-items:center;padding:9px 12px;border-radius:10px;background:#F8FAFD;border:1px solid #E5ECF6;margin-bottom:7px;'><div style='display:flex;align-items:center;gap:10px;'><div style='width:34px;height:34px;border-radius:50%;background:#032D60;color:#FFF;display:flex;align-items:center;justify-content:center;font-size:12px;font-weight:800;'>{Esc(s.Initials)}</div><div><div style='font-size:13.5px;font-weight:800;color:#032D60;'>{Esc(s.Name)}</div><div style='font-size:11.5px;color:#526071;'>{Esc(s.Title)} · {Esc(s.Power)}</div></div></div><span style='padding:3px 8px;border-radius:999px;font-size:10px;font-weight:800;{bCss}'>{Esc(bTxt)}</span></div>");
        }

        string repRows = string.Concat(deals
            .GroupBy(d => d.Owner)
            .Select(g => new { Owner = g.Key, Sum = g.Sum(x => x.Amount) })
            .OrderByDescending(x => x.Sum)
            .Take(3)
            .Select(r => $"<div style='display:flex;justify-content:space-between;padding:5px 0;border-bottom:1px solid #EDF2F8;font-size:12.5px;font-weight:700;color:#032D60;'><span>{Esc(r.Owner)}</span><strong>{Esc(FmtUsd(r.Sum))}</strong></div>"));

        string ActiveAttr(string id) => activeReport == id ? "true" : "false";
        string calloutText = dealDeskUnapproved
            ? $"Action Needed: Clear Deal Desk gate ('{dealDeskStatus}') on {leadDeal?.Name ?? accName} to protect {FmtUsd(slipRiskUsd)} at-risk value."
            : $"Momentum Strong: {FmtUsd(netLanding)} risk-adjusted landing ({attainmentPct}% of {FmtUsd(quotaUsd)} target).";

        string html = $"<!doctype html><html><head><meta charset='utf-8'><style>" +
            "* { box-sizing:border-box; } html,body { margin:0;width:1280px;height:720px;overflow:hidden;background:#F3F6FB;color:#032D60;font-family:'Segoe UI',sans-serif;font-variant-numeric:tabular-nums; }" +
            ".cf-shell { width:1280px;height:720px;display:flex;flex-direction:column;padding:18px 26px 20px;gap:14px; }" +
            ".cf-top { background:#FFF;border:1px solid #DCE5F2;border-radius:16px;padding:12px 18px;display:flex;justify-content:space-between;align-items:center;gap:14px;box-shadow:0 2px 10px rgba(3,45,96,0.05); }" +
            ".cf-tabs { display:flex;gap:3px;background:#EEF3FA;padding:4px;border-radius:999px;flex-shrink:0; }" +
            ".cf-tab { border:0;background:transparent;color:#334E68;font:700 11px/1 'Segoe UI',sans-serif;padding:7px 9.5px;border-radius:999px;white-space:nowrap;cursor:pointer; }" +
            ".cf-tab[data-active='true'] { background:#032D60;color:#FFF; }" +
            ".cf-view { display:none;flex:1;min-height:0;flex-direction:column;gap:12px; } .cf-view[data-active='true'] { display:flex; }" +
            ".cf-card { background:#FFF;border:1px solid #DCE5F2;border-radius:16px;padding:14px 18px;box-shadow:0 2px 10px rgba(3,45,96,0.04); }" +
            ".cf-callout { background:#FFF9F2;border:1px solid #F5C489;border-left:5px solid #0176D3;border-radius:14px;padding:11px 15px;font-size:12.5px;font-weight:700;color:#032D60; }" +
            "</style></head><body><div id='aria-stage-wrap' class='cf-shell'>" +
            "<header class='cf-top'><div style='min-width:0;'><div style='display:flex;align-items:center;gap:8px;margin-bottom:4px;'><span style='font-size:11px;font-weight:800;letter-spacing:0.1em;color:#0176D3;'>COPILOTFORCE · SALESFORCE HEADLESS 360 × WORK IQ</span>" +
            $"<span style='padding:3px 9px;border-radius:999px;font-size:10.5px;font-weight:800;background:#E6F2FF;color:#0176D3;'>{Esc(statusBadge)}</span></div>" +
            $"<h1 style='margin:0;font-size:20px;font-weight:800;color:#032D60;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;'>{Esc(headline)}</h1>" +
            $"<div style='font-size:12px;color:#526071;font-weight:600;margin-top:2px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;'>{Esc(subtitle)}</div></div>" +
            "<nav class='cf-tabs'>" +
            $"<button id='report-tab-forecast-waterfall' class='cf-tab' data-target='forecast-waterfall' data-active='{ActiveAttr("forecast-waterfall")}'>01 Forecast</button>" +
            $"<button id='report-tab-pipeline-velocity' class='cf-tab' data-target='pipeline-velocity' data-active='{ActiveAttr("pipeline-velocity")}'>02 Pipeline</button>" +
            $"<button id='report-tab-opportunities-desk' class='cf-tab' data-target='opportunities-desk' data-active='{ActiveAttr("opportunities-desk")}'>03 Deals</button>" +
            $"<button id='report-tab-sales-growth' class='cf-tab' data-target='sales-growth' data-active='{ActiveAttr("sales-growth")}'>04 Growth</button>" +
            $"<button id='report-tab-churn-retention' class='cf-tab' data-target='churn-retention' data-active='{ActiveAttr("churn-retention")}'>05 Churn</button>" +
            $"<button id='report-tab-stakeholder-map' class='cf-tab' data-target='stakeholder-map' data-active='{ActiveAttr("stakeholder-map")}'>06 Buyers</button>" +
            $"<button id='report-tab-close-plan' class='cf-tab' data-target='close-plan' data-active='{ActiveAttr("close-plan")}'>07 Close Plan</button>" +
            "</nav></header>" +
            $"<section id='view-forecast-waterfall' class='cf-view' data-active='{ActiveAttr("forecast-waterfall")}'><div class='cf-card' style='padding:10px 16px;'><div style='display:flex;justify-content:space-between;font-size:11.5px;font-weight:800;color:#0176D3;'><span>QUOTA ATTAINMENT METER · COMMIT &amp; WEIGHTED COVERAGE</span><span style='color:#032D60;'>{Esc(effectiveConvLbl)}</span></div>{bulletSvg}</div>" +
            $"<div style='display:grid;grid-template-columns:1.42fr 1fr;gap:14px;flex:1;min-height:0;'><div id='viz-waterfall' class='cf-card'><div style='font-size:12px;font-weight:800;color:#032D60;margin-bottom:4px;'>FORECAST BRIDGE WATERFALL · QTD WON TO NET LANDING</div>{waterfallSvg}</div>" +
            $"<div style='display:flex;flex-direction:column;gap:12px;'><div class='cf-card' style='flex:1;'><div style='font-size:12px;font-weight:800;color:#032D60;margin-bottom:8px;'>PRIORITY SWING OPPORTUNITIES ({oppCount})</div>{dealCards}</div><div id='callout-primary' class='cf-callout'>{Esc(calloutText)}</div></div></div></section>" +
            $"<section id='view-pipeline-velocity' class='cf-view' data-active='{ActiveAttr("pipeline-velocity")}'><div style='display:grid;grid-template-columns:repeat(4,1fr);gap:12px;'>" +
            $"<div class='cf-card'><div style='font-size:11px;font-weight:800;color:#64748B;'>OPEN PIPELINE</div><div style='font-size:32px;font-weight:800;'>{Esc(FmtUsd(totalPipe))}</div></div>" +
            $"<div class='cf-card'><div style='font-size:11px;font-weight:800;color:#64748B;'>WEIGHTED BOOK</div><div style='font-size:32px;font-weight:800;color:#0176D3;'>{Esc(FmtUsd(weightedPipe))}</div></div>" +
            $"<div class='cf-card'><div style='font-size:11px;font-weight:800;color:#64748B;'>AVG DEAL SIZE</div><div style='font-size:32px;font-weight:800;'>{Esc(FmtUsd(avgDealSize))}</div></div>" +
            $"<div class='cf-card'><div style='font-size:11px;font-weight:800;color:#64748B;'>{(winRatePct > 0 ? "WIN RATE" : "WEIGHTED YIELD")}</div><div style='font-size:32px;font-weight:800;color:#2E844A;'>{effectiveConvPct}%</div></div></div>" +
            $"<div style='display:grid;grid-template-columns:1.38fr 1fr;gap:14px;flex:1;min-height:0;'><div id='viz-funnel' class='cf-card'><div style='font-size:12px;font-weight:800;margin-bottom:4px;'>STAGE CONVERSION &amp; WEIGHTED FUNNEL</div>{funnelSvg}</div>" +
            $"<div id='viz-donut' class='cf-card'><div style='font-size:12px;font-weight:800;margin-bottom:4px;'>PORTFOLIO MATURITY MIX &amp; REP BOOK</div>{donutSvg}<div style='border-top:1px solid #E6ECF5;padding-top:6px;'>{repRows}</div></div></div></section>" +
            $"<section id='view-opportunities-desk' class='cf-view' data-active='{ActiveAttr("opportunities-desk")}'><div style='display:grid;grid-template-columns:repeat(4,1fr);gap:12px;'>" +
            $"<div class='cf-card'><div style='font-size:10.5px;font-weight:800;color:#64748B;'>OPEN OPPORTUNITIES</div><div style='font-size:30px;font-weight:800;'>{oppCount} Deals</div></div>" +
            $"<div class='cf-card'><div style='font-size:10.5px;font-weight:800;color:#64748B;'>HIGH-PROB (≥75%)</div><div style='font-size:30px;font-weight:800;color:#2E844A;'>{Esc(FmtUsd(highProbUsd))}</div></div>" +
            $"<div class='cf-card'><div style='font-size:10.5px;font-weight:800;color:#64748B;'>MEGA-DEALS (≥$1M)</div><div style='font-size:30px;font-weight:800;color:#0176D3;'>{megaDeals.Count} Deals</div></div>" +
            $"<div class='cf-card'><div style='font-size:10.5px;font-weight:800;color:#64748B;'>AVG DEAL</div><div style='font-size:30px;font-weight:800;'>{Esc(FmtUsd(avgDealSize))}</div></div></div>" +
            $"<div style='display:grid;grid-template-columns:1.42fr 1fr;gap:14px;flex:1;min-height:0;'><div id='viz-opportunities' class='cf-card'><div style='font-size:12px;font-weight:800;margin-bottom:4px;'>RANKED TOP OPPORTUNITIES · DEAL SIZE × PROBABILITY</div>{oppLollipopSvg}</div>" +
            $"<div style='display:flex;flex-direction:column;gap:12px;'><div class='cf-card' style='flex:1;'><div style='font-size:12px;font-weight:800;margin-bottom:8px;'>COMMERCIAL GATES &amp; SWING ROSTER</div>{dealCards}</div><div class='cf-callout'>{Esc(calloutText)}</div></div></div></section>" +
            $"<section id='view-sales-growth' class='cf-view' data-active='{ActiveAttr("sales-growth")}'><div style='display:grid;grid-template-columns:repeat(4,1fr);gap:12px;'>" +
            $"<div class='cf-card'><div style='font-size:10.5px;font-weight:800;color:#64748B;'>FORWARD GROWTH WAVE</div><div style='font-size:30px;font-weight:800;'>{Esc(FmtUsd(forwardWaveUsd > 0 ? forwardWaveUsd : totalPipe))}</div></div>" +
            $"<div class='cf-card'><div style='font-size:10.5px;font-weight:800;color:#64748B;'>NEW LOGO ACQUISITION</div><div style='font-size:30px;font-weight:800;color:#0176D3;'>{Esc(FmtUsd(newLogoUsd))}</div></div>" +
            $"<div class='cf-card'><div style='font-size:10.5px;font-weight:800;color:#64748B;'>INSTALLED-BASE UPSELL</div><div style='font-size:30px;font-weight:800;color:#2E844A;'>{Esc(FmtUsd(installedBaseUsd))}</div></div>" +
            $"<div class='cf-card'><div style='font-size:10.5px;font-weight:800;color:#64748B;'>ACTIVE ACCOUNTS</div><div style='font-size:30px;font-weight:800;'>{activeAccounts}</div></div></div>" +
            $"<div style='display:grid;grid-template-columns:1.42fr 1fr;gap:14px;flex:1;min-height:0;'><div id='viz-growth' class='cf-card'><div style='font-size:12px;font-weight:800;margin-bottom:4px;'>COHORT CLOSE WAVES &amp; CUMULATIVE GROWTH TRAJECTORY</div>{growthSvg}</div>" +
            $"<div style='display:flex;flex-direction:column;gap:12px;'><div class='cf-card' style='flex:1;'><div style='font-size:12px;font-weight:800;margin-bottom:8px;'>GROWTH DRIVERS BY MOTION</div>{growthRows}</div><div class='cf-callout'>{Esc(calloutText)}</div></div></div></section>" +
            $"<section id='view-churn-retention' class='cf-view' data-active='{ActiveAttr("churn-retention")}'><div style='display:grid;grid-template-columns:repeat(4,1fr);gap:12px;'>" +
            $"<div class='cf-card'><div style='font-size:10.5px;font-weight:800;color:#64748B;'>OVERDUE / SLIPPED RISK</div><div style='font-size:30px;font-weight:800;color:#BA0517;'>{Esc(FmtUsd(overdueUsd))}</div></div>" +
            $"<div class='cf-card'><div style='font-size:10.5px;font-weight:800;color:#64748B;'>INSTALLED-BASE RENEWALS</div><div style='font-size:30px;font-weight:800;color:#0176D3;'>{Esc(FmtUsd(installedBaseUsd))}</div></div>" +
            $"<div class='cf-card'><div style='font-size:10.5px;font-weight:800;color:#64748B;'>ON-SCHEDULE HEALTH</div><div style='font-size:30px;font-weight:800;color:#2E844A;'>{retentionHealthPct}%</div></div>" +
            $"<div class='cf-card'><div style='font-size:10.5px;font-weight:800;color:#64748B;'>ACCOUNTS MONITORED</div><div style='font-size:30px;font-weight:800;'>{activeAccounts}</div></div></div>" +
            $"<div style='display:grid;grid-template-columns:1.42fr 1fr;gap:14px;flex:1;min-height:0;'><div id='viz-churn' class='cf-card'><div style='font-size:12px;font-weight:800;margin-bottom:4px;'>CHURN, SLIPPAGE &amp; RETENTION EXPOSURE RADAR</div>{churnSvg}</div>" +
            $"<div style='display:flex;flex-direction:column;gap:12px;'><div class='cf-card' style='flex:1;'><div style='font-size:12px;font-weight:800;margin-bottom:8px;'>PRIORITY CHURN &amp; SLIPPAGE WATCHLIST ({overdueCnt} Overdue)</div>{churnCards}</div><div class='cf-callout'>{Esc(calloutText)}</div></div></div></section>" +
            $"<section id='view-stakeholder-map' class='cf-view' data-active='{ActiveAttr("stakeholder-map")}'><div style='display:grid;grid-template-columns:1.32fr 1fr;gap:14px;flex:1;min-height:0;'><div id='viz-heatmap' class='cf-card'><div style='font-size:12px;font-weight:800;margin-bottom:4px;'>BUYING COMMITTEE POWER × SUPPORT MATRIX ({Esc(accName)})</div>{heatmapSvg}</div>" +
            $"<div style='display:flex;flex-direction:column;gap:12px;'><div id='sf-contacts-panel' class='cf-card' style='flex:1;'><div style='font-size:12px;font-weight:800;margin-bottom:8px;'>STAKEHOLDER COVERAGE ROSTER ({stakeholders.Count})</div>{stakeCards}</div><div class='cf-callout'>{Esc(calloutText)}</div></div></div></section>" +
            $"<section id='view-close-plan' class='cf-view' data-active='{ActiveAttr("close-plan")}'><div style='display:grid;grid-template-columns:1.38fr 1fr;gap:14px;flex:1;min-height:0;'><div id='viz-closeplan' class='cf-card'><div style='font-size:12px;font-weight:800;margin-bottom:4px;'>DATED PATH-TO-SIGNATURE SWIMLANE</div>{closeSwimSvg}</div>" +
            $"<div style='display:flex;flex-direction:column;gap:12px;'><div id='viz-meddicc' class='cf-card' style='flex:1;'><div style='font-size:12px;font-weight:800;margin-bottom:4px;'>MEDDICC QUALIFICATION SCORECARD</div>{meddiccSvg}</div><div class='cf-callout'>{Esc(calloutText)}</div></div></div></section>" +
            "<script>(function(){var tabs=document.querySelectorAll('.cf-tab');for(var i=0;i<tabs.length;i++){tabs[i].addEventListener('click',function(){var t=this.getAttribute('data-target');if(!t)return;for(var j=0;j<tabs.length;j++)tabs[j].setAttribute('data-active',tabs[j].getAttribute('data-target')===t?'true':'false');var vs=document.querySelectorAll('.cf-view');for(var k=0;k<vs.length;k++)vs[k].setAttribute('data-active',vs[k].id==='view-'+t?'true':'false');});}})();</script>" +
            "</div></body></html>";

        string leadSummary = leadDeal is not null ? $"'{leadDeal.Name}' ({leadDeal.Account}, {FmtUsd(leadDeal.Amount)})" : accName;
        return new RenderedSalesReport(
            activeReport,
            $"Copilotforce · {activeReport} · {accName}",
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
            html);
    }
}
