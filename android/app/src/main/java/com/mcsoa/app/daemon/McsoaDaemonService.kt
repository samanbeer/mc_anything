package com.mcsoa.app.daemon

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.net.wifi.WifiManager
import android.os.Build
import android.os.IBinder
import android.os.PowerManager
import androidx.core.app.NotificationCompat
import com.mcsoa.app.AppConfig
import com.mcsoa.app.ExecutionMode
import com.mcsoa.app.MainActivity
import com.mcsoa.app.R
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.net.HttpURLConnection
import java.net.Inet4Address
import java.net.NetworkInterface
import java.net.URL

/**
 * Isolated background daemon process (`android:process=":daemon"`).
 * Survives WebView destruction / UI dismissal, keeps CPU + Wi-Fi awake with
 * PARTIAL_WAKE_LOCK and WIFI_MODE_FULL_LOW_LATENCY, and manages RootChrootEngine or ProotEngine.
 */
class McsoaDaemonService : Service() {

    companion object {
        private const val CHANNEL_ID = "mcsoa_daemon_channel"
        private const val NOTIF_ID = 1001
        private const val MAX_LOG_BYTES = 128 * 1024L
    }

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private var engine: RuntimeEngine? = null
    private var healthJob: Job? = null
    private var statsNotifJob: Job? = null
    private var wakeLock: PowerManager.WakeLock? = null
    private var wifiLock: WifiManager.WifiLock? = null

