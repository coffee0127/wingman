// Renders the Wingman omega icon (same design as WingmanApp/main.swift
// makeMenuBarIcon) at 1024x1024 to macos/WingmanAppIconBuilder/icon.png for preview / .icns source.
// Run: swift macos/render-icon.swift [output.png] [strokeHex] [dotHex]

import Cocoa

let outputPath = CommandLine.arguments.count > 1 ? CommandLine.arguments[1] : "macos/WingmanAppIconBuilder/icon.png"

func color(fromHex hex: String, fallback: NSColor) -> NSColor {
  let cleaned = hex.trimmingCharacters(in: CharacterSet.alphanumerics.inverted)
  guard cleaned.count == 6, let value = UInt32(cleaned, radix: 16) else {
    return fallback
  }
  return NSColor(
    calibratedRed: CGFloat((value >> 16) & 0xFF) / 255,
    green: CGFloat((value >> 8) & 0xFF) / 255,
    blue: CGFloat(value & 0xFF) / 255,
    alpha: 1
  )
}

let defaultStroke = NSColor(calibratedRed: 0.51, green: 0.784, blue: 0.941, alpha: 1)
let defaultDot = NSColor(calibratedRed: 0.941, green: 0.867, blue: 0.639, alpha: 1)
let strokeColor = CommandLine.arguments.count > 2 ? color(fromHex: CommandLine.arguments[2], fallback: defaultStroke) : defaultStroke
let dotColor = CommandLine.arguments.count > 3 ? color(fromHex: CommandLine.arguments[3], fallback: defaultDot) : defaultDot

let sizePx = 1024
let scale = CGFloat(sizePx) / 18.0

func pt(_ x: CGFloat, _ y: CGFloat) -> NSPoint {
  NSPoint(x: x * scale, y: y * scale)
}

guard
  let rep = NSBitmapImageRep(
    bitmapDataPlanes: nil,
    pixelsWide: sizePx,
    pixelsHigh: sizePx,
    bitsPerSample: 8,
    samplesPerPixel: 4,
    hasAlpha: true,
    isPlanar: false,
    colorSpaceName: .deviceRGB,
    bytesPerRow: 0,
    bitsPerPixel: 0
  )
else {
  fputs("failed to create bitmap\n", stderr)
  exit(1)
}
rep.size = NSSize(width: sizePx, height: sizePx)

NSGraphicsContext.saveGraphicsState()
NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: rep)

let path = NSBezierPath()
path.lineWidth = 2.0 * scale
path.lineCapStyle = .round
path.lineJoinStyle = .round
path.move(to: pt(4.0, 11.4))
path.curve(to: pt(6.4, 4.7), controlPoint1: pt(4.0, 7.6), controlPoint2: pt(4.9, 4.7))
path.curve(to: pt(9, 9.3), controlPoint1: pt(7.7, 4.7), controlPoint2: pt(9, 7.0))
path.curve(to: pt(11.6, 4.7), controlPoint1: pt(9, 7.0), controlPoint2: pt(10.3, 4.7))
path.curve(to: pt(14.0, 11.4), controlPoint1: pt(13.1, 4.7), controlPoint2: pt(14.0, 7.6))
strokeColor.setStroke()
path.stroke()

dotColor.setFill()
let dotRadius = 2.1 * scale
for center in [pt(4.0, 11.4), pt(14.0, 11.4)] {
  let dotRect = NSRect(
    x: center.x - dotRadius, y: center.y - dotRadius,
    width: dotRadius * 2, height: dotRadius * 2
  )
  NSBezierPath(ovalIn: dotRect).fill()
}

NSGraphicsContext.restoreGraphicsState()

guard let png = rep.representation(using: .png, properties: [:]) else {
  fputs("failed to encode png\n", stderr)
  exit(1)
}
try! png.write(to: URL(fileURLWithPath: outputPath))
print("wrote \(outputPath) (\(sizePx)x\(sizePx))")
