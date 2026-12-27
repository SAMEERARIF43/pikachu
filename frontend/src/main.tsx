import { isTauri } from '@tauri-apps/api/core'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { createRoot } from 'react-dom/client'
import { App } from './App'
import { FloatingPet } from './desktop'
import './style.css'

const pet = isTauri()
  ? getCurrentWindow().label === 'pet'
  : new URLSearchParams(location.search).has('pet')
if (pet) document.body.className = 'transparent'
createRoot(document.getElementById('root')!).render(pet ? <FloatingPet /> : <App />)
