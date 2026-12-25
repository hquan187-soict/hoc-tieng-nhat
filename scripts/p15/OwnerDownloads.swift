import XCTest

final class OwnerDownloads: XCTestCase {
    @MainActor
    func testOwnerDownloads() {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchArguments = ["--htn-uitest", UUID().uuidString, "--htn-uitest-loopback"]
        app.launch()
        defer { app.terminate() }
        func tap(_ element: XCUIElement) {
            XCTAssertTrue(element.waitForExistence(timeout: 15))
            if !element.isHittable { app.swipeUp() }
            element.tap()
        }
        tap(app.tabBars.buttons["Tôi"])
        tap(app.buttons["Tải bản học liệu mới nhất"])
        XCTAssertTrue(app.staticTexts["Đăng nhập để tải học liệu."].waitForExistence(timeout: 6))
        tap(app.tabBars.buttons["Tôi"])
        let email = app.textFields["Email"]
        tap(email)
        email.typeText("owner@example.invalid")
        let field = app.secureTextFields.firstMatch
        tap(field)
        field.typeText("fixtureonly")
        tap(app.buttons["Đăng nhập"])
        XCTAssertTrue(app.staticTexts["Đã đăng nhập."].waitForExistence(timeout: 12))
        tap(app.tabBars.buttons["Tôi"])
        tap(app.buttons["Tải bản học liệu mới nhất"])
        XCTAssertTrue(app.staticTexts["Đã xác minh gói và lưu trên iPhone."].waitForExistence(timeout: 12))
        tap(app.tabBars.buttons["Ôn tập"])
        tap(app.buttons["Luyện thêm"])
        tap(app.buttons["Playlist ngoại tuyến"])
        tap(app.buttons["Tải playlist"])
        XCTAssertTrue(app.staticTexts["Đã lưu playlist trên iPhone."].waitForExistence(timeout: 15))
        XCTAssertTrue(app.staticTexts["Đã xác minh checksum. Hai đoạn âm là dữ liệu thử nghiệm."].exists)
    }
}
