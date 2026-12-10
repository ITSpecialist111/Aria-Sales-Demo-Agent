using System.Collections.Concurrent;
using System.Diagnostics;
using System.Net;
using System.Net.Http.Headers;
using System.Net.Sockets;
using System.Net.WebSockets;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using RtBot.Configuration;

namespace RtBot.Media;

/// <summary>
/// Connects Aria's outbound 16 kHz PCM speech stream to a D-ID V4 Expressive Echo Session over LiveKit,
/// rendering the lip-synced video avatar inside a headless Microsoft Edge CDP instance and feeding
/// 15 fps frames directly into Aria's Teams camera <see cref="VideoTilePump"/>.
/// </summary>
public sealed class DidEchoSessionBridge : IAsyncDisposable
{
    private static readonly string[] CandidateEdgePaths =
    [
        @"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
        @"C:\Program Files\Microsoft\Edge\Application\msedge.exe",
    ];

    private const long MaxBufferedPcmBytes = 32_000 * 30; // 30s ceiling prevents unbounded PCM backlog if transport stalls

    private enum EchoOpKind : byte
    {
        Pcm = 0,
        EndUtterance = 1,
        Interrupt = 2,
    }

    private readonly record struct EchoAudioOp(EchoOpKind Kind, long Epoch, byte[]? Pcm);

    private readonly AvatarOptions _avatarOptions;
    private readonly IHttpClientFactory _httpFactory;
    private readonly Action<byte[]> _onAvatarJpegFrame;
    private readonly Action<byte[]>? _onSyncedAudioPcm16;
    private readonly Action? _onSyncedAudioDisconnected;
    private readonly ILogger _logger;
    private readonly SemaphoreSlim _gate = new(1, 1);
    private readonly SemaphoreSlim _wsSendGate = new(1, 1);
    private readonly System.Threading.Channels.Channel<EchoAudioOp> _utteranceCommands =
        System.Threading.Channels.Channel.CreateUnbounded<EchoAudioOp>(new System.Threading.Channels.UnboundedChannelOptions
        {
            SingleReader = true,
            SingleWriter = false,
        });
    private readonly ConcurrentDictionary<int, TaskCompletionSource<JsonNode?>> _pending = new();
    private readonly CancellationTokenSource _cts = new();

    private Process? _edgeProcess;
    private ClientWebSocket? _cdp;
    private Task? _readerLoop;
    private Task? _commandPumpLoop;
    private Task? _watchdogLoop;
    private string? _profileDir;
    private string? _agentId;
    private string? _sessionId;
    private int _nextId;
    private int _disposed;
    private int _reconnecting;
    private volatile bool _desiredRunning;
    private volatile bool _connected;
    private volatile bool _syncedAudioReady;
    private long _utteranceEpoch;
    private long _bufferedPcmBytes;
    private long _framesCaptured;
    private long _syncedAudioChunks;
    private long _lastFrameTickMs;
    private double _connectLatencyMs;
    private DateTimeOffset _lastChunkSentAt = DateTimeOffset.UtcNow;

    public DidEchoSessionBridge(
        AvatarOptions avatarOptions,
        IHttpClientFactory httpFactory,
        Action<byte[]> onAvatarJpegFrame,
        ILogger logger,
        Action<byte[]>? onSyncedAudioPcm16 = null,
        Action? onSyncedAudioDisconnected = null)
    {
        _avatarOptions = avatarOptions;
        _httpFactory = httpFactory;
        _onAvatarJpegFrame = onAvatarJpegFrame;
        _logger = logger;
        _onSyncedAudioPcm16 = onSyncedAudioPcm16;
        _onSyncedAudioDisconnected = onSyncedAudioDisconnected;
    }

    public bool IsConnected => _connected;
    public bool HasSyncedAudioTrack => _connected && _syncedAudioReady;
    public long FramesCaptured => Interlocked.Read(ref _framesCaptured);
    public long SyncedAudioChunksEmitted => Interlocked.Read(ref _syncedAudioChunks);
    public double ConnectLatencyMs => Math.Round(_connectLatencyMs, 1);
    public string? SessionId => _sessionId;

    public async Task StartAsync(CancellationToken cancellationToken)
    {
        await _gate.WaitAsync(cancellationToken).ConfigureAwait(false);
        try
        {
            ObjectDisposedException.ThrowIf(Volatile.Read(ref _disposed) != 0, this);
            _desiredRunning = true;
            await StartCoreAsync(cancellationToken).ConfigureAwait(false);
        }
        finally
        {
            _gate.Release();
        }
    }

