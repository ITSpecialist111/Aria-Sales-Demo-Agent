using System.Collections.Concurrent;
using System.Diagnostics;
using System.Net;
using System.Net.Sockets;
using System.Net.WebSockets;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;

namespace RtBot.Media;

/// <summary>
/// Isolated headless Microsoft Edge desktop controlled via Chrome DevTools Protocol (CDP).
/// Renders interactive demo sites and PowerPoint decks at 1280x720 with a visible agent cursor,
/// feeding live frames into Aria's native Teams VBSS screen-sharing stream.
/// </summary>
public sealed class EdgeDesktopSession : IAsyncDisposable
{
    private static readonly string[] CandidateEdgePaths =
    [
        @"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
        @"C:\Program Files\Microsoft\Edge\Application\msedge.exe",
    ];

    private readonly ILogger _logger;
    private readonly SemaphoreSlim _gate = new(1, 1);
    private readonly SemaphoreSlim _wsSendGate = new(1, 1);
    private readonly ConcurrentDictionary<int, TaskCompletionSource<JsonNode?>> _pending = new();
    private readonly CancellationTokenSource _cts = new();

    private Process? _edgeProcess;
    private ClientWebSocket? _cdp;
    private Task? _readerLoop;
    private string? _profileDir;
    private string? _mainTargetId;
    private volatile string? _mainFrameId;
    private int _nextId;
    private int _disposed;
    private volatile bool _initialized;
    private volatile bool _screencastOrgSensitive;
    private volatile DesktopFrameState _currentFrame = new(null, false);
    private volatile int _cursorX = 640;
    private volatile int _cursorY = 360;
    private volatile string _mode = "idle";
    private volatile string _title = "Aria Isolated Desktop";
    private volatile string _lastInputTelemetry = "Ready · Windows 365 Isolated Stage";
    private volatile string? _activeAnnotation;
    private volatile string? _basketJson;
    private int _actionCount;
    private volatile int _currentSlideIndex;
    private volatile List<DeckSlideModel> _deck = BuildDefaultDeck();
    private readonly object _frameGate = new();
    private readonly object _snapshotGate = new();
    private readonly List<CapturedStageSnapshot> _snapshots = [];

    public EdgeDesktopSession(ILogger logger) => _logger = logger;

    private bool _deckOrgSensitive;
    public DesktopFrameState CurrentFrame => _currentFrame;
    public byte[]? LatestJpeg => _currentFrame.JpegBytes;
    public bool IsOrgSensitiveStage => _currentFrame.OrgSensitive;
    public bool IsDeckOrgSensitive => _deckOrgSensitive;
    public int CursorX => _cursorX;
    public int CursorY => _cursorY;
    public string Mode => _mode;
    public string Title => _title;
    public string LastInputTelemetry => _lastInputTelemetry;
    public string? ActiveAnnotation => _activeAnnotation;
    public string? BasketJson => _basketJson;
    public int ActionCount => Volatile.Read(ref _actionCount);
    public int CurrentSlideIndex => _currentSlideIndex;
    public IReadOnlyList<DeckSlideModel> Deck => _deck;

    public IReadOnlyList<CapturedStageSnapshot> Snapshots
    {
        get
        {
            lock (_snapshotGate)
            {
                return [.. _snapshots];
            }
        }
    }

    public async Task EnsureStartedAsync(CancellationToken cancellationToken)
    {
        if (_initialized && _cdp is { State: WebSocketState.Open } && _edgeProcess is { HasExited: false })
        {
            return;
        }

        await _gate.WaitAsync(cancellationToken).ConfigureAwait(false);
        try
        {
            ObjectDisposedException.ThrowIf(Volatile.Read(ref _disposed) != 0, this);
            if (_initialized && _cdp is { State: WebSocketState.Open } && _edgeProcess is { HasExited: false })
            {
                return;
            }

            await TearDownCoreAsync().ConfigureAwait(false);
            try
            {
                string edgePath = CandidateEdgePaths.FirstOrDefault(File.Exists)
                    ?? throw new FileNotFoundException("Microsoft Edge executable was not found on this host.");

                int port = ReserveLoopbackPort();
                _profileDir = Path.Combine(Path.GetTempPath(), $"aria-edge-cua-{Guid.NewGuid():N}");
                Directory.CreateDirectory(_profileDir);

                ProcessStartInfo psi = new()
                {
                    FileName = edgePath,
                    Arguments = $"--headless=new --allow-run-as-system --no-sandbox --disable-gpu --disable-dev-shm-usage --disable-background-networking --renderer-process-limit=2 --no-first-run --no-default-browser-check --disable-extensions --disable-sync --block-new-web-contents --user-agent=\"Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0\" --remote-debugging-address=127.0.0.1 --remote-debugging-port={port} --user-data-dir=\"{_profileDir}\" --window-size=1280,720 about:blank",
                    UseShellExecute = false,
                    CreateNoWindow = true,
                };

                _edgeProcess = Process.Start(psi) ?? throw new InvalidOperationException("Failed to launch headless Microsoft Edge.");
                try { _edgeProcess.PriorityClass = ProcessPriorityClass.BelowNormal; } catch { }

                using HttpClient http = new() { Timeout = TimeSpan.FromSeconds(3) };
                string? wsUrl = null;
                DateTimeOffset deadline = DateTimeOffset.UtcNow.AddSeconds(15);
                while (DateTimeOffset.UtcNow < deadline)
                {
                    cancellationToken.ThrowIfCancellationRequested();
                    try
                    {
                        string json = await http.GetStringAsync($"http://127.0.0.1:{port}/json/list", cancellationToken).ConfigureAwait(false);
                        JsonArray? targets = JsonNode.Parse(json) as JsonArray;
                        JsonNode? pageTarget = targets?.FirstOrDefault(t => t?["type"]?.GetValue<string>() == "page");
                        wsUrl = pageTarget?["webSocketDebuggerUrl"]?.GetValue<string>();
                        _mainTargetId = pageTarget?["id"]?.GetValue<string>();
                        if (!string.IsNullOrWhiteSpace(wsUrl))
                        {
                            break;
                        }
                    }
                    catch
                    {
                        await Task.Delay(200, cancellationToken).ConfigureAwait(false);
                    }
                }

                if (string.IsNullOrWhiteSpace(wsUrl))
                {
                    throw new TimeoutException("Headless Microsoft Edge did not expose a CDP page target in time.");
                }

                _cdp = new ClientWebSocket();
                await _cdp.ConnectAsync(new Uri(wsUrl), cancellationToken).ConfigureAwait(false);
                _readerLoop = Task.Run(() => ReadLoopAsync(_cdp, _cts.Token), CancellationToken.None);

                await SendCommandAsync("Page.enable", new JsonObject(), cancellationToken).ConfigureAwait(false);
                JsonNode? initTree = await SendCommandAsync("Page.getFrameTree", new JsonObject(), cancellationToken).ConfigureAwait(false);
                _mainFrameId = initTree?["frameTree"]?["frame"]?["id"]?.GetValue<string>() ?? _mainTargetId;
                await SendCommandAsync("Runtime.enable", new JsonObject(), cancellationToken).ConfigureAwait(false);
                await SendCommandAsync("Target.setDiscoverTargets", new JsonObject { ["discover"] = true }, cancellationToken).ConfigureAwait(false);
                await SendCommandAsync("Target.setAutoAttach", new JsonObject
                {
                    ["autoAttach"] = true,
                    ["waitForDebuggerOnStart"] = false,
                    ["flatten"] = true,
                }, cancellationToken).ConfigureAwait(false);
                await SendCommandAsync("Fetch.enable", new JsonObject
                {
                    ["patterns"] = new JsonArray(new JsonObject { ["urlPattern"] = "*", ["resourceType"] = "Document" }),
                }, cancellationToken).ConfigureAwait(false);
                await SendCommandAsync("Emulation.setDeviceMetricsOverride", new JsonObject
                {
                    ["width"] = 1280,
                    ["height"] = 720,
                    ["deviceScaleFactor"] = 1,
                    ["mobile"] = false,
                }, cancellationToken).ConfigureAwait(false);
                await SendCommandAsync("Page.startScreencast", new JsonObject
                {
                    ["format"] = "jpeg",
                    ["quality"] = 75,
                    ["maxWidth"] = 1280,
                    ["maxHeight"] = 720,
                    ["everyNthFrame"] = 3,
                }, cancellationToken).ConfigureAwait(false);

                await LoadShowcaseCoreAsync("communication", string.Empty, 2, cancellationToken).ConfigureAwait(false);
                _initialized = true;
                _logger.LogInformation("Headless Edge computer-use session started (PID={Pid}, Port={Port}).", _edgeProcess.Id, port);
            }
            catch
            {
                await TearDownCoreAsync().ConfigureAwait(false);
                throw;
            }
        }
        finally
        {
            _gate.Release();
        }
    }

    public async Task LoadShowcaseAsync(string? layout, string? filter, int step, CancellationToken cancellationToken)
    {
        await EnsureStartedAsync(cancellationToken).ConfigureAwait(false);
        await _gate.WaitAsync(cancellationToken).ConfigureAwait(false);
        try
        {
            await LoadShowcaseCoreAsync(layout ?? "communication", filter ?? string.Empty, Math.Clamp(step, 1, 4), cancellationToken).ConfigureAwait(false);
            Interlocked.Increment(ref _actionCount);
        }
        finally
        {
            _gate.Release();
        }
    }

    public async Task LoadCustomHtmlAsync(string html, string title, CancellationToken cancellationToken, bool orgSensitive = false)
    {
        await EnsureStartedAsync(cancellationToken).ConfigureAwait(false);
        await _gate.WaitAsync(cancellationToken).ConfigureAwait(false);
        try
        {
            if (orgSensitive)
            {
                // Mark sensitive atomically under _frameGate BEFORE rendering so no screencast frame of sensitive HTML can ever be read as public!
                lock (_frameGate)
                {
                    _screencastOrgSensitive = true;
                    _currentFrame = _currentFrame with { OrgSensitive = true };
                }
            }

            _mode = "custom-site";
            _title = string.IsNullOrWhiteSpace(title) ? "Swarm Prototype" : title.Trim();
            _lastInputTelemetry = _title;
            _activeAnnotation = null;
            await SetDocumentHtmlCoreAsync(html, cancellationToken).ConfigureAwait(false);
            await InjectCursorOverlayCoreAsync(_cursorX, _cursorY, false, cancellationToken).ConfigureAwait(false);
            await CaptureScreenshotCoreAsync(cancellationToken, newOrgSensitive: orgSensitive).ConfigureAwait(false);
            RecordSnapshotCore(_title, _mode);
            Interlocked.Increment(ref _actionCount);
        }
        finally
        {
            _gate.Release();
        }
    }

    public async Task LoadDeckAsync(
        IReadOnlyList<DeckSlideModel>? slides,
        int slideIndex,
        string? qaBanner,
        CancellationToken cancellationToken,
        bool? orgSensitive = null)
    {
        await EnsureStartedAsync(cancellationToken).ConfigureAwait(false);
        await _gate.WaitAsync(cancellationToken).ConfigureAwait(false);
        try
        {
            if (slides is { Count: > 0 })
            {
                _deck = [.. slides];
                _deckOrgSensitive = orgSensitive ?? false;
            }
            else if (orgSensitive.HasValue)
            {
                _deckOrgSensitive = orgSensitive.Value;
            }

            bool deckSensitive = _deckOrgSensitive;
            if (deckSensitive)
            {
                // Mark sensitive atomically under _frameGate BEFORE rendering so no screencast frame of a sensitive deck can ever be read as public!
                lock (_frameGate)
                {
                    _screencastOrgSensitive = true;
                    _currentFrame = _currentFrame with { OrgSensitive = true };
                }
            }

            _activeAnnotation = null;
            _currentSlideIndex = Math.Clamp(slideIndex, 0, Math.Max(0, _deck.Count - 1));
            DeckSlideModel slide = _deck[_currentSlideIndex];
            _mode = "deck";
            _title = $"Slide {_currentSlideIndex + 1}/{_deck.Count}: {slide.Headline}";
            string html = BuildSlideHtml(slide, _currentSlideIndex, _deck.Count, qaBanner);
            await SetDocumentHtmlCoreAsync(html, cancellationToken).ConfigureAwait(false);
            _cursorX = 980;
            _cursorY = 580;
            _lastInputTelemetry = $"Presenting {slide.SourceId}: {slide.Headline[..Math.Min(42, slide.Headline.Length)]}";
            await InjectCursorOverlayCoreAsync(_cursorX, _cursorY, false, cancellationToken).ConfigureAwait(false);
            await CaptureScreenshotCoreAsync(cancellationToken, newOrgSensitive: deckSensitive).ConfigureAwait(false);
            RecordSnapshotCore(_title, _mode);
            Interlocked.Increment(ref _actionCount);
        }
        finally
        {
            _gate.Release();
        }
    }

    public const string DefaultLiveSurfaceUrl = "https://www.microsoft.com/en-gb/surface/devices/surface-laptop-7th-edition";

    public async Task OpenLiveWebpageAsync(string? rawUrl, CancellationToken cancellationToken)
    {
        string targetUrl = string.IsNullOrWhiteSpace(rawUrl) ? DefaultLiveSurfaceUrl : rawUrl.Trim();
        await ValidateSafePublicHttpsUrlAsync(targetUrl, cancellationToken).ConfigureAwait(false);
        Uri uri = new(targetUrl);
        if (!IsAllowedTopLevelMicrosoftHost(uri.DnsSafeHost))
        {
            throw new ArgumentException($"Domain '{uri.DnsSafeHost}' is outside Aria's approved live browsing allowlist (*.microsoft.com).");
        }

        await EnsureStartedAsync(cancellationToken).ConfigureAwait(false);
        await _gate.WaitAsync(cancellationToken).ConfigureAwait(false);
        try
        {
            await NavigateLiveMicrosoftCoreAsync(targetUrl, cancellationToken).ConfigureAwait(false);
            RecordSnapshotCore(_title, _mode);
            Interlocked.Increment(ref _actionCount);
        }
        finally
        {
            _gate.Release();
        }
    }

