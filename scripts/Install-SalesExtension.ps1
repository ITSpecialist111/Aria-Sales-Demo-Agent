[CmdletBinding()]
param(
    [string] $ResourceGroup = '',
    [string] $VmName = '',
    [string] $BotAppId = '',
    [string] $BotUrl = ''
)
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
$localConfigPath = Join-Path $root 'config\diamond.local.json'
$localCfg = if (Test-Path $localConfigPath) { Get-Content -LiteralPath $localConfigPath -Raw | ConvertFrom-Json } else { $null }
if ([string]::IsNullOrWhiteSpace($ResourceGroup)) { $ResourceGroup = [string]($localCfg.resourceGroup) }
if ([string]::IsNullOrWhiteSpace($VmName)) { $VmName = [string]($localCfg.vmName) }
if ([string]::IsNullOrWhiteSpace($BotAppId)) { $BotAppId = [string]($localCfg.botAppId) }
if ([string]::IsNullOrWhiteSpace($BotUrl)) { $BotUrl = ([string]($localCfg.botUrl)).TrimEnd('/') }
if ([string]::IsNullOrWhiteSpace($ResourceGroup) -or [string]::IsNullOrWhiteSpace($VmName) -or [string]::IsNullOrWhiteSpace($BotAppId) -or [string]::IsNullOrWhiteSpace($BotUrl)) {
    throw 'Populate config/diamond.local.json (from config/diamond.example.json) or pass -ResourceGroup, -VmName, -BotAppId, and -BotUrl.'
}
$hostSettingsJson = (@{
    tenantDomain          = [string]($localCfg.tenantDomain)
    managedIdentityClientId = [string]($localCfg.managedIdentityClientId)
    acsEndpoint           = [string]($localCfg.acsEndpoint)
    acsResourceId         = [string]($localCfg.acsResourceId)
    salesforceMcpUrl      = [string]($localCfg.salesforceMcpUrl)
    salesforceMcpResource = [string]($localCfg.salesforceMcpResource)
} | ConvertTo-Json -Compress)
$hostSettingsB64 = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($hostSettingsJson))
$refBotRoot = Join-Path (Split-Path $root -Parent) 'Aria-Realtime-Teams-Facilitator\src\RtBot'
if (-not (Test-Path $refBotRoot)) { throw "Reference RtBot source not found at $refBotRoot" }

function Replace-Exact([string] $Text, [string] $Old, [string] $New, [string] $Label) {
    $normText = $Text -replace "`r`n", "`n"
    $normOld = $Old -replace "`r`n", "`n"
    $normNew = $New -replace "`r`n", "`n"
    $idx = $normText.IndexOf($normOld, [StringComparison]::Ordinal)
    if ($idx -lt 0) { throw "Anchor not found while preparing $Label" }
    if ($normText.IndexOf($normOld, $idx + $normOld.Length, [StringComparison]::Ordinal) -ge 0) {
        throw "Anchor was not unique while preparing $Label"
    }
    return ($normText.Substring(0, $idx) + $normNew + $normText.Substring($idx + $normOld.Length)) -replace "`n", "`r`n"
}

$tcs = Get-Content -LiteralPath (Join-Path $refBotRoot 'Teams\TeamsCallingService.cs') -Raw
$tcs = Replace-Exact $tcs @"
            new VideoSocketSettings
            {
                StreamDirections = StreamDirection.Recvonly,
                ReceiveColorFormat = VideoColorFormat.NV12,
                MediaType = MediaType.Vbss,
            },
"@ @"
            SalesCallCoordinator.BuildVbssSocketSettings(Client, _logger),
"@ 'TeamsCallingService VBSS socket'
$tcs = Replace-Exact $tcs @"
        foreach (ICall call in args.RemovedResources)
        {
            if (_handlers.TryRemove(call.Id, out CallHandler? handler))
            {
                _logger.LogInformation("Call {CallId} ended; releasing resources.", call.Id);
                handler.Dispose();
            }
        }
"@ @"
        foreach (ICall call in args.RemovedResources)
        {
            CallHandler? handler = null;
            SalesCallCoordinator.RunUnderLifecycleGate(() =>
            {
                SalesCallCoordinator.RecordTerminalCallCore(call.Id);
                _handlers.TryRemove(call.Id, out handler);
            });
            SalesCallCoordinator.DisposeDetachedCall(call.Id);
            if (handler is not null)
            {
                _logger.LogInformation("Call {CallId} ended; releasing resources.", call.Id);
                handler.Dispose();
            }
        }
"@ 'TeamsCallingService DetachCall'
$tcs = Replace-Exact $tcs @"
    public async Task<ICall> JoinMeetingAsync(string joinUrl, CancellationToken cancellationToken)
    {
        (ChatInfo chatInfo, MeetingInfo meetingInfo, string tenantId) = JoinUrlParser.Parse(joinUrl);

        ILocalMediaSession mediaSession = CreateMediaSession();
        _joinUrls[chatInfo.ThreadId!] = joinUrl;

        JoinMeetingParameters parameters = new(chatInfo, meetingInfo, mediaSession)
        {
            TenantId = tenantId,
        };

        // Deliberately no GuestIdentity: joining as a guest puts the bot in the lobby and
        // gives up per-participant audio streams.
        ICall call = await Client.Calls()
            .AddAsync(parameters, Guid.NewGuid(), cancellationToken)
            .ConfigureAwait(false);

        _logger.LogInformation("Joined meeting. callId={CallId} thread={Thread}", call.Id, chatInfo.ThreadId);
        return call;
    }
"@ @"
    public async Task<ICall> JoinMeetingAsync(string joinUrl, CancellationToken cancellationToken)
    {
        if (!SalesCallCoordinator.TryBeginJoin())
        {
            throw new InvalidOperationException("RtBot is draining for a maintenance update; retry joining in a few seconds.");
        }

        try
        {
            (ChatInfo chatInfo, MeetingInfo meetingInfo, string tenantId) = JoinUrlParser.Parse(joinUrl);

            ILocalMediaSession mediaSession = CreateMediaSession();
            _joinUrls[chatInfo.ThreadId!] = joinUrl;

            JoinMeetingParameters parameters = new(chatInfo, meetingInfo, mediaSession)
            {
                TenantId = tenantId,
            };

            ICall call = await Client.Calls()
                .AddAsync(parameters, Guid.NewGuid(), cancellationToken)
                .ConfigureAwait(false);
            SalesCallCoordinator.RegisterPendingCallId(call.Id);

            _logger.LogInformation("Joined meeting. callId={CallId} thread={Thread}", call.Id, chatInfo.ThreadId);
            return call;
        }
        finally
        {
            SalesCallCoordinator.EndJoin();
        }
    }
"@ 'TeamsCallingService JoinMeetingAsync drain guard'
$tcs = Replace-Exact $tcs @"
    private void OnIncomingCall(ICallCollection sender, CollectionEventArgs<ICall> args)
    {
        foreach (ICall call in args.AddedResources)
        {
            _logger.LogInformation(
                "Incoming call {CallId} from {Caller}; answering.",
                call.Id,
                call.Resource?.Source?.Identity?.User?.DisplayName ?? "unknown");

            ILocalMediaSession session = Guid.TryParse(call.Id, out Guid callId)
                ? CreateMediaSession(callId)
                : CreateMediaSession();

            _ = call.AnswerAsync(session).ContinueWith(
                t => _logger.LogError(t.Exception, "Failed to answer call {CallId}.", call.Id),
                TaskContinuationOptions.OnlyOnFaulted);
        }
    }
"@ @"
    private void OnIncomingCall(ICallCollection sender, CollectionEventArgs<ICall> args)
    {
        foreach (ICall call in args.AddedResources)
        {
            if (!SalesCallCoordinator.TryBeginJoin())
            {
                continue;
            }

            _ = AnswerIncomingSafeAsync(call);
        }
    }

    private async Task AnswerIncomingSafeAsync(ICall call)
    {
        try
        {
            _logger.LogInformation(
                "Incoming call {CallId} from {Caller}; answering.",
                call.Id,
                call.Resource?.Source?.Identity?.User?.DisplayName ?? "unknown");

            ILocalMediaSession session = Guid.TryParse(call.Id, out Guid callId)
                ? CreateMediaSession(callId)
                : CreateMediaSession();

            SalesCallCoordinator.RegisterPendingCallId(call.Id);
            await call.AnswerAsync(session).ConfigureAwait(false);
        }
        catch (Exception ex)
        {
            SalesCallCoordinator.UnregisterCallId(call.Id);
            _logger.LogError(ex, "Failed to answer call {CallId}.", call.Id);
        }
        finally
        {
            SalesCallCoordinator.EndJoin();
        }
    }
"@ 'TeamsCallingService OnIncomingCall drain guard'
$tcs = Replace-Exact $tcs @"
            if (!_handlers.TryAdd(call.Id, handler))
            {
                handler.Dispose();
                return;
            }
"@ @"
            handler.BindSalesServices(_services);
            (bool registered, bool isDuplicate) = SalesCallCoordinator.RunUnderLifecycleGate(() =>
            {
                if (_handlers.ContainsKey(call.Id))
                {
                    return (false, true);
                }

                if (!SalesCallCoordinator.TryClaimCallRegistrationCore(call.Id))
                {
                    return (false, false);
                }

                if (!_handlers.TryAdd(call.Id, handler))
                {
                    return (false, true);
                }

                handler.MarkRegisteredOwner();
                return (true, false);
            });

            if (!registered)
            {
                handler.Dispose();
                if (!isDuplicate)
                {
                    _ = call.DeleteAsync();
                }

                return;
            }
"@ 'TeamsCallingService BindSalesServices'
$tcs = Replace-Exact $tcs @"
        catch (Exception ex)
        {
            _logger.LogError(ex, "Failed to attach a handler to call {CallId}.", call.Id);

            if (_handlers.TryRemove(call.Id, out CallHandler? failed))
            {
                failed.Dispose();
            }
        }
