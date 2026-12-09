plugins {
  kotlin("jvm") version "2.1.20"
}

repositories {
  mavenCentral()
}

kotlin {
  jvmToolchain(17)
}

sourceSets {
  main {
    kotlin.srcDir("../android/src/main/java/com/margelo/nitro/hanzio/ota/core")
  }
}

dependencies {
  implementation("org.json:json:20250107")
  testImplementation(kotlin("test"))
  testImplementation("org.junit.jupiter:junit-jupiter:5.11.4")
}

tasks.test {
  useJUnitPlatform()
  environment("HANZIO_OTA_VECTORS_PATH", file("../test/vectors.json").absolutePath)
}
