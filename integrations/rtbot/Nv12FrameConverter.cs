using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;

namespace RtBot.Media;

/// <summary>
/// Converts JPEG/PNG frames (from D-ID WebRTC, headless Edge CDP computer-use desktop, or slide stage)
/// into BT.601 limited-range NV12 buffers required by <c>Microsoft.Skype.Bots.Media</c>.
/// </summary>
public static class Nv12FrameConverter
{
    public static byte[] ConvertImageToNv12(byte[] imageBytes, int targetWidth, int targetHeight)
    {
        int evenW = Math.Max(2, targetWidth & ~1);
        int evenH = Math.Max(2, targetHeight & ~1);
        using MemoryStream input = new(imageBytes, writable: false);
        using Image source = Image.FromStream(input, useEmbeddedColorManagement: false, validateImageData: false);
        using Bitmap canvas = new(evenW, evenH, PixelFormat.Format32bppArgb);
        using (Graphics g = Graphics.FromImage(canvas))
        {
            g.Clear(Color.FromArgb(11, 17, 32));
            g.InterpolationMode = InterpolationMode.Bilinear;
            g.CompositingMode = CompositingMode.SourceCopy;
            g.PixelOffsetMode = PixelOffsetMode.Half;

            double scale = Math.Min((double)evenW / source.Width, (double)evenH / source.Height);
            int drawW = Math.Max(1, (int)Math.Round(source.Width * scale));
            int drawH = Math.Max(1, (int)Math.Round(source.Height * scale));
            int drawX = (evenW - drawW) / 2;
            int drawY = (evenH - drawH) / 2;
            g.DrawImage(source, new Rectangle(drawX, drawY, drawW, drawH));
        }

        return BitmapToNv12(canvas);
    }

    public static byte[] ConvertImageToPng(byte[] imageBytes)
    {
        if (imageBytes.Length > 8 &&
            imageBytes[0] == 0x89 && imageBytes[1] == 0x50 && imageBytes[2] == 0x4E && imageBytes[3] == 0x47)
        {
            return imageBytes;
        }

        using MemoryStream input = new(imageBytes, writable: false);
        using Image source = Image.FromStream(input, useEmbeddedColorManagement: false, validateImageData: false);
        using MemoryStream output = new();
        source.Save(output, ImageFormat.Png);
        return output.ToArray();
    }

    public static (byte[] Nv12, byte[]? PreviewPng) ComposeDesktopWithAvatarPip(
        byte[] desktopBytes,
        byte[]? avatarBytes,
        bool isSpeaking,
        int targetWidth,
        int targetHeight,
        bool includePreviewPng)
    {
        using Bitmap canvas = RenderDesktopWithAvatarPipBitmap(desktopBytes, avatarBytes, isSpeaking, targetWidth, targetHeight);
        byte[]? png = null;
        if (includePreviewPng)
        {
            using MemoryStream ms = new();
            canvas.Save(ms, ImageFormat.Png);
            png = ms.ToArray();
        }

        return (BitmapToNv12(canvas), png);
    }

    public static byte[] ComposeDesktopWithAvatarPipPng(
        byte[] desktopBytes,
        byte[]? avatarBytes,
        bool isSpeaking,
        int targetWidth = 1280,
        int targetHeight = 720)
    {
        using Bitmap canvas = RenderDesktopWithAvatarPipBitmap(desktopBytes, avatarBytes, isSpeaking, targetWidth, targetHeight);
        using MemoryStream ms = new();
        canvas.Save(ms, ImageFormat.Png);
        return ms.ToArray();
    }

