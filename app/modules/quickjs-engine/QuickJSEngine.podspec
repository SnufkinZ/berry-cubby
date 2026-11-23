Pod::Spec.new do |s|
  s.name = 'QuickJSEngine'
  s.version = '0.1.1'
  s.summary = 'Strawberry room interpreter'
  s.author = 'Strawberry'
  s.homepage = 'https://github.com/quickjs-ng/quickjs'
  s.license = { :type => 'MIT', :file => 'vendor/LICENSE' }
  s.source = { :git => 'https://github.com/quickjs-ng/quickjs.git', :tag => 'v0.12.1' }
  s.platform = :ios, '16.4'
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.source_files = 'ios/*.swift', 'core/*.{c,h}', 'vendor/quickjs-amalgam.c'
  s.preserve_paths = 'vendor/*.h'
  s.public_header_files = 'core/engine.h'
  s.pod_target_xcconfig = { 'DEFINES_MODULE' => 'YES' }
end
