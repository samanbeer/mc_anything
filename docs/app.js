const INSTALL_COMMANDS = {
  apk: {
    mode: 'download',
    file: 'mcsoa-universal.apk',
    sub: 'arm64-v8a & x86_64 · Non-Root PRoot & Root Chroot · OTA Updates',
    btnLabel: 'Download APK',
    href: 'download-android.html',
    download: false,
    note: 'Primary Android install: one tap sets up Debian, Bun, and MCSOA with an isolated background server daemon.',
  },
  windows: {
    mode: 'download',
    file: 'MCSOA.exe',
    sub: 'Windows 10 / 11 · Portable Desktop Manager · System Tray · Auto-Update',
    btnLabel: 'Download .exe',
    href: 'https://github.com/samanbeer/MCSOA/releases/download/latest/MCSOA.exe',
    download: true,
    note: 'Portable Windows app with setup checklist, live logs, and automatic OTA Core + self-updates.',
  },
  macos: {
    mode: 'download',
    file: 'MCSOA-macOS-universal.dmg',
    sub: 'Apple Silicon (M1–M4) & Intel · LaunchAgent · Sleep Prevention',
    btnLabel: 'Download .dmg',
    href: 'https://github.com/samanbeer/MCSOA/releases/download/latest/MCSOA-macOS-universal.dmg',
    download: true,
    note: 'Universal macOS desktop app with LaunchAgent auto-start, caffeinate sleep guard, and OTA updates.',
  },
  linux: {
    mode: 'cmd',
    cmd: 'curl -fsSL https://raw.githubusercontent.com/samanbeer/MCSOA/main/install.sh | bash -s -- --linux',
    note: 'Installs Bun, builds backend + React web panel, and optionally registers a systemd service.',
  },
};

const TOUR_SCREENS = {
  dashboard: {
    src: 'screenshots/dashboard.png',
    title: 'Server Dashboard',
    desc: 'Control server power, claim a free worldwide IP in one click, inspect allocated RAM and active Java version, and see automatic crash diagnostics.',
  },
  publicip: {
    src: 'screenshots/publicip.png',
    title: 'Free Worldwide Public IP (*.mcsoa.party)',
    desc: 'Choose a custom subdomain and share your server globally with zero router port forwarding, no VPN, and full Java + Bedrock support.',
  },
  software: {
    src: 'screenshots/software.png',
    title: 'Software & Auto-Setup Modpacks',
    desc: 'Switch between Vanilla, Paper, Fabric, and Forge, or install any Modrinth, CurseForge, or uploaded .zip / .mrpack modpack with 4-step progress and automatic loader matching.',
  },
  content: {
    src: 'screenshots/content.png',
    title: 'Content Manager (Plugins & Mods)',
    desc: 'Toggle individual .jar files Active or Disabled without deleting them, upload .jar or modpack files, and install compatible builds directly from Modrinth and CurseForge.',
  },
  taskmanager: {
    src: 'screenshots/taskmanager.png',
    title: 'Task Manager & Live TPS Graphs',
    desc: 'Inspect full host specifications and live SVG telemetry charts for CPU, RAM, Disk, GPU load, CPU temperature, and Minecraft TPS / MSPT.',
  },
};

// Hero install switcher
const qiTabs = document.querySelectorAll('.qi-tab');
const heroApkPanel = document.getElementById('hero-apk-panel');
const heroCmdPanel = document.getElementById('hero-cmd-panel');
const heroDlFile = document.getElementById('hero-dl-file');
const heroDlSub = document.getElementById('hero-dl-sub');
const heroDlBtn = document.getElementById('hero-dl-btn');
const heroCmd = document.getElementById('hero-cmd');
const heroNote = document.getElementById('hero-cmd-note');
const heroCopyBtn = document.getElementById('hero-copy-btn');

