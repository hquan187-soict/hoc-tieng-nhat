import XCTest

private extension XCUIApplication {
    /// Scrolls until the element can be tapped. Lists build their rows only when they come near the screen.
    @discardableResult
    func reach(_ element: XCUIElement, above: Bool = false) -> XCUIElement {
        func ready() -> Bool { element.exists && element.isHittable }
        if ready() { return element }
        _ = element.waitForExistence(timeout: 1)
        var turn = 0
        while turn < 18, !ready() {
            if (turn < 9) == above { swipeDown() } else { swipeUp() }
            turn += 1
        }
        XCTAssertTrue(element.waitForExistence(timeout: 3) && element.isHittable, "Expected \(element)\n\(debugDescription)")
        return element
    }

    /// The root of the review tab, whatever page was left open there.
    func openReview() {
        tabBars.buttons["Ôn tập"].tap()
        for _ in 0..<4 where !navigationBars["Ôn tập"].waitForExistence(timeout: 1) {
            navigationBars.buttons.element(boundBy: 0).tap()
        }
    }

    func openHistory() {
        openReview()
        reach(buttons["Lịch sử ôn"]).tap()
        XCTAssertTrue(navigationBars["Lịch sử ôn"].waitForExistence(timeout: 5))
    }

    func openPractice() {
        openReview()
        reach(buttons["Luyện thêm"]).tap()
        XCTAssertTrue(navigationBars["Luyện thêm"].waitForExistence(timeout: 5))
    }

    func installSample() {
        tabBars.buttons["Tôi"].tap()
        reach(buttons["Cài gói thử P08"]).tap()
        XCTAssertTrue(staticTexts["Đã cài gói giả trên máy."].waitForExistence(timeout: 8))
    }
}

final class OfflineUITests: XCTestCase {
    @MainActor
    func testLoginAppearance() {
        let app = XCUIApplication()
        for theme in ["light", "dark"] {
            app.launchArguments = ["--htn-uitest", UUID().uuidString, "-htn-theme", theme]
            app.launch()
            app.tabBars.buttons["Tôi"].tap()
            XCTAssertTrue(app.secureTextFields["Mật khẩu"].waitForExistence(timeout: 5))
            let capture = XCTAttachment(screenshot: app.screenshot())
            capture.name = "ios-" + theme
            capture.lifetime = .keepAlways
            add(capture)
            app.buttons["Hiện mật khẩu"].tap()
            XCTAssertTrue(app.textFields["Mật khẩu"].waitForExistence(timeout: 3))
            app.terminate()
        }
    }

    private func enterFixtureEmail(_ field: XCUIElement) {
        let address = "p09@fixture.example.invalid"
        field.tap()
        let firstCharacter = String(address.prefix(1))
        field.typeText(firstCharacter)
        XCTAssertEqual(field.value as? String, firstCharacter)
        // The first edit can rebuild the login form and drop keyboard focus.
        field.tap()
        field.typeText(String(address.dropFirst()))
        XCTAssertEqual(field.value as? String, address)
    }

