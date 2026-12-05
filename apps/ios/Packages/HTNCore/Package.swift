// swift-tools-version: 6.0
import PackageDescription

let package = Package(
    name: "HTNCore",
    platforms: [.iOS(.v17), .macOS(.v14)],
    products: [.library(name: "HTNCore", targets: ["HTNCore"])],
    targets: [
        .target(name: "FSRS", path: "Vendor/FSRS", swiftSettings: [.swiftLanguageMode(.v5)]),
        .target(name: "HTNCore", dependencies: ["FSRS"]),
        .testTarget(name: "HTNCoreTests", dependencies: ["HTNCore"]),
    ]
)
