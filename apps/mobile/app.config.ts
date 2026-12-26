import type { ExpoConfig } from 'expo/config';

const env = process.env['EXPO_PUBLIC_KWIK_ENV'] ?? 'development';
const appName = process.env['KWIK_APP_NAME'] ?? 'kwik';
const scheme = process.env['KWIK_APP_SCHEME'] ?? 'kwik';
const androidPkg = process.env['KWIK_ANDROID_PACKAGE'] ?? (env === 'production' ? 'app.kwik.campus' : `app.kwik.${env}`);
const iosBundle = process.env['KWIK_IOS_BUNDLE_ID'] ?? androidPkg;

const config: ExpoConfig = {
  name: appName,
  slug: 'kwik',
  icon: './assets/icon.png',
  version: '0.1.0',
  scheme,
  orientation: 'portrait',
  userInterfaceStyle: 'automatic',
  platforms: ['android', 'ios', 'web'],
  newArchEnabled: true,
  ios: {
    bundleIdentifier: iosBundle,
    supportsTablet: true,
    infoPlist: {
      NSCameraUsageDescription: 'kwik uses the camera only to scan student passes and event links during check-in.',
      NSPhotoLibraryUsageDescription: 'Not used by kwik attendance scanning.',
    },
    config: {
      usesNonExemptEncryption: false,
    },
  },
  android: {
    package: androidPkg,
    allowBackup: false, // Exclude encrypted offline SQLCipher databases & journals from OS backups!
    permissions: ['android.permission.CAMERA', 'android.permission.INTERNET'],
    adaptiveIcon: {
      backgroundColor: '#095440',
      foregroundImage: './assets/icon.png',
    },
  },
  plugins: [
    'expo-router',
    [
      'expo-camera',
      {
        cameraPermission: 'kwik uses the camera to scan passes and event codes at the entrance.',
        microphonePermission: false,
        recordAudioAndroid: false,
      },
    ],
    [
      'expo-sqlite',
      {
        enableFTS: false,
        useSQLCipher: true, // Required for encrypted offline queue (R8, Section 11)!
      },
    ],
    'expo-secure-store',
  ],
  extra: {
    kwikEnv: env,
    isNonProduction: env !== 'production',
  },
};

export default config;
