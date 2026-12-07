import XCTest

final class OfflineUITests: XCTestCase {
    func testJapanesePreviewTogglesReadingAndMeaningAtLargeTextSize() {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchArguments = ["--htn-uitest", UUID().uuidString,
                               "-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityXXXL"]
        app.launch()
        app.tabBars.buttons["Cá nhân"].tap()
        let preview = app.buttons["Mẫu giao diện"]
        for _ in 0..<5 where !preview.isHittable { app.swipeUp() }
        XCTAssertTrue(preview.isHittable)
        preview.tap()
        let spoken = app.staticTexts["きょうはにほんごをべんきょうします。がっこうでかんじを読みます。"]
        XCTAssertTrue(spoken.waitForExistence(timeout: 6))
        let furigana = app.switches["Hiện furigana"].switches.firstMatch
        furigana.tap()
        XCTAssertTrue(app.staticTexts["今日は日本語を勉強します。学校で漢字を読みます。"].exists)
        let flip = app.buttons["Xem nghĩa tiếng Việt"]
        if !flip.isHittable { app.swipeUp() }
        flip.tap()
        let meaning = app.staticTexts["Hôm nay tôi học tiếng Nhật. Tôi đọc chữ Hán ở trường."]
        XCTAssertTrue(meaning.waitForExistence(timeout: 6))
        if !meaning.isHittable { app.swipeDown() }
        XCTAssertTrue(meaning.isHittable)
        let evidence = XCTAttachment(screenshot: app.screenshot())
        evidence.name = "P09 iOS large text and Vietnamese meaning"
        evidence.lifetime = .keepAlways
        add(evidence)
    }

    func testJapaneseKeyboardComposition() {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchArguments = ["--htn-uitest", UUID().uuidString]
        app.launch()
        app.tabBars.buttons["Học"].tap()
        app.buttons["Cài gói thử P08"].tap()
        XCTAssertTrue(app.staticTexts["Đã cài gói giả trên máy."].waitForExistence(timeout: 8))
        let practice = app.buttons["Bắt đầu luyện"]
        if !practice.isHittable { app.swipeUp() }
        XCTAssertTrue(practice.waitForExistence(timeout: 5))
        practice.tap()
        let field = app.textFields["Câu trả lời tiếng Nhật"]
        XCTAssertTrue(field.waitForExistence(timeout: 5))
        field.tap()
        let keyboard = app.keyboards.firstMatch
        let key = keyboard.keys["k"].firstMatch
        XCTAssertTrue(key.waitForExistence(timeout: 5) && key.isHittable, keyboard.debugDescription)
        for letter in "kakuuneko" { keyboard.keys[String(letter)].firstMatch.tap() }
        XCTAssertEqual(field.value as? String, "かくうねこ")
        XCTAssertFalse(app.staticTexts["Đúng độc lập"].exists)

        let confirm = keyboard.descendants(matching: .any).matching(NSPredicate(
            format: "label IN[c] %@ OR identifier IN[c] %@", ["確定", "confirm", "go", "開く", "return"], ["Go", "Return"]
        )).firstMatch
        XCTAssertTrue(confirm.exists, keyboard.debugDescription)
        confirm.tap()
        XCTAssertEqual(field.value as? String, "かくうねこ")
        XCTAssertFalse(app.staticTexts["Đúng độc lập"].exists)
        app.buttons["Nộp"].tap()
        XCTAssertTrue(app.staticTexts["Đúng độc lập"].waitForExistence(timeout: 6))
        app.tabBars.buttons["Cá nhân"].tap()
        XCTAssertTrue(app.staticTexts["1 lượt chờ đồng bộ"].waitForExistence(timeout: 5))
    }

