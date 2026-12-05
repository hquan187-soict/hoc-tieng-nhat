import CryptoKit
import Foundation
@testable import HTNCore
import Testing

private func packFixture() throws -> Data {
    var folder = URL(fileURLWithPath: #filePath).deletingLastPathComponent()
    while folder.path != "/" {
        let file = folder.appendingPathComponent("packages/content/fixtures/p06-exercises.json")
        if let data = try? Data(contentsOf: file) { return data }
        folder.deleteLastPathComponent()
    }
    throw CocoaError(.fileNoSuchFile)
}

@Test func reviewedExerciseBankAndVariantsMatchWeb() async throws {
    let entries = try JSONSerialization.jsonObject(with: packFixture())
    let payload = try JSONSerialization.data(withJSONObject: ["schemaVersion": 1, "version": 3, "entries": entries])
    let digest = SHA256.hash(data: payload).map { String(format: "%02x", $0) }.joined()
    var envelope: [String: Any] = ["schemaVersion": 1, "version": 3, "generation": 1,
                                 "bytes": payload.count, "sha256": digest, "payload": String(decoding: payload, as: UTF8.self)]
    let directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: false)
    defer { try? FileManager.default.removeItem(at: directory) }
    let store = ContentPackStore(file: directory.appendingPathComponent("pack.json"))
    let pack = try await store.install(JSONSerialization.data(withJSONObject: envelope))
    let bank = pack.exercises()
    #expect(Set(bank.map(\.question.kind)) == Set(ExerciseQuestion.Kind.allCases))
    let first = try #require(bank.first)
    #expect(first.id == "p06-3-cat-from-vietnamese")
    #expect(kanaFromRomaji("kakuuneko") == "かくうねこ")
    #expect(kanaFromRomaji("kan'i gakkou shinbun") == "かんい がっこう しんぶん")
    #expect(first.grade(" かくうねこ ", hints: 0) == .correctIndependent)
    #expect(first.grade("架空猫", hints: 1) == .correctAssisted)
    #expect(first.grade("かくねこ", hints: 0) == .incorrect)
    #expect(first.isNearAnswer("かくねこ"))
    #expect(!first.isNearAnswer("あめ"))
    #expect(first.rating(for: .correctIndependent) == 3)
    #expect(first.rating(for: .correctAssisted) == nil)
    #expect(first.rating(for: .incorrect) == 1)
    let listening = try #require(bank.first { $0.question.kind == .listening })
    #expect(listening.question.mode == .recognition)
    #expect(listening.rating(for: .correctIndependent) == nil)

    envelope["invalidQuestionRevisions"] = [first.id]
    let updated = try await store.install(JSONSerialization.data(withJSONObject: envelope))
    #expect(updated.exercises().count == bank.count - 1)
    #expect(updated.exercises(includeInvalid: true).count == bank.count)
    let archived = try await store.archived(version: 3)
    #expect(archived?.invalidQuestionRevisions == [first.id])
}
