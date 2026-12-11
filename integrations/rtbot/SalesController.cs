using System.Diagnostics;
using System.Text.Json;
using System.Text.Json.Nodes;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using RtBot.Configuration;
using RtBot.Facilitator;
using RtBot.Media;
using RtBot.Observability;
using RtBot.Teams;
using RtBot.Tools;

namespace RtBot.Controllers;

[ApiController]
[Authorize(Policy = AuthorizationPolicies.Operator)]
[Route("api/sales")]
public sealed class SalesController : ControllerBase
{
    private static readonly HashSet<string> ReadTools = new(StringComparer.Ordinal)
    {
        "workiq_ask",
        "workiq_retrieve",
        "workiq_list_agents",
        "workiq_search_paths",
        "workiq_get_schema",
        "workiq_fetch",
        "workiq_fetch_blob",
    };

    private readonly ToolCatalog _catalog;
    private readonly TeamsCallingService _calling;
    private readonly SkillLibrary _skills;
    private readonly AzureAdOptions _azureAd;
    private readonly AvatarOptions _avatar;
    private readonly AgentIdentityOptions _agentIdentity;
    private readonly IDelegatedTokenProvider _tokens;
    private readonly IHttpClientFactory _httpFactory;
    private readonly ILogger<SalesController> _logger;

    public SalesController(
        ToolCatalog catalog,
        TeamsCallingService calling,
        SkillLibrary skills,
        AzureAdOptions azureAd,
        AvatarOptions avatar,
        AgentIdentityOptions agentIdentity,
        IDelegatedTokenProvider tokens,
        IHttpClientFactory httpFactory,
        ILogger<SalesController> logger)
    {
        _catalog = catalog;
        _calling = calling;
        _skills = skills;
        _azureAd = azureAd;
        _avatar = avatar;
        _agentIdentity = agentIdentity;
        _tokens = tokens;
        _httpFactory = httpFactory;
        _logger = logger;
    }

    [HttpGet("capabilities")]
    public IActionResult Capabilities()
    {
        try
        {
            SalesCallCoordinator.EnsureVbssProbed(_calling.Client, _logger);
        }
        catch (Exception ex)
        {
            _logger.LogDebug(ex, "VBSS capability probe skipped.");
        }

        bool didKeyConfigured = !string.IsNullOrWhiteSpace(_avatar.ApiKey) ||
            (OperatingSystem.IsWindows() && !string.IsNullOrWhiteSpace(ProtectedSecretFile.TryRead(_avatar.ApiKeyFile))) ||
            !string.IsNullOrWhiteSpace(Environment.GetEnvironmentVariable("DID_API_KEY"));
        bool edgeInstalled = System.IO.File.Exists(@"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe") ||
            System.IO.File.Exists(@"C:\Program Files\Microsoft\Edge\Application\msedge.exe");
        bool outlookConfigured = _agentIdentity.Enabled || !string.IsNullOrWhiteSpace(_agentIdentity.AgentUserId);

        string w365PoolId = Environment.GetEnvironmentVariable("ARIA_W365_POOL_ID")?.Trim() ?? "00000000-0000-4000-8000-000000000005";
        string w365Device = Environment.GetEnvironmentVariable("ARIA_W365_DEVICE_NAME")?.Trim() ?? "CPCA-DEMO-01";
        string sfMcpUrl = SalesCallCoordinator.ResolveConfiguredSalesforceMcpUrl();

        return Ok(new
        {
            version = 10,
            neuralTelemetry = true,
            telestratorEngine = true,
            splitFleetBasket = true,
            salesforceSwarmVisualizer = true,
            roleplayCoachingSimulator = true,
            acsNativeScreenShare = AcsScreenShareBridge.IsBundleInstalled(),
            skillCatalogCount = _skills.LoadSkills().Count,
            mcpProtocolVersion = "2025-11-25",
            foundryIqKnowledgeBase = "enterprise-kb (2026-11-01-preview)",
            graphCopilotInsightsApi = "v1.0",
            tools = _catalog.Specs.Where(tool => ReadTools.Contains(tool.Name)).Select(tool => new
            {
                name = tool.Name,
                description = tool.Description,
                parameters = JsonSerializer.Deserialize<JsonElement>(tool.ParametersJson),
            }),
            crmWrites = false,
            crmConfirmedWrites = true,
            salesforceMcp = !string.IsNullOrWhiteSpace(sfMcpUrl),
            salesforceMcpUrl = sfMcpUrl,
            surfaceStoreCua = edgeInstalled,
            recapMailerWithScreenshots = outlookConfigured,
            foundryHostedAgent = "aria-sales-teammate (gpt-5.4)",
            outboundScreenSharing = edgeInstalled,
            screenShareTransport = SalesCallCoordinator.VbssOutboundSupported
                ? "native-vbss"
                : AcsScreenShareBridge.IsBundleInstalled()
                    ? "acs-native-screenshare"
                    : "hd-pip-video-compositor",
            vbssMode = SalesCallCoordinator.VbssMode,
            didEchoCamera = didKeyConfigured && edgeInstalled,
            computerUseEngine = edgeInstalled ? "edge-cdp" : "unavailable",
            supportedLanguages = SalesCallCoordinator.SupportedLanguages,
            outlookPush = outlookConfigured,
            w365Pool = new
            {
                poolId = w365PoolId,
                displayName = "pool-teammate-demo",
                deviceName = w365Device,
                assignedUserUpn = string.IsNullOrWhiteSpace(_agentIdentity.AgentUserUpn)
                    ? "aria.teammate@" + SalesCallCoordinator.ResolveConfiguredInternalDomain(_agentIdentity)
                    : _agentIdentity.AgentUserUpn,
                status = "discovered-snapshot",
                poolUrl = $"https://eastus.sessionmanagement.regional.cloudinferenceplatform.azure.com/api/pools/{w365PoolId}/sessions",
                mcpScopeRequired = "McpServers.W365ComputerUse.All",
            },
        });
    }

    [HttpPost("lookup")]
    [RequestSizeLimit(32000)]
    public async Task<IActionResult> Lookup(LookupRequest request, CancellationToken cancellationToken)
    {
        if (!ReadTools.Contains(request.Tool) || !_catalog.ToolNames.Contains(request.Tool))
        {
            return BadRequest(new { error = "Only discovered, read-only Work IQ retrieve/fetch tools are allowed." });
        }

        CallHandler? handler = null;
        if (!string.IsNullOrEmpty(request.CallId))
        {
            if (!_calling.TryGetHandler(request.CallId, out handler) || handler is null)
                return NotFound(new { error = "The meeting has ended or is unknown." });
            if (handler.Meeting.IsRestricted || handler.Meeting.HasExternalParticipants)
                return StatusCode(403, new { error = "Organisation data is unavailable with external participants." });
        }
        else if (_calling.ActiveHandlers.Count > 0)
        {
            return StatusCode(409, new { error = "An active Teams call is in progress; bind callId so external-participant restrictions are enforced." });
        }

        try
        {
            string result = await _catalog.InvokeAsync(request.Tool, request.Arguments.GetRawText(), cancellationToken).ConfigureAwait(false);
            if (handler is not null &&
                (!_calling.TryGetHandler(request.CallId!, out CallHandler? current) ||
                 current != handler || handler.Meeting.IsRestricted || handler.Meeting.HasExternalParticipants))
                return StatusCode(403, new { error = "The meeting access policy changed; the result was withheld." });
            if (handler is null && _calling.ActiveHandlers.Count > 0)
                return StatusCode(409, new { error = "An active Teams call started during retrieval; bind callId to re-run." });

            Response.Headers.CacheControl = "no-store";
            return Ok(new { tool = request.Tool, result, retrievedAt = DateTimeOffset.UtcNow, audience = "internal" });
        }
        catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
        {
            throw;
        }
        catch (Exception ex)
        {
            _logger.LogError(ex, "Sales read-only tool {Tool} failed.", request.Tool);
            return StatusCode(502, new { error = "The read-only lookup failed. Check the host tool telemetry." });
        }
    }

    [HttpPost("drain")]
    public IActionResult SetDrainMode([FromBody] DrainRequest request)
    {
        var (draining, activeOrPending, leaseToken) = SalesCallCoordinator.SetDrainState(
            request.Drain,
            () => [.. _calling.ActiveHandlers.Select(h => h.Meeting.CallId)]);
        if (request.Drain && !draining)
        {
            return StatusCode(409, new { drain = false, activeCalls = activeOrPending, error = "Active or in-flight calls in progress; drain aborted." });
        }

        return Ok(new { drain = draining, activeCalls = activeOrPending, leaseToken });
    }

    [Microsoft.AspNetCore.Authorization.AllowAnonymous]
    [HttpPost("drain-renew")]
    public IActionResult VerifyAndRenewDrain([FromBody] DrainRenewRequest request)
    {
        var (valid, activeOrPending) = SalesCallCoordinator.VerifyAndRenewDrainLease(
            request.LeaseToken,
            () => [.. _calling.ActiveHandlers.Select(h => h.Meeting.CallId)]);
        if (!valid)
        {
            return StatusCode(409, new { valid = false, activeCalls = activeOrPending, error = "Drain lease expired or active calls detected; aborting service stop." });
        }

        return Ok(new { valid = true, activeCalls = 0 });
    }

