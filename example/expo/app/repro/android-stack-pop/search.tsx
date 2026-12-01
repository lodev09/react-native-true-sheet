import { useRouter } from 'expo-router';
import { useEffect, useRef } from 'react';
import { Button, StyleSheet, Text, TextInput, View, type TextInputInstance } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

export default function Search() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const input = useRef<TextInputInstance>(null);

  useEffect(() => {
    const timer = setTimeout(() => input.current?.focus(), 300);
    return () => clearTimeout(timer);
  }, []);

  return (
    <View style={[styles.search, { paddingTop: insets.top + 10 }]}>
      <Text style={styles.title}>Search</Text>
      <TextInput ref={input} placeholder="Search" style={styles.input} />
      <Button title="Back" onPress={() => router.back()} />
    </View>
  );
}

const styles = StyleSheet.create({
  search: { flex: 1, backgroundColor: '#FFD786', paddingHorizontal: 12, gap: 6 },
  title: { fontSize: 18, fontWeight: '700' },
  input: { backgroundColor: '#FFFFFF', borderRadius: 4, paddingHorizontal: 12 },
});
