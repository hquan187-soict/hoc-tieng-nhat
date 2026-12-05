#if canImport(UIKit)
import CoreText
import SwiftUI
import UIKit

public struct JapaneseSegment: Sendable {
    let text: String
    let reading: String?

    public init(_ text: String, reading: String? = nil) {
        self.text = text
        self.reading = reading
    }
}

public struct JapaneseText: UIViewRepresentable {
    let segments: [JapaneseSegment]
    let furigana: Bool

    public init(_ segments: [JapaneseSegment], furigana: Bool) {
        self.segments = segments
        self.furigana = furigana
    }

    public func makeUIView(context: Context) -> JapaneseTextView {
        JapaneseTextView()
    }

    public func updateUIView(_ view: JapaneseTextView, context: Context) {
        _ = context.environment.dynamicTypeSize
        view.configure(segments, furigana: furigana)
    }

    public func sizeThatFits(_ proposal: ProposedViewSize, uiView: JapaneseTextView, context: Context) -> CGSize? {
        uiView.measure(width: proposal.width ?? 320)
    }
}

public final class JapaneseTextView: UIView {
    private var segments: [JapaneseSegment] = []
    private var furigana = true

    fileprivate func configure(_ segments: [JapaneseSegment], furigana: Bool) {
        self.segments = segments
        self.furigana = furigana
        backgroundColor = .clear
        isAccessibilityElement = true
        accessibilityTraits = .staticText
        accessibilityLanguage = "ja-JP"
        accessibilityLabel = segments.map { furigana ? ($0.reading ?? $0.text) : $0.text }.joined()
        invalidateIntrinsicContentSize()
        setNeedsDisplay()
    }

    private var preferredFont: UIFont { .preferredFont(forTextStyle: .body, compatibleWith: traitCollection) }

    private func framesetter() -> CTFramesetter {
        let text = NSMutableAttributedString()
        for segment in segments {
            let part = NSMutableAttributedString(string: segment.text, attributes: [
                .font: preferredFont,
                .foregroundColor: UIColor.label,
                NSAttributedString.Key(kCTLanguageAttributeName as String): "ja",
            ])
            if furigana, let reading = segment.reading, part.length > 0 {
                let annotation = CTRubyAnnotationCreateWithAttributes(
                    .auto, .auto, .before, reading as CFString,
                    [kCTRubyAnnotationSizeFactorAttributeName: 0.55] as CFDictionary
                )
                part.addAttribute(NSAttributedString.Key(kCTRubyAnnotationAttributeName as String),
                                  value: annotation, range: NSRange(location: 0, length: part.length))
            }
            text.append(part)
        }
        return CTFramesetterCreateWithAttributedString(text)
    }

    fileprivate func measure(width: CGFloat) -> CGSize {
        let measured = CTFramesetterSuggestFrameSizeWithConstraints(
            framesetter(), CFRange(location: 0, length: 0), nil,
            CGSize(width: width, height: .greatestFiniteMagnitude), nil
        )
        return CGSize(width: width, height: ceil(measured.height + (furigana ? preferredFont.lineHeight * 0.6 : 0) + 6))
    }

    public override func draw(_ rect: CGRect) {
        guard let context = UIGraphicsGetCurrentContext() else { return }
        context.textMatrix = .identity
        context.translateBy(x: 0, y: bounds.height)
        context.scaleBy(x: 1, y: -1)
        let path = CGPath(rect: bounds.insetBy(dx: 0, dy: 3), transform: nil)
        CTFrameDraw(CTFramesetterCreateFrame(framesetter(), CFRange(location: 0, length: 0), path, nil), context)
    }
}
#endif
