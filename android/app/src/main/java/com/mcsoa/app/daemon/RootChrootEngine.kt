package com.mcsoa.app.daemon

import android.content.Context
import android.os.Build
import com.mcsoa.app.AppConfig
import com.topjohnwu.superuser.CallbackList
import com.topjohnwu.superuser.Shell
import java.io.File
import java.util.concurrent.atomic.AtomicBoolean

/**
 * Root Chroot Engine powered by libsu.
 * Mounts /proc, /sys, /dev, /dev/pts and self-bind-mounts rootfs (required for Java Files.getFileStore() / GeyserMC),
 * runs MCSOA + Java at native Linux kernel speed, and cleanly terminates + unmounts on stop.
 */
class RootChrootEngine(
    private val context: Context,
    private val port: Int
) : RuntimeEngine {

    override val name: String = "Root Chroot"
    private val running = AtomicBoolean(false)
    private var dedicatedShell: Shell? = null

    override fun isAlive(): Boolean = running.get()

    override fun start(onLog: (String) -> Unit, onExit: (Int) -> Unit) {
        val rootfs = AppConfig.rootfsDir(context).absolutePath
        if (!File(rootfs, "bin/bash").exists() && !File(rootfs, "usr/bin/env").exists()) {
            onLog("[ERROR] Debian rootfs not found at $rootfs")
            onExit(1)
            return
        }

        // Verify root permission via libsu
        val mainShell = Shell.getShell()
        if (!mainShell.isRoot) {
            onLog("[ERROR] Root access was denied or su binary not available.")
            onExit(1)
            return
        }

        onLog("[ROOT] Applying Android power & network optimizations...")
        val optCommands = mutableListOf(
            "dumpsys deviceidle whitelist +${context.packageName} >/dev/null 2>&1 || true",
            "settings put global wifi_sleep_policy 2 >/dev/null 2>&1 || true",
            "cmd wifi force-low-latency-mode enabled >/dev/null 2>&1 || true"
        )
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            optCommands.add("device_config put activity_manager max_phantom_processes 2147483647 >/dev/null 2>&1 || true")
        }
        Shell.cmd(*optCommands.toTypedArray()).exec()

        onLog("[ROOT] Launching MCSOA inside isolated native Debian chroot on port $port...")

        // Create a dedicated root shell so the long-running chroot doesn't block Shell.getShell()
        val chrootShell = Shell.Builder.create()
            .setFlags(Shell.FLAG_MOUNT_MASTER)
            .setTimeout(15)
            .build()
        dedicatedShell = chrootShell
        running.set(true)

        val logCallback = object : CallbackList<String>() {
            override fun onAddElement(line: String) {
                onLog(line)
            }
        }

        // CRITICAL: Always isolate chroot mounts in a private mount namespace (`unshare -m` +
        // `mount --make-rslave /`) so bind-mounts NEVER propagate into Android's shared
        // `/data` / `/data_mirror/data_ce` mount peer groups (which otherwise causes an
        // exponential mount-table explosion on APK restart/update and freezes Android UI).
        // When the chroot process exits (even via SIGKILL or app update), the kernel
        // automatically destroys the private mount namespace with zero leaked mounts.
        val launchCmd = """
            set -e
            ROOTFS="$rootfs"
            mkdir -p "${'$'}ROOTFS/proc" "${'$'}ROOTFS/sys" "${'$'}ROOTFS/dev" "${'$'}ROOTFS/dev/pts" "${'$'}ROOTFS/tmp" "${'$'}ROOTFS/etc"
            chmod 1777 "${'$'}ROOTFS/tmp" || true
            printf "nameserver 1.1.1.1\nnameserver 8.8.8.8\n" > "${'$'}ROOTFS/etc/resolv.conf"
            chmod +x "${'$'}ROOTFS/opt/mcsoa/start.sh" 2>/dev/null || true

            UNSHARE_BIN=""
            for cand in /system/bin/unshare /vendor/bin/unshare "${'$'}ROOTFS/usr/bin/unshare"; do
                if [ -x "${'$'}cand" ]; then
                    UNSHARE_BIN="${'$'}cand"
                    break
                fi
            done
            if [ -z "${'$'}UNSHARE_BIN" ] && command -v unshare >/dev/null 2>&1; then
                UNSHARE_BIN="unshare"
            fi

            if [ -n "${'$'}UNSHARE_BIN" ]; then
                exec "${'$'}UNSHARE_BIN" -m /system/bin/sh -c '
                    set -e
                    ROOTFS="${'$'}1"
                    PORT="${'$'}2"
                    mount --make-rslave / 2>/dev/null || mount --make-rprivate / 2>/dev/null || true
                    mount --bind "${'$'}ROOTFS" "${'$'}ROOTFS"
                    mount --make-private "${'$'}ROOTFS" 2>/dev/null || true
                    mount -t proc proc "${'$'}ROOTFS/proc"
                    mount -t sysfs sysfs "${'$'}ROOTFS/sys"
                    mount --bind /dev "${'$'}ROOTFS/dev"
                    mount --make-private "${'$'}ROOTFS/dev" 2>/dev/null || true
                    mount --bind /dev/pts "${'$'}ROOTFS/dev/pts"
                    mount --make-private "${'$'}ROOTFS/dev/pts" 2>/dev/null || true
                    exec chroot "${'$'}ROOTFS" /usr/bin/env -i \
                      HOME=/root \
                      TERM=xterm-256color \
                      PORT="${'$'}PORT" \
                      MCSOA_MOBILE=1 \
                      PATH=/root/.bun/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin \
                      /bin/bash /opt/mcsoa/start.sh
                ' -- "${'$'}ROOTFS" "$port"
            else
                # Fallback when unshare is unavailable: guard every mount with /proc/mounts
                # and mark every bind-mount private so it never propagates across /data peers.
                is_mounted() { grep -Fq " ${'$'}1 " /proc/mounts 2>/dev/null; }
                if ! is_mounted "${'$'}ROOTFS"; then
                    mount --bind "${'$'}ROOTFS" "${'$'}ROOTFS"
                    mount --make-private "${'$'}ROOTFS" 2>/dev/null || true
                fi
                is_mounted "${'$'}ROOTFS/proc"    || mount -t proc proc "${'$'}ROOTFS/proc"
                is_mounted "${'$'}ROOTFS/sys"     || mount -t sysfs sysfs "${'$'}ROOTFS/sys"
                if ! is_mounted "${'$'}ROOTFS/dev"; then
                    mount --bind /dev "${'$'}ROOTFS/dev"
                    mount --make-private "${'$'}ROOTFS/dev" 2>/dev/null || true
                fi
                if ! is_mounted "${'$'}ROOTFS/dev/pts"; then
                    mount --bind /dev/pts "${'$'}ROOTFS/dev/pts"
                    mount --make-private "${'$'}ROOTFS/dev/pts" 2>/dev/null || true
                fi
                exec chroot "${'$'}ROOTFS" /usr/bin/env -i \
                  HOME=/root \
                  TERM=xterm-256color \
                  PORT=$port \
                  MCSOA_MOBILE=1 \
                  PATH=/root/.bun/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin \
                  /bin/bash /opt/mcsoa/start.sh
            fi
        """.trimIndent()

        chrootShell.newJob()
            .add(launchCmd)
            .to(logCallback, logCallback)
            .submit { result ->
                running.set(false)
                onExit(result.code)
            }
    }

    override fun stop(onLog: (String) -> Unit) {
        val rootfs = AppConfig.rootfsDir(context).absolutePath
        onLog("[ROOT] Terminating chroot process tree and unmounting $rootfs...")
        running.set(false)

        val cleanupScript = """
            ROOTFS="$rootfs"
            # Kill every process whose root directory points to this chroot OR whose cmdline runs MCSOA
            kill_mcsoa_procs() {
                sig="${'$'}1"
                for p in /proc/[0-9]*; do
                    pid=${'$'}{p#/proc/}
                    rootlink=${'$'}(readlink "${'$'}p/root" 2>/dev/null || true)
                    if [ "${'$'}rootlink" = "${'$'}ROOTFS" ] || echo "${'$'}rootlink" | grep -Fq "com.mcsoa.app/files/rootfs"; then
                        kill "-${'$'}sig" "${'$'}pid" 2>/dev/null || true
                        continue
                    fi
                    cmdline=${'$'}(tr '\0' ' ' < "${'$'}p/cmdline" 2>/dev/null || true)
                    case "${'$'}cmdline" in
                        *"/opt/mcsoa/start.sh"*|*"/opt/mcsoa/backend/dist/index.js"*|*"backend/dist/index.js"*)
                            kill "-${'$'}sig" "${'$'}pid" 2>/dev/null || true
                            ;;
                    esac
                done
            }
            kill_mcsoa_procs TERM
            sleep 2
            kill_mcsoa_procs KILL
            # Clean up any legacy/fallback global mounts in reverse order
            for mp in "${'$'}ROOTFS/dev/pts" "${'$'}ROOTFS/dev" "${'$'}ROOTFS/sys" "${'$'}ROOTFS/proc" "${'$'}ROOTFS"; do
                i=0
                while grep -Fq " ${'$'}mp " /proc/mounts 2>/dev/null && [ "${'$'}i" -lt 8 ]; do
                    umount "${'$'}mp" 2>/dev/null || umount -l "${'$'}mp" 2>/dev/null || break
                    i=${'$'}((i + 1))
                done
            done
        """.trimIndent()

        Shell.cmd(cleanupScript).exec()
        try {
            dedicatedShell?.close()
        } catch (_: Exception) {
        }
        dedicatedShell = null
        onLog("[ROOT] Chroot stopped and unmounted cleanly.")
    }
}