qiTabs.forEach((tab) => {
  tab.addEventListener('click', () => {
    const key = tab.dataset.target;
    const item = INSTALL_COMMANDS[key];
    if (!item) return;

    qiTabs.forEach((t) => {
      const isSelected = t === tab;
      t.classList.toggle('active', isSelected);
      t.setAttribute('aria-selected', String(isSelected));
    });

    if (item.mode === 'download') {
      if (heroApkPanel) heroApkPanel.hidden = false;
      if (heroCmdPanel) heroCmdPanel.hidden = true;
      if (heroDlFile) heroDlFile.textContent = item.file;
      if (heroDlSub) heroDlSub.textContent = item.sub;
      if (heroDlBtn) {
        heroDlBtn.textContent = item.btnLabel;
        heroDlBtn.href = item.href;
        if (item.download) {
          heroDlBtn.setAttribute('download', item.file);
        } else {
          heroDlBtn.removeAttribute('download');
        }
      }
    } else {
      if (heroApkPanel) heroApkPanel.hidden = true;
      if (heroCmdPanel) heroCmdPanel.hidden = false;
      heroCmd.textContent = item.cmd;
    }
    heroNote.textContent = item.note;
  });
});

async function copyText(text, btn, defaultLabel) {
  try {
    await navigator.clipboard.writeText(text);
    btn.textContent = 'Copied';
    setTimeout(() => {
      btn.textContent = defaultLabel;
    }, 1600);
  } catch {
    btn.textContent = 'Copy failed';
    setTimeout(() => {
      btn.textContent = defaultLabel;
    }, 1600);
  }
}

heroCopyBtn?.addEventListener('click', () => {
  copyText(heroCmd.textContent.trim(), heroCopyBtn, 'Copy command');
});

document.querySelectorAll('.btn-copy-sm').forEach((btn) => {
  btn.addEventListener('click', () => {
    copyText(btn.dataset.copy || '', btn, 'Copy');
  });
});

// Video chapters
const video = document.getElementById('demo-video');
const chapterBtns = document.querySelectorAll('.chapter-btn');

chapterBtns.forEach((btn) => {
  btn.addEventListener('click', () => {
    const sec = Number(btn.dataset.seek || '0');
    if (video) {
      video.currentTime = sec;
      video.play().catch(() => {});
    }
    chapterBtns.forEach((b) => b.classList.toggle('active', b === btn));
  });
});

video?.addEventListener('timeupdate', () => {
  const t = video.currentTime;
  let activeBtn = chapterBtns[0];
  chapterBtns.forEach((btn) => {
    if (t >= Number(btn.dataset.seek || '0') - 0.1) {
      activeBtn = btn;
    }
  });
  chapterBtns.forEach((b) => b.classList.toggle('active', b === activeBtn));
});

// Interactive screenshot tour
const tourTabs = document.querySelectorAll('.tour-tab');
const tourImg = document.getElementById('tour-img');
const tourTitle = document.getElementById('tour-title');
const tourDesc = document.getElementById('tour-desc');

tourTabs.forEach((tab) => {
  tab.addEventListener('click', () => {
    const data = TOUR_SCREENS[tab.dataset.screen];
    if (!data) return;

    tourTabs.forEach((t) => {
      const active = t === tab;
      t.classList.toggle('active', active);
      t.setAttribute('aria-selected', String(active));
    });

    tourImg.src = data.src;
    tourImg.alt = data.title;
    tourTitle.textContent = data.title;
    tourDesc.textContent = data.desc;
  });
});

// Wire AltStore & SideStore 1-click source URLs dynamically to current Vercel origin
const altstoreSourceUrl = `${window.location.origin}/altstore-source.json`;
const btnAltStore = document.getElementById('btn-altstore');
const btnSideStore = document.getElementById('btn-sidestore');
if (btnAltStore) {
  btnAltStore.href = `altstore://source?url=${encodeURIComponent(altstoreSourceUrl)}`;
}
if (btnSideStore) {
  btnSideStore.href = `sidestore://source?url=${encodeURIComponent(altstoreSourceUrl)}`;
}

