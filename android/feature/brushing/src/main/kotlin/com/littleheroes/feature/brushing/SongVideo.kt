package com.littleheroes.feature.brushing

import android.annotation.SuppressLint
import android.content.Context
import android.net.Uri
import android.view.ViewGroup
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.webkit.CookieManager
import android.webkit.WebMessage
import android.webkit.WebMessagePort
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.viewinterop.AndroidView
import androidx.core.net.toUri
import androidx.lifecycle.compose.LifecycleResumeEffect

/** What the song tells the battle. */
internal interface SongEvents {
    fun loads()
    fun plays(on: Boolean)
    fun failed()

    /** The next song, or null for none. */
    fun ended(): String?
}

/**
 * YouTube's own player with nothing to press, as on the web. Once a song is over the page can only
 * be told to play another one, so the battle keeps the list.
 */
@Composable
internal fun SongVideo(id: String, isWanted: Boolean, volume: Int, events: SongEvents, modifier: Modifier = Modifier) {
    val player = remember { SongPlayer(events) }
    AndroidView(
        factory = { context -> songView(context).also { player.open(it, id) } },
        modifier = modifier,
        onRelease = { player.close() },
    )
    LaunchedEffect(id) { player.song(id) }
    LaunchedEffect(isWanted) { player.play(isWanted) }
    LaunchedEffect(volume) { player.volume(volume) }
    LifecycleResumeEffect(player) {
        player.isInSight(true)
        onPauseOrDispose { player.isInSight(false) }
    }
}

/** Without a size of its own, a WebView tells its page that it is 0 high. The song is then heard, but its picture stays black. */
internal fun songView(context: Context) = WebView(context).apply {
    layoutParams = ViewGroup.LayoutParams(MATCH_PARENT, MATCH_PARENT)
}

/** Talks to the page below with one word at a time, over a line that only that page holds. */
private class SongPlayer(private val events: SongEvents) {
    private var view: WebView? = null
    private var line: WebMessagePort? = null
    private var isWanted = true
    private var isInSight = true
    private var loudness = 100
    private var playing = ""

    @SuppressLint("SetJavaScriptEnabled", "ClickableViewAccessibility") // The player is made of it. Nothing in it can be touched.
    fun open(web: WebView, id: String) {
        view = web
        playing = id
        // YouTube wants to know which app this is.
        val home = "https://${web.context.packageName}/"
        web.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            mediaPlaybackRequiresUserGesture = false
            allowFileAccess = false
            allowContentAccess = false
            setGeolocationEnabled(false)
            setSupportMultipleWindows(false)
            javaScriptCanOpenWindowsAutomatically = false
            mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
        }
        CookieManager.getInstance().setAcceptThirdPartyCookies(web, false)
        web.setBackgroundColor(android.graphics.Color.BLACK)
        web.setOnTouchListener { _, _ -> true }
        web.isFocusable = false
        web.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest) = request.isForMainFrame

            override fun onPageFinished(view: WebView, url: String) {
                if (line == null) connect(view, home.toUri())
            }
        }
        web.loadDataWithBaseURL(home, SONG_PAGE, "text/html", "utf-8", null)
    }

    private fun connect(web: WebView, home: Uri) {
        val (mine, its) = web.createWebMessageChannel()
        line = mine
        mine.setWebMessageCallback(object : WebMessagePort.WebMessageCallback() {
            override fun onMessage(port: WebMessagePort, message: WebMessage) = hear(message.data)
        })
        web.postWebMessage(WebMessage("start $playing", arrayOf(its)), home)
        sync()
    }

    private fun hear(word: String?) {
        when (word) {
            "loads" -> {
                events.loads()
                sync()
            }
            "plays" -> events.plays(true)
            "stops" -> events.plays(false)
            "failed" -> events.failed()
            "ended" -> {
                val next = events.ended() ?: return
                // The same one again counts too.
                playing = next
                tell("song $next")
            }
        }
    }

    private fun tell(word: String) {
        line?.postMessage(WebMessage(word))
    }

    private fun sync() {
        tell("volume $loudness")
        tell(if (isWanted && isInSight) "play" else "pause")
    }

    fun song(id: String) {
        if (id == playing) return
        playing = id
        tell("song $id")
    }

    fun play(on: Boolean) {
        isWanted = on
        sync()
    }

    fun volume(part: Int) {
        loudness = part
        tell("volume $part")
    }

    fun isInSight(on: Boolean) {
        isInSight = on
        sync()
        if (on) view?.onResume() else view?.onPause()
    }

    fun close() {
        line?.close()
        line = null
        view?.destroy()
        view = null
    }
}

/** An ID is letters, numbers, - and _ only (BrushingSongs.isVideoId), so it can't be anything but a name here. */
private const val SONG_PAGE = """<!doctype html><html lang="en"><head><meta name="viewport" content="width=device-width">
<meta name="referrer" content="strict-origin-when-cross-origin">
<style>html,body,#song{margin:0;width:100%;height:100%;border:0;background:#000;overflow:hidden}</style></head><body><div id="song"></div>
<script>
var line, player, id, volume = 100, wanted = true, isReady = false, lastTry = 0;
function say(word) { line.postMessage(word); }
function apply() {
  if (!isReady) return;
  if (volume > 0) { player.unMute(); player.setVolume(volume); } else player.mute();
  if (wanted) player.playVideo(); else player.pauseVideo();
}
function hear(event) {
  var words = String(event.data).split(' ');
  if (words[0] === 'song') { id = words[1]; if (isReady) player.loadVideoById(id); }
  if (words[0] === 'volume') {
    volume = Number(words[1]);
    if (isReady) { if (volume > 0) { player.unMute(); player.setVolume(volume); } else player.mute(); }
  }
  if (words[0] === 'play' || words[0] === 'pause') { wanted = words[0] === 'play'; apply(); }
}
window.onYouTubeIframeAPIReady = function () {
  player = new YT.Player('song', {
    videoId: id,
    playerVars: { autoplay: 1, controls: 0, playsinline: 1, rel: 0, cc_load_policy: 1, cc_lang_pref: 'en' },
    events: {
      onReady: function () { isReady = true; say('loads'); apply(); },
      onError: function () { say('failed'); },
      onStateChange: function (event) {
        say(event.data === 1 ? 'plays' : 'stops');
        if (event.data === 1 && !wanted) player.pauseVideo();
        if (event.data === 0 && wanted) say('ended');
        // Nobody paused it, so something else took the sound for a moment.
        if (event.data === 2 && wanted && Date.now() - lastTry > 3000) { lastTry = Date.now(); player.playVideo(); }
      }
    }
  });
};
window.addEventListener('message', function (event) {
  if (line || !event.ports[0]) return;
  line = event.ports[0];
  line.onmessage = hear;
  id = String(event.data).split(' ')[1];
  var script = document.createElement('script');
  script.src = 'https://www.youtube.com/iframe_api';
  script.onerror = function () { say('failed'); };
  document.head.appendChild(script);
});
</script></body></html>"""
