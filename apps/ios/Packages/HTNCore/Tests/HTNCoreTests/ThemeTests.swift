import HTNCore
import Foundation
import Testing

private let themes: [Theme] = [.light, .dark]
private let levels = ["N5", "N4", "N3"]

@Test func paletteMatchesTheWeb() {
    #expect(themes.map(\.canvas) == [0xF3EAD8, 0x1D1A20])
    #expect(themes.map(\.surface) == [0xFFFAF0, 0x2A2630])
    #expect(themes.map(\.text) == [0x2C211A, 0xF5ECDD])
    #expect(themes.map(\.muted) == [0x6B5A4A, 0xC3B5A5])
    #expect(themes.map(\.line) == [0x7D6850, 0x6D6170])
    #expect(themes.map(\.thin) == [0xD5C4A6, 0x443C4A])
    #expect(themes.allSatisfy { $0.action == 0xF0C24B && $0.onAction == 0x2C211A && $0.lip == 0xA87A17 && $0.here == 0xD8402F })
    #expect(levels.map { Theme.light.route($0).fill } == [0x6AA417, 0x35A0D3, 0xEE7A22])
    #expect(levels.map { Theme.light.route($0).text } == [0x3F6A05, 0x0C608A, 0xA24605])
    #expect(levels.map { Theme.dark.route($0).text } == [0xB5DE6F, 0x86CDF0, 0xFFB27A])
    #expect(levels.map { Theme.light.route($0).tint } == [0xE6EFCF, 0xD9EBF2, 0xFBE3CD])
    #expect(levels.map { Theme.dark.route($0).tint } == [0x2F3A24, 0x223745, 0x45301F])
}

@Test func textMeetsContrastInBothThemes() {
    for theme in themes {
        for paper in [theme.canvas, theme.surface] {
            for ink in [theme.text, theme.muted, theme.link] { #expect(contrast(ink, paper) >= 4.5) }
        }
        #expect(contrast(theme.onAction, theme.action) >= 4.5)
        for level in levels {
            let route = theme.route(level)
            #expect(contrast(theme.onAction, route.fill) >= 4.5)
            for ink in [route.text, theme.text] { #expect(contrast(ink, route.tint) >= 4.5) }
        }
    }
}

private func contrast(_ one: UInt32, _ two: UInt32) -> Double {
    let (a, b) = (luminance(one), luminance(two))
    return (max(a, b) + 0.05) / (min(a, b) + 0.05)
}

private func luminance(_ color: UInt32) -> Double {
    let weights = [0.2126, 0.7152, 0.0722]
    return zip([16, 8, 0], weights).reduce(0) { result, component in
        let (shift, weight) = component
        let value = Double((color >> shift) & 255) / 255
        let linear = value <= 0.04045 ? value / 12.92 : pow((value + 0.055) / 1.055, 2.4)
        return result + linear * weight
    }
}
