import React from 'react'
import { createRoot } from 'react-dom/client'
import { flushSync } from 'react-dom'
import { AppShell } from './AppShell.jsx'
import { noe } from './hearth.js'
import { assertSpace } from './noe-store.js'
import { desk, bindHearthBridge, loadInitialState, initStudio, finishBoot, showFatal } from './services/desk.js'
import { openMoveToSpaceDialog, openAssignTopicDialog } from './work-dialogs.js'
import { bindPluginHost } from './workbench/plugin-host.js'
import { mountLaunchSplash, getSplashPrefs, saveSplashPrefs } from './splash-themes.js'

// Inject real bridges once at boot so services and UI plugins stay completely decoupled.
bindHearthBridge(noe)
bindPluginHost({
  desk,
  noe,
  assertSpace,
  dialogs: {
    moveToSpace: openMoveToSpaceDialog,
    assignTopic: openAssignTopicDialog,
  },
})

const splash = !location.search.includes('nosplash=1')
  ? mountLaunchSplash(document.body, getSplashPrefs())
  : (document.documentElement.classList.remove('nf-booting'), null)

window.__replayNoefLareSplash = opts => mountLaunchSplash(document.body, {
  ...getSplashPrefs(),
  ...(opts && typeof opts === 'object' ? opts : {}),
  previewMs: 1850
})

async function boot() {
  const { prefs } = await loadInitialState()
  if (prefs.splashPlugin || prefs.splashEye || prefs.splashTheme) {
    saveSplashPrefs({ pluginId: prefs.splashPlugin, eye: prefs.splashEye, theme: prefs.splashTheme })
  }

  // React 19 owns the entire `#root` workbench skeleton synchronously before TipTap mounts.
  let rootRenderError = null
  const rootEl = document.getElementById('root')
  const root = createRoot(rootEl, {
    onUncaughtError(error) {
      rootRenderError = error
    }
  })
  flushSync(() => root.render(<AppShell />))
  if (rootRenderError) throw rootRenderError

  initStudio()
  await finishBoot()
}

boot().catch(e => {
  splash?.close()
  showFatal(e)
})
