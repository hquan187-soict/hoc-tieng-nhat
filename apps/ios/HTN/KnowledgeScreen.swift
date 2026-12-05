import HTNCore
import SwiftUI

struct KnowledgeScreen: View {
    let account: MemoryAccount?
    @State private var store: ContentPackStore?
    @State private var pack: KnowledgePack?
    @State private var query = ""
    @State private var status = ""
    @State private var busy = false

    private let client = ContentPackClient(origin: htnAPIOrigin)

    var body: some View {
        NavigationStack {
            List {
                Section("Học liệu trên thiết bị") {
                    if let pack { Text("Bản học liệu \(pack.version)") }
                    else { Text("Chưa tải học liệu.") }
                    Button("Tải bản học liệu mới nhất") { Task { await refresh() } }
                        .disabled(busy || store == nil)
                    if pack != nil {
                        Button("Khôi phục bản trước") { Task { await rollback() } }
                            .disabled(busy)
                    }
                    if busy { ProgressView("Đang tải…") }
                    if !status.isEmpty { Text(status).foregroundStyle(.secondary) }
                }
                if let pack {
                    ExerciseLibrary(pack: pack, content: store, account: account)
                        .id(account?.local.sessionId)
                    Section("Kết quả") {
                        let matches = pack.search(query)
                        if matches.isEmpty { Text("Không tìm thấy học liệu phù hợp.") }
                        ForEach(matches) { entry in
                            NavigationLink {
                                KnowledgeDetail(entry: entry, entries: pack.entries)
                            } label: {
                                VStack(alignment: .leading, spacing: 4) {
                                    JapaneseText([JapaneseSegment(entry.text)], furigana: false)
                                    Text(entry.senses.map(\.meaning).joined(separator: " · "))
                                        .foregroundStyle(.secondary)
                                }
                            }
                        }
                    }
                }
            }
            .searchable(text: $query, prompt: "Kana, romaji hoặc tiếng Việt")
            .navigationTitle("Học")
            .task {
                guard store == nil else { return }
                do {
                    let folder = try FileManager.default.url(for: .applicationSupportDirectory, in: .userDomainMask,
                                                             appropriateFor: nil, create: true)
                    let content = ContentPackStore(file: folder.appendingPathComponent("active-content.json"))
                    store = content
                    pack = try await content.active()
                } catch {
                    status = "Chưa đọc được bản học liệu trên máy."
                }
            }
        }
    }

    private func refresh() async {
        guard let store else { return }
        busy = true
        status = ""
        defer { busy = false }
        do { pack = try await store.install(client.download()) }
        catch ContentPackError.noPack { status = "Chưa có bản học liệu được phát hành." }
        catch { status = "Chưa tải được học liệu mới. Bạn có thể dùng bản đã lưu trên máy." }
    }

    private func rollback() async {
        guard let store else { return }
        busy = true
        status = ""
        defer { busy = false }
        do {
            if let restored = try await store.rollback() { pack = restored }
            else { status = "Chưa có bản trước để khôi phục." }
        } catch { status = "Chưa khôi phục được. Bản đang dùng vẫn được giữ." }
    }
}

private struct KnowledgeDetail: View {
    let entry: KnowledgeEntry
    let entries: [KnowledgeEntry]

    var body: some View {
        List {
            Section("Cách đọc") {
                JapaneseText([JapaneseSegment(entry.text)], furigana: false)
                if !entry.readings.isEmpty {
                    JapaneseText([JapaneseSegment(entry.readings.joined(separator: "、"))], furigana: false)
                }
                if !entry.romaji.isEmpty { Text(entry.romaji.joined(separator: ", ")) }
            }
            Section("Nghĩa") {
                Text(entry.level)
                ForEach(entry.senses, id: \.id) { sense in Text(sense.meaning) }
                if !entry.formation.isEmpty { Text(entry.formation) }
            }
            if !entry.relatedIds.isEmpty {
                Section("Liên quan") {
                    ForEach(entries.filter { entry.relatedIds.contains($0.id) }) { related in
                        NavigationLink(related.text) { KnowledgeDetail(entry: related, entries: entries) }
                    }
                }
            }
            Section("Nguồn đã rà soát") {
                Text(entry.source.attribution + " · " + entry.source.license)
                Text(entry.source.url).foregroundStyle(.secondary)
            }
        }
        .navigationTitle(entry.text)
    }
}
