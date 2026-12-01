import { NativeTabs } from 'expo-router/native-tabs';

export default function HomeTabs() {
  return (
    <NativeTabs hidden>
      <NativeTabs.Trigger name="index">
        <NativeTabs.Trigger.Label>Home</NativeTabs.Trigger.Label>
      </NativeTabs.Trigger>
    </NativeTabs>
  );
}
