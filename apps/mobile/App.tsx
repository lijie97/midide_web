import React, {useCallback, useEffect, useRef, useState} from 'react';
import {AppState, NativeEventEmitter, NativeModules, SafeAreaView, StatusBar, StyleSheet, Text, TouchableOpacity, View} from 'react-native';
import {WebView, WebViewMessageEvent} from 'react-native-webview';

const runtime = NativeModules.MidideRuntime as {
  start(): Promise<string>;
  activateAudio(): Promise<boolean>;
  deactivateAudio(): Promise<boolean>;
  stop(): void;
};

export default function App({audit = false}: {audit?: boolean}): React.JSX.Element {
  const web = useRef<WebView>(null);
  const [url, setUrl] = useState<string>();
  const [error, setError] = useState<string>();
  const panic = useCallback((reason: string) => {
    const detail = JSON.stringify({type: 'panic', reason});
    web.current?.injectJavaScript(`window.dispatchEvent(new CustomEvent('midide-native-lifecycle', {detail: ${detail}})); true;`);
  }, []);
  useEffect(() => {
    let alive = true;
    runtime.start().then(value => alive && setUrl(audit ? `${value}?audit=1` : value)).catch(e => alive && setError(String(e)));
    const state = AppState.addEventListener('change', next => {
      if (next !== 'active') { panic('background'); runtime.deactivateAudio().catch(() => {}); }
    });
    const native = new NativeEventEmitter(NativeModules.MidideRuntime).addListener('MidideLifecycle', event => panic(event.reason));
    return () => { alive = false; panic('unmount'); state.remove(); native.remove(); runtime.stop(); };
  }, [panic, audit]);
  const message = useCallback(async (event: WebViewMessageEvent) => {
    // Only this app's token-scoped loopback page may control the audio session.
    if (!url || !event.nativeEvent.url.startsWith(url)) return;
    try {
      const payload = JSON.parse(event.nativeEvent.data);
      if (payload.type === 'audio-start') {
        try {
          await runtime.activateAudio();
          web.current?.injectJavaScript(`window.dispatchEvent(new CustomEvent('midide-native-audio', {detail: {active: true}})); true;`);
        } catch (e) {
          panic('audio-focus-denied');
          web.current?.injectJavaScript(`window.dispatchEvent(new CustomEvent('midide-native-audio', {detail: {active: false, error: ${JSON.stringify(String(e))}}})); true;`);
        }
      } else if (payload.type === 'audio-stop') {
        panic('audio-stop'); await runtime.deactivateAudio();
      } else if (payload.type === 'audio-diagnostic') {
        console.warn('MidideAudioAudit', JSON.stringify(payload.data));
      }
    } catch { /* Ignore unsupported/malformed messages; no per-note native bridge. */ }
  }, [url, panic]);
  return <SafeAreaView style={styles.root}>
    <StatusBar hidden />
    {error ? <View style={styles.message}><Text style={styles.heading}>Midide 无法加载</Text><Text style={styles.text}>{error}</Text><TouchableOpacity onPress={() => {setError(undefined); if (url) web.current?.reload(); else runtime.start().then(setUrl).catch(e => setError(String(e)));}}><Text style={styles.link}>重新加载</Text></TouchableOpacity></View>
      : url ? <WebView ref={web} source={{uri: url}} style={styles.web}
        // Let the callback inspect every URL; RN's whitelist rejection otherwise opens URLs in the OS browser.
        originWhitelist={['*']} onMessage={message}
        onShouldStartLoadWithRequest={request => request.url === 'about:blank' || request.url.startsWith(url)}
        onError={event => {panic('webview-error'); setError(event.nativeEvent.description);}}
        onContentProcessDidTerminate={() => {panic('web-process-terminated'); web.current?.reload();}}
        onRenderProcessGone={() => {panic('web-process-terminated'); web.current?.reload();}}
        javaScriptEnabled domStorageEnabled allowsInlineMediaPlayback mediaPlaybackRequiresUserAction={false}
        allowFileAccess={false} allowFileAccessFromFileURLs={false} allowUniversalAccessFromFileURLs={false}
        mixedContentMode="never" setSupportMultipleWindows={false} javaScriptCanOpenWindowsAutomatically={false}
        bounces={false} overScrollMode="never" scrollEnabled={false} />
      : <View style={styles.message}><Text style={styles.heading}>Midide</Text><Text style={styles.text}>正在打开离线演奏界面…</Text></View>}
  </SafeAreaView>;
}
const styles = StyleSheet.create({
  root: {flex: 1, backgroundColor: '#101318'}, web: {flex: 1, backgroundColor: '#101318'},
  message: {flex: 1, justifyContent: 'center', alignItems: 'center', padding: 32, gap: 16},
  heading: {fontSize: 24, color: '#fff'}, text: {color: '#bbb', textAlign: 'center'}, link: {color: '#e8b86d', padding: 12},
});
