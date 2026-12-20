import { createRoot } from 'react-dom/client'
import { Buffer } from 'buffer'
import '@fontsource/jersey-10/latin-400.css'
import '@fontsource/silkscreen/latin-400.css'
import '@fontsource/ibm-plex-mono/latin-400.css'
import './album.css'
import Album from './Album'
globalThis.Buffer = Buffer
createRoot(document.getElementById('root')!).render(<Album />)
