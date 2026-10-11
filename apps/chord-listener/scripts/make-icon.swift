// 生成 App 图标：深色圆角方块上的金色 ♪。用法：swift scripts/make-icon.swift <输出.png>（1024×1024）
import AppKit

let size = 1024.0
let image = NSImage(size: NSSize(width: size, height: size))
image.lockFocus()
let inset = size * 0.1
let rect = NSRect(x: inset, y: inset, width: size - inset * 2, height: size - inset * 2)
let path = NSBezierPath(roundedRect: rect, xRadius: rect.width * 0.225, yRadius: rect.width * 0.225)
NSGradient(starting: NSColor(red: 0.13, green: 0.12, blue: 0.10, alpha: 1),
           ending: NSColor(red: 0.05, green: 0.05, blue: 0.05, alpha: 1))!.draw(in: path, angle: -90)
NSColor(red: 1, green: 0.843, blue: 0.416, alpha: 0.35).setStroke()
path.lineWidth = 8
path.stroke()
let shadow = NSShadow()
shadow.shadowColor = NSColor(red: 1, green: 0.843, blue: 0.416, alpha: 0.6)
shadow.shadowBlurRadius = 40
let attrs: [NSAttributedString.Key: Any] = [
    .font: NSFont.systemFont(ofSize: size * 0.56, weight: .bold),
    .foregroundColor: NSColor(red: 1, green: 0.843, blue: 0.416, alpha: 1),   // #ffd76a
    .shadow: shadow,
]
let note = NSAttributedString(string: "♪", attributes: attrs)
let textSize = note.size()
note.draw(at: NSPoint(x: (size - textSize.width) / 2, y: (size - textSize.height) / 2))
image.unlockFocus()
let rep = NSBitmapImageRep(data: image.tiffRepresentation!)!
try! rep.representation(using: .png, properties: [:])!.write(to: URL(fileURLWithPath: CommandLine.arguments[1]))
