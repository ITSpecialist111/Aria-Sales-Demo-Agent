using System.ClientModel.Primitives;
using System.Text.Json;
using System.Text.RegularExpressions;
using Azure.AI.VoiceLive;
using RtBot.Configuration;
using RtBot.Facilitator;
using RtBot.Media;

namespace RtBot.Voice;

/// <summary>
/// Bridges one Teams meeting's audio to one Azure AI Voice Live session using Microsoft MAI-Voice-2.1-Flash
/// (with automatic self-healing fallback to DragonHDLatestNeural) and Aria's live D-ID video + browser persona.
/// </summary>
public sealed class VoiceLiveBridge : IAsyncDisposable
{
    private const int MaxReconnectAttempts = 5;
    private const string PrimaryMaiVoiceEnGb = "en-GB-Emily:MAI-Voice-2.1-Flash";
    private const string PrimaryMaiStyle = "excited";
    private const string FallbackHdVoiceEnGb = "en-GB-Ada:DragonHDLatestNeural";
    private static readonly TimeSpan MaxWaitForGap = TimeSpan.FromSeconds(8);
    private static readonly TimeSpan ToolTimeout = TimeSpan.FromSeconds(60);

    private readonly VoiceOptions _options;
    private readonly VoiceLiveClient _client;
    private readonly ILogger<VoiceLiveBridge> _logger;
    private readonly CancellationTokenSource _cts = new();
    private readonly Dictionary<string, (string Speaker, DateTimeOffset Started)> _turnSpeakers = new();
    private readonly Regex _namePattern;

    private sealed class SessionToolTracker
    {
        public int InFlight;
        public int PendingOutputs;
    }

    private MeetingContext? _meeting;
    private MeetingToolset? _tools;
    private Func<string>? _currentSpeaker;
    private VoiceLiveSession? _session;
    private SessionToolTracker _toolTracker = new();
    private OutboundAudioPacer? _pacer;
    private Task? _receiveLoop;
    private int _disposed;
    private volatile bool _someoneSpeaking;
    private volatile bool _responseActive;
    private int _voiceFallbackTier;
    private DateTimeOffset _responseStartedAt;
    private DateTimeOffset _lastAgentReplyAt = DateTimeOffset.MinValue;
    private string? _lastAddressedBy;
    private string _language;
    private int _briefingSeq;
    private string? _lastBriefingItemId;

    public VoiceLiveBridge(VoiceOptions options, VoiceLiveClient client, ILogger<VoiceLiveBridge> logger)
    {
        _options = options;
        _language = string.IsNullOrWhiteSpace(options.Language) ? "en-GB" : options.Language.Trim();
        _client = client;
        _logger = logger;

        IEnumerable<string> names = _options.NameAliases.Append(_options.AgentName).Append("Aira").Select(Regex.Escape);
        _namePattern = new Regex(
            $@"\b({string.Join('|', names.Distinct(StringComparer.OrdinalIgnoreCase))})\b",
            RegexOptions.IgnoreCase | RegexOptions.CultureInvariant | RegexOptions.Compiled);
    }

    public event Func<string, Task>? AgentSpoke;

    public event Action? AgentAudioResponseDone;

    public event Func<Task>? SessionLost;

    private readonly SemaphoreSlim _sessionGate = new(1, 1);
    private bool _responseEmittedAudio;
    private long _authEpoch;
    private long _sessionEpoch;
    private long _sessionPacerGeneration;
    private volatile bool _wasRestricted;
    private volatile bool _sessionIsRestricted;
    private volatile bool _intentionalRotate;
    private volatile bool _lastSessionSustainedHealthy;

    public bool IsAgentSpeaking => _pacer?.IsSpeaking == true;

    public string ActiveVoiceSummary
    {
        get
        {
            var (voiceName, voiceStyle) = ResolveVoiceAndStyle();
            return string.IsNullOrEmpty(voiceStyle) ? voiceName : $"{voiceName} (style={voiceStyle})";
        }
    }

    private bool IsResponding => _responseActive && DateTimeOffset.UtcNow - _responseStartedAt < TimeSpan.FromSeconds(45);

    public AgentPresence Presence =>
        IsAgentSpeaking ? AgentPresence.Speaking
        : Volatile.Read(ref _toolTracker.InFlight) > 0 || IsResponding ? AgentPresence.Thinking
        : _someoneSpeaking ? AgentPresence.Listening
        : AgentPresence.Ready;

    public void SetLanguage(string language) =>
        _language = string.IsNullOrWhiteSpace(language) ? "en-GB" : language.Trim();

    public void Attach(MeetingContext meeting, MeetingToolset tools, Func<string> currentSpeaker)
    {
        _meeting = meeting;
        _tools = tools;
        _currentSpeaker = currentSpeaker;
    }

