import Flutter
import MapKit
import UIKit
import UserNotifications

@main
@objc class AppDelegate: FlutterAppDelegate, FlutterImplicitEngineDelegate {
  override func application(
    _ application: UIApplication,
    didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?
  ) -> Bool {
    UNUserNotificationCenter.current().delegate = self as? UNUserNotificationCenterDelegate
    return super.application(application, didFinishLaunchingWithOptions: launchOptions)
  }

  func didInitializeImplicitFlutterEngine(_ engineBridge: FlutterImplicitEngineBridge) {
    GeneratedPluginRegistrant.register(with: engineBridge.pluginRegistry)
    let completion = FlutterMethodChannel(
      name: "powerme/session_completion", binaryMessenger: engineBridge.applicationRegistrar.messenger())
    completion.setMethodCallHandler { call, result in
      let preferences = UserDefaults.standard
      let promptKey = "powerme.completion.permission_prompted"
      if call.method == "permissionOnce" {
        if preferences.bool(forKey: promptKey) { result(false) }
        else { preferences.set(true, forKey: promptKey); result(true) }
      } else if call.method == "claim" {
        guard let args = call.arguments as? [String: String],
          let account = args["account"], let session = args["session"],
          account.range(of: "^[1-9][0-9]{0,18}$", options: .regularExpression) != nil,
          session.range(of: "^[1-9][0-9]{0,18}$", options: .regularExpression) != nil,
          Int64(account) != nil, Int64(session) != nil
        else { result(FlutterError(code: "invalid_id", message: "Invalid notification identity", details: nil)); return }
        let key = "powerme.completion.done/\(account)/\(session)"
        if preferences.bool(forKey: key) { result(nil); return }
        let previous = preferences.integer(forKey: "powerme.completion.next_id")
        let id = previous < 254000 || previous >= 2147483646 ? 254001 : previous + 1
        preferences.set(true, forKey: key)
        preferences.set(id, forKey: "powerme.completion.next_id")
        result(id)
      } else { result(FlutterMethodNotImplemented) }
    }
    let discoverySharing = FlutterMethodChannel(
      name: "powerme/discovery_sharing",
      binaryMessenger: engineBridge.applicationRegistrar.messenger())
    discoverySharing.setMethodCallHandler { call, result in
      guard call.method == "read" || call.method == "accept" else {
        result(FlutterMethodNotImplemented)
        return
      }
      guard let key = call.arguments as? String,
        key.hasPrefix("discovery_sharing_v1/"), key.count > 21, key.count <= 1024
      else {
        result(false)
        return
      }
      if call.method == "read" {
        result(UserDefaults.standard.bool(forKey: key))
      } else {
        UserDefaults.standard.set(true, forKey: key)
        result(true)
      }
    }
    let channel = FlutterMethodChannel(
      name: "powerme/station_maps",
      binaryMessenger: engineBridge.applicationRegistrar.messenger())
    channel.setMethodCallHandler { call, result in
      guard call.method == "openDestination" else {
        result(FlutterMethodNotImplemented)
        return
      }
      guard let args = call.arguments as? [String: Any],
        let latitude = args["latitude"] as? Double, latitude.isFinite,
        let longitude = args["longitude"] as? Double, longitude.isFinite
      else {
        result(false)
        return
      }
      let coordinate = CLLocationCoordinate2D(latitude: latitude, longitude: longitude)
      guard CLLocationCoordinate2DIsValid(coordinate) else {
        result(false)
        return
      }
      let destination = MKMapItem(placemark: MKPlacemark(coordinate: coordinate))
      result(destination.openInMaps(launchOptions: [
        MKLaunchOptionsDirectionsModeKey: MKLaunchOptionsDirectionsModeDriving
      ]))
    }
    let invoice = FlutterMethodChannel(
      name: "powerme/invoice_pdf",
      binaryMessenger: engineBridge.applicationRegistrar.messenger())
    invoice.setMethodCallHandler { call, result in
      guard call.method == "openInvoice" else {
        result(FlutterMethodNotImplemented)
        return
      }
      guard let args = call.arguments as? [String: Any],
        let raw = args["url"] as? String,
        let origin = args["expectedOrigin"] as? String,
        let expiresAt = args["expiresAt"] as? NSNumber,
        expiresAt.doubleValue > Date().timeIntervalSince1970 * 1000,
        UIApplication.shared.applicationState == .active,
        let url = Self.validInvoiceURL(raw, origin: origin)
      else {
        result(false)
        return
      }
      UIApplication.shared.open(url, options: [:]) { opened in result(opened) }
    }
    let checkout = FlutterMethodChannel(
      name: "powerme/vnpay_checkout",
      binaryMessenger: engineBridge.applicationRegistrar.messenger())
    checkout.setMethodCallHandler { call, result in
      guard call.method == "openCheckout" else {
        result(FlutterMethodNotImplemented)
        return
      }
      guard let raw = call.arguments as? String, let url = URL(string: raw),
        url.scheme == "https", url.host == "sandbox.vnpayment.vn",
        url.user == nil, url.password == nil, url.port == nil || url.port == 443,
        url.path == "/paymentv2/vpcpay.html", let query = url.query, !query.isEmpty,
        url.fragment == nil
      else {
        result(false)
        return
      }
      UIApplication.shared.open(url, options: [:]) { opened in result(opened) }
    }
  }

  private static func validInvoiceURL(_ raw: String, origin: String) -> URL? {
    func matches(_ value: String, _ pattern: String) -> Bool {
      guard let expression = try? NSRegularExpression(pattern: pattern) else { return false }
      let range = NSRange(value.startIndex..<value.endIndex, in: value)
      return expression.firstMatch(in: value, range: range)?.range == range
    }
    guard raw.utf8.count <= 1024,
      matches(origin, #"https?://(?:[A-Za-z0-9.-]+|\[[0-9A-Fa-f:.]+\])(?::[0-9]{1,5})?"#),
      matches(raw, #"https?://(?:[A-Za-z0-9.-]+|\[[0-9A-Fa-f:.]+\])(?::[0-9]{1,5})?/api/driver/v1/billing/e-invoices/file\?t=[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{43}"#),
      let base = URLComponents(string: origin),
      let parts = URLComponents(string: raw),
      let host = parts.host, !host.isEmpty,
      base.host?.lowercased() == host.lowercased(), base.scheme == parts.scheme,
      (base.port ?? (base.scheme == "https" ? 443 : 80)) == (parts.port ?? (parts.scheme == "https" ? 443 : 80)),
      (1...65535).contains(parts.port ?? (parts.scheme == "https" ? 443 : 80)),
      base.user == nil, base.password == nil, base.path.isEmpty,
      base.query == nil, base.fragment == nil,
      parts.user == nil, parts.password == nil, parts.fragment == nil,
      parts.percentEncodedPath == "/api/driver/v1/billing/e-invoices/file",
      let query = parts.percentEncodedQuery, query.count <= 514
    else { return nil }
    var allowed = parts.scheme == "https"
    #if DEBUG
    allowed = allowed || (parts.scheme == "http" && ["localhost", "127.0.0.1", "10.0.2.2"].contains(host))
    #endif
    return allowed ? URL(string: raw) : nil
  }
}
