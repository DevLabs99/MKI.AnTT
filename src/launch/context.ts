import { createContext, useContext } from 'react'
import { devnet } from './client.ts'
export const LaunchScope = createContext(devnet)
export const useLaunch = () => useContext(LaunchScope)
