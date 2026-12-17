internal import NitroModules
internal import UIKit

final class HybridHanzioBlurTools: HybridHanzioBlurToolsSpec {
  func isLiquidGlassAvailable() throws -> Bool {
    return HanzioLiquidGlassSupport.isSupported
  }

  func isReduceTransparencyEnabled() throws -> Bool {
    return UIAccessibility.isReduceTransparencyEnabled
  }

  func getPlatform() throws -> String {
    return "ios"
  }
}
