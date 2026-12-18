import XCTest

final class OfflineUITests: XCTestCase {
    @MainActor
    func testLoginAppearance() {
        let app = XCUIApplication()
        for theme in ["light", "dark"] {
            app.launchArguments = ["--htn-uitest", UUID().uuidString, "-htn-theme", theme]
            app.launch()
            app.tabBars.buttons["Cá nhân"].tap()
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
            app.tabBars.buttons["Cá nhân"].tap()
            let email = app.textFields["Email"]
            XCTAssertTrue(email.waitForExistence(timeout: 8))
            enterFixtureEmail(email)
            let password = app.secureTextFields["Mật khẩu"]
            password.tap()
            password.typeText(credentials["password"]!)
            app.buttons["Đăng nhập"].tap()
            XCTAssertTrue(app.staticTexts["Đã cập nhật lịch sử."].waitForExistence(timeout: 12))
            app.tabBars.buttons["Ôn tập"].tap()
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
        XCTAssertTrue(undo.isHittable)
        undo.tap()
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
        app.tabBars.buttons["Cá nhân"].tap()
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
            app.tabBars.buttons["Cá nhân"].tap()
            app.buttons["Đồng bộ ngay"].tap()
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

        app.tabBars.buttons["Học"].tap()
        app.buttons["Tải bản học liệu mới nhất"].tap()
        XCTAssertTrue(app.staticTexts["Đã xác minh gói và lưu trên iPhone."].waitForExistence(timeout: 12))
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

        app.tabBars.buttons["Học"].tap()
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

        app.tabBars.buttons["Học"].tap()
        choose("Nghe và chọn")
        start()
        XCTAssertTrue(app.staticTexts["Nghe từ giả."].waitForExistence(timeout: 5))
        app.buttons["Nghe tiếng Nhật"].tap()
        let voiceMissing = app.staticTexts["Thiết bị chưa có giọng tiếng Nhật."].exists
        app.navigationBars.buttons.element(boundBy: 0).tap()
        synchronize()
        let afterListening = try await api("sync/snapshot", token: token)
        XCTAssertEqual(afterListening as NSDictionary, beforeListening as NSDictionary)
        let after = try await memory()
        XCTAssertEqual(after as NSDictionary, assisted as NSDictionary)

        app.tabBars.buttons["Ôn tập"].tap()
        let unit = app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", "p09-ios-recall, Đến hạn")).firstMatch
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
            app.tabBars.buttons["Cá nhân"].tap()
            let email = app.textFields["Email"]
            XCTAssertTrue(email.waitForExistence(timeout: 8))
            enterFixtureEmail(email)
            let password = app.secureTextFields["Mật khẩu"]
            password.tap()
            password.typeText("fixture-only")
            app.buttons["Đăng nhập"].tap()
            XCTAssertTrue(app.staticTexts["Đã cập nhật lịch sử."].waitForExistence(timeout: 12))
            app.tabBars.buttons["Ôn tập"].tap()
        }

        func reveal(_ element: XCUIElement) {
            for _ in 0..<5 where !element.isHittable { app.swipeUp() }
            XCTAssertTrue(element.isHittable, "Expected \(element)\n\(app.debugDescription)")
        }

        func goal(_ percent: Int) -> XCUIElement {
            app.steppers["Mục tiêu ghi nhớ \(percent)%"]
        }

        func date(_ milliseconds: Int64) -> String {
            Date(timeIntervalSince1970: Double(milliseconds) / 1000)
                .formatted(.dateTime.year().month(.abbreviated).day().hour().minute().locale(Locale(identifier: "vi_VN")))
        }

        func checkPreview(due: Int64, preview: [Int64], reviews: Int) {
            let summary = app.buttons["fixture-unit, Đến hạn " + date(due)]
            reveal(summary)
            summary.tap()
            let disclosure = app.buttons["Xem bốn mức"]
            XCTAssertTrue(disclosure.waitForExistence(timeout: 5))
            XCTAssertTrue(app.staticTexts["Tốt · " + date(preview[2])].exists)
            disclosure.tap()
            for (rating, time) in zip(["Học lại", "Khó", "Tốt", "Dễ"], preview) {
                reveal(app.staticTexts[rating + " · " + date(time)].firstMatch)
            }
            reveal(app.staticTexts["0 sai · 0 có gợi ý · \(reviews) lượt gọi nhớ"])
            app.navigationBars.buttons.element(boundBy: 0).tap()
        }

        let oldDue: Int64 = 1769342400000
        let defaultPreview: [Int64] = [1768047000000, 1770724800000, 1771416000000, 1772798400000]
        let savedPreview: [Int64] = [1768047000000, 1768651200000, 1768824000000, 1769083200000]
        login()
        let stepper = app.steppers.firstMatch
        reveal(goal(90))
        checkPreview(due: oldDue, preview: defaultPreview, reviews: 3)
        for _ in 0..<4 where !stepper.isHittable { app.swipeDown() }
        let increment = stepper.buttons["Increment"]
        reveal(increment)
        for _ in 90..<97 { increment.tap() }
        XCTAssertTrue(goal(97).exists)
        let save = app.buttons["Lưu mục tiêu"]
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
        app.tabBars.buttons["Cá nhân"].tap()
        let sync = app.buttons["Đồng bộ ngay"]
        reveal(sync)
        sync.tap()
        XCTAssertTrue(app.staticTexts["Đã cập nhật lịch sử."].waitForExistence(timeout: 12))
        app.tabBars.buttons["Ôn tập"].tap()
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
            enterFixtureEmail(email)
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

    @MainActor
    func testOfflineExerciseSyncsExactlyOnceAfterRelaunch() async throws {
        continueAfterFailure = false
        let app = XCUIApplication()
        let offline = ["--htn-uitest", UUID().uuidString]
        let online = offline + ["--htn-uitest-loopback"]
        let account = app.tabBars.buttons["Cá nhân"]
        let study = app.tabBars.buttons["Học"]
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
        study.tap()
        app.buttons["Tải bản học liệu mới nhất"].tap()
        XCTAssertTrue(app.staticTexts["Đã xác minh gói và lưu trên iPhone."].waitForExistence(timeout: 12))

        app.terminate()
        app.launchArguments = offline
        app.launch()
        XCTAssertTrue(app.staticTexts["Ngoại tuyến"].waitForExistence(timeout: 8))
        account.tap()
        XCTAssertTrue(emptyQueue.exists)
        XCTAssertTrue(app.buttons["Đồng bộ ngay"].exists)
        study.tap()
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
        XCTAssertTrue(app.staticTexts["Ngoại tuyến"].waitForExistence(timeout: 8))
        account.tap()
        XCTAssertTrue(waiting.waitForExistence(timeout: 5))
        study.tap()
        let pendingReview = app.staticTexts["Chờ đồng bộ"]
        for _ in 0..<4 where !pendingReview.isHittable { app.swipeUp() }
        XCTAssertTrue(pendingReview.isHittable)
        XCTAssertEqual(app.staticTexts.matching(NSPredicate(format: "label BEGINSWITH %@", "Đúng độc lập · Bản ")).count, 1)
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
        let account = app.tabBars.buttons["Cá nhân"]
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

    func testExportWriteFailureKeepsPackAndCanRetry() {
        continueAfterFailure = false
        let app = XCUIApplication()
        let id = UUID().uuidString
        app.launchArguments = ["--htn-uitest", id]
        app.launchEnvironment = ["HTN_UI_TEST_EXPORT": "htn-e09-fixture-" + id, "HTN_UI_TEST_FAIL_EXPORT": "1"]
        app.launch()
        app.tabBars.buttons["Học"].tap()
        app.buttons["Cài gói thử P08"].tap()
        let pack = app.staticTexts.matching(NSPredicate(format: "label BEGINSWITH %@", "Bản ")).firstMatch
        XCTAssertTrue(pack.waitForExistence(timeout: 8))
        let packLabel = pack.label
        let export = app.buttons["Xuất gói ra Tệp"]
        let error = app.staticTexts["Chưa lưu được gói học liệu vào Tệp. Thử lại."]
        let saved = app.staticTexts["Đã lưu gói học liệu vào Tệp."]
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

        export.tap()
        if !error.waitForExistence(timeout: 2) { saveLocally() }
        XCTAssertTrue(error.waitForExistence(timeout: 10))
        XCTAssertFalse(saved.exists)
        XCTAssertEqual(pack.label, packLabel)
        let evidence = XCTAttachment(screenshot: app.screenshot())
        evidence.name = "E09-03 synthetic file write failure"
        evidence.lifetime = .keepAlways
        add(evidence)

        app.terminate()
        app.launchEnvironment.removeValue(forKey: "HTN_UI_TEST_FAIL_EXPORT")
        app.launch()
        app.tabBars.buttons["Học"].tap()
        XCTAssertTrue(pack.waitForExistence(timeout: 8))
        XCTAssertEqual(pack.label, packLabel)
        export.tap()
        saveLocally()
        XCTAssertTrue(saved.waitForExistence(timeout: 8))
        XCTAssertFalse(error.exists)
        XCTAssertEqual(pack.label, packLabel)
        print("PASS E09-03 fixture export htn-e09-fixture-\(id)")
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

    func testPublishedCatalogOffline() {
        continueAfterFailure = false
        let app = XCUIApplication()
        let offline = ["--htn-uitest", UUID().uuidString]
        app.launchArguments = offline + ["--htn-uitest-loopback"]
        app.launch()
        let tabs = app.tabBars.buttons
        tabs["Cá nhân"].tap()
        let email = app.textFields["Email"]
        XCTAssertTrue(email.waitForExistence(timeout: 8))
        enterFixtureEmail(email)
        let password = app.secureTextFields["Mật khẩu"]
        password.tap()
        password.typeText("fixture-only")
        app.buttons["Đăng nhập"].tap()
        XCTAssertTrue(app.staticTexts["Đã cập nhật lịch sử."].waitForExistence(timeout: 15))
        tabs["Học"].tap()
        app.buttons["Tải bản học liệu mới nhất"].tap()
        XCTAssertTrue(app.staticTexts["Đã xác minh gói và lưu trên iPhone."].waitForExistence(timeout: 240))
        app.terminate()
        app.launchArguments = offline
        app.launch()
        XCTAssertTrue(app.staticTexts["Ngoại tuyến"].waitForExistence(timeout: 15))
        tabs["Học"].tap()
        XCTAssertTrue(app.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", "4820 mục")).firstMatch.waitForExistence(timeout: 15))
        app.buttons["Playlist ngoại tuyến"].tap()
        let play = app.buttons["Phát"]
        XCTAssertTrue(play.waitForExistence(timeout: 10))
        play.tap()
        XCTAssertTrue(app.staticTexts["Đang phát ngoại tuyến"].waitForExistence(timeout: 10))
        XCTAssertTrue(app.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", "-listening-")).firstMatch.exists)
        app.buttons["Dừng"].tap()
        app.buttons["n3-listening-001"].tap()
        let sentence = app.buttons["金額の確認は済みましたが、まだです。"]
        XCTAssertTrue(sentence.waitForExistence(timeout: 8))
        sentence.tap()
        XCTAssertTrue(app.staticTexts["0:02"].waitForExistence(timeout: 5))
        app.buttons["Phát"].tap()
        XCTAssertTrue(app.buttons["Tạm dừng"].waitForExistence(timeout: 5))
        app.buttons["Tạm dừng"].tap()
        tabs["Ôn tập"].tap()
        app.buttons["3 phút"].tap()
        XCTAssertTrue(app.buttons["Lật thẻ"].waitForExistence(timeout: 10))
        app.buttons["Lật thẻ"].tap()
        app.buttons["Được"].tap()
        XCTAssertTrue(app.staticTexts.matching(NSPredicate(format: "label BEGINSWITH %@", "Thẻ 2 /")).firstMatch.waitForExistence(timeout: 10))
        app.buttons["Để sau"].tap()
        tabs["Cá nhân"].tap()
        app.buttons["Đăng xuất"].tap()
        XCTAssertTrue(app.staticTexts["Đã thoát trên máy."].waitForExistence(timeout: 10))
        tabs["Học"].tap()
        XCTAssertTrue(app.staticTexts["Chưa tải học liệu."].waitForExistence(timeout: 10))
        XCTAssertFalse(app.buttons["Xuất gói ra Tệp"].exists)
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
        XCTAssertTrue(app.buttons["Được"].waitForExistence(timeout: 5))
        app.buttons["Được"].tap()
        let second = app.staticTexts.matching(NSPredicate(format: "label BEGINSWITH %@", "Thẻ 2 /")).firstMatch
        XCTAssertTrue(second.waitForExistence(timeout: 5))
        app.buttons["Lật thẻ"].tap()
        XCTAssertTrue(app.buttons["Quên"].waitForExistence(timeout: 5))
        app.terminate()

        app.launch()
        XCTAssertTrue(app.buttons["Tiếp tục phiên"].waitForExistence(timeout: 8))
        app.buttons["Tiếp tục phiên"].tap()
        XCTAssertTrue(second.waitForExistence(timeout: 5))
        XCTAssertTrue(app.buttons["Quên"].exists)
        app.buttons["Quên"].tap()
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

extension OfflineUITests {
    func testP10ForecastUsesOfflineReviewWithoutQueuingAnything() {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchArguments = ["--htn-uitest", UUID().uuidString]
        app.launch()
        let tabs = app.tabBars
        tabs.buttons["Học"].tap()
        let sample = app.buttons["Cài gói thử P08"]
        XCTAssertTrue(sample.waitForExistence(timeout: 8))
        sample.tap()
        XCTAssertTrue(app.staticTexts["Đã cài gói giả trên máy."].waitForExistence(timeout: 8))
        tabs.buttons["Ôn tập"].tap()
        app.buttons["1 phút"].tap()
        XCTAssertTrue(app.buttons["Lật thẻ"].waitForExistence(timeout: 8))
        app.buttons["Lật thẻ"].tap()
        XCTAssertTrue(app.buttons["Được"].waitForExistence(timeout: 5))
        app.buttons["Được"].tap()
        let second = app.staticTexts.matching(NSPredicate(format: "label BEGINSWITH %@", "Thẻ 2 /")).firstMatch
        XCTAssertTrue(second.waitForExistence(timeout: 5))
        app.buttons["Để sau"].tap()
        tabs.buttons["Hôm nay"].tap()
        let forecast = app.buttons["Dự báo tải ôn"]
        if !forecast.isHittable { app.swipeUp() }
        XCTAssertTrue(forecast.waitForExistence(timeout: 8))
        forecast.tap()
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
        tabs.buttons["Cá nhân"].tap()
        XCTAssertTrue(app.staticTexts["1 lượt chờ đồng bộ"].exists)
    }
}

extension OfflineUITests {
    func testP11ListeningPlaysBundledAudioAndChecksDictationOffline() {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchArguments = ["--htn-uitest", UUID().uuidString]
        app.launch()
        XCTAssertTrue(app.staticTexts["Ngoại tuyến"].waitForExistence(timeout: 8))
        XCTAssertTrue(app.staticTexts["0 lượt chờ đồng bộ"].exists)
        app.tabBars.buttons["Học"].tap()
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
        app.tabBars.buttons["Hôm nay"].tap()
        XCTAssertTrue(app.staticTexts["0 lượt chờ đồng bộ"].waitForExistence(timeout: 5))
    }
}