    private async Task StartCoreAsync(CancellationToken cancellationToken)
    {
        if (_connected)
        {
            return;
        }

        try
        {
            long started = Stopwatch.GetTimestamp();
            string apiKey = ResolveApiKey()
                ?? throw new InvalidOperationException("D-ID API key is not configured on this host.");
            _agentId = ResolveAgentId()
                ?? throw new InvalidOperationException("D-ID agent ID is not configured on this host.");

            using HttpClient http = CreateDidHttpClient(apiKey);
            using HttpRequestMessage req = new(HttpMethod.Post, $"https://api.d-id.com/v2/agents/{Uri.EscapeDataString(_agentId)}/sessions")
            {
                Content = new StringContent("""{"session_type":"echo"}""", Encoding.UTF8, "application/json"),
            };

            using HttpResponseMessage resp = await http.SendAsync(req, cancellationToken).ConfigureAwait(false);
            string body = await resp.Content.ReadAsStringAsync(cancellationToken).ConfigureAwait(false);
            if (!resp.IsSuccessStatusCode)
            {
                throw new InvalidOperationException($"D-ID Echo session creation returned HTTP {(int)resp.StatusCode}.");
            }

            JsonNode? parsed = JsonNode.Parse(body);
            _sessionId = parsed?["id"]?.GetValue<string>();
            string? sessionUrl = parsed?["session_url"]?.GetValue<string>();
            string? sessionToken = parsed?["session_token"]?.GetValue<string>();
            string? echoToken = parsed?["echo_token"]?.GetValue<string>();
            if (string.IsNullOrWhiteSpace(_sessionId) || string.IsNullOrWhiteSpace(sessionUrl) ||
                string.IsNullOrWhiteSpace(sessionToken) || string.IsNullOrWhiteSpace(echoToken))
            {
                throw new InvalidOperationException("D-ID Echo session response was incomplete.");
            }

            string livekitHost = sessionUrl.Split("/room/", StringSplitOptions.None)[0];
            if (!Uri.TryCreate(livekitHost, UriKind.Absolute, out Uri? lkUri) ||
                (lkUri.Scheme != "wss" && lkUri.Scheme != "https") ||
                !string.IsNullOrEmpty(lkUri.UserInfo) ||
                !lkUri.DnsSafeHost.EndsWith(".livekit.cloud", StringComparison.OrdinalIgnoreCase))
            {
                throw new InvalidOperationException("Untrusted LiveKit host returned by D-ID session broker.");
            }

            string edgePath = CandidateEdgePaths.FirstOrDefault(File.Exists)
                ?? throw new FileNotFoundException("Microsoft Edge executable was not found on this host.");

            int port = ReserveLoopbackPort();
            _profileDir = Path.Combine(Path.GetTempPath(), $"aria-did-echo-{Guid.NewGuid():N}");
            Directory.CreateDirectory(_profileDir);

            ProcessStartInfo psi = new()
            {
                FileName = edgePath,
                Arguments = $"--headless=new --allow-run-as-system --no-sandbox --disable-gpu --disable-dev-shm-usage --disable-background-networking --renderer-process-limit=2 --block-new-web-contents --autoplay-policy=no-user-gesture-required --use-fake-ui-for-media-stream --no-first-run --no-default-browser-check --disable-extensions --remote-debugging-address=127.0.0.1 --remote-debugging-port={port} --user-data-dir=\"{_profileDir}\" --window-size=1280,720 about:blank",
                UseShellExecute = false,
                CreateNoWindow = true,
            };

            _edgeProcess = Process.Start(psi) ?? throw new InvalidOperationException("Failed to start headless Edge for D-ID avatar.");
            try { _edgeProcess.PriorityClass = ProcessPriorityClass.BelowNormal; } catch { }

            using HttpClient localHttp = new() { Timeout = TimeSpan.FromSeconds(3) };
            string? wsUrl = null;
            DateTimeOffset deadline = DateTimeOffset.UtcNow.AddSeconds(15);
            while (DateTimeOffset.UtcNow < deadline)
            {
                cancellationToken.ThrowIfCancellationRequested();
                try
                {
                    string targetsJson = await localHttp.GetStringAsync($"http://127.0.0.1:{port}/json/list", cancellationToken).ConfigureAwait(false);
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
                throw new TimeoutException("Headless Edge for D-ID avatar did not expose CDP WebSocket.");
            }

            _cdp = new ClientWebSocket();
            await _cdp.ConnectAsync(new Uri(wsUrl), cancellationToken).ConfigureAwait(false);
            _readerLoop = Task.Run(() => ReadLoopAsync(_cdp, _cts.Token), CancellationToken.None);

            await SendCommandAsync("Page.enable", new JsonObject(), cancellationToken).ConfigureAwait(false);
            await SendCommandAsync("Runtime.enable", new JsonObject(), cancellationToken).ConfigureAwait(false);
            await SendCommandAsync("Runtime.addBinding", new JsonObject { ["name"] = "__ariaEmitSyncedPcm16" }, cancellationToken).ConfigureAwait(false);
            await SendCommandAsync("Runtime.addBinding", new JsonObject { ["name"] = "__ariaSetSyncedAudioState" }, cancellationToken).ConfigureAwait(false);
            await SendCommandAsync("Emulation.setDeviceMetricsOverride", new JsonObject
            {
                ["width"] = 1280, ["height"] = 720, ["deviceScaleFactor"] = 1, ["mobile"] = false,
            }, cancellationToken).ConfigureAwait(false);

            JsonNode? tree = await SendCommandAsync("Page.getFrameTree", new JsonObject(), cancellationToken).ConfigureAwait(false);
            string frameId = tree?["frameTree"]?["frame"]?["id"]?.GetValue<string>()
                ?? throw new InvalidOperationException("Missing CDP root frame id.");

            string rendererHtml = BuildEchoRendererHtml(livekitHost, sessionToken, echoToken);
            await SendCommandAsync("Page.setDocumentContent", new JsonObject
            {
                ["frameId"] = frameId,
                ["html"] = rendererHtml,
            }, cancellationToken).ConfigureAwait(false);

            // Wait up to 12s for LiveKit avatar video track subscription; fail closed if no video track arrives.
            bool trackReady = false;
            DateTimeOffset trackDeadline = DateTimeOffset.UtcNow.AddSeconds(12);
            while (DateTimeOffset.UtcNow < trackDeadline)
            {
                JsonNode? state = await SendCommandAsync("Runtime.evaluate", new JsonObject
                {
                    ["expression"] = "window.__ariaDidReady === true ? 'ready' : (window.__ariaDidError || 'waiting')",
                    ["returnByValue"] = true,
                }, cancellationToken).ConfigureAwait(false);
                string? status = state?["result"]?["value"]?.GetValue<string>();
                if (status == "ready")
                {
                    trackReady = true;
                    break;
                }

                if (!string.IsNullOrEmpty(status) && status != "waiting")
                {
                    throw new InvalidOperationException($"D-ID LiveKit room error: {status}");
                }

                await Task.Delay(250, cancellationToken).ConfigureAwait(false);
            }

            if (!trackReady)
            {
                throw new TimeoutException("D-ID LiveKit video track did not arrive within 12 seconds.");
            }

            await SendCommandAsync("Page.startScreencast", new JsonObject
            {
                ["format"] = "jpeg",
                ["quality"] = 76,
                ["maxWidth"] = 1280,
                ["maxHeight"] = 720,
                ["everyNthFrame"] = 1,
            }, cancellationToken).ConfigureAwait(false);

            if (_commandPumpLoop is null || _commandPumpLoop.IsCompleted)
            {
                _commandPumpLoop = Task.Run(() => PumpOrderedAudioCommandsAsync(_cts.Token), CancellationToken.None);
            }

            if (_watchdogLoop is null || _watchdogLoop.IsCompleted)
            {
                _watchdogLoop = Task.Run(() => WatchdogAndKeepAliveLoopAsync(_cts.Token), CancellationToken.None);
            }
            Interlocked.Exchange(ref _lastFrameTickMs, Environment.TickCount64);
            _lastChunkSentAt = DateTimeOffset.UtcNow;
            _connectLatencyMs = Stopwatch.GetElapsedTime(started).TotalMilliseconds;
            _connected = true;
            _logger.LogInformation("D-ID V4 Expressive Echo camera connected in {Ms:0}ms (session={SessionId}).", _connectLatencyMs, _sessionId);
        }
        catch
        {
            await StopCoreAsync().ConfigureAwait(false);
            throw;
        }
    }

    public void EnqueuePcm16Audio(byte[] pcm16k)
    {
        if (!_connected || _cdp is not { State: WebSocketState.Open } || pcm16k.Length == 0)
        {
            return;
        }

        if (Interlocked.Read(ref _bufferedPcmBytes) + pcm16k.Length > MaxBufferedPcmBytes)
        {
            return;
        }

        _lastChunkSentAt = DateTimeOffset.UtcNow;
        Interlocked.Add(ref _bufferedPcmBytes, pcm16k.Length);
        long epoch = Interlocked.Read(ref _utteranceEpoch);
        if (!_utteranceCommands.Writer.TryWrite(new EchoAudioOp(EchoOpKind.Pcm, epoch, pcm16k)))
        {
            Interlocked.Add(ref _bufferedPcmBytes, -pcm16k.Length);
        }
    }

    public void CompleteUtterance()
    {
        if (!_connected || _cdp is not { State: WebSocketState.Open })
        {
            return;
        }

        long epoch = Interlocked.Read(ref _utteranceEpoch);
        _utteranceCommands.Writer.TryWrite(new EchoAudioOp(EchoOpKind.EndUtterance, epoch, null));
    }

    public void Interrupt()
    {
        if (!_connected || _cdp is not { State: WebSocketState.Open })
        {
            return;
        }

        // Never touch _utteranceCommands.Reader here (SingleReader=true belongs solely to PumpOrderedAudioCommandsAsync).
        // Advancing _utteranceEpoch causes the sole reader to discard any queued pre-interrupt PCM/EndUtterance ops immediately.
        long newEpoch = Interlocked.Increment(ref _utteranceEpoch);
        _utteranceCommands.Writer.TryWrite(new EchoAudioOp(EchoOpKind.Interrupt, newEpoch, null));
    }

    private async Task PumpOrderedAudioCommandsAsync(CancellationToken cancellationToken)
    {
        using MemoryStream batch = new(16384);
        bool inUtterance = false;
        EchoAudioOp? carryOver = null;

        try
        {
            while (!cancellationToken.IsCancellationRequested)
            {
                EchoAudioOp op;
                if (carryOver is { } pending)
                {
                    op = pending;
                    carryOver = null;
                }
                else
                {
                    op = await _utteranceCommands.Reader.ReadAsync(cancellationToken).ConfigureAwait(false);
                }

                if (op.Kind == EchoOpKind.Pcm && op.Pcm is { Length: > 0 })
                {
                    Interlocked.Add(ref _bufferedPcmBytes, -op.Pcm.Length);
                }

                if (!_connected || _cdp is not { State: WebSocketState.Open })
                {
                    inUtterance = false;
                    continue;
                }

                long currentEpoch = Interlocked.Read(ref _utteranceEpoch);
                if (op.Kind != EchoOpKind.Interrupt && op.Epoch < currentEpoch)
                {
                    continue;
                }

                if (op.Kind == EchoOpKind.Interrupt)
                {
                    inUtterance = false;
                    batch.SetLength(0);
                    await DispatchEchoJsAsync("window.__ariaInterrupt && window.__ariaInterrupt()", cancellationToken).ConfigureAwait(false);
                    continue;
                }

                if (op.Kind == EchoOpKind.EndUtterance)
                {
                    inUtterance = false;
                    await DispatchEchoJsAsync("window.__ariaEndUtterance && window.__ariaEndUtterance()", cancellationToken).ConfigureAwait(false);
                    continue;
                }

                batch.SetLength(0);
                if (op.Pcm is { Length: > 0 })
                {
                    batch.Write(op.Pcm, 0, op.Pcm.Length);
                }

                if (!inUtterance)
                {
                    // Dispatch chunk #1 immediately with zero batching latency so D-ID begins lip rendering right away.
                    inUtterance = true;
                }
                else
                {
                    // Coalesce rapid VoiceLive audio deltas (~80-100ms / up to 12.8 KB) to avoid per-20ms CDP overhead.
                    if (batch.Length < 3200 && !_utteranceCommands.Reader.TryPeek(out _))
                    {
                        await Task.Delay(25, cancellationToken).ConfigureAwait(false);
                    }

                    while (batch.Length < 12800 && _utteranceCommands.Reader.TryRead(out EchoAudioOp next))
                    {
                        if (next.Kind == EchoOpKind.Pcm && next.Pcm is { Length: > 0 })
                        {
                            Interlocked.Add(ref _bufferedPcmBytes, -next.Pcm.Length);
                        }

                        if (next.Kind != EchoOpKind.Pcm)
                        {
                            carryOver = next;
                            break;
                        }

                        if (next.Epoch < Interlocked.Read(ref _utteranceEpoch))
                        {
                            batch.SetLength(0);
                            continue;
                        }

                        if (next.Pcm is { Length: > 0 })
                        {
                            batch.Write(next.Pcm, 0, next.Pcm.Length);
                        }
                    }
                }

                if (batch.Length > 0 && op.Epoch >= Interlocked.Read(ref _utteranceEpoch))
                {
                    long pushEpoch = op.Epoch;
                    string b64 = Convert.ToBase64String(batch.GetBuffer(), 0, (int)batch.Length);
                    await DispatchEchoJsAsync($"window.__ariaPushPcm16 && window.__ariaPushPcm16('{b64}', {pushEpoch})", cancellationToken).ConfigureAwait(false);
                }
            }
        }
        catch (System.Threading.Channels.ChannelClosedException) { }
        catch (OperationCanceledException) { }
    }

    private async Task DispatchEchoJsAsync(string jsExpr, CancellationToken cancellationToken)
    {
        try
        {
            // Do NOT set awaitPromise=true here: window.__ariaPushPcm16 / __ariaEndUtterance already
            // serialize strictly in order via the in-page JS audioQueue without stalling C# on LiveKit RTTs.
            await SendCommandAsync("Runtime.evaluate", new JsonObject
            {
                ["expression"] = jsExpr,
                ["awaitPromise"] = false,
            }, cancellationToken).ConfigureAwait(false);
        }
        catch { }
    }

    public async Task ResetForRestrictionAsync(CancellationToken cancellationToken)
    {
        Interrupt();
        await _gate.WaitAsync(cancellationToken).ConfigureAwait(false);
        try
        {
            if (Volatile.Read(ref _disposed) != 0)
            {
                return;
            }

            await StopCoreAsync().ConfigureAwait(false);
            if (_desiredRunning)
            {
                await StartCoreAsync(cancellationToken).ConfigureAwait(false);
            }
        }
        finally
        {
            _gate.Release();
        }
    }

    public async Task StopAsync()
    {
        await _gate.WaitAsync().ConfigureAwait(false);
        try
        {
            _desiredRunning = false;
            await StopCoreAsync().ConfigureAwait(false);
        }
        finally
        {
            _gate.Release();
        }
    }

    private async Task StopCoreAsync()
    {
        bool hadSyncedAudio = _syncedAudioReady;
        _connected = false;
        _syncedAudioReady = false;
        Interlocked.Increment(ref _utteranceEpoch);
        if (hadSyncedAudio)
        {
            try { _onSyncedAudioDisconnected?.Invoke(); } catch { }
        }
        if (_cdp is not null)
        {
            try
            {
                if (_cdp.State == WebSocketState.Open)
                {
                    using CancellationTokenSource closeCts = new(TimeSpan.FromSeconds(2));
                    await _cdp.CloseAsync(WebSocketCloseStatus.NormalClosure, "Stop", closeCts.Token).ConfigureAwait(false);
                }
            }
            catch
            {
                try { _cdp.Abort(); } catch { }
            }

            _cdp.Dispose();
            _cdp = null;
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

        if (!string.IsNullOrEmpty(_sessionId) && !string.IsNullOrEmpty(_agentId))
        {
            string? key = ResolveApiKey();
            if (!string.IsNullOrEmpty(key))
            {
                try
                {
                    using HttpClient http = CreateDidHttpClient(key);
                    using HttpResponseMessage _ = await http.DeleteAsync(
                        $"https://api.d-id.com/v2/agents/{Uri.EscapeDataString(_agentId)}/sessions/{Uri.EscapeDataString(_sessionId)}").ConfigureAwait(false);
                }
                catch { }
            }

            _sessionId = null;
        }

        if (!string.IsNullOrEmpty(_profileDir) && Directory.Exists(_profileDir))
        {
            try { Directory.Delete(_profileDir, recursive: true); } catch { }
            _profileDir = null;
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

    private async Task<JsonNode?> SendCommandAsync(string method, JsonObject parameters, CancellationToken cancellationToken)
    {
        ClientWebSocket ws = _cdp ?? throw new InvalidOperationException("D-ID CDP socket closed.");
        int id = Interlocked.Increment(ref _nextId);
        TaskCompletionSource<JsonNode?> tcs = new(TaskCreationOptions.RunContinuationsAsynchronously);
        _pending[id] = tcs;

        byte[] bytes = Encoding.UTF8.GetBytes(new JsonObject
        {
            ["id"] = id, ["method"] = method, ["params"] = parameters,
        }.ToJsonString());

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
                if (method == "Runtime.bindingCalled")
                {
                    string? bName = parsed?["params"]?["name"]?.GetValue<string>();
                    string? payload = parsed?["params"]?["payload"]?.GetValue<string>();
                    if (bName == "__ariaSetSyncedAudioState")
                    {
                        bool nowReady = payload == "ready";
                        bool prevReady = _syncedAudioReady;
                        _syncedAudioReady = nowReady;
                        if (prevReady && !nowReady)
                        {
                            try { _onSyncedAudioDisconnected?.Invoke(); } catch { }
                        }
                    }
                    else if (bName == "__ariaEmitSyncedPcm16" &&
                             !string.IsNullOrEmpty(payload) &&
                             _connected &&
                             Volatile.Read(ref _disposed) == 0)
                    {
                        try
                        {
                            int sep = payload.IndexOf(':', StringComparison.Ordinal);
                            if (sep > 0 &&
                                long.TryParse(payload.AsSpan(0, sep), out long chunkEpoch) &&
                                chunkEpoch == Interlocked.Read(ref _utteranceEpoch))
                            {
                                byte[] pcm = Convert.FromBase64String(payload[(sep + 1)..]);
                                if (pcm.Length > 0)
                                {
                                    Interlocked.Increment(ref _syncedAudioChunks);
                                    _onSyncedAudioPcm16?.Invoke(pcm);
                                }
                            }
                        }
                        catch { }
                    }

                    continue;
                }

                if (method == "Page.screencastFrame")
                {
                    string? data = parsed["params"]?["data"]?.GetValue<string>();
                    int? sessionId = parsed["params"]?["sessionId"]?.GetValue<int>();
                    if (sessionId is not null)
                    {
                        _ = SendCommandFireAndForgetAsync("Page.screencastFrameAck", new JsonObject { ["sessionId"] = sessionId.Value });
                    }

                    if (!string.IsNullOrEmpty(data))
                    {
                        byte[] jpeg = Convert.FromBase64String(data);
                        Interlocked.Increment(ref _framesCaptured);
                        Interlocked.Exchange(ref _lastFrameTickMs, Environment.TickCount64);
                        _onAvatarJpegFrame(jpeg);
                    }

                    continue;
                }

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
                    tcs.TrySetException(new IOException("CDP closed."));
                }
            }
        }
    }

    private string? ResolveApiKey()
    {
        if (!string.IsNullOrWhiteSpace(_avatarOptions.ApiKey))
        {
            return _avatarOptions.ApiKey.Trim();
        }

        if (OperatingSystem.IsWindows())
        {
            string? fromDisk = ProtectedSecretFile.TryRead(_avatarOptions.ApiKeyFile, _logger);
            if (!string.IsNullOrWhiteSpace(fromDisk))
            {
                return fromDisk.Trim();
            }
        }

        return Environment.GetEnvironmentVariable("DID_API_KEY")?.Trim();
    }

    private string? ResolveAgentId()
    {
        if (!string.IsNullOrWhiteSpace(_avatarOptions.AgentId))
        {
            return _avatarOptions.AgentId.Trim();
        }

        string? dir = Path.GetDirectoryName(_avatarOptions.ApiKeyFile);
        string path = Path.Combine(string.IsNullOrEmpty(dir) ? AppContext.BaseDirectory : dir, "did-agent.id");
        return File.Exists(path) ? File.ReadAllText(path).Trim() : null;
    }

    private HttpClient CreateDidHttpClient(string rawKey)
    {
        HttpClient http = _httpFactory.CreateClient(nameof(DidEchoSessionBridge));
        string encoded = rawKey.Contains(':', StringComparison.Ordinal)
            ? Convert.ToBase64String(Encoding.UTF8.GetBytes(rawKey))
            : rawKey;
        http.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Basic", encoded);
        http.DefaultRequestHeaders.Accept.Add(new MediaTypeWithQualityHeaderValue("application/json"));
        return http;
    }

    private static int ReserveLoopbackPort()
    {
        using TcpListener l = new(IPAddress.Loopback, 0);
        l.Start();
        return ((IPEndPoint)l.LocalEndpoint).Port;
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

    private async Task WatchdogAndKeepAliveLoopAsync(CancellationToken cancellationToken)
    {
        byte[] silentKeepAlive = new byte[640]; // 20ms silent 16kHz PCM16 frame keeps D-ID Echo room from timing out
        using PeriodicTimer timer = new(TimeSpan.FromSeconds(2));
        try
        {
            while (await timer.WaitForNextTickAsync(cancellationToken).ConfigureAwait(false))
            {
                try
                {
                    if (Volatile.Read(ref _disposed) != 0)
                    {
                        return;
                    }

                    if (!_desiredRunning)
                    {
                        continue;
                    }

                    bool needsReconnect = !_connected ||
                                          _cdp is not { State: WebSocketState.Open } ||
                                          !IsProcessAlive(_edgeProcess);

                    long jsQueuedBytes = 0;
                    int jsPendingOps = 0;
                    if (!needsReconnect && _cdp is { State: WebSocketState.Open })
                    {
                        try
                        {
                            JsonNode? roomCheck = await SendCommandAsync("Runtime.evaluate", new JsonObject
                            {
                                ["expression"] = """
                                    (() => {
                                      const q = window.__ariaQueuedBytes || 0;
                                      const pendingOps = window.__ariaPendingOps || 0;
                                      const opAgeMs = pendingOps > 0 && window.__ariaActiveOpStartedAtMs > 0
                                        ? (Date.now() - window.__ariaActiveOpStartedAtMs)
                                        : 0;
                                      if (window.__ariaDidDisconnected === true) return { state: 'disconnected', q: 0, p: 0 };
                                      if (opAgeMs > 5500) return { state: 'stalled', q, p: pendingOps };
                                      return { state: 'ok', q, p: pendingOps };
                                    })()
                                    """,
                                ["returnByValue"] = true,
                            }, cancellationToken).ConfigureAwait(false);
                            JsonNode? val = roomCheck?["result"]?["value"];
                            string? st = val?["state"]?.GetValue<string>();
                            jsQueuedBytes = val?["q"]?.GetValue<long>() ?? 0;
                            jsPendingOps = val?["p"]?.GetValue<int>() ?? 0;
                            if (st is "disconnected" or "stalled")
                            {
                                needsReconnect = true;
                            }
                        }
                        catch
                        {
                            needsReconnect = true;
                        }
                    }

                    if (needsReconnect)
                    {
                        if (Interlocked.CompareExchange(ref _reconnecting, 1, 0) == 0)
                        {
                            try
                            {
                                _logger.LogInformation("Reconnecting D-ID V4 Expressive Echo session automatically...");
                                await _gate.WaitAsync(cancellationToken).ConfigureAwait(false);
                                try
                                {
                                    if (_desiredRunning && Volatile.Read(ref _disposed) == 0)
                                    {
                                        await StopCoreAsync().ConfigureAwait(false);
                                        await StartCoreAsync(cancellationToken).ConfigureAwait(false);
                                    }
                                }
                                finally
                                {
                                    _gate.Release();
                                }
                            }
                            catch (Exception ex) when (ex is not OperationCanceledException)
                            {
                                _logger.LogWarning(ex, "D-ID Echo auto-reconnect attempt failed; retrying shortly.");
                            }
                            finally
                            {
                                Interlocked.Exchange(ref _reconnecting, 0);
                            }
                        }

                        continue;
                    }

                    // Refresh still frame if screencast paused > 1.5s so VideoTilePump never expires _externalJpeg!
                    if (Environment.TickCount64 - Interlocked.Read(ref _lastFrameTickMs) > 1500)
                    {
                        try
                        {
                            JsonNode? snap = await SendCommandAsync("Page.captureScreenshot", new JsonObject
                            {
                                ["format"] = "jpeg",
                                ["quality"] = 80,
                            }, cancellationToken).ConfigureAwait(false);
                            string? b64 = snap?["data"]?.GetValue<string>();
                            if (!string.IsNullOrEmpty(b64))
                            {
                                byte[] jpeg = Convert.FromBase64String(b64);
                                Interlocked.Increment(ref _framesCaptured);
                                Interlocked.Exchange(ref _lastFrameTickMs, Environment.TickCount64);
                                _onAvatarJpegFrame(jpeg);
                            }
                        }
                        catch { }
                    }

                    // Send silent keepalive pulse every 35s of inactivity (only when queue is idle!) so D-ID never closes the LiveKit session!
                    if (jsQueuedBytes == 0 &&
                        jsPendingOps == 0 &&
                        Interlocked.Read(ref _bufferedPcmBytes) == 0 &&
                        DateTimeOffset.UtcNow - _lastChunkSentAt > TimeSpan.FromSeconds(35))
                    {
                        _lastChunkSentAt = DateTimeOffset.UtcNow;
                        await DispatchEchoJsAsync("window.__ariaKeepAlivePulse && window.__ariaKeepAlivePulse()", cancellationToken).ConfigureAwait(false);
                    }
                }
                catch (Exception) when (!cancellationToken.IsCancellationRequested)
                {
                }
            }
        }
        catch (OperationCanceledException) { }
    }

    private static string BuildEchoRendererHtml(string livekitHost, string sessionToken, string echoToken)
    {
        string hostJs = JsonSerializer.Serialize(livekitHost);
        string viewerTokJs = JsonSerializer.Serialize(sessionToken);
        string echoTokJs = JsonSerializer.Serialize(echoToken);

        return $$"""
            <!doctype html>
            <html><head><meta charset="utf-8">
            <meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline' https://cdn.jsdelivr.net; connect-src https://*.livekit.cloud wss://*.livekit.cloud; media-src blob:; style-src 'unsafe-inline';">
            <style>
              html,body { margin:0; width:1280px; height:720px; overflow:hidden; background:#09090B; display:flex; align-items:center; justify-content:center; }
              video { position:absolute; width:1280px; height:720px; object-fit:cover; opacity:0.01; pointer-events:none; }
              audio { position:absolute; width:1px; height:1px; opacity:0; pointer-events:none; }
              canvas { width:1280px; height:720px; display:block; }
            </style>
            <script src="https://cdn.jsdelivr.net/npm/livekit-client@2.26.3/dist/livekit-client.umd.min.js" integrity="sha384-aX65yraO8QS/oFwfZYrwxwYQNOd5fnZLlEeTht+DzWet1pPZsczbP7Ha9FaRWYnY" crossorigin="anonymous"></script>
            </head><body>
              <video id="avatar" autoplay playsinline muted></video>
              <audio id="avatar-audio" autoplay muted></audio>
              <canvas id="stage" width="1280" height="720"></canvas>
              <script>
                (async () => {
                  try {
                    const LK = window.LivekitClient;
                    const host = {{hostJs}};
                    const viewerRoom = new LK.Room();
                    const echoRoom = new LK.Room();
                    const videoEl = document.getElementById('avatar');
                    const audioEl = document.getElementById('avatar-audio');
                    const canvas = document.getElementById('stage');
                    const ctx = canvas.getContext('2d', { alpha: false });
                    let tick = 0;
                    let lastPaintedMs = 0;
                    function paintVideoFrame() {
                      const now = performance.now();
                      if (now - lastPaintedMs < 60) return;
                      if (videoEl.readyState >= 2) {
                        ctx.drawImage(videoEl, 0, 0, 1280, 720);
                        ctx.fillStyle = (tick++ & 1) === 0 ? '#09090B' : '#0A0A0C';
                        ctx.fillRect(0, 0, 1, 1);
                        lastPaintedMs = now;
                      }
                    }

                    // Throttled ~16 fps WebRTC frame callback matches Teams MainVideoSocket 15 fps cadence without wasting CPU!
                    if (typeof videoEl.requestVideoFrameCallback === 'function') {
                      const onVideoFrame = () => {
                        paintVideoFrame();
                        videoEl.requestVideoFrameCallback(onVideoFrame);
                      };
                      videoEl.requestVideoFrameCallback(onVideoFrame);
                    }
                    setInterval(() => {
                      if (performance.now() - lastPaintedMs >= 66) {
                        paintVideoFrame();
                      }
                    }, 66);

                    let videoTrackSubscribed = false;
                    let audioTrackSubscribed = false;
                    let audioFallbackOpened = false;
                    let echoSenderArmed = false;
                    let interruptEpoch = 0;
                    let allowingAudioEpoch = -1;
                    let csharpUtteranceEpoch = -1;
                    let awaitingFreshStreamAfterInterrupt = false;
                    let postInterruptDrainUntilMs = 0;
                    let activeVideoStreams = 0;
                    let silentFramesSinceSignal = 0;
                    let signalHoldFrames = 0;
                    let tailHoldFrames = 0;

                    const outSamples = new Int16Array(640); // 40ms @ 16kHz (2 x 20ms Teams frames)
                    let outCount = 0;

                    function bytesToBase64(u8) {
                      let binStr = '';
                      for (let i = 0; i < u8.length; i++) {
                        binStr += String.fromCharCode(u8[i]);
                      }
                      return btoa(binStr);
                    }

                    function emitPcmSamples(sampleCount) {
                      if (sampleCount <= 0 || csharpUtteranceEpoch < 0 || typeof window.__ariaEmitSyncedPcm16 !== 'function') return;
                      const aligned = Math.min(640, Math.ceil(sampleCount / 320) * 320);
                      for (let i = sampleCount; i < aligned; i++) outSamples[i] = 0;
                      const view = new Uint8Array(outSamples.buffer, 0, aligned * 2);
                      window.__ariaEmitSyncedPcm16(String(csharpUtteranceEpoch) + ':' + bytesToBase64(view));
                    }

                    const publishReadyIfComplete = () => {
                      if (videoTrackSubscribed && echoSenderArmed && (audioTrackSubscribed || audioFallbackOpened)) {
                        window.__ariaDidReady = true;
                      }
                    };
                    setTimeout(() => {
                      audioFallbackOpened = true;
                      publishReadyIfComplete();
                    }, 4500);

                    viewerRoom.on(LK.RoomEvent.Disconnected, () => {
                      window.__ariaDidDisconnected = true;
                      if (typeof window.__ariaSetSyncedAudioState === 'function') window.__ariaSetSyncedAudioState('closed');
                    });
                    echoRoom.on(LK.RoomEvent.Disconnected, () => { window.__ariaDidDisconnected = true; });

                    viewerRoom.on(LK.RoomEvent.DataReceived, (payload, _participant, _kind, topic) => {
                      const t = String(topic || '');
                      if (t === 'stream-video/started') {
                        if (allowingAudioEpoch === interruptEpoch) {
                          awaitingFreshStreamAfterInterrupt = false;
                          activeVideoStreams++;
                        }
                      } else if (t === 'stream-video/done') {
                        if (activeVideoStreams > 0) activeVideoStreams--;
                        if (activeVideoStreams === 0 && allowingAudioEpoch === interruptEpoch) {
                          tailHoldFrames = 9; // 90ms jitter-buffer drain tail
                        }
                      }
                    });

                    viewerRoom.on(LK.RoomEvent.TrackSubscribed, (track) => {
                      if (track.kind === LK.Track.Kind.Video) {
                        track.attach(videoEl);
                        videoEl.play().catch(() => {});
                        videoTrackSubscribed = true;
                        publishReadyIfComplete();
                      } else if (track.kind === LK.Track.Kind.Audio && !audioTrackSubscribed) {
                        // Attach <audio autoplay muted> so Chromium's WebRTC NetEq jitter buffer pulls & RTCP-syncs audio alongside video!
                        track.attach(audioEl);
                        audioEl.play().catch(() => {});
                        if (typeof MediaStreamTrackProcessor === 'function') {
                          try {
                            const proc = new MediaStreamTrackProcessor({ track: track.mediaStreamTrack });
                            const reader = proc.readable.getReader();
                            audioTrackSubscribed = true;
                            if (typeof window.__ariaSetSyncedAudioState === 'function') {
                              window.__ariaSetSyncedAudioState('ready');
                            }
                            publishReadyIfComplete();
                            (async () => {
                              try {
                                while (true) {
                                  const step = await reader.read();
                                  if (step.done || !step.value) break;
                                  const val = step.value;
                                  const nFrames = val.numberOfFrames;
                                  const sr = val.sampleRate || 48000;
                                  const f32 = new Float32Array(nFrames);
                                  val.copyTo(f32, { planeIndex: 0, format: 'f32-planar' });
                                  val.close();

                                  if (allowingAudioEpoch !== interruptEpoch ||
                                      (awaitingFreshStreamAfterInterrupt && performance.now() < postInterruptDrainUntilMs)) {
                                    outCount = 0;
                                    activeVideoStreams = 0;
                                    signalHoldFrames = 0;
                                    tailHoldFrames = 0;
                                    continue;
                                  }
                                  if (awaitingFreshStreamAfterInterrupt && performance.now() >= postInterruptDrainUntilMs) {
                                    awaitingFreshStreamAfterInterrupt = false;
                                  }

                                  let pk = 0;
                                  for (let i = 0; i < nFrames; i++) {
                                    const abs = Math.abs(f32[i]);
                                    if (abs > pk) pk = abs;
                                  }
                                  if (pk > 0.0018) {
                                    signalHoldFrames = 28; // 280ms natural syllable/word bridge
                                    silentFramesSinceSignal = 0;
                                  } else {
                                    silentFramesSinceSignal++;
                                    if (signalHoldFrames > 0) signalHoldFrames--;
                                    if (silentFramesSinceSignal > 350 && !activeWriter && (window.__ariaPendingOps || 0) === 0) {
                                      activeVideoStreams = 0;
                                    }
                                  }
                                  if (activeVideoStreams === 0 && tailHoldFrames > 0) {
                                    tailHoldFrames--;
                                  }

                                  const gateOpen = activeVideoStreams > 0 || signalHoldFrames > 0 || tailHoldFrames > 0;
                                  if (!gateOpen) {
                                    if (outCount > 0) {
                                      emitPcmSamples(outCount);
                                      outCount = 0;
                                    }
                                    continue;
                                  }

                                  if (sr === 48000 && (nFrames % 3) === 0) {
                                    for (let i = 0; i < nFrames; i += 3) {
                                      const avg = (f32[i] + f32[i + 1] + f32[i + 2]) * 0.33333334;
                                      const s = Math.max(-1, Math.min(1, avg));
                                      outSamples[outCount++] = s < 0 ? (s * 32768) | 0 : (s * 32767) | 0;
                                      if (outCount === 640) {
                                        emitPcmSamples(640);
                                        outCount = 0;
                                      }
                                    }
                                  } else {
                                    const outLen = Math.max(1, Math.round(nFrames * 16000 / sr));
                                    const ratio = sr / 16000;
                                    for (let j = 0; j < outLen; j++) {
                                      const idx = Math.min(nFrames - 1, Math.floor(j * ratio));
                                      const s = Math.max(-1, Math.min(1, f32[idx]));
                                      outSamples[outCount++] = s < 0 ? (s * 32768) | 0 : (s * 32767) | 0;
                                      if (outCount === 640) {
                                        emitPcmSamples(640);
                                        outCount = 0;
                                      }
                                    }
                                  }
                                }
                              } catch {
                              } finally {
                                audioTrackSubscribed = false;
                                if (typeof window.__ariaSetSyncedAudioState === 'function') {
                                  window.__ariaSetSyncedAudioState('closed');
                                }
                              }
                            })();
                          } catch {
                            audioFallbackOpened = true;
                            publishReadyIfComplete();
                          }
                        } else {
                          audioFallbackOpened = true;
                          publishReadyIfComplete();
                        }
                      }
                    });
                    await viewerRoom.connect(host, {{viewerTokJs}});
                    // Disable autoSubscribe on echoRoom so headless Edge NEVER decodes a duplicate 1280x720 video stream!
                    await echoRoom.connect(host, {{echoTokJs}}, { autoSubscribe: false });

                    let activeWriter = null;
                    let utteranceCounter = 0;
                    let audioQueue = Promise.resolve();
                    window.__ariaQueuedBytes = 0;
                    window.__ariaPendingOps = 0;
                    window.__ariaActiveOpStartedAtMs = 0;

                    function withTransportTimeout(promise, ms) {
                      let timer = null;
                      return Promise.race([
                        promise,
                        new Promise((_, reject) => {
                          timer = setTimeout(() => {
                            window.__ariaDidDisconnected = true;
                            reject(new Error('D-ID LiveKit transport timeout'));
                          }, ms);
                        }),
                      ]).finally(() => {
                        if (timer !== null) clearTimeout(timer);
                      });
                    }

                    function enqueueOrderedOp(fn) {
                      window.__ariaPendingOps = (window.__ariaPendingOps || 0) + 1;
                      if (window.__ariaPendingOps === 1) {
                        window.__ariaActiveOpStartedAtMs = Date.now();
                      }
                      audioQueue = audioQueue.then(async () => {
                        window.__ariaActiveOpStartedAtMs = Date.now();
                        try {
                          await fn();
                        } finally {
                          window.__ariaPendingOps = Math.max(0, (window.__ariaPendingOps || 0) - 1);
                          window.__ariaActiveOpStartedAtMs = window.__ariaPendingOps > 0 ? Date.now() : 0;
                        }
                      }).catch(() => {});
                      return audioQueue;
                    }

                    function getAgentIdentities() {
                      const ids = [];
                      for (const p of echoRoom.remoteParticipants.values()) {
                        if (String(p.identity || '').startsWith('agent') || p.kind === 'agent') ids.push(p.identity);
                      }
                      if (ids.length === 0) {
                        for (const p of viewerRoom.remoteParticipants.values()) {
                          if (String(p.identity || '').startsWith('agent') || p.kind === 'agent') ids.push(p.identity);
                        }
                      }
                      return ids;
                    }

                    window.__ariaPushPcm16 = (b64, csEpoch) => {
                      const myEpoch = interruptEpoch;
                      const bin = Uint8Array.from(atob(b64), c => c.charCodeAt(0));
                      if ((window.__ariaQueuedBytes || 0) + bin.length > 960000) {
                        return audioQueue;
                      }
                      window.__ariaQueuedBytes = (window.__ariaQueuedBytes || 0) + bin.length;
                      return enqueueOrderedOp(async () => {
                        let remaining = bin.length;
                        try {
                          if (myEpoch !== interruptEpoch) return;
                          if (!activeWriter) {
                            const w = await withTransportTimeout(echoRoom.localParticipant.streamBytes({
                              name: 'utt-' + (++utteranceCounter),
                              topic: 'did.audio-stream',
                              attributes: { format: 'pcm16', sample_rate: '16000', channels: '1' },
                              destinationIdentities: getAgentIdentities(),
                            }), 4000);
                            window.__ariaActiveOpStartedAtMs = Date.now();
                            if (myEpoch !== interruptEpoch) {
                              try { await withTransportTimeout(w.close(), 2000); } catch {}
                              return;
                            }
                            activeWriter = w;
                            // Arm synced output ONLY after any queued did.interrupt finished AND the new utterance writer opened!
                            if (awaitingFreshStreamAfterInterrupt) {
                              postInterruptDrainUntilMs = Math.max(postInterruptDrainUntilMs, performance.now() + 320);
                            }
                            allowingAudioEpoch = myEpoch;
                            if (typeof csEpoch === 'number') csharpUtteranceEpoch = csEpoch;
                          } else {
                            allowingAudioEpoch = myEpoch;
                            if (typeof csEpoch === 'number') csharpUtteranceEpoch = csEpoch;
                          }
                          if (myEpoch !== interruptEpoch || !activeWriter) return;
                          for (let off = 0; off < bin.length; off += 6400) {
                            if (myEpoch !== interruptEpoch || !activeWriter) return;
                            const chunk = bin.slice(off, Math.min(off + 6400, bin.length));
                            await withTransportTimeout(activeWriter.write(chunk), 4000);
                            remaining -= chunk.length;
                            window.__ariaQueuedBytes = Math.max(0, (window.__ariaQueuedBytes || 0) - chunk.length);
                            window.__ariaActiveOpStartedAtMs = Date.now();
                          }
                        } catch {
                          activeWriter = null;
                        } finally {
                          if (remaining > 0) {
                            window.__ariaQueuedBytes = Math.max(0, (window.__ariaQueuedBytes || 0) - remaining);
                          }
                        }
                      });
                    };

                    window.__ariaKeepAlivePulse = () => {
                      const myEpoch = interruptEpoch;
                      return enqueueOrderedOp(async () => {
                        if (myEpoch !== interruptEpoch || activeWriter) return;
                        try {
                          const kw = await withTransportTimeout(echoRoom.localParticipant.streamBytes({
                            name: 'ka-' + (++utteranceCounter),
                            topic: 'did.audio-stream',
                            attributes: { format: 'pcm16', sample_rate: '16000', channels: '1' },
                            destinationIdentities: getAgentIdentities(),
                          }), 3000);
                          await withTransportTimeout(kw.write(new Uint8Array(640)), 3000);
                          await withTransportTimeout(kw.close(), 2000);
                        } catch {}
                      });
                    };

                    window.__ariaEndUtterance = () => {
                      const myEpoch = interruptEpoch;
                      return enqueueOrderedOp(async () => {
                        if (myEpoch !== interruptEpoch) return;
                        const w = activeWriter;
                        activeWriter = null;
                        if (w) { try { await withTransportTimeout(w.close(), 3000); } catch {} }
                      });
                    };

                    window.__ariaInterrupt = () => {
                      interruptEpoch++;
                      allowingAudioEpoch = -1;
                      csharpUtteranceEpoch = -1;
                      awaitingFreshStreamAfterInterrupt = true;
                      postInterruptDrainUntilMs = performance.now() + 600;
                      activeVideoStreams = 0;
                      signalHoldFrames = 0;
                      tailHoldFrames = 0;
                      outCount = 0;
                      window.__ariaQueuedBytes = 0;
                      return enqueueOrderedOp(async () => {
                        const w = activeWriter;
                        activeWriter = null;
                        if (w) { try { await withTransportTimeout(w.close(), 2000); } catch {} }
                        try { await withTransportTimeout(echoRoom.localParticipant.sendText('{}', { topic: 'did.interrupt' }), 2500); } catch {}
                        postInterruptDrainUntilMs = performance.now() + 320;
                      });
                    };

                    echoSenderArmed = true;
                    publishReadyIfComplete();
                  } catch (err) {
                    window.__ariaDidError = String(err && err.message ? err.message : err);
                  }
                })();
              </script>
            </body></html>
            """;
    }

    public async ValueTask DisposeAsync()
    {
        if (Interlocked.CompareExchange(ref _disposed, 1, 0) != 0)
        {
            return;
        }

        _utteranceCommands.Writer.TryComplete();
        await _cts.CancelAsync().ConfigureAwait(false);
        await _gate.WaitAsync().ConfigureAwait(false);
        try
        {
            await StopCoreAsync().ConfigureAwait(false);
        }
        finally
        {
            _gate.Release();
        }

        if (_readerLoop is not null)
        {
            try { await _readerLoop.ConfigureAwait(false); } catch { }
        }

        if (_commandPumpLoop is not null)
        {
            try { await _commandPumpLoop.ConfigureAwait(false); } catch { }
        }

        if (_watchdogLoop is not null)
        {
            try { await _watchdogLoop.ConfigureAwait(false); } catch { }
        }

        _wsSendGate.Dispose();
        _gate.Dispose();
        _cts.Dispose();
    }
}
