package com.mididemobile

import android.content.Context
import android.media.AudioAttributes
import android.media.AudioFocusRequest
import android.media.AudioManager
import android.content.BroadcastReceiver
import android.content.Intent
import android.content.IntentFilter
import androidx.core.content.ContextCompat
import com.facebook.react.ReactPackage
import com.facebook.react.bridge.*
import com.facebook.react.uimanager.ViewManager
import com.facebook.react.modules.core.DeviceEventManagerModule
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.ServerSocket
import java.net.Socket
import java.net.URLDecoder
import java.util.UUID
import java.util.concurrent.ThreadPoolExecutor
import java.util.concurrent.ArrayBlockingQueue
import java.util.concurrent.TimeUnit

class MidideRuntime(private val context: ReactApplicationContext) : ReactContextBaseJavaModule(context), LifecycleEventListener {
  private var server: ServerSocket? = null
  private var url: String? = null
  private val token = UUID.randomUUID().toString()
  private val executor = ThreadPoolExecutor(4, 4, 0L, TimeUnit.MILLISECONDS, ArrayBlockingQueue<Runnable>(8))
  private val audio = context.getSystemService(Context.AUDIO_SERVICE) as AudioManager
  private var focus: AudioFocusRequest? = null
  private var focusListener: AudioManager.OnAudioFocusChangeListener? = null
  private val noisyReceiver = object : BroadcastReceiver() {
    override fun onReceive(context: Context?, intent: Intent?) { panic("audio-route-change") }
  }
  init {
    context.addLifecycleEventListener(this)
    ContextCompat.registerReceiver(context, noisyReceiver, IntentFilter(AudioManager.ACTION_AUDIO_BECOMING_NOISY), ContextCompat.RECEIVER_NOT_EXPORTED)
  }
  override fun getName() = "MidideRuntime"
  private fun panic(reason: String) {
    if (context.hasActiveReactInstance()) context.getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
      .emit("MidideLifecycle", Arguments.createMap().apply { putString("reason", reason) })
  }
  @ReactMethod fun addListener(event: String) {}
  @ReactMethod fun removeListeners(count: Int) {}
  @ReactMethod @Synchronized fun start(promise: Promise) {
    url?.let { promise.resolve(it); return }
    try { context.assets.open("midide/index.html").close() }
    catch (error: Exception) { promise.reject("ASSETS_UNAVAILABLE", "Offline bundle missing; run pnpm bundle:mobile at project root.", error); return }
    try {
      val socket = ServerSocket().apply { reuseAddress = true; bind(InetSocketAddress(InetAddress.getByName("127.0.0.1"), 18767), 8) }
      server = socket
      val value = "http://127.0.0.1:${socket.localPort}/$token/"
      url = value
      Thread({
        while (!socket.isClosed) {
          try { val client = socket.accept(); try { executor.execute { serve(client) } } catch (_: Exception) { client.close() } }
          catch (_: Exception) { if (!socket.isClosed) panic("server-error") }
        }
      }, "MidideLoopback").apply { isDaemon = true; start() }
      android.util.Log.i("MidideRuntime", "Bundled local origin: $value")
      promise.resolve(value)
    } catch (error: Exception) { promise.reject("SERVER_START", "Cannot open local resource service on port 18767. Close other Midide instances and retry.", error) }
  }
  private fun serve(client: Socket) {
    client.use { socket ->
      try {
        socket.soTimeout = 3000
        val input = socket.getInputStream()
        val header = StringBuilder()
        while (header.length < 8192 && !header.endsWith("\r\n\r\n")) {
          val b = input.read(); if (b < 0) return; header.append(b.toChar())
        }
        if (!header.endsWith("\r\n\r\n")) return
        val first = header.toString().substringBefore("\r\n").split(' ')
        if (first.size != 3 || first[0] != "GET") { respond(socket, 405, "text/plain", ByteArray(0)); return }
        val raw = first[1].substringBefore('?')
        if (!raw.startsWith("/$token/")) { respond(socket, 404, "text/plain", ByteArray(0)); return }
        val path = URLDecoder.decode(raw.removePrefix("/$token/"), "UTF-8").ifEmpty { "index.html" }
        if (!Regex("[A-Za-z0-9_./-]+").matches(path) || path.split('/').any { it == ".." || it == "." || it.isEmpty() }) {
          respond(socket, 403, "text/plain", ByteArray(0)); return
        }
        val bytes = try { context.assets.open("midide/$path").use { it.readBytes() } }
          catch (_: Exception) { respond(socket, 404, "text/plain", ByteArray(0)); return }
        respond(socket, 200, mime(path), bytes)
      } catch (_: Exception) { /* Closed or malformed connections are isolated. */ }
    }
  }
  private fun respond(socket: Socket, status: Int, mime: String, bytes: ByteArray) {
    val headers = "HTTP/1.1 $status OK\r\nContent-Type: $mime\r\nContent-Length: ${bytes.size}\r\nConnection: close\r\nX-Content-Type-Options: nosniff\r\nCache-Control: no-store\r\nContent-Security-Policy: default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; worker-src 'self' blob:; connect-src 'self'; media-src 'self' blob:; frame-src 'none'; object-src 'none'; base-uri 'self'\r\n\r\n"
    socket.getOutputStream().apply { write(headers.toByteArray(Charsets.US_ASCII)); write(bytes); flush() }
  }
  private fun mime(path: String) = when (path.substringAfterLast('.')) {
    "html" -> "text/html; charset=utf-8"; "js", "mjs" -> "text/javascript; charset=utf-8"
    "css" -> "text/css; charset=utf-8"; "json" -> "application/json"; "wasm" -> "application/wasm"
    "svg" -> "image/svg+xml"; "png" -> "image/png"; "woff2" -> "font/woff2"; "txt" -> "text/plain; charset=utf-8"
    else -> "application/octet-stream"
  }
  @ReactMethod fun activateAudio(promise: Promise) {
    try {
      val listener = AudioManager.OnAudioFocusChangeListener { change ->
        if (change != AudioManager.AUDIOFOCUS_GAIN) panic("audio-focus-loss")
      }
      focusListener = listener
      val result = if (android.os.Build.VERSION.SDK_INT >= 26) {
        val request = AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN)
          .setAudioAttributes(AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA).setContentType(AudioAttributes.CONTENT_TYPE_MUSIC).build())
          .setOnAudioFocusChangeListener(listener).build()
        focus = request; audio.requestAudioFocus(request)
      } else { @Suppress("DEPRECATION") audio.requestAudioFocus(listener, AudioManager.STREAM_MUSIC, AudioManager.AUDIOFOCUS_GAIN) }
      if (result == AudioManager.AUDIOFOCUS_REQUEST_GRANTED) promise.resolve(true)
      else promise.reject("AUDIO_FOCUS", "Audio focus was not granted")
    } catch (e: Exception) { promise.reject("AUDIO_FOCUS", e) }
  }
  @ReactMethod fun deactivateAudio(promise: Promise) { releaseFocus(); promise.resolve(true) }
  private fun releaseFocus() {
    if (android.os.Build.VERSION.SDK_INT >= 26) focus?.let { audio.abandonAudioFocusRequest(it) }
    else { @Suppress("DEPRECATION") focusListener?.let { audio.abandonAudioFocus(it) } }
    focus = null; focusListener = null
  }
  @ReactMethod @Synchronized fun stop() { server?.close(); server = null; url = null; releaseFocus() }
  override fun onHostResume() {}
  override fun onHostPause() { panic("background"); releaseFocus() }
  override fun onHostDestroy() { stop() }
  override fun invalidate() { stop(); executor.shutdownNow(); context.removeLifecycleEventListener(this); context.unregisterReceiver(noisyReceiver); super.invalidate() }
}
class MidideRuntimePackage : ReactPackage {
  override fun createNativeModules(context: ReactApplicationContext): List<NativeModule> = listOf(MidideRuntime(context))
  override fun createViewManagers(context: ReactApplicationContext): List<ViewManager<*, *>> = emptyList()
}
