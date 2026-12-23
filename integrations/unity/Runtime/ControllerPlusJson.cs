using System;
using System.Globalization;
using System.Text;

namespace ControllerPlus
{
    /// Reads JSON in place, without garbage. JsonUtility cannot tell an absent object from an empty one, read an array of arrays or hand
    /// out a part of the text as it is. After the first mistake every call returns false and Fine is false.
    internal struct JsonCursor
    {
        private const int Deepest = 64;
        private static readonly double[] Tens = { 1, 1e1, 1e2, 1e3, 1e4, 1e5, 1e6, 1e7, 1e8, 1e9, 1e10, 1e11, 1e12, 1e13, 1e14, 1e15, 1e16, 1e17, 1e18, 1e19, 1e20, 1e21, 1e22 };
        private readonly char[] text;
        private readonly int end;
        private readonly bool tight;
        private int at, depth, keyStart, keyLength;
        private bool comma, bad, keyEscaped;
        internal JsonCursor(char[] text, int length) : this() { this.text = text; end = length; }
        /// `tight` refuses line breaks and tabs between values too.
        internal JsonCursor(string text, bool tight = false) : this() { this.text = text.ToCharArray(); end = text.Length; this.tight = tight; }

        internal bool Fine { get { return !bad; } }
        /// True when only one whole value was in the text.
        internal bool Done { get { Space(); return !bad && at == end; } }
        /// The first character of the next value: { [ " t f n, a digit or a minus sign.
        internal char Peek { get { Space(); return bad || at >= end ? '\0' : text[at]; } }
        /// Where the next value starts, for Raw.
        internal int Here { get { Space(); return at; } }
        internal string Raw(int from) { return bad ? null : new string(text, from, at - from); }

        internal bool Open(char bracket) { if (Peek != bracket) return Fail(); at++; comma = false; return true; }
        /// The next member of an object, leaving the cursor at its value. False at the end of the object.
        internal bool Next()
        {
            if (Closed('}')) return false;
            if (Peek != '"' || !Scan(out keyStart, out keyLength, out keyEscaped)) return Fail();
            if (Peek != ':') return Fail();
            at++; return true;
        }
        internal bool Is(string name) { return Same(name, keyStart, keyLength, keyEscaped); }
        internal string Name { get { return Decode(keyStart, keyLength, keyEscaped); } }
        /// The next item of an array, leaving the cursor at it. False at the end of the array.
        internal bool More() { return !Closed(']'); }
        private bool Closed(char bracket)
        {
            char next = Peek; if (bad || next == '\0') { Fail(); return true; }
            if (next == bracket) { at++; comma = true; return true; }
            if (comma) { if (next != ',') { Fail(); return true; } at++; }
            return false;
        }