    private async Task NavigateLiveMicrosoftCoreAsync(string targetUrl, CancellationToken cancellationToken)
    {
        // Perform a real cross-document navigation to about:blank first (NOT Page.setDocumentContent!) so any prior
        // document's JS execution context, timers, and DOM are torn down before navigating to the public HTTPS URL.
        JsonNode? blankNav = await SendCommandAsync("Page.navigate", new JsonObject { ["url"] = "about:blank" }, cancellationToken).ConfigureAwait(false);
        string? blankLoaderId = blankNav?["loaderId"]?.GetValue<string>();
        DateTimeOffset blankWait = DateTimeOffset.UtcNow.AddSeconds(3);
        while (DateTimeOffset.UtcNow < blankWait)
        {
            JsonNode? blankLoc = await EvaluateJsonCoreAsync("JSON.stringify({ href: window.location.href || '' })", cancellationToken).ConfigureAwait(false);
            if (blankLoc?["href"]?.GetValue<string>() == "about:blank")
            {
                break;
            }

            await Task.Delay(60, cancellationToken).ConfigureAwait(false);
        }

        JsonNode? navRes = await SendCommandAsync("Page.navigate", new JsonObject { ["url"] = targetUrl }, cancellationToken).ConfigureAwait(false);
        if (navRes?["errorText"]?.GetValue<string>() is { Length: > 0 } navErr)
        {
            throw new InvalidOperationException($"Navigation failed: {navErr}");
        }

        string? targetLoaderId = navRes?["loaderId"]?.GetValue<string>();
        if (string.IsNullOrWhiteSpace(targetLoaderId) || string.Equals(targetLoaderId, blankLoaderId, StringComparison.Ordinal))
        {
            throw new InvalidOperationException("Navigation did not start a fresh main-frame document loader.");
        }

        bool httpsCommitted = false;
        DateTimeOffset deadline = DateTimeOffset.UtcNow.AddSeconds(7.5);
        while (DateTimeOffset.UtcNow < deadline)
        {
            await Task.Delay(350, cancellationToken).ConfigureAwait(false);
            JsonNode? tree = await SendCommandAsync("Page.getFrameTree", new JsonObject(), cancellationToken).ConfigureAwait(false);
            string? committedLoader = tree?["frameTree"]?["frame"]?["loaderId"]?.GetValue<string>();
            string? committedUrl = tree?["frameTree"]?["frame"]?["url"]?.GetValue<string>();
            bool loaderCommitted = !string.IsNullOrWhiteSpace(committedLoader) &&
                                   !string.Equals(committedLoader, blankLoaderId, StringComparison.Ordinal) &&
                                   committedUrl is not null &&
                                   Uri.TryCreate(committedUrl, UriKind.Absolute, out Uri? committedUri) &&
                                   committedUri.Scheme == Uri.UriSchemeHttps &&
                                   IsAllowedTopLevelMicrosoftHost(committedUri.DnsSafeHost);

            JsonNode? state = await EvaluateJsonCoreAsync(
                "(() => JSON.stringify({ proto: window.location.protocol || '', ready: document.readyState, title: document.title || '', len: (document.body && document.body.innerText ? document.body.innerText.length : 0) }))()",
                cancellationToken).ConfigureAwait(false);
            string proto = state?["proto"]?.GetValue<string>() ?? string.Empty;
            string ready = state?["ready"]?.GetValue<string>() ?? string.Empty;
            int len = state?["len"]?.GetValue<int>() ?? 0;
            if (loaderCommitted && proto == "https:")
            {
                httpsCommitted = true;
            }

            if (httpsCommitted && (ready == "complete" || ready == "interactive") && len > 200)
            {
                string pageTitle = state?["title"]?.GetValue<string>() ?? string.Empty;
                if (!string.IsNullOrWhiteSpace(pageTitle))
                {
                    _title = pageTitle.Length > 96 ? pageTitle[..96] : pageTitle;
                }

                break;
            }
        }

        if (!httpsCommitted)
        {
            throw new InvalidOperationException("Target HTTPS document did not commit a new main-frame loader.");
        }

        // Automatically dismiss Microsoft cookie consent banners (including delayed async UK WCP banners),
        // set a comfortable 85% viewport zoom so desktop layouts fit 1280x720 cleanly, and pause autoplaying <video> loops!
        await EvaluateJsonCoreAsync(
            """
            (() => {
              const dismissCookiesAndVideos = () => {
                const btns = Array.from(document.querySelectorAll('button'));
                const acceptBtn = btns.find(b => {
                  const t = (b.innerText || '').trim().toLowerCase();
                  return (t === 'accept' || t === 'reject' || t === 'accept all' || t === 'reject all') && b.offsetWidth > 0;
                });
                if (acceptBtn) { try { acceptBtn.click(); } catch {} }
                for (const id of ['wcpConsentBannerCtrl', 'cookie-banner', 'onetrust-banner-sdk', 'msccBannerV2']) {
                  const b = document.getElementById(id);
                  if (b) b.style.display = 'none';
                }
                for (const v of document.querySelectorAll('video')) {
                  try {
                    v.pause();
                    v.removeAttribute('autoplay');
                    v.preload = 'none';
                  } catch {}
                }
              };
              dismissCookiesAndVideos();
              setTimeout(dismissCookiesAndVideos, 900);
              setTimeout(dismissCookiesAndVideos, 2200);
              document.documentElement.style.zoom = '0.85';
              window.__ariaPageZoom = 0.85;
              return 'ok';
            })()
            """,
            cancellationToken).ConfigureAwait(false);

        await Task.Delay(500, cancellationToken).ConfigureAwait(false);
        _mode = "live-microsoft-web";
        _activeAnnotation = null;
        (_cursorX, _cursorY) = (560, 320);
        _lastInputTelemetry = $"Live Edge -> {targetUrl} (85% fit)";
        await InjectCursorOverlayCoreAsync(_cursorX, _cursorY, false, cancellationToken).ConfigureAwait(false);
        await CaptureScreenshotCoreAsync(cancellationToken, newOrgSensitive: false).ConfigureAwait(false);
    }

    public async Task<double> AdjustPageZoomAsync(string direction, double? explicitScale, CancellationToken cancellationToken)
    {
        await EnsureStartedAsync(cancellationToken).ConfigureAwait(false);
        await _gate.WaitAsync(cancellationToken).ConfigureAwait(false);
        try
        {
            string dirJs = JsonSerializer.Serialize((direction ?? "zoom_out").Trim().ToLowerInvariant());
            string expJs = explicitScale.HasValue
                ? Math.Clamp(explicitScale.Value, 0.55, 1.5).ToString("0.##", System.Globalization.CultureInfo.InvariantCulture)
                : "null";
            JsonNode? res = await EvaluateJsonCoreAsync(
                $$"""
                (() => {
                  const cur = typeof window.__ariaPageZoom === 'number' && window.__ariaPageZoom > 0 ? window.__ariaPageZoom : 1.0;
                  const dir = {{dirJs}};
                  const exp = {{expJs}};
                  let next = cur;
                  if (typeof exp === 'number') next = exp;
                  else if (dir === 'zoom_out') next = Math.max(0.55, Math.round((cur - 0.15) * 100) / 100);
                  else if (dir === 'zoom_in') next = Math.min(1.45, Math.round((cur + 0.15) * 100) / 100);
                  else next = 0.85;
                  window.__ariaPageZoom = next;
                  document.documentElement.style.zoom = String(next);
                  return JSON.stringify({ zoom: next });
                })()
                """,
                cancellationToken).ConfigureAwait(false);
            double applied = res?["zoom"]?.GetValue<double>() ?? 0.85;
            _lastInputTelemetry = $"Page zoom {Math.Round(applied * 100):0}%";
            await InjectCursorOverlayCoreAsync(_cursorX, _cursorY, false, cancellationToken).ConfigureAwait(false);
            await CaptureScreenshotCoreAsync(cancellationToken).ConfigureAwait(false);
            Interlocked.Increment(ref _actionCount);
            return applied;
        }
        finally
        {
            _gate.Release();
        }
    }

    public async Task LoadSurfaceStoreAsync(
        string? screenSize,
        int? ramGb,
        int? storageGb,
        string? finish,
        int? quantity,
        string? recipientTeam,
        bool? includeW365,
        bool stageQuote,
        CancellationToken cancellationToken,
        string? processor = null)
    {
        await EnsureStartedAsync(cancellationToken).ConfigureAwait(false);
        await _gate.WaitAsync(cancellationToken).ConfigureAwait(false);
        try
        {
            string normSize = screenSize == "13.8" ? "13.8" : "15";
            string normProc = string.Equals(processor, "intel-core-ultra-7", StringComparison.OrdinalIgnoreCase)
                ? "intel-core-ultra-7"
                : "snapdragon-x-elite";
            int normRam = ramGb is 16 or 32 or 64 ? ramGb.Value : 32;
            int normSsd = storageGb == 512 ? 512 : 1024;
            string normFinish = (finish ?? "Sapphire") switch
            {
                var f when f.Equals("Platinum", StringComparison.OrdinalIgnoreCase) => "Platinum",
                var f when f.Equals("Black", StringComparison.OrdinalIgnoreCase) => "Black",
                var f when f.Equals("Dune", StringComparison.OrdinalIgnoreCase) => "Dune",
                _ => "Sapphire",
            };
            int normQty = Math.Clamp(quantity ?? 25, 1, 5000);
            bool normW365 = includeW365 ?? true;

            // Navigate to the REAL live Microsoft Surface webpage on www.microsoft.com!
            if (_mode != "live-microsoft-web")
            {
                await NavigateLiveMicrosoftCoreAsync(DefaultLiveSurfaceUrl, cancellationToken).ConfigureAwait(false);
            }

            // Compute exact pricing and optionally pin a compact floating Enterprise Basket HUD in top-right (above bottom-right D-ID PiP!)
            int procDelta = normProc == "intel-core-ultra-7" ? 150 : 0;
            int baseUnit = (normSize == "13.8" ? 1499 : 1699) + procDelta + (normRam == 16 ? 0 : normRam == 32 ? 400 : 800) + (normSsd == 512 ? 0 : 300);
            int discPct = normQty >= 50 ? 14 : normQty >= 25 ? 10 : normQty >= 10 ? 5 : 0;
            double netUnit = Math.Round(baseUnit * (100 - discPct) / 100.0, 2);
            double hwTotal = Math.Round(netUnit * normQty, 2);
            int w365Mo = normW365 ? normQty * 41 : 0;

            if (stageQuote)
            {
                await InjectLiveQuoteHudCoreAsync(
                    headline: $"{normQty}× Surface Laptop {normSize}\" ({(normProc == "intel-core-ultra-7" ? "Core Ultra 7 S2" : "Snapdragon X")} · {normRam}GB/{(normSsd == 1024 ? "1TB" : "512GB")} · {normFinish})",
                    tierBadge: $"{discPct}% Volume Tier",
                    linesHtml: $"<div style='display:flex;justify-content:space-between;font-size:11.5px;color:#E4E4E7;'><span>{normQty}× Net Unit (${netUnit:N2})</span><strong>${hwTotal:N2}</strong></div><div style='display:flex;justify-content:space-between;font-size:11px;color:#A1A1AA;'><span>Windows 365 Cloud PC</span><span>${w365Mo:N0}/mo</span></div>",
                    totalUsd: hwTotal,
                    bufferBadge: null,
                    basketObjJson: JsonSerializer.Serialize(new
                    {
                        basketId = $"MS-BSK-{normQty}-LIVE",
                        mode = "single",
                        staged = true,
                        totalUnits = normQty,
                        discountPct = discPct,
                        hardwareNetUsd = hwTotal,
                        w365MonthlyUsd = w365Mo,
                        firstYearTcvUsd = Math.Round(hwTotal + w365Mo * 12, 2),
                    }),
                    cancellationToken).ConfigureAwait(false);
            }

            _lastInputTelemetry = stageQuote
                ? $"Staged {normQty}× Surface Laptop {normSize}\" (${hwTotal:N2}) on live microsoft.com"
                : $"Browsing live microsoft.com Surface Laptop ({normSize}\" · {normFinish})";
            _activeAnnotation = null;
            (_cursorX, _cursorY) = stageQuote ? (1020, 210) : (560, 320);
            await InjectCursorOverlayCoreAsync(_cursorX, _cursorY, stageQuote, cancellationToken).ConfigureAwait(false);
            await CaptureScreenshotCoreAsync(cancellationToken).ConfigureAwait(false);
            RecordSnapshotCore(_title, _mode);
            Interlocked.Increment(ref _actionCount);
        }
        finally
        {
            _gate.Release();
        }
    }

    public async Task<JsonNode?> EvaluateStageScriptAsync(
        string expression,
        string? telemetryLabel,
        CancellationToken cancellationToken)
    {
        await EnsureStartedAsync(cancellationToken).ConfigureAwait(false);
        await _gate.WaitAsync(cancellationToken).ConfigureAwait(false);
        try
        {
            JsonNode? res = await EvaluateJsonCoreAsync(expression, cancellationToken).ConfigureAwait(false);
            if (!string.IsNullOrWhiteSpace(telemetryLabel))
            {
                _lastInputTelemetry = telemetryLabel.Trim();
            }

            await InjectCursorOverlayCoreAsync(_cursorX, _cursorY, true, cancellationToken).ConfigureAwait(false);
            await CaptureScreenshotCoreAsync(cancellationToken).ConfigureAwait(false);
            RecordSnapshotCore($"{_title} — {_lastInputTelemetry}", _mode);
            Interlocked.Increment(ref _actionCount);
            return res;
        }
        finally
        {
            _gate.Release();
        }
    }

    public async Task<(int X, int Y, string Matched)> PointToSelectorOrPointAsync(string? selector, int? x, int? y, CancellationToken cancellationToken)
    {
        await EnsureStartedAsync(cancellationToken).ConfigureAwait(false);
        await _gate.WaitAsync(cancellationToken).ConfigureAwait(false);
        try
        {
            await ResetZoomCoreAsync(cancellationToken).ConfigureAwait(false);
            var (tx, ty, matched) = await ResolveTargetCoordinatesCoreAsync(selector, x, y, cancellationToken).ConfigureAwait(false);
            await GlideCursorCoreAsync(tx, ty, cancellationToken).ConfigureAwait(false);
            _lastInputTelemetry = $"Point ({_cursorX},{_cursorY}) · {matched}";
            await InjectCursorOverlayCoreAsync(_cursorX, _cursorY, false, cancellationToken).ConfigureAwait(false);
            await CaptureScreenshotCoreAsync(cancellationToken).ConfigureAwait(false);
            RecordSnapshotCore($"{_title} — Pointed {matched}", _mode);
            Interlocked.Increment(ref _actionCount);
            return (_cursorX, _cursorY, matched);
        }
        finally
        {
            _gate.Release();
        }
    }