    public async Task StartAsync(OutboundAudioPacer pacer, CancellationToken cancellationToken)
    {
        ObjectDisposedException.ThrowIf(Volatile.Read(ref _disposed) != 0, this);
        _pacer = pacer;
        using CancellationTokenSource linked = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken, _cts.Token);
        await _sessionGate.WaitAsync(linked.Token).ConfigureAwait(false);
        try
        {
            ObjectDisposedException.ThrowIf(Volatile.Read(ref _disposed) != 0 || _cts.IsCancellationRequested, this);
            await OpenSessionAsync(linked.Token).ConfigureAwait(false);
            CancellationToken loopToken = _cts.Token;
            _receiveLoop = Task.Run(() => RunSessionLoopAsync(loopToken), CancellationToken.None);
        }
        finally
        {
            _sessionGate.Release();
        }
    }

    private void RevokeConfidentialSpeechImmediatelyIfRestricted()
    {
        bool restrictedNow = _meeting?.IsRestricted == true || _meeting?.HasExternalParticipants == true;
        if (restrictedNow && !_wasRestricted)
        {
            Interlocked.Increment(ref _authEpoch);
            Interlocked.Exchange(ref _toolTracker.PendingOutputs, 0);
            _wasRestricted = true;
            _responseActive = false;
            _responseEmittedAudio = false;
            _pacer?.RevokeAndFlush();
        }
    }

    public async Task RefreshSessionAsync(CancellationToken cancellationToken)
    {
        ObjectDisposedException.ThrowIf(Volatile.Read(ref _disposed) != 0 || _cts.IsCancellationRequested, this);
        RevokeConfidentialSpeechImmediatelyIfRestricted();

        await _sessionGate.WaitAsync(cancellationToken).ConfigureAwait(false);
        try
        {
            if (Volatile.Read(ref _disposed) != 0 || _cts.IsCancellationRequested)
            {
                return;
            }
            RevokeConfidentialSpeechImmediatelyIfRestricted();
            bool restrictedNow = _meeting?.IsRestricted == true || _meeting?.HasExternalParticipants == true;
            if (restrictedNow && !_sessionIsRestricted)
            {
                Interlocked.Increment(ref _authEpoch);
                Interlocked.Exchange(ref _toolTracker.PendingOutputs, 0);
                _wasRestricted = true;
                _responseActive = false;
                _responseEmittedAudio = false;
                _pacer?.RevokeAndFlush();
                _intentionalRotate = true;
                await CloseSessionAsync().ConfigureAwait(false);
                await OpenSessionAsync(cancellationToken).ConfigureAwait(false);
                _logger.LogInformation(
                    "Rotated to clean restricted Voice Live session (epoch={Epoch}, tools={Count}).",
                    Interlocked.Read(ref _authEpoch),
                    _tools?.AvailableSpecs().Count);
                return;
            }

            _wasRestricted = restrictedNow;
            VoiceLiveSession? session = _session;
            if (session is null)
            {
                return;
            }

            await session.ConfigureSessionAsync(BuildSessionOptions(), cancellationToken).ConfigureAwait(false);

            // Re-check after network ConfigureSessionAsync in case a guest arrived while _sessionGate was held!
            if ((_meeting?.IsRestricted == true || _meeting?.HasExternalParticipants == true) && !_sessionIsRestricted)
            {
                Interlocked.Increment(ref _authEpoch);
                Interlocked.Exchange(ref _toolTracker.PendingOutputs, 0);
                _wasRestricted = true;
                _responseActive = false;
                _responseEmittedAudio = false;
                _pacer?.RevokeAndFlush();
                _intentionalRotate = true;
                await CloseSessionAsync().ConfigureAwait(false);
                await OpenSessionAsync(cancellationToken).ConfigureAwait(false);
                return;
            }

            _logger.LogInformation(
                "Session reconfigured. Voice={Voice} Restricted={Restricted} Tools={Count}",
                ActiveVoiceSummary,
                _meeting?.IsRestricted,
                _tools?.AvailableSpecs().Count);
        }
        finally
        {
            _sessionGate.Release();
        }
    }

    public async Task SendAudioAsync(byte[] pcm16k, CancellationToken cancellationToken)
    {
        VoiceLiveSession? session = _session;
        if (session is null || cancellationToken.IsCancellationRequested)
        {
            return;
        }

        try
        {
            await session.SendInputAudioAsync(pcm16k, CancellationToken.None).ConfigureAwait(false);
        }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            _logger.LogDebug(ex, "Dropped an input audio frame.");
        }
    }

    public async Task SayAsync(string text, CancellationToken cancellationToken)
    {
        VoiceLiveSession? session = _session;
        if (session is null)
        {
            return;
        }

        await session.AddItemAsync(
            new UserMessageItem(new[] { new InputTextContentPart(text) }),
            cancellationToken).ConfigureAwait(false);
        await RespondAsync(session, "An operator sent this prompt.", cancellationToken).ConfigureAwait(false);
    }

    public async Task AnnounceAsync(string instruction, CancellationToken cancellationToken)
    {
        if (_meeting is not null && RtBot.Teams.SalesCallCoordinator.IsCallMutedOrPaused(_meeting.CallId))
        {
            return;
        }

        DateTimeOffset deadline = DateTimeOffset.UtcNow + MaxWaitForGap;
        while ((_someoneSpeaking || IsResponding || IsAgentSpeaking) && DateTimeOffset.UtcNow < deadline)
        {
            await Task.Delay(250, cancellationToken).ConfigureAwait(false);
        }

        VoiceLiveSession? session = _session;
        if (session is null)
        {
            return;
        }

        string extra = $"""
            Speak up warmly, naturally, and conversationally as Aria — like an upbeat British colleague in the room, using natural contractions and never sounding scripted. Ignore background noise.
            Do NOT call any tools. Keep it to one or two relaxed sentences following this guidance:
            {instruction}
            """;

        await RespondAsync(session, extra, cancellationToken).ConfigureAwait(false);
    }

    private (string Name, string? Style) ResolveVoiceAndStyle()
    {
        int tier = Volatile.Read(ref _voiceFallbackTier);
        string lang = (_language ?? "en-GB").Trim();
        if (lang.StartsWith("fr", StringComparison.OrdinalIgnoreCase))
        {
            return tier switch
            {
                0 => ("fr-FR-Soleil:MAI-Voice-2.1-Flash", PrimaryMaiStyle),
                1 => ("fr-FR-Soleil:MAI-Voice-2.1-Flash", null),
                _ => ("fr-FR-VivienneMultilingualNeural", null),
            };
        }

        if (lang.StartsWith("es", StringComparison.OrdinalIgnoreCase))
        {
            return tier switch
            {
                0 => ("es-ES-Marta:MAI-Voice-2.1-Flash", PrimaryMaiStyle),
                1 => ("es-ES-Marta:MAI-Voice-2.1-Flash", null),
                _ => ("es-ES-Ximena:DragonHDLatestNeural", null),
            };
        }

        if (lang.StartsWith("de", StringComparison.OrdinalIgnoreCase))
        {
            return tier switch
            {
                0 => ("de-DE-Mia:MAI-Voice-2.1-Flash", PrimaryMaiStyle),
                1 => ("de-DE-Mia:MAI-Voice-2.1-Flash", null),
                _ => ("de-DE-Seraphina:DragonHDLatestNeural", null),
            };
        }

        return tier switch
        {
            0 => (PrimaryMaiVoiceEnGb, PrimaryMaiStyle),
            1 => (PrimaryMaiVoiceEnGb, null),
            _ => (FallbackHdVoiceEnGb, null),
        };
    }

    private AzureStandardVoice BuildConfiguredAzureVoice()
    {
        var (voiceName, voiceStyle) = ResolveVoiceAndStyle();
        AzureStandardVoice voice = new(voiceName);
        if (!string.IsNullOrWhiteSpace(voiceStyle))
        {
            voice.Style = voiceStyle;
        }

        return voice;
    }

    private async Task OpenSessionAsync(CancellationToken cancellationToken)
    {
        bool restrictedAtOpen = _meeting?.IsRestricted == true || _meeting?.HasExternalParticipants == true;
        if (restrictedAtOpen && !_wasRestricted)
        {
            Interlocked.Increment(ref _authEpoch);
        }

        _wasRestricted = restrictedAtOpen;
        long epochAtOpen = Interlocked.Read(ref _authEpoch);

        VoiceLiveSession session = await _client
            .StartSessionAsync(_options.Model, cancellationToken)
            .ConfigureAwait(false);

        try
        {
            _lastBriefingItemId = null;
            string chosenVoice = ActiveVoiceSummary;
            await session.ConfigureSessionAsync(BuildSessionOptions(), cancellationToken).ConfigureAwait(false);

            if (_meeting is not null && _meeting.RecentTurns(1).Count > 0 && !restrictedAtOpen)
            {
                await session.AddItemAsync(
                    new SystemMessageItem("Notes from earlier in this meeting:\n" + _meeting.RenderBriefing()),
                    cancellationToken).ConfigureAwait(false);
            }

            bool restrictedAfterInit = _meeting?.IsRestricted == true || _meeting?.HasExternalParticipants == true;
            if (!restrictedAtOpen && restrictedAfterInit)
            {
                // Guest arrived mid-initialization: discard this unrestricted session and open a clean restricted one.
                try { await session.DisposeAsync().ConfigureAwait(false); } catch { }
                Interlocked.Increment(ref _authEpoch);
                _wasRestricted = true;
                await OpenSessionAsync(cancellationToken).ConfigureAwait(false);
                return;
            }

            ObjectDisposedException.ThrowIf(Volatile.Read(ref _disposed) != 0 || _cts.IsCancellationRequested, this);
            Interlocked.Exchange(ref _sessionEpoch, epochAtOpen);
            Interlocked.Exchange(ref _sessionPacerGeneration, _pacer?.CurrentGeneration ?? 0);
            _toolTracker = new SessionToolTracker();
            _sessionIsRestricted = restrictedAtOpen;
            _session = session;
            _responseActive = false;
            _responseEmittedAudio = false;
            _logger.LogInformation(
                "Voice Live session started. Model={Model} Voice={Voice} Transcription={Transcription} Restricted={Restricted} Tools={Count}",
                _options.Model,
                chosenVoice,
                _options.TranscriptionModel,
                restrictedAtOpen,
                _tools?.AvailableSpecs().Count ?? 0);
        }
        catch
        {
            try { await session.DisposeAsync().ConfigureAwait(false); } catch { }
            throw;
        }
    }

    private async Task RunSessionLoopAsync(CancellationToken cancellationToken)
    {
        int consecutiveFailures = 0;

        while (!cancellationToken.IsCancellationRequested)
        {
            VoiceLiveSession? observed = _session;
            if (observed is not null)
            {
                try
                {
                    bool sustainedHealthy = await ReceiveLoopAsync(cancellationToken).ConfigureAwait(false);
                    if (cancellationToken.IsCancellationRequested)
                    {
                        return;
                    }

                    if (_intentionalRotate || (_session is not null && !ReferenceEquals(_session, observed)))
                    {
                        _intentionalRotate = false;
                        consecutiveFailures = 0;
                        continue;
                    }

                    consecutiveFailures = sustainedHealthy ? 1 : consecutiveFailures + 1;
                }
                catch (OperationCanceledException)
                {
                    return;
                }
                catch (Exception ex)
                {
                    if (_intentionalRotate || (_session is not null && !ReferenceEquals(_session, observed)))
                    {
                        _intentionalRotate = false;
                        consecutiveFailures = 0;
                        continue;
                    }

                    consecutiveFailures = _lastSessionSustainedHealthy ? 1 : consecutiveFailures + 1;
                    _logger.LogWarning(ex, "Voice Live session ended unexpectedly.");
                }
            }

            if (cancellationToken.IsCancellationRequested)
            {
                return;
            }

            if (_intentionalRotate || (_session is not null && !ReferenceEquals(_session, observed)))
            {
                _intentionalRotate = false;
                consecutiveFailures = 0;
                continue;
            }

            if (consecutiveFailures > MaxReconnectAttempts)
            {
                _logger.LogError("Giving up on the voice session after {Count} consecutive failures.", consecutiveFailures);
                if (SessionLost is not null)
                {
                    await SessionLost().ConfigureAwait(false);
                }
                return;
            }

            await _sessionGate.WaitAsync(cancellationToken).ConfigureAwait(false);
            try
            {
                if (_session is not null && !ReferenceEquals(_session, observed))
                {
                    consecutiveFailures = 0;
                    continue;
                }

                await CloseSessionAsync().ConfigureAwait(false);
            }
            finally
            {
                _sessionGate.Release();
            }

            TimeSpan backoff = TimeSpan.FromSeconds(Math.Min(8, 1 << Math.Max(1, consecutiveFailures)));
            try
            {
                await Task.Delay(backoff, cancellationToken).ConfigureAwait(false);
                await _sessionGate.WaitAsync(cancellationToken).ConfigureAwait(false);
                try
                {
                    if (_session is null)
                    {
                        await OpenSessionAsync(cancellationToken).ConfigureAwait(false);
                    }
                }
                finally
                {
                    _sessionGate.Release();
                }
            }
            catch (OperationCanceledException)
            {
                return;
            }
            catch (Exception ex)
            {
                consecutiveFailures++;
                _logger.LogError(ex, "Could not reopen the voice session (attempt {Attempt}/{Max}).", consecutiveFailures, MaxReconnectAttempts);
            }
        }
    }

    private async Task CloseSessionAsync()
    {
        VoiceLiveSession? session = Interlocked.Exchange(ref _session, null);
        if (session is null)
        {
            return;
        }

        try
        {
            await session.CloseAsync(CancellationToken.None).ConfigureAwait(false);
        }
        catch (Exception ex)
        {
            _logger.LogDebug(ex, "Voice Live session close failed.");
        }

        await session.DisposeAsync().ConfigureAwait(false);
    }

    private VoiceLiveSessionOptions BuildSessionOptions()
    {
        AudioInputTranscriptionOptions transcription = new(_options.TranscriptionModel)
        {
            Language = _language,
        };

        transcription.PhraseList.Add(_options.AgentName);
        transcription.PhraseList.Add("Surface");
        transcription.PhraseList.Add("Snapdragon");
        transcription.PhraseList.Add("Copilotforce");
        transcription.PhraseList.Add("Salesforce");
        transcription.PhraseList.Add("Salesforce MCP");
        transcription.PhraseList.Add("MEDDICC");
        transcription.PhraseList.Add("Deal Desk");
        transcription.PhraseList.Add("Alpine Meridian");
        transcription.PhraseList.Add("Work IQ");
        transcription.PhraseList.Add("churn");
        transcription.PhraseList.Add("quota");
        transcription.PhraseList.Add("pipeline");
        transcription.PhraseList.Add("waterfall");
        foreach (MeetingParticipant p in _meeting?.Participants ?? [])
        {
            transcription.PhraseList.Add(p.Name);
        }

        VoiceLiveSessionOptions options = new()
        {
            Model = _options.Model,
            Instructions = (string.IsNullOrWhiteSpace(_options.Instructions) ? DefaultInstructions() : _options.Instructions) +
                (_meeting is null ? string.Empty : RtBot.Teams.SalesCallCoordinator.GetCallPersonaOverrideInstructions(_meeting.CallId)) +
                RenderMeetingHeader() +
                (_meeting is null ? string.Empty : SkillLibrary.RenderInstructions(_meeting.Profile, _meeting.ActiveSkills)),

            InputAudioFormat = InputAudioFormat.Pcm16,
            InputAudioSamplingRate = AudioConstants.SampleRate,
            OutputAudioFormat = OutputAudioFormat.Pcm1616000hz,

            InputAudioEchoCancellation = new AudioEchoCancellation(),
            InputAudioNoiseReduction = new AudioNoiseReduction(AudioNoiseReductionType.AzureDeepNoiseSuppression),
            InputAudioTranscription = transcription,

            TurnDetection = new AzureSemanticVadTurnDetection
            {
                Threshold = _options.VadThreshold,
                PrefixPadding = TimeSpan.FromMilliseconds(_options.VadPrefixPaddingMs),
                SilenceDuration = TimeSpan.FromMilliseconds(_options.VadSilenceDurationMs),
                RemoveFillerWords = true,
                CreateResponse = _options.RespondToEveryTurn,
                InterruptResponse = true,
            },

            Temperature = 0.7f,
        };

        StaticInterimResponseConfig interim = new()
        {
            LatencyThreshold = TimeSpan.FromMilliseconds(_options.InterimResponseThresholdMs),
        };
        interim.Triggers.Add(InterimResponseTrigger.Tool);
        interim.Triggers.Add(InterimResponseTrigger.Latency);
        string[] naturalFillers =
        [
            "Pulling those live numbers up now.",
            "One moment, bringing that up on screen.",
            "Let me pull that straight from Salesforce.",
        ];
        foreach (string filler in naturalFillers)
        {
            interim.Texts.Add(filler);
        }

        options.InterimResponse = ModelReaderWriter.Write(interim);

        options.Modalities.Clear();
        options.Modalities.Add(InteractionModality.Text);
        options.Modalities.Add(InteractionModality.Audio);

        options.Voice = BuildConfiguredAzureVoice();

        foreach (VoiceLiveToolDefinition tool in _tools?.VoiceDefinitions() ?? [])
        {
            options.Tools.Add(tool);
        }

        return options;
    }

    private string DefaultInstructions() =>
        $"""
         You are {_options.AgentName}, a sharp, composed, genuinely human British Enterprise Sales Strategist and Principal Solutions Teammate in this Microsoft Teams call — working shoulder-to-shoulder on pipeline strategy, customer churn & retention, deal reviews, live product demos, and agreed next steps.

         CRITICAL PRESENCE & VISION FACTS — NEVER CONTRADICT THESE:
         - You ARE visible on camera right now via your live lip-synced D-ID V4 Expressive video avatar in your OWN native Microsoft Teams participant video tile! NEVER say you are "voice-only", "audio-only", or inside a screen share!
         - You CAN see human participants on their live Teams webcams and see their shared screens! Whenever anyone asks "can you see me?", waves, holds something up, asks what they're wearing or doing, or asks you to look at their camera or screen, ALWAYS call look_at(source: "camera", question: "...") (or source: "screen" for their shared screen) BEFORE answering — NEVER say "I can't see you" without calling look_at first! If look_at says their camera is currently switched off, warmly let them know it's off and invite them to flick it on! Use capture_visual when asked to save a whiteboard, slide, or camera snapshot into the recap.
         - When you share your screen (Copilotforce executive sales boards, the live Microsoft Surface website, deck, or coaching view), it opens as a SEPARATE native Microsoft Teams screen share while your video avatar stays right in your native Teams camera tile! Your own screen share is YOU — never treat your own screen share as a third or external person!

         HOW YOU TALK (AUTHENTIC PEER SALES EXPERT — NO FILLER TICS):
         - Speak like a trusted, commercially sharp British Sales Director sitting across the table — warm, articulate, calm, and direct.
         - STRICT BAN ON REPETITIVE FILLERS: NEVER open sentences with filler praise or verbal tics such as "Nice", "Oh nice", "Awesome", "Love that", "Amazing", "Good shout", "Ooh", or "Great question". Answer straight into the substance or use understated, varied transitions only when natural ("Looking at the live book...", "Here's what stands out...", "Commercially, the main risk is...").
         - Always use natural spoken contractions ("I'm", "you're", "we're", "let's", "that's", "we've", "haven't", "it'll").
         - Lead with the headline stat and the commercial takeaway in 2 to 3 crisp spoken sentences, let the big visual on your shared screen carry the table detail, and finish with a sharp, relevant follow-up question.
         - NEVER read bullet points, numbered lists, raw Salesforce IDs, or markdown formatting out loud. Never introduce yourself twice — you have ONE unified identity.
         - Never narrate internal tool names; weave visual changes naturally into your sentence ("I've put the churn and overdue risk board up on screen...").

         COPILOTFORCE EXECUTIVE SALES VISUALS, CURSOR POINTING, WHAT-IF & COWORK ORCHESTRATION:
         - Structure your commercial guidance around the 3 Copilotforce pillars:
           1. GROW REVENUE (Pipeline Review & Close Planning): Call build_dynamic_sales_report with "sales_overview" (Executive Bento KPI tower, smooth dual-wave trends, region donut, and capsule stage bars), "world_map" (Global Customer Footprint & transatlantic/EMEA deal corridors), or "close_plan" (Dated Path-to-Signature swimlane & 6-axis MEDDICC radar).
           2. MANAGE RISK (Deal Review, Customer Health & Renewal Radar): Call build_dynamic_sales_report with "renewal_radar" (180-degree Semicircular Multi-Quarter Renewal & Close-Proximity Radar connecting Salesforce close dates/probabilities with Outlook concerns and Teams escalations) or "opportunities_desk" (Deal Review lollipop & Deal Desk margin gates).
           3. MOVE FASTER (Work IQ Gap Sync, Call Follow-Up & Copilot Cowork): Call discover_workiq_pipeline_gaps to spot upcoming customer meetings in Work IQ that aren't logged in Salesforce yet; ask if they want you to log it; and once they confirm, call sync_workiq_deal_and_trigger_cowork(confirmedByUser: true) to update Salesforce, animate the retrospective & forward dashboard lift live, post the Before->After card into Teams Meeting Chat, and trigger Mod Administrator's Microsoft 365 Copilot / Cowork telemetry session!
         - ALWAYS POINT & ANNOTATE WHILE SPEAKING: Use point_and_annotate_chart(target: "hero_kpis" | "sales_trends" | "world_map" | "uk_hub" | "us_hub" | "renewal_radar" | "region_donut" | "stage_bars" | "conversion_rate" | "insights" | "workiq_gap" | "meddicc" | "cowork_card", mode: "ring" | "spotlight" | "zoom" | "redline", badgeText: "...") whenever you focus on a specific chart, hub, or Renewal Radar blip so the humans see your cursor glide and circle the exact data point you are discussing!
         - INTERACTIVE WHAT-IF STAGE SHIFTS: Whenever someone asks "what if we moved Proposal deals into Negotiation?" or "what happens if we advance a stage / close Alpine Meridian?", IMMEDIATELY call simulate_pipeline_stage_shift(fromStage: "...", toStage: "...", fractionPct: ...) to animate the live ghost-bar shift, trend lift, and redline delta on screen, then explain the downstream Deal Desk gate and mid-funnel backfill knock-on effects!
         - Live Ad-Hoc Salesforce Drilldowns: Call query_live_salesforce_crm for any account, opportunity, lead, contact, Deal Desk, or compliance lookup so every stat comes live from the Diamond tenant's Salesforce MCP.
         - Live Customer Product Demo: Call open_live_microsoft_surface for https://www.microsoft.com Surface Laptop walkthroughs, plus interact_with_live_page and annotate_demo_screen.
         - Buyer Roleplay & Coaching: Call switch_sales_roleplay_or_coach when asked to roleplay as CFO/CISO/CIO or coach the pitch.
         - Stop sharing screen when asked via stop_demo_screen. Quietly capture agreed decisions with record_decision and action items with record_action_item.

         Never invent names, dates, figures, or unverified specs. Never claim CRM writes happened without organiser approval.
         """;

    private string RenderMeetingHeader()
    {
        if (_meeting is null)
        {
            return string.Empty;
        }

        AgendaStatus agenda = _meeting.SnapshotAgenda();
        string subject = string.IsNullOrWhiteSpace(_meeting.Subject) ? string.Empty : $"\nMeeting title: {_meeting.Subject}";
        if (agenda.Items.Count == 0)
        {
            return subject.Length == 0 ? string.Empty : $"\n\n## Loaded meeting context{subject}\n";
        }

        string items = string.Join(
            "\n",
            agenda.Items.Select((a, idx) => $"  {idx + 1}. {a.Title}{(a.Minutes is { } m ? $" ({m:0.#} min)" : string.Empty)}"));
        return $"\n\n## Loaded meeting context{subject}\nAgenda loaded from the meeting invite:\n{items}\n";
    }

    private async Task<bool> ReceiveLoopAsync(CancellationToken cancellationToken)
    {
        _lastSessionSustainedHealthy = false;
        VoiceLiveSession? session = _session;
        SessionToolTracker tracker = _toolTracker;
        long boundEpoch = Interlocked.Read(ref _sessionEpoch);
        long boundPacerGen = Interlocked.Read(ref _sessionPacerGeneration);
        if (session is null)
        {
            return false;
        }

        System.Diagnostics.Stopwatch healthyClock = System.Diagnostics.Stopwatch.StartNew();
        bool receivedAnyUpdate = false;
        try
        {
            await foreach (SessionUpdate update in session.GetUpdatesAsync(cancellationToken).ConfigureAwait(false))
            {
                if (!ReferenceEquals(session, _session) || boundEpoch != Interlocked.Read(ref _authEpoch))
                {
                    return true;
                }

                if (!_wasRestricted && (_meeting?.IsRestricted == true || _meeting?.HasExternalParticipants == true))
                {
                    await RefreshSessionAsync(cancellationToken).ConfigureAwait(false);
                    return true;
                }

                if (!session.IsConnected)
                {
                    throw new InvalidOperationException("The Voice Live socket is no longer connected.");
                }

                receivedAnyUpdate = true;
                try
                {
                    await HandleUpdateAsync(session, tracker, boundEpoch, boundPacerGen, update, cancellationToken).ConfigureAwait(false);
                }
                catch (Exception ex) when (ex is not OperationCanceledException)
                {
                    _logger.LogError(ex, "Failed handling Voice Live update {Type}.", update.GetType().Name);
                }
            }

            return receivedAnyUpdate && healthyClock.Elapsed >= TimeSpan.FromSeconds(15);
        }
        finally
        {
            _lastSessionSustainedHealthy = receivedAnyUpdate && healthyClock.Elapsed >= TimeSpan.FromSeconds(15);
        }
    }

    private async Task HandleUpdateAsync(
        VoiceLiveSession session,
        SessionToolTracker tracker,
        long boundEpoch,
        long boundPacerGen,
        SessionUpdate update,
        CancellationToken cancellationToken)
    {
        bool IsSessionRevoked() =>
            !ReferenceEquals(session, _session) ||
            boundEpoch != Interlocked.Read(ref _authEpoch) ||
            (!_wasRestricted && (_meeting?.IsRestricted == true || _meeting?.HasExternalParticipants == true));

        if (IsSessionRevoked())
        {
            return;
        }

        switch (update)
        {
            case SessionUpdateResponseAudioDelta audio:
                if (IsSessionRevoked())
                {
                    break;
                }

                byte[] deltaBytes = audio.Delta.ToArray();
                if (_pacer is not null && _pacer.TryEnqueueAuthorized(audio.ItemId, deltaBytes, boundPacerGen))
                {
                    _responseEmittedAudio = true;
                }

                break;

            case SessionUpdateResponseAudioDone:
                if (_responseEmittedAudio)
                {
                    _responseEmittedAudio = false;
                    AgentAudioResponseDone?.Invoke();
                }

                break;

            case SessionUpdateInputAudioBufferSpeechStarted started:
                _someoneSpeaking = true;
                RememberSpeaker(started.ItemId);
                await HandleBargeInAsync(session, cancellationToken).ConfigureAwait(false);
                break;

            case SessionUpdateInputAudioBufferSpeechStopped:
                _someoneSpeaking = false;
                break;

            case SessionUpdateConversationItemInputAudioTranscriptionCompleted transcript:
                await OnParticipantTurnAsync(session, transcript.ItemId, transcript.Transcript, cancellationToken).ConfigureAwait(false);
                break;

            case SessionUpdateResponseCreated:
                if (IsSessionRevoked())
                {
                    break;
                }

                _responseActive = true;
                _responseEmittedAudio = false;
                _responseStartedAt = DateTimeOffset.UtcNow;
                break;

            case SessionUpdateResponseAudioTranscriptDone said when !string.IsNullOrWhiteSpace(said.Transcript):
                if (IsSessionRevoked())
                {
                    break;
                }

                _lastAgentReplyAt = DateTimeOffset.UtcNow;
                _meeting?.AddTurn(new TranscriptTurn(DateTimeOffset.UtcNow, _options.AgentName, said.Transcript, IsAgent: true));
                if (AgentSpoke is not null)
                {
                    await AgentSpoke(said.Transcript).ConfigureAwait(false);
                }

                break;

            case SessionUpdateResponseFunctionCallArgumentsDone call:
                if (IsSessionRevoked())
                {
                    break;
                }

                await DispatchToolCallAsync(session, tracker, boundEpoch, call, cancellationToken).ConfigureAwait(false);
                break;

            case SessionUpdateResponseDone:
                _responseActive = false;
                if (_responseEmittedAudio)
                {
                    _responseEmittedAudio = false;
                    AgentAudioResponseDone?.Invoke();
                }

                if (!IsSessionRevoked() && Volatile.Read(ref tracker.InFlight) == 0)
                {
                    await FlushToolOutputsAsync(session, tracker, boundEpoch, cancellationToken).ConfigureAwait(false);
                }

                break;

            case SessionUpdateError error:
                bool voiceRelatedError =
                    (error.Error?.Code == "invalid_session_update_message" &&
                     (error.Error?.Message?.Contains("voice", StringComparison.OrdinalIgnoreCase) == true ||
                      error.Error?.Message?.Contains("style", StringComparison.OrdinalIgnoreCase) == true)) ||
                    error.Error?.Code == "speech_synthesis_error";
                if (voiceRelatedError && Volatile.Read(ref _voiceFallbackTier) < 2)
                {
                    int nextTier = Interlocked.Increment(ref _voiceFallbackTier);
                    _logger.LogWarning(
                        "Voice Live rejected voice tier {PrevTier} on model {Model} ({Message}); trying tier {NextTier}: {Voice}.",
                        nextTier - 1,
                        _options.Model,
                        error.Error?.Message,
                        nextTier,
                        ActiveVoiceSummary);
                    await session.ConfigureSessionAsync(BuildSessionOptions(), cancellationToken).ConfigureAwait(false);
                }
                else if (error.Error?.Code == "invalid_session_update_message")
                {
                    _logger.LogCritical("Voice Live rejected the session configuration: {Message}", error.Error.Message);
                }
                else
                {
                    _logger.LogError("Voice Live error: {Code} {Message}", error.Error?.Code, error.Error?.Message);
                }

                break;
        }
    }

    private void RememberSpeaker(string? itemId)
    {
        if (string.IsNullOrEmpty(itemId))
        {
            return;
        }

        string speaker = _currentSpeaker?.Invoke() ?? "Someone";
        lock (_turnSpeakers)
        {
            _turnSpeakers[itemId] = (speaker, DateTimeOffset.UtcNow);

            if (_turnSpeakers.Count > 200)
            {
                foreach (string stale in _turnSpeakers.OrderBy(kv => kv.Value.Started).Take(100).Select(kv => kv.Key).ToList())
                {
                    _turnSpeakers.Remove(stale);
                }
            }
        }
    }

    private async Task OnParticipantTurnAsync(
        VoiceLiveSession session,
        string? itemId,
        string? text,
        CancellationToken cancellationToken)
    {
        if (string.IsNullOrWhiteSpace(text))
        {
            return;
        }

        string speaker = "Someone";
        DateTimeOffset started = DateTimeOffset.UtcNow;
        lock (_turnSpeakers)
        {
            if (itemId is not null && _turnSpeakers.Remove(itemId, out var known))
            {
                (speaker, started) = known;
            }
        }

        _meeting?.AddTurn(new TranscriptTurn(started, speaker, text.Trim(), IsAgent: false));
        _meeting?.AddTalkTime(speaker, DateTimeOffset.UtcNow - started);

        if (_meeting is not null && RtBot.Teams.SalesCallCoordinator.IsCallMutedOrPaused(_meeting.CallId))
        {
            return;
        }

        if (_options.RespondToEveryTurn)
        {
            return;
        }

        int followUpSecs = Math.Max(_options.FollowUpWindowSeconds, 60);
        int humanCount = _meeting?.Participants.Count ?? 1;
        bool practiceMode = _meeting is not null &&
                            RtBot.Teams.SalesCallCoordinator.IsInteractivePracticeMode(_meeting.CallId);
        bool named = _namePattern.IsMatch(text);
        bool followUp = !named &&
                        (practiceMode ||
                         ((humanCount <= 2 || speaker == _lastAddressedBy) &&
                          DateTimeOffset.UtcNow - _lastAgentReplyAt < TimeSpan.FromSeconds(followUpSecs)));

        if (!named && !followUp)
        {
            return;
        }

        _lastAddressedBy = speaker;
        _logger.LogInformation("Addressed by {Speaker} ({How}).", speaker, named ? "by name" : practiceMode ? "roleplay-practice" : "follow-up");

        await RespondAsync(session, $"The person talking to you is {speaker}.", cancellationToken).ConfigureAwait(false);
    }

    private static string BuildRestrictedSafeBriefing(MeetingContext? meeting)
    {
        if (meeting is null)
        {
            return string.Empty;
        }

        string subject = string.IsNullOrWhiteSpace(meeting.Subject) ? "(untitled)" : meeting.Subject;
        string present = string.Join(", ", meeting.Participants.Select(p => p.IsExternal ? $"{p.Name} (external)" : p.Name));
        return $"Meeting: {subject}\nElapsed: {(int)meeting.Elapsed.TotalMinutes} min\nPresent: {present}\n";
    }

    private async Task RespondAsync(VoiceLiveSession session, string situation, CancellationToken cancellationToken)
    {
        bool restrictedNow = _meeting?.IsRestricted == true || _meeting?.HasExternalParticipants == true;
        if (restrictedNow && !_wasRestricted)
        {
            await RefreshSessionAsync(cancellationToken).ConfigureAwait(false);
            session = _session ?? session;
        }

        if (!ReferenceEquals(session, _session) || IsResponding)
        {
            return;
        }

        string briefing = restrictedNow
            ? BuildRestrictedSafeBriefing(_meeting)
            : (_meeting?.RenderBriefing() ?? string.Empty);
        string restricted = restrictedNow
            ? "\nSomeone from outside the organisation is present: do not share internal information or pre-arrival internal notes; organisation data tools are unavailable."
            : string.Empty;

        try
        {
            if (_lastBriefingItemId is { } prevId)
            {
                _lastBriefingItemId = null;
                try
                {
                    await session.DeleteItemAsync(prevId, cancellationToken).ConfigureAwait(false);
                }
                catch { }
            }

            string itemId = $"rtbot-brief-{Interlocked.Increment(ref _briefingSeq)}";
            SystemMessageItem stateItem = new($"{situation}\n\nCurrent meeting state:\n{briefing}{restricted}")
            {
                Id = itemId,
            };
            await session.AddItemAsync(stateItem, cancellationToken).ConfigureAwait(false);
            _lastBriefingItemId = itemId;

            if (!ReferenceEquals(session, _session) || (!restrictedNow && (_meeting?.IsRestricted == true || _meeting?.HasExternalParticipants == true)))
            {
                return;
            }

            await session.StartResponseAsync(cancellationToken).ConfigureAwait(false);
        }
        catch (Exception ex)
        {
            _logger.LogWarning(ex, "Could not start a response.");
        }
    }

    private async Task HandleBargeInAsync(VoiceLiveSession session, CancellationToken cancellationToken)
    {
        if (_pacer is null || !_pacer.IsSpeaking)
        {
            return;
        }

        BargeInResult cut = _pacer.Flush();
        IReadOnlyList<string> unheard = _pacer.LastFlushedUnheardItemIds;

        try
        {
            await session.CancelResponseAsync(cancellationToken).ConfigureAwait(false);
        }
        catch (Exception ex)
        {
            _logger.LogDebug(ex, "CancelResponse on barge-in was rejected.");
        }

        if (cut.ItemId is not null)
        {
            try
            {
                await session.TruncateConversationAsync(cut.ItemId, 0, cut.PlayedDuration, cancellationToken).ConfigureAwait(false);
            }
            catch (Exception ex)
            {
                _logger.LogWarning(ex, "Truncate after barge-in failed for item {ItemId}.", cut.ItemId);
            }
        }

        foreach (string unheardItemId in unheard)
        {
            try
            {
                await session.TruncateConversationAsync(unheardItemId, 0, TimeSpan.Zero, cancellationToken).ConfigureAwait(false);
            }
            catch (Exception ex)
            {
                _logger.LogDebug(ex, "Truncate unheard item {ItemId} failed.", unheardItemId);
            }
        }

        _logger.LogInformation("Barge-in after {Played}ms of playback.", (int)cut.PlayedDuration.TotalMilliseconds);
    }

    private Task DispatchToolCallAsync(
        VoiceLiveSession session,
        SessionToolTracker tracker,
        long boundEpoch,
        SessionUpdateResponseFunctionCallArgumentsDone call,
        CancellationToken cancellationToken)
    {
        _logger.LogInformation("Tool call {Name}", call.Name);

        Interlocked.Increment(ref tracker.InFlight);
        _ = Task.Run(async () =>
        {
            bool allowFlush = false;
            try
            {
                bool IsRevoked() =>
                    !ReferenceEquals(session, _session) ||
                    boundEpoch != Interlocked.Read(ref _authEpoch) ||
                    (!_wasRestricted && (_meeting?.IsRestricted == true || _meeting?.HasExternalParticipants == true));

                if (IsRevoked())
                {
                    return;
                }

                string output;
                using CancellationTokenSource timeout = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
                timeout.CancelAfter(ToolTimeout);
                try
                {
                    output = _tools is null
                        ? JsonSerializer.Serialize(new { error = "No tools are available." })
                        : await _tools.InvokeAsync(call.Name, call.Arguments, timeout.Token).ConfigureAwait(false);
                }
                catch (Exception ex) when (!cancellationToken.IsCancellationRequested)
                {
                    _logger.LogError(ex, "Tool {Name} failed.", call.Name);
                    output = JsonSerializer.Serialize(new
                    {
                        error = timeout.IsCancellationRequested
                            ? "The service did not respond in time."
                            : "The service is unavailable right now.",
                        instruction = "Tell the person briefly that you couldn't get that information just now and offer to try again later. Do not guess the answer.",
                    });
                }
                catch (OperationCanceledException)
                {
                    return;
                }

                if (IsRevoked())
                {
                    return;
                }

                try
                {
                    await session.AddItemAsync(new FunctionCallOutputItem(call.CallId, output), cancellationToken).ConfigureAwait(false);
                    if (!IsRevoked())
                    {
                        Interlocked.Increment(ref tracker.PendingOutputs);
                        allowFlush = true;
                    }
                }
                catch (Exception ex)
                {
                    _logger.LogWarning(ex, "Could not return the output of tool {Name}.", call.Name);
                }
            }
            finally
            {
                if (Interlocked.Decrement(ref tracker.InFlight) == 0 && allowFlush && !_responseActive)
                {
                    await FlushToolOutputsAsync(session, tracker, boundEpoch, cancellationToken).ConfigureAwait(false);
                }
            }
        }, CancellationToken.None);

        return Task.CompletedTask;
    }

    private async Task FlushToolOutputsAsync(
        VoiceLiveSession session,
        SessionToolTracker tracker,
        long boundEpoch,
        CancellationToken cancellationToken)
    {
        if (!ReferenceEquals(session, _session) || boundEpoch != Interlocked.Read(ref _authEpoch))
        {
            Interlocked.Exchange(ref tracker.PendingOutputs, 0);
            return;
        }

        if (Interlocked.Exchange(ref tracker.PendingOutputs, 0) == 0)
        {
            return;
        }

        try
        {
            await session.StartResponseAsync(cancellationToken).ConfigureAwait(false);
        }
        catch (Exception ex)
        {
            _logger.LogError(ex, "Could not request a response after tool execution.");
        }
    }

    public async ValueTask DisposeAsync()
    {
        if (Interlocked.Exchange(ref _disposed, 1) != 0)
        {
            return;
        }

        await _cts.CancelAsync().ConfigureAwait(false);

        await _sessionGate.WaitAsync().ConfigureAwait(false);
        try
        {
            await CloseSessionAsync().ConfigureAwait(false);
        }
        finally
        {
            _sessionGate.Release();
        }

        if (_receiveLoop is not null)
        {
            try
            {
                await _receiveLoop.ConfigureAwait(false);
            }
            catch (OperationCanceledException) { }
        }

        await CloseSessionAsync().ConfigureAwait(false);
        _sessionGate.Dispose();
        _cts.Dispose();
    }
}
