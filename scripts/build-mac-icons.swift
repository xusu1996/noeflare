import AppKit
import CoreGraphics
import Foundation
import ImageIO
import UniformTypeIdentifiers

let fm = FileManager.default
let scriptURL = URL(fileURLWithPath: CommandLine.arguments[0]).standardized
let rootURL = scriptURL.deletingLastPathComponent().deletingLastPathComponent()
let iconsRoot = rootURL.appendingPathComponent("assets/NoefLare-Icons/png")
let assetsDir = rootURL.appendingPathComponent("assets")

func loadCGImage(at url: URL) -> CGImage {
    guard let src = CGImageSourceCreateWithURL(url as CFURL, nil),
          let img = CGImageSourceCreateImageAtIndex(src, 0, nil) else {
        fatalError("Failed to load image: \(url.path)")
    }
    return img
}

func savePNG(_ image: CGImage, to url: URL) {
    guard let dest = CGImageDestinationCreateWithURL(url as CFURL, UTType.png.identifier as CFString, 1, nil) else {
        fatalError("Failed to create PNG destination: \(url.path)")
    }
    CGImageDestinationAddImage(dest, image, nil)
    guard CGImageDestinationFinalize(dest) else {
        fatalError("Failed to write PNG: \(url.path)")
    }
}

func makeContinuousRoundedRectPath(_ rect: CGRect, radius: CGFloat) -> CGPath {
    // Use NSBezierPath roundedRect which approximates Apple's smooth corner curve nicely
    let path = NSBezierPath(roundedRect: rect, xRadius: radius, yRadius: radius)
    if #available(macOS 14.0, *) {
        return path.cgPath
    }
    let cgPath = CGMutablePath()
    var points = [NSPoint](repeating: .zero, count: 3)
    for i in 0..<path.elementCount {
        let type = path.element(at: i, associatedPoints: &points)
        switch type {
        case .moveTo: cgPath.move(to: points[0])
        case .lineTo: cgPath.addLine(to: points[0])
        case .curveTo: cgPath.addCurve(to: points[2], control1: points[0], control2: points[1])
        case .closePath: cgPath.closeSubpath()
        case .cubicCurveTo: cgPath.addCurve(to: points[2], control1: points[0], control2: points[1])
        case .quadraticCurveTo: cgPath.addQuadCurve(to: points[1], control: points[0])
        @unknown default: break
        }
    }
    return cgPath
}

func renderHIGIcon(source: CGImage, canvasSize: Int = 1024) -> CGImage {
    let cs = CGColorSpace(name: CGColorSpace.sRGB)!
    guard let ctx = CGContext(
        data: nil,
        width: canvasSize,
        height: canvasSize,
        bitsPerComponent: 8,
        bytesPerRow: 0,
        space: cs,
        bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
    ) else {
        fatalError("Failed to create CGContext")
    }
    ctx.interpolationQuality = .high
    ctx.clear(CGRect(x: 0, y: 0, width: canvasSize, height: canvasSize))

    let s = CGFloat(canvasSize)
    // macOS HIG standard grid: 824 / 1024 = 80.47% centered, slight upward shift for drop shadow
    let iconSize = s * (824.0 / 1024.0)
    let x = (s - iconSize) / 2.0
    let y = (s - iconSize) / 2.0 + s * (2.0 / 1024.0)
    let targetRect = CGRect(x: x, y: y, width: iconSize, height: iconSize)
    let cornerRadius = iconSize * (185.0 / 824.0)
    let clipPath = makeContinuousRoundedRectPath(targetRect, radius: cornerRadius)

    // Soft macOS dock shadow
    ctx.saveGState()
    ctx.setShadow(
        offset: CGSize(width: 0, height: -s * 0.012),
        blur: s * 0.028,
        color: CGColor(red: 0, green: 0, blue: 0, alpha: 0.28)
    )
    ctx.addPath(clipPath)
    ctx.setFillColor(CGColor(red: 0.07, green: 0.07, blue: 0.09, alpha: 1.0))
    ctx.fillPath()
    ctx.restoreGState()

    // Draw clipped source image
    ctx.saveGState()
    ctx.addPath(clipPath)
    ctx.clip()
    ctx.draw(source, in: targetRect)
    // Subtle inner rim highlight
    ctx.addPath(clipPath)
    ctx.setLineWidth(max(1.0, s * 0.002))
    ctx.setStrokeColor(CGColor(red: 1, green: 1, blue: 1, alpha: 0.08))
    ctx.strokePath()
    ctx.restoreGState()

    return ctx.makeImage()!
}