    public async Task<string> TelestrateAsync(
        string? telestrateMode,
        string? selector,
        string? badgeText,
        string? secondaryText,
        double? zoomScale,
        CancellationToken cancellationToken)
    {
        await EnsureStartedAsync(cancellationToken).ConfigureAwait(false);
        await _gate.WaitAsync(cancellationToken).ConfigureAwait(false);
        try
        {
            string mode = (telestrateMode ?? "ring").Trim().ToLowerInvariant();
            if (mode == "clear")
            {
                await ClearTelestratorCoreAsync(cancellationToken).ConfigureAwait(false);
                _lastInputTelemetry = "Cleared screen annotations";
                await InjectCursorOverlayCoreAsync(_cursorX, _cursorY, false, cancellationToken).ConfigureAwait(false);
                await CaptureScreenshotCoreAsync(cancellationToken).ConfigureAwait(false);
                Interlocked.Increment(ref _actionCount);
                return "cleared";
            }

            if (string.IsNullOrWhiteSpace(selector))
            {
                throw new ArgumentException("selector is required for telestrate.");
            }

            await ResetZoomCoreAsync(cancellationToken).ConfigureAwait(false);
            string escapedSel = JsonSerializer.Serialize(selector.Trim());
            double scale = Math.Clamp(zoomScale ?? 1.38, 1.15, 1.85);
            string scaleStr = mode == "zoom" ? scale.ToString("0.##", System.Globalization.CultureInfo.InvariantCulture) : "1";

            // Smart finder resolves direct CSS selectors OR visible text/aliases on live www.microsoft.com!
            JsonNode? rect = await EvaluateJsonCoreAsync(
                $$"""
                (() => {
                  const q = {{escapedSel}};
                  const findVisible = (sel) => {
                    try {
                      const matches = Array.from(document.querySelectorAll(sel));
                      const vis = matches.find(el => {
                        const r = el.getBoundingClientRect();
                        return r.width > 4 && r.height > 4;
                      });
                      if (vis) return vis;
                    } catch {}
                    return null;
                  };
                  const findEl = (sel) => {
                    const direct = findVisible(sel);
                    if (direct) return direct;
                    const key = (sel || '').trim().toLowerCase().replace(/^[#.]/, '').replace(/[\s-]+/g, '_');
                    const semantic = {
                      'hero_kpis': '.bento-hero',
                      'hero': '.bento-hero',
                      'kpi_tower': '.bento-hero',
                      'sales_trends': '#viz-waterfall',
                      'trends': '#viz-waterfall',
                      'area_chart': '#viz-waterfall',
                      'world_map': '#bento-world-map-svg',
                      'map': '#bento-world-map-svg',
                      'uk_hub': '#map-hub-uk',
                      'us_hub': '#map-hub-us',
                      'eu_hub': '#map-hub-eu',
                      'apac_hub': '#map-hub-apac',
                      'renewal_radar': '#bento-renewal-radar-svg',
                      'radar': '#bento-renewal-radar-svg',
                      'region_donut': '.bento-donut',
                      'donut': '.bento-donut',
                      'stage_bars': '.bento-bars',
                      'stages': '.bento-bars',
                      'conversion_rate': '.bento-rate-card',
                      'quota': '.bento-rate-card',
                      'insights': '.bento-insights',
                      'signals': '.bento-insights',
                      'meddicc': '#viz-meddicc',
                      'close_swimlane': '#viz-closeplan',
                      'cowork_card': '#cowork-status-card',
                      'workiq_gap': '#workiq-gap-card',
                      'workiq_insight': '#insight-workiq-gap'
                    };
                    if (semantic[key]) {
                      const mapped = findVisible(semantic[key]);
                      if (mapped) return mapped;
                    }
                    const aliases = {
                      '#cmp-snapdragon': ['snapdragon', 'battery', 'copilot+'],
                      '#cmp-intel-ultra': ['intel', 'performance', 'npu', 'processor'],
                      '#basket-drawer': ['#aria-live-quote-hud', 'h1'],
                      '#capex-summary-box': ['#capex-summary-box', '#aria-live-quote-hud', 'h1'],
                      '#stage-enterprise-quote': ['buy now', 'see options', 'configure', 'shop']
                    };
                    const terms = aliases[sel] || [sel.replace(/^[#.]/, '').replace(/[-_]/g, ' ')];
                    const nodes = Array.from(document.querySelectorAll('h1, h2, h3, a, button, [role="tab"], [role="button"], p, li, span, div'));
                    for (const t of terms) {
                      if (t.startsWith('#') || t.startsWith('.')) {
                        const bySel = findVisible(t);
                        if (bySel) return bySel;
                        continue;
                      }
                      const needle = t.toLowerCase();
                      const hit = nodes.find(el => {
                        const txt = ((el.innerText || el.getAttribute('aria-label') || '') + '').trim().toLowerCase();
                        if (!txt || txt.length > 160 || !txt.includes(needle)) return false;
                        const r = el.getBoundingClientRect();
                        return r.width > 16 && r.height > 12;
                      });
                      if (hit) return hit;
                    }
                    return null;
                  };
                  const el = findEl(q);
                  if (!el) return null;
                  el.scrollIntoView({block:'center'});
                  const r0 = el.getBoundingClientRect();
                  const cx0 = Math.round(r0.left + r0.width / 2);
                  const cy0 = Math.round(r0.top + r0.height / 2);
                  const stageEl = document.getElementById('aria-live-quote-hud') && q === '#capex-summary-box'
                    ? document.getElementById('aria-live-quote-hud')
                    : (document.getElementById('aria-stage-wrap') || document.body);
                  if ({{JsonSerializer.Serialize(mode)}} === 'zoom') {
                    stageEl.style.transition = 'none';
                    stageEl.style.transformOrigin = stageEl.id === 'aria-live-quote-hud' ? 'top right' : (cx0 + 'px ' + cy0 + 'px');
                    stageEl.style.transform = 'scale({{scaleStr}})';
                  } else {
                    stageEl.style.transform = '';
                  }
                  const r = el.getBoundingClientRect();
                  return JSON.stringify({
                    left: Math.round(r.left),
                    top: Math.round(r.top),
                    width: Math.round(r.width),
                    height: Math.round(r.height),
                    cx: Math.round(r.left + r.width / 2),
                    cy: Math.round(r.top + r.height / 2),
                    label: (el.innerText || el.getAttribute('aria-label') || el.id || '').trim().slice(0, 48)
                  });
                })()
                """,
                cancellationToken).ConfigureAwait(false)
                ?? throw new ArgumentException($"Telestrator target '{selector}' was not found on stage.");

            int left = Math.Clamp(rect["left"]?.GetValue<int>() ?? 320, 8, 1216);
            int top = Math.Clamp(rect["top"]?.GetValue<int>() ?? 180, 8, 680);
            int width = Math.Clamp(rect["width"]?.GetValue<int>() ?? 180, 24, Math.Max(24, 1240 - left));
            int height = Math.Clamp(rect["height"]?.GetValue<int>() ?? 48, 20, Math.Max(20, 700 - top));
            int cx = Math.Clamp(rect["cx"]?.GetValue<int>() ?? (left + width / 2), 16, 1264);
            int cy = Math.Clamp(rect["cy"]?.GetValue<int>() ?? (top + height / 2), 16, 704);
            string targetLabel = rect["label"]?.GetValue<string>() ?? selector;

            string safeBadge = string.IsNullOrWhiteSpace(badgeText) ? targetLabel : badgeText.Trim();
            if (safeBadge.Length > 96) safeBadge = safeBadge[..96];
            string safeSecondary = string.IsNullOrWhiteSpace(secondaryText) ? string.Empty : secondaryText.Trim();
            if (safeSecondary.Length > 96) safeSecondary = safeSecondary[..96];

            int pad = 8;
            int bx = Math.Max(6, left - pad);
            int by = Math.Max(6, top - pad);
            int bw = Math.Min(1268 - bx, width + pad * 2);
            int bh = Math.Min(708 - by, height + pad * 2);

            // Place callout badge safely clear of the bottom-left 243x136 D-ID PiP zone!
            int pillX = Math.Clamp(bx, 280, 880);
            if (bx >= 280) pillX = Math.Clamp(bx, 16, 880);
            int pillY = by > 54 ? by - 40 : Math.Min(668, by + bh + 10);
            if (pillX < 280 && pillY > 520) pillX = 284;

            string strokeColor = mode == "redline" ? "#10B981" : (mode == "spotlight" ? "#2274D4" : "#2274D4");
            string fillTint = mode == "redline" ? "rgba(16,185,129,0.08)" : "rgba(34,116,212,0.06)";

            StringBuilder svg = new();
            svg.Append("<svg width='1280' height='720' viewBox='0 0 1280 720' fill='none' xmlns='http://www.w3.org/2000/svg' style='position:absolute;inset:0;'>");
            if (mode == "spotlight")
            {
                svg.Append($"<defs><mask id='aria-spot-mask'><rect width='1280' height='720' fill='white'/><rect x='{bx}' y='{by}' width='{bw}' height='{bh}' rx='16' fill='black'/></mask></defs>");
                svg.Append("<rect width='1280' height='720' fill='rgba(15,23,42,0.44)' mask='url(#aria-spot-mask)'/>");
            }

            svg.Append($"<rect x='{bx}' y='{by}' width='{bw}' height='{bh}' rx='16' stroke='{strokeColor}' stroke-width='2.6' stroke-dasharray='{(mode == "redline" ? "7 4" : "none")}' fill='{fillTint}'/>");
            int cLen = 14;
            svg.Append($"<path d='M{bx} {by + cLen}V{by}H{bx + cLen} M{bx + bw - cLen} {by}H{bx + bw}V{by + cLen} M{bx} {by + bh - cLen}V{by + bh}H{bx + cLen} M{bx + bw - cLen} {by + bh}H{bx + bw}V{by + bh - cLen}' stroke='#3CCB7F' stroke-width='2.4' stroke-linecap='round'/>");
            svg.Append($"<line x1='{cx}' y1='{(pillY < by ? by : by + bh)}' x2='{pillX + 28}' y2='{(pillY < by ? pillY + 32 : pillY)}' stroke='{strokeColor}' stroke-width='1.8' stroke-dasharray='3 3'/>");
            svg.Append("</svg>");

            string redlineHtml = mode == "redline" && safeSecondary.Length > 0
                ? $"<span style='text-decoration:line-through;color:#94A3B8;margin-right:8px;font-weight:600;'>{Esc(safeSecondary)}</span><span style='color:#6EE7B7;font-weight:800;'>→ {Esc(safeBadge)}</span>"
                : $"<span style='color:#FAFAFA;font-weight:700;'>{Esc(safeBadge)}</span>" + (safeSecondary.Length > 0 ? $"<span style='color:#94A3B8;margin-left:8px;font-weight:500;'>· {Esc(safeSecondary)}</span>" : string.Empty);

            string tagPrefix = mode switch
            {
                "spotlight" => "SPOTLIGHT",
                "zoom" => "OPTICAL ZOOM",
                "redline" => "LIVE DELTA",
                _ => "ARIA FOCUS",
            };
            string tagBg = mode == "redline" ? "#10B981" : "#2274D4";

            string pillHtml = $"<div style='position:absolute;left:{pillX}px;top:{pillY}px;background:#18202C;border:1.5px solid {strokeColor};border-radius:10px;padding:7px 13px;font:600 12px/1.2 \"Segoe UI\",system-ui,sans-serif;display:flex;align-items:center;gap:8px;box-shadow:0 12px 28px rgba(15,23,42,0.34);max-width:460px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;'><span style='display:inline-flex;gap:3px;align-items:center;background:{tagBg};color:#FFFFFF;padding:2px 7px;border-radius:6px;font-size:10px;letter-spacing:0.06em;font-weight:800;'>{tagPrefix}</span>{redlineHtml}</div>";

            string fullLayer = svg.ToString() + pillHtml;
            string escapedLayer = JsonSerializer.Serialize(fullLayer);

            string js = $$"""
                (() => {
                  let layer = document.getElementById('aria-telestrator');
                  if (!layer) {
                    layer = document.createElement('div');
                    layer.id = 'aria-telestrator';
                    layer.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:2147483646;overflow:hidden;';
                    document.documentElement.appendChild(layer);
                  }
                  layer.innerHTML = {{escapedLayer}};
                  return 'ok';
                })()
                """;
            await EvaluateJsonCoreAsync(js, cancellationToken).ConfigureAwait(false);
            await GlideCursorCoreAsync(Math.Clamp(bx + bw - 14, 24, 1256), Math.Clamp(by + bh / 2, 24, 696), cancellationToken).ConfigureAwait(false);
            _activeAnnotation = $"{tagPrefix}: {safeBadge}";
            _lastInputTelemetry = $"Telestrate [{tagPrefix}] -> {safeBadge}";
            await InjectCursorOverlayCoreAsync(_cursorX, _cursorY, false, cancellationToken).ConfigureAwait(false);
            if (mode == "zoom")
            {
                await Task.Delay(170, cancellationToken).ConfigureAwait(false);
            }
            await CaptureScreenshotCoreAsync(cancellationToken).ConfigureAwait(false);
            RecordSnapshotCore($"{_title} — {tagPrefix}: {safeBadge}", _mode);
            Interlocked.Increment(ref _actionCount);
            return _activeAnnotation;
        }
        finally
        {
            _gate.Release();
        }
    }

    public async Task<string?> ApplySplitFleetBasketAsync(
        string linesJson,
        double? budgetCapUsd,
        string? rationale,
        bool? includeW365,
        CancellationToken cancellationToken)
    {
        await EnsureStartedAsync(cancellationToken).ConfigureAwait(false);
        await _gate.WaitAsync(cancellationToken).ConfigureAwait(false);
        try
        {
            if (_mode != "live-microsoft-web" && _mode != "surface-store")
            {
                await NavigateLiveMicrosoftCoreAsync(DefaultLiveSurfaceUrl, cancellationToken).ConfigureAwait(false);
            }

            await ResetZoomCoreAsync(cancellationToken).ConfigureAwait(false);

            // Parse split lines safely in C# and overlay a sleek top-right Enterprise Basket HUD right on top of live www.microsoft.com!
            JsonArray linesArr = JsonNode.Parse(linesJson) as JsonArray ?? [];
            int totalUnits = 0;
            double hwTotal = 0;
            StringBuilder rowsHtml = new();
            int idx = 0;
            foreach (JsonNode? item in linesArr)
            {
                int u = item?["units"]?.GetValue<int>() ?? 0;
                string lbl = item?["label"]?.GetValue<string>() ?? "Surface Laptop";
                string note = item?["roleNote"]?.GetValue<string>() ?? string.Empty;
                double lineTot = item?["lineTotalUsd"]?.GetValue<double>() ?? 0;
                totalUnits += u;
                hwTotal += lineTot;
                string barColor = idx++ == 0 ? "#E52521" : "#FAFAFA";
                rowsHtml.Append($"<div style='display:flex;justify-content:space-between;align-items:center;padding:5px 7px;background:#18181B;border-radius:5px;border-left:2.5px solid {barColor};margin-bottom:5px;'><div style='padding-right:8px;'><div style='font-weight:700;color:#FAFAFA;font-size:11px;'>{u}× {Esc(lbl)}</div><div style='color:#A1A1AA;font-size:9.5px;'>{Esc(note)}</div></div><div style='font-weight:800;color:#FAFAFA;font-size:11.5px;white-space:nowrap;'>${lineTot:N2}</div></div>");
            }

            hwTotal = Math.Round(hwTotal, 2);
            int disc = totalUnits >= 50 ? 14 : totalUnits >= 25 ? 10 : totalUnits >= 10 ? 5 : 0;
            bool useW365 = includeW365 ?? true;
            int w365Mo = useW365 ? totalUnits * 41 : 0;
            rowsHtml.Append($"<div style='display:flex;justify-content:space-between;font-size:10.5px;color:#A1A1AA;padding-top:2px;'><span>Windows 365 Cloud PC ({(useW365 ? "Included" : "Opted Out")})</span><strong style='color:#FAFAFA;'>${w365Mo:N0}/mo</strong></div>");

            string? bufBadge = null;
            if (budgetCapUsd is > 0)
            {
                double diff = Math.Round(budgetCapUsd.Value - hwTotal, 2);
                bufBadge = diff >= 0
                    ? $"${diff:N2} UNDER ${budgetCapUsd.Value:N0} CAP"
                    : $"${Math.Abs(diff):N2} OVER ${budgetCapUsd.Value:N0} CAP";
            }

            string basketJsonStr = JsonSerializer.Serialize(new
            {
                basketId = $"MS-BSK-{totalUnits}-SPLIT",
                mode = "split-fleet",
                staged = true,
                totalUnits,
                discountPct = disc,
                hardwareNetUsd = hwTotal,
                w365MonthlyUsd = w365Mo,
                firstYearTcvUsd = Math.Round(hwTotal + w365Mo * 12, 2),
                budgetCapUsd,
                rationale = rationale ?? "CFO Capex + InfoSec x64 Kernel Compliant",
            });

            await InjectLiveQuoteHudCoreAsync(
                headline: $"{totalUnits}× 2-SKU Split Fleet ({Esc(rationale ?? "x64 + ARM64")})",
                tierBadge: $"{disc}% Split Tier",
                linesHtml: rowsHtml.ToString(),
                totalUsd: hwTotal,
                bufferBadge: bufBadge,
                basketObjJson: basketJsonStr,
                cancellationToken).ConfigureAwait(false);

            _basketJson = basketJsonStr;
            _title = "microsoft.com · Surface Laptop + Autonomous 2-SKU Split Basket";
            _lastInputTelemetry = "Rebuilt 2-SKU Split-Fleet Basket live over microsoft.com";
            await GlideCursorCoreAsync(1030, 225, cancellationToken).ConfigureAwait(false);
            await InjectCursorOverlayCoreAsync(_cursorX, _cursorY, true, cancellationToken).ConfigureAwait(false);
            await CaptureScreenshotCoreAsync(cancellationToken).ConfigureAwait(false);
            RecordSnapshotCore("microsoft.com — Autonomous 2-SKU Split-Fleet Basket", _mode);
            Interlocked.Increment(ref _actionCount);
            return _basketJson;
        }
        finally
        {
            _gate.Release();
        }
    }

    private async Task InjectLiveQuoteHudCoreAsync(
        string headline,
        string tierBadge,
        string linesHtml,
        double totalUsd,
        string? bufferBadge,
        string basketObjJson,
        CancellationToken cancellationToken)
    {
        string bufHtml = string.IsNullOrEmpty(bufferBadge)
            ? string.Empty
            : $"<div style='background:#18181B;border:1.5px solid #E52521;color:#FAFAFA;padding:4px 8px;border-radius:5px;font-size:10.5px;font-weight:800;'>{Esc(bufferBadge)}</div>";
        string hudHtml =
            $"<div style='display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;'><span style='font-size:10px;font-weight:800;letter-spacing:0.1em;color:#A1A1AA;'>ARIA LIVE ENTERPRISE QUOTE · MICROSOFT.COM</span><span style='background:#E52521;color:#FAFAFA;padding:2px 7px;border-radius:4px;font-size:10px;font-weight:800;'>{Esc(tierBadge)}</span></div>" +
            $"<div style='font-size:13.5px;font-weight:800;color:#FAFAFA;margin-bottom:8px;'>{headline}</div>" +
            $"<div style='border-top:1px solid #27272A;border-bottom:1px solid #27272A;padding:7px 0;margin-bottom:8px;'>{linesHtml}</div>" +
            $"<div id='capex-summary-box' style='display:flex;justify-content:space-between;align-items:flex-end;gap:8px;'><div><div style='font-size:9.5px;color:#A1A1AA;letter-spacing:0.06em;'>NET HARDWARE BASKET TOTAL (USD)</div><div id='hw-total' style='font-size:26px;font-weight:800;color:#FAFAFA;line-height:1.1;font-variant-numeric:tabular-nums;'>${totalUsd:N2}</div></div>{bufHtml}</div>";

        string escapedHud = JsonSerializer.Serialize(hudHtml);
        string escapedBasket = JsonSerializer.Serialize(basketObjJson);
        await EvaluateJsonCoreAsync(
            $$"""
            (() => {
              let hud = document.getElementById('aria-live-quote-hud');
              if (!hud) {
                hud = document.createElement('div');
                hud.id = 'aria-live-quote-hud';
                hud.style.cssText = 'position:fixed;right:20px;top:18px;width:430px;background:rgba(9,9,11,0.94);color:#FAFAFA;border:1.5px solid #3F3F46;border-top:3px solid #E52521;border-radius:10px;padding:13px 15px;font-family:"Segoe UI",sans-serif;z-index:2147483645;box-shadow:0 18px 40px rgba(0,0,0,0.55);backdrop-filter:blur(8px);';
                document.documentElement.appendChild(hud);
              }
              hud.innerHTML = {{escapedHud}};
              window.__ariaBasket = JSON.parse({{escapedBasket}});
              return 'ok';
            })()
            """,
            cancellationToken).ConfigureAwait(false);
        _basketJson = basketObjJson;
    }