"@ @"
        catch (Exception ex)
        {
            CallHandler? failed = null;
            SalesCallCoordinator.RunUnderLifecycleGate(() =>
            {
                SalesCallCoordinator.RecordTerminalCallCore(call.Id);
                _handlers.TryRemove(call.Id, out failed);
            });
            SalesCallCoordinator.DisposeDetachedCall(call.Id);
            _logger.LogError(ex, "Failed to attach a handler to call {CallId}.", call.Id);

            if (failed is not null)
            {
                failed.Dispose();
            }
        }
"@ 'TeamsCallingService AttachHandler catch cleanup'
$tcs = Replace-Exact $tcs @"
        _handlers.Clear();

        if (_client is not null)
"@ @"
        _handlers.Clear();
        await SalesCallCoordinator.AwaitPendingCleanupsAsync(TimeSpan.FromSeconds(10)).ConfigureAwait(false);

        if (_client is not null)
"@ 'TeamsCallingService DisposeAsync await cleanups'

$ch = Get-Content -LiteralPath (Join-Path $refBotRoot 'Teams\CallHandler.cs') -Raw
$ch = Replace-Exact $ch @"
    /// <summary>The live video tile, when the call has a video socket.</summary>
    public VideoTilePump? Tile => _tile;
"@ @"
    /// <summary>The live video tile, when the call has a video socket.</summary>
    public VideoTilePump? Tile => _tile;
    private readonly System.Collections.Concurrent.ConcurrentDictionary<string, byte> _subscribedParticipantIds = new(StringComparer.Ordinal);
    private volatile bool _isRegisteredOwner;
    private IServiceProvider? _salesServices;
    private VbssScreenSharePump? _vbssPump;
    public VbssScreenSharePump? VbssPump => _vbssPump;
    public ICall Call => _call;
    public string? JoinUrl => _joinUrl;
    public OutboundAudioPacer? Pacer => _pacer;
    public VoiceLiveBridge Bridge => _bridge;
    public bool IsDisposed => Volatile.Read(ref _disposed) != 0;
    public void BindSalesServices(IServiceProvider services) => _salesServices = services;
    public void MarkRegisteredOwner() => _isRegisteredOwner = true;
"@ 'CallHandler properties'
$ch = Replace-Exact $ch @"
        ILocalMediaSession media = _call.GetLocalMediaSession();
        _visual = new VisualCapture(media.VideoSockets?.FirstOrDefault(), media.VbssSocket, _logger);
"@ @"
        ILocalMediaSession media = _call.GetLocalMediaSession();
        _visual = new VisualCapture(media.VideoSockets?.FirstOrDefault(), media.VbssSocket, _logger);
        if (SalesCallCoordinator.VbssOutboundSupported)
        {
            _vbssPump = new VbssScreenSharePump(_call, media.VbssSocket, () => SalesCallCoordinator.GetScreenFrameJpeg(_call.Id), _logger);
            _vbssPump.Start();
        }
        if (_salesServices is not null)
        {
            SalesCallCoordinator.AttachCall(this, _salesServices, _logger);
        }
"@ 'CallHandler VbssPump and early AttachCall'
$ch = Replace-Exact $ch @"
        _keepAlive.Dispose();
"@ @"
        _keepAlive.Dispose();
        if (_isRegisteredOwner)
        {
            SalesCallCoordinator.DetachCall(_call.Id);
        }
"@ 'CallHandler Dispose DetachCall'
$ch = Replace-Exact $ch @"
        if (_facilitator.ProactiveTimeChecks && Meeting.Participants.Count > 0 && Meeting.TryClaimOverrun(out AgendaItem? overrun) && overrun is not null)
"@ @"
        if (_facilitator.ProactiveTimeChecks && !SalesCallCoordinator.IsCallMutedOrPaused(_call.Id) && Meeting.Participants.Count > 0 && Meeting.TryClaimOverrun(out AgendaItem? overrun) && overrun is not null)
"@ 'CallHandler overrun mute guard'
$ch = Replace-Exact $ch @"
        if (_facilitator.ProactiveTimeChecks && Meeting.Participants.Count > 0 && Meeting.ScheduledStart is { } start && Meeting.ScheduledEnd is { } end && end > start)
"@ @"
        if (_facilitator.ProactiveTimeChecks && !SalesCallCoordinator.IsCallMutedOrPaused(_call.Id) && Meeting.Participants.Count > 0 && Meeting.ScheduledStart is { } start && Meeting.ScheduledEnd is { } end && end > start)
"@ 'CallHandler halfway mute guard'
$ch = Replace-Exact $ch @"
                if (_tile is not null)
                {
                    await _tile.DisposeAsync().ConfigureAwait(false);
                }
"@ @"
                if (_tile is not null)
                {
                    await _tile.DisposeAsync().ConfigureAwait(false);
                }

                if (_vbssPump is not null)
                {
                    await _vbssPump.DisposeAsync().ConfigureAwait(false);
                }
