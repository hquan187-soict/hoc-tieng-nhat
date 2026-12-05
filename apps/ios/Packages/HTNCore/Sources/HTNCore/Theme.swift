public struct Theme: Sendable {
    public let canvas: UInt32
    public let text: UInt32
    public let muted: UInt32
    public let action: UInt32
    public let onAction: UInt32

    public static let light = Theme(canvas: 0xF7F4EC, text: 0x202A23, muted: 0x4E5B52, action: 0x315C47, onAction: 0xFFFFFF)
    public static let dark = Theme(canvas: 0x171A18, text: 0xF1F4EE, muted: 0xB9C4BB, action: 0xC5D6C5, onAction: 0x17251C)
}
