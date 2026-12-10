using Microsoft.Graph.Communications.Calls;
using Microsoft.Graph.Models;
using Microsoft.Skype.Bots.Media;

namespace RtBot.Media;

/// <summary>
/// Streams Aria's shared desktop / PowerPoint deck / interactive demo stage into the call's
/// native Microsoft Teams VBSS screen-sharing socket and negotiates the sharing floor via
/// <c>ICall.ChangeScreenSharingRoleAsync</c>.
/// </summary>
public sealed class VbssScreenSharePump : IAsyncDisposable
{
    private static readonly TimeSpan FrameInterval = TimeSpan.FromMilliseconds(1000.0 / 15.0);

    /// <summary>
    /// Per <c>Microsoft.Skype.Bots.Media</c> VBSS specification, all send formats must share
    /// the same resolution and MUST include the 1.875 fps fallback rate.
    /// </summary>
    public static VideoFormat[] SupportedFormats { get; } =
    [
        VideoFormat.NV12_1280x720_15Fps,
        VideoFormat.NV12_1280x720_7_5Fps,
        VideoFormat.NV12_1280x720_3_75Fps,
        VideoFormat.NV12_1280x720_1_875Fps,
    ];

    private readonly ICall _call;
    private readonly IVideoSocket? _vbssSocket;
    private readonly Func<byte[]?> _frameProvider;
    private readonly ILogger _logger;
    private readonly CancellationTokenSource _cts = new();
    private readonly SemaphoreSlim _roleGate = new(1, 1);
    private readonly object _frameGate = new();

    private Task? _loop;
    private volatile bool _sharingRequested;
    private bool? _appliedSharingRole = false;
    private volatile bool _sendActive;
    private VideoFormat _format = VideoFormat.NV12_1280x720_15Fps;
    private byte[]? _cachedSourceRef;
    private byte[]? _cachedNv12;
    private byte[]? _fallbackNv12;
    private long _framesSent;
    private DateTimeOffset _lastErrorAt = DateTimeOffset.MinValue;

    public VbssScreenSharePump(ICall call, IVideoSocket? vbssSocket, Func<byte[]?> frameProvider, ILogger logger)
    {
        _call = call;
        _vbssSocket = vbssSocket;
        _frameProvider = frameProvider;
        _logger = logger;
    }

    public bool HasSocket => _vbssSocket is not null;

    public bool IsSharingRequested => _sharingRequested;

    public bool IsSendActive => _sendActive;

    public long FramesSent => Interlocked.Read(ref _framesSent);

    public string Format => $"{_format.Width}x{_format.Height}@{_format.FrameRate}";

    public void Start()
    {
        if (_vbssSocket is null)
        {
            return;
        }

        _vbssSocket.VideoSendStatusChanged += OnSendStatusChanged;
        _loop = Task.Run(() => RunAsync(_cts.Token), CancellationToken.None);
    }

    public async Task StartSharingAsync(CancellationToken cancellationToken)
    {
        if (_vbssSocket is null)
        {
            throw new InvalidOperationException("Outbound VBSS socket is not configured on this call.");
        }

        _sharingRequested = true;
        await ReconcileRoleAsync(cancellationToken).ConfigureAwait(false);
    }

