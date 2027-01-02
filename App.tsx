import React from 'react';
import { StatusBar, StyleSheet, Text, View } from 'react-native';

// Proje iskeleti doğrulaması için yer tutucu başlangıç ekranı.
export default function App() {
  return (
    <View style={styles.container}>
      <StatusBar barStyle="dark-content" />
      <Text style={styles.title}>Ağaç Dikim Planlayıcı</Text>
      <Text style={styles.subtitle}>
        Proje iskeleti hazır. Arayüz ekranları sonraki adımlarda eklenecek.
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#FFFFFF',
    padding: 24,
  },
  title: {
    fontSize: 28,
    fontWeight: '700',
    color: '#111827',
    textAlign: 'center',
    marginBottom: 12,
  },
  subtitle: {
    fontSize: 18,
    lineHeight: 26,
    color: '#374151',
    textAlign: 'center',
  },
});
