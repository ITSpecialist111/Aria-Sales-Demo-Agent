using System.Collections.Concurrent;
using System.Diagnostics;
using System.Net;
using System.Net.Http.Headers;
using System.Net.Sockets;
using System.Net.WebSockets;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;

namespace RtBot.Media;

/// <summary>
/// Joins a Microsoft Teams meeting via Azure Communication Services Web Calling SDK inside a dedicated
/// headless Microsoft Edge secure-context loopback host (<c>http://localhost:&lt;port&gt;/</c>) so Aria can
/// broadcast a true, separate 1280x720 native MS Teams screen share (<c>call.startScreenSharing(LocalVideoStream)</c>)
/// while keeping <c>MainVideoSocket</c> 100% dedicated to her native Teams participant camera avatar.
/// </summary>
public sealed class AcsScreenShareBridge : IAsyncDisposable
{
    public const string DefaultBundlePath = @"C:\rtbot\state\acs-calling-bundle.js";
    public static readonly SemaphoreSlim BundleIoGate = new(1, 1);

    private static readonly string[] CandidateEdgePaths =
    [
        @"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
        @"C:\Program Files\Microsoft\Edge\Application\msedge.exe",
    ];

    private readonly string _callId;
    private readonly string? _initialJoinUrl;
    private readonly IHttpClientFactory _httpFactory;
    private readonly Func<(byte[]? Jpeg, bool WithheldForRestriction)> _frameProvider;
    private readonly Action<string> _onIdentityMinted;
    private readonly ILogger _logger;
    private readonly SemaphoreSlim _gate = new(1, 1);
    private readonly SemaphoreSlim _wsSendGate = new(1, 1);
    private readonly ConcurrentDictionary<int, TaskCompletionSource<JsonNode?>> _pending = new();
    private readonly CancellationTokenSource _cts = new();

    private TcpListener? _httpListener;
    private Task? _httpAcceptLoop;
    private Process? _edgeProcess;
    private ClientWebSocket? _cdp;
    private Task? _cdpReaderLoop;
    private Task? _framePumpLoop;
    private string? _profileDir;
    private string? _acsIdentityId;
    private byte[]? _cachedBundleBytes;
    private byte[]? _lastSentJpeg;
    private volatile bool _clearedForRestriction;
    private readonly object _intentGate = new();
    private long _restrictionEpoch;
    private long _shareOpGeneration;
    private long _stopGeneration;
    private int _activeOrWaitingStarts;
    private bool _desiredSharing;
    private volatile bool _agentWarm;
    private volatile bool _presenting;
    private volatile bool _connectingOrPresenting;
    private volatile bool _fallbackToPip;
    private long _framesRendered;
    private int _nextCdpId;
    private int _disposed;

    private long BeginStartIntent()
    {
        lock (_intentGate)
        {
            _desiredSharing = true;
            _activeOrWaitingStarts++;
            return _stopGeneration;
        }
    }

    private void EndStartIntent(bool cancelledBeforePresenting, long expectedStopGen)
    {
        lock (_intentGate)
        {
            if (_activeOrWaitingStarts > 0)
            {
                _activeOrWaitingStarts--;
            }

            if (cancelledBeforePresenting &&
                _activeOrWaitingStarts == 0 &&
                !_presenting &&
                _stopGeneration == expectedStopGen)
            {
                _desiredSharing = false;
                _connectingOrPresenting = false;
            }
        }
    }

    private long PublishStopIntent()
    {
        lock (_intentGate)
        {
            _stopGeneration++;
            _desiredSharing = false;
            return _stopGeneration;
        }
    }

    private (long StopGen, bool Desired) ReadShareIntent()
    {
        lock (_intentGate)
        {
            return (_stopGeneration, _desiredSharing);
        }
    }

    public AcsScreenShareBridge(
        string callId,
        string? initialJoinUrl,
        IHttpClientFactory httpFactory,
        Func<(byte[]? Jpeg, bool WithheldForRestriction)> frameProvider,
        Action<string> onIdentityMinted,
        ILogger logger)
    {
        _callId = callId;
        _initialJoinUrl = initialJoinUrl;
        _httpFactory = httpFactory;
        _frameProvider = frameProvider;
        _onIdentityMinted = onIdentityMinted;
        _logger = logger;
    }

    public bool IsAgentWarm => _agentWarm;
    public bool IsPresenting => _presenting;
    public bool IsConnectingOrPresenting => _connectingOrPresenting;
    public bool FallbackToPipRequired => _fallbackToPip;
    public long FramesRendered => Interlocked.Read(ref _framesRendered);
    public string? AcsIdentityId => _acsIdentityId;

    public static bool IsBundleInstalled() =>
        File.Exists(DefaultBundlePath) && new FileInfo(DefaultBundlePath).Length > 100_000;

