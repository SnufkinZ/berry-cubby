import ExpoModulesCore
import Foundation

private final class EngineThread: @unchecked Sendable {
  static let shared = EngineThread()
  private let available = NSCondition()
  private var jobs: [() -> Void] = []
  private init() {
    let thread = Thread { [weak self] in self?.loop() }
    thread.name = "Room engine"
    thread.stackSize = 2 * 1024 * 1024
    thread.start()
  }
  private func loop() {
    while true {
      available.lock()
      while jobs.isEmpty { available.wait() }
      let job = jobs.removeFirst()
      available.unlock()
      autoreleasepool { job() }
    }
  }
  func submit(_ job: @escaping () -> Void) {
    available.lock()
    jobs.append(job)
    available.signal()
    available.unlock()
  }
}

public final class QuickJSEngineModule: Module {
  private var rooms = [Int: OpaquePointer]()
  private var next = 1
  public func definition() -> ModuleDefinition {
    Name("QuickJSEngine")
    AsyncFunction("create") { (heap: Int, stack: Int, promise: Promise) in
      EngineThread.shared.submit {
        guard let handle = room_create(heap, stack) else {
          promise.reject("ERR_ROOM_ENGINE", "Could not allocate runtime"); return
        }
        let id = self.next
        self.next += 1
        self.rooms[id] = handle
        promise.resolve(id)
      }
    }
    AsyncFunction("run") { (id: Int, turn: String, budgets: [Int32], promise: Promise) in
      EngineThread.shared.submit {
        guard let handle = self.rooms[id], budgets.count == 4 else {
          promise.reject("ERR_ROOM_ENGINE", "Runtime expired or invalid budgets"); return
        }
        let wire = turn.withCString { room_run(handle, $0, turn.utf8.count, budgets[0], budgets[1], budgets[2], budgets[3]) }
        defer { room_release_result(handle) }
        promise.resolve(String(cString: wire!))
      }
    }
    AsyncFunction("destroy") { (id: Int, promise: Promise) in
      EngineThread.shared.submit {
        if let handle = self.rooms.removeValue(forKey: id) { room_destroy(handle) }
        promise.resolve(nil)
      }
    }
    OnDestroy {
      EngineThread.shared.submit { self.rooms.values.forEach { room_destroy($0) }; self.rooms.removeAll() }
    }
  }
}
