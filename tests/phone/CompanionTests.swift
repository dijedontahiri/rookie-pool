import XCTest

final class CompanionTests: XCTestCase {
  private func connect() throws -> XCUIApplication {
    continueAfterFailure = false
    let env = ProcessInfo.processInfo.environment
    guard let invite = env["ROOKIE_TEST_INVITE"], let base = URL(string: invite) else {
      throw XCTSkip("Run with an open desktop Phone cue invitation.")
    }
    var route = URLComponents()
    route.scheme = "rookiecue"
    route.host = "pair"
    route.queryItems = [URLQueryItem(name: "code", value: base.absoluteString)]
    let app = XCUIApplication()
    app.launch()
    XCTAssertTrue(app.buttons["Scan table code"].waitForExistence(timeout: 10))
    if #available(iOS 16.4, *) {
      app.open(try XCTUnwrap(route.url))
    } else {
      throw XCTSkip("Opening an invitation from UI automation needs iOS 16.4 or later.")
    }
    let springboard = XCUIApplication(bundleIdentifier: "com.apple.springboard")
    let allow = springboard.alerts.buttons["Allow"]
    if allow.waitForExistence(timeout: 3) { allow.tap() }
    let backToGame = app.webViews.buttons["Return to game"]
    XCTAssertTrue(backToGame.waitForExistence(timeout: 20))
    backToGame.tap()
    let resume = app.webViews.buttons["Resume play"]
    if resume.waitForExistence(timeout: 2) { resume.tap() }
    return app
  }

  func testLiveTableDecision() throws {
    guard let duty = ProcessInfo.processInfo.environment["ROOKIE_TEST_DUTY"] else {
      throw XCTSkip("Run with a staged remote match decision.")
    }
    let app = try connect()
    let web = app.webViews
    let buttons = web.buttons
    let shoot = buttons.matching(NSPredicate(format: "label BEGINSWITH %@", "Shoot")).firstMatch
    func capture() {
      let image = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
      image.name = "phone-decision-" + duty
      image.lifetime = .keepAlways
      add(image)
    }
    if duty == "colour" {
      let nominate = buttons["Nominate colour"]
      XCTAssertTrue(nominate.waitForExistence(timeout: 12))
      if shoot.exists { XCTAssertFalse(shoot.isEnabled) }
      nominate.tap()
      let blue = buttons["Blue"]
      let next = buttons["Next"]
      XCTAssertTrue(next.waitForExistence(timeout: 6))
      for _ in 0..<6 {
        if blue.exists { break }
        next.tap()
      }
      XCTAssertTrue(blue.waitForExistence(timeout: 4))
      blue.tap()
      let named = web.staticTexts.matching(NSPredicate(format: "label CONTAINS %@ AND label CONTAINS %@", "Snooker","Blue")).firstMatch
      XCTAssertTrue(named.waitForExistence(timeout: 6))
      XCTAssertTrue(shoot.isEnabled)
      capture()
      shoot.tap()
    } else {
      XCTAssertEqual(duty, "D")
      let d = web.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", "Inside the D")).firstMatch
      XCTAssertTrue(d.waitForExistence(timeout: 10))
      let place = buttons["Place white"]
      let cancel = buttons["Cancel placement"]
      XCTAssertTrue(cancel.waitForExistence(timeout: 5))
      cancel.tap()
      XCTAssertTrue(place.waitForExistence(timeout: 5))
      place.tap()
      let right = buttons["Right"]
      XCTAssertTrue(right.waitForExistence(timeout: 5))
      right.tap()
      capture()
      buttons["Place here"].tap()
      let ready = web.staticTexts.matching(NSPredicate(format: "label CONTAINS[c] %@", "Free ball available")).firstMatch
      XCTAssertTrue(ready.waitForExistence(timeout: 8))
    }
    buttons["Options"].tap()
    buttons["Disconnect"].tap()
    XCTAssertTrue(web.staticTexts["Disconnected"].waitForExistence(timeout: 5))
  }

  func testPinnedTableAndStroke() throws {
    let app = try connect()
    let springboard = XCUIApplication(bundleIdentifier: "com.apple.springboard")
    let shoot = app.webViews.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", "Shoot"))
      .firstMatch
    XCTAssertTrue(shoot.waitForExistence(timeout: 18))
    let ready = XCTNSPredicateExpectation(
      predicate: NSPredicate(format: "enabled == YES"), object: shoot)
    XCTAssertEqual(XCTWaiter.wait(for: [ready], timeout: 25), .completed)
    let edition = app.webViews.descendants(matching: .any)
      .matching(NSPredicate(format: "label == %@", "ROOKIE27")).firstMatch
    XCTAssertTrue(edition.waitForExistence(timeout: 5))
    let artwork = edition.frame.intersection(app.frame)
    XCTAssertGreaterThan(artwork.width, 60)
    XCTAssertGreaterThan(artwork.height, 8)
    let controller = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
    controller.name = "ROOKIE27-paired-controller"
    controller.lifetime = .keepAlways
    add(controller)
    let left = app.webViews.buttons["Nudge aim left"]
    let right = app.webViews.buttons["Nudge aim right"]
    XCTAssertTrue(left.waitForExistence(timeout: 5))
    left.tap()
    right.tap()
    // A simulator may have no capture hardware. It must still reach WebKit's media API.
    app.webViews.descendants(matching: .any).matching(NSPredicate(format: "label == %@", "Camera"))
      .firstMatch.tap()
    for alert in [springboard.alerts.firstMatch, app.alerts.firstMatch] {
      if alert.waitForExistence(timeout: 1) {
        let deny = alert.buttons.matching(
          NSPredicate(format: "label CONTAINS[c] %@ OR label CONTAINS[c] %@", "Don", "Deny")
        ).firstMatch
        if deny.exists { deny.tap() }
      }
    }
    let mediaReached = app.webViews.staticTexts.matching(
      NSPredicate(
        format: "label CONTAINS[c] %@ OR label CONTAINS[c] %@ OR label CONTAINS[c] %@",
        "could not start the rear camera", "permission was denied", "point at the square"
      )
    ).firstMatch
    XCTAssertTrue(mediaReached.waitForExistence(timeout: 10))
    app.webViews.descendants(matching: .any).matching(NSPredicate(format: "label == %@", "Touch"))
      .firstMatch.tap()
    shoot.tap()
    let retry = app.webViews.buttons.matching(NSPredicate(format: "label CONTAINS[c] %@", "retry"))
      .firstMatch
    let actions = app.webViews.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", "Table actions")).firstMatch
    if !retry.exists && actions.waitForExistence(timeout: 6) { actions.tap() }
    XCTAssertTrue(retry.waitForExistence(timeout: 20))
    app.webViews.buttons["Options"].tap()
    app.webViews.buttons["Disconnect"].tap()
    XCTAssertTrue(app.webViews.staticTexts["Disconnected"].waitForExistence(timeout: 5))
  }
}