    public async Task StopSharingAsync(CancellationToken cancellationToken)
    {
        _sharingRequested = false;
        if (_vbssSocket is null)
        {
            return;
        }

        try
        {
            await ReconcileRoleAsync(cancellationToken).ConfigureAwait(false);
        }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            _logger.LogWarning(ex, "Releasing ScreenSharingRole failed for call {CallId}.", _call.Id);
        }
    }

    private async Task ReconcileRoleAsync(CancellationToken cancellationToken)
    {
        if (_vbssSocket is null)
        {
            return;
        }

        await _roleGate.WaitAsync(cancellationToken).ConfigureAwait(false);
        try
        {
            while (_appliedSharingRole != _sharingRequested)
            {
                bool targetShare = _sharingRequested;
                ScreenSharingRole role = targetShare ? ScreenSharingRole.Sharer : ScreenSharingRole.Viewer;
                // Mark role uncertain before awaiting so an aborted/failed transition forces the next reconciler pass to re-assert desired state.
                _appliedSharingRole = null;
                await _call.ChangeScreenSharingRoleAsync(role, targetShare ? cancellationToken : CancellationToken.None).ConfigureAwait(false);
                _appliedSharingRole = targetShare;
                _logger.LogInformation("Applied Teams ScreenSharingRole.{Role} for call {CallId}.", role, _call.Id);
            }
        }
        finally
        {
            _roleGate.Release();
        }
    }

    private void OnSendStatusChanged(object? sender, VideoSendStatusChangedEventArgs e)
    {
        _logger.LogInformation(
            "VBSS send status {Status}, preferred {Preferred}.",
            e.MediaSendStatus,
            e.PreferredVideoSourceFormat is { } f ? $"{f.VideoColorFormat} {f.Width}x{f.Height}@{f.FrameRate}" : "none");

        if (e.MediaSendStatus == MediaSendStatus.Active && e.PreferredVideoSourceFormat is { } preferred)
        {
            VideoFormat? match = SupportedFormats.FirstOrDefault(
                v => v.Width == preferred.Width && v.Height == preferred.Height && Math.Abs(v.FrameRate - preferred.FrameRate) < 0.2)
                ?? SupportedFormats.FirstOrDefault(v => v.Width == preferred.Width && v.Height == preferred.Height);
            if (match is not null)
            {
                lock (_frameGate)
                {
                    _format = match;
                    _cachedNv12 = null;
                    _fallbackNv12 = null;
                }
            }
        }

        _sendActive = e.MediaSendStatus == MediaSendStatus.Active;
    }

    private async Task RunAsync(CancellationToken cancellationToken)
    {
        if (_vbssSocket is null)
        {
            return;
        }

        try
        {
            while (!cancellationToken.IsCancellationRequested)
            {
                VideoFormat format;
                lock (_frameGate)
                {
                    format = _format;
                }

                double fps = Math.Clamp(format.FrameRate, 1.875, 15.0);
                await Task.Delay(TimeSpan.FromMilliseconds(1000.0 / fps), cancellationToken).ConfigureAwait(false);

                if (!_sendActive || !_sharingRequested)
                {
                    continue;
                }

                try
                {
                    byte[]? latestImage = _frameProvider();
                    byte[] nv12;
                    lock (_frameGate)
                    {
                        format = _format;
                        if (latestImage is not null && latestImage.Length > 0)
                        {
                            if (!ReferenceEquals(latestImage, _cachedSourceRef) || _cachedNv12 is null ||
                                _cachedNv12.Length != format.Width * format.Height * 3 / 2)
                            {
                                _cachedNv12 = Nv12FrameConverter.ConvertImageToNv12(latestImage, format.Width, format.Height);
                                _cachedSourceRef = latestImage;
                            }

                            nv12 = _cachedNv12;
                        }
                        else
                        {
                            if (_fallbackNv12 is null || _fallbackNv12.Length != format.Width * format.Height * 3 / 2)
                            {
                                byte[] png = Nv12FrameConverter.RenderPlaceholderBannerPng(
                                    "ARIA · LIVE SHARED DESKTOP",
                                    "Preparing demonstration stage",
                                    "Aria is launching her isolated demonstration surface.",
                                    format.Width,
                                    format.Height);
                                _fallbackNv12 = Nv12FrameConverter.ConvertImageToNv12(png, format.Width, format.Height);
                            }

                            nv12 = _fallbackNv12;
                        }
                    }

                    UnmanagedVideoSendBuffer buffer = UnmanagedVideoSendBuffer.Create(
                        nv12,
                        format.Width * format.Height * 3 / 2,
                        format.Width,
                        format,
                        MediaPlatform.GetCurrentTimestamp());

                    try
                    {
                        _vbssSocket.Send(buffer);
                    }
                    catch
                    {
                        buffer.Dispose();
                        throw;
                    }

                    Interlocked.Increment(ref _framesSent);
                }
                catch (Exception ex) when (ex is not OperationCanceledException)
                {
                    if (DateTimeOffset.UtcNow - _lastErrorAt > TimeSpan.FromSeconds(30))
                    {
                        _lastErrorAt = DateTimeOffset.UtcNow;
                        _logger.LogWarning(ex, "VBSS frame send failed for call {CallId}.", _call.Id);
                    }
                }
            }
        }
        catch (OperationCanceledException)
        {
            // Normal shutdown.
        }
    }

    public async ValueTask DisposeAsync()
    {
        if (_vbssSocket is not null)
        {
            _vbssSocket.VideoSendStatusChanged -= OnSendStatusChanged;
        }

        await _cts.CancelAsync().ConfigureAwait(false);
        if (_loop is not null)
        {
            await _loop.ConfigureAwait(false);
        }

        _roleGate.Dispose();
        _cts.Dispose();
    }
}
