import SwiftUI

// Images come from scripts/ios_art.mjs. All of them are decoration, so VoiceOver skips them.

struct ArtIcon: View {
    let name: String
    @ScaledMetric private var size: CGFloat

    init(_ name: String, size: CGFloat = 22) {
        self.name = name
        _size = ScaledMetric(wrappedValue: size)
    }

    var body: some View {
        Image("icon-" + name).resizable().frame(width: size, height: size).accessibilityHidden(true)
    }
}

struct TrainView: View {
    let level: String
    var body: some View { Image("train-" + level).resizable().scaledToFit().accessibilityHidden(true) }
}

struct CatView: View {
    var body: some View { Image("cat").resizable().scaledToFit().accessibilityHidden(true) }
}

/// Fills its frame like the web scene: the train and the cat stand on the right, so the left side is cut first.
struct StationView: View {
    let level: String
    @Environment(\.accessibilityReduceMotion) private var reduce
    @State private var away = true

    var body: some View {
        GeometryReader { frame in
            let scale = max(frame.size.width * 1.9 / 1200, frame.size.height / 520)
            ZStack(alignment: .topLeading) {
                Image("station-back").resizable()
                TrainView(level: level).frame(width: 438 * scale, height: 212 * scale)
                    .offset(x: (766 + (away && !reduce ? 480 : 0)) * scale, y: 228 * scale)
                Image("station-front").resizable()
            }
            .frame(width: 1200 * scale, height: 520 * scale)
            .offset(x: frame.size.width * 1.08 - 1200 * scale, y: frame.size.height - 520 * scale)
        }
        .clipped()
        .accessibilityHidden(true)
        .onAppear { withAnimation(reduce ? nil : .timingCurve(0.15, 0.7, 0.25, 1, duration: 1.3)) { away = false } }
    }
}