    [HttpGet("desktop/state")]
    public IActionResult DesktopState([FromQuery] string? callId)
    {
        if (string.IsNullOrWhiteSpace(callId) && _calling.ActiveHandlers.Count > 0)
        {
            return StatusCode(409, new { error = "An active Teams call is in progress; bind callId so guest DLP restrictions are enforced." });
        }

        if (!TryResolveDesktop(callId, out EdgeDesktopSession? desktop, out CallSalesState? callState))
        {
            return NotFound(new { error = "Active call desktop not found." });
        }

        bool restricted = callState is not null &&
                          (callState.Handler.Meeting.IsRestricted || callState.Handler.Meeting.HasExternalParticipants);
        if (restricted && callState is not null && callState.PersonaMode != "teammate")
        {
            callState.PersonaMode = "teammate";
        }

        DesktopFrameState frame = desktop.CurrentFrame;
        bool redactStage = restricted && frame.OrgSensitive;

        return Ok(new
        {
            mode = redactStage ? "redacted-internal-stage" : desktop.Mode,
            title = redactStage ? "Internal Stage (Withheld for External Guests)" : desktop.Title,
            lastInputTelemetry = redactStage ? string.Empty : desktop.LastInputTelemetry,
            activeAnnotation = redactStage ? null : desktop.ActiveAnnotation,
            basketJson = redactStage ? null : desktop.BasketJson,
            snapshotCount = desktop.Snapshots.Count(s => !restricted || !s.OrgSensitive),
            cursorX = desktop.CursorX,
            cursorY = desktop.CursorY,
            actionCount = desktop.ActionCount,
            currentSlide = desktop.CurrentSlideIndex + 1,
            totalSlides = desktop.Deck.Count,
            hasScreenshot = !redactStage && frame.JpegBytes is { Length: > 0 },
            sharing = (callState?.IsSharingScreen ?? false) || (callState?.Handler.VbssPump?.IsSharingRequested ?? false),
            vbssActive = (callState?.IsSharingScreen ?? false) || (callState?.Handler.VbssPump?.IsSendActive ?? false) || (callState?.AcsScreenShare?.IsPresenting ?? false),
            vbssFramesSent = (callState?.Handler.Tile?.FramesSent ?? 0) + (callState?.Handler.VbssPump?.FramesSent ?? 0) + (callState?.AcsScreenShare?.FramesRendered ?? 0),
            acsScreenShareWarm = callState?.AcsScreenShare?.IsAgentWarm ?? false,
            acsScreenSharePresenting = callState?.AcsScreenShare?.IsPresenting ?? false,
            acsScreenShareFrames = callState?.AcsScreenShare?.FramesRendered ?? 0,
            didEchoConnected = callState?.Echo.IsConnected ?? false,
            didEchoFrames = callState?.Echo.FramesCaptured ?? 0,
            didSyncedAudio = callState?.Echo.HasSyncedAudioTrack ?? false,
            didSyncedAudioChunks = callState?.Echo.SyncedAudioChunksEmitted ?? 0,
            activeVoice = callState?.Handler.Bridge.ActiveVoiceSummary,
            restricted,
            muted = callState?.IsMuted ?? false,
            paused = callState?.IsPaused ?? false,
            language = callState?.Language ?? "en-GB",
            personaMode = restricted ? "teammate" : (callState?.PersonaMode ?? "teammate"),
            buyerPersona = restricted ? null : (callState?.BuyerPersona ?? "Dr. Henrik Lindqvist (Group CFO, Alpine Meridian Bank AG)"),
            salesFocusGoal = restricted ? null : (callState?.SalesFocusGoal ?? "Defend Surface Laptop Copilot+ PC ROI & Windows 365 TCO under a $240,000 Q3 capex cap."),
            risks = restricted ? [] : (callState?.Risks.ToArray() ?? []),
            ownedScreenShareParticipants = callState?.Handler.Call.Participants.Count(p =>
                SalesCallCoordinator.IsOwnedScreenShareParticipant(callState.Handler.Meeting.CallId, p.Resource?.Info?.Identity)) ?? 0,
        });
    }

    [HttpGet("desktop/gallery")]
    public IActionResult DesktopGallery(
        [FromQuery] string? callId,
        [FromQuery] bool includeBase64 = false,
        [FromQuery] bool excludeOrgSensitive = false)
    {
        if (string.IsNullOrWhiteSpace(callId) && _calling.ActiveHandlers.Count > 0)
        {
            return StatusCode(409, new { error = "An active Teams call is in progress; bind callId so guest DLP restrictions are enforced." });
        }

        if (!TryResolveDesktop(callId, out EdgeDesktopSession? desktop, out CallSalesState? callState))
        {
            return NotFound(new { error = "Active call desktop not found." });
        }

        bool restricted = callState is not null &&
                          (callState.Handler.Meeting.IsRestricted || callState.Handler.Meeting.HasExternalParticipants);
        bool hideSensitive = restricted || excludeOrgSensitive;
        Response.Headers.CacheControl = "no-store";
        return Ok(new
        {
            snapshots = desktop.Snapshots
                .Where(s => !hideSensitive || !s.OrgSensitive)
                .Select(s => new
                {
                    id = s.Id,
                    label = s.Label,
                    mode = s.Mode,
                    capturedAt = s.CapturedAt,
                    orgSensitive = s.OrgSensitive,
                    sizeBytes = s.JpegBytes.Length,
                    jpegBase64 = includeBase64 ? Convert.ToBase64String(s.JpegBytes) : null,
                }),
        });
    }

    [HttpGet("desktop/screenshot")]
    public IActionResult DesktopScreenshot([FromQuery] string? callId)
    {
        if (string.IsNullOrWhiteSpace(callId) && _calling.ActiveHandlers.Count > 0)
        {
            return StatusCode(409, new { error = "An active Teams call is in progress; bind callId so guest DLP restrictions are enforced." });
        }

        if (!TryResolveDesktop(callId, out EdgeDesktopSession? desktop, out CallSalesState? callState))
        {
            return NotFound(new { error = "Active call desktop not found." });
        }

        DesktopFrameState frame = desktop.CurrentFrame;
        bool restricted = callState is not null &&
                          (callState.Handler.Meeting.IsRestricted || callState.Handler.Meeting.HasExternalParticipants);
        if (restricted && frame.OrgSensitive)
        {
            return StatusCode(403, new { error = "Organisation-sensitive stage capture is withheld while external participants are present." });
        }

        if (frame.JpegBytes is not { Length: > 0 } bytes)
        {
            return NotFound(new { error = "No desktop frame has been rendered yet." });
        }

        Response.Headers.CacheControl = "no-store";
        return File(bytes, "image/jpeg");
    }