    private static Bitmap RenderDesktopWithAvatarPipBitmap(
        byte[] desktopBytes,
        byte[]? avatarBytes,
        bool isSpeaking,
        int targetWidth,
        int targetHeight)
    {
        int evenW = Math.Max(2, targetWidth & ~1);
        int evenH = Math.Max(2, targetHeight & ~1);
        Bitmap canvas = new(evenW, evenH, PixelFormat.Format32bppArgb);
        try
        {
            using Graphics g = Graphics.FromImage(canvas);
            g.Clear(Color.FromArgb(11, 17, 32));
            g.InterpolationMode = InterpolationMode.Bilinear;
            g.SmoothingMode = SmoothingMode.AntiAlias;

            using (MemoryStream dStream = new(desktopBytes, writable: false))
            using (Image dImg = Image.FromStream(dStream, useEmbeddedColorManagement: false, validateImageData: false))
            {
                g.DrawImage(dImg, new Rectangle(0, 0, evenW, evenH));
            }

            if (avatarBytes is { Length: > 0 })
            {
                try
                {
                    // Prominent 27% width (345x194) bottom-right presenter Picture-in-Picture in Carbon Black / Signal Red!
                    int pipW = Math.Max(220, evenW * 27 / 100);
                    int pipH = Math.Max(124, pipW * 9 / 16);
                    int pipX = evenW - pipW - 20;
                    int pipY = evenH - pipH - 20;
                    Rectangle pipRect = new(pipX, pipY, pipW, pipH);

                    using MemoryStream aStream = new(avatarBytes, writable: false);
                    using Image aImg = Image.FromStream(aStream, useEmbeddedColorManagement: false, validateImageData: false);

                    using SolidBrush shadowBrush = new(Color.FromArgb(225, 9, 9, 11));
                    g.FillRectangle(shadowBrush, new Rectangle(pipX - 4, pipY - 4, pipW + 8, pipH + 8));
                    g.DrawImage(aImg, pipRect);

                    Color ringColor = isSpeaking ? Color.FromArgb(229, 37, 33) : Color.FromArgb(250, 250, 250);
                    using Pen ringPen = new(ringColor, isSpeaking ? 3.5f : 2f);
                    g.DrawRectangle(ringPen, pipRect);

                    Rectangle pillRect = new(pipX + 8, pipY + pipH - 26, Math.Min(pipW - 16, 178), 20);
                    using SolidBrush pillBrush = new(Color.FromArgb(230, 9, 9, 11));
                    g.FillRectangle(pillBrush, pillRect);
                    using SolidBrush dotBrush = new(Color.FromArgb(229, 37, 33));
                    g.FillEllipse(dotBrush, pillRect.X + 6, pillRect.Y + 6, 8, 8);
                    using Font badgeFont = new("Consolas", 8.5f, FontStyle.Bold);
                    using SolidBrush textBrush = new(Color.FromArgb(250, 250, 250));
                    g.DrawString(isSpeaking ? "ARIA · SPEAKING LIVE" : "ARIA · LIVE AVATAR", badgeFont, textBrush, new PointF(pillRect.X + 18, pillRect.Y + 3));
                }
                catch
                {
                    // Skip PiP overlay if a single avatar frame is malformed rather than dropping desktop video.
                }
            }

            return canvas;
        }
        catch
        {
            canvas.Dispose();
            throw;
        }
    }

    public static byte[] RenderPlaceholderBannerPng(string eyebrow, string headline, string subtitle, int width = 1280, int height = 720)
    {
        using Bitmap bmp = new(width, height, PixelFormat.Format32bppArgb);
        using (Graphics g = Graphics.FromImage(bmp))
        {
            g.SmoothingMode = SmoothingMode.AntiAlias;
            g.Clear(Color.FromArgb(13, 18, 32));
            using SolidBrush cardBrush = new(Color.FromArgb(22, 31, 54));
            using Pen borderPen = new(Color.FromArgb(79, 70, 229), 2f);
            Rectangle card = new(80, 96, width - 160, height - 192);
            g.FillRectangle(cardBrush, card);
            g.DrawRectangle(borderPen, card);

            using Font eyebrowFont = new("Segoe UI", 13f, FontStyle.Bold);
            using Font titleFont = new("Segoe UI", 34f, FontStyle.Bold);
            using Font subFont = new("Segoe UI", 17f, FontStyle.Regular);
            using SolidBrush accentBrush = new(Color.FromArgb(165, 180, 252));
            using SolidBrush whiteBrush = new(Color.FromArgb(248, 250, 252));
            using SolidBrush mutedBrush = new(Color.FromArgb(148, 163, 184));

            g.DrawString(eyebrow, eyebrowFont, accentBrush, new PointF(128, 152));
            g.DrawString(headline, titleFont, whiteBrush, new RectangleF(128, 198, width - 256, 180));
            g.DrawString(subtitle, subFont, mutedBrush, new RectangleF(128, 396, width - 256, 140));
        }

        using MemoryStream ms = new();
        bmp.Save(ms, ImageFormat.Png);
        return ms.ToArray();
    }

    public static unsafe byte[] BitmapToNv12(Bitmap bitmap)
    {
        int w = bitmap.Width;
        int h = bitmap.Height;
        if (w < 2 || h < 2 || (w & 1) != 0 || (h & 1) != 0)
        {
            throw new ArgumentException($"NV12 conversion requires positive even dimensions (received {w}x{h}).", nameof(bitmap));
        }

        byte[] nv12 = new byte[w * h * 3 / 2];

        BitmapData data = bitmap.LockBits(new Rectangle(0, 0, w, h), ImageLockMode.ReadOnly, PixelFormat.Format32bppArgb);
        try
        {
            byte* src = (byte*)data.Scan0;
            int stride = data.Stride;

            fixed (byte* dst = nv12)
            {
                byte* uv = dst + (w * h);
                for (int row = 0; row < h; row++)
                {
                    byte* line = src + (row * stride);
                    byte* yOut = dst + (row * w);
                    bool chromaRow = (row & 1) == 0;
                    byte* uvOut = uv + ((row >> 1) * w);

                    for (int col = 0; col < w; col++)
                    {
                        int b = line[col * 4];
                        int g = line[(col * 4) + 1];
                        int r = line[(col * 4) + 2];
                        yOut[col] = (byte)((((66 * r) + (129 * g) + (25 * b) + 128) >> 8) + 16);

                        if (chromaRow && (col & 1) == 0)
                        {
                            uvOut[col] = (byte)((((-38 * r) - (74 * g) + (112 * b) + 128) >> 8) + 128);
                            uvOut[col + 1] = (byte)((((112 * r) - (94 * g) - (18 * b) + 128) >> 8) + 128);
                        }
                    }
                }
            }
        }
        finally
        {
            bitmap.UnlockBits(data);
        }

        return nv12;
    }
}
