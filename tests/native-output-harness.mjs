import { readFile } from "node:fs/promises";

// Execute the engine queue methods under Node, substituting only language syntax and
// collection/serialization primitives. This checks the shipped scheduling logic; it does
// not compile C#/C++ or exercise an engine transport, thread scheduler or device.
function body(source, signature) {
  const start = source.indexOf(signature);
  if (start < 0) throw new Error(`Missing native method: ${signature}`);
  const begin = source.indexOf("{", start);
  let depth = 1, quote = null, lineComment = false;
  for (let i = begin + 1; i < source.length; i++) {
    const c = source[i];
    if (lineComment) { if (c === "\n") lineComment = false; continue; }
    if (quote) { if (c === "\\") i++; else if (c === quote) quote = null; continue; }
    if (c === "/" && source[i + 1] === "/") { lineComment = true; i++; continue; }
    if (c === '"' || c === "'") quote = c;
    else if (c === "{") depth++;
    else if (c === "}" && !--depth) return source.slice(begin + 1, i);
  }
  throw new Error(`Unclosed native method: ${signature}`);
}
class Queue extends Array {
  get Count() { return this.length; }
  Num() { return this.length; }
  Enqueue(value) { this.push(value); }
  Add(value) { this.push(value); }
  Peek() { return this[0]; }
  PeekOrNull() { return this[0] ?? null; }
  Dequeue() { return this.shift(); }
  DequeueOrNull() { return this.shift() ?? null; }
  RemoveAt(index) { this.splice(index, 1); }
}
function csharp(text) {
  return text
    .replace(/foreach \(var (\w+) in (\w+)\)/g, "for (const $1 of $2)")
    .replace(/\b(?:string|bool|double|int|OutgoingMessage) (\w+)/g, "let $1")
    .replace(/\bvar /g, "let ")
    .replace(/(\w+)\.TryPeek\(out (\w+)\)/g, "(($2 = $1.PeekOrNull()) !== null)")
    .replace(/(\w+)\.TryDequeue\(out (\w+)\)/g, "(($2 = $1.DequeueOrNull()) !== null)")
    .replace(/new FeedbackId \{ id = requestId \}/g, "({ id: requestId })")
    .replace(/new OutgoingMessage \{ Message = message, Feedback = feedback, Deadline = ([^}]+)\}/g, "({ Message: message, Feedback: feedback, Deadline: $1, Cancelled: false })")
    .replaceAll("json.Substring(1)", "json.substring(1)");
}
function compile(env, parameters, text) {
  // The input is local repository source, never a frame or other untrusted input.
  return new Function("env", `return function(${parameters}) { with (env) { ${text} } };`)(env);
}
export async function unityQueue() {
  const source = await readFile(new URL("../integrations/unity/Runtime/ControllerPlusInput.cs", import.meta.url), "utf8");
  const env = {
    ready: true, closed: false, outgoing: new Queue(), priorityOutgoing: new Queue(), outputTimes: new Queue(), OutputNow: 0,
    Encoding: { UTF8: { GetByteCount: value => Buffer.byteLength(value) } },
    JsonUtility: { ToJson: JSON.stringify }, string: { IsNullOrEmpty: value => !value },
    Mathf: {Max:Math.max}, TryPeerFeedback:()=>false,
  };
  env.DiscardExpired = compile(env,"now", csharp(body(source,"private void DiscardExpired(")));
  env.Enqueue = compile(env, "message, priority = false, feedback = null, impulse = false", csharp(body(source, "private bool Enqueue(")));
  const feedback = compile(env, "payload, requestId = null", csharp(body(source, "private void SendFeedback(")));
  const peek = compile(env, "", `let message = null, priority = false; const result = (() => { ${csharp(body(source, "private bool PeekOutgoing("))} })(); return { result, message, priority };`);
  const sent = compile(env, "priority", csharp(body(source, "private void SentOutgoing(")));
  return {
    feedback,
    advance(seconds) { env.OutputNow+=seconds; },
    flush() {
      const frames = [];
      for (let i = 0; i < 200; i++) {
        const next = peek();
        if (!next.result) return frames;
        frames.push(JSON.parse(next.message)); sent(next.priority);
      }
      throw new Error("Unity output did not drain");
    },
  };
}
function cpp(text) {
  return text
    .replace(/FTCHARToUTF8 Utf8\(\*Json\);/g, "const Utf8 = { Length: () => Buffer.byteLength(Json) };")
    .replace(/MakeShared<FJsonObject>\(\)/g, "new JsonObject()")
    .replace(/FOutgoing (\w+);/g, "let $1 = {};")
    .replace(/\bFString (\w+), (\w+);/g, "let $1, $2;")
    .replace(/\bFString (\w+)/g, "let $1")
    .replace(/\bconst bool /g, "const ")
    .replace(/\bconst auto& /g, "const ")
    .replace(/\bauto&? /g, "let ")
    .replace(/\bint32 /g, "let ")
    .replace(/->/g, ".")
    .replace(/(\w+)\.TryGetStringField\((TEXT\("\w+"\)),(\w+)\)/g,
      "($1.TryGetStringField($2, value => { $3 = value; }))");
}
class JsonObject {
  SetNumberField(key, value) { this[key] = value; }
  SetStringField(key, value) { this[key] = value; }
  SetObjectField(key, value) { this[key] = value; }
  TryGetStringField(key, assign) { if (typeof this[key] !== "string") return false; assign(this[key]); return true; }
}
export async function unrealQueue() {
  const source = await readFile(new URL("../integrations/unreal/ControllerPlus/Source/ControllerPlusInput/Implementation/ControllerPlusInputDevice.cpp", import.meta.url), "utf8");
  const frames = [];
  const env = {
    bReady: true, Socket: { IsValid: () => true, IsConnected: () => true },
    Outgoing: new Queue(), PriorityOutgoing: new Queue(), Readouts: { Remove() {} },
    TEXT: value => value, MoveTemp: value => value, JsonObject, Encode: JSON.stringify, Buffer,
    blocked: true,
    SendText(json) { if (env.blocked) return false; frames.push(JSON.parse(json)); return true; },
  };
  env.FlushOutgoing = compile(env, "", cpp(body(source, "void FControllerPlusInputDevice::FlushOutgoing(")));
  const command = compile(env, "Command, Payload", cpp(body(source, "bool FControllerPlusInputDevice::SendCommand(")));
  return {
    feedback(payload) { return command("feedback", Object.assign(new JsonObject(), payload)); },
    flush() { env.blocked = false; env.FlushOutgoing(); return frames; },
  };
}
