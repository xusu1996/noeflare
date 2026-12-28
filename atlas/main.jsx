import React from 'react'
import { createRoot } from 'react-dom/client'
import { AtlasView } from './AtlasView.jsx'
import { mountLaunchSplash, getSplashPrefs } from '../web/splash-themes.js'

window.__replayNoefLareSplash = opts => mountLaunchSplash(document.body, {
  ...getSplashPrefs(),
  ...(opts && typeof opts === 'object' ? opts : {}),
  previewMs: 1850,
})

const rootEl = document.getElementById('root')
createRoot(rootEl).render(<AtlasView sidebarOpen={true} />)