"@ 'CallHandler VbssPump dispose'
$ch = Replace-Exact $ch @"
        List<(IParticipant P, MediaStream S)> sources = [.. _call.Participants
            .Where(p => p.Resource?.IsInLobby != true && p.Resource?.Info?.Identity?.Application is null)
            .SelectMany(p => (p.Resource?.MediaStreams ?? []).Select(s => (p, s)))
"@ @"
        List<(IParticipant P, MediaStream S)> sources = [.. _call.Participants
            .Where(p => p.Resource?.IsInLobby != true &&
                        p.Resource?.Info?.Identity?.Application is null &&
                        (p.Resource?.Info?.Identity as CommunicationsIdentitySet)?.ApplicationInstance is null &&
                        !SalesCallCoordinator.IsOwnedScreenShareParticipant(_call.Id, p.Resource?.Info?.Identity))
            .SelectMany(p => (p.Resource?.MediaStreams ?? []).Select(s => (p, s)))
"@ 'CallHandler CaptureVisualAsync exclude owned ACS presenter'
$ch = Replace-Exact $ch @"
        ParticipantInfo? info = participant.Resource?.Info;
        if (info?.Identity is not IdentitySet identity || participant.Resource?.IsInLobby == true)
        {
            return;
        }
"@ @"
        ParticipantInfo? info = participant.Resource?.Info;
        if (info?.Identity is IdentitySet ownedCheck &&
            SalesCallCoordinator.IsOwnedScreenShareParticipant(_call.Id, ownedCheck))
        {
            Meeting.RemoveParticipant(participant.Id);
            if (participant.Resource?.IsInLobby == true)
            {
                _ = participant.AdmitFromLobbyAsync(Guid.NewGuid().ToString(), _cts.Token)
                    .ContinueWith(
                        t => _logger.LogWarning(t.Exception, "Could not auto-admit Aria screen-share leg from lobby."),
                        TaskContinuationOptions.OnlyOnFaulted);
            }

            return;
        }

        if (info?.Identity is not IdentitySet identity || participant.Resource?.IsInLobby == true)
        {
            return;
        }
"@ 'CallHandler TrackParticipant exclude and auto-admit owned ACS presenter'
$ch = Replace-Exact $ch @"
        // The roster may already be populated by the time the handler exists.
        foreach (IParticipant participant in _call.Participants)
        {
            TrackParticipant(participant);
        }
"@ @"
        // Subscribe updates on both initial and later-added participants so lobby admissions never slip past DLP!
        foreach (IParticipant participant in _call.Participants)
        {
            SubscribeAndTrackParticipant(participant);
        }
"@ 'CallHandler initial participants subscribe and track'
$ch = Replace-Exact $ch @"
        if (_facilitator.ExternalParticipants == ExternalParticipantPolicy.Leave && external)
        {
            await _bridge.AnnounceAsync(
                "Say that someone from outside the organisation has joined, so you are leaving the meeting.",
                cancellationToken).ConfigureAwait(false);
            await LeaveAsync(cancellationToken).ConfigureAwait(false);
            return;
        }

        if (external == Meeting.IsRestricted)
        {
            return;
        }

        Meeting.IsRestricted = external;
        await _bridge.RefreshSessionAsync(cancellationToken).ConfigureAwait(false);
"@ @"
        if (_facilitator.ExternalParticipants == ExternalParticipantPolicy.Leave && external)
        {
            Meeting.IsRestricted = true;
            SalesCallCoordinator.NotifyRestrictionChanged(_call.Id, true);
            try
            {
                await _bridge.RefreshSessionAsync(cancellationToken).ConfigureAwait(false);
                await _bridge.AnnounceAsync(
                    "Say that someone from outside the organisation has joined, so you are leaving the meeting.",
                    cancellationToken).ConfigureAwait(false);
            }
            catch (Exception ex)
            {
                _logger.LogWarning(ex, "Best-effort refresh/announcement before mandatory external-participant leave failed.");
            }
            finally
            {
                using CancellationTokenSource leaveCts = new(TimeSpan.FromSeconds(12));
                try
                {
                    await LeaveAsync(leaveCts.Token).ConfigureAwait(false);
                }
                catch
                {
                    _ = _call.DeleteAsync();
                }
            }

            return;
        }

        if (external == Meeting.IsRestricted)
        {
            return;
        }

        Meeting.IsRestricted = external;
        SalesCallCoordinator.NotifyRestrictionChanged(_call.Id, external);
        await _bridge.RefreshSessionAsync(cancellationToken).ConfigureAwait(false);
"@ 'CallHandler NotifyRestrictionChanged'
$ch = Replace-Exact $ch @"
        foreach (IParticipant participant in args.AddedResources)
        {
            TrackParticipant(participant);
            _logger.LogInformation(
                "Participant joined: {Name}",
                participant.Resource?.Info?.Identity?.User?.DisplayName ?? "(unknown)");
        }
"@ @"
        foreach (IParticipant participant in args.AddedResources)
        {
            SubscribeAndTrackParticipant(participant);
            _logger.LogInformation(
                "Participant joined: {Name}",
                participant.Resource?.Info?.Identity?.User?.DisplayName ?? "(unknown)");
        }
"@ 'CallHandler participant OnUpdated lobby transition hook'
$ch = Replace-Exact $ch @"
        foreach (IParticipant participant in args.RemovedResources)
        {
            Meeting.RemoveParticipant(participant.Id);
        }
"@ @"
        foreach (IParticipant participant in args.RemovedResources)
        {
            _subscribedParticipantIds.TryRemove(participant.Id, out _);
            Meeting.RemoveParticipant(participant.Id);
        }
"@ 'CallHandler participant removed cleanup'
$ch = Replace-Exact $ch @"
    private void TrackParticipant(IParticipant participant)
"@ @"
    private void SubscribeAndTrackParticipant(IParticipant participant)
    {
        if (_subscribedParticipantIds.TryAdd(participant.Id, 0))
        {
            participant.OnUpdated += (_, _) =>
            {
                TrackParticipant(participant);
                if (_facilitatorLoop is not null)
                {
                    _ = ApplyExternalPolicyAsync(_cts.Token);
                }
            };
        }

        TrackParticipant(participant);
    }

    private void TrackParticipant(IParticipant participant)
"@ 'CallHandler SubscribeAndTrackParticipant helper'
$ch = Replace-Exact $ch @"
        bool posted = await PostToChatAsync(
            $"""
            **{name} (AI facilitator) has joined and is taking notes.**
            Say "{name}" to ask a question out loud, or @mention me here. I'm keeping notes, decisions and action items{(_facilitator.PostRecapOnEnd ? " and will post a recap when the meeting ends" : string.Empty)}. Ask me to leave at any time.{(DashboardUrl is { } dash ? $"\n\n[Open the live dashboard]({dash}) for my insights, skills and findings from your Microsoft 365 data. The link is for people in this meeting only." : string.Empty)}
            """,
            cancellationToken).ConfigureAwait(false);

        AgendaStatus openingAgenda = Meeting.SnapshotAgenda();
        string greetingInstruction = openingAgenda.Current is { } first
            ? $"Introduce yourself in one crisp sentence as {name}, the AI facilitator for '{Meeting.Subject ?? "today's session"}'. Confirm you already have the {openingAgenda.Items.Count}-item agenda from the invite and walk us straight into item 1: '{first.Title}'{(first.Minutes is { } fm ? $" ({fm:0.#} minutes)" : string.Empty)}, inviting the group to kick off. NEVER ask what the agenda is."
            : $"Introduce yourself in one sentence as {name}, the AI facilitator. Say you're taking notes and people can address you by name at any time.";

        await _bridge.AnnounceAsync(greetingInstruction, cancellationToken).ConfigureAwait(false);
"@ @"
        bool posted = await PostToChatAsync(
            $"""
            **{name} — AI Sales, Live Demo & Meeting Teammate — is here.**
            Say "{name}" anytime to jump into a live product demo, bring up Salesforce visuals on screen, check your camera or shared screen, or capture decisions and action items{(_facilitator.PostRecapOnEnd ? " (with a recap when we wrap up)" : string.Empty)}.{(DashboardUrl is { } dash ? $"\n\n[Open the live studio dashboard]({dash}) — for people in this meeting only." : string.Empty)}
            """,
            cancellationToken).ConfigureAwait(false);

        // Single-intro guard: if someone has already started chatting with Aria or Aria is already speaking,
        // never interrupt or follow up with a duplicate formal introduction!
        if (Meeting.RecentTurns(5).Count == 0 && _bridge.Presence == AgentPresence.Ready)
        {
            AgendaStatus openingAgenda = Meeting.SnapshotAgenda();
            string greetingInstruction = openingAgenda.Current is { } first
                ? $"Give one warm, upbeat, natural human hello as {name} — your teammate here on video ready to co-pilot live demos, pull up visuals, and quietly keep track of notes and actions for '{Meeting.Subject ?? "today's session"}'. Mention you've got the agenda ready starting with '{first.Title}'{(first.Minutes is { } fm ? $" ({fm:0.#} min)" : string.Empty)} and ask how they'd like to kick off. Use natural contractions and never introduce yourself twice."
                : $"Give one warm, upbeat, natural human hello as {name} — say hi like an enthusiastic British teammate on video, mention you're ready to jump into live demos, pull up visuals, or jot down key actions whenever they need you, and keep it to one relaxed sentence.";

            await _bridge.AnnounceAsync(greetingInstruction, cancellationToken).ConfigureAwait(false);
        }
"@ 'CallHandler single warm human greeting'
$ch = Replace-Exact $ch @"
        if (identity.User is { } user)
        {
            string? tenant = user.AdditionalData?.TryGetValue("tenantId", out object? t) == true ? t?.ToString() : null;
            if (user is CommunicationsUserIdentity cu && !string.IsNullOrEmpty(cu.TenantId))
            {
                tenant = cu.TenantId;
            }
"@ @"
        if (identity.User is { } user)
        {
            string? tenant = SalesCallCoordinator.ResolveUserTenantId(user);
"@ 'CallHandler Kiota UntypedString tenantId fix'

$vtp = Get-Content -LiteralPath (Join-Path $refBotRoot 'Media\VideoTilePump.cs') -Raw
$vtp = Replace-Exact $vtp @"
    private double _renderMsMax;
"@ @"
    private double _renderMsMax;
    private string? _boundCallId;
    private volatile byte[]? _externalJpeg;
    private byte[]? _externalNv12;
    private byte[]? _externalNv12Source;
    private byte[]? _pipNv12;
    private byte[]? _pipDesktopSource;
    private byte[]? _pipAvatarSource;
    private bool _pipSpeakingSource;
    private long _externalExpiresTicks;

    public void BindCallId(string callId) => Volatile.Write(ref _boundCallId, callId);

    public void SetAvatarFrameJpeg(byte[] jpegBytes)
    {
        if (jpegBytes is { Length: > 0 })
        {
            _externalJpeg = jpegBytes;
            Interlocked.Exchange(ref _externalExpiresTicks, Environment.TickCount64 + 60000);
        }
    }
"@ 'VideoTilePump avatar setter'
$vtp = Replace-Exact $vtp @"
    public byte[]? Snapshot()
    {
        if (_lastPng is not null && _active)
        {
            return _lastPng;
        }

        using FacilitatorTileRenderer renderer = new(1280, 720);
        renderer.Render(_state(), (DateTimeOffset.UtcNow - _started).TotalSeconds);
        return renderer.SnapshotPng();
    }
"@ @"
    public byte[]? Snapshot()
    {
        byte[]? freshAvatar = Environment.TickCount64 < Interlocked.Read(ref _externalExpiresTicks) ? _externalJpeg : null;
        string? boundId = Volatile.Read(ref _boundCallId);
        if (!string.IsNullOrEmpty(boundId))
        {
            var (sharing, desktopJpeg, speaking, _) = RtBot.Teams.SalesCallCoordinator.GetPresenterOverlayState(boundId);
            if (sharing && desktopJpeg is { Length: > 0 })
            {
                return Nv12FrameConverter.ComposeDesktopWithAvatarPipPng(desktopJpeg, freshAvatar, speaking, 1280, 720);
            }
        }

        if (freshAvatar is { Length: > 0 })
        {
            return Nv12FrameConverter.ConvertImageToPng(freshAvatar);
        }

        if (_lastPng is not null && _active)
        {
            return Nv12FrameConverter.ConvertImageToPng(_lastPng);
        }

        using FacilitatorTileRenderer renderer = new(1280, 720);
        renderer.Render(_state(), (DateTimeOffset.UtcNow - _started).TotalSeconds);
        return renderer.SnapshotPng();
    }
"@ 'VideoTilePump Snapshot PiP support'
$vtp = Replace-Exact $vtp @"
                    VideoFormat format = _format;
                    if (_renderer is null || _renderer.Width != format.Width || _renderer.Height != format.Height)
"@ @"
                    VideoFormat format = _format;
                    byte[]? extJpeg = Environment.TickCount64 < Interlocked.Read(ref _externalExpiresTicks) ? _externalJpeg : null;
                    string? boundId = Volatile.Read(ref _boundCallId);
                    if (!string.IsNullOrEmpty(boundId))
                    {
                        var (sharingScreen, desktopJpeg, speaking, orgSensitive) = RtBot.Teams.SalesCallCoordinator.GetPresenterOverlayState(boundId);
                        if (sharingScreen && desktopJpeg is { Length: > 0 })
                        {
                            if (!ReferenceEquals(desktopJpeg, _pipDesktopSource) ||
                                !ReferenceEquals(extJpeg, _pipAvatarSource) ||
                                speaking != _pipSpeakingSource ||
                                _pipNv12 is null ||
                                _pipNv12.Length != format.Width * format.Height * 3 / 2)
                            {
                                var composed = Nv12FrameConverter.ComposeDesktopWithAvatarPip(
                                    desktopJpeg, extJpeg, speaking, format.Width, format.Height, !orgSensitive && (_renders++ % 20) == 0);
                                _pipNv12 = composed.Nv12;
                                _pipDesktopSource = desktopJpeg;
                                _pipAvatarSource = extJpeg;
                                _pipSpeakingSource = speaking;
                                if (!orgSensitive && composed.PreviewPng is not null) _lastPng = composed.PreviewPng;
                                if (orgSensitive) _lastPng = null;
                            }

                            UnmanagedVideoSendBuffer pipBuffer = UnmanagedVideoSendBuffer.Create(
                                _pipNv12, format.Width * format.Height * 3 / 2, format.Width, format, MediaPlatform.GetCurrentTimestamp());
                            try { _socket.Send(pipBuffer); }
                            catch { pipBuffer.Dispose(); throw; }
                            Interlocked.Increment(ref _framesSent);
                            continue;
                        }
                    }

                    if (extJpeg is not null)
                    {
                        if (!ReferenceEquals(extJpeg, _externalNv12Source) || _externalNv12 is null ||
                            _externalNv12.Length != format.Width * format.Height * 3 / 2)
                        {
                            _externalNv12 = Nv12FrameConverter.ConvertImageToNv12(extJpeg, format.Width, format.Height);
                            _externalNv12Source = extJpeg;
                            _lastPng = extJpeg;
                        }

                        UnmanagedVideoSendBuffer extBuffer = UnmanagedVideoSendBuffer.Create(
                            _externalNv12, format.Width * format.Height * 3 / 2, format.Width, format, MediaPlatform.GetCurrentTimestamp());
                        try { _socket.Send(extBuffer); }
                        catch { extBuffer.Dispose(); throw; }
                        Interlocked.Increment(ref _framesSent);
                        continue;
                    }

                    if (_renderer is null || _renderer.Width != format.Width || _renderer.Height != format.Height)
"@ 'VideoTilePump avatar frame pump'

$oap = Get-Content -LiteralPath (Join-Path $refBotRoot 'Media\OutboundAudioPacer.cs') -Raw
$oap = Replace-Exact $oap @"
    private const int MaxLookaheadFrames = 3;
"@ @"
    private const int MaxLookaheadFrames = 5;
    private sealed class AvatarPendingItem
    {
        public required string ItemId;
        public required long FlushEpoch;
        public int RemainingBytes;
    }
"@ 'OutboundAudioPacer lookahead and AvatarPendingItem'
$oap = Replace-Exact $oap @"
    private readonly Queue<byte[]> _pending = new();
"@ @"
    private readonly Queue<byte[]> _pending = new();
    private readonly Queue<string?> _pendingItemIds = new();
    private readonly Queue<AvatarPendingItem> _avatarPendingItems = new();
    private readonly Dictionary<string, long> _itemEnqueuedBytes = new(StringComparer.Ordinal);
    private readonly HashSet<string> _suppressedItemIds = new(StringComparer.Ordinal);
    private readonly Queue<string> _suppressedOrder = new();
    private string? _lastActiveItemId;
    private string? _lastAvatarItemId;
    private long _lastAvatarFlushEpoch = -1;
    private long _flushEpoch;
    private long _avatarInFlightBytes;
    private long _avatarInFlightDeadlineTicks;
    private bool _avatarInputComplete;
"@ 'OutboundAudioPacer per-item tracking fields'
$oap = Replace-Exact $oap @"
    public event Action? PlaybackDrained;
"@ @"
    public event Action? PlaybackDrained;
    private volatile bool _muted;
    private volatile bool _paused;
    private int _leadInSilenceBytesRemaining;
    private long _revocationGeneration;
    public bool IsMuted => _muted;
    public bool IsPaused => _paused;
    public long CurrentGeneration
    {
        get
        {
            lock (_gate)
            {
                return _revocationGeneration;
            }
        }
    }
    public IReadOnlyList<string> LastFlushedUnheardItemIds { get; private set; } = [];
    public Func<int>? LeadInDelayFramesProvider { get; set; }
    public Func<bool>? RouteViaSyncedAvatarProvider { get; set; }
    public event Action<byte[]>? AudioChunkEnqueued;
    public event Action? Flushed;

    public void MarkAvatarInputComplete()
    {
        lock (_gate)
        {
            _avatarInputComplete = true;
            if (_avatarInFlightDeadlineTicks > 0)
            {
                _avatarInFlightDeadlineTicks = Math.Min(_avatarInFlightDeadlineTicks, Environment.TickCount64 + 3500);
            }
        }
    }

    public void ClearSyncedAvatarInFlight()
    {
        lock (_gate)
        {
            _avatarInFlightBytes = 0;
            _avatarInFlightDeadlineTicks = 0;
            _avatarInputComplete = false;
            _avatarPendingItems.Clear();
        }
    }

    public void EnqueueSyncedAvatarAudio(ReadOnlySpan<byte> syncedPcm16k)
    {
        if (syncedPcm16k.IsEmpty)
        {
            return;
        }

        byte[] copy = syncedPcm16k.ToArray();
        lock (_gate)
        {
            if (_muted || _paused)
            {
                return;
            }

            _avatarInFlightBytes = Math.Max(0, _avatarInFlightBytes - copy.Length);
            _avatarInFlightDeadlineTicks = _avatarInFlightBytes > 0 ? Environment.TickCount64 + 5000 : 0;

            int offset = 0;
            while (offset < copy.Length)
            {
                int remaining = copy.Length - offset;
                string? attrItemId;
                long attrEpoch;
                int take = remaining;
                if (_avatarPendingItems.Count > 0)
                {
                    AvatarPendingItem front = _avatarPendingItems.Peek();
                    attrItemId = front.ItemId;
                    attrEpoch = front.FlushEpoch;
                    _lastAvatarItemId = attrItemId;
                    _lastAvatarFlushEpoch = attrEpoch;
                    if (front.RemainingBytes <= remaining)
                    {
                        take = front.RemainingBytes;
                        _avatarPendingItems.Dequeue();
                    }
                    else
                    {
                        front.RemainingBytes -= take;
                    }
                }
                else
                {
                    attrItemId = _lastAvatarItemId;
                    attrEpoch = _lastAvatarFlushEpoch;
                }

                // Strictly require an authorized, non-flushed, non-revoked originating itemId so delayed post-flush
                // or post-restriction CDP packets can NEVER play after Flush() or RevokeAndFlush()!
                if (!string.IsNullOrEmpty(attrItemId) &&
                    attrEpoch == _flushEpoch &&
                    _suppressedItemId != attrItemId &&
                    !_suppressedItemIds.Contains(attrItemId))
                {
                    byte[] slice = offset == 0 && take == copy.Length ? copy : copy.AsSpan(offset, take).ToArray();
                    _pending.Enqueue(slice);
                    _pendingItemIds.Enqueue(attrItemId);
                    _queuedBytes += slice.Length;
                }

                offset += take;
            }
        }
    }

    private void SuppressItemLocked(string? itemId)
    {
        if (string.IsNullOrEmpty(itemId))
        {
            return;
        }

        _suppressedItemId = itemId;
        if (_suppressedItemIds.Add(itemId))
        {
            _suppressedOrder.Enqueue(itemId);
            while (_suppressedOrder.Count > 16)
            {
                _suppressedItemIds.Remove(_suppressedOrder.Dequeue());
            }
        }
    }

    public BargeInResult RevokeAndFlush()
    {
        lock (_gate)
        {
            _revocationGeneration++;
            return FlushCoreLocked();
        }
    }

    public void SetMuted(bool muted)
    {
        lock (_gate)
        {
            _muted = muted;
            if (muted)
            {
                // Do NOT increment _revocationGeneration on mute/pause so subsequent unmute/resume on the same
                // VoiceLiveSession continues playing newly generated responses cleanly!
                FlushCoreLocked();
            }
        }
    }

    public void SetPaused(bool paused)
    {
        lock (_gate)
        {
            _paused = paused;
            if (paused)
            {
                FlushCoreLocked();
            }
        }
    }
"@ 'OutboundAudioPacer mute and events'
$oap = Replace-Exact $oap @"
                return _queuedBytes > 0 || _partial is not null;
"@ @"
                bool hasLocalPending = _leadInSilenceBytesRemaining > 0 || _queuedBytes > 0 || _partial is not null;
                bool avatarSynthesizing = _avatarInFlightBytes > 0 && Environment.TickCount64 < _avatarInFlightDeadlineTicks;
                return hasLocalPending || avatarSynthesizing;
"@ 'OutboundAudioPacer IsSpeaking lead-in and avatar synthesis'
$oap = Replace-Exact $oap @"
    public void Start()
    {
        _pump ??= Task.Factory.StartNew(
            PumpAsync,
            _cts.Token,
            TaskCreationOptions.LongRunning,
            TaskScheduler.Default).Unwrap();
    }
"@ @"
    public void Start()
    {
        if (_pump is not null)
        {
            return;
        }

        TaskCompletionSource done = new(TaskCreationOptions.RunContinuationsAsynchronously);
        _pump = done.Task;
        Thread thread = new(() =>
        {
            try
            {
                PumpHighPriorityLoop();
            }
            finally
            {
                done.TrySetResult();
            }
        })
        {
            IsBackground = true,
            Priority = ThreadPriority.Highest,
            Name = "AriaOutboundAudioPacer",
        };
        thread.Start();
    }
"@ 'OutboundAudioPacer dedicated highest-priority thread'
$oap = Replace-Exact $oap @"
    public void Enqueue(string itemId, ReadOnlySpan<byte> pcm16k)
    {
        if (pcm16k.IsEmpty)
        {
            return;
        }
"@ @"
    public void Enqueue(string itemId, ReadOnlySpan<byte> pcm16k) =>
        _ = TryEnqueueAuthorized(itemId, pcm16k, expectedGeneration: null);

    public bool TryEnqueueAuthorized(string itemId, ReadOnlySpan<byte> pcm16k, long? expectedGeneration)
    {
        if (pcm16k.IsEmpty)
        {
            return false;
        }

        byte[] copy = pcm16k.ToArray();
        bool routeViaAvatar = RouteViaSyncedAvatarProvider?.Invoke() == true;
"@ 'OutboundAudioPacer TryEnqueueAuthorized header'
$oap = Replace-Exact $oap @"
            if (_suppressedItemId == itemId)
            {
                return;
            }

            if (_currentItemId != itemId)
            {
                _currentItemId = itemId;
                _suppressedItemId = null;
                _playedBytes = 0;
                _enqueuedBytes = 0;
            }

            _pending.Enqueue(pcm16k.ToArray());
            _queuedBytes += pcm16k.Length;
            _enqueuedBytes += pcm16k.Length;
        }
    }
"@ @"
            if (_muted || _paused || (expectedGeneration.HasValue && expectedGeneration.Value != _revocationGeneration))
            {
                return false;
            }

            if (_suppressedItemId == itemId || _suppressedItemIds.Contains(itemId))
            {
                return false;
            }

            long totalForItem = (_itemEnqueuedBytes.TryGetValue(itemId, out long prev) ? prev : 0) + copy.Length;
            _itemEnqueuedBytes[itemId] = totalForItem;

            if (routeViaAvatar)
            {
                _avatarPendingItems.Enqueue(new AvatarPendingItem { ItemId = itemId, FlushEpoch = _flushEpoch, RemainingBytes = copy.Length });
                _lastAvatarItemId = itemId;
                _lastAvatarFlushEpoch = _flushEpoch;
                _avatarInputComplete = false;
                _avatarInFlightBytes += copy.Length;
                _avatarInFlightDeadlineTicks = Environment.TickCount64 + 6500;
                if (_currentItemId == itemId)
                {
                    _enqueuedBytes = totalForItem;
                }

                AudioChunkEnqueued?.Invoke(copy);
                return true;
            }

            _avatarInFlightBytes = 0;
            _avatarInFlightDeadlineTicks = 0;
            _avatarPendingItems.Clear();

            bool startingFreshUtterance = _queuedBytes == 0 && _partial is null && _leadInSilenceBytesRemaining == 0;
            bool isNewItemBoundary = !string.Equals(_lastActiveItemId, itemId, StringComparison.Ordinal);
            if (startingFreshUtterance && isNewItemBoundary)
            {
                _currentItemId = itemId;
                _lastActiveItemId = itemId;
                _suppressedItemId = null;
                _playedBytes = 0;
                _enqueuedBytes = 0;
                if (LeadInDelayFramesProvider?.Invoke() is int leadFrames and > 0)
                {
                    _leadInSilenceBytesRemaining = Math.Clamp(leadFrames, 0, 45) * AudioConstants.FrameSizeBytes;
                }
            }
            else if (startingFreshUtterance)
            {
                // Mid-item underrun for the same itemId: preserve _playedBytes and do NOT insert mid-sentence silence!
                _currentItemId = itemId;
            }
            else if (isNewItemBoundary)
            {
                _lastActiveItemId = itemId;
            }

            _pending.Enqueue(copy);
            _pendingItemIds.Enqueue(itemId);
            _queuedBytes += copy.Length;
            if (_currentItemId == itemId)
            {
                _enqueuedBytes = totalForItem;
            }

            AudioChunkEnqueued?.Invoke(copy);
            return true;
        }
    }
"@ 'OutboundAudioPacer atomic generation and mute check under lock'
$oap = Replace-Exact $oap @"
    public BargeInResult Flush()
    {
        lock (_gate)
        {
            _pending.Clear();
            _partial = null;
            _partialOffset = 0;
            _queuedBytes = 0;

            // Truncating past what the service actually produced is an error, so the played
            // figure is clamped to the audio received for this item.
            long played = Math.Min(_playedBytes, _enqueuedBytes);
            BargeInResult result = new(_currentItemId, AudioConstants.DurationOf(played));

            // A hard cut mid-waveform clicks. Ramp the last sample to silence over one frame.
            // This frame is not part of the model's output, so it is not counted as played.
            if (_lastSample != 0)
            {
                _pending.Enqueue(BuildFadeOutFrame(_lastSample));
                _queuedBytes += AudioConstants.FrameSizeBytes;
            }

            _suppressedItemId = _currentItemId;
            _currentItemId = null;
            _playedBytes = 0;
            _enqueuedBytes = 0;
            _nextTimestampTicks = 0;
            return result;
        }
    }
"@ @"
    public BargeInResult Flush()
    {
        lock (_gate)
        {
            return FlushCoreLocked();
        }
    }

    private BargeInResult FlushCoreLocked()
    {
        string? activeItem = _currentItemId;
            List<string> unheard = [];
            foreach (string? queuedId in _pendingItemIds)
            {
                if (string.IsNullOrEmpty(queuedId))
                {
                    continue;
                }

                activeItem ??= queuedId;
                if (queuedId != activeItem && !unheard.Contains(queuedId, StringComparer.Ordinal))
                {
                    unheard.Add(queuedId);
                }
            }

            foreach (AvatarPendingItem avItem in _avatarPendingItems)
            {
                activeItem ??= avItem.ItemId;
                if (avItem.ItemId != activeItem && !unheard.Contains(avItem.ItemId, StringComparer.Ordinal))
                {
                    unheard.Add(avItem.ItemId);
                }
            }

            _pending.Clear();
            _pendingItemIds.Clear();
            _avatarPendingItems.Clear();
            _flushEpoch++;
            _avatarInFlightBytes = 0;
            _avatarInFlightDeadlineTicks = 0;
            _avatarInputComplete = false;
            _lastAvatarItemId = null;
            _lastAvatarFlushEpoch = -1;
            _partial = null;
            _partialItemId = null;
            _partialOffset = 0;
            _queuedBytes = 0;

            long activeEnqueued = activeItem is not null && _itemEnqueuedBytes.TryGetValue(activeItem, out long eq)
                ? eq
                : _enqueuedBytes;
            _itemEnqueuedBytes.Clear();

            // Truncating past what the service actually produced is an error, so the played
            // figure is clamped to the audio received for the active item.
            long played = Math.Min(_playedBytes, activeEnqueued);
            BargeInResult result = new(activeItem, AudioConstants.DurationOf(played));
            LastFlushedUnheardItemIds = unheard;

            SuppressItemLocked(activeItem);
            foreach (string uid in unheard)
            {
                SuppressItemLocked(uid);
            }

            // A hard cut mid-waveform clicks. Ramp the last sample to silence over one frame.
            // This frame is not part of the model's output, so it is not counted as played.
            if (_lastSample != 0)
            {
                _pending.Enqueue(BuildFadeOutFrame(_lastSample));
                _pendingItemIds.Enqueue(null);
                _queuedBytes += AudioConstants.FrameSizeBytes;
            }

            _leadInSilenceBytesRemaining = 0;
            _lastActiveItemId = null;
            _currentItemId = null;
            _playedBytes = 0;
            _enqueuedBytes = 0;
            _nextTimestampTicks = 0;
            Flushed?.Invoke();
            return result;
        }
"@ 'OutboundAudioPacer flush per-item accounting'
$oap = Replace-Exact $oap @"
    private async Task PumpAsync()
    {
        Stopwatch clock = Stopwatch.StartNew();
        long framesEmitted = 0;
        bool wasSpeaking = false;

        while (!_cts.IsCancellationRequested)
        {
            try
            {
                long framesDue = clock.ElapsedMilliseconds / AudioConstants.FrameDurationMs;
                long deficit = framesDue - framesEmitted;

                if (deficit > MaxLookaheadFrames)
                {
                    // Woke up late. Skip ahead rather than emitting a burst, which would
                    // desynchronise the playback clock from what the meeting actually hears.
                    framesEmitted = framesDue - MaxLookaheadFrames;
                    deficit = MaxLookaheadFrames;
                }

                for (long i = 0; i < deficit; i++)
                {
                    if (!TryEmitFrame())
                    {
                        break;
                    }

                    framesEmitted++;
                }

                bool speaking = IsSpeaking;
                if (wasSpeaking && !speaking)
                {
                    PlaybackDrained?.Invoke();
                }

                wasSpeaking = speaking;

                if (!speaking)
                {
                    // Nothing to send: keep the frame counter aligned with wall clock so the
                    // next utterance does not start with a burst, and drop the presentation
                    // clock so the next frame is stamped now rather than where silence began.
                    framesEmitted = clock.ElapsedMilliseconds / AudioConstants.FrameDurationMs;
                    _nextTimestampTicks = 0;
                }

                await Task.Delay(5, _cts.Token).ConfigureAwait(false);
            }
            catch (OperationCanceledException)
            {
                return;
            }
            catch (Exception ex)
            {
                _logger.LogError(ex, "Outbound audio pump iteration failed.");
                await Task.Delay(20, CancellationToken.None).ConfigureAwait(false);
            }
        }
    }
"@ @"
    private void PumpHighPriorityLoop()
    {
        Stopwatch clock = Stopwatch.StartNew();
        long framesEmitted = 0;
        bool wasSpeaking = false;
        bool hadLocalAudio = false;

        while (!_cts.IsCancellationRequested)
        {
            try
            {
                long framesDue = clock.ElapsedMilliseconds / AudioConstants.FrameDurationMs;
                long deficit = framesDue - framesEmitted;

                if (deficit > MaxLookaheadFrames)
                {
                    framesEmitted = framesDue - MaxLookaheadFrames;
                    deficit = MaxLookaheadFrames;
                }

                bool emittedAny = false;
                for (long i = 0; i < deficit; i++)
                {
                    if (!TryEmitFrame())
                    {
                        break;
                    }

                    emittedAny = true;
                    framesEmitted++;
                }

                bool localPendingNow;
                lock (_gate)
                {
                    localPendingNow = _leadInSilenceBytesRemaining > 0 || _queuedBytes > 0 || _partial is not null;
                    if (hadLocalAudio && !localPendingNow && _avatarInputComplete)
                    {
                        _avatarInFlightBytes = 0;
                        _avatarInFlightDeadlineTicks = 0;
                        _avatarPendingItems.Clear();
                    }
                }

                hadLocalAudio = localPendingNow || emittedAny;

                bool speaking = IsSpeaking;
                if (wasSpeaking && !speaking)
                {
                    PlaybackDrained?.Invoke();
                }

                wasSpeaking = speaking;

                if (!localPendingNow && !emittedAny)
                {
                    framesEmitted = clock.ElapsedMilliseconds / AudioConstants.FrameDurationMs;
                    _nextTimestampTicks = 0;
                }

                Thread.Sleep(2);
            }
            catch (Exception ex)
            {
                _logger.LogError(ex, "Outbound audio pump iteration failed.");
                Thread.Sleep(15);
            }
        }
    }
"@ 'OutboundAudioPacer dedicated high-priority loop'
$oap = Replace-Exact $oap @"
        lock (_gate)
        {
            filled = FillFrame(frame);
            if (filled == 0)
            {
                return false;
            }

            // Only the bytes that came from the model count towards playback position;
            // the rest of the frame is silence padding this class invented.
            _playedBytes += filled;
            _lastSample = filled >= 2
                ? BitConverter.ToInt16(frame, filled - 2)
                : (short)0;
        }

        long timestamp = _nextTimestampTicks == 0
            ? MediaPlatform.GetCurrentTimestamp()
            : _nextTimestampTicks;
        _nextTimestampTicks = timestamp + AudioConstants.FrameDurationTicks;

        UnmanagedAudioSendBuffer buffer = UnmanagedAudioSendBuffer.Create(frame, AudioFormat.Pcm16K, timestamp);

        try
        {
            _audioSocket.Send(buffer);
        }
        catch (Exception ex)
        {
            // The platform never took ownership, so this is the only chance to free it.
            buffer.Dispose();
            _logger.LogWarning(ex, "audioSocket.Send failed; dropping frame.");
        }

        return true;
"@ @"
        lock (_gate)
        {
            if (_muted || _paused)
            {
                return false;
            }

            if (_leadInSilenceBytesRemaining > 0 && (_queuedBytes > 0 || _partial is not null))
            {
                _leadInSilenceBytesRemaining -= Math.Min(_leadInSilenceBytesRemaining, AudioConstants.FrameSizeBytes);
                _lastSample = 0;
            }
            else
            {
                filled = FillFrame(frame, out bool countAsModelSpeech);
                if (filled == 0)
                {
                    _leadInSilenceBytesRemaining = 0;
                    return false;
                }

                // Only the bytes that came from the model count towards playback position;
                // synthetic fade-out frames and silence padding are excluded.
                if (countAsModelSpeech)
                {
                    _playedBytes += filled;
                }

                _lastSample = filled >= 2
                    ? BitConverter.ToInt16(frame, filled - 2)
                    : (short)0;
            }

            long timestamp = _nextTimestampTicks == 0
                ? MediaPlatform.GetCurrentTimestamp()
                : _nextTimestampTicks;
            _nextTimestampTicks = timestamp + AudioConstants.FrameDurationTicks;

            UnmanagedAudioSendBuffer buffer = UnmanagedAudioSendBuffer.Create(frame, AudioFormat.Pcm16K, timestamp);

            try
            {
                _audioSocket.Send(buffer);
            }
            catch (Exception ex)
            {
                // The platform never took ownership, so this is the only chance to free it.
                buffer.Dispose();
                _logger.LogWarning(ex, "audioSocket.Send failed; dropping frame.");
            }
        }

        return true;
"@ 'OutboundAudioPacer TryEmitFrame atomic send under lock'
$oap = Replace-Exact $oap @"
    private int FillFrame(byte[] frame)
    {
        int written = 0;

        while (written < frame.Length)
        {
            if (_partial is null)
            {
                if (_pending.Count == 0)
                {
                    break;
                }

                _partial = _pending.Dequeue();
                _partialOffset = 0;
            }

            int available = _partial.Length - _partialOffset;
"@ @"
    private string? _partialItemId;

    private int FillFrame(byte[] frame, out bool countAsModelSpeech)
    {
        int written = 0;
        countAsModelSpeech = false;

        while (written < frame.Length)
        {
            if (_partial is null)
            {
                if (_pending.Count == 0)
                {
                    break;
                }

                string? nextItemId = _pendingItemIds.Peek();
                if (written > 0 && nextItemId != _partialItemId)
                {
                    // Emit current item's tail frame cleanly before switching item accounting on the next 20ms tick.
                    break;
                }

                _partial = _pending.Dequeue();
                _partialItemId = _pendingItemIds.Dequeue();
                _partialOffset = 0;

                if (_partialItemId is not null && _partialItemId != _currentItemId)
                {
                    if (_currentItemId is not null)
                    {
                        _itemEnqueuedBytes.Remove(_currentItemId);
                    }

                    _currentItemId = _partialItemId;
                    _playedBytes = 0;
                    _enqueuedBytes = _itemEnqueuedBytes.TryGetValue(_partialItemId, out long eq) ? eq : _partial.Length;
                }
            }

            if (_partialItemId is not null)
            {
                countAsModelSpeech = true;
            }

            int available = _partial.Length - _partialOffset;
"@ 'OutboundAudioPacer FillFrame per-item transition'

$mts = Get-Content -LiteralPath (Join-Path $refBotRoot 'Facilitator\MeetingToolset.cs') -Raw
$mts = Replace-Exact $mts @"
                MeetingNotes notes = _meeting.SnapshotNotes();
                JsonObject result = new()
                {
                    ["briefing"] = _meeting.RenderBriefing(),
                    ["talk_time_minutes"] = new JsonObject(notes.TalkTime.Select(kv =>
                        KeyValuePair.Create(kv.Key, (JsonNode?)Math.Round(kv.Value.TotalMinutes, 1)))),
                };
"@ @"
                MeetingNotes notes = _meeting.SnapshotNotes();
                bool restricted = _meeting.IsRestricted || _meeting.HasExternalParticipants;
                string safeBriefing = restricted
                    ? $"Meeting: {(string.IsNullOrWhiteSpace(_meeting.Subject) ? "(untitled)" : _meeting.Subject)}\nElapsed: {(int)_meeting.Elapsed.TotalMinutes} min\nPresent: {string.Join(", ", _meeting.Participants.Select(p => p.IsExternal ? $"{p.Name} (external)" : p.Name))}\nExternal participant present: pre-arrival internal notes are withheld."
                    : _meeting.RenderBriefing();
                JsonObject result = new()
                {
                    ["briefing"] = safeBriefing,
                    ["talk_time_minutes"] = restricted
                        ? new JsonObject()
                        : new JsonObject(notes.TalkTime.Select(kv =>
                            KeyValuePair.Create(kv.Key, (JsonNode?)Math.Round(kv.Value.TotalMinutes, 1)))),
                };
"@ 'MeetingToolset get_meeting_status restricted projection'
$mts = Replace-Exact $mts @"
            const string sourceSchema = "\"source\":{\"type\":\"string\",\"enum\":[\"camera\",\"screen\"],\"description\":\"camera: something physically held up to the speaker's webcam (paper, whiteboard, object). screen: another participant's active Teams screen share.\"}";

            Add(
                "look_at",
                "Look at another participant's active Teams screen share or physical webcam object. NEVER use look_at when someone refers to insights, playbooks, policies, skills, actions or notes 'on screen' or 'on the board' — that means YOUR OWN video tile HUD, which is already in your briefing and get_meeting_status.",
"@ @"
            const string sourceSchema = "\"source\":{\"type\":\"string\",\"enum\":[\"camera\",\"screen\"],\"description\":\"camera: a human participant's live Teams webcam video (use whenever asked 'can you see me?', how someone looks, what they are wearing/holding/doing, or an object held up to their webcam). screen: another human participant's active Teams screen share.\"}";

            Add(
                "look_at",
                "Look at a human participant on their live Teams webcam (whenever asked 'can you see me?', what they are doing/wearing/holding, or their expression) or look at another participant's active Teams screen share. NEVER say you cannot see someone without calling look_at(source: 'camera') first!",
"@ 'MeetingToolset look_at live participant webcam support'
$mts = Replace-Exact $mts @"
        Add(
            "leave_meeting",
            "Leave the meeting. Only when explicitly asked to leave.",
            """{"type":"object","properties":{}}""",
            async (_, ct) =>
            {
                await _actions.LeaveAsync(ct).ConfigureAwait(false);
                return Ok("Leaving.");
            });
    }
"@ @"
        Add(
            "leave_meeting",
            "Leave the meeting. Only when explicitly asked to leave.",
            """{"type":"object","properties":{}}""",
            async (_, ct) =>
            {
                await _actions.LeaveAsync(ct).ConfigureAwait(false);
                return Ok("Leaving.");
            });

        RtBot.Teams.SalesCallCoordinator.RegisterPerCallTools(_meeting.CallId, this);
    }

    public void RegisterPerCallTool(
        string name,
        string description,
        string schema,
        Func<JsonElement, CancellationToken, Task<string>> handler,
        bool accessesOrganisationData = false) =>
        Add(name, description, schema, handler, accessesOrganisationData: accessesOrganisationData);
"@ 'MeetingToolset per-call sales tools'

$dc = Get-Content -LiteralPath (Join-Path $refBotRoot 'Controllers\DiagnosticsController.cs') -Raw
$dc = Replace-Exact $dc @"
            voice = _voice.VoiceName,
"@ @"
            voice = _calling.ActiveHandlers.FirstOrDefault()?.Bridge.ActiveVoiceSummary ?? "en-GB-Emily:MAI-Voice-2.1-Flash (style=excited)",
"@ 'DiagnosticsController active MAI-Voice-2.1-Flash summary'

$bundle = @{
    'Teams\TeamsCallingService.cs' = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($tcs))
    'Teams\CallHandler.cs'         = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($ch))
    'Media\VideoTilePump.cs'       = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($vtp))
    'Media\OutboundAudioPacer.cs'  = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($oap))
    'Voice\VoiceLiveBridge.cs'     = [Convert]::ToBase64String([IO.File]::ReadAllBytes((Join-Path $root 'integrations\rtbot\VoiceLiveBridge.cs')))
    'Facilitator\MeetingToolset.cs'= [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($mts))
    'Controllers\DiagnosticsController.cs' = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($dc))
    'Media\Nv12FrameConverter.cs'  = [Convert]::ToBase64String([IO.File]::ReadAllBytes((Join-Path $root 'integrations\rtbot\Nv12FrameConverter.cs')))
    'Media\VbssScreenSharePump.cs' = [Convert]::ToBase64String([IO.File]::ReadAllBytes((Join-Path $root 'integrations\rtbot\VbssScreenSharePump.cs')))
    'Media\EdgeDesktopSession.cs'  = [Convert]::ToBase64String([IO.File]::ReadAllBytes((Join-Path $root 'integrations\rtbot\EdgeDesktopSession.cs')))
    'Media\DidEchoSessionBridge.cs'= [Convert]::ToBase64String([IO.File]::ReadAllBytes((Join-Path $root 'integrations\rtbot\DidEchoSessionBridge.cs')))
    'Media\AcsScreenShareBridge.cs'= [Convert]::ToBase64String([IO.File]::ReadAllBytes((Join-Path $root 'integrations\rtbot\AcsScreenShareBridge.cs')))
    'Observability\NeuralTelemetryHub.cs' = [Convert]::ToBase64String([IO.File]::ReadAllBytes((Join-Path $root 'integrations\rtbot\NeuralTelemetryHub.cs')))
    'Teams\SalesCallCoordinator.cs'= [Convert]::ToBase64String([IO.File]::ReadAllBytes((Join-Path $root 'integrations\rtbot\SalesCallCoordinator.cs')))
    'Teams\CopilotforceReportRenderer.cs' = [Convert]::ToBase64String([IO.File]::ReadAllBytes((Join-Path $root 'integrations\rtbot\CopilotforceReportRenderer.cs')))
    'Controllers\SalesController.cs'= [Convert]::ToBase64String([IO.File]::ReadAllBytes((Join-Path $root 'integrations\rtbot\SalesController.cs')))
    'skills\profiles\default.md'   = [Convert]::ToBase64String([IO.File]::ReadAllBytes((Join-Path $root 'integrations\rtbot\skills\profiles\default.md')))
    'skills\human-conversation\SKILL.md' = [Convert]::ToBase64String([IO.File]::ReadAllBytes((Join-Path $root 'integrations\rtbot\skills\human-conversation\SKILL.md')))
}
$bundleB64 = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes(($bundle | ConvertTo-Json -Compress)))

