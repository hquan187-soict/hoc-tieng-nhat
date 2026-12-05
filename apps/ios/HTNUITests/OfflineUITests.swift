import XCTest

final class OfflineUITests: XCTestCase {
    func testBedtimeNotificationOpensReviewAndKeepsPausedSession() {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchArguments = ["--htn-uitest", UUID().uuidString]
        app.launch()
        let tabs = app.tabBars
        tabs.buttons["Học"].tap()
        app.buttons["Cài gói thử P08"].tap()
        XCTAssertTrue(app.staticTexts["Đã cài gói giả trên máy."].waitForExistence(timeout: 8))
        tabs.buttons["Ôn tập"].tap()
        app.buttons["3 phút"].tap()
        XCTAssertTrue(app.buttons["Lật thẻ"].waitForExistence(timeout: 5))
        app.buttons["Để sau"].tap()
        tabs.buttons["Cá nhân"].tap()

        let reminder = app.switches["Nhắc học và Bedtime"].switches.firstMatch
        if !reminder.isHittable { app.swipeUp() }
        let springboard = XCUIApplication(bundleIdentifier: "com.apple.springboard")
        if reminder.value as? String == "0" {
            reminder.tap()
            let allow = springboard.alerts.buttons.matching(NSPredicate(format: "label IN %@", ["Allow", "Cho phép"])).firstMatch
            if allow.waitForExistence(timeout: 3) { allow.tap() }
        }
        let preview = app.buttons["Thử thông báo Bedtime"]
        if !preview.isHittable { app.swipeUp() }
        XCTAssertTrue(preview.waitForExistence(timeout: 5))
        preview.tap()
        XCTAssertTrue(app.staticTexts["Thông báo Bedtime thử sẽ tới sau 15 giây."].waitForExistence(timeout: 5))
        XCUIDevice.shared.press(.home)

        let notification = springboard.staticTexts["Bedtime"]
        XCTAssertTrue(notification.waitForExistence(timeout: 22))
        notification.tap()
        XCTAssertTrue(app.buttons["Tiếp tục phiên"].waitForExistence(timeout: 8))
        XCTAssertTrue(tabs.buttons["Ôn tập"].isSelected)
        tabs.buttons["Cá nhân"].tap()
        if !reminder.isHittable { app.swipeUp() }
        reminder.tap()
    }

    func testOfflineQuickSessionSurvivesRelaunch() {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchArguments = ["--htn-uitest", UUID().uuidString]
        app.launch()
        let tabs = app.tabBars
        for tab in ["Hôm nay", "Học", "Ôn tập", "Cá nhân"] {
            XCTAssertTrue(tabs.buttons[tab].exists)
        }
        XCTAssertTrue(app.staticTexts["Ngoại tuyến"].exists)
        tabs.buttons["Học"].tap()
        let sample = app.buttons["Cài gói thử P08"]
        XCTAssertTrue(sample.waitForExistence(timeout: 8))
        sample.tap()
        XCTAssertTrue(app.staticTexts["Đã cài gói giả trên máy."].waitForExistence(timeout: 8))
        tabs.buttons["Ôn tập"].tap()
        for length in [1, 3, 5] {
            XCTAssertTrue(app.buttons["\(length) phút"].exists)
        }
        app.buttons["3 phút"].tap()
        XCTAssertTrue(app.buttons["Lật thẻ"].waitForExistence(timeout: 8))
        app.buttons["Lật thẻ"].tap()
        XCTAssertTrue(app.buttons["Nhớ"].waitForExistence(timeout: 5))
        app.buttons["Nhớ"].tap()
        let second = app.staticTexts.matching(NSPredicate(format: "label BEGINSWITH %@", "Thẻ 2 /")).firstMatch
        XCTAssertTrue(second.waitForExistence(timeout: 5))
        app.buttons["Lật thẻ"].tap()
        XCTAssertTrue(app.buttons["Ôn lại"].waitForExistence(timeout: 5))
        app.terminate()

        app.launch()
        XCTAssertTrue(app.buttons["Tiếp tục phiên"].waitForExistence(timeout: 8))
        app.buttons["Tiếp tục phiên"].tap()
        XCTAssertTrue(second.waitForExistence(timeout: 5))
        XCTAssertTrue(app.buttons["Ôn lại"].exists)
        app.buttons["Ôn lại"].tap()
        XCTAssertTrue(app.staticTexts.matching(NSPredicate(format: "label BEGINSWITH %@", "Thẻ 3 /")).firstMatch.waitForExistence(timeout: 5))
        app.buttons["Để sau"].tap()
        tabs.buttons["Cá nhân"].tap()
        XCTAssertTrue(app.staticTexts["2 lượt chờ đồng bộ"].exists)
        let evidence = XCTAttachment(screenshot: app.screenshot())
        evidence.name = "P08 queue after two offline ratings and relaunch"
        evidence.lifetime = .keepAlways
        add(evidence)
    }
    func testVerifiedAudioPlaybackDoesNotChangeTheQueue() {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchArguments = ["--htn-uitest", UUID().uuidString]
        app.launch()
        app.tabBars.buttons["Học"].tap()
        app.buttons["Playlist ngoại tuyến"].tap()
        app.buttons["Cài audio thử P08"].tap()
        let play = app.buttons["Phát"]
        XCTAssertTrue(play.waitForExistence(timeout: 8))
        play.tap()
        XCTAssertTrue(app.staticTexts["Đang phát ngoại tuyến"].waitForExistence(timeout: 8))
        app.buttons["Tạm dừng"].tap()
        XCTAssertTrue(app.staticTexts["Đã tạm dừng"].waitForExistence(timeout: 5))
        app.buttons["Phát tiếp"].tap()
        XCTAssertTrue(app.staticTexts["Đang phát ngoại tuyến"].waitForExistence(timeout: 5))
        app.buttons["Dừng"].tap()
        app.tabBars.buttons["Cá nhân"].tap()
        XCTAssertTrue(app.staticTexts["0 lượt chờ đồng bộ"].exists)
    }
}
