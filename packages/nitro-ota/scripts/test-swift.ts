#!/usr/bin/env bun
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

/**
 * Stages `ios-core/*.swift` and `swift-tests/HanzioOtaCoreTests.swift` into a clean
 * standalone SwiftPM package (avoiding SwiftPM's out-of-package path restriction) and
 * executes `swift test` against `test/vectors.json`. Run on macOS CI (`macos-15`).
 */
const pkgRoot = resolve(import.meta.dir, '..');
const stageDir = mkdtempSync(join(tmpdir(), 'hanzio-ota-swift-test-'));

try {
  const srcDir = join(stageDir, 'Sources/HanzioOtaCore');
  const testDir = join(stageDir, 'Tests/HanzioOtaCoreTests');
  mkdirSync(srcDir, { recursive: true });
  mkdirSync(testDir, { recursive: true });

  cpSync(join(pkgRoot, 'ios-core'), srcDir, { recursive: true });
  cpSync(join(pkgRoot, 'swift-tests/HanzioOtaCoreTests.swift'), join(testDir, 'HanzioOtaCoreTests.swift'));

  const packageSwift = `// swift-tools-version: 6.0
import PackageDescription

let package = Package(
  name: "HanzioOtaCoreTestsPkg",
  platforms: [.macOS(.v13)],
  targets: [
    .target(
      name: "HanzioOtaCore",
      swiftSettings: [
        .swiftLanguageMode(.v5),
        .enableUpcomingFeature("InternalImportsByDefault"),
        .enableUpcomingFeature("MemberImportVisibility"),
      ]
    ),
    .testTarget(
      name: "HanzioOtaCoreTests",
      dependencies: ["HanzioOtaCore"],
      swiftSettings: [.swiftLanguageMode(.v5)]
    ),
  ]
)
`;
  writeFileSync(join(stageDir, 'Package.swift'), packageSwift);

  // Tests build in debug, which leaves out the code that reads the stamped config of a store build.
  for (const command of [['swift', 'test'], ['swift', 'build', '-c', 'release']]) {
    const proc = Bun.spawn(command, {
      cwd: stageDir,
      stdout: 'inherit',
      stderr: 'inherit',
      env: {
        ...process.env,
        HANZIO_OTA_VECTORS_PATH: join(pkgRoot, 'test/vectors.json'),
      },
    });
    const code = await proc.exited;
    if (code !== 0) process.exit(code);
  }
} finally {
  rmSync(stageDir, { recursive: true, force: true });
}
