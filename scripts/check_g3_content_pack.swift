import Foundation

struct Source: Decodable {
    let field: String
    let sourceId: String
    let upstreamKey: String
    let license: String
    let attribution: String

    var trace: String {
        [field, sourceId, upstreamKey, license, attribution].joined(separator: ":")
    }
}

struct Entry: Decodable {
    let itemId: String
    let senseId: String
    let unitId: String
    let revisionId: String
    let wording: String
    let status: String
    let sources: [Source]

    var trace: String {
        [itemId, senseId, unitId, revisionId, wording, status, sources.map { $0.trace }.joined(separator: ",")]
            .joined(separator: "|")
    }
}

struct Transition: Decodable {
    let kind: String
    let fromVersion: Int
    let fromSenseId: String
    let toSenseId: String
}

struct Pack: Decodable {
    let version: Int
    let entries: [Entry]
    let transitions: [Transition]
}

struct Event: Decodable {
    let eventId: String
    let contentVersion: Int
    let memoryUnitId: String

    func history(in packs: [Pack]) -> Entry? {
        packs.first { $0.version == contentVersion }?
            .entries.first { $0.unitId == memoryUnitId }
    }
}

let folder = URL(fileURLWithPath: CommandLine.arguments[1], isDirectory: true)
let decoder = JSONDecoder()
func read<T: Decodable>(_ name: String, as type: T.Type) throws -> T {
    let data = try Data(contentsOf: folder.appendingPathComponent(name))
    return try decoder.decode(type, from: data)
}

let v1 = try read("v1.json", as: Pack.self)
let v2 = try read("v2.json", as: Pack.self)
let pending = try read("outbox.json", as: [Event].self)
for pack in [v1, v2] {
    print("pack|\(pack.version)")
    for entry in pack.entries {
        print(entry.trace)
    }
}
for link in v2.transitions {
    print("\(link.kind)|\(link.fromVersion)|\(link.fromSenseId)|\(link.toSenseId)")
}
for event in pending {
    for packs in [[v1], [v1, v2]] {
        print("\(event.eventId)|\(event.history(in: packs)?.trace ?? "missing")")
    }
}