    @Volatile
    private var currentState: DaemonState = DaemonState.STOPPED
    @Volatile
    private var pendingStartAfterStop: Boolean = false
    @Volatile
    private var statusMessage: String = "Stopped"
    @Volatile
    private var activeMode: ExecutionMode = ExecutionMode.PROOT
    @Volatile
    private var activePort: Int = 3000
    @Volatile
    private var lastNotifTitle: String? = null
    @Volatile
    private var lastNotifText: String? = null

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        createNotificationChannel()
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        when (intent?.action) {
            DaemonContract.ACTION_QUERY_STATUS -> {
                broadcastState()
            }
            DaemonContract.ACTION_STOP -> {
                pendingStartAfterStop = false
                stopDaemonAndSelf()
            }
            DaemonContract.ACTION_RESTART -> {
                pendingStartAfterStop = false
                startForegroundNow("Restarting MCSOA...")
                scope.launch {
                    stopEngineGracefully()
                    delay(800)
                    startEngine()
                }
            }
            DaemonContract.ACTION_START, null -> {
                if (currentState == DaemonState.STOPPED || currentState == DaemonState.ERROR) {
                    pendingStartAfterStop = false
                    startForegroundNow("Starting MCSOA...")
                    scope.launch { startEngine() }
                } else if (currentState == DaemonState.STOPPING) {
                    // Queue immediate restart as soon as shutdown completes (prevents post-update STOPPED race)
                    pendingStartAfterStop = true
                    startForegroundNow("Restarting MCSOA...")
                } else {
                    broadcastState()
                }
            }
        }
        return START_STICKY
    }

    override fun onDestroy() {
        healthJob?.cancel()
        statsNotifJob?.cancel()
        releaseLocks()
        scope.cancel()
        super.onDestroy()
    }

    private suspend fun startEngine() {
        val config = AppConfig.load(this)
        activeMode = config.mode
        activePort = config.port

        val selectedEngine: RuntimeEngine = when (activeMode) {
            ExecutionMode.ROOT_CHROOT -> RootChrootEngine(this, activePort)
            ExecutionMode.PROOT -> ProotEngine(this, activePort)
        }
        engine = selectedEngine
        acquireLocks()

        // If MCSOA is already running and healthy on this port (e.g. survived an APK update or service restart),
        // verify it is running the currently installed Core version before adopting it.
        // If it's a stale lingering process after a Core OTA update, shut it down so the new backend boots cleanly.
        val healthUrl = "http://127.0.0.1:$activePort/api/health"
        val runningHealth = fetchHealthInfo(healthUrl)
        if (runningHealth != null) {
            val installedVer = AppConfig.readInstalledCoreVersion(this)
            val versionMatches = !runningHealth.stale &&
                (installedVer == "none" || runningHealth.version == installedVer)
            if (versionMatches) {
                val lanIp = detectLanIp() ?: "127.0.0.1"
                appendLog("=== Attached to running MCSOA instance (${runningHealth.version}) on port $activePort ===")
                updateState(DaemonState.RUNNING, "Online at http://$lanIp:$activePort")
                updateNotification(
                    title = "MCSOA • Running",
                    text = "Panel ready on port $activePort"
                )
                startLiveStatsNotificationLoop()
                return
            }

            appendLog(
                "=== Stale MCSOA backend detected (running=${runningHealth.version}, installed=$installedVer) — restarting ==="
            )
            updateState(DaemonState.STARTING, "Restarting updated MCSOA backend...")
            requestBackendShutdown(activePort)
            var cleared = false
            repeat(10) {
                delay(300)
                if (!probeHealth(healthUrl)) {
                    cleared = true
                    return@repeat
                }
            }
            if (!cleared) {
                selectedEngine.stop { line -> appendLog(line) }
                repeat(10) {
                    delay(300)
                    if (!probeHealth(healthUrl)) return@repeat
                }
            }
        }

        updateState(DaemonState.STARTING, "Starting MCSOA...")
        appendLog("=== Starting MCSOA (${activeMode.label}) on port $activePort ===")

        selectedEngine.start(
            onLog = { line -> appendLog(line) },
            onExit = { code ->
                if (currentState != DaemonState.STOPPING && currentState != DaemonState.STOPPED) {
                    appendLog("[MCSOA] Process exited unexpectedly with code $code")
                    updateState(DaemonState.ERROR, "MCSOA stopped unexpectedly (code $code)")
                    updateNotification("Stopped unexpectedly — tap to view log")
                }
            }
        )

        // Poll /api/health until MCSOA web server responds
        healthJob?.cancel()
        healthJob = scope.launch {
            repeat(60) {
                if (currentState == DaemonState.STOPPING || currentState == DaemonState.STOPPED) return@launch
                if (probeHealth(healthUrl)) {
                    val lanIp = detectLanIp() ?: "127.0.0.1"
                    updateState(DaemonState.RUNNING, "Online at http://$lanIp:$activePort")
                    updateNotification(
                        title = "MCSOA • Running",
                        text = "Panel ready on port $activePort"
                    )
                    startLiveStatsNotificationLoop()
                    return@launch
                }
                delay(1000)
            }
            if (currentState == DaemonState.STARTING) {
                updateState(DaemonState.ERROR, "MCSOA took too long to start on port $activePort")
                updateNotification("Startup timed out — tap to view log")
            }
        }
    }

    private fun stopDaemonAndSelf() {
        if (currentState == DaemonState.STOPPING) return
        scope.launch {
            stopEngineGracefully()
            if (pendingStartAfterStop) {
                pendingStartAfterStop = false
                delay(400)
                startEngine()
                return@launch
            }
            releaseLocks()
            stopForeground(STOP_FOREGROUND_REMOVE)
            stopSelf()
        }
    }

    private suspend fun stopEngineGracefully() {
        healthJob?.cancel()
        statsNotifJob?.cancel()
        updateState(DaemonState.STOPPING, "Stopping Minecraft servers safely...")
        updateNotification("Saving worlds & stopping...")

        // Gracefully stop any running Minecraft servers via MCSOA REST API before killing runtime
        stopRunningMinecraftServers(activePort)

        // Ask the backend process itself to exit cleanly over loopback (works even for adopted processes
        // or isolated chroot mount namespaces where /proc/<pid>/root matching can miss)
        requestBackendShutdown(activePort)
        val healthUrl = "http://127.0.0.1:$activePort/api/health"
        repeat(8) {
            delay(250)
            if (!probeHealth(healthUrl)) return@repeat
        }

        val activeEng = engine
        if (activeEng != null) {
            activeEng.stop { line -> appendLog(line) }
        } else if (probeHealth(healthUrl)) {
            val fallbackEngine: RuntimeEngine = when (activeMode) {
                ExecutionMode.ROOT_CHROOT -> RootChrootEngine(this, activePort)
                ExecutionMode.PROOT -> ProotEngine(this, activePort)
            }
            fallbackEngine.stop { line -> appendLog(line) }
        }
        engine = null
        updateState(DaemonState.STOPPED, "Stopped")
    }

    private suspend fun stopRunningMinecraftServers(port: Int) {
        try {
            val conn = URL("http://127.0.0.1:$port/api/servers").openConnection() as HttpURLConnection
            conn.connectTimeout = 2000
            conn.readTimeout = 2000
            if (conn.responseCode != 200) return
            val body = conn.inputStream.bufferedReader().readText()
            val arr = if (body.trimStart().startsWith("{")) {
                JSONObject(body).optJSONArray("servers") ?: JSONArray()
            } else {
                JSONArray(body)
            }
            val runningIds = mutableListOf<String>()
            for (i in 0 until arr.length()) {
                val obj = arr.getJSONObject(i)
                val status = obj.optString("status")
                if (status == "online" || status == "starting") {
                    runningIds.add(obj.getString("id"))
                }
            }
            if (runningIds.isEmpty()) return

            appendLog("[DAEMON] Sending graceful stop to ${runningIds.size} running Minecraft server(s)...")
            for (id in runningIds) {
                try {
                    val stopConn = URL("http://127.0.0.1:$port/api/servers/$id/stop").openConnection() as HttpURLConnection
                    stopConn.requestMethod = "POST"
                    stopConn.connectTimeout = 2000
                    stopConn.readTimeout = 2000
                    stopConn.responseCode
                } catch (_: Exception) {
                }
            }
            // Wait up to 15s for servers to save chunks and exit cleanly
            repeat(15) {
                delay(1000)
                try {
                    val hConn = URL("http://127.0.0.1:$port/api/health").openConnection() as HttpURLConnection
                    hConn.connectTimeout = 1500
                    hConn.readTimeout = 1500
                    val healthText = hConn.inputStream.bufferedReader().readText()
                    if (healthText.contains("\"runningServers\":0")) {
                        appendLog("[DAEMON] All Minecraft servers saved and stopped cleanly.")
                        return
                    }
                } catch (_: Exception) {
                    return
                }
            }
        } catch (_: Exception) {
            // Backend already down or unreachable
        }
    }

    private data class HealthInfo(val version: String, val stale: Boolean)

    private fun fetchHealthInfo(url: String): HealthInfo? {
        return try {
            val conn = URL(url).openConnection() as HttpURLConnection
            conn.connectTimeout = 1200
            conn.readTimeout = 1200
            if (conn.responseCode != 200) return null
            val body = conn.inputStream.bufferedReader().readText()
            val json = JSONObject(body)
            HealthInfo(
                version = json.optString("version", "unknown"),
                stale = json.optBoolean("stale", false)
            )
        } catch (_: Exception) {
            null
        }
    }

    private fun requestBackendShutdown(port: Int) {
        try {
            val conn = URL("http://127.0.0.1:$port/api/internal/shutdown").openConnection() as HttpURLConnection
            conn.requestMethod = "POST"
            conn.connectTimeout = 1500
            conn.readTimeout = 1500
            conn.responseCode
        } catch (_: Exception) {
        }
    }

    private fun probeHealth(url: String): Boolean {
        return try {
            val conn = URL(url).openConnection() as HttpURLConnection
            conn.connectTimeout = 1200
            conn.readTimeout = 1200
            conn.responseCode == 200
        } catch (_: Exception) {
            false
        }
    }

    @Suppress("DEPRECATION")
    private fun acquireLocks() {
        try {
            if (wakeLock == null) {
                val pm = getSystemService(Context.POWER_SERVICE) as PowerManager
                wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "mcsoa:daemon_wakelock").apply {
                    setReferenceCounted(false)
                    acquire()
                }
            }
            if (wifiLock == null) {
                val wm = applicationContext.getSystemService(Context.WIFI_SERVICE) as WifiManager
                val lockMode = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    WifiManager.WIFI_MODE_FULL_LOW_LATENCY
                } else {
                    WifiManager.WIFI_MODE_FULL_HIGH_PERF
                }
                wifiLock = wm.createWifiLock(lockMode, "mcsoa:daemon_wifilock").apply {
                    setReferenceCounted(false)
                    acquire()
                }
            }
        } catch (e: Exception) {
            appendLog("[WARN] Could not acquire power/wifi locks: ${e.message}")
        }
    }

    private fun releaseLocks() {
        try {
            if (wakeLock?.isHeld == true) wakeLock?.release()
            wakeLock = null
        } catch (_: Exception) {
        }
        try {
            if (wifiLock?.isHeld == true) wifiLock?.release()
            wifiLock = null
        } catch (_: Exception) {
        }
    }

    private fun startForegroundNow(text: String) {
        val title = "MCSOA is running"
        lastNotifTitle = title
        lastNotifText = text
        val notification = buildNotification(text, title)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            startForeground(
                NOTIF_ID,
                notification,
                ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC or ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE
            )
        } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            startForeground(NOTIF_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC)
        } else {
            startForeground(NOTIF_ID, notification)
        }
    }

    private fun startLiveStatsNotificationLoop() {
        statsNotifJob?.cancel()
        statsNotifJob = scope.launch {
            while (currentState == DaemonState.RUNNING) {
                try {
                    refreshLiveStatsNotification()
                } catch (_: Exception) {
                }
                delay(5_000)
            }
        }
    }

    private fun refreshLiveStatsNotification() {
        var arr: JSONArray? = null
        var cpuPct = 0
        var sysRamPct = 0

        // Prefer loopback-only /api/internal/status (works even when dashboard login is enabled)
        val internalJson = httpGetText("http://127.0.0.1:$activePort/api/internal/status")
        if (internalJson != null) {
            runCatching {
                val obj = JSONObject(internalJson)
                arr = obj.optJSONArray("servers") ?: JSONArray()
                cpuPct = obj.optDouble("cpuPercent", 0.0).toInt().coerceIn(0, 100)
                val used = obj.optDouble("memUsedMb", 0.0)
                val total = obj.optDouble("memTotalMb", 0.0)
                if (total > 0) sysRamPct = ((used / total) * 100.0).toInt().coerceIn(0, 100)
            }
        } else {
            // Fallback for older Core versions before /api/internal/status existed
            val serversJson = httpGetText("http://127.0.0.1:$activePort/api/servers")
            if (serversJson != null) {
                arr = if (serversJson.trimStart().startsWith("{")) {
                    JSONObject(serversJson).optJSONArray("servers") ?: JSONArray()
                } else {
                    JSONArray(serversJson)
                }
                val systemJson = httpGetText("http://127.0.0.1:$activePort/api/system")
                if (systemJson != null) {
                    runCatching {
                        val sys = JSONObject(systemJson)
                        cpuPct = sys.optDouble("cpuPercent", 0.0).toInt().coerceIn(0, 100)
                        val used = sys.optDouble("memUsedMb", 0.0)
                        val total = sys.optDouble("memTotalMb", 0.0)
                        if (total > 0) sysRamPct = ((used / total) * 100.0).toInt().coerceIn(0, 100)
                    }
                }
            }
        }

        val servers = arr
        if (servers == null) {
            updateNotification(
                title = "MCSOA • Running",
                text = "Panel ready on port $activePort • Tap Open"
            )
            return
        }

        val upServers = mutableListOf<JSONObject>()
        val busyServers = mutableListOf<JSONObject>()
        for (i in 0 until servers.length()) {
            val srv = servers.getJSONObject(i)
            when (srv.optString("status")) {
                "online", "starting" -> upServers.add(srv)
                "installing", "stopping" -> busyServers.add(srv)
            }
        }

        if (upServers.isEmpty()) {
            if (busyServers.isNotEmpty()) {
                val first = busyServers[0]
                val name = first.optString("name", "Server")
                val st = first.optString("status").replaceFirstChar { it.uppercase() }
                updateNotification(
                    title = "$name • $st",
                    text = "CPU $cpuPct% • RAM $sysRamPct% • Tap Open for progress"
                )
            } else {
                updateNotification(
                    title = "MCSOA • No server running",
                    text = "Idle • Tap Open to start a server"
                )
            }
            return
        }

        var totalOnline = 0
        var totalMax = 0
        var earliestStartMs = Long.MAX_VALUE
        var serverMemUsedMb = -1
        var serverMemLimitMb = 0

        for (srv in upServers) {
            totalOnline += srv.optInt("playersOnline", 0)
            totalMax += srv.optInt("playersMax", 20)
            val started = srv.optLong("startedAt", 0L)
            if (started > 0L && started < earliestStartMs) earliestStartMs = started
            if (!srv.isNull("memoryUsedMb")) {
                val used = srv.optInt("memoryUsedMb", -1)
                if (used >= 0) {
                    if (serverMemUsedMb < 0) serverMemUsedMb = 0
                    serverMemUsedMb += used
                }
            }
            serverMemLimitMb += srv.optInt("memoryMb", 0)
        }

        val ramPct = if (serverMemUsedMb >= 0 && serverMemLimitMb > 0) {
            ((serverMemUsedMb.toDouble() / serverMemLimitMb.toDouble()) * 100.0).toInt().coerceIn(0, 100)
        } else {
            sysRamPct
        }

        val uptimeStr = if (earliestStartMs < Long.MAX_VALUE) {
            formatUptime(System.currentTimeMillis() - earliestStartMs)
        } else {
            "starting"
        }

        val title = if (upServers.size == 1) {
            val first = upServers[0]
            val name = first.optString("name", "Server")
            val st = if (first.optString("status") == "starting") "Starting" else "Online"
            "$name • $st ($totalOnline/$totalMax)"
        } else {
            "${upServers.size} servers UP • $totalOnline/$totalMax players"
        }

        val body = "CPU $cpuPct% • RAM $ramPct% • Players $totalOnline/$totalMax • Up $uptimeStr"
        updateNotification(title = title, text = body)
    }

    private fun httpGetText(url: String): String? {
        return try {
            val conn = URL(url).openConnection() as HttpURLConnection
            conn.connectTimeout = 1500
            conn.readTimeout = 2000
            if (conn.responseCode != 200) return null
            conn.inputStream.bufferedReader().readText()
        } catch (_: Exception) {
            null
        }
    }

    private fun formatUptime(ms: Long): String {
        val totalSec = (ms / 1000L).coerceAtLeast(0L)
        val days = totalSec / 86400
        val hours = (totalSec % 86400) / 3600
        val mins = (totalSec % 3600) / 60
        val secs = totalSec % 60
        return when {
            days > 0 -> "${days}d ${hours}h"
            hours > 0 -> "${hours}h ${mins}m"
            mins > 0 -> "${mins}m"
            else -> "${secs}s"
        }
    }

    private fun updateNotification(text: String, title: String = "MCSOA is running") {
        // Avoid redundant silent notify calls when nothing changed (especially while idle)
        if (title == lastNotifTitle && text == lastNotifText) return
        lastNotifTitle = title
        lastNotifText = text
        val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        nm.notify(NOTIF_ID, buildNotification(text, title))
    }

    private fun buildNotification(contentText: String, title: String = "MCSOA is running"): Notification {
        val openIntent = Intent(this, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
        }
        val openPending = PendingIntent.getActivity(
            this, 0, openIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        val stopIntent = Intent(this, McsoaDaemonService::class.java).apply {
            action = DaemonContract.ACTION_STOP
        }
        val stopPending = PendingIntent.getService(
            this, 1, stopIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        return NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_launcher_foreground)
            .setContentTitle(title)
            .setContentText(contentText)
            .setStyle(NotificationCompat.BigTextStyle().bigText(contentText))
            .setOngoing(true)
            .setSilent(true)
            .setOnlyAlertOnce(true)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE)
            .setContentIntent(openPending)
            .addAction(0, "Open", openPending)
            .addAction(0, "Stop", stopPending)
            .build()
    }

    private fun createNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val channel = NotificationChannel(
                CHANNEL_ID,
                "MCSOA Background Server",
                NotificationManager.IMPORTANCE_LOW
            ).apply {
                description = "Keeps your Minecraft server running in the background"
                setSound(null, null)
                enableVibration(false)
                enableLights(false)
                setShowBadge(false)
            }
            val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            nm.createNotificationChannel(channel)
        }
    }

    private fun updateState(state: DaemonState, message: String) {
        currentState = state
        statusMessage = message
        broadcastState()
    }

    private fun broadcastState() {
        val lanIp = detectLanIp() ?: "127.0.0.1"
        val intent = Intent(DaemonContract.BROADCAST_STATE).apply {
            setPackage(packageName)
            putExtra(DaemonContract.EXTRA_STATE, currentState.name)
            putExtra(DaemonContract.EXTRA_MESSAGE, statusMessage)
            putExtra(DaemonContract.EXTRA_MODE, activeMode.id)
            putExtra(DaemonContract.EXTRA_URL, "http://127.0.0.1:$activePort/server")
            putExtra(DaemonContract.EXTRA_LAN_URL, "http://$lanIp:$activePort/server")
        }
        sendBroadcast(intent)
    }

    private fun appendLog(line: String) {
        try {
            val logFile = AppConfig.daemonLogFile(this)
            if (logFile.exists() && logFile.length() > MAX_LOG_BYTES) {
                val tail = logFile.readLines().takeLast(200).joinToString("\n")
                logFile.writeText("$tail\n")
            }
            logFile.appendText("$line\n")
        } catch (_: Exception) {
        }
    }

    private fun detectLanIp(): String? {
        return try {
            val interfaces = NetworkInterface.getNetworkInterfaces() ?: return null
            for (iface in interfaces) {
                if (!iface.isUp || iface.isLoopback) continue
                for (addr in iface.inetAddresses) {
                    if (addr is Inet4Address && !addr.isLoopbackAddress && addr.isSiteLocalAddress) {
                        return addr.hostAddress
                    }
                }
            }
            null
        } catch (_: Exception) {
            null
        }
    }
}
