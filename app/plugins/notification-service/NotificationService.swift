import Foundation
import ImageIO
import UniformTypeIdentifiers
import UserNotifications

// WP60 §A10: haalt de foto bij een melding op. iOS start deze extensie alleen
// bij een bericht met `mutable-content`, dus alleen als er een foto bij hoort.
// Lukt er iets niet, dan komt de melding zonder foto. Geen login, geen gedeelde
// opslag en geen log: de link is een sleutel.
final class NotificationService: UNNotificationServiceExtension {
  // iOS geeft ongeveer 30 seconden; ruim daarvoor stoppen.
  private static let timeout: TimeInterval = 20

  private let lock = NSLock()
  private var deliver: ((UNNotificationContent) -> Void)?
  private var content: UNNotificationContent?
  private var download: PhotoDownload?

  override func didReceive(
    _ request: UNNotificationRequest,
    withContentHandler contentHandler: @escaping (UNNotificationContent) -> Void
  ) {
    lock.withLock {
      deliver = contentHandler
      content = request.content
    }
    guard
      let url = Self.photoURL(request.content.userInfo),
      let withPhoto = request.content.mutableCopy() as? UNMutableNotificationContent
    else {
      finish(nil)
      return
    }
    let started = PhotoDownload(url: url, timeout: Self.timeout) { [weak self] data in
      guard let data, let attachment = Self.attachment(data) else {
        self?.finish(nil)
        return
      }
      withPhoto.attachments = [attachment]
      self?.finish(withPhoto)
    }
    lock.withLock { download = started }
    started.start()
  }

  override func serviceExtensionTimeWillExpire() {
    finish(nil)
  }

  // Precies één keer, met de foto of zoals de melding binnenkwam.
  private func finish(_ withPhoto: UNNotificationContent?) {
    let (handler, original, running) = lock.withLock {
      let taken = (deliver, content, download)
      deliver = nil
      download = nil
      return taken
    }
    running?.cancel()
    guard let handler, let original else { return }
    handler(withPhoto ?? original)
  }

  // Waar Expo de link zet: body._richContent.image. Alleen https.
  private static func photoURL(_ userInfo: [AnyHashable: Any]) -> URL? {
    guard
      let body = userInfo["body"] as? [String: Any],
      let rich = body["_richContent"] as? [String: Any],
      let link = rich["image"] as? String,
      let url = URL(string: link),
      url.scheme?.lowercased() == "https",
      url.host?.isEmpty == false
    else { return nil }
    return url
  }

  // Alleen wat echt een beeld is; de soort komt uit de inhoud, niet uit de kop.
  private static func attachment(_ data: Data) -> UNNotificationAttachment? {
    guard
      let source = CGImageSourceCreateWithData(data as CFData, nil),
      CGImageSourceGetCount(source) > 0,
      CGImageSourceGetStatus(source) == .statusComplete,
      let identifier = CGImageSourceGetType(source) as String?,
      let type = UTType(identifier),
      type == .jpeg || type == .png,
      let fileExtension = type.preferredFilenameExtension
    else { return nil }
    let file = FileManager.default.temporaryDirectory
      .appendingPathComponent(UUID().uuidString)
      .appendingPathExtension(fileExtension)
    do {
      try data.write(to: file)
      return try UNNotificationAttachment(identifier: "foto", url: file)
    } catch {
      try? FileManager.default.removeItem(at: file)
      return nil
    }
  }
}

// Hooguit 1 MB, zonder doorverwijzing, cookies of cache.
private final class PhotoDownload: NSObject, URLSessionDataDelegate {
  private static let maxBytes = 1_000_000

  private let url: URL
  private let done: (Data?) -> Void
  private var session: URLSession?
  private var received = Data()
  private var refused = false

  init(url: URL, timeout: TimeInterval, done: @escaping (Data?) -> Void) {
    self.url = url
    self.done = done
    super.init()
    let configuration = URLSessionConfiguration.ephemeral
    configuration.timeoutIntervalForRequest = timeout
    configuration.timeoutIntervalForResource = timeout
    configuration.httpCookieStorage = nil
    configuration.urlCache = nil
    session = URLSession(configuration: configuration, delegate: self, delegateQueue: nil)
  }

  func start() {
    session?.dataTask(with: url).resume()
    session?.finishTasksAndInvalidate()
  }

  func cancel() {
    session?.invalidateAndCancel()
  }

  func urlSession(
    _ session: URLSession,
    task: URLSessionTask,
    willPerformHTTPRedirection response: HTTPURLResponse,
    newRequest request: URLRequest,
    completionHandler: @escaping (URLRequest?) -> Void
  ) {
    completionHandler(nil)
  }

  func urlSession(
    _ session: URLSession,
    dataTask: URLSessionDataTask,
    didReceive response: URLResponse,
    completionHandler: @escaping (URLSession.ResponseDisposition) -> Void
  ) {
    let accepted = (response as? HTTPURLResponse)?.statusCode == 200
      && response.mimeType?.lowercased().hasPrefix("image/") == true
      && response.expectedContentLength <= Int64(Self.maxBytes)
    refused = !accepted
    completionHandler(accepted ? .allow : .cancel)
  }

  func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive data: Data) {
    guard !refused else { return }
    received.append(data)
    if received.count > Self.maxBytes {
      refused = true
      dataTask.cancel()
    }
  }

  func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
    done(error == nil && !refused ? received : nil)
  }
}
