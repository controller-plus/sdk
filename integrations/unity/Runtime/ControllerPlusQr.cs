using System;
using System.Collections.Generic;
using System.Text;
using UnityEngine;

namespace ControllerPlus
{

/// <summary>
/// A small QR Code encoder for join links (byte mode, error correction M, versions 1 to 20, so up to
/// 666 bytes). The game draws the modules itself, or prints <see cref="ToText"/> in a terminal.
/// </summary>
internal sealed class ControllerPlusQr
{
    private static readonly int[] EccPerBlock = { -1, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26, 30, 22, 22, 24, 24, 28, 28, 26, 26, 26 };
    private static readonly int[] Blocks = { -1, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5, 5, 8, 9, 9, 10, 10, 11, 13, 14, 16 };
    private const int MaxVersion = 20;

    private readonly bool[,] modules;
    private readonly bool[,] reserved;

    /// <summary>Modules per side, without the quiet border.</summary>
    public int Size { get; }
    public int Version { get; }

    /// <summary>True for a dark module. Coordinates outside the code are light (the quiet zone).</summary>
    public bool this[int x, int y] => x >= 0 && y >= 0 && x < Size && y < Size && modules[y, x];

    /// <summary>Null when the text does not fit version 20 (666 bytes).</summary>
    internal static ControllerPlusQr TryEncode(string text)
    {
        try { return Encode(text); } catch (ArgumentException) { return null; }
    }

    internal static ControllerPlusQr Encode(string text)
    {
        byte[] data = Encoding.UTF8.GetBytes(text ?? throw new ArgumentNullException("text"));
        for (int version = 1; version <= MaxVersion; version++)
        {
            int capacityBits = DataCodewords(version) * 8;
            int countBits = version < 10 ? 8 : 16;
            if (4 + countBits + data.Length * 8 <= capacityBits) return new ControllerPlusQr(version, data);
        }
        throw new ArgumentException("The text is too long for a join code (at most 666 bytes).", "text");
    }

    private static int RawModules(int v)
    {
        int result = (16 * v + 128) * v + 64;
        if (v >= 2)
        {
            int n = v / 7 + 2;
            result -= (25 * n - 10) * n - 55;
            if (v >= 7) result -= 36;
        }
        return result;
    }

    private static int DataCodewords(int v) => RawModules(v) / 8 - EccPerBlock[v] * Blocks[v];

    private ControllerPlusQr(int version, byte[] data)
    {
        Version = version;
        Size = version * 4 + 17;
        modules = new bool[Size, Size];
        reserved = new bool[Size, Size];
        DrawFunctionPatterns();
        byte[] codewords = AddEccAndInterleave(BuildData(version, data));
        DrawCodewords(codewords);
        int bestMask = 0;
        long bestPenalty = long.MaxValue;
        for (int mask = 0; mask < 8; mask++)
        {
            ApplyMask(mask);
            DrawFormatBits(mask);
            long penalty = Penalty();
            if (penalty < bestPenalty) { bestPenalty = penalty; bestMask = mask; }
            ApplyMask(mask); // undo (xor)
        }
        ApplyMask(bestMask);
        DrawFormatBits(bestMask);
    }

    private static byte[] BuildData(int version, byte[] data)
    {
        var bits = new List<bool>();
        void Append(int value, int count) { for (int i = count - 1; i >= 0; i--) bits.Add(((value >> i) & 1) != 0); }
        Append(0b0100, 4);
        Append(data.Length, version < 10 ? 8 : 16);
        foreach (byte b in data) Append(b, 8);
        int capacity = DataCodewords(version) * 8;
        Append(0, Math.Min(4, capacity - bits.Count));
        while (bits.Count % 8 != 0) bits.Add(false);
        var result = new List<byte>();
        for (int i = 0; i < bits.Count; i += 8)
        {
            int b = 0;
            for (int j = 0; j < 8; j++) b = (b << 1) | (bits[i + j] ? 1 : 0);
            result.Add((byte)b);
        }
        for (int pad = 0xEC; result.Count < capacity / 8; pad ^= 0xEC ^ 0x11) result.Add((byte)pad);
        return result.ToArray();
    }

    private byte[] AddEccAndInterleave(byte[] data)
    {
        int blocks = Blocks[Version], eccLength = EccPerBlock[Version];
        int rawCodewords = RawModules(Version) / 8;
        int shortBlocks = blocks - rawCodewords % blocks, shortLength = rawCodewords / blocks;
        var divisor = ReedSolomonDivisor(eccLength);
        var dataBlocks = new List<byte[]>();
        var eccBlocks = new List<byte[]>();
        for (int i = 0, offset = 0; i < blocks; i++)
        {
            int length = shortLength - eccLength + (i < shortBlocks ? 0 : 1);
            var block = Slice(data, offset, length);
            offset += length;
            dataBlocks.Add(block);
            eccBlocks.Add(ReedSolomonRemainder(block, divisor));
        }
        var result = new List<byte>();
        for (int i = 0; i < dataBlocks[dataBlocks.Count - 1].Length; i++)
            for (int j = 0; j < blocks; j++)
                if (i < dataBlocks[j].Length) result.Add(dataBlocks[j][i]);
        for (int i = 0; i < eccLength; i++)
            for (int j = 0; j < blocks; j++) result.Add(eccBlocks[j][i]);
        return result.ToArray();
    }

