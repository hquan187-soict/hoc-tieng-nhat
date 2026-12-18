import HTNCore
import Foundation
import Testing

@Test func paletteMatchesWebCanvasAndAccent() {
    #expect(Theme.light.canvas == 0xF2F7FD)
    #expect(Theme.light.action == 0x2466B3)
    #expect(Theme.dark.canvas == 0x171A18)
    #expect(Theme.dark.action == 0xC5D6C5)
}

@Test func primaryActionTextMeetsContrastInBothThemes() {
    for theme in [Theme.light, Theme.dark] {
        let background = luminance(theme.action)
        let text = luminance(theme.onAction)
        let contrast = (max(background, text) + 0.05) / (min(background, text) + 0.05)
        #expect(contrast >= 4.5)
    }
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
