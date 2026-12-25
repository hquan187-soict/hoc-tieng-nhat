import HTNCore
import SwiftUI
import UniformTypeIdentifiers

struct LookupScreen: View {
    let pack: KnowledgePack?
    @AppStorage("htn-study-level") private var level = "N5"
    @State private var query = ""

    var body: some View {
        PaperList {
            Section { LevelPicker(level: $level) }
            if let pack {
                Section("Kết quả") {
                    let matches = pack.search(query).filter { $0.level == level }
                    if matches.isEmpty { Text("Không tìm thấy học liệu ở cấp độ này.") }
                    ForEach(matches) { entry in
                        NavigationLink {
                            KnowledgeDetail(entry: entry, entries: pack.entries)
                        } label: {
                            VStack(alignment: .leading, spacing: 4) {
                                JapaneseText([JapaneseSegment(entry.text)], furigana: false)
                                Text(entry.senses.map(\.meaning).joined(separator: " · "))
                                    .foregroundStyle(Paper.muted)
                            }
                        }
                    }
                }
            } else { Text("Chưa tải học liệu.") }
        }
        .searchable(text: $query, placement: .navigationBarDrawer(displayMode: .always), prompt: "Kana, romaji hoặc tiếng Việt")
        .navigationTitle("Tra cứu")
    }
}

struct MaterialsSection: View {
    @ObservedObject var model: OfflineModel
    let open: (StudyStart) -> Void
    @AppStorage("htn-cellular-download") private var cellular = false
    @State private var confirmUpdate = false
    @State private var exported: PackDocument?
    @State private var showExport = false
    @State private var exportStatus = ""

    var body: some View {
        Section("Học liệu trên iPhone") {
            if let pack = model.pack {
                Text("Bản \(pack.version) · \(pack.entries.count) mục · " +
                     Set(pack.entries.map(\.level)).sorted().joined(separator: ", "))
            } else { Text("Chưa tải học liệu.") }
            if let blocked = model.blocked {
                Text(blocked)
                Button("Làm tiếp") { open(.resume) }.buttonStyle(ActionStyle())
            } else {
                Button(model.pack == nil ? "Tải bản học liệu mới nhất" : "Cập nhật học liệu…") {
                    if model.pack == nil { model.startDownload() } else { confirmUpdate = true }
                }.disabled(!model.online || model.downloading)
                .confirmationDialog("Kiểm tra và cài gói mới?", isPresented: $confirmUpdate) {
                    Button("Tải và xác minh") { model.startDownload() }
                } message: { Text("Nếu tải hoặc kiểm tra lỗi, bạn vẫn dùng được bản hiện tại.") }
            }
            Toggle("Cho tải qua dữ liệu di động", isOn: $cellular)
            if model.downloading {
                if let progress = model.packProgress { ProgressView(value: progress) }
                else { ProgressView("Đang tải…") }
                Button("Dừng tải") { model.stopDownload() }
            }
            if !model.packStatus.isEmpty { Text(model.packStatus).foregroundStyle(Paper.muted) }
            if model.pack != nil {
                if model.blocked == nil {
                    Button("Khôi phục bản trước") { Task { await model.rollback() } }.disabled(model.downloading)
                }
                Button("Xuất gói ra Tệp") { Task {
                    exportStatus = ""
                    do {
                        guard let data = try await model.content?.exportActive() else { return }
                        exported = PackDocument(data: data)
                        showExport = true
                    } catch { exportStatus = "Chưa đọc được gói để xuất." }
                } }
                .fileExporter(isPresented: $showExport, document: exported, contentType: .json,
                              defaultFilename: exportFilename) { result in
                    switch result {
                    case .success: exportStatus = "Đã lưu gói học liệu vào Tệp."
                    case .failure: exportStatus = "Chưa lưu được gói học liệu vào Tệp. Thử lại."
                    }
                }
            }
            if !exportStatus.isEmpty { Text(exportStatus).foregroundStyle(Paper.muted) }
            #if DEBUG
            if model.pack == nil {
                Button("Cài gói thử P08") { Task { await model.installSample() } }.disabled(model.downloading)
            }
            #endif
        }
    }

    private var exportFilename: String {
        #if DEBUG
        if let filename = ProcessInfo.processInfo.environment["HTN_UI_TEST_EXPORT"] { return filename }
        #endif
        return "htn-hoc-lieu"
    }
}

private struct PackDocument: FileDocument {
    static var readableContentTypes: [UTType] { [.json] }
    let data: Data
    init(data: Data) { self.data = data }
    init(configuration: ReadConfiguration) throws {
        guard let contents = configuration.file.regularFileContents else { throw CocoaError(.fileReadCorruptFile) }
        data = contents
    }
    func fileWrapper(configuration: WriteConfiguration) throws -> FileWrapper {
        #if DEBUG
        if ProcessInfo.processInfo.environment["HTN_UI_TEST_FAIL_EXPORT"] == "1" {
            throw CocoaError(.fileWriteOutOfSpace)
        }
        #endif
        return FileWrapper(regularFileWithContents: data)
    }
}

struct KnowledgeDetail: View {
    let entry: KnowledgeEntry
    let entries: [KnowledgeEntry]

    var body: some View {
        PaperList {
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
                Text(entry.source.url).foregroundStyle(Paper.muted)
            }
        }
        .navigationTitle(entry.text)
    }
}
