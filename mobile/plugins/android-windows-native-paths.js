const { withProjectBuildGradle } = require('expo/config-plugins')

const windowsNativePaths = `
if (System.getProperty("os.name").startsWith("Windows")) {
  subprojects { nativeProject ->
    nativeProject.plugins.withId("com.android.library") {
      nativeProject.androidComponents.finalizeDsl { extension ->
        if (extension.externalNativeBuild.cmake.path != null) {
          extension.externalNativeBuild.cmake.buildStagingDirectory = rootProject.file(".cxx/" + nativeProject.name)
          def flags = extension.defaultConfig.externalNativeBuild.cmake.arguments
          flags.replaceAll { flag -> flag.startsWith("-DNODE_MODULES_DIR=") ? "-DNODE_MODULES_DIR=" + rootProject.file("../node_modules").absolutePath.replace(File.separator, "/") : flag }
          flags.add("-DCMAKE_OBJECT_PATH_MAX=220")
        }
      }
    }
  }
}
`

module.exports = (config) =>
  withProjectBuildGradle(config, (project) => {
    const previous =
      /\nif \(System\.getProperty\("os\.name"\)\.startsWith\("Windows"\)\) \{\s+subprojects \{ nativeProject ->[\s\S]*?nativeProject\.androidComponents\.finalizeDsl[\s\S]*?\n\}\n/
    project.modResults.contents =
      project.modResults.contents.replace(previous, '') + windowsNativePaths
    return project
  })
