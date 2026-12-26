package com.mcsoa.app

import android.Manifest
import android.annotation.SuppressLint
import android.app.DownloadManager
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Environment
import android.os.PowerManager
import android.os.StatFs
import android.provider.Settings
import android.system.Os
import android.system.OsConstants
import android.view.View
import android.view.ViewGroup
import android.webkit.JavascriptInterface
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Button
import android.widget.FrameLayout
import android.widget.ImageButton
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.RadioButton
import android.widget.RadioGroup
import android.widget.ScrollView
import android.widget.TextView
import android.widget.Toast
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AlertDialog
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import com.google.android.material.bottomsheet.BottomSheetDialog
import com.mcsoa.app.bootstrap.RootfsInstaller
import com.mcsoa.app.daemon.DaemonContract
import com.mcsoa.app.daemon.DaemonState
import com.mcsoa.app.daemon.McsoaDaemonService
import com.mcsoa.app.updater.UpdateCheckResult
import com.mcsoa.app.updater.UpdateManager
import com.topjohnwu.superuser.Shell
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONObject
import java.io.File

/**
 * Main UI Process (`com.mcsoa.app`).
 * Keeps ONLY the UI shell + WebView. Destroys WebView whenever the activity goes to background
 * (onStop) to immediately release ~150-300 MB of Chromium RAM for the Minecraft server running in `:daemon`.
 */
