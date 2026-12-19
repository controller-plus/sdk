import XCTest
@testable import ControllerPlus

private final class CompatibilitySocket: SessionCandidate, @unchecked Sendable {
  var maximumMessageSize = 0
  var closeCode = URLSessionWebSocketTask.CloseCode.normalClosure
  var closed = false, incoming: [String] = [], frames: [[String:Any]] = []
  var opened: (@Sendable (SessionSocket) -> Void)?
  func resume() { opened?(self) }
  func send(_ message: URLSessionWebSocketTask.Message, completionHandler: @escaping @Sendable (Error?) -> Void) {
    switch message {
    case .data(let data): frames.append(["direction":"client","hex":data.map { String(format:"%02x",$0) }.joined()])
    case .string(let text): if let json = (try? JSONSerialization.jsonObject(with:Data(text.utf8))) as? [String:Any] { frames.append(["direction":"client","json":json]) }
    @unknown default: break
    }
    completionHandler(nil)
  }
  func cancel(with code: URLSessionWebSocketTask.CloseCode, reason: Data?) { closed = true; closeCode = code }
  func receive() async throws -> URLSessionWebSocketTask.Message {
    while !closed {
      if !incoming.isEmpty { return .string(incoming.removeFirst()) }
      try await Task.sleep(for:.milliseconds(1))
    }
    throw URLError(.cancelled)
  }
  func host(_ frame: [String:Any]) throws {
    frames.append(["direction":"host","json":frame])
    incoming.append(String(decoding:try JSONSerialization.data(withJSONObject:frame),as:UTF8.self))
  }
}
final class CompatibilityRecordingTests: XCTestCase {
  @MainActor private func until(_ predicate: () -> Bool) async throws {
    for _ in 0..<500 { if predicate() { return }; try await Task.sleep(for:.milliseconds(2)) }
    XCTFail("The local mock conversation did not finish")
  }
  @MainActor func testNetworkConversationAndUpdateRefusal() async throws {
    let session = ControllerSession(observeNetwork:false,automaticHeartbeat:false), socket = CompatibilitySocket()
    defer { session.close() }
    var received: [String] = []
    session.onFrame = { type,_ in received.append(type) }
    session.pairing = try Pairing("http://127.0.0.1:49581/#v=1&room=MATURE&token="+String(repeating:"t",count:24))
    session.socketFactory = { _,_ in socket }
    session.closed = false; session.open()
    try socket.host(["v":1,"type":"welcome","role":"player","room":"MATURE","playerId":"p1","resume":"fixture-resume","wire":1,"features":["input-time","motion-state","future-extension"]])
    try socket.host(["v":1,"type":"view","view":["kind":"gamepad","completeControls":true,"title":"Compatibility fixture"]])
    try await until { session.ready && received.contains("view") }
    XCTAssertEqual(session.features,Set(["input-time","motion-state"]))
    session.controls.buttons[0] = 1; session.controls.motion = ["gyro":[1,2,3],"accel":[0,0,1],"orientation":[0,0,0,1]]
    session.sendInput(force:true)
    session.event("controller-mode",["mode":"remote","hand":"right"])
    let before = received.count
    try socket.host(["v":1,"type":"future-extension","value":true])
    try await until { received.contains("future-extension") }
    XCTAssertEqual(received.count,before+1); XCTAssertTrue(session.ready)
    try socket.host(["v":1,"type":"update-required","minimum":"99.0.0","game":"Compatibility fixture"])
    try socket.host(["v":1,"type":"error","code":"app_update_required","message":"https://untrusted.invalid"])
    try await until { !session.ready }
    XCTAssertEqual(session.issue?.code,"V1")
    XCTAssertTrue(session.issue?.text.contains("Update Controller+") == true)
    XCTAssertTrue(session.controls.buttons.allSatisfy { $0 == 0 })
    XCTAssertFalse(session.issue?.text.contains("untrusted") == true)
    let hello = socket.frames.compactMap { $0["json"] as? [String:Any] }.first { $0["type"] as? String == "hello" }
    XCTAssertNotNil(hello)
    let artifact: [String:Any] = ["schema":1,"kind":"ios","version":AppVersion.current,"frames":socket.frames,
      "observations":["updateCode":session.issue?.code ?? "","readyAfterRefusal":session.ready,"received":received]]
    let file = FileManager.default.urls(for:.documentDirectory,in:.userDomainMask)[0].appendingPathComponent("compatibility-recording.json")
    try JSONSerialization.data(withJSONObject:artifact,options:[.prettyPrinted,.sortedKeys]).write(to:file)
  }
  @MainActor func testRecordedDesktopConversations() async throws {
    let folder = try XCTUnwrap(Bundle(for:Self.self).url(forResource:"CompatibilityHosts",withExtension:nil))
    let files = try FileManager.default.contentsOfDirectory(at:folder,includingPropertiesForKeys:nil).filter { $0.pathExtension == "json" }
    XCTAssertFalse(files.isEmpty)
    for file in files {
      let artifact = try XCTUnwrap(JSONSerialization.jsonObject(with:Data(contentsOf:file)) as? [String:Any])
      let frames = try XCTUnwrap(artifact["frames"] as? [[String:Any]])
      let session = ControllerSession(observeNetwork:false,automaticHeartbeat:false), socket = CompatibilitySocket()
      var received: [String] = []; session.onFrame = { type,_ in received.append(type) }
      session.pairing = try Pairing("http://127.0.0.1:49581/#v=1&room=MATURE&token="+String(repeating:"t",count:24))
      session.socketFactory = { _,_ in socket }; session.closed = false; session.open()
      for frame in frames where frame["direction"] as? String == "host" {
        if let json = frame["json"] as? [String:Any] { try socket.host(json) }
      }
      try await until { received.contains("error") && !session.ready }
      XCTAssertTrue(received.contains("view"),file.lastPathComponent)
      XCTAssertTrue(received.contains("update-required"),file.lastPathComponent)
      XCTAssertEqual(session.issue?.code,"V1",file.lastPathComponent)
      session.close()
    }
  }

}
