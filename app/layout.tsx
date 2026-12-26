import type { Metadata } from 'next';
import './globals.css';
import './analysis.css';
export const metadata: Metadata = {title:'NETRA AI | Video intelligence',description:'Real video analysis and road safety screening'};
export default function RootLayout({children}:Readonly<{children:React.ReactNode}>){return <html lang="en"><body>{children}</body></html>}
