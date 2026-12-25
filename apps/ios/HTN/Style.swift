import HTNCore
import SwiftUI

extension Color {
    init(rgb: UInt32) {
        self.init(
            red: Double((rgb >> 16) & 255) / 255,
            green: Double((rgb >> 8) & 255) / 255,
            blue: Double(rgb & 255) / 255
        )
    }
}

/// Theme colours that follow the light or dark appearance by themselves.
enum Paper {
    static let canvas = color { $0.canvas }
    static let surface = color { $0.surface }
    static let text = color { $0.text }
    static let muted = color { $0.muted }
    static let line = color { $0.line }
    static let thin = color { $0.thin }
    static let link = color { $0.link }
    static let action = Color(rgb: Theme.light.action)
    static let onAction = Color(rgb: Theme.light.onAction)
    static let lip = Color(rgb: Theme.light.lip)
    static let here = Color(rgb: Theme.light.here)
    /// A wrong answer.
    static let miss = pair(0xA92B1D, 0xFF9D8D)
    static let missTint = pair(0xF8DCD2, 0x472823)

    static func route(_ level: String) -> (fill: Color, text: Color, tint: Color) {
        (color { $0.route(level).fill }, color { $0.route(level).text }, color { $0.route(level).tint })
    }

    static func pair(_ light: UInt32, _ dark: UInt32) -> Color {
        Color(uiColor: UIColor { UIColor(Color(rgb: $0.userInterfaceStyle == .dark ? dark : light)) })
    }

    private static func color(_ value: @escaping @Sendable (Theme) -> UInt32) -> Color {
        Color(uiColor: UIColor { UIColor(Color(rgb: value($0.userInterfaceStyle == .dark ? .dark : .light))) })
    }
}

/// The one yellow button of a screen.
struct ActionStyle: ButtonStyle {
    var round = false
    @Environment(\.accessibilityReduceMotion) private var reduce
    @Environment(\.isEnabled) private var enabled

    func makeBody(configuration: Configuration) -> some View {
        let down = configuration.isPressed && !reduce
        let shape = RoundedRectangle(cornerRadius: round ? 34 : 14)
        configuration.label.font(.headline).multilineTextAlignment(.center)
            .padding(.horizontal, round ? 0 : 20).padding(.vertical, round ? 0 : 6)
            .frame(minWidth: round ? 68 : 150, minHeight: round ? 68 : 48)
            .foregroundStyle(Paper.onAction)
            .background(Paper.action, in: shape)
            .offset(y: down ? 3 : 0)
            .background(shape.fill(Paper.lip).offset(y: 4))
            .padding(.bottom, 4)
            .compositingGroup()
            .opacity(enabled ? 1 : 0.5)
            .animation(reduce ? nil : .snappy(duration: 0.12), value: configuration.isPressed)
    }
}

struct PlainStyle: ButtonStyle {
    @Environment(\.isEnabled) private var enabled

    func makeBody(configuration: Configuration) -> some View {
        configuration.label.font(.headline).multilineTextAlignment(.center)
            .padding(.horizontal, 16).padding(.vertical, 6).frame(minHeight: 48)
            .foregroundStyle(Paper.text)
            .background(configuration.isPressed ? Paper.canvas : Paper.surface, in: RoundedRectangle(cornerRadius: 14))
            .overlay(RoundedRectangle(cornerRadius: 14).stroke(Paper.line, lineWidth: 2))
            .opacity(enabled ? 1 : 0.5)
    }
}

/// A grouped list on the paper background.
struct PaperList<Content: View>: View {
    @ViewBuilder let content: Content

    var body: some View {
        List { Group { content }.listRowBackground(Paper.surface).listRowSeparatorTint(Paper.thin) }.studySurface()
    }
}

extension View {
    /// Sheets do not take these from the screen below them. No text colour here: it would hide the link colour in lists.
    func paperText() -> some View {
        tint(Paper.link).fontDesign(.rounded)
    }

    func studySurface() -> some View {
        scrollContentBackground(.hidden).background(Paper.canvas)
    }

    func paperCard(_ fill: Color = Paper.surface, line: Color = Paper.line, width: CGFloat = 2, dash: [CGFloat] = []) -> some View {
        background(fill, in: RoundedRectangle(cornerRadius: 14))
            .overlay(RoundedRectangle(cornerRadius: 14).strokeBorder(line, style: StrokeStyle(lineWidth: width, dash: dash)))
    }
}