// Keep direct download buttons pointed at the latest GitHub Release assets (.ipa / .tipa)
(async function hydrateLatestGitHubDownloads() {
  const tipaBtn = document.getElementById('btn-download-tipa');
  const ipaBtn = document.getElementById('btn-download-ipa');
  if (!tipaBtn && !ipaBtn) return;

  try {
    const res = await fetch(
      'https://api.github.com/repos/samanbeer/MCSOA/releases?per_page=15'
    );
    if (!res.ok) return;
    const releases = await res.json();

    let latestTipa = null;
    let latestIpa = null;
    for (const rel of releases) {
      for (const asset of rel.assets || []) {
        const name = (asset.name || '').toLowerCase();
        if (!latestTipa && name.endsWith('.tipa')) latestTipa = asset.browser_download_url;
        if (!latestIpa && name.endsWith('.ipa')) latestIpa = asset.browser_download_url;
      }
      if (latestTipa && latestIpa) break;
    }

    if (tipaBtn && latestTipa) tipaBtn.href = latestTipa;
    if (ipaBtn && latestIpa) ipaBtn.href = latestIpa;
  } catch {
    // Keep static latest GitHub fallback URLs
  }
})();

// Interactive Installation & Setup Wizard (accessible tabs + hidden="until-found" + beforematch)
const installWizard = document.getElementById('install-wizard');
if (installWizard) {
  const installTabs = Array.from(installWizard.querySelectorAll('.install-tab'));
  const installPanels = Array.from(installWizard.querySelectorAll('.install-tabpanel'));

  function selectInstallTab(tab, moveFocus = false) {
    const targetId = tab.dataset.panel;
    installTabs.forEach((t) => {
      const active = t === tab;
      t.setAttribute('aria-selected', String(active));
      t.tabIndex = active ? 0 : -1;
    });
    installPanels.forEach((panel) => {
      if (panel.id === targetId) {
        panel.removeAttribute('hidden');
      } else {
        panel.setAttribute('hidden', 'until-found');
      }
    });
    tab.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    if (moveFocus) tab.focus();
  }

  installTabs.forEach((tab, idx) => {
    tab.addEventListener('click', () => selectInstallTab(tab, false));
    tab.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowRight') {
        e.preventDefault();
        selectInstallTab(installTabs[(idx + 1) % installTabs.length], true);
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        selectInstallTab(installTabs[(idx - 1 + installTabs.length) % installTabs.length], true);
      } else if (e.key === 'Home') {
        e.preventDefault();
        selectInstallTab(installTabs[0], true);
      } else if (e.key === 'End') {
        e.preventDefault();
        selectInstallTab(installTabs[installTabs.length - 1], true);
      }
    });
  });

  // Sync tab selection when browser Find-in-Page matches text inside a hidden panel
  installPanels.forEach((panel) => {
    panel.addEventListener('beforematch', () => {
      const matchingTab = installTabs.find((t) => t.dataset.panel === panel.id);
      if (matchingTab) selectInstallTab(matchingTab, false);
    });
  });
}

// Live active MCSOA app users widget (only shown when strictly > 5 active users)
(async function loadActiveUsersWidget() {
  const widget = document.getElementById('live-users-widget');
  const countEl = document.getElementById('live-users-count');
  if (!widget || !countEl) return;

  try {
    const res = await fetch('/api/active-users', { cache: 'no-store' });
    if (!res.ok) return;
    const data = await res.json();
    const count = Number(data?.activeUsers ?? 0);
    if (data?.ok && Number.isFinite(count) && count > 5) {
      countEl.textContent = count.toLocaleString();
      widget.hidden = false;
    } else {
      widget.hidden = true;
    }
  } catch {
    widget.hidden = true;
  }
})();
