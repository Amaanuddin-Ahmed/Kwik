import { AccountGate } from '../src/components/AccountGate';
import React from 'react';
import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { LIGHT_THEME } from '@kwik/design';

export default function RootLayout() {
  return (
    <SafeAreaProvider>
      <StatusBar style="dark" />
      <AccountGate><Stack
        screenOptions={{
          headerStyle: { backgroundColor: LIGHT_THEME.paper },
          headerTintColor: LIGHT_THEME.ink,
          headerShadowVisible: false,
          contentStyle: { backgroundColor: LIGHT_THEME.paper },
        }}
      >
        <Stack.Screen name="index" options={{ title: 'kwik', headerShown: false }} />
        <Stack.Screen name="pass" options={{ title: 'My pass' }} />
        <Stack.Screen name="scanner" options={{ title: 'Gate scanner', headerStyle: { backgroundColor: LIGHT_THEME.scannerBg }, headerTintColor: LIGHT_THEME.scannerInk }} />
        <Stack.Screen name="organise" options={{ title: 'Organise' }} />
        <Stack.Screen name="settings" options={{ title: 'Settings' }} />
      </Stack></AccountGate>
    </SafeAreaProvider>
  );
}
