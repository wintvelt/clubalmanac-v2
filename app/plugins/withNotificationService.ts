import { withDangerousMod, withXcodeProject, type ConfigPlugin } from "expo/config-plugins";
import { copyFileSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

// WP60 §A10: de extensie die op iOS de foto bij een melding zet. `expo prebuild`
// maakt `ios/` elke keer opnieuw; deze plugin zet de Swift-code en de Info.plist
// erin en voegt het target toe. De code zelf staat in notification-service/.
// EAS zet per target het profiel en het buildnummer (app.json:
// extra.eas.build.experimental.ios.appExtensions, zelfde naam en bundle-id).

export const EXTENSION_TARGET = "ClubalmanacMeldingen";
const SOURCE = "NotificationService.swift";
// Gelijk aan de app (Podfile.properties.json van Expo SDK 58).
const DEPLOYMENT_TARGET = "16.4";

const infoPlist = (version: string, buildNumber: string) => `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleDevelopmentRegion</key>
  <string>nl</string>
  <key>CFBundleDisplayName</key>
  <string>Clubalmanac</string>
  <key>CFBundleExecutable</key>
  <string>$(EXECUTABLE_NAME)</string>
  <key>CFBundleIdentifier</key>
  <string>$(PRODUCT_BUNDLE_IDENTIFIER)</string>
  <key>CFBundleInfoDictionaryVersion</key>
  <string>6.0</string>
  <key>CFBundleName</key>
  <string>$(PRODUCT_NAME)</string>
  <key>CFBundlePackageType</key>
  <string>$(PRODUCT_BUNDLE_PACKAGE_TYPE)</string>
  <key>CFBundleShortVersionString</key>
  <string>${version}</string>
  <key>CFBundleVersion</key>
  <string>${buildNumber}</string>
  <key>NSExtension</key>
  <dict>
    <key>NSExtensionPointIdentifier</key>
    <string>com.apple.usernotifications.service</string>
    <key>NSExtensionPrincipalClass</key>
    <string>$(PRODUCT_MODULE_NAME).NotificationService</string>
  </dict>
</dict>
</plist>
`;

const withExtensionFiles: ConfigPlugin = (config) =>
  withDangerousMod(config, [
    "ios",
    (mod) => {
      const dir = join(mod.modRequest.platformProjectRoot, EXTENSION_TARGET);
      mkdirSync(dir, { recursive: true });
      copyFileSync(join(mod.modRequest.projectRoot, "plugins", "notification-service", SOURCE), join(dir, SOURCE));
      writeFileSync(join(dir, "Info.plist"), infoPlist(mod.version ?? "1.0.0", mod.ios?.buildNumber ?? "1"));
      return mod;
    },
  ]);

const withExtensionTarget: ConfigPlugin<{ bundleIdentifier: string }> = (config, { bundleIdentifier }) =>
  withXcodeProject(config, (mod) => {
    const project = mod.modResults;
    if (project.pbxTargetByName(EXTENSION_TARGET)) return mod;

    // Zonder deze secties legt `xcode` de afhankelijkheid van de app niet vast.
    const objects = project.hash.project.objects;
    objects.PBXTargetDependency ??= {};
    objects.PBXContainerItemProxy ??= {};

    const target = project.addTarget(EXTENSION_TARGET, "app_extension", EXTENSION_TARGET, bundleIdentifier);
    project.addBuildPhase([], "PBXSourcesBuildPhase", "Sources", target.uuid);
    project.addBuildPhase([], "PBXFrameworksBuildPhase", "Frameworks", target.uuid);
    project.addBuildPhase([], "PBXResourcesBuildPhase", "Resources", target.uuid);

    const group = project.addPbxGroup(["Info.plist"], EXTENSION_TARGET, EXTENSION_TARGET);
    project.addToPbxGroup(group.uuid, project.getFirstProject().firstProject.mainGroup);
    project.addSourceFile(SOURCE, { target: target.uuid }, group.uuid);

    const configurations = project.pbxXCBuildConfigurationSection();
    const list = project.pbxXCConfigurationList()[target.pbxNativeTarget.buildConfigurationList];
    for (const { value } of list.buildConfigurations) {
      const { name, buildSettings } = configurations[value];
      Object.assign(buildSettings, {
        APPLICATION_EXTENSION_API_ONLY: "YES",
        CODE_SIGN_STYLE: "Automatic",
        CURRENT_PROJECT_VERSION: "1",
        GENERATE_INFOPLIST_FILE: "NO",
        INFOPLIST_FILE: `"${EXTENSION_TARGET}/Info.plist"`,
        IPHONEOS_DEPLOYMENT_TARGET: DEPLOYMENT_TARGET,
        LD_RUNPATH_SEARCH_PATHS: '"$(inherited) @executable_path/Frameworks @executable_path/../../Frameworks"',
        PRODUCT_BUNDLE_IDENTIFIER: `"${bundleIdentifier}"`,
        PRODUCT_NAME: `"$(TARGET_NAME)"`,
        SKIP_INSTALL: "YES",
        SWIFT_OPTIMIZATION_LEVEL: name === "Debug" ? '"-Onone"' : '"-O"',
        SWIFT_VERSION: "5.0",
        TARGETED_DEVICE_FAMILY: '"1,2"',
      });
    }
    return mod;
  });

type AppExtension = { targetName?: string; bundleIdentifier?: string };

const withNotificationService: ConfigPlugin = (config) => {
  const extensions: AppExtension[] = config.extra?.eas?.build?.experimental?.ios?.appExtensions ?? [];
  const bundleIdentifier = extensions.find((e) => e.targetName === EXTENSION_TARGET)?.bundleIdentifier;
  if (!bundleIdentifier) throw new Error(`app.json: appExtensions mist ${EXTENSION_TARGET}.`);
  return withExtensionTarget(withExtensionFiles(config), { bundleIdentifier });
};

export default withNotificationService;
