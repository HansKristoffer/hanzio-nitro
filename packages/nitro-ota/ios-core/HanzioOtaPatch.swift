internal import Compression
public import Foundation

public enum HanzioOtaPatchError: Error {
  case damaged
}

/// Applies the binary patches that `publish` makes with NitroUI's `createBsdiffPatch`: a 32 byte
/// header ("NOTAPAT1", sizes, flags) and then the control, diff and extra streams, each with zlib.
public enum HanzioOtaPatch {
  private static let headerSize = 32
  private static let flagZlib = 1

  /// Throws when the patch is damaged or doesn't make exactly `expectedSize` bytes.
  public static func apply(old: Data, patch: Data, expectedSize: Int) throws -> Data {
    let old = [UInt8](old)
    let patch = [UInt8](patch)
    guard patch.count >= headerSize, patch.starts(with: Array("NOTAPAT1".utf8)) else { throw HanzioOtaPatchError.damaged }
    let controlSize = uint32(patch, 16)
    let diffSize = uint32(patch, 20)
    let extraSize = uint32(patch, 24)
    guard
      uint32(patch, 8) == expectedSize, uint32(patch, 12) == 0,
      uint32(patch, 28) == flagZlib,
      headerSize + controlSize + diffSize + extraSize == patch.count
    else { throw HanzioOtaPatchError.damaged }

    let diffStart = headerSize + controlSize
    let extraStart = diffStart + diffSize
    // Every 12 byte control record makes output, apart from one in a row that only moves.
    let control = try inflate(patch[headerSize..<diffStart], limit: 24 * (expectedSize + 1))
    let diff = try inflate(patch[diffStart..<extraStart], limit: expectedSize)
    let extra = try inflate(patch[extraStart...], limit: expectedSize)
    guard control.count % 12 == 0 else { throw HanzioOtaPatchError.damaged }

    var out = [UInt8]()
    out.reserveCapacity(expectedSize)
    var oldPos = 0
    var diffPos = 0
    var extraPos = 0
    for record in stride(from: 0, to: control.count, by: 12) {
      let add = uint32(control, record)
      let copy = uint32(control, record + 4)
      let seek = Int(Int32(truncatingIfNeeded: uint32(control, record + 8)))
      guard add <= diff.count - diffPos, copy <= extra.count - extraPos, add + copy <= expectedSize - out.count else {
        throw HanzioOtaPatchError.damaged
      }
      for i in 0..<add {
        let from = oldPos + i
        let base = from >= 0 && from < old.count ? old[from] : 0
        out.append(base &+ diff[diffPos + i])
      }
      diffPos += add
      out.append(contentsOf: extra[extraPos..<(extraPos + copy)])
      extraPos += copy
      oldPos += add + seek
    }
    guard out.count == expectedSize else { throw HanzioOtaPatchError.damaged }
    return Data(out)
  }

  private static func uint32(_ bytes: [UInt8], _ at: Int) -> Int {
    (0..<4).reduce(0) { $0 | Int(bytes[at + $1]) << (8 * $1) }
  }

  private static func inflate(_ zlib: ArraySlice<UInt8>, limit: Int) throws -> [UInt8] {
    // Apple's decoder wants the bytes between zlib's 2 byte header and 4 byte checksum. The SHA-256 of
    // the result covers what the checksum would.
    guard zlib.count > 6 else { throw HanzioOtaPatchError.damaged }
    var out = [UInt8]()
    let filter = try OutputFilter(.decompress, using: .zlib) { (chunk: Data?) in
      guard let chunk else { return }
      guard out.count + chunk.count <= limit else { throw HanzioOtaPatchError.damaged }
      out.append(contentsOf: chunk)
    }
    try filter.write(Data(zlib.dropFirst(2).dropLast(4)))
    try filter.finalize()
    return out
  }
}