    private func api(_ path: String, body: [String: Any]? = nil, token: String? = nil,
                     expectedStatus: Int = 200) async throws -> [String: Any] {
        var request = URLRequest(url: try XCTUnwrap(URL(string: "http://127.0.0.1:8787/api/v1/" + path)))
        request.timeoutInterval = 10
        if let token { request.setValue("Bearer " + token, forHTTPHeaderField: "Authorization") }
        if let body {
            request.httpMethod = "POST"
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
            request.httpBody = try JSONSerialization.data(withJSONObject: body)
        }
        let (data, response) = try await URLSession.shared.data(for: request)
        XCTAssertEqual((response as? HTTPURLResponse)?.statusCode, expectedStatus, path)
        return try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? [String: Any])
    }

    @MainActor
    func testOrderedUndoAfterRelaunch() async throws {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchArguments = ["--htn-uitest", UUID().uuidString, "--htn-uitest-loopback", "-AppleLocale", "vi_VN"]
        app.launch()
        let credentials = ["email": "p09@fixture.example.invalid", "password": "fixture-only"]
        let session = try await api("auth/login", body: credentials)
        let token = try XCTUnwrap(session["accessToken"] as? String)
        let target = "fixture-unit"
        let control = "fixture-unit-v2"
        let a = UUID().uuidString.lowercased()
        let b = UUID().uuidString.lowercased()
        let c = UUID().uuidString.lowercased()

        func review(_ id: String, unit: String, sequence: Int, at: String) -> [String: Any] {
            ["schemaVersion": 1, "type": "review.completed", "eventId": id, "memoryUnitId": unit,
             "deviceSequence": sequence, "occurredAt": at, "contentVersion": 2,
             "schedulerConfigId": "00000000-0000-4000-8000-000000000006",
             "mode": "recall", "outcome": "correct_independent", "rating": 3]
        }

        func push(_ events: [[String: Any]]) async throws {
            let reply = try await api("sync/push", body: [
                "deviceId": "90000000-0000-4000-8000-000000000006", "batchId": UUID().uuidString.lowercased(), "events": events,
            ], token: token)
            XCTAssertEqual(reply["accepted"] as? [String], events.compactMap { $0["eventId"] as? String })
        }

        func memory() async throws -> [String: [String: Any]] {
            let result = try await api("sync/memory", token: token)
            let units = try XCTUnwrap(result["units"] as? [[String: Any]])
            return try Dictionary(uniqueKeysWithValues: units.map { unit in
                (try XCTUnwrap(unit["memoryUnitId"] as? String), unit)
            })
        }

        func login() {
            app.tabBars.buttons["Tôi"].tap()
            let email = app.textFields["Email"]
            XCTAssertTrue(email.waitForExistence(timeout: 8))
            enterFixtureEmail(email)
            let password = app.secureTextFields["Mật khẩu"]
            password.tap()
            password.typeText(credentials["password"]!)
            app.buttons["Đăng nhập"].tap()
            XCTAssertTrue(app.staticTexts["Đã cập nhật lịch sử."].waitForExistence(timeout: 12))
            app.openHistory()
        }

        func row(_ unit: String, due: Int64) -> XCUIElement {
            let date = Date(timeIntervalSince1970: Double(due) / 1000)
                .formatted(.dateTime.year().month(.abbreviated).day().hour().minute().locale(Locale(identifier: "vi_VN")))
            return app.buttons[unit + ", Đến hạn " + date]
        }

        try await push([
            review(a, unit: target, sequence: 1, at: "2026-01-01T12:00:00Z"),
            review(c, unit: control, sequence: 2, at: "2026-01-01T13:00:00Z"),
        ])
        let baseline = try await memory()
        let cardA = try XCTUnwrap(baseline[target]?["card"] as? NSDictionary)
        let dueA = try XCTUnwrap(cardA["dueMs"] as? Int64)
        let controlCard = try XCTUnwrap(baseline[control]?["card"] as? NSDictionary)
        let controlDue = try XCTUnwrap(controlCard["dueMs"] as? Int64)
        try await push([review(b, unit: target, sequence: 3, at: "2026-01-02T12:00:00Z")])
        let before = try await memory()
        let dueB = try XCTUnwrap((before[target]?["card"] as? NSDictionary)?["dueMs"] as? Int64)
        XCTAssertNotEqual(dueB, dueA)
        let original = try await api("sync/snapshot", token: token)
        let refused = try await api("sync/memory/undo", body: ["eventId": a], token: token, expectedStatus: 409)
        XCTAssertEqual(refused["code"] as? String, "NOT_LATEST_REVIEW")
        let afterRefusal = try await api("sync/snapshot", token: token)
        XCTAssertEqual(afterRefusal as NSDictionary, original as NSDictionary)

        login()
        XCTAssertTrue(row(target, due: dueB).waitForExistence(timeout: 8))
        XCTAssertTrue(row(control, due: controlDue).exists)
        let undo = app.buttons["Hoàn tác lượt ôn mới nhất"]
        app.reach(undo).tap()
        XCTAssertTrue(row(target, due: dueA).waitForExistence(timeout: 10))
        XCTAssertFalse(row(target, due: dueB).exists)
        XCTAssertTrue(row(control, due: controlDue).exists)

        let after = try await memory()
        XCTAssertEqual(after[target]?["card"] as? NSDictionary, cardA)
        XCTAssertEqual(after[target]?["evidence"] as? NSDictionary, baseline[target]?["evidence"] as? NSDictionary)
        XCTAssertEqual(after[control] as NSDictionary?, baseline[control] as NSDictionary?)
        let history = try XCTUnwrap(after[target]?["history"] as? [[String: Any]])
        XCTAssertEqual(history.map { $0["eventId"] as? String }, [a, b])
        XCTAssertEqual(history.map { $0["applied"] as? Bool }, [true, false])
        XCTAssertEqual(history.last?["invalidated"] as? String, "undo")
        let changed = try await api("sync/snapshot", token: token)
        let entries = try XCTUnwrap(changed["changes"] as? [NSDictionary])
        XCTAssertEqual(Array(entries.dropLast()), original["changes"] as? [NSDictionary])
        let marker = try XCTUnwrap(entries.last?["change"] as? [String: String])
        XCTAssertEqual(marker, ["type": "review.invalidated", "reason": "undo", "targetEventId": b])
        let retry = try await api("sync/memory/undo", body: ["eventId": b], token: token)
        XCTAssertEqual(retry["eventId"] as? String, b)
        let afterRetry = try await api("sync/snapshot", token: token)
        XCTAssertEqual(afterRetry as NSDictionary, changed as NSDictionary)

        app.terminate()
        app.launch()
        login()
        XCTAssertTrue(row(target, due: dueA).waitForExistence(timeout: 8))
        XCTAssertTrue(row(control, due: controlDue).exists)
        row(target, due: dueA).tap()
        XCTAssertTrue(app.staticTexts["Đã tính lịch"].waitForExistence(timeout: 5))
        XCTAssertTrue(app.staticTexts["Đã vô hiệu"].exists)
        let evidence = XCTAttachment(screenshot: app.screenshot())
        evidence.name = "E04-03 iOS history after Undo and relaunch"
        evidence.lifetime = .keepAlways
        add(evidence)
        print("E04-03 iOS a=\(a) b=\(b) c=\(c) dueBefore=\(dueB) dueAfter=\(dueA) controlDue=\(controlDue) marker=\(marker)")
    }

    @MainActor
    func testAssistedAndPassiveRecall() async throws {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchArguments = ["--htn-uitest", UUID().uuidString, "--htn-uitest-loopback"]
        app.launch()
        app.tabBars.buttons["Tôi"].tap()
        let email = app.textFields["Email"]
        XCTAssertTrue(email.waitForExistence(timeout: 8))
        enterFixtureEmail(email)
        let password = app.secureTextFields["Mật khẩu"]
        password.tap()
        password.typeText("fixture-only")
        app.buttons["Đăng nhập"].tap()
        XCTAssertTrue(app.staticTexts["Đã cập nhật lịch sử."].waitForExistence(timeout: 12))
        let login = try await api("auth/login", body: ["email": "p09@fixture.example.invalid", "password": "fixture-only"])
        let token = try XCTUnwrap(login["accessToken"] as? String)

        func reveal(_ element: XCUIElement) {
            for _ in 0..<4 where !element.isHittable { app.swipeUp() }
            XCTAssertTrue(element.isHittable, "Expected \(element)\n\(app.debugDescription)")
        }

        func choose(_ kind: String) {
            let picker = app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", "Dạng câu luyện")).firstMatch
            reveal(picker)
            picker.tap()
            let choice = app.buttons[kind]
            XCTAssertTrue(choice.waitForExistence(timeout: 5))
            choice.tap()
        }

        func start() {
            let start = app.buttons["Bắt đầu luyện"]
            reveal(start)
            start.tap()
        }

        func submit(_ expected: String) {
            let field = app.textFields["Câu trả lời tiếng Việt"]
            XCTAssertTrue(field.waitForExistence(timeout: 5))
            field.tap()
            field.typeText("meo")
            app.buttons["Nộp"].tap()
            XCTAssertTrue(app.staticTexts[expected].waitForExistence(timeout: 6))
            app.buttons["Tiếp tục"].tap()
            XCTAssertTrue(app.staticTexts[expected + " 1"].waitForExistence(timeout: 6))
            app.buttons["Về Bài tập"].tap()
        }

        func synchronize() {
            app.tabBars.buttons["Tôi"].tap()
            app.reach(app.buttons["Đồng bộ ngay"], above: true).tap()
            XCTAssertTrue(app.staticTexts["Đã cập nhật lịch sử."].waitForExistence(timeout: 12))
            XCTAssertTrue(app.staticTexts["0 lượt chờ đồng bộ"].exists)
        }

        func memory() async throws -> [String: Any] {
            let result = try await api("sync/memory", token: token)
            let units = try XCTUnwrap(result["units"] as? [[String: Any]])
            XCTAssertEqual(units.count, 1)
            XCTAssertEqual(units.first?["memoryUnitId"] as? String, "p09-ios-recall")
            return try XCTUnwrap(units.first)
        }

        app.reach(app.buttons["Tải bản học liệu mới nhất"]).tap()
        XCTAssertTrue(app.staticTexts["Đã lưu học liệu trên iPhone."].waitForExistence(timeout: 12))
        app.openPractice()
        choose("Nhật → Việt")
        start()
        submit("Đúng độc lập")
        synchronize()
        let independent = try await memory()
        let card = try XCTUnwrap(independent["card"] as? NSDictionary)
        XCTAssertEqual(card["reps"] as? Int, 1)
        let firstHistory = try XCTUnwrap(independent["history"] as? [[String: Any]])
        XCTAssertEqual(firstHistory.count, 1)
        XCTAssertEqual(firstHistory.first?["applied"] as? Bool, true)

        app.tabBars.buttons["Ôn tập"].tap()
        start()
        app.buttons["Mở gợi ý"].tap()
        app.buttons["Xem gợi ý tiếp"].tap()
        XCTAssertTrue(app.staticTexts["Đáp án là meo."].exists)
        submit("Có trợ giúp")
        synchronize()
        let assisted = try await memory()
        XCTAssertEqual(assisted["card"] as? NSDictionary, card)
        let history = try XCTUnwrap(assisted["history"] as? [[String: Any]])
        XCTAssertEqual(history.count, 2)
        XCTAssertEqual(history.last?["outcome"] as? String, "correct_assisted")
        XCTAssertEqual(history.last?["applied"] as? Bool, false)
        let evidence = try XCTUnwrap(assisted["evidence"] as? [String: Any])
        XCTAssertEqual(evidence["opportunities"] as? Int, 2)
        XCTAssertEqual(evidence["assisted"] as? Int, 1)
        let beforeListening = try await api("sync/snapshot", token: token)

        app.tabBars.buttons["Ôn tập"].tap()
        choose("Nghe và chọn")
        start()
        XCTAssertTrue(app.staticTexts["Nghe từ giả."].waitForExistence(timeout: 5))
        app.buttons["Nghe tiếng Nhật"].tap()
        let voiceMissing = app.staticTexts["Chưa có giọng Nhật trên máy."].exists
        app.navigationBars.buttons.element(boundBy: 0).tap()
        synchronize()
        let afterListening = try await api("sync/snapshot", token: token)
        XCTAssertEqual(afterListening as NSDictionary, beforeListening as NSDictionary)
        let after = try await memory()
        XCTAssertEqual(after as NSDictionary, assisted as NSDictionary)

        app.openHistory()
        let unit = app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", "架空猫, Mèo tưởng tượng, Đến hạn")).firstMatch
        reveal(unit)
        unit.tap()
        reveal(app.staticTexts["0 sai · 1 có gợi ý · 2 lượt gọi nhớ"])
        reveal(app.staticTexts["Đã tính lịch"])
        reveal(app.staticTexts["Ngoài lịch gọi nhớ"])
        let screenshot = XCTAttachment(screenshot: app.screenshot())
        screenshot.name = "E04-02 iOS recall and assisted history"
        screenshot.lifetime = .keepAlways
        add(screenshot)
        print("E04-02 iOS dueMs=\(card["dueMs"] ?? 0), reps=1, opportunities=2, history=2, missingVoice=\(voiceMissing)")
    }

    @MainActor
    func testRetentionPreviewMatchesWebAfterRelaunch() async throws {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchArguments = ["--htn-uitest", UUID().uuidString, "--htn-uitest-loopback",
                               "--htn-uitest-preview-ms", "1768046400000", "-AppleLocale", "vi_VN"]
        app.launch()

        func login() {
            app.tabBars.buttons["Tôi"].tap()
            let email = app.textFields["Email"]
            XCTAssertTrue(email.waitForExistence(timeout: 8))
            enterFixtureEmail(email)
            let password = app.secureTextFields["Mật khẩu"]
            password.tap()
            password.typeText("fixture-only")
            app.buttons["Đăng nhập"].tap()
            XCTAssertTrue(app.staticTexts["Đã cập nhật lịch sử."].waitForExistence(timeout: 12))
        }

        func reveal(_ element: XCUIElement) { app.reach(element) }

        func goal(_ percent: Int) -> XCUIElement {
            app.steppers["Mục tiêu ghi nhớ \(percent)%"]
        }

        func date(_ milliseconds: Int64) -> String {
            Date(timeIntervalSince1970: Double(milliseconds) / 1000)
                .formatted(.dateTime.year().month(.abbreviated).day().hour().minute().locale(Locale(identifier: "vi_VN")))
        }

        func checkPreview(due: Int64, preview: [Int64], reviews: Int) {
            app.openHistory()
            let summary = app.buttons["fixture-unit, Đến hạn " + date(due)]
            reveal(summary)
            summary.tap()
            let disclosure = app.buttons["Xem bốn mức"]
            XCTAssertTrue(disclosure.waitForExistence(timeout: 5))
            XCTAssertTrue(app.staticTexts["Được · " + date(preview[2])].exists)
            disclosure.tap()
            for (rating, time) in zip(["Quên", "Khó", "Được", "Dễ"], preview) {
                reveal(app.staticTexts[rating + " · " + date(time)].firstMatch)
            }
            reveal(app.staticTexts["0 sai · 0 có gợi ý · \(reviews) lượt gọi nhớ"])
            app.navigationBars.buttons.element(boundBy: 0).tap()
        }

        let oldDue: Int64 = 1769342400000
        let defaultPreview: [Int64] = [1768047000000, 1770724800000, 1771416000000, 1772798400000]
        let savedPreview: [Int64] = [1768047000000, 1768651200000, 1768824000000, 1769083200000]
        login()
        checkPreview(due: oldDue, preview: defaultPreview, reviews: 3)
        app.tabBars.buttons["Tôi"].tap()
        reveal(goal(90))
        for percent in 90..<97 { goal(percent).buttons["Increment"].tap() }
        XCTAssertTrue(goal(97).exists)
        let save = app.buttons["Lưu mục tiêu ghi nhớ"]
        reveal(save)
        save.tap()
        let enabled = XCTNSPredicateExpectation(predicate: NSPredicate(format: "enabled == true"), object: save)
        await fulfillment(of: [enabled], timeout: 12)
        checkPreview(due: oldDue, preview: savedPreview, reviews: 3)

        app.terminate()
        app.launch()
        login()
        reveal(goal(97))
        checkPreview(due: oldDue, preview: savedPreview, reviews: 3)
        let session = try await api("auth/login", body: ["email": "p09@fixture.example.invalid", "password": "fixture-only"])
        let token = try XCTUnwrap(session["accessToken"] as? String)
        let memory = try await api("sync/memory", token: token)
        let config = try XCTUnwrap(memory["config"] as? [String: Any])
        XCTAssertEqual(config["retention"] as? Double, 0.97)
        let configId = try XCTUnwrap(config["id"] as? String)
        let eventId = UUID().uuidString.lowercased()
        let pushed = try await api("sync/push", body: [
            "deviceId": "90000000-0000-4000-8000-000000000006",
            "batchId": UUID().uuidString.lowercased(),
            "events": [["schemaVersion": 1, "type": "review.completed", "eventId": eventId,
                        "deviceSequence": 4, "memoryUnitId": "fixture-unit", "contentVersion": 2,
                        "occurredAt": "2026-01-10T12:00:00Z", "schedulerConfigId": configId,
                        "mode": "recall", "outcome": "correct_independent", "rating": 3, "responseTimeMs": 250]],
        ], token: token)
        XCTAssertEqual(pushed["accepted"] as? [String], [eventId])
        app.tabBars.buttons["Tôi"].tap()
        app.reach(app.buttons["Đồng bộ ngay"], above: true).tap()
        XCTAssertTrue(app.staticTexts["Đã cập nhật lịch sử."].waitForExistence(timeout: 12))
        app.openHistory()
        let summary = app.buttons["fixture-unit, Đến hạn " + date(savedPreview[2])]
        reveal(summary)
        summary.tap()
        reveal(app.staticTexts["0 sai · 0 có gợi ý · 4 lượt gọi nhớ"])
        let evidence = XCTAttachment(screenshot: app.screenshot())
        evidence.name = "E04-02 iOS retention and fourth review"
        evidence.lifetime = .keepAlways
        add(evidence)
    }

    func testJapanesePreviewTogglesReadingAndMeaningAtLargeTextSize() {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchArguments = ["--htn-uitest", UUID().uuidString,
                               "-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityXXXL"]
        app.launch()
        app.tabBars.buttons["Tôi"].tap()
        let preview = app.buttons["Mẫu giao diện"]
        app.reach(preview).tap()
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
        app.installSample()
        app.openPractice()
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
        app.tabBars.buttons["Tôi"].tap()
        app.reach(app.staticTexts["1 lượt chờ đồng bộ"], above: true)
    }

    func testExerciseRomajiHintsAndNearAnswer() {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchArguments = ["--htn-uitest", UUID().uuidString]
        app.launch()
        app.installSample()
        app.openPractice()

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
        app.tabBars.buttons["Tôi"].tap()
        app.reach(app.staticTexts["1 lượt chờ đồng bộ"], above: true)
        app.tabBars.buttons["Ôn tập"].tap()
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
        app.tabBars.buttons["Tôi"].tap()
        app.reach(app.staticTexts["4 lượt chờ đồng bộ"], above: true)
    }

    func testInvalidatedExamScoreAfterSync() {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchArguments = ["--htn-uitest", UUID().uuidString, "--htn-uitest-loopback"]
        app.launch()
        func login() {
            app.tabBars.buttons["Tôi"].tap()
            let email = app.textFields["Email"]
            XCTAssertTrue(email.waitForExistence(timeout: 8))
            enterFixtureEmail(email)
            let password = app.secureTextFields["Mật khẩu"]
            password.tap()
            password.typeText("fixture-only")
            app.buttons["Đăng nhập"].tap()
            XCTAssertTrue(app.staticTexts["Đã cập nhật lịch sử."].waitForExistence(timeout: 12))
        }
        login()
        app.reach(app.buttons["Tải bản học liệu mới nhất"]).tap()
        XCTAssertTrue(app.staticTexts["Đã lưu học liệu trên iPhone."].waitForExistence(timeout: 10))
        app.openPractice()
        let exam = app.buttons["Làm đề luyện"]
        app.reach(exam)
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
        app.openPractice()
        let former = app.staticTexts["Chưa đúng"].firstMatch
        app.reach(former)
        former.tap()
        XCTAssertTrue(app.staticTexts["Đã vô hiệu. Lượt này được giữ trong lịch sử và loại khỏi đánh giá."].waitForExistence(timeout: 8))
        XCTAssertTrue(app.staticTexts["Cau gia bad"].exists)
        let history = XCTAttachment(screenshot: app.screenshot())
        history.name = "P09 iOS archived invalidated review after relaunch"
        history.lifetime = .keepAlways
        add(history)
    }

    @MainActor
    func testOfflineExerciseSyncsExactlyOnceAfterRelaunch() async throws {
        continueAfterFailure = false
        let app = XCUIApplication()
        let offline = ["--htn-uitest", UUID().uuidString]
        let online = offline + ["--htn-uitest-loopback"]
        let account = app.tabBars.buttons["Tôi"]
        let waiting = app.staticTexts["1 lượt chờ đồng bộ"]
        let emptyQueue = app.staticTexts["0 lượt chờ đồng bộ"]
        let feedback = app.staticTexts["Đúng độc lập"]
        let synced = app.staticTexts["Đã cập nhật lịch sử."]

        func login() {
            account.tap()
            let email = app.textFields["Email"]
            XCTAssertTrue(email.waitForExistence(timeout: 8))
            enterFixtureEmail(email)
            let password = app.secureTextFields["Mật khẩu"]
            password.tap()
            password.typeText("fixture-only")
            app.buttons["Đăng nhập"].tap()
            XCTAssertTrue(synced.waitForExistence(timeout: 12))
        }

        func reviewEvents(token: String) async throws -> [[String: Any]] {
            let snapshot = try await api("sync/snapshot", token: token)
            let changes = try XCTUnwrap(snapshot["changes"] as? [[String: Any]])
            return changes.compactMap { row in
                guard let change = row["change"] as? [String: Any], change["type"] as? String == "review.completed" else {
                    return nil
                }
                return change["event"] as? [String: Any]
            }
        }

        app.launchArguments = online
        app.launch()
        login()
        XCTAssertTrue(emptyQueue.exists)
        let session = try await api("auth/login", body: ["email": "p09@fixture.example.invalid", "password": "fixture-only"])
        let token = try XCTUnwrap(session["accessToken"] as? String)
        let baseline = try await reviewEvents(token: token)
        XCTAssertTrue(baseline.isEmpty)
        app.reach(app.buttons["Tải bản học liệu mới nhất"]).tap()
        XCTAssertTrue(app.staticTexts["Đã lưu học liệu trên iPhone."].waitForExistence(timeout: 12))

        app.terminate()
        app.launchArguments = offline
        app.launch()
        account.tap()
        XCTAssertTrue(app.staticTexts["Ngoại tuyến"].waitForExistence(timeout: 8))
        XCTAssertTrue(emptyQueue.exists)
        XCTAssertTrue(app.buttons["Đồng bộ ngay"].exists)
        app.openPractice()
        let start = app.buttons["Bắt đầu luyện"]
        for _ in 0..<4 where !start.isHittable { app.swipeUp() }
        XCTAssertTrue(start.isHittable)
        start.tap()
        XCTAssertTrue(app.staticTexts["Nhập từ tiếng Nhật cho “mèo tưởng tượng”."].waitForExistence(timeout: 8))
        app.switches["Đổi romaji sang kana"].switches.firstMatch.tap()
        let answer = app.textFields["Câu trả lời tiếng Nhật"]
        answer.tap()
        answer.typeText("kakuuneko")
        XCTAssertFalse(feedback.exists)
        app.buttons["Nộp"].tap()
        XCTAssertTrue(feedback.waitForExistence(timeout: 8))
        account.tap()
        XCTAssertTrue(waiting.waitForExistence(timeout: 5))
        print("PASS offline Submit shows feedback with exactly one queued review")

        app.terminate()
        app.launch()
        account.tap()
        XCTAssertTrue(app.staticTexts["Ngoại tuyến"].waitForExistence(timeout: 8))
        XCTAssertTrue(waiting.waitForExistence(timeout: 5))
        app.openPractice()
        let pendingReview = app.staticTexts["Chờ đồng bộ"]
        for _ in 0..<4 where !pendingReview.isHittable { app.swipeUp() }
        XCTAssertTrue(pendingReview.isHittable)
        XCTAssertEqual(app.staticTexts.matching(NSPredicate(format: "label == %@", "Đúng độc lập")).count, 1)
        let whileOffline = try await reviewEvents(token: token)
        XCTAssertTrue(whileOffline.isEmpty)
        print("PASS offline relaunch retains one review in owner history and zero server events")

        app.terminate()
        app.launchArguments = online
        app.launch()
        account.tap()
        XCTAssertTrue(synced.waitForExistence(timeout: 12))
        XCTAssertFalse(app.textFields["Email"].exists)
        XCTAssertTrue(emptyQueue.waitForExistence(timeout: 8))
        let synchronized = try await reviewEvents(token: token)
        XCTAssertEqual(synchronized.count, 1)
        let event = try XCTUnwrap(synchronized.first)
        XCTAssertEqual(event["outcome"] as? String, "correct_independent")
        XCTAssertTrue((event["questionRevisionId"] as? String)?.hasSuffix("-cat-from-vietnamese") == true)
        print("PASS sign-in and sync empty the queue and commit one correct fixture review")

        app.buttons["Đồng bộ ngay"].tap()
        XCTAssertTrue(synced.waitForExistence(timeout: 12))
        XCTAssertTrue(emptyQueue.exists)
        let repeated = try await reviewEvents(token: token)
        XCTAssertEqual(repeated.count, 1)
        XCTAssertEqual(repeated.first?["eventId"] as? String, try XCTUnwrap(event["eventId"] as? String))
        app.terminate()
        app.launch()
        account.tap()
        XCTAssertTrue(synced.waitForExistence(timeout: 12))
        app.buttons["Đăng xuất"].tap()
        XCTAssertTrue(app.textFields["Email"].waitForExistence(timeout: 8))
    }

    func testRevokedSessionKeepsPendingReviewsAfterRelaunch() {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchArguments = ["--htn-uitest", UUID().uuidString, "--htn-uitest-loopback"]
        let account = app.tabBars.buttons["Tôi"]
        let reauthenticate = app.staticTexts["Đăng nhập lại để đồng bộ. Bạn vẫn có thể học ngoại tuyến."]
        let pending = app.staticTexts["2 lượt chờ đồng bộ"]
        func login() {
            let email = app.textFields["Email"]
            XCTAssertTrue(email.waitForExistence(timeout: 8))
            enterFixtureEmail(email)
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
        app.reach(app.buttons["Tải bản học liệu mới nhất"]).tap()
        XCTAssertTrue(app.staticTexts["Đã lưu học liệu trên iPhone."].waitForExistence(timeout: 10))
        app.openPractice()
        let exam = app.buttons["Làm đề luyện"]
        app.reach(exam)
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
        XCTAssertTrue(app.staticTexts["Cần đăng nhập lại để đồng bộ. Bạn vẫn có thể học ngoại tuyến."].exists)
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
        XCTAssertTrue(app.staticTexts["Cần đăng nhập lại để đồng bộ. Bạn vẫn có thể học ngoại tuyến."].exists)
        XCTAssertTrue(app.staticTexts["0 lượt chờ đồng bộ"].exists)
        capture("P09 iOS revoked read requests reauthentication")
        app.openPractice()
        let former = app.staticTexts["Chưa đúng"].firstMatch
        app.reach(former)
    }

    func testExportWriteFailureKeepsPackAndCanRetry() {
        continueAfterFailure = false
        let app = XCUIApplication()
        let id = UUID().uuidString
        app.launchArguments = ["--htn-uitest", id]
        app.launchEnvironment = ["HTN_UI_TEST_EXPORT": "htn-e09-fixture-" + id, "HTN_UI_TEST_FAIL_EXPORT": "1"]
        app.launch()
        app.tabBars.buttons["Tôi"].tap()
        app.reach(app.buttons["Cài gói thử P08"]).tap()
        let pack = app.staticTexts.matching(NSPredicate(format: "label BEGINSWITH %@", "Đã có trên máy: ")).firstMatch
        app.reach(pack, above: true)
        let packLabel = pack.label
        let export = app.buttons["Lưu học liệu ra Tệp"]
        let error = app.staticTexts["Chưa lưu được học liệu vào Tệp. Thử lại."]
        let saved = app.staticTexts["Đã lưu học liệu vào Tệp."]
        func saveLocally() {
            let local = app.staticTexts.matching(NSPredicate(format: "label IN %@", ["On My iPhone", "Trên iPhone"])).firstMatch
            let localRoot = app.otherElements.matching(NSPredicate(format: "identifier BEGINSWITH %@",
                "DOC.browsingRoot Source: com.apple.FileProvider.LocalStorage,")).firstMatch
            XCTAssertTrue(localRoot.waitForExistence(timeout: 8))
            if local.isHittable { local.tap() }
            let save = app.buttons.matching(NSPredicate(format: "label IN %@ AND identifier != %@",
                ["Save", "Lưu", "Add", "Thêm", "Move", "Di chuyển", "Copy", "Sao chép"], "OverflowBarButtonItem")).firstMatch
            XCTAssertTrue(save.waitForExistence(timeout: 8))
            save.tap()
        }

        app.reach(export).tap()
        if !error.waitForExistence(timeout: 2) { saveLocally() }
        XCTAssertTrue(error.waitForExistence(timeout: 10))
        XCTAssertFalse(saved.exists)
        app.reach(pack, above: true)
        XCTAssertEqual(pack.label, packLabel)
        let evidence = XCTAttachment(screenshot: app.screenshot())
        evidence.name = "E09-03 synthetic file write failure"
        evidence.lifetime = .keepAlways
        add(evidence)

        app.terminate()
        app.launchEnvironment.removeValue(forKey: "HTN_UI_TEST_FAIL_EXPORT")
        app.launch()
        app.tabBars.buttons["Tôi"].tap()
        app.reach(pack)
        XCTAssertEqual(pack.label, packLabel)
        app.reach(export).tap()
        saveLocally()
        XCTAssertTrue(saved.waitForExistence(timeout: 8))
        XCTAssertFalse(error.exists)
        app.reach(pack, above: true)
        XCTAssertEqual(pack.label, packLabel)
        print("PASS E09-03 fixture export htn-e09-fixture-\(id)")
    }

    func testBedtimeNotificationOpensReviewAndKeepsPausedSession() {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchArguments = ["--htn-uitest", UUID().uuidString]
        app.launch()
        let tabs = app.tabBars
        app.installSample()
        tabs.buttons["Ôn tập"].tap()
        app.buttons["Ôn thẻ"].tap()
        XCTAssertTrue(app.buttons["Lật thẻ"].waitForExistence(timeout: 5))
        app.buttons["Để sau"].tap()
        tabs.buttons["Tôi"].tap()

        let reminder = app.switches["Nhắc học và Bedtime"].switches.firstMatch
        app.reach(reminder)
        let springboard = XCUIApplication(bundleIdentifier: "com.apple.springboard")
        if reminder.value as? String == "0" {
            reminder.tap()
            let allow = springboard.alerts.buttons.matching(NSPredicate(format: "label IN %@", ["Allow", "Cho phép"])).firstMatch
            if allow.waitForExistence(timeout: 3) { allow.tap() }
        }
        app.reach(app.buttons["Thử thông báo Bedtime"]).tap()
        XCTAssertTrue(app.staticTexts["Thông báo Bedtime thử sẽ tới sau 15 giây."].waitForExistence(timeout: 5))
        XCUIDevice.shared.press(.home)

        let notification = springboard.staticTexts["Bedtime"]
        XCTAssertTrue(notification.waitForExistence(timeout: 22))
        notification.tap()
        XCTAssertTrue(app.buttons["Tiếp tục phiên"].waitForExistence(timeout: 8))
        XCTAssertTrue(tabs.buttons["Ôn tập"].isSelected)
        tabs.buttons["Tôi"].tap()
        app.reach(reminder)
        reminder.tap()
    }

    @MainActor
    func testPublishedCatalogOffline() async throws {
        continueAfterFailure = false
        let app = XCUIApplication()
        // The web chose lesson 26 before this phone signed in.
        let session = try await api("auth/login", body: ["email": "p09@fixture.example.invalid", "password": "fixture-only"])
        let place: [String: Any] = ["key": "place", "value": ["lesson": 26, "held": NSNull()], "at": Int(Date().timeIntervalSince1970 * 1000)]
        _ = try await api("sync/course", body: ["cursor": 0, "changes": [place]], token: try XCTUnwrap(session["accessToken"] as? String))
        let offline = ["--htn-uitest", UUID().uuidString]
        app.launchArguments = offline + ["--htn-uitest-loopback"]
        app.launch()
        let tabs = app.tabBars.buttons
        tabs["Tôi"].tap()
        let email = app.textFields["Email"]
        XCTAssertTrue(email.waitForExistence(timeout: 8))
        enterFixtureEmail(email)
        let password = app.secureTextFields["Mật khẩu"]
        password.tap()
        password.typeText("fixture-only")
        app.buttons["Đăng nhập"].tap()
        XCTAssertTrue(app.staticTexts["Đã cập nhật lịch sử."].waitForExistence(timeout: 15))
        app.reach(app.buttons["Tải bản học liệu mới nhất"]).tap()
        XCTAssertTrue(app.staticTexts["Đã lưu học liệu trên iPhone."].waitForExistence(timeout: 240))
        app.terminate()
        app.launchArguments = offline
        app.launch()
        tabs["Tôi"].tap()
        XCTAssertTrue(app.staticTexts["Ngoại tuyến"].waitForExistence(timeout: 15))
        app.reach(app.staticTexts["Đã có trên máy: N5, N4, N3"])
        app.openPractice()
        app.buttons["Playlist ngoại tuyến"].tap()
        let play = app.buttons["Phát"]
        XCTAssertTrue(play.waitForExistence(timeout: 10))
        play.tap()
        XCTAssertTrue(app.staticTexts["Đang phát ngoại tuyến"].waitForExistence(timeout: 10))
        XCTAssertTrue(app.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", "-listening-")).firstMatch.exists)
        app.buttons["Dừng"].tap()
        app.reach(app.buttons["N3 · Bài nghe 001"]).tap()
        let sentence = app.buttons["金額の確認は済みましたが、まだです。"]
        XCTAssertTrue(sentence.waitForExistence(timeout: 8))
        sentence.tap()
        XCTAssertTrue(app.staticTexts["0:02"].waitForExistence(timeout: 5))
        app.buttons["Phát"].tap()
        XCTAssertTrue(app.buttons["Tạm dừng"].waitForExistence(timeout: 5))
        app.buttons["Tạm dừng"].tap()
        tabs["Lộ trình"].tap()
        XCTAssertTrue(button(app, starting: "Bài 26, ").waitForExistence(timeout: 10))
        capture(app, "ios-roadmap")
        button(app, starting: "Bài 26, ").tap()
        app.reach(app.buttons["Nghe, 0/2 đã nghe"]).tap()
        app.reach(app.buttons["Phát bài nghe"].firstMatch).tap()
        XCTAssertTrue(app.buttons["Dừng bài nghe"].waitForExistence(timeout: 5))
        app.reach(app.buttons["二時半"]).tap()
        XCTAssertTrue(app.reach(app.buttons["Nghe, 1/2 đã nghe"], above: true).exists)
        capture(app, "ios-listening")
        app.reach(app.buttons["Làm mini test"]).tap()
        XCTAssertTrue(app.staticTexts["Câu 1/10"].waitForExistence(timeout: 5))
        app.navigationBars.buttons.element(boundBy: 0).tap()
        app.navigationBars.buttons.element(boundBy: 0).tap()
        button(app, starting: "Tuyến N3").tap()
        XCTAssertTrue(button(app, starting: "Bài 110, ").waitForExistence(timeout: 5))
        tabs["Sân ga"].tap()
        XCTAssertTrue(app.staticTexts["Bạn đang ở N4, bài 26"].waitForExistence(timeout: 10))
        capture(app, "ios-today")
        app.buttons["Học bài 26"].tap()
        rate(app, "Được", next: "Thẻ 2 / 8")
        app.buttons["Để sau"].tap()
        tabs["Tôi"].tap()
        app.reach(app.buttons["Đăng xuất"], above: true).tap()
        XCTAssertTrue(app.staticTexts["Đã thoát trên máy."].waitForExistence(timeout: 10))
        app.reach(app.staticTexts["Chưa tải học liệu."])
        XCTAssertFalse(app.buttons["Lưu học liệu ra Tệp"].exists)
        app.openPractice()
        app.buttons["Playlist ngoại tuyến"].tap()
        XCTAssertTrue(app.buttons["Tải playlist"].waitForExistence(timeout: 10))
        XCTAssertFalse(app.buttons["Phát"].exists)
    }

    func testOfflineQuickSessionSurvivesRelaunch() {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchArguments = ["--htn-uitest", UUID().uuidString]
        app.launch()
        let tabs = app.tabBars
        for tab in ["Sân ga", "Lộ trình", "Ôn tập", "Tôi"] {
            XCTAssertTrue(tabs.buttons[tab].exists)
        }
        app.installSample()
        tabs.buttons["Ôn tập"].tap()
        app.buttons["Ôn thẻ"].tap()
        XCTAssertTrue(app.buttons["Lật thẻ"].waitForExistence(timeout: 8))
        app.buttons["Lật thẻ"].tap()
        XCTAssertTrue(app.buttons["Được"].waitForExistence(timeout: 5))
        app.buttons["Được"].tap()
        let second = app.staticTexts.matching(NSPredicate(format: "label BEGINSWITH %@", "Thẻ 2 /")).firstMatch
        XCTAssertTrue(second.waitForExistence(timeout: 5))
        app.buttons["Lật thẻ"].tap()
        XCTAssertTrue(app.buttons["Quên"].waitForExistence(timeout: 5))
        app.terminate()

        app.launch()
        tabs.buttons["Ôn tập"].tap()
        XCTAssertTrue(app.buttons["Tiếp tục phiên"].waitForExistence(timeout: 8))
        app.buttons["Tiếp tục phiên"].tap()
        XCTAssertTrue(second.waitForExistence(timeout: 5))
        XCTAssertTrue(app.buttons["Quên"].exists)
        app.buttons["Quên"].tap()
        XCTAssertTrue(app.staticTexts.matching(NSPredicate(format: "label BEGINSWITH %@", "Thẻ 3 /")).firstMatch.waitForExistence(timeout: 5))
        app.buttons["Để sau"].tap()
        tabs.buttons["Tôi"].tap()
        app.reach(app.staticTexts["2 lượt chờ đồng bộ"], above: true)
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
        app.openPractice()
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
        app.tabBars.buttons["Tôi"].tap()
        XCTAssertTrue(app.staticTexts["0 lượt chờ đồng bộ"].exists)
    }
}

extension OfflineUITests {
    func testP10ForecastUsesOfflineReviewWithoutQueuingAnything() {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchArguments = ["--htn-uitest", UUID().uuidString]
        app.launch()
        let tabs = app.tabBars
        app.installSample()
        tabs.buttons["Ôn tập"].tap()
        app.buttons["Ôn thẻ"].tap()
        XCTAssertTrue(app.buttons["Lật thẻ"].waitForExistence(timeout: 8))
        app.buttons["Lật thẻ"].tap()
        XCTAssertTrue(app.buttons["Được"].waitForExistence(timeout: 5))
        app.buttons["Được"].tap()
        let second = app.staticTexts.matching(NSPredicate(format: "label BEGINSWITH %@", "Thẻ 2 /")).firstMatch
        XCTAssertTrue(second.waitForExistence(timeout: 5))
        app.buttons["Để sau"].tap()
        tabs.buttons["Tôi"].tap()
        app.reach(app.buttons["Dự báo tải ôn"]).tap()
        XCTAssertTrue(app.navigationBars["Dự báo tải ôn"].waitForExistence(timeout: 5))
        let evidence = XCTAttachment(screenshot: app.screenshot())
        evidence.name = "P10 forecast after one offline review"
        evidence.lifetime = .keepAlways
        add(evidence)
        for days in [7, 14, 30, 90] {
            let row = app.descendants(matching: .any)["forecast-\(days)"]
            XCTAssertTrue(row.exists)
            XCTAssertEqual(row.label, "\(days) ngày")
            XCTAssertEqual(row.value as? String, "1 mục dự kiến")
        }
        app.navigationBars.buttons.element(boundBy: 0).tap()
        app.reach(app.staticTexts["1 lượt chờ đồng bộ"], above: true)
    }
}

extension OfflineUITests {
    func testP11ListeningPlaysBundledAudioAndChecksDictationOffline() {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchArguments = ["--htn-uitest", UUID().uuidString]
        app.launch()
        app.tabBars.buttons["Tôi"].tap()
        XCTAssertTrue(app.staticTexts["0 lượt chờ đồng bộ"].waitForExistence(timeout: 8))
        XCTAssertTrue(app.staticTexts["Ngoại tuyến"].exists)
        app.openPractice()
        let lesson = app.buttons["Luyện nghe và chính tả"]
        if !lesson.isHittable { app.swipeUp() }
        XCTAssertTrue(lesson.waitForExistence(timeout: 8))
        lesson.tap()
        let play = app.buttons["Phát lại câu"]
        XCTAssertTrue(play.waitForExistence(timeout: 8))
        play.tap()
        let state = app.staticTexts.matching(NSPredicate(format: "label == %@ OR label == %@",
            "Đang phát audio ngoại tuyến.", "Đã phát câu mẫu.")).firstMatch
        XCTAssertTrue(state.waitForExistence(timeout: 5))
        let translation = app.staticTexts["Ngày mai bạn có đến thư viện không?"]
        XCTAssertFalse(translation.exists)
        let field = app.textFields["Câu tiếng Nhật nghe được"]
        if !field.isHittable { app.swipeUp() }
        XCTAssertTrue(field.waitForExistence(timeout: 5))
        app.switches["Đổi romaji sang kana"].switches.firstMatch.tap()
        field.tap()
        field.typeText("ashitahatoshokanheikimasuka")
        let submit = app.buttons["Đối chiếu"]
        if !submit.isHittable { app.swipeUp() }
        submit.tap()
        XCTAssertTrue(app.staticTexts["Khớp một đáp án trong mẫu."].waitForExistence(timeout: 5))
        XCTAssertTrue(translation.exists)
        let evidence = XCTAttachment(screenshot: app.screenshot())
        evidence.name = "P11 bundled listening and offline dictation"
        evidence.lifetime = .keepAlways
        add(evidence)
        app.tabBars.buttons["Tôi"].tap()
        XCTAssertTrue(app.staticTexts["0 lượt chờ đồng bộ"].waitForExistence(timeout: 5))
    }
}

/// Lessons 13, 14, 15 (N5), 26 (N4) and 51 (N3) of made-up content: 9 words, 2 kanji and 1 grammar point each.
extension OfflineUITests {
    private func course(_ extra: String...) -> XCUIApplication {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchArguments = ["--htn-uitest", UUID().uuidString, "--htn-course"] + extra
        app.launch()
        return app
    }

    private func text(_ app: XCUIApplication, containing part: String) -> XCUIElement {
        app.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", part)).firstMatch
    }

    private func button(_ app: XCUIApplication, starting part: String) -> XCUIElement {
        app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", part)).firstMatch
    }

    private func capture(_ app: XCUIApplication, _ name: String) {
        let evidence = XCTAttachment(screenshot: app.screenshot())
        evidence.name = name
        evidence.lifetime = .keepAlways
        add(evidence)
    }

    /// Rates the open card and waits until the next one, or the end, is on screen.
    private func rate(_ app: XCUIApplication, _ rating: String, next: String) {
        XCTAssertTrue(app.buttons["Lật thẻ"].waitForExistence(timeout: 8))
        app.buttons["Lật thẻ"].tap()
        let grade = app.buttons[rating]
        XCTAssertTrue(grade.waitForExistence(timeout: 5))
        grade.tap()
        XCTAssertTrue(text(app, containing: next).waitForExistence(timeout: 6), "Expected \(next)\n\(app.debugDescription)")
    }

    func testStationShowsLessonAndToday() {
        let app = course()
        XCTAssertTrue(app.staticTexts["Bạn đang ở N5, bài 13"].waitForExistence(timeout: 10))
        XCTAssertTrue(app.staticTexts["Điều mình muốn"].exists)
        XCTAssertTrue(app.buttons["Học bài 13"].isHittable)
        for row in ["Ôn thẻ đến hạn", "Từ mới bài 13, 0/5", "Kanji mới, 0/2", "Ngữ pháp mới, 0/1"] {
            XCTAssertTrue(button(app, starting: row).isHittable, row)
        }
        capture(app, "station")
        app.buttons["Xem ngày mai"].tap()
        XCTAssertTrue(app.staticTexts["Ngày mai"].waitForExistence(timeout: 5))
        let tomorrow = text(app, containing: "4 mục mới")
        let shown = expectation(for: NSPredicate(format: "hittable == true"), evaluatedWith: tomorrow)
        wait(for: [shown], timeout: 5)
        // Yesterday's ticket has the same button.
        app.buttons.matching(identifier: "chevron.left").matching(NSPredicate(format: "label == %@", "Xem hôm nay")).firstMatch.tap()
        app.reach(app.buttons["Đổi bài khác"], above: true).tap()
        XCTAssertTrue(app.navigationBars["Lộ trình"].waitForExistence(timeout: 5))
        XCTAssertTrue(app.tabBars.buttons["Lộ trình"].isSelected)
    }

    func testStationAtTheLargestTextSize() {
        let app = course("-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityXXXL")
        XCTAssertTrue(app.staticTexts["Bạn đang ở N5, bài 13"].waitForExistence(timeout: 10))
        capture(app, "station-large-text")
        app.reach(button(app, starting: "Từ mới bài 13, 0/5"))
        capture(app, "station-large-text-today")
        app.reach(button(app, starting: "Ngữ pháp mới, 0/1"))
        app.reach(app.buttons["Học bài 13"], above: true).tap()
        XCTAssertTrue(app.buttons["Lật thẻ"].waitForExistence(timeout: 8))
        app.reach(app.buttons["Lật thẻ"])
        capture(app, "card-large-text")
    }

    func testOldPackLeadsToDownload() {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchArguments = ["--htn-uitest", UUID().uuidString]
        app.launch()
        XCTAssertTrue(app.staticTexts["Đăng nhập để tải bài học"].waitForExistence(timeout: 10))
        app.buttons["Đăng nhập"].tap()
        XCTAssertTrue(app.tabBars.buttons["Tôi"].isSelected)
        app.installSample()
        app.openReview()
        app.buttons["Ôn thẻ"].tap()
        rate(app, "Được", next: "Thẻ 2 /")
        app.buttons["Để sau"].tap()
        app.tabBars.buttons["Sân ga"].tap()
        XCTAssertTrue(app.staticTexts["Học liệu trên máy chưa chia bài"].waitForExistence(timeout: 5))
        XCTAssertTrue(text(app, containing: "Đang làm dở, thẻ 2/").exists)
        capture(app, "station-old-pack")
        app.buttons["Làm tiếp"].tap()
        XCTAssertTrue(text(app, containing: "Thẻ 2 /").waitForExistence(timeout: 5))
    }

    func testJumpAcrossLinesOfflineAndBack() {
        let app = course("-htn-theme", "dark")
        XCTAssertTrue(app.buttons["Học bài 13"].waitForExistence(timeout: 10))
        app.buttons["Học bài 13"].tap()
        rate(app, "Được", next: "Thẻ 2 / 8")
        app.buttons["Để sau"].tap()
        XCTAssertTrue(app.buttons["Học tiếp bài 13"].waitForExistence(timeout: 5))
        app.tabBars.buttons["Lộ trình"].tap()
        XCTAssertTrue(app.buttons["Bài 13, Điều mình muốn, đang học, 8%"].waitForExistence(timeout: 5))
        capture(app, "roadmap")
        button(app, starting: "Tuyến N4").tap()
        app.buttons["Bài 26, Giải thích lý do, chưa học"].tap()
        XCTAssertTrue(app.staticTexts["Đã học 0/12 mục, 0%"].waitForExistence(timeout: 5))
        capture(app, "lesson")
        app.reach(app.buttons["Học bài này"]).tap()
        // One of the day's eight new items was already used in lesson 13.
        rate(app, "Được", next: "Thẻ 2 / 7")
        app.buttons["Để sau"].tap()
        app.tabBars.buttons["Sân ga"].tap()
        XCTAssertTrue(app.staticTexts["Bạn đang ở N4, bài 26"].waitForExistence(timeout: 5))
        XCTAssertTrue(text(app, containing: "Đang giữ chỗ ở N5 bài 13").exists)
        capture(app, "station-held")

        app.terminate()
        app.launch()
        XCTAssertTrue(app.staticTexts["Bạn đang ở N4, bài 26"].waitForExistence(timeout: 10))
        app.reach(app.buttons["Quay lại bài 13"]).tap()
        XCTAssertTrue(app.staticTexts["Bạn đang ở N5, bài 13"].waitForExistence(timeout: 5))
        XCTAssertFalse(text(app, containing: "Đang giữ chỗ").exists)
        app.tabBars.buttons["Tôi"].tap()
        XCTAssertTrue(app.staticTexts["2 lượt chờ đồng bộ"].waitForExistence(timeout: 5))
    }

    func testKnownLessonCanBeUndone() {
        let app = course()
        app.tabBars.buttons["Lộ trình"].tap()
        let stop = app.buttons["Bài 14, Nhờ vả, chưa học"]
        XCTAssertTrue(stop.waitForExistence(timeout: 10))
        stop.tap()
        app.reach(app.buttons["Tôi đã biết bài này"]).tap()
        XCTAssertTrue(app.buttons["Đánh dấu đã biết"].waitForExistence(timeout: 5))
        app.buttons["Đánh dấu đã biết"].tap()
        XCTAssertTrue(app.staticTexts["Đã học 12/12 mục, 100%"].waitForExistence(timeout: 5))
        XCTAssertFalse(app.buttons["Học bài này"].exists)
        app.reach(app.buttons["Bỏ đánh dấu đã biết"]).tap()
        XCTAssertTrue(app.staticTexts["Đã học 0/12 mục, 0%"].waitForExistence(timeout: 5))
        app.navigationBars.buttons.element(boundBy: 0).tap()
        app.reach(app.buttons["Bảng chữ, Hiragana và Katakana"]).tap()
        XCTAssertTrue(app.buttons["Nghe あ, a"].waitForExistence(timeout: 5))
        app.buttons["Katakana"].tap()
        app.reach(app.buttons["Nghe シャ, sha"]).tap()
        app.reach(app.buttons["Bắt đầu đố"], above: true).tap()
        XCTAssertTrue(app.staticTexts["Đúng 0/0"].waitForExistence(timeout: 5))
        capture(app, "kana")
    }

    func testLessonSessionFinishesAndCounts() {
        let app = course()
        XCTAssertTrue(app.buttons["Học bài 13"].waitForExistence(timeout: 10))
        app.buttons["Học bài 13"].tap()
        XCTAssertTrue(app.staticTexts["Thẻ 1 / 8"].waitForExistence(timeout: 8))
        XCTAssertFalse(text(app, containing: "giây").exists)
        for n in 1...8 { rate(app, "Được", next: n < 8 ? "Thẻ \(n + 1) / 8" : "Hoàn thành!") }
        capture(app, "finished")
        app.reach(app.buttons["Về Sân ga"]).tap()
        for row in ["Từ mới bài 13, 5/5", "Kanji mới, 2/2", "Ngữ pháp mới, 1/1"] {
            XCTAssertTrue(button(app, starting: row).waitForExistence(timeout: 5), row)
        }
        capture(app, "station-done")
        app.tabBars.buttons["Tôi"].tap()
        XCTAssertTrue(app.staticTexts["8 lượt chờ đồng bộ"].waitForExistence(timeout: 5))
    }

    func testQuickCheckOffersToMark() {
        let app = course("-htn-theme", "dark")
        func check(_ lesson: String, _ ratings: [String]) {
            app.tabBars.buttons["Lộ trình"].tap()
            button(app, starting: lesson).tap()
            app.reach(app.buttons["Kiểm tra nhanh 10 câu"]).tap()
            for (i, rating) in ratings.enumerated() { rate(app, rating, next: i < 9 ? "Thẻ \(i + 2) / 10" : "Hoàn thành!") }
        }
        check("Bài 15, ", Array(repeating: "Quên", count: 3) + Array(repeating: "Được", count: 7))
        XCTAssertTrue(app.staticTexts["Bạn nhớ 7/10."].waitForExistence(timeout: 5))
        XCTAssertFalse(app.buttons["Đánh dấu đã biết"].exists)
        app.reach(app.buttons["Về Sân ga"]).tap()
        XCTAssertTrue(app.staticTexts["Bạn đang ở N5, bài 13"].waitForExistence(timeout: 5))

        app.tabBars.buttons["Lộ trình"].tap()
        app.navigationBars.buttons.element(boundBy: 0).tap()
        check("Bài 14, ", Array(repeating: "Được", count: 10))
        XCTAssertTrue(app.staticTexts["Bạn nhớ 10/10. Đánh dấu cả bài 14 là đã biết?"].waitForExistence(timeout: 5))
        capture(app, "check")
        app.reach(app.buttons["Đánh dấu đã biết"]).tap()
        XCTAssertTrue(app.staticTexts["Đã đánh dấu bài 14 là đã biết."].waitForExistence(timeout: 5))
        app.reach(app.buttons["Về Sân ga"]).tap()
        XCTAssertTrue(app.staticTexts["Bạn đang ở N5, bài 13"].waitForExistence(timeout: 5))
        app.tabBars.buttons["Lộ trình"].tap()
        app.navigationBars.buttons.element(boundBy: 0).tap()
        XCTAssertTrue(app.buttons["Bài 14, Nhờ vả, đã xong"].waitForExistence(timeout: 5))
    }

    func testNothingDueOffersLesson() {
        let app = course()
        app.openReview()
        XCTAssertTrue(app.staticTexts["Hôm nay đã hết thẻ đến hạn."].waitForExistence(timeout: 5))
        XCTAssertTrue(app.buttons["Tất cả, 0 thẻ"].isSelected)
        capture(app, "nothing-due")
        app.buttons["Học bài 13"].tap()
        XCTAssertTrue(app.staticTexts["Thẻ 1 / 8"].waitForExistence(timeout: 8))
        capture(app, "card-front")
        app.buttons["Lật thẻ"].tap()
        XCTAssertTrue(app.buttons["Quên"].waitForExistence(timeout: 5))
        capture(app, "card-back")
    }

    func testAttentionNamesTheForgottenItem() {
        let app = course()
        XCTAssertTrue(app.buttons["Học bài 13"].waitForExistence(timeout: 10))
        app.buttons["Học bài 13"].tap()
        rate(app, "Quên", next: "Thẻ 2 / 8")
        app.buttons["Để sau"].tap()
        app.openReview()
        app.reach(app.buttons["Cần chú ý"]).tap()
        let item = button(app, starting: "買い物, mua sắm, Ôn lại bằng một câu khác")
        app.reach(item)
        XCTAssertEqual(app.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", "-unit")).count, 0)
        XCTAssertEqual(app.buttons.matching(NSPredicate(format: "label CONTAINS %@", "-unit")).count, 0)
        capture(app, "review")
        item.tap()
        XCTAssertTrue(app.navigationBars["買い物"].waitForExistence(timeout: 5))
        app.reach(app.buttons["Xem bốn mức"]).tap()
        for label in ["Quên · ", "Khó · ", "Được · ", "Dễ · "] {
            XCTAssertTrue(app.staticTexts.matching(NSPredicate(format: "label BEGINSWITH %@", label)).firstMatch.waitForExistence(timeout: 3), label)
        }
        for old in ["Học lại · ", "Tốt · "] {
            XCTAssertFalse(app.staticTexts.matching(NSPredicate(format: "label BEGINSWITH %@", old)).firstMatch.exists)
        }
    }

    func testUnfinishedSessionExplainsTheBlockedUpdate() {
        let app = course()
        XCTAssertTrue(app.buttons["Học bài 13"].waitForExistence(timeout: 10))
        app.buttons["Học bài 13"].tap()
        rate(app, "Được", next: "Thẻ 2 / 8")
        app.buttons["Để sau"].tap()
        app.tabBars.buttons["Tôi"].tap()
        let reason = app.staticTexts["Bạn đang làm dở một phiên, thẻ 2/8. Làm xong phiên này rồi mới đổi được học liệu."]
        app.reach(reason)
        capture(app, "blocked-update")
        XCTAssertFalse(app.buttons["Cập nhật học liệu…"].exists)
        XCTAssertFalse(app.buttons["Khôi phục bản trước"].exists)
        app.reach(app.buttons["Làm tiếp"]).tap()
        XCTAssertTrue(app.staticTexts["Thẻ 2 / 8"].waitForExistence(timeout: 8))
    }

    func testMiniTestEarnsAStampThatStays() {
        let app = course()
        // Answers of the ten questions of lesson 13 in the fixture.
        let words = ["買い物": "mua sắm", "食堂": "nhà ăn", "美術館": "bảo tàng mỹ thuật", "週末": "cuối tuần", "川": "sông"]
        let pictures = ["買い物", "食堂", "川", "結婚"]
        let choices = ["しょくどう", "びじゅつかん", "しゅうまつ", "けっこん", "おまつり"]
        let typed = ["kaimono", "ichiba", "sanpo"]
        app.tabBars.buttons["Lộ trình"].tap()
        XCTAssertTrue(button(app, starting: "Bài 13, ").waitForExistence(timeout: 10))
        button(app, starting: "Bài 13, ").tap()
        for part in ["Từ vựng, 0/9 đã học", "Kanji, 0/2 đã học", "Ngữ pháp, 0/1 đã học"] { XCTAssertTrue(app.reach(app.buttons[part]).exists) }
        app.buttons["Kanji, 0/2 đã học"].tap()
        XCTAssertTrue(app.staticTexts["Kanji của bài"].waitForExistence(timeout: 5))
        app.reach(app.buttons["Làm mini test"]).tap()

        func next(_ label: String) {
            let button = app.buttons[label]
            XCTAssertTrue(button.waitForExistence(timeout: 5), "\(label)\n\(app.debugDescription)")
            button.tap()
        }
        XCTAssertTrue(app.staticTexts["Nối từ với nghĩa"].waitForExistence(timeout: 5))
        for (word, meaning) in words { app.reach(app.buttons[word]).tap(); app.reach(app.buttons[meaning]).tap() }
        next("Câu tiếp")
        XCTAssertTrue(app.staticTexts["Nối hình với từ"].waitForExistence(timeout: 5))
        for (row, word) in pictures.enumerated() { app.reach(app.buttons["Hình \(row + 1)"]).tap(); app.reach(app.buttons[word]).tap() }
        next("Câu tiếp")
        for (index, reading) in choices.prefix(4).enumerated() {
            if index == 0 {
                // A miss counts once. The learner may try again at once.
                app.reach(app.buttons["しょくとう"]).tap()
                XCTAssertTrue(app.staticTexts["Chưa đúng. Đáp án:"].waitForExistence(timeout: 5))
                capture(app, "mini-test-wrong")
                next("Làm lại câu này")
            }
            app.reach(app.buttons[reading]).tap()
            next("Câu tiếp")
        }
        for (index, answer) in typed.enumerated() {
            let field = app.textFields["Cách đọc"]
            XCTAssertTrue(field.waitForExistence(timeout: 5))
            if index == 1 { field.tap() }
            field.typeText(answer + "\n")
            next("Câu tiếp")
        }
        app.reach(app.buttons[choices[4]]).tap()
        next("Xem kết quả")
        XCTAssertTrue(app.staticTexts["9/10 câu đúng"].waitForExistence(timeout: 5))
        XCTAssertTrue(app.buttons["Ôn các từ vừa sai"].exists)
        app.buttons["Đóng dấu"].tap()
        let stamp = app.descendants(matching: .any).matching(NSPredicate(format: "label BEGINSWITH %@", "Dấu ga bài 13")).firstMatch
        XCTAssertTrue(stamp.waitForExistence(timeout: 5))
        Thread.sleep(forTimeInterval: 1.2)
        capture(app, "mini-test-stamp")

        // The misses open as normal cards.
        app.reach(app.buttons["Ôn các từ vừa sai"]).tap()
        XCTAssertTrue(app.staticTexts["Thẻ 1 / 1"].waitForExistence(timeout: 8))
        app.buttons["Để sau"].tap()
        app.reach(app.buttons["Về bài 13"], above: true).tap()
        XCTAssertTrue(app.reach(app.buttons["Làm lại"]).exists)
        app.navigationBars.buttons.element(boundBy: 0).tap()
        XCTAssertTrue(app.buttons["Bài 13, Điều mình muốn, đang học, 0%, có dấu ga"].waitForExistence(timeout: 5))
        capture(app, "roadmap-stamp")
        app.terminate()
        app.launch()
        app.tabBars.buttons["Lộ trình"].tap()
        XCTAssertTrue(app.buttons["Bài 13, Điều mình muốn, đang học, 0%, có dấu ga"].waitForExistence(timeout: 10))
        app.tabBars.buttons["Tôi"].tap()
        XCTAssertTrue(app.staticTexts["0 lượt chờ đồng bộ"].waitForExistence(timeout: 5))
    }

    func testReadingsAndThemeCanBeChanged() {
        let app = course("-htn-theme", "light")
        app.tabBars.buttons["Lộ trình"].tap()
        XCTAssertTrue(button(app, starting: "Bài 13, ").waitForExistence(timeout: 10))
        button(app, starting: "Bài 13, ").tap()
        app.reach(app.buttons["Ẩn"]).tap()
        capture(app, "lesson-no-readings")
        app.buttons["Luôn hiện"].tap()
        XCTAssertTrue(app.buttons["Luôn hiện"].isSelected)
        capture(app, "lesson-all-readings")
        app.tabBars.buttons["Tôi"].tap()
        XCTAssertTrue(app.navigationBars.buttons["Đổi sang nền tối"].waitForExistence(timeout: 5))
    }
}