    private static int Multiply(int x, int y)
    {
        int z = 0;
        for (int i = 7; i >= 0; i--)
        {
            z = (z << 1) ^ ((z >> 7) * 0x11D);
            z ^= ((y >> i) & 1) * x;
        }
        return z;
    }

    private static byte[] ReedSolomonDivisor(int degree)
    {
        var result = new byte[degree];
        result[degree - 1] = 1;
        int root = 1;
        for (int i = 0; i < degree; i++)
        {
            for (int j = 0; j < degree; j++)
            {
                result[j] = (byte)Multiply(result[j], root);
                if (j + 1 < degree) result[j] ^= result[j + 1];
            }
            root = Multiply(root, 0x02);
        }
        return result;
    }

    private static byte[] ReedSolomonRemainder(byte[] data, byte[] divisor)
    {
        var result = new byte[divisor.Length];
        foreach (byte b in data)
        {
            int factor = b ^ result[0];
            Array.Copy(result, 1, result, 0, result.Length - 1);
            result[result.Length - 1] = 0;
            for (int i = 0; i < result.Length; i++) result[i] ^= (byte)Multiply(divisor[i], factor);
        }
        return result;
    }

    private void Set(int x, int y, bool dark) { modules[y, x] = dark; reserved[y, x] = true; }

    private void DrawFunctionPatterns()
    {
        for (int i = 0; i < Size; i++) { Set(6, i, i % 2 == 0); Set(i, 6, i % 2 == 0); }
        DrawFinder(3, 3); DrawFinder(Size - 4, 3); DrawFinder(3, Size - 4);
        var positions = AlignmentPositions();
        for (int i = 0; i < positions.Length; i++)
            for (int j = 0; j < positions.Length; j++)
                if (!((i == 0 && j == 0) || (i == 0 && j == positions.Length - 1) || (i == positions.Length - 1 && j == 0)))
                    DrawAlignment(positions[i], positions[j]);
        DrawFormatBits(0);
        DrawVersion();
    }

    private void DrawFinder(int cx, int cy)
    {
        for (int dy = -4; dy <= 4; dy++)
            for (int dx = -4; dx <= 4; dx++)
            {
                int x = cx + dx, y = cy + dy;
                if (x < 0 || y < 0 || x >= Size || y >= Size) continue;
                int distance = Math.Max(Math.Abs(dx), Math.Abs(dy));
                Set(x, y, distance != 2 && distance != 4);
            }
    }

    private void DrawAlignment(int cx, int cy)
    {
        for (int dy = -2; dy <= 2; dy++)
            for (int dx = -2; dx <= 2; dx++)
                Set(cx + dx, cy + dy, Math.Max(Math.Abs(dx), Math.Abs(dy)) != 1);
    }

    private int[] AlignmentPositions()
    {
        if (Version == 1) return Array.Empty<int>();
        int count = Version / 7 + 2;
        int step = Version == 32 ? 26 : (Version * 4 + count * 2 + 1) / (count * 2 - 2) * 2;
        var result = new int[count];
        result[0] = 6;
        for (int i = count - 1, position = Size - 7; i >= 1; i--, position -= step) result[i] = position;
        return result;
    }

    private void DrawFormatBits(int mask)
    {
        int data = (0 << 3) | mask; // error correction M = 0b00
        int rest = data;
        for (int i = 0; i < 10; i++) rest = (rest << 1) ^ ((rest >> 9) * 0x537);
        int bits = ((data << 10) | rest) ^ 0x5412;
        bool Bit(int i) => ((bits >> i) & 1) != 0;
        for (int i = 0; i <= 5; i++) Set(8, i, Bit(i));
        Set(8, 7, Bit(6)); Set(8, 8, Bit(7)); Set(7, 8, Bit(8));
        for (int i = 9; i < 15; i++) Set(14 - i, 8, Bit(i));
        for (int i = 0; i < 8; i++) Set(Size - 1 - i, 8, Bit(i));
        for (int i = 8; i < 15; i++) Set(8, Size - 15 + i, Bit(i));
        Set(8, Size - 8, true);
    }

    private void DrawVersion()
    {
        if (Version < 7) return;
        int rest = Version;
        for (int i = 0; i < 12; i++) rest = (rest << 1) ^ ((rest >> 11) * 0x1F25);
        int bits = (Version << 12) | rest;
        for (int i = 0; i < 18; i++)
        {
            bool bit = ((bits >> i) & 1) != 0;
            int a = Size - 11 + i % 3, b = i / 3;
            Set(a, b, bit);
            Set(b, a, bit);
        }
    }