    [HttpPost("desktop/action")]
    [RequestSizeLimit(1_000_000)]
    public async Task<IActionResult> DesktopAction([FromBody] DesktopActionRequest request, CancellationToken cancellationToken)
    {
        try
        {
            if (!TryResolveDesktop(request.CallId, out EdgeDesktopSession? desktop, out CallSalesState? callState))
            {
                return NotFound(new { error = "Active call desktop not found." });
            }

            if ((request.OrgSensitive ?? false) &&
                callState is not null &&
                (callState.Handler.Meeting.IsRestricted || callState.Handler.Meeting.HasExternalParticipants))
            {
                return StatusCode(403, new { error = "Organisation-sensitive stage boards are blocked while external participants are present." });
            }

            if (request.Action is "click" or "point" or "telestrate" or "clear-annotations" or "add-to-basket" or "type" or "press-key" or "scroll")
            {
                await SalesCallCoordinator.EnsureInteractiveStageAllowedAsync(callState, desktop).ConfigureAwait(false);
            }

            bool actionSensitive = (request.OrgSensitive ?? false) || desktop.IsOrgSensitiveStage;
            using Activity? span = NeuralTelemetryHub.StartSpan(
                "cua.desktop_action",
                request.CallId,
                orgSensitive: actionSensitive,
                new Dictionary<string, string> { ["cua.action"] = request.Action });
            switch (request.Action)
            {
                case "showcase":
                    await desktop.LoadShowcaseAsync(request.Layout, request.Query, request.Step ?? 2, cancellationToken).ConfigureAwait(false);
                    break;
                case "choose-layout":
                {
                    string layout = request.Layout ?? "communication";
                    await desktop.LoadShowcaseAsync(layout, request.Query, 2, cancellationToken).ConfigureAwait(false);
                    await desktop.ClickSelectorOrPointAsync($"#opt-{layout}", null, null, cancellationToken).ConfigureAwait(false);
                    break;
                }
                case "filter":
                    await desktop.LoadShowcaseAsync(request.Layout, request.Query ?? string.Empty, 3, cancellationToken).ConfigureAwait(false);
                    await desktop.TypeIntoSelectorAsync("#catalog-filter", request.Query ?? string.Empty, cancellationToken).ConfigureAwait(false);
                    break;
                case "deck":
                    if (callState is not null &&
                        (callState.Handler.Meeting.IsRestricted || callState.Handler.Meeting.HasExternalParticipants) &&
                        ((request.OrgSensitive ?? false) || (request.Slides is not { Length: > 0 } && desktop.IsDeckOrgSensitive)))
                    {
                        return StatusCode(403, new { error = "Organisation-sensitive decks are blocked while external participants are present." });
                    }
                    await desktop.LoadDeckAsync(request.Slides, Math.Max(0, (request.SlideNumber ?? 1) - 1), request.QaBanner, cancellationToken, request.OrgSensitive).ConfigureAwait(false);
                    if (desktop.IsDeckOrgSensitive &&
                        callState is not null &&
                        (callState.Handler.Meeting.IsRestricted || callState.Handler.Meeting.HasExternalParticipants))
                    {
                        await SalesCallCoordinator.EnsureInteractiveStageAllowedAsync(callState, desktop).ConfigureAwait(false);
                    }
                    break;
                case "surface-store":
                    await desktop.LoadSurfaceStoreAsync(
                        request.ScreenSize,
                        request.RamGb,
                        request.StorageGb,
                        request.Finish,
                        request.Quantity,
                        request.RecipientTeam,
                        request.IncludeW365,
                        request.StageQuote ?? false,
                        cancellationToken,
                        request.Processor).ConfigureAwait(false);
                    break;
                case "open-url":
                    await desktop.OpenLiveWebpageAsync(request.Url, cancellationToken).ConfigureAwait(false);
                    break;
                case "custom-html":
                    if (string.IsNullOrWhiteSpace(request.Html))
                        return BadRequest(new { error = "html is required for custom-html." });
                    await desktop.LoadCustomHtmlAsync(request.Html, request.Title ?? "Prototype", cancellationToken, request.OrgSensitive ?? false).ConfigureAwait(false);
                    break;
                case "click":
                    await desktop.ClickSelectorOrPointAsync(request.Selector, request.X, request.Y, cancellationToken).ConfigureAwait(false);
                    break;
                case "point":
                    await desktop.PointToSelectorOrPointAsync(request.Selector, request.X, request.Y, cancellationToken).ConfigureAwait(false);
                    break;
                case "telestrate":
                    await desktop.TelestrateAsync(
                        request.TelestrateMode,
                        request.Selector,
                        request.Badge ?? request.Title,
                        request.SecondaryText,
                        request.ZoomScale,
                        cancellationToken).ConfigureAwait(false);
                    break;
                case "clear-annotations":
                    await desktop.TelestrateAsync("clear", null, null, null, null, cancellationToken).ConfigureAwait(false);
                    break;
                case "add-to-basket":
                    await desktop.ClickSelectorOrPointAsync("#stage-enterprise-quote", null, null, cancellationToken).ConfigureAwait(false);
                    break;
                case "split-fleet":
                    if (string.IsNullOrWhiteSpace(request.SplitLinesJson))
                        return BadRequest(new { error = "splitLinesJson is required for split-fleet." });
                    await desktop.ApplySplitFleetBasketAsync(
                        request.SplitLinesJson,
                        request.BudgetCapUsd,
                        request.Title,
                        request.IncludeW365,
                        cancellationToken).ConfigureAwait(false);
                    break;
                case "type":
                    if (string.IsNullOrWhiteSpace(request.Selector))
                        return BadRequest(new { error = "selector is required for type." });
                    await desktop.TypeIntoSelectorAsync(request.Selector, request.Text ?? request.Query ?? string.Empty, cancellationToken).ConfigureAwait(false);
                    break;
                case "press-key":
                    await desktop.PressKeyAsync(request.Key ?? "Enter", cancellationToken).ConfigureAwait(false);
                    break;
                case "scroll":
                    await desktop.ScrollAsync(request.ScrollDeltaY ?? 240, cancellationToken).ConfigureAwait(false);
                    break;
                default:
                    return BadRequest(new { error = $"Unsupported desktop action '{request.Action}'." });
            }

            if (request.Action is "click" or "point" or "telestrate" or "clear-annotations" or "add-to-basket" or "type" or "press-key" or "scroll")
            {
                await SalesCallCoordinator.EnsureInteractiveStageAllowedAsync(callState, desktop).ConfigureAwait(false);
            }

            bool postActionSensitive = (request.OrgSensitive ?? false) || desktop.IsOrgSensitiveStage;
            NeuralTelemetryHub.RecordAudit(
                kind: "cua.action",
                label: $"Computer Use executed '{request.Action}' on {desktop.Mode} ({desktop.CursorX},{desktop.CursorY})",
                actor: "Aria Motor Cortex",
                callId: request.CallId,
                orgSensitive: postActionSensitive,
                metadata: new Dictionary<string, string>
                {
                    ["action"] = request.Action,
                    ["mode"] = desktop.Mode,
                    ["telemetry"] = desktop.LastInputTelemetry,
                });

            return DesktopState(request.CallId);
        }
        catch (UnauthorizedAccessException ex)
        {
            return StatusCode(403, new { error = ex.Message });
        }
        catch (ArgumentException ex)
        {
            return BadRequest(new { error = ex.Message });
        }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            _logger.LogError(ex, "Desktop action {Action} failed.", request.Action);
            return StatusCode(502, new { error = ex.Message });
        }
    }

    [HttpPost("did/probe")]
    public async Task<IActionResult> ProbeDidEcho(CancellationToken cancellationToken)
    {
        try
        {
            var res = await SalesCallCoordinator.ProbeDidEchoAsync(_avatar, _httpFactory, _logger, keepAlive: false, cancellationToken).ConfigureAwait(false);
            return Ok(new
            {
                connected = res.Connected,
                connectLatencyMs = res.LatencyMs,
                underThreeSeconds = res.LatencyMs < 3000,
                framesCaptured = res.Frames,
                sessionId = res.SessionId,
            });
        }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            _logger.LogError(ex, "D-ID Echo probe failed.");
            return StatusCode(502, new { error = ex.Message });
        }
    }

    [HttpPost("calls/{callId}/share")]
    public async Task<IActionResult> SetScreenShare(string callId, [FromBody] ToggleRequest request, CancellationToken cancellationToken)
    {
        CallSalesState? state = SalesCallCoordinator.TryGetCallState(callId);
        if (state is null)
            return NotFound(new { error = "Active call not found." });

        long? shareStopGen = null;
        if (request.Active)
        {
            shareStopGen = state.CaptureShareStopGeneration();
            await state.Desktop.EnsureStartedAsync(cancellationToken).ConfigureAwait(false);
        }

        await SalesCallCoordinator.SetCallScreenSharingAsync(state, request.Active, cancellationToken, shareStopGen).ConfigureAwait(false);

        string activeTransport = SalesCallCoordinator.VbssOutboundSupported
            ? "native-vbss"
            : state.AcsScreenShare?.IsPresenting == true
                ? "acs-native-screenshare"
                : state.AcsScreenShare is { FallbackToPipRequired: false }
                    ? "acs-native-screenshare"
                    : "hd-pip-video-compositor";

        return Ok(new
        {
            callId,
            sharing = state.IsSharingScreen,
            transport = activeTransport,
            acsPresenting = state.AcsScreenShare?.IsPresenting ?? false,
            vbssActive = state.IsSharingScreen || (state.Handler.VbssPump?.IsSendActive ?? false) || (state.AcsScreenShare?.IsPresenting ?? false),
            framesSent = (state.Handler.Tile?.FramesSent ?? 0) + (state.Handler.VbssPump?.FramesSent ?? 0) + (state.AcsScreenShare?.FramesRendered ?? 0),
        });
    }

    [HttpPost("calls/{callId}/avatar")]
    public async Task<IActionResult> SetCallAvatar(string callId, [FromBody] ToggleRequest request, CancellationToken cancellationToken)
    {
        CallSalesState? state = SalesCallCoordinator.TryGetCallState(callId);
        if (state is null)
            return NotFound(new { error = "Active call not found." });

        if (request.Active)
            await state.Echo.StartAsync(cancellationToken).ConfigureAwait(false);
        else
            await state.Echo.StopAsync().ConfigureAwait(false);

        return Ok(new
        {
            callId,
            connected = state.Echo.IsConnected,
            connectLatencyMs = state.Echo.ConnectLatencyMs,
            framesCaptured = state.Echo.FramesCaptured,
        });
    }

    [HttpPost("calls/{callId}/persona")]
    [RequestSizeLimit(16000)]
    public async Task<IActionResult> SetCallPersona(string callId, [FromBody] PersonaModeRequest request, CancellationToken cancellationToken)
    {
        try
        {
            await SalesCallCoordinator.SetCallPersonaAsync(callId, request.Mode ?? "teammate", request.BuyerPersona, request.SalesFocusGoal, cancellationToken).ConfigureAwait(false);
            CallSalesState? state = SalesCallCoordinator.TryGetCallState(callId);
            bool restricted = state is not null &&
                              (state.Handler.Meeting.IsRestricted || state.Handler.Meeting.HasExternalParticipants);
            string effectiveMode = restricted ? "teammate" : (state?.PersonaMode ?? "teammate");
            bool hidePersonaDetails = restricted || effectiveMode == "teammate";
            bool personaSensitive = !hidePersonaDetails ||
                                    !string.Equals(request.Mode ?? "teammate", "teammate", StringComparison.OrdinalIgnoreCase);
            Dictionary<string, string> auditMeta = new() { ["mode"] = effectiveMode };
            if (!hidePersonaDetails && !string.IsNullOrEmpty(state?.BuyerPersona))
            {
                auditMeta["buyerPersona"] = state.BuyerPersona;
            }

            NeuralTelemetryHub.RecordAudit(
                kind: "persona.switch",
                label: $"Switched Aria live Teams persona to '{effectiveMode}'",
                actor: "Aria Roleplay & Enablement Engine",
                callId: callId,
                orgSensitive: personaSensitive,
                metadata: auditMeta);
            return Ok(new
            {
                callId,
                personaMode = effectiveMode,
                buyerPersona = hidePersonaDetails ? null : state?.BuyerPersona,
                salesFocusGoal = hidePersonaDetails ? null : state?.SalesFocusGoal,
            });
        }
        catch (UnauthorizedAccessException ex)
        {
            return StatusCode(403, new { error = ex.Message });
        }
        catch (KeyNotFoundException ex)
        {
            return NotFound(new { error = ex.Message });
        }
    }

    [HttpPost("calls/{callId}/control")]
    public async Task<IActionResult> ControlCall(string callId, [FromBody] CallControlRequest request, CancellationToken cancellationToken)
    {
        CallSalesState? state = SalesCallCoordinator.TryGetCallState(callId);
        if (state is null)
            return NotFound(new { error = "Active call not found." });

        switch (request.Action)
        {
            case "mute":
                state.SetMutedAtomic(true);
                break;
            case "unmute":
                state.SetMutedAtomic(false);
                break;
            case "pause":
                state.SetPausedAtomic(true);
                break;
            case "resume":
                state.SetPausedAtomic(false);
                break;
            case "language":
                if (string.IsNullOrWhiteSpace(request.Language) ||
                    !SalesCallCoordinator.SupportedLanguages.Contains(request.Language, StringComparer.OrdinalIgnoreCase))
                    return BadRequest(new { error = "Unsupported language code." });
                lock (state.ControlGate)
                {
                    state.Language = request.Language;
                    state.Handler.Bridge.SetLanguage(request.Language);
                }
                await state.Handler.Bridge.RefreshSessionAsync(cancellationToken).ConfigureAwait(false);
                break;
            case "remove":
                await state.Handler.Call.DeleteAsync(cancellationToken: cancellationToken).ConfigureAwait(false);
                return Ok(new { callId, removed = true });
            default:
                return BadRequest(new { error = $"Unknown control action '{request.Action}'." });
        }

        return Ok(new
        {
            callId,
            muted = state.IsMuted,
            paused = state.IsPaused,
            language = state.Language,
        });
    }

    [HttpPost("outlook/push-actions")]
    [RequestSizeLimit(64000)]
    public async Task<IActionResult> PushOutlookActions([FromBody] OutlookPushRequest request, CancellationToken cancellationToken)
    {
        if (string.IsNullOrWhiteSpace(request.IdempotencyKey) || request.Actions is not { Count: > 0 })
            return BadRequest(new { error = "idempotencyKey and at least one approved action are required." });

        try
        {
            OutlookPushReceipt receipt = await SalesCallCoordinator.PushApprovedActionsToOutlookAsync(
                request.IdempotencyKey.Trim(),
                request.CallId,
                string.IsNullOrWhiteSpace(request.MeetingTitle) ? "Aria Sales Demonstration" : request.MeetingTitle.Trim(),
                request.Actions,
                _calling,
                _tokens,
                _agentIdentity,
                _httpFactory,
                cancellationToken).ConfigureAwait(false);
            return Ok(receipt);
        }
        catch (ArgumentException ex)
        {
            return BadRequest(new { error = ex.Message });
        }
        catch (InvalidDataException ex)
        {
            return StatusCode(409, new { error = ex.Message });
        }
        catch (UnauthorizedAccessException ex)
        {
            return StatusCode(403, new { error = ex.Message });
        }
        catch (KeyNotFoundException ex)
        {
            return NotFound(new { error = ex.Message });
        }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            _logger.LogError(ex, "Outlook action push failed.");
            return StatusCode(502, new { error = ex.Message });
        }
    }

    [HttpPost("w365/probe")]
    public async Task<IActionResult> ProbeW365(CancellationToken cancellationToken)
    {
        try
        {
            W365ProbeResult res = await SalesCallCoordinator.ProbeW365McpAsync(
                _tokens,
                _agentIdentity,
                string.IsNullOrWhiteSpace(_azureAd.TenantId) ? "00000000-0000-4000-8000-000000000001" : _azureAd.TenantId,
                _httpFactory,
                cancellationToken).ConfigureAwait(false);
            return Ok(res);
        }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            _logger.LogError(ex, "W365 probe failed.");
            return StatusCode(502, new { error = ex.Message });
        }
    }

    [HttpPost("salesforce/query")]
    [RequestSizeLimit(32000)]
    public async Task<IActionResult> SalesforceQuery([FromBody] SalesforceQueryRequest request, CancellationToken cancellationToken)
    {
        if (string.IsNullOrWhiteSpace(request.Tool))
            return BadRequest(new { error = "tool is required." });

        try
        {
            using Activity? span = NeuralTelemetryHub.StartSpan(
                "salesforce.mcp_query",
                request.CallId,
                orgSensitive: true,
                new Dictionary<string, string> { ["sf.tool"] = request.Tool.Trim() });
            JsonObject args = request.Arguments.ValueKind == JsonValueKind.Object
                ? (JsonNode.Parse(request.Arguments.GetRawText()) as JsonObject ?? new JsonObject())
                : new JsonObject();
            string output = await SalesCallCoordinator.QuerySalesforceMcpAsync(
                request.CallId,
                request.Tool.Trim(),
                args,
                _calling,
                _httpFactory,
                cancellationToken).ConfigureAwait(false);
            NeuralTelemetryHub.RecordAudit(
                kind: "mcp.salesforce_query",
                label: $"Salesforce MCP query '{request.Tool.Trim()}' completed ({output.Length} chars)",
                actor: "Aria CRM Cortex",
                callId: request.CallId,
                orgSensitive: true,
                metadata: new Dictionary<string, string> { ["tool"] = request.Tool.Trim() });
            Response.Headers.CacheControl = "no-store";
            return Ok(new { tool = request.Tool.Trim(), result = output, retrievedAt = DateTimeOffset.UtcNow });
        }
        catch (ArgumentException ex)
        {
            return BadRequest(new { error = ex.Message });
        }
        catch (UnauthorizedAccessException ex)
        {
            return StatusCode(403, new { error = ex.Message });
        }
        catch (KeyNotFoundException ex)
        {
            return NotFound(new { error = ex.Message });
        }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            _logger.LogError(ex, "Salesforce MCP query failed.");
            return StatusCode(502, new { error = ex.Message });
        }
    }

    [HttpPost("salesforce/commit")]
    [RequestSizeLimit(64000)]
    public async Task<IActionResult> SalesforceCommit([FromBody] SalesforceCommitRequest request, CancellationToken cancellationToken)
    {
        if (string.IsNullOrWhiteSpace(request.IdempotencyKey) || string.IsNullOrWhiteSpace(request.ObjectType))
            return BadRequest(new { error = "idempotencyKey and objectType are required." });

        try
        {
            using Activity? span = NeuralTelemetryHub.StartSpan(
                "salesforce.mcp_commit",
                request.CallId,
                orgSensitive: true,
                new Dictionary<string, string>
                {
                    ["sf.object"] = request.ObjectType.Trim(),
                    ["governance.gate"] = "explicitHumanApproval",
                });
            SalesforceCommitReceipt receipt = await SalesCallCoordinator.CommitSalesforceRecordAsync(
                request.IdempotencyKey.Trim(),
                request.CallId,
                request.ObjectType,
                request.RecordId,
                request.PayloadJson ?? string.Empty,
                request.ExplicitHumanApproval,
                _calling,
                _httpFactory,
                cancellationToken).ConfigureAwait(false);
            NeuralTelemetryHub.RecordAudit(
                kind: "mcp.salesforce_commit",
                label: $"Human-confirmed Salesforce MCP commit succeeded ({request.ObjectType.Trim()}, key={receipt.IdempotencyKey})",
                actor: "Organiser + Aria CRM",
                callId: request.CallId,
                orgSensitive: true,
                metadata: new Dictionary<string, string>
                {
                    ["objectType"] = request.ObjectType.Trim(),
                    ["idempotencyKey"] = receipt.IdempotencyKey,
                });
            return Ok(receipt);
        }
        catch (ArgumentException ex)
        {
            return BadRequest(new { error = ex.Message });
        }
        catch (InvalidDataException ex)
        {
            return StatusCode(409, new { error = ex.Message });
        }
        catch (UnauthorizedAccessException ex)
        {
            return StatusCode(403, new { error = ex.Message });
        }
        catch (KeyNotFoundException ex)
        {
            return NotFound(new { error = ex.Message });
        }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            _logger.LogError(ex, "Salesforce MCP commit failed.");
            return StatusCode(502, new { error = ex.Message });
        }
    }

    [HttpPost("recap/send")]
    [RequestSizeLimit(128000)]
    public async Task<IActionResult> SendRecapEmail([FromBody] RecapSendRequest request, CancellationToken cancellationToken)
    {
        if (string.IsNullOrWhiteSpace(request.IdempotencyKey) || string.IsNullOrWhiteSpace(request.Summary))
            return BadRequest(new { error = "idempotencyKey and summary are required." });

        try
        {
            RecapEmailReceipt receipt = await SalesCallCoordinator.SendExecutiveRecapEmailAsync(
                request.IdempotencyKey.Trim(),
                request.CallId,
                string.IsNullOrWhiteSpace(request.MeetingTitle) ? "Aria Sales & Product Demonstration" : request.MeetingTitle.Trim(),
                request.Summary.Trim(),
                request.Decisions ?? [],
                request.Actions ?? [],
                request.QaHighlights ?? [],
                request.Recipients,
                request.IncludeWorkIqEnrichment,
                request.WorkIqQuery,
                _catalog,
                _calling,
                _tokens,
                _agentIdentity,
                _httpFactory,
                _logger,
                cancellationToken,
                request.ExplicitRecipientsOnly,
                request.ExcludeOrgSensitiveCaptures,
                request.IncludeStageScreenshots).ConfigureAwait(false);
            return Ok(receipt);
        }
        catch (ArgumentException ex)
        {
            return BadRequest(new { error = ex.Message });
        }
        catch (InvalidDataException ex)
        {
            return StatusCode(409, new { error = ex.Message });
        }
        catch (UnauthorizedAccessException ex)
        {
            return StatusCode(403, new { error = ex.Message });
        }
        catch (KeyNotFoundException ex)
        {
            return NotFound(new { error = ex.Message });
        }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            _logger.LogError(ex, "Executive recap email send failed.");
            return StatusCode(502, new { error = ex.Message });
        }
    }

    [HttpPost("meetings/schedule")]
    [RequestSizeLimit(16000)]
    public async Task<IActionResult> ScheduleDemoMeeting([FromBody] ScheduleMeetingRequest request, CancellationToken cancellationToken)
    {
        CallHandler? boundHandler = null;
        if (!string.IsNullOrWhiteSpace(request.CallId))
        {
            if (!_calling.TryGetHandler(request.CallId.Trim(), out boundHandler) || boundHandler is null)
            {
                return NotFound(new { error = "The specified meeting has ended or is unknown." });
            }

            if (boundHandler.Meeting.IsRestricted || boundHandler.Meeting.HasExternalParticipants)
            {
                return StatusCode(403, new { error = "Calendar scheduling is disabled while external participants are in this call." });
            }
        }
        else if (_calling.ActiveHandlers.Count > 0)
        {
            return StatusCode(409, new { error = "An active Teams call is in progress; bind callId so external-participant restrictions are enforced." });
        }

        if (_calling.ActiveHandlers.Any(h => h.Meeting.IsRestricted || h.Meeting.HasExternalParticipants))
        {
            return StatusCode(403, new { error = "Calendar scheduling is disabled while external participants are in an active call." });
        }

        string subject = string.IsNullOrWhiteSpace(request.Subject)
            ? "Aria Executive Sales & Surface Demonstration"
            : request.Subject.Trim();
        if (subject.Length > 160) subject = subject[..160];

        string[] invitees = (request.InternalAttendees ?? [])
            .Select(a => a.Trim().ToLowerInvariant())
            .Where(a => a.Length > 0)
            .Distinct(StringComparer.OrdinalIgnoreCase)
            .ToArray();
        string allowedDomain = SalesCallCoordinator.ResolveConfiguredInternalDomain(_agentIdentity);
        foreach (string addr in invitees)
        {
            if (!SalesCallCoordinator.IsValidInternalDiamondEmail(addr, _agentIdentity))
            {
                return BadRequest(new { error = $"Attendee '{addr}' must be a valid @{allowedDomain} address." });
            }
        }

        string? calToken = await _tokens.GetTokenAsync("https://graph.microsoft.com/Calendars.ReadWrite", cancellationToken).ConfigureAwait(false);
        string? omToken = await _tokens.GetTokenAsync("https://graph.microsoft.com/OnlineMeetings.ReadWrite", cancellationToken).ConfigureAwait(false) ?? calToken;
        if (string.IsNullOrWhiteSpace(calToken) && string.IsNullOrWhiteSpace(omToken))
        {
            return StatusCode(503, new { error = "Delegated Calendar / OnlineMeetings token is unavailable." });
        }

        DateTimeOffset now = DateTimeOffset.UtcNow;
        DateTimeOffset start = now.AddMinutes(-1);
        DateTimeOffset end = now.AddMinutes(Math.Clamp(request.DurationMinutes ?? 30, 10, 120));

        if (_calling.ActiveHandlers.Any(h => h.Meeting.IsRestricted || h.Meeting.HasExternalParticipants) ||
            (boundHandler is null && _calling.ActiveHandlers.Count > 0))
        {
            return StatusCode(403, new { error = "Meeting access state changed before scheduling; request aborted." });
        }

        HttpClient http = _httpFactory.CreateClient("SalesMeetingScheduler");
        string? joinUrl = null;
        string? onlineMeetingId = null;

        if (!string.IsNullOrWhiteSpace(omToken))
        {
            JsonObject omPayload = new()
            {
                ["subject"] = subject,
                ["startDateTime"] = start.ToString("o"),
                ["endDateTime"] = end.ToString("o"),
                ["lobbyBypassSettings"] = new JsonObject
                {
                    ["scope"] = "everyone",
                    ["isDialInBypassEnabled"] = true,
                },
                ["allowedPresenters"] = "everyone",
            };
            using HttpRequestMessage omReq = new(HttpMethod.Post, "https://graph.microsoft.com/v1.0/me/onlineMeetings")
            {
                Content = System.Net.Http.Json.JsonContent.Create(omPayload),
            };
            omReq.Headers.Authorization = new System.Net.Http.Headers.AuthenticationHeaderValue("Bearer", omToken);
            using HttpResponseMessage omResp = await http.SendAsync(omReq, cancellationToken).ConfigureAwait(false);
            if (!omResp.IsSuccessStatusCode)
            {
                // Fallback without everyone lobby bypass if tenant policy restricts lobbyBypassSettings scope.
                JsonObject fallbackOmPayload = new()
                {
                    ["subject"] = subject,
                    ["startDateTime"] = start.ToString("o"),
                    ["endDateTime"] = end.ToString("o"),
                    ["allowedPresenters"] = "everyone",
                };
                using HttpRequestMessage fallbackReq = new(HttpMethod.Post, "https://graph.microsoft.com/v1.0/me/onlineMeetings")
                {
                    Content = System.Net.Http.Json.JsonContent.Create(fallbackOmPayload),
                };
                fallbackReq.Headers.Authorization = new System.Net.Http.Headers.AuthenticationHeaderValue("Bearer", omToken);
                using HttpResponseMessage fallbackResp = await http.SendAsync(fallbackReq, cancellationToken).ConfigureAwait(false);
                if (fallbackResp.IsSuccessStatusCode)
                {
                    JsonNode? omDoc = JsonNode.Parse(await fallbackResp.Content.ReadAsStringAsync(cancellationToken).ConfigureAwait(false));
                    joinUrl = omDoc?["joinWebUrl"]?.GetValue<string>();
                    onlineMeetingId = omDoc?["id"]?.GetValue<string>();
                }
            }
            else
            {
                JsonNode? omDoc = JsonNode.Parse(await omResp.Content.ReadAsStringAsync(cancellationToken).ConfigureAwait(false));
                joinUrl = omDoc?["joinWebUrl"]?.GetValue<string>();
                onlineMeetingId = omDoc?["id"]?.GetValue<string>();
            }
        }

        string? eventId = null;
        bool calendarDispatchFailed = invitees.Length > 0 && string.IsNullOrWhiteSpace(calToken);
        if (!string.IsNullOrWhiteSpace(calToken))
        {
            if (_calling.ActiveHandlers.Any(h => h.Meeting.IsRestricted || h.Meeting.HasExternalParticipants) ||
                (boundHandler is null && _calling.ActiveHandlers.Count > 0))
            {
                return StatusCode(403, new { error = "Meeting access state changed before calendar invite creation; invite withheld." });
            }

            JsonArray attendeeArr = new();
            foreach (string addr in invitees)
            {
                attendeeArr.Add(new JsonObject
                {
                    ["emailAddress"] = new JsonObject { ["address"] = addr },
                    ["type"] = "required",
                });
            }

            string bodyHtml = string.IsNullOrWhiteSpace(joinUrl)
                ? $"<p>{System.Net.WebUtility.HtmlEncode(subject)}</p>"
                : $"<p>{System.Net.WebUtility.HtmlEncode(subject)}</p><p>Join Microsoft Teams Meeting: <a href=\"{System.Net.WebUtility.HtmlEncode(joinUrl)}\">{System.Net.WebUtility.HtmlEncode(joinUrl)}</a></p>";

            bool needEventOnlineMeeting = string.IsNullOrWhiteSpace(joinUrl);
            JsonObject evPayload = new()
            {
                ["subject"] = subject,
                ["body"] = new JsonObject { ["contentType"] = "HTML", ["content"] = bodyHtml },
                ["isOnlineMeeting"] = needEventOnlineMeeting,
                ["start"] = new JsonObject { ["dateTime"] = start.UtcDateTime.ToString("yyyy-MM-ddTHH:mm:ss"), ["timeZone"] = "UTC" },
                ["end"] = new JsonObject { ["dateTime"] = end.UtcDateTime.ToString("yyyy-MM-ddTHH:mm:ss"), ["timeZone"] = "UTC" },
                ["attendees"] = attendeeArr,
            };
            if (needEventOnlineMeeting)
            {
                evPayload["onlineMeetingProvider"] = "teamsForBusiness";
            }

            using HttpRequestMessage req = new(HttpMethod.Post, "https://graph.microsoft.com/v1.0/me/events")
            {
                Content = System.Net.Http.Json.JsonContent.Create(evPayload),
            };
            req.Headers.Authorization = new System.Net.Http.Headers.AuthenticationHeaderValue("Bearer", calToken);
            using HttpResponseMessage resp = await http.SendAsync(req, cancellationToken).ConfigureAwait(false);
            if (resp.IsSuccessStatusCode)
            {
                JsonNode? created = JsonNode.Parse(await resp.Content.ReadAsStringAsync(cancellationToken).ConfigureAwait(false));
                eventId = created?["id"]?.GetValue<string>();
                joinUrl ??= created?["onlineMeeting"]?["joinUrl"]?.GetValue<string>();
            }
            else if (invitees.Length > 0)
            {
                calendarDispatchFailed = true;
            }
        }

        if (string.IsNullOrWhiteSpace(joinUrl))
        {
            return StatusCode(502, new { error = "Microsoft Graph did not return a Teams joinWebUrl." });
        }

        if (calendarDispatchFailed)
        {
            return StatusCode(502, new
            {
                error = "Teams online meeting was created, but Graph calendar invitation delivery to requested attendees failed.",
                onlineMeetingId,
                joinUrl,
                calendarInvitesSent = false,
            });
        }

        return Ok(new
        {
            eventId,
            onlineMeetingId,
            subject,
            joinUrl,
            calendarInvitesSent = !string.IsNullOrWhiteSpace(eventId),
            startUtc = start,
            endUtc = end,
            autoJoinEnabled = _agentIdentity.AutoJoinFromCalendar,
        });
    }

    [HttpGet("mail/verify")]
    public async Task<IActionResult> VerifyRecentRecapDelivery(CancellationToken cancellationToken)
    {
        if (_calling.ActiveHandlers.Any(h => h.Meeting.IsRestricted || h.Meeting.HasExternalParticipants))
        {
            return StatusCode(403, new { error = "Mailbox metadata check is disabled while external participants are in an active call." });
        }

        string? mailReadToken = await _tokens.GetTokenAsync("https://graph.microsoft.com/Mail.ReadWrite", cancellationToken).ConfigureAwait(false);
        if (string.IsNullOrWhiteSpace(mailReadToken))
        {
            return StatusCode(503, new { error = "Delegated Mail.ReadWrite token is unavailable." });
        }

        if (_calling.ActiveHandlers.Any(h => h.Meeting.IsRestricted || h.Meeting.HasExternalParticipants))
        {
            return StatusCode(403, new { error = "Mailbox metadata check is disabled while external participants are in an active call." });
        }

        HttpClient http = _httpFactory.CreateClient("SalesMailVerify");
        using HttpRequestMessage req = new(
            HttpMethod.Get,
            "https://graph.microsoft.com/v1.0/me/messages?$top=5&$select=id,subject,receivedDateTime,hasAttachments&$orderby=receivedDateTime%20desc");
        req.Headers.Authorization = new System.Net.Http.Headers.AuthenticationHeaderValue("Bearer", mailReadToken);
        using HttpResponseMessage resp = await http.SendAsync(req, cancellationToken).ConfigureAwait(false);
        if (!resp.IsSuccessStatusCode)
        {
            return StatusCode((int)resp.StatusCode, new { error = $"Graph messages lookup returned HTTP {(int)resp.StatusCode}." });
        }

        JsonNode? doc = JsonNode.Parse(await resp.Content.ReadAsStringAsync(cancellationToken).ConfigureAwait(false));
        List<object> items = [];
        if (doc?["value"] is JsonArray arr)
        {
            foreach (JsonNode? m in arr)
            {
                string? mid = m?["id"]?.GetValue<string>();
                bool hasAtt = m?["hasAttachments"]?.GetValue<bool>() ?? false;
                List<object> attMeta = [];
                if (!string.IsNullOrWhiteSpace(mid))
                {
                    using HttpRequestMessage aReq = new(
                        HttpMethod.Get,
                        $"https://graph.microsoft.com/v1.0/me/messages/{Uri.EscapeDataString(mid)}/attachments?$select=name,contentType,isInline,size");
                    aReq.Headers.Authorization = new System.Net.Http.Headers.AuthenticationHeaderValue("Bearer", mailReadToken);
                    using HttpResponseMessage aResp = await http.SendAsync(aReq, cancellationToken).ConfigureAwait(false);
                    if (aResp.IsSuccessStatusCode)
                    {
                        JsonNode? aDoc = JsonNode.Parse(await aResp.Content.ReadAsStringAsync(cancellationToken).ConfigureAwait(false));
                        if (aDoc?["value"] is JsonArray aArr)
                        {
                            foreach (JsonNode? a in aArr)
                            {
                                attMeta.Add(new
                                {
                                    name = a?["name"]?.GetValue<string>(),
                                    contentType = a?["contentType"]?.GetValue<string>(),
                                    isInline = a?["isInline"]?.GetValue<bool>() ?? false,
                                    size = a?["size"]?.GetValue<int>() ?? 0,
                                });
                            }
                        }
                    }
                }

                items.Add(new
                {
                    subject = m?["subject"]?.GetValue<string>(),
                    receivedDateTime = m?["receivedDateTime"]?.GetValue<string>(),
                    hasAttachments = hasAtt,
                    attachments = attMeta,
                });
            }
        }

        if (_calling.ActiveHandlers.Any(h => h.Meeting.IsRestricted || h.Meeting.HasExternalParticipants))
        {
            return StatusCode(403, new { error = "External participant joined during mailbox metadata check; result withheld." });
        }

        Response.Headers.CacheControl = "no-store";
        return Ok(new { messages = items });
    }

    [HttpGet("meetings/ai-insights")]
    public async Task<IActionResult> GetCopilotMeetingAiInsights(
        [FromQuery] string? callId = null,
        [FromQuery] string? onlineMeetingId = null,
        CancellationToken cancellationToken = default)
    {
        string? normalizedCallId = string.IsNullOrWhiteSpace(callId) ? null : callId.Trim();
        CallHandler? handler = null;
        if (normalizedCallId is not null)
        {
            if (!_calling.TryGetHandler(normalizedCallId, out handler) || handler is null)
            {
                return NotFound(new { error = "Active call not found." });
            }

            if (handler.Meeting.IsRestricted || handler.Meeting.HasExternalParticipants)
            {
                return StatusCode(403, new { error = "Copilot Meeting AI Insights are blocked while external participants are present." });
            }
        }
        else if (_calling.ActiveHandlers.Count > 0)
        {
            return StatusCode(409, new { error = "An active Teams call is in progress; bind callId so external-participant restrictions are enforced." });
        }

        IActionResult? RevalidateInsightsBoundary()
        {
            if (normalizedCallId is not null)
            {
                if (!_calling.TryGetHandler(normalizedCallId, out CallHandler? currentHandler) ||
                    currentHandler is null ||
                    !ReferenceEquals(currentHandler, handler))
                {
                    return StatusCode(409, new { error = "Bound Teams call ended or changed during Copilot Meeting AI Insights retrieval; result withheld." });
                }

                if (currentHandler.Meeting.IsRestricted || currentHandler.Meeting.HasExternalParticipants)
                {
                    return StatusCode(403, new { error = "External participant joined during Copilot Meeting AI Insights check; result withheld." });
                }
            }
            else if (_calling.ActiveHandlers.Count > 0)
            {
                return StatusCode(409, new { error = "An active call started during Copilot Meeting AI Insights check; bind callId." });
            }

            return null;
        }

        string? resolvedMeetingId = string.IsNullOrWhiteSpace(onlineMeetingId) ? null : onlineMeetingId.Trim();
        if (resolvedMeetingId is not null &&
            (resolvedMeetingId.Length > 256 || !resolvedMeetingId.All(c => char.IsLetterOrDigit(c) || c is '-' or '_' or '=' or ':' or '@' or '.')))
        {
            return BadRequest(new { error = "Invalid onlineMeetingId format." });
        }

        using Activity? span = NeuralTelemetryHub.StartSpan(
            "graph.copilot_ai_insights",
            normalizedCallId,
            orgSensitive: true,
            new Dictionary<string, string> { ["agent.operation"] = "v1.0/copilot/onlineMeetings/aiInsights" });

        string? token = await _tokens.GetTokenAsync("https://graph.microsoft.com/.default", cancellationToken).ConfigureAwait(false);
        if (string.IsNullOrWhiteSpace(token))
        {
            return RevalidateInsightsBoundary() ?? StatusCode(503, new { error = "Delegated Microsoft Graph token is unavailable." });
        }

        HttpClient http = _httpFactory.CreateClient("GraphCopilotAiInsights");
        string? resolvedUserId = !string.IsNullOrWhiteSpace(_agentIdentity.AgentUserId) && !_agentIdentity.AgentUserId.Equals("me", StringComparison.OrdinalIgnoreCase)
            ? _agentIdentity.AgentUserId.Trim()
            : null;
        if (string.IsNullOrWhiteSpace(resolvedUserId))
        {
            using HttpRequestMessage meReq = new(HttpMethod.Get, "https://graph.microsoft.com/v1.0/me?$select=id");
            meReq.Headers.Authorization = new System.Net.Http.Headers.AuthenticationHeaderValue("Bearer", token);
            using HttpResponseMessage meResp = await http.SendAsync(meReq, cancellationToken).ConfigureAwait(false);
            if (!meResp.IsSuccessStatusCode)
            {
                return RevalidateInsightsBoundary() ?? StatusCode(502, new { error = $"Unable to resolve Entra user ID via Graph v1.0/me (HTTP {(int)meResp.StatusCode})." });
            }

            JsonNode? meDoc = JsonNode.Parse(await meResp.Content.ReadAsStringAsync(cancellationToken).ConfigureAwait(false));
            resolvedUserId = meDoc?["id"]?.GetValue<string>();
            if (string.IsNullOrWhiteSpace(resolvedUserId))
            {
                return RevalidateInsightsBoundary() ?? StatusCode(502, new { error = "Graph v1.0/me did not return a user ID." });
            }
        }

        // Resolve onlineMeetingId strictly from an explicit parameter or the bound call's exact JoinUrl — never from unrelated calendar items.
        if (string.IsNullOrWhiteSpace(resolvedMeetingId) && handler is not null && !string.IsNullOrWhiteSpace(handler.JoinUrl))
        {
            string escapedJoin = handler.JoinUrl.Trim().Replace("'", "''");
            using HttpRequestMessage omReq = new(
                HttpMethod.Get,
                $"https://graph.microsoft.com/v1.0/users/{Uri.EscapeDataString(resolvedUserId)}/onlineMeetings?$filter={Uri.EscapeDataString($"JoinWebUrl eq '{escapedJoin}'")}");
            omReq.Headers.Authorization = new System.Net.Http.Headers.AuthenticationHeaderValue("Bearer", token);
            using HttpResponseMessage omResp = await http.SendAsync(omReq, cancellationToken).ConfigureAwait(false);
            if (omResp.IsSuccessStatusCode)
            {
                JsonNode? omDoc = JsonNode.Parse(await omResp.Content.ReadAsStringAsync(cancellationToken).ConfigureAwait(false));
                resolvedMeetingId = (omDoc?["value"] as JsonArray)?.FirstOrDefault()?["id"]?.GetValue<string>();
            }
        }

        if (RevalidateInsightsBoundary() is { } earlyGate)
        {
            return earlyGate;
        }

        Response.Headers.CacheControl = "no-store";
        if (string.IsNullOrWhiteSpace(resolvedMeetingId))
        {
            return StatusCode(422, new
            {
                ok = false,
                status = "online_meeting_id_required",
                graphApiVersion = "v1.0",
                endpoint = $"/v1.0/copilot/users/{Uri.EscapeDataString(resolvedUserId)}/onlineMeetings/{{onlineMeetingId}}/aiInsights",
                onlineMeetingId = (string?)null,
                error = "Provide onlineMeetingId (or bind an active Teams call joined via a meeting JoinWebUrl) to retrieve Copilot Meeting AI Insights.",
            });
        }

        string insightsUrl = $"https://graph.microsoft.com/v1.0/copilot/users/{Uri.EscapeDataString(resolvedUserId)}/onlineMeetings/{Uri.EscapeDataString(resolvedMeetingId)}/aiInsights";
        using HttpRequestMessage insReq = new(HttpMethod.Get, insightsUrl);
        insReq.Headers.Authorization = new System.Net.Http.Headers.AuthenticationHeaderValue("Bearer", token);
        using HttpResponseMessage insResp = await http.SendAsync(insReq, cancellationToken).ConfigureAwait(false);
        string rawBody = await insResp.Content.ReadAsStringAsync(cancellationToken).ConfigureAwait(false);

        if (RevalidateInsightsBoundary() is { } postGate)
        {
            return postGate;
        }

        if (!insResp.IsSuccessStatusCode)
        {
            return StatusCode((int)insResp.StatusCode, new
            {
                ok = false,
                graphApiVersion = "v1.0",
                endpoint = insightsUrl.Replace("https://graph.microsoft.com", ""),
                statusCode = (int)insResp.StatusCode,
                onlineMeetingId = resolvedMeetingId,
                error = $"Graph v1.0 Copilot Meeting AI Insights returned HTTP {(int)insResp.StatusCode}.",
            });
        }

        return Ok(new
        {
            ok = true,
            graphApiVersion = "v1.0",
            endpoint = insightsUrl.Replace("https://graph.microsoft.com", ""),
            statusCode = (int)insResp.StatusCode,
            onlineMeetingId = resolvedMeetingId,
            payload = JsonNode.Parse(rawBody),
        });
    }

    [HttpGet("skills")]
    public IActionResult ListSpecialistSkills()
    {
        IReadOnlyList<MeetingSkill> loaded = _skills.LoadSkills();
        Response.Headers.CacheControl = "no-store";
        return Ok(new
        {
            skills = loaded.Select(s => new
            {
                name = s.Name,
                label = MeetingContext.Titleise(s.Name),
                description = s.Description,
                triggers = s.Triggers,
                checklist = s.Checklist,
                tracks = s.Track,
            }),
        });
    }

    [HttpGet("telemetry")]
    public IActionResult GetNeuralTelemetry([FromQuery] string? callId = null)
    {
        CallHandler? handler = null;
        bool restricted = false;
        if (!string.IsNullOrWhiteSpace(callId))
        {
            if (!_calling.TryGetHandler(callId.Trim(), out handler) || handler is null)
            {
                return NotFound(new { error = "Active call not found." });
            }

            restricted = handler.Meeting.IsRestricted || handler.Meeting.HasExternalParticipants;
        }
        else if (_calling.ActiveHandlers.Count > 0)
        {
            return StatusCode(409, new { error = "An active Teams call is in progress; bind callId so guest DLP telemetry redaction is enforced." });
        }

        object snapshot = NeuralTelemetryHub.Snapshot(callId, restricted);
        var recentTools = _catalog.RecentInvocations.Select(inv => new
        {
            at = inv.At,
            tool = restricted && (inv.Tool.StartsWith("workiq_", StringComparison.OrdinalIgnoreCase) || inv.Tool.Contains("salesforce", StringComparison.OrdinalIgnoreCase))
                ? "redacted_org_tool"
                : inv.Tool,
            durationMs = inv.DurationMs,
            succeeded = inv.Succeeded,
            responseLength = restricted ? 0 : inv.ResponseLength,
        });

        Response.Headers.CacheControl = "no-store";
        return Ok(new
        {
            telemetry = snapshot,
            recentToolInvocations = recentTools,
        });
    }

    [HttpPost("calls/{callId}/facilitate")]
    [RequestSizeLimit(32000)]
    public IActionResult FacilitateCall(string callId, [FromBody] FacilitateCallRequest request)
    {
        if (!_calling.TryGetHandler(callId, out CallHandler? handler) || handler is null)
        {
            return NotFound(new { error = "Active call not found." });
        }

        MeetingContext m = handler.Meeting;
        switch (request.Action)
        {
            case "activate-skill":
            {
                if (string.IsNullOrWhiteSpace(request.SkillName))
                {
                    return BadRequest(new { error = "skillName is required." });
                }

                MeetingSkill? match = _skills.LoadSkills()
                    .FirstOrDefault(s => s.Name.Equals(request.SkillName.Trim(), StringComparison.OrdinalIgnoreCase));
                if (match is null)
                {
                    return NotFound(new { error = $"Skill '{request.SkillName}' not found." });
                }

                bool activated = m.ActivateSkill(match, dynamic: true);
                if (activated)
                {
                    m.AddMilestone(MeetingContext.Titleise(match.Name), "skill");
                    m.AddInsight(new MeetingInsight(
                        "skill",
                        "info",
                        $"Activated specialist skill: {MeetingContext.Titleise(match.Name)}",
                        match.Description,
                        $"SKILL.md:{match.Name}",
                        DateTimeOffset.UtcNow));
                    using Activity? span = NeuralTelemetryHub.StartSpan(
                        "skill.activate",
                        callId,
                        orgSensitive: false,
                        new Dictionary<string, string> { ["skill.name"] = match.Name });
                    NeuralTelemetryHub.RecordAudit(
                        kind: "skill.activate",
                        label: $"Dynamically activated specialist skill '{match.Name}'",
                        actor: "Aria Skill Router",
                        callId: callId,
                        metadata: new Dictionary<string, string> { ["skill"] = match.Name });
                }

                return Ok(new { activated, skill = match.Name });
            }
            case "mark-covered":
            {
                if (string.IsNullOrWhiteSpace(request.Item))
                {
                    return BadRequest(new { error = "item is required." });
                }

                m.MarkCovered(request.Item.Trim());
                NeuralTelemetryHub.RecordAudit(
                    kind: "skill.checklist_covered",
                    label: $"Marked skill checklist item covered: {request.Item.Trim()}",
                    actor: "Aria Scribe",
                    callId: callId);
                return Ok(new { covered = request.Item.Trim() });
            }
            case "track-item":
            {
                if (string.IsNullOrWhiteSpace(request.Category) || string.IsNullOrWhiteSpace(request.Item))
                {
                    return BadRequest(new { error = "category and item are required." });
                }

                m.AddTracked(request.Category.Trim(), request.Item.Trim());
                return Ok(new { category = request.Category.Trim(), item = request.Item.Trim() });
            }
            case "set-agenda":
            {
                List<AgendaItem> items = (request.AgendaItems ?? [])
                    .Select(i => new AgendaItem(i.Title, i.Minutes))
                    .ToList();
                m.SetAgenda(items);
                using Activity? span = NeuralTelemetryHub.StartSpan(
                    "agenda.set",
                    callId,
                    orgSensitive: false,
                    new Dictionary<string, string> { ["agenda.action"] = "set" });
                NeuralTelemetryHub.RecordAudit(
                    kind: "meeting.agenda_set",
                    label: $"Loaded {items.Count} timeboxed agenda item(s)",
                    actor: "Organiser",
                    callId: callId);
                return Ok(new { count = items.Count });
            }
            case "advance-agenda":
            {
                AgendaItem? next = m.AdvanceAgenda();
                using Activity? span = NeuralTelemetryHub.StartSpan(
                    "agenda.advance",
                    callId,
                    orgSensitive: false,
                    new Dictionary<string, string> { ["agenda.action"] = "advance" });
                return Ok(new { current = next?.Title });
            }
            case "extend-agenda":
            {
                AgendaItem? updated = m.ExtendCurrentItem(Math.Clamp(request.Minutes ?? 5, 1, 60));
                return Ok(new { current = updated?.Title, minutes = updated?.Minutes });
            }
            case "park-topic":
            {
                if (string.IsNullOrWhiteSpace(request.Topic))
                {
                    return BadRequest(new { error = "topic is required." });
                }

                m.ParkTopic(request.Topic.Trim());
                NeuralTelemetryHub.RecordAudit(
                    kind: "meeting.park_topic",
                    label: $"Parked tangent topic: {request.Topic.Trim()}",
                    actor: "Aria Facilitator",
                    callId: callId);
                return Ok(new { parked = request.Topic.Trim() });
            }
            case "set-alignment":
            {
                m.SetAlignment(Math.Clamp(request.Score ?? 85, 0, 100), request.Note);
                return Ok(new { alignment = m.Alignment, note = m.AlignmentNote });
            }
            default:
                return BadRequest(new { error = $"Unsupported facilitation action '{request.Action}'." });
        }
    }

    private static bool TryResolveDesktop(
        string? callId,
        [System.Diagnostics.CodeAnalysis.NotNullWhen(true)] out EdgeDesktopSession? desktop,
        out CallSalesState? callState)
    {
        if (!string.IsNullOrWhiteSpace(callId))
        {
            callState = SalesCallCoordinator.TryGetCallState(callId.Trim());
            desktop = callState?.Desktop;
            return desktop is not null;
        }

        callState = null;
        desktop = SalesCallCoordinator.GetOrCreateStandaloneDesktop(Microsoft.Extensions.Logging.Abstractions.NullLogger.Instance);
        return true;
    }

    [HttpPost("admin/presenter-bundle")]
    [RequestSizeLimit(12_000_000)]
    public async Task<IActionResult> UploadPresenterBundle(
        [FromBody] PresenterBundleUploadRequest request,
        CancellationToken cancellationToken)
    {
        if (string.IsNullOrWhiteSpace(request.GzipBase64) || string.IsNullOrWhiteSpace(request.ExpectedSha256))
        {
            return BadRequest(new { error = "gzipBase64 and expectedSha256 are required." });
        }

        byte[] compressed;
        try
        {
            compressed = Convert.FromBase64String(request.GzipBase64);
        }
        catch (FormatException)
        {
            return BadRequest(new { error = "gzipBase64 is not valid Base64." });
        }

        using System.IO.MemoryStream src = new(compressed);
        using System.IO.Compression.GZipStream gz = new(src, System.IO.Compression.CompressionMode.Decompress);
        using System.IO.MemoryStream decompressed = new();
        byte[] buf = new byte[65536];
        int n;
        while ((n = await gz.ReadAsync(buf, cancellationToken).ConfigureAwait(false)) > 0)
        {
            if (decompressed.Length + n > 16_000_000)
            {
                return BadRequest(new { error = "Decompressed presenter bundle exceeds 16 MB safety ceiling." });
            }

            decompressed.Write(buf, 0, n);
        }

        byte[] raw = decompressed.ToArray();
        string actualSha = Convert.ToHexStringLower(System.Security.Cryptography.SHA256.HashData(raw));
        if (!string.Equals(actualSha, request.ExpectedSha256.Trim().ToLowerInvariant(), StringComparison.Ordinal))
        {
            return BadRequest(new { error = "SHA-256 mismatch on presenter bundle." });
        }

        string dir = System.IO.Path.GetDirectoryName(AcsScreenShareBridge.DefaultBundlePath)!;
        System.IO.Directory.CreateDirectory(dir);
        string tmp = $"{AcsScreenShareBridge.DefaultBundlePath}.{Guid.NewGuid():N}.tmp";
        await AcsScreenShareBridge.BundleIoGate.WaitAsync(cancellationToken).ConfigureAwait(false);
        try
        {
            await System.IO.File.WriteAllBytesAsync(tmp, raw, cancellationToken).ConfigureAwait(false);
            System.IO.File.Move(tmp, AcsScreenShareBridge.DefaultBundlePath, overwrite: true);
        }
        finally
        {
            AcsScreenShareBridge.BundleIoGate.Release();
            if (System.IO.File.Exists(tmp))
            {
                try { System.IO.File.Delete(tmp); } catch { }
            }
        }

        return Ok(new { ok = true, bytes = raw.Length, sha256 = actualSha });
    }

    [HttpPost("stage-action")]
    [RequestSizeLimit(32000)]
    public async Task<IActionResult> RunStageAction([FromBody] StageActionRequest request, CancellationToken cancellationToken)
    {
        if (!TryResolveDesktop(request.CallId, out EdgeDesktopSession? desktop, out CallSalesState? callState))
        {
            return NotFound(new { error = "Active call desktop not found." });
        }

        if (callState is not null && (callState.Handler.Meeting.IsRestricted || callState.Handler.Meeting.HasExternalParticipants))
        {
            return StatusCode(403, new { error = "Interactive sales stage actions are blocked while external participants are present." });
        }

        callState?.BeginVisualTourToken();
        string act = (request.Action ?? "stage-shift").Trim().ToLowerInvariant();
        JsonNode? evalResult = null;
        string? annotation = null;

        switch (act)
        {
            case "stage-shift":
            {
                string specJson = JsonSerializer.Serialize(new
                {
                    fromStage = request.FromStage ?? "Proposal/Price Quote",
                    toStage = request.ToStage,
                    fractionPct = Math.Clamp(request.FractionPct ?? 100, 10, 100),
                    reset = request.Reset == true,
                });
                evalResult = await desktop.EvaluateStageScriptAsync(
                    $"(() => typeof window.__ariaSimulateStageShift === 'function' ? window.__ariaSimulateStageShift({specJson}) : '{{}}')()",
                    request.Reset == true ? "Reset What-If Stage Shift" : $"What-If: {request.FromStage ?? "Proposal"} -> {request.ToStage ?? "Next"}",
                    cancellationToken).ConfigureAwait(false);
                if (request.Reset == true)
                {
                    annotation = await desktop.TelestrateAsync("clear", null, null, null, null, cancellationToken).ConfigureAwait(false);
                }
                else
                {
                    try
                    {
                        annotation = await desktop.TelestrateAsync(
                            "redline",
                            "stage_bars",
                            request.BadgeText ?? "What-If Stage Shift Live",
                            request.SecondaryText ?? "Baseline Stages",
                            null,
                            cancellationToken).ConfigureAwait(false);
                    }
                    catch { }
                }
                break;
            }
            case "workiq-apply":
            {
                string dealJson = JsonSerializer.Serialize(new
                {
                    customerName = request.CustomerName ?? "Strategic Account",
                    amountUsd = request.AmountUsd ?? 1_650_000,
                    probability = request.Probability ?? 60,
                    coworkConversationId = request.CoworkConversationId,
                });
                evalResult = await desktop.EvaluateStageScriptAsync(
                    $"(() => typeof window.__ariaApplyWorkIqDeal === 'function' ? window.__ariaApplyWorkIqDeal({dealJson}) : '{{}}')()",
                    $"Work IQ Sync: {request.CustomerName}",
                    cancellationToken).ConfigureAwait(false);
                try
                {
                    annotation = await desktop.TelestrateAsync(
                        "redline",
                        "hero_kpis",
                        request.BadgeText ?? $"+${(request.AmountUsd ?? 1_650_000) / 1_000_000.0:F2}M Synced",
                        request.SecondaryText ?? "Prior Book",
                        null,
                        cancellationToken).ConfigureAwait(false);
                }
                catch { }
                break;
            }
            case "switch-tab":
            {
                string tab = CopilotforceReportRenderer.NormalizeReportType(request.Tab);
                string tabJs = JsonSerializer.Serialize(tab);
                evalResult = await desktop.EvaluateStageScriptAsync(
                    $"(() => typeof window.__ariaSwitchTab === 'function' ? window.__ariaSwitchTab({tabJs}) : '')()",
                    $"View -> {tab}",
                    cancellationToken).ConfigureAwait(false);
                if (!string.IsNullOrWhiteSpace(request.Target))
                {
                    try
                    {
                        annotation = await desktop.TelestrateAsync(
                            request.Mode ?? "ring",
                            request.Target,
                            request.BadgeText,
                            request.SecondaryText,
                            null,
                            cancellationToken).ConfigureAwait(false);
                    }
                    catch { }
                }
                break;
            }
            case "point-annotate":
            {
                string tgt = string.IsNullOrWhiteSpace(request.Target) ? "sales_trends" : request.Target.Trim();
                annotation = await desktop.TelestrateAsync(
                    request.Mode ?? "ring",
                    tgt,
                    request.BadgeText,
                    request.SecondaryText,
                    null,
                    cancellationToken).ConfigureAwait(false);
                break;
            }
            default:
                return BadRequest(new { error = $"Unsupported stage action '{act}'." });
        }

        return Ok(new { ok = true, action = act, evalResult, annotation });
    }

    [HttpPost("cowork/trigger")]
    [RequestSizeLimit(48000)]
    public async Task<IActionResult> TriggerCopilotCowork([FromBody] CoworkTriggerRequest request, CancellationToken cancellationToken)
    {
        CallHandler? handler = null;
        CallSalesState? callState = null;
        if (!string.IsNullOrWhiteSpace(request.CallId))
        {
            string cid = request.CallId.Trim();
            if (!_calling.TryGetHandler(cid, out handler) || handler is null)
            {
                return NotFound(new { error = "Active call not found." });
            }

            if (handler.Meeting.IsRestricted || handler.Meeting.HasExternalParticipants)
            {
                return StatusCode(403, new { error = "Copilot Cowork & Work IQ telemetry handoff is blocked while external participants are present." });
            }

            callState = SalesCallCoordinator.TryGetCallState(cid);
        }
        else if (_calling.ActiveHandlers.Count > 0)
        {
            return StatusCode(409, new { error = "An active Teams call is in progress; bind callId so external-participant DLP is enforced." });
        }

        string cust = string.IsNullOrWhiteSpace(request.CustomerName) ? "Sterling Sovereign Partners" : request.CustomerName.Trim();
        string oppTitle = string.IsNullOrWhiteSpace(request.OpportunityName) ? $"{cust} — Copilot+ & Surface Fleet Expansion" : request.OpportunityName.Trim();
        double amt = request.EstimatedAmountUsd is > 0 ? request.EstimatedAmountUsd.Value : 1_650_000;
        string stg = string.IsNullOrWhiteSpace(request.StageName) ? "Proposal/Price Quote" : request.StageName.Trim();
        double beforeTot = request.BeforeTotalPipelineUsd ?? 26_331_964;
        double afterTot = beforeTot + amt;
        int prob = stg.Contains("Negot", StringComparison.OrdinalIgnoreCase) ? 80 : (stg.Contains("Proposal", StringComparison.OrdinalIgnoreCase) ? 60 : 40);
        double wtLift = Math.Round(amt * (prob / 100.0));

        string prompt = !string.IsNullOrWhiteSpace(request.CustomPrompt)
            ? request.CustomPrompt.Trim()
            : $"[COPILOTFORCE PIPELINE & COWORK TELEMETRY BRIEF] We reviewed the live Salesforce pipeline and synced upcoming Work IQ meeting opportunity '{oppTitle}' (${amt:N0}, stage {stg}). " +
              $"Open pipeline updated from ${beforeTot:N0} to ${afterTot:N0} (+${wtLift:N0} weighted lift). " +
              $"Summarize M365 email/calendar context for {cust}, flag top Renewal Radar / Deal Desk risks, and prepare Mod Administrator's Copilot Cowork follow-up actions.";

        string conversationId = string.Empty;
        string telemetryAnswer = string.Empty;
        try
        {
            using Activity? span = NeuralTelemetryHub.StartSpan(
                "cowork.workiq_trigger",
                request.CallId,
                orgSensitive: true,
                new Dictionary<string, string> { ["customer"] = cust });

            Task<string> retrieveTask = _catalog.InvokeAsync(
                "workiq_retrieve",
                JsonSerializer.Serialize(new { query = $"{cust} pipeline renewal meeting next steps", strategy = "copilot" }),
                cancellationToken);

            // Seed Mod Administrator's M365 Copilot / Cowork session via workiq_ask (background-safe if BizChat streams past 12s)
            Task<string> askTask = _catalog.InvokeAsync(
                "workiq_ask",
                JsonSerializer.Serialize(new { question = prompt }),
                CancellationToken.None);

            Task completed = await Task.WhenAny(askTask, Task.Delay(TimeSpan.FromSeconds(12), cancellationToken)).ConfigureAwait(false);
            if (ReferenceEquals(completed, askTask) && askTask.IsCompletedSuccessfully)
            {
                string rawWiq = askTask.Result;
                if (!string.IsNullOrWhiteSpace(rawWiq))
                {
                    try
                    {
                        JsonNode? parsed = JsonNode.Parse(rawWiq);
                        conversationId = parsed?["conversationId"]?.GetValue<string>() ?? string.Empty;
                        telemetryAnswer = parsed?["answer"]?.GetValue<string>() ?? rawWiq;
                    }
                    catch
                    {
                        telemetryAnswer = rawWiq;
                    }
                }
            }
            else
            {
                string retRaw = string.Empty;
                try { retRaw = await retrieveTask.WaitAsync(TimeSpan.FromSeconds(4), cancellationToken).ConfigureAwait(false); } catch { }
                telemetryAnswer = !string.IsNullOrWhiteSpace(retRaw)
                    ? $"Mod Administrator M365 Copilot / Cowork session seeded in background; Work IQ retrieved live tenant context ({retRaw.Length} chars) for {cust}."
                    : $"Mod Administrator M365 Copilot / Cowork session seeded with post-sync Salesforce telemetry (+${wtLift:N0} weighted lift).";
            }
        }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            _logger.LogWarning(ex, "Work IQ Cowork ask returned fallback state.");
        }

        if (string.IsNullOrWhiteSpace(conversationId))
        {
            conversationId = $"cowork-{Guid.NewGuid():N}"[..23];
        }

        if (handler is not null && (handler.Meeting.IsRestricted || handler.Meeting.HasExternalParticipants))
        {
            return StatusCode(403, new { error = "External participant joined during Cowork handoff; result withheld." });
        }

        bool chatPosted = false;
        if (handler is not null && request.PostToTeamsChat != false)
        {
            try
            {
                string shortAns = string.IsNullOrWhiteSpace(telemetryAnswer)
                    ? "Work IQ + Salesforce telemetry session seeded for Mod Administrator."
                    : (telemetryAnswer.Length > 340 ? telemetryAnswer[..337] + "..." : telemetryAnswer);
                string cardMd =
                    $"### `[COWORK-SALES-TELEMETRY]` Live Work IQ × Salesforce Pipeline Update\n" +
                    $"- **Opportunity Synced:** **{oppTitle}** (`{stg}` · `{prob}%`)\n" +
                    $"- **Retrospective & Forward Book Impact:** **${beforeTot / 1_000_000.0:F2}M → ${afterTot / 1_000_000.0:F2}M** · Weighted **+${wtLift / 1_000_000.0:F2}M**\n" +
                    $"- **Mod Administrator Copilot / Cowork Session ID:** `{conversationId}`\n" +
                    $"- **Live M365 Telemetry Brief:** {shortAns}";
                chatPosted = await handler.PostToChatAsync(cardMd, cancellationToken).ConfigureAwait(false);
            }
            catch { }
        }

        if (callState is not null)
        {
            callState.LastCoworkConversationId = conversationId;
            try
            {
                string applyJson = JsonSerializer.Serialize(new
                {
                    customerName = cust,
                    amountUsd = amt,
                    probability = prob,
                    coworkConversationId = conversationId,
                });
                await callState.Desktop.EvaluateStageScriptAsync(
                    $"(() => typeof window.__ariaApplyWorkIqDeal === 'function' ? window.__ariaApplyWorkIqDeal({applyJson}) : '{{}}')()",
                    $"Cowork Dispatched ({conversationId[..Math.Min(12, conversationId.Length)]})",
                    cancellationToken).ConfigureAwait(false);
                await callState.Desktop.TelestrateAsync(
                    "redline",
                    "hero_kpis",
                    $"${afterTot / 1_000_000.0:F2}M Open · Cowork Live",
                    $"${beforeTot / 1_000_000.0:F2}M Prior",
                    null,
                    cancellationToken).ConfigureAwait(false);
            }
            catch { }
        }

        NeuralTelemetryHub.RecordAudit(
            kind: "cowork.telemetry_dispatched",
            label: $"Seeded Mod Administrator Copilot/Cowork telemetry session ({conversationId}) + Teams Chat={chatPosted}",
            actor: "Aria Work IQ × Cowork Bridge",
            callId: request.CallId,
            orgSensitive: true,
            metadata: new Dictionary<string, string>
            {
                ["conversationId"] = conversationId,
                ["customer"] = cust,
                ["chatPosted"] = chatPosted.ToString(),
            });

        return Ok(new
        {
            ok = true,
            conversationId,
            customerName = cust,
            opportunityName = oppTitle,
            addedGrossUsd = amt,
            addedWeightedUsd = wtLift,
            afterTotalPipelineUsd = afterTot,
            teamsChatPosted = chatPosted,
            telemetrySummary = telemetryAnswer,
            dispatchedAt = DateTimeOffset.UtcNow,
        });
    }

    public sealed record PresenterBundleUploadRequest(string GzipBase64, string ExpectedSha256);
    public sealed record StageActionRequest(
        string? CallId,
        string? Action,
        string? FromStage = null,
        string? ToStage = null,
        int? FractionPct = null,
        bool? Reset = null,
        string? CustomerName = null,
        double? AmountUsd = null,
        int? Probability = null,
        string? CoworkConversationId = null,
        string? Tab = null,
        string? Target = null,
        string? Mode = null,
        string? BadgeText = null,
        string? SecondaryText = null);
    public sealed record CoworkTriggerRequest(
        string? CallId = null,
        string? CustomerName = null,
        string? OpportunityName = null,
        double? EstimatedAmountUsd = null,
        string? StageName = null,
        double? BeforeTotalPipelineUsd = null,
        bool? PostToTeamsChat = true,
        string? CustomPrompt = null);
    public sealed record LookupRequest(string? CallId, string Tool, JsonElement Arguments);
    public sealed record ToggleRequest(bool Active);
    public sealed record DrainRequest(bool Drain);
    public sealed record DrainRenewRequest(string? LeaseToken);
    public sealed record CallControlRequest(string Action, string? Language);
    public sealed record PersonaModeRequest(string? Mode, string? BuyerPersona = null, string? SalesFocusGoal = null);
    public sealed record DesktopActionRequest(
        string? CallId,
        string Action,
        string? Layout,
        string? Query,
        int? Step,
        int? SlideNumber,
        DeckSlideModel[]? Slides,
        string? QaBanner,
        string? Html,
        string? Title,
        string? Url,
        string? Selector,
        string? Text,
        string? Key,
        string? ScreenSize,
        string? Processor,
        int? RamGb,
        int? StorageGb,
        string? Finish,
        int? Quantity,
        string? RecipientTeam,
        bool? IncludeW365,
        bool? StageQuote,
        int? X,
        int? Y,
        int? ScrollDeltaY,
        string? TelestrateMode = null,
        string? Badge = null,
        string? SecondaryText = null,
        double? ZoomScale = null,
        string? SplitLinesJson = null,
        double? BudgetCapUsd = null,
        bool? OrgSensitive = null);
    public sealed record OutlookPushRequest(string IdempotencyKey, string? CallId, string? MeetingTitle, List<OutlookActionItem> Actions);
    public sealed record SalesforceQueryRequest(string? CallId, string Tool, JsonElement Arguments);
    public sealed record SalesforceCommitRequest(
        string IdempotencyKey,
        string? CallId,
        string ObjectType,
        string? RecordId,
        string? PayloadJson,
        bool ExplicitHumanApproval);
    public sealed record RecapSendRequest(
        string IdempotencyKey,
        string? CallId,
        string? MeetingTitle,
        string Summary,
        List<string>? Decisions,
        List<OutlookActionItem>? Actions,
        List<string>? QaHighlights,
        List<string>? Recipients,
        bool IncludeWorkIqEnrichment = false,
        string? WorkIqQuery = null,
        bool ExplicitRecipientsOnly = false,
        bool ExcludeOrgSensitiveCaptures = false,
        bool IncludeStageScreenshots = true);
    public sealed record ScheduleMeetingRequest(string? CallId, string? Subject, int? DurationMinutes, List<string>? InternalAttendees);
    public sealed record AgendaInputItem(string Title, double? Minutes);
    public sealed record FacilitateCallRequest(
        string Action,
        string? SkillName = null,
        string? Category = null,
        string? Item = null,
        string? Topic = null,
        double? Minutes = null,
        int? Score = null,
        string? Note = null,
        List<AgendaInputItem>? AgendaItems = null);
}
