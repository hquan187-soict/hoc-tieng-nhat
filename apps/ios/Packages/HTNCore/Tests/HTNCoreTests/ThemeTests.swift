import HTNCore
import Testing

@Test func paletteMatchesWebCanvasAndAccent() {
    #expect(Theme.light.canvas == 0xF7F4EC)
    #expect(Theme.light.action == 0x315C47)
    #expect(Theme.dark.canvas == 0x171A18)
    #expect(Theme.dark.action == 0xC5D6C5)
}
