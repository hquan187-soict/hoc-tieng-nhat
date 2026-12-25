#if canImport(UIKit)
import CoreText
import SwiftUI
import UIKit

public struct JapaneseText: UIViewRepresentable {
    public struct Style: Equatable, Sendable {
        var size: CGFloat
        var bold: Bool
        var center: Bool
        /// Takes only the width it needs instead of the whole line.
        var fits: Bool
        var color: UIColor

        public init(size: CGFloat = 17, bold: Bool = false, center: Bool = false, fits: Bool = false, color: UIColor = .label) {
            self.size = size
            self.bold = bold
            self.center = center
            self.fits = fits
            self.color = color
        }
    }

    let segments: [JapaneseSegment]
    let furigana: Bool
    let style: Style

    public init(_ segments: [JapaneseSegment], furigana: Bool, style: Style = Style()) {
        self.segments = segments
        self.furigana = furigana
        self.style = style
    }

    public func makeUIView(context: Context) -> JapaneseTextView {
        JapaneseTextView()
    }

    public func updateUIView(_ view: JapaneseTextView, context: Context) {
        _ = context.environment.dynamicTypeSize
        view.configure(segments, furigana: furigana, style: style)
    }

    public func sizeThatFits(_ proposal: ProposedViewSize, uiView: JapaneseTextView, context: Context) -> CGSize? {
        uiView.measure(width: proposal.width ?? (style.fits ? .greatestFiniteMagnitude : 320))
    }
}

public final class JapaneseTextView: UIView {
    private var segments: [JapaneseSegment] = []
    private var furigana = true
    private var style = JapaneseText.Style()

    fileprivate func configure(_ segments: [JapaneseSegment], furigana: Bool, style: JapaneseText.Style) {
        self.segments = segments
        self.furigana = furigana && segments.contains { $0.reading != nil }
        self.style = style
        backgroundColor = .clear
        isAccessibilityElement = true
        accessibilityTraits = .staticText
        accessibilityLanguage = "ja-JP"
        accessibilityLabel = segments.map { furigana ? ($0.reading ?? $0.text) : $0.text }.joined()
        invalidateIntrinsicContentSize()
        setNeedsDisplay()
    }

    private var preferredFont: UIFont {
        let base = UIFont.systemFont(ofSize: style.size, weight: style.bold ? .bold : .regular)
        let round = base.fontDescriptor.withDesign(.rounded).map { UIFont(descriptor: $0, size: style.size) } ?? base
        return UIFontMetrics(forTextStyle: .body).scaledFont(for: round, compatibleWith: traitCollection)
    }

    private func framesetter() -> CTFramesetter {
        let text = NSMutableAttributedString()
        let font = preferredFont
        let paragraph = NSMutableParagraphStyle()
        paragraph.alignment = style.center ? .center : .natural
        for segment in segments {
            let part = NSMutableAttributedString(string: segment.text, attributes: [
                .font: font,
                .foregroundColor: style.color.resolvedColor(with: traitCollection),
                .paragraphStyle: paragraph,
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
        return CGSize(width: style.fits ? min(width, ceil(measured.width) + 1) : width,
                      height: ceil(measured.height) + 6)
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