    private async Task ResetZoomCoreAsync(CancellationToken cancellationToken)
    {
        await EvaluateJsonCoreAsync(
            "(() => { for (const id of ['aria-stage-wrap','aria-live-quote-hud']) { const el = document.getElementById(id); if (el) el.style.transform = ''; } if (document.body) document.body.style.transform = ''; return 'ok'; })()",
            cancellationToken).ConfigureAwait(false);
    }

    private async Task ClearTelestratorCoreAsync(CancellationToken cancellationToken)
    {
        _activeAnnotation = null;
        await EvaluateJsonCoreAsync(
            "(() => { const l = document.getElementById('aria-telestrator'); if (l) l.innerHTML = ''; for (const id of ['aria-stage-wrap','aria-live-quote-hud']) { const el = document.getElementById(id); if (el) el.style.transform = ''; } if (document.body) document.body.style.transform = ''; return 'ok'; })()",
            cancellationToken).ConfigureAwait(false);
    }

    private async Task RefreshBasketJsonCoreAsync(CancellationToken cancellationToken)
    {
        JsonNode? basket = await EvaluateJsonCoreAsync(
            "(() => window.__ariaBasket ? JSON.stringify(window.__ariaBasket) : null)()",
            cancellationToken).ConfigureAwait(false);
        if (basket is not null)
        {
            _basketJson = basket.ToJsonString();
        }
    }

    private async Task<(int X, int Y, string Matched)> ResolveTargetCoordinatesCoreAsync(
        string? selector,
        int? x,
        int? y,
        CancellationToken cancellationToken)
    {
        int targetX = x ?? _cursorX;
        int targetY = y ?? _cursorY;
        string matched = "coordinates";

        if (!string.IsNullOrWhiteSpace(selector))
        {
            string escaped = JsonSerializer.Serialize(selector.Trim());
            JsonNode? box = await EvaluateJsonCoreAsync(
                $$"""
                (() => {
                  const q = {{escaped}};
                  const findVisible = (sel) => {
                    try {
                      const matches = Array.from(document.querySelectorAll(sel));
                      const vis = matches.find(el => {
                        const r = el.getBoundingClientRect();
                        return r.width > 4 && r.height > 4;
                      });
                      if (vis) return vis;
                    } catch {}
                    return null;
                  };
                  const findEl = (sel) => {
                    const direct = findVisible(sel);
                    if (direct) return direct;
                    const key = (sel || '').trim().toLowerCase().replace(/^[#.]/, '').replace(/[\s-]+/g, '_');
                    const semantic = {
                      'hero_kpis': '.bento-hero',
                      'hero': '.bento-hero',
                      'kpi_tower': '.bento-hero',
                      'sales_trends': '#viz-waterfall',
                      'trends': '#viz-waterfall',
                      'world_map': '#bento-world-map-svg',
                      'map': '#bento-world-map-svg',
                      'uk_hub': '#map-hub-uk',
                      'us_hub': '#map-hub-us',
                      'eu_hub': '#map-hub-eu',
                      'apac_hub': '#map-hub-apac',
                      'renewal_radar': '#bento-renewal-radar-svg',
                      'radar': '#bento-renewal-radar-svg',
                      'region_donut': '.bento-donut',
                      'donut': '.bento-donut',
                      'stage_bars': '.bento-bars',
                      'stages': '.bento-bars',
                      'conversion_rate': '.bento-rate-card',
                      'quota': '.bento-rate-card',
                      'insights': '.bento-insights',
                      'meddicc': '#viz-meddicc',
                      'close_swimlane': '#viz-closeplan',
                      'cowork_card': '#cowork-status-card',
                      'workiq_gap': '#workiq-gap-card',
                      'workiq_insight': '#insight-workiq-gap'
                    };
                    if (semantic[key]) {
                      const mapped = findVisible(semantic[key]);
                      if (mapped) return mapped;
                    }
                    const aliases = {
                      '#proc-intel-core-ultra-7': ['intel', '15', 'tech specs', 'performance'],
                      '#finish-black': ['black', 'colour', 'color', 'design'],
                      '#stage-enterprise-quote': ['buy now', 'see options', 'configure', 'shop'],
                      '#fleet-qty': ['input', '15', '13.8'],
                      '#fleet-team': ['h1']
                    };
                    const terms = aliases[sel] || [sel.replace(/^[#.]/, '').replace(/[-_]/g, ' ')];
                    const nodes = Array.from(document.querySelectorAll('a, button, [role="tab"], [role="button"], h1, h2, h3, summary, input, span, div'));
                    for (const t of terms) {
                      if (t.startsWith('#') || t.startsWith('.')) {
                        const bySel = findVisible(t);
                        if (bySel) return bySel;
                        continue;
                      }
                      const needle = t.toLowerCase();
                      const hit = nodes.find(el => {
                        const txt = ((el.innerText || el.getAttribute('aria-label') || el.tagName || '') + '').trim().toLowerCase();
                        if (!txt || txt.length > 140 || !txt.includes(needle)) return false;
                        const r = el.getBoundingClientRect();
                        return r.width > 12 && r.height > 10;
                      });
                      if (hit) return hit;
                    }
                    return document.querySelector('h1') || document.body;
                  };
                  const el = findEl(q);
                  if (!el) return null;
                  el.scrollIntoView({block:'center'});
                  const r = el.getBoundingClientRect();
                  if (r.width <= 0 || r.height <= 0) return null;
                  return JSON.stringify({ x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2), label: (el.innerText || el.getAttribute('aria-label') || el.id || el.tagName || '').trim().slice(0, 60) });
                })()
                """,
                cancellationToken).ConfigureAwait(false)
                ?? throw new ArgumentException($"Target selector '{selector}' is missing or not visible on stage.");

            targetX = Math.Clamp(box["x"]?.GetValue<int>() ?? targetX, 16, 1264);
            targetY = Math.Clamp(box["y"]?.GetValue<int>() ?? targetY, 16, 704);
            matched = box["label"]?.GetValue<string>() ?? selector;
        }

        return (targetX, targetY, matched);
    }

    private async Task GlideCursorCoreAsync(int targetX, int targetY, CancellationToken cancellationToken)
    {
        int startX = _cursorX;
        int startY = _cursorY;
        double dx = targetX - startX;
        double dy = targetY - startY;
        double dist = Math.Sqrt(dx * dx + dy * dy);
        int steps = dist < 24 ? 2 : 7;
        // Deterministic subtle arc perpendicular to travel so cursor motion looks human yet repeatable
        double arc = Math.Min(26.0, dist * 0.06) * (((targetX + targetY) % 2 == 0) ? 1.0 : -1.0);
        double nx = dist > 1 ? -dy / dist : 0;
        double ny = dist > 1 ? dx / dist : 0;

        for (int step = 1; step <= steps; step++)
        {
            double t = (double)step / steps;
            double eased = 1.0 - Math.Pow(1.0 - t, 3); // cubic ease-out
            double parabola = 4.0 * eased * (1.0 - eased);
            int mx = Math.Clamp((int)Math.Round(startX + dx * eased + nx * arc * parabola), 16, 1264);
            int my = Math.Clamp((int)Math.Round(startY + dy * eased + ny * arc * parabola), 16, 704);
            await SendCommandAsync("Input.dispatchMouseEvent", new JsonObject
            {
                ["type"] = "mouseMoved", ["x"] = mx, ["y"] = my,
            }, cancellationToken).ConfigureAwait(false);
            if (step % 2 == 0 || step == steps)
            {
                _cursorX = mx;
                _cursorY = my;
                await InjectCursorOverlayCoreAsync(mx, my, false, cancellationToken).ConfigureAwait(false);
            }
            if (steps > 2 && step < steps)
            {
                await Task.Delay(32, cancellationToken).ConfigureAwait(false);
            }
        }

        _cursorX = Math.Clamp(targetX, 16, 1264);
        _cursorY = Math.Clamp(targetY, 16, 704);
    }

    public async Task<(int X, int Y, string Matched)> ClickSelectorOrPointAsync(string? selector, int? x, int? y, CancellationToken cancellationToken)
    {
        await EnsureStartedAsync(cancellationToken).ConfigureAwait(false);
        await _gate.WaitAsync(cancellationToken).ConfigureAwait(false);
        try
        {
            return await ClickCoreAsync(selector, x, y, recordSnapshot: true, cancellationToken).ConfigureAwait(false);
        }
        finally
        {
            _gate.Release();
        }
    }

    private async Task<(int X, int Y, string Matched)> ClickCoreAsync(
        string? selector,
        int? x,
        int? y,
        bool recordSnapshot,
        CancellationToken cancellationToken)
    {
        await ResetZoomCoreAsync(cancellationToken).ConfigureAwait(false);
        var (targetX, targetY, matched) = await ResolveTargetCoordinatesCoreAsync(selector, x, y, cancellationToken).ConfigureAwait(false);
        await GlideCursorCoreAsync(targetX, targetY, cancellationToken).ConfigureAwait(false);

        await SendCommandAsync("Input.dispatchMouseEvent", new JsonObject
        {
            ["type"] = "mousePressed", ["x"] = _cursorX, ["y"] = _cursorY, ["button"] = "left", ["clickCount"] = 1,
        }, cancellationToken).ConfigureAwait(false);
        await SendCommandAsync("Input.dispatchMouseEvent", new JsonObject
        {
            ["type"] = "mouseReleased", ["x"] = _cursorX, ["y"] = _cursorY, ["button"] = "left", ["clickCount"] = 1,
        }, cancellationToken).ConfigureAwait(false);

        _lastInputTelemetry = $"Click ({_cursorX},{_cursorY}) · {matched}";
        await Task.Delay(110, cancellationToken).ConfigureAwait(false);
        if (_mode == "surface-store")
        {
            await RefreshBasketJsonCoreAsync(cancellationToken).ConfigureAwait(false);
        }
        await InjectCursorOverlayCoreAsync(_cursorX, _cursorY, true, cancellationToken).ConfigureAwait(false);
        await CaptureScreenshotCoreAsync(cancellationToken).ConfigureAwait(false);
        if (recordSnapshot)
        {
            RecordSnapshotCore($"{_title} — {matched}", _mode);
        }

        Interlocked.Increment(ref _actionCount);
        return (_cursorX, _cursorY, matched);
    }

    public async Task TypeIntoSelectorAsync(string selector, string text, CancellationToken cancellationToken)
    {
        await EnsureStartedAsync(cancellationToken).ConfigureAwait(false);
        await _gate.WaitAsync(cancellationToken).ConfigureAwait(false);
        try
        {
            await ClickCoreAsync(selector, null, null, recordSnapshot: false, cancellationToken).ConfigureAwait(false);
            string rawText = text ?? string.Empty;
            string safeText = rawText.Length > 120 ? rawText[..120] : rawText;
            string escapedSel = JsonSerializer.Serialize(selector);
            await EvaluateJsonCoreAsync(
                $"(() => {{ const el = document.querySelector({escapedSel}); if (!el) return null; el.focus(); if ('value' in el) {{ el.value = ''; el.dispatchEvent(new Event('input', {{ bubbles: true }})); }} return 'ok'; }})()",
                cancellationToken).ConfigureAwait(false);

            foreach (char ch in safeText)
            {
                string s = ch.ToString();
                await SendCommandAsync("Input.dispatchKeyEvent", new JsonObject
                {
                    ["type"] = "keyDown", ["text"] = s, ["unmodifiedText"] = s, ["key"] = s,
                }, cancellationToken).ConfigureAwait(false);
                await SendCommandAsync("Input.dispatchKeyEvent", new JsonObject
                {
                    ["type"] = "keyUp", ["key"] = s,
                }, cancellationToken).ConfigureAwait(false);
            }

            await EvaluateJsonCoreAsync(
                $"(() => {{ const el = document.querySelector({escapedSel}); if (el) {{ el.dispatchEvent(new Event('change', {{ bubbles: true }})); }} return 'ok'; }})()",
                cancellationToken).ConfigureAwait(false);

            _lastInputTelemetry = $"Keyboard -> {selector}: \"{safeText}\"";
            await InjectCursorOverlayCoreAsync(_cursorX, _cursorY, false, cancellationToken).ConfigureAwait(false);
            await CaptureScreenshotCoreAsync(cancellationToken).ConfigureAwait(false);
            RecordSnapshotCore($"{_title} — Typed {safeText}", _mode);
            Interlocked.Increment(ref _actionCount);
        }
        finally
        {
            _gate.Release();
        }
    }

    public async Task PressKeyAsync(string keyName, CancellationToken cancellationToken)
    {
        await EnsureStartedAsync(cancellationToken).ConfigureAwait(false);
        await _gate.WaitAsync(cancellationToken).ConfigureAwait(false);
        try
        {
            (string key, string code, int vk) = (keyName ?? "Enter") switch
            {
                "Tab" => ("Tab", "Tab", 9),
                "Escape" => ("Escape", "Escape", 27),
                "ArrowDown" => ("ArrowDown", "ArrowDown", 40),
                "ArrowUp" => ("ArrowUp", "ArrowUp", 38),
                _ => ("Enter", "Enter", 13),
            };
            await SendCommandAsync("Input.dispatchKeyEvent", new JsonObject
            {
                ["type"] = "rawKeyDown", ["key"] = key, ["code"] = code, ["windowsVirtualKeyCode"] = vk,
            }, cancellationToken).ConfigureAwait(false);
            await SendCommandAsync("Input.dispatchKeyEvent", new JsonObject
            {
                ["type"] = "keyUp", ["key"] = key, ["code"] = code, ["windowsVirtualKeyCode"] = vk,
            }, cancellationToken).ConfigureAwait(false);
            _lastInputTelemetry = $"Keypress [{key}]";
            await InjectCursorOverlayCoreAsync(_cursorX, _cursorY, false, cancellationToken).ConfigureAwait(false);
            await CaptureScreenshotCoreAsync(cancellationToken).ConfigureAwait(false);
            Interlocked.Increment(ref _actionCount);
        }
        finally
        {
            _gate.Release();
        }
    }

    public async Task ScrollAsync(int deltaY, CancellationToken cancellationToken)
    {
        await EnsureStartedAsync(cancellationToken).ConfigureAwait(false);
        await _gate.WaitAsync(cancellationToken).ConfigureAwait(false);
        try
        {
            int clamped = Math.Clamp(deltaY, -1200, 1200);
            await EvaluateJsonCoreAsync($"(() => {{ window.scrollBy({{ top: {clamped}, behavior: 'instant' }}); return 'ok'; }})()", cancellationToken).ConfigureAwait(false);
            await InjectCursorOverlayCoreAsync(_cursorX, _cursorY, false, cancellationToken).ConfigureAwait(false);
            await CaptureScreenshotCoreAsync(cancellationToken).ConfigureAwait(false);
            Interlocked.Increment(ref _actionCount);
        }
        finally
        {
            _gate.Release();
        }
    }

