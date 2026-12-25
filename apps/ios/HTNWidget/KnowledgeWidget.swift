import SwiftUI
import WidgetKit

struct KnowledgeEntry: TimelineEntry {
    let date: Date
    let counts = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: "group.dev.hoctiengnhat.app")
        .flatMap { _ in UserDefaults(suiteName: "group.dev.hoctiengnhat.app")?.dictionary(forKey: "progress") as? [String: Int] }
}

struct KnowledgeProvider: TimelineProvider {
    func placeholder(in context: Context) -> KnowledgeEntry { KnowledgeEntry(date: .now) }
    func getSnapshot(in context: Context, completion: @escaping (KnowledgeEntry) -> Void) {
        completion(KnowledgeEntry(date: .now))
    }
    func getTimeline(in context: Context, completion: @escaping (Timeline<KnowledgeEntry>) -> Void) {
        completion(Timeline(entries: [KnowledgeEntry(date: .now)], policy: .never))
    }
}

@main
struct KnowledgeWidget: Widget {
    // Theme's canvas and text; the widget does not link HTNCore.
    private static let paper = color(light: (243, 234, 216), dark: (29, 26, 32))
    private static let ink = color(light: (44, 33, 26), dark: (245, 236, 221))

    private static func color(light: (CGFloat, CGFloat, CGFloat), dark: (CGFloat, CGFloat, CGFloat)) -> Color {
        Color(uiColor: UIColor {
            let (r, g, b) = $0.userInterfaceStyle == .dark ? dark : light
            return UIColor(red: r / 255, green: g / 255, blue: b / 255, alpha: 1)
        })
    }

    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "htn-knowledge", provider: KnowledgeProvider()) { entry in
            VStack(alignment: .leading, spacing: 6) {
                if let counts = entry.counts {
                    Text(counts["lesson"].map { "Bài \($0)" } ?? "Học Tiếng Nhật").font(.headline)
                    Spacer(minLength: 0)
                    Text("\(counts["due"] ?? 0)").font(.largeTitle.bold())
                    Text("thẻ cần ôn").font(.subheadline)
                    HStack(spacing: 4) {
                        Image("icon-flame").resizable().frame(width: 16, height: 16).accessibilityHidden(true)
                        Text("\(counts["streak"] ?? 0) ngày")
                    }.font(.subheadline.bold())
                } else {
                    Text("Học Tiếng Nhật").font(.caption)
                    Text("架空猫 nghĩa là gì?").font(.headline)
                }
            }
            .fontDesign(.rounded)
            .foregroundStyle(Self.ink)
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
            .containerBackground(Self.paper, for: .widget)
            .widgetURL(URL(string: entry.counts == nil ? "htn://knowledge/offline-starter" : "htn://learn/today"))
        }
        .configurationDisplayName("Câu hỏi tiếng Nhật")
        .description("Mở một câu hỏi có sẵn trên iPhone.")
        .supportedFamilies([.systemSmall, .systemMedium])
    }
}