    func testExerciseRomajiHintsAndNearAnswer() {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchArguments = ["--htn-uitest", UUID().uuidString]
        app.launch()
        app.tabBars.buttons["Học"].tap()
        let sample = app.buttons["Cài gói thử P08"]
        XCTAssertTrue(sample.waitForExistence(timeout: 8))
        sample.tap()
        XCTAssertTrue(app.staticTexts["Đã cài gói giả trên máy."].waitForExistence(timeout: 8))

        func start(_ title: String) {
            let button = app.buttons[title]
            if !button.isHittable { app.swipeUp() }
            XCTAssertTrue(button.waitForExistence(timeout: 8))
            button.tap()
            XCTAssertTrue(app.textFields["Câu trả lời tiếng Nhật"].waitForExistence(timeout: 5))
        }
        func submitRomaji(_ text: String) {
            app.switches["Đổi romaji sang kana"].switches.firstMatch.tap()
            let field = app.textFields["Câu trả lời tiếng Nhật"]
            field.tap()
            field.typeText(text)
            field.typeText("\n")
        }
        start("Bắt đầu luyện")
        submitRomaji("kakuuneko")
        XCTAssertTrue(app.staticTexts["Đúng độc lập"].waitForExistence(timeout: 6))
        app.tabBars.buttons["Cá nhân"].tap()
        XCTAssertTrue(app.staticTexts["1 lượt chờ đồng bộ"].waitForExistence(timeout: 5))
        app.tabBars.buttons["Học"].tap()
        app.navigationBars.buttons.element(boundBy: 0).tap()

        start("Bắt đầu luyện")
        app.buttons["Mở gợi ý"].tap()
        submitRomaji("kakuuneko")
        XCTAssertTrue(app.staticTexts["Có trợ giúp"].waitForExistence(timeout: 6))
        app.navigationBars.buttons.element(boundBy: 0).tap()

        start("Bắt đầu luyện")
        submitRomaji("kakuneko")
        XCTAssertTrue(app.buttons["Giữ biến thể, chưa chấm"].waitForExistence(timeout: 6))
        app.buttons["Giữ biến thể, chưa chấm"].tap()
        XCTAssertTrue(app.staticTexts["Chưa chấm"].waitForExistence(timeout: 6))
        app.navigationBars.buttons.element(boundBy: 0).tap()

        start("Làm đề luyện")
        XCTAssertFalse(app.buttons["Mở gợi ý"].exists)
        submitRomaji("kakuneko")
        XCTAssertTrue(app.staticTexts.matching(NSPredicate(format: "label BEGINSWITH %@", "Câu 2 /")).firstMatch
            .waitForExistence(timeout: 6))
        XCTAssertFalse(app.buttons["Giữ biến thể, chưa chấm"].exists)
        app.tabBars.buttons["Cá nhân"].tap()
        XCTAssertTrue(app.staticTexts["4 lượt chờ đồng bộ"].waitForExistence(timeout: 5))
    }

    func testInvalidatedExamScoreAfterSync() {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchArguments = ["--htn-uitest", UUID().uuidString, "--htn-uitest-loopback"]
        app.launch()
        func login() {
            app.tabBars.buttons["Cá nhân"].tap()
            let email = app.textFields["Email"]
            XCTAssertTrue(email.waitForExistence(timeout: 8))
            email.tap()
            email.typeText("p09@fixture.example.invalid")
            let password = app.secureTextFields["Mật khẩu"]
            password.tap()
            password.typeText("fixture-only")
            app.buttons["Đăng nhập"].tap()
            XCTAssertTrue(app.staticTexts["Đã cập nhật lịch sử."].waitForExistence(timeout: 12))
        }
        login()
        app.tabBars.buttons["Học"].tap()
        app.buttons["Tải bản học liệu mới nhất"].tap()
        XCTAssertTrue(app.staticTexts["Đã xác minh gói và lưu trên iPhone."].waitForExistence(timeout: 10))
        let exam = app.buttons["Làm đề luyện"]
        if !exam.isHittable { app.swipeUp() }
        XCTAssertTrue(exam.waitForExistence(timeout: 5))
        exam.tap()
        for (prompt, answer) in [("Cau gia bad", "meo"), ("Cau gia control", "chim")] {
            XCTAssertTrue(app.staticTexts[prompt].waitForExistence(timeout: 5))
            let field = app.textFields["Câu trả lời tiếng Việt"]
            field.tap()
            field.typeText(answer)
            app.buttons["Nộp"].tap()
        }
        XCTAssertTrue(app.staticTexts["Kết quả phiên"].waitForExistence(timeout: 8))
        XCTAssertTrue(app.staticTexts["Cau gia bad · Đã vô hiệu"].waitForExistence(timeout: 12))
        XCTAssertTrue(app.staticTexts["Đúng độc lập 1"].exists)
        XCTAssertTrue(app.staticTexts["Chưa đúng 0"].exists)
        let evidence = XCTAttachment(screenshot: app.screenshot())
        evidence.name = "P09 iOS score after invalidation Pull"
        evidence.lifetime = .keepAlways
        add(evidence)

        app.terminate()
        app.launch()
        login()
        app.tabBars.buttons["Học"].tap()
        let former = app.staticTexts["Chưa đúng · Bản 3"]
        if !former.isHittable { app.swipeUp() }
        XCTAssertTrue(former.waitForExistence(timeout: 8))
        former.tap()
        XCTAssertTrue(app.staticTexts["Đã vô hiệu. Lượt này được giữ trong lịch sử và loại khỏi đánh giá."].waitForExistence(timeout: 8))
        XCTAssertTrue(app.staticTexts["Cau gia bad"].exists)
        let history = XCTAttachment(screenshot: app.screenshot())
        history.name = "P09 iOS archived invalidated review after relaunch"
        history.lifetime = .keepAlways
        add(history)
    }