    public async Task WarmUpAsync(CancellationToken cancellationToken)
    {
        if (string.IsNullOrWhiteSpace(_initialJoinUrl) || !IsBundleInstalled())
        {
            return;
        }

        await _gate.WaitAsync(cancellationToken).ConfigureAwait(false);
        try
        {
            if (Volatile.Read(ref _disposed) != 0)
            {
                return;
            }

            await EnsureWarmCoreAsync(cancellationToken).ConfigureAwait(false);
        }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            _logger.LogWarning(ex, "ACS screen-share warm-up skipped for call {CallId}.", _callId);
        }
        finally
        {
            _gate.Release();
        }
    }

    public async Task<bool> StartSharingAsync(string? joinUrlOverride, CancellationToken cancellationToken)
    {
        string? joinUrl = !string.IsNullOrWhiteSpace(joinUrlOverride) ? joinUrlOverride : _initialJoinUrl;
        if (string.IsNullOrWhiteSpace(joinUrl) || !IsBundleInstalled())
        {
            _fallbackToPip = true;
            return false;
        }

        long startEpoch = Interlocked.Read(ref _restrictionEpoch);
        long myStopGen = BeginStartIntent();
        long myOp = 0;
        bool gateAcquired = false;
        bool cancelledCaller = false;
        try
        {
            await _gate.WaitAsync(cancellationToken).ConfigureAwait(false);
            gateAcquired = true;
            ObjectDisposedException.ThrowIf(Volatile.Read(ref _disposed) != 0, this);
            var currentIntent = ReadShareIntent();
            if (currentIntent.StopGen != myStopGen || !currentIntent.Desired)
            {
                return false;
            }

            if (_presenting && _cdp is { State: WebSocketState.Open } && IsProcessAlive(_edgeProcess))
            {
                return true;
            }

            myOp = Interlocked.Increment(ref _shareOpGeneration);
            _connectingOrPresenting = true;

            bool IsStoppedByCaller()
            {
                var snap = ReadShareIntent();
                return snap.StopGen != myStopGen || !snap.Desired;
            }
            bool IsActivelyWithheld() => _frameProvider().WithheldForRestriction;
            bool IsStaleEpoch() => Interlocked.Read(ref _restrictionEpoch) != startEpoch;

            async Task<bool> CheckAbortedAsync()
            {
                if (IsActivelyWithheld())
                {
                    await RevokeForRestrictionAsync().ConfigureAwait(false);
                    return true;
                }

                if (IsStoppedByCaller() || IsStaleEpoch())
                {
                    _presenting = false;
                    _connectingOrPresenting = false;
                    await StopSharingCoreAsync(hangUpCall: true, CancellationToken.None).ConfigureAwait(false);
                    return true;
                }

                return false;
            }

            if (await CheckAbortedAsync().ConfigureAwait(false))
            {
                return false;
            }

            await EnsureWarmCoreAsync(cancellationToken).ConfigureAwait(false);

            var (initialJpeg, withheld) = _frameProvider();
            if (withheld)
            {
                await RevokeForRestrictionAsync().ConfigureAwait(false);
                return false;
            }

            if (await CheckAbortedAsync().ConfigureAwait(false))
            {
                return false;
            }

            if (initialJpeg is { Length: > 0 })
            {
                await PushStageJpegCoreAsync(initialJpeg, startEpoch, awaitCompletion: true, cancellationToken).ConfigureAwait(false);
            }

            if (await CheckAbortedAsync().ConfigureAwait(false))
            {
                return false;
            }

            string urlJs = JsonSerializer.Serialize(joinUrl);
            JsonNode? eval = await SendCdpCommandAsync("Runtime.evaluate", new JsonObject
            {
                ["expression"] = $"window.__ariaStartPresenting({urlJs}, {startEpoch})",
                ["awaitPromise"] = true,
                ["returnByValue"] = true,
            }, cancellationToken, timeoutSeconds: 32).ConfigureAwait(false);

            if (await CheckAbortedAsync().ConfigureAwait(false))
            {
                return false;
            }

            JsonNode? val = eval?["result"]?["value"];
            bool ok = val?["ok"]?.GetValue<bool>() == true && val?["sharing"]?.GetValue<bool>() == true;
            string role = val?["role"]?.GetValue<string>() ?? "Unknown";
            string? err = val?["error"]?.GetValue<string>();

            if (ok)
            {
                _presenting = true;
                _fallbackToPip = false;
                _connectingOrPresenting = true;
                _logger.LogInformation(
                    "ACS native MS Teams screen share active for call {CallId} (acsId={AcsId}, role={Role}).",
                    _callId,
                    _acsIdentityId,
                    role);
                return true;
            }

            _presenting = false;
            _connectingOrPresenting = false;
            await StopSharingCoreAsync(hangUpCall: true, CancellationToken.None).ConfigureAwait(false);
            if (!IsStoppedByCaller() && !IsActivelyWithheld() && !IsStaleEpoch())
            {
                _fallbackToPip = true;
            }

            _logger.LogWarning(
                "ACS native screen share could not start for call {CallId} (role={Role}, error={Error}); fallbackToPip={Fallback}.",
                _callId,
                role,
                err ?? "unknown",
                _fallbackToPip);
            return false;
        }
        catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
        {
            cancelledCaller = true;
            if (gateAcquired && myOp != 0 && Interlocked.Read(ref _shareOpGeneration) == myOp)
            {
                _presenting = false;
                _connectingOrPresenting = false;
                await StopSharingCoreAsync(hangUpCall: true, CancellationToken.None).ConfigureAwait(false);
            }

            throw;
        }
        catch (Exception ex)
        {
            if (gateAcquired && myOp != 0 && Interlocked.Read(ref _shareOpGeneration) == myOp)
            {
                _presenting = false;
                _connectingOrPresenting = false;
                await StopSharingCoreAsync(hangUpCall: true, CancellationToken.None).ConfigureAwait(false);
                if (ReadShareIntent().StopGen == myStopGen && !_frameProvider().WithheldForRestriction && Interlocked.Read(ref _restrictionEpoch) == startEpoch)
                {
                    _fallbackToPip = true;
                }
            }

            _logger.LogWarning(ex, "ACS native screen share failed for call {CallId}; fallbackToPip={Fallback}.", _callId, _fallbackToPip);
            return false;
        }
        finally
        {
            EndStartIntent(cancelledBeforePresenting: cancelledCaller, expectedStopGen: myStopGen);
            if (gateAcquired)
            {
                _gate.Release();
            }
        }
    }

    private void AdvanceRestrictionEpochToAtLeast(long floor)
    {
        while (true)
        {
            long current = Interlocked.Read(ref _restrictionEpoch);
            if (current >= floor || Interlocked.CompareExchange(ref _restrictionEpoch, floor, current) == current)
            {
                return;
            }
        }
    }

    public async Task RevokeForRestrictionAsync()
    {
        PublishStopIntent();
        Interlocked.Increment(ref _shareOpGeneration);
        long nextEpoch = Interlocked.Increment(ref _restrictionEpoch);
        _presenting = false;
        _connectingOrPresenting = false;
        _lastSentJpeg = null;

        if (_cdp is { State: WebSocketState.Open })
        {
            try
            {
                using CancellationTokenSource quick = new(TimeSpan.FromSeconds(3));
                JsonNode? rev = await SendCdpCommandAsync("Runtime.evaluate", new JsonObject
                {
                    ["expression"] = $"window.__ariaEmergencyRevokeForRestriction && window.__ariaEmergencyRevokeForRestriction({nextEpoch})",
                    ["awaitPromise"] = true,
                    ["returnByValue"] = true,
                }, quick.Token, timeoutSeconds: 3).ConfigureAwait(false);
                if (rev?["result"]?["value"]?["ok"]?.GetValue<bool>() == true)
                {
                    if (rev["result"]?["value"]?["revokeEpoch"]?.GetValue<long>() is long jsEpoch)
                    {
                        AdvanceRestrictionEpochToAtLeast(jsEpoch);
                    }

                    _clearedForRestriction = true;
                    return;
                }
            }
            catch { }
        }

        // Fail-closed: if out-of-band canvas clear + call hangup could not be confirmed promptly, kill the presenter process immediately.
        _clearedForRestriction = false;
        if (_edgeProcess is { HasExited: false })
        {
            try { _edgeProcess.Kill(entireProcessTree: true); } catch { }
            _agentWarm = false;
            _clearedForRestriction = true;
        }
    }

    public async Task StopSharingAsync(CancellationToken cancellationToken)
    {
        _ = cancellationToken; // Once stop is requested, always complete bounded teardown independently of caller cancellation!
        long stopGen = PublishStopIntent();
        Interlocked.Increment(ref _shareOpGeneration);
        _presenting = false;
        _connectingOrPresenting = false;
        _fallbackToPip = false;
        _lastSentJpeg = null;

        using CancellationTokenSource stopTimeout = new(TimeSpan.FromSeconds(12));
        bool acquired = false;
        try
        {
            await _gate.WaitAsync(stopTimeout.Token).ConfigureAwait(false);
            acquired = true;
            var currentIntent = ReadShareIntent();
            if (!currentIntent.Desired || currentIntent.StopGen == stopGen)
            {
                await StopSharingCoreAsync(hangUpCall: true, stopTimeout.Token).ConfigureAwait(false);
            }
        }
        catch
        {
            var currentIntent = ReadShareIntent();
            if (!currentIntent.Desired || currentIntent.StopGen == stopGen)
            {
                await TeardownBrowserCoreAsync().ConfigureAwait(false);
            }
        }
        finally
        {
            if (acquired)
            {
                _gate.Release();
            }
        }
    }

    private async Task StopSharingCoreAsync(bool hangUpCall, CancellationToken cancellationToken)
    {
        _presenting = false;
        _connectingOrPresenting = false;
        _lastSentJpeg = null;
        bool confirmedStopped = false;
        if (_cdp is { State: WebSocketState.Open })
        {
            try
            {
                string boolJs = hangUpCall ? "true" : "false";
                JsonNode? stopEval = await SendCdpCommandAsync("Runtime.evaluate", new JsonObject
                {
                    ["expression"] = $"window.__ariaStopPresenting && window.__ariaStopPresenting({boolJs})",
                    ["awaitPromise"] = true,
                    ["returnByValue"] = true,
                }, cancellationToken, timeoutSeconds: 8).ConfigureAwait(false);
                confirmedStopped = stopEval?["result"]?["value"]?["ok"]?.GetValue<bool>() == true;
            }
            catch { }
        }

        if (!confirmedStopped && (_cdp is not null || _edgeProcess is not null))
        {
            await TeardownBrowserCoreAsync().ConfigureAwait(false);
        }
    }

    private static async Task<byte[]> ReadBundleBytesSafeAsync(CancellationToken cancellationToken)
    {
        for (int attempt = 0; attempt < 4; attempt++)
        {
            await BundleIoGate.WaitAsync(cancellationToken).ConfigureAwait(false);
            try
            {
                if (!File.Exists(DefaultBundlePath))
                {
                    throw new FileNotFoundException("ACS calling bundle is missing.", DefaultBundlePath);
                }

                await using FileStream fs = new(
                    DefaultBundlePath,
                    FileMode.Open,
                    FileAccess.Read,
                    FileShare.ReadWrite | FileShare.Delete,
                    65536,
                    useAsync: true);
                byte[] buffer = new byte[fs.Length];
                int offset = 0;
                while (offset < buffer.Length)
                {
                    int read = await fs.ReadAsync(buffer.AsMemory(offset, buffer.Length - offset), cancellationToken).ConfigureAwait(false);
                    if (read == 0) break;
                    offset += read;
                }

                return offset == buffer.Length ? buffer : buffer[..offset];
            }
            catch (IOException) when (attempt < 3)
            {
            }
            finally
            {
                BundleIoGate.Release();
            }

            await Task.Delay(80, cancellationToken).ConfigureAwait(false);
        }

        throw new IOException("Unable to read ACS calling bundle after retries.");
    }

    private static bool IsProcessAlive(Process? process)
    {
        if (process is null)
        {
            return false;
        }

        try
        {
            return !process.HasExited;
        }
        catch
        {
            return false;
        }
    }

    private async Task EnsureWarmCoreAsync(CancellationToken cancellationToken)
    {
        if (_agentWarm && _cdp is { State: WebSocketState.Open } && IsProcessAlive(_edgeProcess))
        {
            return;
        }

        await TeardownBrowserCoreAsync().ConfigureAwait(false);

        try
        {
            _cachedBundleBytes ??= await ReadBundleBytesSafeAsync(cancellationToken).ConfigureAwait(false);

            (string acsId, string acsToken) = await MintAcsIdentityAndTokenAsync(cancellationToken).ConfigureAwait(false);
            _acsIdentityId = acsId;
            // Register Aria's owned ACS identity BEFORE any join attempt so CallHandler recognizes it immediately.
            _onIdentityMinted(acsId);

            _httpListener = new TcpListener(IPAddress.Loopback, 0);
            _httpListener.Start();
            int httpPort = ((IPEndPoint)_httpListener.LocalEndpoint).Port;
            _httpAcceptLoop = Task.Run(() => RunLoopbackHttpServerAsync(_httpListener, _cts.Token), CancellationToken.None);

            string edgePath = CandidateEdgePaths.FirstOrDefault(File.Exists)
                ?? throw new FileNotFoundException("Microsoft Edge executable was not found on this host.");
            int cdpPort = ReserveLoopbackPort();
            _profileDir = Path.Combine(Path.GetTempPath(), $"aria-acs-stage-{Guid.NewGuid():N}");
            Directory.CreateDirectory(_profileDir);

            ProcessStartInfo psi = new()
            {
                FileName = edgePath,
                Arguments = $"--headless=new --allow-run-as-system --no-sandbox --disable-gpu --disable-dev-shm-usage --disable-background-networking --renderer-process-limit=2 --autoplay-policy=no-user-gesture-required --use-fake-ui-for-media-stream --no-first-run --no-default-browser-check --disable-extensions --remote-debugging-address=127.0.0.1 --remote-debugging-port={cdpPort} --user-data-dir=\"{_profileDir}\" --window-size=1280,720 http://localhost:{httpPort}/",
                UseShellExecute = false,
                CreateNoWindow = true,
            };

            _edgeProcess = Process.Start(psi) ?? throw new InvalidOperationException("Failed to start headless Edge for ACS screen share.");
            try { _edgeProcess.PriorityClass = ProcessPriorityClass.BelowNormal; } catch { }

            using HttpClient localHttp = new() { Timeout = TimeSpan.FromSeconds(3) };
            string? wsUrl = null;
            DateTimeOffset deadline = DateTimeOffset.UtcNow.AddSeconds(15);
            while (DateTimeOffset.UtcNow < deadline)
            {
                cancellationToken.ThrowIfCancellationRequested();
                try
                {
                    string targetsJson = await localHttp.GetStringAsync($"http://127.0.0.1:{cdpPort}/json/list", cancellationToken).ConfigureAwait(false);
                    wsUrl = (JsonNode.Parse(targetsJson) as JsonArray)?
                        .FirstOrDefault(t => t?["type"]?.GetValue<string>() == "page")?["webSocketDebuggerUrl"]?
                        .GetValue<string>();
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
                throw new TimeoutException("Headless Edge for ACS screen share did not expose CDP WebSocket.");
            }

            _cdp = new ClientWebSocket();
            await _cdp.ConnectAsync(new Uri(wsUrl), cancellationToken).ConfigureAwait(false);
            _cdpReaderLoop = Task.Run(() => ReadCdpLoopAsync(_cdp, _cts.Token), CancellationToken.None);

            await SendCdpCommandAsync("Runtime.enable", new JsonObject(), cancellationToken).ConfigureAwait(false);

            DateTimeOffset bundleDeadline = DateTimeOffset.UtcNow.AddSeconds(15);
            bool bundleLoaded = false;
            while (DateTimeOffset.UtcNow < bundleDeadline)
            {
                JsonNode? probe = await SendCdpCommandAsync("Runtime.evaluate", new JsonObject
                {
                    ["expression"] = "typeof window.__ariaInitAgent === 'function'",
                    ["returnByValue"] = true,
                }, cancellationToken).ConfigureAwait(false);
                if (probe?["result"]?["value"]?.GetValue<bool>() == true)
                {
                    bundleLoaded = true;
                    break;
                }

                await Task.Delay(200, cancellationToken).ConfigureAwait(false);
            }

            if (!bundleLoaded)
            {
                throw new TimeoutException("ACS presenter bundle did not initialize in headless Edge.");
            }

            string tokJs = JsonSerializer.Serialize(acsToken);
            long syncEpoch = Interlocked.Read(ref _restrictionEpoch);
            JsonNode? syncRes = await SendCdpCommandAsync("Runtime.evaluate", new JsonObject
            {
                ["expression"] = $"window.__ariaSyncRevokeEpoch({syncEpoch})",
                ["returnByValue"] = true,
            }, cancellationToken, timeoutSeconds: 10).ConfigureAwait(false);
            if (syncRes?["result"]?["value"]?.GetValue<long>() is long syncedJsEpoch)
            {
                AdvanceRestrictionEpochToAtLeast(syncedJsEpoch);
            }

            JsonNode? initRes = await SendCdpCommandAsync("Runtime.evaluate", new JsonObject
            {
                ["expression"] = $"window.__ariaInitAgent({tokJs}, 'Aria (Screen Share)')",
                ["awaitPromise"] = true,
                ["returnByValue"] = true,
            }, cancellationToken, timeoutSeconds: 20).ConfigureAwait(false);

            if (initRes?["result"]?["value"]?["ok"]?.GetValue<bool>() != true)
            {
                string? err = initRes?["result"]?["value"]?["error"]?.GetValue<string>();
                throw new InvalidOperationException($"ACS CallAgent initialization failed: {err ?? "unknown"}");
            }

            _agentWarm = true;
            if (_framePumpLoop is null || _framePumpLoop.IsCompleted)
            {
                _framePumpLoop = Task.Run(() => PumpFramesLoopAsync(_cts.Token), CancellationToken.None);
            }

            _logger.LogInformation("ACS screen-share CallAgent warmed for call {CallId} (acsId={AcsId}).", _callId, acsId);
        }
        catch
        {
            await TeardownBrowserCoreAsync().ConfigureAwait(false);
            throw;
        }
    }

    private async Task PumpFramesLoopAsync(CancellationToken cancellationToken)
    {
        long healthTick = 0;
        using PeriodicTimer timer = new(TimeSpan.FromMilliseconds(84));
        try
        {
            while (await timer.WaitForNextTickAsync(cancellationToken).ConfigureAwait(false))
            {
                try
                {
                    if (!_agentWarm || _cdp is not { State: WebSocketState.Open } || !IsProcessAlive(_edgeProcess))
                    {
                        if ((_presenting || _connectingOrPresenting) && _gate.Wait(0))
                        {
                            try
                            {
                                if (!_agentWarm || _cdp is not { State: WebSocketState.Open } || !IsProcessAlive(_edgeProcess))
                                {
                                    _agentWarm = false;
                                    _presenting = false;
                                    _connectingOrPresenting = false;
                                    if (_edgeProcess is { } orphanProc)
                                    {
                                        try { orphanProc.Kill(entireProcessTree: true); } catch { }
                                    }

                                    if (ReadShareIntent().Desired && !_frameProvider().WithheldForRestriction)
                                    {
                                        _fallbackToPip = true;
                                    }
                                }
                            }
                            finally
                            {
                                _gate.Release();
                            }
                        }

                        continue;
                    }

                    long capturedEpoch = Interlocked.Read(ref _restrictionEpoch);
                    var (jpeg, withheld) = _frameProvider();
                    if (withheld)
                    {
                        if (!_clearedForRestriction || _presenting || _connectingOrPresenting)
                        {
                            await RevokeForRestrictionAsync().ConfigureAwait(false);
                        }

                        continue;
                    }

                    _clearedForRestriction = false;
                    if (_presenting && (++healthTick % 22) == 0 && _gate.Wait(0))
                    {
                        try
                        {
                            long healthOp = Interlocked.Read(ref _shareOpGeneration);
                            if (_presenting && _cdp is { State: WebSocketState.Open })
                            {
                                try
                                {
                                    JsonNode? stEval = await SendCdpCommandAsync("Runtime.evaluate", new JsonObject
                                    {
                                        ["expression"] = "window.__ariaPresenterState",
                                        ["returnByValue"] = true,
                                    }, cancellationToken, timeoutSeconds: 4).ConfigureAwait(false);
                                    if (Interlocked.Read(ref _shareOpGeneration) == healthOp && _presenting)
                                    {
                                        JsonNode? stVal = stEval?["result"]?["value"];
                                        string callSt = stVal?["callState"]?.GetValue<string>() ?? "Unknown";
                                        bool sharingNow = stVal?["isScreenSharingOn"]?.GetValue<bool>() == true;
                                        if (callSt == "Disconnected" || !sharingNow)
                                        {
                                            _presenting = false;
                                            _connectingOrPresenting = false;
                                            await StopSharingCoreAsync(hangUpCall: true, CancellationToken.None).ConfigureAwait(false);
                                            if (ReadShareIntent().Desired && !_frameProvider().WithheldForRestriction)
                                            {
                                                _fallbackToPip = true;
                                            }

                                            continue;
                                        }
                                    }
                                }
                                catch
                                {
                                    if (Interlocked.Read(ref _shareOpGeneration) == healthOp && _presenting)
                                    {
                                        _agentWarm = false;
                                        _presenting = false;
                                        _connectingOrPresenting = false;
                                        if (_edgeProcess is { } unresponsiveProc)
                                        {
                                            try { unresponsiveProc.Kill(entireProcessTree: true); } catch { }
                                        }

                                        if (ReadShareIntent().Desired && !_frameProvider().WithheldForRestriction)
                                        {
                                            _fallbackToPip = true;
                                        }

                                        continue;
                                    }
                                }
                            }
                        }
                        finally
                        {
                            _gate.Release();
                        }
                    }

                    if (!ReadShareIntent().Desired || jpeg is not { Length: > 0 } || ReferenceEquals(jpeg, _lastSentJpeg))
                    {
                        continue;
                    }

                    if (Interlocked.Read(ref _restrictionEpoch) != capturedEpoch || _frameProvider().WithheldForRestriction)
                    {
                        continue;
                    }

                    await PushStageJpegCoreAsync(jpeg, capturedEpoch, awaitCompletion: false, cancellationToken).ConfigureAwait(false);
                }
                catch (Exception) when (!cancellationToken.IsCancellationRequested)
                {
                }
            }
        }
        catch (OperationCanceledException) { }
    }

    private async Task PushStageJpegCoreAsync(byte[] jpeg, long expectedEpoch, bool awaitCompletion, CancellationToken cancellationToken)
    {
        if (Interlocked.Read(ref _restrictionEpoch) != expectedEpoch || _frameProvider().WithheldForRestriction)
        {
            return;
        }

        _lastSentJpeg = jpeg;
        string b64 = Convert.ToBase64String(jpeg);
        try
        {
            JsonNode? drawRes = await SendCdpCommandAsync("Runtime.evaluate", new JsonObject
            {
                ["expression"] = $"window.__ariaRenderStageJpeg && window.__ariaRenderStageJpeg('{b64}', {expectedEpoch})",
                ["awaitPromise"] = awaitCompletion,
                ["returnByValue"] = awaitCompletion,
            }, cancellationToken, timeoutSeconds: 8).ConfigureAwait(false);
            if (_frameProvider().WithheldForRestriction)
            {
                await RevokeForRestrictionAsync().ConfigureAwait(false);
                return;
            }

            if (Interlocked.Read(ref _restrictionEpoch) != expectedEpoch)
            {
                return;
            }

            if (!awaitCompletion || drawRes?["result"]?["value"]?.GetValue<bool>() == true)
            {
                Interlocked.Increment(ref _framesRendered);
            }
        }
        catch { }
    }

    private async Task<(string IdentityId, string Token)> MintAcsIdentityAndTokenAsync(CancellationToken cancellationToken)
    {
        string acsEndpoint = RtBot.Teams.SalesCallCoordinator.ResolveConfiguredAcsEndpoint();
        if (string.IsNullOrWhiteSpace(acsEndpoint))
        {
            throw new InvalidOperationException("Azure Communication Services endpoint is not configured on this host.");
        }

        HttpClient http = _httpFactory.CreateClient("AriaAcsTokenMinter");

        string? armToken = Environment.GetEnvironmentVariable("ARIA_ACS_BEARER_TOKEN")?.Trim();
        if (string.IsNullOrWhiteSpace(armToken))
        {
            string miClientId = RtBot.Teams.SalesCallCoordinator.ResolveConfiguredManagedIdentityClientId();
            string[] candidateUrls = !string.IsNullOrWhiteSpace(miClientId)
                ?
                [
                    $"http://169.254.169.254/metadata/identity/oauth2/token?api-version=2018-02-01&resource={Uri.EscapeDataString("https://communication.azure.com/")}&client_id={Uri.EscapeDataString(miClientId)}",
                    $"http://169.254.169.254/metadata/identity/oauth2/token?api-version=2018-02-01&resource={Uri.EscapeDataString("https://communication.azure.com/")}",
                ]
                :
                [
                    $"http://169.254.169.254/metadata/identity/oauth2/token?api-version=2018-02-01&resource={Uri.EscapeDataString("https://communication.azure.com/")}",
                ];

            foreach (string imdsUrl in candidateUrls)
            {
                try
                {
                    using HttpRequestMessage imdsReq = new(HttpMethod.Get, imdsUrl);
                    imdsReq.Headers.TryAddWithoutValidation("Metadata", "true");
                    using HttpResponseMessage imdsResp = await http.SendAsync(imdsReq, cancellationToken).ConfigureAwait(false);
                    if (!imdsResp.IsSuccessStatusCode)
                    {
                        continue;
                    }

                    JsonNode? imdsDoc = JsonNode.Parse(await imdsResp.Content.ReadAsStringAsync(cancellationToken).ConfigureAwait(false));
                    armToken = imdsDoc?["access_token"]?.GetValue<string>();
                    if (!string.IsNullOrWhiteSpace(armToken))
                    {
                        break;
                    }
                }
                catch { }
            }
        }

        if (string.IsNullOrWhiteSpace(armToken))
        {
            throw new InvalidOperationException("Could not acquire Managed Identity bearer token for Azure Communication Services.");
        }

        using HttpRequestMessage acsReq = new(HttpMethod.Post, $"{acsEndpoint}/identities?api-version=2023-10-01")
        {
            Content = new StringContent("""{"createTokenWithScopes":["voip"]}""", Encoding.UTF8, "application/json"),
        };
        acsReq.Headers.Authorization = new AuthenticationHeaderValue("Bearer", armToken);

        using HttpResponseMessage acsResp = await http.SendAsync(acsReq, cancellationToken).ConfigureAwait(false);
        string body = await acsResp.Content.ReadAsStringAsync(cancellationToken).ConfigureAwait(false);
        if (!acsResp.IsSuccessStatusCode)
        {
            throw new InvalidOperationException($"ACS identity token mint returned HTTP {(int)acsResp.StatusCode}.");
        }

        JsonNode? parsed = JsonNode.Parse(body);
        string? id = parsed?["identity"]?["id"]?.GetValue<string>();
        string? tok = parsed?["accessToken"]?["token"]?.GetValue<string>();
        if (string.IsNullOrWhiteSpace(id) || string.IsNullOrWhiteSpace(tok))
        {
            throw new InvalidOperationException("ACS identity token response did not include identity.id and accessToken.token.");
        }

        return (id, tok);
    }

    private async Task RunLoopbackHttpServerAsync(TcpListener listener, CancellationToken cancellationToken)
    {
        const string indexHtml = """
            <!doctype html>
            <html><head><meta charset="utf-8">
            <title>Aria Screen Share Stage</title>
            <style>html,body{margin:0;padding:0;width:1280px;height:720px;overflow:hidden;background:#09090B;}canvas{display:block;width:1280px;height:720px;}</style>
            </head><body>
            <canvas id="aria-acs-stage" width="1280" height="720"></canvas>
            <script src="/acs-calling-bundle.js"></script>
            </body></html>
            """;
        byte[] htmlBytes = Encoding.UTF8.GetBytes(indexHtml);

        try
        {
            while (!cancellationToken.IsCancellationRequested)
            {
                TcpClient client = await listener.AcceptTcpClientAsync(cancellationToken).ConfigureAwait(false);
                _ = Task.Run(async () =>
                {
                    using (client)
                    {
                        try
                        {
                            using NetworkStream stream = client.GetStream();
                            byte[] reqBuf = new byte[4096];
                            int read = await stream.ReadAsync(reqBuf, cancellationToken).ConfigureAwait(false);
                            if (read <= 0)
                            {
                                return;
                            }

                            string reqLine = Encoding.ASCII.GetString(reqBuf, 0, read).Split("\r\n", 2)[0];
                            string path = reqLine.Split(' ').Skip(1).FirstOrDefault() ?? "/";
                            int qIdx = path.IndexOf('?', StringComparison.Ordinal);
                            if (qIdx >= 0) path = path[..qIdx];

                            byte[] payload;
                            string contentType;
                            string status = "200 OK";
                            if (path is "/" or "/index.html")
                            {
                                payload = htmlBytes;
                                contentType = "text/html; charset=utf-8";
                            }
                            else if (path == "/acs-calling-bundle.js" && _cachedBundleBytes is not null)
                            {
                                payload = _cachedBundleBytes;
                                contentType = "application/javascript; charset=utf-8";
                            }
                            else
                            {
                                payload = "Not Found"u8.ToArray();
                                contentType = "text/plain; charset=utf-8";
                                status = "404 Not Found";
                            }

                            byte[] header = Encoding.ASCII.GetBytes(
                                $"HTTP/1.1 {status}\r\nContent-Type: {contentType}\r\nContent-Length: {payload.Length}\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n");
                            await stream.WriteAsync(header, cancellationToken).ConfigureAwait(false);
                            await stream.WriteAsync(payload, cancellationToken).ConfigureAwait(false);
                        }
                        catch { }
                    }
                }, CancellationToken.None);
            }
        }
        catch { }
    }

    private async Task<JsonNode?> SendCdpCommandAsync(
        string method,
        JsonObject parameters,
        CancellationToken cancellationToken,
        int timeoutSeconds = 15)
    {
        ClientWebSocket ws = _cdp ?? throw new InvalidOperationException("ACS CDP socket closed.");
        int id = Interlocked.Increment(ref _nextCdpId);
        TaskCompletionSource<JsonNode?> tcs = new(TaskCreationOptions.RunContinuationsAsynchronously);
        _pending[id] = tcs;

        byte[] bytes = Encoding.UTF8.GetBytes(new JsonObject
        {
            ["id"] = id,
            ["method"] = method,
            ["params"] = parameters,
        }.ToJsonString());

        using CancellationTokenSource timeout = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
        timeout.CancelAfter(TimeSpan.FromSeconds(timeoutSeconds));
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
                if (_pending.TryRemove(id, out var p))
                {
                    p.TrySetCanceled(timeout.Token);
                }
            });

            return await tcs.Task.ConfigureAwait(false);
        }
        finally
        {
            _pending.TryRemove(id, out _);
        }
    }

    private async Task ReadCdpLoopAsync(ClientWebSocket ws, CancellationToken cancellationToken)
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
                if (parsed?["id"] is JsonValue idVal && idVal.TryGetValue(out int id) &&
                    _pending.TryRemove(id, out var tcs))
                {
                    if (parsed["error"] is { } err)
                    {
                        tcs.TrySetException(new InvalidOperationException(err.ToJsonString()));
                    }
                    else
                    {
                        tcs.TrySetResult(parsed["result"]);
                    }
                }
            }
        }
        catch { }
        finally
        {
            foreach (var kv in _pending)
            {
                if (_pending.TryRemove(kv.Key, out var tcs))
                {
                    tcs.TrySetException(new IOException("ACS CDP socket closed."));
                }
            }
        }
    }

    private static int ReserveLoopbackPort()
    {
        using TcpListener l = new(IPAddress.Loopback, 0);
        l.Start();
        return ((IPEndPoint)l.LocalEndpoint).Port;
    }

    private async Task TeardownBrowserCoreAsync()
    {
        _agentWarm = false;
        _presenting = false;
        _connectingOrPresenting = false;

        if (_cdp is { State: WebSocketState.Open })
        {
            try
            {
                using CancellationTokenSource quick = new(TimeSpan.FromSeconds(4));
                await SendCdpCommandAsync("Runtime.evaluate", new JsonObject
                {
                    ["expression"] = "window.__ariaDisposePresenter && window.__ariaDisposePresenter()",
                    ["awaitPromise"] = true,
                }, quick.Token, timeoutSeconds: 4).ConfigureAwait(false);
            }
            catch { }

            try
            {
                using CancellationTokenSource closeCts = new(TimeSpan.FromSeconds(2));
                await _cdp.CloseAsync(WebSocketCloseStatus.NormalClosure, "Dispose", closeCts.Token).ConfigureAwait(false);
            }
            catch
            {
                try { _cdp.Abort(); } catch { }
            }
        }

        _cdp?.Dispose();
        _cdp = null;

        if (_httpListener is not null)
        {
            try { _httpListener.Stop(); } catch { }
            _httpListener = null;
        }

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
            await TeardownBrowserCoreAsync().ConfigureAwait(false);
        }
        finally
        {
            _gate.Release();
        }

        if (_cdpReaderLoop is not null)
        {
            try { await _cdpReaderLoop.ConfigureAwait(false); } catch { }
        }

        if (_framePumpLoop is not null)
        {
            try { await _framePumpLoop.ConfigureAwait(false); } catch { }
        }

        if (_httpAcceptLoop is not null)
        {
            try { await _httpAcceptLoop.ConfigureAwait(false); } catch { }
        }

        _wsSendGate.Dispose();
        _gate.Dispose();
        _cts.Dispose();
    }
}