    private async Task LoadShowcaseCoreAsync(string layout, string filter, int step, CancellationToken cancellationToken)
    {
        _mode = "showcase";
        _activeAnnotation = null;
        string normLayout = layout.ToLowerInvariant() switch
        {
            "classic" => "classic",
            "compact" => "compact",
            _ => "communication",
        };
        _title = $"Interactive Demo · Step {step} ({normLayout})";
        string html = BuildShowcaseHtml(normLayout, filter, step);
        await SetDocumentHtmlCoreAsync(html, cancellationToken).ConfigureAwait(false);
        (_cursorX, _cursorY) = step switch
        {
            1 => (360, 420),
            2 => normLayout == "classic" ? (260, 390) : normLayout == "compact" ? (980, 390) : (620, 390),
            3 => (310, 238),
            _ => (640, 440),
        };
        _lastInputTelemetry = $"Showcase Step {step} · {normLayout}";
        await InjectCursorOverlayCoreAsync(_cursorX, _cursorY, true, cancellationToken).ConfigureAwait(false);
        await CaptureScreenshotCoreAsync(cancellationToken, newOrgSensitive: false).ConfigureAwait(false);
        RecordSnapshotCore(_title, _mode);
    }

    private void RecordSnapshotCore(string label, string mode)
    {
        DesktopFrameState frame = _currentFrame;
        byte[]? bytes = frame.JpegBytes;
        if (bytes is not { Length: > 0 })
        {
            return;
        }

        string cleanLabel = string.IsNullOrWhiteSpace(label) ? "Aria Shared Stage" : label.Trim();
        if (cleanLabel.Length > 120)
        {
            cleanLabel = cleanLabel[..120];
        }

        lock (_snapshotGate)
        {
            bool sensitive = frame.OrgSensitive;
            if (_snapshots.Count > 0 &&
                string.Equals(_snapshots[^1].Label, cleanLabel, StringComparison.Ordinal))
            {
                _snapshots[^1] = _snapshots[^1] with { JpegBytes = bytes, CapturedAt = DateTimeOffset.UtcNow, OrgSensitive = sensitive };
                return;
            }

            if (_snapshots.Count >= 6)
            {
                _snapshots.RemoveAt(0);
            }

            _snapshots.Add(new CapturedStageSnapshot(
                Guid.NewGuid().ToString("N")[..12],
                cleanLabel,
                mode,
                DateTimeOffset.UtcNow,
                bytes,
                sensitive));
        }
    }

    private async Task SetDocumentHtmlCoreAsync(string html, CancellationToken cancellationToken)
    {
        // Fail-closed cross-document reset: verify a fresh about:blank main-frame loader commits before setting new HTML
        // so any prior document's JS execution context, intervals, and promises are guaranteed destroyed!
        JsonNode? beforeTree = await SendCommandAsync("Page.getFrameTree", new JsonObject(), cancellationToken).ConfigureAwait(false);
        string? priorLoader = beforeTree?["frameTree"]?["frame"]?["loaderId"]?.GetValue<string>();

        JsonNode? blankNav = await SendCommandAsync("Page.navigate", new JsonObject { ["url"] = "about:blank" }, cancellationToken).ConfigureAwait(false);
        if (blankNav?["errorText"]?.GetValue<string>() is { Length: > 0 } blankErr)
        {
            throw new InvalidOperationException($"Document context reset failed: {blankErr}");
        }

        string? expectedBlankLoader = blankNav?["loaderId"]?.GetValue<string>();
        if (string.IsNullOrWhiteSpace(expectedBlankLoader) || string.Equals(expectedBlankLoader, priorLoader, StringComparison.Ordinal))
        {
            throw new InvalidOperationException("Document context reset did not create a fresh main-frame loader.");
        }

        bool blankCommitted = false;
        DateTimeOffset blankDeadline = DateTimeOffset.UtcNow.AddSeconds(3.5);
        while (DateTimeOffset.UtcNow < blankDeadline)
        {
            JsonNode? blankTree = await SendCommandAsync("Page.getFrameTree", new JsonObject(), cancellationToken).ConfigureAwait(false);
            string? curUrl = blankTree?["frameTree"]?["frame"]?["url"]?.GetValue<string>();
            string? curLoader = blankTree?["frameTree"]?["frame"]?["loaderId"]?.GetValue<string>();
            if (curUrl == "about:blank" && curLoader == expectedBlankLoader)
            {
                blankCommitted = true;
                break;
            }

            await Task.Delay(35, cancellationToken).ConfigureAwait(false);
        }

        if (!blankCommitted)
        {
            throw new TimeoutException("Timed out waiting for fresh about:blank document context before stage replacement.");
        }

        // Prepend <!doctype html><head><meta CSP> ahead of all caller markup so HTML comments (e.g. <!--<head>-->) can never swallow the policy.
        const string strictCsp = "<meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data:;\">";
        string trimmed = (html ?? string.Empty).TrimStart();
        if (trimmed.StartsWith("<!doctype html>", StringComparison.OrdinalIgnoreCase))
        {
            trimmed = trimmed["<!doctype html>".Length..].TrimStart();
        }

        string hardenedHtml = "<!doctype html>" + strictCsp + trimmed;

        JsonNode? tree = await SendCommandAsync("Page.getFrameTree", new JsonObject(), cancellationToken).ConfigureAwait(false);
        string frameId = tree?["frameTree"]?["frame"]?["id"]?.GetValue<string>()
            ?? throw new InvalidOperationException("Could not determine root frame id.");
        _mainFrameId = frameId;
        await SendCommandAsync("Page.setDocumentContent", new JsonObject
        {
            ["frameId"] = frameId,
            ["html"] = hardenedHtml,
        }, cancellationToken).ConfigureAwait(false);
        await Task.Delay(120, cancellationToken).ConfigureAwait(false);
    }

    private async Task InjectCursorOverlayCoreAsync(int x, int y, bool ripple, CancellationToken cancellationToken)
    {
        int labelOffsetX = x > 860 ? -295 : 24;
        int labelOffsetY = y > 650 ? -36 : 18;
        if (x + labelOffsetX < 285 && y + labelOffsetY > 535)
        {
            labelOffsetX = Math.Max(labelOffsetX, 285 - x);
        }
        string hudText = _lastInputTelemetry.Length > 46 ? _lastInputTelemetry[..46] : _lastInputTelemetry;
        string escapedHud = JsonSerializer.Serialize($"ARIA · {hudText}");
        string rippleJs = ripple ? "true" : "false";

        string js = $$"""
            (() => {
              let root = document.getElementById('aria-cua-overlay');
              if (!root) {
                root = document.createElement('div');
                root.id = 'aria-cua-overlay';
                root.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:2147483647;overflow:hidden;';
                root.innerHTML = `
                  <div id="aria-cua-mover" style="position:absolute;left:0;top:0;transform:translate3d({{x}}px,{{y}}px,0);transition:transform 0.22s cubic-bezier(0.22,1,0.36,1);will-change:transform;">
                    <div id="aria-cua-halo" style="position:absolute;left:-18px;top:-18px;width:36px;height:36px;border-radius:999px;border:2.2px solid #3CCB7F;background:rgba(60,203,127,0.16);opacity:0;transition:opacity 0.2s ease;"></div>
                    <svg style="position:absolute;left:0;top:0;filter:drop-shadow(0 4px 10px rgba(15,23,42,0.42));" width="28" height="32" viewBox="0 0 28 32" fill="none">
                      <path d="M2 2L11.5 28L15.8 17.5L26 13.5L2 2Z" fill="#2274D4" stroke="#FFFFFF" stroke-width="2.3" stroke-linejoin="round"/>
                    </svg>
                    <div id="aria-cua-badge" style="position:absolute;left:{{labelOffsetX}}px;top:{{labelOffsetY}}px;background:#18202C;color:#F8FAFC;font:700 11px/1 'Segoe UI',system-ui,sans-serif;padding:6px 11px;border-radius:8px;border:1px solid rgba(60,203,127,0.55);border-left:3.5px solid #3CCB7F;box-shadow:0 8px 20px rgba(15,23,42,0.36);white-space:nowrap;letter-spacing:0.02em;"></div>
                  </div>`;
                document.documentElement.appendChild(root);
              }
              const mover = document.getElementById('aria-cua-mover');
              const halo = document.getElementById('aria-cua-halo');
              const badge = document.getElementById('aria-cua-badge');
              if (mover) mover.style.transform = 'translate3d({{x}}px, {{y}}px, 0)';
              if (halo) halo.style.opacity = {{rippleJs}} ? '1' : '0.45';
              if (badge) {
                badge.style.left = '{{labelOffsetX}}px';
                badge.style.top = '{{labelOffsetY}}px';
                badge.textContent = {{escapedHud}};
              }
              return 'ok';
            })()
            """;
        await EvaluateJsonCoreAsync(js, cancellationToken).ConfigureAwait(false);
    }

    private async Task CaptureScreenshotCoreAsync(CancellationToken cancellationToken, bool? newOrgSensitive = null)
    {
        JsonNode? shot = await SendCommandAsync("Page.captureScreenshot", new JsonObject
        {
            ["format"] = "jpeg",
            ["quality"] = 84,
        }, cancellationToken).ConfigureAwait(false);
        string? b64 = shot?["data"]?.GetValue<string>();
        if (!string.IsNullOrEmpty(b64))
        {
            byte[] freshBytes = Convert.FromBase64String(b64);
            lock (_frameGate)
            {
                bool sens = newOrgSensitive ?? _screencastOrgSensitive;
                _screencastOrgSensitive = sens;
                _currentFrame = new DesktopFrameState(freshBytes, sens);
            }
        }
    }

    private async Task<JsonNode?> EvaluateJsonCoreAsync(string expression, CancellationToken cancellationToken)
    {
        JsonNode? res = await SendCommandAsync("Runtime.evaluate", new JsonObject
        {
            ["expression"] = expression,
            ["returnByValue"] = true,
        }, cancellationToken).ConfigureAwait(false);
        string? val = res?["result"]?["value"]?.GetValue<string>();
        if (string.IsNullOrWhiteSpace(val) || val == "ok")
        {
            return null;
        }

        try
        {
            return JsonNode.Parse(val);
        }
        catch
        {
            return null;
        }
    }

    private async Task<JsonNode?> SendCommandAsync(string method, JsonObject parameters, CancellationToken cancellationToken)
    {
        ClientWebSocket ws = _cdp ?? throw new InvalidOperationException("CDP WebSocket is not connected.");
        int id = Interlocked.Increment(ref _nextId);
        TaskCompletionSource<JsonNode?> tcs = new(TaskCreationOptions.RunContinuationsAsynchronously);
        _pending[id] = tcs;

        string payload = new JsonObject
        {
            ["id"] = id,
            ["method"] = method,
            ["params"] = parameters,
        }.ToJsonString();

        byte[] bytes = Encoding.UTF8.GetBytes(payload);
        using CancellationTokenSource timeout = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
        timeout.CancelAfter(TimeSpan.FromSeconds(15));
        try
        {
            await _wsSendGate.WaitAsync(timeout.Token).ConfigureAwait(false);
            try
            {
                await ws.SendAsync(bytes, WebSocketMessageType.Text, endOfMessage: true, timeout.Token).ConfigureAwait(false);
            }
            finally
            {
                _wsSendGate.Release();
            }

            using CancellationTokenRegistration reg = timeout.Token.Register(() =>
            {
                if (_pending.TryRemove(id, out var pending))
                {
                    pending.TrySetCanceled(timeout.Token);
                }
            });

            return await tcs.Task.ConfigureAwait(false);
        }
        finally
        {
            _pending.TryRemove(id, out _);
        }
    }

