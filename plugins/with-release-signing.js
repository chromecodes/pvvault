const { withAppBuildGradle } = require('expo/config-plugins');

const RELEASE_SIGNING_CONFIG_BLOCK = `        release {
            def rawStoreFilePath = findProperty('PVVAULT_STORE_FILE') ?: System.getenv('PVVAULT_STORE_FILE')
            if (rawStoreFilePath) {
                def resolvedStoreFilePath = rawStoreFilePath.toString().startsWith('~/')
                    ? System.getProperty('user.home') + rawStoreFilePath.toString().substring(1)
                    : rawStoreFilePath.toString()
                storeFile file(resolvedStoreFilePath)
                storePassword(findProperty('PVVAULT_STORE_PASSWORD') ?: System.getenv('PVVAULT_STORE_PASSWORD'))
                keyAlias(findProperty('PVVAULT_KEY_ALIAS') ?: System.getenv('PVVAULT_KEY_ALIAS') ?: 'pvvault-release')
                keyPassword(findProperty('PVVAULT_KEY_PASSWORD') ?: System.getenv('PVVAULT_KEY_PASSWORD'))
            }
        }`;

const RELEASE_SIGNING_GUARD = `            if (!signingConfigs.release.storeFile?.exists()) {
                // Only enforce during release assembly tasks so debug/prebuild checks still work
                gradle.taskGraph.whenReady { graph ->
                    if (graph.allTasks.any { it.name.toLowerCase().contains('release') }) {
                        throw new GradleException('Missing PVVAULT_STORE_FILE for release APK signing.')
                    }
                }
            }
            signingConfig signingConfigs.release`;

/**
 * Finds the character range [start, closeBraceIndex] of a Groovy block matching headerRegex.
 */
function findBlockRange(source, headerRegex, fromIndex = 0) {
  const slice = source.slice(fromIndex);
  const match = headerRegex.exec(slice);
  if (!match) {
    return null;
  }

  const start = fromIndex + match.index;
  const openBraceIndex = start + match[0].lastIndexOf('{');
  let depth = 0;

  for (let i = openBraceIndex; i < source.length; i += 1) {
    if (source[i] === '{') depth += 1;
    else if (source[i] === '}') {
      depth -= 1;
      if (depth === 0) {
        return { start, openBraceIndex, end: i };
      }
    }
  }

  return null;
}

function injectReleaseSigningConfig(contents) {
  const signingConfigsRange = findBlockRange(contents, /^[ \t]*signingConfigs\s*\{/m);
  if (!signingConfigsRange) {
    throw new Error('Could not locate signingConfigs block in android/app/build.gradle.');
  }

  const signingConfigsBody = contents.slice(
    signingConfigsRange.openBraceIndex + 1,
    signingConfigsRange.end
  );
  if (/\brelease\s*\{/.test(signingConfigsBody)) {
    return contents;
  }

  const beforeClosing = contents.slice(0, signingConfigsRange.end).replace(/[ \t]*$/, '');
  return (
    beforeClosing +
    RELEASE_SIGNING_CONFIG_BLOCK +
    '\n    ' +
    contents.slice(signingConfigsRange.end)
  );
}

function configureReleaseBuildTypeSigning(contents) {
  const buildTypesRange = findBlockRange(contents, /^[ \t]*buildTypes\s*\{/m);
  if (!buildTypesRange) {
    throw new Error('Could not locate buildTypes block in android/app/build.gradle.');
  }

  const buildTypesSection = contents.slice(buildTypesRange.start, buildTypesRange.end + 1);
  const releaseRange = findBlockRange(buildTypesSection, /^[ \t]*release\s*\{/m);
  if (!releaseRange) {
    throw new Error('Could not locate buildTypes.release block in android/app/build.gradle.');
  }

  const releaseAbsStart = buildTypesRange.start + releaseRange.start;
  const releaseAbsEnd = buildTypesRange.start + releaseRange.end + 1;
  const releaseBlock = contents.slice(releaseAbsStart, releaseAbsEnd);

  if (releaseBlock.includes('signingConfig signingConfigs.release')) {
    return contents;
  }

  const debugSigningPattern = /[ \t]*signingConfig\s+signingConfigs\.debug\b/;
  if (!debugSigningPattern.test(releaseBlock)) {
    throw new Error('Could not locate signingConfig signingConfigs.debug in buildTypes.release.');
  }

  const updatedReleaseBlock = releaseBlock.replace(debugSigningPattern, RELEASE_SIGNING_GUARD);
  return contents.slice(0, releaseAbsStart) + updatedReleaseBlock + contents.slice(releaseAbsEnd);
}

/**
 * Configures Gradle release signing via PVVAULT_* properties/env vars and
 * ensures release builds never fall back to debug.keystore.
 */
function withReleaseSigning(config) {
  return withAppBuildGradle(config, (cfg) => {
    if (cfg.modResults.language !== 'groovy') {
      throw new Error(`Expected Groovy build.gradle, got ${cfg.modResults.language}`);
    }

    let contents = cfg.modResults.contents;
    contents = injectReleaseSigningConfig(contents);
    contents = configureReleaseBuildTypeSigning(contents);
    cfg.modResults.contents = contents;
    return cfg;
  });
}

module.exports = withReleaseSigning;
