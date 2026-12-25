import SwiftUI
import WidgetKit

struct KnowledgeEntry: TimelineEntry {
    let date: Date
    /// Written by LearningTabs.publish.
    let progress = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: "group.dev.hoctiengnhat.app")
        .flatMap { _ in UserDefaults(suiteName: "group.dev.hoctiengnhat.app")?.dictionary(forKey: "progress") }

    var level: String { progress?["level"] as? String ?? "N5" }
    func count(_ key: String) -> Int { progress?[key] as? Int ?? 0 }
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

/// The station from the app: the lesson hangs on a sign over the platform.
struct StationWidgetView: View {
    // Colours of the app's sign and Theme's lines; the widget does not link HTNCore.
    private static let paper = Color(uiColor: UIColor { $0.userInterfaceStyle == .dark ? rgb(0xF7F1E4) : rgb(0xFFFDF7) })
    private static let ink = Color(uiColor: rgb(0x2C211A))
    private static let muted = Color(uiColor: rgb(0x5D4D40))
    private static let frame = Color(uiColor: rgb(0x4B3F36))
    private static let here = Color(uiColor: rgb(0xD8402F))
    private static let routes: [String: UInt32] = ["N5": 0x6AA417, "N4": 0x35A0D3, "N3": 0xEE7A22]

    private static func rgb(_ value: UInt32) -> UIColor {
        UIColor(red: CGFloat(value >> 16) / 255, green: CGFloat(value >> 8 & 255) / 255, blue: CGFloat(value & 255) / 255, alpha: 1)
    }

    let entry: KnowledgeEntry
    @Environment(\.widgetFamily) private var family
    @Environment(\.widgetRenderingMode) private var mode
    /// A tinted Home Screen paints every filled shape in one colour, so the sign loses its paper there.
    private var painted: Bool { mode == .fullColor }
    private var wide: Bool { family == .systemMedium }

    var body: some View {
        sign
            .fixedSize(horizontal: false, vertical: true)
            .frame(width: wide ? 164 : nil)
            .padding(.horizontal, wide ? 14 : 10)
            .padding(.top, 16)
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
            .fontDesign(.rounded)
            .dynamicTypeSize(...DynamicTypeSize.xLarge)
            .containerBackground(for: .widget) {
                Image("widget-\(wide ? "medium" : "small")-\(entry.level)").resizable().scaledToFill()
            }
            .widgetURL(URL(string: entry.progress == nil ? "htn://knowledge/offline-starter" : "htn://learn/today"))
    }

    private var sign: some View {
        VStack(alignment: .leading, spacing: 0) {
            head.padding(.horizontal, 9).padding(.top, 6).padding(.bottom, 4)
            band
            foot.padding(.horizontal, 9).padding(.top, 3).padding(.bottom, 6)
        }
        .lineLimit(1).minimumScaleFactor(0.7)
        .foregroundStyle(painted ? Self.ink : .primary)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(painted ? Self.paper : .clear)
        .clipShape(RoundedRectangle(cornerRadius: 8))
        .overlay { RoundedRectangle(cornerRadius: 8).strokeBorder(painted ? Self.frame : .primary.opacity(0.5), lineWidth: 2.5) }
        .background(alignment: .top) {
            HStack { hanger; Spacer(); hanger }.padding(.horizontal, 22).offset(y: -18)
        }
        .accessibilityElement(children: .combine)
    }

    private var hanger: some View { (painted ? Self.frame : .primary.opacity(0.5)).frame(width: 5, height: 20) }

    private var head: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack(spacing: 3) {
                Text(entry.progress?["lesson"] == nil ? "Học Tiếng Nhật" : "Bài \(entry.count("lesson"))").font(.headline)
                Spacer(minLength: 4)
                if entry.progress != nil {
                    HStack(spacing: 2) {
                        Image("icon-flame").resizable().frame(width: 16, height: 16).foregroundStyle(painted ? Self.here : .primary)
                        Text("\(entry.count("streak"))").font(.subheadline.bold())
                    }.accessibilityElement().accessibilityLabel("Chuỗi \(entry.count("streak")) ngày")
                }
            }
            if wide, let title = entry.progress?["title"] as? String {
                Text(title).font(.subheadline.bold()).foregroundStyle(painted ? Self.muted : .secondary)
                    .lineLimit(2).fixedSize(horizontal: false, vertical: true)
            }
        }
    }

    private var band: some View {
        Color(uiColor: Self.rgb(Self.routes[entry.level] ?? 0x6AA417)).opacity(painted ? 1 : 0.3).frame(height: 17)
            .overlay {
                RoundedRectangle(cornerRadius: 3.5).fill(painted ? Self.paper : .clear)
                    .strokeBorder(painted ? Self.here : .primary, lineWidth: 3).frame(width: 14, height: 14)
            }
            .overlay(alignment: .leading) { Text(entry.level).font(.caption.bold()).padding(.leading, 9) }
    }

    @ViewBuilder private var foot: some View {
        if entry.progress == nil {
            Text("架空猫 nghĩa là gì?").font(.subheadline.bold())
        } else if entry.count("due") == 0 {
            Text("Hết thẻ cần ôn").font(.subheadline.bold()).padding(.vertical, 3)
        } else {
            HStack(alignment: .firstTextBaseline, spacing: 5) {
                Text("\(entry.count("due"))").font(.title2.bold())
                Text("thẻ cần ôn").font(.subheadline.bold())
            }
        }
    }
}

@main
struct KnowledgeWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "htn-knowledge", provider: KnowledgeProvider()) { StationWidgetView(entry: $0) }
            .configurationDisplayName("Sân ga")
            .description("Bài đang học, thẻ cần ôn và chuỗi ngày.")
            .supportedFamilies([.systemSmall, .systemMedium])
            .contentMarginsDisabled()
    }
}