        internal bool Text(out string value)
        {
            int start, length; bool escaped; value = null;
            if (!Slice(out start, out length, out escaped)) return false;
            value = Decode(start, length, escaped); return true;
        }
        /// The characters of a string as they stand in the text.
        internal bool Slice(out int start, out int length, out bool escaped) { start = length = 0; escaped = false; return Peek == '"' ? Scan(out start, out length, out escaped) : Fail(); }
        /// One of `choices`, or null for any other string.
        internal bool Choice(string[] choices, out string value)
        {
            int start, length; bool escaped; value = null;
            if (!Slice(out start, out length, out escaped)) return false;
            foreach (string choice in choices) if (Same(choice, start, length, escaped)) { value = choice; break; }
            return true;
        }
        internal bool Flag(out bool value) { value = Peek == 't'; return value ? Word("true") : Word("false"); }
        internal bool Number(out double value)
        {
            value = 0; char next = Peek; bool minus = next == '-'; if (minus) at++;
            ulong digits = 0; int scale = 0, from = at;
            for (; Digit; at++) if (digits < 1000000000000000000) digits = digits * 10 + (ulong)(text[at] - '0'); else scale++;
            if (at == from || at - from > 1 && text[from] == '0') return Fail();
            if (at < end && text[at] == '.')
            {
                from = ++at; for (; Digit; at++) if (digits < 1000000000000000000) { digits = digits * 10 + (ulong)(text[at] - '0'); scale--; }
                if (at == from) return Fail();
            }
            if (at < end && (text[at] == 'e' || text[at] == 'E'))
            {
                bool down = ++at < end && text[at] == '-'; if (down || at < end && text[at] == '+') at++;
                int power = 0; from = at; for (; Digit; at++) if (power < 10000) power = power * 10 + text[at] - '0';
                if (at == from) return Fail();
                scale += down ? -power : power;
            }
            value = digits == 0 || scale == 0 ? digits : scale < 0 && scale >= -22 ? digits / Tens[-scale] : scale > 0 && scale <= 22 ? digits * Tens[scale] : digits * Math.Pow(10, scale);
            if (minus) value = -value;
            comma = true; return !bad;
        }
        /// Exactly `count` numbers, each between low and high.
        internal bool Numbers(float[] into, int count, double low, double high)
        {
            if (!Open('[')) return false;
            for (int i = 0; i < count; i++) { double value; if (!More() || !Number(out value) || !(value >= low && value <= high)) return Fail(); into[i] = (float)value; }
            return !More() && !bad || Fail();
        }
        internal bool Skip()
        {
            int start, length; bool escaped; double number;
            switch (Peek)
            {
                case '"': return Scan(out start, out length, out escaped);
                case '{': case '[':
                    if (++depth > Deepest) return Fail();
                    if (Peek == '{') { Open('{'); while (Next()) Skip(); } else { Open('['); while (More()) Skip(); }
                    depth--; return !bad;
                case 't': return Word("true");
                case 'f': return Word("false");
                case 'n': return Word("null");
                default: return Number(out number);
            }
        }

        private bool Digit { get { return at < end && text[at] >= '0' && text[at] <= '9'; } }
        private bool Fail() { bad = true; at = end; return false; }
        private void Space() { while (at < end && (text[at] == ' ' || !tight && (text[at] == '\t' || text[at] == '\n' || text[at] == '\r'))) at++; }
        private bool Word(string word)
        {
            if (Peek != word[0] || end - at < word.Length) return Fail();
            for (int i = 0; i < word.Length; i++) if (text[at + i] != word[i]) return Fail();
            at += word.Length; comma = true; return true;
        }
        private bool Scan(out int start, out int length, out bool escaped)
        {
            start = ++at; length = 0; escaped = false;
            for (; at < end; at++)
            {
                char c = text[at];
                if (c == '"') { length = at++ - start; comma = true; return true; }
                if (c < 32) return Fail();
                if (c != '\\') continue;
                escaped = true; if (++at >= end) return Fail();
                if (text[at] != 'u') { if ("\"\\/bfnrt".IndexOf(text[at]) < 0) return Fail(); continue; }
                for (int i = 0; i < 4; i++) if (++at >= end || !Uri.IsHexDigit(text[at])) return Fail();
            }
            return Fail();
        }
        private bool Same(string value, int start, int length, bool escaped)
        {
            if (escaped) return Decode(start, length, true) == value;
            if (value.Length != length) return false;
            for (int i = 0; i < length; i++) if (text[start + i] != value[i]) return false;
            return true;
        }
        private string Decode(int start, int length, bool escaped)
        {
            if (!escaped) return new string(text, start, length);
            var result = new StringBuilder(length);
            for (int i = start; i < start + length; i++)
            {
                if (text[i] != '\\') { result.Append(text[i]); continue; }
                char c = text[++i];
                if (c == 'u') { result.Append((char)int.Parse(new string(text, i + 1, 4), NumberStyles.HexNumber, CultureInfo.InvariantCulture)); i += 4; }
                else result.Append(c == 'b' ? '\b' : c == 'f' ? '\f' : c == 'n' ? '\n' : c == 'r' ? '\r' : c == 't' ? '\t' : c);
            }
            return result.ToString();
        }
    }
}
