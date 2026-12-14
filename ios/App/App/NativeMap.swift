import UIKit
import MapKit
import WebKit
import Capacitor
import CoreLocation
import AuthenticationServices
import CryptoKit

/// Root view controller: Capacitor's bridge plus a native Apple map that sits
/// behind the (transparent) web page on screens that ask for it.
class MainViewController: CAPBridgeViewController {
    override func webView(with frame: CGRect, configuration: WKWebViewConfiguration) -> WKWebView {
        return PassthroughWebView(frame: frame, configuration: configuration)
    }

    override func capacitorDidLoad() {
        bridge?.registerPluginInstance(NativeMapPlugin())
    }
}

/// A web view that lets touches through to the map wherever the page has no
/// controls. The page reports where its controls are (setInteractiveRects).
class PassthroughWebView: WKWebView {
    weak var mapView: MKMapView?
    var interactiveRects: [CGRect] = []

    override func hitTest(_ point: CGPoint, with event: UIEvent?) -> UIView? {
        if let map = mapView, !map.isHidden, !interactiveRects.contains(where: { $0.contains(point) }) {
            return map.hitTest(convert(point, to: map), with: event)
        }
        return super.hitTest(point, with: event)
    }
}

final class PubAnnotation: NSObject, MKAnnotation {
    let id: String
    let title: String?
    let label: String?   // score text, nil = unrated
    let locked: Bool
    let coordinate: CLLocationCoordinate2D

    init(id: String, title: String, label: String?, locked: Bool, coordinate: CLLocationCoordinate2D) {
        self.id = id
        self.title = title
        self.label = label
        self.locked = locked
        self.coordinate = coordinate
    }
}

