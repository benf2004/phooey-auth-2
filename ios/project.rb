require 'xcodeproj'
p=Xcodeproj::Project.new('PhooeyAuth.xcodeproj')
app=p.new_target(:application,'PhooeyAuth',:ios,'18.0')
ext=p.new_target(:app_extension,'AutoFill',:ios,'18.0')
app.add_dependency(ext)
copy=app.new_copy_files_build_phase('Embed App Extensions')
copy.dst_subfolder_spec='13'
copy.add_file_reference(ext.product_reference)
lib=p.new_file('Frameworks/Clibsodium.xcframework')
shared=(Dir['Shared/*.swift']+Dir['Argon/src/**/*.c']).map{|s|p.new_file(s)}
[app,ext].each do |t|
 dir=t==app ? 'App' : 'Provider'
 t.frameworks_build_phase.add_file_reference(lib)
 t.add_file_references(shared+Dir[dir+'/*.swift'].map{|s|p.new_file(s)})
 t.build_configurations.each do |c|
  b=c.build_settings
  b.delete('ASSETCATALOG_COMPILER_GLOBAL_ACCENT_COLOR_NAME')
  b['SWIFT_INCLUDE_PATHS']=['$(SRCROOT)/Argon/include','$(SRCROOT)/../core/include']
  b['LIBRARY_SEARCH_PATHS']=['$(inherited)','$(SRCROOT)/../core/lib/$(PLATFORM_NAME)']
  b['HEADER_SEARCH_PATHS']='$(inherited) $(SRCROOT)/Argon/include'
  b['SWIFT_VERSION']='5.0'
  b['IPHONEOS_DEPLOYMENT_TARGET']='18.0'
  b['PRODUCT_BUNDLE_IDENTIFIER']='foo.phooey.auth'+(t==app ? '' : '.autofill')
  b['CODE_SIGN_ENTITLEMENTS']=dir+'/Auth.entitlements'
  b['TARGETED_DEVICE_FAMILY']='1,2'
  b['MARKETING_VERSION']='0.1.0'
  b['CURRENT_PROJECT_VERSION']='1'
  b['GENERATE_INFOPLIST_FILE']='NO'
  b['INFOPLIST_FILE']=dir+'/Info.plist'
  b['PRODUCT_NAME']='$(TARGET_NAME)'
  b['LD_RUNPATH_SEARCH_PATHS']='$(inherited) @executable_path/Frameworks @executable_path/../../Frameworks'
  b['ASSETCATALOG_COMPILER_APPICON_NAME']='PhooeyIcon' if t==app
  b['SKIP_INSTALL']='YES' if t==ext
  b['APPLICATION_EXTENSION_API_ONLY']='YES' if t==ext
  b['SWIFT_ACTIVE_COMPILATION_CONDITIONS']='DEBUG' if c.name=='Debug'
 end
 info={'CFBundleIdentifier'=>'$(PRODUCT_BUNDLE_IDENTIFIER)','CFBundleDisplayName'=>'Phooey Auth','CFBundleName'=>'$(PRODUCT_NAME)','CFBundleExecutable'=>'$(EXECUTABLE_NAME)','CFBundlePackageType'=>t==app ? 'APPL' : 'XPC!','CFBundleShortVersionString'=>'$(MARKETING_VERSION)','CFBundleVersion'=>'$(CURRENT_PROJECT_VERSION)','NSFaceIDUsageDescription'=>'Verify your identity before opening codes.','KeychainGroup'=>'$(AppIdentifierPrefix)foo.phooey.auth.shared'}
 if t==app
  info['CFBundleURLTypes']=[{'CFBundleURLName'=>'foo.phooey.auth.totp','CFBundleURLSchemes'=>['otpauth']}]
  info['UILaunchScreen']={}
  info['UISupportedInterfaceOrientations~ipad']=%w[UIInterfaceOrientationPortrait UIInterfaceOrientationLandscapeLeft UIInterfaceOrientationLandscapeRight UIInterfaceOrientationPortraitUpsideDown]
  info['UIApplicationSceneManifest']={'UIApplicationSupportsMultipleScenes'=>false}
  info['NSCameraUsageDescription']='Scan a setup QR code on this device.'
 else
  info['NSExtension']={'NSExtensionPointIdentifier'=>'com.apple.authentication-services-credential-provider-ui','NSExtensionPrincipalClass'=>'$(PRODUCT_MODULE_NAME).CredentialProvider','NSExtensionAttributes'=>{'ASCredentialProviderExtensionCapabilities'=>{'ProvidesOneTimeCodes'=>true,'ProvidesPasswords'=>false}}}
 end
 Xcodeproj::Plist.write_to_path(info,dir+'/Info.plist')
 Xcodeproj::Plist.write_to_path((t==app ? {'com.apple.developer.associated-domains'=>['applinks:auth.phooey.foo','webcredentials:auth.phooey.foo']} : {}).merge({'com.apple.security.application-groups'=>['group.foo.phooey.auth'],'keychain-access-groups'=>['$(AppIdentifierPrefix)foo.phooey.auth.shared'],'com.apple.developer.authentication-services.autofill-credential-provider'=>true}),dir+'/Auth.entitlements')
end
['App/Brand.xcassets','App/catalog.json','../core/THIRD-PARTY.txt','../src/password-policy.json','../src/otp-template.txt','App/srp-bundle.js','App/PhooeyIcon.icon'].each do |asset|
 f=p.new_file(asset)
 f.last_known_file_type='folder.iconcomposer.icon' if asset.end_with?('.icon')
 app.resources_build_phase.add_file_reference(f)
end
p.build_configurations.each{|c|c.build_settings.delete('ASSETCATALOG_COMPILER_GLOBAL_ACCENT_COLOR_NAME')}
ui=p.new_target(:ui_test_bundle,'PhooeyAuthUITests',:ios,'18.0')
ui.add_dependency(app)
ui.add_file_references(Dir['UITests/*.swift'].map{|f|p.new_file(f)})
ui.build_configurations.each do |c|
 b=c.build_settings
 b['TEST_TARGET_NAME']='PhooeyAuth'
 b['GENERATE_INFOPLIST_FILE']='YES'
 b['SWIFT_VERSION']='5.0'
 b['PRODUCT_BUNDLE_IDENTIFIER']='foo.phooey.auth.uitests'
 b['TARGETED_DEVICE_FAMILY']='1,2'
end
p.save
p.recreate_user_schemes
scheme=Xcodeproj::XCScheme.new
scheme.configure_with_targets(app,ui)
scheme.save_as(p.path,'PhooeyAuth',true)