class MainActivity : AppCompatActivity() {

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main)

    private lateinit var webViewContainer: FrameLayout
    private lateinit var overlayContainer: ScrollView
    private lateinit var setupPanel: LinearLayout
    private lateinit var statusPanel: LinearLayout
    private lateinit var progressBar: ProgressBar
    private lateinit var tvStatus: TextView
    private lateinit var tvErrorLog: TextView
    private lateinit var tvRootStatus: TextView
    private lateinit var tvPpkHint: TextView
    private lateinit var rgMode: RadioGroup
    private lateinit var rbRootChroot: RadioButton
    private lateinit var rbProot: RadioButton
    private lateinit var btnInstallAndStart: Button
    private lateinit var btnRetryStart: Button
    private lateinit var btnViewLogs: Button
    private lateinit var btnNativeSettings: ImageButton
    private lateinit var updateBanner: LinearLayout
    private lateinit var updateBannerText: TextView
    private lateinit var updateBannerAction: TextView
    private lateinit var updateOverlay: LinearLayout
    private lateinit var tvUpdateBadge: TextView
    private lateinit var tvUpdateTitle: TextView
    private lateinit var tvUpdateStatus: TextView
    private lateinit var tvUpdatePercent: TextView
    private lateinit var updateProgressBar: ProgressBar

    private var webView: WebView? = null
    private var lastLoadedUrl: String? = null
    private var currentDaemonState: DaemonState = DaemonState.STOPPED
    private var isApplyingCoreUpdate: Boolean = false
    private var currentLanUrl: String = ""
    private var pendingUpdate: UpdateCheckResult? = null
    private var lastUpdateCheckMs: Long = 0L

    private var fileChooserCallback: ValueCallback<Array<Uri>>? = null
    private val filePickerLauncher =
        registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
            val uris = WebChromeClient.FileChooserParams.parseResult(result.resultCode, result.data)
            fileChooserCallback?.onReceiveValue(uris)
            fileChooserCallback = null
        }

    private val notifPermLauncher =
        registerForActivityResult(ActivityResultContracts.RequestPermission()) { /* best effort */ }

    private val daemonReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context?, intent: Intent?) {
            if (intent?.action != DaemonContract.BROADCAST_STATE) return
            val stateName = intent.getStringExtra(DaemonContract.EXTRA_STATE) ?: return
            val state = runCatching { DaemonState.valueOf(stateName) }.getOrDefault(DaemonState.STOPPED)
            val msg = intent.getStringExtra(DaemonContract.EXTRA_MESSAGE) ?: ""
            val localUrl = intent.getStringExtra(DaemonContract.EXTRA_URL) ?: "http://127.0.0.1:3000/server"
            currentLanUrl = intent.getStringExtra(DaemonContract.EXTRA_LAN_URL) ?: localUrl
            onDaemonStateChanged(state, msg, localUrl)
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_main)
        bindViews()
        setupBackNavigation()
        requestNotificationPermissionIfNeeded()

        val config = AppConfig.load(this)
        if (!config.bootstrapped) {
            showFirstRunSetup()
        } else {
            ensureBatteryOptimizationExempt()
        }
    }

    override fun onStart() {
        super.onStart()
        val filter = IntentFilter(DaemonContract.BROADCAST_STATE)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            registerReceiver(daemonReceiver, filter, RECEIVER_NOT_EXPORTED)
        } else {
            @Suppress("UnspecifiedRegisterReceiverFlag")
            registerReceiver(daemonReceiver, filter)
        }

        val config = AppConfig.load(this)
        if (config.bootstrapped && !isApplyingCoreUpdate) {
            openMainMenuOrStart(config)
            checkForUpdatesIfNeeded()
        }
    }

    override fun onStop() {
        super.onStop()
        try {
            unregisterReceiver(daemonReceiver)
        } catch (_: Exception) {
        }
        // Release Chromium WebView memory immediately when UI goes to background!
        destroyWebViewToFreeRam()
    }

    override fun onDestroy() {
        destroyWebViewToFreeRam()
        scope.cancel()
        super.onDestroy()
    }

    private fun bindViews() {
        webViewContainer = findViewById(R.id.webViewContainer)
        overlayContainer = findViewById(R.id.overlayContainer)
        setupPanel = findViewById(R.id.setupPanel)
        statusPanel = findViewById(R.id.statusPanel)
        progressBar = findViewById(R.id.progressBar)
        tvStatus = findViewById(R.id.tvStatus)
        tvErrorLog = findViewById(R.id.tvErrorLog)
        tvRootStatus = findViewById(R.id.tvRootStatus)
        tvPpkHint = findViewById(R.id.tvPpkHint)
        rgMode = findViewById(R.id.rgMode)
        rbRootChroot = findViewById(R.id.rbRootChroot)
        rbProot = findViewById(R.id.rbProot)
        btnInstallAndStart = findViewById(R.id.btnInstallAndStart)
        btnRetryStart = findViewById(R.id.btnRetryStart)
        btnViewLogs = findViewById(R.id.btnViewLogs)
        btnNativeSettings = findViewById(R.id.btnNativeSettings)
        updateBanner = findViewById(R.id.updateBanner)
        updateBannerText = findViewById(R.id.updateBannerText)
        updateBannerAction = findViewById(R.id.updateBannerAction)
        updateOverlay = findViewById(R.id.updateOverlay)
        tvUpdateBadge = findViewById(R.id.tvUpdateBadge)
        tvUpdateTitle = findViewById(R.id.tvUpdateTitle)
        tvUpdateStatus = findViewById(R.id.tvUpdateStatus)
        tvUpdatePercent = findViewById(R.id.tvUpdatePercent)
        updateProgressBar = findViewById(R.id.updateProgressBar)

        btnRetryStart.setOnClickListener {
            showLoadingOverlay("Starting MCSOA...", indeterminate = true)
            startDaemonService()
        }
        btnViewLogs.setOnClickListener { showLogsDialog() }
        btnNativeSettings.setOnClickListener { showNativeSettingsDialog() }

        val openUpdateDialog = View.OnClickListener {
            pendingUpdate?.let { showUpdateDialog(it) }
        }
        updateBanner.setOnClickListener(openUpdateDialog)
        updateBannerAction.setOnClickListener(openUpdateDialog)

        rgMode.setOnCheckedChangeListener { _, checkedId ->
            tvPpkHint.visibility =
                if (checkedId == R.id.rbProot && Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                    View.VISIBLE
                } else {
                    View.GONE
                }
        }
    }

    private fun setupBackNavigation() {
        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                val wv = webView
                if (wv != null && wv.canGoBack()) {
                    wv.goBack()
                } else {
                    // Move task to back instead of killing daemon
                    moveTaskToBack(true)
                }
            }
        })
    }

    private fun showFirstRunSetup() {
        overlayContainer.visibility = View.VISIBLE
        webViewContainer.visibility = View.GONE
        btnNativeSettings.visibility = View.GONE
        setupPanel.visibility = View.VISIBLE
        statusPanel.visibility = View.GONE

        // Default to Non-Root PRoot (works on every phone); Root Chroot stays selectable for advanced users
        rbProot.isChecked = true
        rbRootChroot.isEnabled = true
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            tvPpkHint.visibility = View.VISIBLE
        }

        btnInstallAndStart.setOnClickListener {
            val chosenMode = if (rbRootChroot.isChecked) ExecutionMode.ROOT_CHROOT else ExecutionMode.PROOT
            if (chosenMode == ExecutionMode.ROOT_CHROOT) {
                verifyRootBeforeAction(
                    onGranted = { beginFirstRunInstall(ExecutionMode.ROOT_CHROOT) },
                    onFallbackToProot = {
                        rbProot.isChecked = true
                        beginFirstRunInstall(ExecutionMode.PROOT)
                    }
                )
            } else {
                beginFirstRunInstall(ExecutionMode.PROOT)
            }
        }
    }

    private fun beginFirstRunInstall(chosenMode: ExecutionMode) {
        setupPanel.visibility = View.GONE
        showLoadingOverlay("Preparing automatic Debian & MCSOA setup...", indeterminate = false)
        progressBar.progress = 0

        scope.launch {
            try {
                withContext(Dispatchers.IO) {
                    RootfsInstaller.installAll(this@MainActivity, chosenMode) { pct, msg ->
                        runOnUiThread {
                            progressBar.isIndeterminate = false
                            progressBar.progress = pct
                            tvStatus.text = msg
                        }
                    }
                }
                ensureBatteryOptimizationExempt()
                showLoadingOverlay("Starting MCSOA...", indeterminate = true)
                startDaemonService()
            } catch (e: Exception) {
                progressBar.isIndeterminate = false
                tvStatus.text = "Setup failed: ${e.message}"
                setupPanel.visibility = View.VISIBLE
                btnInstallAndStart.text = "Retry Setup"
            }
        }
    }

    private suspend fun requestAndVerifyRoot(): Boolean = withContext(Dispatchers.IO) {
        runCatching {
            val freshShell = Shell.Builder.create()
                .setFlags(Shell.FLAG_MOUNT_MASTER)
                .setTimeout(10)
                .build()
            val granted = freshShell.isRoot
            runCatching { freshShell.close() }
            granted
        }.getOrDefault(false)
    }

    private fun verifyRootBeforeAction(
        onGranted: () -> Unit,
        onFallbackToProot: () -> Unit
    ) {
        showLoadingOverlay("Requesting root (su) permission...", indeterminate = true)
        scope.launch {
            val granted = requestAndVerifyRoot()
            if (granted) {
                onGranted()
            } else {
                showRootRequiredDialog(
                    onRetry = { verifyRootBeforeAction(onGranted, onFallbackToProot) },
                    onFallbackToProot = onFallbackToProot
                )
            }
        }
    }

    private fun showRootRequiredDialog(
        onRetry: () -> Unit,
        onFallbackToProot: () -> Unit
    ) {
        AlertDialog.Builder(this)
            .setTitle("Root Access Required")
            .setMessage(
                "MCSOA could not obtain root (su) permission.\n\n" +
                    "• KernelSU / APatch: Open your root manager, grant Superuser access to MCSOA, then tap Retry.\n" +
                    "• Magisk: Tap Grant on the Superuser prompt.\n\n" +
                    "Or switch to Non-Root PRoot mode (works without root)."
            )
            .setCancelable(false)
            .setPositiveButton("Retry Root Check") { _, _ -> onRetry() }
            .setNegativeButton("Use Non-Root PRoot") { _, _ -> onFallbackToProot() }
            .show()
    }

    private fun openMainMenuOrStart(config: McsoaConfig) {
        val localUrl = lastLoadedUrl ?: "http://127.0.0.1:${config.port}/server"
        scope.launch {
            val alreadyUp = withContext(Dispatchers.IO) {
                runCatching {
                    val conn = java.net.URL("http://127.0.0.1:${config.port}/api/health")
                        .openConnection() as java.net.HttpURLConnection
                    conn.connectTimeout = 500
                    conn.readTimeout = 500
                    conn.responseCode == 200
                }.getOrDefault(false)
            }
            if (alreadyUp) {
                // Immediately show main menu and attach background service silently (adopts running instance)
                overlayContainer.visibility = View.GONE
                webViewContainer.visibility = View.VISIBLE
                btnNativeSettings.visibility = View.GONE
                attachWebViewIfNeeded(localUrl)
                val intent = Intent(this@MainActivity, McsoaDaemonService::class.java).apply {
                    action = DaemonContract.ACTION_START
                }
                ContextCompat.startForegroundService(this@MainActivity, intent)
            } else {
                showLoadingOverlay("Starting MCSOA...", indeterminate = true)
                startDaemonService()
            }
        }
    }

    private fun onDaemonStateChanged(state: DaemonState, message: String, localUrl: String) {
        currentDaemonState = state
        if (isApplyingCoreUpdate && (state == DaemonState.STOPPING || state == DaemonState.STOPPED)) {
            return
        }
        when (state) {
            DaemonState.RUNNING -> {
                overlayContainer.visibility = View.GONE
                webViewContainer.visibility = View.VISIBLE
                btnNativeSettings.visibility = View.GONE
                attachWebViewIfNeeded(lastLoadedUrl ?: localUrl)
            }
            DaemonState.STARTING, DaemonState.STOPPING -> {
                if (webView == null) {
                    showLoadingOverlay(message.ifBlank { "Starting MCSOA..." }, indeterminate = true)
                }
            }
            DaemonState.STOPPED -> {
                destroyWebViewToFreeRam()
                showLoadingOverlay("MCSOA is stopped.", indeterminate = false)
                btnRetryStart.visibility = View.VISIBLE
            }
            DaemonState.ERROR -> {
                destroyWebViewToFreeRam()
                showErrorOverlay(message.ifBlank { "Could not start MCSOA." })
            }
        }
    }

    private fun showLoadingOverlay(message: String, indeterminate: Boolean) {
        overlayContainer.visibility = View.VISIBLE
        webViewContainer.visibility = View.GONE
        statusPanel.visibility = View.VISIBLE
        progressBar.visibility = View.VISIBLE
        progressBar.isIndeterminate = indeterminate
        tvStatus.text = message
        tvErrorLog.visibility = View.GONE
        btnRetryStart.visibility = View.GONE
        btnViewLogs.visibility = View.GONE
    }

    private fun showErrorOverlay(message: String) {
        overlayContainer.visibility = View.VISIBLE
        webViewContainer.visibility = View.GONE
        statusPanel.visibility = View.VISIBLE
        progressBar.visibility = View.GONE
        tvStatus.text = "Error: $message"
        val logFile = AppConfig.daemonLogFile(this)
        val tail = if (logFile.exists()) {
            logFile.readLines().takeLast(20).joinToString("\n").ifBlank { "(No log output)" }
        } else {
            "(No log output)"
        }
        tvErrorLog.text = tail
        tvErrorLog.visibility = View.VISIBLE
        btnRetryStart.visibility = View.VISIBLE
        btnViewLogs.visibility = View.VISIBLE
        btnNativeSettings.visibility = View.VISIBLE
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun attachWebViewIfNeeded(url: String) {
        if (webView != null) return
        val wv = WebView(this).apply {
            layoutParams = FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
            )
            setBackgroundColor(0xFF1E2024.toInt())
            settings.apply {
                javaScriptEnabled = true
                domStorageEnabled = true
                databaseEnabled = true
                allowFileAccess = true
                mixedContentMode = WebSettings.MIXED_CONTENT_ALWAYS_ALLOW
                cacheMode = WebSettings.LOAD_DEFAULT
                mediaPlaybackRequiresUserGesture = false
            }
            addJavascriptInterface(McsoaAndroidBridge(), "McsoaAndroid")
            webViewClient = object : WebViewClient() {
                override fun shouldOverrideUrlLoading(view: WebView?, request: WebResourceRequest?): Boolean {
                    val uri = request?.url ?: return false
                    // Keep localhost inside WebView; open external links (e.g. Minecraft EULA, GitHub) in browser
                    return if (uri.host == "127.0.0.1" || uri.host == "localhost") {
                        false
                    } else {
                        startActivity(Intent(Intent.ACTION_VIEW, uri))
                        true
                    }
                }

                override fun onPageFinished(view: WebView?, loadedUrl: String?) {
                    if (loadedUrl != null && loadedUrl.startsWith("http://127.0.0.1")) {
                        lastLoadedUrl = loadedUrl
                    }
                }
            }
            webChromeClient = object : WebChromeClient() {
                override fun onShowFileChooser(
                    webView: WebView?,
                    filePathCallback: ValueCallback<Array<Uri>>?,
                    fileChooserParams: FileChooserParams?
                ): Boolean {
                    fileChooserCallback?.onReceiveValue(null)
                    fileChooserCallback = filePathCallback
                    return try {
                        val intent = fileChooserParams?.createIntent()
                            ?: Intent(Intent.ACTION_GET_CONTENT).apply { type = "*/*" }
                        filePickerLauncher.launch(intent)
                        true
                    } catch (_: Exception) {
                        fileChooserCallback = null
                        false
                    }
                }
            }
            setDownloadListener { dlUrl, _, contentDisposition, mimeType, _ ->
                try {
                    val req = DownloadManager.Request(Uri.parse(dlUrl)).apply {
                        setMimeType(mimeType)
                        setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED)
                        setDestinationInExternalPublicDir(
                            Environment.DIRECTORY_DOWNLOADS,
                            android.webkit.URLUtil.guessFileName(dlUrl, contentDisposition, mimeType)
                        )
                    }
                    val dm = getSystemService(Context.DOWNLOAD_SERVICE) as DownloadManager
                    dm.enqueue(req)
                    Toast.makeText(this@MainActivity, "Download started...", Toast.LENGTH_SHORT).show()
                } catch (e: Exception) {
                    Toast.makeText(this@MainActivity, "Download failed: ${e.message}", Toast.LENGTH_SHORT).show()
                }
            }
        }
        webViewContainer.removeAllViews()
        webViewContainer.addView(wv)
        webView = wv
        wv.loadUrl(url)
    }

    private fun destroyWebViewToFreeRam() {
        val wv = webView ?: return
        lastLoadedUrl = wv.url ?: lastLoadedUrl
        webView = null
        try {
            webViewContainer.removeAllViews()
            wv.stopLoading()
            wv.loadUrl("about:blank")
            wv.clearHistory()
            wv.removeAllViews()
            wv.destroy()
        } catch (_: Exception) {
        }
    }

    private fun checkForUpdatesIfNeeded(force: Boolean = false) {
        val now = System.currentTimeMillis()
        if (!force && now - lastUpdateCheckMs < 60_000L) return
        lastUpdateCheckMs = now

        scope.launch {
            val result = withContext(Dispatchers.IO) {
                runCatching { UpdateManager.checkForUpdates(this@MainActivity) }.getOrNull()
            } ?: return@launch

            if (!result.coreUpdateAvailable && !result.apkUpdateAvailable) {
                updateBanner.visibility = View.GONE
                if (force) {
                    Toast.makeText(this@MainActivity, "MCSOA is up to date!", Toast.LENGTH_SHORT).show()
                }
                return@launch
            }

            // Respect user's "Skip this version" choice on automatic checks (newer versions still notify & jump directly)
            val cfg = AppConfig.load(this@MainActivity)
            val effectiveApk = result.apkUpdateAvailable &&
                (force || result.manifest.apkVersionCode > cfg.skippedApkVersionCode)
            val effectiveCore = result.coreUpdateAvailable &&
                (force || result.manifest.coreVersion != cfg.skippedCoreVersion)

            if (!effectiveApk && !effectiveCore) {
                updateBanner.visibility = View.GONE
                return@launch
            }

            val filteredResult = result.copy(
                apkUpdateAvailable = effectiveApk,
                coreUpdateAvailable = effectiveCore
            )
            pendingUpdate = filteredResult
            val isCombined = filteredResult.apkUpdateAvailable && filteredResult.coreUpdateAvailable
            val label = when {
                isCombined -> "MCSOA Update v${filteredResult.manifest.apkVersionName} (App + Core) available"
                filteredResult.apkUpdateAvailable -> "New MCSOA App v${filteredResult.manifest.apkVersionName} available"
                else -> "MCSOA Core ${filteredResult.manifest.coreVersion} available"
            }

            if (filteredResult.runningServers > 0) {
                // NEVER kick players mid-game: show non-intrusive banner with What's New
                updateBannerText.text = "$label (server online — tap for What's New)"
                updateBanner.visibility = View.VISIBLE
            } else {
                updateBanner.visibility = View.VISIBLE
                updateBannerText.text = label
                showUpdateDialog(filteredResult)
            }
        }
    }

    private fun showUpdateDialog(result: UpdateCheckResult) {
        val m = result.manifest
        val isApk = result.apkUpdateAvailable
        val isCore = result.coreUpdateAvailable
        val isCombined = isApk && isCore

        val title = when {
            isCombined -> "MCSOA Update v${m.apkVersionName}"
            isApk -> "App Update v${m.apkVersionName}"
            else -> "MCSOA Update (${m.coreVersion})"
        }
        val notes = when {
            isCombined -> "App v${m.apkVersionName}:\n${m.apkChangelog}\n\nCore (${m.coreVersion}):\n${m.coreChangelog}"
            isApk -> m.apkChangelog
            else -> m.coreChangelog
        }
        val serverWarn = if (result.runningServers > 0) {
            "\n\n⚠ ${result.runningServers} Minecraft server(s) are currently running. Updating will safely save and restart them."
        } else {
            "\n\nYour worlds, plugins, and server data are preserved."
        }

        val actionLabel = "Update"

        AlertDialog.Builder(this)
            .setTitle(title)
            .setMessage("What's New:\n$notes$serverWarn")
            .setPositiveButton(actionLabel) { _, _ ->
                when {
                    isCombined -> performCombinedUpdate(result)
                    isApk -> performApkUpdate(result)
                    else -> performCoreOtaUpdate(result)
                }
            }
            .setNeutralButton("Skip version") { _, _ ->
                val cfg = AppConfig.load(this)
                val updated = cfg.copy(
                    skippedApkVersionCode = if (isApk) m.apkVersionCode else cfg.skippedApkVersionCode,
                    skippedCoreVersion = if (isCore) m.coreVersion else cfg.skippedCoreVersion
                )
                AppConfig.save(this, updated)
                updateBanner.visibility = View.GONE
                pendingUpdate = null
            }
            .setNegativeButton("Later", null)
            .show()
    }

    private fun showUpdateOverlay(
        badge: String,
        title: String,
        status: String,
        percent: Int = 0
    ) {
        updateOverlay.visibility = View.VISIBLE
        tvUpdateBadge.text = badge
        tvUpdateTitle.text = title
        tvUpdateStatus.text = status
        val clamped = percent.coerceIn(0, 100)
        tvUpdatePercent.text = "$clamped%"
        updateProgressBar.isIndeterminate = false
        updateProgressBar.progress = clamped
    }

    private fun hideUpdateOverlay() {
        updateOverlay.visibility = View.GONE
    }

    private fun performCombinedUpdate(result: UpdateCheckResult) {
        isApplyingCoreUpdate = true
        updateBanner.visibility = View.GONE
        destroyWebViewToFreeRam()
        showUpdateOverlay(
            badge = "STEP 1 OF 2 • CORE",
            title = "Updating to v${result.manifest.apkVersionName}",
            status = "Saving worlds & preparing update...",
            percent = 2
        )

        scope.launch {
            try {
                stopDaemonService()
                var waitedMs = 0
                while (currentDaemonState != DaemonState.STOPPED && waitedMs < 15_000) {
                    delay(250)
                    waitedMs += 250
                }
                delay(300)

                // Step 1/2: Apply Core OTA bundle to disk first so the newly installed APK boots directly on the latest Core
                withContext(Dispatchers.IO) {
                    UpdateManager.applyCoreUpdate(this@MainActivity, result.manifest) { pct, msg ->
                        runOnUiThread {
                            showUpdateOverlay(
                                badge = "STEP 1 OF 2 • CORE",
                                title = "Updating to v${result.manifest.apkVersionName}",
                                status = msg,
                                percent = (pct * 0.45).toInt().coerceIn(0, 45)
                            )
                        }
                    }
                }

                // Step 2/2: Download & install native APK
                val installedSilently = withContext(Dispatchers.IO) {
                    UpdateManager.downloadAndInstallApk(this@MainActivity, result.manifest) { pct, msg ->
                        runOnUiThread {
                            showUpdateOverlay(
                                badge = "STEP 2 OF 2 • APP",
                                title = "Updating to v${result.manifest.apkVersionName}",
                                status = msg,
                                percent = (45 + (pct * 0.55).toInt()).coerceIn(45, 100)
                            )
                        }
                    }
                }

                pendingUpdate = null
                isApplyingCoreUpdate = false
                hideUpdateOverlay()
                if (installedSilently) {
                    showLoadingOverlay("Starting updated MCSOA...", indeterminate = true)
                    startDaemonService()
                }
            } catch (e: Exception) {
                isApplyingCoreUpdate = false
                hideUpdateOverlay()
                Toast.makeText(this@MainActivity, "Combined update failed: ${e.message}", Toast.LENGTH_LONG).show()
                startDaemonService()
            }
        }
    }

    private fun performCoreOtaUpdate(result: UpdateCheckResult) {
        isApplyingCoreUpdate = true
        updateBanner.visibility = View.GONE
        destroyWebViewToFreeRam()
        showUpdateOverlay(
            badge = "MCSOA CORE UPDATE",
            title = "Updating MCSOA",
            status = "Saving worlds & preparing update...",
            percent = 5
        )

        scope.launch {
            try {
                stopDaemonService()
                // Wait cleanly until the background service finishes stopping (up to 15s)
                var waitedMs = 0
                while (currentDaemonState != DaemonState.STOPPED && waitedMs < 15_000) {
                    delay(250)
                    waitedMs += 250
                }
                delay(300)
                withContext(Dispatchers.IO) {
                    UpdateManager.applyCoreUpdate(this@MainActivity, result.manifest) { pct, msg ->
                        runOnUiThread {
                            showUpdateOverlay(
                                badge = "MCSOA CORE UPDATE",
                                title = "Updating MCSOA",
                                status = msg,
                                percent = pct
                            )
                        }
                    }
                }
                pendingUpdate = null
                isApplyingCoreUpdate = false
                hideUpdateOverlay()
                showLoadingOverlay("Starting updated MCSOA...", indeterminate = true)
                startDaemonService()
            } catch (e: Exception) {
                isApplyingCoreUpdate = false
                hideUpdateOverlay()
                Toast.makeText(this@MainActivity, "Update failed: ${e.message}", Toast.LENGTH_LONG).show()
                startDaemonService()
            }
        }
    }

    private fun performApkUpdate(result: UpdateCheckResult) {
        updateBanner.visibility = View.GONE
        showUpdateOverlay(
            badge = "MCSOA APP UPDATE",
            title = "Updating to v${result.manifest.apkVersionName}",
            status = "Downloading MCSOA APK...",
            percent = 5
        )
        scope.launch {
            try {
                withContext(Dispatchers.IO) {
                    UpdateManager.downloadAndInstallApk(this@MainActivity, result.manifest) { pct, msg ->
                        runOnUiThread {
                            showUpdateOverlay(
                                badge = "MCSOA APP UPDATE",
                                title = "Updating to v${result.manifest.apkVersionName}",
                                status = msg,
                                percent = pct
                            )
                        }
                    }
                }
                hideUpdateOverlay()
            } catch (e: Exception) {
                hideUpdateOverlay()
                Toast.makeText(this@MainActivity, "APK update failed: ${e.message}", Toast.LENGTH_LONG).show()
                queryDaemonStatus()
            }
        }
    }

    private fun showNativeSettingsDialog() {
        val config = AppConfig.load(this)
        val coreVer = AppConfig.readInstalledCoreVersion(this)
        val pm = getSystemService(Context.POWER_SERVICE) as PowerManager
        val batteryExempt = pm.isIgnoringBatteryOptimizations(packageName)

        val dialog = BottomSheetDialog(this)
        val view = layoutInflater.inflate(R.layout.dialog_settings, null)
        dialog.setContentView(view)

        view.findViewById<TextView>(R.id.tvSettingsVersions).text =
            "App v${BuildConfig.VERSION_NAME}  •  Core $coreVer"
        view.findViewById<TextView>(R.id.tvSettingsModeValue).text = config.mode.label

        val tvBatteryStatus = view.findViewById<TextView>(R.id.tvSettingsBatteryStatus)
        val tvBatteryBadge = view.findViewById<TextView>(R.id.tvSettingsBatteryBadge)
        if (batteryExempt) {
            tvBatteryStatus.text = "Unrestricted background hosting active"
            tvBatteryBadge.text = "Allowed"
            tvBatteryBadge.setTextColor(0xFF4ADE80.toInt())
            tvBatteryBadge.setBackgroundColor(0xFF1E3A2F.toInt())
        } else {
            tvBatteryStatus.text = "Tap to prevent Android from sleeping your server"
            tvBatteryBadge.text = "Enable"
            tvBatteryBadge.setTextColor(0xFFFBBF24.toInt())
            tvBatteryBadge.setBackgroundColor(0xFF3F2E14.toInt())
        }

        view.findViewById<View>(R.id.btnCloseSettings).setOnClickListener {
            dialog.dismiss()
        }
        view.findViewById<View>(R.id.rowSwitchMode).setOnClickListener {
            dialog.dismiss()
            toggleExecutionMode()
        }
        view.findViewById<View>(R.id.rowBattery).setOnClickListener {
            dialog.dismiss()
            ensureBatteryOptimizationExempt(forcePrompt = true)
        }
        view.findViewById<View>(R.id.btnSettingsCheckUpdate).setOnClickListener {
            dialog.dismiss()
            checkForUpdatesIfNeeded(force = true)
        }
        view.findViewById<View>(R.id.btnSettingsLogs).setOnClickListener {
            dialog.dismiss()
            showLogsDialog()
        }
        view.findViewById<View>(R.id.btnSettingsRestart).setOnClickListener {
            dialog.dismiss()
            restartDaemonService()
        }
        view.findViewById<View>(R.id.btnSettingsStop).setOnClickListener {
            dialog.dismiss()
            stopDaemonService()
            finish()
        }

        dialog.show()
    }

    private fun toggleExecutionMode() {
        val config = AppConfig.load(this)
        val nextMode = if (config.mode == ExecutionMode.ROOT_CHROOT) {
            ExecutionMode.PROOT
        } else {
            ExecutionMode.ROOT_CHROOT
        }
        val extraNote = if (nextMode == ExecutionMode.ROOT_CHROOT) {
            "\n\nAdvanced users only: requires root permission granted in Magisk / KernelSU."
        } else {
            ""
        }
        AlertDialog.Builder(this)
            .setTitle("Switch Execution Mode")
            .setMessage("Switch to ${nextMode.label}? MCSOA will restart.$extraNote")
            .setPositiveButton("Switch & Restart") { _, _ ->
                if (nextMode == ExecutionMode.ROOT_CHROOT) {
                    verifyRootBeforeAction(
                        onGranted = {
                            AppConfig.save(this, config.copy(mode = ExecutionMode.ROOT_CHROOT))
                            launchDaemonIntent(DaemonContract.ACTION_RESTART)
                        },
                        onFallbackToProot = {
                            AppConfig.save(this, config.copy(mode = ExecutionMode.PROOT))
                            queryDaemonStatus()
                        }
                    )
                } else {
                    AppConfig.save(this, config.copy(mode = ExecutionMode.PROOT))
                    launchDaemonIntent(DaemonContract.ACTION_RESTART)
                }
            }
            .setNegativeButton("Cancel", null)
            .show()
    }

    private fun showLogsDialog() {
        val logFile = AppConfig.daemonLogFile(this)
        val text = if (logFile.exists()) {
            logFile.readLines().takeLast(120).joinToString("\n").ifBlank { "(No logs yet)" }
        } else {
            "(No daemon logs yet)"
        }
        AlertDialog.Builder(this)
            .setTitle("MCSOA Logs")
            .setMessage(text)
            .setPositiveButton("Close", null)
            .show()
    }

    private fun startDaemonService() {
        val config = AppConfig.load(this)
        if (config.mode == ExecutionMode.ROOT_CHROOT) {
            verifyRootBeforeAction(
                onGranted = { launchDaemonIntent(DaemonContract.ACTION_START) },
                onFallbackToProot = {
                    AppConfig.save(this, config.copy(mode = ExecutionMode.PROOT))
                    launchDaemonIntent(DaemonContract.ACTION_START)
                }
            )
        } else {
            launchDaemonIntent(DaemonContract.ACTION_START)
        }
    }

    private fun stopDaemonService() {
        val intent = Intent(this, McsoaDaemonService::class.java).apply {
            action = DaemonContract.ACTION_STOP
        }
        startService(intent)
    }

    private fun restartDaemonService() {
        val config = AppConfig.load(this)
        if (config.mode == ExecutionMode.ROOT_CHROOT) {
            verifyRootBeforeAction(
                onGranted = { launchDaemonIntent(DaemonContract.ACTION_RESTART) },
                onFallbackToProot = {
                    AppConfig.save(this, config.copy(mode = ExecutionMode.PROOT))
                    launchDaemonIntent(DaemonContract.ACTION_RESTART)
                }
            )
        } else {
            launchDaemonIntent(DaemonContract.ACTION_RESTART)
        }
    }

    private fun launchDaemonIntent(actionName: String) {
        if (webView == null) {
            showLoadingOverlay("Starting MCSOA...", indeterminate = true)
        }
        val intent = Intent(this, McsoaDaemonService::class.java).apply {
            action = actionName
        }
        ContextCompat.startForegroundService(this, intent)
    }

    private fun queryDaemonStatus() {
        val intent = Intent(this, McsoaDaemonService::class.java).apply {
            action = DaemonContract.ACTION_QUERY_STATUS
        }
        runCatching { startService(intent) }
    }

    @SuppressLint("BatteryLife")
    private fun ensureBatteryOptimizationExempt(forcePrompt: Boolean = false) {
        val pm = getSystemService(Context.POWER_SERVICE) as PowerManager
        if (pm.isIgnoringBatteryOptimizations(packageName)) {
            if (forcePrompt) {
                Toast.makeText(this, "Already exempt from battery optimization.", Toast.LENGTH_SHORT).show()
            }
            return
        }
        runCatching {
            val intent = Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS).apply {
                data = Uri.parse("package:$packageName")
            }
            startActivity(intent)
        }
    }

    private fun requestNotificationPermissionIfNeeded() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            if (ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS)
                != PackageManager.PERMISSION_GRANTED
            ) {
                notifPermLauncher.launch(Manifest.permission.POST_NOTIFICATIONS)
            }
        }
    }

    @Volatile
    private var cachedStorageJson: String? = null
    @Volatile
    private var cachedStorageAtMs: Long = 0L
    @Volatile
    private var storageScanRunning: Boolean = false

    private fun dirSizeFast(root: File, excludePaths: Set<String> = emptySet()): Long {
        if (!root.exists()) return 0L
        var total = 0L
        val stack = ArrayDeque<File>()
        stack.add(root)
        val skipDirs = setOf("proc", "sys", "dev")
        val rootfsAbs = AppConfig.rootfsDir(this).absolutePath
        while (stack.isNotEmpty()) {
            val cur = stack.removeLast()
            val abs = cur.absolutePath
            if (abs in excludePaths) continue
            if (cur.parent == rootfsAbs && cur.name in skipDirs) continue
            val st = try {
                Os.lstat(abs)
            } catch (_: Exception) {
                continue
            }
            if (OsConstants.S_ISLNK(st.st_mode)) continue
            if (OsConstants.S_ISREG(st.st_mode)) {
                total += st.st_size
            } else if (OsConstants.S_ISDIR(st.st_mode)) {
                cur.listFiles()?.forEach { child -> stack.add(child) }
            }
        }
        return total
    }

    private fun computeAndroidStorageJson(): String {
        val statFs = StatFs(filesDir.absolutePath)
        val systemTotalBytes = statFs.totalBytes
        val systemFreeBytes = statFs.availableBytes

        val rootfsDir = AppConfig.rootfsDir(this)
        val mcsoaDataDir = File(AppConfig.mcsoaAppDir(this), "data")
        // Single-pass: rootfs outside data/ + data/ + cacheDir (no double scanning!)
        val rootfsBytes = dirSizeFast(rootfsDir, excludePaths = setOf(mcsoaDataDir.absolutePath))
        val dataBytes = dirSizeFast(mcsoaDataDir)
        val cacheBytes = dirSizeFast(cacheDir)
        val mcsoaTotalBytes = rootfsBytes + dataBytes + cacheBytes

        return JSONObject().apply {
            put("systemTotalBytes", systemTotalBytes)
            put("systemFreeBytes", systemFreeBytes)
            put("mcsoaTotalBytes", mcsoaTotalBytes)
            put("rootfsBytes", rootfsBytes)
            put("cacheBytes", cacheBytes)
            put("scanning", false)
        }.toString()
    }

    inner class McsoaAndroidBridge {

        @JavascriptInterface
        fun isAndroidApp(): Boolean = true

        @JavascriptInterface
        fun getAppInfoJson(): String {
            val cfg = AppConfig.load(this@MainActivity)
            val coreVer = AppConfig.readInstalledCoreVersion(this@MainActivity)
            val pm = getSystemService(Context.POWER_SERVICE) as PowerManager
            val batteryAllowed = pm.isIgnoringBatteryOptimizations(packageName)
            val notifAllowed = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                ContextCompat.checkSelfPermission(
                    this@MainActivity,
                    Manifest.permission.POST_NOTIFICATIONS
                ) == PackageManager.PERMISSION_GRANTED
            } else {
                true
            }
            val installUnknownAllowed = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                packageManager.canRequestPackageInstalls()
            } else {
                true
            }
            val rootGranted = if (cfg.mode == ExecutionMode.ROOT_CHROOT) {
                runCatching { Shell.getShell().isRoot }.getOrDefault(false)
            } else {
                false
            }

            // Instant (< 1ms) StatFs + cached breakdown; heavy directory walk runs asynchronously on IO thread
            val statFs = StatFs(filesDir.absolutePath)
            val cached = cachedStorageJson?.let { runCatching { JSONObject(it) }.getOrNull() }
            val storage = JSONObject().apply {
                put("systemTotalBytes", statFs.totalBytes)
                put("systemFreeBytes", statFs.availableBytes)
                put("mcsoaTotalBytes", cached?.optLong("mcsoaTotalBytes", -1L) ?: -1L)
                put("rootfsBytes", cached?.optLong("rootfsBytes", -1L) ?: -1L)
                put("cacheBytes", cached?.optLong("cacheBytes", -1L) ?: -1L)
                put("scanning", cached == null)
            }

            val perms = JSONObject().apply {
                put("notifications", notifAllowed)
                put("batteryOptimization", batteryAllowed)
                put("installUnknownApps", installUnknownAllowed)
                put("rootAccess", rootGranted)
            }
            return JSONObject().apply {
                put("appVersion", BuildConfig.VERSION_NAME)
                put("appVersionCode", BuildConfig.VERSION_CODE)
                put("coreVersion", coreVer)
                put("mode", cfg.mode.id)
                put("modeLabel", cfg.mode.label)
                put("isRootMode", cfg.mode == ExecutionMode.ROOT_CHROOT)
                put("permissions", perms)
                put("storage", storage)
            }.toString()
        }

        @JavascriptInterface
        fun requestStorageScan(force: Boolean) {
            val now = System.currentTimeMillis()
            val cached = cachedStorageJson
            if (!force && cached != null && now - cachedStorageAtMs < 60_000L) {
                runOnUiThread {
                    webView?.evaluateJavascript(
                        "window.__mcsoaOnStorageReady && window.__mcsoaOnStorageReady($cached)",
                        null
                    )
                }
                return
            }
            if (storageScanRunning) return
            storageScanRunning = true
            scope.launch(Dispatchers.IO) {
                try {
                    val json = computeAndroidStorageJson()
                    cachedStorageJson = json
                    cachedStorageAtMs = System.currentTimeMillis()
                    runOnUiThread {
                        webView?.evaluateJavascript(
                            "window.__mcsoaOnStorageReady && window.__mcsoaOnStorageReady($json)",
                            null
                        )
                    }
                } finally {
                    storageScanRunning = false
                }
            }
        }

        @JavascriptInterface
        fun requestPermission(type: String) {
            runOnUiThread {
                when (type) {
                    "notifications" -> {
                        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                            if (ContextCompat.checkSelfPermission(
                                    this@MainActivity,
                                    Manifest.permission.POST_NOTIFICATIONS
                                ) != PackageManager.PERMISSION_GRANTED
                            ) {
                                notifPermLauncher.launch(Manifest.permission.POST_NOTIFICATIONS)
                            } else {
                                Toast.makeText(this@MainActivity, "Notifications are already enabled.", Toast.LENGTH_SHORT).show()
                            }
                        } else {
                            runCatching {
                                startActivity(Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).apply {
                                    putExtra(Settings.EXTRA_APP_PACKAGE, packageName)
                                })
                            }
                        }
                    }
                    "battery" -> ensureBatteryOptimizationExempt(forcePrompt = true)
                    "install_unknown" -> {
                        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                            runCatching {
                                startActivity(
                                    Intent(
                                        Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                                        Uri.parse("package:$packageName")
                                    )
                                )
                            }
                        }
                    }
                    "root" -> {
                        verifyRootBeforeAction(
                            onGranted = {
                                Toast.makeText(this@MainActivity, "Root access verified.", Toast.LENGTH_SHORT).show()
                            },
                            onFallbackToProot = {}
                        )
                    }
                }
            }
        }

        @JavascriptInterface
        fun switchExecutionMode() {
            runOnUiThread { toggleExecutionMode() }
        }

        @JavascriptInterface
        fun checkForUpdates() {
            runOnUiThread { checkForUpdatesIfNeeded(force = true) }
        }

        @JavascriptInterface
        fun showAppLogs() {
            runOnUiThread { showLogsDialog() }
        }

        @JavascriptInterface
        fun restartMcsoa() {
            runOnUiThread { restartDaemonService() }
        }

        @JavascriptInterface
        fun stopMcsoa() {
            runOnUiThread {
                stopDaemonService()
                finish()
            }
        }

        @JavascriptInterface
        fun clearAndroidCache(): String {
            val before = dirSizeFast(cacheDir)
            // Clean downloaded update archives and cache files; preserve active proot_tmp if in use
            File(cacheDir, "updates").deleteRecursively()
            cacheDir.listFiles()?.forEach { f ->
                if (f.name == "proot_tmp") {
                    // Only remove files older than 5 minutes inside proot_tmp
                    val cutoff = System.currentTimeMillis() - 5 * 60_000L
                    f.listFiles()?.forEach { tmp ->
                        if (tmp.lastModified() < cutoff) tmp.deleteRecursively()
                    }
                } else {
                    f.deleteRecursively()
                }
            }
            runOnUiThread {
                runCatching { webView?.clearCache(true) }
            }
            val after = dirSizeFast(cacheDir)
            val freed = (before - after).coerceAtLeast(0L)
            cachedStorageJson = null
            cachedStorageAtMs = 0L
            return JSONObject().apply {
                put("ok", true)
                put("freedBytes", freed)
            }.toString()
        }
    }
}