    func testRevokedSessionKeepsPendingReviewsAfterRelaunch() {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchArguments = ["--htn-uitest", UUID().uuidString, "--htn-uitest-loopback"]
        let account = app.tabBars.buttons["Cá nhân"]
        let reauthenticate = app.staticTexts["Đăng nhập lại để đồng bộ. Bạn vẫn có thể học ngoại tuyến."]
        let pending = app.staticTexts["2 lượt chờ đồng bộ"]
        func login() {
            let email = app.textFields["Email"]
            XCTAssertTrue(email.waitForExistence(timeout: 8))
            email.tap()
            email.typeText("p09@fixture.example.invalid")
            let password = app.secureTextFields["Mật khẩu"]
            password.tap()
            password.typeText("fixture-only")
            app.buttons["Đăng nhập"].tap()
            XCTAssertTrue(app.staticTexts["Đã cập nhật lịch sử."].waitForExistence(timeout: 12))
        }
        func capture(_ name: String) {
            let evidence = XCTAttachment(screenshot: app.screenshot())
            evidence.name = name
            evidence.lifetime = .keepAlways
            add(evidence)
        }

        app.launch()
        account.tap()
        login()
        XCTAssertTrue(app.staticTexts["0 lượt chờ đồng bộ"].exists)
        XCTAssertFalse(reauthenticate.exists)
        capture("P09 iOS empty Pull for a fresh account")
        app.tabBars.buttons["Học"].tap()
        app.buttons["Tải bản học liệu mới nhất"].tap()
        XCTAssertTrue(app.staticTexts["Đã xác minh gói và lưu trên iPhone."].waitForExistence(timeout: 10))
        let exam = app.buttons["Làm đề luyện"]
        if !exam.isHittable { app.swipeUp() }
        XCTAssertTrue(exam.waitForExistence(timeout: 5))
        exam.tap()
        for (prompt, answer) in [("Cau gia bad", "meo"), ("Cau gia control", "chim")] {
            XCTAssertTrue(app.staticTexts[prompt].waitForExistence(timeout: 5))
            let field = app.textFields["Câu trả lời tiếng Việt"]
            field.tap()
            field.typeText(answer)
            app.buttons["Nộp"].tap()
        }
        XCTAssertTrue(app.staticTexts["Kết quả phiên"].waitForExistence(timeout: 8))
        account.tap()
        XCTAssertTrue(reauthenticate.waitForExistence(timeout: 12))
        XCTAssertTrue(app.staticTexts["Cần đăng nhập lại để đồng bộ. Bạn vẫn có thể học từ gói đã tải."].exists)
        XCTAssertTrue(pending.exists)
        capture("P09 iOS revoked session with two pending reviews")

        app.terminate()
        app.launch()
        account.tap()
        XCTAssertTrue(reauthenticate.waitForExistence(timeout: 8))
        XCTAssertTrue(pending.waitForExistence(timeout: 8))
        capture("P09 iOS two pending reviews after relaunch")
        login()
        XCTAssertTrue(app.staticTexts["0 lượt chờ đồng bộ"].waitForExistence(timeout: 8))
        app.buttons["Đồng bộ ngay"].tap()
        XCTAssertTrue(app.staticTexts["Chưa đồng bộ xong. Lượt học trên máy vẫn được giữ."].waitForExistence(timeout: 10))
        XCTAssertFalse(reauthenticate.exists)
        capture("P09 iOS rejected empty snapshot")
        app.buttons["Đồng bộ ngay"].tap()
        XCTAssertTrue(reauthenticate.waitForExistence(timeout: 12))
        XCTAssertTrue(app.staticTexts["Cần đăng nhập lại để đồng bộ. Bạn vẫn có thể học từ gói đã tải."].exists)
        XCTAssertTrue(app.staticTexts["0 lượt chờ đồng bộ"].exists)
        capture("P09 iOS revoked read requests reauthentication")
        app.tabBars.buttons["Học"].tap()
        let former = app.staticTexts["Chưa đúng · Bản 3"]
        if !former.isHittable { app.swipeUp() }
        XCTAssertTrue(former.waitForExistence(timeout: 8))
    }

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