func downscale(_ image: CGImage, to size: Int) -> CGImage {
    let cs = CGColorSpace(name: CGColorSpace.sRGB)!
    guard let ctx = CGContext(
        data: nil,
        width: size,
        height: size,
        bitsPerComponent: 8,
        bytesPerRow: 0,
        space: cs,
        bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
    ) else {
        fatalError("Failed to create downscale CGContext")
    }
    ctx.interpolationQuality = .high
    ctx.draw(image, in: CGRect(x: 0, y: 0, width: size, height: size))
    return ctx.makeImage()!
}

let variants: [(String, String, String, String)] = [
    ("core", "rest", "core/ember/icon-rest-1024.png", "dock-core-rest.png"),
    ("core", "open", "core/ember/icon-1024.png", "dock-core-open.png"),
    ("match", "rest", "match/ember/icon-rest-1024.png", "dock-match-rest.png"),
    ("match", "open", "match/ember/icon-1024.png", "dock-match-open.png")
]

var coreRest1024: CGImage? = nil

for (name, state, relSrc, outName) in variants {
    let srcURL = iconsRoot.appendingPathComponent(relSrc)
    let srcImg = loadCGImage(at: srcURL)
    let full1024 = renderHIGIcon(source: srcImg, canvasSize: 1024)
    if name == "core" && state == "rest" {
        coreRest1024 = full1024
    }
    let dock512 = downscale(full1024, to: 512)
    let outURL = assetsDir.appendingPathComponent(outName)
    savePNG(dock512, to: outURL)
    print("Generated \(outName) (512x512, HIG 80.5%)")
}

// Build assets/NoefLare.icns from closed-eye core-rest 1024px icon
guard let master = coreRest1024 else { fatalError("Missing coreRest1024") }
let iconsetURL = assetsDir.appendingPathComponent("NoefLare.iconset")
try? fm.removeItem(at: iconsetURL)
try fm.createDirectory(at: iconsetURL, withIntermediateDirectories: true)

let specs: [(String, Int)] = [
    ("icon_16x16.png", 16),
    ("icon_16x16@2x.png", 32),
    ("icon_32x32.png", 32),
    ("icon_32x32@2x.png", 64),
    ("icon_128x128.png", 128),
    ("icon_128x128@2x.png", 256),
    ("icon_256x256.png", 256),
    ("icon_256x256@2x.png", 512),
    ("icon_512x512.png", 512),
    ("icon_512x512@2x.png", 1024)
]
for (file, sz) in specs {
    let img = sz == 1024 ? master : downscale(master, to: sz)
    savePNG(img, to: iconsetURL.appendingPathComponent(file))
}

let icnsURL = assetsDir.appendingPathComponent("NoefLare.icns")
let proc = Process()
proc.executableURL = URL(fileURLWithPath: "/usr/bin/iconutil")
proc.arguments = ["-c", "icns", iconsetURL.path, "-o", icnsURL.path]
try proc.run()
proc.waitUntilExit()
guard proc.terminationStatus == 0 else {
    fatalError("iconutil failed with status \(proc.terminationStatus)")
}
try? fm.removeItem(at: iconsetURL)
print("Generated NoefLare.icns (closed-eye rest, HIG 80.5%)")
