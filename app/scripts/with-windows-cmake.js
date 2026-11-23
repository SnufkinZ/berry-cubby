const { withSettingsGradle } = require('expo/config-plugins');

// Android SDK CMake 3.22 ships Ninja 1.10. Its default 1024-character object
// paths exceed MAX_PATH in a normal Windows checkout with RN codegen.
module.exports = function withWindowsCMake(config) {
  return withSettingsGradle(config, result => {
    const marker = '// Room engine: Windows SDK Ninja paths';
    if (!result.modResults.contents.includes(marker)) {
      result.modResults.contents += `
${marker}
if (System.getProperty('os.name').startsWith('Windows')) {
  gradle.beforeProject { p ->
    ['com.android.application', 'com.android.library'].each { name ->
      p.plugins.withId(name) {
        p.androidComponents.finalizeDsl { dsl ->
          def file = new File(settingsDir, '../scripts/windows-object-paths.cmake')
          dsl.defaultConfig.externalNativeBuild.cmake.arguments.add('-DCMAKE_PROJECT_INCLUDE=' + file.canonicalPath.replace(File.separatorChar, '/' as char))
        }
      }
    }
  }
}
`;
    }
    return result;
  });
};