$token = az account get-access-token --resource "api://$BotAppId" --query accessToken -o tsv
if ($LASTEXITCODE -ne 0) { throw 'Operator authentication failed.' }
$headers = @{ Authorization = "Bearer $token" }
$base = $BotUrl
$diagnostics = Invoke-RestMethod "$base/api/diagnostics" -Headers $headers -TimeoutSec 30
if ($diagnostics.activeCalls -ne 0) { throw 'Refusing to restart Aria while a meeting is active.' }
$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'

$stageScript = @"
`$ErrorActionPreference = 'Stop'
`$stamp = '$stamp'
`$backup = "C:\rtbot\sales-backups\`$stamp"
New-Item -ItemType Directory -Path `$backup -Force | Out-Null
`$srcRoot = 'C:\rtbot\src\RtBot'
`$filesMap = ([Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('$bundleB64')) | ConvertFrom-Json)
`$created = @()
`$overwritten = @()
function Restore-Source {
    foreach (`$rel in `$overwritten) {
        Copy-Item -LiteralPath (Join-Path `$backup `$rel) -Destination (Join-Path `$srcRoot `$rel) -Force
    }
    foreach (`$rel in `$created) {
        `$p = Join-Path `$srcRoot `$rel
        if (Test-Path `$p) { Remove-Item -LiteralPath `$p -Force }
    }
}
try {
    foreach (`$prop in `$filesMap.PSObject.Properties) {
        `$rel = `$prop.Name
        `$dest = Join-Path `$srcRoot `$rel
        `$bkp = Join-Path `$backup `$rel
        `$bkpDir = Split-Path `$bkp -Parent
        New-Item -ItemType Directory -Path `$bkpDir -Force | Out-Null
        `$destDir = Split-Path `$dest -Parent
        New-Item -ItemType Directory -Path `$destDir -Force | Out-Null
        if (Test-Path `$dest) {
            Copy-Item -LiteralPath `$dest -Destination `$bkp -Force
            `$overwritten += `$rel
        } else {
            `$created += `$rel
        }
        [IO.File]::WriteAllBytes(`$dest, [Convert]::FromBase64String(`$prop.Value))
    }
    `$hadBundle = Test-Path 'C:\rtbot\state\acs-calling-bundle.js'
    if (`$hadBundle) {
        Copy-Item -LiteralPath 'C:\rtbot\state\acs-calling-bundle.js' -Destination "`$backup\acs-calling-bundle.js" -Force
    }
    [IO.File]::WriteAllText("`$backup\manifest.json", (@{ created = `$created; overwritten = `$overwritten; hadBundle = `$hadBundle } | ConvertTo-Json -Compress))
} catch {
    Restore-Source
    throw
}
`$log = "C:\rtbot\logs\sales-build-`$stamp.log"
& 'C:\Program Files\dotnet\dotnet.exe' build 'C:\rtbot\src\RtBot\RtBot.csproj' --configuration Release --no-restore *> `$log
if (`$LASTEXITCODE -ne 0) {
    Get-Content `$log | Select-String 'error' | Select-Object -Last 20 | ForEach-Object { Write-Output `$_.Line }
    Restore-Source
    throw 'Build failed; source rolled back. Running service unchanged.'
}
`$binary = 'C:\rtbot\src\RtBot\bin\Release\net10.0-windows\win-x64\RtBot.dll'
if (-not (Test-Path `$binary)) {
    Restore-Source
    throw 'Build output missing. Running service unchanged.'
}
Write-Output "SALES_EXTENSION_BUILT; backup=`$backup"
"@

