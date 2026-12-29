import {requireValue as check} from './validation.mjs';

export function appleTeamId(value){
  check(typeof value==='string'&&/^[A-Z0-9]{10}$/.test(value),'Apple Team ID muss aus 10 Grossbuchstaben/Ziffern bestehen.');
  return value;
}

export function swiftUiTemplate({name,appName,teamId}){
  check(typeof name==='string'&&/^[a-z0-9][a-z0-9-]{0,62}$/.test(name)&&!name.endsWith('-'),'iOS Repository-Name: Kleinbuchstaben, Zahlen und Bindestriche verwenden.');
  check(typeof appName==='string'&&appName.trim().length>0&&appName.trim().length<=70&&!/[\x00-\x1f]/.test(appName),'Ungueltiger App-Name.');
  appleTeamId(teamId);
  const bundleId='dev.bisqwitt.'+name, q=JSON.stringify;
  const ids={project:'100000000000000000000001',main:'100000000000000000000002',src:'100000000000000000000003',products:'100000000000000000000004',file:'100000000000000000000005',product:'100000000000000000000006',buildFile:'100000000000000000000007',target:'100000000000000000000008',sources:'100000000000000000000009',frameworks:'10000000000000000000000A',resources:'10000000000000000000000B',projectList:'10000000000000000000000C',targetList:'10000000000000000000000D',projectDebug:'10000000000000000000000E',projectRelease:'10000000000000000000000F',targetDebug:'100000000000000000000010',targetRelease:'100000000000000000000011'};
  const projectConfig='ALWAYS_SEARCH_USER_PATHS = NO; CLANG_ENABLE_MODULES = YES; IPHONEOS_DEPLOYMENT_TARGET = 17.0; SDKROOT = iphoneos; SWIFT_VERSION = 5.0;';
  const targetConfig='CODE_SIGN_STYLE = Automatic; DEVELOPMENT_TEAM = '+q(teamId)+'; GENERATE_INFOPLIST_FILE = YES; INFOPLIST_KEY_CFBundleDisplayName = '+q(appName.trim())+'; INFOPLIST_KEY_UIApplicationSceneManifest_Generation = YES; INFOPLIST_KEY_UILaunchScreen_Generation = YES; LD_RUNPATH_SEARCH_PATHS = ("$(inherited)", "@executable_path/Frameworks"); PRODUCT_BUNDLE_IDENTIFIER = '+q(bundleId)+'; PRODUCT_NAME = "$(TARGET_NAME)"; SUPPORTED_PLATFORMS = "iphoneos iphonesimulator"; TARGETED_DEVICE_FAMILY = "1,2"; CURRENT_PROJECT_VERSION = 1; MARKETING_VERSION = 1.0;';
  const lines=[
  '// !$*UTF8*$!', '{','  archiveVersion = 1;','  classes = {};','  objectVersion = 56;','  objects = {',
  '    '+ids.project+' = { isa = PBXProject; attributes = { LastSwiftUpdateCheck = 1600; LastUpgradeCheck = 1600; TargetAttributes = { '+ids.target+' = { CreatedOnToolsVersion = 16.0; DevelopmentTeam = '+q(teamId)+'; ProvisioningStyle = Automatic; }; }; }; buildConfigurationList = '+ids.projectList+'; compatibilityVersion = "Xcode 14.0"; developmentRegion = en; hasScannedForEncodings = 0; knownRegions = (en, Base); mainGroup = '+ids.main+'; productRefGroup = '+ids.products+'; projectDirPath = ""; projectRoot = ""; targets = ('+ids.target+',); };',
  '    '+ids.main+' = { isa = PBXGroup; children = ('+ids.src+', '+ids.products+',); sourceTree = "<group>"; };',
  '    '+ids.src+' = { isa = PBXGroup; children = ('+ids.file+',); path = Sources; sourceTree = "<group>"; };',
  '    '+ids.products+' = { isa = PBXGroup; children = ('+ids.product+',); name = Products; sourceTree = "<group>"; };',
  '    '+ids.file+' = { isa = PBXFileReference; lastKnownFileType = sourcecode.swift; path = App.swift; sourceTree = "<group>"; };',
  '    '+ids.product+' = { isa = PBXFileReference; explicitFileType = wrapper.application; includeInIndex = 0; path = '+q(name+'.app')+'; sourceTree = BUILT_PRODUCTS_DIR; };',
  '    '+ids.buildFile+' = { isa = PBXBuildFile; fileRef = '+ids.file+'; };',
  '    '+ids.target+' = { isa = PBXNativeTarget; buildConfigurationList = '+ids.targetList+'; buildPhases = ('+ids.sources+', '+ids.frameworks+', '+ids.resources+',); buildRules = (); dependencies = (); name = '+q(name)+'; productName = '+q(name)+'; productReference = '+ids.product+'; productType = "com.apple.product-type.application"; };',
  '    '+ids.sources+' = { isa = PBXSourcesBuildPhase; buildActionMask = 2147483647; files = ('+ids.buildFile+',); runOnlyForDeploymentPostprocessing = 0; };',
  '    '+ids.frameworks+' = { isa = PBXFrameworksBuildPhase; buildActionMask = 2147483647; files = (); runOnlyForDeploymentPostprocessing = 0; };',
  '    '+ids.resources+' = { isa = PBXResourcesBuildPhase; buildActionMask = 2147483647; files = (); runOnlyForDeploymentPostprocessing = 0; };',
  '    '+ids.projectList+' = { isa = XCConfigurationList; buildConfigurations = ('+ids.projectDebug+', '+ids.projectRelease+',); defaultConfigurationIsVisible = 0; defaultConfigurationName = Release; };',
  '    '+ids.targetList+' = { isa = XCConfigurationList; buildConfigurations = ('+ids.targetDebug+', '+ids.targetRelease+',); defaultConfigurationIsVisible = 0; defaultConfigurationName = Release; };',
  '    '+ids.projectDebug+' = { isa = XCBuildConfiguration; buildSettings = { '+projectConfig+' SWIFT_ACTIVE_COMPILATION_CONDITIONS = DEBUG; SWIFT_OPTIMIZATION_LEVEL = "-Onone"; }; name = Debug; };',
  '    '+ids.projectRelease+' = { isa = XCBuildConfiguration; buildSettings = { '+projectConfig+' SWIFT_COMPILATION_MODE = wholemodule; }; name = Release; };',
  '    '+ids.targetDebug+' = { isa = XCBuildConfiguration; buildSettings = { '+targetConfig+' }; name = Debug; };',
  '    '+ids.targetRelease+' = { isa = XCBuildConfiguration; buildSettings = { '+targetConfig+' }; name = Release; };',
  '  };','  rootObject = '+ids.project+';','}',''];
  const ref='<BuildableReference BuildableIdentifier="primary" BlueprintIdentifier="'+ids.target+'" BuildableName="'+name+'.app" BlueprintName="'+name+'" ReferencedContainer="container:App.xcodeproj"/>';
  const scheme='<?xml version="1.0" encoding="UTF-8"?>\n<Scheme LastUpgradeVersion="1600" version="1.7"><BuildAction parallelizeBuildables="YES" buildImplicitDependencies="YES"><BuildActionEntries><BuildActionEntry buildForTesting="YES" buildForRunning="YES" buildForProfiling="YES" buildForArchiving="YES" buildForAnalyzing="YES">'+ref+'</BuildActionEntry></BuildActionEntries></BuildAction><TestAction buildConfiguration="Debug" selectedDebuggerIdentifier="Xcode.DebuggerFoundation.Debugger.LLDB" selectedLauncherIdentifier="Xcode.DebuggerFoundation.Launcher.LLDB" shouldUseLaunchSchemeArgsEnv="YES"><Testables/></TestAction><LaunchAction buildConfiguration="Debug" selectedDebuggerIdentifier="Xcode.DebuggerFoundation.Debugger.LLDB" selectedLauncherIdentifier="Xcode.DebuggerFoundation.Launcher.LLDB" launchStyle="0" useCustomWorkingDirectory="NO"><BuildableProductRunnable runnableDebuggingMode="0">'+ref+'</BuildableProductRunnable></LaunchAction><ProfileAction buildConfiguration="Release" shouldUseLaunchSchemeArgsEnv="YES" useCustomWorkingDirectory="NO"><BuildableProductRunnable runnableDebuggingMode="0">'+ref+'</BuildableProductRunnable></ProfileAction><AnalyzeAction buildConfiguration="Debug"/><ArchiveAction buildConfiguration="Release" revealArchiveInOrganizer="YES"/></Scheme>\n';
  return {bundleId,scheme:name,container:'App.xcodeproj',files:{
    'App.xcodeproj/project.pbxproj':lines.join('\n'),
    ['App.xcodeproj/xcshareddata/xcschemes/'+name+'.xcscheme']:scheme,
    'Sources/App.swift':`import SwiftUI

@main
struct NewApp: App {
    var body: some Scene {
        WindowGroup {
            ContentView()
        }
    }
}

struct ContentView: View {
    var body: some View {
        VStack(spacing: 16) {
            Image(systemName: "swift")
                .font(.system(size: 48))
                .foregroundStyle(.tint)
            Text("Hallo!")
                .font(.largeTitle.bold())
            Text("Deine neue iOS-App ist bereit.")
                .foregroundStyle(.secondary)
        }
        .padding()
    }
}
`,
    '.gitignore':'DerivedData/\nbuild/\n*.xcuserstate\nxcuserdata/\n*.xcarchive\n*.ipa\n.DS_Store\n'
  }};
}