    private void DrawCodewords(byte[] data)
    {
        int index = 0;
        for (int right = Size - 1; right >= 1; right -= 2)
        {
            if (right == 6) right = 5;
            for (int vertical = 0; vertical < Size; vertical++)
                for (int j = 0; j < 2; j++)
                {
                    int x = right - j;
                    bool upward = ((right + 1) & 2) == 0;
                    int y = upward ? Size - 1 - vertical : vertical;
                    if (!reserved[y, x] && index < data.Length * 8)
                    {
                        modules[y, x] = ((data[index >> 3] >> (7 - (index & 7))) & 1) != 0;
                        index++;
                    }
                }
        }
    }

    private void ApplyMask(int mask)
    {
        for (int y = 0; y < Size; y++)
            for (int x = 0; x < Size; x++)
            {
                bool invert = mask switch
                {
                    0 => (x + y) % 2 == 0,
                    1 => y % 2 == 0,
                    2 => x % 3 == 0,
                    3 => (x + y) % 3 == 0,
                    4 => (x / 3 + y / 2) % 2 == 0,
                    5 => x * y % 2 + x * y % 3 == 0,
                    6 => (x * y % 2 + x * y % 3) % 2 == 0,
                    _ => ((x + y) % 2 + x * y % 3) % 2 == 0,
                };
                if (!reserved[y, x] && invert) modules[y, x] = !modules[y, x];
            }
    }

    private long Penalty()
    {
        long result = 0;
        for (int pass = 0; pass < 2; pass++)
            for (int a = 0; a < Size; a++)
            {
                bool Get(int b) => pass == 0 ? modules[a, b] : modules[b, a];
                int run = 1;
                for (int b = 1; b < Size; b++)
                {
                    if (Get(b) == Get(b - 1)) { run++; if (run == 5) result += 3; else if (run > 5) result++; }
                    else run = 1;
                }
                // finder-like patterns 1:1:3:1:1 with four light modules on either side
                for (int b = 0; b + 11 <= Size + 3; b++)
                {
                    bool Dark(int k) => k >= 0 && k < Size && Get(k);
                    bool pattern = Dark(b) && !Dark(b + 1) && Dark(b + 2) && Dark(b + 3) && Dark(b + 4) && !Dark(b + 5) && Dark(b + 6);
                    if (!pattern) continue;
                    bool lightBefore = !Dark(b - 1) && !Dark(b - 2) && !Dark(b - 3) && !Dark(b - 4);
                    bool lightAfter = !Dark(b + 7) && !Dark(b + 8) && !Dark(b + 9) && !Dark(b + 10);
                    if (lightBefore || lightAfter) result += 40;
                }
            }
        for (int y = 0; y < Size - 1; y++)
            for (int x = 0; x < Size - 1; x++)
                if (modules[y, x] == modules[y, x + 1] && modules[y, x] == modules[y + 1, x] && modules[y, x] == modules[y + 1, x + 1]) result += 3;
        int dark = 0;
        foreach (bool m in modules) if (m) dark++;
        int total = Size * Size;
        result += (long)((Math.Abs(dark * 20 - total * 10) + total - 1) / total - 1) * 10;
        return result;
    }

    private static byte[] Slice(byte[] data, int offset, int length) { var copy = new byte[length]; Array.Copy(data, offset, copy, 0, length); return copy; }

    /// <summary>Black modules on white with a four module quiet zone, scaled to whole pixels (1 to 8 per module).</summary>
    internal Texture2D ToTexture(int quiet, int pixelsPerModule, Texture2D reuse)
    {
        pixelsPerModule = Math.Max(1, Math.Min(8, pixelsPerModule));
        int side = (Size + quiet * 2) * pixelsPerModule;
        var pixels = new Color32[side * side];
        var dark = new Color32(0, 0, 0, 255); var light = new Color32(255, 255, 255, 255);
        for (int py = 0; py < side; py++)
            for (int px = 0; px < side; px++)
            {
                int mx = px / pixelsPerModule - quiet, my = (side - 1 - py) / pixelsPerModule - quiet; // texture rows start at the bottom
                pixels[py * side + px] = this[mx, my] ? dark : light;
            }
        // The same size keeps the same Texture2D, so a game's reference survives an invitation change.
        var texture = reuse != null && reuse.width == side && reuse.height == side ? reuse : null;
        if (texture == null) { if (reuse != null) UnityEngine.Object.Destroy(reuse); texture = new Texture2D(side, side, TextureFormat.RGBA32, false) { name = "Controller+ join QR", filterMode = FilterMode.Point, wrapMode = TextureWrapMode.Clamp, hideFlags = HideFlags.HideAndDontSave }; }
        texture.SetPixels32(pixels); texture.Apply(false, false);
        return texture;
    }
}
}