    private async Task ReadLoopAsync(ClientWebSocket ws, CancellationToken cancellationToken)
    {
        byte[] buffer = new byte[65536];
        using MemoryStream msg = new();
        try
        {
            while (!cancellationToken.IsCancellationRequested && ws.State == WebSocketState.Open)
            {
                WebSocketReceiveResult res = await ws.ReceiveAsync(buffer, cancellationToken).ConfigureAwait(false);
                if (res.MessageType == WebSocketMessageType.Close)
                {
                    break;
                }

                msg.Write(buffer, 0, res.Count);
                if (!res.EndOfMessage)
                {
                    continue;
                }

                string json = Encoding.UTF8.GetString(msg.GetBuffer(), 0, (int)msg.Length);
                msg.SetLength(0);

                JsonNode? parsed = JsonNode.Parse(json);
                string? method = parsed?["method"]?.GetValue<string>();
                if (method == "Page.screencastFrame")
                {
                    string? data = parsed?["params"]?["data"]?.GetValue<string>();
                    int? sessionId = parsed?["params"]?["sessionId"]?.GetValue<int>();
                    if (sessionId is not null)
                    {
                        _ = SendCommandFireAndForgetAsync("Page.screencastFrameAck", new JsonObject { ["sessionId"] = sessionId.Value });
                    }

                    if (!string.IsNullOrEmpty(data))
                    {
                        byte[] scBytes = Convert.FromBase64String(data);
                        lock (_frameGate)
                        {
                            _currentFrame = new DesktopFrameState(scBytes, _screencastOrgSensitive);
                        }
                    }

                    continue;
                }

                if (method is "Target.targetCreated" or "Target.attachedToTarget")
                {
                    JsonNode? info = parsed?["params"]?["targetInfo"];
                    string? targetId = info?["targetId"]?.GetValue<string>();
                    string? targetType = info?["type"]?.GetValue<string>();
                    if (!string.IsNullOrEmpty(targetId) &&
                        !string.Equals(targetId, _mainTargetId, StringComparison.Ordinal) &&
                        string.Equals(targetType, "page", StringComparison.Ordinal))
                    {
                        _ = SendCommandFireAndForgetAsync("Target.closeTarget", new JsonObject { ["targetId"] = targetId });
                    }

                    continue;
                }

                if (method == "Fetch.requestPaused")
                {
                    string? requestId = parsed?["params"]?["requestId"]?.GetValue<string>();
                    string? reqUrl = parsed?["params"]?["request"]?["url"]?.GetValue<string>();
                    string? reqFrameId = parsed?["params"]?["frameId"]?.GetValue<string>();
                    if (!string.IsNullOrEmpty(requestId))
                    {
                        _ = HandleInterceptedRequestAsync(requestId, reqUrl ?? string.Empty, reqFrameId);
                    }

                    continue;
                }

                if (parsed?["id"] is JsonValue idVal && idVal.TryGetValue(out int id) &&
                    _pending.TryRemove(id, out var tcs))
                {
                    if (parsed["error"] is { } err)
                    {
                        tcs.TrySetException(new InvalidOperationException($"CDP error: {err.ToJsonString()}"));
                    }
                    else
                    {
                        tcs.TrySetResult(parsed["result"]);
                    }
                }
            }
        }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            _logger.LogDebug(ex, "Edge CDP reader loop ended.");
        }
        finally
        {
            foreach (var kv in _pending)
            {
                if (_pending.TryRemove(kv.Key, out var tcs))
                {
                    tcs.TrySetException(new IOException("CDP session closed."));
                }
            }
        }
    }

    private static async Task ValidateSafePublicHttpsUrlAsync(string rawUrl, CancellationToken cancellationToken)
    {
        if (!Uri.TryCreate(rawUrl, UriKind.Absolute, out Uri? uri) ||
            uri.Scheme != Uri.UriSchemeHttps ||
            !string.IsNullOrEmpty(uri.UserInfo))
        {
            throw new ArgumentException("Only credential-free public HTTPS URLs are permitted.");
        }

        IPAddress[] addresses = await Dns.GetHostAddressesAsync(uri.DnsSafeHost, cancellationToken).ConfigureAwait(false);
        if (addresses.Length == 0 || addresses.Any(IsPrivateOrInternalAddress))
        {
            throw new ArgumentException("Target URL resolved to a restricted or non-public address.");
        }
    }

    private static bool IsPrivateOrInternalAddress(IPAddress ip)
    {
        if (IPAddress.IsLoopback(ip))
        {
            return true;
        }

        if (ip.IsIPv4MappedToIPv6)
        {
            ip = ip.MapToIPv4();
        }

        if (ip.AddressFamily == AddressFamily.InterNetwork)
        {
            byte[] b = ip.GetAddressBytes();
            return b[0] == 0 ||
                   b[0] == 10 ||
                   b[0] == 127 ||
                   (b[0] == 169 && b[1] == 254) ||
                   (b[0] == 172 && b[1] >= 16 && b[1] <= 31) ||
                   (b[0] == 192 && b[1] == 168) ||
                   (b[0] == 100 && b[1] >= 64 && b[1] <= 127);
        }

        if (ip.AddressFamily == AddressFamily.InterNetworkV6)
        {
            byte[] b = ip.GetAddressBytes();
            return ip.IsIPv6LinkLocal || ip.IsIPv6SiteLocal || (b[0] & 0xFE) == 0xFC;
        }

        return true;
    }

    private static int ReserveLoopbackPort()
    {
        using TcpListener listener = new(IPAddress.Loopback, 0);
        listener.Start();
        return ((IPEndPoint)listener.LocalEndpoint).Port;
    }

    private static string Esc(string s) => WebUtility.HtmlEncode(s);

    private static string BuildSlideHtml(DeckSlideModel slide, int index, int total, string? qaBanner)
    {
        StringBuilder bullets = new();
        foreach (string b in slide.Bullets)
        {
            bullets.Append($"<li style='margin:0 0 12px 0;padding-left:4px;'>{Esc(b)}</li>");
        }

        string qaHtml = string.IsNullOrWhiteSpace(qaBanner)
            ? string.Empty
            : $"<div style='margin-top:18px;padding:14px 18px;border-radius:12px;background:#EEF2FF;border-left:4px solid #4F46E5;color:#1E1B4B;font-size:15px;'><strong>Mid-Deck Grounded Q&amp;A:</strong> {Esc(qaBanner)}</div>";

        bool dark = index == 0 || index == total - 1;
        string bg = dark ? "#0F172A" : "#F8FAFC";
        string fg = dark ? "#F8FAFC" : "#0F172A";
        string muted = dark ? "#CBD5E1" : "#475569";
        string cardBg = dark ? "#1E293B" : "#FFFFFF";
        string border = dark ? "#334155" : "#E2E8F0";

        return $$"""
            <!doctype html>
            <html lang="en"><head><meta charset="utf-8"><title>{{Esc(slide.Headline)}}</title></head>
            <body style="margin:0;width:1280px;height:720px;overflow:hidden;background:{{bg}};color:{{fg}};font-family:'Segoe UI',system-ui,sans-serif;box-sizing:border-box;padding:44px 56px;display:flex;flex-direction:column;justify-content:space-between;">
              <div>
                <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:24px;">
                  <span style="font-size:13px;font-weight:700;letter-spacing:0.14em;text-transform:uppercase;color:#6366F1;">{{Esc(slide.Eyebrow)}}</span>
                  <span style="font-size:13px;font-weight:600;color:{{muted}};background:{{cardBg}};border:1px solid {{border}};padding:6px 14px;border-radius:999px;">ARIA LIVE DECK · SLIDE {{index + 1}} OF {{total}}</span>
                </div>
                <h1 style="margin:0 0 28px 0;font-size:40px;line-height:1.15;font-weight:700;max-width:1080px;">{{Esc(slide.Headline)}}</h1>
                <div style="display:grid;grid-template-columns:360px 1fr;gap:32px;align-items:stretch;">
                  <div style="background:{{cardBg}};border:1px solid {{border}};border-left:6px solid #4F46E5;border-radius:16px;padding:28px;display:flex;flex-direction:column;justify-content:center;">
                    <div style="font-size:64px;font-weight:800;line-height:1;color:#4F46E5;margin-bottom:12px;">{{Esc(slide.HeroStat)}}</div>
                    <div style="font-size:17px;line-height:1.4;color:{{muted}};font-weight:600;">{{Esc(slide.HeroLabel)}}</div>
                  </div>
                  <div style="background:{{cardBg}};border:1px solid {{border}};border-radius:16px;padding:28px;">
                    <ul style="margin:0;padding-left:22px;font-size:19px;line-height:1.5;color:{{fg}};">{{bullets}}</ul>
                    {{qaHtml}}
                  </div>
                </div>
              </div>
              <div style="display:flex;justify-content:space-between;align-items:center;padding-top:16px;padding-left:268px;border-top:1px solid {{border}};">
                <span style="font-size:16px;font-style:italic;font-weight:600;color:#6366F1;">“{{Esc(slide.PowerPhrase)}}”</span>
                <span style="font-size:13px;color:{{muted}};">Source: {{Esc(slide.SourceId)}} · Interrupt Aria anytime for grounded Q&amp;A</span>
              </div>
            </body></html>
            """;
    }

    private static string BuildSurfaceStoreHtml(
        string screenSize,
        string processor,
        int ramGb,
        int ssdGb,
        string finish,
        int quantity,
        string team,
        bool includeW365,
        bool staged)
    {
        int procDelta = processor == "intel-core-ultra-7" ? 150 : 0;
        int baseUnit = (screenSize == "13.8" ? 1499 : 1699) + procDelta + (ramGb == 16 ? 0 : ramGb == 32 ? 400 : 800) + (ssdGb == 512 ? 0 : 300);
        int discPct = quantity >= 50 ? 14 : quantity >= 25 ? 10 : quantity >= 10 ? 5 : 0;
        double netUnit = Math.Round(baseUnit * (100 - discPct) / 100.0, 2);
        double hwTotal = Math.Round(netUnit * quantity, 2);
        int w365Mo = includeW365 ? quantity * 41 : 0;

        string Btn(string id, string label, string sub, bool active, string js) =>
            $"<button id=\"{id}\" data-aria-id=\"{id}\" onclick=\"{js}\" style=\"text-align:left;padding:8px 10px;border-radius:8px;cursor:pointer;background:{(active ? "#EFF6FF" : "#FFFFFF")};border:{(active ? "2px solid #0067B8" : "1px solid #D1D5DB")};\"><div style=\"font-size:13px;font-weight:700;color:#0F172A;\">{Esc(label)}</div><div style=\"font-size:10.5px;color:#475569;\">{Esc(sub)}</div></button>";

        string finishHex = finish switch
        {
            "Black" => "#18181B",
            "Platinum" => "#CBD5E1",
            "Dune" => "#D6B899",
            _ => "#1D4ED8",
        };

        return $$"""
            <!doctype html>
            <html lang="en"><head><meta charset="utf-8"><title>Microsoft Store for Business — Surface Laptop Copilot+ PC</title></head>
            <body style="margin:0;width:1280px;height:720px;overflow:hidden;background:#F3F4F6;color:#0F172A;font-family:'Segoe UI',system-ui,sans-serif;box-sizing:border-box;">
              <div id="aria-stage-wrap" style="width:1280px;height:720px;padding:14px 22px;box-sizing:border-box;">
                <div style="background:#FFFFFF;border:1px solid #D1D5DB;border-radius:12px;height:100%;display:flex;flex-direction:column;overflow:hidden;box-shadow:0 8px 24px rgba(15,23,42,0.07);">
                  <div style="background:#FFFFFF;border-bottom:1px solid #E5E7EB;padding:9px 20px;display:flex;justify-content:space-between;align-items:center;font-size:12px;">
                    <div style="display:flex;gap:12px;align-items:center;">
                      <span style="display:inline-grid;grid-template-columns:8px 8px;gap:2px;">
                        <i style="width:8px;height:8px;background:#F25022;display:block;"></i><i style="width:8px;height:8px;background:#7FBA00;display:block;"></i>
                        <i style="width:8px;height:8px;background:#00A4EF;display:block;"></i><i style="width:8px;height:8px;background:#FFB900;display:block;"></i>
                      </span>
                      <strong style="font-size:14px;color:#111827;">Microsoft</strong>
                      <span style="color:#9CA3AF;">|</span>
                      <strong style="color:#111827;">Surface for Business</strong>
                      <span style="background:#F3F4F6;border:1px solid #E5E7EB;color:#4B5563;padding:2px 8px;border-radius:4px;font-family:monospace;font-size:11px;">microsoft.com/surface/business/surface-laptop-copilot-plus</span>
                    </div>
                    <div style="display:flex;gap:10px;align-items:center;">
                      <span style="background:#EFF6FF;color:#0067B8;border:1px solid #BFDBFE;padding:3px 9px;border-radius:4px;font-weight:700;font-size:11px;">Commercial Catalog · Draft Mode</span>
                      <span id="basket-pill-count" style="background:#111827;color:#FFFFFF;padding:3px 10px;border-radius:999px;font-weight:700;font-size:11px;">Basket ({{(staged ? quantity : 0)}})</span>
                    </div>
                  </div>

                  <div style="flex:1;display:grid;grid-template-columns:1.32fr 1fr;gap:18px;padding:14px 20px;overflow:hidden;">
                    <div style="display:flex;flex-direction:column;gap:9px;padding-bottom:118px;">
                      <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;">
                        <div>
                          <div style="font-size:10.5px;font-weight:700;letter-spacing:0.1em;color:#0067B8;text-transform:uppercase;">NEW COPILOT+ PC · INTEL CORE ULTRA (SERIES 2) &amp; SNAPDRAGON X ELITE</div>
                          <h1 style="margin:2px 0;font-size:21px;font-weight:800;color:#0F172A;">Surface Laptop for Business (7th Edition · Ultra Series)</h1>
                          <div id="proc-subtitle" style="font-size:12px;color:#475569;">{{(processor == "intel-core-ultra-7" ? "Intel Core Ultra 7 268V (Series 2) · 48 TOPS NPU · Native x64 Kernel Certified" : "Snapdragon X Elite (12-core) · 45 TOPS NPU · Up to 22h Battery")}} · Wi-Fi 7 · Pluton</div>
                        </div>
                        <div id="chassis-chip" style="display:flex;align-items:center;gap:8px;background:#F8FAFC;border:1px solid #CBD5E1;padding:5px 11px;border-radius:8px;font-size:11.5px;font-weight:700;white-space:nowrap;">
                          <svg width="28" height="18" viewBox="0 0 28 18" fill="none"><rect id="laptop-lid" x="4" y="1" width="20" height="13" rx="2" fill="{{finishHex}}" stroke="#334155"/><path d="M1 15H27L25 17H3L1 15Z" fill="#64748B"/></svg>
                          <span id="swatch" style="width:10px;height:10px;border-radius:999px;background:{{finishHex}};display:inline-block;"></span>
                          <span id="finish-label">{{Esc(finish)}}</span>
                        </div>
                      </div>

                      <div id="compare-silicon-strip" style="display:grid;grid-template-columns:1fr 1fr;gap:8px;background:#F8FAFC;border:1px solid #E2E8F0;border-radius:8px;padding:7px 9px;">
                        <div id="cmp-snapdragon" style="padding:5px 8px;border-radius:6px;background:{{(processor != "intel-core-ultra-7" ? "#EFF6FF" : "#FFFFFF")}};border:1px solid {{(processor != "intel-core-ultra-7" ? "#93C5FD" : "#E2E8F0")}};">
                          <div style="font-size:11.5px;font-weight:800;color:#0F172A;">Snapdragon X Elite · Field &amp; Exec Mobility</div>
                          <div style="font-size:10.5px;color:#475569;">45 TOPS NPU · <strong>22h battery</strong> · Prism ARM64 emulation · Base price</div>
                        </div>
                        <div id="cmp-intel-ultra" style="padding:5px 8px;border-radius:6px;background:{{(processor == "intel-core-ultra-7" ? "#EFF6FF" : "#FFFFFF")}};border:1px solid {{(processor == "intel-core-ultra-7" ? "#93C5FD" : "#E2E8F0")}};">
                          <div style="font-size:11.5px;font-weight:800;color:#0F172A;">Intel Core Ultra 7 (Series 2) · Engineering &amp; x64</div>
                          <div style="font-size:10.5px;color:#475569;"><strong>48 TOPS NPU</strong> · 20h battery · <strong>Native x64 kernel CAD/VPN drivers</strong> · +$150</div>
                        </div>
                      </div>

                      <div>
                        <div style="font-size:11.5px;font-weight:700;color:#334155;margin-bottom:4px;">1. Display Size &amp; Copilot+ Architecture</div>
                        <div style="display:grid;grid-template-columns:repeat(4,1fr);gap:7px;">
                          {{Btn("size-138", "13.8\" PixelSense", "From $1,499", screenSize == "13.8", "setCfg({size:'13.8'})")}}
                          {{Btn("size-15", "15\" PixelSense", "From $1,699", screenSize == "15", "setCfg({size:'15'})")}}
                          {{Btn("proc-snapdragon-x-elite", "Snapdragon X Elite", "22h · 45 TOPS", processor != "intel-core-ultra-7", "setCfg({proc:'snapdragon-x-elite'})")}}
                          {{Btn("proc-intel-core-ultra-7", "Core Ultra 7 (S2)", "+$150 · x64 Native", processor == "intel-core-ultra-7", "setCfg({proc:'intel-core-ultra-7'})")}}
                        </div>
                      </div>

                      <div>
                        <div style="font-size:11.5px;font-weight:700;color:#334155;margin-bottom:4px;">2. Unified Memory (LPDDR5x) &amp; Removable Gen4 SSD</div>
                        <div style="display:grid;grid-template-columns:repeat(5,1fr);gap:7px;">
                          {{Btn("ram-16", "16 GB RAM", "Standard", ramGb == 16, "setCfg({ram:16})")}}
                          {{Btn("ram-32", "32 GB RAM", "+$400 · Dev/CAD", ramGb == 32, "setCfg({ram:32})")}}
                          {{Btn("ram-64", "64 GB RAM", "+$800 · Local LLM", ramGb == 64, "setCfg({ram:64})")}}
                          {{Btn("ssd-512", "512 GB SSD", "Included", ssdGb == 512, "setCfg({ssd:512})")}}
                          {{Btn("ssd-1024", "1 TB SSD", "+$300", ssdGb == 1024, "setCfg({ssd:1024})")}}
                        </div>
                      </div>

                      <div style="display:grid;grid-template-columns:1.35fr 88px 1fr;gap:8px;align-items:end;">
                        <div>
                          <div style="font-size:11.5px;font-weight:700;color:#334155;margin-bottom:4px;">3. Chassis Finish</div>
                          <div style="display:grid;grid-template-columns:repeat(4,1fr);gap:5px;">
                            {{Btn("finish-sapphire", "Sapphire", "Blue", finish == "Sapphire", "setCfg({finish:'Sapphire'})")}}
                            {{Btn("finish-platinum", "Platinum", "Silver", finish == "Platinum", "setCfg({finish:'Platinum'})")}}
                            {{Btn("finish-black", "Black", "Carbon", finish == "Black", "setCfg({finish:'Black'})")}}
                            {{Btn("finish-dune", "Dune", "Sand", finish == "Dune", "setCfg({finish:'Dune'})")}}
                          </div>
                        </div>
                        <div>
                          <label style="display:block;font-size:11px;font-weight:700;color:#334155;margin-bottom:4px;">4. Units</label>
                          <input id="fleet-qty" value="{{quantity}}" oninput="setCfg({})" style="width:100%;box-sizing:border-box;padding:8px 9px;border-radius:7px;border:1.5px solid #94A3B8;font-size:14px;font-weight:700;" />
                        </div>
                        <div>
                          <label style="display:block;font-size:11px;font-weight:700;color:#334155;margin-bottom:4px;">5. Rollout Wave</label>
                          <input id="fleet-team" value="{{Esc(team)}}" oninput="setCfg({})" style="width:100%;box-sizing:border-box;padding:8px 9px;border-radius:7px;border:1.5px solid #94A3B8;font-size:12.5px;" />
                        </div>
                      </div>
                    </div>

                    <div id="basket-drawer" style="background:#09090B;color:#FAFAFA;border:1px solid #27272A;border-radius:12px;padding:18px;display:flex;flex-direction:column;justify-content:space-between;">
                      <div>
                        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;">
                          <span style="font-size:11px;font-weight:800;letter-spacing:0.1em;color:#A1A1AA;text-transform:uppercase;">MICROSOFT STORE · ENTERPRISE BASKET</span>
                          <span id="disc-badge" style="background:#18181B;color:#FAFAFA;border:1px solid #3F3F46;padding:3px 9px;border-radius:4px;font-size:11px;font-weight:700;">{{discPct}}% Volume Tier</span>
                        </div>
                        <div id="cfg-headline" style="font-size:16.5px;font-weight:800;margin-bottom:3px;color:#FAFAFA;">{{quantity}}× Surface Laptop {{Esc(screenSize)}}" · {{ramGb}}GB / {{(ssdGb == 1024 ? "1TB" : "512GB")}}</div>
                        <div id="cfg-team" style="font-size:12px;color:#A1A1AA;margin-bottom:10px;">Wave: {{Esc(team)}} · Intune Zero-Touch Autopilot</div>

                        <div id="single-line-breakdown" style="border-top:1px solid #27272A;border-bottom:1px solid #27272A;padding:10px 0;display:flex;flex-direction:column;gap:6px;font-size:13px;">
                          <div style="display:flex;justify-content:space-between;"><span style="color:#A1A1AA;">List unit price</span><span id="list-unit" style="font-variant-numeric:tabular-nums;">${{baseUnit:N0}}</span></div>
                          <div style="display:flex;justify-content:space-between;"><span id="net-unit-label" style="color:#A1A1AA;">Net fleet unit ({{discPct}}% off)</span><span id="net-unit" style="color:#FAFAFA;font-weight:700;font-variant-numeric:tabular-nums;">${{netUnit:N2}}</span></div>
                          <div style="display:flex;justify-content:space-between;"><span style="color:#A1A1AA;">Windows 365 Enterprise Cloud PC</span><span id="w365-line" style="font-variant-numeric:tabular-nums;">${{w365Mo:N0}}/mo</span></div>
                        </div>

                        <div id="split-fleet-breakdown" style="display:none;border-top:1px solid #27272A;border-bottom:1px solid #27272A;padding:9px 0;font-size:12px;gap:6px;flex-direction:column;"></div>

                        <div id="capex-summary-box" style="margin-top:11px;display:flex;justify-content:space-between;align-items:flex-end;">
                          <div>
                            <div style="font-size:11px;color:#A1A1AA;text-transform:uppercase;letter-spacing:0.06em;">Net Hardware Basket Total (USD)</div>
                            <div id="hw-total" style="font-size:34px;font-weight:800;color:#FAFAFA;line-height:1.08;font-variant-numeric:tabular-nums;">${{hwTotal:N2}}</div>
                          </div>
                          <div id="capex-buffer-pill" style="display:none;background:#18181B;border:1.5px solid #E52521;color:#FAFAFA;padding:5px 9px;border-radius:6px;font-size:11px;font-weight:700;text-align:right;"></div>
                        </div>

                        <button id="w365-toggle" onclick="toggleW365()" style="margin-top:10px;width:100%;display:flex;justify-content:space-between;align-items:center;background:#18181B;color:#E4E4E7;border:1px solid #27272A;border-radius:7px;padding:8px 10px;font-size:11.5px;cursor:pointer;">
                          <span><strong id="w365-check">{{(includeW365 ? "☑" : "☐")}}</strong> Bundle Windows 365 Enterprise 4vCPU/16GB ($41/user/mo)</span>
                          <span id="w365-summary-amt" style="font-weight:700;color:#FAFAFA;font-variant-numeric:tabular-nums;">${{w365Mo:N0}}/mo</span>
                        </button>
                      </div>

                      <div>
                        <div id="quote-banner" style="display:{{(staged ? "block" : "none")}};margin-bottom:8px;padding:8px 10px;border-radius:6px;background:#18181B;border:1px solid #3F3F46;border-left:3px solid #E52521;color:#FAFAFA;font-size:11.5px;font-weight:600;">
                          ✓ Added to Enterprise Basket (#MS-BSK-{{quantity}}{{ramGb}}-R1) · Non-binding draft for Copilotforce sync (no card charged).
                        </div>
                        <button id="stage-enterprise-quote" data-aria-id="add-to-basket" onclick="stageQuote()" style="width:100%;background:#0067B8;color:#FFFFFF;border:none;border-radius:8px;padding:12px 14px;font-size:14px;font-weight:700;cursor:pointer;">
                          {{(staged ? "✓ Added to Enterprise Basket (Draft · No Order Placed)" : "Add to Basket · Draft Enterprise Quote")}}
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
              <script>
                let basketRev = {{(staged ? 1 : 0)}};
                const state = { size: '{{screenSize}}', proc: '{{(processor == "intel-core-ultra-7" ? "intel-core-ultra-7" : "snapdragon-x-elite")}}', ram: {{ramGb}}, ssd: {{ssdGb}}, finish: '{{finish}}', w365: {{(includeW365 ? "true" : "false")}}, staged: {{(staged ? "true" : "false")}}, basketMode: 'single', splitLines: null, splitCap: null, splitRationale: null };
                const colors = { Sapphire: '#1D4ED8', Platinum: '#CBD5E1', Black: '#18181B', Dune: '#D6B899' };
                function highlight(groupIds, activeId) {
                  groupIds.forEach(id => {
                    const el = document.getElementById(id);
                    if (!el) return;
                    const on = id === activeId;
                    el.style.background = on ? '#EFF6FF' : '#FFFFFF';
                    el.style.border = on ? '2px solid #0067B8' : '1px solid #D1D5DB';
                  });
                }
                function setCfg(patch) {
                  Object.assign(state, patch);
                  state.basketMode = 'single';
                  state.splitLines = null;
                  state.splitCap = null;
                  state.splitRationale = null;
                  document.getElementById('single-line-breakdown').style.display = 'flex';
                  document.getElementById('split-fleet-breakdown').style.display = 'none';
                  document.getElementById('capex-buffer-pill').style.display = 'none';
                  highlight(['size-138','size-15'], state.size === '13.8' ? 'size-138' : 'size-15');
                  highlight(['proc-snapdragon-x-elite','proc-intel-core-ultra-7'], 'proc-' + state.proc);
                  highlight(['ram-16','ram-32','ram-64'], 'ram-' + state.ram);
                  highlight(['ssd-512','ssd-1024'], 'ssd-' + state.ssd);
                  highlight(['finish-sapphire','finish-platinum','finish-black','finish-dune'], 'finish-' + state.finish.toLowerCase());
                  const cmpSnap = document.getElementById('cmp-snapdragon');
                  const cmpIntel = document.getElementById('cmp-intel-ultra');
                  if (cmpSnap && cmpIntel) {
                    const isIntel = state.proc === 'intel-core-ultra-7';
                    cmpSnap.style.background = !isIntel ? '#EFF6FF' : '#FFFFFF';
                    cmpSnap.style.borderColor = !isIntel ? '#93C5FD' : '#E2E8F0';
                    cmpIntel.style.background = isIntel ? '#EFF6FF' : '#FFFFFF';
                    cmpIntel.style.borderColor = isIntel ? '#93C5FD' : '#E2E8F0';
                  }
                  document.getElementById('proc-subtitle').textContent = (state.proc === 'intel-core-ultra-7' ? 'Intel Core Ultra 7 268V (Series 2) · 48 TOPS NPU · Native x64 Kernel Certified' : 'Snapdragon X Elite (12-core) · 45 TOPS NPU · Up to 22h Battery') + ' · Wi-Fi 7 · Pluton';
                  document.getElementById('finish-label').textContent = state.finish;
                  const hex = colors[state.finish] || '#1D4ED8';
                  document.getElementById('swatch').style.background = hex;
                  const lid = document.getElementById('laptop-lid');
                  if (lid) lid.setAttribute('fill', hex);
                  recalc();
                }
                function toggleW365() {
                  state.w365 = !state.w365;
                  document.getElementById('w365-check').textContent = state.w365 ? '☑' : '☐';
                  if (state.basketMode === 'split-fleet' && Array.isArray(state.splitLines)) {
                    window.applySplitFleet(state.splitLines, state.splitCap, state.splitRationale, state.w365);
                  } else {
                    recalc();
                  }
                }
                function syncWindowBasket(mode, lines, totalQty, disc, hwTotal, w365Mo, budgetCap, rationale) {
                  const basketId = 'MS-BSK-' + totalQty + '-R' + Math.max(1, basketRev);
                  window.__ariaBasket = {
                    basketId,
                    revision: basketRev,
                    mode,
                    staged: state.staged,
                    totalUnits: totalQty,
                    discountPct: disc,
                    hardwareNetUsd: hwTotal,
                    w365MonthlyUsd: w365Mo,
                    firstYearTcvUsd: Math.round((hwTotal + w365Mo * 12) * 100) / 100,
                    budgetCapUsd: budgetCap,
                    capexBufferUsd: typeof budgetCap === 'number' ? Math.round((budgetCap - hwTotal) * 100) / 100 : null,
                    rationale: rationale || null,
                    lines,
                  };
                }
                function recalc() {
                  const qty = Math.max(1, Math.min(5000, parseInt(document.getElementById('fleet-qty').value || '1', 10) || 1));
                  const team = document.getElementById('fleet-team').value || 'Enterprise Fleet';
                  const procDelta = state.proc === 'intel-core-ultra-7' ? 150 : 0;
                  const base = (state.size === '13.8' ? 1499 : 1699) + procDelta + (state.ram === 16 ? 0 : state.ram === 32 ? 400 : 800) + (state.ssd === 512 ? 0 : 300);
                  const disc = qty >= 50 ? 14 : qty >= 25 ? 10 : qty >= 10 ? 5 : 0;
                  const net = Math.round(base * (100 - disc)) / 100;
                  const total = Math.round(net * qty * 100) / 100;
                  const w365Mo = state.w365 ? (qty * 41) : 0;
                  document.getElementById('disc-badge').textContent = disc + '% Volume Tier';
                  document.getElementById('net-unit-label').textContent = 'Net fleet unit (' + disc + '% off)';
                  document.getElementById('cfg-headline').textContent = qty + '× Surface Laptop ' + state.size + '" · ' + (state.proc === 'intel-core-ultra-7' ? 'Core Ultra 7 (S2)' : 'Snapdragon X') + ' · ' + state.ram + 'GB/' + (state.ssd === 1024 ? '1TB' : '512GB');
                  document.getElementById('cfg-team').textContent = 'Wave: ' + team + ' · Intune Zero-Touch Autopilot';
                  document.getElementById('list-unit').textContent = '$' + base.toLocaleString('en-US');
                  document.getElementById('net-unit').textContent = '$' + net.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
                  document.getElementById('w365-line').textContent = '$' + w365Mo.toLocaleString('en-US') + '/mo';
                  const w365Summary = document.getElementById('w365-summary-amt');
                  if (w365Summary) w365Summary.textContent = '$' + w365Mo.toLocaleString('en-US') + '/mo';
                  document.getElementById('hw-total').textContent = '$' + total.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
                  if (state.staged) {
                    document.getElementById('basket-pill-count').textContent = 'Basket (' + qty + ')';
                  }
                  syncWindowBasket('single', [{
                    sku: 'Surface Laptop ' + state.size + '" (' + (state.proc === 'intel-core-ultra-7' ? 'Intel Core Ultra 7 S2' : 'Snapdragon X Elite') + ', ' + state.ram + 'GB/' + (state.ssd === 1024 ? '1TB' : '512GB') + ', ' + state.finish + ')',
                    units: qty,
                    netUnitUsd: net,
                    lineTotalUsd: total,
                  }], qty, disc, total, w365Mo, null, null);
                }
                function stageQuote() {
                  if (state.basketMode === 'split-fleet' && Array.isArray(state.splitLines)) {
                    window.applySplitFleet(state.splitLines, state.splitCap, state.splitRationale, state.w365);
                    return;
                  }
                  basketRev += 1;
                  state.staged = true;
                  const qty = Math.max(1, parseInt(document.getElementById('fleet-qty').value || '25', 10) || 25);
                  recalc();
                  const b = document.getElementById('quote-banner');
                  b.style.display = 'block';
                  b.textContent = '✓ Added to Basket (#' + window.__ariaBasket.basketId + ') · Non-binding draft ready for Copilotforce sync (no card charged).';
                  document.getElementById('stage-enterprise-quote').textContent = '✓ Added to Enterprise Basket (Draft · No Order Placed)';
                  document.getElementById('basket-pill-count').textContent = 'Basket (' + qty + ')';
                }
                window.applySplitFleet = function(lines, budgetCap, rationale, includeW365) {
                  basketRev += 1;
                  state.basketMode = 'split-fleet';
                  state.splitLines = lines;
                  state.splitCap = budgetCap;
                  state.splitRationale = rationale;
                  state.staged = true;
                  if (typeof includeW365 === 'boolean') {
                    state.w365 = includeW365;
                    document.getElementById('w365-check').textContent = state.w365 ? '☑' : '☐';
                  }
                  const totalUnits = lines.reduce((s, l) => s + (l.units || 0), 0);
                  const hwTotal = Math.round(lines.reduce((s, l) => s + (l.lineTotalUsd || 0), 0) * 100) / 100;
                  const disc = totalUnits >= 50 ? 14 : totalUnits >= 25 ? 10 : totalUnits >= 10 ? 5 : 0;
                  const w365Mo = state.w365 ? totalUnits * 41 : 0;
                  document.getElementById('fleet-qty').value = String(totalUnits);
                  document.getElementById('single-line-breakdown').style.display = 'none';
                  document.getElementById('w365-line').textContent = '$' + w365Mo.toLocaleString('en-US') + '/mo';
                  const w365Summary = document.getElementById('w365-summary-amt');
                  if (w365Summary) w365Summary.textContent = '$' + w365Mo.toLocaleString('en-US') + '/mo';
                  const splitEl = document.getElementById('split-fleet-breakdown');
                  splitEl.style.display = 'flex';
                  splitEl.replaceChildren();
                  lines.forEach((ln, idx) => {
                    const row = document.createElement('div');
                    row.style.cssText = 'display:flex;justify-content:space-between;align-items:center;padding:5px 7px;background:#18181B;border-radius:5px;border-left:2.5px solid ' + (idx === 0 ? '#E52521' : '#FAFAFA') + ';';
                    const left = document.createElement('div');
                    const title = document.createElement('div');
                    title.style.cssText = 'font-weight:700;color:#FAFAFA;font-size:11.5px;';
                    title.textContent = ln.units + '× ' + ln.label;
                    const sub = document.createElement('div');
                    sub.style.cssText = 'color:#A1A1AA;font-size:10px;';
                    sub.textContent = ln.roleNote || '';
                    left.appendChild(title);
                    left.appendChild(sub);
                    const right = document.createElement('div');
                    right.style.cssText = 'font-weight:800;color:#FAFAFA;font-variant-numeric:tabular-nums;font-size:12px;';
                    right.textContent = '$' + Number(ln.lineTotalUsd).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
                    row.appendChild(left);
                    row.appendChild(right);
                    splitEl.appendChild(row);
                  });
                  document.getElementById('disc-badge').textContent = disc + '% Split-Fleet Tier';
                  document.getElementById('cfg-headline').textContent = totalUnits + '× Autonomous 2-SKU Split Fleet (x64 + ARM64)';
                  document.getElementById('cfg-team').textContent = rationale || 'CFO Capex + InfoSec x64 Kernel Compliant';
                  document.getElementById('hw-total').textContent = '$' + hwTotal.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
                  const bufEl = document.getElementById('capex-buffer-pill');
                  if (typeof budgetCap === 'number' && budgetCap > 0) {
                    const diff = Math.round((budgetCap - hwTotal) * 100) / 100;
                    bufEl.style.display = 'block';
                    bufEl.textContent = diff >= 0
                      ? ('$' + diff.toLocaleString('en-US', { minimumFractionDigits: 2 }) + ' UNDER $' + budgetCap.toLocaleString('en-US') + ' CAP')
                      : ('$' + Math.abs(diff).toLocaleString('en-US', { minimumFractionDigits: 2 }) + ' OVER CAP');
                  }
                  syncWindowBasket('split-fleet', lines, totalUnits, disc, hwTotal, w365Mo, budgetCap, rationale);
                  const b = document.getElementById('quote-banner');
                  b.style.display = 'block';
                  b.textContent = '✓ Rebuilt Split Basket (#' + window.__ariaBasket.basketId + ') · Ready for Copilotforce Opportunity + Quote sync.';
                  document.getElementById('stage-enterprise-quote').textContent = '✓ 2-SKU Split Basket Staged (Draft · No Order Placed)';
                  document.getElementById('basket-pill-count').textContent = 'Basket (' + totalUnits + ')';
                };
                recalc();
              </script>
            </body></html>
            """;
    }

    private static string BuildShowcaseHtml(string layout, string filter, int step)
    {
        (string name, string summary, (string Title, string Kind, string Price, string Tag)[] items) = layout switch
        {
            "classic" => ("Classic Operations Intranet", "Dense list-first workplace with structured governance libraries", new[]
            {
                ("Regional Policy Register", "Governance", "Included", "Compliance"),
                ("Field Service Runbook", "Operations", "Included", "Handbook"),
                ("Quarterly Rollout Schedule", "PMO", "Add-on", "Timeline"),
                ("Vendor SOW Template v4", "Legal", "Included", "Contract"),
            }),
            "compact" => ("Compact Dealership & Branch Hub", "Multi-lot inventory, lead routing, and frontline quick-actions", new[]
            {
                ("40-Lot Core Hub Package", "Platform", "$1,750/mo", "Base plan"),
                ("Multi-Lot Lead Routing Feed", "CRM Sync", "$350/mo", "Second lot"),
                ("SUV & EV Inventory Syndication", "Catalog", "Included", "Inventory"),
                ("Privacy & Consent Banner Pack", "Security", "Included", "SSL + Compliance"),
            }),
            _ => ("Modern Communication Portal", "Editorial storytelling, leadership broadcasts, and guided onboarding", new[]
            {
                ("Executive Townhall Broadcast Hub", "Communications", "Included", "Hero story"),
                ("Northwind Brand & Design System", "Brand", "Included", "Starter kit"),
                ("New Hire Day-1 Launchpad", "People", "Included", "Onboarding"),
                ("AI Copilot Adoption Playbook", "Enablement", "Included", "Pilot guide"),
            }),
        };

        string q = filter.Trim().ToLowerInvariant();
        var matching = items.Where(i => string.IsNullOrEmpty(q) ||
            $"{i.Title} {i.Kind} {i.Tag} {i.Price}".ToLowerInvariant().Contains(q, StringComparison.Ordinal)).ToArray();

        StringBuilder cards = new();
        foreach (var item in matching)
        {
            cards.Append($"""
                <div class="catalog-card" style="background:#FFFFFF;border:1px solid #E2E8F0;border-radius:14px;padding:16px;display:flex;flex-direction:column;justify-content:space-between;">
                  <div>
                    <div style="display:flex;justify-content:space-between;font-size:12px;font-weight:700;color:#4F46E5;text-transform:uppercase;margin-bottom:6px;">
                      <span>{Esc(item.Kind)}</span><span>{Esc(item.Tag)}</span>
                    </div>
                    <div style="font-size:17px;font-weight:700;color:#0F172A;margin-bottom:8px;">{Esc(item.Title)}</div>
                  </div>
                  <div style="display:flex;justify-content:space-between;align-items:center;padding-top:10px;border-top:1px solid #F1F5F9;">
                    <span style="font-size:14px;font-weight:700;color:#0F172A;">{Esc(item.Price)}</span>
                    <span style="font-size:12px;color:#64748B;">Illustrative demo item</span>
                  </div>
                </div>
                """);
        }

        if (matching.Length == 0)
        {
            cards.Append("<div style='grid-column:1/-1;padding:24px;background:#FFFBEB;border:1px solid #FDE68A;border-radius:12px;color:#92400E;font-weight:600;'>No items match that filter. Ask Aria to clear or refine the search.</div>");
        }

        string OptionCard(string id, string label, string desc)
        {
            bool sel = layout == id;
            string border = sel ? "2.5px solid #4F46E5" : "1px solid #CBD5E1";
            string badge = sel ? "<span style='background:#4F46E5;color:#FFF;padding:3px 10px;border-radius:999px;font-size:11px;font-weight:700;'>Selected</span>" : "";
            return $"""
                <button id="opt-{id}" data-layout="{id}" onclick="window.location.hash='#{id}'" style="text-align:left;background:{(sel ? "#EEF2FF" : "#FFFFFF")};border:{border};border-radius:14px;padding:18px;cursor:pointer;">
                  <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;">
                    <strong style="font-size:18px;color:#0F172A;">{Esc(label)}</strong>{badge}
                  </div>
                  <p style="margin:0;font-size:14px;color:#475569;line-height:1.4;">{Esc(desc)}</p>
                </button>
                """;
        }

        return $$"""
            <!doctype html>
            <html lang="en"><head><meta charset="utf-8"><title>Aria Interactive Showcase</title></head>
            <body style="margin:0;width:1280px;height:720px;overflow:hidden;background:#F8FAFC;color:#0F172A;font-family:'Segoe UI',system-ui,sans-serif;padding:24px 36px;box-sizing:border-box;">
              <div style="background:#FFFFFF;border:1px solid #E2E8F0;border-radius:18px;height:100%;display:flex;flex-direction:column;overflow:hidden;box-shadow:0 8px 24px rgba(15,23,42,0.06);">
                <div style="background:#0F172A;color:#F8FAFC;padding:12px 22px;display:flex;justify-content:space-between;align-items:center;font-size:13px;">
                  <div style="display:flex;gap:8px;align-items:center;">
                    <span style="width:10px;height:10px;border-radius:999px;background:#EF4444;display:inline-block;"></span>
                    <span style="width:10px;height:10px;border-radius:999px;background:#F59E0B;display:inline-block;"></span>
                    <span style="width:10px;height:10px;border-radius:999px;background:#10B981;display:inline-block;"></span>
                    <span style="margin-left:12px;color:#CBD5E1;font-weight:600;">https://demo.northwind.cloud/aria-guided-studio</span>
                  </div>
                  <span style="background:#312E81;color:#E0E7FF;padding:4px 12px;border-radius:999px;font-weight:600;">Aria Shared Screen · Step {{step}} of 4</span>
                </div>
                <div style="display:flex;gap:24px;padding:14px 28px;border-bottom:1px solid #E2E8F0;background:#F1F5F9;font-size:13px;font-weight:700;">
                  <span style="color:{{(step == 1 ? "#4F46E5" : "#64748B")}};">① Scope &amp; Pricing</span>
                  <span style="color:{{(step == 2 ? "#4F46E5" : "#64748B")}};">② Pick Your Look &amp; Feel</span>
                  <span style="color:{{(step == 3 ? "#4F46E5" : "#64748B")}};">③ Explore Live Hub</span>
                  <span style="color:{{(step == 4 ? "#4F46E5" : "#64748B")}};">④ Governance &amp; Next Actions</span>
                </div>
                <div style="padding:22px 28px;flex:1;display:flex;flex-direction:column;gap:18px;overflow:hidden;">
                  <div>
                    <div style="font-size:12px;font-weight:700;letter-spacing:0.1em;color:#4F46E5;text-transform:uppercase;">{{Esc(name)}}</div>
                    <h1 style="margin:4px 0 6px 0;font-size:28px;font-weight:800;">{{(step == 2 ? "Pick your look and feel" : step == 1 ? "Transparent pilot scope &amp; value blueprint" : step == 3 ? "Interactive catalog &amp; knowledge hub" : "Pilot ownership, security &amp; launch readiness")}}</h1>
                    <p style="margin:0;color:#475569;font-size:15px;">{{Esc(summary)}}</p>
                  </div>
                  <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:14px;">
                    {{OptionCard("classic", "Classic", "Structured lists, compliance registers, and dense navigation.")}}
                    {{OptionCard("communication", "Modern Communication", "Hero storytelling, broadcasts, and employee onboarding.")}}
                    {{OptionCard("compact", "Compact Hub", "Multi-branch inventory, pricing cards, and lead routing.")}}
                  </div>
                  <div style="display:flex;gap:12px;align-items:center;">
                    <input id="catalog-filter" value="{{Esc(filter)}}" placeholder="Filter modules, documents, or packages..." style="flex:1;padding:10px 14px;border-radius:10px;border:1px solid #CBD5E1;font-size:14px;" />
                    <button id="preview-btn" style="background:#4F46E5;color:#FFFFFF;border:none;border-radius:10px;padding:10px 18px;font-size:14px;font-weight:700;">Preview active selection ({{matching.Length}})</button>
                  </div>
                  <div style="display:grid;grid-template-columns:repeat(2,1fr);gap:12px;overflow:hidden;">
                    {{cards}}
                  </div>
                </div>
              </div>
            </body></html>
            """;
    }

    public static List<DeckSlideModel> BuildDefaultDeck() =>
    [
        new(
            "Slide 1",
            "EXECUTIVE BRIEFING · DIGITAL WORKPLACE & COPILOTFORCE",
            "Every customer meeting deserves an AI teammate that demonstrates, listens, and follows through.",
            "< 3s",
            "Real-time voice & lip-synced avatar response target",
            [
                "Joins Microsoft Teams natively via calendar invite as named participant Aria.",
                "Broadcasts an isolated 1280x720 demonstration desktop + live D-ID presenter PiP — zero manual screen-share workarounds.",
                "Captures speaker-attributed decisions, owners, dates, and open risks in real time."
            ],
            "Turn passive slideware into an interactive product conversation.",
            "Welcome everyone. Today I will walk you through how Aria joins your sales and workplace discovery calls, demonstrates live options on screen, answers grounded questions with citations, and packages reviewed next steps."),
        new(
            "Slide 2",
            "ARCHITECTURE · HD PIP PRESENTER COMPOSITOR",
            "Keep Aria's speaking avatar visible alongside her live demonstration desktop.",
            "720p HD",
            "1280x720 @ 15 fps desktop + D-ID V4 Expressive PiP presenter broadcast",
            [
                "Conversational mode streams Aria's full-frame lip-synced expressive avatar.",
                "Presentation mode composites the Computer Use desktop with a live speaking D-ID PiP overlay.",
                "Organiser retains instant mute, pause, stop-share, and remove controls at all times."
            ],
            "Presence in the tile, proof on the stage.",
            "Notice how I stay visible in my video tile while sharing my screen separately. At any moment you can interrupt me mid-slide, mute me, or ask me to switch into a live product walkthrough."),
        new(
            "Slide 3",
            "GUIDED DISCOVERY · THREE TAILORED PORTAL ARCHETYPES",
            "Let stakeholders choose the experience they want to see live in the room.",
            "3 Options",
            "Classic Intranet, Modern Communication, or Compact Branch Hub",
            [
                "Classic: compliance-first document libraries and dense operational lists.",
                "Modern Communication: broadcast news, onboarding journeys, and leadership storytelling.",
                "Compact Hub: multi-location catalog filtering, pricing tiers, and lead routing."
            ],
            "Don't guess what the buyer values — let them steer the screen.",
            "Rather than forcing one static demo path, I ask the room which layout fits best and use Computer Use to drive that exact option live on screen."),
        new(
            "Slide 4",
            "SWARM REBUILD · PARALLEL PROTOTYPE GENERATION",
            "Compile a tailored, customer-safe working prototype while the conversation is still warm.",
            "~5.5s",
            "Observed 3-worker parallel Azure AI prototype build & validation",
            [
                "Experience Design, Content Studio, and Adoption Plan workers run concurrently.",
                "Deterministic compiler outputs sandboxed HTML plus a Markdown companion.",
                "Remains private to the operator until explicitly approved for the audience screen."
            ],
            "Show the art of the possible in five seconds, governed by human review.",
            "When a customer describes their specific scenario, three parallel Azure AI workers draft design, content, and adoption sections into a working prototype in roughly five and a half seconds."),
        new(
            "Slide 5",
            "GOVERNANCE · GROUNDED Q&A, GUEST ISOLATION & CRM",
            "Enterprise boundaries stay enforced even when external customers join the call.",
            "100%",
            "Source-cited answers with automatic external-guest data isolation",
            [
                "Grounded Q&A cites exact slide or document sources and declines when unsure.",
                "External-participant detection automatically withholds internal Work IQ lookups.",
                "Post-meeting summary, Q&A log, Word .docx pack, and Outlook actions ship in under 10 minutes."
            ],
            "Speed wins the demo; governance wins the security review.",
            "Every answer I give during Q&A cites the supplied deck or approved materials, and if something is not in the pack I say so plainly instead of guessing."),
    ];

    private async Task TearDownCoreAsync()
    {
        _initialized = false;
        try
        {
            if (_cdp is not null)
            {
                try
                {
                    if (_cdp.State == WebSocketState.Open)
                    {
                        using CancellationTokenSource closeCts = new(TimeSpan.FromSeconds(2));
                        await _cdp.CloseAsync(WebSocketCloseStatus.NormalClosure, "Closing", closeCts.Token).ConfigureAwait(false);
                    }
                }
                catch
                {
                    try { _cdp.Abort(); } catch { }
                }

                _cdp.Dispose();
                _cdp = null;
            }
        }
        finally
        {
            if (_edgeProcess is not null)
            {
                try
                {
                    if (!_edgeProcess.HasExited)
                    {
                        _edgeProcess.Kill(entireProcessTree: true);
                    }
                }
                catch { }

                _edgeProcess.Dispose();
                _edgeProcess = null;
            }

            if (!string.IsNullOrEmpty(_profileDir) && Directory.Exists(_profileDir))
            {
                try { Directory.Delete(_profileDir, recursive: true); } catch { }
                _profileDir = null;
            }
        }
    }

    private async Task SendCommandFireAndForgetAsync(string method, JsonObject parameters)
    {
        try
        {
            await SendCommandAsync(method, parameters, _cts.Token).ConfigureAwait(false);
        }
        catch { }
    }

    private static bool IsAllowedTopLevelMicrosoftHost(string host)
    {
        if (string.IsNullOrWhiteSpace(host)) return false;
        string h = host.Trim().TrimEnd('.').ToLowerInvariant();
        return h == "microsoft.com" || h.EndsWith(".microsoft.com", StringComparison.Ordinal);
    }

    private static readonly string[] AllowedBrowseDomainSuffixes =
    [
        "microsoft.com",
        "s-microsoft.com",
        "msftauth.net",
        "gfx.ms",
        "akamaihd.net",
        "azureedge.net",
        "onestore.ms",
        "msecnd.net",
        "bing.com",
        "clarity.ms",
    ];

    private static bool IsAllowedPublicBrowseHost(string host)
    {
        if (string.IsNullOrWhiteSpace(host)) return false;
        string h = host.Trim().TrimEnd('.').ToLowerInvariant();
        if (h is "localhost" or "127.0.0.1" or "::1" or "169.254.169.254") return false;
        return AllowedBrowseDomainSuffixes.Any(suffix => h == suffix || h.EndsWith("." + suffix, StringComparison.Ordinal));
    }

    private async Task HandleInterceptedRequestAsync(string requestId, string reqUrl, string? frameId)
    {
        try
        {
            string? mainFrame = _mainFrameId;
            bool isMainFrame = string.IsNullOrEmpty(frameId) ||
                               string.IsNullOrEmpty(mainFrame) ||
                               string.Equals(frameId, mainFrame, StringComparison.Ordinal);

            bool allow = reqUrl.StartsWith("data:", StringComparison.OrdinalIgnoreCase) ||
                         reqUrl.StartsWith("blob:", StringComparison.OrdinalIgnoreCase) ||
                         reqUrl.Equals("about:blank", StringComparison.OrdinalIgnoreCase) ||
                         (Uri.TryCreate(reqUrl, UriKind.Absolute, out Uri? u) &&
                          u.Scheme == Uri.UriSchemeHttps &&
                          string.IsNullOrEmpty(u.UserInfo) &&
                          (isMainFrame
                              ? IsAllowedTopLevelMicrosoftHost(u.DnsSafeHost)
                              : IsAllowedPublicBrowseHost(u.DnsSafeHost)));

            if (allow)
            {
                await SendCommandAsync("Fetch.continueRequest", new JsonObject { ["requestId"] = requestId }, _cts.Token).ConfigureAwait(false);
            }
            else
            {
                await SendCommandAsync("Fetch.failRequest", new JsonObject
                {
                    ["requestId"] = requestId,
                    ["errorReason"] = "BlockedByClient",
                }, _cts.Token).ConfigureAwait(false);
            }
        }
        catch { }
    }

    public async ValueTask DisposeAsync()
    {
        if (Interlocked.CompareExchange(ref _disposed, 1, 0) != 0)
        {
            return;
        }

        await _cts.CancelAsync().ConfigureAwait(false);
        await _gate.WaitAsync().ConfigureAwait(false);
        try
        {
            await TearDownCoreAsync().ConfigureAwait(false);
        }
        finally
        {
            _gate.Release();
        }

        if (_readerLoop is not null)
        {
            try { await _readerLoop.ConfigureAwait(false); } catch { }
        }

        _wsSendGate.Dispose();
        _gate.Dispose();
        _cts.Dispose();
    }
}

public sealed record DeckSlideModel(
    string SourceId,
    string Eyebrow,
    string Headline,
    string HeroStat,
    string HeroLabel,
    string[] Bullets,
    string PowerPhrase,
    string? SpeakerNotes = null);

public sealed record DesktopFrameState(byte[]? JpegBytes, bool OrgSensitive);

public sealed record CapturedStageSnapshot(
    string Id,
    string Label,
    string Mode,
    DateTimeOffset CapturedAt,
    byte[] JpegBytes,
    bool OrgSensitive = false);
