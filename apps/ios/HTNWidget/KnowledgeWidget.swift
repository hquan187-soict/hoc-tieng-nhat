import SwiftUI
import WidgetKit

struct KnowledgeEntry: TimelineEntry { let date: Date }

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
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "htn-knowledge", provider: KnowledgeProvider()) { _ in
            VStack(alignment: .leading, spacing: 6) {
                Text("Học Tiếng Nhật").font(.caption)
                Text("架空猫 nghĩa là gì?").font(.headline)
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
            .containerBackground(.fill.tertiary, for: .widget)
            .widgetURL(URL(string: "htn://knowledge/offline-starter"))
        }
        .configurationDisplayName("Câu hỏi tiếng Nhật")
        .description("Mở một câu hỏi có sẵn trên iPhone.")
        .supportedFamilies([.systemSmall, .systemMedium])
    }
}
