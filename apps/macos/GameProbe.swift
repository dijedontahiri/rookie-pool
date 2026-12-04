import AppKit
import WebKit

/// Optional release-bundle smoke test. Uses an ephemeral WebKit profile and the ordinary UI controls.
@MainActor final class GameProbe {
    let web: WKWebView, window: NSWindow, output: URL
    let save: Bool, reopen: Bool
    private var reachedDesktop = false
    private var foregroundRecoveries = 0
    private let webActivation = CommandLine.arguments.contains("--verify-web-activation")
    init(web: WKWebView, window: NSWindow, output: URL, save: Bool, reopen: Bool) { self.web = web; self.window = window; self.output = output; self.save = save; self.reopen = reopen }
    private func js(_ source: String) async throws -> Any? { try await web.evaluateJavaScript(source) }
    private func foregroundIfOccluded() {
        guard !window.occlusionState.contains(.visible) || !window.isOnActiveSpace else { return }
        foregroundRecoveries += 1
        NSApp.unhide(nil)
        NSApp.activate(ignoringOtherApps: true)
        window.makeKeyAndOrderFront(nil)
        window.orderFrontRegardless()
    }
    private func waitFor(_ source: String, seconds: Int = 35, visible: Bool = false) async throws {
        let deadline = Date().addingTimeInterval(Double(seconds))
        while Date() < deadline {
            if visible {
                foregroundIfOccluded()
                if try await js("document.hidden") as? Bool == true {
                    try await Task.sleep(nanoseconds: 150_000_000)
                    continue
                }
            }
            if try await js(source) as? Bool == true { return }
            try await Task.sleep(nanoseconds: 150_000_000)
        }
        throw NSError(domain: "ROOKIE probe", code: 1, userInfo: [NSLocalizedDescriptionKey:"Timed out waiting for \(source)"])
    }
    private func click(_ selector: String) async throws {
        if webActivation {
            // Exercise the installed WKWebView even when WindowServer cannot deliver mouse events.
            let activated = try await js("(()=>{const b=document.querySelector('\(selector)');if(!b||b.disabled)return false;b.click();return true})()")
            guard activated as? Bool == true else { throw NSError(domain: "ROOKIE probe", code: 4, userInfo: [NSLocalizedDescriptionKey:"Inactive web control \(selector)"]) }
            return
        }
        // During native fullscreen entry, the WebKit viewport and AppKit frame resize on different turns.
        if !window.isKeyWindow {
            NSApp.activate(ignoringOtherApps: true)
            window.makeKeyAndOrderFront(nil)
        }
        let script = "(()=>{const e=document.querySelector('\(selector)');if(!e)return null;const r=e.getBoundingClientRect(),x=r.left+r.width/2,y=r.top+r.height/2;return [x,y,innerWidth,innerHeight,e.contains(document.elementFromPoint(x,y))?1:0]})()"
        var last: NSPoint?, settled: NSPoint?, equalSamples = 0
        let deadline = Date().addingTimeInterval(8)
        while Date() < deadline {
            foregroundIfOccluded()
            if let point = try await js(script) as? [Double], point.count == 5, point[2] > 0, point[3] > 0 {
                let x = point[0] * web.bounds.width / point[2]
                let y = point[1] * web.bounds.height / point[3]
                let location = web.convert(NSPoint(x: x, y: web.isFlipped ? y : web.bounds.height-y), to: nil)
                if last == nil || point[4] == 0, let move = NSEvent.mouseEvent(with: .mouseMoved, location: location, modifierFlags: [], timestamp: ProcessInfo.processInfo.systemUptime, windowNumber: window.windowNumber, context: nil, eventNumber: 0, clickCount: 0, pressure: 0) {
                    window.sendEvent(move)
                }
                if point[4] == 1, let last, hypot(last.x-location.x, last.y-location.y) < 0.5 { equalSamples += 1 }
                else { equalSamples = 0 }
                if equalSamples >= 3 { settled = location; break }
                last = location
            } else { equalSamples = 0; last = nil }
            try await Task.sleep(nanoseconds: 100_000_000)
        }
        guard let location = settled else { throw NSError(domain: "ROOKIE probe", code: 2, userInfo: [NSLocalizedDescriptionKey:"No stable mouse target for \(selector)"]) }
        _ = try await js("window.__rookieProbeHit=null; window.__rookieNativeClick=null; window.addEventListener('click',ev=>{window.__rookieNativeClick=ev.isTrusted&&!!ev.target.closest('\(selector)')},{once:true,capture:true}); window.addEventListener('pointerdown',ev=>{window.__rookieProbeHit={matches:!!ev.target.closest('\(selector)'),x:ev.clientX,y:ev.clientY,button:ev.target.closest('button')?.getAttribute('aria-label')||ev.target.closest('button')?.textContent?.trim()||ev.target.tagName}}, {once:true,capture:true})")
        for type in [NSEvent.EventType.leftMouseDown, .leftMouseUp] {
            let event = NSEvent.mouseEvent(with: type, location: location, modifierFlags: [], timestamp: ProcessInfo.processInfo.systemUptime, windowNumber: window.windowNumber, context: nil, eventNumber: 1, clickCount: 1, pressure: type == .leftMouseDown ? 1 : 0)!
            window.sendEvent(event)
            try await Task.sleep(nanoseconds: 70_000_000)
        }
        if try await js("window.__rookieProbeHit?.matches === true || window.__rookieNativeClick === true") as? Bool != true {
            let hit = try await js("JSON.stringify({pointer:window.__rookieProbeHit,visibility:document.visibilityState})") as? String ?? ""
            throw NSError(domain: "ROOKIE probe", code: 3, userInfo: [NSLocalizedDescriptionKey:"Native mouse missed \(selector) from \(location), received \(hit)"])
        }
    }
    private func pressKey(_ code: UInt16, _ characters: String, holdMs: UInt64 = 18) async throws {
        for type in [NSEvent.EventType.keyDown, .keyUp] {
            guard let event = NSEvent.keyEvent(with: type, location: .zero, modifierFlags: [],
                timestamp: ProcessInfo.processInfo.systemUptime, windowNumber: window.windowNumber,
                context: nil, characters: characters, charactersIgnoringModifiers: characters,
                isARepeat: false, keyCode: code) else { throw CocoaError(.coderInvalidValue) }
            NSApp.sendEvent(event)
            try await Task.sleep(nanoseconds: (type == .keyDown ? holdMs : 18) * 1_000_000)
        }
    }
    private func addressFromKeyboard() async throws -> [String: Any] {
        try await waitFor("document.activeElement?.tagName === 'CANVAS'")
        try await pressKey(13, "w")
        try await pressKey(2, "d")
        try await waitFor("parseFloat(document.querySelector('.spindot').style.top)<50 && parseFloat(document.querySelector('.spindot').style.left)>50")
        try await pressKey(7, "x")
        try await waitFor("document.querySelector('.spindot').style.top==='50%' && document.querySelector('.spindot').style.left==='50%'")
        let power = "Number(document.querySelector('#power').value)"
        guard let start = try await js(power) as? Int else { throw CocoaError(.coderInvalidValue) }
        try await pressKey(126, String(UnicodeScalar(NSUpArrowFunctionKey)!), holdMs: 700)
        guard let peak = try await js(power) as? Int, peak > start + 8 else { throw CocoaError(.coderInvalidValue) }
        for _ in start..<peak { try await pressKey(125, String(UnicodeScalar(NSDownArrowFunctionKey)!)) }
        try await waitFor(power + " === " + String(start))
        try await pressKey(123, String(UnicodeScalar(NSLeftArrowFunctionKey)!))
        try await pressKey(124, String(UnicodeScalar(NSRightArrowFunctionKey)!))
        try await pressKey(49, " ")
        return ["startPower": start, "heldPower": peak, "heldMilliseconds": 700, "tipMovedAndCentred": true]
    }
    private func snapshot(_ name: String) async throws {
        let image = try await web.takeSnapshot(configuration: nil)
        if let tiff = image.tiffRepresentation, let png = NSBitmapImageRep(data: tiff)?.representation(using: .png, properties: [:]) {
            try png.write(to: output.appendingPathComponent(name))
        }
    }
    private func openArchive() async throws {
        try await waitFor("Array.from(document.querySelectorAll('button')).some(b=>b.textContent.includes('Replay room'))", seconds: 8)
        _ = try await js("Array.from(document.querySelectorAll('button')).find(b=>b.textContent.includes('Replay room')).click()")
        try await waitFor("!!document.querySelector('.archives button')", seconds: 8)
    }
    private func verifyPrivate() async {
        var receipt: [String: Any] = [:]
        let invitation = output.appendingPathComponent("qa-join.tmp")
        defer { try? FileManager.default.removeItem(at: invitation) }
        do {
            try await waitFor("!!document.querySelector('.title-actions')")
            _ = try await js("document.querySelector('.title-actions [data-cue-command=friends]').click()")
            try await waitFor("document.querySelector('button[aria-label=\"Invite a friend\"]') !== null")
            _ = try await js("document.querySelector('button[aria-label=\"Invite a friend\"]').click()")
            try await waitFor("!!document.querySelector('.room-primary')")
            let wireless = CommandLine.arguments.contains("--verify-wifi")
            if wireless {
                try await click(".wifi-share button")
                try await waitFor("!!document.querySelector('.wifi-share input')", seconds: 18)
            }
            try await click(".room-primary")
            try await waitFor("!!document.querySelector('.invite-link')", seconds: 18)
            guard let link = try await js("document.querySelector('.invite-link').value") as? String else { throw CocoaError(.fileReadCorruptFile) }
            guard FileManager.default.createFile(atPath: invitation.path, contents: link.data(using:.utf8), attributes:[.posixPermissions:0o600]) else { throw CocoaError(.fileWriteUnknown) }
            try await waitFor("!!document.querySelector('.room-primary:not(:disabled)')")
            try await click(".room-primary")
            let ownTurn = ".online-court[data-seat=A1][data-active=A1][data-phase=AIMING] button.strike:not(:disabled)"
            let rerack = ".online-court[data-seat=A1][data-active=A1] button[data-decision=RERACK_SELF_BREAK]"
            try await waitFor("!!(document.querySelector('\(ownTurn)') || document.querySelector('\(rerack)'))", seconds: 45)
            let guestOpened = try await js("!!document.querySelector('\(rerack)')") as? Bool == true
            if guestOpened {
                try await click(rerack)
                try await waitFor("!!document.querySelector('\(ownTurn)')", seconds: 12)
            }
            let previous = try await js("document.querySelector('.last-shot')?.dataset.shotId || ''") as? String ?? ""
            guard previous.allSatisfy({ $0.isASCII && ($0.isLetter || $0.isNumber || "-_".contains($0)) }) else { throw CocoaError(.fileReadCorruptFile) }
            try await click(ownTurn)
            try await waitFor("(()=>{const id=document.querySelector('.last-shot')?.dataset.shotId;return !!id && id!=='\(previous)'})()", seconds: 45)
            guard let newShot = try await js("document.querySelector('.last-shot').dataset.shotId") as? String else { throw CocoaError(.fileReadCorruptFile) }
            try newShot.write(to: output.appendingPathComponent("qa-native-stroke.tmp"), atomically: true, encoding: .utf8)
            // Keep the authority alive until Chrome receives and displays this exact settled stroke.
            let confirmed = output.appendingPathComponent("qa-guest-confirmed.tmp")
            let deadline = Date().addingTimeInterval(18)
            while !FileManager.default.fileExists(atPath: confirmed.path), Date() < deadline {
                try await Task.sleep(nanoseconds: 100_000_000)
            }
            guard FileManager.default.fileExists(atPath: confirmed.path) else { throw CocoaError(.fileReadNoSuchFile) }
            receipt = ["passed":true,"wirelessInvitation":wireless,"nativeHostCreatedRoom":true,"opponentJoinedIndependently":true,"nativeMouseStrokeSettled":true,
                       "nativeSeat":"A1","openingSeat":guestOpened ? "B1" : "A1","nativeAcceptedRerackChoice":guestOpened,
                       "independentGuestConfirmedNativeShot":true,"fullScreen":window.styleMask.contains(.fullScreen)]
        } catch {
            receipt = ["passed":false,"error":error.localizedDescription]
            // Input values hold bearer invitations. Only plain status text can enter this report.
            receipt["status"] = try? await js("document.querySelector('[role=alert]')?.textContent || document.querySelector('.recovery')?.innerText || ''")
        }
        if let bytes = try? JSONSerialization.data(withJSONObject: receipt, options: [.prettyPrinted,.sortedKeys]) { try? bytes.write(to:output.appendingPathComponent("mac-private.json")) }
        NSApp.terminate(nil)
    }
    private func enterTraining(keyboard: Bool = false) async throws {
        for command in ["training", "train-pool", "drill-opening"] {
            let selector = "[data-cue-command=" + command + "]"
            try await waitFor("!!document.querySelector('" + selector + "')")
            if keyboard {
                _ = try await js("document.querySelector('" + selector + "').focus()")
                try await waitFor("document.activeElement === document.querySelector('" + selector + "')")
                try await pressKey(36, "\r")
            } else { try await click(selector) }
        }
    }
    private func verifyPhone() async {
        let invitation = output.appendingPathComponent("phone-invite.tmp")
        var receipt: [String: Any] = [:]
        defer { try? FileManager.default.removeItem(at: invitation) }
        // On one Mac, a Simulator window can cover the game that would be on a separate TV.
        // Keep that actual host visible. The game still enforces its ordinary hidden-table pause.
        let visibleHost = Task { @MainActor in
            while !Task.isCancelled {
                if !window.occlusionState.contains(.visible) || !window.isOnActiveSpace {
                    NSApp.unhide(nil)
                    NSApp.activate(ignoringOtherApps:true)
                    window.makeKeyAndOrderFront(nil)
                    window.orderFrontRegardless()
                }
                try? await Task.sleep(nanoseconds: 350_000_000)
            }
        }
        defer { visibleHost.cancel() }
        do {
            // Set up the playable station before Xcode takes focus to launch the companion.
            try await enterTraining()
            try await waitFor("!!document.querySelector('button.strike:not(:disabled)')")
            try await click("button[aria-label=\"Pause menu\"]")
            try await click("dialog[open] .phone-entry:not(.tv-entry)")
            try await waitFor("!!document.querySelector('.pair-code')", seconds: 20)
            guard let link = try await js("document.querySelector('.phone-pair a').href") as? String,
                  FileManager.default.createFile(atPath: invitation.path, contents: link.data(using: .utf8), attributes: [.posixPermissions: 0o600]) else { throw CocoaError(.fileWriteUnknown) }
            try await waitFor("document.querySelector('.phone-pair h3')?.textContent === 'Phone connected' || !document.querySelector('.phone-pair') || !!document.querySelector('.phone-pair [role=alert]')", seconds: 179)
            guard try await js("document.querySelector('.phone-pair h3')?.textContent === 'Phone connected'") as? Bool == true else {
                throw NSError(domain:"ROOKIE probe",code:5,userInfo:[NSLocalizedDescriptionKey:"The pairing screen closed before the handset connected."])
            }
            try? FileManager.default.removeItem(at: invitation)
            NSApp.unhide(nil)
            NSApp.activate(ignoringOtherApps: true)
            window.makeKeyAndOrderFront(nil)
            // The iPhone must dismiss the pairing panel and deliver the only stroke.
            try await waitFor("Number(document.querySelector('.pot-count')?.textContent) === 1 || document.body.innerText.includes('Drill complete.')", seconds: 95)
            receipt = ["passed":true, "nativeHostPaired":true, "remoteFirstPot":true,
                       "fullScreen":window.styleMask.contains(.fullScreen)]
            // Keep the pairing alive until the handheld has received the actual settled shot choices.
            try await Task.sleep(nanoseconds: 4_000_000_000)
        } catch {
            receipt = ["passed":false, "error":error.localizedDescription]
            receipt["activeSpace"] = window.isOnActiveSpace
            receipt["occluded"] = !window.occlusionState.contains(.visible)
            receipt["screen"] = try? await js("JSON.stringify({shown:document.visibilityState,screen:document.querySelector('main')?.className,dialog:[...document.querySelectorAll('dialog[open]')].map(d=>d.getAttribute('aria-label')),strike:document.querySelector('button.strike')?.disabled,buttons:[...document.querySelectorAll('dialog[open] button')].slice(0,4).map(b=>b.getAttribute('aria-label')||b.textContent)})")
        }
        if let bytes = try? JSONSerialization.data(withJSONObject: receipt, options: [.prettyPrinted,.sortedKeys]) {
            try? bytes.write(to: output.appendingPathComponent("mac-phone.json"))
        }
        NSApp.terminate(nil)
    }
    private func visitFromMatchMenu(_ command: String) async throws {
        try await enterTraining()
        try await waitFor("!!document.querySelector('button.strike:not(:disabled)') && !document.querySelector('.venue-intro,dialog[open]')")
        try await click(#"button[aria-label="Pause menu"]"#)
        let selector = "dialog[open] [data-cue-command=" + command + "]"
        try await waitFor("!!document.querySelector('" + selector + "')")
        try await click(selector)
    }
    private func verifyTour() async {
        var report: [String: Any] = [:]
        do {
            try await visitFromMatchMenu("cup-tour")
            try await click("[data-cue-command=cup-vardar]")
            try await waitFor("!!document.querySelector('.inspect-action')")
            try await click(".inspect-action")
            try await waitFor("!!document.querySelector('.trophy-view canvas[data-ready=ready]') && Number(document.querySelector('.trophy-view canvas').dataset.frames)>0")
            report["studioBackend"] = try await js("document.querySelector('.trophy-view canvas').dataset.backend")
            try await click(".circuit-back")
            try await waitFor("!!document.querySelector('[data-cue-command=enter-solo-cup]')")
            try await click("[data-cue-command=enter-solo-cup]")
            for station in 1...3 {
                try await waitFor("!!document.querySelector('button.strike:not(:disabled)') && !document.querySelector('.venue-intro,dialog[open]')")
                try await click("button.strike")
                try await waitFor("!!document.querySelector('dialog.cup-result[open]')")
                if station < 3 {
                    try await waitFor("document.querySelector('[data-cue-command=cup-advance]')?.textContent.includes('Next station')")
                    try await click("[data-cue-command=cup-advance]")
                }
            }
            try await waitFor("document.querySelector('.award-film video')?.ended || matchMedia('(prefers-reduced-motion: reduce)').matches")
            report["awardFilm"] = try await js("document.querySelector('.award-film video')?.dataset.motion")
            report["award"] = try await js("document.querySelector('.result-description').textContent")
            report["creditsEarned"] = try await js("document.querySelector('.award-credit').textContent.trim()")
            try await snapshot("cup-award.png")
            try await click("[data-cue-command=cup-advance]")
            try await waitFor("document.querySelector('.cabinet-heading p')?.textContent==='1 of 3 cups collected'")
            report["release"] = try await js("document.querySelector('meta[name=rookie-build]').content")
            report["fullScreen"] = window.styleMask.contains(.fullScreen)
            report["externalRequests"] = try await js("performance.getEntriesByType('resource').filter(e=>/^https?:/.test(e.name)&&new URL(e.name).origin!==location.origin).length")
            report["passed"] = true
        } catch {
            report["passed"] = false
            report["error"] = error.localizedDescription
            report["screen"] = try? await js("document.body.innerText.slice(0,1500)")
            try? await snapshot("cup-failure.png")
        }
        if let bytes = try? JSONSerialization.data(withJSONObject: report, options: [.prettyPrinted,.sortedKeys]) {
            try? bytes.write(to: output.appendingPathComponent("mac-cup.json"))
        }
        NSApp.terminate(nil)
    }
    private func waitForEquipmentPaint(_ subject: String, after previous: Int) async throws {
        try await waitFor("document.querySelector('.equipment-canvas')?.dataset.subject === '\(subject)' && Number(document.querySelector('.equipment-canvas').dataset.frames) > \(previous)")
        // AppKit snapshots the composited WebKit surface. Give Metal's submitted frame time to reach it.
        _ = try await js("window.__equipmentPainted = false; requestAnimationFrame(()=>requestAnimationFrame(()=>{window.__equipmentPainted=true})); true")
        try await waitFor("window.__equipmentPainted === true")
        try await Task.sleep(nanoseconds: 300_000_000)
    }

    private func captureEquipment(_ name: String) async throws {
        let bounds = try await js("(()=>{const r=document.querySelector('.equipment-canvas').getBoundingClientRect();return [r.left,r.top,r.width,r.height,innerWidth,innerHeight]})()")
        if let bounds, let bytes = try? JSONSerialization.data(withJSONObject: bounds) {
            try bytes.write(to: output.appendingPathComponent(name+"-bounds.json"))
        }
        try await snapshot(name+".png")
    }

    private func verifyEquipment() async {
        try? FileManager.default.createDirectory(at: output, withIntermediateDirectories: true)
        var report: [String: Any] = [:]
        do {
            try await visitFromMatchMenu("equipment-shop")
            try await waitFor("document.querySelector('.equipment-canvas')?.dataset.ready === 'ready'")
            try await click("[data-cue-command=bench-pool]")
            try await click("[data-cue-command=shelf-meridian]")
            let beforeTip = try await js("Number(document.querySelector('.equipment-canvas').dataset.frames)") as? Int ?? -1
            try await click("[data-cue-command=inspect-tip]")
            try await waitForEquipmentPaint("pool/meridian/Tip", after: beforeTip)
            report["studioBackend"] = try await js("document.querySelector('.equipment-canvas').dataset.graphics")
            try await captureEquipment("mac-cue-detail")
            try await click("[data-cue-command=collection-tools]")
            let beforeSwan = try await js("Number(document.querySelector('.equipment-canvas').dataset.frames)") as? Int ?? -1
            try await click("[data-cue-command=shelf-swan]")
            try await waitForEquipmentPaint("swan", after: beforeSwan)
            try await captureEquipment("mac-rest-head")
            let start = try await js("document.querySelector('.equipment-canvas').dataset.frames") as? String
            try await Task.sleep(nanoseconds: 1_000_000_000)
            let end = try await js("document.querySelector('.equipment-canvas').dataset.frames") as? String
            report["idleFrames"] = (Int(end ?? "") ?? -1) - (Int(start ?? "") ?? 0)
            try await click(".circuit-back")
            try await waitFor("!document.querySelector('dialog[open]')")
            report["release"] = try await js("document.querySelector('meta[name=rookie-build]').content")
            report["passed"] = start != nil && end == start
        } catch {
            report["passed"] = false
            report["error"] = error.localizedDescription
            report["screen"] = try? await js("document.body.innerText.slice(0,1200)")
            try? await snapshot("mac-equipment-failure.png")
        }
        if let bytes = try? JSONSerialization.data(withJSONObject: report, options: [.prettyPrinted,.sortedKeys]) {
            try? bytes.write(to: output.appendingPathComponent("mac-equipment.json"))
        }
        NSApp.terminate(nil)
    }
    private func verifyDisplaySwitch() async {
        var report: [String: Any] = [:]
        do {
            guard let origin = window.screen, let second = NSScreen.screens.first(where: { $0.displayNumber != origin.displayNumber }) else {
                throw NSError(domain: "ROOKIE display", code: 1, userInfo: [NSLocalizedDescriptionKey: "Two connected displays are required to check a fullscreen move."])
            }
            try await waitFor("!!document.querySelector('.title-screen .tv-entry')")
            _ = try await js("document.querySelector('.title-screen .tv-entry').click()")
            let choose = "Array.from(document.querySelectorAll('.tv-options button')).find(b=>b.textContent.trim()==='Choose Mac display')"
            try await waitFor("Boolean(\(choose))")
            report["origin"] = origin.localizedName
            var visited: [String] = []
            func controls(in view: NSView) -> [NSView] { [view] + view.subviews.flatMap { controls(in: $0) } }
            for screen in [second, origin] {
                _ = try await js("(\(choose)).click()")
                var selected = false
                let deadline = Date().addingTimeInterval(12)
                while !selected && Date() < deadline {
                    if let sheet = window.attachedSheet, let root = sheet.contentView {
                        let views = controls(in: root)
                        if let picker = views.compactMap({ $0 as? NSPopUpButton }).first,
                           picker.itemTitles.contains(screen.localizedName),
                           let confirm = views.compactMap({ $0 as? NSButton }).first(where: { $0.title == "Use display" }) {
                            picker.selectItem(withTitle: screen.localizedName)
                            confirm.performClick(nil)
                            selected = true
                        }
                    }
                    try await Task.sleep(nanoseconds: 100_000_000)
                }
                let arrival = Date().addingTimeInterval(12)
                while Date() < arrival && (window.screen?.displayNumber != screen.displayNumber || !window.styleMask.contains(.fullScreen) || window.attachedSheet != nil) {
                    try await Task.sleep(nanoseconds: 100_000_000)
                }
                guard selected, window.screen?.displayNumber == screen.displayNumber, window.styleMask.contains(.fullScreen), window.attachedSheet == nil else {
                    report["selectedInNativeSheet"] = selected
                    report["actualDisplay"] = window.screen?.localizedName ?? "unknown"
                    report["fullscreen"] = window.styleMask.contains(.fullScreen)
                    report["sheetOpen"] = window.attachedSheet != nil
                    if let root = window.attachedSheet?.contentView { report["sheetButtons"] = controls(in: root).compactMap { ($0 as? NSButton)?.title } }
                    throw NSError(domain: "ROOKIE display", code: 2, userInfo: [NSLocalizedDescriptionKey: "The game did not reach fullscreen on \(screen.localizedName)."])
                }
                try await waitFor("Boolean(\(choose))")
                visited.append(screen.localizedName)
                report["fullscreenDisplaysInOrder"] = visited
            }
            report["release"] = try await js("document.querySelector('meta[name=rookie-build]').content")
            report["passed"] = true
        } catch { report["passed"] = false; report["error"] = error.localizedDescription }
        if let bytes = try? JSONSerialization.data(withJSONObject: report, options: [.prettyPrinted, .sortedKeys]) {
            try? bytes.write(to: output.appendingPathComponent("mac-displays.json"))
        }
        NSApp.terminate(nil)
    }
    private func prepareWindowForDock() async throws {
        guard window.styleMask.contains(.fullScreen) else { return }
        let observer = NotificationCenter.default.addObserver(forName: NSWindow.didExitFullScreenNotification, object: window, queue: .main) { [weak self] _ in
            Task { @MainActor in self?.reachedDesktop = true }
        }
        defer { NotificationCenter.default.removeObserver(observer) }
        window.toggleFullScreen(nil)
        let deadline = Date().addingTimeInterval(8)
        while !reachedDesktop && Date() < deadline { try await Task.sleep(nanoseconds: 100_000_000) }
        guard reachedDesktop else { throw CocoaError(.featureUnsupported) }
        window.makeKeyAndOrderFront(nil)
        window.makeFirstResponder(web)
        try await waitFor("!document.hidden && document.hasFocus()")
    }
    private func restorePracticeAfterBackground() async throws -> [String: Any] {
        // Minimise the actual window. Losing keyboard focus on the second monitor still leaves it visible.
        let wasLoading = try await js("!!document.querySelector('.boot-screen,.venue-intro')") as? Bool ?? false
        window.miniaturize(nil)
        let deadline = Date().addingTimeInterval(8)
        while !window.isMiniaturized && Date() < deadline { try await Task.sleep(nanoseconds: 100_000_000) }
        guard window.isMiniaturized else { throw CocoaError(.featureUnsupported) }
        try await waitFor("!!document.querySelector('dialog[open] [data-cue-command=resume-play]') && !document.querySelector('button.strike:enabled')", seconds: 12)
        let hidden = try await js("document.hidden") as? Bool ?? false
        try await Task.sleep(nanoseconds: 800_000_000)
        window.deminiaturize(nil)
        NSApp.activate(ignoringOtherApps: true)
        window.makeKeyAndOrderFront(nil)
        try await click("[data-cue-command=resume-play]")
        try await waitFor("!document.hidden && !!document.querySelector('button.strike:enabled')", seconds: 20)
        return ["entryInProgress":wasLoading,"pausedWhileMinimized":true,"documentHidden":hidden,"readyAfterResume":true,"visibilityEvents":try await js("window.__rookieProbeGraphics.filter(e=>e[1]==='visibility').map(e=>e[2])") as? [String] ?? []]
    }
    private func coverPracticeDuringEntry() async throws -> [String: Any] {
        guard let screen = window.screen else { throw CocoaError(.featureUnsupported) }
        let cover = NSWindow(contentRect: screen.frame, styleMask: .borderless, backing: .buffered, defer: false)
        cover.isReleasedWhenClosed = false
        cover.isOpaque = true
        cover.backgroundColor = .black
        cover.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary]
        cover.level = .floating
        cover.orderFrontRegardless()
        defer { cover.orderOut(nil) }
        try await waitFor("document.hidden && !document.querySelector('button.strike:enabled')", seconds: 10)
        let occluded = !window.occlusionState.contains(.visible)
        // Keep it covered beyond the wait that originally expired while WebKit was hidden.
        let started = ProcessInfo.processInfo.systemUptime
        try await Task.sleep(nanoseconds: 36_000_000_000)
        try await waitFor("document.hidden && !document.querySelector('button.strike:enabled') && window.__rookieProbeStrokes.length===0")
        let held = ProcessInfo.processInfo.systemUptime - started
        try await snapshot("mac-covered.png")
        cover.orderOut(nil)
        try await waitFor("!!document.querySelector('button.strike:enabled')", seconds: 20, visible: true)
        return ["appKitOccluded":occluded,"webKitHidden":true,"coveredSeconds":held,"strokesWhileCovered":0,"readyAfterUncover":true]
    }
    func verify() async {
        try? FileManager.default.createDirectory(at: output, withIntermediateDirectories: true)
        do {
            _ = try await js("""
                window.__rookieProbeGraphics = [];
                const report = (kind,detail) => {
                    const events = window.__rookieProbeGraphics;
                    events.push([Math.round(performance.now()),kind,String(detail).slice(0,1200)]);
                    if (events.length > 30) events.shift();
                };
                window.addEventListener('error', e => report('error',e.message || e.target?.src), true);
                window.addEventListener('unhandledrejection', e => report('rejection',e.reason));
                document.addEventListener('visibilitychange', () => report('visibility',document.visibilityState));
                report('visibility',document.visibilityState);
                true;
                """)
            try await waitFor("!!document.querySelector('#enter-rookie:enabled, .title-screen, .online-court')", visible: true)
            if try await js("!!document.querySelector('#enter-rookie:enabled')") as? Bool == true {
                try await click("#enter-rookie")
                try await waitFor("!document.querySelector('#arrival')")
            }
        } catch {
            let problem = ["passed":false, "error":error.localizedDescription] as [String:Any]
            if let data = try? JSONSerialization.data(withJSONObject: problem) {
                try? data.write(to: output.appendingPathComponent("entry-failure.json"))
            }
            NSApp.terminate(nil)
            return
        }
        if CommandLine.arguments.contains("--verify-display") { await verifyDisplaySwitch(); return }
        if CommandLine.arguments.contains("--verify-equipment") { await verifyEquipment(); return }
        if CommandLine.arguments.contains("--verify-tour") { await verifyTour(); return }
        if CommandLine.arguments.contains("--verify-phone") { await verifyPhone(); return }
        if CommandLine.arguments.contains("--verify-private") { await verifyPrivate(); return }
        try? FileManager.default.createDirectory(at: output, withIntermediateDirectories: true)
        let keyboard = CommandLine.arguments.contains("--verify-keyboard")
        var report: [String: Any] = [:]
        do {
            // The first WK snapshot/input must use the final AppKit fullscreen coordinates.
            let screenDeadline=Date().addingTimeInterval(8)
            while !window.styleMask.contains(.fullScreen) && Date()<screenDeadline {
                try await Task.sleep(nanoseconds:100_000_000)
            }
            try await waitFor("!!document.querySelector('.title-screen button.entry, button.strike:not(:disabled)')")
            _ = try await js("""
                window.__rookieProbeInputs = []; window.__rookieProbeStrokes = [];
                for (const type of ['pointerdown','pointerup','pointercancel','click','keydown','keyup']) {
                    document.addEventListener(type, e => {
                        const button=e.target.closest('button');
                        window.__rookieProbeInputs.push([type,Math.round(e.timeStamp),e.clientX,e.clientY,button?.getAttribute('aria-label')||button?.textContent.trim()||e.target.tagName,e.isTrusted,e.detail||0,e.key||'']);
                    },true);
                }
                const post = Worker.prototype.postMessage;
                Worker.prototype.postMessage=function(m,...args){
                    if(m?.balls && m?.shot) window.__rookieProbeStrokes.push(m.shot);
                    return post.call(this,m,...args);
                };
                true;
                """)
            if try await js("!!document.querySelector('.title-screen button.entry')") as? Bool == true {
                if CommandLine.arguments.contains("--verify-background") { try await prepareWindowForDock() }
                try await snapshot("mac-title.png")
                // Navigate menus by AppKit keyboard. The shot below still uses the selected input.
                try await enterTraining(keyboard: !webActivation)
                try await waitFor("!document.querySelector('.title-screen')", seconds: 8)
                report["enteredFromTitle"] = true
            }
            if CommandLine.arguments.contains("--verify-background") { report["background"] = try await restorePracticeAfterBackground() }
            if CommandLine.arguments.contains("--verify-occlusion") { report["occlusion"] = try await coverPracticeDuringEntry() }
            try await waitFor("!!document.querySelector('button.strike:not(:disabled)')", visible: true)
            report["fullScreen"] = window.styleMask.contains(.fullScreen)
            report["hostCameraAPI"] = try await js("window.isSecureContext && typeof navigator.mediaDevices?.getUserMedia === 'function'")
            report["nativeOffline"] = try await js("Boolean(window.__ROOKIE_NATIVE_OFFLINE__)")
            report["userAgent"] = try await js("navigator.userAgent")
            report["origin"] = try await js("location.origin")
            report["canvas"] = try await js("[document.querySelector('canvas').width,document.querySelector('canvas').height]")
            try await snapshot("mac-opening.png")
            if reopen {
                NSApp.mainMenu?.items.last?.submenu?.performActionForItem(at: 0)
                try await openArchive()
                _ = try await js("document.querySelector('.archives button').click()")
                try await waitFor("!!document.querySelector('.replay-bar')",seconds: 8)
                try await waitFor("Number(document.querySelector('.replay-bar input')?.value)>0.1", seconds: 8)
                report["replayedAfterRestart"] = true
            } else {
            if keyboard { report["keyboard"] = try await addressFromKeyboard() }
            else { try await click("button.strike") }
            try await waitFor("Number(document.querySelector('.pot-count')?.textContent) === 1 || document.body.innerText.includes('Drill complete.')")
            report["firstPot"] = true
            report["strokes"] = try await js("window.__rookieProbeStrokes")
            report["strikeUsedNativeMouse"] = !keyboard && !webActivation
            report["inputMethod"] = webActivation ? "WKWebView element activation" : (keyboard ? "AppKit keyboard" : "AppKit mouse")
            if keyboard { try await pressKey(53, "\u{1B}") }
            else { NSApp.mainMenu?.items.last?.submenu?.performActionForItem(at: 0) }
            try await waitFor("Array.from(document.querySelectorAll('button')).some(b=>b.textContent.includes('Resume play'))",seconds: 5)
            report["pauseMenu"] = true
            if save { try await openArchive(); report["archiveSaved"] = true }
            else { _ = try await js("Array.from(document.querySelectorAll('button')).find(b=>b.textContent.includes('Resume play')).click()") }
            }
            report["assets"] = try await js("performance.getEntriesByType('resource').filter(e=>!e.name.startsWith(location.origin+'/')&&!e.name.startsWith('blob:')&&!e.name.startsWith('data:')).map(e=>e.name)")
            try await snapshot("mac-settled.png")
            report["foregroundRecoveries"] = foregroundRecoveries
            report["passed"] = true
        } catch {
            report["passed"] = false; report["error"] = error.localizedDescription
            report["screen"] = try? await js("document.body.innerText.slice(0,3000)")
            report["window"] = ["visible":window.isVisible, "frontmost":NSApp.isActive, "key":window.isKeyWindow, "activeSpace":window.isOnActiveSpace,"occluded":!window.occlusionState.contains(.visible)]
            report["presentation"] = try? await js("({visibility:document.visibilityState,focus:document.hasFocus(),game:document.querySelector('main.game')?.className??'',canvas:{...document.querySelector('.world canvas')?.dataset},strike:document.querySelector('button.strike')?.outerHTML??'',status:document.querySelector('.boot-status,.recovery,.venue-intro')?.innerText??'',errors:window.__rookieProbeGraphics??[]})")
            // Read the local practice owner only on a failed QA run, without publishing it on window.
            report["table"] = try? await js("""
                (()=>{const game=document.querySelector('main.game');if(!game)return null;
                const key=Object.keys(game).find(k=>k.startsWith('__reactFiber$'));
                for(let fiber=game[key];fiber;fiber=fiber.return)for(let hook=fiber.memoizedState;hook;hook=hook.next){
                    const session=hook.memoizedState;
                    if(typeof session?.get!=='function'||!(session.pausedBy instanceof Set))continue;
                    const state=session.get(), view=session.view?.diagnostics();
                    return {phase:state.phase,pausedBy:[...session.pausedBy],sport:state.sport,canAim:session.canAim(),
                        contextLost:state.contextLost,frames:view?.frames??0,camera:view?.camera??null};
                }return null})()
                """)
            report["input"] = try? await js("({events:window.__rookieProbeInputs??[],strokes:window.__rookieProbeStrokes??[],power:document.querySelector('#power')?.value??null,shots:document.querySelector('.shot-count')?.textContent??null,result:document.querySelector('.shot-feedback')?.textContent??null})")
            try? await snapshot("mac-failure.png")
        }
        if let data = try? JSONSerialization.data(withJSONObject: report, options: [.prettyPrinted,.sortedKeys]) { try? data.write(to: output.appendingPathComponent("mac-smoke.json")) }
        NSApp.terminate(nil)
    }
}