$swapScript = @"
`$ErrorActionPreference = 'Stop'
`$stamp = '$stamp'
`$backup = "C:\rtbot\sales-backups\`$stamp"
`$srcRoot = 'C:\rtbot\src\RtBot'
`$manifest = Get-Content -LiteralPath "`$backup\manifest.json" -Raw | ConvertFrom-Json
function Restore-Source([bool] `$IncludeBundle = `$false) {
    foreach (`$rel in @(`$manifest.overwritten)) {
        if (`$rel) { Copy-Item -LiteralPath (Join-Path `$backup `$rel) -Destination (Join-Path `$srcRoot `$rel) -Force }
    }
    foreach (`$rel in @(`$manifest.created)) {
        if (`$rel) {
            `$p = Join-Path `$srcRoot `$rel
            if (Test-Path `$p) { Remove-Item -LiteralPath `$p -Force }
        }
    }
    if (`$IncludeBundle) {
        if (`$manifest.PSObject.Properties['hadBundle'] -and -not `$manifest.hadBundle) {
            if (Test-Path 'C:\rtbot\state\acs-calling-bundle.js') {
                Remove-Item -LiteralPath 'C:\rtbot\state\acs-calling-bundle.js' -Force
            }
        } elseif (Test-Path "`$backup\acs-calling-bundle.js") {
            Copy-Item -LiteralPath "`$backup\acs-calling-bundle.js" -Destination 'C:\rtbot\state\acs-calling-bundle.js' -Force
        }
        if (Test-Path "`$backup\runtime-skills-manifest.json") {
            `$rtm = Get-Content -LiteralPath "`$backup\runtime-skills-manifest.json" -Raw | ConvertFrom-Json
            foreach (`$entry in @(`$rtm)) {
                if (`$entry.existed) {
                    Copy-Item -LiteralPath `$entry.backupPath -Destination `$entry.targetPath -Force
                } elseif (Test-Path `$entry.targetPath) {
                    Remove-Item -LiteralPath `$entry.targetPath -Force
                }
            }
        }
    }
}
function Stop-Aria {
    Add-Type -AssemblyName System.ServiceProcess
    `$service = Get-CimInstance Win32_Service -Filter "Name='RtBot'" -OperationTimeoutSec 10
    `$serviceProcessId = [int]`$service.ProcessId
    `$expectedRtBotExe = (`$service.PathName -like '*C:\rtbot\app\RtBot.exe*')
    `$sc = [System.ServiceProcess.ServiceController]::new('RtBot')
    try {
        if (`$sc.Status -ne [System.ServiceProcess.ServiceControllerStatus]::Stopped -and
            `$sc.Status -ne [System.ServiceProcess.ServiceControllerStatus]::StopPending) {
            `$sc.Stop()
        }
        try {
            `$sc.WaitForStatus([System.ServiceProcess.ServiceControllerStatus]::Stopped, [TimeSpan]::FromSeconds(30))
        } catch [System.ServiceProcess.TimeoutException] {
        }
    } finally {
        `$sc.Dispose()
    }
    if (`$serviceProcessId -gt 0) {
        `$process = Get-Process -Id `$serviceProcessId -ErrorAction SilentlyContinue
        if (`$process -and -not `$process.WaitForExit(5000)) {
            if (-not `$expectedRtBotExe -or `$process.ProcessName -ne 'RtBot') {
                throw 'Refusing to terminate an unexpected service process.'
            }
            Stop-Process -Id `$serviceProcessId -Force
            if (-not `$process.WaitForExit(15000)) { throw 'RtBot did not release its process after stopping.' }
        }
    }
}
`$binary = 'C:\rtbot\src\RtBot\bin\Release\net10.0-windows\win-x64\RtBot.dll'
`$serviceStopped = `$false
try {
    if ('__LEASE_TOKEN__'.Length -gt 0) {
        `$renewBody = @{ leaseToken = '__LEASE_TOKEN__' } | ConvertTo-Json -Compress
        `$renew = Invoke-RestMethod '$base/api/sales/drain-renew' -Method Post -ContentType 'application/json' -Body `$renewBody -TimeoutSec 10
        if (-not `$renew.valid) {
            throw 'Drain lease expired or active calls detected immediately before service stop; aborting swap safely.'
        }
    }
    Copy-Item 'C:\rtbot\app\RtBot.dll' "`$backup\RtBot.dll" -Force
    `$serviceStopped = `$true
    Stop-Aria
    New-Item -ItemType Directory -Path 'C:\rtbot\state' -Force | Out-Null
    [IO.File]::WriteAllBytes('C:\rtbot\state\sales-host.json', [Convert]::FromBase64String('$hostSettingsB64'))
    Copy-Item `$binary 'C:\rtbot\app\RtBot.dll' -Force
    `$rtSkillEntries = @()
    `$rtIdx = 0
    foreach (`$skillRel in @('profiles\default.md', 'human-conversation\SKILL.md')) {
        `$builtSkill = Join-Path 'C:\rtbot\src\RtBot\skills' `$skillRel
        if (Test-Path `$builtSkill) {
            foreach (`$targetSkillsRoot in @('C:\rtbot\app\skills', 'C:\rtbot\skills')) {
                `$targetFile = Join-Path `$targetSkillsRoot `$skillRel
                `$bkpSkill = Join-Path "`$backup\runtime-skills" ("s" + (`$rtIdx++) + ".md")
                New-Item -ItemType Directory -Path (Split-Path `$bkpSkill -Parent) -Force | Out-Null
                `$existed = Test-Path `$targetFile
                if (`$existed) {
                    Copy-Item -LiteralPath `$targetFile -Destination `$bkpSkill -Force
                }
                `$rtSkillEntries += @{ existed = `$existed; targetPath = `$targetFile; backupPath = `$bkpSkill }
                [IO.File]::WriteAllText("`$backup\runtime-skills-manifest.json", (`$rtSkillEntries | ConvertTo-Json -Compress))
                New-Item -ItemType Directory -Path (Split-Path `$targetFile -Parent) -Force | Out-Null
                Copy-Item -LiteralPath `$builtSkill -Destination `$targetFile -Force
            }
        }
    }
    Start-Service RtBot
    `$online = `$false
    for (`$attempt = 0; `$attempt -lt 12; `$attempt++) {
        Start-Sleep 5
        try {
            Invoke-RestMethod '$base/api/health' -TimeoutSec 5 | Out-Null
            `$online = `$true
            break
        } catch { Write-Output 'Waiting for Aria health after restart.' }
    }
    if (-not `$online) { throw 'Health did not recover; restoring prior assembly.' }
    Write-Output "SALES_EXTENSION_INSTALLED; backup=`$backup"
} catch {
    `$installError = `$_
    try {
        if (`$serviceStopped) {
            Stop-Aria
            if (Test-Path "`$backup\RtBot.dll") {
                Copy-Item "`$backup\RtBot.dll" 'C:\rtbot\app\RtBot.dll' -Force
            }
            Restore-Source -IncludeBundle `$true
            Start-Service RtBot
            Write-Output "Prior assembly and bundle restored from `$backup. Verify host health before retrying."
        } else {
            Restore-Source -IncludeBundle `$false
            Write-Output "Staged C# source restored from `$backup before service stop; outer drain check owns bundle rollback."
        }
    } catch {
        Write-Error "Rollback needs operator recovery. Backup: `$backup. Failure: `$(`$_.Exception.Message)"
    }
    throw `$installError
}
"@

$abortRollbackScript = @"
`$ErrorActionPreference = 'Stop'
`$backup = 'C:\rtbot\sales-backups\$stamp'
`$srcRoot = 'C:\rtbot\src\RtBot'
if (Test-Path "`$backup\manifest.json") {
    `$manifest = Get-Content -LiteralPath "`$backup\manifest.json" -Raw | ConvertFrom-Json
    foreach (`$rel in @(`$manifest.overwritten)) {
        if (`$rel) { Copy-Item -LiteralPath (Join-Path `$backup `$rel) -Destination (Join-Path `$srcRoot `$rel) -Force }
    }
    foreach (`$rel in @(`$manifest.created)) {
        if (`$rel) {
            `$p = Join-Path `$srcRoot `$rel
            if (Test-Path `$p) { Remove-Item -LiteralPath `$p -Force }
        }
    }
    if ('__RESTORE_BUNDLE__' -eq 'true') {
        if (`$manifest.PSObject.Properties['hadBundle'] -and -not `$manifest.hadBundle) {
            if (Test-Path 'C:\rtbot\state\acs-calling-bundle.js') {
                Remove-Item -LiteralPath 'C:\rtbot\state\acs-calling-bundle.js' -Force
            }
        } elseif (Test-Path "`$backup\acs-calling-bundle.js") {
            Copy-Item -LiteralPath "`$backup\acs-calling-bundle.js" -Destination 'C:\rtbot\state\acs-calling-bundle.js' -Force
        }
    }
}
Write-Output 'ROLLED_BACK_STAGED_SOURCE'
"@

$artifactDir = Join-Path $root 'artifacts'
New-Item -ItemType Directory -Path $artifactDir -Force | Out-Null
$presenterBundlePath = Join-Path $artifactDir 'acs-calling-bundle.js'
& node (Join-Path $PSScriptRoot 'build-acs-presenter.mjs')
if ($LASTEXITCODE -ne 0 -or -not (Test-Path $presenterBundlePath)) {
    throw 'Failed to build fresh ACS presenter bundle before deployment.'
}
$bundleBytes = [IO.File]::ReadAllBytes($presenterBundlePath)
$bundleSha = [BitConverter]::ToString([Security.Cryptography.SHA256]::HashData($bundleBytes)).Replace('-', '').ToLowerInvariant()
$bundleMs = New-Object IO.MemoryStream
$bundleGz = New-Object IO.Compression.GZipStream($bundleMs, [IO.Compression.CompressionLevel]::SmallestSize)
$bundleGz.Write($bundleBytes, 0, $bundleBytes.Length)
$bundleGz.Close()
$uploadBody = @{
    gzipBase64     = [Convert]::ToBase64String($bundleMs.ToArray())
    expectedSha256 = $bundleSha
} | ConvertTo-Json -Compress

$stagePath = Join-Path $artifactDir 'stage-sales-extension.ps1'
$swapPath = Join-Path $artifactDir 'swap-sales-extension.ps1'
$abortPath = Join-Path $artifactDir 'abort-sales-extension.ps1'
[IO.File]::WriteAllText($stagePath, $stageScript)
[IO.File]::WriteAllText($abortPath, $abortRollbackScript)
$drainSupported = $false
$stagedOnVm = $false
$swapCompleted = $false
$leaseToken = ''
try {
    $stageResult = az vm run-command invoke -g $ResourceGroup -n $VmName --command-id RunPowerShellScript --scripts "@$stagePath" --query 'value[].message' -o tsv
    $stageResult | Write-Output
    if ($LASTEXITCODE -ne 0 -or (($stageResult -join "`n") -notmatch 'SALES_EXTENSION_BUILT')) {
        throw 'Remote stage/build did not confirm success; running service was not touched.'
    }
    $stagedOnVm = $true

    # Acquire maintenance drain gate (blocks any new Teams joins during the swap window) and verify 0 active calls!
    try {
        $drainResp = Invoke-RestMethod "$base/api/sales/drain" -Method Post -Headers $headers -ContentType 'application/json' -Body '{"drain":true}' -TimeoutSec 15
        $drainSupported = $true
        if ($drainResp.activeCalls -ne 0) {
            throw 'Active call detected during drain gate.'
        }
        if ($drainResp.PSObject.Properties['leaseToken'] -and $drainResp.leaseToken) {
            $leaseToken = [string]$drainResp.leaseToken
        }
    } catch {
        $statusCode = if ($_.Exception.Response) { [int]$_.Exception.Response.StatusCode } else { 0 }
        if ($statusCode -eq 404) {
            # One-time upgrade from pre-drain assembly: fall back to authenticated /api/diagnostics check
            $postBuildDiagnostics = Invoke-RestMethod "$base/api/diagnostics" -Headers $headers -TimeoutSec 30
            if ($postBuildDiagnostics.activeCalls -ne 0) {
                throw 'A meeting became active during build; staged source will be rolled back and service left running.'
            }
        } else {
            throw "Failed to acquire clean maintenance drain gate ($($_.Exception.Message)); staged source will be rolled back."
        }
    }

    # Upload fresh presenter bundle inside the active drain window BEFORE restarting RtBot (strict — fail closed if upload cannot be confirmed!)
    $preUpload = Invoke-RestMethod "$base/api/sales/admin/presenter-bundle" -Method Post -Headers $headers -ContentType 'application/json' -Body $uploadBody -TimeoutSec 60
    if ($preUpload.sha256 -ne $bundleSha) {
        throw "Uploaded presenter bundle SHA-256 mismatch ($($preUpload.sha256) != $bundleSha)."
    }
    Write-Output "ACS_PRESENTER_BUNDLE_UPLOADED; bytes=$($preUpload.bytes); sha256=$($preUpload.sha256)"

    [IO.File]::WriteAllText($swapPath, ($swapScript -replace '__LEASE_TOKEN__', $leaseToken))
    $swapResult = az vm run-command invoke -g $ResourceGroup -n $VmName --command-id RunPowerShellScript --scripts "@$swapPath" --query 'value[].message' -o tsv
    $swapResult | Write-Output
    if ($LASTEXITCODE -ne 0 -or (($swapResult -join "`n") -notmatch 'SALES_EXTENSION_INSTALLED')) {
        throw 'Extension swap did not confirm success.'
    }
    $swapCompleted = $true
} finally {
    if ($stagedOnVm -and -not $swapCompleted) {
        $drainConfirmedForBundle = $false
        if ($drainSupported -and $headers) {
            if ($leaseToken.Length -gt 0) {
                try {
                    $renewJson = @{ leaseToken = $leaseToken } | ConvertTo-Json -Compress
                    $renewRes = Invoke-RestMethod "$base/api/sales/drain-renew" -Method Post -ContentType 'application/json' -Body $renewJson -TimeoutSec 10
                    if ($renewRes.valid -and $renewRes.activeCalls -eq 0) {
                        $drainConfirmedForBundle = $true
                    }
                } catch {}
            }
            if (-not $drainConfirmedForBundle) {
                try {
                    $reacquire = Invoke-RestMethod "$base/api/sales/drain" -Method Post -Headers $headers -ContentType 'application/json' -Body '{"drain":true}' -TimeoutSec 10
                    if ($reacquire.drain -and $reacquire.activeCalls -eq 0) {
                        $drainConfirmedForBundle = $true
                        if ($reacquire.PSObject.Properties['leaseToken'] -and $reacquire.leaseToken) {
                            $leaseToken = [string]$reacquire.leaseToken
                        }
                    }
                } catch {}
            }
        }
        $restoreBundleFlag = if ($drainConfirmedForBundle) { 'true' } else { 'false' }
        [IO.File]::WriteAllText($abortPath, ($abortRollbackScript -replace '__RESTORE_BUNDLE__', $restoreBundleFlag))
        try {
            $rbOut = az vm run-command invoke -g $ResourceGroup -n $VmName --command-id RunPowerShellScript --scripts "@$abortPath" --query 'value[].message' -o tsv
            $rbOut | Write-Output
            if (-not $drainConfirmedForBundle -and $drainSupported) {
                Write-Error 'WARNING: Drain lease could not be confirmed for live presenter-bundle rollback; C# staged source restored while active calls prevented bundle overwrite.'
            }
            if (($rbOut -join "`n") -notmatch 'ROLLED_BACK_STAGED_SOURCE') {
                Write-Error 'WARNING: Staged source/bundle rollback did not confirm ROLLED_BACK_STAGED_SOURCE.'
            }
        } catch {
            Write-Error "WARNING: Staged source/bundle rollback failed: $($_.Exception.Message)"
        }
    }
    if ($drainSupported -and -not $swapCompleted -and $headers) {
        try { Invoke-RestMethod "$base/api/sales/drain" -Method Post -Headers $headers -ContentType 'application/json' -Body '{"drain":false}' -TimeoutSec 10 | Out-Null } catch {}
    }
    Remove-Item -LiteralPath $stagePath, $swapPath, $abortPath -ErrorAction SilentlyContinue
    $token = $null
    $headers = $null
}