@objc(NativeMapPlugin)
class NativeMapPlugin: CAPPlugin, CAPBridgedPlugin, MKMapViewDelegate, CLLocationManagerDelegate,
    ASAuthorizationControllerDelegate, ASAuthorizationControllerPresentationContextProviding {
    let identifier = "NativeMapPlugin"
    let jsName = "NativeMap"
    let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "show", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "hide", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setPins", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setCenter", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "getCenter", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setInteractiveRects", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setBottomInset", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "locate", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "searchPubs", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "signInWithApple", returnType: CAPPluginReturnPromise),
    ]

    private var map: MKMapView?
    private var bottomCover: UIView?
    private let cream = UIColor(red: 0xFB / 255, green: 0xF3 / 255, blue: 0xEA / 255, alpha: 1)
    private lazy var locationManager: CLLocationManager = {
        let m = CLLocationManager()
        m.delegate = self
        return m
    }()
    private var pendingLocate: [CAPPluginCall] = []
    private var pendingAppleSignIn: CAPPluginCall?
    /// MKLocalSearch objects must stay alive until they answer, or iOS may
    /// drop them and the completion never runs.
    private var activeSearches: [ObjectIdentifier: MKLocalSearch] = [:]
    private let burgundy = UIColor(red: 0x76 / 255, green: 0x18 / 255, blue: 0x26 / 255, alpha: 1)

    private var pageView: PassthroughWebView? { bridge?.webView as? PassthroughWebView }

    @objc func show(_ call: CAPPluginCall) {
        let lat = call.getDouble("lat") ?? 51.5074
        let lng = call.getDouble("lng") ?? -0.1278
        let meters = call.getDouble("meters") ?? 2500
        DispatchQueue.main.async {
            guard let web = self.pageView else { return call.reject("No web view") }
            let map = self.map ?? self.makeMap(in: web)
            map.isHidden = false
            self.bottomCover?.isHidden = false
            map.setRegion(MKCoordinateRegion(center: CLLocationCoordinate2D(latitude: lat, longitude: lng),
                                             latitudinalMeters: meters, longitudinalMeters: meters), animated: false)
            web.isOpaque = false
            web.backgroundColor = .clear
            web.scrollView.backgroundColor = .clear
            call.resolve()
        }
    }

    @objc func hide(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            self.map?.isHidden = true
            self.bottomCover?.isHidden = true
            if let web = self.pageView {
                web.interactiveRects = []
                web.isOpaque = true
                web.backgroundColor = self.cream
                web.scrollView.backgroundColor = self.cream
            }
            call.resolve()
        }
    }

    @objc func setPins(_ call: CAPPluginCall) {
        let raw = call.getArray("pins", JSObject.self) ?? []
        let pins: [PubAnnotation] = raw.compactMap { p in
            guard let id = p["id"] as? String,
                  let lat = (p["lat"] as? NSNumber)?.doubleValue,
                  let lng = (p["lng"] as? NSNumber)?.doubleValue else { return nil }
            return PubAnnotation(id: id, title: p["name"] as? String ?? "",
                                 label: p["label"] as? String, locked: p["locked"] as? Bool ?? false,
                                 coordinate: CLLocationCoordinate2D(latitude: lat, longitude: lng))
        }
        DispatchQueue.main.async {
            guard let map = self.map else { return call.resolve() }
            map.removeAnnotations(map.annotations.filter { $0 is PubAnnotation })
            map.addAnnotations(pins)
            call.resolve()
        }
    }

    @objc func setCenter(_ call: CAPPluginCall) {
        guard let lat = call.getDouble("lat"), let lng = call.getDouble("lng") else {
            return call.reject("lat and lng required")
        }
        DispatchQueue.main.async {
            self.map?.setCenter(CLLocationCoordinate2D(latitude: lat, longitude: lng), animated: true)
            call.resolve()
        }
    }

    @objc func getCenter(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            guard let c = self.map?.centerCoordinate else { return call.reject("Map not shown") }
            call.resolve(["lat": c.latitude, "lng": c.longitude])
        }
    }

    /// Rects (CSS px, same as points) of the page's controls over the map.
    @objc func setInteractiveRects(_ call: CAPPluginCall) {
        let raw = call.getArray("rects", JSObject.self) ?? []
        let rects = raw.map { r in
            CGRect(x: (r["x"] as? NSNumber)?.doubleValue ?? 0, y: (r["y"] as? NSNumber)?.doubleValue ?? 0,
                   width: (r["width"] as? NSNumber)?.doubleValue ?? 0, height: (r["height"] as? NSNumber)?.doubleValue ?? 0)
        }
        DispatchQueue.main.async {
            guard let web = self.pageView else { return call.resolve() }
            // Page coordinates are relative to the web content; shift by the content inset.
            let inset = web.scrollView.adjustedContentInset
            web.interactiveRects = rects.map { $0.offsetBy(dx: inset.left, dy: inset.top) }
            call.resolve()
        }
    }

    /// Height (pt) of the page's bottom sheet, so Apple's Maps logo and Legal
    /// link sit above it, where Apple requires them to be visible.
    @objc func setBottomInset(_ call: CAPPluginCall) {
        let bottom = call.getDouble("bottom") ?? 0
        DispatchQueue.main.async {
            guard let map = self.map, let web = self.pageView else { return call.resolve() }
            map.layoutMargins = UIEdgeInsets(top: 0, left: 8, bottom: bottom + web.safeAreaInsets.bottom, right: 8)
            call.resolve()
        }
    }

    /// One native location prompt (instead of the web view's own second one).
    @objc func locate(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            switch self.locationManager.authorizationStatus {
            case .denied, .restricted:
                call.reject("Location not allowed")
            case .notDetermined:
                self.pendingLocate.append(call)
                self.locationManager.requestWhenInUseAuthorization()
            default:
                self.pendingLocate.append(call)
                self.locationManager.requestLocation()
            }
        }
    }

    func locationManagerDidChangeAuthorization(_ manager: CLLocationManager) {
        guard !pendingLocate.isEmpty else { return }
        switch manager.authorizationStatus {
        case .notDetermined: return
        case .denied, .restricted:
            pendingLocate.forEach { $0.reject("Location not allowed") }
            pendingLocate = []
        default:
            manager.requestLocation()
        }
    }

    func locationManager(_ manager: CLLocationManager, didUpdateLocations locations: [CLLocation]) {
        guard let c = locations.last?.coordinate else { return }
        pendingLocate.forEach { $0.resolve(["lat": c.latitude, "lng": c.longitude]) }
        pendingLocate = []
    }

    func locationManager(_ manager: CLLocationManager, didFailWithError error: Error) {
        pendingLocate.forEach { $0.reject(error.localizedDescription) }
        pendingLocate = []
    }

    /// Pubs and bars near a point, from Apple's place search (no Google).
    /// Runs a few searches ("pub", "bar", ...) and merges them, since each
    /// returns a limited number of results.
    @objc func searchPubs(_ call: CAPPluginCall) {
        guard let lat = call.getDouble("lat"), let lng = call.getDouble("lng") else {
            return call.reject("lat and lng required")
        }
        let radius = min(max(call.getDouble("radius") ?? 1500, 200), 5000)
        let query = (call.getString("query") ?? "").trimmingCharacters(in: .whitespaces)
        let region = MKCoordinateRegion(center: CLLocationCoordinate2D(latitude: lat, longitude: lng),
                                        latitudinalMeters: radius * 2, longitudinalMeters: radius * 2)
        let terms = query.isEmpty ? ["pub", "bar", "cocktail bar", "wine bar"] : ["\(query) pub", "\(query) bar"]
        // Everything below runs on the main queue, so no locking is needed.
        DispatchQueue.main.async {
        var items: [MKMapItem] = []
        var failures = 0
        var remaining = terms.count
        var finished = false
        var searches: [MKLocalSearch] = []

        func finish() {
            if finished { return }
            finished = true
            searches.forEach { $0.cancel(); self.activeSearches[ObjectIdentifier($0)] = nil }
            if items.isEmpty && failures > 0 { return call.reject("Pub search failed") }
            let excluded: Set<MKPointOfInterestCategory> = [.hotel]
            var seen = Set<String>()
            var pubs: [JSObject] = []
            for item in items {
                if let cat = item.pointOfInterestCategory, excluded.contains(cat) { continue }
                let c = item.placemark.coordinate
                let name = item.name ?? "Unnamed"
                let id = Self.placeId(for: item)
                if seen.contains(id) { continue }
                seen.insert(id)
                let address = [item.placemark.subThoroughfare, item.placemark.thoroughfare, item.placemark.locality]
                    .compactMap { $0 }.joined(separator: " ")
                pubs.append(["place_id": id, "name": name, "address": address, "lat": c.latitude, "lng": c.longitude])
            }
            call.resolve(["pubs": pubs])
        }

        for term in terms {
            let req = MKLocalSearch.Request()
            req.naturalLanguageQuery = term
            req.region = region
            req.resultTypes = .pointOfInterest
            let search = MKLocalSearch(request: req)
            searches.append(search)
            self.activeSearches[ObjectIdentifier(search)] = search
            search.start { response, error in
                self.activeSearches[ObjectIdentifier(search)] = nil
                if let response = response { items.append(contentsOf: response.mapItems) } else if error != nil { failures += 1 }
                remaining -= 1
                if remaining == 0 { finish() }
            }
        }
        // Never leave the page waiting: answer with what we have after 10 s.
        DispatchQueue.main.asyncAfter(deadline: .now() + 10) { finish() }
        }
    }

    /// A stable ID for a place: name plus position rounded to ~10 m, prefixed
    /// so it never clashes with the website's Google place IDs. (Apple's own
    /// identifier exists only on iOS 18+, so devices would disagree.)
    static func placeId(for item: MKMapItem) -> String {
        let c = item.placemark.coordinate
        let name = (item.name ?? "").lowercased().filter { $0.isLetter || $0.isNumber }
        return String(format: "apple:%@@%.4f,%.4f", name, c.latitude, c.longitude)
    }

    /// Native Sign in with Apple. The page passes a random nonce; Apple gets
    /// its SHA-256 and the page later gives Supabase the raw nonce with the
    /// identity token, which proves the token was made for this sign-in.
    @objc func signInWithApple(_ call: CAPPluginCall) {
        guard let nonce = call.getString("nonce"), !nonce.isEmpty else {
            return call.reject("nonce required")
        }
        let hashed = SHA256.hash(data: Data(nonce.utf8)).map { String(format: "%02x", $0) }.joined()
        DispatchQueue.main.async {
            let request = ASAuthorizationAppleIDProvider().createRequest()
            request.requestedScopes = [.fullName, .email]
            request.nonce = hashed
            let controller = ASAuthorizationController(authorizationRequests: [request])
            controller.delegate = self
            controller.presentationContextProvider = self
            self.pendingAppleSignIn = call
            controller.performRequests()
        }
    }

    func presentationAnchor(for controller: ASAuthorizationController) -> ASPresentationAnchor {
        return bridge?.viewController?.view.window ?? ASPresentationAnchor()
    }

    func authorizationController(controller: ASAuthorizationController, didCompleteWithAuthorization authorization: ASAuthorization) {
        guard let call = pendingAppleSignIn else { return }
        pendingAppleSignIn = nil
        guard let credential = authorization.credential as? ASAuthorizationAppleIDCredential,
              let tokenData = credential.identityToken,
              let token = String(data: tokenData, encoding: .utf8) else {
            return call.reject("Apple did not return an identity token")
        }
        // Apple sends the name only on the very first sign-in.
        let name = [credential.fullName?.givenName, credential.fullName?.familyName].compactMap { $0 }.joined(separator: " ")
        call.resolve(["identityToken": token, "fullName": name])
    }

    func authorizationController(controller: ASAuthorizationController, didCompleteWithError error: Error) {
        guard let call = pendingAppleSignIn else { return }
        pendingAppleSignIn = nil
        if (error as? ASAuthorizationError)?.code == .canceled {
            call.reject("canceled", "CANCELED")
        } else {
            call.reject(error.localizedDescription)
        }
    }

    private func makeMap(in web: PassthroughWebView) -> MKMapView {
        let map = MKMapView(frame: web.bounds)
        map.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        map.delegate = self
        map.showsUserLocation = true
        map.showsCompass = false
        map.pointOfInterestFilter = .excludingAll
        web.insertSubview(map, at: 0)
        // The page stops above the home indicator; cover that strip so the
        // page's bottom sheet appears to reach the screen edge.
        let inset = web.safeAreaInsets.bottom
        let cover = UIView(frame: CGRect(x: 0, y: web.bounds.height - inset, width: web.bounds.width, height: inset))
        cover.autoresizingMask = [.flexibleWidth, .flexibleTopMargin]
        cover.backgroundColor = cream
        web.insertSubview(cover, aboveSubview: map)
        bottomCover = cover
        web.mapView = map
        self.map = map
        return map
    }

    // MARK: MKMapViewDelegate

    func mapView(_ mapView: MKMapView, viewFor annotation: MKAnnotation) -> MKAnnotationView? {
        guard let pub = annotation as? PubAnnotation else { return nil }
        let view = MKMarkerAnnotationView(annotation: pub, reuseIdentifier: "pub")
        view.titleVisibility = .adaptive
        view.displayPriority = .required
        if pub.locked {
            view.markerTintColor = .white
            view.glyphTintColor = UIColor(red: 0x7D / 255, green: 0x5A / 255, blue: 0x57 / 255, alpha: 1)
            view.glyphImage = UIImage(systemName: "lock.fill")
        } else if let label = pub.label {
            view.markerTintColor = burgundy
            view.glyphText = label
        } else {
            view.markerTintColor = UIColor(red: 0xC9 / 255, green: 0xA9 / 255, blue: 0xA2 / 255, alpha: 1)
            view.glyphImage = UIImage(systemName: "flame.fill")
        }
        return view
    }

    func mapView(_ mapView: MKMapView, didSelect view: MKAnnotationView) {
        guard let pub = view.annotation as? PubAnnotation else { return }
        mapView.deselectAnnotation(pub, animated: false)
        notifyListeners("pinTap", data: ["id": pub.id])
    }

    func mapView(_ mapView: MKMapView, regionDidChangeAnimated animated: Bool) {
        let c = mapView.centerCoordinate
        notifyListeners("regionChange", data: ["lat": c.latitude, "lng": c.longitude])
    }
}
